import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { MAX_BROWSER_PROFILE_BYTES } from '../host-runtime/scripts/trelio-browser-session.mjs';
import { snapshotVisualProfile, restoreVisualProfile, prepareVisualProfileStartup } from '../host-runtime/scripts/trelio-visual-profile.mjs';
import { prepareVisualPrivateDirectory } from '../host-runtime/scripts/trelio-visual-bootstrap.mjs';

const archive = files => ({ schemaVersion: 2, profile: gzipSync(JSON.stringify(files)).toString('base64') });
const file = (name, value = 'SYNTHETIC_AUTH') => ({ path: name, data: Buffer.from(value).toString('base64') });

test('managed profile seeds startup and browser isolation without changing other accepted preferences', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-profile-startup-')));
  try {
    await prepareVisualProfileStartup(root);
    const prefs = path.join(root, 'Default', 'Preferences');
    assert.deepEqual(JSON.parse(await fs.readFile(prefs, 'utf8')), { session: { restore_on_startup: 1 },
      signin: { allowed: false, allowed_on_next_startup: false } });
    const existing = '{ "profile": { "name": "SYNTHETIC" }, "session": { "restore_on_startup": 5 } }';
    await fs.writeFile(prefs, existing); await prepareVisualProfileStartup(root);
    assert.deepEqual(JSON.parse(await fs.readFile(prefs, 'utf8')), { ...JSON.parse(existing),
      signin: { allowed: false, allowed_on_next_startup: false } });
    await fs.rm(prefs); await fs.mkdir(prefs);
    await assert.rejects(prepareVisualProfileStartup(root), { code: 'VISUAL_STORAGE_CORRUPT' });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('messenger startup repairs a legacy owned profile without replacing its other preferences', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'persistent-profile-startup-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await prepareVisualProfileStartup(root);
  const preferences = path.join(root, 'Default', 'Preferences');
  const prior = {
    session: { restore_on_startup: 5, urls_to_restore_on_startup: ['https://example.test/'] },
    signin: { allowed: false, allowed_on_next_startup: false },
    profile: { name: 'SYNTHETIC' },
  };
  await fs.writeFile(preferences, JSON.stringify(prior));
  await prepareVisualProfileStartup(root, { sessionRestore: 'all-profiles' });
  assert.deepEqual(JSON.parse(await fs.readFile(preferences)), {
    ...prior, session: { ...prior.session, restore_on_startup: 1 },
  });
});

test('native startup setup leaves Chromium in charge of its tracked restore preference', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'native-session-startup-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const preferences = path.join(root, 'Default', 'Preferences');
  assert.equal(await prepareVisualProfileStartup(root, { sessionRestore: 'native-settings' }), true);
  const seeded = JSON.parse(await fs.readFile(preferences, 'utf8'));
  assert.deepEqual(seeded, { signin: { allowed: false, allowed_on_next_startup: false } });

  const existing = { ...seeded, session: { restore_on_startup: 5 } };
  await fs.writeFile(preferences, JSON.stringify(existing));
  const secure = path.join(root, 'Default', 'Secure Preferences');
  await fs.writeFile(secure, JSON.stringify({ session: { restore_on_startup: 1 } }), { mode: 0o600 });
  assert.equal(await prepareVisualProfileStartup(root, { sessionRestore: 'native-settings' }), false);
  assert.deepEqual(JSON.parse(await fs.readFile(preferences, 'utf8')), existing);
});

test('inactive Windows launch starts a restored maximized profile as a normal window', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-inactive-profile-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await prepareVisualProfileStartup(root);
  const preferences = path.join(root, 'Default', 'Preferences');
  const prior = { browser: { window_placement: { maximized: true, right: 1100 }, other: true },
    session: { restore_on_startup: 1 }, signin: { allowed: false, allowed_on_next_startup: false } };
  await fs.writeFile(preferences, JSON.stringify(prior));
  await prepareVisualProfileStartup(root);
  assert.deepEqual(JSON.parse(await fs.readFile(preferences)), prior);
  await prepareVisualProfileStartup(root, { inactiveWindowsStartup: true });
  assert.deepEqual(JSON.parse(await fs.readFile(preferences)), {
    ...prior, browser: { ...prior.browser, window_placement: { maximized: false, right: 1100 } },
  });
});

test('stopped profile preserves selected auth stores and excludes history, cache and passwords', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-profile-')));
  const input = path.join(root, 'input'), output = path.join(root, 'output');
  try {
    await prepareVisualPrivateDirectory(input);
    await fs.mkdir(path.join(input, 'Default', 'LocalStorage'), { recursive: true });
    await fs.writeFile(path.join(input, 'Local State'), 'SYNTHETIC_KEY');
    await fs.writeFile(path.join(input, 'Default/LocalStorage/000003.log'), 'SYNTHETIC_AUTH');
    for (const name of ['History', 'Login Data', 'Cache']) await fs.writeFile(path.join(input, 'Default', name), 'DO_NOT_COPY');
    const value = await snapshotVisualProfile(input); await restoreVisualProfile(value, output);
    assert.equal(await fs.readFile(path.join(output, 'Default/LocalStorage/000003.log'), 'utf8'), 'SYNTHETIC_AUTH');
    assert.deepEqual((await fs.readdir(path.join(output, 'Default'))), ['LocalStorage']);
    assert.equal(await fs.readFile(path.join(output, 'Local State'), 'utf8'), 'SYNTHETIC_KEY');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('isolated presentation disables browser sign-in while preserving unrelated accepted preferences', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-profile-signin-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await prepareVisualProfileStartup(root);
  const preferences = path.join(root, 'Default', 'Preferences');
  assert.equal(JSON.parse(await fs.readFile(preferences)).signin.allowed, false);
  const prior = { session: { restore_on_startup: 5 }, profile: { name: 'SYNTHETIC' },
    signin: { allowed: true, unrelated_setting: 7 }, website_setting: 'preserve' };
  await fs.writeFile(preferences, JSON.stringify(prior));
  await prepareVisualProfileStartup(root);
  assert.deepEqual(JSON.parse(await fs.readFile(preferences)), { ...prior,
    signin: { ...prior.signin, allowed: false, allowed_on_next_startup: false } });
  await fs.writeFile(preferences, 'INVALID_JSON');
  await assert.rejects(prepareVisualProfileStartup(root));
  assert.equal(await fs.readFile(preferences, 'utf8'), 'INVALID_JSON');
});

test('invalid archive paths, duplicates and payloads fail before creating any profile file', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-profile-invalid-')));
  try {
    const invalidPayloads = ['not-base64', 'A===', 'AA=A', 'AAAA=', 'AA\nA', 'AA_A']
      .map(data => ({ path: 'Default/Network/Cookies', data }));
    for (const bad of [file('../state'), file('/Local State'), file('Default/../History'), file('Default\\Cookies'), file('Local State/evil'), file('Default/History'), ...invalidPayloads]) {
      await assert.rejects(restoreVisualProfile(archive([file('Local State'), bad]), root), { code: 'VISUAL_STORAGE_CORRUPT' });
      assert.deepEqual(await fs.readdir(root), []);
    }
    await assert.rejects(restoreVisualProfile(archive([file('Local State'), file('Local State')]), root), { code: 'VISUAL_STORAGE_CORRUPT' });
    await assert.rejects(restoreVisualProfile({ schemaVersion: 1, profile: '' }, root), { code: 'VISUAL_STORAGE_CORRUPT' });
    assert.deepEqual(await fs.readdir(root), []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('profile archive restores a valid multi-megabyte IndexedDB entry with padding', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-profile-large-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const name = 'Default/IndexedDB/synthetic.indexeddb.leveldb/000003.ldb';
  const input = Buffer.alloc(8 * 1024 * 1024, 0xa5);
  await restoreVisualProfile(archive([file(name, input)]), root);
  assert.equal((await fs.readFile(path.join(root, name))).equals(input), true);
});

test('browser profile quota accepts exactly 64 MiB of original files and rejects the next byte', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-profile-quota-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source'), restored = path.join(root, 'restored');
  const database = path.join(source, 'Default', 'IndexedDB', 'synthetic.bin');
  await prepareVisualPrivateDirectory(path.dirname(database));
  await fs.writeFile(database, '');
  await fs.truncate(database, 64 * 1024 ** 2 - 1);
  await fs.writeFile(path.join(source, 'Local State'), 'x');
  await restoreVisualProfile(await snapshotVisualProfile(source), restored);
  assert.equal((await fs.stat(path.join(restored, 'Default', 'IndexedDB', 'synthetic.bin'))).size, MAX_BROWSER_PROFILE_BYTES - 1);
  assert.equal(await fs.readFile(path.join(restored, 'Local State'), 'utf8'), 'x');

  await fs.appendFile(path.join(source, 'Local State'), 'y');
  await assert.rejects(snapshotVisualProfile(source), { code: 'VISUAL_PROFILE_TOO_LARGE', message: /64 МиБ/u });
});

test('network Cookie migration checkpoint survives alongside its exact database without admitting sibling network data', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-profile-network-')));
  try {
    const input = path.join(root, 'input'), output = path.join(root, 'output');
    await prepareVisualPrivateDirectory(path.join(input, 'Default', 'Network'));
    await fs.writeFile(path.join(input, 'Default/Network/Cookies'), 'SYNTHETIC_COOKIE_DATABASE');
    await fs.writeFile(path.join(input, 'Default/Network/NetworkDataMigrated'), '');
    await fs.writeFile(path.join(input, 'Default/Network/Network Persistent State'), 'DO_NOT_COPY');
    await restoreVisualProfile(await snapshotVisualProfile(input), output);
    assert.deepEqual((await fs.readdir(path.join(output, 'Default/Network'))).sort(), ['Cookies', 'NetworkDataMigrated']);
    assert.equal(await fs.readFile(path.join(output, 'Default/Network/NetworkDataMigrated'), 'utf8'), '');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('profile snapshot rejects a redirected auth-store ancestor', { skip: process.platform === 'win32' }, async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-profile-link-')));
  try {
    await fs.mkdir(path.join(root, 'outside')); await fs.writeFile(path.join(root, 'outside', 'Cookies'), 'PRIVATE');
    await prepareVisualPrivateDirectory(path.join(root, 'profile')); await fs.symlink(path.join(root, 'outside'), path.join(root, 'profile', 'Default'));
    await assert.rejects(snapshotVisualProfile(path.join(root, 'profile')), { code: 'VISUAL_STORAGE_CORRUPT' });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
