import { fippoServiceOrigin } from "./trelio-public-service-diagnostic.mjs";
import contract from "./trelio-agent-diagnostics-contract.json" with { type: "json" };
import { setTimeout as sleep } from "node:timers/promises";
import { readExistingBridgeSessionToken } from "./trelio-workspace.mjs";
import { buildDiagnosticObservation, observationCode, observationCount, addDiagnosticDetail, projectDiagnosticDetail } from "./trelio-diagnostic-observation.mjs";
import { readDiagnosticJournal, acknowledgeDiagnosticJournal, writeDiagnosticJournal } from "./trelio-diagnostic-journal.mjs";

class DeliveryError extends Error {
  constructor(reason, retryable = false, evidence = null, retryAfterMs = 0) {
    super(reason); this.reason = reason; this.retryable = retryable;
    this.evidence = projectDiagnosticDetail(evidence);
    this.retryAfterMs = retryAfterMs;
  }
}
const deliveryDetail = (context, reason, status = 0) => ({ kind: "delivery", stage: context.stage ?? "unknown", reason, httpStatus: status });
const discardBody = async response => { await response.body?.cancel(); };
const rejectHttp = (response, context) => {
  // Both server quota windows are one minute. Only a bounded delta supplied
  // by a 429 can defer a batch. Legacy or malformed responses stay terminal.
  const retryAfter = response.status === 429 ? response.headers?.get("retry-after") : null;
  const seconds = /^[1-9]\d?$/u.test(retryAfter ?? "") ? Number(retryAfter) : 0;
  const retryAfterMs = seconds <= 60 ? seconds * 1000 : 0;
  return new DeliveryError("delivery_rejected", response.status >= 500 || retryAfterMs > 0,
    deliveryDetail(context, "http_rejected", response.status), retryAfterMs);
};
// Compatibility lifecycle: diagnostics-v2-loss-catalog in Trelio's legacy registry.
// Original v2 servers did not advertise loss reasons. This fixed baseline
// keeps additive observation signals from rejecting an otherwise valid batch.
const LEGACY_LOSS_REASONS = ["queue_overflow", "delivery_timeout", "delivery_transport", "delivery_rejected",
  "credential_unavailable", "shutdown", "journal_full", "journal_invalid", "journal_expired", "catalog_mismatch", "unknown_code"];
// Compatibility lifecycle: diagnostics-v2-dimensions in the backend legacy registry.
// Older strict servers do not advertise these vocabularies. Downgrade only
// labels, preserving the SAME frozen UUID and paired outcome counts.
const LEGACY_TOOLS = ["unknown", "continue_trelio_workspace_action", "continue_trelio_local_action", "render_trelio_local_proposal", "diagnose_trelio_installation", "plan_codex_trelio_hook_routing", "apply_codex_trelio_hook_routing", "get_company_private_agent_skill_authoring_contract", "plan_company_private_agent_skill_create", "create_company_private_agent_skill", "plan_company_private_agent_skill_release", "publish_company_private_agent_skill_release", "connect_remote_agent_skill", "doctor_remote_agent_skill", "call_remote_agent_skill_tool", "forget_remote_agent_skill_credential", "runtime_hook"];
const LEGACY_FIELDS = ["unknown", "parameters", "summary", "evidence", "filePaths", "questions", "nextAction", "taskOutcome", "message", "type", "workingDirectory", "runIdentity", "workspaceId", "runId", "schemaVersion", "operation", "tasks", "companySlug", "projectSlug", "taskNumber", "url", "skillId", "releaseId", "arguments", "clientKind", "version", "executable"];
// Compatibility lifecycle for both unadvertised catalogs:
// diagnostics-v2-skill-reasons in the backend legacy registry.
const LEGACY_OPERATIONS = ["unknown", "context", "action", "proposal_context", "workspace", "doctor", "login",
  "inspect", "open", "status", "heartbeat", "context_sync", "context_attach", "context_fetch", "checkpoint",
  "pause", "finish", "submit", "clean", "download_file", "skill_run", "skill_pack", "secret_exec",
  "secret_browser_fill", "secret_set_file", "encryption_setup", "folder_onboarding"];
// The first skill-aware server had a strict, unadvertised catalog. Keep that
// baseline independent of both the growing host catalog and its sort order.
// Sending a new reason to that server would reject the entire paired batch.
const LEGACY_SKILL_REASONS = [
  "REFUSAL_PROTECTED", "REFUSAL_INCOMPLETE", "REFUSAL_EMPTY",
  "REFUSAL_OVERSIZED", "REFUSAL_INVALID_FRAME", "REFUSAL_CODE_MISSING",
  "REFUSAL_CODE_UNREVIEWED", "REFUSAL_AMBIGUOUS", "VISUAL_PROFILE_TOO_LARGE",
  "MANAGED_SEARCH_INVALID_INPUT", "MANAGED_SEARCH_HOST_REQUIRED", "MANAGED_SEARCH_HOST_UPGRADE_REQUIRED",
  "MANAGED_SEARCH_RUNTIME_FAILED", "EDITORS_TARGET_UNVERIFIED", "EDITORS_SPEC_INVALID",
  "EDITORS_UI_UNSUPPORTED", "EDITORS_EXPORT_UNVERIFIED", "EDITORS_HOST_UPGRADE_REQUIRED",
  "EDITORS_ACTION_UNKNOWN", "EDITORS_TARGET_INVALID", "EDITORS_RANGE_INVALID",
  "EDITORS_TARGET_AMBIGUOUS", "EDITORS_RESULT_TOO_LARGE", "EDITORS_RUNTIME_FAILED",
  "YAE_COMMAND_INVALID", "YAE_ACTION_UNKNOWN", "YAE_PERSONAL_ACCOUNT_REQUIRED",
  "YAE_HOST_REQUIRED", "YAE_HOST_UPGRADE_REQUIRED", "YAE_RESULT_INVALID",
  "YAE_BROWSER_REFUSED", "YAE_RUNTIME_FAILED", "CALENDAR_COVERAGE_INCOMPLETE",
  "CALENDAR_COMMAND_INVALID", "CALENDAR_UI_UNSUPPORTED", "CALENDAR_ACCOUNT_MISMATCH",
  "CALENDAR_ZONE_REQUIRES_AGENT", "CALENDAR_UI_UNAVAILABLE", "CALENDAR_CALENDAR_STATE_UNKNOWN",
  "CALENDAR_TARGET_AMBIGUOUS", "CALENDAR_RESULT_UNVERIFIED", "CALENDAR_OUTPUT_LIMIT",
  "CALENDAR_HOST_UPGRADE_REQUIRED", "EMAIL_MONITOR_INVALID_CURSOR", "EMAIL_MONITOR_SCOPE_CHANGED",
  "EMAIL_MONITOR_UIDVALIDITY_CHANGED", "EMAIL_MONITOR_INVALID_RESPONSE", "EMAIL_MONITOR_UNAVAILABLE",
  "EMAIL_REFERENCE_INPUT_INVALID", "EMAIL_REFERENCE_CHANGED", "EMAIL_REFERENCE_UNAVAILABLE",
  "EMAIL_REFERENCE_INCOMPLETE", "EMAIL_ACK_INPUT_INVALID", "EMAIL_ACK_CHANGED",
  "EMAIL_ACK_UNAVAILABLE", "EMAIL_ACK_POLICY_DENIED", "EMAIL_ACK_UNVERIFIED",
  "MAX_UI_UNSUPPORTED", "MAX_MONITOR_GAP", "MAX_CHAT_IDENTITY_UNVERIFIED",
  "MAX_ASSIST_SESSION_UNAVAILABLE", "MAX_MONITOR_SCOPE_CHANGED", "MAX_DOWNLOAD_SOURCE_REJECTED",
  "MAX_SERVICE_HTTP_ERROR", "MAX_REFERENCE_INPUT_INVALID", "MAX_PHOTO_REFERENCE_INVALID",
  "MAX_ASSIST_CONTROL_REJECTED", "TELEGRAM_ASSIST_SESSION_UNAVAILABLE", "TELEGRAM_ASSIST_TARGET_INVALID",
  "TELEGRAM_ASSIST_SESSION_INVALID", "TELEGRAM_ASSIST_CONTROL_REJECTED", "TELEGRAM_ASSIST_DOWNLOAD_REJECTED",
  "TELEGRAM_INVALID_IDENTITY", "TELEGRAM_ASSIST_WORKER_FAILED", "TELEGRAM_WEB_SESSION_UNVERIFIED",
  "TELEGRAM_ASSIST_WORKER_START_FAILED", "TELEGRAM_ASSIST_CONFIG_INVALID", "TELEGRAM_ASSIST_ACTION_NOT_AUTHORIZED",
  "TELEGRAM_ACTION_OUTCOME_UNKNOWN", "TELEGRAM_MONITOR_GAP", "TELEGRAM_REFERENCE_INCOMPLETE",
  "TELEGRAM_ACK_RANGE_INCOMPLETE", "TELEGRAM_REFERENCE_CHANGED", "TELEGRAM_REFERENCE_SCOPE_CHANGED",
  "TELEGRAM_OWNER_REPLY_INPUT_INVALID", "TELEGRAM_ACK_OUTCOME_UNKNOWN", "TELEGRAM_MONITOR_UNAVAILABLE",
  "TELEGRAM_MONITOR_INVALID_INPUT", "TELEGRAM_MONITOR_INVALID_CURSOR", "TELEGRAM_ACK_UNAVAILABLE",
  "TELEGRAM_ACK_INPUT_INVALID", "AUDIO_UV_ARCHIVE_INVALID", "AUDIO_SOURCE_INPUT_INVALID",
  "AUDIO_MODEL_INTEGRITY_FAILED", "AUDIO_DIARIZATION_INTEGRITY_FAILED", "AUDIO_JOB_INVALID",
  "AUDIO_SOURCE_SNAPSHOT_CHANGED", "AUDIO_SOURCE_CHANGED", "AUDIO_PRIVATE_STORAGE_DENIED",
  "AUDIO_JOB_MODEL_MISMATCH", "AUDIO_SETUP_FAILED", "AUDIO_SETUP_START_FAILED",
];
// Compatibility lifecycle: diagnostics-v2-skill-reasons. An older receiver
// advertising "account" only accepts the original pre-dispatch triple. A
// stage alone is insufficient: ACCOUNT_NOT_BOUND also occurs during edits.
const LEGACY_ACCOUNT_REASONS = ["ACCOUNT_SETUP_REQUIRED", "ACCOUNT_SELECTION_REQUIRED", "ACCOUNT_NOT_BOUND"];
const compatibleDetail = (detail, selected, code) => {
  if (detail.kind === "skill_guard" && !selected.skillGuardReasons.has(detail.reason)) return null;
  if (detail.kind === "skill_cancel" && !selected.skillCancelReasons.has(detail.reason)) return null;
  if (detail.kind === "bridge_transport" && !selected.bridgeTransportReasons.has(detail.reason)) return null;
  // A visual-v1 receiver understands the refusal but rejects an extra key.
  // Project a new object so replay against an upgraded receiver retains HTTP.
  if (detail.kind === "visual_http" && !selected.detailKinds.has("visual_http")) {
    detail = { kind: "visual", stage: detail.stage, reason: detail.reason, count: detail.count };
  }
  if (detail.kind === "account" && (!selected.accountStages.has(detail.stage)
    || !selected.accountReasons.has(detail.reason))) return null;
  if (detail.kind === "visual" && code.startsWith("TRELIO_SKILL_RUNTIME_EXIT_") && !selected.detailKinds.has("visual")) {
    return { kind: "process", stage: "skill_run", reason: "unknown", count: detail.count };
  }
  if (detail.kind !== "skill") return detail;
  if (selected.detailKinds.has("skill")) {
    if (selected.skillReasons.has(detail.reason)) return detail;
    if (selected.skillReasons.has("REFUSAL_CODE_UNREVIEWED")) {
      return { ...detail, reason: "REFUSAL_CODE_UNREVIEWED" };
    }
  }
  // A process-only receiver can still retain the observed stage. If even
  // that kind is unsupported the parent outcome survives unchanged.
  return { ...detail, kind: "process", reason: "unknown" };
};

export const createObservationTransport = ({ fetchImpl = fetch, readToken = readExistingBridgeSessionToken } = {}) => {
  let capabilities;
  return async (origin, samples, { signal, context = {} } = {}) => {
    // One credential read for this immutable batch, including network retries.
    // It shares cancellation with its invocation-local Windows worker. A read
    // error is terminal for telemetry; it never initiates OAuth or pairing.
    signal?.throwIfAborted();
    context.stage = "credential"; context.httpStatus = 0;
    let token;
    try { context.token ??= readToken(origin, { signal }); token = await context.token; }
    catch { throw new DeliveryError("credential_unavailable", false, deliveryDetail(context, "credential_read_failed")); }
    signal?.throwIfAborted();
    if (!token) throw new DeliveryError("credential_unavailable", false, deliveryDetail(context, "credential_missing"));
    const headers = { authorization: "Bearer " + token, "content-type": "application/json" };
    if (capabilities?.expires <= Date.now()) capabilities = undefined;
    if (!capabilities) {
      context.stage = "capabilities_headers";
      const response = await fetchImpl(new URL("/api/agent-workspaces/diagnostics/capabilities", fippoServiceOrigin(origin)), {
        method: "GET", headers, redirect: "error", signal,
      });
      if (response.status === 404 || response.status === 405) {
        await discardBody(response); capabilities = { version: 1, expires: Date.now() + 60000 };
      } else if (response.status === 200) {
        context.stage = "capabilities_body";
        // Bound decoding before JSON parsing. A proxy/provider response is not
        // a source of new codes: only the intersection of two closed catalogs.
        const reader = response.body?.getReader();
        if (!reader) throw new DeliveryError("delivery_rejected", false, deliveryDetail(context, "body_missing"));
        const chunks = []; let length = 0;
        try {
          while (true) {
            const { done, value } = await reader.read(); if (done) break;
            length += value.length;
            if (length > 65536) throw new DeliveryError("delivery_rejected", false, deliveryDetail(context, "body_limit"));
            chunks.push(Buffer.from(value));
          }
        } finally { await reader.cancel().catch(() => {}); }
        let data;
        try { data = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new DeliveryError("delivery_rejected", false, deliveryDetail(context, "body_json_invalid")); }
        if (!data || data.schemaVersion !== 2 || !Array.isArray(data.errorCodes) || data.errorCodes.length > 2000
          || !data.errorCodes.includes("DIAGNOSTICS_CODE_UNSUPPORTED")) throw new DeliveryError("delivery_rejected", false, deliveryDetail(context, "capabilities_schema_invalid"));
        if (data.lossReasons !== undefined && (!Array.isArray(data.lossReasons) || data.lossReasons.length > 256)) {
          throw new DeliveryError("delivery_rejected", false, deliveryDetail(context, "loss_catalog_invalid"));
        }
        if (["tools", "operations", "validationFields", "detailEvidenceKinds", "detailSkillReasons",
          "detailAccountStages", "detailAccountReasons", "detailSkillGuardReasons", "detailSkillCancelReasons",
          "detailBridgeTransportReasons"].some(key => data[key] !== undefined &&
          (!Array.isArray(data[key]) || data[key].length > 2000 ||
            ["tools", "operations", "validationFields"].includes(key) && !data[key].includes("unknown") ||
            data[key].some(value => typeof value !== "string")))) {
          throw new DeliveryError("delivery_rejected", false, deliveryDetail(context, "capabilities_schema_invalid"));
        }
        // Require both vocabularies to upgrade. In particular, a partial
        // response must never qualify a catalogue refusal as selection.
        const accountVocabularies = data.detailAccountStages && data.detailAccountReasons;
        capabilities = { version: 2,
          accountStages: new Set(accountVocabularies ? data.detailAccountStages.filter(stage =>
            contract.detailEvidence.accountStages.includes(stage)) : ["account_selection"]),
          accountReasons: new Set(accountVocabularies ? data.detailAccountReasons.filter(reason =>
            contract.detailEvidence.accountReasons.includes(reason)) : LEGACY_ACCOUNT_REASONS),
          tools: new Set((data.tools ?? LEGACY_TOOLS).filter(name => [...contract.localTools, ...contract.nativeTools, "runtime_hook"].includes(name))),
          operations: new Set((data.operations ?? LEGACY_OPERATIONS).filter(name => contract.operations.includes(name))),
          fields: new Set((data.validationFields ?? LEGACY_FIELDS).filter(field => contract.validationFields.includes(field))),
          codes: new Set(data.errorCodes.filter(code => contract.errorCodes.includes(code))),
          losses: new Set((data.lossReasons ?? LEGACY_LOSS_REASONS).filter(reason => contract.lossReasons.includes(reason))),
          // Old detail-v1 servers know only the original four kinds. Negotiate
          // each additive kind before sending it; preserve frozen UUID/counts.
          details: data.detailEvidenceVersion === contract.detailEvidence.version,
          detailKinds: new Set((data.detailEvidenceKinds ?? ["generation", "input", "delivery", "journal"])
            .filter(kind => contract.detailEvidence.kinds.includes(kind))),
          skillReasons: new Set((data.detailSkillReasons ?? LEGACY_SKILL_REASONS)
            .filter(reason => contract.detailEvidence.skillReasons.includes(reason))),
          skillGuardReasons: new Set((data.detailSkillGuardReasons ?? [])
            .filter(reason => contract.detailEvidence.skillGuardReasons.includes(reason))),
          skillCancelReasons: new Set((data.detailSkillCancelReasons ?? [])
            .filter(reason => contract.detailEvidence.skillCancelReasons.includes(reason))),
          bridgeTransportReasons: new Set((data.detailBridgeTransportReasons ?? [])
            .filter(reason => contract.detailEvidence.bridgeTransportReasons.includes(reason))),
          expires: Date.now() + 300000 };
      } else {
        await discardBody(response);
        throw rejectHttp(response, context);
      }
    }
    const selected = capabilities;
    let payload, endpoint;
    if (selected.version === 1) {
      // An explicitly old server gets only the permanent v1 UNKNOWN code.
      // Never post a new code blindly and lose unrelated events in its batch.
      const events = samples.map(sample => ({ id: sample.id, tool: LEGACY_TOOLS.includes(sample.tool) && sample.tool !== "runtime_hook" ? sample.tool : "unknown",
        operation: LEGACY_OPERATIONS.includes(sample.operation) ? sample.operation : "unknown", code: "UNKNOWN",
        pluginVersion: sample.pluginVersion, runtimeVersion: sample.runtimeVersion,
        count: sample.outcomes.filter(row => !["OK", "ROUTED"].includes(row.code)).reduce((sum, row) => sum + row.count, 0),
      })).filter(event => event.count > 0);
      if (!events.length) return { legacy: true };
      payload = { schemaVersion: 1, events }; endpoint = "errors";
    } else {
      payload = { schemaVersion: 2, samples: samples.map(sample => {
        const tool = selected.tools.has(sample.tool) ? sample.tool : "unknown";
        // Hook events have their own stable domain. Only ordinary operations
        // negotiate additive labels such as the dedicated Secret skill route.
        const operation = sample.boundary === "hook" || selected.operations.has(sample.operation) ? sample.operation : "unknown";
        const outcomes = new Map(); let unsupported = 0;
        for (const row of sample.outcomes) {
          const code = ["OK", "ROUTED"].includes(row.code) || selected.codes.has(row.code) ? row.code : "DIAGNOSTICS_CODE_UNSUPPORTED";
          const field = selected.fields.has(row.field) ? row.field : "unknown";
          if (code !== row.code || field !== row.field || tool !== sample.tool || operation !== sample.operation) unsupported += row.count;
          const key = code + ":" + field;
          const prior = outcomes.get(key);
          // Compatibility: diagnostics-v2-detail-evidence in the backend legacy
          // registry. Build a projection; never mutate the frozen sample
          // shared by retries/journal acknowledgement. Old v2 servers receive
          // exactly the original strict schema with the SAME UUID and counts.
          const target = prior ?? { code, field, count: 0 };
          target.count += row.count;
          if (!prior) outcomes.set(key, target);
          if (selected.details && code === row.code) for (const detail of row.details ?? []) {
            const accepted = compatibleDetail(detail, selected, code);
            if (accepted && selected.detailKinds.has(accepted.kind)) addDiagnosticDetail(target, accepted, {
              boundary: sample.boundary, tool, operation, outcomes: [...outcomes.values()], losses: [],
            });
          }
        }
        const losses = new Map();
        for (const row of sample.losses) {
          const reason = selected.losses.has(row.reason) ? row.reason : "catalog_mismatch";
          const target = losses.get(reason) ?? { reason, count: 0 };
          target.count = Math.min(1000000, target.count + row.count); losses.set(reason, target);
          if (selected.details && reason === row.reason) for (const detail of row.details ?? [])
            if (selected.detailKinds.has(detail.kind)) addDiagnosticDetail(target, detail, { outcomes: [...outcomes.values()], losses: [...losses.values()] });
        }
        if (unsupported) {
          const target = losses.get("catalog_mismatch") ?? { reason: "catalog_mismatch", count: 0 };
          target.count = Math.min(1000000, target.count + unsupported); losses.set("catalog_mismatch", target);
        }
        return { ...sample, tool, operation, outcomes: [...outcomes.values()], losses: [...losses.values()] };
      }) }; endpoint = "observations";
    }
    signal?.throwIfAborted();
    context.stage = selected.version === 1 ? "legacy_headers" : "observations_headers"; context.httpStatus = 0;
    const response = await fetchImpl(new URL("/api/agent-workspaces/diagnostics/" + endpoint, fippoServiceOrigin(origin)), {
      method: "POST", headers, redirect: "error", signal, body: JSON.stringify(payload),
    });
    context.stage = selected.version === 1 ? "legacy_body" : "observations_body";
    context.httpStatus = response.status >= 400 ? response.status : 0;
    await discardBody(response);
    if (response.status !== 204) throw rejectHttp(response, context);
    return { legacy: selected.version === 1 };
  };
};

export const createAgentDiagnosticReporter = ({
  origin, environment = process.env, send = createObservationTransport(),
  // Batching and retry intervals are independent of the time allowed for
  // a real credential read and delivery. Closing the host still cancels both.
  delayMs = 5000, retryDelays = [250, 750, 1500], timeoutMs = 30_000,
  journal = origin ? { write: sample => writeDiagnosticJournal(origin, sample), read: () => readDiagnosticJournal(origin), acknowledge: samples => acknowledgeDiagnosticJournal(origin, samples) } : null,
} = {}) => {
  const pending = new Map(), losses = new Map();
  let timer, active, occupied, controller, closed = false;
  let abandonQuotaWait;
  const loss = (reason, count = 1, evidence = null) => {
    if (!contract.lossReasons.includes(reason) || count <= 0) return;
    const row = losses.get(reason) ?? { reason, count: 0 };
    row.count = Math.min(1000000, row.count + count); losses.set(reason, row);
    if (evidence) addDiagnosticDetail(row, { ...evidence, count }, { outcomes: [], losses: [...losses.values()] });
  };
  const restoreLoss = row => {
    loss(row.reason, row.count);
    for (const detail of row.details ?? []) addDiagnosticDetail(losses.get(row.reason), detail, { outcomes: [], losses: [...losses.values()] });
  };
  const schedule = () => {
    if (!closed && !timer && !active && !occupied && pending.size) {
      timer = setTimeout(() => { timer = undefined; void flush(); }, delayMs); timer.unref?.();
    }
  };
  const run = async () => {
    let journalSamples = [];
    if (journal) {
      try { const result = await journal.read(); journalSamples = result.samples.slice(0, 10);
        for (const [reason, count] of Object.entries(result.losses)) loss(reason, count);
        for (const row of result.details ?? []) for (const detail of row.details ?? [])
          if (losses.has(row.reason)) addDiagnosticDetail(losses.get(row.reason), detail, { outcomes: [], losses: [...losses.values()] });
      } catch { loss("journal_invalid", 1, { kind: "journal", stage: "directory", reason: "directory_unavailable", ageBucket: "unknown" }); }
    }
    if (closed || occupied) return;
    const local = [...pending.values()].slice(0, 19 - journalSamples.length);
    for (const sample of local) pending.delete(sample.key);
    const samples = [...journalSamples, ...local.map(({ key, ...sample }) => sample)];
    const carriedLosses = structuredClone([...losses.values()]);
    if (losses.size && samples.length) {
      const health = buildDiagnosticObservation("unknown", {}, null, { boundary: "collector", environment });
      health.losses = [...losses.values()]; losses.clear(); samples.push(health);
    }
    if (!samples.length) return;
    const count = local.reduce((sum, sample) => sum + observationCount(sample), 0);
    const context = {};
    let quotaWaitUsed = false;
    for (let attempt = 0; attempt <= retryDelays.length && !closed; attempt++) {
      controller = new AbortController(); let timeout, settled = false, failed;
      const sending = Promise.resolve().then(() => send(origin, samples, { signal: controller.signal, context }));
      // Retain the occupancy fence until the underlying work really settles.
      // Promise.race alone only ends waiting; it cannot cancel an arbitrary
      // adapter. No later flush/retry may start another credential read then.
      occupied = sending;
      const release = () => { settled = true; if (occupied === sending) occupied = undefined; schedule(); };
      void sending.then(release, release);
      try {
        const result = await Promise.race([sending, new Promise((_, reject) => {
          timeout = setTimeout(() => {
            // Abort listeners may synchronously settle an adapter and change
            // its phase. Capture the observed timeout boundary BEFORE abort.
            const failure = new DeliveryError("delivery_timeout", true,
              deliveryDetail(context, "timeout", context.httpStatus ?? 0));
            controller.abort(); reject(failure);
          }, timeoutMs);
          timeout.unref?.();
        })]);
        if (result?.legacy) loss("catalog_mismatch", samples.reduce((sum, sample) => sum + observationCount(sample), 0));
        if (journalSamples.length) { context.stage = "acknowledgement"; await journal?.acknowledge(journalSamples); }
        return;
      } catch (error) { failed = error; }
      finally { clearTimeout(timeout); }
      const reason = failed instanceof DeliveryError ? failed.reason : "delivery_transport";
      const retryAfterMs = failed instanceof DeliveryError ? failed.retryAfterMs : 0;
      const recordFailure = () => {
        for (const row of carriedLosses) restoreLoss(row);
        if (count) loss(reason, count, failed instanceof DeliveryError && failed.evidence
          ? failed.evidence : deliveryDetail(context, context.stage === "acknowledgement" ? "acknowledgement_failed" : "transport", context.httpStatus ?? 0));
      };
      if (!settled || (failed instanceof DeliveryError && !failed.retryable) || attempt === retryDelays.length
        || closed || (retryAfterMs && quotaWaitUsed)) {
        recordFailure();
        return;
      }
      if (retryAfterMs) {
        // Keep one frozen batch and consume a normal retry slot. New outcomes
        // still enter the pending queue. If the host closes, count the known
        // refusal before the shutdown journal snapshot and cancel the timer.
        quotaWaitUsed = true;
        abandonQuotaWait = recordFailure;
        try {
          await sleep(retryAfterMs, undefined, { ref: false, signal: controller.signal });
        } catch (error) {
          if (!closed) throw error;
          return;
        } finally {
          abandonQuotaWait = undefined;
        }
      } else {
        await sleep(retryDelays[attempt], undefined, { ref: false });
      }
    }
  };
  const flush = () => {
    if (active) return active;
    if (closed || occupied) return Promise.resolve();
    active = run().catch(() => { loss("delivery_transport"); }).finally(() => { active = undefined; schedule(); });
    return active;
  };
  const poll = journal ? setInterval(() => { void flush(); }, 30000) : undefined;
  poll?.unref?.();
  if (journal) { timer = setTimeout(() => { timer = undefined; void flush(); }, delayMs); timer.unref?.(); }
  return {
    record(tool, args, code = "OK", details = {}) {
      if (closed) return;
      const sample = buildDiagnosticObservation(tool, args, code, { environment, field: details.field });
      if (observationCode(code) === "UNKNOWN" && code !== "UNKNOWN") loss("unknown_code");
      const { id, outcomes, losses: ignored, ...dimensions } = sample;
      const key = JSON.stringify(dimensions);
      let previous = pending.get(key);
      if (previous && observationCount(previous) >= 1000) { loss("queue_overflow"); return; }
      if (!previous) {
        if (pending.size >= 128) { loss("queue_overflow"); return; }
        previous = { ...sample, outcomes: [], key }; pending.set(key, previous);
      }
      let row = outcomes[0];
      if (previous.outcomes.length >= 63 && !previous.outcomes.some(item => item.code === row.code && item.field === row.field))
        row = { code: "DIAGNOSTICS_DETAIL_OVERFLOW", field: "unknown", count: 1 };
      const match = previous.outcomes.find(item => item.code === row.code && item.field === row.field);
      if (match) { match.count++; row = match; } else previous.outcomes.push(row);
      const appended = addDiagnosticDetail(row, details.evidence, previous);
      if (appended === false && pending.size < 128) {
        // Rows admit four distinct observations and a sample admits sixteen.
        // A fifth different failure used to increment the exit count without
        // its cause. Move this single occurrence to a fresh UUID before either
        // sample is sent. Repeated causes still aggregate; a full queue keeps
        // the paired count and the existing bounded omission semantics.
        if (match) match.count--;
        else previous.outcomes.pop();
        pending.delete(key);
        previous.key = previous.id;
        pending.set(previous.key, previous);
        const next = { ...sample, key };
        addDiagnosticDetail(next.outcomes[0], details.evidence, next);
        pending.set(key, next);
      }
      schedule();
    },
    flush,
    health() { return { pendingGroups: pending.size, inFlight: Boolean(occupied), losses: Object.fromEntries([...losses].map(([reason, row]) => [reason, row.count])) }; },
    close() {
      closed = true; clearTimeout(timer); clearInterval(poll); controller?.abort();
      abandonQuotaWait?.();
      abandonQuotaWait = undefined;
      loss("shutdown", [...pending.values()].reduce((sum, sample) => sum + observationCount(sample), 0)); pending.clear();
      // Persist only the bounded content-free loss snapshot; shutdown never
      // waits for a token or network. If the OS kills us before this local write,
      // those losses remain unknowable and must not be claimed as measured.
      if (journal?.write && losses.size) {
        const health = buildDiagnosticObservation("unknown", {}, null, { boundary: "collector", environment });
        health.losses = [...losses.values()];
        void Promise.resolve().then(() => journal.write(health)).catch(() => {});
      }
    },
  };
};
