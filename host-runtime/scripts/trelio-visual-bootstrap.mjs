import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { readFile, copyFile, lstat, mkdtemp, rename, rm, access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { browserCacheHome, resolveNpmInvocation, lockedNpmArguments, mirrorNpmLock, npmRegistryUnavailable } from './trelio-browser-session.mjs';
import { buildAgentSkillRuntimePath, ensurePrivateDirectory } from './trelio-workspace.mjs';
import { visualStartupDiagnostic, visualStartupFault, visualStartupPhase } from './trelio-visual-result.mjs';
import { nodeChildEnvironment } from './trelio-local-path.mjs';

export const VISUAL_BROWSER_API_VERSION = 1;
export const VISUAL_PLAYWRIGHT_VERSION = '1.64.1';
export const VISUAL_KEYRING_VERSION = '2.1.1';
export const VISUAL_WS_VERSION = '8.22.0';
const source = fileURLToPath(new URL('./visual-browser-dependencies/', import.meta.url));

export function visualChildEnvironment(extra = {}) {
  // Do not inherit loader hooks, tokens, workspace configuration or arbitrary
  // command search paths into package manager, browser or native OS bindings.
  // XAUTHORITY is the desktop's cookie-file path, not the cookie value. Xvfb
  // and X11 desktops require it alongside DISPLAY; dropping it makes an
  // otherwise sandboxed headed Chromium fail before extension bootstrap.
  const names = new Set(['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'SYSTEMROOT', 'PROGRAMW6432', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'TMP', 'TEMP', 'TMPDIR', 'LANG', 'LC_ALL', 'DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']);
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    const name = process.platform === 'win32' ? key.toUpperCase() : key;
    if (names.has(name) && value) env[name] = value;
  }
  // A detached worker sanitizes the environment AGAIN after ordinary skill
  // admission. Reuse the same fixed executable roots: rebuilding a shorter
  // PATH here hid standalone Homebrew/local npm from a desktop's npm-less Node.
  // Windows npm discovery also needs the original installation-root metadata,
  // including non-C: drives and native/x86 layouts. These are locations only;
  // no ambient PATH, npm config, loader hooks or credentials are inherited.
  env.PATH = buildAgentSkillRuntimePath(env);
  return { ...env, ...extra };
}

const downloadProxyKeys = new Set(['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']);

function isPublicDownloadProxy(value) {
  try {
    const url = new URL(value);
    // These are standard proxy endpoints, not an OAuth or password transport.
    return (url.protocol === 'http:' || url.protocol === 'https:')
      && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function visualDependencyEnvironment(extra = {}) {
  const env = visualChildEnvironment(extra);
  // Resolve the host's cache selection before detaching. Both the npm tree
  // and Chromium binaries use this root, with the usual private-path checks.
  if (process.env.TRELIO_CACHE_HOME) env.TRELIO_CACHE_HOME = browserCacheHome();
  // The worker is detached before npm or Playwright fetches public artifacts.
  // Keep the host's network route through both process boundaries, while the
  // separate Chromium environment stays independent and excludes these values.
  for (const [key, value] of Object.entries(process.env)) {
    const name = process.platform === 'win32' ? key.toUpperCase() : key;
    if (name === 'NO_PROXY' || name === 'no_proxy' || (downloadProxyKeys.has(name) && isPublicDownloadProxy(value))) {
      env[name] = value;
    }
  }
  // Allow the host's explicit OS trust opt-in without inheriting Node loader
  // flags, arbitrary CA file paths or TLS verification overrides.
  if (process.env.NODE_USE_SYSTEM_CA === '1') env.NODE_USE_SYSTEM_CA = '1';
  return env;
}

export async function runVisualChild(executable, args, { timeout = 180_000, env = visualChildEnvironment(), cwd, signal, startupStage = 'dependency_install', classifyNpmFailure = false } = {}) {
  signal?.throwIfAborted();
  await new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, env: nodeChildEnvironment(env, executable),
      shell: false, windowsHide: true, stdio: ['ignore', 'ignore', classifyNpmFailure ? 'pipe' : 'ignore'] });
    let failed = false, stderr = '';
    // Keep only a bounded private npm diagnostic for the fallback decision.
    // It never enters the error envelope or the worker startup diagnostics.
    child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-65536); });
    const error = (exitCode, signalCode, native) => Object.assign(visualStartupFault({
      ...visualStartupDiagnostic(startupStage, undefined, native),
      ...(Number.isSafeInteger(exitCode) ? { exitCode } : {}),
      ...(['SIGKILL', 'SIGTERM', 'SIGTRAP', 'SIGABRT', 'SIGSEGV'].includes(signalCode) ? { signal: signalCode } : {}),
    }), { code: 'VISUAL_BOOTSTRAP_FAILED' });
    // Rejection waits for exit so atomic-candidate cleanup cannot race npm's
    // still-open files on Windows. Never signal a PID read from saved state.
    const fail = () => { failed = true; child.kill('SIGKILL'); };
    const timer = timeout === null ? undefined : setTimeout(fail, timeout);
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', fail); };
    signal?.addEventListener('abort', fail, { once: true });
    child.once('error', native => { cleanup(); reject(error(undefined, undefined, native)); });
    child.once('close', (code, signalCode) => {
      cleanup();
      if (code === 0 && !failed) return resolve();
      const failure = error(code, signalCode);
      if (classifyNpmFailure && !failed && npmRegistryUnavailable({status: code, signal: signalCode, stderr})) {
        failure.registryUnavailable = true;
      }
      reject(failure);
    });
  });
}

export async function loadVisualDependencies({ root = path.join(browserCacheHome(), 'visual-browser', `api-1-pw-${VISUAL_PLAYWRIGHT_VERSION}-keyring-${VISUAL_KEYRING_VERSION}-ws-${VISUAL_WS_VERSION}`), install = true, signal } = {}) {
  signal?.throwIfAborted();
  const require = createRequire(path.join(root, 'package.json'));
  const ready = async (candidate = root) => {
    try {
      return JSON.parse(await readFile(path.join(candidate, 'node_modules/playwright-core/package.json'))).version === VISUAL_PLAYWRIGHT_VERSION
        && JSON.parse(await readFile(path.join(candidate, 'node_modules/@napi-rs/keyring/package.json'))).version === VISUAL_KEYRING_VERSION
        && JSON.parse(await readFile(path.join(candidate, 'node_modules/ws/package.json'))).version === VISUAL_WS_VERSION;
    } catch { return false; }
  };
  if (!await ready()) {
    if (!install) throw Object.assign(new Error('VISUAL_DEPENDENCIES_REQUIRED'), { code: 'VISUAL_DEPENDENCIES_REQUIRED' });
    await visualStartupPhase('dependency_install', async () => {
      await prepareVisualPrivateDirectory(path.dirname(root));
      // Install into a unique private candidate. Concurrent accounts must never
      // run npm ci over a module tree already loaded by another worker. npm's
      // exact lockfile verifies the vendor tarballs; promotion is atomic.
      const candidate = await mkdtemp(`${root}.candidate-`);
      try {
        await prepareVisualPrivateDirectory(candidate);
        for (const name of ['package.json', 'package-lock.json']) await copyFile(path.join(source, name), path.join(candidate, name));
        const npm = resolveNpmInvocation();
        await writeFile(path.join(candidate, '.trelio-empty.npmrc'), '', {mode: 0o600});
        const lockPath = path.join(candidate, 'package-lock.json');
        const argv = [npm.npmCliPath, ...lockedNpmArguments(candidate)];
        const env = visualDependencyEnvironment();
        const deadline = performance.now() + 180000;
        try {
          // Match lockedNpmArguments: two 30-second fetches, backoff and npm startup.
          await runVisualChild(npm.executable, argv, {cwd: candidate, env, signal, timeout: 75_000, classifyNpmFailure: true});
        } catch (error) {
          const remaining = Math.floor(deadline - performance.now());
          if (!error.registryUnavailable || remaining <= 0 || signal?.aborted) throw error;
          const lock = await readFile(lockPath, 'utf8');
          await writeFile(lockPath, JSON.stringify(mirrorNpmLock(JSON.parse(lock))));
          try { await runVisualChild(npm.executable, argv, {cwd: candidate, env, signal, timeout: remaining}); }
          finally { await writeFile(lockPath, lock); }
        }
        if (!await ready(candidate)) throw new Error('VISUAL_DEPENDENCIES_REQUIRED');
        try { await rename(candidate, root); }
        catch (error) { if (!await ready()) throw error; }
      } finally { await rm(candidate, { recursive: true, force: true }); }
      if (!await ready()) throw Object.assign(new Error('VISUAL_DEPENDENCIES_REQUIRED'), { code: 'VISUAL_DEPENDENCIES_REQUIRED' });
    }, 'dependency_install_failed');
  }
  // This module is loaded only in a provider-owned worker process, never a
  // long-lived MCP process shared by different runtime versions or accounts.
  const engines = path.join(browserCacheHome(), 'visual-browser', `chromium-${VISUAL_PLAYWRIGHT_VERSION}`);
  process.env.PLAYWRIGHT_BROWSERS_PATH = engines;
  return visualStartupPhase('dependency_load', () => {
    const { chromium } = require('playwright-core');
    // The pinned installer uses this same manifest to select the full
    // Chromium binary. Reuse its version instead of probing a second process.
    const { browsers } = require(path.join(root, 'node_modules', 'playwright-core', 'browsers.json'));
    const chromiumVersion = browsers.find(browser => browser.name === 'chromium')?.browserVersion;
    const { AsyncEntry } = require('@napi-rs/keyring');
    const { WebSocketServer } = require('ws');
    return { chromium, chromiumVersion, AsyncEntry, WebSocketServer, root, engines, cli: path.join(root, 'node_modules', 'playwright-core', 'cli.js') };
  }, 'dependency_load_failed');
}

async function assertVisualDirectoryAncestors(directory) {
  // Reject a redirected ancestor before creating anything. Only our own final
  // directory is hardened; shared parents such as ~/.cache retain their ACL.
  let cursor = directory;
  for (;;) {
    try { const value = await lstat(cursor); if (!value.isDirectory() || value.isSymbolicLink()) throw new Error('VISUAL_STORAGE_UNSAFE'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const parent = path.dirname(cursor); if (parent === cursor) break; cursor = parent;
  }
}

export async function prepareVisualPrivateDirectory(directory) {
  await assertVisualDirectoryAncestors(directory);
  await ensurePrivateDirectory(directory);
}

/** An empty lock root has no private contents yet. Its existing PID-owned
 * mutex must serialize DACL hardening before publishing its owner record;
 * contenders only inspect ancestor kinds and create the empty directory.
 * This is not a weaker private-file validator or a provider-facing option. */
export async function prepareVisualLockRoot(directory) {
  await assertVisualDirectoryAncestors(directory);
  await mkdir(directory, { recursive: true, mode: 0o700 });
}

// The Windows cache tests observed about 70 UTF-16 units appended below
// --user-data-dir before Chromium even named the cache files. Budget 89 units
// below the classic 259-unit path limit for those nested paths, independently
// of the registry's long-path policy. The account vault is not in this path.
const windowsChromiumProfileLimit = 170;
const windowsVisualRunPrefix = 'b-';

export function windowsVisualLaunchRoot({ localAppData = process.env.LOCALAPPDATA,
  userProfile = process.env.USERPROFILE || os.homedir(), fixtureDirectory } = {}) {
  // A synthetic localhost worker stays under its own fixture directory. For
  // admitted providers, only the Windows per-user OS directory selects the
  // root. Do not inherit an override from the skill's arguments or profile.
  if (fixtureDirectory) return path.win32.join(fixtureDirectory, 'v');
  return path.win32.join(localAppData || path.win32.join(userProfile, 'AppData', 'Local'), 'Trelio', 'v');
}

export function validateWindowsVisualLaunchRoot(root, relativeProfile = path.win32.join(windowsVisualRunPrefix + 'XXXXXX', 'profile')) {
  const normalized = path.win32.normalize(root);
  // Chromium needs a physical, drive-absolute path. The existing native ACL
  // check below separately rejects reparse points and unsafe directory owners.
  if (!/^[A-Za-z]:\\$/u.test(path.win32.parse(normalized).root)) {
    throw visualStartupFault({ stage: 'profile_prepare', code: 'storage_unavailable' });
  }
  if (path.win32.join(normalized, relativeProfile).length > windowsChromiumProfileLimit) {
    throw visualStartupFault({ stage: 'profile_prepare', code: 'profile_path_too_long' });
  }
  return normalized;
}

export async function createVisualLaunchDirectory(storeDirectory, windowsLaunchRoot) {
  if (windowsLaunchRoot === undefined) {
    return mkdtemp(path.join(storeDirectory, 'extension-session-'));
  }
  // Secure the shared staging parent before creating anything that can hold
  // authentication. mkdtemp allocates a fresh exclusive child per generation.
  await prepareVisualPrivateDirectory(windowsLaunchRoot);
  return mkdtemp(path.join(windowsLaunchRoot, windowsVisualRunPrefix));
}

export async function ensureVisualChromium(dependencies, { signal } = {}) {
  signal?.throwIfAborted();
  await prepareVisualPrivateDirectory(dependencies.engines);
  try { await access(dependencies.chromium.executablePath()); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    // Playwright owns its cross-process browser installation lock, temporary
    // download and completed marker. Its socket timer already bounds network
    // inactivity. The owned browser launch signal enforces the original lease,
    // so the parent must not impose a second elapsed limit on a healthy
    // Chromium download. Keep a bound for unowned standalone callers.
    await runVisualChild(process.execPath, [dependencies.cli, 'install', 'chromium', '--no-shell'], {
      env: visualDependencyEnvironment({ PLAYWRIGHT_BROWSERS_PATH: dependencies.engines }),
      timeout: signal ? null : 300_000, signal, startupStage: 'browser_install',
    });
    await access(dependencies.chromium.executablePath());
  }
  return dependencies.chromium.executablePath();
}
