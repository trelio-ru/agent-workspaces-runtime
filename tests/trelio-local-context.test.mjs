import { MCP_TASK_READ_MAX_RESULT_BYTES, measureMcpTaskReadResultBytes, fitsMcpTaskReadResult, buildLocalTaskReadToolResult } from "../host-runtime/scripts/trelio-task-read-budget.mjs";
import assert from "node:assert/strict";
import { attachLocalContextNextCall, handleToolCall } from "../host-runtime/scripts/trelio-remote-mcp.mjs";
import crypto from "node:crypto";
import { execFile, fork } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { Readable } from "node:stream";
import { assertSkillBrowserTextSupported, assertSkillInputSupported, parseBrowserControllerArguments, readSkillBrowserText, readSkillInput } from "../host-runtime/scripts/trelio-browser-session.mjs";
import { createWorkspaceTextChunkSearchPlan } from "../host-runtime/scripts/trelio-workspace-text-chunks.mjs";

import {
  hydrateNativeReadWithRevisionRefresh, hydrateLocalActionMirror, prepareLocalActionContext, canonicalizeLocalProposalTarget, usesFreshExactTaskRead, readFreshExactTaskContext, localReadActionNeedsMirror,
  exactWorkspaceReadId, exactCompanyFetchLocator, readFreshExactWorkspaceContext,
  exactContextDocumentReadLocator, readFreshExactContextDocument,
  buildStableCompanyMirror, readFullCompanyContextGeneration, readNarrowCompanyContext,
  createHumanCompanySearchReader, createDecryptedMirrorCache, readIsolatedProjection, selectActionEvidence, projectMirrorEvidence,
  isHumanCompanySearch,
  createEncryptedSearchFileCache,
  assertLocalAgentInstructionPublicationWithinLimit,
  assertHydratedLocalProposalPublicationMatches,
  applyLocalProposalAction,
  canonicalizeProposalTargetFromMirror,
  TRELIO_LOCAL_MIRROR_MEMORY_TTL_SECONDS,
  TrelioLocalContextError,
  TRELIO_LOCAL_ACTION_TOOL,
  TRELIO_LOCAL_PROPOSAL_RENDER_TOOL,
  TRELIO_LOCAL_PROPOSAL_RESOURCE_URI,
  TRELIO_WORKSPACE_ACTION_TOOL,
  WORKSPACE_RUN_AUTO_HEARTBEAT_INTERVAL_MS,
  buildEncryptedRestoreHandoffArguments,
  buildLocalCancelledRunReceipt,
  buildLocalTaskAttachmentStreamRequest,
  openMessengerFileResponse,
  buildLocalMeetingTranscriptArguments,
  buildLocalMarkdownDocument,
  buildLocalProposalPublicationDocument,
  buildProposalValueMarkers,
  buildTrelioWorkspaceActionInvocation,
  buildWorkspaceBridgeProcessArguments,
  classifyWorkspaceRunLeaseFailure,
  createWorkspaceRunHeartbeatManager,
  fetchMirrorResult,
  findPreparedEncryptedRestoreRun,
  getWorkspaceFileFromMirror,
  handleNativeLocalContextRead,
  handleTrelioWorkspaceActionOperation,
  hydrateChangedCompanyMirrorRecords,
  isLocalProjectionRevisionConflict,
  listCompanyContextMirror,
  localActionMayMutateCompanyContext,
  materializeHistoricalWorkspaceTreeForRestore,
  inspectLocalWorkspaceRevisionDiff,
  prepareLocalTaskAttachmentUploadSession,
  prepareLocalProposalBundle,
  prepareLocalTaskReviewCompletions,
  readLocalWorkspaceRevisionFile,
  readLocalMeetingTranscriptFile,
  protectLocalActionArguments,
  readLocalCompanyMirrorMutationToken,
  readLocalProjectionWithRevisionRefresh,
  rebuildHydratedLocalActionTaskDocuments,
  resolveMirrorPaths,
  resolveLocalProposalPreparation,
  runLocalProcess,
  searchCompanyContextMirror,
  searchAgentSecretsFromMirror,
  searchWorkspaceFilesFromMirror,
  selectEncryptedProposalFilesFromManifest,
  signalLocalCompanyMirrorMutation,
  stageLocalTaskAttachmentUpload,
  uploadLocalTaskAttachmentStream,
  uploadLocalImportFiles,
  uploadLocalTaskAttachmentPayloads,
  uploadLocalActionPayloads,
} from "../host-runtime/scripts/trelio-local-context.mjs";

test("human search preparation excludes task-only reads, exact fetches and every write", () => {
  assert.equal(isHumanCompanySearch({ operation: "native_read", nativeTool: "search" }), true);
  assert.equal(isHumanCompanySearch({ operation: "native_read", nativeTool: "search_agent_workspace_files" }), true);
  for (const nativeTool of ["search_tasks", "get_task", "fetch", "create_task", "create_comment", "unknown"])
    assert.equal(isHumanCompanySearch({ operation: "native_read", nativeTool }), false);
  assert.equal(isHumanCompanySearch({ operation: "arbitrary", nativeTool: "search" }), false);
});

test("human full search accepts a compact generation or an existing server's manifest in one request", async t => {
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  const origin = "https://synthetic.invalid", generation = "a".repeat(64);
  const success = { schemaVersion: 1, kind: "company_context_generation", generation };
  const legacy = { schemaVersion: 2, provider: "local_company_context", company: { slug: "acme" }, generation };
  const replies = [
    [200, success],
    [200, legacy],
    [200, { ...success, schemaVersion: 2 }],
    [200, { ...success, searchDocuments: [] }],
    [200, { ...legacy, projection: "tasks" }],
    [200, { ...legacy, company: { slug: "other" } }],
    [403, { code: "SCOPE_DENIED" }],
  ];
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), `${origin}/api/agent-workspaces/company-context/acme/manifest`);
    assert.equal(new Headers(options.headers).get("x-trelio-context-check"), "generation-v1");
    const [status, body] = replies[calls++];
    return new Response(JSON.stringify(body), { status });
  };
  const read = () => readFullCompanyContextGeneration({ origin, token: "synthetic", companySlug: "acme" });
  assert.deepEqual(await read(), { generation });
  assert.deepEqual(await read(), { generation });
  for (let i = 0; i < 4; i++) await assert.rejects(read(), { code: "LOCAL_CONTEXT_INVALID_MANIFEST" });
  await assert.rejects(read(), { statusCode: 403 });
  assert.equal(calls, replies.length, "No invalid or denied response triggers a fallback request");
});

test("isolated human search scans a 320-MiB corpus without blocking MCP or copying it into the parent", { timeout: 120_000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-large-human-search-"));
  const source = new URL("../host-runtime/scripts/trelio-local-context.mjs", import.meta.url).href;
  const fixture = path.join(root, "reader.mjs");
  // Only synthetic public text is generated inside the real child. Import the
  // actual index/ranking implementation, rather than a fake delayed result.
  await fs.writeFile(fixture, `import { searchCompanyContextMirror } from ${JSON.stringify(source)};
let mirror;
process.on('message', message => {
  if(message.type==='cancel'){process.exit(0);return;}
  process.send({id:message.id,type:'progress',stage:'searching'});
  if(message.input.arguments.queries[0]==='failure'){
    process.send({id:message.id,type:'failure',code:'TRELIO_BACKEND_HTTP_5XX',message:'PRIVATE_ERROR_CANARY'});return;
  }
  if(message.input.arguments.queries[0]==='stall'){for(;;){}}
  if(!mirror){
    const part='neutral background words '.repeat(3000).slice(0,65536);
    const documents=Array.from({length:320},(_,file)=>({name:'source-'+file+'.txt',path:'source-'+file+'.txt',text:'',
      sizeBytes:16*65536,contentType:'text/plain',chunks:Array.from({length:16},(_,index)=>({index,isLast:index===15,
        text:part+(file===319&&index===15?' unique terminal needle ':'')}))}));
    mirror={company:{id:'synthetic',slug:'synthetic',name:'Synthetic'},generation:'a'.repeat(64),serverGeneration:'a'.repeat(64),
      createdAt:'2026-11-09T00:00:00Z',searchDocuments:[],tasks:[],projects:[],workspaceEntries:[],
      workspaces:[{id:'synthetic-workspace',acceptedHead:'b'.repeat(40),scopeType:'project',scopeKey:'synthetic',documents}]};
  }
  const result=searchCompanyContextMirror(mirror,message.input.arguments.queries,5);
  process.send({id:message.id,type:'result',value:{generation:mirror.serverGeneration,result}});
});`);
  let starts = 0, sawProgress, loopTurns = 0;
  const progress = new Promise(resolve => { sawProgress = resolve; });
  const reader = createHumanCompanySearchReader({ spawnReader: () => { starts++; return fork(fixture, [], {
    execArgv: ["--max-old-space-size=2048"], stdio: ["ignore", "ignore", "ignore", "ipc"],
    env: { ...process.env, HOME: root, USERPROFILE: root, CODEX_HOME: root },
  }); } });
  t.after(async () => { await reader.close(); await fs.rm(root, { recursive: true, force: true }); });
  const clock = setInterval(() => loopTurns++, 5);
  t.after(() => clearInterval(clock));
  const input = { companySlug: "synthetic", operation: "native_read", nativeTool: "search", arguments: { queries: ["unique terminal needle"] } };
  const read = reader.execute("https://synthetic.invalid", input, { binding: "synthetic-recipient" }, { onProgress: sawProgress });
  await progress;
  const before = loopTurns;
  const result = await read;
  clearInterval(clock);
  assert.ok(loopTurns > before, "MCP event loop remains available during actual indexing/matching");
  assert.equal(result.result.results.length, 1);
  assert.match(result.result.results[0].id, /source-319/u, "Read through the last file, beyond the former incident's corpus size");
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 8192, "Only the bounded answer crosses the process boundary");
  assert.deepEqual(await reader.execute("https://synthetic.invalid", input, { binding: "synthetic-recipient" }), result);
  assert.equal(starts, 1, "Warm questions reuse one reader instead of decrypting another whole snapshot");
  const deadline = new AbortController();
  const reason = Object.assign(new Error("Synthetic original deadline"), { code: "LOCAL_CONTEXT_SEARCH_TIMEOUT" });
  let stallStarted;
  const stalled = new Promise(resolve => { stallStarted = resolve; });
  const stopped = reader.execute("https://synthetic.invalid", { ...input, arguments: { queries: ["stall"] } }, { binding: "synthetic-recipient" },
    { signal: deadline.signal, onProgress: stallStarted });
  await stalled;
  deadline.abort(reason);
  await assert.rejects(stopped, failure => failure === reason, "The original operation deadline stops a CPU-bound real child and remains the reported cause");
  assert.equal(starts, 1, "Cancellation never restarts the reader automatically");
  await assert.rejects(reader.execute("https://synthetic.invalid", { ...input, arguments: { queries: ["failure"] } }, { binding: "synthetic-recipient" }), failure => {
    assert.equal(failure.code, "TRELIO_BACKEND_HTTP_5XX");
    assert.doesNotMatch(failure.message, /PRIVATE_ERROR_CANARY/u);
    return true;
  });
  assert.equal(starts, 2, "Only the explicit next read creates a new child after cancellation");
});
import {
  COMPANY_ENCRYPTION_PQ_SUITE,
  COMPANY_ENCRYPTION_SUITE,
  createAgentEncryptionDevice,
  decryptCompanyPayload,
  decryptFileFromCompanyContainerBytes,
} from "../host-runtime/scripts/trelio-company-encryption.mjs";
import {
  TrelioApiError,
  BridgeTransportError,
  hydrateAgentCompanyEncryptedJson,
  resolveCompanyContextMutationMarkerPath,
} from "../host-runtime/scripts/trelio-workspace.mjs";

const execFileAsync = promisify(execFile);

const actionWorkspaceId = "11111111-1111-4111-8111-111111111111";
const actionRunId = "22222222-2222-4222-8222-222222222222";
const actionReleaseId = "33333333-3333-4333-8333-333333333333";
const actionGrantId = "44444444-4444-4444-8444-444444444444";
const actionSecretId = "55555555-5555-4555-8555-555555555555";
const actionWorkingDirectory = path.resolve(os.tmpdir(), "trelio-action-workspace");

test("browser choice stays an enum in the typed Workspace action", () => {
  const invoke = (browser) => buildTrelioWorkspaceActionInvocation({
    schemaVersion: 1, operation: "secret_browser_fill", workingDirectory: actionWorkingDirectory,
    parameters: { grantId: actionGrantId, targetUrl: "https://example.test/login", browser },
  });
  for (const browser of ["auto", "embedded", "chrome"]) {
    assert.deepEqual(invoke(browser).argumentsList.slice(-2), ["--browser", browser]);
  }
  for (const browser of ["/arbitrary/executable", ["chrome"], "--help", null]) {
    assert.throws(() => invoke(browser));
  }
});

test("only the original native browser action can omit a private address from argv", () => {
  const invoke = browser => buildTrelioWorkspaceActionInvocation({
    schemaVersion: 1, operation: "secret_browser_fill", workingDirectory: actionWorkingDirectory,
    parameters: { grantId: actionGrantId, browser },
  });
  assert.deepEqual(invoke("embedded").argumentsList,
    ["secret", "browser-fill", "--grant", actionGrantId, "--browser", "embedded"]);
  for (const browser of ["auto", "chrome", undefined]) {
    assert.throws(() => invoke(browser));
  }
});

test("observed browser action keeps the native owner on the bridge input pipe and cannot change surfaces", async () => {
  const owner = { kind: "stdio", id: actionWorkspaceId };
  const observation = { sessionId: actionRunId, frameId: actionReleaseId, observedFrameSha256: "a".repeat(64) };
  const input = { schemaVersion: 1, operation: "secret_browser_fill", workingDirectory: actionWorkingDirectory,
    parameters: { grantId: actionGrantId, observation } };
  for (const extra of [{ targetUrl: "https://example.test" }, { browser: "chrome" },
    { observation: { ...observation, owner } }, { observation: { ...observation, observedFrameSha256: "" } }]) {
    assert.throws(() => buildTrelioWorkspaceActionInvocation({ ...input, parameters: { ...input.parameters, ...extra } }));
  }
  let calls = 0;
  const runBridge = async (_origin, argv, options) => {
    calls++;
    assert.deepEqual(argv, ["secret", "browser-fill", "--grant", actionGrantId, "--standalone-observation-input"]);
    assert.deepEqual(JSON.parse(options.input), { owner, observation });
    return { stdout: "ok", stderr: "" };
  };
  await assert.rejects(handleTrelioWorkspaceActionOperation("https://trelio.example", input, { runBridge }),
    { code: "TRELIO_BROWSER_SESSION_REQUIRED" });
  const result = await handleTrelioWorkspaceActionOperation("https://trelio.example", input, { runBridge, standaloneBrowserOwner: owner });
  assert.equal(calls, 1);
  assert.equal(JSON.stringify(result).includes(owner.id), false);
});

test("typed Workspace dispatcher covers every public bridge operation without shell input", () => {
  const actions = [
    ["doctor", { json: true }],
    ["login", {}],
    ["encryption_setup", { companySlug: "acme", json: true }],
    ["inspect", { workspaceId: actionWorkspaceId }],
    ["open", { workspaceId: actionWorkspaceId, runId: actionRunId }],
    ["status", {}, actionWorkingDirectory],
    ["heartbeat", {}, actionWorkingDirectory],
    ["context_sync", {}, actionWorkingDirectory],
    ["context_attach", { workspaceId: actionWorkspaceId }, actionWorkingDirectory],
    ["context_fetch", { path: "../context/related/source.md" }, actionWorkingDirectory],
    ["workspace_fetch", { filePaths: ["sources/main.bin"] }, actionWorkingDirectory],
    ["workspace_fetch_all", {}, actionWorkingDirectory],
    ["clean", { dryRun: true }],
    ["checkpoint", { type: "draft", summary: "Сохранить завершённую часть" }, actionWorkingDirectory],
    ["pause", {
      summary: "Сохранить результат перед решением",
      questions: ["Какой вариант выбрать?"],
      nextAction: "Продолжить после ответа",
    }, actionWorkingDirectory],
    ["finish", {
      summary: "Подготовлен и проверен итоговый материал",
      evidence: ["Проверка прошла"],
      filePaths: ["artifacts/result.md"],
      nextAction: "Проверить результат",
      taskOutcome: "work_completed",
    }, actionWorkingDirectory],
    ["submit", { message: "Сохранить результат" }, actionWorkingDirectory],
    ["skill_pack", {
      skillId: "example-skill",
      runtimeVersion: "1.2.3",
      sourceDirectory: path.resolve(os.tmpdir(), "skill-source"),
      entrypointPath: "main.mjs",
      interpreter: "node",
      outputPath: path.resolve(os.tmpdir(), "example.skillpkg"),
      capabilities: ["network"],
    }],
    ["skill_run", {
      companyId: actionWorkspaceId,
      skillId: "example-skill",
      releaseId: actionReleaseId,
      arguments: ["search", "--query", "exact phrase"],
    }],
    ["secret_exec", {
      grantId: actionGrantId,
      executable: "/usr/bin/example",
      arguments: ["--mode", "safe"],
    }, actionWorkingDirectory],
    ["secret_browser_fill", {
      grantId: actionGrantId,
      targetUrl: "https://example.com/login",
    }, actionWorkingDirectory],
    ["secret_set_file", {
      secretId: actionSecretId,
      filePath: path.resolve(os.tmpdir(), "secret-value.json"),
      format: "fields-json",
    }, actionWorkingDirectory],
  ];

  for (const [operation, parameters, workingDirectory] of actions) {
    const invocation = buildTrelioWorkspaceActionInvocation({
      schemaVersion: 1,
      operation,
      parameters,
      ...(workingDirectory ? { workingDirectory } : {}),
    });
    assert.equal(invocation.operation, operation);
    assert.equal(invocation.argumentsList.includes("trelio-workspace"), false);
    assert.equal(invocation.argumentsList.some((value) => value.includes("\0")), false);
    assert.equal(invocation.workingDirectory, workingDirectory ?? null);
  }
});

test("signed browser input reaches only the same skill's bridge stdin", async () => {
  const text = "  Поиск 🧾\nвторая строка  ";
  const command = ["type-text", "--frameId", actionRunId];
  const parameters = {
    companyId: actionWorkspaceId, skillId: "example-skill", releaseId: actionReleaseId,
    arguments: [...command, "--local-account", actionSecretId], browserText: text,
  };
  const action = { schemaVersion: 1, operation: "skill_run", parameters };
  const invocation = buildTrelioWorkspaceActionInvocation(action);
  assert.equal(invocation.browserText, text);
  assert.equal(invocation.parameters.browserText, undefined);
  assert.deepEqual(invocation.argumentsList.slice(-7),
    ["--browser-text-stdin", "--", ...command, "--local-account", actionSecretId]);
  let called = false;
  await handleTrelioWorkspaceActionOperation("https://example.test", action, {
    runBridge: async (_origin, argv, options) => {
      called = true;
      assert.deepEqual(argv, invocation.argumentsList);
      assert.equal(await readSkillBrowserText(Readable.from([Buffer.from(options.input)])), text);
      return { stdout: "fixed result" };
    },
  });
  assert.equal(called, true);

  for (const browserText of ["", " ", "\0", "\ud800", "я".repeat(4001)]) {
    assert.throws(() => buildTrelioWorkspaceActionInvocation({
      ...action, parameters: { ...parameters, browserText },
    }), { code: "TRELIO_WORKSPACE_ACTION_INVALID_INPUT" });
  }
  for (const args of [["submit"], [...command, "--inputFile", "/tmp/query.json"], ["type-text", "--frameId", "old"]]) {
    assert.throws(() => buildTrelioWorkspaceActionInvocation({
      ...action, parameters: { ...parameters, arguments: args },
    }), { code: "TRELIO_WORKSPACE_ACTION_INVALID_INPUT" });
  }
  for (const bytes of [Buffer.from([0xff]), Buffer.alloc(12001, 65)]) {
    await assert.rejects(readSkillBrowserText(Readable.from([bytes])), { code: "SKILL_BROWSER_TEXT_INVALID" });
  }
  const files = [{ path: "trelio-browser-text-input.json", bytes: Buffer.from('{"schemaVersion":1}') }];
  const manifest = { files, browserSession: {}, entrypoint: { interpreter: "node" },
    capabilities: ["browser", "local-session"] };
  assert.doesNotThrow(() => assertSkillBrowserTextSupported(manifest, command));
  for (const candidate of [{ ...manifest, files: [] }, { ...manifest, capabilities: ["browser"] }]) {
    assert.throws(() => assertSkillBrowserTextSupported(candidate, command), { code: "SKILL_BROWSER_TEXT_UNSUPPORTED" });
  }
});

test("the local MCP process delivers EOF with and without a browser text payload", async () => {
  const reader = new URL("../host-runtime/scripts/trelio-browser-session.mjs", import.meta.url).href;
  const args = ["--input-type=module", "-e", `
    import { readSkillBrowserText } from ${JSON.stringify(reader)};
    try {
      process.stdout.write(await readSkillBrowserText(process.stdin));
    } catch (error) {
      process.stderr.write(error.code);
      process.exitCode = 1;
    }
  `];
  // Both cases launch Node and read stdin through EOF. Give each child its
  // own full interval so the missing-input case reports the parser's error.
  await assert.rejects(runLocalProcess(process.execPath, args, { signal: AbortSignal.timeout(30_000) }),
    error => error.code === 1 && error.stderr === "SKILL_BROWSER_TEXT_INVALID");
  const input = "  Рабочий запрос 🧾\n";
  const result = await runLocalProcess(process.execPath, args, { input, signal: AbortSignal.timeout(30_000) });
  assert.equal(result.stdout, input);
});

test("declared structured skill input uses only the private bridge pipe", async () => {
  const packet = { action: "fill", ref: "2:3", text: "Строка 🧾\nс пробелом " };
  const args = ["page", "--session", actionRunId];
  const parameters = { companyId: actionWorkspaceId, skillId: "example-skill",
    releaseId: actionReleaseId, arguments: args, skillInput: packet };
  const action = { schemaVersion: 1, operation: "skill_run", parameters };
  const invocation = buildTrelioWorkspaceActionInvocation(action);
  assert.equal(invocation.parameters.skillInput, undefined);
  assert.deepEqual(invocation.argumentsList.slice(-5), ["--skill-input-stdin", "--", ...args]);
  let delivered = false;
  await handleTrelioWorkspaceActionOperation("https://example.test", action, {
    runBridge: async (_origin, argv, options) => {
      assert.deepEqual(argv, invocation.argumentsList);
      assert.deepEqual(await readSkillInput(Readable.from([Buffer.from(options.input)])), packet);
      delivered = true;
      return { stdout: "fixed result" };
    },
  });
  assert.equal(delivered, true);
  for (const invalid of [{ skillInput: [] }, { browserText: "conflict" }, { skillInput: "x".repeat(131072) }]) {
    assert.throws(() => buildTrelioWorkspaceActionInvocation({ ...action, parameters: { ...parameters, ...invalid } }),
      { code: "TRELIO_WORKSPACE_ACTION_INVALID_INPUT" });
  }
  await assert.rejects(readSkillInput(Readable.from([Buffer.from([0xff])])), { code: "SKILL_INPUT_INVALID" });

  const manifest = { files: [{ path: "trelio-skill-input.json",
    bytes: Buffer.from(JSON.stringify({ schemaVersion: 1, commands: [{ prefix: ["page"], kind: "json" }] })) }],
    browserSession: {}, entrypoint: { interpreter: "node" }, capabilities: ["browser", "local-session"] };
  assert.doesNotThrow(() => assertSkillInputSupported(manifest, args, packet));
  for (const [candidate, command, value] of [
    [{ ...manifest, files: [] }, args, packet], [manifest, ["unrelated"], packet],
    [manifest, [...args, "--input-file", "/tmp/example"], packet], [manifest, args, "text"],
  ]) assert.throws(() => assertSkillInputSupported(candidate, command, value), { code: "SKILL_INPUT_UNSUPPORTED" });

  const apiDeclaration = (schemaVersion, prefix = ["plan"]) => [{ path: "trelio-skill-input.json",
    bytes: Buffer.from(JSON.stringify({ schemaVersion, commands: [{ prefix, kind: "json" }] })) }];
  const apiManifest = { files: apiDeclaration(2), entrypoint: { interpreter: "node" },
    capabilities: ["network", "local-session"] };
  assert.doesNotThrow(() => assertSkillInputSupported(apiManifest, ["plan"], packet));
  for (const [candidate, command] of [
    [{ ...apiManifest, files: apiDeclaration(1) }, ["plan"]],
    [{ ...apiManifest, capabilities: ["local-session"] }, ["plan"]],
    [{ ...manifest, files: apiDeclaration(2) }, ["plan"]],
    [apiManifest, ["apply"]],
    [apiManifest, ["plan", "--input-stdin"]],
  ]) assert.throws(() => assertSkillInputSupported(candidate, command, packet), { code: "SKILL_INPUT_UNSUPPORTED" });

  const submit = ["browser-controller", "submit", actionRunId, actionSecretId];
  assert.equal(parseBrowserControllerArguments(submit, packet).skillInput, packet);
  assert.equal(parseBrowserControllerArguments([...submit, "--input-file", path.resolve("legacy.json")]).skillInput, undefined);
  assert.throws(() => parseBrowserControllerArguments(submit), { code: "BROWSER_CONTROLLER_ARGUMENTS_INVALID" });
});

test("typed checkpoint actions require canonical array fields", () => {
  const invocation = buildTrelioWorkspaceActionInvocation({
    schemaVersion: 1,
    operation: "finish",
    workingDirectory: actionWorkingDirectory,
    parameters: {
      summary: "Подготовлен итог",
      evidence: ["Проверка прошла"],
      filePaths: ["WORKSPACE_CONTEXT.md", "artifacts/result.md"],
      questions: ["Нужна ли дополнительная проверка?"],
      nextAction: "Передать результат",
      taskOutcome: "no_status_change",
    },
  });
  assert.deepEqual(invocation.argumentsList, [
    "finish",
    "--summary", "Подготовлен итог",
    "--evidence", "Проверка прошла",
    "--file", "WORKSPACE_CONTEXT.md",
    "--file", "artifacts/result.md",
    "--question", "Нужна ли дополнительная проверка?",
    "--next-action", "Передать результат",
    "--task-outcome", "no_status_change",
  ]);

  assert.throws(() => buildTrelioWorkspaceActionInvocation({
    schemaVersion: 1,
    operation: "finish",
    workingDirectory: actionWorkingDirectory,
    parameters: {
      summary: "Подготовлен итог",
      files: ["alias.md"],
    },
  }), (error) => (
    error?.code === "TRELIO_WORKSPACE_ACTION_INVALID_INPUT"
    && /parameters\.files is not supported/u.test(error.message)
  ));
  assert.throws(() => buildTrelioWorkspaceActionInvocation({
    schemaVersion: 1,
    operation: "finish",
    workingDirectory: actionWorkingDirectory,
    parameters: {
      summary: "Подготовлен итог",
      evidence: "Проверка прошла",
    },
  }), (error) => (
    error?.code === "TRELIO_WORKSPACE_ACTION_INVALID_INPUT"
    && error.diagnosticCode === "TRELIO_WORKSPACE_INPUT_WRONG_TYPE"
    && error.diagnosticField === "evidence"
  ));
});

test("action labels and native tools give bounded recovery without executing aliases", async () => {
  const hints = [
    ["turnCheck", "status", "bridge.actions.turnCheck.arguments"],
    ["turn_check", "status", "bridge.actions.turnCheck.arguments"],
    ["prepare_agent_workspace_read", "inspect", "bridge.action.arguments"],
    ["get_agent_workspace_file", "download_file", "bridge.action.arguments"],
    ["prepare_agent_secret_checkout", "secret_exec", "bridge.action.arguments"],
    ["prepare_agent_secret_browser_fill", "secret_browser_fill", "bridge.action.arguments"],
  ];
  for (const [operation, suggestedOperation, argumentSource] of hints) {
    await assert.rejects(handleTrelioWorkspaceActionOperation(
      "https://trelio.example",
      {
        schemaVersion: 1,
        operation,
        parameters: {},
        runIdentity: { workspaceId: actionWorkspaceId, runId: actionRunId },
      },
      {
        resolveRunRootDirectory: async () => assert.fail("invalid operation must not read registry"),
        runBridge: async () => assert.fail("recovery must not launch the suggested operation"),
      },
    ), (error) => {
      assert.equal(error.code, "TRELIO_WORKSPACE_ACTION_INVALID_INPUT");
      assert.deepEqual(error.details, {
        requiredAction: "execute_returned_action_arguments",
        argumentSource,
        suggestedOperation,
      });
      assert.ok(error.message.includes(`operation=${suggestedOperation}`));
      assert.ok(error.message.includes(argumentSource));
      return true;
    });
  }
});

test("unknown operation recovery never reflects arbitrary input or guesses a mutation", () => {
  const privateInput = "private-example://credential-or-content";
  assert.throws(() => buildTrelioWorkspaceActionInvocation({
    schemaVersion: 1,
    operation: privateInput,
    parameters: { privateContent: privateInput },
  }), (error) => {
    assert.equal(error.code, "TRELIO_WORKSPACE_ACTION_INVALID_INPUT");
    assert.deepEqual(error.details, {
      requiredAction: "execute_returned_action_arguments",
      argumentSource: "action.arguments",
    });
    assert.equal(JSON.stringify({ message: error.message, details: error.details }).includes(privateInput), false);
    return true;
  });
});

test("a browser preflight timeout is returned as closed metadata from the original bridge command", async () => {
  const failure = {
    code: "SECRET_BROWSER_PREFLIGHT_FAILED", stage: "preflight", phase: "native_document",
    reasonCode: "timeout", secretRequested: false, grantConsumedByAttempt: false,
    message: "PRIVATE_CANARY",
  };
  const argumentsForFill = {
    schemaVersion: 1, operation: "secret_browser_fill", workingDirectory: actionWorkingDirectory,
    parameters: { grantId: "66666666-6666-4666-8666-666666666663", targetUrl: "https://synthetic.example/login" },
  };
  let invokes = 0;
  await assert.rejects(handleTrelioWorkspaceActionOperation("https://trelio.example", argumentsForFill, {
    runBridge: async () => {
      invokes++;
      throw Object.assign(new Error("PRIVATE_CANARY"), {
        code: 1, stdout: "PRIVATE_CANARY", stderr: "Ошибка: " + JSON.stringify(failure),
      });
    },
  }), error => {
    assert.equal(error.code, "SECRET_BROWSER_PREFLIGHT_FAILED");
    assert.deepEqual(error.details, {
      stage: "preflight", phase: "native_document", reasonCode: "timeout",
      secretRequested: false, grantConsumedByAttempt: false, automaticRetry: false,
    });
    assert.doesNotMatch(error.message, /PRIVATE_CANARY/u);
    return true;
  });
  assert.equal(invokes, 1);
});

test("child transport diagnostics keep the same closed cause contract as in-process reads", async () => {
  for (const causeCode of ["ECONNRESET", "PRIVATE_CAUSE_CANARY"]) {
    let calls = 0;
    await assert.rejects(handleTrelioWorkspaceActionOperation(
      "https://trelio.example",
      { schemaVersion: 1, operation: "doctor", parameters: {} },
      { runBridge: async () => {
        calls += 1;
        throw Object.assign(new Error("PRIVATE_NATIVE_CAUSE"), {
          stderr: "Ошибка: " + JSON.stringify({
            code: "TRELIO_BRIDGE_TRANSPORT_FAILED",
            details: { phase: "api_request", causeCode, privatePath: "PRIVATE_PATH" },
          }),
        });
      } },
    ), (error) => {
      assert.equal(error.code, "TRELIO_BRIDGE_TRANSPORT_FAILED");
      assert.deepEqual(error.details, {
        operation: "doctor", phase: "api_request",
        causeCode: causeCode === "ECONNRESET" ? causeCode : "UNKNOWN",
      });
      assert.doesNotMatch(JSON.stringify(error.details), /PRIVATE/u);
      return true;
    });
    assert.equal(calls, 1);
  }
});

test("recovered turn check uses the original identity and closed status parameters", async () => {
  const runIdentity = { workspaceId: actionWorkspaceId, runId: actionRunId };
  let launched = 0;
  const status = await handleTrelioWorkspaceActionOperation(
    "https://trelio.example",
    { schemaVersion: 1, operation: "status", parameters: {}, runIdentity },
    {
      resolveRunRootDirectory: async (identity) => {
        assert.equal(identity.workspaceId, runIdentity.workspaceId);
        assert.equal(identity.runId, runIdentity.runId);
        return actionWorkingDirectory;
      },
      runBridge: async (_origin, argv) => {
        launched += 1;
        assert.deepEqual(argv, ["status"]);
        return { stdout: '{"dirty":false}', stderr: "" };
      },
    },
  );
  assert.equal(status.operation, "status");
  assert.equal(launched, 1);
  for (const [patch, expectedCode] of [
    [{ runIdentity: { ...runIdentity, runId: "invalid" } }, "LOCAL_CONTEXT_INVALID_INPUT"],
    [{ parameters: { command: "finish" } }, "TRELIO_WORKSPACE_ACTION_INVALID_INPUT"],
  ]) {
    assert.throws(() => buildTrelioWorkspaceActionInvocation({
      schemaVersion: 1, operation: "status", parameters: {}, runIdentity, ...patch,
    }), (error) => error.code === expectedCode);
  }
});

test("run-bound actions accept an exact identity without a model-carried cwd", async () => {
  const rootDirectory = path.resolve(os.tmpdir(), "trelio-registered-run-root");
  const workspaceDirectory = path.join(rootDirectory, "workspace");
  const runIdentity = {
    workspaceId: actionWorkspaceId,
    runId: actionRunId,
  };
  const invocation = buildTrelioWorkspaceActionInvocation({
    schemaVersion: 1,
    operation: "finish",
    parameters: { summary: "Готово" },
    runIdentity,
  });
  assert.deepEqual(invocation.runIdentity, runIdentity);
  assert.equal(invocation.workingDirectory, null);
  assert.deepEqual(invocation.argumentsList, ["finish", "--summary", "Готово"]);

  let resolvedInput = null;
  let captured = null;
  const result = await handleTrelioWorkspaceActionOperation(
    "https://trelio.example/path",
    {
      schemaVersion: 1,
      operation: "finish",
      parameters: { summary: "Готово" },
      runIdentity,
      // A stale project cwd is only a disambiguation hint. It must never be
      // used as the child cwd after exact Run resolution succeeds.
      workingDirectory: actionWorkingDirectory,
    },
    {
      resolveRunRootDirectory: async (input) => {
        resolvedInput = input;
        return rootDirectory;
      },
      runBridge: async (origin, argumentsList, options) => {
        captured = { origin, argumentsList, options };
        return { stdout: "Run завершён\n", stderr: "" };
      },
    },
  );
  assert.deepEqual(resolvedInput, {
    workspaceId: actionWorkspaceId,
    runId: actionRunId,
    origin: "https://trelio.example",
    startDirectory: actionWorkingDirectory,
    exactRunOnly: true,
    selectExactWorkingDirectory: true,
  });
  assert.deepEqual(captured, {
    origin: "https://trelio.example/path",
    argumentsList: ["finish", "--summary", "Готово"],
    options: { cwd: workspaceDirectory, signal: undefined },
  });
  assert.equal(result.operation, "finish");
});

test("identity-bound actions fail before launch when the registered Run is absent", async () => {
  await assert.rejects(handleTrelioWorkspaceActionOperation(
    "https://trelio.example",
    {
      schemaVersion: 1,
      operation: "status",
      parameters: {},
      runIdentity: { workspaceId: actionWorkspaceId, runId: actionRunId },
    },
    {
      resolveRunRootDirectory: async () => null,
      runBridge: async () => assert.fail("missing Run must fail before child launch"),
    },
  ), (error) => (
    error?.code === "TRELIO_WORKSPACE_ACTIVE_RUN_REQUIRED"
    && error.details?.workspaceId === actionWorkspaceId
    && error.details?.runId === actionRunId
    && error.details?.requiredAction === "prepare_and_open_workspace_run"
  ));
});

test("folder onboarding apply stays inside the host and never reaches bridge argv", async () => {
  const parameters = {
    folderPath: actionWorkingDirectory,
    instructionTarget: "AGENTS.md",
    company: { name: "Компания", slug: "company" },
    project: { name: "Проект", slug: "project" },
    planHash: "a".repeat(64),
    userExplicitlyRequestedFolderSetup: true,
  };
  const invocation = buildTrelioWorkspaceActionInvocation({
    schemaVersion: 1,
    operation: "folder_onboarding_apply",
    parameters,
  });
  assert.equal(invocation.localRuntimeAction, true);
  assert.deepEqual(invocation.argumentsList, []);

  let bridgeCalled = false;
  let applied = null;
  const result = await handleTrelioWorkspaceActionOperation(
    "https://trelio.example",
    { schemaVersion: 1, operation: "folder_onboarding_apply", parameters },
    {
      runBridge: async () => {
        bridgeCalled = true;
        throw new Error("bridge must not run");
      },
      folderOnboardingApply: async (input) => {
        applied = input;
        return { schemaVersion: 1, status: "applied" };
      },
    },
  );
  assert.equal(bridgeCalled, false);
  assert.deepEqual(applied, parameters);
  assert.equal(result.status, "applied");

  assert.throws(() => buildTrelioWorkspaceActionInvocation({
    schemaVersion: 1,
    operation: "folder_onboarding_apply",
    parameters: { ...parameters, userExplicitlyRequestedFolderSetup: false },
  }), (error) => error?.code === "TRELIO_WORKSPACE_ACTION_INVALID_INPUT");
});

test("command-only Workspace actions are outside the current ABI", () => {
  assert.throws(() => buildTrelioWorkspaceActionInvocation({
    schemaVersion: 1,
    operation: "legacy_command",
    parameters: { command: "trelio-workspace status" },
    workingDirectory: actionWorkingDirectory,
  }), (error) => (
    error?.code === "TRELIO_WORKSPACE_ACTION_INVALID_INPUT"
    && /operation is not supported/u.test(error.message)
  ));
});

test("native folder format and authorized refresh survive the exact local apply envelope", async () => {
  for (const clientKind of ["codex", "claude-code", "cursor", "antigravity", "deepseek-harness"]) {
    const parameters = { folderPath: actionWorkingDirectory, instructionTarget: "AGENTS.md",
      company: { name: "Компания", slug: "company" }, planHash: "a".repeat(64),
      userExplicitlyRequestedInstructionRefresh: true, instructionRefreshClientKind: clientKind };
    const result = await handleTrelioWorkspaceActionOperation("https://trelio.example", {
      schemaVersion: 1, operation: "folder_onboarding_apply", parameters,
    }, {
      runBridge: async () => assert.fail("Instruction refresh must not launch a bridge child"),
      folderOnboardingApply: async (input) => { assert.deepEqual(input, parameters); return { status: "applied" }; },
    });
    assert.equal(result.status, "applied");
  }
});

test("folder apply rejects unsupported exact clients before invoking the writer", async () => {
  for (const clientKind of ["deepseek", "DeepSeek-Harness", "deepseek-harness ", "gigacode", "", null, 1, {}, []]) {
    for (const refresh of [false, true]) {
      const parameters = { folderPath: actionWorkingDirectory, instructionTarget: "AGENTS.md",
        company: { name: "Компания", slug: "company" }, planHash: "a".repeat(64),
        ...(refresh ? { userExplicitlyRequestedInstructionRefresh: true, instructionRefreshClientKind: clientKind }
          : { userExplicitlyRequestedFolderSetup: true, clientKind }) };
      await assert.rejects(handleTrelioWorkspaceActionOperation("https://trelio.example", {
        schemaVersion: 1, operation: "folder_onboarding_apply", parameters,
      }, {
        runBridge: async () => assert.fail("Invalid client must fail before a child launch"),
        folderOnboardingApply: async () => assert.fail("Invalid client must fail before the writer"),
      }), (error) => error?.code === "TRELIO_WORKSPACE_ACTION_INVALID_INPUT"
        && error.details?.failureCode === "TRELIO_WORKSPACE_INPUT_INVALID_VALUE"
        && error.details?.field === "clientKind");
    }
  }
});

test("open forwards the client-selected folder as cwd while preserving server Run identity", async () => {
  let launched;
  await handleTrelioWorkspaceActionOperation("https://trelio.example", {
    schemaVersion: 1, operation: "open", workingDirectory: actionWorkingDirectory,
    parameters: { workspaceId: actionWorkspaceId, runId: actionRunId },
  }, { runBridge: async (_origin, argumentsList, options) => {
    launched = { argumentsList, cwd: options.cwd };
    return { stdout: "fixture", stderr: "" };
  } });
  assert.deepEqual(launched, { argumentsList: ["open", "--workspace", actionWorkspaceId, "--run", actionRunId], cwd: actionWorkingDirectory });
});

test("typed Workspace dispatcher rejects undeclared flags and implicit destructive cleanup", () => {
  assert.throws(
    () => buildTrelioWorkspaceActionInvocation({
      schemaVersion: 1,
      operation: "inspect",
      parameters: { workspaceId: actionWorkspaceId, shell: "sh" },
    }),
    (error) => error?.code === "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
  );
  assert.throws(
    () => buildTrelioWorkspaceActionInvocation({
      schemaVersion: 1,
      operation: "clean",
      parameters: {},
    }),
    (error) => error?.code === "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
  );
  assert.throws(
    () => buildTrelioWorkspaceActionInvocation({
      schemaVersion: 1,
      operation: "checkpoint",
      parameters: { type: "draft", summary: "Готово" },
      workingDirectory: "relative/workspace",
    }),
    (error) => error?.code === "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
  );
  assert.throws(
    () => buildTrelioWorkspaceActionInvocation({
      schemaVersion: 1,
      operation: "secret_exec",
      parameters: {
        grantId: actionGrantId,
        executable: "/usr/bin/example",
        arguments: [],
      },
    }),
    (error) => error?.code === "TRELIO_WORKSPACE_ACTION_INVALID_INPUT",
  );
});

test("bridge origin stays before child argv and the local handler uses the exact Node bridge route", async () => {
  const processArguments = buildWorkspaceBridgeProcessArguments(
    "https://trelio.example",
    ["secret", "exec", "--grant", actionGrantId, "--", "/usr/bin/example", "--flag"],
  );
  const separatorIndex = processArguments.indexOf("--");
  assert.deepEqual(
    processArguments.slice(separatorIndex - 2, separatorIndex + 3),
    ["--origin", "https://trelio.example", "--", "/usr/bin/example", "--flag"],
  );
  const skillArguments = buildWorkspaceBridgeProcessArguments("https://trelio.example",
    ["skill", "run", "--", "download-attachment"]);
  assert.deepEqual(skillArguments.slice(1), ["skill", "run", "--visual-attachment-diagnostics",
    "--origin", "https://trelio.example", "--", "download-attachment"]);

  let captured = null;
  const result = await handleTrelioWorkspaceActionOperation(
    "https://trelio.example",
    {
      schemaVersion: 1,
      operation: "checkpoint",
      parameters: { type: "draft", summary: "Сохранить завершённую часть" },
      workingDirectory: actionWorkingDirectory,
    },
    {
      runBridge: async (origin, argumentsList, options) => {
        captured = { origin, argumentsList, options };
        return { stdout: "Checkpoint сохранён\n", stderr: "" };
      },
    },
  );
  assert.deepEqual(captured, {
    origin: "https://trelio.example",
    argumentsList: [
      "checkpoint",
      "--type",
      "draft",
      "--summary",
      "Сохранить завершённую часть",
    ],
    options: { cwd: actionWorkingDirectory, signal: undefined },
  });
  assert.deepEqual(result, {
    schemaVersion: 1,
    operation: "checkpoint",
    stdout: "Checkpoint сохранён\n",
  });
  assert.equal(TRELIO_WORKSPACE_ACTION_TOOL.name, "continue_trelio_workspace_action");
  assert.equal(TRELIO_WORKSPACE_ACTION_TOOL.inputSchema.additionalProperties, false);
});

test("live MCP host renews an opened Run every twenty minutes", async () => {
  const scheduled = [];
  const calls = [];
  const manager = createWorkspaceRunHeartbeatManager({
    runBridge: async (origin, argumentsList, options) => {
      calls.push({ origin, argumentsList, options });
      return { stdout: "Heartbeat отправлен\n", stderr: "" };
    },
    resolveOpenedDirectory: async () => actionWorkingDirectory,
    scheduleTimer: (callback, delayMilliseconds) => {
      const timer = { callback, delayMilliseconds, canceled: false };
      scheduled.push(timer);
      return timer;
    },
    cancelTimer: (timer) => { timer.canceled = true; },
  });

  manager.start({
    origin: "https://trelio.example",
    workspaceId: actionWorkspaceId,
    runId: actionRunId,
    workspaceDirectory: actionWorkingDirectory,
    openArguments: ["open", "--workspace", actionWorkspaceId, "--run", actionRunId],
  });
  assert.equal(WORKSPACE_RUN_AUTO_HEARTBEAT_INTERVAL_MS, 20 * 60 * 1000);
  assert.equal(scheduled[0].delayMilliseconds, WORKSPACE_RUN_AUTO_HEARTBEAT_INTERVAL_MS);

  await scheduled[0].callback();

  assert.deepEqual(calls, [{
    origin: "https://trelio.example",
    argumentsList: ["heartbeat"],
    options: { cwd: actionWorkingDirectory },
  }]);
  assert.equal(scheduled[1].delayMilliseconds, WORKSPACE_RUN_AUTO_HEARTBEAT_INTERVAL_MS);
});

test("expired background heartbeat claims the same Run with the original open action", async () => {
  const scheduled = [];
  const calls = [];
  const openArguments = [
    "open", "--workspace", actionWorkspaceId, "--run", actionRunId,
    "--codex-navigation-input",
  ];
  const manager = createWorkspaceRunHeartbeatManager({
    runBridge: async (origin, argumentsList, options) => {
      calls.push({ origin, argumentsList, options });
      if (argumentsList[0] === "heartbeat") {
        throw Object.assign(new Error("bridge failed"), {
          stderr: "LEASE_EXPIRED: Run lease expired",
        });
      }
      return { stdout: `${actionWorkingDirectory}\n`, stderr: "" };
    },
    resolveOpenedDirectory: async (stdout) => stdout.trim(),
    scheduleTimer: (callback, delayMilliseconds) => {
      const timer = { callback, delayMilliseconds, canceled: false };
      scheduled.push(timer);
      return timer;
    },
    cancelTimer: (timer) => { timer.canceled = true; },
  });

  manager.start({
    origin: "https://trelio.example",
    workspaceId: actionWorkspaceId,
    runId: actionRunId,
    workspaceDirectory: actionWorkingDirectory,
    openArguments,
    openInput: actionReleaseId,
    openWorkingDirectory: path.dirname(actionWorkingDirectory),
  });
  await scheduled[0].callback();

  assert.deepEqual(calls.map((call) => call.argumentsList), [
    ["heartbeat"],
    openArguments,
  ]);
  assert.deepEqual(calls[1].options, { cwd: path.dirname(actionWorkingDirectory), input: actionReleaseId });
  assert.equal(manager.inspect(actionWorkingDirectory)?.recovery, null);
  assert.equal(scheduled.at(-1).delayMilliseconds, WORKSPACE_RUN_AUTO_HEARTBEAT_INTERVAL_MS);
});

test("stale fencing stops renewal without claiming over another host", async () => {
  const scheduled = [];
  const calls = [];
  const manager = createWorkspaceRunHeartbeatManager({
    runBridge: async (_origin, argumentsList) => {
      calls.push(argumentsList);
      throw Object.assign(new Error("bridge failed"), {
        stderr: "STALE_FENCING_TOKEN: another host owns the Run",
      });
    },
    resolveOpenedDirectory: async () => actionWorkingDirectory,
    scheduleTimer: (callback, delayMilliseconds) => {
      const timer = { callback, delayMilliseconds, canceled: false };
      scheduled.push(timer);
      return timer;
    },
    cancelTimer: (timer) => { timer.canceled = true; },
  });
  manager.start({
    origin: "https://trelio.example",
    workspaceId: actionWorkspaceId,
    runId: actionRunId,
    workspaceDirectory: actionWorkingDirectory,
    openArguments: ["open", "--workspace", actionWorkspaceId, "--run", actionRunId],
  });

  await scheduled[0].callback();

  assert.deepEqual(calls, [["heartbeat"]]);
  assert.equal(manager.inspect(actionWorkingDirectory)?.recovery?.reasonCode, "STALE_FENCING_TOKEN");
  await assert.rejects(
    manager.beginAction(actionWorkingDirectory, "checkpoint"),
    (error) => (
      error?.code === "TRELIO_WORKSPACE_RUN_FENCED"
      && error.details?.requiredAction === "resolve_run_owner_before_takeover"
    ),
  );
  await assert.rejects(manager.beginAction(actionWorkingDirectory, "open"),
    (error) => error?.code === "TRELIO_WORKSPACE_RUN_FENCED");
  await assert.rejects(handleTrelioWorkspaceActionOperation("https://trelio.example", {
    schemaVersion: 1,
    operation: "checkpoint",
    parameters: { type: "draft", summary: "Не перехватывать чужую lease" },
    workingDirectory: actionWorkingDirectory,
  }, {
    runBridge: async () => assert.fail("fenced Run must fail before child launch"),
    runHeartbeatManager: manager,
  }), (error) => error?.code === "TRELIO_WORKSPACE_RUN_FENCED");
  assert.equal(classifyWorkspaceRunLeaseFailure({ stderr: "prefix LEASE_EXPIRED: suffix" }), "LEASE_EXPIRED");
});

test("a prepared open recovers a stopped same-directory Run without restarting MCP", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-stopped-open-"));
  const directory = path.join(root, "workspace");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(directory);
  await fs.writeFile(path.join(root, ".trelio-run.json"), JSON.stringify({
    schemaVersion: 3, origin: "https://trelio.example",
    workspaceId: actionWorkspaceId, runId: actionRunId, workspaceDirectory: directory,
  }), { mode: 0o600 });
  const scheduled = [];
  const manager = createWorkspaceRunHeartbeatManager({
    runBridge: async (_origin, args) => {
      throw Object.assign(new Error("synthetic failure"), {
        stderr: args[0] === "heartbeat" ? "LEASE_EXPIRED" : "claim did not complete",
      });
    },
    resolveOpenedDirectory: async () => directory,
    scheduleTimer: (callback) => { const timer = { callback }; scheduled.push(timer); return timer; },
    cancelTimer: () => {},
  });
  manager.start({ origin: "https://trelio.example", workspaceId: actionWorkspaceId,
    runId: actionRunId, workspaceDirectory: directory,
    openArguments: ["open", "--workspace", actionWorkspaceId, "--run", actionRunId] });
  await scheduled[0].callback();
  assert.equal(manager.inspect(directory).recovery.reasonCode, "CLAIM_FAILED");
  let children = 0;
  const action = { schemaVersion: 1, operation: "open", workingDirectory: directory,
    parameters: { workspaceId: actionWorkspaceId, runId: actionRunId, runtimeSessionId: actionReleaseId } };

  // A failed explicit open must retain the old stop. Only the completed native
  // claim/materialisation may replace the entry; merely preparing it is not proof.
  await assert.rejects(handleTrelioWorkspaceActionOperation("https://trelio.example", action, {
    runHeartbeatManager: manager,
    runBridge: async () => { children++; throw new Error("synthetic open failure"); },
  }), (error) => error?.code === "TRELIO_WORKSPACE_ACTION_FAILED");
  assert.equal(children, 1);
  assert.equal(manager.inspect(directory).recovery.reasonCode, "CLAIM_FAILED");
  await handleTrelioWorkspaceActionOperation("https://trelio.example", action, {
    runHeartbeatManager: manager,
    runBridge: async () => { children++; return { stdout: directory + "\n", stderr: "" }; },
  });
  assert.equal(children, 2);
  assert.equal(manager.inspect(directory).recovery, null);
  assert.equal(manager.inspect(directory).stopped, false);
  const entry = await manager.beginAction(directory, "checkpoint");
  assert.ok(entry, "the same MCP manager must admit the next save");
  manager.endAction(entry);
  manager.stop(directory);
});

test("successful open registers exact persisted Run identity with the renewer", async (t) => {
  const rootDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-heartbeat-open-"));
  const workspaceDirectory = path.join(rootDirectory, "workspace");
  t.after(() => fs.rm(rootDirectory, { recursive: true, force: true }));
  await fs.mkdir(workspaceDirectory);
  await fs.writeFile(
    path.join(rootDirectory, ".trelio-run.json"),
    JSON.stringify({
      schemaVersion: 3,
      origin: "https://trelio.example",
      workspaceId: actionWorkspaceId,
      runId: actionRunId,
      workspaceDirectory,
    }),
    { mode: 0o600 },
  );
  let registered = null;
  const runHeartbeatManager = {
    beginAction: async () => null,
    endAction: () => undefined,
    markActionSuccess: () => undefined,
    recoverActionFailure: async () => ({ status: "not_applicable" }),
    start: (entry) => { registered = entry; },
  };

  await handleTrelioWorkspaceActionOperation("https://trelio.example", {
    schemaVersion: 1,
    operation: "open",
    parameters: {
      workspaceId: actionWorkspaceId,
      runId: actionRunId,
      runtimeSessionId: actionReleaseId,
    },
  }, {
    runBridge: async () => ({ stdout: `Run claimed\n${workspaceDirectory}\n`, stderr: "" }),
    runHeartbeatManager,
  });

  assert.deepEqual(registered, {
    origin: "https://trelio.example",
    workspaceId: actionWorkspaceId,
    runId: actionRunId,
    workspaceDirectory,
    openArguments: [
      "open", "--workspace", actionWorkspaceId, "--run", actionRunId,
      "--runtime-session", actionReleaseId,
    ],
    openWorkingDirectory: null,
  });

  let adopted = null;
  let marked = null;
  const adoptedEntry = { source: "persisted_metadata" };
  await handleTrelioWorkspaceActionOperation("https://trelio.example", {
    schemaVersion: 1,
    operation: "status",
    parameters: {},
    workingDirectory: workspaceDirectory,
  }, {
    runBridge: async () => ({ stdout: "Run active\n", stderr: "" }),
    runHeartbeatManager: {
      beginAction: async () => null,
      endAction: () => undefined,
      recoverActionFailure: async () => ({ status: "not_applicable" }),
      start: (entry) => {
        adopted = entry;
        return adoptedEntry;
      },
      markActionSuccess: (...argumentsValue) => { marked = argumentsValue; },
    },
  });
  assert.deepEqual(adopted, {
    origin: "https://trelio.example",
    workspaceId: actionWorkspaceId,
    runId: actionRunId,
    workspaceDirectory,
  });
  assert.deepEqual(marked, [adoptedEntry, "status", {}]);

  // A turnCheck after acceptance is a read, not proof of an active lease.
  // Re-adopting this receipt would later reclaim an already accepted Run.
  const metadataPath = path.join(rootDirectory, ".trelio-run.json");
  const activeMetadata = JSON.parse(await fs.readFile(metadataPath, "utf8"));
  for (const terminalStatus of ["accepted", "cancelled"]) {
    await fs.writeFile(metadataPath, JSON.stringify({ ...activeMetadata, terminalStatus }));
    const timers = [];
    const terminalManager = createWorkspaceRunHeartbeatManager({
      runBridge: async () => assert.fail("terminal Run must not heartbeat or reclaim"),
      resolveOpenedDirectory: async () => workspaceDirectory,
      scheduleTimer: () => { const timer = { cancelled: false }; timers.push(timer); return timer; },
      cancelTimer: (timer) => { timer.cancelled = true; },
    });
    const oldEntry = terminalManager.start({ origin: "https://trelio.example",
      workspaceId: actionWorkspaceId, runId: actionRunId, workspaceDirectory });
    await terminalManager.recoverActionFailure(oldEntry, { code: "STALE_FENCING_TOKEN" });
    await handleTrelioWorkspaceActionOperation("https://trelio.example", {
      schemaVersion: 1, operation: "status", parameters: {}, workingDirectory: workspaceDirectory,
    }, {
      runBridge: async () => ({ stdout: "Terminal Run read\n", stderr: "" }),
      runHeartbeatManager: terminalManager,
    });
    assert.equal(terminalManager.inspect(workspaceDirectory), null);
    assert.equal(timers.length, 1, "terminal status must not restart a renewal timer");
    assert.equal(timers[0].cancelled, true);
  }
  await fs.writeFile(metadataPath, JSON.stringify(activeMetadata));

  await assert.rejects(handleTrelioWorkspaceActionOperation("https://trelio.example", {
    schemaVersion: 1,
    operation: "checkpoint",
    parameters: { type: "draft", summary: "Сохранить результат" },
    workingDirectory: workspaceDirectory,
  }, {
    runBridge: async () => {
      throw Object.assign(new Error("bridge failed"), {
        stderr: "LEASE_EXPIRED: Run lease expired",
      });
    },
    runHeartbeatManager: {
      beginAction: async () => null,
      endAction: () => undefined,
      markActionSuccess: () => undefined,
      recoverActionFailure: async () => ({ status: "not_applicable" }),
      start: () => undefined,
    },
  }), (error) => (
    error?.code === "TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED"
    && error.details?.workspaceId === actionWorkspaceId
    && error.details?.runId === actionRunId
    && error.details?.requiredAction === "prepare_and_open_existing_run"
  ));
});

test("an explicit guarded open is not blocked by the previous Run's stopped renewer", async () => {
  const calls = [];
  const manager = createWorkspaceRunHeartbeatManager({
    runBridge: async (_origin, args) => {
      calls.push(args);
      throw Object.assign(new Error("old lease fenced"), { code: "STALE_FENCING_TOKEN" });
    },
    resolveOpenedDirectory: async () => actionWorkingDirectory,
    scheduleTimer: () => ({}), cancelTimer: () => undefined,
  });
  const entry = manager.start({ origin: "https://trelio.example",
    workspaceId: actionWorkspaceId, runId: actionRunId, workspaceDirectory: actionWorkingDirectory });
  await manager.recoverActionFailure(entry, { code: "STALE_FENCING_TOKEN" });
  await assert.rejects(manager.beginAction(actionWorkingDirectory, "checkpoint"),
    { code: "TRELIO_WORKSPACE_RUN_FENCED" });
  await assert.rejects(manager.beginAction(actionWorkingDirectory, "open", {
    workspaceId: actionWorkspaceId, runId: actionRunId,
  }), { code: "TRELIO_WORKSPACE_RUN_FENCED" }, "same-Run fencing is not bypassed");
  // The explicit open still runs its own server ACL/claim/local-root preflight;
  // this only retires obsolete in-memory renewal, never a file or server Run.
  assert.equal(await manager.beginAction(actionWorkingDirectory, "open", {
    workspaceId: actionWorkspaceId, runId: actionReleaseId,
  }), null);
  assert.equal(manager.inspect(actionWorkingDirectory), null);
  assert.deepEqual(calls, [], "a new open must not automatically reclaim the old Run");
});

test("encrypted local rule publications enforce company/project UTF-8 limits before encryption", () => {
  assert.deepEqual(
    assertLocalAgentInstructionPublicationWithinLimit({
      nativeTool: "plan_agent_instructions_update",
      arguments: { companySlug: "acme", instructionsMarkdown: "a".repeat((16 * 1024) - 1) },
    }),
    { sizeBytes: 16 * 1024, maxBytes: 16 * 1024 },
  );
  assert.throws(
    () => assertLocalAgentInstructionPublicationWithinLimit({
      nativeTool: "publish_agent_instructions",
      arguments: { companySlug: "acme", instructionsMarkdown: "a".repeat(16 * 1024) },
    }),
    (error) => (
      error?.code === "LOCAL_ACTION_AGENT_INSTRUCTIONS_TOO_LARGE"
      && /Лимит – 16 КиБ/u.test(error.message)
    ),
  );
  assert.deepEqual(
    assertLocalAgentInstructionPublicationWithinLimit({
      nativeTool: "publish_agent_instructions",
      arguments: {
        companySlug: "acme",
        projectSlug: "mobile",
        instructionsMarkdown: "a".repeat((8 * 1024) - 1),
      },
    }),
    { sizeBytes: 8 * 1024, maxBytes: 8 * 1024 },
  );
  assert.throws(
    () => assertLocalAgentInstructionPublicationWithinLimit({
      nativeTool: "plan_agent_instructions_update",
      arguments: {
        companySlug: "acme",
        projectSlug: "mobile",
        instructionsMarkdown: "я".repeat(4 * 1024),
      },
    }),
    (error) => (
      error?.code === "LOCAL_ACTION_AGENT_INSTRUCTIONS_TOO_LARGE"
      && /Лимит – 8 КиБ/u.test(error.message)
    ),
  );
  assert.deepEqual(
    assertLocalAgentInstructionPublicationWithinLimit({
      nativeTool: "plan_my_agent_profile_update",
      arguments: { companySlug: "acme", instructionsMarkdown: "a".repeat((16 * 1024) - 1) },
    }),
    { sizeBytes: 16 * 1024, maxBytes: 16 * 1024 },
  );
  assert.throws(
    () => assertLocalAgentInstructionPublicationWithinLimit({
      nativeTool: "publish_my_agent_profile",
      arguments: { companySlug: "acme", instructionsMarkdown: "a".repeat(16 * 1024) },
    }),
    (error) => error?.code === "LOCAL_ACTION_AGENT_INSTRUCTIONS_TOO_LARGE",
  );
  assert.equal(
    assertLocalAgentInstructionPublicationWithinLimit({
      nativeTool: "create_task",
      arguments: { instructionsMarkdown: "a".repeat(20 * 1024) },
    }),
    null,
  );
});

const mirror = {
  schemaVersion: 1,
  generation: "a".repeat(64),
  serverGeneration: "b".repeat(64),
  createdAt: "2026-09-01T00:00:00.000Z",
  company: { id: "11111111-1111-4111-8111-111111111111", slug: "acme", name: "Acme" },
  viewer: { memberId: "99999999-9999-4999-8999-999999999999", companyRole: "user" },
  viewerGroupIds: [],
  projects: [{
    id: "22222222-2222-4222-8222-222222222222",
    slug: "mobile",
    slugAliases: ["mobile-legacy"],
    name: "Мобильное приложение",
    isArchived: false,
  }],
  tasks: [{
    id: "33333333-3333-4333-8333-333333333333",
    projectId: "22222222-2222-4222-8222-222222222222",
    projectSlug: "mobile",
    number: 17,
    revisionToken: "33333333-3333-4333-8333-333333333333:1:2:3:4",
    payload: {
      company: { id: "11111111-1111-4111-8111-111111111111", slug: "acme", name: "Acme" },
      project: {
        id: "22222222-2222-4222-8222-222222222222",
        slug: "mobile",
        name: "Мобильное приложение",
      },
      task: {
        title: "Исправить офлайн синхронизацию",
        descriptionPlainText: "Поиск релевантного контекста должен работать на устройстве",
        status: { code: "in_progress", name: "В работе" },
        urgency: 2,
        dueAt: "2026-09-10T00:00:00.000Z",
        createdBy: { memberId: "99999999-9999-4999-8999-999999999999" },
        assignee: null,
        participants: [],
        controls: [],
      },
      relatedWorkspaces: [{
        id: "44444444-4444-4444-8444-444444444444",
        title: "Архитектура локального индекса",
      }],
    },
  }],
  workspaceEntries: [{
    id: "44444444-4444-4444-8444-444444444444",
    title: "Архитектура локального индекса",
    description: "Неизменяемые поколения и один writer",
    state: "active",
    ownerScope: "project",
    project: { id: "22222222-2222-4222-8222-222222222222", slug: "mobile" },
    accessibleThroughProjectIds: ["22222222-2222-4222-8222-222222222222"],
  }],
  contextDocuments: [{
    id: "66666666-6666-4666-8666-666666666666",
    type: "registry",
    title: "Реестр поставщиков",
    revisionToken: "d".repeat(64),
    projectId: "22222222-2222-4222-8222-222222222222",
    projectSlug: "mobile",
    payload: {
      registry: { title: "Реестр поставщиков" },
      rows: [{ rowKey: "Север", values: { state: "Проверен" } }],
    },
  }],
  workspaces: [{
    id: "55555555-5555-4555-8555-555555555555",
    scopeType: "task",
    scopeKey: "task:33333333-3333-4333-8333-333333333333",
    taskId: "33333333-3333-4333-8333-333333333333",
    acceptedHead: "c".repeat(40),
    documents: [{
      path: "notes/decision.md",
      name: "decision.md",
      sizeBytes: 64,
      text: "Конфликты разрешаются optimistic CAS и fencing token.",
    }],
  }],
  instructions: { company: null, projects: [], userProfile: null },
  agentSkills: {
    company: [{
      id: "calendar",
      catalogSlug: "calendar",
      title: "Календарь отпусков",
      description: "Проверяет отсутствия и рабочий график",
      searchTerms: ["отпуск", "отсутствие", "график"],
      version: "1.2.3",
      catalogVisibility: "platform",
      sources: ["company"],
      integrationRouting: null,
      readiness: { company: "not_required", personal: "not_checked" },
      connection: {
        status: "ready",
        configured: true,
        config: { apiKey: "must-never-reach-guidance-search" },
      },
    }],
    projects: [],
  },
  agentProcedures: [{
    kind: "procedure",
    company: { id: "11111111-1111-4111-8111-111111111111", slug: "acme", name: "Acme" },
    project: {
      id: "22222222-2222-4222-8222-222222222222",
      slug: "mobile",
      name: "Mobile",
    },
    procedure: {
      id: "77777777-7777-4777-8777-777777777777",
      state: "published",
      publicPath: "/acme/mobile/procedures/77777777-7777-4777-8777-777777777777/",
      publishedRevisionId: "88888888-8888-4888-8888-888888888888",
      publishedRevisionNumber: 3,
      publishedContentSha256: "e".repeat(64),
    },
    revision: {
      id: "88888888-8888-4888-8888-888888888888",
      revisionNumber: 3,
      title: "Согласование отпуска",
      description: "Повторяемая проверка заявки на отпуск",
      instructionsMarkdown: "# Порядок\n\nПроверь календарь и согласуй заявку.\n",
      searchTerms: ["отпуск", "согласование", "заявка"],
      contentSha256: "e".repeat(64),
      requiredSkills: [{ id: "calendar" }],
      secretBindings: [{ bindingKey: "hr_portal", secret: null, available: false }],
    },
    execution: {
      kind: "instruction",
      runIn: "task_or_agent_run",
      scheduleOwnedByProcedure: false,
      commentsAreInstructions: false,
    },
  }],
};

test("local mirror search ranks structured and workspace context without remote query data", () => {
  const result = searchCompanyContextMirror(
    mirror,
    ["релевантный поиск контекста", "fencing token"],
    10,
  );

  assert.equal(result.provider, "local_company_context");
  assert.equal(result.rankingPolicyVersion, "context-search-v2");
  assert.deepEqual(result.queries, ["релевантный поиск контекста", "fencing token"]);
  assert.equal(result.results.some(({ type }) => type === "task"), true);
  assert.equal(result.results.some(({ type }) => type === "workspace_file"), true);
  assert.equal(
    searchCompanyContextMirror(mirror, ["архитектура локального индекса"], 10)
      .results.some(({ type, id }) => (
        type === "workspace"
        && id === "workspace:44444444-4444-4444-8444-444444444444"
      )),
    true,
  );
  assert.equal(JSON.stringify(result).includes("remote"), false);
});

test("local unified and Workspace-file searches enforce three phrases per call", () => {
  for (const tool of ["search", "search_agent_workspace_files"]) {
    const first = ["релевантный поиск", "fencing token", "локальный индекс"];
    assert.deepEqual(handleNativeLocalContextRead(mirror, tool, { queries: first }).queries, first);
    assert.throws(() => handleNativeLocalContextRead(null, tool, { queries: [...first, first[0]] }), {
      code: "LOCAL_CONTEXT_INVALID_INPUT",
      message: /at most 3 formulations/u,
    });
    const refined = ["workspace", "архитектура индекса", "контекст задачи"];
    assert.deepEqual(handleNativeLocalContextRead(mirror, tool, { queries: refined }).queries, refined);
  }
});

test("backend search projections do not require full task or domain payloads", () => {
  const projectedMirror = structuredClone(mirror);
  projectedMirror.tasks = projectedMirror.tasks.map((task) => ({
    ...task,
    title: task.payload.task.title,
    payload: null,
  }));
  projectedMirror.contextDocuments = projectedMirror.contextDocuments.map((document) => ({
    id: document.id,
    type: document.type,
    title: document.title,
    revisionToken: document.revisionToken,
    projectId: document.projectId,
    projectSlug: document.projectSlug,
  }));
  projectedMirror.searchDocuments = [{
    cacheKey: `task:${projectedMirror.tasks[0].id}`,
    id: ["task:", "acme", "/", "mobile", "/", 17],
    type: "task",
    title: "Исправить офлайн синхронизацию",
    stableKey: ["acme", "/", "mobile", "/", 17, "/task"],
    revisionToken: projectedMirror.tasks[0].revisionToken,
    referenceValues: [projectedMirror.tasks[0].id, 17, "#17"],
    fields: [{
      source: "task-description",
      values: ["Поиск релевантного контекста должен работать на устройстве"],
    }],
    metadata: {
      taskId: projectedMirror.tasks[0].id,
      projectId: projectedMirror.tasks[0].projectId,
      projectSlug: "mobile",
      taskNumber: 17,
    },
  }, {
    cacheKey: `context:${projectedMirror.contextDocuments[0].id}`,
    id: `context:registry:${projectedMirror.contextDocuments[0].id}`,
    type: "registry",
    title: "Реестр поставщиков",
    stableKey: "acme/mobile/vendors/registry",
    revisionToken: projectedMirror.contextDocuments[0].revisionToken,
    referenceValues: [projectedMirror.contextDocuments[0].id, "vendors"],
    fields: [{ source: "registry-row-value", values: ["Север", "Проверен"] }],
    metadata: {
      contextDocumentId: projectedMirror.contextDocuments[0].id,
      sourceType: "registry",
      projectId: projectedMirror.contextDocuments[0].projectId,
      projectSlug: "mobile",
    },
  }];

  assert.equal(
    searchCompanyContextMirror(projectedMirror, ["релевантного контекста"], 10)
      .results.find((result) => result.type === "task")?.id,
    "task:acme/mobile/17",
  );
  assert.equal(
    searchCompanyContextMirror(projectedMirror, ["Север Проверен"], 10)
      .results.some((result) => result.type === "registry"),
    true,
  );
});

test("Agent Secret refinement reuses the canonical local index and returns only safe metadata", () => {
  const projectedMirror = structuredClone(mirror);
  projectedMirror.origin = "https://trelio.example";
  const secretId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  projectedMirror.searchDocuments = [{
    cacheKey: `agent-secret:${secretId}`,
    id: ["agent-secret:", secretId],
    type: "agent-secret",
    title: "Production deploy token",
    stableKey: ["acme/", secretId, "/agent-secret"],
    revisionToken: "9".repeat(64),
    referenceValues: [secretId, `/acme/agent-secrets/${secretId}/setup/`],
    fields: [{ source: "agent-secret-name", values: ["Production deploy token"] }, {
      source: "agent-secret-description",
      values: ["Доступ для публикации backend"],
    }],
    metadata: {
      agentSecret: {
        id: secretId,
        name: "Production deploy token",
        publicDescription: "Доступ для публикации backend",
        status: "active",
        scopeType: "project",
        scopeId: projectedMirror.projects[0].id,
        publicPath: `/acme/agent-secrets/${secretId}/setup/`,
      },
      project: {
        id: projectedMirror.projects[0].id,
        slug: projectedMirror.projects[0].slug,
        name: projectedMirror.projects[0].name,
      },
      task: null,
    },
  }];

  const mixed = searchCompanyContextMirror(projectedMirror, ["deploy token"], 5);
  assert.equal(mixed.results[0]?.type, "agent-secret");
  assert.equal(mixed.results[0]?.agentSecret?.id, secretId);

  const dedicated = searchAgentSecretsFromMirror(projectedMirror, {
    companySlug: "acme",
    queries: ["deploy token", "публикации backend"],
    limit: 5,
  });
  assert.equal(dedicated.results.length, 1);
  assert.deepEqual(dedicated.results[0], {
    id: secretId,
    name: "Production deploy token",
    publicDescription: "Доступ для публикации backend",
    status: "active",
    publicPath: `/acme/agent-secrets/${secretId}/setup/`,
    publicUrl: `https://trelio.example/acme/agent-secrets/${secretId}/setup/`,
    scope: {
      type: "project",
      id: projectedMirror.projects[0].id,
      project: projectedMirror.searchDocuments[0].metadata.project,
      task: null,
    },
    matchedQueries: ["deploy token", "публикации backend"],
    matchCount: 2,
    preview: "Production deploy token",
  });
  assert.equal(handleNativeLocalContextRead(
    projectedMirror,
    "search_agent_secrets",
    { query: "deploy token" },
  ).results[0]?.id, secretId);
  assert.doesNotMatch(JSON.stringify(dedicated), /secret-value|currentVersion|fieldSchema/u);
});

test("local task corpus keeps useful controls but excludes status and people", () => {
  const corpusMirror = structuredClone(mirror);
  const task = corpusMirror.tasks[0].payload.task;
  task.status = { code: "statusuniquenoise", name: "statusuniquenoise" };
  task.assignee = { displayName: "assigneeuniquenoise" };
  task.participants = [{ displayName: "participantuniquenoise" }];
  task.controls = [{ note: "controluniquesignal", visibility: "shared" }];

  assert.equal(
    searchCompanyContextMirror(corpusMirror, ["controluniquesignal"], 10)
      .results.some((result) => result.type === "task"),
    true,
  );
  for (const excludedQuery of [
    "statusuniquenoise",
    "assigneeuniquenoise",
    "participantuniquenoise",
  ]) {
    assert.equal(
      searchCompanyContextMirror(corpusMirror, [excludedQuery], 10)
        .results.some((result) => result.type === "task"),
      false,
    );
  }
});

test("local regular-work search groups manual discussion evidence by set and keeps exact anchors", () => {
  const regularWorkMirror = structuredClone(mirror);
  const setId = "88888888-8888-4888-8888-888888888888";
  const occurrenceId = "99999999-9999-4999-8999-999999999997";
  const commentId = "99999999-9999-4999-8999-999999999998";
  const setPath = `/acme/mobile/routines/${setId}/`;
  regularWorkMirror.contextDocuments.push({
    id: setId,
    type: "regular_work",
    title: "Проверка поисковых позиций",
    revisionToken: "f".repeat(64),
    projectId: "22222222-2222-4222-8222-222222222222",
    projectSlug: "mobile",
    payload: {
      set: {
        id: setId,
        title: "Проверка поисковых позиций",
        description: "Ежемесячный контроль видимости",
        state: "active",
        revision: 4,
        publicPath: setPath,
      },
      current: [{ id: occurrenceId, note: "completionuniquenoise" }],
      comments: [{
        id: "77777777-7777-4777-8777-777777777778",
        type: "system",
        summary: "systemuniquenoise",
      }],
    },
    searchProjection: {
      set: {
        id: setId,
        title: "Проверка поисковых позиций",
        description: "Ежемесячный контроль видимости",
        publicPath: setPath,
      },
      items: [{ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", title: "Снять позиции в поисковиках" }],
      comments: [{ id: commentId, occurrenceId, bodyPlainText: "Проверить просадку по брендовым запросам" }],
      attachments: [{
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        commentId,
        occurrenceId,
        originalName: "позиции-сентябрь.xlsx",
      }],
    },
  });

  const discussion = searchCompanyContextMirror(
    regularWorkMirror,
    ["брендовым запросам", "позиции-сентябрь.xlsx"],
    10,
  ).results.filter((result) => result.type === "regular-work");
  assert.equal(discussion.length, 1);
  assert.equal(discussion[0].id, `context:regular_work:${setId}`);
  assert.deepEqual(discussion[0].matchedQueries, ["брендовым запросам", "позиции-сентябрь.xlsx"]);
  assert.equal(
    discussion[0].url,
    `${setPath}checks/${occurrenceId}/#regular-work-comment-${commentId}`,
  );
  assert.equal(
    searchCompanyContextMirror(regularWorkMirror, ["снять позиции"], 10)
      .results.some((result) => result.type === "regular-work" && result.url === setPath),
    true,
  );
  assert.equal(
    searchCompanyContextMirror(regularWorkMirror, ["systemuniquenoise", "completionuniquenoise"], 10)
      .results.some((result) => result.type === "regular-work"),
    false,
  );
  assert.equal(fetchMirrorResult(regularWorkMirror, discussion[0].id).document.id, setId);
  assert.equal(fetchMirrorResult(regularWorkMirror, discussion[0].url).document.id, setId);
});

test("local mixed search gives contacts no implicit type priority", () => {
  const rankingMirror = structuredClone(mirror);
  rankingMirror.tasks[0].projectSlug = "a-mobile";
  rankingMirror.tasks[0].payload.task.title = "Orion";
  rankingMirror.contextDocuments.push({
    id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    type: "contact",
    title: "Orion",
    revisionToken: "e".repeat(64),
    projectId: null,
    projectSlug: null,
    payload: {
      contact: {
        id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
        displayName: "Orion",
        aliases: [],
        tags: [],
        channels: [],
        identifiers: [],
      },
    },
  });

  const mixed = searchCompanyContextMirror(rankingMirror, ["Orion"], 10)
    .results.filter((result) => result.type === "task" || result.type === "contact");

  assert.deepEqual(mixed.map((result) => result.type), ["task", "contact"]);
});

test("local file previews preserve category reservation and eager matcher output", () => {
  const query = "поставка срочная";
  const file = (name, parts) => ({
    name, path: name, sizeBytes: 100, contentType: "text/plain",
    chunks: parts.map((text, index) => ({ index, text, isLast: index === parts.length - 1 })),
  });
  const documents = [
    file("a-split.txt", ["Новая поставка будет завтра. ", " Срочная заявка открыта."]),
    file("z-together.txt", ["Срочная заявка подтверждена, поставка будет завтра."]),
  ];
  const source = {
    ...mirror,
    workspaces: [{ ...mirror.workspaces[0], documents }],
    searchDocuments: ["project:a", "project:b"].map(id => ({
      id, type: "project", title: query, stableKey: id,
      fields: [{ source: "project", values: [query] }],
    })),
  };

  // Both files match and the stable path ranks the split file first. Only the
  // second file's single excerpt can reserve a file seat in mixed search.
  const fileOnly = searchCompanyContextMirror(source, [query], 2, {
    documentTypes: ["workspace_file"], includeMatchDetails: true,
  });
  assert.deepEqual(fileOnly.results.map(result => result.path), documents.map(item => item.path));
  const eager = createWorkspaceTextChunkSearchPlan([query]);
  for (const [index, result] of fileOnly.results.entries()) {
    const { name, path, chunks } = documents[index];
    const expected = eager.createMatcher(`${name}\n${path}`, chunks)(query);
    assert.deepEqual(result.matches, [{ query, source: "workspace-file", ...expected }]);
    assert.equal(Object.getOwnPropertyDescriptor(result.matches[0], "previewText").get, undefined);
  }

  const mixed = searchCompanyContextMirror(source, [query], 2, { categorized: true });
  assert.deepEqual(mixed.results.map(result => result.id), ["project:a", fileOnly.results[1].id]);
  assert.deepEqual({ ...mixed.resultCategories }, { project: [0], "workspace-file": [1] });
  assert.equal(mixed.results[1].preview, fileOnly.results[1].preview);
  assert.deepEqual(mixed.pagination, { limit: 2, total: 4, returned: 2, hasMore: true });
});

test("local search uses the folder label when the saved title is empty", () => {
  const source = structuredClone(mirror);
  const entry = source.workspaceEntries[0];
  entry.title = "";
  const result = searchCompanyContextMirror(source, ["Папка"], 10)
    .results.find((item) => item.id === `workspace:${entry.id}`);
  assert.equal(result?.title, "Папка");
});

test("local search exposes archived workspaces as marked read-only history outside default inventory", () => {
  const archivedWorkspaceId = "77777777-7777-4777-8777-777777777777";
  const archivedWorkspace = {
    ...mirror,
    workspaceEntries: [...mirror.workspaceEntries, {
      id: archivedWorkspaceId,
      title: "История миграции каталога",
      description: "Архивное решение по индексу",
      state: "archived",
      ownerScope: "project",
      project: { id: "22222222-2222-4222-8222-222222222222", slug: "mobile" },
      accessibleThroughProjectIds: ["22222222-2222-4222-8222-222222222222"],
      permissions: { canRead: true, canWrite: false, canApprove: false },
    }],
    workspaces: [...mirror.workspaces, {
      id: archivedWorkspaceId,
      scopeType: "project",
      scopeKey: `workspace:${archivedWorkspaceId}`,
      taskId: null,
      acceptedHead: "e".repeat(40),
      documents: [{
        path: "notes/migration-history.md",
        name: "migration-history.md",
        sizeBytes: 48,
        text: "Историческое решение по переносу каталога.",
      }],
    }],
  };

  const workspaceResult = searchCompanyContextMirror(
    archivedWorkspace,
    ["история миграции каталога"],
    10,
  ).results.find((result) => result.id === `workspace:${archivedWorkspaceId}`);
  assert.equal(workspaceResult?.title, "[Архив] История миграции каталога");
  assert.equal(workspaceResult?.workspaceState, "archived");

  const fileResult = searchWorkspaceFilesFromMirror(
    archivedWorkspace,
    ["историческое решение"],
    10,
  ).results.find((result) => result.workspaceId === archivedWorkspaceId);
  assert.equal(fileResult?.title, "[Архив] migration-history.md");
  assert.equal(fileResult?.workspaceState, "archived");

  const activeInventory = handleNativeLocalContextRead(
    archivedWorkspace,
    "list_workspaces",
    { projectSlug: "mobile" },
  );
  assert.equal(
    activeInventory.workspaces.some((workspace) => workspace.id === archivedWorkspaceId),
    false,
  );
  const completeInventory = handleNativeLocalContextRead(
    archivedWorkspace,
    "list_workspaces",
    { projectSlug: "mobile", includeArchived: true },
  );
  const archivedInventoryEntry = completeInventory.workspaces.find((workspace) => (
    workspace.id === archivedWorkspaceId
  ));
  assert.equal(archivedInventoryEntry?.state, "archived");
  assert.equal(archivedInventoryEntry?.permissions?.canWrite, false);

  const exactWorkspace = fetchMirrorResult(
    archivedWorkspace,
    `workspace:${archivedWorkspaceId}`,
  );
  assert.equal(exactWorkspace.workspace.title, "История миграции каталога");
  assert.equal(exactWorkspace.workspace.permissions.canWrite, false);
});

test("agent-guidance routing ranks skills and published procedures in one local result", () => {
  const mirrorWithStorageInventory = structuredClone(mirror);
  mirrorWithStorageInventory.company.storageProjectsJson = Array.from(
    { length: 25 },
    (_, index) => ({ id: `unrelated-${index}`, name: `Лишний проект ${index}` }),
  );
  mirrorWithStorageInventory.company.usageBytes = 9_999_999;
  mirrorWithStorageInventory.agentSkills.projects = [{ projectId: mirror.projects[0].id,
    skills: mirrorWithStorageInventory.agentSkills.company }];
  const result = handleNativeLocalContextRead(mirrorWithStorageInventory, "search_agent_guidance", {
    companySlug: "acme",
    projectSlug: "mobile",
    query: "кто в отпуске",
    hints: ["согласование", "отсутствие"],
    limit: 5,
  });

  assert.deepEqual(result.guidance.map(({ kind }) => kind).sort(), ["procedure", "skill"]);
  assert.equal(result.guidance[0].match.rank, 1);
  assert.deepEqual(result.exactReadTools, {
    skill: "get_agent_skill",
    procedure: "get_agent_procedure",
  });
  assert.deepEqual(result.query, {
    text: "кто в отпуске",
    hints: ["согласование", "отсутствие"],
  });
  assert.deepEqual(result.company, {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "acme",
    name: "Acme",
  });
  assert.doesNotMatch(JSON.stringify(result), /Лишний проект|9999999/u);
  const skill = result.guidance.find(({ kind }) => kind === "skill");
  assert.deepEqual(skill.connection, { status: "ready", configured: true });
  assert.doesNotMatch(JSON.stringify(result), /must-never-reach-guidance-search/u);
});

test("unified local search keeps procedures, rule excerpts and skills independent of material limits", () => {
  const snapshot = structuredClone(mirror);
  const companyProcedure = structuredClone(snapshot.agentProcedures[0]);
  companyProcedure.project = null;
  companyProcedure.procedure.id = "99999999-9999-4999-8999-999999999999";
  snapshot.agentProcedures.push(companyProcedure);
  snapshot.agentSkills.company.push(...[1, 2, 3].map((index) => ({
    ...snapshot.agentSkills.company[0], id: `calendar-${index}`,
  })));
  snapshot.agentSkills.projects = [{ projectId: snapshot.projects[0].id, skills: snapshot.agentSkills.company }];
  snapshot.agentSearchRules = [
    { type: "company", companySlug: "acme", revisionId: "current", markdown: "Use a fencing token." },
    { type: "personal-skill", companySlug: "acme", revisionId: "own", skillId: "calendar-1",
      skillTitle: "Calendar", markdown: "Review the fencing token before execution." },
    { type: "project", companySlug: "acme", revisionId: "foreign-project", projectSlug: "other",
      markdown: "A fencing token is required." },
  ];
  const input = { queries: ["fencing token"], companySlugs: ["acme"], intent: "согласование отпуска", limit: 1 };
  const result = handleNativeLocalContextRead(snapshot, "search", input);
  assert.deepEqual(result.results, searchCompanyContextMirror(snapshot, input.queries, 1).results);
  assert.equal(result.guidance.items.length, 1);
  assert.equal(result.guidance.hasMore, false);
  assert.equal(result.skills.items.length, 2);
  assert.equal(result.skills.hasMore, true);
  assert.equal(result.guidance.rules.items.length, 3);
  const own = result.guidance.rules.items.find((item) => item.type === "personal-skill");
  assert.equal(own.skillTitle, "Calendar");
  assert.deepEqual(own.read.arguments, { companySlug: "acme", skillId: "calendar-1", sections: ["instructions"] });
  assert.equal("markdown" in own, false);
  assert.deepEqual(handleNativeLocalContextRead({ ...snapshot, agentSearchRules: undefined }, "search", input).guidance.rules,
    { status: "unavailable" });
  assert.doesNotMatch(JSON.stringify(result.guidance), /instructionsMarkdown|Проверь календарь|must-never-reach|config|secretBindings/);
  const expanded = handleNativeLocalContextRead(snapshot, "search", { ...input, projectSlug: "mobile", guidanceLimit: 5 });
  assert.equal(expanded.guidance.rules.items.some((item) => item.projectSlug === "other"), false);
  const inherited = expanded.guidance.items.find((item) => item.read.arguments.procedureId === companyProcedure.procedure.id);
  assert.deepEqual(inherited.read.arguments, { companySlug: "acme", procedureId: companyProcedure.procedure.id });
  assert.equal(handleNativeLocalContextRead(snapshot, inherited.read.tool, inherited.read.arguments).project, null);
  assert.equal(result.guidance.items.some((item) => item.read.arguments.procedureId === snapshot.agentProcedures[0].procedure.id), false);
  assert.deepEqual(handleNativeLocalContextRead(snapshot, "search", { queries: ["fencing token"] }).guidance,
    { status: "requires_scope" });
  assert.deepEqual(handleNativeLocalContextRead({ ...snapshot, agentSkills: null }, "search", input).guidance,
    { status: "unavailable", code: "MCP_INSUFFICIENT_SCOPE", requiredScope: "mcp:workspaces:read" });
  assert.deepEqual(handleNativeLocalContextRead(snapshot, "search", { ...input, projectSlug: "hidden" }).guidance,
    { status: "unavailable", code: "GUIDANCE_SCOPE_UNAVAILABLE" });
  assert.deepEqual(handleNativeLocalContextRead({ ...snapshot, company: { ...snapshot.company, enabledModules: [] } },
    "search", input).guidance, { status: "unavailable", code: "AGENT_WORKSPACES_MODULE_DISABLED" });
  assert.deepEqual(handleNativeLocalContextRead(snapshot, "search", { ...input, intent: " согласование отпуска " }).guidance,
    result.guidance, "Native trimmed arguments and direct local continuations agree");
  for (const patch of [{ guidanceLimit: 6 }, { guidanceLimit: 1.5 }, { projectSlug: "mobile", companySlugs: [] }]) {
    assert.throws(() => handleNativeLocalContextRead(snapshot, "search", { ...input, ...patch }));
  }
});

test("encrypted project search resolves each requested service in the scoped inventory", () => {
  const snapshot = structuredClone(mirror);
  const skill = (id, searchTerms) => ({
    ...snapshot.agentSkills.company[0], id, catalogSlug: id, title: id, searchTerms,
  });
  const yandex = skill("yandex-search", ["поиск Яндекса"]);
  const google = skill("google-ai-search", ["поиск Google"]);
  snapshot.agentSkills.projects = [{ projectId: snapshot.projects[0].id, skills: [google, yandex,
    { ...skill("disabled-skill", ["закрытый поиск"]), enabled: false }] }];
  const args = { queries: ["fencing token"], companySlugs: ["acme"], projectSlug: "mobile",
    intent: "подпись на новом телефоне", guidanceLimit: 1,
    skillQueries: ["поиск Яндекса", "поиск Google", "закрытый поиск"] };
  const result = handleNativeLocalContextRead(snapshot, "search", args);
  assert.deepEqual(result.skills.named.map(({ status, candidates }) => [status, candidates[0]?.read.arguments]), [
    ["resolved", { companySlug: "acme", projectSlug: "mobile", skillId: "yandex-search", sections: ["instructions", "execution"] }],
    ["resolved", { companySlug: "acme", projectSlug: "mobile", skillId: "google-ai-search", sections: ["instructions", "execution"] }],
    ["no_match", undefined],
  ]);
  assert.deepEqual(handleNativeLocalContextRead({ ...snapshot, agentSkills: null }, "search", args).skills,
    { status: "unavailable", code: "MCP_INSUFFICIENT_SCOPE", requiredScope: "mcp:workspaces:read" });
  for (const skillQueries of [[], [" "], ["a", "b", "c", "d"], null, "поиск"]) {
    assert.throws(() => handleNativeLocalContextRead(snapshot, "search", { ...args, skillQueries }),
      (error) => error.code === "LOCAL_CONTEXT_INVALID_INPUT");
  }
});

test("exact local procedure read returns only immutable published authority", () => {
  const result = handleNativeLocalContextRead(mirror, "get_agent_procedure", {
    companySlug: "acme",
    projectSlug: "mobile",
    procedureId: "77777777-7777-4777-8777-777777777777",
  });

  assert.equal(result.kind, "procedure");
  assert.equal(result.procedure.publishedRevisionNumber, 3);
  assert.match(result.revision.instructionsMarkdown, /Проверь календарь/u);
  assert.equal(Object.hasOwn(result, "draft"), false);
  assert.equal(Object.hasOwn(result, "comments"), false);
  assert.throws(
    () => handleNativeLocalContextRead(mirror, "get_agent_procedure", {
      projectSlug: "another-project",
      procedureId: result.procedure.id,
    }),
    (error) => error?.code === "LOCAL_CONTEXT_RESULT_NOT_FOUND",
  );
});

test("native personal task reads keep the ordinary MCP list shape and local query", () => {
  const result = handleNativeLocalContextRead(mirror, "list_my_tasks", {
    companySlug: "acme",
    query: "релевантного контекста",
    relation: "created",
    archiveState: "active",
    limit: 50,
  });

  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].project.slug, "mobile");
  assert.equal(result.tasks[0].descriptionPreview.includes("релевантного контекста"), true);
  assert.deepEqual(result.pagination, { limit: 50, offset: 0, total: 1, hasMore: false });
  assert.equal(result.filters.query, "релевантного контекста");
  assert.equal(handleNativeLocalContextRead(mirror, "list_my_tasks", {
    query: "офлайн контекст", relation: "created", archiveState: "active",
  }).tasks.length, 0, "ordinary lists use contiguous native haystack, not discovery token coverage");
  assert.equal(Object.hasOwn(result, "provider"), false);
});

test("empty project task lists keep only the compact project identity", () => {
  const mirrorWithStorageAccounting = structuredClone(mirror);
  const project = mirrorWithStorageAccounting.projects.find(({ slug }) => slug === "mobile");
  project.usageBytes = 1_234_567;
  project.attachmentCount = 35;

  const result = handleNativeLocalContextRead(
    mirrorWithStorageAccounting,
    "list_project_tasks",
    {
      companySlug: "acme",
      projectSlug: "mobile",
      query: "no-such-task",
    },
  );

  assert.deepEqual(result.project, {
    id: project.id,
    slug: "mobile",
    name: project.name,
    isArchived: false,
  });
  assert.deepEqual(result.tasks, []);
  assert.doesNotMatch(JSON.stringify(result), /1234567|attachmentCount/u);
});

test("native exact-task reads preserve schema-v3 instruction and deferred-section shape", () => {
  const result = handleNativeLocalContextRead(mirror, "get_task", {
    companySlug: "acme",
    projectSlug: "mobile-legacy",
    taskNumber: 17,
  });

  assert.equal(result.effectiveInstructions.schemaVersion, 3);
  assert.equal(result.effectiveInstructions.status, "loaded");
  assert.equal(result.tasks[0].locator.projectSlug, "mobile");
  assert.deepEqual(result.tasks[0].proposalProvider, {
    automatic: true,
    provider: "local_company_context",
    server: "trelio-remote-skills",
    contextTool: "continue_trelio_local_action",
    contextSchemaVersion: 1,
    contextRoute: "proposal_context",
    renderTool: "render_trelio_local_proposal",
    companySlug: "acme",
    target: { projectSlug: "mobile", taskNumber: 17 },
  });
  assert.equal(result.tasks[0].task.title, "Исправить офлайн синхронизацию");
  assert.equal(result.tasks[0].task.deferredSections.tool, "get_task_sections");
  assert.equal(result.tasks[0].task.deferredSections.available.length, 10);
  assert.equal(Object.hasOwn(result.tasks[0].task, "comments"), false);
  assert.equal(
    result.tasks[0].task.deferredSections.available.find(({ name }) => name === "comments")?.itemCount,
    null,
  );
});

test("encrypted exact task title reminders require loaded authority and one human title", () => {
  const target = { companySlug: "acme", projectSlug: "mobile", taskNumber: 17 };
  const loaded = handleNativeLocalContextRead(mirror, "get_task", target);
  assert.match(loaded.codexThreadTitleReminder ?? "", /call codex_app__set_thread_title once with tasks\[0\]\.task\.title/u);
  assert.match(loaded.codexThreadTitleReminder, /new top-level chat not named by the user/u);
  assert.match(loaded.codexThreadTitleReminder, /Skip existing, forked or delegated chats and unavailable tools/u);
  assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(loaded)));

  const unavailable = structuredClone(mirror);
  delete unavailable.instructions;
  const requiresScope = handleNativeLocalContextRead(unavailable, "get_task", target);
  assert.equal(requiresScope.effectiveInstructions.status, "requires_scope");
  assert.equal(requiresScope.codexThreadTitleReminder, undefined);
  for (const title of ["", "  ", null, undefined]) {
    const untitled = structuredClone(mirror);
    untitled.tasks[0].payload.task.title = title;
    assert.equal(handleNativeLocalContextRead(untitled, "get_task", target).codexThreadTitleReminder, undefined);
  }

  const multiple = structuredClone(mirror);
  const second = structuredClone(multiple.tasks[0]);
  second.id = "88888888-8888-4888-8888-888888888888";
  second.number = 18;
  multiple.tasks.push(second);
  const targets = [target, { ...target, taskNumber: 18 }];
  assert.equal(handleNativeLocalContextRead(multiple, "get_tasks", { tasks: targets }).codexThreadTitleReminder, undefined);
  // A final page for several tasks still has no uniquely selected chat topic.
  multiple.instructions.company = {
    compiledMarkdown: "Большое правило компании. ".repeat(1_000),
    company: { revisionId: "company-r1", version: 1 },
  };
  const paged = handleNativeLocalContextRead(multiple, "get_tasks", { tasks: targets });
  const { catalogRevisionKey, pageCount } = paged.effectiveInstructions.delivery;
  const finalPage = handleNativeLocalContextRead(multiple, "get_task_instruction_page", {
    tasks: targets, expectedCatalogRevisionKey: catalogRevisionKey, pageIndex: pageCount - 1,
  });
  assert.equal(finalPage.nextPageIndex, null);
  assert.equal(finalPage.codexThreadTitleReminder, undefined);
});

test("local task cores never present the manual-search subset as the full comment count", () => {
  const taskWithSearchComments = structuredClone(mirror);
  taskWithSearchComments.tasks[0].payload.task.commentsIncluded = true;
  taskWithSearchComments.tasks[0].payload.task.comments = [{ id: "manual-comment" }];

  const unknownCount = handleNativeLocalContextRead(taskWithSearchComments, "get_task", {
    companySlug: "acme",
    projectSlug: "mobile",
    taskNumber: 17,
  });
  assert.equal(
    unknownCount.tasks[0].task.deferredSections.available
      .find(({ name }) => name === "comments")?.itemCount,
    null,
  );

  taskWithSearchComments.tasks[0].payload.task.commentsPagination = { total: 3 };
  const exactCount = handleNativeLocalContextRead(taskWithSearchComments, "get_task", {
    companySlug: "acme",
    projectSlug: "mobile",
    taskNumber: 17,
  });
  assert.equal(
    exactCount.tasks[0].task.deferredSections.available
      .find(({ name }) => name === "comments")?.itemCount,
    3,
  );
});

test("narrow encrypted reads preserve matching and never start a Workspace download", async t => {
  const requests = [];
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  const task = mirror.tasks[0];
  const origin = "https://synthetic.invalid";
  const provider = { requestOrigin: origin, token: "synthetic", companyEncryption: { runtime: { company: mirror.company } } };
  const current = "a".repeat(64);
  const manifest = {
    ...mirror, schemaVersion: 2, provider: "local_company_context", generation: current,
    tasks: [{ ...task, payload: undefined }],
    acceptedWorkspaces: [{ id: crypto.randomUUID(), acceptedHead: "c".repeat(40) }],
    searchDocuments: [{
      cacheKey: `task:${task.id}`, id: "task:acme/mobile/17", type: "task", title: task.payload.task.title,
      stableKey: "acme/mobile/17", revisionToken: task.revisionToken,
      fields: [{ source: "task-title", values: [task.payload.task.title] }],
      metadata: { taskId: task.id, projectId: task.projectId, projectSlug: "mobile", taskNumber: 17 },
    }],
  };
  let legacy = false, changed = false, wrongProjection = false;
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, origin);
    if (parsed.pathname.endsWith("/tasks/mobile/17")) {
      assert.equal(parsed.searchParams.get("expectedRevision"), task.revisionToken);
      requests.push("detail");
      return new Response(JSON.stringify({ task: task.payload }));
    }
    assert.equal(parsed.pathname, "/api/agent-workspaces/company-context/acme/manifest");
    const selected = parsed.searchParams.get("projection");
    assert.deepEqual([...parsed.searchParams.keys()], ["projection"], "search terms stay on the device");
    requests.push(selected);
    return new Response(JSON.stringify({
      ...manifest, projection: legacy ? undefined : wrongProjection ? "guidance" : selected === "tasks_fence" ? "tasks" : selected,
      generation: changed && selected === "tasks_fence" ? "d".repeat(64) : current,
      searchDocuments: selected === "tasks_fence" ? [] : manifest.searchDocuments,
    }));
  };
  const run = (nativeTool, input = {}) => readNarrowCompanyContext({ origin, companySlug: "acme", nativeTool, input, provider });
  assert.equal((await run("list_projects")).items[0].slug, "mobile");
  assert.equal((await run("list_my_tasks", { query: "офлайн" })).tasks[0].title, task.payload.task.title);
  assert.equal((await run("search_agent_guidance", { query: "nothing synthetic" })).guidance.length, 0);
  assert.equal((await run("search_agent_secrets", { query: "nothing synthetic" })).results.length, 0);
  const input = { companySlugs: ["acme"], queries: ["офлайн синхронизацию"] };
  assert.equal((await run("search_tasks", input)).tasks[0].id, "task:acme/mobile/17");
  assert.deepEqual(requests.splice(0), ["projects", "task_inventory", "detail", "task_inventory", "guidance", "secrets", "tasks", "tasks_fence"]);
  legacy = true;
  assert.equal((await run("search_tasks", input)).tasks.length, 1, "an old server does not re-enable file hydration");
  assert.deepEqual(requests.splice(0), ["tasks", "tasks_fence"]);
  legacy = false; changed = true;
  await assert.rejects(run("search_tasks", input), { code: "LOCAL_CONTEXT_GENERATION_CHANGED" });
  assert.deepEqual(requests.splice(0), ["tasks", "tasks_fence", "tasks", "tasks_fence", "tasks", "tasks_fence"]);
  wrongProjection = true;
  await assert.rejects(run("list_projects"), { code: "LOCAL_CONTEXT_INVALID_MANIFEST" });
});

test("encrypted task lists read exact details only for their selected page", async t => {
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  const origin = "https://synthetic.invalid";
  const provider = { requestOrigin: origin, token: "synthetic",
    companyEncryption: { runtime: { company: mirror.company } } };
  const { payload, ...locator } = mirror.tasks[0];
  const groupId = crypto.randomUUID();
  const summaries = Array.from({ length: 300 }, (_, index) => {
    const id = crypto.randomUUID();
    return {
      ...locator, id, number: index + 1, revisionToken: `${id}:1:2:3:4`,
      status: { code: "active", kind: "active", stopDeadlineTracking: index === 1 },
      urgency: 2,
      dueAt: index < 5 ? `2020-01-0${index + 1}` : null,
      isArchived: index === 2,
      assignees: index === 4 ? [{ memberId: mirror.viewer.memberId }] : [{ groupId }],
      participants: [], controls: [],
    };
  });
  summaries[0].status.kind = "done";
  let conflicts = 1;
  const calls = [];
  globalThis.fetch = async url => {
    const request = new URL(url);
    assert.equal(request.origin, origin);
    if (request.pathname.endsWith("/manifest")) {
      assert.equal(request.search, "?projection=task_inventory");
      calls.push("manifest");
      return Response.json({
        ...mirror, provider: "local_company_context", schemaVersion: 2,
        projection: "task_inventory", taskInventoryVersion: 1, tasks: summaries,
        viewerGroupIds: [groupId], acceptedWorkspaces: [], contextDocuments: [], searchDocuments: [],
      });
    }
    const number = Number(request.pathname.split("/").at(-1));
    calls.push(number);
    const task = summaries[number - 1];
    assert.equal(request.searchParams.get("expectedRevision"), task.revisionToken);
    // Simulate the original page task becoming archived between the manifest
    // and its exact read. The next request must select from the new inventory.
    if (conflicts > 0) {
      conflicts--;
      task.isArchived = true;
      return Response.json({ code: "LOCAL_CONTEXT_GENERATION_CHANGED" }, { status: 409 });
    }
    return Response.json({ task: { ...payload, task: { ...payload.task, ...task, title: "Exact detail" } } });
  };
  const read = (nativeTool, input) => readNarrowCompanyContext({
    origin, companySlug: mirror.company.slug, nativeTool, input, provider,
  });
  const overdue = await read("list_my_tasks", { relation: "assigned", dueState: "overdue", limit: 1 });
  assert.deepEqual(calls.splice(0), ["manifest", 4, "manifest", 5, "manifest"]);
  assert.deepEqual(overdue.tasks.map(task => [task.number, task.title]), [[5, "Exact detail"]]);
  assert.deepEqual(overdue.pagination, { limit: 1, offset: 0, total: 1, hasMore: false });
  const archived = await read("list_project_tasks", { projectSlug: "mobile-legacy", archiveState: "archived", limit: 1, offset: 1 });
  assert.deepEqual(calls.splice(0), ["manifest", 4, "manifest"]);
  assert.deepEqual(archived.pagination, { limit: 1, offset: 1, total: 2, hasMore: false });
  const empty = await read("list_my_tasks", { relation: "participant", limit: 1 });
  assert.deepEqual(calls.splice(0), ["manifest", "manifest"]);
  assert.deepEqual(empty.tasks, []);
});

test("native task search keeps ordinary lexical result ids and never needs a remote query", () => {
  const result = handleNativeLocalContextRead(mirror, "search_tasks", {
    queries: ["офлайн синхронизация", "релевантный контекст"],
    companySlugs: ["acme"],
    projectSlugs: ["mobile-legacy"],
    limit: 20,
  });

  assert.equal(result.searchMode, "lexical");
  assert.equal(result.rankingPolicyVersion, "context-search-v2");
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].id, "task:acme/mobile/17");
  assert.equal(result.tasks[0].matchCount, 2);
  assert.deepEqual(result.scope.projectSlugs, ["mobile"]);
});

test("native task refinement uses controls but not status or people in the local provider", () => {
  const corpusMirror = structuredClone(mirror);
  const task = corpusMirror.tasks[0].payload.task;
  task.status = { code: "statusrefinementnoise", name: "statusrefinementnoise" };
  task.assignee = { displayName: "assigneerefinementnoise" };
  task.participants = [{ displayName: "participantrefinementnoise" }];
  task.controls = [{ note: "controlrefinementsignal", visibility: "shared" }];

  const search = (query) => handleNativeLocalContextRead(corpusMirror, "search_tasks", {
    queries: [query],
    companySlugs: ["acme"],
    projectSlugs: ["mobile"],
    limit: 20,
  });

  assert.equal(search("controlrefinementsignal").tasks[0]?.matches[0]?.source, "control");
  for (const excludedQuery of [
    "statusrefinementnoise",
    "assigneerefinementnoise",
    "participantrefinementnoise",
  ]) {
    assert.equal(search(excludedQuery).tasks.length, 0);
  }
});

test("native regular-work reads preserve catalog and exact-detail shapes from the mirror", () => {
  const regularMirror = structuredClone(mirror);
  const setId = "99999999-9999-4999-8999-999999999999";
  regularMirror.contextDocuments.push({
    id: setId,
    type: "regular_work",
    title: "Еженедельная сверка",
    revisionToken: "f".repeat(64),
    projectId: "22222222-2222-4222-8222-222222222222",
    projectSlug: "mobile",
    payload: {
      company: regularMirror.company,
      project: regularMirror.projects[0],
      set: {
        id: setId,
        title: "Еженедельная сверка",
        state: "active",
        revision: 4,
        schedule: { scheduleKind: "weekly", interval: 2, weekdays: ["mon", "thu"] },
        publicPath: `/acme/mobile/routines/${setId}/`,
        updatedAt: "2026-09-13T09:00:00.000Z",
      },
      items: [{
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        title: "Проверить отчёт",
        mode: "check",
        state: "active",
        responsibleName: "Анна",
        revision: 2,
      }],
      current: [{ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", isDone: true, state: "completed" }],
      history: { occurrences: [], periodKeys: [] },
      preparation: { missing: [] },
      options: { availableMembers: [] },
      viewer: { memberId: regularMirror.viewer.memberId, canEdit: true },
    },
  });

  const listed = handleNativeLocalContextRead(regularMirror, "list_regular_work", {
    companySlug: "acme",
  });
  assert.equal(listed.sets.length, 1);
  assert.equal(listed.sets[0].id, setId);
  assert.deepEqual(listed.sets[0].current, { completed: 1, total: 1 });
  assert.deepEqual(listed.sets[0].responsible, ["Анна"]);
  assert.equal(listed.projects[0].canEdit, true);
  assert.equal(listed.viewer.canCreate, true);

  const exact = handleNativeLocalContextRead(regularMirror, "get_regular_work", {
    companySlug: "acme",
    projectSlug: "mobile-legacy",
    setId,
  });
  assert.equal(exact.set.revision, 4);
  assert.equal(exact.items[0].title, "Проверить отчёт");
  assert.equal(exact.current[0].isDone, true);

  const occurrenceId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const occurrenceMirror = structuredClone(regularMirror);
  occurrenceMirror.contextDocuments[occurrenceMirror.contextDocuments.length - 1].payload = {
    company: regularMirror.company,
    project: regularMirror.projects[0],
    set: exact.set,
    item: exact.items[0],
    occurrence: { id: occurrenceId, dateKey: "2026-09-18", isDone: true },
    comments: [{ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", type: "system" }],
    commentsPagination: { total: 1, hasMore: false },
    viewer: { memberId: regularMirror.viewer.memberId, canEdit: true },
  };
  const occurrence = handleNativeLocalContextRead(occurrenceMirror, "get_regular_work", {
    companySlug: "acme",
    projectSlug: "mobile",
    setId,
    occurrenceId,
  });
  assert.equal(occurrence.occurrence.id, occurrenceId);
  assert.equal(occurrence.comments[0].type, "system");

  const inventory = listCompanyContextMirror(regularMirror, "regular_work", 0, 50, "mobile");
  assert.equal(inventory.total, 1);
  assert.equal(inventory.items[0].type, "regular_work");
});

test("local action schema stays provider-neutral and does not advertise crypto mechanics", () => {
  assert.equal(TRELIO_LOCAL_ACTION_TOOL.name, "continue_trelio_local_action");
  assert.equal(TRELIO_LOCAL_ACTION_TOOL.inputSchema.properties.schemaVersion.const, 1);
  assert.equal(TRELIO_LOCAL_ACTION_TOOL.inputSchema.properties.route.type, "string");
  assert.equal(TRELIO_LOCAL_ACTION_TOOL.inputSchema.properties.parameters.type, "object");
  assert.deepEqual(TRELIO_LOCAL_ACTION_TOOL.inputSchema.required, [
    "schemaVersion",
    "route",
    "parameters",
  ]);
  assert.equal(TRELIO_LOCAL_ACTION_TOOL.inputSchema.additionalProperties, false);
  assert.doesNotMatch(
    JSON.stringify(TRELIO_LOCAL_ACTION_TOOL),
    /cipher|private.?key|e2ee|encryption key/iu,
  );
});

test("local meeting transcript reads complete UTF-8 bytes without following a symlink", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-meeting-transcript-"));
  const original = path.join(directory, "Полная расшифровка.txt");
  const linked = path.join(directory, "shortcut.txt");
  const contentText = "Первый участник: начало\nВторой участник: ответ\n";
  try {
    await fs.writeFile(original, contentText, { mode: 0o600 });
    assert.deepEqual(await readLocalMeetingTranscriptFile(original), {
      contentText,
      originalName: "Полная расшифровка.txt",
    });
    await fs.symlink(original, linked);
    await assert.rejects(readLocalMeetingTranscriptFile(linked), /regular UTF-8 file/u);
    await fs.writeFile(original, Buffer.from([0xff, 0xfe, 0x00]));
    await assert.rejects(readLocalMeetingTranscriptFile(original), /UTF-8 text/u);
    await fs.writeFile(original, Buffer.alloc(2_000_001));
    await assert.rejects(readLocalMeetingTranscriptFile(original), /at most 2 MB/u);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("local meeting create and source addition inject the whole selected file", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-meeting-input-"));
  const localFilePath = path.join(directory, "Встреча.txt");
  const text = "Участник 1: начало\nУчастник 2: конец\n";
  try {
    await fs.writeFile(localFilePath, text, { mode: 0o600 });
    const create = await buildLocalMeetingTranscriptArguments({
      companySlug: "acme",
      nativeTool: "create_meeting",
      localFilePath,
      rawArguments: {
        companySlug: "acme",
        title: "Совещание",
        clientRequestId: "create-meeting-once",
        fullTranscriptConfirmed: true,
      },
    });
    assert.equal(create.transcriptText, text);
    assert.equal(JSON.stringify(create).includes(localFilePath), false);
    const addition = await buildLocalMeetingTranscriptArguments({
      companySlug: "acme",
      nativeTool: "add_meeting_source",
      localFilePath,
      rawArguments: {
        meetingId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        kind: "transcript",
        origin: "user_supplied",
        fullTranscriptConfirmed: true,
      },
    });
    assert.equal(addition.contentText, text);
    assert.equal(addition.originalName, "Встреча.txt");
    assert.equal(JSON.stringify(addition).includes(localFilePath), false);
    await assert.rejects(buildLocalMeetingTranscriptArguments({
      companySlug: "acme",
      nativeTool: "add_meeting_source",
      localFilePath,
      rawArguments: { meetingId: addition.meetingId, kind: "transcript", contentText: "excerpt", fullTranscriptConfirmed: true },
    }), /complete original source/u);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("universal import uploads only declared local snapshots and hides internal file sessions", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-import-files-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "files"));
  const bytes = Buffer.from("historical import file");
  await fs.writeFile(path.join(root, "files", "data.txt"), bytes);
  const id = crypto.randomUUID(), fileId = crypto.randomUUID();
  const session = { id: fileId, path: "files/data.txt", sizeBytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), expiresAt: new Date(Date.now() + 3600000).toISOString(), uploadPath: `/api/agent-workspaces/import-files/${fileId}/content` };
  const receipt = () => ({ structuredContent: { import: { id, status: "awaiting_files" }, fileUploads: [session] } });
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let uploads = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).pathname, session.uploadPath);
    const chunks = []; for await (const chunk of options.body) chunks.push(Buffer.from(chunk));
    assert.deepEqual(Buffer.concat(chunks), bytes); uploads++;
    return new Response(JSON.stringify({ uploaded: true, remainingFiles: 0 }), { status: 200 });
  };
  const args = { manifestPath: path.join(root, "import.json"), origin: "https://trelio.test", token: "synthetic-token" };
  const result = await uploadLocalImportFiles({ ...args, rawResult: receipt() });
  assert.equal(uploads, 1); assert.equal(result.structuredContent.import.status, "ready");
  assert.equal("fileUploads" in result.structuredContent, false); assert.equal(JSON.stringify(result).includes("historical import file"), false);
  for (const patch of [{ path: "files/../../outside" }, { sha256: "0".repeat(64) }, { uploadPath: "https://other.test/exfiltrate" }]) {
    await assert.rejects(() => uploadLocalImportFiles({ ...args, rawResult: { structuredContent: { import: { id }, fileUploads: [{ ...session, ...patch }] } } }));
  }
  assert.equal(uploads, 1);
  await fs.symlink(path.join(root, "files"), path.join(root, "linked"));
  await fs.symlink(path.join(root, "linked"), path.join(root, "files", "link"));
  await assert.rejects(() => uploadLocalImportFiles({ ...args, rawResult: { structuredContent: { import: { id }, fileUploads: [{ ...session, path: "files/link/data.txt" }] } } }), /symlinks/u);
  const denied = { isError: true, content: [{ type: "text", text: "IMPORT_ACCESS_DENIED" }] };
  assert.equal(await uploadLocalImportFiles({ ...args, rawResult: denied }), denied);
});

const fileIntent = { chatId: crypto.randomUUID(), clientRequestId: crypto.randomUUID(), userExplicitlyRequestedImmediateSend: true };
const messengerResponse = (bytes, fileId, encrypted) => new Response(bytes, { headers: {
  "content-length": String(bytes.length), "x-trelio-messenger-file-id": fileId,
  "x-trelio-encrypted": encrypted ? "1" : "0",
  ...(!encrypted && { "x-trelio-file-name": encodeURIComponent("Планы этажей.pdf") }),
} });

test("messenger binary delivery refuses a different file, wrong mode and an error response", async () => {
  const fileId = crypto.randomUUID();
  for (const response of [messengerResponse("test",crypto.randomUUID(),false),
    messengerResponse("test",fileId,true),new Response("{}")]) {
    await assert.rejects(openMessengerFileResponse({ response, fileId }), { code:"LOCAL_ACTION_INVALID_DOWNLOAD" });
  }
});

for (const nativeTool of ["upload_attachment", "upload_knowledge_base_attachment", "upload_import_package", "upload_messenger_file"]) {
  test(`${nativeTool} staging keeps the path local and builds plain stream metadata`, async () => {
    const sourceDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-local-upload-test-"));
    const sourcePath = path.join(sourceDirectory, "Планы этажей.pdf");
    const sourceBytes = Buffer.from("%PDF-1.7\nstreaming attachment test\n%%EOF", "utf8");
    await fs.writeFile(sourcePath, sourceBytes, { mode: 0o600 });
    let staging;

    try {
      staging = await stageLocalTaskAttachmentUpload(sourcePath);
      assert.notEqual(staging.stagedFilePath, sourcePath);
      assert.equal(staging.sizeBytes, sourceBytes.byteLength);
      assert.equal(staging.sha256, crypto.createHash("sha256").update(sourceBytes).digest("hex"));
      assert.deepEqual(await fs.readFile(staging.stagedFilePath), sourceBytes);

      const prepared = await buildLocalTaskAttachmentStreamRequest({
        nativeTool,
        rawArguments: {
          companySlug: "acme",
          pageSlug: "knowledge",
          projectSlug: "mobile",
          taskNumber: 17,
          clientRequestId: "stream-plain-pdf",
          ...(nativeTool === "upload_messenger_file" && fileIntent),
          dataBase64: "must-not-cross-the-boundary",
          localFilePath: "/must/not/cross/the-boundary.pdf",
        },
        staging,
      });
      if (nativeTool === "upload_messenger_file") {
        assert.equal(prepared.value.chatId, fileIntent.chatId);
        assert.equal(prepared.value.taskNumber, undefined);
        await assert.rejects(buildLocalTaskAttachmentStreamRequest({ nativeTool, staging, rawArguments: {
          companySlug:"acme", ...fileIntent, userExplicitlyRequestedImmediateSend:false,
        }}), { code:"LOCAL_CONTEXT_INVALID_INPUT" });
        const fileId = crypto.randomUUID();
        const saved = await openMessengerFileResponse({ response: messengerResponse(sourceBytes, fileId, false), fileId,
          materialize: async ({bytes}) => { assert.deepEqual(bytes,sourceBytes); return {localFilePath:"private"}; } });
        assert.equal(saved.structuredContent.originalName, prepared.value.fileName);
        assert.equal(saved.structuredContent.delivery, "local-file");
        assert.doesNotMatch(JSON.stringify(saved), /dataBase64|streaming attachment test/u);
      }
      assert.equal(prepared.value.fileName, "Планы этажей.pdf");
      if (nativeTool === "upload_import_package") {
        assert.equal(Object.hasOwn(prepared.value, "contentType"), false);
        assert.equal(Object.hasOwn(prepared.value, "taskNumber"), false);
        assert.equal(Object.hasOwn(prepared.value, "projectSlug"), false);
        await assert.rejects(() => buildLocalTaskAttachmentStreamRequest({ nativeTool, rawArguments: { companySlug: "acme", clientRequestId: "encrypted-import" }, staging, companyEncryption: {} }), /plain company/u);
      } else assert.equal(prepared.value.contentType, "application/pdf");
      assert.equal(prepared.value.delivery, "local-stream");
      if (nativeTool === "upload_knowledge_base_attachment") {
        assert.equal(prepared.value.pageSlug, "knowledge");
        assert.equal(Object.hasOwn(prepared.value, "taskNumber"), false);
        assert.equal(Object.hasOwn(prepared.value, "projectSlug"), false);
      }
      assert.equal(prepared.value.sizeBytes, sourceBytes.byteLength);
      assert.equal(prepared.value.sha256, staging.sha256);
      assert.equal(Object.hasOwn(prepared.value, "dataBase64"), false);
      assert.equal(Object.hasOwn(prepared.value, "localFilePath"), false);
      assert.equal(Object.hasOwn(prepared.value, "encryptedSourceFingerprint"), false);
      assert.equal(JSON.stringify(prepared.value).includes(sourcePath), false);
    } finally {
      if (staging) {
        await fs.rm(staging.temporaryDirectory, { recursive: true, force: true });
      }
      await fs.rm(sourceDirectory, { recursive: true, force: true });
    }
  });

  if (nativeTool === "upload_import_package") continue;
  test(`${nativeTool} encryption stays binary and decrypts to the staged source`, async () => {
    const sourceDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-encrypted-upload-test-"));
    const sourcePath = path.join(sourceDirectory, "secret.pdf");
    const sourceBytes = Buffer.from("%PDF-1.7\nconfidential floor plan\n%%EOF", "utf8");
    await fs.writeFile(sourcePath, sourceBytes, { mode: 0o600 });
    const device = await createAgentEncryptionDevice();
    const companyEncryption = {
      runtime: {
        company: { id: "11111111-1111-4111-8111-111111111111", slug: "acme" },
        scope: {
          id: "22222222-2222-4222-8222-222222222222",
          epoch: 1,
          publicEncryptionJwk: device.publicEncryptionJwk,
        },
        device: { id: "33333333-3333-4333-8333-333333333333" },
      },
      device,
      scopePrivateEncryptionKey: {
        privateKey: device.privateKeys.encryptionPrivateKey,
        privateJwk: device.privateBundle.encryptionPrivateJwk,
      },
    };
    let staging;
    let opened;

    try {
      staging = await stageLocalTaskAttachmentUpload(sourcePath);
      const prepared = await buildLocalTaskAttachmentStreamRequest({
        nativeTool,
        rawArguments: {
          companySlug: "acme",
          pageSlug: "knowledge",
          projectSlug: "mobile",
          taskNumber: 17,
          fileName: "secret.pdf",
          contentType: "application/pdf",
          clientRequestId: "stream-encrypted-pdf",
          ...(nativeTool === "upload_messenger_file" && fileIntent),
        },
        staging,
        companyEncryption,
      });
      assert.equal(prepared.value.delivery, "local-stream");
      if (nativeTool === "upload_knowledge_base_attachment") {
        assert.equal(prepared.value.pageSlug, "knowledge");
        assert.equal(Object.hasOwn(prepared.value, "taskNumber"), false);
        assert.equal(Object.hasOwn(prepared.value, "projectSlug"), false);
      }
      assert.equal(Object.hasOwn(prepared.value, "dataBase64"), false);
      assert.match(prepared.value.fileName, /^~e1:/u);
      assert.match(prepared.value.contentType, /^~e1:/u);
      assert.match(prepared.value.encryptedSourceFingerprint, /^[0-9a-f]{64}$/u);
      assert.notEqual(prepared.value.encryptedSourceFingerprint, staging.sha256);
      assert.equal((await fs.stat(prepared.uploadFilePath)).size, prepared.sizeBytes);
      await assert.rejects(fs.stat(staging.stagedFilePath), { code: "ENOENT" });

      const ciphertext = await fs.readFile(prepared.uploadFilePath);
      const header = JSON.parse(ciphertext.subarray(12, 12 + ciphertext.readUInt32BE(8)).toString("utf8"));
      assert.equal(header.aad.entityType, nativeTool === "upload_knowledge_base_attachment"
        ? "file.company_page_attachments" : nativeTool === "upload_messenger_file" ? "file.messenger_files" : "file.task_attachments");
      if (nativeTool === "upload_messenger_file") {
        const fileId = crypto.randomUUID();
        const saved = await openMessengerFileResponse({ response: messengerResponse(ciphertext, fileId, true), fileId,
          companyEncryption, materialize: async ({ bytes }) => { assert.deepEqual(bytes, sourceBytes); return {localFilePath:"private"}; } });
        assert.equal(saved.structuredContent.originalName, "secret.pdf");
        assert.doesNotMatch(JSON.stringify(saved), /dataBase64|confidential floor plan/u);
        assert.ok(!JSON.stringify(prepared.value).includes("secret.pdf"));
      }
      opened = await decryptFileFromCompanyContainerBytes({
        bytes: ciphertext,
        scopePrivateKey: device.privateKeys.encryptionPrivateKey,
        scopePrivateJwk: device.privateBundle.encryptionPrivateJwk,
        expectedCiphertextSha256: prepared.sha256,
        maximumPlaintextBytes: 1024,
      });
      assert.deepEqual(opened.bytes, sourceBytes);
      assert.equal(opened.originalName, "secret.pdf");
      assert.equal(opened.mimeType, "application/pdf");

      const metadata = await decryptCompanyPayload({
        encryptedPayload: prepared.payloads[0],
        scopePrivateKey: device.privateKeys.encryptionPrivateKey,
        scopePrivateJwk: device.privateBundle.encryptionPrivateJwk,
      });
      assert.deepEqual(metadata.values, {
        original_name: "secret.pdf",
        mime_type: "application/pdf",
      });
    } finally {
      opened?.bytes.fill(0);
      if (staging) {
        await fs.rm(staging.temporaryDirectory, { recursive: true, force: true });
      }
      await fs.rm(sourceDirectory, { recursive: true, force: true });
    }
  });
}

test("encrypted task attachment metadata retries three transient network responses", async () => {
  let attempts = 0;
  const server = http.createServer(async (request, response) => {
    for await (const _chunk of request) {
      // Consume the exact small JSON request before deciding its response.
    }
    attempts += 1;
    if (attempts <= 3) {
      response.writeHead(503, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: "temporary payload storage outage" }));
      return;
    }
    response.writeHead(201, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const address = server.address();
    await uploadLocalTaskAttachmentPayloads({
      origin: `http://127.0.0.1:${address.port}`,
      token: "test-token",
      companyEncryption: {
        runtime: {
          company: { slug: "acme" },
          device: { id: "33333333-3333-4333-8333-333333333333" },
        },
      },
      payloads: [{ entityId: "payload-1" }],
      retryDelaysMs: [1, 1, 1],
    });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }

  assert.equal(attempts, 4);
});

for (const nativeTool of ["upload_attachment", "upload_knowledge_base_attachment"]) {
  test(`${nativeTool} recovery never replays the one-use proof-bearing action`, async () => {
    const uploadId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const requests = [];
    let recoveryAttempts = 0;
    const server = http.createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      requests.push({
        method: request.method,
        url: request.url,
        body: Buffer.concat(chunks).toString("utf8"),
      });

      if (request.method === "POST") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({
          isError: true,
          structuredContent: {
            code: "TASK_ATTACHMENT_UPLOAD_SESSION_IN_PROGRESS",
            retryable: true,
          },
          content: [{ type: "text", text: "retry" }],
        }));
        return;
      }

      recoveryAttempts += 1;
      if (recoveryAttempts <= 3) {
        response.writeHead(409, { "content-type": "application/json", "retry-after": "0" });
        response.end(JSON.stringify({
          code: "TASK_ATTACHMENT_UPLOAD_SESSION_NOT_READY",
          message: "not committed yet",
        }));
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        uploadSession: {
          id: uploadId,
          uploadPath: `/api/agent-workspaces/task-attachment-uploads/${uploadId}/content`,
          sizeBytes: 17,
          sha256: "a".repeat(64),
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

    const actionRequest = {
      nativeTool,
      runtimeSessionProof: { nonce: "one-use-proof" },
      arguments: {
        companySlug: "acme",
        ...(nativeTool === "upload_knowledge_base_attachment"
          ? { pageSlug: "knowledge" } : { projectSlug: "mobile", taskNumber: 17 }),
        delivery: "local-stream",
        clientRequestId: "prepare-retry",
      },
    };

    try {
      const address = server.address();
      const result = await prepareLocalTaskAttachmentUploadSession({
        origin: `http://127.0.0.1:${address.port}`,
        token: "test-token",
        companySlug: "acme",
        actionRequest,
        retryDelaysMs: [1, 1, 1],
      });
      assert.equal(result.structuredContent.uploadSession.id, uploadId);
    } finally {
      await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }

    if (nativeTool === "upload_knowledge_base_attachment") {
      assert.ok(requests.slice(1).every((entry) => entry.url.includes("nativeTool=upload_knowledge_base_attachment")));
    }
    assert.equal(requests.filter((request) => request.method === "POST").length, 1);
    assert.equal(requests.filter((request) => request.method === "GET").length, 4);
    assert.equal(requests[0].body, JSON.stringify(actionRequest));
    assert.ok(requests.slice(1).every((request) => (
      request.url.includes("/task-attachment-uploads/resolve?clientRequestId=prepare-retry")
      && !request.url.includes("one-use-proof")
      && request.body === ""
    )));
  });
}

test("binary task attachment upload reopens the same file for three safe retries", async () => {
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-upload-retry-test-"));
  const uploadFilePath = path.join(temporaryDirectory, "attachment.bin");
  const bytes = Buffer.from("same immutable attachment bytes", "utf8");
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  await fs.writeFile(uploadFilePath, bytes, { mode: 0o600 });
  const receivedBodies = [];
  const receivedHeaders = [];
  const uploadId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    receivedBodies.push(Buffer.concat(chunks));
    receivedHeaders.push(request.headers);
    if (receivedBodies.length <= 3) {
      response.writeHead(503, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: "Temporary storage outage" }));
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const address = server.address();
    const result = await uploadLocalTaskAttachmentStream({
      origin: `http://127.0.0.1:${address.port}`,
      token: "test-token",
      uploadSession: {
        id: uploadId,
        uploadPath: `/api/agent-workspaces/task-attachment-uploads/${uploadId}/content`,
        sizeBytes: bytes.byteLength,
        sha256: digest,
      },
      uploadFilePath,
      retryDelaysMs: [1, 1, 1],
    });
    assert.deepEqual(result.structuredContent, { ok: true });
    assert.deepEqual(result.content, [{ type: "text", text: JSON.stringify({ ok: true }) }]);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }

  assert.equal(receivedBodies.length, 4);
  for (let index = 0; index < receivedBodies.length; index += 1) {
    assert.deepEqual(receivedBodies[index], bytes);
    assert.equal(receivedHeaders[index]["content-length"], String(bytes.byteLength));
    assert.equal(receivedHeaders[index]["x-trelio-content-sha256"], digest);
  }
});


test("private task creation seals one owner-scoped payload and preserves semantic idempotency", async () => {
  const device = await createAgentEncryptionDevice();
  const companyEncryption = {
    runtime: {
      company: { id: "11111111-1111-4111-8111-111111111111", slug: "acme" },
      viewer: { userId: "11111111-1111-4111-8111-111111111112" },
      scope: { id: "22222222-2222-4222-8222-222222222222", epoch: 1,
        publicEncryptionJwk: device.publicEncryptionJwk },
      device: { id: "33333333-3333-4333-8333-333333333333" },
    },
    device,
    scopePrivateEncryptionKey: {
      privateKey: device.privateKeys.encryptionPrivateKey,
      privateJwk: device.privateBundle.encryptionPrivateJwk,
    },
  };
  const original = { companySlug: "acme", title: "Private owner title", descriptionMarkdown: "**Private note**",
    userExplicitlyRequestedPrivateTask: true, clientRequestId: "private-task-request" };
  const protect = (argumentsValue, encryption = companyEncryption) => protectLocalActionArguments({
    nativeTool: "create_private_task", arguments: argumentsValue, companyEncryption: encryption,
  });
  const sealed = await protect(original);
  assert.equal(sealed.payloads.length, 1);
  assert.equal(sealed.payloads[0].entityType, "api.private_task_mutation");
  assert.doesNotMatch(JSON.stringify({ value: sealed.value, payloads: sealed.payloads }), /Private (owner title|note)/u);
  assert.deepEqual((await protect(original)).value, sealed.value);
  assert.notEqual((await protect({ ...original, title: "Edited title" })).value.title, sealed.value.title);
  assert.notEqual((await protect(original, { ...companyEncryption, runtime: { ...companyEncryption.runtime,
    viewer: { userId: "11111111-1111-4111-8111-111111111113" } } })).value.title, sealed.value.title);
  const decoded = await decryptCompanyPayload({ encryptedPayload: sealed.payloads[0],
    scopePrivateKey: device.privateKeys.encryptionPrivateKey, scopePrivateJwk: device.privateBundle.encryptionPrivateJwk });
  assert.equal(decoded.values.title, original.title);
  assert.equal(decoded.values.description_plain_text, "Private note");
});

for (const suite of [COMPANY_ENCRYPTION_SUITE, COMPANY_ENCRYPTION_PQ_SUITE]) {
  test("protected draft replacement preserves both revisions and accepts only exact retries " + suite, async () => {
    const device = await createAgentEncryptionDevice(suite);
    const companyEncryption = {
      runtime: {
        suite, company: { id: crypto.randomUUID(), slug: "acme" },
        scope: { id: crypto.randomUUID(), epoch: 1, publicEncryptionJwk: device.publicEncryptionJwk },
        device: { id: crypto.randomUUID() },
      },
      device,
      scopePrivateEncryptionKey: {
        privateKey: device.privateKeys.encryptionPrivateKey,
        privateJwk: device.privateBundle.encryptionPrivateJwk,
      },
    };
    // Only the storage transport is simulated. Reuse the production upload,
    // decrypt and equality check when a fresh encryption hits an occupied UUID.
    const stored = new Map();
    const requestPayloads = async (_origin, _token, url, options) => {
      const body = JSON.parse(options.body);
      if (url === "/api/agent-workspaces/encryption/payloads/resolve") {
        return Response.json({ payloads: body.entityIds.map(id => stored.get(id)).filter(Boolean) });
      }
      assert.equal(url, "/api/agent-workspaces/encryption/payloads");
      if (body.payloads.some(p => stored.has(p.entityId))) throw new TrelioApiError(409, "Existing payload");
      for (const payload of body.payloads) stored.set(payload.entityId, payload);
      return Response.json({ stored: body.payloads.length }, { status: 201 });
    };
    const upload = async (nativeTool, args) => {
      const sealed = await protectLocalActionArguments({ nativeTool, arguments: args, companyEncryption });
      assert.equal(sealed.value.clientRequestId, args.clientRequestId);
      assert.equal(sealed.value.previousRevision, args.previousRevision);
      assert.doesNotMatch(JSON.stringify([sealed.value, sealed.payloads]), /DRAFT_CANARY/u);
      await uploadLocalActionPayloads({ ...sealed, companyEncryption, requestPayloads, origin: "https://example.test" });
      return sealed;
    };
    const opened = async sealed => Promise.all(sealed.payloads.map(async ({ entityId }) =>
      (await decryptCompanyPayload({ encryptedPayload: stored.get(entityId),
        scopePrivateKey: device.privateKeys.encryptionPrivateKey,
        scopePrivateJwk: device.privateBundle.encryptionPrivateJwk })).values));

    // Reusing the request id across methods also checks that a parent task,
    // its subtask and a later patch cannot share a protected object by accident.
    const key = { companySlug: "acme", clientRequestId: crypto.randomUUID() };
    for (const nativeTool of ["create_task", "create_subtask", "apply_task_patch", "update_task_title",
      "update_task_description", "update_checklist", "update_contact"]) {
      const creating = nativeTool === "create_task" || nativeTool === "create_subtask";
      const fields = suffix => {
        const title = "DRAFT_CANARY_" + suffix;
        if (nativeTool === "update_contact") return { ...key, displayName: title };
        const target = { ...key, projectSlug: "mobile" };
        if (nativeTool === "update_task_description") return { ...target, taskNumber: 12, descriptionText: title };
        return nativeTool === "create_task"
          ? { ...target, title, descriptionMarkdown: "**" + title + "**", checklists: [{ title, items: [{ content: title }] }] }
          : { ...target, title, taskNumber: 12 };
      };
      const original = await upload(nativeTool, fields("first"));
      await assert.rejects(upload(nativeTool, fields("second")), { statusCode: 409 });
      const edit = { ...fields("second"), previousRevision: crypto.randomUUID(),
        [creating ? "creationDecision" : "changeDecision"]: "skip_review" };
      const revised = await upload(nativeTool, edit);
      assert.ok(revised.payloads.length > 0);
      assert.ok(revised.payloads.every(p => !original.payloads.some(q => q.entityId === p.entityId)));
      const token = creating ? "creationReviewToken" : "changeReviewToken";
      const submit = { ...edit, [token]: "fixture" };
      for (let attempt = 0; attempt < 2; attempt++) {
        const saved = await upload(nativeTool, submit);
        assert.deepEqual(saved.value, { ...revised.value, [token]: "fixture" });
      }
      await assert.rejects(upload(nativeTool, { ...edit, ...fields("third") }), { statusCode: 409 });
      await upload(nativeTool, { ...edit, ...fields("third"), previousRevision: crypto.randomUUID() });
      assert.deepEqual(await opened(original), Object.values(original.expectedPayloadValues));
      assert.deepEqual(await opened(revised), Object.values(revised.expectedPayloadValues));
    }

    // An identically named field on a tool without draft replacement must
    // never turn a conflicting retry into a new content location.
    const ordinary = { clientRequestId: crypto.randomUUID(), bodyText: "DRAFT_CANARY_first" };
    await upload("create_comment", ordinary);
    await assert.rejects(upload("create_comment", { ...ordinary, previousRevision: crypto.randomUUID(),
      bodyText: "DRAFT_CANARY_second" }), { statusCode: 409 });
  });
}

test("local action protects nested task content and converts Markdown before upload", async () => {
  const device = await createAgentEncryptionDevice();
  const companyEncryption = {
    runtime: {
      company: { id: "11111111-1111-4111-8111-111111111111", slug: "acme" },
      scope: {
        id: "22222222-2222-4222-8222-222222222222",
        epoch: 1,
        publicEncryptionJwk: device.publicEncryptionJwk,
      },
      device: { id: "33333333-3333-4333-8333-333333333333" },
    },
    device,
    scopePrivateEncryptionKey: {
      privateKey: device.privateKeys.encryptionPrivateKey,
      privateJwk: device.privateBundle.encryptionPrivateJwk,
    },
  };
  const protectedRequest = await protectLocalActionArguments({
    nativeTool: "create_task",
    arguments: {
      companySlug: "acme",
      projectSlug: "e-44444444-4444-4444-8444-444444444444",
      title: "Секретная задача",
      descriptionMarkdown: "## План\n\n- Первый шаг\n- Второй шаг",
      checklists: [{ title: "Проверка", items: [{ content: "Не утечь" }] }],
      statusCode: "todo",
      clientRequestId: "create-task-test",
    },
    companyEncryption,
  });

  assert.match(protectedRequest.value.title, /^~e1:/u);
  assert.equal(Object.hasOwn(protectedRequest.value, "descriptionMarkdown"), false);
  assert.equal(protectedRequest.value.descriptionJson.$trelioE2ee.v, 1);
  assert.match(protectedRequest.value.checklists[0].title, /^~e1:/u);
  assert.match(protectedRequest.value.checklists[0].items[0].content, /^~e1:/u);
  assert.equal(protectedRequest.value.companySlug, "acme");
  assert.equal(protectedRequest.value.statusCode, "todo");
  assert.doesNotMatch(JSON.stringify(protectedRequest.value), /Секретная|Первый шаг|Не утечь/u);

  const decryptedValues = [];
  for (const payload of protectedRequest.payloads) {
    decryptedValues.push(await decryptCompanyPayload({
      encryptedPayload: payload,
      scopePrivateKey: device.privateKeys.encryptionPrivateKey,
      scopePrivateJwk: device.privateBundle.encryptionPrivateJwk,
    }));
  }
  assert.match(JSON.stringify(decryptedValues), /Секретная задача/u);
  assert.match(JSON.stringify(decryptedValues), /bulletList/u);
  assert.match(JSON.stringify(decryptedValues), /Не утечь/u);

  const memberId = "66666666-6666-4666-8666-666666666666";
  const groupId = "77777777-7777-4777-8777-777777777777";
  const description = {
    type: "doc",
    content: [{ type: "paragraph", content: [
      { type: "mention", attrs: { id: memberId, entityType: "member", username: "private-mention-name" } },
      { type: "text", text: " private description @not-a-mention " },
      { type: "mention", attrs: { id: memberId, entityType: "member" } },
      { type: "mention", attrs: { id: groupId, entityType: "group" } },
    ] }],
  };
  const descriptionOptions = {
    nativeTool: "update_task_description", companyEncryption,
    arguments: { companySlug: "acme", projectSlug: `e-${actionRunId}`, taskNumber: 9,
      clientRequestId: "description-metadata-test", descriptionJson: description },
  };
  const localDescription = await protectLocalActionArguments({ ...descriptionOptions, includeTaskMentions: true });
  assert.deepEqual(localDescription.value.encryptedTaskDescriptionMentions, {
    memberIds: [memberId], groupIds: [groupId],
  });
  assert.ok(localDescription.value.descriptionJson.$trelioE2ee);
  assert.doesNotMatch(JSON.stringify(localDescription.value), /private-mention-name|private description|@not-a-mention/u);
  const decryptedDescription = await decryptCompanyPayload({
    encryptedPayload: localDescription.payloads[0],
    scopePrivateKey: device.privateKeys.encryptionPrivateKey,
    scopePrivateJwk: device.privateBundle.encryptionPrivateJwk,
  });
  assert.deepEqual(decryptedDescription.values.description_json, description);
  assert.equal((await protectLocalActionArguments(descriptionOptions)).value.encryptedTaskDescriptionMentions, undefined);
  await assert.rejects(protectLocalActionArguments({ ...descriptionOptions, includeTaskMentions: true,
    arguments: { ...descriptionOptions.arguments, encryptedTaskDescriptionMentions: { memberIds: [memberId], groupIds: [] } },
  }), { code: "LOCAL_CONTEXT_INVALID_INPUT" });

  for (const nativeTool of ["create_comment", "update_comment"]) {
    const commentOptions = {
      nativeTool, companyEncryption, includeTaskMentions: true,
      arguments: { companySlug: "acme", projectSlug: `e-${actionRunId}`, taskNumber: 9, bodyJson: description },
    };
    const comment = await protectLocalActionArguments(commentOptions);
    assert.deepEqual(comment.value.encryptedTaskCommentMentions, { memberIds: [memberId], groupIds: [groupId] });
    assert.ok(comment.value.bodyJson.$trelioE2ee);
    assert.equal(Object.hasOwn(comment.value, "encryptedTaskDescriptionMentions"), false);
    assert.doesNotMatch(JSON.stringify(comment.value), /private-mention-name|private description|@not-a-mention/u);
    await assert.rejects(protectLocalActionArguments({
      ...commentOptions, arguments: { ...commentOptions.arguments, encryptedTaskCommentMentions: {} },
    }), { code: "LOCAL_CONTEXT_INVALID_INPUT" });
  }

  const launchPath = "/Users/Fixture/Private company folder  ";
  const launch = await protectLocalActionArguments({ nativeTool: "register_codex_folder",
    arguments: { clientRequestId: "44444444-4444-4444-8444-444444444444", folderPath: launchPath }, companyEncryption });
  assert.match(launch.value.folderPath, /^~e1:.*folder_path/u);
  assert.equal(launch.payloads[0].entityType, "agent_codex.launch_folder");
  assert.equal(launch.payloads[0].aad.entityType, "agent_codex.launch_folder");
  assert.doesNotMatch(JSON.stringify({ value: launch.value, payloads: launch.payloads }), /Private company folder/u);
  const launchPayload = await decryptCompanyPayload({ encryptedPayload: launch.payloads[0],
    scopePrivateKey: device.privateKeys.encryptionPrivateKey, scopePrivateJwk: device.privateBundle.encryptionPrivateJwk });
  assert.equal(launchPayload.values.folder_path, launchPath);

  const meetingSource = await protectLocalActionArguments({
    nativeTool: "add_meeting_source",
    arguments: {
      meetingId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      kind: "transcript",
      origin: "user_supplied",
      contentText: "Полная расшифровка встречи",
      originalName: "Встреча.txt",
      fullTranscriptConfirmed: true,
    },
    companyEncryption,
  });
  assert.equal(meetingSource.value.fullTranscriptConfirmed, true);
  assert.match(meetingSource.value.contentText, /^~e1:/u);
  assert.match(meetingSource.value.originalName, /^~e1:/u);
  assert.doesNotMatch(JSON.stringify(meetingSource.value), /Полная расшифровка|Встреча\.txt/u);
  const meetingCreate = await protectLocalActionArguments({
    nativeTool: "create_meeting",
    arguments: {
      companySlug: "acme",
      title: "Закрытая встреча",
      transcriptText: "Полная исходная расшифровка",
      clientRequestId: "meeting-create-from-file",
      fullTranscriptConfirmed: true,
    },
    companyEncryption,
  });
  assert.match(meetingCreate.value.transcriptText, /^~e1:/u);
  assert.match(meetingCreate.value.title, /^~e1:/u);
  assert.doesNotMatch(JSON.stringify(meetingCreate.value), /Полная исходная|Закрытая встреча/u);

  const deletedWorkspaceId = "11111111-1111-4111-8111-111111111111";
  const deletionMirror = { workspaceEntries: [{ id: deletedWorkspaceId, title: "Лишний воркспейс", description: "Не удерживать это описание", updatedAt: "2026-09-10T12:00:00.000Z" }] };
  const deletion = await protectLocalActionArguments({ nativeTool: "delete_workspace",
    arguments: { workspaceId: deletedWorkspaceId, reason: " Создан дважды ", userRequestedDeletion: true },
    mirror: deletionMirror, companyEncryption });
  assert.doesNotMatch(JSON.stringify(deletion.value), /Лишний|Создан|Не удерживать/);
  assert.equal(deletion.value.userRequestedDeletion, true);
  assert.equal(deletion.value.expectedUpdatedAt, "2026-09-10T12:00:00.000Z");
  assert.equal(deletion.payloads.length, 1);
  const deletionValues = await decryptCompanyPayload({ encryptedPayload: deletion.payloads[0],
    scopePrivateKey: device.privateKeys.encryptionPrivateKey, scopePrivateJwk: device.privateBundle.encryptionPrivateJwk });
  assert.deepEqual(deletionValues.values, { deletion_reason: "Создан дважды", title: "Лишний воркспейс" });
  await assert.rejects(protectLocalActionArguments({ nativeTool: "delete_workspace",
    arguments: { workspaceId: deletedWorkspaceId, reason: "  ", userRequestedDeletion: true },
    mirror: deletionMirror, companyEncryption }), /ordinary Workspaces also require the user's reason/);

  const unfiledDeletion = await protectLocalActionArguments({ nativeTool: "delete_workspace",
    arguments: { workspaceId: deletedWorkspaceId, userRequestedDeletion: true },
    mirror: { workspaceEntries: [{ ...deletionMirror.workspaceEntries[0], placement: "unfiled" }] }, companyEncryption });
  assert.equal(unfiledDeletion.payloads.length, 0, "Temporary deletion retains no title/reason payload");
  assert.deepEqual(unfiledDeletion.value, { workspaceId: deletedWorkspaceId, userRequestedDeletion: true,
    expectedUpdatedAt: deletionMirror.workspaceEntries[0].updatedAt });

  const contactRequest = await protectLocalActionArguments({
    nativeTool: "create_contact",
    arguments: {
      companySlug: "acme",
      kind: "person",
      displayName: "Закрытый контакт",
      channels: [{ kind: "email", value: "private@example.test", source: "Лично" }],
      identifiers: [{ kind: "other", value: "Скрытый идентификатор" }],
    },
    companyEncryption,
  });
  assert.match(contactRequest.value.channels[0].value, /^~e1:/u);
  assert.match(contactRequest.value.identifiers[0].value, /^~e1:/u);
  assert.doesNotMatch(JSON.stringify(contactRequest.value), /private@example|Скрытый идентификатор/u);

  const mirrorWithCustomFields = structuredClone(mirror);
  mirrorWithCustomFields.tasks[0].payload.task.customFields = {
    fields: [
      { id: "text-field", fieldType: "text" },
      { id: "date-field", fieldType: "date" },
    ],
  };
  const customFieldRequest = await protectLocalActionArguments({
    nativeTool: "apply_task_patch",
    arguments: {
      companySlug: "acme",
      projectSlug: "mobile-legacy",
      taskNumber: 17,
      customFieldValues: [
        { fieldId: "text-field", value: "Закрытая заметка" },
        { fieldId: "date-field", value: "2026-09-02" },
      ],
      clientRequestId: "custom-fields-test",
    },
    companyEncryption,
    mirror: mirrorWithCustomFields,
  });
  assert.match(customFieldRequest.value.customFieldValues[0].value, /^~e1:/u);
  assert.equal(customFieldRequest.value.customFieldValues[1].value, "2026-09-02");
  assert.doesNotMatch(JSON.stringify(customFieldRequest.value), /Закрытая заметка/u);

  await assert.rejects(
    protectLocalActionArguments({
      nativeTool: "update_task_custom_field",
      arguments: {
        companySlug: "acme",
        projectSlug: "mobile",
        taskNumber: 17,
        fieldId: "missing-field",
        value: "Неизвестный тип",
        clientRequestId: "missing-custom-field-test",
      },
      companyEncryption,
      mirror: mirrorWithCustomFields,
    }),
    (error) => error?.code === "LOCAL_ACTION_CUSTOM_FIELD_TYPE_UNKNOWN",
  );
});

test("encrypted procedure plan and apply reconstruct the same exact content markers", async () => {
  const device = await createAgentEncryptionDevice();
  const companyEncryption = {
    runtime: {
      company: { id: "11111111-1111-4111-8111-111111111111", slug: "acme" },
      scope: {
        id: "22222222-2222-4222-8222-222222222222",
        epoch: 1,
        publicEncryptionJwk: device.publicEncryptionJwk,
      },
      device: { id: "33333333-3333-4333-8333-333333333333" },
    },
    device,
    scopePrivateEncryptionKey: {
      privateKey: device.privateKeys.encryptionPrivateKey,
      privateJwk: device.privateBundle.encryptionPrivateJwk,
    },
  };
  const draft = {
    title: "Закрытие месяца",
    description: "Сверить счета и подготовить итог",
    instructionsMarkdown: "# Порядок\n\n1. Получить данные.\n2. Сверить остатки.\n",
    searchTerms: ["закрытие", "сверка"],
    requiredSkillIds: ["accounting"],
    secretBindings: [{
      bindingKey: "erp",
      secretId: "99999999-9999-4999-8999-999999999999",
      label: "Вход в ERP",
    }],
    changeSummary: "Создать процедуру закрытия",
  };
  const planned = await protectLocalActionArguments({
    nativeTool: "plan_agent_procedure_change",
    arguments: {
      companySlug: "acme",
      projectSlug: "mobile",
      action: "create_draft",
      draft,
    },
    companyEncryption,
    mirror,
  });
  assert.match(planned.value.clientRequestId, /^[0-9a-f-]{36}$/u);
  assert.doesNotMatch(JSON.stringify(planned.value), /Закрытие месяца|Вход в ERP/u);

  const applied = await protectLocalActionArguments({
    nativeTool: "apply_agent_procedure_change",
    arguments: {
      companySlug: "acme",
      projectSlug: "mobile",
      planHash: "f".repeat(64),
      plan: {
        schemaVersion: 1,
        action: "create_draft",
        companySlug: "acme",
        projectSlug: "mobile",
        procedureId: "77777777-7777-4777-8777-777777777777",
        revisionId: "88888888-8888-4888-8888-888888888888",
        expectedRevision: 0,
        currentDraftRevisionId: null,
        currentPublishedRevisionId: null,
        clientRequestId: planned.value.clientRequestId,
        draft,
      },
    },
    companyEncryption,
    mirror,
  });

  assert.deepEqual(applied.value.plan.draft, planned.value.draft);
  assert.deepEqual(
    applied.payloads.map(({ entityId }) => entityId),
    planned.payloads.map(({ entityId }) => entityId),
  );
  assert.doesNotMatch(JSON.stringify(applied.value), /Сверить счета|Вход в ERP/u);
});

test("encrypted regular-work actions protect new content but preserve structural set ids", async () => {
  const device = await createAgentEncryptionDevice();
  const companyEncryption = {
    runtime: {
      company: { id: "11111111-1111-4111-8111-111111111111", slug: "acme" },
      scope: {
        id: "22222222-2222-4222-8222-222222222222",
        epoch: 1,
        publicEncryptionJwk: device.publicEncryptionJwk,
      },
      device: { id: "33333333-3333-4333-8333-333333333333" },
    },
    device,
    scopePrivateEncryptionKey: {
      privateKey: device.privateKeys.encryptionPrivateKey,
      privateJwk: device.privateBundle.encryptionPrivateJwk,
    },
  };
  const create = await protectLocalActionArguments({
    nativeTool: "create_or_update_regular_work",
    arguments: {
      operation: "create_set",
      companySlug: "acme",
      projectSlug: "mobile",
      title: "Финансовая сверка",
      description: "Закрытый порядок проверки",
      schedule: { scheduleKind: "weekly", interval: 2, weekdays: ["mon", "thu"] },
      clientRequestId: "regular-work-create-set",
    },
    companyEncryption,
    mirror,
  });
  assert.equal(Object.hasOwn(create.value, "setId"), false);
  assert.match(create.value.title, /^~e1:/u);
  assert.match(create.value.description, /^~e1:/u);
  assert.deepEqual(create.value.schedule, {
    scheduleKind: "weekly",
    interval: 2,
    weekdays: ["mon", "thu"],
  });
  assert.doesNotMatch(JSON.stringify(create.value), /Финансовая|Закрытый/u);
  const createPayload = await decryptCompanyPayload({
    encryptedPayload: create.payloads[0],
    scopePrivateKey: device.privateKeys.encryptionPrivateKey,
    scopePrivateJwk: device.privateBundle.encryptionPrivateJwk,
  });
  assert.deepEqual(createPayload.values, {
    title: "Финансовая сверка",
    description: "Закрытый порядок проверки",
  });

  const existingSetId = "99999999-9999-4999-8999-999999999999";
  const update = await protectLocalActionArguments({
    nativeTool: "create_or_update_regular_work",
    arguments: {
      operation: "update_set",
      companySlug: "acme",
      projectSlug: "mobile",
      setId: existingSetId,
      title: "Новое название",
      description: "Новое описание",
      state: "active",
      latePolicy: "missed",
      schedule: { scheduleKind: "monthly", interval: 1, monthRule: "last_day" },
      expectedRevision: 4,
      clientRequestId: "regular-work-update-set",
    },
    companyEncryption,
    mirror,
  });
  assert.equal(update.value.setId, existingSetId);
  assert.equal(update.value.latePolicy, "missed");
  assert.match(update.value.title, /^~e1:/u);

  const check = await protectLocalActionArguments({
    nativeTool: "create_or_update_regular_work",
    arguments: {
      operation: "create_item",
      companySlug: "acme",
      projectSlug: "mobile",
      setId: existingSetId,
      item: {
        mode: "check",
        title: "Проверить остатки",
        requireNote: true,
        latePolicy: "overdue",
        checkDeadline: { dayOfMonth: 20, time: "09:30" },
        descriptionMarkdown: "Сверить **фактический** остаток",
      },
      clientRequestId: "regular-work-create-check",
    },
    companyEncryption,
    mirror,
  });
  assert.equal(check.value.item.mode, "check");
  assert.equal(check.value.item.requireNote, true);
  assert.equal(check.value.item.latePolicy, "overdue");
  assert.deepEqual(check.value.item.checkDeadline, { dayOfMonth: 20, time: "09:30" });
  assert.equal(Object.hasOwn(check.value.item, "descriptionMarkdown"), false);
  assert.equal(check.value.item.descriptionJson.$trelioE2ee.v, 1);
  assert.doesNotMatch(JSON.stringify(check.value), /Сверить|фактический/u);

  const item = await protectLocalActionArguments({
    nativeTool: "create_or_update_regular_work",
    arguments: {
      operation: "create_item",
      companySlug: "acme",
      projectSlug: "mobile",
      setId: existingSetId,
      item: {
        mode: "task",
        title: "Подготовить закрытый отчёт",
        task: {
          descriptionMarkdown: "## Данные\n\n- Проверить суммы",
          urgency: 2,
          checklists: [{ title: "Контроль", items: [{ content: "Сверить остатки" }] }],
        },
      },
      clientRequestId: "regular-work-create-item",
    },
    companyEncryption,
    mirror,
  });
  assert.equal(item.value.setId, existingSetId);
  assert.match(item.value.item.title, /^~e1:/u);
  assert.equal(Object.hasOwn(item.value.item.task, "descriptionMarkdown"), false);
  assert.equal(item.value.item.task.descriptionJson.$trelioE2ee.v, 1);
  assert.match(item.value.item.task.checklists[0].title, /^~e1:/u);
  assert.match(item.value.item.task.checklists[0].items[0].content, /^~e1:/u);
  assert.doesNotMatch(JSON.stringify(item.value), /закрытый отчёт|Проверить суммы|Сверить остатки/u);

  const occurrenceId = "88888888-8888-4888-8888-888888888888";
  const complete = args => protectLocalActionArguments({
    nativeTool: "complete_regular_check",
    arguments: { companySlug: "acme", projectSlug: "mobile", setId: existingSetId, occurrenceId, ...args },
    companyEncryption,
    mirror,
  });
  // Примечание — одно текстовое поле. Его сохранение после выполнения
  // передаёт версию проверки без смены состояния и без публикации сообщения.
  const edit = { expectedUpdatedAt: "2026-09-18T08:10:12.123Z" };
  for (const [clientRequestId, selection] of [
    ["regular-complete", { isCompleted: true, userExplicitlyReportedCheckState: true }],
    ["regular-note", edit],
  ]) {
    const protectedNote = await complete({ clientRequestId, ...selection, note: "  Термометр\r\n+4 °C  " });
    const { note, ...coordinates } = protectedNote.value;
    assert.deepEqual(coordinates, {
      companySlug: "acme", projectSlug: "mobile", setId: existingSetId, occurrenceId, clientRequestId, ...selection,
    });
    assert.match(note, /^~e1:[\da-f-]{36}:note~$/u);
    assert.equal(protectedNote.payloads.length, 1);
    const payload = await decryptCompanyPayload({
      encryptedPayload: protectedNote.payloads[0],
      scopePrivateKey: device.privateKeys.encryptionPrivateKey,
      scopePrivateJwk: device.privateBundle.encryptionPrivateJwk,
    });
    assert.deepEqual(payload.values, { note: "Термометр\n+4 °C" });
  }
  const cleared = await complete({ ...edit, note: " \r\n\t", clientRequestId: "regular-clear" });
  assert.equal(cleared.value.note, "");
  assert.deepEqual(cleared.payloads, []);
  const reopened = await complete({ isCompleted: false, userExplicitlyReportedCheckState: true, clientRequestId: "regular-reopen" });
  assert.equal(Object.hasOwn(reopened.value, "note"), false);

  const comment = await protectLocalActionArguments({
    nativeTool: "create_regular_check_comment",
    arguments: {
      companySlug: "acme",
      projectSlug: "mobile",
      setId: existingSetId,
      occurrenceId,
      bodyMarkdown: "Проверил отклонение по **закрытому** отчёту",
      clientRequestId: "regular-work-comment",
      userExplicitlyRequestedImmediatePublication: true,
    },
    companyEncryption,
    mirror,
  });
  assert.equal(comment.value.setId, existingSetId);
  assert.equal(comment.value.occurrenceId, occurrenceId);
  assert.equal(comment.value.userExplicitlyRequestedImmediatePublication, true);
  assert.equal(Object.hasOwn(comment.value, "bodyMarkdown"), false);
  assert.equal(comment.value.bodyJson.$trelioE2ee.v, 1);
  assert.doesNotMatch(JSON.stringify(comment.value), /Проверил отклонение|закрытому/u);
});

test("encrypted registry actions preserve row identity and typed structure across chats", async () => {
  const device = await createAgentEncryptionDevice();
  const companyEncryption = {
    runtime: {
      company: { id: "11111111-1111-4111-8111-111111111111", slug: "acme" },
      scope: {
        id: "22222222-2222-4222-8222-222222222222",
        epoch: 1,
        publicEncryptionJwk: device.publicEncryptionJwk,
      },
      device: { id: "33333333-3333-4333-8333-333333333333" },
    },
    device,
    scopePrivateEncryptionKey: {
      privateKey: device.privateKeys.encryptionPrivateKey,
      privateJwk: device.privateBundle.encryptionPrivateJwk,
    },
  };
  for (const [nativeTool, field] of [["set_registry_workspaces", "workspaceIds"], ["set_registry_tasks", "taskIds"]]) {
    const input = { companySlug: "acme", projectSlug: `e-${actionRunId}`, registrySlug: `e-${actionWorkspaceId}`,
      expectedContextRevision: 4, clientRequestId: "exact-link-change", changeSummary: "Private link summary",
      [field]: [actionSecretId] };
    assert.equal(localReadActionNeedsMirror(nativeTool, input), false);
    const protectedRequest = await protectLocalActionArguments({ nativeTool, arguments: input,
      companyEncryption, mirror: { company: companyEncryption.runtime.company, projects: [], tasks: [] } });
    assert.equal(protectedRequest.value.expectedContextRevision, input.expectedContextRevision);
    assert.equal(protectedRequest.value.clientRequestId, input.clientRequestId);
    assert.equal(protectedRequest.value.registrySlug, input.registrySlug);
    assert.deepEqual(protectedRequest.value[field], input[field]);
    assert.doesNotMatch(JSON.stringify({ value: protectedRequest.value, payloads: protectedRequest.payloads }), /Private link summary/u);
    const decrypted = await decryptCompanyPayload({ encryptedPayload: protectedRequest.payloads[0],
      scopePrivateKey: device.privateKeys.encryptionPrivateKey, scopePrivateJwk: device.privateBundle.encryptionPrivateJwk });
    assert.equal(decrypted.values.change_summary, input.changeSummary);
    for (const changed of [{ registrySlug: "historical-registry" }, { projectSlug: "historical-project" },
      { registrySlug: "e-malformed" }]) assert.equal(localReadActionNeedsMirror(nativeTool, { ...input, ...changed }), true);
  }
  const registryMirror = structuredClone(mirror);
  const registry = registryMirror.contextDocuments[0];
  registry.payload.registry = {
    id: registry.id,
    slug: "e-66666666-6666-4666-8666-666666666666",
    columns: [
      { key: "supplier", label: "Поставщик", type: "text", required: true },
      { key: "state", label: "Статус", type: "select", required: true, options: ["Новый", "Проверен"] },
      { key: "rating", label: "Оценка", type: "number", required: false },
      { key: "site", label: "Сайт", type: "url", required: false },
    ],
  };
  registry.payload.rows = [{
    id: "77777777-7777-4777-8777-777777777777",
    rowKey: "supplier-1",
    revision: 2,
    values: { supplier: "Север", state: "Проверен", rating: 5, site: "https://example.test" },
  }];
  registryMirror.registryRowLocators = {
    [registry.id]: {
      "77777777-7777-4777-8777-777777777777": "~e1:88888888-8888-4888-8888-888888888888:row_key~",
    },
  };
  const argumentsValue = {
    companySlug: "acme",
    projectSlug: "mobile-legacy",
    registrySlug: "e-66666666-6666-4666-8666-666666666666",
    rows: [
      {
        rowKey: "supplier-1",
        expectedRevision: 2,
        values: { supplier: "Север-2", state: "Проверен", rating: 4, site: "https://north.test" },
        sourceRefs: [{ label: "Карточка", url: "https://source.test" }],
      },
      {
        rowKey: "supplier-2",
        expectedRevision: 0,
        values: { supplier: "Юг", state: "Новый", rating: 3 },
      },
    ],
    changeSummary: "Обновить поставщиков",
    clientRequestId: "registry-upsert-1",
  };
  const first = await protectLocalActionArguments({
    nativeTool: "upsert_registry_rows",
    arguments: argumentsValue,
    companyEncryption,
    mirror: registryMirror,
  });
  const second = await protectLocalActionArguments({
    nativeTool: "upsert_registry_rows",
    arguments: argumentsValue,
    companyEncryption,
    mirror: projectMirrorEvidence(registryMirror, selectActionEvidence("upsert_registry_rows", argumentsValue)).mirror,
  });

  assert.equal(first.value.rows[0].rowKey, registryMirror.registryRowLocators[registry.id]["77777777-7777-4777-8777-777777777777"]);
  assert.match(first.value.rows[1].rowKey, /^~e1:.*:row_key~$/u);
  assert.equal(first.value.rows[1].rowKey, second.value.rows[1].rowKey);
  assert.equal(first.value.rows[0].values.rating, 4);
  assert.match(first.value.rows[0].values.supplier, /^~e1:/u);
  assert.match(first.value.rows[0].values.state, /^~e1:/u);
  assert.match(first.value.rows[0].values.site, /^~e1:/u);
  assert.match(first.value.rows[0].sourceRefs[0].label, /^~e1:/u);
  assert.match(first.value.rows[0].sourceRefs[0].url, /^~e1:/u);
  assert.deepEqual(
    first.payloads.map((payload) => payload.entityId),
    second.payloads.map((payload) => payload.entityId),
  );
  assert.doesNotMatch(JSON.stringify(first.value), /Север-2|Юг|Обновить поставщиков|source\.test/u);

  const archive = await protectLocalActionArguments({
    nativeTool: "archive_registry_rows",
    arguments: {
      companySlug: "acme",
      projectSlug: "mobile",
      registrySlug: "e-66666666-6666-4666-8666-666666666666",
      rows: [{ rowKey: "supplier-1", expectedRevision: 2 }],
      changeSummary: "Архивировать строку",
      clientRequestId: "registry-archive-1",
    },
    companyEncryption,
    mirror: registryMirror,
  });
  assert.equal(archive.value.rows[0].rowKey, first.value.rows[0].rowKey);
  assert.match(archive.value.changeSummary, /^~e1:/u);
});

test("encrypted local action retry uploads the missing part of a mixed payload batch", async () => {
  const device = await createAgentEncryptionDevice();
  const companyEncryption = {
    runtime: {
      company: { id: "11111111-1111-4111-8111-111111111111", slug: "acme" },
      scope: {
        id: "22222222-2222-4222-8222-222222222222",
        epoch: 1,
        publicEncryptionJwk: device.publicEncryptionJwk,
      },
      device: { id: "33333333-3333-4333-8333-333333333333" },
    },
    device,
    scopePrivateEncryptionKey: {
      privateKey: device.privateKeys.encryptionPrivateKey,
      privateJwk: device.privateBundle.encryptionPrivateJwk,
    },
  };
  const registryMirror = structuredClone(mirror);
  const registry = registryMirror.contextDocuments[0];
  registry.payload.registry = {
    id: registry.id,
    slug: "e-66666666-6666-4666-8666-666666666666",
    columns: [{ key: "supplier", label: "Поставщик", type: "text", required: true }],
  };
  registry.payload.rows = [];
  registryMirror.registryRowLocators = { [registry.id]: {} };
  const baseArguments = {
    companySlug: "acme",
    projectSlug: "mobile",
    registrySlug: registry.payload.registry.slug,
    rows: [{
      rowKey: "supplier-1",
      expectedRevision: 0,
      values: { supplier: "Север" },
      verificationStatus: "preliminary",
    }],
    changeSummary: "Создать поставщика",
    clientRequestId: "registry-partial-retry",
  };
  const first = await protectLocalActionArguments({
    nativeTool: "upsert_registry_rows",
    arguments: baseArguments,
    companyEncryption,
    mirror: registryMirror,
  });
  const corrected = await protectLocalActionArguments({
    nativeTool: "upsert_registry_rows",
    arguments: {
      ...baseArguments,
      rows: [{
        ...baseArguments.rows[0],
        sourceRefs: [{ label: "Карточка", url: "https://source.test" }],
      }],
    },
    companyEncryption,
    mirror: registryMirror,
  });
  const conflicting = await protectLocalActionArguments({
    nativeTool: "upsert_registry_rows",
    arguments: {
      ...baseArguments,
      rows: [{
        ...baseArguments.rows[0],
        values: { supplier: "Юг" },
        sourceRefs: [{ label: "Карточка", url: "https://source.test" }],
      }],
    },
    companyEncryption,
    mirror: registryMirror,
  });
  const storedByEntity = new Map(first.payloads.map((payload) => [payload.entityId, payload]));
  const postedBatchSizes = [];
  let resolveCount = 0;
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));

    if (request.url === "/api/agent-workspaces/encryption/payloads/resolve") {
      resolveCount += 1;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        payloads: body.entityIds
          .map((entityId) => storedByEntity.get(entityId))
          .filter(Boolean),
      }));
      return;
    }

    if (request.url === "/api/agent-workspaces/encryption/payloads") {
      postedBatchSizes.push(body.payloads.length);
      const hasConflictingExisting = body.payloads.some((payload) => {
        const existing = storedByEntity.get(payload.entityId);
        return existing && existing.ciphertextSha256 !== payload.ciphertextSha256;
      });
      if (hasConflictingExisting) {
        response.writeHead(409, { "content-type": "application/json" });
        response.end(JSON.stringify({
          code: "COMPANY_ENCRYPTION_CONFLICT",
          message: "Encrypted payload revision is stale; expected 2.",
        }));
        return;
      }
      for (const payload of body.payloads) storedByEntity.set(payload.entityId, payload);
      response.writeHead(201, { "content-type": "application/json" });
      response.end(JSON.stringify({ stored: body.payloads.length }));
      return;
    }

    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ message: "Not found" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const address = server.address();
    await uploadLocalActionPayloads({
      origin: `http://127.0.0.1:${address.port}`,
      token: "test-token",
      companyEncryption,
      payloads: corrected.payloads,
      expectedPayloadValues: corrected.expectedPayloadValues,
    });
    await assert.rejects(
      uploadLocalActionPayloads({
        origin: `http://127.0.0.1:${address.port}`,
        token: "test-token",
        companyEncryption,
        payloads: conflicting.payloads,
        expectedPayloadValues: conflicting.expectedPayloadValues,
      }),
      (error) => error instanceof TrelioApiError && error.statusCode === 409,
    );
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }

  assert.equal(resolveCount, 2);
  assert.equal(storedByEntity.size, corrected.payloads.length);
  assert.deepEqual(postedBatchSizes, [corrected.payloads.length, 1, conflicting.payloads.length]);
});

test("encrypted task mutation rebuilds every derived document field from hydrated task data", () => {
  const hydratedTask = {
    number: 17,
    title: "Расшифрованный заголовок",
    publicPath: "/acme/mobile/tasks/17/",
    isArchived: false,
    archivedAt: null,
    status: { name: "В работе" },
    urgency: 2,
    dueAt: "2026-09-10T00:00:00.000Z",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-03T00:00:00.000Z",
    createdBy: { displayName: "Автор" },
    assignee: { displayName: "Исполнитель" },
    participants: [{ displayName: "Участник" }],
    controls: [{
      id: "control-1",
      controlDate: "2026-09-04",
      visibility: "shared",
      note: "Расшифрованный контроль",
    }],
    parentTask: null,
    subtasks: [],
    descriptionPlainText: "Расшифрованное описание",
    checklists: [{
      title: "Расшифрованный чек-лист",
      items: [{ content: "Расшифрованный пункт", isCompleted: true, linkedTask: null }],
    }],
    availableMembers: [],
    availableMemberGroups: [],
    customFields: {
      fields: [{
        name: "Расшифрованное поле",
        fieldType: "text",
        settings: { fieldType: "text" },
        value: "Расшифрованное значение",
      }],
    },
    attachments: [{
      id: "attachment-1",
      originalName: "расшифрованный-файл.txt",
      mimeType: "text/plain",
      sizeBytes: 42,
    }],
    comments: [{
      type: "manual",
      author: "Комментатор",
      datetime: "2026-09-03T01:02:03.000Z",
      content: {
        type: "doc",
        content: [{
          type: "paragraph",
          content: [{ type: "text", text: "Расшифрованный комментарий" }],
        }],
      },
    }],
  };
  const staleDocument = {
    id: "task:acme:mobile:17",
    title: "~e1:11111111-1111-4111-8111-111111111111:title~ · Мобильное приложение",
    text: "Задача: ~e1:11111111-1111-4111-8111-111111111111:title~\n"
      + "Описание: ~e1:11111111-1111-4111-8111-111111111111:description_plain_text~\n"
      + "Комментарии:\n- Комментатор: (пустой комментарий)",
    url: "https://trelio.ru/acme/mobile/tasks/17/",
    metadata: {
      type: "task",
      company: "acme",
      project: "mobile",
      taskNumber: 17,
    },
  };
  const input = {
    structuredContent: {
      ok: true,
      task: hydratedTask,
      document: staleDocument,
    },
  };

  const rebuilt = rebuildHydratedLocalActionTaskDocuments({
    value: input,
    mirror,
    origin: "https://trelio.ru",
  });
  const document = rebuilt.structuredContent.document;

  assert.equal(document.title, "Расшифрованный заголовок · Мобильное приложение");
  assert.match(document.text, /Задача: Расшифрованный заголовок/u);
  assert.match(document.text, /Описание:\nРасшифрованное описание/u);
  assert.match(document.text, /Расшифрованный контроль/u);
  assert.match(document.text, /\[x\] Расшифрованный пункт/u);
  assert.match(document.text, /Расшифрованное поле: Расшифрованное значение/u);
  assert.match(document.text, /расшифрованный-файл\.txt/u);
  assert.match(document.text, /Расшифрованный комментарий/u);
  assert.doesNotMatch(document.text, /~e1:|\(пустой комментарий\)/u);
  assert.equal(input.structuredContent.document, staleDocument);
});

test("local Markdown conversion preserves malformed fences as visible text", () => {
  const document = buildLocalMarkdownDocument("```js\nconst answer = 42;");
  assert.match(JSON.stringify(document), /```js/u);
  assert.match(JSON.stringify(document), /const answer = 42/u);
});

test("proposal encryption uses a JSON marker for the pre-rendered Markdown document", () => {
  const entityId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const markers = buildProposalValueMarkers(entityId, {
    body_text: "[Задача](https://trelio.ru/task)",
    body_json: { type: "doc", content: [{ type: "paragraph" }] },
    body_plain_text: "Задача",
  });

  assert.equal(markers.body_text, `~e1:${entityId}:body_text~`);
  assert.deepEqual(markers.body_json, {
    $trelioE2ee: { v: 1, id: entityId, field: "body_json" },
  });
  assert.equal(markers.body_plain_text, `~e1:${entityId}:body_plain_text~`);
});

test("local Markdown conversion preserves links, inline marks, quotes and tables", () => {
  const document = buildLocalMarkdownDocument([
    "[Задача](https://trelio.ru/acme/mobile/tasks/17/) и **готово**",
    "",
    "> Проверено `локально`",
    "",
    "| Поле | Значение |",
    "| --- | --- |",
    "| Статус | *готово* |",
  ].join("\n"));
  const serialized = JSON.stringify(document);

  assert.match(serialized, /"type":"link"/u);
  assert.match(serialized, /https:\/\/trelio\.ru\/acme\/mobile\/tasks\/17\//u);
  assert.match(serialized, /"type":"bold"/u);
  assert.match(serialized, /"type":"blockquote"/u);
  assert.match(serialized, /"type":"code"/u);
  assert.match(serialized, /"type":"table"/u);
  assert.match(serialized, /"type":"italic"/u);
});

test("encrypted proposal publication builds the complete reviewed Markdown document locally", () => {
  const attachmentId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const document = buildLocalProposalPublicationDocument({
    bodyMarkdown: "Смотрите [задачу](https://trelio.ru/acme/mobile/tasks/17/) – @anna",
    publicationContext: {
      companySlug: "acme",
      project: { slug: "mobile" },
      task: { number: 17, url: "https://trelio.ru/acme/mobile/tasks/17/" },
      mentionableMembers: [{
        memberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        username: "anna",
        displayName: "Анна",
      }],
      attachments: [{ id: attachmentId, fileName: "result.pdf" }],
    },
    attachmentIds: [attachmentId],
  });
  const serialized = JSON.stringify(document);

  assert.match(serialized, /"type":"link"/u);
  assert.match(serialized, /"type":"mention"/u);
  assert.match(serialized, /"taskAttachmentKind":"file"/u);
  assert.match(
    serialized,
    /api\/companies\/acme\/projects\/mobile\/tasks\/17\/attachments\/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa\/download/u,
  );
});

test("workspace-only local refinement and exact file read preserve the accepted-head fence", () => {
  const searched = searchWorkspaceFilesFromMirror(mirror, ["fencing token"], 10);

  assert.deepEqual(searched.results.map(({ type }) => type), ["workspace_file"]);
  const file = getWorkspaceFileFromMirror(mirror, {
    workspaceId: "55555555-5555-4555-8555-555555555555",
    workspaceHead: "c".repeat(40),
    filePath: "notes/decision.md",
  });
  assert.equal(file.file.text, "Конфликты разрешаются optimistic CAS и fencing token.");
  assert.throws(
    () => getWorkspaceFileFromMirror(mirror, {
      workspaceId: "55555555-5555-4555-8555-555555555555",
      workspaceHead: "d".repeat(40),
      filePath: "notes/decision.md",
    }),
    (error) => (
      error?.code === "LOCAL_CONTEXT_WORKSPACE_OUTDATED"
      && error?.details?.currentHead === "c".repeat(40)
    ),
  );
});

test("local mirror includes first-class company documents in search, list and fetch", () => {
  const searched = searchCompanyContextMirror(mirror, ["реестр поставщиков", "север"], 10);
  const registry = searched.results.find(({ type }) => type === "registry");

  assert.ok(registry);
  assert.equal(registry.id, "context:registry:66666666-6666-4666-8666-666666666666");
  const listed = listCompanyContextMirror(mirror, "registries", 0, 50, "mobile");
  assert.equal(listed.total, 1);
  const fetched = fetchMirrorResult(mirror, registry.id);
  assert.equal(fetched.document.payload.rows[0].rowKey, "Север");
  assert.equal(fetched.effectiveInstructions.status, "loaded");
  assert.deepEqual(fetched.effectiveInstructions.layers, []);
});

test("archived contacts and registry rows require the same explicit native flags locally", () => {
  const archiveMirror = structuredClone(mirror);
  const registry = archiveMirror.contextDocuments[0];
  const archivedValueOnly = "archived-value-only-71f4e6";
  registry.payload.registry = {
    id: registry.id,
    slug: "supplier-registry",
    title: "Реестр поставщиков",
    columns: [
      { key: "state", label: "Статус", type: "select", options: ["Проверен", "Архив"] },
      { key: "document", label: "Документ", type: "document" },
    ],
  };
  registry.payload.rows = [
    { id: "70000000-0000-4000-8000-000000000001", rowKey: "Север", values: { state: "Проверен" }, revision: 1, isTechnical: false, isArchived: false },
    { id: "70000000-0000-4000-8000-000000000002", rowKey: "Скрытый", values: { state: archivedValueOnly }, revision: 2, isTechnical: false, isArchived: true },
  ];
  // Registry history intentionally retains the before/after snapshots used by
  // explicit audit reads. The ordinary index must not rediscover an archived
  // row through that historical copy after filtering payload.rows.
  registry.payload.history = [
    { id: "h1", before: { values: { state: archivedValueOnly } } },
    { id: "h2", after: { values: { state: archivedValueOnly } } },
  ];
  archiveMirror.contextDocuments.push({
    id: "80000000-0000-4000-8000-000000000001",
    type: "contact",
    title: "Архивный контакт",
    revisionToken: "e".repeat(64),
    projectId: null,
    projectSlug: null,
    payload: {
      contact: {
        id: "80000000-0000-4000-8000-000000000001",
        displayName: "Архивный контакт",
        isArchived: true,
      },
    },
  });

  const activeRegistry = handleNativeLocalContextRead(archiveMirror, "get_registry", {
    companySlug: "acme",
    projectSlug: "mobile",
    registrySlug: "supplier-registry",
  });
  assert.deepEqual(activeRegistry.document.payload.rows.map((row) => row.rowKey), ["Север"]);
  assert.equal(activeRegistry.document.payload.page.total, 1);

  const completeRegistry = handleNativeLocalContextRead(archiveMirror, "get_registry", {
    companySlug: "acme",
    projectSlug: "mobile",
    registrySlug: "supplier-registry",
    includeArchivedRows: true,
    sortDirection: "desc",
    historyLimit: 1,
  });
  assert.deepEqual(completeRegistry.document.payload.rows.map((row) => row.rowKey), ["Скрытый", "Север"]);
  assert.equal(completeRegistry.document.payload.page.total, 2);
  assert.equal(completeRegistry.document.payload.history.length, 1);
  assert.throws(
    () => handleNativeLocalContextRead(archiveMirror, "get_registry", {
      companySlug: "acme",
      projectSlug: "mobile",
      registrySlug: "supplier-registry",
      filters: { document: "opaque-file" },
    }),
    /does not support exact filtering/u,
  );

  const ordinaryContacts = handleNativeLocalContextRead(archiveMirror, "list_contacts", {
    companySlug: "acme",
  });
  const allContacts = handleNativeLocalContextRead(archiveMirror, "list_contacts", {
    companySlug: "acme",
    includeArchived: true,
  });
  assert.equal(ordinaryContacts.total, 0);
  assert.equal(allContacts.total, 1);
  assert.equal(
    handleNativeLocalContextRead(archiveMirror, "get_contact", {
      companySlug: "acme",
      contactId: "80000000-0000-4000-8000-000000000001",
    }).document.payload.contact.isArchived,
    true,
  );

  const ordinaryResults = [
    ...searchCompanyContextMirror(archiveMirror, ["проверен", "скрытый", archivedValueOnly], 10).results,
    ...searchCompanyContextMirror(archiveMirror, ["архивный контакт"], 10).results,
  ];
  assert.equal(ordinaryResults.some((result) => (
    result.type === "registry" && result.matchedQueries.includes("проверен")
  )), true);
  assert.equal(ordinaryResults.some((result) => (
    result.type === "contact"
    || result.preview?.includes("Скрытый")
    || result.preview?.includes(archivedValueOnly)
  )), false);
  assert.equal(
    ordinaryResults.some((result) => (
      result.type === "registry" && result.matchedQueries.includes(archivedValueOnly)
    )),
    false,
  );
});

test("local inventory is bounded and task result ids round-trip exactly", () => {
  const listed = listCompanyContextMirror(mirror, "tasks", 0, 50, "mobile");

  assert.equal(listed.total, 1);
  assert.equal(listed.items[0].id, "task:acme/mobile/17");
  const fetched = fetchMirrorResult(mirror, listed.items[0].id);
  assert.equal(fetched.task.title, "Исправить офлайн синхронизацию");
  assert.equal(fetched.generation, mirror.generation);
});

test("historical project slugs resolve to canonical mirror records", () => {
  const listedTasks = listCompanyContextMirror(mirror, "tasks", 0, 50, "mobile-legacy");
  const listedWorkspaces = listCompanyContextMirror(mirror, "workspaces", 0, 50, "mobile-legacy");
  const listedRegistries = listCompanyContextMirror(mirror, "registries", 0, 50, "mobile-legacy");
  const fetched = fetchMirrorResult(mirror, "task:acme/mobile-legacy/17");

  assert.equal(listedTasks.total, 1);
  assert.equal(listedTasks.items[0].projectSlug, "mobile");
  assert.equal(listedWorkspaces.total, 1);
  assert.equal(listedRegistries.total, 1);
  assert.equal(fetched.task.title, "Исправить офлайн синхронизацию");
});

test("native workspace reads preserve project links and unambiguous result ids", () => {
  const workspaceMirror = {
    ...mirror,
    workspaces: [...mirror.workspaces, {
      id: "44444444-4444-4444-8444-444444444444",
      acceptedHead: "a".repeat(40),
    }],
  };
  const listed = handleNativeLocalContextRead(workspaceMirror, "list_workspaces", {
    companySlug: "acme",
    projectSlug: "mobile-legacy",
  });
  const fetched = handleNativeLocalContextRead(mirror, "get_workspace", {
    workspaceId: "44444444-4444-4444-8444-444444444444",
  });
  const fileSearch = searchWorkspaceFilesFromMirror(mirror, ["fencing token"], 10);

  assert.equal(listed.workspaces.length, 1);
  assert.equal(listed.workspaces[0].acceptedHead, "a".repeat(40));
  assert.equal(fetched.workspace.title, "Архитектура локального индекса");
  assert.equal(fetched.effectiveInstructions.status, "loaded");
  assert.deepEqual(fetched.effectiveInstructions.layers, []);
  assert.match(fileSearch.results[0].id, /^workspace-file:/u);
  assert.equal(
    fetchMirrorResult(mirror, fileSearch.results[0].id).file.path,
    "notes/decision.md",
  );
});

test("a long encoded file id from local search keeps its selection and exact file read", async () => {
  // Each test directory fits a normal filesystem segment. URI encoding grows
  // the search id past the former limits for both fetch and selection refs.
  const filePath = [...Array(12).fill("Отдел".repeat(24)), "план.md"].join("/");
  const fixture = structuredClone(mirror);
  fixture.workspaces[0].documents[0].path = filePath;
  for (const nativeTool of ["search", "search_agent_workspace_files"]) {
    const results = handleNativeLocalContextRead(fixture, nativeTool, { queries: ["fencing token"] });
    const search = attachLocalContextNextCall(results, { operation: "native_read", nativeTool, companySlug: "acme" });
    const selected = search.results.find(result => result.path === filePath);
    assert.ok(selected.id.length > 8192);
    assert.ok(selected.selectionRef);
    if (nativeTool === "search") {
      assert.equal(exactContextDocumentReadLocator("fetch", { id: selected.id }), null);
      assert.equal(exactCompanyFetchLocator(selected.id), null);
    }
    const next = structuredClone(search.nextCall.arguments);
    next.parameters.selectedResultRef = selected.selectionRef;
    let file;
    await handleToolCall("https://trelio.ru", search.nextCall.tool, next, {
      localContextOperation: async (_origin, request) => {
        file = handleNativeLocalContextRead(fixture, request.nativeTool, request.arguments);
        return file;
      },
    });
    assert.equal(file.file.path, filePath);
    assert.equal(file.materialize.arguments.parameters.workspaceHead, fixture.workspaces[0].acceptedHead);
  }
});

test("native fetch ids and pre-encryption URLs resolve through the canonical local mirror", () => {
  const urlMirror = structuredClone(mirror);
  // A persisted generation may have been written by a compatible older host
  // with an origin shape that is no longer suitable as a WHATWG URL base.
  // Fetch locators are structural and must not depend on that stored field.
  urlMirror.origin = "legacy-origin-without-scheme";
  urlMirror.contextDocuments[0].payload.registry.slug = "suppliers";
  urlMirror.contextDocuments[0].payload.registry.slugAliases = ["suppliers-legacy"];
  urlMirror.contextDocuments.push(
    {
      id: "88888888-8888-4888-8888-888888888888",
      type: "knowledge_page",
      title: "Инструкция",
      revisionToken: "e".repeat(64),
      projectId: null,
      projectSlug: null,
      payload: { page: { slug: "handbook", title: "Инструкция" } },
    },
    {
      id: "99999999-9999-4999-8999-999999999999",
      type: "contact",
      title: "Контакт",
      revisionToken: "f".repeat(64),
      projectId: null,
      projectSlug: null,
      payload: {
        contact: {
          id: "99999999-9999-4999-8999-999999999999",
          displayName: "Контакт",
        },
      },
    },
  );

  // A pasted URL is the common entry path for `fetch`. The historical slug
  // must select the immutable project id and return the current canonical
  // route, just like exact get_task and proposal targets already do.
  const legacyUrl = "https://trelio.ru/acme/mobile-legacy/tasks/17/";
  const fetchedTask = handleNativeLocalContextRead(urlMirror, "fetch", { id: legacyUrl });
  assert.equal(fetchedTask.task.title, "Исправить офлайн синхронизацию");
  assert.equal(fetchedTask.project.slug, "mobile");

  // Stable ids can survive in an older chat across the moment when a company
  // enables encryption, so accept both native colon ids and local slash ids.
  assert.equal(
    fetchMirrorResult(urlMirror, "task:acme:mobile-legacy:17").task.title,
    "Исправить офлайн синхронизацию",
  );
  assert.equal(fetchMirrorResult(urlMirror, "project:acme:mobile-legacy").project.slug, "mobile");
  assert.equal(
    fetchMirrorResult(urlMirror, "registry:acme:project:mobile-legacy:suppliers-legacy")
      .document.payload.registry.slug,
    "suppliers",
  );
  assert.equal(
    fetchMirrorResult(urlMirror, "knowledge-page:acme:handbook").document.payload.page.slug,
    "handbook",
  );
  assert.equal(
    fetchMirrorResult(
      urlMirror,
      "contact:acme:99999999-9999-4999-8999-999999999999",
    ).document.payload.contact.displayName,
    "Контакт",
  );
  assert.equal(
    fetchMirrorResult(
      urlMirror,
      `workspace-file:55555555-5555-4555-8555-555555555555:${"c".repeat(40)}:notes%2Fdecision.md`,
    ).file.path,
    "notes/decision.md",
  );

  assert.equal(
    fetchMirrorResult(urlMirror, "https://trelio.ru/acme/mobile-legacy/registries/suppliers-legacy/")
      .document.payload.registry.slug,
    "suppliers",
  );
  assert.equal(
    fetchMirrorResult(urlMirror, "/acme/mobile-legacy/tasks/17/").task.title,
    "Исправить офлайн синхронизацию",
  );
  assert.equal(
    fetchMirrorResult(urlMirror, "https://trelio.ru/acme/pages/handbook/").document.payload.page.slug,
    "handbook",
  );
  assert.equal(
    fetchMirrorResult(
      urlMirror,
      "https://trelio.ru/acme/contacts/99999999-9999-4999-8999-999999999999/",
    ).document.payload.contact.displayName,
    "Контакт",
  );
  assert.equal(
    fetchMirrorResult(urlMirror, "https://trelio.ru/acme/mobile-legacy/").project.slug,
    "mobile",
  );
  assert.throws(
    () => fetchMirrorResult(urlMirror, "https://trelio.ru/other/mobile/tasks/17/"),
    (error) => error?.code === "LOCAL_CONTEXT_INVALID_INPUT",
  );
});

test("legacy task URLs use the canonical project route for every proposal write", () => {
  assert.deepEqual(
    canonicalizeProposalTargetFromMirror(mirror, {
      projectSlug: "mobile-legacy",
      taskNumber: 17,
    }),
    { projectSlug: "mobile", taskNumber: 17 },
  );
  assert.deepEqual(
    canonicalizeProposalTargetFromMirror(mirror, {
      runId: "77777777-7777-4777-8777-777777777777",
    }),
    { runId: "77777777-7777-4777-8777-777777777777" },
  );
  assert.throws(
    () => canonicalizeProposalTargetFromMirror(mirror, {
      projectSlug: "mobile-legacy",
      taskNumber: 999,
    }),
    (error) => error?.code === "LOCAL_CONTEXT_TASK_NOT_FOUND",
  );
});

test("canonical single and bundled proposals never open a full company mirror", async () => {
  const projectSlug = `e-${mirror.projects[0].id}`;
  const unavailable = async () => assert.fail("canonical proposal must not wait for a company index");
  const target = { projectSlug, taskNumber: 17 };
  assert.deepEqual(await canonicalizeLocalProposalTarget(target, unavailable), target);
  assert.deepEqual(await canonicalizeLocalProposalTarget({ runId: actionRunId }, unavailable), { runId: actionRunId });
  const saved = [];
  const result = await prepareLocalProposalBundle({ companySlug: "acme",
    rawBlocks: [
      { type: "commentProposal", companySlug: "acme", ...target,
        proposalText: "Synthetic unpublished update", expectedStateRevision: 4,
        expectedPublicCommentsSnapshotHash: "a".repeat(64) },
      { type: "statusProposal", companySlug: "acme", ...target,
        expectedStateRevision: 7, expectedStatusId: actionSecretId,
        targetStatusCode: "done", reason: "Synthetic ready evidence" },
    ],
    canonicalizeTarget: value => canonicalizeLocalProposalTarget(value, unavailable),
    saveProposal: async value => {
      saved.push(structuredClone(value));
      if (value.kind === "status") {
        const refusal = new Error("Synthetic current native status refusal");
        refusal.code = "TASK_STATUS_PROPOSAL_OUTDATED"; throw refusal;
      }
      return { currentDraft: { proposalId: actionRunId } };
    },
  });
  assert.equal(saved.length, 2, "native refusal must not replay a save");
  assert.deepEqual(saved.map(value => value.rawPayload.target), [target, target]);
  assert.equal(saved[0].rawPayload.expectedStateRevision, 4);
  assert.equal(saved[0].rawPayload.expectedPublicCommentsSnapshotHash, "a".repeat(64));
  assert.equal(saved[1].rawPayload.expectedStateRevision, 7);
  assert.equal(result.proposalBundle.blocks[0].status, "ready");
  assert.equal(result.proposalBundle.blocks[1].error.code, "TASK_STATUS_PROPOSAL_OUTDATED");
  let reads = 0;
  const legacy = await canonicalizeLocalProposalTarget({ projectSlug: "mobile-legacy", taskNumber: 17 },
    async () => { reads++; return mirror; });
  assert.deepEqual(legacy, { projectSlug: "mobile", taskNumber: 17 }); assert.equal(reads, 1);
  for (const invalid of [{ ...target, taskNumber: 0 }, { ...target, runId: actionRunId }])
    await assert.rejects(canonicalizeLocalProposalTarget(invalid, unavailable), { code: "LOCAL_CONTEXT_INVALID_INPUT" });
  const refusal = new Error("Synthetic local discovery refusal");
  await assert.rejects(canonicalizeLocalProposalTarget({ projectSlug: "legacy", taskNumber: 17 },
    async () => { throw refusal; }), error => error === refusal);
});

test("ambiguous project routing aliases fail closed", () => {
  const ambiguousMirror = {
    ...mirror,
    projects: [
      ...mirror.projects,
      {
        id: "77777777-7777-4777-8777-777777777777",
        slug: "other",
        slugAliases: ["mobile-legacy"],
      },
    ],
  };

  assert.throws(
    () => listCompanyContextMirror(ambiguousMirror, "tasks", 0, 50, "mobile-legacy"),
    (error) => error?.code === "LOCAL_CONTEXT_MIRROR_INVALID",
  );
});

test("always-visible local schemas stay compact and provider-neutral", () => {
  const schemas = JSON.stringify([
    TRELIO_LOCAL_ACTION_TOOL,
    TRELIO_LOCAL_PROPOSAL_RENDER_TOOL,
    TRELIO_WORKSPACE_ACTION_TOOL,
  ]);

  assert.equal(Buffer.byteLength(schemas, "utf8") <= 3_000, true);
  assert.doesNotMatch(schemas, /encrypt|e2ee|cipher|private key/iu);
  assert.equal(TRELIO_LOCAL_PROPOSAL_RENDER_TOOL.annotations.readOnlyHint, false);
  assert.deepEqual(TRELIO_LOCAL_PROPOSAL_RENDER_TOOL.inputSchema.properties.kind.enum, [
    "comment",
    "status",
    "control_clear",
    "checklist",
    "bundle",
  ]);
  assert.deepEqual(
    TRELIO_LOCAL_PROPOSAL_RENDER_TOOL.inputSchema.properties.operation.enum,
    ["save", "action"],
  );
  assert.deepEqual(
    TRELIO_LOCAL_PROPOSAL_RENDER_TOOL.inputSchema.properties.payload.anyOf,
    [
      { required: ["target"] },
      { required: ["blocks"] },
      { required: ["proposalId", "expectedRevision", "action", "confirmed"] },
    ],
  );
  assert.equal(
    TRELIO_LOCAL_PROPOSAL_RENDER_TOOL._meta.ui.resourceUri,
    TRELIO_LOCAL_PROPOSAL_RESOURCE_URI,
  );
  assert.doesNotMatch(schemas, /continue_trelio_local_proposal/u);
});

test("cancelled local Run returns a compact mutation receipt", () => {
  const receipt = buildLocalCancelledRunReceipt({ run: {
    id: "88888888-8888-4888-8888-888888888888",
    workspaceId: "55555555-5555-4555-8555-555555555555",
    status: "cancelled",
    fencingToken: 7,
    cancelledAt: "2026-09-16T10:00:00.000Z",
    updatedAt: "2026-09-16T10:00:00.000Z",
    agentInstructionsSnapshotJson: { markdown: "must stay local" },
    runtimePolicySnapshotJson: { rules: ["must stay local"] },
    handoffJson: { summary: "must stay local" },
  } });

  assert.deepEqual(receipt, {
    schemaVersion: 1,
    action: "cancel_agent_workspace_run",
    run: {
      id: "88888888-8888-4888-8888-888888888888",
      workspaceId: "55555555-5555-4555-8555-555555555555",
      status: "cancelled",
      fencingToken: 7,
      cancelledAt: "2026-09-16T10:00:00.000Z",
      updatedAt: "2026-09-16T10:00:00.000Z",
    },
  });
  assert.doesNotMatch(JSON.stringify(receipt), /must stay local/u);
});

test("ambiguous restore prepare is recovered only by one exact audit marker", () => {
  const workspaceId = "55555555-5555-4555-8555-555555555555";
  const expectedHead = "a".repeat(40);
  const targetHead = "b".repeat(40);
  const reasonMarker = "~e1:77777777-7777-4777-8777-777777777777:restore_reason~";
  const exactRun = {
    id: "88888888-8888-4888-8888-888888888888",
    clientKind: "workspace_restore",
    baseHead: expectedHead,
    clientMetadataJson: {
      source: "local_encrypted_restore",
      restoredFromHead: targetHead,
      reason: reasonMarker,
    },
  };
  const input = {
    workspaceId,
    expectedHead,
    targetHead,
    reasonMarker,
  };

  assert.equal(findPreparedEncryptedRestoreRun({
    ...input,
    overview: { workspace: { id: workspaceId }, runs: [exactRun] },
  }), exactRun);
  assert.equal(findPreparedEncryptedRestoreRun({
    ...input,
    overview: {
      workspace: { id: workspaceId },
      runs: [{
        ...exactRun,
        clientMetadataJson: {
          ...exactRun.clientMetadataJson,
          reason: "~e1:99999999-9999-4999-8999-999999999999:restore_reason~",
        },
      }],
    },
  }), null);
  assert.equal(findPreparedEncryptedRestoreRun({
    ...input,
    overview: {
      workspace: { id: workspaceId },
      runs: [exactRun, { ...exactRun, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }],
    },
  }), null);
});

test("encrypted restore handoff lets the bridge report the exact changed paths", () => {
  const workspaceArguments = buildEncryptedRestoreHandoffArguments("project");
  assert.equal(workspaceArguments.includes("--file"), false);
  assert.equal(workspaceArguments.includes("--task-outcome"), false);
  assert.deepEqual(
    buildEncryptedRestoreHandoffArguments("task").slice(-2),
    ["--task-outcome", "no_status_change"],
  );
});

test("local encrypted history reproduces bounded native diff and file reads", async () => {
  const repository = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-local-history-test-"));
  const git = (argumentsList) => execFileAsync("git", argumentsList, {
    cwd: repository,
    encoding: "utf8",
  });
  const objectPointer = [
    "version https://trelio.ru/spec/workspace-object/v1",
    `oid sha256:${"a".repeat(64)}`,
    "size 12345",
    "content-type application/pdf",
    "",
  ].join("\n");

  try {
    await git(["init", "--initial-branch=main"]);
    await git(["config", "user.name", "Trelio tests"]);
    await git(["config", "user.email", "tests@trelio.local"]);
    await Promise.all([
      fs.mkdir(path.join(repository, ".trelio"), { recursive: true }),
      fs.mkdir(path.join(repository, "artifacts"), { recursive: true }),
      fs.mkdir(path.join(repository, "sources"), { recursive: true }),
    ]);
    await Promise.all([
      fs.writeFile(path.join(repository, "AGENTS.md"), "base control\n"),
      fs.writeFile(path.join(repository, "README.md"), "base readme\n"),
      fs.writeFile(path.join(repository, ".trelio", "workspace.json"), "base metadata\n"),
      fs.writeFile(path.join(repository, "artifacts", "report.md"), "base line\nsecond line\n"),
      fs.writeFile(path.join(repository, "artifacts", "note[1].md"), "selected base\n"),
      fs.writeFile(path.join(repository, "artifacts", "note1.md"), "sibling base\n"),
      fs.writeFile(path.join(repository, "artifacts", "old-name.md"), "rename me\n"),
      fs.writeFile(path.join(repository, "sources", "manual.pdf"), objectPointer),
    ]);
    await git(["add", "--all"]);
    await git(["commit", "-m", "base"]);
    const baseHead = (await git(["rev-parse", "HEAD"])).stdout.trim();

    await Promise.all([
      fs.writeFile(path.join(repository, "AGENTS.md"), "after control\n"),
      fs.writeFile(path.join(repository, "README.md"), "accepted readme\n"),
      fs.writeFile(path.join(repository, ".trelio", "workspace.json"), "after metadata\n"),
      fs.writeFile(path.join(repository, "artifacts", "report.md"), "after line\nsecond line\nthird line\n"),
      fs.writeFile(path.join(repository, "artifacts", "emoji.md"), "a".repeat(39999) + "💗👍🏽👨‍👩‍👧‍👦🇷🇺tail"),
      fs.writeFile(path.join(repository, "artifacts", "note[1].md"), "selected after\n"),
      fs.writeFile(path.join(repository, "artifacts", "note1.md"), "sibling after\n"),
    ]);
    await git(["mv", "artifacts/old-name.md", "artifacts/new-name.md"]);
    await git(["add", "--all"]);
    await git(["commit", "-m", "after"]);
    const acceptedHead = (await git(["rev-parse", "HEAD"])).stdout.trim();

    const manifest = await inspectLocalWorkspaceRevisionDiff({
      repositoryDirectory: repository,
      baseHead,
      acceptedHead,
    });
    assert.equal(manifest.files.some((file) => file.newPath === "artifacts/report.md"), true);
    assert.equal(manifest.files.some((file) => file.status === "renamed"), true);
    assert.equal(manifest.files.some((file) => file.newPath === "AGENTS.md"), false);
    assert.equal(manifest.files.some((file) => file.newPath === "README.md"), true);
    assert.equal(manifest.files.some((file) => file.newPath?.startsWith(".trelio/")), false);

    const boundedPatch = await inspectLocalWorkspaceRevisionDiff({
      repositoryDirectory: repository,
      baseHead,
      acceptedHead,
      filePath: "artifacts/report.md",
      patchLimit: 12,
    });
    assert.equal(boundedPatch.patch.length, 12);
    assert.equal(boundedPatch.patchTruncated, true);
    assert.equal(boundedPatch.nextPatchOffset, 12);
    const literalPatch = await inspectLocalWorkspaceRevisionDiff({
      repositoryDirectory: repository, baseHead, acceptedHead, filePath: "artifacts/note[1].md",
    });
    assert.match(literalPatch.patch, /selected after/);
    assert.doesNotMatch(literalPatch.patch, /sibling after/);

    const before = await readLocalWorkspaceRevisionFile({
      repositoryDirectory: repository,
      revisionHead: baseHead,
      filePath: "artifacts/report.md",
      offset: 5,
      limit: 4,
    });
    assert.equal(before.text, "line");
    assert.equal(before.nextOffset, 9);
    const emojiSource = "a".repeat(39999) + "💗👍🏽👨‍👩‍👧‍👦🇷🇺tail";
    let rebuilt = "", emojiOffset = 0;
    do {
      const page = await readLocalWorkspaceRevisionFile({ repositoryDirectory: repository,
        revisionHead: acceptedHead, filePath: "artifacts/emoji.md", offset: emojiOffset, limit: 40000 });
      assert.ok(page.text.isWellFormed()); assert.ok(page.text.length <= 40000);
      rebuilt += page.text;
      if (page.nextOffset === null) break;
      assert.equal(page.nextOffset, emojiOffset + page.text.length);
      assert.ok(page.nextOffset > emojiOffset); emojiOffset = page.nextOffset;
    } while (true);
    assert.equal(rebuilt, emojiSource, "file paging must not drop or duplicate any code unit");
    await assert.rejects(readLocalWorkspaceRevisionFile({ repositoryDirectory: repository,
      revisionHead: acceptedHead, filePath: "artifacts/emoji.md", offset: 40000 }),
      error => error.code === "LOCAL_CONTEXT_INVALID_INPUT");
    const entirePatch = await inspectLocalWorkspaceRevisionDiff({ repositoryDirectory: repository,
      baseHead, acceptedHead, filePath: "artifacts/emoji.md", patchLimit: 100000 });
    const emojiAt = entirePatch.patch.indexOf("💗"); assert.ok(emojiAt > 0);
    const firstPatch = await inspectLocalWorkspaceRevisionDiff({ repositoryDirectory: repository,
      baseHead, acceptedHead, filePath: "artifacts/emoji.md", patchLimit: emojiAt + 1 });
    assert.ok(firstPatch.patch.isWellFormed()); assert.equal(firstPatch.nextPatchOffset, emojiAt);
    const secondPatch = await inspectLocalWorkspaceRevisionDiff({ repositoryDirectory: repository,
      baseHead, acceptedHead, filePath: "artifacts/emoji.md", patchOffset: firstPatch.nextPatchOffset });
    assert.ok(secondPatch.patch.isWellFormed());
    assert.equal(firstPatch.patch + secondPatch.patch, entirePatch.patch);
    const readme = await readLocalWorkspaceRevisionFile({
      repositoryDirectory: repository,
      revisionHead: acceptedHead,
      filePath: "README.md",
    });
    assert.equal(readme.text, "accepted readme\n");
    const pointer = await readLocalWorkspaceRevisionFile({
      repositoryDirectory: repository,
      revisionHead: acceptedHead,
      filePath: "sources/manual.pdf",
    });
    assert.equal(pointer.text, null);
    assert.deepEqual(pointer.externalObject, {
      sha256: "a".repeat(64),
      sizeBytes: 12345,
      contentType: "application/pdf",
    });
    await assert.rejects(
      inspectLocalWorkspaceRevisionDiff({
        repositoryDirectory: repository,
        baseHead,
        acceptedHead,
        filePath: "AGENTS.md",
      }),
      (error) => error?.code === "LOCAL_WORKSPACE_PROTECTED_PATH",
    );
    await assert.rejects(
      readLocalWorkspaceRevisionFile({
        repositoryDirectory: repository,
        revisionHead: acceptedHead,
        filePath: "artifacts/report.md",
        limit: 0,
      }),
      (error) => error?.code === "LOCAL_CONTEXT_INVALID_INPUT",
    );
  } finally {
    await fs.rm(repository, { recursive: true, force: true });
  }
});

test("local restore keeps current control paths and normalizes legacy context", async () => {
  const repository = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-local-restore-test-"));
  const git = (argumentsList) => execFileAsync("git", argumentsList, {
    cwd: repository,
    encoding: "utf8",
  });

  try {
    await git(["init", "--initial-branch=main"]);
    await git(["config", "user.name", "Trelio tests"]);
    await git(["config", "user.email", "tests@trelio.local"]);
    await fs.mkdir(path.join(repository, ".trelio"), { recursive: true });
    await fs.mkdir(path.join(repository, "work"), { recursive: true });
    await Promise.all([
      fs.writeFile(path.join(repository, "AGENTS.md"), "historical control\n"),
      fs.writeFile(path.join(repository, "CLAUDE.md"), "historical claude\n"),
      fs.writeFile(path.join(repository, ".trelio", "workspace.json"), "historical metadata\n"),
      fs.writeFile(path.join(repository, "PROJECT_CONTEXT.md"), "# PROJECT_CONTEXT\n\nold fact\n"),
      fs.writeFile(path.join(repository, "work", "result.md"), "historical result\n"),
    ]);
    await git(["add", "--all"]);
    await git(["commit", "-m", "historical"]);
    const targetHead = (await git(["rev-parse", "HEAD"])).stdout.trim();

    await Promise.all([
      fs.writeFile(path.join(repository, "AGENTS.md"), "current control\n"),
      fs.writeFile(path.join(repository, "CLAUDE.md"), "current claude\n"),
      fs.writeFile(path.join(repository, ".trelio", "workspace.json"), "current metadata\n"),
      fs.writeFile(path.join(repository, "WORKSPACE_CONTEXT.md"), "# WORKSPACE_CONTEXT\n\ncurrent fact\n"),
      fs.writeFile(path.join(repository, "work", "result.md"), "current result\n"),
      fs.rm(path.join(repository, "PROJECT_CONTEXT.md")),
    ]);
    await git(["add", "--all"]);
    await git(["commit", "-m", "current"]);
    const expectedHead = (await git(["rev-parse", "HEAD"])).stdout.trim();

    await materializeHistoricalWorkspaceTreeForRestore({
      workspaceDirectory: repository,
      expectedHead,
      targetHead,
      formatVersion: 5,
    });

    assert.equal(await fs.readFile(path.join(repository, "work", "result.md"), "utf8"), "historical result\n");
    assert.equal(
      await fs.readFile(path.join(repository, "WORKSPACE_CONTEXT.md"), "utf8"),
      "# WORKSPACE_CONTEXT\n\nold fact\n",
    );
    await assert.rejects(fs.stat(path.join(repository, "PROJECT_CONTEXT.md")), /ENOENT/u);
    assert.equal((await git(["show", ":AGENTS.md"])).stdout, "current control\n");
    assert.equal((await git(["show", ":CLAUDE.md"])).stdout, "current claude\n");
    assert.equal((await git(["show", ":.trelio/workspace.json"])).stdout, "current metadata\n");
    assert.equal(
      (await git([
        "diff",
        "--cached",
        "--name-only",
        expectedHead,
        "--",
        "AGENTS.md",
        "CLAUDE.md",
        ".trelio",
      ])).stdout,
      "",
    );
  } finally {
    await fs.rm(repository, { recursive: true, force: true });
  }
});

test("local proposal bundle preserves order, canonicalizes aliases and isolates card errors", async () => {
  const saves = [];
  const result = await prepareLocalProposalBundle({
    companySlug: "acme",
    rawBlocks: [
      { type: "text", markdown: "Проверьте оба решения." },
      {
        type: "commentProposal",
        companySlug: "acme",
        projectSlug: "mobile-legacy",
        taskNumber: 17,
        proposalText: "Подготовил исправление.",
        expectedStateRevision: 4,
        expectedPublicCommentsSnapshotHash: "a".repeat(64),
      },
      {
        type: "statusProposal",
        companySlug: "acme",
        projectSlug: "mobile-legacy",
        taskNumber: 17,
        expectedStateRevision: 2,
        expectedStatusId: "77777777-7777-4777-8777-777777777777",
        targetStatusCode: "done",
        reason: "Задача готова.",
      },
    ],
    canonicalizeTarget: async (target) => canonicalizeProposalTargetFromMirror(mirror, target),
    saveProposal: async (input) => {
      saves.push(input);
      if (input.kind === "status") {
        const error = new Error("The task status changed before this card was saved.");
        error.code = "TASK_STATUS_PROPOSAL_OUTDATED";
        throw error;
      }
      return { currentDraft: { proposalId: "88888888-8888-4888-8888-888888888888" } };
    },
  });

  assert.deepEqual(saves.map(({ kind, rawPayload }) => ({
    kind,
    target: rawPayload.target,
  })), [
    { kind: "comment", target: { projectSlug: "mobile", taskNumber: 17 } },
    { kind: "status", target: { projectSlug: "mobile", taskNumber: 17 } },
  ]);
  assert.equal(result.provider, "local_company_context");
  assert.equal(result.proposalBundle.blocks[0].type, "text");
  assert.equal(result.proposalBundle.blocks[1].status, "ready");
  assert.deepEqual(result.proposalBundle.blocks[2].error, {
    code: "TASK_STATUS_PROPOSAL_OUTDATED",
    message: "The task status changed before this card was saved.",
  });
});

test("local proposal bundle rejects a mixed company before saving any card", async () => {
  let saveCount = 0;

  await assert.rejects(
    prepareLocalProposalBundle({
      companySlug: "acme",
      rawBlocks: [{
        type: "commentProposal",
        companySlug: "other-company",
        projectSlug: "mobile",
        taskNumber: 17,
        proposalText: "Не должно сохраниться.",
        expectedStateRevision: 0,
        expectedPublicCommentsSnapshotHash: "a".repeat(64),
      }],
      canonicalizeTarget: async (target) => target,
      saveProposal: async () => {
        saveCount += 1;
        return {};
      },
    }),
    (error) => error?.code === "LOCAL_CONTEXT_INVALID_INPUT",
  );
  assert.equal(saveCount, 0);
});

test("encrypted proposal publication verifies the hydrated persisted plaintext", () => {
  const publication = {
    comment: {
      content: {
        type: "doc",
        content: [{
          type: "paragraph",
          content: [
            { type: "mention", attrs: { username: "reviewer" } },
            { type: "text", text: ", проверено" },
            { type: "hardBreak" },
            { type: "text", text: "Можно публиковать." },
          ],
        }, {
          type: "paragraph",
          content: [{
            type: "text",
            text: "result.txt",
            marks: [{
              type: "link",
              attrs: {
                href: "https://trelio.example/attachment",
                taskAttachmentKind: "file",
                taskAttachmentId: "11111111-1111-4111-8111-111111111111",
              },
            }],
          }],
        }],
      },
    },
  };

  assert.equal(
    assertHydratedLocalProposalPublicationMatches({
      publication,
      expectedBodyText: "@reviewer, проверено\nМожно публиковать.",
    }),
    publication,
  );
  assert.throws(
    () => assertHydratedLocalProposalPublicationMatches({
      publication,
      expectedBodyText: "Другой текст",
    }),
    (error) => error?.code === "LOCAL_CONTEXT_PROPOSAL_PUBLICATION_MISMATCH",
  );
  assert.throws(
    () => assertHydratedLocalProposalPublicationMatches({
      publication: { comment: {} },
      expectedBodyText: "Можно публиковать.",
    }),
    (error) => error?.code === "LOCAL_CONTEXT_PROPOSAL_PUBLICATION_MISMATCH",
  );
});

test("all local encrypted review surfaces prepare the same canonical comment and deliver only its mention IDs", async () => {
  const proposalId = "11111111-1111-4111-8111-111111111111";
  const reviewer = "22222222-2222-4222-8222-222222222222";
  const codeMention = "33333333-3333-4333-8333-333333333333";
  const reviewed = "@reviewer @reviewer `@codeuser` [@codeuser](https://trelio.example/) @unknown Private wording";
  const input = {
    origin: "https://trelio.example", requestOrigin: "https://trelio.example",
    companyEncryption: {}, companySlug: "protected", kind: "comment",
    rawPayload: { action: "publish", confirmed: true, proposalId, expectedRevision: 7, bodyText: reviewed },
  };
  const stages = [];
  let document;
  const result = await applyLocalProposalAction(input, {
    postRequest: async ({ endpoint, body }) => {
      stages.push(endpoint);
      if (endpoint === "context") {
        assert.deepEqual(body, { kind: "comment", publication: { proposalId, expectedRevision: 7 } });
        return {
          companySlug: "protected",
          project: { slug: "project" },
          task: { number: 3, url: "https://trelio.example/protected/project/tasks/3/" },
          mentionableMembers: [
            { memberId: reviewer, username: "reviewer", displayName: "A reviewer" },
            { memberId: codeMention, username: "codeuser", displayName: "A code example" },
          ],
          attachments: [],
        };
      }
      assert.equal(endpoint, "action");
      assert.deepEqual(body, {
        kind: "comment", action: "publish", confirmed: true, proposalId, expectedRevision: 7,
        bodyText: "opaque-text-marker", bodyJson: "opaque-json-marker", mentionedMemberIds: [reviewer],
      });
      return { comment: { id: "saved" } };
    },
    hydrate: async ({ value }) => value,
    upload: async ({ values }) => {
      stages.push("encrypt");
      assert.equal(values.body_text, reviewed);
      document = values.body_json;
      assert.equal(document.content[0].content.filter((node) => node.type === "mention").length, 2);
      assert.ok(document.content[0].content.filter((node) => node.type === "mention")
        .every((node) => node.attrs.id === reviewer));
      return { body_text: "opaque-text-marker", body_json: "opaque-json-marker" };
    },
    invalidate: async () => { stages.push("invalidate"); },
  });
  assert.deepEqual(stages, ["context", "encrypt", "action", "invalidate"]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { comment: { id: "saved" } });
  assert.deepEqual(result[Object.getOwnPropertySymbols(result)[0]], document);

  const stale = new Error("PROPOSAL_STATE_CHANGED");
  await assert.rejects(applyLocalProposalAction(input, {
    postRequest: async ({ endpoint }) => {
      assert.equal(endpoint, "context");
      throw stale;
    },
    upload: async () => assert.fail("A stale review must never upload a comment"),
    invalidate: async () => assert.fail("No mutation was dispatched"),
  }), (error) => error === stale);
});

test("mirror invalidation cancels retention immediately, including replacement and racing expiry", () => {
  const pending = new Set();
  const cache = createDecryptedMirrorCache({
    schedule(callback, ms) {
      assert.equal(ms, 600_000);
      const timer = { callback };
      pending.add(timer);
      return timer;
    },
    cancel: timer => assert.ok(pending.delete(timer)),
  });
  cache.remember("other", {});
  for (let i = 0; i < 8; i++) {
    cache.remember("session", { i });
    const stale = cache.get("session").timer;
    const current = cache.remember("session", { i: i + 1 });
    assert.equal(pending.size, 2);
    stale.callback();
    assert.equal(cache.get("session").mirror, current);
    cache.delete("session");
    assert.equal(pending.size, 1);
    assert.equal(cache.get("session"), undefined);
  }
  cache.get("other").timer.callback();
  assert.equal(cache.get("other"), undefined);
});

test("decrypted mirror residency has the exact ten-minute hard TTL", () => {
  assert.equal(TRELIO_LOCAL_MIRROR_MEMORY_TTL_SECONDS, 600);
});

test("stale supplemental task sections refresh the mirror and repeat only the read", async () => {
  const staleReady = { mirror: "stale" };
  const freshReady = { mirror: "fresh" };
  const reads = [];
  let refreshCount = 0;

  const result = await readLocalProjectionWithRevisionRefresh({
    initialReady: staleReady,
    readProjection: async (ready) => {
      reads.push(ready.mirror);
      if (ready === staleReady) {
        throw new TrelioApiError(
          409,
          "Task context changed while deferred local sections were being read.",
          null,
          "LOCAL_CONTEXT_GENERATION_CHANGED",
        );
      }
      return { sections: { comments: { comments: [] } } };
    },
    refreshReady: async () => {
      refreshCount += 1;
      return freshReady;
    },
  });

  assert.deepEqual(reads, ["stale", "fresh"]);
  assert.equal(refreshCount, 1);
  assert.deepEqual(result, { sections: { comments: { comments: [] } } });
});

test("task-section refresh remains fail-closed for unrelated and repeated conflicts", async () => {
  const unrelated = new TrelioApiError(
    409,
    "Another conflict",
    null,
    "ANOTHER_CONFLICT",
  );
  assert.equal(isLocalProjectionRevisionConflict(unrelated), false);
  await assert.rejects(
    readLocalProjectionWithRevisionRefresh({
      initialReady: { mirror: "stale" },
      readProjection: async () => { throw unrelated; },
      refreshReady: async () => assert.fail("Unrelated conflicts must not refresh."),
    }),
    (error) => error === unrelated,
  );

  const revisionConflict = new TrelioApiError(
    409,
    "Task context changed while deferred local sections were being read.",
    null,
    "LOCAL_CONTEXT_GENERATION_CHANGED",
  );
  let readCount = 0;
  let refreshCount = 0;
  await assert.rejects(
    readLocalProjectionWithRevisionRefresh({
      initialReady: { mirror: "stale" },
      readProjection: async () => {
        readCount += 1;
        throw revisionConflict;
      },
      refreshReady: async () => {
        refreshCount += 1;
        return { mirror: "still-changing" };
      },
    }),
    (error) => error === revisionConflict,
  );
  assert.equal(readCount, 2);
  assert.equal(refreshCount, 1);
});

test("all domain detail selectors recover once from a native revision refusal", async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const id = "66666666-6666-4666-8666-666666666666";
  const cases = [];
  for (const [type, get, input, list] of [
    ["contact", "get_contact", { contactId: id }, "list_contacts"],
    ["knowledge_page", "get_knowledge_base_page", { pageSlug: "article" }, "list_knowledge_base_pages"],
    ["meeting", "get_meeting", { meetingId: id }, null],
    ["regular_work", "get_regular_work", { setId: id }, "list_regular_work"],
    ["registry", "get_registry", { registrySlug: "vendors" }, "list_registries"],
  ]) {
    cases.push({ type, nativeTool: get, input });
    if (list) cases.push({ type, nativeTool: list, input: {} });
    cases.push({ type, nativeTool: "fetch", input: { id: `context:${type}:${id}` } });
    if (type === "regular_work") cases.push(
      { type, nativeTool: get, input: { ...input, occurrenceId: actionRunId } },
      { type, nativeTool: get, input: { ...input, historyCursor: "cGFnZQ" } },
    );
    if (type === "registry") for (const nativeTool of ["upsert_registry_rows", "archive_registry_rows"])
      cases.push({ type, nativeTool, action: true, input: { registrySlug: "vendors", clientRequestId: "registry-cas",
        rows: [{ rowKey: "existing", expectedRevision: 6 }] } });
  }
  for (const { type, nativeTool, input, action } of cases) {
    const original = structuredClone(input);
    const initial = revisionToken => ({ token: "synthetic-token", requestOrigin: "https://trelio.test",
      mirror: { company: { slug: "acme" }, projects: [], tasks: [], contextDocuments: [{
        id, type, projectId: null, projectSlug: null, revisionToken,
      }], searchDocuments: [{ referenceValues: ["vendors", "article"], metadata: {
        contextDocumentId: id, sourceType: type, projectId: null, projectSlug: null,
      } }] } });
    const document = { id, type, revisionToken: "f".repeat(64), projectId: null,
      projectSlug: null, payload: {} };
    const revisions = []; let refreshes = 0;
    globalThis.fetch = async (url, options) => {
      assert.equal(options.method ?? "GET", "GET", "read recovery must never submit a mutation");
      const selected = new URL(url);
      assert.equal(selected.pathname, `/api/agent-workspaces/company-context/acme/documents/${type}/${id}`);
      if (input.occurrenceId) assert.equal(selected.searchParams.get("occurrenceId"), input.occurrenceId);
      if (input.historyCursor) assert.equal(selected.searchParams.get("historyCursor"), input.historyCursor);
      const revision = selected.searchParams.get("expectedRevision"); revisions.push(revision);
      return revision === document.revisionToken
        ? new Response(JSON.stringify({ document }), { status: 200 })
        : new Response(JSON.stringify({ code: "LOCAL_CONTEXT_GENERATION_CHANGED" }), { status: 409 });
    };
    const hydrated = await (action ? hydrateLocalActionMirror : hydrateNativeReadWithRevisionRefresh)({
      origin: "https://trelio.test", ready: initial("a".repeat(64)), nativeTool, input,
      refreshReady: async () => { refreshes++; return initial(document.revisionToken); },
    });
    assert.deepEqual(revisions, ["a".repeat(64), document.revisionToken], `${type}/${nativeTool}`);
    assert.equal(refreshes, 1); assert.deepEqual(hydrated.contextDocuments, [document]);
    assert.deepEqual(input, original);
  }
});

// These are the actual action-context/protector entry points. No admission is
// forged and no POST is made: only synthetic read responses cross native GET.
test("canonical independent actions protect content without opening any company mirror", async () => {
  const device = await createAgentEncryptionDevice();
  const companyEncryption = { runtime: { company: mirror.company,
    scope: { id: actionRunId, epoch: 1, publicEncryptionJwk: device.publicEncryptionJwk },
    device: { id: actionSecretId } }, device,
    scopePrivateEncryptionKey: { privateKey: device.privateKeys.encryptionPrivateKey,
      privateJwk: device.privateBundle.encryptionPrivateJwk } };
  const projectSlug = `e-${mirror.projects[0].id}`, companySlug = "acme";
  const target = { companySlug, projectSlug, taskNumber: 24 };
  const checkpoint = { ...target, controlDate: "2030-01-10", visibility: "shared",
    note: "PRIVATE_ACTION_CHECK", clientRequestId: "checkpoint" };
  const cases = [
    ["get_task_review_context", { runId: actionRunId, proposalKinds: ["comment", "control"] }],
    ["get_task_review_context", { ...target, completionPlan: true }],
    ["create_task_control", checkpoint],
    ["update_task_control", { ...checkpoint, controlId: actionWorkspaceId, expectedControlDate: "2030-01-09",
      expectedControlAt: null, controlTime: "15:30", clientRequestId: "move-checkpoint" }],
    ["update_contact", { companySlug, projectSlug, contactId: actionWorkspaceId, expectedRevision: 7,
      descriptionText: "PRIVATE_ACTION_CONTACT", channels: [{ kind: "email", value: "PRIVATE_ACTION_EMAIL" }] }],
    ["record_meeting_result", { meetingId: actionWorkspaceId, basedOnSourceIds: [actionRunId],
      expectedResultRevision: 4, verificationStatus: "agent_checked", resultMarkdown: "PRIVATE_ACTION_RESULT" }],
    ["link_workspace_task", { workspaceId: actionWorkspaceId, taskId: actionRunId }],
    ["update_knowledge_base_page", { companySlug, pageSlug: `e-${actionWorkspaceId}`, slug: "private-new-slug",
      title: "PRIVATE_ACTION_TITLE", bodyMarkdown: "PRIVATE_ACTION_BODY", commentsEnabled: true,
      sidebarLinks: [], expectedUpdatedAt: "2026-11-09T01:00:00.000Z", clientRequestId: "page-update" }],
    ["create_or_update_regular_work", { companySlug, projectSlug, setId: actionWorkspaceId, operation: "update_set",
      expectedRevision: 4, state: "active", title: "PRIVATE_ACTION_SET", description: "PRIVATE_ACTION_DESCRIPTION", clientRequestId: "regular-update" }],
    ["plan_agent_procedure_change", { companySlug, projectSlug, action: "create_draft", clientRequestId: "procedure-plan",
      draft: { title: "PRIVATE_ACTION_PROCEDURE", instructionsMarkdown: "PRIVATE_ACTION_INSTRUCTIONS" } }],
    ["create_task_relation", { taskId: actionWorkspaceId, targetTaskId: actionRunId,
      relationType: "PRIVATE_ACTION_RELATION", note: "PRIVATE_ACTION_NOTE" }],
  ];
  for (const [nativeTool, input] of cases) {
    const before = structuredClone(input);
    const prepared = await prepareLocalActionContext({ origin: "https://trelio.test", company: mirror.company, nativeTool, input,
      readMirror: async () => assert.fail("canonical ID action must work even when the full mirror is cold/busy/unavailable") });
    assert.deepEqual(prepared.mirror, { company: mirror.company, projects: [], tasks: [] });
    const sealed = await protectLocalActionArguments({ nativeTool, arguments: input,
      companyEncryption, mirror: prepared.mirror });
    assert.deepEqual(input, before);
    assert.doesNotMatch(JSON.stringify({ value: sealed.value, payloads: sealed.payloads }), /PRIVATE_ACTION_/u);
    // The server alone resolves the task and checks the version. The local
    // note must still be sealed, even on the minimal preparation path.
    if (nativeTool === "get_task_review_context") assert.deepEqual(sealed.value, input);
    if (nativeTool === "create_task_control" || nativeTool === "update_task_control") {
      assert.match(sealed.value.note, /^~e1:/u);
      assert.deepEqual(Object.values(sealed.expectedPayloadValues), [{ note: checkpoint.note }]);
      assert.deepEqual({ ...sealed.value, note: checkpoint.note }, input);
    }
    // Local preparation does not replace independent native CAS/confirmation.
    for (const key of ["contactId", "meetingId", "workspaceId", "taskId", "targetTaskId", "setId",
      "expectedRevision", "expectedResultRevision", "expectedUpdatedAt", "clientRequestId"])
      if (Object.hasOwn(input, key)) assert.deepEqual(sealed.value[key], input[key]);
  }
  const nativeRefusal = new Error("synthetic unavailable mirror");
  for (const [nativeTool, input] of [
    ["get_task_review_context", { ...target, projectSlug: "historical-project" }],
    ["create_task_control", { ...checkpoint, projectSlug: "historical-project" }],
    ["update_task_control", { ...checkpoint, controlId: actionWorkspaceId, projectSlug: "historical-project" }],
    ["update_contact", { projectSlug: "historical-project" }],
    ["update_knowledge_base_page", { pageSlug: "historical-page" }],
    ["update_registry_definition", { registrySlug: "historical-registry" }],
    ["apply_agent_procedure_change", { plan: { projectSlug: "historical-project" } }],
    ["create_or_update_regular_work", { item: { task: { projectSlug: "historical-project" } } }],
    ["plan_workspace_transfer", { targetProjectSlug: "historical-project" }],
    ["unreviewed_future_operation", { projectSlug }],
    ["delete_workspace", { workspaceId: actionWorkspaceId }],
  ]) {
    let reads = 0;
    await assert.rejects(prepareLocalActionContext({ company: mirror.company, nativeTool, input,
      readMirror: async () => { reads++; throw nativeRefusal; } }), error => error === nativeRefusal);
    assert.equal(reads, 1, "unknown methods, special domain evidence and nested historical aliases cannot bypass discovery");
  }
  for (const input of [null, undefined, []]) assert.equal(localReadActionNeedsMirror("update_contact", input), true);
});

test("action worker returns only selected evidence and releases its PID before dispatch", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-action-reader-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const fixture = path.join(root, "reader.mjs");
  const source = new URL("../host-runtime/scripts/trelio-local-context.mjs", import.meta.url).href;
  await fs.writeFile(fixture, [
    'import { projectMirrorEvidence } from ' + JSON.stringify(source) + ';',
    'process.on("message", ({id,input}) => {',
    '  const snapshot = {company:{slug:"acme"}, projects:[{id:"p",slug:"current",slugAliases:["old"]}],',
    '    tasks:[{projectId:"p",number:17,projectSlug:"current",payload:{body:"PRIVATE",',
    '      task:{customFields:{fields:[{id:"f",fieldType:"text",value:"PRIVATE"}]}}}}],',
    '    workspaces:[{text:"PRIVATE".repeat(1000000)}]};',
    '  process.send({id,type:"result",value:projectMirrorEvidence(snapshot,input)});',
    '});',
  ].join("\n"));
  let worker;
  for (const nativeTool of ["create_comment", "apply_task_patch"]) {
    const selection = selectActionEvidence(nativeTool, { projectSlug: "old", taskNumber: 17, bodyText: "PRIVATE",
      customFieldValues: [{ fieldId: "f", value: "PRIVATE" }], clientRequestId: "PRIVATE" });
    assert.doesNotMatch(JSON.stringify(selection), /PRIVATE/u);
    const answer = await readIsolatedProjection({ origin: "https://synthetic.invalid", companySlug: "acme", selection,
      provider: { companyEncryption: { runtime: { company: {}, scope: {}, device: {} } } },
      spawnReader: () => worker = fork(fixture, [], { stdio: ["ignore","ignore","ignore","ipc"], execArgv: [] }) });
    assert.ok(worker.exitCode !== null || worker.signalCode, "No idle worker remains");
    assert.doesNotMatch(JSON.stringify(answer), /PRIVATE/u);
    assert.equal(answer.mirror.projects[0].slug, "current");
    if (nativeTool === "apply_task_patch") assert.deepEqual(answer.mirror.tasks[0].payload.task.customFields.fields,
      [{ id: "f", fieldType: "text" }]);
    else assert.deepEqual(answer.mirror.tasks, []);
  }
});

test("canonical comments skip discovery and task mutations open only project labels and requested field types", async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const origin = "https://synthetic.invalid";
  const project = { ...mirror.projects[0], slug: "e-" + mirror.projects[0].id, slugAliases: undefined };
  const target = { companySlug: mirror.company.slug, projectSlug: project.slug, taskNumber: 17 };
  const provider = { requestOrigin: origin, token: "synthetic", companyEncryption: { runtime: { company: mirror.company, device: { id: actionSecretId } } } };
  const requests = [];
  let denied = false;
  globalThis.fetch = async (url, options) => {
    const { pathname, search } = new URL(url);
    if (pathname.endsWith("/manifest")) {
      assert.equal(search, "?projection=projects");
      requests.push("projects");
      return new Response(JSON.stringify({ ...mirror, projects: [project], schemaVersion: 2,
        generation: "a".repeat(64), projection: "projects", provider: "local_company_context", searchDocuments: [] }));
    }
    assert.ok(pathname.endsWith("/tasks/" + project.slug + "/17/sections/read"));
    assert.deepEqual(JSON.parse(options.body), { sections: ["custom_fields"] });
    requests.push("fields");
    if (denied) return new Response("{}", { status: 403 });
    return new Response(JSON.stringify({ sections: { custom_fields: { customFields: {
      fields: [{ id: "field", fieldType: "text", value: "PRIVATE_OLD_VALUE" }],
    } } } }));
  };
  const prepare = (nativeTool, patch = {}) => prepareLocalActionContext({ origin, provider, company: mirror.company,
    nativeTool, input: { ...target, ...patch }, readMirror: () => assert.fail("unexpected full company snapshot") });
  for (const name of ["create_comment", "update_comment", "get_task_activity", "get_task_changes"]) {
    assert.deepEqual((await prepare(name)).mirror.tasks, []);
    assert.equal(localReadActionNeedsMirror(name, { ...target, projectSlug: "mobile-legacy" }), true);
  }
  assert.deepEqual(requests, []);
  const label = await prepare("apply_task_patch", { title: "new" });
  assert.deepEqual(requests.splice(0), ["projects"]);
  assert.equal(label.mirror.projects[0].name, project.name);
  assert.deepEqual(label.mirror.tasks, []);
  const update = { customFieldValues: [{ fieldId: "field", value: "PRIVATE_NEW_VALUE" }] };
  const result = await prepare("apply_task_patch", update);
  assert.deepEqual(requests.splice(0), ["projects", "fields"]);
  assert.deepEqual(result.mirror.tasks[0].payload.task.customFields.fields, [{ id: "field", fieldType: "text" }]);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_/u);
  assert.equal(localReadActionNeedsMirror("batch_update_tasks", { operations: [target, { ...target, ...update }] }), true);
  denied = true;
  await assert.rejects(prepare("update_task_custom_field", { fieldId: "field" }), { statusCode: 403 });
  assert.deepEqual(requests, ["projects", "fields"], "ACL refusal must not trigger a full read");
});

test("typed task action preparation refreshes stale metadata without changing write CAS", async t => {
  const originalFetch = globalThis.fetch; t.after(() => { globalThis.fetch = originalFetch; });
  const device = await createAgentEncryptionDevice();
  const companyEncryption = { runtime: { company: mirror.company,
    scope: { id: actionRunId, epoch: 1, publicEncryptionJwk: device.publicEncryptionJwk },
    device: { id: actionSecretId } }, device,
    scopePrivateEncryptionKey: { privateKey: device.privateKeys.encryptionPrivateKey,
      privateJwk: device.privateBundle.encryptionPrivateJwk } };
  const ready = revisionToken => {
    const selected = structuredClone(mirror); selected.tasks[0].revisionToken = revisionToken;
    delete selected.tasks[0].payload;
    return { mirror: selected, companyEncryption, token: "synthetic-token", requestOrigin: "https://trelio.test" };
  };
  const fields = [{ id: "text-field", fieldType: "text" }, { id: "date-field", fieldType: "date" }];
  const target = { companySlug: "acme", projectSlug: "mobile", taskNumber: 17 };
  const patch = { ...target, customFieldValues: [{ fieldId: "text-field", value: "PRIVATE_TASK_FIELD" },
    { fieldId: "date-field", value: "2026-11-10" }], expectedDueAtTime: "2026-11-09T00:00:00.000Z" };
  for (const [nativeTool, input] of [
    ["update_task_custom_field", { ...target, fieldId: "text-field", value: "PRIVATE_TASK_FIELD", clientRequestId: "field-update" }],
    ["plan_task_update", patch],
    ["apply_task_patch", { ...patch, clientRequestId: "task-patch" }],
    ["batch_update_tasks", { dryRun: false, operations: [{ ...patch, clientRequestId: "batch-a" },
      { ...patch, clientRequestId: "batch-b" }] }],
  ]) {
    const original = structuredClone(input), revisions = []; let mirrorReads = 0, refreshes = 0;
    globalThis.fetch = async (url, options) => {
      assert.equal(options.method ?? "GET", "GET");
      const selected = new URL(url); assert.equal(selected.pathname, "/api/agent-workspaces/company-context/acme/tasks/mobile/17");
      const revision = selected.searchParams.get("expectedRevision"); revisions.push(revision);
      if (revision === "old") return new Response(JSON.stringify({ code: "LOCAL_CONTEXT_GENERATION_CHANGED" }), { status: 409 });
      assert.equal(revision, "fresh");
      return new Response(JSON.stringify({ revisionToken: revision,
        task: { task: { customFields: { fields } }, project: mirror.projects[0] } }), { status: 200 });
    };
    const prepared = await prepareLocalActionContext({ origin: "https://trelio.test", company: mirror.company,
      nativeTool, input, readMirror: async () => { mirrorReads++; return ready("old"); },
      refreshReady: async () => { refreshes++; return ready("fresh"); } });
    assert.equal(mirrorReads, 1); assert.equal(refreshes, 1);
    assert.deepEqual(revisions, ["old", "fresh"], "duplicate batch targets share the same revision-fenced read");
    assert.deepEqual(prepared.mirror.tasks[0].payload.task.customFields.fields, fields);
    const evidence = projectMirrorEvidence(prepared.mirror, selectActionEvidence(nativeTool, input));
    const sealed = await protectLocalActionArguments({ nativeTool, arguments: input, companyEncryption, mirror: evidence.mirror });
    assert.deepEqual(input, original, "read recovery cannot rewrite original operations, revisions or idempotency keys");
    assert.doesNotMatch(JSON.stringify({ value: sealed.value, payloads: sealed.payloads }), /PRIVATE_TASK_FIELD/u);
    const patches = nativeTool === "batch_update_tasks" ? sealed.value.operations : [sealed.value];
    for (const result of patches) {
      if (result.customFieldValues) {
        assert.match(result.customFieldValues[0].value, /^~e1:/u);
        assert.equal(result.customFieldValues[1].value, "2026-11-10");
        assert.equal(result.expectedDueAtTime, patch.expectedDueAtTime);
      } else assert.match(result.value, /^~e1:/u);
    }
  }
  for (const status of [401, 403, 409, 500]) {
    let reads = 0, refreshes = 0;
    globalThis.fetch = async () => { reads++; return new Response(JSON.stringify({ code:
      status === 409 ? "LOCAL_CONTEXT_GENERATION_CHANGED" : "SYNTHETIC_REFUSAL" }), { status }); };
    await assert.rejects(prepareLocalActionContext({ origin: "https://trelio.test", company: mirror.company,
      nativeTool: "apply_task_patch", input: patch, readMirror: async () => ready("old"),
      refreshReady: async () => { refreshes++; return ready("fresh"); } }),
    error => error instanceof TrelioApiError && error.statusCode === status);
    assert.equal(reads, status === 409 ? 2 : 1); assert.equal(refreshes, status === 409 ? 1 : 0);
  }
  const cancellation = new Error("synthetic original cancellation"), controller = new AbortController();
  let reads = 0;
  globalThis.fetch = async () => { reads++; return new Response(JSON.stringify({ code: "LOCAL_CONTEXT_GENERATION_CHANGED" }), { status: 409 }); };
  await assert.rejects(prepareLocalActionContext({ origin: "https://trelio.test", company: mirror.company,
    nativeTool: "batch_update_tasks", input: { operations: [patch] }, signal: controller.signal,
    readMirror: async () => ready("old"), refreshReady: async () => { controller.abort(cancellation); return ready("fresh"); } }),
  error => error === cancellation);
  assert.equal(reads, 1, "cancelled preparation cannot begin another read or upload");
});

test("projection refresh preserves refusals, cancellation and recipient binding", async t => {
  const refusal = new TrelioApiError(403, "Denied");
  await assert.rejects(readLocalProjectionWithRevisionRefresh({ initialReady: {},
    readProjection: async () => { throw refusal; }, refreshReady: () => assert.fail("No ACL retry") }), error => error === refusal);
  const conflict = new TrelioApiError(409, "Changed", null, "LOCAL_CONTEXT_GENERATION_CHANGED");
  const abort = new Error("synthetic cancellation");
  await assert.rejects(readLocalProjectionWithRevisionRefresh({ initialReady: {},
    readProjection: async () => { throw conflict; }, refreshReady: async () => { throw abort; } }), error => error === abort);
  const cancelled = new AbortController(); cancelled.abort(abort);
  await assert.rejects(hydrateNativeReadWithRevisionRefresh({ ready: {}, nativeTool: "list_registries", input: {},
    signal: cancelled.signal, refreshReady: () => assert.fail("No cancellation retry") }), error => error === abort);
  // The comparison runs before any native document read/decryption.
  const ready = { companyEncryption: { runtime: { company: { id: actionWorkspaceId },
    scope: { id: actionRunId, epoch: 1 }, device: { id: actionSecretId } } },
    mirror: { company: { slug: "acme" } } };
  // A plain-provider transition is rejected rather than trying to interpret its
  // remote result as an encrypted mirror or grant permission for a write.
  await assert.rejects(hydrateNativeReadWithRevisionRefresh({ ready: { nativeProvider: true },
    nativeTool: "list_registries", input: {} }), { code: "LOCAL_CONTEXT_COMPANY_MISMATCH" });
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  ready.requestOrigin = "https://trelio.test"; ready.token = "synthetic-token";
  ready.mirror.contextDocuments = [{ id: actionWorkspaceId, type: "registry", revisionToken: "a".repeat(64) }];
  let reads = 0;
  globalThis.fetch = async () => { reads++; return new Response(JSON.stringify({ code: conflict.code }), { status: 409 }); };
  const changed = structuredClone(ready); changed.companyEncryption.runtime.scope.epoch = 2;
  await assert.rejects(hydrateNativeReadWithRevisionRefresh({ ready, nativeTool: "list_registries", input: {},
    refreshReady: async () => changed }), { code: "LOCAL_CONTEXT_COMPANY_MISMATCH" });
  assert.equal(reads, 1, "changed encryption binding must refuse before a second HTTP read");
});

test("encrypted mirror generations are schema-isolated while mutation coherence spans versions", () => {
  const paths = resolveMirrorPaths({
    origin: "https://trelio.example",
    companyId: "11111111-1111-4111-8111-111111111111",
  });

  assert.equal(paths.root.endsWith("schema-10"), true);
  assert.equal(paths.pointer.startsWith(paths.root), true);
  assert.equal(paths.lock.startsWith(paths.root), true);
  assert.equal(paths.generations.startsWith(paths.root), true);
  assert.equal(paths.mutation.startsWith(paths.root), false);
  assert.equal(paths.mutation, resolveCompanyContextMutationMarkerPath({
    origin: "https://trelio.example",
    companyId: "11111111-1111-4111-8111-111111111111",
  }));
});

test("local action mutation classification is read-only by contract and fail-closed for new verbs", () => {
  for (const nativeTool of [
    "fetch",
    "read_workspace_revision_file",
    "get_task_create_meta",
    "list_projects",
    "search_trelio_tools",
    "resolve_status",
    "plan_task_update",
    "download_attachment",
    "render_task_comment_proposal",
  ]) {
    assert.equal(localActionMayMutateCompanyContext(nativeTool), false, nativeTool);
  }
  for (const nativeTool of ["create_task", "update_task_title", "future_company_write"]) {
    assert.equal(localActionMayMutateCompanyContext(nativeTool), true, nativeTool);
  }
});

test("cross-process mutation marker is owner-private and contains no company content", async () => {
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-mirror-marker-"));
  const paths = {
    root: path.join(temporaryDirectory, "schema-4"),
    mutation: path.join(temporaryDirectory, "mutation.json"),
  };
  try {
    assert.equal(await readLocalCompanyMirrorMutationToken(paths), null);
    const firstToken = await signalLocalCompanyMirrorMutation(paths);
    assert.equal(await readLocalCompanyMirrorMutationToken(paths), firstToken);
    const secondToken = await signalLocalCompanyMirrorMutation(paths);
    assert.notEqual(secondToken, firstToken);
    assert.equal(await readLocalCompanyMirrorMutationToken(paths), secondToken);

    const record = JSON.parse(await fs.readFile(paths.mutation, "utf8"));
    assert.deepEqual(Object.keys(record).sort(), ["createdAt", "schemaVersion", "token"]);
    assert.equal(JSON.stringify(record).includes("task"), false);
    assert.equal(JSON.stringify(record).includes("query"), false);
    assert.equal(JSON.stringify(record).includes("content"), false);
    if (process.platform !== "win32") {
      assert.equal((await fs.stat(paths.mutation)).mode & 0o777, 0o600);
    }
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("encrypted proposal paths resolve only through the exact local browser manifest", () => {
  const projectionId = "77777777-7777-4777-8777-777777777777";
  const workspaceId = "88888888-8888-4888-8888-888888888888";
  const acceptedHead = "c".repeat(40);
  const manifest = {
    schemaVersion: 1,
    kind: "agent-workspace-browser-manifest",
    projectionId,
    workspaceId,
    workspaceHead: acceptedHead,
    files: [{
      id: "99999999-9999-4999-8999-999999999999",
      path: "work/SMOKE_TEST.md",
      sizeBytes: 42,
      contentType: "text/plain; charset=utf-8",
    }],
  };
  const selected = selectEncryptedProposalFilesFromManifest({
    manifest,
    projectionId,
    projectionFileCount: 1,
    workspaceId,
    acceptedHead,
    filePaths: ["work/SMOKE_TEST.md"],
  });

  assert.deepEqual(selected, [{
    sourceFileId: "99999999-9999-4999-8999-999999999999",
    filePath: "work/SMOKE_TEST.md",
    fileName: "SMOKE_TEST.md",
    contentType: "text/plain; charset=utf-8",
  }]);
  // Legacy-проекция не переписывается и не разрешает чтение из произвольного
  // Git tree. Ошибка говорит о составе проекции, а не об отсутствии Git blob.
  assert.throws(
    () => selectEncryptedProposalFilesFromManifest({
      manifest,
      projectionId,
      projectionFileCount: 1,
      workspaceId,
      acceptedHead,
      filePaths: ["README.md"],
    }),
    (error) => error?.code === "LOCAL_CONTEXT_WORKSPACE_FILE_NOT_FOUND"
      && /файловая проекция/u.test(error.message),
  );
  assert.throws(
    () => selectEncryptedProposalFilesFromManifest({
      manifest,
      projectionId,
      projectionFileCount: 1,
      workspaceId,
      acceptedHead: "d".repeat(40),
      filePaths: ["work/SMOKE_TEST.md"],
    }),
    (error) => error?.code === "LOCAL_CONTEXT_BROWSER_PROJECTION_INVALID",
  );
});

test("encrypted comment selection excludes context unless the exact files were requested", () => {
  const projectionId = "77777777-7777-4777-8777-777777777777";
  const workspaceId = "88888888-8888-4888-8888-888888888888";
  const acceptedHead = "c".repeat(40);
  for (const filePath of ["WORKSPACE_CONTEXT.md", "PROJECT_CONTEXT.md", "worklog/run.md", "worklog\\run.md"]) {
    const manifest = {
      schemaVersion: 1, kind: "agent-workspace-browser-manifest", projectionId, workspaceId, workspaceHead: acceptedHead,
      files: [{ id: "99999999-9999-4999-8999-999999999999", path: filePath, sizeBytes: 42, contentType: "text/markdown" }],
    };
    const input = { manifest, projectionId, workspaceId, acceptedHead, projectionFileCount: 1, filePaths: [filePath] };
    assert.throws(() => selectEncryptedProposalFilesFromManifest(input),
      (error) => error instanceof TrelioLocalContextError
        && error.code === "CONTEXT_ATTACHMENT_REQUIRES_USER_REQUEST" && !error.message.includes(filePath));
    const selected = selectEncryptedProposalFilesFromManifest({ ...input, userExplicitlyRequestedContextAttachments: true });
    assert.equal(selected[0].filePath, filePath);
    // An explicit request relaxes selection only, never exact revision/source lookup.
    assert.throws(() => selectEncryptedProposalFilesFromManifest({ ...input,
      acceptedHead: "d".repeat(40), userExplicitlyRequestedContextAttachments: true }),
      (error) => error?.code === "LOCAL_CONTEXT_BROWSER_PROJECTION_INVALID");
  }
});

test("changed mirror records are hydrated in bounded mirror-wide batches", async () => {
  const hydrationCalls = [];
  const records = [{ cached: { id: "cached" } }].concat(
    Array.from({ length: 501 }, (_, index) => ({ source: { id: `changed-${index}` } })),
  );

  const hydrated = await hydrateChangedCompanyMirrorRecords({
    records,
    load: async (value) => value,
    hydrate: async (values) => {
      hydrationCalls.push(values);
      return values.map((value) => ({ ...value, hydrated: true }));
    },
  });

  assert.deepEqual(hydrationCalls.map((batch) => batch.length), [250, 250, 1]);
  assert.deepEqual(hydrated[0], { id: "cached" });
  assert.deepEqual(hydrated[1], { id: "changed-0", hydrated: true });
  assert.deepEqual(hydrated.at(-1), { id: "changed-500", hydrated: true });
});

test("encrypted exact task reads page large authority and reject stale continuations", () => {
  const fixture = structuredClone(mirror);
  fixture.instructions.company = {
    compiledMarkdown: "Большое правило компании. ".repeat(1_000),
    company: { revisionId: "company-r1", version: 1 },
  };
  const target = { companySlug: "acme", projectSlug: "mobile", taskNumber: 17 };
  const cold = handleNativeLocalContextRead(fixture, "get_task", target);
  assert.equal(cold.effectiveInstructions.status, "incomplete");
  assert.equal(cold.codexThreadTitleReminder, undefined);
  assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(cold)));
  const { catalogRevisionKey, pageCount, layerManifest } = cold.effectiveInstructions.delivery;
  const partsByKey = new Map();
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const page = handleNativeLocalContextRead(fixture, "get_task_instruction_page", {
      tasks: [target], expectedCatalogRevisionKey: catalogRevisionKey, pageIndex,
    });
    assert.equal(page.responseKind, "instruction_page");
    assert.equal(page.pageIndex, pageIndex);
    assert.ok(Buffer.byteLength(page.part.markdown, "utf8") <= 4 * 1024);
    assert.equal(page.tasks, undefined);
    const parts = partsByKey.get(page.part.key) ?? [];
    parts[page.part.partIndex] = page.part.markdown;
    partsByKey.set(page.part.key, parts);
    if (pageIndex === pageCount - 1) {
      assert.deepEqual(page.nextExactReadArguments.knownInstructionLayerKeys,
        cold.tasks[0].instructionScope.orderedLayerKeys);
      assert.match(page.codexThreadTitleReminder ?? "", /after assembling and verifying every instruction page/u);
      assert.match(page.codexThreadTitleReminder, /tasks\[0\]\.task\.title/u);
    } else {
      assert.equal(page.codexThreadTitleReminder, undefined);
    }
    assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(page)));
  }
  for (const layer of layerManifest) {
    const parts = partsByKey.get(layer.key);
    assert.equal(parts.length, layer.partCount);
    assert.equal(crypto.createHash("sha256").update(parts.join(""), "utf8").digest("hex"),
      layer.sha256);
  }
  assert.equal(cold.effectiveInstructions.delivery.recommendedPageSize, 4);
  const batchedParts = [];
  let nextPageIndex = 0;
  let calls = 0;
  while (nextPageIndex !== null) {
    const page = handleNativeLocalContextRead(fixture, "get_task_instruction_page", {
      tasks: [target], expectedCatalogRevisionKey: catalogRevisionKey, pageIndex: nextPageIndex, pageSize: 4,
    });
    assert.equal(page.responseKind, "instruction_page_batch");
    assert.equal(page.pageIndex, nextPageIndex);
    assert.equal(page.pageCount, pageCount);
    assert.equal(page.catalogRevisionKey, catalogRevisionKey);
    assert.equal(page.part, undefined);
    assert.equal(page.tasks, undefined);
    assert.ok(page.parts.length >= 1 && page.parts.length <= 4);
    assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(page)));
    batchedParts.push(...page.parts);
    nextPageIndex = page.nextPageIndex;
    if (nextPageIndex === null) {
      assert.match(page.codexThreadTitleReminder ?? "", /after assembling and verifying every instruction page/u);
    } else {
      assert.equal(page.codexThreadTitleReminder, undefined);
    }
    calls += 1;
    assert.deepEqual(page.nextExactReadArguments, nextPageIndex === null
      ? { knownInstructionLayerKeys: cold.tasks[0].instructionScope.orderedLayerKeys } : undefined);
  }
  assert.equal(calls, Math.ceil(pageCount / 4));
  assert.equal(batchedParts.length, pageCount);
  for (const layer of layerManifest) {
    assert.deepEqual(batchedParts.filter((part) => part.key === layer.key).map((part) => part.markdown),
      partsByKey.get(layer.key));
  }
  for (const pageSize of [0, 5, -1, 1.5, "4", null]) {
    assert.throws(() => handleNativeLocalContextRead(fixture, "get_task_instruction_page", {
      tasks: [target], expectedCatalogRevisionKey: catalogRevisionKey, pageIndex: 0, pageSize,
    }), (error) => error?.code === "LOCAL_CONTEXT_INVALID_INPUT");
  }
  assert.throws(() => handleNativeLocalContextRead(fixture, "get_task_instruction_page", {
    tasks: [target], expectedCatalogRevisionKey: catalogRevisionKey, pageIndex: 0, pageSize: 4,
    knownInstructionLayerKeys: [layerManifest[0].key],
  }), (error) => error?.code === "LOCAL_CONTEXT_STALE_INSTRUCTION_PAGE");
  fixture.instructions.company.company = { revisionId: "company-r2", version: 2 };
  assert.throws(
    () => handleNativeLocalContextRead(fixture, "get_task_instruction_page", {
      tasks: [target], expectedCatalogRevisionKey: catalogRevisionKey, pageIndex: 0, pageSize: 4,
    }),
    (error) => error?.code === "LOCAL_CONTEXT_STALE_INSTRUCTION_PAGE",
  );
});

test("encrypted title reminders participate in inline and final batch delivery budgets", () => {
  const fixture = structuredClone(mirror);
  const target = { companySlug: "acme", projectSlug: "mobile", taskNumber: 17 };
  fixture.instructions.company = {
    compiledMarkdown: "a".repeat(200),
    company: { revisionId: "company-r1", version: 1 },
  };
  const baseline = handleNativeLocalContextRead(fixture, "get_task", target);
  // Plain ASCII grows the fully escaped envelope by one byte per character.
  // Put the real inline reply one byte over budget while its old, reminder-free
  // envelope still fits; this must select pagination rather than reject/truncate.
  const inlineCharacters = 200 + MCP_TASK_READ_MAX_RESULT_BYTES
    - measureMcpTaskReadResultBytes(buildLocalTaskReadToolResult(baseline)) + 1;
  fixture.instructions.company.compiledMarkdown = "a".repeat(inlineCharacters);
  const paged = handleNativeLocalContextRead(fixture, "get_task", target);
  assert.equal(paged.effectiveInstructions.status, "incomplete");
  assert.equal(paged.codexThreadTitleReminder, undefined);
  assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(paged)));

  // These escaped tabs place four immutable parts just below the old limit.
  // The final reminder makes that complete batch too large, so the dispatcher
  // must return three parts first, then the last part with the reminder.
  fixture.instructions.company.compiledMarkdown = `Начало${"\t".repeat(12_800)}Конец`;
  const cold = handleNativeLocalContextRead(fixture, "get_task", target);
  const { catalogRevisionKey, pageCount } = cold.effectiveInstructions.delivery;
  const readPage = (pageIndex) => handleNativeLocalContextRead(fixture, "get_task_instruction_page", {
    tasks: [target], expectedCatalogRevisionKey: catalogRevisionKey, pageIndex, pageSize: 4,
  });
  const first = readPage(0);
  assert.equal(pageCount, 4);
  assert.equal(first.parts.length, 3);
  assert.equal(first.nextPageIndex, 3);
  assert.equal(first.codexThreadTitleReminder, undefined);
  const last = readPage(first.nextPageIndex);
  assert.equal(last.parts.length, 1);
  assert.equal(last.nextPageIndex, null);
  assert.match(last.codexThreadTitleReminder ?? "", /after assembling and verifying every instruction page/u);
  const hypotheticalComplete = { ...last, pageIndex: 0, parts: [...first.parts, ...last.parts] };
  const { codexThreadTitleReminder: _reminder, ...withoutReminder } = hypotheticalComplete;
  assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(withoutReminder)));
  assert.equal(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(hypotheticalComplete)), false);
  for (const page of [first, last]) assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(page)));
});

test("encrypted instruction batches cap escaped JSON and retain the actual continuation", () => {
  const fixture = structuredClone(mirror);
  // Внутренние tabs сохраняются нормализацией Markdown, но удваиваются в JSON.
  // Такой input проверяет реальную wire-границу, а не только длину исходного текста.
  fixture.instructions.company = {
    compiledMarkdown: `Начало${"\t".repeat(20_000)}Конец`,
    company: { revisionId: "company-r1", version: 1 },
  };
  const target = { companySlug: "acme", projectSlug: "mobile", taskNumber: 17 };
  const cold = handleNativeLocalContextRead(fixture, "get_task", target);
  const { catalogRevisionKey, pageCount } = cold.effectiveInstructions.delivery;
  let pageIndex = 0;
  const collected = [];
  while (pageIndex !== null) {
    const batch = handleNativeLocalContextRead(fixture, "get_task_instruction_page", {
      tasks: [target], expectedCatalogRevisionKey: catalogRevisionKey, pageIndex, pageSize: 4,
    });
    assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(batch)));
    assert.ok(batch.parts.length < 4);
    assert.equal(batch.nextPageIndex, pageIndex + batch.parts.length < pageCount
      ? pageIndex + batch.parts.length : null);
    collected.push(...batch.parts);
    pageIndex = batch.nextPageIndex;
  }
  assert.equal(collected.length, pageCount);
  const layer = cold.effectiveInstructions.delivery.layerManifest[0];
  assert.equal(crypto.createHash("sha256").update(collected.map((part) => part.markdown).join("")).digest("hex"), layer.sha256);
  fixture.instructions.company.compiledMarkdown = `Начало${"\u0000".repeat(8000)}Конец`;
  const oversized = handleNativeLocalContextRead(fixture, "get_task", target);
  // JSON-escaped controls can make a batch smaller even though every raw
  // immutable part is still 4 KiB. A single escaped part now fits and must be
  // delivered, not rejected merely because it exceeds the old 23 KiB cap.
  const single = handleNativeLocalContextRead(fixture, "get_task_instruction_page", {
    tasks: [target], expectedCatalogRevisionKey: oversized.effectiveInstructions.delivery.catalogRevisionKey,
    pageIndex: 0, pageSize: 1,
  });
  assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(single)));
  const batch = handleNativeLocalContextRead(fixture, "get_task_instruction_page", {
    tasks: [target], expectedCatalogRevisionKey: oversized.effectiveInstructions.delivery.catalogRevisionKey,
    pageIndex: 0, pageSize: 4,
  });
  assert.deepEqual(batch.parts, [single.part]);
  assert.equal(batch.nextPageIndex, single.nextPageIndex);
});

test("encrypted exact reads refresh a changed account language without a new company rules revision", () => {
  const fixture = structuredClone(mirror);
  const target = { companySlug: "acme", projectSlug: "mobile", taskNumber: 17 };
  fixture.instructions.company = { compiledMarkdown: "Account language: fr",
    company: { revisionId: "company-r1", version: 1 } };
  const first = handleNativeLocalContextRead(fixture, "get_task", target);
  fixture.instructions.company.compiledMarkdown = "Account language: he";
  const next = handleNativeLocalContextRead(fixture, "get_task", {
    ...target, ...first.effectiveInstructions.nextReadArguments,
  });
  assert.notEqual(next.tasks[0].instructionScope.effectiveRevisionKey, first.tasks[0].instructionScope.effectiveRevisionKey);
  assert.equal(first.effectiveInstructions.layers[0].markdown, "Account language: fr\n");
  assert.equal(next.effectiveInstructions.layers[0].markdown, "Account language: he\n");
});

test("encrypted same-context task reads reuse complete authority and reload changed/lost layers", () => {
  const fixture = structuredClone(mirror);
  fixture.instructions.company = { compiledMarkdown: "Полное проверенное правило. ".repeat(200),
    company: { revisionId: "company-r1", version: 1 } };
  const target = { companySlug: "acme", projectSlug: "mobile", taskNumber: 17 };
  const cold = handleNativeLocalContextRead(fixture, "get_task", target);
  const warm = handleNativeLocalContextRead(fixture, "get_task", {
    ...target, ...cold.effectiveInstructions.nextReadArguments,
  });
  assert.deepEqual(warm.effectiveInstructions.layers, []);
  assert.deepEqual(warm.effectiveInstructions.reusedLayerKeys,
    cold.tasks[0].instructionScope.orderedLayerKeys);
  assert.ok(Buffer.byteLength(JSON.stringify(warm)) < Buffer.byteLength(JSON.stringify(cold)) / 4);
  fixture.instructions.company.company = { revisionId: "company-r2", version: 2 };
  fixture.instructions.company.compiledMarkdown = "Новое полное правило.";
  const changed = handleNativeLocalContextRead(fixture, "get_task", {
    ...target, ...warm.effectiveInstructions.nextReadArguments,
  });
  assert.equal(changed.effectiveInstructions.layers.length, 1);
  assert.deepEqual(changed.effectiveInstructions.reusedLayerKeys, []);
  assert.equal(changed.effectiveInstructions.layers[0].markdown, "Новое полное правило.\n");
  const afterCompaction = handleNativeLocalContextRead(fixture, "get_task", target);
  assert.deepEqual(afterCompaction.effectiveInstructions.layers, changed.effectiveInstructions.layers);

  fixture.instructions.company.company = { revisionId: "company-r3", version: 3 };
  fixture.instructions.company.compiledMarkdown = "Большое правило для Workspace. ".repeat(1_000);
  const workspaceId = "44444444-4444-4444-8444-444444444444";
  const workspaceCold = fetchMirrorResult(fixture, `workspace:${workspaceId}`);
  const workspaceWarm = fetchMirrorResult(
    fixture,
    `workspace:${workspaceId}`,
    workspaceCold.effectiveInstructions.nextReadArguments.knownInstructionLayerKeys,
  );
  assert.deepEqual(workspaceWarm.effectiveInstructions.layers, []);
  assert.deepEqual(
    workspaceWarm.effectiveInstructions.reusedLayerKeys,
    workspaceCold.effectiveInstructions.orderedLayerKeys,
  );
  assert.ok(
    Buffer.byteLength(JSON.stringify(workspaceWarm.effectiveInstructions))
      < Buffer.byteLength(JSON.stringify(workspaceCold.effectiveInstructions)) / 4,
  );

  const taskUrl = "https://trelio.ru/acme/mobile/tasks/17/";
  const urlCold = fetchMirrorResult(fixture, taskUrl);
  const urlWarm = fetchMirrorResult(
    fixture,
    taskUrl,
    urlCold.effectiveInstructions.nextReadArguments.knownInstructionLayerKeys,
  );
  assert.deepEqual(urlWarm.effectiveInstructions.layers, []);
  assert.deepEqual(
    urlWarm.effectiveInstructions.reusedLayerKeys,
    urlCold.effectiveInstructions.orderedLayerKeys,
  );
});

test("workspace tombstones are exact-readable but cannot expose even stale local files", () => {
  const workspaceId = "11111111-1111-4111-8111-111111111111";
  const workspaceHead = "a".repeat(40);
  const mirror = { company: { slug: "acme" }, generation: "tombstone-test", workspaceEntries: [{
    id: workspaceId, title: "Удалённый", state: "deleted", ownerScope: "company", deletionReason: "Создан по ошибке",
    createdAt: "2026-09-09T12:00:00Z", deletedAt: "2026-09-10T12:00:00Z", deletedByMemberId: "actor" }],
    workspaces: [{ id: workspaceId, acceptedHead: workspaceHead, documents: [{ path: "secret.md", content: "Не показывать" }] }] };
  const exact = fetchMirrorResult(mirror, `workspace:${workspaceId}`);
  // The catalog link must share tombstone handling with the stable id.
  const url = `https://trelio.example/acme/workspaces/catalog/${workspaceId}/`;
  assert.deepEqual(fetchMirrorResult(mirror, url), exact);
  assert.throws(() => fetchMirrorResult(mirror, url.replace("/acme/", "/other/")), { code: "LOCAL_CONTEXT_INVALID_INPUT" });
  assert.equal(exact.workspace.state, "deleted");
  assert.equal(exact.workspace.deletionReason, "Создан по ошибке");
  assert.equal(exact.acceptedWorkspace, null);
  assert.equal(exact.materialize, undefined);
  assert.deepEqual(handleNativeLocalContextRead(mirror, "list_workspaces", { includeArchived: true }).workspaces, []);
  assert.equal(searchCompanyContextMirror(mirror, ["Удалённый", "Не показывать"], 20).results.length, 0);
  assert.throws(() => getWorkspaceFileFromMirror(mirror, { workspaceId, workspaceHead, filePath: "secret.md" }),
    (error) => error.code === "WORKSPACE_DELETED" && error.message.startsWith("Папка удалена."));
});

test("company sync refreshes head conflicts and reuses only private candidates until stable", async () => {
  const manifests = ["a", "b", "c", "d", "d"].map((generation) => ({ generation }));
  let builds = 0;
  const published = [];
  const result = await buildStableCompanyMirror({
    previous: null,
    readManifest: async () => manifests.shift(),
    buildCandidate: async (manifest, previous) => {
      builds++;
      if (builds === 1) throw Object.assign(new Error("moved"), { code: "WORKSPACE_OUTDATED" });
      if (builds === 3) {
        assert.equal(previous.serverGeneration, null, "unverified candidate cannot take no-change shortcut");
        assert.equal(previous.workspaces[0].acceptedHead, "old-head");
      }
      return { serverGeneration: manifest.generation, workspaces: [{ acceptedHead: "old-head" }] };
    },
    publish: async (candidate) => { published.push(candidate); return candidate; },
  });
  assert.equal(builds, 3);
  assert.equal(published.length, 1);
  assert.equal(result.mirror.serverGeneration, "d");
  assert.equal(result.changed, true);
});

test("company sync retries conflicts in both manifest reads and publishes only a stable candidate", async () => {
  for (const phase of ["starting", "finishing"]) {
    let reads = 0;
    let builds = 0;
    const published = [];
    const candidate = { serverGeneration: "stable", workspaces: [{ acceptedHead: "exact-head" }] };
    const result = await buildStableCompanyMirror({
      previous: null,
      readManifest: async () => {
        reads += 1;
        if (reads === (phase === "starting" ? 1 : 2)) {
          throw new TrelioApiError(409,
            "A task changed while its search projection was being built.",
            null, "LOCAL_CONTEXT_GENERATION_CHANGED");
        }
        return { generation: "stable" };
      },
      buildCandidate: async (_manifest, reusable) => {
        builds += 1;
        if (phase === "finishing" && builds === 2) {
          assert.equal(reusable.serverGeneration, null);
          assert.deepEqual(reusable.workspaces, candidate.workspaces);
        }
        return candidate;
      },
      publish: async (value) => { published.push(value); return value; },
    });
    assert.equal(reads, phase === "starting" ? 3 : 4);
    assert.equal(builds, phase === "starting" ? 1 : 2);
    assert.deepEqual(published, [candidate]);
    assert.equal(result.mirror, candidate);
    assert.equal(result.changed, true);
  }
});

test("company sync bounds repeated manifest conflicts without publishing partial data", async () => {
  for (const phase of ["starting", "finishing"]) {
    let reads = 0;
    let builds = 0;
    await assert.rejects(buildStableCompanyMirror({
      previous: null,
      readManifest: async () => {
        reads += 1;
        if (phase === "starting" || reads % 2 === 0) {
          throw new TrelioApiError(409, "Task search projection changed.",
            null, "LOCAL_CONTEXT_GENERATION_CHANGED");
        }
        return { generation: "stable" };
      },
      buildCandidate: async () => {
        builds += 1;
        return { serverGeneration: "stable" };
      },
      publish: async () => assert.fail("A conflicted manifest cannot authorize publication."),
    }), (error) => error instanceof TrelioLocalContextError
      && error.code === "LOCAL_CONTEXT_GENERATION_CHANGED");
    assert.equal(reads, phase === "starting" ? 3 : 6);
    assert.equal(builds, phase === "starting" ? 0 : 3);
  }
});

test("company sync shares one retry budget across all three read stages", async () => {
  let reads = 0;
  let builds = 0;
  const conflict = () => new TrelioApiError(409, "Generation changed.",
    null, "LOCAL_CONTEXT_GENERATION_CHANGED");
  await assert.rejects(buildStableCompanyMirror({
    previous: null,
    readManifest: async () => {
      reads += 1;
      // Attempt one fails before a candidate exists; attempt three fails only
      // after assembling it. Neither stage receives a fresh retry allowance.
      if (reads === 1 || reads === 4) throw conflict();
      return { generation: "stable" };
    },
    buildCandidate: async () => {
      builds += 1;
      if (builds === 1) throw conflict();
      return { serverGeneration: "stable" };
    },
    publish: async () => assert.fail("The shared retry budget is exhausted."),
  }), (error) => error instanceof TrelioLocalContextError
    && error.code === "LOCAL_CONTEXT_GENERATION_CHANGED");
  assert.equal(reads, 4);
  assert.equal(builds, 2);
});

test("company sync never retries unrelated manifest failures or publication", async () => {
  const failures = [
    new TrelioApiError(401, "Authorization required."),
    new TrelioApiError(403, "Access denied."),
    new TrelioApiError(500, "Server failure."),
    new TrelioApiError(409, "Unrelated conflict.", null, "ANOTHER_CONFLICT"),
    ...[401, 403, 500].map((status) => new TrelioApiError(status,
      "Not an optimistic HTTP conflict.", null, "LOCAL_CONTEXT_GENERATION_CHANGED")),
    ...["WORKSPACE_FILE_ENCRYPTION_BINDING_INVALID", "ABORT_ERR", "ETIMEDOUT"]
      .map((code) => Object.assign(new Error(code), { code })),
  ];
  for (const phase of ["starting", "finishing"]) {
    for (const failure of failures) {
      let reads = 0;
      await assert.rejects(buildStableCompanyMirror({
        previous: null,
        readManifest: async () => {
          reads += 1;
          if (phase === "starting" || reads === 2) throw failure;
          return { generation: "stable" };
        },
        buildCandidate: async () => ({ serverGeneration: "stable" }),
        publish: async () => assert.fail("Failed reads cannot publish a candidate."),
      }), (error) => error === failure);
      assert.equal(reads, phase === "starting" ? 1 : 2);
    }
  }

  const publicationFailure = new TrelioApiError(409, "Publication interrupted.",
    null, "LOCAL_CONTEXT_GENERATION_CHANGED");
  let reads = 0;
  let publishes = 0;
  await assert.rejects(buildStableCompanyMirror({
    previous: null,
    readManifest: async () => { reads += 1; return { generation: "stable" }; },
    buildCandidate: async () => ({ serverGeneration: "stable" }),
    publish: async () => { publishes += 1; throw publicationFailure; },
  }), (error) => error === publicationFailure);
  assert.equal(reads, 2);
  assert.equal(publishes, 1, "An ambiguous publication must never be replayed.");
});

test("company sync bounds read conflicts and never retries permissions, crypto or cancellation", async () => {
  for (const code of ["WORKSPACE_OUTDATED", "LOCAL_CONTEXT_GENERATION_CHANGED"]) {
    let reads = 0;
    await assert.rejects(buildStableCompanyMirror({
      previous: null, readManifest: async () => { reads++; return { generation: "a" }; },
      buildCandidate: async () => { throw Object.assign(new Error(code), { code }); },
      publish: async () => assert.fail("cannot publish partial data"),
    }), { code: "LOCAL_CONTEXT_GENERATION_CHANGED" });
    assert.equal(reads, 3);
  }
  for (const code of ["ACCESS_DENIED", "WORKSPACE_FILE_ENCRYPTION_BINDING_INVALID", "ABORT_ERR", "ETIMEDOUT"]) {
    const error = Object.assign(new Error(code), { code });
    let reads = 0;
    await assert.rejects(buildStableCompanyMirror({
      previous: null, readManifest: async () => { reads++; return { generation: "a" }; },
      buildCandidate: async () => { throw error; }, publish: async () => assert.fail(),
    }), (actual) => actual === error);
    assert.equal(reads, 1);
  }
});

test("search scratchpad survives restart encrypted and is fenced by origin, scope, head and file", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-search-cache-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const keys = await crypto.webcrypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const companyEncryption = {
    runtime: { company: { id: actionWorkspaceId }, device: { id: actionRunId }, scope: {
      id: actionSecretId, epoch: 1, publicEncryptionJwk: await crypto.webcrypto.subtle.exportKey("jwk", keys.publicKey),
    } },
    scopePrivateEncryptionKey: { privateKey: keys.privateKey, privateJwk: await crypto.webcrypto.subtle.exportKey("jwk", keys.privateKey) },
  };
  const options = { paths: { root }, origin: "https://fixture.test", companyEncryption };
  const workspace = { workspaceId: actionWorkspaceId, acceptedHead: "a".repeat(40) };
  const file = { id: actionGrantId, path: "private-title.md", sizeBytes: 42, contentType: "text/plain" };
  const text = "UNIQUE-PRIVATE-TEXT-ТОЛЬКО-В-ШИФРОТЕКСТЕ";
  await (await createEncryptedSearchFileCache(options)).write(workspace, file, text);
  const directory = path.join(root, "search-files-v1");
  const names = await fs.readdir(directory);
  assert.equal(names.length, 1);
  const stored = await fs.readFile(path.join(directory, names[0]), "utf8");
  assert.equal(stored.includes(text), false);
  assert.equal(stored.includes(file.path), false);
  assert.equal((await fs.readdir(root)).includes("current.json"), false);
  const reopened = await createEncryptedSearchFileCache(options);
  assert.equal(await reopened.read(workspace, file), text);
  assert.equal(await reopened.read({ ...workspace, acceptedHead: "b".repeat(40) }, file), null);
  assert.equal(await reopened.read(workspace, { ...file, id: actionReleaseId }), null);
  assert.equal(await reopened.read(workspace, { ...file, path: "another.md" }), null);
  assert.equal(await (await createEncryptedSearchFileCache({ ...options, origin: "https://foreign.test" })).read(workspace, file), null);
  for (const runtime of [
    { ...companyEncryption.runtime, scope: { ...companyEncryption.runtime.scope, epoch: 2 } },
    { ...companyEncryption.runtime, device: { id: actionReleaseId } },
  ]) {
    assert.equal(await (await createEncryptedSearchFileCache({ ...options, companyEncryption: { ...companyEncryption, runtime } })).read(workspace, file), null);
  }
  const damaged = JSON.parse(stored);
  damaged.encryptedPayload.ciphertext = "AAAA";
  await fs.writeFile(path.join(directory, names[0]), JSON.stringify(damaged), { mode: 0o600 });
  await assert.rejects(reopened.read(workspace, file));
  await fs.writeFile(path.join(directory, names[0]), stored, { mode: 0o600 });
  const tiny = await createEncryptedSearchFileCache({ ...options, maximumBytes: 1 });
  assert.equal(await tiny.read(workspace, file), null);
  await tiny.write(workspace, file, text);
  assert.deepEqual(await fs.readdir(directory), []);
  await reopened.write(workspace, file, text);
  const expired = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  await fs.utimes(path.join(directory, names[0]), expired, expired);
  await createEncryptedSearchFileCache(options);
  assert.deepEqual(await fs.readdir(directory), []);
});

// The first executor deliberately differs from the viewer. Neither encrypted
// personal lists nor explicit project filters may lose the second identity.
test("local task lists retain and match every equal member and group executor", () => {
  const snapshot = structuredClone(mirror);
  const task = snapshot.tasks[0].payload.task;
  const first = {memberId: actionSecretId, displayName: "Первый"};
  const second = {memberId: snapshot.viewer.memberId, displayName: "Второй"};
  const group = {groupId: actionReleaseId, entityType: "group", displayName: "Команда"};
  task.assignee = first;
  task.assignees = [first, second, group];
  for (const args of [{relation: "assigned"}, {assigneeMemberId: second.memberId}, {assigneeGroupId: group.groupId}]) {
    const result = handleNativeLocalContextRead(snapshot, args.relation ? "list_my_tasks" : "list_project_tasks", {
      companySlug: "acme", projectSlug: "mobile", ...args,
    });
    assert.equal(result.tasks.length, 1);
    assert.deepEqual(result.tasks[0].assignees, task.assignees);
  }
  task.assignees = [first, group];
  snapshot.viewerGroupIds = [group.groupId];
  assert.equal(handleNativeLocalContextRead(snapshot, "list_my_tasks", {companySlug: "acme", relation: "assigned"}).tasks.length, 1);
  snapshot.viewerGroupIds = [];
  assert.equal(handleNativeLocalContextRead(snapshot, "list_my_tasks", {companySlug: "acme", relation: "assigned"}).tasks.length, 0);
});

test("encrypted medium rules stay inline under the complete MCP envelope budget", async () => {
  const fixture = structuredClone(mirror);
  fixture.instructions.company = {
    compiledMarkdown: "Правило🙂. ".repeat(1400),
    company: { revisionId: "company-r1", version: 1 },
  };
  const target = { companySlug: "acme", projectSlug: "mobile", taskNumber: 17 };
  const cold = handleNativeLocalContextRead(fixture, "get_task", target);
  assert.equal(cold.effectiveInstructions.status, "loaded");
  const result = await handleToolCall("https://trelio.example", "continue_trelio_local_action", {
    schemaVersion: 1, route: "context",
    parameters: { operation: "native_read", companySlug: "acme", nativeTool: "get_task", arguments: target },
  }, {
    localContextOperation: async () => cold,
    proposalProviderSelectionRecorder: async () => {},
  });
  assert.deepEqual(result, buildLocalTaskReadToolResult(cold), "Dispatcher uses the measured envelope");
  const bytes = Buffer.byteLength(JSON.stringify(result));
  assert.ok(bytes > 24 * 1024 && bytes <= MCP_TASK_READ_MAX_RESULT_BYTES, String(bytes));
  // Code Mode printing the whole result remains within its default 10,000
  // estimated tokens; parse both JSON layers and compare every authority byte.
  assert.ok(Math.ceil(bytes / 4) <= 10_000);
  assert.deepEqual(JSON.parse(JSON.parse(JSON.stringify(result)).content[0].text), cold);
});

test("proposal preparation resolves only structural CAS fields before protected uploads", async () => {
  const preparationRef = `pr1_${crypto.randomUUID()}`;
  const target = { projectSlug: "e-project", taskNumber: 1 };
  const payload = { target, preparationRef, proposalText: "PRIVATE_LOCAL_ONLY", targetStatusCode: "review",
    reason: "USER_REASON", controls: [], changes: [] };
  for (const kind of ["comment", "status", "checklist", "control_clear"]) {
    const calls = [];
    const result = await resolveLocalProposalPreparation({ kind, target, payload, resolve: async (request) => {
      calls.push(request);
      return { expectedStateRevision: 7, expectedPublicCommentsSnapshotHash: "a".repeat(64), expectedStatusId: actionRunId,
        target: { taskNumber: 99 }, proposalText: "UNTRUSTED", reason: "UNTRUSTED", confirmed: true };
    } });
    assert.deepEqual(calls, [{ kind, target, preparationRef }]);
    assert.equal(JSON.stringify(calls).includes("PRIVATE_LOCAL_ONLY"), false);
    assert.deepEqual(result, { ...payload, expectedStateRevision: 7,
      ...(kind === "comment" ? { expectedPublicCommentsSnapshotHash: "a".repeat(64) } : {}),
      ...(kind === "status" ? { expectedStatusId: actionRunId } : {}),
    });
    assert.equal(payload.expectedStateRevision, undefined);
  }
});

test("proposal preparation preserves legacy input and never retries or substitutes a failed reference", async () => {
  const target = { runId: actionRunId };
  const preparationRef = `pr1_${crypto.randomUUID()}`;
  const payload = { target, preparationRef, proposalText: "PRIVATE_LOCAL_ONLY" };
  const forbidden = async () => { assert.fail("No network call for legacy or invalid input"); };
  const legacy = { target, expectedStateRevision: 3 };
  assert.equal(await resolveLocalProposalPreparation({ kind: "checklist", target, payload: legacy, resolve: forbidden }), legacy);
  for (const invalid of [{ ...payload, expectedStateRevision: 7 }, { ...payload, expectedStatusId: actionRunId },
    { ...payload, expectedPublicCommentsSnapshotHash: "a".repeat(64) }, { ...payload, preparationRef: "bad" }]) {
    await assert.rejects(resolveLocalProposalPreparation({ kind: "comment", target, payload: invalid, resolve: forbidden }),
      { code: "PROPOSAL_PREPARATION_INVALID" });
  }
  for (const code of ["PROPOSAL_PREPARATION_STALE", "ACCESS_DENIED", "NOT_FOUND", "NETWORK_ERROR"]) {
    let calls = 0;
    const error = new TrelioLocalContextError(code, "Exact failure");
    await assert.rejects(resolveLocalProposalPreparation({ kind: "comment", target, payload, resolve: async () => {
      calls += 1; throw error;
    } }), (actual) => actual === error);
    assert.equal(calls, 1);
  }
  for (const snapshot of [{}, { expectedStateRevision: -1 }, { expectedStateRevision: 7, expectedPublicCommentsSnapshotHash: "bad" }]) {
    await assert.rejects(resolveLocalProposalPreparation({ kind: "comment", target, payload, resolve: async () => snapshot }));
  }
});


test("completion preparation sends only refs, keeps decisions local and supplies structural bundle fields", async () => {
  const completionRef = `tr1_${crypto.randomUUID()}`;
  const taskId = crypto.randomUUID();
  const descriptor = { schemaVersion: 1, completionRef, companySlug: "acme", taskId,
    target: { companySlug: "acme", projectSlug: "project", taskNumber: 7 },
    cards: { comment: { type: "commentProposal", expectedStateRevision: 4,
      expectedPublicCommentsSnapshotHash: "a".repeat(64), proposalText: "MUST_NOT_OVERRIDE", publish: true } },
    candidates: { checklist: [], status: [], control: [] } };
  const decisions = { comment: { proposalText: "LOCAL_PRIVATE_RESULT" }, checklist: null, status: null, control: null };
  const payload = { completions: [{ completionRef, decisions }] };
  const requests = [];
  const resolve = async (body) => { requests.push(body); return { schemaVersion: 1, descriptors: [descriptor] }; };
  const blocks = await prepareLocalTaskReviewCompletions({ companySlug: "acme", payload, resolve });
  assert.deepEqual(requests, [{ completionRefs: [completionRef] }]);
  assert.equal(JSON.stringify(requests).includes("LOCAL_PRIVATE_RESULT"), false);
  assert.deepEqual(blocks, [{ type: "commentProposal", ...descriptor.target, proposalText: "LOCAL_PRIVATE_RESULT",
    expectedStateRevision: 4, expectedPublicCommentsSnapshotHash: "a".repeat(64) }]);
  assert.equal(Object.hasOwn(blocks[0], "publish"), false);
  assert.deepEqual(await prepareLocalTaskReviewCompletions({ companySlug: "acme", resolve,
    payload: { completions: [{ completionRef, decisions: { ...decisions, comment: null } }] } }), []);
});

test("selection-aware encrypted review saves only fresh cards and keeps their original order", async () => {
  const completionRef = "tr2_" + crypto.randomUUID();
  const consumedRef = "tr2_" + crypto.randomUUID();
  const control = crypto.randomUUID();
  const target = { companySlug: "acme", projectSlug: "mobile", taskNumber: 7 };
  const staleCards = [];
  const rawBlocks = await prepareLocalTaskReviewCompletions({ companySlug: "acme",
    payload: { completions: [{ completionRef: consumedRef, decisions: {
      comment: null, checklist: null, status: { targetStatusCode: "review", reason: "PRIVATE_REASON" }, control: null,
    } }, { completionRef, decisions: {
      comment: { proposalText: "LOCAL_PRIVATE_RESULT" }, checklist: null, status: null,
      control: { controls: [{ controlId: control, reason: "PRIVATE_REASON" }] },
    } }] },
    resolve: async (body) => {
      assert.deepEqual(body, { completionRefs: [consumedRef, completionRef], selections: [{ status: "review" }, { comment: true, control: [control] }] });
      return { schemaVersion: 1, descriptors: [{ completionRef: consumedRef, companySlug: "acme", staleKinds: ["status"] },
        { schemaVersion: 1, completionRef, companySlug: "acme", taskId: "task",
        target, staleKinds: ["control"],
        cards: { comment: { expectedStateRevision: 1, expectedPublicCommentsSnapshotHash: "a".repeat(64) } },
        candidates: { checklist: [], status: [], control: [] } }] };
    },
    onStaleCard: (card) => staleCards.push(card),
  });
  const result = await prepareLocalProposalBundle({ companySlug: "acme", rawBlocks, staleCards,
    canonicalizeTarget: async (scope) => scope,
    saveProposal: async ({ kind, rawPayload }) => {
      assert.equal(kind, "comment");
      assert.equal(rawPayload.proposalText, "LOCAL_PRIVATE_RESULT");
      return { task: { id: "task" } };
    },
  });
  assert.deepEqual(result.proposalBundle.blocks.map(({ type, status, itemId }) => [type, status, itemId]),
    [["statusProposal", "error", "proposal-1"], ["commentProposal", "ready", "proposal-2"],
      ["controlClearProposal", "error", "proposal-3"]]);
  assert.equal(result.proposalBundle.blocks[0].error.code, "TASK_REVIEW_COMPLETION_STALE");
  assert.equal(result.proposalBundle.blocks[2].error.code, "TASK_REVIEW_COMPLETION_STALE");

  const preparationRef = "pr2_" + crypto.randomUUID();
  await resolveLocalProposalPreparation({ kind: "control_clear", target,
    payload: { preparationRef, controls: [{ controlId: control, reason: "PRIVATE_REASON" }] },
    resolve: async (body) => {
      assert.deepEqual(body, { kind: "control_clear", target, preparationRef, selected: [control] });
      return { expectedStateRevision: 2 };
    },
  });
});

test("completion rejects mixed input, wrong company, duplicate tasks and late invalid decisions before upload", async () => {
  const first = `tr1_${crypto.randomUUID()}`;
  const second = `tr1_${crypto.randomUUID()}`;
  const decisions = { comment: { proposalText: "PRIVATE" }, checklist: null, status: null, control: null };
  const descriptor = (completionRef, taskId) => ({ schemaVersion: 1, completionRef, companySlug: "acme", taskId,
    target: { companySlug: "acme", projectSlug: "p", taskNumber: 1 },
    cards: { comment: { expectedStateRevision: 1, expectedPublicCommentsSnapshotHash: "a".repeat(64) } },
    candidates: { checklist: [], status: [], control: [] } });
  const payload = { completions: [{ completionRef: first, decisions }, { completionRef: second, decisions }] };
  let reads = 0;
  const resolve = async () => { reads += 1; return { schemaVersion: 1, descriptors: [descriptor(first, "one"), descriptor(second, "two")] }; };
  for (const bad of [{ ...payload, blocks: [] }, { completions: [payload.completions[0], payload.completions[0]] }]) {
    await assert.rejects(prepareLocalTaskReviewCompletions({ companySlug: "acme", payload: bad, resolve }), { code: "TASK_REVIEW_COMPLETION_INVALID" });
  }
  assert.equal(reads, 0);
  const invalidLater = { completions: [payload.completions[0], { completionRef: second, decisions: { ...decisions, status: { targetStatusCode: "done", reason: "Guess" } } }] };
  await assert.rejects(prepareLocalTaskReviewCompletions({ companySlug: "acme", payload: invalidLater, resolve }), { code: "TASK_REVIEW_COMPLETION_INVALID" });
  for (const response of [
    { schemaVersion: 1, descriptors: [descriptor(first, "one"), descriptor(second, "one")] },
    { schemaVersion: 1, descriptors: [{ ...descriptor(first, "one"), companySlug: "other" }, descriptor(second, "two")] },
    { schemaVersion: 1, descriptors: [descriptor(second, "one"), descriptor(first, "two")] },
  ]) await assert.rejects(prepareLocalTaskReviewCompletions({ companySlug: "acme", payload, resolve: async () => response }), { code: "TASK_REVIEW_COMPLETION_INVALID" });
  let attempts = 0;
  await assert.rejects(prepareLocalTaskReviewCompletions({ companySlug: "acme", payload, resolve: async () => {
    attempts += 1; throw Object.assign(new Error("Review changed"), { code: "TASK_REVIEW_COMPLETION_STALE" });
  } }), { code: "TASK_REVIEW_COMPLETION_STALE" });
  assert.equal(attempts, 1, "No automatic refresh or replay on stale/ambiguous preparation");
});

test("local final bundle carries the server-staged start without another protected save", async () => {
  const companion = { company: { slug: "acme" }, project: { slug: "mobile" }, task: { id: "task", number: 17 },
    contextRequest: { runId: "11111111-1111-4111-8111-111111111111" },
    currentDraft: { proposalId: "persisted-start", revision: 4, reasonKind: "run_open", intent: "work_started", isStale: false, isApplying: false } };
  const saves = [];
  const result = await prepareLocalProposalBundle({ companySlug: "acme",
    rawBlocks: [{ type: "commentProposal", companySlug: "acme", projectSlug: "mobile", taskNumber: 17,
      proposalText: "Сохранил результат", expectedStateRevision: 2, expectedPublicCommentsSnapshotHash: "a".repeat(64) }],
    canonicalizeTarget: async (target) => target,
    saveProposal: async (input) => { saves.push(input); return { task: { id: "task" }, currentDraft: { proposalId: "comment" }, automaticWorkStartProposals: [companion] }; },
  });
  assert.deepEqual(saves.map((entry) => entry.kind), ["comment"]);
  assert.deepEqual(result.proposalBundle.blocks.map((entry) => entry.type), ["commentProposal", "statusProposal"]);
  assert.equal(result.proposalBundle.blocks[1].proposal.currentDraft.proposalId, "persisted-start");
  assert.equal(result.proposalBundle.blocks[1].proposal.currentDraft.revision, 4);
  assert.equal(Object.hasOwn(result.proposalBundle.blocks[0].proposal, "automaticWorkStartProposals"), false);
});

test("an empty semantic completion can carry only an existing exact server start", async () => {
  const reference = "tr1_11111111-1111-4111-8111-111111111111";
  const start = { company: { slug: "acme" }, task: { id: "task" } };
  const carried = [];
  const blocks = await prepareLocalTaskReviewCompletions({ companySlug: "acme",
    payload: { completions: [{ completionRef: reference, decisions: { comment: null, checklist: null, status: null, control: null } }] },
    resolve: async () => ({ schemaVersion: 1, descriptors: [{ schemaVersion: 1, completionRef: reference, companySlug: "acme", taskId: "task",
      target: { companySlug: "acme", projectSlug: "mobile", taskNumber: 17 }, cards: {}, candidates: { checklist: [], status: [], control: [] },
      automaticWorkStartProposal: start }] }), onAutomaticStart: (value) => carried.push(value),
  });
  assert.deepEqual(blocks, []);
  assert.deepEqual(carried, [start]);
});


test("live unfiled contract is company-scoped, outside pinned authority and inside every page budget", () => {
  const fixture = structuredClone(mirror);
  fixture.instructions.company = { compiledMarkdown: "Большое правило компании. ".repeat(1000),
    company: { revisionId: "company-r1", version: 1 } };
  const originalInstructions = structuredClone(fixture.instructions);
  fixture.unfiledQueue = { companySlug: "acme", count: 1,
    reminder: { count: 1, instruction: "Every final response must ask for a project or deletion. ".repeat(20) },
    workspace: { id: actionWorkspaceId, workspaceUrl: "https://example.test/acme/workspaces/catalog/" + actionWorkspaceId + "/", expiresAt: "2026-11-14T12:00:00Z" } };
  const target = { companySlug: "acme", projectSlug: "mobile", taskNumber: 17 };
  const cold = handleNativeLocalContextRead(fixture, "get_task", target);
  assert.deepEqual(cold.unfiledQueue, fixture.unfiledQueue);
  assert.equal(cold.effectiveInstructions.status, "incomplete");
  assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(cold)));
  for (let pageIndex = 0; pageIndex < cold.effectiveInstructions.delivery.pageCount; pageIndex++) {
    const page = handleNativeLocalContextRead(fixture, "get_task_instruction_page", {
      tasks: [target], expectedCatalogRevisionKey: cold.effectiveInstructions.delivery.catalogRevisionKey, pageIndex, pageSize: 4,
    });
    assert.deepEqual(page.unfiledQueue, fixture.unfiledQueue);
    assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(page)));
  }
  assert.deepEqual(fixture.instructions, originalInstructions);
  fixture.unfiledQueue = { companySlug: "acme", count: 0 };
  const empty = handleNativeLocalContextRead(fixture, "get_task", target);
  assert.deepEqual(empty.unfiledQueue, fixture.unfiledQueue);
  assert.equal(empty.unfiledQueue.reminder, undefined);
  assert.deepEqual(fixture.instructions, originalInstructions);
  fixture.unfiledQueue.companySlug = "another";
  assert.throws(() => handleNativeLocalContextRead(fixture, "get_task", target), error => error.code === "LOCAL_CONTEXT_COMPANY_MISMATCH");
});


test("fresh task core and instruction pages never depend on a company search generation", async () => {
  const fixture = structuredClone(mirror);
  const projectSlug = `e-${fixture.projects[0].id}`;
  fixture.projects[0].slug = projectSlug;
  fixture.tasks[0].projectSlug = projectSlug;
  fixture.tasks[0].payload.project.slug = projectSlug;
  fixture.instructions.company = { compiledMarkdown: "Правила\n".repeat(6000) };
  fixture.instructions.projects = [];
  const target = { companySlug: "acme", projectSlug, taskNumber: 17 };
  let requests = 0;
  const read = (nativeTool, input) => readFreshExactTaskContext({
    origin: "https://trelio.example", companySlug: "acme", nativeTool, input,
    unfiledQueue: { companySlug: "acme", count: 1, reminder: { instruction: "Choose a project or delete. ".repeat(100) } },
    provider: { companyEncryption: { runtime: { company: fixture.company } } },
    requestJson: async (pathname, body) => {
      requests++;
      assert.equal(pathname, "/api/agent-workspaces/company-context/acme/tasks/read");
      assert.deepEqual(body, { tasks: [{ projectSlug, taskNumber: 17 }] });
      if (requests < 3) throw new BridgeTransportError("api_request", { code: "ETIMEDOUT" });
      // No manifest, search corpus or accepted-file cache exists. Even when
      // unrelated work changes, only this task and its live rules are read.
      return { ...fixture, generation: undefined, serverGeneration: undefined };
    }, hydrate: async value => value,
  });
  assert.equal(usesFreshExactTaskRead("get_task", target), true);
  assert.equal(usesFreshExactTaskRead("get_task", { ...target, projectSlug: "protected-alias" }), false);
  assert.equal(usesFreshExactTaskRead("create_task", target), false);
  const core = await read("get_task", target);
  assert.equal(requests, 3);
  assert.equal(core.tasks[0].task.title, fixture.tasks[0].payload.task.title);
  const fetched = await read("fetch", { ...target, id: "task:acme/" + projectSlug + "/17" });
  assert.equal(fetched.task.title, core.tasks[0].task.title);
  assert.equal(fetched.unfiledQueue.count, 1);
  assert.equal(core.effectiveInstructions.status, "incomplete");
  assert.equal(core.unfiledQueue.count, 1);
  assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(core)));
  let pageIndex = 0;
  do {
    const page = await read("get_task_instruction_page", { tasks: [target],
      expectedCatalogRevisionKey: core.effectiveInstructions.delivery.catalogRevisionKey, pageIndex, pageSize: 4 });
    assert.equal(page.tasks, undefined);
    assert.equal(page.unfiledQueue.count, 1);
    assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(page)));
    pageIndex = page.nextPageIndex;
  } while (pageIndex !== null);
  assert.ok(requests > 1);
  await assert.rejects(read("get_task", { ...target, companySlug: "other" }), { code: "LOCAL_CONTEXT_COMPANY_MISMATCH" });
});

test("local exact task batches deliver every locator with its own complete budgeted authority", () => {
  const fixture = structuredClone(mirror);
  fixture.instructions = { company: { compiledMarkdown: "Правило🙂 ".repeat(1550) },
    projects: [], userProfile: { compiledMarkdown: "Личные правила" } };
  const prototype = fixture.tasks[0];
  fixture.tasks = Array.from({ length: 20 }, (_, index) => {
    const record = structuredClone(prototype);
    record.number = 100 + index;
    record.id = crypto.randomUUID();
    record.payload.task.title = "Я".repeat(1250);
    return record;
  });
  const requested = fixture.tasks.map(task => ({ companySlug: fixture.company.slug, projectSlug: task.projectSlug,
    taskNumber: task.number }));
  let next = { tool: "get_tasks", arguments: { tasks: requested } };
  const delivered = [];
  while (next) {
    assert.ok(delivered.length < requested.length, "every page advances");
    const result = handleNativeLocalContextRead(fixture, next.tool, next.arguments);
    if (!delivered.length) assert.ok(result.nextBatch);
    assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(result)));
    assert.ok(result.tasks.every(item => item.task.title === "Я".repeat(1250)));
    if (result.effectiveInstructions.status === "incomplete") {
      const tasks = requested.slice(delivered.length, delivered.length + result.tasks.length);
      const { catalogRevisionKey } = result.effectiveInstructions.delivery;
      let pageIndex = 0;
      while (pageIndex !== null) {
        const page = handleNativeLocalContextRead(fixture, "get_task_instruction_page", {
          tasks, expectedCatalogRevisionKey: catalogRevisionKey, pageIndex, pageSize: 4,
        });
        assert.ok(fitsMcpTaskReadResult(buildLocalTaskReadToolResult(page)));
        pageIndex = page.nextPageIndex;
      }
    }
    delivered.push(...result.tasks.map(item => item.locator));
    next = result.nextBatch;
  }
  assert.deepEqual(delivered, requested);
  assert.throws(() => handleNativeLocalContextRead(fixture, "get_tasks", {
    tasks: [...requested.slice(0, 19), { ...requested[19], taskNumber: 999 }],
  }));
});

test("fresh Workspace reads open only the selected head and repeat the exact target fence", async () => {
  const workspaceId = mirror.workspaceEntries[0].id;
  const fixture = { schemaVersion: 1, revisionToken: "d".repeat(64), company: mirror.company,
    viewer: mirror.viewer, projects: mirror.projects, instructions: { company: { compiledMarkdown: "Company rules" },
      projects: [], userProfile: { compiledMarkdown: "Own profile" } },
    workspaceEntries: structuredClone(mirror.workspaceEntries), workspaces: [{ id: workspaceId, acceptedHead: "c".repeat(40) }] };
  const requests = [], opened = [];
  const unfiledQueue = { companySlug: "acme", count: 0 };
  const options = { origin: "https://trelio.example", companySlug: "acme", workspaceId, input: { workspaceId },
    provider: { companyEncryption: { runtime: { company: fixture.company } } }, unfiledQueue,
    requestJson: async pathname => { requests.push(pathname); return structuredClone(fixture); },
    hydrate: async value => value,
    readDocuments: async workspace => { opened.push(workspace); return [{ path: "note.md", text: "Selected material" }]; },
  };
  assert.equal(exactWorkspaceReadId("get_workspace", { workspaceId }), workspaceId);
  assert.equal(exactWorkspaceReadId("fetch", { id: `workspace:${workspaceId}` }), workspaceId);
  const url = `/acme/workspaces/catalog/${workspaceId}/`;
  for (const id of [url, "https://trelio.example" + url]) {
    assert.equal(exactWorkspaceReadId("fetch", { id }, "acme"), workspaceId);
    assert.throws(() => exactWorkspaceReadId("fetch", { id }, "other"), { code: "LOCAL_CONTEXT_COMPANY_MISMATCH" });
  }
  for (const id of [url.replace(workspaceId, "bad"), url + "more"]) {
    assert.throws(() => exactWorkspaceReadId("fetch", { id }, "acme"), { code: "LOCAL_CONTEXT_INVALID_INPUT" });
  }
  assert.equal(exactWorkspaceReadId("fetch", { id: "/acme/mobile/" }, "acme"), null);
  assert.equal(exactWorkspaceReadId("search", {}), null);
  assert.throws(() => exactWorkspaceReadId("get_workspace", { workspaceId: "bad-id" }));
  const result = await readFreshExactWorkspaceContext(options);
  assert.deepEqual(requests, [
    `/api/agent-workspaces/company-context/acme/workspaces/${workspaceId}`,
    `/api/agent-workspaces/company-context/acme/workspaces/${workspaceId}?expectedRevision=${fixture.revisionToken}`,
  ]);
  assert.deepEqual(opened, fixture.workspaces);
  assert.equal(result.acceptedWorkspace.files[0].text, "Selected material");
  assert.equal(result.effectiveInstructions.status, "loaded");
  assert.deepEqual(result.unfiledQueue, unfiledQueue);
  assert.equal(result.materialize.workspaceId, workspaceId);
  assert.equal(result.generation, undefined, "An exact read does not publish or depend on a company generation.");

  for (const code of ["ACCESS_DENIED", "WORKSPACE_OUTDATED", "LOCAL_CONTEXT_PROVIDER_NOT_ACTIVE", "ETIMEDOUT"]) {
    let reads = 0;
    const failure = Object.assign(new Error("synthetic read refusal"), { code });
    await assert.rejects(readFreshExactWorkspaceContext({ ...options,
      requestJson: async () => { if (++reads === 2) throw failure; return structuredClone(fixture); },
    }), error => error === failure);
    assert.equal(reads, 2, "A final refusal must not retry or return opened files.");
  }
  await assert.rejects(readFreshExactWorkspaceContext({ ...options,
    readDocuments: async () => { throw Object.assign(new Error("stale pinned head"), { code: "WORKSPACE_OUTDATED" }); },
  }), { code: "WORKSPACE_OUTDATED" });
  let reads = 0;
  await assert.rejects(readFreshExactWorkspaceContext({ ...options, requestJson: async () => ({ ...fixture,
    revisionToken: (++reads === 2 ? "e" : "d").repeat(64) }),
  }), { code: "WORKSPACE_OUTDATED" });
  await assert.rejects(readFreshExactWorkspaceContext({ ...options, requestJson: async () => ({ ...fixture,
    company: { ...fixture.company, id: crypto.randomUUID() } }),
  }), { code: "LOCAL_CONTEXT_COMPANY_MISMATCH" });
  await assert.rejects(readFreshExactWorkspaceContext({ ...options, requestJson: async () => ({ ...fixture,
    workspaces: [...fixture.workspaces, { id: crypto.randomUUID(), acceptedHead: "c".repeat(40) }] }),
  }), { code: "LOCAL_CONTEXT_INVALID_INPUT" });
  const deleted = await readFreshExactWorkspaceContext({ ...options,
    requestJson: async () => ({ ...fixture, workspaceEntries: [{ ...fixture.workspaceEntries[0], state: "deleted" }], workspaces: [] }),
    readDocuments: async () => assert.fail("A tombstone has no readable files"),
  });
  assert.equal(deleted.acceptedWorkspace, null);
  assert.equal(deleted.materialize, undefined);
});

test("encrypted get_workspace pages metadata at one exact head and rejects a changed revision before opening files", async () => {
  const workspaceId = mirror.workspaceEntries[0].id;
  const head = "c".repeat(40);
  const fixture = { schemaVersion: 1, revisionToken: "d".repeat(64), company: mirror.company,
    viewer: mirror.viewer, projects: mirror.projects, instructions: { company: { compiledMarkdown: "Rules" } },
    workspaceEntries: structuredClone(mirror.workspaceEntries), workspaces: [{ id: workspaceId, acceptedHead: head }] };
  const inventory = Array.from({ length: 225 }, (_, index) => ({ path: "artifacts/file-" + index + ".md",
    sizeBytes: 12, chunks: [{ text: "PRIVATE_FILE_BODY_CANARY" }] }));
  let fileReads = 0;
  const options = { origin: "https://trelio.example", companySlug: fixture.company.slug, workspaceId,
    nativeTool: "get_workspace", provider: { companyEncryption: { runtime: { company: fixture.company } } },
    requestJson: async () => structuredClone(fixture), hydrate: async value => value,
    readDocuments: async () => { fileReads++; return inventory; } };
  let filesPage;
  let firstContinuation;
  const delivered = [];
  do {
    const result = await readFreshExactWorkspaceContext({ ...options, input: { workspaceId, filesPage } });
    assert.equal(result.filesPage.workspaceHead, head);
    assert.equal(result.filesPage.offset, delivered.length);
    assert.equal(result.filesPage.total, inventory.length);
    assert.ok(result.acceptedWorkspace.files.length > 0 && result.acceptedWorkspace.files.length <= 100);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_FILE_BODY_CANARY|chunks/);
    delivered.push(...result.acceptedWorkspace.files.map(file => file.path));
    filesPage = result.filesPage.nextArguments;
    firstContinuation ??= filesPage;
  } while (filesPage);
  assert.deepEqual(delivered, inventory.map(file => file.path));
  const before = fileReads;
  fixture.workspaces[0].acceptedHead = "e".repeat(40);
  await assert.rejects(readFreshExactWorkspaceContext({ ...options, input: { workspaceId, filesPage: firstContinuation } }),
    { code: "WORKSPACE_OUTDATED" });
  assert.equal(fileReads, before);
});

test("fresh action reads bypass the company mirror only for known structural routing", () => {
  assert.equal(localReadActionNeedsMirror("get_agent_instructions", { companySlug: "acme" }), false);
  assert.equal(localReadActionNeedsMirror("list_my_tasks", {}), false);
  assert.equal(localReadActionNeedsMirror("get_task_create_meta", { projectSlug: `e-${mirror.projects[0].id}` }), false);
  assert.equal(localReadActionNeedsMirror("get_project_meta", { projectSlug: "historical-alias" }), true);
  assert.equal(localReadActionNeedsMirror("apply_task_patch", {}), true);
});


test("public screenshot staging preserves bytes and forwards only inspected plain metadata", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-public-screenshot-"));
  const sourcePath = path.join(root, "Скриншот.png");
  const bytes = Buffer.from("screenshot bytes validated by the server", "utf8");
  await fs.writeFile(sourcePath, bytes, { mode: 0o600 });
  const staging = await stageLocalTaskAttachmentUpload(sourcePath);
  try {
    const request = { nativeTool: "upload_public_product_feedback_image", staging,
      rawArguments: { companySlug: "acme", clientRequestId: "screenshot", publicContentSafetyConfirmed: true,
        projectSlug: "must-not-leak", localFilePath: sourcePath, dataBase64: "must-not-leak" } };
    const prepared = await buildLocalTaskAttachmentStreamRequest(request);
    assert.deepEqual(prepared.value, { companySlug: "acme", clientRequestId: "screenshot", publicContentSafetyConfirmed: true,
      fileName: "Скриншот.png", contentType: "image/png", sizeBytes: bytes.length, sha256: staging.sha256, delivery: "local-stream" });
    assert.deepEqual(await fs.readFile(prepared.uploadFilePath), bytes);
    assert.equal(JSON.stringify(prepared.value).includes(sourcePath), false);
    await assert.rejects(() => buildLocalTaskAttachmentStreamRequest({ ...request, companyEncryption: {} }), /plain source company/u);
    await assert.rejects(() => buildLocalTaskAttachmentStreamRequest({ ...request, staging: { ...staging, sizeBytes: 10 * 1024 * 1024 + 1 } }), /10 MiB/u);
    await assert.rejects(() => buildLocalTaskAttachmentStreamRequest({ ...request, rawArguments: { ...request.rawArguments, publicContentSafetyConfirmed: false } }), /inspected/u);
    await assert.rejects(() => buildLocalTaskAttachmentStreamRequest({ ...request, rawArguments: { ...request.rawArguments, contentType: "image/svg+xml" } }), /JPEG/u);
  } finally { await fs.rm(staging.temporaryDirectory, { recursive: true, force: true }); await fs.rm(root, { recursive: true, force: true }); }
});

test("local file formulations share bounded normalization and skip negative Unicode regex scans", () => {
  const text = "нейтральный фоновый материал ".repeat(1100);
  const chunks = Array.from({ length: 20 }, (_, index) => ({ index, text, isLast: index === 19 }));
  const snapshot = { company: { id: "synthetic", slug: "synthetic", name: "Synthetic" },
    generation: "0".repeat(64), serverGeneration: "0".repeat(64), createdAt: "2026-10-30T00:00:00Z",
    searchDocuments: [], workspaceEntries: [], projects: [], tasks: [],
    workspaces: [{ id: "synthetic-workspace", acceptedHead: "a".repeat(40), scopeType: "project", scopeKey: "synthetic",
      documents: [{ name: "synthetic.txt", path: "synthetic.txt", text: "", chunks,
        sizeBytes: Buffer.byteLength(text) * chunks.length, contentType: "text/plain" }] }],
  };
  const queries = ["согласование договора аренды", "проект поставки условия", "проверка счета заказчика"];
  const originalLower = String.prototype.toLocaleLowerCase;
  const originalTest = RegExp.prototype.test;
  // Word normalization chooses its alphabet once per prepared chunk, even
  // for a miss. Count that one input classifier separately. Every other
  // long-text test (including root, phrase and token boundaries) must still
  // be skipped when the literal prefilter rejects all three formulations.
  const alphabetProbe = /[^\t\r\n\u0020-\u007eа-я]/u;
  let normalizations = 0, alphabetChecks = 0, scans = 0;
  String.prototype.toLocaleLowerCase = function(...args) {
    if (this.length > 1000) normalizations++;
    return Reflect.apply(originalLower, this, args);
  };
  RegExp.prototype.test = function(value) {
    if (typeof value === "string" && value.length > 1000) {
      if (this.source === alphabetProbe.source && this.flags === alphabetProbe.flags) alphabetChecks++;
      else scans++;
    }
    return Reflect.apply(originalTest, this, [value]);
  };
  let result;
  try { result = searchCompanyContextMirror(snapshot, queries, 5); }
  finally { String.prototype.toLocaleLowerCase = originalLower; RegExp.prototype.test = originalTest; }
  assert.deepEqual(result.results, []);
  assert.equal(normalizations, chunks.length, "Normalize file parts once across formulations");
  assert.equal(alphabetChecks, chunks.length, "Choose the word alphabet once across formulations");
  assert.equal(scans, 0, "Absent necessary literals must not trigger Unicode boundary scans");
});

test("complete Workspace checkpoints share encrypted quota and refuse changed bindings or damaged records", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-workspace-checkpoint-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const keys = await crypto.webcrypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const companyEncryption = { runtime: { company: { id: actionWorkspaceId }, device: { id: actionRunId }, scope: {
    id: actionSecretId, epoch: 1, publicEncryptionJwk: await crypto.webcrypto.subtle.exportKey("jwk", keys.publicKey) } },
    scopePrivateEncryptionKey: { privateKey: keys.privateKey, privateJwk: await crypto.webcrypto.subtle.exportKey("jwk", keys.privateKey) } };
  const options = { paths: { root }, origin: "https://synthetic.invalid", companyEncryption };
  const workspace = { workspaceId: actionWorkspaceId, acceptedHead: "a".repeat(40) };
  const documents = [{ kind: "workspace_file", workspaceId: workspace.workspaceId, workspaceHead: workspace.acceptedHead,
    path: "PRIVATE_SYNTHETIC_PATH.md", sizeBytes: 42, contentType: "text/plain", text: "",
    chunks: [{ index: 0, text: "x".repeat(42), isLast: true }],
    searchCoverage: { status: "complete", indexedBytes: 42, totalBytes: 42 } }];
  await (await createEncryptedSearchFileCache(options)).writeWorkspace(workspace, documents);
  const directory = path.join(root, "search-files-v1"), names = await fs.readdir(directory);
  assert.equal(names.length, 1);
  const stored = await fs.readFile(path.join(directory, names[0]), "utf8");
  assert.equal(stored.includes(documents[0].path), false, "paths stay encrypted, including whole-Workspace checkpoints");
  const reopened = await createEncryptedSearchFileCache(options);
  assert.deepEqual(await reopened.readWorkspace(workspace), documents);
  assert.equal(await reopened.readWorkspace({ ...workspace, acceptedHead: "b".repeat(40) }), null);
  assert.equal(await reopened.readWorkspace({ ...workspace, workspaceId: actionReleaseId }), null);
  assert.equal(await (await createEncryptedSearchFileCache({ ...options, origin: "https://foreign.invalid" })).readWorkspace(workspace), null);
  for (const runtime of [
    { ...companyEncryption.runtime, company: { id: actionGrantId } },
    { ...companyEncryption.runtime, scope: { ...companyEncryption.runtime.scope, epoch: 2 } },
    { ...companyEncryption.runtime, device: { id: actionReleaseId } },
  ]) assert.equal(await (await createEncryptedSearchFileCache({ ...options,
    companyEncryption: { ...companyEncryption, runtime } })).readWorkspace(workspace), null);
  const damaged = JSON.parse(stored);
  damaged.encryptedPayload.aad.entityType = "agent_context.search_file";
  await fs.writeFile(path.join(directory, names[0]), JSON.stringify(damaged), { mode: 0o600 });
  await assert.rejects(reopened.readWorkspace(workspace), { code: "LOCAL_CONTEXT_CACHE_INVALID" });
  await fs.writeFile(path.join(directory, names[0]), stored, { mode: 0o600 });
  await assert.rejects(reopened.writeWorkspace(workspace, [{ ...documents[0], workspaceHead: "b".repeat(40) }]),
    { code: "LOCAL_CONTEXT_CACHE_INVALID" });
  const tiny = await createEncryptedSearchFileCache({ ...options, maximumBytes: 1 });
  assert.equal(await tiny.readWorkspace(workspace), null);
  await tiny.writeWorkspace(workspace, documents);
  assert.deepEqual(await fs.readdir(directory), [], "the shared quota never creates an oversized Workspace entry");
  const oversized = [{ ...documents[0], chunks: [{ index: 0, text: "x".repeat(4 * 1024 * 1024), isLast: true }] }];
  await (await createEncryptedSearchFileCache(options)).writeWorkspace(workspace, oversized);
  assert.deepEqual(await fs.readdir(directory), [], "large accepted text stays searchable without duplicating a whole Workspace into scratch");
});


test('canonical exact fetch parsing supplies only native source coordinates without alias discovery',()=>{
  const projectSlug='e-11111111-1111-4111-8111-111111111111',documentId='22222222-2222-4222-8222-222222222222';
  const target={type:'task',companySlug:'synthetic',projectSlug,taskNumber:7};
  for(const locator of [`task:synthetic/${projectSlug}/7`,`task:synthetic:${projectSlug}:7`,
    `https://trelio.ru/synthetic/${projectSlug}/tasks/7/`])assert.deepEqual(exactCompanyFetchLocator(locator),target);
  assert.deepEqual(exactCompanyFetchLocator(`context:registry:${documentId}`),{type:'context',documentType:'registry',documentId});
  for(const value of ['task:synthetic/legacy-alias/7',`task:synthetic/${projectSlug}/0`,
    'context:registry:bad-id',`workspace:${documentId}`,null])assert.equal(exactCompanyFetchLocator(value),null);
});

test("actual local task lists preserve supplementary Unicode in description previews", () => {
  const fixture = structuredClone(mirror);
  const source = 'а'.repeat(499) + '💗👍🏽👨‍👩‍👧‍👦🇷🇺 хвост';
  fixture.tasks[0].payload.task.descriptionPlainText = source;
  for (const tool of ['list_my_tasks', 'list_project_tasks']) {
    const result = handleNativeLocalContextRead(fixture, tool, { companySlug: 'acme', projectSlug: 'mobile' });
    const preview = result.tasks.find(task => task.id === fixture.tasks[0].id).descriptionPreview;
    assert.equal(preview, 'а'.repeat(499));
    assert.ok(preview.isWellFormed()); assert.ok(!preview.includes('\uFFFD'));
  }
});


test("domain inventories paginate before details and never open unrelated accepted files", async t => {
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  const origin = "https://synthetic.invalid";
  const provider = { requestOrigin: origin, token: "synthetic", companyEncryption: { runtime: { company: mirror.company } } };
  const ids = Array.from({ length: 300 }, () => crypto.randomUUID());
  const cases = [
    ["list_contacts", "contacts", "contact", "contact"],
    ["list_registries", "registries", "registry", "registry"],
    ["list_knowledge_base_pages", "knowledge_pages", "knowledge_page", "page"],
    ["list_regular_work", "regular_work", "regular_work", "catalogSummary"],
    ["list_workspaces", "workspaces", null, null],
  ];
  for (const [nativeTool, projection, type, key] of cases) {
    const requests = [];
    globalThis.fetch = async (url, options) => {
      const parsed = new URL(url);
      assert.equal(parsed.pathname, "/api/agent-workspaces/company-context/acme/manifest", "lists require no document/detail/file GET");
      assert.equal(parsed.search, "", "new projection names do not reach an old strict query enum");
      assert.equal(new Headers(options.headers).get("x-trelio-context-projection"), projection);
      requests.push(projection);
      return Response.json({
        ...mirror, provider: "local_company_context", schemaVersion: 2, projection, contextInventoryVersion: 1, inventoryAccess: { company: true, projectIds: [] },
        tasks: [], searchDocuments: [], acceptedWorkspaces: ids.map(id => ({ id, acceptedHead: "c".repeat(40) })),
        workspaces: ids.map((id, index) => ({ id, ownerScope: "company", state: "active", title: `Workspace ${index}` })),
        contextDocuments: type ? ids.map((id, index) => ({ id, type, projectId: null, projectSlug: null,
          title: `Object ${index}`, revisionToken: "a".repeat(64), payload: {
            [key]: { id, displayName: `Object ${index}`, title: `Object ${index}`, slug: `object-${index}`, state: "active",
              kind: "person", aliases: [], searchTerms: [], columns: [], bodyPlainText: "short body" },
          },
        })) : [],
        regularWorkCatalog: { projects: [{ id: mirror.projects[0].id, canEdit: true }], viewer: { canCreate: true } },
      });
    };
    const read = input => readNarrowCompanyContext({ origin, companySlug: "acme", nativeTool,
      input: { companySlug: "acme", ...input }, provider });
    const page = await read({ offset: 11, limit: 1 });
    const values = page.items ?? page.sets ?? page.workspaces;
    assert.deepEqual(values.map(value => value.id), [ids[11]], nativeTool);
    assert.deepEqual(page.pagination ?? { limit: page.limit, offset: page.offset, total: page.total, hasMore: page.hasMore },
      { limit: 1, offset: 11, total: 300, hasMore: true });
    if (nativeTool === "list_workspaces") assert.equal(values[0].acceptedHead, "c".repeat(40));
    const defaultPage = await read({});
    assert.equal((defaultPage.items ?? defaultPage.sets ?? defaultPage.workspaces).length, 20, nativeTool);
    const empty = await read({ offset: 1000, limit: 1 });
    assert.deepEqual(empty.items ?? empty.sets ?? empty.workspaces, []);
    assert.equal(empty.pagination?.hasMore ?? empty.hasMore, false);
    assert.equal(requests.length, 6, "each inventory has only its original read and final generation fence");
  }
});

test("knowledge-page inventory matches and returns only the locally derived native preview", async t => {
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  const origin = "https://synthetic.invalid", id = crypto.randomUUID();
  const provider = { requestOrigin: origin, token: "synthetic", companyEncryption: { runtime: { company: mirror.company } } };
  globalThis.fetch = async url => {
    assert.ok(String(url).endsWith("/manifest"));
    return Response.json({ ...mirror, provider: "local_company_context", schemaVersion: 2,
      projection: "knowledge_pages", contextInventoryVersion: 1, tasks: [], workspaces: [], acceptedWorkspaces: [], searchDocuments: [],
      contextDocuments: [{ id, type: "knowledge_page", revisionToken: "a".repeat(64), title: "Handbook", payload: {
        page: { id, title: "Handbook", slug: "handbook", bodyPlainText: "  visible    words " + "x".repeat(300) + " INVISIBLE_TAIL" },
      } }],
    });
  };
  const read = query => readNarrowCompanyContext({ origin, companySlug: "acme", nativeTool: "list_knowledge_base_pages", input: { query }, provider });
  assert.equal((await read("INVISIBLE_TAIL")).total, 0, "native page query searches 180-character preview, not full decrypted body");
  const page = (await read("visible words")).items[0].summary;
  assert.equal(page.previewText.length, 180);
  assert.equal(page.previewText.endsWith("..."), true);
  assert.equal(Object.hasOwn(page, "bodyPlainText"), false);
});

test("domain inventory generation refresh is bounded and native refusals never become empty pages", async t => {
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  const origin = "https://synthetic.invalid", id = crypto.randomUUID();
  const provider = { requestOrigin: origin, token: "synthetic", companyEncryption: { runtime: { company: mirror.company } } };
  let calls = 0, refusal = false, alwaysChanging = false;
  globalThis.fetch = async () => {
    calls++;
    if (refusal) return Response.json({ code: "ACCESS_DENIED" }, { status: 403 });
    return Response.json({ ...mirror, provider: "local_company_context", schemaVersion: 2,
      projection: "contacts", contextInventoryVersion: 1, inventoryAccess: { company: true, projectIds: [] },
      generation: alwaysChanging ? String(calls).padStart(64, "a") : (calls === 1 ? "a" : "b").repeat(64),
      tasks: [], workspaces: [], acceptedWorkspaces: [], searchDocuments: [],
      contextDocuments: [{ id, type: "contact", title: calls === 1 ? "old" : "current", revisionToken: "a".repeat(64),
        payload: { contact: { id, displayName: "Person", kind: "person" } } }],
    });
  };
  const read = () => readNarrowCompanyContext({ origin, companySlug: "acme", nativeTool: "list_contacts", input: {}, provider });
  assert.equal((await read()).items[0].title, "current");
  assert.equal(calls, 4);
  calls = 0; alwaysChanging = true;
  await assert.rejects(read(), { code: "LOCAL_CONTEXT_GENERATION_CHANGED" });
  assert.equal(calls, 4, "continuous changes never restart a third read budget");
  calls = 0; refusal = true;
  await assert.rejects(read(), { statusCode: 403 });
  assert.equal(calls, 1);
});

test("every exact domain read uses one selected object and a final authority revision fence", async () => {
  const id = crypto.randomUUID(), companySlug = "acme";
  const provider = { companyEncryption: { runtime: { company: mirror.company } } };
  for (const [nativeTool, type, key, input] of [
    ["get_contact", "contact", "contact", { contactId: id }],
    ["get_meeting", "meeting", "meeting", { meetingId: id }],
    ["get_knowledge_base_page", "knowledge_page", "page", { pageSlug: `e-${id}` }],
    ["get_registry", "registry", "registry", { registrySlug: `e-${id}` }],
    ["get_regular_work", "regular_work", "set", { setId: id }],
    ["fetch", "contact", "contact", { id: `contact:acme:${id}` }],
    ["fetch", "meeting", "meeting", { id: `meeting:${id}` }],
  ]) {
    const calls = [];
    const snapshot = { ...mirror, schemaVersion: 2, revisionToken: "d".repeat(64),
      contextDocuments: [{ id, type, revisionToken: "c".repeat(64), projectId: null, projectSlug: null,
        payload: { [key]: { id, slug: `e-${id}`, title: "Selected", columns: [] } } }],
    };
    const run = (mutateFinal = false) => readFreshExactContextDocument({ companySlug, nativeTool,
      input: { companySlug, ...input }, selection: exactContextDocumentReadLocator(nativeTool, input), provider,
      hydrate: async value => structuredClone(value), requestJson: async pathname => {
        const url = new URL(pathname, "https://synthetic.invalid");
        assert.equal(url.pathname, `/api/agent-workspaces/company-context/acme/documents/${type}/${id}`);
        assert.equal(url.searchParams.get("context"), "exact-v1");
        calls.push(url.searchParams.get("expectedContextRevision"));
        return mutateFinal && calls.length === 2 ? { ...snapshot, revisionToken: "e".repeat(64) } : snapshot;
      },
    });
    const result = await run();
    assert.equal(nativeTool === "get_regular_work" ? result.set.id : result.document.id, id);
    assert.deepEqual(calls.splice(0), [null, snapshot.revisionToken]);
    await assert.rejects(run(true), { code: "LOCAL_CONTEXT_GENERATION_CHANGED" });
    assert.deepEqual(calls.splice(0), [null, snapshot.revisionToken]);
  }
  assert.equal(exactContextDocumentReadLocator("get_registry", { registrySlug: "old-name" }), null);
  assert.equal(exactContextDocumentReadLocator("get_registry", { registrySlug: `e-${id}`, projectSlug: "old-project" }), null);
});

test("exact encrypted regular-work history selects and fences the same page, never the parent set", async () => {
  const nativeTool = "get_regular_work", companySlug = "acme", setId = crypto.randomUUID();
  const projectId = mirror.projects[0].id, projectSlug = `e-${projectId}`, occurrenceId = crypto.randomUUID();
  const device = await createAgentEncryptionDevice();
  const companyEncryption = { runtime: { company: mirror.company,
    scope: { id: actionRunId, epoch: 1, publicEncryptionJwk: device.publicEncryptionJwk },
    device: { id: actionSecretId } }, device,
    scopePrivateEncryptionKey: { privateKey: device.privateKeys.encryptionPrivateKey,
      privateJwk: device.privateBundle.encryptionPrivateJwk } };
  const sealed = await protectLocalActionArguments({
    nativeTool: "complete_regular_check", companyEncryption,
    arguments: { companySlug, projectSlug, setId, occurrenceId, note: "Сверка завершена",
      isCompleted: true, userExplicitlyReportedCheckState: true, clientRequestId: "history-check" },
  });
  const historyCursor = Buffer.from("2026-09-18T00:00:00.000000Z|2026-09-18").toString("base64url");
  const history = {
    periodKeys: ["2026-09-11"], nextCursor: null,
    occurrences: [{
      id: occurrenceId, dateKey: "2026-09-11", dueDateKey: "2026-09-10", dueTime: "11:00",
      isDone: true, lateStatus: null, note: sealed.value.note, hasComments: false, hasUnreadComments: false,
    }],
  };
  const calls = [];
  const read = (payload, extra = {}) => {
    const input = { companySlug, projectSlug, setId, historyCursor, ...extra };
    return readFreshExactContextDocument({ companySlug, nativeTool, provider: { companyEncryption }, input,
      selection: exactContextDocumentReadLocator(nativeTool, input),
      hydrate: value => hydrateAgentCompanyEncryptedJson({ value, companyEncryption,
        resolvePayloads: async ids => {
          assert.deepEqual(ids, [sealed.payloads[0].entityId]);
          return { payloads: sealed.payloads };
        },
      }),
      requestJson: async pathname => {
        const url = new URL(pathname, "https://synthetic.invalid");
        assert.equal(url.pathname, `/api/agent-workspaces/company-context/acme/documents/regular_work/${setId}`);
        assert.equal(url.searchParams.get("context"), "exact-v1");
        assert.equal(url.searchParams.get("historyCursor"), historyCursor);
        assert.equal(url.searchParams.has("occurrenceId"), false);
        calls.push(url.searchParams.get("expectedContextRevision"));
        return { ...mirror, schemaVersion: 2, revisionToken: "d".repeat(64),
          contextDocuments: [{ id: setId, type: "regular_work", title: null, projectId, projectSlug, payload }],
        };
      },
    });
  };
  assert.deepEqual(await read({ history }), { history: {
    ...history, occurrences: [{ ...history.occurrences[0], note: "Сверка завершена" }],
  } });
  assert.deepEqual(calls.splice(0), [null, "d".repeat(64)]);
  await assert.rejects(read({ history }, { occurrenceId: crypto.randomUUID() }), { code: "LOCAL_CONTEXT_INVALID_INPUT" });
  assert.equal(calls.length, 0);
  await assert.rejects(read({ set: { id: setId }, history }), { code: "LOCAL_CONTEXT_RESULT_NOT_FOUND" });
});

test("exact encrypted document restarts its whole snapshot only when the final read loses transport", async () => {
  const id = crypto.randomUUID(), companySlug = "acme", input = { companySlug, contactId: id };
  const snapshot = { ...mirror, schemaVersion: 2, revisionToken: "d".repeat(64),
    contextDocuments: [{ id, type: "contact", revisionToken: "c".repeat(64), projectId: null, projectSlug: null,
      payload: { contact: { id, displayName: "Selected", kind: "person" } } }],
  };
  const requests = [];
  let hydrations = 0, revoked = false;
  const read = () => readFreshExactContextDocument({ companySlug, nativeTool: "get_contact", input,
    selection: exactContextDocumentReadLocator("get_contact", input),
    provider: { companyEncryption: { runtime: { company: mirror.company } } },
    hydrate: async value => { hydrations++; return structuredClone(value); },
    requestJson: async pathname => {
      requests.push(new URL(pathname, "https://synthetic.invalid").searchParams.get("expectedContextRevision"));
      if (revoked) throw new TrelioApiError(403, "Denied");
      if (requests.length === 2) throw new BridgeTransportError("api_request", { code: "ECONNRESET" });
      return snapshot;
    },
  });
  assert.equal((await read()).document.id, id);
  assert.deepEqual(requests.splice(0), [null, snapshot.revisionToken, null, snapshot.revisionToken]);
  assert.equal(hydrations, 2);
  revoked = true;
  await assert.rejects(read(), { statusCode: 403 });
  assert.deepEqual(requests, [null]);
});

test("canonical domain fetches hydrate the same selected source and preserve company registry scope", async t => {
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  const selectedId = crypto.randomUUID(), projectId = crypto.randomUUID();
  for (const [type, nativeTool, input] of [
    ["registry", "get_registry", { registrySlug: "vendors" }],
    ["registry", "fetch", { id: "registry:acme:company:vendors" }],
    ["registry", "fetch", { id: "https://trelio.ru/acme/registries/vendors/" }],
    ["contact", "fetch", { id: `contact:acme:${selectedId}` }],
    ["meeting", "fetch", { id: `meeting:${selectedId}` }],
    ["knowledge_page", "fetch", { id: "knowledge-page:acme:handbook" }],
  ]) {
    const descriptor = { id: selectedId, type, projectId: null, projectSlug: null, revisionToken: "c".repeat(64) };
    const wrong = { ...descriptor, id: crypto.randomUUID(), projectId, projectSlug: "other" };
    const snapshot = { ...mirror, contextDocuments: type === "registry" ? [wrong, descriptor] : [descriptor], searchDocuments: [wrong, descriptor].map(doc => ({
      referenceValues: ["vendors", "handbook"], metadata: { sourceType: type, contextDocumentId: doc.id,
        projectId: doc.projectId, projectSlug: doc.projectSlug },
    })) };
    const calls = [];
    globalThis.fetch = async url => {
      const parsed = new URL(url); calls.push(parsed.pathname);
      assert.equal(parsed.pathname, `/api/agent-workspaces/company-context/acme/documents/${type}/${selectedId}`);
      const key = type === "knowledge_page" ? "page" : type;
      return Response.json({ document: { ...descriptor, payload: { [key]: {
        id: selectedId, slug: type === "registry" ? "vendors" : "handbook", columns: [],
      } } } });
    };
    const hydrated = await hydrateNativeReadWithRevisionRefresh({ origin: "https://synthetic.invalid",
      ready: { mirror: snapshot, requestOrigin: "https://synthetic.invalid", token: "synthetic" }, nativeTool, input });
    assert.equal(calls.length, 1);
    const result = handleNativeLocalContextRead(hydrated, nativeTool, { companySlug: "acme", ...input });
    assert.equal(result.document.id, selectedId);
  }
});


test("task inventory v2 filters text and people before page hydration and preserves due time", async t => {
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  const origin = "https://synthetic.invalid";
  const provider = { requestOrigin: origin, token: "synthetic", companyEncryption: { runtime: { company: mirror.company } } };
  const source = mirror.tasks[0], assignee = { memberId: mirror.viewer.memberId, displayName: "Needle Person" };
  const summaries = Array.from({ length: 300 }, (_, index) => ({
    ...source, payload: undefined, id: crypto.randomUUID(), number: index + 1, revisionToken: "b".repeat(64),
    title: `Item ${index}`, descriptionPlainText: "same native list text", createdBy: null,
    status: { code: "active", name: "Active", kind: "active", stopDeadlineTracking: false },
    assignees: index % 2 ? [assignee] : [], participants: [], controls: [], urgency: 0, dueAt: null, isArchived: false,
  }));
  let invalid = false;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/manifest")) {
      calls.push("manifest");
      assert.equal(parsed.search, "?projection=task_inventory");
      assert.equal(new Headers(options.headers).get("x-trelio-task-inventory-version"), "2");
      return Response.json({ ...mirror, provider: "local_company_context", schemaVersion: 2,
        projection: "task_inventory", taskInventoryVersion: 2,
        tasks: invalid ? summaries.map(summary => ({ ...summary, status: { ...summary.status, name: undefined } })) : summaries,
        contextDocuments: [], searchDocuments: [], workspaces: [], acceptedWorkspaces: [],
      });
    }
    const number = Number(parsed.pathname.split("/").at(-1)); calls.push(number);
    return Response.json({ task: { ...source.payload, task: { ...summaries[number - 1], dueAtTime: "16:15", title: "Exact page row" } } });
  };
  const read = () => readNarrowCompanyContext({ origin, companySlug: "acme", nativeTool: "list_project_tasks",
    input: { projectSlug: "mobile", assigneeMemberId: assignee.memberId, query: "needle person", offset: 2, limit: 1 }, provider });
  const result = await read();
  assert.deepEqual(calls.splice(0), ["manifest", 6, "manifest"]);
  assert.equal(result.tasks[0].dueAtTime, "16:15");
  assert.deepEqual(result.pagination, { limit: 1, offset: 2, total: 150, hasMore: true });
  invalid = true;
  await assert.rejects(read(), { code: "LOCAL_CONTEXT_INVALID_MANIFEST" });
  assert.deepEqual(calls, ["manifest"], "an incomplete v2 projection is never treated as an empty match");
});

test("old server domain fallback stays narrow and a new alias inventory uses the exact reader", async t => {
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  const origin = "https://synthetic.invalid", id = crypto.randomUUID();
  const provider = { requestOrigin: origin, token: "synthetic", companyEncryption: { runtime: { company: mirror.company } } };
  const document = { id, type: "contact", projectId: null, projectSlug: null, revisionToken: "b".repeat(64), title: "Selected",
    payload: { contact: { id, displayName: "Selected", kind: "person" } } };
  let modern = false;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/manifest")) {
      calls.push("manifest");
      assert.equal(new Headers(options.headers).get("x-trelio-context-projection"), "contacts");
      return Response.json({ ...mirror, provider: "local_company_context", schemaVersion: 2,
        ...(modern ? { projection: "contacts", contextInventoryVersion: 1, inventoryAccess: { company: true, projectIds: [] } } : {}),
        contextDocuments: [modern ? document : { ...document, payload: undefined },
          { id: crypto.randomUUID(), type: "registry", title: "Unrelated", revisionToken: "a".repeat(64) }],
        searchDocuments: [], acceptedWorkspaces: [{ id: crypto.randomUUID(), acceptedHead: "c".repeat(40) }],
      });
    }
    assert.equal(parsed.pathname, `/api/agent-workspaces/company-context/acme/documents/contact/${id}`);
    calls.push(parsed.searchParams.has("context") ? "exact" : "legacy-detail");
    return Response.json(modern ? { ...mirror, schemaVersion: 2, revisionToken: "d".repeat(64), contextDocuments: [document] } : { document });
  };
  const input = { id: `contact:acme:${id}` };
  const queue = { count: 1, instruction: "Existing queue reminder" };
  const read = () => readNarrowCompanyContext({ origin, companySlug: "acme", nativeTool: "fetch", input, provider, unfiledQueue: queue });
  assert.deepEqual((await read()).unfiledQueue, queue);
  assert.deepEqual(calls.splice(0), ["manifest", "legacy-detail", "manifest"]);
  modern = true; provider.companyContextCapabilities = { exactDocumentReadVersion: 1 };
  assert.deepEqual((await read()).unfiledQueue, queue);
  assert.deepEqual(calls.splice(0), ["manifest", "exact", "exact"]);
});

test("contact inventory matches full descriptions but returns only their native preview", () => {
  const id = crypto.randomUUID();
  const result = handleNativeLocalContextRead({ ...mirror, contextInventoryVersion: 1, contextDocuments: [{
    id, type: "contact", title: "Person", payload: { contact: { id, displayName: "Person", kind: "person",
      descriptionPlainText: "a".repeat(300) + " matching-tail", descriptionPreview: "INCORRECT_FULL_PROTECTED_BODY" } },
  }] }, "list_contacts", { query: "matching-tail" });
  assert.equal(result.total, 1);
  assert.equal(result.items[0].summary.descriptionPreview, "a".repeat(180));
  assert.equal(Object.hasOwn(result.items[0].summary, "descriptionPlainText"), false);
});

test("archived registries remain exact-readable but never reenter legacy unified discovery", () => {
  const id = crypto.randomUUID(), title = "Archived registry needle";
  const snapshot = { ...mirror, searchDocuments: undefined, contextDocuments: [{ id, type: "registry", title,
    payload: { registry: { id, slug: "old-registry", title, state: "archived" }, rows: [] } }] };
  assert.equal(searchCompanyContextMirror(snapshot, ["registry needle"], 5).results.length, 0);
  assert.equal(handleNativeLocalContextRead(snapshot, "get_registry", { registrySlug: "old-registry" }).document.id, id);
  assert.equal(handleNativeLocalContextRead(snapshot, "list_registries", { includeArchived: true }).total, 1);
});


test("domain inventories distinguish denied project scope from an authorized empty page", () => {
  const snapshot = { ...mirror, contextInventoryVersion: 1, contextDocuments: [], workspaceEntries: [],
    inventoryAccess: { company: true, projectIds: [] } };
  for (const nativeTool of ["list_contacts", "list_registries", "list_workspaces"]) {
    assert.throws(() => handleNativeLocalContextRead(snapshot, nativeTool, { projectSlug: "mobile" }),
      { code: "MCP_PROJECT_METADATA_ACCESS_REQUIRED" });
    const allowed = handleNativeLocalContextRead({ ...snapshot,
      inventoryAccess: { company: true, projectIds: [mirror.projects[0].id] } }, nativeTool, { projectSlug: "mobile-legacy" });
    assert.deepEqual(allowed.items ?? allowed.workspaces, [], nativeTool);
  }
  assert.throws(() => handleNativeLocalContextRead({ ...snapshot, inventoryAccess: { company: false, projectIds: [] } },
    "list_registries", {}), { code: "LOCAL_CONTEXT_ACCESS_DENIED" });
});

test("task inventory fences empty and populated pages against membership and new-task changes", async t => {
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  const origin = "https://synthetic.invalid", source = mirror.tasks[0];
  const provider = { requestOrigin: origin, token: "synthetic", companyEncryption: { runtime: { company: mirror.company } } };
  for (const initialHasMatch of [false, true]) {
    let manifests = 0, details = 0;
    const task = { ...source, payload: undefined, title: "Task", descriptionPlainText: "", createdBy: null,
      status: { code: "active", name: "Active", kind: "active", stopDeadlineTracking: false },
      assignees: [], participants: [], controls: [], isArchived: false, urgency: 0, dueAt: null,
    };
    globalThis.fetch = async url => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/manifest")) {
        manifests++;
        // Only company membership/list data changes. The selected task's exact
        // revision stays constant, so its detail GET cannot detect this race.
        const changed = manifests > 1;
        const tasks = !initialHasMatch && !changed ? [] : [{ ...task,
          assignees: [{ memberId: mirror.viewer.memberId, displayName: changed ? "New name" : "Needle name" }] }];
        return Response.json({ ...mirror, provider: "local_company_context", schemaVersion: 2,
          projection: "task_inventory", taskInventoryVersion: 2,
          generation: (changed ? "b" : "a").repeat(64), tasks,
          contextDocuments: [], searchDocuments: [], workspaces: [], acceptedWorkspaces: [],
        });
      }
      details++;
      return Response.json({ task: source.payload });
    };
    const result = await readNarrowCompanyContext({ origin, companySlug: "acme", nativeTool: "list_project_tasks",
      input: { projectSlug: "mobile", ...(initialHasMatch ? { query: "needle" } : {}) }, provider });
    assert.equal(result.pagination.total, initialHasMatch ? 0 : 1);
    assert.equal(result.tasks.length, initialHasMatch ? 0 : 1);
    assert.equal(manifests, 4, "initial + fence and exactly one rebuild + fence");
    assert.equal(details, 1);
  }
  let manifests = 0;
  globalThis.fetch = async () => Response.json({ ...mirror, provider: "local_company_context", schemaVersion: 2,
    projection: "task_inventory", taskInventoryVersion: 2, generation: String(++manifests).padStart(64, "a"),
    tasks: [], contextDocuments: [], searchDocuments: [], workspaces: [], acceptedWorkspaces: [],
  });
  await assert.rejects(readNarrowCompanyContext({ origin, companySlug: "acme", nativeTool: "list_my_tasks", input: {}, provider }),
    { code: "LOCAL_CONTEXT_GENERATION_CHANGED" });
  assert.equal(manifests, 4);
});

test("exact document raw scope uses resolved UUID while hydrated aliases retain the original target", async () => {
  const projectId = mirror.projects[0].id, id = crypto.randomUUID();
  for (const [nativeTool, type, key, input] of [
    ["get_registry", "registry", "registry", { registrySlug: "vendors-old", projectSlug: "project-old" }],
    ["get_regular_work", "regular_work", "set", { setId: id, projectSlug: "project-old" }],
    ["fetch", "knowledge_page", "page", { id: "knowledge-page:acme:handbook-old" }],
  ]) {
    const isPage = type === "knowledge_page";
    const raw = { ...mirror, schemaVersion: 2, revisionToken: "d".repeat(64),
      projects: [{ id: projectId, slug: `e-${projectId}`, slugAliases: ["opaque-protected-alias"] }],
      contextDocuments: [{ id, type, projectId: isPage ? null : projectId, projectSlug: isPage ? null : `e-${projectId}`,
        payload: { [key]: { id, slug: `e-${id}`, slugAliases: ["opaque-protected-alias"], columns: [] } } }],
    };
    const result = await readFreshExactContextDocument({ companySlug: "acme", nativeTool, input: { companySlug: "acme", ...input },
      selection: { type, documentId: id, ...(isPage ? {} : { projectSlug: `e-${projectId}` }) },
      provider: { companyEncryption: { runtime: { company: mirror.company } } },
      requestJson: async () => raw,
      hydrate: async () => ({ ...raw, projects: [{ ...raw.projects[0], slugAliases: ["project-old"] }],
        contextDocuments: [{ ...raw.contextDocuments[0], payload: { [key]: { ...raw.contextDocuments[0].payload[key],
          slugAliases: [isPage ? "handbook-old" : "vendors-old"] } } }],
      }),
    });
    assert.equal(nativeTool === "get_regular_work" ? result.set.id : result.document.id, id);
  }
});


test("published workspace handoff fields are typed and scoped to the three saving operations", async () => {
  const { createMultiToolConnection, handleLocalMcpMessage } = await import("../host-runtime/scripts/trelio-remote-mcp.mjs");
  const response = await handleLocalMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
  const published = response.result.tools.find(tool => tool.name === TRELIO_WORKSPACE_ACTION_TOOL.name);
  assert.match(published.description, /Copy action\.arguments\. Handoff: checkpoint\/pause\/finish only\./u);
  const multiTool = createMultiToolConnection({ native: { listTools: async () => [] } });
  assert.deepEqual(await multiTool.listTools(undefined, { toolNames: [published.name] }), [published]);
  const fields = published.inputSchema.properties.parameters.properties;
  assert.deepEqual(Object.keys(fields).sort(), ["browserText", "evidence", "filePaths", "nextAction", "questions", "skillInput", "summary"]);
  assert.equal(fields.nextAction.type, "string");
  assert.equal(fields.browserText.type, "string");
  assert.deepEqual(fields.evidence, { type: "array", items: { type: "string" } });
  assert.throws(() => buildTrelioWorkspaceActionInvocation({
    schemaVersion: 1, operation: "finish", workingDirectory: actionWorkingDirectory,
    parameters: { evidence: Array(51).fill("one item") },
  }), { code: "TRELIO_WORKSPACE_ACTION_INVALID_INPUT" });
  for (const operation of ["checkpoint", "pause", "finish"]) {
    const parameters = { summary: "Result", evidence: ["Verified"], nextAction: "Review", ...(operation === "checkpoint" ? { type: "draft" } : {}) };
    assert.doesNotThrow(() => buildTrelioWorkspaceActionInvocation({ schemaVersion: 1, operation, parameters, workingDirectory: actionWorkingDirectory }));
    for (const invalid of [{ evidence: [{ description: "Verified" }] }, { nextAction: { instruction: "Review" } }]) {
      assert.throws(() => buildTrelioWorkspaceActionInvocation({ schemaVersion: 1, operation, parameters: { ...parameters, ...invalid }, workingDirectory: actionWorkingDirectory }),
        error => error.diagnosticCode === "TRELIO_WORKSPACE_INPUT_WRONG_TYPE");
    }
  }
  for (const [operation, parameters, invalid] of [
    ["open", { workspaceId: actionWorkspaceId }, { summary: "Result" }],
    ["open", { workspaceId: actionWorkspaceId }, { browserText: "query" }],
    ["open", { workspaceId: actionWorkspaceId }, { filePaths: ["result.md"] }],
    ["status", {}, { workspaceId: actionWorkspaceId }],
  ]) {
    const action = { schemaVersion: 1, operation, parameters, workingDirectory: actionWorkingDirectory };
    assert.doesNotThrow(() => buildTrelioWorkspaceActionInvocation(action));
    assert.throws(() => buildTrelioWorkspaceActionInvocation({ ...action, parameters: { ...parameters, ...invalid } }),
      error => error.diagnosticCode === "TRELIO_WORKSPACE_INPUT_UNKNOWN_FIELD");
  }
});

test("deferred main file actions keep the exact paths and an explicit bulk action", () => {
  const fetch = (operation, parameters) => buildTrelioWorkspaceActionInvocation({
    schemaVersion: 1, operation, workingDirectory: actionWorkingDirectory, parameters,
  });
  assert.deepEqual(fetch("workspace_fetch_all", {}).argumentsList, ["files", "fetch", "--all"]);
  assert.deepEqual(fetch("workspace_fetch", { filePaths: [" spaced name.pdf "] }).argumentsList,
    ["files", "fetch", "--path= spaced name.pdf "]);
  assert.throws(() => fetch("workspace_fetch", {}), { code: "TRELIO_WORKSPACE_ACTION_INVALID_INPUT" });
  assert.throws(() => fetch("workspace_fetch_all", { filePaths: ["main.pdf"] }),
    error => error.diagnosticCode === "TRELIO_WORKSPACE_INPUT_UNKNOWN_FIELD");
});
