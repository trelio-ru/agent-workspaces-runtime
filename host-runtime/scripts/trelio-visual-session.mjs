import { parseSecretControls } from "./trelio-browser-policy.mjs";
import { DESKTOP_PROFILE_ORIGIN } from "./trelio-public-service-diagnostic.mjs";
import { request as requestLoopback } from "node:http";
import { normalizeBusinessFieldPolicy, normalizeLinkedItemPolicy, normalizeVisualReferenceRoutes, validBusinessFieldChecks, validExpectedDocumentUrl } from './trelio-browser-text.mjs';
import { collectCredentialThroughLoopback } from './trelio-remote-mcp.mjs';
import { rememberDiagnosticDetail } from './trelio-diagnostic-observation.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { resolveWorkspaceBridgeConfigDirectory, resolveSkillVisualStorageDirectory, workspaceBridgeClientProfile, readPrivateJsonFile, writePrivateJsonFile, assertPrivatePathKind, renderLocalFormPage, parseAgentSecretTotpValue, deriveAgentSecretTotp } from './trelio-workspace.mjs';
import { prepareVisualPrivateDirectory, prepareVisualLockRoot, visualDependencyEnvironment, loadVisualDependencies } from './trelio-visual-bootstrap.mjs';
import { visualGuestStorageScope, visualStandaloneStorageScope, visualNamedProfileStorageScope, standaloneProfileCatalogue, standaloneChatProfileMode,
  normalizeVisualProfileName, visualStorageScope, ProtectedVisualStore, assertVisualAccountPresent, visualCloseFailureFile } from './trelio-visual-store.mjs';
import { createVisualOriginPolicy, normalizeVisualAttachmentFilePolicy, normalizeVisualAttachmentRedirectDomains, normalizeVisualPickerPaths } from './trelio-visual-browser.mjs';
import { visualStartupDiagnostic, visualStartupReason, validVisualArguments, MAX_VISUAL_PASTE_COMMAND_BYTES,
  standaloneBrowserCommand, standaloneBrowserUsage, visualMcpResult, visualStatus, validateVisualCommandResult } from './trelio-visual-result.mjs';
import { DEFAULT_LEASE_MS, MAX_LEASE_MS, readBrowserSessionBinding, browserExecutionOwner, withBrowserAccountState, browserProfileTooLarge } from './trelio-browser-session.mjs';
import { resolveVisualWorkerNode } from './trelio-visual-node.mjs';
import { nodeChildEnvironment } from './trelio-local-path.mjs';
import { withMirrorRetentionLock } from './trelio-mirror-retention.mjs';
import { normalizeBrowserMailSpec, validateBrowserMailJournal } from './trelio-browser-session.mjs';
export { BROWSER_MAIL_AUTH_API } from './trelio-browser-session.mjs';
export { validateVisualStartupDiagnostic } from './trelio-visual-result.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const busy = () => visualStatus('error', 'session_busy');

// A signed provider can open a single interactive application per saved
// account. A chat may resume its own page, never the other owner's browser.
export const VISUAL_SINGLE_ACCOUNT_SESSION_API = 'trelio.visual-single-account-session/v1';
export const VISUAL_ACCOUNT_QUEUE_API = 'trelio.visual-account-queue/v1';

/** Hold a separate process-owned lock for the browser lifetime. Locking
 * state-control here would deadlock restore/save, and locking only the
 * invocation would let the next chat open a duplicate between two actions.
 * No owner descriptor, profile or cookie is read from the competing chat.
 * The existing PID/nonce lock handles a dead worker. A live one is never
 * evicted on a timer. The caller releases after the original stop/save. */
export async function acquireVisualAccountSession(accountDirectory, signal, waitMs = 1000) {
  const root = path.join(accountDirectory, 'browser-occupancy');
  await prepareVisualLockRoot(root);
  const entered = Promise.withResolvers();
  const stopped = Promise.withResolvers();
  const held = withMirrorRetentionLock(root, () => {
    entered.resolve(true);
    return stopped.promise;
  }, { waitMs, signal });
  // A busy contender never enters the callback. A failed initialization
  // rejects the caller, while release errors remain visible to close().
  if (!await Promise.race([entered.promise, held.then(() => false)])) return null;
  return () => { stopped.resolve(); return held; };
}

export const VISUAL_IDLE_TIMEOUT_MS = 10 * 60_000;

// The extension can wait for two document commits during startup. An input
// can include request pacing, the native action and a fresh observation.
// These are transport budgets only: they cannot renew a browser lease.
export const VISUAL_STARTUP_MS = 75_000;
export const VISUAL_COMMAND_MS = 90_000;
// Graceful shutdown joins the outstanding command, asks for the last cookie
// snapshot, closes the child and saves the protected profile before replying.
export const VISUAL_SHUTDOWN_MS = 300_000;

/** The queue orders admission only. A worker keeps its entry command in RAM,
 * never another chat's form, account secret or control address. The same
 * occupancy lock as the original immediate mode still protects the browser,
 * including when a previous version is running during an upgrade.
 *
 * Enqueue, cancel and promote share one short critical section. An arriving
 * client cannot overtake the first waiter between release and its next wait.
 * The worker calls this only from its serialized command or shutdown path. */
export async function updateVisualAccountQueue(directory, ticket, { cancel = false, signal } = {}) {
  const root = path.join(directory, 'browser-queue');
  const file = path.join(root, 'waiting.json');
  await prepareVisualLockRoot(root);
  let release;
  try {
    const result = await withMirrorRetentionLock(root, async () => {
      const { waiting = [] } = await readPrivateJsonFile(file);
      const now = Date.now();
      const live = waiting.filter(item => {
        // The absolute lease never extends. Only a definitely dead process
        // can be removed early. A suspended live browser owns an independent
        // lock which is never evicted by this queue.
        if (item.deadlineAt <= now || (cancel && item.id === ticket.id)) return false;
        if (item.pid !== process.pid) {
          try { process.kill(item.pid, 0); } catch (error) {
            if (error.code === 'ESRCH') return false;
            throw error;
          }
        }
        return true;
      });
      let changed = live.length !== waiting.length;
      let position = live.findIndex(item => item.id === ticket.id) + 1;
      if (!cancel) {
        signal?.throwIfAborted();
        if (now >= ticket.deadlineAt) throw Object.assign(Error('lease_expired'), { code: 'lease_expired' });
        if (!position) {
          position = live.push({ id: ticket.id, pid: process.pid, deadlineAt: ticket.deadlineAt });
          changed = true;
        }
        if (position === 1) {
          // One nonblocking attempt under the queue lock. Any longer wait
          // runs outside both locks, so a close can withdraw another ticket.
          release = await acquireVisualAccountSession(directory, signal, 0);
          if (release) { live.shift(); changed = true; }
        }
      }
      if (changed) await writePrivateJsonFile(file, { waiting: live });
      return { position, release };
    }, { signal });
    if (result.skipped) throw new Error('VISUAL_QUEUE_BUSY');
    return result;
  } catch (error) {
    // Admission may have succeeded before persisting the shorter queue
    // failed. No browser exists yet and nobody else can release this claim.
    await release?.();
    throw error;
  }
}

/** A host-owned idle clock, independent of the signed absolute browser lease.
 * Status/wait and extension heartbeats cannot keep an abandoned window alive.
 * Only validated working commands reserve activity; a bounded command already
 * in progress finishes before its idle period begins. No browser input is
 * retried, and a fired clock cannot be revived by a late queued invocation.
 * Clock/timer injection is an in-process test seam, never a model/owner option.
 */
export function createVisualIdleSupervisor({ onIdle, now = () => performance.now(),
  schedule = setTimeout, cancel = clearTimeout } = {}) {
  if (typeof onIdle !== 'function') throw new Error('VISUAL_IDENTITY_INVALID');
  let timer, stopped = false, pending = 0, lastActivity = now();
  const working = new Set(['setup', 'ready', 'navigate', 'screenshot', 'read-text', 'read-dom', 'read-error-text',
    'click', 'select-option', 'follow-link', 'type-text', 'paste-table', 'key', 'scroll', 'submit', 'request-ready', 'resume-browser', 'show-login',
    'attachment-size', 'download-attachment', 'download-audio', 'upload-files', 'upload-files-with-receipt', 'authenticate', 'authenticate-mail',
    'credentials-setup', 'credentials-forget']);
  const arm = () => {
    cancel(timer);
    if (stopped || pending) return;
    timer = schedule(() => {
      if (stopped || pending) return;
      if (now() - lastActivity < VISUAL_IDLE_TIMEOUT_MS) { arm(); return; }
      stopped = true;
      onIdle();
    }, Math.max(1, VISUAL_IDLE_TIMEOUT_MS - (now() - lastActivity)));
    timer?.unref?.();
  };
  arm();
  return {
    stop() { stopped = true; cancel(timer); },
    async run(operation, args, action) {
      // A suspended process can receive a command before its overdue timer
      // callback is dispatched. Refuse that late input at the same boundary.
      if(!stopped&&!pending&&now()-lastActivity>=VISUAL_IDLE_TIMEOUT_MS){
        stopped=true;cancel(timer);onIdle();
      }
      if (stopped) return visualStatus('error', 'session_closed');
      const active = working.has(operation) && validVisualArguments(operation, args);
      if (!active) return action();
      pending++; cancel(timer);
      try { return await action(); }
      finally { pending--; lastActivity = now(); arm(); }
    },
  };
}

/** Serialize ONLY the small owner descriptor, never browser/network work.
 * Windows MoveFileEx can refuse replacement while a reader has the original
 * file open, despite delete sharing. The parent startup poll and child publish
 * must therefore share the SAME PID-owned private directory mutex used by
 * mirror readers. Age cannot evict a paused live reader. Its empty root is
 * outside `active`, so recovery/shutdown can remove that exact claim directory.
 * No failed write, ACL operation, browser action or credential input is retried.
 */
export async function withVisualOwnerFileLock(file, action) {
  if (!path.isAbsolute(file) || path.basename(file) !== 'owner.json'
      || path.basename(path.dirname(file)) !== 'active' || typeof action !== 'function') {
    throw new Error('VISUAL_IDENTITY_INVALID');
  }
  const root = path.join(path.dirname(path.dirname(file)), 'owner-control');
  await prepareVisualLockRoot(root);
  let entered = false;
  const result = await withMirrorRetentionLock(root, async () => {
    entered = true;
    return action();
  }, { waitMs: 30_000 });
  // Busy is a refusal, never an empty descriptor or permission to rerun work.
  if (!entered) throw new Error('VISUAL_OWNER_BUSY');
  return result;
}
export const readVisualOwner = file => withVisualOwnerFileLock(file,
  () => readPrivateJsonFile(file, { maximumBytes: 65_536 }));

// An idle timeout or native Quit has no waiting caller. Keep the last refusal
// outside the short-lived claim, in the same private execution directory.
// Only the reason and binding digests survive. No profile, token or browser
// output is copied. A later successful close supersedes this observation.
const closeReasons = new Set(['profile_too_large', 'browser_process_lost', 'storage_unavailable', 'operation_failed']);
const settlementKey = (scope, executionOwner, companyId) => hash(['visual-close/v1', scope, executionOwner, companyId]);
export const retireVisualWorkerOwner = (file, owner, outcome) => withVisualOwnerFileLock(file, async () => {
  const current = await readPrivateJsonFile(file, { maximumBytes: 65_536 });
  if (current.token !== owner.token) return;
  const receipt = visualCloseFailureFile(path.dirname(path.dirname(file)));
  try {
    if (outcome.state === 'error') {
      const reason = closeReasons.has(outcome.reason) ? outcome.reason : 'operation_failed';
      const companyId = current.mailIdentity?.companyId;
      await writePrivateJsonFile(receipt, { schemaVersion: 1, bindingHash: current.bindingHash, reason,
        ...(companyId && current.executionOwner ? { settlement: settlementKey(current.scope, current.executionOwner, companyId) } : {}) });
    } else {
      await fs.unlink(receipt).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  } finally {
    // Even a full disk must not strand an already stopped browser's claim.
    await fs.unlink(file);
    await fs.rmdir(path.dirname(file));
  }
});

async function lastCloseFailure(directory, selector) {
  const receipt = await readPrivateJsonFile(visualCloseFailureFile(directory), { maximumBytes: 1024 });
  if (receipt.schemaVersion === 1 && closeReasons.has(receipt.reason) && selector(receipt)) return receipt.reason;
}

export const publishVisualWorkerOwner = (file, original, update) => withVisualOwnerFileLock(file, async () => {
  const current = await readPrivateJsonFile(file, { maximumBytes: 65_536 });
  // The mutex does not confer ownership. Recheck the COMPLETE original claim
  // and its absolute lease after waiting, immediately before the one write.
  if (hash(current) !== hash(original) || Object.hasOwn(original, 'port') || original.deadlineAt <= Date.now()
      || !Number.isSafeInteger(update.pid) || update.pid <= 0
      || !Number.isInteger(update.port) || update.port < 1 || update.port > 65535
      || Object.keys(update).sort().join() !== 'pid,port') throw new Error('VISUAL_IDENTITY_INVALID');
  await writePrivateJsonFile(file, { ...original, pid: update.pid, port: update.port });
});

/** This binding is supplied by the verified package host, never CLI arguments. */
export function visualSessionBinding(env = process.env) {
  const account = JSON.parse(env.TRELIO_SKILL_ACCOUNT_JSON || 'null');
  const guestProfile = env.TRELIO_SKILL_VISUAL_GUEST_PROFILE === '1';
  let lease;
  try { lease = readBrowserSessionBinding({ environment: env, expectedSessionClass: 'protected-snapshot' }); }
  catch { throw new Error('VISUAL_IDENTITY_INVALID'); }
  const currentProfile = workspaceBridgeClientProfile() ?? 'base';
  const storageProfile = account?.storageProfile;
  // A hook-free client used to get a separate implicit live browser from its
  // separate root. Preserve that isolation when using another client's vault.
  // An observed chat owner always wins and the original client's old lease
  // remains reachable through its unchanged implicit address.
  const executionOwner = browserExecutionOwner(env) || (account && storageProfile && currentProfile !== storageProfile
    ? hash(['visual-client/v1', currentProfile]) : null);
  const binding = {
    origin: new URL(env.TRELIO_ORIGIN || DESKTOP_PROFILE_ORIGIN).origin,
    skillId: env.TRELIO_SKILL_ID,
    ...(guestProfile ? { guestProfile: true } : { accountId: account?.id }),
    companyId: env.TRELIO_SKILL_COMPANY_ID,
    memberId: env.TRELIO_SKILL_MEMBER_ID,
    // Account storage remains reusable; a live browser and its close/input
    // authority belong to one observed execution owner only.
    ...(executionOwner ? { executionOwner } : {}),
  };
  if ((guestProfile ? account !== null : !uuid.test(binding.accountId))
    || !uuid.test(binding.companyId) || !uuid.test(binding.memberId)
    || lease.manualAssist !== true || lease.startedAt > Date.now() + 5000) throw new Error('VISUAL_IDENTITY_INVALID');
  // Only a selected account can reuse a disk snapshot across its explicitly
  // bound companies. A guest's snapshot stays within the current membership.
  const scope = guestProfile ? visualGuestStorageScope(binding) : visualStorageScope(binding);
  return { ...binding, scope, bindingHash: hash(binding), deadlineAt: lease.deadlineAt,
    ...(storageProfile !== undefined ? { storageProfile } : {}) };
}

function validOwner(owner, binding) {
  return owner?.schemaVersion === 1 && owner.scope === binding.scope && /^[0-9a-f]{64}$/u.test(owner.bindingHash)
    && /^[0-9a-f]{64}$/u.test(owner.token) && Number.isSafeInteger(owner.deadlineAt)
    && Number.isSafeInteger(owner.pid) && owner.pid > 0;
}

const startupDiagnosticsHeader = 'x-trelio-visual-startup-diagnostics';
const startupDiagnosticsVersion = '2';
const profileLimitHeader = 'x-trelio-visual-profile-limit';

const maximumVisualReplyBytes = 3 * 1024 * 1024;

// This exact loopback response is withheld until the browser has a complete
// verified file receipt. Use the existing owner lease at this IPC boundary,
// independent of Undici's internal header deadline and of the file idle clock.
const requestVisualDownload = (owner, headers, body, signal) => new Promise((resolve, reject) => {
  const request = requestLoopback({ host: "127.0.0.1", port: owner.port, method: "POST",
    path: "/command", signal, headers: { ...headers, "content-length": String(Buffer.byteLength(body)) },
  }, async response => {
    try {
      if (response.statusCode !== 200 || Number(response.headers["content-length"] || 0) > maximumVisualReplyBytes) {
        throw new Error("VISUAL_WORKER_UNAVAILABLE");
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of response) {
        size += chunk.length;
        if (size > maximumVisualReplyBytes) throw new Error("VISUAL_RESULT_INVALID");
        chunks.push(chunk);
      }
      resolve(Buffer.concat(chunks, size).toString("utf8"));
    } catch (error) {
      response.destroy();
      reject(error);
    }
  });
  request.once("error", reject);
  request.end(body);
});

async function request(owner, operation, args, signal) {
  const headers = { authorization: 'Bearer ' + owner.token, 'content-type': 'application/json',
    [startupDiagnosticsHeader]: startupDiagnosticsVersion, [profileLimitHeader]: '1' };
  const body = JSON.stringify({ operation, args });
  const download = ['attachment-size', 'download-attachment', 'download-audio'].includes(operation);
  // Leave time to deliver a confirmed result after the relevant worker
  // stage. A close must still be observed when the input lease has expired.
  const work = operation === 'close' ? VISUAL_SHUTDOWN_MS
    : ['navigate', 'wait', 'setup', 'ready'].includes(operation) ? VISUAL_STARTUP_MS + VISUAL_COMMAND_MS
    : operation.startsWith('upload-files') ? 30_000 + VISUAL_COMMAND_MS
    : VISUAL_COMMAND_MS;
  const localLimit = AbortSignal.timeout(download ? Math.max(1, owner.deadlineAt - Date.now()) : work + 10_000);
  const requestSignal = signal ? AbortSignal.any([signal, localLimit]) : localLimit;
  let text;
  if (download) {
    text = await requestVisualDownload(owner, headers, body, requestSignal);
  } else {
    const response = await fetch('http://127.0.0.1:' + owner.port + '/command', {
      method: 'POST', headers, body, signal: requestSignal, redirect: 'error',
    });
    if (response.status !== 200 || Number(response.headers.get('content-length') || 0) > maximumVisualReplyBytes) throw new Error('VISUAL_WORKER_UNAVAILABLE');
    text = await response.text();
    if (Buffer.byteLength(text) > maximumVisualReplyBytes) throw new Error('VISUAL_RESULT_INVALID');
  }
  return validateVisualCommandResult(JSON.parse(text), operation, args);
}

/** Re-enter an already admitted worker using the same account/execution
 * binding as normal visual commands. The session ID is a stale-call guard,
 * not a lookup key or a capability to reach another owner's browser. */
export async function resumeVisualBrowserSession({ env, sessionId, fixture }) {
  const binding = visualSessionBinding(env);
  const configDirectory = fixture?.directory || resolveSkillVisualStorageDirectory(binding.storageProfile);
  const accountDirectory = path.join(configDirectory, 'visual-browser', binding.scope);
  const directory = binding.executionOwner
    ? path.join(accountDirectory, 'sessions', binding.executionOwner) : accountDirectory;
  const active = path.join(directory, 'active');
  try {
    await assertPrivatePathKind(active, 'directory');
    const owner = await readVisualOwner(path.join(active, 'owner.json'));
    if (!validOwner(owner, binding) || owner.bindingHash !== binding.bindingHash) return busy();
    if (owner.deadlineAt <= Date.now()) return visualStatus('error', 'lease_expired');
    if (!Number.isInteger(owner.port) || owner.port <= 0 || owner.port >= 65536) return visualStatus('preparing');
    return await request(owner, 'resume-browser', { sessionId });
  } catch (error) {
    if (error.code === 'ENOENT') return visualStatus('error', 'session_closed');
    return visualStatus('error', 'operation_failed', { diagnostic: visualStartupDiagnostic('worker_request', undefined, error) });
  }
}

async function requestVisualSecret(owner, body, signal) {
  const response = await fetch(`http://127.0.0.1:${owner.port}/secret-browser`, {
    method: 'POST', headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body), signal, redirect: 'error',
  });
  if (response.status !== 200 || Number(response.headers.get('content-length') || 0) > 1024)
    throw new Error('VISUAL_WORKER_UNAVAILABLE');
  const result = await response.text();
  if (Buffer.byteLength(result) > 1024) throw new Error('VISUAL_RESULT_INVALID');
  return JSON.parse(result);
}

function assertVisualSecretOrigin(origin) {
  if (typeof origin !== 'string' || origin.length > 512) throw Error('VISUAL_IDENTITY_INVALID');
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin) throw Error('VISUAL_IDENTITY_INVALID');
}

async function observeVisualTarget({ owner, selected, deadline, unavailable }) {
  const { SecretBrowserFillError, isSecretBrowserFillReason } = await import('./trelio-secret-browser.mjs');
  const result = await requestVisualSecret(owner, { operation: 'observe', sessionId: selected.sessionId,
    frameId: selected.frameId, expectedOrigin: selected.targetOrigin }, deadline).catch(() => { throw unavailable(); });
  if (result?.state !== 'observed' || Object.keys(result).sort().join(',') !== 'observedFrameSha256,state,targetOrigin,targetUrlSha256'
    || result.targetOrigin !== selected.targetOrigin || !/^[a-f0-9]{64}$/u.test(result.targetUrlSha256 ?? '')
    || !/^[a-f0-9]{64}$/u.test(result.observedFrameSha256 ?? ''))
    throw new SecretBrowserFillError('Не удалось подтвердить адрес наблюдаемой формы.',
      isSecretBrowserFillReason(result?.reasonCode) ? result.reasonCode : 'adapter_error');
  return { targetOrigin: result.targetOrigin, targetUrlSha256: result.targetUrlSha256, observedFrameSha256: result.observedFrameSha256 };
}

async function prepareVisualSecret({ selected, context, observed, targetUrl, deadline, unavailable }) {
  const { SecretBrowserFillError, isSecretBrowserFillReason } = await import('./trelio-secret-browser.mjs');
  const { browserFillBinding } = await import('./trelio-secret-browser-native.mjs');
  const binding = browserFillBinding(context);
  if (observed && binding.targetOrigin !== observed.targetOrigin)
    throw new SecretBrowserFillError('Наблюдаемый origin не совпадает с grant.', 'target_origin_changed');
  const target = observed ? { observation: { sessionId: observed.sessionId, frameId: observed.frameId } } : { targetUrl };
  const prepared = await requestVisualSecret(selected, { operation: 'prepare', context: binding, ...target }, deadline)
    .catch(() => { throw unavailable(); });
  if (prepared?.state !== 'ready' || !uuid.test(prepared.handle ?? '')
    || Object.keys(prepared).sort().join(',') !== 'handle,state')
    throw new SecretBrowserFillError('Проверка managed-формы завершилась отказом.',
      isSecretBrowserFillReason(prepared?.reasonCode) ? prepared.reasonCode : 'adapter_error');
  let used = false;
  return {
    surface: 'managed',
    async fill({ secretValues }) {
      if (used) throw new SecretBrowserFillError('Повторная передача секрета запрещена.');
      used = true;
      const result = await requestVisualSecret(selected, { operation: 'fill', handle: prepared.handle, secretValues }, deadline);
      return result?.outcome === 'succeeded' && Object.keys(result).join(',') === 'outcome'
        ? { outcome: 'succeeded' }
        : { outcome: 'failed', reasonCode: isSecretBrowserFillReason(result?.reasonCode) ? result.reasonCode : 'adapter_error' };
    },
    // Even if the original action was cancelled, discard this handle with
    // a bounded release-only request. Failed or expired fills cannot submit.
    close: () => requestVisualSecret(selected, { operation: 'release', handle: prepared.handle }, AbortSignal.timeout(30_000)).catch(() => {}),
  };
}

/** Cleanup needs no business authority: it can only stop this exact observed
 * execution's windows, never erase auth or input into a page. Inspect private
 * structural claims without following symlinks; request their authenticated
 * graceful close rather than killing a PID recovered from disk. The caller
 * invokes this only after a genuine native pass/intake settlement receipt.
 */
export async function closeVisualExecutionSessions({ companyId, runtimeSessionId, directory=resolveWorkspaceBridgeConfigDirectory() }) {
  if(!uuid.test(companyId??'')||!uuid.test(runtimeSessionId??''))throw new Error('VISUAL_IDENTITY_INVALID');
  const executionOwner=browserExecutionOwner({TRELIO_SKILL_RUNTIME_SESSION_ID:runtimeSessionId});
  const root=path.join(directory,'visual-browser');
  try{await assertPrivatePathKind(root,'directory');}catch(error){if(error.code==='ENOENT')return;throw error;}
  const entries=await fs.readdir(root,{withFileTypes:true});
  if(entries.length>1024)throw new Error('VISUAL_IDENTITY_INVALID');
  let failed=false, saveFailure;
  // Keep the most actionable confirmed reason across all owned windows.
  // An unrelated timeout must not erase a diagnosed size refusal.
  const recordRefusal = reason => {
    if (reason === 'profile_too_large') saveFailure = browserProfileTooLarge();
    else saveFailure ??= Object.assign(new Error('VISUAL_PROFILE_SAVE_FAILED'), { code: 'VISUAL_PROFILE_SAVE_FAILED' });
  };
  // Keep one finite settlement deadline across the account inventory.
  // Even the final close receipt may include a native shutdown and save.
  const signal = AbortSignal.timeout(VISUAL_SHUTDOWN_MS + 30_000);
  for(const entry of entries){
    if(signal.aborted){failed=true;break;}
    if(!entry.isDirectory()||!/^[a-f0-9]{64}$/u.test(entry.name))continue;
    const account=path.join(root,entry.name),session=path.join(account,'sessions',executionOwner);
    try{
      for(const value of [account,path.join(account,'sessions'),session])await assertPrivatePathKind(value,'directory');
      const active=path.join(session,'active'), file=path.join(active,'owner.json');
      const owner = await withVisualOwnerFileLock(file, async () => {
        try {
          await assertPrivatePathKind(active,'directory');
          const current = await readPrivateJsonFile(file, { maximumBytes: 65_536 });
          if (Object.keys(current).length) return current;
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        // A detached worker can settle before the business receipt arrives.
        // Read its result under the same mutex used to retire that claim.
        const key = settlementKey(entry.name, executionOwner, companyId);
        const reason = await lastCloseFailure(session, receipt => receipt.settlement === key);
        if (reason) recordRefusal(reason);
      });
      if (!owner) continue;
      if(owner.executionOwner!==executionOwner||owner.mailIdentity?.companyId!==companyId
        ||owner.scope!==entry.name||!/^[a-f0-9]{64}$/u.test(owner.token??'')
        ||!Number.isInteger(owner.port)||owner.port<1||owner.port>65535)continue;
      // The control channel can succeed while the stopped profile fails to
      // persist. Preserve that refusal while visiting the other owned windows.
      const outcome = await request(owner,'close',{},signal);
      if (outcome.state === 'error') recordRefusal(outcome.reason);
      else if (outcome.state !== 'closed') failed = true;
    }catch(error){if(error.code!=='ENOENT')failed=true;}
  }
  // One already stopped/unreachable owner must not strand this execution's
  // other windows. Report only a fixed cleanup category after visiting all
  // claims; the committed business result and saved auth remain untouched.
  if(saveFailure)throw saveFailure;
  if(failed)throw new Error('VISUAL_CLEANUP_PENDING');
}

export const VISUAL_AUDIO_DOWNLOAD_API = 'trelio.visual-audio-download/v1';
export const VISUAL_ATTACHMENT_FILE_API = 'trelio.visual-attachment-file/v1';
export const VISUAL_MARKDOWN_ATTACHMENT_API = 'trelio.visual-markdown-attachment/v1';
export const VISUAL_TSV_ATTACHMENT_API = 'trelio.visual-tsv-attachment/v1';
export const VISUAL_EPUB_ATTACHMENT_API = 'trelio.visual-epub-attachment/v1';
export const VISUAL_PREPARED_ATTACHMENT_API = 'trelio.visual-prepared-attachment/v1';
export const VISUAL_PDF_FORM_DOWNLOAD_API = 'trelio.visual-pdf-form-download/v1';
export const VISUAL_TEMPORARY_PDF_FORM_DOWNLOAD_API = 'trelio.visual-temporary-pdf-form-download/v1';
export { INLINE_TEXT_KIND as VISUAL_INLINE_TEXT_API } from './trelio-visual-result.mjs';
export const VISUAL_ATTACHMENT_REDIRECT_API = 'trelio.visual-attachment-redirect/v1';
export const VISUAL_DOCUMENT_REFERENCE_API = 'trelio.visual-document-reference/v2';
export const VISUAL_ORDERED_ITEMS_API = 'trelio.visual-ordered-items/v1';
export const VISUAL_ORDERED_NUMBER_API = 'trelio.visual-ordered-number/v1';
export const VISUAL_ORDERED_SELECTION_MARKER_API = 'trelio.visual-ordered-selection-marker/v1';
export const VISUAL_ORDERED_DOTTED_IDS_API = 'trelio.visual-ordered-dotted-ids/v1';
export const VISUAL_ORDERED_DOCUMENT_TREE_API = 'trelio.visual-ordered-document-tree/v1';
export const VISUAL_TEMPORARY_DOWNLOAD_API = 'trelio.visual-temporary-download/v2';
export const VISUAL_PNG_THUMBNAIL_API = 'trelio.visual-png-thumbnail/v1';
export const VISUAL_SVG_THUMBNAIL_API = 'trelio.visual-svg-thumbnail/v1';
export const VISUAL_ROW_CONTROLS_API = 'trelio.visual-row-controls/v1';
export const VISUAL_ROW_VIEWPORT_API = 'trelio.visual-row-viewport/v1';
export const VISUAL_ROW_DETAILS_API = 'trelio.visual-row-details/v1';
export const VISUAL_LIST_ITEMS_API = 'trelio.visual-list-items/v1';
export const VISUAL_LIST_FIELDS_API = 'trelio.visual-list-fields/v1';
export const VISUAL_EMBEDDED_BUTTON_API = 'trelio.visual-embedded-button/v1';
export const VISUAL_EMBEDDED_ITEM_ACTION_API = 'trelio.visual-embedded-item-action/v1';
export const VISUAL_LABELLED_BUTTON_API = 'trelio.visual-labelled-button/v1';
export const VISUAL_CONTROL_MATCH_API = 'trelio.visual-control-match/v1';
export const VISUAL_RENDERED_CONTROL_MATCH_API = 'trelio.visual-rendered-control-match/v1';
export const VISUAL_SCROLLPORT_MATCH_API = 'trelio.visual-scrollport-match/v1';
export const VISUAL_SELECTED_CONTROL_MATCH_API = 'trelio.visual-selected-control-match/v1';
export const VISUAL_EMBEDDED_TEXT_API = 'trelio.visual-embedded-text/v1';
export const VISUAL_EXACT_PAGE_CONTROLS_API = 'trelio.visual-exact-page-controls/v1';
export const VISUAL_EXACT_PAGE_FIELDS_API = 'trelio.visual-exact-page-fields/v1';
export const VISUAL_COPIED_REFERENCE_API = 'trelio.visual-copied-reference/v1';
export const VISUAL_COPIED_DISCUSSION_API = 'trelio.visual-copied-discussion/v1';
export const VISUAL_ALT_SHIFT_S_API = 'trelio.visual-alt-shift-s/v1';
export const VISUAL_FOCUSED_TEXTBOX_API = 'trelio.visual-focused-textbox/v1';
export const VISUAL_UNLABELLED_TEXTBOXES_API = 'trelio.visual-unlabelled-textboxes/v1';
export const VISUAL_EMBEDDED_CONTROL_READ_API = 'trelio.visual-embedded-control-read/v1';
export const VISUAL_EMBEDDED_CONTROL_INPUT_API = 'trelio.visual-embedded-control-input/v1';
// Signed provider opt-in; ordinary CLI/MCP arguments never select this policy.
export const VISUAL_EXTERNAL_NAVIGATION_API = 'trelio.visual-external-navigation/v1';
// Signed providers can retain the complete auth state of their own isolated
// profile for webmail/SSO flows whose redirect domains are not known in advance.
export const VISUAL_PROFILE_AUTH_API = 'trelio.visual-profile-auth/v1';
// Signed providers select presentation in their implementation, never through
// model argv or inherited environment. Legacy providers keep ordinary windows.
export const VISUAL_PRESENTATION_API = 'trelio.visual-presentation/v1';
export const VISUAL_SEMANTIC_CONTROLS_API = 'trelio.visual-semantic-controls/v1';
export const VISUAL_FORM_CHECKS_API = 'trelio.visual-form-checks/v1';
export const VISUAL_MANUAL_COMPLETION_API = 'trelio.visual-manual-completion/v1';
export const VISUAL_PUBLIC_SEARCH_RECOVERY_API = 'trelio.visual-public-search-recovery/v1';
export const VISUAL_LINKED_ITEMS_API = 'trelio.visual-linked-items/v1';
export const VISUAL_EXACT_PAGE_ROUTE_API = 'trelio.visual-exact-page-route/v1';

/** Read-only, signed completion evidence for a human login. Every selector in
 * one alternative must be uniquely visible on its exact origin/path. Separate
 * from credential recipes: no fields, secrets or inputs become available, and
 * model argv cannot select a completion rule. */
export function normalizeVisualManualCompletion(value, { origins, fixtureOnly = false }) {
  if (value == null) return null;
  if (!exact(value, ['success', 'publicSearch']) || !Array.isArray(value.success) || !value.success.length
      || value.success.length > 4 || Buffer.byteLength(JSON.stringify(value)) > 8192) fail('invalid_input');
  const normalizeRoute = (item, keys) => {
    if (!exact(item, keys)
        || typeof item.origin !== 'string' || !origins.includes(item.origin)) fail('invalid_input');
    const url = new URL(item.origin);
    if (url.origin !== item.origin || url.username || url.password
        || url.protocol !== 'https:' && !fixtureOnly) fail('invalid_input');
    if (typeof item.pathPrefix !== 'string' || !item.pathPrefix.startsWith('/')
        || item.pathPrefix.startsWith('//') || item.pathPrefix.length > 1024
        || /[\x00-\x20\x7f?#\\]/u.test(item.pathPrefix)
        || new URL(item.pathPrefix, item.origin).pathname !== item.pathPrefix) fail('invalid_input');
    return { origin: item.origin, pathPrefix: item.pathPrefix };
  };
  const success = value.success.map(item => {
    const route = normalizeRoute(item, ['origin', 'pathPrefix', 'selectors', 'blocked']);
    if (!Array.isArray(item.selectors) || !item.selectors.length || item.selectors.length > 8
        || !item.selectors.every(selector) || new Set(item.selectors).size !== item.selectors.length
        || !Array.isArray(item.blocked) || item.blocked.length > 8 || !item.blocked.every(selector)) fail('invalid_input');
    return { ...route, selectors: item.selectors.slice(), blocked: item.blocked.slice() };
  });
  if (value.publicSearch === undefined) return { success };
  const search = value.publicSearch;
  if (!exact(search, ['parameter', 'field', 'captcha'])
    || typeof search.parameter !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/u.test(search.parameter)
    || !selector(search.field) || !Array.isArray(search.captcha) || !search.captcha.length || search.captcha.length > 4) fail('invalid_input');
  const captcha = search.captcha.map(item => {
    const route = normalizeRoute(item, ['origin', 'pathPrefix', 'selector']);
    if (!selector(item.selector)) fail('invalid_input');
    return { ...route, selector: item.selector };
  });
  return { success, publicSearch: { parameter: search.parameter, field: search.field, captcha } };
}

function validStandaloneVisualCommand(operation, args) {
  // The public signature already excluded private worker options. Commands
  // without parameters (including wait and close) have no values to check.
  if (!Object.keys(args).length) return true;
  if (!validVisualArguments(operation, args)) return false;
  if (operation === 'read-dom') return true;
  if (operation === 'navigate' || operation === 'setup') {
    return typeof args.url === 'string' && args.url.length > 0 && args.url.length <= 4096;
  }
  if (operation === 'read-text') {
    return (!Object.hasOwn(args, 'includeControls') || typeof args.includeControls === 'boolean')
      && (!Object.hasOwn(args, 'query') || typeof args.query === 'string' && args.query.length <= 120)
      && (!Object.hasOwn(args, 'offset') || Number.isInteger(args.offset) && args.offset >= 0 && args.offset <= 100_000);
  }
  if (typeof args.frameId !== 'string' || !uuid.test(args.frameId)) return false;
  if (operation === 'type-text') return typeof args.text === 'string' && args.text.length > 0 && args.text.length <= 4000;
  if (operation === 'key') return typeof args.key === 'string' && args.key.length > 0 && args.key.length <= 32;
  // validVisualArguments already checked the alternative { frameId, name }
  // shape. The worker owns the list of buttons that the caller actually saw.
  if (operation === 'click' && Object.hasOwn(args, 'name')) return true;
  const coordinate = value => Number.isSafeInteger(value) && value >= 0;
  const delta = value => Number.isInteger(value) && Math.abs(value) <= 1600;
  return coordinate(args.x) && coordinate(args.y)
    && (operation !== 'scroll' || (delta(args.deltaY) && (args.deltaX === undefined || delta(args.deltaX))));
}

const STANDALONE_CHAT_PROFILE = 'chat';

async function readStandaloneProfiles({ origin, directory, name, mode, signal }) {
  try {
    const catalogue = await standaloneProfileCatalogue({
      origin, directory: directory ?? resolveWorkspaceBridgeConfigDirectory(), name, mode, signal,
    });
    return { catalogue };
  } catch (error) {
    signal?.throwIfAborted();
    if (name !== undefined && error?.code === 'VISUAL_PROFILE_CATALOGUE_FULL') return { reason: 'profile_catalogue_full' };
    const reasons = {
      VISUAL_STORAGE_CORRUPT: 'storage_corrupt',
      BROWSER_SESSION_STATE_BUSY: 'session_busy',
    };
    return { reason: Object.hasOwn(reasons, error?.code) ? reasons[error.code] : 'storage_unavailable' };
  }
}

const standaloneProfileResult = metadata => {
  const result = { content: [{ type: 'text', text: JSON.stringify(metadata) }] };
  // Profile selection can refuse before any live worker exists. Only the
  // closed reason crosses the reporting boundary, never a profile locator.
  return metadata.state === 'error'
    ? rememberDiagnosticDetail({ ...result, isError: true }, { kind: 'visual', stage: 'visual_profile', reason: metadata.reason })
    : result;
};

// Launch, observation and delivery must agree on the same live owner. A
// named profile survives a chat, but its open window belongs to just one.
function standaloneBinding(scope, ownerScope = scope) {
  return { scope, bindingHash: scope === ownerScope ? hash(['standalone-browser/v1', scope])
    : hash(['standalone-named-browser/v1', scope, ownerScope]), deadlineAt: Date.now() + DEFAULT_LEASE_MS };
}

async function standaloneSecretWorker({ origin, owner, profileId, directory = resolveSkillVisualStorageDirectory() }) {
  const ownerScope = visualStandaloneStorageScope({ origin, kind: owner.kind, id: owner.id });
  const scope = profileId ? visualNamedProfileStorageScope({ origin, profileId: profileId.toLowerCase() }) : ownerScope;
  const binding = standaloneBinding(scope, ownerScope);
  // Never launch, restore, scan profiles or navigate during a checkout.
  // The host supplies the thread/connection independently on each call.
  const active = path.join(directory, 'visual-browser', scope, 'active');
  await assertPrivatePathKind(active, 'directory');
  const worker = await readVisualOwner(path.join(active, 'owner.json'));
  if (!validOwner(worker, binding) || worker.standaloneBrowser !== true || worker.bindingHash !== binding.bindingHash
    || worker.deadlineAt <= Date.now() || !Number.isInteger(worker.port) || worker.port < 1 || worker.port > 65535)
    throw Error('VISUAL_WORKER_UNAVAILABLE');
  return worker;
}

export async function prepareStandaloneVisualSecret({ origin, owner, observation, context, directory }) {
  const { SecretBrowserFillError } = await import('./trelio-secret-browser.mjs');
  const unavailable = () => new SecretBrowserFillError('Не удалось подтвердить исходную вкладку Fippo.', 'browser_unavailable');
  if (!observation?.observedFrameSha256 || observation.observedFrameSha256 !== context.browserSteps?.[0]?.observedFrameSha256)
    throw unavailable();
  const selected = await standaloneSecretWorker({ origin, owner, profileId: observation.profileId, directory })
    .catch(() => { throw unavailable(); });
  // The worker recomputes the digest using its own session, the exact
  // observation and the server binding before it reserves the form.
  return prepareVisualSecret({ selected, context, observed: { ...observation, targetOrigin: context.targetOrigin },
    deadline: AbortSignal.timeout(40_000), unavailable });
}

/** Native MCP still owns the live browser identity. A named profile selector
 * identifies only reusable local state, never another chat's active browser.
 */
export async function runStandaloneVisualBrowser({ origin, owner, input, signal, directory, run = runVisualSession, onInvalidInput }) {
  const { operation, args: supplied = {}, profileId } = input ?? {};
  const chatProfile = profileId === STANDALONE_CHAT_PROFILE;
  const command = standaloneBrowserCommand(operation);
  // This refusal precedes profile lookup, protected observation and browser
  // dispatch. A worker error, by contrast, may already have spent a frame.
  const invalid = (problem = '') => {
    // Report only which branch ran. The diagnostic callback never receives
    // the command, profile, arguments or model-facing correction text.
    onInvalidInput?.();
    return standaloneProfileResult({
      state: 'error', reason: 'invalid_input',
      instruction: ['No browser action was dispatched.', problem, standaloneBrowserUsage(operation, input)].filter(Boolean).join(' '),
    });
  };
  if (!command) return invalid();
  if (!exact(input, ['operation', 'args', 'profileId'])) return invalid('Remove unsupported top level fields.');
  if (profileId !== undefined && (command.catalogue || !chatProfile && (typeof profileId !== 'string' || !uuid.test(profileId))))
    return invalid('Invalid profileId for this operation.');
  const { required = [], optional = [] } = command;
  if (!exact(supplied, [...required, ...optional]) || !required.every(name => Object.hasOwn(supplied, name)))
    return invalid();
  const listing = operation === 'list-profiles';
  const creating = operation === 'create-profile';
  // An explicit origin records where the user intends to sign in. A redirect
  // must not implicitly choose a destination for a saved credential. This
  // read uses the original frame, including a masked password continuation.
  if (operation === 'secret-target') {
    const { sessionId, frameId, url: targetOrigin } = supplied;
    if (typeof sessionId !== 'string' || !uuid.test(sessionId) || typeof frameId !== 'string' || !uuid.test(frameId))
      return invalid('Invalid sessionId or frameId.');
    try { assertVisualSecretOrigin(targetOrigin); }
    catch { return invalid('Invalid url.'); }
    const named = !chatProfile && profileId ? { profileId } : {};
    const deadline = AbortSignal.timeout(30_000);
    try {
      const worker = await standaloneSecretWorker({ origin, owner, directory, ...named });
      const target = await observeVisualTarget({ owner: worker, selected: { sessionId, frameId, targetOrigin },
        deadline: signal ? AbortSignal.any([signal, deadline]) : deadline, unavailable: () => Error('VISUAL_WORKER_UNAVAILABLE') });
      return standaloneProfileResult({ state: 'ready', fippoTarget: { ...target, sessionId, frameId, ...named },
        instruction: 'Use prepare_agent_secret_browser_fill with one step containing this exact fippoTarget and fields. For a requested authenticator code use accessibleName or a known supported selector, without submitSelector. Run bridge.action unchanged. Check for automatic submission before clicking once with the original frameId. Verify sign-in.' });
    } catch (error) {
      signal?.throwIfAborted();
      // Re-reading the same challenge cannot add missing field semantics.
      // Keep phone approvals alive and distinguish them from local handoff.
      if (error.reasonCode === 'field_not_found') return standaloneProfileResult({
        state: 'error', reason: error.reasonCode,
        instruction: 'No single eligible field on this screen. No secret was requested. For device approval keep this tab and read-text after confirmation. Otherwise choose the intended method or offer manual sign-in in this profile.',
      });
      return standaloneProfileResult({ state: 'error', reason: error.reasonCode ?? 'browser_unavailable',
        instruction: 'Check the intended HTTPS origin and get a fresh frame in the original Fippo browser. No secret was requested. If still blocked, offer manual sign-in on the intended site.' });
    }
  }
  // Only launch and profile creation allow mode in their public signature.
  // Keep it out of the page command sent to the worker.
  const { mode, ...args } = supplied;
  if (mode !== undefined && !['normal', 'protected'].includes(mode)) return invalid('Invalid mode.');
  const name = creating ? normalizeVisualProfileName(args.name) : undefined;
  if (name === null || !command.catalogue && !validStandaloneVisualCommand(operation, args)) return invalid();

  signal?.throwIfAborted();
  const ownerScope = visualStandaloneStorageScope({ origin, ...owner });
  let scope = ownerScope;
  let profileMode, activeMode;
  if (listing || creating || (profileId !== undefined && !chatProfile)) {
    const { catalogue, reason } = await readStandaloneProfiles({ origin, directory, name, mode, signal });
    if (reason) return standaloneProfileResult({ state: 'error', reason });
    if (listing) return standaloneProfileResult({ state: 'ready', profiles: catalogue });
    if (creating) {
      if (mode && catalogue.mode !== mode) return standaloneProfileResult({
        state: 'error', reason: 'profile_mode_conflict', profile: catalogue,
        instruction: 'This name already has a saved mode. Reuse it as saved or choose a different name.',
      });
      return standaloneProfileResult({ state: 'ready', profile: catalogue });
    }
    const selected = catalogue.find(profile => profile.id === profileId.toLowerCase());
    if (!selected) return standaloneProfileResult({ state: 'error', reason: 'profile_not_found',
      instruction: 'Call list-profiles without profileId or args. Use the intended saved profile id as top-level profileId.' });
    profileMode = selected.mode;
    if (profileMode === 'protected' && (mode === 'normal' || operation === 'read-dom'))
      return visualMcpResult(visualStatus('error', 'protected_mode'), { standaloneOperation: operation, standaloneMode: profileMode });
    scope = visualNamedProfileStorageScope({ origin, profileId: selected.id });
  }
  // Use the ordinary renderer and its native file controls. An empty set of
  // file-only origins permits opaque attachments from the observed action
  // within the existing navigation policy. It adds no network destinations.
  const discoverStandaloneProfiles = profileId === undefined && (operation === 'navigate' || operation === 'setup');
  const result = await run({ origins: [origin], externalNavigation: true, profileAuthentication: true,
    presentation: 'hidden', observationMode: 'text', semanticControls: true,
    attachmentDownloads: true, attachmentFilePolicy: { origins: [] }, audioDownloads: true,
    fileUploads: true, standaloneScope: scope,
    standaloneAccess: { profileMode, requestedMode: mode, observe: value => { activeMode = value; } },
    ...(scope === ownerScope ? {} : { standaloneOwnerScope: ownerScope }),
    discoverStandaloneProfiles, operation, args, signal });
  signal?.throwIfAborted();
  // Profile choices are host catalogue metadata. The worker's visual protocol
  // never accepts or returns them, and no credentials or URL are echoed here.
  if (result.state === 'profile_selection_required') return standaloneProfileResult({
    ...result,
    chatProfileId: STANDALONE_CHAT_PROFILE,
    instruction: 'Repeat the same operation with the intended saved profile id, or profileId="chat" for the chat profile. Keep the chosen profileId on subsequent calls. Use the saved mode by default. A protected profile cannot use normal mode.',
  });
  return visualMcpResult(result, { standaloneOperation: operation, standaloneMode: activeMode });
}

/**
 * Short-lived provider invocations talk to one private, absolute-lease worker.
 * Its random bearer token is written only through host-private storage and is
 * never returned to MCP, placed in argv, inherited by Chromium or logged.
 */
export async function runVisualSession({ origins, domains = [], externalNavigation: requestedExternalNavigation, profileAuthentication: requestedProfileAuthentication, singleAccountSession = false, operation, args = {}, observationMode = 'image', presentation = 'windowed', semanticControls = false, fieldCheckPolicy = null, linkedItemPolicy = null, referenceRoutes = [], attachmentDownloads = false, attachmentRedirectDomains = [], attachmentFilePolicy = null, audioDownloads = false, fileUploads = false, fileUploadPickerPaths = [], tablePaste = false, captureCopyLink = false, authentication = null, manualCompletion = null, env = process.env, fixture, standaloneScope, standaloneOwnerScope, standaloneAccess, discoverStandaloneProfiles = false, signal }) {
  if (operation === 'read-dom' && !standaloneScope) return visualStatus('error', 'invalid_input');
  // New browser owners use the existing full web mode, including ordinary
  // links, redirects and the browser's attachment commands. An explicit
  // policy from an older signed caller remains a choice for that caller.
  const externalNavigation = requestedExternalNavigation === undefined ? true : requestedExternalNavigation;
  if (requestedProfileAuthentication !== undefined
    && (typeof requestedProfileAuthentication !== 'boolean' || requestedProfileAuthentication && !externalNavigation)) return visualStatus('error', 'invalid_input');
  if (typeof semanticControls !== 'boolean' || semanticControls && observationMode !== 'text' || !semanticControls && operation === 'read-text'
    && ['controlQuery', 'controlOffset', 'controlView'].some(key => Object.hasOwn(args || {}, key))) return visualStatus('error', 'invalid_input');
  if (['controlMatch', 'includeUnlabelledTextboxes'].some(key => Object.hasOwn(args || {}, key)) && (!semanticControls || standaloneScope !== undefined
    || !validVisualArguments(operation, args))) return visualStatus('error', 'invalid_input');
  // Validate the signed comparison policy before identity/storage/browser I/O.
  // Its canonical form is pinned to the SAME live owner as disclosure mode.
  try {
    fieldCheckPolicy = normalizeBusinessFieldPolicy(fieldCheckPolicy, origins);
    linkedItemPolicy = normalizeLinkedItemPolicy(linkedItemPolicy, origins);
    referenceRoutes = normalizeVisualReferenceRoutes(referenceRoutes, origins, observationMode);
  }
  catch { return visualStatus('error', 'invalid_input'); }
  if (linkedItemPolicy && (observationMode !== 'text' || standaloneScope !== undefined || !externalNavigation)
    || args?.readLinkedItems && !linkedItemPolicy) return visualStatus('error', 'invalid_input');
  if (operation === 'read-text' && Object.hasOwn(args || {}, 'embeddedTextPath')
    && (!semanticControls || standaloneScope || !validVisualArguments(operation, args)
      || !referenceRoutes.some(route => route.readPanelPaths?.includes(args.embeddedTextPath)))) return visualStatus('error', 'invalid_input');
  if (operation === 'read-text' && Object.hasOwn(args || {}, 'embeddedControlPath')
    && (!semanticControls || standaloneScope || !validVisualArguments(operation, args)
      || !referenceRoutes.some(route => route.controlPanelPaths?.includes(args.embeddedControlPath)))) return visualStatus('error', 'invalid_input');
  if (operation === 'read-text' && (args?.controlView === 'list-items'
    && (typeof args.controlQuery !== 'string' || !args.controlQuery.trim()) || args?.controlMatch?.withinSelectedItem)
    && (!semanticControls || standaloneScope || !validVisualArguments(operation, args)
      || !referenceRoutes.some(route => route.listFields))) return visualStatus('error', 'invalid_input');
  try { manualCompletion = normalizeVisualManualCompletion(manualCompletion, { origins, fixtureOnly: Boolean(fixture) }); }
  catch { return visualStatus('error', 'invalid_input'); }
  if (fieldCheckPolicy && !semanticControls || !validBusinessFieldChecks(args?.checks, fieldCheckPolicy)) return visualStatus('error', 'invalid_input');
  if (!['windowed', 'hidden'].includes(presentation)) return visualStatus('error', 'invalid_input');
  if (typeof externalNavigation !== 'boolean' || !['image', 'text'].includes(observationMode) || typeof attachmentDownloads !== 'boolean' || typeof audioDownloads !== 'boolean' || typeof fileUploads !== 'boolean' || (operation === 'download-attachment' && !attachmentDownloads) || (operation === 'attachment-size' && (!standaloneScope || !attachmentDownloads)) || (operation === 'download-audio' && !audioDownloads) || (operation === 'upload-files' && !fileUploads)) return visualStatus('error', 'invalid_input');
  if (operation === 'upload-files-with-receipt' && (!fileUploads || standaloneScope)) return visualStatus('error', 'invalid_input');
  let policy;
  try {
    policy = createVisualOriginPolicy({ origins, domains, externalNavigation, allowLoopback: Boolean(fixture) });
    attachmentRedirectDomains = normalizeVisualAttachmentRedirectDomains(attachmentRedirectDomains, attachmentDownloads);
    attachmentFilePolicy = normalizeVisualAttachmentFilePolicy(attachmentFilePolicy, attachmentDownloads, origins, policy);
    fileUploadPickerPaths = normalizeVisualPickerPaths(fileUploadPickerPaths, fileUploads, referenceRoutes);
  }
  catch { return visualStatus('error', 'invalid_input'); }
  if (['wait', 'close', 'disconnect'].includes(operation) ? !args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length : !validVisualArguments(operation, args)) return visualStatus('error', 'invalid_input');
  if (args.readOrderedItems && (standaloneScope !== undefined || !semanticControls
    || !referenceRoutes.some(route => route.orderedItems))) return visualStatus('error', 'invalid_input');
  if (args.preparedAttachment && (standaloneScope !== undefined
    || !attachmentFilePolicy?.preparation)) return visualStatus('error', 'invalid_input');
  if (args.pdfFormDownload && (standaloneScope !== undefined || !attachmentFilePolicy || !semanticControls || observationMode !== 'text'
    || !referenceRoutes.some(route => route.pdfForm))) return visualStatus('error', 'invalid_input');
  if (args.temporaryMimeType === null && (standaloneScope !== undefined || !attachmentFilePolicy || !semanticControls
    || observationMode !== 'text' || !referenceRoutes.length)) return visualStatus('error', 'invalid_input');
  if ((Object.hasOwn(args, 'temporaryMimeType') || args.pngThumbnail) && standaloneScope !== undefined) return visualStatus('error', 'invalid_input');
  if (args.svgThumbnail && (standaloneScope !== undefined || !attachmentFilePolicy)) return visualStatus('error', 'invalid_input');
  if (operation === 'click-embedded-button' && (standaloneScope !== undefined || !semanticControls || observationMode !== 'text'
    || !referenceRoutes.some(route => route.embeddedButtons?.some(button => button.id === args.buttonId)))) {
    return visualStatus('error', 'invalid_input');
  }
  if (Object.hasOwn(args, 'expectedPageUrl') && (!semanticControls || observationMode !== 'text'
    || standaloneScope !== undefined || !origins.includes(new URL(args.expectedPageUrl).origin))) return visualStatus('error', 'invalid_input');
  // An exact read is scoped to the provider's explicit origin, even when its
  // ordinary browser session permits following external links. It carries no
  // new navigation policy and does not split or replace the current worker.
  if (Object.hasOwn(args, 'expectedDocumentUrl') && (observationMode !== 'text'
    || !validExpectedDocumentUrl(args.expectedDocumentUrl) || !origins.includes(new URL(args.expectedDocumentUrl).origin)
    || operation === 'navigate' && args.expectedDocumentUrl !== args.url
    || operation === 'read-text' && (Object.keys(args).some(key => !['expectedDocumentUrl','offset'].includes(key))
      || Object.hasOwn(args, 'offset') && (!Number.isInteger(args.offset) || args.offset < 0 || args.offset > 100_000)))) return visualStatus('error', 'invalid_input');
  // A standalone scope already identifies one local MCP session and carries
  // no company/member or provider identity. Keep skill binding and storage
  // derivation untouched. The ordinary top-frame file chooser and receiver
  // are available here. Provider-only extensions still need a signed policy.
  if (standaloneScope !== undefined && (!/^[0-9a-f]{64}$/u.test(standaloneScope)
    || authentication || manualCompletion || attachmentFilePolicy?.origins.length
    || attachmentRedirectDomains.length || fileUploadPickerPaths.length))
    return visualStatus('error', 'invalid_input');
  // There is one live worker per named profile. Using a different owner's
  // hash with the same storage scope returns session_busy before any request
  // to that worker. After it closes the next chat can restore the snapshot.
  // Keep the existing binding for already-running unnamed chat profiles.
  const binding = standaloneScope
    ? standaloneBinding(standaloneScope, standaloneOwnerScope)
    : visualSessionBinding(env);
  // A signed provider chooses a single-entry application explicitly.
  // An account binding alone never limits how many chats can use it.
  if (![false, true, 'queue'].includes(singleAccountSession) || singleAccountSession && (!binding.accountId || observationMode !== 'image'))
    return visualStatus('error', 'invalid_input');
  const profileAuthentication = requestedProfileAuthentication ?? false;
  authentication = normalizeVisualAuthentication(authentication, { origins, fixtureOnly: policy.fixtureOnly });
  const authenticationFingerprint = visualAuthenticationPolicyFingerprint(authentication);
  if (typeof captureCopyLink !== 'boolean' || captureCopyLink && (standaloneScope || presentation !== 'hidden'
      || !semanticControls || !referenceRoutes.length) || operation === 'capture-copy-link' && !captureCopyLink) return visualStatus('error', 'invalid_input');
  if (typeof tablePaste !== 'boolean'
    || tablePaste && (standaloneScope || presentation !== 'hidden' || observationMode !== 'text')
    || operation === 'paste-table' && !tablePaste) return visualStatus('error', 'invalid_input');
  if (operation === 'navigate' || operation === 'setup') {
    if (typeof args.url !== 'string' || args.url.length > 4096) return visualStatus('error', 'invalid_input');
    // At this point the actual profile may still be unknown. Validate the
    // destination now and let the owner apply the live mode before navigation.
    try { policy.navigate(args.url, { checkResponseType: Boolean(standaloneScope) && operation === 'navigate' }); }
    catch { return visualStatus('error', 'navigation_blocked'); }
  }
  if (fixture && !policy.fixtureOnly) throw new Error('VISUAL_IDENTITY_INVALID');
  // Native tests use an isolated directory and synthetic localhost. A signed
  // provider invocation cannot enable fixture controls or select an arbitrary root.
  const configDirectory = fixture?.directory || resolveSkillVisualStorageDirectory(binding.storageProfile);
  const sharedMacVaultRead = process.platform === 'darwin' && !fixture && binding.accountId
    && binding.storageProfile && binding.storageProfile !== (workspaceBridgeClientProfile() ?? 'base');
  const accountDirectory = path.join(configDirectory, 'visual-browser', binding.scope);
  const directory = binding.executionOwner
    ? path.join(accountDirectory, 'sessions', binding.executionOwner) : accountDirectory;
  signal?.throwIfAborted();
  let startupStage = 'owner_prepare';
  try {
    await prepareVisualPrivateDirectory(directory);
    const active = path.join(directory, 'active');
    const file = path.join(active, 'owner.json');
    try { await assertPrivatePathKind(active, 'directory'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    let owner;
    startupStage = 'owner_read';
    try { owner = await readVisualOwner(file); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (owner && Object.keys(owner).length) {
      if (!validOwner(owner, binding)) return busy();
      let dead = false;
      try { process.kill(owner.pid, 0); } catch (error) { if (error.code === 'ESRCH') dead = true; else throw error; }
      if (dead || owner.deadlineAt + 60_000 < Date.now()) {
        // Reap only the exact old claim; never delete a session snapshot, an
        // unknown file or somebody else's fresh replacement. No PID is killed.
        // The recovery mutex moves with the old directory. A competing reaper
        // cannot use a stale read to rename a newly created worker's claim.
        const recovery = path.join(active, 'recovery');
        try { await fs.mkdir(recovery, { mode: 0o700 }); }
        catch (error) { if (['EEXIST', 'ENOENT'].includes(error.code)) return busy(); throw error; }
        let moved = false;
        try {
          await prepareVisualPrivateDirectory(recovery);
          if ((await fs.readdir(active)).sort().join() !== 'owner.json,recovery') return busy();
          const recovered = await withVisualOwnerFileLock(file, async () => {
            const current = await readPrivateJsonFile(file, { maximumBytes: 65_536 });
            if (current.token !== owner.token || current.pid !== owner.pid) return false;
            const abandoned = `${active}.${crypto.randomUUID()}.closed`;
            await fs.rename(active, abandoned); moved = true;
            await fs.unlink(path.join(abandoned, 'owner.json'));
            await fs.rmdir(path.join(abandoned, 'recovery')); await fs.rmdir(abandoned);
            return true;
          });
          if (!recovered) return busy();
        } finally { if (!moved) await fs.rmdir(recovery); }
        owner = null;
      }
    }
    if (owner && Object.keys(owner).length) {
      if (owner.bindingHash !== binding.bindingHash) return busy();
      if (standaloneScope) {
        // Older live owners predate DOM access. Omission resumes the live
        // choice even on subsequent navigate/setup commands. Never restart a
        // browser in the middle of a form to satisfy a different request.
        const live = owner.standaloneMode === 'normal' ? 'normal' : 'protected';
        standaloneAccess?.observe(live);
        if (operation === 'read-dom' && live !== 'normal') return visualStatus('error', 'protected_mode');
        if (standaloneAccess?.requestedMode && standaloneAccess.requestedMode !== live)
          return visualStatus('error', 'observation_mode_mismatch');
      }
      // Upgrading a provider may reuse its saved auth but must not silently
      // reuse an older live worker with a different content-disclosure mode.
      // Cleanup/status remain available so the exact owner can finish it safely.
      // The new default takes effect on the next browser launch. An omitted
      // setting must let an already-running owner finish under its own policy.
      const navigationChanged = requestedExternalNavigation !== undefined
        && (owner.externalNavigation === true) !== externalNavigation;
      const profileAuthenticationChanged = (owner.profileAuthentication === true) !== profileAuthentication;
      // A queue-aware wait can start the recorded navigation. Unlike a
      // passive wait on an older worker it requires the original policy and
      // authentication recipe. Status and cleanup always remain available.
      const passive = ['status', 'close', 'disconnect'].includes(operation)
        // A live 3.48 worker can still own an opt-out-free queued open.
        || (operation === 'wait' && !owner.queueAccount && owner.singleAccountSession !== 'queue');
      if (((owner.singleAccountSession ?? false) !== singleAccountSession || navigationChanged || profileAuthenticationChanged || (owner.observationMode || 'image') !== observationMode || (owner.presentation || 'windowed') !== presentation || (owner.semanticControls === true) !== semanticControls || JSON.stringify(owner.fieldCheckPolicy || null) !== JSON.stringify(fieldCheckPolicy) || JSON.stringify(owner.linkedItemPolicy || null) !== JSON.stringify(linkedItemPolicy) || JSON.stringify(owner.referenceRoutes || []) !== JSON.stringify(referenceRoutes) || JSON.stringify(owner.manualCompletion || null) !== JSON.stringify(manualCompletion) || (owner.attachmentDownloads === true) !== attachmentDownloads || JSON.stringify(owner.attachmentRedirectDomains || []) !== JSON.stringify(attachmentRedirectDomains) || JSON.stringify(owner.attachmentFilePolicy ?? null) !== JSON.stringify(attachmentFilePolicy) || (owner.audioDownloads === true) !== audioDownloads || (owner.tablePaste === true) !== tablePaste || (owner.captureCopyLink === true) !== captureCopyLink || (owner.fileUploads === true) !== fileUploads || JSON.stringify(owner.fileUploadPickerPaths || []) !== JSON.stringify(fileUploadPickerPaths)) && !passive && operation !== 'ready') return visualStatus('error', 'observation_mode_mismatch');
      if ((owner.authenticationFingerprint || null) !== authenticationFingerprint && !passive) return visualStatus('error', 'observation_mode_mismatch');
      // Do not slide the original deadline when another CLI invocation arrives.
      if (owner.deadlineAt <= Date.now()) return visualStatus('error', 'lease_expired');
      if (Number.isInteger(owner.port) && owner.port > 0 && owner.port < 65536) {
        try {
          if (operation !== 'disconnect') {
            signal?.throwIfAborted();
            const result = await request(owner, operation, args, signal);
            if (result.attachmentDiagnostic && !standaloneScope && env.TRELIO_SKILL_VISUAL_ATTACHMENT_DIAGNOSTICS !== '1') {
              // Only a separately launched skill has a caller of unknown
              // version. Standalone MCP owns this reader and its validator
              // in the same package, including replies from transfer_status.
              // The legacy skill contract still receives just the stage.
              result.attachmentDiagnostic = { stage: result.attachmentDiagnostic.stage };
            }
            return result;
          }
          await request(owner, 'close', {});
          // Ответ close может прийти раньше освобождения каталога. Ждём
          // только исходного владельца, без повторной отправки команды.
          const releaseUntil = performance.now() + 30_000;
          for (;;) {
            const next = await readVisualOwner(file);
            if (!Object.keys(next).length) { owner = null; break; }
            if (next.token !== owner.token) return busy();
            const remaining = releaseUntil - performance.now();
            if (remaining <= 0) return busy();
            await sleep(Math.min(100, remaining));
          }
        }
        catch (error) { return visualStatus('error', 'operation_failed', { diagnostic: visualStartupDiagnostic('worker_request', undefined, error) }); }
      } else {
        return visualStatus('preparing');
      }
    }
    if (!owner || !Object.keys(owner).length) {
      const pending = await fs.lstat(active).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
      if (pending) return visualStatus('preparing');
    }
    if (operation === 'disconnect') {
      // Only the selected personal account is deleted. The provider exposes this
      // command solely for an exact human disconnect request, never error recovery.
      const { AsyncEntry } = await loadVisualDependencies();
      const store = new ProtectedVisualStore({ directory: configDirectory, scope: binding.scope, AsyncEntry });
      try { await store.remove(); } finally { store.close(); }
      return visualStatus('not_configured', 'none', { hasStoredSession: false });
    }
    const reportStoredSession = operation === 'status' || operation === 'wait' || operation === 'close';
    if (reportStoredSession || discoverStandaloneProfiles) {
      let hasStoredSession = true;
      try {
        await assertPrivatePathKind(path.join(accountDirectory, 'state.enc'), 'file');
      } catch (error) {
        if (error.code !== 'ENOENT') return visualStatus('error', 'storage_unavailable', { diagnostic: visualStartupDiagnostic('storage_read', undefined, error) });
        hasStoredSession = false;
      }
      if (reportStoredSession) {
        // A previous encrypted head is useful for recovery, but cannot prove
        // the most recent session saved. Fresh navigation remains available.
        const failure = await lastCloseFailure(directory, receipt => receipt.bindingHash === binding.bindingHash);
        if (failure) return visualStatus('error', failure, { hasStoredSession });
        return hasStoredSession ? visualStatus('saved_unverified', 'none', { hasStoredSession: true })
          : visualStatus('not_configured');
      }

      // Reuse a live or previously saved chat profile without asking again.
      // An omitted selector is ambiguous only before launching a fresh
      // browser, so discover names here, before claiming or spawning it.
      if (!hasStoredSession) {
        const { catalogue, reason } = await readStandaloneProfiles({ origin: origins[0], directory: configDirectory, signal });
        if (reason) return visualStatus('error', reason);
        if (catalogue.length) return { state: 'profile_selection_required', profiles: catalogue };
      }
    }
    if (!['setup', 'navigate', 'credentials-setup', 'credentials-status', 'credentials-forget'].includes(operation)) return visualStatus('error', 'session_closed');
    if (operation.startsWith('credentials-') && !authentication) return visualStatus('error', 'invalid_input');
    let workerExecutable;
    try { workerExecutable = resolveVisualWorkerNode(); }
    catch (error) { return visualStatus('error', 'bootstrap_failed', { diagnostic: visualStartupDiagnostic('worker_node', undefined, error) }); }
    // mkdir is the account-wide exclusive claim, including concurrent commands
    // from different company contexts. An incomplete or abandoned claim is never
    // silently stolen: recovery needs evidence rather than killing a guessed PID.
    startupStage = 'owner_prepare';
    // The common account transaction also excludes an explicit disconnect
    // while another chat reserves its worker; browser work stays outside it.
    const claimed = await withBrowserAccountState(accountDirectory, async () => {
      signal?.throwIfAborted();
      if (binding.accountId) await assertVisualAccountPresent(accountDirectory);
      let standaloneMode;
      if (standaloneScope) {
        // A named profile can temporarily narrow access after a site access
        // failure. This never edits its catalogue entry or moves its login.
        const allowed = standaloneOwnerScope ? standaloneAccess?.profileMode : await standaloneChatProfileMode(accountDirectory);
        standaloneMode = allowed === 'normal' ? standaloneAccess?.requestedMode ?? 'normal' : 'protected';
        if (standaloneAccess?.requestedMode === 'normal' && standaloneMode !== 'normal') return 'protected_mode';
      }
      try { await fs.mkdir(active, { mode: 0o700 }); }
      catch (error) { if (error.code === 'EEXIST') return false; throw error; }
      await prepareVisualPrivateDirectory(active);
      owner = {
        schemaVersion: 1, scope: binding.scope, bindingHash: binding.bindingHash, deadlineAt: binding.deadlineAt,
        ...(binding.executionOwner ? { executionOwner: binding.executionOwner } : {}),
        pid: process.pid, token: crypto.randomBytes(32).toString('hex'),
        origins, domains, externalNavigation, profileAuthentication, directory: configDirectory, operation, args, observationMode, presentation, semanticControls, fieldCheckPolicy, linkedItemPolicy, referenceRoutes, attachmentDownloads, attachmentRedirectDomains, attachmentFilePolicy, audioDownloads, fileUploads, fileUploadPickerPaths, tablePaste, captureCopyLink, authentication, authenticationFingerprint, manualCompletion,
        ...(singleAccountSession ? { singleAccountSession } : {}),
        ...(sharedMacVaultRead ? { sharedMacVaultRead: true } : {}),
        ...(standaloneScope ? { standaloneBrowser: true, standaloneMode } : {
          mailIdentity: { origin: binding.origin, companyId: binding.companyId, memberId: binding.memberId, scope: binding.scope },
        }),
        ...(fixture ? { allowLoopback: true, testHeadless: fixture.headless === true } : {}),
      };
      startupStage = 'owner_publish';
      await withVisualOwnerFileLock(file, () => writePrivateJsonFile(file, owner));
      return true;
    });
    if (claimed === 'protected_mode') {
      standaloneAccess.observe('protected');
      return visualStatus('error', claimed);
    }
    if (!claimed) return busy();
    // A concurrent claim can win between discovery and reservation. Report
    // a launch mode only after this caller has actually acquired the worker.
    if (standaloneScope) standaloneAccess?.observe(owner.standaloneMode);
    startupStage = 'worker_spawn';
    const child = spawn(workerExecutable, [fileURLToPath(new URL('./trelio-visual-worker.mjs', import.meta.url)), file], {
      detached: true, shell: false, windowsHide: true, stdio: 'ignore',
      env: nodeChildEnvironment(visualDependencyEnvironment(), workerExecutable),
    });
    let spawnError;
    child.once('error', error => { spawnError = error; });
    child.unref();
    // Observe startup without holding an MCP call open for Chromium download.
    // No browser action is repeated if the worker's response is lost.
    for (let attempt = 0; attempt < 20; attempt++) {
      await sleep(100);
      if (spawnError) {
        await withVisualOwnerFileLock(file, async () => {
          const current = await readPrivateJsonFile(file, { maximumBytes: 65_536 });
          if (current.token === owner.token) { await fs.unlink(file); await fs.rmdir(active); }
        });
        return visualStatus('error', 'operation_failed', { diagnostic: visualStartupDiagnostic('worker_spawn', undefined, spawnError) });
      }
      startupStage = 'owner_read';
      const next = await readVisualOwner(file);
      if (next.token !== owner.token) return busy();
      if (next.port) return visualStatus('preparing');
    }
    return visualStatus('preparing');
  } catch (error) {
    const diagnostic = visualStartupDiagnostic(startupStage, undefined, error);
    return visualStatus('error', visualStartupReason(diagnostic), { diagnostic });
  }
}

/** The detached worker launched this read before its caller could observe a
 * result. Preserve the receipt through status/wait. The engine's generic
 * status describes browser storage, which may be absent even when the
 * separately encrypted password was successfully read. */
export function createVisualStartupRead(operation) {
  let pending = operation === 'credentials-status' || operation === 'navigate';
  let retired = false, receipt;
  return {
    finish(result) {
      if (!pending) return;
      pending = false;
      if (!retired && (operation === 'credentials-status' || result.state === 'error')) receipt = result;
    },
    observe(command, pendingResult) {
      if (command === 'status' && operation !== 'credentials-status') return undefined;
      if (command === 'status' || command === 'wait') return pending && !retired ? pendingResult : receipt;
      // Do not queue an open or another vault read while the first credential
      // probe is pending. A new explicit command after the receipt may observe
      // newer state, for example after the user updates this existing account.
      if (pending && operation === 'credentials-status') return pendingResult;
      retired = true;
      receipt = undefined;
    },
  };
}

/** Authenticated loopback transport; web pages cannot call it or read tokens. */
export function createVisualControlServer({ token, dispatch, mailDispatch, secretDispatch }) {
  const expectedAuthorization = Buffer.from(`Bearer ${token}`);
  return http.createServer(async (req, res) => {
    const deny = () => { res.writeHead(403, { 'content-length': '0' }); res.end(); };
    const authorization = Buffer.from(typeof req.headers.authorization === 'string' ? req.headers.authorization : '');
    const privateMail = req.url === '/authentication-mail' && typeof mailDispatch === 'function';
    const privateSecret = req.url === '/secret-browser' && typeof secretDispatch === 'function';
    if (req.method !== 'POST' || req.url !== '/command' && !privateMail && !privateSecret || req.headers.origin !== undefined
      || req.headers['content-type'] !== 'application/json' || authorization.length !== expectedAuthorization.length
      || !crypto.timingSafeEqual(authorization, expectedAuthorization)
      || !/^127\.0\.0\.1:\d+$/u.test(req.headers.host || '')) return deny();
    let count = 0; const chunks = [];
    try {
      // The large payload is only allowed on the signed provider's paste
      // command. Keep the existing size bound for all other requests.
      const limit = privateSecret || privateMail ? 32_768 : MAX_VISUAL_PASTE_COMMAND_BYTES + 128;
      for await (const bytes of req) { count += bytes.length; if (count > limit) throw new Error('invalid_input'); chunks.push(bytes); }
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (count > 32_768 && value?.operation !== 'paste-table') throw Error('invalid_input');
      if (privateSecret) {
        const body = JSON.stringify(await secretDispatch(value));
        if (Buffer.byteLength(body) > 1024) throw Error('invalid_input');
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' }); res.end(body); return;
      }
      if (privateMail) {
        // A separate private pipe endpoint; these matcher/receipt messages
        // must never pass through ordinary visual result/MCP projection.
        const result = await mailDispatch(value);
        const body = JSON.stringify(result);
        if (Buffer.byteLength(body) > 16384) throw Error('invalid_input');
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' }); res.end(body); return;
      }
      if (!value || Object.keys(value).sort().join() !== 'args,operation' || typeof value.operation !== 'string') throw new Error('invalid_input');
      // A detached queue waiter may advance only while its caller is waiting.
      // A lost reply still cannot cancel or replay ordinary browser input.
      const transfer = ['wait', 'attachment-size', 'download-attachment', 'download-audio'].includes(value.operation) ? new AbortController() : null;
      const abort = () => { if (!res.writableFinished) transfer.abort(); };
      if (transfer) res.once('close', abort);
      let result;
      try {
        if (res.destroyed) return;
        result = validateVisualCommandResult(await dispatch(value.operation, value.args, transfer?.signal), value.operation, value.args);
      } finally {
        if (transfer) res.off('close', abort);
      }
      if (res.destroyed) return;
      if (result.reason === 'profile_too_large' && req.headers[profileLimitHeader] !== '1') {
        // A caller from the previous runtime still receives a failure it can
        // decode while this exact worker finishes under the newer host.
        result = { ...result, reason: 'storage_unavailable',
          ...(result.diagnostic && { diagnostic: { ...result.diagnostic, code: 'storage_unavailable' } }) };
      }
      if (result.diagnostic && req.headers[startupDiagnosticsHeader] !== startupDiagnosticsVersion) {
        // A launcher already running during an upgrade can poll the new
        // worker with the old strict validator. Keep its original result
        // vocabulary at this private boundary; the same host still sees the
        // new, validated evidence and the underlying failure never becomes success.
        const { extensionTransport, ...diagnostic } = result.diagnostic;
        if (diagnostic.code === 'profile_path_too_long') {
          diagnostic.code = 'startup_failed';
          result = { ...result, reason: visualStartupReason(diagnostic), diagnostic };
        } else if (extensionTransport !== undefined) result = { ...result, diagnostic };
      }
      const body = JSON.stringify(result);
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' }); res.end(body);
    } catch (error) {
      if (res.destroyed) return;
      const body = JSON.stringify(privateSecret ? { state: 'refused', reasonCode: 'adapter_error' }
        : privateMail ? { ok: false, code: 'authentication_mail_unavailable' }
        : visualStatus('error', 'operation_failed', { diagnostic: visualStartupDiagnostic('worker_request', undefined, error) }));
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }); res.end(body);
    }
  });
}


const fail = code => { throw Object.assign(new Error(code), { code }); };
// Additive marker for signed providers requiring the closed startup result.
export const VISUAL_STARTUP_DIAGNOSTICS_API = 'trelio.browser-startup-diagnostics/v1';
export const VISUAL_AUTHENTICATION_API = 'trelio.protected-browser-auth/v1';
export const VISUAL_EXACT_DOCUMENT_READ_API = 'trelio.visual-exact-document-read/v1';
// Additive signed opt-in. A provider checks this marker before relying on file
// chooser delivery; source availability never claims that an old host has it.
export const VISUAL_TABLE_PASTE_API = 'trelio.visual-table-paste/v1';
export const VISUAL_FILE_UPLOAD_API = 'trelio.visual-file-upload/v1';
export const VISUAL_FILE_UPLOAD_RECEIPT_API = 'trelio.visual-file-upload-receipt/v1';
export const VISUAL_EMBEDDED_PICKER_API = 'trelio.visual-embedded-picker/v1';
// Additive capability: legacy v1 recipes keep their exact normalization and
// credential fingerprint. A provider must check this export before declaring
// value-free navigation between private credential forms.
export const VISUAL_AUTHENTICATION_TRANSITIONS_API = 'trelio.protected-browser-auth-transitions/v1';
export const VISUAL_AUTHENTICATION_SETUP_API = 'trelio.protected-browser-auth-setup/v1';
export const VISUAL_AUTHENTICATION_COMPATIBILITY_API = 'trelio.protected-browser-auth-compatibility/v1';
// Signed recipes test this export before declaring a segmented password
// or a center locator. Older hosts keep their original credential policy.
export const VISUAL_AUTHENTICATION_CONTROLS_API = 'trelio.protected-browser-auth-controls/v1';
export const VISUAL_AUTHENTICATION_DOCUMENT_API = 'trelio.protected-browser-auth-document/v1';
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
const selector = value => typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\x00-\x1f\x7f]/u.test(value);
const id = value => typeof value === 'string' && /^[a-z][a-z0-9-]{0,47}$/u.test(value);

/** A signed provider declares selectors once in source, not in CLI/MCP args.
 * Credential delivery binds exact secret-bearing forms independently of the
 * executable recipe. Adding a non-secret factor must not discard a password;
 * changing its destination, selectors or guards still requires local setup.
 * Wildcard navigation domains never authorize credential delivery origins.
 */
export function normalizeVisualAuthentication(value, policy) {
  if (value === undefined || value === null) return null;
  if (Buffer.byteLength(JSON.stringify(value)) > 16_384) fail('invalid_input');
  if (!exact(value, ['steps', 'success', 'setup', 'credentialCompatibility', 'postSubmitTimeoutMs']) || !Array.isArray(value.steps) || value.steps.length < 1 || value.steps.length > 8 || !Array.isArray(value.success) || value.success.length < 1 || value.success.length > 8) fail('invalid_input');
  const origin = raw => {
    if (typeof raw !== 'string' || !policy.origins?.includes(raw)) fail('navigation_blocked');
    const url = new URL(raw);
    if (url.origin !== raw || url.username || url.password || (url.protocol !== 'https:' && !policy.fixtureOnly)) fail('navigation_blocked');
    return raw;
  };
  const documentPath = (raw, boundOrigin) => {
    if (typeof raw !== 'string' || raw.length > 1024 || !raw.startsWith('/') || raw.startsWith('//')
      || /[\x00-\x20\x7f?#\\]|%(?:2f|5c|2e)/iu.test(raw)
      || new URL(raw, boundOrigin).pathname !== raw) fail('invalid_input');
    return raw;
  };
  const steps = value.steps.map(step => {
    if (step?.factor !== undefined && !['totp', 'email'].includes(step.factor)) fail('invalid_input');
    const factor = step?.factor ? { factor: step.factor } : {};
    if (step?.action === 'follow') {
      if (!exact(step, ['id', 'origin', 'challenge', 'action', 'target', 'path', 'manual', 'factor'])
        || !id(step.id) || !selector(step.challenge) || !selector(step.target)
        || typeof step.path !== 'string' || step.path.length > 1024
        || !step.path.startsWith('/') || step.path.startsWith('//') || /[\x00-\x20\x7f?#\\]/u.test(step.path)) fail('invalid_input');
      const boundOrigin = origin(step.origin), destination = new URL(step.path, boundOrigin);
      // An exact pathname is signed, while opaque SSO query parameters stay
      // in the provider-owned link and never enter model-facing observations.
      if (destination.origin !== boundOrigin || destination.pathname !== step.path) fail('invalid_input');
      const manual = step.manual ?? [];
      if (!Array.isArray(manual) || manual.length > 8 || !manual.every(selector)) fail('invalid_input');
      return { id: step.id, origin: boundOrigin, challenge: step.challenge, action: 'follow', target: step.target, path: step.path, manual: manual.slice(), ...factor };
    }
    if (!exact(step, ['id', 'origin', 'challenge', 'fields', 'submit', 'manual', 'factor', 'mail', 'documentPath', 'protectedPasswordPost', 'postActionPath']) || !id(step.id) || !selector(step.challenge) || (step.submit !== null && !selector(step.submit)) || !exact(step.fields, ['login', 'password', 'totp', 'emailOtp']) || !Object.keys(step.fields).length) fail('invalid_input');
    const fields = {};
    for (const key of ['login', 'password', 'totp', 'emailOtp']) if (Object.hasOwn(step.fields, key)) {
      const list = Array.isArray(step.fields[key]) ? step.fields[key] : [step.fields[key]];
      // A signed PIN recipe may name individual controls or one observed
      // group. A login stays a single value. The recipe fingerprint still
      // includes the entire ordered locator list, origin and challenge.
      const maxParts = key === 'password' ? 50 : key === 'login' ? 1 : 8;
      if (!list.length || list.length > maxParts || !list.every(selector) || new Set(list).size !== list.length) fail('invalid_input');
      for (const item of list) {
        let plan;
        try { plan = parseSecretControls(item); } catch { fail('invalid_input'); }
        if (plan && (list.length !== 1 || plan.count > maxParts || step.protectedPasswordPost)) fail('invalid_input');
      }
      if (step.protectedPasswordPost && list.length !== 1) fail('invalid_input');
      fields[key] = list.slice();
    }
    // A saved TOTP cannot satisfy an SMS/push challenge. Its recipe must name
    // an actual TOTP-specific rendered challenge, never just a generic OTP box.
    const manual = step.manual ?? [];
    if (!Array.isArray(manual) || manual.length > 8 || !manual.every(selector)) fail('invalid_input');
    if (fields.emailOtp ? step.factor !== 'email' || Object.keys(fields).length !== 1 || !step.mail : step.mail !== undefined) fail('invalid_input');
    const boundOrigin = origin(step.origin);
    const boundPath = step.documentPath === undefined ? undefined : documentPath(step.documentPath, boundOrigin);
    // A signed initial login/password form can opt in to a protected POST. A
    // distinct endpoint must already use POST and has its own exact path. Both
    // paths enter the credential-delivery fingerprint. Existing recipes omit
    // these fields and retain their original behavior and fingerprints.
    if (step.protectedPasswordPost !== undefined && (step.protectedPasswordPost !== true || !boundPath
      || step.submit === null || step.factor !== undefined || !fields.login || !fields.password
      || Object.keys(fields).length !== 2)) fail('invalid_input');
    const actionPath = step.postActionPath === undefined ? undefined : documentPath(step.postActionPath, boundOrigin);
    if (actionPath !== undefined && !step.protectedPasswordPost) fail('invalid_input');
    return { id: step.id, origin: boundOrigin, challenge: step.challenge, fields, submit: step.submit, manual: manual.slice(), ...factor,
      ...(boundPath === undefined ? {} : { documentPath: boundPath }),
      ...(step.protectedPasswordPost === true ? { protectedPasswordPost: true } : {}),
      ...(actionPath === undefined ? {} : { postActionPath: actionPath }),
      ...(fields.emailOtp ? { mail: normalizeBrowserMailSpec(step.mail) } : {}) };
  });
  // This private API is for a credential workflow, not an arbitrary signed
  // click runner. Transitions never create a credential-free execution mode.
  if (steps.every(step => step.action === 'follow')) fail('invalid_input');
  if (steps.filter(step => step.fields?.emailOtp).length > 1) fail('invalid_input');
  if (new Set(steps.map(step => step.id)).size !== steps.length) fail('invalid_input');
  const success = value.success.map(item => {
    if (!exact(item, ['origin', 'selector', 'documentPath']) || !selector(item.selector)) fail('invalid_input');
    const boundOrigin = origin(item.origin);
    return { origin: boundOrigin, selector: item.selector,
      ...(item.documentPath === undefined ? {} : { documentPath: documentPath(item.documentPath, boundOrigin) }) };
  });
  let setup;
  if (value.setup !== undefined) {
    // Presentation belongs to the signed provider, never model arguments or
    // page prose. Only links to its already-approved exact HTTPS origins are
    // allowed. Opening a link is a human action, not a host navigation step.
    const text = item => typeof item === 'string' && item.trim().length > 0
      && item.length <= 1000 && !/[\x00-\x1f\x7f]/u.test(item);
    if (!exact(value.setup, ['paragraphs', 'links']) || !Array.isArray(value.setup.paragraphs)
      || value.setup.paragraphs.length < 1 || value.setup.paragraphs.length > 4
      || !value.setup.paragraphs.every(text) || !Array.isArray(value.setup.links)
      || value.setup.links.length > 4) fail('invalid_input');
    setup = { paragraphs: value.setup.paragraphs.slice(), links: value.setup.links.map(item => {
      if (!exact(item, ['label', 'url']) || !text(item.label) || !text(item.url)) fail('invalid_input');
      let url; try { url = new URL(item.url); } catch { fail('invalid_input'); }
      origin(url.origin);
      if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) fail('invalid_input');
      return { label: item.label, url: url.href };
    }) };
  }
  const { postSubmitTimeoutMs } = value;
  // Сохраняем подписанную длительность в привязке рецепта без округления.
  // Минимальный срок наблюдения применяется только после подтверждения POST.
  if (postSubmitTimeoutMs !== undefined
    && (!Number.isSafeInteger(postSubmitTimeoutMs) || postSubmitTimeoutMs < 1 || postSubmitTimeoutMs > MAX_LEASE_MS))
    fail('invalid_input');
  const result = { steps, success, ...(setup ? { setup } : {}),
    ...(postSubmitTimeoutMs !== undefined ? { postSubmitTimeoutMs } : {}) };
  if (value.credentialCompatibility !== undefined) {
    // Old records contain only a full recipe hash, not enough information to
    // infer a safe destination. The signed provider may carry exact previous
    // recipes as evidence; a hash assertion alone is deliberately insufficient.
    const compatibility = value.credentialCompatibility;
    if (!exact(compatibility, ['previousRecipes']) || !Array.isArray(compatibility.previousRecipes)
      || compatibility.previousRecipes.length < 1 || compatibility.previousRecipes.length > 4) fail('invalid_input');
    const previousRecipes = compatibility.previousRecipes.map(previous => {
      if (!exact(previous, ['steps', 'success', 'setup', 'postSubmitTimeoutMs'])) fail('invalid_input');
      const normalized = normalizeVisualAuthentication(previous, policy);
      if (!normalized || credentialDeliveryFingerprint(normalized) !== credentialDeliveryFingerprint(result)) fail('invalid_input');
      return normalized;
    });
    const fingerprints = previousRecipes.map(visualAuthenticationFingerprint);
    if (new Set(fingerprints).size !== fingerprints.length) fail('invalid_input');
    result.credentialCompatibility = { previousRecipes };
  }
  return result;
}

// Setup copy and observation duration do not change credential delivery.
// Keep the original fingerprint so both saved credentials and the record of
// an unresolved attempt survive a timeout change.
export const visualAuthenticationFingerprint = ({ setup: _presentation, credentialCompatibility: _evidence, postSubmitTimeoutMs: _duration, ...definition }) => hash(definition);

function visualAuthenticationPolicyFingerprint(definition) {
  if (!definition) return null;
  const fingerprint = visualAuthenticationFingerprint(definition);
  // Pin an explicit duration to the running worker without changing the owner
  // fingerprint for callers whose recipes omit it.
  return definition.postSubmitTimeoutMs === undefined
    ? fingerprint : hash([fingerprint, definition.postSubmitTimeoutMs]);
}

/** Only delivery of reusable stored secrets belongs in this digest. Keep the
 * entire exact secret-bearing step (including manual guards, submit and IDs),
 * except the choice-of-factor tag: tagging an unchanged TOTP form or adding an
 * email/follow step does not redirect any saved value. Order stays significant.
 * OTP mail matchers never authorize delivery of login/password/TOTP material.
 */
function credentialDeliveryFingerprint(definition) {
  return hash(definition.steps.filter(step => ['login', 'password', 'totp'].some(key => step.fields?.[key]))
    .map(({ factor: _factor, ...step }) => step));
}

function validateCredentials(value, definition) {
  if (!exact(value, ['schemaVersion', 'fingerprint', 'deliveryFingerprint', 'login', 'password', 'totp', 'attempt'])
    || ![1, 2].includes(value.schemaVersion) || !/^[0-9a-f]{64}$/u.test(value.fingerprint)
    || (value.schemaVersion === 1 ? Object.hasOwn(value, 'deliveryFingerprint') : !/^[0-9a-f]{64}$/u.test(value.deliveryFingerprint))) fail('authentication_setup_required');
  const fingerprint = visualAuthenticationFingerprint(definition), deliveryFingerprint = credentialDeliveryFingerprint(definition);
  const sameRecipe = value.fingerprint === fingerprint;
  if (value.schemaVersion === 2 ? value.deliveryFingerprint !== deliveryFingerprint
    : !sameRecipe && !definition.credentialCompatibility?.previousRecipes.some(previous => visualAuthenticationFingerprint(previous) === value.fingerprint)) fail('authentication_setup_required');
  for (const field of ['login', 'password', 'totp']) if (typeof value[field] !== 'string' || Buffer.byteLength(value[field]) > 4096 || /[\x00\r\n]/u.test(value[field])) fail('authentication_setup_required');
  const uses = field => definition.steps.some(step => step.fields && Object.hasOwn(step.fields, field));
  if ((uses('login') && !value.login) || (uses('password') && !value.password)) fail('authentication_setup_required');
  if (value.totp) {
    let parsed;
    try { parsed = parseAgentSecretTotpValue(value.totp); }
    catch { fail('authentication_setup_required'); }
    finally { parsed?.secret.fill(0); }
  }
  if (value.attempt !== null && (!exact(value.attempt, ['id', 'state', 'steps', 'mail']) || !/^[0-9a-f-]{36}$/u.test(value.attempt.id) || !['pending', 'complete'].includes(value.attempt.state) || !Array.isArray(value.attempt.steps) || value.attempt.steps.length > 8 || !value.attempt.steps.every(key => id(key) && (!sameRecipe || definition.steps.some(step => step.id === key))))) fail('authentication_setup_required');
  if (value.attempt && Object.hasOwn(value.attempt, 'mail')) validateBrowserMailJournal(value.attempt.mail);
  // Read/status must not rewrite a record or race its ACK callback. Upgrade
  // only this private in-memory copy. authenticate checks the original pending
  // attempt/unknown ACK before its existing owner-serialized durable write;
  // all fences are preserved byte-for-byte and never cleared by compatibility.
  value.schemaVersion = 2; value.fingerprint = fingerprint; value.deliveryFingerprint = deliveryFingerprint;
  return value;
}

export async function hasVisualAuthenticationCredentials(store, definition) {
  const value = await store.readCredentials();
  if (!value) return false;
  try { validateCredentials(value, definition); return true; }
  finally { value.login = ''; value.password = ''; value.totp = ''; }
}

/** Fields are entered by the human in the host's existing guarded loopback
 * collector. The completion callback writes encrypted bytes before reporting
 * success. There is no credential-returning API, terminal mode or model input.
 */
export async function configureVisualAuthentication({ store, definition, signal, openBrowserFn, handoffTimeoutMs, setupTimeoutMs }) {
  await store.prepare();
  const fingerprint = visualAuthenticationFingerprint(definition);
  const uses = field => definition.steps.some(step => step.fields && Object.hasOwn(step.fields, field));
  const field = (name, label, help) => ({ name, label, type: name === 'login' ? 'text' : 'password', maxLength: 4096, required: name !== 'totp', ...(help ? { help } : {}) });
  await collectCredentialThroughLoopback(DESKTOP_PROFILE_ORIGIN, {}, {
    signal, ...(openBrowserFn ? { openBrowserFn } : {}), ...(handoffTimeoutMs ? { handoffTimeoutMs } : {}), ...(setupTimeoutMs ? { setupTimeoutMs } : {}), allowCancel: true,
    renderForm: ({ nonce, errorMessage }) => renderLocalFormPage({
      title: 'Данные входа',
      sections: [
        { paragraphs: ['Сохранение только на этом устройстве. Агент и Fippo не получат значения.', `Адреса входа: ${[...new Set(definition.steps.map(step => step.origin))].join(', ')}`] },
        ...(definition.setup ? [definition.setup] : []),
        { ...(errorMessage ? { notice: { tone: 'error', text: 'Проверьте поля. Данные не сохранены; повторите ввод или отмените настройку.' } } : {}), fields: [
          ...(uses('login') ? [field('login', 'Логин')] : []),
          ...(uses('password') ? [field('password', 'Пароль')] : []),
          ...(uses('totp') ? [field('totp', 'TOTP-секрет (необязательно)', 'Заранее включите TOTP у сервиса. Введите Base32-секрет или ссылку otpauth://totp, а не текущий код. Совместное хранение с паролем уменьшает независимость второго фактора. Можно оставить пустым и вводить код вручную.')] : []),
        ] },
        { notice: { tone: 'warning', text: 'Сохранять данные в браузере не нужно – подключение будет сохранено отдельно на этом устройстве. Если браузер предложит сохранить данные, выберите «Нет, спасибо».' } },
      ],
      form: { action: '/credential', nonce, actions: [
        { label: 'Сохранить на устройстве', name: 'decision', value: 'save' },
        { label: 'Отмена', name: 'decision', value: 'cancel', variant: 'secondary', formNoValidate: true },
      ] },
    }),
    parseSubmission: form => {
      const allowed = ['nonce', 'decision', ...['login', 'password', 'totp'].filter(uses)];
      if ([...form.keys()].some(key => !allowed.includes(key) || form.getAll(key).length !== 1) || form.get('decision') !== 'save') fail('invalid_input');
      return validateCredentials({ schemaVersion: 1, fingerprint, login: form.get('login') || '', password: form.get('password') || '', totp: (form.get('totp') || '').trim(), attempt: null }, definition);
    },
    doctorCredential: async () => {},
    persistCredential: async (_origin, _resolved, credentials) => { signal?.throwIfAborted(); await store.writeCredentials(credentials); },
    successMessage: 'Данные входа зашифрованы и сохранены на устройстве. Эту вкладку можно закрыть.',
    successTitle: 'Сохранено',
  });
}

/** Only closed structural observations cross the private browser boundary.
 * Persist the attempt BEFORE the first secret dispatch; timeout, crash, reload
 * or another CLI cannot replay it. A verified success may reconcile a pending
 * result without resubmitting. Human replacement explicitly clears the fence.
 */
export async function authenticateVisualBrowser({ store, definition, send, active, wait = sleep, now = Date.now, method = 'totp', prepareMail, requestMailCode, afterAuthentication }) {
  if (!['totp', 'email'].includes(method) || method === 'email'
    && (typeof requestMailCode !== 'function' || typeof prepareMail !== 'function'
      || !definition.steps.some(step => step.fields?.emailOtp))
    || afterAuthentication !== undefined && typeof afterAuthentication !== 'function') fail('invalid_input');
  const methodArguments = method === 'email' ? { method } : {};
  const observe = async (allowTransition = false) => {
    active();
    const value = await send('authentication-probe', method === 'email' ? methodArguments : undefined);
    // Chrome may replace the top frame between a confirmed submission and
    // its read-only observation. Only this closed local receiver transition
    // can wait for another probe, inside the original attempt deadline.
    // Never turn a failed fill/follow, generic transport or policy refusal
    // into a success or permission to dispatch another field.
    if (allowTransition && exact(value, ['state', 'reason']) && value.state === 'error'
      && value.reason === 'authentication_document_transition') return { state: 'unknown' };
    if (!exact(value, ['state', 'stepId', 'documentId']) || !['success', 'challenge', 'unknown'].includes(value.state) || (value.state === 'challenge' && (!definition.steps.some(step => step.id === value.stepId) || typeof value.documentId !== 'string' || !/^[0-9a-f-]{36}$/u.test(value.documentId)))) fail('authentication_unknown');
    return value;
  };
  let credentials, authenticated = false;
  try {
    const initial = await observe();
    if (initial.state === 'success') {
      // Reuse a proven active session without accessing the credential vault.
      // A previous pending fence is reconciled only if credentials are needed
      // again; it cannot authorize a replay merely from this success result.
      authenticated = true;
      return { state: 'saved_unverified', reason: 'none' };
    }
    if (initial.state !== 'challenge') return { state: 'manual_input_required', reason: 'authentication_required' };
    if (method === 'email' && definition.steps.find(step => step.id === initial.stepId)?.fields?.emailOtp)
      return { state: 'manual_input_required', reason: 'authentication_required' };
    credentials = validateCredentials(await store.readCredentials(), definition);
    if (credentials.attempt?.state === 'pending') fail('authentication_unknown');
    if (['pending', 'unknown'].includes(credentials.attempt?.mail?.acknowledgement)) fail('authentication_unknown');
    const attempt = { id: crypto.randomUUID(), state: 'pending', steps: [] };
    credentials.attempt = attempt;
    await store.writeCredentials(credentials);
    const requestedAt = now(), inputUntil = requestedAt + (method === 'email' ? 120_000 : 30_000);
    let postSubmitUntil;
    if (method === 'email') {
      if (typeof prepareMail !== 'function') fail('invalid_input');
      await prepareMail({ credentials, requestedAt, expiresAt: inputUntil });
      // A human/site navigation during mailbox preparation revokes the old
      // challenge rather than resuming a password on a different document.
      active(); const fresh = await observe();
      if (fresh.state !== 'challenge' || fresh.stepId !== initial.stepId || fresh.documentId !== initial.documentId) fail('authentication_unknown');
    }
    let probe = initial;
    while (now() < (postSubmitUntil ?? inputUntil)) {
      active();
      if (probe.state === 'success') {
        attempt.state = 'complete'; await store.writeCredentials(credentials);
        authenticated = true;
        return { state: 'saved_unverified', reason: 'none' };
      }
      const step = definition.steps.find(item => item.id === probe.stepId);
      if (probe.state === 'challenge' && step && !attempt.steps.includes(step.id) && now() < inputUntil) {
        // Different signed layouts describe alternatives for the same initial
        // sign-in. A redirect or a rerender cannot spend another password
        // step after the first alternative has already dispatched.
        if (step.protectedPasswordPost && attempt.steps.some(id =>
          definition.steps.some(prior => prior.id === id && prior.protectedPasswordPost)))
          return { state: 'manual_input_required', reason: 'authentication_unknown' };
        if (step.action === 'follow') {
          // Fence this value-free input in the SAME durable attempt before
          // dispatch. A lost click response cannot replay this transition or
          // restart the earlier password step in another invocation.
          attempt.steps.push(step.id); await store.writeCredentials(credentials); active();
          const value = await send('authentication-follow', { stepId: step.id, documentId: probe.documentId, ...methodArguments });
          if (!exact(value, ['state']) || value.state !== 'submitted') fail('authentication_unknown');
          await wait(200); active(); probe = await observe(true); continue;
        }
        if (step.fields.totp && credentials.totp) {
          const parsed = parseAgentSecretTotpValue(credentials.totp);
          const remaining = parsed.periodSeconds * 1000 - now() % (parsed.periodSeconds * 1000); parsed.secret.fill(0);
          if (remaining < 5000) {
            // Restart the WHOLE challenge after waiting, not just a field loop:
            // no partially filled/missing code may reach the submission path.
            await wait(remaining + 50); active(); probe = await observe(); continue;
          }
        }
        const values = {};
        for (const key of Object.keys(step.fields)) {
          if (key === 'emailOtp') {
            if (method !== 'email' || !requestMailCode) fail('authentication_required');
            values.emailOtp = await requestMailCode({ step, documentId: probe.documentId, credentials,
              requestedAt, expiresAt: inputUntil, persist: () => store.writeCredentials(credentials) });
            // Mail arrival can outlive navigation. Re-probe the whole signed
            // challenge and exact document before consuming the code locally.
            active(); const fresh = await observe();
            if (fresh.state !== 'challenge' || fresh.stepId !== step.id || fresh.documentId !== probe.documentId) {
              values.emailOtp = ''; fail('authentication_unknown');
            }
            continue;
          }
          if (!credentials[key]) return { state: 'manual_input_required', reason: 'authentication_required' };
          if (key === 'totp') {
            values.totp = deriveAgentSecretTotp(credentials.totp, now());
          } else values[key] = credentials[key];
        }
        // No old document token survives a time-window wait or navigation.
        if (probe.state !== 'challenge' || probe.stepId !== step.id) continue;
        attempt.steps.push(step.id); await store.writeCredentials(credentials); active();
        let value;
        try { value = await send('authentication-fill', { stepId: step.id, documentId: probe.documentId, values, ...methodArguments }); }
        finally { for (const key of Object.keys(values)) values[key] = ''; }
        if (!exact(value, ['state']) || value.state !== 'submitted') fail('authentication_unknown');
        // A web client may bootstrap its authenticated UI well after POST.
        // Only a positively acknowledged path-bound password submission earns
        // this extra observation time. Input and the browser lease keep their
        // original deadlines, even if another signed challenge appears later.
        if (step.protectedPasswordPost) postSubmitUntil = now() + Math.max(30_000, definition.postSubmitTimeoutMs ?? 60_000);
      }
      // Последняя пауза не должна выходить за срок текущего этапа.
      const remaining = (postSubmitUntil ?? inputUntil) - now();
      if (remaining <= 0) break;
      await wait(Math.min(remaining, postSubmitUntil === undefined ? 200 : 1_000));
      active(); probe = await observe(attempt.steps.length > 0);
      // Unknown after submission can be a normal redirect/SPA loading state.
      // Wait only within this attempt; never choose another field or method.
    }
    return { state: 'manual_input_required', reason: postSubmitUntil === undefined ? 'authentication_unknown' : 'authentication_timeout' };
  } finally {
    // The mail broker persists its structural outcome through this SAME
    // credentials object before we erase the in-memory secret strings. A late
    // callback must not accidentally overwrite saved credentials with blanks.
    try { if (afterAuthentication) await afterAuthentication(authenticated); }
    finally { if (credentials) { credentials.login = ''; credentials.password = ''; credentials.totp = ''; } }
  }
}

/** Fixed isolated-world credential adapter. Materialized with a SIGNED recipe,
 * never caller JS/selectors or values. Secret values arrive only in a private
 * extension message, stay in RAM/the provider form and are never observations.
 * Top-frame origin, document token, uniqueness, form destination and the whole
 * challenge are checked again immediately before each field and submission.
 */
export function installVisualAuthentication(definition, manualCompletion, selectPasswordContinuation, optionLabel, parseControls, locateControls) {
  if (window.top !== window) return;
  const documentId = crypto.randomUUID(), spent = new Set();
  const visible = element => {
    if (!(element instanceof HTMLElement) || element.hidden || element.closest('[hidden],[inert]')) return false;
    const css = getComputedStyle(element), rect = element.getBoundingClientRect();
    return css.display !== 'none' && css.visibility === 'visible' && css.opacity !== '0' && rect.width > 0 && rect.height > 0;
  };
  const unique = selector => {
    const nodes = [...document.querySelectorAll(selector)].filter(visible);
    return nodes.length === 1 ? nodes[0] : null;
  };
  const sensitive = () => [...document.querySelectorAll('input[type="password"],input[autocomplete="one-time-code" i]')].some(visible);
  const plainTextControl = element => element instanceof HTMLTextAreaElement
    || element instanceof HTMLInputElement && ['text', 'search', 'tel', 'url'].includes(element.type);
  const onDocument = item => location.origin === item.origin
    && (item.documentPath === undefined || location.pathname === item.documentPath);
  const challenge = (step, { requirePost = false, beforeSubmit = false } = {}) => {
    if (!onDocument(step)) return null;
    const container = unique(step.challenge);
    if (!container || step.manual.some(selector => [...document.querySelectorAll(selector)].some(visible))) return null;
    if (step.action === 'follow') {
      // Do not navigate away from a live password/OTP form. This operation
      // follows one observed same-origin anchor in its existing top frame;
      // forms, popup targets, downloads and arbitrary buttons are unsupported.
      if (sensitive()) return null;
      const target = unique(step.target);
      if (!(target instanceof HTMLAnchorElement) || target.hasAttribute('download')
        || (target.target && target.target !== '_self')) return null;
      const url = new URL(target.href, location.href);
      if (url.origin !== step.origin || url.pathname !== step.path || url.username || url.password || url.hash) return null;
      return { target };
    }
    const submit = step.submit === null ? null : unique(step.submit);
    // Some path-bound password forms enable their submit only after both
    // fields dispatch input. Match that control while filling, but require
    // the site itself to enable it before the host clicks. Non-password
    // challenges continue to require an enabled submit from the first probe.
    if (step.submit !== null && (!(submit instanceof HTMLButtonElement || submit instanceof HTMLInputElement)
      || ((!step.protectedPasswordPost || beforeSubmit) && submit.matches(':disabled')))) return null;
    const fields = [];
    for (const [key, selectors] of Object.entries(step.fields)) {
      const plan = parseControls?.(selectors[0]);
      const inputs = plan ? locateControls(plan, container) : selectors.map(unique);
      if (!inputs) return null;
      for (const input of inputs) {
        if (!(input instanceof HTMLInputElement) || input.matches(':disabled') || input.readOnly
          || !['text', 'email', 'tel', 'password', 'number'].includes(input.type)
          || key === 'password' && !plan && inputs.length === 1 && input.type !== 'password'
          || inputs.length > 1 && (!container.contains(input) || input.type === 'email')) return null;
        fields.push({ key, input, parts: inputs.length });
      }
    }
    if (new Set(fields.map(item => item.input)).size !== fields.length) return null;
    // A same-origin form action is necessary but does not sandbox the site's
    // own JavaScript. Only explicitly trusted provider origins may be signed.
    const form = fields[0]?.input.form;
    if (!form || fields.some(item => item.input.form !== form) || (submit && submit.form !== form)
      || (submit?.formTarget || form.target || '_self') !== '_self') return null;
    const action = new URL(step.protectedPasswordPost ? form.action : submit?.formAction || form.action, location.href);
    const method = (submit?.getAttribute('formmethod') || form.method).toLowerCase();
    if (action.origin !== step.origin) return null;
    if (step.protectedPasswordPost) {
      // Permit a same-document fallback or one reviewed native POST endpoint.
      // Never change a GET form that points elsewhere into a credential POST.
      const sameDocument = action.href === location.href;
      const pinnedPost = step.postActionPath !== undefined && method === 'post'
        && action.pathname === step.postActionPath && !action.search && !action.hash;
      if (form !== container || submit.type !== 'submit' || (!sameDocument && !pinnedPost) || action.username || action.password
        || submit.hasAttribute('formaction') || submit.hasAttribute('formmethod') || submit.hasAttribute('formtarget')
        || !['get', 'post'].includes(method) || requirePost && method !== 'post'
        || [...document.querySelectorAll('input[autocomplete="one-time-code" i],input[autocomplete="new-password" i]')].some(visible)
        || [...document.querySelectorAll('input[type="password"]')].filter(visible).length !== 1) return null;
    } else if (method !== 'post') return null;
    return { fields, submit, form, actionUrl: action.href };
  };
  const probe = (method = 'totp') => {
    if (!definition) return { state: 'unknown' };
    if (!sensitive() && definition.success.some(item => onDocument(item) && unique(item.selector))) return { state: 'success' };
    if (!['totp', 'email'].includes(method)) return { state: 'unknown' };
    const matches = definition.steps.filter(step => (!step.factor || step.factor === method) && challenge(step));
    return matches.length === 1 ? { state: 'challenge', stepId: matches[0].id, documentId } : { state: 'unknown' };
  };
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    try {
      if (message?.kind === 'authentication-resume') {
        // Standalone ready confirms the owner's handoff, not site login.
        // The isolated nonce binds both probes to this same HTTPS document.
        // Never send form data or let a signed skill skip its success checks.
        if (message.standalone && !definition && !manualCompletion) {
          const ready = location.protocol === 'https:' && document.readyState === 'complete' && !sensitive();
          respond(ready ? { state: 'success', documentId } : { state: 'unknown' }); return;
        }
        const ready = document.readyState === 'complete' && !sensitive()
          && definition?.success.some(item => item.documentPath && onDocument(item) && unique(item.selector))
          && !definition.steps.some(step => step.origin === location.origin
            && [step.challenge, ...step.manual].some(selector => [...document.querySelectorAll(selector)].some(visible)));
        respond(ready ? { state: 'success', documentId } : { state: 'unknown' }); return;
      }
      if (message?.kind === 'manual-completion-probe') {
        // Scalar-only private evidence. Do not expose selectors, page text,
        // identity/credential values or a general DOM reader while manual.
        if (!manualCompletion || document.readyState !== 'complete' || sensitive()) {
          respond({ state: 'unknown' }); return;
        }
        const search = manualCompletion.publicSearch;
        const matchesRoute = item => location.origin === item.origin
          && (location.pathname === item.pathPrefix
            || !search && location.pathname.startsWith(item.pathPrefix.endsWith('/') ? item.pathPrefix : item.pathPrefix + '/'));
        if (search) {
          // The worker supplies the original search term from its own setup
          // navigation. Nothing from this document leaves the isolated adapter.
          const query = message.query;
          if (!query) { respond({ state: 'unknown' }); return; }
          if (search.captcha.some(item => matchesRoute(item) && [...document.querySelectorAll(item.selector)].some(visible))) {
            respond({ state: 'captcha', documentId }); return;
          }
          const parameters = new URL(location.href).searchParams.getAll(search.parameter);
          if (parameters.length !== 1 || parameters[0] !== query || !manualCompletion.success.some(matchesRoute)) {
            respond({ state: 'unknown' }); return;
          }
          // A matching URL alone can point at a loading or stale page. The
          // visible public query control must also show the exact same term.
          const field = unique(search.field);
          if (!plainTextControl(field) || field.value !== query) {
            respond({ state: 'unknown' }); return;
          }
        }
        const success = manualCompletion.success.some(item => matchesRoute(item)
            && item.selectors.every(selector => unique(selector))
            && !item.blocked.some(selector => [...document.querySelectorAll(selector)].some(visible)));
        respond(success ? { state: 'success', documentId } : { state: 'unknown' }); return;
      }
      if (message?.kind === 'authentication-guard') {
        // A visible credential field determines the capture format. Ordinary
        // actions on an already reviewed redacted form do not read its value.
        // A signed login recipe still owns its own active challenge.
        const blocked = (message.formActions !== true || definition) && sensitive()
          || Boolean(definition?.steps.some(step => challenge(step)));
        respond({ blocked: Boolean(blocked), documentId }); return;
      }
      if (message?.kind === 'browser-table-clipboard') {
        // Only the worker of an actual headless Chromium sends this fixed
        // message. Chrome gives that process an in-memory clipboard. The
        // target document and auth guard are checked before staging any data.
        if (documentId !== message.documentId || location.href !== message.url || sensitive()
          || definition?.steps.some(step => challenge(step))) { respond(false); return; }
        const write = message.html === null ? navigator.clipboard.writeText('')
          : navigator.clipboard.write([new ClipboardItem({
            'text/html': new Blob([message.html], { type: 'text/html' }),
          })]);
        void write.then(() => respond(true), () => respond(false));
        return true;
      }
      if (message?.kind === 'browser-select-option' || message?.kind === 'browser-copy-selection'
        || message?.kind === 'browser-paste-selection') {
        // The worker has spent the reviewed frame. Recheck the top document
        // and credential gate here, in the same renderer turn as the read or
        // insertion. A focus/navigation change cannot redirect a pending value
        // between a separate preflight and native edit.
        if (documentId !== message.documentId || location.href !== message.url
          || (message.kind !== 'browser-select-option' && sensitive()) || definition?.steps.some(step => challenge(step))) {
          respond(null); return;
        }
        if (message.kind === 'browser-select-option') {
          const select = document.elementFromPoint(message.x, message.y)?.closest('select');
          const option = select?.options[message.optionIndex];
          // Choose the observed label at its original index. A replaced,
          // disabled or covered control cannot receive another option's action.
          if (!visible(select) || select.matches(':disabled,[aria-disabled="true"]')
            || !option || option.matches(':disabled') || option.closest('[hidden]')
            || getComputedStyle(option).display === 'none' || optionLabel(option) !== message.optionLabel) {
            respond(false); return;
          }
          if (!option.selected) {
            option.selected = true;
            // Native option changes affect form state and emit these two
            // events. Site handlers run once, without an implicit Enter/save.
            select.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
            select.dispatchEvent(new Event('change', { bubbles: true }));
          }
          respond(true); return;
        }
        const active = document.activeElement;
        if (message.kind === 'browser-copy-selection') {
          if (plainTextControl(active)) {
            const start = active.selectionStart, end = active.selectionEnd;
            respond(visible(active) && end > start && end - start <= 4000 ? active.value.slice(start, end) : null);
          } else {
            const selection = document.getSelection();
            // Read only a rendered, noncollapsed selection in the top page.
            // An unsupported focused input must not fall through to its value.
            respond(!(active instanceof HTMLInputElement) && selection?.rangeCount === 1
              && !selection.isCollapsed && selection.getRangeAt(0).getClientRects().length
              ? selection.toString().slice(0, 4001) : null);
          }
          return;
        }
        const editable = visible(active) && (plainTextControl(active)
          ? !active.disabled && !active.readOnly : active.isContentEditable);
        // Chromium's editor operation preserves selection replacement and
        // emits the ordinary input event used by controlled editors. It does
        // not dispatch paste listeners, trigger a submit, or touch a clipboard.
        respond(editable && Date.now() < message.until && typeof message.text === 'string'
          && message.text.length > 0 && message.text.length <= 4000 && message.text.isWellFormed()
          && document.execCommand('insertText', false, message.text));
        return;
      }
      if (message?.kind === 'protected-password-outcome') {
        // Report only a standard visible field's type. A visible password
        // does not establish rejection. A code field does not identify its
        // factor. Neither field values nor the site's explanation are read.
        const passwords = document.querySelectorAll('input[type="password"]');
        const codes = document.querySelectorAll('input[autocomplete="one-time-code" i]');
        if (passwords.length + codes.length > 64) { respond(null); return; }
        const visiblePasswords = [...passwords].filter(visible).length;
        const visibleCodes = [...codes].filter(visible).length;
        if (visiblePasswords + visibleCodes !== 1) { respond(null); return; }
        respond(visiblePasswords === 1 ? 'password_form_visible' : 'verification_code_visible'); return;
      }
      if (message?.kind === 'protected-password-form') {
        // The extension asks about the currently observed document. Keep
        // the account label, field value and site content inside this
        // isolated document. Return only the native continuation point.
        const passwordFields = document.querySelectorAll('input[type="password"]');
        if (passwordFields.length > 64) { respond(null); return; }
        // A framework may retain hidden fields from earlier views. Only the
        // single visible field can earn the existing password observation.
        const visibleFields = [...passwordFields].filter(visible);
        const password = visibleFields.length === 1 ? visibleFields[0] : null;
        const ready = password instanceof HTMLInputElement && !password.disabled && !password.readOnly
          && !password.value && password.autocomplete !== 'new-password'
          && ![...document.querySelectorAll('input[autocomplete="one-time-code" i]')].some(visible);
        if (!ready) { respond(null); return; }
        const next = selectPasswordContinuation(password.form);
        if (!next) { respond(null); return; }
        const { button } = next;
        if (button.form) {
          const action = new URL(button.getAttribute('formaction') || button.form.action, location.href);
          const target = button.formTarget || button.form.target || '_self';
          if (action.origin !== location.origin || target !== '_self') { respond(null); return; }
        }
        const rect = button.getBoundingClientRect();
        const x = Math.floor((Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2);
        const y = Math.floor((Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2);
        const hit = document.elementFromPoint(x, y);
        respond(hit && button.contains(hit) ? { x, y } : null);
        return;
      }
      if (!definition) return;
      if (message?.kind === 'authentication-probe') { respond(probe(message.method)); return; }
      if (message?.kind === 'authentication-follow') {
        const current = probe(message.method), step = definition.steps.find(step => step.id === message.stepId);
        if (!step || step.action !== 'follow' || current.state !== 'challenge'
          || current.stepId !== step.id || message.documentId !== documentId || spent.has(step.id)
          || Object.hasOwn(message, 'values')) throw Error();
        const controls = challenge(step);
        if (!controls) throw Error();
        // Burn the document-local token before the provider's event handler
        // runs. Recheck the target immediately before the single click.
        spent.add(step.id);
        if (!controls.target.isConnected || challenge(step)?.target !== controls.target) throw Error();
        controls.target.click(); respond({ state: 'submitted' }); return;
      }
      if (message?.kind !== 'authentication-fill') return;
      const current = probe(message.method), step = definition.steps.find(item => item.id === message.stepId);
      if (!step || step.action === 'follow' || current.state !== 'challenge' || current.stepId !== step.id || message.documentId !== documentId || spent.has(step.id) || !message.values || Object.keys(message.values).sort().join() !== Object.keys(step.fields).sort().join()) throw Error();
      for (const [key, value] of Object.entries(message.values)) if (typeof value !== 'string' || !value || value.length > 4096 || (['totp', 'emailOtp'].includes(key) && !/^\d{6}(?:\d{2})?$/u.test(value))) throw Error();
      const controls = challenge(step);
      if (!controls) throw Error();
      // Fence BEFORE setting the first character. Even an event handler that
      // throws, navigates, submits early or replaces a field cannot replay it.
      spent.add(step.id);
      if (step.protectedPasswordPost && controls.form.method !== 'post') {
        // Make a native fallback a POST before setting either field. The page
        // still receives its normal events. Leave the safe method in place
        // until navigation, including if its handler submits asynchronously.
        controls.form.method = 'post';
      }
      // A saved PIN is still a password, never an OTP seed or approval.
      // Check count and alphabet for all segments before any setter.
      for (const { key, parts } of controls.fields) {
        if (parts > 1 && (message.values[key].length !== parts || /[^0-9]/u.test(message.values[key]))) throw Error();
      }
      const indexes = {};
      for (const [position, { key, input, parts }] of controls.fields.entries()) {
        const fresh = challenge(step, { requirePost: step.protectedPasswordPost === true });
        if (!input.isConnected || fresh?.form !== controls.form || fresh.fields.length !== controls.fields.length
          || fresh.fields.some((item, i) => item.input !== controls.fields[i].input)
          || step.protectedPasswordPost && (fresh.submit !== controls.submit || fresh.actionUrl !== controls.actionUrl)) throw Error();
        const value = message.values[key];
        const index = indexes[key] || 0; indexes[key] = index + 1;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, parts > 1 ? value[index] : value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        // The last digit can dismiss an SPA challenge synchronously.
        // The signed success probe is still required to establish login.
        if (parts > 1 && step.submit === null && position === controls.fields.length - 1
          && controls.fields.every(item => item.key !== key || !item.input.isConnected)) {
          respond({ state: 'submitted' }); return;
        }
      }
      const final = challenge(step, { requirePost: step.protectedPasswordPost === true, beforeSubmit: true });
      if (!final || final.form !== controls.form || final.submit !== controls.submit
        || final.fields.length !== controls.fields.length
        || final.fields.some((item, i) => item.parts > 1 && item.input !== controls.fields[i].input)
        || step.protectedPasswordPost && final.actionUrl !== controls.actionUrl) throw Error();
      // A TOTP last-character handler may already submit. No click is made if
      // it replaced/detached the form. Such an uncertain result stays fenced.
      // null is a signed declaration that the provider auto-submits on input.
      // Never add an extra click to such a challenge (including segmented OTP).
      controls.submit?.click(); respond({ state: 'submitted' });
    } catch { respond({ state: 'unknown' }); }
    finally {
      if (message?.values) for (const key of Object.keys(message.values)) message.values[key] = '';
    }
  });
}
