import { parseSecretControls, locateSecretControls, committedBrowserFrameUrl, createBrowserRequestPacing, createBrowserTabBudget, PROTECTED_PASSWORD_FIELD, selectProtectedPasswordContinuation } from './trelio-browser-policy.mjs';
import { buildTextObserverScript, buildReadablePageUrlScript, visualOptionLabel, validateTextResult, projectVisualDocumentReference, TEXT_KIND, normalizeBusinessFieldPolicy, normalizeLinkedItemPolicy, normalizeVisualReferenceRoutes, validBusinessFieldChecks, readableLinkUrl } from './trelio-browser-text.mjs';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { inspectEmbeddedControl, projectEmbeddedControlPoint, visualExtensionWorker, visualDocumentResponsePolicy, visualDownloadSuffix, visualSvgOffscreenDocument } from './trelio-visual-extension-worker.mjs';
import { externalApplicationUrl, guardExternalNavigation, guardExternalPopups, installExternalApplicationBridge, visualLinkRouter, visualAttachmentReceiver, visualAttachmentRouter, visualCopyLinkRouter, visualAudioReceiver, visualAudioRouter } from './trelio-visual-link-router.mjs';
import { visualCookieState, visualCookieStateSource } from './trelio-visual-cookie-state.mjs';
import { VISUAL_STARTUP_MS, VISUAL_COMMAND_MS, acquireVisualAccountSession, updateVisualAccountQueue, installVisualAuthentication, normalizeVisualAuthentication, normalizeVisualManualCompletion, configureVisualAuthentication, authenticateVisualBrowser, hasVisualAuthenticationCredentials } from './trelio-visual-session.mjs';
import { createVisualLaunchDirectory, ensureVisualChromium, prepareVisualPrivateDirectory,
  validateWindowsVisualLaunchRoot, visualChildEnvironment } from './trelio-visual-bootstrap.mjs';
import { STANDALONE_ATTACHMENT_CACHE_BYTES, validateVisualStartupDiagnostic, visualStartupDiagnostic, visualStartupReason, validateVisualAttachmentDiagnostic, validateVisualAudioDiagnostic, validateVisualDocumentDiagnostic, validVisualErrorPage, validVisualArguments, validVisualUploadFiles, visualStatus, normalizeBrowserVisualResult, normalizeVisualThumbnailPng, validateVisualResult, VISUAL_RESULT_KIND, BROWSER_FILE_KIND, BROWSER_PNG_DERIVATIVE_KIND, UPLOAD_RECEIPT_KIND, COPIED_REFERENCE_KIND, INLINE_TEXT_KIND, MAX_VISUAL_INLINE_TEXT_BYTES, validateVisualCommandResult, visualSiteDialogInstruction } from './trelio-visual-result.mjs';
import { visualAttachmentFormat, visualAudioFormat, normalizeVisualAttachmentFilePolicy, normalizeVisualAttachmentRedirectDomains, normalizeVisualPickerPaths, MAX_ATTACHMENT_BYTES } from './trelio-visual-browser.mjs';
import { assertPrivatePathKind } from './trelio-workspace.mjs';
import { snapshotVisualProfile, restoreVisualProfile, prepareVisualProfileStartup } from './trelio-visual-profile.mjs';
import { acquireBrowserMailLock, BROWSER_PROFILE_LIMIT_ERROR, browserProfileTooLarge, chromiumHeadlessUserAgentSwitch, ProtectedBrowserMailAttempt } from './trelio-browser-session.mjs';
import { windowsPrivateWorkerOptions } from './trelio-hook-private-session.mjs';

// The native grant can carry one digest for the original visual document.
// A second observation at the same URL gets a different frame ID. Include
// the session so the binding also dies with this instance of the browser.
const secretBrowserObservationSha256 = (sessionId, frameId, { targetOrigin, targetUrlSha256 }) =>
  crypto.createHash('sha256').update(JSON.stringify([
    'trelio-managed-secret-document/v1', sessionId, frameId, targetOrigin, targetUrlSha256,
  ])).digest('hex');

/** Reduce a lifecycle failure BEFORE invoking any fixture callback. Some
 * in-process fixtures serialize that callback directly; forwarding a native
 * Error would leak its enumerable path/syscall fields even if the detached
 * worker later sanitizes its own file. Reuse the common errno/process parser;
 * retain only fixed storage/reason/syscall names, never messages or paths.
 */
export const visualLifecycleFailureEvidence = error => {
  const diagnostic = visualStartupDiagnostic('storage_prepare', undefined, error);
  return {
    causeCode: diagnostic.causeCode ?? 'UNKNOWN',
    ...(diagnostic.failureCode ? { failureCode: diagnostic.failureCode } : {}),
    ...(['operation_failed', 'storage_unavailable', 'browser_process_lost', 'lease_expired'].includes(error?.code) ? { reason: error.code } : {}),
    ...(['VISUAL_STORAGE_UNAVAILABLE', 'VISUAL_STORAGE_UNSAFE', 'VISUAL_STORAGE_CORRUPT', 'VISUAL_STORAGE_CONFLICT', 'VISUAL_STORAGE_BUSY', 'VISUAL_STORAGE_TOO_LARGE', BROWSER_PROFILE_LIMIT_ERROR].includes(error?.code) ? { storageCode: error.code } : {}),
    ...(['open', 'rename', 'lstat', 'stat', 'mkdir', 'unlink', 'rmdir', 'scandir', 'read'].includes(error?.syscall) ? { ioOperation: error.syscall } : {}),
  };
};

// A public manifest identity fixes the extension Origin across private
// profiles. This is not a credential/signing secret; the independent random
// transport token is generated per launch and never committed or projected.
const PUBLIC_KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwKPrbp7ylW5XVUNtVR2PDaIA2kv25iXiGrP/MmoU5T0j1+cg9wUHghUL9XFTe/XlADHXIQHovydsKcNrUvI2NzWfoQhdmfADfhRrBebR7vOsF551zdKLY5Kc8G9tjmJ5SqXNsiqZthvuoTD9WrjI9sypTG9bCiYPwZJ44PfJpKk7L7/ei4pQgkrO19+5/09ofA90Yn/fA1YAG8peUWcwFHqH5hE0q/U/ktWQJCAuahMXvGv2IloMoJ0zS9lqkfI01fn3lWkA48Hl/qcx6UKzUud5r6SHAUcR9XrCTXs5n/rY9b8SLCGOHz/ltKVhah9M4U1ALm17bvZRzRO8Cl+ESwIDAQAB';
const EXTENSION_ID = [...crypto.createHash('sha256').update(Buffer.from(PUBLIC_KEY, 'base64')).digest('hex').slice(0, 32)].map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
const fault = code => Object.assign(new Error(code), { code });
// A native stop timeout happens before profile I/O. Preserve that result on
// status/wait too, even if the account happens to have an older snapshot.
export function visualProfileFailureReason(error) {
  if (error.code === BROWSER_PROFILE_LIMIT_ERROR) return 'profile_too_large';
  if (error.code === 'browser_process_lost') return error.code;
  if (error.code === 'storage_unavailable' || String(error.code).startsWith('VISUAL_STORAGE_')) return 'storage_unavailable';
  return 'operation_failed';
}
const navigationFixturePhases = new Set(['received', 'dequeued', 'policy_queue', 'navigate_tab', 'navigate_attach',
  'navigate_update', 'navigate_settle', 'observe_tab', 'document_load', 'observe_attach', 'frame_tree',
  'credential_guard', 'layout', 'compositor_capture', 'credential_recheck', 'text_read', 'frame_recheck', 'result_ready',
  'input_frame', 'input_tab', 'input_credential_guard', 'input_mouse_move', 'input_mouse_wheel', 'input_settle']);
export const visualNavigationFixturePhase = phase => navigationFixturePhases.has(phase) ? phase : undefined;

// A missing socket at the deadline does not distinguish a never-started MV3
// worker from a connection that opened and then disappeared. Keep the SAME
// launch's closed milestones in RAM; emit one bounded fixture snapshot only
// after the original handshake settles. No per-event private-file writes,
// native logging, readiness probe, second launch or changed deadline.
const startupFixturePhases = new Set(['browser_spawn', 'transport_upgrade', 'transport_rejected',
  'transport_connected', 'transport_closed', 'transport_error', 'auth_requested',
  'auth_received', 'hello', 'worker_started', 'policy_read', 'policy_write',
  'notifications_write', 'notifications_read', 'window_inventory', 'tab_inventory',
  'tab_cleanup', 'auth', 'window', 'blank_commit', 'debugger_attach',
  'initial_navigation', 'auth_snapshot', 'ready']);
export const visualStartupFixturePhase = phase => startupFixturePhases.has(phase) ? phase : undefined;
export function createVisualStartupFixtureTrace(now = () => performance.now()) {
  const started = now(), milestones = [];
  return {
    mark(phase) {
      if (!visualStartupFixturePhase(phase)) return;
      const elapsedMs = Math.max(0, Math.min(600_000, Math.round(now() - started)));
      if (!Number.isSafeInteger(elapsedMs)) return;
      milestones.push({ phase, elapsedMs });
      if (milestones.length > 32) milestones.shift();
    },
    snapshot: () => milestones.map(value => ({ ...value })),
  };
}

/** Chromium can deliver the first extension page before the MV3 receiver is
 * ready. Allow that same page to repeat only its value-free wake message when
 * it gets no acknowledgment. Never overlap messages if a native handoff is
 * pending. The host owns the original handshake deadline and tears down the
 * same page on timeout. When ready the worker reuses it as about:blank.
 */
async function wakeVisualExtensionWorker() {
  for (const delay of [0, 150, 500, 1500, 4000]) {
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    const acknowledged = await chrome.runtime.sendMessage({ kind: 'trelio_visual_bootstrap' }).catch(() => false);
    if (acknowledged === true) return;
  }
}
export const visualExtensionBootstrapPage = () => ({
  url: `chrome-extension://${EXTENSION_ID}/bootstrap.html`,
  html: '<!doctype html><meta charset="utf-8"><script src="bootstrap.js" defer></script>',
  script: `void (${wakeVisualExtensionWorker.toString()})();`,
});

/** Presentation belongs to signed provider policy. Human setup always gets a
 * normal window: a headless process cannot be made visible by focusing it.
 * Never use native SW_HIDE, minimise another app or retry a failed windowed
 * launch in hidden mode. Fixture-only overrides stay outside this policy. */
export function visualBrowserHeadless(presentation, manual) {
  if (!['windowed', 'hidden'].includes(presentation) || typeof manual !== 'boolean') throw fault('invalid_input');
  return presentation === 'hidden' && !manual;
}

/** Renderer backgrounding and native Windows occlusion are independent.
 * Disabling both keeps this owned window paintable, but did not prevent the
 * ARM capture from stalling after a sibling closed. The pinned Playwright
 * launch defaults select Chromium's CDPScreenshotNewSurface for that separate
 * failure mode: request a new surface instead of waiting for the legacy
 * ForceRedraw acknowledgement before copying it. We spawn Chromium directly,
 * so we must select that path ourselves. A real Openbox/X11 minimized window
 * also stalls at compositor_capture with the legacy path: renderer focus
 * emulation alone does not choose the new surface request. Select it for owned
 * headed Linux too, without borrowing Windows' native-occlusion setting.
 * The same selected tab, fromSurface capture, credential guards and deadline
 * apply. Neither switch focuses the window, changes system policy or gives a
 * failed navigation a second attempt. Hidden and macOS launch policy stays
 * unchanged; a platform's successful fixture is not another platform's proof.
 */
export function visualNativePresentationSwitches(platform, headless) {
  if (headless !== false) return [];
  if (platform === 'win32') return [
    '--disable-features=CalculateNativeWinOcclusion',
    // Chromium 156 boosts MV3 until RUNNING, then its execution-context
    // voter may still assign EcoQoS before this worker opens its socket
    // (Chromium #484218883). The owned process permits only our extension,
    // so this voter does not affect the person's browser or other extensions.
    // Keep one comma-separated flag because Chromium uses the last value.
    '--enable-features=CDPScreenshotNewSurface,ExtensionServiceWorkerVoter',
  ];
  if (platform === 'linux') return ['--enable-features=CDPScreenshotNewSurface'];
  return [];
}

/** Fixture logging already has its private --log-file. Keep the SAME ignored
 * stdio as an ordinary browser: a diagnostic-only stderr pipe can be inherited
 * by Chromium helpers after the browser exits and manufacture a stop timeout.
 * The original exit/close deadline and profile save/disposal checks stay strict.
 * This child is a headed GUI application, not a console helper. On Windows,
 * windowsHide passes STARTF_USESHOWWINDOW/SW_HIDE to Chromium and can leave its
 * window as an unpainted white surface even during manual login. Use the signed
 * native worker for a visible, inactive first window on Windows. It waits for
 * the browser process itself and has no browser-inherited stdio.
 */
export function spawnVisualBrowserProcess(executable, args, env, { headless = false } = {}) {
  if (process.platform === 'win32' && !headless) {
    const worker = windowsPrivateWorkerOptions();
    return spawn(worker.executable, ['--visual-browser-inactive', executable, ...args],
      { env, stdio: 'ignore', windowsHide: true });
  }
  return spawn(executable, args, { env, stdio: ['ignore', 'ignore', 'ignore'], windowsHide: false });
}

/** ChildProcess 'exit' can precede its 'close'. Keep the original stop budget
 * across both owned-child boundaries before profile I/O. This is not a census
 * of Chromium descendants: snapshot/persistence/disposal keep their independent
 * guards. Observe only our ChildProcess, never discover/terminate another PID.
 */
export async function waitVisualBrowserStopped(child, closed, deadlineAt) {
  while (((child.exitCode === null && child.signalCode === null) || !closed()) && Date.now() < deadlineAt) await sleep(Math.min(100, Math.max(1, deadlineAt - Date.now())));
  if ((child.exitCode === null && child.signalCode === null) || !closed() || Date.now() > deadlineAt) throw fault('operation_failed');
}

// Loopback belongs to the private transport, never the navigation/content
// policy. Explicit permission also covers Chrome Local Network Access checks;
// CSP restricts connections to the one random-port authenticated host server.
export function visualExtensionManifest(matches, port, observationMode = 'image', attachmentDownloads = false, audioDownloads = false, profileAuthentication = false, privateClipboard = false, captureCopyLink = false, vectorThumbnails = false, embeddedButtons = false) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw fault('invalid_input');
  // Restore cookies for the isolated profile's identity hosts even when the
  // current pass cannot visit them. Content matches and navigation rules stay
  // scoped to the current pass. The extension cannot connect to another host.
  const cookieHosts = profileAuthentication ? ['http://*/*', 'https://*/*'] : [];
  return { manifest_version: 3, name: 'Fippo Visual Browser', version: '0.1.0', key: PUBLIC_KEY,
    permissions: ['debugger', 'tabs', 'cookies', 'contentSettings', 'declarativeNetRequest', 'webRequest', ...(attachmentDownloads || captureCopyLink || embeddedButtons ? ['scripting'] : []), ...(attachmentDownloads ? ['downloads', 'webNavigation'] : []), ...(privateClipboard ? ['clipboardWrite'] : []), ...(vectorThumbnails ? ['offscreen'] : [])], host_permissions: [...new Set([...matches, ...cookieHosts, 'http://127.0.0.1/*'])],
    // A native navigation redirected by the file guard must be able to
    // land on its inert page. Expose no worker, reader or bootstrap asset.
    ...(attachmentDownloads ? { web_accessible_resources: [{ resources: ['attachment-stop.html'], matches }] } : {}),
    content_security_policy: { extension_pages: `script-src 'self'; object-src 'self'; connect-src ws://127.0.0.1:${port}` },
    background: { service_worker: 'worker.js' }, content_scripts: [{ matches, js: ['link-router.js', 'authentication.js', observationMode === 'text' ? 'text-observer.js' : 'error-text-observer.js', ...(audioDownloads ? ['audio-receiver.js'] : [])], run_at: 'document_start', world: 'ISOLATED' },
      // Keep readers and authentication top-level. The file receiver is
      // inert until addressed by the worker for a selected download.
      ...(attachmentDownloads ? [{ matches, all_frames: true, match_origin_as_fallback: true, js: ['attachment-receiver.js'],
        run_at: 'document_start', world: 'ISOLATED' }] : []),
      ...['ISOLATED', 'MAIN'].map(world => ({ matches, all_frames: true, match_origin_as_fallback: true,
        js: [world === 'MAIN' ? 'external-popups.js' : 'external-navigation.js'], run_at: 'document_start', world })),
      ...(audioDownloads ? [{ matches, js: ['audio-router.js'], run_at: 'document_start', world: 'MAIN' }] : [])],
  };
}

export function visualNativeLogEvidence(text) {
  const counts = { osCryptErrors: 0, cookieErrors: 0, sqliteErrors: 0, networkSandboxErrors: 0 };
  for (const line of String(text).slice(-65536).split('\n')) {
    const end = line.indexOf(']'); if (end < 0) continue;
    const header = line.slice(0, end);
    if (!/\bERROR[:\]]/u.test(header)) continue;
    if (/os_crypt/iu.test(header)) counts.osCryptErrors++;
    if (/cookie/iu.test(header)) counts.cookieErrors++;
    if (/sqlite/iu.test(header)) counts.sqliteErrors++;
    if (/network.*sandbox|sandbox.*network/iu.test(header)) counts.networkSandboxErrors++;
  }
  return counts;
}

export function visualNativeStartupEvidence(text) {
  const tail = String(text).slice(-65536);
  return {
    sandboxUnavailable: /No usable sandbox|Failed to move to new namespace|Running as root without --no-sandbox|sandbox.*Operation not permitted/iu.test(tail),
    displayUnavailable: /Missing X server|cannot open display|failed to initialize.*platform/iu.test(tail),
    extensionUnavailable: /Failed to load extension|Could not load.*manifest|Service worker registration failed/iu.test(tail),
  };
}

/** The browser may suggest a name for any payload. A local extension can
 * launch native code, scripts, shortcuts or browser documents on open, so
 * these suffixes never override the existing data-only delivery format.
 * Ordinary data suffixes, including provider formats, keep their exact case.
 */
function retainedDownloadExtension(extension) {
  const active = /^(?:action|app|application|appref-ms|appx|bat|bash|cmd|com|command|cpl|desktop|dll|dmg|exe|hta|htm|html|inf|inetloc|ins|iso|jar|js|jse|lnk|mht|mhtml|msi|msix|msp|pif|pkg|php|pl|ps1|psm1|py|pyw|rb|reg|scf|scr|scpt|sct|sh|svg|svgz|terminal|url|vb|vbe|vbs|webarchive|webloc|website|workflow|ws|wsc|wsf|wsh|xht|xhtml|xml|xsl)$/iu;
  return typeof extension === 'string' && visualDownloadSuffix(`original.${extension}`) === extension
    && !active.test(extension) ? extension : undefined;
}

function fittedPngDimensions(bytes, maxEdge) {
  if (bytes.length < 33 || bytes.toString('ascii', 12, 16) !== 'IHDR') throw fault('attachment_unsupported');
  const sourceWidth = bytes.readUInt32BE(16), sourceHeight = bytes.readUInt32BE(20);
  if (!sourceWidth || !sourceHeight) throw fault('attachment_unsupported');
  if (Math.max(sourceWidth, sourceHeight) > 4096 || sourceWidth * sourceHeight > 12_000_000) throw fault('attachment_too_large');
  const scale = Math.min(1, maxEdge / Math.max(sourceWidth, sourceHeight));
  return [Math.max(1, Math.round(sourceWidth * scale)), Math.max(1, Math.round(sourceHeight * scale))];
}

async function deriveVisualPng(bytes, originalBase64, maxEdge, renderPng, vector) {
  const expected = vector ? null : fittedPngDimensions(bytes, maxEdge);
  // The decoder sees only bytes from the original authenticated download.
  // Its output must prove the requested geometry before collecting quota or
  // giving the caller a path. No frame or browser state becomes part of it.
  const rendered = await renderPng(originalBase64, maxEdge);
  if (rendered?.state === 'error') throw fault(rendered.reason === 'attachment_too_large'
    ? 'attachment_too_large' : 'attachment_unsupported');
  if (rendered?.state !== 'ready' || Object.keys(rendered).sort().join() !== 'file,height,state,width' || !rendered.file
    || Object.keys(rendered.file).sort().join() !== 'dataBase64,mimeType'
    || rendered.file.mimeType !== 'image/png' || typeof rendered.file.dataBase64 !== 'string'
    || rendered.file.dataBase64.length > Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4) throw fault('attachment_unsupported');
  const { width, height } = rendered;
  if (expected ? width !== expected[0] || height !== expected[1] : Math.max(width, height) !== maxEdge) {
    throw fault('attachment_unsupported');
  }
  const png = Buffer.from(rendered.file.dataBase64, 'base64');
  try {
    if (png.length > MAX_ATTACHMENT_BYTES || png.toString('base64') !== rendered.file.dataBase64) throw fault('attachment_unsupported');
    const result = normalizeVisualThumbnailPng(png, width, height);
    if (result !== png) png.fill(0);
    return { bytes: result, evidence: { width, height, sourceSha256: crypto.createHash('sha256').update(bytes).digest('hex') } };
  } catch {
    png.fill(0);
    throw fault('attachment_unsupported');
  }
}

const attachmentTtl = 24 * 60 * 60 * 1000;

// The profile's single command queue serializes the sweep and the incoming
// file. Scan once before handing a standalone transfer its remaining budget.
// A full file count differs from zero bytes remaining (empty exports exist).
async function attachmentSpace(directory, cacheBytes) {
  const typedRoot = path.join(directory, 'attachments');
  const opaqueRoot = path.join(directory, 'opaque-attachments');
  const namedRoot = path.join(directory, 'attachments-by-extension');
  let count = 0, total = 0;
  const now = Date.now();
  // Legacy hosts only recognize the old fixed suffixes. Keep newly named
  // leaves separate for rollback, whilst applying one TTL and quota.
  for (const cache of [typedRoot, opaqueRoot, namedRoot]) {
    try { await assertPrivatePathKind(cache, 'directory'); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    const entries = await fs.readdir(cache);
    if (entries.length > 128) throw fault('attachment_limit_reached');
    for (const entry of entries) {
      const knownName = cache === opaqueRoot ? /^[0-9a-f-]{36}\.bin$/u
        : /^[0-9a-f-]{36}\.(?:pdf|png|jpg|gif|webp|tiff|bmp|doc|xls|ppt|docx|xlsx|pptx|odt|ods|odp|zip|txt|csv|rtf|wav|mp3|ogg|opus|m4a|aac|flac)$/u;
      const named = /^[0-9a-f-]{36}\.(.+)$/u.exec(entry);
      if (cache === namedRoot ? !retainedDownloadExtension(named?.[1]) : !knownName.test(entry)) throw fault('storage_unavailable');
      const target = path.join(cache, entry); await assertPrivatePathKind(target, 'file');
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.nlink !== 1) throw fault('storage_unavailable');
      if (stat.mtimeMs + attachmentTtl <= now) await fs.unlink(target);
      else { count++; total += stat.size; }
    }
  }
  return count >= 32 ? -1 : Math.max(0, cacheBytes - total);
}

/** Only the standalone browser can retain an explicitly selected large
 * original as inert data. Never trust a site MIME as proof of its format.
 * An ACK follows each disk write, so neither the socket nor the browser
 * needs to keep a second copy of a whole recording. A partial file has no
 * receipt. Its random name also remains recognizable by normal TTL cleanup
 * if the host is killed before the command's finally block can run.
 */
export function createVisualAttachmentStream(directory, sessionId, available, check) {
  const hash = crypto.createHash('sha256');
  let handle, filePath, sizeBytes = 0, writing, delivered = false;
  async function append(bytes, extension) {
    check();
    if (!bytes.length || bytes.length > 512 * 1024 || sizeBytes + bytes.length > available)
      throw fault('attachment_too_large');
    if (!handle) {
      const root = path.join(directory, 'attachments-by-extension');
      await prepareVisualPrivateDirectory(root);
      const target = path.join(root, crypto.randomUUID() + '.' + (retainedDownloadExtension(extension) ?? 'bin'));
      handle = await fs.open(target, 'wx', 0o600);
      filePath = target;
    }
    await handle.writeFile(bytes);
    hash.update(bytes);
    sizeBytes += bytes.length;
    check();
    return sizeBytes;
  }
  return {
    available,
    async write(bytes, offset, extension) {
      if (writing || offset !== sizeBytes) throw fault('attachment_unsupported');
      writing = append(bytes, extension);
      try { return await writing; } finally { writing = undefined; }
    },
    async finish(expected) {
      if (writing || !handle || sizeBytes !== expected || sizeBytes <= MAX_ATTACHMENT_BYTES)
        throw fault('attachment_unsupported');
      await handle.sync();
      await handle.close();
      handle = undefined;
      await assertPrivatePathKind(filePath, 'file');
      check();
      const receipt = validateVisualResult({ kind: BROWSER_FILE_KIND, state: 'ready', reason: 'none',
        filePath, sessionId, sizeBytes, sha256: hash.digest('hex'), mimeType: 'application/octet-stream',
        expiresAt: Date.now() + attachmentTtl });
      delivered = true;
      return receipt;
    },
    async dispose() {
      // Cancellation can race the very first open, including on Windows
      // where an open handle would otherwise prevent reliable deletion.
      await writing?.catch(() => {});
      try { await handle?.close(); }
      finally { if (!delivered && filePath) await fs.unlink(filePath); }
    },
  };
}

/** Private bounded delivery, independent of auth snapshots and browser close.
 * No server filename/path, raw HTTP header or URL becomes a local path. Fresh
 * files last 24h. Skills retain the 32-file/200 MiB budget. The standalone
 * controller supplies the profile's remaining bytes. Cleanup never follows
 * links, deletes unknown entries, or evicts a fresh file another tool may read.
 */
export async function saveVisualAttachment(directory, file, sessionId, { available, audioOnly = false, allowOpaque = false, inlineMimeType, temporaryMimeType, pngThumbnail, svgThumbnail, resizePng } = {}) {
  const opaque = allowOpaque && !audioOnly && file?.explicitFile === true;
  const expectedFields = opaque ? 'dataBase64,explicitFile,mimeType' : 'dataBase64,mimeType';
  if (!file || Object.keys(file).filter(key => key !== 'sourceExtension' && key !== 'browserExtension').sort().join() !== expectedFields || typeof file.dataBase64 !== 'string' || file.dataBase64.length > Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 || file.dataBase64.length % 4) throw fault('attachment_unsupported');
  const bytes = Buffer.from(file.dataBase64, 'base64');
  let retainedBytes = bytes, derivative;
  try {
    // Canonical round-trip rejects whitespace/invalid alphabet/padding without
    // a quantified regex whose backtracking stack can grow with a 20 MiB file.
    if (bytes.toString('base64') !== file.dataBase64) throw fault('attachment_unsupported');
    if (bytes.length > MAX_ATTACHMENT_BYTES) throw fault('attachment_too_large');
    let format;
    if (svgThumbnail !== undefined) {
      // Only a native attachment may enter the SVG decoder. A declared SVG
      // still has to prove its format in the isolated image document. Neither
      // successful rasterization nor a codec refusal stores the source SVG.
      if (!opaque || !['image/svg+xml', 'application/octet-stream'].includes(file.mimeType) || !bytes.length) {
        throw fault('attachment_unsupported');
      }
      if (bytes.length > 4 * 1024 * 1024) throw fault('attachment_too_large');
      format = { extension: 'png', mimeType: 'image/png' };
    } else {
      try { format = audioOnly ? visualAudioFormat(bytes, file.mimeType) : visualAttachmentFormat(bytes, file.mimeType); }
      catch (error) {
        if (!opaque || !['attachment_unsupported', 'attachment_too_large'].includes(error.code)) throw error;
        // An explicitly downloaded original of unknown type is inert data.
        // Keep the server MIME and filename out of the receipt and filesystem.
        format = { extension: 'bin', mimeType: 'application/octet-stream' };
      }
    }
    if (inlineMimeType !== undefined) {
      // Reuse native MIME, container, UTF-8 and byte checks above. No owner
      // directory, quota sweep or file is touched for a range observation.
      if (audioOnly || inlineMimeType !== 'text/csv' || format.mimeType !== inlineMimeType)
        throw fault('attachment_unsupported');
      if (bytes.length > MAX_VISUAL_INLINE_TEXT_BYTES) throw fault('attachment_too_large');
      return validateVisualCommandResult({ kind: INLINE_TEXT_KIND, state: 'ready', reason: 'none', sessionId,
        mimeType: inlineMimeType, text: bytes.toString('utf8') }, 'download-attachment', { inlineMimeType });
    }
    // Internal parsing requests the actual decoded MIME. Never use a
    // suggested filename to select the parser or to admit a different file.
    if (temporaryMimeType && format.mimeType !== temporaryMimeType) throw fault('attachment_unsupported');
    const thumbnail = pngThumbnail ?? svgThumbnail;
    if (thumbnail !== undefined) {
      if (format.mimeType !== 'image/png' || typeof resizePng !== 'function') throw fault('attachment_unsupported');
      const { bytes: rendered, evidence } = await deriveVisualPng(bytes, file.dataBase64, thumbnail, resizePng, svgThumbnail !== undefined);
      retainedBytes = rendered;
      derivative = evidence;
    }
    const typedRoot = path.join(directory, 'attachments');
    const opaqueRoot = path.join(directory, 'opaque-attachments');
    const namedRoot = path.join(directory, 'attachments-by-extension');
    const browserExtension = retainedDownloadExtension(file.browserExtension);
    const selectedExtension = retainedDownloadExtension(file.sourceExtension)
      ?? (browserExtension?.toLowerCase() === 'zip' && format.extension !== 'zip' ? undefined : browserExtension);
    const extension = (!temporaryMimeType && !audioOnly && !derivative && selectedExtension) || format.extension;
    // Older runtimes already understand these suffixes in namedRoot, but
    // reject new extensions when sweeping the legacy typed cache.
    const root = extension !== format.extension || ['md', 'tsv', 'epub'].includes(format.extension)
      ? namedRoot : format.extension === 'bin' ? opaqueRoot : typedRoot;
    await prepareVisualPrivateDirectory(root);
    const budget = available ?? await attachmentSpace(directory, 200 * 1024 * 1024);
    if (budget < retainedBytes.length) throw fault('attachment_limit_reached');
    const now = Date.now();
    const filePath = path.join(root, `${crypto.randomUUID()}.${extension}`);
    const receipt = validateVisualResult({ kind: derivative ? BROWSER_PNG_DERIVATIVE_KIND : BROWSER_FILE_KIND,
      state: 'ready', reason: 'none', sessionId, filePath, sizeBytes: retainedBytes.length,
      sha256: crypto.createHash('sha256').update(retainedBytes).digest('hex'), mimeType: format.mimeType,
      expiresAt: now + attachmentTtl, ...derivative });
    let created = false;
    try {
      const handle = await fs.open(filePath, 'wx', 0o600); created = true;
      try { await handle.writeFile(retainedBytes); await handle.sync(); } finally { await handle.close(); }
      await assertPrivatePathKind(filePath, 'file');
      return receipt;
    } catch (error) { if (created) await fs.unlink(filePath).catch(() => {}); throw error; }
  } finally { retainedBytes.fill(0); if (retainedBytes !== bytes) bytes.fill(0); }
}

/** Import a completed Chromium file from this launch only. The worker sends a
 * numeric Chrome ID, never a site filename or a path into the user's files.
 * The same attachment validator checks the recovered bytes and makes a receipt.
 */
async function readNativeVisualAttachment(launchDirectory, file, allowed, allowOpaque, stream) {
  if (!allowed || Object.keys(file).filter(key => key !== 'sourceExtension' && key !== 'browserExtension').sort().join() !== 'mimeType,nativeDownloadId,sizeBytes'
    || !Number.isSafeInteger(file.nativeDownloadId) || file.nativeDownloadId < 0
    || !Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 0 || file.sizeBytes > (stream?.available ?? MAX_ATTACHMENT_BYTES)
    || typeof file.mimeType !== 'string') throw fault('attachment_unsupported');
  const nativeDirectory = path.join(launchDirectory, 'native-downloads');
  const target = path.join(nativeDirectory, `native-${file.nativeDownloadId}`);
  // The launch creates the parent as private before starting Chrome. Chrome
  // owns the staging file's mode. Its bytes never leave that directory until
  // the existing receipt writer creates a new owner-only file.
  if (!(await fs.lstat(target)).isFile()) throw fault('attachment_unsupported');
  const handle = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  const large = file.sizeBytes > MAX_ATTACHMENT_BYTES;
  const bytes = Buffer.alloc(large ? 512 * 1024 : file.sizeBytes + 1);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size !== file.sizeBytes) throw fault('attachment_unsupported');
    if (large) {
      // Chromium already performed this GET or Blob export. Import it in
      // bounded blocks from the same opened file, without a second request.
      let offset = 0;
      for (;;) {
        const { bytesRead } = await handle.read(bytes, 0, bytes.length, offset);
        if (!bytesRead) break;
        if (offset + bytesRead > stat.size) throw fault('attachment_unsupported');
        offset = await stream.write(bytes.subarray(0, bytesRead), offset, file.sourceExtension ?? file.browserExtension);
      }
      if (offset !== stat.size) throw fault('attachment_unsupported');
      return { streamedBytes: offset };
    }
    // Read through the open descriptor, with room for one extra byte to catch
    // growth without reading an unbounded file or following a changed path.
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await handle.read(bytes, size, bytes.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size !== file.sizeBytes) throw fault('attachment_unsupported');
    return { dataBase64: bytes.subarray(0, size).toString('base64'), mimeType: file.mimeType,
      ...(allowOpaque ? { explicitFile: true } : {}),
      ...(file.sourceExtension ? { sourceExtension: file.sourceExtension } : {}),
      ...(file.browserExtension ? { browserExtension: file.browserExtension } : {}) };
  } finally {
    bytes.fill(0);
    await handle.close();
    await fs.unlink(target);
  }
}

// Outgoing copies share the existing attachment lifecycle and private storage
// helpers. These bounds apply to local staging, never provider file formats.
export const MAX_VISUAL_UPLOAD_BYTES = 1024 ** 3;
export const MAX_VISUAL_UPLOAD_SESSION_BYTES = 2 * 1024 ** 3;

async function uploadSourceMetadata(file) {
  const absolute = path.resolve(file), root = path.parse(absolute).root;
  let current = root;
  for (const part of path.relative(root, absolute).split(path.sep)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink() || (current !== absolute && !stat.isDirectory())) throw fault('upload_file_invalid');
  }
  const stat = await fs.lstat(absolute);
  if (!stat.isFile() || stat.nlink !== 1) throw fault('upload_file_invalid');
  if (stat.size > MAX_VISUAL_UPLOAD_BYTES) throw fault('upload_too_large');
  return stat;
}

const sameUploadFile = (a, b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size
  && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && b.isFile() && b.nlink === 1;

/** Freeze only explicitly selected regular files before ANY browser input.
 * Sources keep their names/bytes/permissions. A same-user replacement, symlink,
 * hard link, device, directory or mutation during copying cannot redirect the
 * browser to another file. Copies live outside the auth profile, in this owned
 * browser's private directory, and last until its ordinary cleanup. Keeping
 * them after dispatch matters: browsers can read selected files lazily, even
 * after an input response was lost. Nothing here retries a browser operation.
 */
export async function freezeVisualUploads({ directory, files, deadlineAt, signal, remainingBytes = MAX_VISUAL_UPLOAD_SESSION_BYTES }) {
  if (!validVisualUploadFiles(files)) throw fault('invalid_input');
  // Копирование предшествует выбору файла и обновлению кадра. После него
  // транспорт отдельно ждёт команду расширения в пределах исходной аренды.
  const copyDeadlineAt = Math.min(deadlineAt, Date.now() + 30_000);
  const active = () => {
    if (signal?.aborted || Date.now() >= deadlineAt) throw fault('lease_expired');
    if (Date.now() >= copyDeadlineAt) throw fault('upload_timed_out');
  };
  active();
  const metadata = [];
  let totalBytes = 0;
  for (const file of files) {
    active();
    const stat = await uploadSourceMetadata(file);
    totalBytes += stat.size;
    if (totalBytes > remainingBytes) throw fault('upload_limit_reached');
    metadata.push(stat);
  }
  const staging = await fs.mkdtemp(path.join(directory, 'upload-'));
  await prepareVisualPrivateDirectory(staging);
  const buffer = Buffer.alloc(64 * 1024), results = [];
  try {
    for (const [index, source] of files.entries()) {
      active();
      // Each source gets its own directory, preserving even duplicate basename
      // selections without letting that basename escape its private container.
      const targetDirectory = path.join(staging, String(index));
      await prepareVisualPrivateDirectory(targetDirectory);
      const target = path.join(targetDirectory, path.basename(source));
      let input, output;
      try {
        input = await fs.open(source, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
        const opened = await input.stat();
        if (!sameUploadFile(metadata[index], opened) || !sameUploadFile(opened, await uploadSourceMetadata(source))) throw fault('upload_file_changed');
        output = await fs.open(target, 'wx', 0o600);
        const hash = crypto.createHash('sha256');
        let copied = 0;
        for (;;) {
          active();
          const { bytesRead } = await input.read(buffer, 0, buffer.length, null);
          if (!bytesRead) break;
          copied += bytesRead;
          if (copied > opened.size) throw fault('upload_file_changed');
          hash.update(buffer.subarray(0, bytesRead));
          let written = 0;
          while (written < bytesRead) {
            active();
            const result = await output.write(buffer, written, bytesRead - written, null);
            if (!result.bytesWritten) throw fault('storage_unavailable');
            written += result.bytesWritten;
          }
        }
        if (copied !== opened.size || !sameUploadFile(opened, await input.stat())
          || !sameUploadFile(opened, await uploadSourceMetadata(source))) throw fault('upload_file_changed');
        await output.sync();
        await assertPrivatePathKind(target, 'file');
        results.push({ filePath: target, sizeBytes: copied, sha256: hash.digest('hex') });
      } finally { await output?.close(); await input?.close(); }
    }
    active();
    return { directory: staging, files: results, sizeBytes: totalBytes };
  } catch (error) {
    // This function has not sent browser input. Only its newly-created staging
    // container can be discarded; never modify a source or an older upload.
    await fs.rm(staging, { recursive: true, force: true });
    throw error;
  } finally { buffer.fill(0); }
}

/** Ordinary Chromium startup, with a closed pixels/input extension adapter.
 * There is no listening DevTools endpoint, arbitrary CDP/evaluate command,
 * arbitrary page projection, user-profile import or per-action app activation. */
export class ExtensionVisualBrowser {
  #child; #childClosed = false; #server; #wss; #socket; #directory; #profile; #pending = new Map();
  #state = 'not_configured'; #manual = false; #saved = false; #closed = false; #closePromise;
  #manualWindowPresentation;
  #tail = Promise.resolve(); #deadline; #heartbeat; #terminal; #starting;
  #launchAbort = new AbortController(); #extensionReady = false;
  #initialCookies; #nativeCookiesChanged = false;
  #cookies; #sessionCookies = []; #authHandshake = false; #authSnapshotSource;
  #replaceSessionCookies = false;
  #windowsClosed = false;
  #credentialSetup; #setupReason;
  #authenticationTask; #mailAttempt;
  #browserSecrets = false; #secretReservation; #protectedInputDispatched = false; #fixtureTlsSpki;
  #manualCompletionTimer; #manualCompletionPending = false; #manualCompletionEvidence; #manualSearchParameter;
  #publicSearchFailureSeen = false;
  #uploadBytes = 0; #uploadFiles = 0;
  #releaseAccountSession; #entryUrl; #queuedOpen;
  get queuedOpen() { return this.#queuedOpen; }
  get #accountTicket() { return { id: this.sessionId, deadlineAt: this.lease.deadlineAt }; }
  #nativeStartup = visualNativeStartupEvidence('');
  #startupStage; #startupDiagnostic; #headless = false;
  constructor({ dependencies, store, windowsLaunchRoot, policy, origins, domains = [], externalNavigation = false, profileAuthentication = false, singleAccountSession = false, lease, workerOwnsDeadline = false, observationMode = 'image', standaloneBrowser = false, standaloneMode, presentation = 'windowed', semanticControls = false, fieldCheckPolicy = null, linkedItemPolicy = null, referenceRoutes = [], attachmentDownloads = false, attachmentRedirectDomains = [], attachmentFilePolicy = null, audioDownloads = false, fileUploads = false, fileUploadPickerPaths = [], tablePaste = false, captureCopyLink = false, authentication = null, manualCompletion = null, mailIdentity = null, testHeadless = false, testWindowController, testDiagnostics, testNativeLogging = false, testTlsSpki }) {
    visualBrowserHeadless(presentation, false);
    if (typeof semanticControls !== 'boolean' || semanticControls && observationMode !== 'text' || typeof externalNavigation !== 'boolean' || typeof profileAuthentication !== 'boolean' || !['image', 'text'].includes(observationMode) || typeof attachmentDownloads !== 'boolean' || typeof audioDownloads !== 'boolean' || typeof fileUploads !== 'boolean') throw fault('invalid_input');
    try {
      fieldCheckPolicy = normalizeBusinessFieldPolicy(fieldCheckPolicy, origins);
      linkedItemPolicy = normalizeLinkedItemPolicy(linkedItemPolicy, origins);
    } catch { throw fault('invalid_input'); }
    if (linkedItemPolicy && (observationMode !== 'text' || standaloneBrowser || !externalNavigation)) throw fault('invalid_input');
    if (fieldCheckPolicy && (!semanticControls || observationMode !== 'text')) throw fault('invalid_input');
    if ((testHeadless || testWindowController || testDiagnostics) && !policy.fixtureOnly) throw fault('invalid_input');
    // Native HTTPS fixtures pin a disposable loopback leaf key. The
    // production worker cannot supply this option or relax browser TLS.
    if (testTlsSpki !== undefined) {
      if (!policy.fixtureOnly || origins.length !== 1 || domains.length
        || !origins[0].startsWith('https://127.0.0.1:')
        || typeof testTlsSpki !== 'string' || !/^[A-Za-z0-9+/]{43}=$/u.test(testTlsSpki)) throw fault('invalid_input');
      this.#fixtureTlsSpki = testTlsSpki;
    }
    if (lease.deadlineAt <= Date.now()) throw fault('lease_expired');
    referenceRoutes = normalizeVisualReferenceRoutes(referenceRoutes, origins, observationMode);
    if (typeof captureCopyLink !== 'boolean' || captureCopyLink && (standaloneBrowser || presentation !== 'hidden'
      || !semanticControls || !referenceRoutes.length)) throw fault('invalid_input');
    attachmentRedirectDomains = normalizeVisualAttachmentRedirectDomains(attachmentRedirectDomains, attachmentDownloads);
    fileUploadPickerPaths = normalizeVisualPickerPaths(fileUploadPickerPaths, fileUploads, referenceRoutes);
    attachmentFilePolicy = normalizeVisualAttachmentFilePolicy(attachmentFilePolicy, attachmentDownloads, origins, policy);
    Object.assign(this, { dependencies, store, windowsLaunchRoot, policy, origins, domains, externalNavigation, profileAuthentication, singleAccountSession, lease, presentation, semanticControls, fieldCheckPolicy, linkedItemPolicy, referenceRoutes, testHeadless, testWindowController, testDiagnostics, observationMode, standaloneBrowser, attachmentDownloads, attachmentRedirectDomains, attachmentFilePolicy, audioDownloads, fileUploads, fileUploadPickerPaths, tablePaste, captureCopyLink, mailIdentity });
    // Only the standalone host can opt into structural reads. Neither a
    // provider's text mode nor a previous-generation owner implies DOM access.
    this.domAccess = standaloneBrowser && standaloneMode === 'normal' && observationMode === 'text';
    this.authentication = normalizeVisualAuthentication(authentication, { origins, fixtureOnly: policy.fixtureOnly });
    this.manualCompletion = normalizeVisualManualCompletion(manualCompletion, { origins, fixtureOnly: policy.fixtureOnly });
    // Merely observing fixture stages must not enable Chromium file logging.
    // The diagnostic native.log may remain locked after browser exit on Windows
    // and fail disposal on a file an ordinary production launch never creates.
    // Explicit diagnostic repros may still opt in; the native gate
    // keeps production's flags, strict cleanup and original stop deadline.
    this.testNativeLogging = Boolean(testDiagnostics) && testNativeLogging;
    this.sessionId = crypto.randomUUID();
    // The detached worker arms its deadline before starting dependencies and
    // releases its owner only after close() settles. It must own the entire
    // expiry transition. Embedded engines without that supervisor own theirs.
    if (!workerOwnsDeadline) {
      this.#deadline = setTimeout(() => { void this.close().catch(() => this.abort()); }, lease.deadlineAt - Date.now());
      this.#deadline.unref();
    }
  }
  #status(reason = 'none') {
    if (this.#queuedOpen && !this.#closed && !this.#terminal)
      return visualStatus('preparing', 'session_queued', { sessionId: this.sessionId, queuePosition: this.#queuedOpen.position });
    if (this.#mailAttempt && !this.#terminal && !this.#closed) return validateVisualResult(this.#mailAttempt.publicStatus());
    // A denied command reports the active gate without consuming the reason
    // kept for status/wait. Terminal failures still override both receipts.
    const statusReason = this.#terminal || (reason === 'manual_control_active' ? reason : this.#setupReason || reason);
    return visualStatus(this.#state, statusReason, { sessionId: this.sessionId, hasStoredSession: this.#saved,
      ...(this.#state === 'manual_input_required' && statusReason === 'none' && this.#manualWindowPresentation
        ? { manualWindowPresentation: this.#manualWindowPresentation } : {}),
      ...(this.#state === 'error' && this.#startupDiagnostic ? { diagnostic: this.#startupDiagnostic } : {}) });
  }
  enableBrowserSecrets() {
    if (this.#child || this.presentation !== 'hidden' || !this.externalNavigation || this.authentication)
      throw fault('invalid_input');
    this.#browserSecrets = true;
  }
  async #releaseSecretReservation(reservation, allowFollowingClick) {
    // Only release local binding state. An expired or broken runner never
    // enables a follow-up input, and the extension retains any value mask.
    if (this.#secretReservation !== reservation) return;
    this.#secretReservation = undefined;
    await this.#send('secret-browser-release', { handle: reservation.handle, allowFollowingClick }).catch(() => {});
  }
  /** Only the owner-checked private worker endpoint uses this lane. Fence a
   * prepared handle before input and serialize it with ordinary browser work.
   */
  async secretBrowserCall(message) {
    const { SecretBrowserFillError, prepareSecretBrowserControllerForExistingTab } =
      await import('./trelio-secret-browser.mjs');
    const { browserFillBinding } = await import('./trelio-secret-browser-native.mjs');
    const task = this.#tail.then(async () => {
      const keys = message && typeof message === 'object' ? Object.keys(message).sort().join(',') : '';
      const reservation = this.#secretReservation;
      if (message?.operation === 'release' && keys === 'handle,operation' && reservation && message.handle === reservation.handle) {
        await this.#releaseSecretReservation(reservation,
          reservation.fieldOnlySucceeded === true && Date.now() < reservation.expiry);
        return { state: 'released' };
      }
      if (!this.#browserSecrets || this.#manual || this.#closed || !this.#extensionReady
        || this.#terminal || this.lease.deadlineAt <= Date.now() || !message || typeof message !== 'object')
        return { state: 'refused', reasonCode: 'browser_unavailable' };
      if (message.operation === 'observe' && keys === 'expectedOrigin,frameId,operation,sessionId') {
        // This is the existing host-private control channel, never a visual
        // command. A stale/foreign window must not expose even an origin/hash.
        if (reservation || message.sessionId !== this.sessionId
          || !/^[0-9a-f-]{36}$/u.test(message.frameId ?? '')
          || message.expectedOrigin !== null && (typeof message.expectedOrigin !== 'string' || message.expectedOrigin.length > 512))
          return { state: 'refused', reasonCode: 'browser_unavailable' };
        const result = await this.#send('secret-browser-observe', {
          frameId: message.frameId, expectedOrigin: message.expectedOrigin,
        });
        if (message.expectedOrigin === null && result?.state === 'located'
          && Object.keys(result).sort().join(',') === 'state,targetOrigin' && typeof result.targetOrigin === 'string') return result;
        if (result?.state === 'observed' && Object.keys(result).sort().join(',') === 'state,targetOrigin,targetUrlSha256'
          && result.targetOrigin === message.expectedOrigin && /^[a-f0-9]{64}$/u.test(result.targetUrlSha256 ?? ''))
          return { ...result, observedFrameSha256: secretBrowserObservationSha256(this.sessionId, message.frameId, result) };
        return { state: 'refused', reasonCode: result?.reason === 'stale_frame' ? 'target_url_changed'
          : ['target_origin_changed', 'field_not_found'].includes(result?.reasonCode) ? result.reasonCode : 'browser_unavailable' };
      }
      const observedPlan = keys === 'context,observation,operation';
      if (message.operation === 'prepare' && (keys === 'context,operation,targetUrl' || observedPlan)) {
        if (this.standaloneBrowser && !observedPlan) return { state: 'refused', reasonCode: 'target_url_changed' };
        if (reservation?.expiry <= Date.now()) await this.#releaseSecretReservation(reservation, false);
        if (this.#secretReservation) return { state: 'refused', reasonCode: 'browser_unavailable' };
        const observation = message.observation;
        if (observedPlan && (!observation || Object.keys(observation).sort().join(',') !== 'frameId,sessionId'
          || observation.sessionId !== this.sessionId || !/^[0-9a-f-]{36}$/u.test(observation.frameId ?? '')))
          return { state: 'refused', reasonCode: 'browser_unavailable' };
        const binding = browserFillBinding(message.context);
        // Managed fields currently bind the original top document. Frames and
        // preflight activation need a separate document-owned transition proof.
        if (binding.browserSteps.length !== 1 || binding.browserSteps[0].frames?.length
          || binding.browserSteps[0].activationSelector)
          return { state: 'refused', reasonCode: 'field_selector_invalid' };
        const { observedFrameSha256 } = binding.browserSteps[0];
        // An observed grant cannot be moved to a fresher observation with
        // the same URL, nor downgraded to the legacy URL-only binding.
        if (observedPlan ? observedFrameSha256 !== secretBrowserObservationSha256(this.sessionId, observation.frameId, binding)
          : observedFrameSha256 !== undefined)
          return { state: 'refused', reasonCode: 'target_url_changed' };
        const { normalizeSecretBrowserTarget } = await import('./trelio-secret-browser.mjs');
        // An observed plan supplies no URL. The native grant still binds the
        // exact origin/hash and the worker rechecks this specific frame.
        const target = observedPlan ? { frameId: observation.frameId, targetOrigin: binding.targetOrigin,
          targetUrlSha256: binding.targetUrlSha256 }
          : { targetUrl: normalizeSecretBrowserTarget(message.targetUrl, binding.targetOrigin, binding.targetUrlSha256) };
        const handle = crypto.randomUUID();
        const expiry = Math.min(Date.now() + 38_000, this.lease.deadlineAt);
        const bound = await this.#send('secret-browser-bind', { handle, ...target, expiry });
        if (bound?.state !== 'bound') return { state: 'refused', reasonCode: bound?.reasonCode === 'target_origin_changed'
          ? 'target_origin_changed' : 'target_url_changed' };
        let steps = binding.browserSteps;
        if (bound.protectedPassword === true || bound.protectedCode) {
          const step = binding.browserSteps[0];
          // Both continuations need their own observed field-only grant.
          // For a code field the site supplies its accessible name or exact
          // selector. Check the actual target in the isolated writer too.
          if (!observedPlan || step.submitSelector || step.fields.length !== 1
            || bound.protectedPassword && (step.fields[0].fieldKey !== PROTECTED_PASSWORD_FIELD.fieldKey
              || step.fields[0].selector !== PROTECTED_PASSWORD_FIELD.selector)) {
            await this.#send('secret-browser-release', { handle, allowFollowingClick: false });
            return { state: 'refused', reasonCode: 'field_selector_invalid' };
          }
          // Only the private worker can add this constraint. The grant's
          // original key, locator and digest are never rewritten.
          if (bound.protectedCode) steps = [{ ...step, fields: [{ ...step.fields[0], observedCode: bound.protectedCode }] }];
        }
        const current = { handle, expiry, used: false, fieldOnly: !binding.browserSteps[0].submitSelector };
        this.#secretReservation = current;
        try {
          const client = { request: async (method, params) => {
            if (this.#closed || this.#terminal || Date.now() >= expiry)
              throw new SecretBrowserFillError('Managed browser binding ended.', 'browser_unavailable');
            if (method === 'Runtime.evaluate' && params?.expression?.startsWith('globalThis.__trelioSecretBrowserApply('))
              this.#protectedInputDispatched = true;
            const reply = await this.#send('secret-browser-native', { handle, method, params });
            if (reply?.state !== 'accepted') throw new SecretBrowserFillError('Managed document changed.', 'target_url_changed');
            return reply.result;
          } };
          current.controller = await prepareSecretBrowserControllerForExistingTab({
            client, targetId: 'managed-tab', sessionId: 'managed-tab', steps,
            fillTimeoutMs: Math.max(1, expiry - Date.now()),
            // Only the private worker can attest to the value-free password
            // observation above. An ordinary grant retains exact CSS uniqueness.
            observedPassword: bound.protectedPassword === true,
          });
          return { state: 'ready', handle };
        } catch (error) {
          await this.#releaseSecretReservation(current, false);
          return { state: 'refused', reasonCode: error instanceof SecretBrowserFillError ? error.reasonCode : 'adapter_error' };
        }
      }
      if (!reservation || message.handle !== reservation.handle) return { state: 'refused', reasonCode: 'browser_unavailable' };
      if (message.operation !== 'fill' || keys !== 'handle,operation,secretValues'
        || reservation.used || Date.now() >= reservation.expiry)
        return { outcome: 'failed', reasonCode: 'timeout' };
      reservation.used = true;
      try {
        const result = await reservation.controller.fill({ secretValues: message.secretValues });
        reservation.fieldOnlySucceeded = reservation.fieldOnly && result.outcome === 'succeeded';
        return result.outcome === 'succeeded' ? { outcome: 'succeeded' } : { outcome: 'failed', reasonCode: result.reasonCode };
      } catch (error) {
        return { outcome: 'failed', reasonCode: error instanceof SecretBrowserFillError ? error.reasonCode : 'adapter_error' };
      } finally {
        if (message.secretValues && typeof message.secretValues === 'object')
          for (const field of Object.keys(message.secretValues)) message.secretValues[field] = '';
      }
    });
    this.#tail = task.catch(() => {});
    return task;
  }
  /** Called only by the separately authenticated host-private mail endpoint.
   * It cannot start an attempt, select a mailbox or submit arbitrary inputs.
   * The same actor/handle/fence is checked for every private transition.
   */
  async mailCall(message) {
    if (!message || Object.keys(message).some(key => !['operation', 'handle', 'actor', 'payload'].includes(key))
      || !this.#mailAttempt || this.#closed || Date.now() >= this.lease.deadlineAt) throw fault('authentication_mail_unavailable');
    const { operation, actor, handle, payload } = message;
    let value;
    if (operation === 'prepare' && payload === undefined) value = this.#mailAttempt.prepare(actor, handle);
    else if (operation === 'begin') value = await this.#mailAttempt.begin(actor, handle, payload);
    else if (operation === 'status' && payload === undefined) value = this.#mailAttempt.status(actor, handle);
    else if (operation === 'deliver' && payload && Object.keys(payload).sort().join() === 'code,reference') value = await this.#mailAttempt.deliver(actor, handle, payload);
    else if (operation === 'claim-ack') value = await this.#mailAttempt.claimAcknowledgement(actor, handle, payload);
    else if (operation === 'record-ack' && payload && Object.keys(payload).sort().join() === 'seenVerified,writeAttempted') value = await this.#mailAttempt.recordAcknowledgement(actor, handle, payload);
    else throw fault('authentication_mail_invalid');
    return { ok: true, ...value };
  }
  #publicSearchParameter(url) {
    const policy = this.manualCompletion?.publicSearch;
    if (!policy) return undefined;
    const target = new URL(url);
    if (!this.manualCompletion.success.some(route => route.origin === target.origin && route.pathPrefix === target.pathname)) return undefined;
    const terms = target.searchParams.getAll(policy.parameter);
    return terms.length === 1 && terms[0] ? policy.parameter : undefined;
  }
  // Chromium may enumerate identical cookies in a different order. Compare
  // only this launch's private snapshots, never persist the digest or pass it
  // to a provider. Native persistent-cookie changes arrive as a separate bit.
  #cookieDigest() {
    const values = this.#sessionCookies.map(cookie => JSON.stringify(cookie)).sort();
    return crypto.createHash('sha256').update(JSON.stringify(values)).digest('hex');
  }
  async #start(url, manual) {
    if (this.#child) return;
    if (this.singleAccountSession) this.#entryUrl = url;
    try { await this.#launchBrowser(url, manual); }
    finally {
      // The vault or bootstrap can fail before a child exists. Preserve
      // that diagnostic without holding the account until idle expiry.
      if (!this.#child) {
        try { await this.store.cancelPublication?.(); }
        finally { await this.#releaseBrowserSlot(); }
      }
    }
  }
  async #launchBrowser(url, manual) {
    this.#manualWindowPresentation = undefined;
    this.#publicSearchFailureSeen = false;
    this.#manualSearchParameter = manual ? this.#publicSearchParameter(url) : undefined;
    this.#headless = visualBrowserHeadless(this.presentation, manual) || this.testHeadless;
    this.#state = 'preparing'; this.#manual = manual; this.#extensionReady = false; this.#authHandshake = false; this.#authSnapshotSource = undefined; this.#windowsClosed = false;
    // Reject a profile path we cannot support before reading the saved login,
    // and before touching Chromium's dependency, process or extension state.
    this.#startupStage = 'profile_prepare';
    const windowsLaunchRoot = this.windowsLaunchRoot === undefined ? undefined
      : validateWindowsVisualLaunchRoot(this.windowsLaunchRoot);
    this.#startupStage = 'storage_read';
    const snapshot = await this.store.read({
      deadlineAt: this.lease.deadlineAt, login: manual && !this.#manualSearchParameter,
    });
    this.#startupStage = 'storage_prepare';
    await this.store.prepare?.(); this.#saved = Boolean(snapshot);
    this.#startupStage = 'profile_restore';
    this.#cookies = visualCookieState({ origins: this.origins, domains: this.domains, profileAuthentication: this.profileAuthentication });
    this.#sessionCookies = this.#cookies.validate(snapshot?.sessionCookies ?? []);
    this.#initialCookies = this.#cookieDigest();
    this.#nativeCookiesChanged = false;
    this.#replaceSessionCookies = Object.hasOwn(snapshot || {}, 'sessionCookies');
    if (this.#closed || Date.now() >= this.lease.deadlineAt) throw fault('lease_expired');
    this.#directory = await createVisualLaunchDirectory(this.store.directory, windowsLaunchRoot);
    await prepareVisualPrivateDirectory(this.#directory);
    this.#profile = path.join(this.#directory, 'profile');
    await restoreVisualProfile(snapshot, this.#profile);
    this.#startupStage = 'profile_prepare';
    const inactiveWindowsStartup = process.platform === 'win32' && !this.#headless;
    const downloadDirectory = path.join(this.#directory, 'native-downloads');
    await prepareVisualPrivateDirectory(downloadDirectory);
    await prepareVisualProfileStartup(this.#profile, { inactiveWindowsStartup, downloadDirectory });
    this.#startupStage = 'extension_prepare';
    const extension = path.join(this.#directory, 'extension'); await prepareVisualPrivateDirectory(extension);
    const token = crypto.randomBytes(32).toString('hex');
    const startupTrace = this.testDiagnostics ? createVisualStartupFixtureTrace() : undefined;
    // Observe the existing transport in RAM. An unrelated localhost request
    // cannot count as the extension, and silence cannot prove it never loaded.
    let extensionTransport = 'upgrade_unobserved';
    this.#server = http.createServer((_req, res) => { res.writeHead(404); res.end(); });
    const transport = this.#wss = new this.dependencies.WebSocketServer({ noServer: true, maxPayload: (this.attachmentDownloads || this.audioDownloads ? 28 : 3) * 1024 * 1024, handleProtocols: protocols => protocols.has('trelio-visual-v1') ? 'trelio-visual-v1' : false });
    this.#server.on('upgrade', (req, socket, head) => {
      startupTrace?.mark('transport_upgrade');
      const protocols = String(req.headers['sec-websocket-protocol'] || '').split(',').map(v => v.trim());
      const candidate = protocols.find(value => /^[0-9a-f]{64}$/u.test(value));
      const validToken = candidate && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(candidate));
      if (this.#wss !== transport || req.url !== '/extension' || req.headers.origin !== `chrome-extension://${EXTENSION_ID}` || !validToken || this.#socket?.readyState === 1) { startupTrace?.mark('transport_rejected'); socket.destroy(); return; }
      extensionTransport = 'upgrade_authenticated';
      transport.handleUpgrade(req, socket, head, ws => {
        this.#socket = ws;
        extensionTransport = 'connected';
        startupTrace?.mark('transport_connected');
        ws.on('message', data => {
          // Window, readiness and auth events belong to the active connection.
          // A manual close can deliver old frames after the restored window
          // has started. Those frames must never change the new profile state.
          if (this.#socket !== ws || this.#wss !== transport) return;
          let value; try { value = JSON.parse(data.toString()); } catch { ws.close(); return; }
          if (value.kind === 'startup_fixture_stage') {
            if (this.policy.fixtureOnly) startupTrace?.mark(value.phase);
            return;
          }
          if (value.kind === 'auth_required' && !this.#authHandshake) {
            startupTrace?.mark('auth_requested');
            this.#authHandshake = true;
            // This local-only initialization never passes through call(), the
            // visual result validator or MCP. A reconnect cannot restore stale
            // auth over a live human session: each worker asks exactly once.
            void this.#send('restore-session-auth', { cookies: this.#sessionCookies, replace: this.#replaceSessionCookies }).catch(error => {
              if (this.#wss !== transport) return;
              this.#startupDiagnostic ||= visualStartupDiagnostic('extension_auth', 'storage_unavailable', error);
              this.#terminal ||= 'storage_unavailable'; this.#state = 'error';
            });
            return;
          }
          if (value.kind === 'session_auth') {
            startupTrace?.mark('auth_received');
            try {
              this.#sessionCookies = this.#cookies.validate(value.cookies);
              this.#nativeCookiesChanged ||= value.nativeCookiesChanged === true;
              this.#authSnapshotSource = ws;
            }
            catch {
              this.#startupDiagnostic ||= visualStartupDiagnostic('extension_auth', 'storage_corrupt');
              this.#terminal = 'storage_unavailable'; this.#state = 'error';
            }
            return;
          }
          if (value.kind === 'auth_state_failed') {
            this.#startupDiagnostic ||= visualStartupDiagnostic('extension_auth', 'storage_unavailable');
            this.#terminal = 'storage_unavailable'; this.#state = 'error'; return;
          }
          if (value.kind === 'hello' && value.version === 1) {
            startupTrace?.mark('hello');
            if (this.#authSnapshotSource === ws) this.#extensionReady = true;
            else {
              this.#startupDiagnostic ||= visualStartupDiagnostic('extension_auth', 'extension_bootstrap_failed');
              this.#terminal = 'bootstrap_failed';
            }
            return;
          }
          // Only fixed bootstrap stages can leave the extension on failure.
          // Never include native messages, paths, URLs or its transport token.
          if (value.kind === 'bootstrap_failed' && ['policy', 'policy_read', 'policy_write', 'window_inventory', 'auth', 'window'].includes(value.stage)) {
            this.testDiagnostics?.({ stage: value.stage });
            const stage = value.stage === 'auth' ? 'extension_auth'
              : ['window', 'window_inventory'].includes(value.stage) ? 'extension_window' : 'extension_policy';
            this.#startupDiagnostic ||= visualStartupDiagnostic(stage, 'extension_bootstrap_failed');
            this.#terminal = 'bootstrap_failed'; return;
          }
          if (value.kind === 'window_fixture_event' && this.policy.fixtureOnly
            && ['created','removed','close_start'].includes(value.event)
            && Number.isInteger(value.count) && value.count >= 0 && value.count <= 20
            && typeof value.stopping === 'boolean' && typeof value.inventoryReady === 'boolean') {
            this.testDiagnostics?.({ stage: 'window_event', event: value.event,
              count: value.count, stopping: value.stopping, inventoryReady: value.inventoryReady }); return;
          }
          if (value.kind === 'windows_closed') {
            this.testDiagnostics?.({ stage: 'windows_closed' });
            this.#windowsClosed = true;
            this.#finishClosedBrowser();
            return;
          }
          if (value.kind === 'audio_fixture_stage' && this.policy.fixtureOnly === true
            && ['arm_sent', 'main_received', 'main_play_changed', 'main_armed', 'source_wait_expired'].includes(value.stage)) {
            this.testDiagnostics?.({ stage: 'audio_player', phase: value.stage }); return;
          }
          if (value.kind === 'navigation_fixture_stage') {
            // Attribute only to the original outstanding fixture navigation,
            // from its owned extension connection. Keep one value in RAM so
            // a healthy native action never contends with per-stage disk I/O.
            const pending = this.policy.fixtureOnly && typeof value.id === 'string'
              ? this.#pending.get(value.id) : undefined;
            const phase = visualNavigationFixturePhase(value.phase);
            if (phase && pending?.socket === ws) pending.recordNavigationPhase?.(phase);
            return;
          }
          if (value.kind === 'attachment-chunk') {
            // The authenticated connection AND original command own this
            // sink. Page messages cannot select a path, handle or command.
            const pending = this.#pending.get(value.id);
            if (pending?.socket !== ws || !pending.stream) return;
            const reply = offset => {
              if (this.#pending.get(value.id) === pending && ws.readyState === 1)
                ws.send(JSON.stringify({ kind: 'attachment-ack', id: value.id, offset }));
            };
            if (typeof value.data !== 'string' || value.data.length > Math.ceil(512 * 1024 / 3) * 4) {
              reply(null); return;
            }
            const bytes = Buffer.from(value.data, 'base64');
            if (bytes.toString('base64') !== value.data) { reply(null); return; }
            void pending.stream.write(bytes, value.offset, value.extension)
              .then(reply, () => reply(null)).finally(() => bytes.fill(0));
            return;
          }
          if (value.kind !== 'result' || typeof value.id !== 'string') return;
          const pending = this.#pending.get(value.id); if (pending?.socket !== ws) return;
          pending.reportNavigation?.(value.result?.state === 'error' ? 'extension_error' : 'reply_received');
          this.#pending.delete(value.id); clearTimeout(pending.timer); pending.resolve(value.result);
        });
        ws.on('close', () => {
          startupTrace?.mark('transport_closed');
          if (this.#socket === ws) {
            this.#socket = undefined;
            extensionTransport = 'closed';
            // A new extension service worker cannot prove it remembers its
            // credential-bearing documents. Preserve the previous protected
            // snapshot and refuse further model observation in this browser.
            if (this.#protectedInputDispatched && !this.#closed) {
              this.#terminal ||= 'browser_process_lost'; this.#state = 'error';
            }
          }
          for (const [id, pending] of this.#pending) {
            // A delayed close rejects only requests dispatched over this
            // connection. In particular it cannot fail the first read on a
            // relaunched browser or grant authority to replay either request.
            if (pending.socket !== ws) continue;
            pending.reportNavigation?.('socket_closed');
            clearTimeout(pending.timer); pending.reject(fault('operation_failed')); this.#pending.delete(id);
          }
        });
        ws.on('error', () => { startupTrace?.mark('transport_error'); });
      });
    });
    await new Promise(resolve => this.#server.listen(0, '127.0.0.1', resolve));
    // Content adapters follow the signed navigation policy. Cookie restore
    // uses its separate signed profile/domain scope; protected credential
    // delivery retains exact origins regardless of navigation.
    const matches = this.externalNavigation ? ['http://*/*', 'https://*/*'] : [...this.origins.map(origin => `${origin}/*`), ...this.domains.map(domain => `https://*.${domain}/*`)];
    // Visible macOS startup deliberately has no initial window. Windows/Linux
    // already open one internal tab; hidden presentation has no desktop window.
    // Give those launches a deterministic extension event instead of relying
    // on the timing of Chrome's new-tab page versus lazy worker installation.
    const bootstrap = process.platform !== 'darwin' || this.#headless ? visualExtensionBootstrapPage() : null;
    // Load the ordinary rendered form reader for managed image sessions too.
    // Signed authentication owns its private step, and an injected value
    // still masks its exact document in the worker.
    const textObserver = this.observationMode === 'text' || this.#browserSecrets;
    const redactCredentialForms = textObserver && !this.authentication;
    const privateClipboard = this.tablePaste && this.#headless && !manual && !this.standaloneBrowser;
    const captureCopyLink = this.captureCopyLink && this.#headless && !manual && !this.standaloneBrowser;
    const config = { privateClipboard, captureCopyLink, endpoint: `ws://127.0.0.1:${this.#server.address().port}/extension`, token, origins: this.origins, domains: this.domains, externalNavigation: this.externalNavigation, profileAuthentication: this.profileAuthentication, matches, initialUrl: url, ...(bootstrap ? { bootstrapUrl: bootstrap.url } : {}), manual, deadlineAt: this.lease.deadlineAt, observationMode: this.observationMode, standaloneBrowser: this.standaloneBrowser, referenceRoutes: this.referenceRoutes, attachmentDownloads: this.attachmentDownloads, attachmentRedirectDomains: this.attachmentRedirectDomains, attachmentFilePolicy: this.attachmentFilePolicy, audioDownloads: this.audioDownloads, fileUploads: this.fileUploads, fileUploadPickerPaths: this.fileUploadPickerPaths, authentication: Boolean(this.authentication), manualCompletion: Boolean(this.manualCompletion), ...(this.#browserSecrets ? { browserSecrets: true } : {}), fixtureOnly: this.policy.fixtureOnly,
      // The extension also serves the work phase of this same visible tab.
      // The host and worker block observations while manual. Installing the
      // normal reader only after handoff would require reloading the document.
      domAccess: this.domAccess, semanticControls: this.semanticControls, redactCredentialForms,
      ...(this.#manualSearchParameter ? { manualSearchParameter: this.#manualSearchParameter } : {}),
      ...(this.testHeadless ? { fixtureHeadless: true } : {}) };
    const vectorThumbnails = !this.standaloneBrowser && this.attachmentFilePolicy !== null;
    const embeddedButtons = !manual && this.semanticControls && !this.standaloneBrowser
      && this.referenceRoutes.some(route => route.embeddedButtons?.length);
    const manifest = visualExtensionManifest(matches, this.#server.address().port, textObserver ? 'text' : 'image', this.attachmentDownloads, this.audioDownloads, this.profileAuthentication, privateClipboard, captureCopyLink, vectorThumbnails, embeddedButtons);
    await fs.writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 });
    if (this.attachmentDownloads) await fs.writeFile(path.join(extension, 'attachment-stop.html'),
      '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'">', { mode: 0o600 });
    if (vectorThumbnails) {
      // The hidden codec document can load only its fixed script and Blob
      // images. It has no context, credentials or code from a visited site.
      const html = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; img-src blob:; connect-src 'none'; object-src 'none'; base-uri 'none'"><script src="svg-rasterizer.js" defer></script>`;
      await fs.writeFile(path.join(extension, 'svg-rasterizer.html'), html, { mode: 0o600 });
      await fs.writeFile(path.join(extension, 'svg-rasterizer.js'), `(${visualSvgOffscreenDocument.toString()})();`, { mode: 0o600 });
    }
    if (bootstrap) {
      await fs.writeFile(path.join(extension, 'bootstrap.html'), bootstrap.html, { mode: 0o600 });
      await fs.writeFile(path.join(extension, 'bootstrap.js'), bootstrap.script, { mode: 0o600 });
    }
    // Only the ephemeral transport token is materialized here. Cookie values
    // stay in host/extension RAM and the AEAD snapshot, never in worker source.
    const pageAddress = buildReadablePageUrlScript();
    const embeddedControl = `{ inspect: ${inspectEmbeddedControl.toString()}, project: ${projectEmbeddedControlPoint.toString()} }`;
    const cookieState = visualCookieStateSource({ origins: this.origins, domains: this.domains, profileAuthentication: this.profileAuthentication });
    await fs.writeFile(path.join(extension, 'worker.js'), `(${visualExtensionWorker.toString()})(${JSON.stringify(config)}, ${cookieState}, ${createBrowserRequestPacing.toString()}, ${createBrowserTabBudget.toString()}, ${visualDocumentResponsePolicy.toString()}, ${committedBrowserFrameUrl.toString()}, ${this.attachmentDownloads ? visualAttachmentRouter.toString() : 'null'}, ${visualDownloadSuffix.toString()}, ${captureCopyLink ? visualCopyLinkRouter.toString() : 'null'}, ${pageAddress}, ${embeddedControl}, ${projectVisualDocumentReference.toString()}, ${externalApplicationUrl.toString()});`, { mode: 0o600 });
    await fs.writeFile(path.join(extension, 'external-navigation.js'),
      `(${installExternalApplicationBridge.toString()})(${externalApplicationUrl.toString()}, ${guardExternalNavigation.toString()});`, { mode: 0o600 });
    await fs.writeFile(path.join(extension, 'external-popups.js'),
      `(${guardExternalPopups.toString()})(${externalApplicationUrl.toString()}, ${this.attachmentDownloads === true});`, { mode: 0o600 });
    if (this.attachmentDownloads) await fs.writeFile(path.join(extension, 'attachment-receiver.js'),
      `(${visualAttachmentReceiver.toString()})();`, { mode: 0o600 });
    await fs.writeFile(path.join(extension, 'link-router.js'), `(${visualLinkRouter.toString()})();`, { mode: 0o600 });
    // Only the value-free signed recipe is materialized; credentials never
    // enter extension resources, process environment or command-line arguments.
    await fs.writeFile(path.join(extension, 'authentication.js'), `(${installVisualAuthentication.toString()})(${JSON.stringify(this.authentication)},${JSON.stringify(this.manualCompletion)},${selectProtectedPasswordContinuation.toString()},${visualOptionLabel.toString()},${parseSecretControls.toString()},${locateSecretControls.toString()});`, { mode: 0o600 });
    if (this.audioDownloads) {
      await fs.writeFile(path.join(extension, 'audio-receiver.js'), `(${visualAudioReceiver.toString()})(${this.policy.fixtureOnly === true});`, { mode: 0o600 });
      await fs.writeFile(path.join(extension, 'audio-router.js'), `(${visualAudioRouter.toString()})(${this.policy.fixtureOnly === true});`, { mode: 0o600 });
    }
    // Image-mode skills can read a verified HTTP failure through the same
    // privacy filter, while their ordinary documents stay in image mode.
    await fs.writeFile(path.join(extension, textObserver ? 'text-observer.js' : 'error-text-observer.js'),
      textObserver ? buildTextObserverScript(this.externalNavigation === true, this.semanticControls, this.fieldCheckPolicy,
        redactCredentialForms, this.standaloneBrowser, this.linkedItemPolicy, false, config.domAccess)
        : buildTextObserverScript(false, false, null, false, false, null, true), { mode: 0o600 });
    this.#startupStage = 'browser_install';
    const executable = await ensureVisualChromium(this.dependencies, { signal: this.#launchAbort.signal });
    // A download/native vault wait does not grant a fresh launch budget. Do
    // not open a late window after close or the original signed deadline.
    if (this.#closed || Date.now() >= this.lease.deadlineAt) throw fault('lease_expired');
    // Ordinary startup: do not use Puppeteer.launch, remote-debugging switches,
    // enable-automation, or AutomationControlled feature overrides.
    // Keep the owned renderer responsive while another application is in the
    // foreground. These scheduling switches neither activate the window nor
    // alter navigator.webdriver; mouse-wheel acknowledgements otherwise stall
    // in an occluded headed renderer on macOS.
    // Windows/Linux start an owned internal extension tab instead of relying
    // on the background-only lifetime/lazy activation of a windowless app.
    // The extension installs policy before navigating it; the provider URL and
    // private transport token never enter the process command line. Only the
    // public constant bootstrap URL may do so. Windows presents that window
    // without activation through the signed native launcher.
    // The extension privately navigates the internal new-tab surface after
    // policy. Private auth overlay separately preserves session-only cookies
    // on platforms where closing the last window ends the browser session.
    this.#startupStage = 'browser_spawn';
    startupTrace?.mark('browser_spawn');
    const fixtureTlsFlags = this.#fixtureTlsSpki
      ? [`--ignore-certificate-errors-spki-list=${this.#fixtureTlsSpki}`] : [];
    // --window-size can activate the first Windows window despite the
    // native show flag. Let Chromium use its normal profile bounds.
    const startupSize = inactiveWindowsStartup ? [] : ['--window-size=1440,1000'];
    const headlessArgs = this.#headless
      ? ['--headless=new', chromiumHeadlessUserAgentSwitch(this.dependencies.chromiumVersion)].filter(Boolean)
      : [];
    const launchArguments = [
      `--user-data-dir=${this.#profile}`, `--load-extension=${extension}`, `--disable-extensions-except=${extension}`,
      '--silent-debugger-extension-api', '--no-first-run', '--no-default-browser-check',
      '--disable-background-mode', '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
      ...visualNativePresentationSwitches(process.platform, this.#headless),
      '--restore-last-session', ...startupSize,
      ...(process.platform === 'darwin' ? ['--no-startup-window'] : []),
      ...headlessArgs, ...fixtureTlsFlags,
      ...(this.testNativeLogging ? ['--enable-logging', `--log-file=${path.join(this.#directory, 'native.log')}`] : []),
      ...(bootstrap ? [bootstrap.url] : []),
    ];
    this.#child = spawnVisualBrowserProcess(executable, launchArguments, visualChildEnvironment(), { headless: this.#headless });
    this.#childClosed = false;
    this.#child.once('close', () => { this.#childClosed = true; });
    // Reduce only the existing bounded private log, without adding a native
    // pipe or copying its raw text into test evidence.
    this.#nativeStartup = visualNativeStartupEvidence('');
    this.#child.once('error', error => {
      this.#startupDiagnostic ||= visualStartupDiagnostic('browser_spawn', undefined, error);
      this.#terminal = 'bootstrap_failed'; this.#state = 'error';
    });
    this.#child.once('exit', (code, signal) => {
      this.testDiagnostics?.({ stage: 'browser_exit', exitCode: code, signal });
      if (this.#state === 'preparing') {
        // Keep the actual native exit ahead of a later handshake timeout. A
        // numeric exit/signal is evidence of termination, not a guessed cause.
        this.#startupDiagnostic ||= { ...visualStartupDiagnostic('browser_spawn', 'browser_exited'),
          ...(Number.isSafeInteger(code) ? { exitCode: code } : {}),
          ...(['SIGKILL', 'SIGTERM', 'SIGTRAP', 'SIGABRT', 'SIGSEGV'].includes(signal) ? { signal } : {}) };
        this.#terminal = 'bootstrap_failed'; this.#state = 'error'; return;
      }
      // An OS quit of an authenticated work browser flushes Chromium's native
      // profile just like the end of a manual handoff. Discarding that flush
      // restores an older login after sites rotate their session while in use.
      // Host-initiated stop already owns its save. A failed handshake, lost
      // protected transport, signal or nonzero exit cannot publish a profile.
      if (this.#closed || this.#starting || this.#terminal) return;
      if (code !== 0 || signal) {
        this.#terminal = 'browser_process_lost'; this.#state = 'error';
        return;
      }
      this.#finishClosedBrowser();
    });
    this.#startupStage = 'extension_connect';
    const until = Math.min(Date.now() + VISUAL_STARTUP_MS, this.lease.deadlineAt);
    while (!this.#extensionReady && !this.#terminal && !this.#closed && Date.now() < until) await sleep(100);
    if (startupTrace) this.testDiagnostics({ stage: 'startup_handshake', milestones: startupTrace.snapshot() });
    if (this.#closed || Date.now() >= this.lease.deadlineAt) throw fault('lease_expired');
    if (!this.#extensionReady || this.#terminal) {
      this.#startupDiagnostic ||= validateVisualStartupDiagnostic({
        stage: 'extension_connect', code: this.#socket ? 'extension_not_ready' : 'extension_not_connected',
        extensionTransport,
      });
      await this.#nativeDiagnostics(); this.testDiagnostics?.({ stage: this.#socket ? 'extension_not_ready' : 'extension_not_connected', ...this.#nativeStartup }); throw fault('bootstrap_failed'); }
    this.testWindowController?.({
      tabs: () => this.#send('fixture-tab-budget'),
      minimize: () => this.#send('fixture-minimize-windows'),
      windowState: () => this.#send('fixture-window-state'),
      processId: () => this.#child?.pid,
      running: () => Boolean(this.#child && this.#child.exitCode === null && this.#child.signalCode === null),
      close: () => this.#send('fixture-close-windows'), crash: () => this.#child?.kill('SIGKILL'),
    });
    this.#heartbeat = setInterval(() => { void this.#send('heartbeat').catch(() => {}); }, 15_000); this.#heartbeat.unref();
    this.#startupStage = undefined;
    if (manual) await this.#presentManualWindow();
    else this.#state = 'saved_unverified';
  }
  #send(operation, args = {}, signal, transfer) {
    // The detached native fixture needs the outcome of this exact request.
    // A timeout, closed socket and an extension refusal all have the same
    // public error on some paths. Keep only the fixed stage, never args or ids.
    let lastPhase;
    // A fresh navigate performs its initial observation through screenshot or
    // read-text after startup. Trace that SAME original read as well: limiting
    // this evidence to an explicit navigate hides a first-capture stall. The
    // callback stays fixture-only and never changes a request or its budget.
    const reportNavigation = ['navigate', 'screenshot', 'read-text', 'scroll'].includes(operation) && this.testDiagnostics
      ? outcome => this.testDiagnostics({ stage: 'navigation_transport', operation, outcome,
        ...(lastPhase && ['response_timeout', 'socket_closed', 'extension_error'].includes(outcome) ? { phase: lastPhase } : {}) })
      : undefined;
    const socket = this.#socket;
    if (socket?.readyState !== 1) {
      reportNavigation?.('socket_unavailable');
      return Promise.reject(fault('operation_failed'));
    }
    if (signal?.aborted) return Promise.reject(signal.reason);
    let cancelDownload;
    const pending = new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      // Downloads already have a byte-idle watchdog in the original browser
      // request. The private command channel waits up to the signed lease.
      const download = ['attachment-size', 'download-attachment', 'download-audio', 'read-inline-attachment', 'read-temporary-attachment', 'fit-png-image', 'fit-svg-image'].includes(operation);
      // Heartbeat, close and the protected Secret channel do not include
      // user input pacing followed by a second document load.
      const control = ['heartbeat', 'snapshot-session-auth', 'close-windows'].includes(operation)
        || operation.startsWith('secret-browser-');
      const waitMs = download ? Math.max(1, this.lease.deadlineAt - Date.now())
        : control ? 40_000 : VISUAL_COMMAND_MS;
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reportNavigation?.('response_timeout');
        reject(fault('operation_failed'));
      }, waitMs);
      this.#pending.set(id, { socket, resolve, reject, timer, stream: transfer?.stream, ...(reportNavigation ? { reportNavigation, recordNavigationPhase: phase => { lastPhase = phase; } } : {}) });
      if (download && signal) {
        cancelDownload = () => {
          if (!this.#pending.delete(id)) return;
          clearTimeout(timer);
          // The extension accepts cancellation only for a download pending
          // on this private socket and never forwards it as browser input.
          try { socket.send(JSON.stringify({ kind: 'cancel-download', id })); } catch {}
          reject(signal.reason);
        };
        signal.addEventListener('abort', cancelDownload, { once: true });
      }
      socket.send(JSON.stringify({ id, operation, args,
        ...(transfer && { available: Math.max(0, transfer.available) }) }));
      reportNavigation?.('sent');
    });
    const result = cancelDownload ? pending.finally(() => signal.removeEventListener('abort', cancelDownload)) : pending;
    // Only the existing localhost-fixture callback can observe these closed
    // protocol buckets. Distinguish a lost input acknowledgement from a later
    // read failure without logging arguments, document IDs, credentials, native
    // errors or URLs. This never catches/retries an action or changes its result.
    if (!this.testDiagnostics || !['authentication-probe', 'authentication-fill', 'authentication-follow'].includes(operation)) return result;
    const report = value => this.testDiagnostics({ stage: 'authentication_transport', operation,
      state: ['challenge', 'unknown', 'success', 'submitted', 'error'].includes(value?.state) ? value.state : 'other',
      reason: ['operation_failed', 'document_blocked', 'navigation_blocked', 'session_closed', 'lease_expired', 'manual_control_active', 'authentication_document_transition'].includes(value?.reason) ? value.reason : 'other' });
    return result.then(value => { report(value); return value; }, error => { report({ state: 'error', reason: 'operation_failed' }); throw error; });
  }
  async #nativeDiagnostics() {
    if (!this.testNativeLogging || !this.#directory) return;
    let file;
    try {
      // GUI Chromium on Windows does not reliably write to stderr. Read only
      // a bounded tail of this synthetic fixture's private log, reduce it to
      // closed counters and discard every native message/path/token byte.
      file = await fs.open(path.join(this.#directory, 'native.log'), 'r');
      const size = (await file.stat()).size, bytes = Buffer.alloc(Math.min(size, 65536));
      try {
        await file.read(bytes, 0, bytes.length, Math.max(0, size - bytes.length));
        const text = bytes.toString(); this.#nativeStartup = visualNativeStartupEvidence(text);
        this.testDiagnostics({ stage: 'native_log', ...visualNativeLogEvidence(text), ...this.#nativeStartup });
      }
      finally { bytes.fill(0); }
    } catch { this.testDiagnostics({ stage: 'native_log_unavailable' }); }
    finally { await file?.close().catch(() => {}); }
  }
  async #stopBrowser() {
    clearInterval(this.#heartbeat); clearInterval(this.#manualCompletionTimer);
    this.#manualCompletionEvidence = undefined;
    const child = this.#child; if (!child) return;
    const authSocket = this.#socket;
    let stopDeadline;
    if (this.#extensionReady && !this.#terminal && !this.#windowsClosed && child.exitCode === null) {
      try {
        const auth = await this.#send('snapshot-session-auth');
        if (auth.state !== 'saved_unverified') throw fault('storage_unavailable');
        this.#sessionCookies = this.#cookies.validate(auth.cookies);
      } catch (error) {
        // Native Quit can close the extension socket before either the last
        // window event or Node's child exit. A null exitCode at that point
        // is undecided. Let the original stop deadline settle that exact
        // process instead of aborting it mid-flush. An explicit refusal,
        // invalid cookie state or timeout on a live socket still fails.
        if (error.code !== 'operation_failed' || authSocket?.readyState === 1) throw error;
        // The connection can also disappear BEFORE this read, while the
        // site is still rotating its login. Quitting via AppKit immediately
        // would pair the new native database with a stale session overlay.
        // The same worker republishes its live jar on reconnect. Wait for
        // that validated frame or independent exit, sharing the native stop
        // budget. The interrupted request itself is never sent again.
        // A reconnect, close-windows and AppKit all spend this same budget.
        stopDeadline = Date.now() + 120_000;
        while (!this.#windowsClosed && !this.#terminal && child.exitCode === null && child.signalCode === null
          && !(this.#socket?.readyState === 1 && this.#authSnapshotSource === this.#socket)) {
          const remaining = stopDeadline - Date.now();
          if (remaining <= 0) throw fault('operation_failed');
          await sleep(Math.min(100, remaining));
        }
      }
    }
    if (!this.#windowsClosed && child.exitCode === null && child.signalCode === null)
      await this.#send('close-windows').catch(() => {});
    // On macOS closing the last window may leave the ordinary app alive. Ask
    // this exact launched PID to quit through AppKit, without activation.
    if (process.platform === 'darwin' && child.exitCode === null && child.signalCode === null) {
      const script = 'ObjC.import("AppKit"); function run(a) { const app=$.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(a[0])); return app.isNil() ? "not_found" : (app.terminate ? "accepted" : "refused"); }';
      // Closed fixture-only evidence distinguishes an absent LaunchServices
      // entry from an accepted quit which did not exit. No PID/path, stdout,
      // native error or auth bytes enter diagnostics; this is NOT a retry or
      // extra shutdown budget, and an unconfirmed stop still cannot save.
      let quitState = 'helper_failed';
      try {
        const result = await promisify(execFile)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, String(child.pid)], { env: visualChildEnvironment(), timeout: 30_000 });
        const state = String(result.stdout).trim();
        if (['accepted', 'refused', 'not_found'].includes(state)) quitState = state;
      } catch {}
      this.testDiagnostics?.({ stage: 'browser_quit', state: quitState });
    }
    const until = stopDeadline ?? Date.now() + 30_000;
    try { await waitVisualBrowserStopped(child, () => this.#childClosed, until); }
    catch (error) {
      this.testDiagnostics?.({ stage: 'browser_stop_timeout' });
      throw error;
    }
    await this.#nativeDiagnostics();
    if (child.exitCode !== 0 || child.signalCode) { this.#terminal = 'browser_process_lost'; this.#state = 'error'; }
    this.#child = undefined;
    const socket = this.#socket, transport = this.#wss, server = this.#server;
    this.#socket = undefined; this.#wss = undefined; this.#server = undefined;
    socket?.close(); transport?.close(); server?.close();
  }
  async #saveStopped() {
    if (!this.#profile) return;
    // A failed bootstrap, rejected auth state or crash cannot overwrite the
    // last durable session with an incomplete/guest replacement.
    if (this.#terminal) throw fault(this.#terminal);
    if (!this.#authSnapshotSource) throw fault('storage_unavailable');
    let phase = 'snapshot';
    try {
      const snapshot = await snapshotVisualProfile(this.#profile);
      snapshot.sessionCookies = this.#cookies.validate(this.#sessionCookies);
      phase = 'persist';
      const changed = this.#nativeCookiesChanged || this.#initialCookies !== this.#cookieDigest();
      const saved = await this.store.write(snapshot, { changed });
      this.#saved = saved?.hasStoredSession ?? true;
      // Only disposal of this exact stopped, already persisted private profile
      // may retry. Windows can release Chromium/AV file handles just after the
      // owned process exits. Node retries only its closed transient removal
      // errors with five linear 100ms backoffs; auth/ACL reads, writes and input
      // above never replay. Exhaustion still preserves the original failure.
      phase = 'cleanup';
      await fs.rm(this.#directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      this.#directory = undefined; this.#profile = undefined;
    } catch (error) {
      // Fixture-only closed evidence distinguishes snapshot/persist/disposal.
      // Never emit exception prose, profile paths or authentication data.
      const relative = typeof error.path === 'string' ? path.relative(this.#directory, error.path).split(path.sep).join('/') : '';
      // Reduce only our own failed path to a closed category. This distinguishes
      // a logging handle from an auth-store lock without exposing any path or
      // browser-selected filename, even in a synthetic native CI failure.
      const target = relative === 'native.log' ? 'native_log'
        : /^profile\/(?:Default\/(?:Network\/)?Cookies(?:-(?:wal|shm|journal))?)$/u.test(relative) ? 'cookie_store'
        : relative.startsWith('profile/Crashpad/') ? 'crashpad'
        : relative.startsWith('profile/') ? 'profile_other'
        : relative.startsWith('extension/') ? 'extension' : 'other';
      this.testDiagnostics?.({ stage: `stopped_profile_${phase}_failed`, target, ...visualLifecycleFailureEvidence(error) });
      // This is the actual storage boundary. Classify raw filesystem errors
      // here so a later worker shutdown reports the same failure as ready.
      if (error.code === BROWSER_PROFILE_LIMIT_ERROR) throw error;
      throw fault('storage_unavailable');
    }
  }
  async #presentManualWindow() {
    // Transport readiness alone says nothing about window presentation.
    // Keep the latest handoff receipt for wait/status in the original session.
    // A failed handoff keeps the manual input gate and cannot open another browser.
    this.#manualWindowPresentation = undefined;
    const reply = await this.#send('manual').catch(() => null);
    if (!this.#manual || this.#terminal || this.#closed) return this.#status();
    // The human may close the window before the presentation reply. This
    // command already owns the queue. Complete the save here rather than
    // awaiting the close event queued behind us or reporting a spurious
    // presentation failure. The queued event checks the original child.
    if (this.#windowsClosed || this.#child?.exitCode === 0) return this.#finishBrowser();
    if (reply?.state !== 'manual_input_required') {
      this.#state = 'error';
      this.#setupReason = 'operation_failed';
      return this.#status();
    }
    if (this.#state !== 'manual_input_required') this.#watchManualCompletion();
    this.#manualWindowPresentation = reply.manualWindowPresentation;
    this.#state = 'manual_input_required';
    this.#setupReason = undefined;
    return this.#status();
  }
  async #completeManualInput() {
    if (!this.#manual) return this.#status();
    // Explicit ready hands a visible standalone tab back to its owner.
    // Signed skills still require their own exact success documents. Closing
    // the browser here would discard sessionStorage and in-memory sign-in.
    if (this.#windowsClosed || this.#child?.exitCode === 0 || this.#headless
        || !this.profileAuthentication || this.manualCompletion
        || (!this.standaloneBrowser && !this.authentication?.success.every(item => item.documentPath))) return this.#finishBrowser();
    if (!this.#manualWindowPresentation) return this.#status();

    const result = await this.#send('authentication-resume');
    // A racing native quit owns its usual single save on the command queue.
    // Missing evidence must never trigger a close, reload or new login.
    if (this.#closed || this.#terminal) return this.#status();
    if (this.#windowsClosed || this.#child?.exitCode === 0) return this.#finishBrowser();
    if (result.state === 'save_profile') return this.#finishBrowser();
    if (result.state === 'error') return visualStatus('error', result.reason, { sessionId: this.sessionId, hasStoredSession: this.#saved });
    if (result.state !== 'document_ready') return this.#status('manual_control_active');
    this.#manual = false;
    this.#manualWindowPresentation = undefined;
    this.#state = 'ready';
    this.#setupReason = undefined;
    return this.#status();
  }
  async #inspectManualSearch() {
    if (!this.#manual || !this.#manualSearchParameter || this.#starting || !this.#child
      || this.#closed || this.#terminal || Date.now() >= this.lease.deadlineAt) return this.#status();
    const evidence = await this.#send('manual-completion-probe').catch(() => undefined);
    if (this.#closed || this.#terminal || !this.#child || Date.now() >= this.lease.deadlineAt) return this.#status();
    if (evidence?.state === 'search_ready') {
      // The private worker has already restored the work guards for this
      // browser and query. Keep the actual results tab open for read-text.
      this.#manual = false; this.#state = 'ready'; this.#setupReason = undefined;
      clearInterval(this.#manualCompletionTimer);
    }
    // CAPTCHA is an observation at the time of this call, never a cached
    // explanation for a tab that may already have returned to search.
    return this.#status(evidence?.state === 'captcha' ? 'captcha_visible' : 'none');
  }
  #watchManualCompletion() {
    clearInterval(this.#manualCompletionTimer); this.#manualCompletionEvidence = undefined;
    if (!this.manualCompletion || this.manualCompletion.publicSearch && !this.#manualSearchParameter) return;
    this.#manualCompletionTimer = setInterval(() => {
      // One in-flight read, in the SAME command queue. No detached provider,
      // new lease, focus change, credential fill or business action is added.
      if (this.#manualCompletionPending || this.#closed || !this.#manual || this.#starting
          || this.#terminal || !this.#child || Date.now() >= this.lease.deadlineAt) return;
      this.#manualCompletionPending = true;
      const task = this.#tail.then(async () => {
        if (this.#closed || !this.#manual || this.#starting || this.#terminal
            || Date.now() >= this.lease.deadlineAt) return;
        if (this.#manualSearchParameter) { await this.#inspectManualSearch(); return; }
        const evidence = await this.#send('manual-completion-probe');
        if (this.#closed || !this.#manual || this.#starting || this.#terminal
            || Date.now() >= this.lease.deadlineAt) return;
        if (evidence?.state !== 'success') { this.#manualCompletionEvidence = undefined; return; }
        const previous = this.#manualCompletionEvidence;
        this.#manualCompletionEvidence = { documentId: evidence.documentId, at: performance.now() };
        // Two positive reads at least one second apart in the SAME document.
        // Navigation, ambiguous UI, errors and a visible challenge reset this
        // evidence. Saving/closing uses the existing one-shot manual finish.
        if (previous?.documentId === evidence.documentId && performance.now() - previous.at >= 1000) {
          await this.#finishBrowser();
        }
      });
      this.#tail = task.catch(() => { this.#manualCompletionEvidence = undefined; });
      void this.#tail.finally(() => { this.#manualCompletionPending = false; });
    }, 1100);
    this.#manualCompletionTimer.unref();
  }
  #finishClosedBrowser() {
    // When the last owned window closes, macOS can keep the app alive.
    // The existing stop path asks only that process to quit and waits for
    // both exit and close before writing. A signal still rejects the save.
    if (!this.#child || this.#closed || this.#starting || this.#terminal) return;
    // Startup also owns temporary windows. Only a working browser that
    // completed the extension handshake can contribute a native profile.
    if (!this.#manual && (!this.#extensionReady || this.#startupStage)) return;
    // Both manual and working windows can close while a command is still
    // unwinding. Queue the flush behind it and ahead of subsequent work.
    // Once stop clears #child a new navigation could otherwise mount a stale
    // login and replace #directory under the original save. The last-window and
    // exit events belong to the same launch and can arrive separately: neither
    // may finalize a replacement process or replay a command from this one.
    const child = this.#child;
    this.#tail = this.#tail.then(() => {
      if (this.#child === child) return this.#finishBrowser();
    }).catch(() => {});
  }
  async #releaseBrowserSlot() {
    const release = this.#releaseAccountSession;
    this.#releaseAccountSession = undefined;
    this.#entryUrl = undefined;
    await release?.();
  }
  async #finishBrowser({ relaunch = false } = {}) {
    // All callers run on #tail. A second close event observes the completed
    // result and cannot race another write or a new profile mount.
    if (!this.#child || this.#terminal) return this.#status();
    this.#starting = true;
    try {
      await this.#stopBrowser(); await this.#saveStopped(); this.#manual = false; this.#state = 'saved_unverified';
      this.#setupReason = undefined;
      return this.#status();
    } catch (error) {
      this.testDiagnostics?.({ stage: 'manual_finish_failed', ...visualLifecycleFailureEvidence(error) });
      // Report the same closed reason here and on subsequent status/wait.
      this.#state = 'error'; this.#terminal = visualProfileFailureReason(error);
      return this.#status();
    } finally {
      this.#starting = false;
      // Native Quit can finish before the worker exits. A deliberate switch
      // to the visible window, however, continues this same sign-in.
      if (!this.#child) {
        try { await this.store.cancelPublication?.(); }
        finally { if (!relaunch || this.#terminal) await this.#releaseBrowserSlot(); }
      }
    }
  }
  call(operation, args = {}, signal, expectedOpen) {
    // The browser API stays closed even when called by another signed provider
    // or an authenticated local client. Private transport commands are never
    // public aliases for model-selected debugger methods.
    if (operation === 'read-dom' && !this.domAccess) return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (args?.readLinkedItems && !this.linkedItemPolicy) return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (args?.readOrderedItems && (this.standaloneBrowser || !this.semanticControls
      || !this.referenceRoutes.some(route => route.orderedItems))) return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (!validBusinessFieldChecks(args?.checks, this.fieldCheckPolicy)) return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (Object.hasOwn(args || {}, 'expectedPageUrl') && (!validVisualArguments(operation, args)
      || !this.semanticControls || this.observationMode !== 'text' || this.standaloneBrowser
      || !this.origins.includes(new URL(args.expectedPageUrl).origin))) return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (!this.semanticControls && operation === 'read-text' && ['controlQuery', 'controlOffset', 'controlView'].some(key => Object.hasOwn(args || {}, key))) return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (Object.hasOwn(args || {}, 'controlMatch') && (!this.semanticControls || this.standaloneBrowser))
      return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (operation === 'read-text' && Object.hasOwn(args || {}, 'embeddedControlPath')
      && (!this.semanticControls || this.standaloneBrowser || !validVisualArguments(operation, args)
        || !this.referenceRoutes.some(route => route.controlPanelPaths?.includes(args.embeddedControlPath)))) {
      return Promise.resolve(visualStatus('error', 'invalid_input'));
    }
    if (operation === 'click' && Object.hasOwn(args || {}, 'expectedButtonLabel')
      && (!this.semanticControls || this.standaloneBrowser)) return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (this.observationMode !== 'text' && ['read-text', 'submit', 'request-ready'].includes(operation)) return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (operation === 'attachment-size' && (!this.standaloneBrowser || !this.attachmentDownloads))
      return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (operation === 'download-attachment' && (!this.attachmentDownloads
      || (Object.hasOwn(args, 'temporaryMimeType') || args.pngThumbnail || args.svgThumbnail) && this.standaloneBrowser
      || args.svgThumbnail && !this.attachmentFilePolicy))
      return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (operation === 'download-audio' && !this.audioDownloads) return Promise.resolve(visualStatus('error', 'invalid_input'));
    const uploadWithReceipt = operation === 'upload-files-with-receipt';
    const upload = operation === 'upload-files' || uploadWithReceipt;
    if (upload && !this.fileUploads || uploadWithReceipt && this.standaloneBrowser) return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (operation === 'submit') {
      const { action, ...input } = args || {};
      if (!['navigate', 'click', 'key'].includes(action) || (action === 'key' && input.key !== 'Enter') || !validVisualArguments(action, input)) return Promise.resolve(visualStatus('error', 'invalid_input'));
    }
    if (operation === 'capture-copy-link' && !this.captureCopyLink) return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (operation === 'paste-table' && !this.tablePaste || !validVisualArguments(operation, args)) return Promise.resolve(visualStatus('error', 'invalid_input'));
    if (operation === 'status') {
      const manualSearch = this.#manual && this.#manualSearchParameter;
      if (!manualSearch && !this.#publicSearchFailureSeen) return Promise.resolve(this.#status());
      const observation = this.#tail.then(async () => {
        if (manualSearch) return this.#inspectManualSearch();
        if (!this.#manual && this.#child && !this.#closed && !this.#terminal && Date.now() < this.lease.deadlineAt) {
          // Ask only after observed evidence of a failed search. The worker
          // owns invalidation when a fresh document or review replaces it.
          const value = await this.#send('public-search-status');
          if (value.documentDiagnostic) return visualStatus('error', value.reason, {
            sessionId: this.sessionId, documentDiagnostic: value.documentDiagnostic,
          });
          this.#publicSearchFailureSeen = false;
        }
        return this.#status();
      });
      this.#tail = observation.catch(() => {});
      return observation;
    }
    const result = this.#tail.then(async () => {
      signal?.throwIfAborted();
      if (this.#closed || Date.now() >= this.lease.deadlineAt) return visualStatus('error', 'lease_expired');
      if (this.#secretReservation?.expiry <= Date.now())
        await this.#releaseSecretReservation(this.#secretReservation, false);
      if (this.#secretReservation) return this.#status('manual_control_active');
      if (this.#authenticationTask) return this.#status();
      if (this.#terminal) return this.#status();
      // Two long polls can observe the same ticket. Only one can consume
      // it. Once admitted, the second poll must never relaunch a setup or
      // repeat a navigation after a native quit or failed startup.
      if (expectedOpen && this.#queuedOpen !== expectedOpen) return this.#status();
      // A caller may poll through its ordinary read or authentication path.
      // No page exists yet. Keep the queue receipt and never defer that input.
      if (this.#queuedOpen && !['navigate', 'setup'].includes(operation)) return this.#status();
      if (operation === 'resume-browser') {
        // A live owner can be replaced while its account stays bound. Match
        // the failed browser's session before sending anything to Chromium.
        if (!validVisualArguments(operation, args)) return visualStatus('error', 'invalid_input');
        if (!this.#child || args.sessionId !== this.sessionId) return visualStatus('error', 'session_closed');
      }
      if (['credentials-setup', 'credentials-status', 'credentials-forget', 'authenticate'].includes(operation) && !this.authentication) return visualStatus('error', 'invalid_input');
      if (this.#credentialSetup) return this.#status();
      if (operation === 'credentials-setup') {
        this.#state = 'manual_input_required'; this.#setupReason = 'authentication_setup_required';
        // Detached status/wait observes the actual persisted completion. It
        // never needs a mandatory chat acknowledgement or returns secret data.
        this.#credentialSetup = configureVisualAuthentication({ store: this.store, definition: this.authentication, signal: this.#launchAbort.signal, setupTimeoutMs: Math.max(1, this.lease.deadlineAt - Date.now()) })
          .then(() => { this.#state = 'saved_unverified'; this.#setupReason = undefined; })
          .catch(error => {
            this.#state = 'error';
            this.#setupReason = error.code === 'PROTECTED_FORM_CANCELLED' ? 'authentication_cancelled'
              : error.code === 'REMOTE_MCP_CREDENTIAL_SETUP_TIMEOUT' ? 'authentication_timeout'
                : String(error.code || '').startsWith('VISUAL_STORAGE') ? 'storage_unavailable'
                  : 'authentication_setup_failed';
          })
          .finally(() => { this.#credentialSetup = undefined; });
        return this.#status();
      }
      // While a manual handoff is pending, a screenshot, a rejected input or
      // a missing window cannot resolve the last sign-in attempt. Keep its
      // cause until a new setup, an explicit reset or a successful handoff.
      if (!this.#manual || operation === 'setup' || operation === 'credentials-forget') this.#setupReason = undefined;
      if (operation === 'credentials-status') {
        // A stopped-state auth probe can fail before any browser exists. Give
        // that first protected read the same startup evidence as setup, while
        // a successful probe neither starts a browser nor leaves a stale phase.
        if (!this.#child) this.#startupStage = 'storage_read';
        const configured = await hasVisualAuthenticationCredentials(this.store, this.authentication);
        this.#startupStage = undefined;
        return visualStatus(configured ? 'saved_unverified' : 'not_configured');
      }
      if (operation === 'credentials-forget') { await this.store.forgetCredentials(); return visualStatus('not_configured'); }
      if (operation === 'authenticate-mail') {
        if (!this.#child || !this.authentication || !this.mailIdentity
          || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(args.mailAccountId || '')
          || !this.authentication.steps.some(step => step.fields?.emailOtp)) return visualStatus('error', 'invalid_input');
        if (this.#manual) return this.#status('manual_control_active');
        if (this.#mailAttempt) {
          const previous = this.#mailAttempt.publicStatus();
          if (!previous.authenticated || ['pending', 'unknown'].includes(previous.acknowledgement)) return this.#status();
          // A terminal, unambiguous prior login is independent of the next
          // one. Unknown ACKs keep their original journal/handle for read-back.
          this.#mailAttempt = undefined;
        }
        const mailStep = this.authentication.steps.find(step => step.fields?.emailOtp);
        await this.store.beginLogin?.();
        const mailGuard = await acquireBrowserMailLock({ mailSkillId: mailStep.mail.skillId,
          mailAccountId: args.mailAccountId, browserScope: this.mailIdentity.scope,
          origin: this.mailIdentity.origin,
          expiresAt: Math.min(Date.now() + 120000, this.lease.deadlineAt),
          ...(this.policy.fixtureOnly ? { directory: this.store.directory } : {}) });
        this.#state = 'preparing';
        // Like protected setup, the original private attempt continues outside
        // the public command queue. Status returns its value-free mail handle;
        // ordinary browser input stays blocked while the signed mail worker
        // supplies the code through the independent private pipe endpoint.
        this.#authenticationTask = (async () => {
          await this.#send('authentication-start');
          const active = () => {
            if (this.#closed || Date.now() >= this.lease.deadlineAt) throw fault('lease_expired');
            mailGuard.assertActive();
          };
          let result;
          try {
            result = await authenticateVisualBrowser({ store: this.store, definition: this.authentication,
              method: 'email', active, send: (op, input) => this.#send(op, input),
              afterAuthentication: async authenticated => {
                try {
                  await this.#send('authentication-end', { success: authenticated });
                  this.#manual = !authenticated;
                  this.#state = authenticated ? 'saved_unverified' : 'manual_input_required';
                  await this.#mailAttempt?.finish(authenticated);
                } catch (error) {
                  await this.#mailAttempt?.finish(false).catch(() => {});
                  throw error;
                }
              },
              prepareMail: async ({ credentials, requestedAt, expiresAt }) => {
                if (this.#mailAttempt || credentials.attempt.mail) throw fault('authentication_mail_consumed');
                credentials.attempt.mail = {};
                const journal = credentials.attempt.mail, attemptId = credentials.attempt.id,
                  fingerprint = credentials.fingerprint;
                const persist = async () => {
                  // ACK can happen after authenticate() erased its RAM copy.
                  // Reopen the SAME encrypted record under the owned account,
                  // preserve its secrets and require the original attempt CAS.
                  const fresh = await this.store.readCredentials();
                  try {
                    if (!fresh || fresh.fingerprint !== fingerprint || fresh.attempt?.id !== attemptId) throw fault('authentication_mail_scope');
                    fresh.attempt.mail = structuredClone(journal);
                    await this.store.writeCredentials(fresh);
                  } finally {
                    if (fresh) { fresh.login = ''; fresh.password = ''; fresh.totp = ''; }
                  }
                };
                this.#mailAttempt = new ProtectedBrowserMailAttempt({ scope: this.mailIdentity.scope,
                  identity: this.mailIdentity, mailAccountId: args.mailAccountId, spec: mailStep.mail,
                  // Authentication input owns the short mailbox lock, but
                  // post-login ACK/read-back must survive its normal release.
                  // The same browser owner and absolute lease still gate every
                  // private request; the journal independently fences writes.
                  journal, persist, active: () => {
                    if (this.#closed || Date.now() >= this.lease.deadlineAt) throw fault('lease_expired');
                  }, requestedAt,
                  expiresAt: Math.min(expiresAt, this.lease.deadlineAt, mailGuard.expiresAt) });
                await this.#mailAttempt.start();
                return this.#mailAttempt.ready;
              }, requestMailCode: () => this.#mailAttempt.code });
          } catch { result = { state: 'manual_input_required', reason: 'authentication_unknown' }; }
          this.#manual = result.state !== 'saved_unverified';
          this.#state = result.state;
        })().catch(async () => {
          this.#manual = true; this.#state = 'manual_input_required'; this.#setupReason = 'authentication_unknown';
          this.#mailAttempt?.cancel('authentication_mail_unknown');
        }).finally(async () => {
          try { await mailGuard.release(); }
          catch { this.#terminal = 'storage_unavailable'; }
          finally { this.#authenticationTask = undefined; }
        });
        return this.#status();
      }
      if (operation === 'authenticate') {
        if (!this.#child) return visualStatus('error', 'session_closed');
        if (this.#manual) return this.#status('manual_control_active');
        await this.store.beginLogin?.();
        await this.#send('authentication-start');
        const authenticate = async () => {
          let result;
          try {
            result = await authenticateVisualBrowser({ store: this.store, definition: this.authentication, send: (op, input) => this.#send(op, input), active: () => { if (this.#closed || Date.now() >= this.lease.deadlineAt) throw fault('lease_expired'); } });
          } catch (error) {
            result = { state: 'manual_input_required', reason: ['authentication_setup_required', 'lease_expired'].includes(error.code) ? error.code : 'authentication_unknown' };
          }
          // Uncertain input retains the observation gate. Only verified success
          // or an explicit human handoff can release this browser again.
          this.#manual = result.state !== 'saved_unverified';
          await this.#send('authentication-end', { success: !this.#manual });
          this.#state = result.state;
          this.#setupReason = result.reason === 'none' ? undefined : result.reason;
          return this.#status();
        };
        if (!this.authentication.steps.some(step => step.protectedPasswordPost)) return authenticate();
        // The worker outlives a short MCP call. Reuse its existing authentication
        // task slot so status/wait can follow slow navigation without opening a
        // second attempt, and close joins the task before disposing the browser.
        this.#state = 'preparing';
        this.#authenticationTask = authenticate().catch(() => {
          this.#manual = true; this.#state = 'manual_input_required'; this.#setupReason = 'authentication_unknown';
        }).finally(() => { this.#authenticationTask = undefined; });
        return this.#status();
      }
      if (operation === 'ready') return this.#completeManualInput();
      if (operation === 'show-login') {
        // A protected auth failure can gate a headless browser without ever
        // opening a manual window. Re-show can only present a real handoff.
        if (!this.#manual || !this.#child || this.#headless && !this.testHeadless) {
          return visualStatus('error', 'manual_window_not_open', { sessionId: this.sessionId });
        }
        return this.#presentManualWindow();
      }
      if (operation === 'setup' || operation === 'navigate')
        this.policy.navigate(args.url, { checkResponseType: this.domAccess && operation === 'navigate' });
      // Only a signed single-session request can reserve the account.
      // Reserve only when about to open Chromium. Credential probes and
      // account metadata must not consume a seat. The command queue orders
      // concurrent opens in this worker, and the process lock orders chats.
      // Keep it through headless -> manual and back, including profile save.
      if (this.singleAccountSession && (operation === 'navigate' || operation === 'setup')) {
        // Status is served independently of the command tail. Once admission
        // starts, a concurrent setup poll must see preparation even before
        // the first lock acquisition resolves. No profile has been read yet.
        if (!this.#releaseAccountSession) this.#state = 'preparing';
        if (!this.#releaseAccountSession && this.singleAccountSession === 'queue') {
          if (this.#queuedOpen && (this.#queuedOpen.operation !== operation || this.#queuedOpen.args.url !== args.url))
            return visualStatus('error', 'observation_mode_mismatch');
          const waiting = signal ? AbortSignal.any([signal, this.#launchAbort.signal]) : this.#launchAbort.signal;
          const { position, release } = await updateVisualAccountQueue(this.store.directory, this.#accountTicket, { signal: waiting });
          if (!release) {
            this.#queuedOpen ??= { operation, args };
            this.#queuedOpen.position = position;
            return this.#status();
          }
          this.#queuedOpen = undefined;
          this.#releaseAccountSession = release;
          // A disconnect during the last filesystem write must not start
          // a browser after the waiting caller has gone away.
          if (waiting.aborted || Date.now() >= this.lease.deadlineAt) {
            await this.#releaseBrowserSlot();
            return visualStatus('error', waiting.aborted ? 'session_closed' : 'lease_expired');
          }
        } else if (!this.#releaseAccountSession) {
          this.#releaseAccountSession = await acquireVisualAccountSession(this.store.directory, this.#launchAbort.signal);
          if (!this.#releaseAccountSession) {
            // setup may be the first detached command. Its caller receives
            // preparing, then observes the refusal through status or wait.
            this.#state = 'error'; this.#setupReason = 'session_busy';
            return this.#status();
          }
        }
        // Reloading the entry point could open another server session or
        // discard edits. A different target needs its own explicit workflow.
        if (this.#child && operation === 'navigate' && this.#entryUrl !== args.url)
          return visualStatus('error', 'observation_mode_mismatch');
      }
      // A fixture may render even the manual window headlessly. Preserve
      // the work-to-login transition there too, so setup opens its own URL
      // with observation blocked during sign-in.
      const needsManualLaunch = this.testHeadless ? visualBrowserHeadless(this.presentation, this.#manual) : this.#headless;
      if (operation === 'setup' && this.#child && (needsManualLaunch
        || !this.#manual && (this.standaloneBrowser || this.#publicSearchParameter(args.url)))) {
        // Explicit human setup is a navigation to the reviewed setup URL, not
        // recovery of a business submission. Persist the stopped auth profile
        // before one visible launch; keep this owner/session and original lease.
        // A previous live handoff can leave the work browser visible. A new
        // standalone setup must still open its requested URL, just as a new
        // search recovery needs a fresh binding to its own term.
        // No screenshot/input crosses the human gate, and no original action
        // is replayed. Uncertain business writes must be reconciled beforehand.
        const stopped = await this.#finishBrowser({ relaunch: true });
        if (stopped.state === 'error') return stopped;
        await this.#start(args.url, true);
        return this.#status();
      }
      if (operation === 'setup' && this.#child) {
        if (!this.#manualSearchParameter) await this.store.beginLogin?.();
        this.#manual = true;
        return this.#presentManualWindow();
      }
      let fresh = false;
      if (!this.#child) {
        if (!['setup', 'navigate'].includes(operation)) return visualStatus('error', 'session_closed');
        await this.#start(args.url, operation === 'setup');
        // A manual launch can already be saved if its last window closed
        // during presentation. Never dispatch a setup command to a dead tab.
        if (operation === 'setup') return this.#status();
        fresh = true;
      }
      if (this.#manual) return this.#status(operation === 'setup' ? 'none' : 'manual_control_active');
      let uploadFingerprints;
      if (upload) {
        if (this.#uploadFiles + args.files.length > 256) throw fault('upload_limit_reached');
        // Freeze complete regular files before clicking a website. Only these
        // owned immutable paths reach the private extension. Keep copies until
        // normal browser cleanup even on an unknown input outcome: File reads
        // can happen asynchronously after the chooser response.
        const frozen = await freezeVisualUploads({ directory: this.#directory, files: args.files,
          deadlineAt: this.lease.deadlineAt, signal: this.#launchAbort.signal,
          remainingBytes: MAX_VISUAL_UPLOAD_SESSION_BYTES - this.#uploadBytes });
        this.#uploadBytes += frozen.sizeBytes; this.#uploadFiles += frozen.files.length;
        if (uploadWithReceipt) uploadFingerprints = frozen.files.map(({ sizeBytes, sha256 }) => ({ sizeBytes, sha256 }));
        args = { ...args, files: frozen.files.map(file => file.filePath) };
      }
      if (fresh) await sleep(500);
      // A distinct wire operation keeps an older extension from interpreting
      // a private read as a normal file download if the owner spans an upgrade.
      let wireOperation = operation;
      if (args.inlineMimeType) wireOperation = 'read-inline-attachment';
      if (Object.hasOwn(args, 'temporaryMimeType')) wireOperation = 'read-temporary-attachment';
      if ((fresh || this.singleAccountSession) && operation === 'navigate') wireOperation = this.observationMode === 'text' && !this.standaloneBrowser ? 'read-text' : 'screenshot';
      const { pngThumbnail, svgThumbnail, ...wireArgs } = args;
      // Use the same frame, navigation and form guards as read-text.
      // domSelector is private to this wire hop. It is not a read-text
      // argument that a protected profile or a provider could supply.
      if (operation === 'read-dom') {
        wireOperation = 'read-text';
        wireArgs.domSelector = args.selector ?? '*';
        delete wireArgs.selector;
      }
      // The signed route identifies a GET that can be recovered by the host.
      // Ordinary navigation cannot spend its recovery.
      if ((operation === 'navigate' || operation === 'submit' && args.action === 'navigate')
        && this.#publicSearchParameter(args.url))
        wireArgs.publicSearchNavigation = true;
      // No path, quota or option to raise it is accepted from the caller.
      // Only this standalone command's socket may append to its local file.
      const original = this.standaloneBrowser && this.attachmentFilePolicy
        && ['attachment-size', 'download-attachment'].includes(operation) && !args.inlineMimeType;
      const available = original || this.standaloneBrowser && operation === 'download-audio'
        ? await attachmentSpace(this.store.directory, STANDALONE_ATTACHMENT_CACHE_BYTES) : undefined;
      if (available < 0 && operation !== 'attachment-size')
        return visualStatus('error', 'attachment_limit_reached', { sessionId: this.sessionId });
      // A size query has no writable destination, even if the remote site
      // responds with an unexpected content type or starts a native download.
      const stream = original && operation === 'download-attachment'
        ? createVisualAttachmentStream(this.store.directory, this.sessionId, available, () => {
          signal?.throwIfAborted();
          if (this.#closed || Date.now() >= this.lease.deadlineAt) throw fault('lease_expired');
        }) : undefined;
      let value;
      try {
        value = await this.#send(wireOperation, wireArgs, signal, original ? { available, stream } : undefined);
        signal?.throwIfAborted();
        if (original && value.downloadSize)
          return visualStatus(value.state, value.reason, { sessionId: this.sessionId, downloadSize: value.downloadSize });
        if (stream && value.state === 'ready' && value.file) {
          if (Object.keys(value).sort().join() !== 'file,state') throw fault('attachment_unsupported');
          if (Object.hasOwn(value.file, 'nativeDownloadId'))
            value.file = await readNativeVisualAttachment(this.#directory, value.file, true, true, stream);
          if (Object.hasOwn(value.file, 'streamedBytes')) {
            if (Object.keys(value.file).length !== 1) throw fault('attachment_unsupported');
            return await stream.finish(value.file.streamedBytes);
          }
        }
      } finally { await stream?.dispose(); }
      // The form guard can refuse any ordinary observation or framed input.
      // Password outcome evidence remains private to the protected screenshot.
      if (value.authenticationDiagnostic !== undefined
        && (value.authenticationDiagnostic !== 'credential_form_visible' && (operation !== 'screenshot' || !this.#browserSecrets)
          || value.state !== 'error'
          || Object.keys(value).sort().join(',') !== 'authenticationDiagnostic,reason,state')) throw fault('invalid_input');
      if (value.documentDiagnostic?.recovery === 'resume_browser') this.#publicSearchFailureSeen = true;
      if (value.state === 'error') return visualStatus('error', value.reason, { sessionId: this.sessionId,
        ...(value.authenticationDiagnostic !== undefined ? { authenticationDiagnostic: value.authenticationDiagnostic } : {}),
        ...(operation === 'download-attachment' && value.attachmentDiagnostic
          && (value.reason === 'navigation_blocked' || this.standaloneBrowser && value.reason === 'attachment_link_required')
          ? { attachmentDiagnostic: validateVisualAttachmentDiagnostic(value.attachmentDiagnostic, value.reason) } : {}),
        ...(operation === 'download-audio' && value.reason === 'attachment_unsupported' && value.audioDiagnostic
          ? { audioDiagnostic: validateVisualAudioDiagnostic(value.audioDiagnostic) } : {}),
        ...(['document_blocked', 'request_not_reviewed'].includes(value.reason) && value.documentDiagnostic
          ? { documentDiagnostic: validateVisualDocumentDiagnostic(value.documentDiagnostic) } : {}),
        ...(value.reason === 'http_document_failure' ? { httpStatus: value.httpStatus, origin: value.origin,
          ...(validVisualErrorPage(value.errorPage) ? { errorPage: value.errorPage } : {}) } : {}) });
      if (value.reason === 'protected_submit_dispatched') {
        // Acknowledging the click leaves ordinary later observations available.
        if (operation !== 'click' || !this.#browserSecrets || value.state !== 'manual_input_required'
          || Object.keys(value).sort().join(',') !== 'reason,state') throw fault('invalid_input');
        return visualStatus(value.state, value.reason, { sessionId: this.sessionId });
      }
      if (value.reason === 'protected_password_ready') {
        if (!['click', 'screenshot'].includes(operation) || !this.#browserSecrets || value.state !== 'manual_input_required'
          || Object.keys(value).sort().join(',') !== 'frameId,reason,state,submitPoint') throw fault('invalid_input');
        return visualStatus(value.state, value.reason, { sessionId: this.sessionId,
          frameId: value.frameId, submitPoint: value.submitPoint });
      }
      // A site dialog can block input without an actual manual handoff. Keep
      // its closed cause in status without flipping the manual/login gate or
      // claiming an outcome for the original click.
      if (value.state === 'manual_input_required') {
        const dialogBlocked = visualSiteDialogInstruction(value.reason);
        if (dialogBlocked && Object.keys(value).sort().join(',') !== 'reason,state') throw fault('invalid_input');
        this.#state = value.state; this.#setupReason = dialogBlocked ? value.reason : 'manual_control_active';
        return visualStatus(value.state, this.#setupReason, { sessionId: this.sessionId });
      }
      if (value.state !== 'ready') throw fault('operation_failed');
      // The skill still owns provider-specific read-back and readiness.
      // Keep navigation and the raw page contents out of the host receipt.
      if (operation === 'resume-browser') return visualStatus('ready', 'none', { sessionId: this.sessionId });
      // A dialog opened during extraction, or an older worker, cannot fulfill
      // the per-command exact read with an ordinary successful observation.
      if (args.expectedDocumentUrl && value.verifiedDocumentUrl !== args.expectedDocumentUrl) return visualStatus('error', 'stale_frame', { sessionId: this.sessionId });
      if (args.expectedPageUrl && value.pageVerified !== true) return visualStatus('error', 'stale_frame', { sessionId: this.sessionId });
      if (args.readLinkedItems && !value.linkedItems) return visualStatus('error', 'stale_frame', { sessionId: this.sessionId });
      this.#state = 'ready'; this.#setupReason = undefined;
      // A dialog answer may finish the original coordinate-selected download.
      // This label comes only from the authenticated extension's retained
      // execution, never a model argument. Strip it at the private boundary.
      const completedOperation = value.completedOperation;
      delete value.completedOperation;
      if (completedOperation !== undefined && (!['key', 'click'].includes(operation)
        || !['download-attachment', 'download-audio'].includes(completedOperation)
        || completedOperation === 'download-attachment' && !this.attachmentDownloads
        || completedOperation === 'download-audio' && !this.audioDownloads)) throw fault('invalid_input');
      // An ordinary HTML viewer is an observation, not a downloaded original.
      // Preserve the same strict text/image validators and credential guard;
      // only the file-shaped branch below may mint a local file receipt.
      if ((operation === 'download-attachment' || operation === 'download-audio' || completedOperation)
        && !(value.kind === TEXT_KIND || value.image)) {
        if (this.#closed || Date.now() >= this.lease.deadlineAt) throw fault('lease_expired');
        if (Object.keys(value).sort().join() !== 'file,state') throw fault('attachment_unsupported');
        const audioOnly = (completedOperation || operation) === 'download-audio';
        const allowOpaque = this.attachmentFilePolicy !== null;
        const file = value.file && Object.hasOwn(value.file, 'nativeDownloadId')
          ? await readNativeVisualAttachment(this.#directory, value.file, !audioOnly && this.attachmentDownloads, allowOpaque)
          : value.file;
        // A provider consumes internal export or verification bytes immediately. Its receipt
        // lives in the current launch's private directory, independent of the
        // retained files the user may still need. Both lanes keep the same
        // native content checks and bounded storage.
        const directory = Object.hasOwn(args, 'temporaryMimeType')
          ? this.#directory : this.store.directory;
        const resizePng = pngThumbnail === undefined && svgThumbnail === undefined ? undefined : async (dataBase64, maxEdge) => {
          const rendered = await this.#send(svgThumbnail === undefined ? 'fit-png-image' : 'fit-svg-image', { dataBase64, maxEdge }, signal);
          signal?.throwIfAborted();
          if (this.#closed || Date.now() >= this.lease.deadlineAt) throw fault('lease_expired');
          return rendered;
        };
        return await saveVisualAttachment(directory, file, this.sessionId, { available, audioOnly, allowOpaque,
          inlineMimeType: args.inlineMimeType, temporaryMimeType: args.temporaryMimeType,
          pngThumbnail, svgThumbnail, resizePng });
      }
      if (operation === 'capture-copy-link') {
        const discussion = args.discussionLink === true;
        if (Object.keys(value).sort().join() !== (discussion ? 'discussionId,state,url' : 'state,url')) throw fault('invalid_input');
        return validateVisualCommandResult({ kind: COPIED_REFERENCE_KIND, state: 'ready', reason: 'none',
          sessionId: this.sessionId, url: value.url, ...(discussion && { discussionId: value.discussionId }) }, operation, args);
      }
      if (uploadWithReceipt) {
        // A pre-existing browser dialog may yield a ready observation even
        // when no file input ran. Keep that observation distinct from a
        // chooser acknowledgement and disclose only the frozen byte hashes.
        if (Object.keys(value).sort().join() !== 'fileInputAccepted,state' || value.fileInputAccepted !== true) throw fault('operation_failed');
        return validateVisualCommandResult({ kind: UPLOAD_RECEIPT_KIND, state: 'ready', reason: 'none',
          sessionId: this.sessionId, files: uploadFingerprints }, operation, args);
      }
      const response = { kind: value.kind || VISUAL_RESULT_KIND, sessionId: this.sessionId, reason: 'none', ...value };
      return value.kind === TEXT_KIND ? validateTextResult(response, this.referenceRoutes, operation === 'read-dom') : normalizeBrowserVisualResult(response);
    });
    this.#tail = result.catch(() => {});
    return result.catch(error => {
      const reason = error.code === BROWSER_PROFILE_LIMIT_ERROR ? 'profile_too_large'
        : ['invalid_input', 'navigation_blocked', 'bootstrap_failed', 'lease_expired', 'attachment_unsupported', 'attachment_too_large', 'attachment_limit_reached', 'upload_file_invalid', 'upload_file_changed', 'upload_too_large', 'upload_limit_reached', 'upload_timed_out', 'storage_unavailable', 'authentication_setup_required', 'authentication_mail_busy'].includes(error.code) ? error.code : String(error.code || '').startsWith('VISUAL_STORAGE') ? 'storage_unavailable' : 'operation_failed';
      // Credential validation runs after a successful vault read. An exact
      // recipe mismatch is a recoverable result of this probe, even before
      // Chromium starts. Retaining storage_read here would relabel it as a
      // terminal vault failure and block every later command in this worker.
      if (operation === 'credentials-status' && reason === 'authentication_setup_required')
        this.#startupStage = undefined;
      if (this.#startupStage && reason !== 'lease_expired') {
        // Persist the FIRST startup failure in this same worker. status/wait
        // cannot overwrite it with a generic terminal reason or trigger a new
        // browser. No raw Error, native output or diagnostic log is retained.
        this.#startupDiagnostic ||= visualStartupDiagnostic(this.#startupStage, undefined, error);
      }
      const failureReason = this.#startupDiagnostic && reason !== 'lease_expired'
        ? visualStartupReason(this.#startupDiagnostic) : reason;
      if (this.#state === 'preparing' || this.#startupDiagnostic) { this.#state = 'error'; this.#terminal = failureReason; }
      return visualStatus('error', failureReason, { sessionId: this.sessionId, hasStoredSession: this.#saved,
        ...(operation === 'download-audio' && reason === 'attachment_unsupported' && error.audioDiagnostic
          ? { audioDiagnostic: validateVisualAudioDiagnostic(error.audioDiagnostic) } : {}),
        ...(this.#startupDiagnostic && reason !== 'lease_expired' ? { diagnostic: this.#startupDiagnostic } : {}) });
    });
  }
  close() {
    // Explicit close can overlap expiry or shutdown. Every caller must see
    // the same completed save before it can release the profile owner.
    return this.#closePromise ??= this.#closeProfile();
  }
  async #closeProfile() {
    if (this.#closed) return; this.#closed = true; clearTimeout(this.#deadline); clearInterval(this.#manualCompletionTimer);
    this.#launchAbort.abort();
    this.#mailAttempt?.cancel();
    this.testDiagnostics?.({ stage: 'close_queue' });
    await this.#tail;
    await this.#credentialSetup;
    await this.#authenticationTask;
    // Both native window closure and manual completion now use #tail.
    // Reaching this stage means their original save has already settled.
    this.testDiagnostics?.({ stage: 'close_manual' });
    this.#starting = true;
    try {
      this.testDiagnostics?.({ stage: 'close_browser' });
      await this.#stopBrowser();
      this.testDiagnostics?.({ stage: 'close_snapshot' });
      // Manual completion already tried to save this stopped profile. Retain
      // its original size refusal rather than attempting to publish it again.
      if (this.#terminal === 'profile_too_large') throw browserProfileTooLarge();
      // Only a confirmed native stop may advance the stored login. Preserve
      // the previous durable profile on a crash and tell the closer why
      // this launch's more recent state could not be committed.
      if (this.#terminal === 'browser_process_lost') return visualStatus('error', this.#terminal);
      await this.#saveStopped();
      return visualStatus('closed');
    }
    finally {
      // Failure to flush/stop must not leave this session's browser running.
      // Abort owns only our ChildProcess; it neither kills a PID from disk nor
      // overwrites the last durable auth snapshot with a crash replacement.
      if (this.#child && this.#child.exitCode === null && this.#child.signalCode === null) this.abort();
      clearInterval(this.#heartbeat); this.#sessionCookies = []; this.store.close(); this.#state = 'closed';
      // A failed launch or save still retires its own publication marker.
      // An explicit single-session reservation lasts through the save.
      try { await this.store.cancelPublication?.(); }
      finally { await this.#releaseBrowserSlot(); }
      if (this.#queuedOpen) {
        // Shutdown has already aborted startup. Withdrawal uses its own
        // short filesystem operation and cannot release the active browser.
        await updateVisualAccountQueue(this.store.directory, this.#accountTicket, { cancel: true });
        this.#queuedOpen = undefined;
      }
    }
  }
  abort() {
    this.#closed = true; clearTimeout(this.#deadline); clearInterval(this.#manualCompletionTimer); clearInterval(this.#heartbeat);
    this.#launchAbort.abort();
    this.#mailAttempt?.cancel();
    const child = this.#child; if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    this.#socket?.terminate(); this.#wss?.close(); this.#server?.close(); this.#sessionCookies = []; this.store.close();
  }
}
