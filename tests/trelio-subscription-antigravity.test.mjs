import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { antigravityDelivery, antigravityHook, consumeAntigravityReceipt, startAntigravityHost }
  from "../host-runtime/scripts/trelio-subscription-antigravity.mjs";
import { ensurePrivateDirectory } from "../host-runtime/scripts/trelio-workspace.mjs";
import { authorizeTaskWatch } from "../host-runtime/scripts/trelio-task-events.mjs";
import { handleLocalMcpMessage } from "../host-runtime/scripts/trelio-remote-mcp.mjs";

const origin = "https://example.invalid";
const name = "watch_task_events";
const command = { action: "start", companySlug: "example", projectSlug: "test", taskNumber: 1, mode: "once", events: ["file"] };
async function setup(t) {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "fippo-anti-")));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const directory = path.join(home, "private");
  await ensurePrivateDirectory(directory);
  const threadId = randomUUID();
  const target = { kind: "antigravity", threadId };
  const transcriptPath = path.join(home, ".gemini", "antigravity", "brain", threadId,
    ".system_generated", "logs", "transcript.jsonl");
  await fs.mkdir(path.dirname(transcriptPath), { recursive: true });
  await fs.writeFile(transcriptPath, "");
  const frame = { conversationId: threadId, rootConversationId: threadId, transcriptPath,
    hookEventName: "PreToolUse", toolCall: { name: "mcp_fippo-remote-skills_" + name, args: command } };
  return { home, directory, target, frame };
}

test("App hook identifies one top-level chat only, and binds the exact clean arguments once", async t => {
  const f = await setup(t);
  const hook = patch => antigravityHook({ ...f.frame, ...patch }, f);
  for (const patch of [{ rootConversationId: randomUUID() }, { transcriptPath: "/other" },
    { toolCall: { name: "mcp_fake_" + name, args: command } }, { hookEventName: "PostToolUse" }]) {
    assert.deepEqual(await hook(patch), {});
  }
  const sign = async () => ({ ...command, ...(await hook()).overwrite });
  const use = (input, extra) => consumeAntigravityReceipt({ directory: f.directory, input, name, ...extra });
  // Race independently repeated calls for one nonce. APFS can report
  // two successful concurrent unlinks, so the claim must precede reads.
  for (let i = 0; i < 10; i++) {
    const signed = await sign();
    const copies = Array.from({ length: 8 }, () => structuredClone(signed));
    const results = await Promise.all(copies.map(copy => use(copy)));
    assert.deepEqual(results.filter(Boolean), [f.target]);
    for (const clean of copies) assert.deepEqual(clean, command);
  }
  assert.equal(await use({ ...await sign(), taskNumber: 2 }), null);
  assert.equal(await use(await sign(), { now: Date.now() + 360_000 }), null);
  assert.deepEqual(await fs.readdir(f.directory), []);
});

test("lazy MCP binds every provider, preserves the original argument representation and leaves permissions alone", async t => {
  const f = await setup(t);
  for (const skillId of ["email-imap-smtp", "telegram-mtproto", "whatsapp-web"]) {
    for (const encoded of [true, false]) {
      const input = { schemaVersion: 1, operation: "skill_run", parameters: { skillId, arguments: ["watch", "list"] } };
      const toolCall = { name: "call_mcp_tool", args: { ServerName: "fippo-remote-skills",
        ToolName: "continue_fippo_workspace_action", Arguments: encoded ? JSON.stringify(input) : input } };
      const output = await antigravityHook({ ...f.frame, toolCall }, f);
      assert.deepEqual(Object.keys(output), ["overwrite"]);
      const args = output.overwrite.Arguments;
      const clean = encoded ? JSON.parse(args) : args;
      assert.deepEqual(await consumeAntigravityReceipt({ name: "continue_trelio_workspace_action",
        input: clean, directory: f.directory }), f.target);
      assert.deepEqual(clean, input);
    }
  }
});

test("Antigravity sidecar fences the only send, keeps argv separate and never replays on uncertainty or restart", async t => {
  const f = await setup(t);
  const order = [];
  const event = { id: randomUUID(), text: "Fippo. Событие \"quoted\" $HOME" };
  const client = antigravityDelivery({ ...f, origin });
  const resolve = async () => "/fixture/agentapi";
  const run = async (file, args, opts) => {
    assert.equal(file, await resolve());
    assert.equal(opts.shell, false);
    assert.deepEqual(args, ["send-message", f.target.threadId, event.text]);
    order.push("send");
  };
  const start = () => startAntigravityHost({ ...f, origin, resolve, run });
  let stop = await start();
  try {
    const fence = async () => { order.push("commit"); };
    await assert.rejects(client.enqueue({ ...f.target, threadId: randomUUID() }, event, fence));
    const queuedId = await client.enqueue(f.target, event, fence);
    assert.deepEqual(order, ["commit", "send"]);
    assert.equal((await client.reconcile(f.target, event)).status, "consumed");
    await stop();
    await assert.rejects(client.enqueue(f.target, event, fence));
    stop = await start();
    assert.equal((await client.reconcile(f.target, event)).status, "unknown");
    assert.deepEqual(await client.wake(f.target, [{ ...event, queuedId }]), { consumed: [event.id] });
    assert.deepEqual(order, ["commit", "send"]);
  } finally { await stop(); }
});

test("MCP client name, public arguments and stale meta cannot select a subscription target", async () => {
  const clientInfo = { name: "antigravity" };
  const loadCatalogPermissions = async () => ({});
  const send = (method, params, watchClient) => handleLocalMcpMessage({ jsonrpc: "2.0", id: 3, method, params },
    { origin, clientInfo, watchClient, loadCatalogPermissions, runTaskWatch: () => assert.fail("unexpected call") });
  const list = async family => (await send("tools/list", {}, family)).result.tools.some(item => item.name === name);
  assert.equal(await list(), false);
  assert.equal(await list("antigravity"), true);
  for (const watchClient of ["antigravity", "multitool", "opencode-desktop"]) {
    const response = await send("tools/call", { name, arguments: command, _meta: { threadId: randomUUID() } }, watchClient);
    assert.equal(response.result.isError, true);
  }
});

test("all native task grants recheck the task with the same minimal family and chat identity", async () => {
  const locator = { companySlug: "test", projectSlug: "test", taskNumber: 1 };
  const ids = { companyId: randomUUID(), projectId: randomUUID(), taskId: randomUUID(), userId: randomUUID(), memberId: randomUUID() };
  for (const kind of ["claude-code", "deepseek-harness", "multitool", "opencode-desktop", "antigravity"]) {
    const runtimeSessionId = ["claude-code", "deepseek-harness"].includes(kind) ? randomUUID() : undefined;
    const threadId = ["multitool", "opencode-desktop"].includes(kind) ? "ses_abc" :
      (kind === "deepseek-harness" ? "session-" : "") + randomUUID();
    const target = { kind, threadId, directory: "must not leave device" };
    let count = 0;
    const post = async body => {
      assert.deepEqual(body, { ...locator, ...(runtimeSessionId && { runtimeSessionId }),
        subscription: { clientFamily: kind, threadId, ...(count ? { grant: "one" } : {}) },
        ...(count ? { cursor: "stable" } : { authorizeOnly: true }) });
      count++;
      return { ...ids, subscriptionGrant: "one" };
    };
    const context = await authorizeTaskWatch({ target, locator, runtimeSessionId }, post);
    await context.run("stable");
    assert.equal(count, 2);
  }
});
