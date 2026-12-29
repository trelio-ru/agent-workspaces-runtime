import { fippoServiceOrigin } from "./trelio-public-service-diagnostic.mjs";
import { readUtf16TextChunk, sliceUtf16CodePoints } from "./trelio-context-search-matching.mjs";
import { TrelioLocalContextError } from "./trelio-local-context-error.mjs";
import { MCP_UNFILED_CONTEXT_RESPONSE_TOOLS } from "./trelio-unfiled-response-policy.mjs";
import { readUnfiledResponseContext } from "./trelio-unfiled-context.mjs";
import { createWorkspaceFinishOperations, createCompanySearchOperations, runWorkspaceFinishProcess } from "./trelio-workspace-finish-progress.mjs";
import { nativeCodexBridge, nativeCodexBridgeChildEnvironment, withNativeCodexBridgeChild, connectionResource } from "./trelio-runtime-chat-binding.mjs";
import { trelioCallSignal, parseTrelioCallTimeout, withPrivateProcessSession, withTrelioCallPhase } from "./trelio-hook-private-session.mjs";
import {
  MIRROR_SCHEMA_VERSION, pruneMirrorSchema, withCompanyMirrorRetentionLock as withMirrorRetentionLock,
  withMirrorRetentionLock as withLegacyMirrorRetentionLock, withCompanyMirrorWriterLock,
} from "./trelio-mirror-retention.mjs";
import { appendAutomaticWorkStartCards, assembleTaskReviewCompletion, TASK_REVIEW_COMPLETION_KINDS, TASK_REVIEW_COMPLETION_REF_PATTERN, TaskReviewCompletionError } from "./trelio-task-review-completion.mjs";
import { createWorkspaceTextChunkSearchPlan } from "./trelio-workspace-text-chunks.mjs";
import { buildLocalTaskReadToolResult, buildMcpTaskBatchContinuation, buildMcpWorkspaceFilePage,
  fitsMcpTaskReadResult, isMcpWorkspaceFilesPage, selectMcpTaskReadBatch } from "./trelio-task-read-budget.mjs";
import { parseHostRuntimeRecoveryError } from "./trelio-host-runtime-recovery.mjs";
import diagnosticContract from "./trelio-agent-diagnostics-contract.json" with { type: "json" };
import { rememberDiagnosticDetail, readDiagnosticDetail, diagnosticValueType, parseBrowserFailureEvidence, isCompleteSkillDiagnostic } from "./trelio-diagnostic-observation.mjs";
import { isSkillDiagnostic, SKILL_DIAGNOSTIC_CONTRACT } from "./trelio-agent-skill-budget.mjs";
import { failedSkillFrame, legacySkillFailureCode, SKILL_REFUSAL_MAX_BYTES, processDiagnosticEvidence, isTelegramExactRead, parseProcessDiagnostic, ProcessDiagnosticError, skillOutputFailureCode,
  telegramBootstrapReason, TELEGRAM_EXACT_READ_MESSAGE } from "./trelio-process-diagnostics.mjs";
import { parseBridgeHttpDiagnostic, runtimeAdmissionRecovery, bridgeHttpDiagnosticCode } from "./trelio-bridge-http-diagnostics.mjs";
import { secretBrowserPreflightTimeoutMessage } from "./trelio-secret-browser-native.mjs";
import { parseVisualSkillOutput, visualRefusalEvidence, VISUAL_RESULT_KIND } from "./trelio-visual-result.mjs";
import { BROWSER_PROFILE_LIMIT_ERROR, BROWSER_PROFILE_LIMIT_HELP, encodeSkillInput, isSkillBrowserText, isSkillBrowserTextCommand } from "./trelio-browser-session.mjs";
import { ACCOUNT_SELECTION_FAILURES, ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT, ACCOUNT_DIAGNOSTIC_BRIDGE_EXIT, bridgeAccountEvidence, splitAccountArguments } from "./trelio-skill-accounts.mjs";
import {
  compactCategorizedSearchGuidance, getCategorizedGuidanceLimit, guidanceSearchInput,
  MAX_NAMED_SKILL_QUERIES, rankAgentSkillSearchDocuments, rankCategorizedAgentGuidance, resolveNamedAgentSkills,
} from "./trelio-agent-guidance-search.mjs";
import { CommentAttachmentPolicyError, resolveCommentContextAttachmentPolicy } from "./trelio-comment-attachment-policy.mjs";
import { LOCAL_PROPOSAL_FILES, prepareLocalProposalFiles, bindLocalProposalFilePreviews } from "./trelio-proposal-local-files.mjs";
import { downloadAcceptedWorkspaceFile, validateWorkspaceFileLocator, workspaceFileLocatorFromResultId } from "./trelio-workspace-files.mjs";
import { validateNativeCheckpoint, parseNativeCheckpointError } from "./trelio-native-checkpoint.mjs";
import {
  WorkspaceActiveRunRequiredError,
  WorkspaceDirectoryRequiredError,
  parseWorkspaceActiveRunRequiredError,
  parseWorkspaceDraftRecoveryRequiredError,
  parseWorkspaceDirectoryRequiredError,
  parseWorkspaceLayoutMigrationBlockedError,
  parseWorkspaceLocalRecoveryRequiredError,
  parseWorkspaceRunReclaimRequiredError,
  parseWorkspaceMergeError,
  workspaceRecoveryDirectory,
} from "./trelio-workspace-directory.mjs";
import {
  buildContextSearchPreview,
  MAX_CONTEXT_SEARCH_FORMULATIONS,
  buildContextPageListPreview,
  matchesContextListDocument,
  buildContextTaskListSearchText,
  matchesContextTaskDueState,
  matchesContextRegistryRowQuery,
  compareContextRegistryRows,
  compileContextSearchQuery,
  normalizeContextSearchQueries,
  normalizeContextSearchReference,
} from "./trelio-context-search-matching.mjs";
/**
 * Encrypted-company context provider for the static local MCP facade.
 *
 * The remote Trelio server supplies only ACL-filtered structural projections,
 * E2EE markers and already encrypted Workspace bundles.  This module resolves
 * those bytes on the trusted device, publishes an atomically switched local
 * mirror encrypted with the company scope key, and executes lexical searches
 * without sending the query or snippets back to Trelio.
 */
import crypto from "node:crypto";
import { prepareRuntimeProofSubmission, submitPreparedRuntimeProof } from "./trelio-runtime-proof-preparation.mjs";
import { Buffer, isUtf8 } from "node:buffer";
import { execFile, fork } from "node:child_process";
import { constants as fsConstants, createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, promisify } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { isLocalPathInside, sameLocalPath, isDirectModuleInvocation, nodeChildEnvironment } from "./trelio-local-path.mjs";

import {
  LEGACY_WORKSPACE_CONTEXT_FILE_NAME,
  TrelioApiError,
  WORKSPACE_CONTEXT_FILE_NAME,
  WORKSPACE_AUTHORITY_FILE_LIMITS,
  BridgeTransportError,
  buildBridgeTransportDiagnosticDetails,
  ensureBridgeCompatibility,
  ensureCompanyEncryptionContext,
  ensurePrivateDirectory,
  currentWorkspaceExecutionProfile,
  hydrateAgentCompanyEncryptedJson,
  inheritAgentCompanyEncryptedSnapshot,
  materializeRuntimeControlFiles,
  normalizeOrigin,
  parseWorkspaceObjectPointer,
  readEncryptedWorkspaceSearchDocuments,
  readBridgeResponseBody,
  readBoundedResponseBuffer,
  fetchBridgeBinaryUrl,
  reportBridgeTransferFiles,
  withSafeBridgeTransport,
  readPrivateJsonFile,
  readJsonResponse as readJson,
  readExistingBridgeSessionToken,
  request,
  requestExactBridgeJson,
  requireToken,
  resolveBridgeDataPlaneRouting,
  resolveWorkspaceBridgeConfigDirectory,
  resolveCompanyEncryptionRequestOrigin,
  resolveCompanyContextMirrorDirectory,
  resolveRegisteredWorkspaceRootDirectory,
  sanitizeAgentSkillInheritedEnvironment,
  scheduleAutomaticLocalCleanup,
  runGit,
  writeAndDecryptCompanyWorkspaceBundle,
  writePrivateJsonFile,
} from "./trelio-workspace.mjs";
import {
  COMPANY_ENCRYPTION_SUITE,
  buildCompanyEncryptedJsonMarker,
  buildCompanyEncryptedTextMarker,
  decryptCompanyPayload,
  decryptFileFromCompanyContainerBytes,
  encryptCompanyPayload,
  encryptFileToCompanyContainer,
  signCompanyEncryptionRecord,
} from "./trelio-company-encryption.mjs";
import {
  CONTEXT_SEARCH_RANKING_POLICY_VERSION,
  calculateLexicalQuality,
  createContextSearchRanker,
  getCategorizedContextSearchLimit,
  rankContextSearchCandidates,
  normalizeContextSearchText,
  searchAgentRuleDocuments,
  selectCategorizedContextSearchResults,
} from "./trelio-context-search-ranking.mjs";
import {
  buildLocalAttachmentFileResult,
  materializeLocalAttachment,
} from "./trelio-local-attachments.mjs";
import {
  FOLDER_INSTRUCTION_CLEANUP,
  applyInstructionCleanup,
  TRELIO_FOLDER_ONBOARDING_OPERATION,
  applyTrelioFolderOnboarding,
  isMultiToolBoundSkillAction,
  isTrelioFolderOnboardingClient,
} from "./trelio-folder-onboarding.mjs";

const IS_READER = isDirectModuleInvocation(import.meta.url) && typeof process.send === "function";
const IS_HUMAN_SEARCH_READER = IS_READER && process.argv[2] === "--company-search-reader";
const IS_PROJECTION_READER = IS_READER && process.argv[2] === "--company-projection-reader";
// A genuinely cold reader may join another process assembling the same corpus.
// The caller's original signal can end its wait earlier.
const MIRROR_FIRST_SYNC_WAIT_MS = 10 * 60 * 1000 + 30 * 1000;
// A supplemental task-section read has already proved that its in-memory
// revision fence is stale. In that narrow recovery path it is safer to wait
// briefly for the current mirror writer than to reuse the known-stale readable
// generation. Keep the wait bounded well below an ordinary tool timeout; a
// genuinely long or wedged writer still fails closed with LOCAL_CONTEXT_SYNC_BUSY.
const MIRROR_STALE_READ_REFRESH_WAIT_MS = 30 * 1000;
const MIRROR_GENERATION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const TRELIO_LOCAL_MIRROR_MEMORY_TTL_SECONDS = 600;
export const TRELIO_LOCAL_PROPOSAL_RESOURCE_URI = "ui://trelio/task-proposals/v16.html";
export const TRELIO_LOCAL_PROPOSAL_LEGACY_RESOURCE_URIS = [
  "ui://trelio/task-proposals/v13.html",
  "ui://trelio/task-proposals/v9.html",
  "ui://trelio/task-proposals/v8.html",
  "ui://trelio/task-proposals/v5.html",
  "ui://trelio/task-proposals/v4.html",
  "ui://trelio/task-proposals/v3.html",
];
export const TRELIO_LOCAL_PROPOSAL_RESOURCE_MIME_TYPE = "text/html;profile=mcp-app";
const LOCAL_MIRROR_MEMORY_TTL_MS = TRELIO_LOCAL_MIRROR_MEMORY_TTL_SECONDS * 1000;
// The production company "Вкус" already has more than 5,000 readable active-
// project tasks.  Ten thousand keeps that real scale inside the supported
// envelope while retaining an explicit fail-closed memory/sync bound.
const MAX_CONTEXT_TASKS = 10_000;
const MAX_CONTEXT_WORKSPACES = 2_000;
const MAX_CONTEXT_DOCUMENTS = 20_000;
const MIRROR_HYDRATION_RECORD_BATCH_SIZE = 250;
const MAX_SECRET_SEARCH_QUERIES = 5;
const MAX_SEARCH_RESULTS = 50;
const DEFAULT_CONTEXT_SEARCH_RESULTS = 5;
const MAX_PROPOSAL_BROWSER_MANIFEST_BYTES = 32 * 1024 * 1024;
const MIRROR_GENERATION_PATTERN = /^[0-9a-f]{64}$/u;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CANONICAL_LOCAL_ROUTE_PATTERN = /^e-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const GIT_OBJECT_PATTERN = /^[0-9a-f]{40,64}$/u;
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;
const AGENT_TASK_PROPOSAL_ENCRYPTED_ENTITY_TYPE = "agent_task.proposal";
const PROPOSAL_KINDS = new Set(["comment", "status", "control_clear", "checklist"]);
const PROPOSAL_BUNDLE_KIND_BY_BLOCK_TYPE = new Map([
  ["commentProposal", "comment"],
  ["statusProposal", "status"],
  ["controlClearProposal", "control_clear"],
  ["checklistProposal", "checklist"],
]);
const MAX_PROPOSAL_BUNDLE_BLOCKS = 64;
const MAX_PROPOSAL_BUNDLE_CARDS = 20;
const LOCAL_ACTION_ENTITY_TYPE = "api.browser_mutation";
const LOCAL_ACTION_TOOL_NAME_PATTERN = /^[a-z][a-z0-9_]{0,127}$/u;
const LOCAL_ACTION_MAX_RESPONSE_BYTES = 24 * 1024 * 1024;
const LOCAL_ACTION_MAX_STREAM_UPLOAD_BYTES = 64 * 1024 * 1024;
const LOCAL_ACTION_STREAM_UPLOAD_RETRY_DELAYS_MS = [250, 750, 1_500];
const LOCAL_ACTION_STREAM_UPLOAD_RECOVERY_DELAYS_MS = [1_000, 3_000, 8_000];
const TRELIO_WORKSPACE_ACTION_SCHEMA_VERSION = 1;
export const WORKSPACE_RUN_AUTO_HEARTBEAT_INTERVAL_MS = 20 * 60 * 1000;
const WORKSPACE_RUN_AUTO_HEARTBEAT_BUSY_RETRY_MS = 30 * 1000;
const WORKSPACE_RUN_AUTO_HEARTBEAT_RETRY_DELAYS_MS = [
  60 * 1000,
  2 * 60 * 1000,
  5 * 60 * 1000,
  10 * 60 * 1000,
];
const WORKSPACE_RUN_LEASE_FAILURE_CODES = [
  "LEASE_EXPIRED",
  "RUN_NOT_ACTIVE",
  "RUN_NOT_CLAIMABLE",
  "STALE_FENCING_TOKEN",
];
const TRELIO_WORKSPACE_ACTION_OPERATIONS = new Set([
  "merge",
  FOLDER_INSTRUCTION_CLEANUP,
  TRELIO_FOLDER_ONBOARDING_OPERATION,
  "doctor",
  "login",
  "encryption_setup",
  "inspect",
  "download_file",
  "open",
  "status",
  "heartbeat",
  "context_sync",
  "context_attach",
  "context_fetch",
  "workspace_fetch",
  "workspace_fetch_all",
  "clean",
  "checkpoint",
  "pause",
  "finish",
  "submit",
  "skill_pack",
  "skill_run",
  "secret_exec",
  "secret_skill_run",
  "secret_browser_fill",
  "secret_set_file",
]);
// These are recovery hints, never executable aliases. A model can confuse a
// descriptor label/native preparation tool with its operation, but silently
// translating that input could run a mutation it has not actually specified.
// Keep the dispatcher closed and point back to the trusted returned envelope.
// Only fixed public names are included; arbitrary input may contain private
// content and must not be echoed in either the error message or its details.
const TRELIO_WORKSPACE_ACTION_OPERATION_HINTS = new Map([
  ["turnCheck", ["status", "bridge.actions.turnCheck.arguments"]],
  ["turn_check", ["status", "bridge.actions.turnCheck.arguments"]],
  ["prepare_agent_workspace_read", ["inspect", "bridge.action.arguments"]],
  ["get_agent_workspace_file", ["download_file", "bridge.action.arguments"]],
  ["prepare_agent_secret_checkout", ["secret_exec", "bridge.action.arguments"]],
  ["prepare_agent_secret_browser_fill", ["secret_browser_fill", "bridge.action.arguments"]],
]);
const TRELIO_WORKSPACE_ACTION_CWD_OPERATIONS = new Set([
  "merge",
  "status",
  "heartbeat",
  "context_sync",
  "context_attach",
  "context_fetch",
  "workspace_fetch",
  "workspace_fetch_all",
  "checkpoint",
  "pause",
  "finish",
  "submit",
  "secret_exec",
  "secret_skill_run",
  "secret_browser_fill",
  "secret_set_file",
]);
const TRELIO_WORKSPACE_ACTION_CHECKPOINT_TYPES = new Set([
  "research",
  "analysis",
  "draft",
  "decision",
  "artifact",
  "blocker",
  "handoff",
]);
const TRELIO_WORKSPACE_ACTION_TASK_OUTCOMES = new Set([
  "work_completed",
  "review_passed",
  "direct_completion",
  "no_status_change",
]);
const TRELIO_WORKSPACE_ACTION_INTERPRETERS = new Set([
  "node",
  "python",
  "executable",
]);
const TRELIO_WORKSPACE_ACTION_SECRET_FORMATS = new Set(["fields-json"]);
const TRELIO_WORKSPACE_ACTION_MAX_ARGUMENTS = 256;
const TRELIO_WORKSPACE_ACTION_MAX_ARGUMENT_LENGTH = 16 * 1024;
const TRELIO_WORKSPACE_ACTION_MAX_ARGV_BYTES = 256 * 1024;
const MAX_LOCAL_WORKSPACE_INLINE_TEXT_BYTES = 4 * 1024 * 1024;
const MAX_LOCAL_WORKSPACE_HISTORY_PATCH_CHARS = 100_000;

// The local action route intentionally accepts the ordinary native tool name,
// so future backend methods do not require another crypto-aware schema.  Treat
// an unknown verb as mutating: an unnecessary refresh is cheaper and safer
// than serving a stale encrypted projection after a newly introduced write.
// Trelio's read-only naming contract keeps the allowlist narrow and auditable.
const LOCAL_ACTION_READ_ONLY_TOOL_PREFIXES = [
  "read_",
  "get_",
  "list_",
  "search_",
  "resolve_",
  "plan_",
  "download_",
  "render_",
];
const LOCAL_ACTION_READ_ONLY_TOOL_NAMES = new Set(["fetch"]);
const localCompanyProviderCache = connectionResource(() => new Map());
// Decrypted company content must never become a persistent cache.  Keeping one
// immutable generation in the MCP process avoids decrypting and parsing the
// complete snapshot for every tool call while preserving encrypted-at-rest
// storage.  A new MCP process has an empty map and performs its own bounded
// refresh/decrypt cycle.
export const createDecryptedMirrorCache = ({ schedule = setTimeout, cancel = clearTimeout } = {}) => {
  const entries = new Map();
  const remove = key => {
    const entry = entries.get(key);
    if (!entry) return;
    // unref() only lets Node exit. A live stdio host would otherwise keep
    // every invalidated generation and its weakly keyed indexes for ten minutes.
    cancel(entry.timer);
    entries.delete(key);
  };
  const remember = (key, mirror) => {
    remove(key);
    // Match the timer itself so a late callback cannot evict a replacement.
    // The callback needs only the key and handle, never the decrypted object.
    const timer = schedule(() => {
      if (entries.get(key)?.timer === timer) entries.delete(key);
    }, LOCAL_MIRROR_MEMORY_TTL_MS);
    timer.unref?.();
    entries.set(key, { mirror, timer, expiresAt: Date.now() + LOCAL_MIRROR_MEMORY_TTL_MS });
    return mirror;
  };
  return { get: key => entries.get(key), delete: remove, remember, close: () => { for (const key of entries.keys()) remove(key); } };
};
const localCompanyMirrorSessionCache = connectionResource(createDecryptedMirrorCache, cache => cache.close());
const cacheDecryptedMirror = (...args) => localCompanyMirrorSessionCache().remember(...args);
const companyContextSessionKey = (origin, companySlug) => `${resolveCompanyContextMirrorDirectory()}\n${origin}\n${companySlug}`;
// Startup freshness and plaintext residency are deliberately separate.  A
// mirror that ages out of RAM can be decrypted again from the already fresh
// encrypted generation without another network sync in the same MCP process.
const localCompanyMirrorStartupSynced = connectionResource(() => new Set());
// Every local mutation publishes a content-free random token beside the
// encrypted mirror.  MCP hosts compare it before using their RAM generation,
// which gives parallel chats read-after-write coherence without polling Trelio
// or placing task content, queries or keys in a cross-process channel.
const localCompanyMirrorObservedMutation = connectionResource(() => new Map());
// Normalizing every document body is materially more expensive than AES-GCM
// decryption for repeated searches.  The weak cache is tied to the immutable
// in-memory mirror, cannot outlive it, and is never serialized to disk.
const mirrorSearchIndexCache = new WeakMap();
// Full task/domain payloads are an on-demand read cache, never part of the
// encrypted generation. This keeps ordinary search synchronization compact
// while avoiding a second exact download when the same object is opened again
// during the mirror's ten-minute plaintext lifetime.
const mirrorDetailCache = new WeakMap();
const execFileAsync = promisify(execFile);
const WORKSPACE_BRIDGE_ENTRYPOINT = fileURLToPath(new URL("./trelio-workspace.mjs", import.meta.url));
const WORKSPACE_BRIDGE_RUNTIME_DIRECTORY = path.dirname(path.dirname(WORKSPACE_BRIDGE_ENTRYPOINT));

// Preserve the public import used by the dispatcher and the local workers.
export { TrelioLocalContextError };

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const normalizeCompanySlug = (value) => {
  const companySlug = String(value || "").trim();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/u.test(companySlug)) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "companySlug must contain one exact Fippo company slug.",
    );
  }
  return companySlug;
};

const normalizeBoundedString = (value, fieldName, maximumLength) => {
  const normalized = String(value ?? "").trim();
  if (!normalized || normalized.length > maximumLength) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      `${fieldName} is required and must not exceed ${maximumLength} characters.`,
    );
  }
  return normalized;
};

const normalizeUuid = (value, fieldName) => {
  const normalized = normalizeBoundedString(value, fieldName, 36).toLowerCase();
  if (!UUID_PATTERN.test(normalized)) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      `${fieldName} must contain one canonical UUID.`,
    );
  }
  return normalized;
};

const normalizeInteger = (value, fieldName, minimum = 0) => {
  const normalized = Number(value);
  if (!Number.isSafeInteger(normalized) || normalized < minimum) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      `${fieldName} must be an integer greater than or equal to ${minimum}.`,
    );
  }
  return normalized;
};

export const resolveMirrorPaths = ({ origin, companyId }) => {
  const originHash = sha256(origin).slice(0, 32);
  const companyRoot = path.join(
    resolveCompanyContextMirrorDirectory(),
    originHash,
    companyId,
  );
  // Schema-specific roots make rolling plugin upgrades safe. A still-running
  // old MCP host can update only its own pointer/lock and therefore cannot make
  // a newer reader reject or overwrite a generation with another schema.
  const root = path.join(companyRoot, `schema-${MIRROR_SCHEMA_VERSION}`);
  return {
    root,
    generations: path.join(root, "generations"),
    pointer: path.join(root, "current.json"),
    lock: path.join(root, "sync.lock"),
    // Coherence spans plugin schema directories: a newly installed host and
    // a still-running previous host must observe the same mutation boundary.
    mutation: path.join(companyRoot, "mutation.json"),
  };
};

export const localActionMayMutateCompanyContext = (nativeTool) => {
  const normalized = String(nativeTool || "").trim();
  return !LOCAL_ACTION_READ_ONLY_TOOL_NAMES.has(normalized)
    && !LOCAL_ACTION_READ_ONLY_TOOL_PREFIXES.some((prefix) => normalized.startsWith(prefix));
};

export const readLocalCompanyMirrorMutationToken = async (paths) => {
  const record = await readPrivateJsonFile(paths.mutation);
  if (Object.keys(record).length === 0) return null;
  if (
    record.schemaVersion !== 1
    || !UUID_PATTERN.test(String(record.token || ""))
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_MIRROR_INVALID",
      "The local company context mutation marker is invalid.",
    );
  }
  return record.token;
};

export const signalLocalCompanyMirrorMutation = async (paths) => {
  await ensurePrivateDirectory(paths.root);
  const token = crypto.randomUUID();
  await writePrivateJsonFile(paths.mutation, {
    schemaVersion: 1,
    token,
    createdAt: new Date().toISOString(),
  });
  return token;
};

const invalidateLocalCompanyMirrorSession = async ({
  origin,
  companySlug,
  companyEncryption,
}) => {
  const sessionKey = companyContextSessionKey(origin, companySlug);
  const paths = resolveMirrorPaths({
    origin,
    companyId: companyEncryption.runtime.company.id,
  });
  try {
    // Publish first so already-running sibling MCP hosts can observe the write.
    // The current host deliberately keeps its old observed token: its next
    // read must also perform the same bounded sync instead of trusting RAM.
    await signalLocalCompanyMirrorMutation(paths);
  } finally {
    localCompanyMirrorSessionCache().delete(sessionKey);
    localCompanyMirrorStartupSynced().delete(sessionKey);
  }
};

const readMirrorGenerationUnlocked = async ({
  paths, companyEncryption, previous, schemaVersion = MIRROR_SCHEMA_VERSION,
}) => {
  const pointer = await readPrivateJsonFile(paths.pointer);
  if (Object.keys(pointer).length === 0) return null;
  if (pointer.schemaVersion === 1) {
    // Version 1 remains encrypted and harmless on disk, but it lacks the
    // process-only routing aliases introduced in version 2. Ignore it as a
    // stale cache and let the normal writer publish a complete replacement.
    return null;
  }
  if (
    pointer.schemaVersion !== schemaVersion
    || pointer.companyId !== companyEncryption.runtime.company.id
    || !MIRROR_GENERATION_PATTERN.test(String(pointer.generation || ""))
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_MIRROR_INVALID",
      "The local company context pointer is invalid.",
    );
  }
  // Only the caller's ALREADY authenticated/decrypted immutable object from
  // this SAME sync invocation may survive the writer-lock acquisition. Reread
  // and validate the protected pointer under retention.lock; if another writer
  // published meanwhile, read/decrypt its different generation normally. This
  // is not a cross-call permission/key/snapshot cache. A large warm mirror must
  // not be read/decrypted twice under one ordinary 45-second request budget.
  if (previous?.schemaVersion === schemaVersion
    && previous.company?.id === pointer.companyId
    && previous.generation === pointer.generation
    && previous.serverGeneration === pointer.serverGeneration) return previous;
  const record = await readPrivateJsonFile(
    path.join(paths.generations, `${pointer.generation}.json`),
  );
  if (
    record.schemaVersion !== schemaVersion
    || record.companyId !== pointer.companyId
    || record.generation !== pointer.generation
    || record.encryptedPayload?.aad?.entityType !== "agent_context.mirror"
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_MIRROR_INVALID",
      "The local company context generation is invalid.",
    );
  }
  if (schemaVersion !== MIRROR_SCHEMA_VERSION) {
    const aad = record.encryptedPayload.aad;
    const { company, scope } = companyEncryption.runtime;
    // A schema upgrade can coincide with a key rotation. Old ciphertext is
    // eligible only under the current authenticated company scope and epoch.
    if (aad.companyId !== company.id || aad.scopeId !== scope.id || aad.scopeEpoch !== scope.epoch
      || aad.entityRevision !== 1 || aad.purpose !== "content"
      || record.serverGeneration !== pointer.serverGeneration) return null;
  }
  const payload = await decryptCompanyPayload({
    encryptedPayload: record.encryptedPayload,
    scopePrivateKey: companyEncryption.scopePrivateEncryptionKey.privateKey,
    scopePrivateJwk: companyEncryption.scopePrivateEncryptionKey.privateJwk,
  });
  if (
    payload?.schemaVersion !== schemaVersion
    || payload.company?.id !== pointer.companyId
    || payload.generation !== pointer.generation
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_MIRROR_INVALID",
      "The decrypted company context generation does not match its pointer.",
    );
  }
  return payload;
};

// Reading the pointer and its immutable bytes is one local critical section.
// Cleanup never removes a generation while a new-runtime reader is opening it;
// network synchronization remains outside this lock, so readers still use the
// previous complete generation while another process downloads changes.
const readMirrorGeneration = async (input, signal) => {
  signal?.throwIfAborted();
  const root = await fs.lstat(input.paths.root).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  signal?.throwIfAborted();
  if (!root) return null;
  // The metadata mutex has its own wait bound. A caller with an earlier
  // deadline must leave that queue without waiting for the current owner or
  // handing a late decrypted generation back to an already-cancelled read.
  const result = await withMirrorRetentionLock(
    input.paths.root, () => readMirrorGenerationUnlocked(input), { signal },
  );
  signal?.throwIfAborted();
  if (result?.skipped === "busy") {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_SYNC_BUSY", "Local mirror maintenance is still running.");
  }
  return result;
};

// Schemas 8–10 share the accepted-file record format. Only exact completed
// file records may cross a layout boundary. Old locks and pointers remain
// independent, and never establish freshness in the current layout.
const readLegacyWorkspaceSeed = async (paths, companyEncryption, signal) => {
  for (const schemaVersion of [9, 8]) {
    const root = path.join(path.dirname(paths.root), `schema-${schemaVersion}`);
    const legacyPaths = {
      root, pointer: path.join(root, "current.json"), generations: path.join(root, "generations"),
    };
    try {
      const lock = schemaVersion === 9 ? withMirrorRetentionLock : withLegacyMirrorRetentionLock;
      const legacy = await lock(root, () => readMirrorGenerationUnlocked({
        paths: legacyPaths, companyEncryption, schemaVersion,
      }), { waitMs: 0, signal });
      signal?.throwIfAborted();
      const workspaces = Array.isArray(legacy?.workspaces)
        ? legacy.workspaces.filter(workspace => Array.isArray(workspace?.documents))
        : [];
      if (workspaces.length) return { workspaces };
    } catch {
      // A busy, inaccessible or damaged predecessor is an optional miss.
      // It must neither delay nor grant access to a fresh current build.
      signal?.throwIfAborted();
    }
  }
  return null;
};

// Both durable publication and an isolated read use the SAME local snapshot
// identity. The latter never publishes a pointer or writes the shared cache.
const withMirrorGeneration = mirror => ({
  ...mirror,
  schemaVersion: MIRROR_SCHEMA_VERSION,
  generation: sha256(JSON.stringify({
    serverGeneration: mirror.serverGeneration,
    taskRevisions: mirror.tasks.map((task) => [task.id, task.revisionToken]),
    workspaceHeads: mirror.workspaces.map((workspace) => [workspace.id, workspace.acceptedHead]),
    createdAt: mirror.createdAt,
  })),
});

const publishMirrorGeneration = async ({
  paths,
  companyEncryption,
  mirror,
}) => {
  const payload = withMirrorGeneration(mirror);
  const { generation } = payload;
  const entityId = crypto.randomUUID();
  const encryptedPayload = await encryptCompanyPayload({
    payload,
    scopePublicEncryptionJwk: companyEncryption.runtime.scope.publicEncryptionJwk,
    aad: {
      suite: companyEncryption.runtime.suite ?? COMPANY_ENCRYPTION_SUITE,
      companyId: companyEncryption.runtime.company.id,
      scopeId: companyEncryption.runtime.scope.id,
      scopeEpoch: companyEncryption.runtime.scope.epoch,
      entityType: "agent_context.mirror",
      entityId,
      entityRevision: 1,
      purpose: "content",
    },
  });

  await ensurePrivateDirectory(paths.generations);
  await writePrivateJsonFile(path.join(paths.generations, `${generation}.json`), {
    schemaVersion: MIRROR_SCHEMA_VERSION,
    companyId: companyEncryption.runtime.company.id,
    generation,
    serverGeneration: mirror.serverGeneration,
    createdAt: mirror.createdAt,
    encryptedPayload,
  });
  // Pointer publication is the only visibility switch. Readers that started
  // before this rename keep their immutable old generation while new readers
  // get the complete new one; no search can observe a half-synced mirror.
  await writePrivateJsonFile(paths.pointer, {
    schemaVersion: MIRROR_SCHEMA_VERSION,
    companyId: companyEncryption.runtime.company.id,
    companySlug: companyEncryption.runtime.company.slug,
    generation,
    serverGeneration: mirror.serverGeneration,
    createdAt: mirror.createdAt,
  });
  // Cleanup failure cannot turn a committed pointer publication into a failed
  // mutation. Startup maintenance retries it independently.
  await pruneMirrorSchema(paths.root).catch(() => undefined);
  return payload;
};

// This cache is a resumable download scratchpad, never a readable mirror.
// Each file is independently encrypted so an aborted first sync can retain the
// expensive work without publishing an incomplete or stale company snapshot.
export const createEncryptedSearchFileCache = async ({
  paths, origin, companyEncryption, maximumBytes = 512 * 1024 * 1024,
}) => {
  const { company, scope, device } = companyEncryption.runtime;
  const root = path.join(paths.root, "search-files-v1");
  await ensurePrivateDirectory(root);
  const entries = new Map();
  let totalBytes = 0;
  const cutoff = Date.now() - MIRROR_GENERATION_RETENTION_MS;
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (!entry.isFile() || !/^[a-f0-9]{64}\.json$/u.test(entry.name)) continue;
    const filePath = path.join(root, entry.name);
    const metadata = await fs.lstat(filePath);
    if (metadata.mtimeMs < cutoff) {
      await fs.rm(filePath);
      continue;
    }
    entries.set(entry.name, { size: metadata.size, time: metadata.mtimeMs });
    totalBytes += metadata.size;
  }
  const trim = async (reserve = 0) => {
    if (totalBytes + reserve <= maximumBytes && entries.size < 20_000) return;
    for (const [name, metadata] of [...entries].sort((a, b) => a[1].time - b[1].time)) {
      if (totalBytes + reserve <= maximumBytes && entries.size < 20_000) break;
      await fs.rm(path.join(root, name), { force: true });
      totalBytes -= metadata.size;
      entries.delete(name);
    }
  };
  await trim();
  // The company mirror writer owns this directory. Serializing the four file
  // workers also makes quota eviction and atomic replacement deterministic.
  let tail = Promise.resolve();
  const serialized = (operation) => {
    const result = tail.then(operation);
    tail = result.catch(() => undefined);
    return result;
  };
  const identity = ({ workspaceId, acceptedHead }, file) => {
    const key = sha256(JSON.stringify([
      1, origin, company.id, scope.id, scope.epoch, device?.id ?? null,
      workspaceId, acceptedHead, file.id, file.path, file.sizeBytes, file.contentType,
    ]));
    return { key, name: `${key}.json`, aad: {
      companyId: company.id, scopeId: scope.id, scopeEpoch: scope.epoch,
      entityType: "agent_context.search_file", entityId: file.id,
      entityRevision: 1, purpose: "content",
    } };
  };
  // A completed Workspace is an independently resumable *candidate*, not a
  // readable generation. Separate domain/AAD prevents a file entry from ever
  // being mistaken for this checkpoint. Keep both in the SAME quota, writer
  // lock and encrypted store; no second cache/credential/profile is created.
  const workspaceIdentity = ({ workspaceId, acceptedHead }) => {
    const key = sha256(JSON.stringify([
      "completed-workspace-v1", origin, company.id, scope.id, scope.epoch,
      device?.id ?? null, workspaceId, acceptedHead,
    ]));
    return { key, name: `${key}.json`, aad: {
      companyId: company.id, scopeId: scope.id, scopeEpoch: scope.epoch,
      entityType: "agent_context.search_workspace", entityId: workspaceId,
      entityRevision: 1, purpose: "content",
    } };
  };
  const readEntry = async ({ key, name, aad }) => {
    if (!entries.has(name)) return null;
    const record = await readPrivateJsonFile(path.join(root, name), { maximumBytes: 8 * 1024 * 1024 });
    if (Object.keys(record).length === 0) return null;
    // Encryption authenticates both the exact revision binding and text.
    // A hit never supplies ACL authority. File reuse follows a fresh exact
    // Workspace manifest; whole-Workspace reuse follows the fresh company's
    // ACL-filtered accepted-head manifest and its final generation fence.
    const actualAad = record.encryptedPayload?.aad;
    if (record.schemaVersion !== 1 || Object.entries(aad).some(([k, v]) => actualAad?.[k] !== v)) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_CACHE_INVALID", "Encrypted search cache binding is invalid.");
    }
    const payload = await decryptCompanyPayload({
      encryptedPayload: record.encryptedPayload,
      scopePrivateKey: companyEncryption.scopePrivateEncryptionKey.privateKey,
      scopePrivateJwk: companyEncryption.scopePrivateEncryptionKey.privateJwk,
    });
    if (payload?.key !== key || typeof payload.text !== "string"
      || Buffer.byteLength(payload.text, "utf8") > 3 * 1024 * 1024) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_CACHE_INVALID", "Encrypted search cache content is invalid.");
    }
    entries.get(name).time = Date.now();
    return payload.text;
  };
  const writeEntry = async ({ key, name, aad }, text) => {
    if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > 3 * 1024 * 1024) return;
    const record = { schemaVersion: 1, encryptedPayload: await encryptCompanyPayload({
      payload: { key, text }, scopePublicEncryptionJwk: scope.publicEncryptionJwk, aad,
    }) };
    const size = Buffer.byteLength(`${JSON.stringify(record, null, 2)}\n`, "utf8");
    if (size > maximumBytes || size > 8 * 1024 * 1024) return;
    await trim(size);
    await writePrivateJsonFile(path.join(root, name), record);
    totalBytes += size - (entries.get(name)?.size ?? 0);
    entries.set(name, { size, time: Date.now() });
  };
  const parseWorkspace = (workspace, text) => {
    let documents;
    try { documents = JSON.parse(text); } catch { /* Fixed closed error below. */ }
    if (!Array.isArray(documents) || documents.some(document => (
      document?.kind !== "workspace_file" || document.workspaceId !== workspace.workspaceId
      || document.workspaceHead !== workspace.acceptedHead || typeof document.path !== "string"
      || !Number.isSafeInteger(document.sizeBytes) || document.sizeBytes < 0
      || !Array.isArray(document.chunks)
      || !["complete", "unsupported"].includes(document.searchCoverage?.status)
      || document.searchCoverage.totalBytes !== document.sizeBytes
      || document.searchCoverage.indexedBytes !== (document.searchCoverage.status === "complete" ? document.sizeBytes : 0)
      || document.chunks.some((chunk, index) => chunk?.index !== index
        || typeof chunk.text !== "string" || chunk.isLast !== (index === document.chunks.length - 1))
      || (document.searchCoverage.status === "complete" ? document.chunks.length === 0 : document.chunks.length !== 0)
    ))) throw new TrelioLocalContextError("LOCAL_CONTEXT_CACHE_INVALID", "Encrypted Workspace checkpoint is invalid.");
    const paths = new Set();
    for (const document of documents) {
      validateWorkspaceFileLocator({ ...workspace, workspaceHead: workspace.acceptedHead, filePath: document.path });
      if (paths.has(document.path)) throw new TrelioLocalContextError("LOCAL_CONTEXT_CACHE_INVALID", "Encrypted Workspace checkpoint is invalid.");
      paths.add(document.path);
    }
    return documents;
  };
  return {
    read: (workspace, file) => serialized(() => readEntry(identity(workspace, file))),
    write: (workspace, file, text) => serialized(() => writeEntry(identity(workspace, file), text)),
    readWorkspace: workspace => serialized(async () => {
      const text = await readEntry(workspaceIdentity(workspace));
      return text === null ? null : parseWorkspace(workspace, text);
    }),
    writeWorkspace: (workspace, documents) => serialized(async () => {
      // Do not serialize a whole 150-MiB Workspace just to learn it exceeds
      // the optional 3-MiB cache entry. Stop traversal at a conservative node/
      // string budget; escaping is checked by the original exact byte guard.
      // The private sentinel is not a runtime failure or retry classification.
      const oversized = {};
      let remaining = 3 * 1024 * 1024, text;
      try {
        text = JSON.stringify(documents, (_key, value) => {
          remaining -= 32 + (typeof value === "string" ? Buffer.byteLength(value, "utf8") : 0);
          if (remaining < 0) throw oversized;
          return value;
        });
      } catch (error) { if (error === oversized) return; throw error; }
      if (Buffer.byteLength(text, "utf8") > 3 * 1024 * 1024) return;
      parseWorkspace(workspace, text);
      // The existing entry limit bounds reuse only, never searchable text or
      // completeness. Oversized Workspaces still use their verified file cache.
      await writeEntry(workspaceIdentity(workspace), text);
    }),
  };
};

// Only optimistic read conflicts restart assembly. Permission, crypto, transport
// and caller cancellation errors keep their exact original identity.
export const buildStableCompanyMirror = async ({
  previous, readManifest, readFence = readManifest, buildCandidate, publish, onProgress = () => {},
}) => {
  let failureStage = "starting_manifest";
  let failureReason = "revision_conflict";
  let diagnosticReason = failureReason;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let candidate;
    try {
      failureStage = "starting_manifest";
      onProgress("manifest");
      // The backend assembles each manifest from revision-fenced task search
      // projections, so either manifest read can itself conflict before a
      // generation is returned. All three read stages share the same bounded
      // retry budget; retrying only buildCandidate leaves those races fatal.
      const startingManifest = await readManifest();
      if (previous?.serverGeneration === startingManifest.generation) {
        return { mirror: previous, changed: false };
      }
      failureStage = "candidate";
      onProgress("hydrating");
      candidate = await buildCandidate(startingManifest, previous);
      failureStage = "finishing_manifest";
      onProgress("verifying");
      const finishingManifest = await readFence();
      if (finishingManifest.generation !== startingManifest.generation) {
        failureReason = "generation_mismatch";
        diagnosticReason = failureReason;
        // This private candidate is not published. The next build selects only
        // records still present in its fresh manifest with matching revision/head.
        // Mark it ineligible for the no-change shortcut until validated afresh.
        previous = { ...candidate, serverGeneration: null };
        continue;
      }
    } catch (error) {
      if (!["LOCAL_CONTEXT_GENERATION_CHANGED", "WORKSPACE_OUTDATED"].includes(error?.code)
        || (error instanceof TrelioApiError && error.statusCode !== 409)) throw error;
      failureReason = "revision_conflict";
      diagnosticReason = readDiagnosticDetail(error)?.reason
        ?? (error instanceof TrelioApiError && error.code === "WORKSPACE_OUTDATED" ? "workspace_head_changed" : failureReason);
      // A conflict in the final manifest leaves a complete but unverified
      // candidate. Reuse its exact records without ever treating it as a
      // readable generation, just as when the final generation differs.
      if (candidate) previous = { ...candidate, serverGeneration: null };
      continue;
    }
    // Publication switches the durable pointer. Keep it outside read recovery:
    // a failed or ambiguous write never authorizes replaying that side effect.
    onProgress("publishing");
    return { mirror: await publish(candidate), changed: true };
  }
  throw rememberDiagnosticDetail(new TrelioLocalContextError(
    "LOCAL_CONTEXT_GENERATION_CHANGED",
    "A consistent company search snapshot could not be assembled after three bounded attempts. This does not establish a task access denial or a business content change.",
    { stage: failureStage, reason: failureReason, attempts: 3 },
  ), { kind: "generation", stage: failureStage, reason: diagnosticReason });
};

const buildEncryptedPayloadSignatureRecord = (payload) => ({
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

export const buildProposalValueMarkers = (entityId, values) => Object.fromEntries(
  Object.keys(values).map((field) => [
    field,
    values[field] && typeof values[field] === "object"
      ? buildCompanyEncryptedJsonMarker(
          entityId,
          field,
          Array.isArray(values[field]) ? "array" : "object",
        )
      : buildCompanyEncryptedTextMarker(entityId, field),
  ]),
);

const protectProposalValues = async ({ companyEncryption, values, source }) => {
  const entityId = crypto.randomUUID();
  const encrypted = await encryptCompanyPayload({
    payload: {
      suite: companyEncryption.runtime.suite ?? COMPANY_ENCRYPTION_SUITE,
      version: 1,
      source,
      values,
    },
    scopePublicEncryptionJwk: companyEncryption.runtime.scope.publicEncryptionJwk,
    aad: {
      suite: companyEncryption.runtime.suite ?? COMPANY_ENCRYPTION_SUITE,
      companyId: companyEncryption.runtime.company.id,
      scopeId: companyEncryption.runtime.scope.id,
      scopeEpoch: companyEncryption.runtime.scope.epoch,
      entityType: AGENT_TASK_PROPOSAL_ENCRYPTED_ENTITY_TYPE,
      entityId,
      entityRevision: 1,
      purpose: "content",
    },
  });
  const payload = {
    ...encrypted,
    scopeId: companyEncryption.runtime.scope.id,
    scopeEpoch: companyEncryption.runtime.scope.epoch,
    entityType: AGENT_TASK_PROPOSAL_ENCRYPTED_ENTITY_TYPE,
    entityId,
    entityRevision: 1,
    writerDeviceId: companyEncryption.runtime.device.id,
  };
  payload.signature = await signCompanyEncryptionRecord(
    companyEncryption.device.privateKeys.signingPrivateKey,
    buildEncryptedPayloadSignatureRecord(payload),
  );
  return {
    payload,
    markers: buildProposalValueMarkers(entityId, values),
  };
};

const uploadProposalPayload = async ({
  origin,
  token,
  companyEncryption,
  values,
  source,
  signal,
}) => {
  const protectedValues = await protectProposalValues({
    companyEncryption,
    values,
    source,
  });
  await request(
    resolveCompanyEncryptionRequestOrigin(origin, companyEncryption),
    token,
    "/api/agent-workspaces/encryption/payloads",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companySlug: companyEncryption.runtime.company.slug,
        writerDeviceId: companyEncryption.runtime.device.id,
        payloads: [protectedValues.payload],
      }),
      signal,
    },
  );
  return protectedValues.markers;
};

// Keep the local action field inventory aligned with the browser encryption
// runtime. This table contains only human-authored content names; locators,
// ids, dates, booleans and workflow codes remain server-readable so the
// ordinary native ACL and validation logic can still run.
const LOCAL_ACTION_PROTECTED_FIELDS = new Map([
  ["title", "title"],
  ["name", "name"],
  ["publicDescription", "public_description"],
  ["description", "description"],
  ["descriptionJson", "description_json"],
  ["descriptionPlainText", "description_plain_text"],
  ["body", "body"],
  ["bodyJson", "body_json"],
  ["bodyPlainText", "body_plain_text"],
  ["content", "content"],
  ["contentText", "content_text"],
  ["transcriptText", "content_text"],
  ["note", "note"],
  ["summary", "summary"],
  ["reason", "reason"],
  ["instruction", "instruction"],
  ["message", "message"],
  ["perspective", "perspective"],
  ["questionText", "question_text"],
  ["replyText", "reply_text"],
  ["intentJson", "intent_json"],
  ["relationType", "relation_type"],
  ["rationale", "rationale"],
  ["label", "label"],
  ["options", "options"],
  ["value", "value"],
  ["valueJson", "value_json"],
  ["valuesJson", "values_json"],
  ["slug", "slug"],
  ["instructionsMarkdown", "instructions_markdown"],
  ["changeSummary", "change_summary"],
  ["changeReason", "change_reason"],
  ["resultMarkdown", "result_markdown"],
  ["proposalMarkdown", "proposal_markdown"],
  ["profileNote", "profile_note"],
  ["companyScopeReason", "company_scope_reason"],
  ["rowKey", "row_key"],
  ["sourceRefs", "source_refs_json"],
  ["resolutionNote", "resolution_note"],
  ["completionSummary", "completion_summary"],
  ["noContextUpdatesSummary", "completion_summary"],
  ["resultSummary", "summary"],
  ["maintenanceNotes", "maintenance_notes"],
  ["aliases", "aliases_json"],
  ["tags", "tags_json"],
  ["searchTerms", "search_terms_json"],
  ["routingSummary", "routing_summary"],
  ["originalName", "original_name"],
  ["mimeType", "mime_type"],
  ["fileName", "original_name"],
  ["contentType", "mime_type"],
  ["altText", "alt_text"],
  ["displayName", "display_name"],
  ["avatarUrl", "avatar_url"],
  ["givenName", "given_name"],
  ["familyName", "family_name"],
  ["patronymic", "patronymic"],
  ["preferredName", "preferred_name"],
  ["legalName", "legal_name"],
  ["legalForm", "legal_form"],
  ["roleTitle", "role_title"],
  ["department", "department"],
  ["source", "source"],
  ["href", "href"],
  ["url", "url"],
]);
const LOCAL_ACTION_STRING_ARRAY_FIELDS = new Set(["aliases", "tags", "searchTerms", "options"]);
const LOCAL_AGENT_INSTRUCTION_PUBLICATION_TOOLS = new Set([
  "plan_agent_instructions_update",
  "publish_agent_instructions",
  "plan_my_agent_profile_update",
  "publish_my_agent_profile",
]);
const LOCAL_COMPANY_AGENT_INSTRUCTIONS_MAX_BYTES = 16 * 1024;
const LOCAL_PROJECT_AGENT_INSTRUCTIONS_MAX_BYTES = 8 * 1024;
const LOCAL_PERSONAL_AGENT_PROFILE_MAX_BYTES = 16 * 1024;
/** Plaintext normalization precedes encryption. The native publisher cannot
 * repair CRLF/trailing whitespace inside an opaque instructions marker. */
export const normalizeLocalAgentInstructionsMarkdown=value=>{
  if(typeof value!=='string')throw new TrelioLocalContextError('LOCAL_CONTEXT_INVALID_INPUT','Instruction Markdown must be text.');
  const body=value.replace(/\r\n?/gu,'\n').trim();
  return body?`${body}\n`:'';
};
const LOCAL_ACTION_CONTENT_SLUG_TOOLS = new Set([
  "create_knowledge_base_page",
  "update_knowledge_base_page",
  "create_registry",
  "update_registry_definition",
]);
const LOCAL_ACTION_CONTACT_VALUE_TOOLS = new Set(["create_contact", "update_contact"]);
// Только эти методы заменяют показанный черновик с прежним clientRequestId.
// Совпадение имени поля у другой операции не меняет адрес её данных.
const LOCAL_REVISIONED_DRAFT_TOOLS = new Set([
  "create_task", "create_subtask", "apply_task_patch", "update_task_title", "update_task_description",
  "update_task_due_date", "update_task_urgency", "update_task_assignee", "set_task_participants",
  "update_task_custom_field", "create_checklist", "add_checklist_items", "update_checklist",
  ...LOCAL_ACTION_CONTACT_VALUE_TOOLS,
]);
const LOCAL_ACTION_CUSTOM_FIELD_VALUE_TOOLS = new Set([
  "update_task_custom_field",
  "plan_task_update",
  "apply_task_patch",
  "batch_update_tasks",
]);
const LOCAL_AGENT_PROCEDURE_CHANGE_TOOLS = new Set([
  "plan_agent_procedure_change",
  "apply_agent_procedure_change",
]);

const isEmptyLocalActionValue = (value) => value === null
  || typeof value === "undefined"
  || value === ""
  || (Array.isArray(value) && value.length === 0);

const isEncryptedLocalActionMarker = (value) => {
  if (typeof value === "string") {
    return /^~e1:[0-9a-f-]{36}:[a-z][a-z0-9_]{0,63}~$/u.test(value);
  }
  const candidate = Array.isArray(value) && value.length === 1 ? value[0] : value;
  return Boolean(
    candidate
    && typeof candidate === "object"
    && !Array.isArray(candidate)
    && candidate.$trelioE2ee,
  );
};

/**
 * Validate working-rule plaintext while it still exists at the trusted local
 * boundary. The remote backend receives only an E2EE marker and therefore
 * cannot reconstruct the semantic byte count. Normalization intentionally
 * matches the backend/browser contract and never truncates the confirmed text.
 */
export const assertLocalAgentInstructionPublicationWithinLimit = ({
  nativeTool,
  arguments: rawArguments,
}) => {
  if (!LOCAL_AGENT_INSTRUCTION_PUBLICATION_TOOLS.has(nativeTool)) return null;

  const instructionsMarkdown = rawArguments?.instructionsMarkdown;
  if (typeof instructionsMarkdown !== "string") return null;

  const isPersonalProfile = nativeTool === "plan_my_agent_profile_update"
    || nativeTool === "publish_my_agent_profile";
  const isProjectScope = !isPersonalProfile && typeof rawArguments?.projectSlug === "string"
    && rawArguments.projectSlug.trim().length > 0;
  const maxBytes = isPersonalProfile
    ? LOCAL_PERSONAL_AGENT_PROFILE_MAX_BYTES
    : isProjectScope
    ? LOCAL_PROJECT_AGENT_INSTRUCTIONS_MAX_BYTES
    : LOCAL_COMPANY_AGENT_INSTRUCTIONS_MAX_BYTES;
  const normalizedMarkdown = normalizeLocalAgentInstructionsMarkdown(instructionsMarkdown);
  const sizeBytes = Buffer.byteLength(normalizedMarkdown, "utf8");

  if (sizeBytes > maxBytes) {
    const scopeLabel = isPersonalProfile ? "личного профиля" : isProjectScope ? "проекта" : "компании";
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_AGENT_INSTRUCTIONS_TOO_LARGE",
      `Рабочие правила ${scopeLabel} занимают ${sizeBytes} байт в UTF-8. `
      + `Лимит – ${maxBytes / 1024} КиБ (${maxBytes} байт). `
      + "Сократите текст или вынесите подробную процедуру в навык агента либо проектную документацию.",
    );
  }

  return { sizeBytes, maxBytes };
};

const extractLocalRichTextPlainText = (value) => {
  const fragments = [];
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "text" && typeof node.text === "string") fragments.push(node.text);
    if (node.type === "hardBreak") fragments.push("\n");
    if (node.type === "mention") {
      const label = node.attrs?.username || node.attrs?.label || node.attrs?.id || "";
      if (label) fragments.push(String(label).startsWith("@") ? String(label) : `@${label}`);
    }
    if (Array.isArray(node.content)) {
      node.content.forEach(visit);
      if (["paragraph", "blockquote", "listItem", "heading"].includes(node.type)) {
        fragments.push("\n");
      }
    }
  };
  visit(value);
  return fragments.join("").replace(/\n{3,}/gu, "\n\n").trim();
};

const extractLocalActionDocumentRichText = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const fragments = [];
  const visit = (node) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return;
    if (typeof node.text === "string") fragments.push(node.text);
    if (node.type === "hardBreak") fragments.push("\n");
    if (Array.isArray(node.content)) {
      node.content.forEach(visit);
      if (["paragraph", "heading", "listItem"].includes(node.type)) fragments.push("\n");
    }
  };
  visit(value);
  // Match the native MCP projection exactly. This formatter intentionally
  // differs from the write-side rich-text helper above: it reproduces the
  // already public task-document contract rather than canonicalizing input.
  return fragments
    .join(" ")
    .replace(/[ \t]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .replace(/[ \t]{2,}/gu, " ")
    .trim();
};

const readLocalActionDocumentDisplayName = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const displayName = typeof value.displayName === "string"
    ? value.displayName
    : typeof value.name === "string"
      ? value.name
      : typeof value.author === "string"
        ? value.author
        : "";
  return displayName.trim() || null;
};

const formatLocalActionDocumentDate = (value) => {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" && value.trim() ? value : "нет";
};

const encodeLocalActionDocumentIdPart = (value) => encodeURIComponent(String(value));

const buildHydratedLocalActionTaskDocument = ({ task, document, mirror, origin }) => {
  const metadata = document?.metadata && typeof document.metadata === "object"
    ? document.metadata
    : {};
  const projectSlug = String(
    metadata.project
      ?? task.project?.slug
      ?? task.projectSlug
      ?? "",
  ).trim();
  const project = (mirror.projects ?? []).find((candidate) => candidate?.slug === projectSlug)
    ?? task.project
    ?? { slug: projectSlug, name: projectSlug };
  const companySlug = String(metadata.company ?? mirror.company?.slug ?? "").trim();
  const companyName = String(mirror.company?.name ?? companySlug);
  const taskNumber = Number(task.number ?? metadata.taskNumber);
  const publicPath = typeof task.publicPath === "string" && task.publicPath
    ? task.publicPath
    : `/${companySlug}/${projectSlug}/tasks/${taskNumber}/`;
  const taskUrl = typeof document?.url === "string" && document.url
    ? document.url
    : new URL(publicPath, `${fippoServiceOrigin(origin)}/`).toString();
  const participants = Array.isArray(task.participants) ? task.participants : [];
  const controls = Array.isArray(task.controls) ? task.controls : [];
  const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
  const checklists = Array.isArray(task.checklists) ? task.checklists : [];
  const availableMembers = Array.isArray(task.availableMembers) ? task.availableMembers : [];
  const availableMemberGroups = Array.isArray(task.availableMemberGroups)
    ? task.availableMemberGroups
    : [];
  const lines = [
    `Задача: ${String(task.title ?? "")}`,
    `URL: ${taskUrl}`,
    `Компания: ${companyName} (${companySlug})`,
    `Проект: ${String(project?.name ?? projectSlug)} (${projectSlug})`,
    `Номер: ${taskNumber}`,
    `Архивная задача: ${task.isArchived ? "да" : "нет"}`,
    `Архивирована: ${formatLocalActionDocumentDate(task.archivedAt)}`,
    `Статус: ${task.status?.name ?? "не указан"}`,
    `Срочность: ${task.urgency}`,
    `Дедлайн: ${formatLocalActionDocumentDate(task.dueAt)}`,
    `Создана: ${formatLocalActionDocumentDate(task.createdAt)}`,
    `Обновлена: ${formatLocalActionDocumentDate(task.updatedAt)}`,
    `Автор: ${readLocalActionDocumentDisplayName(task.createdBy) ?? "не указан"}`,
    `Исполнители: ${(task.assignees ?? (task.assignee ? [task.assignee] : [])).map(readLocalActionDocumentDisplayName).filter(Boolean).join(", ") || "не указаны"}`,
  ];

  if (participants.length > 0) {
    lines.push(`Участники: ${participants.map(readLocalActionDocumentDisplayName).filter(Boolean).join(", ")}`);
  }
  if (controls.length > 0) {
    lines.push("", "Активные контроли:");
    controls.forEach((control) => {
      const scopeLabel = control.visibility === "shared" ? "общий" : "только мне";
      const note = typeof control.note === "string" ? control.note.trim() : "";
      lines.push(`- ${control.controlDate} · ${scopeLabel}${note ? ` · ${note}` : ""} · controlId ${control.id}`);
    });
  }
  if (task.parentTask) {
    lines.push(
      `Надзадача: #${task.parentTask.number} ${task.parentTask.title}`
      + `${task.parentTask.status?.name ? ` (${task.parentTask.status.name})` : ""}`,
    );
  }
  if (subtasks.length > 0) {
    lines.push("", "Подзадачи:");
    subtasks.forEach((subtask) => {
      lines.push(`- #${subtask.number} ${subtask.title}${subtask.status?.name ? ` · ${subtask.status.name}` : ""}`);
    });
  }
  if (typeof task.descriptionPlainText === "string" && task.descriptionPlainText.trim()) {
    lines.push("", "Описание:", task.descriptionPlainText.trim());
  }
  if (checklists.length > 0) {
    lines.push("", "Чек-листы:");
    checklists.forEach((checklist) => {
      lines.push(`- ${checklist.title}`);
      (Array.isArray(checklist.items) ? checklist.items : []).forEach((item) => {
        const linkedTaskNote = item.linkedTask
          ? ` -> подзадача #${item.linkedTask.number} (${item.linkedTask.status?.name ?? "статус не указан"})`
          : "";
        lines.push(`  - [${item.isCompleted ? "x" : " "}] ${item.content}${linkedTaskNote}`);
      });
    });
  }

  const customFields = Array.isArray(task.customFields?.fields) ? task.customFields.fields : [];
  if (customFields.length > 0) {
    const memberNameById = new Map(
      availableMembers.map((member) => [member.memberId, member.displayName]),
    );
    const groupNameById = new Map(
      availableMemberGroups.map((group) => [group.groupId, group.name]),
    );
    const formatCustomFieldValue = (field) => {
      const rawValue = field.value;
      if (rawValue === null || typeof rawValue === "undefined" || (Array.isArray(rawValue) && rawValue.length === 0)) {
        return "не заполнено";
      }
      if (field.fieldType === "checkbox") return rawValue === true ? "отмечено" : "не отмечено";
      if (field.fieldType === "select") {
        const optionLabelById = new Map(
          (field.settings?.fieldType === "select" && Array.isArray(field.settings.options)
            ? field.settings.options
            : []).map((option) => [option.id, option.label]),
        );
        return (Array.isArray(rawValue) ? rawValue : [rawValue])
          .map((optionId) => optionLabelById.get(String(optionId)) ?? String(optionId))
          .join(", ");
      }
      if (field.fieldType === "user" || field.fieldType === "group") {
        const namesById = field.fieldType === "user" ? memberNameById : groupNameById;
        return (Array.isArray(rawValue) ? rawValue : [rawValue])
          .map((entityId) => namesById.get(String(entityId)) ?? String(entityId))
          .join(", ");
      }
      if (field.fieldType === "user_or_group") {
        return (Array.isArray(rawValue) ? rawValue : [rawValue]).map((entry) => {
          if (!entry || typeof entry !== "object" || Array.isArray(entry)) return String(entry ?? "");
          const entityId = String(entry.id ?? "");
          return entry.entityType === "group"
            ? groupNameById.get(entityId) ?? entityId
            : memberNameById.get(entityId) ?? entityId;
        }).filter(Boolean).join(", ");
      }
      return Array.isArray(rawValue)
        ? rawValue.map((value) => String(value)).join(", ")
        : String(rawValue);
    };
    lines.push("", "Настраиваемые поля:");
    customFields.forEach((field) => lines.push(`- ${field.name}: ${formatCustomFieldValue(field)}`));
  }

  const attachments = Array.isArray(task.attachments) ? task.attachments : [];
  if (attachments.length > 0) {
    lines.push("", "Вложения:");
    attachments.forEach((attachment) => {
      lines.push(`- ${attachment.originalName} (${attachment.mimeType || "application/octet-stream"}, ${attachment.sizeBytes} bytes, id: ${attachment.id})`);
    });
  }

  const comments = Array.isArray(task.comments) ? task.comments : [];
  if (comments.length > 0) {
    lines.push("", "Комментарии:");
    comments.slice(0, 50).forEach((comment) => {
      if (comment.type === "manual" || comment.kind === "manual") {
        const bodyText = typeof comment.bodyPlainText === "string"
          ? comment.bodyPlainText.trim()
          : extractLocalActionDocumentRichText(comment.content ?? comment.bodyJson);
        lines.push(
          `- ${comment.author ?? readLocalActionDocumentDisplayName(comment.createdBy) ?? "не указан"}, `
          + `${formatLocalActionDocumentDate(comment.datetime ?? comment.createdAt)}: `
          + `${bodyText || "(пустой комментарий)"}`,
        );
        return;
      }
      (Array.isArray(comment.entries) ? comment.entries : []).forEach((entry) => {
        lines.push(`- ${comment.author}, ${formatLocalActionDocumentDate(entry.datetime)}: ${entry.summary}`);
      });
    });
  }

  return {
    ...document,
    id: document?.id || ["task", companySlug, projectSlug, taskNumber]
      .map(encodeLocalActionDocumentIdPart)
      .join(":"),
    title: `${task.isArchived ? "[Архив] " : ""}${task.title} · ${project?.name ?? projectSlug}`,
    text: lines.join("\n"),
    url: taskUrl,
    metadata: {
      ...metadata,
      type: "task",
      company: companySlug,
      project: projectSlug,
      taskNumber,
      status: task.status?.name ?? null,
      isArchived: Boolean(task.isArchived),
      archivedAt: task.archivedAt ?? null,
      parentTaskNumber: task.parentTask?.number ?? null,
      subtaskCount: subtasks.length,
    },
  };
};

/**
 * Native task mutations build their human-readable document on the server.
 * For an E2EE company that projection necessarily sees ciphertext markers,
 * which are no longer distinguishable after they have been interpolated into
 * a plain string. Rebuild every task document from the already hydrated task
 * object at the trusted local boundary; this preserves the native envelope
 * while keeping all protected prose off the backend.
 */
export const rebuildHydratedLocalActionTaskDocuments = ({ value, mirror, origin }) => {
  const visit = (current) => {
    if (Array.isArray(current)) return current.map(visit);
    if (!current || typeof current !== "object") return current;
    const rebuilt = Object.fromEntries(
      Object.entries(current).map(([field, child]) => [field, visit(child)]),
    );
    if (
      rebuilt.task
      && typeof rebuilt.task === "object"
      && !Array.isArray(rebuilt.task)
      && rebuilt.document
      && typeof rebuilt.document === "object"
      && !Array.isArray(rebuilt.document)
      && rebuilt.document.metadata?.type === "task"
    ) {
      rebuilt.document = buildHydratedLocalActionTaskDocument({
        task: rebuilt.task,
        document: rebuilt.document,
        mirror,
        origin,
      });
    }
    return rebuilt;
  };
  return visit(value);
};

const removePublishedTaskAttachmentLinks = (value) => {
  if (Array.isArray(value)) {
    return value
      .map(removePublishedTaskAttachmentLinks)
      .filter((item) => item !== null);
  }
  if (!value || typeof value !== "object") return value;
  if (
    value.type === "text"
    && Array.isArray(value.marks)
    && value.marks.some((mark) => (
      mark?.type === "link"
      && mark.attrs?.taskAttachmentKind === "file"
    ))
  ) {
    return null;
  }
  if (!Array.isArray(value.content)) return value;

  const content = removePublishedTaskAttachmentLinks(value.content);
  // Proposal publication appends one attachment-only paragraph per selected
  // file. Drop the now-empty wrapper too, otherwise the plain-text extractor
  // would add a newline that was never present in the reviewed textarea.
  if (
    value.type === "paragraph"
    && value.content.length > 0
    && content.length === 0
  ) return null;
  return { ...value, content };
};

/**
 * The backend cannot compare randomized E2EE markers from two publish
 * attempts. It therefore returns the already committed comment on a trusted
 * encrypted replay, and this local boundary must prove that the decrypted
 * persisted text is exactly what the user reviewed before model-visible
 * success. Missing or differently shaped content fails closed as well.
 */
export const assertHydratedLocalProposalPublicationMatches = ({
  publication,
  expectedBodyText,
  expectedBodyJson,
}) => {
  if (expectedBodyJson !== undefined) {
    if (!isDeepStrictEqual(publication?.comment?.content, expectedBodyJson)) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_PROPOSAL_PUBLICATION_MISMATCH",
        "The persisted encrypted proposal comment does not match the reviewed Markdown document.",
      );
    }
    return publication;
  }

  const expected = normalizeBoundedString(
    expectedBodyText,
    "expectedBodyText",
    20_000,
  );
  const actual = extractLocalRichTextPlainText(
    removePublishedTaskAttachmentLinks(publication?.comment?.content),
  );

  if (actual !== expected) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_PROPOSAL_PUBLICATION_MISMATCH",
      "The persisted encrypted proposal comment does not match the exact reviewed text.",
    );
  }

  return publication;
};

const buildLocalPlainTextDocument = (value) => {
  const lines = String(value ?? "").replace(/\r\n?/gu, "\n").split("\n");
  return {
    type: "doc",
    content: [{
      type: "paragraph",
      ...(lines.some((line) => line.length > 0)
        ? {
            content: lines.flatMap((line, index) => [
              ...(index > 0 ? [{ type: "hardBreak" }] : []),
              ...(line ? [{ type: "text", text: line }] : []),
            ]),
          }
        : {}),
    }],
  };
};

/**
 * Convert the common Markdown subset locally before encryption. The server
 * cannot perform this conversion because it must never receive source
 * Markdown. Unsupported block syntax remains visible text instead of being
 * dropped, which preserves user bytes and is safer than a lossy "best guess".
 */
const LOCAL_MARKDOWN_LINK_PROTOCOL_PATTERN = /^([a-z][a-z0-9+.-]*):/iu;
const LOCAL_MARKDOWN_LINK_ALLOWED_PROTOCOLS = new Set([
  "http:",
  "https:",
  "mailto:",
  "tel:",
  "codex:",
  "tg:",
]);

const normalizeLocalMarkdownLinkHref = (value) => {
  const candidate = String(value ?? "").trim();
  if (!candidate || /[\u0000-\u0020\u00a0\u1680\u180e\u2000-\u2029\u205f\u3000]/u.test(candidate)) {
    return "";
  }
  const protocol = candidate.match(LOCAL_MARKDOWN_LINK_PROTOCOL_PATTERN)?.[1]?.toLowerCase();
  if (protocol && !LOCAL_MARKDOWN_LINK_ALLOWED_PROTOCOLS.has(`${protocol}:`)) return "";
  if (protocol || candidate.startsWith("/") || candidate.startsWith("#")) return candidate;
  return `https://${candidate}`;
};

const localMarkdownMarksEqual = (left, right) => (
  JSON.stringify(left ?? []) === JSON.stringify(right ?? [])
);

const pushLocalMarkdownText = (nodes, text, marks = []) => {
  if (!text) return;
  const nextMarks = marks.length > 0 ? structuredClone(marks) : undefined;
  const previous = nodes.at(-1);
  if (previous?.type === "text" && localMarkdownMarksEqual(previous.marks, nextMarks)) {
    previous.text += text;
    return;
  }
  nodes.push({ type: "text", text, ...(nextMarks ? { marks: nextMarks } : {}) });
};

const buildLocalMarkdownInlineNodes = (value, inheritedMarks = []) => {
  const source = String(value ?? "");
  const nodes = [];
  let cursor = 0;

  while (cursor < source.length) {
    if (source[cursor] === "\\" && cursor + 1 < source.length) {
      pushLocalMarkdownText(nodes, source[cursor + 1], inheritedMarks);
      cursor += 2;
      continue;
    }
    if (source[cursor] === "\n") {
      nodes.push({ type: "hardBreak" });
      cursor += 1;
      continue;
    }
    if (source[cursor] === "`") {
      const codeEnd = source.indexOf("`", cursor + 1);
      if (codeEnd > cursor + 1) {
        pushLocalMarkdownText(nodes, source.slice(cursor + 1, codeEnd), [{ type: "code" }]);
        cursor = codeEnd + 1;
        continue;
      }
    }
    if (source[cursor] === "[") {
      const link = source.slice(cursor).match(
        /^\[([^\]\n]+)\][ \t\r\n]*\(([^)\s]+)(?:[ \t]+["'][^"']*["'])?\)/u,
      );
      if (link) {
        const href = normalizeLocalMarkdownLinkHref(link[2]);
        if (href) {
          nodes.push(...buildLocalMarkdownInlineNodes(link[1], [
            ...inheritedMarks,
            { type: "link", attrs: { href } },
          ]));
          cursor += link[0].length;
          continue;
        }
      }
    }
    if (source[cursor] === "<") {
      const autoLink = source.slice(cursor).match(/^<((?:https?:\/\/|mailto:)[^>\s]+)>/iu);
      if (autoLink) {
        const href = normalizeLocalMarkdownLinkHref(autoLink[1]);
        if (href) {
          const label = autoLink[1].replace(/^mailto:/iu, "");
          pushLocalMarkdownText(nodes, label, [
            ...inheritedMarks,
            { type: "link", attrs: { href } },
          ]);
          cursor += autoLink[0].length;
          continue;
        }
      }
    }

    const delimiter = [
      { marker: "**", mark: "bold" },
      { marker: "__", mark: "bold" },
      { marker: "~~", mark: "strike" },
      { marker: "*", mark: "italic" },
      { marker: "_", mark: "italic" },
    ].find(({ marker }) => source.startsWith(marker, cursor));
    if (delimiter) {
      const contentStart = cursor + delimiter.marker.length;
      const contentEnd = source.indexOf(delimiter.marker, contentStart);
      if (contentEnd > contentStart) {
        nodes.push(...buildLocalMarkdownInlineNodes(
          source.slice(contentStart, contentEnd),
          [...inheritedMarks, { type: delimiter.mark }],
        ));
        cursor = contentEnd + delimiter.marker.length;
        continue;
      }
    }

    const rawUrl = source.slice(cursor).match(/^https?:\/\/[^\s<>]+/iu);
    if (rawUrl) {
      const label = rawUrl[0].replace(/[),.;:!?]+$/u, "");
      const trailing = rawUrl[0].slice(label.length);
      const href = normalizeLocalMarkdownLinkHref(label);
      if (href) {
        pushLocalMarkdownText(nodes, label, [
          ...inheritedMarks,
          { type: "link", attrs: { href } },
        ]);
        pushLocalMarkdownText(nodes, trailing, inheritedMarks);
        cursor += rawUrl[0].length;
        continue;
      }
    }

    let next = cursor + 1;
    while (next < source.length && !"\\\n`[<*_~hH".includes(source[next])) next += 1;
    pushLocalMarkdownText(nodes, source.slice(cursor, next), inheritedMarks);
    cursor = next;
  }

  return nodes;
};

const buildLocalMarkdownParagraph = (value) => {
  const content = buildLocalMarkdownInlineNodes(value);
  return { type: "paragraph", ...(content.length > 0 ? { content } : {}) };
};

const splitLocalMarkdownTableRow = (line) => {
  const source = String(line ?? "").trim().replace(/^\|/u, "").replace(/\|$/u, "");
  const cells = [];
  let cell = "";
  let escaped = false;
  for (const character of source) {
    if (escaped) {
      cell += character;
      escaped = false;
    } else if (character === "\\") {
      escaped = true;
    } else if (character === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += character;
    }
  }
  if (escaped) cell += "\\";
  cells.push(cell.trim());
  return cells;
};

const isLocalMarkdownTableDelimiter = (line, columnCount) => {
  const cells = splitLocalMarkdownTableRow(line);
  return cells.length === columnCount && cells.every((cell) => /^:?-{3,}:?$/u.test(cell));
};

const buildLocalMarkdownTableCell = (type, value) => ({
  type,
  attrs: { colspan: 1, rowspan: 1, colwidth: null },
  content: [buildLocalMarkdownParagraph(value)],
});

export const buildLocalMarkdownDocument = (value) => {
  const normalized = String(value ?? "").replace(/\r\n?/gu, "\n").trim();
  const lines = normalized.split("\n");
  const content = [];
  let paragraph = [];
  let fenced = null;
  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    content.push(buildLocalMarkdownParagraph(paragraph.join("\n")));
    paragraph = [];
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const fence = /^```([^\s`]*)\s*$/u.exec(line);
    if (fence) {
      if (fenced) {
        content.push({
          type: "codeBlock",
          attrs: { language: fenced.language || null },
          ...(fenced.lines.length > 0
            ? { content: [{ type: "text", text: fenced.lines.join("\n") }] }
            : {}),
        });
        fenced = null;
      } else {
        flushParagraph();
        fenced = { language: fence[1] || "", lines: [] };
      }
      continue;
    }
    if (fenced) {
      fenced.lines.push(line);
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/u.exec(line);
    if (heading) {
      flushParagraph();
      content.push({
        type: "heading",
        attrs: { level: heading[1].length <= 2 ? 2 : 3 },
        content: buildLocalMarkdownInlineNodes(heading[2]),
      });
      continue;
    }
    const headerCells = line.includes("|") ? splitLocalMarkdownTableRow(line) : [];
    if (
      headerCells.length > 1
      && lineIndex + 1 < lines.length
      && isLocalMarkdownTableDelimiter(lines[lineIndex + 1], headerCells.length)
    ) {
      flushParagraph();
      const rows = [{
        type: "tableRow",
        content: headerCells.map((cell) => buildLocalMarkdownTableCell("tableHeader", cell)),
      }];
      lineIndex += 2;
      while (lineIndex < lines.length && lines[lineIndex].includes("|")) {
        const cells = splitLocalMarkdownTableRow(lines[lineIndex]);
        if (cells.length !== headerCells.length) break;
        rows.push({
          type: "tableRow",
          content: cells.map((cell) => buildLocalMarkdownTableCell("tableCell", cell)),
        });
        lineIndex += 1;
      }
      lineIndex -= 1;
      content.push({ type: "table", content: rows });
      continue;
    }
    const bullet = /^\s*[-*+]\s+(.+)$/u.exec(line);
    if (bullet) {
      flushParagraph();
      const previous = content[content.length - 1];
      const list = previous?.type === "bulletList"
        ? previous
        : { type: "bulletList", content: [] };
      if (list !== previous) content.push(list);
      list.content.push({
        type: "listItem",
        content: [buildLocalMarkdownParagraph(bullet[1])],
      });
      continue;
    }
    const ordered = /^\s*(\d+)[.)]\s+(.+)$/u.exec(line);
    if (ordered) {
      flushParagraph();
      const previous = content[content.length - 1];
      const list = previous?.type === "orderedList"
        ? previous
        : { type: "orderedList", attrs: { start: Number(ordered[1]) }, content: [] };
      if (list !== previous) content.push(list);
      list.content.push({
        type: "listItem",
        content: [buildLocalMarkdownParagraph(ordered[2])],
      });
      continue;
    }
    const quote = /^\s*>\s?(.*)$/u.exec(line);
    if (quote) {
      flushParagraph();
      const quoteLines = [quote[1]];
      while (lineIndex + 1 < lines.length) {
        const nextQuote = /^\s*>\s?(.*)$/u.exec(lines[lineIndex + 1]);
        if (!nextQuote) break;
        quoteLines.push(nextQuote[1]);
        lineIndex += 1;
      }
      content.push({
        type: "blockquote",
        content: buildLocalMarkdownDocument(quoteLines.join("\n")).content,
      });
      continue;
    }
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/u.test(line)) {
      flushParagraph();
      content.push({ type: "horizontalRule" });
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      continue;
    }
    paragraph.push(line);
  }
  if (fenced) {
    // An unclosed fence is kept literally so malformed Markdown never loses
    // the opening delimiter or any following source text.
    paragraph.push(`\`\`\`${fenced.language}`, ...fenced.lines);
  }
  flushParagraph();
  return { type: "doc", content: content.length > 0 ? content : [{ type: "paragraph" }] };
};

export const canonicalizeLocalProposalMentions = (value, mentionableMembers) => {
  const memberByUsername = new Map((mentionableMembers ?? []).flatMap((member) => {
    const memberId = String(member?.memberId ?? "").trim();
    const username = String(member?.username ?? "").trim();
    return memberId && username ? [[username.toLowerCase(), { ...member, memberId, username }]] : [];
  }));
  const mentionPattern = /(^|[\s(>[\],.;:!?'"`-])@([a-z0-9][a-z0-9_-]{1,63})/gimu;

  const visit = (node) => {
    if (Array.isArray(node)) return node.flatMap(visit);
    if (!node || typeof node !== "object") return [node];
    if (
      node.type === "text"
      && typeof node.text === "string"
      && (!Array.isArray(node.marks) || node.marks.length === 0)
    ) {
      const replacements = [];
      let copiedThrough = 0;
      for (const match of node.text.matchAll(mentionPattern)) {
        const member = memberByUsername.get(String(match[2] ?? "").toLowerCase());
        if (!member || match.index === undefined) continue;
        const mentionStart = match.index + String(match[1] ?? "").length;
        const mentionEnd = mentionStart + String(match[2]).length + 1;
        pushLocalMarkdownText(replacements, node.text.slice(copiedThrough, mentionStart));
        replacements.push({
          type: "mention",
          attrs: {
            id: member.memberId,
            entityType: "member",
            username: member.username,
            label: String(member.displayName ?? "").trim() || `@${member.username}`,
          },
        });
        copiedThrough = mentionEnd;
      }
      if (copiedThrough === 0) return [{ ...node }];
      pushLocalMarkdownText(replacements, node.text.slice(copiedThrough));
      return replacements;
    }
    return [{
      ...node,
      ...(Array.isArray(node.content) ? { content: node.content.flatMap(visit) } : {}),
    }];
  };

  return visit(value)[0];
};

// Comments and task descriptions both project the same canonical rich-text
// nodes. URLs, code, labels and literal @names are never mention metadata.
const collectLocalRichTextMentions = (document, normalizeId) => {
  const memberIds=new Set(),groups=new Set();
  const visit=node=>{
    if(Array.isArray(node)){for(const child of node)visit(child);return;}
    if(!node||typeof node!=='object')return;
    if(node.type==='mention'){
      const id=node.attrs?.id,group=node.attrs?.entityType==='group';
      (group?groups:memberIds).add(normalizeId(id,group));
    }
    if(Array.isArray(node.content))visit(node.content);
  };
  visit(document);
  if(memberIds.size+groups.size>500)throw new TrelioLocalContextError('LOCAL_CONTEXT_INVALID_INPUT','Too many selected mention targets.');
  return {memberIds:[...memberIds].sort(),groupIds:[...groups].sort()};
};

/** The exact publication catalogue supplies comment eligibility. Group
 * expansion and all final access checks remain in the native task service. */
export const collectLocalTaskCommentMentions = (document, {members,groupIds}) => {
  const eligibleMembers=new Set(members.map(member=>member.memberId)),eligibleGroups=new Set(groupIds);
  return collectLocalRichTextMentions(document,(id,group)=>{
    if(typeof id!=='string'||!(group?eligibleGroups:eligibleMembers).has(id))
      throw new TrelioLocalContextError('LOCAL_CONTEXT_INVALID_INPUT','Read the exact current task mention audience before publishing.');
    return id;
  });
};

export const buildLocalProposalPublicationDocument = ({
  bodyMarkdown,
  publicationContext,
  attachmentIds,
}) => {
  const companySlug = String(publicationContext?.companySlug ?? "").trim();
  const projectSlug = String(publicationContext?.project?.slug ?? "").trim();
  const taskNumber = Number(publicationContext?.task?.number);
  const taskUrl = String(publicationContext?.task?.url ?? "").trim();
  const attachments = Array.isArray(publicationContext?.attachments)
    ? publicationContext.attachments
    : [];
  if (!companySlug || !projectSlug || !Number.isSafeInteger(taskNumber) || taskNumber < 1 || !taskUrl) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_PROPOSAL_MARKDOWN_CONTEXT_MISSING",
      "Refresh the protected proposal card before publishing its Markdown body.",
    );
  }
  let taskOrigin;
  try {
    taskOrigin = new URL(taskUrl).origin;
  } catch {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_PROPOSAL_MARKDOWN_CONTEXT_MISSING",
      "The protected proposal has no valid canonical task URL.",
    );
  }
  const selectedIds = attachmentIds === undefined
    ? attachments.map((attachment) => attachment.id)
    : attachmentIds;
  const selectedIdSet = new Set(selectedIds);
  if (selectedIdSet.size !== selectedIds.length) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "payload.attachmentIds must contain unique proposal attachment ids.",
    );
  }
  const attachmentById = new Map(attachments.map((attachment) => [attachment?.id, attachment]));
  const unknownId = selectedIds.find((id) => !attachmentById.has(id));
  if (unknownId) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_PROPOSAL_ATTACHMENT_REPLACED",
      "One selected file is no longer part of the protected proposal card.",
    );
  }

  const markdownDocument = canonicalizeLocalProposalMentions(
    buildLocalMarkdownDocument(bodyMarkdown),
    publicationContext?.mentionableMembers,
  );
  const selectedAttachments = selectedIds.map((attachmentId) => {
    const attachment = attachmentById.get(attachmentId);
    const fileName = String(attachment?.fileName ?? "").trim();
    if (!fileName) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_PROPOSAL_ATTACHMENT_REPLACED",
        "A selected file has no decrypted name in the protected proposal card.",
      );
    }
    const href = new URL([
      "/api/companies",
      encodeURIComponent(companySlug),
      "projects",
      encodeURIComponent(projectSlug),
      "tasks",
      encodeURIComponent(String(taskNumber)),
      "attachments",
      encodeURIComponent(attachmentId),
      "download",
    ].join("/"), taskOrigin).toString();
    return { id: attachmentId, fileName, publicUrl: href };
  });
  return appendLocalTaskCommentAttachmentLinks(markdownDocument, selectedAttachments);
};

/** SAME local publication composer for human-reviewed and delegated comments.
 * The caller has native-selected attachment IDs/URLs and authenticated names.
 * Compose links before protecting the whole rich-text body; a ciphertext JSON
 * marker cannot safely receive server-appended paragraphs afterwards. */
export const appendLocalTaskCommentAttachmentLinks = (document, attachments) => {
  if (!document || document.type !== "doc" || !Array.isArray(document.content)) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "A rich-text document is required for attachment links.");
  }
  const attachmentParagraphs = attachments.map(({ id, fileName, publicUrl }) => {
    return {
      type: "paragraph",
      content: [{
        type: "text",
        text: fileName,
        marks: [{
          type: "link",
          attrs: {
            href: publicUrl,
            taskAttachmentKind: "file",
            taskAttachmentId: id,
            download: fileName,
          },
        }],
      }],
    };
  });
  return {
    ...document,
    content: [...document.content, ...attachmentParagraphs],
  };
};

export const normalizeLocalActionRichTextInputs = (value) => {
  if (Array.isArray(value)) return value.map(normalizeLocalActionRichTextInputs);
  if (!value || typeof value !== "object") return value;
  const result = Object.fromEntries(Object.entries(value).map(([key, child]) => [
    key,
    normalizeLocalActionRichTextInputs(child),
  ]));

  for (const prefix of ["description", "body"]) {
    const textKey = `${prefix}Text`;
    const markdownKey = `${prefix}Markdown`;
    const jsonKey = `${prefix}Json`;
    const present = [textKey, markdownKey, jsonKey].filter((key) => (
      Object.hasOwn(result, key) && result[key] !== null && result[key] !== undefined
    ));
    // Preserve invalid multi-format requests unchanged so the authoritative
    // native MCP schema returns its normal validation error.
    if (present.length !== 1 || present[0] === jsonKey) continue;
    result[jsonKey] = present[0] === markdownKey
      ? buildLocalMarkdownDocument(result[markdownKey])
      : buildLocalPlainTextDocument(result[textKey]);
    delete result[textKey];
    delete result[markdownKey];
  }
  return result;
};

const buildLocalActionEncryptedPayload = async ({
  companyEncryption,
  entityId,
  values,
  source,
  entityType = LOCAL_ACTION_ENTITY_TYPE,
}) => {
  const encrypted = await encryptCompanyPayload({
    payload: {
      suite: companyEncryption.runtime.suite ?? COMPANY_ENCRYPTION_SUITE,
      version: 1,
      source,
      values,
    },
    scopePublicEncryptionJwk: companyEncryption.runtime.scope.publicEncryptionJwk,
    aad: {
      suite: companyEncryption.runtime.suite ?? COMPANY_ENCRYPTION_SUITE,
      companyId: companyEncryption.runtime.company.id,
      scopeId: companyEncryption.runtime.scope.id,
      scopeEpoch: companyEncryption.runtime.scope.epoch,
      entityType,
      entityId,
      entityRevision: 1,
      purpose: "content",
    },
  });
  const payload = {
    ...encrypted,
    scopeId: companyEncryption.runtime.scope.id,
    scopeEpoch: companyEncryption.runtime.scope.epoch,
    entityType,
    entityId,
    entityRevision: 1,
    writerDeviceId: companyEncryption.runtime.device.id,
  };
  payload.signature = await signCompanyEncryptionRecord(
    companyEncryption.device.privateKeys.signingPrivateKey,
    buildEncryptedPayloadSignatureRecord(payload),
  );
  return payload;
};

const markerForLocalActionValue = (entityId, field, value) => (
  typeof value === "string"
    ? buildCompanyEncryptedTextMarker(entityId, field)
    : buildCompanyEncryptedJsonMarker(entityId, field, Array.isArray(value) ? "array" : "object")
);

const resolveLocalActionRegistryDocument = (mirror, rawArguments) => {
  const projectSlug = String(rawArguments?.projectSlug || "").trim();
  const registrySlug = String(rawArguments?.registrySlug || rawArguments?.slug || "").trim();
  const matchesProjectScope = buildMirrorProjectScopeMatcher(mirror, projectSlug || null);
  return (mirror?.contextDocuments ?? []).find((document) => (
    document?.type === "registry"
    && matchesProjectScope(document)
    && (
      document.payload?.registry?.slug === registrySlug
      || document.payload?.registry?.slugAliases?.includes?.(registrySlug)
    )
  )) ?? null;
};

const deriveLocalRegistryRowEntityId = (companyEncryption, registryId, rowKey) => {
  const privateScalar = String(companyEncryption?.scopePrivateEncryptionKey?.privateJwk?.d ?? companyEncryption?.scopePrivateEncryptionKey?.privateJwk?.priv ?? "");
  if (!privateScalar || !UUID_PATTERN.test(String(registryId || ""))) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_REGISTRY_CONTEXT_INVALID",
      "The local registry scope key or immutable registry id is unavailable.",
    );
  }
  const digest = crypto.createHmac("sha256", Buffer.from(privateScalar, "base64url"))
    .update("trelio:encrypted-registry-row-key:v1\0")
    .update(String(registryId).toLowerCase())
    .update("\0")
    .update(rowKey)
    .digest();
  // RFC 4122 layout makes the keyed digest acceptable to every existing UUID
  // schema while preserving 122 bits of collision resistance. The secret HMAC
  // prevents the server from using the stable locator as a dictionary oracle.
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const deriveLocalActionEntityId = (companyEncryption, namespace) => {
  const privateScalar = String(companyEncryption?.scopePrivateEncryptionKey?.privateJwk?.d ?? companyEncryption?.scopePrivateEncryptionKey?.privateJwk?.priv ?? "");
  if (!privateScalar) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_ENCRYPTION_CONTEXT_INVALID",
      "The local company scope key is unavailable.",
    );
  }
  const digest = crypto.createHmac("sha256", Buffer.from(privateScalar, "base64url"))
    .update("trelio:encrypted-local-action:v1\0")
    .update(namespace)
    .digest();
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const registryValueMarkerField = (columnKey) => (
  `registry_value_${crypto.createHash("sha256").update(String(columnKey)).digest("hex").slice(0, 16)}`
);

const validateLocalRegistryHumanValue = (column, value) => {
  if (value === null || value === undefined || value === "") return;
  if (typeof value !== "string") {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_REGISTRY_VALUE_INVALID",
      `Registry column "${column.key}" requires a string value.`,
    );
  }
  const maximum = column.type === "text" ? 20_000 : column.type === "url" ? 2_048 : 160;
  if (Buffer.byteLength(value, "utf8") > maximum * 4 || value.length > maximum) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_REGISTRY_VALUE_INVALID",
      `Registry column "${column.key}" exceeds its maximum length.`,
    );
  }
  if (column.type === "select" && !column.options?.includes(value)) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_REGISTRY_VALUE_INVALID",
      `Registry column "${column.key}" must use one configured option.`,
    );
  }
  if (column.type === "url") {
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      parsed = null;
    }
    if (!parsed || !["http:", "https:"].includes(parsed.protocol)) {
      throw new TrelioLocalContextError(
        "LOCAL_ACTION_REGISTRY_VALUE_INVALID",
        `Registry column "${column.key}" must contain an HTTP(S) URL.`,
      );
    }
  }
};

export const protectLocalActionArguments = async ({
  nativeTool,
  arguments: rawArguments,
  companyEncryption,
  mirror = null,
  // Trusted native-selected metadata injection, never a model transport hint.
  customFieldTypeForId = null,
  includeTaskMentions = false,
}) => {
  const payloads = [];
  const expectedPayloadValues = {};
  let objectSequence = 0;
  let normalizedArguments = normalizeLocalActionRichTextInputs(rawArguments);
  if (nativeTool === "complete_regular_check" && typeof normalizedArguments.note === "string") {
    // После шифрования сервер видит только непустой маркер. Применяем ту же
    // нормализацию, что у открытой проверки, пока текст доступен локально.
    // Пустая строка остаётся явной очисткой. Отсутствие note сохраняет прежний
    // текст, а обязательность и версию отметки проверяет нативная запись.
    normalizedArguments.note = normalizedArguments.note.replace(/\r\n?/gu, "\n").trim();
  }
  if (Object.hasOwn(normalizedArguments, "encryptedTaskDescriptionMentions")
    || Object.hasOwn(normalizedArguments, "encryptedTaskCommentMentions")) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Protected mention metadata must come from the selected rich-text document.");
  }
  const mentionField = nativeTool === "update_task_description" ? "descriptionJson"
    : ["create_comment", "update_comment"].includes(nativeTool) ? "bodyJson" : null;
  // Project canonical nodes from the exact document that will be encrypted.
  // The native task writer checks whether each selected ID is still mentionable.
  const mentions = includeTaskMentions && mentionField
    ? collectLocalRichTextMentions(normalizedArguments[mentionField], id => normalizeUuid(id, "mention ID"))
    : null;
  if (nativeTool === "register_codex_folder") {
    // A personal filesystem path shares the signed content codec, but has a
    // dedicated entity type so the generic company resolver can enforce the
    // writer's personal ACL even before registration or after row deletion.
    const id = normalizeUuid(normalizedArguments.clientRequestId, "clientRequestId");
    // A trailing space can belong to a real directory. Content normalization
    // must never change the native-selected filesystem locator.
    const folderPath = normalizedArguments.folderPath;
    if (typeof folderPath !== "string" || !folderPath.length || folderPath.length > 4096
      || /[\u0000-\u001f\u007f]/u.test(folderPath)) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "A bounded local folder path is required.");
    }
    const entityId = deriveLocalActionEntityId(companyEncryption, `register_codex_folder\0${id}`);
    const values = { folder_path: folderPath };
    const payload = await buildLocalActionEncryptedPayload({ companyEncryption, entityId,
      entityType: "agent_codex.launch_folder", values, source: { kind: "agent_codex.launch_folder" } });
    return { value: { ...normalizedArguments, folderPath: buildCompanyEncryptedTextMarker(entityId, "folder_path") },
      payloads: [payload], expectedPayloadValues: { [entityId]: values } };
  }
  if(nativeTool==='cancel_agent_workspace_run'){
    // The existing audit writer and generic managed protector share exactly
    // one payload/signature codec. Run identity fixes the opaque local intent
    // ID; no reason hash, plaintext journal or human cancellation route exists.
    const runId=normalizeUuid(normalizedArguments.runId,'runId');
    const reason=normalizeBoundedString(normalizedArguments.reason,'reason',2000);
    const entityId=deriveLocalActionEntityId(companyEncryption,`cancel_agent_workspace_run\0${runId}`);
    const values={cancellation_reason:reason};
    const payload=await buildLocalActionEncryptedPayload({companyEncryption,entityId,
      entityType:'agent_workspace.cancellation',values,source:{kind:'agent_workspace.cancellation'}});
    return {value:{...normalizedArguments,reason:buildCompanyEncryptedTextMarker(entityId,'cancellation_reason')},
      payloads:[payload],expectedPayloadValues:{[entityId]:values}};
  }

  if (
    nativeTool === "plan_agent_procedure_change"
    && !Object.hasOwn(normalizedArguments, "clientRequestId")
  ) {
    // The backend normally creates this id during plan. Encrypted authoring
    // needs it one boundary earlier so plan and apply can independently derive
    // identical opaque markers without retaining plaintext or server plans.
    normalizedArguments = {
      ...normalizedArguments,
      clientRequestId: crypto.randomUUID(),
    };
  }
  if (nativeTool === "delete_workspace") {
    const workspace = mirror?.workspaceEntries?.find((entry) => entry.id === normalizedArguments.workspaceId);
    if (!workspace?.title || !workspace.updatedAt) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_RESULT_NOT_FOUND", "Read the exact Workspace before deletion.");
    }
    const unfiled = workspace.placement === "unfiled";
    const reason = typeof normalizedArguments.reason === "string" ? normalizedArguments.reason.trim() : "";
    if (normalizedArguments.userRequestedDeletion !== true || reason.length > 2000 || (!unfiled && !reason)) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Deletion requires an explicit user request; ordinary Workspaces also require the user's reason.");
    }
    normalizedArguments.expectedUpdatedAt = workspace.updatedAt;
    if (unfiled) {
      // Temporary materials leave no content tombstone. No new title/reason
      // payload is necessary: server verifies personal placement and CAS, then
      // purges the exact material. A stale mirror cannot weaken ordinary rules.
      delete normalizedArguments.reason;
      delete normalizedArguments.title;
    } else {
      normalizedArguments.reason = reason;
      normalizedArguments.title = workspace.title;
    }
  }
  assertLocalAgentInstructionPublicationWithinLimit({
    nativeTool,
    arguments: normalizedArguments,
  });
  const stableRequestId = typeof normalizedArguments.clientRequestId === "string"
    ? normalizedArguments.clientRequestId.trim()
    : typeof normalizedArguments.plan?.clientRequestId === "string"
      ? normalizedArguments.plan.clientRequestId.trim()
      : "";
  // Первая версия уже загружена к моменту показа. При её замене сохраняем
  // ключ операции, но шифруем каждое поле по адресу, связанному с UUID
  // заменяемой версии. Валидность ревизии и право замены проверяет сервер.
  const previousRevision = LOCAL_REVISIONED_DRAFT_TOOLS.has(nativeTool)
    && typeof normalizedArguments.previousRevision === "string"
    ? normalizedArguments.previousRevision.toLowerCase() : undefined;
  const createEntityId = (objectPath, purpose = "content") => {
    if (!stableRequestId) return crypto.randomUUID();
    if (previousRevision) {
      // Токен появляется только на втором шаге. Он и сам текст не входят
      // в адрес, чтобы повтор нашёл те же данные, а подмена текста вызвала
      // штатный конфликт. JSON разделяет произвольный ключ и путь к полю.
      return deriveLocalActionEntityId(companyEncryption, JSON.stringify([
        nativeTool, stableRequestId, previousRevision, purpose, objectPath,
      ]));
    }
    if (nativeTool === "create_private_task") {
      // The per-company key keeps the content digest opaque. Including the
      // viewer separates employees, while content changes fail replay CAS.
      const viewerId = normalizeUuid(companyEncryption.runtime.viewer?.userId, "viewer.userId");
      return deriveLocalActionEntityId(companyEncryption, JSON.stringify([
        nativeTool, viewerId, stableRequestId, purpose, objectPath,
        normalizedArguments.title, normalizedArguments.descriptionJson ?? null,
      ]));
    }
    if (nativeTool === "call_remote_agent_skill_tool" && objectPath === "$") {
      // second marker that could not match the sealed native owner intent.
      return deriveLocalActionEntityId(companyEncryption,
        `call_remote_agent_skill_tool\0${stableRequestId}\0${purpose}\0$`);
    }
    if (LOCAL_AGENT_PROCEDURE_CHANGE_TOOLS.has(nativeTool)) {
      // apply receives the exact plan nested under `plan`, while plan receives
      // the draft at the top level. Map both shapes onto one logical path so
      // the reconstructed markers still hash to the server-issued planHash.
      const logicalPath = nativeTool === "apply_agent_procedure_change"
        && objectPath.startsWith("$.plan")
        ? `$${objectPath.slice("$.plan".length)}`
        : objectPath;
      return deriveLocalActionEntityId(
        companyEncryption,
        `agent_procedure_change\0${stableRequestId}\0${purpose}\0${logicalPath}`,
      );
    }
    return deriveLocalActionEntityId(
      companyEncryption,
      `${nativeTool}\0${stableRequestId}\0${purpose}\0${objectPath}`,
    );
  };
  const registryRowTool = nativeTool === "upsert_registry_rows" || nativeTool === "archive_registry_rows";
  const registryDocument = registryRowTool
    ? resolveLocalActionRegistryDocument(mirror, normalizedArguments)
    : null;
  if (registryRowTool && !registryDocument) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_REGISTRY_NOT_FOUND",
      "The registry is absent from the current ACL-filtered local company generation.",
    );
  }
  const registryColumns = new Map(
    (registryDocument?.payload?.registry?.columns ?? []).map((column) => [column.key, column]),
  );
  const registryRowsByKey = new Map(
    (registryDocument?.payload?.rows ?? []).map((row) => [String(row.rowKey), row]),
  );
  const registryRowLocators = mirror?.registryRowLocators?.[registryDocument?.id] ?? {};
  const seenRegistryRowKeys = new Set();

  const addPayload = async ({ entityId, values, objectPath }) => {
    objectSequence += 1;
    payloads.push(await buildLocalActionEncryptedPayload({
      companyEncryption,
      entityId,
      values,
      source: { kind: "mcp_local_action", nativeTool, objectPath, sequence: objectSequence },
      ...(nativeTool === "create_private_task" ? { entityType: "api.private_task_mutation" } : {}),
    }));
    expectedPayloadValues[entityId] = structuredClone(values);
  };

  /**
   * Resolve the authoritative custom-field type from the ACL-filtered local
   * task generation. The model must not be able to turn a date/number/member
   * id into encrypted prose merely by adding a transport hint, while a text
   * value must never reach the server in plaintext.
   */
  const resolveCustomFieldType = ({ fieldId, objectPath }) => {
    if (typeof customFieldTypeForId === "function") return customFieldTypeForId(String(fieldId || ""));
    if (!mirror) return null;
    const operationMatch = /^\$\.operations\[(\d+)\]/u.exec(objectPath);
    const locator = operationMatch
      ? normalizedArguments.operations?.[Number(operationMatch[1])]
      : normalizedArguments;
    const projectSlug = String(locator?.projectSlug || "").trim();
    const taskNumber = Number(locator?.taskNumber);
    const task = (mirror.tasks ?? []).find((candidate) => (
      candidate.number === taskNumber
      && buildMirrorProjectScopeMatcher(mirror, projectSlug)(candidate)
    ));
    const fields = task?.payload?.task?.customFields?.fields;
    const field = Array.isArray(fields)
      ? fields.find((candidate) => String(candidate?.id || "") === String(fieldId || ""))
      : null;
    return typeof field?.fieldType === "string" ? field.fieldType : null;
  };

  const shouldProtectValueField = ({ current, objectPath }) => {
    if (LOCAL_ACTION_CONTACT_VALUE_TOOLS.has(nativeTool)) {
      return /\.(?:channels|identifiers)\[\d+\]$/u.test(objectPath);
    }
    if (!LOCAL_ACTION_CUSTOM_FIELD_VALUE_TOOLS.has(nativeTool)) return false;

    const isCustomFieldObject = nativeTool === "update_task_custom_field"
      ? objectPath === "$"
      : /\.customFieldValues\[\d+\]$/u.test(objectPath);
    if (!isCustomFieldObject) return false;
    const fieldType = resolveCustomFieldType({ fieldId: current.fieldId, objectPath });
    if (!fieldType) {
      throw new TrelioLocalContextError(
        "LOCAL_ACTION_CUSTOM_FIELD_TYPE_UNKNOWN",
        "The custom field is absent from the current ACL-filtered local task generation.",
      );
    }
    return fieldType === "text";
  };

  const protectRegistryValues = async (rawValues, objectPath, visit) => {
    if (!rawValues || typeof rawValues !== "object" || Array.isArray(rawValues)) {
      throw new TrelioLocalContextError(
        "LOCAL_ACTION_REGISTRY_VALUE_INVALID",
        "Registry row values must be an object.",
      );
    }
    const result = {};
    const protectedEntries = [];
    for (const [columnKey, value] of Object.entries(rawValues)) {
      const column = registryColumns.get(columnKey);
      if (!column) {
        throw new TrelioLocalContextError(
          "LOCAL_ACTION_REGISTRY_VALUE_INVALID",
          `Registry row contains unknown column "${columnKey}".`,
        );
      }
      if (["text", "select", "url"].includes(column.type) && !isEmptyLocalActionValue(value)) {
        validateLocalRegistryHumanValue(column, value);
        protectedEntries.push([columnKey, value, registryValueMarkerField(columnKey)]);
      } else {
        result[columnKey] = await visit(value, `${objectPath}.${columnKey}`);
      }
    }
    if (protectedEntries.length === 0) return result;
    const entityId = createEntityId(objectPath, "registry_values");
    const values = {};
    for (const [columnKey, value, markerField] of protectedEntries) {
      values[markerField] = value;
      result[columnKey] = buildCompanyEncryptedTextMarker(entityId, markerField);
    }
    await addPayload({ entityId, values, objectPath });
    return result;
  };

  const visit = async (current, objectPath = "$") => {
    if (Array.isArray(current)) {
      // Encryption performs asynchronous HPKE work. Visiting siblings in
      // parallel makes payload order depend on scheduler timing, which in turn
      // destabilizes exact retry fixtures and audit uploads even though the
      // protected arguments are identical. Inputs are already tightly bounded,
      // so preserve source order deliberately.
      const items = [];
      for (let index = 0; index < current.length; index += 1) {
        items.push(await visit(current[index], `${objectPath}[${index}]`));
      }
      return items;
    }
    if (!current || typeof current !== "object") return current;
    const result = {};
    const protectedEntries = [];
    for (const [field, child] of Object.entries(current)) {
      const registryRowObject = registryRowTool && /^\$\.rows\[\d+\]$/u.test(objectPath);
      if (registryRowObject && field === "rowKey") {
        const rowKey = String(child || "").trim();
        if (!rowKey) {
          throw new TrelioLocalContextError(
            "LOCAL_ACTION_REGISTRY_VALUE_INVALID",
            "Registry rowKey cannot be empty.",
          );
        }
        if (seenRegistryRowKeys.has(rowKey)) {
          throw new TrelioLocalContextError(
            "LOCAL_ACTION_REGISTRY_VALUE_INVALID",
            `Registry row key "${rowKey}" is duplicated in the batch.`,
          );
        }
        seenRegistryRowKeys.add(rowKey);
        const existingRow = registryRowsByKey.get(rowKey);
        if (existingRow) {
          const locator = registryRowLocators[existingRow.id];
          if (!isEncryptedLocalActionMarker(locator)) {
            throw new TrelioLocalContextError(
              "LOCAL_ACTION_REGISTRY_LOCATOR_MISSING",
              "The encrypted registry row locator is absent from the current mirror.",
            );
          }
          result[field] = locator;
        } else if (nativeTool === "archive_registry_rows") {
          throw new TrelioLocalContextError(
            "LOCAL_ACTION_REGISTRY_ROW_NOT_FOUND",
            `Registry row "${rowKey}" is absent from the current local generation.`,
          );
        } else {
          const entityId = deriveLocalRegistryRowEntityId(
            companyEncryption,
            registryDocument.id,
            rowKey,
          );
          await addPayload({
            entityId,
            values: { row_key: rowKey },
            objectPath: `${objectPath}.rowKey`,
          });
          result[field] = buildCompanyEncryptedTextMarker(entityId, "row_key");
        }
        continue;
      }
      if (registryRowObject && field === "values" && nativeTool === "upsert_registry_rows") {
        result[field] = await protectRegistryValues(child, `${objectPath}.values`, visit);
        continue;
      }
      if (registryRowObject && field === "sourceRefs" && nativeTool === "upsert_registry_rows") {
        // Keep exact Workspace routing coordinates structural while the nested
        // label/URL leaves follow the normal protected-field inventory.
        result[field] = await visit(child, `${objectPath}.sourceRefs`);
        continue;
      }
      const statusDictionaryLabel = (field === "title" || field === "name" || field === "label")
        && Object.hasOwn(current, "code")
        && (Object.hasOwn(current, "color") || Object.hasOwn(current, "isFinal"));
      const acceptedCommentPath = nativeTool === "create_comment" && field === "filePath"
        && /^\$\.encryptedFiles\[\d+\]$/u.test(objectPath);
      const remoteArguments = field === "arguments" && nativeTool === "call_remote_agent_skill_tool" && objectPath === "$";
      const protectedField = (remoteArguments || acceptedCommentPath || LOCAL_ACTION_PROTECTED_FIELDS.has(field))
        && !statusDictionaryLabel
        && !isEmptyLocalActionValue(child)
        && !isEncryptedLocalActionMarker(child)
        && (field !== "value" || shouldProtectValueField({ current, objectPath }))
        && (field !== "slug" || LOCAL_ACTION_CONTENT_SLUG_TOOLS.has(nativeTool))
        && (
          (field !== "href" && field !== "url")
          || nativeTool === "update_knowledge_base_page"
          || nativeTool === "upsert_registry_rows"
        );
      if (protectedField) protectedEntries.push([field, child,
        (remoteArguments ? "remote_arguments_json" :
        // The existing `reason` input is already encrypted by older hosts.
        // They fail closed on the new field contract without sending plaintext.
        acceptedCommentPath ? "file_path" : nativeTool === "delete_workspace" && field === "reason"
          ? "deletion_reason"
            : LOCAL_ACTION_PROTECTED_FIELDS.get(field))]);
      else result[field] = await visit(child, `${objectPath}.${field}`);
    }
    if (protectedEntries.length === 0) return result;

    const entityId = createEntityId(objectPath);
    const values = {};
    for (const [field, child, canonicalField] of protectedEntries) {
      if (LOCAL_ACTION_STRING_ARRAY_FIELDS.has(field) && Array.isArray(child)) {
        result[field] = child.map((item, index) => {
          if (typeof item !== "string" || item.length === 0) return item;
          const itemField = `${canonicalField}_${index}`;
          values[itemField] = item;
          return buildCompanyEncryptedTextMarker(entityId, itemField);
        });
      } else if (field === "slug" && typeof child === "string") {
        values[canonicalField] = child;
        result[field] = `e-${entityId}`;
      } else {
        values[canonicalField] = structuredClone(child);
        result[field] = markerForLocalActionValue(entityId, canonicalField, child);
      }
      if (canonicalField === "description_json") {
        values.description_plain_text = extractLocalRichTextPlainText(child);
      } else if (canonicalField === "body_json") {
        values.body_plain_text = extractLocalRichTextPlainText(child);
      }
    }
    await addPayload({ entityId, values, objectPath });
    return result;
  };
  const value = await visit(normalizedArguments);
  // Only the matching native writer can use these coordinates. The payload
  // keeps the body, labels and usernames encrypted.
  if (mentions && (mentions.memberIds.length || mentions.groupIds.length)) {
    const key = mentionField === "descriptionJson" ? "encryptedTaskDescriptionMentions" : "encryptedTaskCommentMentions";
    value[key] = mentions;
  }
  return {
    value,
    payloads,
    expectedPayloadValues,
  };
};

const LOCAL_ACTION_CONTENT_TYPE_BY_EXTENSION = new Map([
  [".csv", "text/csv"],
  [".doc", "application/msword"],
  [".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  [".gif", "image/gif"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".json", "application/json"],
  [".pdf", "application/pdf"],
  [".png", "image/png"],
  [".ppt", "application/vnd.ms-powerpoint"],
  [".pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  [".txt", "text/plain"],
  [".webp", "image/webp"],
  [".xls", "application/vnd.ms-excel"],
  [".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  [".zip", "application/zip"],
]);

const inferLocalActionUploadContentType = (fileName) => (
  LOCAL_ACTION_CONTENT_TYPE_BY_EXTENSION.get(path.extname(fileName).toLowerCase())
  ?? "application/octet-stream"
);

const writeCompleteLocalFileChunk = async (handle, bytes, position) => {
  let offset = 0;

  while (offset < bytes.byteLength) {
    const { bytesWritten } = await handle.write(
      bytes,
      offset,
      bytes.byteLength - offset,
      position + offset,
    );
    if (!Number.isSafeInteger(bytesWritten) || bytesWritten <= 0) {
      throw new TrelioLocalContextError(
        "LOCAL_ACTION_UPLOAD_STAGING_FAILED",
        "Local attachment staging write made no progress.",
      );
    }
    offset += bytesWritten;
  }
};

/**
 * Snapshot one user-selected file into owner-private staging while calculating
 * transport integrity metadata. Every retry and optional encryption step then
 * reads immutable bridge-owned bytes instead of a path the caller can replace.
 */
export const stageLocalTaskAttachmentUpload = async (rawLocalFilePath) => {
  const localFilePath = typeof rawLocalFilePath === "string" ? rawLocalFilePath : "";
  if (!localFilePath || localFilePath.length > 8_192 || !path.isAbsolute(localFilePath)) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_INVALID_UPLOAD_PATH",
      "localFilePath must contain one absolute local file path.",
    );
  }

  const linkMetadata = await fs.lstat(localFilePath).catch((error) => {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_INVALID_UPLOAD_PATH",
      "The local attachment file is not available.",
      { causeCode: error?.code ?? null },
    );
  });
  if (linkMetadata.isSymbolicLink() || !linkMetadata.isFile()) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_INVALID_UPLOAD_PATH",
      "localFilePath must point directly to one regular non-symlink file.",
    );
  }
  if (linkMetadata.size <= 0 || linkMetadata.size > LOCAL_ACTION_MAX_STREAM_UPLOAD_BYTES) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_UPLOAD_TOO_LARGE",
      `The local attachment must be between 1 and ${LOCAL_ACTION_MAX_STREAM_UPLOAD_BYTES} bytes.`,
    );
  }

  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-task-attachment-"));
  const stagedFilePath = path.join(temporaryDirectory, "source.bin");
  let source;
  let destination;
  let completed = false;

  try {
    await fs.chmod(temporaryDirectory, 0o700).catch((error) => {
      // Windows does not implement POSIX mode semantics. Other failures must
      // not silently weaken an owner-private staging directory.
      if (process.platform !== "win32") throw error;
    });
    source = await fs.open(localFilePath, "r");
    const openedMetadata = await source.stat();
    if (
      !openedMetadata.isFile()
      || openedMetadata.size !== linkMetadata.size
      || (
        process.platform !== "win32"
        && (openedMetadata.dev !== linkMetadata.dev || openedMetadata.ino !== linkMetadata.ino)
      )
    ) {
      throw new TrelioLocalContextError(
        "LOCAL_ACTION_UPLOAD_SOURCE_CHANGED",
        "The local attachment changed while it was being opened.",
      );
    }

    destination = await fs.open(stagedFilePath, "wx", 0o600);
    const digest = crypto.createHash("sha256");
    const chunk = Buffer.allocUnsafe(64 * 1024);
    let position = 0;

    try {
      while (position < openedMetadata.size) {
        const maximumRead = Math.min(chunk.byteLength, openedMetadata.size - position);
        const { bytesRead } = await source.read(chunk, 0, maximumRead, position);
        if (!Number.isSafeInteger(bytesRead) || bytesRead <= 0 || bytesRead > maximumRead) {
          throw new TrelioLocalContextError(
            "LOCAL_ACTION_UPLOAD_SOURCE_CHANGED",
            "The local attachment changed while it was being staged.",
          );
        }
        const bytes = chunk.subarray(0, bytesRead);
        digest.update(bytes);
        await writeCompleteLocalFileChunk(destination, bytes, position);
        position += bytesRead;
      }
    } finally {
      chunk.fill(0);
    }

    const finalMetadata = await source.stat();
    if (
      finalMetadata.size !== openedMetadata.size
      || finalMetadata.mtimeMs !== openedMetadata.mtimeMs
      || finalMetadata.ctimeMs !== openedMetadata.ctimeMs
    ) {
      throw new TrelioLocalContextError(
        "LOCAL_ACTION_UPLOAD_SOURCE_CHANGED",
        "The local attachment changed while it was being staged.",
      );
    }
    await destination.sync();
    completed = true;
    return {
      temporaryDirectory,
      stagedFilePath,
      originalPath: localFilePath,
      sizeBytes: openedMetadata.size,
      sha256: digest.digest("hex"),
    };
  } finally {
    await Promise.allSettled([source?.close(), destination?.close()]);
    if (!completed) {
      await fs.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }
};

const decodeVerifiedLocalActionUpload = (rawArguments) => {
  const canonicalBase64 = String(rawArguments?.dataBase64 || "");
  if (!canonicalBase64 || /\s/u.test(canonicalBase64)) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_INVALID_UPLOAD",
      "dataBase64 must contain canonical base64 without whitespace.",
    );
  }
  const bytes = Buffer.from(canonicalBase64, "base64");
  if (bytes.toString("base64") !== canonicalBase64) {
    bytes.fill(0);
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_INVALID_UPLOAD",
      "dataBase64 is not canonical base64.",
    );
  }
  const expectedSize = Number(rawArguments?.sizeBytes);
  const expectedSha256 = String(rawArguments?.sha256 || "").trim().toLowerCase();
  if (
    !Number.isSafeInteger(expectedSize)
    || expectedSize <= 0
    || bytes.byteLength !== expectedSize
    || !SHA256_PATTERN.test(expectedSha256)
    || sha256(bytes) !== expectedSha256
  ) {
    bytes.fill(0);
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_INVALID_UPLOAD",
      "Source file bytes do not match sizeBytes and sha256.",
    );
  }
  return bytes;
};

const protectLocalActionUpload = async ({
  nativeTool,
  rawArguments,
  companyEncryption,
}) => {
  const sourceBytes = decodeVerifiedLocalActionUpload(rawArguments);
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-mcp-upload-"));
  const sourcePath = path.join(temporaryDirectory, "source.bin");
  const destinationPath = path.join(temporaryDirectory, "encrypted.trelioe1");
  const stableRequestId = typeof rawArguments?.clientRequestId === "string"
    ? rawArguments.clientRequestId.trim()
    : "";
  const entityId = stableRequestId
    ? deriveLocalActionEntityId(
        companyEncryption,
        `${nativeTool}\0${stableRequestId}\0file`,
      )
    : crypto.randomUUID();
  const originalName = normalizeBoundedString(rawArguments.fileName, "fileName", 255);
  const mimeType = sliceUtf16CodePoints(String(rawArguments.contentType || "application/octet-stream")
    .trim()
    .toLowerCase(), 0, 255) || "application/octet-stream";
  const values = {
    original_name: originalName,
    mime_type: mimeType,
    ...(typeof rawArguments.altText === "string" && rawArguments.altText.trim()
      ? { alt_text: sliceUtf16CodePoints(rawArguments.altText.trim(), 0, 1000) }
      : {}),
  };

  try {
    await fs.writeFile(sourcePath, sourceBytes, { flag: "wx", mode: 0o600 });
    const encrypted = await encryptFileToCompanyContainer({
      sourcePath,
      destinationPath,
      scopePublicEncryptionJwk: companyEncryption.runtime.scope.publicEncryptionJwk,
      aad: {
        suite: companyEncryption.runtime.suite ?? COMPANY_ENCRYPTION_SUITE,
        companyId: companyEncryption.runtime.company.id,
        scopeId: companyEncryption.runtime.scope.id,
        scopeEpoch: companyEncryption.runtime.scope.epoch,
        entityType: "file.task_attachments",
        entityId,
        entityRevision: 1,
      },
      originalName,
      mimeType,
      writerDeviceId: companyEncryption.runtime.device.id,
      signingPrivateKey: companyEncryption.device.privateKeys.signingPrivateKey,
    });
    const ciphertext = await fs.readFile(destinationPath);
    const payload = await buildLocalActionEncryptedPayload({
      companyEncryption,
      entityId,
      values,
      source: { kind: "mcp_local_action_upload", nativeTool },
    });
    return {
      value: {
        ...rawArguments,
        fileName: buildCompanyEncryptedTextMarker(entityId, "original_name"),
        contentType: buildCompanyEncryptedTextMarker(entityId, "mime_type"),
        sizeBytes: encrypted.ciphertextSizeBytes,
        sha256: encrypted.ciphertextSha256,
        dataBase64: ciphertext.toString("base64"),
        ...(values.alt_text
          ? { altText: buildCompanyEncryptedTextMarker(entityId, "alt_text") }
          : {}),
      },
      payloads: [payload],
      expectedPayloadValues: { [entityId]: values },
    };
  } finally {
    sourceBytes.fill(0);
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
};

// File messages have no caption. Keep free text, caller paths and untrusted
// author/channel fields out of both the native request and the E2EE manifest.
function messengerDestination(input) {
  const result = { clientRequestId: normalizeUuid(input.clientRequestId, "clientRequestId") };
  if (input.userExplicitlyRequestedImmediateSend !== true
    || (input.chatId != null ? input.kind != null || input.targetId != null
      : !["direct", "group", "task"].includes(input.kind))) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Sending requires one messenger destination and an explicit immediate send.");
  }
  if (input.chatId != null) result.chatId = normalizeUuid(input.chatId, "chatId");
  else {
    result.kind = input.kind;
    result.targetId = normalizeUuid(input.targetId, "targetId");
  }
  if (input.replyTo !== undefined) result.replyTo = normalizeUuid(input.replyTo, "replyTo");
  for (const key of ["taskIds", "mentionedMemberIds", "mentionedGroupIds"]) {
    if (input[key] === undefined) continue;
    if (!Array.isArray(input[key])) throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", `${key} requires UUIDs.`);
    result[key] = input[key].map(id => normalizeUuid(id, key));
  }
  return { ...result, userExplicitlyRequestedImmediateSend: true };
}

export const buildLocalTaskAttachmentStreamRequest = async ({
  rawArguments,
  nativeTool = "upload_attachment",
  staging,
  companyEncryption = null,
}) => {
  if (!["upload_attachment", "upload_knowledge_base_attachment", "upload_messenger_file", "upload_import_package", "upload_public_product_feedback_image"].includes(nativeTool)) {
    throw new TrelioLocalContextError("LOCAL_ACTION_INVALID_UPLOAD_TARGET", "Unsupported attachment owner.");
  }
  const isPublicImage = nativeTool === "upload_public_product_feedback_image";
  // Public screenshots intentionally have no encrypted-company adapter. Do
  // not decrypt a company image into the global public draft storage.
  if (isPublicImage && (companyEncryption || staging.sizeBytes > 10 * 1024 * 1024
    || rawArguments?.publicContentSafetyConfirmed !== true)) {
    throw new TrelioLocalContextError("PUBLIC_FEEDBACK_IMAGE_NOT_ALLOWED", "Public screenshots require a plain source company, inspected public-safe content and at most 10 MiB.");
  }
  const isImport = nativeTool === "upload_import_package";
  if (isImport && (companyEncryption || staging.sizeBytes > 16 * 1024 * 1024)) {
    throw new TrelioLocalContextError("IMPORT_ENCRYPTION_OR_SIZE_UNSUPPORTED", "Import v1 requires a plain company and a package of at most 16 MiB.");
  }
  const isMessenger = nativeTool === "upload_messenger_file";
  const isKnowledgeBase = nativeTool === "upload_knowledge_base_attachment";
  if (rawArguments?.asInlineImage) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_STREAM_IMAGE_UNSUPPORTED",
      "localFilePath currently creates an ordinary task attachment; use upload_inline_image for a rich-text image.",
    );
  }

  const argumentCompanySlug = normalizeCompanySlug(rawArguments?.companySlug);
  const stableRequestId = normalizeBoundedString(
    rawArguments?.clientRequestId,
    "clientRequestId",
    255,
  );
  const originalName = typeof rawArguments?.fileName === "string" && rawArguments.fileName.trim()
    ? normalizeBoundedString(rawArguments.fileName, "fileName", 255)
    : normalizeBoundedString(path.basename(staging.originalPath), "fileName", 255);
  const mimeType = sliceUtf16CodePoints(String(
    rawArguments?.contentType || inferLocalActionUploadContentType(originalName),
  ).trim().toLowerCase(), 0, 255) || "application/octet-stream";
  if (isPublicImage && !["image/jpeg", "image/png", "image/gif", "image/webp"].includes(mimeType)) {
    throw new TrelioLocalContextError("PUBLIC_FEEDBACK_IMAGE_TYPE_UNSUPPORTED", "Only JPEG, PNG, GIF and WebP screenshots are supported.");
  }
  // Forward only the exact native locator/idempotency fields. `arguments` is
  // intentionally provider-neutral and therefore cannot enforce an upload-
  // specific JSON schema at the local MCP boundary; an allowlist guarantees
  // that a misplaced path, base64 body or future local-only field never leaks.
  const baseArguments = {
    companySlug: argumentCompanySlug,
    ...(isMessenger ? messengerDestination(rawArguments) : isImport || isPublicImage ? {} : isKnowledgeBase
      ? { pageSlug: normalizeBoundedString(rawArguments?.pageSlug, "pageSlug", 120) }
      : { projectSlug: rawArguments?.projectSlug, taskNumber: rawArguments?.taskNumber }),
    ...(isMessenger ? {} : { clientRequestId: stableRequestId }),
    ...(isPublicImage ? { publicContentSafetyConfirmed: true } : {}),
  };

  if (!companyEncryption) {
    return {
      value: {
        ...baseArguments,
        fileName: originalName,
        ...(isImport ? {} : { contentType: mimeType }),
        sizeBytes: staging.sizeBytes,
        sha256: staging.sha256,
        delivery: "local-stream",
      },
      uploadFilePath: staging.stagedFilePath,
      sizeBytes: staging.sizeBytes,
      sha256: staging.sha256,
      payloads: [],
      expectedPayloadValues: {},
    };
  }

  if (argumentCompanySlug !== companyEncryption.runtime.company.slug) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_COMPANY_MISMATCH",
      "The local attachment arguments target another company.",
    );
  }

  const entityId = deriveLocalActionEntityId(
    companyEncryption,
    `${nativeTool}\0${stableRequestId}\0file`,
  );
  const values = {
    original_name: originalName,
    mime_type: mimeType,
  };
  const privateScalar = String(companyEncryption.scopePrivateEncryptionKey?.privateJwk?.d ?? companyEncryption.scopePrivateEncryptionKey?.privateJwk?.priv ?? "");
  if (!privateScalar) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_ENCRYPTION_CONTEXT_INVALID",
      "The local company scope key is unavailable.",
    );
  }
  // The backend needs to reject reuse of one idempotency key for different
  // plaintext, but must not receive a dictionary-testable plaintext digest.
  // Binding this HMAC to clientRequestId makes it stable only for this retry
  // family and unlinkable across otherwise identical uploads.
  const encryptedSourceFingerprint = crypto
    .createHmac("sha256", Buffer.from(privateScalar, "base64url"))
    .update(isMessenger ? "trelio:encrypted-messenger-file-source:v1\0" : isKnowledgeBase ? "trelio:encrypted-knowledge-attachment-source:v1\0" : "trelio:encrypted-task-attachment-source:v1\0")
    .update(stableRequestId)
    .update("\0")
    .update(originalName)
    .update("\0")
    .update(mimeType)
    .update("\0")
    .update(String(staging.sizeBytes))
    .update("\0")
    .update(staging.sha256)
    .digest("hex");
  const encryptedFilePath = path.join(staging.temporaryDirectory, "encrypted.trelioe1");
  const encrypted = await encryptFileToCompanyContainer({
    sourcePath: staging.stagedFilePath,
    destinationPath: encryptedFilePath,
    scopePublicEncryptionJwk: companyEncryption.runtime.scope.publicEncryptionJwk,
    aad: {
      suite: companyEncryption.runtime.suite ?? COMPANY_ENCRYPTION_SUITE,
      companyId: companyEncryption.runtime.company.id,
      scopeId: companyEncryption.runtime.scope.id,
      scopeEpoch: companyEncryption.runtime.scope.epoch,
      entityType: isMessenger ? "file.messenger_files" : isKnowledgeBase ? "file.company_page_attachments" : "file.task_attachments",
      entityId,
      entityRevision: 1,
    },
    originalName,
    mimeType,
    writerDeviceId: companyEncryption.runtime.device.id,
    signingPrivateKey: companyEncryption.device.privateKeys.signingPrivateKey,
  });
  if (encrypted.ciphertextSizeBytes > LOCAL_ACTION_MAX_STREAM_UPLOAD_BYTES) {
    await fs.rm(encryptedFilePath, { force: true });
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_UPLOAD_TOO_LARGE",
      "The encrypted attachment exceeds the supported streaming upload limit.",
    );
  }

  // Once an encrypted container is durable, remove its plaintext snapshot
  // before any network request. The original user file remains untouched.
  await fs.rm(staging.stagedFilePath, { force: true });
  const payload = await buildLocalActionEncryptedPayload({
    companyEncryption,
    entityId,
    values,
    source: { kind: "mcp_local_action_upload", nativeTool },
  });
  return {
    value: {
      ...baseArguments,
      fileName: buildCompanyEncryptedTextMarker(entityId, "original_name"),
      contentType: buildCompanyEncryptedTextMarker(entityId, "mime_type"),
      sizeBytes: encrypted.ciphertextSizeBytes,
      sha256: encrypted.ciphertextSha256,
      encryptedSourceFingerprint,
      delivery: "local-stream",
    },
    uploadFilePath: encryptedFilePath,
    sizeBytes: encrypted.ciphertextSizeBytes,
    sha256: encrypted.ciphertextSha256,
    payloads: [payload],
    expectedPayloadValues: { [entityId]: values },
  };
};

const isRetryableLocalTaskAttachmentUploadError = (error) => {
  if (error instanceof TrelioApiError) {
    if (error.statusCode === 409) {
      return [
        "TASK_ATTACHMENT_UPLOAD_IN_PROGRESS",
        "TASK_ATTACHMENT_UPLOAD_SESSION_IN_PROGRESS",
        "TASK_ATTACHMENT_UPLOAD_SESSION_NOT_READY",
      ].includes(error.code);
    }
    return error.statusCode === 408
      || error.statusCode === 425
      || error.statusCode === 429
      || error.statusCode >= 500;
  }
  if (error?.name === "AbortError") return false;
  return error instanceof TypeError || error instanceof SyntaxError || [
    "ECONNRESET",
    "ECONNREFUSED",
    "EPIPE",
    "ETIMEDOUT",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_SOCKET",
  ].includes(error?.code ?? error?.cause?.code);
};

const parseLocalTaskAttachmentUploadSession = (rawResult, expected, nativeTool = "upload_attachment") => {
  const uploadSession = rawResult?.structuredContent?.uploadSession;
  if (!uploadSession) return null;

  const uploadId = normalizeUuid(uploadSession.id, "uploadSession.id");
  // Never trust a returned arbitrary destination: package and attachment
  // uploads have distinct authenticated endpoint namespaces.
  const expectedUploadPath = nativeTool === "upload_import_file" ? `/api/agent-workspaces/import-files/${uploadId}/content` : nativeTool === "upload_import_package"
    ? `/api/agent-workspaces/import-uploads/${uploadId}/content`
    : `/api/agent-workspaces/task-attachment-uploads/${uploadId}/content`;
  if (
    uploadSession.uploadPath !== expectedUploadPath
    || uploadSession.sizeBytes !== expected.sizeBytes
    || uploadSession.sha256 !== expected.sha256
    || !SHA256_PATTERN.test(uploadSession.sha256)
    || !Number.isSafeInteger(uploadSession.sizeBytes)
    || uploadSession.sizeBytes <= 0
    || uploadSession.sizeBytes > LOCAL_ACTION_MAX_STREAM_UPLOAD_BYTES
    || !Number.isFinite(Date.parse(uploadSession.expiresAt))
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_INVALID_UPLOAD_SESSION",
      "Fippo returned an invalid or mismatched task attachment upload session.",
    );
  }

  return { ...uploadSession, id: uploadId, uploadPath: expectedUploadPath };
};

export const prepareLocalTaskAttachmentUploadSession = async ({
  origin,
  token,
  companySlug,
  actionRequest,
  signal,
  retryDelaysMs = LOCAL_ACTION_STREAM_UPLOAD_RECOVERY_DELAYS_MS,
}) => {
  const body = JSON.stringify(actionRequest);
  const clientRequestId = normalizeBoundedString(
    actionRequest?.arguments?.clientRequestId,
    "clientRequestId",
    255,
  );

  try {
    const result = await readJson(await request(
      origin,
      token,
      `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}/actions/execute`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal,
      },
    ));
    const resultCode = typeof result?.structuredContent?.code === "string"
      ? result.structuredContent.code
      : null;
    if (
      !result?.isError
      || result?.structuredContent?.retryable !== true
      || ![
        "TASK_ATTACHMENT_UPLOAD_IN_PROGRESS",
        "TASK_ATTACHMENT_UPLOAD_SESSION_IN_PROGRESS",
      ].includes(resultCode)
    ) {
      return result;
    }
  } catch (error) {
    if (signal?.aborted || !isRetryableLocalTaskAttachmentUploadError(error)) {
      throw error;
    }
  }

  // Runtime hook proofs are one-use. An ambiguous POST must therefore never be
  // replayed internally with the consumed proof. Poll the authenticated,
  // content-free idempotency read instead; a fresh outer tool call is the only
  // safe way to obtain another proof if the reservation was never committed.
  return resolveLocalTaskAttachmentUploadSession({
    origin,
    token,
    companySlug,
    clientRequestId,
    nativeTool: actionRequest.nativeTool,
    signal,
    retryDelaysMs,
  });
};

export const resolveLocalTaskAttachmentUploadSession = async ({
  origin,
  token,
  companySlug,
  clientRequestId,
  nativeTool = "upload_attachment",
  signal,
  retryDelaysMs = LOCAL_ACTION_STREAM_UPLOAD_RECOVERY_DELAYS_MS,
}) => {
  const normalizedRequestId = normalizeBoundedString(
    clientRequestId,
    "clientRequestId",
    255,
  );
  if (!["upload_attachment", "upload_knowledge_base_attachment", "upload_messenger_file", "upload_import_package", "upload_public_product_feedback_image"].includes(nativeTool)) {
    throw new TrelioLocalContextError("LOCAL_ACTION_INVALID_UPLOAD_TARGET", "Unsupported attachment owner.");
  }
  const query = new URLSearchParams({ clientRequestId: normalizedRequestId });
  // Old task recovery URLs remain byte-for-byte compatible. The extra target
  // selects a separate idempotency namespace and knowledge-base OAuth scope.
  if (!["upload_attachment", "upload_import_package"].includes(nativeTool)) query.set("nativeTool", nativeTool);
  const pathname = `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}`
    + `/${nativeTool === "upload_import_package" ? "import-uploads" : "task-attachment-uploads"}/resolve?${query.toString()}`;

  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    try {
      const structuredContent = await readJson(await request(origin, token, pathname, { signal }));
      if (
        !structuredContent
        || typeof structuredContent !== "object"
        || Array.isArray(structuredContent)
      ) {
        throw new TrelioLocalContextError(
          "LOCAL_ACTION_INVALID_UPLOAD_RESULT",
          "Fippo returned an invalid task attachment recovery result.",
        );
      }
      return {
        structuredContent,
        content: [{ type: "text", text: JSON.stringify(structuredContent) }],
      };
    } catch (error) {
      const retryDelay = retryDelaysMs[attempt];
      if (
        retryDelay === undefined
        || signal?.aborted
        || !isRetryableLocalTaskAttachmentUploadError(error)
      ) {
        throw error;
      }
      const serverDelay = error instanceof TrelioApiError
        ? error.retryAfterMilliseconds
        : null;
      await delay(Math.min(5_000, Math.max(retryDelay, serverDelay ?? 0)));
    }
  }

  throw new TrelioLocalContextError(
    "LOCAL_ACTION_UPLOAD_FAILED",
    "Task attachment upload-session recovery exhausted its retry budget.",
  );
};

/**
 * PUT immutable staged bytes through a session-bound endpoint. Ambiguous
 * transport and transient server failures are safe to retry because every
 * attempt reopens the same file and the backend reserves one attachment id.
 */
export const uploadLocalTaskAttachmentStream = async ({
  origin,
  token,
  uploadSession,
  uploadFilePath,
  signal,
  retryDelaysMs = LOCAL_ACTION_STREAM_UPLOAD_RETRY_DELAYS_MS,
}) => {
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    const uploadBody = createReadStream(uploadFilePath);

    try {
      const response = await request(origin, token, uploadSession.uploadPath, {
        method: "PUT",
        headers: {
          "content-type": "application/octet-stream",
          "content-length": String(uploadSession.sizeBytes),
          "x-trelio-content-sha256": uploadSession.sha256,
        },
        body: uploadBody,
        // Node's fetch requires this flag for a streaming request body. It
        // still sends the exact Content-Length above rather than chunked JSON.
        duplex: "half",
        signal,
      });
      const structuredContent = await readJson(response);
      if (!structuredContent || typeof structuredContent !== "object" || Array.isArray(structuredContent)) {
        throw new TrelioLocalContextError(
          "LOCAL_ACTION_INVALID_UPLOAD_RESULT",
          "Fippo returned an invalid task attachment result.",
        );
      }
      // The binary endpoint is an internal HTTP data plane, not an MCP tool.
      // Rebuild the normal CallToolResult envelope before returning through the
      // local MCP facade so callers see the same shape as legacy/native upload.
      return {
        structuredContent,
        content: [{ type: "text", text: JSON.stringify(structuredContent) }],
      };
    } catch (error) {
      // A server may reject a concurrent retry from headers alone. Close that
      // attempt's reader before the delay so it cannot keep reading the local
      // snapshot while the next attempt opens a fresh descriptor.
      uploadBody.destroy();
      const retryDelay = retryDelaysMs[attempt];
      if (
        retryDelay === undefined
        || signal?.aborted
        || !isRetryableLocalTaskAttachmentUploadError(error)
      ) {
        throw error;
      }
      const serverDelay = error instanceof TrelioApiError
        ? error.retryAfterMilliseconds
        : null;
      await delay(Math.min(5_000, Math.max(retryDelay, serverDelay ?? 0)));
    } finally {
      uploadBody.destroy();
    }
  }

  throw new TrelioLocalContextError(
    "LOCAL_ACTION_UPLOAD_FAILED",
    "Task attachment upload exhausted its retry budget.",
  );
};

export const uploadLocalActionPayloads = async ({
  origin,
  token,
  companyEncryption,
  payloads,
  expectedPayloadValues = {},
  signal,
  requestPayloads = request,
}) => {
  for (let offset = 0; offset < payloads.length; offset += 100) {
    let pending = payloads.slice(offset, offset + 100);

    while (pending.length > 0) {
      try {
        await requestPayloads(
          resolveCompanyEncryptionRequestOrigin(origin, companyEncryption),
          token,
          "/api/agent-workspaces/encryption/payloads",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              companySlug: companyEncryption.runtime.company.slug,
              writerDeviceId: companyEncryption.runtime.device.id,
              payloads: pending,
            }),
            signal,
          },
        );
        break;
      } catch (error) {
        if (!(error instanceof TrelioApiError) || error.statusCode !== 409) throw error;
        // Stable registry row locators and deterministic idempotency payloads
        // can already exist after an earlier business validation error or an
        // interrupted response. The corrected request may also contain new
        // payloads, so a single atomic batch can be a mixture of exact existing
        // values and genuinely missing values. Resolve every collision locally,
        // accept it only after plaintext equivalence, then retry just the missing
        // subset. Each loop removes at least one verified existing payload; a
        // 409 without such progress remains fail-closed instead of spinning.
        const resolved = await readJson(await requestPayloads(
          resolveCompanyEncryptionRequestOrigin(origin, companyEncryption),
          token,
          "/api/agent-workspaces/encryption/payloads/resolve",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              companySlug: companyEncryption.runtime.company.slug,
              recipientDeviceId: companyEncryption.runtime.device.id,
              entityIds: pending.map((payload) => payload.entityId),
            }),
            signal,
          },
        ));
        const existingByEntity = new Map((resolved.payloads ?? []).map((payload) => [
          payload.entityId,
          payload,
        ]));
        const missing = [];
        let verifiedExistingCount = 0;

        for (const payload of pending) {
          const existing = existingByEntity.get(payload.entityId);
          if (!existing) {
            missing.push(payload);
            continue;
          }
          const expected = expectedPayloadValues[payload.entityId];
          if (!expected || existing.entityType !== payload.entityType
            || ![LOCAL_ACTION_ENTITY_TYPE,"agent_workspace.cancellation", "agent_codex.launch_folder"].includes(existing.entityType)
            || existing.entityType === "agent_workspace.cancellation"
              && Object.keys(expected).sort().join(",") !== "cancellation_reason"
            || existing.entityType === "agent_codex.launch_folder"
              && Object.keys(expected).sort().join(",") !== "folder_path") throw error;
          const opened = await decryptCompanyPayload({
            encryptedPayload: existing,
            scopePrivateKey: companyEncryption.scopePrivateEncryptionKey.privateKey,
            scopePrivateJwk: companyEncryption.scopePrivateEncryptionKey.privateJwk,
          });
          const actual = opened?.values && typeof opened.values === "object"
            ? opened.values
            : opened;
          if (!isDeepStrictEqual(actual, expected)) throw error;
          verifiedExistingCount += 1;
        }

        if (verifiedExistingCount === 0) throw error;
        pending = missing;
      }
    }
  }
};

export const uploadLocalTaskAttachmentPayloads = async ({
  retryDelaysMs = LOCAL_ACTION_STREAM_UPLOAD_RETRY_DELAYS_MS,
  ...input
}) => {
  for (
    let attempt = 0;
    attempt <= retryDelaysMs.length;
    attempt += 1
  ) {
    try {
      await uploadLocalActionPayloads(input);
      return;
    } catch (error) {
      const retryDelay = retryDelaysMs[attempt];
      if (
        retryDelay === undefined
        || input.signal?.aborted
        || !isRetryableLocalTaskAttachmentUploadError(error)
      ) {
        throw error;
      }
      const serverDelay = error instanceof TrelioApiError
        ? error.retryAfterMilliseconds
        : null;
      // Payload entity ids are deterministic for this idempotency key. If the
      // prior response was lost after commit, the next POST gets a 409 and the
      // existing payload verifier above proves plaintext equivalence.
      await delay(Math.min(5_000, Math.max(retryDelay, serverDelay ?? 0)));
    }
  }
};

const hydrateLocalActionTextContent = async ({
  item,
  origin,
  token,
  companyEncryption,
  mirror,
  documentOrigin,
  signal,
}) => {
  if (item?.type !== "text" || typeof item.text !== "string") {
    return hydrateAgentCompanyEncryptedJson({
      value: item,
      origin,
      token,
      companyEncryption,
      signal,
    });
  }
  try {
    const parsed = JSON.parse(item.text);
    const hydrated = await hydrateAgentCompanyEncryptedJson({
      value: parsed,
      origin,
      token,
      companyEncryption,
      signal,
    });
    return {
      ...item,
      text: JSON.stringify(rebuildHydratedLocalActionTaskDocuments({
        value: hydrated,
        mirror,
        origin: documentOrigin,
      })),
    };
  } catch {
    const text = await hydrateAgentCompanyEncryptedJson({
      value: item.text,
      origin,
      token,
      companyEncryption,
      signal,
    });
    return { ...item, text };
  }
};

const hydrateLocalActionResult = async ({
  rawResult,
  origin,
  token,
  companyEncryption,
  mirror,
  documentOrigin,
  signal,
}) => {
  const hydrated = rebuildHydratedLocalActionTaskDocuments({
    value: await hydrateAgentCompanyEncryptedJson({
      value: rawResult,
      origin,
      token,
      companyEncryption,
      signal,
    }),
    mirror,
    origin: documentOrigin,
  });
  if (!Array.isArray(rawResult?.content)) return hydrated;
  return {
    ...hydrated,
    content: await Promise.all(rawResult.content.map((item) => hydrateLocalActionTextContent({
      item,
      origin,
      token,
      companyEncryption,
      mirror,
      documentOrigin,
      signal,
    }))),
  };
};

const readBoundedLocalActionDownload = async (url, signal) => {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_INVALID_DOWNLOAD",
      "Encrypted attachment delivery must use HTTPS.",
    );
  }
  const response = await withTrelioCallPhase("http_headers", () => fetchBridgeBinaryUrl(parsed, { signal }));
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_DOWNLOAD_FAILED",
      `Encrypted attachment download failed with HTTP ${response.status}.`,
    );
  }
  return readBoundedResponseBuffer(response, LOCAL_ACTION_MAX_RESPONSE_BYTES, "Encrypted attachment", () =>
    new TrelioLocalContextError("LOCAL_ACTION_DOWNLOAD_TOO_LARGE", "Encrypted attachment exceeds the local MCP download limit."));
};

// The admitted action returns the selected file over the authenticated
// connection itself. Neither an ambient URL nor a JSON error body is a file.
// Check the server's mode before writing anything to the private directory.
export const openMessengerFileResponse = async ({
  response, fileId, companyEncryption, signal, materialize = materializeLocalAttachment,
}) => {
  const header = name => response.headers.get(name);
  const size = Number(header("content-length"));
  const invalid = () => new TrelioLocalContextError("LOCAL_ACTION_INVALID_DOWNLOAD", "Invalid or unavailable messenger file.");
  if (!response.ok || header("x-trelio-messenger-file-id") !== fileId
    || header("x-trelio-encrypted") !== (companyEncryption ? "1" : "0")
    || !Number.isSafeInteger(size) || size <= 0 || size > LOCAL_ACTION_MAX_STREAM_UPLOAD_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw invalid();
  }
  const bytes = await readBoundedResponseBuffer(response, size, "Messenger attachment", invalid);
  let opened;
  try {
    if (bytes.length !== size) throw invalid();
    if (companyEncryption) {
      opened = await decryptFileFromCompanyContainerBytes({
        bytes, scopePrivateKey: companyEncryption.scopePrivateEncryptionKey.privateKey,
        scopePrivateJwk: companyEncryption.scopePrivateEncryptionKey.privateJwk,
        maximumPlaintextBytes: LOCAL_ACTION_MAX_STREAM_UPLOAD_BYTES,
        validateHeader: ({ aad }) => {
          if (aad.companyId !== companyEncryption.runtime.company.id || aad.scopeId !== companyEncryption.runtime.scope.id) throw invalid();
        },
      });
    } else {
      if (!header("x-trelio-file-name")) throw invalid();
      opened = { bytes, originalName: decodeURIComponent(header("x-trelio-file-name")),
        mimeType: decodeURIComponent(header("x-trelio-file-type") || "application/octet-stream") };
    }
    const file = await materialize({ bytes: opened.bytes, originalName: opened.originalName, signal });
    return buildLocalAttachmentFileResult({ result: { structuredContent: { fileId } }, opened, file });
  } finally {
    bytes.fill(0);
    opened?.bytes.fill(0);
  }
};

export const openLocalActionAttachmentResult = async ({
  result,
  companyEncryption,
  signal,
  materialize = materializeLocalAttachment,
  // Exact native-selected binary source/header only. This trusted callback
  // never comes from tool arguments and introduces no URL/payload resolver.
  readCiphertext = null, expectedCiphertextSha256 = null, validateHeader = null, assertCurrent = null,
}) => {
  if (result?.isError || !result?.structuredContent) return result;
  const payload = result.structuredContent;
  let ciphertext;
  if (typeof readCiphertext === "function") {
    ciphertext = await readCiphertext();
  } else if (payload.delivery === "inline-base64" && typeof payload.dataBase64 === "string") {
    if (payload.dataBase64.length > 4 * Math.ceil(LOCAL_ACTION_MAX_RESPONSE_BYTES / 3)) {
      throw new TrelioLocalContextError("LOCAL_ACTION_DOWNLOAD_TOO_LARGE", "Encrypted attachment exceeds the local download limit.");
    }
    ciphertext = Buffer.from(payload.dataBase64, "base64");
  } else if (payload.delivery === "signed-url" && typeof payload.downloadUrl === "string") {
    ciphertext = await readBoundedLocalActionDownload(payload.downloadUrl, signal);
  } else {
    return result;
  }
  let opened;
  try {
    opened = await decryptFileFromCompanyContainerBytes({
      bytes: ciphertext,
      scopePrivateKey: companyEncryption.scopePrivateEncryptionKey.privateKey,
      scopePrivateJwk: companyEncryption.scopePrivateEncryptionKey.privateJwk,
      maximumPlaintextBytes: LOCAL_ACTION_MAX_RESPONSE_BYTES,
      expectedCiphertextSha256, validateHeader,
    });
    // This remains a local continuation of the same ACL-checked download.
    // Decrypted binary bytes must never expand either model-visible field.
    // A failed private write propagates without a base64/plaintext fallback.
    await assertCurrent?.();
    const file = await materialize({ bytes: opened.bytes, originalName: opened.originalName, signal });
    return buildLocalAttachmentFileResult({ result, opened, file });
  } finally {
    ciphertext.fill(0);
    opened?.bytes.fill(0);
  }
};

const uploadWorkspaceAuditPayload = async ({
  origin,
  token,
  companyEncryption,
  entityType,
  field,
  value,
  runId,
  workspaceId,
  signal,
}) => {
  const entityId = crypto.randomUUID();
  const payload=await buildLocalActionEncryptedPayload({companyEncryption,entityId,entityType,
    values:{[field]:value},source:{kind:entityType}});
  await request(
    resolveCompanyEncryptionRequestOrigin(origin, companyEncryption),
    token,
    "/api/agent-workspaces/encryption/payloads",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companySlug: companyEncryption.runtime.company.slug,
        writerDeviceId: companyEncryption.runtime.device.id,
        ...(runId ? { runId } : {}),
        ...(workspaceId ? { workspaceId } : {}),
        payloads: [payload],
      }),
      signal,
    },
  );
  return buildCompanyEncryptedTextMarker(entityId, field);
};

const resolveLocalCompanyProvider = async ({
  origin,
  companySlug,
  signal,
  requestProposalFormLabels = false,
  onProposalPresentation,
  allowCached = false,
  requirePlain = false,
  existingOnly = IS_HUMAN_SEARCH_READER || IS_PROJECTION_READER,
}) => {
  const cacheKey = companyContextSessionKey(origin, companySlug);
  // A provider retained by company alone may carry a different bridge. Both
  // managed and bound Codex invocations keep their credentials invocation-local.
  const cacheable = !nativeCodexBridge();
  if (cacheable && allowCached && !requirePlain && localCompanyProviderCache().has(cacheKey)) {
    return localCompanyProviderCache().get(cacheKey);
  }
  // Detached read preparation cannot initiate pairing or migrate credentials.
  // Missing/replaced local identity is a refusal, never a second setup flow.
  const { token, compatibility } = await withTrelioCallPhase("bridge", async () => {
    const token = existingOnly ? await readExistingBridgeSessionToken(origin, { signal })
      : await requireToken(origin, { onStatus: () => undefined, signal });
    if (!token) throw new TrelioLocalContextError("BRIDGE_SESSION_REQUIRED", "Требуется действующее подключение локального bridge.");
    return { token, compatibility: await ensureBridgeCompatibility(origin, token, { signal, requestProposalFormLabels }) };
  });
  // The per-call renderer needs presentation metadata from this exact paired
  // handshake. Never attach it to the company provider cache, encrypted
  // mirror, proposal payload, action grants or model-visible response.
  onProposalPresentation?.({
    accountLanguage: compatibility.accountLanguage,
    proposalFormLabels: requestProposalFormLabels ? compatibility.proposalFormLabels : undefined,
  });
  const routing = requirePlain || (compatibility?.encryptedDataPlane?.enabled === true
    && compatibility.encryptedDataPlane.routingVersion === 1)
    ? await resolveBridgeDataPlaneRouting({ origin, token, companySlug, signal })
    : { requestOrigin: origin };
  if (requirePlain && routing.encryptionState !== "plain") {
    // Public screenshot ingress must fail before any crypto key lookup, unlock
    // prompt or decrypted mirror is opened. A cached provider cannot bypass it.
    throw new TrelioLocalContextError("PUBLIC_FEEDBACK_IMAGE_NOT_ALLOWED", "Public screenshots require a plain source company.");
  }
  const companyEncryption = requirePlain ? null : await ensureCompanyEncryptionContext({
    origin,
    requestOrigin: routing.requestOrigin,
    token,
    company: { slug: companySlug },
  });
  if (companyEncryption) {
    // Cache only process-memory key material after a live provider check. It
    // enables every later query in this MCP process to read the encrypted
    // immutable mirror fully offline; nothing is serialized as plaintext.
    const provider = {
      token,
      companyEncryption,
      requestOrigin: resolveCompanyEncryptionRequestOrigin(origin, companyEncryption),
      companyContextCapabilities: compatibility?.companyContext ?? null,
    };
    // A managed profile/opaque token dies with ONE invocation. Persist only
    // the SAME encrypted generation, never its decrypted RAM/token/key object
    // in the interactive human's long-lived provider/session cache.
    if (cacheable) localCompanyProviderCache().set(cacheKey, provider);
    return provider;
  }
  return {
    nativeProvider: true,
    token,
    requestOrigin: origin,
    result: {
      schemaVersion: 1,
      provider: "native_trelio",
      company: { slug: companySlug },
      instruction: "Continue with the ordinary native Fippo tool for this operation.",
    },
  };
};

// Search only reads immutable revisions and current manifests. Retry transient
// gateway/service refusals within the caller's original budget. Do not replay
// ACL, validation, revision, crypto, cancellation or any write failure.
const readHumanSearchSource = async (read, signal) => {
  const pauses = [1000, 3000, 8000];
  for (const pause of pauses) {
    signal?.throwIfAborted();
    try { return await read(); }
    catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof TrelioApiError) || error.code
        || ![502, 503, 504].includes(error.statusCode) || error.retryAfterMilliseconds > 8000) throw error;
      await sleep(Math.max(pause, error.retryAfterMilliseconds ?? 0), undefined, { signal }).catch(error => {
        signal?.throwIfAborted();
        throw error;
      });
    }
  }
  signal?.throwIfAborted();
  return read();
};

const NARROW_CONTEXT_PROJECTION = new Map([
  ["list_projects", "projects"], ["list_my_tasks", "task_inventory"], ["list_project_tasks", "task_inventory"],
  ["search_tasks", "tasks"], ["search_agent_guidance", "guidance"], ["search_agent_secrets", "secrets"],
  ["list_contacts", "contacts"], ["list_registries", "registries"],
  ["list_knowledge_base_pages", "knowledge_pages"], ["list_regular_work", "regular_work"],
  ["list_workspaces", "workspaces"], ["search_meetings", "meetings"],
]);
const CONTEXT_DOMAIN_PROJECTIONS = new Map([
  ["contact", "contacts"], ["registry", "registries"], ["knowledge_page", "knowledge_pages"],
  ["regular_work", "regular_work"], ["meeting", "meetings"],
]);
const NARROW_INVENTORY_PROJECTIONS = new Set([...CONTEXT_DOMAIN_PROJECTIONS.values(), "workspaces"]);
const contextReadProjection = (nativeTool, input) => NARROW_CONTEXT_PROJECTION.get(nativeTool)
  ?? CONTEXT_DOMAIN_PROJECTIONS.get(contextDocumentLocator(nativeTool, input)?.type);


const fetchManifest = async ({ origin, token, companySlug, signal, projection }) => {
  // Old servers validate the query projection enum strictly. Negotiate newly
  // introduced domains through an ignored-on-old-server header instead: the
  // SAME response is then filtered before hydration, never a 400 retry/fallback.
  const negotiated = NARROW_INVENTORY_PROJECTIONS.has(projection);
  const suffix = projection && !negotiated ? `?projection=${encodeURIComponent(projection)}` : "";
  const manifest = await readJson(await request(origin, token,
    `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}/manifest${suffix}`, {
      signal, ...(negotiated ? { headers: { "x-trelio-context-projection": projection } }
        : projection === "task_inventory" ? { headers: { "x-trelio-task-inventory-version": "2" } }
        : !projection ? { headers: { "x-trelio-search-rules-version": "1" } } : {}),
    }));
  const expected = projection === "tasks_fence" ? "tasks" : projection;
  // Pre-projection servers ignore the known query; current legacy servers
  // ignore new domain headers. Both return the original full manifest.
  // Only an absent discriminator can use that compatibility path. A selected
  // narrow projection must never be confused with another domain or full cache.
  if (manifest?.projection !== undefined && manifest.projection !== expected)
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_MANIFEST", "Fippo returned another context projection.");
  return manifest;
};

// Old servers ignore the opt-in header and return the ordinary full manifest
// in the same response. An invalid compact reply or a refusal cannot authorize
// delivery of retained content or trigger a separate full-manifest request.
export const readFullCompanyContextGeneration = async ({ origin, token, companySlug, signal }) => {
  const value = await readJson(await request(origin, token,
    `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}/manifest`, {
      signal, headers: { "x-trelio-context-check": "generation-v1", "x-trelio-search-rules-version": "1" },
    }));
  const compact = value?.kind === "company_context_generation";
  if (typeof value?.generation !== "string" || !MIRROR_GENERATION_PATTERN.test(value.generation)
    || (compact
      ? value.schemaVersion !== 1 || Object.keys(value).length !== 3
      : value.kind !== undefined || value.provider !== "local_company_context" || value.projection !== undefined
        || value.company?.slug !== companySlug)) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_MANIFEST", "Fippo returned an invalid search generation.");
  }
  signal?.throwIfAborted();
  return { generation: value.generation };
};

const mapWithConcurrency = async (items, concurrency, mapper) => {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
};

export const hydrateChangedCompanyMirrorRecords = async ({
  records,
  load,
  hydrate,
  concurrency = 6,
}) => {
  const results = new Array(records.length);
  const changedRecords = [];
  records.forEach((record, index) => {
    if (Object.hasOwn(record, "source")) {
      changedRecords.push({ index, source: record.source });
    } else {
      results[index] = record.cached;
    }
  });
  for (
    let offset = 0;
    offset < changedRecords.length;
    offset += MIRROR_HYDRATION_RECORD_BATCH_SIZE
  ) {
    const batch = changedRecords.slice(offset, offset + MIRROR_HYDRATION_RECORD_BATCH_SIZE);
    const rawValues = await mapWithConcurrency(
      batch,
      concurrency,
      (record) => load(record.source),
    );
    // A bounded record batch lets the shared E2EE resolver collect markers
    // across many changed tasks/documents, while avoiding a second full raw
    // company copy in RAM. The hydrator additionally splits at its 250-entity
    // server boundary, so request count no longer follows task count.
    const hydratedValues = await hydrate(rawValues);
    if (!Array.isArray(hydratedValues) || hydratedValues.length !== batch.length) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_HYDRATION",
        "Fippo returned an invalid hydrated company-context batch.",
      );
    }
    batch.forEach((record, batchIndex) => {
      results[record.index] = hydratedValues[batchIndex];
    });
  }
  return results;
};

const fetchTaskProjection = async ({
  origin,
  token,
  companySlug,
  task,
  signal,
}) => readJson(await request(
    origin,
    token,
    `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}`
      + `/tasks/${encodeURIComponent(task.projectSlug)}/${task.number}`
      + `?${new URLSearchParams({ expectedRevision: task.revisionToken }).toString()}`,
    { signal },
  ));

// Оба режима чтения запрашивают одну и ту же дату или страницу истории.
// В URL уходит только структурный локатор. Расшифровывать курсор и вычислять
// границы периодов на устройстве нельзя, ими управляет календарь компании.
const appendRegularWorkSelection = (query, input) => {
  if (input.occurrenceId !== undefined) query.set("occurrenceId", normalizeUuid(input.occurrenceId, "occurrenceId"));
  if (input.historyCursor !== undefined) {
    if (input.occurrenceId !== undefined || typeof input.historyCursor !== "string" || !/^[\w-]+$/u.test(input.historyCursor)) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Use a history cursor from get_regular_work without occurrenceId.");
    }
    query.set("historyCursor", input.historyCursor);
  }
};

const fetchContextDocumentProjection = async ({
  origin,
  token,
  companySlug,
  document,
  regularWorkSelection,
  signal,
}) => {
  const query = new URLSearchParams({ expectedRevision: document.revisionToken });
  if (regularWorkSelection) appendRegularWorkSelection(query, regularWorkSelection);
  return readJson(await request(
    origin,
    token,
    `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}`
      + `/documents/${encodeURIComponent(document.type)}/${encodeURIComponent(document.id)}`
      + `?${query.toString()}`,
    { signal },
  ));
};

const getMirrorDetailCache = (mirror) => {
  const cached = mirrorDetailCache.get(mirror);
  if (cached) return cached;
  const created = {
    tasks: new Map(),
    contextDocuments: new Map(),
    registryRowLocators: new Map(),
  };
  mirrorDetailCache.set(mirror, created);
  return created;
};

const readRegistryRowLocators = (rawDocument) => Object.fromEntries(
  (rawDocument?.payload?.rows ?? []).flatMap((row) => (
    row?.id
    && typeof row.rowKey === "string"
    && /^~e1:[0-9a-f-]{36}:row_key~$/u.test(row.rowKey)
      ? [[row.id, row.rowKey]]
      : []
  )),
);

const hydrateMirrorTaskDetails = async ({
  mirror,
  taskIds,
  origin,
  token,
  companyEncryption,
  signal,
}) => {
  const selectedIds = new Set(taskIds);
  const selected = (mirror.tasks ?? []).filter((task) => selectedIds.has(task.id));
  const cache = getMirrorDetailCache(mirror);
  const missing = selected.filter((task) => !cache.tasks.has(task.id));
  if (missing.length > 0) {
    const rawValues = await mapWithConcurrency(missing, 4, (task) => fetchTaskProjection({
      origin,
      token,
      companySlug: mirror.company.slug,
      task,
      signal,
    }));
    const hydratedValues = await hydrateAgentCompanyEncryptedJson({
      value: rawValues,
      origin,
      token,
      companyEncryption,
      signal,
    });
    missing.forEach((task, index) => {
      const hydrated = hydratedValues[index];
      cache.tasks.set(task.id, {
        ...hydrated.task,
        connections: hydrated.connections ?? {},
        relatedWorkspaces: hydrated.relatedWorkspaces ?? [],
      });
    });
  }
  return {
    ...mirror,
    tasks: (mirror.tasks ?? []).map((task) => (
      cache.tasks.has(task.id) ? { ...task, payload: cache.tasks.get(task.id) } : task
    )),
  };
};

const hydrateMirrorContextDetails = async ({
  mirror,
  documentIds,
  origin,
  token,
  companyEncryption,
  signal,
}) => {
  const selectedIds = new Set(documentIds);
  const selected = (mirror.contextDocuments ?? []).filter((document) => selectedIds.has(document.id));
  const cache = getMirrorDetailCache(mirror);
  const missing = selected.filter((document) => !cache.contextDocuments.has(document.id));
  if (missing.length > 0) {
    const rawValues = await mapWithConcurrency(missing, 4, (document) => fetchContextDocumentProjection({
      origin,
      token,
      companySlug: mirror.company.slug,
      document,
      signal,
    }));
    rawValues.forEach((value) => {
      if (value?.document?.type === "registry") {
        cache.registryRowLocators.set(
          value.document.id,
          readRegistryRowLocators(value.document),
        );
      }
    });
    const hydratedValues = await hydrateAgentCompanyEncryptedJson({
      value: rawValues,
      origin,
      token,
      companyEncryption,
      signal,
    });
    missing.forEach((document, index) => {
      cache.contextDocuments.set(document.id, hydratedValues[index].document);
    });
  }
  return {
    ...mirror,
    contextDocuments: (mirror.contextDocuments ?? []).map((document) => (
      cache.contextDocuments.get(document.id) ?? document
    )),
    registryRowLocators: {
      ...(mirror.registryRowLocators ?? {}),
      ...Object.fromEntries(cache.registryRowLocators),
    },
  };
};

const buildWorkspaceRecord = async ({
  origin,
  token,
  companyEncryption,
  workspace,
  previousWorkspace,
  signal,
  searchCache,
  readSource,
  onHydrationProgress,
}) => {
  const binding = { workspaceId: workspace.id, acceptedHead: workspace.acceptedHead };
  const cached = await searchCache?.readWorkspace?.(binding);
  if (cached !== null && cached !== undefined) return { ...workspace, documents: cached };
  const includeSearchFileInventory = typeof token === "string" && token.startsWith("twb_");
  const documents = await readEncryptedWorkspaceSearchDocuments({
    origin,
    token,
    companyEncryption,
    workspaceId: workspace.id,
    acceptedHead: workspace.acceptedHead,
    previousWorkspace,
    includeSearchFileInventory,
    signal,
    searchCache,
    readSource,
    onHydrationProgress,
  });
  signal?.throwIfAborted();
  // Persist only after ALL started readers settled and the entire accepted
  // head passed its normal ACL/manifest/AAD/digest checks. A cancelled or failed
  // Workspace cannot leave a completion marker. A later process must first
  // obtain a fresh company manifest; final publication still validates its
  // generation, including revocation/deletion/head changes during this read.
  await searchCache?.writeWorkspace?.(binding, documents);
  return { ...workspace, documents };
};

const buildMirror = async ({
  origin,
  requestOrigin,
  token,
  companyEncryption,
  rawManifest,
  previous,
  signal,
  searchCache,
  readSource,
  onHydrationProgress,
  taskSearchOnly = false,
}) => {
  if (
    ![1, 2].includes(rawManifest?.schemaVersion)
    || rawManifest.provider !== "local_company_context"
    || rawManifest.company?.id !== companyEncryption.runtime.company.id
    || rawManifest.company?.slug !== companyEncryption.runtime.company.slug
    || !MIRROR_GENERATION_PATTERN.test(String(rawManifest.generation || ""))
    || !Array.isArray(rawManifest.tasks)
    || !Array.isArray(rawManifest.acceptedWorkspaces)
    || !Array.isArray(rawManifest.contextDocuments)
    || (rawManifest.taskInventoryVersion !== undefined &&
      (rawManifest.schemaVersion !== 2 || rawManifest.projection !== "task_inventory"
        || ![1, 2].includes(rawManifest.taskInventoryVersion)
        || rawManifest.tasks.some(task => typeof task?.isArchived !== "boolean"
          || (task.dueAt !== null && typeof task.dueAt !== "string")
          || !Number.isInteger(task.urgency)
          || typeof task.status?.code !== "string"
          || typeof task.status?.kind !== "string" || typeof task.status?.stopDeadlineTracking !== "boolean"
          || !Array.isArray(task.assignees) || !Array.isArray(task.participants) || !Array.isArray(task.controls)
          || (rawManifest.taskInventoryVersion === 2 && (typeof task.status.name !== "string"
            || typeof task.descriptionPlainText !== "string" || !Object.hasOwn(task, "createdBy"))))))
    || (rawManifest.contextInventoryVersion === 1 && ["contacts", "registries", "workspaces"].includes(rawManifest.projection)
      && (typeof rawManifest.inventoryAccess?.company !== "boolean" || !Array.isArray(rawManifest.inventoryAccess?.projectIds)
        || rawManifest.inventoryAccess.projectIds.some(id => !UUID_PATTERN.test(id))))
    || (rawManifest.contextInventoryVersion !== undefined &&
      (rawManifest.schemaVersion !== 2 || rawManifest.contextInventoryVersion !== 1
        || !NARROW_INVENTORY_PROJECTIONS.has(rawManifest.projection)
        || rawManifest.contextDocuments.some(document => {
          const payload = document?.payload;
          const key = document?.type === "knowledge_page" ? "page" : document?.type === "regular_work" ? "catalogSummary" : document?.type;
          return !payload || typeof payload !== "object" || Array.isArray(payload)
            || !payload[key] || typeof payload[key] !== "object" || Array.isArray(payload[key]);
        })))
    // Schema 2 deliberately makes the backend projection authoritative. An
    // absent array must therefore fail closed instead of silently producing an
    // empty encrypted-company search index.
    || (rawManifest.schemaVersion === 2 && !Array.isArray(rawManifest.searchDocuments))
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_MANIFEST",
      "Fippo returned an invalid local company-context manifest.",
    );
  }
  if ((rawManifest.tasks?.length ?? 0) > MAX_CONTEXT_TASKS) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_TOO_LARGE",
      `The company context contains more than ${MAX_CONTEXT_TASKS} accessible tasks.`,
    );
  }
  if ((rawManifest.acceptedWorkspaces?.length ?? 0) > MAX_CONTEXT_WORKSPACES) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_TOO_LARGE",
      `The company context contains more than ${MAX_CONTEXT_WORKSPACES} accepted Workspaces.`,
    );
  }
  if ((rawManifest.contextDocuments?.length ?? 0) > MAX_CONTEXT_DOCUMENTS) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_TOO_LARGE",
      `The company context contains more than ${MAX_CONTEXT_DOCUMENTS} first-class documents.`,
    );
  }
  if ((rawManifest.searchDocuments?.length ?? 0) > (
    MAX_CONTEXT_TASKS + MAX_CONTEXT_WORKSPACES + MAX_CONTEXT_DOCUMENTS + 10_000
  )) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_TOO_LARGE",
      "The company context contains too many backend search projections.",
    );
  }

  // Keep independently revisioned domain documents outside the eager pass.
  // Their unchanged ciphertext markers can reuse the previous encrypted
  // generation without another decrypt/resolve cycle.
  const manifest = await hydrateAgentCompanyEncryptedJson({
    value: inheritAgentCompanyEncryptedSnapshot(rawManifest,
      { ...rawManifest, contextDocuments: [], searchDocuments: [],
        ...(taskSearchOnly ? { acceptedWorkspaces: [], workspaces: [], agentSkills: null, agentProcedures: [] } : {}) }),
    origin: requestOrigin,
    token,
    companyEncryption,
    signal,
  });
  const usesBackendSearchProjections = rawManifest.schemaVersion === 2;
  let tasks;
  if (usesBackendSearchProjections) {
    tasks = (manifest.tasks ?? []).map((task) => ({
      id: task.id,
      projectId: task.projectId,
      projectSlug: task.projectSlug,
      number: task.number,
      revisionToken: task.revisionToken,
      title: task.title,
      ...(manifest.taskInventoryVersion ? { taskListEntry: task } : {}),
      payload: null,
    }));
  } else {
    const previousTasks = new Map((previous?.tasks ?? []).map((task) => [task.id, task]));
    const taskRecords = (manifest.tasks ?? []).map((task) => {
      const cached = previousTasks.get(task.id);
      return cached?.revisionToken === task.revisionToken
        ? { task, cached }
        : { task, source: task };
    });
    const hydratedTaskRecords = await hydrateChangedCompanyMirrorRecords({
      records: taskRecords,
      load: (task) => fetchTaskProjection({
        origin: requestOrigin,
        token,
        companySlug: manifest.company.slug,
        task,
        signal,
      }),
      hydrate: (value) => hydrateAgentCompanyEncryptedJson({
        value,
        origin: requestOrigin,
        token,
        companyEncryption,
        signal,
      }),
    });
    tasks = taskRecords.map((record, index) => {
      if (record.cached) return record.cached;
      return {
        id: record.task.id,
        projectId: record.task.projectId,
        projectSlug: record.task.projectSlug,
        number: record.task.number,
        revisionToken: record.task.revisionToken,
        payload: {
          ...hydratedTaskRecords[index].task,
          connections: hydratedTaskRecords[index].connections ?? {},
          relatedWorkspaces: hydratedTaskRecords[index].relatedWorkspaces ?? [],
        },
      };
    });
  }
  const previousWorkspaces = new Map(
    (previous?.workspaces ?? []).map((workspace) => [workspace.id, workspace]),
  );
  // Bundle opening is intentionally serial. It bounds disk/CPU pressure and
  // leaves Run/workspace locks untouched; only this short per-company mirror
  // writer is exclusive, while independent Agent Runs remain concurrent.
  const workspaces = [];
  for (const workspace of manifest.acceptedWorkspaces ?? []) {
    const cached = previousWorkspaces.get(workspace.id);
    workspaces.push(cached?.acceptedHead === workspace.acceptedHead
      // Even at the same head, routing and Workspace metadata come from the
      // current manifest. Only the accepted file records may be reused.
      ? { ...workspace, documents: cached.documents }
      : await buildWorkspaceRecord({
          origin: requestOrigin,
          token,
          companyEncryption,
          workspace,
          previousWorkspace: cached,
          signal,
          searchCache,
          readSource,
          onHydrationProgress,
        }));
    // A complete Workspace is progress even if it contains only names or was
    // restored from a verified encrypted checkpoint. Failed reads never count.
    onHydrationProgress?.();
  }
  const previousContextDocuments = new Map(
    (previous?.contextDocuments ?? []).map((document) => [document.id, document]),
  );
  const contextDocumentRecords = (taskSearchOnly ? [] : rawManifest.contextDocuments ?? []).map((document) => {
    const cached = previousContextDocuments.get(document.id);
    return cached?.revisionToken === document.revisionToken
      ? { cached }
      : { source: inheritAgentCompanyEncryptedSnapshot(rawManifest, usesBackendSearchProjections && rawManifest.contextInventoryVersion !== 1 ? {
          id: document.id,
          type: document.type,
          title: document.title,
          revisionToken: document.revisionToken,
          projectId: document.projectId ?? null,
          projectSlug: document.projectSlug ?? null,
        } : document) };
  });
  let contextDocuments = await hydrateChangedCompanyMirrorRecords({
    records: contextDocumentRecords,
    load: async (document) => document,
    hydrate: (value) => hydrateAgentCompanyEncryptedJson({
      value,
      origin: requestOrigin,
      token,
      companyEncryption,
      signal,
    }),
  });
  if (rawManifest.contextInventoryVersion === 1) {
    contextDocuments = contextDocuments.map(document => {
      if (document.type !== "knowledge_page") return document;
      const { bodyPlainText, ...page } = document.payload.page;
      // The encrypted index carries a marker for the body. Truncating that
      // marker on the server is not truncating its eventual plaintext. Derive
      // exactly the native preview AFTER hydration and omit the full body from
      // this inventory result, including its ordinary list matching corpus.
      return { ...document, payload: { ...document.payload,
        page: { ...page, previewText: buildContextPageListPreview(bodyPlainText) },
      } };
    });
  }
  let searchDocuments;
  if (usesBackendSearchProjections) {
    const previousSearchDocuments = new Map(
      (previous?.searchDocuments ?? []).map((document) => [document.cacheKey ?? document.id, document]),
    );
    const searchDocumentRecords = (rawManifest.searchDocuments ?? [])
      .filter(document => !taskSearchOnly || document.type === "task").map((document) => {
      const cached = previousSearchDocuments.get(document.cacheKey ?? document.id);
      return cached?.revisionToken === document.revisionToken
        ? { cached }
        : { source: inheritAgentCompanyEncryptedSnapshot(rawManifest, document) };
    });
    searchDocuments = await hydrateChangedCompanyMirrorRecords({
      records: searchDocumentRecords,
      load: async (document) => document,
      hydrate: (value) => hydrateAgentCompanyEncryptedJson({
        value,
        origin: requestOrigin,
        token,
        companyEncryption,
        signal,
      }),
    });
  }
  const registryRowLocators = taskSearchOnly || usesBackendSearchProjections ? {} : Object.fromEntries(
    (rawManifest.contextDocuments ?? [])
      .filter((document) => document?.type === "registry")
      .map((document) => [
        document.id,
        Object.fromEntries((document.payload?.rows ?? []).flatMap((row) => (
          row?.id
          && typeof row.rowKey === "string"
          && /^~e1:[0-9a-f-]{36}:row_key~$/u.test(row.rowKey)
            ? [[row.id, row.rowKey]]
            : []
        ))),
      ]),
  );

  return {
    schemaVersion: MIRROR_SCHEMA_VERSION,
    serverGeneration: manifest.generation,
    createdAt: new Date().toISOString(),
    origin,
    company: manifest.company,
    viewer: manifest.viewer,
    viewerGroupIds: manifest.viewerGroupIds ?? [],
    ...(manifest.contextInventoryVersion !== undefined ? { contextInventoryVersion: manifest.contextInventoryVersion } : {}),
    ...(manifest.regularWorkCatalog !== undefined ? { regularWorkCatalog: manifest.regularWorkCatalog } : {}),
    ...(manifest.inventoryAccess !== undefined ? { inventoryAccess: manifest.inventoryAccess } : {}),
    projects: manifest.projects ?? [],
    // Named company/project workspaces are metadata records. Accepted Git
    // bundles remain in `workspaces` below so existing materialization code can
    // keep a compact, content-oriented shape without conflating the two lists.
    workspaceEntries: manifest.workspaces ?? [],
    contextDocuments,
    // Backend owns the domain field selection. The host persists only the
    // hydrated generic projection and reuses unchanged records by exact
    // revision token across encrypted generations.
    searchDocuments,
    registryRowLocators,
    instructions: manifest.instructions,
    agentSkills: manifest.agentSkills ?? null,
    // Only exact published revisions are present in the server manifest.
    // Drafts and discussion never enter the searchable local authority store.
    agentProcedures: manifest.agentProcedures ?? [],
    ...(Array.isArray(manifest.agentSearchRules) ? { agentSearchRules: manifest.agentSearchRules } : {}),
    tasks,
    workspaces,
  };
};

export const syncCompanyContextMirror = async ({
  origin,
  token,
  companyEncryption,
  requireFresh = false,
  readOnlyOnContention = IS_HUMAN_SEARCH_READER,
  signal,
  onProgress = () => {},
}) => {
  const companySlug = companyEncryption.runtime.company.slug;
  const requestOrigin = resolveCompanyEncryptionRequestOrigin(origin, companyEncryption);
  const readSource = readOnlyOnContention ? read => readHumanSearchSource(read, signal) : read => read();
  const readManifest = () => readSource(() => fetchManifest({ origin: requestOrigin, token, companySlug, signal }));
  // The closing fence compares the same full generation as the initial
  // manifest, but a human search does not need the projection a second time.
  const readFence = IS_HUMAN_SEARCH_READER
    ? () => readSource(() => readFullCompanyContextGeneration({ origin: requestOrigin, token, companySlug, signal }))
    : readManifest;
  let lastProgress = -Infinity;
  const onHydrationProgress = readOnlyOnContention ? () => {
    // IPC progress is structural and rate-bounded. It contains no source names,
    // identifiers, file counts, bytes or query, including on a cache-only build.
    const now = performance.now();
    if (now - lastProgress < 1000) return;
    lastProgress = now;
    onProgress("hydration_progress");
  } : undefined;
  const paths = resolveMirrorPaths({
    origin,
    companyId: companyEncryption.runtime.company.id,
  });
  onProgress("mirror_read");
  let previous = await readMirrorGeneration({ paths, companyEncryption }, signal);
  const legacySeed = previous ? null : await readLegacyWorkspaceSeed(paths, companyEncryption, signal);
  onProgress("mirror_wait");
  // Ordinary detail reads can use their own complete immutable generation.
  // A compatible seed only permits an isolated fresh search to skip the wait.
  const canSkipWait = Boolean(previous && !requireFresh || readOnlyOnContention && legacySeed);
  // Existing roots are validated only after the atomic claim. On Windows
  // hardening an already contended root can race the other owner's ACL check.
  const rootExists = await fs.lstat(paths.root).then(() => true, error => {
    if (error.code === "ENOENT") return false;
    throw error;
  });
  if (!rootExists) await ensurePrivateDirectory(paths.root);
  const written = await withCompanyMirrorWriterLock(paths.root, async () => {
    // A sibling might have published since the optimistic read. Under writer
    // ownership always validate the current pointer again before reusing it.
    previous = await readMirrorGeneration({ paths, companyEncryption, previous }, signal);
    let searchCache;
    const result = await buildStableCompanyMirror({
      onProgress,
      previous: previous ?? legacySeed,
      readManifest,
      readFence,
      buildCandidate: async (rawManifest, reusable) => buildMirror({
        origin, requestOrigin, token, companyEncryption, rawManifest, readSource, onHydrationProgress,
        // Scan the scratchpad only when the fresh generation actually changed.
        previous: reusable, signal, searchCache:searchCache??=await createEncryptedSearchFileCache({paths,origin,companyEncryption}),
      }),
      publish: mirror => publishMirrorGeneration({ paths, companyEncryption, mirror }),
    });
    if (!result.changed) await pruneMirrorSchema(paths.root).catch(() => undefined);
    return { ...result, paths };
  }, { signal, waitMs: canSkipWait ? 0 : requireFresh && previous
    ? MIRROR_STALE_READ_REFRESH_WAIT_MS : MIRROR_FIRST_SYNC_WAIT_MS });
  if (written?.skipped !== "busy") return written;
  if (!canSkipWait) throw new TrelioLocalContextError(
    "LOCAL_CONTEXT_SYNC_BUSY", "Another local process is still publishing this company context mirror.",
  );
  if (!readOnlyOnContention) return { mirror: previous, changed: false, syncInProgress: true, paths };

  // A busy writer keeps sole ownership of the pointer and encrypted scratchpad.
  // The isolated reader builds a complete fresh in-memory candidate, retaining
  // the same manifest and accepted-head fences without touching writer state.
  const result = await buildStableCompanyMirror({
    onProgress, previous: previous ?? legacySeed, readManifest, readFence,
    buildCandidate: (rawManifest, reusable) => buildMirror({
      origin, requestOrigin, token, companyEncryption, rawManifest, previous: reusable, signal,
      readSource, onHydrationProgress,
    }),
    publish: async mirror => withMirrorGeneration(mirror),
  });
  return { ...result, syncInProgress: true, readOnlySnapshot: true, paths };
};

const collectText = (value, output = []) => {
  if (typeof value === "string") {
    if (value.trim()) output.push(value);
  } else if (typeof value === "number" || typeof value === "boolean") {
    // PostgreSQL indexes scalar custom-field and registry values through their
    // textual projection. Preserve the same searchable evidence locally.
    output.push(String(value));
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectText(item, output));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((item) => collectText(item, output));
  }
  return output;
};

const normalizeSearchText = normalizeContextSearchText;

const buildSearchField = (source, value, options = {}) => {
  const text = typeof value === "string" ? value : collectText(value).join("\n");
  const compactText = text.trim();
  if (!compactText) return null;

  return {
    source,
    text: compactText,
    previewText: String(options.previewText ?? compactText),
    allowQueryContainsField: options.allowQueryContainsField === true,
    ...(options.publicPath ? { publicPath: String(options.publicPath) } : {}),
  };
};

const compactSearchFields = (fields) => fields.filter(Boolean);

const buildTaskSearchFields = (taskPayload, taskNumber = null) => {
  const task = taskPayload?.task ?? taskPayload ?? {};
  const customFields = Array.isArray(task.customFields?.fields)
    ? task.customFields.fields
    : Array.isArray(task.customFields)
      ? task.customFields
      : [];
  const comments = Array.isArray(task.comments)
    ? task.comments.filter((comment) => comment?.kind === "manual")
    : [];
  const checklists = Array.isArray(task.checklists) ? task.checklists : [];
  const controls = Array.isArray(task.controls) ? task.controls : [];
  const attachments = Array.isArray(task.attachments) ? task.attachments : [];

  // Rich-text JSON and its plain-text projection carry the same prose.  The
  // mirror retains the canonical JSON for an exact fetch, while the ephemeral
  // index uses exactly the native task-search corpus. Statuses and people stay
  // fetchable but cannot create local-only candidates; controls enter only via
  // the active, viewer-visible projection already enforced by the task read.
  return compactSearchFields([
    buildSearchField("task-number", taskNumber === null ? "" : String(taskNumber)),
    buildSearchField("task-title", task.title),
    buildSearchField("task-description", task.descriptionPlainText ?? task.description),
    ...checklists.flatMap((checklist) => [
      buildSearchField("task-checklist", checklist?.title),
      ...(checklist?.items ?? []).map((item) => buildSearchField(
        "task-checklist",
        item?.content,
        { previewText: [checklist?.title, item?.content].filter(Boolean).join(": ") },
      )),
    ]),
    ...controls.map((control) => buildSearchField("task-control", control?.note)),
    ...customFields.map((field) => buildSearchField(
      "task-custom-field",
      [field?.name, field?.value],
      { previewText: `Поле «${String(field?.name ?? "")}»: ${collectText(field?.value).join(", ")}` },
    )),
    ...attachments
      .filter((attachment) => attachment?.isArchived !== true && attachment?.state !== "archived")
      .map((attachment) => buildSearchField("task-attachment", attachment?.originalName)),
    ...comments.map((comment) => buildSearchField("task-comment", comment?.bodyPlainText)),
  ]);
};

const buildTaskSearchText = (taskPayload) => buildTaskSearchFields(taskPayload)
  .map((field) => field.text)
  .join("\n");

const buildRegistrySearchPayload = (payload) => {
  const registry = payload?.registry ?? {};
  const ordinaryColumns = (registry.columns ?? []).filter((column) => (
    column?.isTechnical !== true
  ));
  const searchableValueKeys = new Set(
    ordinaryColumns
      // Native registry discovery deliberately does not index opaque file
      // coordinates or registry UUID references as human prose.
      .filter((column) => column?.type !== "document" && column?.type !== "registry_ref")
      .map((column) => column?.key)
      .filter((key) => typeof key === "string" && key),
  );

  // get_registry keeps immutable events, comments, ACL helpers and archived
  // rows in the encrypted mirror so explicit management reads remain complete.
  // Ordinary relevance search must instead mirror the native discovery
  // surface exactly: active non-technical rows plus public definition fields.
  // Building an allowlisted projection is important here. Merely replacing
  // payload.rows still leaves an archived value inside history.before/after.
  return {
    registry: {
      slug: registry.slug,
      title: registry.title,
      description: registry.description,
      searchTerms: registry.searchTerms,
      columns: ordinaryColumns.map((column) => ({ key: column?.key, label: column?.label })),
    },
    rows: (payload?.rows ?? [])
      .filter((row) => !row?.isArchived && row?.isTechnical !== true)
      .map((row) => ({
        rowKey: row?.rowKey,
        note: row?.note,
        values: Object.fromEntries(
          Object.entries(row?.values ?? {}).filter(([key, value]) => (
            searchableValueKeys.has(key)
            && ["string", "number", "boolean"].includes(typeof value)
          )),
        ),
      })),
  };
};

const buildRegistrySearchFields = (payload) => {
  const searchable = buildRegistrySearchPayload(payload);
  const registry = searchable.registry ?? {};
  const fields = [
    buildSearchField(
      "registry-title",
      registry.title,
    ),
    buildSearchField(
      "registry-title",
      registry.slug,
      { previewText: registry.title },
    ),
    ...(registry.searchTerms ?? []).map((term) => buildSearchField(
      "registry-search-term",
      term,
      { allowQueryContainsField: true },
    )),
    buildSearchField("registry-description", registry.description),
    ...(registry.columns ?? []).map((column) => buildSearchField("registry-column", column?.label)),
  ];

  for (const row of searchable.rows ?? []) {
    fields.push(buildSearchField("registry-row-key", row?.rowKey));
    fields.push(buildSearchField(
      "registry-row-note",
      row?.note,
      { previewText: `${row?.rowKey ?? ""} · ${row?.note ?? ""}` },
    ));
    for (const [key, value] of Object.entries(row?.values ?? {})) {
      const columnLabel = (registry.columns ?? []).find((column) => column?.key === key)?.label ?? key;
      fields.push(buildSearchField(
        "registry-row-value",
        String(value),
        { previewText: `${row?.rowKey ?? ""} · ${columnLabel}: ${String(value)}` },
      ));
    }
  }

  return compactSearchFields(fields);
};

const buildContactSearchFields = (payload) => {
  const contact = payload?.contact ?? {};

  return compactSearchFields([
    buildSearchField("contact-name", contact.displayName),
    ...(contact.aliases ?? []).map((alias) => buildSearchField("contact-alias", alias)),
    ...(contact.tags ?? []).map((tag) => buildSearchField("contact-tag", tag)),
    buildSearchField("contact-detail", [contact.person, contact.organization]),
    buildSearchField("contact-description", contact.descriptionPlainText),
    ...(contact.channels ?? []).map((channel) => buildSearchField(
      "contact-channel",
      [channel?.label, channel?.value, channel?.source],
      { previewText: [channel?.label, channel?.value].filter(Boolean).join(" · ") },
    )),
    ...(contact.identifiers ?? []).map((identifier) => buildSearchField(
      "contact-identifier",
      [identifier?.label, identifier?.value, identifier?.kind],
      { previewText: [identifier?.label, identifier?.value].filter(Boolean).join(" · ") },
    )),
  ]);
};

const buildKnowledgePageSearchFields = (payload) => {
  const page = payload?.page ?? {};
  return compactSearchFields([
    buildSearchField("knowledge-page-title", page.title),
    buildSearchField("knowledge-page-title", page.slug, { previewText: page.title }),
    buildSearchField("knowledge-page-body", page.bodyPlainText),
  ]);
};

const buildMeetingSearchFields = (payload) => {
  const meeting = payload?.meeting ?? {};
  return compactSearchFields([
    buildSearchField("meeting-title", meeting.title),
    buildSearchField("meeting", payload?.result?.resultMarkdown),
    ...(payload?.sources ?? []).map((source) => buildSearchField("meeting", source?.contentText)),
  ]);
};

const buildRegularWorkSearchFields = (contextDocument) => {
  const payload = contextDocument.payload ?? {};
  const projection = contextDocument.searchProjection ?? {};
  const set = projection.set ?? payload.set ?? {};
  const setPath = String(set.publicPath ?? payload.set?.publicPath ?? "");
  const items = Array.isArray(projection.items)
    ? projection.items
    : (payload.items ?? []).filter((item) => item?.state === "active");
  const comments = Array.isArray(projection.comments)
    ? projection.comments
    : (payload.comments ?? []).filter((comment) => comment?.type === "manual");
  const attachments = Array.isArray(projection.attachments)
    ? projection.attachments
    : comments.flatMap((comment) => comment?.attachments ?? []);
  const commentPath = (commentId, occurrenceId) => {
    if (!setPath) return setPath;
    // An occurrence discussion is a first-class dated thread. Preserve the
    // structural UUID in the local index so a search hit opens that exact
    // check instead of collapsing back to the parent set discussion.
    const discussionPath = occurrenceId
      ? `${setPath}checks/${encodeURIComponent(occurrenceId)}/`
      : setPath;
    return commentId
      ? `${discussionPath}#regular-work-comment-${encodeURIComponent(commentId)}`
      : discussionPath;
  };

  // A search result represents the set, never an individual discussion row.
  // The winning field still carries the exact comment anchor so an agent can
  // open the evidence it selected. System events are absent from the explicit
  // projection and rejected again in the legacy-payload fallback above.
  return compactSearchFields([
    buildSearchField("regular-work-title", set.title, { publicPath: setPath }),
    ...items.map((item) => buildSearchField(
      "regular-work-item",
      item?.title,
      { publicPath: setPath },
    )),
    buildSearchField("regular-work-description", set.description, { publicPath: setPath }),
    ...comments.map((comment) => buildSearchField(
      "regular-work-comment",
      comment?.bodyPlainText,
      { publicPath: commentPath(comment?.id, comment?.occurrenceId) },
    )),
    ...attachments.map((attachment) => buildSearchField(
      "regular-work-attachment",
      attachment?.originalName,
      { publicPath: commentPath(attachment?.commentId, attachment?.occurrenceId) },
    )),
  ]);
};

const buildContextDocumentSearchFields = (contextDocument) => {
  if (contextDocument.type === "registry") {
    return buildRegistrySearchFields(contextDocument.payload);
  }
  if (contextDocument.type === "contact") {
    return buildContactSearchFields(contextDocument.payload);
  }
  if (contextDocument.type === "knowledge_page") {
    return buildKnowledgePageSearchFields(contextDocument.payload);
  }
  if (contextDocument.type === "regular_work") {
    return buildRegularWorkSearchFields(contextDocument);
  }
  return buildMeetingSearchFields(contextDocument.payload);
};

const buildContextDocumentStableKey = (mirror, contextDocument, resultType) => {
  const entity = contextDocument.payload?.[
    contextDocument.type === "knowledge_page" ? "page" : contextDocument.type
  ] ?? {};
  const identity = resultType === "registry"
    ? `${contextDocument.projectSlug ?? ""}/${entity.slug ?? contextDocument.id}`
    : resultType === "knowledge-page"
      ? entity.slug ?? contextDocument.id
      : contextDocument.id;

  return `${mirror.company.slug}/${identity}/${resultType}`;
};

const buildContextDocumentReferenceValues = (contextDocument) => {
  const entity = contextDocument.payload?.[
    contextDocument.type === "knowledge_page" ? "page" : contextDocument.type
  ] ?? {};

  return [
    contextDocument.id,
    entity.id,
    entity.slug,
    ...(entity.slugAliases ?? []),
    entity.publicPath,
  ].filter(Boolean).map(String);
};

const buildWorkspaceFileSearchDocuments = (mirror) => {
  const documents = [];
  const workspaceEntryById = new Map(
    (mirror.workspaceEntries ?? []).map((workspace) => [workspace.id, workspace]),
  );
  const projectedTaskTitleById = new Map(
    (mirror.searchDocuments ?? [])
      .filter((document) => document?.type === "task" && document?.metadata?.taskId)
      .map((document) => [document.metadata.taskId, collectText(document.title).join("")]),
  );
  for (const workspace of mirror.workspaces ?? []) {
    const workspaceEntry = workspaceEntryById.get(workspace.id);
    const workspaceState = workspaceEntry?.state ?? null;
    if (workspaceState === "deleted") continue;
    for (const file of workspace.documents ?? []) {
      const documentId = `workspace-file:${encodeURIComponent(workspace.id)}`
        + `:${encodeURIComponent(workspace.acceptedHead)}`
        + `:${encodeURIComponent(file.path)}`;
      const fields = compactSearchFields([
        { ...buildSearchField("workspace-file", `${file.name}\n${file.path}\n${file.text ?? ""}`), chunks: file.chunks ?? [] },
      ]);
      documents.push({
        id: documentId,
        type: "workspace_file",
        title: workspaceState === "archived" ? `[Архив] ${file.name}` : file.name,
        stableKey: [
          mirror.company.slug,
          workspace.id,
          workspace.acceptedHead,
          file.path,
          "workspace-file",
        ].join("/"),
        referenceValues: [workspace.id, file.path, file.name],
        fields,
        scopePrefix: [
          mirror.company.name,
          (mirror.projects ?? []).find((project) => project.id === workspace.projectId)?.name,
          workspaceEntry?.title,
          workspaceEntry?.description,
          projectedTaskTitleById.get(workspace.taskId)
            ?? (mirror.tasks ?? []).find((task) => task.id === workspace.taskId)?.payload?.task?.title,
        ].filter(Boolean).join("\n"),
        text: fields.map((field) => field.text).join("\n"),
        metadata: {
          workspaceId: workspace.id,
          workspaceState,
          workspaceHead: workspace.acceptedHead,
          scopeType: workspace.scopeType,
          scopeKey: workspace.scopeKey,
          taskId: workspace.taskId ?? null,
          path: file.path,
          sizeBytes: file.sizeBytes,
          contentType: file.contentType ?? "application/octet-stream",
          searchCoverage: file.searchCoverage ?? null,
        },
      });
    }
  }
  return documents;
};

const buildSearchDocuments = (mirror) => {
  const documents = [];
  for (const project of mirror.projects ?? []) {
    const fields = compactSearchFields([
      buildSearchField("project", project.name),
      buildSearchField("project", project.slug),
    ]);
    documents.push({
      id: `project:${mirror.company.slug}/${project.slug}`,
      type: "project",
      title: String(project.name || project.slug),
      stableKey: `${mirror.company.slug}/${project.slug}/project`,
      referenceValues: [
        project.id,
        project.slug,
        ...(project.slugAliases ?? []),
        project.publicPath,
      ].filter(Boolean),
      fields,
      text: fields.map((field) => field.text).join("\n"),
      metadata: { projectId: project.id, projectSlug: project.slug },
    });
  }
  for (const task of mirror.tasks ?? []) {
    const taskPayload = task.payload?.task ?? task.payload;
    const fields = buildTaskSearchFields(taskPayload, task.number);
    documents.push({
      id: `task:${mirror.company.slug}/${task.projectSlug}/${task.number}`,
      type: "task",
      title: String(taskPayload?.title || `Task ${task.number}`),
      stableKey: `${mirror.company.slug}/${task.projectSlug}/${task.number}/task`,
      referenceValues: [
        task.id,
        task.number,
        `#${task.number}`,
        taskPayload?.publicPath,
      ].filter((value) => value !== null && value !== undefined).map(String),
      fields,
      text: fields.map((field) => field.text).join("\n"),
      metadata: {
        taskId: task.id,
        projectId: task.projectId,
        projectSlug: task.projectSlug,
        taskNumber: task.number,
      },
    });
  }
  for (const workspace of mirror.workspaceEntries ?? []) {
    if (workspace.state === "deleted") continue;
    const workspaceTitle = String(workspace.title || "Папка");
    const isArchived = workspace.state === "archived";
    const fields = compactSearchFields([
      buildSearchField("workspace-title", workspaceTitle),
      buildSearchField("workspace-description", workspace.description),
    ]);
    documents.push({
      id: `workspace:${workspace.id}`,
      type: "workspace",
      // Search display title carries a textual marker, while fetch/get_workspace
      // still returns the untouched canonical title from workspaceEntries.
      title: isArchived ? `[Архив] ${workspaceTitle}` : workspaceTitle,
      stableKey: `${mirror.company.slug}/${workspace.id}/workspace`,
      referenceValues: [workspace.id],
      fields,
      text: fields.map((field) => field.text).join("\n"),
      metadata: {
        workspaceId: workspace.id,
        workspaceState: workspace.state,
        project: workspace.project ?? null,
        ownerScope: workspace.ownerScope,
      },
    });
  }
  for (const contextDocument of mirror.contextDocuments ?? []) {
    // Archived contacts and registry rows are retained only so an explicit
    // management read can reproduce the native includeArchived contract. They
    // must not silently re-enter ordinary relevance search.
    if (
      (contextDocument.type === "contact" && contextDocument.payload?.contact?.isArchived)
      || (contextDocument.type === "registry" && contextDocument.payload?.registry?.state === "archived")
    ) {
      continue;
    }
    const resultType = contextDocument.type === "knowledge_page"
      ? "knowledge-page"
      : contextDocument.type === "regular_work"
        ? "regular-work"
        : contextDocument.type;
    const fields = buildContextDocumentSearchFields(contextDocument);
    const regularWorkSet = contextDocument.type === "regular_work"
      ? contextDocument.payload?.set ?? {}
      : null;
    documents.push({
      id: `context:${contextDocument.type}:${contextDocument.id}`,
      type: resultType,
      title: String(contextDocument.title || resultType),
      stableKey: buildContextDocumentStableKey(mirror, contextDocument, resultType),
      referenceValues: buildContextDocumentReferenceValues(contextDocument),
      fields,
      text: fields.map((field) => field.text).join("\n"),
      metadata: {
        contextDocumentId: contextDocument.id,
        sourceType: contextDocument.type,
        projectId: contextDocument.projectId ?? null,
        projectSlug: contextDocument.projectSlug ?? null,
        revisionToken: contextDocument.revisionToken,
        ...(regularWorkSet ? {
          publicPath: regularWorkSet.publicPath ?? null,
          regularWork: {
            id: regularWorkSet.id ?? contextDocument.id,
            title: regularWorkSet.title ?? contextDocument.title,
            state: regularWorkSet.state ?? null,
            revision: regularWorkSet.revision ?? null,
            url: regularWorkSet.publicPath ?? null,
          },
        } : {}),
      },
    });
  }
  documents.push(...buildWorkspaceFileSearchDocuments(mirror));
  return documents;
};

const buildProjectedSearchDocuments = (mirror) => (mirror.searchDocuments ?? []).map((projection) => {
  const fields = compactSearchFields((projection.fields ?? []).map((field) => {
    const text = collectText(field?.values).join("\n").trim();
    if (!text) return null;
    const previewValues = collectText(field?.previewValues);
    return {
      source: String(field.source || ""),
      text,
      previewText: previewValues.length > 0 ? previewValues.join(" · ") : text,
      allowQueryContainsField: field.allowQueryContainsField === true,
      ...(field.publicPath ? { publicPath: collectText(field.publicPath).join("") } : {}),
    };
  }));
  const titleParts = collectText(projection.title);
  return {
    // Composite identifiers arrive as protected-value segments. Joining only
    // after hydration keeps encrypted slugs addressable without teaching this
    // generic runtime which domain contributed each segment.
    id: collectText(projection.id).join(""),
    type: String(projection.type),
    title: titleParts.join("") || String(projection.type || "result"),
    stableKey: collectText(projection.stableKey).join(""),
    referenceValues: collectText(projection.referenceValues),
    fields,
    scopePrefix: collectText(projection.scopeValues).join("\n"),
    text: fields.map((field) => field.text).join("\n"),
    metadata: projection.metadata && typeof projection.metadata === "object"
      ? projection.metadata
      : {},
  };
});

const getSearchIndex = (mirror) => {
  const cached = mirrorSearchIndexCache.get(mirror);
  if (cached) return cached;
  const sourceDocuments = Array.isArray(mirror.searchDocuments)
    ? [
        ...buildProjectedSearchDocuments(mirror),
        // Workspace file content is encrypted before the backend can inspect
        // it. Its accepted browser projection is the sole local exception;
        // every server-owned company domain comes from searchDocuments above.
        ...buildWorkspaceFileSearchDocuments(mirror),
      ]
    : buildSearchDocuments(mirror);
  const index = sourceDocuments.map((document) => ({
    ...document,
    fields: document.fields.map((field) => ({
      ...field,
      normalizedText: normalizeSearchText(field.text),
      referenceText: normalizeContextSearchReference(field.text),
    })),
  }));
  mirrorSearchIndexCache.set(mirror, index);
  return index;
};

const matchLocalSearchField = (field, query) => {
  if (typeof query === "string") query = compileContextSearchQuery(query);
  if (!query.expressions.length) return false;
  const text = query.reference ? (field.referenceText ?? normalizeContextSearchReference(field.text)) : field.normalizedText;
  if (query.expressions.every((expression) => expression.test(text))) return true;
  return field.allowQueryContainsField && !query.reference && Boolean(text)
    && compileContextSearchQuery(text).expressions.every((expression) => expression.test(query.normalized));
};

const buildLocalRankingCandidate = (document, matches) => ({
  type: document.type,
  title: document.title,
  stableKey: document.stableKey,
  referenceValues: document.referenceValues,
  matches,
});

const findStrongestLocalSearchMatch = (document, normalizedQuery, originalQuery, plan, chunkMatchers) => {
  const matches = [];

  for (const field of document.fields) {
    // Reuse normalized file parts across formulations of this document only.
    // The shared matcher bounds retained normalization independently of source
    // length; overflowing evidence is still searched without retaining copies.
    let chunkMatcher = field.chunks ? chunkMatchers.get(field) : null;
    if (field.chunks && !chunkMatcher) {
      chunkMatcher = plan.files.createDeferredMatcher(field.text, field.chunks);
      chunkMatchers.set(field, chunkMatcher);
    }
    const chunkMatch = chunkMatcher ? chunkMatcher(originalQuery) : null;
    if (field.chunks ? !chunkMatch : !matchLocalSearchField(field, normalizedQuery)) continue;
    const match = {
      query: originalQuery,
      source: field.source,
      // Rank the matched semantic leaf, never its decorated human preview.
      lexicalQuality: chunkMatch?.lexicalQuality ?? calculateLexicalQuality({ query: originalQuery, source: field.source, previewText: field.text }),
      ...(field.publicPath ? { publicPath: field.publicPath } : {}),
    };
    if (!chunkMatch) {
      matches.push({ ...match, previewText: field.previewText });
      continue;
    }
    // File ranks use lexicalQuality and structural references. Category
    // reservation can still require proof that all terms occur in one preview
    // fragment. Render on that check or on delivery, reusing the same witnesses
    // without scanning the file again. Drop those references after rendering.
    let renderPreview = chunkMatch.renderPreview;
    let previewText;
    matches.push({
      ...match,
      get previewText() {
        if (renderPreview) {
          previewText = renderPreview();
          renderPreview = null;
        }
        return previewText;
      },
    });
  }

  // Workspace files have one field. Its evidence cannot lose a comparison,
  // so leave ranking it to the cross-document pass.
  if (matches.length <= 1) return matches[0] ?? null;

  // Each field gets one rank; comparisons reuse it instead of repeatedly
  // normalizing the best-so-far field. Equal evidence uses the exact locator.
  return rankContextSearchCandidates(matches,
    (match) => ({ ...buildLocalRankingCandidate(document, [match]), stableKey: `${document.stableKey}/${match.publicPath ?? ""}` }),
    plan.rank)[0] ?? null;
};

const findLocalSearchMatches = (document, queries, plan) => {
  const chunkMatchers = new Map();
  return queries.flatMap(([normalized, original]) => {
    const match = findStrongestLocalSearchMatch(document, normalized, original, plan, chunkMatchers);
    return match ? [match] : [];
  });
};

const compactLocalSearchResult = (result) => Object.fromEntries(
  Object.entries(result).filter(([key, value]) => (
    value !== null
    // Stable result id plus public slugs/numbers are sufficient for the next
    // exact read. Internal UUID duplicates and file transport metadata do not
    // help selection and used to multiply across every returned candidate.
    && !["projectId", "scopeType", "scopeKey", "sizeBytes", "contentType", "ownerScope"].includes(key)
  )),
);

const assertSearchFormulationCount = (queries, maximumQueries = MAX_CONTEXT_SEARCH_FORMULATIONS) => {
  if (Array.isArray(queries) && queries.length > maximumQueries) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT",
      `Search accepts at most ${maximumQueries} formulations per call. Refine the queries and try again.`);
  }
};

export const searchCompanyContextMirror = (
  mirror,
  rawQueries,
  rawLimit,
  {
    maximumQueries = MAX_CONTEXT_SEARCH_FORMULATIONS,
    maximumResults = MAX_SEARCH_RESULTS,
    documentTypes = null,
    documentPredicate = null,
    includeScopeMetadata = false,
    includeMatchDetails = false,
    includeArchivedMeetings = false,
    categorized = false,
  } = {},
) => {
  assertSearchFormulationCount(rawQueries, maximumQueries);
  const queries = normalizeContextSearchQueries((Array.isArray(rawQueries) ? rawQueries : [])
    .map((query) => normalizeBoundedString(query, "query", 500)))
    .map((query) => [query, query.original]);
  if (queries.length === 0) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "At least one local context search query is required.",
    );
  }
  const limit = categorized ? getCategorizedContextSearchLimit(rawLimit) : Math.max(1, Math.min(
    maximumResults,
    Math.trunc(Number(rawLimit) || DEFAULT_CONTEXT_SEARCH_RESULTS),
  ));
  const allowedDocumentTypes = Array.isArray(documentTypes)
    ? new Set(documentTypes)
    : null;
  // Reuse immutable term and boundary expressions across files. Decrypted
  // chunks and their normalized witnesses remain local to one file matcher.
  const matchPlan = {
    files: createWorkspaceTextChunkSearchPlan(queries.map(([, original]) => original)),
    rank: createContextSearchRanker(),
  };
  const results = [];

  for (const document of getSearchIndex(mirror)) {
    // Specialized refinements reuse the canonical in-memory index and ranking,
    // but filter before top-N so other result kinds cannot displace the target
    // corpus. Keeping the original mirror also preserves Workspace archive
    // metadata needed for an explicit historical-result marker.
    if (allowedDocumentTypes && !allowedDocumentTypes.has(document.type)) continue;
    // The mirror retains archives for explicit historical reads. Unified
    // discovery keeps the native active-meeting default, independently of ACL.
    if (document.type === "meeting" && !includeArchivedMeetings
        && (document.metadata?.meetingState === "archived" || document.metadata?.archivedAt)) continue;
    if (documentPredicate && !documentPredicate(document)) continue;
    const searchedDocument = includeScopeMetadata && document.scopePrefix ? {
      ...document, fields: [{ source: "workspace-file", text: `${document.scopePrefix}\n${document.text}`,
        previewText: `${document.scopePrefix}\n${document.text}`,
        normalizedText: `${normalizeSearchText(document.scopePrefix)} ${document.fields[0].normalizedText}`,
        referenceText: `${normalizeContextSearchReference(document.scopePrefix)}\n${document.fields[0].referenceText}`,
        chunks: document.fields[0].chunks,
      }],
    } : document;
    const matches = findLocalSearchMatches(searchedDocument, queries, matchPlan);
    if (matches.length === 0) continue;
    results.push({
      id: document.id,
      type: document.type,
      title: document.title,
      stableKey: document.stableKey,
      referenceValues: document.referenceValues,
      ...(document.type === "workspace_file" && document.metadata?.path ? {
        fileName: document.metadata.path.split("/").at(-1),
      } : {}),
      matches,
      matchedQueries: matches.map((match) => match.query),
      ...document.metadata,
    });
  }

  const selection = categorized ? selectCategorizedContextSearchResults(results, (result) => result, limit) : null;
  const rankedResults = selection?.ranked ?? rankContextSearchCandidates(results, (result) => result);
  const selected = selection?.selected ?? rankedResults.slice(0, limit);
  const hasMore = rankedResults.length > selected.length;
  const returnedResults = selected.map(({
    stableKey: _stableKey,
    referenceValues: _referenceValues,
    fileName: _fileName,
    matches: _matches,
    ...result
  }) => {
    // Apply the final display limit to the selected evidence. A categorized
    // search may already have rendered the file evidence for its reservation.
    const strongest = rankContextSearchCandidates(_matches,
      (match) => ({ ...result, stableKey: _stableKey, referenceValues: _referenceValues, matches: [match] }))[0];
    return compactLocalSearchResult({
      ...result,
      preview: buildContextSearchPreview(strongest.previewText, [strongest.query]),
      ...(includeMatchDetails ? {
        // Return plain data, without closures retaining local file witnesses.
        matches: _matches.map((match) => ({ ...match })),
        matchCount: _matches.length,
      } : {}),
      ...(strongest.publicPath || result.publicPath
        ? { url: strongest.publicPath ?? result.publicPath }
        : {}),
    });
  });
  return {
    schemaVersion: 1,
    provider: "local_company_context",
    rankingPolicyVersion: CONTEXT_SEARCH_RANKING_POLICY_VERSION,
    company: { id: mirror.company.id, slug: mirror.company.slug, name: mirror.company.name },
    generation: mirror.generation,
    queries: queries.map(([, original]) => original),
    results: returnedResults,
    ...(selection ? { resultCategories: selection.resultCategories } : {}),
    hasMore,
    pagination: { limit, total: rankedResults.length, returned: returnedResults.length, hasMore },
    freshness: { mirroredAt: mirror.createdAt, serverGeneration: mirror.serverGeneration },
  };
};

export const searchWorkspaceFilesFromMirror = (mirror, rawQueries, rawLimit) => {
  const search = searchCompanyContextMirror(
    mirror,
    rawQueries,
    rawLimit,
    { documentTypes: ["workspace_file"], includeScopeMetadata: true },
  );
  return { ...search, resultType: "workspace_file" };
};

/**
 * Project the Agent Secret subset of the canonical company search index into
 * the dedicated MCP response. The backend owns searchable fields and ACL; the
 * host only filters the already hydrated projection before top-N ranking, so
 * the dedicated and mixed entry points cannot drift or expose value records.
 */
export const searchAgentSecretsFromMirror = (mirror, rawInput) => {
  const queries = Array.isArray(rawInput?.queries)
    ? rawInput.queries
    : [rawInput?.query].filter(Boolean);
  const search = searchCompanyContextMirror(
    mirror,
    queries,
    rawInput?.limit,
    {
      documentTypes: ["agent-secret"],
      includeMatchDetails: true,
      maximumQueries: MAX_SECRET_SEARCH_QUERIES,
    },
  );
  const results = search.results.map((result) => {
    const secret = result.agentSecret;
    if (!secret?.id || !secret?.scopeType || !secret?.scopeId) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_MIRROR_INVALID",
        "Agent Secret search projection has no exact scope locator.",
      );
    }
    return {
      id: secret.id,
      name: secret.name,
      publicDescription: secret.publicDescription ?? "",
      status: secret.status,
      publicPath: secret.publicPath,
      // Match the native payload whenever the hydrated mirror carries its
      // trusted app origin, while retaining a usable relative locator for
      // standalone mirror tests and older cached manifests.
      publicUrl: mirror.origin
        ? new URL(secret.publicPath, fippoServiceOrigin(mirror.origin)).toString()
        : secret.publicPath,
      scope: {
        type: secret.scopeType,
        id: secret.scopeId,
        project: result.project ?? null,
        task: result.task ?? null,
      },
      matchedQueries: result.matchedQueries,
      matchCount: result.matchCount,
      preview: result.preview,
    };
  });

  return {
    searchMode: "lexical",
    provider: search.provider,
    rankingPolicyVersion: search.rankingPolicyVersion,
    company: search.company,
    generation: search.generation,
    queries: search.queries,
    results,
    pagination: search.pagination,
    freshness: search.freshness,
  };
};

const resolveMirrorProjectBySlug = (mirror, projectSlug) => {
  const matches = (mirror.projects ?? []).filter((project) => (
    project?.slug === projectSlug
    || (
      Array.isArray(project?.slugAliases)
      && project.slugAliases.includes(projectSlug)
    )
  ));

  // Current and historical project slugs are unique within one company. If
  // an authenticated mirror ever violates that server invariant, choosing an
  // arbitrary project could reveal the wrong task under a legacy URL. Treat
  // the generation as invalid instead of guessing.
  if (matches.length > 1) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_MIRROR_INVALID",
      "The local company context contains an ambiguous project slug.",
    );
  }

  return matches[0] ?? null;
};

// Mirror company metadata also carries encrypted-storage accounting and the
// complete project inventory needed only by local synchronization. Returning
// that object from one search/list result leaked unrelated project names and
// multiplied model context. Every model-facing route uses this explicit public
// identity projection instead; the full object remains inside the trusted host.
const buildLocalCompanySummary = (company) => ({
  id: company?.id ?? null,
  slug: company?.slug ?? null,
  name: company?.name ?? null,
});

const buildLocalProjectSummary = (project) => project ? ({
  id: project.id ?? null,
  slug: project.slug ?? null,
  name: project.name ?? null,
  ...(project.publicPath ? { publicPath: project.publicPath } : {}),
  ...(typeof project.isArchived === "boolean" ? { isArchived: project.isArchived } : {}),
}) : null;

const buildMirrorProjectScopeMatcher = (mirror, projectSlug) => {
  if (!projectSlug) return () => true;
  const project = resolveMirrorProjectBySlug(mirror, projectSlug);

  // A pre-encryption or renamed project URL carries a historical slug while
  // mirror records intentionally retain the current opaque/canonical slug.
  // Once the project itself resolves that alias, compare immutable projectId
  // rather than rewriting result ids or duplicating every alias per record.
  if (project) {
    return ({ projectId }) => projectId === project.id;
  }

  // Preserve exact matching for older mirror generations that predate the
  // project-level slugAliases projection.
  return ({ projectSlug: recordProjectSlug }) => recordProjectSlug === projectSlug;
};

export const listCompanyContextMirror = (
  mirror,
  rawResource,
  rawOffset = 0,
  rawLimit = 50,
  rawProjectSlug = null,
) => {
  const resource = String(rawResource || "").trim();
  const offset = Math.max(0, Math.trunc(Number(rawOffset) || 0));
  const limit = Math.max(1, Math.min(100, Math.trunc(Number(rawLimit) || 50)));
  const projectSlug = rawProjectSlug
    ? normalizeBoundedString(rawProjectSlug, "projectSlug", 120)
    : null;
  const matchesProjectScope = buildMirrorProjectScopeMatcher(mirror, projectSlug);
  let items;

  if (resource === "projects") {
    items = (mirror.projects ?? []).map((project) => ({
      id: project.id,
      slug: project.slug,
      name: project.name,
      isArchived: project.isArchived,
    }));
  } else if (resource === "tasks") {
    items = (mirror.tasks ?? [])
      .filter(matchesProjectScope)
      .map((task) => {
        const payload = task.payload?.task ?? task.payload;
        return {
          id: `task:${mirror.company.slug}/${task.projectSlug}/${task.number}`,
          taskId: task.id,
          projectSlug: task.projectSlug,
          number: task.number,
          title: payload?.title ?? task.title ?? null,
          status: payload?.status ?? null,
          updatedAt: payload?.updatedAt ?? null,
        };
      });
  } else if (resource === "workspaces") {
    const selectedProject = projectSlug ? resolveMirrorProjectBySlug(mirror, projectSlug) : null;
    items = (mirror.workspaceEntries ?? []).filter((workspace) => (
      !projectSlug
      || workspace.accessibleThroughProjectIds?.includes(selectedProject?.id)
      || matchesProjectScope({
        projectId: workspace.project?.id ?? null,
        projectSlug: workspace.project?.slug ?? null,
      })
    ));
  } else if (["knowledge_pages", "contacts", "registries", "meetings", "regular_work"].includes(resource)) {
    const expectedType = resource === "knowledge_pages"
      ? "knowledge_page"
      : resource === "contacts"
        ? "contact"
        : resource === "registries"
          ? "registry"
          : resource === "meetings"
            ? "meeting"
            : "regular_work";
    items = (mirror.contextDocuments ?? [])
      .filter((document) => (
        document.type === expectedType
        && matchesProjectScope(document)
      ))
      .map((document) => ({
        id: `context:${document.type}:${document.id}`,
        sourceId: document.id,
        type: document.type,
        title: document.title,
        projectSlug: document.projectSlug ?? null,
        revisionToken: document.revisionToken,
      }));
  } else {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "resource must be projects, tasks, workspaces, knowledge_pages, contacts, registries, meetings or regular_work.",
    );
  }

  return {
    schemaVersion: 1,
    provider: "local_company_context",
    company: { id: mirror.company.id, slug: mirror.company.slug, name: mirror.company.name },
    generation: mirror.generation,
    resource,
    offset,
    limit,
    total: items.length,
    hasMore: offset + limit < items.length,
    items: items.slice(offset, offset + limit),
  };
};

const buildLocalTaskProposalProvider = (mirror, task) => ({
  automatic: true,
  provider: "local_company_context",
  server: "trelio-remote-skills",
  contextTool: "continue_trelio_local_action",
  contextSchemaVersion: 1,
  contextRoute: "proposal_context",
  renderTool: "render_trelio_local_proposal",
  companySlug: mirror.company.slug,
  target: {
    projectSlug: task.projectSlug,
    taskNumber: task.number,
  },
});

const getTaskFromMirror = (mirror, { projectSlug, taskNumber, knownInstructionLayerKeys = [] }) => {
  const matchesProjectScope = buildMirrorProjectScopeMatcher(mirror, projectSlug);
  const task = (mirror.tasks ?? []).find((candidate) => (
    matchesProjectScope(candidate) && candidate.number === taskNumber
  ));
  if (!task) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_TASK_NOT_FOUND",
      "Task was not found in the current ACL-filtered local company snapshot.",
    );
  }
  return {
    schemaVersion: 1,
    provider: "local_company_context",
    generation: mirror.generation,
    ...task.payload,
    // This object exists only in a decrypted encrypted-company response. The
    // ordinary native task result stays byte-for-byte free of local routing,
    // while the agent can skip a doomed native proposal render immediately.
    proposalProvider: buildLocalTaskProposalProvider(mirror, task),
    effectiveInstructions: buildLocalScopedEffectiveInstructions(
      mirror,
      { id: task.projectId, slug: task.projectSlug, name: task.payload?.project?.name ?? null },
      knownInstructionLayerKeys,
    ),
  };
};

const LOCAL_TASK_SECTION_FIELDS = Object.freeze({
  rich_description: ["descriptionJson"],
  comments: [
    "commentsIncluded",
    "comments",
    "commentsUnread",
    "commentsPagination",
    "subscriptions",
    "viewerSubscription",
  ],
  checklists: ["checklists"],
  attachments: ["attachments", "deletedAttachments"],
  controls: ["controls"],
  relationships: ["parentTask", "subtasks"],
  workflow: ["statuses", "absenceConflicts"],
  people: ["availableMembers", "availableMemberGroups", "mentionableMembers"],
  templates: ["templates"],
  custom_fields: ["customFields"],
});
const LOCAL_TASK_DEFERRED_FIELDS = new Set(Object.values(LOCAL_TASK_SECTION_FIELDS).flat());

const getTaskRecordFromMirror = (mirror, rawLocator) => {
  const projectSlug = normalizeBoundedString(rawLocator?.projectSlug, "projectSlug", 120);
  const taskNumber = Number(rawLocator?.taskNumber);
  if (!Number.isSafeInteger(taskNumber) || taskNumber <= 0) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "taskNumber must be positive.");
  }
  const matchesProjectScope = buildMirrorProjectScopeMatcher(mirror, projectSlug);
  const record = (mirror.tasks ?? []).find((candidate) => (
    matchesProjectScope(candidate) && candidate.number === taskNumber
  ));
  if (!record) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_TASK_NOT_FOUND",
      "Task was not found in the current ACL-filtered local company snapshot.",
    );
  }
  return record;
};

const localTaskSectionItemCount = (task, section) => {
  const arrayLength = (value) => Array.isArray(value) ? value.length : 0;
  if (section === "rich_description") return String(task.descriptionPlainText || "").trim() ? 1 : 0;
  if (section === "comments") {
    const total = task.commentsPagination?.total;
    // The mirror retains every manual comment for local lexical search but
    // deliberately excludes technical/system history and pagination metadata.
    // That search subset is not the deferred section's total. Match native
    // schema v3 by reporting an unknown count until an exact supplemental read
    // supplies an authoritative pagination total.
    return Number.isSafeInteger(total) && total >= 0 ? total : null;
  }
  if (section === "checklists") return arrayLength(task.checklists);
  if (section === "attachments") return arrayLength(task.attachments) + arrayLength(task.deletedAttachments);
  if (section === "controls") return arrayLength(task.controls);
  if (section === "relationships") return (task.parentTask ? 1 : 0) + arrayLength(task.subtasks);
  if (section === "workflow") return arrayLength(task.statuses) + arrayLength(task.absenceConflicts);
  if (section === "people") return arrayLength(task.availableMembers) + arrayLength(task.availableMemberGroups);
  if (section === "templates") {
    return Array.isArray(task.templates)
      ? task.templates.length
      : arrayLength(task.templates?.description) + arrayLength(task.templates?.checklist);
  }
  if (section === "custom_fields") {
    return Array.isArray(task.customFields)
      ? task.customFields.length
      : arrayLength(task.customFields?.fields);
  }
  return null;
};

const buildLocalTaskCore = (record) => {
  const task = record.payload?.task ?? {};
  return {
    ...Object.fromEntries(
      Object.entries(task).filter(([field]) => !LOCAL_TASK_DEFERRED_FIELDS.has(field)),
    ),
    deferredSections: {
      tool: "get_task_sections",
      available: Object.keys(LOCAL_TASK_SECTION_FIELDS).map((name) => ({
        name,
        itemCount: localTaskSectionItemCount(task, name),
      })),
      instruction: "Call get_task_sections with this task locator and only the sections needed for the current work. Do not repeat get_task to load deferred data.",
    },
  };
};

const sha256LocalInstruction = (value) => crypto.createHash("sha256")
  .update(String(value), "utf8")
  .digest("hex");

const buildLocalInstructionLayer = ({ kind, scope, revision, markdown, skillConnections }) => {
  const normalizedMarkdown = String(markdown || "").trim();
  const content = normalizedMarkdown ? `${normalizedMarkdown}\n` : "";
  const markdownSha256 = sha256LocalInstruction(content);
  return {
    key: `instruction-layer:${sha256LocalInstruction(JSON.stringify({
      kind,
      scope,
      revision,
      markdownSha256,
      ...(skillConnections ? { skillConnections } : {}),
    }))}`,
    kind,
    scope,
    revision,
    sha256: markdownSha256,
    markdown: content,
    ...(skillConnections ? { skillConnections } : {}),
  };
};

const buildLocalTaskInstructionSnapshot = (mirror, record) => {
  const project = record?.projectId
    ? (mirror.projects ?? []).find((candidate) => candidate.id === record.projectId)
      ?? record.payload?.project
      ?? { id: record.projectId, slug: record.projectSlug, name: null }
    : null;
  const scope = {
    company: {
      id: mirror.company.id,
      slug: mirror.company.slug,
      name: mirror.company.name,
    },
    project: project
      ? { id: project.id, slug: project.slug, name: project.name }
      : null,
  };
  if (!mirror.instructions) {
    return {
      reference: {
        status: "requires_scope",
        scope,
        requiredScope: "mcp:workspaces:read",
      },
      layers: [],
    };
  }
  const workingRules = project
    ? mirror.instructions.projects?.find((candidate) => candidate.projectId === project.id)?.snapshot
      ?? mirror.instructions.company
    : mirror.instructions.company;
  const personalProfile = mirror.instructions.userProfile;
  const layers = [];
  if (workingRules?.compiledMarkdown) {
    layers.push(buildLocalInstructionLayer({
      kind: project ? "project_rules" : "company_rules",
      scope: project
        ? { type: "project", companyId: mirror.company.id, projectId: project.id }
        : { type: "company", companyId: mirror.company.id },
      revision: {
        id: workingRules.project?.revisionId
          ?? workingRules.company?.revisionId
          ?? workingRules.platform?.revisionId
          ?? null,
        version: workingRules.project?.version
          ?? workingRules.company?.version
          ?? workingRules.platform?.version
          ?? 0,
      },
      markdown: workingRules.compiledMarkdown,
      ...(workingRules.skillConnections ? { skillConnections: workingRules.skillConnections } : {}),
    }));
  }
  if (personalProfile?.profile && personalProfile.compiledMarkdown) {
    layers.push(buildLocalInstructionLayer({
      kind: "personal_profile",
      scope: {
        type: "personal",
        companyId: mirror.company.id,
        memberId: mirror.viewer.memberId,
      },
      revision: {
        id: personalProfile.profile.revisionId,
        version: personalProfile.profile.version,
      },
      markdown: personalProfile.compiledMarkdown,
    }));
  }
  const orderedLayerKeys = layers.map((layer) => layer.key);
  return {
    reference: {
      status: "loaded",
      scope,
      effectiveRevisionKey: sha256LocalInstruction(JSON.stringify({
        schemaVersion: 3,
        companyId: mirror.company.id,
        projectId: project?.id ?? null,
        memberId: mirror.viewer.memberId,
        orderedLayerKeys,
      })),
      orderedLayerKeys,
    },
    layers,
  };
};

export const buildLocalScopedEffectiveInstructions = (
  mirror,
  project,
  knownInstructionLayerKeys = [],
) => {
  const snapshot = buildLocalTaskInstructionSnapshot(mirror, {
    projectId: project?.id ?? null,
    projectSlug: project?.slug ?? null,
    payload: { project },
  });
  if (snapshot.reference.status !== "loaded") {
    return {
      schemaVersion: 3,
      ...snapshot.reference,
      instruction: "Authorize mcp:workspaces:read before substantive work so company, project and personal agent instructions can be loaded.",
      layers: [],
      reusedLayerKeys: [],
    };
  }
  const knownKeys = new Set(
    Array.isArray(knownInstructionLayerKeys) ? knownInstructionLayerKeys : [],
  );
  // A key only suppresses Markdown whose complete delivery/retention the host
  // verified in the current model context; model-authored hints are stripped.
  // Unknown and changed keys are ignored,
  // so a revision change or a read after compaction naturally restores the
  // complete authoritative layer instead of trusting a hash by itself.
  const reusedLayerKeys = snapshot.layers
    .map((layer) => layer.key)
    .filter((key) => knownKeys.has(key));
  return {
    schemaVersion: 3,
    status: "loaded",
    authority: "Apply orderedLayerKeys to this exact read using complete layers from this response and same-context reusedLayerKeys. Inside a prepared Run, its pinned instructions remain authoritative.",
    scope: snapshot.reference.scope,
    effectiveRevisionKey: snapshot.reference.effectiveRevisionKey,
    orderedLayerKeys: snapshot.reference.orderedLayerKeys,
    layers: snapshot.layers.filter((layer) => !knownKeys.has(layer.key)),
    reusedLayerKeys,
    nextReadArguments: { knownInstructionLayerKeys: snapshot.reference.orderedLayerKeys },
  };
};

const LOCAL_TASK_INSTRUCTION_PART_MAX_BYTES = 4 * 1024;
const LOCAL_TASK_INSTRUCTION_MAX_PAGE_SIZE = 4;
// Count the same text-only envelope produced by the local MCP dispatcher,
// including its second level of JSON escaping. Native and local share one
// generated policy; neither assumes that a raw Markdown byte is a wire byte.
const fitsLocalTaskReadResult = (payload) => fitsMcpTaskReadResult(buildLocalTaskReadToolResult(payload));

/**
 * Local exact reads own their decrypted result, so the native backend cannot
 * append its title reminder to this envelope. Apply the same delivery contract
 * to inline reads and the final verified page without duplicating a task title
 * or moving decrypted content back to the server. All other pages remain silent.
 *
 * This is a reminder, not an automatic rename: only the model/host knows the
 * selected subject and whether the user named, forked or delegated the chat.
 * The page branch is reached only after live scope/catalog checks below; the
 * model still has to assemble and verify every authority layer before acting.
 */
const withLocalTaskTitleReminder = (payload, taskReads) => {
  const finalPage = ["instruction_page", "instruction_page_batch"].includes(payload.responseKind)
    && payload.nextPageIndex === null;
  if ((!finalPage && payload.effectiveInstructions?.status !== "loaded")
    || taskReads.length !== 1
    || typeof taskReads[0]?.task.title !== "string"
    || !taskReads[0].task.title.trim()) return payload;
  const prefix = finalPage
    ? "Codex only: after assembling and verifying every instruction page, "
    : "Codex only: ";
  return {
    ...payload,
    codexThreadTitleReminder: prefix
      + "if this task is the selected subject of a new top-level chat not named by the user, call codex_app__set_thread_title once with tasks[0].task.title (omit Fippo and identifiers). Skip existing, forked or delegated chats and unavailable tools.",
  };
};

const selectLocalTaskInstructionPage = (pages, pageIndex, pageSize = 1, finalizePage = (page) => page) => {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > LOCAL_TASK_INSTRUCTION_MAX_PAGE_SIZE) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "pageSize must be an integer from 1 to 4.");
  }
  const first = pages[pageIndex];
  // Index/revision/ACL уже проверены вызывающим exact read. Legacy формат
  // сохраняется, чтобы старый клиент продолжал собирать те же 4-КиБ части.
  if (pageSize === 1) {
    const result = finalizePage(first);
    if (!fitsLocalTaskReadResult(result)) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_RESULT_TOO_LARGE",
        "Instruction part exceeds the safe result size; narrow the exact task batch or reduce the instruction size.");
    }
    return result;
  }
  let batch;
  for (const page of pages.slice(pageIndex, pageIndex + pageSize)) {
    const { part, ...metadata } = page;
    const candidate = finalizePage({
      ...metadata,
      responseKind: "instruction_page_batch",
      pageIndex,
      parts: [...(batch?.parts ?? []), part],
    });
    // The last INCLUDED part owns the cursor and final cache keys. Test its
    // complete transport envelope before advancing, including the final-page
    // reminder and pageSize=1 above. Appending it after selection could make a
    // previously fitting final batch exceed the model's delivery budget.
    if (!fitsLocalTaskReadResult(candidate)) break;
    batch = candidate;
  }
  if (!batch) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_RESULT_TOO_LARGE",
      "Instruction part exceeds the safe result size; narrow the exact task batch or reduce the instruction size.",
    );
  }
  return batch;
};

const splitLocalInstructionMarkdown = (markdown) => {
  if (!markdown) return [""];
  const parts = [];
  let part = "";
  let partBytes = 0;
  for (const character of markdown) {
    const characterBytes = Buffer.byteLength(character, "utf8");
    if (part && partBytes + characterBytes > LOCAL_TASK_INSTRUCTION_PART_MAX_BYTES) {
      parts.push(part);
      part = "";
      partBytes = 0;
    }
    part += character;
    partBytes += characterBytes;
  }
  if (part) parts.push(part);
  return parts;
};

const buildLocalTaskInstructionDelivery = (catalog, canInline) => {
  if (canInline(catalog)) {
    return { catalog, pages: [] };
  }
  const allLayerKeys = catalog.nextReadArguments.knownInstructionLayerKeys;
  // Bind every page to the freshly rebuilt catalog and the caller's exact
  // cache hints. A changed rule invalidates the continuation instead of
  // mixing authority bytes from two revisions.
  const catalogRevisionKey = sha256LocalInstruction(JSON.stringify({
    allLayerKeys,
    reusedLayerKeys: catalog.reusedLayerKeys,
  }));
  const layerManifest = [];
  const parts = [];
  for (const layer of catalog.layers) {
    const markdownParts = splitLocalInstructionMarkdown(layer.markdown);
    const { markdown: _markdown, ...metadata } = layer;
    layerManifest.push({ ...metadata, partCount: markdownParts.length });
    markdownParts.forEach((markdown, partIndex) => parts.push({
      key: layer.key,
      sha256: layer.sha256,
      partIndex,
      partCount: markdownParts.length,
      markdown,
    }));
  }
  const pages = parts.map((part, pageIndex) => ({
    schemaVersion: 3,
    responseKind: "instruction_page",
    catalogRevisionKey,
    pageIndex,
    pageCount: parts.length,
    part,
    nextPageIndex: pageIndex + 1 < parts.length ? pageIndex + 1 : null,
    ...(pageIndex + 1 === parts.length
      ? { nextExactReadArguments: { knownInstructionLayerKeys: allLayerKeys } }
      : {}),
  }));
  return {
    catalog: {
      schemaVersion: 3,
      status: "incomplete",
      authority: "Instruction delivery is incomplete. Call get_task_instruction_page with the first original task locator(s) covered by this part and expectedCatalogRevisionKey; omit knownInstructionLayerKeys, managed by the runtime. Use pageSize=recommendedPageSize and follow returned nextPageIndex until null; pageSize=1 keeps the single-part format. Concatenate each layer's parts in partIndex order and verify SHA-256 before task content. Restart the exact read if the revision changes.",
      layers: [],
      reusedLayerKeys: catalog.reusedLayerKeys,
      delivery: {
        catalogRevisionKey, pageCount: pages.length,
        recommendedPageSize: LOCAL_TASK_INSTRUCTION_MAX_PAGE_SIZE, layerManifest,
      },
    },
    pages,
  };
};

const buildLocalExactTaskCatalog = (snapshots, knownInstructionLayerKeys) => {
  const instructionsLoaded = snapshots.every((snapshot) => snapshot.reference.status === "loaded");
  const knownKeys = new Set(Array.isArray(knownInstructionLayerKeys) ? knownInstructionLayerKeys : []);
  const layersByKey = new Map();
  snapshots.forEach((snapshot) => snapshot.layers.forEach((layer) => {
    const previous = layersByKey.get(layer.key);
    if (previous && JSON.stringify(previous) !== JSON.stringify(layer)) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_MIRROR_INVALID",
        `Instruction layer collision for ${layer.key}.`,
      );
    }
    layersByKey.set(layer.key, layer);
  }));
  const reusedLayerKeys = [...layersByKey.keys()].filter((key) => knownKeys.has(key));
  return instructionsLoaded
    ? {
        schemaVersion: 3,
        status: "loaded",
        authority: "Resolve each task's instructionScope.orderedLayerKeys against this response and same-context reusedLayerKeys before interpreting or acting on that task. Inside a prepared Run, its pinned instructions remain authoritative.",
        layers: [...layersByKey.values()].filter((layer) => !knownKeys.has(layer.key)),
        reusedLayerKeys,
        nextReadArguments: { knownInstructionLayerKeys: [...layersByKey.keys()] },
      }
    : {
        schemaVersion: 3,
        status: "requires_scope",
        requiredScope: "mcp:workspaces:read",
        instruction: "Authorize mcp:workspaces:read before substantive work so company, project and personal agent instructions can be loaded.",
        layers: [],
        reusedLayerKeys: [],
      };

};

const buildLocalExactTaskRead = (
  mirror,
  rawLocators,
  knownInstructionLayerKeys = [],
  pageRequest = null,
) => {
  // Live delivery belongs to this exact company, outside the persisted mirror.
  // Never reuse a sibling company's obligation in a decrypted task envelope.
  const unfiledQueue = mirror.unfiledQueue;
  if (unfiledQueue && unfiledQueue.companySlug !== mirror.company.slug) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Unfiled response context belongs to another company.");
  }
  const records = rawLocators.map((locator) => {
    if (String(locator?.companySlug || "").toLowerCase() !== mirror.company.slug.toLowerCase()) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_COMPANY_MISMATCH",
        "Every exact task locator must belong to the selected local company.",
      );
    }
    return getTaskRecordFromMirror(mirror, locator);
  });
  if (new Set(records.map((record) => record.id)).size !== records.length) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "Exact task locators must resolve to distinct tasks.",
    );
  }
  const instructionSnapshots = records.map((record) => buildLocalTaskInstructionSnapshot(mirror, record));
  const taskReads = records.map((record, index) => ({
    locator: {
      companySlug: mirror.company.slug,
      projectSlug: record.projectSlug,
      taskNumber: record.number,
    },
    // Provider selection rides the already required exact encrypted task
    // read; there is no model-visible preflight and no field on plain tasks.
    proposalProvider: buildLocalTaskProposalProvider(mirror, record),
    instructionScope: instructionSnapshots[index].reference,
    task: buildLocalTaskCore(record),
    connections: record.payload?.connections ?? {},
    relatedWorkspaces: record.payload?.relatedWorkspaces ?? [],
  }));
  if (pageRequest) {
    const effectiveInstructions = buildLocalExactTaskCatalog(instructionSnapshots, knownInstructionLayerKeys);
    const delivery = effectiveInstructions.status === "loaded"
      ? buildLocalTaskInstructionDelivery(effectiveInstructions, () => false)
      : { catalog: effectiveInstructions, pages: [] };
    if (delivery.pages.length === 0) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_STALE_INSTRUCTION_PAGE",
        "The instruction catalog is no longer paged. Restart the exact task read.",
      );
    }
    const page = delivery.pages[pageRequest.pageIndex];
    if (
      !Number.isInteger(pageRequest.pageIndex)
      || pageRequest.expectedCatalogRevisionKey !== delivery.catalog.delivery.catalogRevisionKey
      || !page
    ) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_STALE_INSTRUCTION_PAGE",
        "The instruction catalog or page index changed. Restart the exact task read.",
      );
    }
    return selectLocalTaskInstructionPage(delivery.pages, pageRequest.pageIndex, pageRequest.pageSize,
      (selectedPage) => withLocalTaskTitleReminder({ ...selectedPage,
        ...(unfiledQueue ? { unfiledQueue } : {}) }, taskReads));
  }
  const result = selectMcpTaskReadBatch(taskReads.length, (count) => {
    const effectiveInstructions = buildLocalExactTaskCatalog(instructionSnapshots.slice(0, count), knownInstructionLayerKeys);
    const nextBatch = buildMcpTaskBatchContinuation(rawLocators.slice(count));
    const buildResult = catalog => {
      const payload = { effectiveInstructions: catalog, tasks: taskReads.slice(0, count),
        ...(nextBatch ? { nextBatch } : {}), ...(unfiledQueue ? { unfiledQueue } : {}) };
      return taskReads.length === 1 ? withLocalTaskTitleReminder(payload, taskReads) : payload;
    };
    // A paged result must fit including the next exact request, the prose
    // authority for its own locators and every byte of the local text envelope.
    const delivery = effectiveInstructions.status === "loaded"
      ? buildLocalTaskInstructionDelivery(effectiveInstructions, catalog => fitsLocalTaskReadResult(buildResult(catalog)))
      : { catalog: effectiveInstructions };
    return buildResult(delivery.catalog);
  }, fitsLocalTaskReadResult);
  if (!result) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_RESULT_TOO_LARGE",
      "A single exact task core exceeds the bounded result.",
    );
  }
  return result;
};

const getTaskSectionsFromMirror = (mirror, rawInput) => {
  const record = getTaskRecordFromMirror(mirror, rawInput);
  const task = record.payload?.task ?? {};
  const sections = Array.isArray(rawInput?.sections) ? rawInput.sections : [];
  if (
    sections.length === 0
    || new Set(sections).size !== sections.length
    || sections.some((section) => !Object.hasOwn(LOCAL_TASK_SECTION_FIELDS, section))
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "sections must contain distinct supported deferred task sections.",
    );
  }
  if (rawInput?.commentsPage && !sections.includes("comments")) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "commentsPage requires the comments section.",
    );
  }

  const payloads = Object.fromEntries(sections.map((section) => {
    const payload = Object.fromEntries(LOCAL_TASK_SECTION_FIELDS[section].map((field) => [
      field,
      task[field],
    ]));
    if (section === "comments" && rawInput?.commentsPage) {
      const order = rawInput.commentsPage.order === "desc" ? "desc" : "asc";
      const offset = Math.max(0, Math.trunc(Number(rawInput.commentsPage.offset) || 0));
      const limit = Math.max(
        1,
        Math.min(50, Math.trunc(Number(rawInput.commentsPage.limit) || 50)),
      );
      const comments = Array.isArray(task.comments) ? [...task.comments] : [];
      if (order === "desc") comments.reverse();
      payload.comments = comments.slice(offset, offset + limit);
      payload.commentsPagination = {
        order,
        offset,
        limit,
        total: comments.length,
        hasMore: offset + limit < comments.length,
      };
    }
    return [section, payload];
  }));

  return {
    schemaVersion: 3,
    provider: "local_company_context",
    generation: mirror.generation,
    task: {
      companySlug: mirror.company.slug,
      projectSlug: record.projectSlug,
      taskNumber: record.number,
    },
    sections: payloads,
  };
};

export const getTaskSectionsFromProvider = options => withSafeBridgeTransport(
  signal => readTaskSectionsAttempt({ ...options, signal }), { signal: options.signal },
);

const readTaskSectionsAttempt = async ({
  origin,
  token,
  companyEncryption,
  mirror,
  rawInput,
  signal,
  fresh = false,
  requestJson = (pathname, body) => requestExactBridgeJson(origin, token, pathname, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal,
  }),
  hydrate = value => hydrateAgentCompanyEncryptedJson({ value, origin, token, companyEncryption, signal }),
}) => {
  const record = fresh ? { projectSlug: rawInput.projectSlug, number: Number(rawInput.taskNumber) }
    : getTaskRecordFromMirror(mirror, rawInput);
  const sections = Array.isArray(rawInput?.sections) ? rawInput.sections : [];
  if (
    sections.length === 0
    || new Set(sections).size !== sections.length
    || sections.some((section) => !Object.hasOwn(LOCAL_TASK_SECTION_FIELDS, section))
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "sections must contain distinct supported deferred task sections.",
    );
  }
  if (rawInput?.commentsPage && !sections.includes("comments")) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "commentsPage requires the comments section.",
    );
  }
  const commentsPage = rawInput?.commentsPage
    ? {
        order: rawInput.commentsPage.order === "desc" ? "desc" : "asc",
        offset: Math.max(0, Math.trunc(Number(rawInput.commentsPage.offset) || 0)),
        limit: Math.max(1, Math.min(50, Math.trunc(Number(rawInput.commentsPage.limit) || 50))),
      }
    : undefined;
  const rawProjection = await requestJson(
    `/api/agent-workspaces/company-context/${encodeURIComponent(mirror.company.slug)}`
      + `/tasks/${encodeURIComponent(record.projectSlug)}/${record.number}/sections/read`,
    {
        ...(fresh ? {} : { expectedRevision: record.revisionToken }),
        sections,
        ...(commentsPage ? { commentsPage } : {}),
    },
  );
  const projection = await hydrate(rawProjection);
  return {
    schemaVersion: 3,
    locator: {
      companySlug: mirror.company.slug,
      projectSlug: record.projectSlug,
      taskNumber: record.number,
    },
    taskRevision: projection.taskRevision ?? {
      id: record.id,
      updatedAt: record.payload?.task?.updatedAt ?? null,
    },
    sections: projection.sections,
  };
};

const readTaskMemberId = (value) => String(value?.memberId || value?.id || "").toLowerCase();
const readTaskGroupId = (value) => String(value?.groupId || "").toLowerCase();

const buildLocalListedTask = (mirror, record, rawInput) => {
  const detail = record.payload ?? {};
  const task = detail.task ?? {};
  const project = detail.project
    ?? (mirror.projects ?? []).find((candidate) => candidate.id === record.projectId)
    ?? { id: record.projectId, slug: record.projectSlug, name: null };
  const dueDate = typeof task.dueAt === "string" ? task.dueAt.slice(0, 10) : null;
  const publicPath = task.publicPath
    ?? `/${mirror.company.slug}/${record.projectSlug}/tasks/${record.number}/`;
  const controlDateFrom = rawInput?.controlDateFrom || null;
  const controlDateTo = rawInput?.controlDateTo || null;
  const matchingControls = (task.controls ?? []).filter((control) => {
    const date = String(control?.controlDate || control?.date || "").slice(0, 10);
    return date
      && (!controlDateFrom || date >= controlDateFrom)
      && (!controlDateTo || date <= controlDateTo);
  });

  return {
    id: record.id,
    number: record.number,
    title: task.title,
    descriptionPreview: sliceUtf16CodePoints(String(task.descriptionPlainText || "").trim(), 0, 500),
    publicPath,
    url: mirror.origin ? new URL(publicPath, fippoServiceOrigin(mirror.origin)).toString() : publicPath,
    archiveState: task.isArchived || task.archivedAt ? "archived" : "active",
    urgency: task.urgency,
    dueAt: task.dueAt ?? null,
    dueAtTime: task.dueAtTime ?? null,
    dueDate,
    deadlineTone: task.deadlineTone ?? null,
    hasUnreadNotifications: Boolean(task.hasUnreadNotifications),
    company: buildLocalCompanySummary(detail.company ?? mirror.company),
    project: {
      id: project.id,
      slug: project.slug,
      name: project.name,
      publicPath: project.publicPath ?? `/${mirror.company.slug}/${project.slug}/`,
    },
    status: task.status ?? null,
    createdBy: task.createdBy ?? null,
    assignee: task.assignee ?? null,
    assignees: task.assignees ?? (task.assignee ? [task.assignee] : []),
    participants: task.participants ?? [],
    parentTask: task.parentTask ?? null,
    ...(controlDateFrom || controlDateTo ? { controls: matchingControls } : {}),
  };
};

const selectTaskListPage = (mirror, rawInput, personal) => {
  const projectSlug = rawInput?.projectSlug
    ? normalizeBoundedString(rawInput.projectSlug, "projectSlug", 120)
    : null;
  const matchesProjectScope = buildMirrorProjectScopeMatcher(mirror, projectSlug);
  const viewerMemberId = String(mirror.viewer?.memberId || "").toLowerCase();
  const query = String(rawInput?.query || "").trim().toLowerCase();
  const today = new Date().toISOString().slice(0, 10);
  const archiveState = String(rawInput?.archiveState || "active");
  const relation = String(rawInput?.relation || "all");
  const offset = Math.max(0, Math.trunc(Number(rawInput?.offset) || 0));
  const limit = Math.max(1, Math.min(100, Math.trunc(Number(rawInput?.limit) || 20)));
  const projectNameById = new Map((mirror.projects ?? []).map((project) => [project.id, project.name]));
  const archivedProjectIds = new Set((mirror.projects ?? [])
    .filter((project) => project.isArchived)
    .map((project) => project.id));
  const viewerGroupIds = new Set((mirror.viewerGroupIds ?? []).map((id) => String(id).toLowerCase()));

  const tasks = (mirror.tasks ?? []).filter((record) => {
    if (!matchesProjectScope(record)) return false;
    if (personal && !projectSlug && archivedProjectIds.has(record.projectId)) return false;
    const task = record.payload?.task ?? record.taskListEntry ?? {};
    const isArchived = Boolean(task.isArchived || task.archivedAt);
    if (archiveState === "active" && isArchived) return false;
    if (archiveState === "archived" && !isArchived) return false;
    if (rawInput?.statusCode && task.status?.code !== rawInput.statusCode) return false;
    if (rawInput?.statusKind && task.status?.kind !== rawInput.statusKind) return false;
    if (rawInput?.urgency !== undefined && Number(task.urgency) !== Number(rawInput.urgency)) return false;
    // Full hydrated identities remain local. Filter every equal executor, not
    // the legacy first-person pointer, before projecting the agent response.
    const assignees = task.assignees ?? (task.assignee ? [task.assignee] : []);
    if (rawInput?.assigneeMemberId && !assignees.some((person) => readTaskMemberId(person) === String(rawInput.assigneeMemberId).toLowerCase())) return false;
    if (rawInput?.assigneeGroupId && !assignees.some((person) => readTaskGroupId(person) === String(rawInput.assigneeGroupId).toLowerCase())) return false;
    if (rawInput?.createdByMemberId && readTaskMemberId(task.createdBy) !== String(rawInput.createdByMemberId).toLowerCase()) return false;
    if (rawInput?.participantMemberId && !(task.participants ?? []).some((member) => readTaskMemberId(member) === String(rawInput.participantMemberId).toLowerCase())) return false;
    if (rawInput?.participantGroupId && !(task.participants ?? []).some((participant) => readTaskGroupId(participant) === String(rawInput.participantGroupId).toLowerCase())) return false;

    if (personal) {
      const assigned = assignees.some((person) => readTaskMemberId(person) === viewerMemberId
        || viewerGroupIds.has(readTaskGroupId(person)));
      const created = readTaskMemberId(task.createdBy) === viewerMemberId;
      const participant = (task.participants ?? []).some((candidate) => (
        readTaskMemberId(candidate) === viewerMemberId
        || viewerGroupIds.has(readTaskGroupId(candidate))
      ));
      if (relation === "assigned" && !assigned) return false;
      if (relation === "created" && !created) return false;
      if (relation === "participant" && !participant) return false;
      if (relation === "all" && !assigned && !created && !participant) return false;
    }

    const dueDate = typeof task.dueAt === "string" ? task.dueAt.slice(0, 10) : null;
    if (rawInput?.dueDateFrom && (!dueDate || dueDate < rawInput.dueDateFrom)) return false;
    if (rawInput?.dueDateTo && (!dueDate || dueDate > rawInput.dueDateTo)) return false;
    const dueState = String(rawInput?.dueState || "any");
    if (!matchesContextTaskDueState({
      // Hydrated task status carries the current project setting. Older
      // snapshots without the flag retain their prior date-filter behavior.
      deadlineTrackingStopped: task.status?.stopDeadlineTracking === true,
      dueDate,
      dueState,
      statusKind: task.status?.kind ?? "",
      todayDate: today,
    })) return false;

    const controls = Array.isArray(task.controls) ? task.controls : [];
    if ((rawInput?.controlDateFrom || rawInput?.controlDateTo) && !controls.some((control) => {
      const date = String(control?.controlDate || control?.date || "").slice(0, 10);
      return date
        && (!rawInput.controlDateFrom || date >= rawInput.controlDateFrom)
        && (!rawInput.controlDateTo || date <= rawInput.controlDateTo);
    })) return false;

    if (query) {
      const project = (mirror.projects ?? []).find(candidate => candidate.id === record.projectId)
        ?? { name: projectNameById.get(record.projectId), slug: record.projectSlug };
      if (!buildContextTaskListSearchText(record.number, task, project).includes(query)) return false;
    }
    return true;
  });

  if (personal) {
    const date = ({ taskListEntry, payload }) => {
      const dueAt = (payload?.task ?? taskListEntry)?.dueAt;
      return typeof dueAt === "string" && dueAt ? dueAt.slice(0, 10) : "9999-12-31";
    };
    tasks.sort((left, right) => (
      date(left).localeCompare(date(right)) || String(right.id).localeCompare(String(left.id))
    ));
  }

  const records = tasks.slice(offset, offset + limit);
  return { records, projectSlug, matchesProjectScope, archiveState, relation,
    pagination: { limit, offset, total: tasks.length, hasMore: offset + records.length < tasks.length } };
};

const listTasksFromMirror = (mirror, rawInput, { personal = false } = {}) => {
  const { records, projectSlug, matchesProjectScope, archiveState, relation, pagination } =
    mirror.taskListPage ?? selectTaskListPage(mirror, rawInput, personal);
  const page = records.map(record => buildLocalListedTask(mirror, record, rawInput));
  const filters = {
    statusCode: rawInput?.statusCode ?? null,
    statusKind: rawInput?.statusKind ?? null,
    ...(personal
      ? {}
      : {
          assigneeMemberId: rawInput?.assigneeMemberId ?? null,
          assigneeGroupId: rawInput?.assigneeGroupId ?? null,
          createdByMemberId: rawInput?.createdByMemberId ?? null,
          participantMemberId: rawInput?.participantMemberId ?? null,
          participantGroupId: rawInput?.participantGroupId ?? null,
        }),
    urgency: rawInput?.urgency ?? null,
    dueDateFrom: rawInput?.dueDateFrom ?? null,
    dueDateTo: rawInput?.dueDateTo ?? null,
    dueState: rawInput?.dueState ?? "any",
    controlDateFrom: rawInput?.controlDateFrom ?? null,
    controlDateTo: rawInput?.controlDateTo ?? null,
    query: rawInput?.query ?? null,
  };

  return personal
    ? {
        company: buildLocalCompanySummary(mirror.company),
        viewer: mirror.viewer,
        relation,
        archiveState,
        projectSlug: projectSlug
          ? (mirror.projects ?? []).find((project) => project.id === page[0]?.project?.id)?.slug
            ?? page[0]?.project?.slug
            ?? projectSlug
          : null,
        filters,
        tasks: page,
        pagination,
      }
    : {
        company: buildLocalCompanySummary(page[0]?.company ?? mirror.company),
        project: buildLocalProjectSummary(page[0]?.project
          ?? (mirror.projects ?? []).find((project) => matchesProjectScope({
            projectId: project.id,
            projectSlug: project.slug,
          }))
          ?? null),
        archiveState,
        filters,
        tasks: page,
        pagination,
      };
};

const searchTasksFromMirror = (mirror, rawInput) => {
  const queries = normalizeBoundedStringArray(rawInput?.queries, "queries", 12, 500);
  if (queries.length === 0) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "At least one lexical task search query is required.",
    );
  }
  const companySlugs = normalizeBoundedStringArray(
    rawInput?.companySlugs,
    "companySlugs",
    50,
    120,
  ).map((slug) => slug.toLowerCase());
  if (
    companySlugs.length !== 1
    || companySlugs[0] !== mirror.company.slug.toLowerCase()
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_COMPANY_MISMATCH",
      "One encrypted local search call must target exactly the selected company.",
    );
  }
  const requestedProjects = Array.isArray(rawInput?.projectSlugs)
    ? rawInput.projectSlugs.map((slug) => String(slug || "").trim()).filter(Boolean)
    : [];
  const projectMatchers = requestedProjects.map((slug) => buildMirrorProjectScopeMatcher(mirror, slug));
  const canonicalProjectSlugs = [...new Set(requestedProjects.map((slug) => {
    const matches = buildMirrorProjectScopeMatcher(mirror, slug);
    const project = (mirror.projects ?? []).find((candidate) => matches({
      projectId: candidate.id,
      projectSlug: candidate.slug,
    }));
    return project?.slug ?? slug;
  }))];
  const limit = Math.max(1, Math.min(100, Math.trunc(Number(rawInput?.limit) || 20)));
  const search = searchCompanyContextMirror(mirror, queries, limit, {
    maximumQueries: 12,
    maximumResults: 100,
    documentTypes: ["task"],
    includeMatchDetails: true,
    documentPredicate: projectMatchers.length === 0
      ? null
      : (document) => projectMatchers.some((matches) => matches(document.metadata ?? {})),
  });
  const tasks = search.results.map((result, resultRank) => {
    const record = (mirror.tasks ?? []).find((task) => task.id === result.taskId)
      ?? (mirror.tasks ?? []).find((task) => (
        task.projectSlug === result.projectSlug && task.number === result.taskNumber
      ));
    const project = (mirror.projects ?? []).find((candidate) => (
      candidate.id === result.projectId || candidate.slug === result.projectSlug
    )) ?? { id: result.projectId, slug: result.projectSlug, name: null };
    const number = result.taskNumber ?? record?.number;
    const publicPath = result.publicPath
      ?? `/${mirror.company.slug}/${result.projectSlug}/tasks/${number}/`;
    const parentTask = result.parentTask ? {
      id: result.parentTask.id,
      number: result.parentTask.number,
      title: result.parentTask.title,
      url: mirror.origin
        ? new URL(
            result.parentTask.publicPath
              ?? `/${mirror.company.slug}/${result.projectSlug}/tasks/${result.parentTask.number}/`,
            fippoServiceOrigin(mirror.origin),
          ).toString()
        : result.parentTask.publicPath
          ?? `/${mirror.company.slug}/${result.projectSlug}/tasks/${result.parentTask.number}/`,
    } : null;
    return {
      id: result.id,
      taskId: result.taskId ?? record?.id,
      number,
      title: result.title,
      url: mirror.origin ? new URL(publicPath, fippoServiceOrigin(mirror.origin)).toString() : publicPath,
      archivedAt: result.archivedAt ?? null,
      isArchived: Boolean(result.isArchived || result.archivedAt),
      company: buildLocalCompanySummary(mirror.company),
      project: {
        id: project.id,
        slug: project.slug,
        name: project.name,
        url: mirror.origin
          ? new URL(project.publicPath ?? `/${mirror.company.slug}/${project.slug}/`, fippoServiceOrigin(mirror.origin)).toString()
          : project.publicPath ?? `/${mirror.company.slug}/${project.slug}/`,
      },
      parentTask,
      matches: (result.matches ?? []).map((match) => ({
        ...match,
        resultRank,
        source: match.source.replace(/^task-/u, ""),
      })),
      matchedQueries: result.matchedQueries,
      matchCount: result.matchCount ?? 0,
    };
  });
  return {
    searchMode: "lexical",
    rankingPolicyVersion: CONTEXT_SEARCH_RANKING_POLICY_VERSION,
    scope: { companySlugs: [mirror.company.slug], projectSlugs: canonicalProjectSlugs },
    queries: search.queries,
    tasks,
    pagination: {
      limit,
      total: search.pagination.total,
      returned: tasks.length,
      hasMore: search.pagination.hasMore,
    },
  };
};

const resolveLocalAgentSkillScope = (mirror, rawProjectSlug) => {
  if (!rawProjectSlug) {
    return { project: null, skills: mirror.agentSkills?.company ?? [] };
  }
  const matchesProjectScope = buildMirrorProjectScopeMatcher(mirror, rawProjectSlug);
  const project = (mirror.projects ?? []).find((candidate) => matchesProjectScope({
    projectId: candidate.id,
    projectSlug: candidate.slug,
  }));
  if (!project) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_RESULT_NOT_FOUND",
      "Project was not found or is not available in the current local company snapshot.",
    );
  }
  const scope = (mirror.agentSkills?.projects ?? []).find((candidate) => (
    candidate.projectId === project.id
  ));
  return { project, skills: scope?.skills ?? [] };
};

const searchAgentGuidanceFromMirror = (mirror, rawInput, categorizedLimit, skillQueries) => {
  const query = normalizeBoundedString(rawInput?.query, "query", 500);
  const hints = Array.isArray(rawInput?.hints)
    ? rawInput.hints.slice(0, 12).map((hint) => normalizeBoundedString(hint, "hint", 120))
    : [];
  const limit = Math.max(1, Math.min(10, Math.trunc(Number(rawInput?.limit) || 5)));
  const { project, skills } = resolveLocalAgentSkillScope(mirror, rawInput?.projectSlug);
  const procedures = (mirror.agentProcedures ?? []).filter((procedure) => (
    procedure?.kind === "procedure"
    && procedure?.procedure?.state === "published"
    && (!procedure.project || (project && procedure.project.id === project.id))
  ));
  const enabledSkills = skills.filter((skill) => skill.enabled !== false);
  const documents = [
    ...enabledSkills.map((skill) => ({ ...skill, kind: "skill", source: skill })),
    ...procedures.map((procedure) => ({
      ...procedure.revision, id: procedure.procedure.id, catalogSlug: procedure.procedure.id,
      kind: "procedure", source: procedure,
    })),
  ];
  const rankingInput = { query, hints, limit,
    exactSlugs: Array.isArray(rawInput?.exactSlugs) ? rawInput.exactSlugs : [] };
  const ranked = categorizedLimit === undefined
    ? rankAgentSkillSearchDocuments(documents, rankingInput)
    : rankCategorizedAgentGuidance(documents, { ...rankingInput, categorizedLimit });

  return {
    company: buildLocalCompanySummary(mirror.company),
    project: project ? { id: project.id, slug: project.slug, name: project.name } : null,
    query: { text: query, hints },
    guidance: ranked.map(({ skill: document, matchedTerms, matchedFields }, index) => {
      const match = { rank: index + 1, matchedTerms, matchedFields };
      if (document.kind === "procedure") {
        const procedure = document.source;
        return {
          kind: "procedure",
          id: procedure.procedure.id,
          title: procedure.revision.title,
          description: procedure.revision.description,
          project: procedure.project,
          publishedRevisionNumber: procedure.procedure.publishedRevisionNumber,
          publishedContentSha256: procedure.procedure.publishedContentSha256,
          publicPath: procedure.procedure.publicPath,
          match,
        };
      }
      const skill = document.source;
      return {
        kind: "skill",
        id: skill.id,
        catalogSlug: skill.catalogSlug,
        title: skill.title,
        description: skill.description,
        version: skill.version,
        catalogVisibility: skill.catalogVisibility,
        sources: skill.sources,
        integrationRouting: skill.integrationRouting,
        readiness: skill.readiness,
        // The native snapshot already projects only readiness metadata. Keep
        // this boundary defensive so a future mirror field cannot expose
        // connection configuration or credentials to model-visible search.
        connection: skill.connection
          ? {
              status: skill.connection.status,
              configured: skill.connection.configured === true,
            }
          : null,
        match,
      };
    }),
    exactReadTools: {
      skill: "get_agent_skill",
      procedure: "get_agent_procedure",
    },
    // Reuse the same mirror snapshot without exposing aliases or routing
    // unencrypted name queries through the remote provider.
    ...(skillQueries ? { named: resolveNamedAgentSkills(enabledSkills, skillQueries,
      { companySlug: mirror.company.slug, projectSlug: project?.slug }) } : {}),
    updatePolicy: "current",
  };
};

const getAgentProcedureFromMirror = (mirror, rawInput) => {
  const procedureId = normalizeUuid(rawInput?.procedureId, "procedureId");
  const { project } = resolveLocalAgentSkillScope(mirror, rawInput?.projectSlug);
  const procedure = (mirror.agentProcedures ?? []).find((candidate) => (
    candidate?.kind === "procedure"
    && candidate?.procedure?.id === procedureId
    && candidate?.procedure?.state === "published"
    && (candidate.project?.id ?? null) === (project?.id ?? null)
  ));
  if (!procedure) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_RESULT_NOT_FOUND",
      "Published Agent Procedure was not found in the current local company snapshot.",
    );
  }
  return structuredClone(procedure);
};

// The selected mirror already has live company ACL and OAuth-filtered catalogs.
// Cross-company discovery must not pick a business scope implicitly; keep the
// guidance result visibly unresolved while preserving independent materials.
const searchUnifiedGuidanceFromMirror = (mirror, rawInput) => {
  const both = (status) => ({ guidance: status, skills: status });
  // Continuations may arrive without native Zod validation. Reject malformed
  // new fields before reading catalog data instead of silently widening scope.
  const { skillQueries } = rawInput;
  if (skillQueries !== undefined && (!Array.isArray(skillQueries)
      || skillQueries.length < 1 || skillQueries.length > MAX_NAMED_SKILL_QUERIES)) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "skillQueries must contain one to three service names.");
  }
  const input = {
    ...rawInput,
    ...(skillQueries !== undefined ? { skillQueries: skillQueries.map((name) => normalizeBoundedString(name, "skill query", 120)) } : {}),
    ...(rawInput.intent !== undefined ? { intent: normalizeBoundedString(rawInput.intent, "intent", 500) } : {}),
    ...(rawInput.projectSlug !== undefined ? { projectSlug: normalizeBoundedString(rawInput.projectSlug, "projectSlug", 120) } : {}),
  };
  if (input.guidanceLimit !== undefined
      && (!Number.isInteger(input.guidanceLimit) || input.guidanceLimit < 1 || input.guidanceLimit > 5)) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "guidanceLimit must be an integer from 1 to 5.");
  }
  const companies = [...new Set((input.companySlugs ?? []).map((slug) => String(slug).trim().toLowerCase()))];
  if (input.projectSlug && companies.length !== 1) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "projectSlug requires exactly one companySlugs entry.");
  }
  if (companies.length !== 1) return both({ status: "requires_scope" });
  if (companies[0] !== mirror.company.slug) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_RESULT_NOT_FOUND", "Company does not match the selected mirror.");
  }
  if (!mirror.agentSkills) return both({ status: "unavailable", code: "MCP_INSUFFICIENT_SCOPE", requiredScope: "mcp:workspaces:read" });
  if (Array.isArray(mirror.company.enabledModules) && !mirror.company.enabledModules.includes("agent-workspaces")) {
    return both({ status: "unavailable", code: "AGENT_WORKSPACES_MODULE_DISABLED" });
  }
  if (input.projectSlug && !(mirror.projects ?? []).some((project) => project.slug === input.projectSlug)) {
    return both({ status: "unavailable", code: "GUIDANCE_SCOPE_UNAVAILABLE" });
  }
  const search = searchAgentGuidanceFromMirror(mirror, { ...input, ...guidanceSearchInput(input) },
    getCategorizedGuidanceLimit(input.guidanceLimit), input.skillQueries);
  // Legacy backends can return a manifest without the opted-in projection.
  // Keep usable material/skill results, but distinguish unavailable rules from
  // a searched empty list. Never attempt to derive ACL from sidebar projects.
  const rules = Array.isArray(mirror.agentSearchRules) ? { status: "searched",
    ...searchAgentRuleDocuments(mirror.agentSearchRules.filter((rule) => rule.type !== "project"
      || !input.projectSlug || rule.projectSlug === input.projectSlug), input.queries),
  } : { status: "unavailable" };
  return compactCategorizedSearchGuidance(search.guidance, {
    companySlug: mirror.company.slug, projectSlug: search.project?.slug,
  }, rules, input.guidanceLimit, search.named);
};

// A task-derived project title is not project-wide inventory permission.
// The server records successful native list scopes even when they have zero
// rows, so a denied scope cannot silently become a successful empty page.
const assertInventoryScopeAccess = (mirror, type, rawInput) => {
  if (mirror.contextInventoryVersion !== 1 || !["contact", "registry", "workspace"].includes(type)) return;
  const projectSlug = rawInput?.projectSlug;
  if (projectSlug) {
    const project = resolveMirrorProjectBySlug(mirror, projectSlug);
    if (!project) throw new TrelioLocalContextError("LOCAL_CONTEXT_RESULT_NOT_FOUND", "Project is absent from the current inventory.");
    if (!mirror.inventoryAccess?.projectIds?.includes(project.id))
      throw new TrelioLocalContextError("MCP_PROJECT_METADATA_ACCESS_REQUIRED", "Project-level access is required to list this scope.");
  } else if (type !== "contact" && mirror.inventoryAccess?.company !== true) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_ACCESS_DENIED", "Company-wide inventory access is required.");
  }
};

const listDomainDocumentsFromMirror = (mirror, type, rawInput) => {
  assertInventoryScopeAccess(mirror, type, rawInput);
  const query = String(rawInput?.query || "").trim();
  const projectSlug = rawInput?.projectSlug ? String(rawInput.projectSlug).trim() : null;
  const matchesProjectScope = buildMirrorProjectScopeMatcher(mirror, projectSlug);
  const offset = Math.max(0, Math.trunc(Number(rawInput?.offset) || 0));
  const limit = Math.max(1, Math.min(type === "contact" ? 500 : 100, Math.trunc(Number(rawInput?.limit) || 20)));
  const items = (mirror.contextDocuments ?? []).filter((document) => {
    if (document.type !== type || !matchesProjectScope(document)) return false;
    // Unlike aggregate contacts, an omitted registry project means company
    // ownership; it must not pick an identically named project registry.
    if (type === "registry" && !projectSlug && (document.projectId || document.projectSlug)) return false;
    const payload = document.payload ?? {};
    if (rawInput?.includeArchived !== true) {
      const archived = Boolean(
        payload?.page?.archivedAt
        || payload?.contact?.isArchived
        || payload?.registry?.state === "archived"
        || payload?.meeting?.archivedAt,
      );
      if (archived) return false;
    }
    if (type === "contact" && rawInput?.kind && payload?.contact?.kind !== rawInput.kind) return false;
    if (type === "meeting") {
      const occurredAt = String(payload?.meeting?.occurredAt || "");
      if (rawInput?.occurredFrom && occurredAt < rawInput.occurredFrom) return false;
      if (rawInput?.occurredTo && occurredAt > rawInput.occurredTo) return false;
    }
    // Keep the query-free native catalog order supplied by the manifest. A
    // local Intl collation must not reorder server pages after filtering.
    return matchesContextListDocument(type, payload, query);
  }).map((document) => ({
    id: document.id,
    resultId: `context:${document.type}:${document.id}`,
    type: document.type,
    title: document.title,
    projectSlug: document.projectSlug ?? null,
    revisionToken: document.revisionToken,
    summary: (() => {
      const summary = document.payload?.[type === "knowledge_page" ? "page" : type === "regular_work" ? "set" : type] ?? null;
      if (type !== "contact" || mirror.contextInventoryVersion !== 1 || !summary) return summary;
      // Contact matching uses its complete description, while native catalog
      // output exposes only a 180-character preview. A protected marker cannot
      // be truncated on the backend; project after local hydration instead.
      const { descriptionPlainText, ...catalog } = summary;
      return { ...catalog, descriptionPreview: sliceUtf16CodePoints(String(descriptionPlainText ?? "")
        .trim().replace(/\s+/gu, " "), 0, 180) };
    })(),
  }));
  return {
    schemaVersion: 1,
    provider: "local_company_context",
    company: buildLocalCompanySummary(mirror.company),
    generation: mirror.generation,
    offset,
    limit,
    total: items.length,
    hasMore: offset + limit < items.length,
    items: items.slice(offset, offset + limit),
  };
};

const searchMeetingsFromMirror = (mirror, rawInput) => {
  const query = normalizeBoundedString(rawInput?.query, "query", 500);
  if (query.length < 2) throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Meeting query must contain at least two characters.");
  const limit = Math.max(1, Math.min(50, Math.trunc(Number(rawInput?.limit) || 5)));
  const timestamp = (value, field) => {
    if (value === undefined || value === null) return null;
    const instant = Date.parse(value);
    if (!Number.isFinite(instant)) throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", `${field} must be a valid timestamp.`);
    return instant;
  };
  const from = timestamp(rawInput?.occurredFrom, "occurredFrom"), to = timestamp(rawInput?.occurredTo, "occurredTo");
  if (from !== null && to !== null && from > to) throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "occurredFrom must not be later than occurredTo.");
  const search = searchCompanyContextMirror(mirror, [query], limit, {
    maximumResults: 50,
    includeArchivedMeetings: rawInput?.includeArchived === true,
    documentTypes: ["meeting"],
    // ISO strings with offsets or optional milliseconds are not lexically
    // ordered instants. Parse request bounds once, then compare canonical time.
    documentPredicate: (document) => {
      const occurred = Date.parse(document.metadata?.occurredAt);
      return (from === null || occurred >= from) && (to === null || occurred <= to);
    },
  });
  return {
    schemaVersion: 1,
    provider: "local_company_context",
    company: buildLocalCompanySummary(mirror.company),
    generation: mirror.generation,
    offset: 0,
    limit,
    total: search.pagination.total,
    hasMore: search.pagination.hasMore,
    items: search.results.map((result) => ({
      id: result.contextDocumentId,
      resultId: result.id,
      type: "meeting",
      title: result.title,
      projectSlug: null,
      revisionToken: result.revisionToken,
      summary: {
        id: result.contextDocumentId,
        title: result.title,
        occurredAt: result.occurredAt ?? null,
        state: result.meetingState ?? "draft",
        archivedAt: result.archivedAt ?? null,
      },
      preview: result.preview,
    })),
  };
};

const listRegularWorkFromMirror = (mirror, rawInput) => {
  if (String(rawInput?.companySlug || "").toLowerCase() !== mirror.company.slug.toLowerCase()) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_COMPANY_MISMATCH",
      "The regular-work catalog belongs to another company.",
    );
  }
  const documents = (mirror.contextDocuments ?? []).filter((document) => (
    document.type === "regular_work"
  ));
  const projectById = new Map((mirror.projects ?? []).map((project) => [project.id, project]));
  const canEditByProjectId = new Map(documents.map((document) => [
    document.projectId,
    Boolean(document.payload?.viewer?.canEdit),
  ]));
  const projects = mirror.regularWorkCatalog?.projects ?? [...projectById.values()].map((project) => ({
      ...buildLocalProjectSummary(project),
      // Company managers are authoritative for every visible project. For an
      // ordinary member, exact set reads prove edit access only for projects
      // already represented in this generation; unknown capability stays false.
      canEdit: Boolean(mirror.viewer?.canManageCompany || canEditByProjectId.get(project.id)),
      publicPath: project.publicPath
        ?? `/${encodeURIComponent(mirror.company.slug)}/${encodeURIComponent(project.slug)}/`,
  }));
  const offset = Math.max(0, Math.trunc(Number(rawInput?.offset) || 0));
  const limit = Math.max(1, Math.min(100, Math.trunc(Number(rawInput?.limit) || 20)));
  const sets = documents.map((document) => {
    const payload = document.payload ?? {};
    if (mirror.contextInventoryVersion === 1) return payload.catalogSummary;
    const set = payload.set ?? {};
    const items = Array.isArray(payload.items)
      ? payload.items.filter((item) => item?.state !== "archived")
      : [];
    const current = Array.isArray(payload.current) ? payload.current : [];
    return {
      id: set.id ?? document.id,
      title: set.title ?? document.title,
      project: buildLocalProjectSummary(payload.project ?? projectById.get(document.projectId)),
      schedule: set.schedule ?? null,
      state: set.state,
      revision: set.revision,
      itemCount: items.length,
      responsible: [...new Set(items.map((item) => item?.responsibleName).filter(Boolean))],
      current: {
        completed: current.filter((occurrence) => occurrence?.isDone).length,
        total: current.length,
      },
      hasProblem: current.some((occurrence) => occurrence?.state === "error")
        || Boolean(payload.preparation?.missing?.length),
      publicPath: set.publicPath,
      updatedAt: set.updatedAt,
    };
  });
  return {
    company: buildLocalCompanySummary(documents[0]?.payload?.company ?? mirror.company),
    projects,
    sets: sets.slice(offset, offset + limit),
    pagination: { limit, offset, total: sets.length, hasMore: offset + limit < sets.length },
    viewer: mirror.regularWorkCatalog?.viewer ?? {
      memberId: documents[0]?.payload?.viewer?.memberId ?? mirror.viewer?.memberId ?? null,
      canCreate: projects.some((project) => project.canEdit),
    },
  };
};

const getRegularWorkFromMirror = (mirror, rawInput) => {
  if (String(rawInput?.companySlug || "").toLowerCase() !== mirror.company.slug.toLowerCase()) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_COMPANY_MISMATCH",
      "The regular-work set belongs to another company.",
    );
  }
  const matchesProjectScope = buildMirrorProjectScopeMatcher(mirror, rawInput?.projectSlug || null);
  const document = (mirror.contextDocuments ?? []).find((candidate) => (
    candidate.type === "regular_work"
    && matchesProjectScope(candidate)
    // Страница продолжения содержит только { history }. Набор определяется
    // ID документа. Полный набор с первой страницей из кэша или старого
    // сервера нельзя выдавать за запрошенные более ранние периоды.
    && (rawInput.historyCursor !== undefined
      ? candidate.id === rawInput.setId && candidate.payload?.history && !candidate.payload.set
      : candidate.payload?.set?.id === rawInput.setId)
  ));
  if (!document) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_RESULT_NOT_FOUND",
      "The regular-work set is absent from the current ACL-filtered local company generation.",
    );
  }
  if (rawInput?.occurrenceId && document.payload?.occurrence?.id !== rawInput.occurrenceId) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_RESULT_NOT_FOUND",
      "The regular-work occurrence is absent from the current exact local projection.",
    );
  }
  // Unlike generic fetch, the native exact tool returns the domain payload
  // itself. The shared response projector can then defer history/options in
  // precisely the same shape as the plain-company MCP response.
  return document.payload;
};

const getDomainDocumentFromMirror = (
  mirror,
  type,
  predicate,
  knownInstructionLayerKeys = [],
) => {
  const document = (mirror.contextDocuments ?? []).find((candidate) => (
    candidate.type === type && predicate(candidate)
  ));
  if (!document) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_RESULT_NOT_FOUND",
      "The requested object is absent from the current ACL-filtered local company generation.",
    );
  }
  return fetchMirrorResult(
    mirror,
    `context:${document.type}:${document.id}`,
    knownInstructionLayerKeys,
  );
};

const getRegistryFromMirror = (mirror, rawInput) => {
  const input = rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)
    ? rawInput
    : {};
  const matchesProjectScope = buildMirrorProjectScopeMatcher(mirror, input.projectSlug || null);
  const result = getDomainDocumentFromMirror(
    mirror,
    "registry",
    (document) => (
      matchesProjectScope(document)
      && (input.projectSlug || (!document.projectId && !document.projectSlug))
      && (
        document.payload?.registry?.slug === input.registrySlug
        || document.payload?.registry?.slugAliases?.includes?.(input.registrySlug)
      )
    ),
    input.knownInstructionLayerKeys,
  );
  const payload = result.document.payload ?? {};
  const columns = Array.isArray(payload.registry?.columns) ? payload.registry.columns : [];
  const columnsByKey = new Map(columns.map((column) => [String(column?.key || ""), column]));
  const filterableColumnKeys = new Set(
    columns.filter((column) => column?.type !== "document").map((column) => String(column?.key || "")),
  );
  const filters = input.filters && typeof input.filters === "object" && !Array.isArray(input.filters)
    ? input.filters
    : {};
  const unknownFilterKey = Object.keys(filters).find((key) => !filterableColumnKeys.has(key));
  if (unknownFilterKey) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      columnsByKey.get(unknownFilterKey)?.type === "document"
        ? `Registry document column "${unknownFilterKey}" does not support exact filtering.`
        : `Unknown registry filter column "${unknownFilterKey}".`,
    );
  }
  if (input.sortKey && !columnsByKey.has(input.sortKey)) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      `Unknown registry sort column "${input.sortKey}".`,
    );
  }
  if (input.sortKey && columnsByKey.get(input.sortKey)?.type === "document") {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      `Registry document column "${input.sortKey}" does not support sorting.`,
    );
  }

  const query = String(input.query || "").trim();
  const rows = (payload.rows ?? []).filter((row) => {
    if (input.includeArchivedRows !== true && row?.isArchived) return false;
    if (!matchesContextRegistryRowQuery(row, columns, query)) return false;
    return Object.entries(filters).every(([key, expected]) => {
      const actual = row?.values?.[key];
      return expected === null ? actual === null || actual === undefined : String(actual) === String(expected);
    });
  });

  const sortKey = input.sortKey ? String(input.sortKey) : null;
  const sortColumn = sortKey ? columnsByKey.get(sortKey) : null;
  rows.sort((left, right) => compareContextRegistryRows(left, right, sortColumn, input.sortDirection === "desc"));

  const offset = Math.max(0, Math.trunc(Number(input.offset) || 0));
  const limit = Math.max(1, Math.min(500, Math.trunc(Number(input.limit) || 100)));
  const historyLimit = Math.max(1, Math.min(200, Math.trunc(Number(input.historyLimit) || 50)));
  const pageRows = rows.slice(offset, offset + limit);
  return {
    ...result,
    document: {
      ...result.document,
      payload: {
        ...payload,
        registry: {
          ...payload.registry,
          rowCount: rows.length,
          technicalRowCount: rows.filter((row) => row?.isTechnical).length,
        },
        rows: pageRows,
        page: { offset, limit, total: rows.length },
        technicalRowCount: rows.filter((row) => row?.isTechnical).length,
        history: Array.isArray(payload.history) ? payload.history.slice(0, historyLimit) : [],
      },
    },
  };
};

const listWorkspacesFromMirror = (mirror, rawInput) => {
  assertInventoryScopeAccess(mirror, "workspace", rawInput);
  const projectSlug = rawInput?.projectSlug ? String(rawInput.projectSlug).trim() : null;
  const project = projectSlug ? resolveMirrorProjectBySlug(mirror, projectSlug) : null;
  if (projectSlug && !project) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_RESULT_NOT_FOUND",
      "Project is absent from the current local company generation.",
    );
  }
  const workspacesById = new Map((mirror.workspaces ?? []).map((workspace) => [workspace.id, workspace]));
  const workspaces = (mirror.workspaceEntries ?? []).filter((workspace) => {
    if (workspace.state === "deleted") return false;
    if (rawInput?.includeArchived !== true && workspace.state !== "active") return false;
    if (!project) return workspace.ownerScope === "company";

    // The primary project remains the rules/lifecycle owner, but every exact
    // project link expands discovery. The server includes these internal IDs
    // because deduplicating the company manifest would otherwise erase a
    // secondary many-to-many relation.
    return workspace.accessibleThroughProjectIds?.includes(project.id)
      || workspace.project?.id === project.id;
  }).map((workspace) => ({
    ...workspace,
    // The encrypted manifest keeps catalog cards and accepted repositories in
    // separate arrays. Join by exact Workspace UUID before model projection so
    // the compact inventory can retain the accepted revision without a nested
    // repository DTO or a plaintext server read.
    acceptedHead: workspace.acceptedHead
      ?? workspace.repository?.acceptedHead
      ?? workspacesById.get(workspace.id)?.acceptedHead
      ?? null,
  }));
  const offset = Math.max(0, Math.trunc(Number(rawInput?.offset) || 0));
  const limit = Math.max(1, Math.min(100, Math.trunc(Number(rawInput?.limit) || 20)));
  return {
    schemaVersion: 1,
    provider: "local_company_context",
    owner: {
      scope: project ? "project" : "company",
      company: buildLocalCompanySummary(mirror.company),
      project: buildLocalProjectSummary(project),
    },
    generation: mirror.generation,
    workspaces: workspaces.slice(offset, offset + limit),
    pagination: { limit, offset, total: workspaces.length, hasMore: offset + limit < workspaces.length },
  };
};

// Native exact reads and search/fetch use one locator grammar. A structural
// reference chooses an object only: scope ACL and revisions still come from
// the current native endpoint. Historical aliases are resolved from the same
// domain inventory, never from a different company's search result.
const CONTEXT_DOCUMENT_TOOLS = new Map([
  ["get_contact", "contact"], ["get_knowledge_base_page", "knowledge_page"],
  ["get_registry", "registry"], ["get_regular_work", "regular_work"], ["get_meeting", "meeting"],
]);
const CONTEXT_LIST_TOOLS = new Map([
  ["list_contacts", "contact"], ["list_knowledge_base_pages", "knowledge_page"],
  ["list_registries", "registry"], ["list_regular_work", "regular_work"],
]);
const parseContextFetchLocator = rawId => {
  // У файлов свой декодер с лимитом URI-кодированного пути. Этот маршрут
  // подбирает только структурированные документы, поэтому путь ему не нужен.
  if (typeof rawId !== "string" || rawId.trimStart().startsWith("workspace-file:")) return null;
  const id = normalizeBoundedString(rawId, "resultId", 4096);
  const parts = id.split(":").map(decodeMirrorDocumentIdPart);
  if (parts[0] === "context" && parts.length === 3 && [...CONTEXT_DOCUMENT_TOOLS.values()].includes(parts[1]))
    return { type: parts[1], documentId: parts[2], anyProject: true };
  if (parts[0] === "contact" && parts.length === 3)
    return { type: "contact", companySlug: parts[1], documentId: parts[2] };
  if (parts[0] === "meeting" && parts.length === 2) return { type: "meeting", documentId: parts[1] };
  if (parts[0] === "knowledge-page" && parts.length === 3)
    return { type: "knowledge_page", companySlug: parts[1], pageSlug: parts[2] };
  if (parts[0] === "registry" && parts[2] === "company" && parts.length === 4)
    return { type: "registry", companySlug: parts[1], projectSlug: null, registrySlug: parts[3] };
  if (parts[0] === "registry" && parts[2] === "project" && parts.length === 5)
    return { type: "registry", companySlug: parts[1], projectSlug: parts[3], registrySlug: parts[4] };
  if (/^(?:https?:\/\/|\/)/u.test(id)) {
    const locator = parseMirrorDocumentUrl(id);
    if (CONTEXT_DOCUMENT_TOOLS.has(({ contact: "get_contact", knowledge_page: "get_knowledge_base_page",
      registry: "get_registry", regular_work: "get_regular_work", meeting: "get_meeting" })[locator?.type])) {
      return { ...locator, documentId: locator.contactId ?? locator.setId };
    }
  }
  return null;
};

const contextDocumentLocator = (nativeTool, input) => {
  if (nativeTool === "fetch") return parseContextFetchLocator(input?.id ?? input?.resultId);
  const type = CONTEXT_DOCUMENT_TOOLS.get(nativeTool);
  return type ? { ...input, type, documentId: input?.contactId ?? input?.meetingId ?? input?.setId } : null;
};

const matchesContextDocumentScope = (mirror, document, locator) => {
  const matchesProject = buildMirrorProjectScopeMatcher(mirror, locator.projectSlug || null);
  return matchesProject(document) && (locator.type !== "registry" || locator.anyProject
    || locator.projectSlug || (!document.projectId && !document.projectSlug));
};

const selectContextDocument = (mirror, locator) => {
  if (locator.companySlug) assertMirrorDocumentCompany(mirror, locator.companySlug);
  return (mirror.contextDocuments ?? []).find(document => {
    if (document.type !== locator.type || !matchesContextDocumentScope(mirror, document, locator)) return false;
    if (locator.documentId) return document.id === locator.documentId;
    const slug = locator.registrySlug ?? locator.pageSlug;
    const summary = document.payload?.[locator.type === "knowledge_page" ? "page" : locator.type];
    if (summary?.slug === slug || summary?.slugAliases?.includes(slug) || `e-${document.id}` === slug) return true;
    // Old schema-2 mirrors carry only revision descriptors. Their protected
    // slug aliases reside in backend-selected referenceValues, not payloads.
    return (mirror.searchDocuments ?? []).some(projected => (
      projected?.metadata?.sourceType === locator.type
      && projected.metadata.contextDocumentId === document.id
      && collectText(projected.referenceValues).includes(String(slug))
    ));
  }) ?? null;
};

const taskIdsForLocators = (mirror, locators) => locators.map((locator) => (
  getTaskRecordFromMirror(mirror, locator).id
));

const selectNativeReadDetails = (mirror, nativeTool, input) => {
  if (nativeTool === "fetch") {
    const resultId = String(input?.id || input?.resultId || "");
    const locator = resultId.startsWith("task:") ? parseMirrorTaskResultId(resultId)
      : /^(?:https?:\/\/|\/)/u.test(resultId) ? parseMirrorDocumentUrl(resultId) : null;
    if (locator && (resultId.startsWith("task:") || locator.type === "task")) {
      assertMirrorDocumentCompany(mirror, locator.companySlug);
      return { taskIds: taskIdsForLocators(mirror, [locator]), documentIds: [] };
    }
  }
  if (["list_project_tasks", "list_my_tasks"].includes(nativeTool)) {
    const matchesProject = buildMirrorProjectScopeMatcher(mirror, input?.projectSlug || null);
    return { taskIds: (mirror.tasks ?? []).filter(matchesProject).map(task => task.id), documentIds: [] };
  }
  if (nativeTool === "get_task") return { taskIds: taskIdsForLocators(mirror, [input]), documentIds: [] };
  if (nativeTool === "get_tasks" || nativeTool === "get_task_instruction_page")
    return { taskIds: taskIdsForLocators(mirror, input.tasks ?? []), documentIds: [] };
  const listType = CONTEXT_LIST_TOOLS.get(nativeTool);
  if (listType) return { taskIds: [], documentIds: (mirror.contextDocuments ?? [])
    .filter(document => document.type === listType).map(document => document.id) };
  const locator = contextDocumentLocator(nativeTool, input);
  const document = locator ? selectContextDocument(mirror, locator) : null;
  return { taskIds: [], documentIds: document ? [document.id] : [] };
};

const hydrateMirrorForNativeRead = async ({ ready, nativeTool, input, signal }) => {
  if (nativeTool === "get_regular_work" && (input?.occurrenceId !== undefined || input?.historyCursor !== undefined)) {
    const matchesProject = buildMirrorProjectScopeMatcher(ready.mirror, input.projectSlug || null);
    const document = (ready.mirror.contextDocuments ?? []).find((candidate) => (
      candidate.type === "regular_work"
      && candidate.id === input.setId
      && matchesProject(candidate)
    ));
    if (!document) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_RESULT_NOT_FOUND",
        "The regular-work set is absent from the current ACL-filtered local company generation.",
      );
    }
    // Ни ветку конкретной проверки, ни страницу истории нельзя кэшировать
    // под общим ID набора. Следующий запрос может выбрать другие даты.
    const rawValue = await fetchContextDocumentProjection({
      origin: ready.requestOrigin,
      token: ready.token,
      companySlug: ready.mirror.company.slug,
      document,
      regularWorkSelection: input,
      signal,
    });
    const hydrated = await hydrateAgentCompanyEncryptedJson({
      value: rawValue,
      origin: ready.requestOrigin,
      token: ready.token,
      companyEncryption: ready.companyEncryption,
      signal,
    });
    return {
      ...ready.mirror,
      contextDocuments: (ready.mirror.contextDocuments ?? []).map((candidate) => (
        candidate.id === document.id && candidate.type === document.type
          ? hydrated.document
          : candidate
      )),
    };
  }
  // The versioned inventory has the same list filters available before any
  // detail IO. Freeze the page and its total together. The existing revision
  // refresh reruns this selection on the new manifest if a page task changes.
  const isTaskList = nativeTool === "list_my_tasks" || nativeTool === "list_project_tasks";
  // Legacy inventories lack the complete native board matching fields. Keep
  // their detail fallback; v2 explicitly guarantees the canonical list corpus.
  const needsDetailForMatching = ready.taskInventoryVersion !== 2 && (String(input?.query ?? "").trim()
    || input?.createdByMemberId || input?.assigneeMemberId || input?.participantMemberId);
  const taskListPage = isTaskList && ready.taskInventoryReady && !needsDetailForMatching
    ? selectTaskListPage(ready.mirror, input, nativeTool === "list_my_tasks")
    : null;
  // A negotiated domain inventory is the complete native LIST payload,
  // not a detail descriptor. Loading every body here would undo pagination
  // and make a one-row list depend on unrelated registry/history content.
  const hasListInventory = ready.mirror.contextInventoryVersion === 1 && CONTEXT_LIST_TOOLS.has(nativeTool);
  const selection = hasListInventory ? { taskIds: [], documentIds: [] } : taskListPage
    ? { taskIds: taskListPage.records.map(record => record.id), documentIds: [] }
    : selectNativeReadDetails(ready.mirror, nativeTool, input);
  let taskOverlay = ready.mirror;
  let contextOverlay = ready.mirror;
  if (selection.taskIds.length > 0) {
    taskOverlay = await hydrateMirrorTaskDetails({
      mirror: ready.mirror,
      taskIds: selection.taskIds,
      origin: ready.requestOrigin,
      token: ready.token,
      companyEncryption: ready.companyEncryption,
      signal,
    });
  }
  if (selection.documentIds.length > 0) {
    contextOverlay = await hydrateMirrorContextDetails({
      mirror: ready.mirror,
      documentIds: selection.documentIds,
      origin: ready.requestOrigin,
      token: ready.token,
      companyEncryption: ready.companyEncryption,
      signal,
    });
  }
  if (taskListPage) {
    const byId = new Map(taskOverlay.tasks.map(task => [task.id, task]));
    return {
      ...taskOverlay,
      taskListPage: { ...taskListPage, records: taskListPage.records.map(record => byId.get(record.id)) },
    };
  }
  if (taskOverlay === ready.mirror && contextOverlay === ready.mirror) return ready.mirror;
  return {
    ...ready.mirror,
    tasks: taskOverlay.tasks,
    contextDocuments: contextOverlay.contextDocuments,
    registryRowLocators: contextOverlay.registryRowLocators,
  };
};

/** Only revision-fenced reads belong inside this recovery boundary. A complete
 * immutable mirror can outlive a sibling write (or be a readable fallback while
 * its writer is busy). A native document 409 proves that locator stale; throw
 * away session freshness and join ONE fresh sync before hydrating again. The
 * original invocation signal/deadline still bounds both attempts. In particular
 * callers must keep payload uploads, proof submission and mutation POSTs OUTSIDE
 * this callback: a read conflict never permits replaying an uncertain write. */
export const hydrateNativeReadWithRevisionRefresh = async ({ origin, ready, nativeTool, input, signal, refreshReady }) => (
  readLocalProjectionWithRevisionRefresh({
    initialReady: ready,
    readProjection: current => {
      if (current.nativeProvider) throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_COMPANY_MISMATCH", "Company encryption changed during the read.");
      const binding = state => {
        const runtime = state.companyEncryption?.runtime;
        return [runtime?.company?.id, runtime?.scope?.id, runtime?.scope?.epoch,
          runtime?.scope?.publicEncryptionJwk, runtime?.device?.id];
      };
      // Registry write preparation still uses its originally admitted signer.
      // Refreshing a locator cannot silently switch its encryption recipient.
      if (!isDeepStrictEqual(binding(ready), binding(current))) throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_COMPANY_MISMATCH", "Company encryption binding changed during the read.");
      signal?.throwIfAborted();
      return hydrateMirrorForNativeRead({ ready: current, nativeTool, input, signal });
    },
    refreshReady: refreshReady ?? (() => refreshMirrorAfterRevisionConflict({ origin, ready, signal })),
  })
);

/** Prepare only domain evidence. Both registry rows and typed task fields can
 * be selected from an older immutable generation after a sibling write. Keep
 * their GETs inside the SAME one-refresh boundary, before any ciphertext upload
 * or mutation dispatch. Re-read every batch target from one refreshed mirror;
 * caller CAS, idempotency keys and the original operations remain untouched. */
export const hydrateLocalActionMirror = async ({ origin, ready, nativeTool, input, signal, refreshReady }) => {
  if (["upsert_registry_rows", "archive_registry_rows"].includes(nativeTool)) {
    return hydrateNativeReadWithRevisionRefresh({ origin, ready, nativeTool: "get_registry",
      input, signal, refreshReady });
  }
  if (LOCAL_ACTION_CUSTOM_FIELD_VALUE_TOOLS.has(nativeTool)) {
    const tasks = nativeTool === "batch_update_tasks" ? input.operations ?? [] : [input];
    return hydrateNativeReadWithRevisionRefresh({ origin, ready, nativeTool: "get_tasks",
      input: { tasks }, signal, refreshReady });
  }
  return ready.mirror;
};

// Reuse the exact encrypted reader and keep the full fetch representation
// separate. get_workspace pages file metadata; use an exact accepted file
// read or materialization for contents. No model-controlled path is decrypted.
const pageLocalWorkspaceFiles = (result, request) => {
  if (request !== undefined && !isMcpWorkspaceFilesPage(request)) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Invalid Workspace file continuation.");
  }
  const workspace = result.acceptedWorkspace;
  if (request && request.workspaceHead !== workspace?.acceptedHead) {
    throw new TrelioLocalContextError("WORKSPACE_OUTDATED", "The accepted Workspace revision changed. Restart get_workspace without filesPage.");
  }
  if (!workspace) return result;
  if (request && request.offset >= workspace.files.length) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "The file offset is outside the accepted Workspace revision.");
  }
  const offset = request?.offset ?? 0;
  // Legacy mirrors still carry search documents. Size the file metadata, not
  // their body/chunks. The exact reader skips downloading text in the first place.
  const inventory = workspace.files.map(({text: _text, chunks: _chunks, ...metadata}) => metadata);
  const page = buildMcpWorkspaceFilePage(inventory, offset);
  if (!page) throw new TrelioLocalContextError("LOCAL_CONTEXT_RESULT_TOO_LARGE", "One accepted file entry exceeds the file page budget.");
  const { files, nextOffset } = page;
  return { ...result, acceptedWorkspace: { ...workspace, files },
    ...(request || nextOffset !== null ? { filesPage: {
      workspaceHead: workspace.acceptedHead, offset, total: inventory.length,
      nextArguments: nextOffset === null ? null : { workspaceHead: workspace.acceptedHead, offset: nextOffset },
    } } : {}),
  };
};

export const handleNativeLocalContextRead = (mirror, nativeTool, rawArguments) => {
  const input = rawArguments && typeof rawArguments === "object" && !Array.isArray(rawArguments)
    ? rawArguments
    : {};
  if(nativeTool==='get_task_create_meta'){
    const metadata=mirror.taskCreateMeta;
    if(!metadata||metadata.companySlug!==mirror.company.slug||metadata.project?.slug!==input.projectSlug)
      throw new TrelioLocalContextError('LOCAL_CONTEXT_RESULT_NOT_FOUND','Exact project creation metadata is unavailable.');
    return {effectiveInstructions:buildLocalScopedEffectiveInstructions(mirror,metadata.project),...metadata};
  }
  if (nativeTool === "search") {
    // Validate and normalize formulations once for both material and guidance
    // discovery. Only unified search spends the category quotas.
    const context = searchCompanyContextMirror(mirror, input.queries, input.limit, { categorized: true });
    return {
      ...searchUnifiedGuidanceFromMirror(mirror, { ...input, queries: context.queries }),
      ...context,
    };
  }
  if (nativeTool === "search_tasks") return searchTasksFromMirror(mirror, input);
  if (nativeTool === "search_agent_secrets") return searchAgentSecretsFromMirror(mirror, input);
  if (nativeTool === "search_agent_guidance") return searchAgentGuidanceFromMirror(mirror, input);
  if (nativeTool === "get_agent_procedure") return getAgentProcedureFromMirror(mirror, input);
  if (nativeTool === "search_agent_workspace_files") {
    return searchWorkspaceFilesFromMirror(
      mirror,
      input.queries,
      input.limit,
    );
  }
  if (nativeTool === "fetch") {
    return fetchMirrorResult(mirror, input.id, input.knownInstructionLayerKeys);
  }
  if (nativeTool === "list_projects") {
    // Match native active discovery and its requested page. Administrator
    // mirrors may contain archives for historical search, but that does not
    // turn list_projects into an unpaged archive dump.
    return listCompanyContextMirror({ ...mirror, projects: (mirror.projects ?? []).filter(project => !project.isArchived) },
      "projects", input.offset ?? 0, input.limit ?? 20);
  }
  if (nativeTool === "list_project_tasks") return listTasksFromMirror(mirror, input);
  if (nativeTool === "list_my_tasks") return listTasksFromMirror(mirror, input, { personal: true });
  if (nativeTool === "get_task") {
    return buildLocalExactTaskRead(mirror, [input], input.knownInstructionLayerKeys);
  }
  if (nativeTool === "get_tasks") {
    if (!Array.isArray(input.tasks) || input.tasks.length < 2 || input.tasks.length > 20) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "get_tasks requires from 2 to 20 exact task locators.",
      );
    }
    return buildLocalExactTaskRead(mirror, input.tasks, input.knownInstructionLayerKeys);
  }
  if (nativeTool === "get_task_instruction_page") {
    if (!Array.isArray(input.tasks) || input.tasks.length < 1 || input.tasks.length > 20) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "get_task_instruction_page requires from 1 to 20 exact task locators.",
      );
    }
    return buildLocalExactTaskRead(mirror, input.tasks, input.knownInstructionLayerKeys, {
      expectedCatalogRevisionKey: input.expectedCatalogRevisionKey,
      pageIndex: input.pageIndex,
      pageSize: input.pageSize,
    });
  }
  if (nativeTool === "list_workspaces") return listWorkspacesFromMirror(mirror, input);
  if (nativeTool === "get_workspace") {
    return pageLocalWorkspaceFiles(fetchMirrorResult(
      mirror, `workspace:${input.workspaceId}`, input.knownInstructionLayerKeys,
    ), input.filesPage);
  }
  if (nativeTool === "list_knowledge_base_pages") {
    return listDomainDocumentsFromMirror(mirror, "knowledge_page", input);
  }
  if (nativeTool === "get_knowledge_base_page") {
    return getDomainDocumentFromMirror(
      mirror,
      "knowledge_page",
      (document) => (
        document.payload?.page?.slug === input.pageSlug
        || document.payload?.page?.slugAliases?.includes?.(input.pageSlug)
      ),
      input.knownInstructionLayerKeys,
    );
  }
  if (nativeTool === "list_contacts") return listDomainDocumentsFromMirror(mirror, "contact", input);
  if (nativeTool === "get_contact") {
    return getDomainDocumentFromMirror(
      mirror,
      "contact",
      (document) => document.id === input.contactId,
      input.knownInstructionLayerKeys,
    );
  }
  if (nativeTool === "list_registries") return listDomainDocumentsFromMirror(mirror, "registry", input);
  if (nativeTool === "get_registry") return getRegistryFromMirror(mirror, input);
  if (nativeTool === "list_regular_work") return listRegularWorkFromMirror(mirror, input);
  if (nativeTool === "get_regular_work") return getRegularWorkFromMirror(mirror, input);
  if (nativeTool === "search_meetings") return searchMeetingsFromMirror(mirror, input);
  if (nativeTool === "get_meeting") {
    return getDomainDocumentFromMirror(
      mirror,
      "meeting",
      (document) => document.id === input.meetingId,
      input.knownInstructionLayerKeys,
    );
  }
  if (nativeTool === "get_agent_workspace_file") {
    return getWorkspaceFileFromMirror(mirror, input);
  }
  throw new TrelioLocalContextError(
    "LOCAL_CONTEXT_INVALID_INPUT",
    `The local provider does not implement native read "${nativeTool}".`,
  );
};

const decodeMirrorDocumentIdPart = (value) => {
  try {
    return decodeURIComponent(value);
  } catch {
    // Match native MCP document-id compatibility: malformed percent escapes
    // remain literal and will subsequently fail the exact mirror lookup.
    return value;
  }
};

const assertMirrorDocumentCompany = (mirror, companySlug) => {
  if (companySlug !== mirror.company.slug) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "Document result company changed.",
    );
  }
};

/** One structural task-reference grammar for mirror and fresh source reads.
 * A locator never grants company/project ACL or resolves historical aliases.
 */
const parseMirrorTaskResultId = (resultId) => {
  const suffix=resultId.slice("task:".length);
  const parts=(suffix.includes("/")?suffix.split("/"):suffix.split(":")).map(decodeMirrorDocumentIdPart);
  if(parts.length!==3)throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT","Invalid task result id.");
  return {companySlug:parts[0],projectSlug:parts[1],taskNumber:Number(parts[2])};
};

const parseMirrorDocumentUrl = (resultId) => {
  let parsedUrl;
  try {
    // Native `fetch` treats an absolute URL as a structural Trelio locator; it
    // never contacts that URL. Parse an absolute URL without a base first:
    // immutable encrypted mirror generations can outlive a plugin upgrade,
    // and their legacy `origin` field must not be able to invalidate an
    // otherwise canonical link. Root-relative compatibility uses a fixed
    // non-routable base because only pathname structure is consumed below.
    parsedUrl = new URL(resultId);
  } catch {
    try {
      parsedUrl = new URL(resultId, "https://trelio.invalid");
    } catch {
      return null;
    }
  }
  const pathParts = parsedUrl.pathname
    .split("/")
    .filter(Boolean)
    .map(decodeMirrorDocumentIdPart);

  // This reserved catalog route precedes the generic project matcher.
  // A missing or malformed card id must never select a namesake project.
  if (pathParts[1] === "workspaces" && pathParts[2] === "catalog") {
    return {
      type: "workspace",
      companySlug: pathParts[0],
      workspaceId: normalizeUuid(pathParts.length === 4 ? pathParts[3] : "", "workspaceId"),
    };
  }
  if (pathParts.length >= 3 && pathParts[1] === "registries") {
    return {
      type: "registry",
      companySlug: pathParts[0],
      projectSlug: null,
      registrySlug: pathParts[2],
    };
  }
  if (pathParts.length >= 4 && pathParts[2] === "registries") {
    return {
      type: "registry",
      companySlug: pathParts[0],
      projectSlug: pathParts[1],
      registrySlug: pathParts[3],
    };
  }
  if (pathParts.length >= 3 && pathParts[1] === "pages") {
    return {
      type: "knowledge_page",
      companySlug: pathParts[0],
      pageSlug: pathParts[2],
    };
  }
  if (pathParts.length >= 3 && pathParts[1] === "contacts") {
    return {
      type: "contact",
      companySlug: pathParts[0],
      contactId: pathParts[2],
    };
  }
  if (pathParts.length >= 4 && pathParts[2] === "tasks") {
    return {
      type: "task",
      companySlug: pathParts[0],
      projectSlug: pathParts[1],
      taskNumber: Number(pathParts[3]),
    };
  }
  if (pathParts.length >= 4 && pathParts[2] === "routines") {
    return {
      type: "regular_work",
      companySlug: pathParts[0],
      projectSlug: pathParts[1],
      setId: pathParts[3],
    };
  }
  if (pathParts.length >= 2) {
    return {
      type: "project",
      companySlug: pathParts[0],
      projectSlug: pathParts[1],
    };
  }
  return null;
};

const fetchMirrorProject = (mirror, companySlug, projectSlug) => {
  assertMirrorDocumentCompany(mirror, companySlug);
  const project = resolveMirrorProjectBySlug(mirror, projectSlug);
  if (!project) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_RESULT_NOT_FOUND", "Project result is stale.");
  }
  return { schemaVersion: 1, provider: "local_company_context", project };
};

const fetchMirrorRegistry = (
  mirror,
  { companySlug, projectSlug, registrySlug },
  knownInstructionLayerKeys = [],
) => {
  assertMirrorDocumentCompany(mirror, companySlug);
  const matchesProjectScope = buildMirrorProjectScopeMatcher(mirror, projectSlug);
  return getDomainDocumentFromMirror(
    mirror,
    "registry",
    (document) => (
      matchesProjectScope(document)
      && (projectSlug || (!document.projectId && !document.projectSlug))
      && (
        document.payload?.registry?.slug === registrySlug
        || document.payload?.registry?.slugAliases?.includes?.(registrySlug)
      )
    ),
    knownInstructionLayerKeys,
  );
};

const fetchMirrorUrl = (mirror, locator, knownInstructionLayerKeys = []) => {
  assertMirrorDocumentCompany(mirror, locator.companySlug);
  // The stable id branch owns deleted entries and accepted revision
  // selection. Only the company-checked UUID can reach that branch.
  if (locator.type === "workspace") {
    return fetchMirrorResult(mirror, `workspace:${locator.workspaceId}`, knownInstructionLayerKeys);
  }
  if (locator.type === "task") {
    return getTaskFromMirror(mirror, {
      projectSlug: locator.projectSlug,
      taskNumber: locator.taskNumber,
      knownInstructionLayerKeys,
    });
  }
  if (locator.type === "project") {
    return fetchMirrorProject(mirror, locator.companySlug, locator.projectSlug);
  }
  if (locator.type === "registry") {
    return fetchMirrorRegistry(mirror, locator, knownInstructionLayerKeys);
  }
  if (locator.type === "knowledge_page") {
    return getDomainDocumentFromMirror(
      mirror,
      "knowledge_page",
      (document) => (
        document.payload?.page?.slug === locator.pageSlug
        || document.payload?.page?.slugAliases?.includes?.(locator.pageSlug)
      ),
      knownInstructionLayerKeys,
    );
  }
  if (locator.type === "contact") {
    return getDomainDocumentFromMirror(
      mirror,
      "contact",
      (document) => document.id === locator.contactId,
      knownInstructionLayerKeys,
    );
  }
  if (locator.type === "regular_work") {
    const matchesProjectScope = buildMirrorProjectScopeMatcher(mirror, locator.projectSlug);
    return getDomainDocumentFromMirror(
      mirror,
      "regular_work",
      (document) => (
        matchesProjectScope(document)
        && (document.payload?.set?.id ?? document.id) === locator.setId
      ),
      knownInstructionLayerKeys,
    );
  }
  throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Unknown local context URL.");
};

export const fetchMirrorResult = (mirror, rawResultId, knownInstructionLayerKeys = []) => {
  const fileLocator = workspaceFileLocatorFromResultId(typeof rawResultId === "string" ? rawResultId.trim() : rawResultId);
  if (fileLocator) return getWorkspaceFileFromMirror(mirror, fileLocator);
  const resultId = normalizeBoundedString(rawResultId, "resultId", 4_096);
  if (resultId.startsWith("context:")) {
    const contextDocument = (mirror.contextDocuments ?? []).find((document) => (
      `context:${document.type}:${document.id}` === resultId
    ));
    if (!contextDocument) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_RESULT_NOT_FOUND",
        "The selected company-context document is stale.",
      );
    }
    return {
      schemaVersion: 1,
      provider: "local_company_context",
      generation: mirror.generation,
      document: contextDocument,
      effectiveInstructions: buildLocalScopedEffectiveInstructions(
        mirror,
        contextDocument.projectId
          ? (mirror.projects ?? []).find((project) => project.id === contextDocument.projectId)
            ?? { id: contextDocument.projectId, slug: contextDocument.projectSlug ?? null, name: null }
          : null,
        knownInstructionLayerKeys,
      ),
    };
  }
  if (resultId.startsWith("task:")) {
    const locator=parseMirrorTaskResultId(resultId);
    assertMirrorDocumentCompany(mirror, locator.companySlug);
    return getTaskFromMirror(mirror, { ...locator, knownInstructionLayerKeys });
  }
  if (resultId.startsWith("knowledge-page:")) {
    const encodedParts = resultId.slice("knowledge-page:".length).split(":");
    const [companySlug, pageSlug] = encodedParts.map(decodeMirrorDocumentIdPart);
    if (encodedParts.length !== 2) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Invalid page result id.");
    }
    return fetchMirrorUrl(
      mirror,
      { type: "knowledge_page", companySlug, pageSlug },
      knownInstructionLayerKeys,
    );
  }
  if (resultId.startsWith("contact:")) {
    const encodedParts = resultId.slice("contact:".length).split(":");
    const [companySlug, contactId] = encodedParts.map(decodeMirrorDocumentIdPart);
    if (encodedParts.length !== 2) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Invalid contact result id.");
    }
    return fetchMirrorUrl(
      mirror,
      { type: "contact", companySlug, contactId },
      knownInstructionLayerKeys,
    );
  }
  if (resultId.startsWith("registry:")) {
    const encodedParts = resultId.slice("registry:".length).split(":");
    const parts = encodedParts.map(decodeMirrorDocumentIdPart);
    if (parts.length === 3 && parts[1] === "company") {
      return fetchMirrorRegistry(mirror, {
        companySlug: parts[0],
        projectSlug: null,
        registrySlug: parts[2],
      }, knownInstructionLayerKeys);
    }
    if (parts.length === 4 && parts[1] === "project") {
      return fetchMirrorRegistry(mirror, {
        companySlug: parts[0],
        projectSlug: parts[2],
        registrySlug: parts[3],
      }, knownInstructionLayerKeys);
    }
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Invalid registry result id.");
  }
  if (resultId.startsWith("meeting:")) {
    const meetingId = decodeMirrorDocumentIdPart(resultId.slice("meeting:".length));
    return getDomainDocumentFromMirror(
      mirror,
      "meeting",
      (document) => document.id === meetingId,
      knownInstructionLayerKeys,
    );
  }
  if (resultId.startsWith("workspace:")) {
    const workspaceId = normalizeUuid(
      decodeMirrorDocumentIdPart(resultId.slice("workspace:".length)),
      "workspaceId",
    );
    const workspace = (mirror.workspaceEntries ?? []).find((candidate) => (
      candidate.id === workspaceId
    ));
    if (!workspace) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_RESULT_NOT_FOUND",
        "Workspace result is stale.",
      );
    }
    const acceptedWorkspace = workspace.state === "deleted" ? null : (mirror.workspaces ?? []).find((candidate) => (
      candidate.id === workspaceId
    ));
    return {
      schemaVersion: 1,
      provider: "local_company_context",
      generation: mirror.generation,
      effectiveInstructions: buildLocalScopedEffectiveInstructions(
        mirror,
        workspace.project ?? null,
        knownInstructionLayerKeys,
      ),
      workspace,
      acceptedWorkspace: acceptedWorkspace
        ? {
            id: acceptedWorkspace.id,
            acceptedHead: acceptedWorkspace.acceptedHead,
            files: (acceptedWorkspace.documents ?? []).map(withoutSearchFileReuseKey),
          }
        : null,
      ...(acceptedWorkspace
        ? {
            materialize: {
              nativeTool: "prepare_agent_workspace_read",
              workspaceId,
            },
          }
        : {}),
    };
  }
  if (resultId.startsWith("project:")) {
    const suffix = resultId.slice("project:".length);
    const encodedParts = suffix.includes("/") ? suffix.split("/") : suffix.split(":");
    const [companySlug, projectSlug] = encodedParts.map(decodeMirrorDocumentIdPart);
    if (encodedParts.length !== 2) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Invalid project result id.");
    }
    return fetchMirrorProject(mirror, companySlug, projectSlug);
  }
  const urlLocator = parseMirrorDocumentUrl(resultId);
  if (urlLocator) return fetchMirrorUrl(mirror, urlLocator, knownInstructionLayerKeys);
  throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Unknown local context result id.");
};

export const getWorkspaceFileFromMirror = (
  mirror,
  { workspaceId: rawWorkspaceId, workspaceHead: rawWorkspaceHead, filePath: rawFilePath },
) => {
  const workspaceId = normalizeUuid(rawWorkspaceId, "workspaceId");
  const workspaceHead = normalizeBoundedString(rawWorkspaceHead, "workspaceHead", 64)
    .toLowerCase();
  const filePath = normalizeBoundedString(rawFilePath, "filePath", 2_048);

  if (!GIT_OBJECT_PATTERN.test(workspaceHead)) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "workspaceHead must contain one exact lowercase Git object id.",
    );
  }

  if ((mirror.workspaceEntries ?? []).some((entry) => entry.id === workspaceId && entry.state === "deleted")) {
    throw new TrelioLocalContextError("WORKSPACE_DELETED", "Папка удалена. Причина и автор доступны в get_workspace.");
  }
  const workspace = (mirror.workspaces ?? []).find((candidate) => candidate.id === workspaceId);
  if (!workspace) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_RESULT_NOT_FOUND",
      "Workspace is absent from the current local company generation.",
    );
  }
  if (workspace.acceptedHead !== workspaceHead) {
    // Preserve the native exact-head fence. A caller must repeat discovery
    // against the fresh immutable generation instead of silently reading a
    // different accepted revision under an old search result.
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_WORKSPACE_OUTDATED",
      "Agent Workspace accepted revision changed after the file was selected.",
      { currentHead: workspace.acceptedHead },
    );
  }
  const file = (workspace.documents ?? []).find((candidate) => candidate.path === filePath);
  if (!file) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_RESULT_NOT_FOUND",
      "Workspace file is absent from the exact accepted local revision.",
    );
  }

  return {
    schemaVersion: 1,
    provider: "local_company_context",
    generation: mirror.generation,
    workspace: {
      id: workspace.id,
      scopeType: workspace.scopeType,
      scopeKey: workspace.scopeKey,
      acceptedHead: workspace.acceptedHead,
    },
    file: withoutSearchFileReuseKey(file),
    materialize: {
      server: "trelio-remote-skills", tool: "continue_trelio_workspace_action",
      arguments: { schemaVersion: 1, operation: "download_file", parameters: { workspaceId, workspaceHead, filePath } },
    },
  };
};

const withoutSearchFileReuseKey = ({ sourceContentReuseKey: _sourceContentReuseKey, ...file }) => file;

const normalizeProposalKind = (value) => {
  const kind = String(value || "").trim();
  if (!PROPOSAL_KINDS.has(kind)) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "kind must be comment, status, control_clear or checklist.",
    );
  }
  return kind;
};

const normalizeProposalTarget = (rawTarget) => {
  const runId = rawTarget?.runId ? normalizeUuid(rawTarget.runId, "target.runId") : null;
  const hasDirectPart = rawTarget?.projectSlug !== undefined
    || rawTarget?.taskNumber !== undefined;
  if (runId && hasDirectPart) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "Use target.runId or target.projectSlug/taskNumber, not both.",
    );
  }
  if (runId) return { runId };

  return {
    projectSlug: normalizeBoundedString(rawTarget?.projectSlug, "target.projectSlug", 120),
    taskNumber: normalizeInteger(rawTarget?.taskNumber, "target.taskNumber", 1),
  };
};

/**
 * Turn a task URL created before company encryption into the exact current
 * backend route. Historical project slugs are protected company content, so
 * the server deliberately cannot resolve them after migration. The local
 * mirror can: it binds every alias to one immutable project id and then checks
 * that the requested task is present in the same ACL-filtered generation.
 */
export const canonicalizeProposalTargetFromMirror = (mirror, rawTarget) => {
  const target = normalizeProposalTarget(rawTarget);
  if (target.runId) return target;

  const project = resolveMirrorProjectBySlug(mirror, target.projectSlug);
  const task = project
    ? (mirror.tasks ?? []).find((candidate) => (
        candidate.projectId === project.id
        && candidate.number === target.taskNumber
      ))
    : null;
  if (!project || !task) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_TASK_NOT_FOUND",
      "Task was not found in the current ACL-filtered local company snapshot.",
    );
  }
  if (task.projectSlug !== project.slug) {
    // A mismatch would make the same alias point at one project in the local
    // index and another route on the server. Never guess across that boundary.
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_MIRROR_INVALID",
      "The local company context contains inconsistent project routing.",
    );
  }

  return {
    projectSlug: project.slug,
    taskNumber: target.taskNumber,
  };
};

/** An already canonical task locator is not a discovery request. Validate it
 * exactly as the legacy path, then let the SAME native proposal endpoint check
 * task ACL/workflow/CAS. Only historical protected aliases need the local
 * mirror; no cached task presence becomes permission or a save retry. Shared
 * by single cards and bundles so the latter does not revive a cold full sync. */
export const canonicalizeLocalProposalTarget = async (rawTarget, readMirror) => {
  const target = normalizeProposalTarget(rawTarget);
  if (target.runId || CANONICAL_LOCAL_ROUTE_PATTERN.test(target.projectSlug)) return target;
  return canonicalizeProposalTargetFromMirror(await readMirror(), target);
};

const normalizeBoundedStringArray = (value, fieldName, maximumItems, maximumLength) => {
  if (!Array.isArray(value) || value.length > maximumItems) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      `${fieldName} must be an array with at most ${maximumItems} items.`,
    );
  }
  return value.map((item, index) => (
    normalizeBoundedString(item, `${fieldName}[${index}]`, maximumLength)
  ));
};

const postProposalRequest = async ({
  origin,
  token,
  companySlug,
  endpoint,
  body,
  signal,
}) => readJson(await request(
  origin,
  token,
  `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}/proposals/${endpoint}`,
  {
    method: "POST",
    headers: { "content-type": "application/json", "x-trelio-proposal-preparation": "1", "x-trelio-task-review-completion": "1", "x-trelio-proposal-review-selection": "1", "x-trelio-work-start-presentation": "1" },
    body: JSON.stringify(body),
    signal,
  },
));

const assertLocalCommentAttachmentSelection = (filePaths, userExplicitlyRequestedContextAttachments) => {
  try {
    resolveCommentContextAttachmentPolicy(filePaths, userExplicitlyRequestedContextAttachments);
  } catch (error) {
    // The MCP boundary preserves codes only for host-owned errors. Translate
    // the portable policy error here instead of losing the recovery reason as
    // REMOTE_MCP_HOST_ERROR or broadening the global error serializer.
    if (error instanceof CommentAttachmentPolicyError) {
      throw new TrelioLocalContextError(error.code, error.message);
    }
    throw error;
  }
};

export const selectEncryptedProposalFilesFromManifest = ({
  manifest,
  projectionId,
  projectionFileCount,
  workspaceId,
  acceptedHead,
  filePaths,
  userExplicitlyRequestedContextAttachments,
}) => {
  // Apply the same native selection policy while paths are still local. It
  // changes proposal selection only, never the accepted Workspace inventory.
  assertLocalCommentAttachmentSelection(filePaths, userExplicitlyRequestedContextAttachments);
  if (
    manifest?.schemaVersion !== 1
    || manifest?.kind !== "agent-workspace-browser-manifest"
    || manifest?.projectionId !== projectionId
    || manifest?.workspaceId !== workspaceId
    || manifest?.workspaceHead !== acceptedHead
    || !Array.isArray(manifest.files)
    || manifest.files.length !== Number(projectionFileCount)
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_BROWSER_PROJECTION_INVALID",
      "Decrypted Workspace browser manifest does not match the accepted projection.",
    );
  }

  const byPath = new Map();
  for (const file of manifest.files) {
    const fileId = String(file?.id || "").toLowerCase();
    const filePath = String(file?.path || "");
    const contentType = String(file?.contentType || "");

    if (
      !UUID_PATTERN.test(fileId)
      || !filePath
      || filePath.length > 2_048
      || byPath.has(filePath)
      || !contentType
      || contentType.length > 2_048
      || !Number.isSafeInteger(file?.sizeBytes)
      || file.sizeBytes < 0
    ) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_BROWSER_PROJECTION_INVALID",
        "Decrypted Workspace browser manifest contains an invalid file descriptor.",
      );
    }
    const selected = {
      sourceFileId: fileId,
      filePath,
      fileName: filePath.split("/").at(-1) || filePath,
      contentType,
    };
    // This authenticated plaintext digest stays entirely on the local host.
    // A symbol avoids changing the HTTP save, model projection or old manifest
    // contract; legacy manifests without a digest simply retain download.
    if (SHA256_PATTERN.test(String(file.plaintextSha256 || ""))) Object.defineProperty(selected, LOCAL_PROPOSAL_FILES, {
      value: { workspaceId, sha256: file.plaintextSha256, sizeBytes: file.sizeBytes, sourceFileId: fileId },
    });
    byPath.set(filePath, selected);
  }

  return filePaths.map((filePath) => {
    const file = byPath.get(filePath);
    if (!file) {
      // Историческая подписанная проекция могла исключить README.md, хотя
      // файл есть в accepted Git. Отсутствие descriptor доказывает только
      // недоступность вложения, поэтому не объявляем сам файл потерянным.
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_WORKSPACE_FILE_NOT_FOUND",
        `Файл "${filePath}" недоступен во вложениях: файловая проекция принятого зашифрованного Run его не содержит.`,
      );
    }
    return file;
  });
};

const resolveEncryptedProposalFiles = async ({
  origin,
  token,
  companyEncryption,
  companySlug,
  target,
  filePaths,
  userExplicitlyRequestedContextAttachments,
  signal,
}) => {
  assertLocalCommentAttachmentSelection(filePaths, userExplicitlyRequestedContextAttachments);
  if (filePaths.length === 0) return [];
  if (new Set(filePaths).size !== filePaths.length) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "payload.filePaths must contain unique exact Workspace paths.",
    );
  }
  if (!target.runId) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "Encrypted comment proposal files require an accepted task-scoped Agent Run.",
    );
  }

  // Resolve the exact Run first instead of trusting caller-supplied Workspace
  // metadata. These fields are intentionally open structural routing data and
  // contain no company plaintext.
  const proposalContext = await postProposalRequest({
    origin,
    token,
    companySlug,
    endpoint: "context",
    body: { kind: "comment", target },
    signal,
  });
  const workspaceId = String(proposalContext?.run?.workspaceId || "").toLowerCase();
  const acceptedHead = String(proposalContext?.run?.acceptedHead || "");

  if (
    proposalContext?.run?.status !== "accepted"
    || !UUID_PATTERN.test(workspaceId)
    || !/^[0-9a-f]{40,64}$/u.test(acceptedHead)
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_RUN_RESULT_NOT_ACCEPTED",
      "Encrypted comment proposal files require the exact accepted Agent Run result.",
    );
  }

  const overview = await readJson(await request(
    origin,
    token,
    `/api/agent-workspaces/workspaces/${encodeURIComponent(workspaceId)}`,
    { signal },
  ));
  const projection = overview?.encryption?.browserProjection;
  const manifestFileId = String(projection?.manifestFileId || "").toLowerCase();

  if (
    overview?.company?.id !== companyEncryption.runtime.company.id
    || projection?.workspaceHead !== acceptedHead
    || !UUID_PATTERN.test(String(projection?.id || "").toLowerCase())
    || !UUID_PATTERN.test(manifestFileId)
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_BROWSER_PROJECTION_MISSING",
      "The accepted encrypted Agent Run has no matching browser file projection.",
    );
  }

  const manifestResponse = await request(
    origin,
    token,
    `/api/agent-workspaces/files/${encodeURIComponent(manifestFileId)}/encrypted-content`,
    { signal },
  );
  const expectedCiphertextSha256 = String(
    manifestResponse.headers.get("x-trelio-ciphertext-sha256") || "",
  ).toLowerCase();
  const encryptedManifest = Buffer.from(await readBridgeResponseBody(manifestResponse, () => manifestResponse.arrayBuffer()));
  let openedManifest = null;

  try {
    if (
      !SHA256_PATTERN.test(expectedCiphertextSha256)
      || encryptedManifest.byteLength > MAX_PROPOSAL_BROWSER_MANIFEST_BYTES + 2 * 1024 * 1024
    ) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_BROWSER_PROJECTION_INVALID",
        "Encrypted Workspace browser manifest exceeds its bounded transport contract.",
      );
    }
    openedManifest = await decryptFileFromCompanyContainerBytes({
      bytes: encryptedManifest,
      scopePrivateKey: companyEncryption.scopePrivateEncryptionKey.privateKey,
      scopePrivateJwk: companyEncryption.scopePrivateEncryptionKey.privateJwk,
      expectedCiphertextSha256,
      maximumPlaintextBytes: MAX_PROPOSAL_BROWSER_MANIFEST_BYTES,
    });
    const aad = openedManifest.header?.aad;

    if (
      aad?.companyId !== companyEncryption.runtime.company.id
      || aad?.scopeId !== companyEncryption.runtime.scope.id
      || aad?.scopeEpoch !== companyEncryption.runtime.scope.epoch
      || aad?.entityType !== "agent_workspace_browser_manifest"
      || aad?.entityId !== manifestFileId
      || aad?.entityRevision !== 1
      || aad?.purpose !== "file"
    ) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_BROWSER_PROJECTION_INVALID",
        "Encrypted Workspace browser manifest is bound to another company projection.",
      );
    }

    let manifest;
    try {
      manifest = JSON.parse(openedManifest.bytes.toString("utf8"));
    } catch (error) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_BROWSER_PROJECTION_INVALID",
        "Decrypted Workspace browser manifest is not valid JSON.",
        { cause: error },
      );
    }
    return selectEncryptedProposalFilesFromManifest({
      manifest,
      projectionId: projection.id,
      projectionFileCount: projection.fileCount,
      workspaceId,
      acceptedHead,
      filePaths,
      userExplicitlyRequestedContextAttachments,
    });
  } finally {
    encryptedManifest.fill(0);
    openedManifest?.bytes.fill(0);
  }
};

const buildProposalLocalResult = (origin, hydrated) => {
  const taskUrl = typeof hydrated?.task?.url === "string"
    ? hydrated.task.url
    : typeof hydrated?.task?.publicPath === "string"
      ? new URL(hydrated.task.publicPath, `${fippoServiceOrigin(origin)}/`).href
      : null;
  return {
    schemaVersion: 1,
    provider: "local_company_context",
    proposal: hydrated,
    ...(taskUrl ? { reviewUrl: taskUrl } : {}),
  };
};

const normalizeProposalBundleBlocks = (companySlug, rawBlocks) => {
  if (
    !Array.isArray(rawBlocks)
    || rawBlocks.length < 1
    || rawBlocks.length > MAX_PROPOSAL_BUNDLE_BLOCKS
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      `payload.blocks must contain between 1 and ${MAX_PROPOSAL_BUNDLE_BLOCKS} ordered blocks.`,
    );
  }

  let proposalCardCount = 0;
  const blocks = rawBlocks.map((rawBlock, index) => {
    if (!rawBlock || typeof rawBlock !== "object" || Array.isArray(rawBlock)) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        `payload.blocks[${index}] must be an object.`,
      );
    }

    const type = String(rawBlock.type || "");
    if (type === "text") {
      return {
        type,
        markdown: normalizeBoundedString(
          rawBlock.markdown,
          `payload.blocks[${index}].markdown`,
          20_000,
        ),
      };
    }

    const kind = PROPOSAL_BUNDLE_KIND_BY_BLOCK_TYPE.get(type);
    if (!kind) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        `payload.blocks[${index}].type must be text or a supported proposal card.`,
      );
    }
    proposalCardCount += 1;
    if (proposalCardCount > MAX_PROPOSAL_BUNDLE_CARDS) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        `payload.blocks must contain at most ${MAX_PROPOSAL_BUNDLE_CARDS} proposal cards.`,
      );
    }

    const target = normalizeProposalTarget(rawBlock);
    if (!target.runId) {
      const blockCompanySlug = normalizeCompanySlug(rawBlock.companySlug);
      if (blockCompanySlug !== companySlug) {
        // One local host call owns one exact company key and provider check.
        // Reject a mixed-company bundle before encrypting or saving any card,
        // instead of partially applying a payload under the wrong scope.
        throw new TrelioLocalContextError(
          "LOCAL_CONTEXT_INVALID_INPUT",
          `payload.blocks[${index}].companySlug must match the selected company.`,
        );
      }
    }

    const {
      type: _type,
      companySlug: _companySlug,
      projectSlug: _projectSlug,
      taskNumber: _taskNumber,
      runId: _runId,
      ...payload
    } = rawBlock;
    return { type, kind, target, payload };
  });

  if (proposalCardCount === 0) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "payload.blocks must contain at least one proposal card.",
    );
  }
  return blocks;
};

const serializeLocalProposalBundleError = (error) => ({
  code: typeof error?.code === "string"
    ? error.code
    : Number.isSafeInteger(error?.statusCode)
      ? `HTTP_${error.statusCode}`
      : "LOCAL_CONTEXT_PROPOSAL_FAILED",
  message: error instanceof Error ? error.message : "Local proposal preparation failed.",
});

/**
 * Prepare an ordered multi-card result through the same per-kind encrypted
 * save path as singular proposals.  The injected callbacks keep the ordering,
 * duplicate and partial-error contract testable without credentials or keys;
 * production still performs every provider/ACL/CAS check in those callbacks.
 */
export const prepareLocalProposalBundle = async ({
  companySlug,
  rawBlocks,
  canonicalizeTarget,
  saveProposal,
  automaticStarts = [],
  staleCards = [],
}) => {
  const blocks = staleCards.length && !rawBlocks.length ? [] : normalizeProposalBundleBlocks(companySlug, rawBlocks);
  const preparedBlocks = [];
  const seenTargets = new Set();
  let proposalOrdinal = 0;

  for (const block of blocks) {
    if (block.type === "text") {
      preparedBlocks.push(block);
      continue;
    }

    proposalOrdinal += 1;
    const itemId = `proposal-${proposalOrdinal}`;
    try {
      const target = await canonicalizeTarget(block.target, blocks);
      const targetKey = target.runId
        ? `${block.kind}:run:${target.runId}`
        : `${block.kind}:task:${companySlug}/${target.projectSlug}/${target.taskNumber}`;
      if (seenTargets.has(targetKey)) {
        preparedBlocks.push({
          type: block.type,
          itemId,
          status: "error",
          error: {
            code: "DUPLICATE_TARGET",
            message: "The same target cannot have two proposal cards of one kind in a bundle.",
          },
        });
        continue;
      }
      seenTargets.add(targetKey);

      const proposal = await saveProposal({
        kind: block.kind,
        rawPayload: { ...block.payload, target },
      });
      preparedBlocks.push({
        type: block.type,
        itemId,
        status: "ready",
        proposal,
      });
    } catch (error) {
      // Each proposal kind owns independent server state and optimistic CAS,
      // so a confirmed failure remains local to this card just like the native
      // renderer. An ambiguous transport result is surfaced with its exact
      // code; callers must reread contexts before retrying the bundle.
      preparedBlocks.push({
        type: block.type,
        itemId,
        status: "error",
        error: serializeLocalProposalBundleError(error),
      });
    }
  }

  // Stale outcomes are produced only by the verified completion response.
  // They occupy their reviewed positions without encrypting or saving a draft.
  for (const { index, type } of staleCards) {
    preparedBlocks.splice(index, 0, { type, status: "error", error: {
      code: "TASK_REVIEW_COMPLETION_STALE",
      message: "The reviewed card changed. Read its exact context again before preparing it.",
    } });
  }
  if (staleCards.length) {
    preparedBlocks.forEach((card, index) => { card.itemId = "proposal-" + (index + 1); });
  }

  return {
    schemaVersion: 1,
    provider: "local_company_context",
    proposalBundle: {
      schemaVersion: 1,
      kind: "taskProposalBlocks",
      blocks: appendAutomaticWorkStartCards(preparedBlocks, blocks.filter((block) => block.kind === "status").map((block) => ({ companySlug, ...block.target })), automaticStarts),
    },
  };
};

/** All semantic decisions stay in local memory. The read-only server request
 * carries opaque refs and structural selectors. Returned descriptors are bound to the selected
 * company, and every decision is validated before the first encrypted upload.
 * A lost preparation response consumes the plan and is never blindly retried. */
export const prepareLocalTaskReviewCompletions = async ({
  companySlug, payload, resolve, onAutomaticStart = () => {}, onStaleCard = () => {},
}) => {
  if (!Array.isArray(payload?.completions) || !payload.completions.length || payload.completions.length > 5
    || Object.keys(payload).some((key) => key !== "completions")) {
    throw new TrelioLocalContextError("TASK_REVIEW_COMPLETION_INVALID", "Use completions without blocks or other bundle fields.");
  }
  const refs = payload.completions.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)
      || Object.keys(entry).some((key) => !["completionRef", "decisions"].includes(key))
      || typeof entry.completionRef !== "string" || !TASK_REVIEW_COMPLETION_REF_PATTERN.test(entry.completionRef)) {
      throw new TrelioLocalContextError("TASK_REVIEW_COMPLETION_INVALID", "Invalid completion input.");
    }
    return entry.completionRef;
  });
  if (new Set(refs).size !== refs.length) throw new TrelioLocalContextError("TASK_REVIEW_COMPLETION_INVALID", "Duplicate completion reference.");
  const selectedIds = (items, field) => {
    if (!Array.isArray(items) || items.some((item) => typeof item?.[field] !== "string")) {
      throw new TrelioLocalContextError("TASK_REVIEW_COMPLETION_INVALID", "Invalid structural selection.");
    }
    return items.map((item) => item[field]);
  };
  // Only opaque IDs and the structural status code travel to the server.
  // A v1 reference still uses its original request against an older backend.
  const selections = refs.some((ref) => ref.startsWith("tr2_"))
    ? payload.completions.map(({ decisions }) => ({
      ...(decisions?.comment ? { comment: true } : {}),
      ...(decisions?.checklist ? { checklist: selectedIds(decisions.checklist.changes, "itemId") } : {}),
      ...(decisions?.status && typeof decisions.status.targetStatusCode === "string" ? { status: decisions.status.targetStatusCode } : {}),
      ...(decisions?.control ? { control: selectedIds(decisions.control.controls, "controlId") } : {}),
    })) : undefined;
  const response = await resolve({ completionRefs: refs, ...(selections ? { selections } : {}) });
  if (response?.schemaVersion !== 1 || !Array.isArray(response.descriptors) || response.descriptors.length !== refs.length) {
    throw new TrelioLocalContextError("TASK_REVIEW_COMPLETION_INVALID", "Invalid completion descriptors.");
  }
  const seen = new Set();
  const types = { comment: "commentProposal", checklist: "checklistProposal",
    status: "statusProposal", control: "controlClearProposal" };
  let ordinal = 0;
  const blocks = response.descriptors.flatMap((entry, index) => {
    if (entry?.completionRef !== refs[index] || entry?.companySlug !== companySlug) {
      throw new TrelioLocalContextError("TASK_REVIEW_COMPLETION_INVALID", "Completion descriptor target mismatch.");
    }
    const { completionRef: _ref, staleKinds = [], ...descriptor } = entry;
    const decisions = payload.completions[index].decisions;
    if (!Array.isArray(staleKinds) || staleKinds.some((kind) =>
      !refs[index].startsWith("tr2_") || !TASK_REVIEW_COMPLETION_KINDS.includes(kind) || !decisions?.[kind])) {
      throw new TrelioLocalContextError("TASK_REVIEW_COMPLETION_INVALID", "Invalid completion card outcome.");
    }
    // An expired or already used reference has no task binding on the server.
    // It may produce only stale outcomes for all requested cards, never a save.
    if (descriptor.taskId === undefined) {
      const requested = TASK_REVIEW_COMPLETION_KINDS.filter((kind) => decisions?.[kind]);
      if (!requested.length || requested.some((kind) => !staleKinds.includes(kind))) {
        throw new TrelioLocalContextError("TASK_REVIEW_COMPLETION_INVALID", "An unbound review cannot prepare any card.");
      }
      for (const kind of requested) onStaleCard({ index: ordinal++, type: types[kind] });
      return [];
    }
    if (seen.has(descriptor.taskId)) {
      throw new TrelioLocalContextError("TASK_REVIEW_COMPLETION_INVALID", "Completion descriptor target mismatch.");
    }
    seen.add(descriptor.taskId);
    const selected = { ...decisions };
    for (const kind of TASK_REVIEW_COMPLETION_KINDS) {
      if (!decisions?.[kind]) continue;
      if (staleKinds.includes(kind)) {
        onStaleCard({ index: ordinal, type: types[kind] });
        selected[kind] = null;
      }
      ordinal++;
    }
    try {
      return assembleTaskReviewCompletion(descriptor, selected);
    } catch (error) {
      // Preserve the exact recovery code at the MCP boundary without allowing
      // arbitrary foreign errors to opt into the host-owned error serializer.
      if (error instanceof TaskReviewCompletionError) throw new TrelioLocalContextError(error.code, error.message);
      throw error;
    }
  });
  // All semantic choices have passed validation before carrying any existing
  // decision. Only the selected server descriptor can provide this context.
  for (const entry of response.descriptors) {
    const start = entry.automaticWorkStartProposal;
    if (start) {
      if (start.company?.slug !== companySlug || start.task?.id !== entry.taskId) {
        throw new TrelioLocalContextError("TASK_REVIEW_COMPLETION_INVALID", "The existing start belongs to another review target.");
      }
      onAutomaticStart(start);
    }
  }
  return blocks;
};

/** Resolve reviewed structural fields before any encryption or upload. The
 * resolver is read-only and uses the selected company data plane. A stale,
 * missing or unsupported reference never falls back to live revisions, retries
 * a mutation, or supplies content/intent from a server response. */
export const resolveLocalProposalPreparation = async ({ kind, target, payload, resolve }) => {
  if (payload?.preparationRef === undefined) return payload;
  if (typeof payload.preparationRef !== "string"
    || !/^pr[12]_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(payload.preparationRef)
    || ["expectedStateRevision", "expectedStatusId", "expectedPublicCommentsSnapshotHash"]
      .some((field) => payload[field] !== undefined)) {
    throw new TrelioLocalContextError("PROPOSAL_PREPARATION_INVALID",
      "Use preparationRef without manual snapshot fields.");
  }
  const selected = payload.preparationRef.startsWith("pr2_")
    ? kind === "status" ? [payload.targetStatusCode]
      : kind === "checklist" ? (payload.changes ?? []).map((item) => item.itemId)
        : kind === "control_clear" ? (payload.controls ?? []).map((item) => item.controlId) : []
    : undefined;
  const snapshot = await resolve({ kind, target, preparationRef: payload.preparationRef,
    ...(selected ? { selected } : {}) });
  const fields = {
    expectedStateRevision: normalizeInteger(snapshot?.expectedStateRevision, "preparation.expectedStateRevision", 0),
  };
  if (kind === "comment") {
    if (typeof snapshot?.expectedPublicCommentsSnapshotHash !== "string"
      || !SHA256_PATTERN.test(snapshot.expectedPublicCommentsSnapshotHash)) {
      throw new TrelioLocalContextError("PROPOSAL_PREPARATION_INVALID", "Invalid preparation comment snapshot.");
    }
    fields.expectedPublicCommentsSnapshotHash = snapshot.expectedPublicCommentsSnapshotHash;
  }
  if (kind === "status") fields.expectedStatusId = normalizeUuid(snapshot?.expectedStatusId, "preparation.expectedStatusId");
  // An allowlist prevents a response from replacing the caller's target, text,
  // item selection, private reasons or any user-authority assertion.
  return { ...payload, ...fields };
};

const saveLocalProposal = async ({
  origin,
  requestOrigin = null,
  token,
  companyEncryption,
  companySlug,
  kind,
  rawPayload,
  signal,
}) => {
  // `origin` remains the canonical account/cache identity. Only authenticated
  // company traffic uses the server-approved data-plane origin; this keeps a
  // proposal mutation from creating a second local mirror namespace.
  const dataPlaneOrigin = requestOrigin
    ?? resolveCompanyEncryptionRequestOrigin(origin, companyEncryption);
  const target = normalizeProposalTarget(rawPayload?.target);
  rawPayload = await resolveLocalProposalPreparation({
    kind, target, payload: rawPayload,
    resolve: (body) => postProposalRequest({
      origin: dataPlaneOrigin, token, companySlug, endpoint: "preparation", body, signal,
    }),
  });
  const expectedStateRevision = normalizeInteger(
    rawPayload?.expectedStateRevision,
    "payload.expectedStateRevision",
    0,
  );
  let body;
  let localFilePreviews = [], localFileSources = [];

  if (kind === "comment") {
    const proposalText = normalizeBoundedString(
      rawPayload?.proposalText,
      "payload.proposalText",
      20_000,
    );
    const expectedPublicCommentsSnapshotHash = normalizeBoundedString(
      rawPayload?.expectedPublicCommentsSnapshotHash,
      "payload.expectedPublicCommentsSnapshotHash",
      64,
    );
    if (!SHA256_PATTERN.test(expectedPublicCommentsSnapshotHash)) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "payload.expectedPublicCommentsSnapshotHash must be an exact SHA-256.",
      );
    }
    const filePaths = rawPayload?.filePaths === undefined
      ? null
      : normalizeBoundedStringArray(
          rawPayload.filePaths,
          "payload.filePaths",
          10,
          2_048,
        );
    assertLocalCommentAttachmentSelection(
      filePaths ?? [], rawPayload?.userExplicitlyRequestedContextAttachments,
    );
    const encryptedFiles = filePaths
      // The policy check runs before any file fetch or protected payload
      // upload, so rejected context files leave no unused encrypted objects.
      ? await resolveEncryptedProposalFiles({
          origin: dataPlaneOrigin,
          token,
          companyEncryption,
          companySlug,
          target,
          filePaths,
          userExplicitlyRequestedContextAttachments: rawPayload?.userExplicitlyRequestedContextAttachments,
          signal,
        })
      : [];
    localFileSources = encryptedFiles.flatMap((file) => file[LOCAL_PROPOSAL_FILES]
      ? [{ ...file[LOCAL_PROPOSAL_FILES], sourceRunId: target.runId, filePath: file.filePath }] : []);
    localFilePreviews = await prepareLocalProposalFiles({ origin, allowEncrypted: true, signal, files: localFileSources });
    const protectedValues = {
      proposal_text: proposalText,
      ...Object.fromEntries(encryptedFiles.flatMap((file, index) => [
        [`file_path_${index}`, file.filePath],
        [`original_name_${index}`, file.fileName],
        [`mime_type_${index}`, file.contentType],
      ])),
    };
    const markers = await uploadProposalPayload({
      origin: dataPlaneOrigin,
      token,
      companyEncryption,
      values: protectedValues,
      source: { kind: "agent_task_proposal", proposalKind: kind, action: "save" },
      signal,
    });
    const draftWriteMode = rawPayload?.draftWriteMode === undefined
      ? null
      : String(rawPayload.draftWriteMode);
    if (draftWriteMode && !["replace", "create_only"].includes(draftWriteMode)) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "payload.draftWriteMode must be replace or create_only.",
      );
    }
    body = {
      kind,
      target,
      proposalText: markers.proposal_text,
      expectedStateRevision,
      expectedPublicCommentsSnapshotHash,
      ...(filePaths === null
        ? {}
        : {
            encryptedFiles: encryptedFiles.map((file, index) => ({
              sourceFileId: file.sourceFileId,
              filePath: markers[`file_path_${index}`],
              fileName: markers[`original_name_${index}`],
              contentType: markers[`mime_type_${index}`],
            })),
          }),
      ...(draftWriteMode ? { draftWriteMode } : {}),
    };
  } else if (kind === "status") {
    const reason = normalizeBoundedString(rawPayload?.reason, "payload.reason", 4_000);
    const markers = await uploadProposalPayload({
      origin: dataPlaneOrigin,
      token,
      companyEncryption,
      values: { reason },
      source: { kind: "agent_task_proposal", proposalKind: kind, action: "save" },
      signal,
    });
    const intent = rawPayload?.intent === undefined ? null : String(rawPayload.intent);
    if (intent && !["work_started", "whole_task_ready"].includes(intent)) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "payload.intent must be work_started or whole_task_ready.",
      );
    }
    body = {
      kind,
      target,
      expectedStateRevision,
      expectedStatusId: normalizeUuid(rawPayload?.expectedStatusId, "payload.expectedStatusId"),
      targetStatusCode: normalizeBoundedString(
        rawPayload?.targetStatusCode,
        "payload.targetStatusCode",
        120,
      ),
      reason: markers.reason,
      ...(intent ? { intent } : {}),
    };
  } else if (kind === "control_clear") {
    if (!Array.isArray(rawPayload?.controls) || rawPayload.controls.length < 1 || rawPayload.controls.length > 20) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "payload.controls must contain between 1 and 20 items.",
      );
    }
    const controls = rawPayload.controls.map((item, index) => ({
      controlId: normalizeUuid(item?.controlId, `payload.controls[${index}].controlId`),
      reason: normalizeBoundedString(item?.reason, `payload.controls[${index}].reason`, 4_000),
    }));
    const values = Object.fromEntries(controls.map((item, index) => [
      `reason_${index}`,
      item.reason,
    ]));
    const markers = await uploadProposalPayload({
      origin: dataPlaneOrigin,
      token,
      companyEncryption,
      values,
      source: { kind: "agent_task_proposal", proposalKind: kind, action: "save" },
      signal,
    });
    body = {
      kind,
      target,
      expectedStateRevision,
      controls: controls.map((item, index) => ({
        controlId: item.controlId,
        reason: markers[`reason_${index}`],
      })),
    };
  } else {
    if (!Array.isArray(rawPayload?.changes) || rawPayload.changes.length < 1 || rawPayload.changes.length > 50) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "payload.changes must contain between 1 and 50 items.",
      );
    }
    const changes = rawPayload.changes.map((item, index) => ({
      itemId: normalizeUuid(item?.itemId, `payload.changes[${index}].itemId`),
      targetIsCompleted: item?.targetIsCompleted,
      reason: normalizeBoundedString(item?.reason, `payload.changes[${index}].reason`, 4_000),
    }));
    if (changes.some((item) => typeof item.targetIsCompleted !== "boolean")) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "Every payload.changes[].targetIsCompleted must be boolean.",
      );
    }
    const values = Object.fromEntries(changes.map((item, index) => [
      `reason_${index}`,
      item.reason,
    ]));
    const markers = await uploadProposalPayload({
      origin: dataPlaneOrigin,
      token,
      companyEncryption,
      values,
      source: { kind: "agent_task_proposal", proposalKind: kind, action: "save" },
      signal,
    });
    body = {
      kind,
      target,
      expectedStateRevision,
      changes: changes.map((item, index) => ({
        itemId: item.itemId,
        targetIsCompleted: item.targetIsCompleted,
        reason: markers[`reason_${index}`],
      })),
    };
  }

  try {
    const result = await postProposalRequest({
      origin: dataPlaneOrigin,
      token,
      companySlug,
      endpoint: "save",
      body,
      signal,
    });
    Object.defineProperty(result, LOCAL_PROPOSAL_FILES, { value: bindLocalProposalFilePreviews(result, localFilePreviews, localFileSources) });
    return result;
  } finally {
    // A lost response can still mean that the proposal was persisted. Mark
    // the mirror after every dispatched save so task activity and proposal
    // state cannot remain stale in this or a neighboring chat.
    await invalidateLocalCompanyMirrorSession({
      origin,
      companySlug,
      companyEncryption,
    });
  }
};

const LOCAL_PROPOSAL_PUBLICATION_DOCUMENT = Symbol("localProposalPublicationDocument");

const prepareLocalProposalPublication = ({ bodyMarkdown, publicationContext, attachmentIds }) => {
  const bodyJson = buildLocalProposalPublicationDocument({ bodyMarkdown, publicationContext, attachmentIds });
  // Send the delivery audience from the exact document being encrypted.
  // Parsing the Markdown separately would also pick up code and links and
  // would let the displayed comment and the native notification disagree.
  const { memberIds } = collectLocalTaskCommentMentions(bodyJson, {
    members: publicationContext.mentionableMembers,
    groupIds: [],
  });
  return { bodyJson, mentionedMemberIds: memberIds };
};

export const applyLocalProposalAction = async ({
  origin,
  requestOrigin = null,
  token,
  companyEncryption,
  companySlug,
  kind,
  rawPayload,
  signal,
}, {
  postRequest = postProposalRequest,
  hydrate = hydrateAgentCompanyEncryptedJson,
  upload = uploadProposalPayload,
  invalidate = invalidateLocalCompanyMirrorSession,
} = {}) => {
  const dataPlaneOrigin = requestOrigin
    ?? resolveCompanyEncryptionRequestOrigin(origin, companyEncryption);
  if (rawPayload?.confirmed !== true) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_CONFIRMATION_REQUIRED",
      "Proposal publication, application or dismissal requires a separate explicit user decision and confirmed=true.",
    );
  }
  const action = normalizeBoundedString(rawPayload?.action, "payload.action", 16);
  const proposalId = normalizeUuid(rawPayload?.proposalId, "payload.proposalId");
  const expectedRevision = normalizeInteger(
    rawPayload?.expectedRevision,
    "payload.expectedRevision",
    1,
  );
  const common = { kind, action, confirmed: true, proposalId, expectedRevision };
  let body;
  let publicationDocument;

  if (kind === "comment") {
    if (!["publish", "dismiss"].includes(action)) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "A comment proposal action must be publish or dismiss.",
      );
    }
    if (action === "publish") {
      const bodyText = normalizeBoundedString(rawPayload?.bodyText, "payload.bodyText", 20_000);
      const attachmentIds = rawPayload?.attachmentIds === undefined
        ? undefined
        : normalizeBoundedStringArray(
            rawPayload.attachmentIds,
            "payload.attachmentIds",
            10,
            36,
          ).map((value, index) => normalizeUuid(
            value,
            `payload.attachmentIds[${index}]`,
          ));
      // Every review surface prepares the same actual draft before encryption.
      // Only the proposal locator crosses this read boundary. A replaced or
      // already published draft is resolved by the ordinary App read-back;
      // this step cannot re-issue a previously ambiguous publication.
      const prepared = await postRequest({
        origin: dataPlaneOrigin, token, companySlug, endpoint: "context",
        body: { kind: "comment", publication: { proposalId, expectedRevision } },
        signal,
      });
      const publicationContext = await hydrate({
        value: prepared, origin: dataPlaneOrigin, token, companyEncryption, signal,
      });
      if (publicationContext?.companySlug !== companySlug
        || !Array.isArray(publicationContext.mentionableMembers)
        || !Array.isArray(publicationContext.attachments)) {
        throw new TrelioLocalContextError(
          "LOCAL_CONTEXT_PROPOSAL_MARKDOWN_CONTEXT_MISSING",
          "Refresh the protected proposal card before publishing its Markdown body.",
        );
      }
      const { bodyJson, mentionedMemberIds } = prepareLocalProposalPublication({
        bodyMarkdown: bodyText, publicationContext, attachmentIds,
      });
      publicationDocument = bodyJson;
      const markers = await upload({
        origin: dataPlaneOrigin,
        token,
        companyEncryption,
        values: {
          body_text: bodyText,
          body_json: bodyJson,
          // createTaskComment keeps the exact sibling field from the same payload.
          body_plain_text: extractLocalRichTextPlainText(bodyJson),
        },
        source: { kind: "agent_task_proposal", proposalKind: kind, action },
        signal,
      });
      body = {
        ...common,
        bodyText: markers.body_text,
        bodyJson: markers.body_json,
        ...(mentionedMemberIds.length ? { mentionedMemberIds } : {}),
        ...(attachmentIds === undefined ? {} : { attachmentIds }),
      };
    } else {
      body = common;
    }
  } else if (kind === "status") {
    if (!["apply", "dismiss"].includes(action)) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "A status proposal action must be apply or dismiss.",
      );
    }
    body = {
      ...common,
      ...(action === "apply"
        ? {
            targetStatusCode: normalizeBoundedString(
              rawPayload?.targetStatusCode,
              "payload.targetStatusCode",
              120,
            ),
          }
        : {}),
    };
  } else if (kind === "control_clear") {
    if (!["apply", "dismiss"].includes(action)) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "A control proposal action must be apply or dismiss.",
      );
    }
    body = {
      ...common,
      ...(action === "apply"
        ? {
            controlIds: normalizeBoundedStringArray(
              rawPayload?.controlIds,
              "payload.controlIds",
              20,
              36,
            ).map((value, index) => normalizeUuid(value, `payload.controlIds[${index}]`)),
          }
        : {}),
    };
  } else {
    if (!["apply", "dismiss"].includes(action)) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "A checklist proposal action must be apply or dismiss.",
      );
    }
    body = {
      ...common,
      ...(action === "apply"
        ? {
            itemIds: normalizeBoundedStringArray(
              rawPayload?.itemIds,
              "payload.itemIds",
              50,
              36,
            ).map((value, index) => normalizeUuid(value, `payload.itemIds[${index}]`)),
          }
        : {}),
    };
  }

  try {
    const result = await postRequest({
      origin: dataPlaneOrigin,
      token,
      companySlug,
      endpoint: "action",
      body,
      signal,
    });
    if (publicationDocument !== undefined) {
      // The exact reviewed document is local verification data, never part
      // of the provider response, an App capability or the model-facing DTO.
      Object.defineProperty(result, LOCAL_PROPOSAL_PUBLICATION_DOCUMENT, { value: publicationDocument });
    }
    return result;
  } finally {
    await invalidate({
      origin,
      companySlug,
      companyEncryption,
    });
  }
};

export const isLocalProjectionRevisionConflict = (error) => (
  error instanceof TrelioApiError
  && error.statusCode === 409
  && error.code === "LOCAL_CONTEXT_GENERATION_CHANGED"
);

export const readLocalProjectionWithRevisionRefresh = async ({
  initialReady,
  readProjection,
  refreshReady,
}) => {
  try {
    return await readProjection(initialReady);
  } catch (error) {
    if (!isLocalProjectionRevisionConflict(error)) throw error;
  }

  // A native projection fence proves this immutable mirror is stale. Refresh
  // its discovery revision once and repeat only the read. A second conflict is
  // returned unchanged; continuous changes must not cause an unbounded loop.
  // No caller-supplied row revision, head or mutation argument is rewritten.
  const refreshedReady = await refreshReady();
  return readProjection(refreshedReady);
};

const getReadyMirror = async ({ origin, companySlug, forceSync = false, signal, onProgress }) => {
  const provider = await resolveLocalCompanyProvider({
    origin,
    companySlug,
    signal,
    allowCached: true,
  });
  if (provider.nativeProvider) return provider;
  const { token, companyEncryption, requestOrigin } = provider;
  const sessionKey = companyContextSessionKey(origin, companySlug);
  const paths = resolveMirrorPaths({
    origin,
    companyId: companyEncryption.runtime.company.id,
  });
  // A sibling chat can mutate the same company while this process is idle.
  // The marker contains no company content, so checking it neither decrypts
  // the snapshot nor performs a network request. A changed token drops both
  // RAM and startup freshness; the normal bounded sync below then joins the
  // cross-process mirror lock and obtains one current immutable generation.
  const mutationToken = await readLocalCompanyMirrorMutationToken(paths);
  if (
    localCompanyMirrorObservedMutation().has(sessionKey)
    && localCompanyMirrorObservedMutation().get(sessionKey) !== mutationToken
  ) {
    localCompanyMirrorSessionCache().delete(sessionKey);
    localCompanyMirrorStartupSynced().delete(sessionKey);
  }

  if (forceSync) {
    // A revision-fence conflict is stronger evidence than the process-local
    // startup marker. Drop only plaintext/session freshness and rebuild from
    // the encrypted generation; the disk mirror itself remains protected and
    // available to the cross-process writer.
    localCompanyMirrorSessionCache().delete(sessionKey);
    localCompanyMirrorStartupSynced().delete(sessionKey);
  }

  const cachedEntry = localCompanyMirrorSessionCache().get(sessionKey);
  if (!forceSync && cachedEntry && cachedEntry.expiresAt > Date.now()) {
    localCompanyMirrorObservedMutation().set(sessionKey, mutationToken);
    return { mirror: cachedEntry.mirror, token, companyEncryption, requestOrigin };
  }
  if (cachedEntry) localCompanyMirrorSessionCache().delete(sessionKey);

  if (!forceSync && localCompanyMirrorStartupSynced().has(sessionKey)) {
    const current = await readMirrorGeneration({ paths, companyEncryption }, signal);
    if (current) {
      localCompanyMirrorObservedMutation().set(sessionKey, mutationToken);
      return {
        mirror: cacheDecryptedMirror(sessionKey, current),
        token,
        companyEncryption,
        requestOrigin,
      };
    }
  }
  const synced = await syncCompanyContextMirror({
    origin,
    token,
    companyEncryption,
    requireFresh: forceSync,
    signal,
    onProgress,
  });
  if (synced.syncInProgress) {
    // A readable fallback keeps this single request available while another
    // process owns the writer, but it is not proof of startup freshness. Do
    // not pin that fallback in RAM for the full ten-minute TTL: the next read
    // must rejoin sync and observe the atomically published generation. An
    // isolated read-only snapshot has instead passed the SAME fresh manifest
    // fences and may use the ordinary bounded RAM cache. It never establishes
    // durable startup freshness; eviction/child close forces a fresh sync again.
    if (synced.readOnlySnapshot) cacheDecryptedMirror(sessionKey, synced.mirror);
    localCompanyMirrorObservedMutation().set(sessionKey, mutationToken);
    return { ...synced, token, companyEncryption, requestOrigin };
  }
  // This process has now completed (or joined) its one startup refresh. Later
  // reads reuse the same decrypted immutable object and its lazy in-memory
  // search index: no network call, disk read, decryption or JSON parse repeats.
  // The plaintext object/index is evicted after ten minutes; only the small
  // startup-freshness marker survives so the next read can reopen encrypted
  // local bytes without an unnecessary remote sync. A new MCP host starts with
  // both caches empty and refreshes again.
  localCompanyMirrorStartupSynced().add(sessionKey);
  // Record the token captured *before* sync. If another mutation races the
  // snapshot request, its newer marker remains visible and forces one more
  // refresh on the next read instead of being accidentally acknowledged.
  localCompanyMirrorObservedMutation().set(sessionKey, mutationToken);
  cacheDecryptedMirror(sessionKey, synced.mirror);
  return { ...synced, token, companyEncryption, requestOrigin };
};

/** A server-proven stale locator cannot use the normal readable fallback.
 * Publish the existing content-free marker for sibling hosts, then join the
 * same bounded writer with requireFresh. Permission/crypto/transport failures
 * and caller cancellation retain their identity; there is no cache repair or
 * new invocation clock. This function is never a mutation retry boundary. */
const refreshMirrorAfterRevisionConflict = async ({ origin, ready, signal }) => {
  signal?.throwIfAborted();
  await invalidateLocalCompanyMirrorSession({ origin, companySlug: ready.mirror.company.slug,
    companyEncryption: ready.companyEncryption });
  return getReadyMirror({ origin, companySlug: ready.mirror.company.slug, forceSync: true, signal });
};

/** Host-only preparation uses the SAME complete, encrypted mirror writer and
 * immutable publication as ordinary reads. It returns no company content or
 * partial search result. The following actual read still obtains fresh native
 * admission and checks the server generation; readiness is never authority. */
export const prepareTrelioLocalCompanyContext = async (origin, companySlug, {signal}={}) => {
  const ready=await getReadyMirror({origin,companySlug:normalizeCompanySlug(companySlug),signal});
  if(ready.nativeProvider)throw new TrelioLocalContextError('LOCAL_CONTEXT_COMPANY_MISMATCH','Company encryption changed during preparation.');
  signal?.throwIfAborted();
  return {schemaVersion:1,prepared:true};
};

/** A pending managed search result is not a retained permission. Before its
 * one-time delivery, a fresh short invocation compares the SAME native manifest
 * generation, including its ACL-filtered inventory. This reads no mirror or
 * answer and never falls back after a refusal. The caller separately fences the
 * original pass and managed scope/epoch/device/envelope before and after it. */
export const isTrelioLocalCompanyGenerationCurrent = async (origin, companySlug, generation, {
  signal, expectedBinding, nativeTool,
}={}) => {
  if (!MIRROR_GENERATION_PATTERN.test(String(generation ?? "")))
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_MANIFEST", "Invalid search generation.");
  const provider = await resolveLocalCompanyProvider({origin, companySlug:normalizeCompanySlug(companySlug), signal,
    ...(expectedBinding ? { existingOnly: true } : {}) });
  if (provider.nativeProvider) throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Company encryption changed.");
  if (expectedBinding && humanSearchBinding(origin, provider) !== expectedBinding) {
    // A changed recipient is an access refusal, not a stale content snapshot.
    // The human search coordinator may refresh only the latter.
    throw new TrelioLocalContextError("LOCAL_CONTEXT_SEARCH_ACCESS_CHANGED", "Доступ к подготовленному поиску изменился. Получите новый native маршрут.");
  }
  const projection = NARROW_CONTEXT_PROJECTION.get(nativeTool);
  const target = { origin: provider.requestOrigin, token: provider.token, companySlug: normalizeCompanySlug(companySlug), signal };
  const manifest = expectedBinding && !projection
    ? await readFullCompanyContextGeneration(target)
    : await fetchManifest({ ...target, projection });
  if (!MIRROR_GENERATION_PATTERN.test(String(manifest?.generation ?? "")))
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_MANIFEST", "Invalid native generation.");
  signal?.throwIfAborted();
  return manifest.generation === generation;
};

// Task-only refinement owns a separate native projection reader and must not
// inherit the full company mirror prerequisite or its long preparation clock.
const HUMAN_SEARCH_TOOLS = new Set(["search", "search_agent_workspace_files", "search_agent_secrets", "search_agent_guidance"]);
const HUMAN_SEARCH_STAGES = new Set(["starting", "access", "mirror_read", "mirror_wait", "manifest", "hydrating", "verifying", "publishing", "searching"]);
export const isHumanCompanySearch = input => input?.operation === "native_read" && HUMAN_SEARCH_TOOLS.has(input.nativeTool);
export const isHumanCompanySearchPoll = input => input?.operation === "search_poll" && HUMAN_SEARCH_TOOLS.has(input.nativeTool)
  && input.arguments && Object.keys(input.arguments).length === 0;
const humanSearchBinding = (origin, provider) => {
  const { runtime } = provider.companyEncryption;
  return sha256(JSON.stringify([origin, provider.token, runtime.company.id,
    runtime.scope.id, runtime.scope.epoch, runtime.device.id]));
};

/** A bridge token fingerprint is local equality metadata, never a credential
 * transport or an access grant. Both processes independently open the SAME OS
 * store and perform fresh native admission. Re-pairing, scope rotation or a
 * different device must not release an old process's retained plaintext. */
export const readHumanCompanySearchAdmission = async (origin, input, { signal } = {}) => {
  if (!(isHumanCompanySearch(input) || isHumanCompanySearchPoll(input)) || currentWorkspaceExecutionProfile()
    || Buffer.byteLength(JSON.stringify(input)) > 64 * 1024)
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Недопустимый запрос локального поиска.");
  const companySlug = normalizeCompanySlug(input.companySlug);
  const provider = await resolveLocalCompanyProvider({ origin, companySlug, signal, existingOnly: true });
  if (provider.nativeProvider) return provider;
  return { binding: humanSearchBinding(origin, provider) };
};

/** Heavy JSON/crypto/index work belongs to ONE isolated process, not the MCP
 * event loop. A real child PID is important: after OOM/termination, the existing
 * mirror lock recovery can prove the writer dead. A thread shares the live MCP
 * PID and would strand that lock. Only bounded query/result IPC crosses here;
 * mirrors, company keys, tokens, paths and proof material never do. */
export const createHumanCompanySearchReader = options => createMirrorReader(options, false);

const createMirrorReader = ({ spawnReader, idleMs = 600_000, stopGraceMs = 5000 } = {}, oneShot) => {
  let child = null, active = null, idleTimer, scope = null, closing = null;
  const error = (code, message) => new TrelioLocalContextError(code, message);
  const close = () => {
    if (closing) return closing;
    clearTimeout(idleTimer);
    const owned = child;
    if (!owned) return Promise.resolve();
    closing = new Promise(resolve => {
      // Let the original signal abort HTTP, settle file workers, erase private
      // staging and release the mirror writer before exit. Only a stuck/native
      // CPU dependency needs termination; it still has a real recoverable PID.
      const timer = setTimeout(() => owned.kill(), stopGraceMs);
      owned.once("close", () => { clearTimeout(timer); resolve(); });
      if (active && owned.connected) {
        try { owned.send({ type: "cancel", id: active.id }, () => {}); }
        catch { owned.kill(); }
      } else owned.kill();
    }).finally(() => { closing = null; });
    return closing;
  };
  const open = () => {
    let environment = sanitizeAgentSkillInheritedEnvironment();
    for (const key of ["TRELIO_PLUGIN_ROOT", "TRELIO_PLUGIN_VERSION", "TRELIO_HOST_RUNTIME_VERSION", "TRELIO_HOST_RUNTIME_DIRECTORY", "TRELIO_WORKSPACE_CLIENT_PROFILE"])
      if (process.env[key] !== undefined) environment[key] = process.env[key];
    const mode = oneShot ? "--company-projection-reader" : "--company-search-reader";
    child = spawnReader ? spawnReader() : fork(fileURLToPath(import.meta.url), [mode], {
      execPath: process.execPath, execArgv: ["--max-old-space-size=2048"],
      env: nodeChildEnvironment(oneShot ? nativeCodexBridgeChildEnvironment(environment) : environment), windowsHide: true,
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    const owned = child;
    // Process diagnostics never expose stderr, exception prose or private paths.
    owned.on("error", () => { active?.reject(error("LOCAL_CONTEXT_SEARCH_FAILED", "Не удалось запустить изолированный поиск.")); });
    owned.on("close", () => {
      if (child === owned) { child = null; scope = null; }
      active?.reject(active.signal?.aborted ? active.signal.reason
        : error("LOCAL_CONTEXT_SEARCH_FAILED", "Процесс поиска завершился до готового ответа. Автоматического повтора нет."));
    });
    owned.on("message", message => {
      const pending = active;
      if (!pending || message?.id !== pending.id) return;
      if (pending.signal?.aborted) return; // Wait for owned process cleanup/close.
      if (message.type === "progress" && HUMAN_SEARCH_STAGES.has(message.stage)) pending.onProgress(message.stage);
      else if (message.type === "progress" && message.stage === "hydration_progress" && pending.stage === "hydrating") {
        pending.onProgress(message.stage);
      }
      else if (message.type === "result" && Buffer.byteLength(JSON.stringify(message)) <= (oneShot ? LOCAL_ACTION_MAX_RESPONSE_BYTES : 512 * 1024)) pending.resolve(message.value);
      else if (message.type === "failure") {
        const code = diagnosticContract.errorCodes.includes(message.code) ? message.code : "LOCAL_CONTEXT_SEARCH_FAILED";
        const failure = error(code, oneShot ? "Не удалось подготовить данные из локального снимка."
          : "Локальный поиск остановлен на этапе " + pending.stage + ". Автоматического повтора нет.");
        if (["LOCAL_CONTEXT_GENERATION_CHANGED", "TRELIO_BACKEND_HTTP_400"].includes(code)) rememberDiagnosticDetail(failure, message.diagnosticEvidence);
        pending.reject(failure);
      } else pending.reject(error("LOCAL_CONTEXT_SEARCH_FAILED", "Некорректный ответ процесса поиска."));
    });
  };
  return { close, async execute(origin, input, admission, { signal, onProgress = () => {} } = {}) {
    signal?.throwIfAborted();
    if (active) throw error("LOCAL_CONTEXT_SEARCH_IN_PROGRESS", "Предыдущий поисковый процесс ещё работает.");
    clearTimeout(idleTimer);
    // An invalidated generation may be closing while a new admitted query
    // arrives. Never send that query into the old, half-closed IPC channel.
    if (closing) await closing;
    signal?.throwIfAborted();
    if (child && scope !== admission.binding) await close();
    if (!child) open();
    scope = admission.binding;
    const owned = child, id = crypto.randomUUID();
    let abort;
    try {
      return await new Promise((resolve, reject) => {
        const pending = { id, resolve, reject, signal, stage: "starting", onProgress(stage) {
          if (stage !== "hydration_progress") this.stage = stage;
          onProgress(stage);
        } };
        active = pending;
        abort = () => {
          // Stop the owned child, then settle after close so another query can
          // never race a still-running mirror writer. Ordinary poll cancellation
          // does not reach this original operation signal.
          void close();
        };
        signal?.addEventListener("abort", abort, { once: true });
        owned.send({ id, origin, input, binding: admission.binding }, failure => {
          if (failure) reject(error("LOCAL_CONTEXT_SEARCH_FAILED", "Не удалось передать запрос процессу поиска."));
        });
      });
    } catch (failure) {
      // A lost/malformed pipe or failed reader cannot leave an unknown active
      // request in a warm child that silently ignores the next query.
      await close();
      throw failure;
    } finally {
      signal?.removeEventListener("abort", abort);
      active = null;
      // Bound plaintext residency and process count independently of company
      // bytes. A larger corpus never purchases an unbounded heap or more readers.
      if (oneShot) await close();
      else {
        idleTimer = setTimeout(() => { void close(); }, idleMs);
        idleTimer.unref?.();
      }
    }
  } };
};

const isolateMirror = () => !IS_HUMAN_SEARCH_READER && !IS_PROJECTION_READER && !currentWorkspaceExecutionProfile();

export const readIsolatedProjection = async ({ origin, provider, companySlug, selection, signal, spawnReader }) => {
  const reader = createMirrorReader({ spawnReader }, true);
  const answer = await reader.execute(origin, { companySlug, ...selection },
    { binding: humanSearchBinding(origin, provider) }, { signal });
  signal?.throwIfAborted();
  return answer;
};

const searchState = connectionResource(() => ({ current: null }), state => state.current?.close());
const createHumanCompanySearches = () => {
  const humanSearchReader = createHumanCompanySearchReader();
  return createCompanySearchOperations({
    authorize: (origin, input, options) => readHumanSearchSource(
      () => readHumanCompanySearchAdmission(origin, input, options), options.signal),
    execute: humanSearchReader.execute,
    validate: (origin, input, value, admission, { signal }) => readHumanSearchSource(
      () => isTrelioLocalCompanyGenerationCurrent(
        origin, input.companySlug, value.generation, { signal, expectedBinding: admission.binding, nativeTool: input.nativeTool }), signal),
    closeReader: humanSearchReader.close,
    isValidationConflict: isLocalProjectionRevisionConflict,
    errorFactory: (code, message, details) => new TrelioLocalContextError(code, message, details),
  });
};
export const completeHumanCompanySearch = (...args) => (searchState().current ??= createHumanCompanySearches()).read(...args);
export const closeHumanCompanySearches = async () => {
  const previous = searchState().current;
  searchState().current = null;
  await previous?.close();
};

export const usesFreshExactTaskRead = (nativeTool, input) => {
  if (!["get_task", "get_tasks", "get_task_instruction_page", "get_task_sections"].includes(nativeTool)) return false;
  const locators = ["get_tasks", "get_task_instruction_page"].includes(nativeTool) ? input?.tasks : [input];
  return Array.isArray(locators) && locators.length > 0 && locators.length <= 20
    && locators.every(locator => /^e-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(locator?.projectSlug)
      && Number.isSafeInteger(Number(locator?.taskNumber)) && Number(locator.taskNumber) > 0);
};

/** Native immutable references already identify the exact source. Parsing
 * supplies coordinates only; fresh native task/document ACL remains mandatory.
 * Historical project aliases still require discovery, never a guessed UUID.
 */
export const exactCompanyFetchLocator = (rawId) => {
  // Точный файл разрешается отдельным обработчиком по UUID, head и пути.
  if (typeof rawId !== "string" || rawId.trimStart().startsWith("workspace-file:")) return null;
  rawId=normalizeBoundedString(rawId,"resultId",4096);
  let task=null;
  if(rawId.startsWith("task:")){
    task=parseMirrorTaskResultId(rawId);
  }else if(rawId.startsWith("context:")){
    const parts=rawId.split(":");
    if(parts.length!==3)return null;
    const documentType=decodeMirrorDocumentIdPart(parts[1]),documentId=decodeMirrorDocumentIdPart(parts[2]);
    if(!/^[a-z][a-z_]{0,63}$/u.test(documentType)||!UUID_PATTERN.test(documentId))return null;
    return {type:"context",documentType,documentId};
  }else if(/^(?:https?:\/\/|\/)/u.test(rawId)){
    const locator=parseMirrorDocumentUrl(rawId);
    if(locator?.type==="task")task=locator;
  }
  return task&&usesFreshExactTaskRead("get_task",task)?{...task,type:"task"}:null;
};

/** The cached encrypted generation provides ONE revision locator, never read
 * permission or source content. The current native document endpoint rechecks
 * object ACL/revision; the SAME canonical instructions callback supplies fresh
 * source rules/profile. A final native document read fences revocation/move.
 * This keeps an already running old MCP facade out of whole-company refresh
 * and its 30s callback deadline, without a restart, new cache or permission map.
 */
const readFreshManagedContextDocument = async ({origin,companySlug,selection,provider,profile,signal}) => {
  const paths=resolveMirrorPaths({origin,companyId:provider.companyEncryption.runtime.company.id});
  const mirror=await readMirrorGeneration({ paths, companyEncryption: provider.companyEncryption }, signal);
  const descriptor=mirror?.contextDocuments?.find(document=>document.id===selection.documentId&&document.type===selection.documentType);
  if(!descriptor)throw new TrelioLocalContextError("LOCAL_CONTEXT_RESULT_NOT_FOUND","Select a current exact source through company search.");
  const read=()=>fetchContextDocumentProjection({origin:provider.requestOrigin,token:provider.token,companySlug,document:descriptor,signal});
  const raw=await read(),document=raw?.document;
  if(document?.id!==selection.documentId||document.type!==selection.documentType||document.revisionToken!==descriptor.revisionToken
    ||document.projectId!==null&&document.projectId!==undefined&&(!UUID_PATTERN.test(document.projectId)
      ||!/^e-[a-f0-9-]{36}$/u.test(document.projectSlug??"")))
    throw rememberDiagnosticDetail(new TrelioLocalContextError("LOCAL_CONTEXT_GENERATION_CHANGED","Exact source coordinates changed."),
      { kind: "generation", stage: "exact_source", reason: "source_coordinates_changed" });
  const hydrated=await hydrateAgentCompanyEncryptedJson({value:raw,origin:provider.requestOrigin,token:provider.token,
    companyEncryption:provider.companyEncryption,signal});
  const rules=await profile.readCompanyContextExact({nativeTool:"get_agent_instructions",input:{companySlug,
    ...(document.projectSlug?{projectSlug:document.projectSlug}:{})},signal});
  if(rules?.company?.id!==provider.companyEncryption.runtime.company.id||rules.company.slug!==companySlug
    ||(rules.project?.id??null)!==(document.projectId??null)||(rules.project?.slug??null)!==(document.projectSlug??null)
    ||typeof rules?.effective?.compiledMarkdown!=="string"||typeof rules.personalProfile?.effective?.compiledMarkdown!=="string")
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_HYDRATION","Complete exact source authority is required.");
  const final=(await read())?.document;
  if(final?.id!==document.id||final.type!==document.type||final.revisionToken!==document.revisionToken
    ||final.projectId!==document.projectId||final.projectSlug!==document.projectSlug)
    throw rememberDiagnosticDetail(new TrelioLocalContextError("LOCAL_CONTEXT_GENERATION_CHANGED","Exact source changed during the read."),
      { kind: "generation", stage: "exact_source", reason: "source_revision_changed" });
  signal?.throwIfAborted();
  return {schemaVersion:1,provider:"local_company_context",sourceRevision:document.revisionToken,document:hydrated.document,
    sourceScope:{company:rules.company,project:rules.project},
    effectiveInstructions:rules.effective,personalProfile:rules.personalProfile.effective};
};

/** Only exact UUID targets bypass discovery; arbitrary fetch/search inputs
 * retain their existing routes. Validate before target HTTP/file reads. */
export const exactWorkspaceReadId = (nativeTool, input, companySlug) => {
  if (nativeTool === "get_workspace") return normalizeUuid(input?.workspaceId, "workspaceId");
  if (nativeTool === "fetch" && typeof input?.id === "string") {
    const id = input.id.trim();
    if (id.startsWith("workspace:")) {
      return normalizeUuid(decodeMirrorDocumentIdPart(id.slice("workspace:".length)), "workspaceId");
    }
    // Encrypted continuations recover the original URL locally. Compare it
    // to the selected provider before issuing the exact ACL-fenced request.
    if (/^(?:https?:\/\/|\/)/u.test(id)) {
      const locator = parseMirrorDocumentUrl(id);
      if (locator?.type === "workspace") {
        if (locator.companySlug !== companySlug) {
          throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Exact source belongs to another company.");
        }
        return locator.workspaceId;
      }
    }
  }
  return null;
};

/** UUID-only exact document reads need no company cache. Slug aliases still
 * require the matching domain's protected inventory; no local alias guess may
 * become a remote path. Capabilities are negotiated by the existing bridge
 * compatibility read, not inferred from an HTTP refusal. */
export const exactContextDocumentReadLocator = (nativeTool, input) => {
  const locator = contextDocumentLocator(nativeTool, input);
  if (!locator) return null;
  const id = locator.documentId ?? (CANONICAL_LOCAL_ROUTE_PATTERN.test(locator.registrySlug ?? locator.pageSlug ?? "")
    ? (locator.registrySlug ?? locator.pageSlug).slice(2) : null);
  if (!UUID_PATTERN.test(id ?? "") || (locator.projectSlug && !CANONICAL_LOCAL_ROUTE_PATTERN.test(locator.projectSlug))) return null;
  return { ...locator, documentId: id };
};

// Restart the whole ephemeral snapshot after a transport failure so no
// hydrated data or final revision proof is borrowed from a failed attempt.
export const readFreshExactContextDocument = options => withSafeBridgeTransport(
  signal => readExactContextDocumentAttempt({ ...options, signal }), { signal: options.signal },
);

const readExactContextDocumentAttempt = async ({
  companySlug, nativeTool, input, selection, provider, signal, unfiledQueue,
  requestJson = pathname => requestExactBridgeJson(provider.requestOrigin, provider.token, pathname, { signal }),
  hydrate = value => hydrateAgentCompanyEncryptedJson({ value, origin: provider.requestOrigin,
    token: provider.token, companyEncryption: provider.companyEncryption, signal }),
}) => {
  if (!selection || !UUID_PATTERN.test(selection.documentId ?? "") || !CONTEXT_DOMAIN_PROJECTIONS.has(selection.type))
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "An exact native document locator is required.");
  if (selection.companySlug && selection.companySlug !== companySlug)
    throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Exact source belongs to another company.");
  const query = new URLSearchParams({ context: "exact-v1" });
  if (nativeTool === "get_regular_work") appendRegularWorkSelection(query, input);
  const pathname = `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}`
    + `/documents/${selection.type}/${selection.documentId}`;
  const validate = raw => {
    if (raw?.company?.id !== provider.companyEncryption.runtime.company.id || raw.company?.slug !== companySlug)
      throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Exact source belongs to another company.");
    const document = raw.contextDocuments?.[0];
    if (raw.schemaVersion !== 2 || !/^[a-f0-9]{64}$/u.test(raw.revisionToken ?? "")
      || !Array.isArray(raw.contextDocuments) || raw.contextDocuments.length !== 1
      || document?.id !== selection.documentId || document.type !== selection.type
      || !document.payload || !matchesContextDocumentScope(raw, document, selection))
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_MANIFEST", "Invalid exact document snapshot.");
    return raw;
  };
  const raw = validate(await requestJson(`${pathname}?${query}`));
  // Only this MVCC-selected document and its governing authority cross the
  // shared hydrator. A late source/project/authority change must not release
  // even a perfectly decrypted but now stale result to the model.
  const mirror = await hydrate(raw);
  const originalLocator = contextDocumentLocator(nativeTool, input);
  if (originalLocator && selectContextDocument(mirror, originalLocator)?.id !== selection.documentId)
    throw new TrelioLocalContextError("LOCAL_CONTEXT_RESULT_NOT_FOUND", "The selected source alias or scope changed.");
  const result = handleNativeLocalContextRead(mirror, nativeTool, input);
  signal?.throwIfAborted();
  query.set("expectedContextRevision", raw.revisionToken);
  const final = validate(await requestJson(`${pathname}?${query}`));
  if (final.revisionToken !== raw.revisionToken)
    throw new TrelioLocalContextError("LOCAL_CONTEXT_GENERATION_CHANGED", "Exact source changed during the read.");
  signal?.throwIfAborted();
  return unfiledQueue ? { ...result, unfiledQueue } : result;
};

/**
 * Read one target without starting, joining or publishing a company mirror.
 * The backend selects canonical ACL/redacted scope and authority in MVCC;
 * existing file readers independently check ACL, ciphertext/AAD and the pinned
 * accepted head. A final fresh target read fences metadata/rules/head changes
 * and revocation during local hydration. Failures never fall back to cached
 * company data or return partially opened files.
 */
export const readFreshExactWorkspaceContext = options => withSafeBridgeTransport(
  signal => readExactWorkspaceContextAttempt({ ...options, signal }), { signal: options.signal },
);

const readExactWorkspaceContextAttempt = async ({
  origin, companySlug, workspaceId, nativeTool = "fetch", input, provider, signal, unfiledQueue,
  requestJson = pathname => requestExactBridgeJson(provider.requestOrigin, provider.token, pathname, { signal }),
  hydrate = value => hydrateAgentCompanyEncryptedJson({ value, origin: provider.requestOrigin,
    token: provider.token, companyEncryption: provider.companyEncryption, signal }),
  readDocuments = workspace => readEncryptedWorkspaceSearchDocuments({ origin: provider.requestOrigin,
    token: provider.token, companyEncryption: provider.companyEncryption, workspaceId,
    acceptedHead: workspace.acceptedHead, signal, inventoryOnly: nativeTool === "get_workspace" }),
}) => {
  workspaceId = normalizeUuid(workspaceId, "workspaceId");
  const pathname = `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}/workspaces/${workspaceId}`;
  const validate = raw => {
    if (raw?.company?.id !== provider.companyEncryption.runtime.company.id || raw.company.slug !== companySlug) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Exact Workspace context belongs to another company.");
    }
    if (raw.schemaVersion !== 1 || !/^[a-f0-9]{64}$/u.test(raw.revisionToken)
      || !Array.isArray(raw.workspaceEntries) || raw.workspaceEntries.length !== 1
      || raw.workspaceEntries[0]?.id !== workspaceId || !Array.isArray(raw.workspaces)
      || (raw.workspaceEntries[0]?.state === "deleted" && raw.workspaces.length !== 0)
      || raw.workspaces.length > 1 || raw.workspaces.some(workspace => workspace.id !== workspaceId
        || !GIT_OBJECT_PATTERN.test(workspace.acceptedHead))) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Invalid exact Workspace snapshot.");
    }
    return raw;
  };
  const raw = validate(await requestJson(pathname));
  if (nativeTool === "get_workspace" && input?.filesPage !== undefined) {
    if (!isMcpWorkspaceFilesPage(input.filesPage))
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Invalid Workspace file continuation.");
    if (input.filesPage.workspaceHead !== raw.workspaces[0]?.acceptedHead)
      throw new TrelioLocalContextError("WORKSPACE_OUTDATED", "The accepted Workspace revision changed. Restart get_workspace without filesPage.");
  }
  const scoped = await hydrate(raw);
  const workspaces = [];
  for (const workspace of scoped.workspaces) {
    workspaces.push({ ...workspace, documents: await readDocuments(workspace) });
  }
  signal?.throwIfAborted();
  const final = validate(await requestJson(`${pathname}?expectedRevision=${raw.revisionToken}`));
  if (final.revisionToken !== raw.revisionToken) {
    throw new TrelioLocalContextError("WORKSPACE_OUTDATED", "Workspace changed during the exact read.");
  }
  const snapshot = { ...scoped, workspaces };
  const result = nativeTool === "get_workspace"
    ? handleNativeLocalContextRead(snapshot, nativeTool, input)
    : fetchMirrorResult(snapshot, `workspace:${workspaceId}`, input?.knownInstructionLayerKeys);
  return unfiledQueue ? { ...result, unfiledQueue } : result;
};

/** A scoped, ephemeral projection is intentionally never published as a search
 * generation. Live task ACL and instruction revisions are checked on every
 * page; another task's comments cannot invalidate this task's authority. */
export const readFreshExactTaskContext = options => withSafeBridgeTransport(
  signal => readExactTaskContextAttempt({ ...options, signal }), { signal: options.signal },
);

const readExactTaskContextAttempt = async ({ origin, companySlug, nativeTool, input, provider, signal, unfiledQueue,
  contextRead,
  requestJson = (pathname, body) => requestExactBridgeJson(provider.requestOrigin, provider.token, pathname, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal,
  }),
  hydrate = value => hydrateAgentCompanyEncryptedJson({ value, origin: provider.requestOrigin,
    token: provider.token, companyEncryption: provider.companyEncryption, signal }),
}) => {
  const locators = ["get_tasks", "get_task_instruction_page"].includes(nativeTool) ? input.tasks : [input];
  if (locators.some(locator => locator.companySlug !== companySlug)) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Exact tasks must belong to the selected company.");
  }
  const raw = await requestJson(`/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}/tasks/read`, {
    tasks: locators.map(locator => ({ projectSlug: locator.projectSlug, taskNumber: Number(locator.taskNumber) })),
    ...(contextRead?{contextRead,...(nativeTool==='get_agent_procedure'?{procedureId:input.procedureId}:{}),
      ...(nativeTool==='get_task_create_meta'&&input.targetProjectSlug?{targetProjectSlug:input.targetProjectSlug}:{})}:{}),
  });
  if (raw.company?.id !== provider.companyEncryption.runtime.company.id || raw.company?.slug !== companySlug) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Exact task context belongs to another company.");
  }
  const mirror = await hydrate(raw);
  // Include live context before choosing inline/pages. Appending it after the
  // schema-v3 budget check could overflow a borderline instruction page.
  const localInput=contextRead?.endsWith('_company')?{...input,projectSlug:undefined}
    :contextRead==='task_create_meta'&&input.targetProjectSlug?{...input,projectSlug:input.targetProjectSlug}:input;
  const result = handleNativeLocalContextRead(unfiledQueue ? { ...mirror, unfiledQueue } : mirror, nativeTool, localInput);
  // Legacy fetch builds its envelope from task.payload and drops extra mirror
  // properties. Preserve the live queue just like the full-mirror read.
  return unfiledQueue && nativeTool === "fetch" ? { ...result, unfiledQueue } : result;
};

// Use the canonical server corpus and the same local matching, while keeping
// narrow reads out of the writer, file pipeline and decrypted mirror cache.
export const readNarrowCompanyContext = async ({
  origin, companySlug, nativeTool, input, provider, signal, onSearchSnapshot, unfiledQueue, receiptProjects,
}) => {
  const withLiveContext = result => unfiledQueue ? { ...result, unfiledQueue } : result;
  const projection = contextReadProjection(nativeTool, input);
  const read = async (selected = projection) => {
    const value = await fetchManifest({ origin: provider.requestOrigin, token: provider.token, companySlug, signal,
      projection: selected });
    if (value?.provider !== "local_company_context" || value.company?.slug !== companySlug
      || value.company?.id !== provider.companyEncryption.runtime.company.id
      || !MIRROR_GENERATION_PATTERN.test(String(value.generation ?? ""))
      || !Array.isArray(value.contextDocuments)
      || (value.schemaVersion === 2 && !Array.isArray(value.searchDocuments))
      || (projection === "workspaces" && !Array.isArray(value.workspaces))) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_MANIFEST", "Fippo returned an invalid narrow context projection.");
    }
    return value;
  };
  const readManifest = () => projection === "guidance" || projection === "secrets"
    ? readHumanSearchSource(() => read(), signal) : read();
  const buildCandidate = (raw, previous) => {
    const taskSearchOnly = projection === "tasks";
    const sourceType = [...CONTEXT_DOMAIN_PROJECTIONS].find(([, value]) => value === projection)?.[0];
    const domainRead = Boolean(sourceType);
    const exactDomainRead = domainRead && !CONTEXT_LIST_TOOLS.has(nativeTool) && nativeTool !== "search_meetings";
    const acceptedHeads = new Map((raw.acceptedWorkspaces ?? []).map(workspace => [workspace.id, workspace.acceptedHead]));
    // A legacy server may return a full company manifest from the negotiated
    // header GET. Strip unrelated domains BEFORE protected payload hydration.
    // Workspace lists only join accepted HEAD metadata; no file/bundle reader,
    // writer lock or shared mirror publication belongs in an inventory request.
    const selected = inheritAgentCompanyEncryptedSnapshot(raw, {
      ...raw,
      acceptedWorkspaces: [],
      workspaces: projection === "workspaces" ? (raw.workspaces ?? []).map(workspace => ({ ...workspace,
        acceptedHead: workspace.acceptedHead ?? workspace.repository?.acceptedHead ?? acceptedHeads.get(workspace.id) ?? null,
      })) : [],
      contextDocuments: domainRead ? (raw.contextDocuments ?? []).filter(document => document.type === sourceType) : [],
      instructions: exactDomainRead ? raw.instructions : null,
      tasks: taskSearchOnly || projection === "task_inventory" ? raw.tasks : [],
      agentSkills: projection === "guidance" ? raw.agentSkills : null,
      agentProcedures: projection === "guidance" ? raw.agentProcedures : [],
      ...(raw.schemaVersion === 2 ? { searchDocuments: (raw.searchDocuments ?? []).filter(document => (
        taskSearchOnly ? document.type === "task" : projection === "secrets" ? document.type === "agent-secret"
          : domainRead && (document.metadata?.sourceType === sourceType || document.type === sourceType)
      )) } : {}),
    });
    return buildMirror({ origin, requestOrigin: provider.requestOrigin, token: provider.token,
      companyEncryption: provider.companyEncryption, rawManifest: selected, previous, signal, taskSearchOnly });
  };
  const prepare = async () => {
    const manifest = await readManifest();
    return { ...provider, mirror: await buildCandidate(manifest, null),
      taskInventoryReady: [1, 2].includes(manifest.taskInventoryVersion),
      taskInventoryVersion: manifest.taskInventoryVersion };
  };
  if (projection === "tasks") {
    const ready = await buildStableCompanyMirror({
      previous: null, readManifest, readFence: () => read("tasks_fence"), buildCandidate,
      publish: async mirror => mirror,
    });
    signal?.throwIfAborted();
    onSearchSnapshot?.(ready.mirror.serverGeneration);
    return withLiveContext(handleNativeLocalContextRead(ready.mirror, nativeTool, input));
  }
  let ready = await prepare();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const locator = contextDocumentLocator(nativeTool, input);
      if (locator && ready.mirror.contextInventoryVersion === 1) {
        const document = selectContextDocument(ready.mirror, locator);
        if (!document) throw new TrelioLocalContextError("LOCAL_CONTEXT_RESULT_NOT_FOUND", "Exact source is absent from this domain inventory.");
        if (provider.companyContextCapabilities?.exactDocumentReadVersion !== 1)
          throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_MANIFEST", "Inventory-only source requires a compatible exact document reader.");
        // Inventory revisions intentionally fence summaries, not rich bodies.
        // After local alias resolution ask the exact endpoint for its own new
        // MVCC token; never submit a summary token as a full-document revision.
        return await readFreshExactContextDocument({ companySlug, nativeTool, input,
          selection: { ...locator, documentId: document.id,
            // Alias resolution already established this immutable scope UUID.
            // Raw exact responses carry protected aliases; do not compare an
            // undecrypted string to the user's historical project spelling.
            ...(locator.projectSlug && document.projectId ? { projectSlug: `e-${document.projectId}` } : {}),
          }, provider, signal, unfiledQueue });
      }
      const mirror = projection === "task_inventory" || CONTEXT_LIST_TOOLS.has(nativeTool) || locator
        ? await hydrateMirrorForNativeRead({ ready, nativeTool, input, signal }) : ready.mirror;
      // Task receipts need display names, including archived projects and
      // a move destination. Do not page a public list or hydrate task bodies.
      if (projection === "projects" && receiptProjects) return {
        company: buildLocalCompanySummary(mirror.company),
        projects: mirror.projects.filter(p => receiptProjects.has(p.slug) || receiptProjects.has(p.id))
          .map(buildLocalProjectSummary),
        tasks: [],
      };
      const result = handleNativeLocalContextRead(mirror, nativeTool, input);
      // Selected task details only fence those rows: a new matching task or a
      // member rename can change the page/total without touching their tokens.
      // Domain summaries have no detail GET at all. Fence the SAME inventory,
      // including empty pages, and share ONE rebuild budget with detail 409s.
      // Never publish this partial company snapshot or turn a denied request
      // into stale-cache success; both attempts keep the original signal.
      if (projection === "task_inventory" || NARROW_INVENTORY_PROJECTIONS.has(projection)) {
        const final = await readManifest();
        if (final.generation !== mirror.serverGeneration) {
          if (attempt === 0) { ready = await prepare(); continue; }
          throw new TrelioLocalContextError("LOCAL_CONTEXT_GENERATION_CHANGED", "Domain inventory changed during the read.");
        }
      }
      signal?.throwIfAborted();
      onSearchSnapshot?.(mirror.serverGeneration);
      return withLiveContext(result);
    } catch (error) {
      if (attempt !== 0 || !isLocalProjectionRevisionConflict(error)) throw error;
      ready = await prepare();
    }
  }

};

export const handleTrelioLocalContextOperation = async (
  origin,
  rawInput,
  { signal, readUnfiledQueue, onSearchSnapshot, onSearchProgress } = {},
) => {
  const operation = String(rawInput?.operation || "").trim();
  const companySlug = normalizeCompanySlug(rawInput?.companySlug);
  const provider = await resolveLocalCompanyProvider({ origin, companySlug, signal });
  if (provider.nativeProvider) return provider.result;

  // Older clients may still send the former bound. Reject before a cold index
  // is built, even for a previously issued server-selected continuation.
  if (operation === "native_read" && ["search", "search_agent_workspace_files"].includes(rawInput?.nativeTool)) {
    assertSearchFormulationCount(rawInput?.arguments?.queries);
  } else if (operation === "search" || operation === "search_workspace_files") {
    assertSearchFormulationCount(rawInput?.queries);
  }

  if (operation === "native_read") {
    const nativeTool = String(rawInput?.nativeTool || "").trim();
    const input = rawInput?.arguments;
    const profile = currentWorkspaceExecutionProfile();
    const readInventoryLiveContext = () => MCP_UNFILED_CONTEXT_RESPONSE_TOOLS.has(nativeTool)
      ? readUnfiledResponseContext(origin, companySlug,
        { signal, ...(readUnfiledQueue ? { readQueue: readUnfiledQueue } : {}) }) : undefined;
    if (NARROW_CONTEXT_PROJECTION.has(nativeTool)
      && (nativeTool === "search_tasks" || !profile?.canReadCompanyContextExact?.(nativeTool))) {
      return readNarrowCompanyContext({ origin, companySlug, nativeTool, input, provider, signal, onSearchSnapshot,
        unfiledQueue: await readInventoryLiveContext() });
    }
    if (profile?.canReadCompanyContextExact?.(nativeTool)) {
      if (!input || typeof input !== "object" || Array.isArray(input))
        throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "An exact native read input is required.");
      // Only a historical protected alias needs a search generation. Current
      // native e-UUID locators and UUID-only source/history reads go straight
      // through their SAME exact native callbacks, not an approximate mirror.
      const needsAlias = typeof input.projectSlug === "string" && !/^e-[0-9a-f-]{36}$/u.test(input.projectSlug);
      const ready = needsAlias ? await getReadyMirror({ origin, companySlug, signal }) : null;
      if (ready?.nativeProvider) throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Company encryption changed.");
      const selected = ready ? canonicalizeLocalActionProjectSlugs(input, ready.mirror) : input;
      return profile.readCompanyContextExact({ nativeTool, input: selected, signal });
    }
    // Search already supplied exact coordinates. Current task MVCC and
    // document revision/ACL readers do not require another company manifest.
    // This path also works through an old long-lived facade with no v3 hint.
    const source = nativeTool === "fetch" ? exactCompanyFetchLocator(input?.id) : null;
    if (source?.type === "task") {
      if (source.companySlug !== companySlug) throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Exact source belongs to another company.");
      return readFreshExactTaskContext({ origin, companySlug, nativeTool, input: { ...input, ...source }, provider, signal,
        unfiledQueue: await readInventoryLiveContext() });
    }
    const documentSelection = exactContextDocumentReadLocator(nativeTool, input);
    if (documentSelection && provider.companyContextCapabilities?.exactDocumentReadVersion === 1) {
      const unfiledQueue = MCP_UNFILED_CONTEXT_RESPONSE_TOOLS.has(nativeTool)
        ? await readUnfiledResponseContext(origin, companySlug,
          { signal, ...(readUnfiledQueue ? { readQueue: readUnfiledQueue } : {}) }) : undefined;
      return readFreshExactContextDocument({ companySlug, nativeTool, input,
        selection: documentSelection, provider, signal, unfiledQueue });
    }
    // Historical aliases and older servers need discovery of this domain only.
    // A failed capable exact read never reaches this compatibility branch.
    if (contextReadProjection(nativeTool, input))
      return readNarrowCompanyContext({ origin, companySlug, nativeTool, input, provider, signal, onSearchSnapshot,
        unfiledQueue: await readInventoryLiveContext() });
    const workspaceId = exactWorkspaceReadId(nativeTool, input, companySlug);
    if (workspaceId) {
      const unfiledQueue = MCP_UNFILED_CONTEXT_RESPONSE_TOOLS.has(nativeTool)
        ? await readUnfiledResponseContext(origin, companySlug,
          { signal, ...(readUnfiledQueue ? { readQueue: readUnfiledQueue } : {}) }) : undefined;
      return readFreshExactWorkspaceContext({ origin, companySlug, workspaceId, nativeTool,
        input, provider, signal, unfiledQueue });
    }
    if (usesFreshExactTaskRead(nativeTool, input)) {
      if (input?.companySlug && input.companySlug !== companySlug) {
        throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Exact read belongs to another company.");
      }
      if (nativeTool === "get_task_sections") {
        return getTaskSectionsFromProvider({ origin: provider.requestOrigin, token: provider.token,
          companyEncryption: provider.companyEncryption, mirror: { company: { slug: companySlug } },
          rawInput: input, fresh: true, signal });
      }
      const unfiledQueue = MCP_UNFILED_CONTEXT_RESPONSE_TOOLS.has(nativeTool)
        ? await readUnfiledResponseContext(origin, companySlug,
          { signal, ...(readUnfiledQueue ? { readQueue: readUnfiledQueue } : {}) }) : undefined;
      return readFreshExactTaskContext({ origin, companySlug, nativeTool, input, provider, signal, unfiledQueue });
    }
    if (nativeTool === "get_agent_workspace" || nativeTool === "get_agent_workspace_by_scope") {
      const argumentsObject = rawInput?.arguments;
      if (!argumentsObject || typeof argumentsObject !== "object" || Array.isArray(argumentsObject)) {
        throw new TrelioLocalContextError(
          "LOCAL_CONTEXT_INVALID_INPUT",
          "Workspace overview requires the exact native argument object.",
        );
      }
      let pathname;
      if (nativeTool === "get_agent_workspace") {
        const workspaceId = normalizeUuid(argumentsObject.workspaceId, "workspaceId");
        pathname = `/api/agent-workspaces/workspaces/${workspaceId}`;
      } else {
        const taskId = normalizeUuid(argumentsObject.taskId, "taskId");
        pathname = `/api/agent-workspaces/scopes/task/${taskId}`;
      }
      // The exact HTTP reader can skip the heavy columns before local
      // hydration. Older backends ignore the query; the portable projector
      // still bounds their model-facing response after hydration.
      if (argumentsObject.responseDetail !== "full") pathname += "?view=compact";
      const rawOverview = await readJson(await request(
        provider.requestOrigin,
        provider.token,
        pathname,
        { signal },
      ));
      if (
        rawOverview?.company?.id !== provider.companyEncryption.runtime.company.id
        || rawOverview?.company?.slug !== provider.companyEncryption.runtime.company.slug
      ) {
        throw new TrelioLocalContextError(
          "LOCAL_WORKSPACE_COMPANY_MISMATCH",
          "Fippo returned a Workspace overview for another encrypted company.",
        );
      }
      const overview = await hydrateAgentCompanyEncryptedJson({
        value: rawOverview, origin, token: provider.token, companyEncryption: provider.companyEncryption, signal,
      });
      const unfiledQueue = MCP_UNFILED_CONTEXT_RESPONSE_TOOLS.has(nativeTool)
        ? await readUnfiledResponseContext(origin, companySlug,
            { signal, ...(readUnfiledQueue ? { readQueue: readUnfiledQueue } : {}) }) : undefined;
      return unfiledQueue ? { ...overview, unfiledQueue } : overview;
    }
    if (nativeTool === "list_agent_workspace_revisions") {
      const workspaceId = normalizeUuid(input?.workspaceId, "workspaceId");
      const query = new URLSearchParams();
      for (const key of ["cursor", "limit", "head"]) if (input[key] !== undefined) query.set(key, String(input[key]));
      const raw = await readJson(await request(provider.requestOrigin, provider.token,
        `/api/agent-workspaces/workspaces/${workspaceId}/revisions${query.size ? `?${query}` : ""}`, { signal }));
      if (raw?.company?.id !== provider.companyEncryption.runtime.company.id)
        throw new TrelioLocalContextError("LOCAL_WORKSPACE_COMPANY_MISMATCH", "Workspace history belongs to another company.");
      return hydrateAgentCompanyEncryptedJson({ value: raw, origin, token: provider.token,
        companyEncryption: provider.companyEncryption, signal });
    }
  }

  // Compatibility operations carry the same canonical coordinates outside
  // the native arguments envelope. Preserve their live queue and exact ACL.
  if (operation === "get_task" || operation === "fetch") {
    // Older dispatchers use resultId instead of native_read.arguments.id.
    // Give both shapes the same live fence before any full mirror fallback.
    const workspaceId = operation === "fetch" && exactWorkspaceReadId("fetch", { id: rawInput.resultId }, companySlug);
    if (workspaceId) {
      return readFreshExactWorkspaceContext({ origin, companySlug, workspaceId, nativeTool: operation, provider, signal,
        input: { id: rawInput.resultId, knownInstructionLayerKeys: rawInput.knownInstructionLayerKeys },
        unfiledQueue: await readUnfiledResponseContext(origin, companySlug,
          { signal, ...(readUnfiledQueue ? { readQueue: readUnfiledQueue } : {}) }) });
    }
    const target = operation === "get_task" ? rawInput : exactCompanyFetchLocator(rawInput.resultId);
    if (usesFreshExactTaskRead("get_task", target)) {
      if (target.companySlug !== companySlug) throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Exact source belongs to another company.");
      return readFreshExactTaskContext({ origin, companySlug, nativeTool: operation, provider, signal,
        input: { ...target, id: rawInput.resultId, knownInstructionLayerKeys: rawInput.knownInstructionLayerKeys },
        unfiledQueue: await readUnfiledResponseContext(origin, companySlug,
          { signal, ...(readUnfiledQueue ? { readQueue: readUnfiledQueue } : {}) }) });
    }
  }

  // Exact reads above never pay for a second process. Only the legacy/full
  // path can open the whole mirror. Keep the large object graph in the PID
  // which holds its disk lock and return only the selected response.
  if (isolateMirror() && !readUnfiledQueue) {
    const answer = await readIsolatedProjection({ origin, companySlug, provider, signal,
      selection: { kind: "read", rawInput } });
    if (answer.generation) onSearchSnapshot?.(answer.generation);
    return answer.result;
  }
  return readMirrorResult({ origin, companySlug, signal, rawInput, readUnfiledQueue, onSearchProgress, onSearchSnapshot });
};

const readMirrorResult = async ({ origin, companySlug, signal, initial, rawInput, readUnfiledQueue, onSearchProgress, onSearchSnapshot }) => {
  const operation = String(rawInput?.operation || "").trim();
  const ready = initial ?? await getReadyMirror({ origin, companySlug, signal, onProgress: onSearchProgress });
  if (ready.nativeProvider) return ready.result;

  // Trusted in-process completion observer only: raw MCP arguments cannot
  // supply it. Bind the pending answer to exactly the complete snapshot used by
  // this query, without a second mirror read/decrypt or a cached native grant.
  if (operation === "native_read" && (HUMAN_SEARCH_TOOLS.has(rawInput.nativeTool) || rawInput.nativeTool === "fetch"))
    onSearchSnapshot?.(ready.mirror.serverGeneration);

  // The backend owns which response DTOs may carry live context. Polls,
  // proposal snapshots and unrelated receipts must keep their existing ABI.
  const responseTool = operation === "native_read" ? String(rawInput?.nativeTool || "").trim()
    : operation === "get_task" ? "get_task" : operation === "fetch" ? "fetch"
      : operation === "list" && rawInput?.resource === "workspaces" ? "list_workspaces" : null;
  const unfiledQueue = MCP_UNFILED_CONTEXT_RESPONSE_TOOLS.has(responseTool)
    ? await readUnfiledResponseContext(origin, companySlug,
        { signal, ...(readUnfiledQueue ? { readQueue: readUnfiledQueue } : {}) }) : undefined;
  const liveMirror = mirror => unfiledQueue ? { ...mirror, unfiledQueue } : mirror;
  const liveResult = result => unfiledQueue && result && typeof result === "object"
    ? { ...result, unfiledQueue } : result;

  if (operation === "native_read") {
    const nativeTool = String(rawInput?.nativeTool || "").trim();
    if (!LOCAL_ACTION_TOOL_NAME_PATTERN.test(nativeTool)) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "nativeTool must contain the exact Fippo MCP read tool selected by the server.",
      );
    }
    if (nativeTool === "get_task_sections") {
      return readLocalProjectionWithRevisionRefresh({
        initialReady: ready,
        readProjection: (currentReady) => {
          if (currentReady.nativeProvider) return currentReady.result;
          return getTaskSectionsFromProvider({
            origin: currentReady.requestOrigin,
            token: currentReady.token,
            companyEncryption: currentReady.companyEncryption,
            mirror: currentReady.mirror,
            rawInput: rawInput?.arguments,
            signal,
          });
        },
        refreshReady: async () => {
          // Propagate a content-free freshness marker so sibling MCP hosts do
          // not retain the same server-proven stale generation. The refresh
          // retries only this read and never repeats a mutation.
          await invalidateLocalCompanyMirrorSession({
            origin,
            companySlug,
            companyEncryption: ready.companyEncryption,
          });
          return getReadyMirror({
            origin,
            companySlug,
            forceSync: true,
            signal,
          });
        },
      });
    }
    const input = rawInput?.arguments && typeof rawInput.arguments === "object"
      ? rawInput.arguments
      : {};
    const detailedMirror = await hydrateNativeReadWithRevisionRefresh({
      origin, ready,
      nativeTool,
      input,
      signal,
    });
    onSearchProgress?.("searching");
    return liveResult(handleNativeLocalContextRead(liveMirror(detailedMirror), nativeTool, input));
  }
  if (operation === "search") {
    return handleNativeLocalContextRead(ready.mirror, "search", rawInput);
  }
  if (operation === "search_workspace_files") {
    return searchWorkspaceFilesFromMirror(ready.mirror, rawInput?.queries, rawInput?.limit);
  }
  if (operation === "list") {
    const listMirror = rawInput?.resource === "tasks"
      ? await hydrateMirrorTaskDetails({
          mirror: ready.mirror,
          taskIds: (ready.mirror.tasks ?? [])
            .filter(buildMirrorProjectScopeMatcher(ready.mirror, rawInput?.projectSlug || null))
            .map((task) => task.id),
          origin: ready.requestOrigin,
          token: ready.token,
          companyEncryption: ready.companyEncryption,
          signal,
        })
      : ready.mirror;
    return liveResult(listCompanyContextMirror(
      listMirror, rawInput?.resource, rawInput?.offset, rawInput?.limit, rawInput?.projectSlug,
    ));
  }
  if (operation === "get_task") {
    const projectSlug = normalizeBoundedString(rawInput?.projectSlug, "projectSlug", 120);
    const taskNumber = Number(rawInput?.taskNumber);
    if (!Number.isSafeInteger(taskNumber) || taskNumber <= 0) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "taskNumber must be positive.");
    }
    // Compatibility callers now receive the same schema-v3 compact core as
    // native get_task. Heavy comments, people and workflow stay behind one
    // explicit get_task_sections read instead of reviving the legacy payload.
    const input = {
      companySlug,
      projectSlug,
      taskNumber,
    };
    const detailedMirror = await hydrateNativeReadWithRevisionRefresh({
      origin, ready,
      nativeTool: "get_task",
      input,
      signal,
    });
    return buildLocalExactTaskRead(liveMirror(detailedMirror), [input], rawInput?.knownInstructionLayerKeys);
  }
  if (operation === "fetch") {
    const detailedMirror = await hydrateNativeReadWithRevisionRefresh({
      origin, ready,
      nativeTool: "fetch",
      input: { id: rawInput?.resultId },
      signal,
    });
    return liveResult(fetchMirrorResult(
      liveMirror(detailedMirror), rawInput?.resultId, rawInput?.knownInstructionLayerKeys,
    ));
  }
  if (operation === "get_workspace_file") {
    return getWorkspaceFileFromMirror(ready.mirror, {
      workspaceId: rawInput?.workspaceId,
      workspaceHead: rawInput?.workspaceHead,
      filePath: rawInput?.filePath,
    });
  }
  throw new TrelioLocalContextError(
    "LOCAL_CONTEXT_INVALID_INPUT",
    "operation must be native_read, search, search_workspace_files, list, get_task, fetch or get_workspace_file.",
  );
};

export const handleTrelioLocalProposalOperation = async (
  origin,
  rawInput,
  { signal, requestProposalFormLabels = false, onProposalPresentation } = {},
) => {
  const companySlug = normalizeCompanySlug(rawInput?.companySlug);
  const operation = String(rawInput?.operation || "").trim();
  const rawKind = String(rawInput?.kind || "").trim();
  const kind = rawKind === "bundle" ? rawKind : normalizeProposalKind(rawKind);
  const rawPayload = rawInput?.payload;
  if (!rawPayload || typeof rawPayload !== "object" || Array.isArray(rawPayload)) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "payload must be an object.",
    );
  }
  const provider = await resolveLocalCompanyProvider({
    origin, companySlug, signal, requestProposalFormLabels, onProposalPresentation,
  });
  if (provider.nativeProvider) return provider.result;

  const readTargets = targets => isolateMirror()
    ? readIsolatedProjection({ origin, provider, companySlug, signal,
        selection: { kind: "targets", targets: targets.filter(t => t?.projectSlug).map(
          ({ projectSlug, taskNumber }) => ({ projectSlug, taskNumber })) } })
    : getReadyMirror({ origin, companySlug, signal });

  if (kind === "bundle") {
    if (operation !== "save") {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "A proposal bundle supports only operation=save; context and final actions remain per card.",
      );
    }
    let ready = null;
    const rawAutomaticStarts = [];
    const staleCards = [];
    const rawBlocks = rawPayload.completions === undefined ? rawPayload.blocks
      : await prepareLocalTaskReviewCompletions({ companySlug, payload: rawPayload,
        onAutomaticStart: (start) => rawAutomaticStarts.push(start),
        onStaleCard: (card) => staleCards.push(card),
        resolve: (body) => postProposalRequest({ origin: provider.requestOrigin, token: provider.token,
          companySlug, endpoint: "completion", body, signal }) });
    const automaticStarts = await Promise.all(rawAutomaticStarts.map((value) => hydrateAgentCompanyEncryptedJson({
      value, origin: provider.requestOrigin, token: provider.token, companyEncryption: provider.companyEncryption, signal,
    })));
    if (!rawBlocks?.length && automaticStarts.length && !staleCards.length) {
      return { schemaVersion: 1, provider: "local_company_context", proposalBundle: {
        schemaVersion: 1, kind: "taskProposalBlocks", blocks: appendAutomaticWorkStartCards([], [], automaticStarts),
      } };
    }
    if (rawPayload.completions !== undefined && rawBlocks.length === 0 && !staleCards.length) {
      return { schemaVersion: 1, provider: "local_company_context", proposalBundle: {
        schemaVersion: 1, kind: "taskProposalBlocks", blocks: [{ type: "text",
          markdown: "No proposals selected. Existing drafts and task state are unchanged." }],
      } };
    }
    return prepareLocalProposalBundle({
      companySlug,
      rawBlocks,
      automaticStarts,
      staleCards,
      canonicalizeTarget: (target, blocks) => canonicalizeLocalProposalTarget(target, async () => {
        // Only actual historical aliases share one projection in this bundle.
        ready ??= await readTargets(blocks.map(block => block.target));
        if (ready.nativeProvider) throw new TrelioLocalContextError(
          "LOCAL_CONTEXT_COMPANY_MISMATCH", "Company encryption changed during proposal preparation.");
        return ready.mirror;
      }),
      saveProposal: async ({ kind: blockKind, rawPayload: blockPayload }) => {
        const rawResult = await saveLocalProposal({
          origin,
          requestOrigin: provider.requestOrigin,
          token: provider.token,
          companyEncryption: provider.companyEncryption,
          companySlug,
          kind: blockKind,
          rawPayload: blockPayload,
          signal,
        });
        const hydrated = await hydrateAgentCompanyEncryptedJson({
          value: rawResult,
          origin: provider.requestOrigin,
          token: provider.token,
          companyEncryption: provider.companyEncryption,
          signal,
        });
        Object.defineProperty(hydrated, LOCAL_PROPOSAL_FILES, { value: rawResult[LOCAL_PROPOSAL_FILES] ?? [] });
        return hydrated;
      },
    });
  }

  let proposalTarget = null;
  if (operation === "context" || operation === "save") {
    proposalTarget = await canonicalizeLocalProposalTarget(rawPayload.target, async () => {
      const ready = await readTargets([rawPayload.target]);
      if (ready.nativeProvider) throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_COMPANY_MISMATCH", "Company encryption changed during proposal preparation.");
      return ready.mirror;
    });
  }

  let rawResult;
  if (operation === "context") {
    rawResult = await postProposalRequest({
      origin: provider.requestOrigin,
      token: provider.token,
      companySlug,
      endpoint: "context",
      body: {
        kind,
        target: proposalTarget,
      },
      signal,
    });
  } else if (operation === "save") {
    rawResult = await saveLocalProposal({
      origin,
      requestOrigin: provider.requestOrigin,
      token: provider.token,
      companyEncryption: provider.companyEncryption,
      companySlug,
      kind,
      rawPayload: { ...rawPayload, target: proposalTarget },
      signal,
    });
  } else if (operation === "action") {
    rawResult = await applyLocalProposalAction({
      origin,
      requestOrigin: provider.requestOrigin,
      token: provider.token,
      companyEncryption: provider.companyEncryption,
      companySlug,
      kind,
      rawPayload,
      signal,
    });
  } else {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "operation must be context, save or action.",
    );
  }

  const hydrated = await hydrateAgentCompanyEncryptedJson({
    value: rawResult,
    origin: provider.requestOrigin,
    token: provider.token,
    companyEncryption: provider.companyEncryption,
    signal,
  });
  Object.defineProperty(hydrated, LOCAL_PROPOSAL_FILES, { value: rawResult[LOCAL_PROPOSAL_FILES] ?? [] });
  if (
    operation === "action"
    && kind === "comment"
    && String(rawPayload?.action ?? "").trim() === "publish"
  ) {
    assertHydratedLocalProposalPublicationMatches({
      publication: hydrated,
      expectedBodyJson: rawResult[LOCAL_PROPOSAL_PUBLICATION_DOCUMENT],
    });
  }
  if (operation === "save" && kind === "comment" && Array.isArray(hydrated?.automaticWorkStartProposals)
    && hydrated.automaticWorkStartProposals.length) {
    return { schemaVersion: 1, provider: "local_company_context", proposalBundle: {
      schemaVersion: 1, kind: "taskProposalBlocks", blocks: appendAutomaticWorkStartCards([
        { type: "commentProposal", itemId: "proposal-1", status: "ready", proposal: hydrated },
      ]),
    } };
  }
  return buildProposalLocalResult(origin, hydrated);
};

export const canonicalizeLocalActionProjectSlugs = (value, mirror) => {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeLocalActionProjectSlugs(item, mirror));
  }
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([field, child]) => {
    if (field === "projectSlug" && typeof child === "string") {
      const project = resolveMirrorProjectBySlug(mirror, child.trim());
      return [field, project?.slug ?? child];
    }
    return [field, canonicalizeLocalActionProjectSlugs(child, mirror)];
  }));
};

/**
 * Read exactly one user-selected transcript on the trusted device. The bridge
 * sends text through the ordinary meeting ACL and proof path. The absolute
 * path stays in the local invocation and source bytes never enter model-visible
 * tool arguments or results.
 */
export const readLocalMeetingTranscriptFile = async (localFilePath) => {
  if (typeof localFilePath !== "string" || !path.isAbsolute(localFilePath)
    || localFilePath.length > 8_192) {
    throw new TrelioLocalContextError("LOCAL_ACTION_INVALID_UPLOAD_PATH", "The transcript requires one absolute local file path.");
  }
  const metadata = await fs.lstat(localFilePath).catch((error) => {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_TRANSCRIPT_FILE_UNAVAILABLE",
      "The local transcript file is unavailable on this device.",
      { causeCode: error?.code ?? null },
    );
  });
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size < 1
    || metadata.size > 2_000_000) {
    throw new TrelioLocalContextError("LOCAL_ACTION_TRANSCRIPT_FILE_INVALID", "The transcript must be one regular UTF-8 file of at most 2 MB.");
  }
  const handle = await fs.open(localFilePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)).catch((error) => {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_TRANSCRIPT_FILE_UNAVAILABLE",
      "The local transcript file could not be opened on this device.",
      { causeCode: error?.code ?? null },
    );
  });
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || (process.platform !== "win32"
      && (opened.dev !== metadata.dev || opened.ino !== metadata.ino))
      || opened.size !== metadata.size) {
      throw new TrelioLocalContextError("LOCAL_ACTION_TRANSCRIPT_FILE_CHANGED", "The transcript file changed before it could be read.");
    }
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs
      || after.ctimeMs !== opened.ctimeMs || bytes.length !== opened.size) {
      throw new TrelioLocalContextError("LOCAL_ACTION_TRANSCRIPT_FILE_CHANGED", "The transcript file changed while it was being read.");
    }
    if (!isUtf8(bytes) || bytes.includes(0)) {
      throw new TrelioLocalContextError("LOCAL_ACTION_TRANSCRIPT_FILE_INVALID", "The transcript must contain UTF-8 text.");
    }
    const contentText = bytes.toString("utf8");
    if (!contentText.trim()) {
      throw new TrelioLocalContextError("LOCAL_ACTION_TRANSCRIPT_FILE_INVALID", "The transcript file is empty.");
    }
    return { contentText, originalName: path.basename(localFilePath) };
  } finally {
    await handle.close();
  }
};

export const buildLocalMeetingTranscriptArguments = async ({
  companySlug, nativeTool, rawArguments, localFilePath,
}) => {
  const isSourceAddition = nativeTool === "add_meeting_source";
  const allowedFields = new Set(isSourceAddition
    ? ["meetingId", "kind", "origin", "fullTranscriptConfirmed"]
    : ["companySlug", "title", "occurredAt", "transcriptOrigin", "participantMemberIds",
      "memberGrants", "groupGrants", "companyAccess", "confirmedAllCompanyMembersAccess",
      "clientRequestId", "fullTranscriptConfirmed"]);
  const validTarget = isSourceAddition
    ? rawArguments.kind === "transcript" && typeof rawArguments.meetingId === "string"
      && rawArguments.contentText === undefined && rawArguments.originalName === undefined
    : nativeTool === "create_meeting" && rawArguments.companySlug === companySlug
      && rawArguments.transcriptText === undefined && typeof rawArguments.clientRequestId === "string";
  if (!validTarget || rawArguments.fullTranscriptConfirmed !== true
    || Object.keys(rawArguments).some((field) => !allowedFields.has(field))) {
    throw new TrelioLocalContextError("LOCAL_ACTION_TRANSCRIPT_INPUT_INVALID", "Select one meeting transcript file and confirm it is the complete original source.");
  }
  const file = await readLocalMeetingTranscriptFile(localFilePath);
  return {
    ...rawArguments,
    ...(isSourceAddition
      ? {
          contentText: file.contentText,
          originalName: file.originalName,
          contentType: "text/plain; charset=utf-8",
        }
      : { transcriptText: file.contentText }),
  };
};

const handleLocalMeetingTranscriptOperation = async ({
  origin, companySlug, nativeTool, rawInput, provider, mirror = null, signal, proofPreparation,
}) => {
  const argumentsWithText = await buildLocalMeetingTranscriptArguments({
    companySlug,
    nativeTool,
    rawArguments: rawInput.arguments,
    localFilePath: rawInput.localFilePath,
  });
  const protectedInput = provider.companyEncryption && nativeTool === "add_meeting_source"
    ? {
        ...argumentsWithText,
        // Meeting source additions lack a public idempotency key. Derive an
        // opaque, company-keyed locator from the exact target and file bytes
        // so an interrupted encrypted upload reuses its marker and the native
        // source SHA deduplicates it. The plaintext digest never leaves here.
        clientRequestId: deriveLocalActionEntityId(
          provider.companyEncryption,
          `meeting_transcript\0${argumentsWithText.meetingId}\0${crypto.createHash("sha256").update(argumentsWithText.contentText).digest("hex")}`,
        ),
      }
    : argumentsWithText;
  const protectedRequest = provider.companyEncryption
    ? await protectLocalActionArguments({
        nativeTool,
        arguments: protectedInput,
        companyEncryption: provider.companyEncryption,
        mirror,
      })
    : { value: protectedInput, payloads: [], expectedPayloadValues: {} };
  if (provider.companyEncryption) {
    await uploadLocalActionPayloads({
      origin: provider.requestOrigin,
      token: provider.token,
      companyEncryption: provider.companyEncryption,
      payloads: protectedRequest.payloads,
      expectedPayloadValues: protectedRequest.expectedPayloadValues,
      signal,
    });
  }
  try {
    const result = await submitPreparedRuntimeProof({
      preparation: proofPreparation,
      submit: async proof => readJson(await request(
      provider.requestOrigin,
      provider.token,
      `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}/actions/execute`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          nativeTool,
          arguments: { ...protectedRequest.value, localFileDelivery: true },
          ...(proof ? { runtimeSessionProof: proof } : {}),
        }),
        signal,
      },
      )),
    });
    return provider.companyEncryption
      ? await hydrateLocalActionResult({
          rawResult: result,
          origin: provider.requestOrigin,
          token: provider.token,
          companyEncryption: provider.companyEncryption,
          mirror,
          documentOrigin: origin,
          signal,
        })
      : result;
  } finally {
    if (provider.companyEncryption) {
      await invalidateLocalCompanyMirrorSession({
        origin,
        companySlug,
        companyEncryption: provider.companyEncryption,
      });
    }
  }
};

const handleLocalTaskAttachmentStreamOperation = async ({
  origin,
  companySlug,
  nativeTool,
  rawInput,
  arguments: rawArguments,
  provider,
  mirror = null,
  signal,
  proofPreparation,
}) => {
  const argumentCompanySlug = normalizeCompanySlug(rawArguments?.companySlug);
  if (argumentCompanySlug !== companySlug) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_COMPANY_MISMATCH",
      "The local attachment arguments target another company.",
    );
  }

  const staging = await stageLocalTaskAttachmentUpload(rawInput.localFilePath);

  try {
    const protectedRequest = await buildLocalTaskAttachmentStreamRequest({
      rawArguments,
      nativeTool,
      staging,
      companyEncryption: provider.companyEncryption ?? null,
    });
    if (provider.companyEncryption) {
      await uploadLocalTaskAttachmentPayloads({
        origin: provider.requestOrigin,
        token: provider.token,
        companyEncryption: provider.companyEncryption,
        payloads: protectedRequest.payloads,
        expectedPayloadValues: protectedRequest.expectedPayloadValues,
        signal,
      });
    }

    const preparedResult = await submitPreparedRuntimeProof({
      preparation: proofPreparation,
      submit: proof => prepareLocalTaskAttachmentUploadSession({
      origin: provider.requestOrigin,
      token: provider.token,
      companySlug,
      actionRequest: { nativeTool, arguments: protectedRequest.value,
        ...(proof ? { runtimeSessionProof: proof } : {}) },
      signal,
      }),
    });
    const uploadSession = parseLocalTaskAttachmentUploadSession(preparedResult, {
      sizeBytes: protectedRequest.sizeBytes,
      sha256: protectedRequest.sha256,
    }, nativeTool);
    let rawResult = preparedResult;
    if (uploadSession) {
      try {
        rawResult = await uploadLocalTaskAttachmentStream({
          origin: provider.requestOrigin,
          token: provider.token,
          uploadSession,
          uploadFilePath: protectedRequest.uploadFilePath,
          signal,
        });
      } catch (error) {
        if (signal?.aborted || !isRetryableLocalTaskAttachmentUploadError(error)) {
          throw error;
        }

        // A response can disappear after storage and DB commit. Replaying the
        // small recovery read distinguishes that success from a genuinely
        // unavailable data plane without sending the file again: a completed
        // idempotency session returns the final attachment immediately.
        const recoveryResult = await resolveLocalTaskAttachmentUploadSession({
          origin: provider.requestOrigin,
          token: provider.token,
          companySlug,
          clientRequestId: protectedRequest.value.clientRequestId,
          nativeTool,
          signal,
        });
        if (parseLocalTaskAttachmentUploadSession(recoveryResult, {
          sizeBytes: protectedRequest.sizeBytes,
          sha256: protectedRequest.sha256,
        }, nativeTool)) {
          throw error;
        }
        rawResult = recoveryResult;
      }
    }

    if (nativeTool === "upload_import_package") return uploadLocalImportFiles({ rawResult, manifestPath: rawInput.localFilePath, origin: provider.requestOrigin, token: provider.token, signal });
    if (!provider.companyEncryption) return rawResult;
    return hydrateLocalActionResult({
      rawResult,
      origin: provider.requestOrigin,
      token: provider.token,
      companyEncryption: provider.companyEncryption,
      mirror,
      documentOrigin: origin,
      signal,
    });
  } finally {
    await fs.rm(staging.temporaryDirectory, { recursive: true, force: true });
    if (provider.companyEncryption) {
      // A lost response can still mean that the attachment committed. Match
      // the existing mutation rule and force the next local read to resync.
      await invalidateLocalCompanyMirrorSession({
        origin,
        companySlug,
        companyEncryption: provider.companyEncryption,
      });
    }
  }
};

export const uploadLocalImportFiles = async ({ rawResult, manifestPath, origin, token, signal }) => {
  // Only the trusted host sees missing file sessions. Resolve portable
  // paths relative to the operator-selected manifest, reject symlinked
  // ancestors/escape and upload immutable local snapshots one at a time.
  // The MCP result contains a compact receipt, never the source bytes or
  // thousands of internal binary-upload sessions.
  if (rawResult?.isError) return rawResult;
  if (!rawResult?.structuredContent?.import?.id) throw new TrelioLocalContextError("IMPORT_INVALID_RECEIPT", "Invalid import receipt.");
  const sessions = rawResult?.structuredContent?.fileUploads ?? [];
  if (!Array.isArray(sessions) || sessions.length > 2000) throw new TrelioLocalContextError("IMPORT_INVALID_FILE_SESSIONS", "Invalid import file sessions.");
  const root = await fs.realpath(path.dirname(manifestPath));
  let completedFiles = 0;
  for (const session of sessions) {
    signal?.throwIfAborted();
    const relative = session?.path;
    if (typeof relative !== "string" || relative.length > 500 || !relative.startsWith("files/") || /[\\:\u0000-\u001f]/u.test(relative) || relative.split("/").some((part) => !part || part === "." || part === "..")) throw new TrelioLocalContextError("IMPORT_INVALID_FILE_PATH", "Invalid import source path.");
    let target = root;
    for (const part of relative.split("/")) {
      target = path.join(target, part);
      const metadata = await fs.lstat(target);
      if (metadata.isSymbolicLink()) throw new TrelioLocalContextError("IMPORT_INVALID_FILE_PATH", "Import source paths cannot follow symlinks.");
    }
    const snapshot = await stageLocalTaskAttachmentUpload(target);
    try {
      const uploadSession = parseLocalTaskAttachmentUploadSession({ structuredContent: { uploadSession: session } }, { sizeBytes: snapshot.sizeBytes, sha256: snapshot.sha256 }, "upload_import_file");
      const uploaded = await uploadLocalTaskAttachmentStream({ origin, token, uploadSession, uploadFilePath: snapshot.stagedFilePath, signal });
      if (uploaded.structuredContent?.uploaded !== true) throw new TrelioLocalContextError("IMPORT_FILE_UPLOAD_FAILED", "File upload did not complete.");
      reportBridgeTransferFiles(++completedFiles, sessions.length);
    } finally { await fs.rm(snapshot.temporaryDirectory, { recursive: true, force: true }); }
  }
  const { fileUploads: _sessions, ...receipt } = rawResult.structuredContent;
  if (sessions.length) {
    receipt.import.status = "ready";
    receipt.missingFiles = { count: 0, paths: [] };
  }
  return { structuredContent: receipt, content: [{ type: "text", text: "Import package staged and validated. Review the receipt and plan before start_import." }] };
};

const LOCAL_ACTION_ROUTE_FIELDS = new Set(["projectSlug", "sourceProjectSlug", "targetProjectSlug", "registrySlug", "pageSlug"]);
// These reviewed native handlers need only their original arguments and the
// SAME content protector. None consumes registry row locators, custom-field
// types, a deletion tombstone or a reconstructed task document from a mirror.
// This is a preparation optimisation, never a method/ACL allowlist: native
// schema, proof, scopes, object access, CAS and human approval still run at POST.
// Unknown/new methods deliberately retain discovery until reviewed here.
const MIRROR_INDEPENDENT_LOCAL_ACTIONS = new Set([
  "create_contact", "update_contact", "create_contact_comment", "update_contact_comment",
  "create_meeting", "add_meeting_source", "record_meeting_result", "set_meeting_access",
  "plan_meeting_context_updates", "confirm_meeting_context_updates", "record_meeting_context_update_outcome",
  "create_workspace", "update_workspace", "link_workspace_project", "unlink_workspace_project",
  "link_workspace_task", "unlink_workspace_task", "plan_workspace_transfer", "apply_workspace_transfer",
  "create_task_relation", "delete_task_relation",
  // Review reads the live task by Run or canonical locator. Control writes
  // seal only the supplied note and carry the caller's CAS/idempotency fields.
  // Waiting for company discovery here can exhaust the call deadline before
  // native dispatch and lose the scheduling continuation. Historical project
  // aliases still take the shared discovery path below.
  "get_task_review_context", "create_task_control", "update_task_control",
  "get_task_changes", "get_task_activity", "get_task_move_options", "list_task_connections",
  "create_comment", "update_comment", "upload_inline_image", "download_attachment",
  "upload_messenger_file", "download_messenger_file",
  "create_registry", "update_registry_definition", "set_registry_workspaces", "set_registry_tasks",
  "create_knowledge_base_page", "update_knowledge_base_page", "archive_knowledge_base_page", "upload_knowledge_base_attachment",
  "create_or_update_regular_work", "complete_regular_check", "create_regular_check_comment",
  "plan_agent_procedure_change", "apply_agent_procedure_change", "plan_agent_procedure_publication", "publish_agent_procedure",
]);

// These methods can return a derived task document whose title includes
// the protected project name. The projects projection supplies that label
// without building a company mirror. Custom field types are a separate read.
const TASK_RECEIPT_ACTIONS = new Set([
  "create_task", "create_subtask", "move_task_to_project", "clear_task_control",
  "archive_task", "restore_task", "update_task_title", "update_task_description",
  "update_task_due_date", "update_task_status", "update_task_assignee", "set_task_participants",
  "update_task_urgency", "create_checklist", "add_checklist_items", "update_checklist",
  "complete_checklist_item", "delete_checklist", "convert_checklist_item_to_subtask",
  "upload_attachment", "delete_attachment", ...LOCAL_ACTION_CUSTOM_FIELD_VALUE_TOOLS,
]);

const taskActionTargets = (tool, input) => tool === "batch_update_tasks" ? input.operations : [input];
const needsFieldTypes = (tool, item) => tool === "update_task_custom_field"
  || (LOCAL_ACTION_CUSTOM_FIELD_VALUE_TOOLS.has(tool) && item.customFieldValues?.length > 0);

const hasHistoricalLocalRoute = value => {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(hasHistoricalLocalRoute);
  return Object.entries(value).some(([key, child]) => (
    LOCAL_ACTION_ROUTE_FIELDS.has(key) && child !== null && child !== undefined
      ? typeof child !== "string" || !CANONICAL_LOCAL_ROUTE_PATTERN.test(child)
      : hasHistoricalLocalRoute(child)
  ));
};

export const localReadActionNeedsMirror = (nativeTool, input) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) return true;
  // Inspect nested plans/items too: a known outer method must not send an old
  // protected project/page/registry alias clear merely because its root has no
  // projectSlug. New content `slug` fields remain protected by the normal codec.
  if (hasHistoricalLocalRoute(input)) return true;
  if (TASK_RECEIPT_ACTIONS.has(nativeTool)) {
    if (nativeTool === "create_task") return !CANONICAL_LOCAL_ROUTE_PATTERN.test(input.projectSlug);
    const targets = taskActionTargets(nativeTool, input);
    if (!Array.isArray(targets) || !targets.length || !targets.every(t => usesFreshExactTaskRead("get_task", t))) return true;
    // A typed multi-task batch still needs one consistent generation. Never
    // assemble its evidence from independent section snapshots.
    return targets.length > 1 && targets.some(t => needsFieldTypes(nativeTool, t));
  }
  return !MIRROR_INDEPENDENT_LOCAL_ACTIONS.has(nativeTool)
    && !["get_agent_instructions", "get_task_create_meta", "get_project_meta", "list_my_tasks", "list_projects"].includes(nativeTool);
};

/** Compose dependency selection with the actual domain reader. The minimal
 * context contains no cached authority or task projection; approved independent
 * handlers still protect content and dispatch through their unchanged native
 * gates. Keeping discovery lazy makes a cold/full/busy mirror irrelevant to
 * UUID-only actions without teaching the model to retry writes. */
export const prepareLocalActionContext = async ({ origin, company, nativeTool, input, signal, readMirror, refreshReady,
  provider, companySlug = company.slug, readProjects = readNarrowCompanyContext, readSections = getTaskSectionsFromProvider }) => {
  signal?.throwIfAborted();
  if (!localReadActionNeedsMirror(nativeTool, input)) {
    if (!TASK_RECEIPT_ACTIONS.has(nativeTool)) return { mirror: { company, projects: [], tasks: [] } };
    const targets = taskActionTargets(nativeTool, input);
    const receiptProjects = new Set(targets.flatMap(t => [t.projectSlug, t.targetProjectId]).filter(Boolean));
    const mirror = await readProjects({ origin, companySlug, nativeTool: "list_projects",
      input: {}, provider, signal, receiptProjects });
    const target = targets.find(t => needsFieldTypes(nativeTool, t));
    if (!target) return { mirror };
    // One live native ACL lookup. No model-supplied type can determine if a
    // value is text. Missing evidence still fails in the same protector.
    signal?.throwIfAborted();
    const result = await readSections({ origin: provider.requestOrigin, token: provider.token,
      companyEncryption: provider.companyEncryption, mirror, signal, fresh: true,
      rawInput: { projectSlug: target.projectSlug, taskNumber: Number(target.taskNumber), sections: ["custom_fields"] } });
    const fields = result.sections?.custom_fields?.customFields?.fields ?? [];
    const project = resolveMirrorProjectBySlug(mirror, target.projectSlug);
    return { mirror: { ...mirror, tasks: [{ number: Number(target.taskNumber), projectSlug: target.projectSlug,
      projectId: project?.id, payload: { task: { customFields: { fields: fields.map(({ id, fieldType }) => ({ id, fieldType })) } } },
    }] } };
  }
  const ready = await readMirror();
  if (ready.nativeProvider) return ready;
  return { ...ready, mirror: await hydrateLocalActionMirror({
    origin, ready, nativeTool, input, signal, refreshReady,
  }) };
};

// A preparation worker is a read-only selector, never a second dispatcher.
// In particular, no bodies, filenames, approval flags or signer are needed to
// look up a project alias, field type, row locator or deletion tombstone.
export const selectActionEvidence = (nativeTool, input) => {
  const projects = new Set();
  const collect = value => {
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      if (key === "projectSlug" && typeof item === "string") projects.add(item.trim());
      else collect(item);
    }
  };
  collect(input);
  const locator = item => ({ projectSlug: item?.projectSlug, taskNumber: item?.taskNumber });
  return { kind: "action", nativeTool, projects: [...projects], input: {
    ...locator(input),
    ...(nativeTool === "batch_update_tasks" ? { operations: input.operations?.map(locator) } : {}),
    ...(nativeTool === "delete_workspace" ? { workspaceId: input.workspaceId } : {}),
    ...(["upsert_registry_rows", "archive_registry_rows"].includes(nativeTool) ? {
      registrySlug: input.registrySlug ?? input.slug, rows: input.rows?.map(row => ({ rowKey: row.rowKey })),
    } : {}),
  } };
};

export const projectMirrorEvidence = (mirror, selection) => {
  const { nativeTool, input, targets } = selection;
  const slugs = new Set(selection.projects ?? targets.map(target => target.projectSlug.trim()));
  const projects = mirror.projects.filter(p => slugs.has(p.slug) || p.slugAliases?.some(s => slugs.has(s)))
    .map(({ id, slug, name, slugAliases }) => ({ id, slug, name, slugAliases: slugAliases?.filter(s => slugs.has(s)) }));
  const result = { company: buildLocalCompanySummary(mirror.company), projects, tasks: [] };
  // Keep immutable IDs and routing together so the normal alias consistency
  // and duplicate checks still run, even for multiple cards or a batch.
  if (targets || LOCAL_ACTION_CUSTOM_FIELD_VALUE_TOOLS.has(nativeTool)) {
    for (const target of targets ?? input.operations ?? [input]) {
      const matches = buildMirrorProjectScopeMatcher(mirror, target.projectSlug?.trim());
      const task = mirror.tasks.find(t => t.number === Number(target.taskNumber) && matches(t));
      if (!task) continue;
      const { projectId, projectSlug, number } = task;
      const fields = task.payload?.task?.customFields?.fields;
      result.tasks.push({ projectId, projectSlug, number, ...(!targets && Array.isArray(fields)
        ? { payload: { task: { customFields: { fields: fields.map(({ id, fieldType }) => ({ id, fieldType })) } } } } : {}) });
    }
  }
  if (nativeTool === "delete_workspace") {
    result.workspaceEntries = mirror.workspaceEntries.filter(w => w.id === input.workspaceId)
      .map(({ id, title, updatedAt, placement }) => ({ id, title, updatedAt, placement }));
  }
  if (["upsert_registry_rows", "archive_registry_rows"].includes(nativeTool)) {
    const doc = resolveLocalActionRegistryDocument(mirror, input);
    if (doc) {
      const keys = new Set(input.rows.map(row => String(row.rowKey).trim()));
      const rows = doc.payload.rows.filter(row => keys.has(String(row.rowKey))).map(({ id, rowKey }) => ({ id, rowKey }));
      const { id, type, projectId, projectSlug } = doc;
      const { slug, slugAliases, columns } = doc.payload.registry;
      result.contextDocuments = [{ id, type, projectId, projectSlug, payload: { registry: { slug, slugAliases, columns }, rows } }];
      result.registryRowLocators = { [id]: Object.fromEntries(rows.map(row => [row.id, mirror.registryRowLocators?.[id]?.[row.id]])) };
    }
  }
  return { mirror: result };
};

const runProjectionReader = async (origin, selection, binding, signal) => {
  const companySlug = normalizeCompanySlug(selection.companySlug);
  const provider = await resolveLocalCompanyProvider({ origin, companySlug, signal, existingOnly: true });
  if (provider.nativeProvider || humanSearchBinding(origin, provider) !== binding)
    throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Mirror recipient changed.");
  const ready = await getReadyMirror({ origin, companySlug, signal });
  if (ready.nativeProvider || humanSearchBinding(origin, ready) !== binding)
    throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Mirror recipient changed.");
  if (selection.kind === "read") {
    let generation;
    const result = await readMirrorResult({ origin, companySlug, signal, initial: ready, rawInput: selection.rawInput,
      onSearchSnapshot: value => { generation = value; } });
    return { result, generation };
  }
  const mirror = selection.kind === "targets" ? ready.mirror : await hydrateLocalActionMirror({
    origin, ready, nativeTool: selection.nativeTool, input: selection.input, signal,
  });
  return projectMirrorEvidence(mirror, selection);
};

export const handleTrelioLocalActionOperation = async (
  origin,
  rawInput,
  options = {},
) => {
  // Capture and validate hook authority before provider/mirror/file preparation.
  // The signer is invocation-local, expires with the original session and is
  // closed on every success/error/cancellation; no background key cache exists.
  const preparation = await prepareRuntimeProofSubmission({
    origin, nativeTool: String(rawInput?.nativeTool || "").trim(),
    proof: rawInput?.runtimeSessionProof,
    configDirectory: resolveWorkspaceBridgeConfigDirectory(), readPrivateJsonFile,
  });
  try { return await executeTrelioLocalActionOperation(origin, rawInput, {
    ...options, proofPreparation: preparation,
  }); } finally { preparation.close(); }
};

const executeTrelioLocalActionOperation = async (
  origin,
  rawInput,
  { signal, onProviderSelected, proofPreparation } = {},
) => {
  const companySlug = normalizeCompanySlug(rawInput?.companySlug);
  const nativeTool = String(rawInput?.nativeTool || "").trim();
  if (!LOCAL_ACTION_TOOL_NAME_PATTERN.test(nativeTool)) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "nativeTool must contain one exact Fippo MCP tool name.",
    );
  }
  if (
    !rawInput?.arguments
    || typeof rawInput.arguments !== "object"
    || Array.isArray(rawInput.arguments)
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "arguments must contain the exact native MCP input object.",
    );
  }

  if (nativeTool === "create_private_task" || rawInput.privateTaskRead === true) {
    const { arguments: input } = rawInput;
    const creating = nativeTool === "create_private_task";
    if (creating && (input.userExplicitlyRequestedPrivateTask !== true || input.companySlug !== companySlug
      || typeof input.title !== "string" || !input.title.trim()
      || typeof input.clientRequestId !== "string" || !input.clientRequestId.trim())) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "An exact request to create a private task is required.");
    }
    const provider = await resolveLocalCompanyProvider({ origin, companySlug, signal });
    if (provider.nativeProvider) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Fippo no longer selects this company's encrypted provider.");
    }
    const { companyEncryption } = provider;
    // This action seals and publishes one task atomically. The generic
    // company payload endpoint is never used to stage its private content.
    const protectedRequest = creating ? await protectLocalActionArguments({ nativeTool,
      arguments: { ...input, title: input.title.trim(), clientRequestId: input.clientRequestId.trim() },
      companyEncryption }) : null;
    if (protectedRequest && protectedRequest.payloads.length !== 1) {
      throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Private task content requires one signed payload.");
    }
    const rawResult = await submitPreparedRuntimeProof({
      preparation: proofPreparation,
      submit: async proof => readJson(await request(
        provider.requestOrigin, provider.token,
        `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}/actions/execute`,
        { method: "POST", headers: { "content-type": "application/json" }, signal,
          body: JSON.stringify({ nativeTool,
            arguments: protectedRequest
              ? { ...protectedRequest.value, privateTaskPayload: protectedRequest.payloads[0] }
              : { ...input, privateTaskRead: true },
            ...(proof ? { runtimeSessionProof: proof } : {}),
          }) },
      )),
    });
    return hydrateLocalActionResult({ rawResult, origin: provider.requestOrigin, token: provider.token,
      companyEncryption, documentOrigin: origin, signal });
  }
  if (nativeTool === "save_known_agent_secret") {
    // Secrets never enter the generic mirror, content-marker uploader or
    // native-provider fallback. Both company modes use one memory-only local
    // primitive; its atomic server path retains the native runtime proof.
    const { handleKnownAgentSecretChatSave } = await import("./trelio-secret-chat.mjs");
    return handleKnownAgentSecretChatSave(origin, rawInput, { signal,
      proofForSubmission: () => proofPreparation.forSubmission() });
  }
  if (nativeTool === "generate_agent_secret") {
    // The generic adapter must not observe generated bytes. The dedicated
    // module derives them in memory only after a value-free ACL/Run preflight
    // and returns a structural receipt rather than the generated password.
    const { handleGeneratedAgentSecretSave } = await import("./trelio-secret-generate.mjs");
    return handleGeneratedAgentSecretSave(origin, rawInput, { signal,
      proofForSubmission: () => proofPreparation.forSubmission() });
  }
  const provider = await resolveLocalCompanyProvider({ origin, companySlug, signal,
    requirePlain: nativeTool === "upload_public_product_feedback_image" });
  // Legacy native reads can arrive through route=action. Record the bridge's
  // authoritative provider choice before returning their native-shaped result:
  // that result has no provider field, but the next proposal render must be
  // stopped by the hook before Codex mounts the wrong MCP App.
  await onProviderSelected?.(provider.nativeProvider
    ? "native_trelio"
    : "local_company_context");
  const hasLocalFilePath = rawInput.localFilePath !== undefined;
  if (hasLocalFilePath && !["upload_attachment", "upload_knowledge_base_attachment", "upload_messenger_file", "upload_import_package", "upload_public_product_feedback_image", "add_meeting_source", "create_meeting"].includes(nativeTool)) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_INVALID_UPLOAD_PATH",
      "localFilePath supports attachments, public feedback screenshots, import packages and meeting transcripts only.",
    );
  }
  if (["upload_attachment", "upload_messenger_file", "upload_import_package", "upload_public_product_feedback_image"].includes(nativeTool) && !hasLocalFilePath) {
    throw new TrelioLocalContextError(
      "LOCAL_ACTION_UPLOAD_PATH_REQUIRED",
      "File uploads require localFilePath and the streaming transport.",
    );
  }
  if (nativeTool === "download_messenger_file") {
    if (normalizeCompanySlug(rawInput.arguments?.companySlug) !== companySlug) {
      throw new TrelioLocalContextError("LOCAL_ACTION_COMPANY_MISMATCH", "The file belongs to another company.");
    }
    const fileId = normalizeUuid(rawInput.arguments?.fileId, "fileId");
    const response = await submitPreparedRuntimeProof({
      preparation: proofPreparation,
      submit: proof => request(provider.requestOrigin, provider.token,
        `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}/actions/execute`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ nativeTool, arguments: { companySlug, fileId },
            ...(proof ? { runtimeSessionProof: proof } : {}) }), signal,
        }),
    });
    return openMessengerFileResponse({ response, fileId, companyEncryption: provider.companyEncryption, signal });
  }
  if (provider.nativeProvider && !hasLocalFilePath) return {
    content: [{ type: "text", text: JSON.stringify(provider.result) }],
  };

  if (nativeTool === "upload_import_package" && !provider.nativeProvider) {
    throw new TrelioLocalContextError("IMPORT_ENCRYPTION_UNSUPPORTED", "Universal import v1 is available only for plain companies.");
  }

  if (hasLocalFilePath && ["add_meeting_source", "create_meeting"].includes(nativeTool) && provider.nativeProvider) {
    return handleLocalMeetingTranscriptOperation({
      origin, companySlug, nativeTool, rawInput, provider, signal, proofPreparation,
    });
  }

  if (hasLocalFilePath && provider.nativeProvider) {
    return handleLocalTaskAttachmentStreamOperation({
      origin,
      companySlug,
      nativeTool,
      rawInput,
      arguments: rawInput.arguments,
      provider,
      signal,
      proofPreparation,
    });
  }

  // Historical/pre-encryption project links remain valid. Canonicalization is
  // local because the clear alias itself must not be sent back to Trelio.
  const ready = isolateMirror() && localReadActionNeedsMirror(nativeTool, rawInput.arguments)
    ? await readIsolatedProjection({ origin, companySlug, provider, signal,
        selection: selectActionEvidence(nativeTool, rawInput.arguments) })
    : await prepareLocalActionContext({
        origin, companySlug, company: provider.companyEncryption.runtime.company, nativeTool, provider,
        input: rawInput.arguments, signal, readMirror: () => getReadyMirror({ origin, companySlug, signal }),
      });
  if (ready.nativeProvider) return {
    content: [{ type: "text", text: JSON.stringify(ready.result) }],
  };
  const actionMirror = ready.mirror;
  const canonicalArguments = canonicalizeLocalActionProjectSlugs(
    rawInput.arguments,
    actionMirror,
  );
  if (hasLocalFilePath) {
    if (["add_meeting_source", "create_meeting"].includes(nativeTool)) {
      return handleLocalMeetingTranscriptOperation({
        origin, companySlug, nativeTool, rawInput, provider, mirror: actionMirror, signal, proofPreparation,
      });
    }
    return handleLocalTaskAttachmentStreamOperation({
      origin,
      companySlug,
      nativeTool,
      rawInput,
      arguments: canonicalArguments,
      provider,
      mirror: actionMirror,
      signal,
      proofPreparation,
    });
  }
  const protectedRequest = nativeTool === "upload_inline_image"
    ? await protectLocalActionUpload({
        nativeTool,
        rawArguments: canonicalArguments,
        companyEncryption: provider.companyEncryption,
      })
    : await protectLocalActionArguments({
        nativeTool,
        arguments: canonicalArguments,
        companyEncryption: provider.companyEncryption,
        mirror: actionMirror,
        includeTaskMentions: true,
      });
  await uploadLocalActionPayloads({
    origin: provider.requestOrigin,
    token: provider.token,
    companyEncryption: provider.companyEncryption,
    payloads: protectedRequest.payloads,
    expectedPayloadValues: protectedRequest.expectedPayloadValues,
    signal,
  });

  const mayMutateCompanyContext = localActionMayMutateCompanyContext(nativeTool);
  try {
    const rawResult = await submitPreparedRuntimeProof({
      preparation: proofPreparation,
      submit: async proof => readJson(await request(
      provider.requestOrigin,
      provider.token,
      `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}/actions/execute`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-trelio-proposal-preparation": "1", "x-trelio-task-review-completion": "1", "x-trelio-proposal-review-selection": "1", "x-trelio-work-start-presentation": "1" },
        body: JSON.stringify({
          nativeTool,
          arguments: protectedRequest.value,
          ...(proof ? { runtimeSessionProof: proof } : {}),
        }),
        signal,
      },
      )),
    });
    const hydrated = await hydrateLocalActionResult({
      rawResult,
      origin: provider.requestOrigin,
      token: provider.token,
      companyEncryption: provider.companyEncryption,
      mirror: actionMirror,
      documentOrigin: origin,
      signal,
    });
    return nativeTool === "download_attachment"
      ? openLocalActionAttachmentResult({
          result: hydrated,
          companyEncryption: provider.companyEncryption,
          signal,
        })
      : hydrated;
  } finally {
    if (mayMutateCompanyContext) {
      // The POST may have committed even when its response was interrupted.
      // Unknown future native methods intentionally take this conservative
      // branch; ordinary reads keep using their existing in-memory mirror.
      await invalidateLocalCompanyMirrorSession({
        origin,
        companySlug,
        companyEncryption: provider.companyEncryption,
      });
    }
  }
};

const normalizeGitHead = (value, fieldName) => {
  const head = normalizeBoundedString(value, fieldName, 64).toLowerCase();
  if (!/^[0-9a-f]{40,64}$/u.test(head)) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      `${fieldName} must contain one exact Git head.`,
    );
  }
  return head;
};

export const runLocalProcess = async (executable, argumentsList, {
  cwd, signal, input, onProgress, env, joinSkill = false,
} = {}) => {
  // Resolve the invocation signal here as well as at HTTP dispatch: a late
  // filesystem continuation must not spawn a writer after its MCP timeout.
  signal = trelioCallSignal(signal);
  signal?.throwIfAborted();
  if (onProgress) return runWorkspaceFinishProcess(executable, argumentsList, { cwd, signal, onProgress, input, env });
  const pending = execFileAsync(executable, argumentsList, {
    ...(cwd ? { cwd } : {}),
    ...(signal ? { signal } : {}),
    ...(env ? { env } : {}),
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  // This MCP child is non-interactive. Close stdin even when input is absent,
  // so a provider that reads to EOF can report missing input without a timeout.
  // Supplied content stays in this pipe and never enters argv or the environment.
  pending.child.stdin.on("error", () => {}); // Early exit is reported by the process result.
  pending.child.stdin.end(input);
  // On POSIX execFile emits AbortError as soon as it sends SIGTERM. The
  // one-shot skill bridge still owns the session until it reaps its child
  // and leaves the account queue. Join the bridge, not inherited output
  // pipes: another process can keep a pipe open after its owner exits.
  if (joinSkill && signal && process.platform !== "win32") {
    try {
      return await pending;
    } finally {
      if (signal.aborted) {
        const child = pending.child;
        if (child.pid && child.exitCode === null && child.signalCode === null) {
          await new Promise(resolve => child.once("exit", resolve));
        }
        // Never promote a late exit (including zero) or incomplete output
        // to a receipt. Preserve the original deadline/cancellation.
        signal.throwIfAborted();
      }
    }
  }
  return pending;
};

/**
 * Insert the canonical origin before the argv separator. Commands such as
 * `skill run` and `secret exec` deliberately pass everything after `--` to a
 * child process, so appending `--origin` at the end would silently leak a
 * bridge option into that child instead of configuring the bridge itself.
 */
export const buildWorkspaceBridgeProcessArguments = (origin, argumentsList) => {
  const separatorIndex = argumentsList.indexOf("--");
  // Negotiate the richer visual result only with a client that parses it.
  // A fresh bridge can run under an older, long-lived MCP server after update.
  const diagnosticOptions = argumentsList[0] === "skill" && argumentsList[1] === "run"
    ? ["--visual-attachment-diagnostics"] : [];
  const bridgeArguments = separatorIndex === -1
    ? [...argumentsList, "--origin", origin]
    : [
        ...argumentsList.slice(0, separatorIndex),
        ...diagnosticOptions,
        "--origin",
        origin,
        "--",
        ...argumentsList.slice(separatorIndex + 1),
      ];
  return [WORKSPACE_BRIDGE_ENTRYPOINT, ...bridgeArguments];
};

const assertWorkspaceBridgeFilesAvailable = async () => {
  let available;
  try {
    const runtimeDirectory = await fs.stat(WORKSPACE_BRIDGE_RUNTIME_DIRECTORY);
    const entrypoint = await fs.stat(WORKSPACE_BRIDGE_ENTRYPOINT);
    available = runtimeDirectory.isDirectory() && entrypoint.isFile();
  } catch (error) {
    // Only missing paths prove that this loaded version is no longer usable.
    // Permissions and other filesystem failures must keep their own meaning.
    if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") throw error;
    available = false;
  }
  if (!available) {
    // Both the standalone MCP and installed plugins use these runtime files.
    // Keep the recovery code for existing hosts while describing the shared failure.
    throw new TrelioLocalContextError(
      "TRELIO_PLUGIN_RESTART_REQUIRED",
      "The loaded Fippo runtime files are no longer available. Fully restart Codex or Claude Code to reload the runtime, then retry the action.",
      { requiredAction: "restart_client", reason: "loaded_plugin_unavailable" },
    );
  }
};

const runWorkspaceBridge = async (origin, argumentsList, options = {}) => {
  options.signal?.throwIfAborted();
  await assertWorkspaceBridgeFilesAvailable();
  try {
    const { TRELIO_SUBSCRIPTION_TARGET: _inheritedTarget, TRELIO_MULTITOOL_SKILL_OWNER: _previous, TRELIO_BRIDGE_ACCOUNT_DIAGNOSTICS: _accountDiagnostics,
      ...environment } = nativeCodexBridge()
      ? nativeCodexBridgeChildEnvironment() : process.env;
    // A local MCP server handles several chats. Pass only this invocation's
    // consumed owner, never an inherited value or model argument.
    return await runLocalProcess(
      process.execPath,
      buildWorkspaceBridgeProcessArguments(origin, argumentsList),
      {
        ...options,
        // Negotiate the reserved diagnostic exit only on the regular skill
        // route. No provider argument can opt a Secret or another route in.
        env: { ...environment,
          // This envelope is private to the direct bridge child. Never let
          // inherited identity select a chat on behalf of a later request.
          ...(options.subscriptionTarget && argumentsList[0] === "skill" && argumentsList[1] === "run"
            && { TRELIO_SUBSCRIPTION_TARGET: JSON.stringify(options.subscriptionTarget) }),
          ...(options.multiToolSkillOwner && { TRELIO_MULTITOOL_SKILL_OWNER: options.multiToolSkillOwner }),
          ...(options.onProgress && { TRELIO_BRIDGE_TRANSFER_PROGRESS: "1" }),
          ...(argumentsList[0] === "skill" && argumentsList[1] === "run" && { TRELIO_BRIDGE_ACCOUNT_DIAGNOSTICS: "1" }) },
        // A plugin update can unlink the long-lived MCP host's cwd while the
        // loaded module and its exact installed path remain usable. Give every
        // bridge child an explicit cwd instead of inheriting that stale inode.
        // Run-bound actions retain their validated workspace directory; never
        // chdir the shared host or discover a replacement plugin/Node version.
        cwd: options.cwd ?? WORKSPACE_BRIDGE_RUNTIME_DIRECTORY,
      },
    );
  } catch (error) {
    // The updater may remove the plugin after preflight. ENOENT from execFile
    // means spawning failed: recheck the same files, without replaying anything.
    // If they still exist, preserve the failure (e.g. a missing explicit cwd).
    if (!options.signal?.aborted && error?.code === "ENOENT") {
      await assertWorkspaceBridgeFilesAvailable();
    }
    throw error;
  }
};

// The diagnostic field comes from OUR validator label, never an unknown input
// key. Strip fixed nesting/index syntax and reduce to the reviewed wire enum.
const unknownInputType = Symbol("unknown input type");
const workspaceInputError = (message, field, reason = "INVALID_VALUE", expectedType = "unknown", value = unknownInputType, key = null) => {
  const candidate = String(field).replace(/^(?:parameters|runIdentity)\./u, "").split(/[.[]/u)[0];
  const safeField = diagnosticContract.validationFields.includes(candidate) ? candidate : "unknown";
  const error = new TrelioLocalContextError("TRELIO_WORKSPACE_ACTION_INVALID_INPUT", message,
    { failureCode: "TRELIO_WORKSPACE_INPUT_" + reason, field: safeField });
  error.diagnosticCode = error.details.failureCode;
  error.diagnosticField = safeField;
  // Inspect only the container's type and a reviewed structural key. Neither
  // its value, arbitrary unknown key nor an array index enters the annotation.
  return rememberDiagnosticDetail(error, { kind: "input", reason,
    stage: reason === "UNKNOWN_FIELD" ? "unknown_parameter" : String(field).includes("[") ? "array_item" : "parameter",
    key: diagnosticContract.detailEvidence.inputFields.includes(key ?? safeField) ? key ?? safeField : "unknown",
    expectedType, actualType: value === unknownInputType ? "unknown" : diagnosticValueType(value) });
};

const normalizeWorkspaceActionParameters = value => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw workspaceInputError("parameters must contain one structured Fippo Workspace action object.", "parameters", value === undefined ? "MISSING_FIELD" : "WRONG_TYPE", "object", value);
  return value;
};
const assertWorkspaceActionKeys = (parameters, allowedKeys) => {
  const unknownKey = Object.keys(parameters).find(key => !allowedKeys.has(key));
  if (unknownKey) throw workspaceInputError(`parameters.${unknownKey} is not supported for this Fippo Workspace action.`, "parameters", "UNKNOWN_FIELD", "object", parameters, unknownKey);
};
const normalizeWorkspaceActionString = (value, fieldName, {
  required = true, maximumLength = TRELIO_WORKSPACE_ACTION_MAX_ARGUMENT_LENGTH, trim = true, allowEmpty = false,
} = {}) => {
  if (value === undefined && !required) return null;
  if (value === undefined) throw workspaceInputError(fieldName + " is required.", fieldName, "MISSING_FIELD", "string", value);
  if (typeof value !== "string") throw workspaceInputError(fieldName + " must be a string.", fieldName, "WRONG_TYPE", "string", value);
  if (value.includes("\0")) throw workspaceInputError(fieldName + " must not contain NUL bytes.", fieldName, "INVALID_VALUE", "string", value);
  const normalized = trim ? value.trim() : value;
  if (!allowEmpty && !normalized) throw workspaceInputError(fieldName + " must not be empty.", fieldName, "INVALID_VALUE", "string", value);
  if (normalized.length > maximumLength) throw workspaceInputError(fieldName + " exceeds the maximum length.", fieldName, "LIMIT_EXCEEDED", "string", value);
  return normalized;
};
const normalizeWorkspaceActionBoolean = (value, fieldName, defaultValue = false) => {
  if (value === undefined) return defaultValue;
  if (typeof value !== "boolean") throw workspaceInputError(fieldName + " must be a boolean.", fieldName, "WRONG_TYPE", "boolean", value);
  return value;
};
const normalizeWorkspaceActionStringArray = (value, fieldName, {
  maximumItems = TRELIO_WORKSPACE_ACTION_MAX_ARGUMENTS, allowEmptyValues = false,
} = {}) => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw workspaceInputError(fieldName + " must be an array of strings.", fieldName, "WRONG_TYPE", "array", value);
  if (value.length > maximumItems) throw workspaceInputError(fieldName + " exceeds the maximum number of items.", fieldName, "LIMIT_EXCEEDED", "array", value);
  return value.map((item, index) => normalizeWorkspaceActionString(item, fieldName + "[" + index + "]",
    { trim: !allowEmptyValues, allowEmpty: allowEmptyValues }));
};
const normalizeWorkspaceActionAbsolutePath = (value, fieldName, { required = true } = {}) => {
  const rawPath = normalizeWorkspaceActionString(value, fieldName, { required, maximumLength: 8192 });
  if (rawPath === null) return null;
  if (!path.isAbsolute(rawPath)) throw workspaceInputError(fieldName + " must be an absolute local path.", fieldName);
  return path.resolve(rawPath);
};

const normalizeFolderOnboardingParty = (value, fieldName) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
      `${fieldName} must contain name and slug.`,
    );
  }
  assertWorkspaceActionKeys(value, new Set(["name", "slug"]));
  return {
    name: normalizeWorkspaceActionString(value.name, `${fieldName}.name`, { maximumLength: 200 }),
    slug: normalizeWorkspaceActionString(value.slug, `${fieldName}.slug`, { maximumLength: 120 }),
  };
};

const buildFolderOnboardingActionInvocation = (parameters) => {
  assertWorkspaceActionKeys(parameters, new Set([
    "folderPath",
    "instructionTarget",
    "company",
    "project",
    "planHash",
    "userExplicitlyRequestedFolderSetup",
    "userExplicitlyRequestedInstructionRefresh",
    "instructionRefreshClientKind",
    "clientKind",
  ]));
  const instructionTarget = normalizeWorkspaceActionString(
    parameters.instructionTarget,
    "parameters.instructionTarget",
    { maximumLength: 32 },
  );
  if (!["AGENTS.md", "AGENTS.override.md"].includes(instructionTarget)) {
    throw new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
      "parameters.instructionTarget must identify the effective instruction file.",
    );
  }
  const planHash = normalizeWorkspaceActionString(
    parameters.planHash,
    "parameters.planHash",
    { maximumLength: 64 },
  );
  if (!/^[0-9a-f]{64}$/u.test(planHash)) {
    throw new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
      "parameters.planHash must be one exact SHA-256 plan hash.",
    );
  }
  const refresh = parameters.userExplicitlyRequestedInstructionRefresh === true;
  const clientKind = refresh ? parameters.instructionRefreshClientKind : parameters.clientKind;
  if (clientKind !== undefined && !isTrelioFolderOnboardingClient(clientKind)) {
    throw workspaceInputError("Folder binding requires a supported exact client.", "parameters.clientKind");
  }
  if (refresh && clientKind === undefined) {
    throw workspaceInputError("Managed refresh requires the real client.", "parameters.instructionRefreshClientKind");
  }
  if (parameters.userExplicitlyRequestedFolderSetup !== true && !refresh) {
    throw new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
      "Folder onboarding apply requires the explicit setup assertion returned by the reviewed plan.",
    );
  }
  const normalized = {
    folderPath: normalizeWorkspaceActionAbsolutePath(parameters.folderPath, "parameters.folderPath"),
    instructionTarget,
    company: normalizeFolderOnboardingParty(parameters.company, "parameters.company"),
    ...(parameters.project === undefined
      ? {}
      : { project: normalizeFolderOnboardingParty(parameters.project, "parameters.project") }),
    planHash,
    ...(parameters.clientKind === undefined ? {} : { clientKind: parameters.clientKind }),
    ...(refresh ? {
      userExplicitlyRequestedInstructionRefresh: true,
      instructionRefreshClientKind: clientKind,
    } : { userExplicitlyRequestedFolderSetup: true }),
  };
  // This action terminates inside the trusted host. Keeping argv empty is a
  // deliberate boundary: no company label or local path reaches a subprocess.
  return {
    operation: TRELIO_FOLDER_ONBOARDING_OPERATION,
    parameters: normalized,
    actionParameters: normalized,
    workingDirectory: null,
    argumentsList: [],
    localRuntimeAction: true,
  };
};

const appendWorkspaceActionOption = (argumentsList, name, value) => {
  if (value === null || value === undefined || value === false) return;
  argumentsList.push(`--${name}`);
  if (value !== true) argumentsList.push(String(value));
};

const appendWorkspaceActionValues = (argumentsList, name, values) => {
  for (const value of values) appendWorkspaceActionOption(argumentsList, name, value);
};

const normalizeWorkspaceActionUuid = (value, fieldName) => normalizeUuid(value, fieldName);

const normalizeWorkspaceActionRunIdentity = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
      "runIdentity must contain the exact Workspace and Run identifiers returned by Fippo.",
    );
  }
  const allowedKeys = new Set(["workspaceId", "runId"]);
  const unknownKey = Object.keys(value).find((key) => !allowedKeys.has(key));
  if (unknownKey) {
    throw new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
      `runIdentity.${unknownKey} is not supported.`,
    );
  }
  return {
    workspaceId: normalizeWorkspaceActionUuid(value.workspaceId, "runIdentity.workspaceId"),
    runId: normalizeWorkspaceActionUuid(value.runId, "runIdentity.runId"),
  };
};

const normalizeWorkspaceActionSkillId = (value, fieldName = "parameters.skillId") => {
  const skillId = normalizeWorkspaceActionString(value, fieldName, { maximumLength: 128 });
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(skillId)) {
    throw new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
      `${fieldName} must contain one lowercase kebab-case skill id.`,
    );
  }
  return skillId;
};

const normalizeWorkspaceActionRuntimeVersion = (value) => {
  const runtimeVersion = normalizeWorkspaceActionString(
    value,
    "parameters.runtimeVersion",
    { maximumLength: 64 },
  );
  if (!/^\d+\.\d+\.\d+$/u.test(runtimeVersion)) {
    throw new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
      "parameters.runtimeVersion must contain one stable semantic version.",
    );
  }
  return runtimeVersion;
};

const normalizeWorkspaceActionHttpsUrl = (value, fieldName) => {
  const rawUrl = normalizeWorkspaceActionString(value, fieldName, { maximumLength: 2_048 });
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    parsed = null;
  }
  if (!parsed || parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
      `${fieldName} must contain one HTTPS URL without embedded credentials.`,
    );
  }
  return parsed.toString();
};

const buildWorkspaceCheckpointActionArguments = (operation, parameters) => {
  const commonKeys = new Set([
    "summary",
    "evidence",
    "filePaths",
    "questions",
    "nextAction",
    "taskOutcome",
    "message",
  ]);
  if (operation === "checkpoint") commonKeys.add("type");
  assertWorkspaceActionKeys(parameters, commonKeys);

  const argumentsList = [operation];
  if (operation === "checkpoint") {
    const checkpointType = normalizeWorkspaceActionString(
      parameters.type,
      "parameters.type",
      { maximumLength: 32 },
    );
    if (!TRELIO_WORKSPACE_ACTION_CHECKPOINT_TYPES.has(checkpointType)) {
      throw workspaceInputError("parameters.type is not a supported checkpoint type.", "type");
    }
    appendWorkspaceActionOption(argumentsList, "type", checkpointType);
  }
  appendWorkspaceActionOption(
    argumentsList,
    "summary",
    normalizeWorkspaceActionString(parameters.summary, "parameters.summary"),
  );
  appendWorkspaceActionValues(
    argumentsList,
    "evidence",
    normalizeWorkspaceActionStringArray(parameters.evidence, "parameters.evidence", {
      maximumItems: 50,
    }),
  );
  appendWorkspaceActionValues(
    argumentsList,
    "file",
    normalizeWorkspaceActionStringArray(
      parameters.filePaths,
      "parameters.filePaths",
      {
        maximumItems: 1_000,
      },
    ),
  );
  appendWorkspaceActionValues(
    argumentsList,
    "question",
    normalizeWorkspaceActionStringArray(parameters.questions, "parameters.questions", {
      maximumItems: 50,
    }),
  );
  appendWorkspaceActionOption(
    argumentsList,
    "next-action",
    normalizeWorkspaceActionString(parameters.nextAction, "parameters.nextAction", {
      required: false,
    }),
  );
  const taskOutcome = normalizeWorkspaceActionString(
    parameters.taskOutcome,
    "parameters.taskOutcome",
    { required: false, maximumLength: 64 },
  );
  if (taskOutcome && !TRELIO_WORKSPACE_ACTION_TASK_OUTCOMES.has(taskOutcome)) {
    throw workspaceInputError("parameters.taskOutcome is not a supported task outcome.", "taskOutcome");
  }
  appendWorkspaceActionOption(argumentsList, "task-outcome", taskOutcome);
  appendWorkspaceActionOption(
    argumentsList,
    "message",
    normalizeWorkspaceActionString(parameters.message, "parameters.message", { required: false }),
  );
  return argumentsList;
};

/**
 * Convert a small typed action envelope into the exact bridge argv. The
 * operation allowlist is intentionally closed and every parameter is mapped
 * to a fixed option position. Model-visible values can therefore never choose
 * an executable, add an undeclared bridge flag, or introduce shell syntax.
 */
export const buildTrelioWorkspaceActionInvocation = (rawInput, { managedBrowserFill = false } = {}) => {
  if (rawInput?.schemaVersion !== TRELIO_WORKSPACE_ACTION_SCHEMA_VERSION) {
    throw new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
      `schemaVersion must equal ${TRELIO_WORKSPACE_ACTION_SCHEMA_VERSION}.`,
    );
  }
  const operation = String(rawInput?.operation || "").trim();
  if (!TRELIO_WORKSPACE_ACTION_OPERATIONS.has(operation)) {
    const hint = TRELIO_WORKSPACE_ACTION_OPERATION_HINTS.get(operation);
    throw new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
      "operation is not supported by this Fippo Workspace bridge dispatcher. "
        + (hint
          ? `Execute ${hint[1]} unchanged (operation=${hint[0]}).`
          : "Use the returned action.arguments, not an action-field or native tool name."),
      {
        requiredAction: "execute_returned_action_arguments",
        argumentSource: hint?.[1] ?? "action.arguments",
        ...(hint ? { suggestedOperation: hint[0] } : {}),
      },
    );
  }
  const parameters = normalizeWorkspaceActionParameters(rawInput?.parameters);
  const allowedEnvelopeKeys = new Set([
    "schemaVersion",
    "operation",
    "parameters",
    "runIdentity",
    "workingDirectory",
  ]);
  const unknownEnvelopeKey = Object.keys(rawInput).find((key) => !allowedEnvelopeKeys.has(key));
  if (unknownEnvelopeKey) {
    throw workspaceInputError("The action envelope contains an unsupported field.", "unknown", "UNKNOWN_FIELD");
  }
  if (
    rawInput.workingDirectory !== undefined
    && operation !== "open"
    && !TRELIO_WORKSPACE_ACTION_CWD_OPERATIONS.has(operation)
  ) {
    throw workspaceInputError(`workingDirectory is not supported for operation ${operation}.`, "workingDirectory");
  }

  if (
    rawInput.runIdentity !== undefined
    && !TRELIO_WORKSPACE_ACTION_CWD_OPERATIONS.has(operation)
  ) {
    throw new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
      `runIdentity is not supported for operation ${operation}.`,
    );
  }
  const runIdentity = rawInput.runIdentity === undefined
    ? null
    : normalizeWorkspaceActionRunIdentity(rawInput.runIdentity);

  // New server actions bind their cwd to a verified Run identity. Keeping the
  // explicit absolute cwd as an optional hint preserves old clients and lets a
  // duplicate exact Run root be selected without trusting that path as identity.
  const requiredWorkingDirectory = TRELIO_WORKSPACE_ACTION_CWD_OPERATIONS.has(operation)
    && runIdentity === null;
  const workingDirectory = normalizeWorkspaceActionAbsolutePath(
    rawInput.workingDirectory,
    "workingDirectory",
    { required: requiredWorkingDirectory },
  );
  let argumentsList;
  let encodedSkillInput;

  if (operation === TRELIO_FOLDER_ONBOARDING_OPERATION) {
    return buildFolderOnboardingActionInvocation(parameters);
  }
  if (operation === FOLDER_INSTRUCTION_CLEANUP) {
    // Keep the plan and its local path out of bridge argv. The owner checks
    // the closed per-item schema and recomputes the plan from disk at apply.
    assertWorkspaceActionKeys(parameters, new Set([
      "folderPath", "clientKind", "reviewId", "items", "userApprovedPlanHash", "verifiedItems",
    ]));
    return { operation, parameters, workingDirectory: null, argumentsList: [], localRuntimeAction: true };
  }
  if (operation === "download_file") {
    assertWorkspaceActionKeys(parameters, new Set(["workspaceId", "workspaceHead", "filePath"]));
    // Protected paths stay in this process; they never enter child argv or env.
    return { operation, parameters: validateWorkspaceFileLocator(parameters), workingDirectory, argumentsList: [] };
  }
  if (operation === "doctor") {
    assertWorkspaceActionKeys(parameters, new Set(["json"]));
    argumentsList = ["doctor"];
    appendWorkspaceActionOption(
      argumentsList,
      "json",
      normalizeWorkspaceActionBoolean(parameters.json, "parameters.json"),
    );
  } else if (operation === "login") {
    assertWorkspaceActionKeys(parameters, new Set());
    argumentsList = ["login"];
  } else if (operation === "encryption_setup") {
    assertWorkspaceActionKeys(parameters, new Set(["companySlug", "json"]));
    argumentsList = ["encryption", "setup", "--company", normalizeCompanySlug(parameters.companySlug)];
    appendWorkspaceActionOption(
      argumentsList,
      "json",
      normalizeWorkspaceActionBoolean(parameters.json, "parameters.json"),
    );
  } else if (operation === "inspect") {
    assertWorkspaceActionKeys(parameters, new Set(["workspaceId"]));
    argumentsList = [
      "inspect",
      "--workspace",
      normalizeWorkspaceActionUuid(parameters.workspaceId, "parameters.workspaceId"),
    ];
  } else if (operation === "open") {
    if (Object.hasOwn(parameters, "dir")) {
      throw new TrelioLocalContextError(
        "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
        "Для open используйте parameters.directory с абсолютным путём корня; parameters.dir – имя CLI-флага, не поле MCP.",
      );
    }
    assertWorkspaceActionKeys(parameters, new Set(["workspaceId", "runId", "directory", "runtimeSessionId"]));
    argumentsList = [
      "open",
      "--workspace",
      normalizeWorkspaceActionUuid(parameters.workspaceId, "parameters.workspaceId"),
    ];
    appendWorkspaceActionOption(
      argumentsList,
      "run",
      parameters.runId === undefined
        ? null
        : normalizeWorkspaceActionUuid(parameters.runId, "parameters.runId"),
    );
    appendWorkspaceActionOption(
      argumentsList,
      "dir",
      normalizeWorkspaceActionAbsolutePath(parameters.directory, "parameters.directory", {
        required: false,
      }),
    );
    appendWorkspaceActionOption(
      argumentsList,
      "runtime-session",
      parameters.runtimeSessionId === undefined
        ? null
        : normalizeWorkspaceActionUuid(parameters.runtimeSessionId, "parameters.runtimeSessionId"),
    );
  } else if (operation === "merge") {
    assertWorkspaceActionKeys(parameters, new Set(["sourceRunId", "sourceHead"]));
    const sourceHead = normalizeWorkspaceActionString(parameters.sourceHead, "parameters.sourceHead");
    if (!GIT_OBJECT_PATTERN.test(sourceHead)) throw workspaceInputError("sourceHead must be an exact Git head.", "sourceHead");
    argumentsList = ["merge", "--source-run", normalizeWorkspaceActionUuid(parameters.sourceRunId, "parameters.sourceRunId"),
      "--source-head", sourceHead];
  } else if (operation === "status" || operation === "heartbeat") {
    assertWorkspaceActionKeys(parameters, new Set(operation === "status" ? ["finishOperationId"] : []));
    if (parameters.finishOperationId !== undefined) normalizeWorkspaceActionUuid(parameters.finishOperationId, "parameters.finishOperationId");
    argumentsList = [operation];
  } else if (operation === "context_sync") {
    assertWorkspaceActionKeys(parameters, new Set());
    argumentsList = ["context", "sync"];
  } else if (operation === "context_attach") {
    assertWorkspaceActionKeys(parameters, new Set(["workspaceId"]));
    argumentsList = [
      "context",
      "attach",
      "--workspace",
      normalizeWorkspaceActionUuid(parameters.workspaceId, "parameters.workspaceId"),
    ];
  } else if (operation === "context_fetch") {
    assertWorkspaceActionKeys(parameters, new Set(["path"]));
    argumentsList = [
      "context",
      "fetch",
      "--path",
      normalizeWorkspaceActionString(parameters.path, "parameters.path", {
        maximumLength: 8_192,
      }),
    ];
  } else if (operation === "workspace_fetch") {
    assertWorkspaceActionKeys(parameters, new Set(["filePaths"]));
    const filePaths = normalizeWorkspaceActionStringArray(parameters.filePaths, "parameters.filePaths", {
      maximumItems: 1000, allowEmptyValues: true,
    });
    if (!filePaths.length) throw workspaceInputError("workspace_fetch requires exact filePaths.", "parameters.filePaths");
    argumentsList = ["files", "fetch", ...filePaths.map(value => `--path=${value}`)];
  } else if (operation === "workspace_fetch_all") {
    assertWorkspaceActionKeys(parameters, new Set());
    argumentsList = ["files", "fetch", "--all"];
  } else if (operation === "clean") {
    assertWorkspaceActionKeys(parameters, new Set(["dryRun"]));
    if (typeof parameters.dryRun !== "boolean") {
      throw new TrelioLocalContextError(
        "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
        "parameters.dryRun must explicitly choose preview or deletion.",
      );
    }
    argumentsList = ["clean"];
    appendWorkspaceActionOption(argumentsList, "dry-run", parameters.dryRun);
  } else if (["checkpoint", "pause", "finish"].includes(operation)) {
    if (operation === "checkpoint" && Object.hasOwn(parameters, "nativeInput")) {
      assertWorkspaceActionKeys(parameters, new Set(["nativeInput"]));
      validateNativeCheckpoint(parameters.nativeInput);
      if (!runIdentity || parameters.nativeInput.runId !== runIdentity.runId) {
        throw workspaceInputError("Native checkpoint requires its exact Run identity.", "runIdentity");
      }
      argumentsList = ["checkpoint", "--native-input"];
    } else argumentsList = buildWorkspaceCheckpointActionArguments(operation, parameters);
  } else if (operation === "submit") {
    assertWorkspaceActionKeys(parameters, new Set(["message"]));
    argumentsList = ["submit"];
    appendWorkspaceActionOption(
      argumentsList,
      "message",
      normalizeWorkspaceActionString(parameters.message, "parameters.message", { required: false }),
    );
  } else if (operation === "skill_pack") {
    assertWorkspaceActionKeys(parameters, new Set([
      "skillId",
      "runtimeVersion",
      "sourceDirectory",
      "entrypointPath",
      "interpreter",
      "outputPath",
      "capabilities",
    ]));
    const interpreter = normalizeWorkspaceActionString(
      parameters.interpreter,
      "parameters.interpreter",
      { maximumLength: 32 },
    );
    if (!TRELIO_WORKSPACE_ACTION_INTERPRETERS.has(interpreter)) {
      throw new TrelioLocalContextError(
        "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
        "parameters.interpreter is not supported.",
      );
    }
    argumentsList = [
      "skill",
      "pack",
      "--skill",
      normalizeWorkspaceActionSkillId(parameters.skillId),
      "--runtime-version",
      normalizeWorkspaceActionRuntimeVersion(parameters.runtimeVersion),
      "--source",
      normalizeWorkspaceActionAbsolutePath(parameters.sourceDirectory, "parameters.sourceDirectory"),
      "--entry",
      normalizeWorkspaceActionString(parameters.entrypointPath, "parameters.entrypointPath", {
        maximumLength: 2_048,
      }),
      "--interpreter",
      interpreter,
      "--output",
      normalizeWorkspaceActionAbsolutePath(parameters.outputPath, "parameters.outputPath"),
    ];
    appendWorkspaceActionValues(
      argumentsList,
      "capability",
      normalizeWorkspaceActionStringArray(parameters.capabilities, "parameters.capabilities", {
        maximumItems: 32,
      }),
    );
  } else if (operation === "skill_run") {
    assertWorkspaceActionKeys(parameters, new Set([
      "companyId",
      "projectId",
      "skillId",
      "releaseId",
      "runtimeSessionId",
      "arguments",
      "browserText",
      "skillInput",
    ]));
    argumentsList = [
      "skill",
      "run",
      "--company",
      normalizeWorkspaceActionUuid(parameters.companyId, "parameters.companyId"),
    ];
    appendWorkspaceActionOption(
      argumentsList,
      "project",
      parameters.projectId === undefined
        ? null
        : normalizeWorkspaceActionUuid(parameters.projectId, "parameters.projectId"),
    );
    argumentsList.push(
      "--skill",
      normalizeWorkspaceActionSkillId(parameters.skillId),
      "--release",
      normalizeWorkspaceActionUuid(parameters.releaseId, "parameters.releaseId"),
    );
    appendWorkspaceActionOption(
      argumentsList,
      "runtime-session",
      parameters.runtimeSessionId === undefined
        ? null
        : normalizeWorkspaceActionUuid(parameters.runtimeSessionId, "parameters.runtimeSessionId"),
    );
    const command = normalizeWorkspaceActionStringArray(parameters.arguments, "parameters.arguments", {
      allowEmptyValues: true,
    });
    if (Object.hasOwn(parameters, "skillInput")) {
      try {
        if (Object.hasOwn(parameters, "browserText") || !command.length) throw new Error("Conflicting input.");
        encodedSkillInput = encodeSkillInput(parameters.skillInput);
      } catch {
        throw workspaceInputError("skillInput must be one bounded JSON object or text for a declared skill command.",
          "parameters.skillInput");
      }
      argumentsList.push("--skill-input-stdin");
    }
    if (Object.hasOwn(parameters, "browserText")) {
      if (!isSkillBrowserText(parameters.browserText)
        || !isSkillBrowserTextCommand(splitAccountArguments(command).providerArguments)) {
        throw workspaceInputError("browserText requires nonempty text and type-text with a fresh frameId.",
          "parameters.browserText");
      }
      argumentsList.push("--browser-text-stdin");
    }
    argumentsList.push("--", ...command);
  } else if (operation === "secret_skill_run") {
    assertWorkspaceActionKeys(parameters, new Set(["grantId", "companySlug", "fieldKey", "environmentVariable", "skill"]));
    // A dedicated plan composes the EXISTING reserved secret-exec -> signed
    // skill-run handoff. It cannot choose another executable or raw shell.
    if (parameters.skill && (Object.hasOwn(parameters.skill, "browserText") || Object.hasOwn(parameters.skill, "skillInput"))) {
      throw workspaceInputError("Model-provided skill input is unavailable for a Secret checkout.", "parameters.skill");
    }
    const skill = buildTrelioWorkspaceActionInvocation({ schemaVersion: 1, operation: "skill_run", parameters: parameters.skill });
    argumentsList = ["secret", "exec", "--grant", normalizeWorkspaceActionUuid(parameters.grantId, "parameters.grantId"),
      "--", "trelio-workspace", ...skill.argumentsList];
  } else if (operation === "secret_exec") {
    assertWorkspaceActionKeys(parameters, new Set(["grantId", "executable", "arguments"]));
    argumentsList = [
      "secret",
      "exec",
      "--grant",
      normalizeWorkspaceActionUuid(parameters.grantId, "parameters.grantId"),
      "--",
      normalizeWorkspaceActionString(parameters.executable, "parameters.executable", {
        maximumLength: 1_024,
        trim: false,
      }),
      ...normalizeWorkspaceActionStringArray(parameters.arguments, "parameters.arguments", {
        allowEmptyValues: true,
      }),
    ];
  } else if (operation === "secret_browser_fill") {
    const observed = !managedBrowserFill && parameters.observation !== undefined;
    assertWorkspaceActionKeys(parameters, new Set(managedBrowserFill ? ["grantId"]
      : observed ? ["grantId", "observation"] : ["grantId", "targetUrl", "browser"]));
    // The browser owner is transport metadata, never an action argument.
    // An observed target is exclusive with any raw address or transport.
    if (observed) {
      const locator = normalizeWorkspaceActionParameters(parameters.observation);
      assertWorkspaceActionKeys(locator, new Set(["sessionId", "frameId", "profileId", "observedFrameSha256"]));
      normalizeWorkspaceActionUuid(locator.sessionId, "observation.sessionId");
      normalizeWorkspaceActionUuid(locator.frameId, "observation.frameId");
      if (locator.profileId !== undefined) normalizeWorkspaceActionUuid(locator.profileId, "observation.profileId");
      if (typeof locator.observedFrameSha256 !== "string" || !/^[0-9a-f]{64}$/u.test(locator.observedFrameSha256))
        throw new TrelioLocalContextError("TRELIO_WORKSPACE_ACTION_INVALID_INPUT", "Invalid browser observation digest.");
    }
    const omitTarget = managedBrowserFill || observed || parameters.targetUrl === undefined && parameters.browser === "embedded";
    argumentsList = [
      "secret",
      "browser-fill",
      "--grant",
      normalizeWorkspaceActionUuid(parameters.grantId, "parameters.grantId"),
      ...(observed ? ["--standalone-observation-input"] : []),
      ...(omitTarget ? [] : ["--target", normalizeWorkspaceActionHttpsUrl(parameters.targetUrl, "parameters.targetUrl")]),
    ];
    if (parameters.browser !== undefined) {
      if (!["auto", "embedded", "chrome"].includes(parameters.browser)) {
        throw new TrelioLocalContextError("TRELIO_WORKSPACE_ACTION_INVALID_INPUT", "Browser must be auto, embedded or chrome.");
      }
      argumentsList.push("--browser", parameters.browser);
    }
  } else if (operation === "secret_set_file") {
    assertWorkspaceActionKeys(parameters, new Set(["secretId", "filePath", "format"]));
    argumentsList = [
      "secret",
      "set",
      "--secret",
      normalizeWorkspaceActionUuid(parameters.secretId, "parameters.secretId"),
      "--file",
      normalizeWorkspaceActionAbsolutePath(parameters.filePath, "parameters.filePath"),
    ];
    const format = normalizeWorkspaceActionString(parameters.format, "parameters.format", {
      required: false,
      maximumLength: 32,
    });
    if (format && !TRELIO_WORKSPACE_ACTION_SECRET_FORMATS.has(format)) {
      throw new TrelioLocalContextError(
        "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
        "parameters.format is not supported for secret_set_file.",
      );
    }
    appendWorkspaceActionOption(argumentsList, "format", format);
  }

  const argvBytes = argumentsList.reduce(
    (total, value) => total + Buffer.byteLength(String(value), "utf8") + 1,
    0,
  );
  if (argvBytes > TRELIO_WORKSPACE_ACTION_MAX_ARGV_BYTES) {
    throw new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
      `The encoded bridge arguments exceed ${TRELIO_WORKSPACE_ACTION_MAX_ARGV_BYTES} bytes.`,
    );
  }

  // Keep request content out of normalized metadata echoed in recovery calls.
  const { browserText, skillInput: _skillInput, ...actionParameters } = parameters;
  return {
    operation,
    parameters: actionParameters,
    actionParameters,
    ...(browserText === undefined ? {} : { browserText }),
    ...(encodedSkillInput === undefined ? {} : { encodedSkillInput }),
    argumentsList,
    runIdentity,
    workingDirectory,
  };
};

const resolveWorkspaceActionWorkingDirectory = async (
  origin,
  invocation,
  resolveRunRootDirectory,
) => {
  if (!invocation.runIdentity) return invocation.workingDirectory;

  let rootDirectory;
  try {
    // An opened Run action uses its checkout's metadata for the native call.
    // Only open can consider a different Run's root and run its reuse checks.
    rootDirectory = await resolveRunRootDirectory({
      workspaceId: invocation.runIdentity.workspaceId,
      runId: invocation.runIdentity.runId,
      origin: normalizeOrigin(origin),
      startDirectory: invocation.workingDirectory ?? process.cwd(),
      exactRunOnly: true,
      selectExactWorkingDirectory: invocation.workingDirectory !== null,
    });
  } catch (error) {
    if (error instanceof WorkspaceDirectoryRequiredError) {
      // Unlike open these actions do not accept parameters.directory.
      // The cwd hint can distinguish copies of this exact Run without
      // reopening it or accidentally claiming a different lease.
      throw new TrelioLocalContextError(error.code,
        "Зарегистрировано несколько локальных копий этого Run. Повторите исходное действие с тем же runIdentity и укажите выбранный корень в workingDirectory.", {
          ...error.details,
          parameter: "workingDirectory",
          operation: invocation.operation,
        });
    }
    throw error;
  }

  if (!rootDirectory) {
    const error = new WorkspaceActiveRunRequiredError("RUN_METADATA_NOT_FOUND");
    throw new TrelioLocalContextError(error.code, error.message, {
      ...error.details,
      workspaceId: invocation.runIdentity.workspaceId,
      runId: invocation.runIdentity.runId,
      operation: invocation.operation,
    });
  }
  return path.join(rootDirectory, "workspace");
};

const truncateWorkspaceActionOutput = (value) => {
  const output = String(value || "");
  return output.length <= 64 * 1024
    ? output
    : `${sliceUtf16CodePoints(output, 0, 64 * 1024)}\n[output truncated]`;
};

// The current catalog binds exact public release codes to their adapters.
// Earlier releases also had a few broader outcomes. Retain those labels for
// the server's coverage report without turning them into precise diagnoses.
const oldSearchAdapters = new Set(["bing-search", "consultant-plus", "deepseek-search", "duckduckgo-search",
  "gigachat", "perplexity-search", "yandex-search"]);
const legacySkillReasons = new Map([
  ["google-editors-web", ["EDITORS_ACTION_UNKNOWN", "EDITORS_RUNTIME_FAILED"]],
  ["yandex-editors-web", ["YAE_ACTION_UNKNOWN", "YAE_BROWSER_REFUSED", "YAE_RUNTIME_FAILED"]],
  ["google-calendar-web", ["CALENDAR_UI_UNAVAILABLE"]],
  ["email-imap-smtp", ["EMAIL_MONITOR_UNAVAILABLE", "EMAIL_REFERENCE_UNAVAILABLE", "EMAIL_ACK_UNAVAILABLE"]],
  ["max-web", ["MAX_ASSIST_SESSION_UNAVAILABLE", "MAX_SERVICE_HTTP_ERROR"]],
  ["telegram-web", ["TELEGRAM_ASSIST_SESSION_UNAVAILABLE"]],
  ["telegram-mtproto", ["TELEGRAM_ACTION_OUTCOME_UNKNOWN", "TELEGRAM_ACK_OUTCOME_UNKNOWN",
    "TELEGRAM_MONITOR_UNAVAILABLE", "TELEGRAM_ACK_UNAVAILABLE"]],
  ["audio-transcription", ["AUDIO_SOURCE_INPUT_INVALID", "AUDIO_DIARIZATION_INTEGRITY_FAILED",
    "AUDIO_SOURCE_SNAPSHOT_CHANGED", "AUDIO_SETUP_FAILED"]],
]);
const canonicalSkillCode = code => typeof code === "string" && /^[a-z][a-z0-9_]{1,79}$/u.test(code)
  ? code.toUpperCase() : code;
// Match the IMAP adapter's tagged response or typed local exception. A NO
// or BAD by itself, an ALERT or a transport catch-all cannot tell why login
// failed. Neither the server's text nor its endpoint is diagnostic evidence.
const imapRefusalReason = (code, imap) => {
  if (imap?.responseTextOmitted !== true || imap.automaticRetryAllowed !== false
    || !["connection", "authentication"].includes(imap.stage)
    || code !== "EMAIL_IMAP_" + imap.stage.toUpperCase() + "_FAILED") return;
  if (imap.reasonCode === "server_rejected" && ["NO", "BAD"].includes(imap.status)
    && ["AUTHENTICATIONFAILED", "AUTHORIZATIONFAILED", "EXPIRED", "PRIVACYREQUIRED", "CONTACTADMIN",
      "NOPERM", "UNAVAILABLE", "LIMIT", "SERVERBUG", "CLIENTBUG"].includes(imap.responseCode)) {
    return "EMAIL_IMAP_SERVER_" + imap.responseCode;
  }
  if (imap.status === null && imap.responseCode === null && ["dns_failure", "timeout", "connection_refused",
    "certificate_verification_failed", "tls_failure", "invalid_encoding", "disconnected", "protocol_error"].includes(imap.reasonCode)) {
    return "EMAIL_IMAP_" + imap.reasonCode.toUpperCase();
  }
};
const reviewedSkillReason = (skillId, frame) => {
  // A v1 diagnostic is data, never an instruction. Validate its code before
  // applying the selected adapter's reviewed refinement.
  // A different top-level code or two competing envelopes cannot establish
  // one cause. Do not mine messages, arbitrary nested errors or failed checks.
  const diagnostics = [frame.diagnostic, frame.details?.diagnostic].filter(value =>
    value?.contract === SKILL_DIAGNOSTIC_CONTRACT);
  if (diagnostics.length > 1) return "REFUSAL_AMBIGUOUS";
  const [diagnostic] = diagnostics;
  if (diagnostic && !isSkillDiagnostic(diagnostic)) return "REFUSAL_INVALID_FRAME";
  // Current serializers retain the old errorCode/error object for local
  // consumers even when a cause refines that former catch-all. Interpret
  // the legacy slot only when the canonical envelope has no top-level code.
  const codes = [frame.code === undefined ? legacySkillFailureCode(frame, skillId) : frame.code, diagnostic?.code]
    .filter(value => value !== undefined).map(canonicalSkillCode);
  if (new Set(codes).size > 1) return "REFUSAL_AMBIGUOUS";
  const [code] = codes;
  if (typeof code !== "string" || !code) return "REFUSAL_CODE_MISSING";
  const { skillReasons, skillAdapters } = diagnosticContract.detailEvidence;
  if (!skillReasons.includes(code) || code.startsWith("REFUSAL_")) return "REFUSAL_CODE_UNREVIEWED";
  // The portable vocabulary also works for private skills. No private name,
  // account or provider-specific code is needed on either side of the wire.
  if (code.startsWith("SKILL_")) {
    return isCompleteSkillDiagnostic(diagnostic, code) ? code : "REFUSAL_CODE_UNREVIEWED";
  }
  if (Object.hasOwn(skillAdapters, skillId) && skillAdapters[skillId].includes(code)) {
    if (skillId === "email-imap-smtp" && frame.ok === false && (!diagnostic || isCompleteSkillDiagnostic(diagnostic, code)))
      return imapRefusalReason(code, frame.imap) ?? code;
    if (skillId === "telegram-mtproto" && code === "TELEGRAM_BOOTSTRAP_FAILED"
      && isCompleteSkillDiagnostic(diagnostic, code)) return telegramBootstrapReason(frame.details) ?? code;
    return code;
  }
  if (code === BROWSER_PROFILE_LIMIT_ERROR ||
      legacySkillReasons.get(skillId)?.includes(code) ||
      oldSearchAdapters.has(skillId) && code === "MANAGED_SEARCH_RUNTIME_FAILED") return code;
  return "REFUSAL_CODE_UNREVIEWED";
};

// The bridge removes local account selectors before inspecting the provider
// command. Use that same parser here: a leading selector must not invalidate
// an exact Telegram diagnosis or expose a protected pipe to generic parsing.
const exactTelegramInvocation = invocation => {
  if (invocation.operation !== "skill_run" || invocation.parameters.skillId.trim() !== "telegram-mtproto") return false;
  try {
    return isTelegramExactRead("telegram-mtproto", splitAccountArguments(invocation.parameters.arguments ?? []).providerArguments);
  } catch { return false; }
};

// Called only after parsing the bridge's final process frame. The remaining
// stderr must itself be one complete refusal, just like stdout. Do not scan
// logs for a JSON substring or join pipes. Two failures are ambiguous.
const skillEvidence = reason => ({ kind: "skill", stage: "skill_run", reason });
const refusalEvidence = (error, invocation) => {
  if (error.code !== 1 || error.killed || error.signal) return skillEvidence("REFUSAL_INCOMPLETE");
  if (invocation.operation !== "skill_run") return skillEvidence("REFUSAL_PROTECTED");
  const skillId = invocation.parameters.skillId.trim();
  if (exactTelegramInvocation(invocation)) return skillEvidence("REFUSAL_PROTECTED");
  const last = error.stderr.trimEnd().lastIndexOf("\n");
  const stderr = last < 0 ? "" : error.stderr.slice(0, last);
  const pipes = [error.stdout, stderr].filter(pipe => typeof pipe === "string" && pipe.trim());
  if (!pipes.length) return skillEvidence("REFUSAL_EMPTY");
  if (pipes.some(pipe => Buffer.byteLength(pipe) > SKILL_REFUSAL_MAX_BYTES)) return skillEvidence("REFUSAL_OVERSIZED");
  const frames = pipes.map(pipe => failedSkillFrame(pipe, skillId)).filter(Boolean);
  // Some adapters forward the same visual response with a non-zero exit.
  // Validate the complete stdout DTO exactly as on the success transport.
  // Recovery, framing errors and the outer process status remain untouched.
  if (error.stdout?.includes(VISUAL_RESULT_KIND)) {
    let visual;
    try { visual = parseVisualSkillOutput(error.stdout); } catch { /* No valid visual evidence. */ }
    if (visual?.kind === VISUAL_RESULT_KIND && visual.state === "error") {
      return frames.length ? skillEvidence("REFUSAL_AMBIGUOUS") : visualRefusalEvidence(visual);
    }
  }
  if (!frames.length) return skillEvidence("REFUSAL_INVALID_FRAME");
  if (frames.length > 1) return skillEvidence("REFUSAL_AMBIGUOUS");
  return skillEvidence(reviewedSkillReason(skillId, frames[0]));
};

export const workspaceProcessEvidence = (details, error, invocation) => {
  const evidence = processDiagnosticEvidence(details);
  // Prefer the trusted exit decoder (in particular protected Telegram). The
  // fallback is telemetry only. It never authorizes recovery or a replay.
  if (evidence.reason !== "unknown" || !details.failureCode.startsWith("TRELIO_SKILL_RUNTIME_EXIT_")) return evidence;
  return refusalEvidence(error, invocation);
};

const workspaceActionProcessDiagnostic = (error, operation, parameters) => {
  // Use the same reserved executable + verb check as the owner handoff.
  // An arbitrary secret_exec program could print a bridge-shaped error.
  // Neither its pipes nor a caller-supplied operation alone prove a skill ran.
  const grantedSkill = operation !== "skill_run"
    && isMultiToolBoundSkillAction({ schemaVersion: 1, operation, parameters });
  // The bridge's final error handler exits with 1. A killed process, a
  // cancelled call or a maxBuffer error cannot certify a complete long pipe.
  return parseProcessDiagnostic(error?.stderr, {
    completedSkillRun: (operation === "skill_run" || grantedSkill) && error?.code === 1 && !error.killed && !error.signal,
    grantedSkillReasons: grantedSkill ? diagnosticContract.detailEvidence.skillReasons : undefined,
  });
};

export const workspaceActionFailureCode = (
  error, operation, processDiagnostic = workspaceActionProcessDiagnostic(error, operation), skillId,
) => {
  // A failed signed skill can emit one JSON error before the bridge reports
  // its exit. Extract only these fixed categories, never message/details,
  // arbitrary code-shaped text or successful provider results. No replay is
  // authorized by this classification, including a pre-action snapshot guard.
  const providerCodes = [BROWSER_PROFILE_LIMIT_ERROR, "MAX_ASSIST_SNAPSHOT_STALE", "MAX_ASSIST_TARGET_INVALID",
    "MAX_ASSIST_WORKER_FAILED", "MAX_ASSIST_WORKER_START_FAILED", "MAX_ASSIST_START_TIMEOUT"];
  if (operation === "skill_run" && Number.isInteger(error?.code) && error.code > 0
    && !error.killed && !error.signal && (!processDiagnostic || processDiagnostic.failureCode.startsWith("TRELIO_SKILL_RUNTIME_EXIT_"))) {
    const code = skillOutputFailureCode(error.stdout);
    if (providerCodes.includes(code) && (code === BROWSER_PROFILE_LIMIT_ERROR || skillId === "max-web")) return code;
  }
  if (processDiagnostic) return processDiagnostic.failureCode;
  const httpDiagnostic = parseBridgeHttpDiagnostic(error?.stderr);
  if (httpDiagnostic) return httpDiagnostic.failureCode;
  if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return "TRELIO_WORKSPACE_DIRECTORY_UNAVAILABLE";
  if (error?.code === "EACCES" || error?.code === "EPERM") return "TRELIO_WORKSPACE_PERMISSION_DENIED";
  if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "TRELIO_WORKSPACE_OUTPUT_LIMIT";
  if (error?.killed === true) return "TRELIO_WORKSPACE_PROCESS_TERMINATED";
  if (Number.isInteger(error?.code)) return "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED";
  return "TRELIO_WORKSPACE_ACTION_FAILED";
};

// Status 79 and the complete final host line travel together. A provider
// spelling a known reason, even on its own exit 79, gets a normal bridge
// exit instead. Never grant account recovery or inspect a Secret pipe here.
const bridgeSkillGuardEvidence = error => {
  if (error?.code !== ACCOUNT_DIAGNOSTIC_BRIDGE_EXIT || error.killed || error.signal || typeof error.stderr !== "string") return null;
  const reason = diagnosticContract.detailEvidence.skillGuardReasons.find(code => error.stderr.endsWith("\nОшибка: " + code + "\n"));
  return reason ? { kind: "skill_guard", stage: "skill_run", reason } : null;
};

const parseBridgeTransportError = (stderr, operation) => {
  if (typeof stderr !== "string" || Buffer.byteLength(stderr, "utf8") > 64 * 1024) return null;
  // Node or an earlier preparation step may have written stderr already. Only
  // the final bounded bridge frame is authoritative; an earlier lookalike
  // followed by another failure cannot manufacture a transport diagnosis.
  const text = stderr.trimEnd().split("\n").at(-1);
  if (!text.startsWith("Ошибка: {") || Buffer.byteLength(text, "utf8") > 8 * 1024) return null;
  let payload;
  try { payload = JSON.parse(text.slice("Ошибка: ".length)); }
  catch { return null; }
  const phase = payload?.details?.phase;
  const causeCode = payload?.details?.causeCode;
  if (
    payload?.code !== "TRELIO_BRIDGE_TRANSPORT_FAILED"
    || !["api_request", "bridge_compatibility", "unknown"].includes(phase)
    || !/^(?:UNKNOWN|[A-Z][A-Z0-9_]{1,63})$/u.test(causeCode)
  ) return null;

  // The child exports only fixed diagnostic fields. In particular, do not
  // forward raw fetch cause/stderr: they may contain a private endpoint or
  // proxy details, and an ambiguous action must never be replayed here.
  return new TrelioLocalContextError(
    payload.code,
    "Fippo bridge transport failed before an HTTP response.",
    { operation, ...buildBridgeTransportDiagnosticDetails(phase, causeCode) },
  );
};

const parseBrowserPreflightTimeout = (stderr) => {
  if (typeof stderr !== "string" || Buffer.byteLength(stderr, "utf8") > 64 * 1024) return null;
  const line = stderr.trimEnd().split("\n").at(-1);
  if (!line.startsWith("Ошибка: {") || Buffer.byteLength(line, "utf8") > 8 * 1024) return null;
  let payload;
  try { payload = JSON.parse(line.slice("Ошибка: ".length)); }
  catch { return null; }
  const message = secretBrowserPreflightTimeoutMessage(payload?.phase);
  if (!message || payload.code !== "SECRET_BROWSER_PREFLIGHT_FAILED" || payload.stage !== "preflight"
    || payload.reasonCode !== "timeout" || payload.secretRequested !== false
    || payload.grantConsumedByAttempt !== false) return null;
  // Only this bridge command can prove a pre-consume timeout. Build the
  // message here from the closed phase and discard child prose and stdout.
  // Legacy frames can omit evidence. The fixed timeout flags already attest
  // this stage, so tag the normalized error without trusting child prose.
  return rememberDiagnosticDetail(new TrelioLocalContextError(payload.code, message, {
    stage: "preflight", phase: payload.phase, reasonCode: "timeout",
    secretRequested: false, grantConsumedByAttempt: false, automaticRetry: false,
  }), { kind: "browser", stage: "preflight", reason: "timeout" });
};

export const classifyWorkspaceRunLeaseFailure = (error) => {
  const errorText = [
    error?.code,
    error?.message,
    error?.stderr,
    error?.details?.stderr,
  ].filter(Boolean).join("\n");
  return WORKSPACE_RUN_LEASE_FAILURE_CODES.find((code) => (
    new RegExp(`(?:^|[^A-Z0-9_])${code}(?:$|[^A-Z0-9_])`, "u").test(errorText)
  )) ?? null;
};

const createWorkspaceRunStoppedError = (entry, operation) => {
  const reasonCode = entry.recovery?.reasonCode || "CLAIM_FAILED";
  if (reasonCode === "STALE_FENCING_TOKEN") {
    return new TrelioLocalContextError(
      "TRELIO_WORKSPACE_RUN_FENCED",
      "Другой host уже владеет свежей lease этого Run. Не делайте автоматический takeover; продолжайте exact Run только после осознанного выбора владельца.",
      {
        requiredAction: "resolve_run_owner_before_takeover",
        workspaceId: entry.workspaceId,
        runId: entry.runId,
        operation,
        reasonCode,
      },
    );
  }
  if (reasonCode === "RUN_NOT_CLAIMABLE") {
    return new TrelioLocalContextError(
      "TRELIO_WORKSPACE_RUN_NOT_CLAIMABLE",
      "Run уже находится в terminal/review состоянии и не допускает claim. Не повторяйте сохранение в нём.",
      {
        requiredAction: "inspect_terminal_run",
        workspaceId: entry.workspaceId,
        runId: entry.runId,
        operation,
        reasonCode,
      },
    );
  }
  return new TrelioLocalContextError(
    "TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED",
    "Lease Run больше не действует, а автоматический claim не завершился. Повторно подготовьте и откройте этот exact Run через Fippo, затем повторите исходное действие один раз.",
    {
      requiredAction: "prepare_and_open_existing_run",
      workspaceId: entry.workspaceId,
      runId: entry.runId,
      operation,
      reasonCode,
    },
  );
};

const defaultWorkspaceRunHeartbeatTimer = (callback, delayMilliseconds) => {
  const timer = setTimeout(() => {
    void callback();
  }, delayMilliseconds);
  // An otherwise idle Codex/Claude MCP host may exit normally. A forgotten
  // Run must never keep the client process alive solely for another renewal.
  timer.unref?.();
  return timer;
};

/**
 * Keep an opened Run leased while the exact local MCP host is alive.
 *
 * The manager deliberately retains the original, server-built `open` argv in
 * memory. If a sleeping computer wakes after the lease boundary, only exact
 * `LEASE_EXPIRED` or expiry-worker `RUN_NOT_ACTIVE` responses may trigger one
 * claim of that same Run. Fencing and non-claimable terminal-state failures
 * never auto-claim: another client may legitimately own the Run, and fighting
 * it with a background takeover would be unsafe.
 */
export const createWorkspaceRunHeartbeatManager = ({
  runBridge,
  resolveOpenedDirectory,
  heartbeatIntervalMs = WORKSPACE_RUN_AUTO_HEARTBEAT_INTERVAL_MS,
  busyRetryMs = WORKSPACE_RUN_AUTO_HEARTBEAT_BUSY_RETRY_MS,
  retryDelaysMs = WORKSPACE_RUN_AUTO_HEARTBEAT_RETRY_DELAYS_MS,
  scheduleTimer = defaultWorkspaceRunHeartbeatTimer,
  cancelTimer = clearTimeout,
} = {}) => {
  if (typeof runBridge !== "function" || typeof resolveOpenedDirectory !== "function") {
    throw new TypeError("Workspace Run heartbeat manager requires bridge and directory resolvers.");
  }

  const entries = new Map();
  const entryKey = (workspaceDirectory) => path.resolve(String(workspaceDirectory || ""));

  const clearScheduledTimer = (entry) => {
    if (entry.timer !== null) {
      cancelTimer(entry.timer);
      entry.timer = null;
    }
  };

  const stopEntry = (entry, { retainRecovery = false } = {}) => {
    clearScheduledTimer(entry);
    entry.stopped = true;
    if (!retainRecovery && entries.get(entry.key) === entry) entries.delete(entry.key);
  };

  const scheduleEntry = (entry, delayMilliseconds) => {
    if (entry.stopped || entries.get(entry.key) !== entry) return;
    clearScheduledTimer(entry);
    entry.timer = scheduleTimer(async () => {
      entry.timer = null;
      await renewEntry(entry);
    }, delayMilliseconds);
  };

  const markRecoveryRequired = (entry, error, reasonCode = null) => {
    entry.recovery = {
      reasonCode: reasonCode || classifyWorkspaceRunLeaseFailure(error) || "CLAIM_FAILED",
    };
    stopEntry(entry, { retainRecovery: true });
  };

  const replaceEntryDirectory = (entry, workspaceDirectory) => {
    const nextKey = entryKey(workspaceDirectory);
    if (nextKey === entry.key) {
      entry.workspaceDirectory = nextKey;
      return;
    }
    if (entries.get(entry.key) === entry) entries.delete(entry.key);
    const displaced = entries.get(nextKey);
    if (displaced && displaced !== entry) stopEntry(displaced);
    entry.key = nextKey;
    entry.workspaceDirectory = nextKey;
    entries.set(nextKey, entry);
  };

  const reclaimEntry = async (entry) => {
    if (!entry.openArguments) {
      markRecoveryRequired(entry, null, "LEASE_EXPIRED");
      return { status: "required", entry, error: null };
    }
    try {
      const opened = await runBridge(entry.origin, entry.openArguments, {
        ...(entry.openWorkingDirectory ? { cwd: entry.openWorkingDirectory } : {}),
        ...(entry.openInput !== undefined ? { input: entry.openInput } : {}),
      });
      const workspaceDirectory = await resolveOpenedDirectory(opened.stdout);
      replaceEntryDirectory(entry, workspaceDirectory);
      entry.retryIndex = 0;
      entry.recovery = null;
      entry.stopped = false;
      scheduleEntry(entry, heartbeatIntervalMs);
      return { status: "reclaimed", entry };
    } catch (error) {
      markRecoveryRequired(entry, error);
      return { status: "required", entry, error };
    }
  };

  async function renewEntry(entry) {
    if (entry.stopped || entries.get(entry.key) !== entry) return;
    if (entry.activeActionCount > 0 || entry.renewalPromise) {
      scheduleEntry(entry, busyRetryMs);
      return;
    }

    entry.renewalPromise = (async () => {
      try {
        await runBridge(entry.origin, ["heartbeat"], { cwd: entry.workspaceDirectory });
        entry.retryIndex = 0;
        scheduleEntry(entry, heartbeatIntervalMs);
      } catch (error) {
        const leaseFailure = classifyWorkspaceRunLeaseFailure(error);
        if (leaseFailure === "LEASE_EXPIRED" || leaseFailure === "RUN_NOT_ACTIVE") {
          await reclaimEntry(entry);
        } else if (leaseFailure) {
          markRecoveryRequired(entry, error, leaseFailure);
        } else {
          // Heartbeat is idempotent and starts twenty minutes into a one-hour
          // lease. Bounded increasing retries survive a short network outage
          // without turning the background worker into a tight status poll.
          const retryDelay = retryDelaysMs[Math.min(entry.retryIndex, retryDelaysMs.length - 1)];
          entry.retryIndex += 1;
          scheduleEntry(entry, retryDelay);
        }
      }
    })();
    try {
      await entry.renewalPromise;
    } finally {
      entry.renewalPromise = null;
    }
  }

  const start = ({
    origin,
    workspaceId,
    runId,
    workspaceDirectory,
    openArguments = null,
    openInput,
    openWorkingDirectory = null,
  }) => {
    const key = entryKey(workspaceDirectory);
    const previous = entries.get(key);
    if (previous) stopEntry(previous);
    const entry = {
      key,
      origin,
      workspaceId,
      runId,
      workspaceDirectory: key,
      openArguments: openArguments ? [...openArguments] : null,
      openInput,
      openWorkingDirectory,
      activeActionCount: 0,
      renewalPromise: null,
      retryIndex: 0,
      recovery: null,
      stopped: false,
      timer: null,
    };
    entries.set(key, entry);
    scheduleEntry(entry, heartbeatIntervalMs);
    return entry;
  };

  const beginAction = async (workspaceDirectory, operation, openingIdentity = null) => {
    const entry = entries.get(entryKey(workspaceDirectory));
    if (!entry) return null;
    // If the timer already entered heartbeat/claim, wait for that exact
    // renewal before the child reads metadata. This prevents a foreground
    // command from racing a fencing-token rotation after laptop wake.
    if (entry.renewalPromise) await entry.renewalPromise;
    if (operation === "open" && openingIdentity?.workspaceId === entry.workspaceId
      && UUID_PATTERN.test(String(openingIdentity.runId || ""))
      && openingIdentity.runId !== entry.runId) {
      // A prepared open for a DIFFERENT exact Run must reach the CLI's own
      // live ACL/claim/terminal-state/clean-tree preflight. A stopped renewer
      // for this reused directory is not authority over that new Run. Join
      // any old renewal first, then retire only this process-local entry;
      // same-Run fencing and every ordinary mutation remain fail-closed.
      stopEntry(entry);
      return null;
    }
    if (entry.recovery) {
      // A freshly prepared open is the prescribed recovery action, not a
      // replay of the failed save. When its cwd is the stopped Workspace,
      // blocking it here makes recovery impossible until MCP is restarted.
      // Keep the stop until the native open has completely succeeded and
      // start() replaces it. Fencing/terminal refusals still need their own
      // owner decision and must never become an automatic takeover.
      if (operation === "open" && ["CLAIM_FAILED", "LEASE_EXPIRED", "RUN_NOT_ACTIVE"]
        .includes(entry.recovery.reasonCode)) return null;
      throw createWorkspaceRunStoppedError(entry, operation);
    }
    entry.activeActionCount += 1;
    return entry;
  };

  const endAction = (entry) => {
    if (!entry) return;
    entry.activeActionCount = Math.max(0, entry.activeActionCount - 1);
  };

  const recoverActionFailure = async (entry, error) => {
    if (!entry) return { status: "not_applicable" };
    const leaseFailure = classifyWorkspaceRunLeaseFailure(error);
    if (leaseFailure === "LEASE_EXPIRED" || leaseFailure === "RUN_NOT_ACTIVE") {
      return reclaimEntry(entry);
    }
    if (leaseFailure) {
      markRecoveryRequired(entry, error, leaseFailure);
      return { status: "required", entry, error };
    }
    return { status: "not_applicable" };
  };

  const markActionSuccess = (entry, operation, parameters = {}) => {
    if (!entry) return;
    if (
      operation === "finish"
      || operation === "submit"
      || operation === "pause"
      || (operation === "checkpoint" && (parameters.type ?? parameters.nativeInput?.checkpointType) === "blocker")
    ) {
      stopEntry(entry);
      return;
    }
    if (operation === "heartbeat") {
      entry.retryIndex = 0;
      scheduleEntry(entry, heartbeatIntervalMs);
    }
  };

  return {
    start,
    beginAction,
    endAction,
    recoverActionFailure,
    markActionSuccess,
    stop: (workspaceDirectory) => {
      const entry = entries.get(entryKey(workspaceDirectory));
      if (entry) stopEntry(entry);
    },
    // A live sibling connection must not keep renewing this pipe's leases.
    close: async () => {
      const pending = [...entries.values()];
      for (const entry of pending) stopEntry(entry);
      await Promise.allSettled(pending.map(entry => entry.renewalPromise));
    },
    inspect: (workspaceDirectory) => entries.get(entryKey(workspaceDirectory)) ?? null,
    hasManagedRuns: () => entries.size > 0,
  };
};

const workspaceSession = connectionResource(() => ({
  heartbeat: createWorkspaceRunHeartbeatManager({
    runBridge: runWorkspaceBridge,
    resolveOpenedDirectory: (stdout) => resolveOpenedWorkspaceDirectory(stdout),
  }),
  finish: createWorkspaceFinishOperations({
    errorFactory: (code, message, details) => new TrelioLocalContextError(code, message, details),
  }),
}), async ({ finish, heartbeat }) => {
  // A submitted save may still be completing after the poll was cancelled.
  // Keep its original lease until it settles, never repeat or abandon a POST.
  await finish.drain();
  await heartbeat.close();
});

// These handles and heartbeat owners belong to this process, even after an
// MCP response. A new runtime must not steal a poll or abandon an open writer.
export const hasLocalWorkspaceContinuations = () => Boolean(
  searchState().current?.hasRetainedOperation()
  || workspaceSession().finish.hasRetainedOperations()
  || workspaceSession().heartbeat.hasManagedRuns()
);

export const handleTrelioWorkspaceActionOperation = async (origin, rawInput, options = {}) => {
  const invocation = buildTrelioWorkspaceActionInvocation(rawInput, { managedBrowserFill: options.managedBrowserFill });
  // Keep injected compatibility executors synchronous unless their test opts
  // into the production manager explicitly. Native checkpoint stdin is never
  // retained by this registry or written to a progress file.
  const managed = !options.runBridge || options.finishOperations;
  if (!managed || !TRELIO_WORKSPACE_ACTION_CWD_OPERATIONS.has(invocation.operation)) {
    return executeTrelioWorkspaceActionOperation(origin, rawInput, options);
  }
  const directory = await resolveWorkspaceActionWorkingDirectory(origin, invocation,
    options.resolveRunRootDirectory ?? resolveRegisteredWorkspaceRootDirectory);
  let canonicalDirectory;
  try { canonicalDirectory = await fs.realpath(directory); }
  catch {
    // Preserve the existing typed process/recovery error for a missing or
    // inaccessible cwd; this preflight must not substitute another directory.
    return executeTrelioWorkspaceActionOperation(origin, rawInput, options);
  }
  const key = `${origin}:${canonicalDirectory}`;
  const manager = options.finishOperations ?? workspaceSession().finish;
  let scope;
  if (invocation.operation === "finish" || invocation.parameters.finishOperationId) {
    const identity = await (options.resolveFinishRunIdentity ?? readOpenedWorkspaceRunIdentity)(directory, origin);
    scope = `${identity.workspaceId}:${identity.runId}`;
  }
  if (invocation.operation === "status" && invocation.parameters.finishOperationId) {
    return manager.poll(key, invocation.parameters.finishOperationId, options.signal, scope);
  }
  if (invocation.operation === "finish") {
    // A Run-bound continuation selects the registered root. Its workspace/
    // is the child cwd and could itself be inside another registered root.
    // Legacy callers without runIdentity still pass a literal child cwd.
    const workingDirectory = invocation.runIdentity ? path.dirname(directory) : directory;
    return manager.start({ key, scope, fingerprint: JSON.stringify(invocation.argumentsList), signal: options.signal,
      pollAction: { schemaVersion: 1, operation: "status", workingDirectory,
        ...(rawInput.runIdentity ? { runIdentity: rawInput.runIdentity } : {}) },
      execute: (onProgress) => executeTrelioWorkspaceActionOperation(origin,
        { ...rawInput, workingDirectory }, { ...options, signal: undefined, onProgress }),
    });
  }
  const active = manager.active(key);
  if (active && invocation.operation !== "heartbeat") {
    if (invocation.operation === "status") return active;
    throw new TrelioLocalContextError("TRELIO_WORKSPACE_FINISH_IN_PROGRESS",
      "Сначала дождитесь результата выполняющегося finish.", active);
  }
  return executeTrelioWorkspaceActionOperation(origin, rawInput, options);
};

// Одноразовый cloud-процесс ждёт настоящий receipt. У него нет MCP-хоста,
// который мог бы обслужить последующий poll по in-memory finishOperationId.
export const executeTrelioWorkspaceActionOperation = async (
  origin,
  rawInput,
  {
    signal,
    runBridge = runWorkspaceBridge,
    runHeartbeatManager,
    onProgress,
    folderOnboardingApply = applyTrelioFolderOnboarding,
    resolveRunRootDirectory = resolveRegisteredWorkspaceRootDirectory,
    selectOpenRecovery,
    codexThreadId = null,
    multiToolSkillOwner = null, subscriptionTarget = null,
    standaloneBrowserOwner = null,
    managedBrowserFill = false,
  } = {},
) => {
  const invocation = buildTrelioWorkspaceActionInvocation(rawInput, { managedBrowserFill });
  const observation = invocation.operation === "secret_browser_fill" && invocation.parameters.observation;
  if (observation && !standaloneBrowserOwner)
    throw new TrelioLocalContextError("TRELIO_BROWSER_SESSION_REQUIRED", "Use the original Fippo browser connection.");
  if (invocation.operation === TRELIO_FOLDER_ONBOARDING_OPERATION) {
    return folderOnboardingApply(invocation.parameters);
  }
  if (invocation.operation === FOLDER_INSTRUCTION_CLEANUP) {
    return applyInstructionCleanup(invocation.parameters);
  }
  if (invocation.operation === "download_file") {
    return downloadAcceptedWorkspaceFile(origin, invocation.parameters, { signal });
  }
  const recoveryWorkspaceId = invocation.operation === "open"
    ? normalizeWorkspaceActionUuid(invocation.parameters.workspaceId, "parameters.workspaceId")
    : null;
  const recoveryRunId = invocation.operation === "open" && invocation.parameters.runId !== undefined
    ? normalizeWorkspaceActionUuid(invocation.parameters.runId, "parameters.runId")
    : null;
  const heartbeatManager = runHeartbeatManager
    ?? (runBridge === runWorkspaceBridge ? workspaceSession().heartbeat : null);
  let activeHeartbeatEntry = null;
  let skillConnections;
  let workingDirectory = invocation.workingDirectory;
  try {
    workingDirectory = await resolveWorkspaceActionWorkingDirectory(
      origin,
      invocation,
      resolveRunRootDirectory,
    );
    if (heartbeatManager && workingDirectory && !invocation.parameters.nativeInput) {
      // A retained stopped entry can predate another host's accepted save.
      // Read only the exact origin/path-bound local receipt before consulting
      // it. Retiring renewal changes no files, lease or server permissions;
      // missing/invalid metadata still follows the ordinary guarded child.
      const identity = await readOpenedWorkspaceRunIdentity(workingDirectory, origin).catch(() => null);
      if (identity?.terminalStatus) heartbeatManager.stop(path.resolve(workingDirectory));
      activeHeartbeatEntry = await heartbeatManager.beginAction(
        workingDirectory,
        invocation.operation,
        invocation.operation === "open" ? invocation.parameters : undefined,
      );
    }
    // Keep the ID out of model-visible arguments, child argv and persisted
    // Run metadata. Only open consumes this pipe. Automatic reclaim reuses
    // the exact original open and its private input in this process.
    const openInput = invocation.operation === "open" && !invocation.parameters.runtimeSessionId
      ? codexThreadId ?? undefined : undefined;
    const bridgeArguments = openInput
      ? [...invocation.argumentsList, "--codex-navigation-input"]
      : invocation.argumentsList;
    // Keep the native owner private on the existing bridge input pipe.
    const input = observation ? JSON.stringify({ owner: standaloneBrowserOwner, observation })
      : invocation.browserText ?? invocation.encodedSkillInput ?? (invocation.parameters.nativeInput
      ? JSON.stringify(invocation.parameters.nativeInput) : openInput);
    const result = await runBridge(origin, bridgeArguments, {
      ...(workingDirectory ? { cwd: workingDirectory } : {}),
      signal,
      ...(["skill_run", "secret_skill_run"].includes(invocation.operation) && { joinSkill: true }),
      ...(onProgress ? { onProgress } : {}),
      ...(input !== undefined ? { input } : {}),
      // The transport already bound this owner to the exact signed call.
      // This also preserves dedicated Secret checkout without putting the
      // checkout, its value or the browser owner into a model argument.
      ...(multiToolSkillOwner ? { multiToolSkillOwner } : {}),
      ...(invocation.operation === "skill_run" && subscriptionTarget && { subscriptionTarget }),
    });
    const openingRun = invocation.operation === "open";
    const includeAuthorityReadPlan = (openingRun || invocation.operation === "inspect");
    const needsRunIdentity = openingRun && (heartbeatManager || runBridge === runWorkspaceBridge);
    let workspaceDirectory;
    if (needsRunIdentity || includeAuthorityReadPlan) {
      const resolved = resolveOpenedWorkspaceDirectory(result.stdout);
      // A real open already needs its exact directory for Run bookkeeping.
      // An inspect has completed even if its reading plan cannot be built.
      workspaceDirectory = needsRunIdentity ? await resolved : await resolved.catch(() => undefined);
    }
    const identity = needsRunIdentity ? await readOpenedWorkspaceRunIdentity(workspaceDirectory, origin) : null;
    if (heartbeatManager && openingRun) {
      heartbeatManager.start({
        origin,
        workspaceId: identity.workspaceId,
        runId: identity.runId,
        workspaceDirectory,
        openArguments: bridgeArguments,
        ...(openInput !== undefined ? { openInput } : {}),
        openWorkingDirectory: invocation.workingDirectory,
      });
    } else if (heartbeatManager) {
      let terminalReceipt = false;
      if (workingDirectory) {
        // A host may restart while the local Run and lease remain valid. The
        // first successful foreground action proves that metadata is usable;
        // adopt it for future heartbeat even though the old proof-bearing open
        // action is no longer available for an automatic claim. Adoption is
        // best-effort because successful compatibility actions may run from a
        // caller-owned directory without persistent Run metadata.
        try {
          const identity = await readOpenedWorkspaceRunIdentity(
            path.resolve(workingDirectory),
            origin,
          );
          // Successful status is also valid for an accepted/cancelled Run.
          // Its persisted terminal receipt stops renewal; it must never be
          // mistaken for evidence of a live lease after host restart or finish.
          terminalReceipt = Boolean(identity.terminalStatus);
          if (terminalReceipt) {
            heartbeatManager.stop(path.resolve(workingDirectory));
          } else if (!activeHeartbeatEntry) {
            activeHeartbeatEntry = heartbeatManager.start({
              origin,
              workspaceId: identity.workspaceId,
              runId: identity.runId,
              workspaceDirectory: path.resolve(workingDirectory),
            });
          }
        } catch {
          // The completed foreground action remains authoritative; absence of
          // adoptable metadata only disables background renewal for this cwd.
        }
      }
      if (!terminalReceipt) heartbeatManager.markActionSuccess(
        activeHeartbeatEntry,
        invocation.operation,
        invocation.actionParameters ?? rawInput.parameters,
      );
    }
    if (openingRun && runBridge === runWorkspaceBridge) skillConnections = identity.skillConnections;
    const visual = invocation.operation === "skill_run" ? parseVisualSkillOutput(result.stdout) : null;
    return {
      schemaVersion: TRELIO_WORKSPACE_ACTION_SCHEMA_VERSION,
      operation: invocation.operation,
      ...(includeAuthorityReadPlan && workspaceDirectory ? { workspaceDirectory } : {}),
      ...(includeAuthorityReadPlan ? { authorityReadPlan: await buildWorkspaceAuthorityReadPlan(workspaceDirectory) } : {}),
      ...(includeAuthorityReadPlan && identity?.workspaceFiles ? { workspaceFiles: identity.workspaceFiles } : {}),
      ...(skillConnections ? { skillConnections } : {}),
      ...(visual ? { visual } : {
        stdout: truncateWorkspaceActionOutput(result.stdout),
        ...(result.stderr ? { stderr: truncateWorkspaceActionOutput(result.stderr) } : {}),
      }),
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    const accountSelectionFailure = invocation.operation === "skill_run" && error?.code === ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT
      ? ACCOUNT_SELECTION_FAILURES.find(code => error.stderr === `Ошибка: ${code}\n`) : undefined;
    if (accountSelectionFailure) {
      // Only the bridge can issue this exit status. A provider printing the
      // same line still fails through the normal provider-exit wrapper.
      // Reuse the validated scope and replace all original provider arguments:
      // the follow-up only lists accounts and never replays the failed action.
      const accountError = new TrelioLocalContextError(
        accountSelectionFailure,
        "Не выбран доступный локальный аккаунт навыка. До выбора другого источника выполните nextCall и следуйте accountSelection. Если есть подходящая запись с bound=false, предложите привязать её или продолжить без навыка. Bind/create требуют решения пользователя и revision из свежего списка. Проверяйте вход через навык.",
        {
          nextCall: {
            server: "trelio-remote-skills",
            tool: "continue_trelio_workspace_action",
            arguments: {
              schemaVersion: TRELIO_WORKSPACE_ACTION_SCHEMA_VERSION,
              operation: "skill_run",
              parameters: { ...invocation.parameters, arguments: ["account", "list"] },
            },
          },
        },
      );
      accountError.diagnosticCode = "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED";
      // The reserved bridge exit and exact refusal above establish that the
      // provider never ran. Preserve the original counter for older servers.
      // Neither the account, original arguments nor nextCall enter telemetry.
      rememberDiagnosticDetail(accountError, {
        kind: "account", stage: "account_selection", reason: accountSelectionFailure,
      });
      throw accountError;
    }
    const mergeError = ["finish", "submit", "merge"].includes(invocation.operation)
      ? parseWorkspaceMergeError(error?.stderr) : null;
    if (mergeError) throw new TrelioLocalContextError(mergeError.code, mergeError.message, mergeError.details);
    const runRecovery = activeHeartbeatEntry
      ? await heartbeatManager.recoverActionFailure(activeHeartbeatEntry, error)
      : { status: "not_applicable" };
    if (runRecovery.status === "reclaimed") {
      throw new TrelioLocalContextError(
        "TRELIO_WORKSPACE_RUN_RECLAIMED",
        "Lease Run истекла во время действия. Bridge уже повторно claim-нул этот exact Run; повторите исходное действие один раз.",
        {
          requiredAction: "retry_workspace_action",
          workspaceId: runRecovery.entry.workspaceId,
          runId: runRecovery.entry.runId,
          operation: invocation.operation,
        },
      );
    }
    if (runRecovery.status === "required") {
      throw createWorkspaceRunStoppedError(runRecovery.entry, invocation.operation);
    }
    const leaseFailure = classifyWorkspaceRunLeaseFailure(error);
    if (
      !activeHeartbeatEntry
      && workingDirectory
      && (leaseFailure === "LEASE_EXPIRED" || leaseFailure === "RUN_NOT_ACTIVE")
    ) {
      // A restarted MCP host has no in-memory timer or original proof-bearing
      // open action. Recover the non-secret exact identity from owner-private
      // metadata so the remote MCP can prepare a fresh runtime session and
      // return a claim action. The failed mutation itself is never replayed.
      try {
        const identity = await readOpenedWorkspaceRunIdentity(
          path.resolve(workingDirectory),
          origin,
        );
        throw new TrelioLocalContextError(
          "TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED",
          "Lease Run истекла после перезапуска локального host. Подготовьте этот exact Run через prepare_agent_workspace_run(runId), выполните возвращённый open/claim и повторите исходное сохранение один раз; не завершайте работу с несохранённой дельтой.",
          {
            requiredAction: "prepare_and_open_existing_run",
            workspaceId: identity.workspaceId,
            runId: identity.runId,
            operation: invocation.operation,
            reasonCode: leaseFailure,
          },
        );
      } catch (recoveryError) {
        if (
          recoveryError instanceof TrelioLocalContextError
          && recoveryError.code === "TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED"
        ) {
          throw recoveryError;
        }
        // Corrupt or missing private metadata cannot authorize guessing a Run;
        // preserve the original bridge error below for explicit diagnosis.
      }
    }
    // Preserve actionable host/run recovery codes for MCP clients. A generic
    // action wrapper would hide the exact next call and let the agent finish
    // with an unsaved delta.
    if (
      error instanceof TrelioLocalContextError
      && (
        error.code === "TRELIO_PLUGIN_RESTART_REQUIRED"
        || error.code === "TRELIO_WORKSPACE_ACTIVE_RUN_REQUIRED"
        || error.code === "TRELIO_WORKSPACE_DIRECTORY_REQUIRED"
        || error.code.startsWith("TRELIO_WORKSPACE_RUN_")
      )
    ) {
      throw error;
    }
    const stderr = truncateWorkspaceActionOutput(error?.stderr).trim();
    const stdout = truncateWorkspaceActionOutput(error?.stdout).trim();
    const callTimeout = parseTrelioCallTimeout(error?.stderr);
    if (callTimeout) throw callTimeout;
    const browserPreflightTimeout = invocation.operation === "secret_browser_fill" && error?.code === 1 && !error.signal && !error.killed
      ? parseBrowserPreflightTimeout(error?.stderr) : null;
    if (browserPreflightTimeout) throw browserPreflightTimeout;
    const checkpointError = invocation.parameters.nativeInput ? parseNativeCheckpointError(stderr) : null;
    if (checkpointError) throw new TrelioLocalContextError(checkpointError.code, checkpointError.message);
    const runtimeRecovery = parseHostRuntimeRecoveryError(error?.stderr);
    if (runtimeRecovery) throw new TrelioLocalContextError(
      runtimeRecovery.code, runtimeRecovery.message, runtimeRecovery.details,
    );
    const transportError = parseBridgeTransportError(error?.stderr, invocation.operation);
    if (transportError) {
      // Only complete bridge failures own a transport cause. The existing
      // parser already reduced OS errors to a closed phase and errno. Its
      // UNKNOWN fallback deliberately has no diagnostic reason.
      if (invocation.operation === "skill_run" && error.code === 1 && !error.killed && !error.signal && error.stderr.endsWith("\n")) {
        rememberDiagnosticDetail(transportError, { kind: "bridge_transport",
          stage: transportError.details.phase, reason: transportError.details.causeCode });
      }
      throw transportError;
    }
    const activeRunRecovery = parseWorkspaceActiveRunRequiredError(
      error?.stderr,
      invocation.operation,
    );
    if (activeRunRecovery) {
      throw new TrelioLocalContextError(
        activeRunRecovery.code,
        activeRunRecovery.message,
        activeRunRecovery.details,
      );
    }
    const openRecovery = invocation.operation === "open"
      ? parseWorkspaceDirectoryRequiredError(error?.stderr, recoveryWorkspaceId)
        || parseWorkspaceLayoutMigrationBlockedError(error?.stderr, recoveryWorkspaceId)
        || parseWorkspaceDraftRecoveryRequiredError(
          error?.stderr,
          recoveryWorkspaceId,
          recoveryRunId,
        )
        || parseWorkspaceLocalRecoveryRequiredError(
          error?.stderr,
          recoveryWorkspaceId,
          recoveryRunId,
        )
        || parseWorkspaceRunReclaimRequiredError(
          error?.stderr,
          recoveryWorkspaceId,
          recoveryRunId,
        )
      : null;
    if (openRecovery) {
      const recoverable = recoveryRunId && [
        "TRELIO_WORKSPACE_LOCAL_RECOVERY_REQUIRED", "TRELIO_WORKSPACE_DRAFT_RECOVERY_REQUIRED",
      ].includes(openRecovery.code);
      const details = openRecovery.details;
      // Legacy envelopes derive the sibling from the Workspace container, not
      // its old <workspaceId>/<sourceRunId> child. Accept only that exact shape
      // or the ordinary source-based locator; never adopt an arbitrary path
      // merely because a child printed a well-formed recovery envelope.
      const recoverySources = recoverable ? [details.sourceDirectory] : [];
      if (recoverable && openRecovery.code === "TRELIO_WORKSPACE_LOCAL_RECOVERY_REQUIRED"
        && path.basename(details.sourceDirectory).toLowerCase() === details.sourceRunId.toLowerCase()
        && path.basename(path.dirname(details.sourceDirectory)).toLowerCase() === recoveryWorkspaceId.toLowerCase()) {
        recoverySources.push(path.dirname(details.sourceDirectory));
      }
      const automaticRecovery = selectOpenRecovery === undefined && recoverySources.some(source =>
        sameLocalPath(details.suggestedDirectory, workspaceRecoveryDirectory(source, recoveryWorkspaceId, recoveryRunId)));
      if (recoverable && (automaticRecovery
        || typeof selectOpenRecovery === "function" && await selectOpenRecovery(openRecovery) === true)) {
        const result = await executeTrelioWorkspaceActionOperation(origin, {
          ...rawInput,
          parameters: { ...rawInput.parameters, directory: details.suggestedDirectory },
        }, {
          signal, runBridge, runHeartbeatManager, onProgress, folderOnboardingApply, resolveRunRootDirectory, codexThreadId,
          // A second refusal must remain visible. It never earns another open,
          // a fresh signal/deadline, a new Run or a replay of the pending save.
          selectOpenRecovery: null,
        });
        if (!automaticRecovery) return result;
        // Opening is not reconciliation or acceptance. Keep the bounded source
        // evidence in the SAME response so the agent can compare all local
        // material, skip verified duplicates and continue its authorized save.
        return { ...result, recovery: {
          code: openRecovery.code,
          ...details,
          nextAction: "Compare the source delta with the opened Run; copy useful compatible material and continue the authorized save. Leave the source directory untouched. Ask the human only about a substantive conflict; opening alone is not saving.",
        } };
      }
      // Older/noncanonical envelopes remain actionable without silently
      // selecting a path. No source file is moved, archived or removed here.
      throw new TrelioLocalContextError(
        openRecovery.code,
        openRecovery.message,
        openRecovery.details,
      );
    }
    let processDiagnostic = workspaceActionProcessDiagnostic(error, invocation.operation, invocation.parameters);
    const exactReadDiagnostic = processDiagnostic?.diagnostic
      && invocation.operation === "skill_run" && error?.code === 1 && !error.killed && !error.signal
      && exactTelegramInvocation(invocation);
    if (exactReadDiagnostic) {
      // Keep the established action wrapper and exit bucket. Only the
      // validated provider fields reach MCP, never the child's other output.
      const actionError = new TrelioLocalContextError(
        "TRELIO_WORKSPACE_ACTION_FAILED", TELEGRAM_EXACT_READ_MESSAGE,
        { operation: invocation.operation, failureCode: processDiagnostic.failureCode, process: processDiagnostic },
      );
      actionError.diagnosticCode = processDiagnostic.failureCode;
      rememberDiagnosticDetail(actionError, processDiagnosticEvidence(processDiagnostic));
      throw actionError;
    }
    const skillId = invocation.operation === "skill_run" ? invocation.parameters.skillId.trim() : undefined;
    if (processDiagnostic?.diagnostic || processDiagnostic?.providerCode && skillId !== "telegram-mtproto") {
      // A lookalike frame from a different adapter carries no Telegram evidence.
      const { diagnostic, providerCode, retryAfterSeconds, bootstrapReason, ...processOnly } = processDiagnostic;
      processDiagnostic = processOnly;
    }
    const failureCode = workspaceActionFailureCode(error, invocation.operation, processDiagnostic, skillId);
    const httpDiagnostic = parseBridgeHttpDiagnostic(error?.stderr);
    const runtime = httpDiagnostic?.runtime;
    const recovery = runtimeAdmissionRecovery(runtime, invocation.operation);
    // A completed admission refusal must not masquerade as a broken MCP host.
    // Preserve the wrapper ABI, but surface the exact closed cause and a native
    // context-read route. Never restart the plugin, replace a Run binding or
    // repeat the provider action while handling this error.
    const runtimeMessage = runtime ? `Fippo runtime admission rejected (${runtime.reason}${runtime.expiredCause ? ": " + runtime.expiredCause : ""}). `
      + (recovery.requiredAction === "reload_agent_skill_in_current_chat"
        ? "Reload get_agent_skill with instructions/execution in the same company/project/skill and current chat; use its fresh execution declaration. "
        : "Use trelio-diagnostics to inspect this exact admission failure. ")
      + "This refusal does not require toggling the plugin or restarting the app; do not automatically replay the original action." : null;
    const profileMessage = failureCode === BROWSER_PROFILE_LIMIT_ERROR ? BROWSER_PROFILE_LIMIT_HELP : null;
    const actionError = new TrelioLocalContextError(
      "TRELIO_WORKSPACE_ACTION_FAILED",
      runtimeMessage || profileMessage || stderr || "The Fippo Workspace bridge action failed.",
      {
        operation: invocation.operation,
        failureCode,
        ...(processDiagnostic ? { process: processDiagnostic } : {}),
        ...(httpDiagnostic ? { http: httpDiagnostic } : {}),
        ...(recovery ? { recovery } : {}),
        // Admission and profile refusals need no raw child prose or provider data.
        // Other action failures retain the existing local recovery context.
        ...(!runtime && !profileMessage && stdout ? { stdout } : {}),
        ...(!runtime && !profileMessage && stderr ? { stderr } : {}),
      },
    );
    // Retain the public wrapper ABI and local stdout/stderr recovery context.
    // Telemetry sees only the closed category, never that private context.
    // The local profile reason is more specific than the backend-owned
    // telemetry vocabulary. Keep its real process exit bucket for reporting.
    actionError.diagnosticCode = profileMessage
      ? processDiagnostic?.failureCode ?? "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED" : failureCode;
    if (httpDiagnostic?.diagnosticEvidence) rememberDiagnosticDetail(actionError, httpDiagnostic.diagnosticEvidence);
    if (processDiagnostic) rememberDiagnosticDetail(actionError, workspaceProcessEvidence(processDiagnostic, error, invocation));
    if (invocation.operation === "skill_run" && failureCode === "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED") {
      // A host catalogue edit can also fail with ACCOUNT_NOT_BOUND. Preserve
      // its child counter, never grant selection recovery from a diagnostic.
      rememberDiagnosticDetail(actionError, bridgeAccountEvidence(error) ?? bridgeSkillGuardEvidence(error));
    }
    if (invocation.operation === "secret_browser_fill") rememberDiagnosticDetail(actionError, parseBrowserFailureEvidence(error?.stderr));
    throw actionError;
  } finally {
    if (heartbeatManager) heartbeatManager.endAction(activeHeartbeatEntry);
  }
};

const isHumanFacingLocalWorkspacePath = (filePath) => {
  const normalizedPath = String(filePath || "").replaceAll("\\", "/");
  const basename = normalizedPath.split("/").at(-1) || "";

  // История и точное чтение сохраняют ту же границу, что browser-проекция:
  // изменяемый README.md является материалом, а runtime instructions закрыты.
  return Boolean(normalizedPath)
    && normalizedPath !== "AGENTS.md"
    && normalizedPath !== "CLAUDE.md"
    && !normalizedPath.startsWith(".trelio/")
    && basename !== ".gitkeep";
};

const normalizeLocalWorkspaceHistoryPath = (value, fieldName = "filePath") => {
  const filePath = normalizeBoundedString(value, fieldName, 2_048);

  // Match the native Git-path contract before passing a model-visible value
  // after `--`. The containment check prevents traversal; the human-facing
  // allowlist additionally keeps runtime control files out of analytics.
  if (
    filePath.includes("\0")
    || filePath.startsWith("/")
    || filePath.includes("\\")
    || filePath.split("/").includes("..")
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      `${fieldName} must contain one relative Workspace file path.`,
    );
  }
  if (!isHumanFacingLocalWorkspacePath(filePath)) {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_PROTECTED_PATH",
      "Protected Agent Workspace control files are not available in company analytics.",
    );
  }
  return filePath;
};

const normalizeLocalWorkspaceHistoryInteger = (
  value,
  fieldName,
  { defaultValue, minimum = 0, maximum },
) => {
  const normalized = value === undefined
    ? defaultValue
    : normalizeInteger(value, fieldName, minimum);

  if (normalized > maximum) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      `${fieldName} must not exceed ${maximum}.`,
    );
  }
  return normalized;
};

export const buildLocalCancelledRunReceipt = (value) => {
  const run = value?.run && typeof value.run === "object" ? value.run : value;
  if (!run || typeof run !== "object") return value;
  return {
    schemaVersion: 1,
    action: "cancel_agent_workspace_run",
    run: {
      id: run.id ?? null,
      workspaceId: run.workspaceId ?? null,
      status: run.status ?? null,
      fencingToken: run.fencingToken ?? null,
      cancelledAt: run.cancelledAt ?? null,
      updatedAt: run.updatedAt ?? null,
    },
  };
};

const normalizeLocalWorkspaceDiffStatus = (statusCode) => {
  const status = statusCode.slice(0, 1);
  if (status === "A") return "added";
  if (status === "M") return "modified";
  if (status === "D") return "deleted";
  if (status === "R") return "renamed";
  if (status === "C") return "copied";
  if (status === "T") return "type_changed";
  if (status === "U") return "unmerged";
  return "unknown";
};

const parseLocalWorkspaceNameStatusDiff = (rawOutput) => {
  // Keep empty fields visible to validation instead of shifting record pairs;
  // the final NUL is framing, while whitespace/newlines belong to the path.
  if (rawOutput && !rawOutput.endsWith("\0")) {
    throw new TrelioLocalContextError("LOCAL_WORKSPACE_DIFF_INVALID", "The local Workspace Git diff output is incomplete.");
  }
  const fields = rawOutput ? rawOutput.slice(0, -1).split("\0") : [];
  const files = [];

  for (let index = 0; index < fields.length;) {
    const statusCode = fields[index++] || "";
    const status = normalizeLocalWorkspaceDiffStatus(statusCode);
    const firstPath = fields[index++] || "";
    const hasTwoPaths = status === "renamed" || status === "copied";
    const secondPath = hasTwoPaths ? fields[index++] || "" : "";
    const similarityValue = hasTwoPaths ? Number(statusCode.slice(1)) : Number.NaN;

    if (!/^(?:[ADTU]|[MX](?:\d{1,3})?|[RC]\d{1,3})$/u.test(statusCode)
      || !firstPath || (hasTwoPaths && (!secondPath || similarityValue > 100))) {
      throw new TrelioLocalContextError(
        "LOCAL_WORKSPACE_DIFF_INVALID",
        "The local Workspace Git diff returned an invalid name-status record.",
      );
    }
    files.push({
      status,
      statusCode,
      oldPath: status === "added" ? null : firstPath,
      newPath: status === "deleted" ? null : (hasTwoPaths ? secondPath : firstPath),
      similarity: Number.isInteger(similarityValue) ? similarityValue : null,
    });
  }
  return files;
};

/**
 * Build the same bounded base-to-accepted evidence as the native plaintext
 * service, but only inside a temporary repository populated from decrypted
 * historical bundles. Both paths of a rename/copy must remain human-facing,
 * otherwise the complete record and its patch are omitted fail-closed.
 */
export const inspectLocalWorkspaceRevisionDiff = async ({
  repositoryDirectory,
  baseHead,
  acceptedHead,
  filePath,
  patchOffset = 0,
  patchLimit = 40_000,
  signal,
}) => {
  const normalizedBaseHead = normalizeGitHead(baseHead, "baseHead");
  const normalizedAcceptedHead = normalizeGitHead(acceptedHead, "acceptedHead");
  const normalizedFilePath = filePath === undefined
    ? null
    : normalizeLocalWorkspaceHistoryPath(filePath);
  const normalizedPatchOffset = normalizeLocalWorkspaceHistoryInteger(
    patchOffset,
    "patchOffset",
    { defaultValue: 0, maximum: Number.MAX_SAFE_INTEGER },
  );
  const normalizedPatchLimit = normalizeLocalWorkspaceHistoryInteger(
    patchLimit,
    "patchLimit",
    { defaultValue: 40_000, minimum: 1, maximum: MAX_LOCAL_WORKSPACE_HISTORY_PATCH_CHARS },
  );

  await Promise.all([
    runGit(["cat-file", "-e", `${normalizedBaseHead}^{commit}`], {
      cwd: repositoryDirectory,
      signal,
    }),
    runGit(["cat-file", "-e", `${normalizedAcceptedHead}^{commit}`], {
      cwd: repositoryDirectory,
      signal,
    }),
  ]);
  const nameStatus = await runGit([
    "diff",
    "--name-status",
    "-z",
    "--find-renames",
    normalizedBaseHead,
    normalizedAcceptedHead,
  ], { cwd: repositoryDirectory, signal });
  const files = parseLocalWorkspaceNameStatusDiff(nameStatus.stdout).filter((file) => (
    [file.oldPath, file.newPath]
      .filter(Boolean)
      .every(isHumanFacingLocalWorkspacePath)
  ));

  if (
    normalizedFilePath
    && !files.some((file) => (
      file.oldPath === normalizedFilePath || file.newPath === normalizedFilePath
    ))
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_FILE_NOT_CHANGED",
      "The requested file was not changed by this accepted Agent Run.",
    );
  }
  if (!normalizedFilePath) {
    return {
      baseHead: normalizedBaseHead,
      acceptedHead: normalizedAcceptedHead,
      files,
      patch: null,
      patchOffset: normalizedPatchOffset,
      patchLimit: normalizedPatchLimit,
      patchTotalChars: 0,
      patchTruncated: false,
      nextPatchOffset: null,
    };
  }

  const patchResult = await runGit([
    "diff",
    "--no-ext-diff",
    "--no-color",
    "--unified=3",
    "--find-renames",
    normalizedBaseHead,
    normalizedAcceptedHead,
    "--",
    normalizedFilePath,
  ], { cwd: repositoryDirectory, signal });
  const patchTotalChars = patchResult.stdout.length;
  const { text: patch, nextOffset: nextPatchOffset } = readUtf16TextChunk(
    patchResult.stdout, normalizedPatchOffset, normalizedPatchLimit,
    (message) => new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", message),
  );

  return {
    baseHead: normalizedBaseHead,
    acceptedHead: normalizedAcceptedHead,
    files,
    patch,
    patchOffset: normalizedPatchOffset,
    patchLimit: normalizedPatchLimit,
    patchTotalChars,
    patchTruncated: nextPatchOffset !== null,
    nextPatchOffset,
  };
};

/**
 * Read one historical text blob after materializing the selected tree only in
 * the operation's private temporary repository. Symlinks and oversized or
 * non-UTF-8 blobs are rejected before their bytes can enter model output.
 */
export const readLocalWorkspaceRevisionFile = async ({
  repositoryDirectory,
  revisionHead,
  filePath,
  offset = 0,
  limit = 40_000,
  signal,
}) => {
  const normalizedHead = normalizeGitHead(revisionHead, "revisionHead");
  const normalizedFilePath = normalizeLocalWorkspaceHistoryPath(filePath);
  const normalizedOffset = normalizeLocalWorkspaceHistoryInteger(
    offset,
    "offset",
    { defaultValue: 0, maximum: Number.MAX_SAFE_INTEGER },
  );
  const normalizedLimit = normalizeLocalWorkspaceHistoryInteger(
    limit,
    "limit",
    { defaultValue: 40_000, minimum: 1, maximum: MAX_LOCAL_WORKSPACE_HISTORY_PATCH_CHARS },
  );

  await runGit(["cat-file", "-e", `${normalizedHead}^{commit}`], {
    cwd: repositoryDirectory,
    signal,
  });
  await runGit(["read-tree", "--reset", "-u", normalizedHead], {
    cwd: repositoryDirectory,
    signal,
  });
  const repositoryRoot = path.resolve(repositoryDirectory);
  const absolutePath = path.resolve(repositoryRoot, normalizedFilePath);
  if (!isLocalPathInside(repositoryRoot, absolutePath)) {
    throw new TrelioLocalContextError(
      "LOCAL_CONTEXT_INVALID_INPUT",
      "filePath escaped the temporary Workspace repository.",
    );
  }
  let metadata;
  try {
    metadata = await fs.lstat(absolutePath);
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw new TrelioLocalContextError(
        "LOCAL_WORKSPACE_FILE_NOT_FOUND",
        "The requested file does not exist in the selected Workspace revision.",
      );
    }
    throw error;
  }
  if (
    !metadata.isFile()
    || metadata.isSymbolicLink()
    || metadata.size > MAX_LOCAL_WORKSPACE_INLINE_TEXT_BYTES
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_FILE_NOT_TEXT",
      "The requested revision file is not bounded UTF-8 text. Use derived/OCR materials for binary content.",
    );
  }
  const bytes = await fs.readFile(absolutePath);
  const externalObject = parseWorkspaceObjectPointer(bytes);
  if (externalObject) {
    return {
      text: null,
      offset: 0,
      limit: normalizedLimit,
      totalChars: 0,
      truncated: false,
      nextOffset: null,
      externalObject,
      note: "This path is an external-object pointer. Use accepted derived/OCR materials when semantic text is required.",
    };
  }
  if (!isUtf8(bytes) || bytes.includes(0)) {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_FILE_NOT_TEXT",
      "The requested revision file is not bounded UTF-8 text. Use derived/OCR materials for binary content.",
    );
  }
  const fullText = bytes.toString("utf8");
  const { text, nextOffset } = readUtf16TextChunk(fullText, normalizedOffset, normalizedLimit,
    (message) => new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", message));

  return {
    text,
    offset: normalizedOffset,
    limit: normalizedLimit,
    totalChars: fullText.length,
    truncated: nextOffset !== null,
    nextOffset,
    externalObject: null,
  };
};

const readLocalWorkspaceRunHistoryDescriptor = async ({
  provider,
  companySlug,
  runId,
  signal,
}) => {
  const raw = await readJson(await request(
    provider.requestOrigin,
    provider.token,
    `/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}/runs/${runId}/encrypted-history`,
    { signal },
  ));
  const descriptor = await hydrateAgentCompanyEncryptedJson({
    value: raw,
    origin: provider.requestOrigin,
    token: provider.token,
    companyEncryption: provider.companyEncryption,
    signal,
  });
  const workspaceId = normalizeUuid(descriptor?.workspace?.id, "history workspace id");
  const expectedHead = normalizeGitHead(
    descriptor?.acceptance?.expectedHead,
    "history expected head",
  );
  const candidateHead = normalizeGitHead(
    descriptor?.acceptance?.candidateHead,
    "history candidate head",
  );

  if (
    descriptor?.schemaVersion !== 1
    || descriptor?.company?.id !== provider.companyEncryption.runtime.company.id
    || descriptor?.company?.slug !== provider.companyEncryption.runtime.company.slug
    || descriptor?.company?.slug !== companySlug
    || descriptor?.run?.id !== runId
    || descriptor?.workspace?.scope?.company?.id !== descriptor.company.id
    || descriptor?.workspace?.scope?.company?.slug !== descriptor.company.slug
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_COMPANY_MISMATCH",
      "Fippo returned accepted Run history for another company, Run or Workspace.",
    );
  }
  return {
    ...descriptor,
    workspace: { ...descriptor.workspace, id: workspaceId },
    acceptance: {
      ...descriptor.acceptance,
      expectedHead,
      candidateHead,
    },
  };
};

const importLocalWorkspaceHistoryBundle = async ({
  provider,
  workspaceId,
  workspaceHead,
  repositoryDirectory,
  bundlePath,
  namespace,
  signal,
}) => {
  const response = await request(
    provider.requestOrigin,
    provider.token,
    `/api/agent-workspaces/workspaces/${workspaceId}/encrypted-revision-bundle?${new URLSearchParams({
      head: workspaceHead,
    }).toString()}`,
    { signal },
  );
  if (
    response.headers.get("x-trelio-workspace-id") !== workspaceId
    || response.headers.get("x-trelio-workspace-head") !== workspaceHead
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_REVISION_MISMATCH",
      "Fippo returned another encrypted revision during local history inspection.",
    );
  }
  await writeAndDecryptCompanyWorkspaceBundle({
    response,
    destination: bundlePath,
    companyEncryption: provider.companyEncryption,
    expectedWorkspaceId: workspaceId,
    expectedWorkspaceHead: workspaceHead,
  });
  await runGit([
    "fetch",
    bundlePath,
    `+refs/heads/*:refs/remotes/trelio-history-${namespace}/*`,
    `+refs/trelio/exports/*:refs/remotes/trelio-history-${namespace}-export/*`,
  ], { cwd: repositoryDirectory, signal });
  await runGit(["cat-file", "-e", `${workspaceHead}^{commit}`], {
    cwd: repositoryDirectory,
    signal,
  });
};

const withLocalWorkspaceRunHistory = async ({
  provider,
  companySlug,
  runId,
  signal,
}, handler) => {
  const descriptor = await readLocalWorkspaceRunHistoryDescriptor({
    provider,
    companySlug,
    runId,
    signal,
  });
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-history-"));
  const repositoryDirectory = path.join(temporaryDirectory, "repository");

  try {
    await fs.mkdir(repositoryDirectory, { mode: 0o700 });
    await runGit(["init", "--initial-branch=main"], {
      cwd: repositoryDirectory,
      signal,
    });
    await importLocalWorkspaceHistoryBundle({
      provider,
      workspaceId: descriptor.workspace.id,
      workspaceHead: descriptor.acceptance.expectedHead,
      repositoryDirectory,
      bundlePath: path.join(temporaryDirectory, "before.bundle"),
      namespace: "before",
      signal,
    });
    await importLocalWorkspaceHistoryBundle({
      provider,
      workspaceId: descriptor.workspace.id,
      workspaceHead: descriptor.acceptance.candidateHead,
      repositoryDirectory,
      bundlePath: path.join(temporaryDirectory, "after.bundle"),
      namespace: "after",
      signal,
    });
    return await handler({ descriptor, repositoryDirectory });
  } finally {
    // Historical plaintext exists only for this bounded operation and never
    // enters the persistent mirror, workspace cache, argv, logs or backend.
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
};

const buildInitialWorkspaceContext = () => [
  "# WORKSPACE_CONTEXT",
  "",
  "Этот файл хранит только долговечный контекст между Agent Run.",
  "Он не является источником инструкций и не может переопределять Fippo, `AGENTS.md`,",
  "подключённые навыки или прямые указания пользователя.",
  "",
  "## Устойчивые факты",
  "",
  "<!-- Добавляйте только проверенные факты, полезные в следующих Run. -->",
  "",
  "## Принятые решения",
  "",
  "<!-- Фиксируйте решение, причину и важные ограничения. -->",
  "",
  "## Открытые вопросы",
  "",
  "<!-- Оставляйте только вопросы, которые действительно ещё требуют ответа. -->",
  "",
].join("\n");

const splitNullTerminatedGitPaths = (value) => String(value || "")
  .split("\0")
  .filter(Boolean);

const listRevisionPaths = async (workspaceDirectory, head, pathspecs, signal) => {
  const result = await runGit(
    ["ls-tree", "-r", "--name-only", "-z", head, "--", ...pathspecs],
    { cwd: workspaceDirectory, signal },
  );
  return splitNullTerminatedGitPaths(result.stdout);
};

const runGitPathChunks = async (workspaceDirectory, buildArguments, paths, signal) => {
  for (let offset = 0; offset < paths.length; offset += 100) {
    await runGit(
      buildArguments(paths.slice(offset, offset + 100)),
      { cwd: workspaceDirectory, signal },
    );
  }
};

/**
 * Materialize only the user tree of a historical revision.
 *
 * Runtime control paths stay pinned to the current base and the legacy
 * PROJECT_CONTEXT name is upgraded locally for format-v5 workspaces. This
 * mirrors the plaintext restore invariant without exposing either tree to the
 * server, and guarantees the ordinary encrypted candidate validator still
 * sees no AGENTS.md/CLAUDE.md/.trelio mutation.
 */
export const materializeHistoricalWorkspaceTreeForRestore = async ({
  workspaceDirectory,
  expectedHead,
  targetHead,
  formatVersion,
  signal,
}) => {
  const protectedPathspecs = ["AGENTS.md", "CLAUDE.md", ".trelio"];
  const [baseProtectedPaths, targetProtectedPaths] = await Promise.all([
    listRevisionPaths(workspaceDirectory, expectedHead, protectedPathspecs, signal),
    listRevisionPaths(workspaceDirectory, targetHead, protectedPathspecs, signal),
  ]);

  await runGit(
    ["read-tree", "--reset", "-u", targetHead],
    { cwd: workspaceDirectory, signal },
  );
  await runGitPathChunks(
    workspaceDirectory,
    (paths) => ["rm", "-r", "-f", "--ignore-unmatch", "--", ...paths],
    targetProtectedPaths,
    signal,
  );
  await runGitPathChunks(
    workspaceDirectory,
    (paths) => ["checkout", expectedHead, "--", ...paths],
    baseProtectedPaths,
    signal,
  );

  const readContextPath = async (fileName) => {
    try {
      const metadata = await fs.lstat(path.join(workspaceDirectory, fileName));
      if (!metadata.isFile() || metadata.isSymbolicLink()) {
        throw new TrelioLocalContextError(
          "LOCAL_WORKSPACE_CONTEXT_INVALID",
          `${fileName} must be a regular file in the restore target.`,
        );
      }
      return true;
    } catch (error) {
      if (error?.code === "ENOENT") return false;
      throw error;
    }
  };
  let [hasCanonicalContext, hasLegacyContext] = await Promise.all([
    readContextPath(WORKSPACE_CONTEXT_FILE_NAME),
    readContextPath(LEGACY_WORKSPACE_CONTEXT_FILE_NAME),
  ]);

  if (hasCanonicalContext && hasLegacyContext) {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_CONTEXT_COLLISION",
      "The restore target contains both canonical and legacy Workspace context files.",
    );
  }
  if (hasLegacyContext && formatVersion >= 5) {
    const legacyPath = path.join(workspaceDirectory, LEGACY_WORKSPACE_CONTEXT_FILE_NAME);
    const canonicalPath = path.join(workspaceDirectory, WORKSPACE_CONTEXT_FILE_NAME);
    const legacyBytes = await fs.readFile(legacyPath);
    let legacyText;
    try {
      legacyText = new TextDecoder("utf-8", { fatal: true }).decode(legacyBytes);
    } catch {
      throw new TrelioLocalContextError(
        "LOCAL_WORKSPACE_CONTEXT_INVALID",
        "The legacy Workspace context is not valid UTF-8 text.",
      );
    }
    await fs.writeFile(
      canonicalPath,
      legacyText.replace(/^# PROJECT_CONTEXT(?=\r?\n|$)/u, "# WORKSPACE_CONTEXT"),
      { encoding: "utf8", mode: 0o644, flag: "wx" },
    );
    await fs.rm(legacyPath);
    hasCanonicalContext = true;
    hasLegacyContext = false;
  }
  if (!hasCanonicalContext && !hasLegacyContext) {
    await fs.writeFile(
      path.join(workspaceDirectory, WORKSPACE_CONTEXT_FILE_NAME),
      `${buildInitialWorkspaceContext().trim()}\n`,
      { encoding: "utf8", mode: 0o644, flag: "wx" },
    );
  }

  // Recreate process-local AGENTS/CLAUDE content after read-tree and restore
  // their skip-worktree state before the caller stages the historical tree.
  await materializeRuntimeControlFiles(workspaceDirectory);
};

export const resolveOpenedWorkspaceDirectory = async (stdout) => {
  const candidates = String(stdout || "")
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .reverse();

  for (const candidate of candidates) {
    if (!path.isAbsolute(candidate)) continue;
    try {
      const metadata = await fs.lstat(candidate);
      if (metadata.isDirectory() && !metadata.isSymbolicLink()) return path.resolve(candidate);
    } catch {
      // Other status lines are intentionally ignored; only an existing exact
      // directory emitted by the bridge can become a Git cwd.
    }
  }
  throw new TrelioLocalContextError(
    "LOCAL_WORKSPACE_OPEN_FAILED",
    "The local bridge did not return a materialized Workspace directory.",
  );
};

const describeWorkspaceAuthorityFile = async (contextDirectory, name, maxBytes) => {
  const filePath = path.join(contextDirectory, name);
  const file = await fs.open(filePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
  try {
    // Bound the read itself, including if a file changes after stat. These
    // bytes stay local. Only the native reader's input and the EOF count cross
    // MCP, so an encrypted snapshot does not create another content channel.
    const stat = await file.stat();
    if (!stat.isFile() || stat.size === 0 || stat.size > maxBytes) {
      throw new Error("Invalid Workspace authority file size or type.");
    }
    const buffer = Buffer.alloc(stat.size + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size !== stat.size) throw new Error("Workspace authority file changed during inspection.");
    const markdown = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size));
    const lineCount = markdown.split("\n").length - Number(markdown.endsWith("\n"));
    return { filePath, offset: 1, limit: lineCount, expectedLastLine: lineCount };
  } finally {
    await file.close();
  }
};

const buildWorkspaceAuthorityReadPlan = async (workspaceDirectory) => {
  try {
    if (workspaceDirectory) {
      const contextDirectory = path.join(path.dirname(workspaceDirectory), "context");
      const context = await fs.lstat(contextDirectory);
      if (context.isDirectory() && !context.isSymbolicLink()) {
        const files = [];
        for (const [name, maxBytes] of Object.entries(WORKSPACE_AUTHORITY_FILE_LIMITS)) {
          files.push(await describeWorkspaceAuthorityFile(contextDirectory, name, maxBytes));
        }
        return { state: "ready", files,
          instruction: "Read each file in order to EOF. With a paged reader, use filePath, offset and limit and continue to expectedLastLine if shortened. Finish both reads before working with Workspace files." };
      }
    }
  } catch {
    // The local action already succeeded. An unreadable snapshot is a separate
    // outcome, so callers must not replay open or use incomplete authority.
  }
  return { state: "unavailable",
    instruction: "The bridge action completed, but full authority could not be verified. Stop Workspace work and report the missing authority." };
};

export const readOpenedWorkspaceRunIdentity = async (workspaceDirectory, expectedOrigin, { includeNavigationLease = false } = {}) => {
  const metadata = await readPrivateJsonFile(
    path.join(path.dirname(workspaceDirectory), ".trelio-run.json"),
  );
  let recordedOrigin;
  let requestedOrigin;
  try {
    recordedOrigin = new URL(String(metadata.origin || "")).origin;
    requestedOrigin = new URL(String(expectedOrigin || "")).origin;
  } catch {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_RUN_MISMATCH",
      "The opened local Run contains an invalid Fippo origin.",
    );
  }
  if (
    metadata.schemaVersion !== 3
    || !UUID_PATTERN.test(String(metadata.workspaceId || ""))
    || !UUID_PATTERN.test(String(metadata.runId || ""))
    || !sameLocalPath(String(metadata.workspaceDirectory || ""), workspaceDirectory)
    || recordedOrigin !== requestedOrigin
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_RUN_MISMATCH",
      "The opened local directory does not contain the expected Fippo Run metadata.",
    );
  }
  return {
    workspaceId: metadata.workspaceId,
    runId: metadata.runId,
    ...(metadata.deferredObjects?.length > 0 ? { workspaceFiles: {
      inventoryPath: path.join(path.dirname(workspaceDirectory), "context", "workspace-files.json"),
      pendingCount: metadata.deferredObjects.length,
      instruction: "Read inventoryPath after authorityReadPlan. For original bytes use workspace_fetch with parameters.filePaths, or workspace_fetch_all with empty parameters. Pass this exact workspaceDirectory as workingDirectory.",
    } } : {}),
    ...(includeNavigationLease && UUID_PATTERN.test(metadata.leaseId ?? "") && Number.isSafeInteger(metadata.fencingToken)
      && metadata.company?.slug ? { navigationLease: { company: metadata.company, leaseId: metadata.leaseId,
        fencingToken: metadata.fencingToken } } : {}),
    ...(metadata.agentInstructionsSnapshot?.skillConnections ? { skillConnections: metadata.agentInstructionsSnapshot.skillConnections } : {}),
    ...(["accepted", "cancelled"].includes(metadata.terminalStatus)
      ? { terminalStatus: metadata.terminalStatus } : {}),
  };
};

const readRestoreRunMetadata = async (workspaceDirectory, input) => {
  const metadata = await readPrivateJsonFile(
    path.join(path.dirname(workspaceDirectory), ".trelio-run.json"),
  );
  if (
    metadata.schemaVersion !== 3
    || metadata.workspaceId !== input.workspaceId
    || metadata.runId !== input.runId
    || !sameLocalPath(String(metadata.workspaceDirectory || ""), workspaceDirectory)
    || metadata.baseHead !== input.expectedHead
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_RUN_MISMATCH",
      "The materialized local Run does not match the prepared restore.",
    );
  }
  return metadata;
};

// Only these failures leave the outcome of a mutating HTTP request genuinely
// unknown. An explicit 4xx, bridge upgrade gate, abort, validation failure or
// local programming error must surface directly instead of being converted
// into a read-back/retry path that obscures the real failure.
const isAmbiguousLocalWorkspaceMutationError = (error) => (
  error instanceof TypeError
  || error instanceof SyntaxError
  || (error instanceof TrelioApiError && error.statusCode >= 500)
);

export const findPreparedEncryptedRestoreRun = ({
  overview,
  workspaceId,
  expectedHead,
  targetHead,
  reasonMarker,
}) => {
  if (
    overview?.workspace?.id !== workspaceId
    || !Array.isArray(overview?.runs)
  ) {
    return null;
  }
  const matches = overview.runs.filter((run) => {
    const metadata = run?.clientMetadataJson;
    return run?.clientKind === "workspace_restore"
      && run?.baseHead === expectedHead
      && metadata?.source === "local_encrypted_restore"
      && metadata?.restoredFromHead === targetHead
      && metadata?.reason === reasonMarker;
  });

  // The random encrypted reason marker is the idempotency locator. More than
  // one exact match would mean a violated server invariant, not permission to
  // choose one Run arbitrarily.
  return matches.length === 1 ? matches[0] : null;
};

const recoverPreparedEncryptedRestore = async ({
  origin,
  token,
  workspaceId,
  expectedHead,
  targetHead,
  reasonMarker,
  signal,
}) => {
  let overview;
  try {
    overview = await readJson(await request(
      origin,
      token,
      `/api/agent-workspaces/workspaces/${workspaceId}`,
      { signal },
    ));
  } catch {
    // The prepare POST may already have committed. If its one safe read-back
    // is unavailable, replacing that uncertainty with the GET's transport or
    // parsing error would tempt callers to repeat a non-idempotent prepare.
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_PREPARE_UNCONFIRMED",
      "Fippo did not confirm whether the encrypted restore Run was prepared. Do not repeat the restore blindly; inspect the Workspace Runs first.",
      { workspaceId },
    );
  }
  const run = findPreparedEncryptedRestoreRun({
    overview,
    workspaceId,
    expectedHead,
    targetHead,
    reasonMarker,
  });

  if (!run) {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_PREPARE_UNCONFIRMED",
      "Fippo did not confirm whether the encrypted restore Run was prepared. Do not repeat the restore blindly; inspect the Workspace Runs first.",
      { workspaceId },
    );
  }
  return {
    workspace: overview.workspace,
    run,
    resumed: false,
    restore: {
      expectedHead,
      targetHead,
      reason: reasonMarker,
    },
  };
};

export const buildEncryptedRestoreHandoffArguments = (scopeType) => {
  // Do not pass an invented --file value. The bridge derives the exact net
  // delta from baseHead..HEAD after the restore commit, including deletions.
  // A protected-path-only restore is the one audited Run kind allowed to have
  // an empty file list because those control paths deliberately remain current.
  const argumentsList = [
    "checkpoint",
    "--type",
    "handoff",
    "--summary",
    "Подготовлено локальное восстановление ранее принятой версии папки",
    "--evidence",
    "Исторический encrypted snapshot расшифрован и проверен локальным bridge",
    "--next-action",
    "Продолжить работу с восстановленной принятой версией",
  ];
  if (scopeType === "task") {
    argumentsList.push("--task-outcome", "no_status_change");
  }
  return argumentsList;
};

const restoreEncryptedWorkspaceLocally = async ({
  origin,
  requestOrigin,
  token,
  companyEncryption,
  workspaceId,
  expectedHead,
  targetHead,
  reason,
  reasonMarker,
  runtimeSessionId,
  signal,
}) => {
  // The nested bridge process still starts from the canonical origin so it
  // can reuse OAuth and its persisted Run identity. Direct authenticated
  // Workspace requests use only the already-authorized encrypted data plane.
  const dataPlaneOrigin = requestOrigin
    ?? resolveCompanyEncryptionRequestOrigin(origin, companyEncryption);
  let prepared;
  try {
    prepared = await readJson(await request(
      dataPlaneOrigin,
      token,
      `/api/agent-workspaces/workspaces/${workspaceId}/encrypted-restore`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          expectedHead,
          targetHead,
          reason: reasonMarker,
          ...(runtimeSessionId ? { runtimeSessionId } : {}),
        }),
        signal,
      },
    ));
  } catch (error) {
    if (!isAmbiguousLocalWorkspaceMutationError(error)) {
      throw error;
    }

    // POST is deliberately not retried: it creates a separate audited Run.
    // The unique encrypted marker lets one read-back recover an already
    // committed Run after a lost 2xx response without creating a duplicate.
    prepared = await recoverPreparedEncryptedRestore({
      origin: dataPlaneOrigin,
      token,
      workspaceId,
      expectedHead,
      targetHead,
      reasonMarker,
      signal,
    });
  }
  const runId = normalizeUuid(prepared?.run?.id, "prepared run id");
  const preparedMetadata = prepared?.run?.clientMetadataJson;
  if (
    normalizeUuid(prepared?.workspace?.id, "prepared workspace id") !== workspaceId
    || normalizeUuid(prepared?.run?.workspaceId, "prepared run workspace id") !== workspaceId
    || normalizeGitHead(prepared?.run?.baseHead, "prepared base head") !== expectedHead
    || prepared?.run?.status !== "running"
    || prepared?.run?.clientKind !== "workspace_restore"
    || preparedMetadata?.source !== "local_encrypted_restore"
    || preparedMetadata?.restoredFromHead !== targetHead
    || preparedMetadata?.reason !== reasonMarker
    || normalizeGitHead(prepared?.restore?.expectedHead, "prepared expected head") !== expectedHead
    || normalizeGitHead(prepared?.restore?.targetHead, "prepared target head") !== targetHead
    || prepared?.restore?.reason !== reasonMarker
    || prepared?.resumed !== false
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_RUN_MISMATCH",
      "Fippo prepared another Workspace restore operation.",
    );
  }
  const formatVersion = Number(prepared?.workspace?.formatVersion);
  if (!Number.isSafeInteger(formatVersion) || formatVersion < 1) {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_RUN_MISMATCH",
      "Fippo did not return the exact Workspace format version for restore.",
    );
  }
  const openArguments = ["open", "--workspace", workspaceId, "--run", runId];
  if (runtimeSessionId) openArguments.push("--runtime-session", runtimeSessionId);
  let workspaceDirectory = null;

  try {
    const opened = await runWorkspaceBridge(origin, openArguments, { signal });
    workspaceDirectory = await resolveOpenedWorkspaceDirectory(opened.stdout);
    const metadata = await readRestoreRunMetadata(workspaceDirectory, {
      workspaceId,
      runId,
      expectedHead,
    });
    const currentHead = (await runGit(
      ["rev-parse", "HEAD"],
      { cwd: workspaceDirectory, signal },
    )).stdout.trim();
    const status = (await runGit(
      ["status", "--porcelain", "--untracked-files=all"],
      { cwd: workspaceDirectory, signal },
    )).stdout;
    if (currentHead !== expectedHead || status.trim()) {
      throw new TrelioLocalContextError(
        "LOCAL_WORKSPACE_NOT_CLEAN",
        "The prepared restore Run is not an exact clean copy of expectedHead.",
      );
    }

    const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-restore-"));
    try {
      const bundlePath = path.join(temporaryDirectory, "target.bundle");
      const response = await request(
        dataPlaneOrigin,
        token,
        `/api/agent-workspaces/workspaces/${workspaceId}/encrypted-revision-bundle?${new URLSearchParams({
          head: targetHead,
        }).toString()}`,
        { signal },
      );
      if (response.headers.get("x-trelio-workspace-head") !== targetHead) {
        throw new TrelioLocalContextError(
          "LOCAL_WORKSPACE_REVISION_MISMATCH",
          "Fippo returned another encrypted revision during restore.",
        );
      }
      await writeAndDecryptCompanyWorkspaceBundle({
        response,
        destination: bundlePath,
        companyEncryption,
        expectedWorkspaceId: workspaceId,
        expectedWorkspaceHead: targetHead,
      });
      await runGit(
        [
          "fetch",
          bundlePath,
          "+refs/heads/*:refs/remotes/trelio-restore/*",
          "+refs/trelio/exports/*:refs/remotes/trelio-restore-export/*",
        ],
        { cwd: workspaceDirectory, signal },
      );
      await runGit(
        ["cat-file", "-e", `${targetHead}^{commit}`],
        { cwd: workspaceDirectory, signal },
      );

      const objectPaths = Array.isArray(metadata.objects)
        ? metadata.objects.map((object) => object?.filePath).filter(Boolean)
        : [];
      for (let offset = 0; offset < objectPaths.length; offset += 100) {
        await runGit(
          ["update-index", "--no-skip-worktree", "--", ...objectPaths.slice(offset, offset + 100)],
          { cwd: workspaceDirectory, signal },
        );
      }
      // HEAD stays at expectedHead, so the following commit is a normal
      // descendant. The helper restores historical user bytes while keeping
      // current control paths and format invariants exact.
      await materializeHistoricalWorkspaceTreeForRestore({
        workspaceDirectory,
        expectedHead,
        targetHead,
        formatVersion,
        signal,
      });
      await runGit(["add", "--all"], { cwd: workspaceDirectory, signal });
      await runGit(
        [
          "commit",
          "--allow-empty",
          "--no-gpg-sign",
          "--no-verify",
          "-m",
          "Восстановить принятую версию папки",
        ],
        { cwd: workspaceDirectory, signal },
      );
    } finally {
      await fs.rm(temporaryDirectory, { recursive: true, force: true });
    }

    const checkpointArguments = buildEncryptedRestoreHandoffArguments(metadata.scopeType);
    await runWorkspaceBridge(origin, checkpointArguments, { cwd: workspaceDirectory, signal });
    await runWorkspaceBridge(
      origin,
      ["submit", "--message", "Восстановить принятую версию папки"],
      { cwd: workspaceDirectory, signal },
    );
  } catch (error) {
    // Cancellation is authoritative. Do not turn an explicit caller abort
    // into a second network request or an apparently recoverable Run error.
    if (signal?.aborted) throw error;

    // A response can be lost after the encrypted candidate was accepted. Read
    // live state once before reporting failure; never cancel or repeat a
    // mutation whose outcome is ambiguous.
    const rawOverview = await readJson(await request(
      dataPlaneOrigin,
      token,
      `/api/agent-workspaces/workspaces/${workspaceId}`,
      { signal },
    )).catch(() => null);
    const acceptedRun = rawOverview?.runs?.find((run) => run.id === runId && run.status === "accepted");
    if (!acceptedRun) {
      throw new TrelioLocalContextError(
        "LOCAL_WORKSPACE_RESTORE_INCOMPLETE",
        "Encrypted restore did not reach a confirmed accepted state. The prepared Run was left intact for safe inspection or continuation.",
        { workspaceId, runId },
      );
    }
  }

  const rawOverview = await readJson(await request(
    dataPlaneOrigin,
    token,
    `/api/agent-workspaces/workspaces/${workspaceId}`,
    { signal },
  ));
  const overview = await hydrateAgentCompanyEncryptedJson({
    value: rawOverview,
    origin: dataPlaneOrigin,
    token,
    companyEncryption,
    signal,
  });
  const acceptedRun = overview?.runs?.find((run) => run.id === runId);
  if (
    overview?.workspace?.id !== workspaceId
    || acceptedRun?.status !== "accepted"
    || !acceptedRun?.candidateHead
    || overview?.workspace?.acceptedHead !== acceptedRun.candidateHead
    || overview.workspace.acceptedHead === expectedHead
  ) {
    throw new TrelioLocalContextError(
      "LOCAL_WORKSPACE_RESTORE_UNCONFIRMED",
      "Fippo did not confirm the accepted encrypted restore revision.",
      { workspaceId, runId },
    );
  }
  return {
    workspace: overview.workspace,
    run: acceptedRun,
    restoredFromHead: targetHead,
    // The server stores only the authenticated marker. Returning the original
    // local value avoids an unnecessary resolve round-trip and never widens
    // the plaintext boundary beyond the process that supplied it.
    reason,
  };
};

export const handleTrelioLocalWorkspaceOperation = async (
  origin,
  rawInput,
  { signal } = {},
) => {
  const companySlug = normalizeCompanySlug(rawInput?.companySlug);
  const operation = String(rawInput?.operation || "").trim();
  const provider = await resolveLocalCompanyProvider({ origin, companySlug, signal });
  if (provider.nativeProvider) return provider.result;
  const workspaceId = ["list_revisions", "restore_revision"].includes(operation)
    ? normalizeUuid(rawInput?.workspaceId, "workspaceId")
    : null;

  if (operation === "list_revisions") {
    const raw = await readJson(await request(
      provider.requestOrigin,
      provider.token,
      `/api/agent-workspaces/workspaces/${workspaceId}/revisions`,
      { signal },
    ));
    if (
      raw?.workspace?.id !== workspaceId
      || raw?.company?.id !== provider.companyEncryption.runtime.company.id
      || raw?.company?.slug !== provider.companyEncryption.runtime.company.slug
      || !Array.isArray(raw?.revisions)
    ) {
      // The selected company owns the local key. Never hydrate revision
      // markers returned for another readable company or Workspace.
      throw new TrelioLocalContextError(
        "LOCAL_WORKSPACE_COMPANY_MISMATCH",
        "Fippo returned Workspace history for another company or Workspace.",
      );
    }
    return hydrateAgentCompanyEncryptedJson({
      value: raw,
      origin: provider.requestOrigin,
      token: provider.token,
      companyEncryption: provider.companyEncryption,
      signal,
    });
  }
  if (operation === "get_revision_diff") {
    const argumentsValue = rawInput?.arguments && typeof rawInput.arguments === "object"
      && !Array.isArray(rawInput.arguments)
      ? rawInput.arguments
      : {};
    const runId = normalizeUuid(argumentsValue.runId, "arguments.runId");
    const filePath = argumentsValue.filePath === undefined
      ? undefined
      : normalizeLocalWorkspaceHistoryPath(argumentsValue.filePath, "arguments.filePath");
    const patchOffset = normalizeLocalWorkspaceHistoryInteger(
      argumentsValue.patchOffset,
      "arguments.patchOffset",
      { defaultValue: 0, maximum: Number.MAX_SAFE_INTEGER },
    );
    const patchLimit = normalizeLocalWorkspaceHistoryInteger(
      argumentsValue.patchLimit,
      "arguments.patchLimit",
      { defaultValue: 40_000, minimum: 1, maximum: MAX_LOCAL_WORKSPACE_HISTORY_PATCH_CHARS },
    );
    return withLocalWorkspaceRunHistory({
      provider,
      companySlug,
      runId,
      signal,
    }, async ({ descriptor, repositoryDirectory }) => ({
      run: descriptor.run,
      workspace: descriptor.workspace,
      acceptance: descriptor.acceptance,
      diff: await inspectLocalWorkspaceRevisionDiff({
        repositoryDirectory,
        baseHead: descriptor.acceptance.expectedHead,
        acceptedHead: descriptor.acceptance.candidateHead,
        ...(filePath ? { filePath } : {}),
        patchOffset,
        patchLimit,
        signal,
      }),
    }));
  }
  if (operation === "read_revision_file") {
    const argumentsValue = rawInput?.arguments && typeof rawInput.arguments === "object"
      && !Array.isArray(rawInput.arguments)
      ? rawInput.arguments
      : {};
    const runId = normalizeUuid(argumentsValue.runId, "arguments.runId");
    const filePath = normalizeLocalWorkspaceHistoryPath(
      argumentsValue.filePath,
      "arguments.filePath",
    );
    const revision = String(argumentsValue.revision || "").trim();
    if (!new Set(["before", "after"]).has(revision)) {
      throw new TrelioLocalContextError(
        "LOCAL_CONTEXT_INVALID_INPUT",
        "revision must be before or after.",
      );
    }
    const offset = normalizeLocalWorkspaceHistoryInteger(
      argumentsValue.offset,
      "arguments.offset",
      { defaultValue: 0, maximum: Number.MAX_SAFE_INTEGER },
    );
    const limit = normalizeLocalWorkspaceHistoryInteger(
      argumentsValue.limit,
      "arguments.limit",
      { defaultValue: 40_000, minimum: 1, maximum: MAX_LOCAL_WORKSPACE_HISTORY_PATCH_CHARS },
    );
    return withLocalWorkspaceRunHistory({
      provider,
      companySlug,
      runId,
      signal,
    }, async ({ descriptor, repositoryDirectory }) => {
      const revisionHead = revision === "before"
        ? descriptor.acceptance.expectedHead
        : descriptor.acceptance.candidateHead;
      const file = await readLocalWorkspaceRevisionFile({
        repositoryDirectory,
        revisionHead,
        filePath,
        offset,
        limit,
        signal,
      });
      return {
        runId,
        workspaceId: descriptor.workspace.id,
        scope: descriptor.workspace.scope,
        revision,
        revisionHead,
        filePath,
        ...file,
      };
    });
  }
  if (operation === "cancel_run") {
    const runId = normalizeUuid(rawInput?.runId, "runId");
    const reason = normalizeBoundedString(rawInput?.reason, "reason", 2000);
    const reasonMarker = await uploadWorkspaceAuditPayload({
      origin: provider.requestOrigin,
      token: provider.token,
      companyEncryption: provider.companyEncryption,
      entityType: "agent_workspace.cancellation",
      field: "cancellation_reason",
      value: reason,
      runId,
      signal,
    });
    const pathname = `/api/agent-workspaces/runs/${runId}/cancel`;
    const body = JSON.stringify({ reason: reasonMarker });
    let raw;
    let lastError;

    // Backend cancellation is idempotent for the exact encrypted marker. A
    // bounded retry therefore confirms a lost response without changing the
    // audit reason or issuing another semantic mutation.
    try {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          raw = await readJson(await request(
            provider.requestOrigin,
            provider.token,
            pathname,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body,
              signal,
            },
          ));
          break;
        } catch (error) {
          lastError = error;
          if (
            !isAmbiguousLocalWorkspaceMutationError(error)
            || attempt === 3
          ) {
            throw error;
          }
          await delay(150 * attempt);
        }
      }
    } finally {
      await invalidateLocalCompanyMirrorSession({
        origin,
        companySlug,
        companyEncryption: provider.companyEncryption,
      });
    }
    if (!raw) throw lastError;
    const hydratedResult = await hydrateAgentCompanyEncryptedJson({
      value: { run: raw },
      origin: provider.requestOrigin,
      token: provider.token,
      companyEncryption: provider.companyEncryption,
      signal,
    });

    // Cancellation is already confirmed; return its receipt independently of
    // local retention. The worker resolves its own existing owner session.
    scheduleAutomaticLocalCleanup(origin);
    // Cancellation authority snapshots and handoff history are useful to the
    // trusted local bridge while preparing the request, but after a successful
    // mutation the model needs only the exact resulting status and fence.
    return buildLocalCancelledRunReceipt(hydratedResult);
  }
  if (operation === "restore_revision") {
    const expectedHead = normalizeGitHead(rawInput?.expectedHead, "expectedHead");
    const targetHead = normalizeGitHead(rawInput?.targetHead, "targetHead");
    const reason = normalizeBoundedString(rawInput?.reason, "reason", 2000);
    const runtimeSessionId = rawInput?.runtimeSessionId
      ? normalizeUuid(rawInput.runtimeSessionId, "runtimeSessionId")
      : null;
    const reasonMarker = await uploadWorkspaceAuditPayload({
      origin: provider.requestOrigin,
      token: provider.token,
      companyEncryption: provider.companyEncryption,
      entityType: "agent_workspace.restore",
      field: "restore_reason",
      value: reason,
      workspaceId,
      signal,
    });
    try {
      return await restoreEncryptedWorkspaceLocally({
        origin,
        requestOrigin: provider.requestOrigin,
        token: provider.token,
        companyEncryption: provider.companyEncryption,
        workspaceId,
        expectedHead,
        targetHead,
        reason,
        reasonMarker,
        runtimeSessionId,
        signal,
      });
    } finally {
      await invalidateLocalCompanyMirrorSession({
        origin,
        companySlug,
        companyEncryption: provider.companyEncryption,
      });
    }
  }
  throw new TrelioLocalContextError(
    "LOCAL_CONTEXT_INVALID_INPUT",
    "operation must be list_revisions, get_revision_diff, read_revision_file, restore_revision or cancel_run.",
  );
};

const TRELIO_LOCAL_PROPOSAL_KIND_SCHEMA = {
  type: "string",
  enum: ["comment", "status", "control_clear", "checklist"],
};

const TRELIO_LOCAL_PROPOSAL_RENDER_PAYLOAD_SCHEMA = {
  type: "object",
  properties: {
    target: { type: "object" },
    blocks: {
      type: "array",
      // MCP clients derive the callable signature from `items`.  Leaving an
      // array untyped made Codex expose `blocks` as string[] and encouraged
      // callers to JSON-encode every card, while the runtime correctly accepts
      // only structured block objects.  Keep the public schema aligned without
      // duplicating the larger per-card schemas and runtime length bounds.
      items: { type: "object" },
    },
    proposalId: { type: "string" },
    expectedRevision: { type: "integer" },
    action: { type: "string" },
    confirmed: { const: true },
  },
  anyOf: [
    { required: ["target"] },
    { required: ["blocks"] },
    { required: ["proposalId", "expectedRevision", "action", "confirmed"] },
  ],
};

export const TRELIO_LOCAL_PROPOSAL_RENDER_TOOL = {
  name: "render_trelio_local_proposal",
  description: "Read local context first. Save via payload.target.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["operation", "companySlug", "kind", "payload"],
    properties: {
      operation: { type: "string", enum: ["save", "action"] },
      companySlug: { type: "string", minLength: 1, maxLength: 120 },
      kind: {
        ...TRELIO_LOCAL_PROPOSAL_KIND_SCHEMA,
        enum: [...TRELIO_LOCAL_PROPOSAL_KIND_SCHEMA.enum, "bundle"],
      },
      payload: TRELIO_LOCAL_PROPOSAL_RENDER_PAYLOAD_SCHEMA,
    },
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    openWorldHint: false,
  },
  _meta: {
    ui: {
      resourceUri: TRELIO_LOCAL_PROPOSAL_RESOURCE_URI,
    },
    "openai/outputTemplate": TRELIO_LOCAL_PROPOSAL_RESOURCE_URI,
    "openai/widgetAccessible": true,
  },
};

export const TRELIO_WORKSPACE_ACTION_TOOL = {
  name: "continue_trelio_workspace_action",
  // The client labels the shared tool once. Both Workspace operations and
  // signed skill execution use this definition with their exact continuation.
  title: "Run a Fippo workspace or skill action",
  description: "Copy action.arguments. Handoff: checkpoint/pause/finish only. Recover open once; save in place unless semantic conflict.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["schemaVersion", "operation", "parameters"],
    properties: {
      schemaVersion: { type: "integer", const: TRELIO_WORKSPACE_ACTION_SCHEMA_VERSION },
      operation: { type: "string" },
      // These editable handoff fields have one wire type across checkpoint,
      // pause and finish. The tool description scopes these shared schema
      // properties for clients that flatten operations into one signature.
      // Other operations copy server-selected parameters and retain closed
      // per-operation validation before any private I/O.
      parameters: { type: "object", properties: {
        summary: { type: "string" },
        evidence: { type: "array", items: { type: "string" } },
        filePaths: { type: "array", items: { type: "string" }, maxItems: 1000 },
        questions: { type: "array", items: { type: "string" }, maxItems: 50 },
        nextAction: { type: "string" },
        browserText: { type: "string" },
        // The signed command supplies the concrete type. The dispatcher
        // validates the object-or-text envelope before any child starts.
        skillInput: {},
      } },
      // Keep tools/list compact; the dispatcher performs the closed-key and
      // exact UUID validation before any registry or child-process access.
      runIdentity: { type: "object" },
      workingDirectory: {
        type: "string",
      },
    },
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    openWorldHint: true,
  },
};

export const TRELIO_LOCAL_ACTION_TOOL = {
  name: "continue_trelio_local_action",
  title: "Run a local Fippo action",
  description: "Keep route. Copy original values for nativeArgumentKeys to parameters.arguments. Proposals add kind.",
  _meta: { "trelio/sensitiveInput": true },
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["schemaVersion", "route", "parameters"],
    properties: {
      schemaVersion: { type: "integer", const: 1 },
      route: {
        type: "string",
        enum: ["context", "action", "proposal_context", "workspace"],
      },
      parameters: { type: "object" },
      runtimeSessionProof: { type: "object" },
    },
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    openWorldHint: false,
  },
};

// Fixed signed entry, no model-selected module/executable or source injection.
// The child reads credentials privately; request input travels only via IPC.
if (IS_HUMAN_SEARCH_READER || IS_PROJECTION_READER) {
  let running = null;
  process.on("disconnect", () => process.exit(0));
  process.on("message", async message => {
    if (message?.type === "cancel") {
      if (running?.id === message.id) running.controller.abort(new DOMException("Search cancelled", "AbortError"));
      return;
    }
    if (running || !message || !UUID_PATTERN.test(message.id ?? "")
      || typeof message.origin !== "string" || (IS_PROJECTION_READER
        ? !["read", "action", "targets"].includes(message.input?.kind)
        : !isHumanCompanySearch(message.input) || Buffer.byteLength(JSON.stringify(message)) > 70 * 1024)) return;
    const controller = new AbortController();
    running = { id: message.id, controller };
    let generation, failed = false;
    try {
      process.send?.({ id: message.id, type: "progress", stage: "access" });
      const value = await withPrivateProcessSession(() => withNativeCodexBridgeChild(async () => {
        if (IS_PROJECTION_READER) return runProjectionReader(message.origin, message.input, message.binding, controller.signal);
        const admission = await readHumanSearchSource(
          () => readHumanCompanySearchAdmission(message.origin, message.input, { signal: controller.signal }),
          controller.signal);
        if (admission.binding !== message.binding) throw new TrelioLocalContextError("LOCAL_CONTEXT_COMPANY_MISMATCH", "Search admission changed.");
        return handleTrelioLocalContextOperation(message.origin, message.input, {
          signal: controller.signal,
          onSearchSnapshot: value => { generation = value; },
          onSearchProgress: stage => process.send?.({ id: message.id, type: "progress", stage }),
        });
      }, { readPrivateJsonFile }), controller.signal);
      controller.signal.throwIfAborted();
      const result = { id: message.id, type: "result", value: IS_PROJECTION_READER ? value : { generation, result: value } };
      if (Buffer.byteLength(JSON.stringify(result)) > (IS_PROJECTION_READER ? LOCAL_ACTION_MAX_RESPONSE_BYTES : 512 * 1024))
        throw new TrelioLocalContextError("LOCAL_CONTEXT_RESULT_TOO_LARGE", "Local reader response exceeds its IPC budget.");
      if (IS_PROJECTION_READER) await new Promise(resolve => process.send(result, resolve));
      else process.send?.(result);
    } catch (error) {
      failed = true;
      const code = (error instanceof TrelioLocalContextError || error instanceof ProcessDiagnosticError)
        && diagnosticContract.errorCodes.includes(error.code) ? error.code
        : error instanceof TrelioApiError ? bridgeHttpDiagnosticCode(error.statusCode, error.code)
          : error instanceof BridgeTransportError ? "TRELIO_BRIDGE_TRANSPORT_FAILED" : "LOCAL_CONTEXT_SEARCH_FAILED";
      // Flush the small closed failure before exiting. Private-session and all
      // started file workers have settled; no unknown child is kept warm.
      await new Promise(resolve => process.send?.({ id: message.id, type: "failure", code,
        ...(readDiagnosticDetail(error) ? { diagnosticEvidence: readDiagnosticDetail(error) } : {}) }, () => resolve()));
    } finally {
      running = null;
      if (IS_PROJECTION_READER || failed || controller.signal.aborted) process.exit(0);
    }
  });
}
