import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import os from "node:os";
import test from "node:test";
import {
  codexSubscriptionTarget, createCodexSubscriptionDelivery,
} from "../host-runtime/scripts/trelio-subscription-codex.mjs";

const target = codexSubscriptionTarget({ threadId: randomUUID() });
const event = () => ({ id: randomUUID(), text: "Новое входящее 🚲", queuedId: randomUUID() });
const receipt = item => ({ id: item.queuedId, clientUserMessageId: item.id, input: [{ type: "text", text: item.text }] });

// Exercise the real pipe and process lifetime without launching Codex or
// opening a local profile. Two independent request id spaces deliberately
// collide. Delayed and missing resume responses must not cut a turn short.
const runFixture = async ({ mode, pages, turns }) => {
  const { createInterface } = await import("node:readline");
  const reply = value => process.stdout.write(JSON.stringify(value) + "\n");
  let complete = true, remaining = pages.length;
  process.stdin.on("end", () => { if (!complete) process.exitCode = 7; });
  createInterface({ input: process.stdin }).on("line", line => {
    const { id, method, params } = JSON.parse(line);
    const success = result => reply({ id, result });
    const refuse = () => reply({ id, error: { code: -32000, message: "PRIVATE DIAGNOSTIC" } });
    if (!method || method === "initialized") return;
    if (method === "initialize") {
      if (mode === "initFailed") return refuse();
      return success({});
    }
    if (method === "thread/queue/add") {
      if (mode === "lost") process.exit(1);
      const value = { id, result: { queuedSubmission: {
        id: pages[0].data[0].id, input: params.input, clientUserMessageId: params.clientUserMessageId,
      } } };
      const submission = value.result.queuedSubmission;
      if (mode === "wrongText") submission.input[0].text += "!";
      if (mode === "wrongClient") submission.clientUserMessageId = "another";
      if (mode === "wrongId") submission.id = "not-a-uuid";
      const bytes = Buffer.from(JSON.stringify(value) + "\n");
      const mid = bytes.indexOf("🚲") + 1;
      process.stdout.write(bytes.subarray(0, mid));
      return setTimeout(() => process.stdout.write(bytes.subarray(mid)), 5);
    }
    if (method === "thread/queue/list") return success(pages[pages.length - remaining--]);
    if (method === "thread/turns/list") return success({ data: turns });
    if (method !== "thread/resume") return refuse();
    if (mode === "busy") return refuse();
    const threadId = params.threadId;
    complete = false;
    const notify = (name, index, thread = threadId) => reply({
      method: "turn/" + name, params: { threadId: thread, turn: { id: "turn-" + index } },
    });
    const start = i => {
      notify("started", i);
      notify("completed", i, "unrelated-thread");
      notify("completed", i + 20);
      setTimeout(() => {
        complete = i === pages[0].data.length;
        notify("completed", i);
        if (!complete) setTimeout(() => start(i + 1), 5);
      }, 10);
    };
    // A headless client must not approve, ignore, or misread this as an RPC result.
    reply({ id, method: "item/commandExecution/requestApproval", params: {} });
    if (mode === "early" || mode === "lostReply") start(1);
    else setTimeout(() => start(1), 5);
    if (mode !== "lostReply") success({ thread: { id: threadId, status: { type: "idle" } } });
  });
};

function fixture({ mode, queued = [], after = [], turns = [], nextCursor = null } = {}) {
  const calls = [], children = [], resolved = [];
  const environment = {
    HOME: os.tmpdir(), USERPROFILE: os.tmpdir(), LOCALAPPDATA: os.tmpdir(),
    SystemRoot: process.env.SystemRoot, PATH: "untrusted",
    CODEX_THREAD_ID: randomUUID(), CODEX_APP_RUNTIME_CLI_PATH: "foreign",
    OPENAI_API_KEY: "fixture", NODE_OPTIONS: "untrusted", TRELIO_TOKEN: "fixture",
  };
  const delivery = createCodexSubscriptionDelivery({
    environment,
    resolveExecutable: async input => { resolved.push(input); return mode === "notInstalled" ? null : "bundled"; },
    spawnProcess(executable, args, options) {
      const config = { mode, pages: [{ data: queued, nextCursor }, { data: after }], turns };
      const script = "(" + runFixture.toString() + ")(" + JSON.stringify(config) + ")";
      const child = spawn(process.execPath, ["--input-type=module", "--eval", script], options);
      const record = { executable, args, options };
      children.push(record);
      child.once("exit", code => { record.code = code; });
      const write = child.stdin.write.bind(child.stdin);
      child.stdin.write = (...args) => {
        calls.push(JSON.parse(args[0]));
        return write(...args);
      };
      return child;
    },
  });
  return { delivery, calls, children, resolved,
    methods: () => calls.filter(c => c.method && c.method !== "initialized").map(c => c.method) };
}

test("registration accepts only the current native UUID and records no process or profile", async () => {
  const foreign = { CODEX_THREAD_ID: randomUUID(), CODEX_APP_RUNTIME_CLI_PATH: "/other" };
  assert.deepEqual(codexSubscriptionTarget({ threadId: target.threadId.toUpperCase(), env: foreign }), target);
  assert.throws(() => codexSubscriptionTarget({ env: foreign }), { code: "TRELIO_SUBSCRIPTION_CODEX_TARGET_UNAVAILABLE" });
  const f = fixture();
  await assert.rejects(f.delivery.wake({ kind: "codex", threadId: "wrong" }, [event()]));
  assert.equal(f.resolved.length, 0);
});

test("single exact queue/add follows the durable fence and excludes inherited credentials, IDs and path overrides", async () => {
  const item = event(), f = fixture({ queued: [receipt(item)] });
  const id = await f.delivery.enqueue({ ...target, cli: "/other" }, item, async () => {
    await new Promise(resolve => setImmediate(resolve));
    f.calls.push({ method: "fence" });
  });
  assert.equal(id, item.queuedId);
  assert.deepEqual(f.resolved, [{ LOCALAPPDATA: os.tmpdir(), USERPROFILE: os.tmpdir(), CODEX_HOME: undefined }]);
  assert.deepEqual(f.methods(), ["initialize", "fence", "thread/queue/add"]);
  assert.deepEqual(f.calls.at(-1).params, {
    threadId: target.threadId, clientUserMessageId: item.id, input: receipt(item).input,
  });
  const [{ executable, args, options }] = f.children;
  assert.equal(executable, "bundled");
  assert.deepEqual(args, ["app-server", "--listen", "stdio://"]);
  assert.equal(options.shell, false);
  assert.equal(options.windowsHide, true);
  assert.equal(options.stdio[2], "ignore");
  for (const key of ["CODEX_THREAD_ID", "CODEX_APP_RUNTIME_CLI_PATH", "NODE_OPTIONS", "TRELIO_TOKEN", "OPENAI_API_KEY"])
    assert.equal(options.env[key], undefined);
});

test("pre-send errors preserve the fence, lost or mismatched receipts never repeat add", async () => {
  for (const mode of ["notInstalled", "initFailed", "failedFence", "lost", "wrongClient", "wrongText", "wrongId"]) {
    const item = event(), f = fixture({ mode, queued: [receipt(item)] });
    let attempts = 0;
    await assert.rejects(f.delivery.enqueue(target, item, async () => {
      attempts++;
      if (mode === "failedFence") throw Error("PRIVATE DIAGNOSTIC");
    }), error => /^TRELIO_SUBSCRIPTION_CODEX_[A-Z_]+$/u.test(error.message));
    assert.equal(attempts, ["notInstalled", "initFailed"].includes(mode) ? 0 : 1, mode);
    assert.equal(f.methods().filter(m => m === "thread/queue/add").length, mode === "failedFence" ? 0 : attempts, mode);
  }
});

test("reconciliation uses positive native evidence and never sends, resumes or trusts a quote", async () => {
  const item = event(), row = receipt(item);
  const queued = fixture({ queued: [row] });
  assert.deepEqual(await queued.delivery.reconcile(target, item), { status: "queued", queuedId: item.queuedId });
  assert.deepEqual(queued.methods(), ["initialize", "thread/queue/list"]);
  const exact = { type: "userMessage", clientId: item.id, content: row.input };
  for (const candidate of [exact, { ...exact, clientId: randomUUID() }, { ...exact, type: "agentMessage" },
    { ...exact, content: [{ type: "text", text: item.text + " quoted" }] }]) {
    const f = fixture({ turns: [{ items: [candidate] }] });
    assert.deepEqual(await f.delivery.reconcile(target, item), { status: candidate === exact ? "consumed" : "unknown" });
    assert.deepEqual(f.methods(), ["initialize", "thread/queue/list", "thread/turns/list"]);
  }
});

test("only a complete queue of exact receipts can wake the original thread", async () => {
  const item = event(), row = receipt(item), missing = event();
  for (const options of [
    { queued: [row], nextCursor: "more" }, { queued: [row, receipt(event())] },
    { queued: [{ ...row, clientUserMessageId: randomUUID() }] },
    { queued: [{ ...row, input: [{ type: "text", text: "edited" }] }] },
    { queued: [row], mode: "busy" },
  ]) {
    const f = fixture(options);
    const result = await f.delivery.wake(target, [item, missing]);
    assert.deepEqual(result.consumed, options.nextCursor ? [] : [missing.id]);
    assert.deepEqual(f.methods(), options.mode === "busy"
      ? ["initialize", "thread/queue/list", "thread/resume"] : ["initialize", "thread/queue/list"]);
  }
  const f = fixture();
  assert.deepEqual((await f.delivery.wake(target, [item])).consumed, [item.id]);
  assert.deepEqual(f.methods(), ["initialize", "thread/queue/list"]);
});

test("one private writer survives early, late and lost replies until both exact completions, then checks removal", async () => {
  const items = [event(), event()];
  for (const mode of ["early", "late", "lostReply"]) {
    const f = fixture({ mode, queued: items.map(receipt), after: [receipt(items[1])] });
    const result = await f.delivery.wake(target, items);
    assert.deepEqual(result.consumed, [items[0].id]);
    assert.equal(f.children.length, 1);
    assert.equal(f.children[0].code, 0);
    assert.deepEqual(f.methods(), ["initialize", "thread/queue/list", "thread/resume", "thread/queue/list"]);
    assert.deepEqual(f.calls.find(c => c.method === "thread/resume").params, { threadId: target.threadId, excludeTurns: true });
    assert.equal(f.calls.find(c => c.error)?.error.code, -32601);
  }
});
