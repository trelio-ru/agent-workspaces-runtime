import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  deepseekSubscriptionDelivery, deepseekSubscriptionTarget, startDeepseekSubscriptionHost,
} from "../host-runtime/scripts/trelio-subscription-deepseek.mjs";
import { subscriptionHost, subscriptionIpcDelivery } from "../host-runtime/scripts/trelio-runtime-chat-binding.mjs";
import { ensurePrivateDirectory } from "../host-runtime/scripts/trelio-workspace.mjs";
import { applyHarnessAdapter, handleLocalMcpMessage, harnessToolName } from "../host-runtime/scripts/trelio-remote-mcp.mjs";

const origin = "https://watch.invalid";
const target = deepseekSubscriptionTarget({ threadId: "session-" + randomUUID() });
const event = { id: randomUUID(), text: "Fippo. Событие " + randomUUID() };
const queued = { ...event, queuedId: event.id };
const denied = { message: "SUBSCRIPTION_HOST_UNAVAILABLE" };

async function temporary(t) {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "fippo-dsh-")));
  await ensurePrivateDirectory(directory);
  const disposers = [];
  t.after(async () => {
    for (const dispose of disposers.reverse()) await dispose();
    await fs.rm(directory, { force: true, recursive: true });
  });
  return { directory, disposers };
}

// Model the two independent Harness projections: an item pending in the
// durable inbox and an exact user/message appended only as the turn starts.
function harness() {
  const id = target.threadId;
  const events = [], calls = [], registry = { list: () => [{ sessionIds: [id] }], archivedSessionIds: [] };
  const append = (type, data) => events.push({ seq: events.length, type, data });
  const session = {
    header: { id }, inheritedEventCount: 0, firstLiveSeq: 0,
    snapshotEvents: from => events.slice(from),
    requestHeader: () => ({ config: { provider: "deepseek", model: "v4", reasoningEffort: "high" } }),
  };
  const inbox = {
    nextTurn: [], nextStep: [],
    remove(key) {
      const index = this.nextTurn.findIndex(item => item.id === key);
      if (index < 0) return false;
      this.nextTurn.splice(index, 1);
      return true;
    },
  };
  const agent = {
    id, session, inbox, status: "running",
    followup(message) {
      assert.equal(Object.isFrozen(message.content[0]), true);
      calls.push(message);
      inbox.nextTurn.push(message);
      append("agent/inbox/spliced", { inserted: [message] });
    },
  };
  const services = {
    workspaceRegistry: registry, agents: new Map([[id, agent]]),
    sessions: { get: key => key === id ? session : undefined, flush: async value => value === session },
    sessionController: { resolveAgent: async key => key === id ? { agent } : { error: "not-found" } },
  };
  const ctx = { get: name => services[name] };
  return { ctx, agent, session, services, registry, inbox, events, append, calls };
}

async function setup(t) {
  const state = harness();
  const { directory, disposers } = await temporary(t);
  const options = { ctx: state.ctx, origin, directory };
  const start = async () => {
    const dispose = await startDeepseekSubscriptionHost(options);
    disposers.push(dispose);
    return dispose;
  };
  return { ...state, directory, start, stop: await start(), adapter: deepseekSubscriptionDelivery(options) };
}

test("Harness restores the exact chat, queues without steering and verifies its own user input", async t => {
  const { agent, services, adapter, calls, inbox, append, session } = await setup(t);
  services.agents.clear();
  services.sessionController.resolveAgent = async key => {
    assert.equal(key, agent.id);
    services.agents.set(key, agent);
    return { agent };
  };
  let attempts = 0;
  assert.equal(await adapter.enqueue(target, event, () => { attempts++; }), event.id);
  assert.equal(attempts, 1);
  assert.deepEqual(calls, [{
    id: event.id, role: "user", source: { kind: "schedule" }, content: [{ type: "text", text: event.text }],
  }]);
  assert.deepEqual(await adapter.reconcile(target, event), { status: "queued", queuedId: event.id });
  assert.deepEqual(await adapter.wake(target, [queued]), { consumed: [] });
  const message = inbox.nextTurn.shift();
  append("user/message", message);
  session.inheritedEventCount = 2; // A fork's copied history cannot confirm delivery.
  append("assistant/message", message);
  assert.deepEqual(await adapter.reconcile(target, event), { status: "unknown" });
  append("user/message", message);
  assert.deepEqual(await adapter.wake(target, [{ ...queued, queuedId: randomUUID() }]), { consumed: [] });
  assert.deepEqual(await adapter.wake(target, [{ ...queued, text: "changed" }]), { consumed: [] });
  assert.deepEqual(await adapter.wake(target, [queued]), { consumed: [event.id] });
  assert.equal(calls.length, 1);
});

test("lost persistence ACK never repeats send; a restarted idle Harness resumes only its confirmed queue", async t => {
  const { agent, session, services, adapter, events, calls, inbox, stop, start } = await setup(t);
  services.sessions.flush = async () => false;
  await assert.rejects(adapter.enqueue(target, event, () => {}), denied);
  await stop();
  await assert.rejects(adapter.reconcile(target, event), denied);
  await start();
  services.sessions.flush = async () => true;
  session.firstLiveSeq = events.length;
  agent.status = "idle";
  assert.deepEqual(await adapter.reconcile(target, event), { status: "queued", queuedId: event.id });
  assert.equal(calls.length, 1);
  await adapter.wake(target, [queued]);
  await adapter.wake(target, [queued]);
  assert.equal(calls.length, 2);
  assert.equal(inbox.nextTurn.length, 1);
  assert.equal(calls[0], calls[1]);
  inbox.nextTurn.length = 0; // user cancelled the previously acknowledged prompt
  assert.deepEqual(await adapter.wake(target, [queued]), { consumed: [] });
  assert.equal(calls.length, 2);
});

test("missing, ambiguous, archived, subagent and detached chats cannot receive an event", async t => {
  const { adapter, services, registry, session, calls } = await setup(t);
  let attempts = 0;
  const send = (to = target) => adapter.enqueue(to, event, () => { attempts++; });
  await assert.rejects(send({ ...target, threadId: "session-" + randomUUID() }), denied);
  await assert.rejects(send({ ...target, threadId: "../not-a-session" }), denied);
  const list = registry.list;
  registry.list = () => [...list(), ...list()];
  await assert.rejects(send(), denied);
  registry.list = list;
  registry.archivedSessionIds.push(target.threadId);
  await assert.rejects(send(), denied);
  registry.archivedSessionIds.length = 0;
  session.header.origin = "subagent";
  await assert.rejects(send(), denied);
  delete session.header.origin;
  assert.equal(attempts, 0);
  await assert.rejects(adapter.enqueue(target, event, () => { services.agents.clear(); }), denied);
  await assert.rejects(send(), denied);
  assert.equal(attempts, 0);
  assert.equal(calls.length, 0);
});

test("owner-only IPC works when embedded by value; cancellation, stale capability and wrong scope fail closed", async t => {
  const { directory, disposers } = await temporary(t);
  const encoded = Buffer.from("export " + subscriptionHost.toString()).toString("base64");
  const embedded = await import("data:text/javascript;base64," + encoded);
  const options = { directory, origin, kind: "fixture", scope: "project-A" };
  const to = { ...target, kind: options.kind };
  const sent = [];
  const start = async () => {
    const dispose = await embedded.subscriptionHost({
      ...options, prepare: () => ({ send: payload => { sent.push(payload); return payload.id; } }),
    });
    disposers.push(dispose);
    return dispose;
  };
  const send = (overrides = {}, fence = () => {}) =>
    subscriptionIpcDelivery({ ...options, ...overrides }).enqueue(to, event, fence);
  const first = await start();
  await assert.rejects(send({ scope: "project-B" }), denied);
  await assert.rejects(send({ origin: "https://another.invalid" }), denied);
  await assert.rejects(send({}, () => { throw new Error("cancelled"); }), denied);
  const second = await start();
  await first();
  const entries = await fs.readdir(directory);
  assert.equal(entries.length, 1);
  const marker = path.join(directory, entries[0]);
  assert.deepEqual(Object.keys(JSON.parse(await fs.readFile(marker, "utf8"))), ["capability"]);
  if (process.platform !== "win32") {
    assert.equal((await fs.stat(marker)).mode & 0o777, 0o600);
    await fs.chmod(marker, 0o644);
    await assert.rejects(send(), denied);
    await fs.chmod(marker, 0o600);
  }
  assert.equal(await send(), event.id);
  assert.deepEqual(sent, [event]);
  await second();
  await assert.rejects(send(), denied);
  assert.deepEqual(await fs.readdir(directory), []);
});

test("native task and skill dispatch use the observed Desktop owner; a CLI never offers a watch", async t => {
  const { directory, disposers } = await temporary(t);
  const { ctx, agent } = harness();
  const tools = new Map(), watches = [], observed = [], skills = [];
  const runtimeSessionId = randomUUID();
  Object.assign(ctx, {
    tools: { register(tool) { tools.set(tool.name, tool); return () => tools.delete(tool.name); } },
    inject() {}, effect(setup) { disposers.push(setup()); },
  });
  const options = {
    subscriptionDirectory: directory,
    connection: { listTools: async () => [] },
    prepare: async request => {
      observed.push(request);
      return { ...request.input, runtimeSessionProof: { runtimeSessionId } };
    },
    localMessage: (message, local) => {
      if (message.params?.name === "continue_trelio_workspace_action") {
        skills.push(local.subscriptionTarget);
        return { result: { content: [{ type: "text", text: "fixture" }] } };
      }
      return handleLocalMcpMessage(message, { ...local, loadCatalogPermissions: async () => null,
        runTaskWatch: async request => { watches.push(request); return { ok: true }; } });
    },
  };
  const name = method => harnessToolName("trelio_remote_skills", method);
  const task = name("watch_task_events");
  await applyHarnessAdapter(ctx, { ...options, desktopNavigation: null });
  assert.equal(tools.has(task), false);
  assert.deepEqual(await fs.readdir(directory), []);
  let current = agent.id;
  await applyHarnessAdapter(ctx, { ...options, desktopNavigation: { hasSession: key => key === current } });
  const execution = { agent, signal: new AbortController().signal };
  const args = { action: "list", companySlug: "fixture", projectSlug: "test", taskNumber: 1 };
  await tools.get(task).execute({ ...args, runtimeSessionProof: { runtimeSessionId: "fake" } }, execution);
  assert.deepEqual(watches[0].target, target);
  assert.equal(watches[0].runtimeSessionId, runtimeSessionId);
  assert.equal(observed[0].desktop, true);
  assert.equal(observed[0].sessionId, agent.id);
  assert.deepEqual(observed[0].input, args);
  await assert.rejects(tools.get(task).execute({ ...args, threadId: randomUUID() }, execution));
  const skill = tools.get(name("continue_trelio_workspace_action"));
  await skill.execute({ operation: "skill_run", parameters: { skillId: "telegram-mtproto", arguments: ["watch", "start"] } }, execution);
  current = "session-" + randomUUID();
  await skill.execute({ operation: "skill_run", parameters: { skillId: "telegram-mtproto", arguments: ["watch", "start"] } }, execution);
  assert.deepEqual(skills, [target, undefined]);
  await assert.rejects(tools.get(task).execute(args, execution));
  assert.equal(watches.length, 1);
});
