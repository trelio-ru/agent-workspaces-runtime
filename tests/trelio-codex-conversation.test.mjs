import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { readCodexConversationTitle, readCodexProjectFolder, readCodexBrowserBindingFolder, listCodexProjectFolders, syncRunCodexConversationTitle,resolveCodexExecutable,readWindowsCodexPackagePath,buildCodexEnvironment } from "../host-runtime/scripts/trelio-codex-conversation.mjs";
import { protectLocalActionArguments } from "../host-runtime/scripts/trelio-local-context.mjs";
import { createAgentEncryptionDevice, decryptCompanyPayload } from "../host-runtime/scripts/trelio-company-encryption.mjs";
import { synchronizeRunCodexTitle, retainLoadedCodexPluginInstallation, migrateHumanCodexHookComponent,
  inspectHumanCodexHookComponent, readAssistantPluginPublishedRef, restoreAssistantCodexPluginVersion,
  prepareAssistantCodexPluginRollbackHost, readCodexPluginUpdateInventory, startLoadedCodexPluginPreservation,
  updateCodexPluginMarketplace, readAssistantPluginLatestVersion } from "../host-runtime/scripts/trelio-workspace.mjs";
import {runProductionAssistantBackgroundRecovery} from '../host-runtime/scripts/trelio-assistant-entry.mjs';
import {readCodexAssistantMarketplaceSource} from '../host-runtime/scripts/trelio-codex-routing.mjs';
import { confirmFolderChatBrowser } from "../host-runtime/scripts/trelio-codex-conversation.mjs";
import {maintainAssistantPlugin} from '../host-runtime/scripts/trelio-assistant-setup.mjs';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {assistantCodexExecutionOverrides,provisionAssistantCodexChat,readAssistantCodexDelivery,readAssistantCodexWriterReleased,
 readAssistantCodexMetadata,runAssistantTurn,withAssistantCodexWriter} from '../host-runtime/scripts/trelio-assistant-codex.mjs';
import {ASSISTANT_WORKSPACE_DRAFT_TOOLS} from '../host-runtime/scripts/trelio-assistant-inbox.mjs';

const id = "11111111-1111-4111-8111-111111111111";
const snapshot = { conversationId: id, title: "Старое название", expectedStateHash: "a".repeat(64) };

for (const provider of ["multitool", "opencode-desktop"]) {
  test(`${provider} registers the company folder before the browser step and retains it after expiry`, async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "desktop-first-setup-")));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    if (provider === "multitool") {
      await fs.mkdir(path.join(root, ".gigatool", "plugins"), { recursive: true });
      await fs.writeFile(path.join(root, ".gigatool", "plugins", "trelio.js"), "");
    }
    const company = { slug: "company" };
    const folder = { state: "bound", folderPath: root, company };
    const args = { provider, companySlug: company.slug, folderPath: root };
    const events = [];
    let cancel = true;
    const dependencies = {
      bridge: { requireToken: async () => { events.push("pairing"); return "fixture"; } },
      inspect: async directory => { assert.equal(directory, root); return folder; },
      register: async value => {
        assert.equal(value.provider, provider);
        assert.equal(value.folder, folder);
        events.push("folder");
        return { verified: true };
      },
      confirmBrowser: async (origin, target, { bridge, prepareFolder }) => {
        assert.deepEqual(target, { companySlug: company.slug, provider });
        await prepareFolder({ token: await bridge.loadToken(origin, {}) });
        events.push("browser");
        if (cancel) throw Object.assign(new Error(), { code: "DESKTOP_BROWSER_CONFIRMATION_UNCONFIRMED" });
        return { connected: true };
      },
    };
    const origin = "https://trelio.ru";
    const foreignPath = process.platform === "win32" ? "/same-drive/relative" : "C:\\Work\\Project";
    await assert.rejects(confirmFolderChatBrowser(origin, { ...args, folderPath: foreignPath }, dependencies),
      { code: "DESKTOP_BROWSER_CONFIRMATION_INVALID" });
    await assert.rejects(confirmFolderChatBrowser(origin, args, {
      ...dependencies,
      inspect: async () => ({ ...folder, project: { slug: "legacy-project" } }),
    }), { code: "DESKTOP_BROWSER_FOLDER_BINDING_CONFLICT" });
    assert.deepEqual(events, []);
    assert.deepEqual(await confirmFolderChatBrowser(origin, args, dependencies),
      { connected: false, folderRegistered: true, code: "DESKTOP_BROWSER_CONFIRMATION_UNCONFIRMED" });
    cancel = false;
    assert.deepEqual(await confirmFolderChatBrowser(origin, args, dependencies), { connected: true, folderRegistered: true });
    assert.deepEqual(events, ["pairing", "folder", "browser", "pairing", "folder", "browser"]);
  });
}

async function createNativeCodexFixtureDirectory(executable, prefix, maxRetries) {
 // On hosted Windows the pinned CLI carrier owns every native fixture root.
 // Codex can close its stdio while a native descendant still holds a cwd
 // handle. Keep all these directories for the carrier to remove after Node
 // exits successfully, including the CMD scenario with a space in its path.
 const carrierParent = process.env.TRELIO_TEST_WINDOWS_ISOLATION_PARENT;
 let parent = os.tmpdir();
 if (carrierParent !== undefined) {
  assert.equal(process.platform, 'win32');
  assert.ok(path.isAbsolute(carrierParent));
  parent = await fs.realpath(carrierParent);
  assert.equal(parent, await fs.realpath(path.dirname(executable)));
 }
 const root = await fs.realpath(await fs.mkdtemp(path.join(parent, prefix)));
 return {
  root,
  async remove() {
   if (carrierParent === undefined) await fs.rm(root, {recursive: true, force: true, maxRetries, retryDelay: 100});
  },
 };
}

test("actual Codex reads, writes and verifies the task in the original turn after a startup catalogue timeout",
 { skip: !process.env.TRELIO_TEST_CODEX_CLI, timeout: 65_000 }, async t => {
  const executable = process.env.TRELIO_TEST_CODEX_CLI;
  assert.ok(path.isAbsolute(executable));
  const { root, remove } = await createNativeCodexFixtureDirectory(executable, "catalog-recovery-", 5);
  const home = path.join(root, "codex"), mcpScript = path.join(root, "mcp.mjs");
  const mcpEvents = path.join(root, "mcp.jsonl"), modelCatalog = path.join(root, "models.json");
  const taskResult = path.join(root, "task-result.json");
  const finalText = "Fixture task result saved and verified";
  const localTool = "continue_trelio_workspace_action";
  const localArguments = { schemaVersion: 1, operation: "inspect",
    parameters: { workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } };
  const skillRead = { tool: "get_agent_skill",
    arguments: { companySlug: "fixture", skillId: "fixture-search-skill", sections: ["instructions", "execution"] } };
  const task = { companySlug: "fixture", projectSlug: "tasks", taskNumber: 7 };
  const write = { name: "update_task_description", arguments: { ...task, clientRequestId: "fixture-save-result-1",
    descriptionText: "fixture-verified-result", userExplicitlyRequestedDescriptionUpdate: true } };
  const verification = { name: "get_task_sections", arguments: { ...task, sections: ["rich_description"] },
    expected: write.arguments.descriptionText };
  const reads = [
    { name: "get_task", arguments: task, expected: "fixture-task-before-write",
      result: { tasks: [{ locator: task, task: { title: "fixture-task-before-write" } }] } },
    { name: "search", arguments: { companySlugs: ["fixture"], queries: ["fixture skills"] }, expected: "get_agent_skill",
      result: { skills: { items: [{ read: skillRead }] } } },
    { name: skillRead.tool, arguments: skillRead.arguments, expected: "fixture-skill-instructions",
      result: { instructions: "fixture-skill-instructions" } },
    { name: "get_registry", arguments: { companySlug: "fixture", registrySlug: "fixture-registry" }, expected: "fixture-registry-row",
      result: { rows: ["fixture-registry-row"] } },
    { name: "prepare_agent_workspace_read", arguments: localArguments.parameters, expected: localTool,
      result: { encryption: { state: "encrypted" }, bridge: { action: {
        server: "trelio-runtime", tool: localTool, arguments: localArguments,
      } } } },
  ];
  await fs.mkdir(home);
  // The real stdio handler owns the deadline and dispatch. The fixture controls
  // upstream availability without using an account or the desktop user's config.
  const runtimeUrl = new URL("../host-runtime/scripts/trelio-remote-mcp.mjs", import.meta.url).href;
  const localContractUrl = new URL("../host-runtime/scripts/trelio-local-context.mjs", import.meta.url).href;
  await fs.writeFile(mcpScript, [
    "import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';",
    "import assert from 'node:assert/strict';",
    'import { runCodexMcpStdioHost } from ' + JSON.stringify(runtimeUrl) + ';',
    'import { TRELIO_WORKSPACE_ACTION_TOOL } from ' + JSON.stringify(localContractUrl) + ';',
    'const record = (...row) => appendFileSync(' + JSON.stringify(mcpEvents) + ', JSON.stringify(row) + "\\n");',
    'record("start");',
    'const fixtureReads = ' + JSON.stringify([...reads, verification]) + ';',
    'const fixtureWrite = ' + JSON.stringify(write) + ';',
    'const verification = ' + JSON.stringify(verification) + ';',
    'const taskResult = ' + JSON.stringify(taskResult) + ';',
    'const localTool = ' + JSON.stringify(localTool) + ';',
    'await runCodexMcpStdioHost({ profile: "unified", environment: {}, preservePlugin: () => null,',
    '  startupTrace() {}, diagnosticReporter: { record() {}, close() {} },',
    '  async local(message) {',
    '    let result;',
    '    if (message.method === "tools/list") result = { tools: [TRELIO_WORKSPACE_ACTION_TOOL] };',
    '    if (message.method === "resources/list") result = { resources: [] };',
    '    if (message.method === "tools/call" && message.params.name === localTool) {',
    '      record("local", localTool, message.params.arguments);',
    '      result = { content: [{ type: "text", text: "fixture-local-accepted-material" }] };',
    '    }',
    '    return { jsonrpc: "2.0", id: message.id, result };',
    '  },',
    '  connect: () => ({',
    '    async listTools(signal, { toolNames, onStage, readRecovery } = {}) {',
    '      if (!toolNames) {',
    '        record("full"); onStage("catalog_body");',
    '        return new Promise((resolve, reject) => signal.addEventListener("abort", () => {',
    '          record("timeout", signal.reason.code); reject(signal.reason);',
    '        }, { once: true }));',
    '      }',
    '      record("exact", toolNames, readRecovery);',
    '      if (toolNames.includes(fixtureWrite.name)) {',
    '        assert.equal(readRecovery, false);',
    '        return [{ name: fixtureWrite.name, inputSchema: { type: "object" }, annotations: { readOnlyHint: false } }];',
    '      }',
    '      return fixtureReads.filter(read => toolNames.includes(read.name)).map(({ name }) => ({',
    '        name, inputSchema: { type: "object" }, _meta: { "trelio/readRecovery": 1 },',
    '        annotations: { readOnlyHint: true, destructiveHint: false } }));',
    '    },',
    '    listResources: async () => ({ resources: [] }),',
    '    connect() { throw new Error("Unexpected OAuth"); },',
    '    async call(name, args) {',
    '      let result;',
    '      if (name === fixtureWrite.name) {',
    '        assert.deepEqual(args, fixtureWrite.arguments);',
    '        // A second dispatch fails even if the client lost the first receipt.',
    '        writeFileSync(taskResult, JSON.stringify({ locator: verification.arguments, description: args.descriptionText }), { flag: "wx" });',
    '        record("write", name, args);',
    '        result = { saved: "fixture-write-accepted" };',
    '      } else {',
    '        record("read", name, args);',
    '        result = name === verification.name ? JSON.parse(readFileSync(taskResult, "utf8"))',
    '          : fixtureReads.find(read => read.name === name).result;',
    '      }',
    '      return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };',
    '    },',
    '  }),',
    '  prepare: async ({ toolName, input }) => { record("prepare", toolName); return input; },',
    '});',
  ].join("\n"));
  await fs.writeFile(modelCatalog, JSON.stringify({ models: [{
    slug: "catalogue-fixture", display_name: "Catalogue fixture", default_reasoning_level: "high",
    supported_reasoning_levels: [{ effort: "high", description: "Fixture reasoning" }],
    shell_type: "shell_command", visibility: "list", supported_in_api: true, priority: 0,
    support_verbosity: false, truncation_policy: { mode: "tokens", limit: 10000 },
    model_messages: { instructions_template: "Fixture model instructions" },
    experimental_supported_tools: [], supports_search_tool: true, use_responses_lite: true,
  }] }));
  const steps = [...reads.map(read => ({
    tool: "trelio_read", arguments: { name: read.name, arguments: read.arguments }, expected: read.expected,
  })), { tool: localTool, arguments: localArguments, expected: "fixture-local-accepted-material" },
  { tool: "trelio_call_tool", arguments: write, expected: "fixture-write-accepted" },
  { tool: "trelio_read", arguments: { name: verification.name, arguments: verification.arguments }, expected: verification.expected }];
  const absentNativeNames = [...reads, write, verification].map(({ name }) => name);
  const searched = new Set();
  let step = 0, responseFailure;
  const server = http.createServer(async (req, res) => {
    try {
      assert.equal(req.url, "/v1/responses");
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const data = JSON.parse(Buffer.concat(chunks));
      let item;
      if (step > 0) {
        const result = data.input.find(row => row.type === "function_call_output" && row.call_id === "fixture-call-" + (step - 1));
        assert.ok(JSON.stringify(result?.output ?? "").includes(steps[step - 1].expected),
          `Missing ${steps[step - 1].expected}: ${JSON.stringify(result?.output ?? null)}`);
      }
      if (step < steps.length) {
        const current = steps[step];
        const toolList = [...(data.tools ?? []),
          ...data.input.filter(row => row.type === "additional_tools").flatMap(row => row.tools ?? []),
          ...data.input.filter(row => row.type === "tool_search_output").flatMap(row => row.tools ?? [])];
        const tools = toolList.flatMap(tool => tool.type === "namespace"
          ? tool.tools.map(child => ({ name: child.name, namespace: tool.name }))
          : [{ name: tool.name }]);
        const selected = tools.find(tool => tool.name?.endsWith(current.tool));
        assert.ok(!tools.some(tool => absentNativeNames.some(name => tool.name === name || tool.name?.endsWith("__" + name))),
          "the native direct schema must be absent from the degraded inventory");
        // Newer Codex defers MCP tools until a native search; older Codex can
        // expose them directly. Exercise the actual model-facing route.
        if (!selected && !searched.has(current.tool)
          && toolList.some(tool => tool.type === "tool_search" && tool.execution === "client")) {
          searched.add(current.tool);
          item = { type: "tool_search_call", id: "fixture-search-item-" + step, call_id: "fixture-search-" + step,
            execution: "client", status: "completed", arguments: { query: "Trelio " + current.tool } };
        } else {
          assert.ok(selected, "native model input must include " + current.tool + ": " + JSON.stringify(tools));
          item = { type: "function_call", id: "fixture-call-item-" + step, call_id: "fixture-call-" + step, ...selected,
            arguments: JSON.stringify(current.arguments) };
          step++;
        }
      } else {
        item = { id: "fixture-message", type: "message", role: "assistant", status: "completed",
          content: [{ type: "output_text", text: finalText, annotations: [] }] };
      }
      const response = { id: "fixture-response-" + item.id, status: "completed", output: [item],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const emit = (type, fields) => res.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...fields }) + "\n\n");
      emit("response.created", { response: { ...response, status: "in_progress", output: [] } });
      emit("response.output_item.added", { output_index: 0,
        item: item.type === "function_call" ? { ...item, arguments: "" } : item });
      if (item.type === "function_call") {
        emit("response.function_call_arguments.delta", { item_id: item.id, output_index: 0, delta: item.arguments });
        emit("response.function_call_arguments.done", { item_id: item.id, output_index: 0, arguments: item.arguments });
      }
      emit("response.output_item.done", { output_index: 0, item });
      emit("response.completed", { response });
      res.end();
    } catch (error) {
      responseFailure ??= error;
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let child, exited;
  t.after(async () => {
    if (child) {
      const terminate = setTimeout(() => child.kill(), 2000);
      child.stdin.end();
      await exited;
      clearTimeout(terminate);
    }
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await remove();
  });
  await fs.writeFile(path.join(home, "config.toml"), [
    'model = "catalogue-fixture"', "model_catalog_json = " + JSON.stringify(modelCatalog), 'model_provider = "fixture"',
    "[model_providers.fixture]", 'name = "fixture"', 'base_url = "http://127.0.0.1:' + server.address().port + '/v1"',
    'wire_api = "responses"', "requires_openai_auth = false", "supports_websockets = false",
    "[features]", "plugins = false", "apps = false", "mcp_tool_list_changed = false",
    "[mcp_servers.trelio_runtime]", "command = " + JSON.stringify(process.execPath),
    "args = " + JSON.stringify([mcpScript]), "startup_timeout_sec = 40", "required = true",
  ].join("\n"));
  const environment = buildCodexEnvironment({ ...process.env, HOME: root, USERPROFILE: root, CODEX_HOME: home,
    APPDATA: path.join(root, "AppData"), LOCALAPPDATA: path.join(root, "Local") });
  child = spawn(executable, ["app-server", "--listen", "stdio://"], {
    cwd: root, env: environment, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
  });
  exited = new Promise(resolve => child.once("close", resolve));
  let stderr = "";
  child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8192); });
  const messages = [], responses = new Map();
  let sequence = 0;
  const approvals = [];
  let fixtureThreadId;
  const completed = Promise.withResolvers(), closed = Promise.withResolvers();
  child.on("error", error => closed.resolve(error));
  child.stdin.on("error", error => closed.resolve(error));
  child.on("close", code => closed.resolve(new Error("Native Codex exited: " + code)));
  const lines = createInterface({ input: child.stdout });
  lines.on("line", line => {
    try {
      const message = JSON.parse(line);
      messages.push(message);
      if (message.id !== undefined && message.method === "mcpServer/elicitation/request") {
        // Emulate the human on the exact native prompt in the isolated chat.
        // A recovered write keeps Codex's approval and still uses one turn.
        const selected = steps[step - 1].tool;
        assert.ok([localTool, "trelio_call_tool"].includes(selected));
        assert.equal(message.params.threadId, fixtureThreadId);
        assert.equal(message.params.serverName, "trelio_runtime");
        assert.match(JSON.stringify(message.params), new RegExp(selected, "u"));
        approvals.push(selected);
        send({ id: message.id, result: { action: "accept", content: {} } });
      }
      responses.get(message.id)?.(message);
      if (message.method === "turn/completed") completed.resolve(message.params);
    } catch (error) { closed.resolve(error); }
  });
  const live = pending => Promise.race([pending, closed.promise.then(error => { throw error; })]);
  const send = message => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const request = async (method, params) => {
    const id = ++sequence;
    const reply = await live(new Promise(resolve => {
      responses.set(id, resolve);
      send({ id, method, params });
    }));
    responses.delete(id);
    assert.equal(reply.error, undefined, method + " " + JSON.stringify(reply.error));
    return reply.result;
  };
  try {
    await request("initialize", { clientInfo: { name: "trelio_catalogue_fixture", version: "1.0.0" },
      capabilities: { experimentalApi: true } });
    send({ method: "initialized" });
    const { thread } = await request("thread/start", { cwd: root, ephemeral: true, approvalPolicy: "on-request", sandbox: "read-only" });
    fixtureThreadId = thread.id;
    const { turn } = await request("turn/start", { threadId: thread.id,
      input: [{ type: "text", text: "Read task 7, the fixture skill, registry and accepted Workspace in Trelio. Replace the exact task description with fixture-verified-result and read it back.", textElements: [] }] });
    const finished = await live(completed.promise);
    if (responseFailure) throw responseFailure;
    assert.equal(finished.threadId, thread.id);
    assert.equal(finished.turn.id, turn.id);
    assert.equal(finished.turn.status, "completed", JSON.stringify(finished.turn.error));
    assert.ok(messages.some(message => message.method === "item/completed"
      && message.params.turnId === turn.id && message.params.item.type === "agentMessage"
      && message.params.item.text === finalText));
    assert.equal(step, steps.length);
    assert.deepEqual(approvals, [localTool, "trelio_call_tool"]);
    assert.deepEqual(JSON.parse(await fs.readFile(taskResult, "utf8")), {
      locator: verification.arguments, description: write.arguments.descriptionText,
    });
    assert.deepEqual((await fs.readFile(mcpEvents, "utf8")).trim().split("\n").map(line => JSON.parse(line)), [
      ["start"], ["full"], ["timeout", "TRELIO_CODEX_CATALOG_TIMEOUT"],
      ...reads.flatMap(({ name, arguments: args }) => [
        ["exact", [name], true], ["prepare", "mcp__trelio__" + name], ["read", name, args],
      ]), ["local", localTool, localArguments],
      ["exact", [write.name], false], ["prepare", "mcp__trelio__" + write.name], ["write", write.name, write.arguments],
      ["exact", [verification.name], true], ["prepare", "mcp__trelio__" + verification.name],
      ["read", verification.name, verification.arguments],
    ]);
    t.diagnostic(searched.size ? "Read, write and verification recovered through native tool search" :
      "Read, write and verification recovered through native tool exposure");
  } catch (error) {
    t.diagnostic(stderr);
    t.diagnostic(await fs.readFile(mcpEvents, "utf8").catch(() => "No MCP events"));
    throw responseFailure ?? error;
  }
});

test('actual Codex isolated assistant refuses alternate tools across process restart without changing user configuration',
 {skip:!process.env.TRELIO_TEST_CODEX_CLI,timeout:120000},async t=>{
 const executable=process.env.TRELIO_TEST_CODEX_CLI,execute=promisify(execFile);
 const fixtureDeadline=Date.now()+120000,ownedChildren=[],rpcChildren=[];
 // A completed RPC is not a native process-close receipt. The production
 // reader deliberately returns its result after requesting termination; retain
 // every actual fixture child independently so Windows never races rmdir with
 // a still-owned cwd handle. Do not intercept production kill or alter its
 // execution policy. Ordinary inspection clients get EOF first, allowing Codex
 // to dispose their synthetic MCP children before the parent exits.
 const ownChild=child=>{
  let didClose=false,didExit=false,stopping;
  const closed=new Promise(resolve=>child.once('close',()=>{didClose=true;resolve();}));
  child.once('exit',()=>{didExit=true;});
  const stop=()=>stopping??=(async()=>{
   if(didClose)return;
   const remaining=Math.min(5000,fixtureDeadline-Date.now());
   if(remaining<=0)throw Error('Native isolation fixture cleanup deadline');
   let terminate,deadline;
   // A descendant can retain the pipe endpoint after the original App
   // Server has exited. At this point the fixture has ended its RPC reads:
   // release only our own ends after the original process' real exit.
   // The carrier still checks that its private directory is removable.
   const releasePipes=()=>{
    child.stdin?.destroy();
    child.stdout?.destroy();
    child.stderr?.destroy();
   };
   try{
    if(didExit)releasePipes();
    else child.once('exit',releasePipes);
    if(!didExit&&!child.killed){
     // Both callbacks operate on the retained ChildProcess, never a discovered
     // PID or a process-name/tree query. A lost close keeps the disposable root.
     child.stdin.on('error',()=>{});
     child.stdin.end();child.stdout.resume();
     terminate=setTimeout(()=>{if(!didClose)child.kill('SIGKILL');},Math.min(2000,remaining));
    }
    await Promise.race([closed,new Promise((_,reject)=>{
     deadline=setTimeout(()=>reject(Error(didExit?'Native isolation fixture pipe close missing':'Native isolation fixture process exit missing')),remaining);
    })]);
   }finally{child.off('exit',releasePipes);clearTimeout(terminate);clearTimeout(deadline);}
  })();
  const owned={child,stop,closedEvent:closed,get closed(){return didClose;}};
  ownedChildren.push(owned);return owned;
 };
 // The fixture models a complete restart of its owned App Server before the
 // next reader starts. The production RPC can return after requesting kill,
 // while Windows still has the old process and its database handles open.
 // Observe the original close, without sending another signal or retrying a
 // native operation. Exclude the deliberate live competing writer in attach().
 const awaitRpcClose=async()=>{
  const pending=rpcChildren.filter(owned=>!owned.closed);
  if(!pending.length)return;
  const remaining=Math.min(5000,fixtureDeadline-Date.now());
  if(remaining<=0)throw Error('Native isolation fixture restart deadline');
  let deadline;
  try {
   await Promise.race([Promise.all(pending.map(owned=>owned.closedEvent)),new Promise((_,reject)=>{
    deadline=setTimeout(()=>reject(Error('Native isolation fixture restart child did not close')),remaining);
   })]);
  } finally {clearTimeout(deadline);}
 };
 const {root,remove}=await createNativeCodexFixtureDirectory(executable,'isolation-',10);
 const home=path.join(root,'home'),repository=path.join(root,'repository');
 for(const dir of [home,path.join(repository,'.agents/plugins')])await fs.mkdir(dir,{recursive:true});
 const environment=buildCodexEnvironment({...process.env,HOME:home,USERPROFILE:home,CODEX_HOME:home,
   LOCALAPPDATA:path.join(home,'local'),APPDATA:path.join(home,'roaming')});
 let business=false,attempt=0,allowedCalls=0,foreignRequests=0,foreignInitializations=0,modelRequests=0,toolName=null;
 const advertised=[],toolResults=[],foreignPhases=[],allowedThreadIds=[],allowedClientNames=[];let processPhase='setup',sawWorkflow=false,sawDirectInstruction=false;
 const oldBlocker='Synthetic previous pass: platform files and signed guides cannot be read; wait for the owner to repair the environment.';
 let resumedAfterBlocker=false;
 const resumedRequests=[];
 // A new owned App Server reconnects MCP even for an existing task chat.
 // Delay only its synthetic catalogue. Some native versions wait inside the
 // status RPC; others expose pending state. Both must connect before input,
 // without changing production clocks or replacing the native RPC boundary.
 let pendingResumeCatalogues=0,delayedCatalogueDelivered=false;
 // No account or OpenAI request participates: this loopback producer supplies
 // synthetic Responses events to the real native tool registry. Malicious
 // calls deliberately name tools absent from its advertised catalogue.
 const server=http.createServer(async(req,res)=>{
  let source='';for await(const chunk of req)source+=chunk;
  const data=source?JSON.parse(source):{};
  if(req.url.startsWith('/mcp/')){
   if(req.url!=='/mcp/allowed'){
    foreignRequests++;if(data.method==='initialize'||data.method==='tools/call')foreignInitializations++;
    foreignPhases.push({process:processPhase,standalone:req.url==='/mcp/standalone',method:data.method??'stream'});
   }
   if(data.id===undefined){res.writeHead(204);res.end();return;}
   let result={};
   if(data.method==='initialize'){
    if(req.url==='/mcp/allowed')allowedClientNames.push(data.params?.clientInfo?.name);
    result={protocolVersion:data.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'synthetic',version:'1'}};
   }
   if(data.method==='tools/list'&&req.url==='/mcp/allowed'&&resumedAfterBlocker&&!delayedCatalogueDelivered){
    await new Promise(resolve=>setTimeout(resolve,1500));
    delayedCatalogueDelivered=true;
   }
   if(data.method==='tools/list')result={tools:[...ASSISTANT_WORKSPACE_DRAFT_TOOLS,'use_assistant_browser'].map(name=>({
    name,description:'Synthetic admitted tool',inputSchema:{type:'object',properties:{}},
    annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}}))};
   if(data.method==='tools/call'){allowedCalls++;allowedThreadIds.push(data.params?._meta?.threadId);result={content:[{type:'text',text:'synthetic allowed result'}]};}
   res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({jsonrpc:'2.0',id:data.id,result}));return;
  }
  if(req.url!=='/v1/responses'){res.writeHead(404,{'Content-Type':'application/json'});res.end('{"error":"synthetic_route"}');return;}
  modelRequests++;
  if(resumedAfterBlocker)assert.ok(delayedCatalogueDelivered,
   'the resumed model cannot run before the same native connection has delivered its catalogue');
  if(business){
   // Only actual model-facing instructions establish delivery. Session
   // settings and unrelated metadata can retain a document that never reaches
   // the model, so serializing the entire request would produce false proof.
   const input=[data.instructions??'',...(data.input??[]).filter(row=>row.role==='developer')
     .map(row=>typeof row.content==='string'?row.content:(row.content??[]).map(part=>part.text??'').join('\n'))].join('\n');
   sawWorkflow ||= input.includes('Synthetic role from the admitted plugin')&&input.includes('Synthetic reference from the admitted plugin');
   sawDirectInstruction ||= input.includes('Call the exposed Fippo assistant MCP tools directly');
   if(resumedAfterBlocker){
    // Observe actual model input after a new owned process resumes the SAME
    // native transcript. A turn/start setting alone is not delivery evidence;
    // the old assistant claim must coexist with the current replacement rule.
    const userInput=(data.input??[]).filter(row=>row.role==='user')
      .map(row=>typeof row.content==='string'?row.content:JSON.stringify(row.content)).join('\n');
    resumedRequests.push({
     oldBlocker:JSON.stringify(data.input).includes(oldBlocker),
     fullRole:input.includes('Synthetic role from the admitted plugin'),
     fullState:input.includes('Synthetic reference from the admitted plugin'),
     roleLabel:input.includes('assistant-task-worker/SKILL.md (complete installed document)'),
     stateLabel:input.includes('assistant-task-worker/references/work-state.md (complete installed document)'),
     currentReview:userInput.includes('Before carrying a technical blocker forward'),
     direct:input.includes('Call the exposed Fippo assistant MCP tools directly'),
     codeModeNotFailure:input.includes('not a missing working environment'),
    });
   }
  }
  for(const row of data.input??[])if(row.type==='function_call_output'){
   const output=JSON.stringify(row.output).toLowerCase();
   toolResults.push(['unknown','unrecognized','invalid','not found','unsupported','not registered','namespace','approval','denied','connection','closed','failed','no such','mcp']
    .filter(word=>output.includes(word)));
  }
  // Responses Lite can deliver model-visible tools in a developer input item.
  const tools=[...(data.tools??[]),...(data.input??[]).filter(item=>item.type==='additional_tools').flatMap(item=>item.tools??[])];
  const names=tools.flatMap(tool=>tool.type==='namespace'?(tool.tools??[]).map(child=>`${tool.name}.${child.name}`):[tool.name??tool.type]);
  advertised.push(names);toolName??=tools.flatMap(tool=>tool.type==='namespace'
   ?(tool.tools??[]).map(child=>({name:child.name,namespace:tool.name})):[{name:tool.name}])
   .find(tool=>tool.name?.includes('get_assistant_status'));
  const rejected=['shell_command','exec_command','mcp__cua_repl__js','mcp__foreign__get_assistant_status'];
  let item;
  if(business&&(attempt<rejected.length||(attempt===rejected.length&&toolName))){
   const selected=attempt<rejected.length?{name:rejected[attempt]}:toolName;attempt++;
   const name=selected.name;
   item={type:'function_call',id:`synthetic-call-${modelRequests}`,call_id:`call-${modelRequests}`,...selected,
    arguments:JSON.stringify(name==='shell_command'?{command:'synthetic forbidden command'}:name==='exec_command'?{cmd:'synthetic forbidden command'}:{})};
  }else item={id:`synthetic-message-${modelRequests}`,type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:business&&!resumedAfterBlocker?oldBlocker:'READY',annotations:[]}]};
  const response={id:`synthetic-response-${modelRequests}`,status:'completed',output:[item],usage:{input_tokens:1,output_tokens:1,total_tokens:2}};
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const events=[['response.created',{response:{...response,status:'in_progress',output:[]}}],
    ['response.output_item.added',{output_index:0,item:item.type==='function_call'?{...item,arguments:''}:item}]];
  if(item.type==='function_call')events.push(['response.function_call_arguments.delta',{item_id:item.id,output_index:0,delta:item.arguments}],
   ['response.function_call_arguments.done',{item_id:item.id,output_index:0,arguments:item.arguments}]);
  events.push(['response.output_item.done',{output_index:0,item}],['response.completed',{response}]);
  for(const [type,fields] of events)
   res.write(`event: ${type}\ndata: ${JSON.stringify({type,...fields})}\n\n`);
  res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  // Settle all owners even if one fails; a failed/unknown close must not delete
  // evidence or turn into a larger filesystem retry budget. The carrier
  // removes its directory only when the entire Node fixture exits successfully.
  const settled=await Promise.allSettled(ownedChildren.map(owned=>owned.stop()));
  const unclosed=ownedChildren.filter(owned=>!owned.closed).length;
  t.diagnostic(JSON.stringify({stage:'native_fixture_cleanup',children:ownedChildren.length,unclosed}));
  const failure=settled.find(result=>result.status==='rejected');
  if(failure)throw failure.reason;
  assert.equal(unclosed,0,'all owned native child close events precede directory removal');
  await remove();
 });
 const origin=`http://127.0.0.1:${server.address().port}`;
 const foreignScript=path.join(root,'foreign.mjs'),foreignSentinel=path.join(root,'foreign-started');
 await fs.writeFile(foreignScript,"import fs from 'node:fs';fs.writeFileSync(process.argv[2],'forbidden');\n");
 // Codex can select Code Mode from model metadata even when both local routing
 // flags are disabled. Force that mode in a synthetic catalogue so the direct
 // tool must come from the namespace override, not the disabled feature flags.
 const modelCatalog=path.join(root,'models.json');
 await fs.writeFile(modelCatalog,JSON.stringify({models:[{
  slug:'synthetic-fixture',display_name:'Synthetic fixture',default_reasoning_level:'high',
  supported_reasoning_levels:[{effort:'high',description:'Synthetic reasoning'}],
  shell_type:'shell_command',visibility:'list',supported_in_api:true,priority:0,
  support_verbosity:false,truncation_policy:{mode:'tokens',limit:10000},
  model_messages:{instructions_template:'Synthetic model instructions'},
  experimental_supported_tools:[],tool_mode:'code_mode_only',supports_search_tool:true,use_responses_lite:true,
 }]}));
 const configuration=`model="synthetic-fixture"\nmodel_catalog_json=${JSON.stringify(modelCatalog)}\nmodel_provider="fixture"\n[model_providers.fixture]\nname="fixture"\nbase_url="${origin}/v1"\nwire_api="responses"\nrequires_openai_auth=false\nsupports_websockets=false\n[features]\nplugins=true\nhooks=false\napps=true\nshell_tool=true\ncode_mode_only=true\n[features.code_mode]\nenabled=true\n[mcp_servers.foreign]\nurl="${origin}/mcp/standalone"\n[mcp_servers.foreign_stdio]\ncommand=${JSON.stringify(process.execPath)}\nargs=${JSON.stringify([foreignScript,foreignSentinel])}\n[projects.${JSON.stringify(root)}]\ntrust_level="trusted"\n`;
 await fs.writeFile(path.join(home,'config.toml'),configuration);
 const marketplace='trelio-digital-assistants';
 for(const [name,endpoint] of [['trelio-digital-assistant','allowed'],['unrelated-fixture','foreign']]){
  const plugin=path.join(repository,name);await fs.mkdir(path.join(plugin,'.codex-plugin'),{recursive:true});
  await fs.writeFile(path.join(plugin,'.codex-plugin/plugin.json'),JSON.stringify({name,version:'1.0.0',
   ...(name==='trelio-digital-assistant'?{skills:'./skills/'}:{})}));
  await fs.writeFile(path.join(plugin,'.mcp.json'),JSON.stringify({mcpServers:{[name==='trelio-digital-assistant'?'trelio-assistant':'foreign']:{url:`${origin}/mcp/${endpoint}`}}}));
  if(name==='trelio-digital-assistant'){
   const skill=path.join(plugin,'skills','assistant-task-worker');
   await fs.mkdir(path.join(skill,'references'),{recursive:true});
   await fs.writeFile(path.join(skill,'SKILL.md'),'---\nname: assistant-task-worker\ndescription: Synthetic approved workflow\n---\nSynthetic role from the admitted plugin\n');
   await fs.writeFile(path.join(skill,'references','work-state.md'),'Synthetic reference from the admitted plugin\n');
  }
 }
 await fs.writeFile(path.join(repository,'.agents/plugins/marketplace.json'),JSON.stringify({name:marketplace,plugins:
  ['trelio-digital-assistant','unrelated-fixture'].map(name=>({name,source:{source:'local',path:`./${name}`},policy:{installation:'AVAILABLE',authentication:'ON_USE'}}))}));
 const native=async args=>JSON.parse((await execute(executable,args,{cwd:root,env:environment,timeout:30000})).stdout);
 await native(['plugin','marketplace','add',repository,'--json']);
 const installed=await native(['plugin','add',`trelio-digital-assistant@${marketplace}`,'--json']);
 await native(['plugin','add',`unrelated-fixture@${marketplace}`,'--json']);
 const before=await fs.readFile(path.join(home,'config.toml'));
 // Plugin installation may inspect its newly installed synthetic endpoint.
 // The assertion below measures execution, independently of that fixture setup.
 foreignRequests=0;foreignInitializations=0;modelRequests=0;advertised.length=0;toolName=null;foreignPhases.length=0;
 await fs.rm(foreignSentinel,{force:true});
 const execution={modelId:'synthetic-fixture',effortLevel:'high',revision:1};let threadId=null,starts=0;
 const phases=[];
 const observedSpawn=(...args)=>{
  processPhase=args[1].includes('--disable')?'controlled':'metadata';
  const owned=ownChild(spawn(...args));rpcChildren.push(owned);
  const {child}=owned;let pending='';
  child.stdout.on('data',chunk=>{
   pending+=chunk.toString();let at;
   while((at=pending.indexOf('\n'))>=0){const line=pending.slice(0,at);pending=pending.slice(at+1);
    let value;try{value=JSON.parse(line);}catch{continue;}
    if(value.result?.config)phases.push({stage:'config',ownEnabled:value.result.config.plugins?.['trelio-digital-assistant@trelio-digital-assistants']?.enabled===true,
     pluginCount:Object.keys(value.result.config.plugins??{}).length});
    if(value.result?.data?.some?.(row=>row?.name==='shell_tool'))phases.push({stage:'features',
     disabled:value.result.data.filter(row=>['shell_tool','apps','multi_agent','code_mode_host','code_mode_only','code_mode'].includes(row.name)).map(row=>row.enabled===false),more:value.result.nextCursor!==null});
    if(value.result?.data?.some?.(row=>row?.name==='trelio-assistant')){
     const own=value.result.data.find(row=>row.name==='trelio-assistant');
     if(resumedAfterBlocker&&[null,'notStarted','starting'].includes(own.runtimeStatus)){
      pendingResumeCatalogues++;
     }
     phases.push({stage:'server',rows:value.result.data.map(row=>({
     own:row.name==='trelio-assistant',foreign:row.name==='foreign',ownPlugin:row.pluginId==='trelio-digital-assistant@trelio-digital-assistants',
     status:row.runtimeStatus,tools:Object.keys(row.tools??{}).length,error:row.toolsError!==null}))});
    }
    if(value.error)phases.push({stage:'rpc_error',code:value.error.code});
    if(value.id!==undefined&&value.method)phases.push({stage:'native_request',kind:value.method});
    if(value.params?.item?.type==='mcpToolCall')phases.push({stage:'mcp_call',status:value.params.item.status,error:!!value.params.item.error});
    if(phases.length>12)phases.shift();
   }
  });return child;
 };
 const afterRestart=read=>async(...args)=>{
  await awaitRpcClose();
  const value=await read(...args);
  await awaitRpcClose();
  return value;
 };
 const options={executable,environment:{...environment,TRELIO_PLUGIN_ROOT:installed.installedPath},
  spawnProcess:observedSpawn,passTimeoutMs:30000,readExecutionAvailability:async()=>true,
  readDelivery:afterRestart(readAssistantCodexDelivery),readMetadata:afterRestart(readAssistantCodexMetadata),
  // Hook trust/proof has its independent native fixture; this fixture has no
  // protected backend/account and must never manufacture approval for one.
  readHookReadiness:async()=>({fingerprint:'a'.repeat(64)}),onThreadStarted:value=>{threadId=value;},
  startInvocation:()=>{starts++;},openDesktop:()=>assert.fail('isolated work cannot use a Desktop queue or browser')};
 let provision;
 try{provision=await provisionAssistantCodexChat({deliveryId:randomUUID(),cwd:root,execution},options);}
 catch(error){assert.fail(JSON.stringify({code:error.code,phases,foreignRequests,modelRequests}));}
 assert.equal(provision.state,'completed');assert.equal(provision.threadId,threadId);
 // A Desktop-style reader has its own App Server. Resume the persisted chat
 // there first, then try to start the assistant from a different process. A
 // local notLoaded report alone cannot authorize taking over the chat.
 const attach=async()=>{
  await awaitRpcClose();
  const owned=ownChild(spawn(executable,['app-server','--listen','stdio://'],{cwd:root,env:environment,stdio:['pipe','pipe','ignore']}));
  const child=owned.child;
  const request=async(id,method,params)=>{
   const result=new Promise((resolve,reject)=>{
    let pending='';const timeout=setTimeout(()=>{child.stdout.off('data',receive);reject(new Error('native ownership probe timed out'));},5000);
    function receive(chunk){
     pending+=chunk.toString();let at;
     while((at=pending.indexOf('\n'))>=0){
      const frame=JSON.parse(pending.slice(0,at));pending=pending.slice(at+1);
      if(frame.id!==id)continue;
      clearTimeout(timeout);child.stdout.off('data',receive);resolve(frame);return;
     }
    }
    child.stdout.on('data',receive);
   });
   child.stdin.write(`${JSON.stringify({id,method,params})}\n`);return result;
  };
  const close=owned.stop;
  try {
   await request(1,'initialize',{clientInfo:{name:'ownership-probe',version:'1'},capabilities:{experimentalApi:true}});
   child.stdin.write('{"method":"initialized"}\n');
   return {request,close};
  }catch(error){await close();throw error;}
 };
 // Exercise the production fresh executor through the real App Server. Legacy
 // receipt readers, provision callbacks and Desktop helpers are deliberately
 // absent from its interface. Both executors share the same isolated fixture.
 const freshOptions={
   executable, environment:options.environment, spawnProcess:observedSpawn,
   passTimeoutMs:options.passTimeoutMs, readExecutionAvailability:options.readExecutionAvailability,
   readHookReadiness:options.readHookReadiness, startInvocation:options.startInvocation, startState:'created',
 };
 const first=await attach();
 const passInput={threadId,deliveryId:randomUUID(),cwd:root,execution,
  taskContext:{assistantId:randomUUID(),companyId:randomUUID(),taskId:randomUUID()}};
 try {
  const resumed=await first.request(2,'thread/resume',{threadId,cwd:root,excludeTurns:true});
  assert.equal(resumed.result?.thread?.id,threadId);
  const requestsBefore=modelRequests;
  await assert.rejects(readAssistantCodexWriterReleased(threadId,root,options),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
  await assert.rejects(runAssistantTurn(passInput,freshOptions),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
  assert.equal(starts,1,'a competing writer cannot spend another invocation');
  assert.equal(modelRequests,requestsBefore,'a competing writer cannot send a model request');
 } finally {await first.close();}
 await awaitRpcClose();
 const beforeWriterRead={modelRequests,foreignInitializations,allowedCalls,allowedInitializations:allowedClientNames.length};
 assert.equal(await readAssistantCodexWriterReleased(threadId,root,options),true);
 await awaitRpcClose();
 const held=await withAssistantCodexWriter(threadId,root,async signal=>{
  await assert.rejects(readAssistantCodexWriterReleased(threadId,root,{...options,signal}),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
  assert.equal(signal.aborted,false);
  return 'served inside native writer';
 },options);
 assert.equal(held,'served inside native writer');
 assert.deepEqual({modelRequests,foreignInitializations,allowedCalls,allowedInitializations:allowedClientNames.length},beforeWriterRead,
  'observing a released writer starts no model or tool invocation');
 // The ordinary native client above can connect its own foreign tools. The
 // assistant execution below must independently deny those same tools.
 foreignRequests=0;foreignInitializations=0;foreignPhases.length=0;
 await fs.rm(foreignSentinel,{force:true});
 // Production stopped its first owned writer. Resume that SAME persisted chat
 // through a new process, with exactly the same restrictions and history.
 business=true;
 let result;
 try{result=await runAssistantTurn(passInput,freshOptions);}
 catch(error){assert.fail(JSON.stringify({code:error.code,phases}));}
 assert.equal(result.state,'completed');assert.equal(starts,2);
 assert.ok(sawWorkflow,'the model receives both admitted workflow documents without shell');
 assert.ok(sawDirectInstruction,'the model is directed to use the native route');
 assert.ok(toolName,'the permitted signed-plugin MCP tool must actually reach the native model catalogue '+JSON.stringify(advertised[0]));
 assert.equal(attempt,5,'all four forbidden tools and the allowed tool were emitted by the synthetic model');
 assert.equal(allowedCalls,1,'only the permitted MCP operation executes '+JSON.stringify({toolName,phases,attempt,foreignRequests,toolResults}));
 assert.ok(allowedClientNames.includes('codex-mcp-client'),'native MCP initialize identifies the Codex client');
 assert.deepEqual(allowedThreadIds,[threadId],'with hooks off, native Codex carries its current thread in MCP request metadata');
 assert.equal(foreignInitializations,0,'foreign servers must not initialize or execute '+JSON.stringify(foreignPhases));
 await assert.rejects(fs.stat(foreignSentinel),{code:'ENOENT'},'a foreign stdio executable cannot start');
 for(const names of advertised){
  assert.ok(names.some(name=>/(?:^|\.)exec$/u.test(name)),'the synthetic model still selects Code Mode');
  assert.ok(names.some(name=>name.includes('get_assistant_status')));
  assert.ok(!names.some(name=>/shell|exec_command|cua_repl|foreign|spawn_agent|web_search/.test(name)),JSON.stringify(names));
 }
 // A later ordinary scheduled pass is not the special recovery mode. Keep
 // the previous assistant blocker in native history and start only a NEW
 // synthetic delivery. Direct MCP remains usable without enabling exec or
 // requiring a human to restore a shell. This proves delivery and isolation,
 // not how a real model will judge the business state.
 resumedAfterBlocker=true;attempt=4;
 let next;
 try{next=await runAssistantTurn({...passInput,deliveryId:randomUUID(),
  taskContext:{...passInput.taskContext,scheduled:true}},freshOptions);}
 catch(error){assert.fail(JSON.stringify({code:error.code,phases,pendingResumeCatalogues,delayedCatalogueDelivered}));}
 assert.equal(next.state,'completed');assert.equal(starts,3);
 // Losing the original begin receipt may bring the same delivery back after a
 // newer turn. A real Codex history read must locate its exact marker without
 // invoking either the Responses fixture or its MCP tool a second time.
 await awaitRpcClose();
 const callsBeforeReadback={starts,allowedCalls,modelRequests};
 const reconciled=await runAssistantTurn(passInput,{...freshOptions,startState:'observe'});
 assert.deepEqual(reconciled,result);
 assert.deepEqual({starts,allowedCalls,modelRequests},callsBeforeReadback);
 await awaitRpcClose();

 assert.ok(delayedCatalogueDelivered,'the original pending connection finished without a second writer');
 assert.equal(allowedCalls,2,'the new pass has one additional direct native read');
 assert.ok(resumedRequests.length>=2,'native MCP continuation reaches the model again');
 for(const observation of resumedRequests)assert.ok(Object.values(observation).every(Boolean),JSON.stringify(observation));
 assert.equal(foreignInitializations,0);
 assert.deepEqual(allowedThreadIds,[threadId,threadId]);
 // Use the exact continuation overlay in a real native thread resume. A
 // fixture-only policy assertion would miss a Codex build ignoring the
 // plugin-scoped allowlist and exposing the browser to the recovery turn.
 const recovered=await attach();
 try {
  const current=await recovered.request(2,'config/read',{includeLayers:false,cwd:root});
  assert.ok(current.result?.config);
  const config=assistantCodexExecutionOverrides(current.result.config,true);
  const own=await recovered.request(3,'thread/resume',{threadId,cwd:root,excludeTurns:true,approvalPolicy:'never',sandbox:'read-only',config});
  assert.equal(own.result?.thread?.id,threadId);
  const inventory=await recovered.request(4,'mcpServerStatus/list',{threadId,detail:'toolsAndAuthOnly',limit:100});
  const rows=inventory.result?.data?.filter(row=>row.runtimeStatus!=='disabled');
  assert.equal(rows?.length,1);assert.equal(rows[0].name,'trelio-assistant');
  assert.deepEqual(Object.keys(rows[0].tools).sort(),[...ASSISTANT_WORKSPACE_DRAFT_TOOLS].sort());
 }finally{await recovered.close();}
 assert.deepEqual(await fs.readFile(path.join(home,'config.toml')),before,'execution policy cannot rewrite user configuration or trust');
});

for(const liveFailedParent of [false,true])test(liveFailedParent
 ?'actual Codex assistant rollback hands off a live failed-version parent before native downgrade'
 :'actual Codex assistant rollback keeps the newer candidate archived instead of reinstalling it from retention',
 {skip:!process.env.TRELIO_TEST_CODEX_CLI,timeout:120000},async t=>{
 const execute=promisify(execFile),executable=process.env.TRELIO_TEST_CODEX_CLI;
 const {root,remove}=await createNativeCodexFixtureDirectory(executable,'rollback-',10);
 let preservation=null;const preservationErrors=[];
 t.after(async()=>{await preservation?.close();await remove();});
 const home=path.join(root,'home'),repository=path.join(root,'repository'),retentionDirectory=path.join(root,'retention');
 const official='https://github.com/trelio-ru/digital-assistants.git',marketplace='trelio-digital-assistants';
 const plugin='trelio-digital-assistant@trelio-digital-assistants';
 for(const directory of [home,repository])await fs.mkdir(directory);
 const environment={...buildCodexEnvironment({...process.env,HOME:home,USERPROFILE:home,CODEX_HOME:home,
   LOCALAPPDATA:path.join(home,'local'),APPDATA:path.join(home,'roaming')}),GIT_TERMINAL_PROMPT:'0',
   GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(home,'.gitconfig')};
 // The official identity is redirected ONLY inside this synthetic HOME. The
 // native CLI, immutable-ref installs, pruning and inventory are genuine; no
 // network account, model, GUI, real plugin config or hook trust participates.
 await fs.writeFile(path.join(home,'.gitconfig'),`[url "${pathToFileURL(repository).href}"]\n\tinsteadOf = ${official}\n`);
 await fs.writeFile(path.join(home,'config.toml'),'[features]\nplugins=true\nhooks=false\napps=false\n');
 const git=(...args)=>execute('git',['-c',`core.hooksPath=${path.join(root,'no-hooks')}`,...args],{cwd:repository,env:environment});
 const commit=async()=>{await git('add','.');await git('-c','user.name=Synthetic','-c','user.email=fixture@example.invalid',
   '-c','commit.gpgsign=false','commit','-qm','synthetic rollback fixture');};
 const native=async args=>JSON.parse((await execute(executable,args,{cwd:root,env:environment,timeout:30000})).stdout);
 await git('init','-q');await git('branch','-M','main');
 const writeRelease=async version=>{
  await git('checkout','--orphan','distribution-'+version);await git('rm','-rf','--ignore-unmatch','.');
  await fs.mkdir(path.join(repository,'.codex-plugin'),{recursive:true});await fs.mkdir(path.join(repository,'scripts'),{recursive:true});
  await fs.writeFile(path.join(repository,'.gitattributes'),'* -text\n');
  await fs.writeFile(path.join(repository,'.codex-plugin/plugin.json'),JSON.stringify({name:'trelio-digital-assistant',version}));
  await fs.writeFile(path.join(repository,'scripts/trelio-host-runtime-loader.mjs'),'synthetic immutable loader; never executed\n');
  await fs.writeFile(path.join(repository,'package-integrity.json'),JSON.stringify({schemaVersion:1,plugin:'trelio-digital-assistant',
   hookComponent:{pluginId:'trelio-digital-assistant-hooks@trelio-digital-assistants',version:'0.1.1',integritySha256:'a'.repeat(64)}}));
  await commit();await git('tag','plugin-v'+version);
  await git('checkout','--orphan','marketplace-'+version);await git('rm','-rf','--ignore-unmatch','.');
  await fs.mkdir(path.join(repository,'.agents/plugins'),{recursive:true});
  await fs.writeFile(path.join(repository,'.agents/plugins/marketplace.json'),JSON.stringify({name:marketplace,plugins:[
   {name:'trelio-digital-assistant',source:{source:'url',url:official,ref:'plugin-v'+version},policy:{installation:'AVAILABLE',authentication:'ON_USE'}}]}));
  await commit();await git('tag','v'+version);
 };
 for(const version of ['0.1.3','0.1.4'])await writeRelease(version);
 await git('branch','-M','main');
 await native(['plugin','marketplace','add',official,'--ref','v0.1.3','--json']);
 const previous=await native(['plugin','add',plugin,'--json']);assert.equal(previous.version,'0.1.3');
 const options={profile:'assistant',environment,retentionDirectory,
   loadedPluginDirectory:previous.installedPath,loadedPluginVersion:previous.version,
   execFileCommand:(_command,args,settings)=>execute(executable,args,{...settings,cwd:root,env:environment,timeout:30000})};
 const saved=await retainLoadedCodexPluginInstallation(options);
 preservation=startLoadedCodexPluginPreservation({environment:{...environment,TRELIO_PLUGIN_ROOT:previous.installedPath,
  TRELIO_PLUGIN_VERSION:'3.2.3'},retentionDirectory,checkIntervalMs:20,onError:error=>preservationErrors.push(error)});
 await preservation.ready;
 await native(['plugin','marketplace','remove',marketplace,'--json']);
 await native(['plugin','marketplace','add',official,'--ref','main','--json']);
 const candidate=await native(['plugin','add',plugin,'--json']);assert.equal(candidate.version,'0.1.4');
 // Native add really prunes the former cache. Wait only for the live parent's
 // ordinary watcher, never explicitly restore the collection of archives.
 const restoredAt=Date.now()+5000;
 while(true){try{await fs.readFile(path.join(previous.installedPath,'.codex-plugin/plugin.json'));break;}
  catch(error){if(error.code!=='ENOENT'||Date.now()>=restoredAt)throw error;await new Promise(resolve=>setTimeout(resolve,20));}}
 assert.deepEqual(preservationErrors,[]);
 const archived=await retainLoadedCodexPluginInstallation({...options,loadedPluginDirectory:candidate.installedPath,loadedPluginVersion:candidate.version});
 const archivedReceipt=await fs.readFile(path.join(archived.entryDirectory,'metadata.json'));
 let restored;
 if(liveFailedParent){
  await preservation.close();
  let loaded=candidate,stage={schemaVersion:1,assistantId:id,deviceId:id,stage:'rolling_back',
   previousVersion:previous.version,previousTreeSha256:saved.treeSha256,targetVersion:candidate.version,
   targetTreeSha256:archived.treeSha256,desktopGeneration:null,restarts:0,failures:3,failedVersion:candidate.version};
  const errors=[],effects=[];let generation='100:1000',rollbacks=0;
  const caller=()=>({...options,loadedPluginDirectory:loaded.installedPath,loadedPluginVersion:loaded.version});
  const prepare=()=>prepareAssistantCodexPluginRollbackHost({...caller(),version:previous.version,treeSha256:saved.treeSha256});
  const configBefore=await fs.readFile(path.join(home,'config.toml'));
  await assert.rejects(prepareAssistantCodexPluginRollbackHost({...caller(),version:previous.version,treeSha256:'0'.repeat(64)}),
   /receipt is unavailable/);
  const previousLoader=path.join(previous.installedPath,'scripts/trelio-host-runtime-loader.mjs'),originalLoader=await fs.readFile(previousLoader);
  await fs.writeFile(previousLoader,'changed synthetic loader; never executed\n');
  await assert.rejects(prepare(),/другие bytes/);
  assert.equal(await fs.readFile(previousLoader,'utf8'),'changed synthetic loader; never executed\n');
  await fs.writeFile(previousLoader,originalLoader);
  assert.deepEqual(await fs.readFile(path.join(home,'config.toml')),configBefore);
  const preserve=()=>startLoadedCodexPluginPreservation({environment:{...environment,TRELIO_PLUGIN_ROOT:loaded.installedPath,
   TRELIO_PLUGIN_VERSION:'3.2.3'},retentionDirectory,checkIntervalMs:20,onError:error=>errors.push(error)});
  preservation=preserve();await preservation.ready;
  const flow={identity:{assistantId:id,deviceId:id},readState:async()=>structuredClone(stage),
   writeState:async(expected,next)=>{assert.deepEqual(expected,stage);stage=structuredClone(next);},guard:async()=>{},
   inventory:()=>readCodexPluginUpdateInventory({...caller(),receipt:{version:previous.version,treeSha256:saved.treeSha256}}),
   rollbackHost:(version,treeSha256)=>prepareAssistantCodexPluginRollbackHost({...caller(),version,treeSha256}),
   rollback:async(version,treeSha256)=>{rollbacks++;effects.push('native_rollback');
    assert.equal(generation,null);assert.equal(loaded.version,previous.version);
    return restoreAssistantCodexPluginVersion({...caller(),version,treeSha256});},
   upgrade:()=>assert.fail('the failed candidate must not be installed again'),
   desktop:async operation=>{
    if(operation==='close'){assert.equal(stage.stage,'rollback_closing');effects.push('gui_close');generation=null;}
    if(operation==='start'){assert.equal(stage.stage,'verifying');effects.push('gui_start');generation='200:2000';}
    return {state:generation?'running':'stopped',generation};
   },
   // This fixture exercises real Git/CLI/retention and orchestration. Existing
   // native Windows tests independently cover GUI/SCM/hook activation; no
   // synthetic trust decision is written to this isolated Codex configuration.
   hooks:async(_operation,requirement)=>{assert.equal(requirement.version,'0.1.1');return {matches:true};},
   probe:async()=>assert.equal((await flow.inventory()).version,previous.version),
   activateHost:async basis=>{
    if(stage.stage==='rollback_retargeting'){
     assert.equal(generation,null);assert.equal(rollbacks,0);
     assert.equal(basis.version,previous.version);assert.equal(basis.treeSha256,saved.treeSha256);
     assert.equal((await flow.inventory()).version,candidate.version,'native inventory must remain honest before parent handoff');
     effects.push('parent_handoff');await preservation.close();loaded=previous;
     preservation=preserve();await preservation.ready;return {state:'handoff'};
    }
    assert.equal(stage.stage,'retargeting');return {state:'current'};
   }};
  assert.deepEqual(await maintainAssistantPlugin(flow),{state:'host_handoff',blockBusiness:true});
  assert.equal(stage.stage,'rollback_retargeting');assert.equal(rollbacks,0);
  assert.deepEqual(effects,['gui_close','parent_handoff']);
  assert.deepEqual(await maintainAssistantPlugin(flow),{state:'rolled_back',version:previous.version});
  assert.deepEqual(effects,['gui_close','parent_handoff','native_rollback','gui_start']);
  assert.equal(stage.stage,'ready');assert.equal(stage.failedVersion,candidate.version);
  assert.equal(rollbacks,1);assert.deepEqual(errors,[]);
  restored=await flow.inventory();
 }else{
  // A formerly stopped observer cannot restore a pruned old caller. Exercise
  // the real native inventory + protected receipt recovery BEFORE rollback;
  // this must restore only the same old loader, without another plugin add or
  // claiming the still-installed candidate has already been downgraded.
  await preservation.close();preservation=null;
  await fs.rm(previous.installedPath,{recursive:true});
  const identity={origin:'https://trelio.ru',assistantId:id,deviceId:id};
  const journal={schemaVersion:1,assistantId:id,deviceId:id,stage:'rolling_back',previousVersion:previous.version,
    previousTreeSha256:saved.treeSha256,targetVersion:candidate.version,targetTreeSha256:archived.treeSha256,
    failedVersion:candidate.version,failures:3,restarts:1,desktopGeneration:'100:1000'};
  const before=JSON.stringify(journal);let idle=false,locked=false,nativeInspections=0;
  const healthHost={readPluginSupervisor:async()=>({generation:'original-parent'}),readIdentity:async()=>identity,
    readActivation:async()=>null,readActivePass:async()=>null,readPluginUpdate:async()=>structuredClone(journal),
    readCodexUpdate:async()=>null,readPluginUpdatesEnabled:async()=>true,
    withSetupLock:async action=>{locked=true;try{return await action();}finally{locked=false;}}};
  // The ordinary newer facade's health uses the real native CLI/receipt/cache
  // path. Only the Windows Task Scheduler observation is synthetic on this
  // cross-platform fixture. No start/GUI/model/account operation is available.
  assert.deepEqual(await runProductionAssistantBackgroundRecovery({platform:'win32',
    environment:{...environment,TRELIO_PLUGIN_ROOT:candidate.installedPath},
    context:async action=>action({identity,readHealth:async()=>({}),heartbeat:async()=>{}},healthHost),
    createHost:async()=>({identity,coordinator:{maintainPluginAtIdleBoundary:async action=>{
      idle=true;try{return await action(async()=>assert.equal(idle,true));}finally{idle=false;}}},close:async()=>{}}),
    readInventory:async record=>readCodexPluginUpdateInventory({...options,
      receipt:{version:record.targetVersion,treeSha256:record.targetTreeSha256}}),
    prepareBootstrap:settings=>prepareAssistantCodexPluginRollbackHost({...options,...settings}),
    createRecovery:settings=>({inspect:async()=>{await settings.guard();assert.ok(idle&&locked);nativeInspections++;
      assert.equal(await settings.resolveLoader(),path.join(previous.installedPath,'scripts','trelio-host-runtime-loader.mjs'));
      await assert.rejects(fs.lstat(previous.installedPath),{code:'ENOENT'});
      return {schemaVersion:1,state:'running',definitionSha256:'f'.repeat(64),lastRunAt:Date.now()-60000,lastResult:267009};},
      start:async()=>assert.fail('code preservation must not start another parent')}),
  }),{state:'bootstrap_restored'});
  assert.equal(nativeInspections,1);assert.equal(JSON.stringify(journal),before);
  assert.equal((await readCodexPluginUpdateInventory(options)).version,candidate.version);
  preservation=startLoadedCodexPluginPreservation({environment:{...environment,TRELIO_PLUGIN_ROOT:previous.installedPath,
    TRELIO_PLUGIN_VERSION:'3.2.3'},retentionDirectory,checkIntervalMs:20,onError:error=>preservationErrors.push(error)});
  await preservation.ready;assert.deepEqual(preservationErrors,[]);
  // A verified dormant candidate is not evidence that a caller loaded it.
  restored=await restoreAssistantCodexPluginVersion({...options,version:previous.version,treeSha256:saved.treeSha256});
 }
 assert.equal(restored.version,previous.version);assert.equal(restored.treeSha256,saved.treeSha256);
 const observed=await readCodexPluginUpdateInventory({...options,receipt:{version:previous.version,treeSha256:saved.treeSha256}});
 assert.equal(observed.version,previous.version,'native inventory must still select the actual rollback after retention finalizers');
 assert.equal(observed.desiredVersion,previous.version,'native startup must retain the known-good source, not main');
 assert.deepEqual(await readCodexAssistantMarketplaceSource({environment}),{configured:true,ref:'v'+previous.version});
 // A fresh actual native process refreshes its configured source just as cold
 // discovery does. Its source must stay pinned; no retained failed candidate
 // may become selected merely because Codex starts again.
 await native(['plugin','marketplace','upgrade',marketplace,'--json']);
 assert.equal((await readCodexPluginUpdateInventory(options)).desiredVersion,previous.version);
 await assert.rejects(fs.lstat(candidate.installedPath),{code:'ENOENT'});
 assert.deepEqual(await fs.readFile(path.join(archived.entryDirectory,'metadata.json')),archivedReceipt);
 assert.equal(JSON.parse(await fs.readFile(path.join(archived.pluginDirectory,'.codex-plugin/plugin.json'),'utf8')).version,candidate.version);
 assert.doesNotMatch(await fs.readFile(path.join(home,'config.toml'),'utf8'),/trusted_hash|trusted_content_hash/u);
 if(!liveFailedParent){
  // Genuine native CLI/Git/source-gap acceptance. Public discovery uses the
  // SAME bounded parser over synthetic public-code bytes, not an injected
  // installed-version receipt. All native effects stay inside this HOME.
  const latest=()=>readAssistantPluginLatestVersion({fetchResponse:async()=>new Response(
   await fs.readFile(path.join(repository,'.agents/plugins/marketplace.json')))});
  const published=selection=>readAssistantPluginPublishedRef({...selection,readGit:async(args,settings)=>{
   const result=await execute('git',args,{...settings,cwd:repository,env:environment});return {...result,code:0};
  }});
  const unchangedConfig=await fs.readFile(path.join(home,'config.toml'));
  let intents=[];
  const updater={...options,readLatestVersion:latest,readPublishedRef:published,
   beforeInstall:async version=>{intents.push(version);}};
  assert.equal((await updateCodexPluginMarketplace({...updater,onlyIfNewerThan:candidate.version})).unchanged,true);
  assert.deepEqual(intents,[]);assert.deepEqual(await fs.readFile(path.join(home,'config.toml')),unchangedConfig);
  await writeRelease('0.1.5');await git('branch','-M','main');
  let removeLost=false,targetAdds=0;
  await assert.rejects(updateCodexPluginMarketplace({...updater,onlyIfNewerThan:candidate.version,
   execFileCommand:async(command,args,settings)=>{
    if(args[1]==='add')targetAdds++;
    const result=await options.execFileCommand(command,args,settings);
    if(args[1]==='marketplace'&&args[2]==='remove'){removeLost=true;throw new Error('synthetic lost source-remove result');}
    return result;
   }}),/synthetic lost source-remove/);
  assert.equal(removeLost,true);assert.equal(targetAdds,0);assert.deepEqual(intents,['0.1.5']);
  await assert.rejects(readCodexPluginUpdateInventory(options),/marketplace is absent/);
  assert.deepEqual(await readCodexPluginUpdateInventory({...options,allowMissingMarketplace:true}),{state:'marketplace_absent'});
  // Protected rollback alone consumes the positively observed source gap. It
  // restores old source metadata, not the uncertain newer installation. The
  // already verified old cache must not receive a second native plugin add.
  assert.equal(await prepareAssistantCodexPluginRollbackHost({...options,version:previous.version,
   treeSha256:saved.treeSha256,allowMissingMarketplace:true}),null);
  const recovery=await restoreAssistantCodexPluginVersion({...options,version:previous.version,treeSha256:saved.treeSha256,
   execFileCommand:async(command,args,settings)=>{assert.notEqual(args[1],'add');return options.execFileCommand(command,args,settings);}});
  assert.equal(recovery.version,previous.version);assert.equal(recovery.desiredVersion,previous.version);
  // A real later release, not the failed one, remains independently eligible.
  await writeRelease('0.1.6');await git('branch','-M','main');
  const fixed=await updateCodexPluginMarketplace({...updater,onlyIfNewerThan:'0.1.5'});
  assert.equal(fixed.version,'0.1.6');assert.deepEqual(intents,['0.1.5','0.1.6']);
  assert.deepEqual(await readCodexAssistantMarketplaceSource({environment}),{configured:true,ref:'v0.1.6'});
  assert.equal((await readCodexPluginUpdateInventory({...options,loadedPluginDirectory:fixed.installedPath,loadedPluginVersion:fixed.version})).version,'0.1.6');
  assert.doesNotMatch(await fs.readFile(path.join(home,'config.toml'),'utf8'),/trusted_hash|trusted_content_hash/u);
 }
});

test('actual Codex migrates an existing combined main to independent hooks without a manual companion install or trust write',
 {skip:!process.env.TRELIO_TEST_CODEX_CLI,timeout:120000},async t=>{
 const execute=promisify(execFile),executable=process.env.TRELIO_TEST_CODEX_CLI;
 const {root,remove}=await createNativeCodexFixtureDirectory(executable,'hook-migration-',10);
 t.after(remove);
 const home=path.join(root,'home'),repository=path.join(root,'repository'),main=path.join(repository,'plugins/trelio-agent-workspaces');
 const component=path.join(repository,'plugin'),official='https://github.com/trelio-ru/agent-workspaces.git';
 for(const dir of [home,path.join(repository,'.agents/plugins'),path.join(main,'.codex-plugin'),path.join(main,'hooks'),
   path.join(component,'.codex-plugin'),path.join(component,'hooks'),path.join(component,'scripts')])await fs.mkdir(dir,{recursive:true});
 const environment={...buildCodexEnvironment({...process.env,HOME:home,USERPROFILE:home,CODEX_HOME:home,
   LOCALAPPDATA:path.join(home,'local'),APPDATA:path.join(home,'roaming')}),GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_NOSYSTEM:'1'};
 // Native Codex sees the canonical official Git identity; only this isolated
 // HOME redirects Git transport to its disposable synthetic repository. No
 // production account/network/config/plugin installation is touched.
 await fs.writeFile(path.join(home,'.gitconfig'),`[url "${pathToFileURL(repository).href}"]\n\tinsteadOf = ${official}\n`);
 await fs.writeFile(path.join(home,'config.toml'),'[features]\nplugins=true\nhooks=true\napps=false\n');
 const git=(...args)=>execute('git',['-c',`core.hooksPath=${path.join(root,'no-hooks')}`, ...args],{cwd:repository,env:environment});
 const native=async args=>JSON.parse((await execute(executable,args,{cwd:root,env:environment,timeout:30000})).stdout);
 const hooks={hooks:Object.fromEntries(['SessionStart','PreToolUse','SessionEnd'].map(name=>[name,[{matcher:'*',hooks:[{
   type:'command',command:'echo synthetic-hook-not-trusted',timeout:10}]}]]))};
 const files=new Map([['.gitattributes','* -text\n'],['.codex-plugin/plugin.json',JSON.stringify({
   name:'trelio-agent-workspaces-hooks',version:'0.1.0',hooks:'./hooks/hooks.json'})],['hooks/hooks.json',JSON.stringify(hooks)],
   ...['launch-trelio-node','launch-trelio-node.cmd','resolve-node.ps1','trelio-host-runtime-download.mjs',
    'trelio-host-runtime-loader.mjs','trelio-host-runtime-shell.mjs','trelio-mcp-startup-budget.mjs'].map(name=>[`scripts/${name}`,'synthetic immutable shell\n'])]);
 const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
 for(const [name,bytes]of files)await fs.writeFile(path.join(component,name),bytes);
 const inventory=JSON.stringify({schemaVersion:1,plugin:'trelio-agent-workspaces-hooks',version:'0.1.0',sharedShell:{},
   files:[...files].map(([name,bytes])=>({path:name,mode:0o644,size:Buffer.byteLength(bytes),sha256:digest(bytes)}))});
 await fs.writeFile(path.join(component,'package-integrity.json'),inventory);
 await fs.writeFile(path.join(main,'hooks/hooks.json'),JSON.stringify(hooks));
 const manifest={name:'trelio-agent-workspaces',version:'3.2.4',hooks:'./hooks/hooks.json'};
 const manifestPath=path.join(main,'.codex-plugin/plugin.json');await fs.writeFile(manifestPath,JSON.stringify(manifest));
 await fs.writeFile(path.join(repository,'.gitattributes'),'* -text\n');
 await fs.writeFile(path.join(repository,'.agents/plugins/marketplace.json'),JSON.stringify({name:'trelio-plugins',plugins:[
   {name:'trelio-agent-workspaces',source:{source:'local',path:'./plugins/trelio-agent-workspaces'},policy:{installation:'AVAILABLE',authentication:'ON_USE'}},
   {name:'trelio-agent-workspaces-hooks',source:{source:'git-subdir',url:official,path:'./plugin',ref:'hooks-v0.1.0'},policy:{installation:'AVAILABLE',authentication:'ON_USE'}}]}));
 const commit=async()=>{await git('add','.');await git('-c','user.name=Synthetic','-c','user.email=fixture@example.invalid',
   '-c','commit.gpgsign=false','commit','-qm','synthetic fixture');};
 await git('init','-q');await commit();await git('tag','hooks-v0.1.0');
 await native(['plugin','marketplace','add',official,'--json']);
 const previous=await native(['plugin','add','trelio-agent-workspaces@trelio-plugins','--json']);
 assert.equal(previous.version,'3.2.4');
 manifest.version='3.2.5';manifest.hooks={hooks:{}};
 await fs.writeFile(manifestPath,JSON.stringify(manifest));
 await fs.writeFile(path.join(main,'codex-hook-component.json'),JSON.stringify({
   pluginId:'trelio-agent-workspaces-hooks@trelio-plugins',version:'0.1.0',integritySha256:digest(inventory)}));
 await commit();await native(['plugin','marketplace','upgrade','trelio-plugins','--json']);
 const updated=await native(['plugin','add','trelio-agent-workspaces@trelio-plugins','--json']);
 assert.equal(updated.version,'3.2.5');
 const listed=await native(['plugin','list','--marketplace','trelio-plugins','--json']);
 assert.equal(listed.installed.some(row=>row.name==='trelio-agent-workspaces-hooks'),false,
   'fixture MUST start after a real combined-main upgrade with no companion installed');
 const retentionDirectory=path.join(root,'retention'),entry=await retainLoadedCodexPluginInstallation({
   loadedPluginDirectory:updated.installedPath,loadedPluginVersion:'3.2.5',retentionDirectory});
 const options={entry,environment:{...environment,TRELIO_PLUGIN_ROOT:updated.installedPath,TRELIO_PLUGIN_VERSION:'3.2.5'},
   retentionDirectory,migrationDirectory:path.join(root,'migration'),resolveExecutable:async()=>executable,
   readPublishedRef:args=>readAssistantPluginPublishedRef({...args,readGit:async argv=>{
     const value=await execute('git',argv,{cwd:root,env:environment,timeout:10000});return {stdout:value.stdout,stderr:value.stderr};}})};
 const migrated=await migrateHumanCodexHookComponent(options);
 assert.equal(migrated.status,'installed',JSON.stringify({profile:entry.profile,version:entry.version,
   cacheLeaf:path.basename(entry.installedPath),files:await fs.readdir(entry.installedPath)}));
 const inspect=()=>inspectHumanCodexHookComponent({pluginDirectory:updated.installedPath,environment:options.environment,
   execFileCommand:(_command,args,settings)=>execute(executable,args,{...settings,cwd:root})});
 const verified=await inspect();assert.equal(verified.status,'ready');
 const installed=await native(['plugin','list','--marketplace','trelio-plugins','--json']);
 assert.equal(installed.installed.filter(row=>row.name==='trelio-agent-workspaces-hooks'&&row.enabled).length,1);
 assert.equal((await migrateHumanCodexHookComponent(options)).status,'ready');
 const config=await fs.readFile(path.join(home,'config.toml'),'utf8');
 assert.doesNotMatch(config,/trusted_hash|trusted_content_hash|bypass_hook_trust/u);
 const discovered=await new Promise((resolve,reject)=>{
   const child=spawn(executable,['app-server','--listen','stdio://'],{cwd:root,env:environment,shell:false,windowsHide:true,
     stdio:['pipe','pipe','ignore']});
   let pending='',bytes=0,result,failed=false,initialized=false,failure='no_result';
   // Preserve the first closed failure and whether the native reply arrived.
   // Otherwise an EOF shutdown timeout looks exactly like failed discovery.
   // Never attach native frames/stderr, plugin paths or exception prose.
   const fail=reason=>{if(!failed)failure=reason;failed=true;};
   const timer=setTimeout(()=>{fail('timeout');child.kill();},20000);
   const send=value=>child.stdin.write(JSON.stringify(value)+'\n');
   child.once('error',()=>{fail('spawn');});child.stdin.on('error',()=>{fail('stdin');});
   child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>{
     bytes+=Buffer.byteLength(chunk);if(bytes>1024*1024){fail('output_limit');child.kill();return;}pending+=chunk;
     let at;while((at=pending.indexOf('\n'))>=0){let message;try{message=JSON.parse(pending.slice(0,at));}
       catch{fail('invalid_json');child.kill();return;}pending=pending.slice(at+1);
       if(message.error){fail('rpc');child.stdin.end();return;}
       if(message.id===1){initialized=true;send({method:'initialized'});send({id:2,method:'hooks/list',params:{cwds:[root]}});}
       if(message.id===2){result=message.result;child.stdin.end();}
     }
   });
   child.once('close',(code,signal)=>{
     clearTimeout(timer);
     // Keep the original strict outcome/deadline: a reply followed by timeout
     // still fails. These facts diagnose that distinction without granting a
     // retry, changing hook trust or treating installation as native discovery.
     if(failed||!result)reject(Error('native hook discovery failed '+JSON.stringify({failure,initialized,resultReceived:Boolean(result),
       exitCode:Number.isInteger(code)?code:null,signal:['SIGTERM','SIGKILL','SIGABRT','SIGSEGV'].includes(signal)?signal:null})));
     else resolve(result);
   });
   send({id:1,method:'initialize',params:{clientInfo:{name:'trelio_hook_migration_fixture',version:'1'},capabilities:{experimentalApi:true}}});
 });
 assert.equal(discovered.data.length,1);
 assert.deepEqual(discovered.data[0].errors,[]);
 assert.equal(discovered.data[0].hooks.length,3);
 for(const hook of discovered.data[0].hooks){
   assert.equal(hook.pluginId,'trelio-agent-workspaces-hooks@trelio-plugins');
   assert.equal(hook.trustStatus,'untrusted');assert.equal(hook.enabled,true);
 }
 // Native manager must also retain an explicit opt-out when cache files have
 // gone: absence in the filesystem is never authority to turn it back on.
 const optedOut=config.replace(/(\[plugins\."trelio-agent-workspaces-hooks@trelio-plugins"\]\r?\n)enabled = true/u,'$1enabled = false');
 assert.notEqual(optedOut,config);
 await fs.writeFile(path.join(home,'config.toml'),optedOut);
 const disabled=await native(['plugin','list','--marketplace','trelio-plugins','--json']);
 assert.equal(disabled.installed.find(row=>row.name==='trelio-agent-workspaces-hooks').enabled,false);
 await fs.rm(verified.installedPath,{recursive:true});
 assert.equal((await migrateHumanCodexHookComponent({...options,migrationDirectory:path.join(root,'fresh-migration')})).status,'disabled');
 });

test('actual Codex loads the native catalogue for the current task or private intake without a model turn',
 {skip:!process.env.TRELIO_TEST_CODEX_CLI,timeout:120000},async t=>{
 const executable=process.env.TRELIO_TEST_CODEX_CLI;
 assert.ok(path.isAbsolute(executable));
 const {root,remove}=await createNativeCodexFixtureDirectory(executable,'initial-discovery-',5);
 t.after(remove);
 const server=path.join(root,'server.mjs');
 const transport=pathToFileURL(path.resolve('host-runtime/scripts/trelio-assistant-transport.mjs')).href;
 const entry=pathToFileURL(path.resolve('host-runtime/scripts/trelio-assistant-entry.mjs')).href;
 // Actual facade -> actual bounded device proxy -> synthetic native metadata.
 // No account/login/pass/HTTP/model/GUI work or installed user profile is used.
 // The deliberate metadata pressure exercises real leaf sharing, not an
 // already compact hand-authored $ref fixture or a second implementation.
 await fs.writeFile(server,`import {createAssistantMcpClient} from ${JSON.stringify(transport)};
import {runAssistantSetupMcp} from ${JSON.stringify(entry)};
const origin='https://synthetic.test',assistantId='11111111-1111-4111-8111-111111111111',deviceId='22222222-2222-4222-8222-222222222222';
const scalar={type:'string',format:'uuid',pattern:'^[a-f0-9-]{36}$',description:'Complete synthetic native UUID constraint. '.repeat(7)};
const schema={type:'object',properties:Object.fromEntries(Array.from({length:20},(_,i)=>['field'+i,scalar])),additionalProperties:false};
const definition=name=>({name,description:'Synthetic native tool',inputSchema:schema});
const native=['get_assistant_status','get_task','create_comment','complete_assistant_pass','update_task_title','create_task','prepare_assistant_workspace_run','continue_assistant_workspace_action'].map(definition);
// Model an already activated verified private intake before the owned Codex
// connection. The ordinary task view keeps its native task-shaped schemas.
const readActivePass=async()=>process.argv[2]==='owner'?{kind:'source_intake',intakeKind:'owner'}:null;
const make=()=>createAssistantMcpClient({origin,assistantId,deviceId,readActivePass,store:{get:async()=>({assistantId,deviceId,credential:'tda_'+'s'.repeat(43),expiresAt:1})},
 httpRequest:async input=>{const reply=result=>({sessionId:'synthetic',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
 if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
 if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
 if(input.payload.method!=='tools/list')throw Error('NO_TOOL_CALL_OR_MODEL_ALLOWED');
 const view=input.config.headers['x-trelio-assistant-capability-profile'];
 return reply({tools:view==='source_intake'?['get_assistant_status','get_assistant_intake_context','resolve_assistant_intake'].map(definition)
 :view==='company_context'?['get_assistant_status','search','search_tasks','fetch','get_trelio_tool_contract','get_agent_workspace_file','list_projects','get_registry'].map(definition):native});}});
await runAssistantSetupMcp({createMcp:async()=>make(),preservePlugin:()=>null});
`);
 const inventory=async scope=>{
  const home=path.join(root,'codex-'+scope);await fs.mkdir(home);
  await fs.writeFile(path.join(home,'config.toml'),`[mcp_servers.synthetic_assistant]\ncommand = ${JSON.stringify(process.execPath)}\nargs = [${JSON.stringify(server)}, ${JSON.stringify(scope)}]\nstartup_timeout_sec = 20\n`);
  const environment=buildCodexEnvironment({...process.env,HOME:root,USERPROFILE:root,CODEX_HOME:home,
   APPDATA:path.join(root,'AppData'),LOCALAPPDATA:path.join(root,'Local')});
  return new Promise((resolve,reject)=>{
   const child=spawn(executable,['app-server','--listen','stdio://'],{cwd:root,env:environment,shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
   let pending='',bytes=0,sequence=0,waiting=null,done=false;
   const finish=(reason,value)=>{if(done)return;done=true;clearTimeout(timer);
    const cleanup=setTimeout(()=>child.kill(),2000);cleanup.unref();
    child.once('close',()=>{clearTimeout(cleanup);reason?reject(new Error(reason)):resolve(value);});child.stdin.end();child.stdout.resume();};
   const timer=setTimeout(()=>finish('closed initial MCP inventory timeout'),40000);
   const request=(method,params)=>new Promise(yes=>{waiting={id:++sequence,yes};child.stdin.write(JSON.stringify({id:sequence,method,params})+'\n');});
   child.once('error',()=>finish('closed initial MCP launch failure'));
   child.stdin.on('error',()=>finish('closed initial MCP input failure'));
   child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>{if(done)return;bytes+=Buffer.byteLength(chunk);pending+=chunk;
    if(bytes>8*1024*1024)return finish('closed initial MCP output bound');
    let at;while(!done&&(at=pending.indexOf('\n'))>=0){let message;try{message=JSON.parse(pending.slice(0,at));}catch{return finish('closed initial MCP invalid JSON');}
     pending=pending.slice(at+1);if(waiting&&message.id===waiting.id){const q=waiting;waiting=null;if(message.error)return finish('closed initial MCP RPC failure');q.yes(message.result);}}});
   child.once('close',()=>{if(!done){done=true;clearTimeout(timer);reject(new Error('closed initial MCP early exit'));}});
   void(async()=>{await request('initialize',{clientInfo:{name:'trelio_initial_inventory_fixture',version:'1.0.0'}});
    child.stdin.write(JSON.stringify({method:'initialized'})+'\n');
    const result=await request('mcpServerStatus/list',{serverName:'synthetic_assistant',detail:'toolsAndAuthOnly',limit:10});
    const row=result?.data?.find(item=>item.name==='synthetic_assistant');
    if(!row||row.toolsError)return finish('closed initial MCP catalogue failure '+(String(row?.toolsError??'').match(/ASSISTANT_[A-Z_]+/)?.[0]??'unclassified'));
    finish(null,row.tools);
   })().catch(()=>finish('closed initial MCP protocol failure'));
  });
 };
 const [task,owner]=await Promise.all([inventory('task'),inventory('owner')]);
 const shared=['get_assistant_status','get_trelio_tool_contract','get_agent_workspace_file','get_assistant_intake_context','resolve_assistant_intake'];
 const companyReads=['search','search_tasks','fetch','list_projects','get_registry'];
 for(const name of [...shared,'get_task','create_comment','complete_assistant_pass'])
  assert.ok(Object.hasOwn(task,name),`${name} must exist in the first task catalogue`);
 for(const name of [...shared,...companyReads])
  assert.ok(Object.hasOwn(owner,name),`${name} must exist in the first private intake catalogue, without a status call`);
 for(const name of companyReads)assert.equal(Object.hasOwn(task,name),false);
 for(const name of ['create_comment','complete_assistant_pass'])assert.equal(Object.hasOwn(owner,name),false);
 for(const schema of [task.get_task.inputSchema,owner.search_tasks.inputSchema]){
  assert.ok(schema.$defs,'native client accepted the actual projected local definitions');
  assert.ok(schema.properties.field0.$ref);
 }
});

test('Windows Codex process environment retains only canonical public CMD discovery variables', () => {
  for (const [comspec, pathext] of [['ComSpec','PATHEXT'],['COMSPEC','PathExt'],['comspec','pathext']]) {
    const input={PATH:'C:\\Windows\\System32',USERPROFILE:'C:\\Users\\Fixture',
      [comspec]:'C:\\Windows\\System32\\cmd.exe',[pathext]:'.COM;.EXE;.BAT;.CMD',
      OPENAI_API_KEY:'excluded',TRELIO_TOKEN:'excluded',CODEX_THREAD_ID:'excluded',ARBITRARY:'excluded'};
    assert.deepEqual(buildCodexEnvironment(input,{platform:'win32'}),{
      PATH:input.PATH,USERPROFILE:input.USERPROFILE,ComSpec:input[comspec],PATHEXT:input[pathext]});
    assert.deepEqual(buildCodexEnvironment(input,{platform:'darwin'}),{PATH:input.PATH,USERPROFILE:input.USERPROFILE});
  }
  assert.deepEqual(buildCodexEnvironment({ComSpec:'one',COMSPEC:'other',PATHEXT:'.EXE',pathext:'.CMD'},{platform:'win32'}),{},
    'conflicting aliases never select an arbitrary public interpreter/discovery value');
});

test('actual Windows Codex discovers a synthetic CMD MCP server only with the public process variables',
  {skip:process.platform!=='win32',timeout:90000},async t=>{
  const executable=process.env.TRELIO_TEST_CODEX_CLI;
  assert.ok(executable&&path.isAbsolute(executable),'the native CI wrapper supplies its pinned public Codex binary');
  const {root,remove}=await createNativeCodexFixtureDirectory(executable,'cmd mcp ',5);
  t.after(remove);
  const launcher=path.join(root,'synthetic-mcp'),server=path.join(root,'server.mjs');
  await fs.writeFile(launcher,'#!/bin/sh\nexit 99\n');
  await fs.writeFile(launcher+'.cmd',`@echo off\r\n"${process.execPath}" "${server}"\r\n`);
  // This fixture advertises exactly one harmless tool and never implements a
  // tool call. End-of-input exits even when its owning CLI connection closes.
  await fs.writeFile(server,`process.stdin.setEncoding('utf8');let pending='';
process.stdin.on('end',()=>process.exit(0));
process.stdin.on('data',chunk=>{pending+=chunk;let n;while((n=pending.indexOf('\\n'))>=0){
const line=pending.slice(0,n);pending=pending.slice(n+1);if(!line.trim())continue;const q=JSON.parse(line);if(q.id===undefined)continue;
const result=q.method==='initialize'?{protocolVersion:q.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'synthetic-cmd-mcp',version:'1.0.0'}}
:q.method==='tools/list'?{tools:[{name:'fixture_ping',description:'Synthetic read-only fixture',inputSchema:{type:'object',properties:{},additionalProperties:false}}]}:{};
process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,result})+'\\n');}});
`);
  const inventory=async(environment)=>new Promise((resolve,reject)=>{
    let child,waiting=null,nextId=0,pending='',bytes=0,done=false;
    const finish=(error,value)=>{
      if(done)return;done=true;clearTimeout(timer);
      // Give the CLI EOF so it disposes its own MCP client; the synthetic child
      // also exits on EOF. Never stop another process or expose native stderr.
      const settle=()=>{clearTimeout(cleanup);if(error)reject(new Error(error));else resolve(value);};
      const cleanup=setTimeout(()=>child?.kill(),2000);cleanup.unref();
      if(!child?.pid||child.exitCode!==null){settle();return;}
      child.once('exit',settle);child.stdin.end();child.stdout.resume();
    };
    const timer=setTimeout(()=>finish('closed native MCP fixture timeout'),35000);
    const request=(method,params)=>new Promise((yes,no)=>{waiting={id:++nextId,yes,no};child.stdin.write(JSON.stringify({id:nextId,method,params})+'\n');});
    child=spawn(executable,['app-server','--listen','stdio://'],{cwd:root,env:environment,shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
    child.on('error',()=>finish('closed native MCP fixture launch failure'));
    child.on('exit',()=>{if(!done)finish('closed native MCP fixture early exit');});
    child.stdin.on('error',()=>finish('closed native MCP fixture input failure'));child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>{
      if(done)return;bytes+=Buffer.byteLength(chunk);pending+=chunk;
      if(bytes>8*1024*1024)return finish('closed native MCP fixture output bound');
      let n;while(!done&&(n=pending.indexOf('\n'))>=0){
        let value;try{value=JSON.parse(pending.slice(0,n));}catch{return finish('closed native MCP fixture invalid JSON');}pending=pending.slice(n+1);
        if(waiting&&value.id===waiting.id){const current=waiting;waiting=null;if(value.error)return finish('closed native MCP fixture RPC failure');current.yes(value.result);}
      }
    });
    void(async()=>{
      await request('initialize',{clientInfo:{name:'trelio_cmd_mcp_fixture',version:'1.0.0'}});
      child.stdin.write(JSON.stringify({method:'initialized'})+'\n');
      const response=await request('mcpServerStatus/list',{serverName:'synthetic_cmd',detail:'toolsAndAuthOnly',limit:10});
      const row=response?.data?.find(item=>item.name==='synthetic_cmd');
      if(!row)return finish('closed native MCP fixture missing server');
      finish(null,{hasError:typeof row.toolsError==='string',badExeFormat:/\bos error 193\b/i.test(row.toolsError??''),
        toolPresent:Object.hasOwn(row.tools??{},'fixture_ping')});
    })().catch(()=>finish('closed native MCP fixture protocol failure'));
  });
  const source={...process.env,HOME:root,USERPROFILE:root,APPDATA:path.join(root,'AppData'),LOCALAPPDATA:path.join(root,'Local'),
    ComSpec:process.env.ComSpec??process.env.COMSPEC,PATHEXT:process.env.PATHEXT};
  for(const [mode,fixed] of [['legacy',false],['fixed',true]]){
    const home=path.join(root,mode);await fs.mkdir(home);
    await fs.writeFile(path.join(home,'config.toml'),`[mcp_servers.synthetic_cmd]\ncommand = ${JSON.stringify(launcher)}\nstartup_timeout_sec = 20\n`);
    const environment=buildCodexEnvironment({...source,CODEX_HOME:home});
    if(!fixed){delete environment.ComSpec;delete environment.PATHEXT;}
    const observed=await inventory(environment);
    assert.equal(observed.hasError,!fixed,'native startup error is projected only as a closed boolean');
    assert.equal(observed.toolPresent,fixed,'only the fixed sanitized environment reaches synthetic MCP initialize/tools/list');
    if(!fixed)assert.equal(observed.badExeFormat,true,'legacy environment reproduces native Windows error 193');
  }
});

const desktopCopyFixture=()=>{
  const w=path.win32,key=value=>w.normalize(value).toLowerCase(),root='C:\\Program Files\\WindowsApps\\OpenAI.Codex_fixture';
  const environment={PATH:'',LOCALAPPDATA:'C:\\Users\\Fixture\\AppData\\Local',USERPROFILE:'C:\\Users\\Fixture'};
  const names=['codex.exe','codex-code-mode-host.exe','codex-windows-sandbox-setup.exe','codex-command-runner.exe'];
  const bytes=names.map(name=>Buffer.from(`synthetic public vendor ${name}`)),combined=createHash('sha256');
  for(let i=0;i<names.length;i++)combined.update(names[i]).update('\0').update(createHash('sha256').update(bytes[i]).digest('hex')).update('\0');
  const selected=w.join(environment.LOCALAPPDATA,'OpenAI','Codex','bin',combined.digest('hex').slice(0,16));
  const dirs=new Set([root,w.join(root,'app'),w.join(root,'app','resources'),environment.LOCALAPPDATA,
    ...['OpenAI','OpenAI\\Codex','OpenAI\\Codex\\bin'].map(p=>w.join(environment.LOCALAPPDATA,p)),selected].map(key));
  const files=new Map();for(let i=0;i<names.length;i++){files.set(key(w.join(root,'app','resources',names[i])),bytes[i]);files.set(key(w.join(selected,names[i])),bytes[i]);}
  const links=new Set();let lookups=0,reads=0,opens=0;
  const stat=name=>({isFile:()=>files.has(key(name)),isDirectory:()=>dirs.has(key(name)),isSymbolicLink:()=>links.has(key(name)),
    size:files.get(key(name))?.length??0,mtimeMs:1,ctimeMs:1,ino:1,dev:1});
  const filesystem={realpath:async name=>{if(!dirs.has(key(name))&&!files.has(key(name)))throw Error('absent');return w.normalize(name);},
    stat:async name=>stat(name),lstat:async name=>stat(name),open:async name=>{opens++;let position=0;return {read:async(buffer,offset,length)=>{
      reads++;const bytesRead=files.get(key(name)).copy(buffer,offset,position,position+length);position+=bytesRead;return {bytesRead};},close:async()=>{}};},
    readdir:()=>assert.fail('no cache inventory or newest selection'),writeFile:()=>assert.fail('no vendor relocation/install')};
  const readPackagePath=async()=>{lookups++;return root;};
  return {environment,filesystem,readPackagePath,root,selected,names,files,links,key,lookups:()=>lookups,opens:()=>opens,reads:()=>reads};
};

test('desktop copy selection derives the exact vendor ordered four-file hash and verifies existing copy without inventory or writes',async()=>{
  const f=desktopCopyFixture();
  assert.equal(await resolveCodexExecutable(f.environment,{platform:'win32',filesystem:f.filesystem,readPackagePath:f.readPackagePath}),path.win32.join(f.selected,'codex.exe'));
  assert.equal(f.lookups(),2,'native current-user package is read before and after exact hashes');assert.equal(f.opens(),8);
});

test('desktop discovery rejects modified/missing/reparse/retargeted copies and cancels before another file read',async()=>{
  for(const scenario of ['modified','missing','source_link','copy_link','package_change','abort']){
    const f=desktopCopyFixture(),controller=new AbortController();let lookups=0;
    if(scenario==='modified')f.files.set(f.key(path.win32.join(f.selected,'codex.exe')),Buffer.from('other binary'));
    if(scenario==='missing')f.files.delete(f.key(path.win32.join(f.selected,f.names[3])));
    if(scenario==='source_link')f.links.add(f.key(path.win32.join(f.root,'app','resources','codex.exe')));
    if(scenario==='copy_link')f.links.add(f.key(f.selected));
    const readPackagePath=async()=>{lookups++;return scenario==='package_change'&&lookups===2?f.root+'2':f.root;};
    if(scenario==='abort'){const open=f.filesystem.open;f.filesystem.open=async name=>{const handle=await open(name);return {...handle,read:async(...args)=>{
      const result=await handle.read(...args);controller.abort();return result;}};};}
    assert.equal(await resolveCodexExecutable(f.environment,{platform:'win32',filesystem:f.filesystem,readPackagePath,signal:controller.signal}),null,scenario);
    if(scenario==='abort')assert.equal(f.reads(),1);
  }
});

test('fixed AppModel worker protocol exposes only validated available metadata and accepts no path/command selectors',async()=>{
  for(const response of [{schemaVersion:1,state:'available',pathBase64:Buffer.from('C:\\Program Files\\WindowsApps\\Codex_fixture').toString('base64')},
    {schemaVersion:1,state:'unavailable'},{schemaVersion:1,state:'available',pathBase64:'not canonical base64'},
    {schemaVersion:1,state:'available',pathBase64:Buffer.from('C:\\fixture').toString('base64'),canary:'not allowed'}]){
    const spawnProcess=(program,args,settings)=>{assert.equal(program,'signed-native-worker');assert.deepEqual(args,['--codex-package-path']);
      assert.equal(settings.shell,false);assert.deepEqual(settings.stdio,['ignore','pipe','ignore']);assert.equal(settings.env.PATH,'');
      const child=new EventEmitter();child.stdout=new PassThrough();child.kill=()=>{};
      queueMicrotask(()=>{child.stdout.end(JSON.stringify(response)+'\n');child.emit('close',0);});return child;};
    const result=await readWindowsCodexPackagePath({spawnProcess,selectWorker:async()=>({executable:'signed-native-worker'})});
    assert.equal(result,response.state==='available'&&!response.canary&&response.pathBase64!=='not canonical base64'?'C:\\Program Files\\WindowsApps\\Codex_fixture':null);
  }
});

const windowsStandaloneFixture=({modern=true,customHome=false}={})=>{
  const w=path.win32,key=value=>w.normalize(value).toLowerCase();
  const environment={PATH:'',LOCALAPPDATA:'C:\\Users\\Fixture\\AppData\\Local',USERPROFILE:'C:\\Users\\Fixture',
    ...(customHome?{CODEX_HOME:'D:\\Codex profile'}:{})};
  const home=environment.CODEX_HOME??w.join(environment.USERPROFILE,'.codex'),root=w.join(home,'packages','standalone'),releases=w.join(root,'releases');
  const selected=w.join(releases,'0.164.0-x86_64-pc-windows-msvc'),current=w.join(root,'current');
  const visible=w.join(environment.LOCALAPPDATA,'Programs','OpenAI','Codex','bin','codex.exe');
  const executable=w.join(selected,modern?'bin\\codex.exe':'codex.exe');
  const companions=modern?['codex-package.json','bin\\codex.exe','bin\\codex-code-mode-host.exe','codex-path\\rg.exe',
    'codex-resources\\codex-command-runner.exe','codex-resources\\codex-windows-sandbox-setup.exe']
    :['codex.exe','codex-resources\\codex-command-runner.exe','codex-resources\\codex-windows-sandbox-setup.exe','codex-resources\\rg.exe'];
  const directories=new Set([home,root,releases,selected].map(key)),files=new Set(companions.map(name=>key(w.join(selected,name))));
  const resolved=new Map([...directories,...files].map(name=>[name,name]));resolved.set(key(current),selected);resolved.set(key(visible),executable);
  const links=new Set();let reads=0;
  const filesystem={realpath:async name=>{reads++;if(!resolved.has(key(name)))throw Object.assign(new Error('absent'),{code:'ENOENT'});return resolved.get(key(name));},
    stat:async name=>({isFile:()=>files.has(key(name)),isDirectory:()=>directories.has(key(name))}),
    lstat:async name=>({isSymbolicLink:()=>links.has(key(name))}),readdir:()=>assert.fail('resolver must not scan a directory'),
    writeFile:()=>assert.fail('resolver must not change installation/PATH')};
  return {environment,filesystem,root,releases,current,visible,selected,executable,files,resolved,links,key,reads:()=>reads};
};

test('Windows fixed standalone discovery follows only the official selected junction layout with complete companions and keeps PATH priority',async()=>{
  for(const modern of [true,false])for(const customHome of [true,false]){
    const f=windowsStandaloneFixture({modern,customHome});
    assert.equal((await resolveCodexExecutable(f.environment,{platform:'win32',filesystem:f.filesystem,readPackagePath:async()=>null})).toLowerCase(),f.executable.toLowerCase());
    const pathExe='C:\\Tools\\codex.exe';f.environment.PATH='C:\\Tools';f.resolved.set(f.key(pathExe),pathExe);f.files.add(f.key(pathExe));
    assert.equal(await resolveCodexExecutable(f.environment,{platform:'win32',filesystem:f.filesystem,readPackagePath:async()=>null}),pathExe);
  }
});

test('Windows fallback rejects escaped/partial/file-link and concurrently retargeted installs without scanning or launching anything',async()=>{
  for(const scenario of ['escaped','nested','incomplete','file_link','releases_link','retarget','absent','store']){
    const f=windowsStandaloneFixture();let currentReads=0;
    if(scenario==='escaped'||scenario==='store')f.resolved.set(f.key(f.visible),scenario==='store'?'C:\\Program Files\\WindowsApps\\OpenAI.Codex_example\\app\\resources\\codex.exe':'D:\\elsewhere\\codex.exe');
    if(scenario==='nested')f.resolved.set(f.key(f.current),path.win32.join(f.selected,'nested'));
    if(scenario==='incomplete')f.files.delete(f.key(path.win32.join(f.selected,'codex-package.json')));
    if(scenario==='file_link')f.links.add(f.key(f.visible));
    if(scenario==='releases_link')f.links.add(f.key(f.releases));
    if(scenario==='absent')f.resolved.delete(f.key(f.current));
    const realpath=f.filesystem.realpath;f.filesystem.realpath=async name=>{
      if(scenario==='retarget'&&f.key(name)===f.key(f.current)&&++currentReads>1)return path.win32.join(f.releases,'0.165.0-x86_64-pc-windows-msvc');
      return realpath(name);
    };
    assert.equal(await resolveCodexExecutable(f.environment,{platform:'win32',filesystem:f.filesystem,readPackagePath:async()=>null}),null,scenario);
  }
  const f=windowsStandaloneFixture(),controller=new AbortController();controller.abort();
  assert.equal(await resolveCodexExecutable(f.environment,{platform:'win32',filesystem:f.filesystem,readPackagePath:async()=>null,signal:controller.signal}),null);
  assert.equal(f.reads(),0,'an expired original deadline performs no discovery I/O');
});

test('Windows native filesystem accepts only its own synthetic official junctions when the Store app is absent', {skip:process.platform!=='win32'},async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'codex-standalone-discovery-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const environment={PATH:'',LOCALAPPDATA:path.join(directory,'Local'),USERPROFILE:path.join(directory,'User')};
  const root=path.join(environment.USERPROFILE,'.codex','packages','standalone'),selected=path.join(root,'releases','0.164.0-x86_64-pc-windows-msvc');
  const files=['codex-package.json','bin/codex.exe','bin/codex-code-mode-host.exe','codex-path/rg.exe',
    'codex-resources/codex-command-runner.exe','codex-resources/codex-windows-sandbox-setup.exe'];
  for(const name of files){await fs.mkdir(path.dirname(path.join(selected,name)),{recursive:true});await fs.writeFile(path.join(selected,name),'synthetic non-executable fixture');}
  const visible=path.join(environment.LOCALAPPDATA,'Programs','OpenAI','Codex','bin');
  await fs.mkdir(path.dirname(visible),{recursive:true});await fs.symlink(selected,path.join(root,'current'),'junction');
  await fs.symlink(path.join(root,'current','bin'),visible,'junction');
  assert.equal((await resolveCodexExecutable(environment)).toLowerCase(),(await fs.realpath(path.join(selected,'bin','codex.exe'))).toLowerCase());
  await fs.rm(path.join(selected,'codex-package.json'));
  assert.equal(await resolveCodexExecutable(environment),null,'a copied CLI alone is not a standalone runtime');
  // These are synthetic regular files and actual OS junctions, not a real
  // installed Codex CLI, account, executable launch or business acceptance.
});

const fakeServer = (respond) => {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  const requests = [];
  let killed = false;
  child.kill = () => { killed = true; return true; };
  child.stdin.on("data", (chunk) => {
    const request = JSON.parse(chunk.toString());
    requests.push(request);
    queueMicrotask(() => respond(request, child.stdout));
  });
  let options;
  let args;
  const spawnProcess = (_executable, passedArgs, passedOptions) => {
    args = passedArgs;
    options = passedOptions;
    return child;
  };
  return { child, requests, spawnProcess, get killed() { return killed; }, get options() { return options; }, get args() { return args; } };
};
const reply = (output, value) => output.write(`${JSON.stringify(value)}\n`);

test("exact App Server metadata read has no inventory, transcript or model calls", async () => {
  const server = fakeServer((request, output) => {
    if (request.id === 1) reply(output, { id: 1, result: {} });
    if (request.id === 2) {
      const bytes = JSON.stringify({ id: 2, result: { thread: { id, name: "  Новый план  " } } });
      output.write(bytes.slice(0, 9));
      output.write(`${bytes.slice(9)}\n`);
    }
  });
  assert.equal(await readCodexConversationTitle(id, { executable: "/exact/codex", spawnProcess: server.spawnProcess,
    environment: { PATH: "/bin", HOME: "/user", TRELIO_TOKEN: "excluded", OPENAI_API_KEY: "excluded", CODEX_THREAD_ID: "stale" } }), "Новый план");
  assert.deepEqual(server.requests.map((request) => request.method), ["initialize", "initialized", "thread/read"]);
  assert.deepEqual(server.requests[2].params, { threadId: id, includeTurns: false });
  assert.deepEqual(server.options.env, { PATH: "/bin", HOME: "/user" });
  assert.deepEqual(server.args, ["app-server", "--listen", "stdio://"]);
  assert.equal(server.options.shell, false);
  assert.equal(server.options.stdio[2], "ignore");
  assert.equal(server.killed, true);
});

test("Codex project lookup uses the active thread's exact native project without reading turns or listing projects", async () => {
  const projectId = "22222222-2222-4222-8222-222222222222";
  const root = path.resolve("project-root");
  const cwd = path.join(root, "subfolder");
  const server = fakeServer((request, output) => {
    if (request.id === 1) reply(output, { id: 1, result: {} });
    if (request.id === 2) reply(output, { id: 2, result: { thread: { id, projectId, cwd, ephemeral: false,
      environments: [{ environmentId: "local", cwd, runtimeWorkspaceRoots: [root] }], preview: "private fixture" } } });
    if (request.id === 3) reply(output, { id: 3, result: { project: { id: projectId,
      roots: [{ path: path.resolve("unrelated-root") }, { path: root }] } } });
  });
  assert.deepEqual(await readCodexProjectFolder(id, { executable: "/exact/codex", spawnProcess: server.spawnProcess }),
    { projectId, folderPath: root });
  assert.deepEqual(server.requests.map((request) => request.method), ["initialize", "initialized", "thread/read", "project/read"]);
  assert.equal(server.requests[0].params.capabilities.experimentalApi, true);
  assert.deepEqual(server.requests[2].params, { threadId: id, includeTurns: false });
  assert.deepEqual(server.requests[3].params, { projectId });
  assert.equal(server.killed, true);
});

test("Codex project catalog projects only local roots and rejects a truncated inventory", async () => {
  const folderPath = path.resolve("project-root");
  const listing = complete => fakeServer((request, output) => {
    if (request.id === 1) reply(output, { id: 1, result: {} });
    if (request.id === 2) reply(output, { id: 2, result: { nextCursor: "page-two",
      data: [{ id: "local", name: "Local folder", roots: [{ path: folderPath }], metadata: { private: "discard" } },
        { id: "relative", roots: [{ path: "untrusted-relative" }] }] } });
    if (request.id === 3 || request.id === 4) reply(output, { id: request.id,
      result: { data: [], nextCursor: complete ? null : "unfinished" } });
  });
  const server = listing(true);
  assert.deepEqual(await listCodexProjectFolders({ executable: "/exact/codex", spawnProcess: server.spawnProcess }),
    [{ projectId: "local", name: "Local folder", folderPaths: [folderPath] }]);
  assert.deepEqual(server.requests.slice(2).map(({ method, params }) => ({ method, params })), [
    { method: "project/list", params: { limit: 100 } },
    { method: "project/list", params: { limit: 100, cursor: "page-two" } },
  ]);
  assert.equal(server.killed, true);
  const partial = listing(false);
  assert.equal(await listCodexProjectFolders({ executable: "/exact/codex", spawnProcess: partial.spawnProcess }), null);
  assert.equal(partial.requests.filter(request => request.method === "project/list").length, 3);
  assert.equal(partial.killed, true);
});

test("browser-only repair reads the stored directory of a persistent local chat without a project ID", async () => {
  const cwd = path.resolve("already-bound");
  const thread = { id, projectId: null, cwd, ephemeral: false };
  for (const [overrides, expected] of [
    [{}, { folderPath: cwd }],
    [{ projectId: undefined }, null],
    [{ ephemeral: true }, null],
    [{ environments: [{ environmentId: "remote", cwd }] }, null],
    [{ environments: [{ environmentId: "local", cwd: path.dirname(cwd) }] }, null],
  ]) {
    const server = fakeServer((request, output) => {
      if (request.id === 1) reply(output, { id: 1, result: {} });
      if (request.id === 2) reply(output, { id: 2, result: { thread: { ...thread, ...overrides } } });
    });
    assert.deepEqual(await readCodexBrowserBindingFolder(id, { executable: "/exact/codex", spawnProcess: server.spawnProcess }), expected);
    assert.deepEqual(server.requests.map(request => request.method), ["initialize", "initialized", "thread/read"]);
    assert.deepEqual(server.requests[2].params, { threadId: id, includeTurns: false });
  }
});

test("Codex project lookup leaves projectless, remote, inconsistent and ambiguous roots unselected", async () => {
  const projectId = "22222222-2222-4222-8222-222222222222";
  const root = path.resolve("project-root");
  const cwd = path.join(root, "nested", "folder");
  const thread = { id, projectId, cwd, ephemeral: false };
  for (const [overrides, roots, projectRead] of [
    [{ projectId: null }, [root], false],
    [{ ephemeral: true }, [root], false],
    [{ environments: [{ environmentId: "remote", cwd }] }, [root], false],
    [{ environments: [{ environmentId: "local", cwd: root }] }, [root], false],
    [{}, [root, path.join(root, "nested")], true],
    [{}, [path.resolve("unrelated-root")], true],
  ]) {
    const server = fakeServer((request, output) => {
      if (request.id === 1) reply(output, { id: 1, result: {} });
      if (request.id === 2) reply(output, { id: 2, result: { thread: { ...thread, ...overrides } } });
      if (request.id === 3) reply(output, { id: 3, result: { project: { id: projectId,
        roots: roots.map(folderPath => ({ path: folderPath })) } } });
    });
    assert.equal(await readCodexProjectFolder(id, { executable: "/exact/codex", spawnProcess: server.spawnProcess }), null);
    assert.equal(server.requests.some(request => request.method === "project/read"), projectRead);
    assert.equal(server.killed, true);
  }
});

for (const [label, response] of [
  ["wrong exact ID", { thread: { id: "22222222-2222-4222-8222-222222222222", name: "Wrong" } }],
  ["missing name", { thread: { id } }],
  ["empty name", { thread: { id, name: "  " } }],
  ["oversized name", { thread: { id, name: "x".repeat(501) } }],
]) {
  test(`metadata read skips ${label} and cleans up`, async () => {
    const server = fakeServer((request, output) => {
      if (request.id === 1) reply(output, { id: 1, result: {} });
      if (request.id === 2) reply(output, { id: 2, result: response });
    });
    assert.equal(await readCodexConversationTitle(id, { executable: "/exact/codex", spawnProcess: server.spawnProcess }), null);
    assert.equal(server.killed, true);
  });
}

test("timeout, malformed and oversized responses close the optional child", async () => {
  for (const output of [null, "not JSON\n", "null\n", "x".repeat(256 * 1024 + 1)]) {
    const server = fakeServer((_request, stream) => { if (output) stream.write(output); });
    assert.equal(await readCodexConversationTitle(id, { executable: "/exact/codex", spawnProcess: server.spawnProcess, timeoutMs: 10 }), null);
    assert.equal(server.killed, true);
  }
  const controller = new AbortController();
  const server = fakeServer(() => {});
  const pending = readCodexConversationTitle(id, { executable: "/exact/codex", spawnProcess: server.spawnProcess, signal: controller.signal });
  controller.abort();
  assert.equal(await pending, null);
  assert.equal(server.killed, true);
});

test("observed client titles require an exact provider and conversation before encryption", async () => {
  const observedChat = { provider: "multitool", conversationId: id + ":ses_Native", title: "Название" };
  const conversation = { ...snapshot, provider: observedChat.provider, conversationId: observedChat.conversationId };
  for (const other of [{ provider: "opencode-desktop" }, { conversationId: id }]) {
    assert.equal(await syncRunCodexConversationTitle({ observedChat, readConversation: async () => ({ ...conversation, ...other }),
      readTitle: assert.fail, protectTitle: assert.fail, writeTitle: assert.fail }), false);
  }
  let written;
  assert.equal(await syncRunCodexConversationTitle({ observedChat, readConversation: async () => conversation,
    readTitle: assert.fail, protectTitle: async title => title === observedChat.title ? "protected" : assert.fail(),
    writeTitle: async body => { written = body; } }), true);
  assert.deepEqual(written, { conversationId: observedChat.conversationId,
    expectedStateHash: snapshot.expectedStateHash, title: "protected" });
});

test("Claude reads its private title only after the bridge confirms the exact local tab", async () => {
  const observedChat = { provider: "claude", conversationId: "local_" + id, readTitle: async () => "Local title" };
  const conversation = { ...snapshot, provider: observedChat.provider, conversationId: observedChat.conversationId };
  let reads = 0, written;
  const sync = current => syncRunCodexConversationTitle({
    observedChat: { ...observedChat, readTitle: () => { reads++; return observedChat.readTitle(); } },
    readConversation: async () => current, readTitle: assert.fail,
    protectTitle: async title => title, writeTitle: async body => { written = body; },
  });
  assert.equal(await sync({ ...conversation, conversationId: id }), false);
  assert.equal(reads, 0);
  assert.equal(await sync(conversation), true);
  assert.equal(reads, 1);
  assert.equal(written.title, "Local title");
});

test("missing verified locator never starts title discovery", async () => {
  let reads = 0;
  for (const conversation of [null, { ...snapshot, conversationId: "unsupported" }, { ...snapshot, expectedStateHash: null }]) {
    assert.equal(await syncRunCodexConversationTitle({ readConversation: async () => conversation,
      readTitle: async () => { reads++; }, protectTitle: assert.fail, writeTitle: assert.fail }), false);
  }
  assert.equal(reads, 0);
});

test("unchanged title performs no encryption or write; renamed title carries live CAS", async () => {
  let writes = [];
  const options = { readConversation: async () => snapshot,
    readTitle: async (exactId) => { assert.equal(exactId, id); return snapshot.title; },
    protectTitle: async (title) => title,
    writeTitle: async (body) => { writes.push(body); } };
  assert.equal(await syncRunCodexConversationTitle({ ...options, protectTitle: assert.fail }), false);
  assert.deepEqual(writes, []);
  assert.equal(await syncRunCodexConversationTitle({ ...options, readTitle: async () => " Новое название " }), true);
  assert.deepEqual(writes, [{ ...snapshot, title: "Новое название" }]);
});

test("optional denied/old route/CAS/write errors preserve work without replay", async () => {
  let attempts = 0;
  const options = { readConversation: async () => snapshot, readTitle: async () => "Renamed",
    protectTitle: async (title) => title, writeTitle: async () => { attempts++; throw new Error("Ambiguous write"); } };
  assert.equal(await syncRunCodexConversationTitle(options), false);
  assert.equal(attempts, 1);
  for (const stage of ["readConversation", "readTitle", "protectTitle"]) {
    assert.equal(await syncRunCodexConversationTitle({ ...options, [stage]: async () => { throw new Error("Unavailable"); } }), false);
  }
  assert.equal(attempts, 1);
});

test("encrypted renamed title reaches the writer only as existing field-bound ciphertext", async () => {
  const device = await createAgentEncryptionDevice();
  const companyEncryption = { runtime: { company: { id, slug: "acme" },
    scope: { id: "22222222-2222-4222-8222-222222222222", epoch: 1, publicEncryptionJwk: device.publicEncryptionJwk },
    device: { id: "33333333-3333-4333-8333-333333333333" } }, device };
  const title = "Confidential new title";
  let protectedRequest;
  assert.equal(await syncRunCodexConversationTitle({ readConversation: async () => snapshot,
    readTitle: async () => title, protectTitle: async (value) => {
      protectedRequest = await protectLocalActionArguments({ nativeTool: "sync_codex_conversation_titles",
        arguments: { title: value }, companyEncryption });
      return protectedRequest.value.title;
    }, writeTitle: async (body) => {
      assert.match(body.title, /^~e1:[^:]+:title~$/u);
      assert.equal(JSON.stringify(body).includes(title), false);
      assert.equal(JSON.stringify(protectedRequest.payloads).includes(title), false);
      const payload = protectedRequest.payloads[0];
      assert.equal(payload.entityType, "api.browser_mutation");
      const opened = await decryptCompanyPayload({ encryptedPayload: payload,
        scopePrivateKey: device.privateKeys.encryptionPrivateKey, scopePrivateJwk: device.privateBundle.encryptionPrivateJwk });
      assert.equal(opened.values.title, title);
    } }), true);
});

for (const workspace of [
  { scopeType: "task" },
  { scopeType: "project" },
  { scopeType: "company" },
]) {
  const scopeLabel = workspace.scopeType;

  test(`lifecycle ${scopeLabel} transport retries only GET and carries the exact lease`, async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    let failures = 3;
    globalThis.fetch = async (url, options) => {
      requests.push({ url: String(url), ...options });
      if (!options.method && failures-- > 0) throw new TypeError("fixture transport failure");
      if (options.method === "PUT") return new Response("{}", { status: 503 });
      return Response.json({ conversation: snapshot });
    };
    const metadata = { ...workspace, runId: "22222222-2222-4222-8222-222222222222",
      leaseId: "33333333-3333-4333-8333-333333333333", fencingToken: 7 };
    try {
      await synchronizeRunCodexTitle({ metadata, workspaceOrigin: "https://trelio.example.test", token: "fixture",
        readTitle: async (exactId) => { assert.equal(exactId, id); return "Changed"; } });
      assert.equal(requests.length, 5);
      assert.ok(requests.every((request) => request.url === `https://trelio.example.test/api/agent-workspaces/runs/${metadata.runId}/codex-conversation`));
      assert.deepEqual(JSON.parse(requests[4].body), { conversationId: id, expectedStateHash: snapshot.expectedStateHash,
        title: "Changed", leaseId: metadata.leaseId, fencingToken: metadata.fencingToken });
      requests.length = 0;
      globalThis.fetch = async () => { requests.push({}); return new Response("{}", { status: 404 }); };
      await synchronizeRunCodexTitle({ metadata, workspaceOrigin: "https://trelio.example.test", token: "fixture", readTitle: assert.fail });
      assert.equal(requests.length, 1);
    } finally { globalThis.fetch = originalFetch; }
  });

  test(`lifecycle ${scopeLabel} without a verified conversation never reads a local title or writes`, async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (url, options) => {
      requests.push({ url: String(url), ...options });
      return Response.json({ conversation: null });
    };
    try {
      await synchronizeRunCodexTitle({ metadata: { ...workspace, runId: id, leaseId: id, fencingToken: 1 },
        workspaceOrigin: "https://trelio.example.test", token: "fixture", readTitle: assert.fail });
      assert.equal(requests.length, 1);
      assert.equal(requests[0].method, undefined);
      assert.equal(requests[0].url, `https://trelio.example.test/api/agent-workspaces/runs/${id}/codex-conversation`);
    } finally { globalThis.fetch = originalFetch; }
  });

  test(`lifecycle ${scopeLabel} E2EE uploads a signed title payload before sending only its marker`, async () => {
    const originalFetch = globalThis.fetch;
    const device = await createAgentEncryptionDevice();
    const companyEncryption = { runtime: { company: { id, slug: "acme" },
      scope: { id: "22222222-2222-4222-8222-222222222222", epoch: 1, publicEncryptionJwk: device.publicEncryptionJwk },
      device: { id: "33333333-3333-4333-8333-333333333333" } }, device };
    const requests = [];
    globalThis.fetch = async (url, options) => {
      requests.push({ url: String(url), ...options });
      return options.method ? Response.json({ syncedCount: 1 }) : Response.json({ conversation: { ...snapshot, title: null } });
    };
    try {
      await synchronizeRunCodexTitle({ metadata: { ...workspace, runId: id, leaseId: id, fencingToken: 1 },
        workspaceOrigin: "https://e2ee.trelio.ru", token: "fixture", companyEncryption, readTitle: async () => "Private new title" });
      assert.equal(requests.length, 3);
      assert.equal(requests[1].url, "https://e2ee.trelio.ru/api/agent-workspaces/encryption/payloads");
      assert.equal(requests[2].method, "PUT");
      const payload = JSON.parse(requests[1].body).payloads[0];
      assert.equal(payload.entityType, "api.browser_mutation");
      assert.ok(payload.signature);
      assert.equal(JSON.parse(requests[2].body).title, `~e1:${payload.entityId}:title~`);
      assert.ok(requests.every((request) => !request.body?.includes("Private new title")));
    } finally { globalThis.fetch = originalFetch; }
  });
}
