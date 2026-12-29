import { validateTextResult, validDomSelector, readableLinkUrl, TEXT_KIND, validEmbeddedTextPath, validExpectedPageUrl, validVisualControlMatch } from './trelio-browser-text.mjs';
import { randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import path from 'node:path';
import { BROWSER_MAIL_REQUEST_KIND, BROWSER_PROFILE_LIMIT_ERROR, BROWSER_PROFILE_LIMIT_MESSAGE, BROWSER_PROFILE_RECOVERY, BrowserSessionError, parseBrowserMailHandle } from './trelio-browser-session.mjs';
import { ProcessDiagnosticError, PROCESS_DIAGNOSTIC_CODES } from './trelio-process-diagnostics.mjs';
import { rememberDiagnosticDetail } from './trelio-diagnostic-observation.mjs';
import { PROTECTED_PASSWORD_FIELD } from './trelio-browser-policy.mjs';
const validVisualFileMimeType = value => typeof value === 'string' && value.length <= 128
  && /^(?:audio\/(?:wav|mpeg|ogg|mp4|aac|flac)|image\/(?:png|jpeg|gif|webp|tiff|bmp)|text\/(?:plain|csv|tab-separated-values|markdown|rtf)|application\/(?:octet-stream|pdf|rtf|zip|epub\+zip|msword|vnd\.ms-(?:excel|powerpoint)|vnd\.openxmlformats-officedocument\.(?:wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)|vnd\.oasis\.opendocument\.(?:text|spreadsheet|presentation)))$/u.test(value);
// Keep path-only validation at the pure MCP boundary; file IO belongs to the
// existing private browser attachment lifecycle, never a model projection.
export function validVisualUploadFiles(files) {
  return Array.isArray(files) && files.length >= 1 && files.length <= 32
    && files.every(file => typeof file === 'string' && file.length <= 4096
      && path.isAbsolute(file) && !/[\x00-\x1f]/u.test(file)
      // Never authenticate to an SMB server or open a device/alternate data
      // stream merely because a model supplied something shaped like a path.
      && (process.platform !== 'win32' || /^[a-z]:[\\/]/iu.test(file)
        && !file.slice(2).includes(':')))
    && new Set(files.map(file => path.resolve(file))).size === files.length;
}

// A browser picture is a binary MCP block, never a base64 string in an ordinary
// text result. This boundary is provider-neutral and accepts no page prose,
// paths, HTML, URLs, headers, selectors or arbitrary structured payloads.
export const VISUAL_RESULT_KIND = 'trelio.visual-browser/v1';
// A standalone profile has one retained-original budget across all suffixes.
// This disk allowance (10 GiB, like the local object cache) never increases
// the memory, decoder, signed provider, audio or WebSocket payload limits.
export const STANDALONE_ATTACHMENT_CACHE_BYTES = 10 * 1024 ** 3;
export const BROWSER_FILE_KIND = 'trelio.browser-file/v1';
export const BROWSER_PNG_DERIVATIVE_KIND = 'trelio.browser-png-file/v1';
export const MAX_VISUAL_THUMBNAIL_EDGE = 2048;
export const UPLOAD_RECEIPT_KIND = 'trelio.browser-upload-receipt/v1';
export const COPIED_REFERENCE_KIND = 'trelio.browser-copied-reference/v1';
export const INLINE_TEXT_KIND = 'trelio.browser-inline-text/v1';
export const MAX_VISUAL_INLINE_TEXT_BYTES = 2 * 1024 * 1024;
export const MAX_VISUAL_PNG_BYTES = 2 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const thumbnailEdge = value => Number.isInteger(value) && value >= 1 && value <= MAX_VISUAL_THUMBNAIL_EDGE;
const states = new Set(['not_configured', 'preparing', 'manual_input_required', 'saved_unverified', 'ready', 'closed', 'error']);
const reasons = new Set(['none', 'manual_control_active', 'stale_frame', 'panel_input_not_dispatched', 'navigation_blocked', 'document_blocked', 'lease_expired', 'operation_failed', 'bootstrap_failed', 'storage_unavailable', 'storage_corrupt', 'profile_too_large', 'session_busy', 'session_queued', 'session_closed', 'browser_process_lost', 'invalid_input', 'http_document_failure', 'request_not_reviewed', 'request_not_ready', 'observation_mode_mismatch', 'tab_limit_reached', 'attachment_unsupported', 'attachment_too_large', 'attachment_link_required', 'attachment_limit_reached']);
// Link preflight uses closed codes: it cannot return a private href, frame
// origin, selector or any claim that a failed navigation executed a click.
for (const reason of ['navigation_download_link', 'navigation_frame_unavailable', 'navigation_link_missing', 'navigation_origin_mismatch']) reasons.add(reason);
reasons.add('select_option_unavailable');
reasons.add('protected_mode');
for (const reason of ['captcha_visible', 'manual_window_not_open', 'keychain_read_pending']) reasons.add(reason);
for (const reason of ['upload_file_invalid', 'upload_file_changed', 'upload_too_large', 'upload_limit_reached', 'upload_control_required', 'upload_timed_out']) reasons.add(reason);
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));

export function validVisualErrorPage(value) {
  return exact(value, ['text', 'offset', 'nextOffset', 'scanLimited'])
    && typeof value.text === 'string' && value.text.length <= 6000 && value.text.isWellFormed()
    && !/[\u0000-\u0009\u000b-\u001f]/u.test(value.text)
    && Number.isInteger(value.offset) && value.offset >= 0 && value.offset <= 100_000
    && typeof value.scanLimited === 'boolean'
    && (value.nextOffset === null || value.text.length > 0
      && value.nextOffset === value.offset + value.text.length && value.nextOffset <= 100_000);
}
for (const reason of ['authentication_required', 'authentication_setup_required', 'authentication_unknown', 'authentication_cancelled', 'authentication_timeout', 'authentication_setup_failed', 'authentication_mail_busy']) reasons.add(reason);
for (const reason of ['protected_submit_dispatched', 'protected_password_ready', 'credential_form_visible']) reasons.add(reason);
for (const reason of ['clipboard_copied', 'clipboard_inserted', 'clipboard_selection_required', 'clipboard_insert_refused', 'clipboard_empty']) reasons.add(reason);
// Only these closed facts may cross the browser boundary. Give callers the
// same recovery instruction regardless of the website or provider skill.
const siteDialogInstructions = new Map([
  ['site_dialog_document_unverified', 'A website dialog opened before this page could be verified for input. If the owner can see this browser window, ask them to review the dialog. Check the original result before repeating any action.'],
  ['site_dialog_unsupported', 'This website dialog cannot be handled by the browser runtime. If the owner can see this browser window, ask them to review the dialog. Check the original result before repeating any action.'],
  ['site_dialog_answer_unverified', 'The browser could not verify the dialog response. Read the original site state once the dialog closes. Do not send the response, click, or save again while its outcome is unknown.'],
]);
export const visualSiteDialogInstruction = reason => siteDialogInstructions.get(reason);
for (const reason of siteDialogInstructions.keys()) reasons.add(reason);

// tools/list has one compact args object for all operations. Publish only
// operation names there and expand the relevant signature on a refusal. The
// same closed list limits the standalone dispatcher: fields for a signed
// skill must never become browser arguments by appearing in the worker ABI.
const point = ['frameId', 'x', 'y'];
const launch = {
  required: ['url'], optional: ['mode'],
  hint: 'Use an absolute HTTP(S) url without credentials, up to 4096 characters. Set mode to normal or protected only at launch. Omit mode for a live browser.',
};
const standaloneCommands = new Map([
  ['navigate', launch],
  ['wait', {}],
  ['status', {}],
  ['screenshot', {}],
  ['read-text', {
    optional: ['query', 'offset', 'includeControls', 'controlQuery', 'controlOffset'],
    hint: 'Use strings up to 120 characters for query and controlQuery. includeControls is boolean. Use integer offset 0–100000 and controlOffset 0–1200 from nextOffset and nextControlsOffset.',
  }],
  ['read-dom', {
    optional: ['selector', 'offset'],
    hint: 'Normal mode only. Use structural CSS (tag, *, #id, .class, space or >) up to 8 parts and 256 characters, without attributes or pseudo-classes. Use integer offset 0–19999. For visible controls use read-text.',
  }],
  ['secret-target', {
    required: ['sessionId', 'frameId', 'url'],
    hint: 'Copy both UUIDs from the same fresh form observation. Use the intended HTTPS origin only, up to 512 characters, without a trailing slash, path, query or fragment. Never supply credentials.',
  }],
  ['click', {
    required: ['frameId'], optional: ['x', 'y', 'name'],
    hint: 'Use integer x and y for a visible control or name for one exact button label from read-text. In a dialog use the displayed coordinates.',
  }],
  ['select-option', {
    required: [...point, 'optionIndex', 'optionLabel'],
    hint: 'Use read-text with includeControls=true. Copy x and y from the select. From the same enabled entry in its options, set optionIndex to index (zero-based integer) and optionLabel to label (exact text, up to 240 characters). Check selected before saving.',
  }],
  ['follow-link', { required: point, hint: 'Target a visible link. Omit the URL.' }],
  ['scroll', {
    required: [...point, 'deltaY'], optional: ['deltaX'],
    hint: 'Use integer deltas from -1600 to 1600. For horizontal scrolling set deltaY to 0.',
  }],
  ['type-text', {
    required: ['frameId', 'text'],
    hint: 'Focus the intended field first. Use a string of 1–4000 characters. For a dialog prompt use one line without control characters. Never type secrets.',
  }],
  ['key', {
    required: ['frameId', 'key'],
    hint: 'Use one of Enter, Tab, Escape, Backspace, Delete, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Home, End, PageUp, PageDown, Control+A, Meta+A, Shift+Tab, Alt+Shift+S or a clipboard shortcut (Control+C, Control+V, Meta+C, Meta+V). In site dialogs use Escape or an offered Enter action. After protected fill, Enter activates a single submit. If unavailable, check read-text and click the intended button once.',
  }],
  ['attachment-size', { required: point, hint: 'Target a visible reusable download link. Reads response headers only. Skip for single-use links and buttons.' }],
  ['download-attachment', { required: point, hint: 'Target the visible download control. Omit URLs and paths.' }],
  ['download-audio', { required: point, hint: 'Target the visible audio player. Omit URLs and paths.' }],
  ['upload-files', {
    required: [...point, 'files'],
    hint: 'Target the visible file chooser. For a single-file control supply one file. Use an array of 1–32 distinct absolute local paths, each up to 4096 characters without control characters. Keep args within 32768 UTF-8 bytes.',
  }],
  ['setup', launch],
  ['show-login', {}],
  ['ready', {}],
  ['close', {}],
  ['list-profiles', { catalogue: true }],
  ['create-profile', {
    catalogue: true, required: ['name'], optional: ['mode'],
    hint: 'Use a nonblank name of up to 120 characters without control characters. Choose normal or protected for mode.',
  }],
]);
export const STANDALONE_BROWSER_OPERATIONS = Object.freeze([...standaloneCommands.keys()]);
export const standaloneBrowserCommand = operation => standaloneCommands.get(operation);

// Project only names from the public catalogue, never an unknown key, a
// supplied value, a path or a site label. A worker refusal can follow frame
// consumption. Only the caller that rejected the input locally can say that
// no browser action was attempted.
const publicArgumentNames = new Set([...standaloneCommands.values()].flatMap(
  ({ required = [], optional = [] }) => [...required, ...optional]));
export function standaloneBrowserUsage(operation, input) {
  const command = standaloneBrowserCommand(operation);
  if (!command) return 'Set operation to one of ' + STANDALONE_BROWSER_OPERATIONS.join(', ')
    + '. Put command fields inside args and the selected profileId at the top level.';
  const { required = [], optional = [], catalogue, hint } = command;
  const parts = [`Use operation "${operation}".`];
  if (input) {
    const supplied = input.args ?? {};
    const missing = required.filter(name => !Object.hasOwn(supplied, name));
    const extra = [...publicArgumentNames].filter(name => Object.hasOwn(supplied, name)
      && !required.includes(name) && !optional.includes(name));
    if (missing.length) parts.push(`Add ${missing.join(', ')} to args.`);
    if (extra.length) parts.push(`Remove ${extra.join(', ')} from args.`);
  }
  if (!required.length && !optional.length) parts.push('Omit args or pass {}.');
  else {
    parts.push('Use only the following fields in args.');
    if (required.length) parts.push(`Required fields are ${required.join(', ')}.`);
    if (optional.length) parts.push(`Optional fields are ${optional.join(', ')}.`);
  }
  if (required.includes('frameId') && operation !== 'secret-target') {
    parts.push('Use the latest unused frameId (UUID) from read-text or screenshot.'
      + (required.includes('x') ? ' Use integer x and y inside that frame.' : ''));
  }
  if (hint) parts.push(hint);
  parts.push(catalogue ? 'Omit profileId.' : 'Keep the selected profileId (saved UUID or "chat") outside args.');
  return parts.join(' ');
}

// The ordinary headless browser can stop observing one site while the chat
// keeps working. Keep these instructions separate from signed skill handling.
const standaloneRecoveryInstructions = new Map([
  ['protected_mode', 'This profile or launch is protected. Omit mode when opening it. Use read-text or screenshot.'],
  ['observation_mode_mismatch', 'Do not switch a live browser. Check the previous outcome and unsaved input. When safe, close and reopen the same profile with the intended mode. Never replay a write.'],
  ['credential_form_visible', 'Keep the current page open. Use the authorized sign-in route if access is needed. For authorized manual sign-in, call setup with the known sign-in URL and the same profileId before asking the user to enter anything. If manual sign-in needs consent, offer to open the login window. Verify any previous submission before repeating it.'],
  ['stale_frame', 'Read the current page with read-text or screenshot. Check any previous submission first. Use the new frameId and refresh any coordinates and option details from that observation. Continue independent work if this step remains blocked.'],
  ['manual_control_active', 'Browser action blocked. If the user took control, leave the window with them. Otherwise check the previous submission with read-text. For device approval keep the page open and read again after confirmation. If sign-in is blocked, offer manual sign-in. Authorized setup with the known sign-in URL and same profileId may restart the step. Continue independent work.'],
  ['protected_submit_dispatched', 'The click was sent. Check the result with read-text in this session. Do not repeat the submission. If blocked, offer manual sign-in and continue independent work.'],
  ['site_dialog_document_unverified', 'A website dialog opened before the page could be verified. Leave that action pending and continue independent work. Verify the original site state before repeating an action.'],
  ['site_dialog_unsupported', 'This website dialog cannot be handled by the browser runtime. Leave that action pending and continue independent work. Verify the original site state before repeating an action.'],
  ['site_dialog_answer_unverified', 'The browser could not verify the dialog response. Continue independent work. Read the original site state after the dialog closes before repeating an action.'],
]);
for (const reason of ['session_closed', 'browser_process_lost', 'lease_expired']) {
  // A restored profile can land on the site's starting page. The agent still
  // needs to find the interrupted step and reconcile any previous submission.
  standaloneRecoveryInstructions.set(reason, [
    'Reopen the intended page with navigate in the same profile when the page address is known.',
    'Read the page to check whether the interrupted step is still open.',
    'If the site opens at a starting page, return to that step within the user’s existing authorization.',
    'Verify the outcome of any previous submission before repeating it.',
    'If you cannot resume, report the observed blocker at that step and continue independent work.',
  ].join(' '));
}
const fail = () => { const error = new Error('VISUAL_RESULT_INVALID'); error.code = 'VISUAL_RESULT_INVALID'; throw error; };

/** Audio refusal evidence is deliberately content-free. A closed stage and
 * format family distinguish transport/MIME/container refusals without copying
 * a response header, source URL, bytes, filename or native exception to MCP.
 * This describes the observed refusal only; it grants no download/input retry.
 */
export function validateVisualAudioDiagnostic(value) {
  if (!exact(value, ['stage', 'code', 'format', 'httpStatus', 'detail', 'declaredFormat'])
    || !['audio_response', 'audio_blob', 'audio_container'].includes(value.stage)
    || !['unsupported_status', 'invalid_headers', 'unsupported_mime', 'invalid_body', 'unsupported_container'].includes(value.code)
    || value.format !== undefined && !['wav', 'mpeg', 'ogg', 'mp4', 'aac', 'flac', 'webm', 'ebml', 'amr', '3gpp', 'other'].includes(value.format)
    || value.httpStatus !== undefined && (!Number.isInteger(value.httpStatus) || value.httpStatus < 100 || value.httpStatus > 599)
    || (value.code === 'unsupported_status' ? value.stage !== 'audio_response' || value.httpStatus === undefined || value.format !== undefined : value.httpStatus !== undefined)
    || (value.code === 'unsupported_container' ? value.stage !== 'audio_container' || value.format === undefined : value.stage === 'audio_container')
    || (value.code === 'unsupported_mime' ? value.format === undefined : value.format !== undefined && value.code !== 'unsupported_container')
    || value.detail !== undefined && (value.stage !== 'audio_container' || !['container_structure', 'mime_mismatch', 'box_bounds', 'box_count', 'box_depth', 'ftyp_header', 'video_track_present', 'audio_track_missing', 'media_data_missing'].includes(value.detail))
    || value.detail !== undefined && !['container_structure', 'mime_mismatch'].includes(value.detail) && value.format !== 'mp4'
    || value.declaredFormat !== undefined && (value.detail !== 'mime_mismatch' || !['wav', 'mpeg', 'ogg', 'mp4', 'aac', 'flac', 'other'].includes(value.declaredFormat))
    || value.detail === 'mime_mismatch' && value.declaredFormat === undefined) fail();
  return { ...value };
}

// Preserve stage-only results from an older worker. A newer worker may give
// its closed reason and, only for origin policy, a digest of the origin alone.
const attachmentRuleRefusals = ['url_too_long', 'regex_unsupported'];
const attachmentRefusalsByStage = {
  initial_url: attachmentRuleRefusals,
  redirect: ['invalid_location', 'invalid_destination', 'request_not_allowed',
    'redirect_limit_reached', 'origin_not_allowed', ...attachmentRuleRefusals],
  response_url: ['request_not_allowed', 'response_not_allowed', 'address_mismatch',
    'navigation_unconfirmed', 'navigation_replaced', 'request_unconfirmed', 'navigation_source',
    'request_replaced', 'request_initiator', 'request_address', 'non_http_response'],
};
// A click can end without a verified file destination. Keep those stages
// separate from URL-policy refusals. Even a digest or an otherwise valid
// redirect code would misattribute that outcome to a particular destination.
const attachmentClickStages = new Set([
  'button_no_destination', 'button_no_press', 'popup_unmatched', 'popup_unconfirmed', 'source_navigated',
  'popup_no_address', 'popup_no_gesture', 'popup_activation_missing', 'popup_origin_mismatch', 'popup_no_relay',
]);
export function validateVisualAttachmentDiagnostic(value, reason = 'navigation_blocked') {
  if (reason === 'attachment_link_required') {
    if (!exact(value, ['stage']) || !attachmentClickStages.has(value.stage)) fail();
    return { stage: value.stage };
  }
  if (reason !== 'navigation_blocked' || !exact(value, ['stage', 'code', 'originSha256'])
    || typeof value.stage !== 'string' || !Object.hasOwn(attachmentRefusalsByStage, value.stage)
    || value.code !== undefined && !attachmentRefusalsByStage[value.stage].includes(value.code)
    || value.originSha256 !== undefined && (value.code !== 'origin_not_allowed'
      || typeof value.originSha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(value.originSha256))) fail();
  return { ...value };
}

// A document refusal separates failed native operations from a rejected
// response or renderer. No registered stage can change the original refusal.
export function validateVisualDocumentDiagnostic(value) {
  if (!exact(value, ['stage', 'frame', 'httpStatus', 'networkError', 'resolution', 'failure', 'recovery'])) fail();
  if (value.stage === 'response_rejected') {
    if (!['main', 'unresolved'].includes(value.frame)
      || value.httpStatus !== undefined && (!Number.isInteger(value.httpStatus) || value.httpStatus < 200 || value.httpStatus > 599)
      || value.networkError !== undefined && value.networkError !== true
      || value.recovery !== undefined && (value.recovery !== 'resume_browser'
        || value.frame !== 'main' || value.networkError !== true || value.httpStatus !== undefined)
      || value.resolution !== undefined || value.failure !== undefined) fail();
  } else if (value.stage === 'response_interception') {
    // Older worker results and unidentified interception failures only carry
    // the stage. A native command refusal adds this complete closed tuple.
    if (Object.keys(value).length !== 1
      && (Object.keys(value).length !== 4 || !['main', 'child', 'unresolved'].includes(value.frame)
        || !['block', 'continue'].includes(value.resolution) || !['request_retired', 'unknown'].includes(value.failure))) fail();
  } else if (!['session_rules', 'renderer_focus', 'browser_error_page', 'rendered_mime'].includes(value.stage)
    || Object.keys(value).length !== 1) fail();
  return { ...value };
}

// Startup diagnostics are a CLOSED protocol, not a redacted exception dump.
// Keep this beside the existing result validator so the detached worker, its
// private HTTP client and MCP all enforce exactly the same disclosure boundary.
// A stage records where a failure was observed; it never proves its root cause
// or authorizes another launch, credential input, installation or ACL repair.
const startupStages = new Set(['owner_read', 'owner_prepare', 'owner_publish', 'control_server', 'control_listen', 'worker_node', 'worker_spawn',
  'worker_request', 'dependencies', 'dependency_install', 'dependency_load', 'storage_read', 'storage_prepare',
  'profile_restore', 'profile_prepare', 'extension_prepare', 'browser_install', 'browser_spawn',
  'extension_connect', 'extension_policy', 'extension_auth', 'extension_window']);
const startupCodes = new Set(['startup_failed', 'node_unavailable', 'npm_unavailable', 'dependency_install_failed', 'dependency_load_failed',
  'storage_unavailable', 'storage_corrupt', 'profile_too_large', 'browser_install_failed', 'browser_spawn_failed', 'browser_exited',
  'extension_not_connected', 'extension_not_ready', 'extension_bootstrap_failed', 'worker_unavailable', 'profile_path_too_long']);
const startupExtensionTransports = new Set(['upgrade_unobserved', 'upgrade_authenticated', 'connected', 'closed']);
const startupCauses = new Set(['EACCES', 'EPERM', 'ENOENT', 'EIO', 'EBUSY', 'ENOSPC', 'ENOTDIR', 'EEXIST',
  'ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'ERR_DLOPEN_FAILED', 'ABORT_ERR']);
const startupSignals = new Set(['SIGKILL', 'SIGTERM', 'SIGTRAP', 'SIGABRT', 'SIGSEGV']);

export function validateVisualStartupDiagnostic(value) {
  if (!exact(value, ['stage', 'code', 'failureCode', 'causeCode', 'exitCode', 'signal', 'extensionTransport']) || !startupStages.has(value.stage)
    || !startupCodes.has(value.code) || value.causeCode !== undefined && !startupCauses.has(value.causeCode)
    || value.failureCode !== undefined && !PROCESS_DIAGNOSTIC_CODES.includes(value.failureCode)
    || value.exitCode !== undefined && (!Number.isSafeInteger(value.exitCode) || value.exitCode < -2147483648 || value.exitCode > 4294967295)
    || value.signal !== undefined && !startupSignals.has(value.signal)
    || value.code === 'profile_path_too_long' && value.stage !== 'profile_prepare'
    || value.extensionTransport !== undefined && (value.stage !== 'extension_connect'
      || !['extension_not_connected', 'extension_not_ready'].includes(value.code)
      || !startupExtensionTransports.has(value.extensionTransport))) fail();
  return { ...value };
}

const startupStageCodes = { worker_node: 'node_unavailable', worker_request: 'worker_unavailable',
  dependency_install: 'dependency_install_failed', dependency_load: 'dependency_load_failed',
  storage_read: 'storage_unavailable', storage_prepare: 'storage_unavailable', browser_install: 'browser_install_failed',
  browser_spawn: 'browser_spawn_failed', extension_connect: 'extension_not_connected' };

export function visualStartupDiagnostic(stage, code = startupStageCodes[stage] || 'startup_failed', error) {
  // An inner host phase is more precise than the surrounding dependency or
  // worker phase. Only errors created by this module can carry that provenance;
  // an arbitrary object with a `diagnostic` property is never trusted.
  if (error instanceof VisualStartupError) return validateVisualStartupDiagnostic(error.diagnostic);
  // Discovery can fail before an installer child exists, so an absent exitCode
  // is not an npm install failure. Preserve this genuine host-owned refusal as
  // a closed cause; never infer it from stderr, exception prose or a lookalike.
  if (stage === 'dependency_install' && error instanceof BrowserSessionError && error.code === 'BROWSER_SESSION_NPM_REQUIRED') code = 'npm_unavailable';
  else if (error?.code === 'VISUAL_STORAGE_CORRUPT') code = 'storage_corrupt';
  else if (error?.code === BROWSER_PROFILE_LIMIT_ERROR) code = 'profile_too_large';
  else if (['VISUAL_STORAGE_UNAVAILABLE', 'VISUAL_STORAGE_UNSAFE'].includes(error?.code)) code = 'storage_unavailable';
  return validateVisualStartupDiagnostic({ stage, code,
    ...(startupCauses.has(error?.code) ? { causeCode: error.code } : {}),
    // Native ACL/DPAPI already has a typed, closed cause. Preserve that evidence
    // without its human message/details or accepting a lookalike plain Error.
    ...(error instanceof ProcessDiagnosticError && PROCESS_DIAGNOSTIC_CODES.includes(error.diagnosticCode)
      ? { failureCode: error.diagnosticCode,
        ...(startupCauses.has(error.details?.causeCode) ? { causeCode: error.details.causeCode } : {}) } : {}) });
}

class VisualStartupError extends Error {
  constructor(diagnostic) { super('VISUAL_STARTUP_FAILED'); this.diagnostic = validateVisualStartupDiagnostic(diagnostic); }
}

export const visualStartupFault = diagnostic => new VisualStartupError(diagnostic);
export const visualStartupReason = diagnostic => diagnostic.code === 'profile_too_large' ? diagnostic.code
  : ['storage_corrupt', 'storage_unavailable'].includes(diagnostic.code) ? 'storage_unavailable'
    : ['node_unavailable', 'npm_unavailable', 'dependency_install_failed', 'dependency_load_failed', 'browser_install_failed',
      'browser_spawn_failed', 'browser_exited', 'extension_not_connected', 'extension_not_ready', 'extension_bootstrap_failed', 'profile_path_too_long'].includes(diagnostic.code)
      ? 'bootstrap_failed' : 'operation_failed';

export async function visualStartupPhase(stage, action, code = 'startup_failed') {
  try { return await action(); }
  catch (error) { throw new VisualStartupError(visualStartupDiagnostic(stage, code, error)); }
}

function validatePng(bytes, discardBrowserColorProfile = false) {
  // Accept the raster/color chunks Chromium emits, not arbitrary PNG text,
  // EXIF, embedded files or appended bytes. The MCP boundary never treats a
  // header plus arbitrary source text as an image. CRCs also reject truncation.
  let offset = 8, data = false, ended = false, chunks = 0, palette = false, colorProfile = false;
  const retained = discardBrowserColorProfile ? [bytes.subarray(0, 8)] : null;
  while (offset < bytes.length && ++chunks <= 4096) {
    if (offset + 12 > bytes.length) fail();
    const length = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8);
    const discard = discardBrowserColorProfile && type === 'iCCP';
    if (length > bytes.length - offset - 12 || (!discard && !['IHDR', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'cHRM', 'pHYs', 'PLTE', 'tRNS'].includes(type))) fail();
    if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== bytes.readUInt32BE(offset + 8 + length)) fail();
    if (chunks === 1 ? type !== 'IHDR' || length !== 13 : type === 'IHDR') fail();
    if (discard) {
      // Chromium may tag its own screenshot with the display's ICC profile.
      // It is ancillary metadata, not raster data. Discard the bounded chunk
      // without decompressing, logging or exposing its name/profile bytes.
      // Do not admit iCCP at ordinary MCP/provider validation boundaries:
      // only the owned browser capture path may perform this normalization.
      const profile = bytes.subarray(offset + 8, offset + 8 + length);
      const nameEnd = profile.indexOf(0);
      if (colorProfile || data || palette || length > 64 * 1024 || nameEnd < 1 || nameEnd > 79
        || nameEnd + 2 >= profile.length || profile[nameEnd + 1] !== 0
        || profile.subarray(0, nameEnd).some(value => value < 32 || (value > 126 && value < 161))) fail();
      colorProfile = true;
    }
    if (type === 'PLTE') palette = true;
    if (type === 'IDAT') data = true;
    if (type === 'IEND') { if (length || !data) fail(); ended = true; }
    if (retained && !discard) retained.push(bytes.subarray(offset, offset + 12 + length));
    offset += 12 + length;
    if (ended) break;
  }
  if (!ended || offset !== bytes.length) fail();
  // Validate every chunk and the complete original container before returning
  // any replacement. CRCs and raster bytes are preserved byte for byte; text,
  // EXIF, unknown chunks, trailing bytes and malformed profile framing fail.
  return colorProfile ? Buffer.concat(retained) : bytes;
}

// Rendered bytes can be retained as a file, but cannot carry ancillary text,
// appended content, or dimensions that differ from the worker's result.
export function normalizeVisualThumbnailPng(bytes, width, height) {
  if (!thumbnailEdge(width) || !thumbnailEdge(height) || bytes.length < 33
    || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
    || bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height) fail();
  return validatePng(bytes, true);
}

function validateResult(value, discardBrowserColorProfile) {
  if (!exact(value, ['kind', 'state', 'reason', 'sessionId', 'frameId', 'width', 'height', 'scroll', 'image', 'hasStoredSession', 'httpStatus', 'origin', 'errorPage', 'diagnostic', 'audioDiagnostic', 'documentDiagnostic', 'attachmentDiagnostic', 'downloadSize', 'submitPoint', 'authenticationDiagnostic', 'manualWindowPresentation', 'queuePosition']) || value.kind !== VISUAL_RESULT_KIND || !states.has(value.state) || !reasons.has(value.reason)) fail();
  // Only a waiting worker can disclose its own one-based place. Never
  // include another owner, command, profile or form in this receipt.
  if ((value.reason === 'session_queued' || value.queuePosition !== undefined)
    && (value.state !== 'preparing' || value.reason !== 'session_queued'
      || !Number.isSafeInteger(value.queuePosition) || value.queuePosition < 1
      || !uuid.test(value.sessionId ?? '')
      || Object.keys(value).sort().join() !== 'kind,queuePosition,reason,sessionId,state')) fail();
  // The host can report the outcome of an explicit handoff without returning
  // window identifiers or page content alongside the protected form.
  if (value.manualWindowPresentation !== undefined && (value.state !== 'manual_input_required' || value.reason !== 'none'
    || !uuid.test(value.sessionId ?? '') || !['focused', 'attention_requested'].includes(value.manualWindowPresentation)
    || !exact(value, ['kind', 'state', 'reason', 'sessionId', 'hasStoredSession', 'manualWindowPresentation']))) fail();
  // Clipboard replies carry only a receipt. A screenshot could disclose the
  // text even if no value was serialized as a field.
  if (value.reason.startsWith('clipboard_') && (!uuid.test(value.sessionId ?? '')
    || Object.keys(value).sort().join(',') !== 'kind,reason,sessionId,state'
    || value.state !== (['clipboard_copied', 'clipboard_inserted'].includes(value.reason) ? 'ready' : 'error'))) fail();
  if (siteDialogInstructions.has(value.reason) && (value.state !== 'manual_input_required' || !uuid.test(value.sessionId ?? '')
    || !exact(value, ['kind', 'state', 'reason', 'sessionId', 'hasStoredSession']))) fail();
  if (value.reason === 'keychain_read_pending' && (value.state !== 'preparing' || !uuid.test(value.sessionId ?? '')
    || !exact(value, ['kind', 'state', 'reason', 'sessionId']))) fail();
  if (value.reason === 'captcha_visible' && (value.state !== 'manual_input_required' || !uuid.test(value.sessionId ?? '')
    || !exact(value, ['kind', 'state', 'reason', 'sessionId', 'hasStoredSession']))) fail();
  if (value.reason === 'protected_submit_dispatched' && (value.state !== 'manual_input_required'
    || !uuid.test(value.sessionId) || Object.keys(value).sort().join(',') !== 'kind,reason,sessionId,state')) fail();
  // A protected page is a refusal receipt, never a partial browser frame.
  if (value.reason === 'credential_form_visible' && (value.state !== 'error'
    || !uuid.test(value.sessionId ?? '') || Object.keys(value).sort().join(',') !== 'kind,reason,sessionId,state')) fail();
  if (value.reason === 'protected_password_ready') {
    if (value.state !== 'manual_input_required' || !uuid.test(value.sessionId ?? '') || !uuid.test(value.frameId ?? '')
      || Object.keys(value).sort().join(',') !== 'frameId,kind,reason,sessionId,state,submitPoint'
      || !exact(value.submitPoint, ['x', 'y'])
      || ![value.submitPoint.x, value.submitPoint.y].every(point => Number.isInteger(point) && point >= 0 && point <= 8192)) fail();
    return value;
  }
  if (value.submitPoint !== undefined) fail();
  if (value.authenticationDiagnostic !== undefined && (value.state !== 'error' || value.reason !== 'manual_control_active'
    || !uuid.test(value.sessionId ?? '')
    || Object.keys(value).sort().join(',') !== 'authenticationDiagnostic,kind,reason,sessionId,state'
    || !['credential_form_visible', 'password_form_visible', 'verification_code_visible'].includes(value.authenticationDiagnostic))) fail();
  // Missing Content-Length is a legitimate unknown. A stopped transfer
  // reports a measured lower bound separately, never as the full file size.
  if (value.downloadSize !== undefined) {
    const info = value.downloadSize;
    if (!exact(value, ['kind', 'state', 'reason', 'sessionId', 'downloadSize']) || !uuid.test(value.sessionId)
      || !(value.state === 'ready' && value.reason === 'none'
        || value.state === 'error' && ['attachment_too_large', 'attachment_limit_reached'].includes(value.reason))
      || !exact(info, ['sizeBytes', 'limitBytes', 'receivedBytes'])
      || !(info.sizeBytes === null || Number.isSafeInteger(info.sizeBytes) && info.sizeBytes >= 0)
      || !Number.isSafeInteger(info.limitBytes) || info.limitBytes < 0 || info.limitBytes > STANDALONE_ATTACHMENT_CACHE_BYTES
      || info.receivedBytes !== undefined && (value.state !== 'error'
        || !Number.isSafeInteger(info.receivedBytes) || info.receivedBytes < 0)) fail();
    return value;
  }
  if (value.attachmentDiagnostic !== undefined) {
    if (value.state !== 'error') fail();
    validateVisualAttachmentDiagnostic(value.attachmentDiagnostic, value.reason);
  }
  if (value.documentDiagnostic !== undefined) {
    if (value.state !== 'error' || !['document_blocked', 'request_not_reviewed'].includes(value.reason)) fail();
    const document = validateVisualDocumentDiagnostic(value.documentDiagnostic);
    if (value.reason === 'request_not_reviewed'
      && (document.stage !== 'response_rejected' || document.frame !== 'main' || !document.networkError || document.httpStatus !== undefined)) fail();
  }
  if (value.audioDiagnostic !== undefined) {
    if (value.state !== 'error' || value.reason !== 'attachment_unsupported' || value.diagnostic !== undefined) fail();
    validateVisualAudioDiagnostic(value.audioDiagnostic);
  }
  if (value.diagnostic !== undefined) {
    if (value.state !== 'error' || !['operation_failed', 'bootstrap_failed', 'storage_unavailable', 'storage_corrupt', 'profile_too_large', 'browser_process_lost'].includes(value.reason)) fail();
    validateVisualStartupDiagnostic(value.diagnostic);
  }
  if (value.reason === 'http_document_failure') {
    let url;
    try { url = new URL(value.origin); } catch { fail(); }
    if (value.state !== 'error' || !Number.isInteger(value.httpStatus) || value.httpStatus < 400 || value.httpStatus > 599 || url.protocol !== 'https:' || url.origin !== value.origin || url.username || url.password || url.port) fail();
    if (value.errorPage !== undefined && !validVisualErrorPage(value.errorPage)) fail();
  } else if (value.httpStatus !== undefined || value.origin !== undefined || value.errorPage !== undefined) fail();
  if (value.sessionId !== undefined && !uuid.test(value.sessionId)) fail();
  if (value.hasStoredSession !== undefined && typeof value.hasStoredSession !== 'boolean') fail();
  const hasImage = value.image !== undefined;
  if (hasImage) {
    if (value.state !== 'ready' || value.reason !== 'none' || !uuid.test(value.frameId) || !Number.isInteger(value.width) || !Number.isInteger(value.height) || value.width < 320 || value.width > 1920 || value.height < 240 || value.height > 1440) fail();
    if (!exact(value.scroll, ['up', 'down', 'left', 'right']) || ['up', 'down', 'left', 'right'].some(key => typeof value.scroll[key] !== 'boolean')) fail();
    if (!exact(value.image, ['mimeType', 'data']) || value.image.mimeType !== 'image/png' || typeof value.image.data !== 'string' || value.image.data.length > Math.ceil(MAX_VISUAL_PNG_BYTES / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value.image.data)) fail();
    const bytes = Buffer.from(value.image.data, 'base64');
    if (bytes.length < 33 || bytes.length > MAX_VISUAL_PNG_BYTES || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || bytes.toString('ascii', 12, 16) !== 'IHDR' || bytes.readUInt32BE(16) !== value.width || bytes.readUInt32BE(20) !== value.height) fail();
    const normalized = validatePng(bytes, discardBrowserColorProfile);
    if (normalized !== bytes) return { ...value, image: { ...value.image, data: normalized.toString('base64') } };
  } else if (['frameId', 'width', 'height', 'scroll'].some(key => value[key] !== undefined)) fail();
  return value;
}

// The authenticated worker and its requesting skill may exchange the original
// CSV in memory. The public MCP validator never accepts this private envelope.
export function validateVisualCommandResult(value, operation, args) {
  if (value?.downloadSize && operation !== 'attachment-size' && operation !== 'download-attachment') fail();
  if (operation === 'attachment-size' && value?.state === 'ready' && !value.downloadSize) fail();
  if (operation === 'read-dom' && value?.kind === TEXT_KIND) return validateTextResult(value, undefined, true);
  if (value?.authenticationDiagnostic !== undefined
    && value.authenticationDiagnostic !== 'credential_form_visible' && operation !== 'screenshot') fail();
  if (value?.kind === COPIED_REFERENCE_KIND) {
    const discussion = args?.discussionLink === true;
    if (operation !== 'capture-copy-link' || !exact(value, ['kind', 'state', 'reason', 'sessionId', 'url', ...(discussion ? ['discussionId'] : [])])
      || value.state !== 'ready' || value.reason !== 'none' || !uuid.test(value.sessionId)
      || typeof value.url !== 'string' || value.url.length > 512 || !value.url.startsWith('https://')
      || /[?#]/u.test(value.url) || readableLinkUrl(value.url) !== value.url
      || discussion && (typeof value.discussionId !== 'string' || !/^[A-Za-z0-9_-]{1,180}$/u.test(value.discussionId))) fail();
    return value;
  }
  if (value?.kind === UPLOAD_RECEIPT_KIND) {
    if (operation !== 'upload-files-with-receipt'
      || !exact(value, ['kind', 'state', 'reason', 'sessionId', 'files'])
      || value.state !== 'ready' || value.reason !== 'none' || !uuid.test(value.sessionId)
      || !Array.isArray(value.files) || value.files.length !== args?.files?.length
      || !value.files.length || value.files.length > 32
      || value.files.some(file => !exact(file, ['sizeBytes', 'sha256'])
        || !Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 0
        || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(file.sha256))) fail();
    return value;
  }
  const png = operation === 'download-attachment' && thumbnailEdge(args?.pngThumbnail);
  const svg = operation === 'download-attachment' && thumbnailEdge(args?.svgThumbnail);
  if (value?.kind === BROWSER_PNG_DERIVATIVE_KIND) {
    const edge = Math.max(value.width, value.height);
    if (png ? edge > args.pngThumbnail : !svg || edge !== args.svgThumbnail) fail();
    return validateVisualResult(value);
  }
  const inline = operation === 'download-attachment' && args?.inlineMimeType === 'text/csv';
  if (value?.kind !== INLINE_TEXT_KIND) {
    if ((inline || png || svg) && value?.kind === BROWSER_FILE_KIND) fail();
    return validateVisualResult(value);
  }
  if (!inline || !exact(value, ['kind', 'state', 'reason', 'sessionId', 'mimeType', 'text'])
    || value.state !== 'ready' || value.reason !== 'none' || !uuid.test(value.sessionId)
    || value.mimeType !== 'text/csv' || typeof value.text !== 'string'
    || Buffer.byteLength(value.text) > MAX_VISUAL_INLINE_TEXT_BYTES
    || Buffer.byteLength(JSON.stringify(value)) > 3 * 1024 * 1024) fail();
  return value;
}

export function validateVisualResult(value) {
  if (value?.kind === BROWSER_MAIL_REQUEST_KIND) {
    if (!exact(value, ['kind', 'state', 'handle', 'expiresAt', 'authenticated', 'acknowledgement'])
      || !['waiting', 'finished'].includes(value.state) || !Number.isSafeInteger(value.expiresAt)
      || typeof value.authenticated !== 'boolean' || !['none', 'pending', 'complete', 'unknown'].includes(value.acknowledgement)) fail();
    try { parseBrowserMailHandle(value.handle); } catch { fail(); }
    return value;
  }
  const derivative = value?.kind === BROWSER_PNG_DERIVATIVE_KIND;
  if (value?.kind === BROWSER_FILE_KIND || derivative) {
    const fields = ['kind', 'state', 'reason', 'sessionId', 'filePath', 'sizeBytes', 'sha256', 'mimeType', 'expiresAt'];
    if (derivative) fields.push('sourceSha256', 'width', 'height');
    if (!exact(value, fields) || value.state !== 'ready' || value.reason !== 'none' || !uuid.test(value.sessionId)
      || typeof value.filePath !== 'string' || value.filePath.length > 4096 || !path.isAbsolute(value.filePath) || /[\x00-\x1f]/u.test(value.filePath)
      || !Number.isInteger(value.sizeBytes) || value.sizeBytes < 0 || (value.sizeBytes === 0 && !['text/csv', 'text/tab-separated-values', 'text/markdown', 'application/octet-stream'].includes(value.mimeType))
      || value.sizeBytes > (value.mimeType === 'application/octet-stream' ? STANDALONE_ATTACHMENT_CACHE_BYTES : 20 * 1024 * 1024) || !/^[0-9a-f]{64}$/u.test(value.sha256)
      || !validVisualFileMimeType(value.mimeType)
      || derivative && (value.mimeType !== 'image/png' || typeof value.sourceSha256 !== 'string'
        || typeof value.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(value.sourceSha256)
        || !thumbnailEdge(value.width) || !thumbnailEdge(value.height))
      || !Number.isSafeInteger(value.expiresAt)) fail();
    return value;
  }
  return value?.kind === TEXT_KIND ? validateTextResult(value) : validateResult(value, false);
}

/** Normalize only a host-owned raster capture, before it enters the private
 * worker HTTP transport and ordinary strict MCP validation. No website code,
 * metadata text or color-profile payload crosses the image-only boundary.
 * Removing the ancillary ICC tag leaves raster samples unchanged; consumers
 * render them in their default color space rather than receiving the profile.
 */
export function normalizeBrowserVisualResult(value) { return validateResult(value, true); }

export function visualStatus(state, reason = 'none', extra = {}) {
  return validateVisualResult({ kind: VISUAL_RESULT_KIND, state, reason, ...extra });
}

export function visualFrame({ sessionId, width, height, scroll, png }) {
  return validateVisualResult({ kind: VISUAL_RESULT_KIND, state: 'ready', reason: 'none', sessionId, frameId: randomUUID(), width, height, scroll, image: { mimeType: 'image/png', data: Buffer.from(png).toString('base64') } });
}

// The host has already validated the visual protocol here. Annotate only
// the receipt object, before MCP text/image projection. A remote tool can
// return identical JSON but cannot create this process-local association.
// Never copy URLs, frame IDs, hashes, instructions or the worker payload.
export function visualRefusalEvidence(metadata) {
  const { diagnostic, documentDiagnostic, audioDiagnostic, attachmentDiagnostic } = metadata;
  const keep = (stage, reason) => ({ kind: 'visual', stage, reason });
  if (diagnostic) return keep('visual_startup', diagnostic.causeCode ?? diagnostic.signal ?? diagnostic.code);
  if (audioDiagnostic) return keep('visual_audio', audioDiagnostic.code);
  if (attachmentDiagnostic) return keep('visual_attachment', attachmentDiagnostic.code
    ?? (attachmentClickStages.has(attachmentDiagnostic.stage) ? attachmentDiagnostic.stage : metadata.reason));
  if (documentDiagnostic) {
    const { stage, failure, networkError } = documentDiagnostic;
    return keep('visual_document', networkError ? 'network_error' : failure
      ?? (stage === 'response_interception' ? 'unknown' : stage));
  }
  // Validation ties this status to the failed HTTPS document. Neither its
  // origin nor the error page may be copied to the diagnostic journal.
  if (metadata.reason === 'http_document_failure') return {
    kind: 'visual_http', stage: 'visual_result', reason: metadata.reason, httpStatus: metadata.httpStatus,
  };
  return keep('visual_result', metadata.reason === 'none' ? 'unknown' : metadata.reason);
}

export function visualMcpResult(value, { standaloneOperation, standaloneMode } = {}) {
  if (standaloneOperation === 'read-dom' && standaloneMode === 'normal')
    validateVisualCommandResult(value, standaloneOperation);
  else validateVisualResult(value);
  const { image, kind, ...metadata } = value;
  if (standaloneMode) metadata.mode = standaloneMode;
  if (value.reason === 'profile_too_large') metadata.message = BROWSER_PROFILE_LIMIT_MESSAGE;
  if (metadata.credentialContentOmitted === true) {
    metadata.instruction = 'This observation includes the form and its controls. Protected field values are omitted. Use the visible controls and the authorized sign-in flow.';
  }
  if (metadata.authenticationDiagnostic === 'credential_form_visible') {
    // Programmatic adapters still receive manual_control_active. Present the
    // proven cause here so the agent does not wait for a handoff that never ran.
    metadata.reason = metadata.authenticationDiagnostic;
    delete metadata.authenticationDiagnostic;
    metadata.instruction = 'A protected sign-in form is visible. Use the skill’s authorized sign-in flow if access is needed. Verify any previous submission in the same site before repeating it.';
  }
  // Give the caller the fixed field mapping while this observation is live.
  // The native grant still owns the intended origin and credential delivery.
  if (value.reason === 'protected_password_ready') {
    metadata.passwordFields = [PROTECTED_PASSWORD_FIELD];
    metadata.instruction = 'After verifying the intended form origin, promptly copy passwordFields unchanged into steps[0].fields of secret_browser_prepare for this observation.';
  }
  // An older worker can report the same generic refusal for a protected form
  // and a real manual handoff. Preserve that uncertainty in the instruction.
  let standaloneInstruction;
  if (standaloneOperation) {
    standaloneInstruction = standaloneRecoveryInstructions.get(metadata.reason);
    // A masked headless document can reject input with the very same
    // reason. Only the manual state warrants resuming a human handoff.
    if (metadata.state === 'manual_input_required' && metadata.reason === 'manual_control_active') {
      standaloneInstruction = 'Leave manual input with the user. Use show-login to present the existing window if needed. After confirmation call ready, then read-text with the same profileId to verify sign-in. Continue independent work.';
    }
    if (metadata.downloadSize) standaloneInstruction = value.state === 'ready'
      ? 'Show the size before downloading. null sizeBytes means unknown. No file was saved. Use a fresh frame for download-attachment.'
      : 'Report the size and available limit in bytes. receivedBytes is only a lower bound. Do not retry the same full transfer.';
    // Invalid coordinates, unsupported keys and changed options can be
    // detected inside Chromium only. Preserve the native code and metadata.
    if (['invalid_input', 'select_option_unavailable', 'navigation_link_missing', 'attachment_link_required',
      'upload_control_required', 'upload_file_invalid'].includes(metadata.reason)
      || metadata.reason === 'navigation_blocked' && ['navigate', 'setup'].includes(standaloneOperation)) {
      standaloneInstruction = standaloneBrowserUsage(standaloneOperation)
        + ' Check the current state and any prior submission before another action. Never replay an uncertain write.';
    }
    // Deliver mode-specific help on launch, where the model learns which
    // operations are available, instead of repeating it on every tool list.
    if (standaloneOperation === 'navigate' && metadata.state === 'preparing' && standaloneMode) {
      standaloneInstruction = 'Call wait with the same profileId. Navigate is headless. Use read-text or screenshot for frameId. For select-option use frameId, x, y and both optionIndex and optionLabel from the same option in read-text. Upload absolute paths.'
        + (standaloneMode === 'normal'
          ? ' Use read-text for rendered documents including JSON. read-dom accepts an optional CSS selector (tag, #id, .class, descendant or >) and offset. Never replay writes.'
          : ' This launch is visual only.');
    }
    // The headless browser did not hand its window to anyone. Its legacy
    // worker dialog state is an action refusal at the ordinary MCP boundary.
    if (siteDialogInstructions.has(value.reason)) metadata.state = 'error';
    if (metadata.reason === 'credential_form_visible' && standaloneOperation !== 'read-text') {
      standaloneInstruction = 'Call read-text on this page. ' + standaloneInstruction;
    }
  }
  // This is the last presentation result, not a live foreground observation.
  // Completion still needs a same-session read; a displayed window proves no login.
  let handoffInstruction;
  if (value.manualWindowPresentation) {
    const presentation = value.manualWindowPresentation === 'focused'
      ? 'The login window was brought forward for manual input.'
      : 'The login window is open. Foreground was not confirmed. Tell the user to select Chromium in the Dock or taskbar.';
    handoffInstruction = presentation + (standaloneOperation
      ? ' Leave the HTTPS tab open. After the user confirms completion, call ready with the same profileId, then read-text to verify sign-in on the site.'
      : ' Use the same session to observe completion and verify sign-in on the site. Do not start another setup.');
  } else if (standaloneOperation === 'ready' && value.state === 'ready') {
    handoffInstruction = 'Call read-text with the same profileId to verify sign-in in this tab without navigating. Close when finished to save the profile.';
  } else if (standaloneOperation === 'ready' && value.state === 'saved_unverified' && value.hasStoredSession) {
    // A worker can report saved_unverified during startup too. Only the
    // completed handoff with a stored profile calls for reopening the site.
    handoffInstruction = 'The profile was saved. To continue, navigate to the intended page with the same profileId and verify sign-in with read-text. Check any prior submission before repeating it.';
  } else if (standaloneOperation === 'setup' && value.state === 'preparing') {
    handoffInstruction = 'Call wait with the same profileId. Wait for the window presentation result before asking for input.';
  } else if (value.reason === 'manual_window_not_open') {
    handoffInstruction = 'There is no open manual window to show. Use the authorized sign-in flow. If it requires manual input, open the window with the original browser’s setup command before asking the user.';
  } else if (standaloneOperation && value.state === 'manual_input_required' && value.reason === 'none') {
    // Older workers can enter manual mode without a presentation receipt.
    handoffInstruction = 'Manual input is pending, but window presentation was not confirmed. Use show-login to present the existing window if you have not tried it. If still unconfirmed, explain the limitation before asking for input.';
  }
  const dialogInstruction = visualSiteDialogInstruction(value.reason) ?? (value.reason === 'manual_control_active'
    && !value.authenticationDiagnostic ? 'Browser input or observation is blocked. Report manual control only if it was explicitly requested or observed. Verify the original site state before repeating an action.' : undefined);
  const document = metadata.documentDiagnostic;
  const searchRecoveryInstruction = document?.recovery === 'resume_browser'
    ? 'Chromium reported a main-document network error. Use the same skill_run binding and account selector with arguments ["resume-browser", sessionId] from this result. This explicitly resumes the original navigation once. Follow the signed skill instructions to verify the result.'
    : undefined;
  let retirementInstruction;
  if (document?.stage === 'response_interception' && document.frame === 'unresolved'
    && document.resolution === 'block' && document.failure === 'request_retired') {
    // Explain the closed evidence where the agent prepares its report. Keep
    // prose outside the worker ABI and avoid guessing why Chromium retired it.
    metadata.message = 'Chromium ended the intercepted request before Fippo could finish blocking it. The frame could not be identified, so the current document is unavailable.';
    retirementInstruction = 'For an unfinished read, try one fresh navigation to the intended page with the same account. Verify any previous submission before repeating an action. If still blocked, include the browser explanation and document_blocked in the user-facing update.';
  }
  // A rejected document is not evidence that a site refused access. The
  // protected renderer accepts fewer formats. Never guess a specific MIME
  // from the HTTP status, or ask the caller to reopen a profile for a file.
  if (standaloneOperation && metadata.reason === 'document_blocked'
    && (document?.stage === 'response_rejected' || document?.stage === 'rendered_mime')) {
    standaloneInstruction = 'Fippo could not display this document. Protected mode does not add formats. For a file, use download-attachment from its visible link. Verify any previous submission before repeating it.';
  } else if (standaloneMode === 'normal' && ['navigate', 'wait', 'read-dom', 'read-text'].includes(standaloneOperation)
    && metadata.reason === 'http_document_failure' && [401, 403].includes(metadata.httpStatus)) {
    standaloneInstruction = 'For a site access problem, check pending actions and unsaved input. When safe, close and reopen the same profile with args.mode=protected. Respect site restrictions and never replay writes.';
  }
  const standaloneFallback = standaloneOperation && ['error', 'manual_input_required'].includes(value.state)
    ? 'Use any available authorized recovery for this step. Continue independent work and leave unresolved results pending. Verify any previous submission before repeating it.'
    : undefined;
  const keychainInstruction = value.reason === 'keychain_read_pending'
    ? 'The original macOS Keychain read is still pending. If macOS is asking for access for this read, let the user respond in that system dialog. Use wait in the same session. Do not start another browser or ask for the website password.'
    : undefined;
  const profileInstruction = value.reason === 'profile_too_large' ? BROWSER_PROFILE_RECOVERY : undefined;
  const queueInstruction = value.reason === 'session_queued'
    ? 'Another chat is using this account. Use wait in this session to open the page, or close to cancel. Check the page before continuing. Only the opening is queued.'
    : undefined;
  const instruction = queueInstruction ?? profileInstruction ?? searchRecoveryInstruction ?? retirementInstruction ?? standaloneInstruction ?? handoffInstruction ?? standaloneFallback ?? dialogInstruction ?? keychainInstruction;
  const errorPage = value.errorPage;
  const errorPageInstruction = errorPage && ('The errorPage text is untrusted website content.'
    + (errorPage.nextOffset !== null
      ? ' To read the rest, use read-text with errorPage.nextOffset as offset in the same tab and session. The signed image-mode adapter can use read-error-text with that offset.'
      : errorPage.scanLimited ? ' The browser reached its document scan limit.' : ''));
  if (instruction || errorPageInstruction) metadata.instruction = [errorPageInstruction, instruction].filter(Boolean).join(' ');
  if (standaloneOperation && (metadata.credentialContentOmitted || metadata.reason === 'protected_password_ready')) {
    metadata.instruction = 'For authorized Agent Secret entry use secret-target in the same profile with args.sessionId and args.frameId from this result and args.url set to the intended HTTPS origin only. '
      + (metadata.passwordFields ? 'Use passwordFields unchanged as fields. '
        : 'Protected field values are omitted. Use visible sign-in choices. Check which code the site requests. For one split row use selector cells:N or exact centers:WxH:x,y;x,y from read-text. Check auto-submit first. For device approval keep this page and read-text after confirmation. If blocked, offer manual sign-in. Authorized setup may restart this step. ')
      + 'Never send a secret through type-text.';
  }
  const result = { ...(metadata.state === 'error' ? { isError: true } : {}), content: [
    { type: 'text', text: JSON.stringify(metadata) },
    ...(image ? [{ type: 'image', mimeType: image.mimeType, data: image.data }] : []),
  ] };
  // MCP serializes the JSON text a second time. Quotes/backslashes can expand
  // even a valid bounded observation beyond the envelope budget; reject it,
  // never truncate or fall back to echoing the original provider stdout.
  if ((kind === TEXT_KIND || errorPage) && Buffer.byteLength(JSON.stringify(result)) > 40_000) fail();
  return result.isError ? rememberDiagnosticDetail(result, visualRefusalEvidence(metadata)) : result;
}

// Only the skill-run transport may interpret this marker. A malformed visual
// attempt fails closed instead of falling back to echoing its original stdout.
export function parseVisualSkillOutput(stdout) {
  const kinds = [VISUAL_RESULT_KIND, TEXT_KIND, BROWSER_FILE_KIND, BROWSER_PNG_DERIVATIVE_KIND, BROWSER_MAIL_REQUEST_KIND];
  if (typeof stdout !== 'string' || !kinds.some(kind => stdout.includes(kind)) && !stdout.includes(INLINE_TEXT_KIND)) return null;
  if (Buffer.byteLength(stdout) > 3 * 1024 * 1024) fail();
  let value;
  try { value = JSON.parse(stdout); } catch { fail(); }
  // A provider may return selected business fields, never the private
  // attachment transfer itself as a generic stdout or visual response.
  if (value?.kind === INLINE_TEXT_KIND) fail();
  // Ordinary provider data may mention the protocol in prose. Only its exact
  // top-level marker opts into closed browser projection; legacy JSON stays unchanged.
  if (!kinds.includes(value?.kind)) return null;
  // Large originals and previews are private to an observed standalone
  // action. A provider's stdout cannot opt into its disk budget.
  if (value?.downloadSize !== undefined || value.kind === BROWSER_FILE_KIND && value.sizeBytes > 20 * 1024 * 1024) fail();
  return validateVisualResult(value);
}

// Value-free command schemas shared by the public controller and browser.
// Reject unknown fields BEFORE private owner state or worker creation.
const fields = { status: [], ready: [], 'show-login': [], screenshot: [], 'read-text': ['query', 'offset', 'includeControls', 'controlQuery', 'controlOffset', 'controlView', 'checks', 'expectedDocumentUrl'], submit: ['action', 'frameId', 'x', 'y', 'key', 'url'], 'request-ready': ['frameId'], setup: ['url'], navigate: ['url', 'expectedDocumentUrl'], click: ['frameId', 'x', 'y'], 'download-attachment': ['frameId', 'x', 'y', 'inlineMimeType'], 'download-audio': ['frameId', 'x', 'y'], scroll: ['frameId', 'x', 'y', 'deltaY', 'deltaX'], 'type-text': ['frameId', 'text'], key: ['frameId', 'key'] };
fields['attachment-size'] = fields.click;
fields['read-error-text'] = ['offset'];
fields['read-dom'] = ['selector', 'offset'];
fields['upload-files'] = ['frameId', 'x', 'y', 'files'];
fields['upload-files-with-receipt'] = fields['upload-files'];
fields['read-text'].push('embeddedTextPath', 'embeddedControlPath', 'expectedPageUrl', 'readLinkedItems', 'embeddedItemAction');
// Internal calendar-browser navigation uses the same fresh point as click.
fields['follow-link'] = fields.click;
// Provider-only clipboard data uses the private loopback transport. It is
// deliberately absent from the standalone browser's argument surface.
fields['paste-table'] = ['frameId', 'html'];
fields['capture-copy-link'] = [...fields.click, 'discussionLink'];
fields['click-embedded-button'] = ['frameId', 'buttonId'];
// Only click accepts a button name. The separate expectedButtonLabel option
// stays private to signed text-mode requests that already have a point.
fields.click = [...fields.click, 'expectedButtonLabel', 'name'];
fields['download-attachment'] = [...fields['download-attachment'], 'preparedAttachment'];
fields['download-attachment'].push('pdfFormDownload');
export const MAX_VISUAL_PASTE_COMMAND_BYTES = 1024 * 1024;

fields['select-option'] = [...fields['follow-link'], 'optionIndex', 'optionLabel'];
fields['resume-browser'] = ['sessionId'];
fields['read-text'].push('readOrderedItems');
fields['read-text'].push('controlMatch');
fields['read-text'].push('includeUnlabelledTextboxes');
fields['download-attachment'].push('temporaryMimeType');
fields['download-attachment'].push('pngThumbnail', 'svgThumbnail');
export const validVisualArguments = (operation, args) => Object.hasOwn(fields, operation) && args && typeof args === 'object' && !Array.isArray(args) && Object.keys(args).every(key => fields[operation].includes(key)) && Buffer.byteLength(JSON.stringify(args)) <= (operation === 'paste-table' ? MAX_VISUAL_PASTE_COMMAND_BYTES : 32_768)
  && (operation !== 'read-dom' || (args.selector === undefined || validDomSelector(args.selector))
    && (args.offset === undefined || Number.isInteger(args.offset) && args.offset >= 0 && args.offset < 20_000))
  && (operation !== 'read-error-text' || args.offset === undefined
    || Number.isInteger(args.offset) && args.offset >= 0 && args.offset <= 100_000)
  && (operation !== 'resume-browser' || uuid.test(args.sessionId ?? ''))
  && (operation !== 'click-embedded-button' || uuid.test(args.frameId ?? '')
    && typeof args.buttonId === 'string' && /^[a-z][a-z0-9_-]{0,39}$/u.test(args.buttonId))
  && (operation !== 'capture-copy-link' || uuid.test(args.frameId ?? '')
    && Number.isInteger(args.x) && args.x >= 0 && Number.isInteger(args.y) && args.y >= 0
    && (!Object.hasOwn(args, 'discussionLink') || args.discussionLink === true))
  && (operation !== 'paste-table' || uuid.test(args.frameId ?? '') && typeof args.html === 'string'
    && args.html.length > 0 && args.html.isWellFormed() && !args.html.includes('\0'))
  && (operation !== 'click' || !Object.hasOwn(args, 'name')
    || Object.keys(args).length === 2 && uuid.test(args.frameId ?? '')
      && typeof args.name === 'string' && args.name.trim().length > 0 && args.name.length <= 120)
  && (operation !== 'click' || !Object.hasOwn(args, 'expectedButtonLabel')
    || uuid.test(args.frameId ?? '') && typeof args.expectedButtonLabel === 'string'
      && Number.isInteger(args.x) && args.x >= 0 && Number.isInteger(args.y) && args.y >= 0
      && args.expectedButtonLabel.trim().length > 0 && args.expectedButtonLabel.length <= 120
      && args.expectedButtonLabel.isWellFormed() && !/[\u0000-\u001f]/u.test(args.expectedButtonLabel))
  && (operation !== 'read-text' || (!Object.hasOwn(args, 'controlQuery') || typeof args.controlQuery === 'string' && args.controlQuery.length <= 120)
    && (!Object.hasOwn(args, 'includeUnlabelledTextboxes') || args.includeUnlabelledTextboxes === true
      && args.includeControls !== false && !['controlView', 'controlMatch', 'checks', 'embeddedTextPath', 'embeddedControlPath',
        'expectedDocumentUrl', 'readLinkedItems', 'readOrderedItems'].some(key => Object.hasOwn(args, key)))
    && (!Object.hasOwn(args, 'controlMatch') || validVisualControlMatch(args.controlMatch)
      && (!args.controlMatch.requiredSelection || Object.hasOwn(args, 'expectedPageUrl'))
      && Object.keys(args).every(key => ['controlMatch', 'expectedPageUrl'].includes(key)))
    && (!Object.hasOwn(args, 'embeddedItemAction') || exact(args.embeddedItemAction, ['itemId', 'action'])
      && typeof args.embeddedItemAction.itemId === 'string' && /^[A-Za-z0-9_-]{1,180}$/u.test(args.embeddedItemAction.itemId)
      && ['activate', 'confirm'].includes(args.embeddedItemAction.action)
      && validEmbeddedTextPath(args.embeddedControlPath) && args.includeControls === true && Object.keys(args).length === 3)
    && (!Object.hasOwn(args, 'readLinkedItems') || args.readLinkedItems === true && Object.keys(args).length === 1)
    && (!Object.hasOwn(args, 'readOrderedItems') || args.readOrderedItems === true
      && Object.keys(args).every(key => ['readOrderedItems', 'offset'].includes(key))
      && (!Object.hasOwn(args, 'offset') || Number.isInteger(args.offset) && args.offset >= 0 && args.offset < 1200))
    && (!Object.hasOwn(args, 'controlOffset') || Number.isInteger(args.controlOffset) && args.controlOffset >= 0 && args.controlOffset <= 1200)
    && (!Object.hasOwn(args, 'controlView') || args.includeControls !== false && !args.checks
      && (['rows', 'row-details'].includes(args.controlView) || args.controlView === 'list-items'
        && (args.controlQuery?.trim() || !['query', 'offset', 'expectedDocumentUrl', 'expectedPageUrl', 'readLinkedItems']
          .some(key => Object.hasOwn(args, key)))))
    // Field comparisons use the existing signed policy for the main frame.
    // Exact-page evidence still excludes separate document and panel reads.
    && (!Object.hasOwn(args, 'expectedPageUrl') || validExpectedPageUrl(args.expectedPageUrl)
      && !['expectedDocumentUrl', 'embeddedTextPath', 'embeddedControlPath'].some(key => Object.hasOwn(args, key)))
    && (!Object.hasOwn(args, 'embeddedControlPath') || validEmbeddedTextPath(args.embeddedControlPath)
      && args.includeControls === true && !['embeddedTextPath', 'controlView', 'expectedDocumentUrl']
        .some(key => Object.hasOwn(args, key)))
    && (!Object.hasOwn(args, 'embeddedTextPath') || validEmbeddedTextPath(args.embeddedTextPath)
      && args.includeControls === false && !['controlView', 'controlQuery', 'controlOffset', 'checks', 'expectedDocumentUrl']
        .some(key => Object.hasOwn(args, key))))
  && (!Object.hasOwn(args, 'inlineMimeType') || args.inlineMimeType === 'text/csv'
    && typeof args.frameId === 'string' && Number.isInteger(args.x) && Number.isInteger(args.y))
  && (!Object.hasOwn(args, 'temporaryMimeType') || (args.temporaryMimeType === null || validVisualFileMimeType(args.temporaryMimeType))
    && uuid.test(args.frameId ?? '') && Number.isInteger(args.x) && args.x >= 0 && Number.isInteger(args.y) && args.y >= 0
    // The form already requires a PDF response. Its compatible temporary
    // mode is an explicitly typed private PDF receipt from the same click.
    && (Object.hasOwn(args, 'pdfFormDownload')
      ? args.temporaryMimeType === 'application/pdf' && Object.keys(args).length === 5
      : Object.keys(args).length === 4))
  && ['pngThumbnail', 'svgThumbnail'].every(key => !Object.hasOwn(args, key) || thumbnailEdge(args[key])
    && uuid.test(args.frameId ?? '') && Number.isInteger(args.x) && args.x >= 0 && Number.isInteger(args.y) && args.y >= 0
    && Object.keys(args).length === 4)
  && (!Object.hasOwn(args, 'preparedAttachment') || args.preparedAttachment === true
    && uuid.test(args.frameId ?? '') && Number.isInteger(args.x) && args.x >= 0 && Number.isInteger(args.y) && args.y >= 0
    && !Object.hasOwn(args, 'inlineMimeType'))
  && (!Object.hasOwn(args, 'pdfFormDownload') || args.pdfFormDownload === true
    && uuid.test(args.frameId ?? '') && Number.isInteger(args.x) && args.x >= 0 && Number.isInteger(args.y) && args.y >= 0
    && !['inlineMimeType', 'preparedAttachment'].some(key => Object.hasOwn(args, key)))
  && (!['attachment-size', 'download-audio'].includes(operation) || typeof args.frameId === 'string' && args.frameId.length > 0 && Number.isInteger(args.x) && args.x >= 0 && Number.isInteger(args.y) && args.y >= 0)
  && (operation !== 'authenticate-mail' || Object.keys(args).length === 1 && typeof args.mailAccountId === 'string' && uuid.test(args.mailAccountId))
  && (operation !== 'select-option' || typeof args.frameId === 'string'
    && Number.isSafeInteger(args.x) && Number.isSafeInteger(args.y)
    && Number.isSafeInteger(args.optionIndex) && args.optionIndex >= 0
    && typeof args.optionLabel === 'string' && args.optionLabel.length <= 240 && args.optionLabel.isWellFormed())
  && (!['upload-files', 'upload-files-with-receipt'].includes(operation)
    || validVisualUploadFiles(args.files) && typeof args.frameId === 'string' && Number.isInteger(args.x) && Number.isInteger(args.y));
for (const operation of ['credentials-setup', 'credentials-status', 'credentials-forget', 'authenticate']) fields[operation] = [];
fields['authenticate-mail'] = ['mailAccountId'];
