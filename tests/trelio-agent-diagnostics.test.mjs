import { nativeMcpDiagnosticCode, parseBridgeHttpDiagnostic } from "../host-runtime/scripts/trelio-bridge-http-diagnostics.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { visualMcpResult } from "../host-runtime/scripts/trelio-visual-result.mjs";
import { setImmediate as nextTurn } from "node:timers/promises";
import {randomUUID} from 'node:crypto';
import { buildAgentDiagnosticEvent, createAgentDiagnosticReporter, sendAgentDiagnosticBatch } from "../host-runtime/scripts/trelio-agent-diagnostics.mjs";
import { handleLocalMcpMessage } from "../host-runtime/scripts/trelio-remote-mcp.mjs";
import { workspaceProcessEvidence, TrelioLocalContextError, buildStableCompanyMirror, buildTrelioWorkspaceActionInvocation,
  executeTrelioWorkspaceActionOperation } from "../host-runtime/scripts/trelio-local-context.mjs";
import { ProcessDiagnosticError, processDiagnosticEvidence, PROCESS_DIAGNOSTIC_CODES, parseProcessDiagnostic, skillRuntimeExitError, skillSetupExitError } from "../host-runtime/scripts/trelio-process-diagnostics.mjs";
import { formatBridgeCommandError, runMaterializedAgentSkill, withBrowserFailureStage, withWorkspaceExecutionProfile } from "../host-runtime/scripts/trelio-workspace.mjs";
import { ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT, ACCOUNT_DIAGNOSTIC_BRIDGE_EXIT, bridgeAccountEvidence,
  SkillAccountCommandError, SkillAccountImportError, SkillAccountError, SkillAccountSelectionError } from "../host-runtime/scripts/trelio-skill-accounts.mjs";
import { formatRuntimeHookFailure } from "../host-runtime/scripts/trelio-runtime-session.mjs";

test('protected Telegram setup retains only a reviewed code and bounded wait across the actual bridge frame', () => {
  const payload = {ok:false,code:'TELEGRAM_PASSWORD_INVALID',error:'PRIVATE_FACTOR',
    details:{diagnostic:{retryAfterSeconds:17,category:'PRIVATE_CATEGORY'},path:'PRIVATE_PATH'},nextAction:{url:'PRIVATE_URL'}};
  const project = (value, options={}) => skillSetupExitError(2,{skillId:'telegram-mtproto',stderr:JSON.stringify(value),...options});
  const error = project(payload);
  const parsed = parseProcessDiagnostic('Ошибка: '+formatBridgeCommandError(error));
  assert.deepEqual(parsed,{failureCode:'TRELIO_SKILL_RUNTIME_EXIT_2',operation:'skill_run',exitCode:2,
    providerCode:'TELEGRAM_PASSWORD_INVALID'});
  assert.equal(project({...payload,code:'TELEGRAM_RATE_LIMITED'}).details.retryAfterSeconds,17);
  assert.doesNotMatch(formatBridgeCommandError(error),/PRIVATE/);
  assert.equal(buildAgentDiagnosticEvent('continue_trelio_workspace_action',{operation:'skill_run'},error.diagnosticCode).code,'TRELIO_SKILL_RUNTIME_EXIT_2');
  for(const code of ['TELEGRAM_CODE_INVALID','TELEGRAM_CODE_EXPIRED','TELEGRAM_PHONE_BANNED',
    'TELEGRAM_PHONE_INVALID','TELEGRAM_QR_EXPIRED','TELEGRAM_RATE_LIMITED','TELEGRAM_PASSWORD_CHECK_EXPIRED',
    'TELEGRAM_APP_INVALID','TELEGRAM_SERVICE_UNAVAILABLE','TELEGRAM_SESSION_UNAVAILABLE','TELEGRAM_LOGIN_CANCELLED',
    'TELEGRAM_CODE_UNAVAILABLE','TELEGRAM_LOGIN_METHOD_UNAVAILABLE','TELEGRAM_APP_UPDATE_REQUIRED']){
    assert.equal(project({...payload,code}).details.providerCode,code);
  }
  for(const value of [{...payload,code:['TELEGRAM_PASSWORD_INVALID']},{...payload,code:'TELEGRAM_PASSWORD_INVALID_PRIVATE'},
    {...payload,ok:true},null,[],{error:'PASSWORD_HASH_INVALID'}])assert.equal(project(value).details.providerCode,undefined);
  for(const stderr of ['PRIVATE_TRACEBACK',Buffer.from([0xff]),'x'.repeat(65537)]){
    assert.equal(project(payload,{stderr}).details.providerCode,undefined);
  }
  assert.equal(project(payload,{skillId:'email-imap-smtp'}).details.providerCode,undefined);
  for(const seconds of [-1,true,'17',Number.MAX_SAFE_INTEGER]){
    assert.equal(project({...payload,code:'TELEGRAM_RATE_LIMITED',details:{diagnostic:{retryAfterSeconds:seconds}}}).details.retryAfterSeconds,undefined);
  }
});

test("every process category and local recovery code is admitted by the closed telemetry catalog", () => {
  for (const code of [...PROCESS_DIAGNOSTIC_CODES, "TRELIO_WORKSPACE_LOCAL_RECOVERY_REQUIRED"]) {
    assert.equal(buildAgentDiagnosticEvent("continue_trelio_workspace_action", {}, code).code, code);
  }
});

test("ordinary exact Telegram read forwards a complete closed refusal and drops raw stderr", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-exact-read-diagnostic-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const child = path.join(directory, "main.mjs");
  const artifact = { skillId: "telegram-mtproto", runtimeVersion: "0.0.0",
    parsedPackage: { entrypoint: { path: "main.mjs", interpreter: "node" }, capabilities: [] } };
  const run = (runtimeArguments) => runMaterializedAgentSkill({ artifact, runtimeDirectory: directory,
    runtimeArguments, executionContext: { skillId: artifact.skillId, companyId: randomUUID(), releaseId: randomUUID() } });
  const payload = { ok: false, code: "TELEGRAM_EXACT_READ_UNAVAILABLE", error: "PRIVATE_ERROR",
    details: { diagnostic: { category: "unknown", stage: "message_lookup", nextStep: "PRIVATE_STEP",
      automaticRetry: true, chatId: "PRIVATE_CHAT" } } };
  const write = (stderr, exit = 2) => fs.writeFile(child,
    `process.stderr.write(${JSON.stringify(stderr)}, () => { process.exitCode = ${exit}; });`);
  for (const [category, stage, nextStep] of [
    ["unknown", "message_lookup", "verify_original_link_and_chat_access"],
    ["reference_mismatch", "reference_validation", "verify_native_message_mapping"],
  ]) {
    Object.assign(payload.details.diagnostic, { category, stage });
    await write(JSON.stringify(payload));
    await assert.rejects(run(["read", "--chat", "fixture", "--message-id", "1"]), error => {
      const frame = formatBridgeCommandError(error);
      assert.doesNotMatch(frame, /PRIVATE/u);
      assert.deepEqual(parseProcessDiagnostic("Ошибка: " + frame), {
        failureCode: "TRELIO_SKILL_RUNTIME_EXIT_2", operation: "skill_run", exitCode: 2,
        providerCode: "TELEGRAM_EXACT_READ_UNAVAILABLE",
        diagnostic: { category, stage, nextStep, automaticRetry: false },
      });
      const evidence = projectDiagnosticDetail(processDiagnosticEvidence(parseProcessDiagnostic("Ошибка: " + frame)));
      assert.equal(evidence.reason, category === "unknown" ? payload.code : "TELEGRAM_EXACT_REFERENCE_MISMATCH");
      return true;
    });
  }
  // A refusal before message lookup has no lookup diagnostic of its own.
  await write(JSON.stringify({ok: false, code: "TELEGRAM_SESSION_UNAVAILABLE", error: "PRIVATE"}));
  await assert.rejects(run(["read", "--link=https://example.test"]), error => {
    const frame = formatBridgeCommandError(error);
    assert.doesNotMatch(frame, /PRIVATE/u);
    assert.deepEqual(parseProcessDiagnostic("Ошибка: " + frame), {
      failureCode: "TRELIO_SKILL_RUNTIME_EXIT_2", operation: "skill_run", exitCode: 2,
      providerCode: "TELEGRAM_SESSION_UNAVAILABLE",
    });
    return true;
  });
  const portableCode = "SKILL_ARGUMENTS_INVALID";
  await write(JSON.stringify({ ok: false, code: portableCode, diagnostic: skillDiagnostic(portableCode), error: "PRIVATE" }));
  await assert.rejects(run(["read", "--link=https://example.test"]), error => {
    const frame = formatBridgeCommandError(error);
    assert.doesNotMatch(frame, /PRIVATE/u);
    assert.deepEqual(processDiagnosticEvidence(parseProcessDiagnostic("Ошибка: " + frame)),
      { kind: "skill", stage: "skill_run", reason: portableCode });
    return true;
  });
  for (const code of ["SKILL_DEPENDENCY_MISSING", "SKILL_HOST_CONTEXT_INVALID", "SKILL_AUTHENTICATION_REQUIRED",
    "TELEGRAM_ACCOUNT_REMOVED", "TELEGRAM_CHAT_RESOLUTION_FAILED"]) {
    const exit = code.startsWith("SKILL_") ? 1 : 2;
    await write(JSON.stringify({ ok: false, code, error: "PRIVATE", diagnostic: skillDiagnostic(code) }), exit);
    await assert.rejects(run(["read", "--link=https://example.test"]), error => {
      assert.equal(error.diagnosticCode, "TRELIO_SKILL_RUNTIME_EXIT_" + exit);
      const frame = formatBridgeCommandError(error);
      assert.doesNotMatch(frame, /PRIVATE/u);
      assert.equal(projectDiagnosticDetail(processDiagnosticEvidence(parseProcessDiagnostic("Ошибка: " + frame))).reason, code);
      return true;
    });
  }
  for (const stderr of [JSON.stringify({ ...payload, ok: true }),
    JSON.stringify({ ok: false, code: portableCode }),
    JSON.stringify({ ok: false, code: portableCode, diagnostic: skillDiagnostic("SKILL_REQUEST_TIMEOUT") }),
    JSON.stringify(payload).slice(0, -1), "x".repeat(65537),
    JSON.stringify({ ...payload, details: { diagnostic: { category: "reference_mismatch", stage: "message_lookup" } } })]) {
    await write(stderr);
    await assert.rejects(run(["read", "--link=https://example.test"]), error =>
      error.code === "TRELIO_SKILL_RUNTIME_EXIT_2" && !error.details.providerCode);
  }
});

test("bridge diagnostic frame preserves inner exits and filters arbitrary fields and earlier provider frames", () => {
  for (const exitCode of [1, 2, 3, 4, 5, 6, 7, 3221225781]) {
    const error = skillRuntimeExitError(exitCode);
    const frame = "Ошибка: " + formatBridgeCommandError(error);
    const parsed = parseProcessDiagnostic("PRIVATE_CANARY\n" + frame + "\n");
    assert.equal(parsed.exitCode, exitCode);
    assert.equal(parsed.failureCode, exitCode <= 6 ? `TRELIO_SKILL_RUNTIME_EXIT_${exitCode}` : "TRELIO_SKILL_RUNTIME_EXIT_OTHER");
    assert.equal(parseProcessDiagnostic(frame + "\nОшибка: legacy failure\n"), null);
    assert.equal(parseProcessDiagnostic("x".repeat(65536) + frame), null);
  }
  const payload = { code: "TRELIO_RUNTIME_HOOK_FAILED", message: "PRIVATE_CANARY", details: {
    failureCode: "TRELIO_WINDOWS_PRIVATE_ACL_FAILED", operation: "windows_acl.dacl_verify",
    hookStage: "PRIVATE_CANARY", causeCode: "PRIVATE_CANARY", exitCode: "PRIVATE_CANARY", signal: "PRIVATE_CANARY",
    token: "PRIVATE_CANARY", path: "PRIVATE_CANARY",
  } };
  assert.deepEqual(parseProcessDiagnostic("Ошибка: " + JSON.stringify(payload)), {
    failureCode: "TRELIO_WINDOWS_PRIVATE_ACL_FAILED", operation: "windows_acl.dacl_verify",
  });
  payload.code = "PRIVATE_CANARY";
  assert.equal(parseProcessDiagnostic("Ошибка: " + JSON.stringify(payload)), null);
});

test("dispatcher retains Windows helper public ABI while reporting the exact fixed category", async () => {
  const reports = [];
  const error = new ProcessDiagnosticError("TRELIO_WINDOWS_PRIVATE_PROCESS_START_FAILED", "Не удалось запустить helper.",
    { hookStage: "bridge_credentials", operation: "windows_dpapi.worker_startup", causeCode: "ENOENT", token: "PRIVATE_CANARY" });
  const request = { jsonrpc: "2.0", id: 1, method: "tools/call", params: {
    name: "continue_trelio_workspace_action", arguments: { schemaVersion: 1, operation: "open", parameters: {} },
  } };
  const result = await handleLocalMcpMessage(request, {
    callTool: async () => { throw error; }, recordDiagnostic: (...args) => reports.push(buildAgentDiagnosticEvent(...args)),
  });
  assert.match(JSON.stringify(result.result), /TRELIO_RUNTIME_HOOK_FAILED/u);
  assert.equal(reports[0].code, "TRELIO_WINDOWS_PRIVATE_PROCESS_START_FAILED");
  assert.doesNotMatch(JSON.stringify(result) + JSON.stringify(reports), /PRIVATE_CANARY/u);
  const hookReason = formatRuntimeHookFailure(error);
  assert.match(hookReason, /TRELIO_WINDOWS_PRIVATE_PROCESS_START_FAILED/u);
  assert.match(hookReason, /windows_dpapi.worker_startup/u);
  assert.doesNotMatch(hookReason, /PRIVATE_CANARY/u);
});
test("unresponsive telemetry is bounded and closing the reporter never waits for it", async () => {
  let attempts = 0;
  const reporter = createAgentDiagnosticReporter({
    delayMs: 60000, timeoutMs: 5, retryDelays: [0, 0, 0],
    send: () => { attempts++; return new Promise(() => {}); },
  });
  const keepAlive = setInterval(() => {}, 1000);
  try {
    reporter.record("continue_trelio_workspace_action", { operation: "skill_run" }, "UNKNOWN");
    await reporter.flush();
    assert.equal(attempts, 1);
    reporter.close();
    reporter.record("continue_trelio_workspace_action", {}, "UNKNOWN");
    await reporter.flush();
    assert.equal(attempts, 1);
  } finally { reporter.close(); clearInterval(keepAlive); }
});

test("unknown fields and values cannot become telemetry content", () => {
  const secret = "PRIVATE /Users/person/file";
  const event = buildAgentDiagnosticEvent(secret, { operation: secret, args: [secret] }, secret, {
    TRELIO_PLUGIN_VERSION: secret, TRELIO_HOST_RUNTIME_VERSION: secret,
  });
  assert.equal(JSON.stringify(event).includes(secret), false);
  assert.deepEqual({ ...event, id: null }, {
    id: null, tool: "unknown", operation: "unknown", code: "UNKNOWN",
    pluginVersion: "0.0.0", runtimeVersion: "0.0.0", count: 1,
  });
});
test("duplicates coalesce; ambiguous retries reuse frozen IDs and never grow their count", async () => {
  const batches = [];
  const reporter = createAgentDiagnosticReporter({
    delayMs: 60000, retryDelays: [0, 0, 0],
    send: async (_origin, batch) => {
      batches.push(structuredClone(batch));
      if (batches.length === 1) {
        reporter.record("continue_trelio_workspace_action", { operation: "skill_run" }, "TRELIO_WORKSPACE_ACTION_INVALID_INPUT");
        throw new Error("lost response");
      }
    },
  });
  // Keep the test loop alive while deliberately unref'ed retry timers run.
  const keepAlive = setInterval(() => {}, 1000);
  try {
    for (let i = 0; i < 4; i++) reporter.record("continue_trelio_workspace_action", { operation: "skill_run" }, "TRELIO_WORKSPACE_ACTION_INVALID_INPUT");
    await reporter.flush();
    assert.deepEqual(batches[0], batches[1]);
    assert.equal(batches[0][0].outcomes[0].count, 4);
    await reporter.flush();
    assert.equal(batches[2][0].outcomes[0].count, 1);
    assert.notEqual(batches[2][0].id, batches[0][0].id);
  } finally { reporter.close(); clearInterval(keepAlive); }
});
test("missing session never requests login; old/rejected endpoint is terminal; 5xx can retry", async () => {
  let requests = 0;
  await sendAgentDiagnosticBatch("https://example.invalid", [], {
    readToken: async () => null, fetchImpl: async () => { requests++; },
  });
  assert.equal(requests, 0);
  for (const status of [401, 403, 404, 429, 204]) {
    await sendAgentDiagnosticBatch("https://example.invalid", [], {
      readToken: async () => "synthetic-token",
      fetchImpl: async (url, options) => {
        requests++; assert.equal(url.pathname, "/api/agent-workspaces/diagnostics/errors");
        assert.equal(options.redirect, "error");
        return { status };
      },
    });
  }
  await assert.rejects(sendAgentDiagnosticBatch("https://example.invalid", [], {
    readToken: async () => "synthetic-token", fetchImpl: async () => ({ status: 503 }),
  }));
});
test("host reports local validation errors without changing the actual MCP result", async () => {
  const reports = [];
  const request = { jsonrpc: "2.0", id: 1, method: "tools/call", params: {
    name: "continue_trelio_workspace_action",
    arguments: { schemaVersion: 1, operation: "skill_run", parameters: {}, workingDirectory: "/private/canary" },
  } };
  const response = await handleLocalMcpMessage(request, { recordDiagnostic: (...args) => {
    reports.push(buildAgentDiagnosticEvent(...args));
  } });
  assert.equal(response.result.isError, true);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].code, "TRELIO_WORKSPACE_INPUT_INVALID_VALUE");
  assert.equal(reports[0].operation, "skill_run");
  assert.equal(JSON.stringify(reports).includes("/private/canary"), false);
  const again = await handleLocalMcpMessage(request, { recordDiagnostic: () => { throw new Error("telemetry failed"); } });
  assert.deepEqual(again, response);
});

test("dispatcher uses the fixed child category while preserving local recovery and ignoring returned provider errors", async () => {
  const reports = [];
  const request = { jsonrpc: "2.0", id: 1, method: "tools/call", params: {
    name: "continue_trelio_workspace_action",
    arguments: { schemaVersion: 1, operation: "skill_run", parameters: {} },
  } };
  const error = new TrelioLocalContextError("TRELIO_WORKSPACE_ACTION_FAILED", "PRIVATE_CANARY", {
    stdout: "PRIVATE_CANARY", failureCode: "MAX_ASSIST_SNAPSHOT_STALE",
  });
  error.diagnosticCode = "MAX_ASSIST_SNAPSHOT_STALE";
  const recordDiagnostic = (...args) => reports.push(buildAgentDiagnosticEvent(...args));
  const result = await handleLocalMcpMessage(request, {
    callTool: async () => { throw error; }, recordDiagnostic,
  });
  assert.equal(result.result.isError, true);
  assert.match(JSON.stringify(result.result), /TRELIO_WORKSPACE_ACTION_FAILED/u);
  assert.match(JSON.stringify(result.result), /PRIVATE_CANARY/u);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].code, "MAX_ASSIST_SNAPSHOT_STALE");
  assert.equal(JSON.stringify(reports).includes("PRIVATE_CANARY"), false);
  const providerResult = { isError: true, content: [{ type: "text", text: "PRIVATE_CANARY" }] };
  const returned = await handleLocalMcpMessage(request, {
    callTool: async () => providerResult, recordDiagnostic,
  });
  assert.deepEqual(returned.result, providerResult);
  assert.equal(reports.length, 2);
  assert.equal(reports[1].code, "REMOTE_MCP_PROVIDER_ERROR");
});

// Regression for the observed amplification bug: timeout must not start four
// parallel protected-store reads, and a late read must never initiate HTTP.
import { createObservationTransport } from "../host-runtime/scripts/trelio-diagnostic-reporter.mjs";
import { addDiagnosticDetail, buildDiagnosticObservation, isCompleteSkillDiagnostic, isDiagnosticObservation, projectDiagnosticDetail, rememberDiagnosticDetail, readDiagnosticDetail } from "../host-runtime/scripts/trelio-diagnostic-observation.mjs";
import { writeDiagnosticJournal, readDiagnosticJournal, acknowledgeDiagnosticJournal } from "../host-runtime/scripts/trelio-diagnostic-journal.mjs";
import { recordRuntimeHookDiagnostic } from "../host-runtime/scripts/trelio-runtime-session.mjs";
import { TrelioApiError } from "../host-runtime/scripts/trelio-workspace.mjs";
import contract from "../host-runtime/scripts/trelio-agent-diagnostics-contract.json" with { type: "json" };
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test("permanent removal distinguishes the two native methods without exposing file arguments", () => {
  // Diagnostic observations can survive in the retry journal. Keep only
  // the reviewed method name even if the operation is refused before HTTP.
  const input = { filePath: "private-fixture.zip", expectedHead: "ab".repeat(20), attachmentId: "fixture-item" };
  for (const tool of ["purge_workspace_file", "purge_deleted_attachment"]) {
    const sample = buildDiagnosticObservation(tool, input, "MCP_ARGUMENT_SCHEMA_INVALID");
    assert.equal(sample.tool, tool);
    assert.equal(isDiagnosticObservation(sample), true);
    for (const value of Object.values(input)) assert.equal(JSON.stringify(sample).includes(value), false);
  }
  assert.equal(buildDiagnosticObservation("purge_unknown_file", input).tool, "unknown");
});

test("late credential read is single-flight and cannot fetch after timeout or shutdown", async () => {
  let reads = 0, requests = 0, release;
  const transport = createObservationTransport({ readToken: async () => { reads++; return new Promise(resolve => { release = resolve; }); },
    fetchImpl: async () => { requests++; throw Error("must not fetch"); } });
  const reporter = createAgentDiagnosticReporter({ origin: "https://fixture.invalid", journal: null,
    send: transport, timeoutMs: 5, delayMs: 60000, retryDelays: [0, 0, 0] });
  const keepAlive = setInterval(() => {}, 1000);
  try {
    reporter.record("continue_trelio_workspace_action", {operation: "open"}, "UNKNOWN");
    await reporter.flush();
    for (let i = 0; i < 3; i++) await reporter.flush();
    assert.equal(reads, 1); assert.equal(reporter.health().inFlight, true);
    release("synthetic"); await sleep(20);
    assert.equal(requests, 0); assert.equal(reporter.health().inFlight, false);
    assert.equal(reporter.health().losses.delivery_timeout, 1);
  } finally { reporter.close(); clearInterval(keepAlive); }
});
test("one credential read and exact immutable paired samples across three network retries", async () => {
  let reads = 0, posts = 0; const bodies = [];
  const transport = createObservationTransport({ readToken: async () => { reads++; return "synthetic"; },
    fetchImpl: async (url, options) => {
      if (url.pathname.endsWith("capabilities")) return new Response(JSON.stringify({schemaVersion: 2, errorCodes: contract.errorCodes}));
      posts++; bodies.push(options.body);
      return new Response(null, {status: posts < 4 ? 503 : 204});
    } });
  const reporter = createAgentDiagnosticReporter({ origin: "https://fixture.invalid", journal: null,
    send: transport, delayMs: 60000, retryDelays: [0, 0, 0] });
  const keepAlive = setInterval(() => {}, 1000);
  try {
    reporter.record("continue_trelio_workspace_action", {operation: "open"});
    reporter.record("continue_trelio_workspace_action", {operation: "open"}, "UNKNOWN");
    await reporter.flush();
    assert.equal(reads, 1); assert.equal(posts, 4); assert.equal(new Set(bodies).size, 1);
    assert.deepEqual(JSON.parse(bodies[0]).samples[0].outcomes.map(r => [r.code,r.count]), [["OK",1],["UNKNOWN",1]]);
  } finally { reporter.close(); clearInterval(keepAlive); }
});
test("catalog negotiation downgrades unknown codes without dropping the batch or its denominator", async () => {
  let body;
  const transport = createObservationTransport({ readToken: async () => "synthetic", fetchImpl: async (url, options) => {
    if (url.pathname.endsWith("capabilities")) return new Response(JSON.stringify({ schemaVersion: 2, errorCodes: ["UNKNOWN", "DIAGNOSTICS_CODE_UNSUPPORTED"] }));
    body = JSON.parse(options.body); return new Response(null, {status: 204});
  } });
  const sample = buildDiagnosticObservation("continue_trelio_workspace_action", {operation: "open"}, "TRELIO_WINDOWS_PRIVATE_ACL_FAILED");
  sample.outcomes.push({code: "OK",field:"unknown",count:9});
  await transport("https://fixture.invalid", [sample]);
  assert.deepEqual(body.samples[0].outcomes.map(r=>r.code), ["DIAGNOSTICS_CODE_UNSUPPORTED","OK"]);
  assert.deepEqual(body.samples[0].losses, [{reason:"catalog_mismatch",count:1}]);
  assert.equal(isDiagnosticObservation(body.samples[0]),true);
});
test("missing effort is a data-loss signal alongside success and safely negotiates older servers", async () => {
  for (const advertised of [true, false]) {
    let body;
    const transport = createObservationTransport({ readToken: async () => "synthetic", fetchImpl: async (url, options) => {
      if (url.pathname.endsWith("capabilities")) return new Response(JSON.stringify({ schemaVersion: 2,
        errorCodes: contract.errorCodes, ...(advertised ? { lossReasons: contract.lossReasons } : {}) }));
      body = JSON.parse(options.body); return new Response(null, { status: 204 });
    } });
    const sample = buildDiagnosticObservation("runtime_hook", { operation: "PreToolUse" }, "OK", { boundary: "hook" });
    sample.losses = [{ reason: "effort_observation_unavailable", count: 1 }];
    await transport("https://fixture.invalid", [sample]);
    assert.deepEqual(body.samples[0].outcomes, [{ code: "OK", field: "unknown", count: 1 }]);
    assert.deepEqual(body.samples[0].losses, [{ reason: advertised ? "effort_observation_unavailable" : "catalog_mismatch", count: 1 }]);
    assert.equal(body.samples[0].id, sample.id);
    assert.equal(isDiagnosticObservation(body.samples[0]), true);
  }
});
test("journal is bounded content-free input, rejects pollution, expires records and acknowledges exact UUIDs", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-diagnostic-test-"));
  try {
    const sample = buildDiagnosticObservation("runtime_hook", {operation:"PreToolUse"}, "TRELIO_WINDOWS_PRIVATE_DPAPI_FAILED", {boundary:"hook"});
    assert.equal(await writeDiagnosticJournal("fixture", {...sample, message:"PRIVATE_CANARY"}, {directory}), "journal_invalid");
    assert.equal(await writeDiagnosticJournal("fixture", {...sample, id:[sample.id]}, {directory}), "journal_invalid");
    assert.equal(await writeDiagnosticJournal("fixture", sample, {directory}), "queued");
    let read = await readDiagnosticJournal("fixture", {directory}); assert.deepEqual(read.samples,[sample]);
    assert.doesNotMatch(JSON.stringify(read),/PRIVATE_CANARY/);
    await acknowledgeDiagnosticJournal("fixture", read.samples, {directory});
    assert.equal((await readDiagnosticJournal("fixture", {directory})).samples.length,0);
    await writeDiagnosticJournal("fixture",sample,{directory});
    await fs.utimes(path.join(directory,sample.id+".json"),new Date(0),new Date(0));
    read=await readDiagnosticJournal("fixture",{directory}); assert.equal(read.losses.journal_expired,1);
    for (let i=0;i<256;i++) await fs.writeFile(path.join(directory,"foreign-"+i),"");
    assert.equal(await writeDiagnosticJournal("fixture",sample,{directory}),"journal_full");
  } finally { await fs.rm(directory,{recursive:true,force:true}); }
});
test("hook failures can be recorded with no credential access and never replace the hook result", async () => {
  const samples=[];
  await recordRuntimeHookDiagnostic("PreToolUse","TRELIO_WINDOWS_PRIVATE_PROCESS_START_FAILED", {origin:"https://fixture.invalid",write:async(_origin,s)=>samples.push(s)});
  assert.equal(samples[0].boundary,"hook"); assert.equal(samples[0].outcomes[0].code,"TRELIO_WINDOWS_PRIVATE_PROCESS_START_FAILED");
  await recordRuntimeHookDiagnostic("SessionEnd","OK",{write:async()=>{throw Error("PRIVATE_CANARY");}});
});
test("HTTP failures keep closed backend codes or an exact status class without reading payloads", async () => {
  const reports=[];
  const request={jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"continue_trelio_workspace_action",arguments:{operation:"open"}}};
  for (const [status, code, expected] of [[503,"PRIVATE_CANARY","TRELIO_BACKEND_HTTP_5XX"],[409,"LEASE_EXPIRED","LEASE_EXPIRED"],[401,null,"TRELIO_BACKEND_HTTP_401"]]) {
    await handleLocalMcpMessage(request,{callTool:async()=>{throw new TrelioApiError(status,"PRIVATE_CANARY",null,code);},recordDiagnostic:(_tool,_args,code)=>reports.push(code)});
    assert.equal(reports.at(-1),expected);
  }
});

const generationDetail = { kind:'generation', stage:'candidate', reason:'task_revision_changed', count:1 };
test('closed details reject extra fields/getters and cannot change paired counters', async () => {
  let getters=0;
  assert.equal(projectDiagnosticDetail({kind:'generation',get stage(){getters++;throw Error('PRIVATE');},reason:'unknown'}),null);
  assert.equal(getters,0);
  for(const extra of [{message:'PRIVATE'}, {scopeId:randomUUID()}, {stage:'PRIVATE'}, {count:null}, {count:0}])
    assert.equal(projectDiagnosticDetail({...generationDetail,...extra}),null);
  const bodies=[];
  const reporter=createAgentDiagnosticReporter({origin:'https://fixture.invalid',journal:null,delayMs:60000,
    send:async(_origin,samples)=>{bodies.push(structuredClone(samples));}});
  try{
    for(let i=0;i<2;i++)reporter.record('continue_trelio_local_action',{route:'context'},'LOCAL_CONTEXT_GENERATION_CHANGED',{evidence:generationDetail});
    reporter.record('continue_trelio_local_action',{route:'context'},'LOCAL_CONTEXT_GENERATION_CHANGED');
    await reporter.flush();
    const row=bodies[0][0].outcomes[0];
    assert.equal(row.count,3);assert.equal(row.details[0].count,2);assert.equal(isDiagnosticObservation(bodies[0][0]),true);
    for(const details of [[{...generationDetail,count:4}],[generationDetail,generationDetail],[{...generationDetail,message:'PRIVATE'}]])
      assert.equal(isDiagnosticObservation({...bodies[0][0],outcomes:[{...row,details}]}),false);
    assert.equal(isDiagnosticObservation({...bodies[0][0],outcomes:[{code:'OK',field:'unknown',count:1,details:[generationDetail]}]}),false);
  }finally{reporter.close();}
});

test('details negotiate old v2 without changing UUID/counts, and exact retries remain immutable', async () => {
  for(const advertised of [true,false]){
    const bodies=[];
    const transport=createObservationTransport({readToken:async()=> 'synthetic',fetchImpl:async(url,options)=>{
      if(url.pathname.endsWith('capabilities'))return new Response(JSON.stringify({schemaVersion:2,errorCodes:contract.errorCodes,
        lossReasons:contract.lossReasons,...(advertised?{detailEvidenceVersion:1}:{})}));
      bodies.push(options.body);return new Response(null,{status:204});
    }});
    const sample=buildDiagnosticObservation('continue_trelio_local_action',{route:'context'},'LOCAL_CONTEXT_GENERATION_CHANGED');
    sample.outcomes[0].details=[generationDetail];
    const original=JSON.stringify(sample);
    await transport('https://fixture.invalid',[sample]);await transport('https://fixture.invalid',[sample]);
    assert.equal(new Set(bodies).size,1);assert.equal(JSON.stringify(sample),original);
    const delivered=JSON.parse(bodies[0]).samples[0];
    assert.equal(delivered.id,sample.id);assert.equal(delivered.outcomes[0].count,1);
    assert.deepEqual(delivered.outcomes[0].details,advertised?[generationDetail]:undefined);
    assert.equal(isDiagnosticObservation(delivered),true);
  }
});

test('real finish argument guards retain expected/actual types, nested item stage and closed aliases before any child', async () => {
  const base={schemaVersion:1,operation:'finish',workingDirectory:os.tmpdir(),parameters:{summary:'PRIVATE_SUMMARY'}};
  for(const [change,key,actual,expected,stage] of [
    [{evidence:{}},'evidence','object','array','parameter'],
    [{evidence:'PRIVATE_EVIDENCE'},'evidence','string','array','parameter'],
    [{evidence:[{}]},'evidence','object','string','array_item'],
    [{nextAction:{}},'nextAction','object','string','parameter'],
    [{files:['PRIVATE_PATH']},'files','object','object','unknown_parameter'],
    [{PRIVATE_UNKNOWN:'PRIVATE_VALUE'},'unknown','object','object','unknown_parameter'],
  ]){
    let caught;
    assert.throws(()=>buildTrelioWorkspaceActionInvocation({...base,parameters:{...base.parameters,...change}}),error=>{caught=error;return true;});
    const detail=readDiagnosticDetail(caught);
    assert.deepEqual([detail.kind,detail.key,detail.actualType,detail.expectedType,detail.stage],['input',key,actual,expected,stage]);
    assert.doesNotMatch(JSON.stringify(detail),/PRIVATE/);
    const reports=[];
    await handleLocalMcpMessage({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'continue_trelio_workspace_action',arguments:base}},
      {callTool:async()=>{throw caught;},recordDiagnostic:(...args)=>reports.push(args)});
    assert.equal(reports[0][2],caught.diagnosticCode);assert.deepEqual(reports[0][3].evidence,detail);
  }
});

test('three-attempt mirror conflicts preserve originating backend reason and final assembly stage', async () => {
  let reads=0,builds=0,publishes=0;
  const backend=()=>new TrelioApiError(409,'fixed',null,'LOCAL_CONTEXT_GENERATION_CHANGED',{
    diagnosticEvidence:{kind:'generation',stage:'backend_manifest',reason:'manifest_deadlock'},private:'PRIVATE'});
  await assert.rejects(buildStableCompanyMirror({readManifest:async()=>{reads++;throw backend();},
    buildCandidate:async()=>{builds++;},publish:async()=>{publishes++;}}),error=>{
      assert.deepEqual(readDiagnosticDetail(error),{kind:'generation',stage:'starting_manifest',reason:'manifest_deadlock',count:1});
      assert.equal(error.details.reason,'revision_conflict','public recovery ABI stays unchanged');return true;
    });
  assert.equal(reads,3);assert.equal(builds,0);assert.equal(publishes,0);
  reads=0;
  await assert.rejects(buildStableCompanyMirror({readManifest:async()=>({generation:String(reads++)}),buildCandidate:async()=>({}),
    publish:async()=>assert.fail('never publish a mixed generation')}),error=>{
      assert.deepEqual(readDiagnosticDetail(error),{kind:'generation',stage:'finishing_manifest',reason:'generation_mismatch',count:1});return true;
    });
  assert.equal(reads,6);
  assert.equal(readDiagnosticDetail(new Error('LOCAL_CONTEXT_GENERATION_CHANGED')),undefined);
});

const captureDeliveryLoss=async({readToken=async()=> 'synthetic',failureFetch})=>{
  let failed=true;const delivered=[];
  const transport=createObservationTransport({readToken,fetchImpl:async(url,options)=>{
    if(failed)return failureFetch(url,options);
    if(url.pathname.endsWith('capabilities'))return new Response(JSON.stringify({schemaVersion:2,errorCodes:contract.errorCodes,lossReasons:contract.lossReasons,detailEvidenceVersion:1}));
    delivered.push(JSON.parse(options.body));return new Response(null,{status:204});
  }});
  const reporter=createAgentDiagnosticReporter({origin:'https://fixture.invalid',journal:null,delayMs:60000,retryDelays:[],send:transport});
  try{
    reporter.record('continue_trelio_workspace_action',{operation:'finish'},'OK');await reporter.flush();failed=false;
    reporter.record('continue_trelio_workspace_action',{operation:'finish'},'OK');await reporter.flush();
    return delivered[0].samples.flatMap(sample=>sample.losses);
  }finally{reporter.close();}
};
test('delivery refusals distinguish capabilities/body/schema and HTTP status without reading error prose',async()=>{
  for(const [response,stage,reason,status] of [
    [()=>new Response(null,{status:401}),'capabilities_headers','http_rejected',401],
    [()=>new Response(null,{status:200}),'capabilities_body','body_missing',0],
    [()=>new Response('PRIVATE_NOT_JSON'),'capabilities_body','body_json_invalid',0],
    [()=>new Response('null'),'capabilities_body','capabilities_schema_invalid',0],
    [()=>new Response(JSON.stringify({schemaVersion:2,errorCodes:['DIAGNOSTICS_CODE_UNSUPPORTED'],lossReasons:{private:'PRIVATE'}})),
      'capabilities_body','loss_catalog_invalid',0],
  ]){
    const losses=await captureDeliveryLoss({failureFetch:async()=>response()});
    assert.equal(losses[0].reason,'delivery_rejected');assert.equal(losses[0].count,1);
    assert.deepEqual(losses[0].details,[{kind:'delivery',stage,reason,httpStatus:status,count:1}]);
    assert.doesNotMatch(JSON.stringify(losses),/PRIVATE|Bearer|fixture/);
  }
  const losses=await captureDeliveryLoss({failureFetch:async url=>url.pathname.endsWith('capabilities')
    ?new Response(JSON.stringify({schemaVersion:2,errorCodes:contract.errorCodes,lossReasons:contract.lossReasons,detailEvidenceVersion:1}))
    :new Response('PRIVATE_PROVIDER_BODY',{status:429})});
  assert.deepEqual(losses[0].details,[{kind:'delivery',stage:'observations_body',reason:'http_rejected',httpStatus:429,count:1}]);
});

test('journal expiry/decoding/schema reasons retain only age buckets and survive the actual reporter',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'trelio-detail-journal-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const sample=buildDiagnosticObservation('runtime_hook',{operation:'PreToolUse'},'OK',{boundary:'hook'});
  await writeDiagnosticJournal('fixture',sample,{directory});
  const now=Date.now();await fs.utimes(path.join(directory,sample.id+'.json'),new Date(now-30*3600000),new Date(now-30*3600000));
  await fs.writeFile(path.join(directory,randomUUID()+'.json'),'PRIVATE_INVALID_JSON');
  await fs.writeFile(path.join(directory,randomUUID()+'.json'),JSON.stringify({...sample,message:'PRIVATE_CONTENT'}));
  const read=await readDiagnosticJournal('fixture',{directory,now});
  assert.deepEqual(read.losses,{journal_expired:1,journal_invalid:2});
  assert.deepEqual(read.details.find(row=>row.reason==='journal_expired').details,[{kind:'journal',stage:'entry',reason:'entry_ttl_expired',ageBucket:'24h_to_48h',count:1}]);
  assert.deepEqual(read.details.find(row=>row.reason==='journal_invalid').details.map(d=>d.reason).sort(),['json_invalid','schema_invalid']);
  const samples=[];const reporter=createAgentDiagnosticReporter({origin:'https://fixture.invalid',delayMs:60000,
    journal:{read:async()=>read,acknowledge:async()=>{}},send:async(_o,value)=>samples.push(...structuredClone(value))});
  try{
    reporter.record('continue_trelio_workspace_action',{operation:'status'},'OK');await reporter.flush();
    assert.ok(samples.every(isDiagnosticObservation));assert.doesNotMatch(JSON.stringify(samples),/PRIVATE|trelio-detail-journal|fixture/);
    const health=samples.find(s=>s.boundary==='collector');assert.equal(health.losses.find(x=>x.reason==='journal_invalid').details.length,2);
  }finally{reporter.close();}
});

test('generation evidence crosses the actual bridge HTTP frame with fixed code and no raw payload',async()=>{
  const {parseBridgeHttpDiagnostic}=await import('../host-runtime/scripts/trelio-bridge-http-diagnostics.mjs');
  const native={kind:'generation',stage:'backend_task',reason:'task_revision_changed'};
  const error=new TrelioApiError(409,'fixed',null,'LOCAL_CONTEXT_GENERATION_CHANGED',{diagnosticEvidence:native,private:'PRIVATE_LOCATOR'});
  const frame=formatBridgeCommandError(error);
  assert.doesNotMatch(frame,/PRIVATE/);
  assert.deepEqual(parseBridgeHttpDiagnostic('PRIVATE_EARLIER_TRACE\nОшибка: '+frame).diagnosticEvidence,{...native,count:1});
  assert.equal(parseBridgeHttpDiagnostic('Ошибка: '+frame+'\nlate provider text'),null);
  assert.equal(readDiagnosticDetail(new TrelioApiError(409,'fixed',null,'OTHER',{diagnosticEvidence:native})),undefined);
  assert.equal(readDiagnosticDetail(new TrelioApiError(409,'fixed',null,'LOCAL_CONTEXT_GENERATION_CHANGED',{
    diagnosticEvidence:{...native,token:'PRIVATE'}})),undefined);
});

test('credential and body timeouts retain the phase in the shutdown journal without late HTTP or a second reader',async()=>{
  for(const phase of ['credential','capabilities_body']){
    let release,reads=0,requests=0;const written=[];
    const transport=createObservationTransport({readToken:async()=>{reads++;return phase==='credential'?new Promise(resolve=>{release=resolve;}):'synthetic';},
      fetchImpl:async()=>{requests++;return new Response(new ReadableStream({start(controller){release=()=>controller.close();}}));}});
    const reporter=createAgentDiagnosticReporter({origin:'https://fixture.invalid',delayMs:60000,timeoutMs:5,retryDelays:[],send:transport,
      journal:{read:async()=>({samples:[],losses:{}}),write:async sample=>written.push(structuredClone(sample))}});
    const keep=setInterval(()=>{},1000);
    try{
      reporter.record('continue_trelio_workspace_action',{operation:'finish'},'OK');await reporter.flush();
      assert.equal(reporter.health().losses.delivery_timeout,1);assert.equal(reporter.health().inFlight,true);
      await reporter.flush();assert.equal(reads,1);reporter.close();await sleep(0);
      const detail=written[0].losses.find(row=>row.reason==='delivery_timeout').details[0];
      assert.deepEqual(detail,{kind:'delivery',stage:phase,reason:'timeout',httpStatus:0,count:1});
      assert.ok(isDiagnosticObservation(written[0]));
      release(phase==='credential'?'synthetic':undefined);await sleep(10);
      assert.equal(requests,phase==='credential'?0:1);assert.equal(reads,1);
    }finally{reporter.close();clearInterval(keep);}
  }
});

test('network and credential-read failures retain their distinct closed boundaries',async()=>{
  const network=await captureDeliveryLoss({failureFetch:async()=>{throw new Error('PRIVATE_ENDPOINT_AND_TOKEN');}});
  assert.deepEqual(network[0],{reason:'delivery_transport',count:1,details:[{kind:'delivery',stage:'capabilities_headers',reason:'transport',httpStatus:0,count:1}]});
  let reads=0;
  const credential=await captureDeliveryLoss({readToken:()=>{if(++reads===1)throw new Error('PRIVATE_KEYCHAIN');return 'synthetic';},
    failureFetch:async()=>assert.fail('a failed credential must never start HTTP')});
  assert.equal(reads,2,'one original read per batch, no read recovery');
  assert.deepEqual(credential[0],{reason:'credential_unavailable',count:1,details:[{kind:'delivery',stage:'credential',reason:'credential_read_failed',httpStatus:0,count:1}]});
});

test('detail overflow splits paired outcomes and keeps every sample inside the unchanged journal byte limit',async()=>{
  const batches=[];const reporter=createAgentDiagnosticReporter({origin:'https://fixture.invalid',journal:null,delayMs:60000,
    send:async(_origin,samples)=>batches.push(structuredClone(samples))});
  try{
    for(const field of ['summary','evidence','nextAction','filePaths','questions'])
      for(const reason of contract.detailEvidence.generationReasons.slice(0,6))
        reporter.record('continue_trelio_local_action',{route:'context'},'LOCAL_CONTEXT_GENERATION_CHANGED',
          {field,evidence:{kind:'generation',stage:'candidate',reason}});
    await reporter.flush();
    const rows = batches.flat(1).flatMap(sample => sample.outcomes);
    assert.equal(rows.reduce((n,row)=>n+row.count,0),30);
    assert.equal(rows.reduce((n,row)=>n+(row.details?.length??0),0),30);
    for (const sample of batches[0]) {
      assert.ok(sample.outcomes.reduce((n,row)=>n+(row.details?.length??0),0)<=16);
      assert.ok(sample.outcomes.every(row=>(row.details?.length??0)<=4));assert.ok(isDiagnosticObservation(sample));
      assert.ok(Buffer.byteLength(JSON.stringify(sample))<=16384);
    }
  }finally{reporter.close();}
});

test('the actual HTTP retry retains negotiated details, one credential read and frozen UUID/counts',async()=>{
  let reads=0;const bodies=[];
  const transport=createObservationTransport({readToken:async()=>{reads++;return 'synthetic';},fetchImpl:async(url,options)=>{
    if(url.pathname.endsWith('capabilities'))return new Response(JSON.stringify({schemaVersion:2,errorCodes:contract.errorCodes,
      lossReasons:contract.lossReasons,detailEvidenceVersion:1}));
    bodies.push(options.body);return new Response(null,{status:bodies.length===1?503:204});
  }});
  const reporter=createAgentDiagnosticReporter({origin:'https://fixture.invalid',journal:null,delayMs:60000,retryDelays:[0],send:transport});
  const keep=setInterval(()=>{},1000);
  try{
    reporter.record('continue_trelio_local_action',{route:'context'},'LOCAL_CONTEXT_GENERATION_CHANGED',{evidence:generationDetail});
    await reporter.flush();
    assert.equal(reads,1);assert.equal(bodies.length,2);assert.equal(bodies[0],bodies[1]);
    assert.deepEqual(JSON.parse(bodies[0]).samples[0].outcomes[0].details,[generationDetail]);
    assert.equal(reporter.health().losses.delivery_rejected,undefined,'a successful original retry is not a new loss');
  }finally{reporter.close();clearInterval(keep);}
});

test("a session 429 delays the same observation batch without blocking new observations", async t => {
  const bodies = [];
  let tokenReads = 0;
  const transport = createObservationTransport({
    readToken: async () => { tokenReads++; return "synthetic"; },
    fetchImpl: async (url, options) => {
      if (url.pathname.endsWith("/capabilities")) return new Response(JSON.stringify({
        schemaVersion: 2, errorCodes: contract.errorCodes,
      }));
      bodies.push(options.body);
      return bodies.length === 1
        ? new Response(null, { status: 429, headers: { "Retry-After": "1" } })
        : new Response(null, { status: 204 });
    },
  });
  const reporter = createAgentDiagnosticReporter({
    origin: "https://fixture.invalid", journal: null, delayMs: 60_000, send: transport,
  });
  const keepAlive = setInterval(() => {}, 1_000);
  t.after(() => { reporter.close(); clearInterval(keepAlive); });
  reporter.record("get_task", {});
  const sending = reporter.flush();
  await nextTurn();
  reporter.record("get_task", {});
  assert.equal(reporter.flush(), sending);
  assert.equal(bodies.length, 1, "an explicit flush cannot skip the quota wait");
  await sending;
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1], bodies[0], "the delayed POST keeps the original UUID and counts");
  assert.equal(tokenReads, 1);
  assert.equal(reporter.health().losses.delivery_rejected, undefined);
  await reporter.flush();
  assert.notEqual(bodies[2], bodies[0], "observations during the wait form a later batch");
});

test("shutdown during a capabilities quota wait saves one loss and sends no late HTTP", async () => {
  const saved = [];
  let requests = 0;
  const transport = createObservationTransport({
    readToken: async () => "synthetic",
    fetchImpl: async (url) => {
      assert.match(url.pathname, /\/capabilities$/u);
      requests++;
      return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
    },
  });
  const reporter = createAgentDiagnosticReporter({
    origin: "https://fixture.invalid", delayMs: 60_000, send: transport,
    journal: {
      read: async () => ({ samples: [], losses: {} }),
      write: async sample => { saved.push(sample); },
    },
  });
  reporter.record("get_task", {});
  const sending = reporter.flush();
  await nextTurn();
  reporter.close();
  await sending;
  assert.equal(requests, 1);
  assert.deepEqual(saved.flatMap(sample => sample.losses), [{
    reason: "delivery_rejected", count: 1,
    details: [{ kind: "delivery", stage: "capabilities_headers", reason: "http_rejected", httpStatus: 429, count: 1 }],
  }]);
});

test("repeated 429 ends the batch after one quota wait", async t => {
  let requests = 0;
  const transport = createObservationTransport({
    readToken: async () => "synthetic",
    fetchImpl: async () => {
      requests++;
      return new Response(null, { status: 429, headers: { "Retry-After": "1" } });
    },
  });
  const reporter = createAgentDiagnosticReporter({
    origin: "https://fixture.invalid", journal: null, delayMs: 60_000, send: transport,
  });
  const keepAlive = setInterval(() => {}, 1_000);
  t.after(() => { reporter.close(); clearInterval(keepAlive); });
  reporter.record("get_task", {});
  await reporter.flush();
  assert.equal(requests, 2);
  assert.equal(reporter.health().losses.delivery_rejected, 1);
});

test('timeout evidence freezes its original phase before synchronous abort listeners run',async()=>{
  const written=[];
  const reporter=createAgentDiagnosticReporter({origin:'https://fixture.invalid',delayMs:60000,timeoutMs:5,retryDelays:[],
    journal:{read:async()=>({samples:[],losses:{}}),write:async sample=>written.push(structuredClone(sample))},
    send:async(_origin,_samples,{signal,context})=>{
      context.stage='observations_body';context.httpStatus=429;
      await new Promise(resolve=>signal.addEventListener('abort',()=>{
        context.stage='acknowledgement';context.httpStatus=0;resolve();
      },{once:true}));
    }});
  const keep=setInterval(()=>{},1000);
  try{
    reporter.record('continue_trelio_workspace_action',{operation:'finish'},'OK');await reporter.flush();
    reporter.close();await sleep(0);
    assert.deepEqual(written[0].losses.find(row=>row.reason==='delivery_timeout').details,
      [{kind:'delivery',stage:'observations_body',reason:'timeout',httpStatus:429,count:1}]);
  }finally{reporter.close();clearInterval(keep);}
});


test("journal acknowledgement between enumeration and open is not corruption", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-journal-ack-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const acknowledged = buildDiagnosticObservation("continue_trelio_workspace_action", { operation: "finish" });
  const pending = buildDiagnosticObservation("continue_trelio_workspace_action", { operation: "open" });
  for (const sample of [acknowledged, pending]) assert.equal(await writeDiagnosticJournal("fixture", sample, { directory }), "queued");
  const open = fs.open.bind(fs);
  t.mock.method(fs, "open", async (target, ...args) => {
    if (target === path.join(directory, acknowledged.id + ".json")) {
      await acknowledgeDiagnosticJournal("fixture", [acknowledged], { directory });
    }
    return open(target, ...args);
  });
  const read = await readDiagnosticJournal("fixture", { directory });
  assert.deepEqual(read.samples, [pending]);
  assert.deepEqual(read.losses, {});
  assert.equal(read.details, undefined);
});

test("journal I/O failures retain the immutable pending record for a later reader", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-journal-io-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const sample = buildDiagnosticObservation("continue_trelio_workspace_action", { operation: "finish" });
  await writeDiagnosticJournal("fixture", sample, { directory });
  const open = fs.open.bind(fs);
  const mocked = t.mock.method(fs, "open", async (target, ...args) => {
    if (target === path.join(directory, sample.id + ".json")) throw Object.assign(new Error("PRIVATE_IO"), { code: "EACCES" });
    return open(target, ...args);
  });
  const read = await readDiagnosticJournal("fixture", { directory });
  assert.equal(read.losses.journal_invalid, 1);
  assert.equal(read.details[0].details[0].reason, "io_failed");
  assert.doesNotMatch(JSON.stringify(read), /PRIVATE_IO/);
  mocked.mock.restore();
  assert.deepEqual((await readDiagnosticJournal("fixture", { directory })).samples, [sample]);
});

test("all registered local MCP tools have a closed diagnostic name, including wizard and App actions", async () => {
  const catalog = await handleLocalMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" }, {
    loadCatalogPermissions: async () => ({ companySkillManagement: true }),
  });
  for (const tool of catalog.result.tools) assert.equal(buildDiagnosticObservation(tool.name, {}).tool, tool.name);
});

test("standalone browser reports only the registered name and paired outcomes after catalogue negotiation", async () => {
  const name = "use_trelio_browser";
  const origin = "https://fixture.invalid";
  const privateUrl = "https://example.test/PRIVATE_BROWSER_INPUT";
  const id = "11111111-1111-7111-8111-111111111111";
  const sessionId = randomUUID();
  let samples;
  const reporter = createAgentDiagnosticReporter({ origin, journal: null,
    send: async (_origin, batch) => { samples = batch; } });
  try {
    for (const state of ["ready", "error"]) {
      const reply = await handleLocalMcpMessage({
        jsonrpc: "2.0", id: 1, method: "tools/call",
        params: { name, _meta: { threadId: id }, arguments: { operation: "navigate", args: { url: privateUrl } } },
      }, {
        origin, codexMcpRuntime: true, clientInfo: { name: "codex-mcp-client" },
        browserConnectionId: id, recordDiagnostic: reporter.record,
        runBrowser: async ({ args }) => {
          assert.equal(args.url, privateUrl);
          return { kind: "trelio.visual-browser/v1", state, reason: state === "ready" ? "none" : "operation_failed", sessionId };
        },
      });
      assert.equal(Boolean(reply.result.isError), state === "error");
    }
    await reporter.flush();
  } finally { reporter.close(); }
  assert.equal(samples.length, 1);
  const [sample] = samples;
  assert.equal(sample.tool, name);
  assert.equal(sample.operation, "unknown");
  assert.deepEqual(sample.outcomes, [
    { code: "OK", field: "unknown", count: 1 },
    { code: "REMOTE_MCP_PROVIDER_ERROR", field: "unknown", count: 1,
      details: [{ kind: "visual", stage: "visual_result", reason: "operation_failed", count: 1 }] },
  ]);
  assert.doesNotMatch(JSON.stringify(sample), /PRIVATE_BROWSER_|navigate/u);
  assert.ok(!JSON.stringify(sample).includes(sessionId));
  for (const advertised of [true, false]) {
    let output;
    const transport = createObservationTransport({ readToken: async () => "synthetic",
      fetchImpl: async (url, options) => {
        if (url.pathname.endsWith("capabilities")) return Response.json({
          schemaVersion: 2, errorCodes: contract.errorCodes, tools: advertised ? ["unknown", name] : ["unknown"],
        });
        [output] = JSON.parse(options.body).samples;
        return new Response(null, { status: 204 });
      } });
    await transport(origin, [sample]);
    assert.deepEqual(output, { ...sample, tool: advertised ? name : "unknown",
      outcomes: sample.outcomes.map(({ details, ...row }) => row),
      losses: advertised ? [] : [{ reason: "catalog_mismatch", count: 2 }] });
  }
});

test("a missing Codex wizard capability reaches telemetry as a typed recovery outcome", async () => {
  const code = "CODEX_CONNECTION_EXPIRED";
  const tool = "codex_connection_app_action";
  const capabilityToken = randomUUID() + randomUUID();
  const origin = "https://fixture.invalid";
  const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: {
    name: tool, arguments: { capabilityToken, action: "state" },
  } };
  let observed;
  const reporter = createAgentDiagnosticReporter({ send: async (_origin, samples) => { observed = samples; } });
  try {
    const response = await handleLocalMcpMessage(call, { origin, recordDiagnostic: reporter.record });
    assert.equal(response.result.isError, true);
    assert.deepEqual(JSON.parse(response.result.content[0].text), { code: "REMOTE_MCP_HOST_ERROR", message: code });
    await reporter.flush();
  } finally {
    reporter.close();
  }
  assert.equal(observed.length, 1);
  const [sample] = observed;
  assert.equal(sample.tool, tool);
  assert.deepEqual(sample.outcomes, [{ code, field: "unknown", count: 1 }]);
  assert.equal(contract.codeCategories[code], "recovery");
  assert.ok(!JSON.stringify(sample).includes(capabilityToken));

  // Exercise the actual transport projection against both advertised catalogues.
  const original = structuredClone(sample);
  for (const advertised of [true, false]) {
    let delivered;
    const transport = createObservationTransport({ readToken: async () => "synthetic", fetchImpl: async (url, options) => {
      if (url.pathname.endsWith("capabilities")) return Response.json({
        schemaVersion: 2, errorCodes: contract.errorCodes.filter(value => advertised || value !== code),
        tools: contract.localTools, validationFields: contract.validationFields,
      });
      delivered = JSON.parse(options.body).samples[0];
      return new Response(null, { status: 204 });
    } });
    await transport(origin, [sample]);
    assert.equal(delivered.id, sample.id);
    assert.equal(delivered.tool, tool);
    assert.deepEqual(delivered.outcomes, [{
      code: advertised ? code : "DIAGNOSTICS_CODE_UNSUPPORTED", field: "unknown", count: 1,
    }]);
    assert.deepEqual(delivered.losses, advertised ? [] : [{ reason: "catalog_mismatch", count: 1 }]);
    assert.deepEqual(sample, original);
  }

  const untrustedOutcomeCodes = [];
  await handleLocalMcpMessage(call, {
    origin,
    callTool: async () => { throw Object.assign(new Error(code), { code }); },
    recordDiagnostic: (_tool, _args, outcome) => untrustedOutcomeCodes.push(outcome),
  });
  assert.deepEqual(untrustedOutcomeCodes, ["REMOTE_MCP_HOST_ERROR"]);
});

test("native diagnostics preserve reviewed tools and collapse foreign identifiers", () => {
  for (const tool of ["read_messenger", "search_fippo_docs", "request_user_approval", "render_task_creation_proposal",
    "get_agent_skill_management", "plan_agent_skill_change", "apply_agent_skill_change", "complete_task_control"]) {
    assert.equal(buildDiagnosticObservation(tool, {}, "OK").tool, tool);
  }
  assert.equal(buildDiagnosticObservation("private_unregistered_tool", {}, "OK").tool, "unknown");
});

test("new tool and validation dimensions negotiate down-level servers without losing paired counts", async () => {
  for (const mode of ["new", "old", "legacy"]) {
    let body;
    const sample = buildDiagnosticObservation("get_task_review_context", {}, "MCP_ARGUMENT_SCHEMA_INVALID", { field: "proposalKinds" });
    sample.outcomes.push({ code: "OK", field: "unknown", count: 4 });
    const original = structuredClone(sample);
    const transport = createObservationTransport({ readToken: async () => "synthetic", fetchImpl: async (url, options) => {
      if (url.pathname.endsWith("capabilities")) return mode === "legacy" ? new Response(null, { status: 404 }) : Response.json({
        schemaVersion: 2, errorCodes: contract.errorCodes,
        ...(mode === "new" ? { tools: [...contract.localTools, ...contract.nativeTools, "runtime_hook"], validationFields: contract.validationFields } : {}),
      });
      body = JSON.parse(options.body); return new Response(null, { status: 204 });
    } });
    await transport("https://fixture.invalid", [sample]);
    assert.deepEqual(sample, original, "projection must not mutate frozen retry input");
    if (mode === "legacy") {
      assert.equal(body.events[0].tool, "unknown"); assert.equal(body.events[0].count, 1);
      assert.equal(body.events[0].id, sample.id); continue;
    }
    const delivered = body.samples[0];
    assert.equal(delivered.id, sample.id);
    assert.equal(delivered.tool, mode === "new" ? sample.tool : "unknown");
    assert.equal(delivered.outcomes[0].field, mode === "new" ? "proposalKinds" : "unknown");
    assert.deepEqual(delivered.outcomes.map(row => row.count), [1, 4]);
    assert.deepEqual(delivered.losses, mode === "new" ? [] : [{ reason: "catalog_mismatch", count: 5 }]);
    assert.ok(isDiagnosticObservation(delivered));
  }
});

test("vanished writer artifacts do not abort the remaining journal scan", async t => {
  for (const leaf of ["writer.lock", "00000000-0000-4000-8000-000000000000.tmp"]) {
    await t.test(leaf, async sub => {
      const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-journal-publish-"));
      sub.after(() => fs.rm(directory, { recursive: true, force: true }));
      const sample = buildDiagnosticObservation("continue_trelio_workspace_action", { operation: "open" });
      await writeDiagnosticJournal("fixture", sample, { directory });
      const target = path.join(directory, leaf);
      if (leaf.endsWith(".lock")) await fs.mkdir(target); else await fs.writeFile(target, "temporary");
      const lstat = fs.lstat.bind(fs);
      sub.mock.method(fs, "lstat", async (file, ...args) => {
        if (file === target) await fs.rm(target, { recursive: true, force: true });
        return lstat(file, ...args);
      });
      const read = await readDiagnosticJournal("fixture", { directory });
      assert.deepEqual(read.samples, [sample]);
      assert.deepEqual(read.losses, {});
    });
  }
});

test("dimension downgrade merges colliding fields and rejects malformed capabilities before POST", async () => {
  const sample = buildDiagnosticObservation("get_task_review_context", {}, "MCP_ARGUMENT_SCHEMA_INVALID", { field: "proposalKinds" });
  sample.outcomes.push({ code: "MCP_ARGUMENT_SCHEMA_INVALID", field: "completionPlan", count: 2 });
  const original = structuredClone(sample);
  for (const dimensions of [{}, { tools: ["unknown", 1] }, { validationFields: "PRIVATE" }, { tools: [] }]) {
    let posted;
    const transport = createObservationTransport({ readToken: async () => "synthetic", fetchImpl: async (url, options) => {
      if (url.pathname.endsWith("capabilities")) return Response.json({ schemaVersion: 2, errorCodes: contract.errorCodes, ...dimensions });
      posted = JSON.parse(options.body); return new Response(null, { status: 204 });
    } });
    if (Object.keys(dimensions).length) {
      await assert.rejects(transport("https://fixture.invalid", [sample]), error => error.reason === "delivery_rejected");
      assert.equal(posted, undefined);
    } else {
      await transport("https://fixture.invalid", [sample]);
      assert.equal(posted.samples[0].id, sample.id);
      assert.deepEqual(posted.samples[0].outcomes, [{ code: "MCP_ARGUMENT_SCHEMA_INVALID", field: "unknown", count: 3 }]);
      assert.deepEqual(posted.samples[0].losses, [{ reason: "catalog_mismatch", count: 3 }]);
      assert.ok(isDiagnosticObservation(posted.samples[0]));
    }
    assert.deepEqual(sample, original);
  }
});


test('additive diagnostic kinds negotiate independently with old detail-v1 servers and retain counters', async () => {
  for (const kinds of [undefined, ['generation','input','delivery','journal'], contract.detailEvidence.kinds]) {
    let delivered;
    const transport = createObservationTransport({readToken:async()=> 'synthetic', fetchImpl:async(url, options)=> {
      if (url.pathname.endsWith('capabilities')) return new Response(JSON.stringify({schemaVersion:2,
        errorCodes:contract.errorCodes, detailEvidenceVersion:1, ...(kinds ? {detailEvidenceKinds:kinds} : {})}));
      delivered=JSON.parse(options.body).samples[0]; return new Response(null,{status:204});
    }});
    const value=buildDiagnosticObservation('continue_trelio_workspace_action',{operation:'skill_run'},'TRELIO_SKILL_RUNTIME_EXIT_2');
    value.outcomes[0].details=[{kind:'process',stage:'skill_run',reason:'TELEGRAM_SESSION_UNAVAILABLE',count:1}];
    const frozen=JSON.stringify(value);
    await transport('https://fixture.invalid',[value]);
    assert.equal(delivered.id,value.id); assert.equal(delivered.outcomes[0].count,1);
    assert.deepEqual(delivered.outcomes[0].details,kinds?.includes('process') ? value.outcomes[0].details : undefined);
    assert.equal(JSON.stringify(value),frozen); assert.equal(isDiagnosticObservation(delivered),true);
    const action = buildDiagnosticObservation("continue_trelio_local_action", { route: "action" }, "REMOTE_MCP_TRELIO_TIMEOUT");
    action.outcomes[0].details = [{ kind: "timeout", stage: "http_body", reason: "call_deadline", count: 1 }];
    const originalAction = JSON.stringify(action);
    await transport("https://fixture.invalid", [action]);
    assert.equal(delivered.id, action.id);
    assert.equal(delivered.outcomes[0].count, 1);
    assert.deepEqual(delivered.outcomes[0].details, kinds?.includes("timeout") ? action.outcomes[0].details : undefined);
    assert.equal(JSON.stringify(action), originalAction);
    assert.equal(isDiagnosticObservation(delivered), true);
    assert.equal(isDiagnosticObservation({ ...action, operation: "context" }), false);
  }
});

test('HTTP 400 origin evidence survives both direct and child boundaries with strict privacy', () => {
  const detail={kind:'http',stage:'proposal_schema',reason:'schema_invalid'};
  const error=new TrelioApiError(400,'fixed',null,null,{diagnosticEvidence:detail,issues:[{path:'PRIVATE'}]});
  assert.deepEqual(readDiagnosticDetail(error),{...detail,count:1});
  const frame=formatBridgeCommandError(error);
  assert.doesNotMatch(frame,/PRIVATE/);
  assert.deepEqual(parseBridgeHttpDiagnostic('Ошибка: '+frame).diagnosticEvidence,{...detail,count:1});
  assert.equal(readDiagnosticDetail(new TrelioApiError(403,'fixed',null,null,{diagnosticEvidence:detail})),undefined);
  assert.equal(readDiagnosticDetail(new TrelioApiError(400,'fixed',null,null,{diagnosticEvidence:{...detail,path:'PRIVATE'}})),undefined);
});

test('browser failures retain exact origin stage without consuming or replaying the operation', async () => {
  const {parseBrowserFailureEvidence}=await import('../host-runtime/scripts/trelio-diagnostic-observation.mjs');
  const {SecretBrowserFillError}=await import('../host-runtime/scripts/trelio-secret-browser.mjs');
  for (const stage of contract.detailEvidence.browserStages) {
    let executions=0;
    const error=new SecretBrowserFillError('fixed','field_not_found');
    if(stage==='preflight') error.preflight=true;
    await assert.rejects(withBrowserFailureStage(stage,()=>{executions++;throw error;}),e=>e===error);
    const frame=formatBridgeCommandError(error);
    assert.equal(executions,1);
    assert.deepEqual(parseBrowserFailureEvidence('Ошибка: '+frame),{kind:'browser',stage,reason:'field_not_found',count:1});
    assert.equal(parseBrowserFailureEvidence('Ошибка: '+frame+'\nother failure'),null);
    if(stage==='preflight') assert.equal(JSON.parse(frame).grantConsumedByAttempt,false);
    else assert.equal(JSON.parse(frame).grantConsumedByAttempt,undefined);
  }
  const unknown=Object.assign(new Error('fixed'),{reasonCode:'field_not_found',url:'PRIVATE_URL',secret:'PRIVATE_VALUE'});
  await assert.rejects(withBrowserFailureStage('decrypt',()=>{throw unknown;}));
  assert.deepEqual(readDiagnosticDetail(unknown),{kind:'browser',stage:'decrypt',reason:'unknown',count:1});
  assert.doesNotMatch(formatBridgeCommandError(unknown),/PRIVATE/);
});

test('process evidence keeps the inner reviewed reason without provider prose or widening the outcome code', () => {
  const error=skillSetupExitError(2,{skillId:'telegram-mtproto',stderr:JSON.stringify({ok:false,code:'TELEGRAM_SESSION_UNAVAILABLE',message:'PRIVATE'})});
  assert.deepEqual(processDiagnosticEvidence(error.details),{kind:'process',stage:'skill_run',reason:'TELEGRAM_SESSION_UNAVAILABLE'});
  const value=buildDiagnosticObservation('continue_trelio_workspace_action',{operation:'skill_run'},error.diagnosticCode);
  value.outcomes[0].details=[{...processDiagnosticEvidence(error.details),count:1}];
  assert.equal(isDiagnosticObservation(value),true);
  value.outcomes[0].code='OK'; assert.equal(isDiagnosticObservation(value),false);
  assert.doesNotMatch(JSON.stringify(processDiagnosticEvidence(error.details)),/PRIVATE/);
  const unknown=new ProcessDiagnosticError('TRELIO_SKILL_RUNTIME_START_FAILED','fixed',{operation:'skill_run',causeCode:'UNKNOWN'});
  const unknownValue=buildDiagnosticObservation('continue_trelio_workspace_action',{operation:'skill_run'},unknown.diagnosticCode);
  unknownValue.outcomes[0].details=[{...processDiagnosticEvidence(unknown.details),count:1}];
  assert.equal(isDiagnosticObservation(unknownValue),true);
  assert.equal(unknownValue.outcomes[0].details[0].reason,'unknown');
});


test('ordinary reviewed provider failure waits for a complete pipe and preserves its inner exit reason', async t => {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'trelio-provider-refusal-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const marker=path.join(directory,'executions');
  await fs.writeFile(path.join(directory,'main.mjs'),`import fs from 'node:fs';
    fs.appendFileSync(${JSON.stringify(marker)},'started\\n');
    process.stderr.write(JSON.stringify({ok:false,code:'TELEGRAM_SESSION_UNAVAILABLE'}));process.exitCode=2;`);
  const artifact={skillId:'telegram-mtproto',runtimeVersion:'0.0.0',parsedPackage:{entrypoint:{path:'main.mjs',interpreter:'node'},capabilities:[]}};
  await assert.rejects(runMaterializedAgentSkill({artifact,runtimeDirectory:directory,runtimeArguments:['status'],
    executionContext:{skillId:artifact.skillId,companyId:randomUUID(),releaseId:randomUUID()}}),error=> {
    assert.equal(error.diagnosticCode,'TRELIO_SKILL_RUNTIME_EXIT_2');
    assert.equal(error.details.providerCode,'TELEGRAM_SESSION_UNAVAILABLE'); return true;
  });
  assert.equal((await fs.readFile(marker,'utf8')).split('started').length-1,1);
});

test('an ambiguous consume HTTP failure keeps its origin stage without claiming the grant survived', async () => {
  const error=new TrelioApiError(503,'fixed');
  await assert.rejects(withBrowserFailureStage('consume',()=>{throw error;}));
  const frame=formatBridgeCommandError(error);
  const parsed=parseBridgeHttpDiagnostic('Ошибка: '+frame);
  assert.equal(parsed.failureCode,'TRELIO_BACKEND_HTTP_5XX');
  assert.deepEqual(parsed.diagnosticEvidence,{kind:'browser',stage:'consume',reason:'unknown',count:1});
  assert.doesNotMatch(frame,/grantConsumedByAttempt|secretRequested/);
});

test("account selection detail survives negotiation only for a supported skill call", async () => {
  const sample = buildDiagnosticObservation("continue_trelio_workspace_action", { operation: "skill_run" },
    "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED");
  sample.outcomes[0].details = [{ kind: "account", stage: "account_selection", reason: "ACCOUNT_NOT_BOUND", count: 1 }];
  const original = structuredClone(sample);
  assert.equal(isDiagnosticObservation(sample), true);
  assert.equal(isDiagnosticObservation({ ...sample, operation: "secret_exec" }), false);
  assert.equal(isDiagnosticObservation({ ...sample, outcomes: [{ ...sample.outcomes[0], code: "TRELIO_SKILL_RUNTIME_EXIT_1" }] }), false);
  for (const supported of [false, true]) {
    let posted;
    const transport = createObservationTransport({ readToken: async () => "synthetic", fetchImpl: async (url, options) => {
      if (url.pathname.endsWith("capabilities")) return Response.json({ schemaVersion: 2, errorCodes: contract.errorCodes,
        tools: [...contract.localTools, "unknown"], detailEvidenceVersion: 1, detailEvidenceKinds: supported ? ["account"] : ["process"] });
      posted = JSON.parse(options.body).samples[0];
      return new Response(null, { status: 204 });
    } });
    await transport("https://fixture.invalid", [sample]);
    const expected = structuredClone(original);
    if (!supported) delete expected.outcomes[0].details;
    assert.deepEqual(posted, expected);
    assert.deepEqual(sample, original);
  }
});

test("typed host account refusals preserve only reviewed facts through the wrapper, observation and strict delivery", async () => {
  const input = { schemaVersion: 1, operation: "skill_run", parameters: {
    companyId: randomUUID(), releaseId: randomUUID(), skillId: "example-skill", arguments: ["account", "list", "PRIVATE_ARG"],
  } };
  const cases = [
    ...["ACCOUNT_SETUP_REQUIRED", "ACCOUNT_SELECTION_REQUIRED", "ACCOUNT_NOT_BOUND", "ACCOUNT_GUEST_UNAVAILABLE"]
      .map(code => [new SkillAccountSelectionError(code), "account_selection", code]),
    ...["ACCOUNT_NOT_BOUND", "ACCOUNT_CATALOGUE_CONFLICT", "ACCOUNT_SESSION_ACTIVE"]
      .map(code => [new SkillAccountError(code), "account_catalogue", code]),
    [new SkillAccountCommandError("ACCOUNT_OPERATION_INVALID"), "account_command", "ACCOUNT_OPERATION_INVALID"],
    [new SkillAccountCommandError("ACCOUNT_ARGUMENTS_INVALID", "list"), "account_command", "ACCOUNT_ARGUMENTS_INVALID"],
    [new SkillAccountImportError("process_start", { causeCode: "ENOENT" }), "account_import", "ACCOUNT_IMPORT_PROCESS_START_ENOENT"],
    [new SkillAccountImportError("process_signal", { signal: "SIGTERM" }), "account_import", "ACCOUNT_IMPORT_PROCESS_SIGNAL_SIGTERM"],
    [new SkillAccountImportError("process_start", { causeCode: "UNKNOWN" }), "account_import", "ACCOUNT_IMPORT_PROCESS_START"],
    [new SkillAccountImportError("process_signal", { signal: "PRIVATE_SIGNAL" }), "account_import", "ACCOUNT_IMPORT_PROCESS_SIGNAL"],
    [new SkillAccountImportError("process_exit", { exitCode: 0xc0000005 }), "account_import", "ACCOUNT_IMPORT_PROCESS_EXIT"],
  ];
  const samples = [];
  for (const [error, stage, reason] of cases) {
    let calls = 0;
    const selection = error instanceof SkillAccountSelectionError;
    const runBridge = async () => {
      calls++;
      throw Object.assign(new Error("PRIVATE_CAUSE"), {
        code: selection ? ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT : ACCOUNT_DIAGNOSTIC_BRIDGE_EXIT,
        stderr: "PRIVATE_WARNING\nОшибка: " + formatBridgeCommandError(error, "skill") + "\n",
      });
    };
    const failure = await executeTrelioWorkspaceActionOperation("https://fixture.invalid", input, { runBridge }).catch(e => e);
    assert.equal(calls, 1);
    assert.equal(failure.code, "TRELIO_WORKSPACE_ACTION_FAILED");
    assert.equal(failure.details.nextCall, undefined, "telemetry must not expand the exact recovery condition");
    assert.equal(failure.diagnosticCode, "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED");
    const sample = buildDiagnosticObservation("continue_trelio_workspace_action", input, failure.diagnosticCode);
    addDiagnosticDetail(sample.outcomes[0], readDiagnosticDetail(failure), sample);
    assert.deepEqual(sample.outcomes[0].details, [{ kind: "account", stage, reason, count: 1 }]);
    assert.ok(isDiagnosticObservation(sample));
    samples.push(sample);
  }
  const original = structuredClone(samples);
  const stages = contract.detailEvidence.accountStages, reasons = contract.detailEvidence.accountReasons;
  for (const [detailAccountStages, detailAccountReasons, retained] of [
    [stages, reasons, samples.length], [undefined, undefined, 3], [undefined, reasons, 3], [stages, undefined, 3],
    [["account_selection"], reasons, 4], [stages, [], 0],
  ]) {
    let posted;
    const send = createObservationTransport({ readToken: async () => "fixture", fetchImpl: async (url, options) => {
      if (url.pathname.endsWith("capabilities")) return Response.json({ schemaVersion: 2, errorCodes: contract.errorCodes,
        detailEvidenceVersion: 1, detailEvidenceKinds: ["account"], detailAccountStages, detailAccountReasons });
      posted = JSON.parse(options.body).samples;
      return new Response(null, { status: 204 });
    } });
    await send("https://fixture.invalid", samples);
    const expected = structuredClone(original);
    for (const sample of expected.slice(retained)) delete sample.outcomes[0].details;
    assert.deepEqual(posted, expected, "keep all UUIDs/counts and strip only unsupported details");
    assert.doesNotMatch(JSON.stringify(posted), /PRIVATE|example-skill|exitCode|causeCode|revision|usage/);
    assert.deepEqual(samples, original);
  }
});

test("only negotiated host guards and complete bridge transports explain their own failed skill run", async t => {
  // Reject an injected stdin flag before the bridge can resolve a package.
  // The exact same host command keeps exit 1 outside the private MCP channel.
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-skill-guard-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const script = fileURLToPath(new URL("../host-runtime/scripts/trelio-workspace.mjs", import.meta.url));
  const launch = enabled => spawnSync(process.execPath, [script, "skill", "run", "--", "--input-stdin"], {
    cwd: home, encoding: "utf8", env: { HOME: home, USERPROFILE: home, CODEX_HOME: home, TRELIO_CONFIG_HOME: home,
      TRELIO_CACHE_HOME: home, TRELIO_BRIDGE_ACCOUNT_DIAGNOSTICS: enabled ? "1" : "" },
  });
  const direct = launch(false), child = launch(true);
  assert.equal(direct.status, 1);
  assert.equal(direct.stderr, "Ошибка: SKILL_INPUT_UNSUPPORTED\n");
  assert.equal(child.status, ACCOUNT_DIAGNOSTIC_BRIDGE_EXIT);
  assert.equal(child.stderr, "\n" + direct.stderr);
  const input = { schemaVersion: 1, operation: "skill_run", parameters: {
    companyId: randomUUID(), releaseId: randomUUID(), skillId: "example-skill", arguments: ["inspect"],
  } };
  const observe = async (code, stderr, options = {}) => {
    let calls = 0;
    const runBridge = async () => {
      calls++;
      throw Object.assign(new Error("PRIVATE"), { code, stderr, ...options });
    };
    const failure = await executeTrelioWorkspaceActionOperation("https://fixture.invalid", input, { runBridge }).catch(e => e);
    assert.equal(calls, 1);
    assert.equal(failure.details.nextCall, undefined);
    const sample = buildDiagnosticObservation("continue_trelio_workspace_action", input, failure.diagnosticCode ?? failure.code);
    addDiagnosticDetail(sample.outcomes[0], readDiagnosticDetail(failure), sample);
    assert.ok(isDiagnosticObservation(sample));
    assert.doesNotMatch(JSON.stringify(sample), /PRIVATE/u);
    return sample.outcomes[0].details?.[0];
  };
  for (const reason of contract.detailEvidence.skillGuardReasons) {
    const stderr = "PRIVATE" + child.stderr.replace("SKILL_INPUT_UNSUPPORTED", reason);
    assert.deepEqual(await observe(child.status, stderr), { kind: "skill_guard", stage: "skill_run", reason, count: 1 });
    assert.equal(await observe(1, stderr), undefined);
    assert.equal(await observe(child.status, stderr.slice(0, -1)), undefined);
    assert.equal(await observe(child.status, stderr, { signal: "SIGTERM" }), undefined);
  }
  const transport = causeCode => "Ошибка: " + JSON.stringify({ code: "TRELIO_BRIDGE_TRANSPORT_FAILED",
    details: { phase: "api_request", causeCode, proxy: "PRIVATE" } }) + "\n";
  for (const reason of contract.detailEvidence.bridgeTransportReasons)
    assert.deepEqual(await observe(1, transport(reason)), { kind: "bridge_transport", stage: "api_request", reason, count: 1 });
  assert.equal(await observe(1, transport("PRIVATE")), undefined);
  assert.equal(await observe(1, transport("ECONNRESET"), { killed: true }), undefined);
  assert.equal(await observe(1, transport("ECONNRESET").slice(0, -1)), undefined);
});

test("a provider lookalike, another exit or a partial account frame cannot certify a host refusal", () => {
  const code = ACCOUNT_DIAGNOSTIC_BRIDGE_EXIT;
  const stderr = "Ошибка: " + formatBridgeCommandError(new SkillAccountImportError("invalid_json"), "skill") + "\n";
  for (const input of [
    { code: 1, stderr }, { code: ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT, stderr }, { code, stderr, signal: "SIGINT" },
    { code, stderr, killed: true }, { code, stderr: stderr.slice(0, -1) }, { code, stderr: stderr + "another refusal\n" },
    { code, stderr: stderr.replace("invalid_json", "PRIVATE") }, { code, stderr: stderr.replace("{", '{"extra":true,') },
    { code, stderr: "Ошибка: ACCOUNT_SETUP_REQUIRED\n" }, { code, stderr: "Ошибка: ACCOUNT_PRIVATE\n" },
    { code, stderr: "Ошибка: " + "PRIVATE".repeat(2000) + "\n" },
  ]) assert.equal(bridgeAccountEvidence(input), null);
  // A normal provider exit must not even inspect the untrusted stream.
  assert.equal(bridgeAccountEvidence({ code: 1, get stderr() { assert.fail("read provider output"); } }), null);
});

test("native review refusals keep the same closed code in structured and text-only responses", () => {
  for (const [tool, code] of [
    ["render_task_proposals", "TASK_REVIEW_COMPLETION_INVALID"],
    ["render_task_proposals", "TASK_REVIEW_COMPLETION_STALE"],
    ["create_task", "TASK_CREATION_REVIEW_CHANGED"],
    ["work_review_action", "REVIEW_DECISION_MISMATCH"],
    ["change_app_action", "CHANGE_REVIEW_CHANGED"],
    ["update_task_status", "DELEGATION_UNAVAILABLE"],
  ]) {
    const textOnly = { isError: true, _meta: { "trelio/diagnosticCode": code } };
    assert.equal(nativeMcpDiagnosticCode(textOnly, tool), code);
    const result = { isError: true, structuredContent: { code, retryable: false } };
    assert.equal(buildDiagnosticObservation(tool, {}, nativeMcpDiagnosticCode(result, tool)).outcomes[0].code, code);
  }
});

test("skill refusals distinguish missing, unreviewed and private evidence without copying output", async () => {
  const exit = skillRuntimeExitError(1);
  const frame = "\nОшибка: " + JSON.stringify(exit) + "\n";
  const invocation = { operation: "skill_run", parameters: { skillId: "google-editors-web" } };
  const failed = JSON.stringify({ schemaVersion: 1, state: "error", code: "EDITORS_RANGE_INVALID", error: "PRIVATE" });
  for (const [stdout, stderr, reason] of [
    [failed, "", "EDITORS_RANGE_INVALID"], ["", failed, "EDITORS_RANGE_INVALID"],
    [failed, failed, "REFUSAL_AMBIGUOUS"], ["", "", "REFUSAL_EMPTY"],
    [failed + "PRIVATE", "", "REFUSAL_INVALID_FRAME"], ["", "я".repeat(33000), "REFUSAL_OVERSIZED"],
    ['{"ok":false}', "", "REFUSAL_CODE_MISSING"], ['{"ok":true,"code":"EDITORS_RANGE_INVALID"}', "", "REFUSAL_INVALID_FRAME"],
    ['{"ok":false,"code":"EDITORS_PRIVATE"}', "", "REFUSAL_CODE_UNREVIEWED"],
    ['{"ok":false,"code":"REFUSAL_EMPTY"}', "", "REFUSAL_CODE_UNREVIEWED"],
  ]) {
    const error = { code: 1, stderr: stderr + frame, stdout };
    assert.deepEqual(workspaceProcessEvidence(exit.details, error, invocation), {kind: "skill", stage: "skill_run", reason});
    assert.equal(workspaceProcessEvidence(exit.details, {...error, killed: true}, invocation).reason, "REFUSAL_INCOMPLETE");
    assert.equal(workspaceProcessEvidence(exit.details, error, { operation: "secret_exec" }).reason, "REFUSAL_PROTECTED");
  }
  const sample = buildDiagnosticObservation("continue_trelio_workspace_action", invocation, exit.diagnosticCode);
  const evidence = {kind: "skill", stage: "skill_run", reason: "EDITORS_RANGE_INVALID", count: 1};
  sample.outcomes[0].details = [evidence];
  assert.equal(isDiagnosticObservation(sample), true);
  const original = JSON.stringify(sample);
  for (const kinds of [[], ["process"], ["process", "skill"]]) {
    let delivered;
    const send = createObservationTransport({readToken: async () => "synthetic", fetchImpl: async (url, options) => {
      if (url.pathname.endsWith("capabilities")) return Response.json({schemaVersion: 2, errorCodes: contract.errorCodes,
        detailEvidenceVersion: 1, detailEvidenceKinds: kinds});
      delivered = JSON.parse(options.body).samples[0];
      return new Response(null, {status: 204});
    }});
    await send("https://fixture.invalid", [sample]);
    assert.equal(delivered.id, sample.id);
    assert.equal(delivered.outcomes[0].count, 1);
    assert.deepEqual(delivered.outcomes[0].details, kinds.includes("skill") ? [evidence] :
      kinds.includes("process") ? [{...evidence, kind: "process", reason: "unknown"}] : undefined);
    assert.equal(JSON.stringify(sample), original);
  }
  sample.outcomes[0].code = "OK";
  assert.equal(isDiagnosticObservation(sample), false);
});

const skillDiagnostic = code => ({
  contract: "trelio.skill-diagnostic/v1", code, category: "runtime", operationKind: "read",
  operation: "probe", stage: "request", outcome: "confirmed_failed",
  checks: [{ check: "REQUEST", result: "failed" }], evidence: {},
  versions: { skill: "1.0.0", host: null, platform: "unknown" },
  recovery: { action: "read_status", retry: "forbidden", diagnosticComplete: true },
});
const observedRefusal = (skillId, payload, { pipe = "stdout", exitCode = 1 } = {}) => {
  const exit = skillRuntimeExitError(exitCode);
  const output = JSON.stringify(payload);
  const stderr = (pipe === "stderr" ? output : "") + "\nОшибка: " + formatBridgeCommandError(exit) + "\n";
  const error = { code: 1, stdout: pipe === "stdout" ? output : "", stderr };
  return workspaceProcessEvidence(parseProcessDiagnostic(stderr), error, { operation: "skill_run", parameters: { skillId } });
};

test("only reviewed Telegram bootstrap pairs cross the bridge with a complete diagnostic", () => {
  const code = "TELEGRAM_BOOTSTRAP_FAILED";
  const raw = { ok: false, code, diagnostic: skillDiagnostic(code), message: "PRIVATE" };
  const project = frame => {
    const failure = skillSetupExitError(2, { skillId: "telegram-mtproto", stderr: JSON.stringify(frame),
      validateDiagnostic: isCompleteSkillDiagnostic });
    const serialized = formatBridgeCommandError(failure);
    assert.doesNotMatch(serialized, /PRIVATE/u);
    return projectDiagnosticDetail(processDiagnosticEvidence(parseProcessDiagnostic("Ошибка: " + serialized))).reason;
  };
  for (const [stage, reasons] of [["venv", ["creation_failed"]], ...["build_tools", "provider_sdk"].map(name =>
    [name, ["timeout", "launch_failed", "registry_unavailable", "install_failed"]])]) {
    for (const reason of reasons) {
      const expected = "TELEGRAM_BOOTSTRAP_" + stage.toUpperCase() + "_" + reason.toUpperCase();
      const frame = { ...raw, details: { stage, reason, output: "PRIVATE" } };
      assert.equal(project(frame), expected);
      assert.equal(observedRefusal("telegram-mtproto", frame).reason, expected);
      assert.equal(observedRefusal("other", frame).reason, "REFUSAL_CODE_UNREVIEWED");
      assert.equal(project({ ...frame, code: expected, diagnostic: skillDiagnostic(expected) }), "unknown");
      assert.equal(project({ ...frame, diagnostic: undefined }), "unknown");
      assert.equal(project({ ...frame, success: true }), "unknown");
    }
  }
  for (const details of [{}, { stage: "venv", reason: "timeout" }, { stage: "build_tools", reason: ["timeout"] }])
    assert.equal(project({ ...raw, details }), code);
});

test("IMAP distinguishes typed causes and response codes without interpreting the server message", () => {
  for (const stage of ["connection", "authentication"]) {
    const code = "email_imap_" + stage + "_failed";
    const frame = { ok: false, code, diagnostic: skillDiagnostic(code.toUpperCase()), error: "PRIVATE" };
    const imap = { stage, status: null, responseCode: null, responseTextOmitted: true, automaticRetryAllowed: false };
    const project = extra => observedRefusal("email-imap-smtp", { ...frame, imap: { ...imap, ...extra } }).reason;
    for (const reasonCode of ["dns_failure", "timeout", "connection_refused", "certificate_verification_failed",
      "tls_failure", "invalid_encoding", "disconnected", "protocol_error"]) {
      const exact = "EMAIL_IMAP_" + reasonCode.toUpperCase();
      assert.equal(project({ reasonCode }), exact);
      assert.equal(observedRefusal("email-imap-smtp", { ...frame, code: exact, diagnostic: skillDiagnostic(exact) }).reason,
        "REFUSAL_CODE_UNREVIEWED");
    }
    const denied = { reasonCode: "server_rejected", status: "NO" };
    const failure = { ...frame, imap: { ...imap, ...denied, responseCode: "NOPERM" } };
    assert.equal(observedRefusal("email-imap-smtp", { ...failure, diagnostic: undefined }).reason, "EMAIL_IMAP_SERVER_NOPERM");
    assert.equal(observedRefusal("email-imap-smtp", { ...failure,
      diagnostic: { ...frame.diagnostic, category: "unknown" } }).reason, code.toUpperCase());
    assert.equal(observedRefusal("email-imap-smtp", { ...failure, state: "success" }).reason, "REFUSAL_INVALID_FRAME");
    for (const responseCode of ["AUTHENTICATIONFAILED", "AUTHORIZATIONFAILED", "EXPIRED", "PRIVACYREQUIRED",
      "CONTACTADMIN", "NOPERM", "UNAVAILABLE", "LIMIT", "SERVERBUG", "CLIENTBUG"]) {
      assert.equal(project({ ...denied, responseCode }), "EMAIL_IMAP_SERVER_" + responseCode);
    }
    for (const extra of [denied, { ...denied, responseCode: "ALERT" }, { reasonCode: "transport_failure" },
      { ...denied, status: "OK", responseCode: "NOPERM" }, { reasonCode: "timeout", stage: "preflight" },
      { reasonCode: "timeout", responseTextOmitted: false }, { reasonCode: "timeout", automaticRetryAllowed: true }])
      assert.equal(project(extra), code.toUpperCase());
  }
});

test("new WhatsApp monitor, protocol and reference codes require the reviewed adapter", () => {
  for (const code of ["MONITOR_BUFFER_PENDING", "MONITOR_DELIVERY_PENDING", "MONITOR_HISTORY_GAP",
    "MONITOR_OFFLINE_MARKER_PENDING", "MONITOR_SYNC_PENDING", "PROTOCOL_LOGIN_REQUIRED", "PROTOCOL_READ_ONLY_ON_WINDOWS",
    "REFERENCE_CHANGED", "REFERENCE_INVALID", "REFERENCE_NOT_FOUND", "PROTOCOL_NOT_SUPPORTED_ON_WINDOWS"]) {
    const frame = { ok: false, code, diagnostic: skillDiagnostic(code) };
    assert.equal(observedRefusal("whatsapp-web", frame).reason, code);
    assert.equal(observedRefusal("other-skill", frame).reason, "REFUSAL_CODE_UNREVIEWED");
  }
});

test("reviewed legacy adapters decode only their own complete failing envelope", () => {
  for (const [skill, payload, expected] of [
    ["1c-edo", { ok: false, error: { code: "credentials_empty" } }, "CREDENTIALS_EMPTY"],
    ["apple-calendar", { state: "error", code: "xml_invalid" }, "XML_INVALID"],
    ["fippo-wrapped", { state: "error", code: "WRAPPED_INPUT_INVALID" }, "WRAPPED_INPUT_INVALID"],
    ["t-bank", { error: "authorization_cancelled" }, "AUTHORIZATION_CANCELLED"],
    ["gosuslugi", { error: "account_binding_invalid" }, "ACCOUNT_BINDING_INVALID"],
    ["whatsapp-web", { error: "absolute_input_required" }, "ABSOLUTE_INPUT_REQUIRED"],
    ["gas-pravosudie", { error: "authorization_already_started" }, "AUTHORIZATION_ALREADY_STARTED"],
    ["vk-ads", { error: "account_process_alive" }, "ACCOUNT_PROCESS_ALIVE"],
    ["email-imap-smtp", { ok: false, code: "email_imap_tls_failed" }, "EMAIL_IMAP_TLS_FAILED"],
    ["iphone-mirroring", { error: "PRIVATE_CANARY", error_code: "IPHONE_MIRRORING_UNSUPPORTED_PLATFORM" }, "IPHONE_MIRRORING_UNSUPPORTED_PLATFORM"],
    ["audio-transcription", { ok: false, errorCode: "AUDIO_JOB_INVALID" }, "AUDIO_JOB_INVALID"],
    ["audio2txt", { ok: false, errorCode: "AUDIO_JOB_INVALID" }, "AUDIO_JOB_INVALID"],
    ["regru-domain-check", { schemaVersion: 1, state: "error", diagnostic: { ...skillDiagnostic("PROVIDER_RATE_LIMITED"), checks: [] } }, "PROVIDER_RATE_LIMITED"],
  ]) {
    for (const pipe of ["stdout", "stderr"]) {
      const observed = observedRefusal(skill, { ...payload, message: "PRIVATE_CANARY" }, { pipe, exitCode: 2 });
      assert.deepEqual(observed, { kind: "skill", stage: "skill_run", reason: expected }, skill);
      assert.match(observedRefusal("other-skill", payload).reason, /^REFUSAL_/u);
      assert.match(observedRefusal(skill, { ...payload, ok: true }).reason, /^REFUSAL_/u);
    }
  }
});

test("all reviewed adapters and portable v1 failures preserve exact causes without trusting private fields", () => {
  const { skillAdapters, skillReasons } = contract.detailEvidence;
  assert.ok(Object.keys(skillAdapters).length >= 49);
  for (const [skillId, codes] of Object.entries(skillAdapters)) {
    assert.ok(codes.length > 0, skillId);
    for (const code of codes) {
      assert.ok(skillReasons.includes(code), code);
      const refusal = { ok: false, code, diagnostic: skillDiagnostic(code) };
      assert.deepEqual(observedRefusal(skillId, refusal), { kind: "skill", stage: "skill_run", reason: code }, skillId);
    }
  }
  for (const code of skillReasons.filter(name => name.startsWith("SKILL_"))) {
    const diagnostic = skillDiagnostic(code);
    const refusal = { ok: false, diagnostic };
    assert.equal(observedRefusal("private-skill", refusal).reason, code);
    assert.equal(observedRefusal("private-skill", { ok: false, details: { diagnostic } }).reason, code);
    assert.equal(observedRefusal("private-skill", { ok: false, code }).reason, "REFUSAL_CODE_UNREVIEWED");
    assert.equal(observedRefusal("private-skill", { ...refusal, code: "PRIVATE_CANARY" }).reason, "REFUSAL_AMBIGUOUS");
    assert.equal(observedRefusal("private-skill", { ...refusal,
      diagnostic: { ...diagnostic, checks: [] } }).reason, "REFUSAL_CODE_UNREVIEWED");
    assert.equal(observedRefusal("private-skill", { ...refusal,
      diagnostic: { ...diagnostic, privateText: "PRIVATE_CANARY" } }).reason, "REFUSAL_INVALID_FRAME");
  }
});

test("private skills can report a known access state or transport failure without claiming a business outcome", () => {
  // The provider may keep a detailed error for its owner. The wire must carry
  // only the shared reason, even when both the skill and its error are private.
  for (const [code, context] of [
    ["SKILL_ACCESS_STATUS_UNKNOWN", { category: "access", stage: "preflight", outcome: "not_dispatched" }],
    ["SKILL_PROTECTED_PROMPT_UNAVAILABLE", { category: "setup", stage: "preflight", outcome: "not_dispatched" }],
    ["SKILL_DATA_SOURCE_UNAVAILABLE", { category: "provider", stage: "request", outcome: "unknown" }],
    ["SKILL_TLS_CERTIFICATE_ERROR", { stage: "connection", outcome: "unknown" }],
    ["SKILL_RESULT_INCOMPLETE", { stage: "verification", outcome: "unknown" }],
    ["SKILL_CONNECTION_CLOSED", { operationKind: "write", outcome: "unknown" }],
  ]) {
    const diagnostic = { ...skillDiagnostic(code), ...context };
    const frame = { ok: false, code, diagnostic, error: { code: "PRIVATE_CANARY" } };
    for (const pipe of ["stdout", "stderr"]) {
      const read = payload => observedRefusal("private-skill", payload, { pipe, exitCode: 2 });
      assert.deepEqual(read(frame), { kind: "skill", stage: "skill_run", reason: code });
      // A missing diagnosis must remain visible. Neither an explicit code
      // nor a nested local error can make an incomplete check conclusive.
      for (const partial of [
        { category: "unknown" }, { stage: "unknown" },
        { checks: [{ check: "REQUEST", result: "not_checked" }] },
        { recovery: { ...diagnostic.recovery, diagnosticComplete: false } },
      ]) {
        assert.equal(read({ ...frame, diagnostic: { ...diagnostic, ...partial } }).reason, "REFUSAL_CODE_UNREVIEWED");
      }
      assert.equal(read({ ok: false, error: frame.error }).reason, "REFUSAL_CODE_MISSING");
    }
  }
});

test("a Secret-bound signed child exports only a confirmed portable reason through the bridge", async t => {
  // Exercise real child stdio in an isolated bridge. Private output must
  // retain its original local destination, outside the TAP log and telemetry.
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-granted-skill-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const code = "SKILL_TLS_CERTIFICATE_ERROR";
  const diagnostic = skillDiagnostic(code);
  const payload = { ok: false, code, diagnostic, error: { code: "PRIVATE_CODE", message: "PRIVATE_MESSAGE" } };
  const text = JSON.stringify(payload);
  const run = async (stdout, stderr, { capabilities = ["secret-checkout"], grant = true, success = false } = {}) => {
    await fs.writeFile(path.join(directory, "child.mjs"),
      `process.stdout.write(${JSON.stringify(stdout)}); process.stderr.write(${JSON.stringify(stderr)}); process.exitCode = ${success ? 0 : 2};`);
    const options = { artifact: { skillId: "private-skill", runtimeVersion: "1.0.0",
      parsedPackage: { entrypoint: { path: "child.mjs", interpreter: "node" }, capabilities } },
      runtimeDirectory: directory, runtimeArguments: ["read"],
      executionContext: { skillId: "private-skill", companyId: randomUUID(), releaseId: randomUUID() } };
    const bridge = `
      import { runMaterializedAgentSkill, formatBridgeCommandError } from ${JSON.stringify(new URL("../host-runtime/scripts/trelio-workspace.mjs", import.meta.url).href)};
      const options = ${JSON.stringify(options)};
      if (${grant}) options.grantedEnvironment = { FIXTURE_GRANT: "PRIVATE_GRANT" };
      try { await runMaterializedAgentSkill(options); }
      catch (error) { process.stderr.write("\\nОшибка: " + formatBridgeCommandError(error) + "\\n"); process.exitCode = 1; }`;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", bridge],
      { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
    assert.equal(result.status, success ? 0 : 1);
    assert.equal(result.stdout, stdout);
    assert.equal(result.stderr.slice(0, stderr.length), stderr);
    const frame = result.stderr.slice(stderr.length);
    assert.doesNotMatch(frame, /PRIVATE|private-skill/);
    return frame;
  };
  const grantId = randomUUID();
  const action = { schemaVersion: 1, operation: "secret_exec", workingDirectory: directory,
    parameters: { grantId, executable: "trelio-workspace", arguments: ["skill", "run", "--", "read"] } };
  const observe = async (frame, invocation = action) => {
    const runBridge = async () => {
      // Remove the original child output entirely. The final typed bridge
      // frame is sufficient and a second parse of the Secret pipe is forbidden.
      throw Object.assign(new Error("fixture"), { code: 1, stdout: "PRIVATE_CANARY", stderr: frame });
    };
    const error = await executeTrelioWorkspaceActionOperation("https://fixture.invalid", invocation, { runBridge }).catch(error => error);
    const observation = buildDiagnosticObservation("continue_trelio_workspace_action", invocation, error.diagnosticCode);
    addDiagnosticDetail(observation.outcomes[0], readDiagnosticDetail(error), observation);
    assert.ok(isDiagnosticObservation(observation));
    assert.doesNotMatch(JSON.stringify(observation), /PRIVATE|private-skill/);
    return observation.outcomes[0].details?.[0]?.reason;
  };
  const frame = await run(text, "");
  assert.equal(await observe(frame), code);
  assert.equal(await observe(await run("", text)), code);
  assert.equal(await observe(frame, { ...action, operation: "secret_skill_run",
    parameters: { grantId, skill: { skillId: "private-skill", companyId: randomUUID(), releaseId: randomUUID(),
      arguments: ["read"] } } }), code);
  // Even an exact imitation of the bridge frame from another executable
  // or verb cannot turn a private output into an attributed skill failure.
  for (const parameters of [{ executable: "other" }, { arguments: ["skill", "list"] }]) {
    assert.equal(await observe(frame, { ...action, parameters: { ...action.parameters, ...parameters } }), "REFUSAL_PROTECTED");
  }
  assert.equal(await observe(frame.replace(code, "SKILL_PRIVATE_CANARY")), "REFUSAL_PROTECTED");
  assert.equal(await observe(frame.replace('"exitCode":2', '"exitCode":1')), "REFUSAL_PROTECTED");
  for (const invalid of [
    [text, text], [text, "warning"], [text + " ".repeat(65536), ""], [text, "", { capabilities: [] }],
    [text, "", { grant: false }], [JSON.stringify({ ...payload, code: "SKILL_REQUEST_TIMEOUT" }), ""],
    [JSON.stringify({ ...payload, state: "success" }), ""],
    [JSON.stringify({ ...payload, diagnostic: { ...diagnostic, category: "unknown" } }), ""],
  ]) assert.equal(await observe(await run(...invalid)), "REFUSAL_PROTECTED");
  assert.equal(await run(text, "", { success: true }), "");
});

test("protected Telegram bridge preserves reviewed refinements from old stderr without guessing", () => {
  for (const [code, category, stage, expected] of [
    ["TELEGRAM_REQUEST_FAILED", "local_session_busy", "session_lock", "TELEGRAM_LOCAL_SESSION_BUSY"],
    ["TELEGRAM_REQUEST_FAILED", "local_session_busy", "other", "TELEGRAM_REQUEST_FAILED"],
    ["TELEGRAM_SESSION_UNAVAILABLE", "session_revoked", "provider_command", "TELEGRAM_SESSION_REVOKED"],
    ["TELEGRAM_SESSION_UNAVAILABLE", "session_expired", "provider_command", "SKILL_SESSION_EXPIRED"],
    ["TELEGRAM_NETWORK_UNAVAILABLE", "timeout", "provider_command", "SKILL_REQUEST_TIMEOUT"],
    ["TELEGRAM_NETWORK_UNAVAILABLE", "connection_refused", "provider_command", "SKILL_CONNECTION_REFUSED"],
    ["TELEGRAM_NETWORK_UNAVAILABLE", "connection_reset", "provider_command", "SKILL_CONNECTION_RESET"],
  ]) {
    const stderr = JSON.stringify({ ok: false, code, details: { diagnostic: { category, stage, original: "PRIVATE_CANARY" } } });
    const error = skillSetupExitError(2, { skillId: "telegram-mtproto", stderr });
    const frame = "Ошибка: " + formatBridgeCommandError(error);
    const projected = projectDiagnosticDetail(processDiagnosticEvidence(parseProcessDiagnostic(frame)));
    assert.equal(projected?.reason, expected);
    assert.equal(projected?.kind, expected === code ? "process" : "skill");
    assert.doesNotMatch(frame, /PRIVATE_CANARY/u);
  }
});

test("the same validated visual refusal is retained under a skill exit as well as an MCP error", () => {
  const visual = { kind: "trelio.visual-browser/v1", state: "error", reason: "stale_frame" };
  const detail = observedRefusal("google-editors-web", visual);
  assert.deepEqual(detail, { kind: "visual", stage: "visual_result", reason: "stale_frame" });
  assert.equal(observedRefusal("google-editors-web", { ...visual, data: "PRIVATE_CANARY" }).reason, "REFUSAL_INVALID_FRAME");
  const sample = buildDiagnosticObservation("continue_trelio_workspace_action", { operation: "skill_run" }, "TRELIO_SKILL_RUNTIME_EXIT_1");
  sample.outcomes[0].details = [{ ...detail, count: 1 }];
  assert.equal(isDiagnosticObservation(sample), true);
  assert.equal(isDiagnosticObservation({ ...sample, operation: "open" }), false);
});

test("skill guards, cancellation, bridge transport and visual HTTP negotiate without changing UUIDs or old counts", async () => {
  const visual = { kind: "trelio.visual-browser/v1", state: "error", reason: "http_document_failure",
    httpStatus: 503, origin: "https://private.example" };
  const http = { kind: "visual_http", stage: "visual_result", reason: visual.reason, httpStatus: 503 };
  assert.deepEqual(observedRefusal("example-skill", visual), http);
  assert.deepEqual(readDiagnosticDetail(visualMcpResult(visual)), { ...http, count: 1 });
  for (const httpStatus of [undefined, null, 0, 399, 600, "500"]) assert.equal(projectDiagnosticDetail({ ...http, httpStatus }), null);
  assert.equal(projectDiagnosticDetail({ ...http, origin: visual.origin }), null);
  const sample = buildDiagnosticObservation("continue_trelio_workspace_action", { operation: "skill_run" }, null);
  for (const [code, detail] of [
    ["TRELIO_WORKSPACE_CHILD_PROCESS_FAILED", { kind: "skill_guard", stage: "skill_run", reason: "SKILL_INPUT_UNSUPPORTED" }],
    ["TRELIO_BRIDGE_TRANSPORT_FAILED", { kind: "bridge_transport", stage: "bridge_compatibility", reason: "ENOTFOUND" }],
    ["REMOTE_MCP_TOOL_CALL_CANCELLED", { kind: "skill_cancel", stage: "skill_run", reason: "client_notification" }],
    ["REMOTE_MCP_PROVIDER_ERROR", http], ["TRELIO_SKILL_RUNTIME_EXIT_1", http],
  ]) {
    const row = { code, count: 1, field: "unknown" };
    assert.equal(projectDiagnosticDetail({ ...detail, kind: [detail.kind] }), null);
    sample.outcomes.push(row);
    addDiagnosticDetail(row, detail, sample);
    assert.deepEqual(row.details, [{ ...detail, count: 1 }]);
    assert.equal(isDiagnosticObservation({ ...sample, operation: "open", outcomes: [row] }), false);
    assert.equal(isDiagnosticObservation({ ...sample, outcomes: [{ ...row, code: "OK" }] }), false);
  }
  const original = structuredClone(sample);
  const e = contract.detailEvidence;
  const advertised = { detailSkillGuardReasons: e.skillGuardReasons, detailSkillCancelReasons: e.skillCancelReasons,
    detailBridgeTransportReasons: e.bridgeTransportReasons };
  for (const [kinds, reasons] of [[e.kinds, advertised], [e.kinds, {}], [["visual"], advertised], [["process"], {}]]) {
    let posted;
    const send = createObservationTransport({ readToken: async () => "fixture", fetchImpl: async (url, options) => {
      if (url.pathname.endsWith("capabilities")) return Response.json({ schemaVersion: 2, errorCodes: contract.errorCodes,
        detailEvidenceVersion: e.version, detailEvidenceKinds: kinds, ...reasons });
      [posted] = JSON.parse(options.body).samples;
      return new Response(null, { status: 204 });
    } });
    await send("https://fixture.invalid", [sample]);
    const expected = structuredClone(original);
    if (kinds !== e.kinds || reasons !== advertised) for (const row of expected.outcomes.slice(0, 3)) delete row.details;
    if (!kinds.includes("visual_http")) {
      for (const row of expected.outcomes.slice(3)) {
        if (kinds.includes("visual")) row.details = [{ kind: "visual", stage: http.stage, reason: http.reason, count: 1 }];
        else if (row.code === "REMOTE_MCP_PROVIDER_ERROR") delete row.details;
        else row.details = [{ kind: "process", stage: "skill_run", reason: "unknown", count: 1 }];
      }
    }
    assert.deepEqual(posted, expected);
    assert.deepEqual(sample, original);
    assert.ok(isDiagnosticObservation(posted));
  }
});

test("skill cause overflow rolls over a bounded sample without losing one refusal or its count", async () => {
  const batches = [];
  const reporter = createAgentDiagnosticReporter({ origin: "https://fixture.invalid", journal: null, delayMs: 60000,
    send: async (_origin, samples) => batches.push(structuredClone(samples)) });
  const record = (exit, reason) => reporter.record("continue_trelio_workspace_action", { operation: "skill_run" },
    skillRuntimeExitError(exit).diagnosticCode, { evidence: { kind: "skill", stage: "skill_run", reason } });
  const reasons = contract.detailEvidence.skillReasons.filter(reason => reason.startsWith("SKILL_"));
  try {
    for (let exit = 1; exit <= 4; exit++) for (const reason of reasons.slice(0, 4)) record(exit, reason);
    record(4, reasons[0]); // Already counted in the sample. No extra tuple.
    for (const reason of reasons.slice(0, 5)) record(5, reason);
    await reporter.flush();
  } finally { reporter.close(); }
  const [samples] = batches;
  assert.equal(samples.length, 3);
  assert.equal(new Set(samples.map(sample => sample.id)).size, 3);
  assert.ok(samples.every(isDiagnosticObservation));
  assert.deepEqual(samples.map(sample => sample.outcomes.flatMap(row => row.details).length), [16, 4, 1]);
  const rows = samples.flatMap(sample => sample.outcomes);
  assert.equal(rows.reduce((sum, row) => sum + row.count, 0), 22);
  assert.equal(rows.flatMap(row => row.details).reduce((sum, detail) => sum + detail.count, 0), 22);
  assert.equal(rows.find(row => row.code === "TRELIO_SKILL_RUNTIME_EXIT_4").details[0].count, 2);
});

test("strict old and current catalogs negotiate portable reasons, operations, UUIDs and hook labels together", async () => {
  const { detailEvidence } = contract;
  const capabilities = {
    schemaVersion: 2, errorCodes: contract.errorCodes, operations: contract.operations,
    lossReasons: contract.lossReasons, tools: [...contract.localTools, ...contract.nativeTools, "runtime_hook"],
    validationFields: contract.validationFields, detailEvidenceKinds: detailEvidence.kinds,
    detailSkillReasons: detailEvidence.skillReasons, detailEvidenceVersion: detailEvidence.version,
    detailAccountStages: detailEvidence.accountStages, detailAccountReasons: detailEvidence.accountReasons,
    detailSkillGuardReasons: detailEvidence.skillGuardReasons, detailSkillCancelReasons: detailEvidence.skillCancelReasons,
    detailBridgeTransportReasons: detailEvidence.bridgeTransportReasons,
  };
  // The deployed decoder refuses oversized capabilities before reading any
  // rows. Exercise the full negotiated catalog, not a three-code fixture.
  assert.ok(Buffer.byteLength(JSON.stringify(capabilities)) <= 65536);
  const sample = operation => buildDiagnosticObservation("continue_trelio_workspace_action", { operation }, "TRELIO_SKILL_RUNTIME_EXIT_2");
  const ordinary = sample("skill_run");
  ordinary.outcomes[0].count = 3;
  ordinary.outcomes[0].details = ["EDITORS_RANGE_INVALID", "SKILL_ACCESS_DENIED", "SKILL_REQUEST_TIMEOUT"]
    .map(reason => ({ kind: "skill", stage: "skill_run", reason, count: 1 }));
  const secret = sample("secret_skill_run");
  secret.outcomes[0].details = [{ kind: "skill", stage: "skill_run", reason: "REFUSAL_PROTECTED", count: 1 }];
  const hook = buildDiagnosticObservation("runtime_hook", { operation: "PreToolUse" }, "OK", { boundary: "hook" });
  const samples = [ordinary, secret, hook];
  const original = JSON.stringify(samples);
  for (const [catalog, expected] of [
    [capabilities, ["EDITORS_RANGE_INVALID", "SKILL_ACCESS_DENIED", "SKILL_REQUEST_TIMEOUT"]],
    [{ ...capabilities, operations: undefined, detailSkillReasons: undefined }, ["EDITORS_RANGE_INVALID", "REFUSAL_CODE_UNREVIEWED"]],
    [{ ...capabilities, detailSkillReasons: ["SKILL_ACCESS_DENIED", "REFUSAL_CODE_UNREVIEWED", "PRIVATE_CANARY"] },
      ["REFUSAL_CODE_UNREVIEWED", "SKILL_ACCESS_DENIED"]],
  ]) {
    let delivered;
    const send = createObservationTransport({ readToken: async () => "synthetic", fetchImpl: async (url, options) => {
      if (url.pathname.endsWith("capabilities")) return Response.json(catalog);
      delivered = JSON.parse(options.body).samples;
      return new Response(null, { status: 204 });
    } });
    await send("https://fixture.invalid", samples);
    assert.deepEqual(delivered.map(s => s.id), samples.map(s => s.id));
    assert.ok(delivered.every(isDiagnosticObservation));
    const row = delivered[0].outcomes[0];
    assert.deepEqual(row.details.map(detail => detail.reason), expected);
    assert.equal(row.details.reduce((n, detail) => n + detail.count, 0), 3);
    assert.equal(delivered[1].operation, catalog.operations ? "secret_skill_run" : "unknown");
    assert.deepEqual(delivered[2], hook);
    assert.equal(JSON.stringify(samples), original);
  }
});
