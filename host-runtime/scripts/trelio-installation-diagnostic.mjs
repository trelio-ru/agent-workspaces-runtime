/**
 * Build the model-visible installation/onboarding plan from host-owned facts.
 *
 * The stable plugin must retain human authority and client-specific UI wording,
 * but it should not have to reimplement the Node/Git/plugin/pairing state
 * machine in Markdown. This module deliberately performs no mutations: it
 * converts the exact doctor and Codex-routing results into ordered, typed next
 * actions that a bundled skill can apply under its existing confirmation rules.
 */

import {
  CODEX_RUNTIME_LOCAL_NAMESPACE, CODEX_RUNTIME_REMOTE_NAMESPACE, CODEX_RUNTIME_ROUTING_INSTRUCTIONS,
  CODEX_RUNTIME_UNIFIED_ROUTING_INSTRUCTIONS,
  CODEX_TRELIO_DIRECT_TOOL_INSTRUCTIONS, CODEX_TRELIO_DIRECT_TOOL_NAMESPACES,
} from "./trelio-codex-routing.mjs";
import { DEEPSEEK_HARNESS_VERSION_RANGE, DEEPSEEK_HARNESS_QUALIFIED_VERSION } from "./trelio-component-versions.mjs";

export const TRELIO_INSTALLATION_DIAGNOSTIC_TOOL_NAME = "diagnose_trelio_installation";

const requiresClientRestart = (requiredActions) => requiredActions.some((action) => (
  action.restartRequired === true || action.plan?.restartRequired === true
));

const buildTrelioConnectionRecovery = (read, requiredActions, codexMcpRuntime) => ({
  state: read.state === "client_read_required" ? "verify_current_client_tools" : read.state,
  connectionRetried: false,
  restartRequired: requiresClientRestart(requiredActions),
  instructions: codexMcpRuntime
    ? "Если liveVerification.read предлагает nextCall, выполни одно штатное чтение в текущем чате через direct или Code Mode. При точном отказе следуй его причине. Восстановление клиента нужно при сбое MCP или если загруженный runtime поддерживает нужный инструмент, но клиент не выдаёт его ни на одном доступном маршруте."
    : "Если план чтения предлагает nextCall, проверь direct schema и выполни одно штатное чтение в текущем чате. При отсутствии schema перейди к восстановлению для фактического клиента. Тайм-аут анонимного запроса описывает только этот запрос. Без наблюдаемого client blocker или exact requiredAction не советуй restart. Login, pairing и переустановка требуют отдельных оснований.",
});

const CLAUDE_TRELIO_MCP_SERVER = "plugin:trelio-agent-workspaces:trelio";
const CLAUDE_TRELIO_LOGIN_COMMAND = `claude mcp login ${CLAUDE_TRELIO_MCP_SERVER}`;

// Only the owning chat can inspect or start its native OAuth flow. Missing
// tools do not prove auth failure, and the doctor must remain read-only.
// macOS Claude CLI needs a terminal to open the browser automatically. The
// PTY wraps the exact native command and keeps OAuth URLs out of tool output.
// The direct stdio launcher owns browser OAuth. Claude's HTTP login command
// can only repair a legacy plugin registration and would create a second flow.
const buildClaudeOAuthRecovery = standalone => standalone ? {
  serverName: "fippo",
  connectTool: "fippo_connect",
  inventoryCommand: "claude mcp list",
  instructions: "Проверь list_companies в текущем чате. Если требуется вход, вызови fippo_connect один раз, дождись подтверждения в браузере и повтори list_companies. Если инструменты отсутствуют, проверь оба MCP-сервера и открой новую локальную сессию с той же папкой.",
} : ({
  serverName: CLAUDE_TRELIO_MCP_SERVER,
  connectTool: "trelio_connect",
  inventoryCommand: "claude mcp list",
  loginCommand: CLAUDE_TRELIO_LOGIN_COMMAND,
  macosBashCommand: `/usr/bin/script -q /dev/null ${CLAUDE_TRELIO_LOGIN_COMMAND} </dev/null >/dev/null 2>&1`,
  instructions: [
    "Проверь list_companies. Если доступен trelio_connect точного сервера и он требует входа, вызови этот MCP-инструмент в текущем чате. Он сам откроет браузер и дождётся callback.",
    "Если trelio_connect недоступен, проверь inventoryCommand в выбранной папке. Применяй команды ниже только к подтверждённой прежней HTTP-регистрации. Отсутствие инструмента или работающий stdio сами по себе не доказывают состояние OAuth.",
    "Если пользователь попросил подключение или восстановление и точный сервер показывает Needs authentication, а OAuth ещё не запущен, сам запусти его один раз из этой папки через доступный Claude CLI. На macOS из Bash выполни macosBashCommand, на Windows запусти loginCommand в локальной консоли с ожиданием завершения. Если доступный CLI найден по абсолютному пути, используй его вместо claude. Пользователь только входит в браузере и подтверждает доступ. Не поручай ему запуск команды и не передавай OAuth URL, callback, коды или токены в чат.",
    "После завершения повтори list_companies в текущем чате. Если сервер Connected, а инструмент всё ещё отсутствует, продолжи в новой локальной сессии с той же папкой без повторного входа. Если CLI недоступен, не видит сервер или запуск запрещён, сообщи наблюдённую причину и укажи штатное окно подключения выбранного сервера в Claude Desktop.",
  ].join(" "),
});

const CLIENT_KINDS = new Set(["codex", "claude-code", "cursor", "antigravity", "deepseek-harness", "kimi-work", "multitool", "mimo-desktop", "minimax-code", "opencode-desktop"]);
const INTENTS = new Set(["diagnostics", "onboarding"]);

export class TrelioInstallationDiagnosticError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "TrelioInstallationDiagnosticError";
    this.code = code;
  }
}

/**
 * Prepare one ordinary native read, without executing it from the local MCP.
 * Only the owning client sees the tools available to the current turn and can
 * dispatch an ordinary read with its proof. A doctor or a cached catalogue
 * cannot replace that evidence. Keeping selection here avoids asking the model
 * to reconstruct tool names/arguments or mistake an untested read for a failure.
 */
export const normalizeDiagnosticReadTarget = (value) => {
  if (value === undefined) return null;
  if (value === null || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some((key) => !["companySlug", "projectSlug", "taskNumber"].includes(key))
    || typeof value.companySlug !== "string" || !/^[a-z0-9_-]{1,120}$/u.test(value.companySlug)
    || (value.projectSlug !== undefined && (typeof value.projectSlug !== "string" || !/^[a-z0-9_-]{1,120}$/u.test(value.projectSlug)))
    || (value.taskNumber !== undefined && (value.projectSlug === undefined
      || !["string", "number"].includes(typeof value.taskNumber)
      || !/^[1-9][0-9]{0,9}$/u.test(String(value.taskNumber))))) {
    throw new TrelioInstallationDiagnosticError(
      "TRELIO_INSTALLATION_DIAGNOSTIC_INVALID_INPUT",
      "readTarget requires exact companySlug, optional projectSlug and a positive taskNumber with projectSlug.",
    );
  }
  return {
    companySlug: value.companySlug,
    ...(value.projectSlug !== undefined ? { projectSlug: value.projectSlug } : {}),
    ...(value.taskNumber !== undefined ? { taskNumber: value.taskNumber } : {}),
  };
};

const buildDiagnosticReadVerification = ({ clientKind, readTarget, workingFolder, requiredActions, codexMcpRuntime, prerequisitesChecked = true }) => {
  const target = normalizeDiagnosticReadTarget(readTarget ?? workingFolder?.scope);
  const nextCall = target
    ? { toolName: target.taskNumber !== undefined ? "get_task" : "get_agent_instructions", arguments: target }
    : { toolName: "list_companies", arguments: {} };
  // Git is required for Workspace work, not for a remote task/rules read.
  // Conversely an established hook/routing/process blocker must be resolved
  // before a protected read. Anonymous reachability measures a separate
  // request and cannot decide whether the client's normal MCP route works.
  const blockers = requiredActions.filter((action) => action.code !== "INSTALL_STANDALONE_GIT").map(({ code }) => code);
  const state = blockers.length ? "prerequisite_action_required"
    : !prerequisitesChecked ? "prerequisites_not_checked" : "client_read_required";
  return {
    state,
    readResult: "not_checked",
    invocation: codexMcpRuntime ? "direct_or_code_mode" : "direct",
    ...(clientKind === "codex" ? { namespace: codexMcpRuntime ? CODEX_RUNTIME_REMOTE_NAMESPACE : "mcp__trelio" } : {}),
    targetSource: readTarget ? "request" : target ? "existing_folder_binding" : "company_discovery",
    nextCall: state === "client_read_required" ? nextCall : null,
    ...(blockers.length ? { prerequisiteActions: blockers } : {}),
    insufficientEvidence: [codexMcpRuntime ? "one_route_unavailable" : "empty_nested_ALL_TOOLS",
      "public_service_available", "server_ready", "cli_inventory"],
    instructions: codexMcpRuntime
      ? "Выполни nextCall в текущем чате через доступный маршрут указанного namespace. Если direct schema нет, проверь точный инструмент в Code Mode. После фактического отказа сохрани его причину, без shell/HTTP и повторов mutation. list_companies подтверждает OAuth, после него выбери exact scope для защищённого чтения. ACL/proof/E2EE действуют в обоих маршрутах."
      : "При state=client_read_required выполни nextCall обычным прямым MCP-вызовом в текущем чате, вне functions.exec. Пустой ALL_TOOLS не проверяет direct schema. До фактического ответа или точного отказа клиента чтение остаётся not_checked: не объявляй инструменты недоступными и не повторяй doctor вместо чтения. Если direct schema действительно отсутствует, укажи отсутствие direct schema и чтение not_checked; не выдумывай вызов и не обходи его shell/HTTP/local proxy. После успешного чтения продолжай исходную работу; list_companies проверяет только OAuth и требует затем выбрать exact scope. Обычные ACL/proof/E2EE и отдельный refresh существующей папки сохраняются; исходную mutation не повторяй.",
  };
};

const requireEnum = (value, allowed, fieldName) => {
  const normalized = String(value || "").trim();
  if (!allowed.has(normalized)) {
    throw new TrelioInstallationDiagnosticError(
      "TRELIO_INSTALLATION_DIAGNOSTIC_INVALID_INPUT",
      `${fieldName} содержит неподдерживаемое значение.`,
    );
  }
  return normalized;
};

/**
 * These are native-client recovery instructions, never a runtime repair action.
 * Unified MCP is registered directly in Codex. Even if files from an earlier
 * plugin installation exist on disk, a plugin toggle does not own this route.
 * On other routes the client must confirm its plugin actually owns the
 * connection before suggesting a toggle. A separate stdio process cannot
 * observe the owning chat or perform its config reload. Leave recovery
 * conditional on client evidence unless an exact action requires a restart.
 * Archive is excluded entirely: it can delete a chat's associated automation.
 */
const buildCodexMcpRecoveryInspection = ({ restartRequired, codexMcpRuntime, codexMcpUnified = false }) => ({
  state: "client_preflight_required",
  connectionRetried: false,
  restartRequired,
  userOptions: restartRequired || codexMcpUnified
    ? ["fully_quit_and_reopen_application"]
    : ["toggle_trelio_plugin", "fully_quit_and_reopen_application"],
  archiveRecoveryAllowed: false,
  appliesTo: "observed_client_tool_exposure_gap_or_failed_mcp_connection",
  evidence: {
    state: "not_checked",
    accepted: [codexMcpRuntime ? "tool_absent_from_available_current_turn_routes" : "direct_schema_absent_in_current_turn",
      "diagnosed_stale_or_failed_mcp_connection"],
    insufficient: [codexMcpRuntime ? "one_route_unavailable" : "empty_nested_ALL_TOOLS", "public_probe_timeout",
      "cli_inventory", "unsupported_operation_in_loaded_runtime"],
    instructions: [
      codexMcpRuntime
        ? "Проверь доступные маршруты текущего хода: direct и Code Mode. Если один не показывает инструмент, проверь другой, когда он есть. При доступном инструменте выполни обычное чтение. Если его нет, перед восстановлением MCP используй trelio_read для поддерживаемого чтения, когда этот маршрут доступен. Разбери точный ACL/OAuth/runtime-отказ по коду."
        : "Сначала проверь реально доступную direct schema текущего хода. Отсутствие только в ALL_TOOLS не является отсутствием инструмента. Если direct schema отсутствует даже при server ready, предложи восстановление выдачи tools; не приписывай серверу тайм-аут и не требуй ещё один doctor. Наличие schema ведёт к обычному direct read; его ACL/OAuth/hook-отказ разбирается по точному коду, а не через toggle.",
      "Предлагай варианты восстановления только после наблюдения из списка evidence.accepted. Успешное чтение завершает эту ветку. Если нужная операция ещё не поддерживается загруженным runtime, проверь опубликованную подписанную версию. Ошибка валидации операции и тайм-аут публичной проверки сами по себе не подтверждают сбой MCP. Отдельный обязательный restart выполняется на этапе, указанном в requiredAction.",
    ].join(" "),
  },
  preferred: {
    method: "config/mcpServer/reload",
    owner: "existing_codex_app_server",
    scope: "loaded_threads",
    availability: "not_checked",
    instructions: "Только через доступный штатный API текущего owner. Новый codex app-server не обновляет подключение старого процесса; private IPC, правка приложения и повторный OAuth ради reload запрещены.",
  },
  ...(!codexMcpUnified && { sameThreadFallback: {
    method: "toggle_trelio_plugin",
    state: restartRequired ? "not_applicable" : "requires_client_evidence",
    automatic: false,
    ...(!restartRequired && {
      instructions: "Предлагай выключить и снова включить сам плагин Fippo Agent Workspaces только после наблюдения из evidence.accepted и подтверждения, что текущее MCP-подключение предоставляет включённый плагин с доступным переключателем. Вернись в тот же чат. Не подменяй этот шаг правкой config, переустановкой плагина или изменением OAuth, pairing либо hook trust.",
    }),
  } }),
  restartAlternative: {
    method: "fully_quit_and_reopen_application",
    state: restartRequired ? "follow_required_action" : "requires_client_evidence",
    automatic: false,
    instructions: [
      "Предлагай полный выход, если его требует requiredAction, либо после наблюдения из evidence.accepted, когда штатный reload и применимый переключатель недоступны или не помогли.",
      "На Mac нажми правой кнопкой на значок ChatGPT в Dock и выбери «Завершить». На Windows открой меню значка рядом с часами и выбери «Выход». После запуска попроси написать «Продолжай» в том же чате.",
      "Закрытие окна или создание нового чата в прежнем процессе не являются полным выходом. Не повторяй уже выполненный restart без нового evidence и не завершай процессы автоматически.",
    ].join(" "),
  },
  verification: {
    checks: ["same_thread_preserved", "linked_schedules_preserved", "fresh_mcp_starting_then_ready",
      codexMcpRuntime ? "safe_read_in_target_thread" : "safe_direct_read_in_target_thread"],
    instructions: `После выбранного варианта вернись в тот же чат, проверь ${codexMcpRuntime ? "доступный маршрут" : "direct schema"} и одно безопасное обычное чтение с прежними ACL/proof/E2EE. ready подтверждает соединение, но не выдачу инструментов модели. Чат не архивировать, расписания не удалять/переносить/пересоздавать: unarchive их не восстанавливает. Не посылай сообщение в другой чат без отдельного разрешения и не повторяй mutation. Неизвестную проверку обозначь not_checked.`,
  },
});

const buildClientInspection = (clientKind, intent, requiredActions, codexMcpRuntime, codexMcpUnified, claudeMcp) => (
  clientKind === "codex"
    ? {
        // These are expected client capabilities, not observations made by
        // this stdio process. A disk config or successful MCP initialize cannot
        // tell us which tools the owner delivered to the current turn.
        toolExposure: {
          state: "not_checked",
          scope: "current_chat_model_tools",
          invocation: codexMcpRuntime ? "direct_or_code_mode" : "direct",
          expectedNamespaces: codexMcpRuntime
            ? [CODEX_RUNTIME_REMOTE_NAMESPACE, ...(codexMcpUnified ? [] : [CODEX_RUNTIME_LOCAL_NAMESPACE])]
            : [...CODEX_TRELIO_DIRECT_TOOL_NAMESPACES],
          nestedInventoryIsComplete: false,
          checks: codexMcpRuntime
            ? ["tool_available_on_current_route", "safe_read_result"]
            : ["direct_tool_schema_present", "safe_direct_read_result"],
          instructions: codexMcpUnified ? CODEX_RUNTIME_UNIFIED_ROUTING_INSTRUCTIONS
            : codexMcpRuntime ? CODEX_RUNTIME_ROUTING_INSTRUCTIONS : CODEX_TRELIO_DIRECT_TOOL_INSTRUCTIONS,
        },
        ...(!codexMcpRuntime && { hookDispatch: {
          scope: "owning_app_server_and_current_chat",
          checks: ["loaded_definition", "current_definition_trust_and_enabled", "effective_hooks_and_managed_only_policy", "pretooluse_started_and_completed"],
          instructions: "Сопоставь текущий чат и call_id с владеющим App Server, его версией, effective config и hook events. Версия CLI из PATH и новый дочерний codex.exe не доказывают версию/перезапуск owner. Имя dispatch из журнала не является tool_name hook; не выводи ошибку matcher из их различия. Если клиент не раскрывает эти сведения, сохрани unknown, без изменения trust/config/OAuth.",
        } }),
        ...(intent === "diagnostics" ? { mcpRecovery: buildCodexMcpRecoveryInspection({
          restartRequired: requiresClientRestart(requiredActions), codexMcpRuntime, codexMcpUnified,
        }) } : {}),
        ...(!codexMcpUnified && { pluginInventory: {
          command: "codex plugin list --json",
          proves: ["installed_plugin_version", "plugin_enabled_state"],
        } }),
        mcpInventory: {
          command: "codex mcp list --json",
          proves: ["remote_mcp_registration", "local_mcp_registration"],
          doesNotProve: ["oauth_bearer_usable", "hook_approved", "runtime_proof", "current_chat_model_tool_exposure"],
        },
      }
    : clientKind === "deepseek-harness" ? {
        nativeAdapter: { state: "not_checked", qualifiedVersion: DEEPSEEK_HARNESS_QUALIFIED_VERSION,
          supportedVersionRange: DEEPSEEK_HARNESS_VERSION_RANGE,
          checks: ["native_bundle_loaded", "current_request_provider_model", "safe_protected_read"],
          instructions: "Проверь native bundle в фактическом профиле Harness и текущие tools. OAuth выполняется trelio_connect, reauthorize=true только для замены отозванного/недостаточного grant. Не устанавливай Codex/Claude hooks. Успех CLI не доказывает protected read или сохранение. MCP Apps не поддержаны. Для защищённого ввода используй браузер Fippo." },
      } : clientKind === "multitool" ? {
        mcpInventory: {
          surface: "Мультитул · local MCP",
          proves: ["local_mcp_registration"],
          doesNotProve: ["oauth_bearer_usable", "safe_protected_read", "saving"],
        },
      } : ["mimo-desktop", "minimax-code", "opencode-desktop"].includes(clientKind) ? {
        mcpInventory: {
          surface: clientKind === "opencode-desktop" ? "OpenCode Desktop → MCP (mcp.servers)"
            : clientKind === "minimax-code" ? "MiniMax Code → Plugins · Skills → Manage → MCP"
            : "Xiaomi MiMo Desktop → Plugins → Configure MCP Servers",
          proves: ["remote_mcp_registration", "local_mcp_registration"],
          doesNotProve: ["oauth_bearer_usable", "safe_protected_read", "saving"],
        },
      } : ["cursor", "antigravity", "kimi-work"].includes(clientKind) ? {
        mcpInventory: {
          surface: clientKind === "kimi-work" ? "Kimi Work Plugins → Personal" : clientKind === "antigravity" ? "Antigravity Customizations" : "Cursor Plugins and MCP settings",
          proves: ["remote_mcp_registration", "local_mcp_registration"],
          doesNotProve: ["oauth_bearer_usable"],
        },
      } : {
        mcpInventory: {
          command: "claude mcp list",
          remoteServerName: claudeMcp ? "fippo" : CLAUDE_TRELIO_MCP_SERVER,
          localServerName: claudeMcp ? "fippo-remote-skills" : "plugin:trelio-agent-workspaces:trelio-remote-skills",
          proves: ["remote_mcp_registration", "local_mcp_registration"],
          doesNotProve: ["oauth_bearer_usable", ...(claudeMcp ? [] : ["hook_approved"]), "runtime_proof"],
        },
      }
);

const buildNodeAction = (local) => ({
  code: "INSTALL_NODE_RUNTIME",
  reasonCode: "TRELIO_NODE_22_REQUIRED",
  authority: "explicit_user_confirmation_required",
  minimumMajorVersion: local.node?.minimumMajorVersion ?? 22,
  platform: local.platform,
});

const buildGitAction = (local) => ({
  code: "INSTALL_STANDALONE_GIT",
  reasonCode: local.git?.code || "TRELIO_GIT_REQUIRED",
  authority: "client_or_os_approval",
  minimumVersion: local.git?.minimumVersion ?? "2.28.0",
  ...(local.git?.install ? { installationPlan: local.git.install } : {}),
});

const buildPluginAction = (local) => local.plugin?.installation === "claude_mcp" ? {
  code: "REVIEW_CLAUDE_MCP_CONFIGURATION",
  reasonCode: local.plugin.issues[0],
  issues: local.plugin.issues,
  authority: "claude_user_settings",
  nextStep: "Проверь прямую регистрацию MCP для Claude Code Local. Для восстановления или миграции регистрации используй bridge claude install и открой новую локальную сессию.",
} : ({
  code: "REPAIR_LOADED_PLUGIN_SHELL",
  reasonCode: "TRELIO_LOADED_PLUGIN_INCONSISTENT",
  authority: "plugin_manager",
  loadedVersion: local.plugin?.loadedVersion ?? null,
  issues: Array.isArray(local.plugin?.issues) ? local.plugin.issues : [],
  preserves: ["oauth", "bridge_pairing", "runtime_sessions"],
});

const buildCodexRoutingAction = (routing) => ({
  code: "REVIEW_CODEX_DIRECT_ROUTING",
  reasonCode: "TRELIO_CODEX_DIRECT_ROUTING_REQUIRED",
  authority: "separate_explicit_confirmation_required",
  plan: {
    planHash: routing.planHash,
    change: routing.change,
    missingNamespaces: routing.missingNamespaces,
    restartRequired: routing.restartRequired,
    verification: routing.verification,
  },
  apply: {
    toolName: "apply_codex_trelio_hook_routing",
    argumentsAfterConfirmation: {
      planHash: routing.planHash,
      confirmed: true,
    },
  },
});

const buildBlockedCodexRoutingAction = (routing) => ({
  code: "REPAIR_CODEX_DIRECT_ROUTING_MANUALLY",
  reasonCode: routing.error?.code || "TRELIO_CODEX_ROUTING_CONFIG_UNSUPPORTED",
  authority: "manual_user_edit_required",
  message: routing.error?.message || "Codex config нельзя безопасно изменить автоматически.",
  preserves: ["hook_trust", "oauth", "plugin_enabled_state"],
});

const buildRemovedLegacyMcpRestartAction = () => ({
  code: "RESTART_CODEX_AFTER_LEGACY_TRELIO_MCP_REMOVAL",
  reasonCode: "TRELIO_CODEX_LEGACY_MCP_REMOVED",
  authority: "client_restart_required",
  removedServerName: "trelio-mcp",
  restartRequired: true,
  nextStep: "Полностью перезапустите Codex/ChatGPT и повторите защищённое чтение Fippo в этом же чате.",
});

const buildBlockedLegacyMcpRemovalAction = (migration) => ({
  code: "REMOVE_LEGACY_TRELIO_MCP_REGISTRATION",
  reasonCode: migration.error?.code || "TRELIO_CODEX_LEGACY_MCP_REMOVAL_FAILED",
  authority: "automatic_repair_failed",
  serverName: "trelio-mcp",
  fallbackCommand: "codex mcp remove trelio-mcp",
  restartRequired: true,
  message: migration.error?.message || "Runtime не смог автоматически удалить legacy MCP server trelio-mcp.",
});

const buildBridgeConnectionAction = (connection) => ({
  code: connection?.status === "pairing_pending"
    ? "CONTINUE_BRIDGE_PAIRING"
    : "START_BRIDGE_PAIRING",
  reasonCode: connection?.issue || (
    connection?.status === "pairing_pending"
      ? "TRELIO_BRIDGE_PAIRING_PENDING"
      : "TRELIO_BRIDGE_NOT_CONFIGURED"
  ),
  authority: "normal_tool_approval_policy",
  call: {
    toolName: "continue_trelio_workspace_action",
    arguments: {
      schemaVersion: 1,
      operation: "login",
      parameters: {},
    },
  },
  followPairingRequest: {
    toolName: "approve_agent_workspace_bridge_pairing",
    useExactReturnedFields: ["pairingId", "deviceName"],
  },
});

/**
 * Project the verbose local doctor into the bounded facts needed by the model.
 * Absolute executable/config paths, hook hashes and observed command strings are
 * useful to the host doctor but do not participate in the repair decision.
 */
const buildLocalSummary = (local, clientKind) => ({
  schemaVersion: local.schemaVersion ?? 1,
  status: local.status ?? "unknown",
  platform: local.platform ?? "unknown",
  node: {
    status: local.node?.status ?? "unknown",
    version: local.node?.version ?? null,
    minimumMajorVersion: local.node?.minimumMajorVersion ?? 22,
  },
  git: {
    status: local.git?.status ?? "unknown",
    code: local.git?.code ?? null,
    version: local.git?.version ?? null,
    minimumVersion: local.git?.minimumVersion ?? "2.28.0",
    processPathReady: local.git?.status === "not_checked" ? null : local.git?.processPathReady === true,
  },
  plugin: {
    status: local.plugin?.status ?? "unknown",
    loadedVersion: local.plugin?.loadedVersion ?? null,
    manifests: {
      codexVersion: local.plugin?.manifests?.codexVersion ?? null,
      claudeVersion: local.plugin?.manifests?.claudeVersion ?? null,
      ...(clientKind === "cursor" ? { cursorVersion: local.plugin?.manifests?.cursorVersion ?? null } : {}),
      ...(clientKind === "antigravity" ? { antigravityVersion: local.plugin?.manifests?.antigravityVersion ?? null } : {}),
    },
    hooks: ["cursor", "antigravity", "deepseek-harness", "kimi-work", "multitool", "mimo-desktop", "minimax-code", "opencode-desktop"].includes(clientKind) ? { status: "not_applicable" } : {
      status: local.plugin?.hooks?.status ?? "unknown",
      preToolUseScope: local.plugin?.hooks?.preToolUseScope ?? null,
      toolRouting: local.plugin?.hooks?.toolRouting ?? { status: "unknown" },
      approvalStatus: local.plugin?.hooks?.approvalStatus ?? "client_managed_unknown",
      ...(local.plugin?.hooks?.component ? { component: local.plugin.hooks.component } : {}),
    },
    issues: Array.isArray(local.plugin?.issues) ? local.plugin.issues : [],
  },
  hostRuntime: {
    loadedVersion: local.hostRuntime?.loadedVersion ?? null,
  },
  ...(local.hookStartup ? { hookStartup: local.hookStartup } : {}),
  // Keep the actionable text once, in warnings, next to its exact effect.
  ...(local.secretBrowserAccessibility ? { secretBrowserAccessibility: {
    status: local.secretBrowserAccessibility.status,
    application: local.secretBrowserAccessibility.application,
    reasonCode: local.secretBrowserAccessibility.reasonCode,
  } } : {}),
  runtimeSessions: {
    status: local.runtimeSessions?.status ?? "unknown",
    ...(local.runtimeSessions?.status === "not_applicable" ? {} : local.runtimeSessions?.status === "not_checked"
      ? { issue: local.runtimeSessions.issue }
      : {
        activeCount: local.runtimeSessions?.activeCount ?? 0,
        pendingCount: local.runtimeSessions?.pendingCount ?? 0,
        expiredCount: local.runtimeSessions?.expiredCount ?? 0,
        invalidCount: local.runtimeSessions?.invalidCount ?? 0,
        registrationLockCount: local.runtimeSessions?.registrationLockCount ?? 0,
        staleRegistrationLockCount: local.runtimeSessions?.staleRegistrationLockCount ?? 0,
        omittedCount: local.runtimeSessions?.omittedCount ?? 0,
      }),
  },
  connection: {
    status: local.connection?.status ?? "unknown",
    deviceSessionConfigured: local.connection?.status === "not_checked" ? null : local.connection?.deviceSessionConfigured === true,
    pendingPairing: local.connection?.status === "not_checked" ? null : local.connection?.pendingPairing === true,
    issue: local.connection?.issue ?? null,
  },
  issues: Array.isArray(local.issues) ? local.issues : [],
});

// Both entrypoints must fence the same local failures before recommending a
// read. In particular a cold Windows worker failure is not repaired by a
// successful public HTTPS probe. Git remains irrelevant to a remote read.
const buildLocalRequiredActions = (local) => {
  const actions = [];
  if (local.hookStartup?.status === "attention") actions.push({
    code: "REVIEW_WINDOWS_HOOK_STARTUP_DIAGNOSTIC",
    authority: "read_only_diagnosis",
    reasonCode: "WINDOWS_HOOK_STARTUP_NOT_READY",
    nextStep: "Сохрани local.hookStartup: готовность worker и публичный HTTPS измерены независимо. Spawn не доказывает готовность PowerShell; поздняя готовность не укладывается в лимит hook. Сравнения зависят от прогрева. Причину уточняй по локальному отчёту, не повторяя protected read и не меняя Hooks, trust, OAuth, pairing, ACL или сертификаты. Успех диагностики не доказывает успех исходного вызова.",
  });
  if (local.node?.status !== "ready") actions.push(buildNodeAction(local));
  if (local.git?.status !== "ready") actions.push(buildGitAction(local));
  const component = local.plugin?.hooks?.component;
  if (component && component.status !== "ready") actions.push({
    code: "REVIEW_CODEX_HOOK_COMPONENT",
    authority: "plugin_manager_and_native_human_review",
    pluginId: component.pluginId,
    status: component.status,
    restartRequired: false,
    nextStep: component.status === "missing"
      ? "Установите отдельный компонент командой codex plugin add trelio-agent-workspaces-hooks@trelio-plugins --json и один раз просмотрите его hooks в Codex. Старое одобрение не переносится. Вернитесь в этот же чат и повторите защищённое чтение. Обновления основного плагина не меняют этот компонент."
      : component.status === "disabled"
        ? "Компонент Trelio Agent Workspaces Hooks отключён. Сохраните решение пользователя; включение и одобрение выполняются им в настройках Codex. Не переустанавливайте основной плагин и не переносите trust."
        : "Не подтверждены exact версия или файлы Trelio Agent Workspaces Hooks. Сохраните status и проверьте компонент штатным менеджером Codex; не копируйте trust, не перезаписывайте изменённые файлы и не повторяйте установку вслепую.",
  });
  if (!["ready", "not_applicable"].includes(local.plugin?.status)
    && (!component || local.plugin.issues?.some(code => code !== "CODEX_HOOK_COMPONENT_REQUIRED"))) actions.push(buildPluginAction(local));
  return actions;
};

/**
 * The frozen shell's bootstrap command has no clientKind/scope arguments and is
 * precisely what remains available when the local MCP tool is missing. Return
 * the SAME read and client-recovery plans here instead of a weaker doctor-only
 * paragraph. Do not infer the actual client from inherited Codex/Claude
 * environment or from co-installed manifests: the caller selects the
 * matching conditional branch. No disk config, owner IPC or business state is
 * read or changed by this pure projection; execution/evidence stay with the
 * current client, and an unknown routing check is never reported as ready.
 */
export const buildTrelioBootstrapVerification = ({ local }) => {
  const requiredActions = buildLocalRequiredActions(local);
  // Use the detected shell's admission profile for the conditional Codex branch.
  // This still does not identify the owning client's current turn or toolset.
  const codexMcpRuntime = local.plugin?.hooks?.runtimeAdmission === "codex_mcp";
  const readVerification = buildDiagnosticReadVerification({ clientKind: null, requiredActions, codexMcpRuntime });
  return {
    connectionRecovery: {
      ...buildTrelioConnectionRecovery(readVerification, requiredActions, codexMcpRuntime),
      clientInspection: "clientRecoveryByKind",
    },
    readVerification,
    clientRecoveryByKind: {
      clientKind: "not_checked",
      selection: codexMcpRuntime
        ? "Используй ветку фактического клиента. Для нового Codex MCP проверь доступный direct или Code Mode маршрут. Версия CLI сама не доказывает доступность инструментов."
        : "Используй только ветку фактического клиента. CLI не определяет clientKind, direct toolset или effective routing. Codex: обычный прямой MCP-вызов вне functions.exec; ветка codex применяется только после проверки её evidence. Для другого клиента используй его штатные возможности, не инструкции Codex.",
      codex: buildCodexMcpRecoveryInspection({ restartRequired: requiresClientRestart(requiredActions), codexMcpRuntime }),
      claudeCode: buildClaudeOAuthRecovery(local.plugin?.installation === "claude_mcp"),
    },
  };
};

/**
 * Keep the result explicitly short of claiming end-to-end readiness. A local
 * doctor cannot see OAuth bearer usability or the client's hook-trust choice;
 * only the listed live reads can establish those independent facts.
 */
export const buildTrelioInstallationDiagnostic = ({
  clientKind: rawClientKind,
  intent: rawIntent,
  local,
  codexRouting = null,
  codexHookSettings = null,
  codexLegacyMcpMigration = null,
  codexMcpRuntime = false,
  codexMcpUnified = false,
  workingFolder = null,
  publicService = null,
  readTarget = null,
  diagnosticTimeouts = [],
}) => {
  const clientKind = requireEnum(rawClientKind, CLIENT_KINDS, "clientKind");
  const intent = requireEnum(rawIntent, INTENTS, "intent");
  if (!local || typeof local !== "object" || Array.isArray(local)) {
    throw new TrelioInstallationDiagnosticError(
      "TRELIO_INSTALLATION_DIAGNOSTIC_INVALID_RESULT",
      "Локальная диагностика не вернула structured object.",
    );
  }
  const legacyCodex = clientKind === "codex" && !codexMcpRuntime;
  const timedOutStages = new Set(diagnosticTimeouts.map(({ stage }) => stage));
  const localChecked = !timedOutStages.has("local_components");
  const routingChecked = !timedOutStages.has("codex_hook_routing");
  if (legacyCodex && routingChecked && (!codexRouting || typeof codexRouting !== "object")) {
    throw new TrelioInstallationDiagnosticError(
      "TRELIO_INSTALLATION_DIAGNOSTIC_INVALID_RESULT",
      "Проверка Codex direct routing не вернула structured object.",
    );
  }

  // Unknown state after a deadline must never generate a repair plan.
  const requiredActions = localChecked ? buildLocalRequiredActions(local) : [];
  const startupBlocked = local.hookStartup?.status === "attention";
  if (clientKind === "codex" && codexLegacyMcpMigration?.status === "removed") {
    requiredActions.push(buildRemovedLegacyMcpRestartAction());
  } else if (clientKind === "codex" && codexLegacyMcpMigration?.status === "blocked") {
    requiredActions.push(buildBlockedLegacyMcpRemovalAction(codexLegacyMcpMigration));
  }
  if (legacyCodex && routingChecked && codexRouting.status === "action_required") {
    requiredActions.push(buildCodexRoutingAction(codexRouting));
  } else if (legacyCodex && routingChecked && codexRouting.status !== "ready") {
    requiredActions.push(buildBlockedCodexRoutingAction(codexRouting));
  }
  if (intent === "onboarding" && local.connection?.status !== "ready" && local.connection?.status !== "not_checked") {
    requiredActions.push(buildBridgeConnectionAction(local.connection));
  }

  const warnings = [];
  // This permission belongs to the launching app. It is not a prerequisite
  // for OAuth, pairing, ordinary browser use or any unrelated live read.
  const accessibility = local.secretBrowserAccessibility;
  if (accessibility?.status === "access_required") {
    warnings.push({
      code: "SECRET_BROWSER_ACCESS_REQUIRED",
      effect: "blocks_native_browser_fill_only",
      nextStep: accessibility.nextStep,
    });
  }
  const lastHttps = local.hookStartup?.publicHttps?.at(-1);
  if (lastHttps && (lastHttps.status !== "http_response" || lastHttps.httpStatus >= 400)) {
    warnings.push({
      code: "PUBLIC_HTTPS_PROBE_FAILED",
      effect: "independent_of_windows_worker_startup",
      nextStep: "Публичный HTTPS не подтвердил успешный ответ. Сохрани DNS/TCP/TLS/HTTP и код из local.hookStartup.publicHttps. Этот запрос не использует OAuth; его отказ не разрешает login, pairing или изменение настроек. Маршрут desktop MCP может отличаться.",
    });
  }
  if (clientKind === "codex" && (
    codexHookSettings?.hooksFeatureEnabled === false
    || codexHookSettings?.legacyHooksFeatureEnabled === false
    || codexHookSettings?.events?.PreToolUse?.enabled === false
  )) {
    warnings.push({
      code: "CODEX_TRELIO_HOOK_DISABLED_IN_USER_CONFIG",
      effect: "persisted_disable_candidate_effective_state_unknown",
      nextStep: "В пользовательском config сохранено отключение hooks или Fippo PreToolUse. trusted_hash не включает hook. Проверь именно PreToolUse в Hooks текущего клиента; включение и trust выполняет пользователь. После изменения полностью перезапусти приложение и повтори одно защищённое чтение. Если настройка уже включена в текущем App Server, продолжи clientInspection.hookDispatch.",
    });
  }
  if (local.runtimeSessions?.status === "attention") {
    warnings.push({
      code: "RUNTIME_SESSIONS_REQUIRE_ATTENTION",
      counters: {
        active: local.runtimeSessions.activeCount ?? 0,
        pending: local.runtimeSessions.pendingCount ?? 0,
        expired: local.runtimeSessions.expiredCount ?? 0,
        invalid: local.runtimeSessions.invalidCount ?? 0,
        registrationLocks: local.runtimeSessions.registrationLockCount ?? 0,
        staleRegistrationLocks: local.runtimeSessions.staleRegistrationLockCount ?? 0,
        omitted: local.runtimeSessions.omittedCount ?? 0,
      },
      effect: "does_not_prove_hook_or_oauth_failure",
    });
  }
  if (intent === "diagnostics" && localChecked && local.connection?.status !== "ready" && local.connection?.status !== "not_checked") {
    warnings.push({
      code: "BRIDGE_CONNECTION_NOT_READY",
      status: local.connection?.status ?? "unknown",
      effect: "blocks_local_bridge_only",
    });
  }

  if (publicService && !["available", "recovered"].includes(publicService.state)) warnings.push({
    code: "PUBLIC_TRELIO_SERVICE_NOT_CONFIRMED",
    state: publicService.state,
    effect: "public_reachability_only_no_auth_or_client_repair",
  });
  const folder = workingFolder ?? { status: "not_checked",
    reasonCode: timedOutStages.has("working_folder") ? "TRELIO_INSTALLATION_DIAGNOSTIC_STAGE_TIMEOUT" : "CLIENT_WORKING_FOLDER_REQUIRED" };
  // Permission to diagnose or restore the binding never includes removal
  // of local notes. Keep this separate from prerequisite failures, so the
  // agent can still make the protected reads needed for the comparison.
  if (folder.instructionReview) warnings.push({
    code: "FOLDER_INSTRUCTION_REVIEW_REQUIRED",
    nextStep: "After the exact scope read and any refresh, follow the latest instructionReview.guidance. Offer one evidence-based review. Wait for separate approval before moving or deleting anything.",
  });
  if (folder.instructions?.protection === "unavailable") warnings.push({
    code: "FOLDER_INSTRUCTION_PROTECTION_UNAVAILABLE",
    nextStep: "Report that the filesystem lock could not be confirmed. Preserve the file and continue independent checks.",
  });
  const localEvidence = localChecked ? local : {
    ...local, status: "not_checked",
    node: { status: "not_checked" }, git: { status: "not_checked" }, plugin: { status: "not_checked" },
    runtimeSessions: { status: "not_checked" }, connection: { status: "not_checked" },
  };
  const read = intent === "diagnostics" ? buildDiagnosticReadVerification({
    clientKind, readTarget, workingFolder, requiredActions, codexMcpRuntime,
    prerequisitesChecked: localChecked && routingChecked,
  }) : null;

  return {
    schemaVersion: 1,
    clientKind,
    intent,
    ...(diagnosticTimeouts.length ? { diagnosticTimeouts } : {}),
    status: diagnosticTimeouts.length ? "partial"
      : requiredActions.length > 0 || (intent === "diagnostics" && ["blocked", "setup_required"].includes(folder.status))
      ? "action_required"
      : "ready_for_live_verification",
    local: buildLocalSummary(localEvidence, clientKind),
    ...(publicService ? { publicService } : {}),
    codexRouting: clientKind === "codex" ? codexRouting : null,
    codexHookSettings: legacyCodex
      ? codexHookSettings ?? { status: "unknown", scope: "user_config_on_disk", effectiveState: "unknown" }
      : null,
    codexLegacyMcpMigration: clientKind === "codex" && codexLegacyMcpMigration
      ? {
          status: codexLegacyMcpMigration.status,
          serverName: codexLegacyMcpMigration.serverName ?? "trelio-mcp",
          restartRequired: codexLegacyMcpMigration.restartRequired === true,
          ...(codexLegacyMcpMigration.error
            ? { error: codexLegacyMcpMigration.error }
            : {}),
        }
      : null,
    clientInspection: buildClientInspection(clientKind, intent, requiredActions, codexMcpRuntime, codexMcpUnified,
      local.plugin?.installation === "claude_mcp"),
    requiredActions,
    warnings,
    ...(intent === "diagnostics" ? {
      workingFolder: folder,
      readiness: {
        state: "not_confirmed",
        checks: {
          workingFolder: folder.status,
          ...(accessibility ? { secretBrowserAccessibility: accessibility.status } : {}),
          localComponents: requiredActions.length > 0 ? "action_required" : localEvidence.status ?? "unknown",
          ...(publicService || timedOutStages.has("public_service")
            ? { publicService: publicService?.state ?? "not_checked" } : {}),
          oauth: "not_checked", protectedContext: "not_checked", workspaceRead: "not_checked",
          skills: "not_checked", savingResults: "not_checked",
          ...(clientKind === "codex" ? { toolExposure: "not_checked" } : {}),
        },
        reportStates: ["confirmed", "requires_action", "not_checked", "not_applicable"],
        instructions: "Report each actually checked layer separately. Local success never proves complete readiness or saving results. Continue independent read-only checks after a folder blocker. Do not create test tasks, Workspaces or Runs; do not send or centrally store the report.",
      },
    } : {}),
    liveVerification: {
      ...(read ? {
        read,
        connectionRecovery: {
          ...buildTrelioConnectionRecovery(read, requiredActions, codexMcpRuntime),
          ...(clientKind === "codex" ? { clientInspection: "clientInspection.mcpRecovery" } : {}),
        },
      } : {}),
      ...(clientKind === "codex" ? {
        toolExposure: {
          state: "not_checked",
          inspection: "clientInspection.toolExposure",
          successProves: codexMcpRuntime ? "only_the_tool_route_and_current_turn_actually_checked"
            : "only_the_direct_tool_and_current_turn_actually_checked",
        },
      } : {}),
      oauth: {
        state: "unverified",
        nextTool: "list_companies",
        successProves: "oauth_bearer_usable_for_current_client_process",
        ...(clientKind === "claude-code" ? { recovery: buildClaudeOAuthRecovery(local.plugin?.installation === "claude_mcp") } : {}),
      },
      hook: codexMcpRuntime || local.plugin?.hooks?.runtimeAdmission === "claude_mcp" || ["cursor", "antigravity", "deepseek-harness", "kimi-work", "multitool", "mimo-desktop", "minimax-code", "opencode-desktop"].includes(clientKind) ? { state: "not_applicable", nextTools: [] } : {
        state: startupBlocked ? "blocked_by_local_startup" : "client_managed_unknown",
        nextTools: startupBlocked ? [] : ["get_agent_instructions", "get_task"],
        successProves: "approved_hook_added_valid_one_use_runtime_proof",
        failureCode: "TRELIO_RUNTIME_HOOK_REQUIRED",
        failureInterpretation: {
          missing: clientKind === "codex"
            ? "Proof отсутствует; причина ещё не установлена. Сначала учти отдельное предупреждение о сохранённом отключении. Иначе при подтверждённом trust выполни clientInspection.hookDispatch без повторного совета включить Hooks. Отсутствие записей/state не доказывает отсутствие dispatch."
            : "Proof отсутствует; причина ещё не установлена. При уже подтверждённом trust проверь загруженное определение и события PreToolUse текущей сессии Claude Code, не повторяй совет включить Hooks. Недоступные сведения оставь unknown.",
          invalidIdentity: "TRELIO_HOOK_TOOL_IDENTITY_INVALID доказывает запуск hook и отказ до отправки. Проверь exact server-returned action; не подставляй имя из dispatch-лога и не создавай proof вручную.",
        },
      },
      ...(intent === "diagnostics" ? {
        context: {
          nextTool: "get_agent_instructions",
          ...(folder.scope ? { arguments: folder.scope } : {}),
          selection: "Use the exact existing binding or explicit user scope; otherwise select the sole accessible company or ask. Never infer scope from folder names. Follow the server-selected encrypted provider; do not initialize encryption or repeat OAuth during diagnosis.",
        },
        task: {
          when: "an_exact_accessible_task_is_known_or_selected_from_list_my_tasks",
          nextTool: "get_task",
        },
        workspace: {
          when: "the_selected_task_has_an_existing_readable_workspace",
          nextTool: "prepare_agent_workspace_read",
          instructions: "Execute its exact bridge.action; read both materialized authority files before accepted materials. No Run or lease. Otherwise report not_checked.",
        },
        skills: {
          when: "relevant_enabled_skills_are_known_or_selected_from_exact_scope_guidance",
          nextTool: "get_agent_skill",
          instructions: "Load instructions/execution before only declared safe doctor/auth probes; do not set up connections, unlock secrets or execute external business actions. Lack of access is not an empty catalog.",
        },
        instructionRefresh: {
          when: "workingFolder.refresh exists and the exact scope protected read succeeded",
          instructions: "A diagnostic request includes refreshing the existing managed Fippo instructions unless the user forbids changes. Explain the exact local file delta, execute refresh.action unchanged, and verify its result. All other repairs require their existing setup/approval flow. Do not create/rebind scope, change trust/OAuth or use shell edits. Stale plans need a fresh diagnosis. Report the new-chat/session requirement only when newClientSessionRequired. Already protected, unchanged templates are a no-op. A protect action restores only the file lock. Report unavailable protection.",
        },
      } : {}),
      separation: [
        "local_doctor_does_not_prove_oauth",
        "hook_definition_integrity_does_not_prove_client_approval",
        "plugin_installation_does_not_prove_runtime_proof",
        "static_tool_routing_check_does_not_prove_hook_dispatch",
      ],
    },
  };
};
