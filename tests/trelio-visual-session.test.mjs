import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { runVisualSession, runStandaloneVisualBrowser, resumeVisualBrowserSession, withVisualOwnerFileLock, readVisualOwner,
  publishVisualWorkerOwner, retireVisualWorkerOwner, visualSessionBinding, createVisualIdleSupervisor, createVisualStartupRead,
  VISUAL_IDLE_TIMEOUT_MS, closeVisualExecutionSessions, acquireVisualAccountSession, updateVisualAccountQueue,
  normalizeVisualAuthentication, visualAuthenticationFingerprint,
  createVisualControlServer, } from '../host-runtime/scripts/trelio-visual-session.mjs';
import { BROWSER_PROFILE_LIMIT_ERROR, browserExecutionDirectory } from '../host-runtime/scripts/trelio-browser-session.mjs';
import { visualMcpResult, visualStartupDiagnostic, visualStatus } from '../host-runtime/scripts/trelio-visual-result.mjs';
import { ProtectedVisualStore, visualNamedProfileStorageScope, visualStandaloneStorageScope, visualStorageScope } from '../host-runtime/scripts/trelio-visual-store.mjs';
import { loadVisualDependencies } from '../host-runtime/scripts/trelio-visual-bootstrap.mjs';
import { resolveVisualWorkerNode } from '../host-runtime/scripts/trelio-visual-node.mjs';
import { PROCESS_DIAGNOSTIC_CODES, ProcessDiagnosticError, parseProcessDiagnostic,
  processDiagnosticCauseCode } from '../host-runtime/scripts/trelio-process-diagnostics.mjs';
import { readPrivateJsonFile, writePrivateJsonFile } from '../host-runtime/scripts/trelio-workspace.mjs';
import { ownFixtureHttpServer } from './fixtures/visual-owned-http.mjs';
import { ExtensionVisualBrowser } from '../host-runtime/scripts/trelio-visual-extension-browser.mjs';
import { createVisualOriginPolicy } from '../host-runtime/scripts/trelio-visual-browser.mjs';
import { handleLocalMcpMessage } from '../host-runtime/scripts/trelio-remote-mcp.mjs';

test('exact text capture validates a canonical signed-origin HTTPS address before session or account I/O', async () => {
  const url = 'https://example.test/public/item';
  const env = new Proxy({}, { get() { throw Error('unexpected identity or storage access'); } });
  for (const [operation, args, observationMode] of [
    ['read-dom', {}, 'text'],
    ['navigate', { url, expectedDocumentUrl: url + '/other' }, 'text'],
    ['read-text', { expectedDocumentUrl: 'https://elsewhere.test/public/item' }, 'text'],
    ['read-text', { expectedDocumentUrl: url + '?token=synthetic' }, 'text'],
    ['read-text', { expectedDocumentUrl: url + '#other' }, 'text'],
    ['read-text', { expectedDocumentUrl: url }, 'image'],
    ['read-text', { expectedDocumentUrl: url, query: 'ignore' }, 'text'],
    ['read-text', { expectedDocumentUrl: url, offset: -1 }, 'text'],
    ['click', { frameId: 'f', x: 0, y: 0, expectedDocumentUrl: url }, 'text'],
  ]) assert.equal((await runVisualSession({ origins: ['https://example.test'], operation, args, observationMode, env })).reason, 'invalid_input');
});

test('profile size failure crosses the local control boundary with a readable limit', async t => {
  const token = 'a'.repeat(64);
  const diagnostic = visualStartupDiagnostic('profile_restore', undefined, { code: 'VISUAL_PROFILE_TOO_LARGE' });
  const control = createVisualControlServer({ token, async dispatch(operation) {
    return operation === 'close' ? visualStatus('error', 'profile_too_large')
      : visualStatus('error', 'profile_too_large', { diagnostic });
  } });
  const listener = ownFixtureHttpServer(control, t.signal);
  t.after(() => listener.stop());
  await listener.listen();
  const url = `http://127.0.0.1:${control.address().port}/command`;
  const call = (operation, headers) => fetch(url, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ operation, args: {} }),
  }).then(response => response.json());
  const headers = { 'x-trelio-visual-startup-diagnostics': '2', 'x-trelio-visual-profile-limit': '1' };
  const restored = await call('status', headers);
  assert.equal(restored.diagnostic.code, 'profile_too_large');
  assert.match(JSON.parse(visualMcpResult(restored).content[0].text).instruction, /отдельном профиле/u);
  const closed = visualMcpResult(await call('close', headers), { standaloneOperation: 'close' });
  assert.equal(closed.isError, true);
  assert.match(JSON.parse(closed.content[0].text).message, /64 МиБ/u);
  assert.match(JSON.parse(closed.content[0].text).instruction, /проверьте результат/iu);
  const legacy = await call('status', { 'x-trelio-visual-startup-diagnostics': '2' });
  assert.equal(legacy.reason, 'storage_unavailable');
  assert.equal(legacy.diagnostic.code, 'storage_unavailable');
});

test('standalone login guidance waits for the owner and verifies the open tab before navigating', () => {
  const instruction = (operation, result) =>
    JSON.parse(visualMcpResult(result, { standaloneOperation: operation }).content[0].text).instruction;
  const manual = visualStatus('manual_input_required', 'none', {
    sessionId: randomUUID(), hasStoredSession: false, manualWindowPresentation: 'focused',
  });
  assert.match(instruction('wait', manual), /user confirms completion.*ready.*same profileId.*read-text/u);
  assert.match(instruction('ready', visualStatus('ready')), /read-text.*without navigating/u);
  assert.equal(instruction('ready', visualStatus('saved_unverified')), undefined);
  const saved = visualStatus('saved_unverified', 'none', { hasStoredSession: true });
  assert.match(instruction('ready', saved), /navigate.*verify sign-in with read-text/u);
  assert.equal(instruction('wait', saved), undefined);
});

test('standalone browser recovery checks the interrupted step after reopening', () => {
  for (const reason of ['session_closed', 'browser_process_lost', 'lease_expired']) {
    const failure = visualStatus('error', reason);
    const result = visualMcpResult(failure, { standaloneOperation: 'read-text' });
    const { instruction } = JSON.parse(result.content[0].text);
    assert.equal(result.isError, true);
    assert.match(instruction, /with navigate in the same profile/u);
    assert.match(instruction, /Read the page to check whether the interrupted step is still open/u);
    assert.match(instruction, /return to that step within the user’s existing authorization/u);
    assert.match(instruction, /Verify the outcome of any previous submission before repeating it/u);
    assert.match(instruction, /report the observed blocker at that step/u);
    assert.equal(JSON.parse(visualMcpResult(failure).content[0].text).instruction, undefined);
  }
});

test('a disconnected authenticated file request cancels only its own worker command', async t => {
  const token = 'a'.repeat(64), entered = Promise.withResolvers(), aborted = Promise.withResolvers();
  const control = createVisualControlServer({ token, async dispatch(operation, args, signal) {
    if (operation === 'status') {
      assert.equal(signal, undefined);
      return visualStatus('closed');
    }
    assert.equal(operation, 'download-attachment');
    entered.resolve();
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    aborted.resolve();
    return visualStatus('error', 'operation_failed');
  } });
  const listener = ownFixtureHttpServer(control, t.signal);
  t.after(() => listener.stop());
  await listener.listen();
  const url = 'http://127.0.0.1:' + control.address().port + '/command';
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const cancel = new AbortController();
  const rejected = assert.rejects(fetch(url, { method: 'POST', headers, signal: cancel.signal,
    body: JSON.stringify({ operation: 'download-attachment', args: { frameId: randomUUID(), x: 1, y: 1 } }) }), { name: 'AbortError' });
  await entered.promise;
  cancel.abort();
  await Promise.all([rejected, aborted.promise]);
  const status = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ operation: 'status', args: {} }) });
  assert.equal((await status.json()).state, 'closed');
});

test('presentation validation precedes identity/storage and an old worker cannot silently become hidden', async t => {
  const unreadable = new Proxy({}, { get() { throw Error('identity must not be accessed'); } });
  for (const options of [{ profileAuthentication: 'true' }, { profileAuthentication: true, externalNavigation: false }]) {
    assert.equal((await runVisualSession({ origins: ['https://example.test'], operation: 'status',
      env: unreadable, ...options })).reason, 'invalid_input');
  }
  const fieldPolicy = { origins: ['https://example.test'], labels: ['Start date'] };
  const fieldCheck = { id: 'date', label: 'Start date', match: 'equals', values: ['2030-05-12'] };
  for (const change of [{ args: { checks: [fieldCheck] } }, { fieldCheckPolicy: fieldPolicy, args: { checks: [{ ...fieldCheck, label: 'Password' }] } },
    { fieldCheckPolicy: { ...fieldPolicy, origins: ['https://foreign.test'] }, args: {} }]) {
    assert.equal((await runVisualSession({ origins: ['https://example.test'], operation: 'read-text', observationMode: 'text', semanticControls: true,
      env: unreadable, ...change })).reason, 'invalid_input');
  }
  assert.equal((await runVisualSession({ origins: ['https://example.test'], operation: 'status', presentation: 'invalid', env: unreadable })).reason, 'invalid_input');
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-presentation-')));
  const now = Date.now();
  const env = { TRELIO_ORIGIN: 'https://example.test', TRELIO_SKILL_ID: 'synthetic-presentation',
    TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({ id: randomUUID() }), TRELIO_SKILL_COMPANY_ID: randomUUID(),
    TRELIO_SKILL_MEMBER_ID: randomUUID(), TRELIO_BROWSER_SESSION_POLICY_JSON: JSON.stringify({
      apiVersion: 1, sessionClass: 'protected-snapshot', manualAssist: true, leaseMs: 120000 }),
    TRELIO_BROWSER_SESSION_STARTED_AT: String(now), TRELIO_BROWSER_SESSION_DEADLINE_AT: String(now + 120000) };
  let calls = 0;
  const server = http.createServer((_request, response) => { calls++; response.end(JSON.stringify(visualStatus('closed'))); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(directory, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${server.address().port}`, binding = visualSessionBinding(env);
  const active = path.join(directory, 'visual-browser', binding.scope, 'active');
  await fs.mkdir(active, { recursive: true, mode: 0o700 });
  const file = path.join(active, 'owner.json');
  const legacy = { schemaVersion: 1, scope: binding.scope, bindingHash: binding.bindingHash,
    token: 'a'.repeat(64), pid: process.pid, port: server.address().port, deadlineAt: binding.deadlineAt };
  await writePrivateJsonFile(file, { ...legacy, externalNavigation: true, profileAuthentication: true });
  assert.equal((await runVisualSession({ origins: [origin], externalNavigation: true,
    operation: 'navigate', args: { url: origin }, env, fixture: { directory } })).reason, 'observation_mode_mismatch');
  await writePrivateJsonFile(file, legacy);
  const invoke = (operation, presentation) => runVisualSession({ origins: [origin], operation, presentation,
    args: operation === 'navigate' ? { url: origin } : {}, env, fixture: { directory } });
  assert.equal((await invoke('navigate', 'hidden')).reason, 'observation_mode_mismatch');
  assert.equal(calls, 0, 'mode mismatch must not dispatch any browser operation');
  assert.equal((await invoke('status', 'hidden')).state, 'closed', 'the original owner can still inspect/close safely');
  assert.equal((await invoke('navigate', 'windowed')).state, 'closed', 'omitted legacy presentation stays windowed');
  assert.equal((await runVisualSession({ origins: [origin], externalNavigation: true,
    operation: 'navigate', args: { url: origin }, env, fixture: { directory } })).reason, 'observation_mode_mismatch',
  'an explicit switch still cannot change a running legacy browser');
  await writePrivateJsonFile(file, { ...legacy, presentation: 'hidden' });
  assert.equal((await invoke('navigate', 'windowed')).reason, 'observation_mode_mismatch');
  assert.equal((await readVisualOwner(file)).deadlineAt, binding.deadlineAt, 'presentation never renews the original lease');
  const pinned = { ...legacy, presentation: 'hidden', observationMode: 'text', semanticControls: true,
    fieldCheckPolicy: { origins: [origin], labels: ['Start date'] } };
  await writePrivateJsonFile(file, pinned);
  const before = calls;
  const changed = await runVisualSession({ origins: [origin], operation: 'read-text', observationMode: 'text',
    presentation: 'hidden', semanticControls: true, fieldCheckPolicy: { origins: [origin], labels: ['End date'] },
    env, fixture: { directory } });
  assert.equal(changed.reason, 'observation_mode_mismatch'); assert.equal(calls, before);
  const completion = { success: [{ origin, pathPrefix: '/', selectors: ['#account'], blocked: ['#challenge'] }] };
  await writePrivateJsonFile(file, { ...legacy, manualCompletion: completion });
  const withCompletion = policy => runVisualSession({ origins: [origin], operation: 'navigate', args: { url: origin },
    manualCompletion: policy, env, fixture: { directory } });
  const dispatches = calls;
  assert.equal((await withCompletion(null)).reason, 'observation_mode_mismatch');
  assert.equal((await withCompletion({ success: [{ ...completion.success[0], selectors: ['#different'] }] })).reason, 'observation_mode_mismatch');
  assert.equal(calls, dispatches, 'changed completion evidence cannot control an old human window');
  assert.equal((await withCompletion(completion)).state, 'closed');
  assert.equal((await invoke('close', 'hidden')).state, 'closed', 'cleanup does not require widening the pinned policy');
});

test('resume-browser addresses only the existing worker for the bound account and execution', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-resume-')));
  const now = Date.now(), sessionId = randomUUID();
  const env = { TRELIO_ORIGIN: 'https://example.test', TRELIO_SKILL_ID: 'synthetic-browser',
    TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({ id: randomUUID() }), TRELIO_SKILL_COMPANY_ID: randomUUID(),
    TRELIO_SKILL_MEMBER_ID: randomUUID(), TRELIO_SKILL_RUNTIME_SESSION_ID: randomUUID(),
    TRELIO_BROWSER_SESSION_POLICY_JSON: JSON.stringify({
      apiVersion: 1, sessionClass: 'protected-snapshot', manualAssist: true, leaseMs: 120000 }),
    TRELIO_BROWSER_SESSION_STARTED_AT: String(now), TRELIO_BROWSER_SESSION_DEADLINE_AT: String(now + 120000) };
  const binding = visualSessionBinding(env);
  const active = path.join(browserExecutionDirectory(path.join(directory, 'visual-browser', binding.scope), env), 'active');
  const token = 'a'.repeat(64), calls = [];
  const server = createVisualControlServer({ token, dispatch(operation, args) {
    calls.push({ operation, args });
    return visualStatus('ready', 'none', { sessionId });
  } });
  const listener = ownFixtureHttpServer(server, t.signal);
  t.after(async () => { await listener.stop(); await fs.rm(directory, { recursive: true, force: true }); });
  await listener.listen();
  const resume = current => resumeVisualBrowserSession({ env: current, sessionId, fixture: { directory } });
  assert.equal((await resume(env)).reason, 'session_closed', 'no browser is started on a missing owner');
  await fs.mkdir(active, { recursive: true, mode: 0o700 });
  const ownerFile = path.join(active, 'owner.json');
  const owner = { schemaVersion: 1, scope: binding.scope, bindingHash: binding.bindingHash,
    token, pid: process.pid, port: server.address().port, deadlineAt: binding.deadlineAt };
  await writePrivateJsonFile(ownerFile, owner);
  assert.equal((await resume({ ...env, TRELIO_SKILL_RUNTIME_SESSION_ID: randomUUID() })).reason, 'session_closed');
  assert.equal((await resume({ ...env, TRELIO_SKILL_COMPANY_ID: randomUUID() })).reason, 'session_busy');
  assert.equal((await resume({ ...env, TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({ id: randomUUID() }) })).reason, 'session_closed');
  assert.equal(calls.length, 0);
  assert.equal((await resume(env)).sessionId, sessionId);
  assert.deepEqual(calls, [{ operation: 'resume-browser', args: { sessionId } }]);
  assert.deepEqual(await readVisualOwner(ownerFile), owner, 'the recovery retains the original owner and deadline');
});

test('status and wait preserve the original detached credential read without dispatching a second command', () => {
  const startup = createVisualStartupRead('credentials-status');
  const preparing = visualStatus('preparing');
  assert.equal(startup.observe('status', preparing), preparing);
  assert.equal(startup.observe('wait', preparing), preparing);
  assert.equal(startup.observe('credentials-status', preparing), preparing);
  assert.equal(startup.observe('navigate', preparing), preparing);
  const saved = visualStatus('saved_unverified');
  startup.finish(saved);
  // A protected credential can be available even without a saved browser
  // profile. Polls must return the credential receipt rather than engine.status.
  const browserStatus = visualStatus('not_configured');
  assert.equal(startup.observe('wait', browserStatus), saved);
  assert.equal(startup.observe('status', browserStatus), saved);
  assert.equal(startup.observe('navigate', browserStatus), undefined);
  assert.equal(startup.observe('wait', browserStatus), undefined);

  const firstNavigation = createVisualStartupRead('navigate');
  const refused = visualStatus('error', 'credential_form_visible', { sessionId: randomUUID() });
  firstNavigation.finish(refused);
  assert.equal(firstNavigation.observe('status', browserStatus), undefined);
  assert.equal(firstNavigation.observe('wait', browserStatus), refused);
  const superseded = createVisualStartupRead('navigate');
  assert.equal(superseded.observe('navigate', preparing), undefined);
  superseded.finish(refused);
  assert.equal(superseded.observe('wait', browserStatus), undefined);
});

test('idle closes once despite status polling, preserves in-flight work and rejects late input', async () => {
  let clock = 0, sequence = 0, closed = 0;
  const timers = new Map();
  const advance = ms => {
    clock += ms;
    for (const [id, timer] of [...timers]) if (timer.at <= clock) {
      timers.delete(id); timer.callback();
    }
  };
  const idle = createVisualIdleSupervisor({ onIdle: () => { closed++; }, now: () => clock,
    schedule: (callback, ms) => { const id = ++sequence; timers.set(id, { callback, at: clock + ms }); return id; },
    cancel: id => timers.delete(id) });
  const passive = async () => visualStatus('manual_input_required');
  advance(VISUAL_IDLE_TIMEOUT_MS - 1);
  for (const operation of ['status', 'wait', 'credentials-status', 'heartbeat', 'not-a-command'])
    await idle.run(operation, {}, passive);
  await idle.run('click', { unexpectedField: true }, passive);
  advance(1); assert.equal(closed, 1, 'manual waiting and invalid inputs never renew idle');
  let ran = false;
  assert.equal((await idle.run('navigate', { url: 'https://example.test' }, () => { ran = true; })).reason, 'session_closed');
  assert.equal(ran, false, 'late navigation cannot revive or replay a closed worker');
  advance(VISUAL_IDLE_TIMEOUT_MS); assert.equal(closed, 1);
});

test('working commands reset only their own idle clock after completion; explicit stop cancels cleanup', async () => {
  let clock = 0, closed = 0, otherClosed = 0, sequence = 0;
  const timers = new Map();
  const options = { now: () => clock,
    schedule: (callback, ms) => { const id = ++sequence; timers.set(id, { callback, at: clock + ms }); return id; },
    cancel: id => timers.delete(id) };
  const advance = ms => { clock += ms; for (const [id, timer] of [...timers])
    if (timer.at <= clock) { timers.delete(id); timer.callback(); } };
  const own = createVisualIdleSupervisor({ ...options, onIdle: () => { closed++; } });
  const other = createVisualIdleSupervisor({ ...options, onIdle: () => { otherClosed++; } });
  let finish;
  const result = own.run('type-text', { frameId: 'synthetic', text: 'hello' },
    () => new Promise(resolve => { finish = resolve; }));
  advance(VISUAL_IDLE_TIMEOUT_MS * 2);
  assert.equal(closed, 0, 'bounded in-flight input is not interrupted by the idle clock');
  assert.equal(otherClosed, 1, 'activity never renews another owner');
  finish(visualStatus('ready')); await result;
  advance(VISUAL_IDLE_TIMEOUT_MS - 1); assert.equal(closed, 0);
  await own.run('screenshot', {}, async () => visualStatus('ready'));
  advance(VISUAL_IDLE_TIMEOUT_MS - 1); assert.equal(closed, 0);
  own.stop(); other.stop(); advance(VISUAL_IDLE_TIMEOUT_MS); assert.equal(closed, 0);
  assert.equal(timers.size, 0);
});

test('one application seat spans commands and only its owner releases it', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-seat-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const acquire = signal => acquireVisualAccountSession(directory, signal);
  const results = await Promise.all(Array.from({ length: 5 }, () => acquire()));
  const owners = results.filter(Boolean);
  assert.equal(owners.length, 1);
  // Abandoning a wait has no effect on the original lock, and the same
  // application on a second saved account remains usable in parallel.
  const controller = new AbortController();
  const pending = acquire(controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  const other = await acquireVisualAccountSession(path.join(directory, 'other'));
  await other();
  assert.equal(await acquire(), null);
  await owners[0]();
  const next = await acquire();
  await owners[0]();
  assert.equal(await acquire(), null);
  await next();
});

test('FIFO admission preserves place across polls, withdrawal, lease expiry and release', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-order-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const ticket = () => ({ id: randomUUID(), deadlineAt: Date.now() + 60_000 });
  const [a, b, c, d, e] = Array.from({ length: 5 }, ticket);
  const enter = (item, options) => updateVisualAccountQueue(directory, item, options);
  const active = await enter(a);
  assert.equal(typeof active.release, 'function');
  for (const [index, item] of [b, c, d, e].entries())
    assert.equal((await enter(item)).position, index + 1);
  await enter(c, { cancel: true });
  await enter(c, { cancel: true });
  assert.equal((await enter(d)).position, 2);
  await active.release();
  // Even when the slot is free, a faster poll from the tail cannot steal it.
  assert.equal((await enter(e)).position, 3);
  for (const item of [b, d, e]) {
    const admitted = await enter(item);
    assert.equal(typeof admitted.release, 'function');
    await admitted.release();
  }
  const file = path.join(directory, 'browser-queue', 'waiting.json');
  assert.deepEqual((await readPrivateJsonFile(file)).waiting, []);
  // A killed worker cannot withdraw. Use a real exited child rather than
  // assuming a high PID means "absent" on every supported desktop.
  const departed = Number(execFileSync(process.execPath, ['-p', 'process.pid']));
  await writePrivateJsonFile(file, { waiting: [
    { ...ticket(), deadlineAt: Date.now() - 1, pid: process.pid },
    { ...ticket(), pid: departed },
  ] });
  const fresh = await enter(ticket());
  await fresh.release();
  // Queue metadata cannot carry a profile or page. The MCP projection
  // discloses only this worker's own session and its place among waiters.
  const receipt = visualStatus('preparing', 'session_queued', { queuePosition: 2, sessionId: b.id });
  const metadata = JSON.parse(visualMcpResult(receipt).content[0].text);
  assert.equal(metadata.queuePosition, 2);
  assert.match(metadata.instruction, /wait.*close/);
  for (const change of [{ queuePosition: 0 }, { queuePosition: 1.1 }, { reason: 'none' },
    { state: 'ready' }, { hasStoredSession: true }]) assert.throws(() => visualMcpResult({ ...receipt, ...change }));
});

test('closing a middle waiter does not open the site, drop the owner or strand the next chat', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-withdraw-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const origins = ['https://example.test'];
  const release = await acquireVisualAccountSession(directory);
  const reads = [];
  const clients = [0, 1, 2].map(index => new ExtensionVisualBrowser({
    store: { directory, close() {}, async read() {
      reads.push(index);
      throw Object.assign(new Error('synthetic'), { code: 'VISUAL_STORAGE_UNAVAILABLE' });
    } },
    origins, policy: createVisualOriginPolicy({ origins }), singleAccountSession: 'queue',
    presentation: 'hidden', lease: { deadlineAt: Date.now() + 60_000 },
  }));
  t.after(async () => { await release(); await Promise.all(clients.map(client => client.close())); });
  const enter = client => client.call('navigate', { url: origins[0] + '/' });
  for (const [index, client] of clients.entries()) assert.equal((await enter(client)).queuePosition, index + 1);
  const [first, middle, last] = clients;
  await middle.close();
  assert.equal((await enter(last)).queuePosition, 2);
  assert.equal((await enter(first)).queuePosition, 1);
  assert.deepEqual(reads, []);
  await release();
  // A failed profile restore after admission frees the reservation without
  // the previous chat having to explicitly close a failed browser.
  assert.equal((await enter(first)).state, 'error');
  assert.equal((await enter(last)).state, 'error');
  assert.deepEqual(reads, [0, 2]);
});

for (const singleAccountSession of [true, 'queue']) test('a failed restore or cancellation during startup releases only the original application seat: ' + singleAccountSession, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-stop-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const origins = ['https://example.test'];
  for (const cancel of [false, true]) {
    const reading = Promise.withResolvers(), resume = Promise.withResolvers();
    const store = { directory, close() {}, async read() {
      reading.resolve();
      await resume.promise;
      throw Object.assign(new Error('synthetic'), { code: 'VISUAL_STORAGE_UNAVAILABLE' });
    } };
    const browser = new ExtensionVisualBrowser({ store, origins, policy: createVisualOriginPolicy({ origins }),
      singleAccountSession, presentation: 'hidden', lease: { deadlineAt: Date.now() + 60_000 } });
    const launching = browser.call('navigate', { url: origins[0] + '/' });
    await reading.promise;
    const closing = cancel ? browser.close() : undefined;
    resume.resolve();
    assert.equal((await launching).state, 'error');
    await closing;
    const next = await acquireVisualAccountSession(directory);
    assert.equal(typeof next, 'function');
    await browser.close();
    await next();
  }
});

test('two chats on one visual account address different workers and close only their own session', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-two-chats-')));
  const start = Date.now(), hits = [[], []], servers = [];
  const attachmentDiagnostic = { stage: 'redirect', code: 'origin_not_allowed', originSha256: 'b'.repeat(64) };
  const base = { TRELIO_ORIGIN: 'https://example.test', TRELIO_SKILL_ID: 'synthetic-two-chats',
    TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({ id: randomUUID() }), TRELIO_SKILL_COMPANY_ID: randomUUID(),
    TRELIO_SKILL_MEMBER_ID: randomUUID(), TRELIO_BROWSER_SESSION_POLICY_JSON: JSON.stringify({
      apiVersion: 1, sessionClass: 'protected-snapshot', manualAssist: true, leaseMs: 120000 }),
    TRELIO_BROWSER_SESSION_STARTED_AT: String(start), TRELIO_BROWSER_SESSION_DEADLINE_AT: String(start + 120000) };
  t.after(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); })));
    await fs.rm(directory, { recursive: true, force: true });
  });
  let closeResult = visualStatus('closed');
  const environments = [0, 1].map(() => ({ ...base, TRELIO_SKILL_RUNTIME_SESSION_ID: randomUUID() }));
  for (const [index, env] of environments.entries()) {
    const binding = visualSessionBinding(env);
    const server = http.createServer(async (request, response) => {
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const { operation } = JSON.parse(Buffer.concat(chunks));
      hits[index].push(operation);
      response.end(JSON.stringify(operation === 'download-attachment'
        ? visualStatus('error', 'navigation_blocked', { attachmentDiagnostic })
        : closeResult));
    });
    servers.push(server); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const active = path.join(browserExecutionDirectory(path.join(directory, 'visual-browser', binding.scope), env), 'active');
    await fs.mkdir(active, { recursive: true, mode: 0o700 });
    await writePrivateJsonFile(path.join(active, 'owner.json'), { schemaVersion: 1, scope: binding.scope,
      bindingHash: binding.bindingHash, token: 'a'.repeat(64), pid: process.pid,
      executionOwner:binding.executionOwner,mailIdentity:{companyId:binding.companyId},
      port: server.address().port, deadlineAt: binding.deadlineAt, attachmentDownloads: true });
  }
  const call = (index, operation) => runVisualSession({ origins: [`http://127.0.0.1:${servers[0].address().port}`], operation,
    env: environments[index], fixture: { directory } });
  assert.equal((await call(0, 'close')).state, 'closed');
  assert.deepEqual(hits, [['close'], []]);
  assert.equal((await call(1, 'status')).state, 'closed');
  assert.deepEqual(hits, [['close'], ['status']]);
  const snapshot=path.join(directory,'visual-browser',visualSessionBinding(environments[0]).scope,'state.enc');
  await fs.writeFile(snapshot,'SYNTHETIC_ENCRYPTED_AUTH',{mode:0o600});
  await closeVisualExecutionSessions({companyId:base.TRELIO_SKILL_COMPANY_ID,runtimeSessionId:environments[0].TRELIO_SKILL_RUNTIME_SESSION_ID,directory});
  assert.deepEqual(hits,[['close','close'],['status']],'native settlement closes only its observed execution owner');
  const settle = () => closeVisualExecutionSessions({ companyId: base.TRELIO_SKILL_COMPANY_ID,
    runtimeSessionId: environments[0].TRELIO_SKILL_RUNTIME_SESSION_ID, directory });
  closeResult = visualStatus('error', 'profile_too_large');
  await assert.rejects(settle(), { code: 'VISUAL_PROFILE_TOO_LARGE', message: /64 МиБ/u });
  closeResult = visualStatus('error', 'operation_failed');
  await assert.rejects(settle(), { code: 'VISUAL_PROFILE_SAVE_FAILED' });
  closeResult = visualStatus('closed');
  assert.equal(await fs.readFile(snapshot,'utf8'),'SYNTHETIC_ENCRYPTED_AUTH','cleanup never disconnects the saved account');
  const download = diagnostics => runVisualSession({
    origins: [`http://127.0.0.1:${servers[1].address().port}`],
    operation: 'download-attachment', args: { frameId: randomUUID(), x: 20, y: 20 },
    attachmentDownloads: true, fixture: { directory },
    env: { ...environments[1], ...(diagnostics ? { TRELIO_SKILL_VISUAL_ATTACHMENT_DIAGNOSTICS: '1' } : {}) },
  });
  assert.deepEqual((await download(false)).attachmentDiagnostic, { stage: 'redirect' });
  assert.deepEqual((await download(true)).attachmentDiagnostic, attachmentDiagnostic);
  assert.deepEqual(hits, [['close', 'close', 'close', 'close'], ['status', 'download-attachment', 'download-attachment']]);

  // A background lease or idle close loses its HTTP audience. The old
  // snapshot must remain recoverable without masking the more recent failure.
  const session = browserExecutionDirectory(path.dirname(snapshot), environments[0]);
  const file = path.join(session, 'active', 'owner.json');
  const owner = await readVisualOwner(file);
  const failure = visualStatus('error', 'profile_too_large');
  await retireVisualWorkerOwner(file, { ...owner, token: 'b'.repeat(64) }, failure);
  assert.deepEqual(await readVisualOwner(file), owner, 'a stale closer cannot retire a successor');
  await retireVisualWorkerOwner(file, owner, failure);
  const receipt = await readPrivateJsonFile(path.join(session, 'close-failure.json'));
  assert.deepEqual(Object.keys(receipt).sort(), ['bindingHash', 'reason', 'schemaVersion', 'settlement']);
  assert.equal(JSON.stringify(receipt).includes(owner.token), false);
  for (const operation of ['status', 'wait', 'close']) {
    const result = await call(0, operation);
    assert.equal(result.state, 'error');
    assert.equal(result.reason, 'profile_too_large');
    assert.equal(result.hasStoredSession, true);
  }
  assert.equal((await call(1, 'status')).state, 'closed');
  await assert.rejects(settle(), { code: 'VISUAL_PROFILE_TOO_LARGE' });
  await closeVisualExecutionSessions({ companyId: randomUUID(),
    runtimeSessionId: environments[0].TRELIO_SKILL_RUNTIME_SESSION_ID, directory });
  const replacement = { ...owner, token: 'c'.repeat(64) };
  await writePrivateJsonFile(file, replacement);
  await retireVisualWorkerOwner(file, replacement, visualStatus('closed'));
  assert.equal((await call(0, 'status')).state, 'saved_unverified');
  await settle();
});

test('standalone MCP preserves the attachment refusal code without a signed skill capability', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-standalone-diagnostic-')));
  const token = 'a'.repeat(64), owner = { kind: 'codex', id: randomUUID() };
  const attachmentDiagnostic = { stage: 'response_url', code: 'request_unconfirmed' };
  const calls = [];
  const server = createVisualControlServer({ token, async dispatch(operation) {
    calls.push(operation);
    return visualStatus('error', 'navigation_blocked', { attachmentDiagnostic });
  } });
  const listener = ownFixtureHttpServer(server, t.signal);
  t.after(async () => {
    await listener.stop();
    await fs.rm(directory, { recursive: true, force: true });
  });
  await listener.listen();
  const port = server.address().port, origin = `http://127.0.0.1:${port}`;
  const scope = visualStandaloneStorageScope({ origin, ...owner });
  const active = path.join(directory, 'visual-browser', scope, 'active');
  await fs.mkdir(active, { recursive: true, mode: 0o700 });
  const bindingHash = createHash('sha256').update(JSON.stringify(['standalone-browser/v1', scope])).digest('hex');
  await writePrivateJsonFile(path.join(active, 'owner.json'), {
    schemaVersion: 1, scope, bindingHash, token, deadlineAt: Date.now() + 60_000, pid: process.pid, port,
    standaloneBrowser: true, standaloneMode: 'normal', externalNavigation: true, profileAuthentication: true,
    presentation: 'hidden', observationMode: 'text', semanticControls: true,
    attachmentDownloads: true, attachmentFilePolicy: { origins: [] }, audioDownloads: true, fileUploads: true,
  });

  // Keep both the worker transport and the client-facing JSON projection in
  // the test. Standalone MCP ships with the validator and has no skill
  // process to negotiate TRELIO_SKILL_VISUAL_ATTACHMENT_DIAGNOSTICS.
  const response = await handleLocalMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
    name: 'use_trelio_browser', _meta: { threadId: owner.id },
    arguments: { profileId: 'chat', operation: 'download-attachment', args: { frameId: randomUUID(), x: 20, y: 20 } },
  } }, { origin, codexMcpRuntime: true, clientInfo: { name: 'codex-mcp-client' },
    browserProfileDirectory: directory, browserConnectionId: randomUUID(), signal: t.signal,
    runBrowser: options => runVisualSession({ ...options, env: {}, fixture: { directory } }),
  });
  assert.deepEqual(calls, ['download-attachment']);
  assert.equal(response.result.isError, true);
  const received = JSON.parse(response.result.content[0].text);
  assert.equal(received.reason, 'navigation_blocked');
  assert.deepEqual(received.attachmentDiagnostic, attachmentDiagnostic);
});

test('standalone MCP transfer_status returns the attachment refusal code without repeating the download', async t => {
  const threadId = randomUUID(), worker = Promise.withResolvers();
  const attachmentDiagnostic = { stage: 'response_url', code: 'request_unconfirmed' };
  const calls = [], diagnostics = [];
  const context = { origin: 'https://example.test', codexMcpRuntime: true, clientInfo: { name: 'codex-mcp-client' },
    browserConnectionId: randomUUID(), textCompatibility: true, signal: t.signal,
    runBrowser: ({ operation }) => {
      calls.push(operation);
      return worker.promise;
    },
    callTool: () => assert.fail('transfer_status must read the original local transfer'),
    recordDiagnostic: (_name, _args, code, options) => diagnostics.push([code, options?.evidence]),
  };
  const call = (id, name, args) => handleLocalMcpMessage({ jsonrpc: '2.0', id, method: 'tools/call',
    params: { name, _meta: { threadId }, arguments: args } }, context);

  // Hold the worker until MCP hands the chat a continuation. The second
  // response is delivered under the workspace tool's name, so checking only
  // an immediate browser reply misses this projection of the saved result.
  const first = await call(1, 'use_trelio_browser', { profileId: 'chat', operation: 'download-attachment',
    args: { frameId: randomUUID(), x: 20, y: 20 } });
  worker.resolve(visualStatus('error', 'navigation_blocked', { attachmentDiagnostic }));
  const running = JSON.parse(first.result.content[0].text);
  assert.equal(running.state, 'running');
  assert.equal(running.nextCall.arguments.operation, 'transfer_status');
  const response = await call(2, running.nextCall.tool, running.nextCall.arguments);
  assert.equal(response.result.isError, true);
  const received = JSON.parse(response.result.content[0].text);
  assert.equal(received.reason, 'navigation_blocked');
  assert.deepEqual(received.attachmentDiagnostic, attachmentDiagnostic);
  assert.deepEqual(calls, ['download-attachment']);
  assert.deepEqual(diagnostics, [['ROUTED', undefined], ['REMOTE_MCP_PROVIDER_ERROR',
    { kind: 'visual', stage: 'visual_attachment', reason: 'request_unconfirmed', count: 1 }]]);
});

test('the visual session transports a transient CSV only for the original inline download', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-inline-session-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const start = Date.now(), token = 'b'.repeat(64), sessionId = randomUUID();
  const env = { TRELIO_ORIGIN: 'https://example.test', TRELIO_SKILL_ID: 'synthetic-sheet',
    TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({ id: randomUUID() }), TRELIO_SKILL_COMPANY_ID: randomUUID(),
    TRELIO_SKILL_MEMBER_ID: randomUUID(), TRELIO_BROWSER_SESSION_POLICY_JSON: JSON.stringify({
      apiVersion: 1, sessionClass: 'protected-snapshot', manualAssist: true, leaseMs: 120000 }),
    TRELIO_BROWSER_SESSION_STARTED_AT: String(start), TRELIO_BROWSER_SESSION_DEADLINE_AT: String(start + 120000) };
  const reply = { kind: 'trelio.browser-inline-text/v1', state: 'ready', reason: 'none', sessionId,
    mimeType: 'text/csv', text: 'sku,stock\n001,30' };
  const server = createVisualControlServer({ token, dispatch: async () => reply });
  const port = (await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address())))).port;
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const binding = visualSessionBinding(env);
  const active = path.join(directory, 'visual-browser', binding.scope, 'active');
  await fs.mkdir(active, { recursive: true, mode: 0o700 });
  await writePrivateJsonFile(path.join(active, 'owner.json'), { schemaVersion: 1, scope: binding.scope,
    bindingHash: binding.bindingHash, token, pid: process.pid, port, deadlineAt: binding.deadlineAt, attachmentDownloads: true });
  const read = extra => runVisualSession({ origins: [`http://127.0.0.1:${port}`], operation: 'download-attachment',
    args: { frameId: randomUUID(), x: 3, y: 5, ...extra }, env, attachmentDownloads: true, fixture: { directory } });
  assert.deepEqual(await read({ inlineMimeType: 'text/csv' }), reply);
  const refused = await read({});
  assert.equal(refused.state, 'error');
  assert.doesNotMatch(JSON.stringify(refused), /sku|inline-text/);
});

test('an unsafe owner mutex root refuses before its operation without replacing the existing entry', async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-owner-unsafe-test-')));
  const file = path.join(directory, 'active', 'owner.json'), root = path.join(directory, 'owner-control');
  let entered = false;
  try {
    await fs.writeFile(root, 'synthetic existing entry', { mode: 0o600 });
    await assert.rejects(withVisualOwnerFileLock(file, () => { entered = true; }), /VISUAL_STORAGE_UNSAFE/);
    assert.equal(entered, false);
    assert.equal(await fs.readFile(root, 'utf8'), 'synthetic existing entry');
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('owner publication waits for the original reader, rechecks the claim and never changes its lease', { timeout: 60000 }, async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-owner-mutex-test-')));
  const active = path.join(directory, 'active'), file = path.join(active, 'owner.json');
  await fs.mkdir(active, { mode: 0o700 });
  const owner = { schemaVersion: 1, token: 'a'.repeat(64), bindingHash: 'b'.repeat(64),
    scope: 'c'.repeat(64), pid: process.pid, deadlineAt: Date.now() + 120000 };
  let releaseReader, signalReader, rejectReader, reader;
  const held = new Promise(resolve => { releaseReader = resolve; });
  const opened = new Promise((resolve, reject) => { signalReader = resolve; rejectReader = reject; });
  let reading, publishing;
  try {
    await withVisualOwnerFileLock(file, () => writePrivateJsonFile(file, owner));
    await assert.rejects(publishVisualWorkerOwner(file, owner, { pid: process.pid, port: 12345,
      deadlineAt: Date.now() + 240000 }), /VISUAL_IDENTITY_INVALID/);
    assert.deepEqual(await readVisualOwner(file), owner, 'publication cannot accept a lease override');
    reading = withVisualOwnerFileLock(file, async () => {
      reader = await fs.open(file, 'r');
      signalReader();
      try {
        await held;
        assert.deepEqual(JSON.parse(await reader.readFile('utf8')), owner);
      } finally { await reader.close(); reader = null; }
    });
    // Fail the original test normally if native preparation fails before the
    // handoff; do not leave a never-resolved startup barrier/owned directory.
    reading.catch(rejectReader);
    await opened;
    // A suspended/slow LIVE reader must not be evicted by an age-based stale
    // lock timeout. Reuse the existing PID/nonce mutex's native guarantee.
    const old = new Date(0);
    await fs.utimes(path.join(directory, 'owner-control', 'retention.lock'), old, old);
    let settled = false;
    publishing = publishVisualWorkerOwner(file, owner, { pid: process.pid, port: 12345 })
      .finally(() => { settled = true; });
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(settled, false, 'publication cannot overlap an open participating read handle');
    releaseReader(); await reading; await publishing;
    const published = { ...owner, pid: process.pid, port: 12345 };
    assert.deepEqual(await readVisualOwner(file), published);
    await assert.rejects(publishVisualWorkerOwner(file, published, { pid: process.pid, port: 12346 }), /VISUAL_IDENTITY_INVALID/,
      'a published descriptor cannot become a fresh publication baseline');
    // A replacement identity is a conflict, never a new baseline for retry.
    await assert.rejects(publishVisualWorkerOwner(file, owner, { pid: process.pid, port: 12346 }), /VISUAL_IDENTITY_INVALID/);
    assert.deepEqual(await readVisualOwner(file), published);
    const expired = { ...owner, deadlineAt: Date.now() - 1 };
    await withVisualOwnerFileLock(file, () => writePrivateJsonFile(file, expired));
    await assert.rejects(publishVisualWorkerOwner(file, expired, { pid: process.pid, port: 12345 }), /VISUAL_IDENTITY_INVALID/);
    assert.deepEqual(await readVisualOwner(file), expired);
    assert.deepEqual((await fs.readdir(directory)).sort(), ['active', 'owner-control']);
    assert.deepEqual(await fs.readdir(path.join(directory, 'owner-control')), [],
      'the shared mutex leaves no second journal or persistent ownership record');
  } finally {
    releaseReader(); await reading?.catch(() => {}); await publishing?.catch(() => {});
    await reader?.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('native Windows characterizes atomic descriptor publication while the original reader is open', {
  skip: process.platform !== 'win32' || process.env.TRELIO_VISUAL_NATIVE_TEST !== '1', timeout: 60_000,
}, async t => {
  // The detached parent's startup poll reads this SAME private writer's file.
  // Keep one ordinary native read handle open deliberately, rather than infer
  // Windows sharing semantics from an intermittent startup failure. These are
  // disposable structural counters, never a real owner/bearer/credential.
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-owner-publish-fixture-'));
  const file = path.join(directory, 'owner.json');
  let reader, blocked = null;
  try {
    await writePrivateJsonFile(file, { version: 1 });
    reader = await fs.open(file, 'r');
    try { await writePrivateJsonFile(file, { version: 2 }); }
    catch (error) {
      blocked = { code: error.code, syscall: error.syscall };
      // A native refusal is characterized, not swallowed as a successful write.
      // Every other failure remains a hard error without exposing raw paths.
      assert.deepEqual(blocked, { code: 'EPERM', syscall: 'rename' });
      assert.deepEqual(await readPrivateJsonFile(file), { version: 1 });
    }
    assert.deepEqual(JSON.parse(await reader.readFile('utf8')), { version: 1 });
    await reader.close(); reader = null;
    await writePrivateJsonFile(file, { version: 2 });
    assert.deepEqual(await readPrivateJsonFile(file), { version: 2 });
    t.diagnostic(JSON.stringify({ publicationWithReader: blocked ? 'rename_access_denied' : 'published' }));
  } finally {
    await reader?.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('synthetic worker evidence retains closed failure categories and drops arbitrary error/owner data',async()=>{
  const {visualNavigationFixturePhase,visualStartupFixturePhase}=await import('../host-runtime/scripts/trelio-visual-extension-browser.mjs');
  const source=await fs.readFile(new URL('../host-runtime/scripts/trelio-visual-worker.mjs',import.meta.url),'utf8');
  const start=source.indexOf('function fixtureDiagnostic(value) {'),end=source.indexOf('\nasync function stop()',start);
  assert.ok(start>=0&&end>start);
  const snapshots=[];
  const scope={fixtureOnly:true,fixtureEvidence:[],fixtureWrites:Promise.resolve(),
    PROCESS_DIAGNOSTIC_CODES,ProcessDiagnosticError,parseProcessDiagnostic,processDiagnosticCauseCode,visualNavigationFixturePhase,visualStartupFixturePhase,BROWSER_PROFILE_LIMIT_ERROR,path,owner:{directory:os.tmpdir()},
    writePrivateJsonFile:async(_file,value)=>snapshots.push(JSON.parse(JSON.stringify(value)))};
  vm.createContext(scope);vm.runInContext(source.slice(start,end),scope);
  scope.input={stage:'startup_failed',startupPhase:'owner_publish',failureCode:'TRELIO_WINDOWS_PRIVATE_ACL_FAILED',
    causeCode:'EACCES',message:'SYNTHETIC PRIVATE MESSAGE',stack:'PRIVATE STACK',token:'PRIVATE BEARER',owner:{token:'PRIVATE'}};
  vm.runInContext('fixtureDiagnostic(input)',scope);await scope.fixtureWrites;
  assert.deepEqual(snapshots.at(-1),{evidence:[{stage:'startup_failed',startupPhase:'owner_publish',
    failureCode:'TRELIO_WINDOWS_PRIVATE_ACL_FAILED',causeCode:'EACCES'}]});
  scope.input={stage:'startup_failed',startupPhase:'PRIVATE',failureCode:'PRIVATE',causeCode:'PRIVATE'};
  vm.runInContext('fixtureDiagnostic(input)',scope);await scope.fixtureWrites;
  assert.deepEqual(snapshots.at(-1).evidence.at(-1),{stage:'startup_failed'});
  scope.input={stage:'startup_failed',error:new ProcessDiagnosticError('TRELIO_WINDOWS_PRIVATE_ACL_FAILED',
    'SYNTHETIC PRIVATE MESSAGE',{operation:'windows_acl.dacl_write',causeCode:'EACCES',path:'PRIVATE'})};
  vm.runInContext('fixtureDiagnostic(input)',scope);await scope.fixtureWrites;
  assert.deepEqual(snapshots.at(-1).evidence.at(-1),{stage:'startup_failed',process:{
    failureCode:'TRELIO_WINDOWS_PRIVATE_ACL_FAILED',operation:'windows_acl.dacl_write',causeCode:'EACCES'}});
  scope.input={stage:'startup_failed',startupPhase:'owner_publish',error:{
    syscall:'rename',path:'PRIVATE PATH',dest:'PRIVATE DESTINATION',message:'PRIVATE ERROR'}};
  vm.runInContext('fixtureDiagnostic(input)',scope);await scope.fixtureWrites;
  assert.deepEqual(snapshots.at(-1).evidence.at(-1),{
    stage:'startup_failed',startupPhase:'owner_publish',ioOperation:'rename'});
  for(const [startupPhase,syscall] of [['owner_publish','PRIVATE SYSCALL'],['browser','rename']]) {
    scope.input={stage:'startup_failed',startupPhase,error:{syscall,message:'PRIVATE ERROR'}};
    vm.runInContext('fixtureDiagnostic(input)',scope);await scope.fixtureWrites;
    assert.deepEqual(snapshots.at(-1).evidence.at(-1),{stage:'startup_failed',startupPhase});
  }
  scope.input={stage:'navigation_transport',outcome:'response_timeout',phase:'compositor_capture',url:'PRIVATE URL',requestId:'PRIVATE ID'};
  vm.runInContext('fixtureDiagnostic(input)',scope);await scope.fixtureWrites;
  assert.deepEqual(snapshots.at(-1).evidence.at(-1),{stage:'navigation_transport',outcome:'response_timeout',phase:'compositor_capture'});
  scope.input={stage:'navigation_transport',outcome:'response_timeout',phase:'PRIVATE PHASE'};
  vm.runInContext('fixtureDiagnostic(input)',scope);await scope.fixtureWrites;
  assert.deepEqual(snapshots.at(-1).evidence.at(-1),{stage:'navigation_transport',outcome:'response_timeout'});
  for (const operation of ['navigate', 'screenshot', 'read-text', 'scroll', 'PRIVATE_OPERATION']) {
    scope.input={stage:'navigation_transport',operation,outcome:'response_timeout',phase:'compositor_capture',args:{token:'PRIVATE'}};
    vm.runInContext('fixtureDiagnostic(input)',scope);await scope.fixtureWrites;
    assert.deepEqual(snapshots.at(-1).evidence.at(-1),{stage:'navigation_transport',outcome:'response_timeout',
      ...(operation==='PRIVATE_OPERATION'?{}:{operation}),phase:'compositor_capture'});
  }
  // The SAME closed projector retains the last await of one scroll, never
  // page/input/owner data. Unknown native strings remain omitted.
  for (const phase of ['input_frame', 'input_tab', 'input_credential_guard',
    'input_mouse_move', 'input_mouse_wheel', 'input_settle', 'PRIVATE_PHASE']) {
    scope.input={stage:'navigation_transport',operation:'scroll',outcome:'response_timeout',phase,
      args:{text:'PRIVATE INPUT'},message:'PRIVATE ERROR',requestId:'PRIVATE REQUEST'};
    vm.runInContext('fixtureDiagnostic(input)',scope);await scope.fixtureWrites;
    assert.deepEqual(snapshots.at(-1).evidence.at(-1),{stage:'navigation_transport',operation:'scroll',
      outcome:'response_timeout',...(phase==='PRIVATE_PHASE'?{}:{phase})});
  }
  const beforeInvalidOutcome=snapshots.length;
  scope.input={stage:'navigation_transport',outcome:'PRIVATE ERROR'};
  vm.runInContext('fixtureDiagnostic(input)',scope);await scope.fixtureWrites;
  assert.equal(snapshots.length,beforeInvalidOutcome);
  scope.input={stage:'startup_handshake',milestones:[
    {phase:'transport_connected',elapsedMs:17,token:'PRIVATE',url:'PRIVATE'},
    {phase:'policy_read',elapsedMs:25},{phase:'PRIVATE',elapsedMs:30},
    {phase:'hello',elapsedMs:-1},{phase:'hello',elapsedMs:600001},null,
    {phase:'hello',elapsedMs:'30'},{phase:'hello',elapsedMs:NaN}],error:'PRIVATE'};
  vm.runInContext('fixtureDiagnostic(input)',scope);await scope.fixtureWrites;
  assert.deepEqual(snapshots.at(-1).evidence.at(-1),{stage:'startup_handshake',milestones:[
    {phase:'transport_connected',elapsedMs:17},{phase:'policy_read',elapsedMs:25}]});
  for(const milestones of [null,{},Array(33).fill({phase:'hello',elapsedMs:1})]) {
    const before=snapshots.length;scope.input={stage:'startup_handshake',milestones};
    vm.runInContext('fixtureDiagnostic(input)',scope);await scope.fixtureWrites;
    assert.equal(snapshots.length,before);
  }
  scope.input={stage:'navigation_transport',outcome:'response_timeout'};
  scope.fixtureOnly=false;const count=snapshots.length;
  vm.runInContext('fixtureDiagnostic(input)',scope);await scope.fixtureWrites;
  assert.equal(snapshots.length,count,'ordinary production never writes fixture evidence');
});

const signingPolicy = compatible => ({ status: 0, stdout: compatible
  ? '<key>com.apple.security.cs.disable-library-validation</key>\n<true/>' : '',
stderr: 'flags=0x10000(runtime)' });
const nodeFixture = overrides => ({ platform: 'darwin', executable: '/app/node',
  home: '/user', arch: 'arm64', uid: 501, now: () => 0,
  realpath: value => value, stat: () => ({ isFile: () => true, mode: 0o100755, uid: 501 }),
  ...overrides });

test('visual worker keeps the current binary outside macOS without probing executable candidates', () => {
  for (const platform of ['win32', 'linux']) assert.equal(resolveVisualWorkerNode(nodeFixture({ platform,
    run() { throw new Error('unexpected native probe'); } })), '/app/node');
});

test('compatible current macOS Node needs no replacement or signing mutation', () => {
  for (const response of [signingPolicy(true), { status: 0, stderr: 'flags=0x2(adhoc)' },
    { status: 1, stderr: 'code object is not signed at all' }]) {
    const calls = [];
    assert.equal(resolveVisualWorkerNode(nodeFixture({ run: (file, args, options) => {
      calls.push([file, args]); assert.equal(options.shell, false); return response;
    } })), '/app/node');
    assert.deepEqual(calls, [['/usr/bin/codesign', ['-dvv', '--entitlements', ':-', '/app/node']]]);
  }
});

test('restricted embedded Node selects an owner-checked compatible standalone with matching architecture', () => {
  const selected = '/user/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node';
  const calls = [];
  assert.equal(resolveVisualWorkerNode(nodeFixture({ run: (file, args, options) => {
    calls.push([file, args]); assert.equal(options.shell, false);
    assert.deepEqual(options.env, { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' });
    assert.ok(options.timeout > 0 && options.timeout <= 30_000);
    if (file === '/usr/bin/codesign') return signingPolicy(args.at(-1) !== '/app/node');
    assert.equal(file, selected);
    return { status: 0, stdout: JSON.stringify({ major: 26, platform: 'darwin', arch: 'arm64' }) };
  } })), selected);
  assert.equal(calls.length, 3);
});

test('slow public Node identity uses the original remaining budget without another candidate or late acceptance', () => {
  for (const duration of [12_000, 30_000]) {
    let clock = 0, identities = 0;
    const invoke = () => resolveVisualWorkerNode(nodeFixture({ now: () => clock,
      run: (file, args, options) => {
        if (file === '/usr/bin/codesign') { clock += 100; return signingPolicy(args.at(-1) !== '/app/node'); }
        identities++;
        assert.equal(options.timeout, 29_800, 'both signature probes consume the SAME thirty-second deadline');
        clock += duration;
        return { status: 0, stdout: JSON.stringify({ major: 24, platform: 'darwin', arch: 'arm64' }) };
      },
    }));
    if (duration === 12_000) assert.equal(invoke(), '/user/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node');
    else assert.throws(invoke, { code: 'VISUAL_BOOTSTRAP_NODE_REQUIRED' });
    assert.equal(identities, 1, 'an exhausted deadline never spawns a second identity probe');
  }
});

for (const refusal of ['writable', 'foreign-owner', 'not-file', 'old-node', 'wrong-arch', 'wrong-platform', 'unknown-signature', 'failed-probe']) {
  test(`unsafe/incompatible standalone Node is not selected: ${refusal}`, () => {
    assert.throws(() => resolveVisualWorkerNode(nodeFixture({
      stat: () => ({ isFile: () => refusal !== 'not-file', mode: refusal === 'writable' ? 0o100777 : 0o100755,
        uid: refusal === 'foreign-owner' ? 502 : 501 }),
      run: (file, args) => {
        if (file === '/usr/bin/codesign') return args.at(-1) === '/app/node' ? signingPolicy(false)
          : refusal === 'unknown-signature' ? { status: 1, stderr: 'unverified signing state' } : signingPolicy(true);
        return refusal === 'failed-probe' ? { status: 1 } : { status: 0, stdout: JSON.stringify({
          major: refusal === 'old-node' ? 21 : 26, platform: refusal === 'wrong-platform' ? 'linux' : 'darwin',
          arch: refusal === 'wrong-arch' ? 'x64' : 'arm64' }) };
      },
    })), { code: 'VISUAL_BOOTSTRAP_NODE_REQUIRED' });
  });
}

test('all signing and version discovery shares one non-sliding deadline', () => {
  let clock = 0, probes = 0;
  assert.throws(() => resolveVisualWorkerNode(nodeFixture({ now: () => clock,
    run: () => { probes++; clock = 30_001; return signingPolicy(false); },
  })), { code: 'VISUAL_BOOTSTRAP_NODE_REQUIRED' });
  assert.equal(probes, 1);
});

test('legacy named profiles, chat snapshots and live owners retain protected access without migration', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-legacy-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const origin = 'http://127.0.0.1:31337', owner = { kind: 'codex', id: randomUUID() };
  const call = async input => JSON.parse((await runStandaloneVisualBrowser({
    origin, owner, directory, input, run: options => runVisualSession({ ...options, fixture: { directory } }),
  })).content[0].text);

  // Use the actual catalogue path assigned by the host, then model the
  // pre-upgrade v1 file by dropping just the new field in this fixture.
  const create = { operation: 'create-profile', args: { name: 'Previous' } };
  const { id, name } = (await call(create)).profile;
  const root = path.join(directory, 'visual-browser-profile-catalogues');
  const [namespace] = await fs.readdir(root);
  const file = path.join(root, namespace, 'profiles.json');
  const old = { schemaVersion: 1, profiles: [{ id, name }] };
  await writePrivateJsonFile(file, old);
  const expected = { id, name, mode: 'protected' };
  assert.deepEqual((await call({ operation: 'list-profiles' })).profiles, [expected]);
  assert.deepEqual((await call(create)).profile, expected);
  assert.equal((await call({ ...create, args: { name, mode: 'normal' } })).reason, 'profile_mode_conflict');
  assert.equal((await call({ profileId: id, operation: 'read-dom' })).reason, 'protected_mode');
  const launch = { operation: 'navigate', args: { url: origin, mode: 'normal' } };
  assert.equal((await call({ ...launch, profileId: id })).reason, 'protected_mode');
  assert.deepEqual(await readPrivateJsonFile(file), old);

  // A legacy anonymous snapshot has no catalogue record. Just its presence
  // is sufficient, and the mode check must not decrypt or overwrite it.
  const scope = visualStandaloneStorageScope({ origin, ...owner });
  const account = path.join(directory, 'visual-browser', scope);
  await fs.mkdir(account, { recursive: true, mode: 0o700 });
  const snapshot = path.join(account, 'state.enc');
  await writePrivateJsonFile(snapshot, { fixture: true });
  for (const input of [launch, { ...launch, operation: 'setup', profileId: 'chat' }]) {
    const result = await call(input);
    assert.equal(result.mode, 'protected');
    assert.equal(result.reason, 'protected_mode');
  }
  assert.deepEqual(await readPrivateJsonFile(snapshot), { fixture: true });
  await assert.rejects(fs.stat(path.join(account, 'chat-modes.json')), { code: 'ENOENT' });

  const active = path.join(account, 'active');
  await fs.mkdir(active, { mode: 0o700 });
  const bindingHash = createHash('sha256').update(JSON.stringify(['standalone-browser/v1', scope])).digest('hex');
  await writePrivateJsonFile(path.join(active, 'owner.json'), {
    schemaVersion: 1, scope, bindingHash, token: 'a'.repeat(64), deadlineAt: Date.now() + 60_000, pid: process.pid,
  });
  assert.equal((await call({ operation: 'read-dom' })).reason, 'protected_mode');
  assert.equal((await call(launch)).reason, 'observation_mode_mismatch');
});

test('standalone browser exercises every MCP operation against real pages and checks native effects', {
  skip: process.env.TRELIO_VISUAL_NATIVE_TEST !== '1', timeout: 320_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-standalone-')));
  const seen = [];
  const accountChecks = [];
  const original = Buffer.from('%PDF-1.4\nSynthetic standalone browser original\n%%EOF\n');
  const uploadOriginal = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0x05]);
  const opaqueOriginal = Buffer.from('Synthetic original with an unrecognized file type');
  // One second of mono PCM silence. A real media container exercises the
  // existing audio validator without bringing any recordings into the fixture.
  const voice = Buffer.alloc(16044);
  voice.write('RIFF'); voice.writeUInt32LE(voice.length - 8, 4); voice.write('WAVEfmt ', 8);
  voice.writeUInt32LE(16, 16); voice.writeUInt16LE(1, 20); voice.writeUInt16LE(1, 22);
  voice.writeUInt32LE(8000, 24); voice.writeUInt32LE(16000, 28); voice.writeUInt16LE(2, 32);
  voice.writeUInt16LE(16, 34); voice.write('data', 36); voice.writeUInt32LE(voice.length - 44, 40);
  const uploads = [], formSubmissions = [];
  let manifestRequests = 0;
  let restoredCookie;
  let downloadCount = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture.json') {
      manifestRequests++;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end('{"version":"1.0.0"}');
      return;
    }
    if (req.url === '/fixture-upload' && req.method === 'POST') {
      const upload = { cookie: req.headers.cookie };
      uploads.push(upload);
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', async () => {
        try {
          const form = await new Response(Buffer.concat(chunks), {
            headers: { 'Content-Type': req.headers['content-type'] },
          }).formData();
          const file = form.get('runtimePackage');
          upload.name = file.name;
          upload.bytes = Buffer.from(await file.arrayBuffer());
          res.writeHead(204).end();
        } catch {
          upload.invalid = true;
          res.writeHead(400).end();
        }
      });
      return;
    }
    if (req.url === '/original') {
      downloadCount++;
      // The new MCP operation must reuse the restored session for this exact
      // file. The endpoint refuses a fresh profile or an unauthenticated GET.
      if (req.headers.cookie !== 'browser_fixture=kept') {
        res.writeHead(403).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': original.length,
        'Content-Disposition': 'attachment; filename="external-name.pdf"' }).end(original);
      return;
    }
    if (req.url === '/original.skillpkg') {
      res.writeHead(200, { 'Content-Type': 'application/x-fixture-skillpkg',
        'Content-Disposition': 'attachment; filename="original.skillpkg"' }).end(opaqueOriginal);
      return;
    }
    if (req.url === '/fixture-voice.wav') {
      res.writeHead(200, { 'Content-Type': 'audio/wav' }).end(voice);
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.url === '/fixture-edit') {
      res.end(`<!doctype html><main style="height:3200px">
        <p>Отправляется только после нажатия кнопки</p>
        <div hidden>HIDDEN_CONTENT</div><div contenteditable>PRIVATE_EDITOR</div>
        <form id="editor" action="/fixture-saved">
          <label>Тема <input name="subject" value="Черновик"></label>
          <label>Раздел <select name="section"><option value="first">Первый</option><option value="second">Второй</option></select></label>
          <button class="save">Записать</button>
        </form>
        <p style="margin-top:1100px">Нижний раздел</p>
      </main>`);
      return;
    }
    if (req.url.startsWith('/fixture-saved?')) {
      formSubmissions.push(Object.fromEntries(new URL(req.url, 'http://127.0.0.1').searchParams));
      res.end('<!doctype html><p>Запись сохранена</p>');
      return;
    }
    if (req.url === '/fixture-dom-login') {
      res.end('<!doctype html><p>Sign in</p><input type="password" value="PRIVATE_PASSWORD">');
      return;
    }
    if (req.url === '/fixture-audio') {
      res.end(`<!doctype html><audio controls src="/fixture-voice.wav"
        style="position:fixed;left:50%;top:50%;transform:translate(-50%, -50%);width:280px"></audio>`);
      return;
    }
    if (req.url === '/fixture-embedded-picker') {
      res.end('<!doctype html><iframe title="Package picker" src="/fixture-upload" style="position:fixed;inset:0;width:100vw;height:100vh;border:0"></iframe>');
      return;
    }
    if (req.url === '/fixture-upload') {
      // The visible label is centered in any viewport. A native click opens
      // its actual file input and the page receives FormData from that input.
      res.end(`<!doctype html><form><label style="position:fixed;inset:30vh 25vw;display:grid;place-items:center;background:silver">
        Attach package<input type="file" name="runtimePackage" accept=".skillpkg" hidden></label></form>
        <script>document.querySelector('input').addEventListener('change', event => {
          fetch('/fixture-upload', { method: 'POST', body: new FormData(event.target.form) });
        });</script>`);
      return;
    }
    if (req.url === '/proof') seen.push(req.url);
    if (req.url === '/fixture-login' || req.url === '/fixture-team-login') {
      // Only the visible setup response establishes the synthetic login.
      // Authentication inherited from the earlier headless page would not
      // prove that this manual profile was saved and restored.
      const account = req.url === '/fixture-login' ? 'kept' : 'team';
      res.setHeader('Set-Cookie', `browser_fixture=${account}; Path=/; HttpOnly`);
      res.end('<!doctype html><main>Fixture signed in</main>');
      return;
    }
    if (req.url === '/restored') {
      restoredCookie = req.headers.cookie;
      res.end(`<!doctype html><a href="/original" style="position:absolute;left:10px;top:10px;width:180px;height:45px">Download original</a>
        <p style="margin-top:85px"><a href="/original.skillpkg">Download opaque original</a></p>`);
      return;
    }
    if (req.url === '/account-check') accountChecks.push(req.headers.cookie);
    res.end('<!doctype html><main style="height:1800px"><a href="/proof">Fixture link</a></main>');
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  await listener.listen();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const owner = { kind: 'codex', id: randomUUID() };
  const sibling = { kind: 'codex', id: randomUUID() };
  const active = path.join(directory, 'visual-browser', visualStandaloneStorageScope({ origin, ...owner }), 'active');
  const claims = [{ active, owner }];
  // Use the advertised Codex MCP schema and its actual owner dispatch. The
  // only test injection is the existing loopback Chromium fixture directory.
  const context = { origin, codexMcpRuntime: true, clientInfo: { name: 'codex-mcp-client' },
    browserProfileDirectory: directory, browserConnectionId: randomUUID(),
    runBrowser: options => runVisualSession({ ...options, fixture: { directory, headless: process.env.TRELIO_VISUAL_FIXTURE_HEADLESS === '1' } }),
  };
  const catalogue = await handleLocalMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, context);
  const tool = catalogue.result.tools.find(item => item.name === 'use_trelio_browser');
  const exercisedOperations = new Set();
  const call = async (operation, args = {}, currentOwner = owner, signal = t.signal, profileId) => {
    const response = await handleLocalMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: {
      name: tool.name, _meta: { threadId: currentOwner.id },
      arguments: { operation, args, ...(profileId ? { profileId } : {}) },
    } }, { ...context, signal });
    const [meta, image] = response.result.content;
    const result = JSON.parse(meta.text);
    if (['ready', 'preparing', 'manual_input_required', 'saved_unverified', 'closed'].includes(result.state)
      || operation === 'secret-target' && result.reason === 'target_origin_changed') {
      exercisedOperations.add(operation);
    }
    return { ...result, image };
  };
  const waitForRelease = async claim => {
    for (let i = 0; i < 300; i++) {
      if (!await fs.stat(claim).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Standalone fixture worker did not release its own claim');
  };
  t.after(async () => {
    await listener.stop();
    for (const claim of claims) {
      await call('close', {}, claim.owner, null, claim.profileId).catch(() => {});
      await waitForRelease(claim.active);
    }
    // Chromium can still be releasing its own file handles after claim removal.
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const createProfile = async (name, mode) => {
    const { profile } = await call('create-profile', { name, ...(mode && { mode }) });
    const scope = visualNamedProfileStorageScope({ origin, profileId: profile.id });
    const claim = { active: path.join(directory, 'visual-browser', scope, 'active'), owner, profileId: profile.id };
    claims.push(claim);
    return { profile, claim };
  };
  // The host checks the URL before resolving the active mode. Exercise a
  // resource suffix there as well as in the actual worker's initial tab.
  const started = await call('navigate', { url: origin + '/fixture.json' });
  assert.equal(started.mode, 'normal');
  assert.equal(started.state, 'preparing', JSON.stringify({ reason: started.reason, diagnostic: started.diagnostic }));
  const ready = await call('wait');
  assert.equal(ready.state, 'ready', JSON.stringify({ reason: ready.reason, diagnostic: ready.diagnostic }));
  assert.equal((await readVisualOwner(path.join(active, 'owner.json'))).presentation, 'hidden');
  assert.equal((await call('read-text')).text, '{"version":"1.0.0"}');
  assert.equal(manifestRequests, 1);
  assert.equal((await call('navigate', { url: origin })).state, 'ready');
  // A live mode mismatch cannot initiate a second navigation or invalidate
  // the existing account. A fresh launch below can choose protected instead.
  assert.equal((await call('navigate', { url: origin + '/proof', mode: 'protected' })).reason, 'observation_mode_mismatch');
  const noHandoff = await call('show-login');
  assert.equal(noHandoff.reason, 'manual_window_not_open');
  assert.equal(noHandoff.manualWindowPresentation, undefined);
  assert.equal((await call('status', {}, sibling)).state, 'not_configured');
  assert.equal((await call('screenshot', {}, sibling)).reason, 'session_closed');
  const frame = await call('screenshot');
  assert.equal(frame.image.type, 'image');
  assert.equal(frame.image.mimeType, 'image/png');
  assert.equal((await call('follow-link', { frameId: frame.frameId, x: 24, y: 16 })).state, 'ready');
  assert.deepEqual(seen, ['/proof']);
  assert.equal((await call('click', { frameId: frame.frameId, x: 24, y: 16 })).reason, 'stale_frame');

  // Exercise generic form input through MCP and check the isolated server,
  // including an actual control update, a Unicode edit and a single submit.
  assert.equal((await call('navigate', { url: origin + '/fixture-edit' })).state, 'ready');
  const tree = await call('read-dom');
  assert.equal(tree.mode, 'normal');
  assert.doesNotMatch(JSON.stringify(tree), /HIDDEN_CONTENT|PRIVATE_EDITOR|Черновик|fixture-saved/u);
  const parent = tree.dom.find(item => item.tag === 'form');
  assert.equal(tree.dom.find(item => item.tag === 'button').parent, parent.index);
  assert.equal(tree.dom.find(item => item.tag === 'input').text, '');
  const observe = (label) => call('read-text', { controlQuery: label });
  const point = (observation, label) => {
    const control = observation.controls.find(item => item.label === label);
    assert.ok(control, `visible control: ${label}`);
    return { x: control.x, y: control.y, frameId: observation.frameId };
  };
  const form = await observe('Раздел');
  assert.deepEqual(form.controls[0].options.map(option => option.label), ['Первый', 'Второй']);
  // A local syntax refusal must leave the observed frame usable. A changed
  // option, however, reaches the renderer and requires a fresh observation.
  const dropdown = point(form, 'Раздел');
  const incomplete = await call('select-option', { ...dropdown, optionIndex: 1 });
  assert.equal(incomplete.reason, 'invalid_input');
  assert.match(incomplete.instruction, /Add optionLabel to args/u);
  const changed = await call('select-option', { ...dropdown, optionIndex: 1, optionLabel: 'Первый' });
  assert.equal(changed.reason, 'select_option_unavailable');
  assert.match(changed.instruction, /read-text.*optionIndex.*optionLabel/u);
  const fresh = await observe('Раздел');
  assert.equal(fresh.controls[0].options[0].selected, true);
  const option = fresh.controls[0].options[1];
  const choice = await call('select-option', { ...point(fresh, 'Раздел'), optionIndex: option.index, optionLabel: option.label });
  assert.equal(choice.controls.find(item => item.label === 'Раздел').options[1].selected, true);
  // The renderer checks key names after receiving the input. Report usable
  // keys without claiming it is safe to resubmit with the previous frame.
  const badKey = await call('key', { frameId: choice.frameId, key: 'Space' });
  assert.equal(badKey.reason, 'invalid_input');
  assert.match(badKey.instruction, /ArrowDown/u);
  assert.doesNotMatch(badKey.instruction, /No browser action was dispatched/u);
  const subject = await observe('Тема');
  const focused = await call('click', point(subject, 'Тема'));
  const selectionFrame = await call('key', { frameId: focused.frameId, key: process.platform === 'darwin' ? 'Meta+A' : 'Control+A' });
  const typed = await call('type-text', { frameId: selectionFrame.frameId, text: 'Текст 🧪' });
  assert.equal(typed.state, 'ready');
  assert.deepEqual(formSubmissions, []);
  assert.equal((await call('key', { frameId: selectionFrame.frameId, key: 'Enter' })).reason, 'stale_frame');
  const submit = await call('read-dom', { selector: 'main #editor > button.save' });
  assert.deepEqual(submit.dom.map(node => node.text), ['Записать']);
  const { x, y } = submit.dom[0];
  assert.equal((await call('click', { frameId: submit.frameId, x, y })).state, 'ready');
  assert.match((await call('read-text')).text, /Запись сохранена/u);
  assert.deepEqual(formSubmissions, [{ subject: 'Текст 🧪', section: 'second' }]);
  await call('navigate', { url: origin + '/fixture-dom-login' });
  const loginDom = await call('read-dom');
  assert.equal(loginDom.reason, 'credential_form_visible');
  assert.doesNotMatch(JSON.stringify(loginDom), /PRIVATE_PASSWORD/u);
  const masked = await call('read-text');
  assert.equal(masked.credentialContentOmitted, true);
  // This fixture serves HTTP. The native worker must refuse a well-formed
  // HTTPS origin that differs from the form. The separate HTTPS extension
  // fixture checks the successful binding in both modes.
  const refusedTarget = await call('secret-target', {
    sessionId: masked.sessionId, frameId: masked.frameId, url: 'https://example.test',
  });
  assert.equal(refusedTarget.reason, 'target_origin_changed');
  assert.match(refusedTarget.instruction, /intended HTTPS origin.*fresh frame.*offer manual sign-in/u);
  assert.doesNotMatch(JSON.stringify(refusedTarget), /PRIVATE_PASSWORD|example\.test/u);
  const tallPage = await call('navigate', { url: origin + '/fixture-edit' });
  const centered = { frameId: tallPage.frameId, x: Math.floor(tallPage.width / 2), y: Math.floor(tallPage.height / 2) };
  const scrolled = await call('scroll', { ...centered, deltaY: 1200 });
  assert.equal(scrolled.state, 'ready');
  assert.equal(scrolled.scroll.up, true);
  assert.equal((await call('scroll', { ...centered, deltaY: -1200 })).reason, 'stale_frame');

  const { profile, claim: personal } = await createProfile('Personal');
  assert.equal(profile.mode, 'normal');
  assert.deepEqual((await call('list-profiles')).profiles, [profile]);
  const siblingStart = await call('navigate', { url: origin + '/account-check' }, sibling);
  assert.equal(siblingStart.state, 'profile_selection_required');
  assert.deepEqual(siblingStart.profiles, [profile]);
  assert.deepEqual(accountChecks, [], 'Discovery does not make a request to the destination');
  assert.equal((await call('status', {}, sibling)).state, 'not_configured');

  // A named entry created during this chat must not interrupt its live session.
  const handoff = await call('setup', { url: origin + '/fixture-login' });
  assert.equal(handoff.state, 'manual_input_required');
  const shown = await call('show-login');
  assert.equal(shown.state, 'manual_input_required');
  assert.equal(shown.sessionId, handoff.sessionId);
  if (process.env.TRELIO_VISUAL_FIXTURE_HEADLESS !== '1') {
    for (const receipt of [handoff, shown]) {
      assert.ok(['focused', 'attention_requested'].includes(receipt.manualWindowPresentation));
      assert.match(receipt.instruction, /verify sign-in on the site/u);
    }
  }
  const manual = await call('screenshot');
  assert.equal(manual.reason, 'manual_control_active');
  assert.equal(manual.image, undefined);
  assert.equal((await call('read-dom')).reason, 'manual_control_active');
  assert.equal((await call('ready')).state, 'saved_unverified');
  const restored = await call('navigate', { url: origin + '/restored' });
  assert.equal(restored.state, 'ready', restored.reason);
  assert.equal(restoredCookie, 'browser_fixture=kept');
  const link = { frameId: restored.frameId, x: 24, y: 16 };
  assert.equal((await call('attachment-size', link, sibling)).reason, 'session_closed');
  const metadata = await call('attachment-size', link);
  assert.equal(metadata.state, 'ready', metadata.reason);
  assert.equal(metadata.downloadSize.sizeBytes, original.length);
  assert.equal(metadata.filePath, undefined);
  assert.equal(downloadCount, 1, 'only the requested authenticated preview');
  assert.equal((await call('download-attachment', link)).reason, 'stale_frame');
  const coordinates = { ...link, frameId: (await call('screenshot')).frameId };
  assert.equal((await call('download-attachment', coordinates, sibling)).reason, 'session_closed');
  const downloaded = await call('download-attachment', coordinates);
  assert.equal(downloaded.state, 'ready', downloaded.reason);
  assert.equal(downloaded.mimeType, 'application/pdf');
  assert.equal(downloaded.sizeBytes, original.length);
  assert.equal(downloaded.sha256, createHash('sha256').update(original).digest('hex'));
  assert.deepEqual(await fs.readFile(downloaded.filePath), original);
  assert.equal(path.dirname(downloaded.filePath), path.join(path.dirname(active), 'attachments'));
  assert.equal(downloaded.image, undefined);
  assert.equal((await call('download-attachment', coordinates)).reason, 'stale_frame');
  assert.equal(downloadCount, 2, 'the preview and the separate fresh download each use one GET');
  const rendered = await call('read-text', { controlQuery: 'Download opaque original' });
  assert.match(rendered.text, /Download opaque original/u);
  const [opaqueLink] = rendered.controls;
  assert.equal(opaqueLink.label, 'Download opaque original');
  const opaque = await call('download-attachment', { frameId: rendered.frameId, x: opaqueLink.x, y: opaqueLink.y });
  assert.equal(opaque.mimeType, 'application/octet-stream');
  assert.deepEqual(await fs.readFile(opaque.filePath), opaqueOriginal);
  const audioFrame = await call('navigate', { url: origin + '/fixture-audio' });
  assert.equal(audioFrame.state, 'ready', audioFrame.reason);
  const recorded = await call('download-audio', { frameId: audioFrame.frameId,
    x: Math.floor(audioFrame.width / 2), y: Math.floor(audioFrame.height / 2) });
  assert.equal(recorded.mimeType, 'audio/wav', recorded.reason);
  assert.deepEqual(await fs.readFile(recorded.filePath), voice);
  assert.equal((await call('close')).state, 'closed');
  await waitForRelease(active);

  // After the worker closes, an established unnamed chat profile can still be
  // restored without choosing from the named catalogue again.
  const resumedChat = await call('navigate', { url: origin + '/restored', mode: 'protected' });
  assert.equal(resumedChat.mode, 'protected');
  assert.equal(resumedChat.state, 'preparing', JSON.stringify(resumedChat));
  assert.equal((await call('wait')).state, 'ready');
  assert.equal(restoredCookie, 'browser_fixture=kept');
  assert.equal((await call('read-dom')).reason, 'protected_mode');
  assert.match((await call('read-text')).text, /Download original/u);
  assert.equal((await call('close')).state, 'closed');
  await waitForRelease(active);

  const { claim: team } = await createProfile('Team', 'protected');
  const inProfile = (claim, operation, args) => call(operation, args, claim.owner, t.signal, claim.profileId);
  const login = async (claim, endpoint) => {
    assert.equal((await inProfile(claim, 'setup', { url: origin + endpoint })).state, 'preparing');
    let manualState;
    for (let i = 0; i < 300; i++) {
      manualState = await inProfile(claim, 'status');
      if (manualState.state !== 'preparing') break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(manualState.state, 'manual_input_required', JSON.stringify(manualState));
    // Another chat can choose this profile but cannot see or close the first
    // chat's active login window. No handoff of the live session is needed.
    assert.equal((await inProfile({ ...claim, owner: sibling }, 'screenshot')).reason, 'session_busy');
    assert.equal((await inProfile({ ...claim, owner: sibling }, 'close')).reason, 'session_busy');
    const saved = await inProfile(claim, 'ready');
    assert.equal(saved.state, 'saved_unverified', JSON.stringify(saved));
    // This HTTP fixture still stops and saves. The HTTPS handoff is covered
    // by the native extension suite. Release the worker before a cold restore.
    assert.equal((await inProfile(claim, 'close')).state, 'closed');
    await waitForRelease(claim.active);
  };
  await login(personal, '/fixture-login');
  await login(team, '/fixture-team-login');

  const checkAccount = async claim => {
    assert.equal((await inProfile(claim, 'navigate', { url: origin + '/account-check' })).state, 'preparing');
    const result = await inProfile(claim, 'wait');
    assert.equal(result.state, 'ready', JSON.stringify({ reason: result.reason, diagnostic: result.diagnostic }));
  };
  // Both accounts remain independent when used in the same chat. After a
  // normal close a second chat can restore the same personal snapshot.
  await checkAccount(personal);
  await checkAccount(team);
  assert.ok((await inProfile(personal, 'read-dom')).dom.some(node => node.tag === 'a'));
  assert.equal((await inProfile(team, 'read-dom')).reason, 'protected_mode');
  assert.equal((await inProfile(team, 'navigate', { url: origin, mode: 'normal' })).reason, 'protected_mode');
  assert.equal((await inProfile(personal, 'close')).state, 'closed');
  await waitForRelease(personal.active);
  personal.owner = sibling;
  await checkAccount(personal);
  assert.equal((await inProfile(personal, 'status')).mode, 'normal');
  assert.deepEqual(accountChecks, ['browser_fixture=kept', 'browser_fixture=team', 'browser_fixture=kept']);

  const uploadPath = path.join(directory, 'fixture.skillpkg');
  await fs.writeFile(uploadPath, uploadOriginal);
  const uploadFrame = await inProfile(personal, 'navigate', { url: origin + '/fixture-upload' });
  assert.equal(uploadFrame.state, 'ready', uploadFrame.reason);
  assert.equal(uploadFrame.image.mimeType, 'image/png');
  assert.equal((await readVisualOwner(path.join(personal.active, 'owner.json'))).presentation, 'hidden');
  const upload = { frameId: uploadFrame.frameId, x: Math.floor(uploadFrame.width / 2),
    y: Math.floor(uploadFrame.height / 2), files: [uploadPath] };
  assert.equal((await inProfile({ ...personal, owner }, 'upload-files', upload)).reason, 'session_busy');
  const selected = await inProfile(personal, 'upload-files', upload);
  assert.equal(selected.state, 'ready', selected.reason);
  for (let i = 0; i < 300 && !uploads[0]?.bytes && !uploads[0]?.invalid; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal((await inProfile(personal, 'upload-files', upload)).reason, 'stale_frame');
  assert.deepEqual(uploads, [{ cookie: 'browser_fixture=kept', name: 'fixture.skillpkg', bytes: uploadOriginal }]);
  const embedded = await inProfile(personal, 'navigate', { url: origin + '/fixture-embedded-picker' });
  assert.equal(embedded.state, 'ready', embedded.reason);
  const embeddedSelection = await inProfile(personal, 'upload-files', { ...upload, frameId: embedded.frameId,
    x: Math.floor(embedded.width / 2), y: Math.floor(embedded.height / 2) });
  assert.equal(embeddedSelection.state, 'ready', embeddedSelection.reason);
  for (let i = 0; i < 300 && !uploads[1]?.bytes && !uploads[1]?.invalid; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.deepEqual(uploads, Array.from({ length: 2 }, () => ({
    cookie: 'browser_fixture=kept', name: 'fixture.skillpkg', bytes: uploadOriginal,
  })));
  assert.deepEqual(await fs.readFile(uploadPath), uploadOriginal);
  // Recovery can narrow a normal profile for a single launch. Reuse its
  // saved account, leave the catalogue intact and never retry the upload.
  assert.equal((await inProfile(personal, 'close')).state, 'closed');
  await waitForRelease(personal.active);
  const recovery = await inProfile(personal, 'navigate', { url: origin + '/account-check', mode: 'protected' });
  assert.equal(recovery.mode, 'protected');
  assert.equal((await inProfile(personal, 'wait')).state, 'ready');
  assert.equal((await inProfile(personal, 'read-dom')).reason, 'protected_mode');
  assert.match((await inProfile(personal, 'read-text')).text, /Fixture link/u);
  assert.equal(accountChecks.at(-1), 'browser_fixture=kept');
  assert.equal(uploads.length, 2);
  assert.deepEqual((await call('list-profiles')).profiles.find(item => item.id === profile.id), profile);
  // A new public operation cannot silently land without a native scenario.
  assert.deepEqual([...exercisedOperations].sort(), [...tool.inputSchema.properties.operation.enum].sort());
});

test('detached worker keeps its original lease and encrypted storage across short calls', { skip: process.env.TRELIO_VISUAL_NATIVE_TEST !== '1', timeout: 180_000 }, async t => {
  const fixtureRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-worker-test-')));
  // The retired layout would append the account hash and browser generation
  // here, then cross MAX_PATH inside Chromium's cache. Keep this Unicode path
  // below the new launch budget while exercising the real detached worker.
  const directory = process.platform === 'win32'
    ? path.join(fixtureRoot, 'Профиль ' + 'a'.repeat(Math.max(0, 107 - fixtureRoot.length))) : fixtureRoot;
  await fs.mkdir(directory, { recursive: true });
  let invalidDocumentRequests = 0;
  const externalNavigations = [];
  const externalPdf = Buffer.from('%PDF-1.7\nSynthetic external original\n%%EOF\n');
  const upload = Promise.withResolvers();
  const external = http.createServer(async (req, res) => {
    if (['/direct', '/redirected'].includes(req.url)) externalNavigations.push(req.url);
    if (req.url === '/original') {
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment' });
      res.end(externalPdf);
      return;
    }
    if (req.url === '/upload' && req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      upload.resolve(Buffer.concat(chunks));
      res.end('ok');
      return;
    }
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><p>External visual fixture</p>
      <button style="position:absolute;left:30px;top:100px;width:160px;height:50px"
        onclick="document.querySelector('input').click()">Attach file</button>
      <input type="file" hidden onchange="fetch('/upload',{method:'POST',body:this.files[0]})">`);
  });
  await new Promise(resolve => external.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    external.closeAllConnections();
    await new Promise(resolve => external.close(resolve));
  });
  const externalOrigin = `http://127.0.0.1:${external.address().port}`;
  const server = http.createServer((req, res) => {
    if (req.url === '/download-page') {
      res.setHeader('Content-Type', 'text/html');
      res.end(`<!doctype html><a href="${externalOrigin}/original"
        style="position:absolute;left:30px;top:50px;width:160px;height:50px">Download PDF</a>`);
      return;
    }
    if (req.url === '/redirect-external') {
      res.writeHead(302, { Location: externalOrigin + '/redirected' });
      res.end();
      return;
    }
    if (req.url === '/non-document') {
      invalidDocumentRequests++;
      res.setHeader('Content-Type', 'application/json');
      res.end('{"fixture":"never observed"}');
      return;
    }
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><body style="background:#45cc77;height:1800px">Synthetic visual fixture</body>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const start = Date.now();
  const env = { TRELIO_ORIGIN: 'https://example.test', TRELIO_SKILL_ID: 'synthetic-visual-fixture', TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({ id: randomUUID() }), TRELIO_SKILL_COMPANY_ID: randomUUID(), TRELIO_SKILL_MEMBER_ID: randomUUID(), TRELIO_BROWSER_SESSION_POLICY_JSON: JSON.stringify({ apiVersion: 1, sessionClass: 'protected-snapshot', manualAssist: true, leaseMs: 150_000 }), TRELIO_BROWSER_SESSION_STARTED_AT: String(start), TRELIO_BROWSER_SESSION_DEADLINE_AT: String(start + 150_000) };
  const authentication = {
    steps: [{ id: 'login', origin, challenge: '#login-form', fields: { login: '#login', password: '#password' }, submit: '#submit' }],
    success: [{ origin, selector: '#signed-in' }],
  };
  const options = { attachmentDownloads: true, fileUploads: true, authentication };
  const call = (operation, args = {}) => runVisualSession({ origins: [origin], ...options,
    operation, args, env, fixture: { directory, headless: process.env.TRELIO_VISUAL_FIXTURE_HEADLESS === '1' } });
  const scope = visualStorageScope({ origin: 'https://example.test', skillId: env.TRELIO_SKILL_ID, accountId: JSON.parse(env.TRELIO_SKILL_ACCOUNT_JSON).id });
  const { AsyncEntry } = await loadVisualDependencies();
  const store = new ProtectedVisualStore({ directory, scope, AsyncEntry });
  const waitForClose = async () => {
    for (let i = 0; i < 300; i++) {
      if (!await fs.stat(path.join(store.directory, 'active')).then(() => true, e => { if (e.code === 'ENOENT') return false; throw e; })) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Synthetic worker did not close within cleanup deadline');
  };
  let failure;
  try {
    // The password already exists, but browser setup has never run. The real
    // detached worker must return that first probe through its control server.
    const fingerprint = visualAuthenticationFingerprint(normalizeVisualAuthentication(authentication, { origins: [origin], fixtureOnly: true }));
    await store.writeCredentials({ schemaVersion: 1, fingerprint, login: 'SYNTHETIC_USER', password: 'SYNTHETIC_PASSWORD', totp: '', attempt: null });
    assert.equal((await call('credentials-status')).state, 'preparing');
    let credentialRead;
    for (let i = 0; i < 240; i++) {
      credentialRead = await call('wait');
      if (credentialRead.state !== 'preparing') break;
      await new Promise(resolve => setTimeout(resolve, 125));
    }
    assert.equal(credentialRead.state, 'saved_unverified', credentialRead.reason);
    assert.deepEqual(await call('status'), credentialRead);
    assert.equal(await store.read(), null);
    await call('close'); await waitForClose();

    assert.equal((await call('setup', { url: origin })).state, 'preparing');
    let status;
    for (let i = 0; i < 120; i++) {
      status = await call('status');
      if (status.state !== 'preparing') break;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.equal(status.state, 'manual_input_required', JSON.stringify({ reason: status.reason, diagnostic: await fs.readFile(path.join(directory, 'fixture-diagnostic.json'), 'utf8').catch(() => '') }));
    if (process.platform === 'win32') {
      const staging = path.join(directory, 'v');
      const [generation, ...others] = await fs.readdir(staging);
      assert.match(generation, /^b-[a-zA-Z0-9]{6}$/u);
      assert.deepEqual(others, []);
      assert.ok((await fs.stat(path.join(staging, generation, 'profile'))).isDirectory());
      assert.ok((await fs.stat(path.join(staging, generation, 'extension', 'manifest.json'))).isFile());
      assert.equal((await fs.readdir(store.directory)).some(name => name.startsWith('extension-session-')), false);
    }
    assert.equal((await call('screenshot')).reason, 'manual_control_active');
    assert.equal((await call('ready')).state, 'saved_unverified');
    if (process.platform === 'win32') assert.deepEqual(await fs.readdir(path.join(directory, 'v')), []);
    const frame = await call('navigate', { url: origin });
    assert.equal(frame.state, 'ready', JSON.stringify({ reason: frame.reason, diagnostic: await fs.readFile(path.join(directory, 'fixture-diagnostic.json'), 'utf8').catch(() => '') })); assert.ok(frame.image);
    assert.equal((await runVisualSession({ origins: [origin], ...options, externalNavigation: false,
      operation: 'navigate', args: { url: origin }, env,
      fixture: { directory, headless: process.env.TRELIO_VISUAL_FIXTURE_HEADLESS === '1' } })).reason,
      'observation_mode_mismatch', 'a live worker cannot change its pinned navigation mode');
    const next = await call('scroll', { frameId: frame.frameId, x: 300, y: 300, deltaY: 500 });
    assert.equal(next.state, 'ready', JSON.stringify({ next, diagnostic: await fs.readFile(path.join(directory, 'fixture-diagnostic.json'), 'utf8').catch(() => '') }));
    assert.equal(next.scroll.up, true);
    assert.equal((await call('scroll', { frameId: frame.frameId, x: 300, y: 300, deltaY: 500 })).reason, 'stale_frame');
    assert.equal((await call('navigate', { url: externalOrigin + '/direct' })).state, 'ready');
    const redirected = await call('navigate', { url: origin + '/redirect-external' });
    assert.equal(redirected.state, 'ready');
    assert.deepEqual(externalNavigations, ['/direct', '/redirected']);
    // The provider declares only the first origin. Use its ordinary link to
    // fetch an original from the second origin, with no additional CDN scope.
    const filePage = await call('navigate', { url: origin + '/download-page' });
    assert.equal(filePage.state, 'ready');
    const downloaded = await call('download-attachment', { frameId: filePage.frameId, x: 100, y: 75 });
    assert.equal(downloaded.state, 'ready', downloaded.reason);
    assert.deepEqual(await fs.readFile(downloaded.filePath), externalPdf);
    const uploadPage = await call('navigate', { url: externalOrigin + '/file-picker' });
    assert.equal(uploadPage.state, 'ready');
    const uploaded = await call('upload-files', { frameId: uploadPage.frameId, x: 100, y: 125, files: [downloaded.filePath] });
    assert.equal(uploaded.state, 'ready', uploaded.reason);
    let uploadTimeout;
    try {
      const received = await Promise.race([upload.promise, new Promise((_, reject) => {
        uploadTimeout = setTimeout(() => reject(new Error('Synthetic upload did not reach the second origin.')), 30_000);
      })]);
      assert.deepEqual(received, externalPdf);
    } finally { clearTimeout(uploadTimeout); }
    assert.equal((await call('close')).state, 'closed');
    // Close is acknowledged before its bounded cleanup, so wait for the exact
    // claim to disappear before removing this synthetic key and directory.
    await waitForClose();
    assert.ok(await store.read());
    // A cold Chromium restores its synthetic snapshot but refuses a non-HTML
    // response. Wait must observe that result, even though storage restored.
    assert.equal((await call('navigate', { url: origin + '/non-document' })).state, 'preparing');
    const original = await call('wait');
    assert.equal(original.reason, 'document_blocked', JSON.stringify({ state: original.state, reason: original.reason }));
    assert.equal(original.state, 'error');
    assert.ok(original.sessionId);
    assert.equal((await call('status')).state, 'saved_unverified');
    assert.deepEqual(await call('wait'), original);
    assert.equal(invalidDocumentRequests, 1, 'waiting never repeats the original navigation');
    const recovered = await call('navigate', { url: origin });
    assert.equal(recovered.state, 'ready');
    assert.equal(recovered.sessionId, original.sessionId);
    assert.equal((await call('wait')).state, 'ready', 'a new operation supersedes the initial failure');
    await call('close'); await waitForClose();
    // Exercise the REAL detached entrypoint and repeated public observations
    // after a deterministic pre-browser failure. Never corrupt a real account
    // or unlock the synthetic vault again: malformed envelope shape is refused
    // before key access, and the original bytes must remain untouched.
    await writePrivateJsonFile(store.file, { format: 'SYNTHETIC_INVALID_ENVELOPE' });
    const rejectedBytes = await fs.readFile(store.file);
    assert.equal((await call('navigate', { url: origin })).state, 'preparing');
    let failed;
    for (let i = 0; i < 120; i++) {
      failed = await call('status');
      if (failed.state !== 'preparing') break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.equal(failed.state, 'error');
    assert.deepEqual(failed.diagnostic, { stage: 'storage_read', code: 'storage_corrupt' });
    assert.deepEqual((await call('wait')).diagnostic, failed.diagnostic);
    assert.deepEqual((await call('status')).diagnostic, failed.diagnostic);
    assert.deepEqual(await fs.readFile(store.file), rejectedBytes, 'diagnosis never resets damaged auth state');
    await call('close'); await waitForClose();
  } catch (error) { failure = error; }
  finally {
    let stopped = false, diagnostic = '';
    try {
      await call('close'); await waitForClose(); stopped = true; await store.remove();
    } catch (error) {
      // A failed shutdown must neither mask the ORIGINAL browser assertion nor
      // leave this test's HTTP listener alive until the hosted job is killed.
      // Keep the private directory/key if a worker still owns its claim: test
      // cleanup is not permission to erase an active profile or kill a disk PID.
      failure ||= error;
    } finally {
      store.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      if (failure) diagnostic = await fs.readFile(path.join(directory, 'fixture-diagnostic.json'), 'utf8').catch(() => '');
      if (stopped && !failure) {
        // The exact worker claim is gone and this directory belongs only to
        // the fixture. Windows may briefly retain a just-closed file handle;
        // use the same bounded disposal policy as the other native fixtures.
        // This retries removal only, never close/authentication/provider work,
        // and failed assertions retain their original evidence without disposal.
        try { await fs.rm(fixtureRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
        catch (error) { failure ||= error; }
      }
    }
    if (failure) {
      // This synthetic worker writes only closed, allowlisted stages. Never
      // dump owner.json: it includes the private control bearer token.
      failure.message += `; synthetic worker evidence: ${diagnostic || 'unavailable'}`;
      throw failure;
    }
  }
});


for (const mode of [true, 'queue']) test('five native owners share one application seat without sharing control: ' + mode, {
  skip: process.env.TRELIO_VISUAL_NATIVE_TEST !== '1', timeout: 180000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-single-')));
  let visits = 0;
  const server = http.createServer((request, response) => {
    if (request.url === '/app') visits++;
    response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
    response.end('<!doctype html><body style="background:#45cc77;height:2000px">Synthetic application</body>');
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  await listener.listen();
  const origin = 'http://127.0.0.1:' + server.address().port, url = origin + '/app', started = Date.now();
  const account = { TRELIO_ORIGIN: 'https://example.test', TRELIO_SKILL_ID: 'synthetic-single',
    TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({ id: randomUUID() }), TRELIO_SKILL_COMPANY_ID: randomUUID(),
    TRELIO_SKILL_MEMBER_ID: randomUUID(), TRELIO_BROWSER_SESSION_POLICY_JSON: JSON.stringify({
      apiVersion: 1, sessionClass: 'protected-snapshot', manualAssist: true, leaseMs: 150000 }),
    TRELIO_BROWSER_SESSION_STARTED_AT: String(started), TRELIO_BROWSER_SESSION_DEADLINE_AT: String(started + 150000) };
  const owners = Array.from({ length: 5 }, () => ({ ...account, TRELIO_SKILL_RUNTIME_SESSION_ID: randomUUID() }));
  const call = (env, operation, args = {}) => runVisualSession({ origins: [origin], operation, args, env,
    singleAccountSession: mode, presentation: 'hidden', fixture: { directory, headless: true } });
  const { AsyncEntry } = await loadVisualDependencies();
  const store = new ProtectedVisualStore({ directory, scope: visualSessionBinding(account).scope, AsyncEntry });
  async function close(env) {
    const outcome = await call(env, 'close');
    assert.notEqual(outcome.state, 'error', outcome.reason);
    // A close during initial bootstrap may still be waiting for its worker.
    const active = path.join(browserExecutionDirectory(store.directory, env), 'active');
    for (let i = 0; i < 300; i++) {
      if (!await fs.stat(active).catch(error => { if (error.code !== 'ENOENT') throw error; })) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.fail('worker still active');
  }
  try {
    const outcomes = await Promise.all(owners.map(async env => {
      let result = await call(env, 'navigate', { url });
      while (result.state === 'preparing' && result.reason !== 'session_queued' && !t.signal.aborted) result = await call(env, 'wait');
      return result;
    }));
    const winner = owners[outcomes.findIndex(value => value.state === 'ready')];
    assert.ok(winner, JSON.stringify(outcomes.map(({ state, reason, diagnostic }) => ({ state, reason, diagnostic }))));
    if (mode === 'queue') {
      const line = outcomes.map((value, index) => ({ value, env: owners[index] }))
        .filter(item => item.value.reason === 'session_queued')
        .sort((a, b) => a.value.queuePosition - b.value.queuePosition);
      assert.deepEqual(line.map(item => item.value.queuePosition), [1, 2, 3, 4]);
      assert.equal(visits, 1);
      const last = line.at(-1).env;
      assert.equal((await call(last, 'navigate', { url })).queuePosition, 4);
      assert.equal((await call(last, 'setup', { url })).reason, 'observation_mode_mismatch');
      assert.equal((await call(winner, 'navigate', { url })).state, 'ready');
      await close(winner);
      // No passive status or faster duplicate request from the tail may
      // open the page. A live wait promotes exactly one worker per save.
      assert.equal((await call(line[0].env, 'status')).reason, 'session_queued');
      const incompatible = await runVisualSession({ origins: [origin], operation: 'wait', args: {}, env: line[0].env,
        singleAccountSession: true, presentation: 'hidden', fixture: { directory, headless: true } });
      assert.equal(incompatible.reason, 'observation_mode_mismatch');
      assert.equal((await call(last, 'navigate', { url })).queuePosition, 4);
      assert.equal(visits, 1);
      for (const [index, { env, value }] of line.entries()) {
        let next = await call(env, 'wait');
        while (next.state === 'preparing' && !t.signal.aborted) next = await call(env, 'wait');
        assert.equal(next.state, 'ready', next.reason);
        assert.equal(next.sessionId, value.sessionId);
        assert.equal(visits, index + 2);
        await close(env);
      }
      return;
    }
    assert.equal(outcomes.filter(value => value.reason === 'session_busy').length, 4);
    const waiting = owners.filter(env => env !== winner);
    await close(waiting[0]);
    const resumed = await call(winner, 'navigate', { url });
    assert.equal(resumed.state, 'ready', resumed.reason);
    assert.equal(resumed.sessionId, outcomes[owners.indexOf(winner)].sessionId);
    // Omitting the signed option cannot unpin a running application.
    const changed = await runVisualSession({ origins: [origin], operation: 'navigate', args: { url }, env: winner,
      presentation: 'hidden', fixture: { directory, headless: true } });
    assert.equal(changed.reason, 'observation_mode_mismatch');
    assert.equal((await call(winner, 'navigate', { url: origin + '/other' })).reason, 'observation_mode_mismatch');
    assert.equal(visits, 1);
    await close(winner);
    // A denied owner can explicitly open a fresh page after the save. An
    // unsuccessful start never queues a hidden login for later execution.
    const next = await call(waiting[1], 'navigate', { url });
    assert.equal(next.state, 'ready', next.reason);
    assert.equal(visits, 2);
  } finally {
    await listener.stop();
    const closed = await Promise.allSettled(owners.map(close));
    const failure = closed.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    try { await store.remove(); } finally { store.close(); }
    await fs.rm(directory, { recursive: true, force: true });
  }
});

// These are ordinary signed skill options, with no request for a
// single-page application. The site changes the login on a work page,
// not in setup. A pre-mounted copy cannot observe the change. Verify the
// server's observations rather than assuming a successful close means login.
for (const observationMode of ['text', 'image']) test('parallel account restores refresh, manual login and logout across chats: ' + observationMode, {
  skip: process.env.TRELIO_VISUAL_NATIVE_TEST !== '1', timeout: 180000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-account-turn-')));
  const visits = [];
  const server = http.createServer((request, response) => {
    const route = request.url;
    // Cover both the session overlay and persistent native Cookie DB.
    const expiry = observationMode === 'image' ? '; Max-Age=3600' : '';
    if (['/login', '/refresh', '/document', '/logout', '/check', '/visitor', '/signed-out'].includes(route)) {
      const current = request.headers.cookie || '';
      visits.push([route, current.includes('fixture=refreshed') ? 'refreshed' : current.includes('fixture=initial') ? 'initial' : 'empty']);
      if (route === '/visitor') {
        // A second browser is refused. The sign-in redirect drops its local
        // copy of the login and issues an anonymous cookie. A simple
        // "cookies changed" bit would give this visit the account revision.
        response.writeHead(302, { Location: '/signed-out', 'Set-Cookie': [
          'fixture=; Max-Age=0; Path=/', 'visitor=anonymous; HttpOnly; Path=/' + expiry,
        ] });
        response.end();
        return;
      }
      if (route === '/login') response.setHeader('Set-Cookie', 'fixture=initial; HttpOnly; Path=/' + expiry);
      if (route === '/refresh') response.setHeader('Set-Cookie', 'fixture=refreshed; HttpOnly; Path=/' + expiry);
      if (route === '/logout') response.setHeader('Set-Cookie', 'fixture=; Max-Age=0; Path=/');
    }
    response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
    response.end('<!doctype html><body style="background:#45cc77">Synthetic document</body>');
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  await listener.listen();
  const origin = 'http://127.0.0.1:' + server.address().port, start = Date.now();
  const base = { TRELIO_ORIGIN: 'https://example.test', TRELIO_SKILL_ID: 'ordinary-browser',
    TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({ id: randomUUID() }), TRELIO_SKILL_COMPANY_ID: randomUUID(),
    TRELIO_SKILL_MEMBER_ID: randomUUID(), TRELIO_BROWSER_SESSION_POLICY_JSON: JSON.stringify({
      apiVersion: 1, sessionClass: 'protected-snapshot', manualAssist: true, leaseMs: 150000 }),
    TRELIO_BROWSER_SESSION_STARTED_AT: String(start), TRELIO_BROWSER_SESSION_DEADLINE_AT: String(start + 150000) };
  const chats = Array.from({ length: 3 }, () => ({ ...base, TRELIO_SKILL_RUNTIME_SESSION_ID: randomUUID() }));
  const call = (index, operation, route, mode = observationMode) => runVisualSession({
    origins: [origin], observationMode: mode, operation, args: route ? { url: origin + route } : {},
    env: chats[index], presentation: 'hidden', fixture: { directory, headless: true },
  });
  const settle = async (index, operation, route) => {
    let result = await call(index, operation, route);
    while (result.state === 'preparing' && result.reason !== 'session_queued' && !t.signal.aborted) {
      // Manual setup may stay open indefinitely. Poll its receipt without
      // consuming the long wait intended for a pending page launch.
      if (operation === 'setup') await new Promise(resolve => setTimeout(resolve, 100));
      result = await call(index, operation === 'setup' ? 'status' : 'wait');
    }
    return result;
  };
  const { AsyncEntry } = await loadVisualDependencies();
  const store = new ProtectedVisualStore({ directory, scope: visualSessionBinding(base).scope, AsyncEntry });
  try {
    assert.equal((await settle(0, 'setup', '/login')).state, 'manual_input_required');
    // Login is still in progress. A second chat gets its own guest
    // browser immediately. Closing that guest cannot consume the base.
    const guest = await settle(1, 'navigate', '/document');
    assert.equal(guest.state, 'ready', guest.reason);
    assert.equal((await call(1, 'close')).state, 'closed');
    assert.equal((await call(0, 'ready')).state, 'saved_unverified');
    const reader = await settle(0, 'navigate', '/document');
    assert.equal(reader.state, 'ready', reader.reason);
    const visitor = await settle(1, 'navigate', '/visitor');
    assert.equal(visitor.state, 'ready', visitor.reason);
    assert.notEqual(visitor.sessionId, reader.sessionId);
    assert.equal((await call(1, 'close')).state, 'closed');
    // Reopen the losing chat while the working one is still live. It must
    // use the account head, never its privately retained signed-out state.
    const refresh = await settle(1, 'navigate', '/refresh');
    assert.equal(refresh.state, 'ready', refresh.reason);
    assert.notEqual(refresh.sessionId, reader.sessionId);
    // Exercise both close orders. The refreshed cookie must win over
    // housekeeping from a passive reader even when the refresh closes first.
    for (const index of observationMode === 'text' ? [0, 1] : [1, 0]) {
      assert.equal((await call(index, 'close')).state, 'closed');
    }
    const third = await settle(2, 'navigate', '/check');
    assert.equal(third.state, 'ready', third.reason);
    // Changed close first. The live reader retains its own context and
    // navigation, but its eventual close must not resurrect the login.
    assert.equal((await settle(1, 'navigate', '/logout')).state, 'ready');
    assert.equal((await call(1, 'close')).state, 'closed');
    assert.equal((await call(2, 'navigate', '/document')).sessionId, third.sessionId);
    assert.equal((await call(2, 'close')).state, 'closed');
    assert.equal((await settle(0, 'navigate', '/check')).state, 'ready');
    assert.deepEqual(visits, [['/login', 'empty'], ['/document', 'empty'],
      ['/document', 'initial'], ['/visitor', 'initial'], ['/signed-out', 'empty'],
      ['/refresh', 'initial'], ['/check', 'refreshed'],
      ['/logout', 'refreshed'], ['/document', 'refreshed'], ['/check', 'empty']]);
  } finally {
    await listener.stop();
    await Promise.all(chats.map(async (env, index) => {
      await call(index, 'close');
      const active = path.join(browserExecutionDirectory(store.directory, env), 'active');
      for (let i = 0; i < 300; i++) {
        if (!await fs.stat(active).catch(error => { if (error.code !== 'ENOENT') throw error; })) return;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.fail('worker still active');
    }));
    try { await store.remove(); } finally { store.close(); }
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

// Independent fresh accounts exercise concurrent cold init more than once;
// these are separate synthetic lifecycles, never retries of a failed action.
for (const repetition of [1, 2, 3]) test(`native browser workers of two chats keep separate contexts, frames and shutdown on different saved accounts (fresh ${repetition})`, {
  skip: process.env.TRELIO_VISUAL_NATIVE_TEST !== '1', timeout: 180000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-native-two-chats-')));
  const server = http.createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end('<!doctype html><body style="background:#45cc77;height:2000px">Synthetic parallel browser</body>');
  });
  const ownedServer = ownFixtureHttpServer(server, t.signal);
  await ownedServer.listen();
  const origin = `http://127.0.0.1:${server.address().port}`, started = Date.now();
  const base = { TRELIO_ORIGIN: 'https://example.test', TRELIO_SKILL_ID: 'synthetic-parallel-native',
    TRELIO_SKILL_COMPANY_ID: randomUUID(),
    TRELIO_SKILL_MEMBER_ID: randomUUID(), TRELIO_BROWSER_SESSION_POLICY_JSON: JSON.stringify({
      apiVersion: 1, sessionClass: 'protected-snapshot', manualAssist: true, leaseMs: 150000 }),
    TRELIO_BROWSER_SESSION_STARTED_AT: String(started), TRELIO_BROWSER_SESSION_DEADLINE_AT: String(started + 150000) };
  // Exercise both attested session ownership and the MultiTool-only path
  // through real workers, with no additional browser startup per matrix.
  const owners = [0, 1].map(() => ({ ...base, TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({ id: randomUUID() }),
    ...(repetition === 2 ? { TRELIO_SKILL_BROWSER_CHAT_OWNER: createHash('sha256').update(randomUUID()).digest('hex') }
      : { TRELIO_SKILL_RUNTIME_SESSION_ID: randomUUID() }) }));
  const call = (index, operation, args = {}) => runVisualSession({ origins: [origin], operation, args,
    env: owners[index], fixture: { directory, headless: process.env.TRELIO_VISUAL_FIXTURE_HEADLESS === '1' } });
  const bindings = owners.map(visualSessionBinding);
  const evidence = index => fs.readFile(path.join(directory,
    `fixture-diagnostic-${visualSessionBinding(owners[index]).executionOwner}.json`), 'utf8').catch(() => 'unavailable');
  const active = index => path.join(browserExecutionDirectory(path.join(directory, 'visual-browser', bindings[index].scope), owners[index]), 'active');
  const closed = async index => {
    for (let attempt = 0; attempt < 300; attempt++) {
      const exists = await fs.lstat(active(index)).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
      if (!exists) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('Synthetic parallel worker cleanup was not confirmed');
  };
  let cleanupComplete = false, failure;
  try {
    const starts = await Promise.all(owners.map((_, index) => call(index, 'setup', { url: origin })));
    assert.deepEqual(starts.map(value => value.state), ['preparing', 'preparing']);
    for (let index = 0; index < 2; index++) {
      let status;
      for (let attempt = 0; attempt < 120; attempt++) {
        status = await call(index, 'status');
        if (status.state !== 'preparing') break;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      // Keep only the production closed startup diagnostic. A failed native
      // child must expose its stage/cause, never owner.json or control tokens.
      assert.equal(status.state, 'manual_input_required', JSON.stringify({ reason: status.reason, diagnostic: status.diagnostic,
        workerEvidence: await evidence(index) }));
      const ready = await call(index, 'ready');
      // Observe the original response once. A failure must retain its closed
      // reason and SAME worker tail without another ready/status/native input,
      // a longer deadline or a weaker snapshot assertion.
      assert.equal(ready.state, 'saved_unverified', JSON.stringify({ index, reason: ready.reason,
        diagnostic: ready.diagnostic, workerEvidence: await evidence(index) }));
    }
    const observations = await Promise.all(owners.map(async (_, index) => {
      const navigationStarted = performance.now();
      const value = await call(index, 'navigate', { url: origin });
      return { value, elapsedMs: Math.round(performance.now() - navigationStarted) };
    }));
    // Preserve each ORIGINAL initial response before cleanup. The fresh
    // launch uses screenshot internally, so the navigation-only trace used
    // to omit its failure entirely. Never print image/body/frame/owner data,
    // repeat the request or relax the same ready assertion.
    observations.forEach(({ value, elapsedMs }, index) => assert.equal(value.state, 'ready',
      JSON.stringify({ phase: 'initial_navigation', index, elapsedMs, reason: value.reason, diagnostic: value.diagnostic })));
    const [a, b] = observations.map(({ value }) => value);
    assert.notEqual(a.sessionId, b.sessionId);
    assert.equal((await call(1, 'scroll', { frameId: a.frameId, x: 300, y: 300, deltaY: 100 })).reason, 'stale_frame');
    assert.equal((await call(0, 'close')).state, 'closed'); await closed(0);
    const navigationStarted = performance.now();
    const next = await call(1, 'navigate', { url: origin });
    // Capture the original closed result before cleanup. Time the failed
    // request itself so setup and shutdown do not look like its timeout.
    assert.equal(next.state, 'ready', 'closing the sibling preserves this browser: ' + JSON.stringify({
      elapsedMs: Math.round(performance.now() - navigationStarted),
      reason: next.reason,
      diagnostic: next.diagnostic,
    }));
    const scrollStarted = performance.now();
    const scrolled = await call(1, 'scroll', { frameId: next.frameId, x: 300, y: 300, deltaY: 100 });
    // The original scroll response must survive later shutdown diagnostics.
    // Do not repeat input or capture to manufacture a successful observation.
    assert.equal(scrolled.state, 'ready', 'the surviving browser scrolls once: ' + JSON.stringify({
      elapsedMs: Math.round(performance.now() - scrollStarted), reason: scrolled.reason,
      diagnostic: scrolled.diagnostic,
    }));
  } catch (error) { failure = error; }
  finally {
    // Stop this fixture's listener even if a browser's queue never settles.
    // The shared helper also runs on test cancellation, which does not resume
    // a blocked async finally. No foreign worker/claim is touched here.
    try { await ownedServer.stop(); } catch (error) { failure ||= error; }
    try {
      let allClosed = true;
      for (let index = 0; index < 2; index++) {
        try { await call(index, 'close'); await closed(index); }
        catch (error) {
          // A second shutdown failure must not replace the original ready,
          // navigation or close assertion. Still close the other OWN worker;
          // one failed sibling must not skip its independent cleanup.
          failure ||= error; allClosed = false;
        }
      }
      if (allClosed) {
        const { AsyncEntry } = await loadVisualDependencies();
        for (const binding of bindings) {
          const store = new ProtectedVisualStore({ directory, scope: binding.scope, AsyncEntry });
          try { await store.remove(); } finally { store.close(); }
        }
        cleanupComplete = true;
      }
    } catch (error) { failure ||= error; }
    finally {
      // Keep failed native evidence and any still-owned profile intact. Both
      // tails contain only the worker's existing closed diagnostic vocabulary;
      // owner.json contains a bearer and must never be printed instead.
      if (failure) failure.message += `; synthetic parallel worker evidence: ${JSON.stringify(await Promise.all(owners.map((_, index) => evidence(index))))}`;
      if (cleanupComplete && !failure) {
        try { await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
        catch (error) { failure ||= error; }
      }
    }
    if (failure) throw failure;
  }
});
