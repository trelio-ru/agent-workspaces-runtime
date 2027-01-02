import { DESKTOP_PROFILE_ORIGIN, FIPPO_SERVICE_ORIGIN } from "./trelio-public-service-diagnostic.mjs";
import { sliceUtf16CodePoints } from "./trelio-context-search-matching.mjs";
import { SkillRunGuardError } from "./trelio-process-diagnostics.mjs";
/**
 * Shared browser-session runtime for signed Agent Skills.
 *
 * This module owns only provider-neutral process, lease, profile and
 * Playwright mechanics. Provider adapters still own navigation allowlists,
 * selectors, data minimisation, operation binding and mutation confirmation.
 * Keeping that split explicit prevents a convenient browser helper from
 * becoming a generic remote-control surface.
 */
import { createRequire } from "node:module";
import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import fsp from "node:fs/promises";
import { randomUUID, createHash, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { isDirectModuleInvocation, nodeChildEnvironment } from "./trelio-local-path.mjs";
export { createDocumentHttpObserver, safeHttpFailure } from "./trelio-browser-http.mjs";
export { requestSessionControl, readSessionStatus, waitForSessionChange } from "./trelio-session-control.mjs";

// All persistent browser transports count the same original profile bytes.
// JSON, compression and encryption affect encoding bounds, never this quota.
const PROFILE_LIMIT_MIB = 64;
export const MAX_BROWSER_PROFILE_BYTES = PROFILE_LIMIT_MIB * 1024 ** 2;
export const BROWSER_PROFILE_LIMIT_MESSAGE = `Браузерный профиль превышает лимит ${PROFILE_LIMIT_MIB} МиБ.`;
export const BROWSER_PROFILE_LIMIT_ERROR = 'VISUAL_PROFILE_TOO_LARGE';
export const BROWSER_PROFILE_RECOVERY = 'Не отключайте аккаунт. Проверьте сохранённый вход в новом сеансе. Если профиль не открывается или вход истёк, с согласия владельца войдите в тот же аккаунт в отдельном профиле. Перед повтором действия проверьте результат на сайте.';
export const BROWSER_PROFILE_LIMIT_HELP = BROWSER_PROFILE_LIMIT_MESSAGE + ' ' + BROWSER_PROFILE_RECOVERY;

// Keep the pure admission/parser beside the existing shared browser API. The
// signed host inventory is fixed at 100 files; this feature must not raise that
// security bound or load the private owner/MCP engine at normal startup.
const browserControllerPolicy = (() => {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
  const validUuid = value => typeof value === 'string' && uuid.test(value);
  const fail = code => { throw Object.assign(new Error(code), { code }); };
  const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

  function browserControllerEnabled(parsedPackage) {
    const files = parsedPackage?.files?.filter(file => file.path === 'trelio-browser-controller.json') ?? [];
    if (!files.length) return false;
    let marker;
    try { marker = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files[0].bytes)); } catch {}
    if (files.length !== 1 || !Buffer.isBuffer(files[0].bytes) || files[0].bytes.length > 1024
      || !exact(marker, ['schemaVersion']) || marker.schemaVersion !== 1
      || !parsedPackage.browserSession || !['browser', 'local-session'].every(value => parsedPackage.capabilities.includes(value)))
      fail('BROWSER_CONTROLLER_POLICY_INVALID');
    return true;
  }

  function parseBrowserControllerArguments(args, skillInput = undefined) {
    if (args[0] !== 'browser-controller') return null;
    const [_, operation, sessionId, requestId, option, inputFile] = args;
    const afterSequence = operation === 'status' && args.length === 5 && requestId === '--after-sequence'
      && /^(?:0|[1-9][0-9]{0,15})$/u.test(option || '') && Number.isSafeInteger(Number(option)) ? Number(option) : null;
    if (!validUuid(sessionId)
      || !(['status', 'close'].includes(operation) && args.length === 3
        || operation === 'status' && afterSequence !== null
        || operation === 'poll' && args.length === 4 && validUuid(requestId)
        || operation === 'submit' && validUuid(requestId)
          && (args.length === 4 && skillInput !== undefined
            || args.length === 6 && skillInput === undefined && option === '--input-file'
              && typeof inputFile === 'string' && path.isAbsolute(inputFile))))
      fail('BROWSER_CONTROLLER_ARGUMENTS_INVALID');
    return { operation, sessionId, requestId, inputFile, afterSequence, ...(skillInput === undefined ? {} : { skillInput }) };
  }

  return { browserControllerEnabled, parseBrowserControllerArguments };
})();
export const { browserControllerEnabled, parseBrowserControllerArguments } = browserControllerPolicy;

// Browser text is task content. The typed local action sends it to the bridge
// and then to the selected signed adapter over bounded stdin, outside argv.
export const SKILL_BROWSER_TEXT_MAX_LENGTH = 4000;
const SKILL_BROWSER_TEXT_MAX_BYTES = SKILL_BROWSER_TEXT_MAX_LENGTH * 3;
const SKILL_BROWSER_TEXT_MARKER = 'trelio-browser-text-input.json';

const browserTextError = code => Object.assign(new Error(code), { code });

export function isSkillBrowserText(text) {
  return typeof text === 'string' && text.length <= SKILL_BROWSER_TEXT_MAX_LENGTH
    && !!text.trim() && text.isWellFormed() && !text.includes('\0');
}

export function isSkillBrowserTextCommand(args) {
  return args.length === 3 && args[0] === 'type-text' && args[1] === '--frameId'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(args[2]);
}

export async function readSkillBrowserText(stream) {
  let size = 0;
  const chunks = [];
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > SKILL_BROWSER_TEXT_MAX_BYTES) throw browserTextError('SKILL_BROWSER_TEXT_INVALID');
      chunks.push(bytes);
    }
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
    if (!isSkillBrowserText(text)) throw browserTextError('SKILL_BROWSER_TEXT_INVALID');
    return text;
  } catch {
    throw browserTextError('SKILL_BROWSER_TEXT_INVALID');
  }
}

// The existing signature, trust/consent, account and browser checks still run.
// Opt-in is a fixed verified package file. Calls cannot expose stdin to legacy
// providers, credential commands, or a caller-selected local executable.
export function assertSkillBrowserTextSupported(manifest, args) {
  const marker = manifest.files.find(file => file.path === SKILL_BROWSER_TEXT_MARKER);
  if (!manifest.browserSession || manifest.entrypoint.interpreter !== 'node'
    || !manifest.capabilities.includes('browser') || !manifest.capabilities.includes('local-session')
    || !Buffer.isBuffer(marker?.bytes) || marker.bytes.length > 64
    || marker.bytes.toString('utf8').trim() !== '{"schemaVersion":1}'
    || !isSkillBrowserTextCommand(args)) {
    throw new SkillRunGuardError('SKILL_BROWSER_TEXT_UNSUPPORTED');
  }
}

const SKILL_INPUT_MAX_BYTES = 128 * 1024;
const SKILL_INPUT_MARKER = 'trelio-skill-input.json';
const inputKind = value => typeof value === 'string' ? 'text'
  : value !== null && typeof value === 'object' && !Array.isArray(value) ? 'json' : null;

export function encodeSkillInput(value) {
  if (!inputKind(value) || typeof value === 'string' && (!value.trim() || !value.isWellFormed() || value.includes('\0'))) {
    throw browserTextError('SKILL_INPUT_INVALID');
  }
  let wire;
  try { wire = JSON.stringify(value); } catch { throw browserTextError('SKILL_INPUT_INVALID'); }
  if (!wire || Buffer.byteLength(wire, 'utf8') > SKILL_INPUT_MAX_BYTES) {
    throw browserTextError('SKILL_INPUT_INVALID');
  }
  return wire;
}

// This is the same bounded UTF-8 envelope on both private pipes. No argv,
// environment, durable intermediate file or temp directory carries its bytes.
export async function readSkillInput(stream) {
  let size = 0;
  const chunks = [];
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > SKILL_INPUT_MAX_BYTES) throw browserTextError('SKILL_INPUT_INVALID');
      chunks.push(bytes);
    }
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    encodeSkillInput(value);
    return value;
  } catch {
    throw browserTextError('SKILL_INPUT_INVALID');
  }
}

export function assertSkillInputSupported(manifest, args, value) {
  const marker = manifest.files.find(file => file.path === SKILL_INPUT_MARKER);
  const unsupported = () => { throw new SkillRunGuardError('SKILL_INPUT_UNSUPPORTED'); };
  if (manifest.entrypoint.interpreter !== 'node' || !manifest.capabilities.includes('local-session')
    || !Buffer.isBuffer(marker?.bytes) || marker.bytes.length > 2048
    || args.some(arg => /^--(?:input-stdin|input-file|inputFile)(?:=|$)/u.test(arg))) unsupported();
  let declaration;
  try { declaration = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(marker.bytes)); } catch { unsupported(); }
  if (!declaration || !Array.isArray(declaration.commands)
    || Object.keys(declaration).length !== 2 || declaration.commands.length > 16) unsupported();

  // Existing browser declarations keep their original requirements. An API
  // provider opts in separately, so a legacy package cannot receive stdin
  // just because it has local-session or contains a browser declaration.
  const browser = declaration.schemaVersion === 1 && manifest.browserSession
    && manifest.capabilities.includes('browser');
  const localApi = declaration.schemaVersion === 2 && !manifest.browserSession
    && !manifest.capabilities.includes('browser') && manifest.capabilities.includes('network');
  if (!browser && !localApi) unsupported();
  const selected = declaration.commands.filter(command => command && Object.keys(command).length === 2
    && command.kind === inputKind(value) && Array.isArray(command.prefix) && command.prefix.length >= 1
    && command.prefix.length <= 4 && command.prefix.every((arg, index) => typeof arg === 'string' && arg === args[index]));
  if (selected.length !== 1) unsupported();
}

export const BROWSER_SESSION_API_VERSION = 1;
export const PLAYWRIGHT_VERSION = "1.60.0";
export const DEFAULT_LEASE_MS = 30 * 60 * 1000;
export const MAX_LEASE_MS = 6 * 60 * 60 * 1000;
const SESSION_CLASSES = new Set([
  "messenger-profile",
  "protected-snapshot",
  "delegated-ephemeral",
]);
const require = createRequire(import.meta.url);

export const BROWSER_EXECUTION_SESSIONS_API = 'trelio.browser-execution-sessions/v1';

/** A signed provider declares an indivisible native resource, rather than the
 * host guessing from a provider ID. Stateless/API providers remain concurrent.
 * This is execution scheduling only, never sending or credential authority. */
export function skillResourcePolicy(parsedPackage, arguments_ = []) {
  const entries = parsedPackage?.files?.filter(file => file.path === 'trelio-execution-resource.json') || [];
  if (!entries.length) return null;
  let value;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(entries[0].bytes)); } catch {}
  if (entries.length !== 1 || entries[0].mode !== 0o644 || !Buffer.isBuffer(entries[0].bytes) || entries[0].bytes.length > 1024
      || !value || Object.keys(value).sort().join() !== 'schemaVersion,scope' || value.schemaVersion !== 1
      || !['account', 'device'].includes(value.scope) || !parsedPackage.capabilities?.includes('local-session')) {
    fail('BROWSER_SESSION_RESOURCE_POLICY_INVALID', 'The signed execution resource policy is invalid.');
  }
  if (['guides', 'commands', 'help', '--help', '-h', '__trelio_accounts_import'].includes(arguments_[0])) return null;
  return value;
}

/** Separate the owner of a live workflow from the account that owns its saved
 * authentication. Only the verified executor supplies this identity; cwd,
 * inherited CODEX_THREAD_ID and model-selected labels are never owners. A
 * hook-free caller has no observed chat identity and retains the explicit
 * provider-session protocol instead of borrowing an unrelated chat's owner. */
export function browserExecutionOwner(environment = process.env) {
  const chat = environment.TRELIO_SKILL_BROWSER_CHAT_OWNER;
  if (chat !== undefined) {
    if (typeof chat !== 'string' || !/^[0-9a-f]{64}$/u.test(chat)) {
      fail('BROWSER_SESSION_OWNER_INVALID', 'The observed chat owner is invalid.');
    }
    return createHash('sha256').update(`trelio/browser-execution/multitool/v1/${chat}`).digest('hex');
  }
  const session = environment.TRELIO_SKILL_RUNTIME_SESSION_ID;
  if (session === undefined || session === '') return null;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
  if (typeof session !== 'string' || !uuid.test(session)) {
    fail('BROWSER_SESSION_OWNER_INVALID', 'The observed execution owner is invalid.');
  }
  return createHash('sha256').update(`trelio/browser-execution/v1/${session.toLowerCase()}`).digest('hex');
}

/** Providers retain their own account/AAD and native authentication guards.
 * Only disposable control state moves underneath this owner-specific root.
 * Returning the account root for an unbound legacy caller preserves its
 * existing explicit-session ABI; it must never be selected for a bound chat. */
export function browserExecutionDirectory(accountDirectory, environment = process.env) {
  if (typeof accountDirectory !== 'string' || !path.isAbsolute(accountDirectory)) {
    fail('BROWSER_SESSION_OWNER_INVALID', 'The account directory is invalid.');
  }
  const owner = browserExecutionOwner(environment);
  return owner ? path.join(accountDirectory, 'sessions', owner) : accountDirectory;
}

/** Account-wide destructive/setup operations must examine every live owner,
 * including a pre-upgrade legacy lease. Providers keep their native lease
 * format/liveness proof; the host owns only this bounded, non-following owner
 * inventory. Call inside withBrowserAccountState when reserving/deleting state.
 */
export async function browserExecutionDirectories(accountDirectory) {
  browserExecutionDirectory(accountDirectory, {});
  const { assertPrivatePathKind } = await import('./trelio-workspace.mjs');
  const root = path.join(accountDirectory, 'sessions');
  try { await assertPrivatePathKind(root, 'directory'); }
  catch (error) { if (error.code === 'ENOENT') return [accountDirectory]; throw error; }
  const entries = await fsp.readdir(root, { withFileTypes: true });
  if (entries.length > 1024 || entries.some(entry => !entry.isDirectory() || !/^[a-f0-9]{64}$/u.test(entry.name))) {
    fail('BROWSER_SESSION_STATE_INVALID', 'The execution owner inventory is invalid.');
  }
  const directories = [accountDirectory, ...entries.map(entry => path.join(root, entry.name))];
  for (const directory of directories) await assertPrivatePathKind(directory, 'directory');
  return directories;
}

/** One common short transaction lock for reusable account state. Waiting is
 * permitted only before the callback starts: a failed save/input is never
 * replayed. The existing nonce/PID mutex refuses live/unknown-owner takeover
 * and supplies the same native private-path checks on every platform. */
export async function withBrowserAccountState(accountDirectory, operation, { waitMs = 30_000, signal } = {}) {
  signal?.throwIfAborted();
  if (!path.isAbsolute(accountDirectory) || typeof operation !== 'function'
      || !Number.isSafeInteger(waitMs) || waitMs < 1 || waitMs > MAX_LEASE_MS) {
    fail('BROWSER_SESSION_STATE_INVALID', 'The account transaction is invalid.');
  }
  const { prepareVisualLockRoot } = await import('./trelio-visual-bootstrap.mjs');
  const { withMirrorRetentionLock } = await import('./trelio-mirror-retention.mjs');
  const root = path.join(accountDirectory, 'state-control');
  await prepareVisualLockRoot(root);
  let entered = false;
  const result = await withMirrorRetentionLock(root, async () => {
    signal?.throwIfAborted();
    entered = true;
    return operation();
  }, { waitMs, signal });
  if (!entered) fail('BROWSER_SESSION_STATE_BUSY', 'The saved account state is busy.');
  return result;
}

/** Opaque encrypted bytes can be compared without moving provider keys or
 * plaintext into the host. A writer keeps its own base across the whole live
 * session; the transaction lock alone would still permit stale last-writer
 * wins. Callers must retain the conflicting encrypted candidate for recovery. */
export function browserSnapshotRevision(bytes) {
  if (bytes === null) return null;
  if (!Buffer.isBuffer(bytes) && typeof bytes !== 'string') {
    fail('BROWSER_SESSION_STATE_INVALID', 'The encrypted snapshot is invalid.');
  }
  return createHash('sha256').update(bytes).digest('hex');
}

/** Publish only against the exact ciphertext read by this workflow. A late
 * session still saves its encrypted candidate privately, but cannot roll back
 * another session's newer login/logout. Provider callbacks preserve native
 * private-file/AAD/key handling; the generic host never decrypts their data. */
export async function saveBrowserAccountSnapshot({ accountDirectory, revision, bytes, read, write, retain, reconcile }) {
  if (revision !== null && !/^[a-f0-9]{64}$/u.test(revision || '')
      || typeof read !== 'function' || typeof write !== 'function' || typeof retain !== 'function'
      || reconcile !== undefined && typeof reconcile !== 'function') {
    fail('BROWSER_SESSION_STATE_INVALID', 'The snapshot transaction is invalid.');
  }
  const nextRevision = browserSnapshotRevision(bytes);
  return withBrowserAccountState(accountDirectory, async () => {
    const current = await read();
    if (browserSnapshotRevision(current) !== revision) {
      // Only the provider can reconcile its independently versioned critical
      // credential/fence metadata. The host never merges opaque browser state.
      // Reconciliation runs once under this same lock and must retain the
      // current browser snapshot; its own metadata CAS may refuse the write.
      const resolved = reconcile ? await reconcile(current, bytes) : null;
      if (resolved !== null) {
        const resolvedRevision = browserSnapshotRevision(resolved);
        await write(resolved);
        return { published: true, revision: resolvedRevision };
      }
      await retain(bytes);
      return { published: false, revision };
    }
    await write(bytes);
    return { published: true, revision: nextRevision };
  });
}

/** A provider can request one uninterrupted turn, from BEFORE it reads
 * the saved profile through the final stopped snapshot. The detached visual
 * worker advances the very same queue on explicit wait instead. The short
 * account metadata lock remains available to each owner for reads and CAS.
 * No request payload or browser action is queued or retried here. */
export async function acquireBrowserProfileTurn(directory, { deadlineAt, signal, onQueued }) {
  // Detached callers supply their own lease. A missing deadline would leave
  // a live process blocking every subsequent caller without an expiry.
  if (!Number.isSafeInteger(deadlineAt)) fail('BROWSER_SESSION_STATE_INVALID', 'A browser deadline is required.');
  const { updateVisualAccountQueue } = await import('./trelio-visual-session.mjs');
  const { setTimeout: delay } = await import('node:timers/promises');
  const ticket = { id: randomUUID(), deadlineAt };
  let release, notified = false;
  try {
    for (;;) {
      const turn = await updateVisualAccountQueue(directory, ticket, { signal });
      release = turn.release;
      signal?.throwIfAborted();
      const remaining = deadlineAt - Date.now();
      if (remaining <= 0) fail('BROWSER_SESSION_LEASE_EXPIRED', 'Browser-session lease has expired.');
      if (release) return release;
      if (!notified) {
        notified = true;
        await onQueued?.(turn.position);
      }
      // Waiting spends the original lease. The next check is outside both
      // mutexes, so the owner can save and any other waiter can withdraw.
      await delay(Math.min(remaining, 250), undefined, { signal });
    }
  } catch (error) {
    if (release) await release();
    else await updateVisualAccountQueue(directory, ticket, { cancel: true });
    if (error.code === 'lease_expired') fail('BROWSER_SESSION_LEASE_EXPIRED', 'Browser-session lease has expired.');
    throw error;
  }
}

/** Multiple browsers can read one saved version. Even a read-only visit
 * changes Chromium's files. A passive close must leave the base available to
 * a sibling that may still refresh credentials, sign in, or sign out.
 *
 * The account mutex protects only the book-keeping and the existing snapshot
 * CAS. This is not a launch lock. No browser, form, token, or website request
 * passes between owners. Ordinary writers of the SAME revision are ordered
 * at mount, not by native shutdown speed. A second visit can land on a login
 * page and receive fresh cookies while the original is still doing work.
 * Neither that change nor closing last entitles it to replace the account.
 * Both stores still compare the exact original revision before publication.
 *
 * Call join/finish under withBrowserAccountState together with mount/save.
 * A random launch id distinguishes overlapping clients even within one PID.
 * An interrupted browser cannot keep a claim past its original lease. */
export function browserProfilePublication(directory) {
  const file = path.join(directory, 'state-control', 'profile-writers.json');
  let own;
  async function liveWriters() {
    const { readPrivateJsonFile } = await import('./trelio-workspace.mjs');
    const { writers = [] } = await readPrivateJsonFile(file);
    return writers.filter(writer => {
      // An expiring worker can be completing its own graceful save. Keep its
      // position for this transaction only. Other processes still reap it.
      if (writer.id === own?.id) return true;
      if (writer.deadlineAt <= Date.now()) return false;
      if (writer.pid !== process.pid) {
        try { process.kill(writer.pid, 0); }
        catch (error) { if (error.code === 'ESRCH') return false; throw error; }
      }
      return true;
    });
  }
  async function persist(writers) {
    if (!writers.length) return fsp.rm(file, { force: true });
    const { writePrivateJsonFile } = await import('./trelio-workspace.mjs');
    await writePrivateJsonFile(file, { writers });
  }
  // The order is fixed by join() under the account mutex. Never sort by
  // wall-clock time: simultaneous starts and clock corrections are normal.
  function mayPublish(same, change) {
    if (own.login) return true;
    if (same.some(writer => writer.login)) return false;
    // A pure revocation or rotation must fence an older passive reader in
    // either close order. The site can invalidate the previous value at
    // once. Adding a new key or mixing transitions loses this exception.
    if (change === 'removed' || change === 'renewed') return true;
    // A peer may have reaped our entry during graceful browser shutdown.
    // The original launch still knows its position and must pass the same
    // revision check. A newly mounted writer keeps its own position.
    const first = same[0] ?? own;
    if (first.id !== own.id || first.secondary) return false;
    // An uncontested browser can still publish an IndexedDB-only change
    // with no observable cookie delta.
    return Boolean(change) || same.length <= 1;
  }
  async function finish(change) {
    if (!own) return true;
    const writers = await liveWriters();
    const same = writers.filter(writer => writer.revision === own.revision);
    const publish = mayPublish(same, change);
    await persist(writers.filter(writer => writer.id !== own.id));
    own = undefined;
    return publish;
  }
  return {
    async join(revision, deadlineAt, login) {
      const others = (await liveWriters()).filter(writer => writer.id !== own?.id);
      // Record overlap at mount. The original may close passively or hit
      // its deadline before this browser stops. Neither event can turn an
      // already running guest into an independent visit.
      const secondary = others.some(writer => writer.revision === revision);
      own = { id: randomUUID(), pid: process.pid, revision, deadlineAt, login, secondary };
      await persist([...others, own]);
    },
    // An ordinary visit can turn into an explicit sign-in on the same page.
    // Register the intent before input, never during an outstanding OS prompt.
    async login() {
      if (!own || own.login) return;
      await withBrowserAccountState(directory, async () => {
        if (!own) return;
        const writers = await liveWriters();
        own.login = true;
        await persist(writers.map(writer => writer.id === own.id ? { ...writer, login: true } : writer));
      });
    },
    get signingIn() { return own?.login === true; },
    finish,
    async cancel() {
      if (own) await withBrowserAccountState(directory, async () => {
        if (!own) return;
        const writers = await liveWriters();
        // A failed launch is not a completed visit. Pass its original
        // position to the next browser of the same revision, if any.
        const [first, next] = writers.filter(writer => writer.revision === own.revision);
        if (first?.id === own.id && !first.secondary && next) next.secondary = false;
        await persist(writers.filter(writer => writer.id !== own.id));
        own = undefined;
      });
    },
    // Only account removal with all owners excluded may retire all markers.
    remove: () => fsp.rm(file, { force: true }),
  };
}

// Compare only two private observations of the SAME browser. A count or a
// changed digest cannot distinguish a rotated cookie from a new anonymous jar.
// The key includes the partition: a new embedded login at the same domain and
// path does not replace the first party's cookie. Neither the key nor its
// fingerprint belongs in the cross-process writer journal.
export function browserCookieInventory(cookies) {
  return new Map(cookies.map(cookie => {
    const partition = cookie.partitionKey;
    const identity = [cookie.domain.toLowerCase(), cookie.path, cookie.name,
      typeof partition === 'string' ? partition : partition?.topLevelSite ?? null,
      partition?.hasCrossSiteAncestor ?? cookie.hasCrossSiteAncestor ?? null];
    return [browserSnapshotRevision(JSON.stringify(identity)), browserSnapshotRevision(JSON.stringify(cookie))];
  }));
}

// The extension keeps persistent cookies in Chromium. Its private change
// summary can qualify this update only if the session overlay agrees. Mixed
// transitions, in particular dropping the old set and adding guest cookies,
// have no special rights. No cookie observation is proof of authentication.
export function browserCookieTransition(initial, final, nativeChange) {
  let change = nativeChange;
  if (!initial || !final) return change;
  for (const [key, digest] of final) {
    if (!initial.has(key)) return 'changed';
    if (initial.get(key) !== digest) {
      if (change && change !== 'renewed') return 'changed';
      change = 'renewed';
    }
  }
  if (initial.size !== final.size) return change && change !== 'removed' ? 'changed' : 'removed';
  return change;
}

/** Persistent messenger profiles contain native IndexedDB CryptoKeys, so a
 * storageState/cookie export is not an equivalent fork. Reuse the bounded
 * native auth-store archive used by visual sessions, excluding history,
 * downloads, saved passwords and executable cache. Each chat owns its working
 * profile and lock. The account snapshot is copied only while stopped; a late
 * publisher retains its own state without replacing a newer login/logout.
 * A fresh launch uses the account head, so a retained candidate cannot pin the
 * chat to an expired login or resurrect a sign-in after the account logged out.
 * Messenger profiles already have a private, plaintext native-store contract;
 * this API must never be used as a protected-snapshot plaintext fallback. */
export async function prepareParallelBrowserProfile({ profileDirectory, lockPath, environment = process.env, command }) {
  const owner = browserExecutionOwner(environment);
  const binding = owner && readBrowserSessionBinding({ environment, expectedSessionClass: 'messenger-profile' });
  if (![profileDirectory, lockPath].every(value => typeof value === 'string' && path.isAbsolute(value))) {
    fail('BROWSER_SESSION_STATE_INVALID', 'The persistent profile is invalid.');
  }
  // Both identified and legacy invocations address this same account.
  // Derive the journal key from the canonical profile, never a chat fork.
  const root = path.join(path.dirname(profileDirectory), 'parallel-profiles', createHash('sha256').update(profileDirectory).digest('hex'));
  if (!owner) return { accountDirectory: root, profileDirectory, lockPath, publish: async () => {} };
  const { prepareVisualPrivateDirectory, validateWindowsVisualLaunchRoot, windowsVisualLaunchRoot } = await import('./trelio-visual-bootstrap.mjs');
  const { privateJsonFileByteLength, readPrivateJsonFile, writePrivateJsonFile } = await import('./trelio-workspace.mjs');
  const { MAX_ENCODED_BROWSER_PROFILE_BYTES, snapshotVisualProfile, restoreVisualProfile, profileJsonError } = await import('./trelio-visual-profile.mjs');
  const emptyRecord = { schemaVersion: 1, snapshot: { schemaVersion: 2, profile: '' } };
  // The private journal adds only its fixed JSON framing to the shared archive.
  const recordBounds = { maximumBytes: MAX_ENCODED_BROWSER_PROFILE_BYTES + privateJsonFileByteLength(emptyRecord) };
  await prepareVisualPrivateDirectory(root);
  const own = path.join(root, 'sessions', owner);
  let profile = path.join(own, 'profile');
  if (process.platform === 'win32') {
    // Chromium opens files below the SQLite path, including the network
    // migration marker. These can exceed Win32 MAX_PATH even when Node can
    // copy the entire archive and open its database file. Use the same short
    // per-user root as the visual worker. Hash both the account and owner
    // through their directory so different chats still get distinct profiles.
    const name = 'm-' + createHash('sha256').update(own).digest('hex').slice(0, 32);
    const launchRoot = validateWindowsVisualLaunchRoot(windowsVisualLaunchRoot(), name);
    await prepareVisualPrivateDirectory(launchRoot);
    profile = path.join(launchRoot, name);
  }
  // Validate the private parent before the outer browser lock uses it. The
  // account mutex also serializes Windows ACL hardening for concurrent callers.
  await withBrowserAccountState(root, () => prepareVisualPrivateDirectory(own));
  const publication = browserProfilePublication(root);
  // A signed CLI may use native IndexedDB keys rather than website cookies.
  // Its explicit command is meaningful even if the user closed the window.
  const login = ['login', 'setup', 'logout'].includes(command);
  const head = path.join(root, 'current.json'), base = path.join(own, 'base.json');
  const readHead = async () => {
    const value = await readPrivateJsonFile(head, recordBounds).catch(profileJsonError);
    if (!Object.keys(value).length) return null;
    if (Object.keys(value).sort().join() !== 'schemaVersion,snapshot' || value.schemaVersion !== 1
        || value.snapshot?.schemaVersion !== 2 || typeof value.snapshot.profile !== 'string') {
      fail('BROWSER_SESSION_STATE_INVALID', 'The saved profile snapshot is invalid.');
    }
    return value;
  };
  const initialize = () => withBrowserAccountState(root, async () => {
    const existing = await fsp.lstat(profile).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (existing) {
      await prepareVisualPrivateDirectory(profile);
      const previous = await readPrivateJsonFile(base, { maximumBytes: 1024 });
      if (!Object.hasOwn(previous, 'revision') || previous.revision !== null && !/^[a-f0-9]{64}$/u.test(previous.revision)) {
        fail('BROWSER_SESSION_STATE_INVALID', 'The profile fork is incomplete.');
      }
      await publication.join(previous.revision, binding.deadlineAt, login);
      return;
    }
    const current = await readHead();
    let snapshot = current?.snapshot;
    if (!current) {
      // The legacy canonical profile may still be used by an older process.
      // Acquire its existing profile lock before reading native databases.
      // A busy/unknown legacy owner is never copied or stopped automatically.
      await prepareVisualPrivateDirectory(path.dirname(lockPath));
      snapshot = await withExclusiveProfileLock(lockPath, 'Browser', () => snapshotVisualProfile(profileDirectory));
    }
    // Keep staging on the target volume. The account archive and its CAS
    // remain in their original owner directories even if Windows launches
    // Chromium from a different drive.
    const staging = path.join(path.dirname(profile), `profile-${randomUUID()}.partial`);
    await restoreVisualProfile(snapshot, staging);
    // Pin the exact source before making the working profile visible. A
    // stopped conflicting candidate is evidence only and never a launch base.
    const revision = current ? browserSnapshotRevision(JSON.stringify(current)) : null;
    await writePrivateJsonFile(base, { revision });
    await fsp.rename(staging, profile);
    await publication.join(revision, binding.deadlineAt, login);
  });
  // The actual browser lock covers both restore and publish. Taking the head
  // before acquiring that lock could stage stale state while another operation
  // was still closing, even though its login had been saved by launch time.
  return {
    accountDirectory: root,
    profileDirectory: profile,
    lockPath: path.join(own, 'browser.lock'),
    initialize,
    cancel: publication.cancel,
    publish: async (change = false) => {
      // Caller must have joined BrowserContext.close/native process shutdown.
      // Capture stays outside the account metadata mutex; only this chat can
      // hold its own profile lock.
      const candidate = { schemaVersion: 1, snapshot: await snapshotVisualProfile(profile) };
      await withBrowserAccountState(root, async () => {
        const expected = await readPrivateJsonFile(base, { maximumBytes: 1024 });
        const current = await readHead();
        const revision = current ? browserSnapshotRevision(JSON.stringify(current)) : null;
        const publish = await publication.finish(change);
        const destination = publish && expected.revision === revision ? head : path.join(own, 'snapshot.json');
        await writePrivateJsonFile(destination, candidate, recordBounds).catch(profileJsonError);
      });
      // Only the stopped, durably saved private working copy is disposable.
      // Immutable auth data survives in the bounded candidate/common archive;
      // browser cache/history does not accumulate for every old chat.
      await fsp.rm(profile, { recursive: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

/** A protocol device cannot be cloned like an ephemeral browser context. Keep
 * one native provider service, but give every chat its own logical lease.
 * Explicit, target-bound provider operations are serialized before dispatch;
 * closing a logical lease stops the service only after its last owner leaves.
 * Persist a closing fence BEFORE that one stop. Lost stop results are resolved
 * by status only, never by replay or a replacement connection. */
export async function withSharedAccountService({ accountDirectory, environment = process.env,
  operation, sessionId, start, dispatch, changesState = false, requiresFreshObservation = false,
  observesResult = () => false, waitMs = MAX_LEASE_MS }) {
  const owner = browserExecutionOwner(environment);
  if (!owner) return operation === 'start' ? start() : dispatch(operation, sessionId);
  if (!['start', 'status', 'stop', 'request'].includes(operation) || typeof start !== 'function' || typeof dispatch !== 'function'
      || typeof changesState !== 'boolean' || typeof requiresFreshObservation !== 'boolean' || typeof observesResult !== 'function') {
    fail('BROWSER_SESSION_STATE_INVALID', 'The shared service operation is invalid.');
  }
  const { readPrivateJsonFile, writePrivateJsonFile } = await import('./trelio-workspace.mjs');
  const file = path.join(accountDirectory, 'service-sessions.json');
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu;
  const mapped = (result, logical) => ({ ...result,
    ...(Object.hasOwn(result, 'sessionId') ? { sessionId: logical } : {}),
    ...(result.continuation?.arguments ? { continuation: { ...result.continuation,
      arguments: result.continuation.arguments.map((value, index, args) => args[index - 1] === '--session' ? logical : value) } } : {}),
  });
  return withBrowserAccountState(accountDirectory, async () => {
    let state = await readPrivateJsonFile(file, { maximumBytes: 65536 });
    if (Object.keys(state).length && (Object.keys(state).sort().join() !== 'expiresAt,generation,owners,schemaVersion,serviceId'
        || state.schemaVersion !== 2 || !uuid.test(state.serviceId) || !Number.isSafeInteger(state.expiresAt)
        || !Number.isSafeInteger(state.generation) || state.generation < 0
        || !state.owners || Array.isArray(state.owners) || Object.keys(state.owners).length > 64
        || Object.entries(state.owners).some(([key, value]) => !/^[a-f0-9]{64}$/u.test(key)
          || !value || typeof value !== 'object' || Array.isArray(value)
          || Object.keys(value).sort().join() !== 'observedGeneration,phase,sessionId' || !uuid.test(value.sessionId)
          || !Number.isSafeInteger(value.observedGeneration) || value.observedGeneration < -1 || value.observedGeneration > state.generation
          || !['active', 'closing', 'closed'].includes(value.phase)))) {
      fail('BROWSER_SESSION_STATE_INVALID', 'The shared service state is invalid.');
    }
    const persist = () => writePrivateJsonFile(file, state);
    let entry = state.owners?.[owner];
    if (operation === 'start') {
      if (Object.values(state.owners || {}).some(value => value.phase === 'closing')) {
        const current = await dispatch('status', state.serviceId);
        if (current.phase !== 'closed') fail('BROWSER_SESSION_STATE_BUSY', 'The previous service shutdown is unresolved.');
        for (const previous of Object.values(state.owners)) previous.phase = 'closed';
        await persist();
      }
      const result = await start();
      if (!uuid.test(result.sessionId || '') || !Number.isSafeInteger(result.expiresAt) || result.phase === 'closed'
          || typeof result.reused !== 'boolean') {
        fail('BROWSER_SESSION_STATE_INVALID', 'The shared service did not return a live lease.');
      }
      // A pre-upgrade/unbound owner may already hold this native service.
      // Adopting its ID would make our last logical stop kill that other chat.
      // Only a fresh native creation or this exact registered service may join;
      // a refusal does not stop/restart the native service or infer its owner.
      if (result.reused && state.serviceId !== result.sessionId) {
        fail('BROWSER_SESSION_UNREGISTERED_SERVICE', 'The existing native service belongs to an unregistered workflow. Close it in its original chat before starting a managed lease.');
      }
      if (state.serviceId !== result.sessionId) state = { schemaVersion: 2, serviceId: result.sessionId, expiresAt: result.expiresAt, generation: 0, owners: {} };
      entry = state.owners[owner];
      if (!entry || entry.phase !== 'active') {
        // Closed receipts may be pruned; active/uncertain leases are never
        // evicted to create room or to permit a new provider connection.
        for (const [key, value] of Object.entries(state.owners)) if (Object.keys(state.owners).length >= 64 && value.phase === 'closed') delete state.owners[key];
        if (Object.keys(state.owners).length >= 64) fail('BROWSER_SESSION_STATE_BUSY', 'The service owner limit is reached.');
        entry = state.owners[owner] = { sessionId: randomUUID(), phase: 'active', observedGeneration: -1 };
      }
      if (observesResult(result)) entry.observedGeneration = state.generation;
      await persist();
      return mapped({ ...result, expiresAt: state.expiresAt }, entry.sessionId);
    }
    if (operation === 'status' && sessionId === undefined) sessionId = entry?.sessionId;
    if (!entry || entry.sessionId !== sessionId) fail('BROWSER_SESSION_OWNER_INVALID', 'This chat does not own the requested service lease.');
    if (entry.phase === 'closed') {
      if (!['status', 'stop'].includes(operation)) fail('BROWSER_SESSION_LEASE_EXPIRED', 'The logical service lease is closed.');
      return { phase: 'closed', sessionId, expiresAt: state.expiresAt };
    }
    if (entry.phase === 'closing') {
      const current = await dispatch('status', state.serviceId);
      if (current.phase === 'closed') { entry.phase = 'closed'; await persist(); }
      return { phase: entry.phase, sessionId, expiresAt: state.expiresAt };
    }
    if (operation === 'stop') {
      if (Object.entries(state.owners).some(([key, value]) => key !== owner && value.phase === 'active')) {
        entry.phase = 'closed'; await persist();
        return { phase: 'closed', sessionId, expiresAt: state.expiresAt, sharedServiceActive: true };
      }
      entry.phase = 'closing'; await persist();
      const result = await dispatch('stop', state.serviceId);
      if (result.phase === 'closed') { entry.phase = 'closed'; await persist(); }
      return mapped(result, sessionId);
    }
    // A second workflow may have changed a physical screen after this chat's
    // last image. Refuse coordinate input before dispatch, requiring a fresh
    // observation of the SAME service. Reserve generation before input so an
    // unknown result also invalidates every stale sibling frame.
    if (requiresFreshObservation && entry.observedGeneration !== state.generation) {
      fail('BROWSER_SESSION_OBSERVATION_STALE', 'Another workflow changed this resource; obtain a fresh observation.');
    }
    if (changesState) {
      if (state.generation === Number.MAX_SAFE_INTEGER) fail('BROWSER_SESSION_STATE_INVALID', 'The resource generation limit is reached.');
      state.generation++; await persist();
    }
    const result = await dispatch(operation, state.serviceId);
    if (observesResult(result)) { entry.observedGeneration = state.generation; await persist(); }
    return mapped(result, sessionId);
  }, { waitMs });
}

export class BrowserSessionError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = "BrowserSessionError";
    this.code = code;
    this.details = details;
  }
}

// An adapter can project this refusal without copying Playwright messages,
// paths, or arbitrary properties from a thrown value. Only a host-produced
// error carries the brand and all outbound text is rebuilt from constants.
class BrowserProfileLimitError extends BrowserSessionError {
  constructor() {
    super(BROWSER_PROFILE_LIMIT_ERROR, BROWSER_PROFILE_LIMIT_HELP);
  }
}
export const browserProfileTooLarge = () => new BrowserProfileLimitError();
export function browserProfileFailure(error) {
  if (error instanceof BrowserProfileLimitError) {
    return { code: BROWSER_PROFILE_LIMIT_ERROR, message: BROWSER_PROFILE_LIMIT_HELP };
  }
}

const fail = (code, message, details) => {
  throw new BrowserSessionError(code, message, details);
};

const privateDirectory = (directory) => {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") fs.chmodSync(directory, 0o700);
  return directory;
};

const privateJson = (file, value) => {
  privateDirectory(path.dirname(file));
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  if (process.platform !== "win32") fs.chmodSync(temporary, 0o600);
  fs.renameSync(temporary, file);
};

export const browserConfigHome = (environment = process.env) => {
  if (environment.TRELIO_CONFIG_HOME) return path.resolve(environment.TRELIO_CONFIG_HOME);
  if (process.platform === "win32") {
    return path.join(environment.LOCALAPPDATA || os.homedir(), "Trelio");
  }
  return path.join(os.homedir(), ".config", "trelio");
};

export const browserCacheHome = (environment = process.env) => {
  if (environment.TRELIO_CACHE_HOME) return path.resolve(environment.TRELIO_CACHE_HOME);
  if (process.platform === "win32") {
    return path.join(environment.LOCALAPPDATA || os.homedir(), "Trelio", "cache");
  }
  return path.join(os.homedir(), ".cache", "trelio");
};

export const browserRuntimeRoot = (environment = process.env) => path.join(
  browserCacheHome(environment),
  "browser-session",
  `playwright-${PLAYWRIGHT_VERSION}`,
);

const exactObjectKeys = (value, expected) => (
  value
  && typeof value === "object"
  && !Array.isArray(value)
  && Object.keys(value).every((key) => expected.has(key))
);

export const readBrowserSessionBinding = ({
  environment = process.env,
  expectedSessionClass = null,
} = {}) => {
  let policy;
  try {
    policy = JSON.parse(String(environment.TRELIO_BROWSER_SESSION_POLICY_JSON || ""));
  } catch {
    fail("BROWSER_SESSION_HOST_BINDING_REQUIRED", "Trusted browser-session policy is missing.");
  }
  if (!exactObjectKeys(policy, new Set([
    "apiVersion",
    "leaseMs",
    "manualAssist",
    "sessionClass",
  ]))) {
    fail("BROWSER_SESSION_POLICY_INVALID", "Browser-session policy contains unsupported fields.");
  }
  if (
    policy.apiVersion !== BROWSER_SESSION_API_VERSION
    || !SESSION_CLASSES.has(policy.sessionClass)
    || !Number.isInteger(policy.leaseMs)
    || policy.leaseMs < 60_000
    || policy.leaseMs > MAX_LEASE_MS
    || typeof policy.manualAssist !== "boolean"
  ) {
    fail("BROWSER_SESSION_POLICY_INVALID", "Browser-session policy is invalid.");
  }
  if (expectedSessionClass && policy.sessionClass !== expectedSessionClass) {
    fail(
      "BROWSER_SESSION_CLASS_MISMATCH",
      `Browser-session class ${policy.sessionClass} cannot be used as ${expectedSessionClass}.`,
    );
  }
  const startedAt = Number(environment.TRELIO_BROWSER_SESSION_STARTED_AT);
  const deadlineAt = Number(environment.TRELIO_BROWSER_SESSION_DEADLINE_AT);
  if (
    !Number.isSafeInteger(startedAt)
    || !Number.isSafeInteger(deadlineAt)
    || deadlineAt !== startedAt + policy.leaseMs
  ) {
    fail("BROWSER_SESSION_HOST_BINDING_REQUIRED", "Browser-session deadline is not host-bound.");
  }
  const remainingMs = deadlineAt - Date.now();
  if (remainingMs <= 0) {
    fail("BROWSER_SESSION_LEASE_EXPIRED", "Browser-session lease has expired.");
  }
  return Object.freeze({ ...policy, startedAt, deadlineAt, remainingMs });
};

export const assertManualAssistAllowed = (options = {}) => {
  const binding = readBrowserSessionBinding(options);
  if (!binding.manualAssist) {
    fail("BROWSER_SESSION_MANUAL_ASSIST_DISABLED", "This skill does not permit manual browser assist.");
  }
  return binding;
};

const environmentValue = (environment, name, platform = process.platform) => {
  const exact = environment[name];
  if (exact !== undefined) return exact;
  if (platform !== "win32") return undefined;
  const key = Object.keys(environment).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key ? environment[key] : undefined;
};

const reducedDesktopUserAgentPlatforms = {
  darwin: "Macintosh; Intel Mac OS X 10_15_7",
  linux: "X11; Linux x86_64",
  win32: "Windows NT 10.0; Win64; x64",
};

/** Match Chromium's desktop UA reduction using the actual selected browser
 * major. A launch switch applies to the first request, redirects and workers
 * as well as navigator.userAgent, independent of debugger attachment timing. */
export function chromiumHeadlessUserAgentSwitch(version, { platform = process.platform, edge = false } = {}) {
  const major = /^(\d{1,4})\.\d+\.\d+\.\d+$/u.exec(version || "")?.[1];
  if (!major || !Object.hasOwn(reducedDesktopUserAgentPlatforms, platform)) return null;
  const reducedVersion = `${major}.0.0.0`;
  return `--user-agent=Mozilla/5.0 (${reducedDesktopUserAgentPlatforms[platform]}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${reducedVersion} Safari/537.36${edge ? ` Edg/${reducedVersion}` : ""}`;
}

const execFileAsync = promisify(execFile);

/** Only the already selected system binary supplies its public version.
 * Windows GUI binaries do not reliably write --version to stdout, so use the
 * OS file metadata reader there. An unreadable version keeps the browser's
 * own UA rather than inventing a version or blocking a previously usable browser. */
export async function systemChromiumHeadlessUserAgentSwitch(executable, {
  platform = process.platform, environment = process.env, signal, timeout = 30_000,
} = {}) {
  const pathApi = platform === "win32" ? path.win32 : path;
  if (!pathApi.isAbsolute(executable)) return null;
  const edge = /^(?:msedge(?:\.exe)?|Microsoft Edge|microsoft-edge(?:-stable)?)$/iu.test(pathApi.basename(executable));
  const options = { timeout, maxBuffer: 2048, windowsHide: true, signal };
  try {
    let version;
    if (platform === "win32") {
      const systemRoot = environmentValue(environment, "SystemRoot", platform);
      if (!/^[A-Za-z]:\\/u.test(systemRoot || "")) return null;
      const reader = path.win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      const command = "[Console]::Write([Diagnostics.FileVersionInfo]::GetVersionInfo($env:TRELIO_BROWSER_VERSION_FILE).ProductVersion)";
      const { stdout } = await execFileAsync(reader, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command], {
        ...options,
        env: { SystemRoot: systemRoot, TRELIO_BROWSER_VERSION_FILE: executable },
      });
      version = stdout.trim();
    } else {
      // Some distro launchers are shell scripts and need core utilities.
      // Inherit only HOME, never the signed skill's process-only bindings.
      const { stdout } = await execFileAsync(executable, ["--version"], {
        ...options,
        env: { HOME: environment.HOME, PATH: "/usr/bin:/bin", LANG: "C" },
      });
      version = /\b(?:Chromium|Google Chrome(?: for Testing)?|Microsoft Edge)\s+(\d+\.\d+\.\d+\.\d+)\b/u.exec(stdout)?.[1];
    }
    return chromiumHeadlessUserAgentSwitch(version, { platform, edge });
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}

export const browserExecutableCandidates = ({
  platform = process.platform,
  environment = process.env,
} = {}) => {
  const pathApi = platform === "win32" ? path.win32 : path;
  if (platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ];
  }
  if (platform === "win32") {
    return [
      pathApi.join(
        environmentValue(environment, "PROGRAMFILES") || "C:\\Program Files",
        "Google", "Chrome", "Application", "chrome.exe",
      ),
      pathApi.join(
        environmentValue(environment, "LOCALAPPDATA") || "",
        "Google", "Chrome", "Application", "chrome.exe",
      ),
      pathApi.join(
        environmentValue(environment, "PROGRAMFILES") || "C:\\Program Files",
        "Microsoft", "Edge", "Application", "msedge.exe",
      ),
      pathApi.join(
        environmentValue(environment, "PROGRAMFILES(X86)") || "C:\\Program Files (x86)",
        "Microsoft", "Edge", "Application", "msedge.exe",
      ),
      pathApi.join(
        environmentValue(environment, "LOCALAPPDATA") || "",
        "Microsoft", "Edge", "Application", "msedge.exe",
      ),
    ];
  }
  return [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
};

export const defaultBrowserExecutable = ({
  platform = process.platform,
  environment = process.env,
  exists = fs.existsSync,
} = {}) => {
  const candidates = browserExecutableCandidates({ platform, environment });
  return candidates.find((candidate) => candidate && exists(candidate)) || candidates[0];
};

export const npmCliCandidates = ({
  platform = process.platform,
  nodeExecutable = process.execPath,
  environment = process.env,
} = {}) => {
  const pathApi = platform === "win32" ? path.win32 : path;
  const executableDirectory = pathApi.dirname(pathApi.resolve(nodeExecutable));
  const pathDirectories = String(environmentValue(environment, "PATH", platform) || "")
    .split(pathApi.delimiter)
    .map((entry) => entry.trim())
    .filter((entry) => entry && pathApi.isAbsolute(entry));
  // A desktop's bundled Node is independent of the official standalone
  // installation. Signed skills deliberately lose arbitrary PATH entries,
  // including Program Files\nodejs, so that PATH must stay sanitized rather
  // than being broadened just to make npm discoverable. Inspect only these
  // fixed installer layouts, including the native 64-bit root of a 32-bit
  // process. OS variable names are case-insensitive; relative roots never
  // become a cwd/workspace-based executable candidate.
  const windowsNodeDirectories = platform === "win32"
    ? [
      environmentValue(environment, "PROGRAMW6432", platform)
        || environmentValue(environment, "PROGRAMFILES", platform) || "C:\\Program Files",
      environmentValue(environment, "PROGRAMFILES", platform) || "C:\\Program Files",
      environmentValue(environment, "PROGRAMFILES(X86)", platform) || "C:\\Program Files (x86)",
    ].filter((root) => pathApi.isAbsolute(root) && /^[A-Za-z]:[\\/]/u.test(root))
      .map((root) => pathApi.join(root, "nodejs"))
    : [];
  const homeDirectory = String(environmentValue(environment, "HOME") || os.homedir());
  const npmDirectories = [...new Set([
    ...pathDirectories,
    platform !== "win32" && path.isAbsolute(homeDirectory)
      ? path.join(homeDirectory, ".local", "bin")
      : null,
  ].filter(Boolean))];
  const ambient = environmentValue(environment, "npm_execpath", platform);
  return [...new Set([
    ambient && pathApi.isAbsolute(ambient) ? ambient : null,
    pathApi.join(executableDirectory, "node_modules", "npm", "bin", "npm-cli.js"),
    pathApi.resolve(executableDirectory, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
    ...npmDirectories.flatMap((directory) => [
      pathApi.join(directory, "node_modules", "npm", "bin", "npm-cli.js"),
      // Desktop hosts may run skills with their own Node executable while the
      // user's standalone Node/npm bin is omitted from the sanitized PATH.
      // Official Unix installers place npm under ../lib and expose an `npm`
      // symlink from bin; resolve both forms to the JavaScript entrypoint so we
      // keep shell:false and never execute npm, npm.cmd or another wrapper.
      pathApi.resolve(directory, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
      pathApi.join(directory, "npm"),
      pathApi.join(directory, "npm-cli.js"),
    ]),
    // The Windows installer has one npm layout. Do not extend its fixed-root
    // fallback to unrelated lib directories or command-wrapper locations.
    ...windowsNodeDirectories.map((directory) => (
      pathApi.join(directory, "node_modules", "npm", "bin", "npm-cli.js")
    )),
  ].filter(Boolean))];
};

export const resolveNpmInvocation = ({
  platform = process.platform,
  nodeExecutable = process.execPath,
  environment = process.env,
  realpath = fs.realpathSync,
  exists = fs.existsSync,
} = {}) => {
  const pathApi = platform === "win32" ? path.win32 : path;
  for (const candidate of npmCliCandidates({ platform, nodeExecutable, environment })) {
    if (!exists(candidate)) continue;
    try {
      const resolved = realpath(candidate);
      if (pathApi.isAbsolute(resolved) && pathApi.basename(resolved).toLowerCase() === "npm-cli.js") {
        return { executable: nodeExecutable, npmCliPath: resolved };
      }
    } catch {
      // A broken candidate is not authority to execute another shell wrapper.
    }
  }
  fail(
    "BROWSER_SESSION_NPM_REQUIRED",
    "Standalone Node.js with npm-cli.js is required to install the browser runtime.",
  );
};

const safePath = (value) => value ? path.basename(String(value)) : null;
const safeChildCode = (error) => {
  const code = error && typeof error === "object" ? error.code : null;
  return typeof code === "string" && /^[A-Z0-9_]{1,64}$/u.test(code) ? code : null;
};
const replaceAllCaseInsensitive = (value, needle, replacement) => {
  if (!needle) return value;
  const lowerValue = value.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  let cursor = 0;
  let result = "";
  while (true) {
    const index = lowerValue.indexOf(lowerNeedle, cursor);
    if (index === -1) return result + value.slice(cursor);
    result += value.slice(cursor, index) + replacement;
    cursor = index + needle.length;
  }
};

const sanitizedOutput = (value) => {
  // npm failures are useful for diagnosis, but its output can contain the
  // local account path, registry basic auth or token-shaped config values.
  // Keep a bounded single-line diagnostic while removing those identities.
  let sanitized = replaceAllCaseInsensitive(
    String(value || "").replaceAll("\u0000", ""),
    os.homedir(),
    "<home>",
  );
  sanitized = sanitized
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^/@\s]+)@/giu, "$1<redacted>@")
    .replace(/((?:_authToken|authToken|password|token)\s*[=:]\s*)[^\s]+/giu, "$1<redacted>")
    .replace(/([?&](?:access_token|auth|password|token)=)[^&\s]+/giu, "$1<redacted>")
    .replace(/[\r\n\t]+/gu, " ");
  return sliceUtf16CodePoints(sanitized, 0, 2_000);
};

const vendor = 'https://registry.npmjs.org';
const mirror = FIPPO_SERVICE_ORIGIN + '/media/dependency-artifacts';
const transportCodes = new Set(['ECONNREFUSED', 'ECONNRESET', 'EAI_AGAIN', 'ENETUNREACH',
  'ENOTFOUND', 'ETIMEDOUT', 'EHOSTUNREACH', 'E408', 'E429', 'E500', 'E502', 'E503', 'E504']);

export function playwrightNpmFiles() {
  const pkg = {name: 'trelio-playwright-runtime', version: '1.0.0', private: true,
    dependencies: {'playwright-core': PLAYWRIGHT_VERSION}};
  const lock = {name: pkg.name, version: pkg.version, lockfileVersion: 3, requires: true,
    packages: {'': {name: pkg.name, version: pkg.version, dependencies: pkg.dependencies},
      'node_modules/playwright-core': {version: PLAYWRIGHT_VERSION,
        resolved: `${vendor}/playwright-core/-/playwright-core-${PLAYWRIGHT_VERSION}.tgz`,
        integrity: 'sha512-9bW6zvX/m0lEbgTKJ6YppOKx8H3VOPBMOCFh2irXFOT4BbHgrx5hPjwJYLT40Lu+4qtD36qKc/Hn56StUW57IA==',
        license: 'Apache-2.0', bin: {'playwright-core': 'cli.js'}, engines: {node: '>=18'}}}};
  return {packageJson: JSON.stringify(pkg), packageLock: JSON.stringify(lock)};
}

export function mirrorNpmLock(lock) {
  if (lock.lockfileVersion !== 3 || !lock.packages?.['']) throw Error('NPM_MIRROR_INVALID_LOCK');
  const packages = structuredClone(lock.packages);
  for (const [name, pkg] of Object.entries(packages)) {
    if (!name) continue;
    const url = new URL(pkg.resolved);
    const artifact = url.pathname.split('/').at(-1);
    const hash = /^sha512-([A-Za-z0-9+/]{86}==)$/u.exec(pkg.integrity)?.[1];
    if (url.origin !== vendor || url.username || url.password || url.search || url.hash
      || !/^[a-zA-Z0-9._+-]+\.tgz$/u.test(artifact) || !hash) throw Error('NPM_MIRROR_INVALID_LOCK');
    const digest = Buffer.from(hash, 'base64');
    if (digest.toString('base64') !== hash) throw Error('NPM_MIRROR_INVALID_LOCK');
    // Keep integrity, versions, optional flags and platform predicates intact.
    // npm ci will fetch only selected tarballs and verify the original SRI.
    pkg.resolved = `${mirror}/npm/sha512/${digest.toString('hex')}/${encodeURIComponent(artifact)}`;
  }
  return {...lock, packages};
}

export function npmRegistryUnavailable(error) {
  if (!Number.isInteger(error.status) || error.signal || error.error) return false;
  const stderr = String(error.stderr ?? '');
  if (/integrity|certificate|\bE(?:401|403)\b/iu.test(stderr)) return false;
  const match = /^npm (?:error|ERR!) code (\S+)\s*$/mu.exec(stderr);
  return transportCodes.has(match?.[1]) && /https:\/\/registry\.npmjs\.org\//u.test(stderr);
}

export function lockedNpmArguments(root) {
  // Both installers already start npm in the directory containing the signed
  // lockfile. In npm 11.19.1, an absolute --prefix through a symlink can
  // make npm treat that project as a missing lockfile entry (EUSAGE).
  return ['ci', '--ignore-scripts', '--no-audit', '--no-fund',
    '--registry', vendor, '--cache', path.join(root, '.npm-cache'), '--userconfig',
    path.join(root, '.trelio-empty.npmrc'), '--fetch-retries=1', '--fetch-retry-mintimeout=1000',
    '--fetch-retry-maxtimeout=1000', '--fetch-timeout=30000'];
}

export const bootstrapPlaywright = ({
  root = browserRuntimeRoot(),
  spawn = spawnSync,
  npmInvocation = undefined,
} = {}) => {
  privateDirectory(root);
  try {
    fs.accessSync(root, fs.constants.R_OK | fs.constants.W_OK);
  } catch (error) {
    fail("BROWSER_SESSION_RUNTIME_UNWRITABLE", "Browser runtime directory is not writable.", {
      path: safePath(root),
      errorCode: safeChildCode(error),
    });
  }
  const {packageJson, packageLock} = playwrightNpmFiles();
  privateJson(path.join(root, 'package.json'), JSON.parse(packageJson));
  const lockPath = path.join(root, 'package-lock.json');
  const lock = JSON.parse(packageLock);
  privateJson(lockPath, lock);
  const npmConfig = path.join(root, '.trelio-empty.npmrc');
  fs.closeSync(fs.openSync(npmConfig, 'a', 0o600));
  const invocation = npmInvocation || resolveNpmInvocation();
  const argv = lockedNpmArguments(root);
  const deadline = performance.now() + 120000;
  const attempt = timeout => {
    try {
      return spawn(invocation.executable, [invocation.npmCliPath, ...argv], {
        cwd: root, env: nodeChildEnvironment(process.env, invocation.executable), encoding: 'utf8',
        shell: false, stdio: ['ignore', 'pipe', 'pipe'], timeout, maxBuffer: 256 * 1024, windowsHide: true,
      });
    } catch (error) {
      return {status: null, signal: null, stdout: '', stderr: '', error};
    }
  };
  // A public registry fetch can use two 30-second attempts and the existing
  // backoff. The fallback still gets only the remainder of the total budget.
  let result = attempt(75_000);
  const remaining = Math.floor(deadline - performance.now());
  if (npmRegistryUnavailable(result) && remaining > 0) {
    // npm verifies the same locked tarball after switching its download URL.
    // This retry occurs only after the previous child has definitively exited.
    privateJson(lockPath, mirrorNpmLock(lock));
    try { result = attempt(remaining); }
    finally { privateJson(lockPath, lock); }
  }
  if (result.status !== 0) {
    fail("BROWSER_SESSION_BOOTSTRAP_FAILED", "Cannot install the browser runtime: npm failed.", {
      npmExecutable: safePath(invocation.executable),
      npmCliPath: safePath(invocation.npmCliPath),
      errorCode: safeChildCode(result.error),
      signal: result.signal || null,
      status: Number.isInteger(result.status) ? result.status : null,
      stdout: sanitizedOutput(result.stdout),
      stderr: sanitizedOutput(result.stderr),
    });
  }
  const installedPackage = path.join(root, "node_modules", "playwright-core", "package.json");
  let installedVersion = null;
  try {
    installedVersion = JSON.parse(fs.readFileSync(installedPackage, "utf8")).version;
  } catch {
    installedVersion = null;
  }
  if (installedVersion !== PLAYWRIGHT_VERSION) {
    fail(
      "BROWSER_SESSION_BOOTSTRAP_INCOMPLETE",
      "npm completed without the pinned Playwright package.",
      { expectedPlaywrightVersion: PLAYWRIGHT_VERSION, installedPlaywrightVersion: installedVersion },
    );
  }
  return {
    runtimeReady: true,
    runtimeRoot: root,
    playwrightVersion: installedVersion,
    npmExecutable: safePath(invocation.executable),
    npmCliPath: safePath(invocation.npmCliPath),
  };
};

export const loadPlaywright = ({ root = browserRuntimeRoot() } = {}) => {
  try {
    return require(require.resolve("playwright-core", { paths: [root] }));
  } catch {
    fail(
      "BROWSER_SESSION_BOOTSTRAP_REQUIRED",
      "Browser runtime is unavailable. Run the skill bootstrap command first.",
    );
  }
};

/**
 * Return the provider-neutral runtime state used by skill `doctor` commands.
 * A provider must not inspect its former private Playwright tree after
 * bootstrap moved installation into the shared host-owned runtime root.
 */
export const inspectBrowserRuntime = ({ root = browserRuntimeRoot() } = {}) => {
  let playwrightPath = null;
  let installedVersion = null;
  try {
    playwrightPath = require.resolve("playwright-core", { paths: [root] });
    installedVersion = JSON.parse(fs.readFileSync(
      path.join(root, "node_modules", "playwright-core", "package.json"),
      "utf8",
    )).version;
  } catch {
    playwrightPath = null;
    installedVersion = null;
  }
  return {
    runtimeReady: Boolean(playwrightPath) && installedVersion === PLAYWRIGHT_VERSION,
    runtimeRoot: root,
    playwrightPath,
    playwrightVersion: installedVersion,
  };
};

const withExclusiveProfileLock = async (lock, label, callback) => {
  privateDirectory(path.dirname(lock));
  try {
    fs.mkdirSync(lock, { mode: 0o700 });
    fs.writeFileSync(path.join(lock, "pid"), String(process.pid), { mode: 0o600 });
  } catch {
    const pidFile = path.join(lock, "pid");
    const pid = Number(fs.existsSync(pidFile) ? fs.readFileSync(pidFile, "utf8") : 0);
    let alive = false;
    if (Number.isInteger(pid) && pid > 0) {
      try { process.kill(pid, 0); alive = true; } catch { alive = false; }
    }
    if (alive) fail("BROWSER_SESSION_PROFILE_BUSY", `${label} profile is already in use.`);
    fs.rmSync(lock, { recursive: true, force: true });
    fs.mkdirSync(lock, { mode: 0o700 });
    fs.writeFileSync(path.join(lock, "pid"), String(process.pid), { mode: 0o600 });
  }
  try {
    return await callback();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
};

/**
 * Persistent Playwright normally opens about:blank and waits for that page
 * before returning. Removing just the URL hangs launch; minimizing afterwards
 * has already activated Chrome. Its public ignoreDefaultArgs=true option lets
 * the host start with no window and install provider guards before creating
 * the first tab. Background headed mode creates that tab inactive via CDP.
 * Keep this reviewed launch policy here, rather than in each provider. These
 * switches preserve the relevant pinned Playwright 1.60 defaults (no extensions,
 * sync, startup network, background throttling or OS credential prompts). No
 * private Playwright fields, debug TCP endpoint or OS focus restoration is used.
 */
export const backgroundPersistentLaunchOptions = (profileDirectory, launchArguments = [], { headed = true } = {}) => {
  if (!Array.isArray(launchArguments) || launchArguments.some((argument) => (
    typeof argument !== "string" || !argument.startsWith("--")
    || /^--(?:user-data-dir|remote-debugging|app|restore-last-session|new-window|headless|start-maximized|start-minimized)(?:[=-]|$)/u.test(argument)
  ))) fail("BROWSER_SESSION_BACKGROUND_ARGUMENT_INVALID", "Background launch cannot override the managed profile, transport or initial window.");
  return {
    ignoreDefaultArgs: true,
    viewport: null,
    args: [
      `--user-data-dir=${profileDirectory}`,
      "--remote-debugging-pipe",
      // Playwright's default about:blank launch can reopen saved tabs before
      // provider guards run. Start without a window and load only the native
      // session stores. The host opens the first blank page after the guards.
      "--no-startup-window",
      "--restore-last-session",
      ...(!headed ? ["--headless", "--hide-scrollbars", "--mute-audio",
        "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4"] : []),
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-session-crashed-bubble",
      "--disable-blink-features=AutomationControlled",
      "--disable-background-networking",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-back-forward-cache",
      "--disable-breakpad",
      "--disable-component-update",
      "--disable-component-extensions-with-background-pages",
      "--disable-default-apps",
      "--disable-extensions",
      "--disable-sync",
      "--disable-dev-shm-usage",
      "--disable-edgeupdater",
      "--edge-skip-compat-layer-relaunch",
      "--disable-search-engine-choice-screen",
      "--disable-features=DestroyProfileOnBrowserClose,HttpsUpgrades,MediaRouter,PaintHolding,ThirdPartyStoragePartitioning,Translate,AutoDeElevate,RenderDocument,OptimizationHints,msForceBrowserSignIn,msEdgeUpdateLaunchServicesPreferredVersion",
      "--enable-features=CDPScreenshotNewSurface",
      "--enable-unsafe-swiftshader",
      "--allow-pre-commit-input",
      "--disable-popup-blocking",
      "--disable-prompt-on-repost",
      "--force-color-profile=srgb",
      "--metrics-recording-only",
      "--password-store=basic",
      "--use-mock-keychain",
      "--no-service-autorun",
      ...launchArguments,
    ],
  };
};

export const createBackgroundPersistentPage = async (context, { initial = false } = {}) => {
  const hasPages = context.pages().some((page) => !page.isClosed());
  if (initial && hasPages) fail("BROWSER_SESSION_BACKGROUND_START_FAILED", "Background browser unexpectedly created a startup page.");
  const session = await context.browser().newBrowserCDPSession();
  let targetId;
  let resolveTarget;
  const target = new Promise((resolve) => { resolveTarget = resolve; });
  const ready = context.waitForEvent("page", { timeout: 30_000, predicate: async (page) => {
    const expected = await target;
    if (!expected || page.isClosed() || page.context() !== context) return false;
    const binding = await context.newCDPSession(page);
    try {
      const { targetInfo } = await binding.send("Target.getTargetInfo");
      // A concurrent provider popup cannot replace the exact host-created page.
      // Chromium can report a non-empty browserContextId for its default
      // persistent context. Public Page.context identity binds the context;
      // absence of that protocol field is not a portable ownership criterion.
      return targetInfo.targetId === expected;
    } finally { await binding.detach(); }
  } });
  ready.catch(() => {});
  try {
    try {
      ({ targetId } = await session.send("Target.createTarget", {
        url: "about:blank", newWindow: !hasPages, background: true, focus: false,
        ...(!hasPages ? { width: 1280, height: 1000 } : {}),
      }));
    } finally { resolveTarget(targetId); }
    // Use the native viewport for the lifetime of this window. Playwright's
    // setViewportSize changes native bounds and can activate macOS Chrome;
    // adapters/snapshots must observe the actual viewport instead of resizing.
    const page = await ready;
    // Old adapters used bringToFront merely to hand out an assist session.
    // Preserve that call's completion without silently overriding the host's
    // background default. A provider explicitly opts into foreground launch
    // with startInBackground=false for a user-requested visible manual step.
    page.bringToFront = async () => {};
    return page;
  } finally { await session.detach(); }
};

const persistentBrowserPid = async context => {
  const session = await context.browser().newBrowserCDPSession();
  try {
    const { processInfo } = await session.send('SystemInfo.getProcessInfo');
    const browser = processInfo.find(entry => entry.type === 'browser');
    if (!Number.isSafeInteger(browser?.id) || browser.id <= 0) {
      fail('BROWSER_SESSION_PROCESS_UNAVAILABLE', 'The owned browser process could not be identified.');
    }
    return browser.id;
  } finally { await session.detach(); }
};

// Native Quit can close the DevTools pipe before Chromium flushes its cookie
// database and releases the profile. A close event alone cannot authorize an
// archive write. Observe only the PID obtained from this browser's own CDP.
const waitForPersistentBrowserExit = async pid => {
  const deadline = performance.now() + 30_000;
  for (;;) {
    try { process.kill(pid, 0); }
    catch (error) { if (error.code === 'ESRCH') return; throw error; }
    if (performance.now() >= deadline) {
      fail('BROWSER_SESSION_CLOSE_TIMEOUT', 'The browser profile was left in place because shutdown could not be confirmed.');
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
};

/**
 * Open one provider-owned persistent profile under the host lease.
 * prepareContext runs before the first page is handed to the adapter, which
 * lets MAX install its WebSocket and manual-control gates before navigation.
 */
export const withPersistentBrowserSession = async ({
  command = process.argv[2] ?? "",
  chromeExecutable,
  profileDirectory,
  downloadsDirectory,
  lockPath,
  headed,
  acceptDownloads = true,
  label = "Browser",
  prepareContext = null,
  preparePage = null,
  launchArguments = [],
  startInBackground = true,
}, callback) => {
  if (typeof startInBackground !== "boolean") fail("BROWSER_SESSION_BACKGROUND_ARGUMENT_INVALID", "startInBackground must be an explicit boolean.");
  const binding = readBrowserSessionBinding({ expectedSessionClass: "messenger-profile" });
  const execution = await prepareParallelBrowserProfile({ profileDirectory, lockPath, command });
  profileDirectory = execution.profileDirectory;
  lockPath = execution.lockPath;
  const run = () => withExclusiveProfileLock(lockPath, label, async () => {
    // This lock protects this chat’s recovered directory. The account head
    // may advance independently while this browser is open.
    await execution.initialize?.();
    privateDirectory(profileDirectory);
    privateDirectory(downloadsDirectory);
    // The same isolated-profile policy applies to visual and persistent
    // browser sessions. Never bind a provider website login to Chrome Sync or
    // borrow a user's browser profile. Load the shared helper only here, not
    // during pure signed-command admission/parser startup.
    const { prepareVisualProfileStartup } = await import('./trelio-visual-profile.mjs');
    const needsNativeRestoreSetting = await prepareVisualProfileStartup(profileDirectory, {
      sessionRestore: process.platform === 'win32' ? 'native-settings' : 'all-profiles',
    });
    const resolvedBrowserExecutable = chromeExecutable || defaultBrowserExecutable();
    if (!fs.existsSync(resolvedBrowserExecutable)) {
      fail(
        "BROWSER_SESSION_EXECUTABLE_MISSING",
        `Chrome, Chromium or Edge was not found: ${resolvedBrowserExecutable}`,
      );
    }
    const { chromium } = loadPlaywright();
    if (needsNativeRestoreSetting) {
      // The restore command-line switch alone does not preserve the first
      // website session when the last window closes on Windows. Set the same
      // preference as Chromium's On startup page through its native Settings
      // service, which owns the protected store and honours enforced policies.
      // Use this owned profile under the same lock, before any provider action.
      const remaining = () => Math.max(1, binding.deadlineAt - Date.now());
      const setup = await chromium.launchPersistentContext(profileDirectory, {
        ...backgroundPersistentLaunchOptions(profileDirectory, [], { headed: false }),
        executablePath: resolvedBrowserExecutable, headless: true, timeout: remaining(),
      });
      const setupTimer = setTimeout(() => { void setup.close().catch(() => undefined); }, remaining());
      setupTimer.unref?.();
      try {
        const settingsPage = await setup.newPage();
        await settingsPage.goto('chrome://settings/onStartup', { timeout: remaining() });
        await settingsPage.evaluate(async () => {
          // Chromium derivatives may redirect to their own internal Settings.
          // The setting is optional where that browser provides no native API.
          if (!['chrome:', 'edge:'].includes(location.protocol) || location.hostname !== 'settings') return;
          const settings = globalThis.chrome?.settingsPrivate;
          if (!settings) return;
          await new Promise(resolve => settings.setPref('session.restore_on_startup', 1, '', resolve));
        });
      } catch {
        // A browser without this Settings surface can still open the skill
        // with its ordinary profile lifetime. The lease and process exit below
        // still fence the actual provider launch.
      } finally {
        clearTimeout(setupTimer);
        // Complete the ordinary Chromium shutdown before using the profile in a
        // second process, so the protected preference is durably committed.
        await setup.close();
      }
      if (binding.deadlineAt <= Date.now()) fail("BROWSER_SESSION_LEASE_EXPIRED", "Browser-session lease has expired.");
    }
    // Signed adapters that deliberately select a UA retain that setting.
    let userAgentSwitch = null;
    if (!headed && !launchArguments.some(argument => /^--user-agent(?:=|$)/u.test(argument))) {
      userAgentSwitch = await systemChromiumHeadlessUserAgentSwitch(resolvedBrowserExecutable, {
        timeout: Math.max(1, Math.min(30_000, binding.deadlineAt - Date.now())),
      });
      if (binding.deadlineAt <= Date.now()) fail("BROWSER_SESSION_LEASE_EXPIRED", "Browser-session lease has expired.");
    }
    const launchOptions = backgroundPersistentLaunchOptions(profileDirectory,
      [...launchArguments, ...(userAgentSwitch ? [userAgentSwitch] : [])], { headed });
    const context = await chromium.launchPersistentContext(profileDirectory, {
      ...launchOptions,
      executablePath: resolvedBrowserExecutable,
      headless: !headed,
      viewport: headed && startInBackground ? null : { width: 1280, height: 900 },
      acceptDownloads,
      downloadsPath: downloadsDirectory,
    });
    let closed = false;
    context.once("close", () => { closed = true; });
    const close = () => {
      if (!closed) void context.close().catch(() => undefined);
    };
    // The host also supervises the skill process. This local timer closes the
    // browser first, so a normal deadline does not leave its child process or
    // profile lock behind before the host escalates termination.
    const leaseTimer = setTimeout(close, Math.max(1, binding.deadlineAt - Date.now()));
    leaseTimer.unref?.();
    process.once("SIGTERM", close);
    process.once("SIGINT", close);
    // Only compare two observations from this owned context in memory.
    // Cookie values never enter the journal, errors, or public results.
    // A native Quit can disconnect Playwright before the second observation.
    const cookieState = async () => {
      try {
        return browserCookieInventory(await context.cookies());
      } catch { return undefined; }
    };
    let browserPid, initialCookies;
    try {
      browserPid = await persistentBrowserPid(context);
      if (execution.initialize) initialCookies = await cookieState();
      const contextValue = prepareContext ? await prepareContext(context, binding) : undefined;
      const page = headed && startInBackground
        ? await createBackgroundPersistentPage(context, { initial: true })
        : await context.newPage();
      // Subsequent host-owned tabs must follow the same contract as the first.
      // A newPage call must not become a hidden foreground override.
      if (headed && startInBackground) context.newPage = () => createBackgroundPersistentPage(context);
      if (preparePage) await preparePage(page, contextValue, binding);
      return await callback(page, contextValue, binding);
    } finally {
      const finalCookies = !closed && initialCookies ? await cookieState() : undefined;
      clearTimeout(leaseTimer);
      process.removeListener("SIGTERM", close);
      process.removeListener("SIGINT", close);
      if (!closed) await context.close();
      else if (browserPid !== undefined) await waitForPersistentBrowserExit(browserPid);
      if (browserPid !== undefined) {
        await execution.publish(browserCookieTransition(initialCookies, finalCookies));
      }
    }
  });
  try { return await run(); }
  finally { await execution.cancel?.(); }
};

// Protected mail authentication shares the generic browser session owner.
// Its pure receipt/actor validation performs no storage IO on module import;
// private relay/coordination load storage lazily and never create a browser.
export const BROWSER_MAIL_AUTH_API = 'trelio.protected-browser-mail-auth/v1';
export const BROWSER_MAIL_REQUEST_KIND = 'trelio.browser-mail-request/v1';
const mailUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const mailDigest = /^[0-9a-f]{64}$/u;
const mailExact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).every(k => keys.includes(k)) && keys.every(k => Object.hasOwn(v, k));
const mailFail = code => { throw Object.assign(new Error(code), { code }); };
const mailText = (v, max = 240) => typeof v === 'string' && v.trim().length > 0
  && v.length <= max && !/[\x00-\x1f\x7f]/u.test(v);

/** Only the signed browser provider declares the mail matcher. It is literal,
 * bounded data, not caller regex, arbitrary mail search or code from a page.
 * Sender/subject/body anchors must be verified by that provider before release.
 * The recipient comes from the explicitly selected mailbox's native identity.
 */
export function normalizeBrowserMailSpec(value) {
  if (!mailExact(value, ['skillId', 'sender', 'subjectIncludes', 'bodyIncludes', 'digits'])
    || !mailText(value.skillId, 120) || !/^[a-z0-9][a-z0-9-]{0,119}$/u.test(value.skillId)
    || !mailText(value.sender) || !/^[^\s<>@"\\]+@[^\s<>@"\\]+\.[^\s<>@"\\]+$/u.test(value.sender)
    || !mailText(value.subjectIncludes) || !mailText(value.bodyIncludes)
    || ![6, 8].includes(value.digits)) mailFail('authentication_mail_invalid');
  return { ...value, sender: value.sender.toLowerCase() };
}

export function parseBrowserMailHandle(value) {
  if (typeof value !== 'string' || value.length !== 101 || !/^[0-9a-f]{64}\.[0-9a-f-]{36}$/u.test(value)) mailFail('authentication_mail_invalid');
  const [scope, requestId] = value.split('.');
  if (!mailUuid.test(requestId)) mailFail('authentication_mail_invalid');
  return { scope, requestId };
}

/** Metadata-only identity supplied by the normal signed skill/account engine.
 * A request handle is a locator, never admission. The mail worker must match
 * the exact company/member, provider and explicitly selected account too.
 */
export function browserMailActor(env = process.env) {
  let account;
  try { account = JSON.parse(env.TRELIO_SKILL_ACCOUNT_JSON || 'null'); } catch { mailFail('authentication_mail_scope'); }
  const value = { origin: new URL(env.TRELIO_ORIGIN || DESKTOP_PROFILE_ORIGIN).origin,
    skillId: env.TRELIO_SKILL_ID, accountId: account?.id,
    companyId: env.TRELIO_SKILL_COMPANY_ID, memberId: env.TRELIO_SKILL_MEMBER_ID };
  if (!value.origin.startsWith('https://') || !mailText(value.skillId, 120) || !mailUuid.test(value.accountId)
    || !mailUuid.test(value.companyId) || !mailUuid.test(value.memberId)
    || !mailDigest.test(account?.companyBinding || '')) mailFail('authentication_mail_scope');
  return value;
}

export function validateBrowserMailReference(value) {
  if (!mailExact(value, ['scope', 'uidValidity', 'uid', 'revision', 'originalSha256'])
    || !mailDigest.test(value.scope) || !mailDigest.test(value.revision) || !mailDigest.test(value.originalSha256)
    || !Number.isSafeInteger(value.uidValidity) || value.uidValidity < 1 || value.uidValidity > 0xffffffff
    || !Number.isSafeInteger(value.uid) || value.uid < 1 || value.uid > 0xffffffff) mailFail('authentication_mail_invalid');
  return { scope: value.scope, uidValidity: value.uidValidity, uid: value.uid,
    revision: value.revision, originalSha256: value.originalSha256 };
}

export function validateBrowserMailJournal(value) {
  if (!mailExact(value, ['requestId', 'requestedAt', 'expiresAt', 'mailAccountId', 'state', 'acknowledgement', 'reference', 'baseline'])
    || !mailUuid.test(value.requestId) || !mailUuid.test(value.mailAccountId)
    || !Number.isSafeInteger(value.requestedAt) || !Number.isSafeInteger(value.expiresAt)
    || value.expiresAt <= value.requestedAt || value.expiresAt - value.requestedAt > 120000
    || !['waiting', 'armed', 'code_received', 'authenticated', 'failed'].includes(value.state)
    || !['none', 'pending', 'complete', 'unknown'].includes(value.acknowledgement)) mailFail('authentication_mail_invalid');
  if (value.reference !== null) validateBrowserMailReference(value.reference);
  if (value.baseline !== null) validateBrowserMailBaseline(value.baseline);
  if (['armed', 'code_received', 'authenticated'].includes(value.state) && value.baseline === null) mailFail('authentication_mail_invalid');
  if (['code_received', 'authenticated'].includes(value.state) && value.reference === null) mailFail('authentication_mail_invalid');
  return value;
}

export function validateBrowserMailBaseline(value) {
  if (!mailExact(value, ['scope', 'uidValidity', 'lastUid']) || !mailDigest.test(value.scope)
    || !Number.isSafeInteger(value.uidValidity) || value.uidValidity < 1 || value.uidValidity > 0xffffffff
    || !Number.isSafeInteger(value.lastUid) || value.lastUid < 0 || value.lastUid > 0xffffffff) mailFail('authentication_mail_invalid');
  return { scope: value.scope, uidValidity: value.uidValidity, lastUid: value.lastUid };
}

/** One pending authentication, owned by the SAME browser worker and encrypted
 * credential attempt. This is not a second vault, queue or credential service.
 * The caller persists journal through its existing store before every dispatch.
 * Code bytes live only in RAM/private delivery; journal stores structural refsp.
 * Process loss therefore leaves the original attempt fenced, never resumable
 * by another code submission or a fresh CLI invocation.
 */
export class ProtectedBrowserMailAttempt {
  #resolveCode; #rejectCode; #resolveReady; #rejectReady; #resolveOutcome; #timer; #finished = false;
  constructor({ scope, identity, mailAccountId, spec, journal, persist, active,
    now = Date.now, expiresAt, requestedAt, setTimer = setTimeout, clearTimer = clearTimeout }) {
    this.spec = normalizeBrowserMailSpec(spec);
    if (!mailDigest.test(scope) || !mailText(identity?.origin) || !identity.origin.startsWith('https://')
      || !mailUuid.test(identity?.companyId) || !mailUuid.test(identity?.memberId)
      || !mailUuid.test(mailAccountId) || !Number.isSafeInteger(expiresAt) || !Number.isSafeInteger(requestedAt)
      || expiresAt <= now() || expiresAt - requestedAt > 120000 || requestedAt > now() + 5000
      || typeof persist !== 'function' || typeof active !== 'function' || !journal
      || Object.keys(journal).length) mailFail('authentication_mail_invalid');
    this.scope = scope; this.identity = { ...identity }; this.mailAccountId = mailAccountId;
    this.journal = journal; this.persist = persist; this.active = active; this.now = now;
    this.clearTimer = clearTimer;
    Object.assign(journal, { requestId: randomUUID(), requestedAt, expiresAt,
      mailAccountId, state: 'waiting', acknowledgement: 'none', reference: null, baseline: null });
    this.handle = `${scope}.${journal.requestId}`;
    this.code = new Promise((resolve, reject) => { this.#resolveCode = resolve; this.#rejectCode = reject; });
    // A failure can precede the authenticator awaiting code. Attach a handler
    // without converting the original rejected promise into successful input.
    this.code.catch(() => {});
    this.ready = new Promise((resolve, reject) => { this.#resolveReady = resolve; this.#rejectReady = reject; });
    this.ready.catch(() => {});
    this.outcome = new Promise(resolve => { this.#resolveOutcome = resolve; });
    this.#timer = setTimer(() => { this.cancel('authentication_mail_expired'); }, expiresAt - now());
    this.#timer?.unref?.();
  }
  async start() { this.active(); await this.persist(); return this.publicStatus(); }
  #authorize(actor, handle, { allowExpired = false } = {}) {
    if (!mailExact(actor, ['origin', 'skillId', 'accountId', 'companyId', 'memberId'])
      || actor.origin !== this.identity.origin
      || actor.skillId !== this.spec.skillId || actor.accountId !== this.mailAccountId
      || actor.companyId !== this.identity.companyId || actor.memberId !== this.identity.memberId
      || handle !== this.handle) mailFail('authentication_mail_scope');
    this.active();
    if (!allowExpired && this.now() >= this.journal.expiresAt) mailFail('authentication_mail_expired');
  }
  publicStatus() {
    // No sender/recipient, message body, code, reference or worker bearer token
    // crosses the ordinary MCP boundary. The handle is useless without actor
    // admission and the current private browser owner.
    return { kind: BROWSER_MAIL_REQUEST_KIND, state: this.#finished ? 'finished' : 'waiting',
      handle: this.handle, expiresAt: this.journal.expiresAt,
      authenticated: this.journal.state === 'authenticated', acknowledgement: this.journal.acknowledgement };
  }
  prepare(actor, handle) {
    this.#authorize(actor, handle);
    if (this.journal.state !== 'waiting') mailFail('authentication_mail_consumed');
    return { api: BROWSER_MAIL_AUTH_API, ...this.spec,
      requestedAt: this.journal.requestedAt, expiresAt: this.journal.expiresAt };
  }
  status(actor, handle) {
    this.#authorize(actor, handle, { allowExpired: true });
    return { authenticated: this.journal.state === 'authenticated',
      state: this.journal.state, finished: this.#finished, acknowledgement: this.journal.acknowledgement,
      reference: this.journal.reference ? { ...this.journal.reference } : null,
      baseline: this.journal.baseline ? { ...this.journal.baseline } : null,
      request: { api: BROWSER_MAIL_AUTH_API, ...this.spec,
        requestedAt: this.journal.requestedAt, expiresAt: this.journal.expiresAt } };
  }
  async begin(actor, handle, baseline) {
    this.#authorize(actor, handle);
    if (this.journal.state !== 'waiting') mailFail('authentication_mail_consumed');
    // Record UIDNEXT-1 BEFORE allowing any password/email-method click that
    // could send a code. A recent but pre-existing message can never qualify.
    this.journal.baseline = validateBrowserMailBaseline(baseline);
    this.journal.state = 'armed';
    await this.persist(); this.active(); this.#resolveReady();
    return { armed: true };
  }
  async deliver(actor, handle, { code, reference }) {
    this.#authorize(actor, handle);
    if (this.journal.state !== 'armed' || typeof code !== 'string'
      || !new RegExp(`^[0-9]{${this.spec.digits}}$`, 'u').test(code)) mailFail('authentication_mail_consumed');
    // Consume synchronously before the first await, so concurrent deliveries
    // cannot both reach the provider. Persist exact source identity BEFORE
    // releasing the code to the existing fenced fill/submit path.
    const ref = validateBrowserMailReference(reference), base = this.journal.baseline;
    if (!base || ref.scope !== base.scope || ref.uidValidity !== base.uidValidity || ref.uid <= base.lastUid) mailFail('authentication_mail_invalid');
    this.journal.reference = ref;
    this.journal.state = 'code_received';
    try { await this.persist(); this.active(); this.#resolveCode(code); }
    catch (error) { this.cancel('authentication_mail_unknown'); throw error; }
    finally { code = ''; }
    return this.outcome;
  }
  async finish(authenticated) {
    if (this.#finished) return;
    this.#finished = true; this.clearTimer(this.#timer);
    // Only the browser's positive signed success selector can call true.
    // Code extraction, a submitted form or saved credentials do not suffice.
    this.journal.state = authenticated && this.journal.state === 'code_received' ? 'authenticated' : 'failed';
    try { await this.persist(); }
    catch (error) {
      this.journal.state = 'failed';
      throw error;
    } finally {
      this.#rejectCode(Object.assign(new Error('authentication_mail_finished'), { code: 'authentication_mail_finished' }));
      this.#rejectReady(Object.assign(new Error('authentication_mail_finished'), { code: 'authentication_mail_finished' }));
      this.#resolveOutcome({ authenticated: this.journal.state === 'authenticated', acknowledgement: this.journal.acknowledgement });
    }
  }
  cancel(code = 'authentication_mail_cancelled') {
    if (this.#finished) return;
    this.#finished = true; this.clearTimer(this.#timer);
    // The parent authenticator retains its persisted pending fence. No input
    // is replayed and no mailbox flag is changed on cancellation or expiry.
    this.#rejectCode(Object.assign(new Error(code), { code }));
    this.#rejectReady(Object.assign(new Error(code), { code }));
    this.#resolveOutcome({ authenticated: false, acknowledgement: 'none' });
  }
  async claimAcknowledgement(actor, handle, reference) {
    this.#authorize(actor, handle, { allowExpired: true });
    const ref = validateBrowserMailReference(reference);
    if (this.journal.state !== 'authenticated' || JSON.stringify(ref) !== JSON.stringify(this.journal.reference)) mailFail('authentication_mail_not_verified');
    if (this.journal.acknowledgement === 'complete') return { action: 'none' };
    // A pending/unknown marker never grants another STORE, even after a
    // lost process response. The mail provider may only read back exact flags.
    if (this.journal.acknowledgement !== 'none') return { action: 'verify_only' };
    if (this.now() >= this.journal.expiresAt) mailFail('authentication_mail_expired');
    this.journal.acknowledgement = 'pending';
    await this.persist(); this.active();
    return { action: 'mark_seen_once' };
  }
  async recordAcknowledgement(actor, handle, { seenVerified, writeAttempted }) {
    this.#authorize(actor, handle, { allowExpired: true });
    if (this.journal.state !== 'authenticated' || this.journal.acknowledgement === 'none'
      || typeof seenVerified !== 'boolean' || typeof writeAttempted !== 'boolean') mailFail('authentication_mail_not_verified');
    this.journal.acknowledgement = seenVerified ? 'complete' : 'unknown';
    await this.persist();
    return { authenticated: true, acknowledgement: this.journal.acknowledgement };
  }
}

/** Process-only bridge for a signed non-JS mail runtime. OTP and private
 * matchers travel on captured stdin/stdout, never argv/env/ordinary MCP.
 * A handle locates exactly one existing browser; it cannot start a browser,
 * choose an executable, reopen a vault, reset a fence or extend its lease.
 */
export async function relayBrowserMail(message, { env = process.env } = {}) {
  // Lazy imports keep pure normalization/result projection free of the host
  // workspace dependency cycle. Private storage loads only for a real call.
  const { resolveWorkspaceBridgeConfigDirectory, readPrivateJsonFile, assertPrivatePathKind } = await import('./trelio-workspace.mjs');
  if (!message || typeof message !== 'object' || Array.isArray(message)
    || !['prepare', 'begin', 'deliver', 'claim-ack', 'record-ack', 'status'].includes(message.operation)
    || Object.keys(message).some(k => !['operation', 'handle', 'payload'].includes(k))) throw Error('authentication_mail_invalid');
  const { scope } = parseBrowserMailHandle(message.handle), actor = browserMailActor(env);
  const directory = path.join(resolveWorkspaceBridgeConfigDirectory(), 'visual-browser', scope, 'active');
  await assertPrivatePathKind(directory, 'directory');
  const owner = await readPrivateJsonFile(path.join(directory, 'owner.json'), { maximumBytes: 65536 });
  if (owner.scope !== scope || !/^[0-9a-f]{64}$/u.test(owner.token || '')
    || !Number.isSafeInteger(owner.deadlineAt) || owner.deadlineAt <= Date.now()
    || !Number.isSafeInteger(owner.pid) || owner.pid < 1
    || !Number.isInteger(owner.port) || owner.port < 1 || owner.port > 65535) throw Error('authentication_mail_unavailable');
  process.kill(owner.pid, 0);
  const response = await fetch(`http://127.0.0.1:${owner.port}/authentication-mail`, {
    method: 'POST', headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...message, actor }), redirect: 'error',
    signal: AbortSignal.timeout(Math.max(1, Math.min(35000, owner.deadlineAt - Date.now()))),
  });
  if (response.status !== 200 || Number(response.headers.get('content-length') || 0) > 16384) throw Error('authentication_mail_unavailable');
  const body = await response.text();
  if (Buffer.byteLength(body) > 16384) throw Error('authentication_mail_unavailable');
  const value = JSON.parse(body);
  if (!value || value.ok !== true) throw Error('authentication_mail_unavailable');
  return value;
}


/** One email account cannot supply codes to two concurrent browser logins.
 * Otherwise a newly arrived code could satisfy the wrong same-service request
 * before a second message reveals the ambiguity. This is coordination only:
 * no password/OTP/session is stored, and the original credential attempt fence
 * remains authoritative after a crash or expired lock reclamation.
 */
export async function acquireBrowserMailLock({ mailSkillId, mailAccountId, browserScope, expiresAt,
  origin = DESKTOP_PROFILE_ORIGIN, directory, now = Date.now }) {
  const { resolveWorkspaceBridgeConfigDirectory, readPrivateJsonFile, writePrivateJsonFile } = await import('./trelio-workspace.mjs');
  const { prepareVisualPrivateDirectory } = await import('./trelio-visual-bootstrap.mjs');
  directory ??= resolveWorkspaceBridgeConfigDirectory();
  const mailFail = () => { throw Object.assign(new Error('authentication_mail_busy'), { code: 'authentication_mail_busy' }); };
  if (typeof mailSkillId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,119}$/u.test(mailSkillId)
    || !/^[0-9a-f-]{36}$/u.test(mailAccountId) || !/^[0-9a-f]{64}$/u.test(browserScope)
    || !Number.isSafeInteger(expiresAt) || expiresAt <= now() || expiresAt - now() > 120000) mailFail();
  const root = path.join(directory, 'browser-mail-accounts');
  await prepareVisualPrivateDirectory(root);
  const key = createHash('sha256').update(JSON.stringify([origin, mailSkillId, mailAccountId])).digest('hex');
  const lock = path.join(root, key), file = path.join(lock, 'owner.json');
  const valid = value => value?.version === 1 && /^[0-9a-f]{64}$/u.test(value.nonce || '')
    && /^[0-9a-f]{64}$/u.test(value.browserScope || '') && Number.isSafeInteger(value.expiresAt)
    && Number.isSafeInteger(value.pid) && value.pid > 0;
  try { await fsp.mkdir(lock, { mode: 0o700 }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const previous = await readPrivateJsonFile(file, { maximumBytes: 2048 });
    if (!valid(previous) || previous.expiresAt > now()) mailFail();
    const recovery = path.join(lock, 'recovery');
    try { await fsp.mkdir(recovery, { mode: 0o700 }); }
    catch (error) { if (['EEXIST', 'ENOENT'].includes(error.code)) mailFail(); throw error; }
    let moved = false;
    try {
      await prepareVisualPrivateDirectory(recovery);
      const current = await readPrivateJsonFile(file, { maximumBytes: 2048 });
      if (current.nonce !== previous.nonce || current.expiresAt > now()
        || (await fsp.readdir(lock)).sort().join() !== 'owner.json,recovery') mailFail();
      const old = `${lock}.${randomUUID()}.closed`;
      await fsp.rename(lock, old); moved = true;
      await fsp.unlink(path.join(old, 'owner.json'));
      await fsp.rmdir(path.join(old, 'recovery')); await fsp.rmdir(old);
    } finally { if (!moved) await fsp.rmdir(recovery); }
    try { await fsp.mkdir(lock, { mode: 0o700 }); }
    catch (error) { if (error.code === 'EEXIST') mailFail(); throw error; }
  }
  await prepareVisualPrivateDirectory(lock);
  const record = { version: 1, nonce: randomBytes(32).toString('hex'), browserScope, expiresAt, pid: process.pid };
  await writePrivateJsonFile(file, record);
  let released = false;
  return {
    expiresAt,
    assertActive() { if (released || now() >= expiresAt) mailFail(); },
    async release() {
      if (released) return;
      const current = await readPrivateJsonFile(file, { maximumBytes: 2048 });
      // A stale owner must not remove a fresh successor after its own expiry.
      if (current.nonce !== record.nonce) { released = true; return; }
      if ((await fsp.readdir(lock)).join() !== 'owner.json') mailFail();
      await fsp.unlink(file); await fsp.rmdir(lock); released = true;
    },
  };
}

if (isDirectModuleInvocation(import.meta.url)) {
  (async () => {
    if (process.argv.length !== 2) throw Error('authentication_mail_invalid');
    const chunks = []; let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length; if (size > 16384) throw Error('authentication_mail_invalid'); chunks.push(chunk);
    }
    const input = Buffer.concat(chunks);
    try { process.stdout.write(JSON.stringify(await relayBrowserMail(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input))))); }
    finally { input.fill(0); for (const chunk of chunks) chunk.fill(0); }
  })().catch(() => { process.stdout.write('{"ok":false,"code":"authentication_mail_unavailable"}'); process.exitCode = 1; });
}

/** Caller-owned continuation uses the same module/lease API as browser setup.
 * Private owner storage and the visual mutex are imported only on first use,
 * avoiding an eager workspace -> browser -> workspace/MCP dependency cycle.
 * The implementation closes over its own names so existing session primitives
 * and HTTP evidence retain their independent failure/validation contracts. */
let browserControllerImplementation;
const loadBrowserController = () => browserControllerImplementation ??= (async () => {
  const [{ default: http }, { default: fs }, { default: crypto }, { performance },
    { resolveWorkspaceBridgeConfigDirectory, readPrivateJsonFile, writePrivateJsonFile, assertPrivatePathKind },
    { prepareVisualPrivateDirectory },
    { withVisualOwnerFileLock, readVisualOwner, publishVisualWorkerOwner },
    { buildLocalTaskReadToolResult, fitsMcpTaskReadResult }] = await Promise.all([
    import('node:http'), import('node:fs/promises'), import('node:crypto'), import('node:perf_hooks'),
    import('./trelio-workspace.mjs'), import('./trelio-visual-bootstrap.mjs'),
    import('./trelio-visual-session.mjs'), import('./trelio-task-read-budget.mjs'),
  ]);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
  const hex = /^[0-9a-f]{64}$/u;
  const MAX_INPUT = 65_536, MAX_RESULT = 8192;
  const validUuid = value => typeof value === 'string' && uuid.test(value);
  const fail = code => { throw Object.assign(new Error(code), { code }); };
  const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
  const boundedJson = (value, maximum) => {
    let text;
    try { text = JSON.stringify(value); } catch { fail('BROWSER_CONTROLLER_RESULT_INVALID'); }
    if (typeof text !== 'string' || Buffer.byteLength(text) > maximum) fail('BROWSER_CONTROLLER_RESULT_INVALID');
    return JSON.parse(text);
  };
  // Measure the SAME final skill_run stdout/text envelope, including escaping.
  // A byte cap alone cannot prevent client truncation of quote-heavy JSON.
  const fitsDelivery = value => fitsMcpTaskReadResult(buildLocalTaskReadToolResult({
    schemaVersion: 1, operation: 'skill_run', stdout: `${JSON.stringify(value)}\n`,
  }));
  const deliverable = value => {
    if (!fitsDelivery(value)) fail('BROWSER_CONTROLLER_RESULT_INVALID');
    return value;
  };
  const privateFailure = error => {
    if (/^BROWSER_CONTROLLER_[A-Z_]+$/u.test(error?.code || '')) throw error;
    fail('BROWSER_CONTROLLER_STORAGE_UNSAFE');
  };

  function browserControllerBinding(env = process.env) {
    let account;
    try { account = JSON.parse(env.TRELIO_SKILL_ACCOUNT_JSON || 'null'); } catch { fail('BROWSER_CONTROLLER_BINDING_REQUIRED'); }
    let origin;
    try { origin = new URL(env.TRELIO_BROWSER_CONTROLLER_ORIGIN).origin; }
    catch { fail('BROWSER_CONTROLLER_BINDING_REQUIRED'); }
    if (origin !== env.TRELIO_BROWSER_CONTROLLER_ORIGIN) fail('BROWSER_CONTROLLER_BINDING_REQUIRED');
    const binding = {
      origin,
      companyId: env.TRELIO_SKILL_COMPANY_ID, memberId: env.TRELIO_SKILL_MEMBER_ID,
      projectId: env.TRELIO_SKILL_PROJECT_ID || null, skillId: env.TRELIO_SKILL_ID,
      releaseId: env.TRELIO_SKILL_RELEASE_ID, runtimeSessionId: env.TRELIO_SKILL_RUNTIME_SESSION_ID || null,
      // Keep a controller generation in the same chat as the underlying
      // browser. Legacy controller bindings retain their original digest.
      ...(env.TRELIO_SKILL_BROWSER_CHAT_OWNER ? { chatOwner: browserExecutionOwner(env) } : {}),
      accountId: account?.id ?? null, companyBinding: account?.companyBinding ?? null,
    };
    if (env.TRELIO_BROWSER_CONTROLLER_ENABLED !== '1' || !/^[a-z][a-z0-9-]{0,79}$/u.test(binding.skillId || '')
      || ![binding.companyId, binding.memberId, binding.releaseId].every(value => validUuid(value))
      || binding.runtimeSessionId !== null && !validUuid(binding.runtimeSessionId)
      || binding.projectId !== null && !validUuid(binding.projectId)
      || binding.accountId !== null && (!validUuid(binding.accountId) || !hex.test(binding.companyBinding || '')))
      fail('BROWSER_CONTROLLER_BINDING_REQUIRED');
    return binding;
  }

  const ownerPath = (binding, sessionId, configHome) => {
    if (!validUuid(sessionId)) fail('BROWSER_CONTROLLER_ARGUMENTS_INVALID');
    return path.join(configHome, 'browser-controllers', digest(binding), sessionId, 'active', 'owner.json');
  };
  async function assertAncestors(file) {
    // readPrivateJsonFile verifies the final inode/DACL. Inspect every ancestor
    // as well, before the owner mutex creates anything; never harden a redirect.
    for (let cursor = path.dirname(file);;) {
      const stat = await fs.lstat(cursor);
      if (!stat.isDirectory() || stat.isSymbolicLink()) fail('BROWSER_CONTROLLER_STORAGE_UNSAFE');
      const parent = path.dirname(cursor); if (parent === cursor) break; cursor = parent;
    }
  }
  function validateOwner(owner) {
    if (!exact(owner, ['schemaVersion', 'sessionId', 'binding', 'deadlineAt', 'token', ...(Object.hasOwn(owner || {}, 'port') ? ['pid', 'port'] : [])])
      || owner.schemaVersion !== 1 || !validUuid(owner.sessionId) || (typeof owner.token !== 'string' || !hex.test(owner.token))
      || !Number.isSafeInteger(owner.deadlineAt) || owner.deadlineAt <= Date.now()
      || Object.hasOwn(owner, 'port') && (!Number.isInteger(owner.port) || owner.port < 1 || owner.port > 65535
        || !Number.isSafeInteger(owner.pid) || owner.pid <= 0)) fail('BROWSER_CONTROLLER_SESSION_UNAVAILABLE');
    return owner;
  }

  /** Called by the admitted signed provider's `client`, before any browser/login.
   * Only structural identity and the local random transport bearer reach disk;
   * commands, results, auth state and site content stay in caller RAM. */
  async function prepareBrowserController({ environment = process.env } = {}) {
    const binding = browserControllerBinding(environment);
    const lease = readBrowserSessionBinding({ environment });
    const sessionId = crypto.randomUUID();
    const file = ownerPath(binding, sessionId, resolveWorkspaceBridgeConfigDirectory({ environment }));
    const owner = { schemaVersion: 1, sessionId, binding, deadlineAt: lease.deadlineAt, token: crypto.randomBytes(32).toString('hex') };
    try {
      await prepareVisualPrivateDirectory(path.dirname(file));
      await withVisualOwnerFileLock(file, () => writePrivateJsonFile(file, owner));
    } catch (error) { privateFailure(error); }
    // Deliberately no port/token in this public bootstrap descriptor.
    return { apiVersion: 1, sessionId, ownerFile: file, deadlineAt: owner.deadlineAt, moduleUrl: import.meta.url };
  }

  /** One caller claims an unused descriptor once. There is no reconnect/adoption
   * path: a dead/unknown worker never becomes a fresh browser or login attempt. */
  async function openBrowserController(descriptor, options = {}) {
    if (!options || typeof options.onClose !== 'function') fail('BROWSER_CONTROLLER_DESCRIPTOR_INVALID');
    let attemptedCleanup = false;
    const onClose = async () => {
      if (attemptedCleanup || typeof options.onClose !== 'function') return;
      attemptedCleanup = true;
      return options.onClose();
    };
    try { return await openController(descriptor, { handle: options.handle, onClose }); }
    catch (error) {
      // The caller may already have prepared its ephemeral browser before claim.
      // Even an early descriptor/ACL refusal must attempt its owned cleanup once,
      // without a second call after the internal startup cleanup already ran.
      let timer;
      try { await Promise.race([onClose(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error()), 30_000); })]); }
      catch {}
      finally { clearTimeout(timer); }
      privateFailure(error);
    }
  }

  // The caller admits a working Page after its own origin/auth checks. Only
  // that Page and popups it opens are observed. The controller never connects
  // to a browser, reads URLs or saves files on the caller's behalf.
  function createBrowserPageObserver(publish) {
    const pages = new Map();
    let root, nextPageId = 0, nextDownloadId = 0, stopped = false;

    function track(page, pageId) {
      const popup = child => {
        if (stopped || pages.has(child)) return;
        const childId = ++nextPageId;
        // Overflow is already reported by the shared feed. Don't grow the
        // listener set for popups the observer can't report.
        if (publish({ type: 'page_opened', pageId: childId, openerPageId: pageId })) track(child, childId);
      };
      const download = file => {
        const downloadId = ++nextDownloadId;
        if (!publish({ type: 'download_started', pageId, downloadId })) return;
        const finish = status => {
          if (!stopped) publish({ type: 'download_finished', pageId, downloadId, status });
        };
        // Playwright waits for the transfer here. Error strings, filenames and
        // local paths are private. A completed transfer is not a verified save.
        void Promise.resolve().then(() => file.failure()).then(
          failure => finish(failure === null ? 'completed' : 'failed'),
          () => finish('failed'),
        );
      };
      const close = () => {
        detach();
        publish({ type: 'page_closed', pageId });
      };
      const detach = () => {
        page.off('popup', popup);
        page.off('download', download);
        page.off('close', close);
        pages.delete(page);
      };
      page.on('popup', popup);
      page.on('download', download);
      page.on('close', close);
      pages.set(page, detach);
    }

    return {
      observe(page) {
        if (stopped || !page || page.isClosed() || (root && root !== page)) return false;
        if (!root) {
          track(page, ++nextPageId);
          root = page;
        }
        return true;
      },
      close() {
        stopped = true;
        for (const detach of pages.values()) detach();
        root = undefined;
      },
    };
  }

  async function openController(descriptor, { handle, onClose }) {
    if (!exact(descriptor, ['apiVersion', 'sessionId', 'ownerFile', 'deadlineAt', 'moduleUrl'])
      || descriptor.apiVersion !== 1 || descriptor.moduleUrl !== import.meta.url
      || !path.isAbsolute(descriptor.ownerFile || '') || typeof handle !== 'function' || typeof onClose !== 'function')
      fail('BROWSER_CONTROLLER_DESCRIPTOR_INVALID');
    const file = descriptor.ownerFile;
    let original;
    try { await assertAncestors(file); original = validateOwner(await readVisualOwner(file)); }
    catch (error) { privateFailure(error); }
    if (Object.hasOwn(original, 'port') || original.sessionId !== descriptor.sessionId || original.deadlineAt !== descriptor.deadlineAt
      || ownerPath(original.binding, original.sessionId, path.resolve(file, '../../../../..')) !== file)
      fail('BROWSER_CONTROLLER_DESCRIPTOR_INVALID');
    const monotonicDeadline = performance.now() + original.deadlineAt - Date.now();
    const alive = () => !stopping && Date.now() < original.deadlineAt && performance.now() < monotonicDeadline;
    // Keep IDs and results until this lease closes so even an early command
    // can be polled or recognized as a duplicate late in the same session.
    const attempts = new Map(), events = [];
    let queue = Promise.resolve(), stopping = false, sequence = 0, eventBytes = 0, eventOverflow = false;
    let resolveClosed;
    const closed = new Promise(resolve => { resolveClosed = resolve; });
    const appendEvent = (value, browser = false) => {
      if (!alive()) return false;
      // Reporting must not reject an otherwise verified auth promise. Retain an
      // explicit observation gap rather than crash the caller or rewrite proof.
      let event;
      try { event = boundedJson(value, 4096); } catch { eventOverflow = true; return false; }
      const bytes = Buffer.byteLength(JSON.stringify(event));
      if (events.length >= 64 || eventBytes + bytes > 262_144) { eventOverflow = true; return false; }
      events.push({ sequence: ++sequence, value: event, browser }); eventBytes += bytes;
      return true;
    };
    const publish = value => appendEvent(value);
    const observer = createBrowserPageObserver(value => appendEvent(value, true));
    const withEvents = (base, since, browserOnly = false) => {
      const result = { ...base, events: [], eventOverflow, sequence, nextSequence: since };
      // Poll must still deliver a valid command result at the existing size
      // boundary. Status can deliver observations independently of that result.
      if (!fitsDelivery(result)) return base;
      for (const { sequence, value, browser } of events) {
        if (sequence <= since || (browserOnly && !browser)) continue;
        const entry = { sequence, value };
        const candidate = { ...result, events: [...result.events, entry], nextSequence: sequence };
        if (!fitsDelivery(candidate)) break;
        result.events.push(entry); result.nextSequence = sequence;
      }
      return result;
    };
    const server = http.createServer();
    let timer;
    const close = async (preserveResponse = false) => {
      if (stopping) return closed;
      stopping = true; clearTimeout(timer);
      observer.close();
      // Stop input first, then attempt ALL caller-owned cleanup through its one
      // callback. A hung handler does not block expiry cleanup. No saved PID is
      // ever killed. Native credential guards retain their independent deadline.
      server.close();
      if (!preserveResponse) server.closeAllConnections();
      let cleanup = 'closed';
      let cleanupTimer;
      try {
        await Promise.race([Promise.resolve().then(onClose), new Promise((_, reject) => {
          cleanupTimer = setTimeout(() => reject(new Error()), 30_000);
        })]);
      } catch { cleanup = 'cleanup_unconfirmed'; }
      finally {
        clearTimeout(cleanupTimer); attempts.clear(); events.length = 0;
        // Remove only our exact transport record after stopping input. Never
        // recursively delete a profile/claim or touch a replaced owner's state.
        try {
          await withVisualOwnerFileLock(file, async () => {
            const current = await readPrivateJsonFile(file, { maximumBytes: 65_536 });
            if (current.token === original.token && current.pid === process.pid
              && current.sessionId === original.sessionId) await fs.unlink(file);
          });
        } catch { cleanup = 'cleanup_unconfirmed'; }
        resolveClosed({ state: cleanup });
      }
      return closed;
    };
    server.on('request', async (request, response) => {
      const reply = value => { const body = JSON.stringify(deliverable(value)); response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(body); };
      if (!alive() || request.method !== 'POST' || request.url !== '/command' || request.headers.host !== `127.0.0.1:${server.address()?.port}`
        || request.socket.remoteAddress !== '127.0.0.1' || request.headers.origin !== undefined
        || request.headers.authorization !== `Bearer ${original.token}` || request.headers['content-type'] !== 'application/json') {
        response.writeHead(403); response.end(); return;
      }
      let size = 0, chunks = [];
      try {
        for await (const chunk of request) { size += chunk.length; if (size > MAX_INPUT) throw new Error(); chunks.push(chunk); }
        const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
        if (!alive()) throw new Error();
        if (exact(input, ['operation', 'since']) && input.operation === 'status' && Number.isSafeInteger(input.since) && input.since >= 0) {
          reply(withEvents({
            state: 'ready', deadlineAt: original.deadlineAt, browserEventsSupported: true,
          }, input.since));
          return;
        }
        if (exact(input, ['operation']) && input.operation === 'close') {
          const result = await close(true);
          response.once('finish', () => server.closeAllConnections());
          reply(result); return;
        }
        if (!validUuid(input.requestId)) throw new Error();
        if (exact(input, ['operation', 'requestId']) && input.operation === 'poll') {
          const attempt = attempts.get(input.requestId);
          if (!attempt) { reply({ state: 'unknown_request' }); return; }
          const result = { state: attempt.state, ...(attempt.state === 'completed' ? { result: attempt.result } : {}) };
          const terminal = attempt.state === 'completed' || attempt.state === 'outcome_unknown';
          reply(terminal && attempt.browserSince !== undefined ? withEvents(result, attempt.browserSince, true) : result);
          return;
        }
        if (!exact(input, ['operation', 'requestId', 'command']) || input.operation !== 'submit') throw new Error();
        const command = boundedJson(input.command, MAX_INPUT - 1024), hash = digest(command);
        const existing = attempts.get(input.requestId);
        if (existing) { reply({ state: existing.hash === hash ? existing.state : 'request_conflict' }); return; }
        const attempt = { hash, state: 'queued' };
        // Reserve BEFORE enqueue/handler. Duplicate IDs (including a lost HTTP
        // response) observe the old attempt; they can never repeat site input.
        attempts.set(input.requestId, attempt);
        queue = queue.then(async () => {
          if (!alive()) { attempt.state = 'expired'; return; }
          attempt.state = 'running';
          const before = sequence;
          const observeBrowserPage = page => {
            if (!alive() || attempt.state !== 'running') return false;
            try {
              if (!observer.observe(page)) return false;
              // Events are observations since dispatch, not proof that this
              // command caused them. Late events remain available in status.
              attempt.browserSince = before;
              return true;
            } catch { return false; }
          };
          try {
            attempt.result = boundedJson((await handle(command, { observeBrowserPage })) ?? null, MAX_RESULT);
            deliverable({ state: 'completed', result: attempt.result }); attempt.state = 'completed';
          }
          catch { attempt.state = 'outcome_unknown'; }
        });
        reply({ state: attempt.state });
      } catch { if (!response.headersSent) { response.writeHead(400); response.end(); } }
    });
    server.requestTimeout = 30_000; server.headersTimeout = 30_000; server.maxConnections = 8;
    try {
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
      await publishVisualWorkerOwner(file, original, { pid: process.pid, port: server.address().port });
      timer = setTimeout(() => { void close(); }, Math.max(1, original.deadlineAt - Date.now()));
    } catch (error) { await close(); privateFailure(error); }
    return Object.freeze({ publish, close, closed });
  }

  /** Invoked only AFTER the ordinary signed skill/account/session admission.
   * Every short invocation rechecks its own identity; an owner file or caller
   * PID alone never supplies company/release/chat access. No HTTP retry occurs. */
  async function runBrowserControllerCommand({ environment, command }) {
    const binding = browserControllerBinding(environment);
    const file = ownerPath(binding, command.sessionId, resolveWorkspaceBridgeConfigDirectory({ environment }));
    let owner;
    try { await assertAncestors(file); owner = validateOwner(await readVisualOwner(file)); }
    catch (error) { privateFailure(error); }
    if (digest(owner.binding) !== digest(binding) || owner.sessionId !== command.sessionId) fail('BROWSER_CONTROLLER_SESSION_UNAVAILABLE');
    if (!owner.port) return { state: 'not_started', deadlineAt: owner.deadlineAt };
    // A positively dead caller cannot own its old port. Read-only PID probing
    // never authorizes adoption, process termination or a replacement login.
    try { process.kill(owner.pid, 0); } catch { fail('BROWSER_CONTROLLER_SESSION_UNAVAILABLE'); }
    let input = { operation: command.operation };
    if (command.operation === 'status') input.since = command.afterSequence || 0;
    if (command.operation === 'poll') input.requestId = command.requestId;
    if (command.operation === 'submit') {
      try {
        let packet = command.skillInput;
        if (packet === undefined) {
          await assertAncestors(command.inputFile);
          await assertPrivatePathKind(command.inputFile, 'file');
          packet = await readPrivateJsonFile(command.inputFile, { maximumBytes: MAX_INPUT - 1024, fatalUtf8: true });
        } else if (Buffer.byteLength(JSON.stringify(packet), 'utf8') > MAX_INPUT - 1024) {
          fail('BROWSER_CONTROLLER_ARGUMENTS_INVALID');
        }
        // Both routes continue through the same request ID, capability and
        // idempotency checks in the detached worker.
        input = { ...input, requestId: command.requestId, command: packet };
      } catch (error) { privateFailure(error); }
    }
    // The deadline is original, including controller preparation and caller
    // launch. New turns, a new cwd and polling never mint another lease.
    // Closing includes onClose plus retirement of the authenticated owner
    // file. Preserve time for the receipt after the cleanup callback settles.
    try {
      const response = await fetch(`http://127.0.0.1:${owner.port}/command`, {
        method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(input), signal: AbortSignal.timeout(Math.max(1, Math.min(command.operation === 'close' ? 75_000 : 30_000, owner.deadlineAt - Date.now()))),
      });
      if (response.status !== 200) throw new Error();
      let size = 0, chunks = [];
      for await (const chunk of response.body) { size += chunk.length; if (size > 524_288) throw new Error(); chunks.push(chunk); }
      return deliverable(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))));
    } catch { fail('BROWSER_CONTROLLER_TRANSPORT_UNKNOWN'); }
  }

  return { prepareBrowserController, openBrowserController, runBrowserControllerCommand };
})();
export const BROWSER_CONTROLLER_API_VERSION = 1;
export const prepareBrowserController = async options => (await loadBrowserController()).prepareBrowserController(options);
export const openBrowserController = async (descriptor, options) => (await loadBrowserController()).openBrowserController(descriptor, options);
export const runBrowserControllerCommand = async options => (await loadBrowserController()).runBrowserControllerCommand(options);
