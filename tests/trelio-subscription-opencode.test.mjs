import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  multiToolSubscriptionDelivery, multiToolSubscriptionTarget,
  openCodeSubscriptionDelivery as opencode, openCodeSubscriptionTarget,
} from "../host-runtime/scripts/trelio-subscription-opencode.mjs";
import {
  buildMultiToolExtensionSource, MULTITOOL_CHAT_RECEIPT_FIELD, MULTITOOL_SKILL_RECEIPT_FIELD,
} from "../host-runtime/scripts/trelio-folder-onboarding.mjs";
import { executeTrelioWorkspaceActionOperation } from "../host-runtime/scripts/trelio-local-context.mjs";
import { consumeMultiToolSkillCallReceipt, ensurePrivateDirectory } from "../host-runtime/scripts/trelio-workspace.mjs";
import {
  createKimiLocalMcpHandler, createMultiToolConnection, handleLocalMcpMessage, handleToolCall,
} from "../host-runtime/scripts/trelio-remote-mcp.mjs";

const sessionId = "ses_Primary1";
const event = { id: randomUUID(), text: "Fippo. Тестовое событие." };
const messageID = "msg_" + event.id.replaceAll("-", "");
const origin = "https://fippo.example";

async function temporary(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "fippo-delivery-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

async function nativeService(t) {
  const root = await temporary(t);
  const previous = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = root;
  const password = randomUUID();
  const native = { inbox: [], writes: [], version: "2.6.6",
    session: { id: sessionId, time: { created: 123 }, location: { directory: root }, projectID: "fixture" } };
  const server = http.createServer(async (req, res) => {
    assert.equal(req.headers.authorization, "Basic " + Buffer.from("opencode:" + password).toString("base64"));
    const reply = (value, status = 200) => res.writeHead(status).end(JSON.stringify(value));
    const base = "/api/session/" + sessionId;
    if (req.url === "/api/info") return reply({ version: native.version, pid: process.pid });
    if (req.url === base) return reply({ data: native.session });
    if (req.url === base + "/inbox") return reply({ data: native.inbox });
    if (req.url === base + "/message/" + messageID) {
      return native.history ? reply({ data: native.history }) : reply({}, 404);
    }
    if (req.url !== base + "/prompt" || req.method !== "POST") return reply({}, 404);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    native.writes.push(body);
    const receipt = { id: body.id, sessionID: sessionId, type: "user",
      payload: { text: body.text }, delivery: body.delivery };
    native.inbox.push(receipt);
    if (native.loseReply) return res.destroy();
    reply({ data: receipt });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    if (previous === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = previous;
    await new Promise(resolve => server.close(resolve));
  });
  native.file = path.join(root, "opencode", "service.json");
  await fs.mkdir(path.dirname(native.file));
  await fs.writeFile(native.file, JSON.stringify({ version: native.version, pid: process.pid,
    url: "http://127.0.0.1:" + server.address().port, password }), { mode: 0o600 });
  native.target = await openCodeSubscriptionTarget({ sessionId });
  return native;
}

test("OpenCode v2 queues in the exact session and never submits twice after an ambiguous response", async t => {
  const native = await nativeService(t);
  const { target } = native;
  assert.equal(target.kind, "opencode-desktop");
  // The background service need not inherit the desktop XDG profile.
  process.env.XDG_STATE_HOME = path.join(target.directory, "unrelated-state");
  native.loseReply = true;
  let fences = 0;
  await assert.rejects(opencode.enqueue(target, event, () => { fences++; }), /TARGET_UNAVAILABLE/u);
  assert.equal(fences, 1);
  const queued = { ...event, queuedId: messageID };
  assert.deepEqual(await opencode.reconcile(target, event), { status: "queued", queuedId: messageID });
  assert.deepEqual(await opencode.wake(target, [queued]), { consumed: [] });
  native.inbox = [];
  native.history = { id: messageID, text: event.text, type: "assistant" };
  assert.deepEqual(await opencode.reconcile(target, event), { status: "unknown" });
  native.history.type = "user";
  assert.deepEqual(await opencode.wake(target, [queued]), { consumed: [event.id] });
  assert.deepEqual(await opencode.reconcile(target, event), { status: "consumed" });
  assert.deepEqual(native.writes, [{ id: messageID, text: event.text, delivery: "queue", resume: true }]);
});

test("OpenCode refuses stale, archived, moved, child, or ambiguous targets before the send fence", async t => {
  const native = await nativeService(t);
  const { target, session } = native;
  let fences = 0;
  const send = () => opencode.enqueue(target, event, () => { fences++; });
  for (const changed of [{ id: "ses_other" }, { parentID: "ses_parent" }, { time: { created: 123, archived: 10 } },
    { location: { directory: os.tmpdir() } }, { projectID: "other" }, { time: { created: 999 } }]) {
    native.session = { ...session, ...changed };
    await assert.rejects(send(), /TARGET_UNAVAILABLE/u);
  }
  native.session = session;
  native.inbox.push({ type: "user" });
  await assert.rejects(send(), /TARGET_UNAVAILABLE/u);
  native.inbox = [];
  native.version = "2.6.7";
  await assert.rejects(send(), /TARGET_UNAVAILABLE/u);
  native.version = "2.6.6";
  await assert.rejects(opencode.enqueue(target, event, () => { throw new Error("cancelled"); }), /cancelled/u);
  assert.equal(fences, 0);
  assert.equal(native.writes.length, 0);
  assert.equal(await send(), messageID);
  assert.equal(fences, 1);
  await fs.writeFile(native.file, JSON.stringify({ pid: process.pid, version: "2.6.6",
    url: "http://example.invalid:1234", password: "not-a-real-registration" }));
  await assert.rejects(openCodeSubscriptionTarget({ sessionId }), /TARGET_UNAVAILABLE/u);
});

async function customProject(t) {
  const folder = await temporary(t);
  const directory = path.join(folder, "private");
  await ensurePrivateDirectory(directory);
  const scope = { companySlug: "fixture", projectSlug: "apples" };
  const source = buildMultiToolExtensionSource(directory, folder, origin);
  const { createTrelioMultiToolExtension } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
  const native = { session: { id: sessionId, directory: folder, title: "private" }, statuses: {}, writes: [] };
  const hooks = createTrelioMultiToolExtension({ client: { session: {
    get: async ({ path }) => ({ data: path.id === sessionId ? native.session : null }),
    status: async () => ({ data: native.statuses }),
    promptAsync: async input => {
      native.writes.push(input);
      return { response: { status: 204 } };
    },
    message: async ({ path }) => ({ data: path.id === sessionId && path.messageID === messageID ? native.message : null }),
  } } }, scope, "fippo");
  native.dispose = () => hooks.event({ event: { type: "server.instance.disposed", properties: { directory: folder } } });
  t.after(native.dispose);
  native.directory = directory;
  native.sign = async (name, input, wrapped = false) => {
    const args = { ...input, [MULTITOOL_CHAT_RECEIPT_FIELD]: "untrusted" };
    await hooks["tool.execute.before"]({ tool: "fippo_" + (wrapped ? "fippo_call_tool" : name),
      sessionID: sessionId, callID: randomUUID() }, { args: wrapped ? { name, arguments: args } : args });
    return args;
  };
  native.observe = async (name, input, wrapped = false) => {
    const args = await native.sign(name, input, wrapped);
    const receipt = args[MULTITOOL_CHAT_RECEIPT_FIELD];
    if (!receipt) return null;
    const chat = await consumeMultiToolSkillCallReceipt(receipt, input, { directory, chatOpen: true });
    assert.equal(await consumeMultiToolSkillCallReceipt(receipt, input, { directory, chatOpen: true }), null);
    assert.deepEqual(chat, { directory: folder, sessionId, scope });
    if (input.operation === "skill_run") {
      const owner = await consumeMultiToolSkillCallReceipt(args[MULTITOOL_SKILL_RECEIPT_FIELD], input, { directory });
      assert.match(owner, /^[a-f0-9]{64}$/u);
    }
    return multiToolSubscriptionTarget(chat);
  };
  native.adapter = multiToolSubscriptionDelivery({ origin, directory });
  return native;
}

test("MultiTool observes both call shapes and verifies consumption through the exact signed project", async t => {
  const native = await customProject(t);
  const { adapter } = native;
  const target = await native.observe("watch_task_events", { action: "start" });
  const skill = { schemaVersion: 1, operation: "skill_run", parameters: { skillId: "whatsapp-web", arguments: ["watch", "start"] } };
  assert.deepEqual(await native.observe("continue_fippo_workspace_action", skill, true), target);
  let fences = 0;
  const submit = () => adapter.enqueue(target, event, () => { fences++; });
  native.statuses = { [sessionId]: { type: "busy" } };
  await assert.rejects(submit(), /HOST_UNAVAILABLE/u);
  native.statuses = {};
  native.session.parentID = "ses_parent";
  await assert.rejects(submit(), /HOST_UNAVAILABLE/u);
  assert.equal(await native.observe("watch_task_events", { action: "start" }), null);
  delete native.session.parentID;
  assert.equal(fences, 0);
  assert.equal(await submit(), messageID);
  assert.equal(fences, 1);
  assert.deepEqual(await adapter.reconcile(target, event), { status: "unknown" });
  native.message = { info: { id: messageID, sessionID: sessionId, role: "assistant" },
    parts: [{ type: "text", text: event.text }] };
  assert.deepEqual(await adapter.wake(target, [{ ...event, queuedId: messageID }]), { consumed: [] });
  native.message.info.role = "user";
  assert.deepEqual(await adapter.wake(target, [{ ...event, queuedId: messageID }]), { consumed: [event.id] });
  assert.deepEqual(native.writes, [{ path: { id: sessionId }, body: { messageID, parts: native.message.parts } }]);
  await native.dispose();
  await assert.rejects(submit(), /HOST_UNAVAILABLE/u);
  assert.equal(fences, 1);
});

const name = "watch_task_events";
const input = { action: "start", companySlug: "fixture", projectSlug: "apples", taskNumber: 35,
  mode: "continuous", events: ["comment", "completed"] };
const loadCatalogPermissions = async () => ({ companySkillManagement: true });

test("OpenCode local MCP exposes task watches and uses only this call's observed session", async t => {
  const native = await nativeService(t);
  const calls = [];
  const handler = createKimiLocalMcpHandler({ nativeClient: "opencode-desktop" });
  const send = (method, params) => handler({ jsonrpc: "2.0", id: 1, method, params },
    { origin, loadCatalogPermissions, runTaskWatch: async args => { calls.push(args); return { ok: true }; } });
  const listed = await send("tools/list");
  assert.equal(listed.result.tools.filter(tool => tool.name === name).length, 1);
  const watch = (session, args = input) => send("tools/call", {
    name, arguments: args, _meta: { "ai.opencode/sessionID": session },
  });
  assert.equal(JSON.parse((await watch(sessionId)).result.content[0].text).ok, true);
  for (const wrong of [undefined, [sessionId], "ses_other"]) assert.equal((await watch(wrong)).result.isError, true);
  assert.equal((await watch(sessionId, { ...input, threadId: sessionId })).result.isError, true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].target, native.target);
  assert.equal(calls[0].runtimeSessionId, undefined);
  assert.deepEqual(calls[0].selection.input.filter.events, input.events);
});

test("MultiTool MCP consumes the signed task watch receipt once before invoking the local handler", async t => {
  const project = await customProject(t);
  const calls = [];
  const connection = createMultiToolConnection({
    origin, loadCatalogPermissions, native: { listTools: async () => [] },
    consumeChatReceipt: (receipt, args) => consumeMultiToolSkillCallReceipt(receipt, args,
      { directory: project.directory, chatOpen: true }),
    local: createKimiLocalMcpHandler({ kimiRoutes: false,
      localMessage: (message, options) => handleLocalMcpMessage(message, { ...options,
        runTaskWatch: async args => { calls.push(args); return { ok: true }; },
      }),
    }),
  });
  t.after(() => connection.close());
  assert.equal((await connection.listTools()).filter(tool => tool.name === name).length, 1);
  const signed = await project.sign(name, input, true);
  const result = await connection.call(name, signed);
  assert.equal(JSON.parse(result.content[0].text).ok, true);
  assert.doesNotMatch(JSON.stringify(result), /ses_Primary1|scopeHash|_trelioMultiToolChatOpen/u);
  assert.equal((await connection.call(name, signed)).isError, true);
  assert.equal((await connection.call(name, input)).isError, true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].target, await project.observe(name, input));
  assert.equal(calls[0].runtimeSessionId, undefined);
  assert.deepEqual(calls[0].selection.input.filter.events, input.events);
});


test("native watch and guide actions carry private target evidence to the skill bridge on this call only", async t => {
  const native = await nativeService(t);
  const received = [];
  const handler = createKimiLocalMcpHandler({ nativeClient: "opencode-desktop" });
  const callTool = (base, tool, input, context) => handleToolCall(base, tool, input, { ...context,
    workspaceActionOperation: (url, action, options) => executeTrelioWorkspaceActionOperation(url, action, { ...options,
      runBridge: async (_url, args, child) => {
        received.push({ args, target: child.subscriptionTarget });
        return { stdout: "{}", stderr: "", exitCode: 0 };
      } }),
  });
  const invoke = (skillId, args, observed = true) => handler({ jsonrpc: "2.0", id: 3, method: "tools/call", params: {
    name: "continue_trelio_workspace_action", ...(observed && { _meta: { "ai.opencode/sessionID": sessionId } }),
    arguments: { schemaVersion: 1, operation: "skill_run", parameters: { companyId: randomUUID(), releaseId: randomUUID(),
      skillId, arguments: args } },
  } }, { origin, callTool });
  for (const skillId of ["email-imap-smtp", "telegram-mtproto", "whatsapp-web"]) {
    await invoke(skillId, ["--local-account", randomUUID(), "watch", "list"]);
    assert.deepEqual(received.at(-1)?.target, native.target);
    assert.equal(received.at(-1).args.includes(sessionId), false);
    await invoke(skillId, ["guides"]);
    assert.deepEqual(received.at(-1).target, native.target);
    await invoke(skillId, ["watch", "list"], false);
    assert.deepEqual(received.at(-1).target, { kind: "opencode-desktop" });
    await invoke(skillId, ["search", "watch"]);
    assert.equal(received.at(-1).target, undefined);
  }
  assert.equal(received.length, 12);
});
