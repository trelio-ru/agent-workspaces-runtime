import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { writePrivateJsonFile } from './trelio-workspace.mjs';
import { loadVisualDependencies, windowsVisualLaunchRoot } from './trelio-visual-bootstrap.mjs';
import { ProtectedVisualStore } from './trelio-visual-store.mjs';
import { createVisualOriginPolicy } from './trelio-visual-browser.mjs';
import { ExtensionVisualBrowser, visualNavigationFixturePhase, visualProfileFailureReason, visualStartupFixturePhase } from './trelio-visual-extension-browser.mjs';
import { visualStartupDiagnostic, visualStartupReason, visualStartupPhase, visualStatus } from './trelio-visual-result.mjs';
import { BROWSER_PROFILE_LIMIT_ERROR } from './trelio-browser-session.mjs';
import { VISUAL_SHUTDOWN_MS, createVisualControlServer, retireVisualWorkerOwner, readVisualOwner,
  publishVisualWorkerOwner, createVisualIdleSupervisor, createVisualStartupRead } from './trelio-visual-session.mjs';
import { PROCESS_DIAGNOSTIC_CODES, ProcessDiagnosticError, parseProcessDiagnostic,
  processDiagnosticCauseCode } from './trelio-process-diagnostics.mjs';

// This is a host-owned entrypoint, not a provider-selectable executable. Only
// the private descriptor path enters argv; token/session values stay in the
// owner-checked file. No browser or native output is forwarded to the model.
const file = process.argv[2];
let engine, server, timer, idle, owner, current = visualStatus('preparing'), stopping = false, closeResult;
const startupAbort = new AbortController();
let startup, startupFailed = false;
let store, initialRead;
let startupPhase = 'owner_read';
let fixtureOnly = false, fixtureWrites = Promise.resolve();
const fixtureEvidence = [];
function fixtureDiagnostic(value) {
  if (!fixtureOnly) return;
  // Only a synthetic localhost owner can enable this file. Never persist a
  // native exception, browser output, URLs, tokens or cookie values. Preserve
  // a short chronological tail so a detached startup has the same closed
  // evidence as the in-process native fixture, including early browser exit.
  const stages = ['startup_dependencies', 'startup_browser', 'startup_failed', 'policy', 'policy_read', 'policy_write', 'window_inventory', 'auth', 'window', 'extension_not_ready', 'extension_not_connected', 'browser_exit', 'native_log', 'native_log_unavailable', 'windows_closed', 'browser_quit', 'browser_stop_timeout', 'close_queue', 'close_manual', 'close_browser', 'close_snapshot', 'shutdown_start', 'shutdown_claim', 'shutdown_complete', 'navigation_transport'];
  const finishingStages = ['stopped_profile_snapshot_failed', 'stopped_profile_persist_failed', 'stopped_profile_cleanup_failed', 'manual_finish_failed'];
  if (!stages.includes(value.stage) && !finishingStages.includes(value.stage) && value.stage !== 'startup_handshake') return;
  const record = { stage: value.stage };
  if (value.stage === 'startup_handshake') {
    // Revalidate the bounded RAM witness at its file boundary. Never persist
    // request/header/error fields, arbitrary phase names or socket payloads.
    if (!Array.isArray(value.milestones) || value.milestones.length > 32) return;
    record.milestones = value.milestones.flatMap(item => {
      const phase = visualStartupFixturePhase(item?.phase), elapsedMs = item?.elapsedMs;
      return phase && Number.isSafeInteger(elapsedMs) && elapsedMs >= 0 && elapsedMs <= 600_000
        ? [{ phase, elapsedMs }] : [];
    });
  }
  if (value.stage === 'navigation_transport') {
    // Track only the original fixture navigation. Arbitrary extension errors,
    // URLs and request identity must never reach the persisted tail.
    if (!['sent', 'reply_received', 'extension_error', 'response_timeout', 'socket_unavailable', 'socket_closed'].includes(value.outcome)) return;
    record.outcome = value.outcome;
    if (['navigate', 'screenshot', 'read-text', 'scroll'].includes(value.operation)) record.operation = value.operation;
    const phase = visualNavigationFixturePhase(value.phase);
    if (phase) record.phase = phase;
  }
  const finishing = finishingStages.includes(value.stage);
  // A ready/save failure is not startup. Preserve only its closed original
  // operation/errno and owned-file category; never serialize the Error, path,
  // profile or bearer. This adds evidence, not a save/input/cleanup retry.
  if (finishing) {
    if (['native_log', 'cookie_store', 'crashpad', 'profile_other', 'extension', 'other'].includes(value.target)) record.target = value.target;
    if (['operation_failed', 'storage_unavailable', 'browser_process_lost', 'lease_expired'].includes(value.reason)) record.reason = value.reason;
    if (['VISUAL_STORAGE_UNAVAILABLE', 'VISUAL_STORAGE_UNSAFE', 'VISUAL_STORAGE_CORRUPT', 'VISUAL_STORAGE_CONFLICT', 'VISUAL_STORAGE_BUSY', 'VISUAL_STORAGE_TOO_LARGE', BROWSER_PROFILE_LIMIT_ERROR].includes(value.storageCode)) record.storageCode = value.storageCode;
  }
  for (const key of ['sandboxUnavailable', 'displayUnavailable', 'extensionUnavailable']) if (typeof value[key] === 'boolean') record[key] = value[key];
  for (const key of ['exitCode', 'osCryptErrors', 'cookieErrors', 'sqliteErrors', 'networkSandboxErrors']) if (Number.isSafeInteger(value[key])) record[key] = value[key];
  if (['SIGKILL', 'SIGTERM', 'SIGTRAP', 'SIGABRT', 'SIGSEGV', null].includes(value.signal)) record.signal = value.signal;
  if (['accepted', 'refused', 'not_found', 'helper_failed'].includes(value.state)) record.state = value.state;
  // Reuse the common closed subprocess categories. Never persist an Error,
  // message, stack, filesystem path, descriptor or arbitrary cause string.
  if (['owner_read','policy','control_server','control_listen','owner_publish','dependencies','browser'].includes(value.startupPhase)) record.startupPhase = value.startupPhase;
  // Both are host-owned constant refusals, never arbitrary exception prose.
  // Distinguish a busy descriptor mutex from an expired/changed original claim
  // when a synthetic detached worker fails before browser startup.
  if(value.startupPhase==='owner_publish' && ['VISUAL_OWNER_BUSY','VISUAL_IDENTITY_INVALID'].includes(value.error?.message))
    record.ownerFailure=value.error.message;
  if (PROCESS_DIAGNOSTIC_CODES.includes(value.failureCode)) record.failureCode = value.failureCode;
  if (value.causeCode === 'UNKNOWN' || processDiagnosticCauseCode({code:value.causeCode}) === value.causeCode) record.causeCode = value.causeCode;
  // Node's filesystem error includes private paths/message as well as a fixed
  // syscall name. Retain ONLY the allowlisted operation for synthetic startup
  // evidence: EPERM at owner publication must distinguish an atomic rename
  // from opening a temporary file, without retrying any write or changing ACLs.
  if (value.startupPhase === 'owner_publish'
      && ['open', 'rename', 'lstat', 'stat', 'mkdir', 'unlink'].includes(value.error?.syscall)) {
    record.ioOperation = value.error.syscall;
  }
  if (finishing && ['open', 'rename', 'lstat', 'stat', 'mkdir', 'unlink', 'rmdir', 'scandir', 'read'].includes(value.ioOperation)) record.ioOperation = value.ioOperation;
  if (value.error instanceof ProcessDiagnosticError) {
    // The SAME canonical parser strips even a typed error's message before
    // copying its allowed native operation/phase/timeout/cause dimensions.
    const closed = parseProcessDiagnostic('Ошибка: ' + JSON.stringify(value.error.toJSON()));
    if (closed) record.process = closed;
  }
  fixtureEvidence.push(record); if (fixtureEvidence.length > 32) fixtureEvidence.shift();
  const snapshot = fixtureEvidence.slice();
  // Parallel synthetic workers must not replace each other's failure tail.
  // The verified host execution hash selects only this fixture's filename;
  // legacy single-worker evidence keeps its existing path. No extra write or
  // production journal is introduced, and the active claim stays untouched.
  const name = /^[a-f0-9]{64}$/u.test(owner.executionOwner ?? '')
    ? `fixture-diagnostic-${owner.executionOwner}.json` : 'fixture-diagnostic.json';
  fixtureWrites = fixtureWrites.then(() => writePrivateJsonFile(path.join(owner.directory, name), { evidence: snapshot })).catch(() => {});
}
async function stop() {
  if (closeResult) return closeResult;
  stopping = true; clearTimeout(timer);
  idle?.stop();
  fixtureDiagnostic({ stage: 'shutdown_start' });
  startupAbort.abort();
  // Join the same in-flight input and profile save before the exact-child
  // crash watchdog fires. The transport waits for this worker's receipt.
  const watchdog = setTimeout(() => { engine?.abort(); process.exit(1); }, VISUAL_SHUTDOWN_MS);
  watchdog.unref();
  // The next command in this chat may follow the close reply immediately.
  // Settle the original save and retire its exact claim BEFORE that reply.
  // Old authenticated connections can only observe this result. A new
  // launch gets a separate token and cannot be removed by this worker.
  closeResult = (async () => {
    let outcome;
    try {
      await startup?.catch(() => {});
      outcome = (await engine?.close()) ?? visualStatus('closed');
    } catch (error) {
      outcome = visualStatus('error', visualProfileFailureReason(error));
    }
    fixtureDiagnostic({ stage: 'shutdown_claim' });
    try { await retireVisualWorkerOwner(file, owner, outcome); }
    catch {
      // A failure to retire the claim must not mask a more specific refusal
      // from the original profile save. The watchdog still bounds shutdown.
      if (outcome.state !== 'error') outcome = visualStatus('error', 'operation_failed');
    }
    fixtureDiagnostic({ stage: 'shutdown_complete' });
    await fixtureWrites;
    return outcome;
  })();
  void closeResult.then(async () => {
    // Drain the in-flight response before exiting this detached process.
    if (server) await new Promise(resolve => server.close(resolve));
    process.exit(0);
  }).catch(() => process.exit(1));
  return closeResult;
}
try {
  owner = await readVisualOwner(file);
  if (owner.schemaVersion !== 1 || !/^[0-9a-f]{64}$/u.test(owner.token) || !Number.isSafeInteger(owner.deadlineAt) || owner.deadlineAt <= Date.now()) throw new Error('invalid_input');
  initialRead = createVisualStartupRead(owner.operation);
  startupPhase = 'policy';
  const policy = createVisualOriginPolicy(owner);
  fixtureOnly = policy.fixtureOnly === true;
  timer = setTimeout(() => { void stop(); }, owner.deadlineAt - Date.now());
  // The detached owner, rather than a model turn or a source poll, owns this
  // clock. Idle expiry follows the SAME flush/own-child/claim cleanup path as
  // explicit close. It preserves the encrypted login and never touches another
  // chat's browser or the user's Chrome. The absolute lease remains unchanged.
  idle = createVisualIdleSupervisor({ onIdle: () => { void stop(); } });
  const pendingKeyRead = () => store?.waitingForMacKeychain && visualStatus('preparing', 'keychain_read_pending', { sessionId: engine.sessionId });
  let keyReadReported = false;
  // The initial open may have returned "preparing" before the worker knew
  // its place. Do not retain URL/arguments once this receipt has been sent.
  const reportedTickets = new WeakSet();
  async function dispatch(operation, args, signal) {
    if (operation === 'close') return stop();
    // A concurrent poll sees the same commit (or refusal) as explicit close.
    // Reporting "closed" here would let a caller start from the old revision
    // while the only worker that holds the refreshed login is still saving.
    if (stopping) return closeResult;
    if (operation === 'wait') {
      // Wait only for the current manual/preparation phase; never invent login
      // readiness from a closed window, and never extend the browser lease.
      if (!args || Object.keys(args).length) return visualStatus('error', 'invalid_input');
      const until = Math.min(Date.now() + 30_000, owner.deadlineAt);
      let observation;
      do {
        if (stopping) return closeResult;
        const pending = engine?.queuedOpen;
        if (pending) {
          // Only a live wait may advance a pending open. No detached timer
          // logs in on behalf of an abandoned chat. A queued wait is work
          // until admission; passive polls on a running browser stay passive.
          if (signal?.aborted) return stop();
          // A detached first navigate/setup returns preparing before the
          // admission decision. Report its place immediately on first wait.
          if (!reportedTickets.has(pending)) {
            reportedTickets.add(pending);
            return engine.call('status');
          }
          const previous = pending.position;
          observation = await idle.run(pending.operation, pending.args,
            () => engine.call(pending.operation, pending.args, signal, pending));
          if (signal?.aborted && engine.queuedOpen === pending) return stop();
          if (observation.reason !== 'session_queued' || observation.queuePosition !== previous) return observation;
          await sleep(1000);
          continue;
        }
        observation = pendingKeyRead() || initialRead.observe('wait', current)
          || (engine && !startupFailed ? await engine.call('status') : current);
        // Surface a possible system dialog promptly. Subsequent waits block
        // for the original read to progress instead of encouraging fast polls.
        if (observation.reason === 'keychain_read_pending' && !keyReadReported) {
          keyReadReported = true;
          break;
        }
        if (observation.reason === 'captcha_visible' || !['preparing', 'manual_input_required'].includes(observation.state)) break;
        await sleep(250);
      } while (Date.now() < until);
      return observation;
    }
    if (!engine || startupFailed) return current;
    // Let the exact existing macOS read finish in this worker. No sign-in or
    // other browser command is dispatched while the original key is pending.
    const observation = pendingKeyRead() || initialRead.observe(operation, current);
    if (observation?.reason === 'keychain_read_pending') keyReadReported = true;
    if (observation) return observation;
    const result = await idle.run(operation, args, () => engine.call(operation, args, signal));
    if (result.reason === 'session_queued' && engine.queuedOpen) reportedTickets.add(engine.queuedOpen);
    return result;
  }
  startupPhase = 'control_server';
  // Only first-party browser workers expose the private checkout channel.
  // Skills cannot opt in via a public visual command or a page argument.
  const secretDelivery = owner.standaloneBrowser === true;
  server = createVisualControlServer({ token: owner.token, dispatch,
    ...(secretDelivery ? { secretDispatch: message => {
      if (!engine || startupFailed || stopping) return { state: 'refused', reasonCode: 'browser_unavailable' };
      return engine.secretBrowserCall(message);
    } } : {}),
    mailDispatch: message => {
      if (!engine) throw Error('authentication_mail_unavailable');
      return engine.mailCall(message);
    } });
  server.requestTimeout = 55_000; server.headersTimeout = 30_000;
  startupPhase = 'control_listen';
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  startupPhase = 'owner_publish';
  await publishVisualWorkerOwner(file, owner, { pid: process.pid, port: server.address().port });
  startupPhase = 'dependencies';
  fixtureDiagnostic({ stage: 'startup_dependencies' });
  startup = visualStartupPhase('dependencies', () => loadVisualDependencies({ signal: startupAbort.signal }));
  const dependencies = await startup;
  if (stopping || Date.now() >= owner.deadlineAt) throw new Error('VISUAL_START_CANCELLED');
  startupPhase = 'storage_prepare';
  store = new ProtectedVisualStore({ directory: owner.directory, scope: owner.scope,
    executionOwner: owner.executionOwner, AsyncEntry: dependencies.AsyncEntry,
    ...(owner.sharedMacVaultRead === true ? { sharedMacVaultRead: { signal: startupAbort.signal, deadlineAt: owner.deadlineAt } } : {}) });
  fixtureDiagnostic({ stage: 'startup_browser' });
  // Keep the detached fixture's Chromium flags identical to production. Its
  // closed process/extension events do not require native log-file switches.
  startupPhase = 'browser';
  const windowsLaunchRoot = process.platform === 'win32'
    ? windowsVisualLaunchRoot({ fixtureDirectory: fixtureOnly ? owner.directory : undefined })
    : undefined;
  engine = new ExtensionVisualBrowser({ workerOwnsDeadline: true, dependencies, store, windowsLaunchRoot, policy, origins: owner.origins, domains: owner.domains, externalNavigation: owner.externalNavigation === true, profileAuthentication: owner.profileAuthentication === true, singleAccountSession: owner.singleAccountSession ?? false,
    authentication: owner.authentication || null, manualCompletion: owner.manualCompletion || null, mailIdentity: owner.mailIdentity || null, observationMode: owner.observationMode || 'image', standaloneBrowser: owner.standaloneBrowser === true,
    standaloneMode: owner.standaloneMode, presentation: owner.presentation || 'windowed', semanticControls: owner.semanticControls === true, fieldCheckPolicy: owner.fieldCheckPolicy || null, linkedItemPolicy: owner.linkedItemPolicy || null, referenceRoutes: owner.referenceRoutes || [], attachmentDownloads: owner.attachmentDownloads === true, attachmentRedirectDomains: owner.attachmentRedirectDomains || [], attachmentFilePolicy: owner.attachmentFilePolicy ?? null, audioDownloads: owner.audioDownloads === true, fileUploads: owner.fileUploads === true, tablePaste: owner.tablePaste === true, captureCopyLink: owner.captureCopyLink === true, fileUploadPickerPaths: owner.fileUploadPickerPaths || [], lease: { deadlineAt: owner.deadlineAt }, testHeadless: owner.testHeadless === true, ...(fixtureOnly ? { testDiagnostics: fixtureDiagnostic, testNativeLogging: false } : {}) });
  if (secretDelivery) engine.enableBrowserSecrets();
  current = await idle.run(owner.operation, owner.args, () => engine.call(owner.operation, owner.args));
  initialRead.finish(current);
} catch (error) {
  fixtureDiagnostic({ stage: 'startup_failed', startupPhase, error, failureCode:error.diagnosticCode,
    causeCode:processDiagnosticCauseCode(error) });
  startupFailed = true;
  const diagnostic = visualStartupDiagnostic(startupPhase === 'browser' ? 'browser_spawn' : startupPhase, undefined, error);
  current = visualStatus('error', visualStartupReason(diagnostic), { diagnostic });
  // Preserve a failed startup for an explicit close/status decision. Do not
  // retry installation, login or the initial action from another invocation.
  if (!server) process.exitCode = 1;
}
process.on('SIGTERM', () => { void stop(); });
process.on('SIGINT', () => { void stop(); });
