import fs from 'node:fs/promises';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { prepareVisualPrivateDirectory } from './trelio-visual-bootstrap.mjs';
import { readPrivateJsonFile, writePrivateJsonFile } from './trelio-workspace.mjs';
import { BROWSER_PROFILE_LIMIT_ERROR, MAX_BROWSER_PROFILE_BYTES, browserProfileTooLarge } from './trelio-browser-session.mjs';

export const base64Bytes = bytes => Math.ceil(bytes / 3) * 4;
const MAX_FILES = 4096;
const MAX_PATH_UNITS = 1024;
// The quota counts original files. The archive can have up to one Base64
// padding group per file and six JSON bytes per UTF-16 unit of a path.
const MAX_ARCHIVE_JSON_BYTES = 2 + base64Bytes(MAX_BROWSER_PROFILE_BYTES)
  + MAX_FILES * (4 + 6 * MAX_PATH_UNITS + Buffer.byteLength(JSON.stringify({ path: '', data: '' })) + 1);
// zlib's bound for the default deflate parameters, including the gzip
// wrapper. Even incompressible profiles must fit each derived storage bound.
const MAX_GZIP_BYTES = MAX_ARCHIVE_JSON_BYTES + Math.ceil(MAX_ARCHIVE_JSON_BYTES / 4096)
  + Math.ceil(MAX_ARCHIVE_JSON_BYTES / 16384) + Math.ceil(MAX_ARCHIVE_JSON_BYTES / 33554432) + 25;
export const MAX_ENCODED_BROWSER_PROFILE_BYTES = base64Bytes(MAX_GZIP_BYTES);
const invalid = () => Object.assign(new Error('VISUAL_STORAGE_CORRUPT'), { code: 'VISUAL_STORAGE_CORRUPT' });
// Chromium 156 uses LocalStorage/SessionStorage; older profiles used spaces.
// Keep the bounded auth-store allowlist compatible with both layouts.
// NetworkDataMigrated selects the authoritative Cookie database on Windows.
// Omitting it can re-run migration over restored data at the next startup.
const roots = ['Local State', 'Default/Preferences', 'Default/Secure Preferences', 'Default/Cookies', 'Default/Cookies-journal', 'Default/Cookies-wal', 'Default/Cookies-shm', 'Default/Network/Cookies', 'Default/Network/Cookies-journal', 'Default/Network/Cookies-wal', 'Default/Network/Cookies-shm', 'Default/Network/NetworkDataMigrated', 'Default/Local Storage', 'Default/LocalStorage', 'Default/IndexedDB', 'Default/Session Storage', 'Default/SessionStorage', 'Default/WebStorage'];
const directories = new Set(['Default/Local Storage', 'Default/LocalStorage', 'Default/IndexedDB', 'Default/Session Storage', 'Default/SessionStorage', 'Default/WebStorage']);

// LevelDB rotates these two text diagnostics on open. Its numbered *.log
// files contain actual updates, including keys which may not be in a table
// yet. Match only known Chromium LevelDB directories, never a blob or an
// arbitrary filename under WebStorage. Legacy archives can still be read.
const levelDbInfoLog = /^Default\/(?:Local ?Storage\/leveldb|Session ?Storage|IndexedDB\/[^/]+\.indexeddb\.leveldb)\/LOG(?:\.old)?$/u;

// Only profile callers translate a private JSON bound. Credential vaults,
// command inputs and the catalogue have their own unrelated size policies.
export function profileJsonError(error) {
  if (error.code === 'TRELIO_PRIVATE_JSON_TOO_LARGE') throw browserProfileTooLarge();
  throw error;
}

const preferenceBounds = { maximumBytes: MAX_BROWSER_PROFILE_BYTES, compact: true };

/** Configure the lifecycle of a newly owned browser profile, not website data.
 * Chromium ignores --restore-last-session for a new Profile and Windows/Linux
 * delete its session cookies when the last window closes. Set the ordinary
 * "continue where you left off" preference before first profile construction.
 * Managed profiles disable browser-level sign-in, separately from website
 * authentication: these profiles are not Chrome Sync/token-service archives.
 * Chromium copies the next-startup setting over `allowed` during startup, so
 * setting only `allowed` does not actually enforce this isolation. On Windows,
 * persistent messenger launches configure restore through the browser's own
 * Settings service. Chromium can reject external writes to this tracked pref. */
export async function prepareVisualProfileStartup(directory, { sessionRestore = 'new-profile', inactiveWindowsStartup = false, downloadDirectory } = {}) {
  if (!['new-profile', 'all-profiles', 'native-settings'].includes(sessionRestore) || typeof inactiveWindowsStartup !== 'boolean') throw invalid();
  const target = path.join(directory, 'Default');
  await prepareVisualPrivateDirectory(target);
  const preferences = path.join(target, 'Preferences');
  // A native download can finish without a Fetch interception. A managed
  // launch always replaces the destination with its own disposable directory,
  // so even an unmatched download cannot land in the user's Downloads.
  const download = downloadDirectory ? { default_directory: downloadDirectory, prompt_for_download: false } : undefined;
  const nativeSettings = sessionRestore === 'native-settings';
  const session = nativeSettings ? {} : { session: { restore_on_startup: 1 } };
  try { await fs.writeFile(preferences, JSON.stringify({ ...session,
    signin: { allowed: false, allowed_on_next_startup: false }, ...(download ? { download } : {}) }), { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const previous = await fs.lstat(preferences);
    if (!previous.isFile() || previous.isSymbolicLink()) throw invalid();
    // This is a stopped, freshly restored, owned profile. Keep every other
    // preference, including website settings; never change the user's Chrome
    // or copy its refresh tokens/password database into the auth snapshot.
    // Both files already fit the aggregate archive quota on restore. A
    // smaller parser limit would make a successful save impossible to open.
    const value = await readPrivateJsonFile(preferences, preferenceBounds).catch(profileJsonError);
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || value.signin !== undefined && (!value.signin || typeof value.signin !== 'object' || Array.isArray(value.signin))) throw invalid();
    // Chromium explicitly activates an initially maximized window on Windows,
    // overriding STARTUPINFO. Keep the saved bounds but restore into a normal
    // window so Chromium can use the launcher's non-activating show mode.
    const placement = value.browser?.window_placement;
    const resetMaximized = inactiveWindowsStartup && placement?.maximized === true;
    if (resetMaximized) placement.maximized = false;
    const restoreSession = sessionRestore === 'all-profiles' && value.session?.restore_on_startup !== 1;
    if (download || resetMaximized || restoreSession || value.signin?.allowed !== false || value.signin?.allowed_on_next_startup !== false) {
      await writePrivateJsonFile(preferences,
        { ...value, signin: { ...value.signin, allowed: false, allowed_on_next_startup: false },
          ...(restoreSession ? { session: { ...value.session, restore_on_startup: 1 } } : {}),
          ...(download ? { download: { ...value.download, ...download } } : {}) },
        preferenceBounds).catch(profileJsonError);
    }
  }
  if (!nativeSettings) return false;
  // The protected file is already part of the native profile archive. Only
  // consult the one setting to avoid launching the auxiliary browser again
  // for a profile whose browser has saved the preference.
  const tracked = await readPrivateJsonFile(path.join(target, 'Secure Preferences'), preferenceBounds).catch(profileJsonError);
  return tracked.session?.restore_on_startup !== 1;
}

function permitted(name) {
  return typeof name === 'string' && name.length <= MAX_PATH_UNITS && !name.includes('\\') && !name.includes(':') && name.split('/').every(part => part && part !== '.' && part !== '..')
    && roots.some(root => name === root || (directories.has(root) && name.startsWith(root + '/')));
}

function hasBase64Shape(value) {
  if (value.length % 4 !== 0) return false;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  // Scan for disallowed bytes without a repeated regex group. V8 can run out
  // of regex stack on valid multi-megabyte IndexedDB entries. Check padding
  // separately so the permissive Base64 decoder cannot accept damaged entries.
  return !/[^A-Za-z0-9+/]/u.test(padding ? value.slice(0, -padding) : value);
}

/** Snapshot only a stopped owned profile. Never read history, page code,
 * cache, downloads, saved passwords or a user's ordinary browser profile. */
export async function snapshotVisualProfile(directory) {
  await prepareVisualPrivateDirectory(directory);
  const files = []; let bytes = 0;
  const checkedParents = new Set([directory]);
  const checkParent = async parent => {
    if (checkedParents.has(parent)) return;
    await checkParent(path.dirname(parent));
    let stat;
    try { stat = await fs.lstat(parent); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw invalid();
    checkedParents.add(parent);
  };
  const visit = async name => {
    if (!permitted(name)) throw invalid();
    const file = path.join(directory, ...name.split('/'));
    // Several allowlisted stores have a non-allowlisted ancestor (Default or
    // Network). Check those too: lstat of the final file alone follows an
    // ancestor symlink before it can reject a redirected authentication store.
    await checkParent(path.dirname(file));
    let stat;
    try { stat = await fs.lstat(file); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    if (stat.isSymbolicLink()) throw invalid();
    if (stat.isDirectory()) { for (const child of (await fs.readdir(file)).sort()) await visit(`${name}/${child}`); return; }
    if (!stat.isFile()) throw invalid();
    if (levelDbInfoLog.test(name)) return;
    if (files.length >= MAX_FILES) throw invalid();
    if (bytes + stat.size > MAX_BROWSER_PROFILE_BYTES) throw browserProfileTooLarge();
    const data = await fs.readFile(file); bytes += data.length;
    if (bytes > MAX_BROWSER_PROFILE_BYTES) throw browserProfileTooLarge();
    files.push({ path: name, data: data.toString('base64') });
  };
  for (const root of roots) await visit(root);
  const plain = Buffer.from(JSON.stringify(files));
  try { return { schemaVersion: 2, profile: gzipSync(plain).toString('base64') }; }
  finally { plain.fill(0); }
}

export async function restoreVisualProfile(value, directory) {
  await prepareVisualPrivateDirectory(directory);
  if (!value) return;
  if (value.schemaVersion !== 2 || typeof value.profile !== 'string') throw invalid();
  if (value.profile.length > MAX_ENCODED_BROWSER_PROFILE_BYTES) throw browserProfileTooLarge();
  let plain;
  try {
    plain = gunzipSync(Buffer.from(value.profile, 'base64'), { maxOutputLength: MAX_ARCHIVE_JSON_BYTES });
    const files = JSON.parse(plain.toString('utf8'));
    if (!Array.isArray(files) || files.length > MAX_FILES) throw invalid();
    const seen = new Set(); let total = 0;
    // Validate the complete archive before creating any profile file.
    for (const file of files) {
      if (!file || Object.keys(file).sort().join() !== 'data,path' || !permitted(file.path)
        || seen.has(file.path) || typeof file.data !== 'string' || !hasBase64Shape(file.data)) throw invalid();
      seen.add(file.path); total += Buffer.byteLength(file.data, 'base64');
      if (total > MAX_BROWSER_PROFILE_BYTES) throw browserProfileTooLarge();
    }
    const prepared = new Set([directory]);
    for (const file of files) {
      const target = path.join(directory, ...file.path.split('/'));
      const parent = path.dirname(target);
      if (!prepared.has(parent)) { await prepareVisualPrivateDirectory(parent); prepared.add(parent); }
      await fs.writeFile(target, Buffer.from(file.data, 'base64'), { flag: 'wx', mode: 0o600 });
    }
  } catch (error) {
    if (error.code === 'ERR_BUFFER_TOO_LARGE') throw browserProfileTooLarge();
    if (error.code === BROWSER_PROFILE_LIMIT_ERROR || error.code?.startsWith('TRELIO_')) throw error;
    throw invalid();
  }
  finally { plain?.fill(0); }
}
