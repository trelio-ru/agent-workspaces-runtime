import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { VISUAL_AUTHENTICATION_CONTROLS_API, normalizeVisualAuthentication, normalizeVisualManualCompletion, installVisualAuthentication, visualAuthenticationFingerprint, configureVisualAuthentication, authenticateVisualBrowser, hasVisualAuthenticationCredentials, VISUAL_AUTHENTICATION_TRANSITIONS_API, VISUAL_AUTHENTICATION_COMPATIBILITY_API } from '../host-runtime/scripts/trelio-visual-session.mjs';
import { ProtectedVisualStore, visualStorageScope } from '../host-runtime/scripts/trelio-visual-store.mjs';
import { deriveAgentSecretTotp } from '../host-runtime/scripts/trelio-workspace.mjs';
import { ExtensionVisualBrowser } from '../host-runtime/scripts/trelio-visual-extension-browser.mjs';
import { createVisualOriginPolicy } from '../host-runtime/scripts/trelio-visual-browser.mjs';
import { loadVisualDependencies } from '../host-runtime/scripts/trelio-visual-bootstrap.mjs';
import { createVisualStartupRead, runVisualSession } from '../host-runtime/scripts/trelio-visual-session.mjs';
import { validateVisualStartupDiagnostic, visualStartupDiagnostic, visualStatus } from '../host-runtime/scripts/trelio-visual-result.mjs';

import { ownFixtureHttpServer } from './fixtures/visual-owned-http.mjs';

// The native screenshot command deliberately reports error/manual_control_active
// while protected authentication hides the login form. That exact gate permits
// the following private authenticate(), but grants no readiness or input replay.
// Every startup diagnostic and other error must fail before that private call.
const nativeAuthenticationNavigationAllowed = value => value?.diagnostic === undefined
  && (value?.state === 'ready' || value?.state === 'error' && value?.reason === 'manual_control_active');

test('native auth navigation distinguishes its protected observation gate from a startup refusal', () => {
  assert.equal(nativeAuthenticationNavigationAllowed(visualStatus('error', 'manual_control_active')), true);
  assert.equal(nativeAuthenticationNavigationAllowed(visualStatus('ready')), true);
  assert.equal(nativeAuthenticationNavigationAllowed(visualStatus('error', 'bootstrap_failed', {
    diagnostic: visualStartupDiagnostic('extension_connect', 'extension_not_connected'),
  })), false);
  assert.equal(nativeAuthenticationNavigationAllowed(visualStatus('error', 'navigation_blocked')), false);
  assert.equal(nativeAuthenticationNavigationAllowed(visualStatus('preparing')), false);
});

test('synthetic auth listener closes active connections on abort even when browser cleanup is never reached', {timeout:60_000}, async()=>{
  const controller=new AbortController(),server=http.createServer(()=>{});
  const owned=ownFixtureHttpServer(server,controller.signal);
  let request;
  try{
    await owned.listen();const address=server.address(),incoming=once(server,'request');
    request=http.get(`http://127.0.0.1:${address.port}`);request.on('error',()=>{});
    // Destroying the server's active socket intentionally emits ECONNRESET on
    // this disposable client. Wait for actual close rather than events.once(),
    // whose error shortcut would reject before that cleanup proof arrives.
    const disconnected=new Promise(resolve=>request.once('close',resolve));await incoming;
    controller.abort(new Error('synthetic fixture timeout'));
    await owned.stop();await disconnected;
    assert.equal(server.listening,false,'a failed test has no live HTTP handle awaiting its blocked browser queue');
    await owned.stop();
  }finally{request?.destroy();await owned.stop();}
  const early=new AbortController();early.abort(new Error('already aborted'));
  const unopened=http.createServer(()=>{}),stopped=ownFixtureHttpServer(unopened,early.signal);
  await assert.rejects(stopped.listen(),/already aborted/);await stopped.stop();assert.equal(unopened.listening,false);
  const pending=new AbortController(),unbound=http.createServer(()=>{}),cancelled=ownFixtureHttpServer(unbound,pending.signal);
  const binding=cancelled.listen();pending.abort();
  await assert.rejects(binding,{name:'AbortError'});await cancelled.stop();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(unbound.listening,false,'an abort during bind cannot create a late listener after cleanup');
});

const seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // RFC 6238 synthetic vector only.
const recipe = origin => ({ steps: [
  { id: 'password', origin, challenge: '#password-form', fields: { login: '#login', password: '#password' }, submit: '#submit-password' },
  { id: 'totp', origin, challenge: '#totp-form', fields: { totp: '#totp' }, submit: '#submit-totp' },
], success: [{ origin, selector: '#account' }] });
const definition = origin => normalizeVisualAuthentication(recipe(origin), { origins: [origin], fixtureOnly: origin.startsWith('http://127.0.0.1:') });
const withTransition = origin => {
  const value = recipe(origin);
  value.steps.splice(1, 0, { id: 'choose-authenticator', origin, challenge: '#method-choice',
    action: 'follow', target: '#choose-authenticator', path: '/totp-entry', manual: ['#captcha'] });
  return normalizeVisualAuthentication(value, { origins: [origin], fixtureOnly: origin.startsWith('http://127.0.0.1:') });
};
const credential = def => ({ schemaVersion: 1, fingerprint: visualAuthenticationFingerprint(def), login: 'SYNTHETIC_LOGIN', password: 'SYNTHETIC_PASSWORD', totp: seed, attempt: null });
function memoryStore(def) {
  let saved = credential(def), snapshot;
  return { async readCredentials() { return structuredClone(saved); }, async writeCredentials(value) { saved = structuredClone(value); }, async read() { return snapshot; }, async prepare() {}, async write(value) { snapshot = structuredClone(value); }, close() {}, get saved() { return structuredClone(saved); } };
}

// Synthetic provider update: no stored secret changes destination. Only a
// factor tag and a non-secret step/success observation are added. Legacy proof
// is an exact previous recipe, never a caller-provided hash exception.
function compatibleDefinition(origin, previous = definition(origin)) {
  const next = structuredClone(recipe(origin)); next.steps[1].factor = 'totp';
  next.steps.push({ id: 'choose-email', origin, challenge: '#method-choice', action: 'follow',
    target: '#choose-email', path: '/email', factor: 'email' });
  next.success.push({ origin, selector: '#new-account' });
  next.credentialCompatibility = { previousRecipes: [previous] };
  return normalizeVisualAuthentication(next, { origins: [origin], fixtureOnly: origin.startsWith('http://127.0.0.1:') });
}

test('compatible signed legacy proof preserves credentials; status never rewrites ciphertext', async () => {
  const origin = 'https://auth.example.test', old = definition(origin), next = compatibleDefinition(origin), store = memoryStore(old);
  assert.equal(VISUAL_AUTHENTICATION_COMPATIBILITY_API, 'trelio.protected-browser-auth-compatibility/v1');
  const before = store.saved;
  assert.equal(await hasVisualAuthenticationCredentials(store, next), true);
  assert.deepEqual(store.saved, before);
  const noProof = { ...next }; delete noProof.credentialCompatibility;
  await assert.rejects(hasVisualAuthenticationCredentials(store, noProof), { code: 'authentication_setup_required' });
  let fills = 0;
  const result = await authenticateVisualBrowser({ store, definition: next, active() {}, wait: async () => {},
    send: async (op, args) => {
      if (op === 'authentication-probe') return fills ? { state: 'success' } : { state: 'challenge', stepId: 'password', documentId: randomUUID() };
      assert.equal(store.saved.schemaVersion, 2); assert.equal(store.saved.attempt.state, 'pending');
      assert.equal(args.values.password, 'SYNTHETIC_PASSWORD'); fills++; return { state: 'submitted' };
    } });
  assert.equal(result.state, 'saved_unverified'); assert.equal(fills, 1);
  assert.equal(store.saved.password, before.password); assert.equal(store.saved.totp, before.totp);
  assert.equal(store.saved.fingerprint, visualAuthenticationFingerprint(next));
  // A later v2 release needs no growing history of old recipes.
  assert.equal(await hasVisualAuthenticationCredentials(store, noProof), true);
});

test('compatibility cannot change any reusable secret destination or form guard', async () => {
  const origin = 'https://auth.example.test', old = definition(origin), store = memoryStore(old);
  for (const patch of [{ origin: 'https://other.example.test' }, { challenge: '#other' },
    { fields: { login: '#login', password: '#other' } }, { submit: '#other' }, { manual: ['#captcha'] }, { id: 'renamed-password' }]) {
    const raw = structuredClone(recipe(origin)); Object.assign(raw.steps[0], patch);
    raw.credentialCompatibility = { previousRecipes: [old] };
    assert.throws(() => normalizeVisualAuthentication(raw, { origins: [origin, 'https://other.example.test'] }), { code: 'invalid_input' });
  }
  const next = compatibleDefinition(origin); next.steps[0].fields.password = ['#other'];
  // This simulates an updated normalized v2 recipe, not just a legacy proof.
  // The saved stable binding still rejects a changed destination.
  let complete = false;
  await authenticateVisualBrowser({ store, definition: old, active() {}, wait: async () => {}, send: async op => {
    if (op === 'authentication-probe') return complete ? { state: 'success' } : { state: 'challenge', stepId: 'password', documentId: randomUUID() };
    complete = true; return { state: 'submitted' };
  } });
  await assert.rejects(hasVisualAuthenticationCredentials(store, next), { code: 'authentication_setup_required' });
  assert.throws(() => normalizeVisualAuthentication({ ...old, credentialCompatibility: { previousRecipes: [{ ...old, credentialCompatibility: {} }] } }, { origins: [origin] }));
  assert.throws(() => normalizeVisualAuthentication({ ...old, credentialCompatibility: { previousRecipes: [old, old] } }, { origins: [origin] }));
});

test('compatible updates preserve pending input and unknown mail ACK without any write or replay', async () => {
  const origin = 'https://auth.example.test', old = definition(origin), next = compatibleDefinition(origin);
  for (const acknowledgement of [null, 'pending', 'unknown']) {
    const store = memoryStore(old), saved = store.saved;
    saved.attempt = { id: randomUUID(), state: acknowledgement ? 'complete' : 'pending', steps: ['password'] };
    if (acknowledgement) saved.attempt.mail = { requestId: randomUUID(), requestedAt: 1, expiresAt: 1001,
      mailAccountId: randomUUID(), state: 'failed', acknowledgement, reference: null, baseline: null };
    await store.writeCredentials(saved);
    assert.equal(await hasVisualAuthenticationCredentials(store, next), true);
    await assert.rejects(authenticateVisualBrowser({ store, definition: next, active() {}, send: async op => {
      assert.equal(op, 'authentication-probe', 'no fill/follow may occur');
      return { state: 'challenge', stepId: 'password', documentId: randomUUID() };
    } }), { code: 'authentication_unknown' });
    assert.deepEqual(store.saved, saved, 'a recipe update cannot clear/rebind the historical fence');
  }
});

test('signed authentication recipe pins exact origins and rejects unknown instructions/oversized data', () => {
  const origin = 'https://auth.example.test', def = definition(origin);
  assert.equal(def.steps[0].fields.password[0], '#password');
  assert.equal(normalizeVisualAuthentication(null, {}), null);
  for (const value of [{ ...recipe(origin), script: 'arbitrary()' }, { ...recipe(origin), steps: [{ ...recipe(origin).steps[0], origin: 'https://auth.example.test.evil.test' }] }, { ...recipe(origin), steps: [{ ...recipe(origin).steps[0], fields: { token: '#token' } }] }]) assert.throws(() => normalizeVisualAuthentication(value, { origins: [origin] }));
  assert.throws(() => normalizeVisualAuthentication(recipe(origin), { origins: [], domains: ['example.test'] }), { code: 'navigation_blocked' });
  const changed = definition('https://different.example.test');
  assert.notEqual(visualAuthenticationFingerprint(def), visualAuthenticationFingerprint(changed));
});

test('signed document-bound password recipes pin the publication independently of the origin', async () => {
  const origin = 'https://auth.example.test', base = recipe(origin);
  const step = { ...base.steps[0], documentPath: '/production/authform.html', protectedPasswordPost: true };
  const make = (change = {}) => normalizeVisualAuthentication({ steps: [{ ...step, ...change }],
    success: [{ origin, selector: '#account', documentPath: '/production/mainform.html' }] }, { origins: [origin] });
  const production = make(), testBase = make({ documentPath: '/test/authform.html' });
  const store = memoryStore(production);
  assert.equal(await hasVisualAuthenticationCredentials(store, production), true);
  await assert.rejects(hasVisualAuthenticationCredentials(store, testBase), { code: 'authentication_setup_required' });
  const differentPost = make({ postActionPath: '/production/session' });
  await assert.rejects(hasVisualAuthenticationCredentials(store, differentPost), { code: 'authentication_setup_required' });
  for (const change of [{ documentPath: '/production/%2fauthform.html' }, { documentPath: '/a/../authform.html' },
    { documentPath: '/login?secret=' }, { documentPath: '//elsewhere.example.test/login' },
    { documentPath: undefined }, { protectedPasswordPost: false }, { submit: null },
    { postActionPath: '//elsewhere.example.test/login' },
    { postActionPath: '/production/session?query=private' },
    { protectedPasswordPost: undefined, postActionPath: '/production/session' },
    { fields: { ...step.fields, totp: '#code' } }])
    assert.throws(() => make(change), { code: 'invalid_input' });
});

test('cold credential status distinguishes a publication mismatch from unreadable storage', async () => {
  const origin = 'https://auth.example.test', origins = [origin];
  const form = documentPath => normalizeVisualAuthentication({
    steps: [{ ...recipe(origin).steps[0], documentPath, protectedPasswordPost: true }],
    success: [{ origin, selector: '#account', documentPath }],
  }, { origins });
  const store = memoryStore(form('/warehouse/ru_RU/')), original = store.saved;
  const short = form('/warehouse/');
  const create = () => new ExtensionVisualBrowser({ dependencies: {}, store, origins,
    policy: createVisualOriginPolicy({ origins }), authentication: short,
    lease: { deadlineAt: Date.now() + 60_000 } });
  const browser = create();
  try {
    const result = await browser.call('credentials-status');
    assert.equal(result.state, 'error');
    assert.equal(result.reason, 'authentication_setup_required');
    assert.equal(result.diagnostic, undefined);
    const receipt = createVisualStartupRead('credentials-status');
    receipt.finish(result);
    for (const command of ['status', 'wait']) assert.deepEqual(receipt.observe(command), result);
    assert.deepEqual(store.saved, original);
    assert.doesNotMatch(JSON.stringify(result), /warehouse|SYNTHETIC/);
    // A separate setup may change the pair. The same worker must be able to
    // observe it on an explicit read without resetting storage or starting UI.
    await store.writeCredentials(credential(short));
    assert.equal((await browser.call('credentials-status')).state, 'saved_unverified');
  } finally { await browser.close(); }

  let reads = 0;
  store.readCredentials = async () => {
    reads++;
    throw Object.assign(new Error('private detail'), { code: 'VISUAL_STORAGE_CORRUPT' });
  };
  const failed = create();
  try {
    const refusal = await failed.call('credentials-status');
    assert.equal(refusal.reason, 'storage_unavailable');
    assert.deepEqual(refusal.diagnostic, { stage: 'storage_read', code: 'storage_corrupt' });
    assert.deepEqual(await failed.call('credentials-status'), refusal);
    assert.equal(reads, 1);
  } finally { await failed.close(); }
});

test('TOTP reuses the existing private generator and RFC vectors, not a seed delivered to the browser', () => {
  assert.equal(deriveAgentSecretTotp(seed, 59000), '287082');
  assert.equal(deriveAgentSecretTotp(`otpauth://totp/Fixture?secret=${seed}&digits=8`, 59000), '94287082');
});

test('signed setup guidance cannot broaden origins or change the credential/fence fingerprint', () => {
  const origin = 'https://auth.example.test', base = definition(origin);
  const setup = { paragraphs: ['Enable the authenticator in your profile.'],
    links: [{ label: 'Profile', url: `${origin}/profile` }] };
  const extended = normalizeVisualAuthentication({ ...base, setup }, { origins: [origin] });
  assert.deepEqual(extended.setup, setup);
  assert.equal(visualAuthenticationFingerprint(extended), visualAuthenticationFingerprint(base));
  for (const patch of [{ url: 'https://foreign.example.test/profile' },
    { url: `${origin}/profile?code=not-a-setup-link` }, { url: `${origin}/profile#private` },
    { url: `https://login:password@auth.example.test/profile` }, { script: 'arbitrary()' }]) {
    assert.throws(() => normalizeVisualAuthentication({ ...base,
      setup: { ...setup, links: [{ ...setup.links[0], ...patch }] } }, { origins: [origin] }));
  }
  assert.throws(() => normalizeVisualAuthentication({ ...base, setup: { ...setup, fields: [] } }, { origins: [origin] }));
});

test('signed transitions are bounded exact-path anchors and preserve legacy recipe shapes', () => {
  const origin = 'https://auth.example.test', def = withTransition(origin), step = def.steps[1];
  assert.equal(VISUAL_AUTHENTICATION_TRANSITIONS_API, 'trelio.protected-browser-auth-transitions/v1');
  assert.equal(step.action, 'follow'); assert.equal(step.path, '/totp-entry');
  assert.equal(Object.hasOwn(definition(origin).steps[0], 'action'), false, 'legacy credentials retain their normalized fingerprint');
  // Golden fingerprint from the published field-only v1 implementation.
  // Adding optional transitions must not invalidate existing users' vaults.
  assert.equal(visualAuthenticationFingerprint(definition(origin)), 'a4952e064d09a964d908203d11fbf120690a662d69f11d740a5da95ac3958887');
  for (const patch of [{ fields: { password: '#password' } }, { values: { code: 'not-allowed' } },
    { action: 'click' }, { target: '' }, { origin: 'https://foreign.example.test' },
    ...['//foreign.example.test/path', '/totp?code=anything', '/totp#fragment', '/a/../totp', '/with space', '/a\\b'].map(path => ({ path }))]) {
    const changed = { ...def, steps: [def.steps[0], { ...step, ...patch }, def.steps[2]] };
    assert.throws(() => normalizeVisualAuthentication(changed, { origins: [origin] }));
  }
  assert.throws(() => normalizeVisualAuthentication({ ...def, steps: [step] }, { origins: [origin] }), { code: 'invalid_input' });
});

test('password, signed transition and TOTP share one private attempt without exposing values on navigation', async () => {
  const def = withTransition('https://auth.example.test'), store = memoryStore(def), dispatched = [];
  let attemptId;
  const result = await authenticateVisualBrowser({ definition: def, store, active() {}, now: () => 60000, wait: async () => {},
    send: async (operation, args) => {
      if (operation === 'authentication-probe') return dispatched.length === 3 ? { state: 'success' }
        : { state: 'challenge', stepId: def.steps[dispatched.length].id, documentId: randomUUID() };
      assert.equal(store.saved.attempt.state, 'pending');
      attemptId ||= store.saved.attempt.id; assert.equal(store.saved.attempt.id, attemptId);
      assert.ok(store.saved.attempt.steps.includes(args.stepId));
      if (args.stepId === 'choose-authenticator') {
        assert.equal(operation, 'authentication-follow');
        assert.deepEqual(Object.keys(args).sort(), ['documentId', 'stepId']);
        assert.doesNotMatch(JSON.stringify(args), /SYNTHETIC|GEZDGNBV|values|totp-entry/);
      } else assert.equal(operation, 'authentication-fill');
      dispatched.push(args.stepId); return { state: 'submitted' };
    } });
  assert.deepEqual(dispatched, ['password', 'choose-authenticator', 'totp']);
  assert.equal(store.saved.attempt.state, 'complete');
  assert.deepEqual(result, { state: 'saved_unverified', reason: 'none' });
});

test('lost transition, same-page loop and restart never repeat the click or earlier password', async () => {
  const def = withTransition('https://auth.example.test');
  for (const lost of [false, true]) {
    const store = memoryStore(def); let clicks = 0, clock = 60000;
    const run = () => authenticateVisualBrowser({ definition: def, store, active() {}, now: () => clock,
      wait: async ms => { clock += ms; }, send: async operation => {
        if (operation === 'authentication-probe') return { state: 'challenge', stepId: 'choose-authenticator', documentId: randomUUID() };
        assert.equal(operation, 'authentication-follow'); clicks++;
        assert.ok(store.saved.attempt.steps.includes('choose-authenticator'));
        if (lost) throw Error('synthetic lost navigation response');
        return { state: 'submitted' };
      } });
    if (lost) await assert.rejects(run());
    else assert.equal((await run()).reason, 'authentication_unknown');
    await assert.rejects(run(), { code: 'authentication_unknown' });
    assert.equal(clicks, 1);
  }
});

test('automatic password and TOTP input persist fences before dispatch, return only a status and never replay a lost result', async () => {
  const def = definition('https://auth.example.test'), store = memoryStore(def), sent = [];
  let stage = 0;
  const run = () => authenticateVisualBrowser({ store, definition: def, active() {}, now: () => 60000, wait: async () => {}, send: async (op, args) => {
    if (op === 'authentication-probe') return stage === 2 ? { state: 'success' } : { state: 'challenge', stepId: stage ? 'totp' : 'password', documentId: randomUUID() };
    assert.equal(store.saved.attempt.state, 'pending'); assert.ok(store.saved.attempt.steps.includes(args.stepId));
    sent.push(structuredClone(args)); stage++;
    return { state: 'submitted' };
  } });
  const result = await run();
  assert.deepEqual(result, { state: 'saved_unverified', reason: 'none' });
  assert.equal(sent[0].values.login, 'SYNTHETIC_LOGIN'); assert.equal(sent[0].values.password, 'SYNTHETIC_PASSWORD');
  assert.match(sent[1].values.totp, /^\d{6}$/u); assert.notEqual(sent[1].values.totp, seed);
  assert.equal(store.saved.attempt.state, 'complete');
  assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC|password|totp|values/);
  const lost = memoryStore(def); let inputs = 0;
  const attempt = () => authenticateVisualBrowser({ store: lost, definition: def, active() {}, wait: async () => {}, send: async op => {
    if (op === 'authentication-probe') return { state: 'challenge', stepId: 'password', documentId: randomUUID() };
    inputs++; throw Error('SYNTHETIC_PRIVATE_NATIVE_FAILURE');
  } });
  await assert.rejects(attempt());
  await assert.rejects(attempt(), { code: 'authentication_unknown' });
  assert.equal(inputs, 1, 'even a new invocation must not resubmit a lost password attempt');
});

test('ready sessions need no credential read; missing seed, changed recipe and expired lease fail closed', async () => {
  const def = definition('https://auth.example.test');
  const ready = await authenticateVisualBrowser({ store: { readCredentials() { throw Error('must not read'); } }, definition: def, active() {}, send: async () => ({ state: 'success' }) });
  assert.equal(ready.state, 'saved_unverified');
  const store = memoryStore(def); await store.writeCredentials({ ...store.saved, totp: '' });
  let fills = 0;
  assert.equal((await authenticateVisualBrowser({ store, definition: def, active() {}, send: async op => { if (op === 'authentication-fill') fills++; return { state: 'challenge', stepId: 'totp', documentId: randomUUID() }; } })).reason, 'authentication_required');
  assert.equal(fills, 0);
  await assert.rejects(authenticateVisualBrowser({ store, definition: definition('https://other.example.test'), active() {}, send: async () => ({ state: 'challenge', stepId: 'password', documentId: randomUUID() }) }), { code: 'authentication_setup_required' });
  await assert.rejects(authenticateVisualBrowser({ store, definition: def, active() { throw Object.assign(Error(), { code: 'lease_expired' }); }, send: async () => assert.fail('expired input') }), { code: 'lease_expired' });
});

test('TOTP window wait rechecks the complete document and never dispatches an empty code', async () => {
  const def = definition('https://auth.example.test'), store = memoryStore(def);
  let clock = 59000, probes = 0, fills = 0;
  const result = await authenticateVisualBrowser({ store, definition: def, active() {}, now: () => clock, wait: async ms => { clock += ms; }, send: async (op, args) => {
    if (op === 'authentication-probe') { probes++; return fills ? { state: 'success' } : { state: 'challenge', stepId: 'totp', documentId: randomUUID() }; }
    assert.equal(clock >= 60000, true); assert.match(args.values.totp, /^\d{6}$/u); fills++; return { state: 'submitted' };
  } });
  assert.equal(result.state, 'saved_unverified'); assert.ok(probes >= 3); assert.equal(fills, 1);
});

test('read-only authentication probe survives one signed renderer transition without repeating input', async()=>{
 const def=definition('https://auth.example.test'),store=memoryStore(def);
 let clock=60000,probes=0,fills=0;
 const result=await authenticateVisualBrowser({definition:def,store,active(){},now:()=>clock,wait:async ms=>{clock+=ms;},
  send:async(op,args)=>{
   if(op==='authentication-fill'){fills++;assert.equal(args.stepId,'password');return {state:'submitted'};}
   assert.equal(op,'authentication-probe');
   if(++probes===1)return {state:'challenge',stepId:'password',documentId:randomUUID()};
   if(probes===2)return {state:'error',reason:'authentication_document_transition'};
   return {state:'success'};
  }});
 assert.deepEqual(result,{state:'saved_unverified',reason:'none'});
 assert.equal(fills,1);assert.equal(probes,3);assert.equal(store.saved.attempt.state,'complete');
});

test('authentication transition cannot consume another secret before the original deadline or normalize a generic refusal', async()=>{
 const def=definition('https://auth.example.test');
 for(const reason of ['authentication_document_transition','operation_failed']){
   const store=memoryStore(def);
   let clock=60000,probes=0,fills=0;
   const run=()=>authenticateVisualBrowser({definition:def,store,active(){},now:()=>clock,wait:async ms=>{clock+=ms;},
    send:async(op,args)=>{
     if(op==='authentication-fill'){fills++;assert.equal(args.stepId,'password');return {state:'submitted'};}
     assert.equal(op,'authentication-probe');
     if(++probes===1)return {state:'challenge',stepId:'password',documentId:randomUUID()};
     return {state:'error',reason};
    }});
   if(reason==='authentication_document_transition'){
     assert.equal((await run()).reason,'authentication_unknown');
     assert.equal(clock,90000);
   }else await assert.rejects(run(),{code:'authentication_unknown'});
   assert.equal(fills,1);assert.equal(store.saved.attempt.state,'pending');
 }
});

test('a submitted password uses the default or signed observation duration without extending input or replaying', async () => {
  const origin = 'https://auth.example.test', source = recipe(origin);
  Object.assign(source.steps[0], { documentPath: '/work/sign-in', protectedPasswordPost: true });
  const policy = { origins: [origin] };
  const old = normalizeVisualAuthentication(source, policy);
  const short = normalizeVisualAuthentication({ ...source, postSubmitTimeoutMs: 5_000 }, policy);
  assert.equal(short.postSubmitTimeoutMs, 5_000);
  const extended = normalizeVisualAuthentication({ ...source, postSubmitTimeoutMs: 300_000 }, policy);
  assert.equal(visualAuthenticationFingerprint(extended), visualAuthenticationFingerprint(old));
  assert.throws(() => normalizeVisualAuthentication({ ...source, postSubmitTimeoutMs: '300000' }, policy),
    { code: 'invalid_input' });
  for (const [definition, readyAt, timeout] of [
    [short, 29_000, 30_000],
    [short, Infinity, 30_000],
    [old, 59_000, 60_000],
    [old, 90_000, 60_000],
    [extended, 90_000, 300_000],
    [extended, 270_000, 300_000],
    [extended, Infinity, 300_000],
  ]) {
    let clock = 0, fills = 0, submittedAt;
    const store = memoryStore(old);
    const run = () => authenticateVisualBrowser({
      store, definition, active() {}, now: () => clock, wait: async elapsed => { clock += elapsed; },
      send: async (operation, args) => {
        if (operation === 'authentication-fill') {
          assert.equal(args.stepId, 'password');
          fills++;
          // The server acknowledges the submit after the initial call.
          clock += 700;
          submittedAt = clock;
          return { state: 'submitted' };
        }
        assert.equal(operation, 'authentication-probe');
        if (!fills) return { state: 'challenge', stepId: 'password', documentId: randomUUID() };
        if (clock - submittedAt >= readyAt) return { state: 'success' };
        // A late second factor cannot consume input during the password-only
        // observation period, even when it is signed and recognizable.
        if (clock > 30_000) return { state: 'challenge', stepId: 'totp', documentId: randomUUID() };
        return { state: 'unknown' };
      },
    });
    const result = await run();
    assert.equal(fills, 1);
    if (readyAt < timeout) {
      assert.deepEqual(result, { state: 'saved_unverified', reason: 'none' });
      assert.equal(clock - submittedAt, readyAt);
      assert.equal(store.saved.attempt.state, 'complete');
    } else {
      assert.deepEqual(result, { state: 'manual_input_required', reason: 'authentication_timeout' });
      assert.equal(clock - submittedAt, timeout);
      assert.equal(store.saved.attempt.state, 'pending');
      await assert.rejects(run(), { code: 'authentication_unknown' });
      assert.equal(fills, 1);
    }
  }
});

test('credential management rejects value-bearing arguments before identity, state writes or worker creation', async () => {
  for (const operation of ['credentials-setup', 'credentials-status', 'credentials-forget', 'authenticate']) {
    assert.equal((await runVisualSession({ origins: ['https://auth.example.test'], operation, args: { password: 'SYNTHETIC_NOT_AN_ARGUMENT' }, env: {} })).reason, 'invalid_input');
  }
});

test('one guarded local form saves the whole bundle, rejects injected fields, supports cancel and never returns values', async () => {
  const def = withTransition('https://auth.example.test'); let saved, calls = 0;
  def.setup = { paragraphs: ['Enable the authenticator in your profile.'],
    links: [{ label: 'Open account profile', url: 'https://auth.example.test/profile' }] };
  const store = { async prepare() {}, async writeCredentials(value) { saved = structuredClone(value); } };
  const openBrowserFn = async raw => {
    calls++; const url = new URL(raw), response = await fetch(url), html = await response.text();
    assert.equal(response.headers.get('cache-control'), 'no-store'); assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.match(html, /TOTP-секрет/); assert.doesNotMatch(html, new RegExp(seed));
    assert.match(html, /Enable the authenticator in your profile/);
    assert.match(html, /href="https:\/\/auth\.example\.test\/profile"/);
    const fields = { nonce: url.searchParams.get('nonce'), decision: 'save', login: 'SYNTHETIC_LOGIN', password: 'SYNTHETIC_PASSWORD', totp: seed };
    const post = body => fetch(`${url.origin}/credential`, { method: 'POST', headers: { origin: url.origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
    assert.equal((await post({ ...fields, unexpected: 'not allowed' })).status, 400);
    assert.equal(saved, undefined);
    const savedResponse = await post(fields);
    assert.equal(savedResponse.status, 200); assert.match(await savedResponse.text(), /<title>Сохранено<\/title>/);
  };
  assert.equal(await configureVisualAuthentication({ store, definition: def, openBrowserFn, setupTimeoutMs: 30_000 }), undefined);
  assert.equal(saved.password, 'SYNTHETIC_PASSWORD'); assert.equal(saved.totp, seed); assert.equal(calls, 1);
  await assert.rejects(configureVisualAuthentication({ store, definition: def, setupTimeoutMs: 30_000, openBrowserFn: async raw => {
    const url = new URL(raw); await fetch(url);
    await fetch(`${url.origin}/credential`, { method: 'POST', headers: { origin: url.origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ nonce: url.searchParams.get('nonce'), decision: 'cancel' }) });
  } }), { code: 'PROTECTED_FORM_CANCELLED' });
});

test('credential ciphertext survives restart, is separate from sessions and cannot replace a lost OS key', async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-auth-store-'))), keys = new Map();
  class Entry { constructor(_service, scope) { this.scope = scope; } async getSecret() { return keys.get(this.scope) || null; } async setSecret(value) { keys.set(this.scope, [...value]); } async deleteCredential() { keys.delete(this.scope); } }
  const scope = visualStorageScope({ origin: 'https://trelio.example.test', skillId: 'fixture-browser', accountId: randomUUID() });
  const make = () => new ProtectedVisualStore({ directory, scope, AsyncEntry: Entry });
  const def = definition('https://auth.example.test'), first = make();
  try {
    await first.writeCredentials(credential(def)); first.close();
    // Both forms opened after a worker restart. Preparing the winning form
    // must let it replace the existing pair without a separate status call.
    // The form already opened in another worker must still lose the CAS.
    const replacement = make(), stale = make();
    try {
      await replacement.prepare();
      await stale.prepare();
      await replacement.writeCredentials({ ...credential(def), login: 'SYNTHETIC_REPLACEMENT' });
      await assert.rejects(stale.writeCredentials(credential(def)), { code: 'VISUAL_STORAGE_CONFLICT' });
    } finally { replacement.close(); stale.close(); }
    assert.doesNotMatch(await fs.readFile(first.credentialsFile, 'utf8'), /SYNTHETIC|GEZDGNBV/);
    const next = make();
    const saved = await next.readCredentials();
    assert.equal(saved.login, 'SYNTHETIC_REPLACEMENT');
    assert.equal(saved.password, 'SYNTHETIC_PASSWORD');
    await next.write({ schemaVersion: 2, files: [] }); next.close();
    const swapped = await fs.readFile(first.credentialsFile); await fs.writeFile(first.file, swapped);
    await assert.rejects(make().read(), { code: 'VISUAL_STORAGE_CORRUPT' });
    await fs.unlink(first.file); const savedKeys = new Map(keys); keys.clear();
    await assert.rejects(make().prepare(), { code: 'VISUAL_STORAGE_UNAVAILABLE' });
    await assert.rejects(make().write({ files: [] }), { code: 'VISUAL_STORAGE_UNAVAILABLE' });
    for (const [key, value] of savedKeys) keys.set(key, value);
    const final = make(); await final.write({ schemaVersion: 2, files: [] }); await final.forgetCredentials();
    assert.equal(await final.readCredentials(), null); assert.equal((await final.read()).schemaVersion, 2); await final.remove();
  } finally { first.close(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('native browser performs login and TOTP privately, gates images and reuses saved authenticated state', { skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 180000 }, async t => {
  // Preflight before allocating a listener: an absent exact native dependency
  // must fail normally rather than leave this test process alive indefinitely.
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-auth-native-')));
  let passwordSubmits = 0, codeSubmits = 0, codeResponses = 0, methodFollows = 0, mailSubmits = 0, currentFixtureStore = null;
  // Fixed synthetic phases/counters locate a hosted outer deadline without
  // printing forms, credentials, private browser output, URLs or native logs.
  let phase='fixture_server',reported=false,variant='none',action='none',lastState='none',lastReason='none',primaryFailure=null;
  let nativeExit=null,nativeLog=null,startupDiagnostic=null;const evidence=[],authenticationTransport=[];
  const record=value=>{
    if(value?.stage==='authentication_transport'){
      // Keep only the original private dispatch's closed result, never another
      // probe. Input acknowledgement and subsequent navigation observation have
      // different no-replay implications; aggregate counters cannot distinguish
      // them after a fast renderer transition.
      authenticationTransport.push({operation:value.operation,state:value.state,reason:value.reason});
      if(authenticationTransport.length>8)authenticationTransport.shift();
    }
    // The browser already reports these fixture-only closed fields. Retain
    // them for the current browser generation instead of losing its real exit
    // behind a later extension_not_connected/assertion. Never copy native log
    // text, paths, URLs, form values or the bearer-bearing owner descriptor.
    if(value?.stage==='browser_exit')nativeExit={
      code:Number.isInteger(value.exitCode)&&value.exitCode>=-0x80000000&&value.exitCode<=0xffffffff?value.exitCode:null,
      signal:['SIGTERM','SIGKILL','SIGABRT','SIGSEGV'].includes(value.signal)?value.signal:null,
      sandboxUnavailable:value.sandboxUnavailable===true,displayUnavailable:value.displayUnavailable===true,
      extensionUnavailable:value.extensionUnavailable===true};
    if(value?.stage==='native_log')nativeLog=Object.fromEntries(['osCryptErrors','cookieErrors','sqliteErrors','networkSandboxErrors']
      .map(key=>[key,Number.isSafeInteger(value[key])&&value[key]>=0?value[key]:null]));
    if(value?.stage==='native_log'&&nativeExit)for(const key of ['sandboxUnavailable','displayUnavailable','extensionUnavailable'])nativeExit[key]=value[key]===true;
    if(['auth','window_inventory','window','close_queue','close_manual','close_browser','close_snapshot',
    'browser_exit','browser_quit','browser_stop_timeout','extension_not_ready','extension_not_connected',
    'stopped_profile_snapshot_failed','stopped_profile_persist_failed','stopped_profile_cleanup_failed'].includes(value?.stage)){
    evidence.push(value.stage);if(evidence.length>8)evidence.shift();}};
  const diagnose=()=>{if(reported)return;reported=true;process.stderr.write(JSON.stringify({fixture:'synthetic_visual_auth',
    phase,variant,action,lastState,lastReason,failure:primaryFailure?.code==='ERR_ASSERTION'?'assertion':t.signal.aborted?'timeout':'operation',
    code:['EBUSY','EPERM','EACCES','ENOENT','ENOTEMPTY','operation_failed','storage_unavailable','VISUAL_STORAGE_CORRUPT'].includes(primaryFailure?.code)?primaryFailure.code:'other',
    syscall:['open','unlink','rmdir','scandir','lstat','rename'].includes(primaryFailure?.syscall)?primaryFailure.syscall:null,
    passwordSubmits,codeSubmits,codeResponses,methodFollows,mailSubmits,
    consumedSteps:currentFixtureStore?.saved?.attempt?.steps?.length??null,
    attemptState:['pending','complete'].includes(currentFixtureStore?.saved?.attempt?.state)?currentFixtureStore.saved.attempt.state:'none',startupDiagnostic,nativeExit,nativeLog,evidence,authenticationTransport})+'\n');};
  const observe=value=>{
    lastState=['ready','error','manual_input_required','saved_unverified'].includes(value?.state)?value.state:'other';
    lastReason=['none','bootstrap_failed','manual_control_active','operation_failed','lease_expired','storage_unavailable'].includes(value?.reason)?value.reason:'other';
    if(value?.diagnostic)startupDiagnostic=validateVisualStartupDiagnostic(value.diagnostic);
    return value;
  };
  t.signal.addEventListener('abort',diagnose,{once:true});
  const methodChoice = (href = '/totp-entry', extra = '') => `<!doctype html><section id="method-choice"><a id="choose-authenticator" href="${href}">Use authenticator</a>${extra}</section>`;
  const totpForm = '<!doctype html><form id="totp-form" method="post" action="/code"><input id="totp" name="totp" autocomplete="one-time-code"><button id="submit-totp">Sign in</button></form>';
  const server = http.createServer(async (req, res) => {
    const body = []; for await (const chunk of req) body.push(chunk);
    const form = new URLSearchParams(Buffer.concat(body).toString());
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.url === '/mail-start') { res.end('<!doctype html><form id="password-form" method="post" action="/mail-password"><input id="login" name="login"><input id="password" name="password" type="password"><button id="submit-password">Continue</button></form>'); return; }
    if (req.url === '/mail-password' && req.method === 'POST') {
      assert.equal(form.get('password'), 'SYNTHETIC_PASSWORD');
      res.end('<!doctype html><section id="method-choice"><a id="choose-email" href="/mail-entry">Use email</a><a id="choose-authenticator" href="/totp-entry">Use authenticator</a></section>'); return;
    }
    if (req.url === '/mail-entry') { res.end('<!doctype html><form id="email-form" action="/mail-code" method="post"><input id="mail-code" name="code" autocomplete="one-time-code"><button id="submit-email">Continue</button></form>'); return; }
    if (req.url === '/mail-code' && req.method === 'POST') {
      mailSubmits++; assert.equal(form.get('code'), '123456');
      res.end('<!doctype html><h1 id="mail-account">Synthetic email login complete</h1>'); return;
    }
    if (req.url.startsWith('/password') && req.method === 'POST') {
      passwordSubmits++; assert.equal(form.get('login'), 'SYNTHETIC_LOGIN'); assert.equal(form.get('password'), 'SYNTHETIC_PASSWORD');
      if (req.url.includes('follow')) { res.end(methodChoice()); return; }
      res.end(req.url.includes('segmented') ? '<!doctype html><form id="totp-form" method="post" action="/code" oninput="if([...this.elements].every(e=>e.value.length===1))this.requestSubmit()">' + Array.from({ length: 6 }, (_, i) => `<input id="d${i}" name="d${i}" maxlength="1" autocomplete="one-time-code">`).join('') + '</form>' : '<!doctype html><form id="totp-form" method="post" action="/code"><input id="totp" name="totp" autocomplete="one-time-code"><button id="submit-totp">Sign in</button></form>'); return;
    }
    if (req.url === '/code' && req.method === 'POST') {
      // Distinguish a completed synthetic POST response from a later private
      // browser observation/transport failure. Never print forms, auth values,
      // URLs or raw browser errors, and never repeat the credential submission.
      res.once('finish', () => { codeResponses++; });
      codeSubmits++; const code = form.get('totp') || Array.from({ length: 6 }, (_, i) => form.get(`d${i}`)).join('');
      assert.ok([Date.now() - 30000, Date.now(), Date.now() + 30000].some(now => code === deriveAgentSecretTotp(seed, now)));
      res.setHeader('Set-Cookie', 'auth_fixture=SYNTHETIC_AUTH; HttpOnly; Path=/; SameSite=Strict'); res.end('<!doctype html><h1 id="account">Synthetic account</h1>'); return;
    }
    if (req.url === '/sms') { res.end('<!doctype html><form id="sms-form" method="post"><input autocomplete="one-time-code"></form>'); return; }
    if (req.url === '/totp-entry') { methodFollows++; res.end(totpForm); return; }
    if (req.url.startsWith('/follow-')) {
      const variants = {
        '/follow-unsafe': methodChoice('https://foreign.example.test/totp-entry'),
        '/follow-path': methodChoice('/different-path'),
        '/follow-popup': methodChoice().replace('href=', 'target="_blank" href='),
        '/follow-download': methodChoice().replace('href=', 'download href='),
        '/follow-hidden': methodChoice().replace('id="choose-authenticator"', 'id="choose-authenticator" hidden'),
        '/follow-ambiguous': methodChoice('/totp-entry', '<a id="choose-authenticator" href="/totp-entry">Duplicate</a>'),
        '/follow-sensitive': methodChoice('/totp-entry', '<input type="password">'),
        '/follow-captcha': methodChoice('/totp-entry', '<div id="captcha">Manual verification</div>'),
      };
      res.end(variants[req.url]); return;
    }
    res.end(req.headers.cookie?.includes('auth_fixture=') ? '<!doctype html><h1 id="account">Synthetic account</h1>' : `<!doctype html><form id="password-form" method="post" action="${req.url === '/unsafe' ? 'https://evil.example.test/' : '/password' + (req.url.includes('segmented') ? '?segmented' : req.url === '/with-follow' ? '?follow' : '')}"><input id="login" name="login"><input id="password" name="password" type="password">${req.url === '/ambiguous' ? '<input id="password" type="password">' : ''}<button id="submit-password">Continue</button></form>`);
  });
  const ownedServer=ownFixtureHttpServer(server,t.signal);await ownedServer.listen();
  const origin = `http://127.0.0.1:${server.address().port}`, def = definition(origin), store = memoryStore(def); store.directory = directory;
  let activeStore = store, activeDef = def;
  const companyId = randomUUID(), memberId = randomUUID(), mailAccountId = randomUUID();
  const make = () => { currentFixtureStore = activeStore;nativeExit=null;nativeLog=null;startupDiagnostic=null;evidence.length=0;authenticationTransport.length=0;return new ExtensionVisualBrowser({ dependencies, store: activeStore, authentication: activeDef, testDiagnostics:record,
    mailIdentity: { origin: 'https://trelio.ru', companyId, memberId, scope: 'd'.repeat(64) },
    policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin], lease: { deadlineAt: Date.now() + 150000 }, testHeadless: process.env.TRELIO_VISUAL_EXTENSION_HEADED !== '1' }); };
  let browser = make();
  const navigate = async url => {
    // Navigation starts this exact native browser. Refuse its FIRST startup
    // error here, before authenticate() can merely repeat a retained terminal
    // status and mislabel the failure as a password/transition problem. Keep
    // only the common validated diagnostic, never the image, URL or raw result.
    action='navigate';const result=observe(await browser.call('navigate',{url}));
    assert.ok(nativeAuthenticationNavigationAllowed(result),JSON.stringify({phase,action,state:lastState,reason:lastReason,startupDiagnostic}));
    return result;
  };
  // A timed-out fixture must stop only its own live browser handle, rather
  // than leave it running into the next native test. The original timeout
  // remains a failure; this neither repeats an action nor hides its evidence.
  const abortOwned=()=>browser.abort();t.signal.addEventListener('abort',abortOwned,{once:true});
  try {
    phase='initial_navigation';assert.equal((await navigate(origin)).reason, 'manual_control_active');
    assert.equal((await browser.call('screenshot')).reason, 'manual_control_active');
    assert.equal((await browser.call('authenticate', { password: 'forbidden' })).reason, 'invalid_input');
    phase='first_auth';const result = await browser.call('authenticate'); assert.equal(result.state, 'saved_unverified', result.reason);
    assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC|GEZDGNBV/);
    assert.equal((await browser.call('screenshot')).state, 'ready');
    phase='session_reuse';await browser.close(); browser = make();
    assert.equal((await navigate(origin)).state, 'ready');
    assert.equal((await browser.call('authenticate')).state, 'saved_unverified');
    assert.equal(passwordSubmits, 1); assert.equal(codeSubmits, 1);
    await browser.close();
    phase='segmented_totp';const segmented = recipe(origin); segmented.steps[1].fields.totp = Array.from({ length: 6 }, (_, i) => `#d${i}`); segmented.steps[1].submit = null;
    activeDef = normalizeVisualAuthentication(segmented, { origins: [origin], fixtureOnly: true }); activeStore = memoryStore(activeDef); activeStore.directory = directory; browser = make();
    await navigate(`${origin}/segmented`);
    assert.equal((await browser.call('authenticate')).state, 'saved_unverified');
    assert.equal(passwordSubmits, 2); assert.equal(codeSubmits, 2, 'auto-submit OTP has no additional click/submission');
    await browser.close();
    phase='follow_transition';activeDef = withTransition(origin); activeStore = memoryStore(activeDef); activeStore.directory = directory; browser = make();
    await navigate(`${origin}/with-follow`);
    action='authenticate';const followedAuthentication = observe(await browser.call('authenticate'));
    // Keep the original success requirement. A closed native reason and exact
    // effect counters locate a failed transition without printing credentials,
    // URLs, browser state or private provider output into the hosted log.
    assert.equal(followedAuthentication.state, 'saved_unverified', JSON.stringify({
      reason: followedAuthentication.reason, passwordSubmits, methodFollows, codeSubmits, codeResponses,
      consumedSteps:activeStore.saved.attempt?.steps?.length??null,
      attemptState:['pending','complete'].includes(activeStore.saved.attempt?.state)?activeStore.saved.attempt.state:'none',
    }));
    assert.equal(passwordSubmits, 3); assert.equal(methodFollows, 1); assert.equal(codeSubmits, 3);assert.equal(codeResponses,3);
    await browser.close();
    phase='unsafe_transition_loop';for (const [selectedVariant,route] of [['foreign_origin','/follow-unsafe'],['wrong_path','/follow-path'],
      ['popup','/follow-popup'],['download','/follow-download'],['hidden','/follow-hidden'],['ambiguous','/follow-ambiguous'],
      ['sensitive','/follow-sensitive'],['captcha','/follow-captcha']]) {
      variant=selectedVariant;activeStore = memoryStore(activeDef); activeStore.directory = directory; browser = make();
      await navigate(origin + route);
      action='authenticate';assert.equal(observe(await browser.call('authenticate')).state, 'manual_input_required', route);
      action='screenshot';assert.equal(observe(await browser.call('screenshot')).reason, 'manual_control_active');
      action='counters';assert.equal(methodFollows, 1, 'an unsafe/ambiguous transition never follows its link');
      assert.equal(passwordSubmits, 3); assert.equal(codeSubmits, 3);
      action='close';await browser.close();
    }
    variant='none';action='none';
    await browser.close(); activeDef = def;
    phase='manual_form_loop';for (const route of ['/unsafe', '/ambiguous', '/sms']) {
      activeStore = memoryStore(def); activeStore.directory = directory; browser = make();
      await navigate(origin + route);
      assert.equal((await browser.call('authenticate')).state, 'manual_input_required');
      assert.equal((await browser.call('screenshot')).reason, 'manual_control_active');
      assert.equal(passwordSubmits, 3); assert.equal(codeSubmits, 3, 'untrusted form/SMS never receives stored credentials or TOTP');
      await browser.close();
    }
    phase='mail_factor';const mail = recipe(origin);
    mail.steps[1].factor = 'totp';
    mail.steps.push({ id: 'choose-email', origin, challenge: '#method-choice', factor: 'email',
      action: 'follow', target: '#choose-email', path: '/mail-entry' },
    { id: 'email-code', origin, factor: 'email', challenge: '#email-form',
      fields: { emailOtp: '#mail-code' }, submit: '#submit-email',
      mail: { skillId: 'mail-fixture', sender: 'login@example.test', subjectIncludes: 'Sign in', bodyIncludes: 'Example account', digits: 6 } });
    mail.success = [{ origin, selector: '#mail-account' }];
    mail.credentialCompatibility = { previousRecipes: [def] };
    activeDef = normalizeVisualAuthentication(mail, { origins: [origin], fixtureOnly: true });
    activeStore = memoryStore(def); activeStore.directory = directory; browser = make();
    assert.equal((await browser.call('credentials-status')).state, 'saved_unverified');
    assert.equal(activeStore.saved.schemaVersion, 1, 'status must not migrate the record');
    await navigate(`${origin}/mail-start`);
    await browser.call('authenticate-mail', { mailAccountId });
    let status;
    const until = Date.now() + 30_000;
    do { status = await browser.call('status'); if (status.kind === 'trelio.browser-mail-request/v1') break; await new Promise(resolve => setTimeout(resolve, 100)); } while (Date.now() < until);
    assert.equal(status.kind, 'trelio.browser-mail-request/v1');
    assert.doesNotMatch(JSON.stringify(status), /123456|SYNTHETIC|example\.test/);
    assert.equal((await browser.call('screenshot')).kind, status.kind, 'pending auth never exposes the OTP form');
    const actor = { origin: 'https://trelio.ru', companyId, memberId, accountId: mailAccountId, skillId: 'mail-fixture' };
    await assert.rejects(browser.mailCall({ operation: 'prepare', handle: status.handle, actor: { ...actor, accountId: randomUUID() } }));
    assert.equal((await browser.mailCall({ operation: 'prepare', handle: status.handle, actor })).sender, 'login@example.test');
    const reference = { scope: 'a'.repeat(64), uidValidity: 10, uid: 21, revision: 'b'.repeat(64), originalSha256: 'c'.repeat(64) };
    await browser.mailCall({ operation: 'begin', handle: status.handle, actor,
      payload: { scope: reference.scope, uidValidity: reference.uidValidity, lastUid: reference.uid - 1 } });
    const complete = await browser.mailCall({ operation: 'deliver', handle: status.handle, actor,
      payload: { code: '123456', reference } });
    assert.equal(complete.authenticated, true); assert.equal(mailSubmits, 1);
    // ACK happens in a later mail process, after authentication has released
    // its short mailbox lock. That normal cleanup must not revoke read-back
    // or the one authorized flag write under the still-active browser lease.
    phase='mail_ack';await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal((await browser.mailCall({ operation: 'claim-ack', handle: status.handle, actor, payload: reference })).action, 'mark_seen_once');
    assert.equal((await browser.mailCall({ operation: 'claim-ack', handle: status.handle, actor, payload: reference })).action, 'verify_only');
    assert.equal((await browser.mailCall({ operation: 'record-ack', handle: status.handle, actor,
      payload: { seenVerified: true, writeAttempted: true } })).acknowledgement, 'complete');
    assert.equal(activeStore.saved.password, 'SYNTHETIC_PASSWORD', 'late mail ACK preserves the encrypted credential bundle');
    assert.equal(activeStore.saved.schemaVersion, 2, 'legacy credentials migrate during the same native email attempt');
    assert.equal(activeStore.saved.attempt.mail.acknowledgement, 'complete');
    await assert.rejects(browser.mailCall({ operation: 'deliver', handle: status.handle, actor,
      payload: { code: '123456', reference } }));
    assert.equal(mailSubmits, 1);
  } catch(error) {primaryFailure=error;diagnose();throw error;} finally {
    phase='final_close';
    // A failed body must preserve its original assertion, not wait behind the
    // same browser queue which just failed. Abort only this owned test browser;
    // cancel its failed producer before waiting for the separate HTTP listener.
    // The listener also has its own independent abort path.
    let cleanupFailed=false;
    if(primaryFailure||t.signal.aborted)try{browser.abort();}catch{cleanupFailed=true;}
    try { await ownedServer.stop(); } catch { cleanupFailed=true; }
    try {
      if(!primaryFailure&&!t.signal.aborted)await browser.close().catch(() => browser.abort());
      // A failed sharing-boundary profile is retained, not recursively retried
      // inside finally. Native failure must reach TAP under its original
      // deadline; only a successful scenario asserts full profile disposal.
      if(!primaryFailure&&!t.signal.aborted)await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch { cleanupFailed=true; } finally {
      t.signal.removeEventListener('abort',diagnose);t.signal.removeEventListener('abort',abortOwned);
    }
    // The primary native assertion is the useful failure. A cleanup problem
    // may fail a successful body, but never replace that original evidence.
    if(cleanupFailed&&!primaryFailure)throw new Error('synthetic_visual_auth_cleanup_failed');
  }
});

test('detached authentication uses the same account vault, pins the recipe and exposes no credentials in its owner file', { skip: process.env.TRELIO_VISUAL_NATIVE_TEST !== '1', timeout: 180000 }, async () => {
  const { AsyncEntry } = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-auth-worker-')));
  const server = http.createServer(async (req, res) => {
    const bytes = []; for await (const chunk of req) bytes.push(chunk);
    res.setHeader('Content-Type', 'text/html');
    if (req.method === 'POST') {
      const body = new URLSearchParams(Buffer.concat(bytes).toString()); assert.equal(body.get('password'), 'SYNTHETIC_PASSWORD');
      res.end('<!doctype html><h1 id="account">Synthetic ready account</h1>');
    } else res.end('<!doctype html><form id="password-form" action="/login" method="post"><input id="login" name="login"><input id="password" name="password" type="password"><button id="submit-password">Continue</button></form>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`, legacy = definition(origin), def = compatibleDefinition(origin), start = Date.now();
  const accountId = randomUUID(), companyId = randomUUID(), memberId = randomUUID();
  const env = { TRELIO_ORIGIN: 'https://example.test', TRELIO_SKILL_ID: 'synthetic-visual-auth', TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({ id: accountId }), TRELIO_SKILL_COMPANY_ID: companyId, TRELIO_SKILL_MEMBER_ID: memberId, TRELIO_BROWSER_SESSION_POLICY_JSON: JSON.stringify({ apiVersion: 1, sessionClass: 'protected-snapshot', manualAssist: true, leaseMs: 150000 }), TRELIO_BROWSER_SESSION_STARTED_AT: String(start), TRELIO_BROWSER_SESSION_DEADLINE_AT: String(start + 150000) };
  const scope = visualStorageScope({ origin: 'https://example.test', skillId: env.TRELIO_SKILL_ID, accountId });
  const store = new ProtectedVisualStore({ directory, scope, AsyncEntry });
  const call = (operation, args = {}, authentication = def) => runVisualSession({ origins: [origin], authentication, operation, args, env, fixture: { directory } });
  const untilClosed = async () => {
    for (let i = 0; i < 300; i++) {
      if (!await fs.stat(path.join(store.directory, 'active')).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.fail('owned worker cleanup deadline');
  };
  const diagnostic = () => fs.readFile(path.join(directory, 'fixture-diagnostic.json'), 'utf8').catch(() => 'unavailable');
  let failure;
  try {
    await store.writeCredentials(credential(legacy)); store.close();
    assert.equal((await call('navigate', { url: origin })).state, 'preparing');
    let status;
    for (let i = 0; i < 120; i++) {
      status = await call('status'); if (status.state !== 'preparing') break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.equal(status.state, 'saved_unverified', JSON.stringify({reason:status.reason,diagnostic:await diagnostic()}));
    const changed = recipe(origin); changed.steps[0].fields.password = '#different-password';
    assert.equal((await call('authenticate', {}, changed)).reason, 'observation_mode_mismatch');
    assert.equal((await call('authenticate')).state, 'saved_unverified');
    const owner = await fs.readFile(path.join(store.directory, 'active', 'owner.json'), 'utf8');
    // Do not let a failed assertion print owner.json: even this synthetic
    // worker descriptor contains the private loopback control bearer.
    assert.equal(/SYNTHETIC_PASSWORD|SYNTHETIC_LOGIN|GEZDGNBV/u.test(owner), false, 'owner metadata contains no credential values');
    assert.equal((await call('screenshot')).state, 'ready');
    await call('close'); await untilClosed();
    assert.equal((await store.readCredentials()).attempt.state, 'complete');
    assert.equal((await store.readCredentials()).schemaVersion, 2, 'detached worker upgrades the real encrypted record without another form');
  } catch(error) { failure=error; }
  finally {
    let stopped=false,evidence='';
    try {
      await call('close'); await untilClosed(); stopped=true; await store.remove();
    } catch(error) {
      // Preserve the FIRST native authentication assertion. Cleanup is not
      // permission to erase an active profile, kill a disk PID or hide that
      // error behind an untilClosed timeout. Same bounded cleanup budget.
      failure ||= error;
    } finally {
      store.close();
      server.closeAllConnections(); await new Promise(resolve=>server.close(resolve));
      if(failure)evidence=await diagnostic();
      if(stopped)await fs.rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:200});
    }
    if(failure){
      // The fixture writer accepts closed stages/counts only, never the
      // credential bundle, owner descriptor, browser content or native stderr.
      failure.message+=`; synthetic authentication worker evidence: ${evidence}`;
      throw failure;
    }
  }
});


test('native document-bound login verifies two forms, rejects sibling paths and starts a fresh attempt after logout', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 90000,
}, async t => {
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-document-auth-')));
  const authPath = '/work/authform.html', alternatePath = '/work/sign-in', mainPath = '/work/mainform.html';
  const emptyForm = '<!doctype html><form id="login-form" action=""><input id="login" name="login" autocomplete="username"><input id="password" name="password" type="password" autocomplete="current-password"><button id="submit" disabled>Sign in</button></form>';
  // Model the provider's actual client-side handler on an independent
  // disposable site. Both inputs are required to enable the button. The
  // native fallback would use GET without the guard.
  const client = `<script>
  const form=document.getElementById('login-form');
  form.addEventListener('input',()=>{
    if(!location.search.includes('stayDisabled')&&form.elements.login.value&&form.elements.password.value)
      document.getElementById('submit').disabled=false;
  });
  form.addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget;if(form.method!=='post')return;
    const verified=await fetch('/work/login',{method:'POST',body:new URLSearchParams(new FormData(form))});
    if(verified.ok)location.assign('${mainPath}');
  })</script>`;
  // Model an alternate deployment using a native, separately pinned POST.
  const alternateForm = (action, method) => `<!doctype html><form id="alternate" action="${action}" method="${method}"><input type="text" name="login"><input name="password" type="password"><button type="submit">Sign in</button></form>`;
  let submissions = 0, leaked = false, verified = false, unblockBoot;
  const firstBoot = new Promise(resolve => { unblockBoot = resolve; });
  const listener = http.createServer(async (req, res) => {
    leaked ||= /SYNTHETIC_(?:LOGIN|PASSWORD)/u.test(req.url);
    if (['/work/login', '/work/session'].includes(req.url) && req.method === 'POST') {
      const body = [];
      for await (const chunk of req) body.push(chunk);
      const fields = new URLSearchParams(Buffer.concat(body).toString());
      verified = fields.get('login') === 'SYNTHETIC_LOGIN' && fields.get('password') === 'SYNTHETIC_PASSWORD';
      submissions++;
      if (submissions === 1) await firstBoot;
      if (verified && req.url === '/work/session') res.writeHead(303, { location: mainPath }).end();
      else res.writeHead(verified ? 204 : 403).end();
      return;
    }
    if (req.url === '/work/logout') {
      verified = false;
      res.writeHead(303, { location: alternatePath }).end();
      return;
    }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (req.url === mainPath && verified) res.end('<!doctype html><h1 id="account">Ready</h1>');
    else if (req.url === alternatePath) res.end(alternateForm('/work/session', 'post'));
    else if (req.url === `${alternatePath}?invalid=method`) res.end(alternateForm('/work/session', 'get'));
    else if (req.url === `${alternatePath}?invalid=target`) res.end(alternateForm('/work/session?unreviewed', 'post'));
    else res.end(emptyForm + client);
  });
  const server = ownFixtureHttpServer(listener, t.signal);
  let browser;
  try {
    await server.listen();
    const origin = `http://127.0.0.1:${listener.address().port}`;
    const authentication = normalizeVisualAuthentication({
      postSubmitTimeoutMs: 300_000,
      steps: [{ id: 'login', origin, documentPath: authPath, protectedPasswordPost: true, challenge: '#login-form',
        fields: { login: '#login', password: '#password' }, submit: '#submit' }, {
        id: 'alternate', origin, documentPath: alternatePath, postActionPath: '/work/session',
        protectedPasswordPost: true, challenge: '#alternate',
        fields: { login: '#alternate input[type="text"]', password: '#alternate input[type="password"]' },
        submit: '#alternate button[type="submit"]',
      }],
      success: [{ origin, documentPath: mainPath, selector: '#account' }],
    }, { origins: [origin], fixtureOnly: true });
    const store = memoryStore(authentication); store.directory = directory;
    const open = () => new ExtensionVisualBrowser({ dependencies, store, authentication,
      policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), origins: [origin],
      presentation: 'hidden', lease: { deadlineAt: Date.now() + 70000 } });
    const waitAuth = async () => {
      const deadline = Date.now() + 30_000;
      let state;
      do {
        state = await browser.call('status');
        if (state.state !== 'preparing') return state;
        await sleep(100);
      } while (Date.now() < deadline);
      assert.fail('native authentication did not settle');
    };
    const authenticate = async () => {
      assert.equal((await browser.call('authenticate')).state, 'preparing');
      return waitAuth();
    };
    browser = open();
    assert.ok(nativeAuthenticationNavigationAllowed(await browser.call('navigate', { url: `${origin}/test/authform.html` })));
    const refused = await authenticate();
    assert.equal(refused.reason, 'authentication_required');
    // A blocked observation describes that command alone. Polling the same
    // worker must still explain why sign-in stopped before the first input.
    const blocked = await browser.call('screenshot');
    assert.equal(blocked.reason, 'manual_control_active');
    assert.equal(Object.hasOwn(blocked, 'image'), false);
    assert.equal((await browser.call('status')).reason, refused.reason);
    assert.equal((await browser.call('show-login')).reason, 'manual_window_not_open');
    assert.equal((await browser.call('status')).reason, refused.reason);
    // Completing the handoff retires the diagnostic. Saving the profile
    // alone does not establish that the site accepted a login.
    const finished = await browser.call('ready');
    assert.equal(finished.state, 'saved_unverified');
    assert.equal((await browser.call('status')).reason, 'none');
    assert.equal(submissions, 0);
    assert.equal(store.saved.attempt, null, 'a neighboring publication cannot spend the credential attempt');
    for (const invalid of ['method', 'target']) {
      // Start each negative case from a blank worker. An unrecognized live
      // password page deliberately retains its own protected navigation gate.
      await browser.close(); browser = open();
      const observed = await browser.call('navigate', { url: `${origin}${alternatePath}?invalid=${invalid}` });
      assert.ok(nativeAuthenticationNavigationAllowed(observed), `${invalid}: ${observed.state}/${observed.reason}`);
      assert.equal((await authenticate()).reason, 'authentication_required');
      assert.equal(store.saved.attempt, null, 'an unreviewed POST or a GET cannot spend the attempt');
    }
    await browser.close(); browser = open();
    assert.ok(nativeAuthenticationNavigationAllowed(await browser.call('navigate', { url: `${origin}${authPath}?sysver=fixture` })));
    assert.equal((await browser.call('authenticate')).state, 'preparing');
    // Both commands see the original in-flight attempt. A second authenticate
    // cannot submit again and a screenshot cannot expose credential fields.
    assert.equal((await browser.call('authenticate')).state, 'preparing');
    assert.equal((await browser.call('screenshot')).state, 'preparing');
    unblockBoot();
    const first = await waitAuth();
    assert.equal(first.state, 'saved_unverified', first.reason);
    assert.equal(submissions, 1);
    assert.equal(verified, true);
    assert.equal(leaked, false);
    assert.equal((await browser.call('screenshot')).state, 'ready');
    assert.equal((await authenticate()).state, 'saved_unverified');
    assert.equal(submissions, 1, 'a verified session needs no new password attempt');
    assert.ok(nativeAuthenticationNavigationAllowed(await browser.call('navigate', { url: `${origin}/work/logout` })));
    assert.equal(verified, false);
    const second = await authenticate();
    assert.equal(second.state, 'saved_unverified', second.reason);
    assert.equal(submissions, 2);
    assert.equal(verified, true);
    assert.equal(leaked, false);
    assert.equal((await browser.call('screenshot')).state, 'ready');
    await browser.close(); browser = open();
    assert.ok(nativeAuthenticationNavigationAllowed(await browser.call('navigate', { url: `${origin}${authPath}?stayDisabled` })));
    const uncertain = await authenticate();
    assert.equal(uncertain.reason, 'authentication_unknown');
    // Even when input already happened, no blocked command may discard the
    // original uncertainty or grant a new attempt.
    assert.equal((await browser.call('screenshot')).reason, 'manual_control_active');
    assert.equal((await browser.call('authenticate')).reason, 'manual_control_active');
    assert.equal((await browser.call('status')).reason, uncertain.reason);
    assert.equal(submissions, 2, 'the host cannot force a disabled site button');
    assert.equal(store.saved.attempt.state, 'pending', 'input events keep the existing one-attempt fence');
    await browser.close(); browser = open();
    assert.ok(nativeAuthenticationNavigationAllowed(await browser.call('navigate', { url: `${origin}${authPath}?sysver=fixture` })));
    assert.equal((await authenticate()).reason, 'authentication_unknown');
    assert.equal(submissions, 2, 'a new browser cannot replay an unresolved attempt');
  } finally {
    unblockBoot();
    try { await browser?.close(); } finally {
      await server.stop();
      // Chromium can release its last Windows file handles after the fixture has closed.
      // Retry disposal of the temporary profile only. The browser test is never rerun here.
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }
});

test('native manual ready hands the live signed document back without closing or replaying it', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 90000,
}, async t => {
  const dependencies = await loadVisualDependencies({ root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-live-handoff-')));
  let visits = 0, writes = 0, windowController, browser;
  const listener = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (req.url !== '/work/') return res.end('');
    visits++;
    // This application has state only in the open document. A new request,
    // even with the same cookies, cannot reproduce the human's workspace.
    res.end(visits === 2 ? '<!doctype html><h1 id="account">Workspace</h1><script>onbeforeunload=e=>e.preventDefault()</script>'
      : '<!doctype html><p>Start</p>');
  });
  const server = ownFixtureHttpServer(listener, t.signal);
  try {
    await server.listen();
    const origin = `http://127.0.0.1:${listener.address().port}`, url = origin + '/work/';
    const authentication = normalizeVisualAuthentication({
      steps: [{ ...recipe(origin).steps[0], documentPath: '/work/login', protectedPasswordPost: true }],
      success: [{ origin, documentPath: '/work/', selector: '#account' }],
    }, { origins: [origin], fixtureOnly: true });
    const store = memoryStore(authentication), save = store.write;
    store.directory = directory;
    store.write = async value => { writes++; await save(value); };
    browser = new ExtensionVisualBrowser({ dependencies, store, authentication, origins: [origin],
      policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), profileAuthentication: true,
      presentation: 'hidden', testWindowController: controller => { windowController = controller; },
      lease: { deadlineAt: Date.now() + 75000 } });
    const initial = await browser.call('navigate', { url });
    assert.equal(initial.state, 'ready', initial.reason);
    const setup = await browser.call('setup', { url });
    assert.equal(setup.state, 'manual_input_required', setup.reason);
    const pid = windowController.processId();
    assert.equal((await browser.call('screenshot')).reason, 'manual_control_active');
    assert.equal(writes, 1, 'only the initial hidden profile has stopped');
    const ready = await browser.call('ready');
    assert.equal(ready.state, 'ready', ready.reason);
    assert.equal((await browser.call('status')).state, 'ready');
    assert.equal((await browser.call('ready')).state, 'ready');
    const view = await browser.call('screenshot');
    assert.equal(view.state, 'ready', view.reason);
    assert.equal(view.sessionId, initial.sessionId);
    assert.equal(windowController.processId(), pid);
    assert.equal(visits, 2);
    assert.equal(writes, 1, 'no snapshot of a live browser');
    await browser.close();
    assert.equal(writes, 2, 'normal shutdown persists the final profile once');
  } finally {
    try { await browser?.close(); } finally {
      await server.stop();
      if (!windowController?.running()) await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }
});

test('manual completion accepts only bounded signed exact-origin conditions before identity/storage I/O', async () => {
  const origin = 'https://app.example.test';
  const value = { success: [{ origin, pathPrefix: '/calendar/', selectors: ['#account', '#calendar'], blocked: ['#challenge'] }] };
  assert.deepEqual(normalizeVisualManualCompletion(value, { origins: [origin] }), value);
  for (const bad of [ { ...value, script: 'PRIVATE' }, { success: [] },
    { success: [{ ...value.success[0], origin: 'https://foreign.test' }] },
    { success: [{ ...value.success[0], pathPrefix: '//foreign.test/' }] },
    { success: [{ ...value.success[0], pathPrefix: '/calendar/?token=PRIVATE' }] },
    { success: [{ ...value.success[0], selectors: ['#account', '#account'] }] },
    { success: [{ ...value.success[0], blocked: ['a'.repeat(513)] }] } ]) {
    assert.throws(() => normalizeVisualManualCompletion(bad, { origins: [origin] }), { code: 'invalid_input' });
    assert.equal((await runVisualSession({ origins: [origin], manualCompletion: bad,
      operation: 'setup', args: { url: origin }, env: {} })).reason, 'invalid_input');
  }
});

test('manual completion isolated probe returns only scalar evidence and refuses loading, challenges, duplicates and other pages', () => {
  const origin = 'https://app.example.test'; let listener;
  class Element {
    hidden = false;
    closest() { return null; }
    getBoundingClientRect() { return { width: 30, height: 20 }; }
    get value() { throw Error('credential values must never be read'); }
  }
  const nodes = new Map([['#account', [new Element()]], ['#calendar', [new Element()]]]);
  const window = {}; window.top = window;
  const location = { origin, pathname: '/calendar/day' };
  const document = { readyState: 'complete', querySelectorAll: selector => nodes.get(selector) || [] };
  const scope = { window, document, location, HTMLElement: Element,
    crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000001' },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    chrome: { runtime: { id: 'fixture', onMessage: { addListener(fn) { listener = fn; } } } } };
  const policy = { success: [{ origin, pathPrefix: '/calendar/', selectors: ['#account', '#calendar'], blocked: ['#challenge'] }] };
  vm.runInNewContext(`(${installVisualAuthentication.toString()})(null,${JSON.stringify(policy)})`, scope);
  const probe = () => { let result; listener({ kind: 'manual-completion-probe' }, { id: 'fixture' }, value => { result = value; }); return JSON.parse(JSON.stringify(result)); };
  assert.deepEqual(probe(), { state: 'success', documentId: '00000000-0000-4000-8000-000000000001' });
  for (const state of ['loading', 'interactive']) { document.readyState = state; assert.deepEqual(probe(), { state: 'unknown' }); }
  document.readyState = 'complete';
  nodes.set('input[type="password"],input[autocomplete="one-time-code" i]', [new Element()]);
  assert.deepEqual(probe(), { state: 'unknown' }); nodes.delete('input[type="password"],input[autocomplete="one-time-code" i]');
  nodes.set('#challenge', [new Element()]); assert.deepEqual(probe(), { state: 'unknown' }); nodes.delete('#challenge');
  nodes.set('#calendar', [new Element(), new Element()]); assert.deepEqual(probe(), { state: 'unknown' }); nodes.set('#calendar', [new Element()]);
  location.origin = 'https://foreign.test'; assert.deepEqual(probe(), { state: 'unknown' }); location.origin = origin;
  location.pathname = '/login'; assert.deepEqual(probe(), { state: 'unknown' });

  // The live login handshake uses the credential recipe, never the broader
  // path prefix of manual completion. No value getter should run here.
  const auth = normalizeVisualAuthentication({
    steps: [{ ...recipe(origin).steps[0], documentPath: '/login', manual: ['#second-factor'] }],
    success: [{ origin, documentPath: '/calendar/day', selector: '#account' }],
  }, { origins: [origin] });
  vm.runInNewContext(`(${installVisualAuthentication.toString()})(${JSON.stringify(auth)},null)`, scope);
  const resume = () => {
    let result;
    listener({ kind: 'authentication-resume' }, { id: 'fixture' }, value => { result = value; });
    return JSON.parse(JSON.stringify(result));
  };
  for (const pathname of ['/calendar/day/other', '/other/day', '/login']) {
    location.pathname = pathname;
    assert.deepEqual(resume(), { state: 'unknown' });
  }
  location.pathname = '/calendar/day';
  for (const selector of ['#password-form', '#second-factor', 'input[type="password"],input[autocomplete="one-time-code" i]']) {
    nodes.set(selector, [new Element()]);
    assert.deepEqual(resume(), { state: 'unknown' });
    nodes.delete(selector);
  }
  nodes.set('#account', [new Element(), new Element()]);
  assert.deepEqual(resume(), { state: 'unknown' });
  nodes.set('#account', [new Element()]);
  assert.deepEqual(resume(), { state: 'success', documentId: '00000000-0000-4000-8000-000000000001' });
});

test('public search manual recovery requires the exact query and only reports a visible site challenge', () => {
  const origin = 'https://search.example.test', query = 'code + кириллица';
  const policy = normalizeVisualManualCompletion({
    success: [{ origin, pathPrefix: '/search', selectors: ['#results'], blocked: ['#captcha'] }],
    publicSearch: { parameter: 'q', field: 'textarea[name="q"]',
      captcha: [{ origin, pathPrefix: '/challenge', selector: '#captcha' }] },
  }, { origins: [origin] });
  assert.throws(() => normalizeVisualManualCompletion({ ...policy, publicSearch: { ...policy.publicSearch,
    captcha: [{ origin: 'https://foreign.test', pathPrefix: '/challenge', selector: '#captcha' }] } }, { origins: [origin] }));
  class Element {
    hidden = false;
    closest() { return null; }
    getBoundingClientRect() { return { width: 30, height: 20 }; }
  }
  class PublicQuery extends Element { value = query; }
  const field = new PublicQuery(), captcha = new Element();
  const nodes = new Map([['textarea[name="q"]', [field]], ['#results', [new Element()]], ['#captcha', []]]);
  const window = {}; window.top = window;
  const setUrl = (path, terms = []) => {
    const url = new URL(path, origin);
    for (const term of terms) url.searchParams.append('q', term);
    scope.location = url;
  };
  let listener;
  const documentId = '00000000-0000-4000-8000-000000000001';
  const scope = { window, URL, HTMLElement: Element, HTMLTextAreaElement: PublicQuery, HTMLInputElement: class extends Element {},
    document: { readyState: 'complete', querySelectorAll: selector => nodes.get(selector) || [] },
    crypto: { randomUUID: () => documentId },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    chrome: { runtime: { id: 'fixture', onMessage: { addListener(fn) { listener = fn; } } } } };
  vm.runInNewContext(`(${installVisualAuthentication.toString()})(null,${JSON.stringify(policy)})`, scope);
  const probe = (expected = query) => {
    let result;
    listener({ kind: 'manual-completion-probe', query: expected }, { id: 'fixture' }, value => { result = value; });
    return JSON.parse(JSON.stringify(result));
  };
  setUrl('/search', [query]);
  assert.deepEqual(probe(), { state: 'success', documentId });
  field.value = 'earlier query'; assert.deepEqual(probe(), { state: 'unknown' }); field.value = query;
  setUrl('/search', ['earlier query']); assert.deepEqual(probe(), { state: 'unknown' });
  setUrl('/search', [query, query]); assert.deepEqual(probe(), { state: 'unknown' });
  setUrl('/search/other', [query]); assert.deepEqual(probe(), { state: 'unknown' });
  setUrl('/challenge'); assert.deepEqual(probe(), { state: 'unknown' });
  nodes.set('#captcha', [captcha]); assert.deepEqual(probe(), { state: 'captcha', documentId });
  assert.deepEqual(probe(null), { state: 'unknown' });
  captcha.hidden = true; assert.deepEqual(probe(), { state: 'unknown' }); captcha.hidden = false;
  setUrl('https://foreign.test/challenge'); assert.deepEqual(probe(), { state: 'unknown' });
});

test('signed PIN locators belong to the fingerprint and cannot redefine protected password POST', () => {
  assert.equal(VISUAL_AUTHENTICATION_CONTROLS_API, 'trelio.protected-browser-auth-controls/v1');
  const origin = 'https://fixture.example.test';
  const pin = (password, extra = {}) => normalizeVisualAuthentication({
    steps: [{ id: 'pin', origin, challenge: '#challenge', fields: { password }, submit: null, ...extra }],
    success: [{ origin, selector: '#account' }] }, { origins: [origin] });
  const ordered = ['#one', '#two', '#three', '#four'];
  assert.notEqual(visualAuthenticationFingerprint(pin(ordered)), visualAuthenticationFingerprint(pin(ordered.toReversed())));
  assert.notEqual(visualAuthenticationFingerprint(pin('cells:4')), visualAuthenticationFingerprint(pin('cells:6')));
  assert.deepEqual(pin('centers:800x600:20,20;70,20').steps[0].fields.password, ['centers:800x600:20,20;70,20']);
  for (const invalid of [['cells:4', '#other'], 'centers:800x600:0,600', 'cells:0', ['#one', '#one']])
    assert.throws(() => pin(invalid), { code: 'invalid_input' });
  assert.throws(() => pin(null, { fields: { password: 'cells:4', login: '#user' },
    protectedPasswordPost: true, documentPath: '/pin', submit: '#sign' }), { code: 'invalid_input' });
});

test('signed browser authentication uses one stored password for anonymous PIN cells', {
  skip: process.env.TRELIO_VISUAL_EXTENSION_TEST !== '1', timeout: 120_000,
}, async t => {
  const { codeForm } = await import('./fixtures/secret-code-form.mjs');
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'skill-pin-')));
  const dependencies = await loadVisualDependencies({
    root: fileURLToPath(new URL('../host-runtime/scripts/visual-browser-dependencies/', import.meta.url)), install: false });
  let browser, accepted = 0, rejected = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/accepted') accepted++;
    if (req.url === '/rejected') rejected++;
    res.setHeader('Content-Type', 'text/html');
    res.end(req.url === '/pin' ? codeForm() : '');
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  t.signal.addEventListener('abort', () => browser?.abort(), { once: true });
  try {
    await listener.listen();
    const origin = 'http://127.0.0.1:' + server.address().port;
    for (const password of ['cells:4', [1, 2, 3, 4].map(i => 'label:nth-child(' + i + ') input')]) {
      const authentication = normalizeVisualAuthentication({ steps: [
        { id: 'pin', origin, challenge: '#challenge', fields: { password }, submit: null },
      ], success: [{ origin, selector: '#account' }] }, { origins: [origin], fixtureOnly: true });
      const store = memoryStore(authentication);
      store.directory = directory;
      await store.writeCredentials({ ...credential(authentication), password: '0731' });
      browser = new ExtensionVisualBrowser({ dependencies, store, authentication, origins: [origin],
        policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }), testHeadless: true,
        lease: { deadlineAt: Date.now() + 60_000 } });
      const opened = await browser.call('navigate', { url: origin + '/pin' });
      assert.ok(nativeAuthenticationNavigationAllowed(opened), opened.reason);
      const result = await browser.call('authenticate');
      assert.equal(result.state, 'saved_unverified', result.reason);
      assert.doesNotMatch(JSON.stringify(result), /0731/u);
      await browser.close();
      browser = null;
    }
    assert.deepEqual([accepted, rejected], [2, 0]);
  } finally {
    await browser?.close().catch(() => browser.abort());
    await listener.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
});
