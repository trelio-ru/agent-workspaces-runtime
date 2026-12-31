import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { appendFileSync } from "node:fs";
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath as fsRealpath,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  detectAgentRuntimeAttestation,
  readCodexTurnContext,
  resolveRuntimeClientSessionId,
} from "../host-runtime/scripts/trelio-runtime-attestation.mjs";
import {
  buildRuntimeSessionProof,
  cleanupStaleRuntimeSessions,
  currentCodexSubscriptionSession,
  formatRuntimeHookFailure,
  isProtectedTrelioToolName,
  observeClaudeDesktopLocalSession, readClaudeDesktopTitle,
  recoverHookHostRuntimeUpgrade,
  resolveTrelioMcpToolName,
} from "../host-runtime/scripts/trelio-runtime-session.mjs";
import {
  RUNTIME_PENDING_STATE_MAX_AGE_MILLISECONDS,
  RUNTIME_STATE_LOCK_STALE_MILLISECONDS,
} from "../host-runtime/scripts/trelio-runtime-session-limits.mjs";
import {
  buildLocalProposalRouteMarker,
  resolveNativeProposalRouteMarkerPaths,
  resolveSelectedLocalProposalRouteMarkerPaths,
} from "../host-runtime/scripts/trelio-proposal-route-guard.mjs";
import {
  ensurePrivateDirectory,
  resolveWorkspaceBridgeConfigDirectory,
  writePrivateJsonFile,
} from "../host-runtime/scripts/trelio-workspace.mjs";
import { readDiagnosticJournal } from "../host-runtime/scripts/trelio-diagnostic-journal.mjs";
import { pluginDirectory } from "./test-layout.mjs";
import { TRELIO_COMPACTION_RECOVERY_CONTEXT } from "../host-runtime/scripts/trelio-context-recovery.mjs";
import { readRuntimeChatBinding, readClaudeChatBinding, saveRuntimeChatBinding, runtimeChatBindingPath } from "../host-runtime/scripts/trelio-runtime-chat-binding.mjs";
import { readPrivateJsonFile } from "../host-runtime/scripts/trelio-workspace.mjs";
import { prepareRuntimeProofSubmission, runtimeProofBindingPath } from "../host-runtime/scripts/trelio-runtime-proof-preparation.mjs";

const hookScriptPath = fileURLToPath(
  new URL("../host-runtime/scripts/trelio-runtime-session.mjs", import.meta.url),
);
const expectedRuntimeHookCommand =
  '"${CLAUDE_PLUGIN_ROOT}/scripts/launch-trelio-node" "${CLAUDE_PLUGIN_ROOT}/scripts/trelio-host-runtime-loader.mjs" hook';
const windowsRuntimeHookBootstrap =
  "& (Join-Path $env:CLAUDE_PLUGIN_ROOT 'scripts\\launch-trelio-node.cmd') (Join-Path $env:CLAUDE_PLUGIN_ROOT 'scripts\\trelio-host-runtime-loader.mjs') hook; exit $LASTEXITCODE";
const expectedRuntimeHookCommandWindows = [
  "powershell.exe",
  "-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand",
  Buffer.from(windowsRuntimeHookBootstrap, "utf16le").toString("base64"),
].join(" ");
const TEST_PLUGIN_VERSION = "2.4.0";
const TEST_HOST_RUNTIME_VERSION = "2.4.1";
const TEST_AGENT_RULES_MARKDOWN = "# Platform rules\n\nUse exact runtime proofs.\n";
const TEST_AGENT_RULES_SHA256 = crypto
  .createHash("sha256")
  .update(TEST_AGENT_RULES_MARKDOWN, "utf8")
  .digest("hex");

const buildTestBridgeCompatibility = (request, minimumVersion) => {
  const current = (
    request.headers["x-trelio-agent-rules-sha256"] === TEST_AGENT_RULES_SHA256
  );
  return {
    supported: true,
    minimumVersion,
    agentRules: {
      status: current ? "current" : "update_required",
      revisionId: "10000000-0000-4000-8000-000000000004",
      version: 1,
      sha256: TEST_AGENT_RULES_SHA256,
      ...(current ? {} : { rulesMarkdown: TEST_AGENT_RULES_MARKDOWN }),
    },
  };
};

// Concurrent hooks intentionally share one fixture HOME/origin. Do not remove
// their journal when only the first child exits: another live hook may still
// be writing its final observation. Production cleanup is not changed here.
const activeFixtureJournals = new Map();
const runHook = async (hookInput, environment = {}, onDiagnostics, preload) => {
  const fallbackHome = await mkdtemp(path.join(os.tmpdir(), "trelio-hook-test-home-"));
  const isolatedHome = environment.HOME || environment.CODEX_HOME || fallbackHome;
  const origin = environment.TRELIO_WORKSPACE_ORIGIN || "https://hook-tests.invalid";
  // os.homedir() selects HOME on POSIX and USERPROFILE on Windows. CODEX_HOME
  // alone does not isolate the hook journal: a desktop MCP could deliver those
  // synthetic observations using the real user's credential. Keep the real
  // telemetry writer enabled, but bind all subprocess state to the fixture.
  const journalDirectory = path.join(os.tmpdir(), "trelio-diagnostics-v2-"
    + crypto.createHash("sha256").update(isolatedHome + "\0" + new URL(origin).origin).digest("hex").slice(0, 24));
  activeFixtureJournals.set(journalDirectory, (activeFixtureJournals.get(journalDirectory) || 0) + 1);
  try {
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [...(preload ? ["--import", preload] : []), hookScriptPath], {
        env: {
          ...process.env,
          TRELIO_PLUGIN_VERSION: TEST_PLUGIN_VERSION,
          TRELIO_HOST_RUNTIME_VERSION: TEST_HOST_RUNTIME_VERSION,
          ...environment,
          HOME: isolatedHome,
          USERPROFILE: isolatedHome,
          LOCALAPPDATA: environment.LOCALAPPDATA || path.join(isolatedHome, "AppData", "Local"),
          XDG_CONFIG_HOME: environment.XDG_CONFIG_HOME || path.join(isolatedHome, ".config"),
          CODEX_HOME: environment.CODEX_HOME || path.join(isolatedHome, ".codex-test"),
          TRELIO_WORKSPACE_ORIGIN: origin,
          TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => { stdout += chunk; });
      child.stderr.on("data", (chunk) => { stderr += chunk; });
      child.once("error", reject);
      child.once("close", (exitCode) => resolve({ exitCode, stdout, stderr }));
      child.stdin.end(JSON.stringify(hookInput));
    });
    if (onDiagnostics) {
      const journal = await readDiagnosticJournal(new URL(origin).origin, { directory: journalDirectory });
      await onDiagnostics(journal.samples);
    }
    return result;
  } finally {
    const remaining = activeFixtureJournals.get(journalDirectory) - 1;
    if (remaining) activeFixtureJournals.set(journalDirectory, remaining);
    else {
      activeFixtureJournals.delete(journalDirectory);
      await rm(journalDirectory, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 });
    }
    await rm(fallbackHome, { recursive: true, force: true });
  }
};

const readRequestBody = async (request) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
};

const assertDeniedHook = (result) => {
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stderr, "");
  const output = JSON.parse(result.stdout).hookSpecificOutput;
  assert.equal(output.hookEventName, "PreToolUse");
  assert.equal(output.permissionDecision, "deny");
  assert.equal(typeof output.permissionDecisionReason, "string");
  assert.deepEqual(Object.keys(output).sort(), [
    "hookEventName", "permissionDecision", "permissionDecisionReason",
  ]);
  return output.permissionDecisionReason;
};

test("only an exact private Claude Desktop Code Local record supplies a continuation ID", async () => {
  const engine = "11111111-1111-4111-8111-111111111111";
  const native = "local_22222222-2222-4222-8222-222222222222";
  const environment = {
    CLAUDE_CODE_ENTRYPOINT: "claude-desktop",
    CLAUDE_CODE_DESKTOP_APP_VERSION: "2.9939.2",
    CLAUDE_CODE_HOST_SESSION_ID: native,
    CLAUDE_CODE_ACCOUNT_UUID: "33333333-3333-4333-8333-333333333333",
    CLAUDE_CODE_ORGANIZATION_UUID: "44444444-4444-4444-8444-444444444444",
  };
  const home = path.resolve("fixture-home");
  const record = { sessionId: native, cliSessionId: engine, cwd: path.resolve("project") };
  const opts = { platform: "darwin", environment, home };
  let saved;
  const bindingOptions = { configDirectory: home, origin: "https://binding.invalid", runtimeSessionId: crypto.randomUUID(),
    clientSessionId: engine, clientFamily: "claude-code", claudeDesktopSessionId: native,
    account: environment.CLAUDE_CODE_ACCOUNT_UUID, organization: environment.CLAUDE_CODE_ORGANIZATION_UUID,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    readPrivateJsonFile: async () => saved ?? {}, writePrivateJsonFile: async (_, value) => { saved = value; } };
  assert.ok(await saveRuntimeChatBinding(bindingOptions));
  const binding = await readClaudeChatBinding(bindingOptions);
  assert.equal(await readRuntimeChatBinding(bindingOptions), null);
  assert.equal(await readClaudeChatBinding({ ...bindingOptions, now: Date.parse(bindingOptions.expiresAt) }), null);
  assert.equal(await readClaudeDesktopTitle(binding, { ...opts, read: async () => ({ ...record, title: "Local title" }) }), "Local title");
  assert.equal(await readClaudeDesktopTitle(binding, { ...opts, read: async () => ({ ...record,
    cliSessionId: crypto.randomUUID(), title: "Unrelated" }) }), null);
  assert.ok(!JSON.stringify(saved).includes("Local title"));
  assert.equal(await observeClaudeDesktopLocalSession(engine, { ...opts, read: async (file, options) => {
    assert.equal(file, path.join(home, "Library", "Application Support", "Claude", "claude-code-sessions",
      environment.CLAUDE_CODE_ACCOUNT_UUID, environment.CLAUDE_CODE_ORGANIZATION_UUID, native + ".json"));
    assert.equal(options.maximumBytes, 1024 * 1024);
    return record;
  } }), native);
  for (const variation of [
    { CLAUDE_CODE_ENTRYPOINT: "cli" },
    { CLAUDE_CODE_ENTRYPOINT: "cowork" },
    { CLAUDE_CODE_HOST_SESSION_ID: engine },
    { CLAUDE_CODE_HOST_SESSION_ID: "local_../../private" },
    { SSH_CONNECTION: "active" },
    { CLAUDE_CODE_REMOTE_SESSION_ID: "remote" },
  ]) {
    assert.equal(await observeClaudeDesktopLocalSession(engine, {
      ...opts, environment: { ...environment, ...variation },
      read: async () => { assert.fail("An unrecognized host must not read Desktop files"); },
    }), null);
  }
  for (const variation of [
    { cliSessionId: native }, { sessionId: engine }, { isArchived: true },
    { backend: { remoteTarget: "ssh" } }, { cwd: "relative" },
  ]) {
    assert.equal(await observeClaudeDesktopLocalSession(engine, {
      ...opts, read: async () => ({ ...record, ...variation }),
    }), null);
  }
  assert.equal(await observeClaudeDesktopLocalSession(engine, {
    ...opts, read: async () => { throw new Error("owner check failed"); },
  }), null);
});

test("Claude Desktop Local on Windows checks only the exact roaming, MSIX cache and Claude-Data records", async () => {
  const clientSessionId = crypto.randomUUID();
  const claudeDesktopSessionId = "local_" + crypto.randomUUID();
  const account = crypto.randomUUID(), organization = crypto.randomUUID();
  const binding = { clientSessionId, claudeDesktopSessionId, account, organization };
  const environment = {
    APPDATA: "C:\\Users\\Тест\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\Тест\\AppData\\Local",
    CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_DESKTOP_APP_VERSION: "19.56994.1",
    CLAUDE_CODE_HOST_SESSION_ID: claudeDesktopSessionId, CLAUDE_CODE_ACCOUNT_UUID: account,
    CLAUDE_CODE_ORGANIZATION_UUID: organization, CLAUDE_CODE_SESSION_ID: clientSessionId,
  };
  const tail = ["claude-code-sessions", account, organization, claudeDesktopSessionId + ".json"];
  const roaming = path.win32.join(environment.APPDATA, "Claude", ...tail);
  const msix = path.win32.join(environment.LOCALAPPDATA, "Packages", "Claude_pzs8sxrjxfjjc", "LocalCache", "Roaming", "Claude", ...tail);
  const data = path.win32.join(environment.LOCALAPPDATA, "Claude-Data", "claude_pzs8sxrjxfjjc", ...tail);
  const record = { sessionId: claudeDesktopSessionId, cliSessionId: clientSessionId, cwd: "D:\\Проект", title: "Local" };
  const calls = [];
  const options = { platform: "win32", environment, read: async (file, limits) => {
    calls.push([file, limits.maximumBytes]);
    if (file === roaming) throw Object.assign(new Error(), { code: "ENOENT" });
    return file === msix ? record : null;
  } };
  assert.equal(await observeClaudeDesktopLocalSession(clientSessionId, options), claudeDesktopSessionId);
  assert.deepEqual(calls, [[roaming, 1048576], [msix, 1048576]]);
  assert.equal(await readClaudeDesktopTitle(binding, options), "Local");
  // Windows MSIX can keep the entire index outside both roaming locations.
  // Registration and a later title refresh must use the same account and tab.
  const dataOnly = { ...options, read: async (file, limits) => {
    calls.push([file, limits.maximumBytes]);
    if (file !== data) throw Object.assign(new Error(), { code: "ENOENT" });
    return record;
  } };
  calls.length = 0;
  assert.equal(await observeClaudeDesktopLocalSession(clientSessionId, dataOnly), claudeDesktopSessionId);
  assert.equal(await readClaudeDesktopTitle(binding, dataOnly), "Local");
  const lookup = [[roaming, 1048576], [msix, 1048576], [data, 1048576]];
  assert.deepEqual(calls, [...lookup, ...lookup]);
  // With LOCALAPPDATA alone the package paths still work. An existing
  // but conflicting or unreadable cache entry must stop the lookup.
  const localOnly = { ...dataOnly, environment: { ...environment, APPDATA: undefined } };
  calls.length = 0;
  assert.equal(await observeClaudeDesktopLocalSession(clientSessionId, localOnly), claudeDesktopSessionId);
  assert.deepEqual(calls, lookup.slice(1));
  for (const cached of [{ ...record, cliSessionId: crypto.randomUUID() }, new SyntaxError(), new Error("denied")]) {
    const attempted = [];
    const read = async file => {
      attempted.push(file);
      if (file !== msix) return record;
      if (cached instanceof Error) throw cached;
      return cached;
    };
    assert.equal(await observeClaudeDesktopLocalSession(clientSessionId, { ...localOnly, read }), null);
    assert.deepEqual(attempted, [msix]);
  }
  // A UUIDv7 accepted at MCP admission must still match the engine in the tab.
  const v7 = "019b2fac-bc71-7c19-b61d-fb5d54218338";
  assert.equal(await observeClaudeDesktopLocalSession(v7, {
    ...options, environment: { ...environment, CLAUDE_CODE_SESSION_ID: v7 },
    read: async () => ({ ...record, cliSessionId: v7 }),
  }), claudeDesktopSessionId);
  // A stale package copy cannot undo a denial or replace a conflicting active record.
  for (const first of [record, {}, { ...record, cliSessionId: crypto.randomUUID() }, { ...record, isArchived: true },
    { ...record, backend: { remoteTarget: "ssh" } }, { ...record, cwd: "relative" }, new Error("denied")]) {
    const attempted = [];
    const read = async file => {
      attempted.push(file);
      if (first instanceof Error) throw first;
      return file === roaming ? first : record;
    };
    assert.equal(await observeClaudeDesktopLocalSession(clientSessionId, { ...options, read }),
      first === record ? claudeDesktopSessionId : null);
    assert.deepEqual(attempted, [roaming]);
  }
  for (const invalid of [{ CLAUDE_CODE_ENTRYPOINT: "cli" }, { CLAUDE_CODE_ACCOUNT_UUID: "../other" },
    { CLAUDE_CODE_HOST_SESSION_ID: "remote_" + clientSessionId }]) {
    calls.length = 0;
    assert.equal(await observeClaudeDesktopLocalSession(clientSessionId,
      { ...options, environment: { ...environment, ...invalid } }), null);
    assert.deepEqual(calls, []);
  }
});

test("chat binding is private exact session UI context with original expiry, never a guessed fallback", async () => {
  const configDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-chat-binding-"));
  const options = { configDirectory, origin: "https://binding.invalid",
    runtimeSessionId: crypto.randomUUID(), clientSessionId: "11111111-1111-7111-8111-111111111111",
    clientFamily: "codex", expiresAt: new Date(Date.now() + 60000).toISOString(),
    readPrivateJsonFile, writePrivateJsonFile };
  try {
    assert.equal(await readRuntimeChatBinding(options), null);
    assert.equal(await saveRuntimeChatBinding(options), true);
    assert.equal(await readRuntimeChatBinding(options), options.clientSessionId);
    const file = runtimeChatBindingPath(options);
    const initial = await readFile(file, "utf8");
    assert.equal(await saveRuntimeChatBinding({ ...options, clientSessionId: crypto.randomUUID() }), false);
    assert.equal(await readFile(file, "utf8"), initial, "a conflicting chat cannot rewrite the binding");
    assert.equal(await readRuntimeChatBinding({ ...options, runtimeSessionId: crypto.randomUUID() }), null);
    assert.equal(await readRuntimeChatBinding({ ...options, now: Date.parse(options.expiresAt) }), null);
    assert.equal(await saveRuntimeChatBinding({ ...options, clientFamily: "claude-code" }), false);
    assert.equal(await readRuntimeChatBinding({ ...options, readPrivateJsonFile: async () => { throw new Error("private path"); } }), null);
    if (process.platform !== "win32") assert.equal((await stat(file)).mode & 0o777, 0o600);
  } finally { await rm(configDirectory, { recursive: true, force: true }); }
});

test("same-chat refresh tracks model and effort, serializes hooks and recovers a lost response", async () => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-refresh-"));
  const transcriptPath = path.join(temporaryHome, "rollout.jsonl");
  const configDirectory = path.join(temporaryHome, ".config", "trelio", "workspace-bridge");
  const threadId = crypto.randomUUID();
  const sessions = new Map();
  const sessionBindings = new Map();
  const requests = [];
  // Keep one fixed expiry for the whole chain, as on a bridge valid for the
  // full server session TTL. These real hook processes can take over 30 s.
  // A one-minute fixture then crosses the 30 s reuse cutoff and tests a
  // first registration instead of recovery on the changed bridge binding.
  const expiry = new Date(Date.now() + 24 * 60 * 60 * 1_000).toISOString();
  let loseRefreshResponse = false;
  let legacyServer = false;
  let replacementFailure = null;
  let lostRegistration = false;
  const server = createServer(async (request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/agent-workspaces/bridge-compatibility") {
      response.end(JSON.stringify(buildTestBridgeCompatibility(request, "3.0.0")));
      return;
    }
    if (request.url.endsWith("/end")) {
      response.end(JSON.stringify({ ended: true }));
      return;
    }
    const refresh = request.url.endsWith("/refresh");
    if (refresh && legacyServer) {
      response.writeHead(404).end(JSON.stringify({ message: "not found" }));
      return;
    }
    const body = await readRequestBody(request);
    const bearer = request.headers.authorization;
    requests.push({ url: request.url, body, bearer });
    assert.equal(body.clientSessionId, threadId);
    if (refresh) {
      const [oldKey, old] = [...sessions].find(([, value]) => request.url.includes(value.runtimeSessionId));
      if (sessionBindings.get(old.runtimeSessionId) !== bearer) {
        const code = replacementFailure ?? (oldKey === body.publicKeySpki
          ? "RUNTIME_SESSION_BRIDGE_CHANGED" : "TRELIO_RUNTIME_HOOK_REQUIRED");
        response.writeHead(409).end(JSON.stringify({ code, message: "Synthetic refusal" }));
        return;
      }
    }
    let session = sessions.get(body.publicKeySpki);
    if (!session) {
      session = { schemaVersion: 1, runtimeSessionId: crypto.randomUUID(), expiresAt: expiry,
        observation: body.observation, runtimeRefreshSupported: !legacyServer };
      sessions.set(body.publicKeySpki, session);
      sessionBindings.set(session.runtimeSessionId, bearer);
    }
    // Commit before the synthetic transport failure. Every retry must use the
    // same durable key, including the next hook process after all retries fail.
    if (refresh ? loseRefreshResponse : lostRegistration) {
      response.writeHead(503).end(JSON.stringify({ message: "synthetic lost response" }));
      return;
    }
    response.writeHead(201).end(JSON.stringify(session));
  });
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    await mkdir(configDirectory, { recursive: true, mode: 0o700 });
    await writeFile(path.join(configDirectory, "credentials.json"),
      JSON.stringify({ [origin]: { bridgeSessionToken: "test-bridge-session" } }), { mode: 0o600 });
    const statePath = path.join(configDirectory, "runtime-sessions",
      crypto.createHash("sha256").update(`${origin}\n${threadId}`).digest("hex") + ".json");
    const environment = { HOME: temporaryHome, USERPROFILE: temporaryHome, CODEX_THREAD_ID: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      TRELIO_WORKSPACE_ORIGIN: origin, CLAUDE_CODE_ENTRYPOINT: "", CLAUDE_EFFORT: "" };
    let model = "gpt-6.1-sol";
    const observe = async (nextModel, effort) => {
      model = nextModel;
      await writeFile(transcriptPath, JSON.stringify({ type: "turn_context", payload: { model, effort } }) + "\n");
    };
    const call = (onDiagnostics) => runHook({ hook_event_name: "PreToolUse", session_id: threadId, model,
      transcript_path: transcriptPath, tool_name: "mcp__trelio__get_task", tool_input: {} }, environment, onDiagnostics);
    const proofFrom = result => {
      assert.equal(result.stderr, "");
      const proof = JSON.parse(result.stdout).hookSpecificOutput.updatedInput?.runtimeSessionProof;
      assert.ok(proof, result.stdout);
      const [key, session] = [...sessions].find(([, value]) => value.runtimeSessionId === proof.runtimeSessionId);
      assert.equal(crypto.verify(null, Buffer.from(["trelio-runtime-proof-v1", proof.runtimeSessionId,
        "get_task", proof.issuedAt, proof.nonce].join("\n")),
      crypto.createPublicKey({ key: Buffer.from(key, "base64url"), type: "spki", format: "der" }),
      Buffer.from(proof.signature, "base64url")), true);
      return session;
    };
    await observe(model, null);
    assert.equal(proofFrom(await call()).observation.effortLevel, null, "first unknown never invents an effort");
    await observe(model, "low");
    const initial = proofFrom(await call());
    await observe(model, "high");
    const upgraded = proofFrom(await call());
    // Desktop MCP has no fresh per-call environment. The real hook event must
    // bind the chat even when its parent inherited an unrelated thread UUID.
    const bindingOptions = { configDirectory, origin, runtimeSessionId: upgraded.runtimeSessionId, readPrivateJsonFile };
    assert.equal(await readRuntimeChatBinding(bindingOptions), threadId);
    const binding = JSON.parse(await readFile(runtimeChatBindingPath(bindingOptions), "utf8"));
    assert.deepEqual(Object.keys(binding).sort(), ["codexThreadId", "expiresAt", "origin", "runtimeSessionId", "schemaVersion"]);
    assert.equal(binding.expiresAt, expiry);
    assert.equal(await readRuntimeChatBinding({ ...bindingOptions, origin: "https://other.invalid" }), null);
    assert.notEqual(upgraded.runtimeSessionId, initial.runtimeSessionId);
    assert.equal(initial.observation.effortLevel, "low");
    assert.equal(upgraded.expiresAt, initial.expiresAt);
    assert.equal(sessions.size, 3);
    proofFrom(await call());
    assert.equal(requests.length, 3, "unchanged configuration must not register again");

    await observe(model, null);
    const retained = proofFrom(await call(samples => {
      assert.equal(samples.length, 1);
      assert.deepEqual(samples[0].outcomes, [{ code: "OK", field: "unknown", count: 1 }]);
      assert.deepEqual(samples[0].losses, [{ reason: "effort_observation_unavailable", count: 1 }]);
      assert.doesNotMatch(JSON.stringify(samples), /gpt-|privateKey|runtimeSessionId|rollout/u);
    }));
    assert.equal(retained.runtimeSessionId, upgraded.runtimeSessionId, "temporary missing effort preserves prior admission");
    assert.equal(requests.length, 3, "missing effort must not replace a known snapshot");

    await observe("gpt-6-astra", "medium");
    const concurrent = await Promise.all([call(), call()]);
    assert.equal(proofFrom(concurrent[0]).runtimeSessionId, proofFrom(concurrent[1]).runtimeSessionId);
    assert.equal(sessions.size, 4);
    for (const [nextModel, effort] of [["gpt-6-luna", "high"], ["gpt-6.1-sol", "low"],
      ["gpt-6-sol", null], ["gpt-6.1-sol", "high"]]) {
      await observe(nextModel, effort);
      const session = proofFrom(await call());
      assert.equal(session.observation.modelId, nextModel);
      assert.equal(session.observation.effortLevel, effort);
      assert.equal(session.expiresAt, expiry);
    }

    // Hydrate state written by an older runtime only through the safe refresh
    // endpoint. The original key, ID, expiry and instruction boundary survive.
    let saved = JSON.parse(await readFile(statePath, "utf8"));
    const pinnedId = saved.runtimeSessionId;
    delete saved.observation;
    delete saved.runtimeRefreshSupported;
    delete saved.bridgeBinding;
    await writeFile(statePath, JSON.stringify(saved), { mode: 0o600 });
    const beforeHydration = sessions.size;
    assert.equal(proofFrom(await call()).runtimeSessionId, pinnedId);
    assert.equal(sessions.size, beforeHydration);
    assert.ok(requests.at(-1).url.endsWith("/refresh"));

    await observe("gpt-6-astra", "high");
    loseRefreshResponse = true;
    assert.match(assertDeniedHook(await call()), /503|lost response/u);
    saved = JSON.parse(await readFile(statePath, "utf8"));
    assert.equal(saved.runtimeSessionId, pinnedId, "failed refresh preserves the usable predecessor");
    assert.ok(saved.pendingRefresh?.privateKeyPkcs8);
    const afterLostResponse = sessions.size;
    loseRefreshResponse = false;
    const recovered = proofFrom(await call());
    assert.equal(recovered.observation.modelId, "gpt-6-astra");
    assert.equal(sessions.size, afterLostResponse, "retry must not duplicate the committed successor");
    assert.equal(JSON.parse(await readFile(statePath, "utf8")).pendingRefresh, undefined);

    const noObservation = await runHook({ hook_event_name: "PreToolUse", session_id: threadId,
      transcript_path: path.join(temporaryHome, "not-yet-written.jsonl"),
      tool_name: "mcp__trelio__get_task", tool_input: {} }, environment);
    assert.match(assertDeniedHook(noObservation), /определить модель/u);
    assert.equal(JSON.parse(await readFile(statePath, "utf8")).runtimeSessionId, recovered.runtimeSessionId);

    const selectBridge = (fixtureToken) => writePrivateJsonFile(path.join(configDirectory, "credentials.json"),
      { [origin]: { bridgeSessionToken: fixtureToken } });
    // These calls are separate Node processes reading the same private state.
    // Retry an uncertain replacement on the same binding with the original
    // pending key, including when two hooks arrive after the restart.
    await selectBridge("twb_fixture_second");
    const oldBindingState = JSON.parse(await readFile(statePath, "utf8"));
    lostRegistration = true;
    const beforeReplacement = requests.length;
    assert.match(assertDeniedHook(await call()), /503|lost response/u);
    const failedState = JSON.parse(await readFile(statePath, "utf8"));
    assert.equal(failedState.runtimeSessionId, oldBindingState.runtimeSessionId);
    assert.ok(failedState.pendingRegistration?.privateKeyPkcs8);
    lostRegistration = false;
    const replacement = (await Promise.all([call(), call()])).map(proofFrom);
    assert.equal(replacement[0].runtimeSessionId, replacement[1].runtimeSessionId);
    assert.notEqual(replacement[0].runtimeSessionId, recovered.runtimeSessionId);
    assert.equal(sessionBindings.get(replacement[0].runtimeSessionId), "Bearer twb_fixture_second");
    const requestsForReplacement = requests.slice(beforeReplacement);
    assert.equal(new Set(requestsForReplacement.map(request => request.body.publicKeySpki)).size, 1);
    assert.ok(requestsForReplacement.every(request => request.url.endsWith("/sessions")));
    assert.equal(JSON.parse(await readFile(statePath, "utf8")).pendingRegistration, undefined);

    // A pre-upgrade chat may have already lost its bridge. Only the exact
    // same-key binding mismatch may trigger a fresh registration.
    saved = JSON.parse(await readFile(statePath, "utf8"));
    delete saved.bridgeBinding;
    await writePrivateJsonFile(statePath, saved);
    await selectBridge("twb_fixture_third");
    replacementFailure = "TRELIO_RUNTIME_HOOK_REQUIRED";
    const beforeInvalid = requests.length;
    assert.match(assertDeniedHook(await call()), /Synthetic refusal/u);
    assert.equal(requests.length, beforeInvalid + 1);
    assert.ok(requests.at(-1).url.endsWith("/refresh"));
    assert.deepEqual(JSON.parse(await readFile(statePath, "utf8")), saved);
    replacementFailure = null;
    const migratedReplacement = proofFrom(await call());
    assert.equal(sessionBindings.get(migratedReplacement.runtimeSessionId), "Bearer twb_fixture_third");
    assert.ok(requests.at(-2).url.endsWith("/refresh"));
    assert.ok(requests.at(-1).url.endsWith("/sessions"));

    legacyServer = true;
    saved = JSON.parse(await readFile(statePath, "utf8"));
    delete saved.observation;
    delete saved.runtimeRefreshSupported;
    await writeFile(statePath, JSON.stringify(saved), { mode: 0o600 });
    await observe("gpt-6.1-sol", "high");
    const beforeLegacyFallback = sessions.size;
    assert.equal(proofFrom(await call()).runtimeSessionId, migratedReplacement.runtimeSessionId);
    assert.equal(sessions.size, beforeLegacyFallback, "legacy fallback never invokes destructive registration");
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(temporaryHome, { recursive: true, force: true });
  }
});

test("native Codex reuses the chat after the paired credential changes across processes", async t => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-codex-bridge-"));
  t.after(() => rm(temporaryHome, { recursive: true, force: true }));
  const origin = "https://trelio.ru", threadId = crypto.randomUUID();
  const environment = { ...process.env, HOME: temporaryHome, USERPROFILE: temporaryHome,
    LOCALAPPDATA: path.join(temporaryHome, "AppData", "Local"),
    CODEX_HOME: path.join(temporaryHome, ".codex"),
    TRELIO_PLUGIN_VERSION: TEST_PLUGIN_VERSION, TRELIO_HOST_RUNTIME_VERSION: TEST_HOST_RUNTIME_VERSION,
    TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1" };
  const configDirectory = resolveWorkspaceBridgeConfigDirectory({ environment, homeDirectory: temporaryHome });
  const registerFrom = [];
  const server = createServer(async (request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/agent-workspaces/bridge-compatibility") {
      response.end(JSON.stringify(buildTestBridgeCompatibility(request, "3.0.0")));
    } else if (request.url === "/api/agent-workspaces/runtime-policy/sessions") {
      const body = await readRequestBody(request);
      const refreshed = { schemaVersion: 1, runtimeSessionId: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(), observation: body.observation,
        runtimeRefreshSupported: true };
      registerFrom.push({ bearer: request.headers.authorization, session: refreshed.runtimeSessionId,
        thread: body.clientSessionId, source: body.observation.source });
      response.end(JSON.stringify(refreshed));
    } else {
      response.writeHead(500).end(JSON.stringify({ message: "Unexpected fixture request" }));
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const testHost = "http://127.0.0.1:" + server.address().port;
  const source = `
    import assert from "node:assert/strict";
    const originalFetch = globalThis.fetch;
    // Сессия и ключ устройства записаны до переезда. Проверяем реальный
    // выбор нового сетевого адреса до передачи запроса тестовому серверу.
    globalThis.fetch = (input, options) => {
      const url = new URL(input);
      assert.equal(url.origin, "https://fippo.to");
      return originalFetch(new URL(url.pathname + url.search, ${JSON.stringify(testHost)}), options);
    };
    const { prepareCodexMcpToolArguments } = await import(${JSON.stringify(new URL("../host-runtime/scripts/trelio-runtime-session.mjs", import.meta.url).href)});
    const args = await prepareCodexMcpToolArguments({
      clientInfo: { name: "codex-mcp-client" }, toolName: "mcp__trelio__get_agent_instructions",
      input: { companySlug: "fixture" },
      metadata: { threadId: ${JSON.stringify(threadId)},
        "x-codex-turn-metadata": { turn_id: "fixture-turn", model: "gpt-6.1-sol", reasoning_effort: "high" } },
    });
    console.log(args.runtimeSessionProof.runtimeSessionId);
  `;
  const selectBridge = (fixtureToken) => writePrivateJsonFile(path.join(configDirectory, "credentials.json"),
    { [origin]: { bridgeSessionToken: fixtureToken } });
  const call = async () => (await promisify(execFile)(process.execPath, ["--input-type=module", "-e", source], {
    env: environment, timeout: 120_000,
  })).stdout.trim();
  await selectBridge("twb_fixture_before_restart");
  const original = await call();
  assert.equal(await call(), original);
  const current = (chat = threadId) => currentCodexSubscriptionSession({ origin, configDirectory, threadId: chat });
  // A scheduler can discover only an existing direct-MCP locator for this
  // specific thread. Looking up an absent thread must not create a session.
  assert.equal(await current(), original);
  assert.equal(await current(crypto.randomUUID()), null);
  await selectBridge("twb_fixture_after_restart");
  const replacement = await call();
  assert.notEqual(replacement, original);
  assert.equal(await current(), replacement);
  assert.equal(await call(), replacement);
  assert.deepEqual(registerFrom, [
    { bearer: "Bearer twb_fixture_before_restart", session: original, thread: threadId, source: "codex_mcp" },
    { bearer: "Bearer twb_fixture_after_restart", session: replacement, thread: threadId, source: "codex_mcp" },
  ]);
});

test("Claude Local MCP signs its current model and effort through runtime registration and refresh", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "fippo-claude-proof-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const origin = "https://trelio.ru", threadId = crypto.randomUUID();
  const config = path.join(home, ".claude");
  const projectDirectory = path.join(config, "projects", home.replace(/[^A-Za-z0-9]/gu, "-"));
  await mkdir(projectDirectory, { recursive: true });
  const settings = [["claude-sonnet-5", "low"], ["claude-opus-5", "high"], ["claude-opus-5", "low"]];
  const toolIds = settings.map((_, index) => "toolu_fixture_" + index);
  await writeFile(path.join(projectDirectory, threadId + ".jsonl"), settings.map(([model, effort], index) =>
    JSON.stringify({ type: "assistant", sessionId: threadId, effort,
      message: { model, content: [{ type: "tool_use", id: toolIds[index] }] } })).join("\n") + "\n");
  const environment = { ...process.env, HOME: home, USERPROFILE: home,
    LOCALAPPDATA: path.join(home, "AppData", "Local"),
    CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: threadId, CLAUDE_PROJECT_DIR: home,
    CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_EFFORT: "max", TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
    TRELIO_PLUGIN_VERSION: TEST_PLUGIN_VERSION, TRELIO_HOST_RUNTIME_VERSION: TEST_HOST_RUNTIME_VERSION };
  const directory = resolveWorkspaceBridgeConfigDirectory({ environment, homeDirectory: home });
  await writePrivateJsonFile(path.join(directory, "credentials.json"),
    { [origin]: { bridgeSessionToken: "twb_fixture_claude_mcp" } });

  const registrations = [];
  const expiresAt = new Date(Date.now() + 120_000).toISOString();
  const server = createServer(async (request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/agent-workspaces/bridge-compatibility") {
      response.end(JSON.stringify(buildTestBridgeCompatibility(request, "3.0.0")));
    } else if (request.url?.startsWith("/api/agent-workspaces/runtime-policy/sessions")) {
      const body = await readRequestBody(request);
      const session = { schemaVersion: 1, runtimeSessionId: crypto.randomUUID(), expiresAt,
        observation: body.observation, runtimeRefreshSupported: true };
      registrations.push({ url: request.url, body, session });
      response.end(JSON.stringify(session));
    } else {
      response.writeHead(500).end(JSON.stringify({ message: "Unexpected fixture request" }));
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const source = `
    const fetchToFixture = globalThis.fetch;
    globalThis.fetch = (input, options) => {
      const url = new URL(input);
      if (url.origin !== "https://fippo.to") throw new Error("Unexpected origin");
      return fetchToFixture(new URL(url.pathname + url.search,
        ${JSON.stringify("http://127.0.0.1:" + server.address().port)}), options);
    };
    const { prepareClaudeLocalMcpToolArguments } = await import(${JSON.stringify(new URL("../host-runtime/scripts/trelio-runtime-session.mjs", import.meta.url).href)});
    for (const id of ${JSON.stringify([...toolIds, toolIds.at(-1)])}) {
      const args = await prepareClaudeLocalMcpToolArguments({
        toolName: "mcp__trelio__get_agent_instructions", input: { companySlug: "fixture" },
        metadata: { "claudecode/toolUseId": id },
      });
      console.log(JSON.stringify(args.runtimeSessionProof));
    }`;
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", source], {
    env: environment, timeout: 120_000,
  });
  const proofs = stdout.trim().split("\n").map(line => JSON.parse(line));
  assert.equal(proofs.length, 4);
  assert.equal(registrations.length, 3);
  assert.deepEqual(registrations.map(({ body }) => [body.observation.modelId, body.observation.effortLevel]), settings);
  for (const [index, proof] of proofs.entries()) {
    const { body, session, url } = registrations[Math.min(index, 2)];
    assert.equal(body.observation.source, "claude_mcp");
    assert.equal(body.clientSessionId, threadId);
    assert.equal(proof.runtimeSessionId, session.runtimeSessionId);
    if (index === 1 || index === 2) assert.ok(url.endsWith("/" + registrations[index - 1].session.runtimeSessionId + "/refresh"));
    assert.equal(crypto.verify(null, Buffer.from(["trelio-runtime-proof-v1", proof.runtimeSessionId,
      "get_agent_instructions", proof.issuedAt, proof.nonce].join("\n")),
    crypto.createPublicKey({ key: Buffer.from(body.publicKeySpki, "base64url"), type: "spki", format: "der" }),
    Buffer.from(proof.signature, "base64url")), true);
  }
  assert.notEqual(proofs[2].nonce, proofs[3].nonce);
});

test("Codex never borrows effort from a different model or turn", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-observation-"));
  const transcript = path.join(home, "rollout.jsonl");
  try {
    await writeFile(transcript, JSON.stringify({ type: "turn_context", payload: {
      model: "gpt-6-sol", effort: "high", turn_id: "earlier-turn" } }));
    const environment = { CODEX_HOME: home };
    for (const hookInput of [{ model: "gpt-6.1-sol" }, { model: "gpt-6-sol", turn_id: "current-turn" }]) {
      const result = await detectAgentRuntimeAttestation({ hookInput: { ...hookInput, transcript_path: transcript }, environment });
      assert.equal(result.modelId, hookInput.model);
      assert.equal(result.effortLevel, null);
    }
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("Claude current hook model wins over an earlier transcript after a switch", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "trelio-claude-switch-"));
  const transcript = path.join(home, "transcript.jsonl");
  try {
    await writeFile(transcript, JSON.stringify({ message: { model: "claude-old" } }));
    const observation = await detectAgentRuntimeAttestation({
      hookInput: { transcript_path: transcript, model: "claude-current", effort: { level: "high" } },
      environment: { CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_EFFORT: "low" },
    });
    assert.equal(observation.modelId, "claude-current");
    assert.equal(observation.effortLevel, "high");
    assert.equal(observation.clientFamily, "claude-code");
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("event session identity takes precedence over an inherited chat environment", async () => {
  const currentId = "11111111-1111-4111-8111-111111111111";
  const inheritedId = "22222222-2222-4222-8222-222222222222";
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-hook-identity-"));
  try {
    const environment = { CODEX_HOME: temporaryHome, CODEX_THREAD_ID: inheritedId };
    const input = { session_id: currentId };
    assert.equal(resolveRuntimeClientSessionId(input, environment), currentId);
    assert.equal(resolveRuntimeClientSessionId({}, environment), inheritedId);
    assert.equal(resolveRuntimeClientSessionId({}, { TRELIO_CLAUDE_SESSION_ID: currentId }), currentId);
    assert.equal(resolveRuntimeClientSessionId({}, {
      CODEX_THREAD_ID: "", TRELIO_CLAUDE_SESSION_ID: currentId,
    }), currentId);
    assert.equal(resolveRuntimeClientSessionId({ session_id: " " }, environment), null);
    await mkdir(path.join(temporaryHome, "sessions"));
    for (const [id, effort] of [[currentId, "high"], [inheritedId, "low"]]) {
      await writeFile(path.join(temporaryHome, "sessions", `rollout-${id}.jsonl`),
        JSON.stringify({ type: "turn_context", payload: { model: "gpt-6-sol", effort } }));
    }
    const observation = await detectAgentRuntimeAttestation({ hookInput: input, environment });
    assert.equal(observation.effortLevel, "high", "must read the event's transcript");
  } finally {
    await rm(temporaryHome, { recursive: true, force: true });
  }
});

test("empty or unsupported hook payload fails closed before any protected call", async () => {
  const empty = await runHook(undefined);
  assert.equal(empty.exitCode, 2);
  assert.equal(empty.stdout, "");
  assert.match(empty.stderr, /^TRELIO_RUNTIME_HOOK_FAILED:.*Hook input is empty/u);

  const unsupported = await runHook({ hook_event_name: "UnexpectedEvent" });
  assert.equal(unsupported.exitCode, 2);
  assert.equal(unsupported.stdout, "");
  assert.match(unsupported.stderr, /^TRELIO_RUNTIME_HOOK_FAILED:.*Hook event is missing or unsupported/u);
});

test("malformed Trelio action is denied before registration without exposing its input", async () => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-hook-invalid-action-"));
  try {
    let diagnosticSamples;
    const result = await runHook({
      hook_event_name: "PreToolUse",
      tool_name: "mcp__trelio_remote_skills__continue_trelio_local_action",
      tool_input: {
        schemaVersion: 1, route: "action",
        nativeTool: "create_task",
        parameters: { arguments: { secret: "synthetic-private-value" } },
      },
    }, { CODEX_HOME: temporaryHome, XDG_CONFIG_HOME: temporaryHome }, samples => { diagnosticSamples = samples; });
    const reason = assertDeniedHook(result);
    assert.match(reason, /^TRELIO_HOOK_TOOL_IDENTITY_INVALID:/u);
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-private-value|runtimeSessionProof|TRELIO_RUNTIME_HOOK_REQUIRED/u);
    // No session_id/model/credentials were provided: identity failure must be
    // reported before a registration, pairing or model-policy attempt.
    assert.match(reason, /invalid_local_native_name/u);
    assert.equal(diagnosticSamples.length, 1,
      "CODEX_HOME-only fixture must journal its real hook outcome inside the isolated home");
    assert.equal(diagnosticSamples[0].runtimeVersion, TEST_HOST_RUNTIME_VERSION);
    assert.deepEqual(diagnosticSamples[0].outcomes, [
      { code: "TRELIO_HOOK_TOOL_IDENTITY_INVALID", field: "unknown", count: 1 },
    ]);
  } finally {
    await rm(temporaryHome, { recursive: true, force: true });
  }
});

test("Codex hook observes model and current turn effort", async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-hook-"));
  const transcriptPath = path.join(temporaryDirectory, "rollout.jsonl");
  try {
    await writeFile(transcriptPath, [
      JSON.stringify({ type: "turn_context", payload: { model: "gpt-5.6-sol", effort: "low" } }),
      JSON.stringify({ type: "turn_context", payload: { model: "gpt-5.6-sol", effort: "high" } }),
    ].join("\n"));
    const result = await detectAgentRuntimeAttestation({
      hookInput: {
        hook_event_name: "PreToolUse",
        model: "gpt-5.6-sol",
        transcript_path: transcriptPath,
      },
      environment: { CODEX_THREAD_ID: "019f9fcd-899a-72b3-91f6-fdf3134381bb" },
    });
    assert.equal(result.clientFamily, "codex");
    assert.equal(result.effortLevel, "high");
    assert.equal(result.source, "codex_hook");
    assert.equal(result.evidenceLevel, "local_observed");
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("Codex effort survives long turns and oversized UTF-8 tool output", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-long-turn-"));
  const file = path.join(root, "rollout.jsonl");
  const context = JSON.stringify({ type: "turn_context", payload: { model: "gpt-5.6-sol", effort: "xhigh" } });
  const observe = () => detectAgentRuntimeAttestation({
    hookInput: { session_id: crypto.randomUUID(), model: "gpt-5.6-sol", transcript_path: file },
    environment: {},
  });
  try {
    const output = JSON.stringify({ timestamp: "2026-01-01T00:00:00Z", type: "response_item",
      payload: { type: "function_call_output", output: "Синтетический результат 🧪".repeat(100_000) } });
    assert.ok(Buffer.byteLength(output) > 2 * 1024 * 1024);
    // Giant single line, many smaller lines, CRLF and an unterminated final
    // record all occur in real JSONL. None can hide the latest context.
    for (const suffix of [output, `${output}\r\n`, `${JSON.stringify({ type: "event_msg", payload: "x".repeat(3000) })}\n`.repeat(1000)]) {
      await writeFile(file, `${context}\r\n${suffix}`);
      assert.equal((await observe()).effortLevel, "xhigh");
    }
    // Force a context containing multibyte text across a backwards-read block
    // boundary. Bytes must be joined before JSON/UTF-8 decoding.
    await writeFile(file, `${context}\n${JSON.stringify({ type: "turn_context", payload: {
      model: "gpt-5.6-sol", effort: "low", note: "я🧪".repeat(80_000),
    } })}\n${output}`);
    assert.equal((await observe()).effortLevel, "low");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("Codex scan never substitutes an older effort for unavailable latest context", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-context-fence-"));
  const file = path.join(root, "rollout.jsonl");
  const older = JSON.stringify({ type: "turn_context", payload: { model: "gpt-5.6-sol", effort: "ultra" } });
  const output = JSON.stringify({ type: "response_item", payload: "x".repeat(3 * 1024 * 1024) });
  try {
    for (const latest of [
      JSON.stringify({ type: "turn_context", payload: { model: "gpt-5.6-sol" } }),
      JSON.stringify({ type: "turn_context", payload: { effort: "unsupported" } }),
      JSON.stringify({ type: "turn_context", payload: null }),
      '{"type":"turn_context","payload":',
      JSON.stringify({ type: "turn_context", payload: { effort: "low", note: "x".repeat(3 * 1024 * 1024) } }),
      JSON.stringify({ type: "unknown_record", payload: "x".repeat(3 * 1024 * 1024) }),
    ]) {
      await writeFile(file, `${older}\n${latest}\n${output}`);
      const result = await detectAgentRuntimeAttestation({
        hookInput: { session_id: crypto.randomUUID(), model: "gpt-5.6-sol", transcript_path: file,
          tool_input: { effort: "ultra" } }, environment: { MODEL_REASONING_EFFORT: "ultra" },
      });
      assert.equal(result.effortLevel, null);
    }
    // A partial append after an otherwise valid context must not use that
    // context until the next invocation can observe a complete stable record.
    await writeFile(file, `${older}\n{"type":"turn_context","payload":`);
    assert.equal(await readCodexTurnContext(file), null);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("Codex context scan has a non-sliding deadline and closes its file", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-context-deadline-"));
  const file = path.join(root, "rollout.jsonl");
  try {
    await writeFile(file, JSON.stringify({ type: "turn_context", payload: { effort: "xhigh" } }));
    let clock = 0;
    assert.equal(await readCodexTurnContext(file, { now: () => clock++, timeoutMs: 1 }), null);
    // No inherited deadline: a later independent invocation can inspect the
    // same file. Windows cleanup also verifies that no open handle leaked.
    assert.equal((await readCodexTurnContext(file)).effort, "xhigh");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("Codex context scan rejects an append during its snapshot read", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-context-append-"));
  const file = path.join(root, "rollout.jsonl");
  try {
    await writeFile(file, JSON.stringify({ type: "turn_context", payload: { effort: "ultra" } }) + "\n");
    let calls = 0;
    const result = await readCodexTurnContext(file, { now: () => {
      if (++calls === 2) appendFileSync(file,
        JSON.stringify({ type: "turn_context", payload: { effort: "low" } }) + "\n");
      return 0;
    } });
    assert.equal(result, null, "must not return the earlier snapshot as current evidence");
    assert.equal((await readCodexTurnContext(file)).effort, "low");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("discovery strips authored instruction hints without registration or approval bypass", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "trelio-discovery-instructions-"));
  try {
    for (const toolName of ["mcp__trelio__get_project_meta",
      "mcp__plugin_trelio-agent-workspaces_trelio__get_project_meta"]) {
      const input = { companySlug: "synthetic", projectSlug: "one",
        knownInstructionRevisionKey: "a".repeat(64) };
      const result = await runHook({ hook_event_name: "PreToolUse", session_id: crypto.randomUUID(),
        tool_name: toolName, tool_input: input }, {
        HOME: home, USERPROFILE: home, CODEX_HOME: home,
        TRELIO_WORKSPACE_CONFIG_DIR: path.join(home, "private"),
        TRELIO_WORKSPACE_ORIGIN: "http://127.0.0.1:1",
      });
      assert.equal(result.exitCode, 0, result.stderr);
      assert.equal(result.stderr, "");
      assert.deepEqual(JSON.parse(result.stdout), { hookSpecificOutput: {
        hookEventName: "PreToolUse", updatedInput: { companySlug: "synthetic", projectSlug: "one" },
      } });
    }
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("hook protects context and mutation but leaves discovery and recovery open", () => {
  assert.equal(resolveTrelioMcpToolName({ tool_name: "mcp__trelio__get_task" }), "get_task");
  assert.equal(resolveTrelioMcpToolName({ tool_name: "mcp__trelio__get_tasks" }), "get_tasks");
  assert.equal(resolveTrelioMcpToolName({ tool_name: "mcp__trelio__list_my_tasks" }), "list_my_tasks");
  assert.equal(resolveTrelioMcpToolName({
    tool_name: "mcp__plugin_trelio-agent-workspaces_trelio__get_task",
  }), "get_task");
  assert.equal(resolveTrelioMcpToolName({ tool_name: "mcp:trelio:get_task" }), "get_task");
  assert.equal(resolveTrelioMcpToolName({ tool_name: "mcp__other__trelio__get_task" }), null);
  assert.equal(resolveTrelioMcpToolName({
    tool_name: "mcp__plugin_other-plugin_trelio__get_task",
  }), null);
  assert.equal(resolveTrelioMcpToolName({ tool_name: "exec_command" }), null);
  assert.equal(resolveTrelioMcpToolName({
    tool_name: "mcp__trelio_remote_skills__continue_trelio_local_action",
    tool_input: {
      schemaVersion: 1,
      route: "action",
      parameters: { nativeTool: "create_task", arguments: {} },
    },
  }), "create_task");
  assert.equal(resolveTrelioMcpToolName({
    tool_name: "mcp__plugin_trelio-agent-workspaces_trelio-remote-skills__continue_trelio_local_action",
    tool_input: {
      schemaVersion: 1,
      route: "action",
      parameters: { nativeTool: "upload_attachment", arguments: {} },
    },
  }), "upload_attachment");
  assert.equal(resolveTrelioMcpToolName({
    tool_name: "mcp__trelio_remote_skills__continue_trelio_local_action",
    tool_input: { nativeTool: "create_task", arguments: {} },
  }), null);
  assert.equal(resolveTrelioMcpToolName({
    tool_name: "mcp__trelio_remote_skills__continue_trelio_local_action",
    tool_input: {
      schemaVersion: 1,
      route: "action",
      nativeTool: "create_task",
      parameters: { nativeTool: "invalid/tool", arguments: {} },
    },
  }), null);
  assert.equal(resolveTrelioMcpToolName({
    tool_name: "mcp__trelio_remote_skills__continue_trelio_local_action",
    tool_input: {
      schemaVersion: 1,
      route: "action",
      parameters: { nativeTool: "upload_attachment", arguments: { nativeTool: "create_task" } },
    },
  }), "upload_attachment");
  assert.equal(resolveTrelioMcpToolName({
    tool_name: "mcp__trelio_remote_skills__continue_trelio_local_action",
    tool_input: { schemaVersion: 1, route: "action", parameters: { nativeTool: "invalid/tool", arguments: {} } },
  }), null);
  assert.equal(resolveTrelioMcpToolName({
    tool_name: "mcp__trelio_remote_skills__continue_trelio_local_action",
    tool_input: { nativeTool: "invalid/tool", arguments: {} },
  }), null);
  assert.equal(isProtectedTrelioToolName("trelio_connect"), false);
  assert.equal(isProtectedTrelioToolName("trelio_retry_catalog"), false);
  assert.equal(isProtectedTrelioToolName("get_task"), true);
  assert.equal(isProtectedTrelioToolName("get_tasks"), true);
  assert.equal(isProtectedTrelioToolName("create_task"), true);
  assert.equal(isProtectedTrelioToolName("search_agent_guidance"), false);
  assert.equal(isProtectedTrelioToolName("search_agent_secrets"), false);
  assert.equal(isProtectedTrelioToolName("get_agent_procedure"), true);
  assert.equal(isProtectedTrelioToolName("list_my_tasks"), false);
  assert.equal(isProtectedTrelioToolName("review_outgoing_message"), false);
  assert.equal(isProtectedTrelioToolName("approve_agent_workspace_bridge_pairing"), false);
});

test("the shared hook leaves human approval arguments unchanged", async () => {
  const result = await runHook({
    hook_event_name: "PreToolUse",
    session_id: "019f9fcd-899a-72b3-91f6-fdf3134381bb",
    tool_name: "mcp__trelio__request_user_approval",
    tool_input: { skillId: "yandex-search", action: "captcha.solve" },
  });

  // An update would add fields the backend's closed two-field schema rejects.
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, "");
});

test("active hook formatting reserves the missing-proof code for Trelio", () => {
  const contradictoryError = new Error("hook already ran, but an inner layer reused the server code");
  contradictoryError.code = "TRELIO_RUNTIME_HOOK_REQUIRED";

  const formatted = formatRuntimeHookFailure(contradictoryError);

  assert.match(formatted, /^TRELIO_RUNTIME_HOOK_FAILED:/u);
  assert.doesNotMatch(formatted, /TRELIO_RUNTIME_HOOK_REQUIRED|включите Hooks/iu);
});

test("active hook distinguishes automatic host runtime recovery from plugin upgrades", () => {
  const runtimeError = new Error("runtime v2.2.3 больше не поддерживается");
  runtimeError.code = "AGENT_WORKSPACE_HOST_RUNTIME_UPGRADE_REQUIRED";
  const runtimeFormatted = formatRuntimeHookFailure(runtimeError);

  assert.match(runtimeFormatted, /^AGENT_WORKSPACE_HOST_RUNTIME_UPGRADE_REQUIRED:/u);
  assert.match(runtimeFormatted, /Stable loader не смог автоматически/u);
  assert.match(runtimeFormatted, /в текущей задаче/u);
  assert.doesNotMatch(runtimeFormatted, /обновите плагин|новой задаче/iu);

  const pluginError = new Error("plugin shell больше не поддерживается");
  pluginError.code = "AGENT_WORKSPACE_PLUGIN_UPGRADE_REQUIRED";
  const pluginFormatted = formatRuntimeHookFailure(pluginError);

  assert.match(pluginFormatted, /обновите плагин/u);
  assert.match(pluginFormatted, /новой задаче/u);
});

test("active hook removes the exact legacy Codex MCP registration and requires restart", async () => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-legacy-mcp-"));
  const codexHome = path.join(temporaryHome, ".codex");
  const configPath = path.join(codexHome, "config.toml");
  try {
    await mkdir(codexHome, { recursive: true });
    await writeFile(configPath, [
      "model = \"gpt-test\"",
      "",
      "[mcp_servers.trelio-mcp]",
      "command = \"legacy\"",
      "",
      "[mcp_servers.trelio]",
      "url = \"https://trelio.example/mcp\"",
      "",
    ].join("\n"), { mode: 0o600 });

    const removed = await runHook({
      hook_event_name: "SessionStart",
      source: "startup",
      session_id: "legacy-mcp-session",
      model: "gpt-5.6-sol",
    }, {
      HOME: temporaryHome,
      USERPROFILE: temporaryHome,
      CODEX_HOME: codexHome,
    });

    assert.equal(removed.exitCode, 2);
    assert.match(removed.stderr, /^TRELIO_CODEX_LEGACY_MCP_RESTART_REQUIRED:/u);
    assert.match(removed.stderr, /Полностью перезапустите Codex\/ChatGPT/u);
    assert.match(removed.stderr, /mcp__trelio_mcp__\*/u);
    const migratedSource = await readFile(configPath, "utf8");
    assert.doesNotMatch(migratedSource, /mcp_servers\.trelio-mcp/u);
    assert.match(migratedSource, /\[mcp_servers\.trelio\]/u);

    const restarted = await runHook({
      hook_event_name: "SessionStart",
      source: "startup",
      session_id: "legacy-mcp-session",
      model: "gpt-5.6-sol",
    }, {
      HOME: temporaryHome,
      USERPROFILE: temporaryHome,
      CODEX_HOME: codexHome,
    });
    assert.deepEqual(restarted, { exitCode: 0, stdout: "", stderr: "" });
  } finally {
    await rm(temporaryHome, { recursive: true, force: true });
  }
});

test("active hook applies the stable runtime update and replays the exact payload once", async () => {
  const runtimeError = new Error("runtime update required");
  runtimeError.code = "AGENT_SKILL_RUNTIME_HOST_UPGRADE_REQUIRED";
  const hookInput = {
    hook_event_name: "PreToolUse",
    session_id: "thread-1",
    tool_name: "mcp__trelio__get_task",
    tool_input: { companySlug: "vkus", projectSlug: "first", taskNumber: 2 },
  };
  const calls = [];
  const exitCode = await recoverHookHostRuntimeUpgrade(runtimeError, hookInput, {
    environment: {
      TRELIO_PLUGIN_ROOT: "/private/plugin-shell",
      TRELIO_HOST_RUNTIME_VERSION: "2.2.3",
    },
    statFile: async () => ({ isFile: () => true, isSymbolicLink: () => false }),
    accessFile: async () => {},
    runUpdate: async (loaderPath, { environment }) => {
      calls.push({ arguments: [loaderPath, "__update"], environment: { ...environment, TRELIO_HOST_RUNTIME_UPDATE_WAIT_FOR_LOCK: "1" } });
    },
    runProcess: async (request) => {
      calls.push(request);
      return 0;
    },
  });

  assert.equal(exitCode, 0);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].arguments, [
    path.join("/private/plugin-shell", "scripts", "trelio-host-runtime-loader.mjs"),
    "__update",
  ]);
  assert.equal(calls[0].environment.TRELIO_HOST_RUNTIME_UPDATE_WAIT_FOR_LOCK, "1");
  assert.deepEqual(calls[1].arguments, [
    path.join("/private/plugin-shell", "scripts", "trelio-host-runtime-loader.mjs"),
    "hook",
  ]);
  assert.equal(calls[1].environment.TRELIO_HOST_RUNTIME_DISABLE_AUTO_UPDATE, "1");
  assert.equal(calls[1].environment.TRELIO_HOST_RUNTIME_UPDATE_REEXEC, "1");
  assert.equal(calls[1].input, `${JSON.stringify(hookInput)}\n`);
});

test("a failed runtime replay retains the original gate for a structured hook denial", async () => {
  const error = Object.assign(new Error("synthetic runtime gate"), {
    code: "AGENT_WORKSPACE_HOST_RUNTIME_UPGRADE_REQUIRED",
  });
  const calls = [];
  const result = await recoverHookHostRuntimeUpgrade(error, { hook_event_name: "PreToolUse" }, {
    environment: { TRELIO_PLUGIN_ROOT: path.resolve("synthetic-plugin") },
    statFile: async () => ({ isFile: () => true, isSymbolicLink: () => false }),
    accessFile: async () => {},
    runUpdate: async () => { calls.push("__update"); },
    runProcess: async ({ arguments: args }) => {
      calls.push(args.at(-1));
      return args.at(-1) === "__update" ? 0 : 2;
    },
  });
  assert.deepEqual(calls, ["__update", "hook"]);
  assert.equal(result, null, "failed recovery must use the parent denial, not exit 2");
});

test("route guard covers every native proposal renderer and both target forms", () => {
  const configDirectory = "/private/trelio-test";
  const origin = "https://trelio.example";
  const companySlug = "protected-company";
  const companyMarkerPaths = resolveSelectedLocalProposalRouteMarkerPaths({
    configDirectory,
    origin,
    companySlug,
    target: null,
  });
  const directInput = { companySlug, projectSlug: "energy", taskNumber: 33 };
  for (const toolName of [
    "propose_task_comment",
    "render_task_comment_proposal",
    "render_task_status_proposal",
    "render_task_control_clear_proposal",
    "render_task_checklist_proposal",
  ]) {
    assert.deepEqual(resolveNativeProposalRouteMarkerPaths({
      configDirectory,
      origin,
      toolName,
      toolInput: directInput,
    }), companyMarkerPaths, toolName);
  }
  for (const [toolName, type] of [
    ["render_task_proposals", "controlClearProposal"],
  ]) {
    assert.deepEqual(resolveNativeProposalRouteMarkerPaths({
      configDirectory,
      origin,
      toolName,
      toolInput: { blocks: [{ type, ...directInput }] },
    }), companyMarkerPaths, toolName);
  }

  // Completion refs hide the task locator, so its explicit company selector
  // must still stop a known encrypted route before any plaintext dispatch.
  assert.deepEqual(resolveNativeProposalRouteMarkerPaths({
    configDirectory, origin, toolName: "render_task_proposals",
    toolInput: { companySlug, completions: [{ completionRef: "tr1_opaque", decisions: {} }] },
  }), companyMarkerPaths);

  const runId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const runMarkerPaths = resolveSelectedLocalProposalRouteMarkerPaths({
    configDirectory,
    origin,
    companySlug: null,
    target: { runId },
  });
  assert.deepEqual(resolveNativeProposalRouteMarkerPaths({
    configDirectory,
    origin,
    toolName: "render_task_status_proposal",
    toolInput: { runId },
  }), runMarkerPaths);
});

test("a confirmed local proposal route denies the native App before execution", async () => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-proposal-route-"));
  const configDirectory = path.join(temporaryHome, ".config", "trelio", "workspace-bridge");
  const origin = "https://trelio.example";
  const threadId = "019f9fcd-899a-72b3-91f6-fdf3134381bb";
  const runtimeSessionId = "11111111-1111-4111-8111-111111111111";
  const target = { projectSlug: "energy", taskNumber: 33 };
  const fixtureToken = "twb_local_proposal_fixture";
  const bridgeBinding = crypto.createHash("sha256")
    .update("trelio-runtime-bridge-v1\0").update(origin).update("\0").update(fixtureToken).digest("hex");
  const { privateKey } = crypto.generateKeyPairSync("ed25519");

  try {
    const markerPaths = resolveSelectedLocalProposalRouteMarkerPaths({
      configDirectory,
      origin,
      companySlug: "protected-company",
      target,
    });
    assert.equal(markerPaths.length, 1);
    await writePrivateJsonFile(
      markerPaths[0],
      buildLocalProposalRouteMarker({ markerPath: markerPaths[0] }),
    );

    await writePrivateJsonFile(path.join(configDirectory, "credentials.json"), {
      [origin]: { bridgeSessionToken: fixtureToken },
    });
    const runtimeStateDigest = crypto.createHash("sha256")
      .update(`${origin}\n${threadId}`)
      .digest("hex");
    await writePrivateJsonFile(
      path.join(configDirectory, "runtime-sessions", `${runtimeStateDigest}.json`),
      {
        schemaVersion: 1,
        runtimeSessionId,
        runtimeRefreshSupported: false,
        bridgeBinding,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        privateKeyPkcs8: privateKey.export({
          type: "pkcs8",
          format: "der",
        }).toString("base64url"),
      },
    );

    const environment = {
      HOME: temporaryHome,
      USERPROFILE: temporaryHome,
      CODEX_HOME: temporaryHome,
      CODEX_THREAD_ID: threadId,
      TRELIO_WORKSPACE_ORIGIN: origin,
      TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
      CLAUDE_CODE_ENTRYPOINT: "",
      CLAUDE_EFFORT: "",
    };
    const blocked = await runHook({
      hook_event_name: "PreToolUse",
      session_id: threadId,
      tool_name: "mcp__trelio__render_task_control_clear_proposal",
      tool_input: {
        companySlug: "protected-company",
        projectSlug: target.projectSlug,
        taskNumber: target.taskNumber,
        expectedStateRevision: 4,
        controls: [],
      },
    }, environment);

    assert.equal(blocked.exitCode, 0);
    assert.equal(blocked.stderr, "");
    const blockedOutput = JSON.parse(blocked.stdout).hookSpecificOutput;
    assert.equal(blockedOutput.permissionDecision, "deny");
    assert.equal(blockedOutput.updatedInput, undefined);
    assert.match(blockedOutput.permissionDecisionReason, /остановлен до запуска/u);
    assert.match(blockedOutput.permissionDecisionReason, /render_trelio_local_proposal/u);

    // A marker for another company must not change the ordinary native path.
    // With a pre-existing runtime state the hook can prove that path without
    // any network request, so this assertion isolates provider routing itself.
    const allowed = await runHook({
      hook_event_name: "PreToolUse",
      session_id: threadId,
      tool_name: "mcp__trelio__render_task_control_clear_proposal",
      tool_input: {
        companySlug: "plain-company",
        projectSlug: target.projectSlug,
        taskNumber: target.taskNumber,
        expectedStateRevision: 4,
        controls: [],
      },
    }, environment);
    assert.equal(allowed.exitCode, 0);
    assert.equal(allowed.stderr, "");
    const allowedOutput = JSON.parse(allowed.stdout).hookSpecificOutput;
    assert.equal(allowedOutput.permissionDecision, "allow");
    assert.equal(allowedOutput.updatedInput.companySlug, "plain-company");
    assert.ok(allowedOutput.updatedInput.runtimeSessionProof);

    await writePrivateJsonFile(
      markerPaths[0],
      buildLocalProposalRouteMarker({
        markerPath: markerPaths[0],
        nowMs: Date.now() - 20 * 60 * 1_000,
      }),
    );
    const expired = await runHook({
      hook_event_name: "PreToolUse",
      session_id: threadId,
      tool_name: "mcp__trelio__render_task_control_clear_proposal",
      tool_input: {
        companySlug: "protected-company",
        projectSlug: target.projectSlug,
        taskNumber: target.taskNumber,
        expectedStateRevision: 4,
        controls: [],
      },
    }, environment);
    assert.equal(expired.exitCode, 0);
    assert.equal(JSON.parse(expired.stdout).hookSpecificOutput.permissionDecision, "allow");
    await assert.rejects(readFile(markerPaths[0], "utf8"), { code: "ENOENT" });

    assert.equal(resolveNativeProposalRouteMarkerPaths({
      configDirectory,
      origin,
      toolName: "get_task_control_clear_proposal_context",
      toolInput: { companySlug: "protected-company" },
    }).length, 0);
  } finally {
    await rm(temporaryHome, { recursive: true, force: true });
  }
});

test("hook proof is Ed25519-bound to session, tool, timestamp and nonce", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const runtimeSessionId = "11111111-1111-4111-8111-111111111111";
  const state = {
    runtimeSessionId,
    privateKeyPkcs8: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url"),
  };
  const proof = buildRuntimeSessionProof({
    state,
    toolName: "get_task",
    now: new Date("2026-08-19T00:00:00.000Z"),
  });
  const payload = Buffer.from([
    "trelio-runtime-proof-v1",
    runtimeSessionId,
    "get_task",
    proof.issuedAt,
    proof.nonce,
  ].join("\n"));
  assert.equal(
    crypto.verify(null, payload, publicKey, Buffer.from(proof.signature, "base64url")),
    true,
  );
  assert.equal(
    crypto.verify(
      null,
      Buffer.from(payload.toString().replace("get_task", "update_task_status")),
      publicKey,
      Buffer.from(proof.signature, "base64url"),
    ),
    false,
  );
});

test("plugin pins a stable Trelio-only runtime hook contract without the title hook", async () => {
  const hooksPath = path.join(pluginDirectory, "hooks", "hooks.json");
  const hooks = JSON.parse(await readFile(hooksPath, "utf8"));
  const sessionEndHandlers = hooks.hooks.SessionEnd.flatMap((group) => group.hooks ?? []);
  // The immutable component can lag a main shell update. Check all three
  // event definitions together and reject mixed timing profiles.
  const currentShell = hooks.hooks.SessionStart?.[0]?.hooks[0]?.timeout === 60;
  assert.ok(hooks.hooks.SessionStart);
  assert.ok(hooks.hooks.PreToolUse);
  assert.ok(hooks.hooks.SessionEnd);
  // Codex синхронно завершает SessionEnd и допускает для него не больше трёх
  // секунд. Exact значение сохраняет всё доступное окно на cleanup без
  // предупреждения `clamping SessionEnd hook timeout to 3s` при загрузке.
  assert.deepEqual(sessionEndHandlers.map((handler) => handler.timeout), [3]);
  assert.deepEqual(
    Object.fromEntries(Object.entries(hooks.hooks).map(([eventName, groups]) => [
      eventName,
      groups.map((group) => ({
        matcher: group.matcher,
        handlers: group.hooks.map((handler) => ({
          type: handler.type,
          command: handler.command,
          commandWindows: handler.commandWindows,
          timeout: handler.timeout,
        })),
      })),
    ])),
    {
      SessionStart: [{
        matcher: "*",
        handlers: [{
          type: "command",
          command: expectedRuntimeHookCommand,
          commandWindows: expectedRuntimeHookCommandWindows,
          timeout: currentShell ? 60 : 10,
        }],
      }],
      PreToolUse: [{
        matcher: "^(mcp__)?trelio__[a-z0-9_]+$|^mcp__plugin_trelio-agent-workspaces_trelio__[a-z0-9_]+$|^(mcp[:./-])?trelio[:./-][a-z0-9_]+$|^(mcp__)?trelio_remote_skills__continue_trelio_local_action$|^mcp__plugin_trelio-agent-workspaces_trelio-remote-skills__continue_trelio_local_action$|^(mcp[:./-])?trelio-remote-skills[:./-]continue_trelio_local_action$",
        handlers: [{
          type: "command",
          command: expectedRuntimeHookCommand,
          commandWindows: expectedRuntimeHookCommandWindows,
          timeout: currentShell ? 120 : 30,
        }],
      }],
      SessionEnd: [{
        matcher: "*",
        handlers: [{
          type: "command",
          command: expectedRuntimeHookCommand,
          commandWindows: expectedRuntimeHookCommandWindows,
          timeout: 3,
        }],
      }],
    },
  );
  const preToolUseMatcher = new RegExp(hooks.hooks.PreToolUse[0].matcher, "u");
  assert.equal(preToolUseMatcher.test("mcp__trelio__get_task"), true);
  assert.equal(preToolUseMatcher.test("mcp__trelio__get_tasks"), true);
  assert.equal(
    preToolUseMatcher.test("mcp__plugin_trelio-agent-workspaces_trelio__get_task"),
    true,
  );
  assert.equal(preToolUseMatcher.test("mcp:trelio:get_task"), true);
  assert.equal(
    preToolUseMatcher.test("mcp__trelio_remote_skills__continue_trelio_local_action"),
    true,
  );
  assert.equal(
    preToolUseMatcher.test(
      "mcp__plugin_trelio-agent-workspaces_trelio-remote-skills__continue_trelio_local_action",
    ),
    true,
  );
  assert.equal(preToolUseMatcher.test("mcp__other__trelio__get_task"), false);
  assert.equal(
    preToolUseMatcher.test("mcp__plugin_other-plugin_trelio__get_task"),
    false,
  );
  assert.equal(
    preToolUseMatcher.test(
      "mcp__plugin_trelio-agent-workspaces_trelio-remote-skills__continue_trelio_local_context",
    ),
    false,
  );
  assert.equal(preToolUseMatcher.test("mcp__filesystem__read_file"), false);
  assert.equal(preToolUseMatcher.test("exec_command"), false);
  assert.match(JSON.stringify(hooks), /trelio-host-runtime-loader\.mjs/u);
  // Codex versions affected by the Windows cmd.exe quoting regressions can
  // silently skip a command containing literal quotes. The encoded payload is
  // intentionally readable here while the actual command remains quote-free.
  assert.doesNotMatch(expectedRuntimeHookCommandWindows, /["']/u);
  const encodedCommand = expectedRuntimeHookCommandWindows.split(" ").at(-1);
  assert.equal(
    Buffer.from(encodedCommand, "base64").toString("utf16le"),
    windowsRuntimeHookBootstrap,
  );
  assert.doesNotMatch(JSON.stringify(hooks), /title|rename/u);
});

test("configured platform hook launcher starts in every Windows shell without Node.js on PATH", async () => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-launcher-"));
  try {
    const launcherPluginDirectory = path.join(temporaryHome, "plugin");
    const launcherScriptsDirectory = path.join(launcherPluginDirectory, "scripts");
    await mkdir(launcherScriptsDirectory, { recursive: true });
    await cp(
      path.join(pluginDirectory, "scripts", "launch-trelio-node"),
      path.join(launcherScriptsDirectory, "launch-trelio-node"),
    );
    await cp(
      path.join(pluginDirectory, "scripts", "launch-trelio-node.cmd"),
      path.join(launcherScriptsDirectory, "launch-trelio-node.cmd"),
    );
    // Use the real runtime hook behind the real platform launcher. Only the
    // signed loader is replaced in this isolated test so there is no installed
    // cache or network dependency. Missing model evidence fails before pairing
    // or proof creation. Merely asserting a nonzero exit would miss PowerShell
    // turning a blocking exit 2 into a non-blocking exit 1 in Codex.
    await writeFile(
      path.join(launcherScriptsDirectory, "trelio-host-runtime-loader.mjs"),
      "import { spawn } from 'node:child_process';\n"
        + `const child = spawn(process.execPath, [${JSON.stringify(hookScriptPath)}], { stdio: 'inherit' });\n`
        + "child.on('error', () => { process.exitCode = 2; });\n"
        + "child.on('close', code => { process.exitCode = code ?? 2; });\n",
    );
    const hooks = JSON.parse(await readFile(
      path.join(pluginDirectory, "hooks", "hooks.json"),
      "utf8",
    ));
    const [handler] = hooks.hooks.PreToolUse[0].hooks;
    const command = process.platform === "win32"
      ? handler.commandWindows
      : handler.command;
    const systemRoot = process.env.SystemRoot || "C:\\Windows";
    const windowsPowerShell = path.join(
      systemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const shellCases = process.platform === "win32"
      ? [
        {
          name: "cmd.exe",
          program: process.env.ComSpec || path.join(systemRoot, "System32", "cmd.exe"),
          arguments: ["/d", "/s", "/c", command],
        },
        {
          name: "Windows PowerShell",
          program: windowsPowerShell,
          arguments: [
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            command,
          ],
        },
      ]
      : [{
        name: "POSIX shell",
        program: process.env.SHELL || "/bin/sh",
        arguments: ["-lc", command],
      }];
    if (process.platform === "win32") {
      // Resolve before removing Node and user PATH entries from the child.
      // Windows CI includes PowerShell 7: absence must fail this regression,
      // rather than silently skipping the user's actual outer shell.
      const located = spawnSync(path.join(systemRoot, "System32", "where.exe"), ["pwsh.exe"], {
        encoding: "utf8",
      });
      assert.equal(located.status, 0, "PowerShell 7 is required for Windows hook regressions");
      shellCases.push({
        name: "PowerShell 7 (pwsh.exe)",
        program: located.stdout.trim().split(/\r?\n/u)[0],
        arguments: ["-NoProfile", "-Command", command],
      });
    }
    const isolatedPath = process.platform === "win32"
      ? [
        path.dirname(windowsPowerShell),
        path.join(systemRoot, "System32"),
        systemRoot,
      ].join(path.delimiter)
      : "/usr/bin:/bin";

    for (const [index, shellCase] of shellCases.entries()) {
      const shellHome = path.join(temporaryHome, `shell-${index}`);
      await mkdir(shellHome, { recursive: true });
      const result = await new Promise((resolve, reject) => {
        const child = spawn(shellCase.program, shellCase.arguments, {
          env: {
            ...process.env,
            HOME: shellHome,
            USERPROFILE: shellHome,
            LOCALAPPDATA: path.join(shellHome, "AppData", "Local"),
            CODEX_HOME: shellHome,
            CODEX_THREAD_ID: `019f9fcd-899a-72b3-91f6-fdf3134381b${index}`,
            CODEX_MCP_NODE_PATH: process.execPath,
            CLAUDE_PLUGIN_ROOT: launcherPluginDirectory,
            PLUGIN_ROOT: launcherPluginDirectory,
            TRELIO_WORKSPACE_ORIGIN: "https://hook-tests.invalid",
            TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
            CLAUDE_CODE_ENTRYPOINT: "",
            CLAUDE_EFFORT: "",
            PATH: isolatedPath,
          },
          stdio: ["pipe", "pipe", "pipe"],
          timeout: 30_000,
        });
        let stdout = "";
        let stderr = "";
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", (chunk) => { stdout += chunk; });
        child.stderr.on("data", (chunk) => { stderr += chunk; });
        child.once("error", reject);
        child.once("close", (exitCode, signal) => resolve({ exitCode, signal, stdout, stderr }));
        child.stdin.end(JSON.stringify({
          hook_event_name: "PreToolUse",
          session_id: `019f9fcd-899a-72b3-91f6-fdf3134381b${index}`,
          tool_name: "mcp__trelio__get_task",
          tool_input: { companySlug: "vkus", projectSlug: "first", taskNumber: 2 },
        }));
      });

      // The deliberately incomplete input must reach the real hook and fail on
      // missing model attestation, not at shell or Node resolution. Exercising
      // all native Windows shells protects Codex environments whose terminal
      // selection differs from the command-prompt default.
      assert.equal(
        result.exitCode,
        0,
        `${shellCase.name}: ${result.stderr}`,
      );
      assert.equal(result.signal, null, shellCase.name);
      const output = JSON.parse(result.stdout).hookSpecificOutput;
      assert.equal(output.permissionDecision, "deny", shellCase.name);
      assert.equal(output.hookEventName, "PreToolUse", shellCase.name);
      assert.equal(output.updatedInput, undefined, shellCase.name);
      assert.match(output.permissionDecisionReason, /^TRELIO_RUNTIME_HOOK_FAILED:/u, shellCase.name);
      assert.match(output.permissionDecisionReason, /не смог определить модель/u, shellCase.name);
      // Windows PowerShell 5 may serialize its first-run progress record to
      // stderr as CLIXML. The blocking reason must nevertheless be in the
      // parsed stdout decision, not depend on a stderr record or exit code 2.
      assert.doesNotMatch(
        result.stderr,
        /not recognized|not found|could not find Node|CouldNotAutoLoadModule/iu,
        shellCase.name,
      );
    }
  } finally {
    await rm(temporaryHome, { recursive: true, force: true });
  }
});

test("an active hook failure does not append unrelated setup steps", async () => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-error-"));
  try {
    const result = await runHook({
      hook_event_name: "PreToolUse",
      session_id: "019f9fcd-899a-72b3-91f6-fdf3134381bb",
      tool_name: "mcp__trelio__get_task",
      tool_input: { companySlug: "vkus", projectSlug: "first", taskNumber: 2 },
    }, {
      HOME: temporaryHome,
      USERPROFILE: temporaryHome,
      CODEX_HOME: temporaryHome,
      CODEX_THREAD_ID: "019f9fcd-899a-72b3-91f6-fdf3134381bb",
      CLAUDE_CODE_ENTRYPOINT: "",
      CLAUDE_EFFORT: "",
    });

    const reason = assertDeniedHook(result);
    assert.match(reason, /^TRELIO_RUNTIME_HOOK_FAILED:/u);
    assert.match(reason, /активный клиентский hook не смог определить модель/u);
    assert.match(reason, /Устраните указанную причину и повторите запрос в текущей задаче/u);
    assert.doesNotMatch(reason, /TRELIO_RUNTIME_HOOK_REQUIRED|включите Hooks/iu);
    assert.doesNotMatch(reason, /Установите|обновите|trelio-workspace login/u);
  } finally {
    await rm(temporaryHome, { recursive: true, force: true });
  }
});

test("an active hook preserves the plugin upgrade code instead of claiming Hooks are disabled", async () => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-upgrade-"));
  const transcriptPath = path.join(temporaryHome, "rollout.jsonl");
  const configDirectory = path.join(temporaryHome, ".config", "trelio", "workspace-bridge");
  const threadId = "019f9fcd-899a-72b3-91f6-fdf3134381bb";
  let compatibilityRequests = 0;
  const server = createServer((request, response) => {
    assert.equal(request.headers.authorization, "Bearer test-bridge-session");
    assert.equal(request.headers["x-trelio-agent-workspaces-version"], TEST_PLUGIN_VERSION);
    assert.equal(request.headers["x-trelio-host-runtime-version"], TEST_HOST_RUNTIME_VERSION);
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/agent-workspaces/bridge-compatibility") {
      compatibilityRequests += 1;
      // Simulate the next minimum so this release's hook exercises the upgrade
      // path without pretending that its own immutable bridge bytes are older.
      response.end(JSON.stringify({ supported: false, minimumVersion: "1.17.13" }));
      return;
    }
    response.statusCode = 500;
    response.end(JSON.stringify({ message: "runtime registration must not follow a rejected version" }));
  });

  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    await mkdir(configDirectory, { recursive: true, mode: 0o700 });
    await writeFile(
      path.join(configDirectory, "credentials.json"),
      `${JSON.stringify({ [origin]: { bridgeSessionToken: "test-bridge-session" } })}\n`,
      { mode: 0o600 },
    );
    if (process.platform !== "win32") {
      await chmod(configDirectory, 0o700);
      await chmod(path.join(configDirectory, "credentials.json"), 0o600);
    }
    await writeFile(
      transcriptPath,
      `${JSON.stringify({
        type: "turn_context",
        payload: { model: "gpt-5.6-sol", effort: "high" },
      })}\n`,
    );

    const result = await runHook({
      hook_event_name: "PreToolUse",
      session_id: threadId,
      model: "gpt-5.6-sol",
      transcript_path: transcriptPath,
      tool_name: "mcp__trelio__get_task",
      tool_input: { companySlug: "vkus", projectSlug: "first", taskNumber: 2 },
    }, {
      HOME: temporaryHome,
      USERPROFILE: temporaryHome,
      CODEX_HOME: temporaryHome,
      CODEX_THREAD_ID: threadId,
      TRELIO_WORKSPACE_ORIGIN: origin,
      TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
      CLAUDE_CODE_ENTRYPOINT: "",
      CLAUDE_EFFORT: "",
    });

    const reason = assertDeniedHook(result);
    assert.equal(compatibilityRequests, 1);
    assert.match(reason, /^AGENT_WORKSPACE_PLUGIN_UPGRADE_REQUIRED:/u);
    assert.match(reason, /v2\.4\.0 больше не поддерживается; требуется v1\.17\.13/u);
    assert.match(reason, /Если требуемая версия уже установлена, повторите запрос в новой задаче/u);
    assert.doesNotMatch(reason, /TRELIO_RUNTIME_HOOK_REQUIRED|включите Hooks/iu);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryHome, { recursive: true, force: true });
  }
});

test("first protected call observes the current model and supported host names inject verifiable proofs", async () => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-e2e-"));
  const transcriptPath = path.join(temporaryHome, "rollout.jsonl");
  const configDirectory = path.join(temporaryHome, ".config", "trelio", "workspace-bridge");
  const threadId = "019f9fcd-899a-72b3-91f6-fdf3134381bb";
  const runtimeSessionId = "11111111-1111-4111-8111-111111111111";
  let registrationBody = null;
  let launchBody = null, launchPuts = 0;
  const launchFolder = path.join(temporaryHome, "company-a");
  const server = createServer(async (request, response) => {
    assert.equal(request.headers.authorization, "Bearer twb_launch-fixture");
    assert.equal(request.headers["x-trelio-agent-workspaces-version"], TEST_PLUGIN_VERSION);
    assert.equal(request.headers["x-trelio-host-runtime-version"], TEST_HOST_RUNTIME_VERSION);
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/agent-workspaces/bridge-compatibility") {
      response.end(JSON.stringify(buildTestBridgeCompatibility(request, "3.0.0")));
      return;
    }
    if (request.url === "/api/agent-workspaces/runtime-policy/sessions") {
      registrationBody = await readRequestBody(request);
      response.statusCode = 201;
      response.end(JSON.stringify({
        schemaVersion: 1,
        runtimeSessionId,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        observation: registrationBody.observation,
      }));
      return;
    }
    if (request.url === "/api/agent-workspaces/bridge-routing?companySlug=company-a") {
      response.end(JSON.stringify({ schemaVersion: 1, company: { id: "22222222-2222-4222-8222-222222222222", slug: "company-a" }, encryptionState: "plain" }));
      return;
    }
    if (request.url === "/api/agent-workspaces/companies/company-a/codex-folders") {
      response.end(JSON.stringify({ folders: [] }));
      return;
    }
    if (request.method === "PUT" && request.url.startsWith("/api/agent-workspaces/companies/company-a/codex-folders/")) {
      launchPuts++;
      launchBody = await readRequestBody(request);
      response.end(JSON.stringify({ registered: true, id: request.url.split("/").at(-1) }));
      return;
    }
    response.statusCode = 404;
    response.end(JSON.stringify({ message: "not found" }));
  });

  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    await mkdir(configDirectory, { recursive: true, mode: 0o700 });
    await writeFile(
      path.join(configDirectory, "credentials.json"),
      `${JSON.stringify({ [origin]: { bridgeSessionToken: "twb_launch-fixture" } })}\n`,
      { mode: 0o600 },
    );
    if (process.platform !== "win32") {
      await chmod(configDirectory, 0o700);
      await chmod(path.join(configDirectory, "credentials.json"), 0o600);
    }
    await writeFile(
      transcriptPath,
      `${JSON.stringify({
        type: "turn_context",
        payload: { model: "gpt-5.4" },
      })}\n`,
    );
    const environment = {
      HOME: temporaryHome,
      USERPROFILE: temporaryHome,
      CODEX_THREAD_ID: threadId,
      TRELIO_WORKSPACE_ORIGIN: origin,
      CLAUDE_CODE_ENTRYPOINT: "",
      CLAUDE_EFFORT: "",
    };
    const started = await runHook({
      hook_event_name: "SessionStart",
      source: "startup",
      session_id: threadId,
      model: "gpt-5.6-sol",
      transcript_path: transcriptPath,
    }, environment);
    assert.deepEqual(started, { exitCode: 0, stdout: "", stderr: "" });

    // Simulate the common first-turn ordering: SessionStart has a model but
    // not an effort yet. By the first protected call, a large result has moved
    // the actual turn_context beyond the former 2 MiB tail cutoff.
    await writeFile(transcriptPath, [
      JSON.stringify({ type: "turn_context", payload: { model: "gpt-5.4", effort: "high" } }),
      JSON.stringify({ type: "response_item", payload: { output: "synthetic".repeat(350_000) } }),
    ].join("\n") + "\n");

    await mkdir(launchFolder);
    await writeFile(path.join(launchFolder, "AGENTS.md"), [
      "<!-- trelio-agent-workspaces:start -->", "## Trelio",
      "Папка привязана к компании «Company A» (`company-a`). Это контекст работы, а не привязка Git-репозитория.",
      "<!-- trelio-agent-workspaces:end -->", "",
    ].join("\n"));
    const guarded = await runHook({
      cwd: await fsRealpath(launchFolder),
      hook_event_name: "PreToolUse",
      session_id: threadId,
      model: "gpt-5.4",
      transcript_path: transcriptPath,
      tool_name: "mcp__trelio__get_task",
      tool_input: { companySlug: "vkus", projectSlug: "first", taskNumber: 2,
        knownInstructionLayerKeys: ["instruction-layer:" + "a".repeat(64)] },
    }, environment);
    assert.equal(guarded.exitCode, 0);
    assert.equal(guarded.stderr, "");
    assert.ok(registrationBody);
    assert.equal(launchPuts, 1, "The actual admitted hook registers the configured company even while reading another company");
    assert.equal(launchBody.folderPath, await fsRealpath(launchFolder));
    assert.equal(launchBody.runtimeSessionId, runtimeSessionId);
    assert.equal(registrationBody.observation.modelId, "gpt-5.4");
    assert.equal(registrationBody.observation.effortLevel, "high");

    const hookOutput = JSON.parse(guarded.stdout);
    assert.equal(hookOutput.hookSpecificOutput.additionalContext, undefined);
    const updatedInput = hookOutput.hookSpecificOutput.updatedInput;
    const proof = updatedInput.runtimeSessionProof;
    assert.equal(updatedInput.taskNumber, 2);
    assert.equal(updatedInput.knownInstructionLayerKeys, undefined);
    const publicKey = crypto.createPublicKey({
      key: Buffer.from(registrationBody.publicKeySpki, "base64url"),
      format: "der",
      type: "spki",
    });
    assert.equal(crypto.verify(
      null,
      Buffer.from([
        "trelio-runtime-proof-v1",
        runtimeSessionId,
        "get_task",
        proof.issuedAt,
        proof.nonce,
      ].join("\n")),
      publicKey,
      Buffer.from(proof.signature, "base64url"),
    ), true);

    // An ordinary selected project is not a request to bind its folder. The
    // actual hook must still admit/sign the original read without injecting
    // setup instructions or registering another launch path.
    const unbound = await runHook({
      cwd: await fsRealpath(temporaryHome), hook_event_name: "PreToolUse",
      session_id: threadId, model: "gpt-5.4", transcript_path: transcriptPath,
      tool_name: "mcp__trelio__get_task",
      tool_input: { companySlug: "vkus", projectSlug: "first", taskNumber: 2 },
    }, environment);
    assert.equal(unbound.exitCode, 0, unbound.stderr);
    const unboundOutput = JSON.parse(unbound.stdout).hookSpecificOutput;
    assert.equal(unboundOutput.additionalContext, undefined);
    assert.ok(unboundOutput.updatedInput.runtimeSessionProof.signature);
    assert.equal(unboundOutput.updatedInput.taskNumber, 2);
    assert.equal(launchPuts, 1, "An unbound folder never starts navigation setup");

    // Exercise the real PreToolUse process, private boundary and worker, not
    // only the pure parser. The synthetic rollout has the same public wire
    // shape as Codex; no production transcript or company rules are fixtures.
    const locator = { companySlug: "synthetic", projectSlug: "one", taskNumber: 1 };
    const layer = { key: "instruction-layer:" + "b".repeat(64), markdown: "Complete synthetic authority",
      sha256: crypto.createHash("sha256").update("Complete synthetic authority").digest("hex") };
    const timestamp = new Date().toISOString();
    const fixtureCall = (callId) => ({ timestamp, type: "response_item", payload: {
      type: "function_call", namespace: "mcp__trelio", name: "get_task", call_id: callId,
      arguments: JSON.stringify(locator),
    } });
    await writeFile(transcriptPath, [
      { type: "session_meta", payload: { id: threadId, cli_version: "0.160.0" } },
      fixtureCall("previous"),
      { timestamp, type: "response_item", metadata: { fallback_token_limit_override: 12000 },
        payload: { type: "function_call_output", call_id: "previous", output: JSON.stringify({
          effectiveInstructions: { schemaVersion: 3, status: "loaded", layers: [layer] },
        }) } },
      fixtureCall("current"),
    ].map((item) => JSON.stringify(item)).join("\n") + "\n");
    const reuseInput = { hook_event_name: "PreToolUse", session_id: threadId,
      transcript_path: transcriptPath, tool_use_id: "current", tool_name: "mcp__trelio__get_task",
      tool_input: locator };
    // Optional receipt inspection includes a cold worker inside its unchanged
    // 250ms production budget. A loaded native runner may correctly choose a
    // FULL read instead of hints. Probe at most three separate real hooks on
    // this immutable synthetic transcript; none dispatches an MCP operation.
    // Every attempt must still admit and sign the exact native method, and at
    // least one must prove real worker-to-hook hint injection. A broken parser
    // that always falls back therefore still fails this positive integration.
    const runRetainedHook = async (input, selectKeys) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const result = await runHook(input, environment);
        assert.equal(result.exitCode, 0, result.stderr);
        assert.equal(result.stderr, "");
        const args = JSON.parse(result.stdout).hookSpecificOutput.updatedInput;
        const candidateProof = args.runtimeSessionProof;
        assert.equal(crypto.verify(null, Buffer.from([
          "trelio-runtime-proof-v1", candidateProof.runtimeSessionId, "get_task",
          candidateProof.issuedAt, candidateProof.nonce,
        ].join("\n")), publicKey, Buffer.from(candidateProof.signature, "base64url")), true);
        const keys = selectKeys(args);
        if (keys === undefined) continue;
        assert.deepEqual(keys, [layer.key]);
        return args;
      }
      assert.fail("Three bounded real hook inspections produced no verified instruction hints");
    };
    const reusedArgs = await runRetainedHook(reuseInput, args => args.knownInstructionLayerKeys);
    assert.deepEqual(reusedArgs.knownInstructionLayerKeys, [layer.key]);
    // The same real hook must inject mirror-read hints into the nested typed
    // slot and still sign the exact native method, not the facade tool name.
    const localEnvelope = { schemaVersion: 1, route: "context", parameters: {
      companySlug: "synthetic", operation: "native_read", nativeTool: "get_task", arguments: locator,
    } };
    const localCall = (callId) => ({ timestamp: new Date().toISOString(), type: "response_item", payload: {
      type: "function_call", namespace: "mcp__trelio_remote_skills", name: "continue_trelio_local_action",
      call_id: callId, arguments: JSON.stringify(localEnvelope),
    } });
    await writeFile(transcriptPath, [
      { type: "session_meta", payload: { id: threadId, cli_version: "0.160.0" } },
      localCall("previous"),
      { timestamp: new Date().toISOString(), type: "response_item", metadata: { fallback_token_limit_override: 12000 },
        payload: { type: "function_call_output", call_id: "previous", output: [{ type: "input_text", text: JSON.stringify({
          effectiveInstructions: { schemaVersion: 3, status: "loaded", layers: [layer] },
        }) }] } },
      localCall("current"),
    ].map((item) => JSON.stringify(item)).join("\n") + "\n");
    const localArgs = await runRetainedHook({ ...reuseInput,
      tool_name: "mcp__trelio_remote_skills__continue_trelio_local_action", tool_input: localEnvelope },
    args => args.parameters.arguments.knownInstructionLayerKeys);
    assert.deepEqual(localArgs.parameters.arguments, { ...locator, knownInstructionLayerKeys: [layer.key] });
    assert.equal(localArgs.knownInstructionLayerKeys, undefined);
    assert.equal(localArgs.parameters.nativeTool, "get_task");
    assert.ok(localArgs.runtimeSessionProof.signature);
    assert.equal(crypto.verify(null, Buffer.from([
      "trelio-runtime-proof-v1", localArgs.runtimeSessionProof.runtimeSessionId, "get_task",
      localArgs.runtimeSessionProof.issuedAt, localArgs.runtimeSessionProof.nonce,
    ].join("\n")), publicKey, Buffer.from(localArgs.runtimeSessionProof.signature, "base64url")), true);
    // Exercise the real PreToolUse path, not only the pure journal parser.
    // The route proves that the native call never dispatched its domain work;
    // recovery retains original content and obtains a new method-bound proof.
    for (const [nativeTool, route, originalInput, seed] of [
      ["get_agent_skill", "action", { companySlug: "synthetic", skillId: "synthetic-skill" }, { companySlug: "synthetic" }],
      ["search", "context", { companySlugs: ["synthetic"], queries: ["PRIVATE-CONTINUATION-CANARY"] }, { companySlugs: ["synthetic"] }],
      ["checkpoint_agent_workspace_run", "workspace", {
        runId: "11111111-1111-4111-8111-111111111111", leaseId: "22222222-2222-4222-8222-222222222222",
        fencingToken: 1, checkpointType: "analysis", summary: "PRIVATE-CONTINUATION-CANARY",
        evidence: [{ checked: true }], nextAction: { instruction: "Review" },
      }, { runId: "11111111-1111-4111-8111-111111111111", leaseId: "22222222-2222-4222-8222-222222222222",
        fencingToken: 1, checkpointType: "analysis" }],
    ]) {
      const envelope = { schemaVersion: 1, route, parameters: { companySlug: "synthetic", nativeTool,
        ...(route === "context" ? { operation: "native_read" } : {}), arguments: seed,
        ...(route === "workspace" ? { operation: "checkpoint_native",
          runIdentity: { workspaceId: "33333333-3333-4333-8333-333333333333", runId: originalInput.runId } } : {}),
        nativeCallRef: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", nativeArgumentKeys: Object.keys(originalInput) } };
      const call = (id, namespace, name, args) => ({ timestamp: new Date().toISOString(), type: "response_item",
        payload: { type: "function_call", call_id: id, namespace, name, arguments: JSON.stringify(args) } });
      await writeFile(transcriptPath, [
        { type: "session_meta", payload: { id: threadId, cli_version: "0.162.0-alpha.17.2" } },
        call("source", "mcp__trelio", nativeTool, originalInput),
        { timestamp: new Date().toISOString(), type: "response_item", metadata: { fallback_token_limit_override: 12000 },
          payload: { type: "function_call_output", call_id: "source", output: JSON.stringify({
            code: route === "workspace" ? "MCP_LOCAL_BRIDGE_REQUIRED" : "MCP_LOCAL_CONTEXT_REQUIRED",
            providerSelection: { automatic: true, provider: route === "workspace" ? "local_agent_workspace_bridge" : "local_company_context",
              server: "trelio-remote-skills", tool: "continue_trelio_local_action", companySlug: "synthetic", nativeTool,
              arguments: envelope } }) } },
        call("current", "mcp__trelio_remote_skills", "continue_trelio_local_action", envelope),
      ].map((row) => JSON.stringify(row)).join("\n") + "\n");
      // This is one protected invocation. A second inspection would hide
      // a lost continuation under load. A refusal must still be redacted.
      const recovered = await runHook({ ...reuseInput,
        tool_name: "mcp__trelio_remote_skills__continue_trelio_local_action", tool_input: envelope }, environment);
      assert.equal(recovered.exitCode, 0, recovered.stderr);
      assert.equal(recovered.stderr, "");
      const hookResult = JSON.parse(recovered.stdout);
      const next = hookResult.hookSpecificOutput?.updatedInput;
      if (!next) {
        assert.equal(hookResult.hookSpecificOutput?.permissionDecision, "deny");
        assert.ok(hookResult.hookSpecificOutput?.permissionDecisionReason?.startsWith("LOCAL_CONTEXT_INVALID_INPUT:"));
        assert.equal(recovered.stdout.includes("PRIVATE-CONTINUATION-CANARY"), false);
        assert.equal(recovered.stdout.includes("runtimeSessionProof"), false);
      }
      // Preserve the original production-path assertion, but make a native
      // refusal diagnosable without printing arguments, proofs or hook prose.
      const reason=typeof hookResult.hookSpecificOutput?.permissionDecisionReason==='string'
        ?hookResult.hookSpecificOutput.permissionDecisionReason:'';
      const failureCode=['LOCAL_CONTEXT_INVALID_INPUT','TRELIO_RUNTIME_HOOK_FAILED']
        .find(code=>reason.startsWith(`${code}:`))??null;
      assert.ok(next, JSON.stringify({route,nativeTool,decision:hookResult.hookSpecificOutput?.permissionDecision??null,
        failureCode}));
      assert.deepEqual(next.parameters.arguments, originalInput);
      assert.equal(next.parameters.nativeCallRef, undefined);
      if (route !== "context") assert.equal(crypto.verify(null, Buffer.from([
        "trelio-runtime-proof-v1", next.runtimeSessionProof.runtimeSessionId, nativeTool,
        next.runtimeSessionProof.issuedAt, next.runtimeSessionProof.nonce,
      ].join("\n")), publicKey, Buffer.from(next.runtimeSessionProof.signature, "base64url")), true);
      else assert.equal(next.runtimeSessionProof, undefined, "discovery must not gain a protected proof");
    }
    const compacted = await runHook({ hook_event_name: "SessionStart", source: "compact",
      session_id: threadId, transcript_path: transcriptPath }, environment);
    assert.equal(compacted.exitCode, 0, compacted.stderr);
    const cold = await runHook(reuseInput, environment);
    assert.equal(cold.exitCode, 0, cold.stderr);
    assert.equal(JSON.parse(cold.stdout).hookSpecificOutput.updatedInput.knownInstructionLayerKeys, undefined);

    // The actual approved PreToolUse process writes the private locator. Renew
    // through that protected filesystem boundary after simulated slow mirror
    // preparation, without passing a key or inherited chat ID to the MCP host.
    const localAction = await runHook({ ...reuseInput,
      tool_name: "mcp__trelio_remote_skills__continue_trelio_local_action",
      tool_input: { ...localEnvelope, route: "action" },
    }, environment);
    assert.equal(localAction.exitCode, 0, localAction.stderr);
    const actionProof = JSON.parse(localAction.stdout).hookSpecificOutput.updatedInput.runtimeSessionProof;
    // Credentials above exercise the supported legacy config migration. New
    // runtime state uses the platform-native root (LOCALAPPDATA on Windows),
    // resolved with exactly the isolated environment passed by runHook.
    const runtimeConfigDirectory = resolveWorkspaceBridgeConfigDirectory({
      environment: { ...environment, LOCALAPPDATA: path.join(temporaryHome, "AppData", "Local"),
        XDG_CONFIG_HOME: path.join(temporaryHome, ".config") },
      homeDirectory: temporaryHome,
    });
    const proofIndex = runtimeProofBindingPath({ configDirectory: runtimeConfigDirectory,
      runtimeSessionId: actionProof.runtimeSessionId });
    const indexText = await readFile(proofIndex, "utf8");
    assert.equal(indexText.includes("privateKey"), false);
    if (process.platform !== "win32") assert.equal((await stat(proofIndex)).mode & 0o777, 0o600);
    let proofClock = Date.parse(actionProof.issuedAt);
    const preparedProof = await prepareRuntimeProofSubmission({ origin, nativeTool: "get_task",
      proof: actionProof, configDirectory: runtimeConfigDirectory, readPrivateJsonFile, now: () => proofClock });
    proofClock += 245_000;
    const renewedProof = preparedProof.forSubmission();
    assert.equal(renewedProof.nonce, actionProof.nonce);
    assert.equal(Date.parse(renewedProof.issuedAt) - Date.parse(actionProof.issuedAt), 245_000);
    assert.equal(crypto.verify(null, Buffer.from(["trelio-runtime-proof-v1", renewedProof.runtimeSessionId,
      "get_task", renewedProof.issuedAt, renewedProof.nonce].join("\n")), publicKey,
    Buffer.from(renewedProof.signature, "base64url")), true);
    preparedProof.close();

    // Claude Code qualifies both plugin MCP servers in hook payloads. Reuse
    // the already registered state here so this assertion isolates name
    // routing and proves that the resulting signature remains native-tool
    // bound rather than plugin-namespace bound.
    const claudeGuarded = await runHook({
      hook_event_name: "PreToolUse",
      session_id: threadId,
      model: "gpt-5.4",
      transcript_path: transcriptPath,
      tool_name: "mcp__plugin_trelio-agent-workspaces_trelio__get_task",
      tool_input: { companySlug: "vkus", projectSlug: "first", taskNumber: 3 },
    }, environment);
    assert.equal(claudeGuarded.exitCode, 0);
    assert.equal(claudeGuarded.stderr, "");
    const claudeUpdatedInput = JSON.parse(
      claudeGuarded.stdout,
    ).hookSpecificOutput.updatedInput;
    assert.equal(claudeUpdatedInput.taskNumber, 3);
    assert.equal(crypto.verify(
      null,
      Buffer.from([
        "trelio-runtime-proof-v1",
        runtimeSessionId,
        "get_task",
        claudeUpdatedInput.runtimeSessionProof.issuedAt,
        claudeUpdatedInput.runtimeSessionProof.nonce,
      ].join("\n")),
      publicKey,
      Buffer.from(claudeUpdatedInput.runtimeSessionProof.signature, "base64url"),
    ), true);

    const localActionGuarded = await runHook({
      hook_event_name: "PreToolUse",
      session_id: threadId,
      model: "gpt-5.4",
      transcript_path: transcriptPath,
      tool_name: "mcp__plugin_trelio-agent-workspaces_trelio-remote-skills__continue_trelio_local_action",
      tool_input: {
        schemaVersion: 1,
        route: "action",
        parameters: {
          companySlug: "vkus",
          nativeTool: "upload_attachment",
          localFilePath: "/tmp/demo.png",
          arguments: { projectSlug: "first", taskNumber: 2 },
        },
      },
    }, environment);
    assert.equal(localActionGuarded.exitCode, 0);
    assert.equal(localActionGuarded.stderr, "");
    const localActionInput = JSON.parse(
      localActionGuarded.stdout,
    ).hookSpecificOutput.updatedInput;
    assert.equal(localActionInput.parameters.nativeTool, "upload_attachment");
    assert.equal(localActionInput.parameters.runtimeSessionProof, undefined);
    assert.equal(crypto.verify(
      null,
      Buffer.from([
        "trelio-runtime-proof-v1",
        runtimeSessionId,
        "upload_attachment",
        localActionInput.runtimeSessionProof.issuedAt,
        localActionInput.runtimeSessionProof.nonce,
      ].join("\n")),
      publicKey,
      Buffer.from(localActionInput.runtimeSessionProof.signature, "base64url"),
    ), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryHome, { recursive: true, force: true });
  }
});

test("resume and compact preserve the pinned observation while clear starts a new one", async () => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-lifecycle-"));
  const threadId = "019f9fcd-899a-72b3-91f6-fdf3134381bb";
  const origin = "https://runtime-lifecycle.test";
  const stateDigest = crypto.createHash("sha256")
    .update(`${origin}\n${threadId}`)
    .digest("hex");
  const environment = {
    HOME: temporaryHome,
    USERPROFILE: temporaryHome,
    LOCALAPPDATA: path.join(temporaryHome, "AppData", "Local"),
    CODEX_HOME: path.join(temporaryHome, ".codex"),
    CODEX_THREAD_ID: threadId,
    TRELIO_WORKSPACE_ORIGIN: origin,
    CLAUDE_CODE_ENTRYPOINT: "",
    CLAUDE_EFFORT: "",
  };
  // Resolve the same platform-specific directory that the child hook will use.
  // This keeps Windows runs inside the fixture instead of inheriting the runner's
  // real LOCALAPPDATA while preserving the ordinary XDG path on POSIX hosts.
  const configDirectory = resolveWorkspaceBridgeConfigDirectory({
    environment,
    homeDirectory: temporaryHome,
  });
  const statePath = path.join(
    configDirectory,
    "runtime-sessions",
    `${stateDigest}.json`,
  );

  try {
    const staleStatePath = path.join(path.dirname(statePath), "expired-from-crash.json");
    const { privateKey } = crypto.generateKeyPairSync("ed25519");
    await ensurePrivateDirectory(path.dirname(statePath));
    await writePrivateJsonFile(staleStatePath, {
      schemaVersion: 1,
      runtimeSessionId: "44444444-4444-4444-8444-444444444444",
      expiresAt: "2025-01-01T00:00:00.000Z",
      privateKeyPkcs8: privateKey.export({
        type: "pkcs8",
        format: "der",
      }).toString("base64url"),
    });
    const startup = await runHook({
      hook_event_name: "SessionStart",
      source: "startup",
      session_id: threadId,
      model: "gpt-5.6-sol",
    }, environment);
    assert.deepEqual(startup, { exitCode: 0, stdout: "", stderr: "" });
    await assert.rejects(readFile(staleStatePath), { code: "ENOENT" });
    const initial = JSON.parse(await readFile(statePath, "utf8"));
    assert.equal(initial.observation.modelId, "gpt-5.6-sol");

    for (const source of ["resume", "compact"]) {
      const continued = await runHook({
        hook_event_name: "SessionStart",
        source,
        session_id: threadId,
        model: "gpt-5.4",
      }, environment);
      assert.equal(continued.exitCode, 0);
      assert.equal(continued.stderr, "");
      if (source === "compact") {
        // Exactly one value-free JSON reply reaches the immediate continuation.
        // No state, observation, private key or company rule text is forwarded.
        assert.deepEqual(JSON.parse(continued.stdout), {
          hookSpecificOutput: {
            hookEventName: "SessionStart",
            additionalContext: TRELIO_COMPACTION_RECOVERY_CONTEXT,
          },
        });
        assert.equal(continued.stdout.trim().split("\n").length, 1);
        assert.doesNotMatch(continued.stdout, /privateKeyPkcs8|runtimeSessionId|gpt-5/u);
      } else {
        assert.equal(continued.stdout, "");
      }
      const preserved = JSON.parse(await readFile(statePath, "utf8"));
      assert.deepEqual({ ...preserved, instructionContext: initial.instructionContext }, initial);
      assert.ok(preserved.instructionContext.since > initial.instructionContext.since);
    }

    const registered = {
      schemaVersion: 1,
      runtimeSessionId: "55555555-5555-4555-8555-555555555555",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      privateKeyPkcs8: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url"),
      observation: initial.observation,
    };
    await writePrivateJsonFile(statePath, registered);
    const compacted = await runHook({
      hook_event_name: "SessionStart", source: "compact", session_id: threadId,
    }, environment);
    assert.equal(compacted.exitCode, 0);
    assert.equal(compacted.stderr, "");
    assert.equal(JSON.parse(compacted.stdout).hookSpecificOutput.additionalContext,
      TRELIO_COMPACTION_RECOVERY_CONTEXT);
    const afterCompact = JSON.parse(await readFile(statePath, "utf8"));
    const { instructionContext: afterCompactBoundary, ...preservedRegistration } = afterCompact;
    assert.deepEqual(preservedRegistration, registered);
    assert.ok(afterCompactBoundary.since);

    const cleared = await runHook({
      hook_event_name: "SessionStart",
      source: "clear",
      session_id: threadId,
      model: "gpt-5.4",
    }, environment);
    assert.deepEqual(cleared, { exitCode: 0, stdout: "", stderr: "" });
    const replaced = JSON.parse(await readFile(statePath, "utf8"));
    assert.equal(replaced.observation.modelId, "gpt-5.4");
  } finally {
    await rm(temporaryHome, { recursive: true, force: true });
  }
});

test("compaction recovery contains exact Run authority and preserves user decisions without guessing scope", () => {
  assert.match(TRELIO_COMPACTION_RECOVERY_CONTEXT, /до следующего действия полностью перечитай/u);
  assert.match(TRELIO_COMPACTION_RECOVERY_CONTEXT, /agent-instructions\.md.*user-profile\.md/u);
  assert.match(TRELIO_COMPACTION_RECOVERY_CONTEXT, /не заменяй его live revisions/u);
  assert.match(TRELIO_COMPACTION_RECOVERY_CONTEXT, /не создавай новый Run/u);
  assert.match(TRELIO_COMPACTION_RECOVERY_CONTEXT, /Вне Run.*exact области.*опустив knownInstruction keys/u);
  assert.match(TRELIO_COMPACTION_RECOVERY_CONTEXT, /недоступная authority блокирует/u);
  assert.match(TRELIO_COMPACTION_RECOVERY_CONTEXT, /не копируй и не пересказывай восстановимые правила/u);
  assert.match(TRELIO_COMPACTION_RECOVERY_CONTEXT, /прямые решения\/разрешения пользователя/u);
});

test("bounded cleanup removes only provably stale runtime residue", async () => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-cleanup-"));
  const configDirectory = path.join(temporaryHome, ".config", "trelio", "workspace-bridge");
  const runtimeDirectory = path.join(configDirectory, "runtime-sessions");
  const nowMilliseconds = Date.parse("2026-09-13T12:00:00.000Z");
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  const privateKeyPkcs8 = privateKey.export({
    type: "pkcs8",
    format: "der",
  }).toString("base64url");
  const statePath = (name) => path.join(runtimeDirectory, `${name}.json`);
  const writeState = async (name, state) => {
    const filePath = statePath(name);
    await writePrivateJsonFile(filePath, state);
    return filePath;
  };
  const registeredState = (runtimeSessionId, expiresAt) => ({
    schemaVersion: 1,
    runtimeSessionId,
    expiresAt,
    privateKeyPkcs8,
  });

  try {
    await ensurePrivateDirectory(runtimeDirectory);
    const activePath = await writeState("active", registeredState(
      "11111111-1111-4111-8111-111111111111",
      new Date(nowMilliseconds + 60_000).toISOString(),
    ));
    const expiredPath = await writeState("expired", registeredState(
      "22222222-2222-4222-8222-222222222222",
      new Date(nowMilliseconds - 60_000).toISOString(),
    ));
    const freshPendingPath = await writeState("pending-fresh", {
      schemaVersion: 1,
      pending: true,
      observation: { modelId: "gpt-5.6-sol" },
      createdAt: new Date(nowMilliseconds - 60_000).toISOString(),
    });
    const stalePendingPath = await writeState("pending-stale", {
      schemaVersion: 1,
      pending: true,
      observation: { modelId: "gpt-5.6-sol" },
      createdAt: new Date(
        nowMilliseconds - RUNTIME_PENDING_STATE_MAX_AGE_MILLISECONDS - 1_000,
      ).toISOString(),
    });
    const invalidPath = await writeState("invalid", {
      schemaVersion: 1,
      pending: true,
      observation: { modelId: "gpt-5.6-sol" },
    });
    const lockedExpiredPath = await writeState("expired-locked", registeredState(
      "33333333-3333-4333-8333-333333333333",
      new Date(nowMilliseconds - 60_000).toISOString(),
    ));
    const liveLockPath = `${lockedExpiredPath}.lock`;
    await mkdir(liveLockPath, { mode: 0o700 });
    const liveLockTime = new Date(nowMilliseconds);
    await utimes(liveLockPath, liveLockTime, liveLockTime);
    const staleLockPath = `${statePath("orphaned")}.lock`;
    await mkdir(staleLockPath, { mode: 0o700 });
    const staleLockTime = new Date(
      nowMilliseconds - RUNTIME_STATE_LOCK_STALE_MILLISECONDS - 1_000,
    );
    await utimes(staleLockPath, staleLockTime, staleLockTime);

    assert.deepEqual(await cleanupStaleRuntimeSessions({
      configDirectory,
      nowMilliseconds,
    }), {
      expiredRemoved: 1,
      pendingRemoved: 1,
      staleLocksRemoved: 1,
    });
    await Promise.all([
      assert.rejects(readFile(expiredPath), { code: "ENOENT" }),
      assert.rejects(readFile(stalePendingPath), { code: "ENOENT" }),
      assert.rejects(stat(staleLockPath), { code: "ENOENT" }),
    ]);
    await Promise.all([
      readFile(activePath),
      readFile(freshPendingPath),
      readFile(invalidPath),
      readFile(lockedExpiredPath),
      stat(liveLockPath),
    ]);

    // Once the exact live lock crosses the shared 45-second recovery fence,
    // the next bounded sweep can reclaim both the lock and expired state.
    await utimes(liveLockPath, staleLockTime, staleLockTime);
    assert.deepEqual(await cleanupStaleRuntimeSessions({
      configDirectory,
      nowMilliseconds,
    }), {
      expiredRemoved: 1,
      pendingRemoved: 0,
      staleLocksRemoved: 1,
    });
    await Promise.all([
      assert.rejects(readFile(lockedExpiredPath), { code: "ENOENT" }),
      assert.rejects(stat(liveLockPath), { code: "ENOENT" }),
    ]);
  } finally {
    await rm(temporaryHome, { recursive: true, force: true });
  }
});

test("concurrent first protected calls register one shared runtime session", async () => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-concurrent-"));
  const transcriptPath = path.join(temporaryHome, "rollout.jsonl");
  const configDirectory = path.join(temporaryHome, ".config", "trelio", "workspace-bridge");
  const threadId = "019f9fcd-899a-72b3-91f6-fdf3134381bb";
  const runtimeSessionId = "11111111-1111-4111-8111-111111111111";
  let registrationCount = 0;
  let registrationBody = null;
  const server = createServer(async (request, response) => {
    assert.equal(request.headers.authorization, "Bearer test-bridge-session");
    assert.equal(request.headers["x-trelio-agent-workspaces-version"], TEST_PLUGIN_VERSION);
    assert.equal(request.headers["x-trelio-host-runtime-version"], TEST_HOST_RUNTIME_VERSION);
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/agent-workspaces/bridge-compatibility") {
      response.end(JSON.stringify(buildTestBridgeCompatibility(request, "3.0.0")));
      return;
    }
    if (request.url === "/api/agent-workspaces/runtime-policy/sessions") {
      registrationCount += 1;
      registrationBody = await readRequestBody(request);
      await new Promise((resolve) => setTimeout(resolve, 120));
      response.statusCode = 201;
      response.end(JSON.stringify({
        schemaVersion: 1,
        runtimeSessionId,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        observation: registrationBody.observation,
      }));
      return;
    }
    response.statusCode = 404;
    response.end(JSON.stringify({ message: "not found" }));
  });

  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    await mkdir(configDirectory, { recursive: true, mode: 0o700 });
    await writeFile(
      path.join(configDirectory, "credentials.json"),
      `${JSON.stringify({ [origin]: { bridgeSessionToken: "test-bridge-session" } })}\n`,
      { mode: 0o600 },
    );
    if (process.platform !== "win32") {
      await chmod(configDirectory, 0o700);
      await chmod(path.join(configDirectory, "credentials.json"), 0o600);
    }
    await writeFile(
      transcriptPath,
      `${JSON.stringify({
        type: "turn_context",
        payload: { model: "gpt-5.6-sol", effort: "high" },
      })}\n`,
    );
    const environment = {
      HOME: temporaryHome,
      USERPROFILE: temporaryHome,
      CODEX_HOME: temporaryHome,
      CODEX_THREAD_ID: threadId,
      TRELIO_WORKSPACE_ORIGIN: origin,
      TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
      CLAUDE_CODE_ENTRYPOINT: "",
      CLAUDE_EFFORT: "",
    };
    const input = {
      hook_event_name: "PreToolUse",
      session_id: threadId,
      model: "gpt-5.6-sol",
      transcript_path: transcriptPath,
      tool_name: "mcp__trelio__get_task",
      tool_input: { companySlug: "vkus", projectSlug: "first", taskNumber: 2 },
    };
    const results = await Promise.all([
      runHook(input, environment),
      runHook(input, environment),
    ]);

    assert.equal(registrationCount, 1);
    assert.ok(registrationBody);
    const publicKey = crypto.createPublicKey({
      key: Buffer.from(registrationBody.publicKeySpki, "base64url"),
      format: "der",
      type: "spki",
    });
    const proofs = results.map((result) => {
      assert.equal(result.exitCode, 0);
      assert.equal(result.stderr, "");
      return JSON.parse(result.stdout).hookSpecificOutput.updatedInput.runtimeSessionProof;
    });
    assert.notEqual(proofs[0].nonce, proofs[1].nonce);
    for (const proof of proofs) {
      assert.equal(crypto.verify(
        null,
        Buffer.from([
          "trelio-runtime-proof-v1",
          runtimeSessionId,
          "get_task",
          proof.issuedAt,
          proof.nonce,
        ].join("\n")),
        publicKey,
        Buffer.from(proof.signature, "base64url"),
      ), true);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryHome, { recursive: true, force: true });
  }
});

test("SessionEnd removes the local key before a bounded remote cleanup", async () => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-end-"));
  const configDirectory = path.join(temporaryHome, ".config", "trelio", "workspace-bridge");
  const threadId = "019f9fcd-899a-72b3-91f6-fdf3134381bb";
  const runtimeSessionId = "11111111-1111-4111-8111-111111111111";
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  const server = createServer((request, response) => {
    assert.equal(request.headers.authorization, "Bearer test-bridge-session");
    assert.equal(request.headers["x-trelio-agent-workspaces-version"], TEST_PLUGIN_VERSION);
    assert.equal(request.headers["x-trelio-host-runtime-version"], TEST_HOST_RUNTIME_VERSION);
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/agent-workspaces/bridge-compatibility") {
      response.end(JSON.stringify(buildTestBridgeCompatibility(request, "3.0.0")));
      return;
    }
    if (request.url?.endsWith(`/sessions/${runtimeSessionId}/end`)) {
      // Intentionally leave the response open. The hook must abort it within
      // the host's three-second SessionEnd allowance.
      return;
    }
    response.statusCode = 404;
    response.end(JSON.stringify({ message: "not found" }));
  });

  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    const runtimeDirectory = path.join(configDirectory, "runtime-sessions");
    const stateDigest = crypto.createHash("sha256")
      .update(`${origin}\n${threadId}`)
      .digest("hex");
    const statePath = path.join(runtimeDirectory, `${stateDigest}.json`);
    const launchObservation = path.join(configDirectory, "codex-launch-observations", `${runtimeSessionId}.json`);
    await mkdir(path.dirname(launchObservation), { recursive: true, mode: 0o700 });
    await writeFile(launchObservation, JSON.stringify({ schemaVersion: 1, observed: ["a".repeat(64)] }), { mode: 0o600 });
    await mkdir(runtimeDirectory, { recursive: true, mode: 0o700 });
    await writeFile(
      path.join(configDirectory, "credentials.json"),
      `${JSON.stringify({ [origin]: { bridgeSessionToken: "test-bridge-session" } })}\n`,
      { mode: 0o600 },
    );
    await writeFile(
      statePath,
      `${JSON.stringify({
        schemaVersion: 1,
        runtimeSessionId,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        privateKeyPkcs8: privateKey.export({
          type: "pkcs8",
          format: "der",
        }).toString("base64url"),
      })}\n`,
      { mode: 0o600 },
    );
    if (process.platform !== "win32") {
      await chmod(configDirectory, 0o700);
      await chmod(runtimeDirectory, 0o700);
      await chmod(path.join(configDirectory, "credentials.json"), 0o600);
      await chmod(statePath, 0o600);
    }
    const startedAt = Date.now();
    const result = await runHook({
      hook_event_name: "SessionEnd",
      session_id: threadId,
      reason: "other",
    }, {
      HOME: temporaryHome,
      USERPROFILE: temporaryHome,
      CODEX_HOME: temporaryHome,
      CODEX_THREAD_ID: threadId,
      TRELIO_WORKSPACE_ORIGIN: origin,
      TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
    });

    assert.deepEqual(result, { exitCode: 0, stdout: "", stderr: "" });
    assert.ok(Date.now() - startedAt < 2_900);
    await assert.rejects(readFile(statePath, "utf8"), { code: "ENOENT" });
    await assert.rejects(readFile(launchObservation, "utf8"), { code: "ENOENT" });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryHome, { recursive: true, force: true });
  }
});

test("SessionEnd deadline during the private state read precedes local removal and HTTP", {
  skip: process.platform !== "darwin",
}, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "trelio-session-end-stage-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const configDirectory = path.join(directory, ".config", "trelio", "workspace-bridge");
  const stateDirectory = path.join(configDirectory, "runtime-sessions");
  await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
  await chmod(configDirectory, 0o700);
  const threadId = crypto.randomUUID();
  const origin = "http://127.0.0.1:1";
  const statePath = path.join(stateDirectory, crypto.createHash("sha256")
    .update(origin + "\n" + threadId).digest("hex") + ".json");
  // Use a real synthetic key so this verifies that a deadline during the
  // read leaves the actual private key file in place, even if open later works.
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  const state = JSON.stringify({ schemaVersion: 1, runtimeSessionId: crypto.randomUUID(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    privateKeyPkcs8: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url") });
  await writeFile(statePath, state, { mode: 0o600 });
  const evidencePath = path.join(directory, "entered-state-read");
  const prelude = path.join(directory, "delayed-state-read.mjs");
  await writeFile(prelude, `
    import fs from "node:fs/promises";
    import { setTimeout } from "node:timers/promises";
    const open = fs.open;
    fs.open = async (file, ...args) => {
      if (file === ${JSON.stringify(statePath)}) {
        await fs.writeFile(${JSON.stringify(evidencePath)}, "entered");
        await setTimeout(2100);
      }
      return open(file, ...args);
    };
  `);
  const result = await runHook({ hook_event_name: "SessionEnd", session_id: threadId, reason: "other" }, {
    HOME: directory, XDG_CONFIG_HOME: path.join(directory, ".config"), TRELIO_WORKSPACE_ORIGIN: origin,
  }, undefined, prelude);
  assert.equal(await readFile(evidencePath, "utf8"), "entered");
  assert.notEqual(result.exitCode, 0);
  assert.match(result.stderr, /TRELIO_RUNTIME_HOOK_DEADLINE_EXCEEDED/u);
  assert.match(result.stderr, /stage=runtime_state_read/u);
  assert.ok(state === await readFile(statePath, "utf8"), "the local key file remains in place");
});

const testPairingRecovery = async (t, expiredSession) => {
  const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-hook-pairing-"));
  const pairingId = crypto.randomUUID();
  const runtimeSessionId = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const deviceName = 'Synthetic "Windows" device';
  const token = "twb_synthetic-hook-pairing";
  const rejectedToken = "twb_synthetic-expired-session";
  let rejectedReads = 0;
  let challenge;
  let approved = false;
  let creates = 0;
  let exchanges = 0;
  let registrations = 0;
  let registeredPublicKey;
  let serverError;
  const server = createServer(async (request, response) => {
    response.setHeader("content-type", "application/json");
    try {
      if (request.headers.authorization === `Bearer ${rejectedToken}`) {
        assert.equal(request.url, "/api/agent-workspaces/bridge-compatibility");
        rejectedReads += 1;
        response.statusCode = 401;
        response.end(JSON.stringify({ code: "BRIDGE_SESSION_INVALID", message: "Session or source grant expired" }));
      } else if (request.url === "/api/agent-workspaces/bridge-pairings") {
        assert.equal(request.headers.authorization, undefined);
        challenge = (await readRequestBody(request)).codeChallenge;
        creates += 1;
        response.end(JSON.stringify({ pairingId, deviceName, expiresAt: new Date(Date.now() + 120_000).toISOString() }));
      } else if (request.url === `/api/agent-workspaces/bridge-pairings/${pairingId}/exchange`) {
        assert.equal(request.headers.authorization, undefined);
        const { codeVerifier } = await readRequestBody(request);
        assert.equal(crypto.createHash("sha256").update(codeVerifier).digest("base64url"), challenge);
        exchanges += 1;
        response.statusCode = approved ? 200 : 409;
        response.end(JSON.stringify(approved
          ? { accessToken: token }
          : { code: "BRIDGE_PAIRING_PENDING", message: "Awaiting client approval" }));
      } else {
        assert.equal(request.headers.authorization, `Bearer ${token}`);
        if (request.url === "/api/agent-workspaces/bridge-compatibility") {
          response.end(JSON.stringify(buildTestBridgeCompatibility(request, TEST_PLUGIN_VERSION)));
        } else if (request.url === "/api/agent-workspaces/runtime-policy/sessions") {
          assert.equal(approved, true, "registration must never precede approval");
          const body = await readRequestBody(request);
          assert.equal(body.clientSessionId, sessionId);
          assert.equal(body.observation.modelId, "gpt-6-astra");
          registeredPublicKey = body.publicKeySpki;
          registrations += 1;
          response.end(JSON.stringify({ schemaVersion: 1, runtimeSessionId, expiresAt: new Date(Date.now() + 60_000).toISOString() }));
        } else {
          assert.fail(`Unexpected request: ${request.url}`);
        }
      }
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(JSON.stringify({ code: "FIXTURE_FAILURE" }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryHome, { recursive: true, force: true });
    if (serverError) throw serverError;
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const environment = {
    HOME: temporaryHome, USERPROFILE: temporaryHome,
    LOCALAPPDATA: path.join(temporaryHome, "AppData", "Local"),
    CODEX_HOME: path.join(temporaryHome, ".codex"), CODEX_THREAD_ID: sessionId,
    TRELIO_WORKSPACE_ORIGIN: origin, TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
    CLAUDE_CODE_ENTRYPOINT: "", CLAUDE_EFFORT: "",
  };
  const configDirectory = resolveWorkspaceBridgeConfigDirectory({ environment, homeDirectory: temporaryHome });
  const stateDigest = crypto.createHash("sha256").update(`${origin}\n${sessionId}`).digest("hex");
  const statePath = path.join(configDirectory, "runtime-sessions", `${stateDigest}.json`);
  if (expiredSession) {
    await writePrivateJsonFile(path.join(configDirectory, "credentials.json"), {
      [origin]: { bridgeSessionToken: rejectedToken },
    });
  }
  // Deliberately put model evidence only in SessionStart. Pairing must preserve
  // that evidence so a retry never requires a new chat or model self-report.
  const started = await runHook({ hook_event_name: "SessionStart", session_id: sessionId, model: "gpt-6-astra" }, environment);
  assert.deepEqual(started, { exitCode: 0, stdout: "", stderr: "" });
  const pendingBefore = await readFile(statePath, "utf8");
  const input = {
    hook_event_name: "PreToolUse", session_id: sessionId,
    tool_name: "mcp__trelio__get_agent_instructions", tool_input: { companySlug: "example" },
  };
  const first = await runHook(input, environment);
  const reason = assertDeniedHook(first);
  assert.match(reason, /^TRELIO_BRIDGE_PAIRING_REQUIRED:/u);
  assert.doesNotMatch(reason, /TRELIO_RUNTIME_HOOK_FAILED|Устраните указанную причину/u);
  const nextCall = JSON.parse(reason.match(/nextCall=(.+?)\. Это штатное/u)[1]);
  assert.deepEqual(nextCall, { tool: "approve_agent_workspace_bridge_pairing", arguments: { pairingId, deviceName } });
  assert.match(reason, /ровно один раз исходный остановленный MCP-вызов/u);
  const pending = JSON.parse(await readFile(path.join(configDirectory, "pairings.json"), "utf8"));
  const verifier = pending[origin].codeVerifier;
  assert.equal(typeof verifier, "string");
  assert.equal(first.stdout.includes(verifier), false);
  assert.equal(first.stdout.includes(token), false);
  assert.equal(first.stdout.includes("companySlug"), false);
  assert.equal(await readFile(statePath, "utf8"), pendingBefore);
  assert.equal(rejectedReads, expiredSession ? 2 : 0, "auth rejection requires an independent read before recovery");
  assert.equal(first.stdout.includes(rejectedToken), false);

  // A premature retry must stay denied and reuse the exact pending request.
  assert.equal(assertDeniedHook(await runHook(input, environment)), reason);
  assert.equal(creates, 1);
  assert.equal(registrations, 0);
  assert.equal(await readFile(statePath, "utf8"), pendingBefore);
  // The actual approval tool is outside admission. The mock server models its
  // authenticated approval result, never an approval performed by the hook.
  assert.deepEqual(await runHook({ ...input, tool_name: `mcp__trelio__${nextCall.tool}`, tool_input: nextCall.arguments }, environment), {
    exitCode: 0, stdout: "", stderr: "",
  });
  approved = true;
  const resumed = await runHook(input, environment);
  assert.equal(resumed.exitCode, 0, resumed.stderr);
  assert.equal(resumed.stderr, "");
  // Parsing the entire stdout catches the former login status line corruption.
  const output = JSON.parse(resumed.stdout).hookSpecificOutput;
  assert.equal(output.permissionDecision, "allow");
  const { runtimeSessionProof: proof, ...originalInput } = output.updatedInput;
  assert.deepEqual(originalInput, input.tool_input);
  assert.equal(proof.runtimeSessionId, runtimeSessionId);
  const signedBytes = Buffer.from(["trelio-runtime-proof-v1", proof.runtimeSessionId, "get_agent_instructions", proof.issuedAt, proof.nonce].join("\n"));
  assert.equal(crypto.verify(null, signedBytes, crypto.createPublicKey({ key: Buffer.from(registeredPublicKey, "base64url"), type: "spki", format: "der" }), Buffer.from(proof.signature, "base64url")), true);
  assert.equal(resumed.stdout.includes(verifier), false);
  assert.equal(resumed.stdout.includes(token), false);
  await assert.rejects(readFile(path.join(configDirectory, "pairings.json")), { code: "ENOENT" });
  assert.equal(creates, 1);
  assert.equal(exchanges, 2);
  assert.equal(registrations, 1);
  const subsequent = JSON.parse((await runHook(input, environment)).stdout).hookSpecificOutput;
  assert.equal(subsequent.permissionDecision, "allow");
  assert.notEqual(subsequent.updatedInput.runtimeSessionProof.nonce, proof.nonce);
  assert.equal(exchanges, 2);
  assert.equal(registrations, 1);
};

for (const expiredSession of [false, true]) {
  const action = expiredSession ? "replaces a server-rejected session" : "resumes the original call";
  test(`pairing recovery ${action} with one JSON proof after client approval`, (t) => (
    testPairingRecovery(t, expiredSession)
  ));
}

test("pairing recovery without a valid public target requests only the typed login action", () => {
  const error = new Error("untrusted diagnostic text containing a verifier must not be projected");
  error.code = "TRELIO_BRIDGE_PAIRING_REQUIRED";
  error.pairing = { pairingId: "invalid", deviceName: "device", codeVerifier: "private synthetic verifier" };
  const reason = formatRuntimeHookFailure(error);
  const nextCall = JSON.parse(reason.match(/nextCall=(.+?)\. Это штатное/u)[1]);
  assert.deepEqual(nextCall, {
    tool: "continue_trelio_workspace_action",
    arguments: { schemaVersion: 1, operation: "login", parameters: {} },
  });
  assert.doesNotMatch(reason, /untrusted diagnostic|private synthetic|"pairingId"/u);
});

for (const scenario of [
  { name: "permission denial", status: 403, code: "BRIDGE_SESSION_INVALID", reads: 1 },
  { name: "unrelated OAuth rejection", status: 401, code: "MCP_UNAUTHORIZED", reads: 1 },
  { name: "unconfirmed session rejection", status: 401, code: "BRIDGE_SESSION_INVALID", confirmation: "ready", reads: 2 },
  { name: "failed independent probe", status: 401, code: "BRIDGE_SESSION_INVALID", confirmation: "unavailable", reads: 2 },
]) {
  test(`pairing recovery preserves credentials after ${scenario.name}`, async (t) => {
    const temporaryHome = await mkdtemp(path.join(os.tmpdir(), "trelio-pairing-guard-"));
    const sessionId = crypto.randomUUID();
    const token = "twb_synthetic-retained-session";
    let reads = 0;
    let unexpectedRequests = 0;
    const server = createServer((request, response) => {
      response.setHeader("content-type", "application/json");
      if (request.url !== "/api/agent-workspaces/bridge-compatibility") {
        unexpectedRequests += 1;
        response.statusCode = 500;
        response.end(JSON.stringify({ code: "UNEXPECTED_MUTATION" }));
        return;
      }
      reads += 1;
      if (reads === 2 && scenario.confirmation === "ready") {
        response.end(JSON.stringify({ supported: true }));
      } else if (reads === 2 && scenario.confirmation === "unavailable") {
        response.statusCode = 503;
        response.end(JSON.stringify({ code: "SERVICE_UNAVAILABLE", message: "Temporary failure" }));
      } else {
        response.statusCode = scenario.status;
        response.end(JSON.stringify({ code: scenario.code, message: "Synthetic rejection" }));
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await rm(temporaryHome, { recursive: true, force: true });
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const environment = {
      HOME: temporaryHome, USERPROFILE: temporaryHome,
      LOCALAPPDATA: path.join(temporaryHome, "AppData", "Local"),
      CODEX_HOME: path.join(temporaryHome, ".codex"), CODEX_THREAD_ID: sessionId,
      TRELIO_WORKSPACE_ORIGIN: origin, TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
      CLAUDE_CODE_ENTRYPOINT: "", CLAUDE_EFFORT: "",
    };
    const configDirectory = resolveWorkspaceBridgeConfigDirectory({ environment, homeDirectory: temporaryHome });
    await writePrivateJsonFile(path.join(configDirectory, "credentials.json"), {
      [origin]: { bridgeSessionToken: token },
    });
    const input = {
      hook_event_name: "PreToolUse", session_id: sessionId, model: "gpt-6-astra",
      tool_name: "mcp__trelio__get_agent_instructions", tool_input: { companySlug: "example" },
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      reads = 0;
      const result = await runHook(input, environment);
      const reason = assertDeniedHook(result);
      assert.match(reason, new RegExp(`^${scenario.confirmation === "unavailable" ? "SERVICE_UNAVAILABLE" : scenario.code}:`, "u"));
      assert.doesNotMatch(reason, /TRELIO_BRIDGE_PAIRING_REQUIRED|approve_agent_workspace_bridge_pairing/u);
      assert.equal(result.stdout.includes(token), false);
      assert.equal(reads, scenario.reads, "a repeated invocation must still have the preserved credential");
      assert.equal(unexpectedRequests, 0, "no pairing, revoke or registration is authorized");
      await assert.rejects(readFile(path.join(configDirectory, "pairings.json")), { code: "ENOENT" });
    }
  });
}
