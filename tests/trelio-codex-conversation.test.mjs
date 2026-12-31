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
import { readCodexConversationTitle, readCodexProjectFolder, readCodexBindingFolder, listCodexProjectFolders, createCodexFolderProject, syncRunCodexConversationTitle,resolveCodexExecutable,readWindowsCodexPackagePath,buildCodexEnvironment } from "../host-runtime/scripts/trelio-codex-conversation.mjs";
import { protectLocalActionArguments } from "../host-runtime/scripts/trelio-local-context.mjs";
import { createAgentEncryptionDevice, decryptCompanyPayload } from "../host-runtime/scripts/trelio-company-encryption.mjs";
import { synchronizeRunCodexTitle, retainLoadedCodexPluginInstallation, migrateHumanCodexHookComponent,
  inspectHumanCodexHookComponent, readCodexPluginUpdateInventory, startLoadedCodexPluginPreservation,
  updateCodexPluginMarketplace, readCodexPluginPublishedRef } from "../host-runtime/scripts/trelio-workspace.mjs";
import { confirmFolderChatBrowser } from "../host-runtime/scripts/trelio-codex-conversation.mjs";
import http from 'node:http';
import {randomUUID} from 'node:crypto';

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

test("actual Codex reads, writes and verifies the task and opens a card in the original turn after a startup catalogue timeout",
 { skip: !process.env.TRELIO_TEST_CODEX_CLI, timeout: 150_000 }, async t => {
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
  // A frozen first list must also let Codex select an actual UI tool. The
  // upstream only defines the operation when the runtime checks it by name.
  const card = { name: "render_control_decision", arguments: { ...task, decision: "automation",
    controlId: id, action: "Check the fixture reply", runAt: "2031-01-04T15:00:00+03:00", clientRequestId: "fixture-check" } };
  const review = "show_change_proposal";
  const cardResource = "ui://trelio/change-proposal/v20.html";
  const seed = { operation: card.name, original: card.arguments, companySlug: task.companySlug,
    clientRequestId: card.arguments.clientRequestId, grant: "fixture-iframe-only" };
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
    'const card = ' + JSON.stringify(card) + ';',
    'const seed = ' + JSON.stringify(seed) + ';',
    'const cardResource = ' + JSON.stringify(cardResource) + ';',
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
    '      if (toolNames.includes(card.name)) {',
    '        assert.equal(readRecovery, false);',
    '        return [{ name: card.name, inputSchema: { type: "object" },',
    '          _meta: { ui: { resourceUri: cardResource } } }];',
    '      }',
    '      if (toolNames.includes("change_app_action")) {',
    '        return [{ name: "change_app_action", inputSchema: { type: "object" },',
    '          _meta: { ui: { visibility: ["app"] } } }];',
    '      }',
    '      if (toolNames.includes(fixtureWrite.name)) {',
    '        assert.equal(readRecovery, false);',
    '        return [{ name: fixtureWrite.name, inputSchema: { type: "object" }, annotations: { readOnlyHint: false } }];',
    '      }',
    '      return fixtureReads.filter(read => toolNames.includes(read.name)).map(({ name }) => ({',
    '        name, inputSchema: { type: "object" }, _meta: { "trelio/readRecovery": 1 },',
    '        annotations: { readOnlyHint: true, destructiveHint: false } }));',
    '    },',
    '    listResources: async () => ({ resources: [{ name: "fippo-change-proposal", uri: cardResource }] }),',
    '    async readResource(uri) {',
    '      assert.equal(uri, cardResource); record("resource", uri);',
    '      return { contents: [{ uri, mimeType: "text/html;profile=mcp-app", text: "<div>fixture-control</div>" }] };',
    '    },',
    '    connect() { throw new Error("Unexpected OAuth"); },',
    '    async call(name, args) {',
    '      let result;',
    '      if (name === card.name) {',
    '        assert.deepEqual(args, card.arguments);',
    '        record("card", name, args);',
    '        return { content: [{ type: "text", text: "fixture-review-pending" }],',
    '          _meta: { "fippo/change": seed } };',
    '      } else if (name === "change_app_action") {',
    '        record("action", name, args);',
    '        assert.equal(args.grant, seed.grant);',
    '        result = args.action === "open" ? { state: "pending" } : { state: "answered", choice: args.draft };',
    '      } else if (name === fixtureWrite.name) {',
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
  { tool: "trelio_read", arguments: { name: verification.name, arguments: verification.arguments }, expected: verification.expected },
  { tool: "trelio_call_tool", arguments: card, expected: review },
  { tool: review, arguments: card, expected: "fixture-review-pending" }];
  const absentNativeNames = [...reads, write, verification, card].map(({ name }) => name);
  const searched = new Set();
  let step = 0, responseFailure;
  const server = http.createServer(async (req, res) => {
    try {
      assert.equal(req.url, "/v1/responses");
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const data = JSON.parse(Buffer.concat(chunks));
      assert.doesNotMatch(JSON.stringify(data.input), /fixture-iframe-only/u);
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
    "args = " + JSON.stringify([mcpScript]), "startup_timeout_sec = 120", "required = true",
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
        assert.ok([localTool, "trelio_call_tool", review].includes(selected));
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
      input: [{ type: "text", text: "Read task 7, the fixture skill, registry and accepted Workspace in Trelio. Replace the exact task description with fixture-verified-result and read it back. Show the control review card.", textElements: [] }] });
    const finished = await live(completed.promise);
    if (responseFailure) throw responseFailure;
    assert.equal(finished.threadId, thread.id);
    assert.equal(finished.turn.id, turn.id);
    assert.equal(finished.turn.status, "completed", JSON.stringify(finished.turn.error));
    assert.ok(messages.some(message => message.method === "item/completed"
      && message.params.turnId === turn.id && message.params.item.type === "agentMessage"
      && message.params.item.text === finalText));
    assert.equal(step, steps.length);
    assert.deepEqual(approvals, [localTool, "trelio_call_tool", "trelio_call_tool", review]);
    assert.deepEqual(JSON.parse(await fs.readFile(taskResult, "utf8")), {
      locator: verification.arguments, description: write.arguments.descriptionText,
    });
    // Exercise the same App Server that owns the frozen chat. The native
    // iframe reads its document and requests state outside the model turn.
    const rendered = messages.find(message => message.method === "item/completed" && message.params.turnId === turn.id
      && message.params.item.type === "mcpToolCall" && message.params.item.tool === review)?.params.item.result;
    assert.deepEqual(rendered?._meta?.["fippo/change"], seed);
    assert.equal(rendered._meta.ui.resourceUri, cardResource);
    const scope = { server: "trelio_runtime", threadId: thread.id };
    const uri = "ui://trelio/codex-review/v1/change-proposal.html";
    const resource = await request("mcpServer/resource/read", { ...scope, uri });
    assert.equal(resource.contents[0].uri, uri);
    assert.equal(resource.contents[0].text, "<div>fixture-control</div>");
    const open = { ...rendered._meta["fippo/change"], action: "open" };
    const answer = { ...open, action: "apply", draft: { approved: false } };
    const state = await request("mcpServer/tool/call", { ...scope, tool: "change_app_action", arguments: open });
    assert.equal(state.structuredContent.state, "pending");
    const receipt = await request("mcpServer/tool/call", { ...scope, tool: "change_app_action", arguments: answer });
    assert.deepEqual(receipt.structuredContent, { state: "answered", choice: answer.draft });
    assert.deepEqual((await fs.readFile(mcpEvents, "utf8")).trim().split("\n").map(line => JSON.parse(line)), [
      ["start"], ["full"], ["timeout", "TRELIO_CODEX_CATALOG_TIMEOUT"],
      ...reads.flatMap(({ name, arguments: args }) => [
        ["exact", [name], true], ["prepare", "mcp__trelio__" + name], ["read", name, args],
      ]), ["local", localTool, localArguments],
      ["exact", [write.name], false], ["prepare", "mcp__trelio__" + write.name], ["write", write.name, write.arguments],
      ["exact", [verification.name], true], ["prepare", "mcp__trelio__" + verification.name],
      ["read", verification.name, verification.arguments],
      ["exact", [card.name], false], ["exact", [card.name], false],
      ["prepare", "mcp__trelio__" + card.name], ["card", card.name, card.arguments],
      ["resource", cardResource],
      ...[open, answer].flatMap(args => [["exact", ["change_app_action"], false], ["action", "change_app_action", args]]),
    ]);
    t.diagnostic("Verified task, card resource and App decision via native " + (searched.size ? "tool search" : "tool exposure"));
  } catch (error) {
    t.diagnostic(stderr);
    t.diagnostic(await fs.readFile(mcpEvents, "utf8").catch(() => "No MCP events"));
    throw responseFailure ?? error;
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
   readPublishedRef:args=>readCodexPluginPublishedRef({...args,readGit:async argv=>{
     const value=await execute('git',argv,{cwd:root,env:environment,timeout:60_000});return {stdout:value.stdout,stderr:value.stderr};}})};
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
   const timer=setTimeout(()=>{fail('timeout');child.kill();},60_000);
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
     // Require a clean shutdown too. A reply followed by timeout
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
  {skip:process.platform!=='win32',timeout:120_000},async t=>{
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
    const timer=setTimeout(()=>finish('closed native MCP fixture timeout'),45_000);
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
    await fs.writeFile(path.join(home,'config.toml'),`[mcp_servers.synthetic_cmd]\ncommand = ${JSON.stringify(launcher)}\nstartup_timeout_sec = 30\n`);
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

test("a cold project catalog can finish after the old metadata deadline", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = fakeServer((request, output) => {
    if (request.id === 2) reply(output, { id: 2, result: { data: [], nextCursor: null } });
  });
  const listing = listCodexProjectFolders({ executable: "/exact/codex", spawnProcess: server.spawnProcess });
  // Simulate a cold initialize. An empty, fully verified catalog is different
  // from a killed process returning null, even if both offer no choices.
  t.mock.timers.tick(20_000);
  assert.equal(server.killed, false);
  reply(server.child.stdout, { id: 1, result: {} });
  assert.deepEqual(await listing, []);
  assert.equal(server.killed, true);
});

test("creating a project uses one private exact root and a stable key without granting trust", async () => {
  const root = path.resolve("private folder & Юникод");
  const create = async folder => {
    const server = fakeServer((request, output) => {
      if (request.id === 1) reply(output, { id: 1, result: {} });
      if (request.id === 2) reply(output, { id: 2, result: { project: {
        id: "new", roots: [{ path: folder }], extra: "private",
      } } });
    });
    const result = await createCodexFolderProject(folder, { executable: "/exact/codex",
      environment: { PATH: "/bin", CODEX_THREAD_ID: "old", OPENAI_API_KEY: "excluded" }, spawnProcess: server.spawnProcess });
    assert.deepEqual(result, { projectId: "new", folderPaths: [folder], name: path.basename(folder) });
    assert.equal(server.options.shell, false);
    assert.deepEqual(server.args, ["app-server", "--listen", "stdio://"]);
    assert.deepEqual(server.options.env, { PATH: "/bin" });
    assert.deepEqual(server.requests.map(item => item.method), ["initialize", "initialized", "project/create"]);
    assert.equal(server.requests[0].params.capabilities.experimentalApi, true);
    const { idempotencyKey, ...parameters } = server.requests[2].params;
    assert.deepEqual(parameters, { name: path.basename(folder), roots: [{ path: folder }] });
    assert.ok(server.killed);
    return idempotencyKey;
  };
  const first = await create(root);
  assert.equal(first, await create(root));
  assert.notEqual(first, await create(path.join(root, "other")));
  assert.equal(await createCodexFolderProject("relative", { spawnProcess: () => assert.fail("Unsafe path") }), null);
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
    assert.deepEqual(await readCodexBindingFolder(id, { executable: "/exact/codex", spawnProcess: server.spawnProcess }), expected);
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
