import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, appendFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { observeClaudeLocalMcpCall } from "../host-runtime/scripts/trelio-runtime-attestation.mjs";
import { createClaudeLocalMcpHandler, createDesktopOAuthMcpHandler } from "../host-runtime/scripts/trelio-remote-mcp.mjs";
import { prepareClaudeLocalMcpToolArguments, requireClaudeLocalMcpObservation } from "../host-runtime/scripts/trelio-runtime-session.mjs";

const sessionId = "eade04ea-88be-4a7a-b8e9-9b3f61196087";
const clientInfo = { name: "claude-code" };
const metadata = id => ({ "claudecode/toolUseId": `toolu_${id}` });
const frame = (method, params) => ({ jsonrpc: "2.0", id: 1, method, params });
const localEnv = { CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli" };

test("both Claude stdio lanes reject Cowork and Code Cloud before dispatch", async () => {
  for (const lane of ["remote", "local"]) {
    let dispatches = 0;
    const dispatch = () => ++dispatches;
    for (const [mode, extra, info, allowed] of [
      ["CLI", {}, clientInfo, true],
      ["Desktop Local", { CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_HOST_SESSION_ID: "local_" + sessionId }, clientInfo, true],
      ["Code Cloud", { CLAUDE_CODE_REMOTE: "true" }, clientInfo, false],
      ["Desktop cloud", { CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_HOST_SESSION_ID: "remote_" + sessionId }, clientInfo, false],
      ["Cowork", { CLAUDE_CODE_ENTRYPOINT: "cowork" }, clientInfo, false],
      ["Hosted connector", { CLAUDECODE: "" }, { name: "claude-ai" }, false],
    ]) {
      const handle = createClaudeLocalMcpHandler({ lane, environment: { ...localEnv, ...extra }, remote: dispatch, local: dispatch });
      const before = dispatches;
      const result = await handle(frame("initialize", { clientInfo: info }));
      if (!allowed) assert.equal(result.error.message, "FIPPO_CLAUDE_CODE_LOCAL_REQUIRED", mode);
      assert.equal(dispatches - before, Number(allowed), mode);
    }
  }
});

test("Claude Local reads the exact current tool use, even if other models and efforts occur nearby", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "fippo-claude-admission-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const cwd = path.join(home, "project");
  const environment = { ...localEnv, CLAUDE_PROJECT_DIR: cwd, CLAUDE_CODE_SESSION_ID: sessionId,
    CLAUDE_CONFIG_DIR: path.join(home, "claude"), CLAUDE_EFFORT: "max" };
  await mkdir(cwd);
  const directory = path.join(environment.CLAUDE_CONFIG_DIR, "projects", cwd.replace(/[^A-Za-z0-9]/gu, "-"));
  await mkdir(directory, { recursive: true });
  const transcript = path.join(directory, sessionId + ".jsonl");
  const row = (id, model, effort, recordedSession = sessionId) => JSON.stringify({
    type: "assistant", sessionId: recordedSession, effort, message: { model,
      content: [{ type: "tool_use", id: metadata(id)["claudecode/toolUseId"], input: { effort: "max" } }] },
  }) + "\n";
  await writeFile(transcript, row("a", "claude-sonnet-5", "low") + row("b", "claude-opus-5", "high")
    + row("c", "claude-opus-5", "low") + row("c", "claude-opus-5", "max", "another-session")
    + row("withoutEffort", "claude-opus-5", undefined));
  const observe = (id, timeoutMs = 0) => observeClaudeLocalMcpCall({ metadata: metadata(id), environment, timeoutMs });
  for (const [id, modelId, effortLevel] of [
    ["a", "claude-sonnet-5", "low"], ["b", "claude-opus-5", "high"], ["c", "claude-opus-5", "low"],
  ]) {
    const { observation } = await observe(id);
    assert.equal(observation.source, "claude_mcp");
    assert.equal(observation.modelId, modelId);
    assert.equal(observation.effortLevel, effortLevel);
  }
  assert.equal(await observe("other"), null);
  assert.equal(await observe("withoutEffort"), null);
  const waiting = observe("delayed", 1_000);
  await appendFile(transcript, row("delayed", "claude-opus-5", "medium"));
  assert.equal((await waiting).observation.effortLevel, "medium");
});

test("protected remote calls strip supplied proof and withhold requests until native preparation succeeds", async () => {
  const sends = [];
  const preparations = [];
  const args = { companySlug: "test" };
  const remote = createDesktopOAuthMcpHandler("claude-code", {
    claudeLocal: true,
    connect: () => ({
      listTools: async () => [{ name: "get_task" }, { name: "list_companies" }],
      call: async (name, input) => { sends.push({ name, input }); return { content: [] }; },
    }),
    prepare: async ({ metadata: observedMeta, toolName, input }) => {
      preparations.push({ observedMeta, toolName, input });
      if (toolName.endsWith("__list_companies")) return prepareClaudeLocalMcpToolArguments({ toolName, input });
      if (!observedMeta) return requireClaudeLocalMcpObservation({ environment: {} });
      return { ...input, runtimeSessionProof: { signature: "from-runtime" } };
    },
  });
  const handle = createClaudeLocalMcpHandler({ lane: "remote", environment: localEnv, remote });
  await handle(frame("initialize", { clientInfo }), { clientInfo });
  const call = (name, meta) => handle(frame("tools/call", { name,
    arguments: { ...args, runtimeSessionProof: { signature: "authored" } }, _meta: meta }), { clientInfo });
  const denied = await call("get_task");
  assert.equal(denied.result.structuredContent.code, "TRELIO_RUNTIME_OBSERVATION_REQUIRED");
  assert.equal(sends.length, 0);
  await call("get_task", metadata("fresh"));
  await call("list_companies");
  assert.deepEqual(preparations[1], { observedMeta: metadata("fresh"), toolName: "mcp__trelio__get_task", input: args });
  assert.deepEqual(sends, [
    { name: "get_task", input: { ...args, runtimeSessionProof: { signature: "from-runtime" } } },
    { name: "list_companies", input: args },
  ]);
});
