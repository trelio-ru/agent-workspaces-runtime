import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { accountScope, accountText, createAccountCatalogue, splitAccountArguments, SkillAccountImportError,
  bridgeAccountEvidence, ACCOUNT_DIAGNOSTIC_BRIDGE_EXIT } from '../host-runtime/scripts/trelio-skill-accounts.mjs';
import { editPersonalAccountScope, prepareSkillAccount, runMaterializedAgentSkill, assertPrivatePathKind, ensurePrivateDirectory, readPrivateJsonFile, writePrivateJsonFile, buildAgentSkillRuntimeEnvironment, formatBridgeCommandError } from '../host-runtime/scripts/trelio-workspace.mjs';
import { ProcessDiagnosticError } from '../host-runtime/scripts/trelio-process-diagnostics.mjs';
import { visualSessionBinding } from '../host-runtime/scripts/trelio-visual-session.mjs';
import { PLAYWRIGHT_VERSION } from '../host-runtime/scripts/trelio-browser-session.mjs';

const company = crypto.randomUUID(), member = crypto.randomUUID(), connection = crypto.randomUUID();
const identity = { origin: 'https://example.test', skillId: 'example-skill', companyId: company,
  memberId: member, connectionId: connection };
const io = { checkDirectory: directory => assertPrivatePathKind(directory, "directory"), ensureDirectory: ensurePrivateDirectory, read: readPrivateJsonFile, write: writePrivateJsonFile };
async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-account-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return { directory, make: overrides => createAccountCatalogue({ directory,
    scope: accountScope({ ...identity, ...overrides }), io }) };
}

test('Codex reuses the saved protected browser login from the same MultiTool account', async t => {
  const fixtureDirectory = await fixture(t);
  const directory = await fs.realpath(fixtureDirectory.directory);
  const oldCli = path.join(directory, 'multitool.mjs');
  const newCli = path.join(directory, 'codex.mjs');
  const url = file => new URL(`../host-runtime/scripts/${file}.mjs`, import.meta.url).href;
  const modules = `
    import assert from 'node:assert/strict';
    import fs from 'node:fs/promises';
    import path from 'node:path';
    import { accountScope, createAccountCatalogue } from ${JSON.stringify(url('trelio-skill-accounts'))};
    import { assertPrivatePathKind, buildAgentSkillRuntimeEnvironment, ensurePrivateDirectory,
      prepareSkillAccount, readPrivateJsonFile, resolveSkillVisualStorageDirectory,
      resolveWorkspaceBridgeConfigDirectory, writePrivateJsonFile } from ${JSON.stringify(url('trelio-workspace'))};
    import { ProtectedVisualStore, visualStorageScope } from ${JSON.stringify(url('trelio-visual-store'))};
    import { authenticateVisualBrowser, configureVisualAuthentication, hasVisualAuthenticationCredentials,
      normalizeVisualAuthentication, runVisualSession, visualSessionBinding }
      from ${JSON.stringify(url('trelio-visual-session'))};
    const identity = ${JSON.stringify({ ...identity, origin: 'https://trelio.ru' })}, id = ${JSON.stringify(crypto.randomUUID())};
    const browserOrigin = 'https://auth.example.test';
    const skill = { skillId: identity.skillId, runtimeVersion: '1.0.0', parsedPackage: {
      capabilities: ['browser', 'local-accounts-v1', 'local-session'],
      browserSession: { apiVersion: 1, sessionClass: 'protected-snapshot', leaseMs: 180000, manualAssist: true },
    } };
    const recipe = normalizeVisualAuthentication({ steps: [{ id: 'login', origin: browserOrigin,
      challenge: '#login-form', fields: { login: '#user', password: '#password' }, submit: '#submit' }],
      success: [{ origin: browserOrigin, selector: '#inbox' }] }, { origins: [browserOrigin] });
    const credentialKey = Array(32).fill(17);
    // Stand-in for the OS vault. A test failure cannot silently create another
    // key when the second client reads the existing encrypted record.
    class Entry {
      async getSecret() { return [...credentialKey]; }
      async setSecret() { assert.fail('native key must be reused'); }
    }
    const io = { checkDirectory: directory => assertPrivatePathKind(directory, 'directory'),
      ensureDirectory: ensurePrivateDirectory, read: readPrivateJsonFile, write: writePrivateJsonFile };
    const old = createAccountCatalogue({ directory: resolveWorkspaceBridgeConfigDirectory(),
      scope: accountScope(identity), io });
    const context = { origin: identity.origin, companyId: identity.companyId, localIdentity: { memberId: identity.memberId, connectionId: identity.connectionId } };
    const scope = visualStorageScope({ ...identity, accountId: id });
  `;
  await fs.writeFile(oldCli, modules + `
    await old.change({ operation: 'create', id, name: 'Existing account', expectedRevision: 0 });
    const store = new ProtectedVisualStore({ directory: resolveWorkspaceBridgeConfigDirectory(), scope, AsyncEntry: Entry });
    try {
      await configureVisualAuthentication({ store, definition: recipe, setupTimeoutMs: 30_000,
        openBrowserFn: async raw => {
          const url = new URL(raw);
          await fetch(url);
          const response = await fetch(url.origin + '/credential', { method: 'POST',
            headers: { origin: url.origin, 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ nonce: url.searchParams.get('nonce'), decision: 'save',
              login: 'SYNTHETIC_USER', password: 'SYNTHETIC_PASSWORD' }) });
          assert.equal(response.status, 200);
        } });
      await store.write({ schemaVersion: 1, fixture: true });
    } finally { store.close(); }
  `);
  await fs.writeFile(newCli, modules + `
    const input = { origin: identity.origin, artifact: skill, runtimeDirectory: process.cwd(), executionContext: context,
      discover: async () => [] };
    await prepareSkillAccount({ ...input, runtimeArguments: ['account','list'], output: value => {
      assert.equal(value.accountSelection.accountId, id);
      assert.equal(value.accounts[0].bound, true);
    } });
    const { account } = await prepareSkillAccount({ ...input, runtimeArguments: ['status'] });
    const env = buildAgentSkillRuntimeEnvironment({ ...input, executionContext: { ...context, account } });
    assert.equal(env.TRELIO_WORKSPACE_CLIENT_PROFILE, undefined, 'Codex retains its own OAuth profile');
    assert.equal(JSON.parse(env.TRELIO_SKILL_ACCOUNT_JSON).storageProfile, 'multitool');
    // Match a signed adapter that forwards its existing exact account and
    // lease variables across a subprocess boundary (for example webmail).
    const browserEnv = Object.fromEntries(Object.entries(env).filter(([key]) =>
      key === 'TRELIO_SKILL_ACCOUNT_JSON' || key === 'TRELIO_SKILL_ID' ||
      key === 'TRELIO_SKILL_COMPANY_ID' || key === 'TRELIO_SKILL_MEMBER_ID' ||
      key.startsWith('TRELIO_BROWSER_SESSION_')));
    assert.equal((await runVisualSession({ origins: [browserOrigin], operation: 'status', env: browserEnv })).state, 'saved_unverified');
    const sharedLive = visualSessionBinding(browserEnv);
    const location = resolveSkillVisualStorageDirectory(sharedLive.storageProfile);
    const store = new ProtectedVisualStore({ directory: location, scope, AsyncEntry: Entry });
    try {
      assert.equal(await hasVisualAuthenticationCredentials(store, recipe), true);
      const documentId = ${JSON.stringify(crypto.randomUUID())};
      let fills = 0;
      const result = await authenticateVisualBrowser({ store, definition: recipe, active() {}, wait: async () => {},
        send: async (operation, args) => {
          if (operation === 'authentication-probe') return fills
            ? { state: 'success' } : { state: 'challenge', stepId: 'login', documentId };
          assert.equal(operation, 'authentication-fill');
          assert.equal(args.values.password, 'SYNTHETIC_PASSWORD');
          assert.equal(args.documentId, documentId);
          fills++;
          return { state: 'submitted' };
        },
      });
      assert.equal(result.state, 'saved_unverified');
      assert.equal(fills, 1);
      const legacyLive = visualSessionBinding({ ...browserEnv, TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({
        ...JSON.parse(browserEnv.TRELIO_SKILL_ACCOUNT_JSON), storageProfile: 'base',
      }) });
      assert.equal(sharedLive.scope, legacyLive.scope, 'the saved auth identity stays the same');
      assert.notEqual(sharedLive.bindingHash, legacyLive.bindingHash, 'cross-client fallback cannot reuse a live browser');
    } finally { store.close(); }
    const codexOnly = new ProtectedVisualStore({ directory: resolveWorkspaceBridgeConfigDirectory(), scope, AsyncEntry: Entry });
    await assert.rejects(fs.lstat(codexOnly.credentialsFile), { code: 'ENOENT' });
  `);
  const run = (file, profile) => promisify(execFile)(process.execPath, [file], {
    cwd: directory, timeout: 60_000,
    env: { ...process.env, HOME: directory, USERPROFILE: directory, LOCALAPPDATA: directory,
      TRELIO_WORKSPACE_CLIENT_PROFILE: profile },
  });
  await run(oldCli, 'multitool');
  await run(newCli);
});

test('desktop catalogues merge once by UUID and keep scope, conflicts and vault locations', async t => {
  const { directory } = await fixture(t);
  const scope = accountScope(identity);
  const base = path.join(directory, 'legacy-base'), multitool = path.join(directory, 'legacy-multitool');
  const clientCatalogues = [{ profile: 'base', directory: base }, { profile: 'multitool', directory: multitool }];
  const other = accountScope({ ...identity, companyId: crypto.randomUUID() });
  const third = accountScope({ ...identity, memberId: crypto.randomUUID() });
  const old = (directory, scope) => createAccountCatalogue({ directory, scope, io });
  const sharedDirectory = path.join(directory, 'device');
  const device = (scope, sharedIo = io) => createAccountCatalogue({ directory: sharedDirectory, scope,
    io: sharedIo, clientCatalogues });
  const codexId = crypto.randomUUID(), multitoolId = crypto.randomUUID();
  await old(base, other).change({ operation: 'create', id: codexId, name: 'Same label', expectedRevision: 0 });
  await old(multitool, scope).change({ operation: 'create', id: multitoolId, name: 'Same label', expectedRevision: 0 });
  // Each legacy client selected a different account in "other". Preserve both
  // bindings, but do not switch either client's provider account silently.
  await old(multitool, other).change({ operation: 'bind', id: multitoolId, expectedRevision: 1 });
  const readOnly = device(scope, { ...io, ensureDirectory: () => assert.fail('startup must not create directories'),
    write: () => assert.fail('startup must not publish the migration') });
  assert.deepEqual(await readOnly.observe(), { state: 'account_saved', accountCount: 1, selection: 'default' });
  await fs.access(sharedDirectory).then(() => assert.fail('unexpected shared catalogue'), error => assert.equal(error.code, 'ENOENT'));

  await Promise.all([device(scope).importOnce(async () => []), device(other).importOnce(async () => [])]);
  const list = await device(scope).list({ includeSelection: true });
  assert.equal(list.revision > 2, true);
  assert.deepEqual(list.accounts.map(({ id, bound }) => [id, bound]), [[codexId, false], [multitoolId, true]]);
  assert.equal(list.accountSelection.accountId, multitoolId);
  assert.equal((await device(scope).select()).storageProfile, 'multitool');
  assert.equal((await device(other).select(codexId)).storageProfile, 'base');
  assert.equal(Object.hasOwn(list.accounts[1], 'storageProfile'), false);
  await assert.rejects(device(other).select(), { code: 'ACCOUNT_SELECTION_REQUIRED' });
  await assert.rejects(device(third).select(multitoolId), { code: 'ACCOUNT_NOT_BOUND' });
  await assert.rejects(device(scope).change({ operation: 'unbind', id: multitoolId, expectedRevision: 1 }),
    { code: 'ACCOUNT_CATALOGUE_CONFLICT' });
  await device(scope).change({ operation: 'unbind', id: multitoolId, expectedRevision: list.revision });
  await device(scope).importOnce(() => assert.fail('a migrated scope cannot be imported again'));
  await assert.rejects(device(scope).select(multitoolId), { code: 'ACCOUNT_NOT_BOUND' });
  assert.equal((await old(multitool, scope).select()).id, multitoolId, 'legacy catalogue retained for older hosts');
});

test('ordinary managed account mutations check the current binding inside the same CAS transaction',async t=>{
  const {directory,make}=await fixture(t),catalogue=make(),accountId=crypto.randomUUID();
  await catalogue.change({operation:'create',id:accountId,name:'Own account',expectedRevision:0});
  const foreignId=crypto.randomUUID(),other=make({companyId:crypto.randomUUID()});
  await other.change({operation:'create',id:foreignId,name:'Other scope',expectedRevision:1});
  const managed=createAccountCatalogue({directory,scope:accountScope(identity),io,boundMutationsOnly:true});
  await assert.rejects(managed.change({operation:'update',id:foreignId,name:'Wrong scope',expectedRevision:2}),error=>error.code==='ACCOUNT_NOT_BOUND');
  await assert.rejects(managed.change({operation:'bind',id:foreignId,expectedRevision:2}),error=>error.code==='ACCOUNT_NOT_BOUND');
  await managed.change({operation:'update',id:accountId,name:'Renamed',expectedRevision:2});
  await managed.change({operation:'default',id:accountId,expectedRevision:3});
  let cleanups=0;
  await assert.rejects(managed.remove({id:foreignId,expectedRevision:3,confirmed:true,cleanup:async()=>{cleanups++;}}),error=>error.code==='ACCOUNT_NOT_BOUND');
  await assert.rejects(managed.remove({id:accountId,expectedRevision:3,confirmed:true,allCompanies:true,cleanup:async()=>{cleanups++;}}),error=>error.code==='ACCOUNT_USED_BY_OTHER_COMPANIES');
  await managed.remove({id:accountId,expectedRevision:3,confirmed:true,cleanup:async()=>{cleanups++;}});
  assert.equal(cleanups,1);assert.equal((await other.select(foreignId)).name,'Other scope');
});

test('native empty-account intent is atomic with creation and survives a lost write response without duplication',async t=>{
  const {directory,make}=await fixture(t),accountId=crypto.randomUUID(),requestId=crypto.randomUUID();
  let writes=0,published=null;
  const catalogue=createAccountCatalogue({directory,scope:accountScope(identity),io:{...io,write:async(file,value)=>{
    await io.write(file,value);
    if(value.schemaVersion===1&&Array.isArray(value.accounts)){
      writes++;published=structuredClone(value);throw new Error('synthetic response lost after atomic publication');
    }
  }}});
  const intent={operation:'create',id:accountId,name:'Empty account',expectedRevision:0,creationRequestId:requestId};
  await assert.rejects(catalogue.change(intent),/synthetic response lost/);
  const recovered=make();
  assert.deepEqual(await recovered.change(intent),{id:accountId,replayed:true});
  assert.equal(writes,1);assert.equal((await recovered.list()).revision,1);
  assert.equal((await recovered.list()).accounts.length,1);
  assert.equal((await recovered.select(accountId)).providerRef,null);
  assert.equal((await recovered.select(accountId)).creation,undefined,'receipt is not provider environment');
  assert.ok(!JSON.stringify(await recovered.list()).includes(requestId),'receipt is not an ordinary account-list field');
  assert.equal(published.creations[accountId].requestId,requestId);
  // The legacy selection contract spread the complete account record. Keeping
  // provenance at catalogue root protects that still-running older projection.
  assert.deepEqual(Object.keys({...published.accounts[0]}).sort(),['comment','id','name','providerRef']);
});

test('native create replay cannot adopt old accounts, alter metadata, cross bindings or reuse one intent for another id',async t=>{
  const {make}=await fixture(t),catalogue=make(),accountId=crypto.randomUUID(),requestId=crypto.randomUUID();
  const intent={operation:'create',id:accountId,name:'Original',expectedRevision:0,creationRequestId:requestId};
  assert.deepEqual(await catalogue.change(intent),{id:accountId,replayed:false});
  await catalogue.change({operation:'update',id:accountId,name:'Owner renamed',expectedRevision:1});
  assert.deepEqual(await catalogue.change(intent),{id:accountId,replayed:true});
  assert.equal((await catalogue.list()).revision,2);assert.equal((await catalogue.select()).name,'Owner renamed');
  await assert.rejects(catalogue.change({...intent,name:'Changed intent'}),error=>error.code==='ACCOUNT_ID_CONFLICT');
  await assert.rejects(catalogue.change({...intent,id:crypto.randomUUID()}),error=>error.code==='ACCOUNT_ID_CONFLICT');
  const other=make({companyId:crypto.randomUUID()});
  await assert.rejects(other.change(intent),error=>error.code==='ACCOUNT_ID_CONFLICT');
  const ordinaryId=crypto.randomUUID();
  await catalogue.change({operation:'create',id:ordinaryId,name:'Existing human-style account',expectedRevision:2});
  await assert.rejects(catalogue.change({...intent,id:ordinaryId,creationRequestId:crypto.randomUUID(),expectedRevision:3}),error=>error.code==='ACCOUNT_ID_CONFLICT');
  await catalogue.change({operation:'unbind',id:accountId,expectedRevision:3});
  await assert.rejects(catalogue.change(intent),error=>error.code==='ACCOUNT_NOT_BOUND');
  assert.equal((await catalogue.list()).revision,4,'refusals never rename, rebind or reset the catalogue');
});

test('concurrent identical native empty-account intents have one atomic creation and one read-back',async t=>{
  const {make}=await fixture(t),first=make(),second=make();
  const intent={operation:'create',id:crypto.randomUUID(),name:'One',expectedRevision:0,creationRequestId:crypto.randomUUID()};
  const results=await Promise.all([first.change(intent),second.change(intent)]);
  assert.deepEqual(results.map(row=>row.replayed).sort(),[false,true]);
  assert.equal((await first.list()).accounts.length,1);assert.equal((await first.list()).revision,1);
});

test('import is durable, does not move provider state or disclose its locator, and unbind survives retries', async t => {
  const { make } = await fixture(t), catalogue = make();
  let probes = 0;
  const discover = async () => { probes++; return [{ sourceKey: 'slot', scope: 'company', name: 'Работа',
    comment: 'Клиенты\r\nи поставщики', providerRef: 'opaque-existing-credential-locator' }]; };
  await catalogue.importOnce(discover);
  await catalogue.importOnce(discover);
  assert.equal(probes, 1);
  const list = await catalogue.list(), selected = await catalogue.select();
  assert.equal(selected.providerRef, 'opaque-existing-credential-locator');
  assert.equal(list.accounts[0].comment, 'Клиенты\nи поставщики');
  assert.equal(JSON.stringify(list).includes('opaque-existing'), false);
  await catalogue.change({ operation: 'unbind', id: selected.id, expectedRevision: list.revision });
  await catalogue.importOnce(discover);
  await assert.rejects(catalogue.select(), { code: 'ACCOUNT_SETUP_REQUIRED' });
  assert.equal(probes, 1);
});

test('shared personal catalogue requires an explicit company binding; defaults remain company-local', async t => {
  const { make } = await fixture(t), first = make(), second = make({ companyId: crypto.randomUUID(), memberId: crypto.randomUUID() });
  const id = crypto.randomUUID();
  await first.change({ operation: 'create', id, name: 'Личный', comment: 'По личным вопросам', expectedRevision: 0 });
  const list = await second.list();
  assert.equal(list.accounts[0].bound, false);
  await assert.rejects(second.select(id), { code: 'ACCOUNT_NOT_BOUND' });
  await second.change({ operation: 'bind', id, expectedRevision: list.revision });
  assert.equal((await second.select()).id, id);
  const next = crypto.randomUUID();
  await second.change({ operation: 'create', id: next, name: 'Другой', expectedRevision: (await second.list()).revision });
  await assert.rejects(second.select(), { code: 'ACCOUNT_SELECTION_REQUIRED' });
  assert.equal((await first.select()).id, id);
  await second.change({ operation: 'default', id: next, expectedRevision: (await second.list()).revision });
  assert.equal((await second.select()).id, next);
  assert.equal((await first.select()).id, id);
});

test('personal scope follows the admitted owner into future companies and can be replaced atomically', async t => {
  const { directory, make } = await fixture(t);
  const userId = crypto.randomUUID(), id = crypto.randomUUID(), secondId = crypto.randomUUID();
  const first = { companyId: company, memberId: member, name: 'Восток', slug: 'east' };
  const second = { companyId: crypto.randomUUID(), memberId: crypto.randomUUID(), name: 'Запад', slug: 'west' };
  const companies = [first, second];
  const original = make({ userId }), sibling = make({ userId, ...second });
  await original.change({ operation: 'create', id, name: 'Личный', expectedRevision: 0 });
  await sibling.change({ operation: 'create', id: secondId, name: 'Рабочий', expectedRevision: 1 });
  const invoke = async (args, overrides) => {
    let receipt;
    await prepareSkillAccount({ origin: identity.origin, artifact: { skillId: identity.skillId },
      catalogueDirectory: directory, personalAccount: { userId, companies },
      executionContext: { companyId: company, localIdentity: { memberId: member, connectionId: connection } },
      runtimeArguments: ['account', 'scope', '--id', id, ...args],
      discover: () => assert.fail('editing scope must not start the provider'),
      output: value => { receipt = value; }, ...overrides });
    return receipt;
  };
  assert.deepEqual(await invoke([]), { ok: true, id, revision: 2, mode: 'selected', companyIds: [company] });
  await assert.rejects(invoke([], { personalAccount: undefined }), { code: 'ACCOUNT_SCOPE_UNAVAILABLE' });
  const all = await invoke(['--mode', 'all', '--expected-revision', '2']);
  assert.deepEqual(all, { ok: true, id, revision: 3, mode: 'all' });
  assert.equal((await make().observe()).state, 'account_saved', 'hints use only the exact membership observation');
  await assert.rejects(make().select(id), { code: 'ACCOUNT_NOT_BOUND' });
  await assert.rejects(make().change({ operation: 'bind', id, expectedRevision: 3 }), { code: 'ACCOUNT_SCOPE_UNAVAILABLE' });
  assert.equal((await sibling.select()).id, secondId, 'company default remains local');
  assert.equal((await sibling.select(id)).id, id);
  assert.equal((await sibling.list()).accounts[0].scope, 'all');
  const future = { companyId: crypto.randomUUID(), memberId: crypto.randomUUID() };
  const next = make({ userId, ...future });
  assert.equal((await next.observe()).state, 'account_saved');
  assert.equal((await next.select()).id, id);
  assert.equal((await make(future).observe()).state, 'not_checked');
  assert.equal((await original.list()).revision, 3, 'no fan-out or write on lookup');
  await assert.rejects(make({ userId: crypto.randomUUID(), ...future }).select(id), { code: 'ACCOUNT_NOT_BOUND' });
  await assert.rejects(make(future).select(id), { code: 'ACCOUNT_NOT_BOUND' });
  await assert.rejects(original.change({ operation: 'unbind', id, expectedRevision: 3 }), { code: 'ACCOUNT_SCOPE_ALL' });
  await assert.rejects(original.remove({ id, confirmed: true, expectedRevision: 3, cleanup: assert.fail }),
    { code: 'ACCOUNT_USED_BY_OTHER_COMPANIES' });
  const set = (...ids) => invoke(['--mode', 'selected', '--companies', ids.join(','), '--expected-revision', '3']);
  await assert.rejects(set(company, future.companyId), { code: 'ACCOUNT_SCOPE_INVALID' });
  assert.deepEqual((await set(company, second.companyId)).companyIds, [company, second.companyId]);
  await assert.rejects(set(company), { code: 'ACCOUNT_CATALOGUE_CONFLICT' });
  await assert.rejects(next.select(id), { code: 'ACCOUNT_NOT_BOUND' });
  await next.importOnce(async () => [{ scope: 'device', sourceKey: id, name: 'Личный', providerRef: 'ref' }]);
  await assert.rejects(next.select(id), { code: 'ACCOUNT_NOT_BOUND' });
  const changed = await invoke(['--edit'], { openScopeForm: async ({ snapshot, save }) => {
    assert.equal(snapshot.revision, 5);
    await save({ mode: 'selected', companyIds: [second.companyId], expectedRevision: snapshot.revision });
    // A second chat acquires the lock before the form closes. The first
    // receipt must retain its own revision, even though a later read differs.
    await sibling.change({ operation: 'update', id, name: 'Новое имя', expectedRevision: 6 });
  } });
  assert.deepEqual(changed.companyIds, [second.companyId]);
  assert.equal(changed.revision, 6);
  await assert.rejects(original.select(id), { code: 'ACCOUNT_NOT_BOUND' });
  assert.equal((await sibling.select(id)).name, 'Новое имя');
  const current = await invoke([]);
  assert.equal(current.revision, 7);
  await original.change({ operation: 'bind', id, expectedRevision: current.revision });
  assert.equal((await original.select()).id, id);
  await sibling.change({ operation: 'unbind', id, expectedRevision: current.revision + 1 });
  assert.deepEqual((await invoke([])).companyIds, [company]);
  const removed = await original.remove({ id, expectedRevision: current.revision + 2, confirmed: true, cleanup: async () => {} });
  assert.equal(removed.bindingsRemoved, 1);
  assert.equal((await sibling.select()).id, secondId);
});

test('protected account scope picker preselects memberships, retries empty input, saves once and supports cancellation', async () => {
  const companies = [{ companyId: company, name: 'Компания <A>', slug: 'east' },
    { companyId: crypto.randomUUID(), name: 'Б', slug: 'west' }];
  const snapshot = { name: 'Почта', mode: 'selected', companyIds: [company], revision: 9 };
  const saved = [];
  const edit = (mode, decision) => editPersonalAccountScope({ origin: identity.origin, companies,
    snapshot: { ...snapshot, mode }, save: async choice => saved.push(choice) }, {
    browserPlatform: 'linux', setupTimeoutMs: 30_000,
    openBrowserFn: async url => {
      const { origin, searchParams } = new URL(url);
      const html = await (await fetch(url)).text();
      assert.match(html, /Компании аккаунта/u);
      assert.match(html, /Компания &lt;A&gt;/u);
      assert.match(html, /name="membership_0"[^>]* checked/u);
      assert.doesNotMatch(html, /name="membership_1"[^>]* checked/u);
      assert.equal(html.includes(company), false);
      const submit = fields => fetch(origin + '/credential', { method: 'POST', headers: { origin },
        body: new URLSearchParams({ nonce: searchParams.get('nonce'), decision, ...fields }) });
      if (decision === 'save') {
        const invalid = await submit({ accountScope: 'selected' });
        assert.equal(invalid.status, 400);
        assert.match(await invalid.text(), /Выберите хотя бы одну компанию/u);
      }
      const response = await submit({ accountScope: 'selected', membership_1: 'on' });
      assert.equal(response.status, 200);
      if (decision === 'save') assert.match(await response.text(), /Настройки аккаунта сохранены/u);
    },
  });
  await edit('selected', 'save');
  await assert.rejects(edit('all', 'cancel'), { code: 'PROTECTED_FORM_CANCELLED' });
  assert.deepEqual(saved, [{ mode: 'selected', companyIds: [companies[1].companyId], expectedRevision: 9 }]);
});

test('device imports reuse the same account; company imports never merge by label', async t => {
  const { make } = await fixture(t), first = make(), second = make({ companyId: crypto.randomUUID() });
  const entries = [{ sourceKey: 'mailbox-one', scope: 'device', name: 'Одинаково', comment: '', providerRef: 'mailbox-one' },
    { sourceKey: 'connection', scope: 'company', name: 'Одинаково', comment: '', providerRef: 'scoped-one' }];
  await first.importOnce(async () => entries);
  await second.importOnce(async () => entries);
  assert.equal((await second.list()).accounts.length, 3);
  assert.equal((await second.list()).accounts.filter(a => a.bound).length, 1);
});

test('a new device account cannot be re-imported or auto-enabled in the next company', async t => {
  const { make } = await fixture(t), first = make(), second = make({ companyId: crypto.randomUUID() });
  const id = crypto.randomUUID();
  await first.change({ operation: 'create', id, name: 'Новая почта', expectedRevision: 0 });
  // New email mailboxes are keyed by the selected UUID in the same TOML that
  // the bounded legacy probe reads. The host recognizes that exact source ID.
  await second.importOnce(async () => [{ sourceKey: id, scope: 'device', name: id, comment: '', providerRef: id }]);
  const list = await second.list();
  assert.equal(list.accounts.length, 1);
  assert.equal(list.accounts[0].id, id);
  assert.equal(list.accounts[0].name, 'Новая почта');
  assert.equal(list.accounts[0].bound, false);
  await assert.rejects(second.select(id), { code: 'ACCOUNT_NOT_BOUND' });
});

test('failed import is retriable; parallel edits cannot silently overwrite each other', async t => {
  const { make } = await fixture(t), first = make(), second = make();
  await assert.rejects(first.importOnce(async () => { throw new Error('synthetic failure'); }));
  assert.equal((await first.list()).revision, 0);
  await first.importOnce(async () => []);
  const revision = (await first.list()).revision;
  const outcomes = await Promise.allSettled([first, second].map(c => c.change({ operation: 'create',
    id: crypto.randomUUID(), name: 'Аккаунт', expectedRevision: revision })));
  assert.equal(outcomes.filter(v => v.status === 'fulfilled').length, 1);
  const refusal = outcomes.find(v => v.status === 'rejected').reason;
  // Keep hosted failures diagnosable without logging a private path, the
  // exception message or provider state: this class carries closed dimensions.
  assert.equal(refusal.code, 'ACCOUNT_CATALOGUE_CONFLICT', refusal instanceof ProcessDiagnosticError
    ? JSON.stringify(refusal.details) : undefined);
  assert.equal((await first.list()).accounts.length, 1);
});

for (const stage of ['checkDirectory', 'read']) {
  test(`a released lock during private ${stage} validation reaches the revision conflict`, async t => {
    const { directory } = await fixture(t), scope = accountScope(identity);
    const file = path.join(directory, 'skill-accounts', `${scope.catalogue}.json`);
    const ownerFile = path.join(directory, 'skill-accounts', `${scope.catalogue}.lock`, 'owner.json');
    const ownerPublished = Promise.withResolvers(), contenderEntered = Promise.withResolvers();
    t.after(() => contenderEntered.resolve());
    const first = createAccountCatalogue({ directory, scope, io: { ...io,
      write: async (target, value) => {
        // Keep the first writer's lock present until the contender reaches the
        // exact protected read being tested; no scheduling/sleep guess is used.
        if (target === file) await contenderEntered.promise;
        await io.write(target, value);
        if (target === ownerFile) ownerPublished.resolve();
      },
    } });
    let firstWrite, injected = false;
    const second = createAccountCatalogue({ directory, scope, io: { ...io,
      [stage]: async (target, ...args) => {
        const contended = stage === 'read' ? target === ownerFile : target.endsWith('.lock');
        if (!contended || injected) return io[stage](target, ...args);
        injected = true;
        contenderEntered.resolve();
        await firstWrite;
        // The native worker uses this public hook code when the path vanished
        // after lstat but before its handle/ACL check. Verify the same condition
        // deterministically on every OS, as well as with the real Windows job.
        throw new ProcessDiagnosticError('TRELIO_WINDOWS_PRIVATE_ACL_FAILED', 'synthetic private path failure',
          { operation: 'windows_acl.owner_read' });
      },
    } });
    firstWrite = first.change({ operation: 'create', id: crypto.randomUUID(), name: 'Первый', expectedRevision: 0 });
    await ownerPublished.promise;
    await assert.rejects(second.change({ operation: 'create', id: crypto.randomUUID(), name: 'Второй', expectedRevision: 0 }),
      { code: 'ACCOUNT_CATALOGUE_CONFLICT' });
    await firstWrite;
    assert.equal((await first.list()).accounts.length, 1);
  });

  test(`private ${stage} failure with an existing lock preserves the original refusal`, async t => {
    const { directory } = await fixture(t), scope = accountScope(identity);
    const lock = path.join(directory, 'skill-accounts', `${scope.catalogue}.lock`);
    const owner = { pid: process.pid, token: crypto.randomUUID() };
    await ensurePrivateDirectory(lock);
    await writePrivateJsonFile(path.join(lock, 'owner.json'), owner);
    const failure = new ProcessDiagnosticError('TRELIO_WINDOWS_PRIVATE_ACL_FAILED', 'synthetic private path failure',
      { operation: 'windows_acl.owner_read' });
    const catalogue = createAccountCatalogue({ directory, scope, io: { ...io,
      [stage]: async () => { throw failure; },
    } });
    await assert.rejects(catalogue.change({ operation: 'create', id: crypto.randomUUID(), name: 'Отказ', expectedRevision: 0 }),
      error => error === failure);
    assert.deepEqual(await readPrivateJsonFile(path.join(lock, 'owner.json')), owner);
    await assert.rejects(fs.lstat(path.join(directory, 'skill-accounts', `${scope.catalogue}.json`)), { code: 'ENOENT' });
  });
}

test('unknown schema is preserved and rejected; comments and selector input are bounded', async t => {
  const { directory, make } = await fixture(t), catalogue = make();
  await catalogue.importOnce(async () => []);
  const file = path.join(directory, 'skill-accounts', `${accountScope(identity).catalogue}.json`);
  await writePrivateJsonFile(file, { schemaVersion: 999 });
  await assert.rejects(catalogue.list(), { code: 'ACCOUNT_CATALOGUE_INVALID' });
  assert.deepEqual(await readPrivateJsonFile(file), { schemaVersion: 999 });
  assert.equal(accountText('🙂'.repeat(2000), 2000).length, 4000);
  assert.throws(() => accountText('🙂'.repeat(2001), 2000));
  assert.throws(() => accountText('bad\0text', 2000));
  const id = crypto.randomUUID();
  assert.deepEqual(splitAccountArguments(['read', '--local-account', id, '--chat', 'Тест']),
    { accountId: id, providerArguments: ['read', '--chat', 'Тест'] });
  assert.throws(() => splitAccountArguments(['--local-account', id, '--local-account', id]));
});

test('inherited account state is stripped and signed opt-in is required', () => {
  const artifact = { skillId: 'example-skill', runtimeVersion: '1.0.0', parsedPackage: { capabilities: [] } };
  const executionContext = { companyId: company, releaseId: connection, localIdentity: { memberId: member },
    account: { id: crypto.randomUUID(), providerRef: null } };
  const options = { artifact, runtimeDirectory: '/test', executionContext,
    inheritedEnvironment: { TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({ storageProfile: 'multitool' }) } };
  assert.equal(buildAgentSkillRuntimeEnvironment(options).TRELIO_SKILL_ACCOUNT_JSON, undefined);
  artifact.parsedPackage.capabilities.push('local-accounts-v1');
  const env = buildAgentSkillRuntimeEnvironment(options);
  assert.deepEqual(JSON.parse(env.TRELIO_SKILL_ACCOUNT_JSON), executionContext.account);
  assert.equal(env.TRELIO_SKILL_COMPANY_ID, company);
  const migratedInput = { ...options,
    executionContext: { ...executionContext, account: { ...executionContext.account, storageProfile: 'kimi-work' } } };
  assert.deepEqual(JSON.parse(buildAgentSkillRuntimeEnvironment(migratedInput).TRELIO_SKILL_ACCOUNT_JSON), executionContext.account);
  artifact.parsedPackage.browserSession = { sessionClass: 'protected-snapshot', leaseMs: 180000 };
  assert.deepEqual(JSON.parse(buildAgentSkillRuntimeEnvironment(migratedInput).TRELIO_SKILL_ACCOUNT_JSON),
    migratedInput.executionContext.account);
});


test('host dispatch lists before setup, binds explicitly and removes only its account selector', async t => {
  const { directory } = await fixture(t), outputs = [];
  const artifact = { skillId: identity.skillId };
  const base = { origin: identity.origin, artifact, runtimeDirectory: directory, catalogueDirectory: directory,
    executionContext: { companyId: company, localIdentity: { memberId: member, connectionId: connection } },
    discover: async () => [], output: value => outputs.push(value) };
  assert.deepEqual(await prepareSkillAccount({ ...base, runtimeArguments: ['account', 'list'] }), { handled: true });
  const initial = outputs.at(-1), id = crypto.randomUUID();
  assert.equal(initial.accounts.length, 0);
  await prepareSkillAccount({ ...base, runtimeArguments: ['account', 'create', '--id', id, '--name', 'Рабочий',
    '--comment', 'Документы и счета', '--expected-revision', String(initial.revision)] });
  const selected = await prepareSkillAccount({ ...base, runtimeArguments: ['doctor', '--local-account', id] });
  assert.equal(selected.account.id, id);
  assert.deepEqual(selected.runtimeArguments, ['doctor']);
  const other = { ...base, executionContext: { companyId: crypto.randomUUID(), localIdentity: { memberId: crypto.randomUUID(), connectionId: null } } };
  await prepareSkillAccount({ ...other, runtimeArguments: ['accounts'] });
  assert.equal(outputs.at(-1).accounts[0].bound, false);
  await assert.rejects(prepareSkillAccount({ ...other, runtimeArguments: ['doctor', '--local-account', id] }), { code: 'ACCOUNT_NOT_BOUND' });
  assert.equal(outputs.at(-1).accountSelection.state, 'binding_available');

  await prepareSkillAccount({ ...base, runtimeArguments: ['account', 'list'] });
  const bound = outputs.at(-1);
  assert.deepEqual(bound.accountSelection, { state: 'bound', accountId: id });
  await prepareSkillAccount({ ...base, runtimeArguments: ['account', 'create', '--name', 'Second bound account',
    '--expected-revision', String(bound.revision)] });
  const secondId = outputs.at(-1).id;
  // Bind does not change the default. Start in the other company and bind
  // both saved accounts to exercise its real multiple-choice state.
  for (const accountId of [id, secondId]) {
    await prepareSkillAccount({ ...other, runtimeArguments: ['account', 'bind', '--id', accountId,
      '--expected-revision', String(outputs.at(-1).revision)] });
  }
  await prepareSkillAccount({ ...other, runtimeArguments: ['account', 'list'] });
  assert.equal(outputs.at(-1).accountSelection.state, 'choose_bound');
  await assert.rejects(prepareSkillAccount({ ...other, runtimeArguments: ['doctor'] }), { code: 'ACCOUNT_SELECTION_REQUIRED' });

  await prepareSkillAccount({ ...other, runtimeArguments: ['account', 'default', '--id', secondId,
    '--expected-revision', String(outputs.at(-1).revision)] });
  await prepareSkillAccount({ ...other, runtimeArguments: ['account', 'list'] });
  assert.deepEqual(outputs.at(-1).accountSelection, { state: 'bound', accountId: secondId });
  assert.equal((await prepareSkillAccount({ ...other, runtimeArguments: ['doctor'] })).account.id, secondId);
});

test('signed guest browser opens with an empty binding and preserves the normal account selector', async t => {
  const { directory, make } = await fixture(t);
  const artifact = { skillId: identity.skillId, runtimeVersion: '1.0.0', parsedPackage: {
    capabilities: ['browser', 'local-session', 'local-accounts-v1'],
    browserSession: { apiVersion: 1, sessionClass: 'protected-snapshot', manualAssist: true, leaseMs: 120_000 },
    files: [{ path: 'trelio-visual-guest-profile.json', bytes: Buffer.from('{"schemaVersion":1}') }],
  } };
  const executionContext = { origin: identity.origin, companyId: company, releaseId: connection,
    localIdentity: { memberId: member, connectionId: connection } };
  const runtimeArguments = ['open', '--target', 'search'];
  const base = { origin: identity.origin, artifact, runtimeDirectory: directory,
    catalogueDirectory: directory, executionContext, runtimeArguments, discover: async () => [] };
  const guestMarker = { TRELIO_SKILL_VISUAL_GUEST_PROFILE: '1' };
  const environment = (result, current = executionContext) => buildAgentSkillRuntimeEnvironment({
    artifact, runtimeDirectory: directory, executionContext: { ...current, ...result }, inheritedEnvironment: guestMarker,
  });
  assert.equal(environment({}).TRELIO_SKILL_VISUAL_GUEST_PROFILE, undefined);
  let list;
  await prepareSkillAccount({ ...base, runtimeArguments: ['account', 'list'], output: value => { list = value; } });
  assert.deepEqual(list.accountSelection, { state: 'guest_available' });
  const guest = await prepareSkillAccount(base);
  assert.deepEqual(guest, { handled: false, account: null, visualGuestProfile: true, runtimeArguments });
  assert.deepEqual((await make().list()).accounts, []);
  const guestEnvironment = environment(guest);
  assert.equal(guestEnvironment.TRELIO_SKILL_ACCOUNT_JSON, undefined);
  const guestBinding = visualSessionBinding(guestEnvironment);
  assert.equal(guestBinding.scope, visualSessionBinding(environment(await prepareSkillAccount(base))).scope);
  assert.throws(() => visualSessionBinding({ ...guestEnvironment, TRELIO_SKILL_VISUAL_GUEST_PROFILE: undefined }),
    /VISUAL_IDENTITY_INVALID/u);
  for (const key of ['TRELIO_SKILL_COMPANY_ID', 'TRELIO_SKILL_MEMBER_ID']) {
    assert.notEqual(guestBinding.scope, visualSessionBinding({ ...guestEnvironment, [key]: crypto.randomUUID() }).scope);
  }
  await assert.rejects(prepareSkillAccount({ ...base, runtimeArguments: [...runtimeArguments, '--local-account', crypto.randomUUID()] }),
    { code: 'ACCOUNT_NOT_BOUND' });
  await assert.rejects(prepareSkillAccount({ ...base, executionContext: { ...executionContext, companyConnection: {} } }),
    { code: 'ACCOUNT_SETUP_REQUIRED' });
  const unmarked = { ...artifact, parsedPackage: { ...artifact.parsedPackage, files: [] } };
  await assert.rejects(prepareSkillAccount({ ...base, artifact: unmarked }), { code: 'ACCOUNT_SETUP_REQUIRED' });

  const id = crypto.randomUUID();
  await make().change({ operation: 'create', id, name: 'Bound account', expectedRevision: (await make().list()).revision });
  const selected = await prepareSkillAccount(base);
  assert.equal(selected.account.id, id);
  const accountEnvironment = environment(selected);
  assert.equal(accountEnvironment.TRELIO_SKILL_VISUAL_GUEST_PROFILE, undefined);
  assert.notEqual(visualSessionBinding(accountEnvironment).scope, guestBinding.scope);
  assert.throws(() => visualSessionBinding({ ...accountEnvironment, ...guestMarker }), /VISUAL_IDENTITY_INVALID/u);

  // An explicit guest read never receives the account selected by default,
  // and it has no dependency on the local account catalogue or legacy import.
  const explicit = { ...base, catalogueDirectory: '',
    runtimeArguments: [...runtimeArguments, '--local-guest'] };
  assert.deepEqual(await prepareSkillAccount(explicit), guest);
  await assert.rejects(prepareSkillAccount({ ...explicit, artifact: unmarked }), { code: 'ACCOUNT_GUEST_UNAVAILABLE' });
  await assert.rejects(prepareSkillAccount({ ...explicit, executionContext: { ...executionContext, companyConnection: {} } }),
    { code: 'ACCOUNT_GUEST_UNAVAILABLE' });
  for (const selectors of [
    ['--local-guest', '--local-guest'], ['--local-guest=true'],
    ['--local-guest', '--local-account', id], ['--local-account', id, '--local-guest'],
  ]) {
    await assert.rejects(prepareSkillAccount({ ...explicit, runtimeArguments: [...runtimeArguments, ...selectors] }),
      { code: 'ACCOUNT_SELECTOR_INVALID' });
  }
});

test('account help is static and never imports, creates a catalogue or reads an existing path', async t => {
  const { directory } = await fixture(t), outputs = [];
  const operations = ['list', 'create', 'update', 'bind', 'unbind', 'default', 'remove', 'scope'];
  const commands = [['account'], ['account', '--help'], ['account', '-h'], ['account', 'help'],
    ...operations.flatMap(operation => [['account', operation, '--help'], ['account', operation, '-h'], ['account', 'help', operation]])];
  const base = { origin: identity.origin, artifact: { skillId: identity.skillId }, runtimeDirectory: directory,
    executionContext: { companyId: company, localIdentity: { memberId: member, connectionId: connection } },
    discover: () => assert.fail('help must not spawn the importer'), output: value => outputs.push(value) };
  // A non-directory root would refuse protected catalogue access. Help must
  // still work without inspecting or repairing that path or its private data.
  const occupied = path.join(directory, 'occupied');
  await fs.writeFile(occupied, 'PRIVATE_CANARY');
  for (const catalogueDirectory of [path.join(directory, 'absent'), occupied]) {
    for (const runtimeArguments of commands) {
      assert.deepEqual(await prepareSkillAccount({ ...base, catalogueDirectory, runtimeArguments }), { handled: true });
      const result = outputs.at(-1);
      assert.equal(result.ok, true);
      const operation = runtimeArguments[1] === 'help' ? runtimeArguments[2]
        : operations.includes(runtimeArguments[1]) ? runtimeArguments[1] : null;
      assert.equal(result.help.usage.length, operation ? 1 : operations.length);
      assert.ok(result.help.usage.every(usage => usage.startsWith(`account ${operation || ''}`)));
      assert.ok(result.help.notes.some(note => note.includes('account list') && note.includes('--expected-revision')));
      assert.equal(JSON.stringify(result).includes('PRIVATE_CANARY'), false);
    }
  }
  assert.deepEqual(await fs.readdir(directory), ['occupied']);
  assert.equal(await fs.readFile(occupied, 'utf8'), 'PRIVATE_CANARY');
});

test('invalid account commands fail before import with precise codes and static syntax recovery', async t => {
  const { directory } = await fixture(t), id = crypto.randomUUID();
  const revision = ['--expected-revision', '0'];
  const invalid = [
    [['account', 'PRIVATE_CANARY'], 'ACCOUNT_OPERATION_INVALID'],
    [['account', 'PRIVATE_CANARY', ...revision], 'ACCOUNT_OPERATION_INVALID'],
    [['account', '--unknown'], 'ACCOUNT_OPERATION_INVALID'],
    [['account', 'help', 'PRIVATE_CANARY'], 'ACCOUNT_OPERATION_INVALID'],
    [['account', 'help', 'list', 'PRIVATE_CANARY'], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['account', 'list', ...revision], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['account', 'list', '--help', 'PRIVATE_CANARY'], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['accounts', 'PRIVATE_CANARY'], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['account', 'create', '--unknown', 'PRIVATE_CANARY'], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['account', 'create', '--name'], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['account', 'create', '--name', 'A', '--name', 'PRIVATE_CANARY', ...revision], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['account', 'create', '--name', 'A'], 'ACCOUNT_REVISION_REQUIRED'],
    ...['-1', '1.5', 'PRIVATE_CANARY', '9007199254740992'].map(value =>
      [['account', 'create', '--name', 'A', '--expected-revision', value], 'ACCOUNT_REVISION_REQUIRED']),
    [['account', 'create', ...revision], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['account', 'create', '--name', ' ', ...revision], 'ACCOUNT_TEXT_INVALID'],
    [['account', 'create', '--name', 'A', '--id', 'PRIVATE_CANARY', ...revision], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['account', 'update', '--id', id, ...revision], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['account', 'update', '--name', 'A', ...revision], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['account', 'scope', '--id', id, '--mode', 'all'], 'ACCOUNT_REVISION_REQUIRED'],
    [['account', 'scope', '--id', id, '--edit', '--mode', 'all', ...revision], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['account', 'scope', '--id', id, '--mode', 'all', '--companies', company, ...revision], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['account', 'scope', '--id', id, '--mode', 'selected', ...revision], 'ACCOUNT_ARGUMENTS_INVALID'],
    [['account', 'scope', '--id', id, '--mode', 'selected', '--companies', 'private', ...revision], 'ACCOUNT_ARGUMENTS_INVALID'],
    ...['bind', 'unbind', 'default'].flatMap(operation => [
      [['account', operation, ...revision], 'ACCOUNT_ARGUMENTS_INVALID'],
      [['account', operation, '--id', id, '--name', 'PRIVATE_CANARY', ...revision], 'ACCOUNT_ARGUMENTS_INVALID'],
    ]),
    [['doctor', '--local-account', id, '--local-account', id], 'ACCOUNT_SELECTOR_INVALID'],
  ];
  for (const [runtimeArguments, code] of invalid) {
    await assert.rejects(prepareSkillAccount({ origin: identity.origin, artifact: { skillId: identity.skillId },
      runtimeDirectory: directory, catalogueDirectory: directory,
      executionContext: { companyId: company, localIdentity: { memberId: member, connectionId: connection } },
      runtimeArguments, discover: () => assert.fail('invalid input must not spawn the importer'),
      output: () => assert.fail('invalid input must not return success'),
    }), error => {
      assert.equal(error.code, code);
      const formatted = formatBridgeCommandError(error);
      assert.equal(formatted.includes('PRIVATE_CANARY'), false);
      if (code !== 'ACCOUNT_SELECTOR_INVALID') {
        const payload = JSON.parse(formatted);
        assert.equal(payload.code, code);
        assert.equal(payload.details.operation, 'account_command');
        assert.ok(payload.details.help.includes('--help'));
        assert.ok(payload.details.usage.length > 0);
      }
      return true;
    });
    assert.deepEqual(await fs.readdir(directory), []);
  }
});

test('valid account commands retain metadata values, catalogue revision guards and company bindings', async t => {
  const { directory, make } = await fixture(t), outputs = [];
  let imports = 0;
  const run = runtimeArguments => prepareSkillAccount({ origin: identity.origin, artifact: { skillId: identity.skillId },
    runtimeDirectory: directory, catalogueDirectory: directory,
    executionContext: { companyId: company, localIdentity: { memberId: member, connectionId: connection } },
    runtimeArguments, discover: async () => { imports++; return []; }, output: value => outputs.push(value) });
  await run(['accounts']);
  const initial = outputs.at(-1), id = crypto.randomUUID();
  await run(['account', 'create', '--id', id, '--name', '--help', '--expected-revision', String(initial.revision)]);
  assert.equal(outputs.at(-1).accounts[0].name, '--help');
  const revision = outputs.at(-1).revision;
  await assert.rejects(run(['account', 'update', '--id', id, '--name', 'Stale', '--expected-revision', String(initial.revision)]),
    { code: 'ACCOUNT_CATALOGUE_CONFLICT' });
  assert.equal((await make().list()).revision, revision);
  await run(['account', 'update', '--id', id, '--comment', '', '--expected-revision', String(revision)]);
  for (const operation of ['unbind', 'bind', 'default']) {
    await run(['account', operation, '--id', id, '--expected-revision', String(outputs.at(-1).revision)]);
    assert.equal(outputs.at(-1).accounts[0].bound, operation !== 'unbind');
  }
  assert.equal(outputs.at(-1).accounts[0].default, true);
  assert.equal(imports, 1);
});

test('a confirmed dead writer is recovered without resetting imported accounts', async t => {
  const { directory, make } = await fixture(t), catalogue = make();
  const id = crypto.randomUUID();
  await catalogue.change({ operation: 'create', id, name: 'Сохранён', expectedRevision: 0 });
  const lock = path.join(directory, 'skill-accounts', `${accountScope(identity).catalogue}.lock`);
  await ensurePrivateDirectory(lock);
  await writePrivateJsonFile(path.join(lock, 'owner.json'), { pid: 2147483647, token: crypto.randomUUID() });
  await catalogue.change({ operation: 'update', id, comment: 'После сбоя', expectedRevision: 1 });
  assert.equal((await catalogue.select()).comment, 'После сбоя');
  await assert.rejects(fs.lstat(lock), { code: 'ENOENT' });
});

test('failed owner publication leaves an empty lock recoverable without resetting the catalogue', async t => {
  const { directory, make } = await fixture(t);
  const catalogue = createAccountCatalogue({ directory, scope: accountScope(identity), io: { ...io,
    ensureDirectory: async target => {
      if (target.endsWith('.lock')) throw new Error('synthetic ACL initialization failure');
      return io.ensureDirectory(target);
    },
  } });
  await assert.rejects(catalogue.importOnce(async () => []), /ACL initialization failure/);
  await make().importOnce(async () => []);
  assert.equal((await make().list()).revision, 1);
});

test('the real migration subprocess supports bounded Unicode metadata without a selected account', async t => {
  const { directory } = await fixture(t), outputs = [];
  const entrypoint = path.join(directory, 'probe.mjs');
  await fs.writeFile(entrypoint, `
    if (process.argv[2] !== '__trelio_accounts_import' || process.env.TRELIO_SKILL_ACCOUNT_JSON) process.exit(2);
    console.log(JSON.stringify({ schemaVersion: 1, accounts: Array.from({ length: 64 }, (_, i) => ({
      sourceKey: String(i), scope: 'device', name: '🙂'.repeat(120), comment: '🙂'.repeat(2000), providerRef: String(i),
    })) }));
  `);
  await prepareSkillAccount({ origin: identity.origin, catalogueDirectory: directory, runtimeDirectory: directory,
    artifact: { skillId: identity.skillId, runtimeVersion: '1.0.0',
      parsedPackage: { capabilities: ['local-session', 'local-accounts-v1'], entrypoint: { path: 'probe.mjs', interpreter: 'node' } } },
    executionContext: { companyId: company, localIdentity: { memberId: member, connectionId: connection } },
    runtimeArguments: ['account', 'list'], output: value => outputs.push(value) });
  assert.equal(outputs[0].accounts.length, 64);
  assert.equal([...outputs[0].accounts[0].comment].length, 2000);
});

for (const [reason, source, extra] of [
  ['process_exit', "process.stderr.write('PRIVATE_CANARY'); process.exit(0xc0000005);",
    { exitCode: process.platform === 'win32' ? 0xc0000005 : 5 }],
  ['invalid_json', "process.stdout.write('PRIVATE_CANARY');", {}],
  ['invalid_envelope', "console.log(JSON.stringify({ schemaVersion: 999, accounts: [], private: 'PRIVATE_CANARY' }));", {}],
  ['output_limit', "process.stdout.write('PRIVATE_CANARY'.repeat(100000));", {}],
  // Outlive the importer's 60-second deadline so it must terminate this child.
  // A finite timer still lets the regression fail if termination goes missing.
  ['process_timeout', "setTimeout(() => {}, 90_000);", {}],
  ...(process.platform === 'win32' ? [] : [['process_signal', "process.kill(process.pid, 'SIGTERM');", { signal: 'SIGTERM' }]]),
]) {
  test(`real account import ${reason} stays private and cannot mark migration complete`, async t => {
    const { directory } = await fixture(t), outputs = [];
    const entrypoint = path.join(directory, 'probe.mjs');
    await fs.writeFile(entrypoint, source);
    const options = { origin: identity.origin, catalogueDirectory: directory, runtimeDirectory: directory,
      artifact: { skillId: identity.skillId, runtimeVersion: '1.0.0', parsedPackage: {
        capabilities: ['local-session', 'local-accounts-v1'], entrypoint: { path: 'probe.mjs', interpreter: 'node' },
      } }, executionContext: { companyId: company, localIdentity: { memberId: member, connectionId: connection } },
      runtimeArguments: ['account', 'list'], output: value => outputs.push(value) };
    await assert.rejects(prepareSkillAccount(options), error => {
      const payload = JSON.parse(formatBridgeCommandError(error));
      assert.equal(payload.code, 'ACCOUNT_IMPORT_FAILED');
      assert.deepEqual(payload.details, { operation: 'account_import', reason, ...extra });
      assert.deepEqual(bridgeAccountEvidence({ code: ACCOUNT_DIAGNOSTIC_BRIDGE_EXIT, stderr: 'Ошибка: ' + JSON.stringify(payload) + '\n' }),
        { kind: 'account', stage: 'account_import', reason: 'ACCOUNT_IMPORT_' + reason.toUpperCase() + (extra.signal ? '_' + extra.signal : '') });
      assert.equal(JSON.stringify(payload).includes('PRIVATE_CANARY'), false);
      assert.equal(JSON.stringify(payload).includes(directory), false);
      return true;
    });
    assert.equal(outputs.length, 0);
    // A later successful probe must still run. Neither failure nor diagnostics
    // may turn an unreadable old profile into a durable successful empty import.
    await fs.writeFile(entrypoint, "console.log(JSON.stringify({ schemaVersion: 1, accounts: [] }));");
    await prepareSkillAccount(options);
    assert.deepEqual(outputs[0].accounts, []);
  });
}

test('account import diagnostics reject open categories and project only closed fields', () => {
  assert.throws(() => new SkillAccountImportError('PRIVATE_CANARY'), TypeError);
  const payload = JSON.parse(formatBridgeCommandError(new SkillAccountImportError('process_start', {
    causeCode: 'PRIVATE_CANARY', signal: 'PRIVATE_CANARY', exitCode: -1, stderr: 'PRIVATE_CANARY',
  })));
  assert.deepEqual(payload.details, { operation: 'account_import', reason: 'process_start' });
});

test('missing import executable preserves a safe startup cause and no catalogue output', async t => {
  const { directory } = await fixture(t);
  await assert.rejects(prepareSkillAccount({ origin: identity.origin,
    catalogueDirectory: directory, runtimeDirectory: directory,
    artifact: { skillId: identity.skillId, runtimeVersion: '1.0.0', parsedPackage: {
      capabilities: ['local-session', 'local-accounts-v1'], entrypoint: { path: 'missing-executable', interpreter: 'executable' },
    } }, executionContext: { companyId: company, localIdentity: { memberId: member, connectionId: connection } },
    runtimeArguments: ['account', 'list'], output: () => assert.fail('failed import cannot return a catalogue'),
  }), error => {
    assert.deepEqual(JSON.parse(formatBridgeCommandError(error)).details,
      { operation: 'account_import', reason: 'process_start', causeCode: 'ENOENT' });
    assert.equal(bridgeAccountEvidence({ code: ACCOUNT_DIAGNOSTIC_BRIDGE_EXIT,
      stderr: 'Ошибка: ' + formatBridgeCommandError(error) + '\n' }).reason, 'ACCOUNT_IMPORT_PROCESS_START_ENOENT');
    return true;
  });
});

// The model-free reader reuses the actual materialized-provider executor. These
// fixtures are real child processes in a temporary package, with no catalogue,
// session, OAuth, network or credential access. A fake spawn cannot verify EOF,
// multibyte pipes, cancellation, code-page handling or native process exits.
async function monitorFixture(t, source, interpreter = 'node') {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-monitor-process-'));
  // On Windows the native abort callback may precede release of the child's
  // cwd handle. Retry only removal of this owned disposable fixture, under a
  // bounded 1.5s backoff. Keep the original execution deadline/assertions and
  // propagate a persistent cleanup failure; no provider invocation is retried.
  t.after(() => fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const entry = interpreter === 'python' ? 'main.py' : 'main.mjs';
  await fs.writeFile(path.join(directory, entry), source);
  const account = { id: crypto.randomUUID(), companyBinding: 'a'.repeat(64), providerRef: null };
  const input = { artifact: { skillId: 'synthetic-monitor', runtimeVersion: '1.0.0',
    parsedPackage: { entrypoint: { path: entry, interpreter }, capabilities: ['local-session','local-accounts-v1'] } },
    runtimeDirectory: directory, runtimeArguments: ['monitor'], captureOutput: true,
    executionContext: { companyId: company, projectId: null, releaseId: crypto.randomUUID(), account,
      localIdentity: { memberId: member, connectionId: connection },
      companyConnection: { id: connection, config: {} } } };
  return { input, run: overrides => runMaterializedAgentSkill({ ...input, ...overrides }) };
}

test('Electron Node mode survives real skill, account-import and visual-bootstrap children', { timeout: 60000 }, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-electron-node-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const entry = path.join(directory, 'provider.mjs'), journal = path.join(directory, 'calls.jsonl');
  // The disposable parent observes Electron through process.versions, just as
  // Desktop Harness does. Real child pipes must carry JSON; an exit-zero empty
  // response cannot satisfy these assertions. No account, browser or network is
  // involved: the provider only records its own synthetic invocation and mode.
  await fs.writeFile(entry, `import fs from 'node:fs/promises';
    const command=process.argv[2],mode=process.env.ELECTRON_RUN_AS_NODE??null;
    const value={command,mode,loader:process.env.NODE_OPTIONS??null};
    await fs.appendFile(${JSON.stringify(journal)},JSON.stringify(value)+'\\n');
    if(mode!=='1') process.exitCode=7;
    else process.stdout.write(JSON.stringify(command==='__trelio_accounts_import'
      ? {schemaVersion:1,accounts:[]} : value)+'\\n');`);
  const workspace = pathToFileURL(path.resolve('host-runtime/scripts/trelio-workspace.mjs')).href;
  const bootstrap = pathToFileURL(path.resolve('host-runtime/scripts/trelio-visual-bootstrap.mjs')).href;
  const browser = pathToFileURL(path.resolve('host-runtime/scripts/trelio-browser-session.mjs')).href;
  const npm = path.join(directory, 'npm-cli.mjs');
  await fs.writeFile(npm, `import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';
    const mode=process.env.ELECTRON_RUN_AS_NODE??null;
    await fs.appendFile(${JSON.stringify(journal)},JSON.stringify({command:'npm-bootstrap',mode,loader:process.env.NODE_OPTIONS??null})+'\\n');
    if(mode!=='1') process.exitCode=7;
    else {
      const [command, ...args] = process.argv.slice(2);
      assert.equal(command, 'ci');
      assert.ok(!args.includes('--prefix'));
      // The Electron child must open the lock selected by its working directory.
      const root = process.cwd();
      assert.equal(await fs.realpath(root), await fs.realpath(${JSON.stringify(path.join(directory, 'browser'))}));
      const lock = JSON.parse(await fs.readFile(path.join(root, 'package-lock.json'), 'utf8'));
      const { version, integrity } = lock.packages['node_modules/playwright-core'];
      assert.equal(version, ${JSON.stringify(PLAYWRIGHT_VERSION)});
      assert.match(integrity, /^sha512-/u);
      const directory=path.join(root,'node_modules','playwright-core');await fs.mkdir(directory,{recursive:true});
      await fs.writeFile(path.join(directory,'package.json'),JSON.stringify({version}));}`);
  const parent = path.join(directory, 'parent.mjs');
  await fs.writeFile(parent, `import fs from 'node:fs/promises';
    import {runMaterializedAgentSkill,prepareSkillAccount} from ${JSON.stringify(workspace)};
    import {runVisualChild} from ${JSON.stringify(bootstrap)};
    import {bootstrapPlaywright} from ${JSON.stringify(browser)};
    if(!process.versions.electron) Object.defineProperty(process.versions,'electron',{value:'44.0.0-fixture'});
    process.env.ELECTRON_RUN_AS_NODE='0';
    process.env.NODE_OPTIONS='--require=PRIVATE_LOADER_CANARY';
    const input={artifact:{skillId:'synthetic-electron',runtimeVersion:'1.0.0',parsedPackage:{
      entrypoint:{path:'provider.mjs',interpreter:'node'},capabilities:[]}},
      runtimeDirectory:${JSON.stringify(directory)},executionContext:{
        companyId:${JSON.stringify(company)},releaseId:${JSON.stringify(crypto.randomUUID())},
        localIdentity:{memberId:${JSON.stringify(member)},connectionId:${JSON.stringify(connection)}}}};
    await runMaterializedAgentSkill({...input,runtimeArguments:['guides']});
    await runMaterializedAgentSkill({...input,runtimeArguments:['protected-guides'],
      artifact:{...input.artifact,parsedPackage:{...input.artifact.parsedPackage,
        browserSession:{apiVersion:1,sessionClass:'protected-snapshot',leaseMs:180000,manualAssist:true}}}});
    const captured=await runMaterializedAgentSkill({...input,runtimeArguments:['monitor'],captureOutput:true});
    await prepareSkillAccount({origin:'https://example.test',...input,
      artifact:{...input.artifact,parsedPackage:{...input.artifact.parsedPackage,capabilities:['local-session','local-accounts-v1']}},
      catalogueDirectory:${JSON.stringify(directory)},runtimeArguments:['account','list'],output:()=>{}});
    await runVisualChild(process.execPath,[${JSON.stringify(entry)},'visual-bootstrap']);
    delete process.env.NODE_OPTIONS;
    bootstrapPlaywright({root:${JSON.stringify(path.join(directory, 'browser'))},
      npmInvocation:{executable:process.execPath,npmCliPath:${JSON.stringify(npm)}}});
    process.stdout.write(JSON.stringify({captured:JSON.parse(captured.stdout),
      calls:(await fs.readFile(${JSON.stringify(journal)},'utf8')).trim().split('\\n').map(JSON.parse)})+'\\n');`);
  const result = await promisify(execFile)(process.execPath, [parent], {
    cwd: directory, encoding: 'utf8', timeout: 45000, maxBuffer: 64 * 1024,
  });
  const lines = result.stdout.trim().split('\n').map(JSON.parse);
  assert.deepEqual(lines[0], { command: 'guides', mode: '1', loader: null });
  assert.deepEqual(lines[1], { command: 'protected-guides', mode: '1', loader: null });
  assert.deepEqual(lines[2].captured, { command: 'monitor', mode: '1', loader: null });
  assert.deepEqual(lines[2].calls, ['guides', 'protected-guides', 'monitor', '__trelio_accounts_import', 'visual-bootstrap', 'npm-bootstrap']
    .map(command => ({ command, mode: '1', loader: null })));
});

test('private monitor uses ordinary bound identity, literal argv and EOF without inheriting a Codex chat', async t => {
  const previous = process.env.CODEX_THREAD_ID;
  process.env.CODEX_THREAD_ID = 'synthetic-stale-thread';
  t.after(() => { if (previous === undefined) delete process.env.CODEX_THREAD_ID; else process.env.CODEX_THREAD_ID = previous; });
  const f = await monitorFixture(t, `let input='';
    for await (const chunk of process.stdin) input+=chunk;
    const value={input,args:process.argv.slice(2),company:process.env.TRELIO_SKILL_COMPANY_ID,
      member:process.env.TRELIO_SKILL_MEMBER_ID,account:JSON.parse(process.env.TRELIO_SKILL_ACCOUNT_JSON),
      chat:process.env.CODEX_THREAD_ID??null};
    process.stderr.write('PRIVATE_DIAGNOSTIC');process.stdout.write(JSON.stringify(value));`);
  const literal = '$(echo SHOULD_NOT_EXECUTE) & literal';
  const value = JSON.parse((await f.run({ runtimeArguments: ['monitor','--cursor',literal] })).stdout);
  assert.equal(value.input, '');
  assert.deepEqual(value.args, ['monitor','--cursor',literal]);
  assert.equal(value.company, company); assert.equal(value.member, member);
  assert.deepEqual(value.account, f.input.executionContext.account);
  assert.equal(value.chat, null);
  assert.doesNotMatch(JSON.stringify(value), /PRIVATE_DIAGNOSTIC/u);
});

test('private monitor preserves split UTF-8 and actual isolated Python execution', async t => {
  const f = await monitorFixture(t, `const bytes=Buffer.from('Ирина ✓');
    for (let i=0;i<bytes.length;i++) {process.stdout.write(bytes.subarray(i,i+1));await new Promise(r=>setTimeout(r,1));}`);
  assert.deepEqual(await f.run(), { stdout: 'Ирина ✓' });
  const python = await monitorFixture(t, 'import json, sys\nprint(json.dumps({"args":sys.argv[1:],"input":sys.stdin.read(),"isolated":sys.flags.isolated}))\n', 'python');
  const value = JSON.parse((await python.run()).stdout);
  assert.deepEqual(value, { args: ['monitor'], input: '', isolated: 1 });
  const encoding = await monitorFixture(t, 'import json, sys\nprint(json.dumps({"encoding":sys.stdout.encoding,"utf8":sys.flags.utf8_mode,"isolated":sys.flags.isolated}))\n', 'python');
  assert.deepEqual(JSON.parse((await encoding.run()).stdout), { encoding: 'utf-8', utf8: 1, isolated: 1 });
});

test('private monitor rejects invalid UTF-8 and bounded stdout or stderr without copying private bytes', async t => {
  for (const [source, code] of [
    ["process.stdout.write(Buffer.from([255]));", 'TRELIO_SKILL_RUNTIME_OUTPUT_INVALID'],
    ["process.stdout.write('PRIVATE'.repeat(200000));", 'TRELIO_SKILL_RUNTIME_OUTPUT_LIMIT'],
    ["process.stderr.write('PRIVATE'.repeat(200000));", 'TRELIO_SKILL_RUNTIME_OUTPUT_LIMIT'],
  ]) {
    const f = await monitorFixture(t, source);
    await assert.rejects(f.run(), error => {
      assert.equal(error.code, code);
      assert.doesNotMatch(JSON.stringify(error), /PRIVATE|stdout|stderr|main\.mjs|trelio-monitor-process/u);
      return true;
    });
  }
});

test('private monitor preserves numeric provider exit and never retries a failed subprocess', async t => {
  const f = await monitorFixture(t, `import fs from 'node:fs';
    fs.appendFileSync('attempts','1');process.stdout.write('PRIVATE_STDOUT');
    process.stderr.write('PRIVATE_STDERR');process.exit(3);`);
  await assert.rejects(f.run(), error => {
    assert.equal(error.code, 'TRELIO_SKILL_RUNTIME_EXIT_3');assert.equal(error.details.exitCode, 3);
    assert.doesNotMatch(JSON.stringify(error), /PRIVATE_|attempts|main\.mjs/u);return true;
  });
  assert.equal(await fs.readFile(path.join(f.input.runtimeDirectory, 'attempts'), 'utf8'), '1');
});

test('trusted monitor result capture preserves a complete provider refusal without diagnosing or replaying it', async t => {
  for (const interpreter of ['node','python']) {
    const source = interpreter === 'node'
      ? `import fs from 'node:fs';fs.appendFileSync('attempts','1');
        process.stderr.write('PRIVATE_STDERR');process.stdout.write(JSON.stringify({code:'SYNTHETIC_GAP',message:'Чтение прервано'}));process.exitCode=1;`
      : `import sys\nwith open('attempts','a') as f: f.write('1')\nsys.stderr.write('PRIVATE_STDERR')\nprint('{"code":"SYNTHETIC_GAP","message":"Чтение прервано"}')\nsys.exit(1)\n`;
    const f = await monitorFixture(t, source, interpreter);
    const result = await f.run({ captureExitCode: true });
    assert.equal(result.exitCode, 1);
    assert.deepEqual(JSON.parse(result.stdout), { code: 'SYNTHETIC_GAP', message: 'Чтение прервано' });
    assert.deepEqual(Object.keys(result).sort(), ['exitCode','stdout']);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_STDERR|command|cause|stack/u);
    assert.equal(await fs.readFile(path.join(f.input.runtimeDirectory,'attempts'),'utf8'), '1');
  }
  const f = await monitorFixture(t, "process.stdout.write('{}');");
  assert.deepEqual(await f.run({ captureExitCode: true }), { exitCode: 0, stdout: '{}' });
});

test('trusted monitor result cannot convert partial, overflowing or invalid output into a provider response', async t => {
  for (const [source,code] of [
    ["process.stdout.write(Buffer.from([255]));process.exitCode=1;",'TRELIO_SKILL_RUNTIME_OUTPUT_INVALID'],
    ["process.stdout.write('PRIVATE'.repeat(200000));process.exitCode=1;",'TRELIO_SKILL_RUNTIME_OUTPUT_LIMIT'],
    ["process.stderr.write('PRIVATE'.repeat(200000));process.exitCode=1;",'TRELIO_SKILL_RUNTIME_OUTPUT_LIMIT'],
    ["process.stdout.write('PRIVATE_PARTIAL');setInterval(()=>{},1000);",'TRELIO_SKILL_RUNTIME_LEASE_EXPIRED'],
  ]) {
    const f = await monitorFixture(t,source);
    // Only the stalled child should expire. The other children need startup
    // and output processing to finish so we can assert their exact failures.
    const timeoutMs = code === 'TRELIO_SKILL_RUNTIME_LEASE_EXPIRED' ? 1_000 : 30_000;
    await assert.rejects(f.run({ captureExitCode: true, timeoutMs }),error=>{
      assert.equal(error.code,code);
      assert.doesNotMatch(JSON.stringify(error),/PRIVATE|stdout|stderr|cause|main\.mjs/u);
      return true;
    });
  }
  const f = await monitorFixture(t,"process.stdout.write('PRIVATE_PARTIAL');setInterval(()=>{},1000);");
  const controller = new AbortController();
  const pending = f.run({ captureExitCode: true, signal: controller.signal });
  setTimeout(()=>controller.abort(),100);
  await assert.rejects(pending,{code:'TRELIO_SKILL_RUNTIME_TERMINATED'});
});

test('private monitor has a bounded deadline and cancellation without replay or inherited terminal prompts', async t => {
  const f = await monitorFixture(t, 'setInterval(()=>{},1000);');
  let started = performance.now();
  await assert.rejects(f.run({ timeoutMs: 1000 }), { code: 'TRELIO_SKILL_RUNTIME_LEASE_EXPIRED' });
  assert.ok(performance.now() - started < 10_000);
  const controller = new AbortController();
  const pending = f.run({ signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  await assert.rejects(pending, error => error.code === 'TRELIO_SKILL_RUNTIME_TERMINATED' && error.details.causeCode === 'ABORT_ERR');
  controller.abort();
  await assert.rejects(f.run({ signal: controller.signal }), { code: 'TRELIO_SKILL_RUNTIME_TERMINATED' });
});

test('private monitor rejects setup, grants, arbitrary commands and invalid budgets before interpreter IO', async t => {
  const f = await monitorFixture(t, "throw Error('Should never run');");
  // Use a missing runtime root to make accidentally early interpreter/file IO
  // observable. Every invalid call must fail at the fixed profile boundary.
  for (const override of [{ runtimeArguments: ['send'] }, { runtimeArguments: ['account','create'] },
    { runtimeArguments: ['read-reference'] }, { runtimeArguments: ['read-reference'], captureMode: 'read-reference' },
    { runtimeArguments: ['monitor',123] }, { grantedEnvironment: { SECRET: 'synthetic' } },
    { grantedStdin: 'synthetic' }, { prepareSetupEnvironment: async () => assert.fail('setup executed') },
    { timeoutMs: 999 }, { timeoutMs: 180001 }, { signal: {} }, { captureOutput: 'true' },
    { captureExitCode: 'true' }, { captureOutput: false, captureExitCode: true }]) {
    await assert.rejects(f.run({ runtimeDirectory: path.join(f.input.runtimeDirectory,'missing'), ...override }),
      { code: 'TRELIO_SKILL_MONITOR_INPUT_INVALID' });
  }
});

test('ordinary materialized execution retains its interactive input and exit contract', async t => {
  const f = await monitorFixture(t, `import fs from 'node:fs';let input='';
    for await(const chunk of process.stdin) input+=chunk;
    fs.writeFileSync('ordinary-result',JSON.stringify({args:process.argv.slice(2),input}));`);
  assert.equal(await f.run({ captureOutput: false, runtimeArguments: ['read'], grantedStdin: 'synthetic-input' }), undefined);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.input.runtimeDirectory,'ordinary-result'),'utf8')),
    { args: ['read'], input: 'synthetic-input' });
});

test('removal checks CAS and cross-company scope before erasure, removes every binding and prevents reimport', async t => {
  const {make}=await fixture(t),first=make(),second=make({companyId:crypto.randomUUID()});
  await first.importOnce(async()=>[{sourceKey:'old',scope:'device',name:'Account',providerRef:'opaque'}]);
  const id=(await first.list()).accounts[0].id;
  await second.change({operation:'bind',id,expectedRevision:(await first.list()).revision});
  let calls=0;
  const cleanup=async account=>{calls++;assert.equal(account.providerRef,'opaque');};
  const intent={id,confirmed:true,expectedRevision:(await first.list()).revision,cleanup};
  await assert.rejects(first.remove({...intent,expectedRevision:0}),{code:'ACCOUNT_CATALOGUE_CONFLICT'});
  await assert.rejects(first.remove(intent),{code:'ACCOUNT_USED_BY_OTHER_COMPANIES'});
  assert.equal(calls,0);
  const removed=await first.remove({...intent,allCompanies:true});
  assert.equal(removed.bindingsRemoved,2);assert.equal(calls,1);
  assert.deepEqual((await first.list()).accounts,[]);assert.deepEqual((await second.list()).accounts,[]);
  const third=make({companyId:crypto.randomUUID()});
  await third.importOnce(async()=>[{sourceKey:'old',scope:'device',name:'Account',providerRef:'opaque'}]);
  assert.deepEqual((await third.list()).accounts,[],'retained import tombstone cannot resurrect the removed slot');
});

test('failed provider cleanup retains account, bindings and catalogue revision',async t=>{
  const {make}=await fixture(t),catalogue=make(),id=crypto.randomUUID();
  await catalogue.change({operation:'create',id,name:'Account',expectedRevision:0});
  const before=await catalogue.list();
  await assert.rejects(catalogue.remove({id,expectedRevision:before.revision,confirmed:true,
    cleanup:async()=>{throw new Error('synthetic cleanup failure');}}),/synthetic cleanup failure/);
  assert.deepEqual(await catalogue.list(),before);assert.equal((await catalogue.select()).id,id);
});

test('account remove runs the signed fixed provider through the real executor before committing metadata',async t=>{
  const {directory}=await fixture(t),outputs=[];
  const provider=path.join(directory,'provider.mjs');
  await fs.writeFile(provider,`const a=JSON.parse(process.env.TRELIO_SKILL_ACCOUNT_JSON);if(process.argv[2]!=='__trelio_account_remove')process.exit(3);process.stdout.write(JSON.stringify({schemaVersion:1,removed:true,accountId:a.id}));`);
  const artifact={skillId:identity.skillId,runtimeVersion:'1.0.0',parsedPackage:{entrypoint:{path:'provider.mjs',interpreter:'node'},
    capabilities:['local-session','local-accounts-v1'],files:[{path:'trelio-account-removal.json',bytes:Buffer.from('{"schemaVersion":1}')} ]}};
  const base={origin:identity.origin,artifact,runtimeDirectory:directory,catalogueDirectory:directory,
    executionContext:{companyId:company,localIdentity:{memberId:member,connectionId:connection}},discover:async()=>[],output:value=>outputs.push(value)};
  await prepareSkillAccount({...base,runtimeArguments:['account','list']});
  await prepareSkillAccount({...base,runtimeArguments:['account','create','--name','Account','--expected-revision',String(outputs.at(-1).revision)]});
  const id=outputs.at(-1).accounts[0].id,revision=outputs.at(-1).revision;
  await prepareSkillAccount({...base,runtimeArguments:['account','remove','--id',id,'--expected-revision',String(revision),'--confirm']});
  assert.equal(outputs.at(-1).removed,true);assert.deepEqual(outputs.at(-1).accounts,[]);
});


test('the standard host browser removes an unbound local account without provider erasure or discovery', async t => {
  const { directory, make } = await fixture(t);
  const catalogue = make(), old = crypto.randomUUID(), current = crypto.randomUUID();
  await catalogue.change({ operation: 'create', id: old, name: 'Old login', expectedRevision: 0 });
  await catalogue.change({ operation: 'create', id: current, name: 'Current login', expectedRevision: 1 });
  await catalogue.change({ operation: 'default', id: current, expectedRevision: 2 });
  await catalogue.change({ operation: 'unbind', id: old, expectedRevision: 3 });
  const parsedPackage = {
    entrypoint: { path: 'adapter-never-started.mjs', interpreter: 'node' },
    capabilities: ['browser', 'local-session', 'local-accounts-v1'],
    browserSession: { sessionClass: 'protected-snapshot', manualAssist: true }, files: [],
  };
  const result = [];
  let eraseCalls = 0;
  const input = { origin: identity.origin, artifact: { skillId: identity.skillId, parsedPackage },
    runtimeDirectory: directory, catalogueDirectory: directory,
    executionContext: { companyId: company, localIdentity: { memberId: member, connectionId: connection } },
    runtimeArguments: ['account', 'remove', '--id', old, '--expected-revision', '4', '--confirm'],
    discover() { assert.fail('Deletion must not run the provider importer'); },
    async eraseVisualAccount({ origin, skillId, account }) {
      assert.equal(origin, identity.origin);
      assert.equal(skillId, identity.skillId);
      assert.equal(account.id, old);
      if (++eraseCalls === 1) throw new Error('test vault failed');
    },
    output: value => result.push(value),
  };
  // Native adapters may use the same browser descriptor for secondary webmail.
  const hybrid = { ...parsedPackage, entrypoint: { path: 'native.py', interpreter: 'python3' } };
  await assert.rejects(prepareSkillAccount({ ...input, artifact: { ...input.artifact, parsedPackage: hybrid } }),
    { code: 'ACCOUNT_REMOVAL_UNSUPPORTED' });
  assert.equal(eraseCalls, 0);
  await assert.rejects(prepareSkillAccount(input), /test vault failed/u);
  const afterFailure = await catalogue.list();
  assert.equal(afterFailure.revision, 4);
  assert.equal(afterFailure.accounts.find(account => account.id === old).bound, false);
  await prepareSkillAccount(input);
  assert.deepEqual(result[0].accounts.map(account => [account.id, account.default]), [[current, true]]);
  assert.equal(result[0].localSessionRemoved, true);
});

test('the signed SDK resource queues actual provider children before native dispatch without retry', async t => {
  const f = await monitorFixture(t, `import fs from 'node:fs/promises';import path from 'node:path';
    const claim=path.join(process.env.TRELIO_SKILL_RUNTIME_ROOT,'active-claim');
    await fs.mkdir(claim); // overlapping native children would fail with EEXIST
    await new Promise(resolve=>setTimeout(resolve,100));
    await fs.rmdir(claim);process.stdout.write('completed');`);
  f.input.artifact.parsedPackage.files = [{ path: 'trelio-execution-resource.json', mode: 0o644,
    bytes: Buffer.from(JSON.stringify({ schemaVersion: 1, scope: 'account' })) }];
  const results = await Promise.all([f.run(), f.run()]);
  assert.deepEqual(results, [{ stdout: 'completed' }, { stdout: 'completed' }]);
});

test('startup account observations are read-only, scope-bound and never authentication evidence', async t => {
  const {directory,make} = await fixture(t), catalogue = make();
  assert.deepEqual(await catalogue.observe(), {state:'not_checked',reason:'catalogue_not_observed'});
  assert.deepEqual(await catalogue.list({existingOnly:true}), {revision:0,accounts:[]});
  assert.deepEqual(await fs.readdir(directory), [], 'discovery creates neither catalogue nor lock');
  await catalogue.importOnce(async () => []);
  assert.deepEqual(await catalogue.observe(), {state:'account_required'});
  const first = crypto.randomUUID();
  await catalogue.change({operation:'create',id:first,name:'Private label',comment:'Private comment',expectedRevision:1});
  assert.deepEqual(await catalogue.observe(), {state:'account_saved',accountCount:1,selection:'default'});
  const foreign = make({companyId:crypto.randomUUID()});
  assert.deepEqual(await foreign.observe(), {state:'not_checked',reason:'scope_not_observed'});
  const before = await fs.readFile(path.join(directory,'skill-accounts',`${accountScope(identity).catalogue}.json`));
  assert.deepEqual(await catalogue.observe(), {state:'account_saved',accountCount:1,selection:'default'});
  assert.deepEqual(await fs.readFile(path.join(directory,'skill-accounts',`${accountScope(identity).catalogue}.json`)), before);
  await catalogue.change({operation:'create',id:crypto.randomUUID(),name:'Second',expectedRevision:2});
  await catalogue.change({operation:'unbind',id:first,expectedRevision:3});
  assert.deepEqual(await catalogue.observe(), {state:'account_saved',accountCount:1,selection:'single'});
  await catalogue.change({operation:'create',id:crypto.randomUUID(),name:'Third',expectedRevision:4});
  assert.deepEqual(await catalogue.observe(), {state:'selection_required',accountCount:2,selection:'required'});
});

test('native and encrypted continuation deliver local status beside unchanged authority, with explicit read failures', async t => {
  const {appendSkillConnectionHints} = await import('../host-runtime/scripts/trelio-skill-accounts.mjs');
  const {handleToolCall} = await import('../host-runtime/scripts/trelio-remote-mcp.mjs');
  const {make} = await fixture(t), catalogue = make();
  await catalogue.change({operation:'create',id:crypto.randomUUID(),name:'Must stay private',expectedRevision:0});
  const hints = {companyId:company,memberId:member,skills:[{id:identity.skillId,slug:identity.skillId,connectionId:connection}]};
  const native = {content:[{type:'text',text:'Native authority'}], structuredContent:{effective:{compiledMarkdown:'Pinned rules',skillConnections:hints}}};
  const original = structuredClone(native);
  let calls = 0;
  const observed = await appendSkillConnectionHints(native, {origin:identity.origin,nativeTool:'get_task',observe:async input => {
    calls++; assert.deepEqual(input, identity); return catalogue.observe();
  }});
  assert.equal(calls,1); assert.deepEqual(native,original);
  assert.equal(observed.structuredContent,native.structuredContent);
  assert.match(observed.content.at(-1).text,/account_saved, selection=default/u);
  assert.match(observed.content.at(-1).text,/Authentication: not_checked/u);
  assert.ok(!JSON.stringify(observed).includes('Must stay private'));
  const routed = await handleToolCall(identity.origin,'continue_trelio_local_action',{
    schemaVersion:1,route:'context',parameters:{operation:'native_read',companySlug:'example',nativeTool:'get_agent_instructions',arguments:{companySlug:'example'}},
  },{localActionOperation:async()=>native,observeSkillAccount:()=>catalogue.observe()});
  assert.match(routed.content.at(-1).text,/account_saved/u);
  assert.deepEqual(routed.structuredContent,native.structuredContent);
  const failed = await appendSkillConnectionHints(native,{origin:identity.origin,nativeTool:'get_task',observe:async()=>{throw Error('private path and credential');}});
  assert.match(failed.content.at(-1).text,/not_checked, reason=catalogue_read_failed/u);
  assert.ok(!JSON.stringify(failed).includes('private path'));
  const refused = {...native,isError:true};
  assert.equal(await appendSkillConnectionHints(refused,{origin:identity.origin,nativeTool:'get_task',observe:()=>assert.fail()}),refused);
  assert.equal(await appendSkillConnectionHints(native,{origin:identity.origin,nativeTool:'call_remote_agent_skill_tool',observe:()=>assert.fail()}),native);
  const untrusted = {content:[],structuredContent:{task:{description:{skillConnections:hints}}}};
  assert.equal(await appendSkillConnectionHints(untrusted,{origin:identity.origin,nativeTool:'get_task',observe:()=>assert.fail()}),untrusted);
});

test('fixed native OAuth transport delivers local observations without modifying SDK authority or repeating calls', async () => {
  const {createHarnessConnection} = await import('../host-runtime/scripts/trelio-remote-mcp.mjs');
  const hints = {companyId:company,memberId:member,skills:[{id:identity.skillId,slug:identity.skillId,connectionId:connection}]};
  const layer = {kind:'skill_hints',key:'native-key',sha256:'native-hash',markdown:'Native rules',skillConnections:hints};
  const native = {content:[{type:'text',text:'Native summary'}],structuredContent:{effectiveInstructions:{layers:[layer]}}};
  let business = 0, observations = 0;
  const client = createHarnessConnection({nativeClient:'codex',
    vault:{read:async()=>({accessToken:'synthetic',expiresAt:Date.now()+60000})},
    httpJson:async()=>({body:{issuer:'https://trelio.ru',scopes_supported:['mcp:read']}}),
    httpRequest:async({payload})=>{
      if(payload.method==='notifications/initialized')return {};
      if(payload.method==='tools/call')business++;
      return {message:{jsonrpc:'2.0',id:payload.id,result:payload.method==='initialize'
        ?{protocolVersion:'2025-03-26'}:native}};
    },
    observeAccounts:async scope=>{observations++;assert.equal(scope.origin,'https://trelio.ru');
      assert.equal(scope.memberId,member);return {state:'account_saved',selection:'single'};},
  });
  const result = await client.call('get_task',{});
  assert.equal(business,1);assert.equal(observations,1);
  assert.deepEqual(result.structuredContent,native.structuredContent);
  assert.match(result.content.at(-1).text,/account_saved, selection=single/u);
  assert.equal(native.content.length,1);
  await client.close();
});

test('hydrated company authority retains account selectors and invalidates only their exact local layer', async () => {
  const {buildLocalScopedEffectiveInstructions} = await import('../host-runtime/scripts/trelio-local-context.mjs');
  const hints = {companyId:company,memberId:member,skills:[{id:identity.skillId,slug:identity.skillId,connectionId:connection}]};
  const mirror = {company:{id:company,slug:'example',name:'Example'},viewer:{memberId:member},
    instructions:{company:{compiledMarkdown:'Hydrated rules',skillConnections:hints}}};
  const cold = buildLocalScopedEffectiveInstructions(mirror,null);
  assert.deepEqual(cold.layers[0].skillConnections,hints);
  const key = cold.layers[0].key;
  assert.deepEqual(buildLocalScopedEffectiveInstructions(mirror,null,[key]).layers,[]);
  const changed = structuredClone(mirror);
  changed.instructions.company.skillConnections.skills[0].connectionId = crypto.randomUUID();
  const fresh = buildLocalScopedEffectiveInstructions(changed,null,[key]);
  assert.notEqual(fresh.layers[0].key,key);
  assert.equal(fresh.layers[0].sha256,cold.layers[0].sha256,'original authority text remains unchanged');
  assert.deepEqual(fresh.reusedLayerKeys,[]);
});
