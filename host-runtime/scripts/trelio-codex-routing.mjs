import { isUtf8 } from "node:buffer";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const CODEX_TRELIO_DIRECT_TOOL_NAMESPACES = Object.freeze([
  "mcp__trelio",
  "mcp__trelio_remote_skills",
]);
// Compatibility registry: fippo-mcp-original-clients.
// Separate MCP registration names keep the immutable legacy PreToolUse
// matchers away from new Desktop calls, even while both plugins are enabled.
// Backend tool names and server-selected route identifiers stay canonical.
export const FIPPO_RUNTIME_SERVER = "fippo-runtime";
export const FIPPO_RUNTIME_PROFILE = "fippo";
export const FIPPO_RUNTIME_NAMESPACE = "mcp__fippo_runtime";
export const CODEX_RUNTIME_REMOTE_SERVER = "trelio-runtime";
export const CODEX_RUNTIME_LOCAL_SERVER = "trelio-runtime-local";
export const CODEX_RUNTIME_REMOTE_NAMESPACE = "mcp__trelio_runtime";
export const CODEX_RUNTIME_LOCAL_NAMESPACE = "mcp__trelio_runtime_local";
export const CODEX_RUNTIME_UNIFIED_PROFILE = "unified";
// Compatibility registry: codex-unified-mcp-app-route. Keep the existing
// --codex unified argv even on rollback. A new CLI selector would make an
// older signed host reject the saved App server before reading any card.
// This flag can only narrow the catalogue, never authorize a call.
export const CODEX_APP_HISTORY_ENV = "FIPPO_CODEX_APP_HISTORY";
export const CODEX_RUNTIME_UNIFIED_ROUTING_INSTRUCTIONS =
  "In current Codex both Fippo routes, trelio and trelio-remote-skills, use mcp__trelio_runtime. Call the exact selected tool directly or via Code Mode. Keep the server-selected route, validated seed and required original arguments unchanged. If an older loaded chat exposes the local tool only under mcp__trelio_runtime_local, use that tool there. ";
export const CODEX_RUNTIME_ROUTING_INSTRUCTIONS =
  "In this Codex plugin, the exact backend route server trelio means mcp__trelio_runtime and trelio-remote-skills means mcp__trelio_runtime_local. Use the exact tool on the available Codex route, direct or Code Mode. Never call a legacy namespace. In Code Mode, forward the server-selected continuation with all required original arguments from the call that produced it. Keep the route and validated seed unchanged. If needed, keep the result and original input in store()/load() between calls. ";
// The namespaces are deliberately excluded from nested Code Mode dispatch so
// the client can run PreToolUse before every protected call. ALL_TOOLS is an
// inventory of nested-call capabilities, not evidence of model tool exposure.
// Keep this legacy explanation shared by initialize and diagnostics:
// an older bundled skill's output-budget advice must not reverse that routing.
// The runtime cannot observe model tool exposure before a call reaches it.
// Missing direct schema therefore needs a client-side diagnostic transition,
// not a terminal refusal or an inferred config/credential mutation. Recovery
// mechanics and confirmation stay in the existing diagnostic skill/plan.
export const CODEX_TRELIO_DIRECT_TOOL_INSTRUCTIONS =
  "Codex: direct mcp__trelio.get_task вне functions.exec; ALL_TOOLS ≠ direct inventory, ready/CLI ≠ tools модели. Нет direct schema – сразу read-only trelio-diagnostics.";
export const CODEX_LEGACY_TRELIO_MCP_SERVER_NAME = "trelio-mcp";

export const CODEX_ROUTING_PLAN_TOOL_NAME = "plan_codex_trelio_hook_routing";
export const CODEX_ROUTING_APPLY_TOOL_NAME = "apply_codex_trelio_hook_routing";
// Both plan and apply deliver this recovery instruction before the next
// protected read. Preserve the client's selected folder without requiring
// host project metadata, and keep a new chat conditional on the live retry.
export const CODEX_ROUTING_RESTART_VERIFICATION =
  "После apply полностью перезапустите Codex/ChatGPT, вернитесь в этот же чат и повторите одно защищённое чтение Fippo. Новый чат с той же выбранной папкой нужен только если проверка здесь снова не прошла.";

const MAX_CODEX_CONFIG_BYTES = 1024 * 1024;
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;
const TARGET_CONFIG_KEY = "features.code_mode.direct_only_tool_namespaces";

export class CodexRoutingConfigError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`);
    this.name = "CodexRoutingConfigError";
    this.code = code;
  }
}

const failUnsupported = (message) => {
  throw new CodexRoutingConfigError(
    "TRELIO_CODEX_ROUTING_CONFIG_UNSUPPORTED",
    message,
  );
};

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

export const resolveCodexConfigPath = ({
  environment = process.env,
  homeDirectory = os.homedir(),
  platform = process.platform,
} = {}) => {
  const pathApi = platform === "win32" ? path.win32 : path;
  const configuredHome = typeof environment.CODEX_HOME === "string"
    ? environment.CODEX_HOME.trim()
    : "";
  if (configuredHome) {
    return pathApi.resolve(configuredHome, "config.toml");
  }
  const defaultHome = platform === "win32"
    ? environment.USERPROFILE || homeDirectory
    : homeDirectory;
  return pathApi.resolve(defaultHome, ".codex", "config.toml");
};

/**
 * Splits TOML into complete statements without attempting to interpret
 * unrelated configuration. Arrays and multiline strings may span lines, so a
 * line regexp alone could mistake their contents for a new table or key.
 */
const scanTomlStatements = (source) => {
  const statements = [];
  let statementStart = 0;
  let squareDepth = 0;
  let curlyDepth = 0;
  let quote = null;
  let multiline = false;
  let escaped = false;
  let comment = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];

    if (comment) {
      if (character === "\n") comment = false;
    } else if (quote) {
      if (quote === '"' && escaped) {
        escaped = false;
      } else if (quote === '"' && character === "\\") {
        escaped = true;
      } else if (
        multiline
        && character === quote
        && source.slice(index, index + 3) === quote.repeat(3)
      ) {
        quote = null;
        multiline = false;
        index += 2;
      } else if (!multiline && character === quote) {
        quote = null;
      }
    } else if (
      (character === '"' || character === "'")
      && source.slice(index, index + 3) === character.repeat(3)
    ) {
      quote = character;
      multiline = true;
      index += 2;
    } else if (character === '"' || character === "'") {
      quote = character;
      multiline = false;
    } else if (character === "#") {
      comment = true;
    } else if (character === "[") {
      squareDepth += 1;
    } else if (character === "]") {
      squareDepth -= 1;
    } else if (character === "{") {
      curlyDepth += 1;
    } else if (character === "}") {
      curlyDepth -= 1;
    }

    if (squareDepth < 0 || curlyDepth < 0) {
      failUnsupported("config.toml содержит несбалансированные скобки.");
    }
    if (
      character === "\n"
      && !quote
      && squareDepth === 0
      && curlyDepth === 0
    ) {
      statements.push({
        start: statementStart,
        end: index + 1,
        text: source.slice(statementStart, index + 1),
      });
      statementStart = index + 1;
    }
  }

  if (quote || squareDepth !== 0 || curlyDepth !== 0) {
    failUnsupported("config.toml содержит незавершённую строку, массив или inline table.");
  }
  if (statementStart < source.length) {
    statements.push({
      start: statementStart,
      end: source.length,
      text: source.slice(statementStart),
    });
  }
  return statements;
};

const stripTrailingTomlComment = (statement) => {
  let quote = null;
  let escaped = false;
  for (let index = 0; index < statement.length; index += 1) {
    const character = statement[index];
    if (quote === '"') {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quote = null;
    } else if (quote === "'") {
      if (character === "'") quote = null;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === "#") {
      return statement.slice(0, index);
    }
  }
  return statement;
};

const decodeComparableTomlString = (raw) => {
  if (raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1);
  if (!raw.startsWith('"') || !raw.endsWith('"')) return null;
  try {
    let invalidCodePoint = false;
    const jsonCompatible = raw.replace(/\\U([0-9A-Fa-f]{8})/gu, (_match, hex) => {
      const codePoint = Number.parseInt(hex, 16);
      if (codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
        invalidCodePoint = true;
        return "";
      }
      if (codePoint <= 0xffff) {
        return `\\u${codePoint.toString(16).padStart(4, "0")}`;
      }
      const pair = codePoint - 0x10000;
      const high = 0xd800 + (pair >> 10);
      const low = 0xdc00 + (pair & 0x3ff);
      return `\\u${high.toString(16)}\\u${low.toString(16)}`;
    });
    return invalidCodePoint ? null : JSON.parse(jsonCompatible);
  } catch {
    return null;
  }
};

/**
 * Parses only the TOML key grammar needed to identify a table/assignment.
 * Values remain opaque. Supporting quoted keys matters on Windows because a
 * normal Codex config often contains tables such as `[projects."C:\\\\work"]`;
 * the editor must cross those boundaries without mistaking their settings for
 * Code Mode settings.
 */
const parseTomlKeyPath = (rawKey) => {
  const segments = [];
  let index = 0;
  while (index < rawKey.length) {
    while (/\s/u.test(rawKey[index] || "")) index += 1;
    if (index >= rawKey.length) return null;

    let rawSegment;
    const first = rawKey[index];
    if (first === '"' || first === "'") {
      const quote = first;
      const start = index;
      index += 1;
      let escaped = false;
      while (index < rawKey.length) {
        const character = rawKey[index];
        if (quote === '"' && escaped) escaped = false;
        else if (quote === '"' && character === "\\") escaped = true;
        else if (character === quote) {
          index += 1;
          break;
        }
        index += 1;
      }
      rawSegment = rawKey.slice(start, index);
      if (!rawSegment.endsWith(quote)) return null;
    } else {
      const match = rawKey.slice(index).match(/^[A-Za-z0-9_-]+/u);
      if (!match) return null;
      rawSegment = match[0];
      index += rawSegment.length;
    }

    const decoded = first === '"' || first === "'"
      ? decodeComparableTomlString(rawSegment)
      : rawSegment;
    if (typeof decoded !== "string") return null;
    segments.push(decoded);

    while (/\s/u.test(rawKey[index] || "")) index += 1;
    if (index >= rawKey.length) return segments;
    if (rawKey[index] !== ".") return null;
    index += 1;
  }
  return null;
};

const parseTablePath = (statement) => {
  const code = stripTrailingTomlComment(statement).trim();
  if (!code.startsWith("[") || !code.endsWith("]") || code.startsWith("[[")) {
    return null;
  }
  return parseTomlKeyPath(code.slice(1, -1));
};

const findTomlAssignmentEquals = (code) => {
  let quote = null;
  let escaped = false;
  for (let index = 0; index < code.length; index += 1) {
    const character = code[index];
    if (quote === '"') {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quote = null;
    } else if (quote === "'") {
      if (character === "'") quote = null;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === "=") {
      return index;
    }
  }
  return -1;
};

const readAssignment = (statement) => {
  const code = stripTrailingTomlComment(statement);
  const equalsIndex = findTomlAssignmentEquals(code);
  if (equalsIndex < 0) return null;
  const keyPath = parseTomlKeyPath(code.slice(0, equalsIndex));
  return keyPath ? { keyPath, equalsIndex } : null;
};

const keyPathEquals = (actual, expected) => (
  actual.length === expected.length
  && actual.every((segment, index) => segment === expected[index])
);

const keyPathStartsWith = (actual, expected) => (
  Array.isArray(actual)
  && actual.length >= expected.length
  && expected.every((segment, index) => actual[index] === segment)
);

const CODEX_TRELIO_HOOK_EVENTS = Object.freeze({
  SessionStart: "session_start",
  PreToolUse: "pre_tool_use",
  SessionEnd: "session_end",
});

/**
 * Inspect persisted choices only; never emulate the App Server's merged/live
 * config or infer trust from the presence of a hash. These exact keys follow
 * openai/codex rust-v0.160.0 hooks/src/declarations.rs + hook_key in lib.rs for
 * our published plugin and its single handler per event. No plugin-cache/path
 * search, substring matching, credential output or configuration writes.
 */
export const parseCodexTrelioHookSettings = (source) => {
  const targets = new Map();
  const values = new Map();
  const addTarget = (key, field) => targets.set(JSON.stringify(key), field);
  addTarget(["features", "hooks"], "hooksFeatureEnabled");
  addTarget(["features", "codex_hooks"], "legacyHooksFeatureEnabled");
  for (const [event, suffix] of Object.entries(CODEX_TRELIO_HOOK_EVENTS)) {
    const key = `trelio-agent-workspaces@trelio-plugins:hooks/hooks.json:${suffix}:0:0`;
    addTarget(["hooks", "state", key, "enabled"], `${event}.enabled`);
    addTarget(["hooks", "state", key, "trusted_hash"], `${event}.trustedHashPresent`);
  }
  let table = [];
  for (const statement of scanTomlStatements(source)) {
    const code = stripTrailingTomlComment(statement.text).trim();
    if (code.startsWith("[") && code.endsWith("]")) {
      table = parseTablePath(statement.text);
      // Unsupported arrays in the target namespaces must not look like an
      // absent setting. Unrelated arrays still establish a section boundary.
      if (!table && /^\[\[\s*(hooks|features)(?:\.|\])/u.test(code)) failUnsupported("Неподдерживаемая форма настроек hooks.");
      continue;
    }
    const assignment = readAssignment(statement.text);
    if (!assignment || !table) continue;
    const key = [...table, ...assignment.keyPath];
    const targetKey = JSON.stringify(key);
    const field = targets.get(targetKey);
    if (!field) {
      // Inline/scalar ancestors could contain any target value. Do not report
      // defaults when this focused reader cannot prove their contents.
      if ([...targets.keys()].some((target) => keyPathStartsWith(JSON.parse(target), key))) {
        failUnsupported("Настройки hooks используют неподдерживаемую inline-форму.");
      }
      continue;
    }
    if (values.has(field)) failUnsupported("Дублирующаяся настройка hooks.");
    const raw = stripTrailingTomlComment(statement.text).slice(assignment.equalsIndex + 1).trim();
    if (field.endsWith(".trustedHashPresent")) {
      const hash = decodeComparableTomlString(raw);
      if (typeof hash !== "string") failUnsupported("Неподдерживаемое значение настройки trust.");
      values.set(field, hash.length > 0);
    } else {
      if (raw !== "true" && raw !== "false") failUnsupported("Настройка enabled должна быть boolean.");
      values.set(field, raw === "true");
    }
  }
  return {
    status: "observed",
    scope: "user_config_on_disk",
    effectiveState: "unknown",
    hooksFeatureEnabled: values.get("hooksFeatureEnabled") ?? null,
    legacyHooksFeatureEnabled: values.get("legacyHooksFeatureEnabled") ?? null,
    events: Object.fromEntries(Object.keys(CODEX_TRELIO_HOOK_EVENTS).map((event) => [event, {
      enabled: values.get(`${event}.enabled`) ?? null,
      trustedHashPresent: values.get(`${event}.trustedHashPresent`) ?? false,
    }])),
  };
};

export const inspectCodexTrelioHookSettings = async ({
  configPath = resolveCodexConfigPath(), filesystem = fs,
} = {}) => {
  try {
    const state = await readCodexConfig(configPath, filesystem);
    return {
      ...parseCodexTrelioHookSettings(state.source),
      status: state.exists ? "observed" : "config_missing",
    };
  } catch (error) {
    // Config/path/parser details may contain private values. Keep a closed
    // classification; inability to inspect is never evidence of disabled hooks.
    return {
      status: error instanceof CodexRoutingConfigError && error.code === "TRELIO_CODEX_ROUTING_CONFIG_UNSUPPORTED"
        ? "unsupported" : "unavailable",
      scope: "user_config_on_disk",
      effectiveState: "unknown",
    };
  }
};

/** Native plugin/list omits a configured plugin when its cache files are gone.
 * Read its exact persisted opt-out before dependency migration can mistake that
 * row's absence for permission to enable it. Reuse the SAME bounded UTF-8/TOML
 * reader; never return config text, infer effective trust or rewrite settings.
 * Unsupported inline/duplicate/typed forms refuse rather than look unset. */
export const readCodexPluginEnablement = async ({ pluginId, environment = process.env,
  configPath = resolveCodexConfigPath({ environment }), filesystem = fs } = {}) => {
  if (!["trelio-agent-workspaces-hooks@trelio-plugins"].includes(pluginId))
    throw new Error("Unsupported Codex dependency.");
  const { source } = await readCodexConfig(configPath, filesystem);
  const target = ["plugins", pluginId, "enabled"];
  let table = [], enabled = null;
  for (const statement of scanTomlStatements(source)) {
    const code = stripTrailingTomlComment(statement.text).trim();
    if (code.startsWith("[") && code.endsWith("]")) {
      table = parseTablePath(statement.text);
      if (!table && /^\[\[\s*plugins(?:\.|\])/u.test(code)) failUnsupported("Неподдерживаемая форма настроек plugin.");
      continue;
    }
    const assignment = readAssignment(statement.text);
    if (!assignment || !table) continue;
    const key = [...table, ...assignment.keyPath];
    if (!keyPathStartsWith(target, key)) continue;
    if (key.length !== target.length) failUnsupported("Настройки plugin используют неподдерживаемую inline-форму.");
    const value = stripTrailingTomlComment(statement.text).slice(assignment.equalsIndex + 1).trim();
    if (enabled !== null || !["true", "false"].includes(value)) failUnsupported("Настройка plugin enabled должна быть единственным boolean.");
    enabled = value === "true";
  }
  return enabled;
};

/**
 * Removes the exact obsolete server registration which older Trelio setup
 * commands wrote as `[mcp_servers.trelio-mcp]`. The name is a product-owned
 * migration key, so it does not need command/path fingerprinting or another
 * confirmation. Similar user servers such as `trelio-mcp-dev` stay untouched.
 *
 * A table owns every following statement until the next table. Removing that
 * complete range is essential: leaving `command`, `args`, `env` or nested
 * `.tools` tables behind could either make TOML invalid or resurrect a partial
 * legacy server after a later edit.
 */
export const buildCodexLegacyMcpRemovalPatch = (source) => {
  const statements = scanTomlStatements(source);
  const legacyPrefix = ["mcp_servers", CODEX_LEGACY_TRELIO_MCP_SERVER_NAME];
  let currentTablePath = [];
  let insideLegacyTable = false;
  let removedStatements = 0;
  const retained = [];

  for (const statement of statements) {
    const code = stripTrailingTomlComment(statement.text).trim();
    let tablePath = parseTablePath(statement.text);
    if (!tablePath && code.startsWith("[[") && code.endsWith("]]")) {
      tablePath = parseTomlKeyPath(code.slice(2, -2));
    }
    const isTableBoundary = code.startsWith("[") && code.endsWith("]");
    if (isTableBoundary) {
      currentTablePath = tablePath;
      insideLegacyTable = keyPathStartsWith(tablePath, legacyPrefix);
      if (insideLegacyTable) {
        removedStatements += 1;
        continue;
      }
      retained.push(statement.text);
      continue;
    }

    if (insideLegacyTable) {
      removedStatements += 1;
      continue;
    }

    const assignment = readAssignment(statement.text);
    const effectiveKeyPath = assignment && currentTablePath
      ? [...currentTablePath, ...assignment.keyPath]
      : null;
    if (keyPathStartsWith(effectiveKeyPath, legacyPrefix)) {
      removedStatements += 1;
      continue;
    }
    retained.push(statement.text);
  }

  return {
    status: removedStatements > 0 ? "action_required" : "ready",
    removedStatements,
    nextSource: retained.join(""),
  };
};

/**
 * Reads only a plain array of strings. Comments inside the value are rejected
 * rather than silently discarded, because the repair must preserve user
 * intent outside the two namespaces it appends.
 */
const parseStringArray = (statement, equalsIndex) => {
  const valueStart = statement.indexOf("[", equalsIndex + 1);
  if (valueStart < 0 || statement.slice(equalsIndex + 1, valueStart).trim()) {
    failUnsupported(`${TARGET_CONFIG_KEY} должен быть обычным массивом строк.`);
  }

  const values = [];
  let index = valueStart + 1;
  let expectValue = true;
  let closingIndex = -1;
  while (index < statement.length) {
    const character = statement[index];
    if (/\s/u.test(character)) {
      index += 1;
      continue;
    }
    if (character === "#") {
      failUnsupported(
        `Комментарии внутри ${TARGET_CONFIG_KEY} требуют ручного изменения.`,
      );
    }
    if (character === "]") {
      closingIndex = index;
      break;
    }
    if (!expectValue) {
      if (character !== ",") {
        failUnsupported(`${TARGET_CONFIG_KEY} содержит неподдерживаемое значение.`);
      }
      expectValue = true;
      index += 1;
      continue;
    }
    if (character !== '"' && character !== "'") {
      failUnsupported(`${TARGET_CONFIG_KEY} должен содержать только строки.`);
    }

    const quote = character;
    const start = index;
    index += 1;
    let escaped = false;
    while (index < statement.length) {
      const current = statement[index];
      if (quote === '"' && escaped) {
        escaped = false;
      } else if (quote === '"' && current === "\\") {
        escaped = true;
      } else if (current === quote) {
        index += 1;
        break;
      } else if (current === "\n" || current === "\r") {
        failUnsupported(`${TARGET_CONFIG_KEY} содержит неподдерживаемую multiline-строку.`);
      }
      index += 1;
    }
    const raw = statement.slice(start, index);
    if (!raw.endsWith(quote)) {
      failUnsupported(`${TARGET_CONFIG_KEY} содержит незавершённую строку.`);
    }
    values.push({ start, raw, comparable: decodeComparableTomlString(raw) });
    expectValue = false;
  }

  if (closingIndex < 0) {
    failUnsupported(`${TARGET_CONFIG_KEY} содержит незавершённый массив.`);
  }
  const suffix = statement.slice(closingIndex + 1);
  if (stripTrailingTomlComment(suffix).trim()) {
    failUnsupported(`${TARGET_CONFIG_KEY} содержит лишние данные после массива.`);
  }
  return { valueStart, closingIndex, suffix, values };
};

/**
 * Codex 0.154 still writes the legacy `[features] code_mode = true|false`
 * shape from `codex features enable/disable code_mode`. The richer Code Mode
 * options require `[features.code_mode]`, so preserve the boolean as `enabled`
 * while migrating only this one related assignment.
 */
const parseLegacyCodeModeBoolean = (statement, equalsIndex) => {
  const value = statement.slice(equalsIndex + 1);
  const match = value.match(/^[ \t]*(true|false)([ \t]*(?:#[^\r\n]*)?)[\r\n]*$/u);
  if (!match) {
    failUnsupported("features.code_mode должен быть boolean или обычным table.");
  }
  return {
    value: match[1],
    trailingComment: match[2],
  };
};

const renderMergedArray = ({ values, missingNamespaces, multiline, newline, indent }) => {
  const renderedValues = [
    ...values.map(({ raw }) => raw),
    ...missingNamespaces.map((namespace) => JSON.stringify(namespace)),
  ];
  if (!multiline) return `[${renderedValues.join(", ")}]`;
  const itemIndent = `${indent}  `;
  return `[${newline}${renderedValues.map((value) => `${itemIndent}${value},`).join(newline)}${newline}${indent}]`;
};

const insertIntoExactTable = ({ source, nextTableStatement, setting, newline }) => {
  const insertionOffset = nextTableStatement?.start ?? source.length;
  let before = source.slice(0, insertionOffset);
  const after = source.slice(insertionOffset);
  if (!before.endsWith("\n") && !before.endsWith("\r")) before += newline;
  before += `${setting}${newline}`;
  if (after && !after.startsWith("\n") && !after.startsWith("\r")) before += newline;
  return `${before}${after}`;
};

/**
 * Produces a minimal TOML rewrite while leaving every unrelated statement
 * byte-for-byte intact. Unsupported representations fail closed so Trelio can
 * show a manual next step instead of risking a broken client configuration.
 */
export const buildCodexRoutingConfigPatch = (source) => {
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const statements = scanTomlStatements(source);
  let currentTablePath = [];
  const exactTableStatements = [];
  const tableStatements = [];
  const assignments = [];
  const legacyCodeModeAssignments = [];
  let featuresStructureConflict = false;
  let implicitCodeModeDottedKey = false;

  for (const statement of statements) {
    const statementCode = stripTrailingTomlComment(statement.text).trim();
    const tablePath = parseTablePath(statement.text);
    if (statementCode.startsWith("[") && statementCode.endsWith("]")) {
      // An array or malformed table is still a section boundary even though
      // this focused editor deliberately does not interpret its contents.
      currentTablePath = tablePath;
      tableStatements.push({ ...statement, tablePath });
      if (tablePath && keyPathEquals(tablePath, ["features", "code_mode"])) {
        exactTableStatements.push(statement);
      } else if (
        !tablePath
        && /features/iu.test(statementCode)
        && /code_mode/iu.test(statementCode)
      ) {
        failUnsupported("features.code_mode использует неподдерживаемый table header.");
      }
      continue;
    }
    const assignment = readAssignment(statement.text);
    if (!assignment) {
      if (statementCode.includes("direct_only_tool_namespaces")) {
        failUnsupported(`${TARGET_CONFIG_KEY} записан в неподдерживаемой форме.`);
      }
      continue;
    }
    const effectiveKeyPath = currentTablePath
      ? [...currentTablePath, ...assignment.keyPath]
      : null;
    if (!effectiveKeyPath) {
      if (statementCode.includes("direct_only_tool_namespaces")) {
        failUnsupported(`${TARGET_CONFIG_KEY} записан в неподдерживаемой table.`);
      }
      continue;
    }
    if (keyPathEquals(effectiveKeyPath, ["features"])) {
      // An inline/scalar `features` value seals the namespace and cannot safely
      // coexist with the Code Mode table we may need to add.
      featuresStructureConflict = true;
    }
    if (keyPathEquals(effectiveKeyPath, ["features", "code_mode"])) {
      legacyCodeModeAssignments.push({ ...statement, ...assignment });
    }
    if (
      !keyPathEquals(currentTablePath, ["features", "code_mode"])
      && effectiveKeyPath.length > 2
      && effectiveKeyPath[0] === "features"
      && effectiveKeyPath[1] === "code_mode"
      && !keyPathEquals(effectiveKeyPath, [
        "features",
        "code_mode",
        "direct_only_tool_namespaces",
      ])
    ) implicitCodeModeDottedKey = true;
    if (keyPathEquals(effectiveKeyPath, [
      "features",
      "code_mode",
      "direct_only_tool_namespaces",
    ])) {
      assignments.push({ ...statement, ...assignment });
    }
  }

  if (
    assignments.length > 1
    || exactTableStatements.length > 1
    || legacyCodeModeAssignments.length > 1
  ) {
    failUnsupported(`${TARGET_CONFIG_KEY} или его table объявлены больше одного раза.`);
  }
  if (featuresStructureConflict) {
    failUnsupported("features уже задан как scalar или inline table.");
  }
  if (legacyCodeModeAssignments.length && (exactTableStatements.length || assignments.length)) {
    failUnsupported("features.code_mode одновременно задан в legacy- и table-форме.");
  }
  if (assignments.length === 1) {
    const assignment = assignments[0];
    const parsed = parseStringArray(assignment.text, assignment.equalsIndex);
    const present = new Set(parsed.values.map(({ comparable }) => comparable));
    const missingNamespaces = CODEX_TRELIO_DIRECT_TOOL_NAMESPACES.filter(
      (namespace) => !present.has(namespace),
    );
    if (missingNamespaces.length === 0) {
      return { status: "ready", missingNamespaces, nextSource: source };
    }
    const assignmentPrefix = assignment.text.slice(0, parsed.valueStart);
    const indent = assignmentPrefix.match(/^\s*/u)?.[0]?.replace(/[\r\n]/gu, "") || "";
    const multiline = assignment.text.slice(parsed.valueStart, parsed.closingIndex).includes("\n");
    const renderedArray = renderMergedArray({
      values: parsed.values,
      missingNamespaces,
      multiline,
      newline,
      indent,
    });
    const replacement = `${assignmentPrefix}${renderedArray}${parsed.suffix}`;
    return {
      status: "action_required",
      missingNamespaces,
      migratesLegacyBoolean: false,
      nextSource: `${source.slice(0, assignment.start)}${replacement}${source.slice(assignment.end)}`,
    };
  }

  if (implicitCodeModeDottedKey) {
    failUnsupported("features.code_mode уже создан dotted key без явного table.");
  }
  if (tableStatements.some(({ tablePath }) => (
    tablePath?.length > 2
    && tablePath[0] === "features"
    && tablePath[1] === "code_mode"
  ))) {
    failUnsupported("features.code_mode уже имеет дочерние table без явного родительского table.");
  }

  const setting = `direct_only_tool_namespaces = ${JSON.stringify(CODEX_TRELIO_DIRECT_TOOL_NAMESPACES)}`;
  let nextSource;
  let migratesLegacyBoolean = false;
  if (legacyCodeModeAssignments.length === 1) {
    const legacyAssignment = legacyCodeModeAssignments[0];
    const legacy = parseLegacyCodeModeBoolean(
      legacyAssignment.text,
      legacyAssignment.equalsIndex,
    );
    let prefix = `${source.slice(0, legacyAssignment.start)}${source.slice(legacyAssignment.end)}`;
    if (prefix && !prefix.endsWith("\n") && !prefix.endsWith("\r")) prefix += newline;
    if (prefix && !prefix.endsWith(`${newline}${newline}`)) prefix += newline;
    nextSource = `${prefix}[features.code_mode]${newline}`
      + `enabled = ${legacy.value}${legacy.trailingComment}${newline}`
      + `${setting}${newline}`;
    migratesLegacyBoolean = true;
  } else if (exactTableStatements.length === 1) {
    const tableStatement = exactTableStatements[0];
    const tableIndex = tableStatements.findIndex(({ start }) => start === tableStatement.start);
    nextSource = insertIntoExactTable({
      source,
      nextTableStatement: tableStatements[tableIndex + 1],
      setting,
      newline,
    });
  } else {
    let prefix = source;
    if (prefix && !prefix.endsWith("\n") && !prefix.endsWith("\r")) prefix += newline;
    if (prefix && !prefix.endsWith(`${newline}${newline}`)) prefix += newline;
    nextSource = `${prefix}[features.code_mode]${newline}${setting}${newline}`;
  }
  return {
    status: "action_required",
    missingNamespaces: [...CODEX_TRELIO_DIRECT_TOOL_NAMESPACES],
    migratesLegacyBoolean,
    nextSource,
  };
};

const readCodexConfig = async (configPath, filesystem = fs) => {
  let metadata;
  try {
    metadata = await filesystem.lstat(configPath);
  } catch (error) {
    if (error?.code === "ENOENT") {
      return {
        exists: false,
        bytes: Buffer.alloc(0),
        source: "",
        mode: 0o600,
      };
    }
    throw new CodexRoutingConfigError(
      "TRELIO_CODEX_ROUTING_CONFIG_UNREADABLE",
      "Не удалось проверить пользовательский config.toml Codex.",
    );
  }
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new CodexRoutingConfigError(
      "TRELIO_CODEX_ROUTING_CONFIG_UNSAFE",
      "Пользовательский config.toml Codex должен быть обычным файлом, не ссылкой.",
    );
  }
  if (metadata.size > MAX_CODEX_CONFIG_BYTES) {
    throw new CodexRoutingConfigError(
      "TRELIO_CODEX_ROUTING_CONFIG_TOO_LARGE",
      "Пользовательский config.toml Codex превышает безопасный лимит 1 MiB.",
    );
  }
  let bytes;
  try {
    bytes = await filesystem.readFile(configPath);
  } catch {
    throw new CodexRoutingConfigError(
      "TRELIO_CODEX_ROUTING_CONFIG_UNREADABLE",
      "Не удалось прочитать пользовательский config.toml Codex.",
    );
  }
  if (bytes.byteLength > MAX_CODEX_CONFIG_BYTES) {
    throw new CodexRoutingConfigError(
      "TRELIO_CODEX_ROUTING_CONFIG_TOO_LARGE",
      "Пользовательский config.toml Codex превышает безопасный лимит 1 MiB.",
    );
  }
  if (!isUtf8(bytes) || bytes.includes(0)) {
    throw new CodexRoutingConfigError(
      "TRELIO_CODEX_ROUTING_CONFIG_INVALID_ENCODING",
      "Пользовательский config.toml Codex должен быть UTF-8 без NUL bytes.",
    );
  }
  const hasBom = bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]));
  return {
    exists: true,
    bytes,
    source: bytes.subarray(hasBom ? 3 : 0).toString("utf8"),
    bom: hasBom,
    mode: metadata.mode & 0o777,
  };
};

const buildPlanHash = ({ configPath, currentSha256, nextSha256 }) => sha256(JSON.stringify({
  schemaVersion: 1,
  operation: "configure_codex_trelio_direct_tool_routing",
  configPath: path.resolve(configPath),
  currentSha256,
  nextSha256,
  requiredNamespaces: CODEX_TRELIO_DIRECT_TOOL_NAMESPACES,
}));

const buildPublicPlan = ({ patch, planHash = null }) => ({
  schemaVersion: 1,
  status: patch.status,
  client: "codex",
  configTarget: "codex_user_config",
  requiredNamespaces: [...CODEX_TRELIO_DIRECT_TOOL_NAMESPACES],
  missingNamespaces: patch.missingNamespaces,
  change: patch.status === "action_required"
    ? {
        table: "features.code_mode",
        key: "direct_only_tool_namespaces",
        add: patch.missingNamespaces,
        preservesExistingNamespaces: true,
        preservesCodeModeEnabledState: true,
        migratesLegacyBoolean: patch.migratesLegacyBoolean === true,
      }
    : null,
  planHash,
  restartRequired: patch.status === "action_required",
  verification: patch.status === "action_required"
    ? CODEX_ROUTING_RESTART_VERIFICATION
    : "Пользовательский config Codex уже закрепляет Fippo MCP за direct routing; итог проверяет защищённое чтение в текущем чате.",
});

const prepareCodexRoutingPlan = async ({
  configPath = resolveCodexConfigPath(),
  filesystem = fs,
} = {}) => {
  const state = await readCodexConfig(configPath, filesystem);
  const patch = buildCodexRoutingConfigPatch(state.source);
  const nextBytes = Buffer.concat([
    ...(state.bom ? [Buffer.from([0xef, 0xbb, 0xbf])] : []),
    Buffer.from(patch.nextSource, "utf8"),
  ]);
  const currentSha256 = sha256(state.bytes);
  const nextSha256 = sha256(nextBytes);
  const planHash = patch.status === "action_required"
    ? buildPlanHash({ configPath, currentSha256, nextSha256 })
    : null;
  return {
    configPath,
    state,
    patch,
    nextBytes,
    currentSha256,
    nextSha256,
    planHash,
    publicPlan: buildPublicPlan({ patch, planHash }),
  };
};

export const planCodexTrelioHookRouting = async (options = {}) => (
  (await prepareCodexRoutingPlan(options)).publicPlan
);

const writeCodexConfigAtomically = async ({
  prepared,
  filesystem = fs,
  signal,
}) => {
  const directory = path.dirname(prepared.configPath);
  await filesystem.mkdir(directory, { recursive: true, mode: 0o700 });
  const temporaryPath = path.join(
    directory,
    `.config.toml.trelio-${process.pid}-${crypto.randomUUID()}.tmp`,
  );
  let handle = null;
  try {
    handle = await filesystem.open(temporaryPath, "wx", prepared.state.mode || 0o600);
    await handle.writeFile(prepared.nextBytes);
    await handle.sync();
    await handle.close();
    handle = null;
    if (process.platform !== "win32") {
      await filesystem.chmod(temporaryPath, prepared.state.mode || 0o600);
    }

    // The plan hash is content-bound, and this second read narrows the only
    // non-atomic filesystem race to the final rename. We never overwrite a
    // config that already changed between the user's confirmation and apply.
    const current = await readCodexConfig(prepared.configPath, filesystem);
    if (
      current.exists !== prepared.state.exists
      || sha256(current.bytes) !== prepared.currentSha256
    ) {
      throw new CodexRoutingConfigError(
        "TRELIO_CODEX_ROUTING_PLAN_STALE",
        "config.toml изменился после plan; перечитайте новый plan и подтвердите его отдельно.",
      );
    }
    // A background transition belongs to the live MCP process. EOF during
    // staging must leave the previous launcher selected for the next start.
    signal?.throwIfAborted();
    await filesystem.rename(temporaryPath, prepared.configPath);
  } catch (error) {
    if (error instanceof CodexRoutingConfigError) throw error;
    throw new CodexRoutingConfigError(
      "TRELIO_CODEX_ROUTING_WRITE_FAILED",
      "Не удалось безопасно записать пользовательский config.toml Codex.",
    );
  } finally {
    if (handle) await handle.close().catch(() => undefined);
    await filesystem.rm(temporaryPath, { force: true }).catch(() => undefined);
  }
};

const CODEX_WORKSPACES_PLUGIN_ID = "trelio-agent-workspaces@trelio-plugins";
const historySetting = "env." + CODEX_APP_HISTORY_ENV;
const hiddenFromModel = ["direct", "deferred", "code_mode"];
const CODEX_STANDALONE_ENV_VARS = Object.freeze([
  "CODEX_MCP_NODE_PATH", "CODEX_BROWSER_USE_NODE_PATH", "CODEX_ELECTRON_RESOURCES_PATH", "CODEX_CLI_PATH",
  "CODEX_HOME", "XDG_CACHE_HOME", "HOME", "USERPROFILE", "LOCALAPPDATA", "PATH",
]);

const standaloneCodexServers = ({ nodePath, loaderPath }) => {
  const server = (profile, omitToolsFrom) => ({
    command: nodePath,
    args: [loaderPath, "mcp", "--codex", profile],
    env_vars: CODEX_STANDALONE_ENV_VARS,
    omit_tools_from: omitToolsFrom,
    tool_timeout_sec: 660,
    startup_timeout_sec: 120,
  });
  return new Map([
    [FIPPO_RUNTIME_SERVER, server(FIPPO_RUNTIME_PROFILE, [])],
    // Historical Apps address both the original server AND the original
    // resource. Split and unified cards can even use the same action names
    // for different owners. Never redirect one registration to the other.
    [CODEX_RUNTIME_REMOTE_SERVER, {
      ...server(CODEX_RUNTIME_UNIFIED_PROFILE, hiddenFromModel), [historySetting]: "1",
    }],
    [CODEX_RUNTIME_LOCAL_SERVER, server("app-compat", hiddenFromModel)],
  ]);
};

// Предыдущие официальные сборки, в каждом случае LF и Git for Windows
// с CRLF. Четыре исходных файла и комплект с fippo.mjs имеют разные
// отпечатки. Один только вид каталога SHA-256 не доказывает, что мы им
// управляем. Сохраняем точку входа, путь профиля и все аргументы MCP.
const previousCodexShellDigests = new Map([
  ["trelio-host-runtime-loader.mjs", [
    // 5bf43ea — первое прямое подключение с отдельным бюджетом старта.
    "19e1ee5d85b9757b6a7bb7d65f8e7f62742a134742f9518529cd88e31eecc4df",
    "26870f9006bc3b67cbd5a8bd04d6bcf34aad90a1cde2d861684cc96b131ae735",
    // 1a4c826 — вариант с резервным каналом обновления.
    "2d58ab58fc6e7bdff256030c3b380666cb5bedd5261be9461ead1bc0d64752a8",
    "21e83ec9ccc026ffe0e4d61e9a969a299aacbc4052e9a32854e333e0369eb9b7",
  ]],
  ["fippo.mjs", [
    // 1c629f70 и 1a4c826 с публичной точкой входа.
    "0574f636060e982983b4b26474274de278d6853ca32236f52cc471a425d3d388",
    "df2be59b9dcd4319ee11ae26803f343a77a1a178007808e7c79ba801402c4cf2",
    "3dc467d05f3a73650cb85eb50337d0fabd436b81e25f2c06edaaa4f26cfe86c0",
    "e380fc097afea1f251a86516b4eb0a082e18e4a029fdf94330013f87d13a4600",
  ]],
]);

const previousCodexLoaderPaths = loaderPath => {
  const bundle = path.dirname(path.dirname(loaderPath));
  const store = path.dirname(bundle);
  const name = path.basename(loaderPath);
  if (path.basename(store) !== "shells" || path.basename(path.dirname(store)) !== "codex"
    || loaderPath !== path.join(bundle, "scripts", name)) return [];
  return (previousCodexShellDigests.get(name) ?? []).map(digest => path.join(store, digest, "scripts", name));
};

export const isPreviousCodexLoader = loaderPath => previousCodexLoaderPaths(loaderPath).includes(loaderPath);

const matchesStandaloneSetting = (statement, equalsIndex, expected, upgradeArray) => {
  if (Array.isArray(expected)) {
    // Native Codex can reformat arrays when saving other settings. Compare
    // parsed strings, preserving the user's original bytes on a no-op.
    try {
      const parsed = parseStringArray(statement, equalsIndex);
      const current = parsed.values.map(({ comparable }) => comparable);
      return keyPathEquals(current, expected) || (upgradeArray?.(parsed, current) ?? false);
    } catch (error) {
      if (!(error instanceof CodexRoutingConfigError)) throw error;
      return false;
    }
  }
  const value = stripTrailingTomlComment(statement).slice(equalsIndex + 1).trim();
  return typeof expected === "string" ? decodeComparableTomlString(value) === expected : value === String(expected);
};

const inspectCodexStandaloneConfig = (source, { nodePath, loaderPath, reinstall = false, loadedLauncher }) => {
  const servers = standaloneCodexServers({ nodePath, loaderPath });
  // Явная переустановка принимает известные прежние версии. После
  // initialize заменить разрешено только загрузчик запущенного процесса.
  // Диагностика сравнивает пути буквально и никогда не готовит замену.
  const previousLoaders = reinstall ? previousCodexLoaderPaths(loaderPath)
    .filter(previous => !loadedLauncher || previous === loadedLauncher) : [];
  const loaderEdits = [];
  const seen = new Map();
  const registrationEdits = [];
  let visibleLegacyServer = false;
  const statements = scanTomlStatements(source);
  const pluginIds = [CODEX_WORKSPACES_PLUGIN_ID];
  const pluginAssignments = new Map();
  let tablePath = [];
  for (const statement of statements) {
    const code = stripTrailingTomlComment(statement.text).trim();
    const isTable = code.startsWith("[") && code.endsWith("]");
    const arrayTable = isTable && code.startsWith("[[");
    const assignment = isTable ? null : readAssignment(statement.text);
    if (isTable) {
      tablePath = arrayTable ? parseTomlKeyPath(code.slice(2, -2)) : parseTablePath(statement.text);
    }
    const key = isTable ? tablePath : assignment && tablePath ? [...tablePath, ...assignment.keyPath] : null;
    if (keyPathStartsWith(key, ["mcp_servers"]) && servers.has(key[1])) {
      const [, name] = key;
      // The installer writes one dotted env key. Never interpret a quoted
      // literal "env.X", another variable, or a custom environment as ours.
      const field = keyPathEquals(key.slice(2), ["env", CODEX_APP_HISTORY_ENV])
        ? historySetting : key.length === 3 && key[2] !== historySetting ? key[2] : undefined;
      const expected = servers.get(name);
      const upgrade = ({ valueStart, closingIndex, values }, current) => {
        if (name === CODEX_RUNTIME_REMOTE_SERVER && field === "omit_tools_from"
          && (!current.length || keyPathEquals(current, ["deferred"]))) {
          // Those two lists are the exact former defaults. Keep the command,
          // its arguments and comments in place, including a trailing comment
          // on this line. Apply only after validating the entire profile.
          visibleLegacyServer = true;
          registrationEdits.push({
            offset: statement.start, end: statement.start,
            text: historySetting + ' = "1"' + (source.includes("\r\n") ? "\r\n" : "\n"),
          }, {
            offset: statement.start + valueStart, end: statement.start + closingIndex + 1,
            text: JSON.stringify(hiddenFromModel),
          });
          return true;
        }
        if (field === "omit_tools_from" && expected.omit_tools_from.length === 0
          && keyPathEquals(current, ["deferred"])) {
          registrationEdits.push({
            offset: statement.start + valueStart, end: statement.start + closingIndex + 1, text: "[]",
          });
          return true;
        }
        // Change only argv[0]. A different profile, command or extra flag is
        // still a conflict. Apply all edits together after both tables pass.
        if (field !== "args" || !previousLoaders.includes(current[0])
          || !keyPathEquals(current.slice(1), expected.args.slice(1))) return false;
        const offset = statement.start + values[0].start;
        loaderEdits.push({ offset, end: offset + values[0].raw.length, text: JSON.stringify(loaderPath) });
        return true;
      };
      // Both visible and App-only servers start the signed loader. Accept
      // only its exact former numeric default, never a user-selected timeout.
      const previousStartup = !isTable && field === "startup_timeout_sec"
        && matchesStandaloneSetting(statement.text, assignment.equalsIndex, 60);
      if (isTable && !arrayTable && key.length === 2 && !seen.has(name)) {
        seen.set(name, new Set());
      } else if (!isTable && field && tablePath.length === 2 && seen.has(name)
        && Object.hasOwn(expected, field) && !seen.get(name).has(field)
        && (previousStartup || matchesStandaloneSetting(statement.text, assignment.equalsIndex, expected[field], upgrade))) {
        if (previousStartup) {
          const offset = statement.start + statement.text.indexOf("60", assignment.equalsIndex + 1);
          registrationEdits.push({ offset, end: offset + 2, text: String(expected[field]) });
        }
        seen.get(name).add(field);
      } else {
        // Only names and fields from the expected settings may enter diagnostics.
        // A foreign command, its arguments and its environment stay private.
        const setting = Object.hasOwn(expected, field) ? `${name}.${field}` : name;
        failUnsupported(`Настройка MCP ${setting} отличается от установленной Fippo. Сохраните её и разрешите конфликт.`);
      }
    } else if ((!isTable || arrayTable) && keyPathEquals(key ?? [], ["mcp_servers"])) {
      failUnsupported("Секция mcp_servers задана inline. Для безопасного подключения нужны отдельные таблицы.");
    }
    const pluginId = key && pluginIds.find(id => keyPathStartsWith(["plugins",id,"enabled"],key));
    if (!pluginId) continue;
    if (isTable) {
      if (arrayTable) failUnsupported("Неподдерживаемая форма настроек Fippo plugin.");
      continue;
    }
    const value = stripTrailingTomlComment(statement.text).slice(assignment.equalsIndex + 1).trim();
    if (!keyPathEquals(key, ["plugins",pluginId,"enabled"]) || pluginAssignments.has(pluginId)
      || !["true", "false"].includes(value)) {
      failUnsupported("Настройка Fippo plugin enabled должна быть единственным boolean.");
    }
    const offset = statement.text.indexOf(value, assignment.equalsIndex + 1);
    pluginAssignments.set(pluginId,{ offset: statement.start + offset, value });
  }

  for (const [name, fields] of seen) {
    const original = name === CODEX_RUNTIME_REMOTE_SERVER && visibleLegacyServer;
    const required = Object.keys(servers.get(name)).filter(key => !original || key !== historySetting);
    if (fields.size !== required.length || required.some(key => !fields.has(key))) {
      failUnsupported(`Неполная регистрация MCP ${name}. Сохраните её и разрешите конфликт.`);
    }
  }
  // An existing second visible server has independent user intent. Only the
  // exact App-only registration can coexist with the new visible server.
  if (visibleLegacyServer && seen.has(FIPPO_RUNTIME_SERVER)) {
    failUnsupported("Две видимые регистрации MCP для Fippo. Сохраните подключение, через которое открывали карточки.");
  }
  // A verified plugin migration may also start alongside a clean direct
  // installation. Preserve the plugin's cards when disabling it in that case.
  const history = seen.has(CODEX_RUNTIME_REMOTE_SERVER) || seen.has(CODEX_RUNTIME_LOCAL_SERVER)
    || [...pluginAssignments.values()].some(entry => entry.value === "true")
    || (!seen.has(FIPPO_RUNTIME_SERVER) && pluginAssignments.size > 0);
  if (!history) {
    servers.delete(CODEX_RUNTIME_REMOTE_SERVER);
    servers.delete(CODEX_RUNTIME_LOCAL_SERVER);
  }
  return { servers, seen, pluginAssignments, registrationEdits, loaderEdits, visibleLegacyServer };
};

const CODEX_PLUGIN_MIGRATION_MESSAGE =
  "Плагин Fippo включён. Для перехода в той же конфигурации используйте codex install --migrate-plugin.";

export const diagnoseCodexStandaloneMcp = async ({ configPath, nodePath, loaderPath }) => {
  // Use the installer's exact compatibility checks, with no plan or write.
  // This examines the saved profile even if Codex cannot launch either server.
  try {
    const state = await readCodexConfig(configPath);
    const { servers, seen, pluginAssignments, visibleLegacyServer } =
      inspectCodexStandaloneConfig(state.source, { nodePath, loaderPath });
    // A pre-update profile remains usable until its next restart. A read-only
    // doctor must not turn a pending rename into an authorization failure.
    if (visibleLegacyServer) servers.delete(FIPPO_RUNTIME_SERVER);
    const missingServers = [...servers.keys()].filter(name => !seen.has(name));
    const issue = [...pluginAssignments.values()].some(entry=>entry.value==="true")
      ? { code: "TRELIO_CODEX_PLUGIN_MIGRATION_REQUIRED", message: CODEX_PLUGIN_MIGRATION_MESSAGE }
      : missingServers.length > 0
        ? { code: "TRELIO_CODEX_MCP_REGISTRATION_MISSING",
          message: `Добавьте отсутствующие регистрации через bridge codex install: ${missingServers.join(", ")}.` }
        : null;
    return { path: configPath, status: issue ? "action_required" : "configured", missingServers, issue };
  } catch (error) {
    if (!(error instanceof CodexRoutingConfigError)) throw error;
    return { path: configPath, status: "action_required",
      issue: { code: error.code, message: error.message.slice(error.code.length + 2) } };
  }
};

export const buildCodexStandaloneMcpPatch = (source, { nodePath, loaderPath, migratePlugin = false,
  onlyIfLegacyStandalone = false, loadedLauncher }) => {
  const { servers, seen, pluginAssignments, registrationEdits, loaderEdits, visibleLegacyServer } = inspectCodexStandaloneConfig(source, {
    nodePath, loaderPath, reinstall: !onlyIfLegacyStandalone, loadedLauncher,
  });
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const enabledPlugins = [...pluginAssignments.values()].filter(entry=>entry.value==="true");
  // A late initialize from another chat must neither reinstall a removed
  // server nor take over an active plugin. Both checks use the CAS snapshot.
  if (onlyIfLegacyStandalone && (!visibleLegacyServer || !seen.has(CODEX_RUNTIME_LOCAL_SERVER)
    || enabledPlugins.length)) return null;
  // Не восстанавливаем удалённые записи и не смешиваем два поколения
  // в одном профиле. У всех активных таблиц должен совпасть исходный argv[0].
  // Запуски до удаления, обновления либо переключения профиля теряют право
  // на запись. Вне явной установки не трогаем таймауты и видимость команд.
  if (loadedLauncher && (enabledPlugins.length || !seen.has(FIPPO_RUNTIME_SERVER)
    || seen.size !== servers.size || loaderEdits.length !== seen.size)) return null;
  if (enabledPlugins.length && !migratePlugin) {
    throw new CodexRoutingConfigError("TRELIO_CODEX_PLUGIN_MIGRATION_REQUIRED", CODEX_PLUGIN_MIGRATION_MESSAGE);
  }

  // One config replacement adds the direct server and disables its own
  // legacy plugin IDs. Rewrite from the end so changing one boolean keeps
  // the other TOML offsets valid. Existing trust and other settings stay put.
  const migratedPlugin = enabledPlugins.length>0;
  let nextSource = source;
  const edits = loadedLauncher ? loaderEdits : [...registrationEdits, ...loaderEdits, ...enabledPlugins.map(({ offset }) => ({ offset, end: offset + 4, text: "false" }))];
  for (const { offset, end, text } of edits.sort((a, b) => b.offset - a.offset)) {
    nextSource = nextSource.slice(0, offset) + text + nextSource.slice(end);
  }
  for (const [name, settings] of servers) {
    if (seen.has(name)) continue;
    if (nextSource && !nextSource.endsWith("\n")) nextSource += newline;
    if (nextSource && !nextSource.endsWith(newline.repeat(2))) nextSource += newline;
    nextSource += [
      `[mcp_servers.${name}]`,
      ...Object.entries(settings).map(([key, value]) => `${key} = ${JSON.stringify(value)}`),
      "",
    ].join(newline);
  }
  return { nextSource, migratedPlugin, serverName: FIPPO_RUNTIME_SERVER,
    ...(servers.has(CODEX_RUNTIME_REMOTE_SERVER) && {
      compatibilityServerNames: [CODEX_RUNTIME_REMOTE_SERVER, CODEX_RUNTIME_LOCAL_SERVER],
    }) };
};

export const configureCodexStandaloneMcp = async ({
  nodePath, loaderPath, migratePlugin = false, verifyMigration,
  onlyIfPluginEnabled = false, onlyIfLegacyStandalone = false, loadedLauncher, signal,
  configPath = resolveCodexConfigPath(), filesystem = fs,
}) => {
  if (![nodePath, loaderPath].every(value => typeof value === "string" && path.isAbsolute(value)
    && !/[\u0000-\u001f\u007f]/u.test(value))) {
    throw new CodexRoutingConfigError("TRELIO_CODEX_LAUNCHER_PATH_REQUIRED",
      "Для MCP Codex нужны абсолютные пути к Node.js и загрузчику.");
  }
  const state = await readCodexConfig(configPath, filesystem);
  const patch = buildCodexStandaloneMcpPatch(state.source, { nodePath, loaderPath, migratePlugin, onlyIfLegacyStandalone, loadedLauncher });
  // An existing session can outlive an uninstall or another process's
  // migration. Unlike an explicit install, never create or repair a direct
  // registration in that case. Use the very same snapshot as the final CAS.
  if (!patch || (onlyIfPluginEnabled && !patch.migratedPlugin)) return null;
  // Opt-in alone does not establish that older App calls used these names.
  // Qualify the loaded plugin before replacing the exact config snapshot.
  if (patch.migratedPlugin && await verifyMigration?.() !== true) {
    throw new CodexRoutingConfigError("TRELIO_CODEX_PLUGIN_MIGRATION_UNVERIFIED",
      "Не подтверждён прежний native MCP-профиль. Сохраните действующее подключение.");
  }
  const changed = state.source !== patch.nextSource;
  if (changed) await writeCodexConfigAtomically({ filesystem, signal, prepared: {
    configPath,
    state,
    currentSha256: sha256(state.bytes),
    nextBytes: Buffer.from((state.bom ? "\ufeff" : "") + patch.nextSource, "utf8"),
  } });
  // Keep the singular receipt field for clients which use it to reopen
  // split cards. The full list also accounts for previous unified cards.
  return { configurationPath: configPath, serverName: patch.serverName,
    ...(patch.compatibilityServerNames && {
      compatibilityServerName: CODEX_RUNTIME_LOCAL_SERVER, compatibilityServerNames: patch.compatibilityServerNames,
    }),
    changed, migratedPlugin: patch.migratedPlugin, restartRequired: changed };
};

const prepareCodexLegacyMcpRemoval = async ({
  configPath,
  filesystem,
}) => {
  const state = await readCodexConfig(configPath, filesystem);
  const patch = buildCodexLegacyMcpRemovalPatch(state.source);
  const nextBytes = Buffer.concat([
    ...(state.bom ? [Buffer.from([0xef, 0xbb, 0xbf])] : []),
    Buffer.from(patch.nextSource, "utf8"),
  ]);
  return {
    configPath,
    state,
    patch,
    nextBytes,
    currentSha256: sha256(state.bytes),
  };
};

/**
 * Applies the product-owned legacy server migration without model or user
 * confirmation. The operation is exact-name, idempotent and CAS-protected.
 * A concurrent Codex/config writer gets one clean re-read; we never overwrite
 * its newer bytes with a stale prepared file.
 */
export const removeCodexLegacyTrelioMcpRegistration = async ({
  configPath = resolveCodexConfigPath(),
  filesystem = fs,
  maximumAttempts = 2,
} = {}) => {
  for (let attempt = 1; attempt <= maximumAttempts; attempt += 1) {
    const prepared = await prepareCodexLegacyMcpRemoval({ configPath, filesystem });
    if (prepared.patch.status === "ready") {
      return {
        schemaVersion: 1,
        status: "not_found",
        serverName: CODEX_LEGACY_TRELIO_MCP_SERVER_NAME,
        restartRequired: false,
      };
    }
    try {
      await writeCodexConfigAtomically({ prepared, filesystem });
    } catch (error) {
      if (
        error?.code === "TRELIO_CODEX_ROUTING_PLAN_STALE"
        && attempt < maximumAttempts
      ) continue;
      throw error;
    }

    const verified = await prepareCodexLegacyMcpRemoval({ configPath, filesystem });
    if (verified.patch.status !== "ready") {
      throw new CodexRoutingConfigError(
        "TRELIO_CODEX_LEGACY_MCP_REMOVAL_FAILED",
        "Legacy MCP server trelio-mcp остался в пользовательском config.toml после atomic read-back.",
      );
    }
    return {
      schemaVersion: 1,
      status: "removed",
      serverName: CODEX_LEGACY_TRELIO_MCP_SERVER_NAME,
      restartRequired: true,
    };
  }

  throw new CodexRoutingConfigError(
    "TRELIO_CODEX_LEGACY_MCP_REMOVAL_RACE",
    "Пользовательский config.toml Codex повторно изменился во время удаления legacy MCP server trelio-mcp.",
  );
};

/**
 * Shared startup wrapper for the Codex local MCP and lifecycle hook. Claude
 * loads the same signed runtime, so the client guard must live beside the
 * migration instead of being reimplemented by each entrypoint.
 */
export const migrateCodexLegacyTrelioMcpForRuntime = async ({
  environment = process.env,
  migrate = removeCodexLegacyTrelioMcpRegistration,
} = {}) => {
  if (
    environment.CLAUDE_CODE_ENTRYPOINT
    || (
      environment.CLAUDE_PLUGIN_ROOT
      && !environment.CODEX_CLI_PATH
      && !environment.CODEX_THREAD_ID
    )
  ) {
    return {
      schemaVersion: 1,
      status: "not_applicable",
      restartRequired: false,
    };
  }
  try {
    // Native/retired foreign installs have their own root manifest,
    // unlike the Codex/Claude multi-client shell. Inspect only that marker in
    // the exact loader-selected root: inherited CODEX_* variables must not
    // authorize editing another client's config. This only skips a local
    // migration; OAuth admission remains entirely server-owned.
    if (typeof environment.TRELIO_PLUGIN_ROOT === "string"
      && path.isAbsolute(environment.TRELIO_PLUGIN_ROOT)) {
      for (const manifest of ["plugin.json", "gigacode-extension.json"]) {
        const nativeManifest = await fs.lstat(path.join(environment.TRELIO_PLUGIN_ROOT, manifest))
          .then(() => true, (error) => {
            if (error.code === "ENOENT") return false;
            throw error;
          });
        if (nativeManifest) return {
          schemaVersion: 1,
          status: "not_applicable",
          restartRequired: false,
        };
      }
    }
    return await migrate();
  } catch (error) {
    return {
      schemaVersion: 1,
      status: "blocked",
      serverName: CODEX_LEGACY_TRELIO_MCP_SERVER_NAME,
      restartRequired: false,
      error: {
        code: error instanceof CodexRoutingConfigError
          ? error.code
          : "TRELIO_CODEX_LEGACY_MCP_REMOVAL_FAILED",
        message: error instanceof Error
          ? error.message
          : "Не удалось удалить legacy MCP server trelio-mcp.",
      },
    };
  }
};

export const applyCodexTrelioHookRouting = async ({
  planHash,
  confirmed,
  configPath = resolveCodexConfigPath(),
  filesystem = fs,
} = {}) => {
  if (confirmed !== true) {
    throw new CodexRoutingConfigError(
      "TRELIO_CODEX_ROUTING_CONFIRMATION_REQUIRED",
      "Apply разрешён только после отдельного явного подтверждения показанного planHash.",
    );
  }
  if (!SHA256_PATTERN.test(String(planHash || ""))) {
    throw new CodexRoutingConfigError(
      "TRELIO_CODEX_ROUTING_PLAN_INVALID",
      "planHash должен содержать exact SHA-256 из read-only plan.",
    );
  }

  const prepared = await prepareCodexRoutingPlan({ configPath, filesystem });
  if (prepared.patch.status === "ready") {
    return {
      ...prepared.publicPlan,
      status: "already_ready",
      restartRequired: false,
    };
  }
  if (prepared.planHash !== planHash) {
    throw new CodexRoutingConfigError(
      "TRELIO_CODEX_ROUTING_PLAN_STALE",
      "config.toml не совпадает с подтверждённым planHash; подготовьте новый plan.",
    );
  }

  await writeCodexConfigAtomically({ prepared, filesystem });
  const verified = await prepareCodexRoutingPlan({ configPath, filesystem });
  if (verified.patch.status !== "ready") {
    throw new CodexRoutingConfigError(
      "TRELIO_CODEX_ROUTING_WRITE_FAILED",
      "Настройка записана, но read-back не подтвердил оба Fippo namespace.",
    );
  }
  return {
    schemaVersion: 1,
    status: "applied",
    client: "codex",
    configTarget: "codex_user_config",
    addedNamespaces: prepared.patch.missingNamespaces,
    requiredNamespaces: [...CODEX_TRELIO_DIRECT_TOOL_NAMESPACES],
    restartRequired: true,
    verification: CODEX_ROUTING_RESTART_VERIFICATION,
  };
};
