import contract from "./trelio-agent-diagnostics-contract.json" with { type: "json" };
import { projectDiagnosticDetail } from "./trelio-diagnostic-observation.mjs";

// UNKNOWN is the collector fallback, not a meaningful backend cause. Keep the
// previous in-process behavior: a literal UNKNOWN still uses the HTTP bucket.
const knownCodes = new Set(contract.errorCodes.filter(code => code !== "UNKNOWN"));
const exactStatusBuckets = new Map([400, 401, 403, 404, 409, 429]
  .map(status => [status, `TRELIO_BACKEND_HTTP_${status}`]));
const serverFailureBucket = "TRELIO_BACKEND_HTTP_5XX";
const otherFailureBucket = "TRELIO_BACKEND_HTTP_OTHER";
const httpFailureBuckets = new Set([...exactStatusBuckets.values(), serverFailureBucket, otherFailureBucket]);
const isHttpFailure = status => Number.isInteger(status) && status >= 400 && status <= 599;

// The signed pipe accepts exactly the fallback buckets this projector emits.
export const isBridgeHttpFailureBucket = code => httpFailureBuckets.has(code);

// Both execution paths use one reviewed projection. A backend can put private
// text even in a code-shaped field, so only the existing catalog is eligible;
// an unknown domain code falls back to a fixed HTTP bucket, never its message.
export const bridgeHttpDiagnosticCode = (status, backendCode) =>
  knownCodes.has(backendCode) ? backendCode
    : (exactStatusBuckets.get(status)
      ?? (isHttpFailure(status) && status >= 500 ? serverFailureBucket : otherFailureBucket));

// Only called on a result from the authenticated native Trelio connection.
// A successful local continuation is a routing outcome. Check the canonical
// descriptor so a route-shaped domain value cannot enter this bucket.
export const nativeMcpDiagnosticCode = (result, nativeTool) => {
  const code = result?.structuredContent?.code;
  const route = result?.structuredContent?.providerSelection;
  if (route?.automatic === true && route.nativeTool === nativeTool && route.server === "trelio-remote-skills"
    && (code === "MCP_LOCAL_CONTEXT_REQUIRED" && route.provider === "local_company_context"
        && route.tool === "continue_trelio_local_action"
      || code === "MCP_LOCAL_BRIDGE_REQUIRED" && route.provider === "local_agent_workspace_bridge"
        && ["continue_trelio_local_action", "continue_trelio_workspace_action"].includes(route.tool))) {
    return "ROUTED";
  }
  if (result?.isError !== true) return "OK";
  // The native project guard keeps its actionable public response. Its
  // diagnostic category matches the backend even on older deployments.
  if (nativeTool === "get_project_meta" && code === "MCP_PROJECT_METADATA_ACCESS_REQUIRED") return "ACCESS_DENIED";
  const metadataCode = result._meta?.["trelio/diagnosticCode"];
  // Older servers omit this field. Never guess from prose or forward an
  // arbitrary metadata value. Structured codes keep their normal negotiation.
  return code ?? (knownCodes.has(metadataCode) ? metadataCode : "MCP_TOOL_ERROR");
};

// Admission has several independent clocks: proof, runtime, bridge and source
// grant. Preserve only the backend's closed diagnosis, never the session/proof
// envelope. Keeping the projector shared also makes child and in-process errors
// agree without parsing human prose or promoting diagnosis into retry authority.
const runtimeReasons = new Set(["missing", "invalid", "expired", "replayed"]);
const expiredCauses = new Set([
  "proof_age", "proof_clock_skew", "runtime_session_unavailable",
  "runtime_session_ended", "runtime_session_expired", "bridge_session_revoked",
  "bridge_session_expired", "source_grant_revoked", "source_grant_expired",
]);
export const projectRuntimeAdmissionFailure = (backendCode, payload) => {
  if (backendCode !== "TRELIO_RUNTIME_HOOK_REQUIRED" || !runtimeReasons.has(payload?.reason)) return null;
  const expired = payload.reason === "expired";
  return {
    reason: payload.reason,
    ...(expired && expiredCauses.has(payload.expiredCause) ? { expiredCause: payload.expiredCause } : {}),
    ...(expired && Number.isSafeInteger(payload.proofAgeMs) ? { proofAgeMs: payload.proofAgeMs } : {}),
    // False/unknown remains distinct from affirmative pre-dispatch evidence.
    ...(typeof payload.beforeDispatch === "boolean" ? { beforeDispatch: payload.beforeDispatch } : {}),
  };
};

export const runtimeAdmissionRecovery = (runtime, operation) => {
  if (!runtime) return null;
  const reloadSkill = operation === "skill_run" && runtime.reason === "expired"
    && ["runtime_session_ended", "runtime_session_expired"].includes(runtime.expiredCause);
  return {
    requiredAction: reloadSkill ? "reload_agent_skill_in_current_chat" : "diagnose_runtime_admission",
    ...(reloadSkill ? { toolName: "get_agent_skill", sections: ["instructions", "execution"] } : {}),
    diagnosticSkill: "trelio-diagnostics",
    automaticRetry: false,
    // Admission is a completed backend refusal, not evidence that the client's
    // MCP connection or installed plugin is stale. Recovery keeps the chat and
    // existing Run; a new skill declaration must come from a fresh native read.
    pluginToggleRequired: false,
    restartRequired: false,
  };
};

export const buildBridgeHttpErrorFrame = (status, backendCode, message, payload = null, originEvidence = payload?.diagnosticEvidence) => {
  const runtime = status === 409 ? projectRuntimeAdmissionFailure(backendCode, payload) : null;
  const diagnosticEvidence = projectDiagnosticDetail(originEvidence);
  return {
    code: "TRELIO_BRIDGE_HTTP_ERROR",
    // This is the existing bounded local CLI explanation, not telemetry. Never
    // copy the response payload, headers, URL or arbitrary Error properties.
    message,
    details: {
      httpStatus: status,
      ...(knownCodes.has(backendCode) ? { backendCode } : {}),
      ...(runtime ? { runtime } : {}),
      ...((status === 400 && diagnosticEvidence?.kind === "http" || status === 409 && backendCode === "LOCAL_CONTEXT_GENERATION_CHANGED" && diagnosticEvidence?.kind === "generation"
        || isHttpFailure(status) && diagnosticEvidence?.kind === "browser") ? { diagnosticEvidence } : {}),
    },
  };
};

export const parseBridgeHttpDiagnostic = stderr => {
  if (typeof stderr !== "string" || Buffer.byteLength(stderr, "utf8") > 64 * 1024) return null;
  // A provider may emit arbitrary stderr before the bridge fails. Read only
  // the final complete frame, not earlier lookalikes or legacy prose. Old
  // runtimes still fall back to the process category without guessing an HTTP
  // status from human text. Classification never authorizes another request.
  const line = stderr.trimEnd().split("\n").at(-1);
  if (!line.startsWith("Ошибка: {") || Buffer.byteLength(line, "utf8") > 8 * 1024) return null;
  try {
    const payload = JSON.parse(line.slice("Ошибка: ".length));
    const status = payload?.details?.httpStatus;
    const backendCode = payload?.details?.backendCode;
    if (payload?.code !== "TRELIO_BRIDGE_HTTP_ERROR" || !isHttpFailure(status)
      || (backendCode !== undefined && !knownCodes.has(backendCode))) return null;
    const runtime = status === 409 ? projectRuntimeAdmissionFailure(backendCode, payload.details?.runtime) : null;
    const diagnosticEvidence = projectDiagnosticDetail(payload.details?.diagnosticEvidence);
    return { httpStatus: status, failureCode: bridgeHttpDiagnosticCode(status, backendCode),
      ...((status === 400 && diagnosticEvidence?.kind === "http" || status === 409 && backendCode === "LOCAL_CONTEXT_GENERATION_CHANGED" && diagnosticEvidence?.kind === "generation"
        || isHttpFailure(status) && diagnosticEvidence?.kind === "browser") ? { diagnosticEvidence } : {}),
      ...(runtime ? { runtime } : {}) };
  } catch { return null; }
};
