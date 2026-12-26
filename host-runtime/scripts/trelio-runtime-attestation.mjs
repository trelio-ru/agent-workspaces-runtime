/**
 * Читает runtime, который наблюдает сам Codex/Claude Code hook. Эти данные не
 * принимаются из tool arguments и не формируются моделью. Transcript читается
 * только потому, что Codex пока не передаёт reasoning effort в документированном
 * общем hook payload. Codex context ищется назад блоками: большой результат
 * инструмента не должен вытеснять единственную запись effort текущего хода.
 */
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import os from "node:os";
import path from "node:path";

export const AGENT_RUNTIME_EFFORT_LEVELS = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
];

const THREAD_ID_PATTERN = /^[0-9a-f-]{16,64}$/iu;
const MAX_TRANSCRIPT_TAIL_BYTES = 2 * 1024 * 1024;
const CODEX_SCAN_BLOCK_BYTES = 256 * 1024;
// Bound local evidence collection even without a caller signal. A hook or
// MCP cancellation can end the scan earlier. Neither budget changes the
// validity of the observation or authorizes an older transcript record.
const OBSERVATION_TIMEOUT_MS = 30_000;
const OVERSIZED_RECORD_PREFIX_BYTES = 1_024;
const NON_CONTEXT_RECORD_TYPES = new Set(["session_meta", "response_item", "event_msg", "compacted"]);

// Только внешний заголовок известного Codex JSONL, не текст/JSON внутри tool
// output. Для oversized record нельзя разобрать весь payload без снятия bounds.
// Неизвестный заголовок закрывает поиск: пропуск потенциального turn_context
// мог бы ошибочно разрешить старый, более высокий effort предыдущего хода.
const recordTypeFromPrefix = (bytes) => bytes.toString("utf8").match(
  /^\s*\{\s*(?:"timestamp"\s*:\s*"(?:[^"\\]|\\.)*"\s*,\s*)?"type"\s*:\s*"([^"\\]*)"\s*[,}]/u,
)?.[1] ?? null;

/**
 * Находим ближайший turn_context, не загружая историю чата в память целиком.
 * Размер журнала не ограничивает поиск фиксированным tail: ограничены размер
 * блока, собираемая JSONL-запись и общее время. Один giant tool output пропускаем
 * по внешнему заголовку; giant/повреждённый context не разрешает fallback к более
 * старому effort. Concurrent append/truncate также требует нового наблюдения.
 * now/timeoutMs – dependency injection для deterministic deadline regressions;
 * production не получает их из hook payload, environment или MCP arguments.
 */
export const readCodexTurnContext = async (filePath, {
  now = () => performance.now(), timeoutMs = OBSERVATION_TIMEOUT_MS, signal,
} = {}) => {
  const deadline = now() + timeoutMs;
  const expired = () => {
    signal?.throwIfAborted();
    return now() >= deadline;
  };
  let handle;
  try {
    signal?.throwIfAborted();
    handle = await fs.open(filePath, "r");
    const snapshot = await handle.stat();
    if (!snapshot.isFile()) return null;
    let position = snapshot.size;
    let pending = Buffer.alloc(0);
    let oversized = false;
    const block = Buffer.alloc(CODEX_SCAN_BLOCK_BYTES);
    const prepend = (part) => {
      if (oversized || part.length + pending.length > MAX_TRANSCRIPT_TAIL_BYTES) {
        oversized = true;
        pending = Buffer.concat([
          part.subarray(0, OVERSIZED_RECORD_PREFIX_BYTES),
          pending.subarray(0, OVERSIZED_RECORD_PREFIX_BYTES),
        ]).subarray(0, OVERSIZED_RECORD_PREFIX_BYTES);
      } else {
        // Copy before reusing block. Joining bytes before UTF-8 decoding keeps
        // a multibyte character split at a block boundary intact.
        pending = Buffer.concat([part, pending]);
      }
    };
    const inspectRecord = () => {
      if (oversized) {
        return NON_CONTEXT_RECORD_TYPES.has(recordTypeFromPrefix(pending))
          ? { done: false } : { done: true, context: null };
      }
      if (!pending.length || !pending.toString("utf8").trim()) return { done: false };
      try {
        const row = JSON.parse(pending.toString("utf8"));
        return row?.type === "turn_context"
          ? { done: true, context: row.payload ?? null }
          : { done: false };
      } catch {
        // In particular, never pass a partially written newer context and
        // inherit an older turn's valid effort. Another hook may retry later.
        return { done: true, context: null };
      }
    };
    const stableContext = async (context) => {
      const current = await handle.stat();
      return !expired() && current.size === snapshot.size
        && current.mtimeMs === snapshot.mtimeMs ? context : null;
    };
    while (position > 0) {
      if (expired()) return null;
      const length = Math.min(block.length, position);
      position -= length;
      const { bytesRead } = await handle.read(block, 0, length, position);
      if (bytesRead !== length || expired()) return null;
      let end = bytesRead;
      for (let index = bytesRead - 1; index >= 0; index -= 1) {
        if (block[index] !== 10) continue;
        if (expired()) return null;
        prepend(block.subarray(index + 1, end));
        const result = inspectRecord();
        if (result.done) return await stableContext(result.context);
        pending = Buffer.alloc(0);
        oversized = false;
        end = index;
      }
      prepend(block.subarray(0, end));
    }
    const result = inspectRecord();
    return result.done ? await stableContext(result.context) : null;
  } catch {
    signal?.throwIfAborted();
    // Paths and transcript content are private; unreadable evidence is absent
    // evidence, never authority inferred from UI settings or tool arguments.
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
};

/**
 * The host's event identifies this invocation. An app-server process can keep
 * an inherited CODEX_THREAD_ID from a different chat, whereas shell tools get
 * a fresh per-call environment. Never let that inherited value select another
 * chat's private session or model/effort transcript. Environment IDs remain a
 * compatibility fallback only when the event omits its own session identity.
 */
export const resolveRuntimeClientSessionId = (hookInput, environment = process.env) => {
  const value = hookInput.session_id
    ?? (environment.CODEX_THREAD_ID || environment.TRELIO_CLAUDE_SESSION_ID || null);
  return typeof value === "string" && value.trim() && value.length <= 512
    ? value.trim()
    : null;
};

const readFileTail = async (filePath, regularFileOnly) => {
  const handle = await fs.open(filePath, regularFileOnly
    ? fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0) : "r");
  try {
    const stat = await handle.stat();
    if (regularFileOnly && !stat.isFile()) return "";
    const start = Math.max(0, stat.size - MAX_TRANSCRIPT_TAIL_BYTES);
    const buffer = Buffer.alloc(stat.size - start);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
};

const parseJsonLinesFromTail = async (filePath, regularFileOnly = false) => {
  try {
    const lines = (await readFileTail(filePath, regularFileOnly)).split(/\r?\n/u).filter(Boolean);
    const rows = [];
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      try {
        rows.push(JSON.parse(lines[index]));
      } catch {
        // Клиент может дописывать последнюю JSONL-строку параллельно hook.
      }
    }
    return rows;
  } catch {
    return [];
  }
};

const CLAUDE_SESSION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CLAUDE_LOCAL_ENTRYPOINTS = new Set(["cli", "sdk-cli", "claude-desktop"]);

/** The stdio child inherits these values from Claude Code. An initialize
 * name alone also appears on hosted Code and cannot select the Local route. */
export const isClaudeCodeLocalMcpClient = (clientInfo, environment = process.env) =>
  clientInfo?.name === "claude-code"
  && environment.CLAUDECODE === "1"
  && CLAUDE_LOCAL_ENTRYPOINTS.has(environment.CLAUDE_CODE_ENTRYPOINT)
  && !["1", "true"].includes(environment.CLAUDE_CODE_REMOTE?.toLowerCase())
  && !environment.CLAUDE_CODE_REMOTE_SESSION_ID
  && (environment.CLAUDE_CODE_ENTRYPOINT !== "claude-desktop"
    || (environment.CLAUDE_CODE_HOST_SESSION_ID?.startsWith("local_")
      && CLAUDE_SESSION_UUID.test(environment.CLAUDE_CODE_HOST_SESSION_ID.slice(6))));

/** Claude writes the assistant row with the tool use while the stdio child
 * receives its request. Give that exact record time to reach disk. Neither
 * Claude settings, environment defaults nor another call in this transcript
 * can supply missing model/effort. Only the observation leaves this reader. */
export const observeClaudeLocalMcpCall = async ({
  metadata, environment = process.env, home = os.homedir(), signal, timeoutMs = OBSERVATION_TIMEOUT_MS,
}) => {
  const sessionId = environment.CLAUDE_CODE_SESSION_ID;
  const cwd = environment.CLAUDE_PROJECT_DIR;
  const toolUseId = metadata?.["claudecode/toolUseId"];
  if (!CLAUDE_SESSION_UUID.test(sessionId || "") || !cwd || !path.isAbsolute(cwd)
    || typeof toolUseId !== "string" || !/^toolu_[A-Za-z0-9_-]{1,240}$/u.test(toolUseId)) return null;

  const root = path.join(environment.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "projects");
  const project = directory => path.join(root, directory.replace(/[^A-Za-z0-9]/gu, "-"), sessionId + ".jsonl");
  const realCwd = await fs.realpath(cwd).catch(() => cwd);
  const files = new Set([project(cwd), project(realCwd)]);
  const deadline = performance.now() + timeoutMs;
  do {
    signal?.throwIfAborted();
    for (const file of files) {
      const rows = await parseJsonLinesFromTail(file, true);
      signal?.throwIfAborted();
      const row = rows.find(item => item?.type === "assistant" && item.sessionId === sessionId
        && Array.isArray(item.message?.content)
        && item.message.content.some(block => block?.type === "tool_use" && block.id === toolUseId));
      if (!row) continue;
      const modelId = row.message.model;
      const effortLevel = row.effort;
      if (typeof modelId !== "string" || !/^[A-Za-z0-9._:+/-]{1,255}$/u.test(modelId)
        || !AGENT_RUNTIME_EFFORT_LEVELS.includes(effortLevel)) return null;
      return { sessionId, cwd, observation: {
        schemaVersion: 1, clientFamily: "claude-code", source: "claude_mcp", evidenceLevel: "local_observed",
        modelId, effortLevel, observedAt: new Date().toISOString(),
      } };
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) return null;
    await delay(Math.min(75, remaining), undefined, { signal });
  } while (performance.now() < deadline);
  return null;
};

// A normal MCP frame supplies the thread UUID but no rollout path. Search only
// the UUIDv7 creation date and the recent dated directories for this exact
// suffix. The neighboring dates cover UTC/local day differences.
export const findRecentCodexRolloutPath = async (threadId, environment = process.env, now = Date.now()) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(threadId || "")) return null;
  const root = path.join(environment.CODEX_HOME || path.join(os.homedir(), ".codex"), "sessions");
  const creation = threadId[14] === "7" ? Number.parseInt(threadId.slice(0, 13).replace("-", ""), 16) : 0;
  const times = [now, now - 86400_000, now - 2 * 86400_000];
  if (creation > 0 && creation <= now) times.push(creation, creation - 86400_000, creation + 86400_000);
  const visited = new Set();
  let match = null;
  for (const time of times) {
    const date = new Date(time);
    const segments = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(value => String(value).padStart(2, "0"));
    const directory = path.join(root, ...segments);
    if (visited.has(directory)) continue;
    visited.add(directory);
    try {
      const entries = await fs.readdir(directory, { withFileTypes: true });
      if (entries.length > 2048) return null;
      const matches = entries.filter(entry => entry.isFile() && entry.name.startsWith("rollout-")
        && entry.name.endsWith(`-${threadId}.jsonl`));
      if (matches.length > 1 || matches.length === 1 && match) return null;
      if (matches.length === 1) match = path.join(directory, matches[0].name);
    } catch (error) {
      if (error?.code !== "ENOENT") return null;
    }
  }
  return match;
};

const findCodexRolloutPath = async (threadId, environment) => {
  if (!THREAD_ID_PATTERN.test(String(threadId || ""))) return null;
  const codexRoot = environment.CODEX_HOME
    ? path.resolve(environment.CODEX_HOME)
    : path.join(os.homedir(), ".codex");
  try {
    const entries = await fs.readdir(path.join(codexRoot, "sessions"), {
      recursive: true,
      withFileTypes: true,
    });
    const match = entries.find((entry) => (
      entry.isFile()
      && entry.name.endsWith(".jsonl")
      && entry.name.includes(threadId)
    ));
    return match ? path.join(match.parentPath, match.name) : null;
  } catch {
    return null;
  }
};

const readCodexRuntime = async ({ hookInput, environment, signal }) => {
  const transcriptPath = typeof hookInput.transcript_path === "string"
    ? hookInput.transcript_path
    : await findCodexRolloutPath(
        resolveRuntimeClientSessionId(hookInput, environment),
        environment,
      );
  const turnContext = transcriptPath ? await readCodexTurnContext(transcriptPath, { signal }) : null;
  signal?.throwIfAborted();
  const modelId = typeof hookInput.model === "string" && hookInput.model.trim()
    ? hookInput.model.trim()
    : typeof turnContext?.model === "string"
      ? turnContext.model.trim()
      : null;
  // Model switches can reach hook payloads before the new turn_context is
  // flushed. An older model/turn's effort must never attest the new model.
  const contextMatches = (!turnContext?.model || turnContext.model === modelId)
    && (!hookInput.turn_id || !turnContext?.turn_id || hookInput.turn_id === turnContext.turn_id);
  const effortLevel = contextMatches && AGENT_RUNTIME_EFFORT_LEVELS.includes(turnContext?.effort)
    ? turnContext.effort
    : null;
  return {
    schemaVersion: 1,
    clientFamily: "codex",
    modelId,
    effortLevel,
    evidenceLevel: modelId ? "local_observed" : "unavailable",
    source: "codex_hook",
    observedAt: new Date().toISOString(),
  };
};

const readClaudeRuntime = async ({ hookInput, environment, signal }) => {
  const rows = typeof hookInput.transcript_path === "string"
    ? await parseJsonLinesFromTail(hookInput.transcript_path)
    : [];
  signal?.throwIfAborted();
  const transcriptModel = rows
    .flatMap((row) => [row?.message?.model, row?.model, row?.payload?.model])
    .find((value) => typeof value === "string" && value.trim());
  const modelId = (typeof hookInput.model === "string" ? hookInput.model.trim() : "")
    || transcriptModel
    || (typeof environment.TRELIO_CLAUDE_MODEL === "string"
      ? environment.TRELIO_CLAUDE_MODEL.trim()
      : "")
    || null;
  const hookEffort = hookInput?.effort?.level;
  const effortLevel = AGENT_RUNTIME_EFFORT_LEVELS.includes(hookEffort)
    ? hookEffort
    : AGENT_RUNTIME_EFFORT_LEVELS.includes(environment.CLAUDE_EFFORT)
      ? environment.CLAUDE_EFFORT
      : null;
  return {
    schemaVersion: 1,
    clientFamily: "claude-code",
    modelId,
    effortLevel,
    evidenceLevel: modelId ? "local_observed" : "unavailable",
    source: "claude_hook",
    observedAt: new Date().toISOString(),
  };
};

export const detectAgentRuntimeAttestation = async ({
  hookInput = {},
  environment = process.env,
  signal,
} = {}) => {
  signal?.throwIfAborted();
  // GigaCode's Claude-compatible hook payload also contains session_id. That
  // field alone must not make its transcript a Codex observation, even when a
  // developer launched the app with inherited CODEX_/CLAUDE_ variables.
  if (environment.GIGACODE_PROJECT_DIR) return {
    schemaVersion: 1, clientFamily: "other", modelId: null, effortLevel: null,
    evidenceLevel: "unavailable", source: "unknown", observedAt: new Date().toISOString(),
  };
  const claudeCode = Boolean(
    environment.CLAUDE_CODE_ENTRYPOINT
    || environment.CLAUDE_EFFORT
    || hookInput?.effort,
  );
  if (claudeCode) return readClaudeRuntime({ hookInput, environment, signal });
  if (
    environment.CODEX_THREAD_ID
    || hookInput.session_id
    || typeof hookInput.model === "string"
  ) {
    return readCodexRuntime({ hookInput, environment, signal });
  }
  return {
    schemaVersion: 1,
    clientFamily: "other",
    modelId: null,
    effortLevel: null,
    evidenceLevel: "unavailable",
    source: "unknown",
    observedAt: new Date().toISOString(),
  };
};
