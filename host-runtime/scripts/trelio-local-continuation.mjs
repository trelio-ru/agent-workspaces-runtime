import path from "node:path";
import { TrelioLocalContextError } from "./trelio-local-context-error.mjs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { readCodexTranscript, parseCodexMcpOutput } from "./trelio-instruction-reuse.mjs";
import { CODEX_RUNTIME_LOCAL_NAMESPACE, CODEX_RUNTIME_REMOTE_NAMESPACE, FIPPO_RUNTIME_NAMESPACE } from "./trelio-codex-routing.mjs";
import { MCP_RESULT_PAGE_TOOLS } from "./trelio-agent-response-projection.mjs";

const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const canonical = (value) => JSON.stringify(value, (_key, item) => record(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
const clean = (args) => Object.fromEntries(Object.entries(args).filter(([key]) =>
  !["runtimeSessionProof", "knownInstructionRevisionKey", "knownInstructionLayerKeys", "knownInstructionKey"].includes(key)));
const missing = (input) => Array.isArray(input.parameters?.nativeArgumentKeys)
  && input.parameters.nativeArgumentKeys.some((key) => !Object.hasOwn(input.parameters.arguments ?? {}, key));
// These two serializations were verified against direct MCP call/result rows.
// Unknown clients keep explicit input rather than heuristic journal parsing.
const SUPPORTED_CODEX = new Set(["0.160.0", "0.162.0-alpha.17.2"]);

/** Shared receipt validation for transcript and native in-process adapters.
 * Correlation storage is client-owned, but route/seed/scope invariants are one
 * contract. A ref never authorizes choosing a different source or Workspace.
 */
export const recoverSelectedContinuation = ({ method, original, result, input }) => {
  const selection = result?.providerSelection ?? result?.structuredContent?.providerSelection;
  const envelope = selection?.arguments;
  const code = result?.code ?? result?.structuredContent?.code;
  const checkpoint = code === "MCP_LOCAL_BRIDGE_REQUIRED" && input.route === "workspace" && input.parameters?.operation === "checkpoint_native"
    && method === "checkpoint_agent_workspace_run" && selection?.provider === "local_agent_workspace_bridge";
  if (!(checkpoint || code === "MCP_LOCAL_CONTEXT_REQUIRED" && selection?.provider === "local_company_context") || selection?.automatic !== true
    || selection.server !== "trelio-remote-skills" || selection.tool !== "continue_trelio_local_action"
    || selection.nativeTool !== method || input.parameters?.nativeTool !== method
    || selection.companySlug !== input.parameters?.companySlug || envelope?.schemaVersion !== 1
    || input.schemaVersion !== 1 || envelope.route !== input.route || !record(envelope.parameters)) return null;
  const { arguments: seed, ...route } = envelope.parameters;
  const { arguments: supplied, ...requested } = input.parameters;
  // The result cursor belongs to the local delivery layer. Match the rest
  // of the route and recover the same original native input before reading.
  if (input.route !== "workspace" && MCP_RESULT_PAGE_TOOLS.has(method)) delete requested.responsePage;
  if (!record(seed) || !record(supplied) || canonical(route) !== canonical(requested)) return null;
  const authored = clean(original);
  if (authored.companySlug !== undefined && (typeof authored.companySlug !== "string"
    || authored.companySlug.trim() !== selection.companySlug)) return null;
  if (Array.isArray(authored.companySlugs) && (authored.companySlugs.length !== 1
    || authored.companySlugs[0] !== selection.companySlug)) return null;
  if (!Array.isArray(route.nativeArgumentKeys)
    || Object.keys(authored).some(key => !route.nativeArgumentKeys.includes(key))) return null;
  const recovered = { ...authored, ...seed };
  if (checkpoint && recovered.runId !== route.runIdentity?.runId) return null;
  for (const [key, value] of Object.entries(seed)) {
    if (Object.hasOwn(authored, key) && canonical(value) !== canonical(
      typeof authored[key] === "string" ? authored[key].trim() : authored[key])) return null;
  }
  for (const [key, value] of Object.entries(supplied)) {
    if (canonical(value) !== canonical(recovered[key])) return null;
  }
  return recovered;
};

/** A ref is only correlation, never execution authority or a request cache. */
export const collectLocalContinuationArguments = ({ header, rows, hookInput, input, now = Date.now() }) => {
  if (!(SUPPORTED_CODEX.has(header?.cli_version)
    || header?.cli_version === "0.167.0-alpha.3.2" && hookInput.codex_mcp_version === header.cli_version)
    || header.id !== hookInput.session_id || hookInput.agent_id
    || typeof hookInput.tool_use_id !== "string" || !uuid.test(input.parameters?.nativeCallRef || "")) return null;
  const useMcpNamespaces = typeof hookInput.codex_mcp_version === "string";
  // Same-turn direct transcript recovery accepts the exact local operation
  // from either supported native Codex catalogue, with unchanged correlation.
  const localNamespaces = useMcpNamespaces
    ? [CODEX_RUNTIME_REMOTE_NAMESPACE, CODEX_RUNTIME_LOCAL_NAMESPACE] : ["mcp__trelio_remote_skills"];
  const remoteNamespace = useMcpNamespaces ? CODEX_RUNTIME_REMOTE_NAMESPACE : "mcp__trelio";
  const calls = new Map();
  let candidate = null;
  let candidateNamespace;
  let duplicates = false;
  for (const row of rows) {
    // A continuation cannot borrow a call from another turn or a summary. It
    // must still exist as an actual native call/result pair in this transcript.
    if (["compacted", "turn_context", "session_meta"].includes(row.type)) {
      if (row.type === "session_meta" && (row.payload?.id !== header.id
        || row.payload?.cli_version !== header.cli_version)) return null;
      calls.clear(); candidate = null; duplicates = false; continue;
    }
    if (row.type !== "response_item" || !record(row.payload)) continue;
    const p = row.payload;
    if (p.type === "function_call") {
      let args;
      try { args = JSON.parse(p.arguments); } catch { continue; }
      if (!record(args)) continue;
      if (p.call_id === hookInput.tool_use_id) {
        // An old chat can contain multiple registrations. Require the exact
        // source, provider receipt and local call to use one vocabulary.
        const matched = candidateNamespace === FIPPO_RUNTIME_NAMESPACE
          ? p.namespace === FIPPO_RUNTIME_NAMESPACE && p.name === "continue_fippo_local_action"
          : localNamespaces.includes(p.namespace) && p.name === "continue_trelio_local_action";
        const sameCall = matched && canonical(clean(args)) === canonical(clean(input));
        return sameCall && !duplicates ? candidate : null;
      }
      if ((p.namespace === remoteNamespace || useMcpNamespaces && p.namespace === FIPPO_RUNTIME_NAMESPACE)
          && p.name === input.parameters.nativeTool) {
        calls.set(p.call_id, { args, namespace: p.namespace });
      }
    } else if (p.type === "function_call_output") {
      const source = calls.get(p.call_id);
      const original = source?.args;
      calls.delete(p.call_id);
      if (!original || p.success === false) continue;
      let result = parseCodexMcpOutput(p.output, row.metadata, true, true);
      if (source.namespace === FIPPO_RUNTIME_NAMESPACE) {
        const route = result?.providerSelection;
        if (route?.server !== "fippo-remote-skills" || route.tool !== "continue_fippo_local_action") continue;
        // Only the two display names are different. Seed and scope still
        // pass through the same receipt validation as all other clients.
        result = { ...result, providerSelection: { ...route, server: "trelio-remote-skills", tool: "continue_trelio_local_action" } };
      }
      const selection = result?.providerSelection;
      const envelope = selection?.arguments;
      const age = now - Date.parse(row.timestamp);
      const checkpointRoute = result?.code === "MCP_LOCAL_BRIDGE_REQUIRED"
        && input.route === "workspace" && input.parameters.operation === "checkpoint_native"
        && input.parameters.nativeTool === "checkpoint_agent_workspace_run"
        && selection?.provider === "local_agent_workspace_bridge";
      if (!(checkpointRoute || result?.code === "MCP_LOCAL_CONTEXT_REQUIRED" && selection?.provider === "local_company_context")
        || selection?.automatic !== true || selection.server !== "trelio-remote-skills"
        || selection.tool !== "continue_trelio_local_action" || selection.nativeTool !== input.parameters.nativeTool
        || selection.companySlug !== input.parameters.companySlug || envelope?.schemaVersion !== 1
        || envelope.route !== input.route || !Number.isFinite(age) || age < 0 || age > 15 * 60 * 1000
        || envelope.parameters?.nativeCallRef !== input.parameters.nativeCallRef) continue;
      const recovered = recoverSelectedContinuation({ method: input.parameters.nativeTool,
        original, result, input });
      if (!recovered) return null;
      if (candidate) duplicates = true;
      candidate = recovered;
      candidateNamespace = source.namespace;
    }
  }
  return null;
};

const inspect = (options, signal) => new Promise((resolve) => {
  // Unlike optional instruction reuse, these arguments can be required to
  // dispatch the call. Allow a cold worker and a full bounded transcript read.
  // The AbortSignal stays in the parent, outside structured-cloned input.
  const worker = new Worker(new URL(import.meta.url), { workerData: { kind: "local-continuation", options },
    stdout: true, stderr: true, env: {}, execArgv: [] });
  let finished = false;
  const cancel = () => finish();
  const finish = (result = null) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    void worker.terminate();
    resolve(result);
  };
  const timer = setTimeout(finish, 30_000);
  signal?.addEventListener("abort", cancel, { once: true });
  worker.once("message", finish); worker.once("error", () => finish()); worker.once("exit", () => finish());
});

export const recoverLocalContinuationArguments = async ({ hookInput, input, readTranscript, signal }) => {
  if (!missing(input)) return input;
  // Unsupported clients preserve explicit argument transport. They never read
  // another client's journal or create a plaintext fallback/cache.
  if (!uuid.test(input.parameters?.nativeCallRef || "") || !path.isAbsolute(hookInput.transcript_path || "")
    || hookInput.agent_id || hookInput.effort || process.env.CLAUDE_CODE_ENTRYPOINT) return input;
  signal?.throwIfAborted();
  let recovered;
  try {
    if (readTranscript) {
      const snapshot = await readTranscript(hookInput.transcript_path);
      recovered = snapshot && collectLocalContinuationArguments({ ...snapshot, hookInput, input });
    } else recovered = await inspect({ hookInput, input }, signal);
  } catch {
    signal?.throwIfAborted();
    return input;
  }
  // Never return a newly reconstructed action after the hook was cancelled.
  signal?.throwIfAborted();
  if (!record(recovered)) return input;
  const { nativeCallRef: _ref, nativeArgumentKeys: _keys, ...parameters } = input.parameters;
  return { ...input, parameters: { ...parameters, arguments: recovered } };
};

export const validateLocalContinuationArguments = (input) => {
  const parameters = input.parameters;
  if (parameters?.nativeArgumentKeys !== undefined && (!Array.isArray(parameters.nativeArgumentKeys)
    || parameters.nativeArgumentKeys.length > 64 || parameters.nativeArgumentKeys.some((key) =>
      typeof key !== "string" || !/^[a-zA-Z][a-zA-Z0-9_]{0,127}$/u.test(key)))) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Invalid local continuation descriptor.");
  }
  if (missing(input)) throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT",
    "The original local request is unavailable. Keep the selected route and fill parameters.arguments from the original call for all nativeArgumentKeys. No local action was dispatched.");
  if (parameters?.arguments?.companySlug !== undefined && parameters.arguments.companySlug !== parameters.companySlug) {
    throw new TrelioLocalContextError("LOCAL_CONTEXT_INVALID_INPUT", "Local continuation company does not match its native request.");
  }
};

if (!isMainThread && workerData?.kind === "local-continuation") {
  try {
    const options = workerData.options;
    const snapshot = await readCodexTranscript(options.hookInput.transcript_path);
    parentPort.postMessage(snapshot ? collectLocalContinuationArguments({ ...options, ...snapshot }) : null);
  } catch { parentPort.postMessage(null); }
}
