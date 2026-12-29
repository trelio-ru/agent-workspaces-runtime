/**
 * Content-free errors at subprocess boundaries. The bridge's own final error
 * frame preserves the inner failure instead of replacing a skill exit with
 * the exit of the enclosing Node CLI. Reviewed operations may additionally
 * retain fixed provider evidence; provider prose/arguments never cross here.
 */
const WINDOWS_CODES = [
  "TRELIO_WINDOWS_PRIVATE_PROCESS_START_FAILED",
  "TRELIO_WINDOWS_PRIVATE_PROCESS_START_TIMEOUT",
  "TRELIO_WINDOWS_PRIVATE_PROCESS_REQUEST_TIMEOUT",
  "TRELIO_WINDOWS_PRIVATE_PROCESS_PROTOCOL_INVALID",
  "TRELIO_WINDOWS_PRIVATE_PROCESS_EXITED",
  "TRELIO_WINDOWS_PRIVATE_PROCESS_IO_FAILED",
  "TRELIO_WINDOWS_PRIVATE_ACL_FAILED",
  "TRELIO_WINDOWS_PRIVATE_DPAPI_FAILED",
  "TRELIO_RUNTIME_HOOK_DEADLINE_EXCEEDED",
];
const SKILL_CODES = [
  "TRELIO_SKILL_RUNTIME_START_FAILED",
  "TRELIO_SKILL_RUNTIME_TERMINATED",
  "TRELIO_SKILL_RUNTIME_LEASE_EXPIRED",
  "TRELIO_SKILL_RUNTIME_OUTPUT_LIMIT",
  "TRELIO_SKILL_RUNTIME_OUTPUT_INVALID",
  ...[1, 2, 3, 4, 5, 6].map(value => `TRELIO_SKILL_RUNTIME_EXIT_${value}`),
  "TRELIO_SKILL_RUNTIME_EXIT_OTHER",
];
export const PROCESS_DIAGNOSTIC_CODES = Object.freeze([...WINDOWS_CODES, ...SKILL_CODES]);
const codes = new Set(PROCESS_DIAGNOSTIC_CODES);
// This is an exact setup wire vocabulary, not a general TELEGRAM_* prefix or
// an interpretation of exception text. A foreign provider cannot supply it.
// These refinements use the negotiated skill vocabulary. The original
// process vocabulary predates skill reason negotiation and is closed.
const telegramSkillMessages = Object.freeze({
  TELEGRAM_ACCOUNT_REMOVED: 'Аккаунт Telegram удалён.',
  TELEGRAM_CHAT_RESOLUTION_FAILED: 'Не удалось определить чат Telegram.',
  TELEGRAM_BOOTSTRAP_FAILED: 'Не удалось подготовить окружение Telegram.',
  TELEGRAM_LOCAL_SESSION_BUSY: 'Локальная сессия Telegram занята другим процессом.',
  TELEGRAM_SESSION_REVOKED: 'Сессия Telegram отозвана.',
  SKILL_ARGUMENTS_INVALID: 'Неверные аргументы команды Telegram.',
  SKILL_DEPENDENCY_MISSING: 'Не найдена зависимость навыка Telegram.',
  SKILL_HOST_CONTEXT_INVALID: 'Неверное окружение для запуска навыка Telegram.',
  SKILL_AUTHENTICATION_REQUIRED: 'Требуется авторизация для запуска навыка Telegram.',
  SKILL_ACCESS_DENIED: 'Нет доступа к ресурсу навыка Telegram.',
  SKILL_FILE_NOT_FOUND: 'Не найден файл навыка Telegram.',
  SKILL_PROCESS_START_FAILED: 'Не удалось запустить дочерний процесс навыка Telegram.',
  SKILL_RESULT_MALFORMED: 'Некорректный формат результата навыка Telegram.',
  SKILL_MUTATION_REPLY_LOST: 'Ответ на запись в Telegram потерян. Сначала проверьте результат операции.',
  SKILL_HTTP_401: 'Сервис навыка Telegram требует авторизацию.',
  SKILL_HTTP_403: 'Сервис навыка Telegram отклонил доступ.',
  SKILL_HTTP_4XX: 'Сервис навыка Telegram отклонил запрос.',
  SKILL_HTTP_5XX: 'Сервис навыка Telegram вернул ошибку сервера.',
  SKILL_SESSION_EXPIRED: 'Срок действия сессии Telegram истёк.',
  SKILL_CONNECTION_RESET: 'Соединение с Telegram сброшено.',
  SKILL_CONNECTION_REFUSED: 'Соединение с Telegram отклонено.',
  SKILL_REQUEST_TIMEOUT: 'Истекло время ожидания ответа Telegram.',
});
const telegramSetupMessages = Object.freeze({
  ...telegramSkillMessages,
  TELEGRAM_PASSWORD_INVALID: 'Неверный пароль двухэтапной аутентификации Telegram.',
  TELEGRAM_CODE_INVALID: 'Неверный код входа Telegram.',
  TELEGRAM_CODE_EXPIRED: 'Срок действия кода Telegram истёк.',
  TELEGRAM_CODE_UNAVAILABLE: 'Telegram не смог отправить код входа.',
  TELEGRAM_LOGIN_METHOD_UNAVAILABLE: 'Telegram требует другой способ входа.',
  TELEGRAM_PHONE_INVALID: 'Некорректный номер телефона Telegram.',
  TELEGRAM_PHONE_BANNED: 'Telegram заблокировал номер телефона.',
  TELEGRAM_PHONE_UNREGISTERED: 'Для номера нет аккаунта Telegram.',
  TELEGRAM_RATE_LIMITED: 'Telegram ограничил число попыток.',
  TELEGRAM_QR_EXPIRED: 'Срок действия QR-кода Telegram истёк.',
  TELEGRAM_QR_INVALID: 'Telegram отклонил QR-код входа.',
  TELEGRAM_QR_ALREADY_USED: 'QR-код Telegram уже использован; проверьте состояние входа.',
  TELEGRAM_APP_INVALID: 'Telegram отклонил приложение навыка.',
  TELEGRAM_APP_RESTRICTED: 'Telegram ограничил приложение навыка.',
  TELEGRAM_APP_UPDATE_REQUIRED: 'Telegram требует обновления приложения навыка.',
  TELEGRAM_PASSWORD_CHECK_EXPIRED: 'Проверка пароля Telegram устарела.',
  TELEGRAM_PASSWORD_CHANGED: 'Пароль Telegram изменился во время входа.',
  TELEGRAM_ACCOUNT_DEACTIVATED: 'Аккаунт Telegram деактивирован или заблокирован.',
  TELEGRAM_SERVICE_UNAVAILABLE: 'На стороне Telegram произошла ошибка.',
  TELEGRAM_LOGIN_RESTART_REQUIRED: 'Telegram запросил новый процесс входа.',
  TELEGRAM_LOGIN_EXPIRED: 'Время входа в Telegram истекло.',
  TELEGRAM_LOGIN_CANCELLED: 'Вход в Telegram отменён.',
  TELEGRAM_NETWORK_UNAVAILABLE: 'Не удалось связаться с Telegram.',
  TELEGRAM_SESSION_UNAVAILABLE: 'Авторизация сессии Telegram недоступна.',
  TELEGRAM_ACCESS_DENIED: 'Telegram отказал в доступе.',
  TELEGRAM_PERMISSION_REQUIRED: 'Недостаточно прав в Telegram.',
  TELEGRAM_REQUEST_FAILED: 'Telegram не завершил операцию; причина не установлена.',
  TELEGRAM_WINDOWS_NATIVE_FAILURE: 'Процесс Telegram завершился с native-ошибкой Windows.',
});
const TELEGRAM_EXACT_READ_CODE = "TELEGRAM_EXACT_READ_UNAVAILABLE";
// The signed bootstrapper emits these exact pairs. Older releases may
// carry only the outer code. Never infer an installation error from that
// code alone, from pip output or from a provider-supplied telemetry label.
const bootstrapPairs = [
  ["venv", "creation_failed"],
  ...["build_tools", "provider_sdk"].flatMap(stage =>
    ["registry_unavailable", "install_failed", "timeout", "launch_failed"].map(reason => [stage, reason])),
].map(([stage, reason]) => ({ stage, reason, code: "TELEGRAM_BOOTSTRAP_" + stage.toUpperCase() + "_" + reason.toUpperCase() }));
export const telegramBootstrapReason = details =>
  bootstrapPairs.find(pair => pair.stage === details?.stage && pair.reason === details?.reason)?.code;
export const TELEGRAM_EXACT_READ_MESSAGE = "Точное сообщение Telegram не получено. Сверьте исходную ссылку, доступ к чату и соответствие внешнего ID нативному ID сообщения.";
export const isTelegramExactRead = (skillId, args) => skillId === "telegram-mtproto"
  && args?.[0] === "read"
  && args.slice(1).some(arg => /^--(?:link|message-id)(?:=|$)/u.test(arg));

// Reconstruct the entire diagnostic from two checked observations. An empty
// lookup leaves the cause unknown. A mismatch proves only a returned candidate
// failed identity checks. Never accept provider-supplied next steps or prose.
const telegramExactReadDetails = (value) => {
  if (!value || !["message_lookup", "reference_validation"].includes(value.stage)) return {};
  if (value.category !== "unknown"
      && !(value.category === "reference_mismatch" && value.stage === "reference_validation")) return {};
  return {
    providerCode: TELEGRAM_EXACT_READ_CODE,
    diagnostic: {
      category: value.category,
      stage: value.stage,
      nextStep: value.category === "reference_mismatch"
        ? "verify_native_message_mapping" : "verify_original_link_and_chat_access",
      automaticRetry: false,
    },
  };
};
const windowsCodes = new Set(WINDOWS_CODES);
const stages = new Set([
  "local_state", "hook_setup", "runtime_state_read", "state_lock",
  "runtime_attestation", "bridge_credentials", "runtime_registration", "runtime_state_write",
]);
const phases = ["worker_startup", "request_dispatch", "path_decode", "identity", "owner_read",
  "owner_write", "dacl_write", "dacl_verify"];
const operations = new Set([
  "local_state", ...phases.map(phase => `windows_acl.${phase}`),
  "windows_dpapi.worker_startup", "windows_dpapi.request_dispatch",
  "windows_dpapi.protect", "windows_dpapi.unprotect", "skill_run",
]);
const causeCodes = new Set(["ENOENT", "ENOTDIR", "EACCES", "EPERM", "EPIPE",
  "ECONNRESET", "EIO", "EINVAL", "ENOMEM", "EMFILE", "ENFILE", "ABORT_ERR"]);
const signals = new Set(["SIGTERM", "SIGKILL", "SIGINT", "SIGABRT", "SIGSEGV", "SIGPIPE", "SIGHUP", "SIGBUS"]);
export const processDiagnosticCauseCode = error => causeCodes.has(error?.code) ? error.code : "UNKNOWN";
const publicCodeFor = code => windowsCodes.has(code) ? "TRELIO_RUNTIME_HOOK_FAILED" : code;

// Copy only closed technical fields, never spread an Error, child reply or
// provider object. Numeric exits are local evidence; telemetry uses fixed
// buckets 1..6/OTHER and retains its existing schema/cardinality bound.
const safeDetails = (code, value = {}) => ({
  failureCode: code,
  ...(stages.has(value.hookStage) ? { hookStage: value.hookStage } : {}),
  ...(operations.has(value.operation) ? { operation: value.operation } : {}),
  ...(["hook", "private_process"].includes(value.timeoutKind) ? { timeoutKind: value.timeoutKind } : {}),
  ...(Number.isSafeInteger(value.exitCode) && value.exitCode >= 0 && value.exitCode <= 0xffffffff
    ? { exitCode: value.exitCode } : {}),
  ...(causeCodes.has(value.causeCode) || value.causeCode === "UNKNOWN" ? { causeCode: value.causeCode } : {}),
  ...(signals.has(value.signal) ? { signal: value.signal } : {}),
  ...(code.startsWith('TRELIO_SKILL_RUNTIME_EXIT_') && typeof value.providerCode === 'string' && Object.hasOwn(telegramSetupMessages, value.providerCode) ? { providerCode: value.providerCode } : {}),
  ...(code.startsWith("TRELIO_SKILL_RUNTIME_EXIT_") && value.operation === "skill_run"
    && value.providerCode === "TELEGRAM_BOOTSTRAP_FAILED" && bootstrapPairs.some(pair => pair.code === value.bootstrapReason)
    ? { bootstrapReason: value.bootstrapReason } : {}),
  ...(code.startsWith('TRELIO_SKILL_RUNTIME_EXIT_') && value.providerCode === 'TELEGRAM_RATE_LIMITED'
    && Number.isSafeInteger(value.retryAfterSeconds) && value.retryAfterSeconds >= 0 && value.retryAfterSeconds <= 86400 * 365
    ? { retryAfterSeconds: value.retryAfterSeconds } : {}),
  ...(code === "TRELIO_SKILL_RUNTIME_EXIT_2" && value.operation === "skill_run"
    && value.exitCode === 2 && value.providerCode === TELEGRAM_EXACT_READ_CODE
    ? telegramExactReadDetails(value.diagnostic) : {}),
});

// Raised only by pre-dispatch checks in this host. Matching an arbitrary
// Error.code would also trust provider-controlled errors and nested CLIs.
export class SkillRunGuardError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}

export class ProcessDiagnosticError extends Error {
  constructor(diagnosticCode, message, details = {}) {
    if (!codes.has(diagnosticCode)) throw new TypeError("Unknown process diagnostic category.");
    super(message);
    this.code = publicCodeFor(diagnosticCode);
    this.diagnosticCode = diagnosticCode;
    this.details = safeDetails(diagnosticCode, details);
    // Hook callers historically read these fields directly. Keep the ABI,
    // including the original TRELIO_RUNTIME_HOOK_FAILED public code.
    for (const key of ["hookStage", "operation", "timeoutKind"]) {
      if (this.details[key] !== undefined) this[key] = this.details[key];
    }
  }
  toJSON() { return { code: this.code, message: this.message, details: this.details }; }
}

export const skillRuntimeExitError = exitCode => new ProcessDiagnosticError(
  Number.isInteger(exitCode) && exitCode >= 1 && exitCode <= 6
    ? `TRELIO_SKILL_RUNTIME_EXIT_${exitCode}` : "TRELIO_SKILL_RUNTIME_EXIT_OTHER",
  `Runtime навыка завершился с кодом ${exitCode}.`,
  { operation: "skill_run", exitCode },
);

export const SKILL_REFUSAL_MAX_BYTES = 64 * 1024;
const parseSkillFrame = (pipe) => {
  try {
    const bytes = typeof pipe === "string" ? Buffer.byteLength(pipe) : Buffer.isBuffer(pipe) ? pipe.length : Infinity;
    if (bytes > SKILL_REFUSAL_MAX_BYTES) return null;
    return JSON.parse(typeof pipe === "string" ? pipe : new TextDecoder("utf-8", { fatal: true }).decode(pipe));
  } catch { return null; }
};
const parseSkillRefusal = (stderr, validateDiagnostic) => {
  const raw = parseSkillFrame(stderr);
  if (raw?.ok !== false || raw.success === true || raw.state === "success" || typeof raw.code !== "string") return null;
  // The private worker also imports this module in isolation. The skill
  // bridge supplies the shared validator. Without it the newer portable
  // envelope cannot add a reason to a protected Telegram operation.
  if ((raw.code.startsWith("SKILL_") || ["TELEGRAM_ACCOUNT_REMOVED", "TELEGRAM_CHAT_RESOLUTION_FAILED", "TELEGRAM_BOOTSTRAP_FAILED"].includes(raw.code))
    && (!validateDiagnostic?.(raw.diagnostic, raw.code) || raw.details?.diagnostic?.contract === "trelio.skill-diagnostic/v1")) return null;
  return raw;
};

// Only the signed skill executor can inspect a Secret checkout refusal. Never
// forward the diagnostic itself: even its local check names and nested error
// may identify the company's provider. The parser in the receiving MCP process
// independently checks the reserved invocation and its own closed vocabulary.
export const grantedSkillExitError = (exitCode, pipe, validateDiagnostic) => {
  const failure = skillRuntimeExitError(exitCode);
  const frame = parseSkillRefusal(pipe, validateDiagnostic);
  if (frame?.code.startsWith("SKILL_") && frame.details?.diagnostic === undefined) {
    failure.details.grantedSkillReason = frame.code;
  }
  return failure;
};

// An older adapter may use a different failure wire format. Enable those
// shapes only for the selected adapter and only on completed failures. In
// particular, "error" is prose in many other providers. Neither the browser
// action classifier nor protected Telegram broadens its protocol here.
const legacyErrorAdapters = new Set(["gosuslugi", "t-bank", "whatsapp-web", "gas-pravosudie", "vk-ads"]);
export const failedSkillFrame = (pipe, skillId) => {
  const raw = parseSkillFrame(pipe);
  if (!raw || raw.success === true || raw.state === "success") return null;
  if (raw.ok === false) return raw;
  if (raw.ok !== undefined) return null;
  if (raw.state === "error" && (raw.schemaVersion === 1 ||
      raw.schemaVersion === undefined && ["apple-calendar", "fippo-wrapped"].includes(skillId))) return raw;
  if (raw.state !== undefined || raw.schemaVersion !== undefined) return null;
  if (legacyErrorAdapters.has(skillId) && typeof raw.error === "string") return raw;
  if (skillId === "iphone-mirroring" && typeof raw.error_code === "string") return raw;
  return null;
};
export const legacySkillFailureCode = (raw, skillId) => {
  if (skillId === "1c-edo") return raw.error?.code;
  if (skillId === "audio-transcription" || skillId === "audio2txt") return raw.errorCode;
  if (skillId === "iphone-mirroring") return raw.error_code;
  if (legacyErrorAdapters.has(skillId) && raw.ok === undefined) return raw.error;
};
export const skillOutputFailureCode = stdout => {
  const code = failedSkillFrame(stdout)?.code;
  return typeof code === "string" ? code : undefined;
};

export const skillExactReadExitError = (exitCode, stderr, validateDiagnostic) => {
  const fallback = skillRuntimeExitError(exitCode);
  if (!Number.isSafeInteger(exitCode) || exitCode < 1) return fallback;
  const raw = parseSkillRefusal(stderr, validateDiagnostic);
  // A missing interpreter/dependency can stop the adapter before its normal
  // exit-2 handler. Accept a complete portable refusal there, but never
  // attribute a lookup or a legacy Telegram code to another exit bucket.
  if (exitCode !== 2) return raw?.code.startsWith("SKILL_") ? telegramOperationalFailure(fallback, raw) : fallback;
  // The session can fail before lookup. Preserve the same reviewed
  // operational refusal as other Telegram commands without manufacturing
  // a lookup stage or adopting an untrusted diagnostic from the child.
  if (raw?.code !== TELEGRAM_EXACT_READ_CODE) return telegramOperationalFailure(fallback, raw);
  const details = telegramExactReadDetails(raw.details?.diagnostic);
  if (!details.diagnostic) return fallback;
  return new ProcessDiagnosticError(fallback.diagnosticCode, TELEGRAM_EXACT_READ_MESSAGE,
    { operation: "skill_run", exitCode, ...details });
};

/** Inspect only a complete failed protected setup pipe. Keep the real exit
 * bucket for telemetry and add bounded evidence for the human/model. No value,
 * path, message, nextAction or arbitrary provider details are ever reflected.
 * This function grants no retry, reconnect, scope or authentication authority. */
export const skillSetupExitError = (exitCode, { skillId, stderr, validateDiagnostic } = {}) => {
  const fallback = skillRuntimeExitError(exitCode);
  if (skillId !== 'telegram-mtproto' || !Number.isSafeInteger(exitCode) || exitCode < 1) return fallback;
  return telegramOperationalFailure(fallback, parseSkillRefusal(stderr, validateDiagnostic));
};

// Older Telegram releases paired several broad codes with a more specific
// closed category. Match only the reviewed pairs, including the lock stage.
// A timeout inside an uncertain mutation must never replace its outcome code.
const telegramRefusalCode = ({ code, details }) => {
  const diagnostic = details?.diagnostic;
  const category = diagnostic?.category;
  if (code === "TELEGRAM_REQUEST_FAILED" && category === "local_session_busy" && diagnostic.stage === "session_lock")
    return "TELEGRAM_LOCAL_SESSION_BUSY";
  if (code === "TELEGRAM_SESSION_UNAVAILABLE") {
    if (category === "session_revoked") return "TELEGRAM_SESSION_REVOKED";
    if (category === "session_expired") return "SKILL_SESSION_EXPIRED";
  }
  if (code === "TELEGRAM_NETWORK_UNAVAILABLE") {
    if (category === "timeout") return "SKILL_REQUEST_TIMEOUT";
    if (category === "connection_reset") return "SKILL_CONNECTION_RESET";
    if (category === "connection_refused") return "SKILL_CONNECTION_REFUSED";
  }
  return code;
};
const telegramOperationalFailure = (fallback, raw) => {
  if (!raw || !Object.hasOwn(telegramSetupMessages, raw.code)) return fallback;
  const providerCode = telegramRefusalCode(raw);
  const { exitCode } = fallback.details;
  return new ProcessDiagnosticError(fallback.diagnosticCode, telegramSetupMessages[providerCode], {
    operation: 'skill_run', exitCode, providerCode,
    bootstrapReason: providerCode === "TELEGRAM_BOOTSTRAP_FAILED" ? telegramBootstrapReason(raw.details) : undefined,
    retryAfterSeconds: raw.details?.diagnostic?.retryAfterSeconds,
  });
};

const PROCESS_FRAME_MAX_BYTES = 8 * 1024;

export const parseProcessDiagnostic = (stderr, { completedSkillRun = false, grantedSkillReasons } = {}) => {
  if (typeof stderr !== "string") return null;
  const withinLimit = stderr.length <= 64 * 1024 && Buffer.byteLength(stderr, "utf8") <= 64 * 1024;
  // Only the final complete line is eligible. For a completed skill bridge
  // failure the preceding provider output can exceed 64 KiB on the already
  // bounded process pipe. Inspect only enough of its tail for one frame, both
  // line delimiters and an optional CR. A missing leading delimiter means the
  // suffix starts mid-line, even when the retained bytes look like a frame.
  let line;
  if (withinLimit) {
    line = stderr.trimEnd().split("\n").at(-1);
  } else {
    if (!completedSkillRun || !stderr.endsWith("\n")) return null;
    const tail = stderr.slice(-(PROCESS_FRAME_MAX_BYTES + 3), -1);
    const start = tail.lastIndexOf("\n");
    if (start < 0) return null;
    line = tail.slice(start + 1).replace(/\r$/u, "");
  }
  if (!line.startsWith("Ошибка: {") || Buffer.byteLength(line, "utf8") > PROCESS_FRAME_MAX_BYTES) return null;
  try {
    const payload = JSON.parse(line.slice("Ошибка: ".length));
    const code = payload?.details?.failureCode;
    if (!codes.has(code) || payload.code !== publicCodeFor(code)) return null;
    // The long-pipe exception is specific to skill diagnostics. For example,
    // a Windows helper frame found here cannot diagnose a skill failure.
    if (!withinLimit && (!SKILL_CODES.includes(code) || payload.details.operation !== "skill_run")) return null;
    const details = safeDetails(code, payload.details);
    // This optional field is absent on all earlier bridges. Never infer a
    // grant from the child frame, or mix a portable reason with a Telegram
    // claim, an OS failure, a signal or an inconsistent exit bucket.
    const reason = payload.details.grantedSkillReason;
    if (completedSkillRun && typeof reason === "string" && reason.startsWith("SKILL_")
        && grantedSkillReasons?.includes(reason) && details.operation === "skill_run"
        && details.exitCode > 0 && skillRuntimeExitError(details.exitCode).diagnosticCode === code
        && !details.providerCode && !details.signal && !details.causeCode) {
      details.grantedSkillReason = reason;
    }
    return details;
  } catch { return null; }
};

// Called only after the trusted constructor/final-frame parser has projected
// safeDetails. The primary exit bucket remains unchanged; a provider reason
// explains it without exporting any provider payload or authorizing a replay.
export const processDiagnosticEvidence = details => {
  // Keep the public exact-read and bootstrap codes intact. Only negotiated
  // skill observations distinguish a validated mismatch from a failed lookup.
  const mismatch = details.providerCode === TELEGRAM_EXACT_READ_CODE && details.diagnostic?.stage === "reference_validation"
    && details.diagnostic.category === "reference_mismatch";
  return {
    kind: (mismatch || details.grantedSkillReason || Object.hasOwn(telegramSkillMessages, details.providerCode)) ? "skill" : "process",
    stage: stages.has(details.hookStage) ? details.hookStage
      : details.operation === "skill_run" ? "skill_run" : "unknown",
    // The local process ABI spells an unclassified errno as UNKNOWN; telemetry
    // has one lowercase unknown sentinel. Preserve stage coverage in that case.
    reason: details.grantedSkillReason ?? details.bootstrapReason
      ?? (mismatch ? "TELEGRAM_EXACT_REFERENCE_MISMATCH" : details.providerCode)
      ?? (details.causeCode === "UNKNOWN" ? undefined : details.causeCode) ?? details.signal ?? "unknown",
  };
};
