#!/usr/bin/env node
import { decodeSkillInstructionGuide, readSignedSkillInstructionGuides } from "./trelio-agent-skill-budget.mjs";
import { sliceUtf16CodePoints } from "./trelio-context-search-matching.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { rememberDiagnosticDetail, readDiagnosticDetail } from "./trelio-diagnostic-observation.mjs";
import { readUnfiledResponseContext } from "./trelio-unfiled-context.mjs";

/**
 * Локальный bridge для Trelio Agent Workspaces.
 *
 * Bridge намеренно не является MCP-сервером и не передаёт OAuth token агенту.
 * Он материализует закреплённые Git-ревизии, хранит bridge device-session в
 * системном хранилище учётных данных на macOS/Windows (с owner-only файловым
 * fallback на Linux) и отправляет на сервер только candidate bundle текущего
 * Run.
 */
import { diagnosePublicTrelioService } from "./trelio-public-service-diagnostic.mjs";
import { buildTrelioBootstrapVerification } from "./trelio-installation-diagnostic.mjs";
import { writeFinishProgress } from "./trelio-workspace-finish-progress.mjs";

// Only an actual CLI finish emits these content-free frames. Imported helpers
// and unrelated commands keep their existing stdout/stderr contract.
let finishProgressStage = null;
const reportFinishProgress = (stage, counts = {}) => {
  if (finishProgressStage === null) return;
  finishProgressStage = stage;
  writeFinishProgress({ stage, ...counts });
};

import { readSkillSecretSetupCommand, readSkillSecretSetupCommands, readSkillHumanInputSetupCommand, readSkillHumanInputSetupCommands, deliverSkillSetupEnvironment, assertAssistantTaskSkillCommand, assistantTaskArtifactFromOutput, matchesHistoricalReplyHeaders,
  readSkillSecretAccountProfile, readSkillSecretAccountValues, splitSkillSecretAccountArguments, decodeAgentSecretFileValue } from "./trelio-skill-secret-setup.mjs";
import { assertSkillBrowserTextSupported, assertSkillInputSupported, browserControllerEnabled, parseBrowserControllerArguments,
  readSkillBrowserText, readSkillInput, skillResourcePolicy, withBrowserAccountState } from './trelio-browser-session.mjs';
import { readNativeCheckpointInput, assertNativeCheckpointBinding, NativeCheckpointError } from "./trelio-native-checkpoint.mjs";
import { ACCOUNT_CAPABILITY, ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT, accountScope, createAccountCatalogue, parseAccountCommand, splitAccountArguments, SkillAccountSelectionError, SkillAccountCommandError, SkillAccountImportError } from "./trelio-skill-accounts.mjs";
import { resolveVisualWorkerNode } from './trelio-visual-node.mjs';
import { syncRunCodexConversationTitle, resolveCodexExecutable, buildCodexEnvironment, readCodexNavigationThreadId, buildDeepseekDesktopClientBundle } from "./trelio-codex-conversation.mjs";
import {
  CODEX_RUNTIME_LOCAL_SERVER, CODEX_RUNTIME_REMOTE_SERVER, CODEX_RUNTIME_UNIFIED_PROFILE,
  configureCodexStandaloneMcp, diagnoseCodexStandaloneMcp, resolveCodexConfigPath,
  readCodexPluginEnablement, readCodexAssistantMarketplaceSource,
} from "./trelio-codex-routing.mjs";
import { createFinishRecoveryMarker, hasFinishRecoveryMarker, reusableFinishHandoff } from "./trelio-workspace-finish-recovery.mjs";
import { readRuntimeChatBinding, normalizeRuntimeChatId, loadNativeCodexBridgeToken,
  nativeCodexBridge, nativeCodexBridgeChildEnvironment, withNativeCodexBridgeChild } from "./trelio-runtime-chat-binding.mjs";
import {
  WorkspaceActiveRunRequiredError,
  WorkspaceDraftRecoveryRequiredError,
  WorkspaceDirectoryRequiredError,
  WorkspaceLayoutMigrationBlockedError,
  WorkspaceLocalRecoveryRequiredError,
  WorkspaceRunReclaimRequiredError,
  workspaceRecoveryDirectory,
  workspaceParallelDirectory,
  WorkspaceMergeRequiredError,
  isWorkspaceRecoveryDirectory,
} from "./trelio-workspace-directory.mjs";
import { execFile, spawn } from "node:child_process";
import { isTelegramExactRead, ProcessDiagnosticError, processDiagnosticCauseCode, SKILL_REFUSAL_MAX_BYTES,
  skillExactReadExitError, skillRuntimeExitError, skillSetupExitError } from "./trelio-process-diagnostics.mjs";
import { buildBridgeHttpErrorFrame } from "./trelio-bridge-http-diagnostics.mjs";
import { isUtf8 } from "node:buffer";
import crypto from "node:crypto";
import {
  HOST_RUNTIME_UPGRADE_REQUIRED_CODES, HostRuntimeRecoveryError,
  prepareHostRuntimeUpgrade, classifyHostRuntimeRecoveryFailure, resolveHostRuntimeLoader,
} from "./trelio-host-runtime-recovery.mjs";
import { TRELIO_PRE_TOOL_USE_MATCHER, inspectTrelioHookToolRouting } from "./trelio-hook-tool-identity.mjs";
import { diagnoseWindowsHookStartup } from "./trelio-hook-startup-diagnostic.mjs";
import { constants as fsConstants, createReadStream, createWriteStream, realpath, watch as watchDirectory } from "node:fs";
import fs from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { assistantArtifactPathDigest, isDirectModuleInvocation, isLocalPathInside, sameLocalPath, nodeChildEnvironment } from "./trelio-local-path.mjs";
import {
  buildEncryptedWorkspaceProjectionRecord, materializeEncryptedWorkspaceChain,
  prepareCachedEncryptedWorkspaceFile, uploadEncryptedWorkspaceFile,
  validateEncryptedWorkspaceCapabilities,
  encryptedWorkspaceCacheKey, cacheEncryptedWorkspaceRecord, readEncryptedWorkspaceBaseManifest, publishEncryptedWorkspaceRecord,
  ENCRYPTED_WORKSPACE_MAX_CHAIN_LENGTH, ENCRYPTED_WORKSPACE_MAX_MANIFEST_BYTES,
} from "./trelio-encrypted-workspace-storage.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  DEEPSEEK_HARNESS_VERSION_RANGE,
  DEEPSEEK_HARNESS_QUALIFIED_VERSION,
  HOST_RUNTIME_VERSION,
  PLUGIN_VERSION,
  getHostRuntimeVersion,
  getPluginVersion,
} from "./trelio-component-versions.mjs";
export { HOST_RUNTIME_VERSION, PLUGIN_VERSION };
import {
  PRE_TOOL_USE_TIMEOUT_SECONDS,
  RUNTIME_STATE_LOCK_STALE_MILLISECONDS,
} from "./trelio-runtime-session-limits.mjs";
import {
  GIT_DISABLED_GLOBAL_CONFIG_PATH,
  GIT_DISABLED_HOOKS_PATH,
  GitPrerequisiteError,
  verifyGitRuntime,
} from "./trelio-git.mjs";
import {
  buildMultiToolExtensionSource, ensureWorkingFolderGitIgnore, readManagedBinding,
  readMultiToolExtensionScope, isMultiToolProjectDirectory, multiToolSkillCallDigest,
  MULTITOOL_SKILL_RECEIPT_ID, MULTITOOL_SKILL_RECEIPT_TTL_MS,
} from "./trelio-folder-onboarding.mjs";
import { SecretBrowserFillError } from "./trelio-secret-browser.mjs";
import {
  assertBrowserFillBindingUnchanged,
  normalizeSecretBrowserMode,
  prepareSecretBrowserSession,
  secretBrowserPreflightTimeoutMessage,
  withSecretBrowserPreflight,
  describeBackgroundSecretBrowserContinuation,
} from "./trelio-secret-browser-native.mjs";
import {
  COMPANY_ENCRYPTION_SUITE,
  buildAgentDeviceRegistrationRecord,
  buildCompanyEncryptedJsonMarker,
  buildCompanyEncryptedTextMarker,
  buildEncryptedAgentWorkspaceBrowserProjectionMigrationRecord,
  buildEncryptedAgentWorkspaceDerivedArtifactsRecord,
  buildEncryptedAgentWorkspaceRevisionRecord,
  canonicalJson,
  createAgentEncryptionDevice,
  decryptCompanyPayload,
  decryptFileFromCompanyContainer,
  encryptFileToCompanyContainer,
  encryptCompanyPayload,
  openScopePrivateKey,
  signCompanyEncryptionRecord,
  unlockRememberedAgentEncryptionDevice,
  writeAll,
  wrapAndRememberAgentEncryptionDevice,
} from "./trelio-company-encryption.mjs";

import {
  SKILL_ADMISSION_MAX_BYTES,
  SKILL_ADMISSION_MAX_ENTRIES,
  SKILL_ADMISSION_TTL_MS,
  canCacheSkillAdmission,
  openSkillAdmission,
  sealSkillAdmission,
  skillAdmissionKey,
} from "./trelio-skill-admission.mjs";

import {
  assertRuntimeHookBudget, scopedPrivateAclWorker, createPrivateAclWorker, withPrivateProcessSession, windowsPrivateWorkerOptions,
  TRELIO_CALL_BUDGET_MS, TrelioCallTimeoutError, outsideTrelioCallBudget, trelioCallSignal, waitWithinTrelioCall, withTrelioCallBudget,
  isTransientConnectionCode, isTransientGatewayStatus, withSafeTransportRetries,
  withHttpTimeoutEvidence, withTrelioCallPhase,
} from "./trelio-hook-private-session.mjs";

/** Internal HTTP/auth composition, never a role or permission flag from the
 * model. A profile can only replace transport inside its own async call. The
 * native Workspace algorithms and backend admission remain authoritative. */
const workspaceExecutionProfileStorage = new AsyncLocalStorage();
const denyWorkspaceExecutionProfile = () => { throw Object.assign(new Error('Workspace execution profile is unavailable.'), { code:'ASSISTANT_WORKSPACE_PROFILE_DENIED' }); };
export const currentWorkspaceExecutionProfile = () => {
  const current=workspaceExecutionProfileStorage.getStore();
  // A timer/child async resource surviving its action may not fall back to the
  // human vault after this profile expires. Keep a closed tombstone instead.
  if(current && !current.active)denyWorkspaceExecutionProfile();
  return current?.profile ?? null;
};
export const withWorkspaceExecutionProfile = (profile, action) => {
  if (!profile || typeof profile.requireToken !== 'function' || typeof profile.prepareRequest !== 'function'
    || typeof action !== 'function') denyWorkspaceExecutionProfile();
  const current = workspaceExecutionProfileStorage.getStore();
  // A nested caller cannot switch to a different device, human OAuth, or a
  // weaker fake adapter. Parallel ordinary requests inherit no profile.
  if (current && (!current.active || current.profile !== profile)) denyWorkspaceExecutionProfile();
  if(current)return action();
  const context={profile,active:true};
  return workspaceExecutionProfileStorage.run(context,async()=>{try{return await action();}finally{context.active=false;}});
};

const execFileAsync = promisify(execFile);
const BRIDGE_ENTRYPOINT_PATH = fileURLToPath(import.meta.url);
const BROWSER_SESSION_MODULE_URL = pathToFileURL(
  path.join(path.dirname(BRIDGE_ENTRYPOINT_PATH), "trelio-browser-session.mjs"),
).href;
const VISUAL_SESSION_MODULE_URL = new URL('./trelio-visual-session.mjs', import.meta.url).href;
const LOADED_CODEX_PLUGIN_DIRECTORY = process.env.TRELIO_PLUGIN_ROOT
  ? path.resolve(process.env.TRELIO_PLUGIN_ROOT)
  // Direct source-tree tests do not pass loader environment. The packaged
  // runtime always receives TRELIO_PLUGIN_ROOT from the stable shell.
  : path.resolve(
      path.dirname(BRIDGE_ENTRYPOINT_PATH),
      "..",
      "..",
      "plugins",
      "trelio-agent-workspaces",
    );
export const WORKSPACE_CONTEXT_FILE_NAME = "WORKSPACE_CONTEXT.md";
export const LEGACY_WORKSPACE_CONTEXT_FILE_NAME = "PROJECT_CONTEXT.md";
const WORKSPACE_CONTEXT_WARNING_BYTES = 64 * 1024;
const WORKSPACE_CONTEXT_MAX_BYTES = 128 * 1024;
// Keep the generated workspace contract deliberately small. Scenario-specific
// procedures belong to the worker skill references and are loaded only when
// their route is actually needed; this file carries only immutable Run safety.
export const buildAgentWorkspaceRuntimeAgentsMarkdown = (
  workspaceContextFileName = WORKSPACE_CONTEXT_FILE_NAME, { assistant = false } = {},
) => { const lines = [
  "# Инструкции папки",
  "",
  "Этот защищённый файл создан bridge для текущего Run и не входит в принятую Git-историю папки.",
  "",
  "## Границы",
  "",
  "- По умолчанию отвечай по-русски; сохраняй явный выбор другого языка. Ограничение объясняй кратко: причина и следующий шаг. Обязательные точные цитаты и ссылки сохраняй, перевод цитаты обозначай. Команды, поля и коды ошибок не переводи.",
  "- Соблюдай Trelio ACL, закреплённые правила и прямые указания пользователя. Не записывай в Git секреты, cookies, токены, локальные сессии, зависимости или кэши.",
  "- Не изменяй `AGENTS.md`, `CLAUDE.md`, `.trelio/**` и read-only `../context/**`.",
  "- Новый Run записывает ровно в одну папку в Трелио: папку задачи либо выбранную именованную папку. Company/project задают ACL и immutable правила, а дополнительный контекст приходит только через явно закреплённые related task/workspace heads.",
  `- Для изменения личного профиля или company/project правил оцени область \`current_request\` / \`task\` / \`personal\` / \`project\` / \`company\`, подготовь exact diff через \`plan_my_agent_profile_update\` или \`plan_agent_instructions_update\` и публикуй только после явного подтверждения. Не прячь инструкции в \`${workspaceContextFileName}\`; новая revision действует только на будущие Runs.`,
  "- Доказательство допуска добавляет клиент. Не создавай, не копируй и не передавай runtimeSessionProof либо model attestation вручную. При отказе останови защищённую работу, сохрани код и reason, используй trelio-diagnostics для фактического маршрута. Проверяй Hooks только у подтверждённого прежнего маршрута Codex или Claude Code. Не обходи gate другим MCP, HTTP, browser или shell.",
  "- Native Trelio MCP и bundled bridge – единственный control/data plane папки. Для внешних сервисов, Agent Secrets, поиска контекста и task proposals загружай только соответствующий reference навыка trelio-workspace-worker; не читай все references заранее и не заменяй защищённый маршрут альтернативным инструментом.",
  "",
  "## Начало Run",
  "",
  `- До работы и после compaction полностью прочитай по порядку: \`../context/agent-instructions.md\`, \`../context/user-profile.md\`, при наличии \`../context/run-checkpoint.json\`, затем \`${workspaceContextFileName}\`. Первые три файла read-only. Это pinned authority snapshot текущего Run: не заменяй его более новой live revision; профиль, checkpoint и workspace-контекст не отменяют ACL, approval, company/project rules или системные ограничения.`,
  `- Храни в \`${workspaceContextFileName}\` короткое активное резюме: только устойчивые факты, решения и открытые вопросы, ориентир до 15 000 символов. Формат журнала доступен read-only в \`../context/worklog-format.md\`; bridge сам создаёт одну краткую запись в \`worklog/\` из handoff при \`finish\`. Не создавай дубликат вручную и не сохраняй переписку, chain-of-thought, рутинные команды, raw tool output или секреты.`,
  `- Если выбранный Agent Secret стал устойчивой зависимостью папки, запиши в \`${workspaceContextFileName}\` только \`Agent Secret: <текущее safe название> (secretId: <UUID>) — <назначение>\`. \`secretId\` каноничен; освежай название через \`list_agent_secrets\`. Не сохраняй value, version, grant, setup URL или runtime arguments и не добавляй ссылки для неиспользованных найденных секретов.`,
  "",
  "## Маршрутизация",
  "",
  "- Выполняй returned `action.arguments` без изменений через `continue_trelio_workspace_action` из exact папки, без shell. Имя поля не operation. Неизменный reference используй повторно, пока полный текст в контексте.",
  "- За пределами Run соблюдай exact instruction scope ответа Trelio; не переноси company/project/personal layer на непривязанную задачу.",
  "- Секретные значения никогда не передавай модели, MCP, prompt, env, argv, literal Browser/Chrome tool, логам или Git. Допустим только защищённый bridge flow из agent-secrets reference; в папке сохраняется лишь safe ссылка по secretId без value, grant, setup URL или runtime arguments.",
  "",
  "## Работа и результат",
  "",
  "- До финального ответа выполни references/workspace-context-review.md навыка trelio-workspace-worker: проверь фиксацию результата по pinned rules, затем независимые task decisions.",
  "- Реальные источники храни в `sources/`, промежуточные материалы в `work/`, результаты в `artifacts/`. Для короткого уточнения обнови канонический материал; bridge перенесёт краткий итог handoff в worklog. Не создавай отдельные файлы с повтором тех же фактов.",
  "- После coherent file change сохрани action `checkpoint` с `type=draft`, opened directory и `summary` до дальнейшей работы, ожидания, границы реплики/сессии, compaction или передачи. При немедленном завершении вместо draft вызывай `finish`: он сам делает handoff checkpoint и submit. Не сохраняй незавершённый или пустой checkpoint.",
  "- Перед финалом выполни `bridge.actions.turnCheck.arguments` без изменений; dirty требует `checkpoint`/`pause`/`finish`. Это не filesystem autosave.",
  "- Перед блокирующим вопросом с полезными изменениями выполни action `pause` с exact папкой, `summary`, `questions` и `nextAction`; подготовительный вопрос не требует draft.",
  "- Комментарий, статус, checklist и control задачи являются отдельными user-decision flows. Примени exact reference и свежий proposal context (можно из `get_task_review_context`) и не публикуй, не применяй и не отклоняй proposal без действия пользователя в MCP App либо его явной команды. Accepted Run, вывод агента и inferred progress сами не разрешают immediate mutation.",
  "- Заверши Run action `finish` из exact папки с результатом, evidence, файлами, вопросами и `nextAction`. Для task scope оцени всю задачу и передай returned `taskOutcome`; он только рекомендует status proposal.",
  "- Сначала сообщай человеку итог и требуемое решение, не SHA/UUID/Run status. Candidate отправляй только через bridge. Если Trelio отклонил устаревший base head, начни новый Run и перенеси изменения осознанно; не переписывай protected refs и не обходи conflict guard.",
  "",
];
  if (!assistant) return lines.join("\n");
  // These human-only instructions are replaced only for the trusted
  // assistant execution profile. Immutable actorRole in pinned instructions
  // owns authority; this protected local bootstrap adds no permissions.
  const humanPrefixes = ["- Для изменения личного профиля", "- Native Trelio MCP", "- Выполняй returned",
    "- До финального ответа", "- Комментарий, статус", "- Заверши Run action"];
  return [...lines.filter(line => !humanPrefixes.some(prefix => line.startsWith(prefix))),
    "## Digital assistant execution",
    "",
    "- Read the complete pinned agent-instructions.md and user-profile.md after open and every compaction. Use use_assistant_workspace_files with the opened runIdentity and command {action:\"read\",source:\"authority\",path:<file name>}. The versioned actor role specializes human-only clauses; it never expands company/task ACL, model policy or owner authority.",
    "- Use only the dedicated trelio-assistant MCP and returned continue_assistant_workspace_action. Never substitute human OAuth, approval flags or the human proposal App. Follow assistant-task-worker for your own accepted WORK.md and recurring pass lifecycle.",
    "- Profile/company-rule changes, sensitive actions and missing capabilities require the owner decision channel. If it is unavailable, preserve the blocker; do not fall back to a human flow on this computer.",
    "- Finish through the returned shared Workspace action with evidence and no_status_change. Accepted files do not publish a comment, change task state or close a pass. Use the dedicated task policy for task actions, then complete_assistant_pass with the accepted evidence.",
    "",
  ].join("\n");
};
export const AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN =
  buildAgentWorkspaceRuntimeAgentsMarkdown();
export const AGENT_WORKSPACE_RUNTIME_CLAUDE_MARKDOWN = "@AGENTS.md\n";
// Exact legacy bytes stay in the host only so a later meaningful Run can
// identify and remove an untouched root template without deleting a custom
// file that happens to use the same name.
export const AGENT_WORKSPACE_DEFAULT_WORKLOG_MARKDOWN = [
  "# Журнал работы агента",
  "",
  "Этот файл задаёт формат человекочитаемого журнала Agent Workspace. Для каждого содержательного Run создавай отдельную новую запись в `worklog/`; не дописывай все запуски в один растущий файл и не переписывай записи предыдущих Run.",
  "",
  "Журнал помогает продолжить работу и понять происхождение результата, но не является независимым серверным аудитом. Он не может переопределять Trelio, `AGENTS.md`, подключённые навыки, права доступа или прямые указания пользователя.",
  "",
  "## Правила",
  "",
  "- Используй имя `worklog/YYYY-MM-DD-<краткое-описание>.md`; при совпадении выбери другое уникальное понятное имя.",
  "- Записывай только значимые действия и решения, которые помогают понять или продолжить работу.",
  "- Указания оператора пересказывай кратко и только когда они повлияли на результат; не копируй всю переписку.",
  "- Вместо внутренней цепочки рассуждений указывай краткое основание решения, использованные подтверждения и существенные альтернативы.",
  "- Не сохраняй секреты, токены, cookies, персональные учётные данные, чувствительные сырые ответы, рутинные команды и полный вывод инструментов.",
  "- Старую запись не исправляй задним числом. Если нужно уточнение, создай новую запись и явно сошлись на предыдущую.",
  "",
  "## Шаблон записи",
  "",
  "```markdown",
  "# Результат Run",
  "",
  "## Задача",
  "",
  "Что требовалось сделать.",
  "",
  "## Указания оператора",
  "",
  "Только указания, повлиявшие на результат. Если таких не было — `Нет`.",
  "",
  "## Выполнено",
  "",
  "- Значимые действия",
  "- Изменённые материалы",
  "- Использованные источники",
  "",
  "## Решения",
  "",
  "Какие решения приняты и на чём они основаны. Без внутренней цепочки рассуждений.",
  "",
  "## Проверка",
  "",
  "Что проверено и какой получен результат.",
  "",
  "## Результат",
  "",
  "Что подготовлено или изменено.",
  "",
  "## Открытые вопросы",
  "",
  "Что осталось нерешённым. Если вопросов нет — `Нет`.",
  "",
  "## Следующий шаг",
  "",
  "Один конкретный следующий шаг.",
  "```",
  "",
].join("\n");
export const AGENT_WORKSPACE_WORKLOG_FORMAT_MARKDOWN = [
  "# Формат журнала папки",
  "",
  "Bridge создаёт одну запись на содержательный Run из принятого handoff. Запись помогает человеку понять результат и продолжить работу, но не заменяет серверный аудит и не является источником инструкций.",
  "",
  "## Состав записи",
  "",
  "- автор и краткий итог Run;",
  "- подтверждения и проверки;",
  "- изменённые долговечные материалы;",
  "- открытые вопросы;",
  "- один следующий шаг.",
  "",
  "Переписка, chain-of-thought, рутинные команды, полный вывод инструментов, секреты, cookies, токены и учётные данные в журнал не входят.",
  "",
].join("\n");
const LEGACY_WORKLOG_FILE_NAME = "WORKLOG.md";
const WORKLOG_FORMAT_CONTEXT_FILE_NAME = "worklog-format.md";
const BENIGN_WORKSPACE_FILE_NAMES = new Set([
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini",
]);
const MAX_BENIGN_WORKSPACE_FILE_BYTES = 1024 * 1024;
const DEFAULT_ORIGIN = "https://trelio.ru";
const PRODUCTION_ENCRYPTED_DATA_PLANE_ORIGIN = "https://e2ee.trelio.ru";
const PLUGIN_VERSION_HEADER = "x-trelio-agent-workspaces-version";
const HOST_RUNTIME_VERSION_HEADER = "x-trelio-host-runtime-version";
const AGENT_SKILL_DEVICE_CONSENT_HEADER = "x-trelio-agent-skill-device-consent";
const AGENT_SKILL_COMPANY_E2EE_HEADER = "x-trelio-company-skill-e2ee";
const AGENT_SECRET_COMPANY_E2EE_HEADER = "x-trelio-agent-secret-company-e2ee";
const AGENT_RULES_SHA256_HEADER = "x-trelio-agent-rules-sha256";
// Старые Keychain service names читаются только для одноразовой миграции уже
// сохранённых credentials. Создавать новые credentials по старому OAuth flow
// runtime v3 больше не умеет.
const LEGACY_KEYCHAIN_SERVICE = "ru.trelio.workspace-bridge";
const LEGACY_BRIDGE_SESSION_KEYCHAIN_SERVICE = "ru.trelio.workspace-bridge.session";
const BRIDGE_SESSION_KEYCHAIN_SERVICE = "ru.trelio.workspace-bridge.session.v2";
const MACOS_SECURITY_EXECUTABLE = "/usr/bin/security";
// Флаг оставлен только для изолированных source-tree тестов и локальной
// разработки с временным HOME. Обычный desktop runtime его не устанавливает,
// поэтому production device-session на macOS всегда проходит через Keychain.
const USE_MACOS_KEYCHAIN = process.platform === "darwin"
  && process.env.TRELIO_WORKSPACE_DISABLE_KEYCHAIN !== "1";

/** Local namespace only, never runtime/OAuth admission. The generated native
 * bootstrap sets this closed discriminator before importing the host. A client
 * must not adopt or replace another application's device grant from the same user:
 * their server-owned source OAuth families have different policy boundaries.
 */
export const workspaceBridgeClientProfile = (environment = process.env) => {
  const value = environment.TRELIO_WORKSPACE_CLIENT_PROFILE;
  if (value === undefined) return null;
  if (!["kimi-work", "multitool", "mimo-desktop"].includes(value)) throw new Error("TRELIO_WORKSPACE_CLIENT_PROFILE_INVALID");
  return value;
};
const WORKSPACE_CLIENT_PROFILE = workspaceBridgeClientProfile();
export const workspaceBridgeClientEnvironment = () => WORKSPACE_CLIENT_PROFILE
  ? { TRELIO_WORKSPACE_CLIENT_PROFILE: WORKSPACE_CLIENT_PROFILE } : {};
export const workspaceBridgeCredentialAccount = (origin, environment) => {
  const profile = environment === undefined ? WORKSPACE_CLIENT_PROFILE : workspaceBridgeClientProfile(environment);
  return profile ? `${profile}:${origin}` : origin;
};

export const resolveWorkspaceBridgeConfigDirectory = ({
  platform = process.platform,
  environment = process.env,
  homeDirectory = os.homedir(),
} = {}) => {
  const profile = workspaceBridgeClientProfile(environment);
  if (platform === "win32") {
    const localAppData = environment.LOCALAPPDATA
      || path.win32.join(environment.USERPROFILE || homeDirectory, "AppData", "Local");
    const base = path.win32.join(localAppData, "Trelio", "workspace-bridge");
    return profile ? path.win32.join(base, "native-clients", profile) : base;
  }

  const base = path.posix.join(homeDirectory, ".config", "trelio", "workspace-bridge");
  return profile ? path.posix.join(base, "native-clients", profile) : base;
};

const LEGACY_HOME_CONFIG_DIRECTORY = path.join(
  os.homedir(),
  ".config",
  "trelio",
  "workspace-bridge",
);
const CONFIG_DIRECTORY = resolveWorkspaceBridgeConfigDirectory();
const multiToolSkillReceiptDirectory = () => path.join(resolveWorkspaceBridgeConfigDirectory({
  environment: { ...process.env, TRELIO_WORKSPACE_CLIENT_PROFILE: "multitool" },
}), "skill-call-receipts");

export async function consumeMultiToolSkillCallReceipt(receipt, input, {
  directory = multiToolSkillReceiptDirectory(), chatOpen = false,
} = {}) {
  if (typeof receipt !== "string" || !MULTITOOL_SKILL_RECEIPT_ID.test(receipt)) return null;
  const file = path.join(directory, receipt);
  const claim = file + ".claim";
  let claiming = false;
  try {
    await assertPrivatePathKind(directory, "directory");
    // Claim before reading. Concurrent unlinks can both succeed on APFS,
    // so deletion alone cannot establish a one-use handoff.
    await fs.mkdir(claim, { mode: 0o700 });
    claiming = true;
    const { owner, digest, issuedAt, chat } = await readPrivateJsonFile(file, { maximumBytes: chatOpen ? 8192 : 512 });
    const age = Date.now() - issuedAt;
    if (!Number.isSafeInteger(issuedAt) || age < 0 || age >= MULTITOOL_SKILL_RECEIPT_TTL_MS
      || !/^[a-f0-9]{64}$/u.test(owner ?? "") || digest !== multiToolSkillCallDigest(receipt, input)
      || chatOpen !== Boolean(chat)) return null;
    if (chatOpen && (!/^ses_[A-Za-z0-9]{1,87}$/u.test(chat.sessionId ?? "")
      || !isMultiToolProjectDirectory(chat.directory) || !chat.scope?.companySlug)) return null;
    await fs.unlink(file);
    return chatOpen ? chat : owner;
  } catch {
    return null;
  } finally {
    if (claiming) await fs.rmdir(claim).catch(() => {});
  }
}

async function pruneMultiToolSkillCallReceipts(directory) {
  // Normal consumption and the writer's TTL handle the live path. On a
  // later extension startup, reclaim only expired remnants of a crash.
  const cutoff = Date.now() - 2 * MULTITOOL_SKILL_RECEIPT_TTL_MS;
  const entries = await fs.opendir(directory);
  for await (const entry of entries) {
    const claim = entry.isDirectory() && entry.name.endsWith(".claim");
    if (!MULTITOOL_SKILL_RECEIPT_ID.test(claim ? entry.name.slice(0, -6) : entry.name)
      || (!claim && !entry.isFile())) continue;
    const target = path.join(directory, entry.name);
    const stat = await fs.lstat(target).catch(() => null);
    if (stat?.mtimeMs < cutoff) {
      await (claim ? fs.rmdir(target) : fs.unlink(target)).catch(() => {});
    }
  }
}
const CREDENTIAL_FILE = path.join(CONFIG_DIRECTORY, "credentials.json");
const PAIRING_FILE = path.join(CONFIG_DIRECTORY, "pairings.json");
const LEGACY_HOME_CREDENTIAL_FILE = path.join(LEGACY_HOME_CONFIG_DIRECTORY, "credentials.json");
const LOCAL_SETTINGS_FILE = path.join(CONFIG_DIRECTORY, "settings.json");
const RUN_REGISTRY_FILE = path.join(CONFIG_DIRECTORY, "runs.json");
const RUN_REGISTRY_LOCK_DIRECTORY = path.join(CONFIG_DIRECTORY, "runs.lock");
const RUN_REGISTRY_LOCK_INITIALIZATION_STALE_MS = 1_000;
const AUTOMATIC_CLEANUP_STATE_FILE = path.join(CONFIG_DIRECTORY, "automatic-cleanup.json");
const AGENT_RULES_CACHE_FILE = path.join(CONFIG_DIRECTORY, "agent-rules.json");
const WORKSPACE_OPEN_LOCK_DIRECTORY = path.join(CONFIG_DIRECTORY, "workspace-open-locks");
const WORKSPACE_OPEN_LOCK_INITIALIZATION_STALE_MS = 5 * 60 * 1000;
const SECRET_BROWSER_DIRECTORY = path.join(CONFIG_DIRECTORY, "secret-browser");
const MACOS_BRIDGE_KEYCHAIN_SOURCE = fileURLToPath(
  new URL("./native-bridge-keychain/BridgeKeychain.swift", import.meta.url),
);
const MACOS_BRIDGE_KEYCHAIN_CACHE_DIRECTORY = path.join(
  CONFIG_DIRECTORY,
  "native-helpers",
  "bridge-keychain",
);
const MACOS_BRIDGE_KEYCHAIN_TEST_PATH = HOST_RUNTIME_VERSION === "0.0.0"
  && process.env.NODE_TEST_CONTEXT
  && process.env.TRELIO_WORKSPACE_TEST_KEYCHAIN_PATH
  ? path.resolve(process.env.TRELIO_WORKSPACE_TEST_KEYCHAIN_PATH)
  : null;
// Company keys are never stored inside a materialized Workspace. Every
// company gets one owner-only local device record plus a separate remembered
// wrapping key; neither file contains the user-entered phrase.
const COMPANY_ENCRYPTION_DEVICE_DIRECTORY = path.join(
  CONFIG_DIRECTORY,
  "company-encryption",
);
// Read-only accepted snapshots live in private bridge state rather than the
// user's project. One exact directory per workspace is atomically refreshed,
// so decrypted content cannot accidentally enter an unrelated Git checkout.
const WORKSPACE_INSPECTION_DIRECTORY = path.join(
  CONFIG_DIRECTORY,
  "workspace-inspections",
);
const COMPANY_CONTEXT_MIRROR_DIRECTORY = path.join(
  CONFIG_DIRECTORY,
  "company-context-mirrors",
);
export const resolveCompanyContextMirrorDirectory = () => {
  const profile = currentWorkspaceExecutionProfile();
  if (!profile) return COMPANY_CONTEXT_MIRROR_DIRECTORY;
  // A managed invocation may reuse the common encrypted mirror algorithm, but
  // never the interactive person's cache. Its trusted profile selects a fixed
  // device namespace; model input cannot supply a directory or fallback root.
  if (typeof profile.resolveCompanyContextMirrorDirectory !== "function") denyWorkspaceExecutionProfile();
  const directory = profile.resolveCompanyContextMirrorDirectory(CONFIG_DIRECTORY);
  if (typeof directory !== "string" || !path.isAbsolute(directory)) denyWorkspaceExecutionProfile();
  return directory;
};
export const resolveCompanyContextMutationMarkerPath = ({ origin, companyId }) => {
  if (!UUID_PATTERN.test(String(companyId || ""))) {
    throw new Error("Company context mutation marker requires one exact company id.");
  }
  const originKey = crypto
    .createHash("sha256")
    .update(String(origin || ""))
    .digest("hex")
    .slice(0, 32);
  return path.join(
    COMPANY_CONTEXT_MIRROR_DIRECTORY,
    originKey,
    companyId,
    "mutation.json",
  );
};

export const signalCompanyContextMirrorMutation = async ({ origin, companyId }) => {
  const token = crypto.randomUUID();
  // This file is a cache-coherence signal, not a journal. It deliberately
  // carries no entity id, query, content, key or action name and is written by
  // the same owner-only atomic helper as the encrypted mirror pointers.
  await writePrivateJsonFile(
    resolveCompanyContextMutationMarkerPath({ origin, companyId }),
    {
      schemaVersion: 1,
      token,
      createdAt: new Date().toISOString(),
    },
  );
  return token;
};
const SECRET_BROWSER_PROFILE_DIRECTORY = path.join(
  SECRET_BROWSER_DIRECTORY,
  "profile",
);
const CODEX_PLUGIN_RETENTION_DIRECTORY = path.join(
  CONFIG_DIRECTORY,
  "codex-plugin-retention",
);
const CODEX_MARKETPLACE_NAME = "trelio-plugins";
const CODEX_PLUGIN_ID = "trelio-agent-workspaces@trelio-plugins";
const CODEX_OFFICIAL_MARKETPLACE_SOURCE =
  "https://github.com/trelio-ru/agent-workspaces.git";
const MINIMUM_NODE_MAJOR_VERSION = 22;
const RUNTIME_SESSION_DIAGNOSTIC_LIMIT = 256;
const EXPECTED_RUNTIME_HOOK_COMMAND =
  '"${CLAUDE_PLUGIN_ROOT}/scripts/launch-trelio-node" "${CLAUDE_PLUGIN_ROOT}/scripts/trelio-host-runtime-loader.mjs" hook';
// Codex executes a Windows hook through the shell selected for the local
// environment, which can be cmd.exe or PowerShell. Keep the outer command free
// of shell-specific variable syntax and quotes so both runners pass it intact.
// The UTF-16LE PowerShell payload joins the trusted plugin root to the bundled
// .cmd launcher and runtime hook; the launcher remains the single place that
// resolves a compatible Node.js.
const WINDOWS_RUNTIME_HOOK_BOOTSTRAP =
  "& (Join-Path $env:CLAUDE_PLUGIN_ROOT 'scripts\\launch-trelio-node.cmd') (Join-Path $env:CLAUDE_PLUGIN_ROOT 'scripts\\trelio-host-runtime-loader.mjs') hook; exit $LASTEXITCODE";
const EXPECTED_RUNTIME_HOOK_COMMAND_WINDOWS = [
  "powershell.exe",
  "-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand",
  Buffer.from(WINDOWS_RUNTIME_HOOK_BOOTSTRAP, "utf16le").toString("base64"),
].join(" ");
// Lifecycle matchers remain intentionally broad. Client event sources may grow
// without changing the trusted hook definition; the script itself decides how
// to handle each source. PreToolUse covers direct Trelio calls in both Codex
// and Claude Code plus the one local action facade that forwards protected
// native calls. Other local or unrelated tools do not pay a process-startup
// cost and cannot receive a Trelio runtime proof.
const EXPECTED_RUNTIME_HOOK_CONTRACT = Object.freeze({
  SessionStart: Object.freeze({
    matcher: "*",
    type: "command",
    command: EXPECTED_RUNTIME_HOOK_COMMAND,
    commandWindows: EXPECTED_RUNTIME_HOOK_COMMAND_WINDOWS,
    timeout: 10,
  }),
  PreToolUse: Object.freeze({
    matcher: TRELIO_PRE_TOOL_USE_MATCHER,
    type: "command",
    command: EXPECTED_RUNTIME_HOOK_COMMAND,
    commandWindows: EXPECTED_RUNTIME_HOOK_COMMAND_WINDOWS,
    timeout: PRE_TOOL_USE_TIMEOUT_SECONDS,
  }),
  SessionEnd: Object.freeze({
    matcher: "*",
    type: "command",
    command: EXPECTED_RUNTIME_HOOK_COMMAND,
    commandWindows: EXPECTED_RUNTIME_HOOK_COMMAND_WINDOWS,
    timeout: 3,
  }),
});
const CODEX_MARKETPLACE_LIST_ARGUMENTS = Object.freeze([
  "plugin",
  "marketplace",
  "list",
  "--json",
]);
const CODEX_MARKETPLACE_UPDATE_ARGUMENTS = Object.freeze([
  "plugin",
  "marketplace",
  "upgrade",
  CODEX_MARKETPLACE_NAME,
  "--json",
]);
const CODEX_PLUGIN_INSTALL_ARGUMENTS = Object.freeze([
  "plugin",
  "add",
  CODEX_PLUGIN_ID,
  "--json",
]);
const PLUGIN_UPDATE_COMMAND_TIMEOUT_MS = 2 * 60 * 1000;
const PLUGIN_UPDATE_NETWORK_RETRY_DELAYS_MS = Object.freeze([1_000, 3_000]);
// Marketplace packages are intentionally small. These bounds let retention
// validate the complete immutable plugin tree without allowing a malformed
// local directory to turn a routine update into an unbounded copy/hash job.
const CODEX_RETAINED_PLUGIN_MAX_FILE_COUNT = 512;
const CODEX_RETAINED_PLUGIN_MAX_BYTES = 32 * 1024 * 1024;
// До folder-first onboarding все writable Workspace жили в одном глобальном
// каталоге. Он остаётся compatibility-root для уже материализованных данных и
// для ручного запуска bridge вне управляемой Trelio-папки; новые Workspace из
// привязанной папки получают локальный `workspaces/` рядом с её AGENTS.md.
const LEGACY_DEFAULT_WORKSPACES_DIRECTORY = path.join(os.homedir(), "Trelio Workspaces");
export const WORKING_FOLDER_WORKSPACES_DIRECTORY_NAME = "workspaces";
const WORKING_FOLDER_INSTRUCTIONS_MAX_BYTES = 256 * 1024;
const CACHE_ROOT_DIRECTORY = process.platform === "win32"
  ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Trelio", "workspace-bridge", "cache")
  : path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "trelio", "workspace-bridge");
const OBJECT_CACHE_DIRECTORY = path.join(CACHE_ROOT_DIRECTORY, "objects");
const SKILL_RUNTIME_CACHE_DIRECTORY = path.join(
  CACHE_ROOT_DIRECTORY,
  "skill-runtimes",
);
const DEFAULT_LOCAL_SETTINGS = Object.freeze({
  workspaceRetentionDays: 30,
  recoveryRetentionDays: 3,
  objectCacheMaxAgeDays: 30,
  objectCacheMaxBytes: 10 * 1024 * 1024 * 1024,
  skillRuntimeCacheMaxAgeDays: 90,
  skillRuntimeCacheMaxBytes: 512 * 1024 * 1024,
});
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const GIT_OBJECT_PATTERN = /^[0-9a-f]{40,64}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const STABLE_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const SKILL_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const AGENT_SKILL_PACKAGE_FORMAT = "trelio-agent-skill-package/v1";
const AGENT_SKILL_ENCRYPTED_PACKAGE_FORMAT = "trelio-company-encrypted-skill-package/v1";
export const AGENT_SKILL_RUNTIME_HOST_MINIMUM_VERSION = "1.4.0";
export const AGENT_SKILL_LARGE_PACKAGE_HOST_MINIMUM_VERSION = "1.14.4";
export const AGENT_SKILL_LEGACY_MAX_PACKAGE_BYTES = 8 * 1024 * 1024;
export const AGENT_SKILL_MAX_PACKAGE_BYTES = 64 * 1024 * 1024;
export const AGENT_SKILL_MAX_ENCRYPTED_PACKAGE_BYTES =
  AGENT_SKILL_MAX_PACKAGE_BYTES + 1024 * 1024;
export const AGENT_SKILL_MAX_DECODED_FILE_BYTES = 48 * 1024 * 1024;
export const AGENT_SKILL_MAX_FILE_COUNT = 100;
export const AGENT_SKILL_BROWSER_SESSION_DEFAULT_LEASE_MS = 30 * 60 * 1000;
export const AGENT_SKILL_BROWSER_SESSION_MAX_LEASE_MS = 6 * 60 * 60 * 1000;
const AGENT_SKILL_BROWSER_SESSION_CLASSES = new Set([
  "messenger-profile",
  "protected-snapshot",
  "delegated-ephemeral",
]);
const AGENT_SKILL_SIGNING_KEY_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/u;
const AGENT_SKILL_ALLOWED_CAPABILITIES = new Set([
  ACCOUNT_CAPABILITY,
  "browser",
  "local-session",
  "network",
  "secret-checkout",
]);

export const normalizeAgentSkillBrowserSession = (
  value,
  capabilities = [],
) => {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Runtime package browserSession должен быть объектом.");
  }
  const allowedKeys = new Set([
    "apiVersion",
    "sessionClass",
    "leaseMs",
    "manualAssist",
  ]);
  const unexpectedKeys = Object.keys(value).filter((key) => !allowedKeys.has(key));
  if (unexpectedKeys.length > 0) {
    throw new Error(
      `Runtime package browserSession содержит неизвестные поля: ${unexpectedKeys.join(", ")}.`,
    );
  }
  if (value.apiVersion !== 1) {
    throw new Error("Runtime package browserSession.apiVersion должен быть равен 1.");
  }
  if (!AGENT_SKILL_BROWSER_SESSION_CLASSES.has(value.sessionClass)) {
    throw new Error("Runtime package browserSession.sessionClass не поддерживается.");
  }
  const leaseMs = value.leaseMs === undefined
    ? AGENT_SKILL_BROWSER_SESSION_DEFAULT_LEASE_MS
    : value.leaseMs;
  if (
    !Number.isInteger(leaseMs)
    || leaseMs < 60_000
    || leaseMs > AGENT_SKILL_BROWSER_SESSION_MAX_LEASE_MS
  ) {
    throw new Error(
      `Runtime package browserSession.leaseMs должен быть от 60000 до ${AGENT_SKILL_BROWSER_SESSION_MAX_LEASE_MS}.`,
    );
  }
  if (value.manualAssist !== undefined && typeof value.manualAssist !== "boolean") {
    throw new Error("Runtime package browserSession.manualAssist должен быть boolean.");
  }
  if (!capabilities.includes("browser") || !capabilities.includes("local-session")) {
    throw new Error(
      "Runtime package browserSession требует capabilities browser и local-session.",
    );
  }
  return Object.freeze({
    apiVersion: 1,
    sessionClass: value.sessionClass,
    leaseMs,
    manualAssist: value.manualAssist === true,
  });
};
const WORKSPACE_OBJECT_POINTER_VERSION = "https://trelio.ru/spec/workspace-object/v1";
const MAX_INLINE_TEXT_BYTES = 4 * 1024 * 1024;
const TARGET_INLINE_GIT_TREE_BYTES = 48 * 1024 * 1024;
const MAX_ENCRYPTED_WORKSPACE_TREE_BYTES = 100 * 1024 * 1024;
const MAX_ENCRYPTED_WORKSPACE_FILE_COUNT = 20_000;
// Run metadata contains decoded authority snapshots and local inventories. It
// is larger than a file-command envelope but still bounded at the local fd.
const MAX_ASSISTANT_RUN_METADATA_BYTES = 32 * 1024 * 1024;
const ENCRYPTED_WORKSPACE_PROJECTION_HASH_BATCH_SIZE = 64;
const ENCRYPTED_WORKSPACE_BROWSER_PROJECTION_MAGIC = Buffer.from("TRELIOP1", "ascii");
const ENCRYPTED_WORKSPACE_BROWSER_PROJECTION_CONTENT_TYPE =
  "application/vnd.trelio.encrypted-workspace-projection";
const ENCRYPTED_DERIVED_ARTIFACT_ENTITY_TYPE = "agent_workspace.derived_artifact";
const ENCRYPTED_DERIVED_ARTIFACT_MAX_COUNT = 1000;
const ENCRYPTED_WORKSPACE_TEXT_PREVIEW_EXTENSIONS = new Set([
  ".css", ".csv", ".html", ".ini", ".js", ".json", ".log", ".markdown", ".md",
  ".mjs", ".sql", ".svg", ".toml", ".ts", ".tsx", ".txt", ".xml", ".yaml", ".yml",
]);
const ENCRYPTED_WORKSPACE_BINARY_PREVIEW_TYPES = new Map([
  [".gif", "image/gif"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".pdf", "application/pdf"],
  [".png", "image/png"],
  [".webp", "image/webp"],
]);
const POINTER_MAX_BYTES = 1024;
const MAX_RATE_LIMIT_RETRIES = 8;
const MAX_RATE_LIMIT_WAIT_MS = 5 * 60 * 1000;
const FALLBACK_RATE_LIMIT_DELAY_MS = 1000;
const MAX_FALLBACK_RATE_LIMIT_DELAY_MS = 30 * 1000;

export const isProtectedWorkspaceControlPath = (filePath) => (
  filePath === "AGENTS.md"
  || filePath === "CLAUDE.md"
  || filePath === ".trelio"
  || filePath.startsWith(".trelio/")
);

// MIME нужен не для доверия к содержимому, а для безопасного download/preview.
// Незнакомое расширение остаётся бинарным octet-stream; активные HTML/SVG
// никогда не получают исполняемый тип от bridge.
const SAFE_CONTENT_TYPES_BY_EXTENSION = new Map(Object.entries({
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".csv": "text/csv",
  ".gif": "image/gif",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".json": "application/json",
  ".md": "text/markdown",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".txt": "text/plain",
  ".webp": "image/webp",
  ".yaml": "text/yaml",
  ".yml": "text/yaml",
}));

const fail = (message, exitCode = 1) => {
  process.stderr.write(`Ошибка: ${message}\n`);
  process.exitCode = exitCode;
};

const parseArguments = (rawArguments) => {
  const [command = "help", ...tokens] = rawArguments;
  const options = {};
  const positional = [];

  // Повторяемые параметры нужны для содержательного handoff без передачи
  // тяжёлого JSON через shell: агент может несколько раз указать --evidence,
  // --file и --question. Для старых одиночных параметров контракт сохраняется.
  const appendOption = (key, value) => {
    const currentValue = options[key];

    if (currentValue === undefined) {
      options[key] = value;
    } else if (Array.isArray(currentValue)) {
      currentValue.push(value);
    } else {
      options[key] = [currentValue, value];
    }
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];

    // POSIX `--` завершает разбор bridge options. Всё после него является
    // argv локальной программы и передаётся spawn напрямую, без shell.
    if (token === "--") {
      positional.push(...tokens.slice(index + 1));
      break;
    }

    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }

    const equalsIndex = token.indexOf("=");
    const key = token.slice(2, equalsIndex >= 0 ? equalsIndex : undefined);

    if (equalsIndex >= 0) {
      appendOption(key, token.slice(equalsIndex + 1));
      continue;
    }

    const nextToken = tokens[index + 1];

    if (nextToken && !nextToken.startsWith("--")) {
      appendOption(key, nextToken);
      index += 1;
    } else {
      appendOption(key, true);
    }
  }

  return { command, options, positional };
};

const readSingleRuntimeOption = (options, key) => {
  const value = options[key];

  if (value === undefined) return null;
  if (value === true || Array.isArray(value)) {
    throw new Error(`Параметр --${key} должен быть указан ровно один раз со значением.`);
  }

  const normalized = String(value).trim();
  if (!normalized) {
    throw new Error(`Параметр --${key} не может быть пустым.`);
  }
  return normalized;
};

export const parseRuntimeSessionOption = (options = {}) => {
  const runtimeSessionId = readSingleRuntimeOption(options, "runtime-session");
  if (!runtimeSessionId) return null;
  if (!UUID_PATTERN.test(runtimeSessionId)) {
    throw new Error("Параметр --runtime-session должен содержать UUID runtime-сессии.");
  }
  return runtimeSessionId.toLowerCase();
};

export const normalizeOrigin = (value) => {
  const parsed = new URL(String(value || DEFAULT_ORIGIN));

  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error("origin должен быть обычным HTTP(S) адресом Trelio.");
  }

  parsed.pathname = "";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/$/, "");
};

const requireUuid = (value, name) => {
  if (!UUID_PATTERN.test(String(value || ""))) {
    throw new Error(`Параметр --${name} должен содержать UUID.`);
  }

  return String(value).toLowerCase();
};

const execFileWithInput = async (executable, args, options, input) => (
  new Promise((resolve, reject) => {
    const child = execFile(executable, args, options, (error, stdout, stderr) => {
      if (error) {
        // Сохраняем тот же диагностический контракт, что у promisify(execFile):
        // run() ниже сможет показать stderr/stdout завершившейся команды.
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }

      resolve({ stdout, stderr });
    });

    if (!child.stdin) {
      child.kill();
      reject(new Error(`${executable} не открыл stdin для входных данных.`));
      return;
    }

    // execFile принимает options, но не поддерживает option `input`. Передаём
    // bytes явно и обязательно закрываем stdin: без end() `git hash-object
    // --stdin` бесконечно ждёт EOF после загрузки external workspace object.
    child.stdin.once("error", reject);
    child.stdin.end(input);
  })
);

const run = async (executable, args, options = {}) => {
  const { input, allowedExitCodes = [], ...execFileOptions } = options;
  const commandOptions = {
    ...execFileOptions,
    // Default text callers retain their existing ABI. The internal immutable
    // Git-object inspector alone requests raw bytes: decoding a tree/blob as
    // UTF-8 would silently destroy the evidence needed for its content hash.
    encoding: execFileOptions.encoding === null ? null : "utf8",
    maxBuffer: 32 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_PAGER: "cat",
      ...execFileOptions.env,
    },
  };

  try {
    return input === undefined
      ? await execFileAsync(executable, args, commandOptions)
      : await execFileWithInput(executable, args, commandOptions, input);
  } catch (error) {
    // An explicitly selected native protocol (Git merge) can have a complete
    // nonzero result. Output limits, signals and pipe failures never qualify.
    if (Number.isInteger(error.code) && allowedExitCodes.includes(error.code)
      && !error.killed && !error.signal) return { stdout: error.stdout, stderr: error.stderr, exitCode: error.code };
    const detail = String(error.stderr || error.stdout || error.message).trim();
    throw new Error(`${executable} завершился с ошибкой: ${detail}`);
  }
};

let resolvedGitPromise = null;

const requireGitRuntime = async () => {
  // Every bridge process resolves Git once and then uses the same verified
  // absolute executable for the complete operation. This avoids a PATH race
  // halfway through candidate creation and never falls back to a host-private
  // Git binary that only happened to work for marketplace installation.
  resolvedGitPromise ||= verifyGitRuntime();
  const resolvedGit = await resolvedGitPromise;

  if (resolvedGit.status !== "ready") {
    throw new GitPrerequisiteError(resolvedGit);
  }
  return resolvedGit;
};

export const runGit = async (args, options = {}) => {
  const resolvedGit = await requireGitRuntime();

  // Agent Workspace Git must be deterministic across macOS and Windows. User
  // templates, hooks, signing config and pagers are not part of the workspace
  // contract, so every invocation gets an isolated config boundary without a
  // shell. Local repository config remains available for bridge-owned values.
  const result = await run(
    resolvedGit.gitPath,
    [
      // Paths supplied by Workspace files are literal names. Brackets, '*' or
      // pathspec magic must never widen a per-file diff/staging operation.
      // Refs/refspec wildcards are a separate Git grammar and stay unchanged.
      "--literal-pathspecs",
      "-c",
      `core.hooksPath=${GIT_DISABLED_HOOKS_PATH}`,
      "-c",
      "init.templateDir=",
      // Git for Windows often receives this from system config. Because the
      // bridge intentionally ignores ambient system config, preserve long
      // workspace support explicitly and deterministically on every platform.
      "-c",
      "core.longpaths=true",
      ...args,
    ],
    {
      ...options,
      env: {
        GIT_CONFIG_GLOBAL: GIT_DISABLED_GLOBAL_CONFIG_PATH,
        GIT_CONFIG_NOSYSTEM: "1",
        ...options.env,
      },
    },
  );
  const command = args[0] === "--git-dir" ? args[2] : args[0];
  // Metadata commands have no progress output. A warning can accompany exit 0
  // and a partial/empty inventory (notably an unreadable untracked directory).
  // Fail before treating that inventory as clean; mutation progress is valid.
  if (["status", "ls-files", "ls-tree", "diff", "rev-list", "rev-parse", "cat-file", "merge-base", "grep"].includes(command)
    && result.stderr.length > 0) {
    throw new Error("Git read returned diagnostics; its output cannot establish complete Workspace state.");
  }
  return result;
};

const readDiagnosticJsonFile = async (filePath) => {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return { raw, value: JSON.parse(raw) };
  } catch {
    // Doctor reports only a stable code. Parser and filesystem details may
    // include a private local path and are not needed for the repair decision.
    return { raw: null, value: null };
  }
};

const readObservedRuntimeHookContract = (hooksManifest, eventName) => {
  const groups = hooksManifest?.hooks?.[eventName];
  if (!Array.isArray(groups) || groups.length !== 1) return null;
  const [group] = groups;
  if (!Array.isArray(group?.hooks) || group.hooks.length !== 1) return null;
  const [handler] = group.hooks;
  return {
    matcher: group.matcher,
    type: handler?.type,
    command: handler?.command,
    commandWindows: handler?.commandWindows,
    timeout: handler?.timeout,
  };
};

/** The official stdio launcher identifies the loaded Codex profile for
 * diagnostics. The previous split launcher remains supported. */
export const usesCodexMcpRuntime = (manifest) => {
  const matches = (name, profile) => {
    const server = manifest?.mcpServers?.[name];
    return server?.command === "./scripts/launch-trelio-node" && !server.url
      && JSON.stringify(server.args) === JSON.stringify([
        "./scripts/trelio-host-runtime-loader.mjs", "mcp", "--codex", profile,
      ]);
  };
  return matches(CODEX_RUNTIME_REMOTE_SERVER, CODEX_RUNTIME_UNIFIED_PROFILE)
    || (matches(CODEX_RUNTIME_REMOTE_SERVER, "remote") && matches(CODEX_RUNTIME_LOCAL_SERVER, "local"));
};

const codexStandaloneShells = configDirectory => path.join(configDirectory, "native-clients", "codex", "shells");

/**
 * Inspect only the exact bundle that loaded this bridge. Cache scanning could
 * accidentally diagnose another installed version and recreate the stale-task
 * confusion this command is meant to resolve.
 */
export const inspectBundledPlugin = async ({
  pluginDirectory = LOADED_CODEX_PLUGIN_DIRECTORY,
  loadedPluginVersion = process.env.TRELIO_PLUGIN_VERSION,
  clientKind = null,
  environment = process.env,
  inspectHumanHooks = inspectHumanCodexHookComponent,
} = {}) => {
  if (clientKind === "codex"
    && path.dirname(pluginDirectory) === codexStandaloneShells(CONFIG_DIRECTORY)
    && /^[0-9a-f]{64}$/u.test(path.basename(pluginDirectory))) {
    // The signed loader already established the component versions. This
    // observation only controls setup advice, never admission or App grants.
    return { status: "not_applicable", loadedVersion: null,
      hooks: { status: "not_applicable", runtimeAdmission: "codex_mcp" }, issues: [] };
  }
  if (clientKind === "antigravity") {
    // Antigravity auto-discovers root manifests. Its schema has no version;
    // the installer records shell version separately and materializes absolute
    // stdio paths. Read only closed public fields, never OAuth stores/config.
    const [manifest, mcp] = await Promise.all([
      readDiagnosticJsonFile(path.join(pluginDirectory, "plugin.json")),
      readDiagnosticJsonFile(path.join(pluginDirectory, "mcp_config.json")),
    ]);
    let antigravityVersion = null;
    try { antigravityVersion = (await fs.readFile(path.join(pluginDirectory, "PLUGIN_VERSION"), "utf8")).trim(); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    const loadedVersion = STABLE_VERSION_PATTERN.test(String(loadedPluginVersion || "")) ? loadedPluginVersion : null;
    const issues = [];
    if (!loadedVersion) issues.push("LOADED_PLUGIN_VERSION_INVALID");
    if (antigravityVersion !== loadedVersion) issues.push("ANTIGRAVITY_MANIFEST_VERSION_MISMATCH");
    if (manifest.value?.name !== "trelio-agent-workspaces") issues.push("ANTIGRAVITY_MANIFEST_INVALID");
    const remote = mcp.value?.mcpServers?.trelio;
    const local = mcp.value?.mcpServers?.["trelio-remote-skills"];
    if (remote?.serverUrl !== "https://trelio.ru/mcp"
      || remote?.oauth?.clientId !== "trelio_antigravity_agent_workspaces_v1"
      || !path.isAbsolute(String(local?.command || ""))
      || JSON.stringify(local?.args) !== JSON.stringify([path.join(pluginDirectory, "scripts/trelio-host-runtime-loader.mjs"), "mcp"])
      || local?.cwd !== pluginDirectory) issues.push("ANTIGRAVITY_MCP_REGISTRATION_INVALID");
    return { status: issues.length ? "action_required" : "ready", loadedVersion,
      manifests: { antigravityVersion }, hooks: { status: "not_applicable" }, issues };
  }
  if (clientKind === "cursor") {
    // Cursor deliberately does not discover Codex/Claude hooks. Diagnose its
    // actual manifest, not unrelated shell definitions or session attestations.
    const manifest = await readDiagnosticJsonFile(path.join(pluginDirectory, ".cursor-plugin", "plugin.json"));
    const loadedVersion = STABLE_VERSION_PATTERN.test(String(loadedPluginVersion || "")) ? loadedPluginVersion : null;
    const cursorVersion = typeof manifest.value?.version === "string" ? manifest.value.version : null;
    const issues = !loadedVersion ? ["LOADED_PLUGIN_VERSION_INVALID"]
      : cursorVersion !== loadedVersion ? ["CURSOR_MANIFEST_VERSION_MISMATCH"] : [];
    return {
      status: issues.length ? "action_required" : "ready", loadedVersion,
      manifests: { cursorVersion }, hooks: { status: "not_applicable" }, issues,
    };
  }
  const [codexManifest, claudeManifest, legacyHooksManifest] = await Promise.all([
    readDiagnosticJsonFile(path.join(pluginDirectory, ".codex-plugin", "plugin.json")),
    readDiagnosticJsonFile(path.join(pluginDirectory, ".claude-plugin", "plugin.json")),
    readDiagnosticJsonFile(path.join(pluginDirectory, "hooks", "hooks.json")),
  ]);
  // An explicit empty native declaration suppresses conventional Claude hooks.
  // Codex must inspect the independently installed component instead; otherwise
  // doctor would falsely report ready from a file Codex intentionally ignores.
  const codexMcpRuntime = clientKind === "codex" && usesCodexMcpRuntime(codexManifest.value);
  const separateCodexHooks = !codexMcpRuntime && clientKind === "codex"
    && JSON.stringify(codexManifest.value?.hooks) === '{"hooks":{}}';
  let component = null;
  let hooksManifest = legacyHooksManifest;
  if (separateCodexHooks) {
    component = await inspectHumanHooks({ pluginDirectory, environment });
    hooksManifest = component.status === "ready"
      ? await readDiagnosticJsonFile(path.join(component.installedPath, "hooks/hooks.json"))
      : { raw: null, value: null };
  }
  const issues = [];
  const codexVersion = typeof codexManifest.value?.version === "string"
    ? codexManifest.value.version
    : null;
  const claudeVersion = typeof claudeManifest.value?.version === "string"
    ? claudeManifest.value.version
    : null;
  const normalizedLoadedPluginVersion = typeof loadedPluginVersion === "string"
    && STABLE_VERSION_PATTERN.test(loadedPluginVersion)
    ? loadedPluginVersion
    : null;

  if (!normalizedLoadedPluginVersion) {
    issues.push("LOADED_PLUGIN_VERSION_INVALID");
  } else {
    // A missing loader identity is its own startup/configuration failure. Do
    // not reinterpret it as two stale manifests and tell the user to reinstall
    // an otherwise coherent plugin shell.
    if (codexVersion !== normalizedLoadedPluginVersion) {
      issues.push("CODEX_MANIFEST_VERSION_MISMATCH");
    }
    if (claudeVersion !== normalizedLoadedPluginVersion) {
      issues.push("CLAUDE_MANIFEST_VERSION_MISMATCH");
    }
  }

  const observedEvents = Object.fromEntries(
    Object.keys(EXPECTED_RUNTIME_HOOK_CONTRACT).map((eventName) => [
      eventName,
      readObservedRuntimeHookContract(hooksManifest.value, eventName),
    ]),
  );
  const hooksReady = Object.entries(EXPECTED_RUNTIME_HOOK_CONTRACT).every(
    ([eventName, expected]) => (
      JSON.stringify(observedEvents[eventName]) === JSON.stringify(expected)
    ),
  );
  if (component && component.status !== "ready") {
    issues.push("CODEX_HOOK_COMPONENT_REQUIRED");
  } else if (!codexMcpRuntime && !hooksReady) {
    issues.push("RUNTIME_HOOK_CONTRACT_MISMATCH");
  }

  return {
    status: issues.length === 0 ? "ready" : "action_required",
    loadedVersion: normalizedLoadedPluginVersion,
    manifests: {
      codexVersion,
      claudeVersion,
    },
    hooks: codexMcpRuntime ? { status: "not_applicable", runtimeAdmission: "codex_mcp" } : {
      status: hooksReady ? "ready" : "action_required",
      definitionSha256: hooksManifest.raw
        ? crypto.createHash("sha256").update(hooksManifest.raw).digest("hex")
        : null,
      preToolUseScope: "trelio_mcp",
      toolRouting: inspectTrelioHookToolRouting(observedEvents.PreToolUse?.matcher),
      approvalStatus: "client_managed_unknown",
      ...(component ? { component: { status: component.status, pluginId: component.pluginId,
        version: component.version ?? null } } : {}),
      events: Object.fromEntries(
        Object.entries(observedEvents).map(([eventName, observed]) => [
          eventName,
          observed
            ? { matcher: observed.matcher, timeout: observed.timeout }
            : null,
        ]),
      ),
    },
    issues,
  };
};

const classifyRuntimeSessionRecord = (record, nowMilliseconds) => {
  if (
    record?.schemaVersion === 1
    && record.pending === true
    && record.observation
    && typeof record.observation === "object"
  ) {
    return "pending";
  }
  if (
    record?.schemaVersion !== 1
    || !UUID_PATTERN.test(String(record.runtimeSessionId || ""))
    || typeof record.privateKeyPkcs8 !== "string"
    || Number.isNaN(Date.parse(String(record.expiresAt || "")))
  ) {
    return "invalid";
  }
  return Date.parse(record.expiresAt) > nowMilliseconds + 30_000
    ? "active"
    : "expired";
};

/**
 * Runtime-session diagnostics expose counts only. Private signing keys, IDs,
 * origin hashes and filenames never enter stdout or model-visible output.
 */
export const inspectLocalRuntimeSessions = async ({
  configDirectory = CONFIG_DIRECTORY,
  nowMilliseconds = Date.now(),
} = {}) => {
  const runtimeDirectory = path.join(configDirectory, "runtime-sessions");
  let entries;
  try {
    entries = await fs.readdir(runtimeDirectory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") {
      return {
        status: "ready",
        activeCount: 0,
        pendingCount: 0,
        expiredCount: 0,
        invalidCount: 0,
        registrationLockCount: 0,
        staleRegistrationLockCount: 0,
        omittedCount: 0,
      };
    }
    return {
      status: "attention",
      activeCount: 0,
      pendingCount: 0,
      expiredCount: 0,
      invalidCount: 1,
      registrationLockCount: 0,
      staleRegistrationLockCount: 0,
      omittedCount: 0,
    };
  }

  const stateFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"));
  const selectedStateFiles = stateFiles.slice(0, RUNTIME_SESSION_DIAGNOSTIC_LIMIT);
  const counts = {
    active: 0,
    pending: 0,
    expired: 0,
    invalid: 0,
  };
  await Promise.all(selectedStateFiles.map(async (entry) => {
    try {
      const record = await readPrivateJsonFile(path.join(runtimeDirectory, entry.name));
      counts[classifyRuntimeSessionRecord(record, nowMilliseconds)] += 1;
    } catch {
      counts.invalid += 1;
    }
  }));

  const lockEntries = entries.filter(
    (entry) => entry.isDirectory() && entry.name.endsWith(".json.lock"),
  );
  let staleRegistrationLockCount = 0;
  await Promise.all(lockEntries.map(async (entry) => {
    try {
      const metadata = await fs.stat(path.join(runtimeDirectory, entry.name));
      if (nowMilliseconds - metadata.mtimeMs > RUNTIME_STATE_LOCK_STALE_MILLISECONDS) {
        staleRegistrationLockCount += 1;
      }
    } catch {
      staleRegistrationLockCount += 1;
    }
  }));

  const needsAttention = counts.expired > 0
    || counts.invalid > 0
    || staleRegistrationLockCount > 0;
  return {
    status: needsAttention ? "attention" : "ready",
    activeCount: counts.active,
    pendingCount: counts.pending,
    expiredCount: counts.expired,
    invalidCount: counts.invalid,
    registrationLockCount: lockEntries.length,
    staleRegistrationLockCount,
    omittedCount: Math.max(0, stateFiles.length - selectedStateFiles.length),
  };
};

/**
 * Pairing diagnostics deliberately inspect presence only. They never return a
 * device-session token, verifier, pairing ID or legacy OAuth credential.
 */
export const inspectLocalBridgeConnection = async ({
  origin = DEFAULT_ORIGIN,
  configDirectory = CONFIG_DIRECTORY,
  nowMilliseconds = Date.now(),
} = {}) => {
  const normalizedOrigin = normalizeOrigin(origin);
  let credentials;
  let pairings;
  try {
    [credentials, pairings] = await Promise.all([
      readPrivateJsonFile(path.join(configDirectory, "credentials.json")),
      readPrivateJsonFile(path.join(configDirectory, "pairings.json")),
    ]);
  } catch {
    return {
      status: "attention",
      origin: normalizedOrigin,
      deviceSessionConfigured: false,
      pendingPairing: false,
      issue: "LOCAL_CONNECTION_STATE_UNREADABLE",
    };
  }

  const credential = credentials?.[normalizedOrigin];
  const pairing = pairings?.[normalizedOrigin];
  const fileSessionConfigured = (
    typeof credential?.bridgeSessionToken === "string"
    && credential.bridgeSessionToken.length > 0
  ) || (
    credential?.bridgeSessionTokenProtected?.schemaVersion === 1
    && credential.bridgeSessionTokenProtected.provider === "windows-dpapi-current-user"
    && typeof credential.bridgeSessionTokenProtected.ciphertext === "string"
    && credential.bridgeSessionTokenProtected.ciphertext.length > 0
  );
  let keychainSessionConfigured = false;
  if (USE_MACOS_KEYCHAIN && configDirectory === CONFIG_DIRECTORY) {
    try {
      keychainSessionConfigured = Boolean(
        await getMacosBridgeSessionToken(normalizedOrigin)
        || (!WORKSPACE_CLIENT_PROFILE && await readMacosBridgeSessionToken(
          LEGACY_BRIDGE_SESSION_KEYCHAIN_SERVICE,
          normalizedOrigin,
        )),
      );
    } catch {
      if (fileSessionConfigured) {
        // A pre-migration owner-only token remains the working copy until an
        // OS-protected write can be verified. Diagnosis must not declare an
        // existing installation disconnected merely because Keychain is
        // temporarily locked; the next operation retries migration.
        keychainSessionConfigured = false;
      } else {
        return {
          status: "attention",
          origin: normalizedOrigin,
          deviceSessionConfigured: false,
          pendingPairing: false,
          issue: "LOCAL_CONNECTION_KEYCHAIN_UNREADABLE",
        };
      }
    }
  }
  const deviceSessionConfigured = fileSessionConfigured || keychainSessionConfigured;
  const pendingPairing = typeof pairing?.expiresAt === "string"
    && Date.parse(pairing.expiresAt) > nowMilliseconds;
  return {
    status: deviceSessionConfigured
      ? "ready"
      : pendingPairing
        ? "pairing_pending"
        : "not_configured",
    origin: normalizedOrigin,
    deviceSessionConfigured,
    pendingPairing,
    issue: null,
  };
};

export const diagnoseLocalPrerequisites = async (options = {}) => {
  const {
    pluginDirectory = LOADED_CODEX_PLUGIN_DIRECTORY,
    loadedPluginVersion = process.env.TRELIO_PLUGIN_VERSION,
    configDirectory = CONFIG_DIRECTORY,
    origin = DEFAULT_ORIGIN,
    nodePath = process.execPath,
    nodeVersion = process.version,
    nowMilliseconds = Date.now(),
    includeHookStartup = false,
    clientKind = null,
    signal,
    hookStartupDiagnosis = diagnoseWindowsHookStartup,
    ...gitOptions
  } = options;
  // Observe the cold worker before session/credential inspection starts any
  // ACL helpers. A failed readiness probe must not fan out more copies of the
  // same failing native startup across all saved sessions.
  const hookStartup = includeHookStartup ? await hookStartupDiagnosis({
    platform: gitOptions.platform || process.platform,
    ...((gitOptions.platform || process.platform) === "win32" ? windowsPrivateWorkerOptions() : {}),
    signal,
  }) : null;
  const skipPrivateInspection = hookStartup?.status === "attention" || signal?.aborted;
  const skippedPrivateState = { status: "not_checked", issue: "WINDOWS_HOOK_STARTUP_NOT_READY" };
  const [git, plugin, runtimeSessions, connection] = await withPrivateProcessSession(() => Promise.all([
    verifyGitRuntime(gitOptions),
    inspectBundledPlugin({ pluginDirectory, loadedPluginVersion, clientKind }),
    ["cursor", "antigravity", "kimi-work", "multitool", "mimo-desktop"].includes(clientKind) ? { status: "not_applicable" }
      : skipPrivateInspection ? skippedPrivateState : inspectLocalRuntimeSessions({ configDirectory, nowMilliseconds }),
    skipPrivateInspection ? skippedPrivateState : inspectLocalBridgeConnection({ origin, configDirectory, nowMilliseconds }),
  ]), signal);
  const nodeMajorVersion = Number.parseInt(
    String(nodeVersion).replace(/^v/u, "").split(".")[0],
    10,
  );
  const node = {
    status: Number.isInteger(nodeMajorVersion) && nodeMajorVersion >= MINIMUM_NODE_MAJOR_VERSION
      ? "ready"
      : "action_required",
    nodePath,
    version: nodeVersion,
    minimumMajorVersion: MINIMUM_NODE_MAJOR_VERSION,
  };
  const issues = [
    ...(node.status === "ready" ? [] : ["TRELIO_NODE_22_REQUIRED"]),
    ...(git.status === "ready" ? [] : [git.code || "TRELIO_GIT_REQUIRED"]),
    ...plugin.issues,
    ...(hookStartup?.status === "attention" ? ["WINDOWS_HOOK_STARTUP_NOT_READY"] : []),
  ];

  return {
    schemaVersion: 1,
    status: issues.length === 0 ? "ready" : "action_required",
    platform: gitOptions.platform || process.platform,
    node,
    git,
    plugin,
    // This is the immutable runtime that launched this bridge or MCP process.
    // Session records intentionally contain no release identity and may outlive
    // a loader update, so their counters cannot establish this version.
    hostRuntime: { loadedVersion: HOST_RUNTIME_VERSION },
    ...(hookStartup ? { hookStartup } : {}),
    runtimeSessions,
    connection,
    issues,
  };
};

const doctorCodexStandalone = async (options) => {
  const codexHome = options["codex-home"];
  if (codexHome !== undefined && (typeof codexHome !== "string" || !path.isAbsolute(codexHome))) {
    throw new Error("Для doctor --codex-home нужен абсолютный путь к профилю Codex.");
  }
  const shellDigest = path.basename(LOADED_CODEX_PLUGIN_DIRECTORY);
  const installedShell = path.join(codexStandaloneShells(CONFIG_DIRECTORY), shellDigest);
  // Match the loader's native realpath semantics on both sides. A Windows
  // junction or a short directory name can give the same directory different
  // spellings. Keep the installer's original spelling for the TOML comparison.
  const nativeRealpath = promisify(realpath.native);
  const [expectedShell, loadedShell] = /^[0-9a-f]{64}$/u.test(shellDigest)
    ? await Promise.all([nativeRealpath(installedShell), nativeRealpath(LOADED_CODEX_PLUGIN_DIRECTORY)])
      .catch(() => [])
    : [];
  if (!sameLocalPath(expectedShell, loadedShell)) {
    throw new Error("TRELIO_CODEX_STANDALONE_LAUNCHER_REQUIRED: используйте команду диагностики из вывода bridge codex install.");
  }
  const configuration = await diagnoseCodexStandaloneMcp({
    configPath: codexHome ? path.join(codexHome, "config.toml") : resolveCodexConfigPath(),
    nodePath: process.execPath,
    loaderPath: path.join(installedShell, "scripts", CODEX_STANDALONE_SHELL_FILES[0]),
  });
  // The stable loader verified the package before entering bridge mode.
  // This report uses only local evidence and is available without MCP stdio.
  const report = { schemaVersion: 1, clientKind: "codex", status: configuration.status,
    node: { version: process.version }, hostRuntime: { loadedVersion: HOST_RUNTIME_VERSION }, configuration };
  if (options.json === true) {
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } else {
    if (configuration.issue) throw new Error(`${configuration.issue.code}: ${configuration.issue.message}`);
    process.stdout.write(`Codex: регистрации Trelio в ${configuration.path} совпадают с настройкой установщика.\n`
      + `Node.js ${report.node.version}, подписанный host runtime v${report.hostRuntime.loadedVersion}.\n`);
  }
  return report;
};

const doctor = async (options) => {
  if (options.client === "codex") return doctorCodexStandalone(options);
  if (options.client !== undefined || options["codex-home"] !== undefined) {
    throw new Error("Используйте doctor --client codex [--codex-home PATH] [--json].");
  }
  const report = await diagnoseLocalPrerequisites({
    origin: options.origin || DEFAULT_ORIGIN,
    includeHookStartup: true,
  });

  // Bootstrap diagnostics must retain public recovery evidence even when the
  // local MCP schema itself is unavailable to the current model. This remains
  // anonymous and does not reconnect MCP, read bearer tokens or repair config.
  report.publicService = await diagnosePublicTrelioService(normalizeOrigin(options.origin || DEFAULT_ORIGIN));
  Object.assign(report, buildTrelioBootstrapVerification({ local: report }));

  if (options.json === true) {
    process.stdout.write(`${JSON.stringify(report)}\n`);
    return report;
  }

  if (report.git.status !== "ready") {
    throw new GitPrerequisiteError(report.git);
  }
  if (report.node.status !== "ready") {
    throw new Error(
      `TRELIO_NODE_22_REQUIRED: требуется Node.js ${report.node.minimumMajorVersion}+.`,
    );
  }
  if (report.plugin.status !== "ready") {
    throw new Error(
      `TRELIO_PLUGIN_DIAGNOSTIC_FAILED: ${report.plugin.issues.join(", ")}.`,
    );
  }
  if (report.hookStartup?.status === "attention") {
    throw new Error("WINDOWS_HOOK_STARTUP_NOT_READY: повторите doctor --json для раздельного отчёта startup и HTTPS; настройки и credentials не меняйте.");
  }

  process.stdout.write(
    `Локальный компонент готов: Node.js ${report.node.version}, `
      + `Git ${report.git.version} (${report.git.gitPath}).\n`
      + `Плагин v${report.plugin.loadedVersion}; host runtime v${report.hostRuntime.loadedVersion}; `
      + `hooks ${report.plugin.hooks.status}, `
      + "их одобрение проверяет клиент.\n"
      + `Bridge session: ${report.connection.status}; runtime sessions: `
      + `${report.runtimeSessions.activeCount} active, `
      + `${report.runtimeSessions.pendingCount} pending.\n`,
  );
  return report;
};

export const buildBridgeRequestHeaders = (token, initialHeaders = {}) => {
  const headers = new Headers(initialHeaders);

  // Один центральный version header покрывает open, heartbeat, bundle/object
  // transfer и Agent Secrets. Backend поэтому проверяет фактически
  // исполняемый bridge каждого запроса, а не только provenance старого Run.
  headers.set(
    PLUGIN_VERSION_HEADER,
    getPluginVersion(),
  );
  // Runtime changes independently from the stable plugin shell. Sending both
  // versions lets backend compatibility policy require a runtime refresh
  // without forcing Codex to replace a plugin directory used by open tasks.
  headers.set(
    HOST_RUNTIME_VERSION_HEADER,
    getHostRuntimeVersion(),
  );
  // Storage capability is independent of the marketplace version during the
  // plugin-first rollout. Old executables must fail before receiving deltas.
  headers.set("x-trelio-encrypted-workspace-protocol", "2");
  // Dedicated capability proof keeps company runtime fail-closed during a
  // rolling plugin install where an older executable could report the same
  // marketplace version but cannot render the trusted local consent page.
  headers.set(AGENT_SKILL_DEVICE_CONSENT_HEADER, "v1");
  // The backend must never send encrypted declarations or runtime bytes to a
  // host that cannot hydrate and validate them locally. This independent
  // capability header remains fail-closed even during rolling installations
  // where two binaries temporarily report the same marketplace version.
  headers.set(AGENT_SKILL_COMPANY_E2EE_HEADER, "v1");
  // Agent Secret ciphertext uses a separately versioned payload contract.
  // Advertising it on every bridge request lets the backend reject an old
  // executable before either reading protected stdin or consuming a grant.
  headers.set(AGENT_SECRET_COMPANY_E2EE_HEADER, "v1");
  // Old runtimes must not silently drop frame/name bindings before consume.
  headers.set("x-trelio-agent-secret-bound-browser-fill", "v1");
  // The bridge is a crypto-aware client for the entire encrypted data plane.
  // This shared protocol header keeps Agent Secret mutations inside the same
  // fail-closed plaintext guard used by the browser.
  headers.set("x-trelio-e2ee", COMPANY_ENCRYPTION_SUITE);

  if (token) {
    headers.set("authorization", `Bearer ${token}`);
  }

  return headers;
};

const parseRetryAfterMilliseconds = (rawValue, nowMs = Date.now()) => {
  const value = String(rawValue || "").trim();

  if (!value) {
    return null;
  }

  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return Number.isSafeInteger(seconds) ? seconds * 1000 : null;
  }

  const retryAtMs = Date.parse(value);
  return Number.isFinite(retryAtMs) ? Math.max(0, retryAtMs - nowMs) : null;
};

export class TrelioApiError extends Error {
  constructor(
    statusCode,
    message,
    retryAfterMilliseconds = null,
    code = null,
    payload = null,
  ) {
    super(`Trelio API ${statusCode}: ${sliceUtf16CodePoints(String(message), 0, 1000)}`);
    this.statusCode = statusCode;
    this.retryAfterMilliseconds = retryAfterMilliseconds;
    this.code = code;
    this.payload = payload;
    if (statusCode === 400 && payload?.diagnosticEvidence?.kind === "http" || statusCode === 409 && code === "LOCAL_CONTEXT_GENERATION_CHANGED") {
      try { rememberDiagnosticDetail(this, payload?.diagnosticEvidence); } catch { /* Preserve the original HTTP error. */ }
    }
  }
}

const BRIDGE_TRANSPORT_CAUSE_CODES = new Set([
  "EAI_AGAIN", "ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH",
  "ENETUNREACH", "ENOTFOUND", "EPIPE", "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);

export const buildBridgeTransportDiagnosticDetails = (phase, causeCode) => ({
  phase: ["api_request", "bridge_compatibility"].includes(phase) ? phase : "unknown",
  causeCode: BRIDGE_TRANSPORT_CAUSE_CODES.has(causeCode) ? causeCode : "UNKNOWN",
});

const bridgeTransportCauseCode = (error) => {
  const seen = new Set();
  for (let current = error, depth = 0; current && depth < 6 && !seen.has(current); depth += 1) {
    seen.add(current);
    if (BRIDGE_TRANSPORT_CAUSE_CODES.has(current.code)) return current.code;
    current = current.cause;
  }
  return "UNKNOWN";
};

export class BridgeTransportError extends Error {
  constructor(phase, cause) {
    // The native fetch cause may contain an address, URL or proxy diagnostic.
    // Preserve only fixed protocol fields across CLI stderr and MCP; the
    // original cause stays local for transport classification/cooldown.
    super("Trelio bridge transport failed before an HTTP response.", { cause });
    this.code = "TRELIO_BRIDGE_TRANSPORT_FAILED";
    this.phase = phase;
    this.causeCode = bridgeTransportCauseCode(cause);
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      // The MCP serializer consumes this same projection for in-process
      // failures. Enrichment of the Error must never broaden the two public
      // dimensions, even if a caller supplies an unexpected diagnostic phase.
      details: buildBridgeTransportDiagnosticDetails(this.phase, this.causeCode),
    };
  }
}

// Only exact reads and the exact idempotent audit receipt opt in. Keep this
// above the logical operation, including body consumption; a fetch headers
// result alone is not a successful attempt.
export const withSafeBridgeTransport = (operation, { signal, receipt = false } = {}) => (
  withTrelioCallBudget(budget => withSafeTransportRetries(operation, {
    signal: budget,
    isRetryable: error => (error instanceof BridgeTransportError && isTransientConnectionCode(error.causeCode))
      || (error instanceof TypeError && isTransientConnectionCode(bridgeTransportCauseCode(error)))
      || (error instanceof TrelioApiError
        && (receipt ? error.statusCode === 500 || isTransientGatewayStatus(error.statusCode)
          : !error.code && isTransientGatewayStatus(error.statusCode))),
  }), { signal })
);

// A stalled exact JSON exchange must leave time for a fresh attempt. Bound
// the network exchange rather than the whole snapshot's local hydration.
export const requestExactBridgeJson = (origin, token, pathname, { signal, consume = readJsonResponse, ...options } = {}) =>
  withTrelioCallBudget(async attemptSignal =>
    consume(await request(origin, token, pathname, { ...options, signal: attemptSignal })), {
    signal, timeoutMs: 18_000,
    timeoutError: () => new BridgeTransportError("api_request", { code: "ETIMEDOUT" }),
  });

export const COMPANY_STORAGE_BALANCE_REQUIRED_CODE = "COMPANY_STORAGE_BALANCE_REQUIRED";
const RUN_LEASE_RECOVERY_CODES = new Set([
  "LEASE_EXPIRED",
  "RUN_NOT_ACTIVE",
  "RUN_NOT_CLAIMABLE",
  "STALE_FENCING_TOKEN",
]);
const RUN_STORAGE_CONTINUATION_COMMANDS = new Set([
  "checkpoint",
  "pause",
  "finish",
  "submit",
]);

export const formatBridgeCommandError = (error, command = "") => {
  if (error instanceof TrelioCallTimeoutError) return JSON.stringify(error.toJSON());
  if (error instanceof SkillAccountImportError || error instanceof SkillAccountCommandError) return JSON.stringify(error);
  if (error instanceof NativeCheckpointError) return JSON.stringify(error);
  if (error instanceof ProcessDiagnosticError) return JSON.stringify(error);
  if (error instanceof BridgeTransportError || error instanceof HostRuntimeRecoveryError) return JSON.stringify(error);
  if (
    error instanceof WorkspaceActiveRunRequiredError
    || error instanceof WorkspaceDraftRecoveryRequiredError
    || error instanceof WorkspaceDirectoryRequiredError
    || error instanceof WorkspaceLayoutMigrationBlockedError
    || error instanceof WorkspaceLocalRecoveryRequiredError
    || error instanceof WorkspaceRunReclaimRequiredError
    || error instanceof WorkspaceMergeRequiredError
  ) {
    return JSON.stringify(error);
  }
  if (
    error instanceof TrelioApiError
    && RUN_LEASE_RECOVERY_CODES.has(error.code)
  ) {
    // The local MCP host uses the stable code to distinguish an expired lease
    // from a transport failure. Keeping the code in CLI stderr also gives a
    // direct bridge caller one safe recovery path instead of encouraging a
    // blind retry with stale fencing credentials.
    const detail = error.payload?.message || error.message;
    if (error.code === "STALE_FENCING_TOKEN") {
      return `${error.code}: ${detail} Другой host владеет свежей lease; не выполняйте автоматический takeover.`;
    }
    if (error.code === "RUN_NOT_CLAIMABLE") {
      return `${error.code}: ${detail} Run находится в terminal/review состоянии; не повторяйте сохранение.`;
    }
    return `${error.code}: ${detail} Повторно откройте этот exact Run через Trelio, чтобы получить новую lease, затем повторите исходное действие один раз.`;
  }
  const browserEvidence = readDiagnosticDetail(error);
  if (error instanceof SecretBrowserFillError) {
    // The reason code is deliberately content-free and already belongs to the
    // audit allowlist. Returning it here makes a pre-consume failure actionable
    // without exposing URL, selector, page text or credential values.
    if (error.preflight === true) return JSON.stringify({
      code: "SECRET_BROWSER_PREFLIGHT_FAILED",
      message: error.message,
      stage: "preflight",
      ...(error.reasonCode === "timeout" && secretBrowserPreflightTimeoutMessage(error.phase)
        ? { phase: error.phase } : {}),
      reasonCode: error.reasonCode,
      secretRequested: false,
      grantConsumedByAttempt: false,
      ...(browserEvidence?.kind === "browser" ? { diagnosticEvidence: browserEvidence } : {}),
    });
    if (browserEvidence?.kind !== "browser") return `${error.message} [reasonCode=${error.reasonCode}]`;
  }
  if (browserEvidence?.kind === "browser" && !(error instanceof TrelioApiError)) {
    return JSON.stringify({ code: "TRELIO_BROWSER_FILL_ERROR", message: error.message,
      diagnosticEvidence: browserEvidence });
  }
  if (
    !(error instanceof TrelioApiError)
    || error.code !== COMPANY_STORAGE_BALANCE_REQUIRED_CODE
  ) {
    // execFile otherwise replaces a typed HTTP failure with the enclosing CLI
    // exit 1. Preserve a bounded frame so MCP can distinguish rate limiting,
    // validation and access from an actual process failure. Existing lease and
    // storage recovery branches above/below retain their specific instructions.
    if (error instanceof TrelioApiError) {
      return JSON.stringify(buildBridgeHttpErrorFrame(error.statusCode, error.code, error.message, error.payload, readDiagnosticDetail(error) ?? error.payload?.diagnosticEvidence));
    }
    return error instanceof Error ? error.message : String(error);
  }

  const normalizedCommand = String(command || "").trim().toLowerCase();

  if (RUN_STORAGE_CONTINUATION_COMMANDS.has(normalizedCommand)) {
    return `${COMPANY_STORAGE_BALANCE_REQUIRED_CODE}: на балансе компании недостаточно средств для сохранения нового объёма. `
      + "Локальные файлы не удалены; текущий Agent Run сохранён для продолжения. "
      + `Не отменяйте его и не создавайте новый. После пополнения баланса повторите ту же команду trelio-workspace ${normalizedCommand}.`;
  }

  return `${COMPANY_STORAGE_BALANCE_REQUIRED_CODE}: на балансе компании недостаточно средств для сохранения нового объёма. `
    + "Автоматически повторять запрос не нужно. Пополните баланс и повторите исходную команду.";
};

const bridgeResponseDeadlines = new WeakMap();
const bridgeAbortReason = (signal, deadline, stage) => deadline.aborted && signal.reason === deadline.reason
  ? withHttpTimeoutEvidence(new TrelioCallTimeoutError(), stage) : signal.reason;

export const readBridgeResponseBody = (response, consume) => withTrelioCallPhase("http_body", async () => {
  try { return await consume(); }
  catch (error) {
    // fetch resolves at headers. Body readers can reject with a generic
    // AbortError, so recover the exact originating clock from this response.
    const deadline = bridgeResponseDeadlines.get(response);
    if (deadline?.signal.aborted) throw bridgeAbortReason(deadline.signal, deadline.request, "http_body");
    throw error;
  }
});

export const request = async (origin, token, pathname, options = {}) => {
  const { diagnosticPhase = "api_request", maximumErrorResponseBytes, ...fetchOptions } = options;
  // Keep the signal on the Response too: fetch resolves at headers, whereas
  // the body can still stall or trickle forever. Native timeout is absolute,
  // not renewed by bytes, and also bounds standalone/background bridge HTTP.
  const requestDeadline = AbortSignal.timeout(TRELIO_CALL_BUDGET_MS);
  const callerSignal = trelioCallSignal(fetchOptions.signal);
  fetchOptions.signal = callerSignal ? AbortSignal.any([callerSignal, requestDeadline]) : requestDeadline;
  fetchOptions.signal.throwIfAborted();
  const profile = currentWorkspaceExecutionProfile();
  const prepared = profile
    ? await profile.prepareRequest({ origin, token, pathname, options: fetchOptions, buildHeaders: buildBridgeRequestHeaders })
    : { url: new URL(pathname, `${origin}/`), headers: buildBridgeRequestHeaders(token, fetchOptions.headers || {}), options: {} };
  // A managed execution profile may impose an even shorter pass lifetime.
  // Preserve it as well; neither a profile nor a caller may extend this HTTP.
  const requestSignal = prepared.options?.signal
    ? AbortSignal.any([fetchOptions.signal, prepared.options.signal]) : fetchOptions.signal;
  let response;
  try {
    // An async profile preparation may return after the enclosing clock
    // expired but before its timer got a turn. Recheck before dispatch.
    trelioCallSignal()?.throwIfAborted();
    requestSignal.throwIfAborted();
    response = await withTrelioCallPhase("http_headers", () =>
      fetch(prepared.url, { ...fetchOptions, ...prepared.options, signal: requestSignal, headers: prepared.headers }));
  } catch (error) {
    // Caller cancellation and our deadline are distinct from a network fault;
    // neither permits a transport retry or replacement of local credentials.
    if (requestSignal.aborted) throw bridgeAbortReason(requestSignal, requestDeadline, "http_headers");
    if (error?.name === "AbortError") throw error;
    throw new BridgeTransportError(diagnosticPhase, error);
  }
  bridgeResponseDeadlines.set(response, { signal: requestSignal, request: requestDeadline });

  if (!response.ok) {
    // Advisory bounded readers must bound failures too; a proxy's error body
    // cannot allocate arbitrary memory under a short lifecycle-hook deadline.
    const responseText = maximumErrorResponseBytes
      ? (await readBoundedResponseBuffer(response, maximumErrorResponseBytes, "HTTP error")).toString("utf8")
      : await readBridgeResponseBody(response, () => response.text());
    let message = responseText;
    let code = null;
    let errorPayload = null;

    try {
      const parsed = JSON.parse(responseText);
      errorPayload = parsed;
      message = parsed.message || parsed.error_description || parsed.error || responseText;
      code = typeof parsed.code === "string" ? parsed.code : null;
    } catch {
      // Не-JSON proxy response всё равно полезнее скрытой HTTP ошибки.
    }

    // Hard gate применяется ко всем transport-запросам, а не только к
    // отдельному preflight. Маршруты возвращают тот же compatibility payload,
    // поэтому upgrade между preflight и mutation безопасно запускает общий
    // updater/re-dispatch вместо тупиковой общей HTTP 409.
    if (code === "AGENT_WORKSPACE_PLUGIN_UPGRADE_REQUIRED") {
      throw new BridgePluginUpgradeRequiredError(errorPayload);
    }

    throw new TrelioApiError(
      response.status,
      message,
      parseRetryAfterMilliseconds(response.headers.get("retry-after")),
      code,
      errorPayload,
    );
  }

  return response;
};

/**
 * Keep a bearer credential pinned to a tiny, audited destination set. A
 * compromised or misconfigured response must not turn the authenticated
 * routing handshake into an arbitrary token-forwarding primitive.
 */
export const resolveEncryptedDataPlaneOrigin = (canonicalOrigin, rawDataPlaneOrigin) => {
  const normalizedCanonicalOrigin = normalizeOrigin(canonicalOrigin);

  if (!rawDataPlaneOrigin) return normalizedCanonicalOrigin;
  const parsedDataPlaneOrigin = new URL(String(rawDataPlaneOrigin));
  if (
    parsedDataPlaneOrigin.pathname !== "/"
    || parsedDataPlaneOrigin.search
    || parsedDataPlaneOrigin.hash
    || parsedDataPlaneOrigin.username
    || parsedDataPlaneOrigin.password
  ) {
    throw new Error("Trelio вернул небезопасный origin encrypted data plane.");
  }
  const normalizedDataPlaneOrigin = normalizeOrigin(parsedDataPlaneOrigin.toString());

  if (normalizedDataPlaneOrigin === normalizedCanonicalOrigin) {
    return normalizedCanonicalOrigin;
  }
  if (
    normalizedCanonicalOrigin === DEFAULT_ORIGIN
    && normalizedDataPlaneOrigin === PRODUCTION_ENCRYPTED_DATA_PLANE_ORIGIN
  ) {
    return normalizedDataPlaneOrigin;
  }

  throw new Error("Trelio вернул неподдерживаемый origin encrypted data plane.");
};

export const resolveCompanyEncryptionRequestOrigin = (canonicalOrigin, companyEncryption) => (
  resolveEncryptedDataPlaneOrigin(
    canonicalOrigin,
    companyEncryption?.requestOrigin ?? companyEncryption?.metadata?.dataPlaneOrigin,
  )
);

const BRIDGE_ROUTING_ENCRYPTION_STATES = new Set([
  "plain",
  "encrypting",
  "encrypted",
  "decrypting",
  "failed",
]);

export const resolveBridgeDataPlaneRoutingResponse = ({
  origin,
  companySlug = null,
  routing,
}) => {
  if (
    routing?.schemaVersion !== 1
    || !UUID_PATTERN.test(String(routing.company?.id || ""))
    || typeof routing.company?.slug !== "string"
    || !BRIDGE_ROUTING_ENCRYPTION_STATES.has(routing.encryptionState)
    || (companySlug && routing.company.slug !== companySlug)
    || (routing.encryptionState !== "encrypted" && routing.encryptedDataPlaneOrigin)
  ) {
    throw new Error("Trelio вернул некорректный маршрут encrypted data plane.");
  }

  return {
    company: routing.company,
    encryptionState: routing.encryptionState,
    // Merely advertising an alternate destination is insufficient. The exact
    // live state must be `encrypted`; transition and failure states stay on
    // the canonical IP so open-company traffic can never follow this route.
    requestOrigin: routing.encryptionState === "encrypted"
      ? resolveEncryptedDataPlaneOrigin(origin, routing.encryptedDataPlaneOrigin)
      : normalizeOrigin(origin),
  };
};

export const resolveBridgeDataPlaneRouting = async ({
  origin,
  token,
  companySlug = null,
  workspaceId = null,
  signal,
}) => {
  if (Boolean(companySlug) === Boolean(workspaceId)) {
    throw new Error("Bridge routing requires exactly one company or Workspace locator.");
  }
  const query = new URLSearchParams(companySlug
    ? { companySlug: String(companySlug) }
    : { workspaceId: requireUuid(workspaceId, "workspace") });
  const routing = await readJsonResponse(await request(
    origin,
    token,
    `/api/agent-workspaces/bridge-routing?${query.toString()}`,
    signal ? { signal } : {},
  ));

  return resolveBridgeDataPlaneRoutingResponse({ origin, companySlug, routing });
};

export const readBoundedResponseBuffer = (
  response,
  maximumBytes,
  label = "HTTP response",
) => readBridgeResponseBody(response, async () => {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    throw new Error(`${label} превышает допустимый размер ${maximumBytes} байт.`);
  }
  if (!response.body) return Buffer.alloc(0);

  const chunks = [];
  let totalBytes = 0;
  for await (const rawChunk of response.body) {
    const chunk = Buffer.from(rawChunk);
    totalBytes += chunk.byteLength;
    if (totalBytes > maximumBytes) {
      // The streaming count remains authoritative when Content-Length is
      // absent, compressed or dishonest. Reject before Buffer.concat can
      // allocate an attacker-controlled response in one large block.
      throw new Error(`${label} превышает допустимый размер ${maximumBytes} байт.`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, totalBytes);
});

const wait = waitWithinTrelioCall;
// A transport interruption returns immediately, without a cooldown sleep or
// implicit replay. Immutable upload state and exact server read-back remain the
// only recovery basis for a later explicit save; the local Run is preserved.
export const withEncryptedWorkspaceTransport = (operation) => withTrelioCallBudget(operation);

// Retry surrounds the logical operation, not just fetch. Protocol-v2 callers
// first reconcile upload/publication state inside that operation, so even an
// upstream 429 after a committed write cannot resend an accepted part or record.
export const withRateLimitRetry = async (operation, {
  waitForRetry = wait,
  random = Math.random,
  report = (message) => process.stdout.write(message),
  canRetry = () => true,
} = {}) => withTrelioCallBudget(async (signal) => {
  let retryCount = 0;

  while (true) {
    signal.throwIfAborted();
    try {
      return await operation();
    } catch (error) {
      if (
        !(error instanceof TrelioApiError)
        || error.statusCode !== 429
        || !canRetry(error)
        || retryCount >= MAX_RATE_LIMIT_RETRIES
      ) {
        throw error;
      }

      const retryAfterMilliseconds = error.retryAfterMilliseconds;
      const fallbackDelay = Math.min(
        FALLBACK_RATE_LIMIT_DELAY_MS * (2 ** retryCount),
        MAX_FALLBACK_RATE_LIMIT_DELAY_MS,
      ) + Math.floor(Math.min(1, Math.max(0, Number(random()) || 0)) * 250);
      const delayMilliseconds = retryAfterMilliseconds ?? fallbackDelay;

      if (!Number.isFinite(delayMilliseconds) || delayMilliseconds < 0 || delayMilliseconds > MAX_RATE_LIMIT_WAIT_MS) {
        throw new Error(
          "Trelio запросил слишком долгую паузу Retry-After; повторите submit позже.",
          { cause: error },
        );
      }

      retryCount += 1;
      report(
        `Trelio ограничил скорость запросов. Повтор ${retryCount}/${MAX_RATE_LIMIT_RETRIES} через ${
          Math.ceil(delayMilliseconds / 1000)
        } сек.\n`,
      );
      const previousStage = finishProgressStage;
      reportFinishProgress("retry_wait", { retryAfterMs: delayMilliseconds });
      await withTrelioCallPhase("rate_limit_wait", () => waitForRetry(delayMilliseconds));
      signal.throwIfAborted();
      reportFinishProgress(previousStage);
    }
  }
});

export const requestWithRateLimitRetry = ({
  origin, token, pathname, createOptions,
  rejectedBeforeExecutionOnly = false,
}) =>
  // A consumed ReadStream cannot be reused. Each attempt opens the same
  // immutable file again through the existing options factory.
  withRateLimitRetry(() => request(origin, token, pathname, createOptions()), {
    // A checkpoint creates an immutable record. Repeat only an explicit
    // backend guard rejection, never a proxy's unknown 429, timeout or 5xx.
    // Older servers without this marker remain fail-closed for these writes.
    canRetry: (error) => !rejectedBeforeExecutionOnly || error.code === "REQUEST_RATE_LIMITED",
  });

export const withEncryptedWorkspaceRequestRetry = (operation, options = {}) =>
  // Only an eligible 429 follows the bounded retry path. Network uncertainty
  // returns immediately and never starts another transport attempt.
  withEncryptedWorkspaceTransport(
    () => withRateLimitRetry(operation, options),
  );

const getKeychainValue = async (
  service,
  origin,
  { failOnUnexpectedError = false } = {},
) => {
  if (!USE_MACOS_KEYCHAIN) {
    return null;
  }

  try {
    const result = await execFileAsync(MACOS_SECURITY_EXECUTABLE, [
      "find-generic-password",
      "-s",
      service,
      "-a",
      origin,
      "-w",
    ], { encoding: "utf8" });
    return result.stdout.trim() || null;
  } catch (error) {
    // `security` uses exit status 44 when the item is simply absent. During
    // one-time device-session migration any other status is a real Keychain
    // failure: do not mark migration complete or silently create a second
    // session while an existing credential may still be recoverable.
    if (failOnUnexpectedError && error.code !== 44) {
      throw new Error(
        "Не удалось проверить legacy bridge device-session в macOS Keychain; локальная миграция остановлена без создания новой сессии.",
        { cause: error },
      );
    }
    return null;
  }
};

const secretsMatch = (left, right) => {
  const leftBytes = Buffer.from(String(left || ""), "utf8");
  const rightBytes = Buffer.from(String(right || ""), "utf8");
  try {
    return leftBytes.length === rightBytes.length
      && crypto.timingSafeEqual(leftBytes, rightBytes);
  } finally {
    leftBytes.fill(0);
    rightBytes.fill(0);
  }
};

const assertMacosKeychainHelperFile = async (filePath, expectedMode) => {
  const metadata = await fs.lstat(filePath);
  const currentUserId = typeof process.getuid === "function" ? process.getuid() : null;
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error("Нативный macOS Keychain helper имеет небезопасный тип.");
  }
  if (currentUserId !== null && metadata.uid !== currentUserId) {
    throw new Error("Нативный macOS Keychain helper принадлежит другому пользователю.");
  }
  if ((metadata.mode & 0o777) !== expectedMode) {
    throw new Error("Нативный macOS Keychain helper имеет небезопасные права.");
  }
};

const MACOS_KEYCHAIN_PREPARATION_MS = 90_000;
const MACOS_COMMAND_LINE_TOOLS_DIRECTORY = "/Library/Developer/CommandLineTools";

const keychainCompilationTimeout = () => new MacosKeychainHelperError(
  "Истекло время сборки macOS Keychain helper.", "MACOS_KEYCHAIN_COMPILATION_TIMEOUT",
);

const compileMacosBridgeKeychainHelper = async (sourceFile, outputFile, cwd, deadline, signal) => {
  const environment = {
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    LANG: "en_US.UTF-8",
    HOME: os.homedir(),
    TMPDIR: os.tmpdir(),
  };
  const compile = async (compiler, args) => {
    signal?.throwIfAborted();
    const remainingMs = Math.ceil(deadline - performance.now());
    if (remainingMs <= 0) throw keychainCompilationTimeout();
    await execFileAsync(compiler, [...args, sourceFile, "-o", outputFile], {
      cwd,
      env: environment,
      encoding: "utf8",
      maxBuffer: 1024 * 1024,
      // A blocked Xcode/Swift process must not retain the build claim forever.
      // Both fixed compiler paths share the original deadline.
      timeout: remainingMs,
      killSignal: "SIGKILL",
      signal,
    }).catch(error => {
      signal?.throwIfAborted();
      if (error.killed && error.signal === "SIGKILL") throw keychainCompilationTimeout();
      throw error;
    });
  };
  try {
    // xcrun may rank an orphaned, newer SDK above the one paired with the
    // installed Command Line Tools compiler. Prefer Apple's fixed pair. It
    // also works independently of the active Xcode and its licence state.
    await compile(
      path.join(MACOS_COMMAND_LINE_TOOLS_DIRECTORY, "usr", "bin", "swiftc"),
      ["-O", "-sdk", path.join(MACOS_COMMAND_LINE_TOOLS_DIRECTORY, "SDKs", "MacOSX.sdk")],
    );
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof MacosKeychainHelperError) throw error;
    // A Mac can have full Xcode without standalone Command Line Tools.
    // Only the system wrapper may select that alternate toolchain.
    await compile("/usr/bin/swiftc", ["-O"]).catch(error => {
      signal?.throwIfAborted();
      if (error instanceof MacosKeychainHelperError) throw error;
      throw new Error(
        "Не удалось подготовить системный macOS Keychain helper; legacy bridge device-session сохранена без изменений.",
        { cause: error },
      );
    });
  }
};

// These categories originate here, before the private helper result is read.
// The Codex startup handler can report the category without exposing native
// error text, paths, child output or a credential from the private pipe.
export class MacosKeychainHelperError extends Error {
  constructor(message, diagnosticReason, options) {
    super(message, options);
    this.diagnosticReason = diagnosticReason;
  }
}

const keychainBuildLockOccupied = error => ["EEXIST", "ENOTEMPTY"].includes(error.code);

const releaseMacosKeychainBuildLock = async (lockDirectory, ownerName) => {
  try {
    // Unlink only the observed generation. An atomic successor has its own
    // nonce, and the non-recursive rmdir cannot remove a nonempty successor.
    await fs.unlink(path.join(lockDirectory, ownerName));
    await fs.rmdir(lockDirectory).catch(error => {
      if (error.code !== "ENOENT" && !keychainBuildLockOccupied(error)) throw error;
    });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
};

const recoverMacosKeychainBuildLock = async (lockDirectory) => {
  try {
    await assertPrivatePathKind(lockDirectory, "directory");
    const entries = await fs.readdir(lockDirectory);
    // An empty v2 claim can only be a release in progress. Atomic rename can
    // replace it on the next iteration. Legacy mkdir claims live elsewhere.
    if (!entries.length) return true;
    const ownerName = entries[0];
    const match = entries.length === 1 && /^([1-9]\d{0,9})-([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.json$/u.exec(ownerName);
    if (!match) return false;
    const pid = Number(match[1]);
    if (isProcessRunning(pid)) return false;
    const owner = await readPrivateJsonFile(path.join(lockDirectory, ownerName), { maximumBytes: 256 });
    // ESRCH must still hold after validating the owner-only record. An
    // unknown owner (including a reused live PID) never grants takeover.
    if (owner?.pid !== pid || owner.id !== match[2] || isProcessRunning(pid)) return false;
    await releaseMacosKeychainBuildLock(lockDirectory, ownerName);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return true;
    throw error;
  }
};

export const resolveMacosBridgeKeychainHelper = async ({
  cacheDirectory = MACOS_BRIDGE_KEYCHAIN_CACHE_DIRECTORY,
  compile = compileMacosBridgeKeychainHelper,
  timeoutMs = MACOS_KEYCHAIN_PREPARATION_MS,
  signal,
} = {}) => {
  if (!USE_MACOS_KEYCHAIN) {
    throw new Error("macOS Keychain недоступен для текущего bridge process.");
  }
  const deadline = performance.now() + timeoutMs;
  signal?.throwIfAborted();
  const sourceBytes = await fs.readFile(MACOS_BRIDGE_KEYCHAIN_SOURCE);
  const sourceDigest = crypto
    .createHash("sha256")
    .update(sourceBytes)
    .update(`\0${process.arch}\0v1`, "utf8")
    .digest("hex");
  sourceBytes.fill(0);
  const readVerified = async directory => {
    const executable = path.join(directory, "TrelioBridgeKeychain");
    const manifestFile = path.join(directory, "build.json");
    try {
      await assertPrivatePathKind(directory, "directory");
      await assertMacosKeychainHelperFile(executable, 0o700);
      await assertMacosKeychainHelperFile(manifestFile, 0o600);
      const manifest = await readPrivateJsonFile(manifestFile, { maximumBytes: 1024 });
      const binaryDigest = crypto
        .createHash("sha256")
        .update(await fs.readFile(executable))
        .digest("hex");
      if (
        manifest.schemaVersion !== 1
        || manifest.sourceSha256 !== sourceDigest
        || manifest.binarySha256 !== binaryDigest
      ) {
        throw new Error("Нативный macOS Keychain helper не прошёл проверку целостности.");
      }
      return executable;
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  };

  await ensurePrivateDirectory(cacheDirectory);
  // Keep a verified legacy executable at its original Keychain path. An
  // empty legacy build.lock says nothing about its owner, so a cold build
  // uses isolated output and never waits on or removes that legacy claim.
  const legacy = await readVerified(path.join(cacheDirectory, sourceDigest));
  if (legacy) return legacy;

  const buildDirectory = path.join(cacheDirectory, `${sourceDigest}-v2`);
  const readyDirectory = path.join(buildDirectory, "ready");
  const lockDirectory = path.join(buildDirectory, "build.lock");
  await ensurePrivateDirectory(buildDirectory);
  const existing = await readVerified(readyDirectory);
  if (existing) return existing;

  const id = crypto.randomUUID();
  const ownerName = `${process.pid}-${id}.json`;
  const temporaryDirectory = path.join(buildDirectory, `build-${id}`);
  const stagedLock = path.join(temporaryDirectory, "claim");
  const stagedBuild = path.join(temporaryDirectory, "ready");
  try {
    await ensurePrivateDirectory(stagedLock);
    await writePrivateJsonFile(path.join(stagedLock, ownerName), { pid: process.pid, id });
    for (;;) {
      signal?.throwIfAborted();
      const remainingMs = deadline - performance.now();
      if (remainingMs < 1) {
        throw new MacosKeychainHelperError(
          "Истекло время ожидания блокировки сборки macOS Keychain helper.",
          "MACOS_KEYCHAIN_PREPARATION_TIMEOUT",
        );
      }
      try {
        // The claim directory and a complete nonce record appear together.
        // Death before the rename cannot leave an ownerless shared claim.
        await fs.rename(stagedLock, lockDirectory);
        break;
      } catch (error) {
        if (!keychainBuildLockOccupied(error)) throw error;
        const completed = await readVerified(readyDirectory);
        if (completed) return completed;
        if (await recoverMacosKeychainBuildLock(lockDirectory)) continue;
        await delay(Math.min(100, remainingMs), undefined, { signal });
      }
    }
    try {
      // The preceding owner may have published while this contender was
      // waiting. Verify again with the lock before starting any compiler.
      const completed = await readVerified(readyDirectory);
      if (completed) return completed;
      const temporaryExecutable = path.join(stagedBuild, "TrelioBridgeKeychain");
      await ensurePrivateDirectory(stagedBuild);
      await compile(MACOS_BRIDGE_KEYCHAIN_SOURCE, temporaryExecutable, stagedBuild, deadline, signal);
      await fs.chmod(temporaryExecutable, 0o700);
      await assertMacosKeychainHelperFile(temporaryExecutable, 0o700);
      const binaryDigest = crypto.createHash("sha256").update(await fs.readFile(temporaryExecutable)).digest("hex");
      await writePrivateJsonFile(path.join(stagedBuild, "build.json"), {
        schemaVersion: 1,
        sourceSha256: sourceDigest,
        binarySha256: binaryDigest,
      });
      signal?.throwIfAborted();
      if (performance.now() >= deadline) throw keychainCompilationTimeout();
      // Publish the executable and manifest together. A crash leaves either
      // an unpublished private staging tree or a complete verified cache.
      await fs.rename(stagedBuild, readyDirectory);
      return await readVerified(readyDirectory);
    } finally {
      await releaseMacosKeychainBuildLock(lockDirectory, ownerName);
    }
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
};

export const createMacosBridgeKeychainPreparation = (buildOptions) => {
  let preparation;
  return async signal => {
    signal?.throwIfAborted();
    // The short Codex initialize/list budgets only bound their wait. The
    // shared job compiles public source and publishes a verified executable.
    // It never receives a vault request or its credentials. The existing
    // build deadline and on-disk lock still bound work across processes.
    preparation ??= outsideTrelioCallBudget(() => resolveMacosBridgeKeychainHelper(buildOptions))
      .finally(() => { preparation = undefined; });
    if (!signal) return preparation;

    let onAbort;
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      const executable = await Promise.race([preparation, aborted]);
      signal.throwIfAborted();
      return executable;
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  };
};

const prepareMacosKeychainForCodex = createMacosBridgeKeychainPreparation();

const executeMacosBridgeKeychainHelper = async (requestPayload, { signal, sharePreparation, onStage } = {}) => {
  const preparationSignal = trelioCallSignal(signal);
  onStage?.("keychain_preparation");
  const preparation = sharePreparation ? prepareMacosKeychainForCodex(preparationSignal)
    : resolveMacosBridgeKeychainHelper({ signal: preparationSignal });
  const executable = await preparation.catch(error => {
    preparationSignal?.throwIfAborted();
    if (error instanceof MacosKeychainHelperError) throw error;
    throw new MacosKeychainHelperError(error.message, "MACOS_KEYCHAIN_PREPARATION_FAILED", { cause: error });
  });
  // A cancelled reader must not dispatch the vault operation even if the
  // shared executable became ready at the same time.
  trelioCallSignal(signal)?.throwIfAborted();
  onStage?.("credential_store");
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [], {
      shell: false,
      windowsHide: true,
      signal,
      killSignal: "SIGKILL",
      env: {
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        LANG: "en_US.UTF-8",
        HOME: os.homedir(),
      },
      // fd 3 is an anonymous result pipe. stdout/stderr stay disconnected so
      // neither Keychain values nor native diagnostics can reach normal logs.
      stdio: ["pipe", "ignore", "ignore", "pipe"],
    });
    const resultStream = child.stdio[3];
    const chunks = [];
    let resultBytes = 0;
    let settled = false;
    const wipeChunks = () => {
      for (const chunk of chunks) chunk.fill(0);
      chunks.length = 0;
    };
    const finish = (callback) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback();
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(() => {
        wipeChunks();
        reject(new MacosKeychainHelperError(
          "macOS Keychain helper превысил допустимое время.", "MACOS_KEYCHAIN_TIMEOUT",
        ));
      });
    }, 10_000);

    child.once("error", (error) => finish(() => {
      wipeChunks();
      if (signal?.aborted) { reject(signal.reason); return; }
      reject(new MacosKeychainHelperError(
        "Не удалось запустить системный macOS Keychain helper.",
        "MACOS_KEYCHAIN_SPAWN_FAILED",
        { cause: error },
      ));
    }));
    resultStream?.on("data", (chunk) => {
      if (settled) return;
      resultBytes += chunk.length;
      if (resultBytes > 128 * 1024) {
        child.kill();
        finish(() => {
          wipeChunks();
          reject(new MacosKeychainHelperError(
            "macOS Keychain helper вернул слишком большой ответ.", "MACOS_KEYCHAIN_RESPONSE_INVALID",
          ));
        });
        return;
      }
      chunks.push(Buffer.from(chunk));
    });
    resultStream?.once("error", (error) => finish(() => {
      child.kill();
      wipeChunks();
      reject(new MacosKeychainHelperError(
        "Не удалось прочитать ответ macOS Keychain helper.",
        "MACOS_KEYCHAIN_IO_FAILED",
        { cause: error },
      ));
    }));
    child.once("close", (code) => finish(() => {
      if (code !== 0) {
        wipeChunks();
        reject(new MacosKeychainHelperError(
          `macOS Keychain отклонил локальную операцию bridge device-session (код ${code}).`,
          "MACOS_KEYCHAIN_OPERATION_FAILED",
        ));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(new MacosKeychainHelperError(
          "macOS Keychain helper вернул некорректный ответ.", "MACOS_KEYCHAIN_RESPONSE_INVALID", { cause: error },
        ));
      } finally {
        wipeChunks();
      }
    }));
    child.stdin.once("error", (error) => finish(() => {
      wipeChunks();
      reject(new MacosKeychainHelperError(
        "Не удалось передать запрос macOS Keychain helper.",
        "MACOS_KEYCHAIN_IO_FAILED",
        { cause: error },
      ));
    }));
    child.stdin.end(JSON.stringify(requestPayload));
  });
};

const readMacosBridgeSessionToken = async (service, origin, options) => {
  const response = await executeMacosBridgeKeychainHelper({
    operation: "get",
    service,
    account: origin,
    ...(MACOS_BRIDGE_KEYCHAIN_TEST_PATH
      ? { keychainPath: MACOS_BRIDGE_KEYCHAIN_TEST_PATH }
      : {}),
  }, options);
  if (response?.status === "not_found") return null;
  if (response?.status !== "ready" || typeof response.value !== "string") {
    throw new Error("macOS Keychain helper не подтвердил bridge device-session.");
  }
  return response.value;
};

export const getMacosBridgeSessionToken = (origin) => (
  readMacosBridgeSessionToken(BRIDGE_SESSION_KEYCHAIN_SERVICE, workspaceBridgeCredentialAccount(origin))
);

// Other trusted host features may use the same reviewed stdin-only Keychain
// helper, but keep each value under its own service/account namespace. Never
// reuse the bridge device-session service for an integration credential.
export const getMacosPrivateKeychainValue = readMacosBridgeSessionToken;

export const setMacosPrivateKeychainValue = async (service, account, value) => {
  const response = await executeMacosBridgeKeychainHelper({
    operation: "set",
    service,
    account,
    value,
    ...(MACOS_BRIDGE_KEYCHAIN_TEST_PATH
      ? { keychainPath: MACOS_BRIDGE_KEYCHAIN_TEST_PATH }
      : {}),
  });
  if (response?.status !== "stored") {
    throw new Error("macOS Keychain не подтвердил запись локального секрета.");
  }
  const verified = await readMacosBridgeSessionToken(service, account);
  if (!verified || !secretsMatch(value, verified)) {
    throw new Error("macOS Keychain не подтвердил локальный секрет.");
  }
};

const setMacosBridgeSessionToken = async (origin, value) => {
  const response = await executeMacosBridgeKeychainHelper({
    operation: "set",
    service: BRIDGE_SESSION_KEYCHAIN_SERVICE,
    account: workspaceBridgeCredentialAccount(origin),
    value,
    ...(MACOS_BRIDGE_KEYCHAIN_TEST_PATH
      ? { keychainPath: MACOS_BRIDGE_KEYCHAIN_TEST_PATH }
      : {}),
  });
  if (response?.status !== "stored") {
    throw new Error("macOS Keychain не подтвердил запись bridge device-session.");
  }
  const verified = await getMacosBridgeSessionToken(origin);
  if (!verified || !secretsMatch(value, verified)) {
    throw new Error("macOS Keychain не подтвердил сохранённую bridge device-session.");
  }
};

const deleteMacosBridgeSessionTokenForService = async (service, origin) => {
  const response = await executeMacosBridgeKeychainHelper({
    operation: "delete",
    service,
    account: origin,
    ...(MACOS_BRIDGE_KEYCHAIN_TEST_PATH
      ? { keychainPath: MACOS_BRIDGE_KEYCHAIN_TEST_PATH }
      : {}),
  });
  if (response?.status !== "deleted" && response?.status !== "not_found") {
    throw new Error("macOS Keychain не подтвердил удаление bridge device-session.");
  }
};

export const deleteMacosBridgeSessionToken = (origin) => (
  deleteMacosBridgeSessionTokenForService(BRIDGE_SESSION_KEYCHAIN_SERVICE, workspaceBridgeCredentialAccount(origin))
);

export const deleteMacosPrivateKeychainValue = deleteMacosBridgeSessionTokenForService;

export const WINDOWS_BRIDGE_DPAPI_SCRIPT = String.raw`
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Security
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$Mode = [Environment]::GetEnvironmentVariable(
  "TRELIO_WINDOWS_BRIDGE_DPAPI_MODE",
  [EnvironmentVariableTarget]::Process
)
$EntropyBase64 = [Environment]::GetEnvironmentVariable(
  "TRELIO_WINDOWS_BRIDGE_DPAPI_ENTROPY_BASE64",
  [EnvironmentVariableTarget]::Process
)
if ($Mode -ne "protect" -and $Mode -ne "unprotect") {
  throw "Bridge DPAPI mode is invalid."
}
if ([string]::IsNullOrWhiteSpace($EntropyBase64)) {
  throw "Bridge DPAPI entropy is missing."
}
$Entropy = [Convert]::FromBase64String($EntropyBase64)
$InputValue = [Console]::In.ReadToEnd().TrimEnd([char]13, [char]10)
if ([string]::IsNullOrWhiteSpace($InputValue)) {
  throw "Bridge DPAPI input is empty."
}
$InputBytes = $null
$OutputBytes = $null
try {
  if ($Mode -eq "protect") {
    $InputBytes = [Text.Encoding]::UTF8.GetBytes($InputValue)
    $OutputBytes = [System.Security.Cryptography.ProtectedData]::Protect(
      $InputBytes,
      $Entropy,
      [System.Security.Cryptography.DataProtectionScope]::CurrentUser
    )
    [Console]::Out.Write([Convert]::ToBase64String($OutputBytes))
  } else {
    $InputBytes = [Convert]::FromBase64String($InputValue)
    $OutputBytes = [System.Security.Cryptography.ProtectedData]::Unprotect(
      $InputBytes,
      $Entropy,
      [System.Security.Cryptography.DataProtectionScope]::CurrentUser
    )
    [Console]::Out.Write([Text.Encoding]::UTF8.GetString($OutputBytes))
  }
} finally {
  if ($InputBytes -ne $null) { [Array]::Clear($InputBytes, 0, $InputBytes.Length) }
  if ($OutputBytes -ne $null) { [Array]::Clear($OutputBytes, 0, $OutputBytes.Length) }
  [Array]::Clear($Entropy, 0, $Entropy.Length)
  $InputValue = $null
}
`;

export const buildWindowsBridgeDpapiInvocation = (
  origin,
  mode,
  environment = process.env,
) => {
  if (mode !== "protect" && mode !== "unprotect") {
    throw new Error(`Unsupported Windows bridge DPAPI mode: ${mode}`);
  }
  const normalizedOrigin = normalizeOrigin(origin);
  const entropy = crypto
    .createHash("sha256")
    .update(`trelio-workspace-bridge-session-v1\0${normalizedOrigin}`, "utf8")
    .digest("base64");
  return {
    executable: resolveWindowsPowerShellExecutable(environment),
    args: [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-EncodedCommand",
      Buffer.from(WINDOWS_BRIDGE_DPAPI_SCRIPT, "utf16le").toString("base64"),
    ],
    environment: {
      TRELIO_WINDOWS_BRIDGE_DPAPI_MODE: mode,
      TRELIO_WINDOWS_BRIDGE_DPAPI_ENTROPY_BASE64: entropy,
    },
  };
};

const runWindowsBridgeDpapi = async (origin, mode, input, {
  environment = process.env,
} = {}) => {
  const invocation = buildWindowsBridgeDpapiInvocation(origin, mode, environment);
  const workerOptions = { ...windowsPrivateWorkerOptions(), environment };
  const scopedWorker = scopedPrivateAclWorker(workerOptions);
  const worker = scopedWorker || createPrivateAclWorker(workerOptions);
  // Reuse only the invocation's process, never a credential or ACL result.
  // CurrentUser and origin-bound entropy retain the legacy ciphertext format.
  // Sensitive bytes use anonymous pipes; no plaintext enters argv/env/logs.
  const entropy = Buffer.from(invocation.environment.TRELIO_WINDOWS_BRIDGE_DPAPI_ENTROPY_BASE64, "base64");
  const bytes = Buffer.from(input, mode === "protect" ? "utf8" : "base64");
  if (mode === "unprotect" && bytes.toString("base64") !== input) {
    entropy.fill(0); bytes.fill(0);
    throw new Error("Windows DPAPI не выполнил операцию unprotect.");
  }
  let output;
  try {
    output = await worker.dpapi(mode, entropy, bytes);
    return mode === "protect" ? output.toString("base64") : output.toString("utf8").trim();
  } finally {
    entropy.fill(0); bytes.fill(0); output?.fill(0);
    if (!scopedWorker) await worker.close();
  }
};

export const protectWindowsBridgeSessionToken = async (
  origin,
  token,
  options = {},
) => withPrivateProcessSession(async () => {
  const ciphertext = await runWindowsBridgeDpapi(origin, "protect", token, options);
  // Не доверяем успешному exit code как доказательству: до записи файла
  // раскрываем только что созданный ciphertext тем же CurrentUser и сравниваем
  // исходные bytes. При сбое прежний plaintext ещё не был изменён.
  const verified = await runWindowsBridgeDpapi(origin, "unprotect", ciphertext, options);
  if (!secretsMatch(token, verified)) {
    throw new Error("Windows DPAPI не подтвердил сохранённую bridge device-session.");
  }
  return ciphertext;
});

export const unprotectWindowsBridgeSessionToken = (
  origin,
  ciphertext,
  options = {},
) => runWindowsBridgeDpapi(origin, "unprotect", ciphertext, options);

export const WINDOWS_PRIVATE_ACL_SCRIPT = String.raw`
param([scriptblock]$ReportPhase = $null)
$ErrorActionPreference = "Stop"
if ($ReportPhase) { & $ReportPhase "path_decode" }
$encodedTargetPath = [Environment]::GetEnvironmentVariable(
  "TRELIO_WINDOWS_PRIVATE_ACL_PATH_BASE64",
  [EnvironmentVariableTarget]::Process
)
$TargetKind = [Environment]::GetEnvironmentVariable(
  "TRELIO_WINDOWS_PRIVATE_ACL_KIND",
  [EnvironmentVariableTarget]::Process
)
if ([string]::IsNullOrWhiteSpace($encodedTargetPath)) {
  throw "Private path transport is missing."
}
try {
  $TargetPath = [System.Text.Encoding]::UTF8.GetString(
    [System.Convert]::FromBase64String($encodedTargetPath)
  )
} catch {
  throw "Private path transport decoding failed."
}
if ([string]::IsNullOrWhiteSpace($TargetPath)) {
  throw "Private path transport decoded an empty path."
}
if ($TargetKind -ne "directory" -and $TargetKind -ne "file") {
  throw "Private path kind is invalid."
}
if ($ReportPhase) { & $ReportPhase "identity" }
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
if ($TargetKind -eq "directory") {
  $targetInfo = [System.IO.DirectoryInfo]::new($TargetPath)
  $ownerAcl = [System.Security.AccessControl.DirectorySecurity]::new()
  $acl = [System.Security.AccessControl.DirectorySecurity]::new()
  $rule = [System.Security.AccessControl.FileSystemAccessRule]::new(
    $sid,
    [System.Security.AccessControl.FileSystemRights]::FullControl,
    [System.Security.AccessControl.InheritanceFlags]"ContainerInherit, ObjectInherit",
    [System.Security.AccessControl.PropagationFlags]::None,
    [System.Security.AccessControl.AccessControlType]::Allow
  )
} else {
  $targetInfo = [System.IO.FileInfo]::new($TargetPath)
  $ownerAcl = [System.Security.AccessControl.FileSecurity]::new()
  $acl = [System.Security.AccessControl.FileSecurity]::new()
  $rule = [System.Security.AccessControl.FileSystemAccessRule]::new(
    $sid,
    [System.Security.AccessControl.FileSystemRights]::FullControl,
    [System.Security.AccessControl.AccessControlType]::Allow
  )
}

# A normal desktop user already owns paths created by this bridge. Elevated
# Windows processes can instead assign the Administrators group as owner. In
# that exceptional case, persist an Owner-only descriptor before touching the
# DACL. Keeping the descriptor sections separate prevents either operation from
# requesting the system audit ACL (SACL) or SeSecurityPrivilege.
if ($ReportPhase) { & $ReportPhase "owner_read" }
$ownerSecurity = $targetInfo.GetAccessControl(
  [System.Security.AccessControl.AccessControlSections]::Owner
)
$ownerSid = $ownerSecurity.GetOwner(
  [System.Security.Principal.SecurityIdentifier]
).Value
if ($ownerSid -ne $sid.Value) {
  if ($ReportPhase) { & $ReportPhase "owner_write" }
  $ownerAcl.SetOwner($sid)
  $targetInfo.SetAccessControl($ownerAcl)
  $ownerSecurity = $targetInfo.GetAccessControl(
    [System.Security.AccessControl.AccessControlSections]::Owner
  )
  $ownerSid = $ownerSecurity.GetOwner(
    [System.Security.Principal.SecurityIdentifier]
  ).Value
  if ($ownerSid -ne $sid.Value) {
    throw "Private path owner update verification failed."
  }
}

# Only these two calls mark the discretionary ACL (DACL) as modified. Persist
# it through the typed .NET API so Owner, Group and the system audit ACL (SACL)
# are not requested together. Set-Acl may include extra descriptor sections and
# can consequently demand SeSecurityPrivilege from a normal desktop user.
if ($ReportPhase) { & $ReportPhase "dacl_write" }
$acl.SetAccessRuleProtection($true, $false)
$acl.SetAccessRule($rule)
$targetInfo.SetAccessControl($acl)

$verificationSections = (
  [System.Security.AccessControl.AccessControlSections]::Access -bor
  [System.Security.AccessControl.AccessControlSections]::Owner
)
if ($ReportPhase) { & $ReportPhase "dacl_verify" }
$verified = $targetInfo.GetAccessControl($verificationSections)
$verifiedOwnerSid = $verified.GetOwner(
  [System.Security.Principal.SecurityIdentifier]
).Value
if ($verifiedOwnerSid -ne $sid.Value) {
  throw "Private path owner verification failed."
}
# PowerShell's Access adapter requests NTAccount identities, which can consult
# a disconnected domain before translating them back to SIDs below. Verification
# needs only exact SIDs: read explicit AND inherited rules directly as SIDs so
# neither account-name resolution nor network availability is part of admission.
$accessRules = $verified.GetAccessRules(
  $true, $true, [System.Security.Principal.SecurityIdentifier]
)
# Verify directly without the PowerShell pipeline/module loader. This retains
# every explicit/inherited SID check and still requires a full-control rule.
$hasFullControl = $false
foreach ($accessRule in $accessRules) {
  if ($accessRule.IdentityReference.Value -ne $sid.Value -or
      $accessRule.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow -or
      $accessRule.IsInherited) {
    throw "Private path ACL verification failed."
  }
  if (($accessRule.FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -eq
      [System.Security.AccessControl.FileSystemRights]::FullControl) {
    $hasFullControl = $true
  }
}
if (-not $hasFullControl) {
  throw "Private path current-user ACL verification failed."
}
`;

export const buildWindowsPrivateAclPowerShellInvocation = (targetPath, targetKind) => {
  if (typeof targetPath !== "string" || targetPath.length === 0) {
    throw new Error("Windows private path must be a non-empty string.");
  }
  if (targetKind !== "directory" && targetKind !== "file") {
    throw new Error(`Unsupported Windows private path kind: ${targetKind}`);
  }

  return {
    args: [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      WINDOWS_PRIVATE_ACL_SCRIPT,
    ],
    environment: {
      // Windows PowerShell treats everything following `-Command` as command
      // text rather than positional parameters for a leading `param(...)`
      // block. Transport the path through the child-process environment so
      // spaces, Unicode and PowerShell metacharacters never participate in
      // parsing. Base64 keeps the environment value scalar and lossless.
      TRELIO_WINDOWS_PRIVATE_ACL_PATH_BASE64: Buffer.from(
        targetPath,
        "utf8",
      ).toString("base64"),
      TRELIO_WINDOWS_PRIVATE_ACL_KIND: targetKind,
    },
  };
};

export const resolveWindowsPowerShellExecutable = (environment = process.env) => {
  // Desktop processes can inherit a deliberately narrow PATH even though the
  // operating system's inbox Windows PowerShell is present. Resolve it from
  // the trusted OS installation root just like the Node/Git launchers do,
  // otherwise the runtime hook can start correctly and still fail while
  // hardening its private session state.
  const systemRoot = environment.SYSTEMROOT
    || environment.SystemRoot
    || environment.WINDIR
    || "C:\\Windows";
  return path.win32.join(
    systemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
};

export const hardenWindowsPrivatePath = async (targetPath, targetKind) => {
  const workerOptions = windowsPrivateWorkerOptions();
  const scopedWorker = scopedPrivateAclWorker(workerOptions);
  const worker = scopedWorker || createPrivateAclWorker(workerOptions);
  try { await worker.harden(path.toNamespacedPath(targetPath), targetKind); }
  finally { if (!scopedWorker) await worker.close(); }
};

export const assertPrivatePathKind = async (targetPath, targetKind) => {
  const metadata = await fs.lstat(targetPath);
  if (metadata.isSymbolicLink()) {
    throw new Error(`Небезопасный локальный путь является symlink: ${targetPath}`);
  }
  if (targetKind === "directory" ? !metadata.isDirectory() : !metadata.isFile()) {
    throw new Error(`Небезопасный тип локального пути: ${targetPath}`);
  }

  if (process.platform === "win32") {
    await hardenWindowsPrivatePath(targetPath, targetKind);
    return;
  }

  const currentUserId = typeof process.getuid === "function" ? process.getuid() : null;
  if (currentUserId !== null && metadata.uid !== currentUserId) {
    throw new Error(`Локальный путь принадлежит другому пользователю: ${targetPath}`);
  }

  const expectedMode = targetKind === "directory" ? 0o700 : 0o600;
  if ((metadata.mode & 0o777) !== expectedMode) {
    throw new Error(
      `Небезопасные права ${targetPath}; требуются ${
        targetKind === "directory" ? "0700" : "0600"
      }.`,
    );
  }
};

export const ensurePrivateDirectory = async (directoryPath) => {
  assertRuntimeHookBudget();
  let created = false;
  try {
    const existing = await fs.lstat(directoryPath);
    if (!existing.isDirectory() || existing.isSymbolicLink()) {
      throw new Error(`Небезопасный локальный каталог: ${directoryPath}`);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    await fs.mkdir(directoryPath, { recursive: true, mode: 0o700 });
    created = true;
  }

  if (created && process.platform !== "win32") {
    await fs.chmod(directoryPath, 0o700);
  }
  await assertPrivatePathKind(directoryPath, "directory");
};

const assertPrivateFileIfPresent = async (filePath) => {
  try {
    await assertPrivatePathKind(filePath, "file");
    return true;
  } catch (error) {
    if (error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
};

export const readPrivateJsonFile = async (
  filePath,
  { maximumBytes = Number.POSITIVE_INFINITY, fatalUtf8 = false } = {},
) => {
  assertRuntimeHookBudget();
  const exists = await assertPrivateFileIfPresent(filePath);
  if (!exists) return {};

  // На POSIX O_NOFOLLOW закрывает окно между lstat и read: даже если путь
  // заменили symlink непосредственно перед open, token-файл не будет прочитан.
  // После открытия повторно проверяем тип, владельца и mode уже по самому fd.
  const flags = fsConstants.O_RDONLY
    | (process.platform === "win32" ? 0 : (fsConstants.O_NOFOLLOW || 0));
  let handle;
  try {
    handle = await fs.open(filePath, flags);
  } catch (error) {
    if (error.code === "ELOOP") {
      throw new Error(`Небезопасный локальный путь является symlink: ${filePath}`);
    }
    throw error;
  }

  try {
    const metadata = await handle.stat();
    if (!metadata.isFile()) {
      throw new Error(`Небезопасный тип локального пути: ${filePath}`);
    }
    if (metadata.size > maximumBytes) {
      throw new Error(`Локальный JSON превышает допустимый размер: ${filePath}`);
    }
    if (process.platform !== "win32") {
      const currentUserId = typeof process.getuid === "function" ? process.getuid() : null;
      if (currentUserId !== null && metadata.uid !== currentUserId) {
        throw new Error(`Локальный путь принадлежит другому пользователю: ${filePath}`);
      }
      if ((metadata.mode & 0o777) !== 0o600) {
        throw new Error(`Небезопасные права ${filePath}; требуются 0600.`);
      }
    }
    // Caller command files may contain user-approved text. Decode their SAME
    // verified fd strictly instead of silently replacing damaged UTF-8 bytes.
    // Existing metadata readers retain their compatible default behaviour.
    let bytes;
    if (Number.isFinite(maximumBytes)) {
      // fstat limits the initial allocation. Read exactly that snapshot size
      // on the same fd and probe one byte so growth cannot bypass the bound.
      bytes = Buffer.alloc(metadata.size);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) throw new Error(`Локальный JSON изменился при чтении: ${filePath}`);
        offset += bytesRead;
      }
      if ((await handle.read(Buffer.alloc(1), 0, 1, offset)).bytesRead) {
        throw new Error(`Локальный JSON изменился при чтении: ${filePath}`);
      }
    } else {
      bytes = await handle.readFile();
    }
    const source = fatalUtf8
      ? new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      : bytes.toString("utf8");
    assertRuntimeHookBudget();
    return JSON.parse(source);
  } finally {
    await handle.close();
  }
};

export const readAssistantWorkspaceRunMetadata = (rootDirectory) => readPrivateJsonFile(
  path.join(rootDirectory, ".trelio-run.json"),
  { maximumBytes: MAX_ASSISTANT_RUN_METADATA_BYTES },
);

const readFallbackCredentials = async () => {
  await ensurePrivateDirectory(CONFIG_DIRECTORY);
  try {
    return await readPrivateJsonFile(CREDENTIAL_FILE);
  } catch (error) {
    if (error.code === "ENOENT") {
      return {};
    }
    throw error;
  }
};

export const writePrivateJsonFile = async (filePath, value) => {
  assertRuntimeHookBudget();
  await ensurePrivateDirectory(path.dirname(filePath));
  await assertPrivateFileIfPresent(filePath);
  const temporaryPath = `${filePath}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`;

  try {
    const handle = await fs.open(temporaryPath, "wx", 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (process.platform !== "win32") {
      await fs.chmod(temporaryPath, 0o600);
    }
    await assertPrivatePathKind(temporaryPath, "file");
    // Never publish private state after the hook budget has expired.
    assertRuntimeHookBudget();
    await fs.rename(temporaryPath, filePath);
    if (process.platform !== "win32") {
      await fs.chmod(filePath, 0o600);
    }
    await assertPrivatePathKind(filePath, "file");
  } finally {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
  }
};

const SKILL_ADMISSION_DIRECTORY = path.join(CONFIG_DIRECTORY, "skill-admissions");

const readRuntimeSkillAdmission = async (key, token) => {
  if (!key) return null; // Legacy runtime commands have no trusted session binding.
  const file = path.join(SKILL_ADMISSION_DIRECTORY, `${key}.json`);
  let entry;
  try {
    entry = await readPrivateJsonFile(file, { maximumBytes: SKILL_ADMISSION_MAX_BYTES });
  } catch (error) {
    if (error instanceof SyntaxError || error.code === "ENOENT") return null;
    throw error; // Unsafe owner/mode/symlink is not an authorization cache miss.
  }
  return openSkillAdmission({ entry, key, token });
};

const saveRuntimeSkillAdmission = async (key, token, resolution, verifiedAt) => {
  if (!key || !canCacheSkillAdmission(resolution)) return;
  const entry = sealSkillAdmission({ key, token, resolution, now: verifiedAt });
  if (!entry) return;
  await ensurePrivateDirectory(SKILL_ADMISSION_DIRECTORY);
  // Admission metadata is small and bounded independently of package retention.
  // Removing an old entry only causes fresh authorization; it never extends TTL.
  const files = [];
  for (const item of await fs.readdir(SKILL_ADMISSION_DIRECTORY, { withFileTypes: true })) {
    if (!item.isFile() || !/^[0-9a-f]{64}\.json$/u.test(item.name)) continue;
    const file = path.join(SKILL_ADMISSION_DIRECTORY, item.name);
    const stat = await fs.lstat(file);
    if (Date.now() - stat.mtimeMs >= SKILL_ADMISSION_TTL_MS) await fs.rm(file, { force: true });
    else files.push({ file, modifiedAt: stat.mtimeMs });
  }
  files.sort((a, b) => a.modifiedAt - b.modifiedAt);
  while (files.length >= SKILL_ADMISSION_MAX_ENTRIES) await fs.rm(files.shift().file, { force: true });
  await writePrivateJsonFile(path.join(SKILL_ADMISSION_DIRECTORY, `${key}.json`), entry);
};

const normalizeAgentRulesSnapshot = (rawSnapshot, { requireMarkdown = true } = {}) => {
  if (!rawSnapshot || typeof rawSnapshot !== "object") {
    throw new Error("Trelio вернул некорректный снимок платформенных правил.");
  }

  const revisionId = rawSnapshot.revisionId === null
    ? null
    : String(rawSnapshot.revisionId || "");
  const version = Number(rawSnapshot.version);
  const sha256 = String(rawSnapshot.sha256 || "").trim().toLowerCase();
  const rulesMarkdown = typeof rawSnapshot.rulesMarkdown === "string"
    ? rawSnapshot.rulesMarkdown
    : null;

  if (
    (revisionId !== null && !UUID_PATTERN.test(revisionId))
    || !Number.isSafeInteger(version)
    || version < 0
    || !/^[0-9a-f]{64}$/u.test(sha256)
    || (requireMarkdown && rulesMarkdown === null)
  ) {
    throw new Error("Trelio вернул некорректную metadata платформенных правил.");
  }

  if (rulesMarkdown !== null) {
    const sizeBytes = Buffer.byteLength(rulesMarkdown, "utf8");
    const calculatedSha256 = crypto
      .createHash("sha256")
      .update(rulesMarkdown, "utf8")
      .digest("hex");

    if (
      sizeBytes < 1
      || sizeBytes > 128 * 1024
      || calculatedSha256 !== sha256
    ) {
      throw new Error(
        "Содержимое платформенных правил не прошло проверку SHA-256 и размера.",
      );
    }
  }

  return {
    revisionId,
    version,
    sha256,
    ...(rulesMarkdown !== null ? { rulesMarkdown } : {}),
  };
};

const readAgentRulesCacheState = async () => {
  try {
    const state = await readPrivateJsonFile(AGENT_RULES_CACHE_FILE);
    return state && typeof state === "object" ? state : {};
  } catch (error) {
    if (error instanceof SyntaxError) {
      // Повреждённый необязательный cache можно безопасно заменить ответом
      // authenticated backend. Ошибки owner/mode/symlink остаются fail-closed.
      return {};
    }
    throw error;
  }
};

export const readCachedAgentRules = async (origin) => {
  const state = await readAgentRulesCacheState();
  const originKey = crypto.createHash("sha256").update(origin).digest("hex");
  const cached = state?.origins?.[originKey];

  if (!cached) {
    return null;
  }

  try {
    return normalizeAgentRulesSnapshot(cached);
  } catch {
    // Content mismatch означает только cache miss: authenticated backend
    // повторно пришлёт exact bytes, а unsafe filesystem state уже проверен
    // readPrivateJsonFile выше и не маскируется этим fallback.
    return null;
  }
};

export const cacheAgentRules = async (origin, rawSnapshot) => {
  const snapshot = normalizeAgentRulesSnapshot(rawSnapshot);
  const state = await readAgentRulesCacheState();
  const originKey = crypto.createHash("sha256").update(origin).digest("hex");
  const entries = Object.entries(
    state?.origins && typeof state.origins === "object" ? state.origins : {},
  )
    .filter(([key]) => key !== originKey)
    .slice(-19);
  const origins = Object.fromEntries(entries);

  origins[originKey] = {
    ...snapshot,
    origin,
    updatedAt: new Date().toISOString(),
  };
  await writePrivateJsonFile(AGENT_RULES_CACHE_FILE, {
    schemaVersion: 1,
    origins,
  });

  return snapshot;
};

export const applyAgentRulesHandshake = async (
  origin,
  rawHandshake,
  cachedSnapshot = null,
  { cacheRules = cacheAgentRules } = {},
) => {
  if (rawHandshake === undefined || rawHandshake === null) {
    throw new Error("Trelio не вернул обязательный handshake платформенных правил.");
  }

  if (rawHandshake?.status === "current") {
    const metadata = normalizeAgentRulesSnapshot(rawHandshake, {
      requireMarkdown: false,
    });

    if (!cachedSnapshot || cachedSnapshot.sha256 !== metadata.sha256) {
      throw new Error(
        "Trelio подтвердил хэш правил, которых нет в локальном проверенном cache.",
      );
    }

    if (
      cachedSnapshot.revisionId !== metadata.revisionId
      || cachedSnapshot.version !== metadata.version
    ) {
      // Restore может опубликовать прежние bytes новой immutable revision.
      // Hash уже подтверждает содержимое, но локальную metadata обновляем до
      // exact current revision, чтобы context index не ссылался на старую.
      return cacheRules(origin, {
        ...metadata,
        rulesMarkdown: cachedSnapshot.rulesMarkdown,
      });
    }

    return cachedSnapshot;
  }

  if (rawHandshake?.status !== "update_required") {
    throw new Error("Trelio вернул неизвестное состояние платформенных правил.");
  }

  const verifiedSnapshot = normalizeAgentRulesSnapshot(rawHandshake);
  return cacheRules(origin, verifiedSnapshot);
};

const parseJsonCommandOutput = (rawOutput, commandLabel) => {
  try {
    return JSON.parse(String(rawOutput || ""));
  } catch {
    throw new Error(`${commandLabel} вернул некорректный JSON.`);
  }
};

const buildChildProcessErrorDetail = (error) => (
  sliceUtf16CodePoints(String(error?.stderr || error?.stdout || error?.message || error).trim(), 0, 4_000)
);

export const isCodexPluginAutoUpdateEnvironment = (
  environment = process.env,
) => {
  if (
    environment.TRELIO_WORKSPACE_DISABLE_AUTO_UPDATE === "1"
    || environment.TRELIO_WORKSPACE_AUTO_UPDATE_REEXEC === "1"
    || environment.CLAUDE_CODE_ENTRYPOINT
    || environment.CLAUDE_ENV_FILE
    || environment.CLAUDE_EFFORT
  ) {
    return false;
  }

  // Bridge, запущенный из Codex, получает thread id. Не обновляем plugin из
  // обычного пользовательского терминала: там изменение локального каталога
  // не является частью уже доверенного Codex plugin lifecycle.
  return Boolean(environment.CODEX_THREAD_ID);
};

const parseStableVersion = (rawVersion) => {
  const match = /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/u.exec(
    String(rawVersion || "").trim(),
  );

  return match
    ? match.slice(1).map(Number)
    : null;
};

export const isStableVersionAtLeast = (rawVersion, rawMinimumVersion) => {
  const version = parseStableVersion(rawVersion);
  const minimum = parseStableVersion(rawMinimumVersion);

  if (!version || !minimum) {
    return false;
  }

  for (let index = 0; index < 3; index += 1) {
    if (version[index] > minimum[index]) return true;
    if (version[index] < minimum[index]) return false;
  }

  return true;
};

// Installed shells/components use ONE immutable-code retention engine. Profiles are
// closed host constants, never tool input or discovery of another cache version.
// Separate code-copy namespaces preserve the human store's legacy metadata and
// keep an assistant lifecycle from restoring the human plugin (or vice versa).
const codexRetentionProfiles = Object.freeze({
  human: Object.freeze({ name: "trelio-agent-workspaces", marketplace: CODEX_MARKETPLACE_NAME,
    pluginId: CODEX_PLUGIN_ID, directory: CODEX_PLUGIN_RETENTION_DIRECTORY,
    repository: CODEX_OFFICIAL_MARKETPLACE_SOURCE }),
  humanHooks: Object.freeze({ name: "trelio-agent-workspaces-hooks", marketplace: CODEX_MARKETPLACE_NAME,
    pluginId: "trelio-agent-workspaces-hooks@trelio-plugins",
    directory: path.join(CONFIG_DIRECTORY, "codex-human-hook-plugin-retention"),
    repository: CODEX_OFFICIAL_MARKETPLACE_SOURCE }),
  assistant: Object.freeze({ name: "trelio-digital-assistant", marketplace: "trelio-digital-assistants",
    pluginId: "trelio-digital-assistant@trelio-digital-assistants",
    directory: path.join(CONFIG_DIRECTORY, "codex-assistant-plugin-retention"),
    repository: "https://github.com/trelio-ru/digital-assistants.git" }),
  // Native Codex pins ALL files in a hook-owning bundle. This separately
  // installed, immutable executable component has no MCP/skills or mutable
  // main-version metadata. Reuse the same verifier/retention engine; do not
  // migrate trust, rewrite hashes or smuggle changing files into exclusions.
  assistantHooks: Object.freeze({ name: "trelio-digital-assistant-hooks", marketplace: "trelio-digital-assistants",
    pluginId: "trelio-digital-assistant-hooks@trelio-digital-assistants",
    directory: path.join(CONFIG_DIRECTORY, "codex-assistant-hook-plugin-retention"),
    repository: "https://github.com/trelio-ru/digital-assistants.git" }),
});
const codexRetentionProfile = profile => {
  if (!Object.hasOwn(codexRetentionProfiles, profile)) throw new Error("Unknown plugin retention profile.");
  return codexRetentionProfiles[profile];
};

const assertCodexPluginVersionPath = (pluginDirectory, version, profile = "human") => {
  const selected = codexRetentionProfile(profile);
  const absoluteDirectory = path.resolve(pluginDirectory);
  const pluginRoot = path.dirname(absoluteDirectory);
  const marketplaceRoot = path.dirname(pluginRoot);

  // Codex owns this versioned cache layout. Retention may recreate only an
  // exact path previously loaded for the official Trelio plugin; accepting an
  // arbitrary destination from local metadata would turn recovery into a
  // general filesystem write primitive.
  if (
    !parseStableVersion(version)
    || path.basename(absoluteDirectory) !== version
    || path.basename(pluginRoot) !== selected.name
    || path.basename(marketplaceRoot) !== selected.marketplace
  ) {
    throw new Error(
      "Codex вернул неподдерживаемый versioned path Trelio plugin.",
    );
  }

  return absoluteDirectory;
};

const inspectImmutableCodexPluginTree = async (
  pluginDirectory,
  expectedVersion,
  { requireCodexVersionPath = true, onRootValidated, profile = "human" } = {},
) => {
  const absoluteDirectory = requireCodexVersionPath
    ? assertCodexPluginVersionPath(pluginDirectory, expectedVersion, profile)
    : path.resolve(pluginDirectory);
  const rootMetadata = await fs.lstat(absoluteDirectory);
  if (!rootMetadata.isDirectory() || rootMetadata.isSymbolicLink()) {
    throw new Error("Каталог Trelio plugin для retention имеет небезопасный тип.");
  }
  onRootValidated?.();

  const treeHash = crypto.createHash("sha256");
  // Keep the historical whole-tree digest unchanged: schema-v1 snapshots and
  // updater journals must still verify their original bytes exactly. A second,
  // ephemeral digest compares executable/package bytes when native Codex has
  // changed ONLY its real root .git index/reflog metadata. Git config, hooks,
  // refs, attributes, objects and every package file stay in that comparison.
  // Repack/re-clone digests below only select additional bounded object checks;
  // they never validate a damaged snapshot or select replacement code.
  const payloadHash = crypto.createHash("sha256");
  const repackHash = crypto.createHash("sha256");
  const recloneHash = crypto.createHash("sha256");
  let hasCheckoutMetadata = false;
  let fileCount = 0;
  let totalBytes = 0;

  const inspectDirectory = async (directory, relativeDirectory = "") => {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, "en"));

    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name);
      const relativePath = path.posix.join(
        relativeDirectory,
        entry.name,
      );
      const metadata = await fs.lstat(absolutePath);

      // A marketplace package is immutable regular files/directories only.
      // Refusing links and special files prevents the backup from escaping its
      // source root or changing meaning between validation and restoration.
      if (metadata.isSymbolicLink()) {
        throw new Error(`Retention запрещает symlink в plugin: ${relativePath}`);
      }
      if (metadata.isDirectory()) {
        if (relativePath === ".git") hasCheckoutMetadata = true;
        await inspectDirectory(absolutePath, relativePath);
        continue;
      }
      if (!metadata.isFile()) {
        throw new Error(
          `Retention запрещает специальный файл в plugin: ${relativePath}`,
        );
      }

      fileCount += 1;
      totalBytes += metadata.size;
      if (
        fileCount > CODEX_RETAINED_PLUGIN_MAX_FILE_COUNT
        || totalBytes > CODEX_RETAINED_PLUGIN_MAX_BYTES
      ) {
        throw new Error("Trelio plugin превышает безопасный размер retention.");
      }

      const bytes = await fs.readFile(absolutePath);
      treeHash.update(`${Buffer.byteLength(relativePath, "utf8")}:`);
      treeHash.update(relativePath, "utf8");
      treeHash.update(`:${bytes.byteLength}:`);
      treeHash.update(bytes);
      const checkoutState = relativePath === ".git/index" || relativePath.startsWith(".git/logs/");
      if (!checkoutState) {
        payloadHash.update(`${Buffer.byteLength(relativePath, "utf8")}:`);
        payloadHash.update(relativePath, "utf8");
        payloadHash.update(`:${bytes.byteLength}:`);
        payloadHash.update(bytes);
      }
      // A physical Git pack may be re-encoded without changing any object.
      // This THIRD ephemeral comparison is insufficient by itself: its only
      // caller also verifies every decoded object's identity/content below.
      // Config, hooks, refs, loose objects, alternates and unknown files stay
      // byte-strict; only SHA-1 native pack/idx/rev containers are candidates.
      const objectPack = /^\.git\/objects\/pack\/pack-[a-f0-9]{40}\.(pack|idx|rev)$/u.test(relativePath);
      if (!checkoutState && !objectPack) {
        repackHash.update(`${Buffer.byteLength(relativePath, "utf8")}:`);
        repackHash.update(relativePath, "utf8");
        repackHash.update(`:${bytes.byteLength}:`);
        repackHash.update(bytes);
      }
      // A native re-clone of a detached immutable distribution may carry a
      // newer INACTIVE main ref/tag inventory and more valid packed history.
      // This comparison is usable ONLY for hook-free assistant main bundles,
      // with identical detached HEAD/commit content and decoded object checks.
      // Config/hooks/alternates/loose objects/all package bytes stay strict.
      if (!checkoutState && !objectPack && ![".git/packed-refs", ".git/refs/heads/main"].includes(relativePath)) {
        recloneHash.update(`${Buffer.byteLength(relativePath, "utf8")}:`);
        recloneHash.update(relativePath, "utf8");
        recloneHash.update(`:${bytes.byteLength}:`);
        recloneHash.update(bytes);
      }
    }
  };

  await inspectDirectory(absoluteDirectory);
  const manifestPath = path.join(
    absoluteDirectory,
    ".codex-plugin",
    "plugin.json",
  );
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  if (
    manifest?.name !== codexRetentionProfile(profile).name
    || manifest?.version !== expectedVersion
  ) {
    throw new Error("Retention получил несовместимый manifest Trelio plugin.");
  }
  return {
    installedPath: absoluteDirectory,
    version: expectedVersion,
    treeSha256: treeHash.digest("hex"),
    payloadTreeSha256: payloadHash.digest("hex"),
    repackTreeSha256: repackHash.digest("hex"),
    recloneTreeSha256: recloneHash.digest("hex"),
    hasCheckoutMetadata,
    fileCount,
    totalBytes,
  };
};

const buildCodexPluginRetentionEntryId = ({
  installedPath,
  version,
  treeSha256,
}) => crypto.createHash("sha256").update(JSON.stringify({
  installedPath,
  version,
  treeSha256,
})).digest("hex");

const readRetainedCodexPluginEntries = async (retentionDirectory, profile = "human") => {
  const selected = codexRetentionProfile(profile);
  await ensurePrivateDirectory(retentionDirectory);
  const directoryEntries = await fs.readdir(retentionDirectory, {
    withFileTypes: true,
  });
  const retainedEntries = [];

  for (const directoryEntry of directoryEntries) {
    if (
      !/^[0-9a-f]{64}$/u.test(directoryEntry.name)
      || !directoryEntry.isDirectory()
      || directoryEntry.isSymbolicLink()
    ) {
      throw new Error(
        `Небезопасная запись в каталоге plugin retention: ${directoryEntry.name}`,
      );
    }

    const entryDirectory = path.join(retentionDirectory, directoryEntry.name);
    await assertPrivatePathKind(entryDirectory, "directory");
    const metadata = await readPrivateJsonFile(path.join(
      entryDirectory,
      "metadata.json",
    ));
    const installedPath = typeof metadata?.installedPath === "string"
      ? assertCodexPluginVersionPath(metadata.installedPath, metadata.version, profile)
      : null;

    if (
      metadata?.schemaVersion !== 1
      || metadata?.pluginId !== selected.pluginId
      || metadata?.marketplaceName !== selected.marketplace
      || !installedPath
      || !/^[0-9a-f]{64}$/u.test(String(metadata?.treeSha256 || ""))
      || buildCodexPluginRetentionEntryId({
        installedPath,
        version: metadata.version,
        treeSha256: metadata.treeSha256,
      }) !== directoryEntry.name
    ) {
      throw new Error("Некорректная metadata сохранённой версии Trelio plugin.");
    }

    retainedEntries.push({
      profile, entryDirectory,
      pluginDirectory: path.join(entryDirectory, "plugin"),
      installedPath,
      version: metadata.version,
      treeSha256: metadata.treeSha256,
    });
  }

  return retainedEntries.sort((left, right) => (
    left.installedPath.localeCompare(right.installedPath, "en")
  ));
};

const assertRetainedCodexPluginEntry = async (entry) => {
  const inspection = await inspectImmutableCodexPluginTree(
    entry.pluginDirectory,
    entry.version,
    { requireCodexVersionPath: false, profile: entry.profile },
  );
  if (inspection.treeSha256 !== entry.treeSha256) {
    throw new Error(
      `Сохранённая версия Trelio plugin ${entry.version} повреждена.`,
    );
  }
  return inspection;
};

/** Read only the already bounded, regular Git object store. An ephemeral bare
 * reader supplies ALL configuration/refs; the installed repository's config,
 * hooks, replacements, shallow state and ambient Git variables are never used.
 * The SAME verified Git executable decodes its pack format. No fetch, filters,
 * checkout, GC, source writes or new executable/provider path is permitted.
 * Raw object bytes remain local and bounded, and never enter a receipt/log.
 */
const readRetainedPluginGitObjects = async (pluginDirectory, signal, selectedCommit = null) => {
  let temporaryDirectory;
  let bytes;
  let stage = "object-store";
  try {
    const objectDirectory = path.join(pluginDirectory, ".git", "objects");
    const metadata = await fs.lstat(objectDirectory);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) throw new Error();
    for (const name of ["alternates", "http-alternates"]) {
      try { await fs.lstat(path.join(objectDirectory, "info", name)); }
      catch (error) { if (error.code === "ENOENT") continue; throw error; }
      throw new Error(); // Never follow an external object pool, even if empty.
    }
    stage = "isolated-reader";
    temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-plugin-object-reader-"));
    const gitDirectory = path.join(temporaryDirectory, "reader.git");
    await fs.mkdir(path.join(gitDirectory, "objects"), {recursive: true});
    await fs.mkdir(path.join(gitDirectory, "refs"));
    await fs.writeFile(path.join(gitDirectory, "config"), "[core]\nrepositoryformatversion = 0\nbare = true\n");
    await fs.writeFile(path.join(gitDirectory, "HEAD"), "ref: refs/heads/unused\n");
    // Removing every inherited Git key also handles Windows case aliases and
    // prevents trace/config/alternate variables from exporting raw object data.
    const environment = Object.fromEntries(Object.keys(process.env)
      .filter(name => /^GIT_/iu.test(name)).map(name => [name, undefined]));
    Object.assign(environment, {GIT_CONFIG_GLOBAL: GIT_DISABLED_GLOBAL_CONFIG_PATH,
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_COUNT: "0", GIT_CONFIG_PARAMETERS: "",
      GIT_OBJECT_DIRECTORY: objectDirectory, GIT_ALTERNATE_OBJECT_DIRECTORIES: "",
      GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0"});
    stage = "native-read";
    const result = await runGit(["--git-dir", gitDirectory, "-c", "protocol.allow=never",
      "cat-file", "--batch-all-objects", "--batch"], {
      cwd: temporaryDirectory, env: environment, encoding: null, signal,
    });
    bytes = result.stdout;
    if (!Buffer.isBuffer(bytes) || result.stderr.length || bytes.length > CODEX_RETAINED_PLUGIN_MAX_BYTES)
      throw new Error();
    stage = "object-framing";
    const digest = crypto.createHash("sha256");
    let offset = 0, count = 0, previous = "", selectedSha256 = null;
    while (offset < bytes.length) {
      const newline = bytes.indexOf(10, offset);
      if (newline < offset || newline - offset > 100) throw new Error();
      const header = bytes.subarray(offset, newline).toString("latin1");
      const match = /^([a-f0-9]{40}) (commit|tree|blob|tag) (0|[1-9][0-9]{0,8})$/u.exec(header);
      if (!match || ++count > 8192 || match[1] <= previous) throw new Error();
      const size = Number(match[3]), end = newline + 1 + size;
      if (size > CODEX_RETAINED_PLUGIN_MAX_BYTES || end >= bytes.length || bytes[end] !== 10) throw new Error();
      const body = bytes.subarray(newline + 1, end);
      // Verify Git's reported object ID independently, then compare SHA-256
      // content too. A SHA-1 collision/corrupt index cannot lend new bytes the
      // retained object's identity; extra/unreachable objects remain visible.
      if (crypto.createHash("sha1").update(`${match[2]} ${size}\0`).update(body).digest("hex") !== match[1])
        throw new Error();
      digest.update(header + "\n");
      const bodySha256 = crypto.createHash("sha256").update(body).digest("hex");
      digest.update(bodySha256 + "\n");
      if (match[1] === selectedCommit && match[2] === "commit") selectedSha256 = bodySha256;
      previous = match[1]; offset = end + 1;
    }
    if (!count) throw new Error();
    const inventorySha256 = digest.digest("hex");
    if (selectedCommit !== null && selectedSha256 === null) throw new Error();
    return selectedCommit === null ? inventorySha256 : {inventorySha256, selectedSha256};
  } catch {
    // Native stderr/stdout can contain object contents or local paths. Do not
    // expose it through the updater's error chain or retry the failed action.
    throw new Error(`Retained plugin Git objects could not be verified (${stage}).`);
  } finally {
    bytes?.fill(0);
    if (temporaryDirectory) {
      try { await fs.rm(temporaryDirectory, {recursive: true, force: true, maxRetries: 4, retryDelay: 25}); }
      catch { throw new Error("Retained plugin Git reader cleanup failed."); }
    }
  }
};

const matchesRetainedCodexPluginTree = async (entry, retained, existing) => {
  // Native Git may refresh index/reflog data after our snapshot but before the
  // next maintenance cycle, or repack an unchanged complete object inventory.
  // The default comparison keeps payload/config/hooks/refs byte-exact; a
  // changed pack needs equality of EVERY decoded object. The narrow hook-free
  // detached re-clone branch below additionally admits inactive main history.
  // Nothing is
  // restored/executed in place. Both trees were bounded/type-checked above;
  // a gitdir file, symlink, changed hook/manifest or corrupted copy cannot pass.
  // This also handles old schema-v1 copies without changing hashes, migrating
  // metadata, clearing an update latch or touching native hook approvals.
    if (existing.treeSha256 === entry.treeSha256
      || existing.hasCheckoutMetadata && retained.hasCheckoutMetadata
        && existing.payloadTreeSha256 === retained.payloadTreeSha256) return true;
    if (!existing.hasCheckoutMetadata || !retained.hasCheckoutMetadata) return false;
    let selectedCommit = null;
    if (existing.repackTreeSha256 !== retained.repackTreeSha256) {
      if (entry.profile !== "assistant" || existing.recloneTreeSha256 !== retained.recloneTreeSha256) return false;
      // Never extend the hook-owner/legacy human comparison. Only a main
      // bundle explicitly delegating its hooks to the independent immutable
      // component can ignore inactive native clone refs. An inline/default
      // hook declaration or any executable hook path keeps the strict refusal.
      if (!await readAssistantHookComponentRequirement(entry.pluginDirectory)) return false;
      const manifest = JSON.parse(await fs.readFile(path.join(entry.pluginDirectory, ".codex-plugin/plugin.json"), "utf8"));
      if (Object.hasOwn(manifest, "hooks")) return false;
      for (const name of ["hooks", "hooks.json"]) {
        try { await fs.lstat(path.join(entry.pluginDirectory, name)); return false; }
        catch (error) { if (error.code !== "ENOENT") throw error; }
      }
      selectedCommit = (await fs.readFile(path.join(entry.pluginDirectory, ".git/HEAD"), "utf8")).trim();
      if (!/^[a-f0-9]{40}$/u.test(selectedCommit)) return false;
    }
    const signal = AbortSignal.timeout(10_000); // ONE budget for both object stores.
    const before = await readRetainedPluginGitObjects(entry.pluginDirectory, signal, selectedCommit);
    const after = await readRetainedPluginGitObjects(entry.installedPath, signal, selectedCommit);
    if (selectedCommit === null ? before !== after : before.selectedSha256 !== after.selectedSha256) return false;
    // A reader cannot bless a concurrently changing pack/config/payload. The
    // historical schema-v1 hash and the complete observed installed tree must
    // STILL match after decoding. No source or metadata is rewritten.
    const saved = await assertRetainedCodexPluginEntry(entry);
    const current = await inspectImmutableCodexPluginTree(entry.installedPath, entry.version, {profile: entry.profile});
    return saved.treeSha256 === retained.treeSha256 && current.treeSha256 === existing.treeSha256;
};

const restoreOneRetainedCodexPlugin = async (entry) => {
  const retained = await assertRetainedCodexPluginEntry(entry);
  const matchesRetained = existing => matchesRetainedCodexPluginTree(entry, retained, existing);

  try {
    const existing = await inspectImmutableCodexPluginTree(
      entry.installedPath,
      entry.version,
      { profile: entry.profile },
    );
    if (!await matchesRetained(existing)) {
      throw new Error(
        `Codex cache уже содержит другие bytes версии ${entry.version}.`,
      );
    }
    return false;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const targetParent = path.dirname(entry.installedPath);
  try {
    await fs.lstat(targetParent);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;

    const marketplaceDirectory = path.dirname(targetParent);
    const marketplaceMetadata = await fs.lstat(marketplaceDirectory);
    if (
      !marketplaceMetadata.isDirectory()
      || marketplaceMetadata.isSymbolicLink()
      || path.basename(marketplaceDirectory) !== codexRetentionProfile(entry.profile).marketplace
    ) {
      throw new Error("Каталог Codex marketplace для retention небезопасен.");
    }
    await fs.mkdir(targetParent, { mode: 0o700 }).catch((mkdirError) => {
      if (mkdirError.code !== "EEXIST") throw mkdirError;
    });
  }
  const parentMetadata = await fs.lstat(targetParent);
  if (!parentMetadata.isDirectory() || parentMetadata.isSymbolicLink()) {
    throw new Error("Родительский каталог Codex plugin cache небезопасен.");
  }

  const temporaryPath = path.join(
    targetParent,
    `.${entry.version}.trelio-retain-${process.pid}-${crypto.randomBytes(8).toString("hex")}`,
  );
  try {
    await fs.cp(entry.pluginDirectory, temporaryPath, {
      recursive: true,
      dereference: false,
      errorOnExist: true,
      force: false,
      preserveTimestamps: true,
      verbatimSymlinks: true,
    });
    const copied = await inspectImmutableCodexPluginTree(
      temporaryPath,
      entry.version,
      { requireCodexVersionPath: false, profile: entry.profile },
    );
    if (copied.treeSha256 !== entry.treeSha256) {
      throw new Error(
        `Копия Trelio plugin ${entry.version} изменилась при восстановлении.`,
      );
    }

    // Native Windows cache cleanup can leave the version directory itself
    // behind after deleting every child. MoveFileEx cannot replace even that
    // empty directory. Remove ONLY a positively observed empty regular root;
    // nonrecursive rmdir refuses a concurrent new file, so no package bytes,
    // checkout metadata or foreign installation are deleted or overwritten.
    try {
      const destination = await fs.lstat(entry.installedPath);
      if (destination.isDirectory() && !destination.isSymbolicLink()
        && (await fs.readdir(entry.installedPath)).length === 0) {
        await fs.rmdir(entry.installedPath);
      }
    } catch (error) {
      if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error;
    }

    try {
      await fs.rename(temporaryPath, entry.installedPath);
    } catch (error) {
      // Windows can report an existing non-empty destination as EPERM.
      // Accept only a fully verified identical concurrent publication; a real
      // permission failure, absent destination or different tree still fails.
      if (!["EEXIST", "ENOTEMPTY", "EPERM"].includes(error.code)) throw error;
      let concurrent;
      let concurrentRootValidated = false;
      try {
        concurrent = await inspectImmutableCodexPluginTree(entry.installedPath, entry.version, {
          profile: entry.profile, onRootValidated: () => { concurrentRootValidated = true; },
        });
      } catch (verificationError) {
        // A second external prune can start after a competing MCP published
        // its tree but before we finish checking it. A positively observed
        // regular directory followed by ENOENT proves that deletion race.
        // Let the live observer recheck the known cache path next time; do not
        // replay rename. An absent destination alone cannot prove this and
        // must retain the original permission failure below.
        if (concurrentRootValidated && verificationError.code === "ENOENT") {
          throw verificationError;
        }
        // In particular, an absent target does not turn a real EPERM into a
        // retryable ENOENT. Preserve the rename refusal unless its exact
        // independently verified postcondition was actually achieved.
        if (error.code === "EPERM") throw error;
        throw verificationError;
      }
      if (!await matchesRetained(concurrent)) throw error;
    }
  } finally {
    await fs.rm(temporaryPath, { recursive: true, force: true });
  }

  return true;
};

export const restoreRetainedCodexPluginInstallations = async ({
  retentionDirectory, profile = "human",
} = {}) => {
  retentionDirectory ??= codexRetentionProfile(profile).directory;
  const entries = await readRetainedCodexPluginEntries(retentionDirectory, profile);
  for (const entry of entries) {
    await restoreOneRetainedCodexPlugin(entry);
  }
  return entries.length;
};

export const retainLoadedCodexPluginInstallation = async ({
  loadedPluginDirectory = LOADED_CODEX_PLUGIN_DIRECTORY,
  loadedPluginVersion = PLUGIN_VERSION,
  retentionDirectory, profile = "human",
} = {}) => {
  const selected = codexRetentionProfile(profile);
  retentionDirectory ??= selected.directory;
  const source = await inspectImmutableCodexPluginTree(
    loadedPluginDirectory,
    loadedPluginVersion,
    { profile },
  );
  // Assistant snapshots also contain verified but NEVER activated candidates.
  // They are immutable recovery evidence, not a request to install every saved
  // version again. Native Codex chooses the newest materialized cache version:
  // resurrecting a failed candidate here silently undoes its native rollback.
  // Each live assistant MCP/supervisor already owns a watcher for its exact
  // loaded entry; this invocation may preserve only that same source. Keep the
  // historical human/component lifecycle unchanged, including explicit full
  // restore calls and every ordinary snapshot/type/integrity guard.
  if (profile === "assistant") {
    // The old batch restore also initialized this protected root. Keep that
    // SAME private-directory admission before publishing our first snapshot.
    await ensurePrivateDirectory(retentionDirectory);
  } else {
    await restoreRetainedCodexPluginInstallations({ retentionDirectory, profile });
  }
  const entryId = buildCodexPluginRetentionEntryId({
    installedPath: source.installedPath,
    version: source.version,
    treeSha256: source.treeSha256,
  });
  const entryDirectory = path.join(retentionDirectory, entryId);
  const pluginDirectory = path.join(entryDirectory, "plugin");

  try {
    const existingMetadata = await fs.lstat(entryDirectory);
    if (!existingMetadata.isDirectory() || existingMetadata.isSymbolicLink()) {
      throw new Error("Небезопасный каталог сохранённой версии Trelio plugin.");
    }
    const [existingEntry] = (await readRetainedCodexPluginEntries(
      retentionDirectory, profile,
    )).filter((entry) => entry.entryDirectory === entryDirectory);
    if (!existingEntry) {
      throw new Error("Retention entry не соответствует своему content id.");
    }
    await assertRetainedCodexPluginEntry(existingEntry);
    return existingEntry;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const temporaryDirectory = path.join(
    path.dirname(retentionDirectory),
    `.codex-plugin-retention-${entryId}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`,
  );
  try {
    await fs.mkdir(temporaryDirectory, { mode: 0o700 });
    if (process.platform !== "win32") {
      await fs.chmod(temporaryDirectory, 0o700);
    }
    await fs.cp(source.installedPath, path.join(temporaryDirectory, "plugin"), {
      recursive: true,
      dereference: false,
      errorOnExist: true,
      force: false,
      preserveTimestamps: true,
      verbatimSymlinks: true,
    });
    if (process.platform !== "win32") {
      await fs.chmod(path.join(temporaryDirectory, "plugin"), 0o700);
    }
    const copied = await inspectImmutableCodexPluginTree(
      path.join(temporaryDirectory, "plugin"),
      source.version,
      { requireCodexVersionPath: false, profile },
    );
    if (copied.treeSha256 !== source.treeSha256) {
      throw new Error("Trelio plugin изменился при создании retention-копии.");
    }
    await writePrivateJsonFile(path.join(temporaryDirectory, "metadata.json"), {
      schemaVersion: 1,
      pluginId: selected.pluginId,
      marketplaceName: selected.marketplace,
      installedPath: source.installedPath,
      version: source.version,
      treeSha256: source.treeSha256,
      createdAt: new Date().toISOString(),
    });

    try {
      await fs.rename(temporaryDirectory, entryDirectory);
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY", "EPERM"].includes(error.code)) throw error;
      if (error.code === "EPERM") {
        // Two live MCPs can snapshot the same content id. Windows reports the
        // losing directory rename as EPERM rather than EEXIST. Prove the exact
        // private winner and its complete bytes before accepting that result;
        // never retry rename, change ACLs or swallow an ordinary access denial.
        try {
          await assertPrivatePathKind(entryDirectory, "directory");
          await assertRetainedCodexPluginEntry({
            profile, pluginDirectory, version: source.version, treeSha256: source.treeSha256,
          });
        } catch {
          throw error;
        }
      }
    }
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }

  const entries = await readRetainedCodexPluginEntries(retentionDirectory, profile);
  const retained = entries.find((entry) => entry.entryDirectory === entryDirectory);
  if (!retained) {
    throw new Error("Codex plugin retention не сохранил проверенную версию.");
  }
  await assertRetainedCodexPluginEntry(retained);
  return retained;
};

/**
 * Keep the exact shell selected by the loader usable for this MCP lifetime.
 * The signed runtime lives outside Codex's cache, but the client's already
 * approved hook commands and skill paths still point into that cache. A
 * marketplace refresh may prune those paths without stopping this process.
 * Preserve bytes, never select a newer shell or change hook trust/config.
 * The caller starts this only AFTER writing initialize, outside its queues.
 */
export const startLoadedCodexPluginPreservation = ({
  environment = process.env,
  retentionDirectory,
  checkIntervalMs = 1_000,
  onError = () => process.stderr.write("Trelio: exact plugin preservation failed; automatic repair stopped.\n"),
} = {}) => {
  const loadedPluginDirectory = environment.TRELIO_PLUGIN_ROOT;
  const shellComponentVersion = environment.TRELIO_PLUGIN_VERSION;
  // Exact cache layout establishes one of the closed installed components. Neither
  // CLAUDE_PLUGIN_ROOT nor a similar directory name may choose a profile/store.
  // Source checkouts and other clients remain outside this code-only lifecycle.
  let profile;
  let loadedPluginVersion;
  try {
    if (!loadedPluginDirectory || !parseStableVersion(shellComponentVersion)) {
      throw new Error("No loader-selected shell.");
    }
    const cacheRoot = path.resolve(environment.CODEX_HOME || path.join(os.homedir(), ".codex"), "plugins", "cache");
    profile = Object.keys(codexRetentionProfiles).find(key => {
      const item = codexRetentionProfiles[key];
      // The dedicated plugin embeds the pinned HUMAN loader unchanged. Its
      // TRELIO_PLUGIN_VERSION is that common component's version (e.g. 3.2.3),
      // not the assistant distribution version (e.g. 0.1.3). Select only the
      // basename of this exact loader-selected directory, never a sibling or
      // a "latest" version. The immutable-tree inspector below independently
      // requires the assistant's native manifest to match that exact version.
      // Keep the human profile's existing environment/version equality intact.
      const version = key !== "human"
        ? path.basename(path.resolve(loadedPluginDirectory)) : shellComponentVersion;
      return sameLocalPath(loadedPluginDirectory, path.join(cacheRoot, item.marketplace, item.name, version));
    });
    if (!profile) throw new Error("Not the exact Codex cache.");
    loadedPluginVersion = profile !== "human"
      ? path.basename(path.resolve(loadedPluginDirectory)) : shellComponentVersion;
    assertCodexPluginVersionPath(loadedPluginDirectory, loadedPluginVersion, profile);
    retentionDirectory ??= codexRetentionProfile(profile).directory;
  } catch {
    return { ready: Promise.resolve(null), close: async () => {} };
  }

  let stopped = false;
  let watcher = null;
  let timer = null;
  let pendingCheck = null;
  let pendingWatchFailure = null;
  const stop = () => {
    stopped = true;
    watcher?.close();
    if (timer) clearInterval(timer);
  };
  const failed = (error) => {
    if (stopped) return;
    stop();
    onError(error);
  };
  const ready = retainLoadedCodexPluginInstallation({
    loadedPluginDirectory, loadedPluginVersion, retentionDirectory, profile,
  }).then((entry) => {
    if (stopped) return entry;
    const marketplaceDirectory=path.dirname(path.dirname(entry.installedPath));
    const marketplaceAbsent=async()=>{
      try {await fs.lstat(marketplaceDirectory);return false;}
      catch(error){if(error.code==='ENOENT')return true;throw error;}
    };
    const check = () => {
      if (stopped || pendingCheck) return;
      // A cheap existence check covers watcher event coalescing and parent
      // recreation. Hash/copy only after loss; never hash the package each tick.
      pendingCheck = (async () => {
        try {
          const current = await fs.lstat(entry.installedPath);
          if (!current.isDirectory() || current.isSymbolicLink()) {
            throw new Error("Loaded plugin path changed type.");
          }
          // A retained native version may be pruned in place: the directory
          // remains regular but empty. Let the SAME verified restore below
          // publish the original snapshot; never merge a nonempty directory.
          if ((await fs.readdir(entry.installedPath)).length !== 0) return;
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
        if (!stopped) await restoreOneRetainedCodexPlugin(entry);
      })().catch((error) => {
        // Native source replacement can prune the entire marketplace parent
        // between remove/add, not just this version. Its positive absence is
        // NOT permission to create a marketplace. Keep the same timer alive
        // and wait for native Codex to recreate it; the normal publisher then
        // restores only this caller's original verified snapshot. An arbitrary
        // ENOENT, inaccessible parent, changed tree or missing snapshot stays
        // terminal. Never retry the source mutation from this observation.
        const parentDisappeared=error.code==='ENOENT'&&typeof error.path==='string'
          &&sameLocalPath(error.path,marketplaceDirectory);
        const relative = typeof error.path === "string"
          ? path.relative(path.dirname(entry.installedPath), path.resolve(error.path)) : "..";
        const first = relative.split(path.sep)[0];
        const cacheDisappeared = error.code === "ENOENT"
          && (first === entry.version || first.startsWith(`.${entry.version}.trelio-retain-`));
        if (!cacheDisappeared&&!parentDisappeared) failed(error);
      }).finally(() => { pendingCheck = null; });
    };
    const watchFailed=error=>{
      // Windows may invalidate a watched directory handle when native Codex
      // removes that directory. A fresh no-follow absence distinguishes this
      // from access denial; the original periodic observer supplies continuity
      // without creating paths, rearming against another root or changing ACLs.
      watcher?.close();watcher=null;
      pendingWatchFailure=marketplaceAbsent().then(absent=>{if(!absent)failed(error);},failed)
        .finally(()=>{pendingWatchFailure=null;});
    };
    // The parent normally survives pruning. If native source replacement
    // removes it in the snapshot -> watch gap, the SAME periodic observer is
    // sufficient until its positive return; no substitute directory is watched.
    try {
      watcher = watchDirectory(marketplaceDirectory, check);
      watcher.on("error", watchFailed);
      watcher.unref();
    } catch(error) {watchFailed(error);}
    timer = setInterval(check, checkIntervalMs);
    timer.unref();
    check(); // Close the copy -> watch race if refresh happened meanwhile.
    return entry;
  });
  // Failures are visible and terminal; permission/integrity failures never
  // become an endless repair loop or a reason to overwrite different bytes.
  ready.catch(failed);
  return {
    ready,
    close: async () => {
      stop();
      await ready.catch(() => {});
      await pendingCheck;
      await pendingWatchFailure;
    },
  };
};

const runCodexPluginMutationWithRetention = async (
  operation,
  {
    preserveLoadedPlugin = true,
    loadedPluginDirectory = LOADED_CODEX_PLUGIN_DIRECTORY,
    loadedPluginVersion = PLUGIN_VERSION,
    retentionDirectory, profile = "human",
  } = {},
) => {
  if (!preserveLoadedPlugin) return operation();

  const loadedEntry = await retainLoadedCodexPluginInstallation({
    loadedPluginDirectory,
    loadedPluginVersion,
    retentionDirectory, profile,
  });

  let operationResult;
  let operationError = null;
  try {
    operationResult = await operation();
  } catch (error) {
    operationError = error;
  }

  try {
    // Codex may prune versioned cache folders on both marketplace upgrade and
    // an otherwise harmless `plugin add`. Preserve the actual caller even on
    // failure, but never turn dormant assistant archives into native installs.
    // In particular an archived newer FAILED candidate must stay private after
    // an exact older-version add. Other live assistant callers independently
    // watch their own entries; human/component restoration retains its ABI.
    if (profile === "assistant") await restoreOneRetainedCodexPlugin(loadedEntry);
    else await restoreRetainedCodexPluginInstallations({ retentionDirectory, profile });
  } catch (retentionError) {
    throw new Error(
      "Codex обновил plugin cache, но Trelio не смог восстановить пути активных задач.",
      { cause: retentionError },
    );
  }

  if (operationError) throw operationError;
  return operationResult;
};

export const isTransientCodexMarketplaceUpdateError = (error) => {
  if (
    error?.killed === true
    || error?.code === "ETIMEDOUT"
    || error?.code === "ECONNRESET"
    || error?.code === "EAI_AGAIN"
  ) {
    return true;
  }

  const detail = buildChildProcessErrorDetail(error);

  return /(?:timed?\s*out|timeout|econnreset|eai_again|enotfound|dns|connection|tls|ssl|502|503|504|git\s+ls-remote|index\.lock|another git process)/iu.test(
    detail,
  );
};

const runCodexJsonCommand = async (
  argumentsList,
  {
    execFileCommand = execFileAsync,
    environment = process.env,
  } = {},
) => {
  const result = await execFileCommand("codex", argumentsList, {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    env: {
      ...environment,
      GIT_TERMINAL_PROMPT: "0",
      GIT_PAGER: "cat",
    },
    timeout: PLUGIN_UPDATE_COMMAND_TIMEOUT_MS,
    shell: false,
    windowsHide: true,
  });

  return parseJsonCommandOutput(result.stdout, `codex ${argumentsList.join(" ")}`);
};

class AssistantCodexMarketplaceAbsentError extends Error {
  constructor(){super('The native assistant marketplace is absent.');}
}

const assertOfficialCodexMarketplace = async ({
  execFileCommand = execFileAsync,
  environment = process.env, profile = "human",
} = {}) => {
  const selected = codexRetentionProfile(profile);
  const result = await runCodexJsonCommand(
    CODEX_MARKETPLACE_LIST_ARGUMENTS,
    { execFileCommand, environment },
  );
  if(!Array.isArray(result?.marketplaces))throw new Error('Invalid native marketplace inventory.');
  // Native Codex lists bundled marketplaces as name/root only. Validate their
  // common row shape, not Git-only fields they do not own. Only the exact
  // selected assistant source below may establish official Git provenance.
  if(profile==='assistant'&&(result.marketplaces.some(row=>!row||typeof row!=='object'||Array.isArray(row)
    ||typeof row.name!=='string'||!row.name||typeof row.root!=='string'||!path.isAbsolute(row.root))
    ||new Set(result.marketplaces.map(row=>row.name)).size!==result.marketplaces.length))
    throw new Error('Invalid native assistant marketplace inventory.');
  const matches=result.marketplaces.filter(item=>item?.name===selected.marketplace);
  if(profile==='assistant'&&matches.length===0)throw new AssistantCodexMarketplaceAbsentError();
  const marketplace=matches.length===1?matches[0]:null;

  if (
    marketplace?.marketplaceSource?.sourceType !== "git"
    || marketplace.marketplaceSource.source !== selected.repository
  ) {
    throw new Error(
      "Тихое обновление разрешено только для официального Git marketplace Trelio.",
    );
  }
};

// Native inventory and public discovery MUST interpret exactly the same fixed
// repository/ref grammar. Public metadata is only an update hint; immutable
// native installation, retained bytes and hook review remain separate gates.
const codexMarketplaceSourceVersion=(manifest,profile)=>{
  const selected=codexRetentionProfile(profile),entries=manifest?.plugins?.filter(row=>row?.name===selected.name);
  const source=entries?.length===1?entries[0].source:null;
  const hookProfile=profile==='humanHooks'||profile==='assistantHooks';
  const sourceVersion=typeof source?.ref==='string'?(hookProfile?/^hooks-v([0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9})$/u:/^plugin-v([0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9})$/u).exec(source.ref)?.[1]:null;
  // The first component was a root Git-URL checkout. Native Codex includes
  // that checkout's mutable index/reflog in its hook fingerprint. New releases
  // use its supported fixed subdirectory projection so NO checkout metadata
  // enters the installed hook bundle. Keep the immutable legacy source readable
  // during migration; never reinterpret it or prune metadata after installation.
  const projectedHooks=profile==='humanHooks'||profile==='assistantHooks'&&sourceVersion!=='0.1.0';
  const validHookSource=!hookProfile||Object.keys(source??{}).sort().join(',')===(projectedHooks?'path,ref,source,url':'ref,source,url');
  if(manifest?.name!==selected.marketplace||source?.source!==(projectedHooks?'git-subdir':'url')
    ||projectedHooks&&source.path!=='./plugin'||!validHookSource||source?.url!==selected.repository||!sourceVersion)
    throw new Error('Invalid immutable plugin source.');
  return sourceVersion;
};

/** Fixed public-code discovery only. Keeping native Codex pinned prevents its
 * own startup from installing a rejected candidate. This bounded token-free
 * read still discovers future releases without temporarily unpinning native
 * configuration. Never execute response content or treat it as install proof. */
export const readAssistantPluginLatestVersion=async({signal,fetchResponse=fetch}={})=>{
  const deadline=AbortSignal.timeout(10_000);signal=signal?AbortSignal.any([signal,deadline]):deadline;
  signal.throwIfAborted();
  const response=await fetchResponse('https://raw.githubusercontent.com/trelio-ru/digital-assistants/main/.agents/plugins/marketplace.json',
    {redirect:'error',credentials:'omit',cache:'no-store',signal});
  if(response.status!==200)throw new Error('Official assistant marketplace discovery failed.');
  const bytes=await readBoundedResponseBuffer(response,256*1024,'Assistant marketplace');signal.throwIfAborted();
  if(!isUtf8(bytes))throw new Error('Invalid official assistant marketplace encoding.');
  let manifest;try{manifest=JSON.parse(bytes.toString('utf8'));}catch{throw new Error('Invalid official assistant marketplace JSON.');}
  return codexMarketplaceSourceVersion(manifest,'assistant');
};

/** Content-free native inventory for the same fixed updater/retention profile.
 * Discovery is NOT installation: an absent/disabled plugin is never enabled by
 * maintenance. Read only the exact marketplace root returned by Codex; never
 * enumerate cache versions or accept a model-selected Git URL/ref/path. */
export const readCodexPluginUpdateInventory = async ({profile = "human",
  execFileCommand = execFileAsync, environment = process.env, filesystem = fs,
  receipt = null, retentionDirectory,allowMissingMarketplace=false, standaloneMigration = false} = {}) => {
  const selected = codexRetentionProfile(profile);
  if(typeof allowMissingMarketplace!=='boolean'||allowMissingMarketplace&&profile!=='assistant')throw new Error('Invalid native absence selection.');
  if (typeof standaloneMigration !== "boolean" || standaloneMigration && profile !== "human") {
    throw new Error("Invalid standalone Codex migration profile.");
  }
  try{await assertOfficialCodexMarketplace({execFileCommand, environment, profile});}
  catch(error){
    // Only a COMPLETE native empty catalogue and the owner's explicit enabled
    // plugin setting can reconcile a protected source-switch gap. IO/foreign/
    // malformed inventories and an owner opt-out never acquire this result.
    if(!(error instanceof AssistantCodexMarketplaceAbsentError)||!allowMissingMarketplace
      ||await readCodexPluginEnablement({pluginId:selected.pluginId,environment})!==true)throw error;
    return {state:'marketplace_absent'};
  }
  const catalog = await runCodexJsonCommand(CODEX_MARKETPLACE_LIST_ARGUMENTS, {execFileCommand, environment});
  const matches = catalog.marketplaces.filter(row => row.name === selected.marketplace);
  if (matches.length !== 1 || typeof matches[0].root !== "string" || !path.isAbsolute(matches[0].root))
    throw new Error("Invalid native marketplace inventory.");
  const manifestPath = path.join(matches[0].root, ".agents", "plugins", "marketplace.json");
  const metadata = await filesystem.lstat(manifestPath);
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 256 * 1024)
    throw new Error("Unsafe marketplace manifest.");
  const manifest = JSON.parse(await filesystem.readFile(manifestPath, "utf8"));
  const entries = standaloneMigration && manifest?.name === selected.marketplace && Array.isArray(manifest.plugins)
    ? manifest.plugins.filter(row => row?.name === selected.name) : null;
  const source = entries?.length === 1 ? entries[0].source : null;
  const marketplaceSource = matches[0].marketplaceSource;
  // The official Git marketplace now bundles the human plugin inside its own
  // checkout. Migration only qualifies the already installed copy, so there is
  // no plugin distribution ref to resolve. The updater still requires its
  // immutable ref; a local marketplace or a different relative path is refused.
  const bundledForMigration = marketplaceSource?.sourceType === "git"
    && marketplaceSource.source === selected.repository
    && source?.source === "local" && source.path === "./plugins/trelio-agent-workspaces"
    && Object.keys(source).sort().join(",") === "path,source";
  const sourceVersion = bundledForMigration ? null : codexMarketplaceSourceVersion(manifest, profile);
  const hookProfile = profile === "humanHooks" || profile === "assistantHooks";
  const listing = await runCodexJsonCommand(["plugin", "list", "--marketplace", selected.marketplace, "--json"], {execFileCommand, environment});
  if (!Array.isArray(listing.installed)) throw new Error("Invalid plugin inventory.");
  const installed = listing.installed.filter(row => row.pluginId === selected.pluginId);
  if(hookProfile&&installed.length===0)return {state:'absent',desiredVersion:sourceVersion};
  if (installed.length !== 1 || installed[0].installed !== true || installed[0].enabled !== true)
    return {state: "disabled"};
  const version = installed[0].version;
  if (!parseStableVersion(version)) throw new Error("Invalid installed plugin version.");
  const home = environment.CODEX_HOME || path.join(environment.USERPROFILE || environment.HOME || "", ".codex");
  if (!path.isAbsolute(home)) throw new Error("Invalid Codex root.");
  const installedPath = path.join(home, "plugins", "cache", selected.marketplace, selected.name, version);
  // The SAME bounded immutable-tree inspector hashes every regular payload
  // file and validates the native manifest, not merely version text.
  const tree = await inspectImmutableCodexPluginTree(installedPath, version, {profile});
  let receiptTreeSha256 = tree.treeSha256;
  if (receipt !== null) {
    if (profile !== "assistant" || !parseStableVersion(receipt.version) || !/^[a-f0-9]{64}$/u.test(receipt.treeSha256 ?? ""))
      throw new Error("Invalid protected assistant plugin receipt.");
    if (receipt.version === version && receipt.treeSha256 !== tree.treeSha256) {
      // The protected updater's ORIGINAL digest selects one immutable snapshot,
      // never a latest sibling/hash guess. A native re-clone may have changed
      // metadata only: reuse the SAME strict retention comparison, including
      // full saved-digest validation and end-of-read fences. No journal, source,
      // Git metadata or Codex approval is rewritten to make a mismatch pass.
      const entries = (await readRetainedCodexPluginEntries(retentionDirectory ?? selected.directory, profile))
        .filter(entry => entry.version === version && entry.treeSha256 === receipt.treeSha256
          && sameLocalPath(entry.installedPath, installedPath));
      if (entries.length !== 1) throw new Error("Original assistant plugin receipt is unavailable.");
      const retained = await assertRetainedCodexPluginEntry(entries[0]);
      if (!await matchesRetainedCodexPluginTree(entries[0], retained, tree)) throw new Error("Assistant plugin receipt bytes differ.");
      receiptTreeSha256 = receipt.treeSha256;
    }
  }
  const requirement=profile==='assistant'?await readAssistantHookComponentRequirement(installedPath):null;
  let integritySha256=null;
  if(hookProfile){
    integritySha256=await verifyAssistantHookComponentIntegrity(installedPath,{version,filesystem,profile});
  }
  return {state: "installed", version, desiredVersion: sourceVersion, installedPath,
    treeSha256: receiptTreeSha256,...(receiptTreeSha256 !== tree.treeSha256 ? {observedTreeSha256:tree.treeSha256} : {}),
    ...(requirement?{hookComponent:requirement}:{}),...(integritySha256?{integritySha256}:{})};
};

/** A marketplace source commit can advertise a version BEFORE its generated
 * immutable Git ref has been published. Check that exact public ref with the
 * SAME verified Git engine before writing an installation intent. A successful
 * empty read is pending publication; network/diagnostic/ambiguous reads throw
 * and never mean absence. This is readiness only, not trust or install proof.
 * Native Codex still installs/verifies the official source independently. */
export const readAssistantPluginPublishedRef = async ({profile,version,signal,readGit=runGit,sourceTag=false}) => {
  if(!['assistant','assistantHooks','humanHooks'].includes(profile)||!parseStableVersion(version)
    ||typeof sourceTag!=='boolean'||sourceTag&&profile!=='assistant')
    throw new Error('Invalid assistant distribution selection.');
  signal?.throwIfAborted();
  const ref=`refs/tags/${sourceTag?'v':profile==='assistant'?'plugin-v':'hooks-v'}${version}`;
  const result=await readGit(['-c','credential.helper=','-c','core.askPass=','ls-remote','--refs',
    codexRetentionProfile(profile).repository,ref],{signal,timeout:10_000,maxBuffer:16*1024,
    env:{GIT_TERMINAL_PROMPT:'0',GIT_PAGER:'cat',GIT_ASKPASS:'',SSH_ASKPASS:''}});
  signal?.throwIfAborted();
  if(typeof result?.stdout!=='string'||typeof result.stderr!=='string'||result.stderr.length
    ||Buffer.byteLength(result.stdout)>1024)throw new Error('Assistant distribution read was not complete.');
  const text=result.stdout.trim();
  if(!text)return false;
  const parts=text.split('\t');
  if(parts.length!==2||!/^[a-f0-9]{40}$/u.test(parts[0])||parts[1]!==ref)
    throw new Error('Assistant distribution read was ambiguous.');
  return true;
};

export const validateCodexHookComponentRequirement = (value, profile) => {
  if (!["humanHooks", "assistantHooks"].includes(profile)) throw new Error("Invalid Codex hook profile.");
  if(!value||Object.getPrototypeOf(value)!==Object.prototype
    ||Object.keys(value).sort().join(',')!=='integritySha256,pluginId,version'
    ||value.pluginId!==codexRetentionProfile(profile).pluginId
    ||!parseStableVersion(value.version)||!/^[a-f0-9]{64}$/u.test(value.integritySha256??''))
    throw new Error('Invalid assistant hook component requirement.');
  return {...value};
};
export const validateAssistantHookComponentRequirement = value => validateCodexHookComponentRequirement(value, "assistantHooks");

/** Validate the whole executable dependency, not merely a version or its
 * inventory text. The native trust decision remains separate and mandatory.
 * No mutable main instructions, credentials or new executor belong here. */
export const verifyAssistantHookComponentIntegrity = async (root,{version,integritySha256=null,filesystem=fs,profile="assistantHooks"}={}) => {
  if (!["humanHooks", "assistantHooks"].includes(profile)) throw new Error("Invalid Codex hook profile.");
  if(!path.isAbsolute(root)||!parseStableVersion(version))throw new Error('Invalid hook component root.');
  const names=['.gitattributes','.codex-plugin/plugin.json','hooks/hooks.json',
    ...['launch-trelio-node','launch-trelio-node.cmd','resolve-node.ps1','trelio-host-runtime-download.mjs',
      'trelio-host-runtime-loader.mjs','trelio-host-runtime-shell.mjs','trelio-mcp-startup-budget.mjs'].map(name=>`scripts/${name}`)];
  const allowed=new Set(names),directories=new Set(['.codex-plugin','hooks','scripts']);
  for(const relative of ['',...directories]){
    const directory=path.join(root,relative),metadata=await filesystem.lstat(directory);
    if(!metadata.isDirectory()||metadata.isSymbolicLink())throw new Error('Unsafe hook component directory.');
    for(const name of await filesystem.readdir(directory)){
      const child=relative?`${relative}/${name}`:name;
      // Only the historical 0.1.0 root Git-URL source has checkout metadata.
      // Current native git-subdir installs must contain only the fixed payload;
      // accepting .git there would reintroduce unstable native trust hashes.
      // Do not remove it: refuse the unexpected materialization, preserving all
      // bytes and the native user's trust decision for diagnosis.
      if(relative===''&&name==='.git'){
        if(profile!=="assistantHooks"||version!=='0.1.0')throw new Error('Unexpected hook checkout metadata.');
        const gitMetadata=await filesystem.lstat(path.join(directory,name));
        if(!gitMetadata.isDirectory()||gitMetadata.isSymbolicLink())throw new Error('Unsafe hook checkout metadata.');
        continue;
      }
      if(!(relative===''&&directories.has(name))&&child!=='package-integrity.json'&&!allowed.has(child))
        throw new Error('Unexpected hook component file.');
    }
  }
  const file=path.join(root,'package-integrity.json'),metadata=await filesystem.lstat(file);
  if(!metadata.isFile()||metadata.isSymbolicLink()||metadata.size>256*1024)throw new Error('Unsafe hook component inventory.');
  const bytes=await filesystem.readFile(file),hash=crypto.createHash('sha256').update(bytes).digest('hex');
  if(integritySha256!==null&&hash!==integritySha256)throw new Error('Hook component integrity differs from required bytes.');
  const inventory=JSON.parse(bytes);
  if(!inventory||inventory.schemaVersion!==1||inventory.plugin!==codexRetentionProfile(profile).name||inventory.version!==version
    ||Object.keys(inventory).sort().join(',')!=='files,plugin,schemaVersion,sharedShell,version'
    ||!Array.isArray(inventory.files)||inventory.files.length!==names.length)throw new Error('Invalid hook component inventory.');
  for(const entry of inventory.files){
    if(!entry||Object.keys(entry).sort().join(',')!=='mode,path,sha256,size'||!allowed.delete(entry.path)
      ||![0o644,0o755].includes(entry.mode)||!Number.isSafeInteger(entry.size)||entry.size<0||entry.size>1024*1024
      ||!/^[a-f0-9]{64}$/u.test(entry.sha256??''))throw new Error('Invalid hook component entry.');
    const target=path.join(root,entry.path),stat=await filesystem.lstat(target);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==entry.size)throw new Error('Unsafe hook component entry.');
    const contents=await filesystem.readFile(target);
    if(contents.length!==entry.size||crypto.createHash('sha256').update(contents).digest('hex')!==entry.sha256)
      throw new Error('Hook component bytes changed.');
  }
  return hash;
};

/** Metadata from the exact already selected main bundle, never a model path or
 * a sibling cache scan. Legacy combined bundles legitimately have no field.
 * A malformed present descriptor is never a legacy/no-hook fallback. */
export const readAssistantHookComponentRequirement = async root => {
  if(typeof root!=='string'||!path.isAbsolute(root))throw new Error('Invalid assistant plugin root.');
  const file=path.join(root,'package-integrity.json');let metadata;
  try{metadata=await fs.lstat(file);}catch(error){if(error.code==='ENOENT')return null;throw error;}
  if(!metadata.isFile()||metadata.isSymbolicLink()||metadata.size>256*1024)throw new Error('Unsafe assistant plugin inventory.');
  const inventory=JSON.parse(await fs.readFile(file,'utf8'));
  if(!Object.hasOwn(inventory,'hookComponent'))return null;
  if(inventory.schemaVersion!==1||inventory.plugin!=='trelio-digital-assistant')throw new Error('Invalid assistant plugin inventory.');
  return validateAssistantHookComponentRequirement(inventory.hookComponent);
};

/** Read one requirement from the exact loader-selected main package. Missing
 * metadata is legacy only for a combined main; the new empty native declaration
 * is checked by diagnostics and must never be interpreted as hook-free access. */
export const readHumanCodexHookComponentRequirement = async root => {
  if (typeof root !== "string" || !path.isAbsolute(root)) throw new Error("Invalid human plugin root.");
  const file = path.join(root, "codex-hook-component.json");
  let metadata;
  try { metadata = await fs.lstat(file); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 4096) throw new Error("Unsafe human hook requirement.");
  return validateCodexHookComponentRequirement(JSON.parse(await fs.readFile(file, "utf8")), "humanHooks");
};

/** Native installed/enabled metadata selects ONE exact cache path. The SAME
 * full-file verifier used for assistant hooks checks every executable byte.
 * No directory scan, installation, trust/config write or approval migration is
 * part of this read. Keep disabled and unreadable states separate from absence. */
export const inspectHumanCodexHookComponent = async ({ pluginDirectory = LOADED_CODEX_PLUGIN_DIRECTORY,
  environment = process.env, execFileCommand = execFileAsync } = {}) => {
  const selected = codexRetentionProfile("humanHooks");
  let expected;
  try { expected = await readHumanCodexHookComponentRequirement(pluginDirectory); }
  catch { return { status: "invalid_requirement", pluginId: selected.pluginId, version: null }; }
  if (!expected) return { status: "missing_requirement", pluginId: selected.pluginId, version: null };
  const result = { pluginId: selected.pluginId, version: expected.version };
  let listing;
  try {
    listing = await runCodexJsonCommand(["plugin", "list", "--marketplace", selected.marketplace, "--json"], { environment, execFileCommand });
  } catch { return { ...result, status: "not_checked" }; }
  if (!Array.isArray(listing?.installed)) return { ...result, status: "not_checked" };
  const matches = listing.installed.filter(row => row.pluginId === selected.pluginId);
  if (matches.length === 0) return { ...result, status: "missing" };
  if (matches.length !== 1 || matches[0].installed !== true) return { ...result, status: "not_checked" };
  if (matches[0].enabled !== true) return { ...result, status: "disabled" };
  if (matches[0].version !== expected.version) return { ...result, status: "version_mismatch" };
  const codeHome = path.resolve(environment.CODEX_HOME || path.join(os.homedir(), ".codex"));
  const installedPath = path.join(codeHome, "plugins/cache", selected.marketplace, selected.name, expected.version);
  try {
    await verifyAssistantHookComponentIntegrity(installedPath, { profile: "humanHooks", version: expected.version,
      integritySha256: expected.integritySha256 });
  } catch { return { ...result, status: "invalid_component" }; }
  return { ...result, status: "ready", installedPath };
};

/** Complete the combined-main -> independent-hooks migration in code. Only an
 * already retained native HUMAN Codex main may install its exact dependency.
 * This is deliberately outside doctor/tool handlers and initialize: loading an
 * enabled plugin performs its dependency migration without model instructions
 * or a second installation command from every existing user. Native trust is
 * still a separate human decision; disabled/changed components stay untouched.
 *
 * The SAME native updater, immutable-source reader, full inventory verifier,
 * code retention and private PID-owned mutex are reused. A durable intent is
 * written BEFORE native add: a lost reply, process death or later uninstall can
 * only reconcile the installed inventory, never replay that write on restart.
 */
export const migrateHumanCodexHookComponent = async ({
  entry, environment = process.env, migrationDirectory, retentionDirectory,
  execFileCommand = execFileAsync, resolveExecutable = resolveCodexExecutable,
  readPublishedRef = readAssistantPluginPublishedRef, signal,
} = {}) => {
  if (entry?.profile !== "human" || environment.CLAUDE_CODE_ENTRYPOINT || environment.CLAUDE_ENV_FILE
    || environment.TRELIO_WORKSPACE_DISABLE_AUTO_UPDATE === "1") return { status: "not_applicable" };
  const main = entry.installedPath;
  const codeHome = path.resolve(environment.CODEX_HOME || path.join(os.homedir(), ".codex"));
  if (!sameLocalPath(main, path.join(codeHome, "plugins/cache/trelio-plugins/trelio-agent-workspaces", entry.version)))
    return { status: "not_applicable" };
  // Foreign native shells can inherit CODEX_* from a parent. Their root marker
  // wins before any Codex discovery/config/installation, just as in legacy MCP
  // migration. Claude's compatibility CLAUDE_PLUGIN_ROOT alone is not a veto.
  for (const name of ["plugin.json", "gigacode-extension.json"]) {
    try { await fs.lstat(path.join(main, name)); return { status: "not_applicable" }; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  const manifest = await readDiagnosticJsonFile(path.join(main, ".codex-plugin/plugin.json"));
  if (JSON.stringify(manifest.value?.hooks) !== '{"hooks":{}}') return { status: "not_applicable" };
  const requirement = await readHumanCodexHookComponentRequirement(main);
  if (!requirement) return { status: "invalid_requirement" };
  const explicitlyDisabled = async () => await readCodexPluginEnablement({ pluginId: requirement.pluginId, environment }) === false;
  if (await explicitlyDisabled()) return { status: "disabled" };
  const deadline = AbortSignal.timeout(120_000);
  signal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const executable = await resolveExecutable(environment, { signal });
  if (!executable) return { status: "cli_unavailable" };
  // Reuse native CLI resolution on all three OSes, including Desktop's narrow
  // PATH. Keep credential/chat/loader variables out of this model-free child.
  const execute = (_command, args, options) => execFileCommand(executable, args, { ...options, signal,
    env: { ...buildCodexEnvironment(environment), GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat" } });
  const inspect = () => inspectHumanCodexHookComponent({ pluginDirectory: main, environment, execFileCommand: execute });
  const before = await inspect();
  if (before.status !== "missing") return { status: before.status, component: before };
  const key = crypto.createHash("sha256").update(JSON.stringify([
    codeHome, requirement.pluginId, requirement.version, requirement.integritySha256,
  ])).digest("hex");
  // Retention roots admit ONLY immutable snapshot IDs. Keep the mutable attempt
  // journal in a sibling namespace, including when tests/custom callers isolate
  // retention. Otherwise its first directory would invalidate future snapshots.
  const root = migrationDirectory ?? path.join(
    `${retentionDirectory ?? codexRetentionProfile("humanHooks").directory}-migration`, key);
  await ensurePrivateDirectory(root);
  const { withMirrorRetentionLock } = await import("./trelio-mirror-retention.mjs");
  return withMirrorRetentionLock(root, async () => {
    signal.throwIfAborted();
    // Another MCP/user may have installed or disabled it while we waited.
    const current = await inspect();
    if (current.status !== "missing") return { status: current.status, component: current };
    const file = path.join(root, "attempt.json");
    let attempt = null;
    try {
      await fs.lstat(file);
      attempt = await readPrivateJsonFile(file, { maximumBytes: 4096 });
    }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    if (attempt !== null) {
      if (Object.keys(attempt).sort().join(",") !== "integritySha256,pluginId,schemaVersion,state,version"
        || attempt.schemaVersion !== 1 || attempt.pluginId !== requirement.pluginId
        || attempt.version !== requirement.version || attempt.integritySha256 !== requirement.integritySha256
        || !["attempted", "installed"].includes(attempt.state)) throw new Error("Invalid hook migration receipt.");
      return { status: "installation_unconfirmed" };
    }
    // A stale/missing/foreign marketplace is a preflight failure, never an
    // excuse to register another source or overwrite an existing component.
    const inventory = await readCodexPluginUpdateInventory({ profile: "humanHooks", environment, execFileCommand: execute });
    if (inventory.state !== "absent" || inventory.desiredVersion !== requirement.version)
      return { status: "source_unavailable" };
    if (!await readPublishedRef({ profile: "humanHooks", version: requirement.version, signal }))
      return { status: "publication_pending" };
    const last = await inspect();
    if (last.status !== "missing") return { status: last.status, component: last };
    if (await explicitlyDisabled()) return { status: "disabled" };
    signal.throwIfAborted();
    attempt = { schemaVersion: 1, ...requirement, state: "attempted" };
    await writePrivateJsonFile(file, attempt);
    try {
      await runCodexPluginMutationWithRetention(() => resolveInstalledCodexPluginBridge({
        profile: "humanHooks", minimumVersion: requirement.version, environment, execFileCommand: execute,
        preserveLoadedPlugin: false,
      }), { loadedPluginDirectory: main, loadedPluginVersion: entry.version,
        retentionDirectory: retentionDirectory ?? path.dirname(entry.entryDirectory), profile: "human" });
    } catch {
      // Native stdout/stderr can contain local config/paths. Preserve the
      // durable attempt and determine success ONLY by a fresh exact read.
    }
    const after = await inspect();
    if (after.status !== "ready") return { status: "installation_unconfirmed" };
    await writePrivateJsonFile(file, { ...attempt, state: "installed" });
    return { status: "installed", approvalStatus: "client_managed_unknown", component: after };
  });
};

/** The existing MCP keeps both exact code trees alive after initialize. Native
 * plugin updates can prune versioned cache paths while this client still owns
 * their command/skill references. Preserve only the verified installed hook
 * component alongside main, with the SAME retention engine and EOF lifetime.
 * Missing hooks are migrated separately through the native manager; disabled
 * or changed hooks are never enabled/overwritten by preservation. */
export const startHumanCodexPluginPreservation = (options = {}) => {
  const main = startLoadedCodexPluginPreservation(options);
  let hooks = null;
  let closed = false;
  const migrationAbort = new AbortController();
  const environment = options.environment ?? process.env;
  const inspectHookComponent = options.inspectHookComponent ?? inspectHumanCodexHookComponent;
  const ready = main.ready.then(async entry => {
    if (closed || entry?.profile !== "human") return entry;
    const manifest = await readDiagnosticJsonFile(path.join(entry.installedPath, ".codex-plugin/plugin.json"));
    if (usesCodexMcpRuntime(manifest.value)) return entry;
    const requirement = await readHumanCodexHookComponentRequirement(entry.installedPath);
    if (!requirement || closed) return entry;
    let component = await inspectHookComponent({ ...options, pluginDirectory: entry.installedPath, environment });
    if (["missing", "not_checked"].includes(component.status)) {
      const migrate = options.migrateHookComponent ?? migrateHumanCodexHookComponent;
      const migration = await migrate({ ...options, entry, environment, signal: migrationAbort.signal });
      if (closed) return entry;
      component = migration.component ?? await inspectHookComponent({ ...options, pluginDirectory: entry.installedPath, environment });
    }
    if (component.status !== "ready" || closed) return entry;
    hooks = startLoadedCodexPluginPreservation({ ...options,
      // Component version and pinned common shell version are independent. The
      // retention selector verifies its native manifest against the cache leaf.
      // An explicit alternate retention root must isolate BOTH components.
      // Never silently send its hook snapshot back into the user's default
      // store (including when the caller is an isolated test/diagnostic host).
      retentionDirectory: options.hookRetentionDirectory
        ?? (options.retentionDirectory ? `${options.retentionDirectory}-human-hooks` : undefined),
      environment: { ...environment, TRELIO_PLUGIN_ROOT: component.installedPath } });
    await hooks.ready;
    return entry;
  });
  ready.catch(error => {
    // This promise also owns descriptor/companion failures which the main
    // watcher never observes. Report one structural failure, without private
    // paths or a speculative repair, rather than hiding a failed snapshot.
    if (options.onError) options.onError(error);
    else process.stderr.write("Trelio: exact hook component preservation failed; automatic repair stopped.\n");
  });
  return { ready, close: async () => {
    closed = true;
    migrationAbort.abort();
    await ready.catch(() => {});
    await Promise.all([main.close(), hooks?.close()]);
  } };
};

export const inspectAssistantHookComponent = async ({requirement,...options}) => {
  const expected=validateAssistantHookComponentRequirement(requirement);
  const current=await readCodexPluginUpdateInventory({...options,profile:'assistantHooks'});
  return {...current,matches:current.state==='installed'&&current.version===expected.version
    &&current.integritySha256===expected.integritySha256};
};

/** ONE native dependency installation through the existing official updater.
 * Its caller persists the exact intent before this function reaches native
 * add. A lost reply must use inspectAssistantHookComponent, NEVER call this
 * installer again. Disabled, newer or same-version/tampered installations are
 * not silently enabled, downgraded or overwritten. This writes no trust. */
export const installAssistantHookComponent = async ({requirement,beforeInstall,
  readPublishedRef=readAssistantPluginPublishedRef,signal,...options}) => {
  const expected=validateAssistantHookComponentRequirement(requirement);
  const before=await inspectAssistantHookComponent({...options,requirement:expected});
  if(before.matches)return {...before,unchanged:true};
  if(before.state==='disabled'||before.desiredVersion!==expected.version
    ||before.state==='installed'&&isStableVersionAtLeast(before.version,expected.version)
    ||typeof beforeInstall!=='function')throw new Error('Assistant hook component is unavailable.');
  if(!await readPublishedRef({profile:'assistantHooks',version:expected.version,signal}))
    return {...before,publicationPending:true,unchanged:true};
  if(before.state==='installed')await retainLoadedCodexPluginInstallation({profile:'assistantHooks',
    loadedPluginDirectory:before.installedPath,loadedPluginVersion:before.version});
  await beforeInstall({...expected,previousVersion:before.state==='installed'?before.version:null});
  await resolveInstalledCodexPluginBridge({...options,profile:'assistantHooks',minimumVersion:expected.version,
    preserveLoadedPlugin:before.state==='installed',
    loadedPluginDirectory:before.installedPath,loadedPluginVersion:before.version});
  const installed=await inspectAssistantHookComponent({...options,requirement:expected});
  if(!installed.matches)throw new Error('Assistant hook component installation was not confirmed.');
  return {...installed,unchanged:false};
};

export const resolveInstalledCodexPluginBridge = async ({
  minimumVersion = null,
  execFileCommand = execFileAsync,
  environment = process.env,
  filesystem = fs,
  verifyMarketplace = true,
  preserveLoadedPlugin = true,
  loadedPluginDirectory = LOADED_CODEX_PLUGIN_DIRECTORY,
  loadedPluginVersion = PLUGIN_VERSION,
  retentionDirectory, profile = "human",
} = {}) => {
  const selected = codexRetentionProfile(profile);
  if (verifyMarketplace) {
    await assertOfficialCodexMarketplace({ execFileCommand, environment, profile });
  }
  const installation = await runCodexPluginMutationWithRetention(
    () => runCodexJsonCommand(
      profile === "human" ? CODEX_PLUGIN_INSTALL_ARGUMENTS : ["plugin", "add", selected.pluginId, "--json"],
      { execFileCommand, environment },
    ),
    {
      preserveLoadedPlugin,
      loadedPluginDirectory,
      loadedPluginVersion,
      retentionDirectory, profile,
    },
  );
  const installedPath = typeof installation?.installedPath === "string"
    ? path.resolve(installation.installedPath)
    : null;
  const version = typeof installation?.version === "string"
    ? installation.version.trim()
    : "";

  if (
    installation?.pluginId !== selected.pluginId
    || installation?.marketplaceName !== selected.marketplace
    || !installedPath
    || !parseStableVersion(version)
    || (minimumVersion && !isStableVersionAtLeast(version, minimumVersion))
  ) {
    return null;
  }

  const pluginDirectoryMetadata = await filesystem.lstat(installedPath);
  if (
    !pluginDirectoryMetadata.isDirectory()
    || pluginDirectoryMetadata.isSymbolicLink()
  ) {
    throw new Error("Codex вернул небезопасный каталог установленного Trelio plugin.");
  }

  const manifestPath = path.join(installedPath, ".codex-plugin", "plugin.json");
  const bridgePath = path.join(installedPath, "scripts", profile !== "human" ? "trelio-host-runtime-loader.mjs" : "trelio-workspace.mjs");
  const [manifestMetadata, bridgeMetadata, manifest] = await Promise.all([
    filesystem.lstat(manifestPath),
    filesystem.lstat(bridgePath),
    filesystem.readFile(manifestPath, "utf8").then((value) => JSON.parse(value)),
  ]);

  if (
    !manifestMetadata.isFile()
    || manifestMetadata.isSymbolicLink()
    || !bridgeMetadata.isFile()
    || bridgeMetadata.isSymbolicLink()
    || manifest?.name !== selected.name
    || manifest?.version !== version
  ) {
    throw new Error("Установленный Trelio plugin не прошёл проверку manifest/entrypoint.");
  }

  return {
    version,
    installedPath,
    bridgePath,
  };
};

export const updateCodexPluginMarketplace = async ({
  minimumVersion = null,
  onlyIfNewerThan = null, beforeInstall = null,
  execFileCommand = execFileAsync,
  environment = process.env,
  filesystem = fs,
  waitForRetry = wait,
  preserveLoadedPlugin = true,
  loadedPluginDirectory = LOADED_CODEX_PLUGIN_DIRECTORY,
  loadedPluginVersion = PLUGIN_VERSION,
  retentionDirectory, profile = "human",signal,readPublishedRef=readAssistantPluginPublishedRef,
  readLatestVersion=readAssistantPluginLatestVersion,readSource=readCodexAssistantMarketplaceSource,
} = {}) => {
  const selected = codexRetentionProfile(profile);
  let lastError = null;

  await assertOfficialCodexMarketplace({ execFileCommand, environment, profile });

  if(profile==='assistant'){
    const options={profile,execFileCommand,environment,filesystem,retentionDirectory};
    const inventory=await readCodexPluginUpdateInventory(options);
    if(inventory.state!=='installed')throw new Error('Plugin is disabled.');
    const latest=await readLatestVersion({signal});
    if(!parseStableVersion(latest))throw new Error('Invalid assistant release discovery.');
    if(isStableVersionAtLeast(inventory.version,latest)||onlyIfNewerThan&&isStableVersionAtLeast(onlyIfNewerThan,latest)){
      if(minimumVersion&&!isStableVersionAtLeast(inventory.version,minimumVersion))throw new Error('No eligible assistant version satisfies the required minimum.');
      return {...inventory,unchanged:true};
    }
    if(minimumVersion&&!isStableVersionAtLeast(latest,minimumVersion))throw new Error('Assistant discovery is below the required minimum.');
    // Check both independent refs before an install intent. An immutable main
    // distribution without its versioned marketplace source is not ready.
    if(!await readPublishedRef({profile,version:latest,signal})
      ||!await readPublishedRef({profile,version:latest,signal,sourceTag:true}))
      return {...inventory,unchanged:true,publicationPending:true};
    if(typeof beforeInstall!=='function')throw new Error('Missing assistant maintenance fence.');
    const fresh=await readCodexPluginUpdateInventory(options),source=await readSource({environment});
    if(fresh.state!=='installed'||![inventory.version,latest].includes(fresh.version)||source.configured!==true)
      throw new Error('Assistant source changed during public discovery.');
    if(preserveLoadedPlugin)await retainLoadedCodexPluginInstallation({profile,retentionDirectory,
      loadedPluginDirectory:inventory.installedPath,loadedPluginVersion:inventory.version});
    await beforeInstall(latest);
    await assertOfficialCodexMarketplace({execFileCommand,environment,profile});
    const mutate=args=>runCodexPluginMutationWithRetention(()=>runCodexJsonCommand(args,{execFileCommand,environment}),
      {profile,preserveLoadedPlugin,loadedPluginDirectory,loadedPluginVersion,retentionDirectory});
    // Native Codex cannot change a registered Git ref in place. Its SAME
    // durable installation intent covers this source gap; unknown outcomes
    // reconcile the original inventory and roll back, never repeat target add.
    await mutate(['plugin','marketplace','remove',selected.marketplace,'--json']);
    await mutate(['plugin','marketplace','add',selected.repository,'--ref',`v${latest}`,'--json']);
    const pinned=await readSource({environment});
    if(pinned.configured!==true||pinned.ref!==`v${latest}`)throw new Error('Assistant native source pin differs from its intent.');
    const selectedTarget=await readCodexPluginUpdateInventory(options);
    if(selectedTarget.state!=='installed'||selectedTarget.desiredVersion!==latest
      ||![inventory.version,latest].includes(selectedTarget.version))throw new Error('Assistant native source changed during installation.');
    // Desktop can materialize the newly eligible source itself. A positive
    // exact native installation is reconciled without another add invocation.
    if(selectedTarget.version===latest)return {version:latest,installedPath:selectedTarget.installedPath};
    const installation=await resolveInstalledCodexPluginBridge({minimumVersion:latest,execFileCommand,environment,filesystem,
      verifyMarketplace:false,preserveLoadedPlugin,loadedPluginDirectory,loadedPluginVersion,retentionDirectory,profile});
    if(installation?.version!==latest)throw new Error('Assistant native install version differs from its intent.');
    return installation;
  }

  for (
    let attempt = 0;
    attempt <= (profile === "assistant" ? 0 : PLUGIN_UPDATE_NETWORK_RETRY_DELAYS_MS.length);
    attempt += 1
  ) {
    try {
      const result = await runCodexPluginMutationWithRetention(
        () => runCodexJsonCommand(
          profile === "human" ? CODEX_MARKETPLACE_UPDATE_ARGUMENTS : ["plugin", "marketplace", "upgrade", selected.marketplace, "--json"],
          { execFileCommand, environment },
        ),
        {
          preserveLoadedPlugin,
          loadedPluginDirectory,
          loadedPluginVersion,
          retentionDirectory, profile,
        },
      );
      const errors = Array.isArray(result?.errors) ? result.errors : [];

      if (
        !Array.isArray(result?.selectedMarketplaces)
        || !result.selectedMarketplaces.includes(selected.marketplace)
        || errors.length > 0
      ) {
        throw new Error("Codex не подтвердил обновление Trelio marketplace.");
      }

      const installation = await resolveInstalledCodexPluginBridge({
        minimumVersion,
        execFileCommand,
        environment,
        filesystem,
        verifyMarketplace: false,
        preserveLoadedPlugin,
        loadedPluginDirectory,
        loadedPluginVersion,
        retentionDirectory, profile,
      });
      if (!installation) {
        throw new Error(
          minimumVersion
            ? `Codex marketplace не установил требуемую стабильную версию v${minimumVersion}.`
            : "Codex marketplace не вернул проверяемую стабильную версию Trelio plugin.",
        );
      }

      return installation;
    } catch (error) {
      lastError = error;
      const retryDelay = PLUGIN_UPDATE_NETWORK_RETRY_DELAYS_MS[attempt];

      if (
        retryDelay === undefined
        || !isTransientCodexMarketplaceUpdateError(error)
      ) {
        break;
      }

      await waitForRetry(retryDelay);
    }
  }

  throw new Error(
    `Тихое обновление Trelio plugin не выполнено: ${buildChildProcessErrorDetail(lastError)}`,
  );
};

/** A failed main may itself own the registered supervisor. Its live retention
 * watcher MUST preserve that code until normal parent handoff, so installing
 * an older version first would immediately resurrect the failed native cache.
 * Select only the protected previous receipt in the SAME cache family and
 * retained-code verifier. This is a technical handoff basis, never native
 * installed-version/readiness evidence or permission to delete live code. */
export const prepareAssistantCodexPluginRollbackHost = async ({version,treeSha256,
  loadedPluginDirectory,loadedPluginVersion,execFileCommand=execFileAsync,
  environment=process.env,retentionDirectory,guard=async()=>{},signal,allowMissingMarketplace=false,beforeRestore=null}={})=>{
  await guard();signal?.throwIfAborted();
  if(!parseStableVersion(version)||!/^[a-f0-9]{64}$/u.test(treeSha256??''))throw new Error('Invalid rollback host receipt.');
  if(beforeRestore!==null&&typeof beforeRestore!=='function')throw new Error('Invalid bootstrap preservation admission.');
  const profile='assistant',selected=codexRetentionProfile(profile);
  const current=await readCodexPluginUpdateInventory({profile,execFileCommand,environment,retentionDirectory,allowMissingMarketplace,
    receipt:{version,treeSha256}});
  if(!['installed','marketplace_absent'].includes(current.state))throw new Error('Rollback plugin is not enabled.');
  // Establish the SAME exact current-user native cache family lexically
  // before consulting the protected receipt. The live caller's old cache can
  // already have been positively pruned; requiring that vanished manifest
  // before restoring its own saved receipt deadlocks automatic rollback.
  const loadedPath=assertCodexPluginVersionPath(loadedPluginDirectory,loadedPluginVersion,profile);
  const home=environment.CODEX_HOME||path.join(environment.USERPROFILE||environment.HOME||'','.codex');
  if(!path.isAbsolute(home)||!sameLocalPath(path.dirname(loadedPath),path.join(home,'plugins','cache',selected.marketplace,selected.name)))
    throw new Error('Rollback host cache family differs.');
  const installedPath=path.join(path.dirname(loadedPath),version);
  const entries=(await readRetainedCodexPluginEntries(retentionDirectory??selected.directory,profile))
    .filter(entry=>entry.version===version&&entry.treeSha256===treeSha256&&sameLocalPath(entry.installedPath,installedPath));
  if(entries.length!==1)throw new Error('Original rollback host receipt is unavailable.');
  const retained=await assertRetainedCodexPluginEntry(entries[0]);
  const hookComponent=await readAssistantHookComponentRequirement(entries[0].pluginDirectory);
  let loaded=null;
  try {loaded=await inspectImmutableCodexPluginTree(loadedPath,loadedPluginVersion,{profile});}
  catch(error){
    // ONLY the positively absent SAME previous caller can use its original
    // receipt. A nested missing file in an existing tree is not absence, and
    // a missing failed/newer loader cannot borrow this previous snapshot.
    if(error.code!=='ENOENT'||!sameLocalPath(loadedPath,installedPath))throw error;
    let absent=false;
    try {await fs.lstat(loadedPath);}
    catch(observation){if(observation.code!=='ENOENT')throw observation;absent=true;}
    if(!absent)throw error;
  }
  const loadedHook=loaded?await readAssistantHookComponentRequirement(loaded.installedPath):hookComponent;
  if(['pluginId','version','integritySha256'].some(key=>hookComponent?.[key]!==loadedHook?.[key]
    ||current.state==='installed'&&hookComponent?.[key]!==current.hookComponent?.[key]))
    throw new Error('Rollback would change the hook component.');
  // Restore only a positively absent exact previous path. The common publisher
  // refuses changed/nonempty/unsafe trees; no cache scan, merge or pruning.
  await guard();signal?.throwIfAborted();
  // A surviving newer facade may preserve ONLY its still-running registered
  // previous parent's lost bootstrap. Its native registration observation is
  // host-owned and occurs after all receipt/hook/path checks, immediately before
  // publication. It never starts/retargets a task or authorizes GUI/business work.
  // Ordinary daemon rollback has no additional callback and retains its ABI.
  if(beforeRestore!==null){await beforeRestore();await guard();signal?.throwIfAborted();}
  await restoreOneRetainedCodexPlugin(entries[0]);
  const tree=await inspectImmutableCodexPluginTree(installedPath,version,{profile});
  if(!await matchesRetainedCodexPluginTree(entries[0],retained,tree))throw new Error('Rollback host receipt bytes differ.');
  await guard();signal?.throwIfAborted();
  if(sameLocalPath(loadedPath,installedPath))return null;
  return {state:'retained',version,installedPath,treeSha256,...(hookComponent?{hookComponent}:{})};
};

/** Recover the last verified assistant distribution through native Codex
 * commands only. The official immutable source tag contains the marketplace
 * reference for that SAME version. Marketplace remove/add is necessary because
 * native Codex refuses changing an existing source ref. It preserves the plugin
 * identity/configuration and never edits hook trust. Each lost phase is resolved
 * by fresh native inventory; no cache folder/config file is rewritten by us. */
export const restoreAssistantCodexPluginVersion = async ({version,treeSha256,execFileCommand=execFileAsync,
  environment=process.env,loadedPluginDirectory,loadedPluginVersion,retentionDirectory,
  readSource=readCodexAssistantMarketplaceSource}={}) => {
  if(!parseStableVersion(version)||!/^[0-9a-f]{64}$/u.test(treeSha256??''))throw new Error("Invalid rollback receipt.");
  const profile="assistant",selected=codexRetentionProfile(profile);
  const readInventory=()=>readCodexPluginUpdateInventory({profile,execFileCommand,environment,retentionDirectory,
    receipt:{version,treeSha256}});
  const run=args=>runCodexPluginMutationWithRetention(()=>runCodexJsonCommand(args,{execFileCommand,environment}),
    {profile,loadedPluginDirectory,loadedPluginVersion,retentionDirectory});
  const sources=async()=>{
    const result=await runCodexJsonCommand(CODEX_MARKETPLACE_LIST_ARGUMENTS,{execFileCommand,environment});
    if(!Array.isArray(result?.marketplaces))throw new Error("Invalid native marketplace inventory.");
    const rows=result.marketplaces.filter(row=>row.name===selected.marketplace);
    if(rows.length>1)throw new Error("Ambiguous native marketplace.");
    if(rows.length&& (rows[0].marketplaceSource?.sourceType!=="git"
      ||rows[0].marketplaceSource.source!=="https://github.com/trelio-ru/digital-assistants.git"))throw new Error("Foreign marketplace.");
    return rows[0]??null;
  };
  const present=await sources();
  // Even after losing the final response, an exact previously verified tree in
  // the native installed inventory proves installation. Confirm its pinned
  // source below without reinstalling/reopening that version a second time.
  let installed=null;
  if(present)installed=await readInventory();
  if(installed?.state==="disabled")throw new Error("Plugin was disabled by its owner.");
  if(installed?.version!==version||installed.treeSha256!==treeSha256){
    if(present)await run(["plugin","marketplace","remove",selected.marketplace,"--json"]);
    await run(["plugin","marketplace","add","https://github.com/trelio-ru/digital-assistants.git","--ref",`v${version}`,"--json"]);
    // The rollback tag must itself point to the matching immutable distribution,
    // not merely have a matching source tag name.
    const metadata=await readInventory();
    if(metadata.desiredVersion!==version)throw new Error("Rollback tag mismatch.");
    if(metadata.version!==version||metadata.treeSha256!==treeSha256){
      const result=await resolveInstalledCodexPluginBridge({profile,minimumVersion:version,execFileCommand,environment,
        loadedPluginDirectory,loadedPluginVersion,retentionDirectory});
      if(result?.version!==version)throw new Error("Rollback version mismatch.");
    }
    installed=await readInventory();
    if(installed.version!==version||installed.treeSha256!==treeSha256)throw new Error("Rollback tree mismatch.");
  }
  // Desktop startup can install main's advertised version independently of our
  // failed-version latch. Keep the native source pinned to this SAME immutable
  // prior release. Public, bounded discovery still finds future eligible fixes.
  // Read the native ref (which marketplace/list omits) before any repetition of
  // source registration after a lost result; never rewrite config ourselves.
  let source=await readSource({environment});
  if(source.configured!==true||source.ref!==`v${version}`){
    if(await sources())await run(['plugin','marketplace','remove',selected.marketplace,'--json']);
    await run(['plugin','marketplace','add',selected.repository,'--ref',`v${version}`,'--json']);
    source=await readSource({environment});
  }
  if(source.configured!==true||source.ref!==`v${version}`)throw new Error('Rollback source pin was not confirmed.');
  const restored=await readInventory();
  if(restored.version!==version||restored.treeSha256!==treeSha256||restored.desiredVersion!==version)throw new Error("Rollback read-back mismatch.");
  return restored;
};

const removePlaintextBridgeSessionToken = async (
  filePath,
  credentials,
  origin,
) => {
  if (typeof credentials?.[origin]?.bridgeSessionToken !== "string") return;

  const nextCredentials = { ...credentials };
  const nextCredential = { ...nextCredentials[origin] };
  delete nextCredential.bridgeSessionToken;
  if (Object.keys(nextCredential).length === 0) {
    delete nextCredentials[origin];
  } else {
    nextCredentials[origin] = nextCredential;
  }
  // Atomic replacement happens only after the OS-protected copy was read back
  // and compared. If this write fails, the previous working plaintext remains
  // intact and the next invocation can retry the same idempotent migration.
  await writePrivateJsonFile(filePath, nextCredentials);
};

const readProtectedWindowsBridgeSession = async (origin, credential) => {
  const protectedSession = credential?.bridgeSessionTokenProtected;
  if (protectedSession === undefined) return null;
  if (
    protectedSession?.schemaVersion !== 1
    || protectedSession.provider !== "windows-dpapi-current-user"
    || typeof protectedSession.ciphertext !== "string"
    || protectedSession.ciphertext.length === 0
  ) {
    throw new Error("Локальная Windows DPAPI запись bridge device-session повреждена.");
  }
  return unprotectWindowsBridgeSessionToken(origin, protectedSession.ciphertext);
};

const probeBridgeSessionToken = async (origin, token, { signal } = {}) => {
  try {
    // Compatibility is the smallest authenticated read shared by every bridge
    // session. It checks the live bearer without opening a Workspace, rotating
    // a lease or exposing company content.
    await request(origin, token, "/api/agent-workspaces/bridge-compatibility", {
      method: "GET",
      signal,
    });
    return { status: "ready" };
  } catch (error) {
    if (
      error instanceof TrelioApiError
      && error.statusCode === 401
      && ["BRIDGE_SESSION_INVALID", "BRIDGE_SESSION_REQUIRED"].includes(error.code)
    ) {
      return { status: "invalid", error };
    }
    // A transport failure, hard version gate or server error says nothing
    // about the credential. Keep both local copies and let the original
    // operation surface its real failure instead of guessing that one expired.
    return { status: "unknown", error };
  }
};

const selfRevokeBridgeSessionToken = async (origin, token, { signal } = {}) => {
  try {
    await request(origin, token, "/api/agent-workspaces/bridge-session/self-revoke", {
      method: "POST",
      signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reasonCode: "duplicate_legacy_session" }),
    });
    return true;
  } catch (error) {
    if (
      error instanceof TrelioApiError
      && error.statusCode === 401
      && ["BRIDGE_SESSION_INVALID", "BRIDGE_SESSION_REQUIRED"].includes(error.code)
    ) {
      // A session that disappeared between the read-only probe and revoke is
      // already safe to forget locally.
      return true;
    }
    return false;
  }
};

const withoutBridgeSessionFields = (credentials, origin) => {
  const nextCredentials = { ...credentials };
  const nextCredential = { ...nextCredentials[origin] };
  delete nextCredential.bridgeSessionToken;
  delete nextCredential.bridgeSessionTokenProtected;
  if (Object.keys(nextCredential).length === 0) {
    delete nextCredentials[origin];
  } else {
    nextCredentials[origin] = nextCredential;
  }
  return nextCredentials;
};

const clearInvalidMacosBridgeSessions = async (
  origin,
  keychainToken,
  credentials,
) => {
  await deleteMacosBridgeSessionToken(origin);
  try {
    await writePrivateJsonFile(
      CREDENTIAL_FILE,
      withoutBridgeSessionFields(credentials, origin),
    );
  } catch (error) {
    // Keep the operation fail-closed if the file changed concurrently or
    // became unwritable. Restoring the already-proven-invalid Keychain value
    // preserves the original conflict for a later deterministic retry instead
    // of leaving an invalid lone plaintext credential that would be migrated.
    await setMacosBridgeSessionToken(origin, keychainToken).catch(() => undefined);
    throw error;
  }
};

const reconcileBridgeSessionConflict = async ({
  origin,
  protectedToken,
  legacyToken,
  signal,
  promoteLegacyToken,
  removeLegacyToken,
  clearInvalidTokens,
}) => {
  const [protectedProbe, legacyProbe] = await Promise.all([
    probeBridgeSessionToken(origin, protectedToken, { signal }),
    probeBridgeSessionToken(origin, legacyToken, { signal }),
  ]);

  if (protectedProbe.status === "invalid" && legacyProbe.status === "invalid") {
    // Two independent 401 responses prove that a new pairing is required.
    // The platform callback owns atomic/rollback-safe local cleanup.
    await clearInvalidTokens();
    return null;
  }

  if (legacyProbe.status === "ready" && protectedProbe.status === "invalid") {
    try {
      // Promotion includes the protected write/read-back and legacy cleanup.
      // A failed migration keeps the verified file value usable for this call.
      await promoteLegacyToken();
    } catch {
      // The original operation can still authenticate with the live legacy
      // token. A later invocation repeats the read-only probes before retrying
      // any local mutation.
    }
    return legacyToken;
  }

  if (protectedProbe.status === "ready") {
    if (
      legacyProbe.status === "invalid"
      || (
        legacyProbe.status === "ready"
        && await selfRevokeBridgeSessionToken(origin, legacyToken, { signal })
      )
    ) {
      // The OS-protected credential is canonical. A second still-live legacy
      // session is revoked before its only local copy is removed. Ambiguous
      // revoke results retain the file for a later read-back.
      await removeLegacyToken().catch(() => undefined);
    }
    return protectedToken;
  }

  if (legacyProbe.status === "ready") {
    // The protected probe failed for a non-auth reason. Keep both copies, use
    // the one whose live read succeeded and retry cleanup later.
    return legacyToken;
  }

  // Neither probe established live state. Prefer the canonical OS-protected
  // value but preserve both copies so the original operation reports the real
  // transport/version failure instead of a fabricated credential conflict.
  return protectedToken;
};

// Optional diagnostics must never migrate, reconcile, revoke or replace a
// credential. Read only the current store; a missing/conflicting installation
// simply sends no event until ordinary bridge work restores its session.
export const readExistingBridgeSessionToken = async (origin, { signal } = {}) => withPrivateProcessSession(async () => {
  signal?.throwIfAborted();
  const boundToken = await loadNativeCodexBridgeToken(origin, { readPrivateJsonFile, readProtectedSession: readProtectedWindowsBridgeSession });
  if (boundToken) return boundToken;
  const credentials = await readFallbackCredentials();
  const credential = credentials[origin] || {};
  if (USE_MACOS_KEYCHAIN) return getMacosBridgeSessionToken(origin);
  if (process.platform === "win32") return readProtectedWindowsBridgeSession(origin, credential);
  return typeof credential.bridgeSessionToken === "string" ? credential.bridgeSessionToken : null;
}, signal);

const loadBridgeSessionToken = async (origin, options = {}) => {
  const credentials = await readFallbackCredentials();
  const credential = credentials[origin] || {};
  const fileToken = typeof credential.bridgeSessionToken === "string"
    && credential.bridgeSessionToken.length > 0
    ? credential.bridgeSessionToken
    : null;

  if (USE_MACOS_KEYCHAIN) {
    let keychainToken;
    try {
      keychainToken = await getMacosBridgeSessionToken(origin);
    } catch (error) {
      if (!fileToken) throw error;
      // An existing installation must keep working while Login Keychain is
      // temporarily locked or unavailable. The old owner-only file remains
      // the authoritative copy for this invocation and migration is retried
      // next time. This fallback is never used for a newly issued session.
      return fileToken;
    }
    if (keychainToken) {
      if (fileToken && !secretsMatch(fileToken, keychainToken)) {
        return reconcileBridgeSessionConflict({
          origin,
          protectedToken: keychainToken,
          legacyToken: fileToken,
          // Read the lazy deadline only when reconciliation actually needs a
          // network probe. Ordinary Keychain/file migration must not consume
          // the later runtime-registration request budget.
          signal: options.signal,
          promoteLegacyToken: async () => {
            await setMacosBridgeSessionToken(origin, fileToken);
            await removePlaintextBridgeSessionToken(
              CREDENTIAL_FILE,
              credentials,
              origin,
            );
          },
          removeLegacyToken: () => removePlaintextBridgeSessionToken(
            CREDENTIAL_FILE,
            credentials,
            origin,
          ),
          clearInvalidTokens: () => clearInvalidMacosBridgeSessions(
            origin,
            keychainToken,
            credentials,
          ),
        });
      }
      if (fileToken) {
        await removePlaintextBridgeSessionToken(
          CREDENTIAL_FILE,
          credentials,
          origin,
        ).catch(() => undefined);
      }
      return keychainToken;
    }
    if (fileToken) {
      try {
        await setMacosBridgeSessionToken(origin, fileToken);
        await removePlaintextBridgeSessionToken(CREDENTIAL_FILE, credentials, origin);
      } catch {
        // Preserve the only verified working copy. A partial Keychain write is
        // harmless: a later read either matches and removes plaintext, or the
        // mismatch guard stops migration without deleting either value.
      }
      return fileToken;
    }

    // Very old macOS installations used the `security` CLI service before
    // v1.4.1 moved sessions into the owner-only file. Keep that source until a
    // separately named helper-owned item was written and read back, then
    // delete only the old service. This avoids ACL ambiguity between binaries.
    if (WORKSPACE_CLIENT_PROFILE) return null;
    const legacyKeychainToken = await readMacosBridgeSessionToken(
      LEGACY_BRIDGE_SESSION_KEYCHAIN_SERVICE,
      origin,
    );
    if (legacyKeychainToken) {
      await setMacosBridgeSessionToken(origin, legacyKeychainToken);
      await deleteMacosBridgeSessionTokenForService(
        LEGACY_BRIDGE_SESSION_KEYCHAIN_SERVICE,
        origin,
      );
      return legacyKeychainToken;
    }
    return null;
  }

  if (process.platform === "win32") {
    const protectedToken = await readProtectedWindowsBridgeSession(origin, credential);
    if (protectedToken) {
      if (fileToken && !secretsMatch(fileToken, protectedToken)) {
        return reconcileBridgeSessionConflict({
          origin,
          protectedToken,
          legacyToken: fileToken,
          // See the macOS branch above: DPAPI decrypt/migration remains local,
          // while a true conflict shares the bounded network deadline.
          signal: options.signal,
          promoteLegacyToken: () => saveBridgeSessionToken(origin, fileToken),
          removeLegacyToken: () => removePlaintextBridgeSessionToken(
            CREDENTIAL_FILE,
            credentials,
            origin,
          ),
          clearInvalidTokens: () => writePrivateJsonFile(
            CREDENTIAL_FILE,
            withoutBridgeSessionFields(credentials, origin),
          ),
        });
      }
      if (fileToken) {
        await removePlaintextBridgeSessionToken(
          CREDENTIAL_FILE,
          credentials,
          origin,
        ).catch(() => undefined);
      }
      return protectedToken;
    }
    if (fileToken) {
      await saveBridgeSessionToken(origin, fileToken).catch(() => undefined);
      return fileToken;
    }
  } else if (fileToken) {
    // Linux не имеет единого desktop vault, доступного одинаково из Codex и
    // Claude Code. Сохраняем прежний честный owner-only file contract.
    return fileToken;
  }

  // До 1.4.1 Windows использовал home-based `.config`. Переносим только
  // проверенный обычный файл, затем сохраняем ciphertext в LOCALAPPDATA и
  // удаляем старый plaintext лишь после DPAPI read-back.
  if (
    !WORKSPACE_CLIENT_PROFILE && process.platform === "win32"
    && LEGACY_HOME_CREDENTIAL_FILE !== CREDENTIAL_FILE
    && await assertPrivateFileIfPresent(LEGACY_HOME_CREDENTIAL_FILE)
  ) {
    const legacyCredentials = await readPrivateJsonFile(LEGACY_HOME_CREDENTIAL_FILE);
    const legacyToken = legacyCredentials[origin]?.bridgeSessionToken || null;
    if (legacyToken) {
      try {
        await saveBridgeSessionToken(origin, legacyToken);
        await removePlaintextBridgeSessionToken(
          LEGACY_HOME_CREDENTIAL_FILE,
          legacyCredentials,
          origin,
        );
      } catch {
        // Keep the legacy working copy until both DPAPI verification and
        // atomic cleanup succeed; migration is retried on the next process.
      }
      return legacyToken;
    }
  }

  return null;
};

const loadLegacyOAuthToken = async (origin) => {
  if (WORKSPACE_CLIENT_PROFILE) return null;
  const keychainToken = await getKeychainValue(LEGACY_KEYCHAIN_SERVICE, origin);
  const credentials = await readFallbackCredentials();
  return keychainToken || credentials[origin]?.accessToken || null;
};

export const loadToken = async (origin, options = {}) => (
  await loadNativeCodexBridgeToken(origin, { readPrivateJsonFile, readProtectedSession: readProtectedWindowsBridgeSession })
  || await loadBridgeSessionToken(origin, options)
  || await loadLegacyOAuthToken(origin)
);

const RUNTIME_POLICY_COMPANY_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

const normalizeRuntimePolicyTarget = (target) => {
  if (!target || typeof target !== "object") return null;

  if (
    typeof target.companySlug === "string"
    && target.companySlug.length <= 255
    && RUNTIME_POLICY_COMPANY_SLUG_PATTERN.test(target.companySlug)
  ) {
    return {
      key: `slug:${target.companySlug}`,
      companySlug: target.companySlug,
    };
  }

  if (UUID_PATTERN.test(String(target.companyId || ""))) {
    const companyId = String(target.companyId).toLowerCase();
    return {
      key: `id:${companyId}`,
      companyId,
    };
  }

  return null;
};

const normalizeRuntimePolicySnapshotFromAdmission = (value) => {
  if (
    !value
    || typeof value !== "object"
    || value.schemaVersion !== 1
    || !value.policy
    || typeof value.policy !== "object"
    || !["disabled", "observe", "enforce"].includes(value.policy.mode)
  ) {
    throw new Error("Trelio вернул некорректный снимок политики модели.");
  }

  // Disabled policy не использует model rules. Для observe/enforce требуем
  // полный provider-контракт: частичный ответ не должен превратиться в allow.
  if (
    value.policy.mode !== "disabled"
    && (
      !value.policy.providers
      || typeof value.policy.providers !== "object"
      || typeof value.policy.providers.codex !== "object"
      || typeof value.policy.providers.claudeCode !== "object"
      || !["allow", "deny"].includes(value.policy.otherClientsAction)
    )
  ) {
    throw new Error("Trelio вернул неполную политику модели.");
  }

  return value;
};

const normalizeRuntimePolicyAdmissionPayload = (value, requestedTarget) => {
  if (
    !value
    || typeof value !== "object"
    || value.schemaVersion !== 1
    || !value.company
    || typeof value.company !== "object"
    || !UUID_PATTERN.test(String(value.company.id || ""))
    || !RUNTIME_POLICY_COMPANY_SLUG_PATTERN.test(String(value.company.slug || ""))
  ) {
    throw new Error("Trelio вернул некорректный контекст политики модели.");
  }

  const companyId = String(value.company.id).toLowerCase();
  const companySlug = String(value.company.slug);
  if (
    requestedTarget.companyId && requestedTarget.companyId !== companyId
    || requestedTarget.companySlug && requestedTarget.companySlug !== companySlug
  ) {
    throw new Error("Trelio вернул политику другой компании.");
  }

  return {
    schemaVersion: 1,
    company: { id: companyId, slug: companySlug },
    runtimePolicySnapshot: normalizeRuntimePolicySnapshotFromAdmission(
      value.runtimePolicySnapshot,
    ),
    evaluation: value.evaluation && typeof value.evaluation === "object"
      ? value.evaluation
      : null,
  };
};

const isRetryableRuntimePolicyAdmissionError = (error) => (
  error instanceof TrelioApiError
    ? error.statusCode === 429 || error.statusCode >= 500
    : ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN", "ENOTFOUND"]
      .includes(String(error?.code || error?.cause?.code || ""))
);

const fetchRuntimePolicyAdmission = async ({
  origin,
  token,
  target,
  runtimeSessionId,
  requestCommand = request,
  waitForRetry = wait,
}) => {
  let lastError = null;

  // Admission только читает current revision и поэтому безопасно повторяется
  // при transport/5xx. Попытки не повторяют skill runtime или другую mutation.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await requestCommand(
        origin,
        token,
        "/api/agent-workspaces/runtime-policy/admissions",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...(target.companySlug ? { companySlug: target.companySlug } : {}),
            ...(target.companyId ? { companyId: target.companyId } : {}),
            ...(runtimeSessionId ? { runtimeSessionId } : {}),
          }),
        },
      );
      return normalizeRuntimePolicyAdmissionPayload(await response.json(), target);
    } catch (error) {
      lastError = error;
      if (attempt >= 2 || !isRetryableRuntimePolicyAdmissionError(error)) {
        throw error;
      }
      await waitForRetry(150 * (2 ** attempt));
    }
  }

  throw lastError ?? new Error("Не удалось проверить политику модели Trelio.");
};

const normalizeRuntimeHookSessionPayload = (value) => {
  if (
    !value
    || typeof value !== "object"
    || value.schemaVersion !== 1
    || !UUID_PATTERN.test(String(value.runtimeSessionId || ""))
    || Number.isNaN(Date.parse(String(value.expiresAt || "")))
  ) {
    throw new Error("Trelio вернул некорректную runtime-сессию hook.");
  }
  return {
    schemaVersion: 1,
    runtimeSessionId: String(value.runtimeSessionId).toLowerCase(),
    expiresAt: String(value.expiresAt),
    observation: value.observation,
    ...(value.conversation?.provider === "claude"
      && value.conversation?.openProtocol === "claude-desktop-local-v1"
      && /^local_[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value.conversation.conversationId)
      ? { claudeDesktopSessionId: value.conversation.conversationId } : {}),
    runtimeRefreshSupported: value.runtimeRefreshSupported === true,
  };
};

/**
 * Hook использует тот же paired device-session, что и bridge. Private key
 * остаётся в локальном hook state; Trelio получает только публичный ключ и
 * наблюдение runtime, сделанное самим клиентским hook.
 */
export const registerAgentRuntimeHookSession = async ({
  origin = DEFAULT_ORIGIN,
  token,
  clientSessionId,
  observation,
  publicKeySpki,
  previousRuntimeSessionId,
  claudeDesktopSessionId,
  signal,
}) => {
  const normalizedOrigin = normalizeOrigin(origin);
  await ensureBridgeCompatibility(normalizedOrigin, token, { signal });
  const response = await request(
    normalizedOrigin,
    token,
    previousRuntimeSessionId
      ? `/api/agent-workspaces/runtime-policy/sessions/${requireUuid(previousRuntimeSessionId, "runtime session")}/refresh`
      : "/api/agent-workspaces/runtime-policy/sessions",
    {
      method: "POST",
      signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientSessionId, observation, publicKeySpki,
        ...(claudeDesktopSessionId && { claudeDesktopSessionId }) }),
    },
  );
  return normalizeRuntimeHookSessionPayload(await response.json());
};

export const endAgentRuntimeHookSession = async ({
  origin = DEFAULT_ORIGIN,
  runtimeSessionId,
  signal,
}) => {
  const normalizedOrigin = normalizeOrigin(origin);
  const token = await requireToken(normalizedOrigin);
  await ensureBridgeCompatibility(normalizedOrigin, token, { signal });
  await request(
    normalizedOrigin,
    token,
    `/api/agent-workspaces/runtime-policy/sessions/${requireUuid(runtimeSessionId, "runtime session")}/end`,
    { method: "POST", signal },
  );
};

const saveBridgeSessionToken = async (origin, accessToken) => {
  await ensurePrivateDirectory(CONFIG_DIRECTORY);

  if (USE_MACOS_KEYCHAIN) {
    await setMacosBridgeSessionToken(origin, accessToken);
    const credentials = await readFallbackCredentials();
    await removePlaintextBridgeSessionToken(CREDENTIAL_FILE, credentials, origin);
    return "macOS Keychain";
  }

  const credentials = await readFallbackCredentials();
  if (process.platform === "win32") {
    const ciphertext = await protectWindowsBridgeSessionToken(origin, accessToken);
    const nextCredential = {
      ...credentials[origin],
      bridgeSessionTokenProtected: {
        schemaVersion: 1,
        provider: "windows-dpapi-current-user",
        ciphertext,
      },
      savedAt: new Date().toISOString(),
    };
    delete nextCredential.bridgeSessionToken;
    credentials[origin] = nextCredential;
    await writePrivateJsonFile(CREDENTIAL_FILE, credentials);
    return "Windows DPAPI";
  }

  // Linux fallback остаётся закрытым owner-only directory/file ACL. Это не
  // называется encrypted storage: generic runtime не предполагает наличие
  // одного desktop keyring API во всех поддерживаемых Linux environments.
  credentials[origin] = {
    ...credentials[origin],
    bridgeSessionToken: accessToken,
    savedAt: new Date().toISOString(),
  };
  await writePrivateJsonFile(CREDENTIAL_FILE, credentials);
  return CREDENTIAL_FILE;
};

const readPendingPairings = async () => {
  await ensurePrivateDirectory(CONFIG_DIRECTORY);
  return readPrivateJsonFile(PAIRING_FILE);
};

const writePendingPairings = async (pairings) => {
  if (Object.keys(pairings).length === 0) {
    await fs.rm(PAIRING_FILE, { force: true });
    return;
  }

  await writePrivateJsonFile(PAIRING_FILE, pairings);
};

const getPendingPairing = async (origin) => {
  const pairing = (await readPendingPairings())[origin];

  if (
    !pairing
    || typeof pairing.pairingId !== "string"
    || typeof pairing.codeVerifier !== "string"
    || typeof pairing.deviceName !== "string"
    || typeof pairing.expiresAt !== "string"
  ) {
    return null;
  }

  return pairing;
};

const savePendingPairing = async (origin, pairing) => {
  const pairings = await readPendingPairings();
  pairings[origin] = pairing;
  await writePendingPairings(pairings);
};

const deletePendingPairing = async (origin) => {
  const pairings = await readPendingPairings();
  delete pairings[origin];
  await writePendingPairings(pairings);
};

export class BridgePairingRequiredError extends Error {
  constructor(pairing) {
    super([
      "TRELIO_BRIDGE_PAIRING_REQUIRED",
      `Устройство: ${pairing.deviceName}`,
      `Служебный Pairing ID: ${pairing.pairingId}`,
      `Заявка действует до ${pairing.expiresAt}.`,
      "Сразу вызовите MCP tool approve_agent_workspace_bridge_pairing с этим pairingId и deviceName, затем повторите исходную bridge-команду. Не показывайте пользователю код и не просите отдельную фразу подтверждения в чате: если MCP-клиент требует подтверждение tool-вызова, он сам покажет одну штатную кнопку.",
    ].join("\n"));
    // Preserve the recovery discriminator through hook/MCP error projection.
    // The private verifier remains on the error only for local bookkeeping;
    // consumers must project the two public approval arguments explicitly.
    this.code = "TRELIO_BRIDGE_PAIRING_REQUIRED";
    this.pairing = pairing;
  }
}

export const readDesktopComputerName = async ({
  platform = process.platform,
  hostname = os.hostname(),
  execFileCommand = execFileAsync,
  signal,
} = {}) => {
  const readableName = value => sliceUtf16CodePoints(
    String(value ?? "").replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ").trim(), 0, 120,
  ).trim();
  // macOS can advertise a DHCP hostname unrelated to the editable computer
  // name. On Linux, systemd's pretty hostname is optional. Windows exposes
  // its editable device name through the system hostname API.
  const command = platform === "darwin" ? ["/usr/sbin/scutil", ["--get", "ComputerName"]]
    : platform === "linux" ? ["/usr/bin/hostnamectl", ["--pretty"]] : null;
  if (command) {
    try {
      const { stdout } = await execFileCommand(command[0], command[1], { signal, timeout: 500, maxBuffer: 4096 });
      const name = readableName(stdout);
      if (name) return name;
    } catch {
      // A system without a configured pretty name can still report its name.
    }
  }
  return readableName(hostname) || "Компьютер";
};

export const readDesktopComputerGroupKey = async (
  origin,
  sharedDirectory = resolveWorkspaceBridgeConfigDirectory({
    environment: { ...process.env, TRELIO_WORKSPACE_CLIENT_PROFILE: undefined },
  }),
) => {
  await ensurePrivateDirectory(sharedDirectory);
  const file = path.join(sharedDirectory, "desktop-computer.json");
  const readSeed = async () => (await readPrivateJsonFile(file, { maximumBytes: 256, fatalUtf8: true })).seed;
  let seed = await readSeed();
  if (seed === undefined) {
    // Kimi and MultiTool keep separate credentials, but use this one private
    // file. Publish a complete file without replacing a concurrent winner.
    const candidate = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      await writePrivateJsonFile(candidate, { seed: crypto.randomBytes(32).toString("hex") });
      try {
        assertRuntimeHookBudget();
        await fs.link(candidate, file);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
      seed = await readSeed();
    } finally {
      await fs.rm(candidate, { force: true }).catch(() => undefined);
    }
  }
  if (typeof seed !== "string" || !/^[0-9a-f]{64}$/u.test(seed)) {
    throw new Error("Некорректный локальный идентификатор компьютера Trelio.");
  }
  // Origin separation avoids linking installations across separate services.
  // The shared seed and any OS hardware identifiers never go to the server.
  return crypto.createHmac("sha256", Buffer.from(seed, "hex"))
    .update(`trelio-desktop-computer-v1\0${normalizeOrigin(origin)}`)
    .digest("hex");
};

const syncDesktopComputer = async (origin, token, metadata, signal) => {
  if (!metadata || typeof token !== "string" || !token.startsWith("twb_") || signal?.aborted) return;
  try {
    // Backfill existing authenticated bridges during their normal handshake.
    // Give auxiliary metadata its own deadline so a slow OS name, private
    // directory or network cannot consume the caller's full transport budget.
    await withTrelioCallBudget(async (metadataSignal) => {
      const name = await readDesktopComputerName({ signal: metadataSignal });
      metadataSignal.throwIfAborted();
      if (name === metadata.name) return;
      const groupKey = await readDesktopComputerGroupKey(origin);
      await request(origin, token, "/api/agent-workspaces/bridge-session/computer", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ groupKey, name }),
        signal: metadataSignal,
        maximumErrorResponseBytes: 4096,
      });
    }, { signal, timeoutMs: 1_200 });
  } catch {
    // Desktop grouping is advisory. Network, local storage or rollout delays
    // leave the original exact connection usable and retry on future contact.
  }
};

const buildBridgeDeviceIdentity = async (signal) => ({
  deviceName: await readDesktopComputerName({ signal }),
  platform: `${process.platform}/${process.arch}`.slice(0, 64),
});

const beginBridgePairing = async (origin, { signal } = {}) => {
  const { verifier, challenge } = createPkce();
  const device = await buildBridgeDeviceIdentity(signal);
  const response = await request(origin, null, "/api/agent-workspaces/bridge-pairings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      codeChallenge: challenge,
      deviceName: device.deviceName,
      platform: device.platform,
    }),
    signal,
  });
  const payload = await response.json();
  const pairing = {
    pairingId: String(payload.pairingId || ""),
    deviceName: String(payload.deviceName || device.deviceName),
    platform: String(payload.platform || device.platform),
    codeVerifier: verifier,
    expiresAt: String(payload.expiresAt || ""),
    createdAt: new Date().toISOString(),
  };

  if (
    !UUID_PATTERN.test(pairing.pairingId)
    || !Number.isFinite(Date.parse(pairing.expiresAt))
  ) {
    throw new Error("Trelio вернул некорректную pairing-заявку.");
  }

  // Verifier остаётся только в приватном локальном файле. В stderr публикуем
  // лишь exact request id и имя устройства, нужные агенту для следующего MCP
  // tool-вызова; отдельного человекочитаемого кода в UX больше нет.
  await savePendingPairing(origin, pairing);
  throw new BridgePairingRequiredError(pairing);
};

const exchangePendingBridgePairing = async (
  origin,
  {
    onStatus = (message) => process.stdout.write(message),
    signal,
  } = {},
) => {
  const pairing = await getPendingPairing(origin);

  if (!pairing) {
    return null;
  }

  if (Date.parse(pairing.expiresAt) <= Date.now()) {
    await deletePendingPairing(origin);
    return null;
  }

  try {
    const response = await request(
      origin,
      null,
      `/api/agent-workspaces/bridge-pairings/${pairing.pairingId}/exchange`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ codeVerifier: pairing.codeVerifier }),
        signal,
      },
    );
    const payload = await response.json();
    const accessToken = String(payload.accessToken || "");

    if (!accessToken.startsWith("twb_")) {
      throw new Error("Trelio вернул некорректную bridge device-session.");
    }

    let storage;
    try {
      storage = await saveBridgeSessionToken(origin, accessToken);
    } catch (storageError) {
      let cleanupError = null;
      try {
        await request(origin, accessToken, "/api/agent-workspaces/bridge-session/self-revoke", {
          method: "POST",
        });
      } catch (error) {
        cleanupError = error;
      }

      // Pairing уже exchanged и повторно использовать verifier нельзя даже
      // после локальной ошибки. Удаляем pending row только после попытки
      // компенсационного revoke, чтобы следующий запуск не создавал ещё одну
      // server session из той же локальной заявки.
      await deletePendingPairing(origin);

      if (cleanupError) {
        throw new Error(
          "Не удалось безопасно сохранить bridge device-session и автоматически отозвать её на сервере. Сессия могла остаться активной; отзовите это устройство через list/revoke Agent Workspace bridge sessions перед повтором.",
          { cause: new AggregateError([storageError, cleanupError]) },
        );
      }

      throw new Error(
        "Не удалось безопасно сохранить bridge device-session. Серверная сессия автоматически отозвана; исправьте права приватного config path и повторите подключение.",
        { cause: storageError },
      );
    }

    await deletePendingPairing(origin);
    onStatus(
      `Устройство ${pairing.deviceName} подключено к Trelio. Device-session сохранена в ${storage}.\n`,
    );
    return accessToken;
  } catch (error) {
    if (
      error instanceof TrelioApiError
      && error.code === "BRIDGE_PAIRING_PENDING"
    ) {
      throw new BridgePairingRequiredError(pairing);
    }

    if (
      error instanceof TrelioApiError
      && [
        "BRIDGE_PAIRING_EXPIRED",
        "BRIDGE_PAIRING_NOT_FOUND",
        "BRIDGE_PAIRING_ALREADY_EXCHANGED",
      ].includes(error.code)
    ) {
      // Expired/consumed requests are not reusable. Starting a fresh pairing
      // is safer than keeping a local verifier that the server will reject.
      await deletePendingPairing(origin);
      return null;
    }

    throw error;
  }
};

export class BrowserOpenError extends Error {
  constructor(message, diagnostics = {}) {
    // Process exceptions can contain the authorization URL. Keep only this
    // closed structural vocabulary; never retain the original Error as cause.
    super(message);
    this.name = "BrowserOpenError";
    this.code = "BROWSER_OPEN_FAILED";
    this.diagnostics = normalizeBrowserOpenDiagnostics(diagnostics);
  }
}

const normalizeBrowserOpenDiagnostics = (value = {}) => Object.freeze({
  stage: ["input", "spawn", "stdin", "helper_exit", "shell_execute", "timeout"].includes(value.stage)
    ? value.stage : "unknown",
  ...(["EACCES", "EPERM", "ENOENT", "ENOEXEC", "EPIPE", "ETIMEDOUT", "UNKNOWN"].includes(value.causeCode)
    ? { causeCode: value.causeCode } : {}),
  ...(Number.isInteger(value.exitCode) && value.exitCode >= -2_147_483_648 && value.exitCode <= 2_147_483_647
    ? { exitCode: value.exitCode } : {}),
  ...(["SIGTERM", "SIGKILL", "SIGINT", "SIGABRT"].includes(value.signal) ? { signal: value.signal } : {}),
  ...(Number.isInteger(value.nativeCode) && value.nativeCode >= 0 && value.nativeCode <= 65_535
    ? { nativeCode: value.nativeCode } : {}),
});

export const browserOpenDiagnostics = error => error instanceof BrowserOpenError
  ? normalizeBrowserOpenDiagnostics(error.diagnostics) : Object.freeze({ stage: "unknown" });

const browserProcessFailure = (stage, error) => ({ stage,
  causeCode: ["EACCES", "EPERM", "ENOENT", "ENOEXEC", "EPIPE", "ETIMEDOUT"].includes(error?.code)
    ? error.code : "UNKNOWN" });

// Windows разбирает `cmd /c start` как команду: `&` из OAuth query становится
// разделителем, даже когда Node передал URL одним аргументом. Фиксированный
// helper обращается к зарегистрированному URI handler через ShellExecute.
// В EncodedCommand находится только код; URL приходит по анонимному UTF-8 stdin,
// не попадая в argv, environment, temporary files или текст исключения helper.
const WINDOWS_BROWSER_OPEN_SCRIPT = `
$ErrorActionPreference = 'Stop'
try {
  [Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false, $true)
  $url = [Console]::In.ReadToEnd()
  if ($url.Length -eq 0 -or $url.Length -gt 32768 -or $url.IndexOf([char]0) -ge 0) { exit 1 }
  $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
  $startInfo.FileName = $url
  $startInfo.UseShellExecute = $true
  [System.Diagnostics.Process]::Start($startInfo) | Out-Null
  exit 0
} catch {
  # PowerShell wraps Win32Exception in MethodInvocationException. Inspect only
  # a bounded inner chain, never Message/ToString/stack or the attempted URL.
  $nativeCode = 0
  $failure = $_.Exception
  for ($i = 0; $i -lt 8 -and $null -ne $failure; $i++) {
    if ($failure -is [System.ComponentModel.Win32Exception]) {
      $nativeCode = $failure.NativeErrorCode
      break
    }
    if ($failure -is [System.UnauthorizedAccessException]) { $nativeCode = 5; break }
    $failure = $failure.InnerException
  }
  [Console]::Out.Write('TRELIO_BROWSER_OPEN_ERROR:' + $nativeCode)
  exit 1
}
`;

export const openBrowser = async (
  url,
  {
    platform = process.platform,
    application = null,
    spawnProcess = spawn,
    openerTimeoutMs = 5_000,
    signal,
  } = {},
) => {
  if (signal?.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new Error("Открытие браузера отменено.");
  }
  const windows = platform === "win32";
  if (windows && (
    typeof url !== "string" || !url || url.length > 32_768 || /[\0\r\n]/u.test(url)
  )) {
    throw new BrowserOpenError("Ссылка для системного открытия браузера не прошла проверку.", { stage: "input" });
  }
  const [command, args] = platform === "darwin"
    // Use the system binary by its absolute path. Besides avoiding a modified
    // PATH, `-a` gives the Remote MCP setup flow a private fallback to a known
    // local browser without ever returning its nonce-bearing URL to the agent.
    ? ["/usr/bin/open", application ? ["-a", application, url] : [url]]
    : windows
      ? [resolveWindowsPowerShellExecutable(), [
        "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-EncodedCommand", Buffer.from(WINDOWS_BROWSER_OPEN_SCRIPT, "utf16le").toString("base64"),
      ]]
      : ["xdg-open", [url]];

  await new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnProcess(command, args, {
        stdio: windows ? ["pipe", "pipe", "ignore"] : "ignore",
        windowsHide: true,
        shell: false,
      });
    } catch (error) {
      reject(new BrowserOpenError(
        "Не удалось запустить системное открытие браузера.",
        browserProcessFailure("spawn", error),
      ));
      return;
    }

    let settled = false;
    let timeoutId = null;
    // A fixed numeric marker is the helper's entire diagnostic protocol.
    // Ignore malformed/oversized output instead of exposing native prose.
    let diagnosticOutput = "";
    let diagnosticOverflow = false;
    child.stdout?.on("data", chunk => {
      if (diagnosticOverflow) return;
      if (Buffer.byteLength(diagnosticOutput) + chunk.length > 128) {
        diagnosticOverflow = true;
        diagnosticOutput = "";
      } else diagnosticOutput += chunk.toString("utf8");
    });
    const settle = (callback, value) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      signal?.removeEventListener("abort", handleAbort);
      callback(value);
    };
    const stopWithError = (error) => {
      if (settled) return;
      // Сначала фиксируем отказ. Синхронный close во время kill() не должен
      // превратить timeout, отмену или ошибку передачи stdin в успех.
      settle(reject, error);
      try {
        child.kill();
      } catch {
        // The short-lived opener may already have exited.
      }
    };
    const handleAbort = () => {
      stopWithError(
        signal.reason instanceof Error
          ? signal.reason
          : new Error("Открытие браузера отменено."),
      );
    };

    // Запуск helper ещё не доказывает передачу URI системе. Ждём exit 0,
    // но не завершения самого браузера. Raw spawn/stdin errors не сохраняем
    // даже как cause: они могут содержать приватный URL или process arguments.
    child.once("error", error => stopWithError(
      new BrowserOpenError(
        "Не удалось запустить системное открытие браузера.",
        browserProcessFailure("spawn", error),
      ),
    ));
    child.once("close", (code, signal) => {
      if (code === 0) {
        settle(resolve);
        return;
      }
      const result = Number.isInteger(code)
        ? `код ${code}`
        : `сигнал ${normalizeBrowserOpenDiagnostics({ signal }).signal || "unknown"}`;
      const marker = !diagnosticOverflow && /^TRELIO_BROWSER_OPEN_ERROR:(\d{1,5})$/u.exec(diagnosticOutput);
      const diagnostics = { stage: marker ? "shell_execute" : "helper_exit", exitCode: code, signal,
        ...(marker ? { nativeCode: Number(marker[1]) } : {}) };
      settle(
        reject,
        new BrowserOpenError(
          `Системное открытие браузера завершилось с ошибкой (${result}).`,
          diagnostics,
        ),
      );
    });
    if (signal?.aborted) {
      handleAbort();
      return;
    }
    signal?.addEventListener("abort", handleAbort, { once: true });
    timeoutId = setTimeout(() => {
      // A wedged OS opener must not turn into another invisible multi-minute
      // wait. It is a short-lived child created by this function, so stopping
      // only that child is safe; the browser, if already launched, is separate.
      stopWithError(
        new BrowserOpenError(
          "Системное открытие браузера не завершилось вовремя.",
          { stage: "timeout", causeCode: "ETIMEDOUT" },
        ),
      );
    }, openerTimeoutMs);

    if (windows) {
      const failInput = error => stopWithError(new BrowserOpenError(
        "Не удалось передать ссылку системному открытию браузера.",
        browserProcessFailure("stdin", error),
      ));
      // Listener остаётся после settlement, чтобы поздний EPIPE закрытого
      // helper не стал uncaught exception и не раскрыл содержимое pipe.
      child.stdin.on("error", failInput);
      try {
        child.stdin.end(url, "utf8");
      } catch (error) {
        failInput(error);
      }
    }
  });
};

const AGENT_SKILL_DEVICE_CONSENT_TIMEOUT_MS = 5 * 60 * 1000;
const AGENT_SKILL_DEVICE_CONSENT_BODY_LIMIT = 8 * 1024;
const AGENT_SKILL_DEVICE_CONSENT_CAPABILITIES = new Set([
  ACCOUNT_CAPABILITY,
  "browser",
  "local-session",
  "network",
  "secret-checkout",
]);


const normalizeConsentText = (value, maximumLength) => {
  const normalized = typeof value === "string" ? value.trim() : "";
  return normalized && normalized.length <= maximumLength ? normalized : null;
};

export const normalizeAgentSkillDeviceConsentChallenge = (value) => {
  const company = value?.company;
  const skill = value?.skill;
  const publication = value?.publication;
  const artifact = value?.artifact;
  const changes = value?.changes;
  const publisher = publication?.publisher ?? null;
  const capabilities = Array.isArray(artifact?.capabilities)
    ? [...new Set(artifact.capabilities)]
    : [];
  const addedCapabilities = Array.isArray(changes?.capabilitiesAdded)
    ? [...new Set(changes.capabilitiesAdded)]
    : [];
  const removedCapabilities = Array.isArray(changes?.capabilitiesRemoved)
    ? [...new Set(changes.capabilitiesRemoved)]
    : [];
  const capabilitiesAreSafe = [
    ...capabilities,
    ...addedCapabilities,
    ...removedCapabilities,
  ].every((capability) => (
    typeof capability === "string"
    && AGENT_SKILL_DEVICE_CONSENT_CAPABILITIES.has(capability)
  ));
  const publisherIsSafe = publisher === null || (
    normalizeConsentText(publisher?.displayName, 255)
    && normalizeConsentText(publisher?.username, 64)
  );

  if (
    value?.schemaVersion !== 1
    || value?.trustLevel !== "company_unverified"
    || !UUID_PATTERN.test(String(company?.id || ""))
    || !normalizeConsentText(company?.name, 255)
    || !SKILL_ID_PATTERN.test(String(skill?.id || ""))
    || !normalizeConsentText(skill?.title, 255)
    || !STABLE_VERSION_PATTERN.test(String(skill?.version || ""))
    || !UUID_PATTERN.test(String(skill?.releaseId || ""))
    || !UUID_PATTERN.test(String(publication?.id || ""))
    || !Number.isSafeInteger(publication?.sequence)
    || publication.sequence <= 0
    || !normalizeConsentText(publication?.summary, 2_000)
    || !normalizeConsentText(publication?.changeReason, 2_000)
    || !Number.isFinite(Date.parse(String(publication?.publishedAt || "")))
    || !publisherIsSafe
    || !UUID_PATTERN.test(String(artifact?.id || ""))
    || !STABLE_VERSION_PATTERN.test(String(artifact?.runtimeVersion || ""))
    || !SHA256_PATTERN.test(String(artifact?.packageSha256 || ""))
    || !SHA256_PATTERN.test(String(artifact?.instructionsSha256 || ""))
    || !Number.isSafeInteger(artifact?.packageSizeBytes)
    || artifact.packageSizeBytes <= 0
    || artifact.packageSizeBytes > AGENT_SKILL_MAX_PACKAGE_BYTES
    || !capabilitiesAreSafe
    || !["initial_install", "update", "republish"].includes(changes?.kind)
    || (
      changes?.previousVersion !== null
      && !STABLE_VERSION_PATTERN.test(String(changes?.previousVersion || ""))
    )
    || typeof changes?.packageChanged !== "boolean"
    || typeof changes?.instructionsChanged !== "boolean"
  ) {
    throw new Error("Trelio вернул некорректный запрос согласия на runtime компании.");
  }

  return {
    schemaVersion: 1,
    trustLevel: "company_unverified",
    company: { id: company.id, name: company.name.trim() },
    skill: {
      id: skill.id,
      title: skill.title.trim(),
      version: skill.version,
      releaseId: skill.releaseId,
    },
    publication: {
      id: publication.id,
      sequence: publication.sequence,
      summary: publication.summary.trim(),
      changeReason: publication.changeReason.trim(),
      publishedAt: new Date(publication.publishedAt).toISOString(),
      publisher: publisher === null
        ? null
        : {
            displayName: publisher.displayName.trim(),
            username: publisher.username.trim(),
          },
    },
    artifact: {
      id: artifact.id,
      runtimeVersion: artifact.runtimeVersion,
      packageSha256: artifact.packageSha256,
      packageSizeBytes: artifact.packageSizeBytes,
      instructionsSha256: artifact.instructionsSha256,
      capabilities: capabilities.sort(),
    },
    changes: {
      kind: changes.kind,
      previousVersion: changes.previousVersion,
      packageChanged: changes.packageChanged,
      instructionsChanged: changes.instructionsChanged,
      capabilitiesAdded: addedCapabilities.sort(),
      capabilitiesRemoved: removedCapabilities.sort(),
    },
  };
};

const renderAgentSkillConsentCapability = (capability) => ({
  [ACCOUNT_CAPABILITY]: "Личный каталог аккаунтов с привязками к компаниям",
  browser: "Управление браузером",
  "local-session": "Локальная сессия",
  network: "Сетевые запросы",
  "secret-checkout": "Получение разрешённого Agent Secret",
}[capability] || capability);

/** Public presentation API for host and signed private skills. This lives in
 * the already delivered bridge module: providers import the host-selected URL,
 * not another bundled copy of the design system. Rendering grants no transport,
 * credential, approval or session authority. The caller still owns those guards.
 */
export const LOCAL_FORM_API = "trelio.local-form/v1";
export const LOCAL_FORM_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const localFormEscape = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const localFormInvalid = () => { throw Object.assign(new Error('Invalid local form definition'), { code: 'LOCAL_FORM_INVALID' }); };
const localFormText = (value, limit = 16384) => {
  if (typeof value !== 'string' || value.length > limit) localFormInvalid();
  return localFormEscape(value);
};
const localFormKeys = (value, allowed) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) localFormInvalid();
};

// Offline projection of Trelio's Field/Button/Surface composition. It needs no
// network, fonts, images, scripts or app session. Keep one style owner for every
// local flow; caller-provided styles, scripts and raw HTML are not accepted.
const LOCAL_FORM_STYLE = `
:root {
  color-scheme:light;
  font:16px/1.5 Arial,sans-serif;
  --page:oklch(96.18% .0086 247.9);
  --panel:oklch(100% 0 0);
  --well:oklch(97.85% .0045 258.3);
  --text:oklch(24.49% .0388 264.4);
  --muted:oklch(54.44% .035 265.1);
  --line:oklch(88% .02 250 / .82);
  --focus:oklch(62% .19 254);
  --secondary:oklch(97% .01 250);
  --secondary-text:oklch(44.31% .1573 258.9);
  --secondary-line:oklch(86% .035 250);
}

* {
  box-sizing:border-box;
}

body {
  margin:0;
  background:var(--page);
  color:var(--text);
}

main {
  max-width:984px;
  padding:40px 32px 64px;
  overflow-wrap:anywhere;
}

h1 {
  margin:0 0 24px;
  font-size:clamp(1.75rem,4vw,2.5rem);
  line-height:1.1;
  font-weight:700;
  overflow-wrap:anywhere;
}

h2 {
  margin:0 0 12px;
  font-size:1.125rem;
  line-height:1.35;
}

p {
  margin:0 0 16px;
}

a {
  color:var(--secondary-text);
  overflow-wrap:anywhere;
}

a:hover {
  text-decoration-thickness:2px;
}

.local-panel {
  background:var(--panel);
  border:1px solid var(--line);
  border-radius:22px;
  overflow:hidden;
}

.local-section {
  padding:24px;
}

.local-section+.local-section {
  border-top:1px solid var(--line);
}

.local-section>:last-child {
  margin-bottom:0;
}

.local-fields {
  display:grid;
  gap:20px;
}

.ui-field {
  display:grid;
  min-width:0;
  gap:6px;
}

.ui-field__label {
  font-size:.875rem;
  font-weight:700;
  line-height:1.35;
}

.ui-field__control {
  width:100%;
  min-width:0;
  min-height:44px;
  padding:10px 12px;
  border:1px solid var(--secondary-line);
  border-radius:12px;
  background:var(--well);
  color:var(--text);
  font:inherit;
  line-height:1.35;
}

.ui-field__help,.ui-field__feedback {
  margin:0;
  font-size:.875rem;
  line-height:1.4;
  color:var(--muted);
}

.ui-field__feedback {
  color:oklch(50.54% .1905 27.5);
}

[aria-invalid=true] {
  border-color:oklch(84% .07 27);
  background:oklch(96.5% .02 27);
}

textarea {
  min-height:112px;
  resize:vertical;
}

select {
  appearance:auto;
}

.local-choice {
  display:flex;
  align-items:center;
  gap:12px;
  min-height:44px;
}

.local-choice input {
  width:20px;
  min-height:20px;
  height:20px;
  appearance:auto;
  accent-color:var(--secondary-text);
}

.local-actions {
  display:flex;
  flex-wrap:wrap;
  gap:12px;
}

.ui-button {
  display:inline-flex;
  align-items:center;
  justify-content:center;
  min-height:48px;
  max-width:100%;
  padding:12px 20px;
  border:1px solid transparent;
  border-radius:999px;
  font:inherit;
  font-weight:700;
  line-height:1.35;
  text-align:center;
  overflow-wrap:anywhere;
  cursor:pointer;
}

.ui-button--primary {
  background:linear-gradient(oklch(56% .19 256),oklch(51.11% .1857 259.5));
  color:oklch(100% 0 0);
}

.ui-button--secondary {
  background:var(--secondary);
  color:var(--secondary-text);
  border-color:var(--secondary-line);
}

.ui-button:hover {
  filter:brightness(.96);
}

:where(input,textarea,button,a,[tabindex]):focus-visible {
  outline:3px solid var(--focus);
  outline-offset:3px;
}

.ui-field__control:focus-visible {
  background:var(--panel);
}

:disabled {
  cursor:not-allowed;
  opacity:.6;
}

.local-status {
  padding:16px;
  border:1px solid var(--line);
  border-radius:12px;
  background:var(--well);
  margin-bottom:20px;
  overflow-wrap:anywhere;
}

.local-status[data-tone=error] {
  color:oklch(50.54% .1905 27.5);
  background:oklch(96.5% .02 27);
  border-color:oklch(84% .07 27);
}

.local-status[data-tone=warning] {
  color:oklch(42% .1 80);
  background:oklch(96% .025 80);
  border-color:oklch(84% .06 80);
}

.local-status[data-tone=success] {
  color:oklch(48% .12 155);
  background:oklch(96% .025 155);
  border-color:oklch(84% .06 155);
}

.local-status p {
  margin:0;
}

.local-rows {
  display:grid;
  grid-template-columns:minmax(120px,auto) minmax(0,1fr);
  gap:8px 20px;
  margin:0;
}

.local-rows dt {
  color:var(--muted);
}

.local-rows dd {
  margin:0;
  overflow-wrap:anywhere;
}

pre {
  margin:0;
  padding:16px;
  border:1px solid var(--line);
  border-radius:12px;
  background:var(--well);
  white-space:pre-wrap;
  overflow-wrap:anywhere;
}

code {
  font-family:ui-monospace,monospace;
  font-size:.875rem;
}

ul {
  margin:0;
  padding-left:24px;
}

li+li {
  margin-top:6px;
}

.local-qr {
  margin:0;
  max-width:320px;
}

.local-qr svg {
  display:block;
  width:100%;
  height:auto;
  background:white;
}

.local-qr figcaption {
  margin-top:12px;
  color:var(--muted);
  font-size:.875rem;
}

.local-description {
  overflow-wrap:anywhere;
}

@media(max-width:575.98px) {
  main {
    padding:24px 16px 40px;
  }

  .local-section {
    padding:20px 16px;
  }

  .local-actions {
    flex-direction:column;
  }

  .ui-button {
    width:100%;
  }

  .local-rows {
    grid-template-columns:minmax(0,1fr);
    gap:4px;
  }

  .local-rows dd+dt {
    margin-top:12px;
  }

}

@media(forced-colors:active) {
  .ui-button {
    border-color:ButtonText;
  }

  .local-qr {
    forced-color-adjust:none;
  }

}
`;

/** QR is a bounded boolean module matrix generated privately by the provider.
 * Never accept SVG/HTML, a remote image URL or an auth URI as markup. The fixed
 * SVG builder preserves a four-module quiet zone and makes no resource request.
 */
const renderLocalFormQr = qr => {
  localFormKeys(qr, ['matrix', 'label', 'help']);
  const n = qr.matrix?.length;
  if (!Array.isArray(qr.matrix) || n < 21 || n > 177 || (n - 21) % 4 || !qr.matrix.every(row => Array.isArray(row) && row.length === n && row.every(cell => typeof cell === 'boolean'))) localFormInvalid();
  let modules = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.matrix[y][x]) modules += `M${x + 4} ${y + 4}h1v1h-1z`;
  return `<figure class="local-qr"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 8} ${n + 8}" role="img" aria-labelledby="local-qr-label" shape-rendering="crispEdges"><title id="local-qr-label">${localFormText(qr.label, 512)}</title><path fill="white" d="M0 0h${n + 8}v${n + 8}H0z"/><path fill="black" d="${modules}"/></svg>${qr.help ? `<figcaption>${localFormText(qr.help)}</figcaption>` : ''}</figure>`;
};

/** Declarative HTML only. Text is escaped, secret fields have no prefill, and
 * there is deliberately no generic JS/custom CSS/template slot. Native POST
 * keeps the existing nonce, button value and browser validation behavior. This
 * function neither reads input values nor stores drafts or verifies success.
 */
function renderLocalFormPageDefinition(spec) {
  localFormKeys(spec, ['title', 'heading', 'description', 'notice', 'sections', 'form']);
  if (Buffer.byteLength(JSON.stringify(spec)) > 524288) localFormInvalid();
  const title = localFormText(spec.title, 512), heading = localFormText(spec.heading ?? spec.title, 512);
  if (!Array.isArray(spec.sections) || spec.sections.length > 24) localFormInvalid();
  const ids = new Set(); let qrCount = 0;
  const status = notice => {
    localFormKeys(notice, ['tone', 'text']);
    if (!['info', 'pending', 'success', 'warning', 'error'].includes(notice.tone)) localFormInvalid();
    return `<div class="local-status" data-tone="${notice.tone}" role="${notice.tone === 'error' ? 'alert' : 'status'}"${notice.tone === 'pending' ? ' aria-busy="true"' : ''}><p>${localFormText(notice.text)}</p></div>`;
  };
  const field = value => {
    localFormKeys(value, ['name', 'label', 'type', 'help', 'error', 'required', 'minLength', 'maxLength', 'autocomplete', 'autofocus', 'disabled', 'options', 'accept']);
    if (value.name === 'nonce' || !/^[a-z][a-z0-9_-]{0,63}$/i.test(value.name) || ids.has(value.name) || !['text', 'password', 'email', 'tel', 'url', 'number', 'textarea', 'select', 'checkbox', 'file'].includes(value.type)) localFormInvalid();
    ids.add(value.name);
    const id = `local-field-${value.name}`, described = [value.help && `${id}-help`, value.error && `${id}-error`].filter(Boolean).join(' ');
    let attributes = ` id="${id}" name="${value.name}" class="ui-field__control" autocomplete="${localFormText(value.autocomplete ?? 'off', 64)}"`;
    for (const key of ['required', 'autofocus', 'disabled']) { if (value[key] !== undefined && typeof value[key] !== 'boolean') localFormInvalid(); if (value[key]) attributes += ` ${key}`; }
    for (const [key, attribute] of [['minLength', 'minlength'], ['maxLength', 'maxlength']]) if (value[key] !== undefined) { if (!Number.isInteger(value[key]) || value[key] < 0 || value[key] > 65536) localFormInvalid(); attributes += ` ${attribute}="${value[key]}"`; }
    if (described) attributes += ` aria-describedby="${described}"`;
    if (value.error) attributes += ' aria-invalid="true"';
    let control;
    if (value.type === 'select') {
      if (!Array.isArray(value.options) || !value.options.length || value.options.length > 128) localFormInvalid();
      control = `<select${attributes}>${value.options.map(option => { localFormKeys(option, ['label', 'value']); return `<option value="${localFormText(option.value, 256)}">${localFormText(option.label, 512)}</option>`; }).join('')}</select>`;
    } else {
      if (value.options !== undefined) localFormInvalid();
      if (value.type === 'file' && spec.form?.encoding !== 'multipart') localFormInvalid();
      if (value.accept !== undefined) { if (value.type !== 'file' || typeof value.accept !== 'string' || !/^[a-zA-Z0-9.*, /+-]{1,256}$/.test(value.accept)) localFormInvalid(); attributes += ` accept="${localFormEscape(value.accept)}"`; }
      control = value.type === 'textarea' ? `<textarea${attributes}></textarea>` : `<input type="${value.type}"${attributes}>`;
    }
    const label = `<label class="ui-field__label" for="${id}">${localFormText(value.label, 512)}</label>`;
    return `<div class="ui-field">${value.type === 'checkbox' ? `<div class="local-choice">${control}${label}</div>` : label + control}${value.help ? `<p class="ui-field__help" id="${id}-help">${localFormText(value.help)}</p>` : ''}${value.error ? `<p class="ui-field__feedback" id="${id}-error" role="alert">${localFormText(value.error)}</p>` : ''}</div>`;
  };
  const sections = spec.sections.map(section => {
    localFormKeys(section, ['heading', 'paragraphs', 'items', 'rows', 'code', 'fields', 'links', 'qr', 'notice']);
    const list = (value, render) => { if (value === undefined) return ''; if (!Array.isArray(value) || value.length > 64) localFormInvalid(); return value.map(render).join(''); };
    if (section.qr && ++qrCount > 1) localFormInvalid();
    return `<section class="local-section">${section.heading ? `<h2>${localFormText(section.heading, 512)}</h2>` : ''}${section.notice ? status(section.notice) : ''}${list(section.paragraphs, text => `<p>${localFormText(text)}</p>`)}${section.rows ? `<dl class="local-rows">${list(section.rows, row => { localFormKeys(row, ['label', 'value', 'code']); return `<dt>${localFormText(row.label, 512)}</dt><dd>${row.code ? '<code>' : ''}${localFormText(row.value)}${row.code ? '</code>' : ''}</dd>`; })}</dl>` : ''}${section.items ? `<ul>${list(section.items, text => `<li>${localFormText(text)}</li>`)}</ul>` : ''}${section.code !== undefined ? `<pre><code>${localFormText(section.code, 131072)}</code></pre>` : ''}${section.fields ? `<div class="local-fields">${list(section.fields, field)}</div>` : ''}${list(section.links, link => { localFormKeys(link, ['label', 'url']); const url = new URL(link.url); if (url.protocol !== 'https:' || url.username || url.password) localFormInvalid(); return `<p><a href="${localFormEscape(url.href)}" target="_blank" rel="noopener noreferrer">${localFormText(link.label, 512)}</a></p>`; })}${section.qr ? renderLocalFormQr(section.qr) : ''}</section>`;
  }).join('');
  let body = sections;
  if (spec.form) {
    const form = spec.form;
    localFormKeys(form, ['action', 'nonce', 'actions', 'encoding']);
    if ((form.encoding !== undefined && !['urlencoded', 'multipart'].includes(form.encoding)) || !/^\/[a-z][a-z0-9/-]{0,80}$/.test(form.action) || !Array.isArray(form.actions) || !form.actions.length || form.actions.length > 8) localFormInvalid();
    const buttons = form.actions.map(action => {
      localFormKeys(action, ['label', 'name', 'value', 'variant', 'formNoValidate', 'disabled']);
      if (!['primary', 'secondary'].includes(action.variant ?? 'primary')) localFormInvalid();
      if (action.name !== undefined && (ids.has(action.name) || action.name === 'nonce' || !/^[a-z][a-z0-9_-]{0,63}$/i.test(action.name))) localFormInvalid();
      for (const key of ['formNoValidate', 'disabled']) if (action[key] !== undefined && typeof action[key] !== 'boolean') localFormInvalid();
      return `<button class="ui-button ui-button--${action.variant ?? 'primary'}" type="submit"${action.name ? ` name="${action.name}" value="${localFormText(action.value, 256)}"` : ''}${action.formNoValidate ? ' formnovalidate' : ''}${action.disabled ? ' disabled' : ''}>${localFormText(action.label, 512)}</button>`;
    }).join('');
    body = `<form method="post" action="${form.action}"${form.encoding === 'multipart' ? ' enctype="multipart/form-data"' : ''} autocomplete="off"><input type="hidden" name="nonce" value="${localFormText(form.nonce, 256)}">${sections}<div class="local-section"><div class="local-actions">${buttons}</div></div></form>`;
  } else if (ids.size) localFormInvalid();
  return `<!doctype html><html lang="ru" data-trelio-local-form="v1"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${title}</title><style>${LOCAL_FORM_STYLE}</style></head><body><main><h1>${heading}</h1>${spec.description ? `<p class="local-description">${localFormText(spec.description)}</p>` : ''}${spec.notice ? status(spec.notice) : ''}<div class="local-panel">${body}</div></main></body></html>`;
}

export function renderLocalFormPage(spec) {
  try { return renderLocalFormPageDefinition(spec); }
  catch { localFormInvalid(); }
}

export const renderLocalFormMessage = (title, text, tone = 'info') => renderLocalFormPage({ title, sections: [{ notice: { tone, text } }] });

export const renderAgentSkillDeviceConsentPage = ({ challenge, nonce }) => {
  const publisher = challenge.publication.publisher;
  const capabilityItems = challenge.artifact.capabilities.length
    ? challenge.artifact.capabilities.map(renderAgentSkillConsentCapability)
    : ["Дополнительные capabilities не заявлены"];
  const changeItems = [
    `Пакет: ${challenge.changes.packageChanged ? "изменён" : "без изменений"}`,
    `Инструкция: ${challenge.changes.instructionsChanged ? "изменена" : "без изменений"}`,
    challenge.changes.capabilitiesAdded.length ? `Добавлены права: ${challenge.changes.capabilitiesAdded.map(renderAgentSkillConsentCapability).join(", ")}` : null,
    challenge.changes.capabilitiesRemoved.length ? `Убраны права: ${challenge.changes.capabilitiesRemoved.map(renderAgentSkillConsentCapability).join(", ")}` : null,
  ].filter(Boolean);
  const previousVersion = challenge.changes.previousVersion ? ` после v${challenge.changes.previousVersion}` : "";
  return renderLocalFormPage({
    title: "Установка навыка компании", heading: "Навык не проверен Trelio",
    notice: { tone: "warning", text: "Код загрузил администратор компании. Он будет запущен с правами вашей учётной записи ОС." },
    sections: [
      { paragraphs: ["Подпись Trelio подтверждает, что пакет не изменился при доставке, но не означает, что Trelio проверил код."] },
      { heading: `${challenge.skill.title} · v${challenge.skill.version}${previousVersion}`, rows: [
        { label: "Компания", value: challenge.company.name },
        { label: "Опубликовал", value: publisher ? `${publisher.displayName} (@${publisher.username})` : "Администратор компании" },
        { label: "Что изменилось", value: challenge.publication.summary },
        { label: "Причина", value: challenge.publication.changeReason },
      ] },
      { heading: "Изменения этой публикации", items: changeItems },
      { heading: "Заявленные возможности", items: capabilityItems },
      { rows: [
        { label: "Runtime", value: challenge.artifact.runtimeVersion },
        { label: "Размер", value: `${(challenge.artifact.packageSizeBytes / (1024 * 1024)).toFixed(2)} МБ` },
        { label: "SHA-256 package", value: challenge.artifact.packageSha256, code: true },
        { label: "SHA-256 инструкции", value: challenge.artifact.instructionsSha256, code: true },
      ] },
    ],
    form: { action: "/decision", nonce, actions: [
      { label: "Отмена", name: "decision", value: "decline", variant: "secondary" },
      { label: "Установить и запустить", name: "decision", value: "accept" },
    ] },
  });
};

const readAgentSkillConsentBody = async (incoming) => {
  const chunks = [];
  let sizeBytes = 0;

  for await (const chunk of incoming) {
    sizeBytes += chunk.length;
    if (sizeBytes > AGENT_SKILL_DEVICE_CONSENT_BODY_LIMIT) {
      throw new Error("Подтверждение не выполнено: локальная форма отправила слишком большой запрос.");
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString("utf8");
};

const readAgentSkillConsentHeader = (incoming, name) => {
  const value = incoming.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] || "" : String(value || "");
};

const isAgentSkillConsentLoopbackAddress = (address) => (
  address === "127.0.0.1"
  || address === "::1"
  || address === "::ffff:127.0.0.1"
);

const writeAgentSkillConsentHtml = (outgoing, statusCode, html, onFinished) => {
  outgoing.writeHead(statusCode, {
    "cache-control": "no-store",
    "content-security-policy": LOCAL_FORM_CSP,
    "content-type": "text/html; charset=utf-8",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
  });
  outgoing.end(html, onFinished);
};

export class AgentSkillDeviceConsentDeclinedError extends Error {
  constructor() {
    super("AGENT_SKILL_DEVICE_CONSENT_DECLINED: пользователь отменил установку навыка компании.");
    this.code = "AGENT_SKILL_DEVICE_CONSENT_DECLINED";
  }
}

export const collectAgentSkillDeviceConsentThroughLoopback = async ({
  origin,
  token,
  challenge: rawChallenge,
  companyId,
  projectId = null,
  skillId,
  releaseId,
}, {
  openBrowserFn = openBrowser,
  requestFn = request,
  timeoutMs = AGENT_SKILL_DEVICE_CONSENT_TIMEOUT_MS,
  onListening = () => {},
} = {}) => {
  const challenge = normalizeAgentSkillDeviceConsentChallenge(rawChallenge);

  if (
    challenge.company.id !== companyId
    || challenge.skill.id !== skillId
    || challenge.skill.releaseId !== releaseId
  ) {
    throw new Error("Запрос согласия не совпадает с exact командой get_agent_skill.");
  }

  const nonce = crypto.randomBytes(32).toString("base64url");
  let expectedOrigin = "";
  let expectedHost = "";
  let expectedPort = 0;
  let settled = false;
  let complete;
  let fail;
  const completion = new Promise((resolve, reject) => {
    complete = resolve;
    fail = reject;
  });
  completion.catch(() => {});

  const server = http.createServer(async (incoming, outgoing) => {
    try {
      const requestUrl = new URL(incoming.url || "/", expectedOrigin || "http://127.0.0.1");
      const exactSocket = (
        isAgentSkillConsentLoopbackAddress(incoming.socket.remoteAddress)
        && incoming.socket.localAddress === "127.0.0.1"
        && incoming.socket.localPort === expectedPort
        && readAgentSkillConsentHeader(incoming, "host") === expectedHost
      );

      if (
        incoming.method === "GET"
        && requestUrl.pathname === "/"
        && requestUrl.origin === expectedOrigin
        && requestUrl.searchParams.get("nonce") === nonce
        && exactSocket
      ) {
        writeAgentSkillConsentHtml(
          outgoing,
          200,
          renderAgentSkillDeviceConsentPage({ challenge, nonce }),
        );
        return;
      }

      if (incoming.method !== "POST" || requestUrl.pathname !== "/decision") {
        outgoing.writeHead(404, { "cache-control": "no-store" }).end("Not found");
        return;
      }

      const originHeader = readAgentSkillConsentHeader(incoming, "origin");
      const authorizedOrigin = originHeader === expectedOrigin || (
        (originHeader === "" || originHeader === "null")
        && readAgentSkillConsentHeader(incoming, "sec-fetch-site") === "same-origin"
        && readAgentSkillConsentHeader(incoming, "sec-fetch-mode") === "navigate"
        && readAgentSkillConsentHeader(incoming, "sec-fetch-dest") === "document"
        && readAgentSkillConsentHeader(incoming, "sec-fetch-user") === "?1"
      );
      const contentType = readAgentSkillConsentHeader(incoming, "content-type").toLowerCase();

      if (
        settled
        || requestUrl.origin !== expectedOrigin
        || requestUrl.search !== ""
        || !exactSocket
        || !authorizedOrigin
        || !contentType.startsWith("application/x-www-form-urlencoded")
      ) {
        incoming.resume();
        writeAgentSkillConsentHtml(
          outgoing,
          403,
          renderLocalFormMessage("Запрос отклонён", "Защитная проверка локальной формы не пройдена. Закройте вкладку и повторите запуск навыка.", "error"),
        );
        return;
      }

      const form = new URLSearchParams(await readAgentSkillConsentBody(incoming));
      const decision = form.get("decision");
      if (form.get("nonce") !== nonce || !["accept", "decline"].includes(decision)) {
        writeAgentSkillConsentHtml(
          outgoing,
          403,
          renderLocalFormMessage("Запрос отклонён", "Одноразовое подтверждение недействительно. Закройте вкладку и повторите запуск навыка.", "error"),
        );
        return;
      }

      // Both POST requests may pass the cheap pre-body checks while their
      // bodies are still arriving. Claim the one-shot decision only after the
      // bounded form has been read and validated, then recheck synchronously
      // before any response callback or remote grant can create a side effect.
      // JavaScript runs this short section without an await, so exactly one
      // valid decision can change `settled` from false to true.
      if (settled) {
        writeAgentSkillConsentHtml(
          outgoing,
          403,
          renderLocalFormMessage("Запрос отклонён", "Решение по этой одноразовой форме уже принято. Закройте вкладку и повторите запуск навыка.", "error"),
        );
        return;
      }

      settled = true;
      if (decision === "decline") {
        const declinedError = new AgentSkillDeviceConsentDeclinedError();
        writeAgentSkillConsentHtml(
          outgoing,
          200,
          renderLocalFormMessage("Установка отменена", "Навык не установлен. Эту вкладку можно закрыть.", "info"),
          () => fail(declinedError),
        );
        return;
      }

      try {
        await requestFn(origin, token, "/api/agent-skills/runtime/device-consents", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            companyId,
            ...(projectId ? { projectId } : {}),
            skillId,
            expectedReleaseId: releaseId,
            publicationId: challenge.publication.id,
            runtimeArtifactId: challenge.artifact.id,
            packageSha256: challenge.artifact.packageSha256,
            instructionsSha256: challenge.artifact.instructionsSha256,
          }),
        });
      } catch (error) {
        writeAgentSkillConsentHtml(
          outgoing,
          409,
          renderLocalFormMessage("Навык не установлен", "Версия могла измениться или Trelio сейчас недоступен. Закройте вкладку, перечитайте текущую публикацию и повторите запуск.", "error"),
          () => fail(error),
        );
        return;
      }

      writeAgentSkillConsentHtml(
        outgoing,
        200,
        renderLocalFormMessage("Навык установлен", "Эта версия разрешена на устройстве и будет запущена. Вкладку можно закрыть.", "success"),
        () => complete(true),
      );
    } catch (error) {
      if (!outgoing.headersSent && !outgoing.destroyed) {
        outgoing.writeHead(500, { "cache-control": "no-store" }).end(
          "Подтверждение не выполнено. Закройте вкладку и повторите запуск навыка.",
        );
      } else {
        outgoing.destroy();
      }
      fail(error);
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const closeServer = () => new Promise((resolve) => {
    if (!server.listening) {
      server.closeAllConnections();
      resolve();
      return;
    }
    server.close(resolve);
    server.closeAllConnections();
  });

  try {
    const address = server.address();
    if (!address || typeof address !== "object") {
      throw new Error("Локальная форма согласия не получила loopback port.");
    }
    expectedOrigin = `http://127.0.0.1:${address.port}`;
    expectedHost = `127.0.0.1:${address.port}`;
    expectedPort = address.port;
    onListening({ port: address.port });

    process.stdout.write(
      "Открываю защищённое локальное окно: проверьте издателя, причины и изменения навыка компании.\n",
    );
    await openBrowserFn(
      `${expectedOrigin}/?${new URLSearchParams({ nonce }).toString()}`,
    );

    let timeoutId;
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error(
        "AGENT_SKILL_DEVICE_CONSENT_TIMEOUT: время локального подтверждения истекло.",
      )), timeoutMs);
    });
    return await Promise.race([completion, timeout])
      .finally(() => clearTimeout(timeoutId));
  } finally {
    await closeServer();
  }
};

export const renderCompanyEncryptionKeyPage = ({ companyName, nonce }) => renderLocalFormPage({
  title: "Ключ шифрования Trelio", heading: "Подключить Agent Workspaces",
  sections: [
    { paragraphs: [
      `Компания «${companyName}» зашифрована. Введите ключ шифрования в этой локальной форме.`,
      "Фраза останется на компьютере и не попадёт в Trelio, командную строку, папку в Трелио или логи.",
    ] },
    { fields: [
      { name: "secret", label: "Ключ шифрования", type: "password", minLength: 12, maxLength: 4096, autocomplete: "new-password", required: true, autofocus: true },
      { name: "confirmation", label: "Повторите ключ", type: "password", minLength: 12, maxLength: 4096, autocomplete: "new-password", required: true,
        help: "После подключения bridge сохранит только локально защищённый ключ устройства. Повторно вводить фразу на этом компьютере не понадобится." },
    ] },
  ],
  form: { action: "/unlock", nonce, actions: [
    { label: "Отмена", name: "decision", value: "cancel", variant: "secondary", formNoValidate: true },
    { label: "Сохранить на устройстве", name: "decision", value: "save" },
  ] },
});

/**
 * Collect the encryption key in an exact loopback-only form. The value is
 * returned in process memory once and is never printed or sent over the
 * network. Tests can inject their own opener and observe the ephemeral port.
 */
export const collectCompanyEncryptionKeyThroughLoopback = async ({
  companyName,
}, {
  openBrowserFn = openBrowser,
  timeoutMs = 5 * 60 * 1000,
  onListening = () => {},
} = {}) => {
  const nonce = crypto.randomBytes(32).toString("base64url");
  let expectedOrigin = "";
  let expectedHost = "";
  let expectedPort = 0;
  let settled = false;
  let complete;
  let fail;
  const completion = new Promise((resolve, reject) => {
    complete = resolve;
    fail = reject;
  });
  completion.catch(() => {});
  const server = http.createServer(async (incoming, outgoing) => {
    try {
      const requestUrl = new URL(incoming.url || "/", expectedOrigin || "http://127.0.0.1");
      const exactSocket = (
        isAgentSkillConsentLoopbackAddress(incoming.socket.remoteAddress)
        && incoming.socket.localAddress === "127.0.0.1"
        && incoming.socket.localPort === expectedPort
        && readAgentSkillConsentHeader(incoming, "host") === expectedHost
      );

      if (
        incoming.method === "GET"
        && requestUrl.pathname === "/"
        && requestUrl.origin === expectedOrigin
        && requestUrl.searchParams.get("nonce") === nonce
        && exactSocket
      ) {
        writeAgentSkillConsentHtml(
          outgoing,
          200,
          renderCompanyEncryptionKeyPage({ companyName, nonce }),
        );
        return;
      }

      if (incoming.method !== "POST" || requestUrl.pathname !== "/unlock") {
        outgoing.writeHead(404, { "cache-control": "no-store" }).end("Not found");
        return;
      }

      const originHeader = readAgentSkillConsentHeader(incoming, "origin");
      const authorizedOrigin = originHeader === expectedOrigin || (
        (originHeader === "" || originHeader === "null")
        && readAgentSkillConsentHeader(incoming, "sec-fetch-site") === "same-origin"
        && readAgentSkillConsentHeader(incoming, "sec-fetch-mode") === "navigate"
        && readAgentSkillConsentHeader(incoming, "sec-fetch-dest") === "document"
        && readAgentSkillConsentHeader(incoming, "sec-fetch-user") === "?1"
      );
      const contentType = readAgentSkillConsentHeader(incoming, "content-type").toLowerCase();

      if (
        settled
        || requestUrl.origin !== expectedOrigin
        || requestUrl.search !== ""
        || !exactSocket
        || !authorizedOrigin
        || !contentType.startsWith("application/x-www-form-urlencoded")
      ) {
        incoming.resume();
        writeAgentSkillConsentHtml(
          outgoing,
          403,
          renderLocalFormMessage("Запрос отклонён", "Защитная проверка локальной формы не пройдена.", "error"),
        );
        return;
      }

      const form = new URLSearchParams(await readAgentSkillConsentBody(incoming));
      const decision = form.get("decision");
      const secret = form.get("secret") || "";
      const confirmation = form.get("confirmation") || "";

      if (form.get("nonce") !== nonce || !["save", "cancel"].includes(decision)) {
        writeAgentSkillConsentHtml(
          outgoing,
          403,
          renderLocalFormMessage("Запрос отклонён", "Одноразовая локальная форма недействительна.", "error"),
        );
        return;
      }

      if (decision === "save" && (secret.length < 12 || secret !== confirmation)) {
        writeAgentSkillConsentHtml(
          outgoing,
          400,
          renderLocalFormMessage("Ключ не сохранён", "Ключ должен содержать не меньше 12 символов, а оба значения должны совпадать. Закройте вкладку и повторите подключение.", "error"),
        );
        return;
      }

      if (settled) {
        writeAgentSkillConsentHtml(outgoing, 403, renderLocalFormMessage("Форма уже использована", "Форма уже использована.", "error"));
        return;
      }
      settled = true;

      if (decision === "cancel") {
        const error = new Error("TRELIO_ENCRYPTION_DEVICE_SETUP_CANCELLED: подключение зашифрованной компании отменено.");
        error.code = "TRELIO_ENCRYPTION_DEVICE_SETUP_CANCELLED";
        writeAgentSkillConsentHtml(
          outgoing,
          200,
          renderLocalFormMessage("Подключение отменено", "Ключ не сохранён. Вкладку можно закрыть.", "info"),
          () => fail(error),
        );
        return;
      }

      writeAgentSkillConsentHtml(
        outgoing,
        200,
        renderLocalFormMessage("Ключ получен", "Ключ обрабатывается локально. Подключение проверяется в приложении; вкладку можно закрыть.", "pending"),
        () => complete(secret),
      );
    } catch (error) {
      if (!outgoing.headersSent && !outgoing.destroyed) {
        outgoing.writeHead(500, { "cache-control": "no-store" }).end("Локальная форма не обработана.");
      } else {
        outgoing.destroy();
      }
      fail(error);
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const closeServer = () => new Promise((resolve) => {
    if (!server.listening) {
      server.closeAllConnections();
      resolve();
      return;
    }
    server.close(resolve);
    server.closeAllConnections();
  });

  try {
    const address = server.address();
    if (!address || typeof address !== "object") throw new Error("Локальная форма не получила loopback port.");
    expectedOrigin = `http://127.0.0.1:${address.port}`;
    expectedHost = `127.0.0.1:${address.port}`;
    expectedPort = address.port;
    onListening({ port: address.port, nonce });
    process.stdout.write("Открываю локальную форму ключа шифрования Trelio.\n");
    await openBrowserFn(`${expectedOrigin}/?${new URLSearchParams({ nonce }).toString()}`);
    let timeoutId;
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error(
        "TRELIO_ENCRYPTION_DEVICE_SETUP_TIMEOUT: время локальной формы истекло.",
      )), timeoutMs);
    });
    return await Promise.race([completion, timeout]).finally(() => clearTimeout(timeoutId));
  } finally {
    await closeServer();
  }
};

const resolveCompanyEncryptionDevicePaths = ({ origin, companyId }) => {
  const originHash = crypto.createHash("sha256").update(origin).digest("hex").slice(0, 32);
  const companyDirectory = path.join(
    COMPANY_ENCRYPTION_DEVICE_DIRECTORY,
    originHash,
    requireUuid(companyId, "company"),
  );

  return {
    companyDirectory,
    deviceFile: path.join(companyDirectory, "device.json"),
    trustedUnlockFile: path.join(companyDirectory, "trusted-unlock.json"),
  };
};

const loadRememberedCompanyEncryptionDevice = async ({ origin, companyId }) => {
  const paths = resolveCompanyEncryptionDevicePaths({ origin, companyId });
  const [record, unlockRecord] = await Promise.all([
    readPrivateJsonFile(paths.deviceFile),
    readPrivateJsonFile(paths.trustedUnlockFile),
  ]);
  const hasRecord = Object.keys(record).length > 0;
  const hasUnlockRecord = Object.keys(unlockRecord).length > 0;

  if (!hasRecord && !hasUnlockRecord) {
    return { paths, device: null };
  }
  if (!hasRecord || !hasUnlockRecord) {
    throw new Error(
      "Локальный ключ Agent Workspaces записан не полностью. Удалите exact каталог устройства и подключите его заново: "
      + paths.companyDirectory,
    );
  }
  if (
    record.companyId !== companyId
    || unlockRecord.companyId !== companyId
    || unlockRecord.fingerprint !== record.fingerprint
    || typeof unlockRecord.trustedUnlockKey !== "string"
  ) {
    throw new Error("Локальный ключ Agent Workspaces не соответствует выбранной компании.");
  }

  return {
    paths,
    device: await unlockRememberedAgentEncryptionDevice({
      record,
      trustedUnlockKey: unlockRecord.trustedUnlockKey,
    }),
  };
};

const persistRememberedCompanyEncryptionDevice = async ({
  paths,
  companyId,
  record,
  trustedUnlockKey,
}) => {
  // Обе записи принадлежат owner-only private config. Фраза пользователя сюда
  // не попадает: unlock record содержит только случайно посоленный KDF-result,
  // которым bridge открывает exact wrapped device bundle на этом компьютере.
  await writePrivateJsonFile(paths.deviceFile, record);
  try {
    await writePrivateJsonFile(paths.trustedUnlockFile, {
      format: "trelio-agent-encryption-device-unlock",
      version: 1,
      companyId,
      fingerprint: record.fingerprint,
      trustedUnlockKey,
      createdAt: new Date().toISOString(),
    });
  } catch (error) {
    // Не оставляем половину пары: без unlock record device всё равно нельзя
    // открыть, а явное удаление позволяет безопасно повторить регистрацию.
    await fs.rm(paths.deviceFile, { force: true }).catch(() => undefined);
    throw error;
  }
};

const registerCompanyEncryptionDevice = async ({
  origin,
  token,
  runtime,
  device,
}) => {
  const record = buildAgentDeviceRegistrationRecord({
    companyId: runtime.company.id,
    userId: runtime.viewer.userId,
    fingerprint: device.fingerprint,
    publicEncryptionJwk: device.publicEncryptionJwk,
    publicSigningJwk: device.publicSigningJwk,
  });
  const registrationSignature = await signCompanyEncryptionRecord(
    device.privateKeys.signingPrivateKey,
    record,
  );
  const response = await request(
    origin,
    token,
    "/api/agent-workspaces/encryption/devices",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companySlug: runtime.company.slug,
        suite: COMPANY_ENCRYPTION_SUITE,
        name: sliceUtf16CodePoints(`Agent Workspaces – ${os.hostname()}`, 0, 255),
        platform: `${process.platform}/${process.arch}`.slice(0, 64),
        publicEncryptionJwk: device.publicEncryptionJwk,
        publicSigningJwk: device.publicSigningJwk,
        fingerprint: device.fingerprint,
        registrationSignature,
      }),
    },
  );
  return readJsonResponse(response);
};

const readCompanyEncryptionRuntime = async ({
  origin,
  token,
  companySlug,
  fingerprint = null,
  signal,
}) => {
  const query = new URLSearchParams({ companySlug });
  if (fingerprint) query.set("fingerprint", fingerprint);
  const runtime = await readJsonResponse(await request(
    origin,
    token,
    `/api/agent-workspaces/encryption/runtime?${query.toString()}`,
    { signal },
  ));

  if (
    !runtime
    || runtime.suite !== COMPANY_ENCRYPTION_SUITE
    || runtime.company?.slug !== companySlug
    || !UUID_PATTERN.test(String(runtime.company?.id || ""))
  ) {
    throw new Error("Trelio вернул некорректный encryption runtime компании.");
  }
  return runtime;
};

const assertEncryptedCompanyRuntimeState = (runtime) => {
  if (runtime.state === "encrypted") return;

  const stateExplanations = {
    encrypting: "Компания ещё шифруется. Дождитесь завершения операции в настройках компании.",
    decrypting: "Компания сейчас расшифровывается. Настройка encrypted device недоступна до завершения операции.",
    failed: "Переход компании в режим шифрования завершился ошибкой. Сначала устраните её в настройках компании.",
  };
  const explanation = stateExplanations[runtime.state]
    || `Trelio вернул неподдерживаемое состояние шифрования: ${String(runtime.state || "unknown")}.`;

  // Transitional and unknown states are deliberately fail-closed. Creating a
  // device while the company key hierarchy is unstable could bind the local
  // identity to an envelope that is already obsolete, so the bridge never
  // guesses that every non-plain state is equivalent to `encrypted`.
  throw new Error(`Шифрование Agent Workspaces пока не готово. ${explanation}`);
};

/** Human confirmation stays in the authenticated Trelio browser. Poll only
 * public readiness for the SAME device; never submit a grant, collect a user's
 * personal phrase, or substitute another actor/company while waiting. */
export const waitForCompanyDeviceSelfEnrollment = async ({
  origin, runtime, readRuntime, signal, openBrowserFn = openBrowser,
  timeoutMs = 5 * 60_000, pollIntervalMs = 1500,
}) => {
  const path = `/${encodeURIComponent(runtime.company.slug)}/?${new URLSearchParams({
    connectAgentDevice: runtime.device.id, deviceFingerprint: runtime.device.fingerprint,
  })}`;
  if (runtime.selfEnrollmentPath !== path) {
    throw new Error("Trelio вернул некорректную ссылку подключения устройства.");
  }
  signal?.throwIfAborted();
  const deadline = Date.now() + timeoutMs;
  const timeoutError = new Error("Подключение не подтверждено в Trelio. Подтвердите его в браузере и повторите настройку.");
  const controller = new AbortController();
  const deadlineTimer = setTimeout(() => controller.abort(timeoutError), timeoutMs);
  const enrollmentSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  try {
    await openBrowserFn(new URL(path, origin).href, { signal: enrollmentSignal });
    while (Date.now() < deadline) {
      enrollmentSignal.throwIfAborted();
      const current = await readRuntime({ signal: enrollmentSignal });
      enrollmentSignal.throwIfAborted();
      assertEncryptedCompanyRuntimeState(current);
      if (current.company?.id !== runtime.company.id || current.company?.slug !== runtime.company.slug
        || current.viewer?.userId !== runtime.viewer.userId || current.device?.id !== runtime.device.id
        || current.device?.fingerprint !== runtime.device.fingerprint
        || current.scope?.id !== runtime.scope?.id || current.scope?.epoch !== runtime.scope?.epoch) {
        throw new Error("Пользователь или устройство изменились во время подключения.");
      }
      if (current.accessState === "ready") return current;
      if (current.accessState !== "access_pending") {
        throw new Error("Подключение устройства больше недоступно.");
      }
      await new Promise((resolve, reject) => {
        const cancel = () => { clearTimeout(timer); reject(enrollmentSignal.reason); };
        const timer = setTimeout(() => {
          enrollmentSignal.removeEventListener("abort", cancel);
          resolve();
        }, Math.min(pollIntervalMs, Math.max(0, deadline - Date.now())));
        enrollmentSignal.addEventListener("abort", cancel, { once: true });
        if (enrollmentSignal.aborted) { enrollmentSignal.removeEventListener("abort", cancel); cancel(); }
      });
    }
    throw timeoutError;
  } finally { clearTimeout(deadlineTimer); }
};

/**
 * Open the company scope for the local bridge without ever placing a private
 * key or the user's phrase in argv, stdout, a Workspace, or an API request.
 */
export const ensureCompanyEncryptionContext = async ({
  origin,
  requestOrigin = origin,
  token,
  company,
  collectEncryptionKey = collectCompanyEncryptionKeyThroughLoopback,
  registrationOnly = false,
  allowPendingRegistration = false,
  existingOnly = false,
  signal,
}) => {
  const executionProfile = currentWorkspaceExecutionProfile();
  // Only the internal managed enrollment profile can stop at the public
  // registration boundary. A model flag, ordinary task profile or human caller
  // cannot turn this into a context/key-unlock bypass.
  if (typeof registrationOnly !== 'boolean' || typeof allowPendingRegistration !== 'boolean'
    || (registrationOnly || allowPendingRegistration) && executionProfile?.kind !== 'digital_assistant_enrollment') {
    denyWorkspaceExecutionProfile();
  }
  const encryptedRequestOrigin = resolveEncryptedDataPlaneOrigin(origin, requestOrigin);
  const initialRuntime = await readCompanyEncryptionRuntime({
    origin: encryptedRequestOrigin,
    token,
    companySlug: company.slug,
    signal,
  });
  if (company.id && initialRuntime.company.id !== company.id) denyWorkspaceExecutionProfile();
  if (executionProfile?.companyEncryptionUserId && initialRuntime.viewer?.userId !== executionProfile.companyEncryptionUserId) {
    denyWorkspaceExecutionProfile();
  }

  if (initialRuntime.state === "plain") return null;
  assertEncryptedCompanyRuntimeState(initialRuntime);
  // Plain-state discovery remains compatible with existing profiles. Only an
  // encrypted company needs an identity, and that path must select its own
  // provider BEFORE any human remembered-device/form access is reachable.
  if (executionProfile && typeof executionProfile.resolveCompanyEncryptionDevice !== 'function') {
    denyWorkspaceExecutionProfile();
  }
  if (!initialRuntime.viewer?.userId) {
    throw new Error("Trelio не вернул пользователя для локального encryption device.");
  }

  let paths, device;
  if (executionProfile) {
    device = await executionProfile.resolveCompanyEncryptionDevice({
      origin, companyId: initialRuntime.company.id,
    });
    // Explicitly refuse an incomplete managed provider. Falling through to
    // the ordinary remembered file/form here would cross device ownership.
    if (!device?.privateKeys?.signingPrivateKey || !device?.privateKeys?.encryptionPrivateKey) {
      denyWorkspaceExecutionProfile();
    }
  } else {
    ({ paths, device } = await loadRememberedCompanyEncryptionDevice({
      origin, companyId: initialRuntime.company.id,
    }));
  }

  if (!device) {
    if (existingOnly) throw new Error("Existing encryption device is required.");
    // With browser self-enrollment the personal phrase belongs ONLY to Trelio's
    // existing identity-unlock page. The bridge seals its separate device using
    // random local material and the same owner-only remembered-device store.
    // An older backend retains its previous protected local-form protocol.
    let encryptionSecret = initialRuntime.selfEnrollmentSupported === true
      ? crypto.randomBytes(32).toString("base64url")
      : await collectEncryptionKey({ companyName: initialRuntime.company.name });
    const generatedDevice = await createAgentEncryptionDevice();
    const wrapped = await wrapAndRememberAgentEncryptionDevice({
      device: generatedDevice,
      encryptionSecret,
      companyId: initialRuntime.company.id,
    });
    // JS strings cannot be reliably zeroized, but dropping the only reference
    // immediately keeps the phrase out of persistent state and later closures.
    encryptionSecret = "";
    await persistRememberedCompanyEncryptionDevice({
      paths,
      companyId: initialRuntime.company.id,
      record: wrapped.record,
      trustedUnlockKey: wrapped.trustedUnlockKey,
    });
    device = generatedDevice;
  }

  let runtime = await readCompanyEncryptionRuntime({
    origin: encryptedRequestOrigin,
    token,
    companySlug: initialRuntime.company.slug,
    fingerprint: device.fingerprint,
    signal,
  });
  assertEncryptedCompanyRuntimeState(runtime);

  if (runtime.accessState === "registration_required") {
    if (existingOnly) throw new Error("Existing encryption access is required.");
    await registerCompanyEncryptionDevice({
      origin: encryptedRequestOrigin,
      token,
      runtime,
      device,
    });
    runtime = await readCompanyEncryptionRuntime({
      origin: encryptedRequestOrigin,
      token,
      companySlug: initialRuntime.company.slug,
      fingerprint: device.fingerprint,
    });
    assertEncryptedCompanyRuntimeState(runtime);
  }

  // Enrollment needs the SAME registration/read-back without opening a scope
  // key. Even a ready envelope is not decrypted in this mode; the host projects
  // only public status, never this wire object, into the setup result.
  // Managed setup must distinguish pending owner access from a usable key in
  // one native registration/read-back. It may return pending, but a ready
  // envelope still traverses the SAME recipient checks and key-opening code.
  // Ordinary callers cannot opt out of the ready-key requirement this way.
  if (registrationOnly || allowPendingRegistration && runtime.accessState === 'access_pending') return { runtime };

  if (runtime.accessState === "access_pending") {
    if (!executionProfile && !existingOnly && runtime.selfEnrollmentPath) {
      runtime = await waitForCompanyDeviceSelfEnrollment({ origin, runtime, signal,
        readRuntime: ({ signal: enrollmentSignal }) => readCompanyEncryptionRuntime({ origin: encryptedRequestOrigin,
          token, companySlug: initialRuntime.company.slug, fingerprint: device.fingerprint, signal: enrollmentSignal }),
      });
    } else throw new Error(
      `Устройство ${device.fingerprint} зарегистрировано, но ещё не получило доступ. `
      + `Владелец компании должен открыть ${origin}/${runtime.company.slug}/settings/encryption/ `
      + "и нажать «Выдать доступ» у этого Agent Workspaces device, затем команду можно повторить.",
    );
  }
  if (runtime.accessState !== "ready" || !runtime.scope || !runtime.envelope) {
    throw new Error(`Зашифрованная компания недоступна локальному устройству: ${runtime.accessState}.`);
  }
  if (
    runtime.device?.fingerprint !== device.fingerprint
    || runtime.envelope.recipientType !== "agent_device"
    || runtime.envelope.recipientId !== runtime.device.id
    || runtime.envelope.scopeId !== runtime.scope.id
    || runtime.envelope.scopeEpoch !== runtime.scope.epoch
  ) {
    throw new Error("Trelio вернул envelope другого устройства или scope.");
  }

  return {
    runtime,
    device,
    requestOrigin: encryptedRequestOrigin,
    scopePrivateEncryptionKey: await openScopePrivateKey({
      device,
      envelope: runtime.envelope,
    }),
    metadata: {
      enabled: true,
      companyId: runtime.company.id,
      companySlug: runtime.company.slug,
      deviceId: runtime.device.id,
      deviceFingerprint: runtime.device.fingerprint,
      scopeId: runtime.scope.id,
      scopeEpoch: runtime.scope.epoch,
      suite: runtime.suite,
      ...(encryptedRequestOrigin !== normalizeOrigin(origin)
        ? { dataPlaneOrigin: encryptedRequestOrigin }
        : {}),
    },
  };
};

/**
 * Prove that the exact company scope opened for this device can round-trip the
 * production TRELIOE1 container. The canary contains only random local bytes,
 * never creates a Workspace/Run, and is removed before the command succeeds.
 */
export const runCompanyEncryptionSelfTest = async (companyEncryption) => {
  const runtime = companyEncryption?.runtime;
  const device = companyEncryption?.device;
  const scopePrivateEncryptionKey = companyEncryption?.scopePrivateEncryptionKey;

  if (
    runtime?.state !== "encrypted"
    || runtime?.accessState !== "ready"
    || !runtime.scope?.publicEncryptionJwk
    || !runtime.device?.id
    || !device?.privateKeys?.signingPrivateKey
    || !scopePrivateEncryptionKey?.privateKey
    || !scopePrivateEncryptionKey?.privateJwk
  ) {
    throw new Error("Локальный encryption self-test получил неполный ready-контекст компании.");
  }

  const temporaryDirectory = await fs.mkdtemp(path.join(
    os.tmpdir(),
    "trelio-company-encryption-self-test-",
  ));
  const sourcePath = path.join(temporaryDirectory, "canary.bin");
  const encryptedPath = path.join(temporaryDirectory, "canary.trelioe1");
  const decryptedPath = path.join(temporaryDirectory, "canary.opened.bin");
  const canary = crypto.randomBytes(64);
  let openedCanary = null;

  try {
    await fs.writeFile(sourcePath, canary, { mode: 0o600 });
    const encrypted = await encryptFileToCompanyContainer({
      sourcePath,
      destinationPath: encryptedPath,
      scopePublicEncryptionJwk: runtime.scope.publicEncryptionJwk,
      aad: {
        companyId: requireUuid(runtime.company.id, "company"),
        scopeId: requireUuid(runtime.scope.id, "scope"),
        scopeEpoch: runtime.scope.epoch,
        entityType: "agent_workspace_encryption_self_test",
        entityId: crypto.randomUUID(),
        entityRevision: 1,
        schemaVersion: 1,
      },
      originalName: "agent-workspaces-self-test.bin",
      mimeType: "application/octet-stream",
      writerDeviceId: runtime.device.id,
      signingPrivateKey: device.privateKeys.signingPrivateKey,
    });
    const decrypted = await decryptFileFromCompanyContainer({
      sourcePath: encryptedPath,
      destinationPath: decryptedPath,
      scopePrivateKey: scopePrivateEncryptionKey.privateKey,
      scopePrivateJwk: scopePrivateEncryptionKey.privateJwk,
      expectedCiphertextSha256: encrypted.ciphertextSha256,
    });
    openedCanary = await fs.readFile(decryptedPath);

    if (
      decrypted.originalName !== "agent-workspaces-self-test.bin"
      || openedCanary.byteLength !== canary.byteLength
      || !crypto.timingSafeEqual(openedCanary, canary)
    ) {
      throw new Error("Локальный TRELIOE1 self-test вернул другие данные.");
    }

    return {
      status: "passed",
      format: "TRELIOE1",
      suite: runtime.suite,
    };
  } finally {
    // Canary bytes are not company data, but clearing the in-memory buffers and
    // deleting the exact private temp directory keeps the diagnostic contract
    // as strict as the real encrypted Workspace flow.
    canary.fill(0);
    openedCanary?.fill(0);
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
};

const requireCompanySlugOption = (options) => {
  const companySlug = readSingleRuntimeOption(options, "company");

  if (
    !companySlug
    || companySlug.length > 255
    || !RUNTIME_POLICY_COMPANY_SLUG_PATTERN.test(companySlug)
  ) {
    throw new Error("Параметр --company должен содержать точный slug компании.");
  }
  return companySlug;
};

const setupCompanyEncryption = async (origin, options) => {
  const companySlug = requireCompanySlugOption(options);
  if (options.json !== undefined && options.json !== true) {
    throw new Error("Параметр --json не принимает значение.");
  }

  const token = await requireToken(origin);
  await ensureBridgeCompatibility(origin, token);
  const routing = await resolveBridgeDataPlaneRouting({ origin, token, companySlug });
  const companyEncryption = await ensureCompanyEncryptionContext({
    origin,
    requestOrigin: routing.requestOrigin,
    token,
    company: { slug: companySlug },
  });
  const result = companyEncryption
    ? {
        schemaVersion: 1,
        status: "ready",
        company: {
          id: companyEncryption.runtime.company.id,
          slug: companyEncryption.runtime.company.slug,
          name: companyEncryption.runtime.company.name,
        },
        encryptionState: companyEncryption.runtime.state,
        deviceFingerprint: companyEncryption.runtime.device.fingerprint,
        selfTest: await runCompanyEncryptionSelfTest(companyEncryption),
      }
    : {
        schemaVersion: 1,
        status: "not_required",
        company: { slug: companySlug },
        encryptionState: "plain",
        selfTest: null,
      };

  if (options.json === true) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } else if (result.status === "ready") {
    process.stdout.write(
      `Шифрование Agent Workspaces готово для ${result.company.slug}: `
      + `устройство ${result.deviceFingerprint}, локальный TRELIOE1 self-test пройден.\n`,
    );
  } else {
    process.stdout.write(
      `Компания ${result.company.slug} работает без company E2EE; отдельная настройка не требуется.\n`,
    );
  }

  return result;
};

const ENCRYPTED_TEXT_MARKER_PATTERN = /^~e1:([0-9a-f-]{36}):([a-z][a-z0-9_]{0,63})~$/u;
const EMBEDDED_ENCRYPTED_TEXT_MARKER_PATTERN = /~e1:([0-9a-f-]{36}):([a-z][a-z0-9_]{0,63})~/gu;
const ENCRYPTED_ROUTING_SLUG_PATTERN = /^e-([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/u;

export const parseAgentEncryptedContentReference = (value) => {
  if (typeof value === "string") {
    const match = ENCRYPTED_TEXT_MARKER_PATTERN.exec(value);
    return match ? { entityId: match[1], field: match[2] } : null;
  }
  const candidate = Array.isArray(value) && value.length === 1 ? value[0] : value;
  if (
    !candidate
    || typeof candidate !== "object"
    || Array.isArray(candidate)
    || Object.keys(candidate).length !== 1
  ) {
    return null;
  }
  const marker = candidate.$trelioE2ee;
  if (
    !marker
    || typeof marker !== "object"
    || Array.isArray(marker)
    || Object.keys(marker).sort().join(",") !== "field,id,v"
    || marker.v !== 1
    || !UUID_PATTERN.test(String(marker.id || ""))
    || !/^[a-z][a-z0-9_]{0,63}$/u.test(String(marker.field || ""))
  ) {
    return null;
  }
  return { entityId: marker.id, field: marker.field };
};

export const collectAgentEncryptedReferences = (value, result = new Map()) => {
  const direct = parseAgentEncryptedContentReference(value);
  if (direct) {
    result.set(direct.entityId, direct);
    return result;
  }
  if (typeof value === "string") {
    for (const match of value.matchAll(EMBEDDED_ENCRYPTED_TEXT_MARKER_PATTERN)) {
      result.set(match[1], { entityId: match[1], field: match[2] });
    }
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectAgentEncryptedReferences(item, result));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((item) => collectAgentEncryptedReferences(item, result));
  }
  return result;
};

const collectAgentRoutingAliasEntityIds = (value, result = new Set()) => {
  if (Array.isArray(value)) {
    value.forEach((item) => collectAgentRoutingAliasEntityIds(item, result));
    return result;
  }
  if (!value || typeof value !== "object") return result;

  // Only project-shaped responses expose slugAliases. An arbitrary business
  // value beginning with `e-` must never cause an undeclared payload lookup.
  if (Array.isArray(value.slugAliases)) {
    for (const candidate of [value.slug, ...value.slugAliases]) {
      const match = typeof candidate === "string"
        ? ENCRYPTED_ROUTING_SLUG_PATTERN.exec(candidate.trim())
        : null;
      if (match) result.add(match[1]);
    }
  }
  Object.values(value).forEach((item) => collectAgentRoutingAliasEntityIds(item, result));
  return result;
};

/** Preserve native-selected ciphertext across the common mirror's field-only
 * projections. This is process-local provenance, never a DTO field or a generic
 * payload grant. Human readers need no association; managed readers refuse an
 * unknown source. The returned value is otherwise unchanged. */
export const inheritAgentCompanyEncryptedSnapshot = (source, projection) => {
  currentWorkspaceExecutionProfile()?.inheritCompanyEncryptedSnapshot?.(source, projection);
  return projection;
};

export const hydrateAgentCompanyEncryptedJson = async ({
  value,
  origin,
  token,
  companyEncryption,
  signal,
  // Trusted native snapshot adapters may supply the exact bundled ciphertext.
  // Decryption/field binding stay in this SAME hydrator; a restricted assistant
  // must never gain the human company's general payload-resolve capability.
  resolvePayloads,
}) => {
  if (!companyEncryption) return value;
  const references = collectAgentEncryptedReferences(value);
  const routingAliasEntityIds = collectAgentRoutingAliasEntityIds(value);
  if (references.size === 0 && routingAliasEntityIds.size === 0) return value;
  // Shared Run readers hydrate at several stages (overview, exact pinned Run,
  // claim result). A managed profile must select only native-bundled refs at
  // ALL of them, without a copied hydrator or a general human resolver fallback.
  // The explicit per-call callback still wins for existing exact-task readers.
  // This hook supplies no authority itself: the profile owns the closed map and
  // repeats its current native binding for every requested batch.
  const profile=currentWorkspaceExecutionProfile();
  const selectedResolver=resolvePayloads ?? (profile?.resolveCompanyEncryptedPayloads
    ? ids=>profile.resolveCompanyEncryptedPayloads({entityIds:ids,value,
      companyId:companyEncryption.runtime.company.id,scopeId:companyEncryption.runtime.scope.id,
      scopeEpoch:companyEncryption.runtime.scope.epoch}) : null);
  const decryptedByEntity = new Map();
  const entityIds = [...new Set([...references.keys(), ...routingAliasEntityIds])];

  // The resolver deliberately caps one ACL-sensitive request at 250 ids.
  // Company mirrors can contain thousands of protected leaves, so the bridge
  // batches exact ids without ever sending plaintext values or search terms.
  for (let offset = 0; offset < entityIds.length; offset += 250) {
    const response = selectedResolver ? await selectedResolver(entityIds.slice(offset, offset + 250)) : await readJsonResponse(await request(
      resolveCompanyEncryptionRequestOrigin(origin, companyEncryption),
      token,
      "/api/agent-workspaces/encryption/payloads/resolve",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companySlug: companyEncryption.runtime.company.slug,
          recipientDeviceId: companyEncryption.runtime.device.id,
          entityIds: entityIds.slice(offset, offset + 250),
        }),
        signal,
      },
    ));
    for (const payload of response.payloads ?? []) {
      decryptedByEntity.set(payload.entityId, await decryptCompanyPayload({
        encryptedPayload: payload,
        scopePrivateKey: companyEncryption.scopePrivateEncryptionKey.privateKey,
        scopePrivateJwk: companyEncryption.scopePrivateEncryptionKey.privateJwk,
      }));
    }
  }
  const resolveReference = (reference) => {
    const decrypted = decryptedByEntity.get(reference.entityId);
    const values = decrypted?.values && typeof decrypted.values === "object"
      ? decrypted.values
      : decrypted;
    if (!values || typeof values !== "object" || !(reference.field in values)) {
      throw new Error(`Зашифрованное поле ${reference.field} недоступно Agent Workspaces.`);
    }
    return structuredClone(values[reference.field]);
  };
  const appendRoutingAliases = (hydrated) => {
    if (!Array.isArray(hydrated.slugAliases)) return hydrated;

    const aliases = [...hydrated.slugAliases];
    for (const candidate of [hydrated.slug, ...hydrated.slugAliases]) {
      const match = typeof candidate === "string"
        ? ENCRYPTED_ROUTING_SLUG_PATTERN.exec(candidate.trim())
        : null;
      if (!match) continue;
      const resolved = resolveReference({ entityId: match[1], field: "slug" });
      const alias = typeof resolved === "string" ? resolved.trim() : "";
      // Keep the opaque route canonical. The decrypted human-readable slug is
      // a process-only alias used to preserve old/pre-encryption task URLs.
      if (alias && alias !== hydrated.slug && !aliases.includes(alias)) {
        aliases.push(alias);
      }
    }
    return { ...hydrated, slugAliases: aliases };
  };
  const hydrate = async (current) => {
    const direct = parseAgentEncryptedContentReference(current);
    if (direct) return resolveReference(direct);
    if (typeof current === "string") {
      let hydrated = current;
      for (const match of current.matchAll(EMBEDDED_ENCRYPTED_TEXT_MARKER_PATTERN)) {
        const marker = match[0];
        const resolved = resolveReference({ entityId: match[1], field: match[2] });
        // A JSON marker embedded in the native owner preview represents its
        // complete structured value. Object coercion would silently turn a
        // rich-text document into "[object Object]" before approval.
        const display = resolved !== null && typeof resolved === "object"
          ? JSON.stringify(resolved) : String(resolved ?? "");
        hydrated = hydrated.replaceAll(marker, display);
      }
      return hydrated;
    }
    if (Array.isArray(current)) return Promise.all(current.map(hydrate));
    if (current && typeof current === "object") {
      const hydrated = Object.fromEntries(await Promise.all(Object.entries(current).map(async ([key, child]) => [
        key,
        await hydrate(child),
      ])));
      return appendRoutingAliases(hydrated);
    }
    return current;
  };
  return hydrate(value);
};

const createPkce = () => {
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
};

export const requireToken = async (origin, options = {}) => {
  const profile = currentWorkspaceExecutionProfile();
  if (profile) return profile.requireToken(origin, options);
  const token = await loadToken(origin, options);

  if (token) {
    return token;
  }

  const pairedToken = await exchangePendingBridgePairing(origin, options);

  if (pairedToken) {
    return pairedToken;
  }

  return beginBridgePairing(origin, options);
};

/**
 * Recover only a server-rejected device credential, never an OAuth, policy or
 * transport failure. A second, independent authenticated read establishes that
 * the stored session really cannot be reused. The old credential stays in its
 * protected store until ordinary MCP approval and verified persistence replace
 * it: deleting/revoking an already unusable session is not a prerequisite.
 *
 * Callers may use this only before work starts (login or hook registration).
 * It must never replay a Workspace/provider mutation after an ambiguous reply.
 */
export const recoverRejectedBridgeSession = async (origin, token, error, options = {}) => {
  if (
    !String(token || "").startsWith("twb_")
    || !(error instanceof TrelioApiError)
    || error.statusCode !== 401
    || !["BRIDGE_SESSION_INVALID", "BRIDGE_SESSION_REQUIRED"].includes(error.code)
  ) {
    throw error;
  }

  const confirmation = await probeBridgeSessionToken(origin, token, options);
  if (confirmation.status === "unknown") throw confirmation.error;
  if (confirmation.status !== "invalid") throw error;

  // Another client may have completed pairing while this process confirmed its
  // stale token. Reuse that newer credential rather than overwrite it or start
  // a duplicate request. The caller still validates it before doing any work.
  const currentToken = await loadBridgeSessionToken(origin, options);
  if (currentToken && !secretsMatch(currentToken, token)) return currentToken;

  const pairedToken = await exchangePendingBridgePairing(origin, options);
  if (pairedToken) return pairedToken;
  return beginBridgePairing(origin, options);
};

const pairBridge = async (origin) => {
  const existingSession = await loadBridgeSessionToken(origin);

  if (existingSession) {
    const probe = await probeBridgeSessionToken(origin, existingSession);
    if (probe.status === "unknown") throw probe.error;
    if (probe.status === "invalid") {
      const recovered = await recoverRejectedBridgeSession(origin, existingSession, probe.error, {
        onStatus: () => undefined,
      });
      // A concurrent client can supply the replacement too. Never claim ready
      // merely because a new value exists in the local credential store.
      const verified = await probeBridgeSessionToken(origin, recovered);
      if (verified.status !== "ready") throw verified.error;
      process.stdout.write("Подключение к Trelio восстановлено; device-session проверена на сервере.\n");
      return;
    }
    process.stdout.write("Trelio bridge уже подключён через device-session.\n");
    return;
  }

  const pairedToken = await exchangePendingBridgePairing(origin);

  if (pairedToken) {
    return;
  }

  const legacyToken = await loadLegacyOAuthToken(origin);

  if (legacyToken) {
    process.stdout.write(
      "Найден действующий legacy OAuth credential. Он продолжит работать; для новых устройств используется одноразовый pairing через уже авторизованный MCP.\n",
    );
    return;
  }

  await beginBridgePairing(origin);
};

const writeResponseToFile = async (response, destination) => {
  if (!response.body) {
    throw new Error("Trelio вернул пустой поток файла.");
  }

  // Bundle и workspace object могут быть значительно больше памяти процесса.
  // Web Stream переводим в Node Stream и пишем с backpressure.
  await pipeline(
    Readable.fromWeb(response.body),
    createWriteStream(destination, { flags: "wx", mode: 0o600 }),
  );
};

export const writeAndDecryptCompanyWorkspaceBundle = async ({
  response,
  destination,
  companyEncryption,
  expectedWorkspaceId,
  expectedWorkspaceHead,
  localMaterializationSignal,
}) => {
  if (!companyEncryption) {
    throw new Error("Encrypted Agent Workspace response requires an unlocked local company key.");
  }
  const encryptedPath = `${destination}.trelioe1`;
  const expectedDigest = response.headers.get("x-trelio-ciphertext-sha256");
  const responseScopeId = response.headers.get("x-trelio-scope-id");
  const responseScopeEpoch = Number(response.headers.get("x-trelio-scope-epoch"));
  const responseHeads = [
    response.headers.get("x-trelio-workspace-head"),
    response.headers.get("x-trelio-accepted-head"),
    response.headers.get("x-trelio-materialized-head"),
  ];

  if (
    response.headers.get("x-trelio-e2ee") !== "v1"
    || !/^[0-9a-f]{64}$/u.test(expectedDigest || "")
    || response.headers.get("x-trelio-workspace-id") !== expectedWorkspaceId
    || !responseHeads.includes(expectedWorkspaceHead)
    || responseScopeId !== companyEncryption.runtime.scope.id
    || responseScopeEpoch !== companyEncryption.runtime.scope.epoch
  ) {
    throw new Error("Trelio вернул зашифрованный пакет папки другой области или формата.");
  }

  try {
    await writeResponseToFile(response, encryptedPath);
    if (response.headers.get("x-trelio-encrypted-bundle-format") === "chain-v1") {
      return await materializeEncryptedWorkspaceChain({ sourcePath: encryptedPath, destination,
        companyEncryption, expectedWorkspaceId, expectedWorkspaceHead, expectedCiphertextSha256: expectedDigest,
        runGit, ensurePrivateDirectory, signal: localMaterializationSignal });
    }
    const decrypted = await decryptFileFromCompanyContainer({
      sourcePath: encryptedPath,
      destinationPath: destination,
      scopePrivateKey: companyEncryption.scopePrivateEncryptionKey.privateKey,
      scopePrivateJwk: companyEncryption.scopePrivateEncryptionKey.privateJwk,
      expectedCiphertextSha256: expectedDigest,
    });
    if (
      decrypted.header.aad.companyId !== companyEncryption.runtime.company.id
      || decrypted.header.aad.scopeId !== companyEncryption.runtime.scope.id
      || decrypted.header.aad.scopeEpoch !== companyEncryption.runtime.scope.epoch
      || decrypted.header.aad.entityType !== "agent_workspace_revision"
      || decrypted.header.aad.schemaVersion !== 1
      || decrypted.header.aad.purpose !== "file"
      || !UUID_PATTERN.test(String(decrypted.header.aad.entityId || ""))
      || !Number.isSafeInteger(decrypted.header.aad.entityRevision)
      || decrypted.header.aad.entityRevision < 1
      || decrypted.originalName !== "workspace.bundle"
      || decrypted.mimeType !== "application/vnd.git.bundle"
    ) {
      throw new Error("Расшифрованный пакет папки привязан к другой компании или сущности.");
    }
    return decrypted;
  } finally {
    await fs.rm(encryptedPath, { force: true }).catch(() => undefined);
  }
};

const requestAndDecryptCompanyWorkspaceBundle = async ({
  origin,
  token,
  pathname,
  destination,
  companyEncryption,
  expectedWorkspaceId,
  expectedWorkspaceHead,
  signal,
  localMaterializationSignal,
  inspectResponse = () => null,
}) => {
  const download = async () => {
    // An interrupted earlier inspection may leave a partial encrypted stream.
    // Both paths are private temporary files owned by this operation; clear
    // them before this explicit GET. A failed attempt is never replayed here.
    await fs.rm(destination, { force: true }).catch(() => undefined);
    await fs.rm(`${destination}.trelioe1`, { force: true }).catch(() => undefined);
    const response = await request(
      resolveCompanyEncryptionRequestOrigin(origin, companyEncryption),
      token,
      pathname,
      signal ? { signal } : {},
    );
    const inspected = inspectResponse(response);
    const decrypted = await writeAndDecryptCompanyWorkspaceBundle({
      response,
      destination,
      companyEncryption,
      expectedWorkspaceId,
      expectedWorkspaceHead,
      localMaterializationSignal,
    });
    return { decrypted, inspected };
  };
  // Assistant materialization has a separate fixed whole-worker clock. Each
  // request still carries the independent ordinary 60s HTTP/body deadline.
  return localMaterializationSignal ? download() : withEncryptedWorkspaceTransport(download);
};

export const parseWorkspaceObjectPointer = (value) => {
  const rawText = Buffer.isBuffer(value) ? value.toString("utf8") : String(value);
  let text = rawText;

  if (rawText.includes("\r")) {
    // Git can check out this small text pointer with CRLF on Windows even
    // though the canonical bridge serializer writes LF. Accept one uniform
    // line-ending convention only: mixed endings and lone carriage returns
    // remain invalid so normalization cannot hide malformed pointer content.
    const contentWithoutCrLf = rawText.replaceAll("\r\n", "");

    if (contentWithoutCrLf.includes("\r") || contentWithoutCrLf.includes("\n")) {
      return null;
    }
    text = rawText.replaceAll("\r\n", "\n");
  }
  const lines = text.split("\n");

  if (
    lines.length !== 5
    || lines[0] !== `version ${WORKSPACE_OBJECT_POINTER_VERSION}`
    || lines[4] !== ""
  ) {
    return null;
  }

  const sha256 = lines[1]?.match(/^oid sha256:([0-9a-f]{64})$/)?.[1];
  const rawSize = lines[2]?.match(/^size ([1-9][0-9]*)$/)?.[1];
  const contentType = lines[3]?.match(/^content-type ([A-Za-z0-9!#$&^_.+\-/]{1,255})$/)?.[1];
  const sizeBytes = Number(rawSize);

  if (!sha256 || !contentType || !Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    return null;
  }

  return { sha256, sizeBytes, contentType };
};

const serializeWorkspaceObjectPointer = ({ sha256, sizeBytes, contentType }) => {
  if (
    !SHA256_PATTERN.test(sha256)
    || !Number.isSafeInteger(sizeBytes)
    || sizeBytes <= 0
    || !/^[A-Za-z0-9!#$&^_.+\-/]{1,255}$/.test(contentType)
  ) {
    throw new Error("Не удалось сформировать корректный указатель файлового объекта папки.");
  }

  return [
    `version ${WORKSPACE_OBJECT_POINTER_VERSION}`,
    `oid sha256:${sha256}`,
    `size ${sizeBytes}`,
    `content-type ${contentType}`,
    "",
  ].join("\n");
};

const inferWorkspaceObjectContentType = (filePath) => {
  return SAFE_CONTENT_TYPES_BY_EXTENSION.get(path.extname(filePath).toLowerCase())
    || "application/octet-stream";
};

const hashFile = async (filePath, signal) => {
  const hash = crypto.createHash("sha256");
  let sizeBytes = 0;

  for await (const chunk of createReadStream(filePath, { signal })) {
    sizeBytes += chunk.byteLength;
    hash.update(chunk);
  }

  return { sha256: hash.digest("hex"), sizeBytes };
};

const normalizeBase64 = (value) => String(value || "").replace(/=+$/u, "");
const WINDOWS_RESERVED_SKILL_PATH_PATTERN =
  /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu;

const decodeCanonicalBase64 = (value, label) => {
  const normalizedValue = String(value || "");

  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(normalizedValue)) {
    throw new Error(`${label} содержит некорректный base64.`);
  }

  const bytes = Buffer.from(normalizedValue, "base64");

  if (
    normalizeBase64(bytes.toString("base64"))
    !== normalizeBase64(normalizedValue)
  ) {
    throw new Error(`${label} содержит неканонический base64.`);
  }

  return bytes;
};

export const normalizeAgentSkillPackagePath = (rawValue) => {
  const rawPath = String(rawValue || "");

  if (
    !rawPath
    || rawPath.length > 512
    || rawPath.includes("\\")
    || rawPath.includes("\0")
    || path.posix.isAbsolute(rawPath)
    || rawPath.endsWith("/")
  ) {
    throw new Error(`Путь runtime package "${rawPath}" небезопасен.`);
  }

  const normalizedPath = path.posix.normalize(rawPath);
  const segments = normalizedPath.split("/");

  if (
    normalizedPath !== rawPath
    || normalizedPath === "."
    || normalizedPath === ".."
    || segments.some((segment) => !segment || segment === "." || segment === "..")
    || segments.some((segment) => (
      /[\u0000-\u001f\u007f:*?"<>|]/u.test(segment)
      || /[. ]$/u.test(segment)
      || WINDOWS_RESERVED_SKILL_PATH_PATTERN.test(segment)
    ))
  ) {
    throw new Error(`Путь runtime package "${rawPath}" не нормализован.`);
  }

  return normalizedPath;
};

export const parseAndValidateAgentSkillPackage = (
  packageBytes,
  expectedSkillId = null,
) => {
  if (
    !Buffer.isBuffer(packageBytes)
    || packageBytes.byteLength <= 0
    || packageBytes.byteLength > AGENT_SKILL_MAX_PACKAGE_BYTES
  ) {
    throw new Error(
      `Runtime package должен занимать от 1 до ${AGENT_SKILL_MAX_PACKAGE_BYTES} байт.`,
    );
  }
  if (!isUtf8(packageBytes)) {
    throw new Error("Runtime package должен содержать корректный UTF-8 JSON.");
  }

  let runtimePackage;
  try {
    runtimePackage = JSON.parse(packageBytes.toString("utf8"));
  } catch {
    throw new Error("Runtime package должен содержать корректный UTF-8 JSON.");
  }

  const skillId = String(runtimePackage?.skill?.id || "");
  const runtimeVersion = String(runtimePackage?.skill?.runtimeVersion || "");
  const entrypointPath = normalizeAgentSkillPackagePath(
    runtimePackage?.entrypoint?.path,
  );
  const interpreter = String(runtimePackage?.entrypoint?.interpreter || "");
  const capabilities = Array.isArray(runtimePackage?.capabilities)
    ? runtimePackage.capabilities.map(String)
    : [];
  const browserSession = normalizeAgentSkillBrowserSession(
    runtimePackage?.browserSession,
    capabilities,
  );
  const files = runtimePackage?.files;

  if (runtimePackage?.format !== AGENT_SKILL_PACKAGE_FORMAT) {
    throw new Error("Runtime package использует неподдерживаемый format.");
  }
  if (!SKILL_ID_PATTERN.test(skillId)) {
    throw new Error("Runtime package содержит некорректный skill id.");
  }
  if (expectedSkillId && skillId !== expectedSkillId) {
    throw new Error(
      `Runtime package принадлежит навыку ${skillId}, а ожидался ${expectedSkillId}.`,
    );
  }
  if (!STABLE_VERSION_PATTERN.test(runtimeVersion)) {
    throw new Error("Runtime package version должна использовать формат X.Y.Z.");
  }
  if (capabilities.includes(ACCOUNT_CAPABILITY) &&
      (!capabilities.includes('local-session') || capabilities.includes('secret-checkout'))) {
    throw new Error('Личные аккаунты требуют local-session и не объединяются с company secret checkout.');
  }
  if (!["node", "python", "executable"].includes(interpreter)) {
    throw new Error("Runtime package содержит неподдерживаемый interpreter.");
  }
  if (
    capabilities.length !== new Set(capabilities).size
    || capabilities.some(
      (capability) => !AGENT_SKILL_ALLOWED_CAPABILITIES.has(capability),
    )
  ) {
    throw new Error("Runtime package содержит неизвестные или повторяющиеся capabilities.");
  }
  if (
    !Array.isArray(files)
    || files.length === 0
    || files.length > AGENT_SKILL_MAX_FILE_COUNT
  ) {
    throw new Error(
      `Runtime package должен содержать от 1 до ${AGENT_SKILL_MAX_FILE_COUNT} файлов.`,
    );
  }

  const seenPaths = new Set();
  const portableSeenPaths = new Set();
  const parsedFiles = [];
  let decodedFileBytes = 0;

  for (const file of files) {
    const filePath = normalizeAgentSkillPackagePath(file?.path);
    const mode = Number(file?.mode);

    const portablePath = filePath.toLocaleLowerCase("en-US");

    if (seenPaths.has(filePath) || portableSeenPaths.has(portablePath)) {
      throw new Error(`Runtime package повторяет или регистронно конфликтует с путём ${filePath}.`);
    }
    if (mode !== 0o644 && mode !== 0o755) {
      throw new Error(`Runtime package использует небезопасный mode для ${filePath}.`);
    }
    if (!SHA256_PATTERN.test(String(file?.sha256 || ""))) {
      throw new Error(`Runtime package содержит некорректный SHA-256 для ${filePath}.`);
    }

    const bytes = decodeCanonicalBase64(
      file?.contentBase64,
      `Runtime package file ${filePath}`,
    );
    decodedFileBytes += bytes.byteLength;

    if (decodedFileBytes > AGENT_SKILL_MAX_DECODED_FILE_BYTES) {
      throw new Error(
        `Runtime package files превышают ${AGENT_SKILL_MAX_DECODED_FILE_BYTES} байт.`,
      );
    }

    const actualSha256 = crypto.createHash("sha256").update(bytes).digest("hex");

    if (actualSha256 !== file.sha256) {
      throw new Error(`Runtime package file ${filePath} не прошёл SHA-256 проверку.`);
    }

    seenPaths.add(filePath);
    portableSeenPaths.add(portablePath);
    parsedFiles.push({
      path: filePath,
      mode,
      sha256: file.sha256,
      bytes,
    });
  }

  if (!seenPaths.has(entrypointPath)) {
    throw new Error(`Entrypoint ${entrypointPath} отсутствует в runtime package.`);
  }
  const entrypointFile = parsedFiles.find((file) => file.path === entrypointPath);
  if (interpreter === "executable" && entrypointFile?.mode !== 0o755) {
    throw new Error(`Executable entrypoint ${entrypointPath} должен иметь mode 0755.`);
  }

  // Validate the signed resource declaration in the SAME parser used by pack,
  // private publication (including local E2EE) and materialization. Backend
  // validation alone cannot inspect an encrypted company's package contents.
  skillResourcePolicy({ files: parsedFiles, capabilities });
  const instructionGuidePaths = readSignedSkillInstructionGuides(parsedFiles, file => file.bytes);
  const secretAccountProfile = readSkillSecretAccountProfile(parsedFiles);
  if (secretAccountProfile && !capabilities.includes(ACCOUNT_CAPABILITY)) {
    throw new Error("A signed Secret account profile requires the account selector capability.");
  }

  return {
    format: AGENT_SKILL_PACKAGE_FORMAT,
    skillId,
    runtimeVersion,
    entrypoint: {
      path: entrypointPath,
      interpreter,
    },
    capabilities,
    browserSession,
    files: parsedFiles,
    ...(instructionGuidePaths ? { instructionGuidePaths } : {}),
    ...(secretAccountProfile ? { secretAccountProfile } : {}),
    packageSha256: crypto.createHash("sha256").update(packageBytes).digest("hex"),
    packageSizeBytes: packageBytes.byteLength,
  };
};

const collectAgentSkillPackageSourceFiles = async (sourceDirectory) => {
  const collectedFiles = [];

  const visit = async (relativeDirectory = "") => {
    const absoluteDirectory = path.join(sourceDirectory, relativeDirectory);
    const entries = await fs.readdir(absoluteDirectory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, "en"));

    for (const entry of entries) {
      // Bytecode/cache files are machine-specific build residue, not runtime
      // source. Reject instead of silently skipping them: an operator sees the
      // dirty source tree and cannot accidentally sign a package that differs
      // by the workstation/Python version used for validation.
      if (
        entry.name === "__pycache__"
        || entry.name === ".DS_Store"
        || /\.(?:pyc|pyo)$/iu.test(entry.name)
      ) {
        throw new Error(
          `Runtime package source содержит generated cache ${entry.name}; очистите --source перед pack.`,
        );
      }
      const relativePath = relativeDirectory
        ? `${relativeDirectory}/${entry.name}`
        : entry.name;
      const normalizedPath = normalizeAgentSkillPackagePath(relativePath);
      const absolutePath = path.join(sourceDirectory, ...normalizedPath.split("/"));
      const fileStat = await fs.lstat(absolutePath);

      if (fileStat.isSymbolicLink()) {
        throw new Error(`Symlink ${normalizedPath} нельзя включать в runtime package.`);
      }
      if (fileStat.isDirectory()) {
        await visit(normalizedPath);
        continue;
      }
      if (!fileStat.isFile()) {
        throw new Error(`Runtime package source ${normalizedPath} не является обычным файлом.`);
      }

      collectedFiles.push({
        path: normalizedPath,
        absolutePath,
        mode: fileStat.mode & 0o111 ? 0o755 : 0o644,
      });

      if (collectedFiles.length > AGENT_SKILL_MAX_FILE_COUNT) {
        throw new Error(
          `Runtime package содержит больше ${AGENT_SKILL_MAX_FILE_COUNT} файлов.`,
        );
      }
    }
  };

  await visit();
  return collectedFiles;
};

export const buildAgentSkillPackage = async ({
  skillId,
  runtimeVersion,
  sourceDirectory,
  entrypointPath,
  interpreter,
  capabilities = [],
  browserSession = null,
}) => {
  if (!SKILL_ID_PATTERN.test(String(skillId || ""))) {
    throw new Error("Параметр --skill должен содержать lowercase kebab-case id.");
  }
  if (!STABLE_VERSION_PATTERN.test(String(runtimeVersion || ""))) {
    throw new Error("Параметр --runtime-version должен использовать формат X.Y.Z.");
  }
  if (!["node", "python", "executable"].includes(interpreter)) {
    throw new Error("Параметр --interpreter должен быть node, python или executable.");
  }

  const normalizedEntrypoint = normalizeAgentSkillPackagePath(entrypointPath);
  const uniqueCapabilities = [...new Set(capabilities.map(String))].sort();

  if (
    uniqueCapabilities.some(
      (capability) => !AGENT_SKILL_ALLOWED_CAPABILITIES.has(capability),
    )
  ) {
    throw new Error("Параметр --capability содержит неподдерживаемое значение.");
  }
  const normalizedBrowserSession = normalizeAgentSkillBrowserSession(
    browserSession,
    uniqueCapabilities,
  );

  const sourceStat = await fs.lstat(sourceDirectory);

  if (!sourceStat.isDirectory() || sourceStat.isSymbolicLink()) {
    throw new Error("Параметр --source должен указывать на обычный каталог.");
  }

  const sourceFiles = await collectAgentSkillPackageSourceFiles(sourceDirectory);

  if (!sourceFiles.some((file) => file.path === normalizedEntrypoint)) {
    throw new Error(`Entrypoint ${normalizedEntrypoint} не найден внутри --source.`);
  }

  const packageFiles = [];
  let decodedFileBytes = 0;

  for (const file of sourceFiles) {
    const bytes = await fs.readFile(file.absolutePath);
    decodedFileBytes += bytes.byteLength;

    if (decodedFileBytes > AGENT_SKILL_MAX_DECODED_FILE_BYTES) {
      throw new Error(
        `Runtime package files превышают ${AGENT_SKILL_MAX_DECODED_FILE_BYTES} байт.`,
      );
    }

    packageFiles.push({
      path: file.path,
      mode: file.mode,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      contentBase64: bytes.toString("base64"),
    });
  }

  const packageBytes = Buffer.from(`${JSON.stringify({
    format: AGENT_SKILL_PACKAGE_FORMAT,
    skill: {
      id: skillId,
      runtimeVersion,
    },
    entrypoint: {
      path: normalizedEntrypoint,
      interpreter,
    },
    capabilities: uniqueCapabilities,
    ...(normalizedBrowserSession
      ? { browserSession: normalizedBrowserSession }
      : {}),
    files: packageFiles,
  })}\n`, "utf8");

  // Один и тот же validator используется для pack и run. Поэтому builder не
  // сможет выпустить пакет, который новый host потом сам отвергнет.
  parseAndValidateAgentSkillPackage(packageBytes, skillId);
  return packageBytes;
};

const readVerifiedSkillRuntimeCache = async (artifact) => {
  const artifactDirectory = path.join(
    SKILL_RUNTIME_CACHE_DIRECTORY,
    artifact.skillId,
    artifact.runtimeVersion,
    artifact.packageSha256,
  );
  const markerPath = path.join(artifactDirectory, ".trelio-verified.json");

  try {
    const markerStat = await fs.lstat(markerPath);

    if (!markerStat.isFile() || markerStat.isSymbolicLink()) {
      return null;
    }

    const marker = JSON.parse(await fs.readFile(markerPath, "utf8"));

    if (
      marker.packageSha256 !== artifact.packageSha256
      || marker.artifactId !== artifact.id
      || marker.runtimeVersion !== artifact.runtimeVersion
    ) {
      return null;
    }

    for (const file of artifact.parsedPackage.files) {
      const absolutePath = path.join(
        artifactDirectory,
        ...file.path.split("/"),
      );
      const fileStat = await fs.lstat(absolutePath);

      if (
        !fileStat.isFile()
        || fileStat.isSymbolicLink()
        || fileStat.size !== file.bytes.byteLength
      ) {
        return null;
      }

      const digest = await hashFile(absolutePath);

      if (digest.sha256 !== file.sha256) {
        return null;
      }
    }

    // Marker mtime является LRU-сигналом для безопасной cache cleanup. Само
    // содержимое marker не меняется, поэтому параллельные запуски одного
    // immutable package не могут повредить metadata.
    const now = new Date();
    await fs.utimes(markerPath, now, now).catch(() => undefined);
    return artifactDirectory;
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
};

/** Verify cache bytes on every invocation. Never let a marker, symlink or
 * large local file stand in for the signed package. The fixed-size fd read is
 * bounded even if another process grows the file after fstat. Missing/corrupt
 * cache is only a miss; it grants neither admission nor a retry of execution. */
export const readCachedAgentSkillRuntime = async (artifact) => {
  if (artifact.contentProtection === "company_e2ee_v1") return null;
  if (!Number.isSafeInteger(artifact.packageSizeBytes) || artifact.packageSizeBytes < 1
    || artifact.packageSizeBytes > AGENT_SKILL_MAX_PACKAGE_BYTES) return null;
  const candidate = path.join(SKILL_RUNTIME_CACHE_DIRECTORY, artifact.skillId,
    artifact.runtimeVersion, artifact.packageSha256, ".trelio-package.json");
  let handle, bytes;
  try {
    const before = await fs.lstat(candidate);
    if (!before.isFile() || before.isSymbolicLink() || before.size !== artifact.packageSizeBytes) return null;
    handle = await fs.open(candidate, fsConstants.O_RDONLY
      | (process.platform === "win32" ? 0 : (fsConstants.O_NOFOLLOW || 0)));
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size !== artifact.packageSizeBytes
      || opened.dev !== before.dev || opened.ino !== before.ino) return null;
    bytes = Buffer.alloc(artifact.packageSizeBytes);
    let offset = 0;
    while (offset < bytes.length) {
      const read = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!read.bytesRead) return null;
      offset += read.bytesRead;
    }
    const tail = Buffer.alloc(1);
    if ((await handle.read(tail, 0, 1, offset)).bytesRead
      || crypto.createHash("sha256").update(bytes).digest("hex") !== artifact.packageSha256) return null;
    verifyAgentSkillPackageSignature(bytes, artifact);
    artifact.parsedPackage = parseAndValidateAgentSkillPackage(bytes, artifact.skillId);
    if (artifact.parsedPackage.runtimeVersion !== artifact.runtimeVersion) return null;
    return await readVerifiedSkillRuntimeCache(artifact);
  } catch {
    // The subsequent live download repeats all package and signature checks.
    // No cache error message/private path crosses the source boundary.
    return null;
  } finally {
    bytes?.fill(0);
    await handle?.close();
  }
};

/** Common materializer, not admission. Human callers refresh their cached
 * admission before calling this on a miss; source callers resolve every poll.
 * The request remains inside the current fixed HTTP profile, including its
 * original deadline and exact package destination. */
export const materializeResolvedAgentSkillRuntime = async ({ origin, token, resolution,
  companyEncryption = null, requestOptions = {} }) => {
  const artifact = { ...resolution.artifact };
  const cachedDirectory = await readCachedAgentSkillRuntime(artifact);
  if (cachedDirectory) return { runtimeDirectory: cachedDirectory, cacheHit: true, artifact };
  const result = await downloadAndMaterializeAgentSkillRuntime({ origin, token,
    packageUrl: resolution.packageUrl, artifact, companyEncryption, requestOptions });
  return { ...result, artifact };
};

const verifyAgentSkillPackageSignature = (packageBytes, artifact) => {
  const publicKeyBytes = decodeCanonicalBase64(
    artifact.signingPublicKeySpki,
    "Signing public key",
  );
  const signatureBytes = decodeCanonicalBase64(
    artifact.packageSignature,
    "Runtime package signature",
  );

  const verified = crypto.verify(
    null,
    packageBytes,
    {
      key: publicKeyBytes,
      format: "der",
      type: "spki",
    },
    signatureBytes,
  );

  if (!verified) {
    throw new Error("Runtime package не прошёл Ed25519 signature verification.");
  }
};

const assertEncryptedAgentSkillRuntimeBinding = ({ opened, artifact, companyEncryption }) => {
  const writerId = opened.header?.writerIdentityId;

  if (
    opened.header?.aad?.companyId !== companyEncryption.runtime.company.id
    || opened.header?.aad?.scopeId !== companyEncryption.runtime.scope.id
    || opened.header?.aad?.scopeEpoch !== companyEncryption.runtime.scope.epoch
    || opened.header?.aad?.entityType !== "file.agent_skill_runtime_artifacts"
    || opened.header?.aad?.entityId !== artifact.encryptedManifestEntityId
    || opened.header?.aad?.purpose !== "file"
    // Fresh agent publications carry the authorized bridge-device UUID. A
    // legacy package encrypted by the migration worker has an explicit null
    // writer and remains company-unverified behind the same local consent.
    || (writerId !== null && !UUID_PATTERN.test(String(writerId || "")))
    || opened.mimeType !== "application/vnd.trelio.agent-skill-package+json"
  ) {
    throw new Error("Encrypted runtime package не совпадает с company/scope/manifest binding.");
  }
};

const decryptEncryptedAgentSkillRuntimePackage = async ({
  packageBytes,
  artifact,
  companyEncryption,
}) => {
  if (!companyEncryption) {
    throw new Error("Для зашифрованного runtime package отсутствует локальный company key.");
  }
  const temporaryDirectory = await fs.mkdtemp(path.join(
    os.tmpdir(),
    "trelio-runtime-decrypt-",
  ));
  const encryptedPath = path.join(temporaryDirectory, "runtime.skillpkg.e2ee");
  const plaintextPath = path.join(temporaryDirectory, "runtime.skillpkg");

  try {
    await fs.writeFile(encryptedPath, packageBytes, { flag: "wx", mode: 0o600 });
    const opened = await decryptFileFromCompanyContainer({
      sourcePath: encryptedPath,
      destinationPath: plaintextPath,
      scopePrivateKey: companyEncryption.scopePrivateEncryptionKey.privateKey,
      scopePrivateJwk: companyEncryption.scopePrivateEncryptionKey.privateJwk,
      expectedCiphertextSha256: artifact.packageSha256,
    });
    assertEncryptedAgentSkillRuntimeBinding({ opened, artifact, companyEncryption });
    return await fs.readFile(plaintextPath);
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
};

export const inspectEncryptedAgentSkillRuntimeForConsent = async ({
  origin,
  token,
  packageUrl,
  artifact,
  companyEncryption,
  humanInputCommandId = null,
  inspectHumanInputCommands = false,
  secretCommandId = null,
  inspectSecretCommands = false,
}) => {
  const response = await request(origin, token, packageUrl);
  const encryptedPackageBytes = await readBoundedResponseBuffer(
    response,
    AGENT_SKILL_MAX_ENCRYPTED_PACKAGE_BYTES,
    "Зашифрованный runtime package",
  );
  let plaintextPackageBytes = null;
  let parsedPackage = null;

  try {
    if (
      encryptedPackageBytes.byteLength !== artifact.packageSizeBytes
      || crypto.createHash("sha256").update(encryptedPackageBytes).digest("hex")
        !== artifact.packageSha256
    ) {
      throw new Error("Загруженный runtime package не совпадает с consent metadata.");
    }
    verifyAgentSkillPackageSignature(encryptedPackageBytes, artifact);
    // The SAME signature/manifest inspector also selects a public signed
    // human-input declaration. Private bytes still require the exact existing
    // TRELIOE1 recipient; this branch never guesses or falls back from E2EE.
    if (artifact.contentProtection === "plain") plaintextPackageBytes = Buffer.from(encryptedPackageBytes);
    else if (artifact.contentProtection === "company_e2ee_v1") plaintextPackageBytes = await decryptEncryptedAgentSkillRuntimePackage({
      packageBytes: encryptedPackageBytes, artifact, companyEncryption,
    });
    else throw new Error("Unknown skill content protection.");
    parsedPackage = parseAndValidateAgentSkillPackage(
      plaintextPackageBytes,
      artifact.skillId,
    );
    const parsedManifest = {
      format: AGENT_SKILL_PACKAGE_FORMAT,
      skill: {
        id: parsedPackage.skillId,
        runtimeVersion: parsedPackage.runtimeVersion,
      },
      entrypoint: parsedPackage.entrypoint,
      capabilities: [...parsedPackage.capabilities].sort(),
      ...(parsedPackage.browserSession
        ? { browserSession: parsedPackage.browserSession }
        : {}),
      files: parsedPackage.files.map((file) => ({
        path: file.path,
        mode: file.mode,
        sha256: file.sha256,
        sizeBytes: file.bytes.byteLength,
      })),
    };

    if (
      parsedPackage.runtimeVersion !== artifact.runtimeVersion
      || canonicalJson(parsedManifest) !== canonicalJson(artifact.manifest)
    ) {
      throw new Error(
        "Расшифрованный runtime package не совпадает с локально расшифрованным manifest.",
      );
    }

    return {
      capabilities: [...parsedPackage.capabilities].sort(),
      packageSizeBytes: parsedPackage.packageSizeBytes,
      ...(secretCommandId===null?{}:{secretCommand:readSkillSecretSetupCommands(parsedPackage).find(command=>command.id===secretCommandId)??null}),
      ...(inspectSecretCommands?{secretCommands:readSkillSecretSetupCommands(parsedPackage)}:{}),
      ...(humanInputCommandId === null ? {} : { humanInputCommand: readSkillHumanInputSetupCommand(parsedPackage, humanInputCommandId) }),
      ...(inspectHumanInputCommands ? { humanInputCommands: readSkillHumanInputSetupCommands(parsedPackage) } : {}),
    };
  } finally {
    encryptedPackageBytes.fill(0);
    plaintextPackageBytes?.fill(0);
    for (const file of parsedPackage?.files ?? []) {
      file.bytes.fill(0);
    }
  }
};

const downloadAndMaterializeAgentSkillRuntime = async ({
  origin,
  token,
  packageUrl,
  artifact,
  companyEncryption = null,
  requestOptions = {},
}) => {
  const response = await request(origin, token, packageUrl, requestOptions);
  let packageBytes = await readBoundedResponseBuffer(
    response,
    artifact.contentProtection === "company_e2ee_v1"
      ? AGENT_SKILL_MAX_ENCRYPTED_PACKAGE_BYTES
      : AGENT_SKILL_MAX_PACKAGE_BYTES,
    "Runtime package",
  );

  if (
    packageBytes.byteLength !== artifact.packageSizeBytes
    || crypto.createHash("sha256").update(packageBytes).digest("hex")
      !== artifact.packageSha256
  ) {
    throw new Error("Загруженный runtime package не совпадает с resolve metadata.");
  }

  verifyAgentSkillPackageSignature(packageBytes, artifact);
  if (artifact.contentProtection === "company_e2ee_v1") {
    const encryptedPackageBytes = packageBytes;
    try {
      packageBytes = await decryptEncryptedAgentSkillRuntimePackage({
        packageBytes: encryptedPackageBytes,
        artifact,
        companyEncryption,
      });
    } finally {
      encryptedPackageBytes.fill(0);
    }
  }

  artifact.parsedPackage = parseAndValidateAgentSkillPackage(packageBytes, artifact.skillId);

  if (artifact.contentProtection === "company_e2ee_v1") {
    const parsedManifest = {
      format: AGENT_SKILL_PACKAGE_FORMAT,
      skill: {
        id: artifact.parsedPackage.skillId,
        runtimeVersion: artifact.parsedPackage.runtimeVersion,
      },
      entrypoint: artifact.parsedPackage.entrypoint,
      capabilities: [...artifact.parsedPackage.capabilities].sort(),
      ...(artifact.parsedPackage.browserSession
        ? { browserSession: artifact.parsedPackage.browserSession }
        : {}),
      files: artifact.parsedPackage.files.map((file) => ({
        path: file.path,
        mode: file.mode,
        sha256: file.sha256,
        sizeBytes: file.bytes.byteLength,
      })),
    };
    if (canonicalJson(parsedManifest) !== canonicalJson(artifact.manifest)) {
      throw new Error(
        "Расшифрованный runtime package не совпадает с локально расшифрованным manifest.",
      );
    }
    // Cache identity is content-addressed by locally verified plaintext. The
    // transport digest and signature were checked immediately above and every
    // encrypted run repeats that live ciphertext check before reusing cache.
    artifact.packageSha256 = artifact.parsedPackage.packageSha256;
    artifact.packageSizeBytes = artifact.parsedPackage.packageSizeBytes;
  }

  if (
    artifact.parsedPackage.runtimeVersion !== artifact.runtimeVersion
    || artifact.parsedPackage.packageSha256 !== artifact.packageSha256
  ) {
    throw new Error("Runtime package metadata не совпадает с подписанным содержимым.");
  }

  const existingDirectory = await readVerifiedSkillRuntimeCache(artifact);

  if (existingDirectory) {
    return { runtimeDirectory: existingDirectory, cacheHit: true };
  }

  const artifactParent = path.join(
    SKILL_RUNTIME_CACHE_DIRECTORY,
    artifact.skillId,
    artifact.runtimeVersion,
  );
  const targetDirectory = path.join(artifactParent, artifact.packageSha256);
  const temporaryDirectory = path.join(
    artifactParent,
    `.${artifact.packageSha256}.materialize-${crypto.randomUUID()}`,
  );
  await fs.mkdir(artifactParent, { recursive: true, mode: 0o700 });

  try {
    await fs.mkdir(temporaryDirectory, { mode: 0o700 });

    for (const file of artifact.parsedPackage.files) {
      const destination = path.join(
        temporaryDirectory,
        ...file.path.split("/"),
      );
      await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
      await fs.writeFile(destination, file.bytes, {
        flag: "wx",
        mode: file.mode,
      });
      await fs.chmod(destination, file.mode);
    }

    // Сохраняем exact подписанный envelope для проверки каждого будущего
    // cache hit. Это не исполняемый дополнительный файл и он никогда не
    // материализуется в workspace.
    await fs.writeFile(
      path.join(temporaryDirectory, ".trelio-package.json"),
      packageBytes,
      { flag: "wx", mode: 0o600 },
    );

    await fs.writeFile(
      path.join(temporaryDirectory, ".trelio-verified.json"),
      `${JSON.stringify({
        artifactId: artifact.id,
        skillId: artifact.skillId,
        runtimeVersion: artifact.runtimeVersion,
        packageSha256: artifact.packageSha256,
        verifiedAt: new Date().toISOString(),
      }, null, 2)}\n`,
      { flag: "wx", mode: 0o600 },
    );

    // Повреждённый cache никогда не чинится поверх существующих файлов:
    // удаляем exact digest-directory и публикуем полностью проверенный snapshot
    // одним rename.
    await fs.rm(targetDirectory, { recursive: true, force: true });
    await fs.rename(temporaryDirectory, targetDirectory);
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true })
      .catch(() => undefined);
  }

  const verifiedDirectory = await readVerifiedSkillRuntimeCache(artifact);

  if (!verifiedDirectory) {
    throw new Error("Runtime package не прошёл проверку после materialization.");
  }

  return { runtimeDirectory: verifiedDirectory, cacheHit: false };
};

export const normalizeResolvedSkillRuntimeArtifact = (
  payload,
  { allowPendingEncryptedConsent = false, transportProfile = "human" } = {},
) => {
  // An internal closed transport selector reuses the exact artifact validator.
  // It is never a caller-supplied origin/prefix or a permission grant. Source
  // requests still pass the device-only HTTP profile at each actual download.
  if (!["human", "assistant_source"].includes(transportProfile)) {
    throw new Error("Unknown skill runtime transport profile.");
  }
  const packagePrefix = transportProfile === "assistant_source"
    ? "/api/digital-assistants/runtime/source-skills/package?"
    : "/api/agent-skills/runtime/package?";
  const artifact = payload?.artifact;
  const contentProtection = artifact?.contentProtection ?? "plain";
  const encryptedRuntime = contentProtection === "company_e2ee_v1";
  // Trust is an admission decision, not optional compatibility metadata. A
  // missing object must fail closed: otherwise a response produced by an old
  // or incomplete backend would silently promote arbitrary code to
  // `platform_verified` on the local device.
  const trust = payload?.trust;
  // `localIdentity` is independent from a company connection starting with
  // host v1.6.17. A browser-only runtime still needs the stable member scope
  // for private local preferences even though it receives no connection ID or
  // company config. The nullish fallback keeps compatibility with older
  // connection-free runtime responses that omitted identity altogether.
  const localIdentity = payload?.localIdentity ?? null;
  const companyConnection = payload?.companyConnection ?? null;
  const connectionConfigJson = companyConnection === null
    ? null
    : JSON.stringify(companyConnection?.config);

  if (
    !UUID_PATTERN.test(String(payload?.releaseId || ""))
    || !["plain", "company_e2ee_v1"].includes(contentProtection)
    || !UUID_PATTERN.test(String(artifact?.id || ""))
    || !SKILL_ID_PATTERN.test(String(artifact?.skillId || ""))
    || !STABLE_VERSION_PATTERN.test(String(artifact?.runtimeVersion || ""))
    || artifact?.packageFormat !== (
      encryptedRuntime
        ? AGENT_SKILL_ENCRYPTED_PACKAGE_FORMAT
        : AGENT_SKILL_PACKAGE_FORMAT
    )
    || !SHA256_PATTERN.test(String(artifact?.packageSha256 || ""))
    || !Number.isSafeInteger(artifact?.packageSizeBytes)
    || artifact.packageSizeBytes <= 0
    || artifact.packageSizeBytes > (
      encryptedRuntime
        ? AGENT_SKILL_MAX_ENCRYPTED_PACKAGE_BYTES
        : AGENT_SKILL_MAX_PACKAGE_BYTES
    )
    || typeof artifact?.packageSignature !== "string"
    || !AGENT_SKILL_SIGNING_KEY_ID_PATTERN.test(String(artifact?.signingKeyId || ""))
    || typeof artifact?.signingPublicKeySpki !== "string"
    || !STABLE_VERSION_PATTERN.test(String(artifact?.minimumHostVersion || ""))
    || typeof payload?.packageUrl !== "string"
    || !payload.packageUrl.startsWith(packagePrefix)
    || !["platform_verified", "company_unverified"].includes(trust?.level)
    || !["platform_verified", "company_unverified"].includes(trust?.artifactLevel)
    || (
      encryptedRuntime
      && (
        payload.company?.id !== localIdentity?.companyId
        || typeof payload.company?.slug !== "string"
        || !payload.company.slug
        || typeof payload.company?.name !== "string"
        || !UUID_PATTERN.test(String(payload.encryptedManifestEntityId || ""))
      )
    )
    || typeof trust?.requiresDeviceConsent !== "boolean"
    || (
      trust?.consentId !== null
      && !UUID_PATTERN.test(String(trust?.consentId || ""))
    )
    || (
      trust?.level === "company_unverified"
      && (
        !trust.requiresDeviceConsent
        || (
          !UUID_PATTERN.test(String(trust.consentId || ""))
          && !(
            encryptedRuntime
            && allowPendingEncryptedConsent
            && trust.consentId === null
            && payload?.consentChallenge
            && typeof payload.consentChallenge === "object"
          )
        )
      )
    )
    || (
      trust?.level === "platform_verified"
      && (
        // A platform-verified publication may never downgrade to bytes whose
        // artifact provenance is only company-unverified. The reverse pairing
        // is valid when a company republishes previously verified bytes: the
        // publication itself still requires a fresh exact device consent.
        trust.artifactLevel !== "platform_verified"
        || trust.requiresDeviceConsent
        || trust.consentId !== null
      )
    )
    || (
      localIdentity !== null
      && (
        !UUID_PATTERN.test(String(localIdentity?.companyId || ""))
        || !UUID_PATTERN.test(String(localIdentity?.memberId || ""))
        || !SKILL_ID_PATTERN.test(String(localIdentity?.skillId || ""))
        || (
          localIdentity?.connectionId !== null
          && !UUID_PATTERN.test(String(localIdentity?.connectionId || ""))
        )
        || (
          localIdentity?.projectId !== null
          && !UUID_PATTERN.test(String(localIdentity?.projectId || ""))
        )
      )
    )
    || (
      companyConnection !== null
      && (
        !UUID_PATTERN.test(String(companyConnection?.id || ""))
        || !["configured", "needs_secret", "disabled"].includes(companyConnection?.status)
        || typeof companyConnection?.configured !== "boolean"
        || !companyConnection?.config
        || typeof companyConnection.config !== "object"
        || Array.isArray(companyConnection.config)
        || typeof connectionConfigJson !== "string"
        || Buffer.byteLength(connectionConfigJson, "utf8") > 64 * 1024
        || !Array.isArray(companyConnection?.secretBindings)
        || companyConnection.secretBindings.length > 16
        || companyConnection.secretBindings.some((binding) => (
          typeof binding?.key !== "string"
          || !/^[a-z][a-z0-9_]{0,63}$/u.test(binding.key)
          || typeof binding?.status !== "string"
          || typeof binding?.hasValue !== "boolean"
        ))
      )
    )
    || (companyConnection !== null && localIdentity === null)
    || (
      companyConnection === null
      && localIdentity !== null
      && localIdentity.connectionId !== null
    )
    || (
      companyConnection !== null
      && (
        localIdentity.skillId !== artifact?.skillId
        || localIdentity.connectionId !== companyConnection?.id
      )
    )
    || (
      localIdentity !== null
      && localIdentity.skillId !== artifact?.skillId
    )
  ) {
    throw new Error("Trelio вернул некорректную runtime resolution.");
  }

  return {
    releaseId: payload.releaseId,
    company: payload.company ?? null,
    packageUrl: payload.packageUrl,
    localIdentity,
    companyConnection: companyConnection === null
      ? null
      : {
          id: companyConnection.id,
          status: companyConnection.status,
          configured: companyConnection.configured,
          config: companyConnection.config,
          secretBindings: companyConnection.secretBindings.map((binding) => ({
            key: binding.key,
            status: binding.status,
            hasValue: binding.hasValue,
          })),
        },
    trust: {
      level: trust.level,
      artifactLevel: trust.artifactLevel,
      requiresDeviceConsent: trust.requiresDeviceConsent,
      consentId: trust.consentId,
    },
    artifact: {
      id: artifact.id,
      skillId: artifact.skillId,
      runtimeVersion: artifact.runtimeVersion,
      packageFormat: artifact.packageFormat,
      packageSha256: artifact.packageSha256,
      packageSizeBytes: artifact.packageSizeBytes,
      packageSignature: artifact.packageSignature,
      signingKeyId: String(artifact.signingKeyId || ""),
      signingPublicKeySpki: artifact.signingPublicKeySpki,
      manifest: artifact.manifest,
      minimumHostVersion: String(artifact.minimumHostVersion || ""),
      contentProtection,
      encryptedManifestEntityId: encryptedRuntime
        ? payload.encryptedManifestEntityId
        : null,
      parsedPackage: null,
    },
  };
};

// A runtime that passed signature, digest and (when required) device-consent
// gates may execute, but the shell/workspace that launches the plugin is not a
// trusted source of process configuration. In particular,
// dynamic-loader hooks (LD_PRELOAD/DYLD_*), NODE_OPTIONS/PYTHONPATH and ambient
// credentials can act before the materialized runtime has a chance to sanitize
// itself. Pass only the small set of OS/runtime-location values that an Agent
// Skill may legitimately need. Connection identity is added separately below
// from the fresh server resolution and therefore is intentionally absent here.
const AGENT_SKILL_INHERITED_ENVIRONMENT_KEYS = new Set([
  "ALL_PROXY",
  "APPDATA",
  "COLORTERM",
  "COMSPEC",
  "CODEX_HOME",
  // Signed provider runtimes may resolve explanatory OS-prompt text from the
  // current Codex thread. The UUID grants no Trelio or provider authority;
  // consumers must still verify the exact ID returned by Codex metadata.
  "CODEX_THREAD_ID",
  // Linux headed login needs the existing desktop-session endpoints. They do
  // not alter the Node/Python loader before runtime start, unlike the omitted
  // LD_*/DYLD_*/interpreter-hook variables.
  "DBUS_SESSION_BUS_ADDRESS",
  "DISPLAY",
  "FORCE_COLOR",
  "HOME",
  "HOMEDRIVE",
  "HOMEPATH",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "LANG",
  "LANGUAGE",
  "LOCALAPPDATA",
  "LOGNAME",
  "NO_COLOR",
  "NO_PROXY",
  "PATH",
  "PATHEXT",
  "PROGRAMDATA",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "PROGRAMW6432",
  "SYSTEMROOT",
  "TEMP",
  "TERM",
  "TMP",
  "TMPDIR",
  "TRELIO_CACHE_HOME",
  "TRELIO_CONFIG_HOME",
  "TRELIO_ORIGIN",
  "TZ",
  "USER",
  "USERNAME",
  "USERPROFILE",
  "WAYLAND_DISPLAY",
  "WINDIR",
  "XAUTHORITY",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_RUNTIME_DIR",
  "XDG_STATE_HOME",
]);

const normalizedWindowsInstallationRoot = (value, expectedBasename) => {
  const candidate = path.win32.normalize(String(value || ""));
  if (
    !path.win32.isAbsolute(candidate)
    || !/^[A-Za-z]:[\\/]/u.test(candidate)
    || candidate.startsWith("\\\\")
    || path.win32.basename(candidate).toLocaleLowerCase("en-US")
      !== expectedBasename.toLocaleLowerCase("en-US")
    || path.win32.dirname(candidate).toLocaleLowerCase("en-US")
      !== path.win32.parse(candidate).root.toLocaleLowerCase("en-US")
  ) {
    return null;
  }
  return candidate;
};

/**
 * Never let a workspace-prepended PATH choose an interpreter or shebang
 * helper. The host's own absolute Node directory remains available (important
 * for nvm/asdf installations), followed only by conventional OS-managed
 * executable roots. A runtime that needs another executable must carry
 * it in its package and declare the `executable` interpreter explicitly.
 */
export const buildAgentSkillRuntimePath = (environment = process.env) => {
  const directories = [path.dirname(process.execPath)];

  if (process.platform === "win32") {
    const systemRoot = normalizedWindowsInstallationRoot(
      environment.SYSTEMROOT || environment.SystemRoot || environment.WINDIR,
      "Windows",
    );
    if (systemRoot) {
      directories.push(
        path.win32.join(systemRoot, "System32"),
        systemRoot,
        path.win32.join(systemRoot, "System32", "Wbem"),
        path.win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0"),
      );
    }
  } else {
    directories.push(
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
      "/run/current-system/sw/bin",
      "/nix/var/nix/profiles/default/bin",
    );
  }

  const seen = new Set();
  return directories
    .filter((directory) => {
      const normalized = process.platform === "win32"
        ? directory.toLocaleLowerCase("en-US")
        : directory;
      if (!path.isAbsolute(directory) || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    })
    .join(path.delimiter);
};

export const sanitizeAgentSkillInheritedEnvironment = (inheritedEnvironment = process.env) => {
  const sanitized = {};

  for (const [key, value] of Object.entries(inheritedEnvironment || {})) {
    const normalizedKey = key.toUpperCase();
    const isLocale = normalizedKey.startsWith("LC_");
    const isExplicitlyAllowed = AGENT_SKILL_INHERITED_ENVIRONMENT_KEYS.has(normalizedKey);
    const isLowercaseProxy = [
      "all_proxy",
      "http_proxy",
      "https_proxy",
      "no_proxy",
    ].includes(key);

    // PATH/PATHEXT are reconstructed below. Do not leave a differently-cased
    // duplicate that Windows spawn could choose ahead of the safe value.
    if (
      ["PATH", "PATHEXT"].includes(normalizedKey)
      || (!isLocale && !isExplicitlyAllowed && !isLowercaseProxy)
      || value === undefined
    ) {
      continue;
    }

    // Keep the original spelling. Unix proxy consumers may distinguish lower
    // and upper case; Windows receives the same process.env spelling that the
    // trusted host already had. No unlisted variable survives this boundary.
    sanitized[key] = String(value);
  }

  // PATH and Python startup flags are host-authored values, never inherited
  // policy. `-I` is also used for declared Python runtimes below; these flags
  // protect executable/shebang packages that invoke Python themselves.
  sanitized.PATH = buildAgentSkillRuntimePath(inheritedEnvironment);
  sanitized.PYTHONNOUSERSITE = "1";
  sanitized.PYTHONSAFEPATH = "1";
  sanitized.PYTHONDONTWRITEBYTECODE = "1";
  if (process.platform === "win32") {
    sanitized.PATHEXT = ".COM;.EXE;.BAT;.CMD";
  }

  return sanitized;
};

// Windows environment names are case-insensitive, including when an explicit
// environment object has been copied out of process.env for a child process.
const windowsPythonEnvironmentValue = (environment, name) => {
  const key = Object.keys(environment).find((value) => value.toUpperCase() === name);
  return key ? environment[key] : undefined;
};

export const buildPythonInvocationCandidates = ({
  environment = process.env,
  platform = process.platform,
  homeDirectory = os.userInfo().homedir,
} = {}) => {
  if (platform !== "win32") {
    return [
      "/opt/homebrew/bin/python3",
      "/usr/local/bin/python3",
      "/usr/bin/python3",
      "/bin/python3",
      "/run/current-system/sw/bin/python3",
      "/nix/var/nix/profiles/default/bin/python3",
    ].map((executable) => ({ executable, argsPrefix: [] }));
  }

  const candidates = [];
  const versions = ["314", "313", "312", "311", "310"];
  for (const [value, basename] of [
    [windowsPythonEnvironmentValue(environment, "PROGRAMFILES"), "Program Files"],
    [windowsPythonEnvironmentValue(environment, "PROGRAMFILES(X86)"), "Program Files (x86)"],
  ]) {
    const root = normalizedWindowsInstallationRoot(value, basename);
    if (!root) continue;
    for (const version of versions) {
      // Keep the existing compact layout and also accept the spaced layout
      // documented by the official all-users installer. Neither uses PATH.
      for (const directory of [`Python${version}`, `Python 3.${version.slice(1)}`]) {
        candidates.push({
          executable: path.win32.join(root, directory, "python.exe"),
          argsPrefix: [],
        });
      }
    }
  }

  // The default python.org installer is per-user and does not require admin
  // rights. Derive its fixed root from the host's current account, never from
  // a workspace-provided PATH, LOCALAPPDATA or USERPROFILE override. This also
  // works in an already-running desktop process whose PATH has not refreshed.
  const userHome = path.win32.normalize(String(homeDirectory || ""));
  if (/^[A-Za-z]:[\\/]/u.test(userHome) && path.win32.isAbsolute(userHome)) {
    const userPythonRoot = path.win32.join(userHome, "AppData", "Local", "Programs", "Python");
    for (const version of versions) {
      for (const suffix of ["", "-32", "-64", "-arm64"]) {
        const installationRoot = path.win32.join(userPythonRoot, `Python${version}${suffix}`);
        candidates.push({
          executable: path.win32.join(installationRoot, "python.exe"),
          argsPrefix: [],
          // A junction/symlink must not turn the new user-root candidate into
          // an arbitrary interpreter elsewhere on the machine.
          installationRoot,
        });
      }
    }
  }
  const systemRoot = normalizedWindowsInstallationRoot(
    windowsPythonEnvironmentValue(environment, "SYSTEMROOT")
      || windowsPythonEnvironmentValue(environment, "WINDIR"),
    "Windows",
  );
  if (systemRoot) {
    candidates.push({
      executable: path.win32.join(systemRoot, "py.exe"),
      argsPrefix: ["-3"],
    });
  }
  return candidates;
};

const pathOverlaps = (leftPath, rightPath) => {
  return sameLocalPath(leftPath, rightPath)
    || isLocalPathInside(leftPath, rightPath)
    || isLocalPathInside(rightPath, leftPath);
};

/**
 * Resolve Python without consulting ambient PATH, then execute a tiny isolated
 * version probe.  This is a fixed-path and startup-isolation boundary: it
 * excludes workspace/temp/plugin-cache interpreters, PATH first-hit attacks,
 * user-site imports and interpreter hooks.  The local OS account and its
 * installed Node/Python/browser stack remain machine trust roots; this check
 * deliberately does not claim protection from an active process running as
 * that same user.
 */
export const resolveTrustedPythonInvocation = async ({
  runtimeDirectory,
  environment = process.env,
}) => {
  const forbiddenRoots = [
    runtimeDirectory,
    process.cwd(),
    os.tmpdir(),
    LOADED_CODEX_PLUGIN_DIRECTORY,
  ].map((value) => path.resolve(value));
  const probeEnvironment = sanitizeAgentSkillInheritedEnvironment(environment);

  for (const candidate of buildPythonInvocationCandidates({ environment })) {
    if (!path.isAbsolute(candidate.executable)) continue;
    const canonicalExecutable = await fs.realpath(candidate.executable).catch(() => null);
    if (!canonicalExecutable) continue;
    const metadata = await fs.lstat(canonicalExecutable).catch(() => null);
    if (
      !metadata
      || metadata.isSymbolicLink()
      || !metadata.isFile()
      || (process.platform !== "win32" && (metadata.mode & 0o111) === 0)
      || (process.platform !== "win32" && (metadata.mode & 0o022) !== 0)
      || forbiddenRoots.some((root) => pathOverlaps(root, canonicalExecutable))
      || (candidate.installationRoot
        && !isLocalPathInside(candidate.installationRoot, canonicalExecutable))
    ) {
      continue;
    }

    if (process.platform !== "win32") {
      // Reject a path whose canonical ancestor is writable by every local
      // principal. Homebrew commonly keeps its user-owned Cellar group-
      // writable for the local admin group, so that whole installation is an
      // explicit machine trust root rather than a boundary this host can
      // strengthen selectively. The executable itself must still be neither
      // group- nor world-writable above. Walking the canonical path also keeps
      // a later refactor from accepting a symlinked directory after realpath().
      let current = path.dirname(canonicalExecutable);
      let safeAncestorChain = true;
      while (true) {
        const ancestor = await fs.lstat(current).catch(() => null);
        if (
          !ancestor
          || ancestor.isSymbolicLink()
          || !ancestor.isDirectory()
          || (ancestor.mode & 0o002) !== 0
        ) {
          safeAncestorChain = false;
          break;
        }
        const parent = path.dirname(current);
        if (parent === current) break;
        current = parent;
      }
      if (!safeAncestorChain) continue;
    }

    try {
      const { stdout } = await execFileAsync(
        canonicalExecutable,
        [
          ...candidate.argsPrefix,
          "-I",
          "-B",
          "-c",
          "import json,sys;print(json.dumps(list(sys.version_info[:2])))",
        ],
        {
          cwd: path.parse(canonicalExecutable).root,
          env: probeEnvironment,
          encoding: "utf8",
          timeout: 5_000,
          windowsHide: true,
        },
      );
      const version = JSON.parse(String(stdout || "").trim());
      if (
        !Array.isArray(version)
        || version.length !== 2
        || !version.every(Number.isInteger)
        || version[0] !== 3
        || version[1] < 10
      ) {
        continue;
      }
      return {
        executable: canonicalExecutable,
        argsPrefix: candidate.argsPrefix,
        version: `${version[0]}.${version[1]}`,
      };
    } catch {
      // Probe failures are intentionally indistinguishable. Continue only to
      // another fixed canonical candidate, never to ambient PATH discovery.
    }
  }

  // This is a prerequisite failure BEFORE any provider process, not a failed
  // login or an uncertain subprocess outcome. Preserve a closed code across
  // the assistant source boundary without exporting searched paths/probe errors
  // or weakening fixed-root discovery into PATH fallback.
  throw Object.assign(new Error(
    "Не найден подходящий Python 3.10+ в стандартных каталогах вне workspace/temp/plugin cache. Проверьте версию и расположение установленного Python; установка для всех пользователей не обязательна.",
  ), { code: "TRELIO_SKILL_PYTHON_REQUIRED" });
};

const PYTHON_ISOLATED_RUNTIME_BOOTSTRAP = [
  "import runpy,sys",
  "runtime_root,entrypoint,*arguments=sys.argv[1:]",
  "sys.path.insert(0,runtime_root)",
  "sys.argv=[entrypoint,*arguments]",
  "runpy.run_path(entrypoint,run_name='__main__')",
].join(";");

export const buildIsolatedPythonRuntimeArguments = ({
  argsPrefix = [],
  runtimeDirectory,
  entrypointPath,
  runtimeArguments = [],
  utf8Pipes = false,
}) => [
  ...argsPrefix,
  "-I",
  "-B",
  // Windows console and redirected pipes use different encodings. Isolated
  // mode ignores PYTHON* env, so a UTF-8 wire consumer must select this at
  // interpreter startup. Ordinary interactive providers retain their ABI.
  ...(utf8Pipes ? ["-X", "utf8"] : []),
  "-c",
  PYTHON_ISOLATED_RUNTIME_BOOTSTRAP,
  runtimeDirectory,
  entrypointPath,
  ...runtimeArguments,
];

export const buildAgentSkillRuntimeEnvironment = ({
  artifact,
  runtimeDirectory,
  executionContext,
  inheritedEnvironment = process.env,
  grantedEnvironment = {},
  now = Date.now(),
}) => {
  // Эти переменные являются доверенной границей package host. Удаляем
  // одноимённые значения из родительского окружения, чтобы старый shell или
  // вызывающая программа не могли подменить company identity/config. Затем
  // добавляем только данные свежего live resolve для exact release.
  const {
    TRELIO_SKILL_ID: _staleSkillId,
    TRELIO_SKILL_RUNTIME_VERSION: _staleRuntimeVersion,
    TRELIO_SKILL_RUNTIME_ROOT: _staleRuntimeRoot,
    TRELIO_SKILL_RELEASE_ID: _staleReleaseId,
    TRELIO_SKILL_COMPANY_ID: _staleCompanyId,
    TRELIO_SKILL_PROJECT_ID: _staleProjectId,
    TRELIO_SKILL_MEMBER_ID: _staleMemberId,
    TRELIO_SKILL_CONNECTION_ID: _staleConnectionId,
    TRELIO_SKILL_CONNECTION_CONFIG_JSON: _staleConnectionConfig,
    TRELIO_SKILL_RUNTIME_SESSION_ID: _staleSkillSession,
    TRELIO_SKILL_BROWSER_CHAT_OWNER: _staleBrowserChatOwner,
    TRELIO_BROWSER_CONTROLLER_ENABLED: _staleBrowserController,
    TRELIO_BROWSER_CONTROLLER_ORIGIN: _staleBrowserControllerOrigin,
    TRELIO_BROWSER_SESSION_MODULE_URL: _staleBrowserSessionModuleUrl,
    TRELIO_EXECUTION_SESSION_MODULE_URL: _staleExecutionSessionModuleUrl,
    TRELIO_BROWSER_SESSION_POLICY_JSON: _staleBrowserSessionPolicy,
    TRELIO_BROWSER_SESSION_STARTED_AT: _staleBrowserSessionStartedAt,
    TRELIO_BROWSER_SESSION_DEADLINE_AT: _staleBrowserSessionDeadlineAt,
    TRELIO_VISUAL_SESSION_MODULE_URL: _staleVisualSessionModuleUrl,
    TRELIO_SKILL_VISUAL_GUEST_PROFILE: _staleVisualGuestProfile,
    TRELIO_SKILL_VISUAL_ATTACHMENT_DIAGNOSTICS: _staleVisualAttachmentDiagnostics,
    TRELIO_LOCAL_FORM_MODULE_URL: _staleLocalFormModuleUrl,
    TRELIO_LOCAL_FORM_NODE_EXECUTABLE: _staleLocalFormNode,
    TRELIO_BROWSER_MAIL_MODULE_URL: _staleBrowserMailModule,
    ...cleanEnvironment
  } = sanitizeAgentSkillInheritedEnvironment(inheritedEnvironment);
  const connectionConfigJson = executionContext.companyConnection
    ? JSON.stringify(executionContext.companyConnection.config)
    : null;
  // A persistent MCP process has no current per-call CODEX_THREAD_ID, or may
  // retain one from a different chat. Only the current registered hook session
  // may supply it for a session-bound invocation. Missing optional metadata
  // keeps the neutral provider prompt; it never selects another chat.
  if (executionContext.runtimeSessionId) {
    delete cleanEnvironment.CODEX_THREAD_ID;
    const currentChatId = normalizeRuntimeChatId(executionContext.codexThreadId);
    if (currentChatId) {
      cleanEnvironment.CODEX_THREAD_ID = currentChatId;
    }
  }
  // Only the descriptor parsed from the digest- and signature-verified package
  // may enable this capability. Resolve metadata is useful for consent UI but
  // cannot independently grant a browser session to package code.
  const browserSession = artifact.parsedPackage?.browserSession || null;
  const browserSessionStartedAt = Number.isSafeInteger(now) ? now : Date.now();

  const grantedEntries = Object.entries(grantedEnvironment || {});
  if (grantedEntries.length > 1) {
    throw new Error("Agent Secret checkout может передать runtime только одно exact значение.");
  }
  const normalizedGrantedEnvironment = {};
  for (const [key, value] of grantedEntries) {
    const forbiddenGrantedName = (
      AGENT_SKILL_INHERITED_ENVIRONMENT_KEYS.has(key)
      || key.startsWith("LC_")
      || key.startsWith("TRELIO_SKILL_")
      // Generic env checkout cannot manufacture the private file locator
      // reserved for the signed-account branch below.
      || (key === "TRELIO_AGENT_SECRET_ACCOUNT_FILE" && executionContext.secretAccount !== true)
      || /^(?:LD_|DYLD_|_RLD_|LDR_|NODE_|NPM_|PYTHON|OPENSSL_|GIT_|SSH_)/u.test(key)
      || [
        "BASH_ENV",
        "ELECTRON_RUN_AS_NODE",
        "ENV",
        "GCONV_PATH",
        "GLIBC_TUNABLES",
        "JAVA_TOOL_OPTIONS",
        "LIBPATH",
        "LOCPATH",
        "MALLOC_TRACE",
        "NLSPATH",
        "PATH",
        "PATHEXT",
        "PERL5LIB",
        "PERL5OPT",
        "RUBYLIB",
        "RUBYOPT",
        "SHLIB_PATH",
        "SSLKEYLOGFILE",
        "TRELIO_CACHE_HOME",
        "TRELIO_CONFIG_HOME",
        "TRELIO_ORIGIN",
        "TRELIO_LOCAL_FORM_MODULE_URL",
        "TRELIO_LOCAL_FORM_NODE_EXECUTABLE",
        "TRELIO_BROWSER_MAIL_MODULE_URL",
        "TRELIO_BROWSER_CONTROLLER_ENABLED",
        "TRELIO_BROWSER_CONTROLLER_ORIGIN",
        "TRELIO_EXECUTION_SESSION_MODULE_URL",
        "TRELIO_ASSISTANT_SOURCE_HISTORY",
      ].includes(key)
    );
    if (
      !/^[A-Z_][A-Z0-9_]{0,127}$/u.test(key)
      || forbiddenGrantedName
      || typeof value !== "string"
      || value.length < 1
      || Buffer.byteLength(value, "utf8") > 64 * 1024
      || value.includes("\0")
    ) {
      throw new Error("Agent Secret checkout вернул небезопасное runtime env binding.");
    }
    normalizedGrantedEnvironment[key] = value;
  }

  return {
    ...cleanEnvironment,
    // This binding comes only from the host catalogue after company selection.
    // The provider reference is value-free storage metadata, never a credential
    // or a replacement for the live company/member/connection identity below.
    ...(artifact.parsedPackage?.capabilities?.includes(ACCOUNT_CAPABILITY) && executionContext.account
      ? { TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify(executionContext.account) } : {}),
    TRELIO_SKILL_ID: artifact.skillId,
    TRELIO_SKILL_RUNTIME_VERSION: artifact.runtimeVersion,
    TRELIO_SKILL_RUNTIME_ROOT: runtimeDirectory,
    TRELIO_SKILL_RELEASE_ID: executionContext.releaseId,
    ...(artifact.parsedPackage?.capabilities?.includes('local-session')
      ? { TRELIO_EXECUTION_SESSION_MODULE_URL: BROWSER_SESSION_MODULE_URL } : {}),
    ...(executionContext.runtimeSessionId
      ? { TRELIO_SKILL_RUNTIME_SESSION_ID: executionContext.runtimeSessionId } : {}),
    ...(executionContext.browserChatOwner
      ? { TRELIO_SKILL_BROWSER_CHAT_OWNER: executionContext.browserChatOwner } : {}),
    ...(browserControllerEnabled(artifact.parsedPackage)
      ? { TRELIO_BROWSER_CONTROLLER_ENABLED: '1',
          TRELIO_BROWSER_CONTROLLER_ORIGIN: executionContext.origin || DEFAULT_ORIGIN } : {}),
    TRELIO_SKILL_COMPANY_ID: executionContext.companyId,
    ...(executionContext.projectId
      ? { TRELIO_SKILL_PROJECT_ID: executionContext.projectId }
      : {}),
    ...(executionContext.localIdentity
      ? { TRELIO_SKILL_MEMBER_ID: executionContext.localIdentity.memberId }
      : {}),
    // Connection-owned values stay all-or-nothing. A browser-only skill
    // receives member identity but must not see stringified `null` config or a
    // synthetic connection ID that could be mistaken for authority.
    ...(executionContext.companyConnection
      ? {
          TRELIO_SKILL_CONNECTION_ID: executionContext.localIdentity.connectionId,
          TRELIO_SKILL_CONNECTION_CONFIG_JSON: connectionConfigJson,
        }
      : {}),
    TRELIO_LOCAL_FORM_MODULE_URL: import.meta.url,
    // Signed provider callbacks re-enter this same host module. Preserve only
    // its observed namespace, never an inherited arbitrary profile or token.
    ...workspaceBridgeClientEnvironment(),
    TRELIO_LOCAL_FORM_NODE_EXECUTABLE: process.execPath,
    // Public code location only. Private mail/browser admission is checked
    // again by this host bridge against the current bound actor and attempt.
    TRELIO_BROWSER_MAIL_MODULE_URL: new URL('./trelio-browser-session.mjs', import.meta.url).href,
    // HTTP evidence is also available to native-supervised browser adapters
    // without a generic lifecycle descriptor. This grants no lease or policy;
    // inherited module URLs were stripped above and cannot select executable code.
    ...(artifact.parsedPackage?.capabilities?.includes("browser")
      ? {
          TRELIO_BROWSER_SESSION_MODULE_URL: BROWSER_SESSION_MODULE_URL,
          // This path is from the verified host, never inherited environment.
          // The module rechecks protected-snapshot policy and account identity.
          TRELIO_VISUAL_SESSION_MODULE_URL: VISUAL_SESSION_MODULE_URL,
          ...(executionContext.visualGuestProfile === true && !executionContext.account
            && supportsSkillVisualGuestProfile(artifact) ? { TRELIO_SKILL_VISUAL_GUEST_PROFILE: "1" } : {}),
          ...(executionContext.visualAttachmentDiagnostics === true
            ? { TRELIO_SKILL_VISUAL_ATTACHMENT_DIAGNOSTICS: "1" } : {}),
        }
      : {}),
    ...(browserSession
      ? {
          TRELIO_BROWSER_SESSION_MODULE_URL: BROWSER_SESSION_MODULE_URL,
          TRELIO_BROWSER_SESSION_POLICY_JSON: JSON.stringify(browserSession),
          TRELIO_BROWSER_SESSION_STARTED_AT: String(browserSessionStartedAt),
          TRELIO_BROWSER_SESSION_DEADLINE_AT: String(
            browserSessionStartedAt + browserSession.leaseMs,
          ),
        }
      : {}),
    // A server-authorized checkout is not ambient parent environment. It is
    // supplied only by this process's secret-exec -> exact skill-run handoff
    // below, after live release resolution, and cannot override host identity.
    // Whether the opaque grant may authorize a later process is decided and
    // rechecked by backend; this host never caches or broadens that policy.
    ...normalizedGrantedEnvironment,
  };
};

// A verified provider may own one non-clonable SDK/device resource. Queue its
// invocation BEFORE interpreter/credential/native-attempt preparation. The
// original clocks cross the wait, and the ordinary executor rechecks current
// managed authority before its one provider spawn. A failed/unknown operation
// is never retried by this scheduler.
export const runMaterializedAgentSkill = async options => {
  const clock = { wall: Date.now(), monotonic: performance.now() };
  const resource = skillResourcePolicy(options.artifact?.parsedPackage, options.runtimeArguments);
  if (!resource) return runMaterializedAgentSkillUnqueued(options, clock);
  const profile = currentWorkspaceExecutionProfile();
  if (profile && typeof profile.resolveSkillCatalogueDirectory !== 'function') denyWorkspaceExecutionProfile();
  const root = profile ? await profile.resolveSkillCatalogueDirectory(CONFIG_DIRECTORY) : CONFIG_DIRECTORY;
  const context = options.executionContext;
  const scope = resource.scope === 'device' ? ['device'] : context.account?.id
    ? ['account', context.account.id] : ['legacy', context.companyId, context.localIdentity?.memberId, context.localIdentity?.connectionId];
  const key = crypto.createHash('sha256').update(JSON.stringify([context.origin || DEFAULT_ORIGIN, options.artifact.skillId, scope])).digest('hex');
  return withBrowserAccountState(path.join(root, 'skill-execution-resources', key),
    () => runMaterializedAgentSkillUnqueued(options, clock),
    { waitMs: Math.max(1, Math.min(30000, options.timeoutMs ?? 60000)) });
};

const runMaterializedAgentSkillUnqueued = async ({
  artifact,
  runtimeDirectory,
  runtimeArguments,
  executionContext,
  grantedEnvironment = {},
  grantedStdin = null,
  prepareSetupEnvironment = null,
  privateSecretSetup = null,
  captureOutput = false,
  captureExitCode = false,
  captureMode = 'monitor',
  timeoutMs = 60_000,
  signal = null,
}, clock) => {
  // The absolute browser lease covers setup/credential preparation too. A
  // slow owner handoff must consume the same signed budget instead of starting
  // a fresh window only after the setup step returns.
  const runtimeStartedAt = clock.wall;
  const runtimeStartedClock = clock.monotonic;
  // This is an internal consumer of the ordinary verified execution engine,
  // not a tool/argv option or a new admission path. A background caller must
  // first obtain live source authority, verify/materialize the signed package
  // and select a bound account with the same catalogue used by human calls.
  // Monitor cannot borrow a secret checkout, run a setup step or wait for a
  // human prompt on inherited stdin. A provider's command semantics still
  // belong to its reviewed signed implementation, not this string check.
  const taskCapture = captureMode === 'assistant_task';
  const sourceSetupCapture = captureMode === 'assistant_source_setup';
  const taskSetupCapture = captureMode === 'assistant_skill_setup';
  // An explicit owner chat can make separate account and setup decisions.
  // The private local profile independently fences device, owner, scope and
  // one invocation;
  // a model-selected captureMode or an active task profile cannot grant it.
  const interactiveCapture = captureMode === 'assistant_interactive';
  // The SAME signed Secret setup may run in an explicit owner chat. Its value
  // still comes only from the native ACL/audit endpoint and the existing
  // process-only environment filter; successful stdout is never observable.
  const interactiveSecretSetup = interactiveCapture && prepareSetupEnvironment !== null
    ? readSkillSecretSetupCommand(artifact.parsedPackage, runtimeArguments) : null;
  const sourceAckCapture = captureMode === 'assistant_source_ack';
  const sourceIntakeCapture = captureMode === 'assistant_source_intake';
  const sourceReplyCapture = captureMode === 'assistant_source_reply';
  const accountRemovalCapture = captureMode === 'account_removal';
  const profile = currentWorkspaceExecutionProfile();
  const privateSetup = privateSecretSetup !== null;
  // This flag comes only from the verified current pass. Recheck at the last
  // shared executor so a differently composed caller cannot switch capture
  // modes, supply setup grants or turn an ordinary command into a read.
  // Carrying a checkpoint into a later scheduled slot does not reopen the
  // original invocation. Like any reconciliation, the new pass can execute
  // only a command the signed package declares read-only, under current
  // task/account authority and without any setup grant or injected input.
  if (profile?.retiredScheduled && !profile.retiredReconcile
    || profile?.retiredReconcile && (!taskCapture || !captureOutput || privateSetup || prepareSetupEnvironment
    || Object.keys(grantedEnvironment).length || grantedStdin !== null
    || assertAssistantTaskSkillCommand(artifact.parsedPackage,runtimeArguments) !== 'read_only'))
    throw Object.assign(new Error('ASSISTANT_CAPABILITY_UNAVAILABLE'),{code:'ASSISTANT_CAPABILITY_UNAVAILABLE'});
  if(privateSetup && (!taskCapture || profile?.kind!=='digital_assistant'
    || typeof profile.authorizePrivateSkillCheckout!=='function' || typeof prepareSetupEnvironment!=='function'
    || typeof privateSecretSetup.fieldKey!=='string' || typeof privateSecretSetup.environmentVariable!=='string'))
    throw Object.assign(new Error('Private setup requires its exact task profile.'),{code:'ASSISTANT_SECRET_SKILL_COMMAND_DENIED'});
  const interactiveRemoval=accountRemovalCapture&&profile?.kind==='digital_assistant'&&profile.interactiveLocal===true
    &&typeof profile.authorizeAccountRemovalCommand==='function'&&typeof profile.assertInteractiveSkillCurrent==='function';
  if (accountRemovalCapture && (!captureOutput || profile&&!interactiveRemoval || !executionContext.account
    || JSON.stringify(runtimeArguments) !== '["__trelio_account_remove"]' || !supportsSkillAccountRemoval(artifact)))
    throw Object.assign(new Error('ACCOUNT_REMOVAL_UNSUPPORTED'), { code: 'ACCOUNT_REMOVAL_UNSUPPORTED' });
  if (!['monitor','assistant_task','assistant_interactive','assistant_skill_setup','assistant_source_setup','assistant_source_ack','assistant_source_intake','assistant_source_reply','account_removal'].includes(captureMode)
    || taskCapture && (!captureOutput || profile?.kind !== 'digital_assistant'
      || typeof profile.resolveSkillRuntimeChat !== 'function')
    || taskSetupCapture && (!captureOutput || profile?.kind !== 'digital_assistant'
      || typeof profile.authorizeHumanInputSkillSetup !== 'function'
      || typeof profile.assertHumanInputSkillSetupCurrent !== 'function')
    || interactiveCapture && (!captureOutput || profile?.kind !== 'digital_assistant' || profile.interactiveLocal !== true
      || typeof profile.authorizeInteractiveSkillCommand !== 'function'
      || typeof profile.assertInteractiveSkillCurrent !== 'function')
    || sourceSetupCapture && (!captureOutput || profile?.kind !== 'digital_assistant_source'
      || typeof profile.authorizeInteractiveSourceSetup !== 'function'
      || typeof profile.assertInteractiveSourceSetupCurrent !== 'function')
    || sourceAckCapture && (!captureOutput || profile?.kind !== 'digital_assistant_source'
      || typeof profile.authorizeSourceAcknowledgement !== 'function'
      || typeof profile.startSourceAcknowledgement !== 'function')
    || sourceIntakeCapture && (!captureOutput || profile?.kind !== 'digital_assistant_source'
      || typeof profile.authorizeSourceIntake !== 'function' || typeof profile.startSourceIntake !== 'function')
    || sourceReplyCapture && (!captureOutput || profile?.kind !== 'digital_assistant_source'
      || typeof profile.authorizeSourceIntake !== 'function' || typeof profile.startSourceIntake !== 'function'
      || typeof profile.readSourceReplyInput !== 'function' || runtimeArguments?.[0]!=='reply-reference')
    || typeof captureOutput !== 'boolean' || typeof captureExitCode !== 'boolean'
    || captureExitCode && !captureOutput
    || captureOutput && (!Array.isArray(runtimeArguments) || !accountRemovalCapture && !taskCapture && !interactiveCapture && !taskSetupCapture && !sourceSetupCapture && !sourceAckCapture && !sourceIntakeCapture && !sourceReplyCapture && runtimeArguments[0] !== 'monitor'
    || runtimeArguments.length > (sourceAckCapture ? 211 : taskCapture || interactiveCapture ? 128 : 64) || runtimeArguments.some(value => typeof value !== 'string' || value.length > 16384)
    || Object.keys(grantedEnvironment).length || grantedStdin !== null || prepareSetupEnvironment !== null && !privateSetup && !interactiveSecretSetup
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > (sourceSetupCapture || taskSetupCapture || interactiveCapture ? 10 * 60_000 : 180_000)
    || signal !== null && !(signal instanceof AbortSignal))) {
    throw Object.assign(new Error('Invalid private monitor invocation.'), { code: 'TRELIO_SKILL_MONITOR_INPUT_INVALID' });
  }
  if (captureOutput && signal?.aborted) {
    throw new ProcessDiagnosticError('TRELIO_SKILL_RUNTIME_TERMINATED', 'Чтение навыка отменено.',
      { operation: 'skill_run', causeCode: 'ABORT_ERR' });
  }
  // Opening a protected provider form is a different native permission from
  // polling or creating an empty catalogue entry. The SAME process engine is
  // reused, but a private profile must consume its exact live owner admission
  // before interpreter/bootstrap I/O. Neither a capture-mode string nor an
  // arbitrary provider command grants setup. Later, immediately before spawn,
  // we repeat the non-consuming identity/deadline check below.
  if (taskSetupCapture) {
    const remaining = await profile.authorizeHumanInputSkillSetup({artifact, executionContext, runtimeArguments});
    if (!Number.isSafeInteger(remaining) || remaining < 1000 || remaining > 600000)
      throw Object.assign(new Error('Invalid protected setup budget.'), {code:'ASSISTANT_SKILL_SETUP_REQUIRED'});
    timeoutMs = Math.min(timeoutMs, remaining);
  }
  if (interactiveCapture) {
    const remaining = await profile.authorizeInteractiveSkillCommand({artifact, executionContext, runtimeArguments});
    if (!Number.isSafeInteger(remaining) || remaining < 1000 || remaining > 600000)
      throw Object.assign(new Error('Interactive skill invocation expired.'), {code:'ASSISTANT_SKILL_SCOPE_DENIED'});
    timeoutMs = Math.min(timeoutMs, remaining);
  }
  if (interactiveRemoval) await profile.authorizeAccountRemovalCommand({artifact,executionContext,runtimeArguments});
  if (sourceSetupCapture) {
    const remaining = await profile.authorizeInteractiveSourceSetup({artifact, executionContext, runtimeArguments});
    if (!Number.isSafeInteger(remaining) || remaining < 1000 || remaining > 10 * 60_000)
      throw Object.assign(new Error('Invalid protected setup budget.'), {code:'ASSISTANT_SKILL_SETUP_REQUIRED'});
    timeoutMs = Math.min(timeoutMs, remaining);
  }
  // Defense in the shared executor, before interpreter discovery, provider
  // credentials or native bootstrap. Source setup has its own exact one-use
  // native admission; it cannot select this task capture mode.
  if (sourceAckCapture) {
    const remaining = await profile.authorizeSourceAcknowledgement({artifact,executionContext,runtimeArguments});
    if (!Number.isSafeInteger(remaining) || remaining < 1000 || remaining > 60000)
      throw Object.assign(new Error('Invalid acknowledgement budget.'), {code:'ASSISTANT_SOURCE_ACK_REQUIRED'});
    timeoutMs = Math.min(timeoutMs,remaining);
  }
  if (sourceIntakeCapture || sourceReplyCapture) {
    const remaining = await profile.authorizeSourceIntake({artifact,executionContext,runtimeArguments});
    if (!Number.isSafeInteger(remaining) || remaining < 1000 || remaining > 60000)
      throw Object.assign(new Error('Invalid owner intake budget.'),{code:'ASSISTANT_INTAKE_ACCESS_DENIED'});
    timeoutMs = Math.min(timeoutMs,remaining);
  }
  let taskEffect;
  if (taskCapture) {
    if(privateSetup){
      const command=readSkillSecretSetupCommand(artifact.parsedPackage,runtimeArguments);
      if(command?.purpose!=='authenticate' || command.fieldKey!==privateSecretSetup.fieldKey
        || command.environmentVariable!==privateSecretSetup.environmentVariable)
        throw Object.assign(new Error('Use exact signed authentication setup.'),{code:'ASSISTANT_SECRET_SKILL_COMMAND_DENIED'});
      // Validate the SAME environment filter BEFORE consuming the one-use
      // grant. This placeholder has no credential and never reaches a child.
      buildAgentSkillRuntimeEnvironment({artifact,runtimeDirectory,executionContext,
        grantedEnvironment:{[privateSecretSetup.environmentVariable]:'protected-preflight'},now:runtimeStartedAt});
    }else taskEffect=assertAssistantTaskSkillCommand(artifact.parsedPackage, runtimeArguments);
  }
  const entrypointPath = path.join(
    runtimeDirectory,
    ...artifact.parsedPackage.entrypoint.path.split("/"),
  );
  const interpreter = artifact.parsedPackage.entrypoint.interpreter;
  let executable = entrypointPath;
  let args = runtimeArguments;

  if (interpreter === "node") {
    // Native protected-session work also includes stopped-state disconnect.
    // Select the compatible interpreter before provider execution or secret
    // delivery, rather than fixing only detached browser startup and leaving
    // a short vault-only command on an incompatible embedded Node.
    executable = artifact.parsedPackage.browserSession?.sessionClass === 'protected-snapshot'
      ? resolveVisualWorkerNode() : process.execPath;
    args = [entrypointPath, ...runtimeArguments];
  } else if (interpreter === "python") {
    const python = await resolveTrustedPythonInvocation({ runtimeDirectory });
    executable = python.executable;
    args = buildIsolatedPythonRuntimeArguments({
      argsPrefix: python.argsPrefix,
      runtimeDirectory,
      entrypointPath,
      runtimeArguments,
      utf8Pipes: captureOutput,
    });
  }

  // Resolve the interpreter before delivering a value; setup is authorized
  // immediately before spawn and cannot reuse a previous invocation's secret.
  if(privateSetup && (signal?.aborted || performance.now()-runtimeStartedClock>=timeoutMs))
    throw new ProcessDiagnosticError('TRELIO_SKILL_RUNTIME_LEASE_EXPIRED','Private setup expired before checkout.',{operation:'skill_run'});
  if (prepareSetupEnvironment) grantedEnvironment = await prepareSetupEnvironment();
  let runtimeEnvironment = buildAgentSkillRuntimeEnvironment({
    artifact,
    runtimeDirectory,
    executionContext,
    grantedEnvironment,
    now: runtimeStartedAt,
  });
  // Node mode belongs to the selected interpreter, not the inherited shell or
  // granted Secret. Apply after the closed environment builder and only for
  // Node packages; Python/executable entrypoints retain their existing ABI.
  if (interpreter === "node") runtimeEnvironment = nodeChildEnvironment(runtimeEnvironment, executable);
  // An ordinary skill caller cannot inherit or supply the protected Telegram
  // history mode. Only the exact native-admitted intake below grants it.
  delete runtimeEnvironment.TRELIO_ASSISTANT_SOURCE_HISTORY;
  if (sourceSetupCapture) await profile.assertInteractiveSourceSetupCurrent();
  if (taskSetupCapture) await profile.assertHumanInputSkillSetupCurrent();
  if (interactiveCapture || interactiveRemoval) await profile.assertInteractiveSkillCurrent();
  const browserSessionDeadlineAt = Number(
    runtimeEnvironment.TRELIO_BROWSER_SESSION_DEADLINE_AT || 0,
  );
  if (captureOutput) {
    // A model-free poll has no active Codex conversation. Never leak a stale
    // persistent MCP process's inherited chat ID into a provider prompt/route.
    if (!taskCapture) delete runtimeEnvironment.CODEX_THREAD_ID;
    // A single monotonic budget includes interpreter/bootstrap preparation.
    // The signed browser lease can shorten it, never extend it. execFile owns
    // bounded pipes and destroys them when timeout/overflow kills the child;
    // neither inherited stdio nor a provider-created prompt can stall the host.
    const budget = Math.min(timeoutMs,
      browserSessionDeadlineAt > 0 ? browserSessionDeadlineAt - runtimeStartedAt : Infinity);
    let remaining = budget - (performance.now() - runtimeStartedClock);
    if (signal?.aborted) {
      throw new ProcessDiagnosticError('TRELIO_SKILL_RUNTIME_TERMINATED', 'Чтение навыка отменено.',
        { operation: 'skill_run', causeCode: 'ABORT_ERR' });
    }
    if (remaining <= 0) {
      throw new ProcessDiagnosticError('TRELIO_SKILL_RUNTIME_LEASE_EXPIRED', 'Истёк срок фонового чтения навыка.', { operation: 'skill_run' });
    }
    // The source adapter's original durable attempt is written only here,
    // after native bootstrap, immediately before ONE provider child. Failure
    // after this callback is conservatively reconciled; never replay a write.
    if (sourceAckCapture) {
      await profile.startSourceAcknowledgement();
      remaining = budget - (performance.now() - runtimeStartedClock);
      if (signal?.aborted || remaining <= 0) throw new ProcessDiagnosticError('TRELIO_SKILL_RUNTIME_LEASE_EXPIRED',
        'Истёк срок native ACK.', {operation:'skill_run'});
    }
    if(sourceIntakeCapture || sourceReplyCapture){
      await profile.startSourceIntake();remaining=budget-(performance.now()-runtimeStartedClock);
      if(signal?.aborted||remaining<=0)throw new ProcessDiagnosticError('TRELIO_SKILL_RUNTIME_LEASE_EXPIRED','Owner intake expired.',{operation:'skill_run'});
    }
    let result;
    const replyInput=sourceReplyCapture?await profile.readSourceReplyInput():
      sourceIntakeCapture&&typeof profile.readSourceIntakeInput==='function'?await profile.readSourceIntakeInput():null;
    if(sourceReplyCapture&&(!Buffer.isBuffer(replyInput)||replyInput.length<1||replyInput.length>16384))
      throw Object.assign(new Error('Invalid private reply input.'),{code:'ASSISTANT_INTAKE_ACCESS_DENIED'});
    if(sourceIntakeCapture&&replyInput!==null&&(!Buffer.isBuffer(replyInput)||replyInput.length<1||replyInput.length>8192))
      throw Object.assign(new Error('Invalid private original-media input.'),{code:'ASSISTANT_INTAKE_ACCESS_DENIED'});
    // This process-only marker never carries paths/content and is never
    // inherited from the caller. Only the native-admitted exact read receives
    // the host-created scratch destination through its bounded private pipe.
    delete runtimeEnvironment.TRELIO_ASSISTANT_SOURCE_MEDIA;
    delete runtimeEnvironment.TRELIO_ASSISTANT_SOURCE_AUDIO;
    if(sourceIntakeCapture&&profile.sourceIntakeInputKind==='telegram-conversation-history/v1'&&replyInput===null)
      runtimeEnvironment.TRELIO_ASSISTANT_SOURCE_HISTORY='1';
    if(sourceIntakeCapture&&replyInput!==null){
      if(profile.sourceIntakeInputKind==='assistant-source-audio/v1')runtimeEnvironment.TRELIO_ASSISTANT_SOURCE_AUDIO='1';
      else if(profile.sourceIntakeInputKind==='source-original-audio/v1')runtimeEnvironment.TRELIO_ASSISTANT_SOURCE_MEDIA='1';
      else throw Object.assign(new Error('Invalid private original input protocol.'),{code:'ASSISTANT_INTAKE_ACCESS_DENIED'});
    }
    try {
      const pending = execFileAsync(executable, args, {
        cwd: runtimeDirectory, env: runtimeEnvironment, shell: false, windowsHide: true,
        encoding: 'buffer', maxBuffer: (taskCapture || interactiveCapture ? 3 : 1) * 1024 * 1024, timeout: Math.max(1, Math.floor(remaining)),
        killSignal: 'SIGKILL', ...(signal ? { signal } : {}),
      });
      // Only exact native-admitted owner reply/original media reads have
      // bounded private input. Passive monitors still close stdin immediately.
      // The body and media destination never enter
      // argv/env/a temporary file, and the common process/deadline is unchanged.
      pending.child.stdin.on('error', () => {});
      pending.child.stdin.end(replyInput??undefined,()=>replyInput?.fill(0));
      try {
        result = { ...await pending, exitCode: 0 };
      } catch (error) {
        // Reviewed providers return a bounded JSON failure (gap/auth/cursor)
        // with a nonzero exit. Only an explicit trusted in-process consumer
        // may inspect that result; never attach it to Error/cause/diagnostics.
        // A partial pipe from cancellation, overflow or a signal is not a
        // provider response and must retain the original closed process error.
        if (!captureExitCode || !Number.isInteger(error.code) || error.code < 0
          || error.signal || error.killed || signal?.aborted) throw error;
        result = { stdout: error.stdout, stderr: error.stderr, exitCode: error.code };
      }
      // Decode only after the pipe is complete. Chunk-level toString() can
      // corrupt a multibyte character; replacement decoding could turn an
      // invalid native ID/checkpoint into a different valid JSON reference.
      // Only native source monitor, native-ACK and source-setup consumers inspect
      // a complete failed provider's stderr. Their strict adapters immediately
      // project closed codes; normal/task calls never receive that pipe. A
      // monitor's nonzero exit with empty stdout is a refusal, not malformed
      // success. Keep successful stdout and every partial-pipe guard unchanged.
      // Exact source readers have the SAME complete-refusal convention. Prefer
      // their failed stderr when present, otherwise retain legacy stdout; the
      // trusted read adapter alone projects closed codes. Success and partial
      // pipes retain their original handling, and no provider is replayed.
      // Setup providers deliberately leave stdout empty on failure. Reading
      // stdout in that case would hide the original failure behind a JSON error.
      // A credential setup is deliberately output-free: even a reviewed
      // provider could echo/encode the granted value. Do not project its text,
      // image or stderr to the model. A separate native auth probe must verify
      // login; process success alone neither proves login nor completes work.
      // Legacy reviewed monitors may put their refusal on stdout. Retain that
      // ABI only when completed stderr is empty; never merge pipes, scan prose
      // or turn invalid UTF-8 into a success.
      const failedPrivatePipe=result.exitCode!==0 && (sourceAckCapture || sourceSetupCapture
        || (sourceIntakeCapture || captureMode==='monitor' && profile?.kind==='digital_assistant_source') && result.stderr.length>0);
      const stdout = privateSetup || interactiveSecretSetup ? JSON.stringify({schemaVersion:1,state:'command_completed',verificationRequired:true})
        : new TextDecoder('utf-8', { fatal: true }).decode(failedPrivatePipe ? result.stderr : result.stdout);
      return captureExitCode ? { stdout, exitCode: result.exitCode }
        : { stdout, ...(taskEffect==='read_only'?{taskReadOnly:true}
          :taskEffect==='local_artifact'?{taskLocalArtifact:true}:{}) };
    } catch (error) {
      // Never copy an execFile error/cause/command or provider stdout/stderr.
      // Raw output is private host memory, not model input or diagnostics.
      // Only a complete auth-only human-input setup refusal may add a closed
      // provider code. Partial/signal/timeout/overflow pipes retain their exact
      // process failure and never manufacture a password rejection or retry.
      const setupFailure = taskSetupCapture && Number.isInteger(error.code) && error.code > 0
        && !error.signal && !error.killed && !signal?.aborted
        ? skillSetupExitError(error.code, {skillId: artifact.skillId, stderr: error.stderr}) : null;
      if (Buffer.isBuffer(error.stdout)) error.stdout.fill(0);
      if (Buffer.isBuffer(error.stderr)) error.stderr.fill(0);
      if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        throw new ProcessDiagnosticError('TRELIO_SKILL_RUNTIME_OUTPUT_LIMIT', 'Превышен объём результата фонового чтения.', { operation: 'skill_run' });
      }
      if (error.code === 'ABORT_ERR') {
        throw new ProcessDiagnosticError('TRELIO_SKILL_RUNTIME_TERMINATED', 'Чтение навыка отменено.', { operation: 'skill_run', causeCode: 'ABORT_ERR' });
      }
      if (error.killed && error.signal === 'SIGKILL') {
        throw new ProcessDiagnosticError('TRELIO_SKILL_RUNTIME_LEASE_EXPIRED', 'Истёк срок фонового чтения навыка.', { operation: 'skill_run' });
      }
      if (Number.isInteger(error.code)) throw setupFailure ?? skillRuntimeExitError(error.code);
      if (error.signal) {
        throw new ProcessDiagnosticError('TRELIO_SKILL_RUNTIME_TERMINATED', 'Runtime чтения завершён сигналом.', { operation: 'skill_run', signal: error.signal });
      }
      if (error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') {
        throw new ProcessDiagnosticError('TRELIO_SKILL_RUNTIME_OUTPUT_INVALID', 'Некорректная кодировка результата фонового чтения.', { operation: 'skill_run' });
      }
      throw new ProcessDiagnosticError('TRELIO_SKILL_RUNTIME_START_FAILED', 'Не удалось запустить фоновое чтение навыка.',
        { operation: 'skill_run', causeCode: processDiagnosticCauseCode(error) });
    } finally {
      // The returned string belongs only to the trusted in-process consumer.
      // Do not retain the extra byte copies after successful decode or failure.
      result?.stdout?.fill(0);
      result?.stderr?.fill(0);
      replyInput?.fill(0);
    }
  }
  const exactRead = !prepareSetupEnvironment && grantedStdin === null
    && isTelegramExactRead(artifact.skillId, runtimeArguments);
  const captureRefusal = exactRead || (!prepareSetupEnvironment && grantedStdin === null && artifact.skillId === "telegram-mtproto");
  await new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: runtimeDirectory,
      env: runtimeEnvironment,
      shell: false,
      stdio: [grantedStdin === null ? "inherit" : "pipe", "inherit", captureRefusal ? "pipe" : "inherit"],
    });
    // Reviewed Telegram commands can explain a completed exit with one closed
    // refusal. Exact reads keep stderr private; ordinary commands retain their
    // existing stderr transport, with stream backpressure rather than an
    // unbounded JS write queue. The diagnostic copy alone is capped at 64 KiB.
    // Wait for close: exit alone cannot certify that the pipe is complete.
    const refusal = captureRefusal ? Buffer.alloc(SKILL_REFUSAL_MAX_BYTES) : null;
    let refusalBytes = 0;
    let completeRefusal = captureRefusal;
    if (child.stderr && !exactRead) child.stderr.pipe(process.stderr, { end: false });
    child.stderr?.on("data", (chunk) => {
      if (!completeRefusal) return;
      if (refusalBytes + chunk.length > refusal.length) {
        completeRefusal = false;
        return;
      }
      chunk.copy(refusal, refusalBytes);
      refusalBytes += chunk.length;
    });
    child.stderr?.on("error", () => { completeRefusal = false; });
    let deadlineTimer = null;
    let forceTimer = null;
    let deadlineExceeded = false;
    const clearSupervision = () => {
      if (deadlineTimer) clearTimeout(deadlineTimer);
      if (forceTimer) clearTimeout(forceTimer);
    };
    if (Number.isSafeInteger(browserSessionDeadlineAt) && browserSessionDeadlineAt > 0) {
      deadlineTimer = setTimeout(() => {
        deadlineExceeded = true;
        child.kill("SIGTERM");
        // Browser-session runtimes receive SIGTERM first so the shared layer
        // can close Playwright and release the exact profile. A bounded hard
        // stop keeps a broken adapter from extending its signed lease.
        forceTimer = setTimeout(() => child.kill("SIGKILL"), 5_000);
        forceTimer.unref?.();
      }, Math.max(1, browserSessionDeadlineAt - Date.now()));
      deadlineTimer.unref?.();
    }
    child.once("error", (error) => {
      clearSupervision();
      refusal?.fill(0);
      reject(new ProcessDiagnosticError("TRELIO_SKILL_RUNTIME_START_FAILED",
        "Не удалось запустить runtime навыка.",
        { operation: "skill_run", causeCode: processDiagnosticCauseCode(error) }));
    });
    // A successful exit cannot attest to input delivery when the child closed
    // its stdin early. Handle EPIPE and await close before interpreting exit.
    let inputError = null;
    child.stdin?.on("error", error => { inputError = error; });
    child.once(captureRefusal || grantedStdin !== null ? "close" : "exit", (code, signal) => {
      clearSupervision();
      const failure = code === 0 ? null : completeRefusal && !deadlineExceeded && !signal
        ? exactRead ? skillExactReadExitError(code, refusal.subarray(0, refusalBytes))
          : skillSetupExitError(code, { skillId: artifact.skillId, stderr: refusal.subarray(0, refusalBytes) })
        : skillRuntimeExitError(code ?? 1);
      refusal?.fill(0);
      if (deadlineExceeded) {
        reject(new ProcessDiagnosticError("TRELIO_SKILL_RUNTIME_LEASE_EXPIRED",
          "Browser-session runtime превысил подписанный lease.", { operation: "skill_run" }));
        return;
      }
      if (signal) {
        reject(new ProcessDiagnosticError("TRELIO_SKILL_RUNTIME_TERMINATED",
          "Runtime процесса завершён сигналом.", { operation: "skill_run", signal }));
        return;
      }
      if (failure) reject(failure);
      else if (inputError) reject(new ProcessDiagnosticError("TRELIO_SKILL_RUNTIME_START_FAILED",
        "Runtime навыка не получил данные.", { operation: "skill_run", causeCode: processDiagnosticCauseCode(inputError) }));
      else resolve();
    });
    if (grantedStdin !== null) {
      child.stdin.end(grantedStdin);
    }
  });
};

const assertOrdinaryRuntimePolicyForCompany = async ({
  origin,
  token,
  companyId,
  runtimeSessionId,
}) => {
  const target = normalizeRuntimePolicyTarget({ companyId });
  if (!target) {
    throw new Error("Некорректная company для проверки политики модели.");
  }
  const admission = await fetchRuntimePolicyAdmission({
    origin,
    token,
    target,
    runtimeSessionId,
  });
  const evaluation = admission.evaluation;
  if (!evaluation) {
    throw new Error("Trelio не вернул оценку политики модели для запуска навыка.");
  }
  if (evaluation.enforced && !evaluation.satisfied) {
    throw new Error(
      `Trelio заблокировал запуск навыка политикой модели (${evaluation.reasonCode}). `
        + "Выберите разрешённую модель и достаточный уровень рассуждений.",
    );
  }
};

const readEncryptedRuntimeManifestCapabilities = (manifest) => {
  const capabilities = Array.isArray(manifest?.capabilities)
    ? manifest.capabilities
    : [];
  return [...new Set(capabilities.filter((capability) => (
    typeof capability === "string"
    && AGENT_SKILL_DEVICE_CONSENT_CAPABILITIES.has(capability)
  )))].sort();
};

export const hydrateEncryptedAgentSkillRuntimeResolution = async ({
  rawResolution,
  origin,
  token,
  companyId,
}, {
  ensureCompanyEncryptionContextFn = ensureCompanyEncryptionContext,
  hydrateCompanyJsonFn = hydrateAgentCompanyEncryptedJson,
} = {}) => {
  const encryptedRuntime = rawResolution?.artifact?.contentProtection === "company_e2ee_v1";
  const connectionConfigReference = parseAgentEncryptedContentReference(
    rawResolution?.companyConnection?.config,
  );
  const plainPlatformRuntime = !encryptedRuntime
    && rawResolution?.artifact?.contentProtection === "plain"
    && rawResolution?.trust?.level === "platform_verified"
    && rawResolution?.trust?.artifactLevel === "platform_verified"
    && rawResolution?.trust?.requiresDeviceConsent === false
    && rawResolution?.trust?.consentId === null;

  // A platform package remains globally signed/plain even when the company
  // config it consumes belongs to an encrypted tenant. In that case the
  // config marker, not the artifact format, is the signal that the trusted
  // bridge must open the company envelope before validating the resolution.
  if (!encryptedRuntime && !connectionConfigReference) {
    return { rawResolution, companyEncryption: null };
  }
  const manifestReference = parseAgentEncryptedContentReference(
    rawResolution?.artifact?.manifest,
  );
  if (
    (encryptedRuntime && manifestReference?.field !== "manifest_json")
    || (!encryptedRuntime && connectionConfigReference && !plainPlatformRuntime)
    || (connectionConfigReference && connectionConfigReference.field !== "config_json")
    || rawResolution.company?.id !== companyId
    || typeof rawResolution.company?.slug !== "string"
    || typeof rawResolution.company?.name !== "string"
  ) {
    throw new Error("Trelio вернул некорректную E2EE binding runtime resolution.");
  }
  const companyEncryption = await ensureCompanyEncryptionContextFn({
    origin,
    token,
    company: rawResolution.company,
  });
  if (!companyEncryption) {
    throw new Error(
      "Runtime resolution содержит company E2EE data, но компания уже находится в обычном режиме.",
    );
  }

  const hydratedResolution = await hydrateCompanyJsonFn({
    value: rawResolution,
    origin,
    token,
    companyEncryption,
  });

  return {
    rawResolution: {
      ...hydratedResolution,
      ...(encryptedRuntime
        ? { encryptedManifestEntityId: manifestReference.entityId }
        : {}),
    },
    companyEncryption,
  };
};

export const prepareEncryptedAgentSkillDeviceConsent = async ({
  origin,
  token,
  companyId,
  projectId,
  skillId,
  releaseId,
  rawResolution,
  collectConsentFn,
  hydrateRuntime = null,
}) => {
  const hydrated = hydrateRuntime ? await hydrateRuntime(rawResolution) : await hydrateEncryptedAgentSkillRuntimeResolution({
    rawResolution,
    origin,
    token,
    companyId,
  });
  const resolution = normalizeResolvedSkillRuntimeArtifact(
    hydrated.rawResolution,
    { allowPendingEncryptedConsent: true },
  );

  if (
    resolution.releaseId !== releaseId
    || resolution.artifact.skillId !== skillId
    || resolution.trust.consentId !== null
  ) {
    throw new Error("Encrypted runtime consent preview не совпадает с exact skill release.");
  }
  const inspected = await inspectEncryptedAgentSkillRuntimeForConsent({
    origin,
    token,
    packageUrl: resolution.packageUrl,
    artifact: { ...resolution.artifact },
    companyEncryption: hydrated.companyEncryption,
  });
  const rawChallenge = hydrated.rawResolution.consentChallenge;
  const previousCapabilities = readEncryptedRuntimeManifestCapabilities(
    rawChallenge?.artifact?.previousManifest,
  );
  const capabilities = inspected.capabilities;
  const challenge = {
    ...rawChallenge,
    artifact: {
      ...rawChallenge?.artifact,
      packageSizeBytes: inspected.packageSizeBytes,
      capabilities,
    },
    changes: {
      ...rawChallenge?.changes,
      capabilitiesAdded: capabilities.filter(
        (capability) => !previousCapabilities.includes(capability),
      ),
      capabilitiesRemoved: previousCapabilities.filter(
        (capability) => !capabilities.includes(capability),
      ),
    },
  };

  await collectConsentFn({
    origin,
    token,
    challenge,
    companyId,
    projectId,
    skillId,
    releaseId,
  });
};

export const resolveAgentSkillRuntimeWithDeviceConsent = async ({
  origin,
  token,
  companyId,
  projectId,
  skillId,
  releaseId,
  admission,
}, {
  requestFn = request,
  collectConsentFn = collectAgentSkillDeviceConsentThroughLoopback,
  prepareEncryptedConsentFn = prepareEncryptedAgentSkillDeviceConsent,
} = {}) => {
  const requestResolution = () => requestFn(
    origin,
    token,
    admission ? "/api/agent-skills/runtime/resolve-v2" : "/api/agent-skills/runtime/resolve",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companyId,
        ...(projectId ? { projectId } : {}),
        skillId,
        expectedReleaseId: releaseId,
        ...(admission?.runtimeSessionId ? { runtimeSessionId: admission.runtimeSessionId } : {}),
      }),
    },
  );

  try {
    const response = await requestResolution();
    let preview = null;

    try {
      preview = await response.clone().json();
    } catch {
      return response;
    }

    if (
      preview?.artifact?.contentProtection === "company_e2ee_v1"
      && preview?.trust?.requiresDeviceConsent === true
      && preview?.trust?.consentId === null
    ) {
      await prepareEncryptedConsentFn({
        origin,
        token,
        companyId,
        projectId,
        skillId,
        releaseId,
        rawResolution: preview,
        collectConsentFn,
      });
      return requestResolution();
    }

    return response;
  } catch (error) {
    if (
      !(error instanceof TrelioApiError)
      || error.code !== "AGENT_SKILL_DEVICE_CONSENT_REQUIRED"
    ) {
      throw error;
    }

    await collectConsentFn({
      origin,
      token,
      challenge: error.payload?.challenge,
      companyId,
      projectId,
      skillId,
      releaseId,
    });

    // The accepted grant is server-side and exact to the same publication.
    // A second live resolve both proves the write and catches an update that
    // raced with the browser click before any cache/package access.
    return requestResolution();
  }
};

/** Recognise the ordinary guide command without changing its account binding.
 * This is syntax only; the signed executor still owns every admission check. */
export const assistantSkillGuideSelection = (args, part) => {
  const invalid = () => { throw Object.assign(new Error("ASSISTANT_SKILL_GUIDE_INPUT_INVALID"), {
    code: "ASSISTANT_SKILL_GUIDE_INPUT_INVALID",
  }); };
  if (part !== undefined && (!Number.isSafeInteger(part) || part < 0 || part > 63)) invalid();
  // Account selection belongs to the existing host parser. Do not duplicate
  // its grammar, remove a selector from the actual invocation, or choose a
  // default account when resuming the next page. Signature/task/account
  // admission still runs below before the provider command.
  const { providerArguments } = splitAccountArguments(args);
  const guides = providerArguments.length === 1 && providerArguments[0] === "guides";
  if (part !== undefined && !guides) invalid();
  // The ordinary guide command must be usable without a shell. Returning
  // only local filenames strands an isolated assistant before its first read.
  return guides ? part ?? 0 : undefined;
};

/** Validate assistant-only paging, then project the ordinary CLI action.
 * Both pre-encryption privacy checks and admitted execution must use this
 * projection. The generic human CLI has no guidePart field. Keep the original
 * action intact for its native signed binding/echo and nextCall; removing the
 * selector there would silently return page zero again. This is syntax only:
 * every page still needs fresh pass, package and account admission. */
export const assistantSkillActionWithoutGuidePart = action => {
  if (action.operation !== 'skill_run') return action;
  assistantSkillGuideSelection(action.parameters?.arguments, action.parameters?.guidePart);
  const { guidePart: _part, ...parameters } = action.parameters;
  return { ...action, parameters };
};

/** Package-relative guide names, shared by the producer and final wire guard.
 * The package builder may take scripts/ itself as its source root. Repository
 * layout is not package identity: both reviewed layouts must work, but an
 * arbitrary signed file still cannot become a guide. This predicate grants
 * no filesystem read; the producer also verifies ALL manifest rows/digests. */
export const isAssistantSkillGuidePath = value => typeof value === "string"
  && /^(?:(?:scripts\/)?instruction-guides\/part-[0-9]{2}\.md|references\/[a-zA-Z0-9_-]+\.md)$/u.test(value);

/** Check the producer's page frame without acquiring a file or a skill.
 * Retained native history uses this same contract to classify completed
 * reads. A page's text and continuation are never new execution authority. */
export const isAssistantSkillGuidePage = (page, part) => !!page
  && Object.keys(page).sort().join(',') === 'count,nextGuidePart,part,path,schemaVersion,sha256,text'
  && page.schemaVersion === 1 && Number.isSafeInteger(part) && part >= 0 && page.part === part
  && Number.isSafeInteger(page.count) && page.count >= 1 && page.count <= 64 && part < page.count
  && page.nextGuidePart === (part + 1 < page.count ? part + 1 : null)
  && isAssistantSkillGuidePath(page.path) && typeof page.text === 'string'
  && Buffer.byteLength(page.text) <= 24 * 1024
  && crypto.createHash('sha256').update(page.text).digest('hex') === page.sha256;

/** Project only the already validated signed result and original action.
 * Keeping the routing here lets historical inspection verify the actual
 * delivered structure without treating mutable display text as a receipt. */
export const projectAssistantSkillGuideResult = (value, action, part) => {
  let page;
  try { page = JSON.parse(value.stdout); } catch { return null; }
  if (!isAssistantSkillGuidePage(page, part)) return null;
  return { ...value,
    instruction: page.nextGuidePart === null
      ? 'The last signed guide part is in stdout.text. Read it before working; all earlier parts remain required. No local file reader is needed.'
      : 'Read this signed guide part in stdout.text, then execute nextCall for the next part before working. No local file reader or owner action is needed; each call receives fresh native admission.',
    nextCall: page.nextGuidePart === null ? null : { tool: 'continue_assistant_workspace_action', arguments: {
      ...action, parameters: { ...action.parameters, guidePart: page.nextGuidePart },
    } },
  };
};

/** Resolve only a complete guide manifest from the signed command, then use
 * the already verified immutable package bytes. Provider stdout never
 * becomes authority to open a local path. One part is small enough to read
 * in full through MCP, independently of the total guide size. */
export const assistantSkillGuidePage = ({ stdout, runtimeDirectory, parsedPackage, part }) => {
  const invalid = () => { throw Object.assign(new Error("ASSISTANT_SKILL_GUIDE_RESULT_INVALID"), {
    code: "ASSISTANT_SKILL_GUIDE_RESULT_INVALID",
  }); };
  if (!Number.isSafeInteger(part) || part < 0 || part > 63 || typeof stdout !== "string"
    || Buffer.byteLength(stdout) > 64 * 1024) invalid();
  let report;
  try { report = JSON.parse(stdout); } catch { invalid(); }
  if (!(report?.ok === true || (report?.schemaVersion === 1 && report.requiredBeforeWork === "all_in_order"))
    || !Array.isArray(report.guides) || report.guides.length < 1 || report.guides.length > 64
    || part >= report.guides.length) invalid();
  const packageFiles = new Map(parsedPackage.files.map(file => [file.path, file]));
  const seen = new Set();
  const guides = report.guides.map(row => {
    if (typeof row?.path !== "string" || !path.isAbsolute(row.path)) invalid();
    const relative = path.relative(runtimeDirectory, row.path).split(path.sep).join("/");
    if (!isAssistantSkillGuidePath(relative)
      || seen.has(relative) || !sameLocalPath(row.path, path.join(runtimeDirectory, relative))) invalid();
    seen.add(relative);
    const bytes = packageFiles.get(relative)?.bytes;
    if (!Buffer.isBuffer(bytes) || bytes.length > 24 * 1024 || bytes.length !== (row.sizeBytes ?? row.bytes)
      || crypto.createHash("sha256").update(bytes).digest("hex") !== row.sha256) invalid();
    return { relative, sha256: row.sha256, bytes };
  });
  const selected = guides[part];
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(selected.bytes); }
  catch { invalid(); }
  return { schemaVersion: 1, part, count: guides.length, nextGuidePart: part + 1 < guides.length ? part + 1 : null,
    path: selected.relative, sha256: selected.sha256, text };
};

const skillCommand = async (
  origin,
  options,
  positional,
  { grantedEnvironment = {}, grantedStdin = null, refreshAdmission = false, privateSecretSetup = null,
    humanInputSetup = null, assistantGuidePart, browserText, skillInput, multiToolSkillOwner, requireMultiToolBrowserOwner = false } = {},
) => {
  const skillSubcommand = positional[0];
  const secretAccountSelector = skillSubcommand === "run" ? splitSkillSecretAccountArguments(positional.slice(1)) : null;
  if (secretAccountSelector && (currentWorkspaceExecutionProfile()
    || browserText !== undefined || skillInput !== undefined || grantedStdin !== null || Object.keys(grantedEnvironment).length)) {
    throw Object.assign(new Error("Choose a Trelio credential through its protected account checkout."), {code:"SKILL_SECRET_ACCOUNT_UNAVAILABLE"});
  }
  // This flag is added only after verifying the signed command opt-in.
  // A caller must not be able to reinterpret protected checkout stdin as input.
  if (skillSubcommand === "run" && positional.slice(1).some(arg => /^--input-stdin(?:=|$)/u.test(arg))) {
    throw Object.assign(new Error("SKILL_INPUT_UNSUPPORTED"), { code: "SKILL_INPUT_UNSUPPORTED" });
  }
  if (assistantGuidePart !== undefined && (skillSubcommand !== "run"
    || currentWorkspaceExecutionProfile()?.kind !== "digital_assistant")) {
    throw Object.assign(new Error("ASSISTANT_SKILL_GUIDE_INPUT_INVALID"), { code: "ASSISTANT_SKILL_GUIDE_INPUT_INVALID" });
  }
  if (skillSubcommand === "run" && currentWorkspaceExecutionProfile()?.kind === "digital_assistant") {
    assistantGuidePart = assistantSkillGuideSelection(positional.slice(1), assistantGuidePart);
  }

  if (skillSubcommand === "pack") {
    const sourceDirectory = path.resolve(String(options.source || ""));
    const outputPath = path.resolve(String(options.output || ""));

    if (!options.source || !options.output) {
      throw new Error("skill pack требует --source и --output.");
    }

    const rawCapabilities = options.capability === undefined
      ? []
      : Array.isArray(options.capability)
        ? options.capability
        : [options.capability];
    const packageBytes = await buildAgentSkillPackage({
      skillId: String(options.skill || ""),
      runtimeVersion: String(options["runtime-version"] || ""),
      sourceDirectory,
      entrypointPath: String(options.entry || ""),
      interpreter: String(options.interpreter || ""),
      capabilities: rawCapabilities,
    });
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, packageBytes, { flag: "wx", mode: 0o644 });
    process.stdout.write(`${outputPath}\n`);
    return;
  }

  if (skillSubcommand !== "run") {
    throw new Error("Поддерживаются `skill pack` и `skill run`.");
  }

  const companyId = requireUuid(options.company, "company");
  const projectId = options.project
    ? requireUuid(options.project, "project")
    : null;
  const releaseId = requireUuid(options.release, "release");
  const skillId = String(options.skill || "");
  const runtimeSessionId = parseRuntimeSessionOption(options);

  if (!SKILL_ID_PATTERN.test(skillId)) {
    throw new Error("Параметр --skill должен содержать lowercase kebab-case id.");
  }

  const token = await requireToken(origin);
  const compatibility = await ensureBridgeCompatibility(origin, token);
  const profile = currentWorkspaceExecutionProfile();
  const assistant = profile?.kind === "digital_assistant";
  // Same executor and package/account/secret engine, different admission.
  // Human admission caching must never hold an assistant task's grant alive
  // after pause/reassignment, or hash its private opaque handle as a token.
  if (assistant && typeof profile.resolveSkillRuntimeChat !== "function") denyWorkspaceExecutionProfile();
  const admissionKey = assistant ? null : skillAdmissionKey({ origin, token,
    sessionId: runtimeSessionId, kind: "runtime", companyId, projectId,
    skillId, releaseId, hostVersion: HOST_RUNTIME_VERSION });
  const cachedAdmission = assistant || refreshAdmission || secretAccountSelector ? null
    : await readRuntimeSkillAdmission(admissionKey, token);
  const admissionCheckedAt = Date.now();
  let rawResolution = cachedAdmission;
  if (!rawResolution) {
    // A positive admission covers at most twelve hours of this exact session.
    // Expiry never falls back to stale access when Trelio is unavailable.
    // Select the combined resolver from the existing compatibility response.
    // A refusal from v2 must never fall back to the legacy resolver.
    const admission = !assistant && compatibility.skillRuntimeResolveVersion === 2
      ? { runtimeSessionId }
      : null;
    if (!assistant && !admission) await assertOrdinaryRuntimePolicyForCompany({
      origin, token, companyId, runtimeSessionId,
    });
    const response = await resolveAgentSkillRuntimeWithDeviceConsent({
      origin, token, companyId, projectId, skillId, releaseId, admission,
    }, assistant ? {
      // An unattended task never opens the human bridge's loopback consent
      // window or posts its device-consent endpoint. The managed owner action
      // writes the SAME native grant; only a fresh resolve can observe it.
      collectConsentFn: value => {
        if(profile.retiredReconcile||typeof profile.collectSkillRuntimeConsent!=="function")denyWorkspaceExecutionProfile();
        return profile.collectSkillRuntimeConsent(value);
      },
      prepareEncryptedConsentFn: value => {
        if(profile.retiredReconcile||typeof profile.prepareSkillRuntimeConsent!=="function")denyWorkspaceExecutionProfile();
        return profile.prepareSkillRuntimeConsent(value);
      },
    } : undefined);
    rawResolution = await response.json();
  }
  // Retain only the original wire representation, before any E2EE hydration.
  const admissionResolution = structuredClone(rawResolution);
  const hydratedRuntime = await (assistant && typeof profile.hydrateSkillRuntimeResolution === "function"
    ? profile.hydrateSkillRuntimeResolution(rawResolution, await import("./trelio-workspace.mjs"))
    : hydrateEncryptedAgentSkillRuntimeResolution({
    rawResolution,
    origin,
    token,
    companyId,
  }));
  rawResolution = hydratedRuntime.rawResolution;
  const companyEncryption = hydratedRuntime.companyEncryption;
  const resolution = normalizeResolvedSkillRuntimeArtifact(rawResolution);

  if (
    resolution.releaseId !== releaseId
    || resolution.artifact.skillId !== skillId
    || (
      resolution.localIdentity
      && (
        resolution.localIdentity.companyId !== companyId
        || resolution.localIdentity.projectId !== projectId
      )
    )
  ) {
    throw new Error("Trelio runtime resolution не совпадает с get_agent_skill.");
  }

  // Server admission and executable cache remain independent. The same
  // verifier/cache reader serves the source device profile below; this human
  // path alone retains its existing twelve-hour admission refresh policy.
  const artifactForCache = { ...resolution.artifact };
  const cachedDirectory = await readCachedAgentSkillRuntime(artifactForCache);

  // A cached admission is useful only with the already verified local package.
  // Missing/corrupted bytes force a complete live admission before downloading;
  // recursion cannot repeat because refreshAdmission bypasses this snapshot.
  if (cachedAdmission && !cachedDirectory) {
    return skillCommand(origin, options, positional, {
      grantedEnvironment, grantedStdin, browserText, skillInput, multiToolSkillOwner, requireMultiToolBrowserOwner, refreshAdmission: true,
    });
  }
  let runtimeDirectory;

  if (cachedDirectory) {
    runtimeDirectory = cachedDirectory;
  } else {
    const materialized = await downloadAndMaterializeAgentSkillRuntime({
      origin,
      token,
      packageUrl: resolution.packageUrl,
      artifact: artifactForCache,
      companyEncryption,
    });
    runtimeDirectory = materialized.runtimeDirectory;
  }

  const providerArguments = secretAccountSelector?.providerArguments ?? positional.slice(1);
  const modelInput = browserText !== undefined || skillInput !== undefined;
  if (modelInput) {
    if (profile || grantedStdin !== null || Object.keys(grantedEnvironment).length
      || privateSecretSetup || humanInputSetup) {
      const code = browserText !== undefined ? 'SKILL_BROWSER_TEXT_UNSUPPORTED' : 'SKILL_INPUT_UNSUPPORTED';
      throw Object.assign(new Error(code), { code });
    }
    const manifest = artifactForCache.parsedPackage;
    const browserArguments = manifest.capabilities.includes(ACCOUNT_CAPABILITY)
      ? splitAccountArguments(providerArguments).providerArguments : providerArguments;
    if (browserText !== undefined) assertSkillBrowserTextSupported(manifest, browserArguments);
    else assertSkillInputSupported(manifest, browserArguments, skillInput);
  }
  const guidePaths = artifactForCache.parsedPackage.instructionGuidePaths;
  const guideArguments = guidePaths && artifactForCache.parsedPackage.capabilities.includes(ACCOUNT_CAPABILITY)
    ? splitAccountArguments(providerArguments) : { providerArguments, accountId: null };
  const readsSignedGuide = Boolean(guidePaths && guideArguments.providerArguments[0] === "guides");
  const setupCommand = readSkillSecretSetupCommand(artifactForCache.parsedPackage, providerArguments);
  if (modelInput && setupCommand) throw new Error('SKILL_INPUT_UNSUPPORTED');
  // Use the SAME host account selector; a selected account must stay bound on
  // every continuation, including when --local-account precedes the command.
  const controllerCommand = parseBrowserControllerArguments(
    artifactForCache.parsedPackage.capabilities.includes(ACCOUNT_CAPABILITY)
      ? splitAccountArguments(providerArguments).providerArguments : providerArguments, skillInput);
  if (controllerCommand && (assistant || !browserControllerEnabled(artifactForCache.parsedPackage)
    || Object.keys(grantedEnvironment).length || grantedStdin !== null)) {
    throw Object.assign(new Error('BROWSER_CONTROLLER_COMMAND_DENIED'), { code: 'BROWSER_CONTROLLER_COMMAND_DENIED' });
  }
  if (profile?.retiredReconcile) {
    // Immutable guide pages and inventory below are host reads. All other
    // calls must have an affirmative declaration in this exact signed package
    // before touching an account or letting the provider see the arguments.
    const parsed=artifactForCache.parsedPackage;
    const accountCommand=parseAccountCommand(providerArguments);
    const args=parsed.capabilities.includes(ACCOUNT_CAPABILITY)?splitAccountArguments(providerArguments).providerArguments:providerArguments;
    const inventory=parsed.capabilities.includes(ACCOUNT_CAPABILITY)&&accountCommand?.operation==='list'&&!accountCommand.help;
    if (resolution.artifact.contentProtection!=='plain'||resolution.trust.level!=='platform_verified'
      ||resolution.trust.artifactLevel!=='platform_verified'||resolution.trust.requiresDeviceConsent
      ||setupCommand||privateSecretSetup||humanInputSetup||controllerCommand||Object.keys(grantedEnvironment).length||grantedStdin!==null
      ||accountCommand&&!inventory||(!inventory&&!readsSignedGuide&&assertAssistantTaskSkillCommand(parsed,args)!=='read_only'))
      throw Object.assign(new Error('ASSISTANT_CAPABILITY_UNAVAILABLE'),{code:'ASSISTANT_CAPABILITY_UNAVAILABLE'});
  }
  const humanInputCommand = humanInputSetup === null ? null : readSkillHumanInputSetupCommand(artifactForCache.parsedPackage, humanInputSetup.commandId);
  if(humanInputSetup !== null && (!assistant || privateSecretSetup || !humanInputCommand
    || !artifactForCache.parsedPackage.capabilities.includes(ACCOUNT_CAPABILITY)
    || JSON.stringify(splitAccountArguments(positional.slice(1)).providerArguments)!==JSON.stringify(humanInputCommand.arguments)
    || typeof profile.prepareHumanInputSkillSetupAccount!=='function'))
    throw Object.assign(new Error('Use exact signed human-input setup.'),{code:'ASSISTANT_SKILL_SETUP_REQUIRED'});
  if(privateSecretSetup && (!assistant || setupCommand?.purpose!=='authenticate'
    || setupCommand.fieldKey!==privateSecretSetup.fieldKey || setupCommand.environmentVariable!==privateSecretSetup.environmentVariable))
    throw Object.assign(new Error('Use exact signed authentication setup.'),{code:'ASSISTANT_SECRET_SKILL_COMMAND_DENIED'});
  if (assistant && !privateSecretSetup && !humanInputSetup && !parseAccountCommand(positional.slice(1))) {
    // Refuse protected operations and any explicit signed restrictions before
    // account I/O. Remove only the existing strict host account selector.
    const providerArguments = artifactForCache.parsedPackage.capabilities.includes(ACCOUNT_CAPABILITY)
      ? splitAccountArguments(positional.slice(1)).providerArguments : positional.slice(1);
    assertAssistantTaskSkillCommand(artifactForCache.parsedPackage, providerArguments);
  }
  if (assistant && setupCommand && !privateSecretSetup) throw Object.assign(new Error("ASSISTANT_SKILL_SETUP_REQUIRED"), {code:"ASSISTANT_SKILL_SETUP_REQUIRED"});
  if (setupCommand && (Object.keys(grantedEnvironment).length || grantedStdin !== null)) {
    throw new Error("Команда настройки использует собственную signed-доставку. Запустите её через runtimeExecution без checkout grant.");
  }
  // Signed setup always refreshes company config and admission, including a
  // verified package cache hit. The value endpoint repeats every live gate.
  if (setupCommand && cachedAdmission) {
    return skillCommand(origin, options, positional, { multiToolSkillOwner, requireMultiToolBrowserOwner, refreshAdmission: true });
  }
  if (!assistant && !cachedAdmission) {
    await saveRuntimeSkillAdmission(admissionKey, token, admissionResolution, admissionCheckedAt);
  }
  const executionContext = {
    origin, companyId, projectId, releaseId,
    visualAttachmentDiagnostics: options["visual-attachment-diagnostics"] === true,
    // Resolve the requesting chat on every call, including cached admission.
    // A persistent MCP can serve several chats and its inherited environment is
    // neither current nor authoritative. The private hook binding carries only
    // the exact session/thread identity and preserves that session's deadline.
    runtimeSessionId,
    // This local owner is solely for browser state. Backend admission, its
    // cache key and device consent keep the real runtimeSessionId above.
    ...(multiToolSkillOwner && (artifactForCache.parsedPackage.browserSession || controllerCommand)
      ? { browserChatOwner: multiToolSkillOwner } : {}),
    codexThreadId: assistant ? await profile.resolveSkillRuntimeChat({ companyId, runtimeSessionId })
      : nativeCodexBridge()?.threadId ?? (runtimeSessionId ? await readRuntimeChatBinding({
        configDirectory: resolveWorkspaceBridgeConfigDirectory(), origin, runtimeSessionId, readPrivateJsonFile,
      }) : null),
    localIdentity: resolution.localIdentity,
    companyConnection: resolution.companyConnection,
  };
  let verifyLocalAccount;
  const verifyCurrentAssistantSkill = async () => {
    // Materialization/account discovery may cross I/O. Repeat only the native
    // read admission immediately before launch; never replay the provider.
    // The same resolver verifies live policy/pass and exact current release.
    const current = await request(origin, token, "/api/agent-skills/runtime/resolve", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({companyId,projectId,skillId,expectedReleaseId:releaseId}),
    });
    const liveRaw=await current.json();
    const liveHydrated=typeof profile.hydrateSkillRuntimeResolution === "function"
      ? await profile.hydrateSkillRuntimeResolution(liveRaw, await import("./trelio-workspace.mjs"))
      : {rawResolution:liveRaw};
    const live = normalizeResolvedSkillRuntimeArtifact(liveHydrated.rawResolution);
    // A changed selected connection or local member scope cannot execute the
    // old decrypted config after materialization. Refuse; never rerun provider.
    if(profile.retiredReconcile&&(live.artifact.contentProtection!=='plain'||live.trust.level!=='platform_verified'
      ||live.trust.artifactLevel!=='platform_verified'||live.trust.requiresDeviceConsent))
      throw Object.assign(new Error("ASSISTANT_CAPABILITY_UNAVAILABLE"),{code:"ASSISTANT_CAPABILITY_UNAVAILABLE"});
    if(JSON.stringify(live.companyConnection)!==JSON.stringify(resolution.companyConnection)
      ||JSON.stringify(live.localIdentity)!==JSON.stringify(resolution.localIdentity))
      throw Object.assign(new Error("ASSISTANT_SKILL_SCOPE_DENIED"),{code:"ASSISTANT_SKILL_SCOPE_DENIED"});
    // Encrypted materialization changes only artifactForCache to its verified
    // plaintext content address. Native admission still names the signed
    // ciphertext. Compare two immutable wire identities, never ciphertext
    // against the local cache digest (which would reject every private run).
    if (live.artifact.id !== resolution.artifact.id || live.artifact.packageSha256 !== resolution.artifact.packageSha256)
      throw Object.assign(new Error("AGENT_SKILL_RELEASE_CHANGED"), {code:"AGENT_SKILL_RELEASE_CHANGED"});
    // The native resolver checks membership and the service connection. The
    // selected account belongs to the local catalogue and can be unbound
    // independently while the provider reads. Check both before disclosure.
    if (verifyLocalAccount) await verifyLocalAccount();
  };
  const taskEffectReceipt = (stdout,artifact) => {
    if(resolution.artifact.contentProtection!=='plain'||resolution.trust.level!=='platform_verified'
      ||resolution.trust.artifactLevel!=='platform_verified'||resolution.trust.requiresDeviceConsent)return undefined;
    const binding={schemaVersion:1,releaseId,packageSha256:resolution.artifact.packageSha256,
      outputSha256:crypto.createHash('sha256').update(stdout,'utf8').digest('hex')};
    return artifact?{taskSkillArtifact:{...binding,artifact}}:{taskSkillRead:binding};
  };
  if (readsSignedGuide) {
    // The release is already admitted, signature/consent checked and E2EE
    // opened locally. Read only the selected signed Markdown bytes. Never run
    // an account import, provider child, setup grant or filesystem path from
    // argv. Legacy releases without the marker keep their normal account gate.
    const invalid = () => Object.assign(new Error("Invalid signed guide page request."), { code: "SKILL_GUIDE_PART_INVALID" });
    if (guideArguments.accountId || secretAccountSelector || privateSecretSetup || humanInputSetup || setupCommand
      || Object.keys(grantedEnvironment).length || grantedStdin !== null) throw invalid();
    const [command, flag, index] = providerArguments;
    let part = assistantGuidePart ?? 0;
    if (command !== "guides") throw invalid();
    if (providerArguments.length !== 1) {
      if (assistant || providerArguments.length !== 3 || flag !== "--part"
        || !/^(?:0|[1-9][0-9]?)$/u.test(index)) throw invalid();
      part = Number(index);
    }
    const relativePath = guidePaths[part];
    if (!relativePath) throw invalid();
    const file = artifactForCache.parsedPackage.files.find(entry => entry.path === relativePath);
    if (assistant) await verifyCurrentAssistantSkill();
    const stdout=`${JSON.stringify({
      schemaVersion: 1, part, count: guidePaths.length,
      nextGuidePart: part + 1 < guidePaths.length ? part + 1 : null,
      path: file.path, sha256: file.sha256, text: decodeSkillInstructionGuide(file.bytes),
    })}\n`;
    process.stdout.write(stdout);
    // Bind this completed immutable read through the same signed pipe as any
    // other read-only command. No provider or account executor was started.
    return assistant ? taskEffectReceipt(stdout) : undefined;
  }

  let runtimeArguments = providerArguments;
  if (humanInputSetup) await profile.prepareHumanInputSkillSetupAccount({artifact:artifactForCache,runtimeDirectory,executionContext,humanInputCommand});
  if (secretAccountSelector) {
    // The portable identity belongs to the Secret card. Never import it into
    // the local catalogue or try the current device default on a refused grant.
    const identity = resolution.localIdentity;
    if (!identity || !artifactForCache.parsedPackage.capabilities.includes(ACCOUNT_CAPABILITY) || cachedAdmission
      || setupCommand || controllerCommand) {
      throw Object.assign(new Error("Cannot execute the selected portable account."), {code:"SKILL_SECRET_ACCOUNT_UNAVAILABLE"});
    }
    executionContext.account = {
      id: secretAccountSelector.secretId, name: "Trelio", comment: "", providerRef: null,
      companyBinding: accountScope({ origin, skillId, companyId, memberId: identity.memberId }).company,
    };
    executionContext.secretAccount = true;
  } else if (artifactForCache.parsedPackage.capabilities.includes(ACCOUNT_CAPABILITY)) {
    const inventory = assistant && profile.interactiveLocal !== true && !privateSecretSetup && !humanInputSetup
      && parseAccountCommand(runtimeArguments)?.operation === 'list';
    let inventoryOutput;
    // Account inventory runs on the host and never enters the child executor.
    // Repeat the same live admission before taking the bound, existing-only
    // snapshot. Capture the host's bytes through the usual result pipe.
    if (inventory) await verifyCurrentAssistantSkill();
    const accountResult = await prepareSkillAccount({ origin, artifact: artifactForCache,
      runtimeDirectory, executionContext, runtimeArguments,
      ...(inventory ? { existingInventoryOnly: true, output: result => {
        inventoryOutput = `${JSON.stringify(result)}\n`;
        if (!profile.retiredReconcile) process.stdout.write(inventoryOutput);
      } } : {}),
    });
    verifyLocalAccount = accountResult.verifyLocalAccount;
    if (accountResult.handled) {
      if (profile?.retiredReconcile) {
        await verifyCurrentAssistantSkill();
        process.stdout.write(inventoryOutput);
      }
      return inventory ? taskEffectReceipt(inventoryOutput) : undefined;
    }
    executionContext.account = accountResult.account;
    executionContext.visualGuestProfile = accountResult.visualGuestProfile === true;
    runtimeArguments = accountResult.runtimeArguments;
  }
  if (requireMultiToolBrowserOwner && (artifactForCache.parsedPackage.browserSession || controllerCommand)
    && !executionContext.browserChatOwner && !["commands", "help", "--help", "-h"].includes(runtimeArguments[0])) {
    throw new Error("TRELIO_MULTITOOL_CHAT_REQUIRED: Откройте чат в привязанной папке MultiTool и перезапустите приложение, чтобы загрузить расширение Trelio.");
  }
  if (controllerCommand) {
    const { runBrowserControllerCommand } = await import('./trelio-browser-session.mjs');
    const result = await runBrowserControllerCommand({ command: controllerCommand,
      environment: buildAgentSkillRuntimeEnvironment({ artifact: artifactForCache, runtimeDirectory, executionContext }) });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (assistant) await verifyCurrentAssistantSkill();
  // Observe an exact queued body through the SAME signed process/account
  // engine. The private profile validates native source/task routing before
  // launch and after complete successful pipes; no provider output is saved
  // or promoted to processing merely because the command returned zero.
  const bodyRead = assistant && !profile.retiredReconcile && !privateSecretSetup && !humanInputSetup && typeof profile.prepareSkillBodyRead === 'function'
    ? await profile.prepareSkillBodyRead({artifact:artifactForCache,executionContext,runtimeArguments}) : null;
  const outgoing = assistant && !profile.retiredReconcile && !privateSecretSetup && typeof profile.prepareOutgoingConversation === 'function'
    ? await profile.prepareOutgoingConversation({artifact:artifactForCache,executionContext,runtimeArguments}) : null;
  const executeProvider = (prepareEnvironment) => runMaterializedAgentSkill({
    artifact: artifactForCache,
    runtimeDirectory,
    runtimeArguments: skillInput === undefined ? runtimeArguments : [...runtimeArguments, "--input-stdin"],
    executionContext,
    grantedEnvironment,
    grantedStdin: browserText ?? (skillInput === undefined ? grantedStdin : JSON.stringify(skillInput)),
    ...(assistant ? {captureOutput:true,captureMode:humanInputSetup?'assistant_skill_setup':'assistant_task',timeoutMs:humanInputSetup?600000:180_000} : {}),
    privateSecretSetup: privateSecretSetup ? {fieldKey:privateSecretSetup.fieldKey,environmentVariable:privateSecretSetup.environmentVariable} : null,
    prepareSetupEnvironment: prepareEnvironment ?? (privateSecretSetup ? privateSecretSetup.prepareEnvironment : setupCommand ? () => deliverSkillSetupEnvironment({
      request, origin, token, command: setupCommand, resolution, companyId,
      projectId, skillId, releaseId, runtimeSessionId,
    }) : null),
  });
  let executed;
  if (secretAccountSelector) {
    let deliveryDirectory;
    try {
      executed = await executeProvider(async () => {
        const values = await readSkillSecretAccountValues({
          profile: artifactForCache.parsedPackage.secretAccountProfile, selector: secretAccountSelector,
          resolution, companyId, projectId, skillId, releaseId, runtimeSessionId,
        }, {
          routeCompany: (companySlug) => resolveBridgeDataPlaneRouting({ origin, token, companySlug }),
          unlockCompany: ({ requestOrigin, company }) => ensureCompanyEncryptionContext({ origin, requestOrigin, token, company }),
          fetchCheckout: async (targetOrigin, secretId, input) => {
            const response = await request(targetOrigin, token, `/api/agent-secrets/secrets/${secretId}/skill-account`, {
              method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
            });
            return response.json();
          },
          openValues: resolveCheckoutSecretValues,
        });
        deliveryDirectory = path.join(await fs.realpath(os.tmpdir()), `trelio-secret-account-${crypto.randomUUID()}`);
        await ensurePrivateDirectory(deliveryDirectory);
        const file = path.join(deliveryDirectory, "value.json");
        const declaredFiles = artifactForCache.parsedPackage.secretAccountProfile.fileFields ?? [];
        await writePrivateJsonFile(file, await materializeAgentSecretFiles(deliveryDirectory, values,
          declaredFiles.filter(key => Object.hasOwn(values, key))));
        return { TRELIO_AGENT_SECRET_ACCOUNT_FILE: file };
      });
    } finally {
      if (deliveryDirectory) await fs.rm(deliveryDirectory, { recursive: true, force: true });
    }
  } else {
    executed = await executeProvider(null);
  }
  if (bodyRead !== null) await profile.commitSkillBodyRead(bodyRead,executed);
  // In-process assistant composition must not inherit the provider's OS fd1:
  // it would bypass the bridge's bounded result/visual projection. The SAME
  // native executor captures its pipes and hands bytes back to that projector.
  if (assistant && !humanInputSetup) {
    // Routing observes only the one completed business send. Protected login
    // output is discarded independently and never enters this projection.
    const projected = outgoing !== null && typeof profile.projectOutgoingConversation === 'function'
      ? await profile.projectOutgoingConversation(outgoing, executed) : executed;
    // Discard a completed read if membership, binding or release changed
    // during the child process. A discarded result never reruns the provider.
    if (profile.retiredReconcile) await verifyCurrentAssistantSkill();
    let stdout=projected.stdout;
    if (assistantGuidePart !== undefined) {
      const page = assistantSkillGuidePage({ stdout: projected.stdout, runtimeDirectory,
        parsedPackage: artifactForCache.parsedPackage, part: assistantGuidePart });
      await verifyCurrentAssistantSkill();
      stdout=`${JSON.stringify(page)}\n`;
    }
    process.stdout.write(stdout);
    // The signed platform package and actual process arguments were checked
    // by the common executor. A company-local consent, outgoing route or
    // field inside provider stdout cannot issue a structural read witness.
    if(outgoing===null){
      if(executed.taskReadOnly===true)return taskEffectReceipt(stdout);
      // The declaration can issue only a candidate bound to this successful
      // child and output. Never promote it to a read or a completed save.
      const artifact=executed.taskLocalArtifact===true?assistantTaskArtifactFromOutput(stdout,runtimeArguments):null;
      if(artifact)return taskEffectReceipt(stdout,artifact);
    }
  }
  // Provider setup stdout may contain private profile paths or handoff URLs.
  // Exit zero/window close is not a login proof. Only this closed structural
  // completion crosses the MCP boundary; a fresh native provider probe is next.
  if (humanInputSetup) return {state:'handoff_finished',loginVerified:false,replayAllowed:false};
};

/** Host-only continuation of one native owner-approved account setup. The
 * current profile supplies its immutable native plan, then the SAME package,
 * catalogue and process engine reselect the signed command before any child.
 * This is not a CLI/MCP argv or a second executor. */
export const runAssistantSkillAccountSetup = async ({origin}) => {
  const profile=currentWorkspaceExecutionProfile();
  if(profile?.kind!=='digital_assistant'||typeof profile.readHumanInputSkillSetupCommand!=='function')denyWorkspaceExecutionProfile();
  const selected=await profile.readHumanInputSkillSetupCommand(await import('./trelio-workspace.mjs'));
  return skillCommand(origin,{company:selected.companyId,...(selected.projectId?{project:selected.projectId}:{}),
    skill:selected.skillId,release:selected.releaseId,...(selected.runtimeSessionId?{'runtime-session':selected.runtimeSessionId}:{})},
    ['run','--local-account',selected.accountId,...selected.arguments],{humanInputSetup:{commandId:selected.commandId}});
};

/** Run only the signed provider's fixed read-only migration entry. Its bounded
 * result contains storage locators and labels; stderr is never reflected into
 * an error. No grants, authentication, provider request or mutation is replayed.
 * LEGACY: skill-personal-accounts-v1 in the product compatibility registry. */
const discoverSkillAccounts = async ({ artifact, runtimeDirectory, executionContext }) => {
  const entrypoint = path.join(runtimeDirectory, ...artifact.parsedPackage.entrypoint.path.split('/'));
  let executable = entrypoint, args = ['__trelio_accounts_import'];
  if (artifact.parsedPackage.entrypoint.interpreter === 'node') {
    executable = process.execPath; args.unshift(entrypoint);
  } else if (artifact.parsedPackage.entrypoint.interpreter === 'python') {
    const python = await resolveTrustedPythonInvocation({ runtimeDirectory });
    executable = python.executable;
    args = buildIsolatedPythonRuntimeArguments({ argsPrefix: python.argsPrefix, runtimeDirectory,
      entrypointPath: entrypoint, runtimeArguments: args });
  }
  let result;
  try {
    const environment = buildAgentSkillRuntimeEnvironment({ artifact, runtimeDirectory, executionContext });
    result = await execFileAsync(executable, args, { cwd: runtimeDirectory, shell: false,
      env: artifact.parsedPackage.entrypoint.interpreter === 'node'
        ? nodeChildEnvironment(environment, executable) : environment,
      // Match the catalogue's byte bound: 64 valid Unicode comments plus names
      // can exceed 512 KiB even though every field meets its character limit.
      timeout: 20_000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, encoding: 'utf8', windowsHide: true });
  } catch (error) {
    // maxBuffer also kills the child, so classify it before a deadline kill.
    // Never include Error.message, command, stdout/stderr or a cause object:
    // the importer is a separate provider trust boundary even when signed.
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new SkillAccountImportError('output_limit');
    if (error.killed && error.signal === 'SIGKILL') throw new SkillAccountImportError('process_timeout');
    if (Number.isInteger(error.code)) throw new SkillAccountImportError('process_exit', { exitCode: error.code });
    if (error.signal) throw new SkillAccountImportError('process_signal', { signal: error.signal });
    throw new SkillAccountImportError('process_start', { causeCode: processDiagnosticCauseCode(error) });
  }
  let value;
  try { value = JSON.parse(result.stdout); }
  catch { throw new SkillAccountImportError('invalid_json'); }
  if (value?.schemaVersion !== 1 || !Array.isArray(value.accounts)) throw new SkillAccountImportError('invalid_envelope');
  return value.accounts;
};

/** Only a signed package can opt into local erasure. This fixed marker has no
 * command/path fields: a model cannot turn catalogue removal into arbitrary
 * provider execution. The provider owns credential storage and locking. */
const supportsSkillAccountRemoval = artifact => {
  const marker = artifact.parsedPackage?.files?.find(file => file.path === 'trelio-account-removal.json');
  return artifact.parsedPackage?.capabilities?.includes(ACCOUNT_CAPABILITY)
    && Buffer.isBuffer(marker?.bytes) && marker.bytes.length <= 128
    && marker.bytes.toString('utf8').trim() === '{"schemaVersion":1}';
};

// Only this fixed, signed opt-in enables a company/member-scoped guest
// browser. Resolve metadata and caller arguments cannot relax account setup.
const supportsSkillVisualGuestProfile = artifact => {
  const manifest = artifact.parsedPackage;
  if (!manifest?.capabilities?.includes(ACCOUNT_CAPABILITY)
      || manifest.browserSession?.sessionClass !== 'protected-snapshot'
      || manifest.browserSession.manualAssist !== true) return false;
  const marker = manifest.files?.find(file => file.path === 'trelio-visual-guest-profile.json');
  return Buffer.isBuffer(marker?.bytes) && marker.bytes.length <= 128
    && marker.bytes.toString('utf8').trim() === '{"schemaVersion":1}';
};

export const prepareSkillAccount = async ({ origin, artifact, runtimeDirectory, executionContext,
  runtimeArguments, catalogueDirectory = CONFIG_DIRECTORY, existingInventoryOnly = false,
  discover = discoverSkillAccounts, output = value => process.stdout.write(`${JSON.stringify(value)}\n`) }) => {
  // Admission/signature checks belong to skillCommand above. This local syntax
  // pass must precede account I/O: even an empty legacy import writes a durable
  // marker and may spawn the provider. Help and malformed input need neither.
  const command = parseAccountCommand(runtimeArguments);
  const profile = currentWorkspaceExecutionProfile();
  // Background reads use the same managed account namespace as task calls.
  // Treating a source as an ordinary human here would import that OS user's
  // legacy sessions before any explicit assistant/company account binding.
  const assistant = ["digital_assistant", "digital_assistant_source"].includes(profile?.kind);
  if (profile?.retiredReconcile && command && (command.operation !== 'list' || command.help))
    throw Object.assign(new Error('ASSISTANT_CAPABILITY_UNAVAILABLE'), {code:'ASSISTANT_CAPABILITY_UNAVAILABLE'});
  let accountCreation = null;
  if (assistant && command?.operation && command.operation !== "list") {
    // A task/read profile cannot authorize setup. The native source-owner
    // profile may admit one exact new EMPTY entry or owner-reviewed extra-company
    // bind; it repeats identity/deadline/scope and never admits legacy import.
    if (!["digital_assistant_source","digital_assistant"].includes(profile.kind) || typeof profile.authorizeAccountCreation !== "function")
      throw Object.assign(new Error("ASSISTANT_SKILL_SETUP_REQUIRED"), {code:"ASSISTANT_SKILL_SETUP_REQUIRED"});
    accountCreation = await profile.authorizeAccountCreation(command,{companyId:executionContext.companyId,projectId:executionContext.projectId??null,
      skillId:artifact.skillId,memberId:executionContext.localIdentity?.memberId,connectionId:executionContext.localIdentity?.connectionId??null});
    const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
    if(command.operation==='bind'){
      if(!accountCreation||Object.keys(accountCreation).sort().join(',')!=='bindingOrigin,bindingRequestId'
        ||!uuid.test(accountCreation.bindingRequestId)||!accountCreation.bindingOrigin
        ||Object.keys(accountCreation.bindingOrigin).sort().join(',')!=='companyId,memberId'
        ||!uuid.test(accountCreation.bindingOrigin.companyId)||!uuid.test(accountCreation.bindingOrigin.memberId))
        throw Object.assign(new Error("ASSISTANT_SKILL_SETUP_REQUIRED"),{code:"ASSISTANT_SKILL_SETUP_REQUIRED"});
      const bindingOriginScope=accountScope({origin,skillId:artifact.skillId,...accountCreation.bindingOrigin}).company;
      accountCreation={bindingRequestId:accountCreation.bindingRequestId,bindingOriginScope};
    }else if(profile.interactiveLocal===true&&command.operation!=='create'){
      if(!accountCreation||Object.keys(accountCreation).join(',')!=='mutationRequestId'||!uuid.test(accountCreation.mutationRequestId))
        throw Object.assign(new Error("ASSISTANT_SKILL_SETUP_REQUIRED"),{code:"ASSISTANT_SKILL_SETUP_REQUIRED"});
      accountCreation=null;
    }else if(!accountCreation||Object.keys(accountCreation).join(',')!=='creationRequestId'||!uuid.test(accountCreation.creationRequestId))
      throw Object.assign(new Error("ASSISTANT_SKILL_SETUP_REQUIRED"),{code:"ASSISTANT_SKILL_SETUP_REQUIRED"});
  }
  if (command?.help) {
    output({ ok: true, help: command.help }); return { handled: true };
  }
  if (command?.operation === 'remove' && !supportsSkillAccountRemoval(artifact))
    throw Object.assign(new Error('ACCOUNT_REMOVAL_UNSUPPORTED'), { code: 'ACCOUNT_REMOVAL_UNSUPPORTED' });
  const parsed = command ? null : splitAccountArguments(runtimeArguments);
  const scope = accountScope({ origin, skillId: artifact.skillId, companyId: executionContext.companyId,
    memberId: executionContext.localIdentity?.memberId,
    connectionId: executionContext.localIdentity?.connectionId ?? null });
  if (assistant) {
    if (typeof profile.resolveSkillCatalogueDirectory !== "function") denyWorkspaceExecutionProfile();
    catalogueDirectory = await profile.resolveSkillCatalogueDirectory(catalogueDirectory);
  }
  const catalogue = createAccountCatalogue({ directory: catalogueDirectory, scope,
    boundMutationsOnly: assistant && profile.interactiveLocal===true, io: {
    ensureDirectory: ensurePrivateDirectory, read: readPrivateJsonFile, write: writePrivateJsonFile,
    checkDirectory: directory => assertPrivatePathKind(directory, "directory"),
  } });
  // A managed identity never silently imports the logged-in human's old local
  // accounts. The owner must configure/bind its accounts explicitly. Ordinary
  // users retain the existing migration, catalogue and storage implementation.
  // Protected setup also calls this helper for the revision that precedes its
  // authorized account CAS. Keep that path on its original migration logic.
  const taskInventory = (existingInventoryOnly || profile?.retiredReconcile) && profile?.kind === 'digital_assistant'
    && profile.interactiveLocal !== true && command?.operation === 'list';
  if (!taskInventory && !profile?.retiredReconcile)
    await catalogue.importOnce(assistant ? async () => [] : () => discover({ artifact, runtimeDirectory, executionContext }));
  const allowUnboundGuest = !profile && !executionContext.companyConnection
    && supportsSkillVisualGuestProfile(artifact);
  if (command?.operation === 'list') {
    // Managed identities retain their bound-only view and native setup route.
    // The ordinary device inventory describes choices, never authority to bind.
    const listed = await catalogue.list({
      existingOnly: taskInventory, includeSelection: !assistant, allowUnboundGuest,
    });
    const accounts = assistant ? listed.accounts.filter(account => account.bound) : listed.accounts;
    // A scoped native Telegram source can identify an account even when the
    // locally installed entries share a display name. Keep the real list
    // intact. Failure to read current native configuration gives no hint.
    const configuredTelegramSource = assistant && !profile.retiredReconcile && artifact.skillId === 'telegram-mtproto'
      && typeof profile.describeTelegramTaskAccount === 'function'
      ? await profile.describeTelegramTaskAccount({ companyId: executionContext.companyId,
        projectId: executionContext.projectId ?? null, accounts }).catch(() => null)
      : null;
    output({ ok: true, ...listed, accounts, ...(configuredTelegramSource ? { configuredTelegramSource } : {}) });
    if (profile?.retiredReconcile) return { handled: true, verifyLocalAccount: async () => {
      if ((await catalogue.list({existingOnly:true})).revision !== listed.revision)
        throw Object.assign(new Error('ACCOUNT_CATALOGUE_CONFLICT'), {code:'ACCOUNT_CATALOGUE_CONFLICT'});
    } };
    return { handled: true };
  }
  if (command) {
    const result = command.operation === 'remove'
      ? await catalogue.remove({ ...command, cleanup: async account => {
        const captured = await runMaterializedAgentSkill({ artifact, runtimeDirectory,
          executionContext: { ...executionContext, account }, runtimeArguments: ['__trelio_account_remove'],
          captureOutput: true, captureMode: 'account_removal', timeoutMs: 20_000 });
        // Never return provider output or accept a generic process exit as
        // proof of erasure. Keep the exact receipt bounded and value-free.
        let receipt;
        try { receipt = JSON.parse(captured.stdout); } catch { /* Fail closed below. */ }
        if (captured.stdout.length > 256 || receipt?.schemaVersion !== 1 || receipt?.removed !== true
          || receipt?.accountId !== account.id || Object.keys(receipt).sort().join(',') !== 'accountId,removed,schemaVersion')
          throw Object.assign(new Error('ACCOUNT_REMOVAL_UNVERIFIED'), { code: 'ACCOUNT_REMOVAL_UNVERIFIED' });
      } })
      : await catalogue.change({ ...command, ...(accountCreation??{}), id: command.id ?? (command.operation === 'create' ? crypto.randomUUID() : null) });
    const listed=await catalogue.list();
    output({ ok: true, ...result, ...listed, ...(assistant?{accounts:listed.accounts.filter(account=>account.bound)}:{}) }); return { handled: true };
  }
  const account = await catalogue.select(parsed.accountId, { allowUnboundGuest, existingOnly:Boolean(profile?.retiredReconcile) });
  return { handled: false, account, runtimeArguments: parsed.providerArguments,
    ...(profile?.retiredReconcile ? { verifyLocalAccount: async () => {
      const current = await catalogue.select(parsed.accountId, {existingOnly:true});
      if (current.id !== account.id || current.providerRef !== account.providerRef)
        throw Object.assign(new Error('ACCOUNT_CATALOGUE_CONFLICT'), {code:'ACCOUNT_CATALOGUE_CONFLICT'});
    } } : {}),
    ...(account === null ? { visualGuestProfile: true } : {}) };
};

/** Discovery shares account identity, namespace and protected I/O with actual
 * execution, but never imports/migrates, changes bindings or reads credentials.
 * Managed profiles must retain their own catalogue instead of borrowing the
 * interactive OS user's account state. */
export const observeSkillAccount = async (identity) => {
  const profile = currentWorkspaceExecutionProfile();
  let directory = CONFIG_DIRECTORY;
  if (profile) {
    if (typeof profile.resolveSkillCatalogueDirectory !== 'function') return { state: 'not_checked' };
    directory = await profile.resolveSkillCatalogueDirectory(directory);
  }
  return createAccountCatalogue({ directory, scope: accountScope(identity), io: {
    checkDirectory: value => assertPrivatePathKind(value, 'directory'), read: readPrivateJsonFile,
  } }).observe();
};

const getCachedObjectPath = (sha256) => {
  if (!SHA256_PATTERN.test(String(sha256 || ""))) {
    throw new Error("Некорректный SHA-256 для локального cache.");
  }

  return path.join(OBJECT_CACHE_DIRECTORY, sha256.slice(0, 2), sha256);
};

const validateCachedObject = async (pointer) => {
  const cachePath = getCachedObjectPath(pointer.sha256);

  try {
    const stat = await fs.lstat(cachePath);

    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== pointer.sizeBytes) {
      await fs.rm(cachePath, { force: true });
      return null;
    }

    const digest = await hashFile(cachePath);

    if (digest.sha256 !== pointer.sha256 || digest.sizeBytes !== pointer.sizeBytes) {
      // Cache считается недоверенным локальным ускорителем: любое расхождение
      // удаляем до повторной загрузки и никогда не копируем в Run snapshot.
      await fs.rm(cachePath, { force: true });
      return null;
    }

    const now = new Date();
    await fs.utimes(cachePath, now, now).catch(() => undefined);
    return cachePath;
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
};

const downloadResponseIntoCache = async (response, pointer) => {
  if (!response.body) {
    throw new Error("Trelio вернул пустой поток файлового объекта папки.");
  }

  const cachePath = getCachedObjectPath(pointer.sha256);
  const cacheDirectory = path.dirname(cachePath);
  await fs.mkdir(cacheDirectory, { recursive: true, mode: 0o700 });
  const temporaryPath = path.join(
    cacheDirectory,
    `.${pointer.sha256}.download-${crypto.randomUUID()}`,
  );
  const hash = crypto.createHash("sha256");
  let receivedBytes = 0;
  const verifier = new Transform({
    transform(chunk, _encoding, callback) {
      receivedBytes += chunk.byteLength;

      if (receivedBytes > pointer.sizeBytes) {
        callback(new Error(`Файловый объект папки ${pointer.sha256} превысил заявленный размер.`));
        return;
      }

      hash.update(chunk);
      callback(null, chunk);
    },
  });

  try {
    await pipeline(
      Readable.fromWeb(response.body),
      verifier,
      createWriteStream(temporaryPath, { flags: "wx", mode: 0o600 }),
    );

    if (receivedBytes !== pointer.sizeBytes || hash.digest("hex") !== pointer.sha256) {
      throw new Error(`Файловый объект папки ${pointer.sha256} не прошёл локальную проверку.`);
    }

    try {
      await fs.rename(temporaryPath, cachePath);
    } catch (error) {
      if (error.code !== "EEXIST" && error.code !== "ENOTEMPTY") {
        throw error;
      }

      // Параллельный Run мог первым опубликовать тот же digest. Доверяем ему
      // только после полной повторной проверки, как обычному cache hit.
      const concurrentCachePath = await validateCachedObject(pointer);

      if (!concurrentCachePath) {
        throw new Error(`Параллельная публикация cache object ${pointer.sha256} повреждена.`);
      }
    }
  } finally {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
  }

  const verifiedCachePath = await validateCachedObject(pointer);

  if (!verifiedCachePath) {
    throw new Error(`Файловый объект папки ${pointer.sha256} не появился в cache после проверки.`);
  }

  return verifiedCachePath;
};

const copyCachedObjectToDestination = async (cachePath, destination, pointer) => {
  const parentDirectory = path.dirname(destination);
  const temporaryPath = path.join(
    parentDirectory,
    `.${path.basename(destination)}.materialize-${crypto.randomUUID()}`,
  );

  try {
    // clonefile/reflink экономит место между Run, но не создаёт mutable hardlink.
    // На неподдерживаемой ФС COPYFILE_FICLONE падает, после чего используем
    // обычную независимую копию.
    try {
      await fs.copyFile(cachePath, temporaryPath, fsConstants.COPYFILE_FICLONE);
    } catch (error) {
      if (error.code !== "ENOTSUP" && error.code !== "EXDEV" && error.code !== "EINVAL") {
        throw error;
      }
      await fs.copyFile(cachePath, temporaryPath);
    }

    const copied = await hashFile(temporaryPath);

    if (copied.sha256 !== pointer.sha256 || copied.sizeBytes !== pointer.sizeBytes) {
      throw new Error(`Локальная копия файлового объекта папки ${pointer.sha256} повреждена.`);
    }

    if (process.platform === "win32") {
      await fs.rm(destination, { force: true });
    }
    await fs.rename(temporaryPath, destination);
  } finally {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
  }
};

const ensureCachedWorkspaceObject = async ({ pointer, fetchResponse }) => {
  const cachedPath = await validateCachedObject(pointer);

  if (cachedPath) {
    return { cachePath: cachedPath, cacheHit: true };
  }

  const response = await fetchResponse();
  return {
    cachePath: await downloadResponseIntoCache(response, pointer),
    cacheHit: false,
  };
};

export const inspectWorkspaceFile = async (filePath) => {
  const fileStat = await fs.lstat(filePath);

  if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
    throw new Error(`Папка содержит неподдерживаемый тип файла: ${filePath}`);
  }

  if (fileStat.size <= MAX_INLINE_TEXT_BYTES) {
    const bytes = await fs.readFile(filePath);

    if (isUtf8(bytes) && !bytes.includes(0)) {
      return { external: false, sizeBytes: bytes.byteLength };
    }

    return {
      external: true,
      ...(await hashFile(filePath)),
    };
  }

  return {
    external: true,
    ...(await hashFile(filePath)),
  };
};

const listTrackedWorkspacePaths = async (workspaceDirectory) => {
  const result = await runGit(["ls-files", "-z"], { cwd: workspaceDirectory });
  return result.stdout.split("\0").filter(Boolean);
};

export const assertMaterializedWorkspaceFileTypes = async (workspaceDirectory) => {
  const trackedPaths = await listTrackedWorkspacePaths(workspaceDirectory);

  for (const filePath of trackedPaths) {
    const metadata = await fs.lstat(path.join(workspaceDirectory, filePath));

    // A Git symlink can point outside the inspection root even though its path
    // is tracked. Read-only accepted snapshots therefore admit regular files
    // only; otherwise an agent could follow legacy content into unrelated
    // local data, and chmod must never follow that link while hardening.
    if (!metadata.isFile() || metadata.isSymbolicLink()) {
      throw new Error(`Папка содержит неподдерживаемый тип файла: ${filePath}`);
    }
  }
};

const isForbiddenWorkspaceSecretPath = (filePath) => {
  const normalized = filePath.replaceAll("\\", "/").toLowerCase();
  const segments = normalized.split("/");
  const basename = segments.at(-1) || "";

  return segments.includes(".ssh")
    || segments.includes(".aws")
    || basename === ".env"
    || basename.startsWith(".env.")
    || basename === "credentials.json"
    || basename === "secrets.json"
    || basename === "id_rsa"
    || basename === "id_ed25519"
    || basename.endsWith(".p12")
    || basename.endsWith(".pfx")
    || basename.endsWith(".key");
};

export const readGitTreeEntry = async (workspaceDirectory, revision, filePath, options = {}) => {
  const output = (await runGit(
    ["ls-tree", "-r", "-z", revision, "--", filePath],
    { ...options, cwd: workspaceDirectory },
  )).stdout.split("\0").find(Boolean);

  if (!output) {
    return null;
  }

  const tabIndex = output.indexOf("\t");
  const [mode, objectType, objectId] = output.slice(0, tabIndex).split(" ");
  const returnedPath = output.slice(tabIndex + 1);

  if (
    tabIndex < 0
    || returnedPath !== filePath
    || !/^[0-7]{6}$/u.test(mode)
    || !GIT_OBJECT_PATTERN.test(objectId)
  ) {
    throw new Error(`Git вернул некорректную запись дерева для ${filePath}.`);
  }

  return { mode, objectType, objectId };
};

// The server cannot read encrypted Git trees. Check the exact committed
// candidate locally, including promotion of a previously saved draft. The
// blob comparison preserves historical oversized context during unrelated edits.
export const readEncryptedWorkspaceContextWarning = async (workspaceDirectory, baseHead, candidateHead) => {
  const [base, candidate] = await Promise.all([
    readGitTreeEntry(workspaceDirectory, baseHead, WORKSPACE_CONTEXT_FILE_NAME),
    readGitTreeEntry(workspaceDirectory, candidateHead, WORKSPACE_CONTEXT_FILE_NAME),
  ]);
  if (candidate?.objectType !== "blob" || candidate.objectId === base?.objectId) return null;

  const { stdout } = await runGit(["cat-file", "-s", candidate.objectId], { cwd: workspaceDirectory });
  const sizeBytes = Number(stdout.trim());
  if (!/^\d+$/u.test(stdout.trim()) || !Number.isSafeInteger(sizeBytes)) {
    throw new Error("Git вернул некорректный размер WORKSPACE_CONTEXT.md.");
  }
  if (sizeBytes < WORKSPACE_CONTEXT_WARNING_BYTES) return null;

  const warning = `${WORKSPACE_CONTEXT_FILE_NAME}: ${sizeBytes} байт из ${WORKSPACE_CONTEXT_MAX_BYTES}. `
    + "Перенесите выгрузки, длинные таблицы и подробности в отдельные файлы папки. "
    + "В корне оставьте краткие выводы, относительные ссылки и пояснения, когда их открывать.";
  if (sizeBytes > WORKSPACE_CONTEXT_MAX_BYTES) {
    throw new Error(`WORKSPACE_CONTEXT_TOO_LARGE: ${warning} Затем повторите сохранение в том же Run.`);
  }
  return warning;
};

const isExactLegacyWorkspaceMetadataRemoval = async ({
  workspaceDirectory,
  baseHead,
  protectedChanges,
}) => {
  if (
    protectedChanges.length !== 1
    || protectedChanges[0] !== ".trelio/workspace.json"
  ) {
    return false;
  }

  const roots = (await runGit(
    ["rev-list", "--max-parents=0", "--reverse", baseHead],
    { cwd: workspaceDirectory },
  )).stdout.split(/\r?\n/u).filter(Boolean);

  if (roots.length !== 1) {
    return false;
  }

  const [rootEntry, baseEntry, candidatePaths] = await Promise.all([
    readGitTreeEntry(workspaceDirectory, roots[0], ".trelio/workspace.json"),
    readGitTreeEntry(workspaceDirectory, baseHead, ".trelio/workspace.json"),
    runGit(["ls-files", "-z", "--", ".trelio/workspace.json"], {
      cwd: workspaceDirectory,
    }),
  ]);

  return Boolean(
    rootEntry
    && baseEntry
    && !candidatePaths.stdout
    && rootEntry.mode === "100644"
    && baseEntry.mode === "100644"
    && rootEntry.objectType === "blob"
    && baseEntry.objectType === "blob"
    && rootEntry.objectId === baseEntry.objectId,
  );
};

/**
 * The server deliberately cannot inspect an encrypted Git tree.  The local
 * bridge therefore owns the same fail-closed path/type/secret checks before
 * it seals a full snapshot.  These checks run after `git add`, so they inspect
 * the exact candidate rather than an earlier filesystem view.
 */
export const assertEncryptedCandidateSafe = async ({ workspaceDirectory, baseHead, storageLimits = null }) => {
  const trackedPaths = await listTrackedWorkspacePaths(workspaceDirectory);

  if (trackedPaths.length > (storageLimits?.maxFiles ?? MAX_ENCRYPTED_WORKSPACE_FILE_COUNT)) {
    throw new Error("Зашифрованная папка содержит слишком много файлов.");
  }

  let totalBytes = 0;

  for (const filePath of trackedPaths) {
    const segments = filePath.split("/");
    const hasGitControlSegment = segments.some(
      (segment) => segment.toLowerCase().replace(/[ .]+$/gu, "") === ".git",
    );

    if (
      !filePath
      || filePath.length > 2048
      || filePath.startsWith("/")
      || filePath.includes("\\")
      || segments.includes("..")
      || /[<>:"|?*]/u.test(filePath)
      || /[\u0000-\u001f\u007f]/u.test(filePath)
      || hasGitControlSegment
    ) {
      throw new Error(`Папка содержит небезопасный путь: ${filePath}`);
    }
    if (isForbiddenWorkspaceSecretPath(filePath)) {
      throw new Error(`Папка содержит запрещённый secret path: ${filePath}`);
    }

    const fileStat = await fs.lstat(path.join(workspaceDirectory, filePath));

    if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
      throw new Error(`Папка содержит неподдерживаемый тип файла: ${filePath}`);
    }
    totalBytes += fileStat.size;
    if (storageLimits && fileStat.size > storageLimits.maxFileBytes) {
      throw new Error(`Файл ${filePath} превышает лимит компании: ${fileStat.size} из ${storageLimits.maxFileBytes} байт.`);
    }

    if (fileStat.size <= MAX_INLINE_TEXT_BYTES) {
      const bytes = await fs.readFile(path.join(workspaceDirectory, filePath));

      if (
        isUtf8(bytes)
        && !bytes.includes(0)
        && /BEGIN ([A-Z0-9 ]+ )?PRIVATE KEY|AKIA[0-9A-Z]{16}/u.test(bytes.toString("utf8"))
      ) {
        throw new Error(`Candidate похож на приватный ключ или долгоживущий credential: ${filePath}`);
      }
    }

    if (!storageLimits && totalBytes > MAX_ENCRYPTED_WORKSPACE_TREE_BYTES) {
      throw new Error("Зашифрованная папка превышает локальный лимит полного снимка.");
    }
  }

  if (GIT_OBJECT_PATTERN.test(String(baseHead || ""))) {
    const protectedChanges = (await runGit([
      "diff",
      "--cached",
      "--name-only",
      "-z",
      baseHead,
      "--",
      "AGENTS.md",
      "CLAUDE.md",
      ".trelio",
    ], { cwd: workspaceDirectory })).stdout.split("\0").filter(Boolean);
    const allowsLegacyWorkspaceMetadataRemoval = protectedChanges.length > 0
      && await isExactLegacyWorkspaceMetadataRemoval({
        workspaceDirectory,
        baseHead,
        protectedChanges,
      });

    if (protectedChanges.length > 0 && !allowsLegacyWorkspaceMetadataRemoval) {
      throw new Error("Candidate изменяет защищённые control-файлы папки.");
    }
  }

};

const readGitRevisionFileBytes = async ({ workspaceDirectory, workspaceHead, filePath }) => {
  const resolvedGit = await requireGitRuntime();
  try {
    const { stdout } = await execFileAsync(
      resolvedGit.gitPath,
      [
        "-c",
        `core.hooksPath=${GIT_DISABLED_HOOKS_PATH}`,
        "-c",
        "init.templateDir=",
        "-c",
        "core.longpaths=true",
        "show",
        `${workspaceHead}:${filePath}`,
      ],
      {
        cwd: workspaceDirectory,
        encoding: "buffer",
        maxBuffer: ENCRYPTED_WORKSPACE_MAX_MANIFEST_BYTES,
        env: {
          ...process.env,
          GIT_CONFIG_GLOBAL: GIT_DISABLED_GLOBAL_CONFIG_PATH,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_TERMINAL_PROMPT: "0",
          GIT_PAGER: "cat",
        },
      },
    );
    return Buffer.from(stdout);
  } catch (error) {
    const detail = String(error.stderr || error.stdout || error.message).trim();
    throw new Error(`Не удалось прочитать exact Git blob ${filePath}: ${detail}`);
  }
};

/** Inspect immutable Git blobs with bounded memory, including large binary sources. */
const inspectGitRevisionFile = async ({ workspaceDirectory, workspaceHead, filePath, text = false }) => {
  const resolvedGit = await requireGitRuntime();
  const child = spawn(resolvedGit.gitPath, ["-c", `core.hooksPath=${GIT_DISABLED_HOOKS_PATH}`,
    "-c", "init.templateDir=", "-c", "core.longpaths=true", "show", `${workspaceHead}:${filePath}`], {
    cwd: workspaceDirectory, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_CONFIG_GLOBAL: GIT_DISABLED_GLOBAL_CONFIG_PATH,
      GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat", GIT_NO_REPLACE_OBJECTS: "1" },
  });
  // Attach completion/error handlers before consuming either stream. Kill on
  // invalid UTF-8 so a failing consumer cannot leave Git blocked on a full pipe.
  const completion = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error(`Git blob ${filePath}: exit ${code}.`)));
  });
  completion.catch(() => undefined);
  child.stderr.resume();
  const hash = crypto.createHash("sha256");
  const decoder = text ? new TextDecoder("utf-8", { fatal: true }) : null;
  try {
    for await (const chunk of child.stdout) {
      hash.update(chunk);
      if (decoder) {
        if (chunk.includes(0)) throw new Error(`Текстовый derived artifact ${filePath} содержит NUL bytes.`);
        decoder.decode(chunk, { stream: true });
      }
    }
    decoder?.decode();
    await completion;
    return { sha256: hash.digest("hex") };
  } catch (error) {
    child.kill();
    await completion.catch(() => undefined);
    throw new Error(`Не удалось проверить exact Git blob ${filePath}: ${error.message}`);
  }
};

const hasExactJsonKeys = (value, expectedKeys) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const actualKeys = Object.keys(value).sort();
  const sortedExpectedKeys = [...expectedKeys].sort();
  return actualKeys.length === sortedExpectedKeys.length
    && actualKeys.every((key, index) => key === sortedExpectedKeys[index]);
};

const normalizeDerivedManifestText = (value, fieldName, maximumLength) => {
  if (typeof value !== "string") {
    throw new Error(`Derived manifest ${fieldName} должен быть строкой.`);
  }
  const normalized = value.trim();
  if (!normalized || normalized.length > maximumLength) {
    throw new Error(`Derived manifest ${fieldName} имеет недопустимую длину.`);
  }
  return normalized;
};

const assertSafeDerivedManifestPath = (filePath, fieldName) => {
  if (
    filePath.startsWith("/")
    || filePath.includes("\\")
    || filePath.split("/").includes("..")
    || /[\u0000-\u001f\u007f]/u.test(filePath)
  ) {
    throw new Error(`Derived manifest ${fieldName} содержит небезопасный путь.`);
  }
};

/**
 * Encrypted candidates cannot be inspected by the backend. The trusted bridge
 * therefore applies the same schema, path, digest and UTF-8 checks to exact
 * committed Git blobs before publishing any verification target.
 */
export const validateEncryptedAgentWorkspaceDerivedArtifacts = async ({
  workspaceDirectory,
  workspaceHead,
}) => {
  const tree = await runGit(
    ["ls-tree", "-r", "--name-only", "-z", workspaceHead],
    { cwd: workspaceDirectory },
  );
  const revisionPaths = tree.stdout.split("\0").filter(Boolean);
  const revisionPathSet = new Set(revisionPaths);
  const manifestPaths = revisionPaths.filter(
    (filePath) => filePath.startsWith("derived/")
      && filePath.endsWith("/extraction-manifest.json"),
  );
  if (manifestPaths.length > ENCRYPTED_DERIVED_ARTIFACT_MAX_COUNT) {
    throw new Error("Зашифрованная папка содержит слишком много extraction manifests.");
  }

  const manifests = [];
  const artifactPaths = new Set();
  for (const manifestPath of manifestPaths) {
    const manifestBytes = await readGitRevisionFileBytes({
      workspaceDirectory,
      workspaceHead,
      filePath: manifestPath,
    });
    let rawManifest;
    try {
      rawManifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes));
    } catch {
      throw new Error(`Derived artifact manifest ${manifestPath} не является корректным UTF-8 JSON.`);
    }
    if (
      !hasExactJsonKeys(
        rawManifest,
        rawManifest?.warnings === undefined
          ? ["schemaVersion", "source", "artifact", "extraction"]
          : ["schemaVersion", "source", "artifact", "extraction", "warnings"],
      )
      || rawManifest.schemaVersion !== 1
      || !hasExactJsonKeys(rawManifest.source, ["path", "digest"])
      || !hasExactJsonKeys(rawManifest.artifact, ["path", "type"])
      || !hasExactJsonKeys(rawManifest.extraction, ["method", "verificationStatus"])
    ) {
      throw new Error(`Derived artifact manifest ${manifestPath} не соответствует schemaVersion=1.`);
    }
    const sourcePath = normalizeDerivedManifestText(rawManifest.source.path, "source.path", 2048);
    const sourceDigest = normalizeDerivedManifestText(rawManifest.source.digest, "source.digest", 71);
    const artifactPath = normalizeDerivedManifestText(rawManifest.artifact.path, "artifact.path", 2048);
    const artifactType = normalizeDerivedManifestText(rawManifest.artifact.type, "artifact.type", 64);
    const extractionMethod = normalizeDerivedManifestText(
      rawManifest.extraction.method,
      "extraction.method",
      64,
    );
    const verificationStatus = rawManifest.extraction.verificationStatus;
    if (
      !/^sha256:[0-9a-f]{64}$/u.test(sourceDigest)
      || !["machine_extracted", "agent_visually_checked"].includes(verificationStatus)
    ) {
      throw new Error(`Derived artifact manifest ${manifestPath} содержит недопустимый digest/status.`);
    }
    let warnings;
    if (rawManifest.warnings !== undefined) {
      if (!Array.isArray(rawManifest.warnings) || rawManifest.warnings.length > 100) {
        throw new Error(`Derived artifact manifest ${manifestPath} содержит недопустимый warnings.`);
      }
      warnings = rawManifest.warnings.map((warning) => (
        normalizeDerivedManifestText(warning, "warnings[]", 2000)
      ));
    }
    assertSafeDerivedManifestPath(sourcePath, "source.path");
    assertSafeDerivedManifestPath(artifactPath, "artifact.path");
    if (
      !artifactPath.startsWith("derived/")
      || artifactPath === manifestPath
      || !revisionPathSet.has(sourcePath)
      || !revisionPathSet.has(artifactPath)
      || artifactPaths.has(artifactPath)
    ) {
      throw new Error(
        `Derived artifact manifest ${manifestPath} ссылается на отсутствующий или повторный artifact/source.`,
      );
    }
    artifactPaths.add(artifactPath);
    const source = await inspectGitRevisionFile({
      workspaceDirectory,
      workspaceHead,
      filePath: sourcePath,
    });
    const actualSourceDigest = `sha256:${source.sha256}`;
    if (actualSourceDigest !== sourceDigest) {
      throw new Error(`Derived artifact manifest ${manifestPath} не совпадает с source digest.`);
    }
    if (/\.(?:md|txt|csv|json)$/iu.test(artifactPath)) {
      await inspectGitRevisionFile({
        workspaceDirectory,
        workspaceHead,
        filePath: artifactPath,
        text: true,
      });
    }
    const manifest = {
      schemaVersion: 1,
      source: { path: sourcePath, digest: sourceDigest },
      artifact: { path: artifactPath, type: artifactType },
      extraction: { method: extractionMethod, verificationStatus },
      ...(warnings ? { warnings } : {}),
    };
    manifests.push({
      manifestPath,
      sourcePath,
      sourceDigest,
      artifactPath,
      artifactType,
      extractionMethod,
      verificationStatus,
      manifestJson: manifest,
    });
  }
  return manifests;
};

export const buildEncryptedDerivedArtifactsDigest = (artifacts) => (
  crypto.createHash("sha256")
    .update(canonicalJson([...artifacts].sort((left, right) => left.id.localeCompare(right.id))))
    .digest("hex")
);

const buildEncryptedDerivedArtifactPayload = async ({ manifest, metadata, companyEncryption }) => {
  const entityId = crypto.randomUUID();
  const encrypted = await encryptCompanyPayload({
    payload: {
      suite: COMPANY_ENCRYPTION_SUITE,
      version: 1,
      source: {
        kind: "agent_workspace_derived_artifact",
        runId: metadata.runId,
        workspaceHead: metadata.candidateHead,
      },
      values: {
        source_path: manifest.sourcePath,
        source_digest: manifest.sourceDigest,
        artifact_path: manifest.artifactPath,
        artifact_type: manifest.artifactType,
        extraction_method: manifest.extractionMethod,
        manifest_json: manifest.manifestJson,
      },
    },
    scopePublicEncryptionJwk: companyEncryption.runtime.scope.publicEncryptionJwk,
    aad: {
      companyId: companyEncryption.runtime.company.id,
      scopeId: companyEncryption.runtime.scope.id,
      scopeEpoch: companyEncryption.runtime.scope.epoch,
      entityType: ENCRYPTED_DERIVED_ARTIFACT_ENTITY_TYPE,
      entityId,
      entityRevision: 1,
      purpose: "content",
    },
  });
  const payload = {
    ...encrypted,
    scopeId: companyEncryption.runtime.scope.id,
    scopeEpoch: companyEncryption.runtime.scope.epoch,
    entityType: ENCRYPTED_DERIVED_ARTIFACT_ENTITY_TYPE,
    entityId,
    entityRevision: 1,
    writerDeviceId: companyEncryption.runtime.device.id,
  };
  payload.signature = await signCompanyEncryptionRecord(
    companyEncryption.device.privateKeys.signingPrivateKey,
    buildAgentEncryptedPayloadSignatureRecord(payload),
  );
  return {
    payload,
    artifact: {
      id: entityId,
      verificationStatus: manifest.verificationStatus,
      ciphertextSha256: payload.ciphertextSha256,
    },
  };
};

const isReusableEncryptedDerivedArtifactInventory = ({ cached, workspaceHead, manifests }) => {
  if (
    cached?.schemaVersion !== 1
    || cached.workspaceHead !== workspaceHead
    || !Array.isArray(cached.artifacts)
    || !Array.isArray(cached.payloads)
    || cached.artifacts.length !== manifests.length
    || cached.payloads.length !== manifests.length
  ) return false;
  const valid = cached.artifacts.every((artifact, index) => (
    UUID_PATTERN.test(String(artifact?.id || ""))
    && artifact.verificationStatus === manifests[index]?.verificationStatus
    && /^[0-9a-f]{64}$/u.test(String(artifact.ciphertextSha256 || ""))
    && cached.payloads[index]?.entityId === artifact.id
    && cached.payloads[index]?.entityType === ENCRYPTED_DERIVED_ARTIFACT_ENTITY_TYPE
    && cached.payloads[index]?.ciphertextSha256 === artifact.ciphertextSha256
  ));
  return valid
    && cached.derivedArtifactsSha256 === buildEncryptedDerivedArtifactsDigest(cached.artifacts);
};

const prepareEncryptedDerivedArtifactInventory = async ({
  metadata,
  companyEncryption,
  workspaceHead,
}) => {
  const manifests = await validateEncryptedAgentWorkspaceDerivedArtifacts({
    workspaceDirectory: metadata.workspaceDirectory,
    workspaceHead,
  });
  const cached = metadata.encryptedDerivedArtifacts;
  if (isReusableEncryptedDerivedArtifactInventory({ cached, workspaceHead, manifests })) {
    return { inventory: cached, manifests };
  }
  const encryptedArtifacts = [];
  for (const manifest of manifests) {
    encryptedArtifacts.push(await buildEncryptedDerivedArtifactPayload({
      manifest,
      metadata: { ...metadata, candidateHead: workspaceHead },
      companyEncryption,
    }));
  }
  const artifacts = encryptedArtifacts.map((entry) => entry.artifact);
  return {
    manifests,
    inventory: {
      schemaVersion: 1,
      workspaceHead,
      artifacts,
      payloads: encryptedArtifacts.map((entry) => entry.payload),
      derivedArtifactsSha256: buildEncryptedDerivedArtifactsDigest(artifacts),
    },
  };
};

const stageEncryptedDerivedArtifactInventory = async ({
  metadata,
  origin,
  token,
  companyEncryption,
  inventory,
}) => {
  // Staging carries protected markers/ciphertext as well as native Run refs.
  // Keep it on the SAME server-selected encrypted data plane as the payload
  // batch and candidate; a canonical-origin fallback is not a retry route.
  const requestOrigin = resolveCompanyEncryptionRequestOrigin(origin, companyEncryption);
  const record = buildEncryptedAgentWorkspaceDerivedArtifactsRecord({
    companyId: companyEncryption.runtime.company.id,
    workspaceId: requireUuid(metadata.workspaceId, "workspace"),
    runId: requireUuid(metadata.runId, "run"),
    baseHead: metadata.baseHead,
    workspaceHead: inventory.workspaceHead,
    scopeId: companyEncryption.runtime.scope.id,
    scopeEpoch: companyEncryption.runtime.scope.epoch,
    writerDeviceId: companyEncryption.runtime.device.id,
    fencingToken: Number(metadata.fencingToken),
    derivedArtifactsSha256: inventory.derivedArtifactsSha256,
  });
  const signature = await signCompanyEncryptionRecord(
    companyEncryption.device.privateKeys.signingPrivateKey,
    record,
  );
  const submitStage = async () => readJsonResponse(await request(
      requestOrigin,
      token,
      `/api/agent-workspaces/runs/${metadata.runId}/encrypted-derived-artifacts`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          leaseId: metadata.leaseId,
          fencingToken: Number(metadata.fencingToken),
          baseHead: metadata.baseHead,
          workspaceHead: inventory.workspaceHead,
          scopeId: companyEncryption.runtime.scope.id,
          scopeEpoch: companyEncryption.runtime.scope.epoch,
          writerDeviceId: companyEncryption.runtime.device.id,
          artifacts: inventory.artifacts,
          signature,
        }),
      },
    ));

  let result;
  try {
    // Probe the signed stage before any payload write. A replay whose payloads
    // already exist completes in this first call without redundant upload.
    result = await submitStage();
  } catch (error) {
    if (!shouldUploadEncryptedDerivedArtifactPayloads(error)) {
      throw error;
    }
    // Payload writes are capped at 100 per request by the company encryption
    // transport. Persisted ciphertext makes every batch an exact replay after
    // a lost response; no plaintext manifest is written to local metadata.
    for (let offset = 0; offset < inventory.payloads.length; offset += 100) {
      await readJsonResponse(await request(
        requestOrigin,
        token,
        "/api/agent-workspaces/encryption/payloads",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            companySlug: companyEncryption.runtime.company.slug,
            writerDeviceId: companyEncryption.runtime.device.id,
            runId: metadata.runId,
            payloads: inventory.payloads.slice(offset, offset + 100),
          }),
        },
      ));
    }
    result = await submitStage();
  }
  if (
    result?.workspaceHead !== inventory.workspaceHead
    || result?.derivedArtifactsSha256 !== inventory.derivedArtifactsSha256
    || canonicalJson(result?.artifacts) !== canonicalJson(
      [...inventory.artifacts].sort((left, right) => left.id.localeCompare(right.id)),
    )
  ) {
    throw new Error("Trelio вернул другой encrypted derived-artifact inventory.");
  }
  return result;
};

export const shouldUploadEncryptedDerivedArtifactPayloads = (error) => (
  error instanceof TrelioApiError
  && error.statusCode === 409
  && error.code === "ENCRYPTED_DERIVED_ARTIFACT_PAYLOADS_MISSING"
);

const downloadAndVerifyWorkspaceObject = async ({
  origin,
  token,
  runId,
  pointer,
  destination,
}) => {
  const cached = await ensureCachedWorkspaceObject({
    pointer,
    fetchResponse: () => request(
      origin,
      token,
      `/api/agent-workspaces/runs/${runId}/objects/${pointer.sha256}`,
    ),
  });
  await copyCachedObjectToDestination(cached.cachePath, destination, pointer);
  return cached;
};

const setSkipWorktree = async (workspaceDirectory, filePaths, enabled) => {
  // Ограничиваем argv небольшими группами: workspace может содержать тысячи
  // объектов, а системный ARG_MAX отличается между macOS/Linux/Windows.
  for (let index = 0; index < filePaths.length; index += 100) {
    const chunk = filePaths.slice(index, index + 100);

    if (chunk.length > 0) {
      await runGit(
        ["update-index", enabled ? "--skip-worktree" : "--no-skip-worktree", "--", ...chunk],
        { cwd: workspaceDirectory },
      );
    }
  }
};

const materializeWorkspaceObjects = async ({
  origin,
  token,
  runId,
  workspaceDirectory,
  knownObjects = [],
}) => {
  const objectsByPath = new Map(
    knownObjects
      .filter((object) => (
        object
        && typeof object.filePath === "string"
        && SHA256_PATTERN.test(String(object.sha256 || ""))
        && Number.isSafeInteger(object.sizeBytes)
        && object.sizeBytes > 0
      ))
      .map((object) => [object.filePath, object]),
  );
  const trackedPaths = await listTrackedWorkspacePaths(workspaceDirectory);
  const trackedPathSet = new Set(trackedPaths);

  for (const filePath of trackedPaths) {
    const absolutePath = path.join(workspaceDirectory, filePath);
    const fileStat = await fs.lstat(absolutePath);

    if (!fileStat.isFile() || fileStat.size > POINTER_MAX_BYTES) {
      continue;
    }

    const pointer = parseWorkspaceObjectPointer(await fs.readFile(absolutePath));

    if (!pointer) {
      continue;
    }

    await downloadAndVerifyWorkspaceObject({
      origin,
      token,
      runId,
      pointer,
      destination: absolutePath,
    });
    objectsByPath.set(filePath, { filePath, ...pointer });
  }

  const objects = [...objectsByPath.values()]
    .filter((object) => trackedPathSet.has(object.filePath));
  await setSkipWorktree(
    workspaceDirectory,
    objects.map((object) => object.filePath),
    true,
  );
  return objects;
};

const materializeBundle = async ({ bundlePath, directory, head, branch, temporary = false, signal }) => {
  signal?.throwIfAborted();
  if (!GIT_OBJECT_PATTERN.test(head)) {
    throw new Error("Сервер вернул некорректный Git head.");
  }

  await fs.mkdir(directory, { recursive: true });
  await runGit(["init", "--initial-branch=main"], { cwd: directory, signal });
  if (temporary) {
    // A throwaway merge repository has no maintenance lifetime. A detached
    // auto-GC child can outlive fetch and race destruction of its pack files.
    await runGit(["config", "maintenance.auto", "false"], { cwd: directory, signal });
    await runGit(["config", "gc.auto", "0"], { cwd: directory, signal });
  }
  // Ни checkout, ни последующие commit не должны исполнять hooks, которые
  // могли попасть из пользовательского Git template/config на этой машине.
  await runGit(
    ["config", "core.hooksPath", GIT_DISABLED_HOOKS_PATH],
    { cwd: directory, signal },
  );
  await runGit(["config", "fetch.fsckObjects", "true"], { cwd: directory, signal });
  await runGit([
    "fetch",
    bundlePath,
    "+refs/trelio/exports/*:refs/remotes/trelio-export/*",
    "+refs/heads/*:refs/remotes/trelio-encrypted/*",
  ], { cwd: directory, signal });
  await runGit(["cat-file", "-e", `${head}^{commit}`], { cwd: directory, signal });
  await runGit(["checkout", "-B", branch, head], { cwd: directory, signal });
  await runGit(["config", "user.name", "Trelio Agent Workspace"], { cwd: directory, signal });
  await runGit(["config", "user.email", "agent-workspaces@trelio.local"], { cwd: directory, signal });
};

const fastForwardMaterializedBundle = async ({
  bundlePath,
  workspaceDirectory,
  head,
  knownObjects,
  allowHistoryReplacement = false,
  expectedLocalHead = null,
  draftRecovery = null,
}) => {
  const localHead = (await runGit(["rev-parse", "HEAD"], {
    cwd: workspaceDirectory,
  })).stdout.trim();

  if (expectedLocalHead && localHead !== expectedLocalHead) {
    throw new Error(
      "Локальная Git-история изменилась во время server sync. Автоматическая перезапись запрещена.",
    );
  }

  if (localHead === head) {
    return false;
  }

  const localStatus = await getGitStatus(workspaceDirectory, knownObjects);

  if (localStatus) {
    if (draftRecovery) {
      throw new WorkspaceDraftRecoveryRequiredError({
        ...draftRecovery,
        reasonCode: "DIRTY_WORKTREE",
        localHead,
        serverDraftHead: head,
        changes: localStatus.split("\n").filter(Boolean),
      });
    }
    throw new Error(
      "Локальный Run содержит несохранённые изменения и отстаёт от server draft. "
      + "Откройте актуальный Run в новом каталоге или перенесите изменения осознанно.",
    );
  }

  await runGit(
    [
      "fetch",
      bundlePath,
      "+refs/trelio/exports/*:refs/remotes/trelio-export/*",
      "+refs/heads/*:refs/remotes/trelio-encrypted/*",
    ],
    { cwd: workspaceDirectory },
  );
  await runGit(["cat-file", "-e", `${head}^{commit}`], { cwd: workspaceDirectory });
  if (!allowHistoryReplacement) {
    const mergeBase = (await runGit(["merge-base", localHead, head], {
      cwd: workspaceDirectory,
    })).stdout.trim();

    if (mergeBase !== localHead) {
      if (draftRecovery) {
        const committedChanges = (await runGit([
          "diff",
          "--name-status",
          "--no-renames",
          `${mergeBase}..${localHead}`,
        ], { cwd: workspaceDirectory })).stdout.split("\n").filter(Boolean);
        throw new WorkspaceDraftRecoveryRequiredError({
          ...draftRecovery,
          reasonCode: "DIVERGED_HISTORY",
          localHead,
          serverDraftHead: head,
          changes: committedChanges,
        });
      }
      throw new Error(
        "Локальная история Run расходится с server draft. Автоматическая перезапись запрещена.",
      );
    }
  }

  await setSkipWorktree(
    workspaceDirectory,
    knownObjects.map((object) => object.filePath),
    false,
  );
  for (const object of knownObjects) {
    const pointer = serializeWorkspaceObjectPointer(object);
    await fs.writeFile(path.join(workspaceDirectory, object.filePath), pointer, "utf8");
  }
  // Неотслеживаемый стандартный WORKLOG является воспроизводимым bootstrap.
  // Убираем только его exact bytes перед checkout: server draft мог уже
  // сохранить тот же путь, и Git иначе справедливо откажется перекрывать
  // untracked-файл. Пользовательскую или изменённую версию не трогаем.
  await removeGeneratedUntrackedWorklog(workspaceDirectory);
  const headBeforeCheckout = (await runGit(["rev-parse", "HEAD"], {
    cwd: workspaceDirectory,
  })).stdout.trim();

  if (headBeforeCheckout !== localHead) {
    throw new Error(
      "Локальная Git-история изменилась непосредственно перед checkout. Автоматическая перезапись запрещена.",
    );
  }
  await runGit(["checkout", "-B", "trelio-candidate", head], {
    cwd: workspaceDirectory,
  });
  return true;
};

const ensureRuntimeControlExcludes = async (workspaceDirectory) => {
  const excludePath = path.join(workspaceDirectory, ".git", "info", "exclude");
  const requiredLines = ["/AGENTS.md", "/CLAUDE.md"];
  let current = "";

  try {
    current = await fs.readFile(excludePath, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }

  const currentLines = new Set(current.split(/\r?\n/).map((line) => line.trim()));
  const missingLines = requiredLines.filter((line) => !currentLines.has(line));

  if (missingLines.length === 0) {
    return;
  }

  await fs.mkdir(path.dirname(excludePath), { recursive: true, mode: 0o700 });
  const prefix = current.length > 0 && !current.endsWith("\n") ? "\n" : "";
  await fs.appendFile(excludePath, `${prefix}${missingLines.join("\n")}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
};

const writeRuntimeControlFile = async (workspaceDirectory, fileName, content) => {
  const destination = path.join(workspaceDirectory, fileName);
  const temporaryPath = path.join(
    workspaceDirectory,
    ".git",
    `runtime-control-${crypto.randomUUID()}`,
  );

  try {
    const existing = await fs.lstat(destination);

    // Никогда не следуем по файлу из принятой legacy-revision: старые Git tree
    // теоретически могли быть импортированы до запрета symlink.
    if (!existing.isFile() || existing.isSymbolicLink()) {
      throw new Error(`Защищённый runtime-файл ${fileName} имеет недопустимый тип.`);
    }
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }

  try {
    await fs.writeFile(temporaryPath, content, {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    // Windows не гарантирует replacement существующего файла через rename.
    // Target уже проверен lstat выше; удаляем только точный control path.
    await fs.rm(destination, { force: true });
    await fs.rename(temporaryPath, destination);

    if (process.platform !== "win32") {
      await fs.chmod(destination, 0o444);
    }
  } finally {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
  }
};

const inspectLegacyWorkspaceWorklog = async (workspaceDirectory) => {
  const destination = path.join(workspaceDirectory, LEGACY_WORKLOG_FILE_NAME);

  try {
    const existing = await fs.lstat(destination);

    // Даже отсутствующий в старом backend path не должен позволять bridge
    // пройти по symlink или молча заменить каталог пользовательских данных.
    if (!existing.isFile() || existing.isSymbolicLink()) {
      throw new Error(`${LEGACY_WORKLOG_FILE_NAME} имеет неподдерживаемый тип файла.`);
    }

    return {
      exists: true,
      isDefault: await fs.readFile(destination, "utf8")
        === AGENT_WORKSPACE_DEFAULT_WORKLOG_MARKDOWN,
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return { exists: false, isDefault: false };
    }
    throw error;
  }
};

export const resolveWorkspaceContextFileName = async (workspaceDirectory) => {
  const inspectContextPath = async (fileName) => {
    try {
      const metadata = await fs.lstat(path.join(workspaceDirectory, fileName));

      // Context is writable user data, but bootstrap must never direct an agent
      // through a symlink or directory that escaped the accepted Git tree.
      if (!metadata.isFile() || metadata.isSymbolicLink()) {
        throw new Error(`${fileName} имеет неподдерживаемый тип файла.`);
      }

      return true;
    } catch (error) {
      if (error.code === "ENOENT") {
        return false;
      }
      throw error;
    }
  };
  const [hasCanonicalContext, hasLegacyContext] = await Promise.all([
    inspectContextPath(WORKSPACE_CONTEXT_FILE_NAME),
    inspectContextPath(LEGACY_WORKSPACE_CONTEXT_FILE_NAME),
  ]);

  if (hasCanonicalContext && hasLegacyContext) {
    throw new Error(
      `Папка одновременно содержит ${WORKSPACE_CONTEXT_FILE_NAME} и ${LEGACY_WORKSPACE_CONTEXT_FILE_NAME}; продолжение неоднозначно.`,
    );
  }

  if (hasCanonicalContext) {
    return WORKSPACE_CONTEXT_FILE_NAME;
  }

  if (hasLegacyContext) {
    // Небольшое окно совместимости нужно между публикацией plugin и backend
    // migration: новый bridge уже безопасен со старым accepted tree, но после
    // format-v5 upgrade сервер принимает только канонический путь.
    return LEGACY_WORKSPACE_CONTEXT_FILE_NAME;
  }

  throw new Error(
    `Папка не содержит обязательный ${WORKSPACE_CONTEXT_FILE_NAME}.`,
  );
};

const removeGeneratedUntrackedWorklog = async (workspaceDirectory) => {
  const trackedPaths = new Set(await listTrackedWorkspacePaths(workspaceDirectory));

  if (trackedPaths.has(LEGACY_WORKLOG_FILE_NAME)) {
    return false;
  }

  const current = await inspectLegacyWorkspaceWorklog(workspaceDirectory);

  if (!current.exists || !current.isDefault) {
    return false;
  }

  await fs.rm(path.join(workspaceDirectory, LEGACY_WORKLOG_FILE_NAME));
  return true;
};

const LEGACY_INITIAL_SCAFFOLD_PATHS = [
  "README.md",
  ".trelio/workspace.json",
  "sources/.gitkeep",
  "work/.gitkeep",
  "artifacts/.gitkeep",
  "derived/.gitkeep",
];

const LEGACY_INITIAL_README_PATTERN = /^# [^\r\n]+\n\nЭто управляемое рабочее пространство Trelio уровня `(company|project|task)`\.\n\nКаноническая версия принимается через Trelio\. Не изменяйте служебную папку `\.trelio`\nи защищённые `AGENTS\.md` \/ `CLAUDE\.md` напрямую — сервер отклонит такой candidate\.\n$/u;

const isExactLegacyScaffoldContent = async (workspaceDirectory, filePath, metadata) => {
  if (filePath === "README.md") {
    return LEGACY_INITIAL_README_PATTERN.test(
      await fs.readFile(path.join(workspaceDirectory, filePath), "utf8"),
    );
  }

  if (filePath === ".trelio/workspace.json") {
    try {
      const value = JSON.parse(
        await fs.readFile(path.join(workspaceDirectory, filePath), "utf8"),
      );
      return value?.schemaVersion === 1
        && ["company", "project", "task"].includes(value?.scopeType);
    } catch {
      return false;
    }
  }

  return filePath.endsWith("/.gitkeep") && metadata.size === 0;
};

const workspacePathMatchesHead = async (workspaceDirectory, filePath) => {
  const [staged, unstaged] = await Promise.all([
    runGit(["diff", "--cached", "--name-only", "-z", "HEAD", "--", filePath], {
      cwd: workspaceDirectory,
    }),
    runGit(["diff", "--name-only", "-z", "HEAD", "--", filePath], {
      cwd: workspaceDirectory,
    }),
  ]);

  return !staged.stdout && !unstaged.stdout;
};

export const normalizeLegacyWorkspaceScaffold = async (workspaceDirectory) => {
  const roots = (await runGit(
    ["rev-list", "--max-parents=0", "--reverse", "HEAD"],
    { cwd: workspaceDirectory },
  )).stdout.split(/\r?\n/u).filter(Boolean);
  const removedPaths = [];

  if (roots.length === 1) {
    for (const filePath of LEGACY_INITIAL_SCAFFOLD_PATHS) {
      const [rootEntry, headEntry, matchesHead] = await Promise.all([
        readGitTreeEntry(workspaceDirectory, roots[0], filePath),
        readGitTreeEntry(workspaceDirectory, "HEAD", filePath),
        workspacePathMatchesHead(workspaceDirectory, filePath),
      ]);

      // Only a byte-identical file inherited from the one initial commit is
      // generated scaffold. Any accepted edit or local change makes the path
      // ordinary user data and keeps it intact.
      if (
        !rootEntry
        || !headEntry
        || !matchesHead
        || rootEntry.mode !== "100644"
        || headEntry.mode !== "100644"
        || rootEntry.objectType !== "blob"
        || headEntry.objectType !== "blob"
        || rootEntry.objectId !== headEntry.objectId
      ) {
        continue;
      }

      const metadata = await fs.lstat(path.join(workspaceDirectory, filePath));

      if (!metadata.isFile() || metadata.isSymbolicLink()) {
        continue;
      }

      if (!await isExactLegacyScaffoldContent(workspaceDirectory, filePath, metadata)) {
        continue;
      }

      await fs.rm(path.join(workspaceDirectory, filePath));
      removedPaths.push(filePath);
    }
  }

  const legacyWorklog = await inspectLegacyWorkspaceWorklog(workspaceDirectory);

  if (
    legacyWorklog.exists
    && legacyWorklog.isDefault
    && await workspacePathMatchesHead(workspaceDirectory, LEGACY_WORKLOG_FILE_NAME)
  ) {
    await fs.rm(path.join(workspaceDirectory, LEGACY_WORKLOG_FILE_NAME));
    removedPaths.push(LEGACY_WORKLOG_FILE_NAME);
  }

  return removedPaths;
};

export const materializeRuntimeControlFiles = async (workspaceDirectory) => {
  const trackedPaths = new Set(await listTrackedWorkspacePaths(workspaceDirectory));
  const trackedControlPaths = ["AGENTS.md", "CLAUDE.md"]
    .filter((filePath) => trackedPaths.has(filePath));
  const workspaceContextFileName = await resolveWorkspaceContextFileName(workspaceDirectory);

  // Новые format-v5 workspace держат файлы untracked+ignored. Для legacy
  // revision сначала сохраняем исходные index entries через skip-worktree:
  // локальный актуальный bootstrap не попадёт в candidate поверх старого blob.
  await ensureRuntimeControlExcludes(workspaceDirectory);
  await Promise.all([
    writeRuntimeControlFile(
      workspaceDirectory,
      "AGENTS.md",
      buildAgentWorkspaceRuntimeAgentsMarkdown(workspaceContextFileName, {
        assistant: currentWorkspaceExecutionProfile()?.kind === 'digital_assistant',
      }),
    ),
    writeRuntimeControlFile(
      workspaceDirectory,
      "CLAUDE.md",
      AGENT_WORKSPACE_RUNTIME_CLAUDE_MARKDOWN,
    ),
  ]);
  await setSkipWorktree(workspaceDirectory, trackedControlPaths, true);
};

const makeReadOnly = async (directory) => {
  if (process.platform === "win32") {
    return;
  }

  const entries = await fs.readdir(directory, { withFileTypes: true });

  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    const metadata = await fs.lstat(entryPath);

    // chmod follows symlinks on supported POSIX hosts. Skipping them protects
    // paths outside a bridge-owned tree even if an old accepted Git revision
    // or a same-user race introduced a link before hardening.
    if (metadata.isSymbolicLink()) {
      continue;
    }

    if (metadata.isDirectory()) {
      await makeReadOnly(entryPath);
      await fs.chmod(entryPath, 0o555);
    } else {
      await fs.chmod(entryPath, 0o444);
    }
  }
};

const makeWritable = async (directory) => {
  if (process.platform === "win32") {
    return;
  }

  const entries = await fs.readdir(directory, { withFileTypes: true });

  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    const metadata = await fs.lstat(entryPath);

    // Removal needs writable parent directories, not permissions on symlink
    // targets. Never follow a link while restoring a bridge-owned tree.
    if (metadata.isSymbolicLink()) {
      continue;
    }

    if (metadata.isDirectory()) {
      await fs.chmod(entryPath, 0o755);
      await makeWritable(entryPath);
    } else {
      await fs.chmod(entryPath, 0o644);
    }
  }
  await fs.chmod(directory, 0o755);
};

export const buildRunContextSpecifications = (runId, rawContextHeads = {}) => {
  const normalizedRunId = requireUuid(runId, "run");
  const specifications = [];
  const seenWorkspaceIds = new Set();

  const append = ({ dependencyKind, dependency, relativeDirectory, endpoint }) => {
    if (!dependency) {
      return;
    }

    const workspaceId = requireUuid(dependency.workspaceId, "workspace");

    if (!GIT_OBJECT_PATTERN.test(String(dependency.head || ""))) {
      throw new Error(`Контекст ${workspaceId} содержит некорректный Git head.`);
    }

    // Backend не должен присылать один workspace дважды как parent и related.
    // Локальная проверка не даёт такому ответу перезаписать уже выбранный путь.
    if (seenWorkspaceIds.has(workspaceId)) {
      throw new Error(`Папка ${workspaceId} повторяется в контексте Agent Run.`);
    }
    seenWorkspaceIds.add(workspaceId);
    specifications.push({
      dependencyKind,
      workspaceId,
      head: String(dependency.head),
      scopeType: dependency.scopeType || dependencyKind,
      scopeKey: dependency.scopeKey || "",
      relativeDirectory,
      endpoint,
    });
  };

  append({
    dependencyKind: "company",
    dependency: rawContextHeads.company,
    relativeDirectory: path.join("context", "company"),
    endpoint: `/api/agent-workspaces/runs/${normalizedRunId}/context/company/bundle`,
  });
  append({
    dependencyKind: "project",
    dependency: rawContextHeads.project,
    relativeDirectory: path.join("context", "project"),
    endpoint: `/api/agent-workspaces/runs/${normalizedRunId}/context/project/bundle`,
  });

  const relatedContexts = Array.isArray(rawContextHeads.related) ? rawContextHeads.related : [];

  for (const dependency of relatedContexts) {
    const workspaceId = requireUuid(dependency.workspaceId, "workspace");
    append({
      dependencyKind: "related",
      dependency,
      // UUID является одновременно безопасным segment и стабильным именем:
      // scopeKey может содержать `/` или измениться после переименования.
      relativeDirectory: path.join("context", "related", workspaceId),
      endpoint: `/api/agent-workspaces/runs/${normalizedRunId}/context/related/${workspaceId}/bundle`,
    });
  }

  return specifications;
};

const readMaterializedContextHead = async (directory) => {
  try {
    const directoryStat = await fs.lstat(directory);

    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
      return null;
    }

    const [headResult, statusResult] = await Promise.all([
      runGit(["rev-parse", "HEAD"], { cwd: directory }),
      runGit(["status", "--porcelain", "--untracked-files=all"], { cwd: directory }),
    ]);

    // Даже при неизменном HEAD локально испорченный read-only snapshot нельзя
    // молча считать достоверным: bridge заново скачает pinned server revision.
    return statusResult.stdout.trim() ? null : headResult.stdout.trim();
  } catch {
    return null;
  }
};

const ensureContextDirectoryChain = async (rootDirectory, relativeDirectory) => {
  const relativeParent = path.dirname(relativeDirectory);
  let currentDirectory = rootDirectory;

  for (const segment of relativeParent.split(path.sep).filter((part) => part && part !== ".")) {
    currentDirectory = path.join(currentDirectory, segment);

    try {
      const currentStat = await fs.lstat(currentDirectory);

      if (!currentStat.isDirectory() || currentStat.isSymbolicLink()) {
        throw new Error(`Путь контекста ${currentDirectory} не является обычным каталогом.`);
      }
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
      await fs.mkdir(currentDirectory, { mode: 0o700 });
    }
  }
};

const replaceMaterializedContext = async ({
  origin,
  token,
  runId,
  rootDirectory,
  specification,
  temporaryDirectory,
  companyEncryption,
  localMaterializationSignal,
}) => {
  localMaterializationSignal?.throwIfAborted();
  const destination = path.join(rootDirectory, specification.relativeDirectory);
  const currentHead = await readMaterializedContextHead(destination);
  localMaterializationSignal?.throwIfAborted();

  if (currentHead === specification.head) {
    // Read-only parent/related context остаётся pointer-first. Конкретные
    // external bytes агент получает только через `context fetch --path`.
    return { ...specification, directory: destination, changed: false };
  }

  const bundlePath = path.join(temporaryDirectory, `${specification.workspaceId}.bundle`);
  // Win32 process creation still limits cwd even when Git supports long file
  // paths. Appending another UUID to context/related/<workspace UUID> can make
  // the temporary checkout unlaunchable. Stage directly under this already
  // verified Run root. A 128-bit base64url nonce keeps metadata probes shorter
  // than a UUID spelling without reducing uniqueness. The final rename
  // stays on the SAME volume. Never create an alias, move an existing context,
  // retry Git or change system long-path settings after a failed launch.
  const stagingDirectory = path.join(rootDirectory, `.ctx-${crypto.randomBytes(16).toString("base64url")}`);
  await ensureContextDirectoryChain(rootDirectory, specification.relativeDirectory);

  try {
    const endpoint = companyEncryption
      ? specification.endpoint.replace(/\/bundle$/u, "/encrypted-bundle")
      : specification.endpoint;
    if (companyEncryption) {
      await requestAndDecryptCompanyWorkspaceBundle({
        origin,
        token,
        pathname: endpoint,
        destination: bundlePath,
        companyEncryption,
        expectedWorkspaceId: specification.workspaceId,
        expectedWorkspaceHead: specification.head,
        // Related archives are part of the original admitted open. Local
        // history restoration shares that fixed clock with the writable base;
        // the request/body retains its separate ordinary HTTP deadline.
        signal: localMaterializationSignal,
        localMaterializationSignal,
      });
    } else {
      const contextResponse = await request(origin, token, endpoint, { signal: localMaterializationSignal });
      await writeResponseToFile(contextResponse, bundlePath);
    }
    await materializeBundle({
      bundlePath,
      directory: stagingDirectory,
      head: specification.head,
      branch: "trelio-context",
      signal: localMaterializationSignal,
    });
    await makeReadOnly(stagingDirectory);
    // Filesystem permission work may settle after cancellation. Never replace
    // an existing complete context with a late result or continue to another
    // dependency after the SAME original materialization deadline expired.
    localMaterializationSignal?.throwIfAborted();

    try {
      const destinationStat = await fs.lstat(destination);

      if (destinationStat.isDirectory() && !destinationStat.isSymbolicLink()) {
        await makeWritable(destination);
        await fs.rm(destination, { recursive: true, force: true });
      } else {
        // Не следуем по локально подменённой symlink: удаляем только сам exact
        // destination entry внутри принадлежащего Run root.
        await fs.rm(destination, { force: true });
      }
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
    }

    // Rename в пределах одного root атомарно переключает локальный snapshot:
    // агент не увидит наполовину распакованный related context.
    localMaterializationSignal?.throwIfAborted();
    await fs.rename(stagingDirectory, destination);
    return { ...specification, directory: destination, changed: true };
  } finally {
    await makeWritable(stagingDirectory).catch(() => undefined);
    await fs.rm(stagingDirectory, { recursive: true, force: true }).catch(() => undefined);
  }
};

const removeBridgeOwnedContextEntry = async (entryPath) => {
  try {
    const entryStat = await fs.lstat(entryPath);

    if (entryStat.isDirectory() && !entryStat.isSymbolicLink()) {
      await makeWritable(entryPath);
      await fs.rm(entryPath, { recursive: true, force: true });
      return;
    }

    // Company/project/related slots целиком принадлежат bridge. Если локальная
    // запись была подменена файлом или symlink, удаляем только сам exact entry
    // и никогда не следуем к цели за пределами persistent root.
    await fs.rm(entryPath, { force: true });
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
};

export const reconcileMaterializedContextDirectories = async (
  rootDirectory,
  specifications,
) => {
  const dependencyKinds = new Set(specifications.map((item) => item.dependencyKind));

  // Persistent root является snapshot текущего Run, а не накопительной
  // историей всех прежних Run. Fixed slots удаляются только после успешной
  // materialization всех новых dependency, поэтому ошибка загрузки сохраняет
  // предыдущий пригодный context и не оставляет частично очищенный snapshot.
  for (const dependencyKind of ["company", "project"]) {
    if (!dependencyKinds.has(dependencyKind)) {
      await removeBridgeOwnedContextEntry(path.join(
        rootDirectory,
        "context",
        dependencyKind,
      ));
    }
  }

  const expectedRelatedWorkspaceIds = new Set(
    specifications
      .filter((item) => item.dependencyKind === "related")
      .map((item) => item.workspaceId),
  );
  const relatedDirectory = path.join(rootDirectory, "context", "related");

  if (expectedRelatedWorkspaceIds.size === 0) {
    await removeBridgeOwnedContextEntry(relatedDirectory);
    return;
  }

  let relatedEntries;

  try {
    const relatedStat = await fs.lstat(relatedDirectory);

    if (!relatedStat.isDirectory() || relatedStat.isSymbolicLink()) {
      throw new Error(`Путь контекста ${relatedDirectory} не является обычным каталогом.`);
    }
    relatedEntries = await fs.readdir(relatedDirectory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") {
      return;
    }
    throw error;
  }

  for (const entry of relatedEntries) {
    if (!expectedRelatedWorkspaceIds.has(entry.name)) {
      await removeBridgeOwnedContextEntry(path.join(relatedDirectory, entry.name));
    }
  }
};

const materializeRunContexts = async ({
  origin,
  token,
  rootDirectory,
  runId,
  contextHeads,
  companyEncryption = null,
  localMaterializationSignal,
}) => {
  localMaterializationSignal?.throwIfAborted();
  const specifications = buildRunContextSpecifications(runId, contextHeads);
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-context-"));
  const contexts = [];

  try {
    for (const specification of specifications) {
      contexts.push(await replaceMaterializedContext({
        origin,
        token,
        runId,
        rootDirectory,
        specification,
        temporaryDirectory,
        companyEncryption,
        localMaterializationSignal,
      }));
    }
    localMaterializationSignal?.throwIfAborted();
    await reconcileMaterializedContextDirectories(rootDirectory, specifications);
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }

  return contexts;
};

const serializeMaterializedContexts = (contexts) => contexts.map((context) => ({
  dependencyKind: context.dependencyKind,
  workspaceId: context.workspaceId,
  head: context.head,
  scopeType: context.scopeType,
  scopeKey: context.scopeKey,
  directory: context.directory,
}));

export const retainCurrentContextObjects = (contextObjects, contexts) => {
  const currentContextRevisions = new Set(contexts.map(
    (context) => `${context.workspaceId}:${context.head}`,
  ));

  // Hydrated object bytes принадлежат exact pinned revision. После context
  // sync старые metadata entries не должны бессрочно защищать cache blobs,
  // которых уже нет ни в одном доступном dependency-каталоге текущего Run.
  return (Array.isArray(contextObjects) ? contextObjects : []).filter((object) => (
    currentContextRevisions.has(`${object?.workspaceId}:${object?.workspaceHead}`)
  ));
};

const writeRunMetadata = async (metadataPath, metadata) => {
  const temporaryPath = `${metadataPath}.${process.pid}.${crypto.randomUUID()}.tmp`;

  try {
    // Per-file object progress должен переживать остановку bridge. Пишем новый
    // JSON рядом с metadata и публикуем rename-ом, чтобы процесс никогда не
    // оставил обрезанный `.trelio-run.json` между двумя submit.
    await fs.writeFile(temporaryPath, `${JSON.stringify(metadata, null, 2)}\n`, { mode: 0o600 });
    await fs.chmod(temporaryPath, 0o600);
    await fs.rename(temporaryPath, metadataPath);
    await fs.chmod(metadataPath, 0o600);
  } finally {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
  }
};

const readLocalSettings = async () => {
  let rawSettings = {};

  try {
    rawSettings = JSON.parse(await fs.readFile(LOCAL_SETTINGS_FILE, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }

  const readBoundedInteger = (value, fallback, minimum, maximum) => {
    const numericValue = Number(value);
    return Number.isSafeInteger(numericValue) && numericValue >= minimum && numericValue <= maximum
      ? numericValue
      : fallback;
  };

  return {
    workspaceRetentionDays: readBoundedInteger(
      rawSettings.workspaceRetentionDays,
      DEFAULT_LOCAL_SETTINGS.workspaceRetentionDays,
      1,
      365,
    ),
    recoveryRetentionDays: readBoundedInteger(
      rawSettings.recoveryRetentionDays,
      DEFAULT_LOCAL_SETTINGS.recoveryRetentionDays,
      1,
      365,
    ),
    objectCacheMaxAgeDays: readBoundedInteger(
      rawSettings.objectCacheMaxAgeDays,
      DEFAULT_LOCAL_SETTINGS.objectCacheMaxAgeDays,
      1,
      3650,
    ),
    objectCacheMaxBytes: readBoundedInteger(
      rawSettings.objectCacheMaxBytes,
      DEFAULT_LOCAL_SETTINGS.objectCacheMaxBytes,
      256 * 1024 * 1024,
      1024 * 1024 * 1024 * 1024,
    ),
    skillRuntimeCacheMaxAgeDays: readBoundedInteger(
      rawSettings.skillRuntimeCacheMaxAgeDays,
      DEFAULT_LOCAL_SETTINGS.skillRuntimeCacheMaxAgeDays,
      1,
      3650,
    ),
    skillRuntimeCacheMaxBytes: readBoundedInteger(
      rawSettings.skillRuntimeCacheMaxBytes,
      DEFAULT_LOCAL_SETTINGS.skillRuntimeCacheMaxBytes,
      64 * 1024 * 1024,
      64 * 1024 * 1024 * 1024,
    ),
  };
};

const readRunRegistryState = async (configurationDirectory = CONFIG_DIRECTORY) => {
  // Trusted host composition may select its already isolated configuration
  // root (including a synthetic QA/test root). Keep ONE registry codec; this
  // is not a model path parameter, a credential store or workspace authority.
  if(!path.isAbsolute(configurationDirectory))throw new Error('Workspace registry configuration root must be absolute.');
  try {
    const payload = JSON.parse(await fs.readFile(path.join(configurationDirectory,'runs.json'), "utf8"));
    const paths = (value) => Array.isArray(value)
      ? value.filter((item) => typeof item === "string" && path.isAbsolute(item)) : [];
    return { roots: paths(payload?.roots), retainedRoots: paths(payload?.retainedRoots) };
  } catch (error) {
    if (error.code === "ENOENT") {
      return { roots: [], retainedRoots: [] };
    }
    throw error;
  }
};

export const readRunRegistry = async ({ configurationDirectory = CONFIG_DIRECTORY, includeRetained = false } = {}) => {
  const state = await readRunRegistryState(configurationDirectory);
  return includeRetained ? [...new Set([...state.roots, ...state.retainedRoots])] : state.roots;
};

const acquireRunRegistryLock = async () => {
  await ensurePrivateDirectory(CONFIG_DIRECTORY);
  const ownerToken = crypto.randomUUID();
  const deadline = Date.now() + 5_000;

  while (Date.now() < deadline) {
    try {
      await fs.mkdir(RUN_REGISTRY_LOCK_DIRECTORY, { mode: 0o700 });
      try {
        await fs.writeFile(
          path.join(RUN_REGISTRY_LOCK_DIRECTORY, "owner.json"),
          `${JSON.stringify({
            schemaVersion: 1,
            pid: process.pid,
            ownerToken,
            startedAt: new Date().toISOString(),
          }, null, 2)}\n`,
          { mode: 0o600 },
        );
      } catch (error) {
        await fs.rm(RUN_REGISTRY_LOCK_DIRECTORY, { recursive: true, force: true })
          .catch(() => undefined);
        throw error;
      }
      return { ownerToken };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }

    let lockStat;
    let owner = null;
    try {
      lockStat = await fs.lstat(RUN_REGISTRY_LOCK_DIRECTORY);
      if (!lockStat.isDirectory() || lockStat.isSymbolicLink()) {
        throw new Error("Локальная блокировка реестра папок имеет небезопасный тип.");
      }
      owner = await readPrivateJsonFile(path.join(
        RUN_REGISTRY_LOCK_DIRECTORY,
        "owner.json",
      )).catch((error) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }

    const liveOwner = Number.isSafeInteger(Number(owner?.pid))
      && isProcessRunning(Number(owner.pid));
    const initializing = !owner
      && Date.now() - lockStat.mtimeMs < RUN_REGISTRY_LOCK_INITIALIZATION_STALE_MS;
    if (!liveOwner && !initializing) {
      // Удаляется только служебная directory-lock мёртвого процесса. Ни root,
      // ни сам runs.json этот recovery-path не затрагивает.
      await fs.rm(RUN_REGISTRY_LOCK_DIRECTORY, { recursive: true, force: true });
      continue;
    }
    await wait(25);
  }

  throw new Error("Не удалось получить локальную блокировку реестра папок.");
};

const releaseRunRegistryLock = async ({ ownerToken }) => {
  try {
    const owner = await readPrivateJsonFile(path.join(
      RUN_REGISTRY_LOCK_DIRECTORY,
      "owner.json",
    ));
    if (owner.ownerToken === ownerToken && Number(owner.pid) === process.pid) {
      await fs.rm(RUN_REGISTRY_LOCK_DIRECTORY, { recursive: true, force: true });
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
};

const withRunRegistryLock = async (handler) => {
  const lock = await acquireRunRegistryLock();
  try {
    return await handler();
  } finally {
    await releaseRunRegistryLock(lock);
  }
};

const writeRunRegistry = async (roots, retainedRoots = undefined) => {
  const retained = retainedRoots ?? (await readRunRegistryState()).retainedRoots;
  await fs.mkdir(CONFIG_DIRECTORY, { recursive: true, mode: 0o700 });
  const temporaryPath = `${RUN_REGISTRY_FILE}.tmp-${crypto.randomUUID()}`;

  try {
    await fs.writeFile(
      temporaryPath,
      `${JSON.stringify({
        schemaVersion: 1,
        roots: [...new Set(roots.map((item) => path.resolve(item)))].sort(),
        retainedRoots: [...new Set(retained.map((item) => path.resolve(item)))].sort(),
      }, null, 2)}\n`,
      { mode: 0o600 },
    );
    await fs.rename(temporaryPath, RUN_REGISTRY_FILE);
  } finally {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
  }
};

const registerRunRoot = async (rootDirectory, { loadSourceRun = null } = {}) => {
  await withRunRegistryLock(async () => {
    const roots = await readRunRegistry();
    const target = path.resolve(rootDirectory);
    let retained = roots;
    const retentionOnly = (await readRunRegistryState()).retainedRoots;
    if (/^r-[A-Za-z0-9_-]{43}$/u.test(path.basename(target))) {
      const current = await readOptionalRunMetadata(target);
      if (!current) throw new Error("Recovery registration requires completed Run metadata.");
      await assertValidMaterializedRoot(target, current, current.workspaceId, normalizeOrigin(current.origin));
      retained = [];
      for (const source of roots) {
        // Inspect no unrelated metadata. Only the exact deterministic sibling
        // from a successful ordinary open may supersede its original locator.
        // Its files/metadata remain untouched and are still named in the local
        // reconciliation evidence. Other copies stay ambiguous, never newest-wins.
        const sameParent = sameLocalPath(path.dirname(source), path.dirname(target));
        if (!sameParent || sameLocalPath(source, target)
          || !sameLocalPath(workspaceRecoveryDirectory(source, current.workspaceId, current.runId), target)) {
          retained.push(source); continue;
        }
        const previous = await readOptionalRunMetadata(source);
        if (previous?.workspaceId !== current.workspaceId) {
          retained.push(source); continue;
        }
        await assertValidMaterializedRoot(source, previous, current.workspaceId, normalizeOrigin(current.origin));
        if (previous.runId === current.runId) {
          if (!Number.isSafeInteger(current.fencingToken) || !Number.isSafeInteger(previous.fencingToken)
            || current.fencingToken <= previous.fencingToken) {
            throw new Error("Recovery registration has no newer native Run fence.");
          }
        } else {
          // A new Run can recover beside an old terminal checkout as well.
          // Local terminal markers/age cannot authorize switching its locator:
          // require the same exact native source read under this open's ACL and
          // encrypted route. An unknown/live source remains actively ambiguous.
          const sourceRun = loadSourceRun ? await loadSourceRun(previous.runId) : null;
          if (!TERMINAL_RUN_STATUSES.has(sourceRun?.status)) {
            retained.push(source); continue;
          }
        }
        // Superseded sources must leave active path selection, but
        // cannot disappear from retention discovery. Their dirty bytes stay
        // protected until ordinary native/Git checks eventually permit cleanup.
        retentionOnly.push(source);
      }
    }
    await writeRunRegistry([...retained, target], retentionOnly.filter((item) => !sameLocalPath(item, target)));
  });
};

const normalizeAgentInstructionsSnapshot = (rawSnapshot) => {
  const snapshot = rawSnapshot && typeof rawSnapshot === "object" ? rawSnapshot : {};
  const compiledMarkdown = typeof snapshot.compiledMarkdown === "string"
    ? snapshot.compiledMarkdown
    : "";

  if (!compiledMarkdown || Buffer.byteLength(compiledMarkdown, "utf8") > 300 * 1024) {
    throw new Error("Trelio вернул некорректный снимок рабочих правил.");
  }

  const normalizeRevision = (revision) => (
    revision
    && typeof revision === "object"
    && UUID_PATTERN.test(String(revision.revisionId || ""))
    && Number.isSafeInteger(revision.version)
    && revision.version > 0
      ? {
          revisionId: String(revision.revisionId),
          version: revision.version,
        }
      : null
  );
  const platform = snapshot.platform === undefined
    ? null
    : normalizeAgentRulesSnapshot(snapshot.platform);

  return {
    schemaVersion: platform ? 2 : 1,
    platform,
    company: normalizeRevision(snapshot.company),
    project: normalizeRevision(snapshot.project),
    compiledMarkdown,
  };
};

const DEFAULT_USER_PROFILE_MARKDOWN = [
  "# Как агенту работать со мной",
  "",
  "Личные настройки пользователя для этой компании пока не заданы.",
  "",
].join("\n");

const normalizeUserProfileSnapshot = (rawSnapshot) => {
  // Старый backend до появления company-scoped personal profile не присылал
  // поле вовсе. Новый bridge остаётся совместимым и материализует честный
  // пустой профиль, но malformed непустой snapshot принимает fail-closed.
  if (rawSnapshot === undefined || rawSnapshot === null) {
    return {
      schemaVersion: 1,
      profile: null,
      compiledMarkdown: DEFAULT_USER_PROFILE_MARKDOWN,
    };
  }

  const snapshot = rawSnapshot && typeof rawSnapshot === "object" ? rawSnapshot : {};
  const compiledMarkdown = typeof snapshot.compiledMarkdown === "string"
    ? snapshot.compiledMarkdown
    : "";

  if (!compiledMarkdown || Buffer.byteLength(compiledMarkdown, "utf8") > 128 * 1024) {
    throw new Error("Trelio вернул некорректный снимок личного профиля.");
  }

  const profile = snapshot.profile
    && typeof snapshot.profile === "object"
    && UUID_PATTERN.test(String(snapshot.profile.revisionId || ""))
    && Number.isSafeInteger(snapshot.profile.version)
    && snapshot.profile.version > 0
      ? {
          revisionId: String(snapshot.profile.revisionId),
          version: snapshot.profile.version,
        }
      : null;

  return {
    schemaVersion: 1,
    profile,
    compiledMarkdown,
  };
};

const writeAgentInstructionsSnapshot = async (rootDirectory, rawSnapshot) => {
  const snapshot = normalizeAgentInstructionsSnapshot(rawSnapshot);
  const contextDirectory = path.join(rootDirectory, "context");
  const instructionsPath = path.join(contextDirectory, "agent-instructions.md");
  await ensureContextDirectoryChain(rootDirectory, path.join("context", "agent-instructions.md"));
  await fs.chmod(instructionsPath, 0o600).catch(() => undefined);
  await fs.writeFile(instructionsPath, snapshot.compiledMarkdown, { mode: 0o600 });

  if (process.platform !== "win32") {
    await fs.chmod(instructionsPath, 0o444);
  }

  return {
    path: instructionsPath,
    platform: snapshot.platform,
    company: snapshot.company,
    project: snapshot.project,
  };
};

const writeUserProfileSnapshot = async (rootDirectory, rawSnapshot) => {
  const snapshot = normalizeUserProfileSnapshot(rawSnapshot);
  const contextDirectory = path.join(rootDirectory, "context");
  const profilePath = path.join(contextDirectory, "user-profile.md");
  await ensureContextDirectoryChain(rootDirectory, path.join("context", "user-profile.md"));
  await fs.chmod(profilePath, 0o600).catch(() => undefined);
  await fs.writeFile(profilePath, snapshot.compiledMarkdown, { mode: 0o600 });

  if (process.platform !== "win32") {
    await fs.chmod(profilePath, 0o444);
  }

  return {
    path: profilePath,
    profile: snapshot.profile,
  };
};

const writeWorklogFormatSnapshot = async (rootDirectory) => {
  const formatPath = path.join(
    rootDirectory,
    "context",
    WORKLOG_FORMAT_CONTEXT_FILE_NAME,
  );
  await ensureContextDirectoryChain(
    rootDirectory,
    path.join("context", WORKLOG_FORMAT_CONTEXT_FILE_NAME),
  );
  await fs.chmod(formatPath, 0o600).catch(() => undefined);
  await fs.writeFile(formatPath, AGENT_WORKSPACE_WORKLOG_FORMAT_MARKDOWN, {
    mode: 0o600,
  });

  if (process.platform !== "win32") {
    await fs.chmod(formatPath, 0o444);
  }

  return { path: formatPath };
};

const normalizeRunCheckpoint = (rawCheckpoint, runId) => {
  if (
    !rawCheckpoint
    || typeof rawCheckpoint !== "object"
    || rawCheckpoint.runId !== runId
    || !UUID_PATTERN.test(String(rawCheckpoint.id || ""))
  ) {
    return null;
  }

  const normalizeStringArray = (value) => (
    Array.isArray(value)
      ? value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim())
      : []
  );

  return {
    schemaVersion: 1,
    checkpointId: String(rawCheckpoint.id),
    checkpointType: String(rawCheckpoint.checkpointType || "draft"),
    summary: String(rawCheckpoint.summary || "").trim(),
    evidence: Array.isArray(rawCheckpoint.evidenceJson) ? rawCheckpoint.evidenceJson : [],
    filesChanged: normalizeStringArray(rawCheckpoint.filesChangedJson),
    openQuestions: normalizeStringArray(rawCheckpoint.openQuestionsJson),
    nextAction:
      rawCheckpoint.nextActionJson
      && typeof rawCheckpoint.nextActionJson === "object"
      && typeof rawCheckpoint.nextActionJson.instruction === "string"
        ? { instruction: rawCheckpoint.nextActionJson.instruction.trim() }
        : null,
    draftHead: GIT_OBJECT_PATTERN.test(String(rawCheckpoint.candidateHead || ""))
      ? String(rawCheckpoint.candidateHead)
      : null,
    createdAt: typeof rawCheckpoint.createdAt === "string" ? rawCheckpoint.createdAt : null,
  };
};

const writeRunCheckpointSnapshot = async (rootDirectory, rawCheckpoint, runId) => {
  const checkpointPath = path.join(rootDirectory, "context", "run-checkpoint.json");
  const checkpoint = normalizeRunCheckpoint(rawCheckpoint, runId);
  await ensureContextDirectoryChain(rootDirectory, path.join("context", "run-checkpoint.json"));
  await fs.chmod(checkpointPath, 0o600).catch(() => undefined);

  if (!checkpoint) {
    await fs.rm(checkpointPath, { force: true });
    return null;
  }

  await fs.writeFile(
    checkpointPath,
    `${JSON.stringify(checkpoint, null, 2)}\n`,
    { mode: 0o600 },
  );

  if (process.platform !== "win32") {
    await fs.chmod(checkpointPath, 0o444);
  }

  return {
    path: checkpointPath,
    checkpointId: checkpoint.checkpointId,
    checkpointType: checkpoint.checkpointType,
    draftHead: checkpoint.draftHead,
  };
};

const findLatestRunCheckpoint = (overview, runId) => (
  Array.isArray(overview?.checkpoints)
    ? overview.checkpoints.find((checkpoint) => checkpoint?.runId === runId) ?? null
    : null
);

const writeContextIndex = async (
  rootDirectory,
  contexts,
  rawAgentInstructionsSnapshot,
  rawUserProfileSnapshot,
  rawRunCheckpoint,
  runId,
) => {
  const contextDirectory = path.join(rootDirectory, "context");
  const indexPath = path.join(contextDirectory, "index.json");
  const agentInstructions = await writeAgentInstructionsSnapshot(
    rootDirectory,
    rawAgentInstructionsSnapshot,
  );
  const userProfile = await writeUserProfileSnapshot(
    rootDirectory,
    rawUserProfileSnapshot,
  );
  const worklogFormat = await writeWorklogFormatSnapshot(rootDirectory);
  const runCheckpoint = await writeRunCheckpointSnapshot(
    rootDirectory,
    rawRunCheckpoint,
    runId,
  );
  await ensureContextDirectoryChain(rootDirectory, path.join("context", "index.json"));
  await fs.chmod(indexPath, 0o600).catch(() => undefined);
  await fs.writeFile(indexPath, `${JSON.stringify({
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    agentInstructions,
    userProfile,
    worklogFormat,
    runCheckpoint,
    contexts: serializeMaterializedContexts(contexts),
  }, null, 2)}\n`, { mode: 0o600 });

  if (process.platform !== "win32") {
    await fs.chmod(indexPath, 0o444);
  }
};

export const readJsonResponse = async (response) => {
  const profile = currentWorkspaceExecutionProfile();
  // The same Run engine parses all JSON. A dedicated encrypted profile may
  // unwrap ONLY its server-selected bounded ciphertext snapshot in process;
  // human/plain parsing and all downstream hydration algorithms stay shared.
  return readBridgeResponseBody(response, () =>
    profile?.readWorkspaceJsonResponse ? profile.readWorkspaceJsonResponse(response) : response.json());
};

export class BridgePluginUpgradeRequiredError extends Error {
  constructor(compatibility) {
    const minimumVersion = typeof compatibility?.minimumVersion === "string"
      ? compatibility.minimumVersion
      : "актуальная";

    super(
      `Версия Trelio Agent Workspaces v${PLUGIN_VERSION} больше не поддерживается; `
      + `требуется ${minimumVersion === "актуальная" ? minimumVersion : `v${minimumVersion}`}.`,
    );
    this.code = "AGENT_WORKSPACE_PLUGIN_UPGRADE_REQUIRED";
    this.compatibility = compatibility;
  }
}

export const ensureBridgeCompatibility = async (
  origin,
  token,
  { signal } = {},
) => {
  let cachedAgentRules = await readCachedAgentRules(origin);

  // Update считается завершённым только после отдельного ответа `current`.
  // Поэтому bridge не начинает start/claim сразу после записи новых bytes:
  // он повторно отправляет их SHA-256 backend-у. Три bounded попытки также
  // закрывают редкую гонку нескольких последовательных публикаций правил.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const compatibility = await readJsonResponse(await request(
      origin,
      token,
      "/api/agent-workspaces/bridge-compatibility",
      {
        signal,
        diagnosticPhase: "bridge_compatibility",
        headers: cachedAgentRules
          ? { [AGENT_RULES_SHA256_HEADER]: cachedAgentRules.sha256 }
          : {},
      },
    ));

    if (compatibility?.supported !== true) {
      throw new BridgePluginUpgradeRequiredError(compatibility);
    }

    const activeAgentRules = await applyAgentRulesHandshake(
      origin,
      compatibility.agentRules,
      cachedAgentRules,
    );

    if (compatibility.agentRules.status === "current") {
      await syncDesktopComputer(origin, token, compatibility.desktopComputer, signal);
      return {
        ...compatibility,
        agentRules: activeAgentRules,
      };
    }

    cachedAgentRules = activeAgentRules;
  }

  throw new Error(
    "Платформенные правила Trelio изменились несколько раз подряд и не были подтверждены.",
  );
};

const TERMINAL_RUN_STATUSES = new Set(["accepted", "cancelled"]);
const STALE_EMPTY_EXPIRED_RUN_REUSE_MS = 48 * 60 * 60 * 1000;
// Backend считает открытыми только состояния, которые удерживают текущую
// работу/ревью. `expired` можно claim-нуть повторно, но он не должен навечно
// блокировать cleanup другого terminal Run того же Workspace.
const OPEN_RUN_STATUSES = new Set(["running", "waiting_for_human", "review"]);

const latestFiniteTimestamp = (values) => {
  const timestamps = values
    .map((value) => Date.parse(String(value || "")))
    .filter(Number.isFinite);
  return timestamps.length > 0 ? Math.max(...timestamps) : null;
};

const expiredRunHasServerWork = (snapshot) => (
  Boolean(
    snapshot?.run?.draftHead
    || snapshot?.run?.candidateHead
    || snapshot?.run?.blockerJson
    || snapshot?.run?.billingBlockerJson
    || snapshot?.run?.handoffJson
    || snapshot?.latestCheckpoint
  )
);

const isStaleEmptyExpiredRun = ({
  snapshot,
  localActivityTimes = [],
  nowMs = Date.now(),
}) => {
  const run = snapshot?.run;
  if (run?.status !== "expired" || expiredRunHasServerWork(snapshot)) {
    return false;
  }

  const latestActivityAt = latestFiniteTimestamp([
    ...localActivityTimes,
    run.lastHeartbeatAt,
    run.leaseExpiresAt,
    run.draftUpdatedAt,
    run.updatedAt,
    run.createdAt,
  ]);
  return latestActivityAt !== null
    && nowMs - latestActivityAt >= STALE_EMPTY_EXPIRED_RUN_REUSE_MS;
};

const canReplaceStaleEmptyExpiredRun = async ({
  rootDirectory,
  metadata,
  snapshot,
}) => {
  if (!isStaleEmptyExpiredRun({
    snapshot,
    localActivityTimes: [metadata.lastUsedAt, metadata.claimedAt, metadata.createdAt],
  })) return false;

  const root = { rootDirectory, metadata };
  // Возраст – только фильтр кандидата. Право переиспользовать root появляется
  // лишь после независимой проверки истории, working tree, ignored files и
  // top-level записей. Неизвестная ошибка любой проверки остаётся fail-closed.
  return !(await hasUnmanagedWorkspaceRootEntries(rootDirectory))
    && !(await isWritableWorkspaceDirty(root));
};

const readOptionalRunMetadata = async (rootDirectory) => {
  try {
    return JSON.parse(await fs.readFile(
      path.join(rootDirectory, ".trelio-run.json"),
      "utf8",
    ));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
};

const isProcessRunning = (pid) => {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;

  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but is owned by another account. Such a
    // lock must remain fail-closed; only ESRCH proves that its owner is gone.
    return error.code !== "ESRCH";
  }
};

const acquireWorkspaceOpenLock = async (workspaceId, kind = "open") => {
  await ensurePrivateDirectory(CONFIG_DIRECTORY);
  // Lock-и находятся вне видимого Workspace, но всё равно являются частью
  // trust boundary bridge. Проверяем owner/mode/type каталога, а не только
  // создаём его рекурсивно: существующий symlink здесь недопустим.
  await ensurePrivateDirectory(WORKSPACE_OPEN_LOCK_DIRECTORY);
  const lockPath = path.join(WORKSPACE_OPEN_LOCK_DIRECTORY, `${kind === "finish" ? "finish-" : ""}${workspaceId}.lock`);
  const ownerToken = crypto.randomUUID();

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await fs.mkdir(lockPath, { mode: 0o700 });
      try {
        await fs.writeFile(
          path.join(lockPath, "owner.json"),
          `${JSON.stringify({
            schemaVersion: 1,
            workspaceId,
            pid: process.pid,
            ownerToken,
            startedAt: new Date().toISOString(),
          }, null, 2)}\n`,
          { mode: 0o600 },
        );
      } catch (error) {
        await fs.rm(lockPath, { recursive: true, force: true }).catch(() => undefined);
        throw error;
      }
      return { lockPath, ownerToken };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }

    let owner = null;
    let lockStat = null;

    try {
      [owner, lockStat] = await Promise.all([
        readPrivateJsonFile(path.join(lockPath, "owner.json")).catch((error) => {
          if (error.code === "ENOENT") return null;
          throw error;
        }),
        fs.lstat(lockPath),
      ]);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }

    const validOwner = owner?.workspaceId === workspaceId
      && Number.isSafeInteger(Number(owner.pid));
    const liveOwner = validOwner && isProcessRunning(Number(owner.pid));
    const initializing = !validOwner && lockStat.isDirectory()
      && !lockStat.isSymbolicLink()
      && Date.now() - lockStat.mtimeMs < WORKSPACE_OPEN_LOCK_INITIALIZATION_STALE_MS;

    if (liveOwner || initializing) {
      const lockError = new Error(
        kind === "finish"
          ? "TRELIO_WORKSPACE_FINISH_IN_PROGRESS: finish этого Run ещё выполняется другим локальным процессом. Проверьте его состояние; второй процесс сохранения не запущен."
          : "Эта папка уже открывается другим локальным процессом. Дождитесь завершения открытия и повторите команду.",
      );
      lockError.code = kind === "finish" ? "TRELIO_WORKSPACE_FINISH_IN_PROGRESS" : "TRELIO_WORKSPACE_OPEN_LOCKED";
      throw lockError;
    }

    // Удаляется только exact lock-directory мёртвого процесса или оборванной
    // инициализации. Содержимое Workspace находится в другом namespace.
    await fs.rm(lockPath, { recursive: true, force: true });
  }

  throw new Error("Не удалось получить локальную блокировку папки.");
};

const releaseWorkspaceOpenLock = async ({ lockPath, ownerToken }) => {
  try {
    const owner = await readPrivateJsonFile(path.join(lockPath, "owner.json"));

    if (owner.ownerToken === ownerToken && owner.pid === process.pid) {
      await fs.rm(lockPath, { recursive: true, force: true });
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
};

const withWorkspaceOpenLock = async (workspaceId, handler, kind = "open") => {
  const lock = await acquireWorkspaceOpenLock(workspaceId, kind);

  try {
    return await handler();
  } finally {
    await releaseWorkspaceOpenLock(lock);
  }
};

export const readBoundedLocalTextFile = async (filePath, maximumBytes) => {
  let fileStat;

  try {
    fileStat = await fs.lstat(filePath);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }

  // Read a bounded local hint without credential-file ACL repair on Windows.
  // Its caller still verifies whatever Run, package or other object it selects.
  if (
    !fileStat.isFile()
    || fileStat.isSymbolicLink()
    || fileStat.size > maximumBytes
  ) {
    return null;
  }

  const flags = fsConstants.O_RDONLY
    | (process.platform === "win32" ? 0 : (fsConstants.O_NOFOLLOW || 0));
  let handle;

  try {
    handle = await fs.open(filePath, flags);
  } catch (error) {
    // The entry may have been replaced between lstat and open. Treat that as
    // no usable locator instead of following the replacement.
    if (error.code === "ELOOP" || error.code === "ENOENT") return null;
    throw error;
  }

  try {
    const openedStat = await handle.stat();
    if (
      !openedStat.isFile()
      || openedStat.dev !== fileStat.dev
      || openedStat.ino !== fileStat.ino
      || openedStat.size > maximumBytes
    ) {
      return null;
    }
    // The file may grow after fstat. Read at most the observed length and
    // one sentinel byte from this same descriptor, then require exact EOF.
    const buffer = Buffer.alloc(openedStat.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    return length === openedStat.size ? buffer.toString("utf8", 0, length) : null;
  } finally {
    await handle.close();
  }
};

export const readWorkingFolderInstructionFile = (filePath) =>
  readBoundedLocalTextFile(filePath, WORKING_FOLDER_INSTRUCTIONS_MAX_BYTES);

export const findTrelioWorkingFolderRoot = async (startDirectory = process.cwd()) => {
  let currentDirectory = path.resolve(startDirectory);

  while (true) {
    // Use the same active file and exact binding parser as onboarding. A
    // note, heading or inactive base file cannot pick a write destination.
    const override = path.join(currentDirectory, "AGENTS.override.md");
    const activeFile = await pathEntryExists(override) ? override : path.join(currentDirectory, "AGENTS.md");
    const markdown = await readWorkingFolderInstructionFile(activeFile);
    if (markdown !== null && readManagedBinding(markdown)) return currentDirectory;

    const parentDirectory = path.dirname(currentDirectory);
    if (parentDirectory === currentDirectory) return null;
    currentDirectory = parentDirectory;
  }
};

const pathEntryExists = async (candidatePath) => {
  try {
    await fs.lstat(candidatePath);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
};

export const resolveRegisteredWorkspaceRootDirectory = async (
  { workspaceId, runId, origin, startDirectory = process.cwd(), exactRunOnly = false },
  { readRegistry = readRunRegistry } = {},
) => {
  const candidates = [];

  for (const registeredRoot of [...new Set(await readRegistry())]) {
    const rootDirectory = path.resolve(registeredRoot);
    let metadata;
    let metadataOrigin;

    try {
      const rootStat = await fs.lstat(rootDirectory);
      if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) continue;
      metadata = await readOptionalRunMetadata(rootDirectory);
      metadataOrigin = metadata
        ? normalizeOrigin(metadata.origin || DEFAULT_ORIGIN)
        : null;
    } catch {
      // Registry может содержать stale или повреждённую запись другого
      // Workspace. Cleanup отдельно оставит её нетронутой; она не должна
      // отправлять новый Workspace в неизвестный каталог.
      continue;
    }

    // Windows preserves the spelling supplied by each process even when two
    // paths name the same directory with different letter case. `relative`
    // uses the platform's comparison without broadening the registry search.
    const metadataWorkspaceDirectory = path.resolve(String(metadata?.workspaceDirectory || ""));
    const expectedWorkspaceDirectory = path.join(rootDirectory, "workspace");
    const sameWorkspaceDirectory = sameLocalPath(
      expectedWorkspaceDirectory,
      metadataWorkspaceDirectory,
    );

    if (
      metadata?.workspaceId === workspaceId
      && UUID_PATTERN.test(String(metadata.runId || ""))
      && metadataOrigin === origin
      && sameWorkspaceDirectory
    ) {
      candidates.push({ rootDirectory, runId: String(metadata.runId || "") });
    }
  }

  // Explicit continuation выбирает exact ранее материализованный Run, когда
  // старый custom --dir успел создать несколько roots. Для нового Run два
  // подходящих roots неоднозначны: bridge не угадывает, где лежит dirty draft.
  const exactRunCandidates = runId
    ? candidates.filter((candidate) => candidate.runId === runId)
    : [];
  const selectedCandidates = exactRunOnly || exactRunCandidates.length > 0
    ? exactRunCandidates
    : candidates;

  if (!exactRunOnly && exactRunCandidates.length === 0 && selectedCandidates.length > 1) {
    const anchors = selectedCandidates.filter(candidate => !/^p-[A-Za-z0-9_-]{43}$/u.test(path.basename(candidate.rootDirectory)));
    // Generated independent branches do not make the original custom root
    // ambiguous. Prove each complete parent/Workspace/Run digest, rather than
    // accepting a prefix or choosing the first/newest arbitrary directory.
    if (anchors.length === 1 && selectedCandidates.every(candidate => candidate === anchors[0]
      || sameLocalPath(candidate.rootDirectory,
        workspaceParallelDirectory(anchors[0].rootDirectory, workspaceId, candidate.runId)))) return anchors[0].rootDirectory;
    if (runId && anchors.length === 0 && selectedCandidates.every(candidate =>
      sameLocalPath(path.dirname(candidate.rootDirectory), path.dirname(selectedCandidates[0].rootDirectory))
      && sameLocalPath(candidate.rootDirectory, workspaceParallelDirectory(candidate.rootDirectory, workspaceId, candidate.runId)))) {
      // The old terminal anchor may already have been garbage-collected.
      // All remaining locators prove the same parent and independent branch
      // grammar, so derive the NEW exact path; never select one worker's files.
      return workspaceParallelDirectory(selectedCandidates[0].rootDirectory, workspaceId, runId);
    }
  }

  if (selectedCandidates.length > 1) {
    // Запуск внутри конкретного уже зарегистрированного root даёт точный
    // локальный выбор; общий onboarding root или похожий prefix его не дают.
    // realpath учитывает системные aliases (/var ↔ /private/var). При этом
    // exact Run выше имеет приоритет: cwd другого Run не перехватывает draft.
    // Это только выбор пути, прежний live/Git preflight остаётся обязательным.
    const currentDirectory = await fs.realpath(startDirectory).catch(() => null);
    const currentCandidates = [];
    if (currentDirectory) {
      for (const candidate of selectedCandidates) {
        const realRoot = await fs.realpath(candidate.rootDirectory).catch(() => null);
        if (!realRoot) continue;
        const relative = path.relative(realRoot, currentDirectory);
        if (
          relative === ""
          || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
        ) currentCandidates.push(candidate);
      }
    }
    if (currentCandidates.length === 1) return currentCandidates[0].rootDirectory;

    // A managed working-folder binding defines one canonical persistent path
    // for each Workspace. Recovery copies may remain registered deliberately,
    // but opening a new Run from that exact binding must reuse the canonical
    // `<binding>/workspaces/<workspace-id>` instead of forcing the model to
    // repeat `open` with a path it can only learn from an error. Exact Run
    // continuation above remains stronger: duplicate copies of the same draft
    // are still ambiguous and never get resolved by this convenience path.
    if (exactRunCandidates.length === 0) {
      const workingFolderRoot = await findTrelioWorkingFolderRoot(startDirectory);
      const canonicalRoot = workingFolderRoot
        ? path.join(workingFolderRoot, WORKING_FOLDER_WORKSPACES_DIRECTORY_NAME, workspaceId)
        : null;
      const realCanonicalRoot = canonicalRoot
        ? await fs.realpath(canonicalRoot).catch(() => null)
        : null;
      if (realCanonicalRoot) {
        const canonicalCandidates = [];
        for (const candidate of selectedCandidates) {
          const realRoot = await fs.realpath(candidate.rootDirectory).catch(() => null);
          if (realRoot && sameLocalPath(realRoot, realCanonicalRoot)) canonicalCandidates.push(candidate);
        }
        if (canonicalCandidates.length === 1) return canonicalCandidates[0].rootDirectory;
      }
    }
    throw new WorkspaceDirectoryRequiredError(
      workspaceId,
      selectedCandidates.map(({ rootDirectory, runId: localRunId }) => ({
        directory: rootDirectory,
        runId: localRunId,
      })),
    );
  }

  return selectedCandidates[0]?.rootDirectory || null;
};

const resolveWorkspaceRootDirectory = async ({
  workspaceId,
  runId,
  directoryOption,
  origin,
  startDirectory = process.cwd(),
}) => {
  if (directoryOption) {
    return {
      rootDirectory: path.resolve(String(directoryOption)),
      layout: "explicit",
      workingFolderRoot: null,
    };
  }

  // An exact branch already opened beside a live worker must win over the
  // canonical Workspace checkout. Otherwise every reopen rediscovers that
  // other Run and can accidentally claim it through lifecycle recovery.
  if (runId) {
    const exactRoot = await resolveRegisteredWorkspaceRootDirectory({
      workspaceId, runId, origin, startDirectory, exactRunOnly: true,
    });
    if (exactRoot) return { rootDirectory: exactRoot, layout: "registered", workingFolderRoot: null };
  }

  const legacyPersistentRoot = path.join(LEGACY_DEFAULT_WORKSPACES_DIRECTORY, workspaceId);
  const registryState = await readRunRegistryState();
  // A canonical source can remain physically present with unsaved changes
  // after a verified recovery handoff. Its retention-only locator must not
  // override the active registered replacement on every subsequent open.
  const persistentRootSuperseded = registryState.retainedRoots.some((item) => sameLocalPath(item, legacyPersistentRoot));

  if (!persistentRootSuperseded && await pathEntryExists(legacyPersistentRoot)) {
    if (!runId || await readOptionalRunMetadata(legacyPersistentRoot)) {
      return {
        rootDirectory: legacyPersistentRoot,
        layout: "legacy-default",
        workingFolderRoot: null,
      };
    }

    // До persistent-layout каждый Run жил в отдельном UUID-каталоге. Уже
    // начатый legacy Run продолжается на месте, чтобы ни один dirty draft не
    // пришлось копировать или молча бросать при обновлении bridge.
    const legacyRunRoot = path.join(legacyPersistentRoot, runId);
    const legacyRunMetadata = await readOptionalRunMetadata(legacyRunRoot);

    if (!legacyRunMetadata) {
      // A legacy container has no current Run metadata of its own. Once the
      // exact target has opened in recovery, prefer that SAME registered Run
      // instead of rediscovering the untouched old delta on every open. Do not
      // adopt another Run's root or silently choose between duplicate copies;
      // both still go through the ordinary selector and native/Git preflight.
      const recoveredRoot = await resolveRegisteredWorkspaceRootDirectory({
        workspaceId, runId, origin, startDirectory, exactRunOnly: true,
      });
      if (recoveredRoot) return { rootDirectory: recoveredRoot, layout: "registered", workingFolderRoot: null };
    }
    return {
      rootDirectory: legacyRunMetadata?.workspaceId === workspaceId
        && legacyRunMetadata?.runId === runId
        ? legacyRunRoot
        : legacyPersistentRoot,
      layout: "legacy-default",
      workingFolderRoot: null,
    };
  }

  // Registry сохраняет единство локального root после переименования папки,
  // запуска из другого окна или обновления bridge. Существующие данные всегда
  // важнее нового default и никогда не мигрируют автоматически.
  const registeredRoot = await resolveRegisteredWorkspaceRootDirectory({
    workspaceId,
    runId,
    origin,
    startDirectory,
  });
  if (registeredRoot) {
    return {
      rootDirectory: registeredRoot,
      layout: runId && sameLocalPath(registeredRoot, workspaceParallelDirectory(registeredRoot, workspaceId, runId))
        ? "parallel" : "registered",
      workingFolderRoot: null,
    };
  }

  const workingFolderRoot = await findTrelioWorkingFolderRoot(startDirectory);
  if (workingFolderRoot) {
    return {
      rootDirectory: path.join(workingFolderRoot, WORKING_FOLDER_WORKSPACES_DIRECTORY_NAME, workspaceId),
      layout: "working-folder",
      workingFolderRoot,
    };
  }

  // Manual/non-onboarded clients retain the old predictable default. Folder-
  // local placement is never inferred from an arbitrary cwd without a managed
  // Trelio binding.
  return {
    rootDirectory: legacyPersistentRoot,
    layout: "legacy-default",
    workingFolderRoot: null,
  };
};

const ensureWorkingFolderWorkspacesDirectory = async (workingFolderRoot) => {
  const workingFolderStat = await fs.lstat(workingFolderRoot);
  if (!workingFolderStat.isDirectory() || workingFolderStat.isSymbolicLink()) {
    throw new Error("Привязанная рабочая папка Trelio больше не является безопасным каталогом.");
  }
  await ensureWorkingFolderGitIgnore(workingFolderRoot);

  const workspacesDirectory = path.join(
    workingFolderRoot,
    WORKING_FOLDER_WORKSPACES_DIRECTORY_NAME,
  );
  let created = false;

  try {
    const directoryStat = await fs.lstat(workspacesDirectory);
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
      throw new Error("Путь workspaces в привязанной папке не является безопасным каталогом.");
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    await fs.mkdir(workspacesDirectory, { mode: 0o700 });
    created = true;
  }

  // Только созданный bridge каталог можно без неожиданного изменения прав
  // усилить до owner-only. Уже существующий обычный `workspaces/` принадлежит
  // пользователю; приватность содержимого обеспечивает каждый root 0700.
  if (created) await ensurePrivateDirectory(workspacesDirectory);
  return workspacesDirectory;
};

const matchesMaterializedRootIdentity = (
  rootDirectory,
  metadata,
  workspaceId,
  origin,
) => (
  metadata?.workspaceId === workspaceId
  && UUID_PATTERN.test(String(metadata.runId || ""))
  && normalizeOrigin(metadata.origin || DEFAULT_ORIGIN) === origin
  && sameLocalPath(String(metadata.workspaceDirectory || ""), path.join(rootDirectory, "workspace"))
);

const assertValidMaterializedRoot = async (rootDirectory, metadata, workspaceId, origin) => {
  if (!matchesMaterializedRootIdentity(rootDirectory, metadata, workspaceId, origin)) {
    throw new Error("Локальный каталог принадлежит другой или повреждённой папке в Трелио.");
  }

  const workspaceDirectory = path.join(rootDirectory, "workspace");
  let gitDirectoryStat;
  try {
    const workspaceStat = await fs.lstat(workspaceDirectory);
    if (!workspaceStat.isDirectory()) throw new Error("Локальная рабочая копия папки в Трелио не является обычным каталогом.");
    gitDirectoryStat = await fs.lstat(path.join(workspaceDirectory, ".git"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    throw new WorkspaceLayoutMigrationBlockedError({
      workspaceId,
      rootDirectory,
      blockingEntries: [{ name: ".trelio-run.json", entryType: "file", reasonCode: "RUN_CHECKOUT_MISSING" }],
    });
  }
  if (!gitDirectoryStat.isDirectory()) {
    throw new Error("Каталог папки в Трелио повреждён: локальный Git-каталог небезопасен.");
  }
};

const readRunRootLocator = async (rootDirectory) => {
  const text = await readBoundedLocalTextFile(
    path.join(rootDirectory, ".trelio-run.json"), MAX_ASSISTANT_RUN_METADATA_BYTES,
  );
  return text === null ? null : JSON.parse(text);
};

const findBoundCheckoutForMissingLegacyWorkspace = async ({
  legacyRoot, workspaceId, requestedRunId, origin, companyId, loadRunSnapshot,
}) => {
  const legacyWorkspace = path.join(legacyRoot, "workspace");
  // A missing .git inside an existing checkout is ambiguous: user files can
  // still be there. Only the absence of the whole workspace/ allows selection
  // of a different checkout. Never remove or rewrite the old root, including
  // backups and pinned context alongside its metadata.
  if (await pathEntryExists(legacyWorkspace)) return null;
  const legacyMetadata = await readRunRootLocator(legacyRoot);
  if (!matchesMaterializedRootIdentity(legacyRoot, legacyMetadata, workspaceId, origin)
    || legacyMetadata.runId === requestedRunId
    || (legacyMetadata.company?.id && legacyMetadata.company.id !== companyId)) return null;

  const binding = await findTrelioWorkingFolderRoot();
  if (!binding) return null;
  const workspacesDirectory = path.join(binding, WORKING_FOLDER_WORKSPACES_DIRECTORY_NAME);
  const boundRoot = path.join(workspacesDirectory, workspaceId);
  if (sameLocalPath(legacyRoot, boundRoot)) return null;
  try {
    // Inspect each prospective parent without following directory symlinks.
    // An absent or unsafe target cannot turn this into a new checkout.
    for (const directory of [binding, workspacesDirectory, boundRoot]) {
      if (!(await fs.lstat(directory)).isDirectory()) return null;
    }
    const boundMetadata = await readRunRootLocator(boundRoot);
    if (!matchesMaterializedRootIdentity(boundRoot, boundMetadata, workspaceId, origin)
      || (boundMetadata.company?.id && boundMetadata.company.id !== companyId)) return null;
    await assertValidMaterializedRoot(boundRoot, boundMetadata, workspaceId, origin);
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof WorkspaceLayoutMigrationBlockedError) return null;
    throw error;
  }

  // The local Run record is only a locator. Native terminal state proves that
  // selecting the existing bound checkout cannot interrupt a live or portable
  // Run. The target still runs the ordinary Git, server state and claim checks.
  const { run: legacyRun } = await loadRunSnapshot(legacyMetadata.runId) || {};
  if (!TERMINAL_RUN_STATUSES.has(legacyRun?.status) || await pathEntryExists(legacyWorkspace)) return null;
  return boundRoot;
};

const resolveRecordedMaterializedHead = (metadata) => [
  metadata.materializedHead,
  metadata.candidateHead,
  metadata.draftHead,
  metadata.baseHead,
].map((value) => String(value || "")).find((value) => GIT_OBJECT_PATTERN.test(value)) || null;

const isNonWritableLegacyRunResidue = async (legacyRoot) => {
  const entries = await fs.readdir(legacyRoot, { withFileTypes: true });

  for (const entry of entries) {
    // Старый Run мог оставить только закреплённый read-only context. Не трогаем
    // его байты, но и не блокируем новый persistent root, если здесь нет
    // writable workspace, из которого нужно восстанавливать пользовательскую дельту.
    if (entry.name === "context" && entry.isDirectory() && !entry.isSymbolicLink()) {
      continue;
    }
    const inspection = await inspectBenignWorkspaceMetadataFile(legacyRoot, entry.name);
    if (!inspection.isBenign && !inspection.missing) return false;
  }

  return true;
};

const loadExactWorkspaceRun = async ({
  origin,
  token,
  workspaceId,
  runId,
  companyEncryption,
}) => {
  // The overview is a 50-Run UI window, not an authoritative membership or
  // lifecycle check. An older local root must be resolved by exact server ID
  // before bridge may reuse its Git checkout or claim that Run again.
  const rawSnapshot = await readJsonResponse(await request(
    origin,
    token,
    `/api/agent-workspaces/workspaces/${workspaceId}/runs/${runId}`,
  ));
  if (
    rawSnapshot?.run?.id !== runId
    || rawSnapshot?.run?.workspaceId !== workspaceId
    || (rawSnapshot.latestCheckpoint !== null
      && rawSnapshot.latestCheckpoint?.runId !== runId)
  ) {
    throw new Error("Trelio вернул Agent Run другой папки.");
  }
  return hydrateAgentCompanyEncryptedJson({
    value: rawSnapshot,
    origin,
    token,
    companyEncryption,
  });
};

const preflightWorkspaceDirectory = async ({
  workspaceId,
  origin,
  requestedRunId,
  rootDirectory,
  directoryOption,
  overview,
  loadRunState,
  loadRunSnapshot,
}) => {
  let rootStat;

  try {
    rootStat = await fs.lstat(rootDirectory);
  } catch (error) {
    if (error.code === "ENOENT") {
      return { rootDirectoryExists: false, existingMetadata: null, legacyContainer: false };
    }
    throw error;
  }

  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error("Выбранный локальный root существует и не является безопасным каталогом.");
  }

  const existingMetadata = await readOptionalRunMetadata(rootDirectory);

  if (existingMetadata) {
    await assertValidMaterializedRoot(rootDirectory, existingMetadata, workspaceId, origin);
    if (
      existingMetadata.company?.id
      && overview?.company?.id
      && existingMetadata.company.id !== overview.company.id
    ) {
      throw new Error("Локальная копия папки принадлежит другой компании Trelio.");
    }
    const localRunState = await loadRunState(existingMetadata.runId);
    const continuingSameRun = requestedRunId === existingMetadata.runId;

    if (!continuingSameRun) {
      const reusableExpiredRun = localRunState?.status === "expired"
        ? await canReplaceStaleEmptyExpiredRun({
            rootDirectory,
            metadata: existingMetadata,
            snapshot: await loadRunSnapshot(existingMetadata.runId),
          })
        : false;
      if (!localRunState || (!TERMINAL_RUN_STATUSES.has(localRunState.status) && !reusableExpiredRun)) {
        if (localRunState?.status === "expired") {
          throw new WorkspaceRunReclaimRequiredError({
            workspaceId,
            sourceRunId: existingMetadata.runId,
            targetRunId: requestedRunId,
          });
        }
        // Keep the checked local Run identity even when its server state is
        // unavailable. A generic child failure loses this safe continuation and
        // encourages repeated new opens or cancellation of unsaved work. The
        // exact prepare/open still enforces live ACL, claim and fencing rules;
        // this preflight never takes over the lease or modifies the source root.
        throw new WorkspaceRunReclaimRequiredError({
          workspaceId,
          sourceRunId: existingMetadata.runId,
          targetRunId: requestedRunId,
          reasonCode: "LOCAL_UNFINISHED_RUN_REQUIRES_REVIEW",
        });
      }

      const localHead = (await runGit(["rev-parse", "HEAD"], {
        cwd: existingMetadata.workspaceDirectory,
      })).stdout.trim();
      const recordedHead = resolveRecordedMaterializedHead(existingMetadata);
      const acceptedHead = String(overview?.workspace?.acceptedHead || "");

      if (!recordedHead || (localHead !== recordedHead && localHead !== acceptedHead)) {
        throw new Error(
          "Локальная Git-история расходится со служебным снимком предыдущего Run. Bridge не будет заменять даже clean committed changes.",
        );
      }

      const localStatus = await getGitStatus(
        existingMetadata.workspaceDirectory,
        existingMetadata.objects || [],
      );
      if (localStatus) {
        // Новый MCP Run уже существует, но bridge ещё ничего не записал в его
        // local root. Возвращаем bounded recovery envelope: host может открыть
        // exact Run в отдельной папке и перенести только выбранную дельту, не
        // перемещая и не очищая файлы завершённого Run за пользователя.
        throw new WorkspaceLocalRecoveryRequiredError({
          workspaceId,
          sourceRunId: existingMetadata.runId,
          targetRunId: requestedRunId,
          sourceRunStatus: localRunState.status,
          sourceDirectory: rootDirectory,
          sourceWorkspaceDirectory: existingMetadata.workspaceDirectory,
          suggestedDirectory: workspaceRecoveryDirectory(rootDirectory, workspaceId, requestedRunId),
          lastSavedDraftHead: existingMetadata.draftHead || null,
          changes: localStatus.split("\n"),
        });
      }
    }

    return { rootDirectoryExists: true, existingMetadata, legacyContainer: false };
  }

  const defaultPersistentRoot = path.join(LEGACY_DEFAULT_WORKSPACES_DIRECTORY, workspaceId);

  if (directoryOption || !sameLocalPath(rootDirectory, defaultPersistentRoot)) {
    throw new Error(
      directoryOption
        ? "Выбранный --dir уже существует, но не принадлежит папке в Трелио."
        : "Локальный root уже существует, но не принадлежит папке в Трелио.",
    );
  }

  // Старый layout оставлял под workspace-id только UUID-каталоги Run. Новый
  // persistent root может быть создан рядом с ними, но лишь после проверки
  // каждого legacy Run по серверу и локальному Git.
  const entries = await fs.readdir(rootDirectory, { withFileTypes: true });
  const legacyRunEntries = [];
  const blockingEntries = [];

  for (const entry of entries) {
    const metadataInspection = await inspectBenignWorkspaceMetadataFile(rootDirectory, entry.name);
    if (metadataInspection.isBenign || metadataInspection.missing) {
      continue;
    }

    if (entry.isDirectory() && UUID_PATTERN.test(entry.name)) {
      legacyRunEntries.push(entry);
      continue;
    }

    blockingEntries.push({
      name: entry.name,
      entryType: metadataInspection.entryType || describeDirectoryEntryType(entry),
      reasonCode: metadataInspection.reasonCode || "UNRECOGNIZED_ENTRY",
      ...(metadataInspection.sizeBytes === undefined
        ? {}
        : { sizeBytes: metadataInspection.sizeBytes }),
    });
  }

  if (blockingEntries.length > 0) {
    throw new WorkspaceLayoutMigrationBlockedError({
      workspaceId,
      rootDirectory,
      blockingEntries,
    });
  }

  for (const entry of legacyRunEntries) {
    const legacyRoot = path.join(rootDirectory, entry.name);
    const legacyMetadata = await readOptionalRunMetadata(legacyRoot);
    const legacyRunState = await loadRunState(entry.name);

    if (!legacyMetadata) {
      // A UUID child containing only pinned context has no writable checkout.
      // Its server Run may still have a draft or checkpoint, but opening a
      // different Run in the parent neither overwrites that server work nor
      // removes the old context. Resolve the exact identity before ignoring it;
      // an unknown child remains a layout blocker.
      if (legacyRunState && await isNonWritableLegacyRunResidue(legacyRoot)) {
        continue;
      }
      throw new WorkspaceLayoutMigrationBlockedError({
        workspaceId,
        rootDirectory,
        blockingEntries: [{
          name: entry.name,
          entryType: "directory",
          reasonCode: "LEGACY_RUN_METADATA_NOT_FOUND",
        }],
      });
    }
    if (legacyMetadata.runId !== entry.name) {
      throw new WorkspaceLayoutMigrationBlockedError({
        workspaceId,
        rootDirectory,
        blockingEntries: [{
          name: entry.name,
          entryType: "directory",
          reasonCode: "LEGACY_RUN_ID_MISMATCH",
        }],
      });
    }
    await assertValidMaterializedRoot(legacyRoot, legacyMetadata, workspaceId, origin);
    if (
      legacyMetadata.company?.id
      && overview?.company?.id
      && legacyMetadata.company.id !== overview.company.id
    ) {
      throw new Error("Legacy Run принадлежит другой компании Trelio.");
    }
    const materializedRunState = await loadRunState(legacyMetadata.runId);
    if (!materializedRunState) {
      throw new WorkspaceLayoutMigrationBlockedError({
        workspaceId,
        rootDirectory,
        blockingEntries: [{
          name: entry.name,
          entryType: "directory",
          reasonCode: "LEGACY_RUN_STATUS_UNKNOWN",
        }],
      });
    }
    // The old UUID checkout is never replaced by the new persistent checkout.
    // Its ignored bridge-owned AGENTS/CLAUDE files may use an older template:
    // their bytes matter for deleting that old root, but not for opening a
    // separate checkout while leaving the source untouched.
    if (await hasUnmanagedWorkspaceRootEntries(legacyRoot)) {
      throw new WorkspaceLayoutMigrationBlockedError({
        workspaceId,
        rootDirectory,
        blockingEntries: [{
          name: entry.name,
          entryType: "directory",
          reasonCode: "LEGACY_RUN_LOCAL_CHANGES",
        }],
      });
    }
    let localChanges;
    try {
      localChanges = await collectLegacyRunChangesForSiblingOpen(legacyMetadata);
    } catch {
      // An unreadable Git state cannot be described as a bounded delta. Keep
      // the original fail-closed blocker instead of guessing what to carry.
      throw new WorkspaceLayoutMigrationBlockedError({
        workspaceId,
        rootDirectory,
        blockingEntries: [{
          name: entry.name,
          entryType: "directory",
          reasonCode: "LEGACY_RUN_LOCAL_CHANGES",
        }],
      });
    }
    if (localChanges.length > 0) {
      if (TERMINAL_RUN_STATUSES.has(materializedRunState.status)) {
        // A terminal source cannot accept another checkpoint. Open the exact
        // target Run in a sibling root, compare this delta, and keep every
        // source byte available until the useful material is saved.
        throw new WorkspaceLocalRecoveryRequiredError({
          workspaceId,
          sourceRunId: legacyMetadata.runId,
          targetRunId: requestedRunId,
          sourceRunStatus: materializedRunState.status,
          sourceDirectory: legacyRoot,
          sourceWorkspaceDirectory: legacyMetadata.workspaceDirectory,
          suggestedDirectory: workspaceRecoveryDirectory(rootDirectory, workspaceId, requestedRunId),
          lastSavedDraftHead: legacyMetadata.draftHead || null,
          changes: localChanges,
        });
      }
      // A known unfinished source is a Run-lifecycle review, not an unknown
      // directory whose owner must authorize archiving. Reuse the SAME exact
      // recovery route as persistent roots: review its files/checkpoint under
      // native ACL/claim/fencing, then continue the pending target. This does
      // not cancel/take over a live worker or modify any source file here.
      throw new WorkspaceRunReclaimRequiredError({
        workspaceId,
        sourceRunId: legacyMetadata.runId,
        targetRunId: requestedRunId,
        reasonCode: materializedRunState.status === "expired"
          ? "LOCAL_EXPIRED_RUN_REQUIRES_REVIEW" : "LOCAL_UNFINISHED_RUN_REQUIRES_REVIEW",
      });
    }
  }

  return { rootDirectoryExists: true, existingMetadata: null, legacyContainer: true };
};

const synchronizePersistentWorkspaceToAcceptedHead = async ({
  origin,
  token,
  workspaceId,
  acceptedHead,
  metadata,
  companyEncryption,
}) => {
  if (!GIT_OBJECT_PATTERN.test(String(acceptedHead || ""))) {
    throw new Error("Trelio не вернул корректную принятую ревизию папки.");
  }

  const workspaceDirectory = metadata.workspaceDirectory;
  const localHead = (await runGit(["rev-parse", "HEAD"], {
    cwd: workspaceDirectory,
  })).stdout.trim();

  if (localHead === acceptedHead) return false;

  if (localHead !== resolveRecordedMaterializedHead(metadata)) {
    throw new Error(
      "Локальная Git-история изменилась после preflight. Новый Run не создан; committed changes сохранены.",
    );
  }

  // Статус проверяется второй раз непосредственно перед заменой tracked tree:
  // пользователь мог изменить файл, пока bridge получал server overview.
  if (await getGitStatus(workspaceDirectory, metadata.objects || [])) {
    throw new Error(
      "Локальная папка изменилась во время сверки с сервером. Новый Run не создан; локальные файлы сохранены.",
    );
  }

  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-accepted-sync-"));
  const bundlePath = path.join(temporaryDirectory, "accepted.bundle");

  try {
    const endpoint = companyEncryption
      ? `/api/agent-workspaces/workspaces/${workspaceId}/encrypted-bundle`
      : `/api/agent-workspaces/workspaces/${workspaceId}/bundle`;
    const pathname = `${endpoint}?${new URLSearchParams({ head: acceptedHead }).toString()}`;
    if (companyEncryption) {
      await requestAndDecryptCompanyWorkspaceBundle({
        origin,
        token,
        pathname,
        destination: bundlePath,
        companyEncryption,
        expectedWorkspaceId: workspaceId,
        expectedWorkspaceHead: acceptedHead,
        inspectResponse: (response) => {
          if (response.headers.get("x-trelio-accepted-head") !== acceptedHead) {
            throw new Error("Trelio вернул bundle другой принятой ревизии папки.");
          }
        },
      });
    } else {
      const response = await request(origin, token, pathname);
      if (response.headers.get("x-trelio-accepted-head") !== acceptedHead) {
        throw new Error("Trelio вернул bundle другой принятой ревизии папки.");
      }
      await writeResponseToFile(response, bundlePath);
    }

    // Между завершёнными Run история может законно расходиться: например,
    // отменённый draft не является предком нового accepted head. Замена
    // разрешена только после server-terminal + clean проверок выше.
    await fastForwardMaterializedBundle({
      bundlePath,
      workspaceDirectory,
      head: acceptedHead,
      knownObjects: metadata.objects || [],
      allowHistoryReplacement: true,
      expectedLocalHead: localHead,
    });
    return true;
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
};

/** A finish can add its own immutable worklog after the portable draft
 * checkpoint. The draft and candidate may be sibling commits after the
 * common index rebuild. Only exact trees differing by this Run's one newly
 * generated journal entry qualify, never an arbitrary local continuation. */
export const retainedAssistantFinishDraftHead = async (metadata, candidateHead) => {
  const draftHead = metadata.draftHead ?? null;
  if (draftHead === null || draftHead === candidateHead) return draftHead;
  const exactHead = value => typeof value === "string" && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(value);
  if (!exactHead(draftHead) || !exactHead(candidateHead) || !exactHead(metadata.baseHead)) {
    throw new Error("Retained Workspace finish lacks an exact Git revision.");
  }
  const { workspaceDirectory, automaticWorklogPath } = metadata;
  if (typeof automaticWorklogPath !== "string"
    || !/^worklog\/\d{4}-\d{2}-\d{2}-run-[0-9a-f-]{36}\.md$/u.test(automaticWorklogPath)
    || !automaticWorklogPath.endsWith(`-run-${requireUuid(metadata.runId, "run")}.md`)) {
    throw new Error("Retained Workspace finish lacks its own automatic worklog.");
  }
  await runGit(["merge-base", "--is-ancestor", metadata.baseHead, draftHead], { cwd: workspaceDirectory });
  await runGit(["merge-base", "--is-ancestor", metadata.baseHead, candidateHead], { cwd: workspaceDirectory });
  const { stdout } = await runGit(
    ["diff", "--name-status", "--no-renames", "-z", draftHead, candidateHead, "--"],
    { cwd: workspaceDirectory },
  );
  if (stdout !== `A\0${automaticWorklogPath}\0`
    || await readGitTreeEntry(workspaceDirectory, metadata.baseHead, automaticWorklogPath)) {
    throw new Error("Retained Workspace candidate differs from the portable draft.");
  }
  const entry = await readGitTreeEntry(workspaceDirectory, candidateHead, automaticWorklogPath);
  if (entry?.mode !== "100644" || entry.objectType !== "blob") {
    throw new Error("Retained Workspace finish contains an unsafe automatic worklog.");
  }
  return draftHead;
};

/** A final portable draft is already immutable and validated. No staging,
 * new checkpoint, or inference about a provider is involved in resuming it.
 * These checks run under the existing Workspace finish lock before claim and
 * again before submission with the current Run lease.
 */
export const assertPortableAssistantFinish = async ({ metadata, snapshot, receipt, status }) => {
  const { run, latestCheckpoint } = snapshot ?? {};
  const { workspaceId, runId, draftHead, checkpointId } = receipt;
  if (metadata.scopeType !== "task" || !hasFinishRecoveryMarker(metadata)
    || metadata.terminalStatus || metadata.workspaceId !== workspaceId || metadata.runId !== runId
    || run?.workspaceId !== workspaceId || run.id !== runId || run.status !== status
    || run.baseHead !== metadata.baseHead || run.draftHead !== draftHead || run.candidateHead
    || metadata.baseHead === draftHead || metadata.draftHead !== draftHead
    || metadata.candidateHead !== draftHead || metadata.materializedHead !== draftHead
    || latestCheckpoint?.id !== checkpointId || latestCheckpoint.runId !== runId
    || latestCheckpoint.checkpointType !== "handoff" || latestCheckpoint.candidateHead !== draftHead
    || latestCheckpoint.nextActionJson?.taskOutcome !== "no_status_change"
    || (status === "running" && (run.leaseId !== metadata.leaseId || run.fencingToken !== metadata.fencingToken))) {
    throw new Error("The final assistant draft or its native handoff changed.");
  }
  const head = await runGit(["rev-parse", "HEAD"], { cwd: metadata.workspaceDirectory,
    env: { GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1" } });
  if (head.stdout.trim() !== draftHead || await getGitStatus(metadata.workspaceDirectory, metadata.objects ?? [])) {
    throw new Error("The final assistant draft has different local files.");
  }
};

/** Preservation-only recovery of a pre-metadata open, never adoption. Native
 * base bytes are reconstructed independently by the ordinary bundle/object
 * engine. Compare real files (including ignored files), HEAD and complete index,
 * not Git's cached clean bit. Retain every source byte and its Git history even
 * on success. A staged edit, hidden flag, divergent HEAD, extra file, symlink or
 * newly published metadata refuses; no cleanup/metadata repair is authorised.
 */
export const assertPristineIncompleteWorkspaceRoots = async (roots, freshWorkspace, baseHead, signal) => {
  if (!roots.length) return;
  const env = { GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1",
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false" };
  const index = (directory) => runGit(["ls-files", "--stage", "-z"], { cwd: directory, env, signal });
  const expectedIndex = (await index(freshWorkspace)).stdout;
  const expectedBytes = await fingerprintWorkspaceInspection(freshWorkspace, { signal });
  for (const root of roots) {
    signal?.throwIfAborted();
    const rootStat = await fs.lstat(root);
    const entries = await fs.readdir(root, { withFileTypes: true });
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()
      || entries.some(entry => !["workspace", "context"].includes(entry.name)
        || !entry.isDirectory() || entry.isSymbolicLink())) {
      throw new Error("Незавершённая локальная копия изменилась до восстановления.");
    }
    const directory = path.join(root, "workspace");
    const gitStat = await fs.lstat(path.join(directory, ".git"));
    if (!gitStat.isDirectory() || gitStat.isSymbolicLink()) {
      throw new Error("Незавершённая локальная копия не содержит безопасный Git.");
    }
    // The pre-metadata tree has no trusted ownership record. Refuse links and
    // special nodes anywhere in its Git metadata before Git could follow them.
    // This read-only walk shares the original open clock and never repairs ACLs.
    let gitEntries = 0;
    const verifyGitEntries = async (current) => {
      signal?.throwIfAborted();
      for (const entry of await fs.readdir(current, { withFileTypes: true })) {
        if (++gitEntries > 100_000) throw new Error("Незавершённый Git превышает предел проверки.");
        const item = path.join(current, entry.name), stat = await fs.lstat(item);
        if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) {
          throw new Error("Незавершённый Git содержит неподдерживаемый тип файла.");
        }
        if (stat.isDirectory()) await verifyGitEntries(item);
      }
    };
    await verifyGitEntries(path.join(directory, ".git"));
    const head = (await runGit(["rev-parse", "HEAD"], { cwd: directory, env, signal })).stdout.trim();
    if (head !== baseHead || (await index(directory)).stdout !== expectedIndex
      || await fingerprintWorkspaceInspection(directory, { signal }) !== expectedBytes) {
      throw new Error("Незавершённая локальная копия содержит несохранённые изменения.");
    }
  }
  signal?.throwIfAborted();
};

const openWorkspaceLocked = async (origin, options, workspaceId, retainedAssistantFinish, localMaterializationSignal, assertAssistantMaterializationCurrent) => {
  const token = await requireToken(origin);
  let compatibility = await ensureBridgeCompatibility(origin, token);
  let activeAgentRules = compatibility?.agentRules ?? null;
  const workspaceRouting = await resolveBridgeDataPlaneRouting({ origin, token, workspaceId });
  const workspaceOrigin = workspaceRouting.requestOrigin;
  // Exact open-команду строит уже допущенный MCP-вызов. Модельная политика
  // использует только server-side runtime session, созданную trusted hook.
  const runtimeSessionId = parseRuntimeSessionOption(options);
  // Read the private pipe only after compatibility/routing: if the initial
  // preflight hands off to an updated bridge, its child still owns this input.
  // Older servers ignore the optional navigation header.
  const codexThreadId = options["codex-navigation-input"] === true
    ? await readCodexNavigationThreadId(process.stdin)
    : null;
  const navigationHeaders = codexThreadId ? { "x-trelio-codex-thread-id": codexThreadId } : {};
  const requestedRunId = options.run ? requireUuid(options.run, "run") : null;
  const rootResolution = await resolveWorkspaceRootDirectory({
    workspaceId,
    runId: requestedRunId,
    directoryOption: options.dir,
    origin,
  });
  let { rootDirectory } = rootResolution;
  let parallelOpen = rootResolution.layout === "parallel";

  // Проверяем (и при первом open создаём) только общий folder-local container
  // до server start/claim. Небезопасный `workspaces` должен остановить команду
  // до появления Run, который bridge затем не сможет материализовать.
  if (rootResolution.layout === "working-folder") {
    await ensureWorkingFolderWorkspacesDirectory(rootResolution.workingFolderRoot);
  } else if (path.basename(path.dirname(rootDirectory)) === WORKING_FOLDER_WORKSPACES_DIRECTORY_NAME) {
    const possibleBinding = path.dirname(path.dirname(rootDirectory));
    // Registered or explicit copies still use the same ignore rule when
    // they already sit beneath the active binding. No repair of other roots.
    if (await findTrelioWorkingFolderRoot(possibleBinding) === possibleBinding) {
      await ensureWorkingFolderGitIgnore(possibleBinding);
    }
  }
  let rootDirectoryExists = false;

  try {
    const rootStat = await fs.lstat(rootDirectory);

    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      throw new Error("Выбранный локальный root существует и не является безопасным каталогом.");
    }
    rootDirectoryExists = true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  let runPayload;
  let runOverview = null;
  let companyEncryption = null;

  // Любой reuse существующего root сначала получает live server state. Без
  // этой сверки bridge не может доказать terminal status прежнего Run и не
  // имеет права ни перезаписывать файлы, ни создавать новый writable Run.
  if (requestedRunId || rootDirectoryExists) {
    const rawOverview = await readJsonResponse(await request(
      workspaceOrigin,
      token,
      `/api/agent-workspaces/workspaces/${workspaceId}`,
    ));
    if (
      !rawOverview.company
      || !UUID_PATTERN.test(String(rawOverview.company.id || ""))
      || typeof rawOverview.company.slug !== "string"
    ) {
      throw new Error("Trelio не вернул компанию папки.");
    }
    if (
      workspaceRouting.company
      && (
        rawOverview.company.id !== workspaceRouting.company.id
        || rawOverview.company.slug !== workspaceRouting.company.slug
      )
    ) {
      throw new Error("Trelio вернул папку другой компании после выбора data plane.");
    }
    // Продолжение существующего Run может содержать зашифрованные pinned
    // инструкции. Поэтому устройство и scope открываются до чтения snapshot и
    // до claim: в server request никогда не попадает ключ шифрования.
    companyEncryption = await ensureCompanyEncryptionContext({
      origin,
      requestOrigin: workspaceOrigin,
      token,
      company: rawOverview.company,
    });
    const overview = await hydrateAgentCompanyEncryptedJson({
      value: rawOverview,
      origin: workspaceOrigin,
      token,
      companyEncryption,
    });
    runOverview = overview;
  }

  const exactRuns = new Map();
  const loadRunSnapshot = async (runId) => {
    if (exactRuns.has(runId)) return exactRuns.get(runId);
    let exactRun;
    try {
      exactRun = await loadExactWorkspaceRun({
        origin: workspaceOrigin,
        token,
        workspaceId,
        runId,
        companyEncryption,
      });
    } catch (error) {
      // A scoped 404 is a verified missing Run, not proof of terminal state.
      // Legacy migration uses null to report the precise unsafe directory;
      // access and transport errors still fail without touching local data.
      if (!(error instanceof TrelioApiError) || error.statusCode !== 404) throw error;
      exactRun = null;
    }
    exactRuns.set(runId, exactRun);
    return exactRun;
  };
  const loadRunState = async (runId) => {
    const recentRun = runOverview?.runs?.find((run) => run.id === runId);
    // An expired overview row may have been reclaimed after that bounded
    // response. Use the same exact snapshot needed for checkpoint proof as
    // the current status, rather than authorizing reuse from stale metadata.
    if (recentRun?.status === "expired") {
      return (await loadRunSnapshot(runId))?.run ?? null;
    }
    if (recentRun) return recentRun;
    return (await loadRunSnapshot(runId))?.run ?? null;
  };

  let displacedLegacyRoot = null;
  if (!retainedAssistantFinish && rootDirectoryExists && rootResolution.layout === "legacy-default"
    && sameLocalPath(rootDirectory, path.join(LEGACY_DEFAULT_WORKSPACES_DIRECTORY, workspaceId))) {
    const boundCheckout = await findBoundCheckoutForMissingLegacyWorkspace({
      legacyRoot: rootDirectory, workspaceId, requestedRunId, origin,
      companyId: runOverview?.company?.id, loadRunSnapshot,
    });
    if (boundCheckout) {
      displacedLegacyRoot = rootDirectory;
      rootDirectory = boundCheckout;
    }
  }

  const preflight = (directory, explicit = options.dir) => preflightWorkspaceDirectory({
    workspaceId,
    origin,
    requestedRunId,
    rootDirectory: directory,
    directoryOption: explicit,
    overview: runOverview,
    loadRunState,
    loadRunSnapshot,
  });
  const incompleteRoots = [];
  let directoryPreflight;
  try {
    // A cancelled old opener can leave base/context bytes without publishing
    // its private metadata. Never adopt/delete these directories or infer
    // ownership from their name. Only an exact admitted, unsaved own Run may
    // open a fresh deterministic sibling; below, every preserved writable tree
    // must match the freshly materialized native base byte-for-byte before the
    // new metadata can become usable. Unknown/dirty sources remain hard errors.
    if (localMaterializationSignal && requestedRunId && rootDirectoryExists && options.dir
      && currentWorkspaceExecutionProfile()?.kind === "digital_assistant"
      && runOverview?.workspace?.id === workspaceId && !await readOptionalRunMetadata(rootDirectory)) {
      const originalRun = await loadRunSnapshot(requestedRunId);
      if (originalRun?.run?.id === requestedRunId && originalRun.run.workspaceId === workspaceId
        && ["running", "expired"].includes(originalRun.run.status)
        && GIT_OBJECT_PATTERN.test(originalRun.run.baseHead)
        && !expiredRunHasServerWork(originalRun)) {
        for (let depth = 0; depth < 4; depth++) {
          localMaterializationSignal.throwIfAborted();
          const rootStat = await fs.lstat(rootDirectory);
          if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
            throw new Error("Незавершённый локальный root не является безопасным каталогом.");
          }
          const entries = await fs.readdir(rootDirectory, { withFileTypes: true });
          if (entries.some(entry => !["workspace", "context"].includes(entry.name)
            || !entry.isDirectory() || entry.isSymbolicLink())
            || (entries.length && !entries.some(entry => entry.name === "workspace"))) {
            throw new Error("Незавершённый локальный root содержит неподтверждённые файлы.");
          }
          if (entries.length) incompleteRoots.push(rootDirectory);
          const sibling = workspaceRecoveryDirectory(rootDirectory, workspaceId, requestedRunId);
          let stat;
          try { stat = await fs.lstat(sibling); }
          catch (error) { if (error.code !== "ENOENT") throw error; }
          if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) {
            throw new Error("Отдельный корень не является безопасным каталогом.");
          }
          const siblingMetadata = stat ? await readOptionalRunMetadata(sibling) : null;
          if (!stat || siblingMetadata) {
            const siblingPreflight = await preflight(sibling, true);
            if (siblingPreflight.existingMetadata?.runId
              && siblingPreflight.existingMetadata.runId !== requestedRunId) {
              throw new Error("Отдельный корень уже принадлежит другому Run.");
            }
            directoryPreflight = siblingPreflight;
            rootDirectory = sibling;
            rootDirectoryExists = directoryPreflight.rootDirectoryExists;
            parallelOpen = true;
            break;
          }
          // Only a derived sibling in this SAME parent is considered. A fixed
          // bound prevents a disk census or unbounded chain of abandoned roots.
          rootDirectory = sibling;
        }
        if (!directoryPreflight) throw new Error("Превышен предел незавершённых локальных копий.");
      }
    }
    directoryPreflight ??= await preflight(rootDirectory);
    if (displacedLegacyRoot && (!directoryPreflight.existingMetadata
      || await pathEntryExists(path.join(displacedLegacyRoot, "workspace")))) {
      throw new Error("Локальные копии папки изменились во время открытия; повторите выбор каталога.");
    }
  } catch (error) {
    // The server has already prepared an independent Run. A known live Run
    // occupying the default checkout is not a content conflict and must not
    // force a takeover/cancellation of its worker. Keep every source byte and
    // registry entry; open ONLY the requested branch in its deterministic
    // sibling. Explicit paths, unknown/expired state and unsafe roots retain
    // their ordinary refusal. Exact native claim below still checks the target.
    const sourceRunId = error?.details?.runId;
    if (options.dir || !requestedRunId || error?.code !== "TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED"
      || error.details?.reasonCode !== "LOCAL_UNFINISHED_RUN_REQUIRES_REVIEW"
      || sourceRunId === requestedRunId) throw error;
    // The same refusal can describe a child inside an old multi-Run
    // container. That container is not one worker's checkout: bypassing its
    // migration would skip review of other unfinished/unknown children.
    // Admit a sibling only for the exact materialized root already validated
    // by preflight, never for a container inferred from one live child.
    const sourceMetadata = await readOptionalRunMetadata(rootDirectory);
    if (sourceMetadata?.runId !== sourceRunId) throw error;
    await assertValidMaterializedRoot(rootDirectory, sourceMetadata, workspaceId, origin);
    if (!["running", "waiting_for_human", "review"].includes((await loadRunSnapshot(sourceRunId))?.run?.status)) throw error;
    rootDirectory = workspaceParallelDirectory(rootDirectory, workspaceId, requestedRunId);
    parallelOpen = true;
    directoryPreflight = await preflight(rootDirectory, true);
    rootDirectoryExists = directoryPreflight.rootDirectoryExists;
  }
  const registerOpenedRoot = () => registerRunRoot(rootDirectory, {
    loadSourceRun: async (sourceRunId) => (await loadExactWorkspaceRun({
      origin: workspaceOrigin, token, workspaceId, runId: sourceRunId, companyEncryption,
    }))?.run ?? null,
  });

  if (!requestedRunId && directoryPreflight.existingMetadata) {
    const acceptedHead = runOverview?.workspace?.acceptedHead;
    await synchronizePersistentWorkspaceToAcceptedHead({
      origin: workspaceOrigin,
      token,
      workspaceId,
      acceptedHead,
      metadata: directoryPreflight.existingMetadata,
      companyEncryption,
    });
    // Даже если последующий server start временно не состоится, локальная
    // сверка является активностью и metadata должна честно описывать уже
    // materialized accepted head, а не прежний terminal Run snapshot.
    await writeRunMetadata(path.join(rootDirectory, ".trelio-run.json"), {
      ...directoryPreflight.existingMetadata,
      materializedHead: acceptedHead,
      lastUsedAt: new Date().toISOString(),
    });
  }

  if (requestedRunId) {
    const existingRun = await loadRunState(requestedRunId);
    if (!existingRun) {
      throw new Error("Run не найден в указанной папке или недоступен пользователю.");
    }
    // This object is an in-process option of the signed assistant worker,
    // never a flag or a model-selected path. The worker holds the existing
    // finish lock while the original Run's live lease is claimed.
    if (retainedAssistantFinish && (
      retainedAssistantFinish.workspaceId !== workspaceId
      || retainedAssistantFinish.runId !== requestedRunId
      || existingRun.status !== "expired"
      || existingRun.baseHead !== retainedAssistantFinish.baseHead
      || runOverview?.workspace?.acceptedHead !== retainedAssistantFinish.baseHead
      || (existingRun.draftHead ?? null) !== retainedAssistantFinish.draftHead
      || existingRun.candidateHead
    )) {
      throw new Error("Исходный Run изменился перед восстановлением незавершённого сохранения.");
    }
    const retainedTaskHandoff = retainedAssistantFinish?.retainedTaskHandoff;
    const localDraftRecovery = retainedAssistantFinish?.localDraftRecovery;
    if (localDraftRecovery) {
      const local = await readOptionalRunMetadata(rootDirectory);
      if (!local) refuseAssistantRecovery("checkout");
      assertAssistantLocalDraftRun(local, exactRuns.get(requestedRunId), localDraftRecovery.basis, "expired");
      await verifyAssistantLocalDraft({ metadata: local, ...localDraftRecovery });
    }
    if (retainedAssistantFinish?.portableFinish) {
      const local = await readOptionalRunMetadata(rootDirectory);
      if (!local) throw new Error("The final assistant draft lacks its original checkout.");
      await assertPortableAssistantFinish({ metadata: local, snapshot: exactRuns.get(requestedRunId),
        receipt: retainedAssistantFinish.portableFinish, status: "expired" });
    }
    if (retainedTaskHandoff) {
      // The common opener rereads the native Run before claiming it. Compare
      // the previously verified handoff again under the same local lock.
      const local = await readOptionalRunMetadata(rootDirectory);
      if (!local) throw new Error("The retained task checkout is missing.");
      await verifyRetainedAssistantHandoff({ metadata: local,
        checkpoint: exactRuns.get(requestedRunId)?.latestCheckpoint, proof: retainedTaskHandoff });
    }
    const pinnedAgentRules = existingRun.agentInstructionsSnapshotJson?.platform;

    if (pinnedAgentRules) {
      // Claim продолжает exact immutable Run, поэтому его pinned revision
      // важнее более новой live revision, уже загруженной preflight-ом.
      activeAgentRules = await cacheAgentRules(origin, pinnedAgentRules);
    } else {
      activeAgentRules = null;
    }
    localMaterializationSignal?.throwIfAborted();
    const claimedRun = await readJsonResponse(await request(
      workspaceOrigin,
      token,
      `/api/agent-workspaces/runs/${requestedRunId}/claim`,
      {
        method: "POST",
        signal: localMaterializationSignal,
        headers: { "content-type": "application/json", "x-trelio-work-start-presentation": "1", ...navigationHeaders },
        body: JSON.stringify({
          expectedFencingToken: existingRun.fencingToken,
          clientKind: "workspace-bridge",
          clientVersion: PLUGIN_VERSION,
          ...(runtimeSessionId ? { runtimeSessionId } : {}),
          ...(activeAgentRules
            ? { platformRulesSha256: activeAgentRules.sha256 }
            : {}),
        }),
      },
    ));
    runPayload = {
      run: claimedRun,
      workspace: runOverview.workspace,
      company: runOverview.company,
    };
  } else {
    // Если super-admin опубликовал новую revision между preflight и start,
    // backend отклонит старый hash до создания Run. Bridge перечитывает
    // правила и повторяет только безопасный идемпотентный start максимум дважды.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        runPayload = await readJsonResponse(await request(
          workspaceOrigin,
          token,
          `/api/agent-workspaces/workspaces/${workspaceId}/runs`,
          {
            method: "POST",
            headers: { "content-type": "application/json", ...navigationHeaders },
            body: JSON.stringify({
              clientKind: "workspace-bridge",
              clientVersion: PLUGIN_VERSION,
              ...(runtimeSessionId ? { runtimeSessionId } : {}),
              ...(activeAgentRules
                ? { platformRulesSha256: activeAgentRules.sha256 }
                : {}),
            }),
          },
        ));
        break;
      } catch (error) {
        if (
          !(error instanceof TrelioApiError)
          || error.code !== "AGENT_WORKSPACE_RULES_CHANGED"
          || attempt === 2
        ) {
          throw error;
        }

        compatibility = await ensureBridgeCompatibility(origin, token);
        activeAgentRules = compatibility?.agentRules ?? null;
      }
    }
  }

  if (!runPayload) {
    throw new Error("Trelio не создал Agent Run после синхронизации правил.");
  }
  if (
    !runPayload.company
    || !UUID_PATTERN.test(String(runPayload.company.id || ""))
    || typeof runPayload.company.slug !== "string"
  ) {
    throw new Error("Trelio не вернул компанию папки.");
  }
  if (
    workspaceRouting.company
    && (
      runPayload.company.id !== workspaceRouting.company.id
      || runPayload.company.slug !== workspaceRouting.company.slug
    )
  ) {
    throw new Error("Trelio вернул Run другой компании после выбора data plane.");
  }
  // Encryption access is resolved before any bundle or context bytes are
  // downloaded. For a protected company this is the fail-closed boundary:
  // the bridge either opens the exact local device envelope or materializes
  // nothing at all.
  companyEncryption ??= await ensureCompanyEncryptionContext({
    origin,
    requestOrigin: workspaceOrigin,
    token,
    company: runPayload.company,
  });
  if (
    workspaceRouting.company
    && (workspaceRouting.encryptionState === "encrypted") !== Boolean(companyEncryption)
  ) {
    // Encryption state changing between the content-free routing read and the
    // first content response must be retried from a fresh command. Continuing
    // could put one company's bytes onto the wrong destination IP.
    throw new Error("Состояние шифрования компании изменилось после выбора data plane.");
  }
  // Все marker-ы раскрываются в памяти bridge до первого обращения к полям
  // Run. На диск затем попадает только локальная рабочая копия пользователя;
  // backend продолжает видеть лишь opaque ciphertext.
  runPayload = await hydrateAgentCompanyEncryptedJson({
    value: runPayload,
    origin: workspaceOrigin,
    token,
    companyEncryption,
  });
  const agentRun = runPayload.run;
  const pinnedRunAgentRules = agentRun.agentInstructionsSnapshotJson?.platform;

  if (pinnedRunAgentRules) {
    activeAgentRules = await cacheAgentRules(origin, pinnedRunAgentRules);
  }
  const runId = requireUuid(agentRun.id, "run");
  const overviewRun = Array.isArray(runOverview?.runs)
    ? runOverview.runs.find((item) => item?.id === runId)
    : null;
  let openedRunAuthor = selectAgentWorkspaceRunAuthor(overviewRun, agentRun);

  if (!openedRunAuthor?.displayName && !openedRunAuthor?.username) {
    let authorOverview = null;

    try {
      // Compact MCP open already has a pre-claim overview. The direct bridge
      // start compatibility path does not, so enrich only that path with one
      // token-free metadata read instead of adding author bytes to the
      // model-visible prepare response.
      authorOverview = await readJsonResponse(await request(
        workspaceOrigin,
        token,
        `/api/agent-workspaces/workspaces/${workspaceId}`,
      ));
    } catch {
      // Friendly identity is not mutation authority. Preserve the stable
      // initiating member id already returned with the Run and let the final
      // checkpoint retry enrichment before rendering the durable worklog.
    }

    if (authorOverview) {
      if (
        authorOverview?.company?.id !== runPayload.company.id
        || authorOverview?.workspace?.id !== workspaceId
      ) {
        throw new Error("Trelio вернул другую область при чтении автора Agent Run.");
      }
      openedRunAuthor = selectAgentWorkspaceRunAuthor(
        authorOverview.runs?.find((item) => item?.id === runId),
        openedRunAuthor,
      );
    }
  }
  const materializedHead = GIT_OBJECT_PATTERN.test(String(agentRun.draftHead || ""))
    ? String(agentRun.draftHead)
    : String(agentRun.baseHead);
  const latestRunCheckpoint = findLatestRunCheckpoint(runOverview, runId)
    || exactRuns.get(runId)?.latestCheckpoint
    || null;
  const workspaceDirectory = path.join(rootDirectory, "workspace");
  const metadataPath = path.join(rootDirectory, ".trelio-run.json");

  const existingMetadata = await readOptionalRunMetadata(rootDirectory);

  if (retainedAssistantFinish && !existingMetadata) {
    throw new Error("Локальный кандидат недоступен; новый корень для сохранения не создаётся.");
  }
  if (existingMetadata) {
    await assertValidMaterializedRoot(rootDirectory, existingMetadata, workspaceId, origin);
    const continuingSameRun = existingMetadata.runId === runId;
    const localHead = (await runGit(["rev-parse", "HEAD"], {
      cwd: workspaceDirectory,
    })).stdout.trim();
    let downloadedEncryptedDraft = null;

    // The last finish can commit the candidate locally before its upload.
    // For this one owned recovery, keep that exact tree instead of trying
    // to sync it backwards to the unchanged server base. No ordinary open
    // gets this exception, and the ordinary finish still validates/uploads
    // the complete delta and performs its server acceptance CAS.
    if (retainedAssistantFinish && (!continuingSameRun
      || !retainedAssistantFinish.localDraftRecovery && existingMetadata.candidateHead !== retainedAssistantFinish.candidateHead
      || localHead !== retainedAssistantFinish.candidateHead
      || existingMetadata.baseHead !== agentRun.baseHead
      || (!retainedAssistantFinish.retainedTaskHandoff && !retainedAssistantFinish.localDraftRecovery
        && await getGitStatus(workspaceDirectory, existingMetadata.objects || [])))) {
      throw new Error("Локальный кандидат изменился; незавершённое сохранение не восстановлено.");
    }
    if (retainedAssistantFinish?.retainedTaskHandoff) {
      await verifyRetainedAssistantHandoff({ metadata: existingMetadata,
        checkpoint: exactRuns.get(runId)?.latestCheckpoint, proof: retainedAssistantFinish.retainedTaskHandoff });
    }
    if (retainedAssistantFinish?.localDraftRecovery) {
      await verifyAssistantLocalDraft({ metadata: existingMetadata, ...retainedAssistantFinish.localDraftRecovery });
    }
    if (localHead !== materializedHead && !retainedAssistantFinish) {
      const syncDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-draft-sync-"));
      const syncBundlePath = path.join(syncDirectory, "run.bundle");

      try {
        const pathname = `/api/agent-workspaces/runs/${runId}/${companyEncryption ? "encrypted-bundle" : "bundle"}`;
        if (companyEncryption) {
          const download = await requestAndDecryptCompanyWorkspaceBundle({
            origin: workspaceOrigin,
            token,
            pathname,
            destination: syncBundlePath,
            companyEncryption,
            expectedWorkspaceId: workspaceId,
            expectedWorkspaceHead: materializedHead,
          signal: localMaterializationSignal,
          localMaterializationSignal,
            inspectResponse: (response) => parseEncryptedDraftRevisionResponseDescriptor(
              response,
              {
                workspaceHead: materializedHead,
                baseHead: agentRun.baseHead,
                scopeId: companyEncryption.runtime.scope.id,
                scopeEpoch: companyEncryption.runtime.scope.epoch,
                writerDeviceId: companyEncryption.runtime.device.id,
              },
            ),
          });
          downloadedEncryptedDraft = download.inspected;
        } else {
          const bundleResponse = await request(workspaceOrigin, token, pathname);
          await writeResponseToFile(bundleResponse, syncBundlePath);
        }
        await fastForwardMaterializedBundle({
          bundlePath: syncBundlePath,
          workspaceDirectory,
          head: materializedHead,
          knownObjects: existingMetadata.objects || [],
          // Новый Run переиспользует clean папку завершённого Run. Его base
          // уже server-pinned, поэтому здесь допустима смена ветви истории;
          // продолжение того же Run по-прежнему допускает лишь fast-forward.
          allowHistoryReplacement: !continuingSameRun,
          expectedLocalHead: localHead,
          // Продолжение exact Run может безопасно открыть server draft в
          // отдельном root и сопоставить его с локальной дельтой. Для другого
          // Run действует отдельный terminal-root recovery contract.
          draftRecovery: continuingSameRun ? {
            workspaceId,
            runId,
            sourceDirectory: rootDirectory,
            sourceWorkspaceDirectory: workspaceDirectory,
            suggestedDirectory: workspaceRecoveryDirectory(rootDirectory, workspaceId, runId),
            baseHead: String(agentRun.baseHead),
          } : null,
        });
      } finally {
        await fs.rm(syncDirectory, { recursive: true, force: true });
      }
    }
    await materializeRuntimeControlFiles(workspaceDirectory);
    const now = new Date().toISOString();
    // Claim всегда ротирует lease/fencing pair, а новый Run меняет всю
    // server-pinned identity. Metadata публикуется до context sync, чтобы
    // повторный open продолжал уже exact новый Run после сетевого сбоя.
    const refreshedMetadata = {
      ...existingMetadata,
      schemaVersion: 3,
      origin,
      pluginVersion: PLUGIN_VERSION,
      hostRuntimeVersion: HOST_RUNTIME_VERSION,
      scopeType: runPayload.workspace?.scopeType || existingMetadata.scopeType || null,
      company: runPayload.company,
      encryption: companyEncryption?.metadata ?? { enabled: false },
      workspaceId,
      runId,
      clientKind: agentRun.clientKind || null,
      clientMetadataSource: typeof agentRun.clientMetadataJson?.source === "string"
        ? agentRun.clientMetadataJson.source
        : null,
      leaseId: agentRun.leaseId,
      fencingToken: agentRun.fencingToken,
      baseHead: agentRun.baseHead,
      draftHead: agentRun.draftHead || null,
      materializedHead: retainedAssistantFinish?.candidateHead ?? materializedHead,
      encryptedDraft: downloadedEncryptedDraft
        || (continuingSameRun && agentRun.draftHead
          ? resolveReusableEncryptedDraftRevision({
              metadata: existingMetadata,
              companyEncryption,
              workspaceHead: materializedHead,
            })
          : null)
        || undefined,
      workspaceDirectory,
      contextHeads: agentRun.contextHeadsJson || {},
      agentInstructionsSnapshot: agentRun.agentInstructionsSnapshotJson,
      userProfileSnapshot: agentRun.userProfileSnapshotJson,
      runtimePolicySnapshot: agentRun.runtimePolicySnapshotJson,
      runtimeAttestation: agentRun.runtimeAttestationJson,
      runAuthor: selectAgentWorkspaceRunAuthor(
        openedRunAuthor,
        continuingSameRun ? existingMetadata.runAuthor : null,
      ),
      contexts: [],
      contextObjects: [],
      terminalStatus: undefined,
      terminalAt: undefined,
      cleanupEligibleAfterDays: undefined,
      // automaticWorklogPath is scoped to one exact Run because its filename
      // includes that Run UUID. Reusing a persistent Workspace root for a new
      // Run must not carry the previous path forward; continuation of the same
      // Run keeps it so a crashed finish remains idempotent.
      automaticWorklogPath: continuingSameRun
        ? existingMetadata.automaticWorklogPath
        : undefined,
      mergedFrom: continuingSameRun ? existingMetadata.mergedFrom : undefined,
      claimedAt: now,
      lastUsedAt: now,
    };
    localMaterializationSignal?.throwIfAborted();
    await assertAssistantMaterializationCurrent?.(agentRun);
    await assertPristineIncompleteWorkspaceRoots(incompleteRoots, workspaceDirectory, agentRun.baseHead, localMaterializationSignal);
    await writeRunMetadata(metadataPath, refreshedMetadata);
    const contexts = await materializeRunContexts({
      origin: workspaceOrigin,
      token,
      rootDirectory,
      runId,
      contextHeads: refreshedMetadata.contextHeads,
      companyEncryption,
      localMaterializationSignal,
    });
    const objects = await materializeWorkspaceObjects({
      origin: workspaceOrigin,
      token,
      runId,
      workspaceDirectory,
      knownObjects: existingMetadata.objects || [],
    });
    await writeContextIndex(
      rootDirectory,
      contexts,
      agentRun.agentInstructionsSnapshotJson,
      agentRun.userProfileSnapshotJson,
      latestRunCheckpoint,
      runId,
    );
    localMaterializationSignal?.throwIfAborted();
    await assertPristineIncompleteWorkspaceRoots(incompleteRoots, workspaceDirectory, agentRun.baseHead, localMaterializationSignal);
    await assertAssistantMaterializationCurrent?.(agentRun);
    await writeRunMetadata(metadataPath, {
      ...refreshedMetadata,
      contexts: serializeMaterializedContexts(contexts),
      objects,
      lastUsedAt: new Date().toISOString(),
    });
    await registerOpenedRoot();
    await synchronizeRunCodexTitle({ metadata: refreshedMetadata, workspaceOrigin, token, companyEncryption });
    process.stdout.write(`${workspaceDirectory}\n`);
    return;
  }

  if (rootDirectoryExists && !directoryPreflight.legacyContainer) {
    throw new Error("Локальный root существует, но не прошёл проверку постоянной папки в Трелио.");
  }

  if (!rootDirectoryExists) {
    if (rootResolution.layout === "working-folder" && !parallelOpen) {
      // Повторная проверка непосредственно перед mkdir закрывает обычную гонку
      // между network preflight и локальной материализацией.
      await ensureWorkingFolderWorkspacesDirectory(rootResolution.workingFolderRoot);
    }
    if (rootResolution.layout === "working-folder" || parallelOpen) {
      // Parent уже проверен, поэтому exact non-recursive mkdir не последует по
      // внезапно появившемуся root-symlink и не присвоит существующий каталог.
      await fs.mkdir(rootDirectory, { mode: 0o700 });
      await ensurePrivateDirectory(rootDirectory);
    } else {
      await fs.mkdir(rootDirectory, { recursive: true, mode: 0o700 });
    }
  }
  let ownsRootDirectory = !rootDirectoryExists;
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-workspace-"));

  try {
    const baseBundlePath = path.join(temporaryDirectory, "base.bundle");
    const pathname = `/api/agent-workspaces/runs/${runId}/${companyEncryption ? "encrypted-bundle" : "bundle"}`;
    let downloadedEncryptedDraft = null;
    if (companyEncryption) {
      const download = await requestAndDecryptCompanyWorkspaceBundle({
        origin: workspaceOrigin,
        token,
        pathname,
        destination: baseBundlePath,
        companyEncryption,
        expectedWorkspaceId: workspaceId,
        expectedWorkspaceHead: materializedHead,
        signal: localMaterializationSignal,
        localMaterializationSignal,
        inspectResponse: (response) => parseEncryptedDraftRevisionResponseDescriptor(
          response,
          {
            workspaceHead: materializedHead,
            baseHead: agentRun.baseHead,
            scopeId: companyEncryption.runtime.scope.id,
            scopeEpoch: companyEncryption.runtime.scope.epoch,
            writerDeviceId: companyEncryption.runtime.device.id,
          },
        ),
      });
      downloadedEncryptedDraft = download.inspected;
    } else {
      const baseResponse = await request(workspaceOrigin, token, pathname, { signal: localMaterializationSignal });
      await writeResponseToFile(baseResponse, baseBundlePath);
    }
    await materializeBundle({
      bundlePath: baseBundlePath,
      directory: workspaceDirectory,
      head: materializedHead,
      branch: "trelio-candidate",
      signal: localMaterializationSignal,
    });
    await materializeRuntimeControlFiles(workspaceDirectory);
    const objects = await materializeWorkspaceObjects({
      origin: workspaceOrigin,
      token,
      runId,
      workspaceDirectory,
    });

    await assertPristineIncompleteWorkspaceRoots(incompleteRoots, workspaceDirectory, agentRun.baseHead, localMaterializationSignal);
    const contextHeads = agentRun.contextHeadsJson || {};
    const contexts = await materializeRunContexts({
      origin: workspaceOrigin,
      token,
      rootDirectory,
      runId,
      contextHeads,
      companyEncryption,
      localMaterializationSignal,
    });
    await writeContextIndex(
      rootDirectory,
      contexts,
      agentRun.agentInstructionsSnapshotJson,
      agentRun.userProfileSnapshotJson,
      latestRunCheckpoint,
      runId,
    );

    const now = new Date().toISOString();
    const metadata = {
      schemaVersion: 3,
      origin,
      pluginVersion: PLUGIN_VERSION,
      hostRuntimeVersion: HOST_RUNTIME_VERSION,
      scopeType: runPayload.workspace?.scopeType || null,
      company: runPayload.company,
      encryption: companyEncryption?.metadata ?? { enabled: false },
      workspaceId,
      runId,
      clientKind: agentRun.clientKind || null,
      clientMetadataSource: typeof agentRun.clientMetadataJson?.source === "string"
        ? agentRun.clientMetadataJson.source
        : null,
      leaseId: agentRun.leaseId,
      fencingToken: agentRun.fencingToken,
      baseHead: agentRun.baseHead,
      draftHead: agentRun.draftHead || null,
      materializedHead,
      encryptedDraft: downloadedEncryptedDraft || undefined,
      workspaceDirectory,
      contextHeads,
      agentInstructionsSnapshot: agentRun.agentInstructionsSnapshotJson,
      userProfileSnapshot: agentRun.userProfileSnapshotJson,
      runtimePolicySnapshot: agentRun.runtimePolicySnapshotJson,
      runtimeAttestation: agentRun.runtimeAttestationJson,
      runAuthor: openedRunAuthor,
      contexts: serializeMaterializedContexts(contexts),
      objects,
      createdAt: now,
      claimedAt: now,
      lastUsedAt: now,
    };
    localMaterializationSignal?.throwIfAborted();
    // A long local history restore is not authority. Native independently
    // checks the exact own Run/pass and current lease before local publication.
    await assertPristineIncompleteWorkspaceRoots(incompleteRoots, workspaceDirectory, agentRun.baseHead, localMaterializationSignal);
    await assertAssistantMaterializationCurrent?.(agentRun);
    await writeRunMetadata(metadataPath, metadata);
    await registerOpenedRoot();
    await synchronizeRunCodexTitle({ metadata, workspaceOrigin, token, companyEncryption });
    process.stdout.write(`${workspaceDirectory}\n`);
  } catch (error) {
    // Не оставляем полуматериализованный Run: следующий open должен либо найти
    // полностью готовый metadata, либо начать в чистом каталоге. Для нового
    // root удаляется exact каталог; в legacy-container удаляются только три
    // новых пути persistent-layout, а старые UUID-каталоги не затрагиваются.
    if (ownsRootDirectory) {
      // Related contexts may already be read-only when a late source/native
      // guard refuses publication. Use the common no-follow context disposer
      // only inside this newly created root; never chmod/delete a preserved
      // partial source or mask a failed cleanup as a usable checkout.
      await removeBridgeOwnedContextEntry(path.join(rootDirectory, "context"));
      await fs.rm(rootDirectory, { recursive: true, force: true });
      ownsRootDirectory = false;
    } else if (directoryPreflight.legacyContainer) {
      await Promise.all([
        makeWritable(workspaceDirectory).catch(() => undefined),
        makeWritable(path.join(rootDirectory, "context")).catch(() => undefined),
      ]);
      await Promise.all([
        fs.rm(workspaceDirectory, { recursive: true, force: true }),
        fs.rm(path.join(rootDirectory, "context"), { recursive: true, force: true }),
        fs.rm(metadataPath, { force: true }),
      ]);
    }
    throw error;
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
};

const openWorkspace = async (origin, options, retainedAssistantFinish, localMaterializationSignal, assertAssistantMaterializationCurrent) => {
  const workspaceId = requireUuid(options.workspace, "workspace");

  await withWorkspaceOpenLock(
    workspaceId,
    () => openWorkspaceLocked(origin, options, workspaceId, retainedAssistantFinish, localMaterializationSignal, assertAssistantMaterializationCurrent),
  );

  // Schedule only after the new Run is visible to the retention guards. The
  // open child can now exit and the MCP host can register its heartbeat.
  scheduleAutomaticLocalCleanup(origin);
};

const validateWorkspaceReadSnapshot = (rawSnapshot, workspaceId) => {
  const acceptedHead = String(rawSnapshot?.workspace?.acceptedHead || "");
  const company = rawSnapshot?.company;

  if (
    rawSnapshot?.schemaVersion !== 1
    || rawSnapshot.workspace?.id !== workspaceId
    || !GIT_OBJECT_PATTERN.test(acceptedHead)
    || !UUID_PATTERN.test(String(company?.id || ""))
    || typeof company?.slug !== "string"
    || !company.slug
    || typeof company?.name !== "string"
    || !rawSnapshot.agentInstructionsSnapshot
  ) {
    throw new Error("Trelio вернул некорректный снимок папки для чтения.");
  }

  return { acceptedHead, company };
};

const writeWorkspaceInspectionContext = async ({
  rootDirectory,
  publishedRootDirectory,
  workspace,
  company,
  acceptedHead,
  agentInstructionsSnapshot,
  userProfileSnapshot,
}) => {
  const agentInstructions = await writeAgentInstructionsSnapshot(
    rootDirectory,
    agentInstructionsSnapshot,
  );
  const userProfile = await writeUserProfileSnapshot(
    rootDirectory,
    userProfileSnapshot,
  );
  const contextDirectory = path.join(rootDirectory, "context");
  const indexPath = path.join(contextDirectory, "index.json");
  await fs.writeFile(indexPath, `${JSON.stringify({
    schemaVersion: 1,
    mode: "read_only_accepted_workspace",
    generatedAt: new Date().toISOString(),
    workspace: {
      id: workspace.id,
      scopeType: workspace.scopeType,
      scopeKey: workspace.scopeKey,
      acceptedHead,
    },
    company,
    agentInstructions: {
      ...agentInstructions,
      path: path.join(publishedRootDirectory, "context", "agent-instructions.md"),
    },
    userProfile: {
      ...userProfile,
      path: path.join(publishedRootDirectory, "context", "user-profile.md"),
    },
  }, null, 2)}\n`, { mode: 0o600 });

  if (process.platform !== "win32") {
    await fs.chmod(indexPath, 0o444);
  }
  await makeReadOnly(contextDirectory);
  if (process.platform !== "win32") {
    await fs.chmod(contextDirectory, 0o555);
  }
};

const removePreviousWorkspaceInspection = async (rootDirectory, workspaceId) => {
  try {
    const rootStat = await fs.lstat(rootDirectory);

    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      throw new Error(`Путь снимка папки для чтения имеет небезопасный тип: ${rootDirectory}`);
    }
    const metadata = await readPrivateJsonFile(
      path.join(rootDirectory, ".trelio-inspection.json"),
    );
    if (
      metadata.schemaVersion !== 1
      || metadata.mode !== "read_only_accepted_workspace"
      || metadata.workspaceId !== workspaceId
      || !sameLocalPath(String(metadata.workspaceDirectory || ""), path.join(rootDirectory, "workspace"))
    ) {
      throw new Error(
        `Существующий каталог не принадлежит снимку папки ${workspaceId} для чтения: ${rootDirectory}`,
      );
    }

    // Only an exact bridge-owned root with matching private metadata can be
    // replaced. This avoids following or deleting a user-created directory
    // that happens to use the same workspace UUID.
    await makeWritable(rootDirectory);
    await fs.rm(rootDirectory, { recursive: true, force: true });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
};

/** Hash actual bytes, not Git's cached stat/index: unchanged mtimes, ignored
 * files and assume-unchanged flags must not make an edited inspection reusable. */
export const fingerprintWorkspaceInspection = async (directory, { signal } = {}) => {
  const digest = crypto.createHash("sha256");
  const walk = async (relative = "") => {
    signal?.throwIfAborted();
    const entries = await fs.readdir(path.join(directory, relative), { withFileTypes: true });
    entries.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
    for (const entry of entries) {
      if (!relative && entry.name === ".git") continue;
      const item = path.posix.join(relative, entry.name);
      const absolute = path.join(directory, item);
      const stat = await fs.lstat(absolute);
      if (stat.isSymbolicLink()) throw new Error("Inspection contains a symbolic link.");
      if (stat.isDirectory()) { digest.update(`directory\0${item}\0`); await walk(item); }
      else if (stat.isFile()) {
        const file = await hashFile(absolute, signal);
        digest.update(`file\0${item}\0${file.sizeBytes}\0${file.sha256}\0`);
      } else throw new Error("Inspection contains an unsupported file type.");
    }
  };
  const root = await fs.lstat(directory);
  if (!root.isDirectory() || root.isSymbolicLink()) throw new Error("Inspection root is not a regular directory.");
  await walk();
  signal?.throwIfAborted();
  return digest.digest("hex");
};

/** Resolve from trusted invocation state only, never a model path. The human
 * cache remains byte/path compatible. A missing assistant resolver must deny
 * before filesystem access instead of leaking its personal profile there. */
export const resolveWorkspaceInspectionDirectory = async () => {
  const profile = currentWorkspaceExecutionProfile();
  if (profile?.kind !== 'digital_assistant') return WORKSPACE_INSPECTION_DIRECTORY;
  if (typeof profile.resolveInspectionDirectory !== 'function') denyWorkspaceExecutionProfile();
  const directory = await profile.resolveInspectionDirectory(resolveWorkspaceBridgeConfigDirectory());
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) denyWorkspaceExecutionProfile();
  return directory;
};

const materializeWorkspaceInspection = async ({
  origin,
  token,
  workspaceId,
  rawSnapshot,
  companyEncryption,
  resolvePayloads,
  signal,
}) => {
  signal?.throwIfAborted();
  const { acceptedHead } = validateWorkspaceReadSnapshot(rawSnapshot, workspaceId);
  const snapshot = await hydrateAgentCompanyEncryptedJson({
    value: rawSnapshot,
    origin,
    token,
    companyEncryption,
    resolvePayloads,
  });
  validateWorkspaceReadSnapshot(snapshot, workspaceId);
  const inspectionDirectory = await resolveWorkspaceInspectionDirectory();
  await ensurePrivateDirectory(inspectionDirectory);
  const targetRoot = path.join(inspectionDirectory, workspaceId);
  // The caller obtained a fresh authenticated read-snapshot and encryption
  // context before this check. A local head alone is never an ACL capability.
  let cached = null;
  try {
    const stat = await fs.lstat(targetRoot);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Unsafe inspection root.");
    cached = await readPrivateJsonFile(path.join(targetRoot, ".trelio-inspection.json"));
    const workspaceDirectory = path.join(targetRoot, "workspace");
    const gitStat = await fs.lstat(path.join(workspaceDirectory, ".git"));
    if (!gitStat.isDirectory() || gitStat.isSymbolicLink()) throw new Error("Unsafe inspection Git directory.");
    const gitHead = await runGit(["rev-parse", "HEAD"], { cwd: workspaceDirectory, signal });
    if (gitHead.stdout.trim() !== acceptedHead) throw new Error("Inspection Git head changed.");
    await runGit(["diff", "--cached", "--quiet", "--no-ext-diff", acceptedHead, "--"], { cwd: workspaceDirectory, signal });
    if (cached.schemaVersion !== 1 || cached.mode !== "read_only_accepted_workspace"
      || cached.origin !== origin || cached.workspaceId !== workspaceId
      || cached.company?.id !== snapshot.company.id || cached.acceptedHead !== acceptedHead
      || !sameLocalPath(cached.workspaceDirectory, workspaceDirectory)
      || JSON.stringify(cached.encryption) !== JSON.stringify(companyEncryption?.metadata ?? { enabled: false })
      || !cached.contentFingerprint
      || cached.contentFingerprint !== await fingerprintWorkspaceInspection(workspaceDirectory, { signal })) cached = null;
  } catch {
    // A missing Git directory or file is also an invalid cache, even if its
    // metadata was already read successfully before the ENOENT.
    cached = null;
  }
  signal?.throwIfAborted();
  if (cached) {
    const contextDirectory = path.join(targetRoot, "context");
    const freshContextRoot = await fs.mkdtemp(path.join(inspectionDirectory, `.${workspaceId}.context-`));
    try {
      await writeWorkspaceInspectionContext({ rootDirectory: freshContextRoot, publishedRootDirectory: targetRoot,
        workspace: snapshot.workspace, company: snapshot.company, acceptedHead,
        agentInstructionsSnapshot: snapshot.agentInstructionsSnapshot, userProfileSnapshot: snapshot.userProfileSnapshot });
      signal?.throwIfAborted();
      const contextStat = await fs.lstat(contextDirectory);
      if (!contextStat.isDirectory() || contextStat.isSymbolicLink()) throw new Error("Unsafe inspection context directory.");
      await makeWritable(contextDirectory);
      await fs.rm(contextDirectory, { recursive: true, force: true });
      // macOS needs write permission on a directory while changing its parent.
      // Keep the source owner-only during that move, then restore read-only mode.
      if (process.platform !== "win32") await fs.chmod(path.join(freshContextRoot, "context"), 0o700);
      await fs.rename(path.join(freshContextRoot, "context"), contextDirectory);
      if (process.platform !== "win32") await fs.chmod(contextDirectory, 0o555);
      return { workspaceDirectory: cached.workspaceDirectory, encryptedRevisionId: cached.encryptedRevisionId, reused: true };
    } finally {
      await makeWritable(freshContextRoot).catch(() => undefined);
      await fs.rm(freshContextRoot, { recursive: true, force: true });
    }
  }
  const stagingRoot = await fs.mkdtemp(path.join(
    inspectionDirectory,
    `.${workspaceId}.staging-`,
  ));
  const temporaryDirectory = await fs.mkdtemp(path.join(
    os.tmpdir(),
    "trelio-workspace-inspection-",
  ));
  const workspaceDirectory = path.join(stagingRoot, "workspace");
  const bundlePath = path.join(temporaryDirectory, "accepted.bundle");
  let published = false;

  try {
    const endpoint = companyEncryption
      ? `/api/agent-workspaces/workspaces/${workspaceId}/encrypted-bundle`
      : `/api/agent-workspaces/workspaces/${workspaceId}/bundle`;
    const pathname = `${endpoint}?${new URLSearchParams({ head: acceptedHead }).toString()}`;
    let encryptedRevisionId = null;
    if (companyEncryption) {
      const download = await requestAndDecryptCompanyWorkspaceBundle({
        origin,
        token,
        pathname,
        destination: bundlePath,
        companyEncryption,
        expectedWorkspaceId: workspaceId,
        expectedWorkspaceHead: acceptedHead,
        signal,
        localMaterializationSignal: signal,
        inspectResponse: (response) => {
          if (response.headers.get("x-trelio-accepted-head") !== acceptedHead) {
            throw new Error("Trelio вернул read-only bundle другой принятой ревизии.");
          }
          return requireUuid(
            response.headers.get("x-trelio-encrypted-revision-id"),
            "encrypted revision",
          );
        },
      });
      encryptedRevisionId = download.inspected;
    } else {
      const response = await request(origin, token, pathname);
      if (response.headers.get("x-trelio-accepted-head") !== acceptedHead) {
        throw new Error("Trelio вернул read-only bundle другой принятой ревизии.");
      }
      await writeResponseToFile(response, bundlePath);
    }
    await materializeBundle({
      bundlePath,
      directory: workspaceDirectory,
      head: acceptedHead,
      branch: "trelio-readonly",
      signal,
    });
    await assertMaterializedWorkspaceFileTypes(workspaceDirectory);
    // chmod-based protection must not appear as content changes when accepted
    // files carry executable bits. The snapshot has no Run metadata or submit
    // route, and this config adds a second local guard on POSIX.
    await runGit(["config", "core.fileMode", "false"], { cwd: workspaceDirectory, signal });
    await makeReadOnly(workspaceDirectory);
    if (process.platform !== "win32") {
      await fs.chmod(workspaceDirectory, 0o555);
    }
    await writeWorkspaceInspectionContext({
      rootDirectory: stagingRoot,
      publishedRootDirectory: targetRoot,
      workspace: snapshot.workspace,
      company: snapshot.company,
      acceptedHead,
      agentInstructionsSnapshot: snapshot.agentInstructionsSnapshot,
      userProfileSnapshot: snapshot.userProfileSnapshot,
    });
    await writePrivateJsonFile(path.join(stagingRoot, ".trelio-inspection.json"), {
      schemaVersion: 1,
      mode: "read_only_accepted_workspace",
      origin,
      pluginVersion: PLUGIN_VERSION,
      hostRuntimeVersion: HOST_RUNTIME_VERSION,
      workspaceId,
      acceptedHead,
      company: snapshot.company,
      encryption: companyEncryption?.metadata ?? { enabled: false },
      encryptedRevisionId,
      workspaceDirectory: path.join(targetRoot, "workspace"),
      createdAt: new Date().toISOString(),
      contentFingerprint: await fingerprintWorkspaceInspection(workspaceDirectory, { signal }),
    });
    signal?.throwIfAborted();
    await removePreviousWorkspaceInspection(targetRoot, workspaceId);
    await fs.rename(stagingRoot, targetRoot);
    published = true;
    return {
      workspaceDirectory: path.join(targetRoot, "workspace"),
      encryptedRevisionId,
    };
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
    if (!published) {
      await makeWritable(stagingRoot).catch(() => undefined);
      await fs.rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined);
    }
  }
};

/**
 * Company cutover creates a complete encrypted Git snapshot, but cannot sign a
 * browser file projection on behalf of a device. Read that existing snapshot
 * through the same authenticated bundle engine as accepted inspection. This is
 * read-only: no Run, projection upload or repair mutation is created. Unlike an
 * inspection, its private plaintext tree is removed before returning anything.
 */
export const withEncryptedAcceptedWorkspaceFiles = async (input, consume) => {
  const { validateWorkspaceFileLocator } = await import("./trelio-workspace-files.mjs");
  validateWorkspaceFileLocator({ ...input, filePath: "WORKSPACE_CONTEXT.md" });
  const stagingRoot = path.join(resolveCompanyContextMirrorDirectory(), "search-staging");
  await ensurePrivateDirectory(stagingRoot);
  const directory = await fs.mkdtemp(path.join(stagingRoot, "accepted-"));
  const bundlePath = path.join(directory, "accepted.bundle");
  const workspaceDirectory = path.join(directory, "workspace");
  try {
    await ensurePrivateDirectory(directory);
    input.signal?.throwIfAborted();
    const readSource = input.readSource ?? (read => read());
    await readSource(() => requestAndDecryptCompanyWorkspaceBundle({
      origin: input.origin, token: input.token, companyEncryption: input.companyEncryption,
      expectedWorkspaceId: input.workspaceId, expectedWorkspaceHead: input.workspaceHead,
      pathname: `/api/agent-workspaces/workspaces/${input.workspaceId}/encrypted-bundle?${new URLSearchParams({ head: input.workspaceHead })}`,
      destination: bundlePath, signal: input.signal,
      inspectResponse: response => {
        if (response.headers.get("x-trelio-accepted-head") !== input.workspaceHead) {
          const error = new Error("WORKSPACE_OUTDATED"); error.code = "WORKSPACE_OUTDATED"; throw error;
        }
      },
    }));
    input.signal?.throwIfAborted();
    await materializeBundle({ bundlePath, directory: workspaceDirectory, head: input.workspaceHead, branch: "trelio-search" });
    await assertMaterializedWorkspaceFileTypes(workspaceDirectory);
    const tree = await runGit(["ls-tree", "-r", "-l", "-z", input.workspaceHead], { cwd: workspaceDirectory });
    const files = tree.stdout.split("\0").filter(Boolean).map(entry => {
      const match = /^(100644|100755) blob ([0-9a-f]{40,64})\s+(\d+)\t([\s\S]+)$/u.exec(entry);
      if (!match || !Number.isSafeInteger(Number(match[3]))) throw new Error("WORKSPACE_FILE_MANIFEST_INVALID");
      const filePath = match[4];
      validateWorkspaceFileLocator({ ...input, filePath });
      return serializeEncryptedWorkspaceBrowserFile({ fileId: match[2], filePath, sizeBytes: Number(match[3]) });
    }).filter(file => isHumanFacingEncryptedWorkspacePath(file.path));
    // Cutover snapshots inline external objects before encryption. Refuse an
    // older pointer-bearing snapshot rather than indexing the pointer itself
    // or returning its bytes as the user's original file.
    for (const file of files) {
      if (file.sizeBytes <= 2048 && parseWorkspaceObjectPointer(await fs.readFile(path.join(workspaceDirectory, file.path)))) {
        throw new Error("WORKSPACE_FILE_EXTERNAL_OBJECT_UNAVAILABLE");
      }
    }
    return await consume({ workspaceDirectory, files });
  } finally {
    // Private staging is never a reusable plaintext mirror. In particular a
    // failed decrypt, cancelled consumer or invalid Git tree cannot leave it.
    await fs.rm(directory, { recursive: true, force: true });
  }
};

/** Stream the immutable blob, not checkout bytes affected by .gitattributes.
 * Only its opaque object id enters Git argv; decrypted filenames stay inside
 * this process, including original-file delivery from an encrypted snapshot.
 */
export const readAcceptedWorkspaceBlob = async ({ workspaceDirectory, blobId, signal }, consume) => {
  if (!GIT_OBJECT_PATTERN.test(String(blobId))) throw new Error("WORKSPACE_FILE_INVALID_LOCATOR");
  const resolvedGit = await requireGitRuntime();
  const child = spawn(resolvedGit.gitPath, ["-c", `core.hooksPath=${GIT_DISABLED_HOOKS_PATH}`,
    "-c", "init.templateDir=", "-c", "core.longpaths=true", "cat-file", "blob", blobId], {
    cwd: workspaceDirectory, stdio: ["ignore", "pipe", "pipe"], signal,
    env: { ...process.env, GIT_CONFIG_GLOBAL: GIT_DISABLED_GLOBAL_CONFIG_PATH,
      GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat" },
  });
  const completion = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolve() : reject(new Error("WORKSPACE_FILE_GIT_READ_FAILED")));
  });
  const closed = new Promise(resolve => child.once("close", resolve));
  completion.catch(() => undefined);
  child.stderr.resume();
  try {
    const result = await consume(child.stdout);
    await completion;
    signal?.throwIfAborted();
    return result;
  } finally {
    child.kill();
    await closed;
  }
};

/** Index the complete accepted head; only verified projection absence uses Git. */
export const readEncryptedWorkspaceSearchDocuments = async (input) => {
  const { readEncryptedWorkspaceFileManifest, readEncryptedWorkspaceSearchChunks, readEncryptedWorkspaceSearchFileBatch,
    ENCRYPTED_SEARCH_BATCH_MAX_FILES, ENCRYPTED_SEARCH_BATCH_MAX_FILE_BYTES } =
    await import("./trelio-workspace-files.mjs");
  // get_workspace needs only the accepted file inventory. Search and fetch
  // still hydrate their complete text projection on their existing paths.
  const toInventoryFile = file => ({ kind: "workspace_file", workspaceId: input.workspaceId,
    workspaceHead: input.acceptedHead, path: file.path, name: file.path.split("/").at(-1),
    sizeBytes: file.sizeBytes, contentType: file.contentType });
  const requestInput = { ...input, workspaceHead: input.acceptedHead };
  const readSource = input.readSource ?? (read => read());
  let files, batchProjectionId;
  try {
    files = await readSource(() => readEncryptedWorkspaceFileManifest(requestInput, {
      onSearchBatchProjection: id => {
        if (!currentWorkspaceExecutionProfile() && typeof input.token === "string" && input.token.startsWith("twb_")) {
          batchProjectionId = id;
        }
      },
    }));
  }
  catch (error) {
    // Do not turn ACL, transport, crypto, stale-head or malformed manifests
    // into an alternate read. Only a proven missing derived projection has a
    // complete canonical encrypted snapshot that can replace it.
    if (error?.code !== "WORKSPACE_BROWSER_PROJECTION_UNAVAILABLE" || error.encryptedBundleReadable !== true) throw error;
    if (input.inventoryOnly) {
      return withEncryptedAcceptedWorkspaceFiles(requestInput, ({ files }) => files.map(toInventoryFile));
    }
    const { chunkWorkspaceText } = await import("./trelio-workspace-text-chunks.mjs");
    return withEncryptedAcceptedWorkspaceFiles(requestInput, async ({ workspaceDirectory, files }) => {
      const documents = [];
      for (const file of files) {
        input.signal?.throwIfAborted();
        const document = { kind: "workspace_file", workspaceId: input.workspaceId, workspaceHead: input.acceptedHead,
          path: file.path, name: file.path.split("/").at(-1), sizeBytes: file.sizeBytes,
          contentType: file.contentType, text: "", chunks: [],
          searchCoverage: { status: "unsupported", indexedBytes: 0, totalBytes: file.sizeBytes } };
        if (file.contentType.startsWith("text/plain")) {
          await readAcceptedWorkspaceBlob({ ...requestInput, workspaceDirectory, blobId: file.id }, async stream => {
            try {
              for await (const chunk of chunkWorkspaceText(stream.iterator({ destroyOnReturn: false }))) document.chunks.push(chunk);
              document.searchCoverage = { status: "complete", indexedBytes: file.sizeBytes, totalBytes: file.sizeBytes };
            } catch (error) {
              if (error?.code !== "ERR_ENCODING_INVALID_ENCODED_DATA" && error?.message !== "WORKSPACE_TEXT_INVALID") throw error;
              document.chunks = [];
              // Complete the verified Git read even for binary mislabeled as
              // text; a failed stream must not become a successful empty hit.
              for await (const _chunk of stream) { /* drain */ }
            }
          });
        }
        documents.push(document);
        input.onHydrationProgress?.();
      }
      return documents;
    });
  }
  const inventory = files.filter((file) => isHumanFacingEncryptedWorkspacePath(file.path))
    .sort((left, right) => left.sizeBytes - right.sizeBytes || (left.path < right.path ? -1 : 1));
  if (input.inventoryOnly) return inventory.map(toInventoryFile);
  const documents = inventory.map((file) => ({ ...toInventoryFile(file),
    sourceFileId: file.id, text: "", chunks: [],
    searchCoverage: { status: "unsupported", indexedBytes: 0, totalBytes: file.sizeBytes } }));
  const byId = new Map(files.map((file) => [file.id, file]));
  const old = input.previousWorkspace;
  const previousDocuments = new Map(old?.id === input.workspaceId
    ? old.documents?.map(document => [document.sourceFileId, document]) ?? [] : []);
  const { scope, device } = input.companyEncryption.runtime;
  const { verifiedWorkspaceSearchCiphertextDigest } = await import("./trelio-workspace-files.mjs");
  const textDocuments = documents.filter(document => {
    if (!document.contentType.startsWith("text/plain")) return false;
    const file = byId.get(document.sourceFileId);
    const digest = verifiedWorkspaceSearchCiphertextDigest(file);
    if (!digest) return true;
    // Persist the proof only in the encrypted mirror. It binds content and
    // index format to the same scope, recipient and file presentation; a
    // matched entry contributes chunks to a NEW current-head record.
    const key = crypto.createHash("sha256").update(JSON.stringify([1, scope.id, scope.epoch, device?.id,
      document.workspaceId, file.id, digest, file.path, file.sizeBytes, file.contentType])).digest("hex");
    document.sourceContentReuseKey = key;
    const prior = previousDocuments.get(file.id);
    if (prior?.sourceContentReuseKey !== key || prior.workspaceId !== input.workspaceId
      || prior.workspaceHead !== old.acceptedHead || !Array.isArray(prior.chunks)
      || !["complete", "unsupported"].includes(prior.searchCoverage?.status)
      || prior.searchCoverage.totalBytes !== file.sizeBytes) return true;
    document.chunks = prior.chunks;
    document.searchCoverage = prior.searchCoverage;
    input.onHydrationProgress?.();
    return false;
  });
  // Amortize per-file HTTP latency only for small, manifest-bounded inputs:
  // at most four files of <=1 MiB (plus fixed container framing) are active.
  // Large/unbounded text files retain the original ONE streaming worker and
  // never overlap that pool. Backpressure, per-file ACL/AAD/digest/head checks
  // and serialized encrypted scratch publication remain unchanged. Binary
  // names need no download; no partial generation is returned or published.
  const small = textDocuments.filter(file => file.sizeBytes <= 1024 * 1024);
  const large = textDocuments.filter(file => file.sizeBytes > 1024 * 1024);
  const deliver = async (document, file, indexed, cacheHit) => {
    document.chunks = indexed.chunks;
    document.searchCoverage = indexed.searchCoverage;
    // Cache entries remain encrypted and exact-head bound. Retention is
    // optional: its per-entry cap never restricts searchable source content.
    if (!cacheHit) await input.searchCache?.write(input, file, JSON.stringify(indexed));
    input.signal?.throwIfAborted();
    input.onHydrationProgress?.();
  };
  let batchedCount = 0;
  if (batchProjectionId) {
    const eligible = small.filter(file => file.sizeBytes <= ENCRYPTED_SEARCH_BATCH_MAX_FILE_BYTES);
    // The verified manifest is size-sorted. Keep at most one batch per
    // Workspace in flight, and never overlap it with large-file downloads.
    while (batchedCount < eligible.length) {
      input.signal?.throwIfAborted();
      const group = eligible.slice(batchedCount, batchedCount + ENCRYPTED_SEARCH_BATCH_MAX_FILES);
      const missing = [];
      const cachedFiles = [];
      for (const document of group) {
        const file = byId.get(document.sourceFileId);
        const cached = await input.searchCache?.read(input, file);
        if (cached == null) missing.push({ document, file });
        else cachedFiles.push({ document, file, cached });
      }
      if (missing.length >= 2) {
        let results;
        try {
          results = await readSource(() => readEncryptedWorkspaceSearchFileBatch(requestInput,
            batchProjectionId, missing.map(({ file }) => file)));
        } catch (error) {
          // These exact structural refusals occur before reading any object.
          // ACL, changed revisions, and malformed/corrupt frames fail closed.
          if (!((error.statusCode === 400 && error.code === "WORKSPACE_SEARCH_BATCH_SIZE_UNSUPPORTED")
            || (error.statusCode === 429 && error.code === "WORKSPACE_SEARCH_BATCH_BUSY"))) throw error;
          break;
        }
        for (const [index, { document, file }] of missing.entries()) await deliver(document, file, results[index], false);
      } else if (missing.length === 1) {
        const { document, file } = missing[0];
        const indexed = await readSource(() => readEncryptedWorkspaceSearchChunks(requestInput, file));
        await deliver(document, file, indexed, false);
      }
      for (const { document, file, cached } of cachedFiles) await deliver(document, file, JSON.parse(cached), true);
      batchedCount += group.length;
    }
  }
  for (const [pending, concurrency] of [[small.slice(batchedCount), 4], [large, 1]]) {
    let next = 0;
    let failed = false;
    // Wait for every started worker before returning a conflict or cancellation.
    // Otherwise abandoned workers could keep downloading/writing after the mirror
    // lock is released and race the next sync. Completed files remain encrypted
    // in the scratchpad; no partial document list is returned to the caller.
    const outcomes = await Promise.allSettled(Array.from({ length: Math.min(concurrency, pending.length) }, async () => {
      try {
        while (!failed && next < pending.length) {
          input.signal?.throwIfAborted();
          const document = pending[next++];
          const file = byId.get(document.sourceFileId);
          const cached = await input.searchCache?.read(input, file);
          const indexed = cached == null
            ? await readSource(() => readEncryptedWorkspaceSearchChunks(requestInput, file))
            : JSON.parse(cached);
          await deliver(document, file, indexed, cached != null);
        }
      } catch (error) {
        failed = true;
        throw error;
      }
    }));
    const failures = outcomes.filter((outcome) => outcome.status === "rejected");
    // A concurrent denial/crypto failure must not be hidden by a sibling head conflict.
    const failure = failures.find((outcome) => outcome.reason?.code !== "WORKSPACE_OUTDATED") ?? failures[0];
    if (failure) throw failure.reason;
  }
  input.signal?.throwIfAborted();
  return documents;
};

export const inspectAcceptedWorkspace = async (origin, options, { signal } = {}) => {
  signal?.throwIfAborted();
  const workspaceId = requireUuid(options.workspace, "workspace");
  const token = await requireToken(origin);
  await ensureBridgeCompatibility(origin, token);
  const routing = await resolveBridgeDataPlaneRouting({ origin, token, workspaceId });
  const workspaceOrigin = routing.requestOrigin;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      // A dedicated accepted-read profile may open its OWN managed envelope
      // before fetching authority. This is the same inspector/materializer,
      // not a second Git/crypto executor. Plain/human profiles retain their
      // existing request/initialization order and general payload resolver.
      const inspectionProfile=currentWorkspaceExecutionProfile();
      const preparedEncryption=await inspectionProfile?.prepareWorkspaceInspection?.({origin,workspaceId,requestOrigin:workspaceOrigin});
      const snapshotHttpResponse = await request(
        workspaceOrigin,
        token,
        `/api/agent-workspaces/workspaces/${workspaceId}/read-snapshot`,
        { signal },
      );
      const snapshotResponse=inspectionProfile?.readWorkspaceInspectionResponse
        ? await inspectionProfile.readWorkspaceInspectionResponse(snapshotHttpResponse) : await readJsonResponse(snapshotHttpResponse);
      const rawSnapshot=inspectionProfile?.unwrapWorkspaceInspectionSnapshot
        ? await inspectionProfile.unwrapWorkspaceInspectionSnapshot(snapshotResponse) : snapshotResponse;
      const { company, acceptedHead } = validateWorkspaceReadSnapshot(rawSnapshot, workspaceId);
      if(preparedEncryption && (preparedEncryption.runtime.company.id!==company.id
        || preparedEncryption.runtime.company.slug!==company.slug))denyWorkspaceExecutionProfile();
      const companyEncryption = preparedEncryption ?? await ensureCompanyEncryptionContext({
        origin,
        requestOrigin: workspaceOrigin,
        token,
        company,
      });
      const inspection = await withWorkspaceOpenLock(workspaceId, () => materializeWorkspaceInspection({
        origin: workspaceOrigin,
        token,
        workspaceId,
        rawSnapshot,
        companyEncryption,
        signal,
      }));
      signal?.throwIfAborted();
      await inspectionProfile?.assertWorkspaceInspectionCurrent?.();
      signal?.throwIfAborted();
      // Internal callers may validate immutable accepted material in the SAME
      // cache. Keys/context stay process-only; the public CLI below still
      // returns only its ordinary read-only directory.
      return { ...inspection, acceptedHead, companyEncryption };
    } catch (error) {
      // The accepted head may legitimately advance between the read-snapshot
      // response and the pinned bundle download. Both operations are read-only,
      // so rebuilding from the new exact head is safe and avoids stale context.
      if (
        !(error instanceof TrelioApiError)
        || error.code !== "WORKSPACE_OUTDATED"
        || attempt === 2
      ) {
        throw error;
      }
    }
  }
};

const inspectWorkspace = async (origin, options, signal) => {
  const inspection = await inspectAcceptedWorkspace(origin, options, { signal });
  process.stdout.write(`${inspection.workspaceDirectory}\n`);
};

/** A business witness must read the immutable Git blob of the freshly
 * authenticated accepted snapshot, never editable files or a timestamp. The
 * computed own path is not caller input. Any previous revision is required to
 * be an ancestor in THAT verified bundle; no historical HTTP or human fallback.
 * Bodies/hashes remain in RAM and are erased before returning structural facts.
 */
export const validateAcceptedAssistantWorkState = async ({ inspection, assistantId, workspaceHead, previousHead = null }) => {
  if (!UUID_PATTERN.test(String(assistantId)) || !GIT_OBJECT_PATTERN.test(String(workspaceHead))
    || inspection?.acceptedHead !== workspaceHead
    || previousHead !== null && !GIT_OBJECT_PATTERN.test(String(previousHead))) denyWorkspaceExecutionProfile();
  const filePath = `assistants/${assistantId}/WORK.md`, directory = inspection.workspaceDirectory;
  const read = async head => {
    const tree = await runGit(["ls-tree", head, "--", filePath], { cwd: directory });
    if (!/^(?:100644|100755) blob [0-9a-f]{40,64}\t/u.test(tree.stdout)
      || tree.stdout.trimEnd().split("\t")[1] !== filePath) denyWorkspaceExecutionProfile();
    const size = await runGit(["cat-file", "-s", `${head}:${filePath}`], { cwd: directory });
    if (!/^[0-9]+\s*$/u.test(size.stdout) || Number(size.stdout) < 1 || Number(size.stdout) > 65_536) denyWorkspaceExecutionProfile();
    const bytes = await readGitRevisionFileBytes({ workspaceDirectory: directory, workspaceHead: head, filePath });
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (bytes.length > 65_536 || !text.trim() || text.includes("\0")) denyWorkspaceExecutionProfile();
      return crypto.createHash("sha256").update(bytes).digest();
    } finally { bytes.fill(0); }
  };
  let current, previous;
  try {
    current = await read(workspaceHead);
    if (previousHead && previousHead !== workspaceHead) {
      await runGit(["merge-base", "--is-ancestor", previousHead, workspaceHead], { cwd: directory });
      previous = await read(previousHead);
      if (!crypto.timingSafeEqual(current, previous)) denyWorkspaceExecutionProfile();
    }
  } catch { denyWorkspaceExecutionProfile(); }
  finally { current?.fill(0); previous?.fill(0); }
};

const migrateEncryptedWorkspaceBrowserFiles = async (origin, options) => {
  const workspaceId = requireUuid(options.workspace, "workspace");
  const token = await requireToken(origin);
  await ensureBridgeCompatibility(origin, token);
  const routing = await resolveBridgeDataPlaneRouting({ origin, token, workspaceId });
  const workspaceOrigin = routing.requestOrigin;
  const rawSnapshot = await readJsonResponse(await request(
    workspaceOrigin,
    token,
    `/api/agent-workspaces/workspaces/${workspaceId}/read-snapshot`,
  ));
  const { acceptedHead, company } = validateWorkspaceReadSnapshot(rawSnapshot, workspaceId);
  const companyEncryption = await ensureCompanyEncryptionContext({
    origin,
    requestOrigin: workspaceOrigin,
    token,
    company,
  });

  if (!companyEncryption) {
    throw new Error("Миграция файловой проекции нужна только зашифрованной компании.");
  }

  const inspection = await materializeWorkspaceInspection({
    origin: workspaceOrigin,
    token,
    workspaceId,
    rawSnapshot,
    companyEncryption,
  });

  await withEncryptedWorkspaceBrowserProjection({
    metadata: {
      workspaceId,
      workspaceDirectory: inspection.workspaceDirectory,
      objects: [],
    },
    workspaceHead: acceptedHead,
    companyEncryption,
    temporaryPrefix: "trelio-browser-projection-migration",
  }, async (projection) => {
    const record = buildEncryptedAgentWorkspaceBrowserProjectionMigrationRecord({
      companyId: companyEncryption.runtime.company.id,
      workspaceId,
      workspaceHead: acceptedHead,
      encryptedRevisionId: inspection.encryptedRevisionId,
      projectionId: projection.projectionId,
      scopeId: companyEncryption.runtime.scope.id,
      scopeEpoch: companyEncryption.runtime.scope.epoch,
      writerDeviceId: companyEncryption.runtime.device.id,
      ciphertextSha256: projection.ciphertextSha256,
      ciphertextSizeBytes: projection.ciphertextSizeBytes,
      indexSha256: projection.indexSha256,
      fileCount: projection.fileCount,
    });
    const signature = await signCompanyEncryptionRecord(
      companyEncryption.device.privateKeys.signingPrivateKey,
      record,
    );
    const response = await request(
      workspaceOrigin,
      token,
      `/api/agent-workspaces/workspaces/${workspaceId}/encrypted-browser-projection-migration`,
      {
        method: "POST",
        duplex: "half",
        headers: {
          "content-type": ENCRYPTED_WORKSPACE_BROWSER_PROJECTION_CONTENT_TYPE,
          "content-length": String(projection.ciphertextSizeBytes),
          "x-trelio-workspace-head": acceptedHead,
          "x-trelio-encrypted-revision-id": inspection.encryptedRevisionId,
          "x-trelio-browser-projection-id": projection.projectionId,
          "x-trelio-scope-id": companyEncryption.runtime.scope.id,
          "x-trelio-scope-epoch": String(companyEncryption.runtime.scope.epoch),
          "x-trelio-writer-device-id": companyEncryption.runtime.device.id,
          "x-trelio-ciphertext-sha256": projection.ciphertextSha256,
          "x-trelio-index-sha256": projection.indexSha256,
          "x-trelio-file-count": String(projection.fileCount),
          "x-trelio-signature": signature,
        },
        body: createReadStream(projection.projectionPath),
      },
    );
    const result = await response.json();

    if (
      result?.state !== "accepted"
      || result.workspaceHead !== acceptedHead
      || !UUID_PATTERN.test(String(result.projectionId || ""))
      || Number(result.fileCount) !== projection.fileCount
    ) {
      throw new Error("Trelio не подтвердил перенос encrypted browser projection.");
    }

    process.stdout.write(
      result.migrated
        ? `Файлы папки перенесены: ${result.fileCount}.\n`
        : `Файлы папки уже были перенесены: ${result.fileCount}.\n`,
    );
  });
};

const findRunMetadata = async (startDirectory = process.cwd()) => {
  let current = path.resolve(startDirectory);
  let readOnlyInspectionObserved = false;

  while (true) {
    // Accepted Workspace inspection is intentionally read-only and has no Run
    // metadata. Remember that exact state so a later run-bound command reports
    // the correct recovery instead of misdiagnosing a legacy layout.
    for (const inspectionPath of [
      path.join(current, ".trelio-inspection.json"),
      path.join(current, "..", ".trelio-inspection.json"),
    ]) {
      try {
        const inspection = await fs.stat(inspectionPath);
        if (inspection.isFile()) readOnlyInspectionObserved = true;
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      }
    }
    for (const candidate of [
      path.join(current, ".trelio-run.json"),
      path.join(current, "..", ".trelio-run.json"),
    ]) {
      try {
        const metadata = JSON.parse(await fs.readFile(candidate, "utf8"));
        return { metadata, metadataPath: path.resolve(candidate) };
      } catch (error) {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") continue;
        if (error instanceof SyntaxError) {
          throw new WorkspaceActiveRunRequiredError("RUN_METADATA_INVALID");
        }
        throw error;
      }
    }

    const parent = path.dirname(current);

    if (parent === current) {
      throw new WorkspaceActiveRunRequiredError(
        readOnlyInspectionObserved ? "READ_ONLY_INSPECTION" : "RUN_METADATA_NOT_FOUND",
      );
    }
    current = parent;
  }
};

const withRun = async (handler, { validateMetadata } = {}) => {
  const { metadata, metadataPath } = await findRunMetadata();
  // Native checkpoints pin the caller's lease/head. Validate before token,
  // encryption preparation, local activity writes or draft upload.
  validateMetadata?.(metadata);
  if (!UUID_PATTERN.test(String(metadata?.runId || ""))) {
    throw new WorkspaceActiveRunRequiredError("RUN_ID_MISSING");
  }
  const origin = normalizeOrigin(metadata.origin);
  const token = await requireToken(origin);
  const company = metadata.company;
  let workspaceOrigin = resolveEncryptedDataPlaneOrigin(
    origin,
    metadata.encryption?.enabled ? metadata.encryption.dataPlaneOrigin : null,
  );

  if (metadata.encryption?.enabled && !metadata.encryption.dataPlaneOrigin) {
    await ensureBridgeCompatibility(origin, token);
    const routing = await resolveBridgeDataPlaneRouting({
      origin,
      token,
      workspaceId: metadata.workspaceId,
    });
    if (
      routing.company
      && company?.id
      && (
        routing.company.id !== company.id
        || routing.company.slug !== company.slug
        || routing.encryptionState !== "encrypted"
      )
    ) {
      throw new Error("Trelio вернул другой company route для текущего Agent Run.");
    }
    workspaceOrigin = routing.requestOrigin;
  }
  const companyEncryption = company?.slug
    ? await ensureCompanyEncryptionContext({
        origin,
        requestOrigin: workspaceOrigin,
        token,
        company,
      })
    : null;
  const activeMetadata = {
    ...metadata,
    encryption: companyEncryption?.metadata ?? metadata.encryption,
    lastUsedAt: new Date().toISOString(),
  };
  // Любая явная команда внутри папки считается локальной активностью. Это
  // отделяет 30-дневный retention Workspace от давности terminal status Run.
  await writeRunMetadata(metadataPath, activeMetadata);
  return handler({
    metadata: activeMetadata,
    metadataPath,
    origin,
    workspaceOrigin,
    token,
    companyEncryption,
  });
};

export const synchronizeRunCodexTitle = async ({ metadata, workspaceOrigin, token, companyEncryption, readTitle }) => {
  // The private Run endpoint owns eligibility for every Workspace scope,
  // including project/company and unfiled Workspaces. A task-only local guard
  // would silently skip their already verified personal conversation links.
  // No locator is inferred here: absent/denied server metadata still stops
  // discovery before App Server access, encryption or a title mutation.
  const endpoint = `/api/agent-workspaces/runs/${metadata.runId}/codex-conversation`;
  await syncRunCodexConversationTitle({
    readTitle,
    readConversation: async (signal) => {
      let snapshot;
      for (const delayMs of [0, 100, 200, 400]) {
        if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
        if (signal.aborted) return null;
        try {
          snapshot = await readJsonResponse(await request(workspaceOrigin, token, endpoint, { signal }));
          break;
        } catch (error) {
          // Retry only the read on transport/5xx. A denied scope, old route,
          // malformed response or a failed title mutation never triggers login
          // recovery, another data plane, or an automatic mutation replay.
          if (signal.aborted || !(error instanceof BridgeTransportError
            || error instanceof TrelioApiError && error.statusCode >= 500)) throw error;
        }
      }
      if (!snapshot?.conversation) return null;
      return (await hydrateAgentCompanyEncryptedJson({
        value: snapshot, origin: workspaceOrigin, token, companyEncryption, signal,
      })).conversation;
    },
    protectTitle: async (title, signal) => {
      if (!companyEncryption) return title;
      // Reuse the existing field-bound api.browser_mutation title payload.
      // Neither a title nor its plaintext hash is written to Run files/logs.
      const { protectLocalActionArguments, uploadLocalActionPayloads } = await import("./trelio-local-context.mjs");
      const protectedValues = await protectLocalActionArguments({
        nativeTool: "sync_codex_conversation_titles", arguments: { title }, companyEncryption,
      });
      await uploadLocalActionPayloads({ origin: workspaceOrigin, token, companyEncryption,
        payloads: protectedValues.payloads, expectedPayloadValues: protectedValues.expectedPayloadValues, signal });
      return protectedValues.value.title;
    },
    writeTitle: async (body, signal) => readJsonResponse(await request(workspaceOrigin, token, endpoint, {
      method: "PUT", headers: { "content-type": "application/json" }, signal,
      body: JSON.stringify({ ...body, leaseId: metadata.leaseId, fencingToken: metadata.fencingToken }),
    })),
  });
};

const heartbeat = async () => withRun(async ({ metadata, workspaceOrigin, token, companyEncryption }) => {
  const response = await requestWithRateLimitRetry({ origin: workspaceOrigin, token,
    pathname: `/api/agent-workspaces/runs/${metadata.runId}/heartbeat`, rejectedBeforeExecutionOnly: true,
    createOptions: () => ({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ leaseId: metadata.leaseId, fencingToken: metadata.fencingToken }),
    }),
  });
  const runPayload = await response.json();
  await synchronizeRunCodexTitle({ metadata, workspaceOrigin, token, companyEncryption });
  process.stdout.write(`Lease продлён до ${runPayload.leaseExpiresAt}.\n`);
});

const synchronizeRunContext = async ({
  metadata,
  metadataPath,
  workspaceOrigin,
  token,
  companyEncryption,
}) => {
  // Context refresh needs the exact pinned Run and its latest checkpoint.
  // Neither is guaranteed to remain in the bounded Workspace overview.
  const snapshot = await loadExactWorkspaceRun({
    origin: workspaceOrigin,
    token,
    workspaceId: requireUuid(metadata.workspaceId, "workspace"),
    runId: requireUuid(metadata.runId, "run"),
    companyEncryption,
  });
  const agentRun = snapshot.run;

  const rootDirectory = path.dirname(metadataPath);
  const contextHeads = agentRun.contextHeadsJson || {};
  const contexts = await materializeRunContexts({
    origin: workspaceOrigin,
    token,
    rootDirectory,
    runId: metadata.runId,
    contextHeads,
    companyEncryption,
  });
  await writeContextIndex(
    rootDirectory,
    contexts,
    agentRun.agentInstructionsSnapshotJson,
    agentRun.userProfileSnapshotJson,
    snapshot.latestCheckpoint,
    metadata.runId,
  );
  await writeRunMetadata(metadataPath, {
    ...metadata,
    schemaVersion: 3,
    contextHeads,
    agentInstructionsSnapshot: agentRun.agentInstructionsSnapshotJson,
    userProfileSnapshot: agentRun.userProfileSnapshotJson,
    draftHead: agentRun.draftHead || null,
    contexts: serializeMaterializedContexts(contexts),
    contextObjects: retainCurrentContextObjects(metadata.contextObjects, contexts),
    contextSyncedAt: new Date().toISOString(),
  });
  const changedCount = contexts.filter((context) => context.changed).length;
  process.stdout.write(`Контекст синхронизирован: ${contexts.length}, обновлено: ${changedCount}.\n`);
  process.stdout.write(`${path.join(rootDirectory, "context", "index.json")}\n`);
};

const fetchRunContextObject = async (
  { metadata, metadataPath, workspaceOrigin, token },
  rawPath,
) => {
  const requestedPath = String(rawPath || "").trim();

  if (!requestedPath) {
    throw new Error("Для `context fetch` укажите --path.");
  }

  const rootDirectory = path.dirname(metadataPath);
  const absolutePath = path.isAbsolute(requestedPath)
    ? path.resolve(requestedPath)
    : requestedPath === "context" || requestedPath.startsWith(`context${path.sep}`)
      ? path.resolve(rootDirectory, requestedPath)
      : path.resolve(process.cwd(), requestedPath);
  const contexts = Array.isArray(metadata.contexts) ? metadata.contexts : [];
  const context = contexts.find((candidate) => {
    const directory = path.resolve(String(candidate?.directory || ""));
    return isLocalPathInside(directory, absolutePath);
  });

  if (!context) {
    throw new Error("Путь не принадлежит pinned read-only context текущего Agent Run.");
  }

  const contextDirectory = path.resolve(context.directory);
  const relativePath = path.relative(contextDirectory, absolutePath).split(path.sep).join("/");

  if (
    !relativePath
    || relativePath.startsWith("../")
    || relativePath.includes("/../")
    || relativePath.includes("\\")
  ) {
    throw new Error("Некорректный путь файла read-only context.");
  }

  const fileStat = await fs.lstat(absolutePath);

  if (!fileStat.isFile() || fileStat.isSymbolicLink() || fileStat.size > POINTER_MAX_BYTES) {
    throw new Error("Выбранный файл не является workspace-object pointer.");
  }

  const pointerBytes = await fs.readFile(absolutePath);
  const pointer = parseWorkspaceObjectPointer(pointerBytes);

  if (!pointer) {
    // Повторный fetch уже материализованного файла не должен заменять его
    // неожиданно: агент получает явный и понятный результат.
    throw new Error("Выбранный файл уже материализован или не содержит корректный workspace-object pointer.");
  }

  const query = new URLSearchParams({
    head: String(context.head || ""),
    path: relativePath,
    sha256: pointer.sha256,
    sizeBytes: String(pointer.sizeBytes),
  });
  const authorization = await readJsonResponse(await request(
    workspaceOrigin,
    token,
    `/api/agent-workspaces/runs/${requireUuid(metadata.runId, "run")}/context-objects/${requireUuid(context.workspaceId, "workspace")}?${query.toString()}`,
  ));

  if (
    authorization.workspaceId !== context.workspaceId
    || authorization.workspaceHead !== context.head
    || authorization.filePath !== relativePath
    || authorization.sha256 !== pointer.sha256
    || authorization.sizeBytes !== pointer.sizeBytes
  ) {
    throw new Error("Trelio вернул несовпадающее разрешение на context object.");
  }

  const cached = await ensureCachedWorkspaceObject({
    pointer,
    fetchResponse: async () => {
      const response = await fetch(new URL(authorization.url, `${workspaceOrigin}/`));

      if (!response.ok) {
        throw new TrelioApiError(response.status, await response.text());
      }

      return response;
    },
  });
  const parentDirectory = path.dirname(absolutePath);

  if (process.platform !== "win32") {
    await fs.chmod(parentDirectory, 0o755);
    await fs.chmod(absolutePath, 0o644);
  }

  try {
    // Защищаемся от локальной подмены между authorization и публикацией bytes.
    const currentPointer = parseWorkspaceObjectPointer(await fs.readFile(absolutePath));

    if (
      !currentPointer
      || currentPointer.sha256 !== pointer.sha256
      || currentPointer.sizeBytes !== pointer.sizeBytes
      || currentPointer.contentType !== pointer.contentType
    ) {
      throw new Error("Workspace-object pointer изменился во время materialization.");
    }

    await copyCachedObjectToDestination(cached.cachePath, absolutePath, pointer);
  } finally {
    if (process.platform !== "win32") {
      await fs.chmod(absolutePath, 0o444).catch(() => undefined);
      await fs.chmod(parentDirectory, 0o555).catch(() => undefined);
    }
  }

  const contextObjects = [
    ...(Array.isArray(metadata.contextObjects) ? metadata.contextObjects : [])
      .filter((item) => !(
        item.workspaceId === context.workspaceId
        && item.workspaceHead === context.head
        && item.filePath === relativePath
      )),
    {
      workspaceId: context.workspaceId,
      workspaceHead: context.head,
      filePath: relativePath,
      sha256: pointer.sha256,
      sizeBytes: pointer.sizeBytes,
      materializedAt: new Date().toISOString(),
    },
  ];
  await writeRunMetadata(metadataPath, {
    ...metadata,
    schemaVersion: 3,
    contextObjects,
  });
  process.stdout.write(`${absolutePath}\n`);
  process.stdout.write(cached.cacheHit ? "Источник: локальный cache.\n" : "Источник: Trelio object storage.\n");
};

const contextCommand = async (options, positional) => withRun(async (runContext) => {
  if (positional[0] === "sync") {
    await synchronizeRunContext(runContext);
    return;
  }

  if (positional[0] === "fetch") {
    await fetchRunContextObject(runContext, options.path);
    return;
  }

  if (positional[0] === "attach") {
    const relatedWorkspaceId = requireUuid(options.workspace, "workspace");
    await readJsonResponse(await request(
      runContext.workspaceOrigin,
      runContext.token,
      `/api/agent-workspaces/runs/${runContext.metadata.runId}/context/related`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          relatedWorkspaceId,
          leaseId: runContext.metadata.leaseId,
          fencingToken: runContext.metadata.fencingToken,
        }),
      },
    ));
    await synchronizeRunContext(runContext);
    return;
  }

  throw new Error("Поддерживаются `trelio-workspace context sync` и `trelio-workspace context attach --workspace UUID`.");
});

const getOptionValues = (options, key) => {
  const rawValue = options[key];
  const values = Array.isArray(rawValue) ? rawValue : rawValue === undefined ? [] : [rawValue];
  return values
    .map((value) => String(value).trim())
    .filter(Boolean);
};

const getChangedPaths = async (workspaceDirectory, knownObjects = []) => (
  (await getGitStatusEntries(workspaceDirectory, knownObjects))
    .map(({ filePath }) => filePath)
    .filter(Boolean)
);

const getCandidateChangedPaths = async (metadata) => {
  const [committedResult, localPaths] = await Promise.all([
    runGit(
      ["diff", "--name-only", "-z", metadata.baseHead, "HEAD", "--"],
      { cwd: metadata.workspaceDirectory },
    ),
    getChangedPaths(metadata.workspaceDirectory, metadata.objects || []),
  ]);
  const committedPaths = committedResult.stdout
    .split("\0")
    .filter((filePath) => filePath.length > 0);

  // Draft checkpoint коммитит и загружает завершённую дельту, поэтому чистый
  // git status после checkpoint не означает пустой Run. Для handoff/finish
  // объединяем net-diff уже сохранённого candidate относительно pinned base с
  // новыми локальными правками. Set сохраняет порядок и не дублирует путь,
  // который менялся и до, и после последнего checkpoint.
  return [...new Set([...committedPaths, ...localPaths])];
};

const isWorklogEntryPath = (filePath) => (
  typeof filePath === "string"
  && filePath.startsWith("worklog/")
  && filePath.length > "worklog/".length
);

const isGeneratedWorkspaceContractPath = (filePath, automaticWorklogPath = null) => (
  LEGACY_INITIAL_SCAFFOLD_PATHS.includes(filePath)
  || filePath === LEGACY_WORKLOG_FILE_NAME
  || filePath === automaticWorklogPath
);

const renderWorklogList = (items) => (
  items.length > 0
    ? items.map((item) => `- ${String(item).replace(/[\r\n]+/gu, " ").trim()}`).join("\n")
    : "Нет"
);

const normalizeAgentWorkspaceRunAuthor = (value) => {
  const memberId = String(value?.memberId || value?.initiatedByMemberId || "").trim();

  if (!UUID_PATTERN.test(memberId)) {
    return null;
  }

  const normalizeIdentityText = (candidate, maxLength) => {
    if (typeof candidate !== "string") return null;
    const normalized = candidate.replace(/[\r\n]+/gu, " ").trim();
    return normalized && normalized.length <= maxLength ? normalized : null;
  };
  const displayName = normalizeIdentityText(
    value?.displayName ?? value?.initiatedByDisplayName,
    255,
  );
  const username = normalizeIdentityText(
    value?.username ?? value?.initiatedByUsername,
    64,
  );

  return {
    memberId,
    ...(displayName ? { displayName } : {}),
    ...(username && !/[\s@]/u.test(username) ? { username } : {}),
  };
};

const selectAgentWorkspaceRunAuthor = (...candidates) => {
  const authors = candidates
    .map(normalizeAgentWorkspaceRunAuthor)
    .filter(Boolean);

  if (authors.length === 0) return null;

  const memberId = authors[0].memberId;

  // Metadata is presentation-only, but a mismatched member would attribute an
  // accepted durable record to the wrong person. Stop instead of merging two
  // independently returned identities under one friendly label.
  if (authors.some((author) => author.memberId !== memberId)) {
    throw new Error("Trelio вернул несовпадающее авторство текущего Agent Run.");
  }

  const displayName = authors.find((author) => author.displayName)?.displayName;
  const username = authors.find((author) => author.username)?.username;

  return {
    memberId,
    ...(displayName ? { displayName } : {}),
    ...(username ? { username } : {}),
  };
};

const renderAgentWorkspaceRunAuthor = (value) => {
  const author = normalizeAgentWorkspaceRunAuthor(value);

  if (!author) return "Неизвестен";
  if (author.displayName && author.username) {
    return `${author.displayName} (@${author.username})`;
  }
  if (author.displayName) return author.displayName;
  if (author.username) return `@${author.username}`;
  return "Неизвестен";
};

const resolveAgentWorkspaceRunAuthor = async ({
  metadata,
  workspaceOrigin,
  token,
}) => {
  const storedAuthor = normalizeAgentWorkspaceRunAuthor(metadata.runAuthor);

  if (storedAuthor?.displayName || storedAuthor?.username) {
    return storedAuthor;
  }

  let overview;

  try {
    overview = await readJsonResponse(await request(
      workspaceOrigin,
      token,
      `/api/agent-workspaces/workspaces/${metadata.workspaceId}`,
    ));
  } catch {
    // Author enrichment must not make an otherwise valid handoff unavailable
    // during a transient overview failure. The stable member id stored at open
    // still distinguishes people; an old metadata file falls back to the
    // explicit "Неизвестен" label while the server audit remains canonical.
    return storedAuthor;
  }

  const currentRun = Array.isArray(overview?.runs)
    ? overview.runs.find((run) => run?.id === metadata.runId)
    : null;
  return selectAgentWorkspaceRunAuthor(currentRun, storedAuthor);
};

const renderAutomaticRunWorklog = ({
  metadata,
  summary,
  evidence,
  candidatePaths,
  openQuestions,
  nextActionInstruction,
  automaticWorklogPath,
}) => {
  const durableMaterials = candidatePaths.filter(
    (filePath) => (
      !isWorklogEntryPath(filePath)
      && !isGeneratedWorkspaceContractPath(filePath, automaticWorklogPath)
      && !isProtectedWorkspaceControlPath(filePath)
    ),
  );
  return [
    "# Результат Run",
    "",
    `Автор: ${renderAgentWorkspaceRunAuthor(metadata.runAuthor)}`,
    "",
    "## Итог",
    "",
    summary,
    "",
    "## Подтверждения",
    "",
    renderWorklogList(evidence),
    "",
    "## Материалы",
    "",
    renderWorklogList(durableMaterials),
    "",
    "## Открытые вопросы",
    "",
    renderWorklogList(openQuestions),
    "",
    "## Следующий шаг",
    "",
    nextActionInstruction,
    "",
  ].join("\n");
};

const assistantRecoveryDigest = value => crypto.createHash("sha256").update(value).digest("hex");
const refuseAssistantRecovery = stage => {
  const error = new Error(`The retained task handoff or local files changed (${stage}).`);
  error.code = "ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED";
  throw error;
};

const readAssistantRecoveryChanges = async (metadata, anchorHead, signal) => {
  const directory = metadata.workspaceDirectory;
  const gitOptions = { cwd: directory, signal, env: { GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1",
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false" } };
  const [head, index] = await Promise.all([
    runGit(["rev-parse", "--verify", "HEAD"], gitOptions),
    runGit(["ls-files", "-v", "-z"], gitOptions),
  ]);
  if (head.stdout.trim() !== anchorHead) refuseAssistantRecovery("head");
  await runGit(["diff", "--cached", "--quiet", "--no-ext-diff", anchorHead, "--"], gitOptions);
  // Only hydrated objects may be skip-worktree. They are compared through
  // the common Git status reader and are never replaced by this recovery.
  const hydrated = new Set((metadata.objects ?? []).map(object => object.filePath));
  if (index.stdout.split("\0").filter(Boolean).some(entry => !entry.startsWith("H ")
    && !(entry.startsWith("S ") && hydrated.has(entry.slice(2))))) refuseAssistantRecovery("index");
  return { hydrated, changes: await getGitStatusEntries(directory, metadata.objects ?? [], gitOptions) };
};

/** Read-only guide recovery may reopen the current native Run only if it has
 * no local changes to reconcile. Older metadata can still name an inherited
 * checkpoint, but only a current draft or candidate can materialize it.
 * Reuse the full index/status checks, including hydrated object verification,
 * and refuse any extra ignored material besides generated client controls. */
export const verifyAssistantReadOnlyPrelude = async ({ metadata, witness, signal }) => {
  if (metadata.scopeType !== "task" || metadata.runId !== witness.runId || metadata.workspaceId !== witness.workspaceId
    || metadata.baseHead !== witness.baseHead || metadata.materializedHead !== witness.baseHead
    || metadata.draftHead != null || metadata.candidateHead != null && metadata.candidateHead !== witness.baseHead
    || metadata.terminalStatus || hasFinishRecoveryMarker(metadata)) refuseAssistantRecovery("identity");

  const directory = metadata.workspaceDirectory;
  // The parent is already a private Run directory. Git creates its own
  // subdirectory mode and a read-only witness must not rewrite Windows ACLs.
  const git = await fs.lstat(path.join(directory, ".git"));
  if (!git.isDirectory() || git.isSymbolicLink()) refuseAssistantRecovery("index");
  const { changes } = await readAssistantRecoveryChanges(metadata, witness.baseHead, signal);
  if (changes.length) refuseAssistantRecovery("changes");
  const ignored = await runGit(["ls-files", "--others", "--ignored", "--exclude-standard", "-z"], {
    cwd: directory, signal, env: { GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1" },
  });
  for (const control of ignored.stdout.split("\0").filter(Boolean)) {
    if (control !== "AGENTS.md" && control !== "CLAUDE.md") refuseAssistantRecovery("ignored");
    const stat = await fs.lstat(path.join(directory, control));
    if (!stat.isFile() || stat.isSymbolicLink()) refuseAssistantRecovery("ignored");
  }
  signal?.throwIfAborted();
};

const verifyAssistantRecoveryFiles = async (directory, changes, hydrated, expectedHash, worklogPath) => {
  const expectedFiles = new Map();
  for (const { status, filePath } of changes) {
    const receipt = expectedHash(filePath);
    const expected = typeof receipt === 'string' ? receipt : receipt?.contentSha256;
    if (!expected || ![" M", "??"].includes(status)
      || filePath !== worklogPath && (isProtectedWorkspaceControlPath(filePath) || hydrated.has(filePath))) {
      refuseAssistantRecovery("file_receipt");
    }
    // Check the exact Git path without following a link or opening an
    // alternate data stream, then read through the verified file handle.
    let fullPath = directory;
    const segments = filePath.split("/");
    if (!segments.every(part => part && part !== "." && part !== ".." && !/[\\:\x00-\x1f]/u.test(part))) {
      refuseAssistantRecovery("file_path");
    }
    for (const segment of segments) {
      fullPath = path.join(fullPath, segment);
      if ((await fs.lstat(fullPath)).isSymbolicLink()) refuseAssistantRecovery("file_link");
    }
    const stat = await fs.lstat(fullPath);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 64 * 1024
      || receipt?.sizeBytes !== undefined && stat.size !== receipt.sizeBytes) refuseAssistantRecovery("file_bytes");
    const handle = await fs.open(fullPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.nlink !== 1
        || opened.size !== stat.size) refuseAssistantRecovery("file_bytes");
      const bytes = Buffer.alloc(stat.size + 1);
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      if (bytesRead !== stat.size || assistantRecoveryDigest(bytes.subarray(0, bytesRead)) !== expected) {
        refuseAssistantRecovery("file_bytes");
      }
    } finally {
      await handle.close();
    }
    expectedFiles.set(filePath, expected);
  }
  return expectedFiles;
};

/** A native export completion can name bytes, but it cannot prove those
 * bytes were committed. Match each bounded receipt against the changed
 * regular files of the independently selected draft, and hash the immutable
 * Git blob. No provider invocation, working tree import or path from
 * provider stdout is used for the verification. */
export const verifyAssistantCheckpointArtifacts = async ({workspaceDirectory,baseHead,draftHead,artifacts,replyHeaderSha256,signal}) => {
  if (replyHeaderSha256 !== undefined && (artifacts.length !== 1 || !/^[a-f0-9]{64}$/u.test(replyHeaderSha256)))
    refuseAssistantRecovery("artifact_reply_binding");
  const options={cwd:workspaceDirectory,signal,timeout:10_000,
    env:{GIT_OPTIONAL_LOCKS:"0",GIT_NO_REPLACE_OBJECTS:"1"}};
  const delta=(await runGit(["diff","--no-ext-diff","--no-renames","--diff-filter=AM","--name-only","-z",baseHead,draftHead,"--"],
    options)).stdout.split("\0").filter(Boolean);
  const files=new Map();
  for(const relative of delta){
    if(["agents.md","claude.md"].includes(relative.toLowerCase())||isForbiddenWorkspaceSecretPath(relative)
      ||!relative.split("/").every(part=>part&&!part.startsWith(".")&&!/[\\:\x00-\x1f]/u.test(part)))continue;
    const key=assistantArtifactPathDigest(path.join(workspaceDirectory,...relative.split("/")));
    if(files.has(key))refuseAssistantRecovery("artifact_path");
    files.set(key,relative);
  }
  for(const artifact of artifacts){
    const relative=files.get(artifact.pathSha256);
    if(!relative)refuseAssistantRecovery("artifact_delta");
    const entry=await readGitTreeEntry(workspaceDirectory,draftHead,relative,options);
    if(entry?.objectType!=="blob"||entry.mode!=="100644")refuseAssistantRecovery("artifact_blob");
    const matches=await readAcceptedWorkspaceBlob({workspaceDirectory,blobId:entry.objectId,signal},async stream=>{
      const hash=crypto.createHash("sha256");
      // Ordinary artifact checks stream only a hash. The closed delivery
      // receipt needs this one bounded immutable blob's original headers.
      const header=replyHeaderSha256===undefined?null:Buffer.alloc(Math.min(16*1024,artifact.sizeBytes));
      let bytes=0;
      for await(const chunk of stream){
        if(header&&bytes<header.length)chunk.copy(header,bytes,0,Math.min(chunk.length,header.length-bytes));
        bytes+=chunk.length;
        if(bytes>artifact.sizeBytes)refuseAssistantRecovery("artifact_size");
        hash.update(chunk);
      }
      return bytes===artifact.sizeBytes&&hash.digest("hex")===artifact.contentSha256
        &&(!header||matchesHistoricalReplyHeaders(header,replyHeaderSha256));
    });
    if(!matches)refuseAssistantRecovery("artifact_bytes");
  }
};

const assertAssistantLocalDraftRun = (metadata, snapshot, basis, status) => {
  const { run, latestCheckpoint } = snapshot ?? {};
  if (run?.id !== basis.runId || run.workspaceId !== basis.workspaceId || run.status !== status
    || run.baseHead !== basis.baseHead || run.candidateHead
    || (run.draftHead ?? null) !== (basis.checkpointId === null ? null : basis.anchorHead)
    || (latestCheckpoint?.id ?? null) !== basis.checkpointId
    || latestCheckpoint && (latestCheckpoint.checkpointType !== "draft" || latestCheckpoint.candidateHead !== basis.anchorHead)
    || status === "running" && (run.leaseId !== metadata.leaseId || run.fencingToken !== metadata.fencingToken)) {
    refuseAssistantRecovery("native_anchor");
  }
};

/** Select the exact still-local delta off the server-certified anchor. A
 * successful old tool call does not cover staged, unrelated or changed files.
 * Paths stay private; reserve the save using just an order-independent hash. */
export const verifyAssistantLocalDraft = async ({ metadata, basis, replacements, retainedArtifacts = [] }) => {
  if (metadata.scopeType !== "task" || metadata.terminalStatus || hasFinishRecoveryMarker(metadata)
    || metadata.workspaceId !== basis.workspaceId || metadata.runId !== basis.runId || metadata.baseHead !== basis.baseHead
    || (metadata.draftHead ?? null) !== (basis.checkpointId === null ? null : basis.anchorHead)
    || metadata.materializedHead !== basis.anchorHead || metadata.candidateHead && metadata.candidateHead !== basis.anchorHead
    || basis.checkpointId !== null && metadata.latestDraftCheckpointId !== basis.checkpointId) refuseAssistantRecovery("identity");
  const receipts = new Map(replacements.map(row => [row.pathSha256, row.contentSha256]));
  const artifacts = new Map(retainedArtifacts.map(row => [row.pathSha256, row]));
  const { hydrated, changes } = await readAssistantRecoveryChanges(metadata, basis.anchorHead);
  if (changes.length < 1 || changes.length > receipts.size + artifacts.size) {
    refuseAssistantRecovery("changes");
  }
  // Look up each actual Git path, never open a destination from stdout.
  // Export receipts use the normalized absolute-path digest already shared
  // with checkpoint verification. The delta below still uses relative paths.
  const expectedFiles = await verifyAssistantRecoveryFiles(metadata.workspaceDirectory, changes, hydrated,
    filePath => receipts.get(assistantRecoveryDigest(filePath)) ?? artifacts.get(assistantArtifactPathDigest(
      path.join(metadata.workspaceDirectory, ...filePath.split('/')))));
  const delta = Array.from(expectedFiles, ([filePath, contentSha256]) => [assistantRecoveryDigest(filePath), contentSha256]).sort();
  // Compare the checked-out witness during discovery, under the native
  // writer and again in the signed opener/finisher using the same rule.
  const deltaSha256 = assistantRecoveryDigest(JSON.stringify(delta));
  if (basis.deltaSha256 !== undefined && basis.deltaSha256 !== deltaSha256) refuseAssistantRecovery("delta");
  return { deltaSha256, expectedFiles };
};

/** The old finish persisted the handoff against the previous draft. Read back
 * the authenticated checkpoint and compare every later local byte with the
 * original native replace receipts or the same deterministic worklog writer.
 * The caller holds the existing finish lock for this check and the save.
 * Nothing here edits, hides or stages a file on a failed observation.
 */
export const verifyRetainedAssistantHandoff = async ({ metadata, checkpoint, proof }) => {
  const refuse = refuseAssistantRecovery;
  if (metadata.scopeType !== "task" || !hasFinishRecoveryMarker(metadata)
    || metadata.terminalStatus || metadata.runId !== checkpoint?.runId
    || metadata.workspaceId !== proof.workspaceId || metadata.runId !== proof.runId
    || checkpoint.id !== proof.checkpointId || checkpoint.checkpointType !== "handoff"
    || checkpoint.candidateHead !== proof.draftHead || metadata.draftHead !== proof.draftHead
    || metadata.candidateHead !== proof.draftHead || metadata.materializedHead !== proof.draftHead
    || metadata.baseHead === proof.draftHead || checkpoint.nextActionJson?.taskOutcome !== "no_status_change"
    || !normalizeAgentWorkspaceRunAuthor(metadata.runAuthor)) refuse("identity");

  const digest = assistantRecoveryDigest;
  const fields = [checkpoint.summary, checkpoint.evidenceJson ?? [], checkpoint.filesChangedJson ?? [],
    checkpoint.openQuestionsJson ?? [], checkpoint.nextActionJson.instruction, "no_status_change"];
  const boundFields = proof.automaticFiles ? [fields[0], fields[1], null, ...fields.slice(3)] : fields;
  if (digest(JSON.stringify(boundFields)) !== proof.handoffSha256
    || typeof fields[0] !== "string" || typeof fields[4] !== "string"
    || !fields.slice(1, 4).every(list => Array.isArray(list) && list.every(item => typeof item === "string"))
    || !Array.isArray(proof.replacements) || !proof.replacements.length || proof.replacements.length > 64
    || !proof.replacements.every(row => /^[a-f0-9]{64}$/u.test(row?.pathSha256 ?? "")
      && /^[a-f0-9]{64}$/u.test(row?.contentSha256 ?? ""))) refuse("handoff");
  const replacements = new Map(proof.replacements.map(row => [row.pathSha256, row.contentSha256]));
  if (replacements.size !== proof.replacements.length) refuse("receipts");

  const directory = metadata.workspaceDirectory;
  const worklogPath = metadata.automaticWorklogPath;
  if (!/^worklog\/\d{4}-\d{2}-\d{2}-run-[0-9a-f-]{36}\.md$/u.test(worklogPath ?? "")
    || !worklogPath.endsWith(`-run-${metadata.runId}.md`)) refuse("worklog_path");
  const { hydrated, changes } = await readAssistantRecoveryChanges(metadata, proof.draftHead);
  if (!changes.some(entry => entry.filePath === worklogPath) || changes.length < 2 || changes.length > 65) refuse("changes");
  const candidatePaths = await getCandidateChangedPaths(metadata);
  if (proof.automaticFiles) {
    // When the original finish omitted an explicit file list, the ordinary
    // checkpoint derives it from these same candidate paths. A native record
    // with a different list cannot inherit that original finish.
    const materialPaths = candidatePaths.filter(filePath => !isWorklogEntryPath(filePath)
      && !isGeneratedWorkspaceContractPath(filePath, worklogPath));
    if (JSON.stringify(materialPaths) !== JSON.stringify(fields[2])) refuse("materials");
  }
  const expectedWorklog = renderAutomaticRunWorklog({ metadata, summary: fields[0], evidence: fields[1],
    candidatePaths, openQuestions: fields[3],
    nextActionInstruction: fields[4], automaticWorklogPath: worklogPath });
  const expectedFiles = await verifyAssistantRecoveryFiles(directory, changes, hydrated,
    filePath => filePath === worklogPath ? digest(expectedWorklog) : replacements.get(digest(filePath)), worklogPath);
  // Keep the original payload in the private caller. The finish adapter can
  // reuse these parameters from the server without trusting model prose.
  return { options: { summary: fields[0], evidence: fields[1], file: fields[2], question: fields[3],
    "next-action": fields[4], "task-outcome": fields[5] }, expectedFiles };
};

export const ensureAutomaticRunWorklog = async ({
  metadata,
  metadataPath,
  summary,
  evidence,
  candidatePaths,
  openQuestions,
  nextActionInstruction,
  now = new Date(),
}) => {
  if (metadata.clientKind === "workspace_restore") {
    return null;
  }

  let existingAutomaticPath = typeof metadata.automaticWorklogPath === "string"
    ? metadata.automaticWorklogPath
    : null;
  const expectedSuffix = `-run-${metadata.runId}.md`;

  if (
    existingAutomaticPath
    && (
      !isWorklogEntryPath(existingAutomaticPath)
      || !existingAutomaticPath.endsWith(expectedSuffix)
    )
  ) {
    const legacyAutomaticPathMatch = existingAutomaticPath.match(
      /^worklog\/(?:\d{4}-\d{2}-\d{2})-run-([0-9a-f-]+)\.md$/iu,
    );
    const legacyRunId = legacyAutomaticPathMatch?.[1] || "";
    const legacyBaseEntry = UUID_PATTERN.test(legacyRunId)
      && legacyRunId !== metadata.runId
      ? await readGitTreeEntry(
        metadata.workspaceDirectory,
        metadata.baseHead,
        existingAutomaticPath,
      )
      : null;

    if (
      !legacyBaseEntry
      || legacyBaseEntry.objectType !== "blob"
      || legacyBaseEntry.mode !== "100644"
    ) {
      throw new Error("Локальная metadata содержит некорректный путь автоматического worklog.");
    }

    // The first persistent-root implementation could copy the previous Run's
    // automatic pointer into a newly opened Run. Repair only that provable
    // shape: an exact bridge-generated path for another UUID that is already a
    // regular file in the pinned base. The accepted journal remains untouched;
    // arbitrary or missing paths still fail closed instead of being overwritten.
    const { automaticWorklogPath: _staleAutomaticWorklogPath, ...repairedMetadata } = metadata;
    await writeRunMetadata(metadataPath, repairedMetadata);
    metadata = repairedMetadata;
    existingAutomaticPath = null;
  }

  // A manually prepared journal entry remains valid for older clients and
  // company-specific formats. The bridge adds no second record for that Run.
  if (!existingAutomaticPath && candidatePaths.some(isWorklogEntryPath)) {
    return null;
  }

  const date = Number.isFinite(now.getTime())
    ? now.toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const worklogPath = existingAutomaticPath
    || `worklog/${date}${expectedSuffix}`;
  const baseEntry = await readGitTreeEntry(
    metadata.workspaceDirectory,
    metadata.baseHead,
    worklogPath,
  );

  if (baseEntry) {
    throw new Error("Автоматический путь worklog уже занят в базовой revision.");
  }

  const worklogDirectory = path.join(metadata.workspaceDirectory, "worklog");

  try {
    const directoryMetadata = await fs.lstat(worklogDirectory);

    if (!directoryMetadata.isDirectory() || directoryMetadata.isSymbolicLink()) {
      throw new Error("Путь worklog имеет неподдерживаемый тип.");
    }
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
    await fs.mkdir(worklogDirectory, { mode: 0o755 });
  }

  const destination = path.join(metadata.workspaceDirectory, worklogPath);

  try {
    const destinationMetadata = await fs.lstat(destination);

    if (
      !existingAutomaticPath
      || !destinationMetadata.isFile()
      || destinationMetadata.isSymbolicLink()
    ) {
      throw new Error("Автоматический путь worklog уже занят пользовательским материалом.");
    }
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }

  const content = renderAutomaticRunWorklog({
    metadata, summary, evidence, candidatePaths, openQuestions, nextActionInstruction,
    automaticWorklogPath: existingAutomaticPath,
  });

  // Persist the deterministic path before publishing bytes. A process crash
  // can then retry the same path instead of creating a second journal entry.
  if (!existingAutomaticPath) {
    await writeRunMetadata(metadataPath, {
      ...metadata,
      automaticWorklogPath: worklogPath,
    });
  }

  const temporaryPath = path.join(
    worklogDirectory,
    `.run-${metadata.runId}-${crypto.randomUUID()}.tmp`,
  );

  try {
    await fs.writeFile(temporaryPath, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await fs.rm(destination, { force: true });
    await fs.rename(temporaryPath, destination);
  } finally {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
  }

  return worklogPath;
};

const TASK_OUTCOMES = new Set([
  "work_completed",
  "review_passed",
  "direct_completion",
  "no_status_change",
]);

export const validateHandoffTaskOutcome = ({
  scopeType,
  checkpointType,
  taskOutcome,
  openQuestions,
}) => {
  if (checkpointType !== "handoff") {
    if (taskOutcome) {
      throw new Error("--task-outcome допустим только для checkpoint типа handoff.");
    }
    return;
  }

  if (scopeType === "task" && !taskOutcome) {
    throw new Error(
      "Для handoff задачи обязательно укажите --task-outcome: "
      + "work_completed, review_passed, direct_completion или no_status_change.",
    );
  }

  if (taskOutcome && !TASK_OUTCOMES.has(taskOutcome)) {
    throw new Error("Неизвестный --task-outcome.");
  }

  // Открытый вопрос означает, что результат ещё требует решения. Такой
  // checkpoint можно надёжно сохранить и принять, но нельзя одновременно
  // объявлять выполнением работы или успешной проверкой.
  if (taskOutcome && taskOutcome !== "no_status_change" && openQuestions.length > 0) {
    throw new Error(
      "Handoff с незакрытыми вопросами не может завершать работу или проверку задачи; "
      + "используйте --task-outcome no_status_change.",
    );
  }
};

export const canOmitAgentWorkspaceHandoffFiles = ({
  checkpointType,
  clientKind,
  clientMetadataSource,
}) => (
  checkpointType === "handoff"
  && clientKind === "workspace_restore"
  && clientMetadataSource === "local_encrypted_restore"
);

export const buildAgentEncryptedPayloadSignatureRecord = (payload) => ({
  suite: payload.suite,
  scopeId: payload.scopeId,
  scopeEpoch: payload.scopeEpoch,
  entityType: payload.entityType,
  entityId: payload.entityId,
  entityRevision: payload.entityRevision,
  schemaVersion: payload.schemaVersion,
  nonce: payload.nonce,
  ciphertext: payload.ciphertext,
  wrappedDataKey: payload.wrappedDataKey,
  aad: payload.aad,
  ciphertextSha256: payload.ciphertextSha256,
  writerDeviceId: payload.writerDeviceId,
});

export const protectAgentWorkspaceCheckpoint = async ({
  metadata,
  origin,
  token,
  companyEncryption,
  summary,
  evidence,
  filesChanged,
  openQuestions,
  nextActionInstruction,
  taskOutcome,
  nextActionTaskOutcome = taskOutcome,
  nextActionProvided = false,
  nextActionInstructionProvided = false,
}) => {
  const entityId = crypto.randomUUID();
  const values = {
    summary,
    evidence_json: evidence,
    files_changed_json: filesChanged,
    open_questions_json: openQuestions,
    next_action_instruction: nextActionInstruction,
  };
  const encrypted = await encryptCompanyPayload({
    payload: {
      suite: COMPANY_ENCRYPTION_SUITE,
      version: 1,
      source: { kind: "agent_workspace_checkpoint", runId: metadata.runId },
      values,
    },
    scopePublicEncryptionJwk: companyEncryption.runtime.scope.publicEncryptionJwk,
    aad: {
      companyId: companyEncryption.runtime.company.id,
      scopeId: companyEncryption.runtime.scope.id,
      scopeEpoch: companyEncryption.runtime.scope.epoch,
      entityType: "agent_workspace.checkpoint",
      entityId,
      entityRevision: 1,
      purpose: "content",
    },
  });
  const payload = {
    ...encrypted,
    scopeId: companyEncryption.runtime.scope.id,
    scopeEpoch: companyEncryption.runtime.scope.epoch,
    entityType: "agent_workspace.checkpoint",
    entityId,
    entityRevision: 1,
    writerDeviceId: companyEncryption.runtime.device.id,
  };
  payload.signature = await signCompanyEncryptionRecord(
    companyEncryption.device.privateKeys.signingPrivateKey,
    buildAgentEncryptedPayloadSignatureRecord(payload),
  );
  await readJsonResponse(await request(
    origin,
    token,
    "/api/agent-workspaces/encryption/payloads",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companySlug: companyEncryption.runtime.company.slug,
        writerDeviceId: companyEncryption.runtime.device.id,
        runId: metadata.runId,
        payloads: [payload],
      }),
    },
  ));

  return {
    summary: buildCompanyEncryptedTextMarker(entityId, "summary"),
    ...(evidence.length > 0
      ? { evidence: buildCompanyEncryptedJsonMarker(entityId, "evidence_json", "array") }
      : {}),
    ...(filesChanged.length > 0
      ? { filesChanged: buildCompanyEncryptedJsonMarker(entityId, "files_changed_json", "array") }
      : {}),
    ...(openQuestions.length > 0
      ? { openQuestions: buildCompanyEncryptedJsonMarker(entityId, "open_questions_json", "array") }
      : {}),
    ...(nextActionProvided || nextActionInstruction || nextActionTaskOutcome
      ? {
          nextAction: {
            ...(nextActionInstructionProvided || nextActionInstruction
              ? {
                  instruction: buildCompanyEncryptedTextMarker(
                    entityId,
                    "next_action_instruction",
                  ),
                }
              : {}),
            ...(nextActionTaskOutcome ? { taskOutcome: nextActionTaskOutcome } : {}),
          },
        }
      : {}),
  };
};

const checkpoint = async (options, nativeInput = null, {
  finishSnapshot = null, finishing = false, mustReuseHandoff = false, localDraftRecovery,
} = {}) => withRun(async ({
  metadata,
  metadataPath,
  origin,
  workspaceOrigin,
  token,
  companyEncryption,
}) => {
  const checkpointType = nativeInput?.checkpointType ?? String(options.type || "draft");
  const summary = (nativeInput?.summary ?? String(options.summary || "")).trim();

  if (!summary) {
    throw new Error("Для checkpoint требуется --summary.");
  }

  const allowedTypes = new Set(["research", "analysis", "draft", "decision", "artifact", "blocker", "handoff"]);

  if (!allowedTypes.has(checkpointType)) {
    throw new Error("Неизвестный --type checkpoint.");
  }

  const evidence = nativeInput ? nativeInput.evidence ?? [] : getOptionValues(options, "evidence");
  const explicitlyNamedFiles = nativeInput ? nativeInput.filesChanged ?? [] : getOptionValues(options, "file");
  const candidatePaths = checkpointType === "handoff"
    ? await getCandidateChangedPaths(metadata)
    : [];
  const candidateMaterialPaths = candidatePaths.filter(
    (filePath) => (
      !isWorklogEntryPath(filePath)
      && !isGeneratedWorkspaceContractPath(filePath, metadata.automaticWorklogPath)
    ),
  );
  const filesChanged = nativeInput?.filesChanged !== undefined ? nativeInput.filesChanged : explicitlyNamedFiles.length > 0
    ? explicitlyNamedFiles
    : checkpointType === "handoff"
      ? candidateMaterialPaths
      : checkpointType === "blocker" || checkpointType === "draft"
        ? await getChangedPaths(metadata.workspaceDirectory, metadata.objects || [])
        : [];
  const openQuestions = nativeInput ? nativeInput.openQuestions ?? [] : getOptionValues(options, "question");
  const nextActionInstruction = nativeInput ? nativeInput.nextAction?.instruction ?? "" : getOptionValues(options, "next-action")[0] || "";
  const taskOutcome = nativeInput?.taskOutcome ?? String(options["task-outcome"] || "").trim();

  if (checkpointType === "handoff") {
    if (summary.length < 20) {
      throw new Error("Для handoff опишите итог для человека минимум в 20 символах через --summary.");
    }

    if (evidence.length === 0) {
      throw new Error("Для handoff добавьте хотя бы один результат или проверку через --evidence.");
    }

    if (
      filesChanged.length === 0
      && !canOmitAgentWorkspaceHandoffFiles({
        checkpointType,
        clientKind: metadata.clientKind,
        clientMetadataSource: metadata.clientMetadataSource,
      })
    ) {
      throw new Error("Для handoff укажите материал через --file или оставьте изменения в папке.");
    }

    if (!nextActionInstruction.trim()) {
      throw new Error("Для handoff явно укажите действие оператора через --next-action.");
    }

  }

  validateHandoffTaskOutcome({
    scopeType: metadata.scopeType,
    checkpointType,
    taskOutcome,
    openQuestions,
  });

  if (finishing && checkpointType === "handoff") {
    const requested = {
      summary, evidence, filesChanged, openQuestions,
      nextAction: nativeInput?.nextAction || nextActionInstruction || taskOutcome
        ? { ...(nativeInput ? nativeInput.nextAction ?? {} : nextActionInstruction ? { instruction: nextActionInstruction } : {}),
          ...(taskOutcome ? { taskOutcome } : {}) }
        : null,
    };
    const retained = reusableFinishHandoff({ metadata, snapshot: finishSnapshot, requested });
    if (retained) {
      // The fresh exact read proved this immutable record already exists.
      // Do not encrypt/upload a second payload or append another handoff;
      // submission below still performs its normal validation and head CAS.
      process.stdout.write(`Handoff уже сохранён: ${retained.id}.\n`);
      // Legacy handoffs may predate the final draft snapshot. Keep recovery
      // compatible, but use the exact head for a clean, complete assistant
      // draft even when the first checkpoint response was lost.
      if (currentWorkspaceExecutionProfile()?.kind === "digital_assistant"
        && retained.candidateHead && metadata.candidateHead === retained.candidateHead
        && metadata.materializedHead === retained.candidateHead
        && !await getGitStatus(metadata.workspaceDirectory, metadata.objects || [])) {
        return retained.candidateHead;
      }
      return undefined;
    }
    if (mustReuseHandoff) throw new Error("The original task handoff could not be reused.");
  }

  if (checkpointType === "handoff") {
    const runAuthor = await resolveAgentWorkspaceRunAuthor({
      metadata,
      workspaceOrigin,
      token,
    });
    const worklogMetadata = runAuthor
      ? { ...metadata, runAuthor }
      : metadata;

    const worklogInput = {
      metadata: worklogMetadata,
      metadataPath,
      summary,
      evidence: nativeInput ? evidence.map(item => typeof item === "string" ? item : canonicalJson(item)) : evidence,
      candidatePaths,
      openQuestions,
      nextActionInstruction,
    };
    // The ordinary handoff writer can add only its deterministic journal
    // to the verified delta. If a receipt already covers that path, preserve
    // its bytes exactly and leave the previous user/model journal intact.
    const existingWorklog = worklogMetadata.automaticWorklogPath;
    if (!localDraftRecovery?.expectedFiles.has(existingWorklog)) {
      const worklogPath = await ensureAutomaticRunWorklog(worklogInput);
      if (localDraftRecovery && worklogPath) {
        const worklog = renderAutomaticRunWorklog({ ...worklogInput, automaticWorklogPath: existingWorklog });
        localDraftRecovery.expectedFiles.set(worklogPath, assistantRecoveryDigest(worklog));
      }
    }
  }

  if (checkpointType === "blocker") {
    if (openQuestions.length === 0) {
      throw new Error("Для blocker укажите конкретный вопрос человеку через --question.");
    }

    if (!nextActionInstruction.trim()) {
      throw new Error("Для blocker явно укажите действие человека через --next-action.");
    }
  }

  // An ordinary draft checkpoint is the continuity boundary between agents,
  // not metadata beside a private local tree. Upload the same validated delta
  // as blocker pause, but keep the Run running and omit a fabricated question.
  const draftSnapshot = checkpointType === "blocker" || checkpointType === "draft"
    ? await saveRunDraftSnapshot({
        metadata,
        metadataPath,
        origin: workspaceOrigin,
        token,
        companyEncryption,
        requireChangedHead: checkpointType === "draft",
        message: String(options.message || (
          checkpointType === "blocker"
            ? "Сохранить draft перед ожиданием решения"
            : "Сохранить переносимый draft Agent Run"
        )),
      })
    : null;
  let finalAssistantDraftHead;
  if (finishing && checkpointType === "handoff") {
    // Worklog preparation may have updated metadata. Merge into that exact
    // file rather than restoring the stale pre-worklog automatic path.
    let current = await readOptionalRunMetadata(path.dirname(metadataPath));
    if (!current || current.runId !== metadata.runId || current.workspaceId !== metadata.workspaceId
      || current.baseHead !== metadata.baseHead || current.leaseId !== metadata.leaseId
      || current.fencingToken !== metadata.fencingToken) {
      throw new Error("Локальный Agent Run изменился перед сохранением handoff.");
    }
    if (currentWorkspaceExecutionProfile()?.kind === "digital_assistant") {
      // Prepare the portable final tree under the existing finish lock.
      // A handoff attached to an earlier draft leaves later file changes
      // stranded when the host stops before submit. Freeze the complete tree
      // after generating the worklog, so recovery needs no new file edits.
      const prepared = await saveRunDraftSnapshot({
        metadata: current, metadataPath, origin: workspaceOrigin, token,
        companyEncryption, message: String(options.message || "Подготовить результат Agent Run"),
        localDraftRecovery,
      });
      finalAssistantDraftHead = prepared.draftHead;
      current = prepared.metadata;
      if (finalAssistantDraftHead === metadata.baseHead) {
        throw new Error("В папке нет изменений для отправки.");
      }
    }
    await writeRunMetadata(metadataPath, { ...current, finishRecovery: createFinishRecoveryMarker(metadata) });
  }
  const protectedContent = companyEncryption
    ? await protectAgentWorkspaceCheckpoint({
        metadata,
        origin: workspaceOrigin,
        token,
        companyEncryption,
        summary,
        evidence,
        filesChanged,
        openQuestions,
        nextActionInstruction,
        taskOutcome,
        // Nested metadata is independent from the authoritative top-level
        // outcome. Backend merges that top-level field after normal validation.
        ...(nativeInput ? {
          nextActionTaskOutcome: nativeInput.nextAction?.taskOutcome ?? null,
          nextActionProvided: nativeInput.nextAction !== undefined && nativeInput.nextAction !== null,
          nextActionInstructionProvided: Object.hasOwn(nativeInput.nextAction ?? {}, "instruction"),
        } : {}),
      })
    : {
        summary,
        ...(evidence.length > 0 ? { evidence } : {}),
        ...(filesChanged.length > 0 ? { filesChanged } : {}),
        ...(openQuestions.length > 0 ? { openQuestions } : {}),
        ...(nativeInput?.nextAction !== undefined ? { nextAction: nativeInput.nextAction }
          : nextActionInstruction ? { nextAction: { instruction: nextActionInstruction } } : {}),
      };
  const checkpointDraftHead = draftSnapshot?.draftHead ?? finalAssistantDraftHead ?? nativeInput?.draftHead;
  const response = await requestWithRateLimitRetry({ origin: workspaceOrigin, token,
    pathname: `/api/agent-workspaces/runs/${metadata.runId}/checkpoints`, rejectedBeforeExecutionOnly: true,
    createOptions: () => ({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        leaseId: metadata.leaseId,
        fencingToken: metadata.fencingToken,
        checkpointType,
        ...protectedContent,
        ...(taskOutcome ? { taskOutcome } : {}),
        ...(checkpointDraftHead ? { draftHead: checkpointDraftHead } : {}),
        // Only a task finish after the complete portable upload emits this
        // structural flag. The backend binds it to the admitted pass and
        // commits it with the handoff, under the same Run/draft CAS.
        ...(metadata.scopeType === "task" && finalAssistantDraftHead ? { assistantFinalDraft: true } : {}),
      }),
    }),
  });
  const checkpointPayload = await response.json();
  // Check the native receipt before acceptance. A successful HTTP response can
  // still describe a handoff tied to a different draft after a concurrent write.
  if (finalAssistantDraftHead && (checkpointPayload.runId !== metadata.runId
    || checkpointPayload.checkpointType !== "handoff"
    || checkpointPayload.candidateHead !== finalAssistantDraftHead)) {
    throw new Error("Trelio подтвердил handoff для другой ревизии draft.");
  }
  if (draftSnapshot) {
    const nextMetadata = {
      ...draftSnapshot.metadata,
      draftHead: draftSnapshot.draftHead,
      ...(checkpointType === "blocker"
        ? {
            waitingCheckpointId: checkpointPayload.id,
            waitingForHumanAt: checkpointPayload.createdAt || new Date().toISOString(),
          }
        : {
            latestDraftCheckpointId: checkpointPayload.id,
            latestDraftCheckpointAt: checkpointPayload.createdAt || new Date().toISOString(),
          }),
    };
    await writeRunMetadata(metadataPath, nextMetadata);
    process.stdout.write(`Draft snapshot сохранён: ${draftSnapshot.draftHead.slice(0, 12)}.\n`);
  }
  process.stdout.write(`Checkpoint сохранён: ${checkpointPayload.id}.\n`);
  await synchronizeRunCodexTitle({ metadata, workspaceOrigin, token, companyEncryption });
  if (localDraftRecovery && finalAssistantDraftHead) {
    if (!UUID_PATTERN.test(checkpointPayload.id || "")) refuseAssistantRecovery("handoff_id");
    return { workspaceId: metadata.workspaceId, runId: metadata.runId,
      checkpointId: checkpointPayload.id, draftHead: finalAssistantDraftHead };
  }
  if (finalAssistantDraftHead) return finalAssistantDraftHead;
  // This witness comes from the native checkpoint response after the portable
  // draft and local metadata are both saved. A printed acknowledgement or
  // the success of the preceding Git upload alone cannot produce it.
  if (checkpointType === "draft" && draftSnapshot && metadata.scopeType === "task"
    && currentWorkspaceExecutionProfile()?.kind === "digital_assistant"
    && UUID_PATTERN.test(String(checkpointPayload.id || ""))
    && checkpointPayload.runId === metadata.runId
    && checkpointPayload.checkpointType === "draft"
    && checkpointPayload.candidateHead === draftSnapshot.draftHead) {
    return {
      workspaceId: metadata.workspaceId,
      runId: metadata.runId,
      checkpointId: checkpointPayload.id,
      draftHead: draftSnapshot.draftHead,
    };
  }
}, nativeInput ? { validateMetadata: metadata => assertNativeCheckpointBinding(nativeInput, metadata) } : {});

const inspectBenignWorkspaceMetadataFile = async (workspaceDirectory, filePath) => {
  if (!BENIGN_WORKSPACE_FILE_NAMES.has(path.basename(filePath))) {
    return { isBenign: false };
  }
  try {
    const fileStat = await fs.lstat(path.join(workspaceDirectory, filePath));

    // Имя Finder/Explorer само по себе не даёт права скрыть локальную дельту.
    // Symlink, каталог, special file и аномально большой объект остаются dirty,
    // поэтому одинаковый preflight безопасен и для plain, и для E2EE transport.
    if (fileStat.isSymbolicLink()) {
      return {
        isBenign: false,
        entryType: "symbolic_link",
        reasonCode: "SYSTEM_METADATA_NOT_REGULAR_FILE",
      };
    }
    if (!fileStat.isFile()) {
      return {
        isBenign: false,
        entryType: fileStat.isDirectory() ? "directory" : "special",
        reasonCode: "SYSTEM_METADATA_NOT_REGULAR_FILE",
      };
    }
    if (fileStat.size > MAX_BENIGN_WORKSPACE_FILE_BYTES) {
      return {
        isBenign: false,
        entryType: "file",
        reasonCode: "SYSTEM_METADATA_TOO_LARGE",
        sizeBytes: fileStat.size,
      };
    }
    return { isBenign: true, entryType: "file", sizeBytes: fileStat.size };
  } catch (error) {
    if (error.code === "ENOENT") return { isBenign: false, missing: true };
    throw error;
  }
};

const describeDirectoryEntryType = (entry) => {
  if (entry.isSymbolicLink()) return "symbolic_link";
  if (entry.isDirectory()) return "directory";
  if (entry.isFile()) return "file";
  return "special";
};

const isBenignUntrackedWorkspaceFile = async (workspaceDirectory, entry) => {
  if (entry.status !== "??") return false;
  return (await inspectBenignWorkspaceMetadataFile(
    workspaceDirectory,
    entry.filePath,
  )).isBenign;
};

const renderGitStatusEntry = ({ status: entryStatus, filePath }) => {
  const visiblePath = /[\0\r\n]/u.test(filePath) ? JSON.stringify(filePath) : filePath;
  return `${entryStatus} ${visiblePath}`;
};

const getGitStatusEntries = async (workspaceDirectory, knownObjects = [], gitOptions = {}) => {
  const result = await runGit([
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--no-renames",
  ], { ...gitOptions, cwd: workspaceDirectory });
  // NUL-delimited porcelain сохраняет exact path даже для пробелов, кавычек и
  // переводов строки. --no-renames оставляет одну запись на record, поэтому
  // model-facing text можно строить отдельно, не используя его как parser.
  if (result.stdout && !result.stdout.endsWith("\0")) {
    throw new Error("Git status returned an incomplete porcelain record.");
  }
  let statusEntries = (result.stdout ? result.stdout.slice(0, -1).split("\0") : [])
    .map((record) => {
      if (!/^(?:\?\?|[ MTADRCU]{2}) /u.test(record) || record.length < 4) {
        throw new Error("Git status returned an invalid porcelain record.");
      }
      return { status: record.slice(0, 2), filePath: record.slice(3) };
    });

  const legacyWorklogEntry = statusEntries.find((entry) => (
    entry.status === "??" && entry.filePath === LEGACY_WORKLOG_FILE_NAME
  ));
  if (legacyWorklogEntry) {
    const worklog = await inspectLegacyWorkspaceWorklog(workspaceDirectory);

    if (worklog.exists && worklog.isDefault) {
      // Простое открытие legacy workspace не должно навсегда делать локальный
      // Run dirty и запрещать безопасную retention-очистку. Как только агент
      // изменил шаблон или добавил запись worklog, обычный Git status снова
      // показывает содержательную дельту, а submit сохранит оба файла.
      statusEntries = statusEntries.filter((entry) => entry !== legacyWorklogEntry);
    }
  }
  const benignFlags = await Promise.all(
    statusEntries.map((entry) => isBenignUntrackedWorkspaceFile(workspaceDirectory, entry)),
  );
  statusEntries = statusEntries.filter((entry, index) => !benignFlags[index]);
  const listedPaths = new Set(statusEntries.map(({ filePath }) => filePath));

  // Hydrated object-файлы помечены skip-worktree, чтобы Git не показывал
  // обычные рабочие bytes как отличие от pointer в index. Для status/handoff
  // сравниваем их с закреплённым digest явно и не теряем реальные изменения.
  for (const object of knownObjects) {
    if (!object?.filePath || listedPaths.has(object.filePath)) {
      continue;
    }

    const absolutePath = path.join(workspaceDirectory, object.filePath);

    try {
      const inspection = await inspectWorkspaceFile(absolutePath);
      const changed = !inspection.external
        || inspection.sizeBytes !== object.sizeBytes
        || inspection.sha256 !== object.sha256;

      if (changed) {
        statusEntries.push({ status: " M", filePath: object.filePath });
      }
    } catch (error) {
      if (error.code === "ENOENT") {
        statusEntries.push({ status: " D", filePath: object.filePath });
      } else {
        throw error;
      }
    }
  }

  return statusEntries;
};

export const getGitStatus = async (workspaceDirectory, knownObjects = []) => {
  const entries = await getGitStatusEntries(workspaceDirectory, knownObjects);
  return entries.map(renderGitStatusEntry).join("\n");
};

const status = async () => withRun(async ({ metadata }) => {
  const gitStatus = await getGitStatus(metadata.workspaceDirectory, metadata.objects || []);
  // turnCheck already runs before final responses. Refresh placement through
  // that existing read, without a new hook or changes to pinned Run authority.
  const unfiledQueue = await readUnfiledResponseContext(metadata.origin, metadata.company?.slug);
  process.stdout.write(`${JSON.stringify({
    workspaceId: metadata.workspaceId,
    runId: metadata.runId,
    baseHead: metadata.baseHead,
    draftHead: metadata.draftHead || null,
    terminalStatus: metadata.terminalStatus || null,
    candidateHead: metadata.candidateHead || null,
    workspaceDirectory: metadata.workspaceDirectory,
    contexts: Array.isArray(metadata.contexts) ? metadata.contexts : [],
    ...(unfiledQueue ? { unfiledQueue } : {}),
    dirty: Boolean(gitStatus),
    changes: gitStatus ? gitStatus.split("\n") : [],
  }, null, 2)}\n`);
});

const assertRunHasMeaningfulChanges = async (commandName) => withRun(async ({ metadata }) => {
  const changedPaths = commandName === "finish"
    ? await getCandidateChangedPaths(metadata)
    : await getChangedPaths(metadata.workspaceDirectory, metadata.objects || []);
  const meaningfulPaths = changedPaths.filter(
    (filePath) => (
      !isWorklogEntryPath(filePath)
      && !isGeneratedWorkspaceContractPath(filePath, metadata.automaticWorklogPath)
    ),
  );

  if (meaningfulPaths.length === 0) {
    throw new Error(
      commandName === "pause"
        ? "В папке нет изменений для переносимого pause. Задайте подготовительный вопрос напрямую."
        : "В папке нет изменений для finish.",
    );
  }

  // Compact-команды не заставляют модель отдельно переносить Git-состояние
  // между вызовами. Для pause это новые локальные изменения, а для finish —
  // полный candidate delta, включая уже сохранённые draft checkpoint. Backend
  // затем повторно проверяет paths, protected files, pointers и secret paths.
  process.stdout.write(`Проверены изменённые пути (${meaningfulPaths.length}):\n`);
  meaningfulPaths.forEach((changedPath) => {
    process.stdout.write(`- ${changedPath}\n`);
  });
});

const pause = async (options) => {
  await assertRunHasMeaningfulChanges("pause");
  await checkpoint({ ...options, type: "blocker" });
};

export const withWorkspaceFinishLock = (runId, handler) =>
  withWorkspaceOpenLock(requireUuid(runId, "run"), handler, "finish");

// Publication and preservation have different fences. A stale Run must still
// upload its own validated portable draft; only acceptance requires the live
// Workspace head. Never mutate its pinned base or replay the rejected submit.
const preserveOutdatedWorkspaceRun = async (options) => {
  const state = await withRun(async context => {
    const overview = await readJsonResponse(await request(context.workspaceOrigin, context.token,
      `/api/agent-workspaces/workspaces/${context.metadata.workspaceId}`));
    const acceptedHead = overview?.workspace?.acceptedHead;
    if (!GIT_OBJECT_PATTERN.test(String(acceptedHead || ""))) throw new Error("Workspace returned no accepted head.");
    return { metadata: context.metadata, acceptedHead };
  });
  if (state.acceptedHead === state.metadata.baseHead) return;
  // A prior coherent checkpoint may already contain the complete result.
  // Requiring a new edit here would block the very common clean-draft finish.
  const head = (await runGit(["rev-parse", "HEAD"], { cwd: state.metadata.workspaceDirectory })).stdout.trim();
  if (state.metadata.draftHead !== head || await getGitStatus(state.metadata.workspaceDirectory, state.metadata.objects || [])) {
    const { "task-outcome": _handoffOutcome, ...draftOptions } = options;
    await checkpoint({ ...draftOptions, type: "draft",
      summary: String(options.summary || "Сохранены изменения перед слиянием параллельных результатов папки") });
  }
  const saved = (await findRunMetadata()).metadata;
  throw new WorkspaceMergeRequiredError({ workspaceId: saved.workspaceId, sourceRunId: saved.runId,
    sourceHead: saved.draftHead, baseHead: saved.baseHead, acceptedHead: state.acceptedHead });
};

/** Build a normal three-way Git merge in an isolated private repository.
 * No source/target worktree is changed until Git has resolved every path.
 * Native merge drivers/filters cannot come from company files or user config;
 * external-object pointers are atomic values, never mergeable JSON text. */
export const mergeWorkspaceSnapshots = async ({ source, target, beforeApply = async () => {} }) => {
  const sourceHead = source.draftHead;
  const targetHead = target.baseHead;
  for (const head of [sourceHead, source.baseHead, targetHead]) {
    if (!GIT_OBJECT_PATTERN.test(String(head || ""))) throw new Error("Invalid Workspace merge head.");
  }
  const unchanged = async () => {
    for (const [metadata, head] of [[source, sourceHead], [target, targetHead]]) {
      if ((await runGit(["rev-parse", "HEAD"], { cwd: metadata.workspaceDirectory })).stdout.trim() !== head
        || await getGitStatus(metadata.workspaceDirectory, metadata.objects || [])) {
        throw new Error("Workspace changed during merge preparation; no automatic overwrite is allowed.");
      }
    }
  };
  await unchanged();
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-merge-"));
  await ensurePrivateDirectory(temporaryDirectory);
  try {
    const sourceBundle = path.join(temporaryDirectory, "source.bundle");
    const targetBundle = path.join(temporaryDirectory, "target.bundle");
    const directory = path.join(temporaryDirectory, "workspace");
    await runGit(["bundle", "create", sourceBundle, "refs/heads/trelio-candidate"], { cwd: source.workspaceDirectory });
    await runGit(["bundle", "create", targetBundle, "refs/heads/trelio-candidate"], { cwd: target.workspaceDirectory });
    await materializeBundle({ bundlePath: targetBundle, directory, head: targetHead, branch: "trelio-candidate", temporary: true });
    await runGit(["fetch", "--no-tags", sourceBundle, "refs/heads/trelio-candidate:refs/trelio/merge-source"], { cwd: directory });
    if ((await runGit(["rev-parse", "refs/trelio/merge-source"], { cwd: directory })).stdout.trim() !== sourceHead) {
      throw new Error("Source draft changed before its merge snapshot was read.");
    }
    await runGit(["merge-base", "--is-ancestor", source.baseHead, targetHead], { cwd: directory });
    await fs.mkdir(path.join(directory, ".git", "info"), { recursive: true });
    await fs.writeFile(path.join(directory, ".git", "info", "attributes"), "* -filter -text merge=text\n", { mode: 0o600 });
    const readTree = async head => {
      const raw = (await runGit(["ls-tree", "-r", "-z", head], { cwd: directory })).stdout;
      if (raw && !raw.endsWith("\0")) throw new Error("Incomplete merge tree inventory.");
      const entries = new Map();
      for (const record of raw ? raw.slice(0, -1).split("\0") : []) {
        const match = /^(100644|100755) blob ([0-9a-f]{40,64})\t(.+)$/u.exec(record);
        if (!match || entries.has(match[3])) throw new Error("Unsafe or duplicate merge tree entry.");
        assertSafeDerivedManifestPath(match[3], "merge tree");
        entries.set(match[3], `${match[1]}:${match[2]}`);
      }
      return entries;
    };
    // Read each complete snapshot once. Per-object Git subprocesses would
    // make a Workspace with thousands of binaries need tens of thousands of
    // process launches before a merge that is otherwise linear in its paths.
    const [baseTree, targetTree, sourceTree] = await Promise.all([source.baseHead, targetHead, sourceHead].map(readTree));
    const conflicts = new Set();
    for (const object of [...source.objects || [], ...target.objects || []]) {
      const base = baseTree.get(object.filePath), ours = targetTree.get(object.filePath), theirs = sourceTree.get(object.filePath);
      if (ours !== base && theirs !== base && ours !== theirs) conflicts.add(object.filePath);
    }
    const merge = await runGit(["-c", "merge.renames=false", "merge", "--no-commit", "--no-ff", "refs/trelio/merge-source"],
      { cwd: directory, allowedExitCodes: [1] });
    if (merge.exitCode === 1) {
      // Exit 1 is a merge conflict only when the complete native unmerged
      // index confirms it. I/O, corrupt objects and incomplete reads remain
      // hard failures, never a guessed conflict or a retry permission.
      const unmerged = (await runGit(["ls-files", "-u", "-z"], { cwd: directory })).stdout;
      if (!unmerged || !unmerged.endsWith("\0")) throw new Error("Git merge failed without a complete conflict inventory.");
      for (const record of unmerged.slice(0, -1).split("\0")) conflicts.add(record.slice(record.indexOf("\t") + 1));
    }
    if (conflicts.size) return { conflicts: [...conflicts].sort(), changedPaths: [] };
    const diff = (await runGit(["diff", "--cached", "--name-only", "--no-renames", "-z", targetHead], { cwd: directory })).stdout;
    if (diff && !diff.endsWith("\0")) throw new Error("Incomplete Workspace merge manifest.");
    const changedPaths = diff ? diff.slice(0, -1).split("\0") : [];
    const plan = [];
    for (const filePath of changedPaths) {
      assertSafeDerivedManifestPath(filePath, "merge path");
      if (isProtectedWorkspaceControlPath(filePath)) throw new Error("Merge cannot change protected Workspace controls.");
      const stagedPath = path.join(directory, filePath);
      let fileStat;
      try { fileStat = await fs.lstat(stagedPath); } catch (error) { if (error.code !== "ENOENT") throw error; }
      if (fileStat && (!fileStat.isFile() || fileStat.isSymbolicLink())) throw new Error("Merge contains a non-regular file.");
      if (fileStat && fileStat.size <= POINTER_MAX_BYTES) {
        const pointer = parseWorkspaceObjectPointer(await fs.readFile(stagedPath));
        if (pointer) {
          const owner = [source, target].find(metadata => (metadata.objects || []).some(object =>
            object.filePath === filePath && object.sha256 === pointer.sha256 && object.sizeBytes === pointer.sizeBytes));
          if (!owner) throw new Error("Merge references an unknown Workspace object.");
          const original = path.join(owner.workspaceDirectory, filePath);
          const matches = value => value.sha256 === pointer.sha256 && value.sizeBytes === pointer.sizeBytes;
          if (!matches(await hashFile(original))) throw new Error("Merge object changed after its draft was saved.");
          await fs.copyFile(original, stagedPath);
          if (!matches(await hashFile(stagedPath))) throw new Error("Merge object changed while being frozen.");
        }
      }
      plan.push({ filePath, stagedPath, exists: Boolean(fileStat) });
    }
    await beforeApply();
    await unchanged();
    for (const item of plan) {
      // Git ignores are not overwrite authority. A source addition must not
      // replace an ignored local file that was absent from the target base.
      if (!targetTree.has(item.filePath)) {
        try {
          await fs.lstat(path.join(target.workspaceDirectory, item.filePath));
          throw new Error("Merge would overwrite an untracked local path.");
        } catch (error) { if (error.code !== "ENOENT") throw error; }
      }
      let ancestor = path.dirname(path.join(target.workspaceDirectory, item.filePath));
      while (!sameLocalPath(ancestor, target.workspaceDirectory)) {
        try {
          const info = await fs.lstat(ancestor);
          if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Unsafe merge parent directory.");
        } catch (error) { if (error.code !== "ENOENT") throw error; }
        ancestor = path.dirname(ancestor);
      }
    }
    // Every input is frozen before the first edit. A failed local write is
    // ordinary unfinished target work, never acceptance; the full source draft
    // remains portable on the server and neither source nor accepted head moves.
    for (const item of plan.filter(item => !item.exists).sort((a, b) => b.filePath.length - a.filePath.length)) {
      await fs.unlink(path.join(target.workspaceDirectory, item.filePath));
      let parent = path.dirname(path.join(target.workspaceDirectory, item.filePath));
      while (!sameLocalPath(parent, target.workspaceDirectory)) {
        try { await fs.rmdir(parent); } catch (error) {
          if (["ENOTEMPTY", "EEXIST", "ENOENT"].includes(error.code)) break;
          throw error;
        }
        parent = path.dirname(parent);
      }
    }
    for (const item of plan.filter(item => item.exists)) {
      const destination = path.join(target.workspaceDirectory, item.filePath);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      const pending = path.join(path.dirname(destination), `.trelio-merge-${crypto.randomUUID()}`);
      try { await fs.copyFile(item.stagedPath, pending); await fs.rename(pending, destination); }
      finally { await fs.rm(pending, { force: true }); }
    }
    return { conflicts: [], changedPaths };
  } finally { await fs.rm(temporaryDirectory, { recursive: true, force: true }); }
};

const mergeWorkspaceRunUnlocked = async (options) => {
  const sourceRunId = requireUuid(options["source-run"], "source-run");
  const sourceHead = String(options["source-head"] || "");
  if (!GIT_OBJECT_PATTERN.test(sourceHead)) throw new Error("Invalid merge source head.");
  await heartbeat();
  await withRun(async context => {
    const target = context.metadata;
    if (target.runId === sourceRunId) throw new Error("Merge requires an independent target Run.");
    const snapshot = await loadExactWorkspaceRun({ origin: context.workspaceOrigin, token: context.token,
      workspaceId: target.workspaceId, runId: sourceRunId, companyEncryption: context.companyEncryption });
    const current = await loadExactWorkspaceRun({ origin: context.workspaceOrigin, token: context.token,
      workspaceId: target.workspaceId, runId: target.runId, companyEncryption: context.companyEncryption });
    const assertTarget = run => {
      if (!["running", "waiting_for_human"].includes(run.status) || run.leaseId !== target.leaseId
        || run.fencingToken !== target.fencingToken || run.baseHead !== target.baseHead
        || !(Date.parse(run.leaseExpiresAt) > Date.now())) throw new Error("Target merge Run lost its active lease or fence.");
    };
    assertTarget(current.run);
    if (snapshot.run.draftHead !== sourceHead || snapshot.run.initiatedByMemberId !== current.run.initiatedByMemberId
      || !snapshot.run.initiatedByMemberId) throw new Error("Merge requires the exact own portable source draft.");
    if (target.mergedFrom?.runId === sourceRunId && target.mergedFrom?.head === sourceHead) {
      process.stdout.write("Этот исходный draft уже объединён; локальные правки сохранены.\n"); return;
    }
    const root = await resolveRegisteredWorkspaceRootDirectory({ workspaceId: target.workspaceId,
      runId: sourceRunId, origin: context.origin, exactRunOnly: true });
    if (!root) throw new Error("Open the exact source Run before its local merge.");
    const source = await readOptionalRunMetadata(root);
    await assertValidMaterializedRoot(root, source, target.workspaceId, context.origin);
    if (source.runId !== sourceRunId || source.draftHead !== sourceHead || source.baseHead !== snapshot.run.baseHead) {
      throw new Error("Local source does not match the portable draft.");
    }
    const result = await mergeWorkspaceSnapshots({ source, target, beforeApply: async () => {
      // Preparing the Git merge can outlive a claim/revocation. Recheck native
      // ACL/lease and the exact local generation immediately before editing;
      // never write an earlier lease back over metadata from a newer open.
      assertTarget((await loadExactWorkspaceRun({ origin: context.workspaceOrigin, token: context.token,
        workspaceId: target.workspaceId, runId: target.runId, companyEncryption: context.companyEncryption })).run);
      const local = await readOptionalRunMetadata(path.dirname(context.metadataPath));
      if (local?.runId !== target.runId || local?.workspaceId !== target.workspaceId
        || local?.leaseId !== target.leaseId || local?.fencingToken !== target.fencingToken
        || local?.baseHead !== target.baseHead) throw new Error("Local merge Run generation changed.");
    } });
    if (result.conflicts.length) throw new WorkspaceMergeRequiredError({ workspaceId: target.workspaceId,
      sourceRunId, sourceHead, baseHead: source.baseHead, acceptedHead: target.baseHead, conflicts: result.conflicts });
    await writeRunMetadata(context.metadataPath, { ...target, mergedFrom: { runId: sourceRunId, head: sourceHead } });
    process.stdout.write(`${JSON.stringify({ merged: true, ...result,
      ...(result.changedPaths.length === 0 ? { alreadyInAcceptedBase: true,
        nextAction: "The source is already represented in this accepted base. Verify it and review the own source/unused target through the ordinary cancel flow; do not fabricate a change for finish." } : {}) })}\n`);
  });
  const metadata = (await findRunMetadata()).metadata;
  if (await getGitStatus(metadata.workspaceDirectory, metadata.objects || [])) {
    await checkpoint({ type: "draft", summary: "Объединены совместимые параллельные изменения папки" });
  }
};

const mergeWorkspaceRun = async options => {
  const { metadata } = await findRunMetadata();
  return withWorkspaceFinishLock(requireUuid(metadata.runId, "run"), () => mergeWorkspaceRunUnlocked(options));
};

const finish = async (options, { retainedAssistantHandoff = false, retainedTaskHandoff, portableFinish, localDraftRecovery } = {}) => {
  const { metadata } = await findRunMetadata();
  const runId = requireUuid(metadata.runId, "run");
  // The MCP registry prevents repeats within one host. This private process
  // lock also fences a second host/CLI while the original child is still alive.
  // Dead-owner recovery never changes upload IDs; normal encrypted read-back
  // reconciles the retained immutable cache before the next mutation.
  return withWorkspaceFinishLock(runId, async () => {
    const current = (await findRunMetadata()).metadata;
    if (current.runId !== runId) {
      throw new Error("Локальный Agent Run изменился перед восстановлением finish.");
    }
    // An open/recovery in another process can replace the selected folder's
    // metadata while the exact network read is pending. Never turn the old
    // Run's acceptance into a terminal receipt for that replacement Run.
    const assertFinishRunIdentity = (actual) => {
      if (!actual || actual.runId !== current.runId || actual.workspaceId !== current.workspaceId
        || actual.baseHead !== current.baseHead || actual.leaseId !== current.leaseId
        || actual.fencingToken !== current.fencingToken) {
        throw new Error("Локальный Agent Run изменился во время восстановления finish.");
      }
    };
    if (current.terminalStatus === "accepted") {
      // A receipt is valid for the accepted tree only. Edits made afterwards
      // need a new Run; never present them as saved by this idempotent shortcut.
      const head = await runGit(["rev-parse", "HEAD"], { cwd: current.workspaceDirectory });
      if (head.stdout.trim() !== current.candidateHead
        || await getGitStatus(current.workspaceDirectory, current.objects || [])) {
        throw new Error("Run уже принят, но локальные файлы изменились. Подготовьте новый Run от принятой ревизии и сохраните изменения в нём.");
      }
      process.stdout.write("Run уже принят; повторная загрузка не требуется.\n");
      return;
    }
    let finishSnapshot = null;
    if (hasFinishRecoveryMarker(current)) {
      // A prior finish may have stored its handoff or even accepted a candidate
      // before its response disappeared. Read, hydrate and bind the exact Run;
      // a transport failure here stops recovery without replaying any write.
      finishSnapshot = await withRun(async (context) => {
        assertFinishRunIdentity(context.metadata);
        const snapshot = await loadExactWorkspaceRun({
          origin: context.workspaceOrigin, token: context.token,
          workspaceId: current.workspaceId, runId: current.runId,
          companyEncryption: context.companyEncryption,
        });
        if (snapshot.run.status === "accepted") {
          const head = await runGit(["rev-parse", "HEAD"], { cwd: current.workspaceDirectory });
          if (snapshot.run.baseHead !== current.baseHead || !snapshot.run.candidateHead
            || head.stdout.trim() !== snapshot.run.candidateHead
            || await getGitStatus(current.workspaceDirectory, current.objects || [])) {
            throw new Error("Run уже принят, но локальные файлы отличаются от принятой revision. Проверьте результат перед новым сохранением.");
          }
          const freshMetadata = await readOptionalRunMetadata(path.dirname(context.metadataPath));
          assertFinishRunIdentity(freshMetadata);
          await writeRunMetadata(context.metadataPath, { ...freshMetadata,
            candidateHead: snapshot.run.candidateHead, terminalStatus: "accepted",
            terminalAt: snapshot.run.acceptedAt || new Date().toISOString(), finishRecovery: undefined });
        }
        return snapshot;
      });
      if (finishSnapshot.run.status === "accepted") {
        process.stdout.write("Run уже принят; повторная загрузка не требуется.\n");
        return;
      }
    }
    if (retainedAssistantHandoff) {
      // A named-archive recovery can only finish an already committed
      // handoff. A missing receipt never authorizes a reconstructed handoff.
      const handoff = finishSnapshot?.latestCheckpoint;
      const run = finishSnapshot?.run;
      if (!handoff || !run || !hasFinishRecoveryMarker(current)
        || current.scopeType !== "project" && current.scopeType !== "company"
        || run.status !== "running" || run.baseHead !== current.baseHead
        || run.leaseId !== current.leaseId || run.fencingToken !== current.fencingToken
        || !current.draftHead || run.draftHead !== current.draftHead
        || handoff.runId !== runId || handoff.checkpointType !== "handoff"
        || handoff.candidateHead !== current.draftHead
        || await getGitStatus(current.workspaceDirectory, current.objects || [])) {
        throw new Error("The exact named Workspace handoff could not be confirmed.");
      }
      const { stdout } = await runGit(["rev-parse", "HEAD"], { cwd: current.workspaceDirectory });
      if (stdout.trim() !== current.candidateHead || current.materializedHead !== current.candidateHead) {
        throw new Error("The retained named Workspace candidate changed.");
      }
      await retainedAssistantFinishDraftHead(current, current.candidateHead);
    }
    let checkpointOptions = options;
    if (portableFinish) {
      await assertPortableAssistantFinish({ metadata: current, snapshot: finishSnapshot, receipt: portableFinish, status: "running" });
    }
    if (retainedTaskHandoff) {
      const run = finishSnapshot?.run;
      if (run?.status !== "running" || run.leaseId !== current.leaseId || run.fencingToken !== current.fencingToken
        || run.baseHead !== current.baseHead || run.draftHead !== retainedTaskHandoff.draftHead || run.candidateHead) {
        throw new Error("The retained task Run changed after opening.");
      }
      checkpointOptions = (await verifyRetainedAssistantHandoff({ metadata: current,
        checkpoint: finishSnapshot.latestCheckpoint, proof: retainedTaskHandoff })).options;
    }
    let verifiedLocalDraft;
    if (localDraftRecovery) {
      // Only describe the witnessed local save. Earlier external effects and
      // new model parameters cannot determine what this recovery publishes.
      const { basis } = localDraftRecovery;
      const snapshot = await withRun(context => loadExactWorkspaceRun({
        origin: context.workspaceOrigin, token: context.token,
        workspaceId: basis.workspaceId, runId: basis.runId, companyEncryption: context.companyEncryption,
      }));
      assertAssistantLocalDraftRun(current, snapshot, basis, "running");
      verifiedLocalDraft = await verifyAssistantLocalDraft({ metadata: current, ...localDraftRecovery });
      checkpointOptions = {
        summary: "Сохранены проверенные локальные правки прерванного прохода.",
        evidence: ["Файлы сверены с исходными квитанциями записи и ревизией рабочего пространства."],
        "next-action": "Сверить итог прохода по сохранённым материалам и подтверждённым квитанциям.",
        "task-outcome": "no_status_change",
      };
    }
    finishProgressStage = "validating";
    try {
      reportFinishProgress("validating");
      await assertRunHasMeaningfulChanges("finish");
      reportFinishProgress("heartbeat");
      await heartbeat();
      reportFinishProgress("checkpoint");
      const checkpointHead = retainedAssistantHandoff || portableFinish ? current.candidateHead
        : await checkpoint({ ...checkpointOptions, type: "handoff" }, null,
          { finishing: true, finishSnapshot, mustReuseHandoff: Boolean(retainedTaskHandoff),
            ...(verifiedLocalDraft ? { localDraftRecovery: { ...verifiedLocalDraft, anchorHead: localDraftRecovery.basis.anchorHead } } : {}) });
      reportFinishProgress("preparing");
      if (portableFinish) {
        // A moved base cannot allocate a merge Run while settling this save.
        await submit(options, checkpointHead, undefined, portableFinish);
      } else if (verifiedLocalDraft) {
        // The verified local delta is now an immutable portable draft.
        // Continue with its exact handoff, without staging or merge again.
        await submit(checkpointOptions, checkpointHead.draftHead, undefined, checkpointHead);
      } else {
        await submitWithMergeRecovery(retainedTaskHandoff ? checkpointOptions : options, checkpointHead, retainedTaskHandoff);
      }
      reportFinishProgress("cleanup");
      // The accepted receipt must not wait for retention or another token read.
      scheduleAutomaticLocalCleanup(current.origin || DEFAULT_ORIGIN);
      reportFinishProgress("accepted");
    } finally {
      finishProgressStage = null;
    }
  });
};

const registerWorkspaceObject = async ({
  metadata,
  origin,
  token,
  filePath,
  inspection,
  contentType,
}) => {
  const registerResponse = await requestWithRateLimitRetry({
    origin,
    token,
    pathname: `/api/agent-workspaces/runs/${metadata.runId}/objects/register`,
    createOptions: () => ({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        leaseId: metadata.leaseId,
        fencingToken: metadata.fencingToken,
        filePath,
        sha256: inspection.sha256,
        sizeBytes: inspection.sizeBytes,
        contentType,
      }),
    }),
  });
  let result = await registerResponse.json();

  if (result.uploadRequired) {
    const absolutePath = path.join(metadata.workspaceDirectory, filePath);
    const uploadResponse = await requestWithRateLimitRetry({
      origin,
      token,
      pathname: `/api/agent-workspaces/runs/${metadata.runId}/objects/${inspection.sha256}/content`,
      createOptions: () => ({
        method: "PUT",
        duplex: "half",
        headers: {
          "content-type": "application/octet-stream",
          "content-length": String(inspection.sizeBytes),
          "x-trelio-file-path": encodeURIComponent(filePath),
          "x-trelio-object-content-type": contentType,
          "x-trelio-lease-id": metadata.leaseId,
          "x-trelio-fencing-token": String(metadata.fencingToken),
        },
        body: createReadStream(absolutePath),
      }),
    });
    result = await uploadResponse.json();
  }

  const expectedPointer = serializeWorkspaceObjectPointer({
    sha256: inspection.sha256,
    sizeBytes: inspection.sizeBytes,
    contentType,
  });

  if (result.pointer !== expectedPointer) {
    throw new Error(`Trelio вернул некорректный указатель для ${filePath}.`);
  }

  return {
    filePath,
    sha256: inspection.sha256,
    sizeBytes: inspection.sizeBytes,
    contentType,
    pointer: expectedPointer,
  };
};

const matchesWorkspaceObjectIdentity = (object, plannedObject) => (
  object?.filePath === plannedObject.filePath
  && object?.sha256 === plannedObject.inspection.sha256
  && object?.sizeBytes === plannedObject.inspection.sizeBytes
  && object?.contentType === plannedObject.contentType
);

const serializeObjectRegistrationProgress = (plannedObjects, progressByPath) => (
  plannedObjects.flatMap((plannedObject) => {
    const object = progressByPath.get(plannedObject.filePath);

    if (!object) {
      return [];
    }

    return [{
      filePath: object.filePath,
      sha256: object.sha256,
      sizeBytes: object.sizeBytes,
      contentType: object.contentType,
    }];
  })
);

const prepareCandidateIndex = async ({
  metadata,
  metadataPath,
  origin,
  token,
  companyEncryption,
  retainedFiles,
  preserveExistingObjects = false,
}) => {
  const workspaceDirectory = metadata.workspaceDirectory;
  const knownObjectPaths = (metadata.objects || []).map((object) => object.filePath);
  // Cleanup is intentionally lazy: merely opening an old Workspace must not
  // create a new revision. Once a Run already has a meaningful delta, remove
  // only byte-identical generated scaffold so the same candidate converges to
  // the compact current contract.
  if (retainedFiles) {
    if (!preserveExistingObjects && (!companyEncryption || knownObjectPaths.length)) {
      throw new Error("The retained task tree requires an encrypted file-only draft.");
    }
    // The historical save covers only positively verified original files.
    // Do not stage extra paths or rewrite old scaffolding in this mode.
    await runGit(["add", "--", ...retainedFiles.keys()], { cwd: workspaceDirectory });
    // A plain recovered delta contains only the witnessed inline text.
    // Existing external mappings stay pinned to the original index paths.
    if (!companyEncryption) return metadata.objects || [];
  } else {
    await normalizeLegacyWorkspaceScaffold(workspaceDirectory);
    await setSkipWorktree(workspaceDirectory, knownObjectPaths, false);
    await runGit(["add", "--all"], { cwd: workspaceDirectory });
  }

  if (companyEncryption) {
    // Paths, pointer manifests and plaintext digests are protected content.
    // A full encrypted bundle can safely carry ordinary Git blobs, including
    // binaries, so encrypted companies deliberately bypass server-visible
    // per-file object registration altogether.
    const storage = await resolveEncryptedWorkspaceStorage({ metadata, origin, token, companyEncryption });
    await assertEncryptedCandidateSafe({
      workspaceDirectory,
      baseHead: metadata.baseHead,
      storageLimits: storage?.limits,
    });
    return [];
  }
  const candidateObjects = [];
  const trackedPaths = await listTrackedWorkspacePaths(workspaceDirectory);
  const inspections = new Map();
  const inlineCandidates = [];
  let inlineTreeBytes = 0;

  for (const filePath of trackedPaths) {
    const inspection = await inspectWorkspaceFile(path.join(workspaceDirectory, filePath));
    inspections.set(filePath, inspection);

    if (!inspection.external) {
      inlineTreeBytes += inspection.sizeBytes;

      if (!isProtectedWorkspaceControlPath(filePath)) {
        inlineCandidates.push({ filePath, sizeBytes: inspection.sizeBytes });
      }
    }
  }

  // Много небольших текстов не должно превращать внутренний Git tree cap в
  // пользовательское ограничение. При необходимости переносим самые крупные
  // из них в object storage, пока pointer/text tree снова не станет компактным.
  inlineCandidates.sort((left, right) => right.sizeBytes - left.sizeBytes);
  for (const candidate of inlineCandidates) {
    if (inlineTreeBytes <= TARGET_INLINE_GIT_TREE_BYTES) {
      break;
    }

    const absolutePath = path.join(workspaceDirectory, candidate.filePath);
    inspections.set(candidate.filePath, {
      external: true,
      ...(await hashFile(absolutePath)),
    });
    inlineTreeBytes -= candidate.sizeBytes;
  }

  const plannedObjects = trackedPaths.flatMap((filePath) => {
    if (isProtectedWorkspaceControlPath(filePath)) {
      return [];
    }

    const inspection = inspections.get(filePath);

    if (!inspection?.external) {
      return [];
    }

    return [{
      filePath,
      inspection,
      contentType: inferWorkspaceObjectContentType(filePath),
    }];
  });
  const plannedObjectsByPath = new Map(
    plannedObjects.map((plannedObject) => [plannedObject.filePath, plannedObject]),
  );
  const progressByPath = new Map();

  // Progress относится не просто к пути, а к exact содержимому. Изменённый
  // после неудачного submit файл обязан пройти регистрацию заново; совпавший
  // exact object можно сразу вернуть в index без сетевого запроса.
  for (const object of Array.isArray(metadata.objectRegistrationProgress)
    ? metadata.objectRegistrationProgress
    : []) {
    const plannedObject = plannedObjectsByPath.get(object?.filePath);

    if (plannedObject && matchesWorkspaceObjectIdentity(object, plannedObject)) {
      progressByPath.set(object.filePath, object);
    }
  }

  for (const filePath of trackedPaths) {
    // Эти control-plane файлы обязаны остаться обычным небольшим текстом.
    // Backend отдельно запрещает их изменение и не примет pointer-обход.
    if (isProtectedWorkspaceControlPath(filePath)) {
      continue;
    }

    const inspection = inspections.get(filePath);

    if (!inspection?.external) {
      continue;
    }

    const plannedObject = plannedObjectsByPath.get(filePath);

    if (!plannedObject) {
      throw new Error(`Не удалось построить план файлового объекта папки для ${filePath}.`);
    }

    let object = progressByPath.get(filePath);

    if (object) {
      object = {
        ...object,
        pointer: serializeWorkspaceObjectPointer(object),
      };
    } else {
      object = await registerWorkspaceObject({
        metadata,
        origin,
        token,
        filePath,
        inspection,
        contentType: plannedObject.contentType,
      });
      progressByPath.set(filePath, object);

      // Checkpoint публикуется сразу после подтверждённой регистрации/upload.
      // Если bridge остановится до update-index, следующий submit восстановит
      // pointer из этого exact progress и продолжит с первого незавершённого.
      await writeRunMetadata(metadataPath, {
        ...metadata,
        schemaVersion: 3,
        objectRegistrationProgress: serializeObjectRegistrationProgress(
          plannedObjects,
          progressByPath,
        ),
        objectRegistrationProgressUpdatedAt: new Date().toISOString(),
      });
    }

    const hashResult = await runGit(["hash-object", "-w", "--stdin"], {
      cwd: workspaceDirectory,
      input: object.pointer,
    });
    const pointerObjectId = hashResult.stdout.trim();
    const indexResult = await runGit(["ls-files", "-s", "--", filePath], {
      cwd: workspaceDirectory,
    });
    const mode = indexResult.stdout.match(/^([0-7]{6})\s/)?.[1] || "100644";
    await runGit(
      ["update-index", "--add", "--cacheinfo", mode, pointerObjectId, filePath],
      { cwd: workspaceDirectory },
    );
    candidateObjects.push({
      filePath: object.filePath,
      sha256: object.sha256,
      sizeBytes: object.sizeBytes,
      contentType: object.contentType,
    });
  }

  return candidateObjects;
};

const hasStagedChanges = async (workspaceDirectory) => {
  const result = await runGit(["diff", "--cached", "--name-only", "-z"], {
    cwd: workspaceDirectory,
  });
  return Boolean(result.stdout);
};

const prepareLocalCandidateSnapshot = async ({
  metadata,
  metadataPath,
  origin,
  token,
  companyEncryption,
  message,
  retainedFiles,
  preserveExistingObjects = false,
}) => {
  const workspaceDirectory = metadata.workspaceDirectory;
  const gitStatus = await getGitStatus(workspaceDirectory, metadata.objects || []);
  const initialHeadResult = await runGit(["rev-parse", "HEAD"], { cwd: workspaceDirectory });
  const hasCommittedCandidate = initialHeadResult.stdout.trim() !== metadata.baseHead;
  let candidateObjects = metadata.objects || [];

  if (gitStatus || hasCommittedCandidate) {
    // Подготовку нельзя пропускать для clean precommitted candidate: exact
    // external-object mappings принадлежат Run и должны восстановиться перед
    // draft/submit даже когда working tree уже чист.
    candidateObjects = await prepareCandidateIndex({
      metadata,
      metadataPath,
      origin,
      token,
      companyEncryption,
      retainedFiles,
      preserveExistingObjects,
    });

    if (await hasStagedChanges(workspaceDirectory)) {
      await runGit(["commit", "-m", message], { cwd: workspaceDirectory });
    }
  }

  const headResult = await runGit(["rev-parse", "HEAD"], { cwd: workspaceDirectory });
  const head = headResult.stdout.trim();
  await setSkipWorktree(
    workspaceDirectory,
    candidateObjects.map((object) => object.filePath),
    true,
  );
  const candidateMetadata = {
    ...metadata,
    schemaVersion: 3,
    objects: candidateObjects,
    candidateHead: head,
    materializedHead: head,
    objectRegistrationProgress: undefined,
    objectRegistrationProgressUpdatedAt: undefined,
  };
  await writeRunMetadata(metadataPath, candidateMetadata);

  return {
    head,
    candidateObjects,
    candidateMetadata,
  };
};

export const isHumanFacingEncryptedWorkspacePath = (filePath) => {
  const normalizedPath = String(filePath || "").replaceAll("\\", "/");
  const basename = normalizedPath.split("/").at(-1) || "";

  // README.md — обычный редактируемый материал, если пользователь или агент
  // действительно создал его. Он нужен в той же проекции для дерева файлов,
  // browser ZIP и вложений к комментариям.
  return Boolean(normalizedPath)
    && normalizedPath !== "AGENTS.md"
    && normalizedPath !== "CLAUDE.md"
    && !normalizedPath.startsWith(".trelio/")
    && basename !== ".gitkeep";
};

const getEncryptedWorkspaceFileCategory = (filePath) => {
  const rootDirectory = String(filePath || "").split("/", 1)[0];

  return ["sources", "artifacts", "derived", "work", "worklog"].includes(rootDirectory)
    ? rootDirectory
    : "other";
};

const serializeEncryptedWorkspaceBrowserFile = ({ fileId, filePath, sizeBytes, externalContentType }) => {
  const fileName = filePath.split("/").at(-1) || filePath;
  const extension = path.extname(fileName).toLowerCase();
  const safeExternalType = ENCRYPTED_WORKSPACE_BINARY_PREVIEW_TYPES.has(extension)
    && ENCRYPTED_WORKSPACE_BINARY_PREVIEW_TYPES.get(extension) === externalContentType
    ? externalContentType
    : null;
  const binaryPreviewType = safeExternalType || (
    externalContentType ? null : ENCRYPTED_WORKSPACE_BINARY_PREVIEW_TYPES.get(extension)
  );
  const textPreview = !externalContentType
    && ENCRYPTED_WORKSPACE_TEXT_PREVIEW_EXTENSIONS.has(extension);

  return {
    id: fileId,
    path: filePath,
    sizeBytes,
    category: getEncryptedWorkspaceFileCategory(filePath),
    previewable: Boolean(binaryPreviewType || textPreview),
    // Active types (HTML, SVG, JS, XML) are intentionally downgraded to
    // inert text. The browser repeats this allowlist after decryption.
    contentType: binaryPreviewType
      || (textPreview ? "text/plain; charset=utf-8" : "application/octet-stream"),
  };
};

const verifyEncryptedProjectionSource = async ({
  metadata,
  workspaceHead,
  filePath,
  expectedExternalObject,
}) => {
  const absolutePath = path.join(metadata.workspaceDirectory, filePath);

  if (expectedExternalObject) {
    const actual = await hashFile(absolutePath);

    if (
      actual.sha256 !== expectedExternalObject.sha256
      || actual.sizeBytes !== expectedExternalObject.sizeBytes
    ) {
      throw new Error(`Файловый объект папки ${filePath} изменился после подготовки candidate.`);
    }
    return actual;
  }

  const [candidateBlob, worktreeBlob] = await Promise.all([
    runGit(["rev-parse", `${workspaceHead}:${filePath}`], { cwd: metadata.workspaceDirectory }),
    runGit(["hash-object", "--", filePath], { cwd: metadata.workspaceDirectory }),
  ]);

  if (candidateBlob.stdout.trim() !== worktreeBlob.stdout.trim()) {
    throw new Error(`Файл ${filePath} изменился после подготовки candidate.`);
  }

  const fileStat = await fs.lstat(absolutePath);

  if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
    throw new Error(`Папка содержит неподдерживаемый тип файла: ${filePath}`);
  }
  return { sizeBytes: fileStat.size };
};

// Parse the immutable candidate once. Batch Git's worktree hash operation
// through stdin so Windows does not spawn Git per file or hit its argv limit.
// Git must still apply the repository's clean/EOL rules to each literal path.
const readEncryptedProjectionTree = async (workspaceDirectory, workspaceHead) => {
  const { stdout } = await runGit(["ls-tree", "-r", "-z", workspaceHead], { cwd: workspaceDirectory });
  if (stdout && !stdout.endsWith("\0")) throw new Error("Incomplete encrypted projection tree.");
  const entries = [];
  const paths = new Set();
  for (const record of stdout ? stdout.slice(0, -1).split("\0") : []) {
    const match = /^(?:100644|100755) blob ([a-f0-9]{40}(?:[a-f0-9]{24})?)\t([^\u0000-\u001f\u007f]+)$/u.exec(record);
    if (!match) throw new Error("Invalid encrypted projection tree entry.");
    const [, blobId, filePath] = match;
    // A leading quote has syntax in --stdin-paths. The candidate path policy
    // already excludes quotes and control characters on all platforms.
    if (paths.has(filePath) || filePath.includes('"')) throw new Error("Invalid encrypted projection path.");
    assertSafeDerivedManifestPath(filePath, "projection tree");
    paths.add(filePath);
    if (isHumanFacingEncryptedWorkspacePath(filePath)) entries.push({ filePath, blobId });
  }
  return entries;
};

const assertEncryptedProjectionFileType = async (workspaceDirectory, filePath) => {
  const fileStat = await fs.lstat(path.join(workspaceDirectory, filePath));
  if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
    throw new Error(`Папка содержит неподдерживаемый тип файла: ${filePath}`);
  }
};

const verifyEncryptedProjectionBatch = async (workspaceDirectory, entries) => {
  for (const { filePath } of entries) await assertEncryptedProjectionFileType(workspaceDirectory, filePath);
  if (!entries.length) return;
  const { stdout } = await runGit(["hash-object", "--stdin-paths"], {
    cwd: workspaceDirectory,
    input: entries.map(({ filePath }) => `${filePath}\n`).join(""),
  });
  const hashes = stdout.split(/\r?\n/u);
  if (hashes.pop() !== "" || hashes.length !== entries.length
    || entries.some(({ blobId }, index) => blobId !== hashes[index])) {
    throw new Error("Workspace files changed after preparing the encrypted candidate.");
  }
};

const appendFileToHandle = async ({ sourcePath, destinationHandle, position }) => {
  let outputOffset = position;

  for await (const rawChunk of createReadStream(sourcePath)) {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
    outputOffset = await writeAll(destinationHandle, chunk, outputOffset);
  }

  return outputOffset;
};

const writeBufferToHandle = async ({ buffer, destinationHandle, position }) => {
  return writeAll(destinationHandle, buffer, position);
};

/**
 * Build a transport pack whose clear index contains only random selectors and
 * ciphertext ranges. Paths, names, MIME metadata and file bytes are each
 * inside independently decryptable TRELIOE1 containers, so the browser can
 * fetch the manifest first and one selected file later.
 */
export const withEncryptedWorkspaceBrowserProjection = async ({
  metadata,
  workspaceHead,
  companyEncryption,
  temporaryPrefix,
}, handler) => {
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), `${temporaryPrefix}-`));
  const projectionPath = path.join(temporaryDirectory, "workspace-files.treliop1");

  try {
    const tree = await runGit(
      ["ls-tree", "-r", "--name-only", "-z", workspaceHead],
      { cwd: metadata.workspaceDirectory },
    );
    const filePaths = tree.stdout.split("\0")
      .filter(isHumanFacingEncryptedWorkspacePath);
    const externalObjectByPath = new Map(
      (metadata.objects || []).map((object) => [object.filePath, object]),
    );
    const encryptedFiles = [];
    const manifestFiles = [];

    for (const [fileIndex, filePath] of filePaths.entries()) {
      const expectedExternalObject = externalObjectByPath.get(filePath) || null;
      const source = await verifyEncryptedProjectionSource({
        metadata,
        workspaceHead,
        filePath,
        expectedExternalObject,
      });
      const fileId = crypto.randomUUID();
      const encryptedPath = path.join(temporaryDirectory, `file-${fileIndex}.trelioe1`);
      const manifestFile = serializeEncryptedWorkspaceBrowserFile({
        fileId,
        filePath,
        sizeBytes: source.sizeBytes,
        externalContentType: expectedExternalObject?.contentType || null,
      });
      const encrypted = await encryptFileToCompanyContainer({
        sourcePath: path.join(metadata.workspaceDirectory, filePath),
        destinationPath: encryptedPath,
        scopePublicEncryptionJwk: companyEncryption.runtime.scope.publicEncryptionJwk,
        aad: {
          companyId: companyEncryption.runtime.company.id,
          scopeId: companyEncryption.runtime.scope.id,
          scopeEpoch: companyEncryption.runtime.scope.epoch,
          entityType: "agent_workspace_browser_file",
          entityId: fileId,
          entityRevision: 1,
        },
        originalName: manifestFile.path.split("/").at(-1) || "workspace-file",
        mimeType: manifestFile.contentType,
        writerDeviceId: companyEncryption.runtime.device.id,
        signingPrivateKey: companyEncryption.device.privateKeys.signingPrivateKey,
      });

      // Recheck after the streaming encryption. A concurrent edit must never
      // produce a projection that claims the immutable candidate head while
      // carrying bytes from a newer working-tree state.
      await verifyEncryptedProjectionSource({
        metadata,
        workspaceHead,
        filePath,
        expectedExternalObject,
      });
      manifestFiles.push(manifestFile);
      encryptedFiles.push({
        id: fileId,
        kind: "content",
        encryptedPath,
        ciphertextSha256: encrypted.ciphertextSha256,
        sizeBytes: encrypted.ciphertextSizeBytes,
      });
    }

    const projectionId = crypto.randomUUID();
    const manifestFileId = crypto.randomUUID();
    const manifestPath = path.join(temporaryDirectory, "workspace-files.json");
    const encryptedManifestPath = path.join(temporaryDirectory, "workspace-files.json.trelioe1");
    const manifest = {
      schemaVersion: 1,
      kind: "agent-workspace-browser-manifest",
      projectionId,
      workspaceId: requireUuid(metadata.workspaceId, "workspace"),
      workspaceHead,
      files: manifestFiles,
    };
    await fs.writeFile(manifestPath, canonicalJson(manifest), { mode: 0o600, flag: "wx" });
    const encryptedManifest = await encryptFileToCompanyContainer({
      sourcePath: manifestPath,
      destinationPath: encryptedManifestPath,
      scopePublicEncryptionJwk: companyEncryption.runtime.scope.publicEncryptionJwk,
      aad: {
        companyId: companyEncryption.runtime.company.id,
        scopeId: companyEncryption.runtime.scope.id,
        scopeEpoch: companyEncryption.runtime.scope.epoch,
        entityType: "agent_workspace_browser_manifest",
        entityId: manifestFileId,
        entityRevision: 1,
      },
      originalName: "workspace-files.json",
      mimeType: "application/json",
      writerDeviceId: companyEncryption.runtime.device.id,
      signingPrivateKey: companyEncryption.device.privateKeys.signingPrivateKey,
    });
    const orderedFiles = [{
      id: manifestFileId,
      kind: "manifest",
      encryptedPath: encryptedManifestPath,
      ciphertextSha256: encryptedManifest.ciphertextSha256,
      sizeBytes: encryptedManifest.ciphertextSizeBytes,
    }, ...encryptedFiles];
    let payloadOffset = 0;
    const index = {
      schemaVersion: 1,
      projectionId,
      workspaceHead,
      manifestFileId,
      files: orderedFiles.map((file) => {
        const range = {
          id: file.id,
          kind: file.kind,
          offset: payloadOffset,
          sizeBytes: file.sizeBytes,
          ciphertextSha256: file.ciphertextSha256,
        };
        payloadOffset += file.sizeBytes;
        return range;
      }),
    };
    const indexBytes = Buffer.from(canonicalJson(index), "utf8");
    const indexLength = Buffer.alloc(4);
    indexLength.writeUInt32BE(indexBytes.byteLength, 0);
    const destination = await fs.open(projectionPath, "wx", 0o600);

    try {
      let outputOffset = 0;
      outputOffset = await writeBufferToHandle({
        buffer: ENCRYPTED_WORKSPACE_BROWSER_PROJECTION_MAGIC,
        destinationHandle: destination,
        position: outputOffset,
      });
      outputOffset = await writeBufferToHandle({
        buffer: indexLength,
        destinationHandle: destination,
        position: outputOffset,
      });
      outputOffset = await writeBufferToHandle({
        buffer: indexBytes,
        destinationHandle: destination,
        position: outputOffset,
      });

      for (const file of orderedFiles) {
        outputOffset = await appendFileToHandle({
          sourcePath: file.encryptedPath,
          destinationHandle: destination,
          position: outputOffset,
        });
      }
      await destination.sync();
    } finally {
      await destination.close();
    }

    const encryptedProjection = await hashFile(projectionPath);
    return await handler({
      projectionPath,
      projectionId,
      manifestFileId,
      fileCount: manifestFiles.length,
      indexSha256: crypto.createHash("sha256").update(indexBytes).digest("hex"),
      ciphertextSha256: encryptedProjection.sha256,
      ciphertextSizeBytes: encryptedProjection.sizeBytes,
    });
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
};

const withLocalCandidateBundle = async (
  { metadata, temporaryPrefix, fullSnapshot = false },
  handler,
) => {
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), `${temporaryPrefix}-`));
  const bundlePath = path.join(temporaryDirectory, "candidate.bundle");

  try {
    // The encrypted server stores an opaque dependency chain. Trusted devices
    // import its full base and deltas locally; periodic full checkpoints bound
    // recovery cost.
    await runGit(
      fullSnapshot
        ? ["bundle", "create", bundlePath, "refs/heads/trelio-candidate"]
        : [
            "bundle",
            "create",
            bundlePath,
            "refs/heads/trelio-candidate",
            `^${metadata.baseHead}`,
          ],
      { cwd: metadata.workspaceDirectory },
    );
    return await handler(bundlePath);
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
};

const resolveEncryptedWorkspaceStorage = async ({ metadata, origin, token, companyEncryption }) => {
  const cacheKey = `${metadata.runId}:${metadata.baseHead}`;
  if (companyEncryption.storageCapabilitiesKey === cacheKey) return companyEncryption.storageCapabilities;
  const capabilities = await withEncryptedWorkspaceRequestRetry(async () => validateEncryptedWorkspaceCapabilities(
    await (await request(resolveCompanyEncryptionRequestOrigin(origin, companyEncryption), token,
      `/api/agent-workspaces/runs/${metadata.runId}/encrypted-storage`)).json(), metadata));
  // Only the authenticated, validated native response selects a reusable base
  // manifest for a managed writer. This private hook grants no generic file
  // route and does not alter human parsing, crypto or deduplication semantics.
  await currentWorkspaceExecutionProfile()?.observeEncryptedWorkspaceStorage?.(capabilities, metadata);
  companyEncryption.storageCapabilitiesKey = cacheKey;
  companyEncryption.storageCapabilities = capabilities;
  return capabilities;
};

const encryptedWorkspaceBundlePlan = (storage, companyEncryption) => {
  const canUseDelta = storage.baseRevision.chainLength < ENCRYPTED_WORKSPACE_MAX_CHAIN_LENGTH
    && storage.baseRevision.scopeId === companyEncryption.runtime.scope.id
    && storage.baseRevision.scopeEpoch === companyEncryption.runtime.scope.epoch;
  return { bundleFormat: canUseDelta ? "delta" : "full", parentRevisionId: canUseDelta ? storage.baseRevision.id : null };
};

const encryptedWorkspaceCacheDirectory = (metadataPath, metadata) =>
  path.join(path.dirname(metadataPath), ".encrypted-uploads", requireUuid(metadata.runId, "run"));

const encryptedWorkspaceLocalBinding = (metadata, companyEncryption) => ({
  companyId: companyEncryption.runtime.company.id, workspaceId: metadata.workspaceId, runId: metadata.runId,
  baseHead: metadata.baseHead, scopeId: companyEncryption.runtime.scope.id,
  scopeEpoch: companyEncryption.runtime.scope.epoch, writerDeviceId: companyEncryption.runtime.device.id,
  fencingToken: Number(metadata.fencingToken),
});

const createEncryptedUploadHeartbeat = (metadata, api) => {
  let refreshedAt = Date.now();
  return async () => {
    if (Date.now() - refreshedAt < 30_000) return;
    await withRateLimitRetry(() => api(`/api/agent-workspaces/runs/${metadata.runId}/heartbeat`, { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ leaseId: metadata.leaseId, fencingToken: Number(metadata.fencingToken) }) }));
    refreshedAt = Date.now();
  };
};

export const uploadIncrementalEncryptedWorkspaceProjection = async ({
  metadata, metadataPath, origin, token, companyEncryption, workspaceHead, storage,
  transportRequest = request, retry = withEncryptedWorkspaceRequestRetry, onProgress,
}) => {
  const cacheDirectory = encryptedWorkspaceCacheDirectory(metadataPath, metadata);
  await ensurePrivateDirectory(cacheDirectory);
  const binding = encryptedWorkspaceLocalBinding(metadata, companyEncryption);
  const api = (pathname, options) => transportRequest(resolveCompanyEncryptionRequestOrigin(origin, companyEncryption), token, pathname, options);
  onProgress ??= createEncryptedUploadHeartbeat(metadata, api);
  const record = await cacheEncryptedWorkspaceRecord({ cacheDirectory,
    key: { ...binding, kind: "projection", workspaceHead }, readPrivateJsonFile, writePrivateJsonFile,
    create: async () => {
      const baseFiles = encryptedWorkspaceBundlePlan(storage, companyEncryption).bundleFormat === "delta"
        ? await readEncryptedWorkspaceBaseManifest({ capabilities: storage, metadata, companyEncryption,
          api, retry, readBoundedResponseBuffer, ensurePrivateDirectory }) : new Map();
      const { workspaceDirectory } = metadata;
      const entries = await readEncryptedProjectionTree(workspaceDirectory, workspaceHead);
      const totalFiles = entries.length;
      if (totalFiles > storage.limits.maxFiles) throw new Error("Зашифрованная папка содержит слишком много файлов.");
      const externalObjects = new Map((metadata.objects || []).map((object) => [object.filePath, object]));
      const manifestFiles = [];
      const files = [];
      reportFinishProgress("projection", { completedFiles: 0, totalFiles });
      for (let offset = 0; offset < totalFiles; offset += ENCRYPTED_WORKSPACE_PROJECTION_HASH_BATCH_SIZE) {
        const batch = entries.slice(offset, offset + ENCRYPTED_WORKSPACE_PROJECTION_HASH_BATCH_SIZE);
        const inline = batch.filter(({ filePath }) => !externalObjects.has(filePath));
        await verifyEncryptedProjectionBatch(workspaceDirectory, inline);
        const sources = new Map();
        for (const { filePath } of batch) {
          const external = externalObjects.get(filePath);
          if (external) await assertEncryptedProjectionFileType(workspaceDirectory, filePath);
          const source = external
            ? await verifyEncryptedProjectionSource({ metadata, filePath, expectedExternalObject: external })
            : await hashFile(path.join(workspaceDirectory, filePath));
          sources.set(filePath, source);
        }
        // No reference or upload is staged from a batch whose current bytes
        // no longer match the exact Git candidate after the plaintext reads.
        await verifyEncryptedProjectionBatch(workspaceDirectory, inline);
        for (const { filePath, blobId } of batch) {
          const expectedExternalObject = externalObjects.get(filePath) || null;
          const sourcePath = path.join(workspaceDirectory, filePath);
          const source = sources.get(filePath);
          if (source.sizeBytes > storage.limits.maxFileBytes) {
            throw new Error(`Файл ${filePath} превышает лимит компании ${storage.limits.maxFileBytes} байт.`);
          }
          const manifestFile = { ...serializeEncryptedWorkspaceBrowserFile({ fileId: null, filePath,
            sizeBytes: source.sizeBytes, externalContentType: expectedExternalObject?.contentType || null }),
            plaintextSha256: source.sha256 };
          const prior = baseFiles.get(filePath);
          if (prior && prior.file.plaintextSha256 === source.sha256 && prior.file.sizeBytes === source.sizeBytes
            && prior.file.contentType === manifestFile.contentType) {
            files.push(prior.reference);
            manifestFiles.push({ ...manifestFile, id: prior.file.id });
            reportFinishProgress("projection", { completedFiles: manifestFiles.length, totalFiles });
            continue;
          }
          const file = await prepareCachedEncryptedWorkspaceFile({ cacheDirectory,
            cacheKey: encryptedWorkspaceCacheKey({ ...binding, kind: "content", filePath,
              sha256: source.sha256, sizeBytes: source.sizeBytes, contentType: manifestFile.contentType }),
            sourcePath, kind: "content", metadata, companyEncryption, expectedSource: source,
            originalName: filePath.split("/").at(-1), mimeType: manifestFile.contentType,
            ensurePrivateDirectory, readPrivateJsonFile, writePrivateJsonFile });
          // Retain the post-stream candidate fence. The cipher independently
          // hashes the bytes it actually read, even if an edit was reverted.
          if (expectedExternalObject) {
            await assertEncryptedProjectionFileType(workspaceDirectory, filePath);
            await verifyEncryptedProjectionSource({ metadata, filePath, expectedExternalObject });
          } else {
            await verifyEncryptedProjectionBatch(workspaceDirectory, [{ filePath, blobId }]);
          }
          await uploadEncryptedWorkspaceFile({ file, metadata, api, retry, onProgress: async (progress) => {
            reportFinishProgress("projection", { completedFiles: manifestFiles.length, totalFiles, ...progress });
            await onProgress(progress);
          } });
          files.push({ id: file.uploadId, kind: "content", sizeBytes: file.ciphertextSizeBytes,
            ciphertextSha256: file.ciphertextSha256 });
          manifestFiles.push({ ...manifestFile, id: file.uploadId });
          reportFinishProgress("projection", { completedFiles: manifestFiles.length, totalFiles });
        }
        // Reusing opaque base references produces no upload callbacks. Still
        // service the original Run heartbeat during a large unchanged tree.
        await onProgress({ completedFiles: manifestFiles.length, totalFiles });
      }
      const { projectionId } = await cacheEncryptedWorkspaceRecord({ cacheDirectory,
        key: { ...binding, kind: "projection-id", workspaceHead }, readPrivateJsonFile, writePrivateJsonFile,
        create: async () => ({ projectionId: crypto.randomUUID() }),
      });
      const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-projection-manifest-"));
      let manifest;
      try {
        const sourcePath = path.join(directory, "manifest.json");
        const bytes = Buffer.from(canonicalJson({ schemaVersion: 1, kind: "agent-workspace-browser-manifest",
          projectionId, workspaceId: metadata.workspaceId, workspaceHead, files: manifestFiles }));
        if (bytes.length > storage.limits.maxManifestBytes) throw new Error("Манифест зашифрованной папки превышает допустимый размер.");
        await fs.writeFile(sourcePath, bytes, { flag: "wx", mode: 0o600 });
        manifest = await prepareCachedEncryptedWorkspaceFile({ cacheDirectory,
          cacheKey: encryptedWorkspaceCacheKey({ ...binding, kind: "manifest", projectionId }),
          sourcePath, kind: "manifest", metadata, companyEncryption,
          originalName: "workspace-files.json", mimeType: "application/json", ensurePrivateDirectory, readPrivateJsonFile, writePrivateJsonFile });
      } finally { await fs.rm(directory, { recursive: true, force: true }); }
      await uploadEncryptedWorkspaceFile({ file: manifest, metadata, api, retry, onProgress });
      files.unshift({ id: manifest.uploadId, kind: "manifest", sizeBytes: manifest.ciphertextSizeBytes,
        ciphertextSha256: manifest.ciphertextSha256 });
      const body = { leaseId: metadata.leaseId, fencingToken: Number(metadata.fencingToken), projectionId,
        baseHead: metadata.baseHead, workspaceHead, scopeId: binding.scopeId, scopeEpoch: binding.scopeEpoch,
        writerDeviceId: binding.writerDeviceId, manifestFileId: manifest.uploadId, files };
      return { ...body, signature: await signCompanyEncryptionRecord(companyEncryption.device.privateKeys.signingPrivateKey,
        buildEncryptedWorkspaceProjectionRecord({ ...body, ...binding })) };
    },
  });
  const result = await publishEncryptedWorkspaceRecord({ metadata, kind: "projection", api, retry,
    record: buildEncryptedWorkspaceProjectionRecord({ ...record, ...binding }), signature: record.signature,
    publish: async () => (await api(`/api/agent-workspaces/runs/${metadata.runId}/encrypted-storage/projection`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(record),
  })).json() });
  if (result.projectionId !== record.projectionId || result.workspaceHead !== workspaceHead
    || result.fileCount !== record.files.length - 1 || !["staging", "accepted"].includes(result.state)) {
    throw new Error("Trelio вернул другую encrypted browser projection.");
  }
  return result;
};

const uploadEncryptedAgentWorkspaceBrowserProjection = async (input) => {
  const storage = await resolveEncryptedWorkspaceStorage(input);
  return uploadIncrementalEncryptedWorkspaceProjection({ ...input, storage });
};

const uploadEncryptedAgentWorkspaceRevision = async ({
  metadata,
  metadataPath,
  origin,
  token,
  companyEncryption,
  bundlePath,
  workspaceHead,
  revisionKind,
  browserProjectionId = null,
  derivedArtifactsSha256 = null,
}) => {
  if (!companyEncryption) {
    throw new Error("Encrypted Workspace upload requires an unlocked company context.");
  }
  const storage = await resolveEncryptedWorkspaceStorage({ metadata, origin, token, companyEncryption });
  const binding = encryptedWorkspaceLocalBinding(metadata, companyEncryption);
  const bundlePlan = encryptedWorkspaceBundlePlan(storage, companyEncryption);
  const cacheDirectory = encryptedWorkspaceCacheDirectory(metadataPath, metadata);
  const file = await prepareCachedEncryptedWorkspaceFile({ cacheDirectory,
    // Git pack ordering/compression may change between invocations. The
    // immutable head and exact base define the content; preserve the first
    // verified ciphertext even if Git serializes that same graph differently.
    cacheKey: encryptedWorkspaceCacheKey({ ...binding, ...bundlePlan, kind: "revision", workspaceHead }),
    sourcePath: bundlePath, kind: "revision", metadata, companyEncryption,
    originalName: "workspace.bundle", mimeType: "application/vnd.git.bundle", ensurePrivateDirectory, readPrivateJsonFile, writePrivateJsonFile });
  const api = (pathname, options) => request(resolveCompanyEncryptionRequestOrigin(origin, companyEncryption), token, pathname, options);
  const progressHeartbeat = createEncryptedUploadHeartbeat(metadata, api);
  reportFinishProgress("revision");
  await uploadEncryptedWorkspaceFile({ file, metadata, api, retry: withEncryptedWorkspaceRequestRetry,
    onProgress: async (progress) => {
      reportFinishProgress("revision", progress);
      await progressHeartbeat(progress);
    } });
  const body = await cacheEncryptedWorkspaceRecord({ cacheDirectory,
    key: { ...binding, ...bundlePlan, workspaceHead, revisionKind, uploadId: file.uploadId,
      browserProjectionId, derivedArtifactsSha256 }, readPrivateJsonFile, writePrivateJsonFile,
    create: async () => {
      const record = { baseHead: metadata.baseHead, workspaceHead,
        scopeId: binding.scopeId, scopeEpoch: binding.scopeEpoch, writerDeviceId: binding.writerDeviceId,
        ciphertextSha256: file.ciphertextSha256, ciphertextSizeBytes: file.ciphertextSizeBytes,
        fencingToken: binding.fencingToken, ...bundlePlan,
        ...(browserProjectionId ? { browserProjectionId } : {}),
        ...(derivedArtifactsSha256 ? { derivedArtifactsSha256 } : {}) };
      return { ...record, leaseId: metadata.leaseId, uploadId: file.uploadId,
        signature: await signCompanyEncryptionRecord(companyEncryption.device.privateKeys.signingPrivateKey,
          buildEncryptedAgentWorkspaceRevisionRecord({ ...record, companyId: binding.companyId,
            workspaceId: binding.workspaceId, runId: binding.runId, revisionKind })) };
    },
  });
  reportFinishProgress("publishing");
  return publishEncryptedWorkspaceRecord({ metadata, kind: revisionKind, api,
    retry: withEncryptedWorkspaceRequestRetry,
    record: buildEncryptedAgentWorkspaceRevisionRecord({ ...body, ...binding, revisionKind }), signature: body.signature,
    publish: async () => (await api(
    `/api/agent-workspaces/runs/${metadata.runId}/encrypted-storage/${revisionKind === "draft" ? "draft" : "candidate"}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
  )).json() });
};

const parseEncryptedDraftRevisionDescriptor = (draft, expected) => {
  const descriptor = {
    revisionId: requireUuid(draft?.revisionId, "encrypted draft revision"),
    workspaceHead: String(draft?.head || ""),
    baseHead: String(draft?.baseHead || ""),
    scopeId: requireUuid(draft?.scopeId, "encrypted draft scope"),
    scopeEpoch: Number(draft?.scopeEpoch),
    writerDeviceId: requireUuid(draft?.writerDeviceId, "encrypted draft writer device"),
    ciphertextSha256: String(draft?.ciphertextSha256 || ""),
    ciphertextSizeBytes: Number(draft?.ciphertextSizeBytes),
    ...(draft?.bundleFormat ? { bundleFormat: draft.bundleFormat, parentRevisionId: draft.parentRevisionId ?? null } : {}),
  };

  if (
    descriptor.workspaceHead !== expected.workspaceHead
    || descriptor.baseHead !== expected.baseHead
    || descriptor.scopeId !== expected.scopeId
    || descriptor.scopeEpoch !== expected.scopeEpoch
    || descriptor.writerDeviceId !== expected.writerDeviceId
    || !/^[0-9a-f]{64}$/u.test(descriptor.ciphertextSha256)
    || !Number.isSafeInteger(descriptor.ciphertextSizeBytes)
    || descriptor.ciphertextSizeBytes <= 0
    || (descriptor.bundleFormat !== undefined && (
      !["full", "delta"].includes(descriptor.bundleFormat)
      || (descriptor.bundleFormat === "delta") !== UUID_PATTERN.test(String(descriptor.parentRevisionId || ""))
      || (descriptor.bundleFormat === "full" && descriptor.parentRevisionId !== null)
    ))
  ) {
    throw new Error("Trelio вернул metadata другого encrypted draft.");
  }
  return descriptor;
};

const parseEncryptedDraftRevisionResponseDescriptor = (response, expected) => {
  if (response.headers.get("x-trelio-materialized-source") !== "draft") return null;

  return parseEncryptedDraftRevisionDescriptor({
    revisionId: response.headers.get("x-trelio-encrypted-revision-id"),
    head: response.headers.get("x-trelio-materialized-head"),
    baseHead: response.headers.get("x-trelio-accepted-head"),
    scopeId: response.headers.get("x-trelio-scope-id"),
    scopeEpoch: response.headers.get("x-trelio-scope-epoch"),
    writerDeviceId: response.headers.get("x-trelio-writer-device-id"),
    ciphertextSha256: response.headers.get("x-trelio-ciphertext-sha256"),
    ciphertextSizeBytes: response.headers.get("x-trelio-revision-ciphertext-size") || response.headers.get("content-length"),
    bundleFormat: response.headers.get("x-trelio-bundle-format") || undefined,
    parentRevisionId: response.headers.get("x-trelio-parent-revision-id") || null,
  }, expected);
};

export const resolveReusableEncryptedDraftRevision = ({
  metadata,
  companyEncryption,
  workspaceHead,
}) => {
  const draft = metadata?.encryptedDraft;

  if (
    !draft
    || !UUID_PATTERN.test(String(draft.revisionId || ""))
    || draft.workspaceHead !== workspaceHead
    || draft.baseHead !== metadata.baseHead
    || draft.scopeId !== companyEncryption?.runtime?.scope?.id
    || Number(draft.scopeEpoch) !== companyEncryption?.runtime?.scope?.epoch
    || draft.writerDeviceId !== companyEncryption?.runtime?.device?.id
    || !/^[0-9a-f]{64}$/u.test(String(draft.ciphertextSha256 || ""))
    || !Number.isSafeInteger(Number(draft.ciphertextSizeBytes))
    || Number(draft.ciphertextSizeBytes) <= 0
    || (draft.bundleFormat !== undefined && (
      !["full", "delta"].includes(draft.bundleFormat)
      || (draft.bundleFormat === "delta") !== UUID_PATTERN.test(String(draft.parentRevisionId || ""))
      || (draft.bundleFormat === "full" && draft.parentRevisionId !== null)
    ))
  ) {
    return null;
  }

  return {
    ...draft,
    ciphertextSizeBytes: Number(draft.ciphertextSizeBytes),
  };
};

export const shouldFallbackFromEncryptedDraftPromotion = (error) => (
  error instanceof TrelioApiError
  && error.code === "ENCRYPTED_DRAFT_CHANGED"
);

const promoteEncryptedAgentWorkspaceDraft = async ({
  metadata,
  metadataPath,
  origin,
  token,
  companyEncryption,
  draft,
  browserProjectionId,
  derivedArtifactsSha256,
}) => {
  const manifest = buildEncryptedAgentWorkspaceRevisionRecord({
    companyId: companyEncryption.runtime.company.id,
    workspaceId: requireUuid(metadata.workspaceId, "workspace"),
    runId: requireUuid(metadata.runId, "run"),
    revisionKind: "accepted",
    baseHead: metadata.baseHead,
    workspaceHead: draft.workspaceHead,
    scopeId: draft.scopeId,
    scopeEpoch: draft.scopeEpoch,
    writerDeviceId: draft.writerDeviceId,
    ciphertextSha256: draft.ciphertextSha256,
    ciphertextSizeBytes: draft.ciphertextSizeBytes,
    ...(draft.bundleFormat ? { bundleFormat: draft.bundleFormat, parentRevisionId: draft.parentRevisionId } : {}),
    fencingToken: Number(metadata.fencingToken),
    browserProjectionId,
    derivedArtifactsSha256,
  });
  const { signature } = await cacheEncryptedWorkspaceRecord({
    cacheDirectory: encryptedWorkspaceCacheDirectory(metadataPath, metadata),
    key: { purpose: "draft-promotion", sourceDraftRevisionId: draft.revisionId, manifest },
    readPrivateJsonFile, writePrivateJsonFile,
    create: async () => ({ signature: await signCompanyEncryptionRecord(
      companyEncryption.device.privateKeys.signingPrivateKey, manifest) }),
  });

  const publish = async () => {
    const response = await request(
      resolveCompanyEncryptionRequestOrigin(origin, companyEncryption),
      token,
      `/api/agent-workspaces/runs/${metadata.runId}/encrypted-candidate-from-draft`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          leaseId: metadata.leaseId,
          fencingToken: Number(metadata.fencingToken),
          sourceDraftRevisionId: draft.revisionId,
          baseHead: metadata.baseHead,
          workspaceHead: draft.workspaceHead,
          scopeId: draft.scopeId,
          scopeEpoch: draft.scopeEpoch,
          writerDeviceId: draft.writerDeviceId,
          ciphertextSha256: draft.ciphertextSha256,
          ciphertextSizeBytes: draft.ciphertextSizeBytes,
          ...(draft.bundleFormat ? { bundleFormat: draft.bundleFormat, parentRevisionId: draft.parentRevisionId } : {}),
          signature,
          browserProjectionId,
          derivedArtifactsSha256,
        }),
      },
    );
    return response.json();
  };
  await resolveEncryptedWorkspaceStorage({ metadata, origin, token, companyEncryption });
  return publishEncryptedWorkspaceRecord({ metadata, kind: "accepted", record: manifest, signature,
    api: (pathname, options) => request(resolveCompanyEncryptionRequestOrigin(origin, companyEncryption), token, pathname, options),
    retry: withEncryptedWorkspaceTransport, publish,
  });
};

const saveRunDraftSnapshot = async ({
  metadata,
  metadataPath,
  origin,
  token,
  companyEncryption,
  message,
  requireChangedHead = false,
  localDraftRecovery,
}) => {
  // Даже draft без файловых изменений должен получить свежую lease перед
  // blocker checkpoint. В этом случае baseHead уже является полным
  // переносимым состоянием и пустой Git bundle не создаётся.
  await heartbeat();
  const prepared = await prepareLocalCandidateSnapshot({
    metadata,
    metadataPath,
    origin,
    token,
    companyEncryption,
    message,
    retainedFiles: localDraftRecovery?.expectedFiles,
    preserveExistingObjects: Boolean(localDraftRecovery),
  });
  if (localDraftRecovery) {
    await assertRetainedCandidateBytes(metadata.workspaceDirectory, localDraftRecovery.anchorHead,
      prepared.head, localDraftRecovery.expectedFiles);
  }

  // Ordinary autosave checkpoints describe new coherent work, not another
  // timestamp beside the same server tree. A blocker is different: it may
  // legitimately refresh the lease and attach a human question to the exact
  // draft that was already uploaded by the preceding autosave.
  if (
    requireChangedHead
    && prepared.head === (metadata.draftHead || metadata.baseHead)
  ) {
    throw new Error("После предыдущего draft checkpoint нет новых изменений.");
  }

  if (prepared.head === metadata.baseHead) {
    const draftMetadata = {
      ...prepared.candidateMetadata,
      draftHead: metadata.baseHead,
      encryptedDraft: undefined,
      draftSavedAt: new Date().toISOString(),
    };
    await writeRunMetadata(metadataPath, draftMetadata);
    return { draftHead: metadata.baseHead, metadata: draftMetadata };
  }

  await heartbeat();
  const storage = companyEncryption
    ? await resolveEncryptedWorkspaceStorage({ metadata, origin, token, companyEncryption }) : null;
  const result = await withLocalCandidateBundle(
    {
      metadata: prepared.candidateMetadata,
      temporaryPrefix: "trelio-draft",
      fullSnapshot: Boolean(companyEncryption) && encryptedWorkspaceBundlePlan(storage, companyEncryption).bundleFormat === "full",
    },
    async (bundlePath) => {
      if (companyEncryption) {
        return uploadEncryptedAgentWorkspaceRevision({
          metadata: prepared.candidateMetadata,
          metadataPath,
          origin,
          token,
          companyEncryption,
          bundlePath,
          workspaceHead: prepared.head,
          revisionKind: "draft",
        });
      }
      const bundleStat = await fs.stat(bundlePath);
      const response = await requestWithRateLimitRetry({ origin, token,
        pathname: `/api/agent-workspaces/runs/${metadata.runId}/draft`, rejectedBeforeExecutionOnly: true,
        createOptions: () => ({
          method: "POST",
          duplex: "half",
          headers: {
            "content-type": "application/vnd.git.bundle",
            "content-length": String(bundleStat.size),
            "x-trelio-lease-id": metadata.leaseId,
            "x-trelio-fencing-token": String(metadata.fencingToken),
          },
          body: createReadStream(bundlePath),
        }),
      });
      return response.json();
    },
  );

  if (
    result?.draft?.head !== prepared.head
    || result?.run?.draftHead !== prepared.head
  ) {
    throw new Error("Trelio вернул draft head, который не совпадает с локальным snapshot.");
  }

  const encryptedDraft = companyEncryption
    ? parseEncryptedDraftRevisionDescriptor(result.draft, {
        workspaceHead: prepared.head,
        baseHead: metadata.baseHead,
        scopeId: companyEncryption.runtime.scope.id,
        scopeEpoch: companyEncryption.runtime.scope.epoch,
        writerDeviceId: companyEncryption.runtime.device.id,
      })
    : undefined;

  const draftMetadata = {
    ...prepared.candidateMetadata,
    draftHead: prepared.head,
    encryptedDraft,
    draftSavedAt: result.run.draftUpdatedAt || new Date().toISOString(),
  };
  await writeRunMetadata(metadataPath, draftMetadata);
  return { draftHead: prepared.head, metadata: draftMetadata };
};

const assertRetainedCandidateBytes = async (workspaceDirectory, previousHead, head, expectedFiles) => {
  const delta = (await runGit(["diff", "--no-renames", "--name-only", "-z", previousHead, head, "--"],
    { cwd: workspaceDirectory })).stdout.split("\0").filter(Boolean);
  if (delta.length !== expectedFiles.size || delta.some(filePath => !expectedFiles.has(filePath))) {
    throw new Error("The final Git tree differs from the retained task files.");
  }
  for (const filePath of delta) {
    const entry = await readGitTreeEntry(workspaceDirectory, head, filePath);
    if (entry?.objectType !== "blob" || entry.mode !== "100644") {
      throw new Error("The retained task candidate contains an unexpected Git entry.");
    }
    const actual = await readAcceptedWorkspaceBlob({ workspaceDirectory, blobId: entry.objectId }, async stream => {
      const digest = crypto.createHash("sha256");
      let bytes = 0;
      for await (const chunk of stream) {
        bytes += chunk.length;
        if (bytes > 64 * 1024) throw new Error("The retained task candidate exceeded the read bound.");
        digest.update(chunk);
      }
      return digest.digest("hex");
    });
    if (actual !== expectedFiles.get(filePath)) {
      throw new Error("The final Git tree differs from the retained task files.");
    }
  }
};

const submit = async (options, checkpointHead, retainedTaskHandoff, portableFinish) => withRun(async ({
  metadata,
  metadataPath,
  origin,
  workspaceOrigin,
  token,
  companyEncryption,
}) => {
  await heartbeat();
  let expectedRetainedFiles;
  if (retainedTaskHandoff) {
    // The historical save exists only on the managed encrypted route. Until
    // the immutable Git result has been checked, this path may read storage
    // limits but must not upload objects, a browser projection or a revision.
    if (!companyEncryption) throw new Error("Retained task handoff requires the original encrypted route.");
    const snapshot = await loadExactWorkspaceRun({ origin: workspaceOrigin, token, workspaceId: metadata.workspaceId,
      runId: metadata.runId, companyEncryption });
    if (snapshot.run.status !== "running" || snapshot.run.leaseId !== metadata.leaseId
      || snapshot.run.fencingToken !== metadata.fencingToken || snapshot.run.baseHead !== metadata.baseHead
      || snapshot.run.draftHead !== retainedTaskHandoff.draftHead || snapshot.run.candidateHead) {
      throw new Error("The retained task Run changed before submission.");
    }
    expectedRetainedFiles = (await verifyRetainedAssistantHandoff({ metadata, checkpoint: snapshot.latestCheckpoint,
      proof: retainedTaskHandoff })).expectedFiles;
  }
  let prepared;
  if (portableFinish) {
    const snapshot = await loadExactWorkspaceRun({ origin: workspaceOrigin, token, workspaceId: metadata.workspaceId,
      runId: metadata.runId, companyEncryption });
    await assertPortableAssistantFinish({ metadata, snapshot, receipt: portableFinish, status: "running" });
    // The recorded head, existing object mappings and accepted-base CAS
    // come from the original draft. No local edits can be staged or
    // registered as objects by this continuation.
    prepared = { head: portableFinish.draftHead, candidateMetadata: metadata };
  } else {
    prepared = await prepareLocalCandidateSnapshot({
      metadata, metadataPath, origin: workspaceOrigin, token, companyEncryption,
      message: String(options.message || "Подготовить результат Agent Run"),
      retainedFiles: expectedRetainedFiles,
    });
  }
  const head = prepared.head;
  if (expectedRetainedFiles) {
    await assertRetainedCandidateBytes(metadata.workspaceDirectory, retainedTaskHandoff.draftHead, head, expectedRetainedFiles);
  }

  if (checkpointHead && head !== checkpointHead) {
    // A changed file still belongs to the working copy. Do not publish a
    // candidate that differs from the final tree confirmed by the handoff.
    throw new Error("Файлы Agent Run изменились после сохранения handoff.");
  }
  if (head === metadata.baseHead) {
    throw new Error("В папке нет изменений для отправки.");
  }

  let submissionMetadata = prepared.candidateMetadata;
  let browserProjectionId = null;
  let encryptedDerivedArtifactInventory = null;
  let encryptedDerivedArtifactManifests = [];
  let encryptedContextWarning = null;

  if (companyEncryption) {
    encryptedContextWarning = await readEncryptedWorkspaceContextWarning(
      metadata.workspaceDirectory, metadata.baseHead, head,
    );
    const preparedDerivedArtifacts = await prepareEncryptedDerivedArtifactInventory({
      metadata: submissionMetadata,
      companyEncryption,
      workspaceHead: head,
    });
    encryptedDerivedArtifactInventory = preparedDerivedArtifacts.inventory;
    encryptedDerivedArtifactManifests = preparedDerivedArtifacts.manifests;
    submissionMetadata = {
      ...submissionMetadata,
      encryptedDerivedArtifacts: encryptedDerivedArtifactInventory,
    };
    // Persist the exact randomized ciphertext before the first network write.
    // A restarted bridge can then replay the payload batch byte-for-byte
    // instead of colliding with an already stored entity revision.
    await writeRunMetadata(metadataPath, submissionMetadata);
    await heartbeat();
    reportFinishProgress("derived");
    await stageEncryptedDerivedArtifactInventory({
      metadata: submissionMetadata,
      origin,
      token,
      companyEncryption,
      inventory: encryptedDerivedArtifactInventory,
    });

    const reusableProjection = submissionMetadata.browserProjection?.workspaceHead === head
      && UUID_PATTERN.test(String(submissionMetadata.browserProjection?.projectionId || ""))
      ? submissionMetadata.browserProjection
      : null;
    reportFinishProgress("projection");
    const projection = reusableProjection || await uploadEncryptedAgentWorkspaceBrowserProjection({
      metadata: submissionMetadata,
      metadataPath,
      origin: workspaceOrigin,
      token,
      companyEncryption,
      workspaceHead: head,
    });

    browserProjectionId = projection.projectionId;
    submissionMetadata = {
      ...submissionMetadata,
      browserProjection: {
        projectionId: projection.projectionId,
        workspaceHead: head,
        fileCount: Number(projection.fileCount),
        stagedAt: reusableProjection?.stagedAt || new Date().toISOString(),
      },
    };
    // The projection is already an immutable server object. Persist its
    // opaque id before candidate upload so a network failure can retry the
    // signed revision without creating another copy of the same file pack.
    await writeRunMetadata(metadataPath, submissionMetadata);
  }

  await heartbeat();
  if (companyEncryption) {
    const storage = await resolveEncryptedWorkspaceStorage({ metadata: submissionMetadata,
      origin: workspaceOrigin, token, companyEncryption });
    const reusableDraft = resolveReusableEncryptedDraftRevision({
      metadata: submissionMetadata,
      companyEncryption,
      workspaceHead: head,
    });
    const uploadFullEncryptedCandidate = () => withLocalCandidateBundle(
      {
        metadata: submissionMetadata,
        temporaryPrefix: "trelio-candidate",
        fullSnapshot: encryptedWorkspaceBundlePlan(storage, companyEncryption).bundleFormat === "full",
      },
      (bundlePath) => uploadEncryptedAgentWorkspaceRevision({
        metadata: submissionMetadata,
        metadataPath,
        origin: workspaceOrigin,
        token,
        companyEncryption,
        bundlePath,
        workspaceHead: head,
        revisionKind: "accepted",
        browserProjectionId,
        derivedArtifactsSha256: encryptedDerivedArtifactInventory.derivedArtifactsSha256,
      }),
    );
    reportFinishProgress("revision");
    let result;
    let promotedDraft = false;

    try {
      if (reusableDraft) {
        // The full encrypted Git snapshot is already immutable server state.
        // Only a fresh accepted manifest is needed to bind the current fence
        // and browser projection; no second ciphertext upload is performed.
        try {
          result = await promoteEncryptedAgentWorkspaceDraft({
            metadata: submissionMetadata,
            metadataPath,
            origin: workspaceOrigin,
            token,
            companyEncryption,
            draft: reusableDraft,
            browserProjectionId,
            derivedArtifactsSha256: encryptedDerivedArtifactInventory.derivedArtifactsSha256,
          });
          promotedDraft = true;
        } catch (error) {
          if (!shouldFallbackFromEncryptedDraftPromotion(error)) {
            throw error;
          }
          // Server state is authoritative. A stale local opaque descriptor is
          // safe to discard because no bytes were accepted by this endpoint;
          // rebuild the ordinary full candidate under the same Run/fence.
          result = await uploadFullEncryptedCandidate();
        }
      } else {
        result = await uploadFullEncryptedCandidate();
      }
    } finally {
      // An accepted head becomes part of the locally searchable company
      // projection. Signal every MCP host even when the response is lost: the
      // server accepts only an exact retry while this content-free marker
      // prevents neighboring chats from serving the old head.
      await signalCompanyContextMirrorMutation({
        origin,
        companyId: companyEncryption.runtime.company.id,
      });
    }

    if (result.run.status !== "accepted") {
      throw new Error(`Trelio вернул неожиданный статус Agent Run: ${result.run.status}.`);
    }
    await writeRunMetadata(metadataPath, {
      ...submissionMetadata,
      schemaVersion: 3,
      candidateHead: head,
      terminalStatus: "accepted",
      finishRecovery: undefined,
      terminalAt: result.run.acceptedAt || new Date().toISOString(),
      lastUsedAt: new Date().toISOString(),
      cleanupEligibleAfterDays: workspaceRootRetentionDays({ rootDirectory: path.dirname(metadataPath), metadata }, await readLocalSettings()),
      encryptedDerivedArtifacts: undefined,
    });
    // A terminal, confirmed Run no longer needs resumable ciphertext. Failed
    // submissions keep this exact cache intact for a later process restart.
    await fs.rm(encryptedWorkspaceCacheDirectory(metadataPath, metadata), { recursive: true, force: true });
    process.stdout.write(
      promotedDraft
        ? "Зашифрованный draft принят без повторной отправки полного snapshot.\n"
        : "Зашифрованный результат записан в папку в Трелио.\n",
    );
    if (encryptedContextWarning) {
      process.stdout.write(`Предупреждение: ${encryptedContextWarning}\n`);
    }
    if (encryptedDerivedArtifactManifests.length > 0) {
      process.stdout.write("Производные артефакты для проверки человеком:\n");
      for (const [index, manifest] of encryptedDerivedArtifactManifests.entries()) {
        const artifact = encryptedDerivedArtifactInventory.artifacts[index];
        process.stdout.write(
          `- ${artifact.id}: ${manifest.sourcePath} -> ${manifest.artifactPath} (${artifact.verificationStatus})\n`,
        );
      }
    }
    return;
  }

  await withLocalCandidateBundle(
    {
      metadata: submissionMetadata,
      temporaryPrefix: "trelio-candidate",
      fullSnapshot: false,
    },
    async (bundlePath) => {
      const bundleStat = await fs.stat(bundlePath);
      const response = await requestWithRateLimitRetry({
        origin: workspaceOrigin, token,
        pathname: `/api/agent-workspaces/runs/${metadata.runId}/candidate`,
        rejectedBeforeExecutionOnly: true,
        createOptions: () => ({
          method: "POST",
          duplex: "half",
          headers: {
            "content-type": "application/vnd.git.bundle",
            "content-length": String(bundleStat.size),
            "x-trelio-lease-id": metadata.leaseId,
            "x-trelio-fencing-token": String(metadata.fencingToken),
          },
          body: createReadStream(bundlePath),
        }),
      });
      const result = await response.json();
      if (result.run.status !== "accepted") {
        throw new Error(`Trelio вернул неожиданный статус Agent Run: ${result.run.status}.`);
      }
      // Accepted Run остаётся на месте для проверки результата. Cleanup увидит
      // terminal mark, но удалит root только после server-confirmed retention.
      await writeRunMetadata(metadataPath, {
        ...prepared.candidateMetadata,
        schemaVersion: 3,
        candidateHead: head,
        terminalStatus: "accepted",
        finishRecovery: undefined,
        terminalAt: result.run.acceptedAt || new Date().toISOString(),
        lastUsedAt: new Date().toISOString(),
        cleanupEligibleAfterDays: workspaceRootRetentionDays({ rootDirectory: path.dirname(metadataPath), metadata }, await readLocalSettings()),
      });
      process.stdout.write("Результат записан в папку в Трелио.\n");
      process.stdout.write("Статус: принят автоматически.\n");
      process.stdout.write("Проверки структуры, безопасности и актуальности базовой версии пройдены.\n");
      for (const warning of result.validation?.warnings ?? []) {
        process.stdout.write(`Предупреждение: ${warning}\n`);
      }
      if (result.taskStatusTransition?.state === "applied") {
        process.stdout.write(
          `Статус задачи: ${result.taskStatusTransition.fromStatusName} -> `
          + `${result.taskStatusTransition.toStatusName}.\n`,
        );
      } else if (result.taskStatusTransition?.state === "unchanged") {
        process.stdout.write(
          `Статус задачи не изменён: ${result.taskStatusTransition.currentStatusName}.\n`,
        );
      } else if (result.taskStatusTransition?.state === "blocked") {
        process.stdout.write(
          `Статус задачи не изменён: ${result.taskStatusTransition.reason}.\n`,
        );
      } else if (result.taskStatusTransition?.state === "pending") {
        process.stdout.write(
          `Смена статуса задачи отложена: ${result.taskStatusTransition.reason}.\n`,
        );
      } else if (result.taskStatusTransition?.state === "skipped") {
        process.stdout.write(
          `Статус задачи оставлен без изменений: ${result.taskStatusTransition.reason}.\n`,
        );
      }
      if (result.projection?.status === "pending_reconciliation") {
        process.stdout.write("Git-проекция будет восстановлена фоновым reconciliation; повторять submit не нужно.\n");
      }
    },
  );
});

const submitWithMergeRecovery = async (options, checkpointHead, retainedTaskHandoff) => {
  try { return await submit(options, checkpointHead, retainedTaskHandoff); } catch (error) {
    // Only an explicit native CAS refusal establishes non-publication. A
    // timeout/lost response may already be accepted and stays read-back-only.
    if (!retainedTaskHandoff && error instanceof TrelioApiError && error.statusCode === 409 && error.code === "WORKSPACE_OUTDATED") {
      await preserveOutdatedWorkspaceRun(options);
    }
    throw error;
  }
};

const writeAgentSecretFile = async (target, bytes) => {
  try {
    await fs.writeFile(target, bytes, { flag: "wx", mode: 0o600 });
    if (process.platform !== "win32") await fs.chmod(target, 0o600);
    await assertPrivatePathKind(target, "file");
  } finally {
    bytes.fill(0);
  }
};

const materializeAgentSecretFiles = async (directory, values, fileKeys) => {
  const bundle = { ...values };
  for (const [index, key] of fileKeys.entries()) {
    const { name, bytes } = decodeAgentSecretFileValue(values[key]);
    const filePath = path.join(directory, `file-${index + 1}`);
    await writeAgentSecretFile(filePath, bytes);
    bundle[key] = { name, path: filePath };
  }
  return bundle;
};

const spawnSecretCommand = async ({
  commandArguments,
  deliveryMode,
  environmentVariable,
  environmentVariables,
  secretValue,
  secretValues,
  fileKeys = [],
  multiToolSkillOwner,
}) => {
  const [logicalExecutable, ...logicalArgs] = commandArguments;
  // Codex/Claude plugins ship the bridge as this module and do not promise a
  // global `trelio-workspace` binary in PATH. Keep the grant bound to the
  // narrow logical executable, but resolve that reserved token only to this
  // already-loaded bridge source. Besides making the documented Node fallback
  // work for secret checkout, this prevents a caller-controlled PATH entry
  // from replacing the bridge after the server has approved the grant.
  const executable = logicalExecutable === "trelio-workspace"
    ? process.execPath
    : logicalExecutable;
  const args = logicalExecutable === "trelio-workspace"
    ? [BRIDGE_ENTRYPOINT_PATH, ...logicalArgs]
    : logicalArgs;
  const { TRELIO_MULTITOOL_SKILL_OWNER: _chatOwner, ...childEnvironment } = process.env;
  let temporaryDirectory = null;
  let childStdin = "inherit";
  let grantedEnvironment = {};
  let grantedStdin = null;

  if (deliveryMode === "env") {
    if (environmentVariables && secretValues) {
      for (const [fieldKey, variableName] of Object.entries(environmentVariables)) {
        if (typeof secretValues[fieldKey] !== "string") {
          throw new Error("Сервер не вернул значение для одного из env-полей checkout.");
        }
        childEnvironment[variableName] = secretValues[fieldKey];
        grantedEnvironment[variableName] = secretValues[fieldKey];
      }
    } else {
      if (!environmentVariable || typeof secretValue !== "string") {
        throw new Error("Сервер не указал переменную окружения для env checkout.");
      }
      childEnvironment[environmentVariable] = secretValue;
      grantedEnvironment = { [environmentVariable]: secretValue };
    }
  } else if (deliveryMode === "stdin") {
    childStdin = "pipe";
    grantedStdin = secretValue;
  } else if (deliveryMode === "file") {
    temporaryDirectory = path.join(await fs.realpath(os.tmpdir()), `trelio-secret-${crypto.randomUUID()}`);
    const secretFilePath = path.join(temporaryDirectory, "value");
    try {
      // The parent ACL must already be private before writing any file on
      // Windows. On POSIX this preserves the existing 0700 / 0600 contract.
      await ensurePrivateDirectory(temporaryDirectory);
      if (fileKeys.length === 1 && Object.keys(secretValues).length === 1) {
        const { bytes } = decodeAgentSecretFileValue(secretValues[fileKeys[0]]);
        await writeAgentSecretFile(secretFilePath, bytes);
      } else if (fileKeys.length) {
        const bundle = await materializeAgentSecretFiles(temporaryDirectory, secretValues, fileKeys);
        await writePrivateJsonFile(secretFilePath, bundle);
      } else {
        await writeAgentSecretFile(secretFilePath, Buffer.from(secretValue, "utf8"));
      }
    } catch (error) {
      await fs.rm(temporaryDirectory, { recursive: true, force: true });
      throw error;
    }
    // Фиксированное имя не содержит название секрета и позволяет инструменту
    // прочитать файл без подстановки plaintext в argv или shell history.
    childEnvironment.TRELIO_SECRET_FILE = secretFilePath;
    grantedEnvironment = { TRELIO_SECRET_FILE: secretFilePath };
  } else {
    throw new Error(`Неизвестный delivery mode: ${deliveryMode}`);
  }

  try {
    if (logicalExecutable === "trelio-workspace") {
      const parsed = parseArguments(logicalArgs);
      if (parsed.command === "skill" && parsed.positional[0] === "run") {
        // Do not re-enter the bridge through inherited process.env: the skill
        // host intentionally strips ambient variables before the signed child
        // starts. Keep the already-consumed one-use value in this process and
        // hand it explicitly to exactly one live-resolved runtime invocation.
        // This also covers file/stdin delivery without a forgeable marker env.
        const origin = normalizeOrigin(parsed.options.origin || DEFAULT_ORIGIN);
        await skillCommand(origin, parsed.options, parsed.positional, {
          grantedEnvironment,
          grantedStdin,
          multiToolSkillOwner,
        });
        return;
      }
    }

    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(executable, args, {
        cwd: process.cwd(),
        env: childEnvironment,
        shell: false,
        stdio: [childStdin, "inherit", "inherit"],
      });

      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (signal) {
          reject(new Error(`Локальная команда остановлена сигналом ${signal}.`));
          return;
        }
        resolve(code ?? 1);
      });

      if (deliveryMode === "stdin") {
        child.stdin.end(secretValue);
      }
    });

    if (exitCode !== 0) {
      throw new Error(`Локальная команда завершилась с кодом ${exitCode}.`);
    }
  } finally {
    // Значение не логируем и не сохраняем в workspace. В file mode удаляем
    // весь отдельный private temp directory независимо от результата команды.
    if (temporaryDirectory) {
      await fs.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }
};

const readSecretInput = async (fileOption) => {
  if (fileOption) {
    const filePath = path.resolve(String(fileOption));
    const stat = await fs.stat(filePath);
    if (!stat.isFile() || stat.size < 1 || stat.size > 64 * 1024) {
      throw new Error("Файл секрета должен содержать от 1 до 65536 байт.");
    }
    return fs.readFile(filePath, "utf8");
  }

  if (process.stdin.isTTY) {
    throw new Error("Передайте значение через stdin или --file. Не указывайте секрет в аргументах команды.");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > 64 * 1024) throw new Error("Значение секрета превышает 65536 байт.");
    chunks.push(bytes);
  }
  const value = Buffer.concat(chunks).toString("utf8");
  if (!value) throw new Error("Значение секрета не может быть пустым.");
  return value;
};

const AGENT_SECRET_FIELD_KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/u;
const AGENT_SECRET_MAX_FIELD_COUNT = 50;
const AGENT_SECRET_FIELDS_JSON_FORMAT = "fields-json";
const AGENT_SECRET_FIELD_TYPES = new Set([
  "username",
  "password",
  "token",
  "text",
  "key",
  "certificate",
  "totp",
  "file",
]);

const normalizeAgentSecretBridgeFields = (rawFields) => {
  if (
    !Array.isArray(rawFields)
    || rawFields.length < 1
    || rawFields.length > AGENT_SECRET_MAX_FIELD_COUNT
  ) {
    throw new Error("Trelio вернул некорректную схему полей Agent Secret.");
  }

  const seenKeys = new Set();
  return rawFields.map((rawField) => {
    const field = rawField && typeof rawField === "object" ? rawField : {};
    if (
      !AGENT_SECRET_FIELD_KEY_PATTERN.test(field.key || "")
      || seenKeys.has(field.key)
      || !AGENT_SECRET_FIELD_TYPES.has(field.type)
      || typeof field.required !== "boolean"
    ) {
      throw new Error("Trelio вернул некорректную схему полей Agent Secret.");
    }
    seenKeys.add(field.key);
    return {
      key: field.key,
      type: field.type,
      required: field.required,
    };
  });
};

const fetchAgentSecretWriteContext = async ({
  requestOrigin,
  token,
  secretId,
  runId,
}) => {
  const response = await request(
    requestOrigin,
    token,
    `/api/agent-secrets/secrets/${secretId}/bridge-write-context?runId=${encodeURIComponent(runId)}`,
  );
  const context = await response.json();
  if (
    context.secretId !== secretId
    || !["trelio", "company_e2ee"].includes(context.storageMode)
    || !UUID_PATTERN.test(context.companyId || "")
    || !UUID_PATTERN.test(context.companyMemberId || "")
    || !Number.isSafeInteger(context.currentVersion)
    || context.currentVersion < 0
    || (
      context.storageMode === "company_e2ee"
      && context.encryptionState !== "encrypted"
    )
    || (
      context.storageMode === "trelio"
      && context.encryptionState !== undefined
      && context.encryptionState !== "plain"
    )
  ) {
    throw new Error("Trelio вернул некорректный контекст записи Agent Secret.");
  }
  return {
    ...context,
    fields: normalizeAgentSecretBridgeFields(context.fields),
  };
};

export const buildCompleteAgentSecretValues = ({ valuePayload, context }) => {
  const fields = context.fields;
  const allowedKeys = new Set(fields.map((field) => field.key));
  const values = Object.create(null);
  if (valuePayload.value !== undefined) {
    if (fields.length !== 1) {
      throw new Error("Для многополевого Agent Secret обязателен --format fields-json.");
    }
    values[fields[0].key] = valuePayload.value;
  }
  for (const [key, value] of Object.entries(valuePayload.values || {})) {
    if (!allowedKeys.has(key)) throw new Error(`Поле Agent Secret «${key}» отсутствует в схеме Trelio.`);
    if (value === null || value === "") delete values[key];
    else values[key] = value;
  }
  for (const field of fields) {
    if (field.required && typeof values[field.key] !== "string") {
      throw new Error(`Обязательное поле Agent Secret «${field.key}» не задано.`);
    }
    if (field.type === "totp" && typeof values[field.key] === "string") {
      parseAgentSecretTotpValue(values[field.key]);
    }
  }
  if (Object.keys(values).length === 0) {
    throw new Error("Новая версия Agent Secret должна содержать хотя бы одно поле.");
  }
  return values;
};

/**
 * Build one complete signed E2EE version in process memory.
 *
 * Encrypted companies intentionally do not support partial server-side merge:
 * the server has no company key. Every rotation therefore seals the complete
 * current field set and binds it to the stable secret id plus next CAS version.
 */
export const buildCompanyE2eeAgentSecretWrite = async ({
  context,
  valuePayload,
  companyEncryption,
}) => {
  if (
    context.storageMode !== "company_e2ee"
    || context.encryptionState !== "encrypted"
    || !companyEncryption
    || companyEncryption.runtime?.state !== "encrypted"
    || companyEncryption.runtime?.accessState !== "ready"
    || companyEncryption.runtime?.company?.id !== context.companyId
    || !companyEncryption.runtime?.scope?.publicEncryptionJwk
    || !UUID_PATTERN.test(companyEncryption.runtime?.scope?.id || "")
    || !Number.isSafeInteger(companyEncryption.runtime?.scope?.epoch)
    || companyEncryption.runtime.scope.epoch < 1
    || !UUID_PATTERN.test(companyEncryption.runtime?.device?.id || "")
    || !companyEncryption.device?.privateKeys?.signingPrivateKey
  ) {
    throw new Error("Agent Secret не совпадает с открытым E2EE-контекстом компании.");
  }

  const values = buildCompleteAgentSecretValues({ valuePayload, context });
  const fieldKeys = context.fields
    .map((field) => field.key)
    .filter((key) => typeof values[key] === "string");
  const nextVersion = context.currentVersion + 1;
  const entityType = "agent_secret.value";
  const encrypted = await encryptCompanyPayload({
    payload: {
      suite: COMPANY_ENCRYPTION_SUITE,
      version: 1,
      source: {
        kind: "agent_secret_value",
        secretId: context.secretId,
        version: nextVersion,
      },
      values: {
        // Spread converts the parser's deliberately null-prototype map into a
        // canonical JSON object accepted by the shared E2EE codec.
        values_json: { ...values },
      },
    },
    scopePublicEncryptionJwk: companyEncryption.runtime.scope.publicEncryptionJwk,
    aad: {
      companyId: context.companyId,
      scopeId: companyEncryption.runtime.scope.id,
      scopeEpoch: companyEncryption.runtime.scope.epoch,
      entityType,
      entityId: context.secretId,
      entityRevision: nextVersion,
      purpose: "content",
    },
  });
  const payload = {
    ...encrypted,
    scopeId: companyEncryption.runtime.scope.id,
    scopeEpoch: companyEncryption.runtime.scope.epoch,
    entityType,
    entityId: context.secretId,
    entityRevision: nextVersion,
    writerDeviceId: companyEncryption.runtime.device.id,
  };
  payload.signature = await signCompanyEncryptionRecord(
    companyEncryption.device.privateKeys.signingPrivateKey,
    buildAgentEncryptedPayloadSignatureRecord(payload),
  );

  return {
    contentProtection: "company_e2ee_v1",
    values: buildCompanyEncryptedJsonMarker(context.secretId, "values_json"),
    fieldKeys,
    encryptedPayloads: [payload],
    expectedCurrentVersion: context.currentVersion,
  };
};

/**
 * Convert protected stdin/file bytes into the exact server payload for
 * `secret set` without guessing from their contents.
 *
 * JSON auto-detection is intentionally forbidden: an ordinary one-field
 * secret may itself be a JSON document, and silently reinterpreting it as a
 * named-field bundle would rotate a different logical value. The explicit
 * format flag keeps legacy scalar writes byte-for-byte compatible while still
 * allowing one atomic multi-field write.
 */
export const parseAgentSecretSetInput = (input, formatOption) => {
  if (formatOption === undefined) {
    return { value: input };
  }

  if (Array.isArray(formatOption) || formatOption !== AGENT_SECRET_FIELDS_JSON_FORMAT) {
    throw new Error(
      "Параметр --format поддерживает только `fields-json`; без параметра ввод сохраняется как одно строковое значение.",
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(input);
  } catch {
    // Не включаем parser message или исходные bytes: оба могут содержать
    // фрагмент plaintext секрета и не должны попасть в stderr/tool log.
    throw new Error("Ввод Agent Secret в формате `fields-json` должен быть корректным JSON-объектом.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Ввод Agent Secret в формате `fields-json` должен быть JSON-объектом именованных полей.");
  }

  const entries = Object.entries(parsed);
  if (entries.length < 1 || entries.length > AGENT_SECRET_MAX_FIELD_COUNT) {
    throw new Error("JSON-объект Agent Secret должен содержать от 1 до 50 именованных полей.");
  }

  // Null-prototype не позволяет специальному ключу вроде `__proto__`
  // изменить локальный объект до server-side schema validation.
  const values = Object.create(null);
  for (const [rawKey, fieldValue] of entries) {
    const key = rawKey.trim().toLowerCase();
    if (!AGENT_SECRET_FIELD_KEY_PATTERN.test(key)) {
      throw new Error("JSON-объект Agent Secret содержит некорректный ключ поля.");
    }
    if (Object.hasOwn(values, key)) {
      throw new Error("JSON-объект Agent Secret содержит повторяющийся ключ поля.");
    }
    if (fieldValue !== null && typeof fieldValue !== "string") {
      throw new Error("Значение каждого поля Agent Secret должно быть строкой или null.");
    }
    values[key] = fieldValue;
  }

  return { values };
};

const setSecretValue = async (options, positional) => withRun(async ({
  metadata,
  origin,
  workspaceOrigin,
  token,
  companyEncryption,
}) => {
  if (positional[0] !== "set") {
    throw new Error("Поддерживаются `secret set` и `secret exec`.");
  }
  const secretId = requireUuid(options.secret, "secret");

  // Проверяем plugin до чтения одноразового stdin. Тогда upgrade-required
  // может передать ещё не потреблённый pipe exact новому bridge в той же
  // задаче, не сохраняя secret value на диск или в process arguments.
  await ensureBridgeCompatibility(origin, token);
  if (!metadata.runId) {
    throw new Error("Текущая папка не содержит активный Trelio Agent Run.");
  }
  const context = await fetchAgentSecretWriteContext({
    requestOrigin: workspaceOrigin,
    token,
    secretId,
    runId: metadata.runId,
  });
  // Fail before reading one-shot stdin/file when routing and the locally
  // opened company key disagree. Loading the credential cannot help repair a
  // stale or malformed E2EE context and would only widen its memory lifetime.
  if ((context.storageMode === "company_e2ee") !== Boolean(companyEncryption)) {
    throw new Error("Agent Secret не совпадает с открытым E2EE-контекстом компании.");
  }
  const input = await readSecretInput(options.file);
  const valuePayload = parseAgentSecretSetInput(input, options.format);
  const protectedValue = context.storageMode === "company_e2ee"
    ? await buildCompanyE2eeAgentSecretWrite({
      context,
      valuePayload,
      companyEncryption,
    })
    : valuePayload;
  const response = await request(workspaceOrigin, token, `/api/agent-secrets/secrets/${secretId}/value-from-bridge`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ runId: metadata.runId, ...protectedValue }),
  });
  await response.json();
  process.stdout.write(
    context.storageMode === "company_e2ee"
      ? "Значение локально зашифровано ключом компании и сохранено новой версией.\n"
      : "Значение секрета зашифровано и сохранено новой версией.\n",
  );
});

const AGENT_SECRET_TOTP_MAX_VALUE_LENGTH = 4096;
const AGENT_SECRET_TOTP_MAX_PERIOD_SECONDS = 86_400;

const decodeAgentSecretBase32 = (rawValue) => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const normalized = rawValue.toUpperCase().replace(/=+$/u, "").replace(/[\s-]/gu, "");
  if (!normalized || /[^A-Z2-7]/u.test(normalized)) {
    throw new Error("TOTP seed имеет некорректную Base32-кодировку.");
  }
  let bits = "";
  for (const character of normalized) bits += alphabet.indexOf(character).toString(2).padStart(5, "0");
  const bytes = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) {
    bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  }
  return Buffer.from(bytes);
};

const readSingleAgentSecretTotpParameter = (uri, name) => {
  const values = uri.searchParams.getAll(name);
  if (values.length > 1) {
    throw new Error(`Параметр ${name} в TOTP-ссылке должен встречаться не более одного раза.`);
  }
  return values[0] ?? null;
};

export const parseAgentSecretTotpValue = (rawValue) => {
  const value = rawValue.trim();
  if (!value || value.length > AGENT_SECRET_TOTP_MAX_VALUE_LENGTH) {
    throw new Error("Значение TOTP пустое или слишком длинное.");
  }

  let encodedSecret = value;
  let algorithm = "sha1";
  let digits = 6;
  let periodSeconds = 30;

  if (/^otpauth:\/\//iu.test(value)) {
    let uri;
    try {
      uri = new URL(value);
    } catch {
      throw new Error("TOTP-ссылка имеет некорректный формат.");
    }
    if (
      uri.protocol.toLowerCase() !== "otpauth:"
      || uri.hostname.toLowerCase() !== "totp"
      || uri.username
      || uri.password
      || uri.port
      || uri.hash
    ) {
      throw new Error("TOTP-ссылка должна использовать формат otpauth://totp.");
    }

    const secretParameter = readSingleAgentSecretTotpParameter(uri, "secret");
    if (!secretParameter) throw new Error("TOTP-ссылка должна содержать один параметр secret.");
    encodedSecret = secretParameter;

    const algorithmParameter = readSingleAgentSecretTotpParameter(uri, "algorithm");
    if (algorithmParameter) {
      const normalizedAlgorithm = algorithmParameter.toLowerCase();
      if (!["sha1", "sha256", "sha512"].includes(normalizedAlgorithm)) {
        throw new Error("TOTP поддерживает только SHA1, SHA256 или SHA512.");
      }
      algorithm = normalizedAlgorithm;
    }

    const digitsParameter = readSingleAgentSecretTotpParameter(uri, "digits");
    if (digitsParameter !== null) {
      if (digitsParameter !== "6" && digitsParameter !== "8") {
        throw new Error("TOTP поддерживает только коды из 6 или 8 цифр.");
      }
      digits = Number(digitsParameter);
    }

    const periodParameter = readSingleAgentSecretTotpParameter(uri, "period");
    if (periodParameter !== null) {
      if (!/^\d+$/u.test(periodParameter)) {
        throw new Error("Период TOTP должен быть целым числом секунд.");
      }
      const parsedPeriod = Number(periodParameter);
      if (
        !Number.isSafeInteger(parsedPeriod)
        || parsedPeriod < 1
        || parsedPeriod > AGENT_SECRET_TOTP_MAX_PERIOD_SECONDS
      ) {
        throw new Error(`Период TOTP должен быть от 1 до ${AGENT_SECRET_TOTP_MAX_PERIOD_SECONDS} секунд.`);
      }
      periodSeconds = parsedPeriod;
    }
  }

  return {
    secret: decodeAgentSecretBase32(encodedSecret),
    algorithm,
    digits,
    periodSeconds,
  };
};

// Для company E2EE одноразовый код вычисляется после локального открытия
// ciphertext. Raw Base32 сохраняет legacy defaults, а otpauth-ссылка переносит
// алгоритм, длину и период; исходное значение сервер не получает.
export const deriveAgentSecretTotp = (value, nowMs = Date.now()) => {
  const config = parseAgentSecretTotpValue(value);
  const counter = Math.floor(nowMs / (config.periodSeconds * 1000));
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac(config.algorithm, config.secret).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24)
    | (digest[offset + 1] << 16)
    | (digest[offset + 2] << 8)
    | digest[offset + 3];
  const divisor = 10 ** config.digits;
  return String(binary % divisor).padStart(config.digits, "0");
};

/**
 * Open one ACL-gated Agent Secret ciphertext and return only fields explicitly
 * bound to the consumed grant. The full plaintext bundle exists only in this
 * process and is never written to the bridge config or Workspace.
 */
export const openCompanyE2eeAgentSecretCheckout = async ({
  payload,
  companyEncryption,
  nowMs = Date.now(),
}) => {
  const encryptedPayload = payload?.encryptedPayload;
  const scope = companyEncryption?.runtime?.scope;
  const marker = payload?.values?.$trelioE2ee;
  if (
    payload?.storageMode !== "company_e2ee"
    || !UUID_PATTERN.test(payload.secretId || "")
    || !UUID_PATTERN.test(payload.companyId || "")
    || !UUID_PATTERN.test(payload.companyMemberId || "")
    || !Number.isSafeInteger(payload.secretVersion)
    || payload.secretVersion < 1
    || !Array.isArray(payload.fieldKeys)
    || !Array.isArray(payload.fields)
    || !companyEncryption
    || companyEncryption.runtime?.state !== "encrypted"
    || companyEncryption.runtime?.accessState !== "ready"
    || companyEncryption.runtime?.company?.id !== payload.companyId
    || !companyEncryption.scopePrivateEncryptionKey?.privateKey
    || !companyEncryption.scopePrivateEncryptionKey?.privateJwk
    || !scope
    || !encryptedPayload
    || marker?.v !== 1
    || marker?.id !== payload.secretId
    || marker?.field !== "values_json"
  ) {
    throw new Error("Trelio вернул некорректный E2EE checkout Agent Secret.");
  }

  const fields = normalizeAgentSecretBridgeFields(payload.fields);
  const fieldKeys = payload.fieldKeys.map((value) => String(value));
  const fieldByKey = new Map(fields.map((field) => [field.key, field]));
  const hasWriterIdentity = UUID_PATTERN.test(encryptedPayload.writerIdentityId || "");
  const hasWriterDevice = UUID_PATTERN.test(encryptedPayload.writerDeviceId || "");
  const hasExactWriter = (
    hasWriterIdentity
    && (encryptedPayload.writerDeviceId === null || encryptedPayload.writerDeviceId === undefined)
  ) || (
    hasWriterDevice
    && (encryptedPayload.writerIdentityId === null || encryptedPayload.writerIdentityId === undefined)
  );
  if (
    fieldKeys.length < 1
    || fieldKeys.length > AGENT_SECRET_MAX_FIELD_COUNT
    || new Set(fieldKeys).size !== fieldKeys.length
    || fieldKeys.some((key) => !AGENT_SECRET_FIELD_KEY_PATTERN.test(key) || !fieldByKey.has(key))
    || fields.some((field) => !fieldKeys.includes(field.key))
    || encryptedPayload.suite !== COMPANY_ENCRYPTION_SUITE
    || encryptedPayload.schemaVersion !== 1
    || encryptedPayload.scopeId !== scope.id
    || encryptedPayload.scopeEpoch !== scope.epoch
    || encryptedPayload.entityType !== "agent_secret.value"
    || encryptedPayload.entityId !== payload.secretId
    || encryptedPayload.entityRevision !== payload.secretVersion
    // A version may be published either by the unlocked browser or by a paired
    // bridge. The server has already verified the matching signature; locally
    // we still require exactly one bounded provenance identity and reject an
    // ambiguous/missing writer before opening ciphertext.
    || !hasExactWriter
    || typeof encryptedPayload.signature !== "string"
    || encryptedPayload.signature.length === 0
    || encryptedPayload.aad?.suite !== COMPANY_ENCRYPTION_SUITE
    || encryptedPayload.aad?.companyId !== payload.companyId
    || encryptedPayload.aad?.scopeId !== scope.id
    || encryptedPayload.aad?.scopeEpoch !== scope.epoch
    || encryptedPayload.aad?.entityType !== "agent_secret.value"
    || encryptedPayload.aad?.entityId !== payload.secretId
    || encryptedPayload.aad?.entityRevision !== payload.secretVersion
    || encryptedPayload.aad?.schemaVersion !== 1
    || encryptedPayload.aad?.purpose !== "content"
  ) {
    throw new Error("E2EE payload Agent Secret не совпадает с consumed grant.");
  }

  const opened = await decryptCompanyPayload({
    encryptedPayload,
    scopePrivateKey: companyEncryption.scopePrivateEncryptionKey?.privateKey,
    scopePrivateJwk: companyEncryption.scopePrivateEncryptionKey?.privateJwk,
  });
  const rawValues = opened?.values?.values_json;
  if (
    !hasExactJsonKeys(opened, ["source", "suite", "values", "version"])
    || opened.suite !== COMPANY_ENCRYPTION_SUITE
    || opened.version !== 1
    || !hasExactJsonKeys(opened.source, ["kind", "secretId", "version"])
    || opened.source.kind !== "agent_secret_value"
    || opened.source.secretId !== payload.secretId
    || opened.source.version !== payload.secretVersion
    || !hasExactJsonKeys(opened.values, ["values_json"])
    || !rawValues
    || typeof rawValues !== "object"
    || Array.isArray(rawValues)
    || Object.keys(rawValues).length > AGENT_SECRET_MAX_FIELD_COUNT
    || Object.entries(rawValues).some(([key, value]) => (
      !AGENT_SECRET_FIELD_KEY_PATTERN.test(key) || typeof value !== "string"
    ))
  ) {
    throw new Error("Расшифрованный Agent Secret не соответствует payload contract.");
  }

  const values = Object.create(null);
  for (const fieldKey of fieldKeys) {
    const value = rawValues[fieldKey];
    if (typeof value !== "string") {
      throw new Error("Agent Secret ciphertext не содержит поле consumed grant.");
    }
    values[fieldKey] = fieldByKey.get(fieldKey).type === "totp"
      ? deriveAgentSecretTotp(value, nowMs)
      : value;
  }
  return values;
};

const resolveCheckoutSecretValues = async (payload, companyEncryption) => {
  if (payload.storageMode === "company_e2ee") {
    return openCompanyE2eeAgentSecretCheckout({ payload, companyEncryption });
  }
  if (
    (payload.storageMode !== undefined && payload.storageMode !== "trelio")
    || companyEncryption
  ) {
    throw new Error("Trelio вернул checkout с неподдерживаемым storage mode.");
  }

  const rawValues = typeof payload.value === "string"
    && (!payload.values || typeof payload.values !== "object" || Array.isArray(payload.values))
    ? { value: payload.value }
    : payload.values;
  if (
    !rawValues
    || typeof rawValues !== "object"
    || Array.isArray(rawValues)
    || Object.entries(rawValues).some(([key, value]) => (
      !AGENT_SECRET_FIELD_KEY_PATTERN.test(key) || typeof value !== "string"
    ))
  ) {
    throw new Error("Trelio вернул некорректный набор полей Agent Secret.");
  }
  return rawValues;
};

const executeSecretCheckout = async (options, positional, multiToolSkillOwner) => withRun(async ({
  metadata,
  workspaceOrigin,
  token,
  companyEncryption,
}) => {
  if (positional[0] !== "exec") {
    throw new Error("Поддерживается команда `trelio-workspace secret exec --grant UUID -- COMMAND [ARGS...]`.");
  }

  const grantId = requireUuid(options.grant, "grant");
  const commandArguments = positional.slice(1);

  if (commandArguments.length === 0) {
    throw new Error("После `--` укажите локальную программу и её аргументы.");
  }

  if (!metadata.runId) {
    throw new Error("Текущая папка не содержит активный Trelio Agent Run.");
  }
  const profile=currentWorkspaceExecutionProfile();
  if(profile?.kind==='digital_assistant'){
    if(typeof profile.authorizePrivateSkillCheckout!=='function')denyWorkspaceExecutionProfile();
    const binding=await profile.authorizePrivateSkillCheckout({grantId,runId:metadata.runId,commandArguments});
    const query=new URLSearchParams({runId:metadata.runId,purpose:'signed_skill'});
    const before=await (await request(workspaceOrigin,token,
      `/api/agent-secrets/checkout-grants/${grantId}/browser-fill-context?${query}`)).json();
    const expectedKeys=['grantId','runId','secretId','secretVersion','storageMode','deliveryMode','executable','fieldKeys','environmentVariable','expiresAt'];
    if(!hasExactJsonKeys(before,expectedKeys) || before.grantId!==grantId || before.runId!==metadata.runId
      || !UUID_PATTERN.test(before.secretId??'') || !Number.isSafeInteger(before.secretVersion) || before.secretVersion<1
      || !['trelio','company_e2ee'].includes(before.storageMode)
      || before.storageMode==='company_e2ee' && !companyEncryption || before.deliveryMode!=='env' || before.executable!=='trelio-workspace'
      || before.environmentVariable!==binding.environmentVariable || !Array.isArray(before.fieldKeys)
      || before.fieldKeys.length!==1 || before.fieldKeys[0]!==binding.fieldKey
      || !Number.isFinite(Date.parse(before.expiresAt)) || Date.parse(before.expiresAt)<=Date.now())
      throw Object.assign(new Error('Private setup binding changed.'),{code:'ASSISTANT_SECRET_SKILL_COMMAND_DENIED'});
    const parsed=parseArguments(commandArguments.slice(1));
    if(commandArguments[0]!=='trelio-workspace' || parsed.command!=='skill' || parsed.positional[0]!=='run')
      denyWorkspaceExecutionProfile();
    let attempted=false;
    // Signed public packages use the native control-plane resolver. The Run's
    // ciphertext origin is selected independently; never send its origin as a
    // new skill identity or borrow another credential after a failed request.
    await skillCommand(normalizeOrigin(metadata.origin),parsed.options,parsed.positional,{privateSecretSetup:{
      ...binding,async prepareEnvironment(){
        if(attempted)denyWorkspaceExecutionProfile();attempted=true;
        await profile.authorizePrivateSkillCheckout({grantId,runId:metadata.runId,commandArguments});
        const response=await request(workspaceOrigin,token,`/api/agent-secrets/checkout-grants/${grantId}/consume`,{
          method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({runId:metadata.runId,purpose:'signed_skill'}),
        });
        const payload=await response.json();
        if(['grantId','runId','secretId','secretVersion','storageMode','deliveryMode','executable','environmentVariable']
          .some(key=>payload[key]!==before[key]) || JSON.stringify(payload.fieldKeys)!==JSON.stringify(before.fieldKeys)
          || payload.environmentVariables!==null)throw Object.assign(new Error('Private setup binding changed.'),{code:'ASSISTANT_SECRET_SKILL_COMMAND_DENIED'});
        const values=await resolveCheckoutSecretValues(payload,payload.storageMode==='company_e2ee'?companyEncryption:null),value=values[binding.fieldKey];
        if(typeof value!=='string' || !value.length || Buffer.byteLength(value)>65536 || value.includes('\0'))
          throw Object.assign(new Error('Private setup value is unavailable.'),{code:'ASSISTANT_SECRET_SKILL_COMMAND_DENIED'});
        await profile.authorizePrivateSkillCheckout({grantId,runId:metadata.runId,commandArguments});
        return {[binding.environmentVariable]:value};
      },
    }});
    return;
  }

  // A signed account gets its complete current field set from its own
  // resolver. A generic caller-selected checkout could omit the configured
  // destination fields, so do not spend a grant on this selector.
  if (commandArguments[0] === "trelio-workspace") {
    const parsed = parseArguments(commandArguments.slice(1));
    if (parsed.command === "skill" && parsed.positional[0] === "run"
      && splitSkillSecretAccountArguments(parsed.positional.slice(1))) {
      throw Object.assign(new Error("Run the signed Secret account directly."), {code:"SKILL_SECRET_ACCOUNT_UNAVAILABLE"});
    }
  }

  // Endpoint атомарно учитывает текущее использование grant. Обычные Agent
  // Secrets остаются one-use; installation-managed grant может быть
  // time-bound только по server policy. Ответ в любом случае живёт лишь в
  // памяти этого bridge process и не печатается, не пишется в metadata и не
  // передаётся MCP.
  const response = await request(workspaceOrigin, token, `/api/agent-secrets/checkout-grants/${grantId}/consume`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-trelio-agent-secret-file": "v1" },
    // runId берётся только из materialized `.trelio-run.json`. Backend сверяет
    // его с grant и повторно проверяет активную lease в atomic consume.
    body: JSON.stringify({ runId: metadata.runId }),
  });
  const payload = await response.json();

  if (payload.executable !== commandArguments[0]) {
    throw new Error("Локальная программа не совпадает с executable, закреплённым в checkout grant.");
  }

  if (payload.runId !== metadata.runId) {
    throw new Error("Checkout grant принадлежит другому Trelio Agent Run.");
  }

  const secretValues = await resolveCheckoutSecretValues(payload, companyEncryption);
  const fileKeys = payload.fileKeys ?? [];
  if (!Array.isArray(fileKeys) || new Set(fileKeys).size !== fileKeys.length
    || fileKeys.some(key => !Object.hasOwn(secretValues, key))
    || (fileKeys.length && payload.deliveryMode !== "file")) {
    throw new Error("Trelio вернул некорректный транспорт файла Agent Secret.");
  }
  const secretValue = typeof payload.value === "string"
    ? payload.value
    : payload.fieldKeys?.length === 1 && typeof secretValues[payload.fieldKeys[0]] === "string"
      ? secretValues[payload.fieldKeys[0]]
      : JSON.stringify(secretValues);
  if (typeof secretValue !== "string") {
    throw new Error("Trelio вернул некорректный набор полей Agent Secret.");
  }

  await spawnSecretCommand({
    commandArguments,
    deliveryMode: payload.deliveryMode,
    environmentVariable: payload.environmentVariable,
    environmentVariables: payload.environmentVariables,
    secretValue,
    secretValues,
    fileKeys,
    multiToolSkillOwner,
  });
});

// The endpoint accepts the same outcome idempotently for the exact grant.
// Freeze the body once; this boundary never includes checkout or browser fill.
const reportSecretBrowserFillOutcome = async ({
  origin,
  token,
  grantId,
  runId,
  outcome,
  reasonCode,
}) => {
  const body = JSON.stringify({ runId, outcome, ...(reasonCode ? { reasonCode } : {}) });
  return withSafeBridgeTransport(signal => requestExactBridgeJson(
    origin, token, `/api/agent-secrets/checkout-grants/${grantId}/browser-fill-outcome`, {
      method: "POST", headers: { "content-type": "application/json" }, body, signal,
      consume: response => readBridgeResponseBody(response, () => response.json()),
    },
  ), { receipt: true });
};

// The boundary owner supplies a fixed stage. Unknown errors retain "unknown";
// their prose, causes, URL, selectors, grant and secret never become evidence.
// Annotation does not consume a grant, alter retry policy or replay a setter.
export const withBrowserFailureStage = async (stage, action) => {
  try { return await action(); }
  catch (error) {
    if (!readDiagnosticDetail(error)) rememberDiagnosticDetail(error, {
      kind: "browser", stage, reason: error instanceof SecretBrowserFillError ? error.reasonCode : "unknown",
    });
    throw error;
  }
};

const privateBrowserTargetHeaders = { "x-trelio-agent-secret-private-browser-target": "v1" };

const prepareSecretBrowserFillAction = async (options, positional, onPreflightPhase, {
  metadata,
  workspaceOrigin,
  token,
  companyEncryption,
}) => {
  if (positional[0] !== "browser-fill") {
    throw new Error("Поддерживается команда `trelio-workspace secret browser-fill --grant UUID --target HTTPS_URL`.");
  }
  const grantId = requireUuid(options.grant, "grant");
  const targetUrl = options.target === undefined ? undefined : String(options.target);
  if (Array.isArray(options.target) || targetUrl === "") {
    throw new Error("Для browser-fill требуется один exact --target HTTPS_URL.");
  }
  if (!metadata.runId) {
    throw new Error("Текущая папка не содержит активный Trelio Agent Run.");
  }

  const profile=currentWorkspaceExecutionProfile();
  if(profile && typeof profile.resolveSecretBrowserStorage!=='function')denyWorkspaceExecutionProfile();
  const browserStorage=profile ? await profile.resolveSecretBrowserStorage({configDirectory:CONFIG_DIRECTORY,grantId,runId:metadata.runId})
    : {directory:path.join(SECRET_BROWSER_DIRECTORY,'native'),profileDirectory:SECRET_BROWSER_PROFILE_DIRECTORY};
  const browserMode = normalizeSecretBrowserMode(options.browser);
  // The owned managed browser has a separate signed frame binding. Ordinary
  // bridge calls without a URL are accepted solely for native private targets.
  const privateTarget = !profile && browserMode === "embedded" && targetUrl === undefined;
  if (browserStorage.observed ? targetUrl !== undefined || options.browser !== undefined : !privateTarget && targetUrl === undefined) {
    throw new Error("Browser-fill target does not match the protected browser profile.");
  }
  onPreflightPhase("grant_context");
  let browserContext;
  // GET не содержит value/ciphertext, не claim-ит grant и безопасен для
  // bounded transport retry. Runtime обязан проверить собственную изолированную
  // browser-сессию до необратимого consume одноразового grant.
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const contextResponse = await withBrowserFailureStage("context", () => request(workspaceOrigin, token,
        `/api/agent-secrets/checkout-grants/${grantId}/browser-fill-context?runId=${metadata.runId}`,
        privateTarget ? { headers: privateBrowserTargetHeaders } : undefined));
      browserContext = await withBrowserFailureStage("context", () => contextResponse.json());
      if (browserContext.grantId !== grantId || browserContext.runId !== metadata.runId) {
        throw rememberDiagnosticDetail(new SecretBrowserFillError("Browser context принадлежит другому grant или Run."),
          { kind: "browser", stage: "context", reason: "adapter_error" });
      }
      break;
    } catch (error) {
      if (!isRetryableBrowserOutcomeError(error) || attempt === 3) throw error;
      await wait(250 * attempt);
    }
  }
  const browserSession = await withBrowserFailureStage("preflight", () => prepareSecretBrowserSession({
    context: browserContext,
    targetUrl,
    mode: browserMode,
    directory: browserStorage.directory,
    profileDirectory: browserStorage.profileDirectory,
    prepareManaged: browserStorage.prepareManaged,
    ensurePrivateDirectory,
    onPreflightPhase,
  }));
  // The native grant context attests an own personal card independently of
  // Workspace encryption. Company cards keep the fail-closed E2EE decoder.
  const ownKeyringCard = profile?.kind === 'digital_assistant' && browserContext.holder === 'assistant';
  return { browserSession, browserContext, companyEncryption, workspaceOrigin, token, grantId, runId: metadata.runId, ownKeyringCard, privateTarget };
};

const executeSecretBrowserFill = async (options, positional) => {
  // The inner deadline is exclusively value-free. Await its successful
  // completion before there is any path to atomically spend the grant.
  const { browserSession, browserContext, companyEncryption, workspaceOrigin, token, grantId, runId, ownKeyringCard, privateTarget } =
    await withSecretBrowserPreflight((onPreflightPhase) => withRun((context) =>
      prepareSecretBrowserFillAction(options, positional, onPreflightPhase, context)));
  try {
    // Plaintext появляется только в памяти bridge после atomic consume. Target
    // URL не доверяется: helper повторно сравнит его с закреплённым origin.
    const response = await withBrowserFailureStage("consume", () => request(workspaceOrigin, token, `/api/agent-secrets/checkout-grants/${grantId}/consume`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(privateTarget ? privateBrowserTargetHeaders : {}) },
      body: JSON.stringify({ runId }),
    }));
    const payload = await withBrowserFailureStage("consume", () => response.json());
    if (
      payload.runId !== runId
      || payload.deliveryMode !== "browser"
      || payload.executable !== "trelio-workspace"
      || typeof payload.targetOrigin !== "string"
      || !/^[0-9a-f]{64}$/u.test(payload.targetUrlSha256 || "")
      || !Array.isArray(payload.browserSteps)
      || payload.browserSteps.length === 0
    ) {
      throw rememberDiagnosticDetail(new Error("Trelio вернул некорректный browser-fill grant."),
        { kind: "browser", stage: "consume", reason: "unknown" });
    }

    // The automatic fallback is a separate browser profile. Surface metadata
    // must be visible to the agent so a successful fill is never mistaken for
    // authorization of the original hidden Codex tab.
    process.stdout.write(`Автоматически подставляю Agent Secret на ${payload.targetOrigin}; browser=${browserSession.surface}${browserSession.application ? ", application=" + browserSession.application : ""}${browserSession.background ? ", profile=background" : ""}${browserSession.fallbackReason ? ", fallback=" + browserSession.fallbackReason : ""}.\n`);

    let localResult = null;
    let outcomeReported = false;
    try {
      await withBrowserFailureStage("binding", () => {
        assertBrowserFillBindingUnchanged(browserContext, payload);
        if (ownKeyringCard && payload.storageMode !== 'trelio') {
          throw new SecretBrowserFillError('The personal browser grant changed its storage mode.');
        }
      });
      const secretValues = await withBrowserFailureStage("decrypt", () =>
        resolveCheckoutSecretValues(payload, ownKeyringCard ? null : companyEncryption));
      // The prepared session already owns the checked URL, fields and
      // profile. Delivery supplies only the values from the one-use grant.
      const result = await withBrowserFailureStage("fill", () => browserSession.fill({ secretValues }));
      localResult = result;

      await reportSecretBrowserFillOutcome({
        origin: workspaceOrigin,
        token,
        grantId,
        runId,
        outcome: result.outcome,
        reasonCode: result.reasonCode,
      });
      outcomeReported = true;
      if (result.outcome !== "succeeded") {
        const reasonCode = result.reasonCode || "adapter_error";
        throw rememberDiagnosticDetail(new SecretBrowserFillError(
          `Trelio Secret Browser не выполнил автоматическую подстановку значения (${reasonCode}).`,
          reasonCode,
        ), { kind: "browser", stage: "fill", reason: reasonCode });
      }
      process.stdout.write("Секрет автоматически вставлен в exact поле; plaintext агенту не возвращался.\n");
      if (browserSession.surface === "chrome" && result.postSubmit) {
        const state = result.postSubmit.state;
        if (state === "bound_controls_visible") {
          process.stdout.write("После submit все закреплённые поля и кнопка входа по-прежнему видимы в Chrome. Вход не подтверждён; перед новой попыткой проверьте ответ портала.\n");
        } else if (state === "bound_controls_missing" || state === "navigation_observed" || state === "other_origin") {
          process.stdout.write(`После submit состояние страницы изменилось (${state}). Это не доказывает успешный вход; проверьте авторизацию в том же Chrome-профиле.\n`);
        } else if (state === "unknown") {
          process.stdout.write("Состояние страницы после submit определить не удалось; результат входа остаётся неизвестным.\n");
        }
      }
      if (browserSession.background) {
        const continuation = describeBackgroundSecretBrowserContinuation(browserSession);
        process.stdout.write("Подстановка выполнена в отдельном фоновом Chrome-профиле; результат входа следует проверить там. Исходная embedded-вкладка Codex остаётся в своём прежнем состоянии.\n");
        if (continuation) process.stdout.write(`${continuation}\n`);
      }
    } catch (error) {
      // Локальный результат уже мог наступить, а потерялся только ответ audit
      // endpoint. В таком случае нельзя записывать противоречивый outcome.
      if (localResult && !outcomeReported) {
        throw rememberDiagnosticDetail(new Error(
          "Browser fill завершился локально, но безопасный audit outcome подтвердить не удалось. Не повторяйте операцию автоматически.",
          { cause: error },
        ), { kind: "browser", stage: "outcome", reason: "unknown" });
      }
      if (localResult && outcomeReported) throw error;
      const reasonCode = error instanceof SecretBrowserFillError
        ? error.reasonCode
        : "adapter_error";
      let outcomeError = null;
      try {
        await reportSecretBrowserFillOutcome({
          origin: workspaceOrigin,
          token,
          grantId,
          runId,
          outcome: "failed",
          reasonCode,
        });
      } catch (reportError) {
        outcomeError = reportError;
      }
      if (outcomeError) {
        throw rememberDiagnosticDetail(new Error(
          "Browser fill завершился ошибкой, а безопасный audit outcome подтвердить не удалось.",
          { cause: new AggregateError([error, outcomeError]) },
        ), { kind: "browser", stage: "outcome", reason: "unknown" });
      }
      throw error;
    }
  } finally {
    // Даже потерянный consume response закрывает prepared native handle. Нельзя
    // повторять checkout: сервер уже мог потратить одноразовый grant.
    await withBrowserFailureStage("close", () => browserSession.close());
  }
};

const calculateDirectoryBytes = async (directory) => {
  let totalBytes = 0;
  const entries = await fs.readdir(directory, { withFileTypes: true });

  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);

    if (entry.isSymbolicLink()) {
      totalBytes += (await fs.lstat(entryPath)).size;
    } else if (entry.isDirectory()) {
      totalBytes += await calculateDirectoryBytes(entryPath);
    } else if (entry.isFile()) {
      totalBytes += (await fs.lstat(entryPath)).size;
    }
  }

  return totalBytes;
};

const discoverDefaultRunRoots = async () => {
  const roots = [];
  let workspaceEntries = [];

  try {
    workspaceEntries = await fs.readdir(LEGACY_DEFAULT_WORKSPACES_DIRECTORY, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") {
      return roots;
    }
    throw error;
  }

  for (const workspaceEntry of workspaceEntries) {
    if (!workspaceEntry.isDirectory() || !UUID_PATTERN.test(workspaceEntry.name)) {
      continue;
    }

    const workspaceDirectory = path.join(LEGACY_DEFAULT_WORKSPACES_DIRECTORY, workspaceEntry.name);
    if (await readOptionalRunMetadata(workspaceDirectory)) {
      roots.push(workspaceDirectory);
    }
    const runEntries = await fs.readdir(workspaceDirectory, { withFileTypes: true });

    for (const runEntry of runEntries) {
      if (runEntry.isDirectory() && UUID_PATTERN.test(runEntry.name)) {
        roots.push(path.join(workspaceDirectory, runEntry.name));
      }
    }
  }

  return roots;
};

const readLocalCleanupRoot = async (rootDirectory) => {
  const rootStat = await fs.lstat(rootDirectory);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return null;
  const metadata = await readOptionalRunMetadata(rootDirectory);
  if (!metadata
    || !UUID_PATTERN.test(String(metadata.workspaceId || ""))
    || !UUID_PATTERN.test(String(metadata.runId || ""))
    || !sameLocalPath(metadata.workspaceDirectory || "", path.join(rootDirectory, "workspace"))) return null;
  return { rootDirectory, metadata };
};

const discoverRegisteredRunRoots = async () => {
  const registeredRoots = await readRunRegistry({ includeRetained: true });
  const registeredRootSet = new Set(registeredRoots.map((item) => path.resolve(item)));
  const roots = [...new Set([
    ...registeredRoots,
    ...(await discoverDefaultRunRoots()),
  ].map((item) => path.resolve(item)))];
  const discovered = [];
  const missingRegisteredRoots = new Set();

  for (const rootDirectory of roots) {
    try {
      const root = await readLocalCleanupRoot(rootDirectory);
      if (root) discovered.push(root);
    } catch (error) {
      if (error.code === "ENOENT" && registeredRootSet.has(rootDirectory)) {
        missingRegisteredRoots.add(rootDirectory);
      } else if (error.code !== "ENOENT") {
        // Повреждённый/неизвестный root намеренно не становится кандидатом на
        // удаление. clean продолжает проверять остальные зарегистрированные Run.
      }
    }
  }

  if (missingRegisteredRoots.size > 0) {
    // Registry – индекс, а не хранилище данных. Под lock повторно доказываем
    // ENOENT каждого exact path и удаляем только такие записи. Параллельно
    // зарегистрированный или вновь появившийся root остаётся в текущем файле.
    await withRunRegistryLock(async () => {
      const currentState = await readRunRegistryState();
      const currentRoots = [...new Set([...currentState.roots, ...currentState.retainedRoots])];
      const retainedRoots = [];
      for (const currentRoot of currentRoots) {
        const resolvedRoot = path.resolve(currentRoot);
        if (!missingRegisteredRoots.has(resolvedRoot)) {
          retainedRoots.push(currentRoot);
          continue;
        }
        try {
          await fs.lstat(resolvedRoot);
          retainedRoots.push(currentRoot);
        } catch (error) {
          if (error.code !== "ENOENT") retainedRoots.push(currentRoot);
        }
      }
      const surviving = new Set(retainedRoots);
      trelioCallSignal()?.throwIfAborted();
      await writeRunRegistry(currentState.roots.filter((item) => surviving.has(item)),
        currentState.retainedRoots.filter((item) => surviving.has(item)));
    });
  }

  return discovered;
};

const RUN_STATUS_READ_CONCURRENCY = 4;

const readRunStatusMap = async ({ origin, token, roots }) => {
  const statusByRunId = new Map();
  const exactSnapshotByRunId = new Map();
  const latestRunActivityByWorkspaceId = new Map();
  const workspacesWithOpenRuns = new Set();
  const workspaceIds = [...new Set(
    roots
      .filter((item) => normalizeOrigin(item.metadata.origin || DEFAULT_ORIGIN) === origin)
      .map((item) => item.metadata.workspaceId),
  )];

  let nextWorkspaceIndex = 0;
  const readNextWorkspace = async () => {
    while (nextWorkspaceIndex < workspaceIds.length) {
      const workspaceId = workspaceIds[nextWorkspaceIndex];
      nextWorkspaceIndex += 1;
    // Cleanup reads terminal state for every locally registered Workspace and
    // can therefore span plain and encrypted companies. Resolve each exact
    // Workspace independently so an automatic cleanup after one encrypted Run
    // never drags unrelated plain traffic onto its alternate IP (or vice versa).
    const routing = await resolveBridgeDataPlaneRouting({
      origin,
      token,
      workspaceId,
    });
    const overview = await readJsonResponse(await request(
      routing.requestOrigin,
      token,
      `/api/agent-workspaces/workspaces/${requireUuid(workspaceId, "workspace")}`,
    ));
    if (
      routing.company
      && (
        overview.company?.id !== routing.company.id
        || overview.company?.slug !== routing.company.slug
      )
    ) {
      throw new Error("Trelio вернул другую папку при проверке локального retention.");
    }

    for (const run of Array.isArray(overview.runs) ? overview.runs : []) {
      statusByRunId.set(run.id, run);
      const activityAt = Math.max(...[
        run.updatedAt,
        run.acceptedAt,
        run.cancelledAt,
        run.draftUpdatedAt,
        run.createdAt,
      ].map((value) => Date.parse(String(value || ""))).filter(Number.isFinite));

      if (Number.isFinite(activityAt)) {
        latestRunActivityByWorkspaceId.set(
          workspaceId,
          Math.max(latestRunActivityByWorkspaceId.get(workspaceId) || 0, activityAt),
        );
      }
      if (OPEN_RUN_STATUSES.has(run.status)) {
        workspacesWithOpenRuns.add(workspaceId);
      }
    }
    // Overview is bounded for UI. Old local roots can outlive that window, and
    // an expired Run needs its exact checkpoint state before any deletion.
    const attemptedExactRuns = new Set();
    for (const root of roots.filter((item) => (
      item.metadata.workspaceId === workspaceId
      && normalizeOrigin(item.metadata.origin || DEFAULT_ORIGIN) === origin
    ))) {
      const runId = root.metadata.runId;
      if (attemptedExactRuns.has(runId)
        || (statusByRunId.has(runId) && statusByRunId.get(runId).status !== "expired")) continue;
      // Several legacy/recovery roots can refer to one expired Run. They may
      // reuse this read within a plan, never the new read inside the open lock.
      attemptedExactRuns.add(runId);
      let snapshot;
      try {
        snapshot = await readJsonResponse(await request(
          routing.requestOrigin,
          token,
          `/api/agent-workspaces/workspaces/${requireUuid(workspaceId, "workspace")}`
            + `/runs/${requireUuid(runId, "run")}`,
        ));
      } catch (error) {
        // A genuine 404 cannot authorize deletion, but it must not block
        // retention of every other independently verified local root.
        if (error instanceof TrelioApiError && error.statusCode === 404) continue;
        throw error;
      }
      if (
        snapshot?.run?.id !== runId
        || snapshot?.run?.workspaceId !== workspaceId
        || (snapshot.latestCheckpoint !== null && snapshot.latestCheckpoint?.runId !== runId)
      ) {
        throw new Error("Trelio вернул другой Agent Run при проверке локального retention.");
      }
      statusByRunId.set(runId, snapshot.run);
      exactSnapshotByRunId.set(runId, snapshot);
    }
    }
  };

  await Promise.all(Array.from(
    { length: Math.min(RUN_STATUS_READ_CONCURRENCY, workspaceIds.length) },
    () => readNextWorkspace(),
  ));

  return {
    statusByRunId,
    exactSnapshotByRunId,
    latestRunActivityByWorkspaceId,
    workspacesWithOpenRuns,
  };
};

const getUnmanagedIgnoredWorkspaceFiles = async (
  workspaceDirectory,
  { preserveLegacyControlFiles = false } = {},
) => {
  const result = await runGit(
    ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"],
    { cwd: workspaceDirectory },
  );
  const ignoredPaths = result.stdout.split("\0").filter(Boolean);
  const unmanagedPaths = [];

  for (const ignoredPath of ignoredPaths) {
    if (["AGENTS.md", "CLAUDE.md"].includes(ignoredPath)) {
      const fileStat = await fs.lstat(path.join(workspaceDirectory, ignoredPath));
      // These are bridge-owned control paths. An old template is safe to leave
      // in the old checkout, but a symlink or directory is never treated as
      // routine metadata. Cleanup uses the stricter exact-byte path below.
      if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
        unmanagedPaths.push(ignoredPath);
        continue;
      }
      if (preserveLegacyControlFiles) continue;
    }
    if (ignoredPath === "AGENTS.md") {
      if (
        await fs.readFile(path.join(workspaceDirectory, ignoredPath), "utf8")
        === AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN
      ) {
        continue;
      }
    }
    if (ignoredPath === "CLAUDE.md") {
      if (
        await fs.readFile(path.join(workspaceDirectory, ignoredPath), "utf8")
        === AGENT_WORKSPACE_RUNTIME_CLAUDE_MARKDOWN
      ) {
        continue;
      }
    }
    if (ignoredPath === LEGACY_WORKLOG_FILE_NAME) {
      const worklog = await inspectLegacyWorkspaceWorklog(workspaceDirectory);

      if (worklog.exists && worklog.isDefault) continue;
    }

    unmanagedPaths.push(ignoredPath);
  }

  return unmanagedPaths;
};

const hasUnmanagedIgnoredWorkspaceFiles = async (workspaceDirectory) => (
  (await getUnmanagedIgnoredWorkspaceFiles(workspaceDirectory)).length > 0
);

const collectLegacyRunChangesForSiblingOpen = async (metadata) => {
  const workspaceDirectory = metadata.workspaceDirectory;
  const localHead = (await runGit(["rev-parse", "HEAD"], { cwd: workspaceDirectory }))
    .stdout.trim();
  const changes = [];
  if (localHead !== resolveRecordedMaterializedHead(metadata)) {
    changes.push("DIVERGED_HISTORY");
  }
  // The source stays at its exact path. Only unknown ignored files need
  // reconciliation; protected historical control files are not copied into
  // the new Run and remain subject to strict retention checks later.
  for (const ignoredPath of await getUnmanagedIgnoredWorkspaceFiles(
    workspaceDirectory,
    { preserveLegacyControlFiles: true },
  )) {
    changes.push(`IGNORED\t${ignoredPath}`);
  }
  const status = await getGitStatus(workspaceDirectory, metadata.objects || []);
  if (status) changes.push(...status.split("\n"));
  return changes;
};

const isWritableWorkspaceDirty = async (root) => {
  try {
    const localHead = (await runGit(["rev-parse", "HEAD"], {
      cwd: root.metadata.workspaceDirectory,
    })).stdout.trim();

    if (localHead !== resolveRecordedMaterializedHead(root.metadata)) {
      // A clean working tree may still contain unpublished commits. Retention
      // treats that divergence as user data and never removes the root.
      return true;
    }

    if (await hasUnmanagedIgnoredWorkspaceFiles(root.metadata.workspaceDirectory)) {
      return true;
    }

    return Boolean(await getGitStatus(
      root.metadata.workspaceDirectory,
      root.metadata.objects || [],
    ));
  } catch {
    // Неизвестное состояние безопаснее считать dirty, чем пытаться удалить.
    return true;
  }
};

const isWorkspaceOpenLocked = async (workspaceId) => {
  try {
    const lockStat = await fs.lstat(path.join(
      WORKSPACE_OPEN_LOCK_DIRECTORY,
      `${workspaceId}.lock`,
    ));
    // Cleanup never tries to repair locks: an uncertain/opening Workspace is
    // simply not reclaimable in this pass.
    return lockStat.isDirectory() || lockStat.isSymbolicLink();
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
};

const formatBytes = (value) => {
  if (value < 1024) return `${value} Б`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} КиБ`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} МиБ`;
  return `${(value / 1024 ** 3).toFixed(2)} ГиБ`;
};

const collectProtectedCacheDigests = (roots) => {
  const digests = new Set();

  for (const root of roots) {
    for (const object of [
      ...(Array.isArray(root.metadata.objects) ? root.metadata.objects : []),
      ...(Array.isArray(root.metadata.contextObjects) ? root.metadata.contextObjects : []),
    ]) {
      if (SHA256_PATTERN.test(String(object?.sha256 || ""))) {
        digests.add(String(object.sha256));
      }
    }
  }

  return digests;
};

const listCacheEntries = async () => {
  const entries = [];
  let prefixDirectories = [];

  try {
    prefixDirectories = await fs.readdir(OBJECT_CACHE_DIRECTORY, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") {
      return entries;
    }
    throw error;
  }

  for (const prefix of prefixDirectories) {
    if (!prefix.isDirectory() || !/^[0-9a-f]{2}$/.test(prefix.name)) {
      continue;
    }

    const prefixDirectory = path.join(OBJECT_CACHE_DIRECTORY, prefix.name);
    const files = await fs.readdir(prefixDirectory, { withFileTypes: true });

    for (const file of files) {
      if (!file.isFile() || !SHA256_PATTERN.test(file.name)) {
        continue;
      }

      const filePath = path.join(prefixDirectory, file.name);
      const stat = await fs.lstat(filePath);

      if (!stat.isSymbolicLink()) {
        entries.push({
          sha256: file.name,
          filePath,
          sizeBytes: stat.size,
          lastUsedAtMs: Math.max(stat.atimeMs, stat.mtimeMs),
        });
      }
    }
  }

  return entries;
};

const planObjectCachePrune = async ({ roots, settings }) => {
  const protectedDigests = collectProtectedCacheDigests(roots);
  const entries = (await listCacheEntries())
    .sort((left, right) => left.lastUsedAtMs - right.lastUsedAtMs);
  const maximumAgeMs = settings.objectCacheMaxAgeDays * 24 * 60 * 60 * 1000;
  const now = Date.now();
  let retainedBytes = entries.reduce((sum, entry) => sum + entry.sizeBytes, 0);
  const candidates = [];

  for (const entry of entries) {
    if (protectedDigests.has(entry.sha256)) {
      continue;
    }

    if (
      now - entry.lastUsedAtMs >= maximumAgeMs
      || retainedBytes > settings.objectCacheMaxBytes
    ) {
      candidates.push(entry);
      retainedBytes -= entry.sizeBytes;
    }
  }

  return candidates;
};

const listSkillRuntimeCacheEntries = async () => {
  const entries = [];
  let skillDirectories = [];

  try {
    skillDirectories = await fs.readdir(
      SKILL_RUNTIME_CACHE_DIRECTORY,
      { withFileTypes: true },
    );
  } catch (error) {
    if (error.code === "ENOENT") return entries;
    throw error;
  }

  for (const skillDirectory of skillDirectories) {
    if (!skillDirectory.isDirectory() || !SKILL_ID_PATTERN.test(skillDirectory.name)) {
      continue;
    }
    const skillPath = path.join(SKILL_RUNTIME_CACHE_DIRECTORY, skillDirectory.name);
    const runtimeDirectories = await fs.readdir(skillPath, { withFileTypes: true });

    for (const runtimeDirectory of runtimeDirectories) {
      if (!runtimeDirectory.isDirectory() || !STABLE_VERSION_PATTERN.test(runtimeDirectory.name)) {
        continue;
      }
      const runtimePath = path.join(skillPath, runtimeDirectory.name);
      const digestDirectories = await fs.readdir(runtimePath, { withFileTypes: true });

      for (const digestDirectory of digestDirectories) {
        if (!digestDirectory.isDirectory() || !SHA256_PATTERN.test(digestDirectory.name)) {
          continue;
        }

        const directoryPath = path.join(runtimePath, digestDirectory.name);
        const markerPath = path.join(directoryPath, ".trelio-verified.json");

        try {
          const [directoryStat, markerStat, sizeBytes] = await Promise.all([
            fs.lstat(directoryPath),
            fs.lstat(markerPath),
            calculateDirectoryBytes(directoryPath),
          ]);

          if (
            directoryStat.isDirectory()
            && !directoryStat.isSymbolicLink()
            && markerStat.isFile()
            && !markerStat.isSymbolicLink()
          ) {
            entries.push({
              directoryPath,
              sizeBytes,
              lastUsedAtMs: Math.max(markerStat.atimeMs, markerStat.mtimeMs),
            });
          }
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }
    }
  }

  return entries;
};

const planSkillRuntimeCachePrune = async ({ settings }) => {
  const entries = (await listSkillRuntimeCacheEntries())
    .sort((left, right) => left.lastUsedAtMs - right.lastUsedAtMs);
  const maximumAgeMs =
    settings.skillRuntimeCacheMaxAgeDays * 24 * 60 * 60 * 1000;
  const now = Date.now();
  let retainedBytes = entries.reduce((sum, entry) => sum + entry.sizeBytes, 0);
  const candidates = [];

  for (const entry of entries) {
    if (
      now - entry.lastUsedAtMs >= maximumAgeMs
      || retainedBytes > settings.skillRuntimeCacheMaxBytes
    ) {
      candidates.push(entry);
      retainedBytes -= entry.sizeBytes;
    }
  }

  return candidates;
};

const assertSafeRegisteredRunRoot = (root, registeredRoots) => {
  const resolvedRoot = path.resolve(root.rootDirectory);

  if (
    !isLocalPathInside(path.resolve(LEGACY_DEFAULT_WORKSPACES_DIRECTORY), resolvedRoot)
    && !registeredRoots.has(resolvedRoot)
  ) {
    throw new Error(`Run root не зарегистрирован для безопасного удаления: ${resolvedRoot}`);
  }

  if (
    !sameLocalPath(root.metadata.workspaceDirectory || "", path.join(resolvedRoot, "workspace"))
    || !sameLocalPath(path.dirname(path.resolve(path.join(resolvedRoot, ".trelio-run.json"))), resolvedRoot)
  ) {
    throw new Error(`Run root не прошёл проверку структуры: ${resolvedRoot}`);
  }
};

const isLegacyRunSubdirectory = (root) => (
  UUID_PATTERN.test(String(root.metadata.workspaceId || ""))
  && UUID_PATTERN.test(String(root.metadata.runId || ""))
  && sameLocalPath(
    root.rootDirectory,
    path.join(
      LEGACY_DEFAULT_WORKSPACES_DIRECTORY,
      root.metadata.workspaceId,
      root.metadata.runId,
    ),
  )
);

const isRecoveryRunRoot = (root) => isWorkspaceRecoveryDirectory(
  root.rootDirectory, root.metadata.workspaceId, root.metadata.runId,
);

// A recovery is a separate checkout, not the persistent working directory of
// the whole Workspace. New sibling Runs cannot extend its own retention clock.
// The shorter policy changes only eligibility time: native terminal/Git/ignored
// data/lock checks below remain mandatory on both the plan and deletion pass.
const workspaceRootRetentionDays = (root, settings) => isRecoveryRunRoot(root)
  ? settings.recoveryRetentionDays
  : settings.workspaceRetentionDays;

const workspaceRootLocalActivity = ({ metadata }) => Math.max(...[
  metadata.lastUsedAt, metadata.claimedAt, metadata.createdAt,
].map((value) => Date.parse(String(value || ""))).filter(Number.isFinite));

const mayNeedWorkspaceRetentionRead = async (root, settings, now) => {
  const retentionMs = workspaceRootRetentionDays(root, settings) * 24 * 60 * 60 * 1000;
  // Server activity can only make a root newer. A recently used root can never
  // be eligible yet, regardless of what the backend reports for its Run.
  if (now - workspaceRootLocalActivity(root) < retentionMs) return false;
  try {
    const checkout = await fs.lstat(root.metadata.workspaceDirectory);
    if (!checkout.isDirectory()) return false;
    const gitMetadata = await fs.lstat(path.join(root.metadata.workspaceDirectory, ".git"));
    // Accept linked worktrees as potential candidates. Actual Git, ownership
    // and freshness checks still run again under the usual deletion lock.
    return gitMetadata.isDirectory() || gitMetadata.isFile();
  } catch {
    // A legacy locator without its checkout, or with unreadable local state,
    // cannot be deleted. In particular it must not trigger an exact Run read.
    return false;
  }
};

const hasUnmanagedWorkspaceRootEntries = async (rootDirectory) => {
  const rootEntries = await fs.readdir(rootDirectory, { withFileTypes: true });

  for (const entry of rootEntries) {
    if ([".trelio-run.json", "context", "workspace"].includes(entry.name)) {
      continue;
    }

    if (!(await inspectBenignWorkspaceMetadataFile(rootDirectory, entry.name)).isBenign) {
      return true;
    }
  }

  return false;
};

const planWorkspaceCleanup = async ({
  origin,
  token,
  settings,
  scopeRoots = null,
  ignoredOpenLockWorkspaceIds = new Set(),
}) => {
  const roots = scopeRoots ?? await discoverRegisteredRunRoots();
  const {
    statusByRunId,
    exactSnapshotByRunId,
    latestRunActivityByWorkspaceId,
    workspacesWithOpenRuns,
  } = await readRunStatusMap({ origin, token, roots });
  const candidates = [];
  const skippedRoots = [];

  const skipRoot = (root, reason, runState = null) => {
    skippedRoots.push({
      rootDirectory: root.rootDirectory,
      workspaceId: root.metadata.workspaceId,
      runId: root.metadata.runId,
      status: runState?.status || null,
      reason,
    });
  };

  for (const root of roots) {
    if (normalizeOrigin(root.metadata.origin || DEFAULT_ORIGIN) !== origin) {
      continue;
    }

    const runState = statusByRunId.get(root.metadata.runId);
    const legacyRunSubdirectory = isLegacyRunSubdirectory(root);
    const isolatedRunRoot = legacyRunSubdirectory || isRecoveryRunRoot(root);
    const retentionMs = workspaceRootRetentionDays(root, settings) * 24 * 60 * 60 * 1000;

    if (!runState) {
      skipRoot(root, "run_status_unknown");
      continue;
    }

    const staleEmptyExpiredRun = runState.status === "expired"
      && exactSnapshotByRunId.has(root.metadata.runId)
      && isStaleEmptyExpiredRun({
        snapshot: exactSnapshotByRunId.get(root.metadata.runId),
        localActivityTimes: [
          root.metadata.lastUsedAt,
          root.metadata.claimedAt,
          root.metadata.createdAt,
        ],
      });
    if (!TERMINAL_RUN_STATUSES.has(runState.status) && !staleEmptyExpiredRun) {
      skipRoot(root, "run_not_terminal", runState);
      continue;
    }

    if (!isolatedRunRoot && workspacesWithOpenRuns.has(root.metadata.workspaceId)) {
      skipRoot(root, "workspace_has_open_run", runState);
      continue;
    }

    const terminalAt = Date.parse(
      runState.acceptedAt
      || runState.cancelledAt
      || runState.updatedAt
      || "",
    );
    const localActivityAt = workspaceRootLocalActivity(root);
    const inactiveSince = Math.max(
      Number.isFinite(terminalAt) ? terminalAt : Number.NEGATIVE_INFINITY,
      Number.isFinite(localActivityAt) ? localActivityAt : Number.NEGATIVE_INFINITY,
      // The persistent root is shared by successive Runs; old UUID child
      // roots are not. A new Run must not reset retention for an unrelated,
      // verified old child that still has its own exact Git and server proof.
      isolatedRunRoot
        ? Number.NEGATIVE_INFINITY
        : (latestRunActivityByWorkspaceId.get(root.metadata.workspaceId)
          || Number.NEGATIVE_INFINITY),
    );

    if (!Number.isFinite(inactiveSince) || Date.now() - inactiveSince < retentionMs) {
      skipRoot(root, "retention_period_active", runState);
      continue;
    }

    if (
      !ignoredOpenLockWorkspaceIds.has(root.metadata.workspaceId)
      && await isWorkspaceOpenLocked(root.metadata.workspaceId)
    ) {
      skipRoot(root, "workspace_open_locked", runState);
      continue;
    }

    if (await hasUnmanagedWorkspaceRootEntries(root.rootDirectory)) {
      // При rolling migration persistent root может временно соседствовать со
      // старыми `<workspaceId>/<runId>` roots. Родителя нельзя удалить вместе
      // с ними. Любой другой неизвестный top-level path также может содержать
      // пользовательские данные и поэтому делает весь root non-reclaimable.
      skipRoot(root, "unmanaged_root_entry", runState);
      continue;
    }

    if (await isWritableWorkspaceDirty(root)) {
      skipRoot(root, "workspace_dirty", runState);
      continue;
    }

    candidates.push({
      ...root,
      status: runState.status,
      terminalAt: Number.isFinite(terminalAt) ? new Date(terminalAt).toISOString() : null,
      lastUsedAt: new Date(inactiveSince).toISOString(),
      sizeBytes: await calculateDirectoryBytes(root.rootDirectory),
    });
  }

  return { roots, candidates, skippedRoots };
};

const cleanLocalRuns = async ({
  origin, token, dryRun, automatic = false, scopeRoots = null, cacheOnly = false,
}) => {
  const settings = await readLocalSettings();
  trelioCallSignal()?.throwIfAborted();
  let cleanupPlan;

  try {
    cleanupPlan = cacheOnly
      ? { roots: await discoverRegisteredRunRoots(), candidates: [], skippedRoots: [] }
      : await planWorkspaceCleanup({ origin, token, settings, scopeRoots });
  } catch (error) {
    if (automatic) {
      // Backend недоступен или статус не доказан — автоматическая очистка
      // ничего не удаляет, включая cache.
      return { skipped: true, reason: error instanceof Error ? error.message : String(error) };
    }
    throw error;
  }

  trelioCallSignal()?.throwIfAborted();
  // A slice cannot prove that objects referenced by other Workspaces are
  // unused. The worker prunes caches separately using the full local inventory.
  const cacheCandidates = scopeRoots ? [] : await planObjectCachePrune({
    roots: cleanupPlan.roots, settings,
  });
  const skillRuntimeCacheCandidates = scopeRoots ? [] : await planSkillRuntimeCachePrune({ settings });
  trelioCallSignal()?.throwIfAborted();
  const reclaimableBytes = [
    ...cleanupPlan.candidates,
    ...cacheCandidates,
    ...skillRuntimeCacheCandidates,
  ].reduce((sum, item) => sum + item.sizeBytes, 0);

  if (!automatic || dryRun) {
    process.stdout.write(`Inactive Workspace roots: ${cleanupPlan.candidates.length}\n`);
    for (const candidate of cleanupPlan.candidates) {
      process.stdout.write(
        `- ${candidate.rootDirectory} · ${candidate.status} · ${formatBytes(candidate.sizeBytes)}\n`,
      );
    }
    process.stdout.write(`Skipped Workspace roots: ${cleanupPlan.skippedRoots.length}\n`);
    for (const skippedRoot of cleanupPlan.skippedRoots) {
      process.stdout.write(
        `- ${skippedRoot.rootDirectory} · ${skippedRoot.reason}`
        + `${skippedRoot.status ? ` · ${skippedRoot.status}` : ""}\n`,
      );
    }
    process.stdout.write(`Cache objects: ${cacheCandidates.length}\n`);
    for (const candidate of cacheCandidates) {
      process.stdout.write(`- ${candidate.filePath} · ${formatBytes(candidate.sizeBytes)}\n`);
    }
    process.stdout.write(`Skill runtime packages: ${skillRuntimeCacheCandidates.length}\n`);
    for (const candidate of skillRuntimeCacheCandidates) {
      process.stdout.write(`- ${candidate.directoryPath} · ${formatBytes(candidate.sizeBytes)}\n`);
    }
    process.stdout.write(`Можно освободить: ${formatBytes(reclaimableBytes)}\n`);
  }

  if (dryRun) {
    return {
      deletedRuns: 0,
      deletedCacheObjects: 0,
      deletedSkillRuntimePackages: 0,
      reclaimableBytes,
    };
  }

  const workspaceLocks = new Map();
  const registeredRoots = new Set(cleanupPlan.candidates.length
    ? (await readRunRegistry({ includeRetained: true })).map((item) => path.resolve(item))
    : []);
  const initiallyPlannedRoots = new Set(
    cleanupPlan.candidates.map((item) => path.resolve(item.rootDirectory)),
  );
  let deletionCandidates = [];

  try {
    // Между dry-plan и rm другой процесс мог начать open. Берём тот же lock,
    // который защищает materialization, затем полностью перечитываем backend,
    // metadata и Git. Ни один root не удаляется по устаревшему плану.
    for (const candidate of cleanupPlan.candidates) {
      trelioCallSignal()?.throwIfAborted();
      const workspaceId = candidate.metadata.workspaceId;

      if (workspaceLocks.has(workspaceId)) continue;

      try {
        workspaceLocks.set(workspaceId, await acquireWorkspaceOpenLock(workspaceId));
      } catch (error) {
        if (error.code !== "TRELIO_WORKSPACE_OPEN_LOCKED") throw error;
      }
    }

    if (workspaceLocks.size) {
      try {
        let freshRoots = null;
        if (scopeRoots) {
          // Read the same locations again under the open lock. An old registry
          // entry or a path now belonging to another Run cannot be deleted.
          const currentRegistry = new Set((await readRunRegistry({ includeRetained: true })).map(
            (directory) => path.resolve(directory),
          ));
          freshRoots = (await Promise.all(scopeRoots.map(async (previous) => {
            if (!workspaceLocks.has(previous.metadata.workspaceId)
              || (!currentRegistry.has(previous.rootDirectory)
                && !isLocalPathInside(LEGACY_DEFAULT_WORKSPACES_DIRECTORY, previous.rootDirectory))) return null;
            const current = await readLocalCleanupRoot(previous.rootDirectory).catch(() => null);
            return current?.metadata.workspaceId === previous.metadata.workspaceId
              && current.metadata.runId === previous.metadata.runId ? current : null;
          }))).filter(Boolean);
        }
        const refreshedCleanupPlan = await planWorkspaceCleanup({
          origin,
          token,
          settings,
          scopeRoots: freshRoots,
          // Собственные locks не делают root active; foreign locks остаются
          // самостоятельным ограничением в предварительном и свежем плане.
          ignoredOpenLockWorkspaceIds: new Set(workspaceLocks.keys()),
        });
        deletionCandidates = refreshedCleanupPlan.candidates.filter((candidate) => (
          initiallyPlannedRoots.has(path.resolve(candidate.rootDirectory))
          && workspaceLocks.has(candidate.metadata.workspaceId)
        ));
      } catch (error) {
        if (automatic) {
          return { skipped: true, reason: error instanceof Error ? error.message : String(error) };
        }
        throw error;
      }
    }

    for (const candidate of deletionCandidates) {
      trelioCallSignal()?.throwIfAborted();
      assertSafeRegisteredRunRoot(candidate, registeredRoots);
      // Only a freshly authorised, clean, terminal root reaches this point.
      // Materialised related snapshots deliberately use 0555 directories;
      // plain recursive rm otherwise fails after deleting part of the root.
      // Reuse the context owner's no-follow removal instead of chmod'ing the
      // whole checkout (Git objects may be hard-linked outside this root).
      // Planning and every skipped/active/dirty root retain their permissions.
      await removeBridgeOwnedContextEntry(path.join(candidate.rootDirectory, "context"));
      trelioCallSignal()?.throwIfAborted();
      await fs.rm(candidate.rootDirectory, { recursive: true, force: true });
    }
  } finally {
    for (const lock of workspaceLocks.values()) {
      await releaseWorkspaceOpenLock(lock);
    }
  }

  for (const candidate of cacheCandidates) {
    trelioCallSignal()?.throwIfAborted();
    await fs.rm(candidate.filePath, { force: true });
  }

  for (const candidate of skillRuntimeCacheCandidates) {
    trelioCallSignal()?.throwIfAborted();
    const resolvedDirectory = path.resolve(candidate.directoryPath);

    if (!isLocalPathInside(SKILL_RUNTIME_CACHE_DIRECTORY, resolvedDirectory)) {
      throw new Error(
        `Skill runtime cache path не прошёл проверку: ${resolvedDirectory}`,
      );
    }
    await fs.rm(resolvedDirectory, { recursive: true, force: true });
  }

  const deletedRootSet = new Set(
    deletionCandidates.map((item) => path.resolve(item.rootDirectory)),
  );
  if (deletedRootSet.size) {
    await withRunRegistryLock(async () => {
      const state = await readRunRegistryState();
      trelioCallSignal()?.throwIfAborted();
      await writeRunRegistry(
        state.roots.filter((item) => !deletedRootSet.has(path.resolve(item))),
        state.retainedRoots.filter((item) => !deletedRootSet.has(path.resolve(item))),
      );
    });
  }

  if (!automatic) {
    process.stdout.write("Очистка завершена.\n");
  }

  return {
    deletedRuns: deletionCandidates.length,
    deletedCacheObjects: cacheCandidates.length,
    deletedSkillRuntimePackages: skillRuntimeCacheCandidates.length,
    reclaimableBytes,
  };
};

const AUTOMATIC_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const AUTOMATIC_CLEANUP_SLICE_MS = 15_000;
const AUTOMATIC_CLEANUP_WORKER_MS = 120_000;
const AUTOMATIC_CLEANUP_RETRY_MS = 15 * 60 * 1000;

export const scheduleAutomaticLocalCleanup = (origin) => {
  // Scoped execution cannot hand its short-lived authority to an independent
  // worker or silently fall back to another credential in the human store.
  try {
    if (currentWorkspaceExecutionProfile() || nativeCodexBridge()) return;
    const environment = {
      ...sanitizeAgentSkillInheritedEnvironment(),
      ...workspaceBridgeClientEnvironment(),
      ...(process.env.TRELIO_WORKSPACE_DISABLE_KEYCHAIN === "1"
        ? { TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1" } : {}),
    };
    // Both unref and closed stdio are necessary: execFile must be able to
    // resolve as soon as the foreground bridge exits, before the next heartbeat.
    // Only the signed module and the normalized origin cross the process boundary.
    const worker = spawn(process.execPath, [
      BRIDGE_ENTRYPOINT_PATH, "automatic-cleanup-worker", normalizeOrigin(origin),
    ], {
      cwd: path.dirname(BRIDGE_ENTRYPOINT_PATH),
      detached: true,
      env: nodeChildEnvironment(environment),
      stdio: "ignore",
      windowsHide: true,
    });
    worker.on("error", () => {});
    worker.unref();
  } catch {
    // Optional maintenance must not change a successful lifecycle response.
  }
};

const runAutomaticLocalCleanup = async (origin) => {
  let lock;
  try {
    // A reserved non-UUID lock name cannot conflict with a Workspace. One
    // worker per client registry also serializes writes for different origins.
    // Serialize stale-lock reclamation with other worker starters. Registry
    // readers and writers are free to continue once the separate lock is held.
    lock = await withRunRegistryLock(() => acquireWorkspaceOpenLock("automatic-cleanup"));
  } catch (error) {
    if (error.code === "TRELIO_WORKSPACE_OPEN_LOCKED") return;
    throw error;
  }

  const withSliceBudget = (action) => withTrelioCallBudget(action, { timeoutMs: AUTOMATIC_CLEANUP_SLICE_MS });
  try {
    const state = await readPrivateJsonFile(AUTOMATIC_CLEANUP_STATE_FILE, {
      maximumBytes: 64 * 1024,
    }).catch(() => ({}));
    const completed = { ...state.lastSuccessfulAtByOrigin };
    const progress = { ...state.progressByOrigin };
    const resume = progress[origin];
    if (Date.now() - Date.parse(completed[origin] || "") < AUTOMATIC_CLEANUP_INTERVAL_MS
      || Date.now() < (resume?.retryAfter || 0)) return;

    // Background work may reuse an existing session, but cannot pair, migrate
    // credentials, prompt for login or publish a runtime update.
    const token = await withSliceBudget(async (signal) => (
      await readExistingBridgeSessionToken(origin, { signal }) || await loadLegacyOAuthToken(origin)
    ));
    if (!token) return;
    const deadline = performance.now() + AUTOMATIC_CLEANUP_WORKER_MS;
    const roots = await withSliceBudget(async () => {
      const settings = await readLocalSettings();
      const now = Date.now();
      const candidates = [];
      for (const root of await discoverRegisteredRunRoots()) {
        trelioCallSignal()?.throwIfAborted();
        if (await mayNeedWorkspaceRetentionRead(root, settings, now)) candidates.push(root);
      }
      return candidates;
    });
    const rootsByWorkspace = new Map();
    for (const root of roots) {
      let rootOrigin;
      try {
        rootOrigin = normalizeOrigin(root.metadata.origin || DEFAULT_ORIGIN);
      } catch {
        // A damaged record remains on disk without blocking unrelated work.
        continue;
      }
      if (rootOrigin !== origin) continue;
      const workspaceId = root.metadata.workspaceId.toLowerCase();
      const workspaceRoots = rootsByWorkspace.get(workspaceId) ?? [];
      workspaceRoots.push(root);
      rootsByWorkspace.set(workspaceId, workspaceRoots);
    }

    const cursor = UUID_PATTERN.test(resume?.afterWorkspaceId || "") ? resume.afterWorkspaceId : "";
    const remaining = [...rootsByWorkspace.keys()].sort().filter((workspaceId) => workspaceId > cursor);
    let incomplete = Boolean(cursor && resume.incomplete === true);
    const saveState = () => writePrivateJsonFile(AUTOMATIC_CLEANUP_STATE_FILE, {
      schemaVersion: 1, lastSuccessfulAtByOrigin: completed, progressByOrigin: progress,
    });

    for (let index = 0; index < remaining.length; index += RUN_STATUS_READ_CONCURRENCY) {
      if (performance.now() >= deadline) return;
      const batch = remaining.slice(index, index + RUN_STATUS_READ_CONCURRENCY);
      // Each workspace has its own deadlines and locks. An unavailable workspace
      // is revisited in the next sweep without starving the rest of this one.
      const results = await Promise.allSettled(batch.map((workspaceId) => withSliceBudget(() => cleanLocalRuns({
        origin, token, dryRun: false, automatic: true, scopeRoots: rootsByWorkspace.get(workspaceId),
      }))));
      const failures = results.filter((result) => result.status === "rejected" || result.value.skipped).length;
      incomplete ||= failures > 0;
      progress[origin] = { afterWorkspaceId: batch.at(-1), incomplete };
      // Avoid repeatedly hitting an unavailable backend. Resume with the
      // following batch; failed Workspaces are eligible again next sweep.
      if (failures === batch.length) progress[origin].retryAfter = Date.now() + AUTOMATIC_CLEANUP_RETRY_MS;
      await saveState();
      if (failures === batch.length) return;
    }

    // Cache eligibility requires a full, fresh inventory, even though no more
    // server status reads are needed for the completed Workspace sweep.
    if (!incomplete && performance.now() < deadline) {
      const cache = await withSliceBudget(() => cleanLocalRuns({
        origin, token, dryRun: false, automatic: true, cacheOnly: true,
      })).catch(() => ({ skipped: true }));
      incomplete = Boolean(cache.skipped);
    } else if (!incomplete) {
      return;
    }

    if (incomplete) {
      progress[origin] = { retryAfter: Date.now() + AUTOMATIC_CLEANUP_RETRY_MS };
    } else {
      completed[origin] = new Date().toISOString();
      delete progress[origin];
    }
    await saveState();
  } finally {
    await releaseWorkspaceOpenLock(lock);
  }
};

/** Build a small immutable native bundle around the existing signed loader.
 * This does not edit a Harness profile, install npm dependencies, enable a
 * plugin or grant OAuth. Only dsh's own plugin manager owns profile changes.
 * Keep the official shell at a permanent path: every startup re-verifies the
 * selected runtime rather than importing an unverified copy of its code.
 */
export const buildDeepseekBundle = ({ pluginRoot }) => {
  if (!path.isAbsolute(pluginRoot) || pluginRoot.includes("\0")) throw new Error("TRELIO_HARNESS_PLUGIN_ROOT_REQUIRED");
  const loader = pathToFileURL(path.join(pluginRoot, "scripts", "trelio-host-runtime-loader.mjs")).href;
  const shell = pathToFileURL(path.join(pluginRoot, "scripts", "trelio-host-runtime-shell.mjs")).href;
  return {
    "package.json": `${JSON.stringify({ name: "@trelio/deepseek-harness", version: "0.2.0",
      private: true, type: "module", main: "./index.mjs",
      exports: { ".": "./index.mjs", "./client": "./client.js" },
      engines: { node: ">=24.9.0", dsh: DEEPSEEK_HARNESS_VERSION_RANGE },
      dsh: { bundle: { patch: "./cordis.patch.yml" }, client: { platform: "web",
        inject: ["@deepseek-ai/dsh-api-workspace-controller", "@deepseek-ai/dsh-client-ui-workspace"] } } }, null, 2)}\n`,
    "cordis.patch.yml": "- insert:\n    - id: trelio-deepseek-harness\n      name: ./index.mjs\n",
    "client.js": buildDeepseekDesktopClientBundle(),
    "index.mjs": `// Generated native bootstrap. Business code stays in the signed runtime.\nimport { pathToFileURL } from 'node:url';\nimport path from 'node:path';\nimport { selectHostRuntime } from ${JSON.stringify(loader)};\nimport { PLUGIN_VERSION } from ${JSON.stringify(shell)};\nconst selected = await selectHostRuntime();\nif (!selected) throw new Error('TRELIO_HOST_RUNTIME_REQUIRED');\nprocess.env.TRELIO_PLUGIN_ROOT = ${JSON.stringify(pluginRoot)};\nprocess.env.TRELIO_PLUGIN_VERSION = PLUGIN_VERSION;\nprocess.env.TRELIO_HOST_RUNTIME_VERSION = selected.runtimeVersion;\nconst native = await import(pathToFileURL(path.join(selected.runtimeDirectory, 'scripts', 'trelio-remote-mcp.mjs')).href).then(module => module.deepseekHarnessPlugin);\nexport const name = native.name;\nexport const inject = native.inject;\nexport const apply = native.apply;\n`,
  };
};

export const installDeepseekBundle = async ({ pluginRoot = process.env.TRELIO_PLUGIN_ROOT,
  configDirectory = resolveWorkspaceBridgeConfigDirectory() } = {}) => {
  if (!pluginRoot) throw new Error("TRELIO_HARNESS_PLUGIN_ROOT_REQUIRED");
  const root = await fs.realpath(pluginRoot);
  const manifest = JSON.parse(await fs.readFile(path.join(root, ".claude-plugin", "plugin.json"), "utf8"));
  if (manifest.name !== "trelio-agent-workspaces") throw new Error("TRELIO_HARNESS_PLUGIN_ROOT_REQUIRED");
  const files = buildDeepseekBundle({ pluginRoot: root });
  const digest = crypto.createHash("sha256").update(JSON.stringify(files)).digest("hex");
  const directory = path.join(configDirectory, "native-clients", "deepseek-harness", "bundles", digest);
  await ensurePrivateDirectory(directory);
  for (const [name, bytes] of Object.entries(files)) {
    const file = path.join(directory, name);
    let handle;
    try {
      handle = await fs.open(file, "wx", 0o600);
      await handle.writeFile(bytes);
      await handle.close(); handle = null;
      if (process.platform === "win32") await hardenWindowsPrivatePath(file, "file");
    } catch (error) {
      await handle?.close();
      if (error.code !== "EEXIST") throw error;
      // An immutable bundle may be reused, never overwritten. Preserve user
      // modifications and unsafe entries, including a symlink at a file path.
      await assertPrivatePathKind(file, "file");
      if (await fs.readFile(file, "utf8") !== bytes) throw new Error("TRELIO_HARNESS_BUNDLE_CHANGED");
    }
  }
  return { bundleDirectory: directory, qualifiedHarnessVersion: DEEPSEEK_HARNESS_QUALIFIED_VERSION,
    supportedHarnessVersionRange: DEEPSEEK_HARNESS_VERSION_RANGE,
    installedInHarness: false, nextAction: "Use dsh plugin --profile <actual-profile> add <bundleDirectory>; reload that profile, then call trelio_connect." };
};

/** Build the two files handed to Kimi Work. Both stdio servers start through
 * the official loader at its permanent path and verify the signed runtime.
 * The files contain no credentials or provider code.
 */
export const buildKimiWorkBundle = ({ pluginRoot, nodePath = process.execPath }) => {
  if (![pluginRoot, nodePath].every(value => typeof value === "string" && path.isAbsolute(value) && !value.includes("\0"))) {
    throw new Error("TRELIO_KIMI_PLUGIN_ROOT_REQUIRED");
  }
  const loader = pathToFileURL(path.join(pluginRoot, "scripts", "trelio-host-runtime-loader.mjs")).href;
  // Kimi rejects absolute command paths in plugin manifests. Use its documented
  // PATH form and enforce the shared Node 22+ floor before runtime selection.
  // GUI and terminal PATHs may select different compatible Node installations;
  // neither that difference nor an ordinary Node upgrade requires a reinstall.
  const server = profile => ({ command: path.basename(nodePath), args: ["./bootstrap.mjs", profile], cwd: "./", toolTimeoutMs: 360_000 });
  // Work reads the icon from the imported manifest. Advance the native plugin
  // version so Kimi can offer the branded import as an update of the same ID.
  return {
    "kimi.plugin.json": `${JSON.stringify({ name: "trelio-agent-workspaces", version: "0.1.1",
      description: "Trelio Agent Workspaces for Kimi Work", interface: {
        displayName: "Trelio Agent Workspaces", iconUrl: "https://trelio.ru/favicon-v2.png",
      },
      mcpServers: { trelio: server("remote"), "trelio-remote-skills": server("local") },
      systemPrompt: `Use Trelio in Kimi Work with clientKind=kimi-work. Connect via trelio_connect; never use Codex/Claude hooks or author runtimeSessionProof. Read the applicable Trelio workflow from ${path.join(pluginRoot, "skills", "trelio-workspace-worker", "SKILL.md")} before Workspace work. MCP Apps and secret browser-fill are unavailable. OAuth, protected read, bridge and saved Workspace are separate checks; report only verified results.` }, null, 2)}\n`,
    "bootstrap.mjs": `// Generated bootstrap; the official loader owns update, verification and startup.\nimport { runHostRuntimeLoader } from ${JSON.stringify(loader)};\nconst profile = process.argv[2];\nif (process.argv.length !== 3 || !['remote','local'].includes(profile)) throw new Error('TRELIO_KIMI_PROFILE_INVALID');\nif (Number(process.versions.node.split('.')[0]) < 22) throw new Error('TRELIO_NODE_22_REQUIRED');\nprocess.env.TRELIO_WORKSPACE_CLIENT_PROFILE = 'kimi-work';\nprocess.exitCode = await runHostRuntimeLoader({ rawArguments: ['mcp','--kimi-work',profile] });\n`,
  };
};

export const installKimiWorkBundle = async ({ pluginRoot = process.env.TRELIO_PLUGIN_ROOT,
  configDirectory = resolveWorkspaceBridgeConfigDirectory(), nodePath = process.execPath } = {}) => {
  if (!pluginRoot) throw new Error("TRELIO_KIMI_PLUGIN_ROOT_REQUIRED");
  const root = await fs.realpath(pluginRoot);
  const manifest = JSON.parse(await fs.readFile(path.join(root, ".claude-plugin", "plugin.json"), "utf8"));
  if (manifest.name !== "trelio-agent-workspaces") throw new Error("TRELIO_KIMI_PLUGIN_ROOT_REQUIRED");
  const files = buildKimiWorkBundle({ pluginRoot: root, nodePath });

  // Plugin Builder can update a manifest during registration (for example,
  // by adding interface.category). Once handed off, that directory may still
  // be used by Kimi. Rebuild from signed code in a fresh private directory on
  // every invocation, including concurrent requests. Never adopt, overwrite,
  // or remove a previous import or an old content-addressed bundle.
  const importsRoot = path.join(configDirectory, "native-clients", "kimi-work", "imports");
  await ensurePrivateDirectory(importsRoot);
  const directory = await fs.mkdtemp(path.join(importsRoot, "plugin-"));
  await assertPrivatePathKind(directory, "directory");
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(directory, name);
    await fs.writeFile(file, content, { flag: "wx", mode: 0o600 });
    await assertPrivatePathKind(file, "file");
  }

  // Return the path only after both files are complete and private. A failure
  // midway cannot make the next invocation reuse a partial directory.
  return {
    bundleDirectory: directory,
    installedInKimiWork: false,
    nextAction: "Register this exact directory as a personal plugin in Kimi Work, install it from Plugins → Personal, then call trelio_connect.",
  };
};

const CODEX_STANDALONE_SHELL_FILES = [
  "trelio-host-runtime-loader.mjs",
  "trelio-host-runtime-shell.mjs",
  "trelio-host-runtime-download.mjs",
  "trelio-mcp-startup-budget.mjs",
];

const codexStandaloneDiagnosticCommand = ({ configPath, nodePath, loaderPath }) => {
  const args = [loaderPath, "bridge", "doctor", "--client", "codex", "--codex-home", path.dirname(configPath), "--json"];
  // JSON retains exact argv for programs. Quote the copyable line for the
  // default terminal family so spaces and shell metacharacters stay literal.
  const quote = process.platform === "win32"
    ? value => "'" + value.replaceAll("'", "''") + "'"
    : value => "'" + value.replaceAll("'", "'\\''") + "'";
  const prefix = process.platform === "win32" ? "& " : "";
  return { command: nodePath, args, shellCommand: prefix + [nodePath, ...args].map(quote).join(" ") };
};

export const verifyCodexStandaloneMigration = async ({ environment, execFileCommand } = {}) => {
  const inventory = await readCodexPluginUpdateInventory({ environment, execFileCommand, standaloneMigration: true });
  if (inventory.state !== "installed") return false;
  const { value } = await readDiagnosticJsonFile(path.join(inventory.installedPath, ".codex-plugin", "plugin.json"));
  // A pre-native plugin can have different history namespaces and depends on
  // trusted hooks. Its enablement flag is not authority to migrate those Apps.
  return usesCodexMcpRuntime(value);
};

/** Install only the stable trust root from the official shell that loaded this
 * signed command. Codex starts the same loader on every launch, so it still
 * verifies the current package and uses its original version policy. No
 * Marketplace manifest, hook, skill, OAuth file or transcript crosses over.
 */
export const installCodexStandaloneMcp = async ({
  shellRoot = process.env.TRELIO_PLUGIN_ROOT,
  configDirectory = resolveWorkspaceBridgeConfigDirectory(),
  configPath = resolveCodexConfigPath(),
  nodePath = process.execPath,
  migratePlugin = false,
  verifyMigration = verifyCodexStandaloneMigration,
} = {}) => {
  if (!shellRoot || !path.isAbsolute(shellRoot)) throw new Error("TRELIO_CODEX_SHELL_REQUIRED");
  const scripts = path.join(await fs.realpath(shellRoot), "scripts");
  const files = await Promise.all(CODEX_STANDALONE_SHELL_FILES.map(async name => {
    const source = path.join(scripts, name);
    const info = await fs.lstat(source);
    if (!info.isFile() || info.size > 256 * 1024) throw new Error("TRELIO_CODEX_SHELL_INVALID");
    return [name, await fs.readFile(source)];
  }));
  const digest = crypto.createHash("sha256")
    .update(JSON.stringify(files.map(([name, bytes]) => [name, bytes.toString("base64")])))
    .digest("hex");
  const root = codexStandaloneShells(configDirectory);
  await ensurePrivateDirectory(root);
  const directory = path.join(root, digest);
  const targetScripts = path.join(directory, "scripts");

  // Every file is published without replacement. An interrupted first install
  // can retry its own exact bytes, and config never points to a partial bundle.
  await ensurePrivateDirectory(directory);
  await ensurePrivateDirectory(targetScripts);
  const stage = await fs.mkdtemp(path.join(root, ".stage-"));
  try {
    await assertPrivatePathKind(stage, "directory");
    for (const [name, bytes] of files) {
      const temporary = path.join(stage, name);
      const target = path.join(targetScripts, name);
      await fs.writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
      await assertPrivatePathKind(temporary, "file");
      try {
        await fs.link(temporary, target);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        await assertPrivatePathKind(target, "file");
        if (!bytes.equals(await fs.readFile(target))) throw new Error("TRELIO_CODEX_SHELL_CHANGED");
      }
    }
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
  const launcher = { configPath, nodePath, loaderPath: path.join(targetScripts, CODEX_STANDALONE_SHELL_FILES[0]) };
  const installed = await configureCodexStandaloneMcp({ ...launcher, migratePlugin, verifyMigration });
  return { ...installed, diagnosticCommand: codexStandaloneDiagnosticCommand(launcher) };
};

/** MultiTool uses a local stdio command in its MCP configuration.
 * Stage an immutable signed-loader bootstrap and return the one entry for the
 * client to import. Existing MCP and app settings stay in the client's hands.
 */
export const prepareMultiToolInstallation = async ({
  pluginRoot = process.env.TRELIO_PLUGIN_ROOT,
  configDirectory = resolveWorkspaceBridgeConfigDirectory(),
  homeDirectory = os.homedir(),
  environment = process.env,
  nodePath = process.execPath,
  platform = process.platform,
} = {}) => {
  if (platform !== "darwin" && platform !== "win32") throw new Error("TRELIO_MULTITOOL_PLATFORM_UNSUPPORTED");
  if (!pluginRoot || ![pluginRoot, nodePath, homeDirectory].every(value => (
    typeof value === "string" && path.isAbsolute(value) && !value.includes("\0")
  ))) throw new Error("TRELIO_MULTITOOL_PLUGIN_ROOT_REQUIRED");

  const root = await fs.realpath(pluginRoot);
  const manifest = JSON.parse(await fs.readFile(path.join(root, ".claude-plugin", "plugin.json"), "utf8"));
  if (manifest.name !== "trelio-agent-workspaces") throw new Error("TRELIO_MULTITOOL_PLUGIN_ROOT_REQUIRED");
  const loaderPath = path.join(root, "scripts", "trelio-host-runtime-loader.mjs");
  if (!(await fs.stat(loaderPath)).isFile()) throw new Error("TRELIO_MULTITOOL_PLUGIN_ROOT_REQUIRED");

  const importsRoot = path.join(configDirectory, "native-clients", "multitool", "imports");
  await ensurePrivateDirectory(importsRoot);
  const bundleDirectory = await fs.mkdtemp(path.join(importsRoot, "mcp-"));
  await assertPrivatePathKind(bundleDirectory, "directory");
  const bootstrap = path.join(bundleDirectory, "bootstrap.mjs");
  const source = [
    "// Generated by the signed Trelio runtime. The official loader verifies every startup.",
    `import { runHostRuntimeLoader } from ${JSON.stringify(pathToFileURL(loaderPath).href)};`,
    "if (process.argv.length !== 2) throw new Error('TRELIO_MULTITOOL_PROFILE_INVALID');",
    "if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('TRELIO_NODE_22_REQUIRED');",
    "process.env.TRELIO_WORKSPACE_CLIENT_PROFILE = 'multitool';",
    "process.exitCode = await runHostRuntimeLoader({ rawArguments: ['mcp','--multitool'] });",
    "",
  ].join("\n");
  await fs.writeFile(bootstrap, source, { flag: "wx", mode: 0o600 });
  await assertPrivatePathKind(bootstrap, "file");

  // MultiTool normally uses the user's .config even on Windows. The desktop
  // app uses its LocalAppData config root after a recorded relocation, and
  // an explicit XDG_CONFIG_HOME takes precedence over that marker.
  const xdgConfigHome = environment.XDG_CONFIG_HOME;
  let configurationRoot = path.join(homeDirectory, ".config");
  if (xdgConfigHome && path.isAbsolute(xdgConfigHome)) {
    configurationRoot = xdgConfigHome;
  } else if (platform === "win32") {
    const localAppData = environment.LOCALAPPDATA || path.join(homeDirectory, "AppData", "Local");
    const relocated = path.join(localAppData, "gigatool", "config");
    const marker = await fs.stat(path.join(relocated, ".moved-from-home.json")).catch(() => null);
    if (marker) configurationRoot = relocated;
  }
  return {
    bundleDirectory,
    configurationPath: path.join(configurationRoot, "gigatool", "opencode.json"),
    serverName: "trelio",
    mcpServer: { type: "local", command: [nodePath, bootstrap], enabled: true },
    installedInMultiTool: false,
  };
};

/** MiMo's native MCP settings read an OpenCode-style JSONC map. Stage both
 * Kimi-style launchers as one immutable bundle and return only the map to
 * merge. The installer never edits an app config or imports another grant.
 */
export const prepareMimoDesktopInstallation = async ({
  pluginRoot = process.env.TRELIO_PLUGIN_ROOT,
  configDirectory = resolveWorkspaceBridgeConfigDirectory(),
  homeDirectory = os.homedir(),
  environment = process.env,
  nodePath = process.execPath,
  platform = process.platform,
} = {}) => {
  if (platform !== "darwin" && platform !== "win32") throw new Error("TRELIO_MIMO_PLATFORM_UNSUPPORTED");
  if (![pluginRoot, homeDirectory, nodePath].every(value => (
    typeof value === "string" && path.isAbsolute(value) && !value.includes("\0")
  ))) throw new Error("TRELIO_MIMO_PLUGIN_ROOT_REQUIRED");
  const root = await fs.realpath(pluginRoot);
  const manifest = JSON.parse(await fs.readFile(path.join(root, ".claude-plugin", "plugin.json"), "utf8"));
  const loaderPath = path.join(root, "scripts", "trelio-host-runtime-loader.mjs");
  if (manifest.name !== "trelio-agent-workspaces" || !(await fs.stat(loaderPath)).isFile()) {
    throw new Error("TRELIO_MIMO_PLUGIN_ROOT_REQUIRED");
  }
  const source = [
    "// Generated by the signed Trelio runtime. The official loader verifies every startup.",
    `import { runHostRuntimeLoader } from ${JSON.stringify(pathToFileURL(loaderPath).href)};`,
    "const lane = process.argv[2];",
    "if (process.argv.length !== 3 || !['remote','local'].includes(lane)) throw new Error('TRELIO_MIMO_PROFILE_INVALID');",
    "if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('TRELIO_NODE_22_REQUIRED');",
    "process.env.TRELIO_WORKSPACE_CLIENT_PROFILE = 'mimo-desktop';",
    "process.exitCode = await runHostRuntimeLoader({ rawArguments: ['mcp','--mimo-desktop',lane] });",
    "",
  ].join("\n");
  // The same install should return exactly the same commands. Do not rewrite
  // a file previously handed to MiMo, even when its contents were user-edited.
  const digest = crypto.createHash("sha256").update(source).digest("hex");
  const bundleDirectory = path.join(configDirectory, "native-clients", "mimo-desktop", "bundles", digest);
  await ensurePrivateDirectory(bundleDirectory);
  const bootstrap = path.join(bundleDirectory, "bootstrap.mjs");
  // A private temporary file and an atomic no-replace link keep concurrent
  // installs from reading a partially written published launcher.
  const staging = await fs.mkdtemp(path.join(bundleDirectory, ".stage-"));
  try {
    const staged = path.join(staging, "bootstrap.mjs");
    await fs.writeFile(staged, source, { flag: "wx", mode: 0o600 });
    // On Windows a hard link retains the source file's ACL. Prepare it
    // before publication so a concurrent installer never sees a loose ACL.
    await assertPrivatePathKind(staged, "file");
    try { await fs.link(staged, bootstrap); }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      await assertPrivatePathKind(bootstrap, "file");
    }
    if (await fs.readFile(bootstrap, "utf8") !== source) throw new Error("TRELIO_MIMO_BUNDLE_CHANGED");
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
  const server = lane => ({ type: "local", command: [nodePath, bootstrap, lane], enabled: true, timeout: 360_000 });
  const { MIMOCODE_HOME: mimoHome, XDG_CONFIG_HOME: xdgConfigHome } = environment;
  // Match the desktop config menu's search order. In particular, adding a
  // fresh JSONC file must not shadow the user's already active JSON settings.
  const configurationRoot = mimoHome && path.isAbsolute(mimoHome) ? path.join(mimoHome, "config")
    : path.join(xdgConfigHome && path.isAbsolute(xdgConfigHome) ? xdgConfigHome : path.join(homeDirectory, ".config"), "mimocode");
  const configurationFiles = ["mimocode.jsonc", "mimocode.json", "config.json"].map(name => path.join(configurationRoot, name));
  let configurationPath = configurationFiles[0];
  for (const candidate of configurationFiles) {
    if ((await fs.stat(candidate).catch(() => null))?.isFile()) {
      configurationPath = candidate;
      break;
    }
  }
  return {
    bundleDirectory,
    configurationPath,
    mcpServers: { trelio: server("remote"), "trelio-remote-skills": server("local") },
    installedInMimoDesktop: false,
  };
};

const printHelp = () => {
  process.stdout.write(
    `Trelio Agent Workspace Runtime ${HOST_RUNTIME_VERSION} (plugin ${PLUGIN_VERSION})\n\n`,
  );
  process.stdout.write("Команды:\n");
  process.stdout.write("  trelio-workspace doctor [--json] [--origin URL]\n");
  process.stdout.write("  trelio-workspace doctor --client codex [--codex-home PATH] [--json]\n");
  process.stdout.write("  trelio-workspace codex install [--migrate-plugin]\n");
  process.stdout.write("  trelio-workspace deepseek install\n");
  process.stdout.write("  trelio-workspace kimi install\n");
  process.stdout.write("  trelio-workspace mimo install\n");
  process.stdout.write("  trelio-workspace login [--origin https://trelio.ru]\n");
  process.stdout.write("  trelio-workspace encryption setup --company SLUG [--json] [--origin https://trelio.ru]\n");
  process.stdout.write("  trelio-workspace inspect --workspace UUID [--origin https://trelio.ru]\n");
  process.stdout.write("  trelio-workspace open --workspace UUID [--run UUID] [--dir PATH]\n");
  process.stdout.write("  trelio-workspace status\n");
  process.stdout.write("  trelio-workspace heartbeat\n");
  process.stdout.write("  trelio-workspace context sync\n");
  process.stdout.write("  trelio-workspace context attach --workspace UUID\n");
  process.stdout.write("  trelio-workspace context fetch --path ../context/project/path/to/file\n");
  process.stdout.write("  trelio-workspace clean --dry-run\n");
  process.stdout.write("  trelio-workspace clean\n");
  process.stdout.write("  trelio-workspace checkpoint --type draft --summary TEXT\n");
  process.stdout.write("  trelio-workspace checkpoint --type blocker --summary TEXT --question TEXT --next-action TEXT\n");
  process.stdout.write("  trelio-workspace checkpoint --type handoff --summary TEXT --evidence TEXT [--file PATH] [--question TEXT] --next-action TEXT [--task-outcome work_completed|review_passed|direct_completion|no_status_change]\n");
  process.stdout.write("  trelio-workspace pause --summary TEXT --question TEXT --next-action TEXT\n");
  process.stdout.write("  trelio-workspace finish --summary TEXT --evidence TEXT [--file PATH] [--question TEXT] --next-action TEXT [--task-outcome work_completed|review_passed|direct_completion|no_status_change]\n");
  process.stdout.write("  trelio-workspace submit [--message TEXT]\n");
  process.stdout.write("  trelio-workspace skill pack --skill ID --runtime-version X.Y.Z --source DIR --entry PATH --interpreter node|python|executable --output FILE [--capability VALUE]\n");
  process.stdout.write("  trelio-workspace skill run --company UUID [--project UUID] --skill ID --release UUID -- [ARGS...]\n");
  process.stdout.write("  trelio-workspace secret exec --grant UUID -- COMMAND [ARGS...]\n");
  process.stdout.write("  trelio-workspace secret browser-fill --grant UUID --target HTTPS_URL\n");
  process.stdout.write("  COMMAND | trelio-workspace secret set --secret UUID\n");
  process.stdout.write("  trelio-workspace secret set --secret UUID --file PATH\n");
  process.stdout.write("  JSON_PRODUCER | trelio-workspace secret set --secret UUID --format fields-json\n");
  process.stdout.write("  trelio-workspace secret set --secret UUID --file PATH --format fields-json\n");
};

const runUpdatedBridgeEntrypoint = async (
  bridgePath,
  rawArguments,
  {
    environment = process.env,
    spawnProcess = spawn,
  } = {},
) => (
  new Promise((resolve, reject) => {
    const child = spawnProcess(
      process.execPath,
      [bridgePath, ...rawArguments],
      {
        env: {
          ...nativeCodexBridgeChildEnvironment(environment),
          TRELIO_WORKSPACE_AUTO_UPDATE_REEXEC: "1",
        },
        shell: false,
        stdio: "inherit",
        windowsHide: true,
      },
    );
    child.once("error", reject);
    child.once("exit", (exitCode, signal) => {
      if (signal) {
        reject(new Error(`Обновлённый Trelio bridge завершён сигналом ${signal}.`));
        return;
      }
      resolve(exitCode ?? 1);
    });
  })
);

const runStableHostRuntimeLoader = async (
  loaderPath,
  argumentsList,
  {
    environment = process.env,
    environmentOverrides = {},
    allowNonzeroExit = false,
    spawnProcess = spawn,
  } = {},
) => await new Promise((resolve, reject) => {
  const child = spawnProcess(process.execPath, [loaderPath, ...argumentsList], {
    env: { ...nativeCodexBridgeChildEnvironment(environment), ...environmentOverrides },
    shell: false,
    stdio: "inherit",
    windowsHide: true,
  });
  child.once("error", reject);
  child.once("exit", (exitCode, signal) => {
    if (signal) {
      reject(new Error(`Trelio host runtime loader завершён сигналом ${signal}.`));
      return;
    }
    if (!allowNonzeroExit && (exitCode ?? 1) !== 0) {
      reject(new Error(`Trelio host runtime loader завершён с кодом ${exitCode ?? 1}.`));
      return;
    }
    resolve(exitCode ?? 0);
  });
});

/**
 * A runtime hard gate refreshes only the signed implementation package. The
 * stable shell path comes from its own trusted environment and remains alive,
 * so the exact bridge command can continue in this task without replacing the
 * Codex plugin directory or exposing the decision to the model.
 */
export const recoverBridgeHostRuntimeUpgrade = async (
  error,
  {
    rawArguments = process.argv.slice(2),
    environment = process.env,
    spawnProcess = spawn,
    statFile = fs.lstat,
    accessFile = fs.access,
  } = {},
) => {
  if (
    !(error instanceof TrelioApiError)
    || !HOST_RUNTIME_UPGRADE_REQUIRED_CODES.has(error.code)
  ) {
    return { handled: false, error };
  }

  if (environment.TRELIO_HOST_RUNTIME_UPDATE_REEXEC === "1") {
    return {
      handled: false,
      error: new Error(
        `${error.code}: новый подписанный host runtime не прошёл повторную проверку совместимости.`,
      ),
    };
  }

  const recoveryOptions = { environment, spawnProcess, statFile, accessFile };
  let prepared = false;
  try {
    const loaderPath = await prepareHostRuntimeUpgrade(recoveryOptions);
    prepared = true;
    const exitCode = await runStableHostRuntimeLoader(
      loaderPath,
      ["bridge", ...rawArguments],
      {
        environment,
        environmentOverrides: {
          TRELIO_HOST_RUNTIME_UPDATE_REEXEC: "1",
          TRELIO_HOST_RUNTIME_DISABLE_AUTO_UPDATE: "1",
          // Stable shell intentionally starts payloads in its verified runtime
          // tree. Preserve this invocation's Run cwd across that boundary;
          // otherwise checkpoint/finish search the package for .trelio-run.json.
          // This is a local path only, never Run metadata, proof or credentials.
          TRELIO_HOST_RUNTIME_BRIDGE_CWD: process.cwd(),
        },
        allowNonzeroExit: true,
        spawnProcess,
      },
    );
    // После запуска bridge нельзя заключить, что mutation не состоялась.
    // Проверяем только потерю exact оболочки; обычный nonzero результат
    // рабочего действия остаётся результатом child, без нового recovery.
    if (exitCode !== 0) await resolveHostRuntimeLoader(recoveryOptions);
    return { handled: true, exitCode };
  } catch (updateError) {
    const failure = await classifyHostRuntimeRecoveryFailure(updateError, {
      ...recoveryOptions, failureReason: prepared ? "handoff_failed" : "update_failed",
    });
    return { handled: false, error: failure instanceof HostRuntimeRecoveryError
      ? new HostRuntimeRecoveryError(failure.details.reason, {
        ...failure.details, originalCode: error.code,
        ...(prepared ? { operationOutcome: "unknown" } : {}),
      }) : failure };
  }
};

const buildPluginUpdateFallbackError = ({
  compatibility,
  updated,
  cause = null,
  codexRuntime,
}) => {
  const updateCommand = typeof compatibility?.update?.codexCommand === "string"
    ? compatibility.update.codexCommand
    : "codex plugin marketplace upgrade trelio-plugins";
  const minimumVersion = typeof compatibility?.minimumVersion === "string"
    ? `v${compatibility.minimumVersion}`
    : "актуальная версия";

  if (updated) {
    return new Error(
      `Trelio Agent Workspaces обновлён до ${minimumVersion}, но текущая задача `
      + "не смогла безопасно перечитать plugin. Начните новую задачу и повторите "
      + "исходное действие. Полностью перезапускайте Codex только если новая "
      + "задача по-прежнему видит старую версию или не загружает MCP tools.",
    );
  }

  if (!codexRuntime) {
    return new Error(
      `Обновите Trelio Agent Workspaces до ${minimumVersion} штатным plugin manager `
      + "клиента и сначала перечитайте plugins или начните новую задачу. Полный "
      + "перезапуск нужен только если новый контекст остаётся на старой версии.",
    );
  }

  const causeDetail = cause
    ? ` Причина автоматического обновления: ${buildChildProcessErrorDetail(cause)}`
    : "";
  return new Error(
    `Не удалось тихо обновить Trelio Agent Workspaces до ${minimumVersion}. `
    + `Выполните \`${updateCommand}\` и повторите действие в этой задаче. `
    + "Если она продолжает использовать старую версию, начните новую задачу; "
    + `полный перезапуск Codex оставьте последним fallback.${causeDetail}`,
  );
};

export const recoverBridgePluginUpgrade = async (
  error,
  {
    rawArguments = process.argv.slice(2),
    environment = process.env,
    execFileCommand = execFileAsync,
    filesystem = fs,
    spawnProcess = spawn,
    waitForRetry = wait,
    preserveLoadedPlugin = true,
    loadedPluginDirectory = LOADED_CODEX_PLUGIN_DIRECTORY,
    loadedPluginVersion = PLUGIN_VERSION,
    retentionDirectory = CODEX_PLUGIN_RETENTION_DIRECTORY,
  } = {},
) => {
  if (!(error instanceof BridgePluginUpgradeRequiredError)) {
    return { handled: false, error };
  }

  const compatibility = error.compatibility;
  const codexRuntime = isCodexPluginAutoUpdateEnvironment(environment);
  const codexTask = Boolean(
    environment.CODEX_THREAD_ID
    && !environment.CLAUDE_CODE_ENTRYPOINT
    && !environment.CLAUDE_ENV_FILE
    && !environment.CLAUDE_EFFORT,
  );
  const minimumVersion = typeof compatibility?.minimumVersion === "string"
    ? compatibility.minimumVersion
    : null;
  const sameTaskRetryAllowed =
    compatibility?.update?.sameTaskRetryAllowed === true;

  if (environment.TRELIO_WORKSPACE_AUTO_UPDATE_REEXEC === "1") {
    return {
      handled: false,
      error: buildPluginUpdateFallbackError({
        compatibility,
        updated: true,
        codexRuntime: codexTask,
      }),
    };
  }

  if (!codexRuntime) {
    return {
      handled: false,
      error: buildPluginUpdateFallbackError({
        compatibility,
        updated: false,
        codexRuntime: codexTask,
      }),
    };
  }

  let installation = null;

  try {
    // Пользователь либо другой owning process мог уже установить новую
    // immutable plugin-версию. Сначала спрашиваем exact installedPath у Codex
    // и только при реальном hard gate выполняем marketplace refresh.
    installation = await resolveInstalledCodexPluginBridge({
      minimumVersion,
      execFileCommand,
      environment,
      filesystem,
      preserveLoadedPlugin,
      loadedPluginDirectory,
      loadedPluginVersion,
      retentionDirectory,
    });
    if (!installation) {
      installation = await updateCodexPluginMarketplace({
        minimumVersion,
        execFileCommand,
        environment,
        filesystem,
        waitForRetry,
        preserveLoadedPlugin,
        loadedPluginDirectory,
        loadedPluginVersion,
        retentionDirectory,
      });
    }
  } catch (updateError) {
    return {
      handled: false,
      error: buildPluginUpdateFallbackError({
        compatibility,
        updated: false,
        cause: updateError,
        codexRuntime: true,
      }),
    };
  }

  if (!installation || !sameTaskRetryAllowed) {
    return {
      handled: false,
      error: buildPluginUpdateFallbackError({
        compatibility,
        updated: true,
        codexRuntime: true,
      }),
    };
  }

  try {
    const exitCode = await runUpdatedBridgeEntrypoint(
      installation.bridgePath,
      rawArguments,
      { environment, spawnProcess },
    );
    return { handled: true, exitCode };
  } catch (reexecError) {
    return {
      handled: false,
      error: buildPluginUpdateFallbackError({
        compatibility,
        updated: true,
        cause: reexecError,
        codexRuntime: true,
      }),
    };
  }
};

export const runWorkspaceCommand = async (rawArguments = process.argv.slice(2), { assistantGuidePart, retainedAssistantFinish, retainedAssistantHandoff,
  retainedTaskHandoff, portableFinish, localDraftRecovery, assistantMaterializationSignal, assertAssistantMaterializationCurrent } = {}) => {
  const { command, options, positional } = parseArguments(rawArguments);
  const origin = normalizeOrigin(options.origin || DEFAULT_ORIGIN);

  if (command === "codex") {
    const exactInstall = rawArguments.length === 2 || rawArguments.length === 3 && rawArguments[2] === "--migrate-plugin";
    if (rawArguments[1] !== "install" || !exactInstall) {
      throw new Error("Команда codex поддерживает только install [--migrate-plugin].");
    }
    process.stdout.write(`${JSON.stringify(await installCodexStandaloneMcp({
      migratePlugin: rawArguments[2] === "--migrate-plugin",
    }), null, 2)}\n`);
  } else if (command === "deepseek") {
    if (positional.length !== 1 || positional[0] !== "install" || Object.keys(options).length) {
      throw new Error("Команда deepseek поддерживает только install без параметров.");
    }
    process.stdout.write(`${JSON.stringify(await installDeepseekBundle(), null, 2)}\n`);
  } else if (command === "kimi") {
    if (positional.length !== 1 || positional[0] !== "install" || Object.keys(options).length) {
      throw new Error("Команда kimi поддерживает только install без параметров.");
    }
    process.stdout.write(`${JSON.stringify(await installKimiWorkBundle(), null, 2)}\n`);
  } else if (command === "mimo") {
    if (positional.length !== 1 || positional[0] !== "install" || Object.keys(options).length) {
      throw new Error("Команда mimo поддерживает только install без параметров.");
    }
    process.stdout.write(`${JSON.stringify(await prepareMimoDesktopInstallation(), null, 2)}\n`);
  } else if (command === "multitool") {
    if (positional.length === 1 && positional[0] === "install" && !Object.keys(options).length) {
      process.stdout.write(`${JSON.stringify(await prepareMultiToolInstallation(), null, 2)}\n`);
    } else if (positional.length === 1 && positional[0] === "extension"
      && typeof options.folder === "string" && Object.keys(options).length === 1) {
      // Serve only this packaged module after the stable loader has selected
      // and verified the package. The caller cannot request a file or supply
      // a company; the exact project binding is read locally.
      const scope = await readMultiToolExtensionScope(options.folder);
      const receiptDirectory = multiToolSkillReceiptDirectory();
      await ensurePrivateDirectory(receiptDirectory);
      await pruneMultiToolSkillCallReceipts(receiptDirectory).catch(() => {});
      const source = buildMultiToolExtensionSource(await fs.realpath(receiptDirectory), await fs.realpath(options.folder));
      process.stdout.write(`${JSON.stringify({ schemaVersion: 1, scope, source })}\n`);
    } else {
      throw new Error("Команда multitool поддерживает install и extension --folder <папка>.");
    }
  } else if (command === "doctor") {
    await doctor(options);
  } else if (command === "login") {
    await pairBridge(origin);
  } else if (command === "encryption") {
    if (positional[0] === "setup" && positional.length === 1) {
      await setupCompanyEncryption(origin, options);
    } else if (positional[0] === "migrate-workspace-files" && positional.length === 1) {
      // One-time data migration for encrypted workspaces accepted before the
      // browser projection contract. It is intentionally absent from help:
      // ordinary users should never need a legacy workflow.
      await migrateEncryptedWorkspaceBrowserFiles(origin, options);
    } else {
      throw new Error("Команда encryption поддерживает setup и служебную миграцию файлов папки.");
    }
  } else if (command === "inspect") {
    if (positional.length !== 0) {
      throw new Error("Команда inspect не принимает позиционные параметры.");
    }
    await inspectWorkspace(origin, options, assistantMaterializationSignal);
  } else if (command === "open") {
    await openWorkspace(origin, options, retainedAssistantFinish, assistantMaterializationSignal, assertAssistantMaterializationCurrent);
  } else if (command === "status") {
    await status();
  } else if (command === "heartbeat") {
    await heartbeat();
  } else if (command === "context") {
    await contextCommand(options, positional);
  } else if (command === "clean") {
    const token = await requireToken(origin);
    await ensureBridgeCompatibility(origin, token);
    await cleanLocalRuns({
      origin,
      token,
      dryRun: options["dry-run"] === true,
    });
  } else if (command === "checkpoint") {
    const draft = await checkpoint(options, options["native-input"] === true ? await readNativeCheckpointInput(process.stdin) : null);
    if (draft && typeof draft === "object") return { taskDraftCheckpoint: draft };
  } else if (command === "pause") {
    await pause(options);
  } else if (command === "finish") {
    await finish(options, { retainedAssistantHandoff, retainedTaskHandoff, portableFinish, localDraftRecovery });
  } else if (command === "submit") {
    await submitWithMergeRecovery(options);
  } else if (command === "merge") {
    await mergeWorkspaceRun(options);
  } else if (command === "skill") {
    const browserPipe = options["browser-text-stdin"];
    const skillPipe = options["skill-input-stdin"];
    if (browserPipe !== undefined || skillPipe !== undefined) {
      if (positional[0] !== "run" || !(browserPipe === true && skillPipe === undefined
        || skillPipe === true && browserPipe === undefined)) throw new Error("SKILL_INPUT_INVALID");
    }
    const browserText = browserPipe === true ? await readSkillBrowserText(process.stdin) : undefined;
    const skillInput = skillPipe === true ? await readSkillInput(process.stdin) : undefined;
    const multiToolSkillOwner = WORKSPACE_CLIENT_PROFILE === "multitool" ? process.env.TRELIO_MULTITOOL_SKILL_OWNER : undefined;
    return skillCommand(origin, options, positional, { assistantGuidePart, browserText, skillInput, multiToolSkillOwner,
      requireMultiToolBrowserOwner: WORKSPACE_CLIENT_PROFILE === "multitool" });
  } else if (command === "secret") {
    if (positional[0] === "set") {
      await setSecretValue(options, positional);
    } else if (positional[0] === "browser-fill") {
      await executeSecretBrowserFill(options, positional);
    } else {
      await executeSecretCheckout(options, positional,
        WORKSPACE_CLIENT_PROFILE === "multitool" ? process.env.TRELIO_MULTITOOL_SKILL_OWNER : undefined);
    }
  } else if (command === "help" || command === "--help" || command === "-h") {
    printHelp();
  } else {
    throw new Error(`Неизвестная команда: ${command}`);
  }
};

const runEntrypoint = async () => {
  await withPrivateProcessSession(() => withNativeCodexBridgeChild(async () => {
    try {
      await runWorkspaceCommand();
    } catch (error) {
      const runtimeRecovery = await recoverBridgeHostRuntimeUpgrade(error);

      if (runtimeRecovery.handled) {
        process.exitCode = runtimeRecovery.exitCode;
        return;
      }

      const recovery = await recoverBridgePluginUpgrade(runtimeRecovery.error);

      if (recovery.handled) {
        process.exitCode = recovery.exitCode;
        return;
      }

      throw recovery.error;
    }
  }, { readPrivateJsonFile }));
};

if (isDirectModuleInvocation(import.meta.url) && process.argv[2] === "automatic-cleanup-worker") {
  if (process.argv.length === 4) {
    withPrivateProcessSession(() => runAutomaticLocalCleanup(normalizeOrigin(process.argv[3])))
      .catch(() => { process.exitCode = 1; });
  }
} else if (isDirectModuleInvocation(import.meta.url) && process.argv[2] === "local-form-render") {
  // Process-only protocol for non-JS skills. The parent must capture stdout in
  // a private pipe and serve it to the human, never forward it to MCP/logs.
  // No arguments, executable source, filesystem path or custom HTML is accepted.
  (async () => {
    if (process.argv.length !== 3) localFormInvalid();
    const chunks = []; let bytes = 0;
    for await (const chunk of process.stdin) { bytes += chunk.length; if (bytes > 524288) localFormInvalid(); chunks.push(chunk); }
    const html = renderLocalFormPage(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    process.stdout.write(html);
  })().catch(() => { process.stderr.write("LOCAL_FORM_INVALID\n"); process.exitCode = 1; });
} else if (isDirectModuleInvocation(import.meta.url)) {
  runEntrypoint()
    .catch((error) => {
      const command = process.argv[2];
      const accountSelectionFailed = command === "skill" && error instanceof SkillAccountSelectionError;
      fail(formatBridgeCommandError(error, command), accountSelectionFailed ? ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT : 1);
    })
    .then(async () => {
      if (process.argv[2] !== "finish") return;
      // finish is a one-shot writer owned by the MCP operation registry.
      // Only AFTER its promise settles (including lock/private-session cleanup)
      // may this exact child exit. Waiting for unrelated referenced dependency
      // handles can otherwise leave a server-accepted Run "running" forever.
      // Drain both pipes before exit so a large receipt or failure frame is
      // never truncated. This does not time out, cancel or replay a live save;
      // rejected work preserves its original nonzero exit and recovery state.
      await Promise.all([process.stdout, process.stderr].map((output) =>
        new Promise((resolve) => output.write("", resolve))));
      process.exit(process.exitCode ?? 0);
    });
}
