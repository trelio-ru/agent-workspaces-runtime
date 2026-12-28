import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { observeClaudeLocalMcpCall } from "../host-runtime/scripts/trelio-runtime-attestation.mjs";
import { claudeDelivery, claudeSubscriptionTarget } from "../host-runtime/scripts/trelio-subscription-claude.mjs";

const event = { id: randomUUID(), text: "Fippo. Синтетическое событие " + randomUUID() };

// Same JSONL shape as Claude Code --resume. Never read the developer's
// profile or resolve a real executable in this suite.
async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "fippo-claude-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const cwd = path.join(root, "project");
  const config = path.join(root, "profile");
  const sessions = path.join(config, "sessions");
  const sessionId = randomUUID();
  const file = path.join(config, "projects", cwd.replace(/[^A-Za-z0-9]/gu, "-"), sessionId + ".jsonl");
  for (const directory of [cwd, sessions, path.dirname(file)]) await fs.mkdir(directory, { recursive: true });
  const target = { kind: "claude-code", threadId: sessionId, directory: cwd, config };
  const row = (type, fields = {}) => ({ type, uuid: randomUUID(), sessionId, cwd, isSidechain: false, ...fields });
  const user = row("user", { message: { role: "user", content: event.text } });
  const reply = row("assistant", { parentUuid: user.uuid, message: {
    role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "Done" }],
  } });
  const append = (...rows) => fs.appendFile(file, rows.map(item => JSON.stringify(item) + "\n").join(""));
  const idle = row("assistant", { message: reply.message });
  const resolve = async () => "fake-cli";
  return { file, target, sessions, user, reply, append, idle, row, resolve };
}

test("Claude Code binds the session observed by the local tool call, not a model-selected UUID", async t => {
  const { target, append, row } = await fixture(t);
  const environment = { CLAUDE_CONFIG_DIR: target.config, CLAUDE_PROJECT_DIR: target.directory,
    CLAUDE_CODE_SESSION_ID: target.threadId };
  const metadata = { "claudecode/toolUseId": "toolu_local_watch" };
  await append(row("assistant", { effort: "high", message: {
    model: "claude-sonnet-4-6", role: "assistant",
    content: [{ type: "tool_use", id: metadata["claudecode/toolUseId"], name: "watch_task_events" }],
  } }));
  const evidence = await observeClaudeLocalMcpCall({ environment, metadata, timeoutMs: 0 });
  assert.ok(evidence);
  assert.deepEqual(claudeSubscriptionTarget(evidence, environment), target);
  assert.equal(claudeSubscriptionTarget({ ...evidence, sessionId: "latest" }, environment), null);
  assert.equal(claudeSubscriptionTarget({ ...evidence, observation: { clientFamily: "claude-code" } }, environment), null);
  assert.equal(claudeSubscriptionTarget(null, environment), null);
});

test("Claude --resume acknowledges a linked attachment chain once, including after a lost response", async t => {
  const { target, user, idle, reply, append, row, resolve } = await fixture(t);
  await append(idle);
  const attachments = ["agent_listing_delta", "skill_listing", "total_tokens_reminder"].reduce((rows, type) =>
    [...rows, row("attachment", { parentUuid: rows.at(-1)?.uuid ?? user.uuid, attachment: { type } })], []);
  let fences = 0;
  const adapter = claudeDelivery({ resolve, run: async (file, observedTarget, payload) => {
    assert.equal(fences, 1);
    assert.equal(file, "fake-cli");
    assert.deepEqual(observedTarget, target);
    assert.deepEqual(payload, event);
    await append(user, ...attachments, { ...reply, parentUuid: attachments.at(-1).uuid });
    throw new Error("lost response");
  } });
  const send = () => adapter.enqueue(target, event, () => { fences++; });
  await assert.rejects(send(), /lost response/u);
  assert.deepEqual(await adapter.reconcile(target, event), { status: "consumed" });
  assert.deepEqual(await adapter.wake(target, [{ ...event, queuedId: event.id }]), { consumed: [event.id] });
  assert.equal(await send(), event.id);
  assert.equal(fences, 1);
});

test("Claude Code does not claim a receipt from process exit, other branches or API errors", async t => {
  const { target, user, idle, reply, append, row, resolve } = await fixture(t);
  const adapter = claudeDelivery({ resolve, run: async () => {} });
  await append(idle);
  await assert.rejects(adapter.enqueue(target, event, () => {}), /TARGET_UNAVAILABLE/u);
  assert.deepEqual(await adapter.reconcile(target, event), { status: "unknown" });
  await append(row("queue-operation", { operation: "enqueue", content: event.text }));
  assert.deepEqual(await adapter.reconcile(target, event), { status: "queued", queuedId: event.id });
  await append(user, { ...reply, isSidechain: true }, { ...reply, sessionId: randomUUID() },
    { ...reply, parentUuid: randomUUID() }, { ...reply, isApiErrorMessage: true });
  assert.deepEqual(await adapter.wake(target, [{ ...event, queuedId: event.id }]), { consumed: [] });
});

test("Claude waits for a closed writer and confirmed end_turn in this exact project", async t => {
  const { target, idle, reply, user, append, sessions, file, resolve, row } = await fixture(t);
  let fences = 0;
  const adapter = claudeDelivery({ resolve, run: async () => append(user, reply) });
  const send = () => adapter.enqueue(target, event, () => { fences++; });
  await assert.rejects(send(), /TARGET_UNAVAILABLE/u);
  for (const tail of [
    { ...idle, cwd: path.join(target.directory, "moved") }, { ...idle, sessionId: randomUUID() },
    { ...idle, isApiErrorMessage: true }, { ...idle, message: { ...idle.message, stop_reason: null } },
    { ...idle, message: { ...idle.message, stop_reason: "tool_use" } },
    row("user", { message: { role: "user", content: "unrelated" } }),
    row("queue-operation", { operation: "enqueue", content: "other queued input" }),
  ]) {
    await append(idle, tail);
    await assert.rejects(send(), /TARGET_UNAVAILABLE/u);
  }
  await append(idle);
  const registry = path.join(sessions, process.pid + ".json");
  await fs.writeFile(registry, JSON.stringify({ pid: process.pid, sessionId: target.threadId }));
  await assert.rejects(send(), /TARGET_UNAVAILABLE/u);
  await fs.writeFile(registry, JSON.stringify({ pid: process.pid, sessionId: randomUUID() }));
  await fs.appendFile(file, '{"type":');
  await assert.rejects(send(), SyntaxError);
  await fs.appendFile(file, '"last-prompt"}\n');
  assert.equal(fences, 0);
  assert.equal(await send(), event.id);
  assert.equal(fences, 1);
  assert.deepEqual(await adapter.reconcile(target, event), { status: "consumed" });
});
