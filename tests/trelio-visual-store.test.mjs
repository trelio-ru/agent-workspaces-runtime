import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { ProtectedVisualStore, visualStorageScope, awaitVisualVault, writeVisualVaultSecret } from '../host-runtime/scripts/trelio-visual-store.mjs';
import { restoreVisualProfile, snapshotVisualProfile } from '../host-runtime/scripts/trelio-visual-profile.mjs';

test('unknown late set keeps its own bytes until native completion without retry or readiness', async () => {
  const controller = new AbortController();
  const candidate = Buffer.alloc(32, 85);
  let nativeBytes, finishNative, calls = 0;
  const pending = writeVisualVaultSecret({ setSecret(bytes) {
    calls++; nativeBytes = bytes; return new Promise(resolve => { finishNative = resolve; });
  } }, candidate, controller.signal);
  await Promise.resolve(); controller.abort();
  await assert.rejects(pending, { code: 'VISUAL_STORAGE_UNAVAILABLE' });
  candidate.fill(0);
  assert.deepEqual(nativeBytes, Buffer.alloc(32, 85), 'caller cleanup must not corrupt an in-flight OS set');
  finishNative();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(nativeBytes, Buffer.alloc(32));
  assert.equal(calls, 1);
});

test('native vault cancellation rejects without waiting for the OS and zeroes a late secret', async () => {
  const controller = new AbortController();
  let finishNative, calls = 0;
  const operation = new Promise(resolve => { finishNative = resolve; });
  const pending = awaitVisualVault(() => { calls++; return operation; }, controller.signal);
  await Promise.resolve();
  controller.abort();
  await assert.rejects(pending, { code: 'VISUAL_STORAGE_UNAVAILABLE' });
  const secret = Buffer.alloc(32, 77);
  finishNative(secret);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(secret, Buffer.alloc(32));
  assert.equal(calls, 1, 'timed-out native operation is never retried');
});

test('an already-expired vault deadline never starts the operation or reports readiness', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(awaitVisualVault(() => { throw new Error('must not run'); }, controller.signal),
    { code: 'VISUAL_STORAGE_UNAVAILABLE' });
});

test('late native failure after abort is consumed and cannot resume the caller', async () => {
  const controller = new AbortController(); let failNative;
  const pending = awaitVisualVault(() => new Promise((_resolve, reject) => { failNative = reject; }), controller.signal);
  await Promise.resolve(); controller.abort();
  await assert.rejects(pending, { code: 'VISUAL_STORAGE_UNAVAILABLE' });
  failNative(new Error('synthetic private native error'));
  await new Promise(resolve => setImmediate(resolve));
});

test('one shared Keychain read can finish after the ordinary deadline on the original worker', { timeout: 75_000 }, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-keychain-read-')));
  const lifecycle = new AbortController();
  t.after(() => { lifecycle.abort(); return fs.rm(directory, { recursive: true, force: true }); });
  const scope = visualStorageScope({ origin: 'https://example.test', skillId: 'fixture-browser', accountId: randomUUID() });
  let key;
  class LegacyEntry {
    async getSecret() { return key?.slice() ?? null; }
    async setSecret(bytes) { key = Buffer.from(bytes); }
  }
  const credentials = { login: 'SYNTHETIC_USER', password: 'SYNTHETIC_PASSWORD' };
  const writer = new ProtectedVisualStore({ directory, scope, AsyncEntry: LegacyEntry });
  await writer.writeCredentials(credentials);
  writer.close();

  let calls = 0, release, notify;
  const started = new Promise(resolve => { notify = resolve; });
  class WaitingEntry {
    getSecret(signal) {
      calls++;
      // Simulate the OS keeping the same request outstanding until the
      // operator responds. Resolving it after 30s distinguishes the shared read from the ordinary vault deadline.
      return new Promise(resolve => {
        release = () => { assert.equal(signal.aborted, false); resolve(key.slice()); };
        notify();
      });
    }
    setSecret() { assert.fail('an existing key must never be replaced'); }
  }
  const reader = new ProtectedVisualStore({ directory, scope, AsyncEntry: WaitingEntry,
    sharedMacVaultRead: { signal: lifecycle.signal, deadlineAt: Date.now() + 60_000 } });
  t.after(() => reader.close());
  const reading = reader.readCredentials();
  // Keep the rejection observed while advancing past the old deadline.
  void reading.catch(() => {});
  await started;
  assert.equal(reader.waitingForMacKeychain, true);
  await new Promise(resolve => setTimeout(resolve, 30_100));
  release();
  assert.deepEqual(await reading, credentials);
  assert.equal(reader.waitingForMacKeychain, false);
  assert.deepEqual(await reader.readCredentials(), credentials);
  assert.equal(calls, 1, 'warmup, completion and reuse share one native read');
});

test('AEAD snapshot survives a new instance; missing key/corruption never replaces saved data', async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-store-')));
  const keys = new Map();
  class Entry {
    constructor(service, name, options) { this.name = `${service}/${name}`; assert.equal(options.linux.store, 'secret-service'); }
    async getSecret() { return keys.get(this.name) || null; }
    async setSecret(value) { keys.set(this.name, [...value]); }
    async deleteCredential() { return keys.delete(this.name); }
  }
  const scope = visualStorageScope({ origin: 'https://example.test', skillId: 'fixture-browser', accountId: randomUUID() });
  const make = () => new ProtectedVisualStore({ directory, scope, AsyncEntry: Entry });
  const value = { cookies: [{ value: 'SYNTHETIC_SESSION_ONLY' }], origins: [] };
  try {
    const first = make(); assert.equal(await first.read(), null);
    await first.prepare(); assert.equal(keys.size, 1);
    assert.equal(await fs.stat(first.file).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; }), false);
    await first.write(value); first.close();
    const text = await fs.readFile(first.file, 'utf8');
    assert.doesNotMatch(text, /SYNTHETIC_SESSION_ONLY/);
    const second = make(); assert.deepEqual(await second.read(), value); second.close();
    const savedKeys = new Map(keys); keys.clear();
    await assert.rejects(make().read(), { code: 'VISUAL_STORAGE_UNAVAILABLE' });
    await assert.rejects(make().write({ cookies: [] }), { code: 'VISUAL_STORAGE_UNAVAILABLE' });
    assert.equal(await fs.readFile(first.file, 'utf8'), text);
    for (const [name, key] of savedKeys) keys.set(name, key);
    const envelope = JSON.parse(text); envelope.data = Buffer.from('corrupted').toString('base64');
    await fs.writeFile(first.file, JSON.stringify(envelope));
    await assert.rejects(make().read(), { code: 'VISUAL_STORAGE_CORRUPT' });
    // Both restore and CAS see the same over-bound envelope. Neither may
    // silently replace the existing record with a smaller, empty profile.
    await fs.truncate(first.file, 256 * 1024 ** 2);
    const oversized = make();
    await assert.rejects(oversized.read(), { code: 'VISUAL_PROFILE_TOO_LARGE' });
    await assert.rejects(oversized.write(value), { code: 'VISUAL_PROFILE_TOO_LARGE' });
    oversized.close();
    assert.equal((await fs.stat(first.file)).size, 256 * 1024 ** 2);
    await fs.writeFile(first.file, text);
    const third = make(); assert.deepEqual(await third.read(), value); await third.remove();
    assert.equal(keys.size, 0);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

// Each account has its own synthetic key. Reopening an owner creates a new
// store just like a fresh worker, without reusing the previous in-memory CAS.
async function parallelVisualAccount(t) {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-publication-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let key = null;
  class Entry {
    async getSecret() { return key; }
    async setSecret(bytes) { key = [...bytes]; }
  }
  const scope = visualStorageScope({ origin: 'https://example.test', skillId: 'fixture-browser', accountId: randomUUID() });
  return owner => {
    const store = new ProtectedVisualStore({ directory, scope, executionOwner: owner.repeat(64), AsyncEntry: Entry });
    t.after(() => store.close());
    return store;
  };
}

test('profile publication prefers sign-in, retires abandoned launches and never rebases a second sign-in', async t => {
  const open = await parallelVisualAccount(t);
  const a = open('a'), b = open('b'), reader = open('c');
  const launch = { deadlineAt: Date.now() + 60_000 };
  const journal = path.join(a.directory, 'state-control', 'profile-writers.json');
  await a.read(launch);
  await a.prepare();
  await b.read(launch);
  await a.beginLogin();
  // A background cookie rotation can be a guest session. It must not
  // supplant the user's ongoing setup, even on a previously empty account.
  await b.write({ state: 'guest' }, { changed: true });
  assert.equal(await reader.read(), null);
  await a.write({ state: 'signed-in' });
  assert.equal((await reader.read()).state, 'signed-in');
  await assert.rejects(fs.stat(journal), { code: 'ENOENT' });

  // Simultaneous explicit sign-ins are real competing changes. Preserve
  // the first shared commit and surface the conflict to the second caller.
  await a.read({ ...launch, login: true });
  await b.read({ ...launch, login: true });
  await b.write({ state: 'new-login' });
  await assert.rejects(a.write({ state: 'stale-login' }), { code: 'VISUAL_STORAGE_CONFLICT' });
  assert.equal((await reader.read()).state, 'new-login');

  // A failed bootstrap or expired owner must not suppress a later native
  // storage update even when there was no cookie change.
  await a.read({ ...launch, login: true });
  await b.read(launch);
  await a.cancelPublication();
  await b.write({ state: 'native' });
  assert.equal((await reader.read()).state, 'native');
  await a.read({ deadlineAt: Date.now() - 1, login: true });
  await b.read(launch);
  await b.write({ state: 'renewed' });
  assert.equal((await reader.read()).state, 'renewed');
  await assert.rejects(fs.stat(journal), { code: 'ENOENT' });
});

test('explicit login in a second browser takes priority over the first rotating its cookies', async t => {
  const open = await parallelVisualAccount(t);
  const a = open('a'), b = open('b'), reader = open('c');
  const launch = { deadlineAt: Date.now() + 60_000 };
  await a.read({ ...launch, login: true });
  await a.write({ state: 'initial' });
  await a.read(launch);
  await b.read(launch);
  await b.beginLogin();
  await a.write({ state: 'background' }, { transition: 'renewed' });
  assert.equal((await reader.read()).state, 'initial');
  await b.write({ state: 'new-login' }, { transition: 'changed' });
  assert.equal((await reader.read()).state, 'new-login');
});

test('a guest cannot take over while the original browser is saving at the lease deadline', async t => {
  const open = await parallelVisualAccount(t);
  const a = open('a'), b = open('b'), reader = open('c');
  const journal = path.join(a.directory, 'state-control', 'profile-writers.json');
  await a.read({ deadlineAt: Date.now() + 60_000, login: true });
  await a.write({ state: 'initial' });
  // The account lock is released between native shutdown and save. A guest
  // can finish in that interval, after the working browser's lease ended.
  // Reaping the expired launch must not promote the guest. A new unrelated
  // launch after both close is once again free to persist ordinary changes.
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const lease = 30 * 60_000;
  await a.read({ deadlineAt: now + lease });
  now += 20 * 60_000;
  await b.read({ deadlineAt: now + lease });
  now += 10 * 60_000;
  await b.write({ state: 'guest' }, { transition: 'changed' });
  assert.equal((await reader.read()).state, 'initial');
  await a.write({ state: 'working' }, { transition: 'changed' });
  assert.equal((await reader.read()).state, 'working');
  await b.read({ deadlineAt: now + lease });
  await b.write({ state: 'new-launch' });
  assert.equal((await reader.read()).state, 'new-launch');
  await assert.rejects(fs.stat(journal), { code: 'ENOENT' });
});

// A second chat can be redirected to sign-in and receive an entirely new
// cookie jar. It did not sign in. Simulate the host's two ordinary reads,
// including a fresh instance for the same owner after its worker exits.
for (const closeFirst of ['visitor', 'working']) {
  for (const rotated of [false, true]) {
    test(`parallel visual profile keeps the working login (first close: ${closeFirst}, refresh: ${rotated})`, async t => {
      const open = await parallelVisualAccount(t);
      const launch = { deadlineAt: Date.now() + 60_000 };
      const working = open('a'), visitor = open('b');
      await working.read({ ...launch, login: true });
      await working.write({ state: 'initial' });
      assert.equal((await working.read(launch)).state, 'initial');
      assert.equal((await visitor.read(launch)).state, 'initial');
      const expected = rotated ? 'updated' : 'initial';
      const closeWorking = () => working.write({ state: expected }, { changed: rotated });
      const closeVisitor = () => visitor.write({ state: 'anonymous' }, { changed: true });
      if (closeFirst === 'visitor') {
        await closeVisitor();
        assert.equal((await open('c').read()).state, 'initial', 'a third chat must not see an anonymous intermediate state');
        await closeWorking();
      } else {
        await closeWorking();
        await closeVisitor();
      }
      for (const owner of ['a', 'b', 'c']) assert.equal((await open(owner).read()).state, expected);
      const retained = path.join(working.directory, 'sessions', 'b'.repeat(64), 'state.enc');
      assert.doesNotMatch(await fs.readFile(retained, 'utf8'), /anonymous/);
      const privateCopy = open('d');
      privateCopy.file = retained;
      assert.equal((await privateCopy.read()).state, 'anonymous');
      await assert.rejects(fs.stat(path.join(working.directory, 'state-control', 'profile-writers.json')), { code: 'ENOENT' });
    });
  }
}

test('parallel visual sessions share one key, retain conflicting encrypted state and fence stale credentials', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-parallel-store-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let key = null, creations = 0;
  class Entry {
    async getSecret() { return key; }
    async setSecret(value) { creations++; key = [...value]; }
    async deleteCredential() { key = null; }
  }
  const scope = visualStorageScope({ origin: 'https://example.test', skillId: 'fixture-browser', accountId: randomUUID() });
  const make = owner => new ProtectedVisualStore({ directory, scope, executionOwner: owner.repeat(64), AsyncEntry: Entry });
  const first = make('a'), second = make('b');
  t.after(() => { first.close(); second.close(); });
  await Promise.all([first.read(), second.read()]);
  await Promise.all([first.prepare(), second.prepare()]);
  assert.equal(creations, 1, 'concurrent initial setup cannot replace the shared OS key');
  await first.write({ syntheticState: 'new-login' });
  await second.write({ syntheticState: 'older-session' });
  const fresh = make('c'); t.after(() => fresh.close());
  assert.deepEqual(await fresh.read(), { syntheticState: 'new-login' });
  const retained = path.join(second.directory, 'sessions', 'b'.repeat(64), 'state.enc');
  assert.doesNotMatch(await fs.readFile(retained, 'utf8'), /older-session/);
  const candidate = make('d'); candidate.file = retained; t.after(() => candidate.close());
  assert.deepEqual(await candidate.read(), { syntheticState: 'older-session' });
  const resumed = make('b'); t.after(() => resumed.close());
  assert.deepEqual(await resumed.read(), { syntheticState: 'new-login' });
  await resumed.write({ syntheticState: 'logged-out' });
  assert.deepEqual(await fresh.read(), { syntheticState: 'logged-out' });
  assert.deepEqual(await candidate.read(), { syntheticState: 'older-session' });
  await Promise.all([first.readCredentials(), second.readCredentials()]);
  await first.writeCredentials({ syntheticFence: 'pending' });
  await assert.rejects(second.writeCredentials({ syntheticFence: 'complete' }), { code: 'VISUAL_STORAGE_CONFLICT' });
  assert.deepEqual(await fresh.readCredentials(), { syntheticFence: 'pending' });
  const active = path.join(second.directory, 'sessions', 'b'.repeat(64), 'active');
  const refusals = [second.directory, path.dirname(active)].map(dir => path.join(dir, 'close-failure.json'));
  for (const file of refusals) await fs.writeFile(file, '{}', { mode: 0o600 });
  await fs.mkdir(active, { mode: 0o700 });
  await assert.rejects(first.remove({ retire: true }), { code: 'VISUAL_STORAGE_CONFLICT' });
  for (const file of refusals) await fs.access(file);
  assert.ok(key, 'a sibling claim protects its cached encryption key');
  await fs.rmdir(active);
  await fresh.forgetCredentials();
  await assert.rejects(first.writeCredentials({ syntheticFence: 'complete' }), { code: 'VISUAL_STORAGE_CONFLICT' });
  await fresh.remove({ retire: true });
  assert.equal(key, null);
  for (const file of refusals) await assert.rejects(fs.stat(file), { code: 'ENOENT' });
  await assert.rejects(fs.stat(retained), { code: 'ENOENT' });
  await assert.rejects(fs.stat(first.file), { code: 'ENOENT' });
  await assert.rejects(first.write({ syntheticState: 'late worker' }), { code: 'VISUAL_ACCOUNT_REMOVED' });
  await assert.rejects(make('d').prepare(), { code: 'VISUAL_ACCOUNT_REMOVED' });
  assert.equal(creations, 1, 'a stale selection must not recreate the deleted key');
  await fresh.remove({ retire: true });
});

test('the encrypted profile store reopens a snapshot above its former 16 MiB envelope cap', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-large-store-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let key;
  class Entry {
    async getSecret() { return key?.slice() ?? null; }
    async setSecret(bytes) { key = Buffer.from(bytes); }
  }
  const scope = visualStorageScope({ origin: 'https://example.test', skillId: 'fixture-browser', accountId: randomUUID() });
  const make = () => new ProtectedVisualStore({ directory, scope, AsyncEntry: Entry });
  const first = make(), second = make();
  t.after(() => { first.close(); second.close(); });
  const source = path.join(directory, 'source'), restored = path.join(directory, 'restored');
  const profileFile = path.join('Default', 'IndexedDB', 'synthetic.bin');
  await fs.mkdir(path.join(source, 'Default', 'IndexedDB'), { mode: 0o700, recursive: true });
  const bytes = createHash('shake256', { outputLength: 13 * 1024 * 1024 }).update('encrypted profile fixture').digest();
  await fs.writeFile(path.join(source, profileFile), bytes);
  const snapshot = await snapshotVisualProfile(source);
  assert.ok(snapshot.profile.length > 16 * 1024 * 1024);
  await first.write({ ...snapshot, sessionCookies: [] });
  first.close();
  await restoreVisualProfile(await second.read(), restored);
  assert.ok((await fs.readFile(path.join(restored, profileFile))).equals(bytes));
});
