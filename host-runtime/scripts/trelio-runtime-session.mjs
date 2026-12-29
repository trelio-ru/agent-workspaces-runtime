#!/usr/bin/env node

/**
 * Always-on runtime admission for Codex and Claude Code.
 *
 * The client boundary observes model/effort, registers an Ed25519 public key through
 * the paired bridge, and injects a fresh signature after each protected tool
 * call has been authored by the model. The private key never enters chat,
 * tool output, MCP arguments, Workspace or backend storage.
 */
import { DESKTOP_PROFILE_ORIGIN } from "./trelio-public-service-diagnostic.mjs";
import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { normalizeRuntimeChatId, saveRuntimeChatBinding, runtimeChatBindingPath, saveNativeCodexBridge } from "./trelio-runtime-chat-binding.mjs";
import { saveRuntimeProofBinding, runtimeProofBindingPath } from "./trelio-runtime-proof-preparation.mjs";
import { buildDiagnosticObservation, observationCode } from "./trelio-diagnostic-observation.mjs";
import { writeDiagnosticJournal } from "./trelio-diagnostic-journal.mjs";

// Runs after the private scope is closed, including ACL/DPAPI startup failures.
// No network, token read, state recovery or second private helper is allowed.
export const recordRuntimeHookDiagnostic = async (event, code, { write = writeDiagnosticJournal, origin = process.env.TRELIO_WORKSPACE_ORIGIN || DESKTOP_PROFILE_ORIGIN, effortUnavailable = false } = {}) => {
  let timer;
  try {
    const normalizedOrigin = new URL(origin).origin;
    const sample = buildDiagnosticObservation("runtime_hook", { operation: event }, code, { boundary: "hook" });
    // This is missing observation data, not a failed user operation. Preserve
    // the real hook outcome and its denominator, recording no model or content.
    if (effortUnavailable) sample.losses.push({ reason: "effort_observation_unavailable", count: 1 });
    await Promise.race([write(normalizedOrigin, sample),
      new Promise(resolve => { timer = setTimeout(resolve, 100); timer.unref?.(); })]);
  } catch { /* A telemetry failure must not alter the hook decision. */ }
  finally { clearTimeout(timer); }
};
import { ProcessDiagnosticError } from "./trelio-process-diagnostics.mjs";
import {
  HOST_RUNTIME_UPGRADE_REQUIRED_CODES, HostRuntimeRecoveryError,
  prepareHostRuntimeUpgrade, classifyHostRuntimeRecoveryFailure, resolveHostRuntimeLoader,
} from "./trelio-host-runtime-recovery.mjs";
import {
  readTrelioHookToolInput,
  resolveTrelioHookToolIdentity,
  TrelioHookToolIdentityError,
} from "./trelio-hook-tool-identity.mjs";
export { resolveTrelioMcpToolName } from "./trelio-hook-tool-identity.mjs";
import { spawn } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { isDirectModuleInvocation } from "./trelio-local-path.mjs";

import {
  AGENT_RUNTIME_EFFORT_LEVELS,
  detectAgentRuntimeAttestation,
  findRecentCodexRolloutPath,
  observeClaudeLocalMcpCall,
  resolveRuntimeClientSessionId,
} from "./trelio-runtime-attestation.mjs";
import {
  RUNTIME_HOOK_EXECUTION_TIMEOUT_MILLISECONDS,
  RUNTIME_PENDING_STATE_MAX_AGE_MILLISECONDS,
  RUNTIME_REGISTRATION_TIMEOUT_MILLISECONDS,
  RUNTIME_STATE_LOCK_STALE_MILLISECONDS,
  RUNTIME_STATE_LOCK_WAIT_MILLISECONDS,
  RUNTIME_HOOK_START_TIME_ENV,
  resolveRuntimeHookStartedAt,
  runtimeHookRemainingMilliseconds,
} from "./trelio-runtime-session-limits.mjs";
import {
  LOCAL_PROPOSAL_ROUTE_MARKER_MAX_BYTES,
  isActiveLocalProposalRouteMarker,
  resolveNativeProposalRouteMarkerPaths,
} from "./trelio-proposal-route-guard.mjs";
import { migrateCodexLegacyTrelioMcpForRuntime } from "./trelio-codex-routing.mjs";
import { normalizeCodexNavigationThreadId } from "./trelio-codex-conversation.mjs";
import { TRELIO_COMPACTION_RECOVERY_CONTEXT } from "./trelio-context-recovery.mjs";
import { recoverLocalContinuationArguments, validateLocalContinuationArguments } from "./trelio-local-continuation.mjs";
import {
  canInspectInstructionDelivery, hasManagedInstructionKeys, instructionContextBoundary,
  manageInstructionKeys, withoutModelInstructionKeys,
} from "./trelio-instruction-reuse.mjs";

import {
  assertRuntimeHookBudget, runtimeHookSignal, withRuntimeHookPrivateSession, withRuntimeHookStage, withPrivateProcessSession,
  createPrivateAclWorker, windowsPrivateWorkerOptions,
} from "./trelio-hook-private-session.mjs";

const DISCOVERY_TOOLS = new Set([
  "list_knowledge_base_pages", "list_contacts", "list_registries",
  "search_meetings", "list_workspaces", "list_agent_secrets",
  "search_agent_secrets", "search",
  "search_tasks", "search_agent_workspace_files", "list_companies",
  "list_projects", "search_agent_guidance", "list_agent_skills", "list_my_tasks",
  "list_project_tasks", "list_task_connections", "get_project_meta",
  "get_task_create_meta", "get_my_context", "resolve_user", "review_outgoing_message",
  "resolve_company_member", "resolve_status", "get_task_move_options",
  "list_notifications",
  // The backend checks human OAuth and accepts only skillId and action.
  // A runtime proof would make this otherwise valid approval request fail schema validation.
  "request_user_approval",
  // These are fixed client-side controls. They neither make a protected
  // business call nor have a remote admission target for a minted proof.
  "trelio_connect", "trelio_retry_catalog",
]);
const RECOVERY_TOOLS = new Set([
  "approve_agent_workspace_bridge_pairing",
  "list_agent_workspace_bridge_sessions",
  "revoke_agent_workspace_bridge_session",
]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CLAUDE_LOCAL_SESSION_ID = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

const claudeHostLocator = (environment, platform) => {
  if (!["darwin", "win32"].includes(platform)
    || environment.CLAUDE_CODE_ENTRYPOINT !== "claude-desktop"
    || !/^\d+\.\d+\.\d+(?:[-.][\w.-]+)?$/u.test(environment.CLAUDE_CODE_DESKTOP_APP_VERSION || "")
    || environment.SSH_CONNECTION || environment.SSH_CLIENT || environment.WSL_DISTRO_NAME
    || environment.CLAUDE_CODE_REMOTE_SESSION_ID) return null;
  const id = environment.CLAUDE_CODE_HOST_SESSION_ID;
  return CLAUDE_LOCAL_SESSION_ID.test(id || "") ? id : null;
};

// Windows normally hardens Fippo state on read. Claude owns its index, so
// never request a DACL change there. A refused optional read must not poison
// the scoped worker that still has to sign the protected MCP call.
const readWindowsClaudeRecord = async (file, { maximumBytes }) => {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size > maximumBytes) return null;
  const worker = createPrivateAclWorker({ ...windowsPrivateWorkerOptions(), signal: runtimeHookSignal() });
  let bytes;
  try {
    bytes = await worker.readClaudeRecord(path.toNamespacedPath(file));
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } finally {
    bytes?.fill(0);
    await worker.close();
  }
};

// Registration and title refresh must resolve the same native tab. The
// current MCP observation and the short-lived chat binding accept UUIDs
// through v8. The older private-state UUID pattern is for Fippo IDs only.
const readClaudeDesktopRecord = async ({ clientSessionId, claudeDesktopSessionId: locator, account, organization },
  { environment = process.env, platform = process.platform, home = os.homedir(), read }) => {
  if (!CLAUDE_LOCAL_SESSION_ID.test(locator)
    || ![clientSessionId, account, organization].every(id => typeof id === "string" && normalizeRuntimeChatId(id))) return null;
  const windows = platform === "win32";
  const paths = windows ? path.win32 : path;
  const roots = [];
  if (platform === "darwin" && paths.isAbsolute(home)) roots.push(paths.join(home, "Library", "Application Support", "Claude"));
  if (windows) {
    // Preserve the existing roaming and redirected MSIX lookup order. In
    // the separate Claude-Data layout the package directory itself holds
    // the index, without another Claude component. Never enumerate profiles.
    if (paths.isAbsolute(environment.APPDATA || "")) roots.push(paths.join(environment.APPDATA, "Claude"));
    if (paths.isAbsolute(environment.LOCALAPPDATA || "")) {
      roots.push(paths.join(environment.LOCALAPPDATA, "Packages", "Claude_pzs8sxrjxfjjc", "LocalCache", "Roaming", "Claude"));
      roots.push(paths.join(environment.LOCALAPPDATA, "Claude-Data", "claude_pzs8sxrjxfjjc"));
    }
  }
  if (!roots.length) return null;
  const readRecord = read ?? (windows ? readWindowsClaudeRecord : (await loadWorkspaceBridgeModule()).readPrivateJsonFile);
  for (const root of roots) {
    const file = paths.join(root, "claude-code-sessions", account, organization, locator + ".json");
    try {
      const record = await readRecord(file, { maximumBytes: 1024 * 1024 });
      return record?.sessionId === locator && record.cliSessionId === clientSessionId
        && !record.isArchived && !record.remoteTarget && !record.backend?.remoteTarget
        && typeof record.cwd === "string" && paths.isAbsolute(record.cwd) ? record : null;
    } catch (error) {
      // Only a missing file can select the next storage location. In
      // particular, do not route around an ACL failure or malformed JSON.
      if (error?.code !== "ENOENT") return null;
    }
  }
  return null;
};

export const observeClaudeDesktopLocalSession = async (clientSessionId, options = {}) => {
  const { environment = process.env, platform = process.platform } = options;
  const record = await readClaudeDesktopRecord({ clientSessionId,
    claudeDesktopSessionId: claudeHostLocator(environment, platform),
    account: environment.CLAUDE_CODE_ACCOUNT_UUID, organization: environment.CLAUDE_CODE_ORGANIZATION_UUID }, options);
  return record?.sessionId ?? null;
};

export const readClaudeDesktopTitle = async (binding, options = {}) => {
  const record = await readClaudeDesktopRecord(binding, options);
  return typeof record?.title === "string" ? record.title : null;
};

const HOOK_REQUIRED_CODE = "TRELIO_RUNTIME_HOOK_REQUIRED";
const HOOK_FAILED_CODE = "TRELIO_RUNTIME_HOOK_FAILED";
const SUPPORTED_HOOK_EVENTS = new Set(["SessionStart", "PreToolUse", "SessionEnd"]);
const HOST_RUNTIME_RECOVERY_CODES = HOST_RUNTIME_UPGRADE_REQUIRED_CODES;
const PLUGIN_UPGRADE_REQUIRED_CODE = "AGENT_WORKSPACE_PLUGIN_UPGRADE_REQUIRED";
const LEGACY_MCP_RESTART_REQUIRED_CODE = "TRELIO_CODEX_LEGACY_MCP_RESTART_REQUIRED";
const LEGACY_MCP_REMOVAL_FAILED_CODE = "TRELIO_CODEX_LEGACY_MCP_REMOVAL_FAILED";
const SAFE_ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,127}$/u;
// A clear event can wait for remote teardown. On SessionEnd the enclosing
// client budget wins and the already removed local key stays unavailable.
const RUNTIME_END_TIMEOUT_MILLISECONDS = 30_000;
const RUNTIME_STATE_EXPIRY_GRACE_MILLISECONDS = 30_000;
// SessionStart has a ten-second host budget, including cold Node startup and
// private ACL checks. A bounded sweep makes steady progress without letting a
// large or damaged owner-only directory delay the lifecycle hook indefinitely.
const RUNTIME_STATE_CLEANUP_SCAN_LIMIT = 256;
const RUNTIME_STATE_CLEANUP_REMOVE_LIMIT = 64;
let workspaceBridgeModulePromise;

// PreToolUse вызывается и для нетрелиевских инструментов. Большой bridge
// загружаем только после того, как установлено, что действительно нужен
// lifecycle state или защищённый Trelio proof.
const loadWorkspaceBridgeModule = () => {
  workspaceBridgeModulePromise ??= import("./trelio-workspace.mjs");
  return workspaceBridgeModulePromise;
};

const removeLaunchObservation = async (filePath, runtimeSessionId) => {
  const { removeCodexLaunchObservation } = await import("./trelio-codex-conversation.mjs");
  await removeCodexLaunchObservation(path.dirname(path.dirname(filePath)), runtimeSessionId);
};

const readStdinJson = async () => {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 512 * 1024) throw new Error("Hook input is too large.");
    chunks.push(Buffer.from(chunk));
  }
  // A launched hook with no payload cannot distinguish a protected PreToolUse
  // from an advisory lifecycle event. Returning success here would let Codex
  // call Trelio without updatedInput and obscure the local transport failure.
  if (chunks.length === 0) throw new Error("Hook input is empty.");
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
};

export const isProtectedTrelioToolName = (toolName) => Boolean(
  toolName && !DISCOVERY_TOOLS.has(toolName) && !RECOVERY_TOOLS.has(toolName)
);

const resolveToolInput = readTrelioHookToolInput;

const resolveRuntimeStateDirectory = async (configDirectory = null) => {
  if (configDirectory) return path.join(configDirectory, "runtime-sessions");
  const { resolveWorkspaceBridgeConfigDirectory } = await loadWorkspaceBridgeModule();
  return path.join(resolveWorkspaceBridgeConfigDirectory(), "runtime-sessions");
};

const statePathFor = async (clientSessionId, origin, namespace = "", configDirectory) => {
  const runtimeDirectory = await resolveRuntimeStateDirectory(configDirectory);
  return path.join(
    runtimeDirectory,
    `${crypto.createHash("sha256").update(`${origin}\n${namespace}${clientSessionId}`).digest("hex")}.json`,
  );
};

const wait = (milliseconds) => new Promise((resolve) => {
  setTimeout(resolve, milliseconds);
});

/**
 * The first two protected calls may be authored almost simultaneously. An
 * atomic private lock ensures they register one server session and then share
 * its local key. Without it, the last writer would orphan the other session
 * and one of the already-created proofs could fail nondeterministically.
 */
export const withRuntimeStateLock = async (filePath, operation) => {
  const lockPath = `${filePath}.lock`;
  const { ensurePrivateDirectory } = await loadWorkspaceBridgeModule();
  await withRuntimeHookStage("state_lock", () => ensurePrivateDirectory(path.dirname(filePath)));
  const startedAt = Date.now();

  for (;;) {
    assertRuntimeHookBudget();
    // Every retry, including a vanished or recovered stale lock, shares the
    // same deadline. Checking only the live-lock branch previously allowed
    // an undeletable stale directory to spin until the client killed us.
    if (Date.now() - startedAt >= RUNTIME_STATE_LOCK_WAIT_MILLISECONDS) {
      throw Object.assign(new Error("другая runtime-регистрация не завершилась вовремя"), { code: "TRELIO_RUNTIME_LOCK_TIMEOUT" });
    }
    try {
      await fs.mkdir(lockPath, { mode: 0o700 });
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const metadata = await fs.lstat(lockPath).catch((statError) => {
        // Only disappearance is an ordinary race. Permission/I/O failures
        // must retain their cause instead of looking like an absent lock.
        if (statError.code === "ENOENT") return null;
        throw statError;
      });
      if (metadata && (!metadata.isDirectory() || metadata.isSymbolicLink())) {
        throw Object.assign(new Error("локальная блокировка runtime-сессии имеет небезопасный тип"), { code: "TRELIO_RUNTIME_LOCK_UNSAFE" });
      }
      if (metadata && Date.now() - metadata.mtimeMs > RUNTIME_STATE_LOCK_STALE_MILLISECONDS) {
        await fs.rmdir(lockPath).catch((removeError) => {
          if (removeError.code === "ENOENT") return;
          // Never recursively remove someone else's lock contents or reset
          // ACLs. Report a bounded, value-free reason and leave it intact.
          const failure = new Error(
            `не удалось удалить устаревшую блокировку runtime-сессии (${removeError.code || "IO_ERROR"})`,
            { cause: removeError },
          );
          failure.code = "TRELIO_RUNTIME_LOCK_RECOVERY_FAILED";
          throw failure;
        });
      }
      await wait(40);
    }
  }

  try {
    // Once mkdir succeeds we own cleanup even if permission hardening fails.
    if (process.platform !== "win32") await fs.chmod(lockPath, 0o700);
    return await operation();
  } finally {
    await fs.rmdir(lockPath).catch(() => undefined);
  }
};

const readStoredState = (filePath) => withRuntimeHookStage("runtime_state_read", async () => {
  try {
    const { readPrivateJsonFile } = await loadWorkspaceBridgeModule();
    return await readPrivateJsonFile(filePath, { maximumBytes: 64 * 1_024 });
  } catch (error) {
    // Only an absent/raced-away or malformed record may be replaced. ACL,
    // cancellation and IO failures must stop this hook at the original stage,
    // never masquerade as a missing key and trigger another registration.
    if (error.code === "ENOENT" || error instanceof SyntaxError) return {};
    if (error.code === HOOK_FAILED_CODE) throw error;
    // Native fs errors and path validation include the private filename in
    // their message. Preserve a bounded OS code, but not that original text.
    const code = /^[A-Z][A-Z0-9_]{1,31}$/u.test(error.code || "") ? error.code : HOOK_FAILED_CODE;
    throw Object.assign(new Error(
      `не удалось безопасно прочитать runtime state (stage=runtime_state_read; reason=${code})`,
    ), { code });
  }
});

const parseRuntimeState = (state) => {
  try {
    if (
      state.schemaVersion !== 1
      || !UUID_PATTERN.test(String(state.runtimeSessionId || ""))
      || typeof state.privateKeyPkcs8 !== "string"
      || Number.isNaN(Date.parse(String(state.expiresAt || "")))
      || Date.parse(state.expiresAt) <= Date.now() + 30_000
    ) return null;
    crypto.createPrivateKey({
      key: Buffer.from(state.privateKeyPkcs8, "base64url"),
      format: "der",
      type: "pkcs8",
    });
    return state;
  } catch {
    return null;
  }
};

const readRuntimeState = async (filePath) => parseRuntimeState(await readStoredState(filePath));

// Старые подписки могли потерять свою короткую сессию ещё до установки
// версии с отдельным допуском. Берём только ID уже зарегистрированной
// живой сессии того же прямого MCP. Не регистрируем наблюдение из истории,
// не переносим ключ и не меняем срок сессии. Сервер заново проверит чат,
// привязку и политику, прежде чем выдать первый допуск этой подписке.
export const currentCodexSubscriptionSession = async ({ origin, threadId, configDirectory }) => {
  const file = await statePathFor(threadId, origin, "codex-mcp:", configDirectory);
  const state = await readRuntimeState(file);
  return state?.observation?.source === "codex_mcp" ? state.runtimeSessionId : null;
};

const parsePendingObservation = (state) => {
  return state.schemaVersion === 1
    && state.pending === true
    && state.observation
    && typeof state.observation === "object"
    ? state.observation
    : null;
};

const staleRuntimeStateReason = (state, nowMilliseconds) => {
  if (
    state?.schemaVersion === 1
    && state.pending === true
    && state.observation
    && typeof state.observation === "object"
  ) {
    const createdAtMilliseconds = Date.parse(String(state.createdAt || ""));
    return !Number.isNaN(createdAtMilliseconds)
      && createdAtMilliseconds
        <= nowMilliseconds - RUNTIME_PENDING_STATE_MAX_AGE_MILLISECONDS
      ? "pending"
      : null;
  }
  if (
    state?.schemaVersion === 1
    && UUID_PATTERN.test(String(state.runtimeSessionId || ""))
    && typeof state.privateKeyPkcs8 === "string"
  ) {
    const expiresAtMilliseconds = Date.parse(String(state.expiresAt || ""));
    return !Number.isNaN(expiresAtMilliseconds)
      && expiresAtMilliseconds
        <= nowMilliseconds + RUNTIME_STATE_EXPIRY_GRACE_MILLISECONDS
      ? "expired"
      : null;
  }
  // Unknown or damaged records stay visible to doctor as invalid. Automatic
  // cleanup only removes states whose safe lifecycle expiry can be proved.
  return null;
};

const readRuntimeStateForCleanup = async (filePath) => {
  // Cleanup never uses the record as authorization, but it still reads only a
  // bounded regular file under the already-verified owner-only directory.
  // Avoiding the normal per-file Windows ACL hardening is essential here: one
  // SessionStart may inspect hundreds of old records within a ten-second host
  // budget, while any malformed or widened file is simply preserved.
  const flags = fsConstants.O_RDONLY
    | (process.platform === "win32" ? 0 : (fsConstants.O_NOFOLLOW || 0));
  let handle;
  try {
    handle = await fs.open(filePath, flags);
    const metadata = await handle.stat();
    if (!metadata.isFile() || metadata.size > 64 * 1_024) return null;
    if (process.platform !== "win32") {
      const currentUserId = typeof process.getuid === "function" ? process.getuid() : null;
      if (
        (currentUserId !== null && metadata.uid !== currentUserId)
        || (metadata.mode & 0o777) !== 0o600
      ) return null;
    }
    return JSON.parse(await handle.readFile("utf8"));
  } catch {
    return null;
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
};

const removeStaleRuntimeLock = async (lockPath, nowMilliseconds) => {
  try {
    const metadata = await fs.lstat(lockPath);
    if (
      !metadata.isDirectory()
      || metadata.isSymbolicLink()
      || nowMilliseconds - metadata.mtimeMs <= RUNTIME_STATE_LOCK_STALE_MILLISECONDS
    ) return false;
    // Runtime registration locks are empty by construction. rmdir therefore
    // refuses a replaced or malformed non-empty directory instead of deleting
    // arbitrary contents.
    await fs.rmdir(lockPath);
    return true;
  } catch {
    return false;
  }
};

const removeStaleRuntimeState = async (filePath, nowMilliseconds) => {
  const lockPath = `${filePath}.lock`;
  try {
    // Reuse the registration lock namespace, but never wait during global
    // housekeeping: a live registration owns the state and must win.
    await fs.mkdir(lockPath, { mode: 0o700 });
    if (process.platform !== "win32") await fs.chmod(lockPath, 0o700);
  } catch {
    return null;
  }

  try {
    const state = await readRuntimeStateForCleanup(filePath);
    const reason = staleRuntimeStateReason(state, nowMilliseconds);
    if (!reason) return null;
    await fs.rm(filePath, { force: true });
    // The companion contains only an exact chat UUID, but shares the original
    // session lifetime. Its filename is derived without scanning other chats.
    const binding = runtimeChatBindingPath({ configDirectory: path.dirname(path.dirname(filePath)),
      origin: process.env.TRELIO_WORKSPACE_ORIGIN || DESKTOP_PROFILE_ORIGIN, runtimeSessionId: state.runtimeSessionId });
    if (binding) await fs.rm(binding, { force: true });
    const proofBinding = runtimeProofBindingPath({ configDirectory: path.dirname(path.dirname(filePath)),
      runtimeSessionId: state.runtimeSessionId });
    if (proofBinding) await fs.rm(proofBinding, { force: true });
    await removeLaunchObservation(filePath, state.runtimeSessionId);
    return reason;
  } catch {
    return null;
  } finally {
    await fs.rmdir(lockPath).catch(() => undefined);
  }
};

/**
 * Recover lifecycle residue left when a client crashes or omits SessionEnd.
 * The sweep is local, bounded and fail-closed: it never contacts the backend,
 * waits for a live lock or removes a record without proving its expiry.
 */
export const cleanupStaleRuntimeSessions = async ({
  configDirectory = null,
  nowMilliseconds = Date.now(),
} = {}) => {
  const runtimeDirectory = await resolveRuntimeStateDirectory(configDirectory);
  const { ensurePrivateDirectory } = await loadWorkspaceBridgeModule();
  // One directory-level ACL verification gives the sweep a private namespace.
  // State used to sign a proof still goes through the stricter per-file reader.
  await ensurePrivateDirectory(runtimeDirectory);
  const entries = await fs.readdir(runtimeDirectory, { withFileTypes: true });

  const staleLockEntries = entries
    .filter((entry) => entry.isDirectory() && entry.name.endsWith(".json.lock"))
    .slice(0, RUNTIME_STATE_CLEANUP_SCAN_LIMIT);
  let staleLocksRemoved = 0;
  for (const entry of staleLockEntries) {
    if (staleLocksRemoved >= RUNTIME_STATE_CLEANUP_REMOVE_LIMIT) break;
    if (await removeStaleRuntimeLock(
      path.join(runtimeDirectory, entry.name),
      nowMilliseconds,
    )) staleLocksRemoved += 1;
  }

  const stateEntries = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .slice(0, RUNTIME_STATE_CLEANUP_SCAN_LIMIT);
  let expiredRemoved = 0;
  let pendingRemoved = 0;
  for (const entry of stateEntries) {
    if (expiredRemoved + pendingRemoved >= RUNTIME_STATE_CLEANUP_REMOVE_LIMIT) break;
    const reason = await removeStaleRuntimeState(
      path.join(runtimeDirectory, entry.name),
      nowMilliseconds,
    );
    if (reason === "expired") expiredRemoved += 1;
    if (reason === "pending") pendingRemoved += 1;
  }

  return { expiredRemoved, pendingRemoved, staleLocksRemoved };
};

const isTransientError = (error) => (
  [408, 429, 500, 502, 503, 504].includes(Number(error?.statusCode))
  || ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN", "ENOTFOUND"]
    .includes(String(error?.code || error?.cause?.code || ""))
);

const retryIdempotentRequest = async (operation) => {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isTransientError(error) || attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 150 * (2 ** attempt)));
    }
  }
  throw lastError;
};

// One flag per invocation even when initial admission and refresh both read
// the observation. The diagnostic is flushed after the private scope closes.
const unavailableEffortEvents = new WeakSet();
// A native client adapter supplies evidence through an invocation-local closure,
// never through hook JSON, environment, tool arguments or global mutable state.
// AsyncLocalStorage keeps concurrent Harness agents from borrowing each other's
// model/session while reusing the exact existing key/refresh/nonce engine.
const nativeRuntimeObservation = new AsyncLocalStorage();
let nativeCleanupAfter = 0;
const observeRuntimeForHook = async (hookInput) => {
  const observation = await withRuntimeHookStage("runtime_attestation", () => nativeRuntimeObservation.getStore() ?? detectAgentRuntimeAttestation({ hookInput, signal: runtimeHookSignal() }));
  if (observation.modelId && observation.effortLevel === null) unavailableEffortEvents.add(hookInput);
  return observation;
};

const sameRuntimeConfiguration = (left, right) => Boolean(left && right
  && ["clientFamily", "modelId", "effortLevel", "source", "evidenceLevel"].every(key => left[key] === right[key]));

const createRuntimeRegistration = async (origin) => {
  const {
    requireToken, registerAgentRuntimeHookSession, recoverRejectedBridgeSession, TrelioApiError,
  } = await loadWorkspaceBridgeModule();

  // Keychain/DPAPI reads use the invocation's private budget. Start the
  // separate HTTP budget only when pairing, reconciliation or registration
  // needs the network. All registration attempts share that one deadline.
  let registrationSignal;
  const networkOptions = { onStatus: () => undefined };
  Object.defineProperty(networkOptions, "signal", {
    enumerable: true,
    get: () => {
      assertRuntimeHookBudget();
      registrationSignal ??= AbortSignal.any([
        AbortSignal.timeout(RUNTIME_REGISTRATION_TIMEOUT_MILLISECONDS),
        ...(runtimeHookSignal() ? [runtimeHookSignal()] : []),
      ]);
      return registrationSignal;
    },
  });
  let token, bridgeBinding;
  const setToken = (nextToken) => {
    token = nextToken;
    // The fingerprint is scoped to this server and stays in owner-private
    // state. Always derive it from the exact credential used for registration.
    bridgeBinding = crypto.createHash("sha256")
      .update("trelio-runtime-bridge-v1\0").update(origin).update("\0").update(token).digest("hex");
    return bridgeBinding;
  };
  const readBinding = async (fresh = false) => {
    if (!token || fresh) setToken(await withRuntimeHookStage("bridge_credentials", () => requireToken(origin, networkOptions)));
    return bridgeBinding;
  };
  const register = async (input, { recoveringLegacyBinding = false, boundKey = false } = {}) => {
    const originalBinding = await readBinding();
    const signal = networkOptions.signal;
    const submit = () => withRuntimeHookStage("runtime_registration", () => retryIdempotentRequest(() => (
      registerAgentRuntimeHookSession({ ...input, origin, token, signal })
    )));
    let result;
    try {
      result = await submit();
    } catch (error) {
      if (runtimeHookSignal()?.aborted) throw error;
      // Only a receipt for the exact old key, chat and owner can resolve an
      // unknown binding. A generic 409, expired session or policy denial
      // cannot authorize a fresh registration.
      if (recoveringLegacyBinding && error instanceof TrelioApiError
        && error.statusCode === 409 && error.code === "RUNTIME_SESSION_BRIDGE_CHANGED") return null;
      const replacement = await withRuntimeHookStage("bridge_credentials", () => (
        recoverRejectedBridgeSession(origin, token, error, networkOptions)
      ));
      // A pending key belongs to the credential in its durable record.
      // Let the caller save a new key against the replacement before sending it.
      if (setToken(replacement) !== originalBinding && (input.previousRuntimeSessionId || boundKey)) return null;
      result = await submit();
    }
    return { ...result, bridgeBinding };
  };
  return { readBinding, register };
};

const createRuntimeState = async ({
  register, bridgeBinding, clientSessionId, filePath, observation,
  previousState = null, replacedState = null, instructionContext = null, claudeDesktopSessionId = null,
}) => {
  const pendingField = previousState ? "pendingRefresh" : "pendingRegistration";
  const retained = previousState ?? replacedState;
  const pending = retained?.[pendingField];
  // A pending legacy refresh had no fingerprint. It is reusable only after
  // hydration confirmed the preceding snapshot with its original key.
  const pendingBinding = pending?.bridgeBinding ?? (previousState && bridgeBinding);
  const privateKey = pending && pendingBinding === bridgeBinding && sameRuntimeConfiguration(pending.observation, observation)
    ? crypto.createPrivateKey({ key: Buffer.from(pending.privateKeyPkcs8, "base64url"), format: "der", type: "pkcs8" })
    : crypto.generateKeyPairSync("ed25519").privateKey;
  const publicKeySpki = crypto.createPublicKey(privateKey).export({ type: "spki", format: "der" }).toString("base64url");
  const privateKeyPkcs8 = privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url");
  const { writePrivateJsonFile } = await loadWorkspaceBridgeModule();
  // Preserve the accepted snapshot while a successor is being registered. An
  // uncertain reply can be recovered with the same key on the same binding.
  if (retained) await withRuntimeHookStage("runtime_state_write", () => writePrivateJsonFile(filePath, {
    ...retained, [pendingField]: { privateKeyPkcs8, observation, bridgeBinding },
  }));

  const registration = await register({ clientSessionId, observation, publicKeySpki,
    claudeDesktopSessionId, previousRuntimeSessionId: previousState?.runtimeSessionId }, { boundKey: Boolean(retained) });
  if (!registration) return null;
  if ((previousState || ["codex_mcp", "claude_mcp"].includes(observation.source)) && (!registration.runtimeRefreshSupported
    || (previousState && Date.parse(registration.expiresAt) > Date.parse(previousState.expiresAt))
    || !sameRuntimeConfiguration(registration.observation, observation))) {
    throw Object.assign(new Error("сервер не подтвердил неизменяемый снимок новой конфигурации runtime"), { code: "TRELIO_RUNTIME_REFRESH_INVALID" });
  }
  const state = {
    schemaVersion: 1,
    runtimeSessionId: registration.runtimeSessionId,
    expiresAt: registration.expiresAt,
    privateKeyPkcs8,
    bridgeBinding: registration.bridgeBinding,
    observation: registration.observation,
    ...(claudeDesktopSessionId && { claudeDesktopLocatorObserved: claudeDesktopSessionId }),
    ...(claudeDesktopSessionId && registration.claudeDesktopSessionId === claudeDesktopSessionId && { claudeDesktopSessionId }),
    runtimeRefreshSupported: registration.runtimeRefreshSupported,
    instructionContext,
  };
  await withRuntimeHookStage("runtime_state_write", () => writePrivateJsonFile(filePath, state));
  return state;
};

const selectRuntimeState = async ({ hookInput, state, filePath, origin, clientSessionId, claudeDesktopSessionId }) => {
  const registration = await createRuntimeRegistration(origin);
  const observed = await observeRuntimeForHook(hookInput);
  const nativeMcp = ["codex_mcp", "claude_mcp"].includes(observed.source);
  const requireRefreshSupport = () => {
    if (nativeMcp) throw Object.assign(new Error("Сервер не подтвердил обновление наблюдения MCP."),
      { code: "TRELIO_RUNTIME_REFRESH_INVALID" });
  };
  const observedNow = Boolean(observed.modelId && observed.evidenceLevel === "local_observed");
  const requireObservation = () => {
    if (!observedNow) throw Object.assign(new Error("текущий hook не смог определить модель; повторите запрос после появления данных текущего хода"),
      { code: "TRELIO_RUNTIME_OBSERVATION_REQUIRED" });
  };
  const needsLocator = (current) => Boolean(claudeDesktopSessionId && !current.claudeDesktopLocatorObserved);
  const canReuseLegacy = (current, binding) => current.runtimeRefreshSupported === false
    && (current.bridgeBinding ?? current.legacyUnverifiedBinding) === binding;

  if (state && (state.bridgeBinding || state.legacyUnverifiedBinding)) {
    if (state.runtimeRefreshSupported !== false) requireObservation();
    const bridgeBinding = await registration.readBinding();
    if (canReuseLegacy(state, bridgeBinding)) {
      requireRefreshSupport();
      return state;
    }
    if (state.bridgeBinding === bridgeBinding && sameRuntimeConfiguration(state.observation, observed)
      && !state.pendingRefresh && !needsLocator(state)) return state;
  }

  return withRuntimeStateLock(filePath, async () => {
    const saved = await readStoredState(filePath);
    let current = parseRuntimeState(saved);
    if (state && !current) {
      // Preserve the lifecycle fence when a clear or SessionEnd removes the
      // snapshot between the optimistic read and acquiring its lock.
      throw Object.assign(new Error("runtime-сессия завершилась во время обновления"), { code: "TRELIO_RUNTIME_REFRESH_INVALID" });
    }
    const pending = !current && parsePendingObservation(saved);
    const initialObservation = pending?.modelId && pending.evidenceLevel === "local_observed" ? pending : null;
    if (!current && !initialObservation && !observedNow) {
      // Preserve the established first-call error and avoid starting pairing
      // while the first observation is still unavailable.
      throw new Error("активный клиентский hook не смог определить модель. Повторите запрос; если ошибка сохранится, начните новую задачу");
    }
    if (current && current.runtimeRefreshSupported !== false) requireObservation();
    // If another process published a new snapshot while we waited, the
    // credential read for the optimistic path may predate that registration.
    // Re-read before deciding whether the currently stored state is obsolete.
    let bridgeBinding = await registration.readBinding(current?.runtimeSessionId !== state?.runtimeSessionId);
    const registerState = (options) => createRuntimeState({
      register: registration.register, clientSessionId, filePath, claudeDesktopSessionId,
      observation: observed, bridgeBinding, ...options,
    });
    const replaceBinding = async () => {
      requireObservation();
      // A replacement requires current evidence. Old observations, pending
      // refresh keys and instruction delivery state belong to the old binding.
      // If recovery rotates the credential again, persist its own pending key.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        bridgeBinding = await registration.readBinding();
        // Reconciliation can return to the original credential. A base
        // registration on that bridge would end the still-pinned snapshots.
        if (bridgeBinding === current.bridgeBinding) break;
        const replacement = await registerState({ replacedState: current });
        if (replacement) return replacement;
      }
      throw Object.assign(new Error("Привязка устройства изменилась во время регистрации runtime-сессии."),
        { code: "RUNTIME_SESSION_BRIDGE_CHANGED" });
    };
    if (!current) {
      return registerState({
        observation: observedNow || !initialObservation ? observed : { ...initialObservation, observedAt: observed.observedAt },
        instructionContext: saved.instructionContext ?? null,
      });
    }
    if ((current.bridgeBinding && current.bridgeBinding !== bridgeBinding)
      || (!current.bridgeBinding && current.pendingRegistration?.bridgeBinding === bridgeBinding)) return replaceBinding();
    if (canReuseLegacy(current, bridgeBinding)) {
      requireRefreshSupport();
      return current;
    }
    const { writePrivateJsonFile } = await loadWorkspaceBridgeModule();
    if (!current.bridgeBinding || current.runtimeRefreshSupported === undefined) {
      // Migrate old state with the same key and predecessor ID. The backend
      // either confirms the existing immutable snapshot or verifies a device
      // change. The old credential is never reconstructed from local state.
      requireObservation();
      const key = crypto.createPrivateKey({ key: Buffer.from(current.privateKeyPkcs8, "base64url"), format: "der", type: "pkcs8" });
      let confirmed;
      try {
        confirmed = await registration.register({
          clientSessionId, observation: observed, previousRuntimeSessionId: current.runtimeSessionId,
          publicKeySpki: crypto.createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64url"),
        }, { recoveringLegacyBinding: true });
      } catch (error) {
        if (error.statusCode !== 404 || current.runtimeRefreshSupported === true
          || (current.legacyUnverifiedBinding && current.legacyUnverifiedBinding !== bridgeBinding)) throw error;
        requireRefreshSupport();
        current = { ...current, runtimeRefreshSupported: false,
          ...(current.bridgeBinding ? {} : { legacyUnverifiedBinding: bridgeBinding }) };
        await withRuntimeHookStage("runtime_state_write", () => writePrivateJsonFile(filePath, current));
        return current;
      }
      if (!confirmed) return replaceBinding();
      if (confirmed.runtimeSessionId !== current.runtimeSessionId || confirmed.expiresAt !== current.expiresAt) {
        throw Object.assign(new Error("сервер не подтвердил исходную runtime-сессию"), { code: "TRELIO_RUNTIME_REFRESH_INVALID" });
      }
      current = { ...current, bridgeBinding: confirmed.bridgeBinding, observation: confirmed.observation,
        runtimeRefreshSupported: confirmed.runtimeRefreshSupported };
      await withRuntimeHookStage("runtime_state_write", () => writePrivateJsonFile(filePath, current));
    }
    if (!current.runtimeRefreshSupported) {
      requireRefreshSupport();
      return current;
    }
    requireObservation();
    // Legacy hooks can temporarily miss the effort of the same model.
    // Preserve the observed value only within the SAME admitted binding.
    if (observed.source !== "deepseek_native" && !nativeMcp && observed.modelId === current.observation?.modelId
      && observed.effortLevel === null && current.observation.effortLevel !== null) return current;
    if (sameRuntimeConfiguration(current.observation, observed) && !needsLocator(current)) {
      if (current.pendingRefresh || current.pendingRegistration) {
        delete current.pendingRefresh;
        delete current.pendingRegistration;
        await withRuntimeHookStage("runtime_state_write", () => writePrivateJsonFile(filePath, current));
      }
      return current;
    }
    return await registerState({ previousState: current, instructionContext: current.instructionContext }) ?? replaceBinding();
  });
};

export const buildRuntimeSessionProof = ({ state, toolName, now = new Date(), localFiles = [], localFilePayload }) => {
  const issuedAt = now.toISOString();
  const nonce = crypto.randomUUID();
  const payload = Buffer.from([
    "trelio-runtime-proof-v1",
    state.runtimeSessionId,
    toolName,
    issuedAt,
    nonce,
  ].join("\n"), "utf8");
  const privateKey = crypto.createPrivateKey({
    key: Buffer.from(state.privateKeyPkcs8, "base64url"),
    format: "der",
    type: "pkcs8",
  });
  const proof = {
    schemaVersion: 1,
    runtimeSessionId: state.runtimeSessionId,
    issuedAt,
    nonce,
    signature: crypto.sign(null, payload, privateKey).toString("base64url"),
  };
  // Keep the original v1 admission signature byte-for-byte compatible. This
  // independent optional signature binds preview paths to the same tool,
  // session and one-use nonce; an old backend simply strips the extension.
  if (localFiles.length && localFilePayload) proof.localFilePreviews = {
    files: localFiles,
    signature: crypto.sign(null, localFilePayload(proof, toolName, localFiles), privateKey).toString("base64url"),
  };
  return proof;
};

const emitHookOutput = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

const writeUpdatedInput = (toolInput, proof, emit = emitHookOutput) => {
  emit({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      updatedInput: {
        ...toolInput,
        runtimeSessionProof: proof,
      },
    },
  });
};

const writeDeniedLocalProposalRenderer = (emit = emitHookOutput) => {
  emit({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "Bridge уже выбрал local proposal provider для этой цели. Native renderer остановлен до запуска, чтобы хост не смонтировал лишнюю App-карточку. Используй уже полученный continue_trelio_local_action с route=proposal_context или вызови его для exact цели, затем следуй его nextCall к trelio-remote-skills.render_trelio_local_proposal с целью внутри payload.target.",
    },
  });
};

const shouldDenyNativeProposalRenderer = async ({ origin, toolName, toolInput }) => {
  const {
    readPrivateJsonFile,
    resolveWorkspaceBridgeConfigDirectory,
  } = await loadWorkspaceBridgeModule();
  const markerPaths = resolveNativeProposalRouteMarkerPaths({
    configDirectory: resolveWorkspaceBridgeConfigDirectory(),
    origin,
    toolName,
    toolInput,
  });

  for (const markerPath of markerPaths) {
    const marker = await readPrivateJsonFile(markerPath, {
      maximumBytes: LOCAL_PROPOSAL_ROUTE_MARKER_MAX_BYTES,
    });
    if (isActiveLocalProposalRouteMarker({ marker, markerPath })) return true;
    if (Object.keys(marker).length > 0) {
      // Expired/unknown marker state has no authority. Removing this exact
      // hashed file prevents stale local routing from affecting later plain
      // company calls after an encryption transition or plugin upgrade.
      await fs.rm(markerPath, { force: true });
    }
  }
  return false;
};

const runPreToolUse = async (hookInput, emit = emitHookOutput, { shareBridgeSession = false } = {}) => {
  const identity = resolveTrelioHookToolIdentity(hookInput);
  if (identity.status === "invalid") throw new TrelioHookToolIdentityError(identity.reason);
  if (identity.status === "unrelated") return;
  const toolName = identity.toolName;
  const origin = nativeRuntimeObservation.getStore() ? DESKTOP_PROFILE_ORIGIN
    : process.env.TRELIO_WORKSPACE_ORIGIN || DESKTOP_PROFILE_ORIGIN;
  let toolInput = resolveToolInput(hookInput);
  if (identity.status === "local") {
    toolInput = await recoverLocalContinuationArguments({ hookInput, input: toolInput, signal: runtimeHookSignal() });
    validateLocalContinuationArguments(toolInput);
  }
  if (!isProtectedTrelioToolName(toolName)) {
    if (!hasManagedInstructionKeys(identity, toolInput)) {
      if (JSON.stringify(toolInput) !== JSON.stringify(resolveToolInput(hookInput))) {
        emit({ hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: toolInput } });
      }
      return;
    }
    // Discovery must not register a protected session or change approval policy.
    // Missing/private-state read failures disable only reuse and remove authored
    // hints; the ordinary discovery call continues with complete authority.
    let boundary = null;
    try {
      const sessionId = resolveRuntimeClientSessionId(hookInput);
      // Unsupported clients (including Claude) must not acquire new private
      // filesystem/ACL prerequisites just to perform an ordinary discovery.
      if (sessionId && canInspectInstructionDelivery(hookInput, identity)) {
        boundary = (await readStoredState(await statePathFor(sessionId, origin))).instructionContext;
      }
    } catch { /* Optional delivery evidence is unavailable. */ }
    const updatedInput = await manageInstructionKeys({ hookInput, identity, input: toolInput, boundary });
    if (JSON.stringify(updatedInput) !== JSON.stringify(resolveToolInput(hookInput))) {
      emit({ hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput } });
    }
    return;
  }
  if (await shouldDenyNativeProposalRenderer({ origin, toolName, toolInput })) {
    writeDeniedLocalProposalRenderer(emit);
    return;
  }
  const clientSessionId = resolveRuntimeClientSessionId(hookInput);
  if (!clientSessionId) throw Object.assign(new Error("клиент не передал session_id"), { code: "TRELIO_RUNTIME_SESSION_ID_REQUIRED" });
  // A previously loaded companion can still run during a rolling update.
  // Its lifecycle owns a different local file, even for the same chat.
  const source = nativeRuntimeObservation.getStore()?.source;
  const namespace = source === "codex_mcp" ? "codex-mcp:" : source === "claude_mcp" ? "claude-mcp:" : "";
  const filePath = await statePathFor(clientSessionId, origin, namespace);
  const storedState = await readRuntimeState(filePath);
  const hostLocator = claudeHostLocator(process.env, process.platform);
  // Reuse evidence only within the same native host tab.
  const claudeDesktopSessionId = hostLocator && (storedState?.claudeDesktopLocatorObserved === hostLocator
    ? hostLocator : await observeClaudeDesktopLocalSession(clientSessionId));
  const state = await selectRuntimeState({
    hookInput, state: storedState, filePath, origin, clientSessionId, claudeDesktopSessionId,
  });
  assertRuntimeHookBudget();
  const bridge = await loadWorkspaceBridgeModule();
  await saveRuntimeChatBinding({ configDirectory: bridge.resolveWorkspaceBridgeConfigDirectory(),
    origin, runtimeSessionId: state.runtimeSessionId, clientSessionId,
    ...(claudeDesktopSessionId && state.claudeDesktopSessionId === claudeDesktopSessionId && {
      claudeDesktopSessionId, account: process.env.CLAUDE_CODE_ACCOUNT_UUID,
      organization: process.env.CLAUDE_CODE_ORGANIZATION_UUID }),
    clientFamily: state.observation?.clientFamily, expiresAt: state.expiresAt,
    readPrivateJsonFile: bridge.readPrivateJsonFile, writePrivateJsonFile: bridge.writePrivateJsonFile });
  if (process.platform === "win32" && shareBridgeSession) {
    // The trusted remote transport owns the credential that registered this
    // observation. The local MCP reuses that store for any continuation which
    // carries the issued session, independently of the originating tool.
    await saveNativeCodexBridge({ origin, threadId: clientSessionId, runtimeSessionId: state.runtimeSessionId,
      expiresAt: state.expiresAt, bridgeDirectory: bridge.resolveWorkspaceBridgeConfigDirectory() },
    { writePrivateJsonFile: bridge.writePrivateJsonFile }).catch(() => undefined);
  }
  const updatedInput = await manageInstructionKeys({
    hookInput, identity, input: toolInput, boundary: state.instructionContext,
  });
  if (identity.status === "local" && (toolInput.route === "action"
    || (toolInput.route === "context" && toolInput.parameters.operation === "native_read"
      && toolName === "get_agent_instructions"))) {
    // A private locator lets the local host validate this hook's original
    // signature before a long preparation and renew only that same nonce.
    // No key/model/effort is added to the MCP envelope or client environment.
    await withRuntimeHookStage("runtime_state_write", () => saveRuntimeProofBinding({
      configDirectory: bridge.resolveWorkspaceBridgeConfigDirectory(), origin, clientSessionId,
      runtimeSessionId: state.runtimeSessionId, expiresAt: state.expiresAt,
      stateNamespace: namespace,
      writePrivateJsonFile: bridge.writePrivateJsonFile,
    }));
  }
  assertRuntimeHookBudget();
  let localFiles = [], localFilePayload;
  if (identity.status === "native" && state.observation?.clientFamily === "codex") {
    const previews = await import("./trelio-proposal-local-files.mjs");
    const files = previews.selectNativeProposalFiles(toolName, updatedInput);
    if (files.length) {
      // Preview preparation is optional and cannot consume the admission
      // deadline. A short independent budget leaves the original proof and
      // download flow available on slow disks or a large Run registry.
      const previewSignal = AbortSignal.any([runtimeHookSignal(), AbortSignal.timeout(2_000)]);
      localFiles = await previews.prepareLocalProposalFiles({ origin, files, signal: previewSignal });
      localFilePayload = previews.localProposalFileProofPayload;
    }
  }
  assertRuntimeHookBudget();
  const launchBudget = Math.min(2_000, runtimeHookRemainingMilliseconds("PreToolUse", {
    startedAt: resolveRuntimeHookStartedAt(),
  }) - 1_000);
  if (launchBudget >= 250 && typeof hookInput.cwd === "string"
    && (state.observation?.clientFamily === "codex"
      || (state.claudeDesktopSessionId && state.claudeDesktopSessionId === claudeHostLocator(process.env, process.platform)))) {
    // The lifecycle event owns the selected folder. Never substitute this
    // long-lived MCP process's cwd or an agent-authored workingDirectory.
    const { synchronizeDesktopLaunchFolder } = await import("./trelio-codex-conversation.mjs");
    await synchronizeDesktopLaunchFolder({ hookInput, state, origin,
      signal: AbortSignal.any([runtimeHookSignal(), AbortSignal.timeout(launchBudget)]) });
  }
  assertRuntimeHookBudget();
  writeUpdatedInput(updatedInput, buildRuntimeSessionProof({ state, toolName, localFiles, localFilePayload }), emit);
};

/**
 * Native Harness dispatch boundary. The adapter has already frozen the actual
 * request header; this library entry is not an MCP method or CLI argument.
 * Reuse the SAME hook engine, including private paths, refresh, pairing,
 * proposal route guard and proof-preparation binding. Proofs never enter the
 * Harness-authored tool arguments or recorded tool input.
 */
export const prepareNativeRuntimeToolArguments = async ({ sessionId, observation, toolName, input, signal, desktop = false }) => {
  if (observation?.clientFamily !== "deepseek-harness" || observation.source !== "deepseek_native"
      || observation.evidenceLevel !== "local_observed" || typeof observation.modelId !== "string"
      || !/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,254}$/u.test(observation.modelId)
      || (observation.effortLevel !== null && !["low", "medium", "high", "xhigh", "max", "ultra"].includes(observation.effortLevel))
      || typeof sessionId !== "string" || !sessionId || sessionId.length > 256) {
    throw Object.assign(new Error("Harness не подтвердил текущую модель и сессию."), { code: "TRELIO_RUNTIME_OBSERVATION_REQUIRED" });
  }
  return prepareObservedRuntimeToolArguments({
    sessionId: `${desktop === true ? "dsh-desktop" : "dsh"}:${sessionId}`, observation, toolName, input, signal,
  });
};

/** The ordinary Codex chat attaches its effective settings to the outer MCP
 * frame. Read the frame only: no model-authored arguments, prior turn, or
 * SessionStart file can supply settings for this invocation. */
export const observeCodexMcpTurn = (metadata, clientInfo, now = new Date()) => {
  if (clientInfo?.name !== "codex-mcp-client") return null;
  const turn = metadata?.["x-codex-turn-metadata"];
  const sessionId = normalizeCodexNavigationThreadId(metadata?.threadId);
  const modelId = turn?.model;
  if (!sessionId || !turn || (turn.thread_id !== undefined && normalizeCodexNavigationThreadId(turn.thread_id) !== sessionId)
    || typeof turn?.turn_id !== "string" || !turn.turn_id || turn.turn_id.length > 256
    || typeof modelId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,254}$/u.test(modelId)) return null;
  return { sessionId, observation: {
    schemaVersion: 1, clientFamily: "codex", source: "codex_mcp", evidenceLevel: "local_observed",
    modelId, effortLevel: AGENT_RUNTIME_EFFORT_LEVELS.includes(turn.reasoning_effort) ? turn.reasoning_effort : null,
    observedAt: now.toISOString(),
  } };
};

export const cleanNativeRuntimeToolArguments = (input) => Object.fromEntries(Object.entries(input ?? {}).filter(([key]) =>
  !["runtimeSessionProof", "knownInstructionRevisionKey", "knownInstructionLayerKeys", "knownInstructionKey"].includes(key)));

export const prepareCodexMcpToolArguments = ({ metadata, clientInfo, toolName, input, signal, shareBridgeSession = false }) => {
  const evidence = observeCodexMcpTurn(metadata, clientInfo);
  const cleaned = cleanNativeRuntimeToolArguments(input);
  // The existing backend still decides whether the current company requires
  // evidence. A missing observation never reuses an injected legacy proof.
  if (!evidence) return withoutModelInstructionKeys(cleaned,
    resolveTrelioHookToolIdentity({ tool_name: toolName, tool_input: cleaned }));
  return prepareObservedRuntimeToolArguments({ ...evidence, toolName, input, signal, shareBridgeSession,
    codexCallId: metadata.callId, codexVersion: metadata["x-codex-turn-metadata"].codex_version });
};

export class ClaudeLocalMcpObservationError extends Error {
  code = "TRELIO_RUNTIME_OBSERVATION_REQUIRED";

  constructor() {
    super("Claude Code Local пока не записал модель и effort для этого вызова. Повторите вызов в локальной сессии.");
  }
}

export const requireClaudeLocalMcpObservation = async (options) => {
  const evidence = await observeClaudeLocalMcpCall(options);
  if (!evidence) throw new ClaudeLocalMcpObservationError();
  return evidence;
};

export const prepareClaudeLocalMcpToolArguments = async ({ metadata, toolName, input, signal, evidence }) => {
  const cleaned = cleanNativeRuntimeToolArguments(input);
  const identity = resolveTrelioHookToolIdentity({ tool_name: toolName, tool_input: cleaned });
  if (identity.status === "invalid") throw new TrelioHookToolIdentityError(identity.reason);
  if (!isProtectedTrelioToolName(identity.toolName)) return cleaned;
  return prepareObservedRuntimeToolArguments({
    ...(evidence ?? await requireClaudeLocalMcpObservation({ metadata, signal })), toolName, input: cleaned, signal,
  });
};

const prepareObservedRuntimeToolArguments = async ({
  sessionId, cwd, observation, toolName, input, signal, codexCallId, codexVersion, shareBridgeSession,
}) => {
  // Shared preparation keeps proposal files, private continuation recovery,
  // registration, refresh and proof renewal behind the same existing boundary.
  const hookInput = { hook_event_name: "PreToolUse", session_id: sessionId,
    tool_name: toolName, tool_input: cleanNativeRuntimeToolArguments(input), ...(cwd && { cwd }) };
  let updated = hookInput.tool_input;
  // Some encrypted continuations carry a reference to arguments left in the
  // originating chat. Recover only that exact recorded tool call, as before.
  // Model and effort still come exclusively from the current MCP request.
  if (observation.source === "codex_mcp" && updated.parameters?.nativeCallRef
    && typeof codexCallId === "string" && codexCallId.length <= 256) {
    const transcript = await findRecentCodexRolloutPath(sessionId);
    if (transcript) {
      hookInput.transcript_path = transcript;
      hookInput.tool_use_id = codexCallId;
      hookInput.codex_mcp_version = codexVersion;
    }
  }
  const emit = ({ hookSpecificOutput: decision }) => {
    if (decision?.permissionDecision === "deny") throw Object.assign(new Error(decision.permissionDecisionReason),
      { code: "TRELIO_LOCAL_PROPOSAL_ROUTE_REQUIRED" });
    if (decision?.updatedInput) updated = decision.updatedInput;
  };
  // Native MCP does not run under the legacy client's 30-second hook kill.
  // Give it the full shared dispatch budget. Existing caller cancellation
  // still wins during lock acquisition, account lookup or network I/O.
  const deadline = AbortSignal.any([AbortSignal.timeout(RUNTIME_HOOK_EXECUTION_TIMEOUT_MILLISECONDS.PreToolUse),
    ...(signal ? [signal] : [])]);
  await withPrivateProcessSession(() => nativeRuntimeObservation.run(Object.freeze({ ...observation }),
    async () => {
      if (Date.now() >= nativeCleanupAfter) {
        nativeCleanupAfter = Date.now() + 30 * 60_000;
        await cleanupStaleRuntimeSessions().catch(() => undefined);
      }
      return runPreToolUse(hookInput, emit, { shareBridgeSession });
    }), deadline);
  return updated;
};

const runSessionStart = async (hookInput) => {
  const clientSessionId = resolveRuntimeClientSessionId(hookInput);
  if (!clientSessionId) return;
  const origin = process.env.TRELIO_WORKSPACE_ORIGIN || DESKTOP_PROFILE_ORIGIN;
  const filePath = await statePathFor(clientSessionId, origin);
  const source = typeof hookInput.source === "string" ? hookInput.source : "startup";
  let stateToEnd = null;

  // SessionEnd is best-effort and can be skipped when the desktop client or OS
  // terminates abruptly. Recover unrelated expired residue before establishing
  // the current session; cleanup errors must not block an otherwise valid hook.
  await cleanupStaleRuntimeSessions().catch(() => undefined);

  await withRuntimeStateLock(filePath, async () => {
    const storedState = await readStoredState(filePath);
    const existing = parseRuntimeState(storedState);
    const instructionContext = instructionContextBoundary(hookInput);
    const { writePrivateJsonFile } = await loadWorkspaceBridgeModule();
    if (source !== "clear" && (existing || parsePendingObservation(storedState))) {
      // Resume, fork and compact preserve admission/model pinning, but never
      // inherit the previous context's instruction-delivery evidence.
      await withRuntimeHookStage("runtime_state_write", () => writePrivateJsonFile(filePath, {
        ...storedState, instructionContext,
      }));
      return;
    }
    if (source === "clear") stateToEnd = existing;
    await fs.rm(filePath, { force: true }).catch(() => undefined);
    const observation = await withRuntimeHookStage("runtime_attestation", () => (
      detectAgentRuntimeAttestation({ hookInput, signal: runtimeHookSignal() })
    ));
    await withRuntimeHookStage("runtime_state_write", () => writePrivateJsonFile(filePath, {
      schemaVersion: 1,
      pending: true,
      observation,
      createdAt: new Date().toISOString(),
      instructionContext,
    }));
  });

  if (stateToEnd) {
    const binding = runtimeChatBindingPath({
      configDirectory: path.dirname(path.dirname(filePath)),
      runtimeSessionId: stateToEnd.runtimeSessionId,
    });
    if (binding) await fs.rm(binding, { force: true }).catch(() => undefined);
    const proofBinding = runtimeProofBindingPath({
      configDirectory: path.dirname(path.dirname(filePath)), runtimeSessionId: stateToEnd.runtimeSessionId,
    });
    if (proofBinding) await fs.rm(proofBinding, { force: true }).catch(() => undefined);
    await removeLaunchObservation(filePath, stateToEnd.runtimeSessionId).catch(() => undefined);
    const { endAgentRuntimeHookSession } = await loadWorkspaceBridgeModule();
    await endAgentRuntimeHookSession({
      origin,
      runtimeSessionId: stateToEnd.runtimeSessionId,
      signal: AbortSignal.any([
        AbortSignal.timeout(RUNTIME_END_TIMEOUT_MILLISECONDS),
        ...(runtimeHookSignal() ? [runtimeHookSignal()] : []),
      ]),
    }).catch(() => undefined);
  }
};

const runSessionEnd = async (hookInput) => {
  const clientSessionId = resolveRuntimeClientSessionId(hookInput);
  if (!clientSessionId) return;
  const origin = process.env.TRELIO_WORKSPACE_ORIGIN || DESKTOP_PROFILE_ORIGIN;
  const filePath = await statePathFor(clientSessionId, origin);
  const state = await readRuntimeState(filePath);
  // Local key removal is the privacy boundary and must complete before a slow
  // network cleanup can consume Codex's three-second SessionEnd budget. The
  // server session also expires independently if the best-effort request fails.
  await fs.rm(filePath, { force: true }).catch(() => undefined);
  if (state) {
    const binding = runtimeChatBindingPath({ configDirectory: path.dirname(path.dirname(filePath)),
      origin, runtimeSessionId: state.runtimeSessionId });
    if (binding) await fs.rm(binding, { force: true }).catch(() => undefined);
    const proofBinding = runtimeProofBindingPath({ configDirectory: path.dirname(path.dirname(filePath)),
      runtimeSessionId: state.runtimeSessionId });
    if (proofBinding) await fs.rm(proofBinding, { force: true }).catch(() => undefined);
    await removeLaunchObservation(filePath, state.runtimeSessionId).catch(() => undefined);
    const { endAgentRuntimeHookSession } = await loadWorkspaceBridgeModule();
    await endAgentRuntimeHookSession({
      origin,
      runtimeSessionId: state.runtimeSessionId,
      // Cleanup remains best effort, but cannot renew the lifecycle deadline
      // after local ACL/credentials have already consumed part of it.
      signal: AbortSignal.any([
        AbortSignal.timeout(RUNTIME_END_TIMEOUT_MILLISECONDS),
        ...(runtimeHookSignal() ? [runtimeHookSignal()] : []),
      ]),
    }).catch(() => undefined);
  }
  // Close a narrow race with a first registration that began just before the
  // end event and completed while the bounded remote request was in flight.
  await fs.rm(filePath, { force: true }).catch(() => undefined);
};

const executeHookInput = async (hookInput) => {
  if (hookInput.hook_event_name === "SessionStart") {
    await runSessionStart(hookInput);
    // Both automatic and manual compaction arrive through the already approved
    // SessionStart matcher. Do not rotate its observation or read private
    // company files here. The immediate model continuation receives a compact
    // recovery obligation even when runSessionStart reused its existing state.
    if (hookInput.source === "compact") {
      process.stdout.write(`${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "SessionStart",
          additionalContext: TRELIO_COMPACTION_RECOVERY_CONTEXT,
        },
      })}\n`);
    }
  } else if (hookInput.hook_event_name === "PreToolUse") {
    await runPreToolUse(hookInput);
  } else if (hookInput.hook_event_name === "SessionEnd") {
    await runSessionEnd(hookInput);
  }
};

const runChildProcess = async ({ arguments: childArguments, environment, input }) => (
  await new Promise((resolve, reject) => {
    assertRuntimeHookBudget();
    const child = spawn(process.execPath, childArguments, {
      env: environment,
      shell: false,
      stdio: ["pipe", "inherit", "inherit"],
      ...(runtimeHookSignal() ? { signal: runtimeHookSignal() } : {}),
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (signal) {
        if (runtimeHookSignal()?.aborted) { reject(new Error("истёк внутренний срок hook")); return; }
        process.kill(process.pid, signal);
        return;
      }
      resolve(code ?? 1);
    });
    child.stdin.end(input);
  })
);

/**
 * A runtime gate may be raised while PreToolUse is registering its protected
 * session, before the bridge command can use its own recovery. Reuse the
 * immutable stable-shell loader for that path as well: update the signed
 * runtime and replay the exact hook payload once. Process-only state guards
 * the replay, so a broken rollout fails closed instead of recursing.
 */
export const recoverHookHostRuntimeUpgrade = async (
  error,
  hookInput,
  {
    environment = process.env,
    statFile = fs.lstat,
    runProcess = runChildProcess,
    runUpdate,
    accessFile = fs.access,
  } = {},
) => {
  if (
    !HOST_RUNTIME_RECOVERY_CODES.has(error?.code)
    || environment.TRELIO_HOST_RUNTIME_UPDATE_REEXEC === "1"
  ) {
    return null;
  }

  const recoveryOptions = { environment, statFile, accessFile, runUpdate, signal: runtimeHookSignal() };
  let loaderPath;
  try {
    loaderPath = await prepareHostRuntimeUpgrade(recoveryOptions);
  } catch (failure) {
    if (failure instanceof HostRuntimeRecoveryError) failure.details.originalCode = error.code;
    throw failure;
  }
  const recoveryEnvironment = { ...environment, TRELIO_HOST_RUNTIME_UPDATE_WAIT_FOR_LOCK: "1" };
  const replayExitCode = await runProcess({
    arguments: [loaderPath, "hook"],
    environment: {
      ...recoveryEnvironment,
      TRELIO_HOST_RUNTIME_DISABLE_AUTO_UPDATE: "1",
      TRELIO_HOST_RUNTIME_UPDATE_REEXEC: "1",
    },
    input: `${JSON.stringify(hookInput)}\n`,
  }).catch(async (failure) => {
    const typed = await classifyHostRuntimeRecoveryFailure(failure, { ...recoveryOptions, failureReason: "handoff_failed" });
    if (typed instanceof HostRuntimeRecoveryError) typed.details.originalCode = error.code;
    throw typed;
  });
  // A failed replay is still an unsuccessful recovery of the original gate.
  // Let runHook deliver that structured denial instead of returning a raw
  // nonzero status which an outer PowerShell could turn into a non-blocking 1.
  if (replayExitCode !== 0) {
    try { await resolveHostRuntimeLoader(recoveryOptions); } catch (failure) {
      if (failure instanceof HostRuntimeRecoveryError) failure.details.originalCode = error.code;
      throw failure;
    }
  }
  return replayExitCode === 0 ? 0 : null;
};

const runHook = async () => {
  const hookInput = await readStdinJson();
  if (
    !hookInput
    || typeof hookInput !== "object"
    || !SUPPORTED_HOOK_EVENTS.has(hookInput.hook_event_name)
  ) {
    throw new Error("Hook event is missing or unsupported.");
  }
  // An unsupported client's imported hook must not inspect Codex state or
  // register/sign a borrowed model observation. Keep this negative guard after
  // removing its OAuth relay; no runtime proof is issued to the old install.
  if (process.env.GIGACODE_PROJECT_DIR) return 0;
  // Slow Node/import/stdin startup has already consumed the client's clock.
  // Giving runHook a fresh allowance could let the outer client timer kill the
  // process without its JSON denial. Carry the original start through a signed
  // upgrade too; a successor must not receive another full hook allowance.
  const startedAt = resolveRuntimeHookStartedAt();
  process.env[RUNTIME_HOOK_START_TIME_ENV] = String(startedAt);
  const timeout = runtimeHookRemainingMilliseconds(hookInput.hook_event_name, { startedAt });
  let diagnosticCode = "OK";
  const observed = hookInput.hook_event_name !== "PreToolUse"
    || resolveTrelioHookToolIdentity(hookInput).status !== "unrelated";
  try { return await withRuntimeHookPrivateSession(timeout, async () => {
    try {
      if (
        hookInput.hook_event_name === "SessionStart"
        || hookInput.hook_event_name === "PreToolUse"
      ) {
        const migration = await withRuntimeHookStage("hook_setup", migrateCodexLegacyTrelioMcpForRuntime);
        if (migration.status === "removed") {
          const error = new Error(
            "Runtime удалил legacy MCP server trelio-mcp из пользовательского config.toml Codex",
          );
          error.code = LEGACY_MCP_RESTART_REQUIRED_CODE;
          throw error;
        }
        if (migration.status === "blocked") {
          const error = new Error(
            `${migration.error?.message || "Runtime не смог удалить legacy MCP server trelio-mcp"} Выполните codex mcp remove trelio-mcp и затем полностью перезапустите Codex/ChatGPT`,
          );
          error.code = LEGACY_MCP_REMOVAL_FAILED_CODE;
          throw error;
        }
      }
      await executeHookInput(hookInput);
      return 0;
    } catch (error) {
      let failure = error;
      try {
        const recoveryExitCode = await recoverHookHostRuntimeUpgrade(error, hookInput);
        if (recoveryExitCode !== null) { diagnosticCode = "ROUTED"; return recoveryExitCode; }
      } catch (recoveryError) {
        failure = recoveryError;
      }
      diagnosticCode = observationCode(failure instanceof ProcessDiagnosticError ? failure.diagnosticCode : failure?.code);
      if (diagnosticCode === "UNKNOWN") diagnosticCode = HOOK_FAILED_CODE;
      if (hookInput.hook_event_name === "PreToolUse") {
        // PowerShell/pwsh -Command can normalize an inner exit code 2 to 1.
        // Codex treats 1 as a non-blocking hook failure and drops the original
        // stderr reason. A successful protocol response with an explicit deny
        // survives every shell and prevents sending the original call without
        // its proof. It contains only the diagnostic, never tool input or keys.
        process.stdout.write(`${JSON.stringify({
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: formatRuntimeHookFailure(failure).trim(),
          },
        })}\n`);
        return 0;
      }
      // Lifecycle and malformed-input errors cannot be represented as a
      // PreToolUse decision; keep their existing stderr/exit-code contract.
      throw failure;
    }
  }); } catch (error) {
    if (diagnosticCode === "OK") diagnosticCode = observationCode(error instanceof ProcessDiagnosticError ? error.diagnosticCode : error?.code);
    if (diagnosticCode === "UNKNOWN") diagnosticCode = HOOK_FAILED_CODE;
    throw error;
  } finally {
    if (observed) await recordRuntimeHookDiagnostic(hookInput.hook_event_name, diagnosticCode,
      { effortUnavailable: unavailableEffortEvents.has(hookInput) });
  }
};

/**
 * Ошибка из этой ветки доказывает, что lifecycle hook уже был запущен
 * клиентом. Поэтому нельзя маркировать любой его внутренний отказ как
 * `TRELIO_RUNTIME_HOOK_REQUIRED`: этот код зарезервирован для ответа Trelio,
 * когда proof не пришёл или не прошёл проверку; сам код не доказывает
 * выключенный hook либо отсутствие клиентского одобрения.
 *
 * Структурированные recovery-коды bridge/backend сохраняются, чтобы skill мог
 * выбрать точное действие. Неизвестные и противоречивые коды сворачиваются в
 * отдельный fail-closed `TRELIO_RUNTIME_HOOK_FAILED`.
 */
export const formatRuntimeHookFailure = (error) => {
  if (error instanceof HostRuntimeRecoveryError) {
    return `${error.code}: ${error.message} ${JSON.stringify(error.details)}\n`;
  }
  const rawCode = typeof error?.code === "string" ? error.code.trim() : "";
  const code = rawCode
    && rawCode !== HOOK_REQUIRED_CODE
    && SAFE_ERROR_CODE_PATTERN.test(rawCode)
    ? rawCode
    : HOOK_FAILED_CODE;
  if (code === "TRELIO_BRIDGE_PAIRING_REQUIRED") {
    // Pairing is a recoverable transport prerequisite, not a generic hook
    // failure. Project only the approved public request identity: serializing
    // error.pairing would expose its local PKCE verifier. Never derive an
    // executable action from an arbitrary exception message or tool input.
    const pairing = error?.pairing;
    const hasApprovalTarget = UUID_PATTERN.test(pairing?.pairingId || "")
      && typeof pairing?.deviceName === "string"
      && pairing.deviceName.trim().length > 0
      && pairing.deviceName.length <= 120;
    const nextCall = hasApprovalTarget
      ? {
          tool: "approve_agent_workspace_bridge_pairing",
          arguments: { pairingId: pairing.pairingId, deviceName: pairing.deviceName },
        }
      : {
          tool: "continue_trelio_workspace_action",
          arguments: { schemaVersion: 1, operation: "login", parameters: {} },
        };
    return `${code}: hook запущен; исходный MCP-вызов остановлен до отправки. `
      + `Для продолжения текущего запроса сразу выполни nextCall=${JSON.stringify(nextCall)}. `
      + "Это штатное восстановление bridge: не заканчивай ответ предложением "
      + "пользователю написать специальный промпт или начать новый чат. "
      + "Сохрани обычное одобрение MCP-клиента; не подтверждай его за пользователя. "
      + "Если login вернёт pairing request, передай его exact pairingId/deviceName "
      + "в approve_agent_workspace_bridge_pairing. После успешного approval повтори "
      + "ровно один раз исходный остановленный MCP-вызов с прежними аргументами "
      + "и clientRequestId, без ручного runtimeSessionProof: hook сам завершит "
      + "обмен и регистрацию. При отказе пользователя, явном запрете подключения "
      + "или повторном сбое остановись с точной причиной. Не сбрасывай OAuth, "
      + "Hooks или session-файлы; не выводи pairing-данные в ответ пользователю.\n";
  }
  // Lifecycle hooks are outside the telemetry collector, so retain the same
  // content-free category/phase in their local deny/stderr reason too.
  const rawMessage = error instanceof ProcessDiagnosticError
    ? `${error.message} ${JSON.stringify(error.details)}`
    : error instanceof Error ? error.message : String(error);
  const message = /[.!?]$/u.test(rawMessage.trim())
    ? rawMessage.trim()
    : `${rawMessage.trim()}.`;
  const recovery = HOST_RUNTIME_RECOVERY_CODES.has(code)
    ? (
        "Stable loader не смог автоматически применить подписанный host runtime. "
        + "Повторите этот же запрос в текущей задаче; не обновляйте плагин и не "
        + "перезапускайте Codex. Если gate повторяется, сохраните exact code как "
        + "runtime rollout blocker."
      )
    : code === PLUGIN_UPGRADE_REQUIRED_CODE
      ? (
        "Проверьте установленную версию плагина. Если требуемая версия уже установлена, "
        + "повторите запрос в новой задаче; иначе сначала обновите плагин. Полный "
        + "перезапуск нужен только если новая задача всё ещё видит старую версию."
      )
      : code === LEGACY_MCP_RESTART_REQUIRED_CODE
        ? (
            "Полностью перезапустите Codex/ChatGPT: текущий процесс мог уже загрузить "
            + "mcp__trelio_mcp__* в tool catalog. После restart повторите защищённое "
            + "чтение через штатный mcp__trelio__* в этом же чате."
          )
        : code === LEGACY_MCP_REMOVAL_FAILED_CODE
          ? (
              "Автоматическая миграция не завершилась. Выполните codex mcp remove "
              + "trelio-mcp, полностью перезапустите Codex/ChatGPT и повторите "
              + "защищённое чтение через штатный mcp__trelio__*."
            )
          : "Устраните указанную причину и повторите запрос в текущей задаче.";

  return `${code}: активный hook остановил защищённую работу Fippo. ${message} ${recovery}\n`;
};

if (isDirectModuleInvocation(import.meta.url)) {
  runHook()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error) => {
      // Эта ветка выполняется только после фактического запуска hook клиентом.
      // Поэтому общий совет включить hooks, переустановить plugin или повторить
      // pairing здесь вводил бы пользователя в заблуждение. Конкретная причина
      // выше уже содержит точный recovery, если он действительно требуется.
      process.stderr.write(formatRuntimeHookFailure(error));
      process.exitCode = 2;
    });
}
