import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { PassThrough } from "node:stream";
import { gzipSync } from "node:zlib";
import { createKimiLocalMcpHandler, withFippoMcpNames, createCodexMcpHandler, createCodexUnifiedMcpHandler, createDesktopOAuthMcpHandler, createHarnessConnection, createKimiMcpHandler, handleLocalMcpMessage, handleToolCall, remoteMcpHttpRequest,
  RemoteMcpHostError, runCodexMcpStdioHost } from "../host-runtime/scripts/trelio-remote-mcp.mjs";
import { buildTrelioInstallationDiagnostic, buildTrelioBootstrapVerification } from "../host-runtime/scripts/trelio-installation-diagnostic.mjs";
import { SKILL_FIRST_ROUTING } from "../host-runtime/scripts/trelio-agent-guidance-search.mjs";
import { createMacosBridgeKeychainPreparation, MacosKeychainHelperError, TrelioApiError } from "../host-runtime/scripts/trelio-workspace.mjs";
import { createRemoteMcpOAuthVault } from "../host-runtime/scripts/trelio-remote-mcp-oauth-vault.mjs";
import { RemoteMcpOAuthError } from "../host-runtime/scripts/trelio-remote-mcp-oauth.mjs";
import {
  cleanNativeRuntimeToolArguments, observeCodexMcpTurn, prepareCodexMcpToolArguments,
} from "../host-runtime/scripts/trelio-runtime-session.mjs";

import path from "node:path";
import { localSearchSelections } from "../host-runtime/scripts/trelio-search-selection.mjs";
import { connectionResource, withMcpConnection, loadNativeCodexBridgeToken, nativeCodexBridge, nativeCodexBridgeChildEnvironment,
  saveNativeCodexBridge, withNativeCodexBridgeChild } from "../host-runtime/scripts/trelio-runtime-chat-binding.mjs";

const clientInfo = { name: "codex-mcp-client" };
const threadId = "019f9fcd-899a-72b3-91f6-fdf3134381bb";
const meta = (model, effort, windowId = "window-1") => ({
  threadId, windowId, "x-codex-turn-metadata": { turn_id: "turn", model, reasoning_effort: effort },
});
const frame = (method, params = {}) => ({ jsonrpc: "2.0", id: 1, method, params });
const readResult = response => response.result.structuredContent ?? JSON.parse(response.result.content[0].text);

test("shared runtime isolates search locators and resources across overlapping Codex sessions", async () => {
  const released = [];
  const state = connectionResource(() => new Set(), value => released.push([...value]));
  const origin = "https://synthetic.invalid";
  let enter, leave;
  const ready = new Promise(resolve => { enter = resolve; });
  const resume = new Promise(resolve => { leave = resolve; });
  const first = withMcpConnection(async () => {
    state().add("first");
    const ref = localSearchSelections().add({ origin, companySlug: "acme", nativeTool: "fetch", arguments: { id: "task:one" } });
    const request = { route: "context", parameters: { companySlug: "acme", operation: "native_read",
      nativeTool: "fetch", selectedResultRef: ref, arguments: {} } };
    enter(request);
    await resume;
    assert.deepEqual([...state()], ["first"]);
    assert.equal(localSearchSelections().resolve(origin, request).parameters.arguments.id, "task:one");
  });
  const request = await ready;
  await withMcpConnection(async () => {
    await new Promise(setImmediate);
    assert.equal(state().size, 0);
    state().add("second");
    assert.throws(() => localSearchSelections().resolve(origin, request), { code: "LOCAL_CONTEXT_SELECTION_STALE" });
  });
  assert.deepEqual(released, [["second"]]);
  leave();
  await first;
  assert.deepEqual(released, [["second"], ["first"]]);
});

test("Codex initialize puts unnamed skill discovery before web lookup once with either backend", async () => {
  for (const upstream of ["Backend rules.", SKILL_FIRST_ROUTING + "Backend rules."]) {
    const handler = createCodexUnifiedMcpHandler({
      connect: () => ({ instructions: () => upstream, listTools: async () => [] }),
    });
    const { result } = await handler(frame("initialize"), { clientInfo });
    assert.match(result.instructions, /^Fippo: resolve skills by intent before web search or external tools, even without a service name/u);
    assert.equal(result.instructions.split(SKILL_FIRST_ROUTING.trimEnd()).length, 2);
    assert.match(result.instructions, /Backend rules\./u);
  }
});

test("deferred Codex exposes a short personal and work entry point and reloads the complete current guide", async () => {
  // Both the legacy names and the new Fippo names reach this handler. Model
  // discovery must work without a local plugin checkout or signed-in actor.
  for (const [profile, create] of [["split", createCodexMcpHandler], ["unified", createCodexUnifiedMcpHandler],
    ["fippo", options => withFippoMcpNames(createCodexUnifiedMcpHandler(options))]]) {
    let upstream = "Before final Fippo reply, including research without Run, follow trelio-workspace-worker/references/workspace-context-review.md under exact rules. One get_task_review_context with needed proposalKinds, reuse for cards. ";
    const ctx = { clientInfo, loadCatalogPermissions: async () => ({ companySkillManagement: false }) };
    const handler = create({ connect: () => ({ instructions: () => upstream, listTools: async () => [] }) });
    const { result } = await handler(frame("initialize"), ctx);
    // Check the whole entry point inside the actual client's preview budget.
    const hint = result.instructions.slice(0, 247);
    assert.match(hint, /resolve skills.*before web.*personal and work.*Find and save context.*get_fippo_guide\(\{\}\)/u);
    assert.match(hint, /Offer task updates\./u);
    assert.doesNotMatch(result.instructions, /references\/|external-services\.md|with needed proposalKinds/u);
    assert.match(result.instructions, /compare new facts.*accepted context/iu);
    const guide = (await handler(frame("tools/list"), ctx)).result.tools.find(tool => tool.name === "get_fippo_guide");
    assert.deepEqual(guide.inputSchema, { type: "object", properties: {}, additionalProperties: false });
    assert.deepEqual(guide.annotations, { readOnlyHint: true, destructiveHint: false, openWorldHint: false });
    const load = args => handler(frame("tools/call", { name: guide.name, arguments: args }), ctx);
    assert.equal(readResult(await load({ companySlug: "untrusted" })).code, "TRELIO_CODEX_INPUT_INVALID");
    for (const brand of ["Trelio", "Fippo"]) {
      // The connection can obtain new instructions during discovery or
      // sign-in. Old hook guidance would send current Codex to a dead route.
      upstream = `Codex: direct ${brand} outside functions.exec: legacy before reporting a blocker. `
        + `${brand} runtime policy is enforced by the approved Agent Workspaces client hook, legacy shell scripts. `
        + SKILL_FIRST_ROUTING + "One get_task_review_context with needed proposalKinds, reuse for cards. "
        + `Wire rules ${brand}. Unknown tool: search_trelio_tools.`;
      const { result: { content } } = await load({});
      assert.equal(content.length, 1);
      const text = content[0].text;
      assert.ok(text.startsWith(hint));
      assert.ok(text.includes("Wire rules " + (profile === "fippo" ? "Fippo" : brand)));
      assert.doesNotMatch(text, /legacy shell scripts|direct (?:Fippo|Trelio) outside|workspace-context-review\.md/u);
      assert.doesNotMatch(text, /with needed proposalKinds/u);
      assert.equal(text.split(SKILL_FIRST_ROUTING.trimEnd()).length, 2);
      assert.match(text, /topic-only.*search\.intent.*web search/u);
      assert.match(text, /personal material private.*get_agent_instructions.*companySlugs.*private task.*create_private_task.*unfiled=true.*30 days/u);
      assert.match(text, /Code Mode.*ALL_TOOLS.*fetch\(\{id\}\) for supported results.*opaque.*get_task only with companySlug, projectSlug and taskNumber/u);
      assert.match(text, /compaction.*pinned Run rules and profile/u);
      assert.ok(text.includes("search({companySlugs, queries})"));
      assert.ok(text.includes("prepare_agent_workspace_run({workspaceId})"));
      assert.match(text, /compare new facts, decisions and deliverables with accepted context/iu);
      assert.match(text, /Named services: skillQueries before external calls/u);
      assert.match(text, /Never supply runtimeSessionProof/u);
      assert.equal(text.match(/Approved CAPTCHA:/gu)?.length, 1);
      assert.match(text, /Reassess each follow-up.*providerSelection and nextCall/u);
      assert.match(text, /create_meeting.*record_meeting_result.*Separate access/u);
      assert.match(text, /plan_my_agent_profile_update.*plan_agent_instructions_update.*list_agent_secrets/u);
      assert.match(text, /comment, status, checklist, deadlines and controls independently.*completionPlan=true and no proposalKinds when supported/u);
      if (profile === "fippo") {
        assert.match(text, /mcp__fippo_runtime.*search_fippo_tools/su);
        assert.doesNotMatch(text, /mcp__trelio|trelio_read/u);
      } else {
        assert.match(text, /mcp__trelio_runtime.*search_trelio_tools/su);
        if (profile === "split") assert.match(text, /trelio-remote-skills means mcp__trelio_runtime_local/u);
      }
    }
    // A live server can already supply the outcome route after login.
    // Its instructions win without a second copy from the legacy fallback.
    upstream = "After task work use get_task_review_context(completionPlan=true) once.";
    const current = (await load({})).result.content[0].text;
    assert.ok(current.includes(upstream));
    assert.equal(current.match(/get_task_review_context/gu)?.length, 1);
    assert.doesNotMatch(current, /no proposalKinds when supported/u);
    assert.match(current, /comment, status, checklist, deadlines and controls independently/u);
    assert.match(current, /nativeArgumentsTarget.*copyFromSelectedResult/u);
  }
  const local = await handleLocalMcpMessage(frame("initialize"), { clientInfo, codexMcpRuntime: true });
  assert.match(local.result.instructions.slice(0, 247), /get_fippo_guide on mcp__trelio_runtime.*personal data/u);
  assert.doesNotMatch(local.result.instructions, /references\/|external-services\.md/u);
});

const retryFixtureTask = {
  name: "get_task", inputSchema: { type: "object" },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
};
const recoveryFixtureTask = {
  name: "get_task", inputSchema: { type: "object" },
  annotations: { readOnlyHint: true, destructiveHint: false },
  _meta: { "trelio/readRecovery": 1 },
};
const retryFixtureResult = (payload, sessionId, result) => ({
  sessionId, message: { jsonrpc: "2.0", id: payload.id, result },
});
const retryFixtureTimeout = () => Object.assign(new Error("private socket detail"), { code: "ETIMEDOUT" });
const standaloneRetryFixture = (httpRequest, prepare) => createCodexUnifiedMcpHandler({
  local: async () => null,
  prepare,
  connect: (clientCapabilities, recovery) => createHarnessConnection({
    nativeClient: "codex", clientCapabilities, ...recovery,
    httpJson: async () => ({ body: { issuer: "https://trelio.ru", scopes_supported: ["mcp:read"] } }),
    vault: {
      read: async () => ({ accessToken: "fixture-grant", expiresAt: Date.now() + 60_000 }),
      write: () => assert.fail("timeout recovery must preserve existing OAuth"),
    },
    connectOAuth: () => assert.fail("timeout recovery must not start OAuth"),
    httpRequest,
  }),
});

test("standalone catalogue and exact read recover together from a stuck initialized notification", { timeout: 60_000 }, async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const entered = Promise.withResolvers();
  const lateNotification = Promise.withResolvers();
  const dispatched = [];
  let generation = 0;
  const handler = standaloneRetryFixture(async ({ payload, sessionId }, { signal }) => {
    dispatched.push([payload.method, sessionId]);
    if (payload.method === "initialize") {
      assert.equal(sessionId, undefined);
      return retryFixtureResult(payload, `session-${++generation}`, { protocolVersion: "2025-03-26" });
    }
    if (payload.method === "notifications/initialized") {
      if (sessionId === "session-1") throw retryFixtureTimeout(); // Best-effort bootstrap.
      if (sessionId === "session-2") {
        entered.resolve(signal);
        return lateNotification.promise; // A stuck dependency can ignore abort.
      }
      return retryFixtureResult(payload, sessionId, {});
    }
    assert.equal(sessionId, "session-3", "no catalogue or task traffic uses the incomplete sessions");
    const listedTask = payload.params?._meta?.["trelio/readRecovery"] === 1 ? recoveryFixtureTask : retryFixtureTask;
    const result = payload.method === "tools/list" ? { tools: [listedTask] }
      : { content: [{ type: "text", text: "task loaded" }] };
    return retryFixtureResult(payload, sessionId, result);
  }, async ({ input }) => input);
  t.after(() => handler.close());
  const context = { clientInfo };
  await handler(frame("initialize"), context);
  const catalogue = handler(frame("tools/list"), context);
  const stalled = await entered.promise;
  const read = handler(frame("tools/call", { name: "trelio_read", arguments: { name: "get_task", arguments: {} } }), context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(generation, 2, "both readers join the unfinished session");
  assert.equal(stalled.aborted, false);
  t.mock.timers.tick(29_999);
  assert.equal(stalled.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(stalled.aborted, true);
  assert.equal(stalled.reason.code, "REMOTE_MCP_TIMEOUT");
  // Let both readers schedule their abortable backoff before advancing it.
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(200);
  const [inventory, task] = await Promise.all([catalogue, read]);
  assert.ok(inventory.result.tools.some(tool => tool.name === "get_task"));
  assert.equal(task.result.content[0].text, "task loaded");
  assert.equal(generation, 3, "concurrent retries share one new negotiation");
  assert.equal(dispatched.filter(([method]) => method === "tools/call").length, 1);
  lateNotification.resolve(retryFixtureResult({}, "session-2", {}));
  const afterLate = await handler(frame("tools/list"), context);
  assert.ok(afterLate.result.tools.some(tool => tool.name === "get_task"));
  assert.equal(generation, 3, "late notification cannot replace the live session");
});

test("standalone native reads use at most three sessions and refresh proof on each attempt", { timeout: 60_000 }, async t => {
  const writeTool = { name: "update_task_title", inputSchema: { type: "object" }, annotations: { readOnlyHint: false } };
  const input = { companySlug: "fixture", projectSlug: "tasks", taskNumber: 7 };
  const calls = [], exactReads = [];
  let generation = 0, proofs = 0, alwaysTimeout = false;
  let unreviewedRecoverySession;
  const handler = standaloneRetryFixture(async ({ payload, sessionId }) => {
    if (payload.method === "initialize") {
      return retryFixtureResult(payload, `session-${++generation}`, { protocolVersion: "2025-03-26" });
    }
    if (payload.method === "notifications/initialized") return retryFixtureResult(payload, sessionId, {});
    if (payload.method === "tools/list") {
      const selected = payload.params?._meta?.["trelio/toolNames"];
      const readRecovery = payload.params?._meta?.["trelio/readRecovery"];
      if (selected) exactReads.push([sessionId, selected, readRecovery]);
      const task = readRecovery === 1 && sessionId !== unreviewedRecoverySession ? recoveryFixtureTask : retryFixtureTask;
      return retryFixtureResult(payload, sessionId, { tools: selected ? [task] : [retryFixtureTask, writeTool] });
    }
    calls.push([sessionId, payload.params]);
    if (!alwaysTimeout && generation === 2) {
      throw Object.assign(new Error("private socket reset"), { code: "ECONNRESET" });
    }
    if (alwaysTimeout || generation < 3) throw retryFixtureTimeout();
    return retryFixtureResult(payload, sessionId, { content: [{ type: "text", text: "task loaded" }] });
  }, async ({ input: args }) => ({ ...args, runtimeSessionProof: `proof-${++proofs}` }));
  t.after(() => handler.close());
  const context = { clientInfo };
  const call = (name, args) => handler(frame("tools/call", { name, arguments: args }), context);
  await handler(frame("initialize"), context);
  await handler(frame("tools/list"), context);
  assert.equal((await call("get_task", input)).result.content[0].text, "task loaded");
  assert.deepEqual(calls, [1, 2, 3].map(n => [`session-${n}`, {
    name: "get_task", arguments: { ...input, runtimeSessionProof: `proof-${n}` },
  }]));
  assert.deepEqual(exactReads, [["session-2", ["get_task"], undefined], ["session-3", ["get_task"], undefined]]);

  alwaysTimeout = true;
  const exhausted = await call("trelio_read", { name: "get_task", arguments: input });
  assert.equal(exhausted.result.isError, true);
  assert.equal(readResult(exhausted).code, "ETIMEDOUT");
  assert.doesNotMatch(JSON.stringify(exhausted), /private socket detail/);
  assert.deepEqual(calls.slice(3).map(([id]) => id), ["session-3", "session-4", "session-5"]);
  assert.deepEqual(exactReads.slice(2), [3, 4, 5].map(n => [`session-${n}`, ["get_task"], 1]));
  const write = await call("update_task_title", { ...input, title: "fixture" });
  assert.equal(write.result.isError, true);
  assert.equal(readResult(write).code, "ETIMEDOUT");
  assert.deepEqual(calls.slice(6).map(([id, call]) => [id, call.name]), [["session-6", "update_task_title"]]);

  // The next connection can revoke recovery eligibility. A prior exact
  // marker authorizes neither a retry nor another one-use proof.
  const firstRecovery = `session-${generation + 1}`;
  unreviewedRecoverySession = `session-${generation + 2}`;
  const earlierProofs = proofs;
  const refusedRetry = await call("trelio_read", { name: "get_task", arguments: input });
  assert.equal(readResult(refusedRetry).code, "TRELIO_CODEX_TOOL_UNAVAILABLE");
  assert.deepEqual(exactReads.slice(-2), [firstRecovery, unreviewedRecoverySession].map(id => [id, ["get_task"], 1]));
  assert.deepEqual(calls.slice(7).map(([id, call]) => [id, call.name]), [[firstRecovery, "get_task"]]);
  assert.equal(proofs, earlierProofs + 1);
});

test("cancelling one standalone reader leaves the shared handshake available to its live waiter", { timeout: 60_000 }, async t => {
  const entered = Promise.withResolvers(), complete = Promise.withResolvers();
  let generation = 0;
  const handler = standaloneRetryFixture(async ({ payload, sessionId }, { signal }) => {
    if (payload.method === "initialize") {
      return retryFixtureResult(payload, `session-${++generation}`, { protocolVersion: "2025-03-26" });
    }
    if (payload.method === "notifications/initialized") {
      if (sessionId === "session-1") throw retryFixtureTimeout();
      entered.resolve(signal);
      return complete.promise;
    }
    assert.equal(sessionId, "session-2");
    const listedTask = payload.params?._meta?.["trelio/readRecovery"] === 1 ? recoveryFixtureTask : retryFixtureTask;
    const result = payload.method === "tools/list" ? { tools: [listedTask] }
      : { content: [{ type: "text", text: "task loaded" }] };
    return retryFixtureResult(payload, sessionId, result);
  }, async ({ input }) => input);
  t.after(() => handler.close());
  await handler(frame("initialize"), { clientInfo });
  const owner = new AbortController();
  const cancelledCatalogue = handler(frame("tools/list"), { clientInfo, signal: owner.signal });
  const handshakeSignal = await entered.promise;
  const read = handler(frame("tools/call", { name: "trelio_read", arguments: { name: "get_task", arguments: {} } }), { clientInfo });
  await new Promise(resolve => setImmediate(resolve));
  owner.abort(new Error("cancelled fixture request"));
  assert.ok((await cancelledCatalogue).error);
  assert.equal(handshakeSignal.aborted, false, "owner cancellation cannot cancel the other reader");
  complete.resolve(retryFixtureResult({}, "session-2", {}));
  assert.equal((await read).result.content[0].text, "task loaded");
  assert.equal(generation, 2, "cancellation does not trigger a retry");
});

// These are independent native connections. The only shared state is the
// simulated OS vault and its real on-disk writer lock, as in separate chats.
// Like Fippo, the peer refuses a session opened with a different bearer.
const parallelCodex = async (t, { grantScopes, authorize, transport, scopeRefusal } = {}) => {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), "codex-consent-"));
  const issuer = "https://fippo.to", resource = issuer + "/mcp";
  const requested = ["mcp:read", "mcp:meetings:read", "mcp:messenger:read"];
  const original = requested.slice(0, 2);
  const sessions = new Map(), cells = new Map(), calls = [], clients = [];
  const stats = { opens: 0, writes: 0, mismatches: 0 };
  const vault = () => createRemoteMcpOAuthVault({
    nativeClient: "codex", platform: "darwin", credentialFile: path.join(root, "credential.json"),
    keychain: {
      read: async (_service, account) => cells.get(account),
      write: async (_service, account, serialized) => { stats.writes++; cells.set(account, serialized); },
    },
  });
  const grant = accessToken => ({ accessToken, resource, issuer, clientId: "trelio_agent_workspaces_v1",
    expiresAt: Date.now() + 3600_000 });
  const replace = value => vault().write("https://trelio.ru", { remoteMcp: { configFingerprint: "fixture" } }, grant(value));
  await replace("old");
  stats.writes = 0;
  const create = () => {
    const client = createHarnessConnection({ nativeClient: "codex", standaloneReadRecovery: true, vault: vault(),
      httpJson: async () => ({ body: { issuer, scopes_supported: requested } }),
      connectOAuth: async (config, options) => {
        stats.opens++;
        await authorize?.(options);
        return grant("new-" + stats.opens);
      },
      httpRequest: async ({ payload, credential, sessionId }, options) => {
        if (payload.method === "initialize") {
          const id = "session-" + sessions.size;
          sessions.set(id, credential);
          await transport?.(payload, id, options);
          return retryFixtureResult(payload, id, { protocolVersion: "2025-03-26" });
        }
        if (sessions.get(sessionId) !== credential) {
          stats.mismatches++;
          throw new RemoteMcpHostError("REMOTE_MCP_INSUFFICIENT_SCOPE", "session mismatch");
        }
        if (payload.method === "tools/list") return retryFixtureResult(payload, sessionId, {
          tools: [{ name: "read_messenger", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }],
        });
        if (payload.method !== "tools/call") return retryFixtureResult(payload, sessionId, {});
        const name = payload.params.name;
        calls.push(name);
        const scopes = credential === "old" ? original : grantScopes ?? requested;
        const result = name === "get_my_context" ? { structuredContent: { scopes, companies: ["private"] } }
          : name === "read_messenger" && !scopes.includes("mcp:messenger:read")
            ? scopeRefusal ?? { isError: true, structuredContent: { code: "MCP_REAUTHORIZATION_REQUIRED", requestedScopes: requested } }
            : { content: [{ type: "text", text: "ok" }] };
        return retryFixtureResult(payload, sessionId, result);
      },
    });
    clients.push(client);
    return client;
  };
  t.after(async () => {
    await Promise.all(clients.map(client => client.close()));
    await rm(root, { recursive: true, force: true });
  });
  return { create, replace, stats, calls, sessions, requested };
};

test("Codex stdio keeps scope consent inside the runtime without triggering HTTP login", async t => {
  // Exercise the actual OAuth client as well as both stdio layouts. A successful
  // get_my_context after explicit consent proves the hidden challenge survived.
  for (const [createHandler, connectTool, structured] of [
    [createCodexMcpHandler, "trelio_connect", true],
    [createCodexUnifiedMcpHandler, "trelio_connect", false],
    [options => withFippoMcpNames(createCodexUnifiedMcpHandler(options)), "fippo_connect", true],
  ]) {
    const code = "MCP_REAUTHORIZATION_REQUIRED";
    const scopes = ["mcp:read", "mcp:meetings:read", "mcp:messenger:read"];
    const challenge = `Bearer error="insufficient_scope", scope="${scopes.join(" ")}"`;
    const flags = { code, requestedScopes: scopes, preserveExistingConnection: true, userConsentRequired: true };
    const scopeRefusal = {
      isError: true, content: [{ type: "text", text: "Run codex mcp login SERVER_NAME" }],
      ...(structured && { structuredContent: { ...flags, clientFallbacks: { codex: { commandTemplate: "codex mcp login SERVER_NAME" } } } }),
      _meta: { "mcp/www_authenticate": [challenge], "trelio/diagnosticCode": code, ui: { resourceUri: "ui://fixture" } },
    };
    const { create, calls, stats } = await parallelCodex(t, { scopeRefusal });
    const reported = [];
    const context = { clientInfo, recordDiagnostic: (name, _args, code) => reported.push([name, code]) };
    const handler = createHandler({ connect: create, prepare: async ({ input }) => input });
    await handler(frame("initialize"), context);
    const call = async (name, args = {}) => (await handler(frame("tools/call", { name, arguments: args }), context)).result;
    const refusal = await call("read_messenger");
    assert.equal(refusal.isError, true);
    assert.deepEqual(refusal._meta, { "trelio/diagnosticCode": code, ui: { resourceUri: "ui://fixture" } });
    assert.deepEqual(scopeRefusal._meta["mcp/www_authenticate"], [challenge]);
    assert.doesNotMatch(JSON.stringify(refusal), /codex mcp login|SERVER_NAME/u);
    assert.match(refusal.content[0].text, new RegExp(connectTool));
    assert.match(refusal.content[0].text, /reauthorize.*true/u);
    assert.match(refusal.content[0].text, /mcp:messenger:read/u);
    if (structured) {
      assert.deepEqual(refusal.structuredContent, { ...flags, message: refusal.content[0].text });
    } else assert.equal(Object.hasOwn(refusal, "structuredContent"), false, "respect success-only schemas");
    assert.deepEqual(reported, [["read_messenger", code]]);
    assert.equal(stats.opens, 0);
    const connected = readResult({ result: await call(connectTool, { reauthorize: true }) });
    assert.equal(connected.connected, true);
    assert.equal(stats.opens, 1);
    assert.deepEqual(calls, ["read_messenger", "get_my_context"], "no automatic replay");
    assert.equal((await call("read_messenger")).content[0].text, "ok");
  }
});

test("Codex rotates the session before a peer's grant reaches a write, list or resource", async t => {
  const { create, replace, stats, calls, sessions } = await parallelCodex(t);
  const clients = [create(), create(), create()];
  await Promise.all(clients.map(c => c.initialize()));
  await replace("peer");
  await Promise.all([clients[0].call("update_task_title", {}), clients[1].listTools(), clients[2].readResource("ui://test")]);
  assert.equal(stats.mismatches, 0);
  assert.equal(sessions.size, 6);
  assert.deepEqual(calls, ["update_task_title"]);
  assert.equal(stats.opens, 0);
});

test("five Codex chats share one browser consent and verify its scopes, including a delayed reconnect", async t => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const { create, stats, calls, requested } = await parallelCodex(t, { authorize: async () => {
    started.resolve();
    await finish.promise;
  } });
  const clients = Array.from({ length: 5 }, create);
  for (const client of clients) assert.equal((await client.call("read_messenger", {})).isError, true);
  const reconnect = client => client.connect(undefined, true);
  const first = reconnect(clients[0]);
  await started.promise;
  const waiting = clients.slice(1, 4).map(reconnect);
  await new Promise(resolve => setTimeout(resolve, 80));
  finish.resolve();
  for (const reply of await Promise.all([first, ...waiting])) assert.equal(reply.connected, true);
  assert.equal((await reconnect(clients[4])).connected, true);
  assert.deepEqual(stats, { opens: 1, writes: 1, mismatches: 0 });
  assert.equal(calls.filter(n => n === "read_messenger").length, 5, "no automatic business replay");
  for (const client of clients) {
    assert.deepEqual((await client.call("get_my_context", {})).structuredContent.scopes, requested);
    assert.equal((await client.call("get_meeting", {})).content[0].text, "ok");
    assert.equal((await client.call("read_messenger", {})).content[0].text, "ok");
  }
});

test("other native profiles bind every request to their own current grant and share one consent", async t => {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), "native-consent-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const nativeClient of ["claude-code", "cursor", "antigravity", "generic", "kimi-work", "multitool",
    "mimo-desktop", "minimax-code", "opencode-desktop", "deepseek-harness"]) {
    const issuer = "https://fippo.to";
    const grant = accessToken => ({ issuer, accessToken, expiresAt: Date.now() + 60_000 });
    let current = grant("first"), opens = 0, verified = 0;
    const sessions = new Map();
    const create = () => createHarnessConnection({ nativeClient,
      vault: { consentDirectory: path.join(root, nativeClient),
        read: async () => current, write: async (_origin, _target, next) => { current = next; } },
      httpJson: async () => ({ body: { issuer, scopes_supported: ["mcp:read", "mcp:messenger:read"] } }),
      connectOAuth: async () => { opens++; return grant("next"); },
      httpRequest: async ({ payload, credential, sessionId }) => {
        if (payload.method === "initialize") {
          const id = String(sessions.size);
          sessions.set(id, credential);
          return retryFixtureResult(payload, id, { protocolVersion: "2025-03-26" });
        }
        assert.equal(sessions.get(sessionId), credential, nativeClient);
        if (payload.params?.name === "get_my_context") {
          verified++;
          return retryFixtureResult(payload, sessionId, { structuredContent: { scopes: ["mcp:read", "mcp:messenger:read"] } });
        }
        // A success-only schema leaves only the typed challenge in _meta.
        return retryFixtureResult(payload, sessionId, payload.params?.name === "read_messenger"
          ? { isError: true, _meta: { "mcp/www_authenticate": ['Bearer error="insufficient_scope", scope="mcp:read mcp:messenger:read"'] } }
          : {});
      },
    });
    const clients = [create(), create(), create()];
    try {
      for (const result of await Promise.all(clients.map(client => client.call("read_messenger", {})))) {
        assert.ok(result._meta["mcp/www_authenticate"], "other client profiles retain their own authentication UI");
      }
      await Promise.all(clients.slice(0, 2).map(client => client.connect(undefined, true)));
      await clients[2].call("get_meeting", {});
      assert.deepEqual({ opens, verified }, { opens: 1, verified: 2 }, nativeClient);
    } finally { await Promise.all(clients.map(client => client.close())); }
  }
});

test("Codex reports only the missing permission after consent and stops the loop", async t => {
  const { create, stats } = await parallelCodex(t, { grantScopes: ["mcp:read", "mcp:meetings:read"] });
  const client = create();
  for (let i = 0; i < 2; ++i) {
    await client.call("read_messenger", {});
    await assert.rejects(client.connect(undefined, true), error => {
      assert.equal(error.code, "REMOTE_MCP_OAUTH_SCOPE_MISMATCH");
      assert.match(error.message, /mcp:messenger:read/u);
      assert.doesNotMatch(error.message, /mcp:meetings:read|private|new-1/u);
      return true;
    });
  }
  assert.equal(stats.opens, 1);
  assert.equal(stats.writes, 0, "a partial grant must never overwrite the working cell");
  assert.equal((await client.call("get_meeting", {})).content[0].text, "ok");
});

test("Codex waiter cancellation leaves the owner's browser and vault write alone", async t => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const { create, stats } = await parallelCodex(t, { authorize: async () => {
    started.resolve();
    await finish.promise;
  } });
  const owner = create(), waiter = create();
  await Promise.all([owner, waiter].map(c => c.call("read_messenger", {})));
  const first = owner.connect(undefined, true);
  await started.promise;
  const controller = new AbortController();
  const second = waiter.connect(controller.signal, true);
  try {
    await new Promise(resolve => setTimeout(resolve, 60));
    controller.abort();
    await assert.rejects(second, { name: "AbortError" });
    assert.equal(stats.writes, 0);
  } finally { finish.resolve(); }
  assert.equal((await first).connected, true);
  assert.equal((await waiter.connect(undefined, true)).connected, true);
  assert.deepEqual(stats, { opens: 1, writes: 1, mismatches: 0 });
});

test("Codex grant changes during initialize isolate overlapping sessions and retire late handshakes", async t => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const { create, replace, stats, sessions, calls } = await parallelCodex(t, { transport: async (_payload, id) => {
    if (id !== "session-0") return;
    started.resolve();
    await finish.promise;
  } });
  const client = create();
  const old = client.listTools();
  await started.promise;
  await replace("peer");
  try { await Promise.all([client.call("get_meeting", {}), client.listTools()]); }
  finally { finish.resolve(); }
  await old;
  await client.call("update_task_title", {});
  assert.deepEqual(calls, ["get_meeting", "update_task_title"]);
  assert.equal(sessions.size, 2, "new readers joined, old handshake did not replace them");
  assert.equal(stats.mismatches, 0);
});

test("Codex 403 without a Bearer scope challenge never suggests OAuth or replays the write", async t => {
  let writes = 0, challenged = false;
  const server = http.createServer(async (request, response) => {
    let data = "";
    for await (const chunk of request) data += chunk;
    const { id, method } = JSON.parse(data);
    if (method === "tools/call") {
      writes++;
      if (challenged) response.setHeader("WWW-Authenticate",
        'Bearer error="insufficient_scope", scope="mcp:read mcp:messenger:read"');
      response.writeHead(403).end("private refusal");
      return;
    }
    const result = method === "initialize" ? { protocolVersion: "2025-03-26" }
      : { tools: [{ name: "update_task_title", inputSchema: { type: "object" } }] };
    response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "fixture" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const handler = createCodexMcpHandler({
    prepare: async ({ input }) => input,
    connect: () => createHarnessConnection({ nativeClient: "codex",
      vault: { read: async () => ({ accessToken: "synthetic-grant", expiresAt: Date.now() + 60_000 }) },
      connectOAuth: () => assert.fail("no implicit login"),
      httpRequest: (args, options) => remoteMcpHttpRequest(args, { ...options, resolveEndpoint: async () => ({
        endpoint: new URL(`http://mcp.test:${server.address().port}/mcp`), address: "127.0.0.1", family: 4,
      }) }),
    }),
  });
  t.after(() => handler.close());
  await handler(frame("initialize"), { clientInfo });
  const call = async () => readResult(await handler(frame("tools/call", { name: "update_task_title", arguments: {} })));
  const refusal = await call();
  assert.equal(refusal.code, "REMOTE_MCP_ACCESS_DENIED");
  assert.doesNotMatch(JSON.stringify(refusal), /reauthorize|trelio_connect|private refusal|synthetic-grant/u);
  assert.equal(writes, 1);
  challenged = true;
  const scope = await call();
  assert.equal(scope.code, "REMOTE_MCP_INSUFFICIENT_SCOPE");
  assert.match(scope.message, /reauthorize=true/u);
  assert.equal(writes, 2);
});

test("standalone and split Codex reuse the same saved grant without OAuth metadata", async () => {
  const profiles = [], authorized = [];
  const vault = {
    read: async (origin, config) => {
      profiles.push({ origin, ...config.fixedCodexGrant });
      if (config.fixedCodexGrant.resource === "https://fippo.to/mcp") return null;
      return { accessToken: "existing-fixture-grant", expiresAt: Date.now() + 60_000 };
    },
    write: () => assert.fail("switching registrations must not replace the grant"),
  };
  const connect = () => createHarnessConnection({ nativeClient: "codex", vault,
    httpJson: () => assert.fail("a saved Codex grant must not need OAuth metadata"),
    connectOAuth: () => assert.fail("switching registrations must not start browser OAuth"),
    httpRequest: async ({ config, payload, credential }) => {
      assert.equal(config.endpoint, "https://trelio.ru/mcp");
      assert.equal(credential, "existing-fixture-grant");
      if (payload.method === "tools/call") authorized.push(payload.params.name);
      const result = payload.method === "initialize" ? { protocolVersion: "2025-03-26" }
        : payload.method === "tools/list" ? { tools: [{ name: "list_companies" }] }
          : { content: [{ type: "text", text: "existing grant accepted" }] };
      return { sessionId: "fixture", message: { jsonrpc: "2.0", id: payload.id, result } };
    },
  });
  const context = { clientInfo };
  const handlers = [createCodexMcpHandler({ connect }),
    createCodexUnifiedMcpHandler({ connect, local: async () => null }),
    withFippoMcpNames(createCodexUnifiedMcpHandler({ connect, local: async () => null }))];
  for (const handler of handlers) {
    try {
      assert.ok((await handler(frame("initialize"), context)).result);
      const result = await handler(frame("tools/call", { name: "list_companies", arguments: {} }), context);
      assert.equal(result.result.content[0].text, "existing grant accepted");
    } finally { await handler.close(); }
  }
  assert.deepEqual(authorized, ["list_companies", "list_companies", "list_companies"]);
  assert.ok(profiles.length >= 2);
  assert.deepEqual(profiles.slice(0, 2), [
    { origin: "https://trelio.ru", clientId: "trelio_agent_workspaces_v1", resource: "https://fippo.to/mcp",
      fippoId: "fippo_agent_workspaces_v1" },
    { origin: "https://trelio.ru", clientId: "trelio_agent_workspaces_v1", resource: "https://trelio.ru/mcp" },
  ]);
});

test("Codex recovers one exact ordinary write with native admission and never replays an unknown result", async t => {
  const task = { companySlug: "fixture", projectSlug: "tasks", taskNumber: 7 };
  const write = { ...task, title: "Reviewed title", clientRequestId: "fixture-request" };
  const name = "update_task_title", metadata = meta("gpt-6.1-sol", "high");
  const attempts = [], observations = [];
  let writeLookups = 0;
  const handler = standaloneRetryFixture(async ({ payload, sessionId }) => {
    let result;
    if (payload.method === "initialize") {
      result = { protocolVersion: "2025-03-26" };
    } else if (payload.method === "tools/list") {
      const selected = payload.params._meta?.["trelio/toolNames"];
      assert.equal(payload.params._meta?.["trelio/readRecovery"], undefined);
      assert.equal(selected.length, 1, "recovery must not require the full catalogue");
      if (selected[0] === name) {
        if (++writeLookups === 1) throw retryFixtureTimeout();
        result = { tools: [{ name, inputSchema: { type: "object" }, annotations: { readOnlyHint: false } }] };
      } else if (selected[0] === "publish_task_comment_proposal") result = { tools: [{ name: selected[0],
        inputSchema: { type: "object" }, _meta: { ui: { visibility: ["app"] } } }] };
      else if (selected[0] === "render_task_comment_proposal") result = { tools: [{ name: selected[0],
        inputSchema: { type: "object" }, _meta: { ui: { resourceUri: "ui://fixture" } } }] };
      else result = { tools: [] };
    } else if (payload.method === "tools/call") {
      attempts.push(payload.params);
      // The response disappears after dispatch. The caller must read back the
      // result rather than treating a transport error as a refusal to write.
      throw retryFixtureTimeout();
    }
    return retryFixtureResult(payload, sessionId ?? "fixture", result ?? {});
  }, async observation => {
    observations.push(observation);
    return { ...observation.input, runtimeSessionProof: "fixture-signed" };
  });
  t.after(() => handler.close());
  const context = { clientInfo };
  const initialize = await handler(frame("initialize"), context);
  assert.match(initialize.result.instructions, /trelio_call_tool/u);
  const call = (name, args) => handler(frame("tools/call", {
    name: "trelio_call_tool", arguments: { name, ...(args === undefined ? {} : { arguments: args }) }, _meta: metadata,
  }), context);
  assert.equal(readResult(await call(name)).code, "TRELIO_CODEX_INPUT_INVALID");
  assert.equal(readResult(await call("trelio_call_tool", {})).code, "TRELIO_CODEX_INPUT_INVALID");
  assert.equal(readResult(await call("hidden_tool", {})).code, "TRELIO_CODEX_TOOL_UNAVAILABLE");
  for (const appTool of ["render_task_comment_proposal", "publish_task_comment_proposal"]) {
    const result = readResult(await call(appTool, {}));
    assert.equal(result.code, "TRELIO_CODEX_TOOL_UNAVAILABLE");
    assert.match(result.message, /штатный инструмент MCP App/u);
  }
  const receipt = await call(name, { ...write, runtimeSessionProof: "model-fabricated" });
  assert.equal(receipt.result.isError, true);
  assert.equal(writeLookups, 2, "only the pre-dispatch schema request is retried");
  assert.deepEqual(attempts, [{ name, arguments: { ...write, runtimeSessionProof: "fixture-signed" } }]);
  assert.equal(observations.length, 1);
  assert.deepEqual(observations[0].input, write);
  assert.equal(observations[0].toolName, "mcp__trelio__" + name);
  assert.equal(observations[0].metadata, metadata);
});

test("local and desktop MCP routes share the approved CAPTCHA budget and same-tab continuation", async () => {
  const connection = { instructions: () => "Server approval rules" };
  const options = { connect: () => connection };
  const routes = [
    ["local", handleLocalMcpMessage],
    ["Codex remote", createCodexMcpHandler(options)],
    ["Codex unified", createCodexUnifiedMcpHandler(options)],
    ["desktop OAuth", createDesktopOAuthMcpHandler("generic", options)],
    ["Claude Code", createDesktopOAuthMcpHandler("claude-code", options)],
    ["Kimi Work", createKimiMcpHandler({ connection })],
    ["MultiTool", createKimiMcpHandler({ connection, multiTool: true })],
  ];
  for (const [name, handle] of routes) {
    const { result } = await handle(frame("initialize"), { clientInfo });
    // Split desktop clients keep detailed continuation rules in the same
    // guide as the client-specific dispatch instructions.
    const instructions = name === "local" || name.startsWith("Codex") ? result.instructions
      : (await handle(frame("tools/call", { name: "get_fippo_guide" }), { clientInfo })).result.content[0].text;
    assert.equal(instructions.match(/Approved CAPTCHA:/gu)?.length, 1, name);
    assert.match(instructions, /≤5 submissions in-tab/u, name);
    assert.match(instructions, /Reread, screenshot, verify original result/u, name);
  }
});

test("unified Codex keeps per-call admission, local continuations and independent App routes", async () => {
  const nativeUri = "ui://trelio/task-proposals/v14.html"; // also a legacy encrypted URI
  const encryptedUri = "ui://trelio/task-proposals/local/unified-v3.html";
  const localMetadata = { ui: { resourceUri: "ui://trelio/task-proposals/v16.html" },
    "trelio/taskProposalApp": { capabilityToken: "local-grant" } };
  const remoteTool = (name, meta = {}) => ({ name, inputSchema: { type: "object" }, _meta: meta });
  const observations = [], remoteCalls = [], localCalls = [], resources = [];
  const callContext = { clientInfo, origin: "https://fixture.invalid",
    loadCatalogPermissions: async () => ({ companySkillManagement: false }),
    readResource: async (_origin, uri) => { resources.push(["local", uri]); return { uri }; },
    callTool: async (_origin, name, args) => {
      localCalls.push({ name, args });
      return { content: [{ type: "text", text: "local receipt" }], _meta: localMetadata };
    },
  };
  const handler = createCodexUnifiedMcpHandler({
    prepare: async ({ metadata, clientInfo, toolName, input }) => {
      const { observation } = observeCodexMcpTurn(metadata, clientInfo);
      observations.push([toolName, observation.modelId, observation.effortLevel]);
      return { ...input, runtimeSessionProof: { nonce: observation.effortLevel } };
    },
    connect: () => ({
      listTools: async () => [remoteTool("get_task"),
        remoteTool("get_task_comment_proposal_context"),
        remoteTool("get_task_proposal_app_state", { ui: { visibility: ["app"] } }),
        remoteTool("render_task_proposals", { ui: { resourceUri: nativeUri } })],
      listResources: async () => ({ resources: [{ uri: nativeUri }] }),
      readResource: async uri => { resources.push(["remote", uri]); return { contents: [{ uri }] }; },
      call: async (name, args) => {
        remoteCalls.push({ name, args });
        return { content: [{ type: "text", text: "native receipt" }], _meta: { private: true } };
      },
    }),
  });
  const open = await handler(frame("initialize"), callContext);
  assert.equal(open.result.serverInfo.name, "Trelio");
  assert.equal(open.result.serverInfo.title, "Fippo");
  assert.match(open.result.instructions, /both Fippo routes.*mcp__trelio_runtime/u);
  assert.match(open.result.instructions, /compare new facts, decisions and deliverables with accepted context/iu);
  assert.match(open.result.instructions, /diagnose_trelio_installation with intent=folder_onboarding/u);
  assert.match(open.result.instructions, /get_company_private_agent_skill_authoring_contract/u);
  assert.doesNotMatch(open.result.instructions, /workspace-context-review\.md|trelio-diagnostics|external-services\.md/u);
  assert.match(open.result.instructions, /Named services: skillQueries before external calls/u);
  assert.match(open.result.instructions, /Unreadable\/snippet-only web result: open same public URL via use_trelio_browser if available and skill routing permits/u);
  const listed = await handler(frame("tools/list"), callContext);
  const names = listed.result.tools.map(tool => tool.name);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.includes("use_trelio_browser"));
  assert.ok(names.includes("continue_trelio_local_action"));
  assert.ok(names.includes("get_task_comment_proposal_context"));
  assert.equal(listed.result.tools.find(tool => tool.name === "trelio_local_get_task_proposal_app_state")._meta.ui.visibility[0], "app");
  assert.equal(listed.result.tools.find(tool => tool.name === "render_trelio_local_proposal")._meta.ui.resourceUri, encryptedUri);
  assert.equal(listed.result.tools.find(tool => tool.name === "render_task_proposals")._meta.ui.resourceUri, nativeUri);

  for (const [model, effort] of [["gpt-6-sol", "high"], ["gpt-6-astra", "xhigh"]]) {
    await handler(frame("tools/call", { name: "get_task", arguments: { runtimeSessionProof: "untrusted" },
      _meta: meta(model, effort) }), callContext);
  }
  await handler(frame("tools/call", { name: "get_task_comment_proposal_context", arguments: {},
    _meta: meta("gpt-6-sol", "high") }), callContext);
  assert.deepEqual(observations, [
    ["mcp__trelio__get_task", "gpt-6-sol", "high"],
    ["mcp__trelio__get_task", "gpt-6-astra", "xhigh"],
    ["mcp__trelio__get_task_comment_proposal_context", "gpt-6-sol", "high"],
  ]);
  assert.deepEqual(remoteCalls.slice(0, 2).map(item => item.args.runtimeSessionProof.nonce), ["high", "xhigh"]);
  const args = { capabilityToken: "fixture-encrypted-review-grant" };
  await handler(frame("tools/call", { name: "get_task_proposal_app_state",
    arguments: { capabilityToken: "fixture-native-review-grant" } }), callContext);
  assert.equal(remoteCalls.at(-1).args.capabilityToken, "fixture-native-review-grant");
  const local = await handler(frame("tools/call", { name: "trelio_local_get_task_proposal_app_state", arguments: args }), callContext);
  assert.deepEqual(localCalls.at(-1), { name: "get_task_proposal_app_state", args });
  assert.equal(local.result._meta.ui.resourceUri, encryptedUri);
  assert.equal(local.result._meta["trelio/taskProposalApp"].capabilityToken, "local-grant");
  assert.equal(local.result.structuredContent, undefined);
  assert.equal((await handler(frame("tools/call", { name: "trelio_local_unknown", arguments: args }), callContext)).error.code, -32601);
  assert.equal(remoteCalls.length, 4, "local App arguments never reach the remote transport");

  const listedResources = await handler(frame("resources/list"), callContext);
  const encryptedResource = listedResources.result.resources.find(resource => resource.uri === encryptedUri);
  assert.equal(encryptedResource?.name, "trelio-local-task-proposals");
  assert.equal(encryptedResource?.title, "Fippo encrypted task proposals");
  assert.ok(listedResources.result.resources.some(resource => resource.uri === nativeUri));
  for (const uri of [encryptedUri, nativeUri]) await handler(frame("resources/read", { uri }), callContext);
  assert.deepEqual(resources, [["local", encryptedUri], ["remote", nativeUri]]);

  // The account language can change after discovery. A new render must use
  // its own language without changing which App tools own the card.
  const uri = (route, language) => `ui://trelio/task-proposals/local/${route}/${language}.html`;
  callContext.loadCatalogPermissions = async () => ({ companySkillManagement: false, accountLanguage: "da" });
  const next = await handler(frame("tools/list"), callContext);
  const taskTool = next.result.tools.find(tool => tool.name === "render_trelio_local_proposal");
  assert.equal(taskTool._meta.ui.resourceUri, uri("u3", "da"));
  localMetadata.ui.resourceUri = uri("s3", "pt");
  const rendered = await handler(frame("tools/call", {
    name: taskTool.name, arguments: { operation: "save", kind: "bundle", companySlug: "demo", payload: {} },
  }), callContext);
  assert.equal(rendered.result._meta.ui.resourceUri, uri("u3", "pt"));
  assert.equal(rendered.result._meta["openai/outputTemplate"], uri("u3", "pt"));
  assert.equal(rendered.result._meta["trelio/taskProposalApp"].capabilityToken, "local-grant");
  const read = address => handler(frame("resources/read", { uri: address }), callContext);
  await read(uri("u3", "pt"));
  for (const address of [uri("s3", "pt"), uri("u3", "xx"), uri("u3", "pt") + "?extra"]) {
    assert.equal((await read(address)).error.code, -32002);
  }
  assert.deepEqual(resources, [["local", encryptedUri], ["remote", nativeUri], ["local", uri("u3", "pt")]]);
  // The old App-only namespace can still reopen a split card from history.
  const historic = { ...callContext, codexMcpRuntime: true, codexMcpAppCompatibility: true };
  await handleLocalMcpMessage(frame("resources/read", { uri: uri("s1", "pt") }), historic);
  assert.deepEqual(resources.at(-1), ["local", uri("s1", "pt")]);
  assert.equal((await handleLocalMcpMessage(frame("resources/read", { uri: uri("u1", "pt") }), historic)).error.code, -32002);
});

test("the historic App catalogue keeps exact tool names and needs no second permissions lookup", async () => {
  const context = { codexMcpRuntime: true, codexMcpAppCompatibility: true, clientInfo,
    loadCatalogPermissions: () => assert.fail("compatibility has no business catalogue") };
  const initialize = await handleLocalMcpMessage(frame("initialize"), context);
  assert.equal(initialize.result.instructions, undefined);
  const catalog = await handleLocalMcpMessage(frame("tools/list"), context);
  assert.ok(catalog.result.tools.some(tool => tool.name === "get_task_proposal_app_state"));
  assert.ok(catalog.result.tools.some(tool => tool.name === "codex_connection_app_action"));
  assert.ok(catalog.result.tools.every(tool => tool._meta.ui.visibility.join() === "app"));
  assert.ok(!catalog.result.tools.some(tool => tool.name === "continue_trelio_local_action"));
  // In a split chat the local and remote servers used the same name.
  // This grant must stay with the original unprefixed local handler.
  const name = "get_task_proposal_app_state", grant = { capabilityToken: "fixture-split-grant" };
  const calls = [];
  await handleLocalMcpMessage(frame("tools/call", { name, arguments: grant }), {
    ...context, callTool: async (_origin, method, args) => { calls.push([method, args]); return { content: [] }; },
  });
  assert.deepEqual(calls, [[name, grant]]);
  assert.equal((await handleLocalMcpMessage(frame("tools/call", {
    name: "continue_trelio_local_action", arguments: {},
  }), context)).error.code, -32601);
});

test("saved unified cards keep their own routes, while only the Fippo server supplies model context", async () => {
  const plain = "ui://trelio/task-proposals/v14.html";
  const encrypted = "ui://trelio/task-proposals/local/unified-v3.html";
  const read = "get_task_proposal_app_state";
  const action = "change_app_action";
  const remoteCalls = [], localCalls = [], opened = [];
  const definition = (name, visibility) => ({ name, inputSchema: { type: "object" }, _meta: { ui: { visibility } } });
  const remote = [definition("get_task", ["model"]), definition("render_task_proposals", ["model", "app"]),
    definition(read, ["app"]), definition(action, ["app"])];
  let failure;
  const setup = {
    connect: () => ({
      initialize: async () => assert.fail("hidden profiles do not preload instructions"),
      instructions: () => assert.fail("hidden profiles do not inject instructions"),
      listTools: async () => {
        if (failure) throw failure;
        return remote;
      },
      listResources: async () => ({ resources: [{ uri: plain }] }),
      readResource: async uri => { opened.push(["remote", uri]); return { contents: [{ uri }] }; },
      call: async (name, args) => { remoteCalls.push([name, args]); return { content: [] }; },
    }),
  };
  const ctx = { clientInfo, origin: "https://fixture.invalid",
    loadCatalogPermissions: () => assert.fail("saved local Apps do not need the business catalogue"),
    readResource: async (_origin, uri) => { opened.push(["local", uri]); return { uri }; },
    callTool: async (_origin, name, args) => { localCalls.push([name, args]); return { content: [] }; },
  };
  const history = createCodexUnifiedMcpHandler({ ...setup, appHistory: true });
  const request = (method, params) => history(frame(method, params), ctx);
  const call = (name, args = {}) => request("tools/call", { name, arguments: args });
  const init = await request("initialize");
  assert.equal(init.result.instructions, undefined);
  const list = (await request("tools/list")).result.tools;
  assert.ok(list.length > 0 && list.every(tool => tool._meta.ui.visibility.join() === "app"));
  for (const name of [read, action, "trelio_local_" + read, "codex_connection_app_action"]) {
    assert.ok(list.some(tool => tool.name === name), name);
  }
  assert.ok(list.find(tool => tool.name === read).inputSchema.properties.localPreviewRef);
  for (const uri of [plain, encrypted]) await request("resources/read", { uri });
  assert.deepEqual(opened, [["remote", plain], ["local", encrypted]]);
  const remoteGrant = { capabilityToken: "fixture-native-review-grant" };
  const localGrant = { capabilityToken: "fixture-encrypted-review-grant" };
  await call(read, remoteGrant);
  await call(action, remoteGrant);
  await call("trelio_local_" + read, localGrant);
  for (const name of ["get_task", "render_task_proposals", "trelio_connect", "get_fippo_guide",
    "trelio_read", "trelio_call_tool", "prepare_codex_connection", "continue_trelio_workspace_action"]) {
    const refused = await call(name);
    assert.ok(refused.error || refused.result.isError, name);
  }
  assert.deepEqual(remoteCalls, [[read, remoteGrant], [action, remoteGrant]]);
  assert.deepEqual(localCalls, [[read, localGrant]]);
  // Sign-out must not expose bootstrap/recovery tools or allow the old
  // authenticated dispatch map to be used for a saved action.
  for (failure of [new RemoteMcpHostError("TRELIO_CODEX_AUTH_REQUIRED", "fixture"),
    Object.assign(new Error("offline"), { code: "ENOTFOUND" })]) {
    const fallback = (await request("tools/list")).result.tools;
    assert.ok(fallback.every(tool => tool._meta.ui.visibility.join() === "app"));
    assert.ok(fallback.some(tool => tool.name === action));
    assert.ok((await call(action, remoteGrant)).result.isError);
  }
  failure = undefined;
  // The client pinned its offline inventory. Even a known callback must
  // still be private, and a model wrapper must never dispatch through it.
  const card = await call("show_change_proposal", { name: "get_task", arguments: {} });
  assert.equal(card.error.code, -32601);
  remote[3] = definition(action, ["model"]);
  assert.ok((await call(action, remoteGrant)).result.isError);
  assert.equal(remoteCalls.length, 2);
  remote[3] = definition(action, ["app"]);
  await call(action, remoteGrant);
  assert.deepEqual(remoteCalls.slice(2), [[action, remoteGrant]]);
  await history.close();
});

test("the installed stdio profiles expose one copy of the Fippo instructions and tool schemas", async () => {
  const inventory = async (profile, environment = {}) => {
    const input = new PassThrough(), output = new PassThrough();
    const host = runCodexMcpStdioHost({ profile, environment, inputStream: input, outputStream: output,
      preservePlugin: () => null, startupTrace() {}, diagnosticReporter: { record() {}, close() {} },
      connect: () => ({ instructions: () => "Fixture routing", listTools: async () => [
        { name: "get_task", inputSchema: { type: "object" } },
        { name: "change_app_action", _meta: { ui: { visibility: ["app"] } }, inputSchema: { type: "object" } },
      ] }),
      local: (message, context) => handleLocalMcpMessage(message, {
        ...context, loadCatalogPermissions: async () => ({ companySkillManagement: false }),
      }),
    });
    const request = async (id, method, params) => {
      const response = once(output, "data");
      input.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      return JSON.parse(String((await response)[0])).result;
    };
    try {
      const { instructions } = await request(1, "initialize", { clientInfo });
      const { tools } = await request(2, "tools/list");
      return { instructions, tools: tools.filter(tool => tool._meta?.ui?.visibility?.join() !== "app") };
    } finally {
      input.end();
      await host;
    }
  };
  const live = await inventory("fippo");
  assert.match(live.instructions, /mcp__fippo_runtime/u);
  assert.ok(live.tools.some(tool => tool.name === "fippo_read"));
  assert.ok(live.tools.some(tool => tool.name === "get_task"));
  for (const entry of [await inventory("unified", { FIPPO_CODEX_APP_HISTORY: "1" }), await inventory("app-compat")]) {
    assert.deepEqual(entry, { instructions: undefined, tools: [] });
  }
  // A running older chat keeps its original unmarked connection until EOF.
  const old = await inventory("unified");
  assert.match(old.instructions, /mcp__trelio_runtime/u);
  assert.ok(old.tools.some(tool => tool.name === "trelio_read"));
});

// The offline contract is a list of public views, not a substitute for
// discovery of the actor's permissions. New actions remain iframe-only.
const reviewFixtures = [
  ["change-proposal", "render_control_decision", "change_app_action"],
  ["task-creation-proposal", "render_task_creation_proposal", "task_creation_app_action"],
  ["work-review", "render_work_review", "work_review_action"],
  ["public-product-feedback-proposal", "render_public_product_feedback_proposal", "publish_public_product_feedback"],
  ["task-proposals", "render_task_proposals", "get_task_proposal_app_state"],
  ["task-checklist-proposal", "render_task_checklist_proposal", "perform_task_proposal_app_action"],
  ["task-status-proposal", "render_task_status_proposal", "perform_task_proposal_app_action"],
  ["task-control-clear-proposal", "render_task_control_clear_proposal", "perform_task_proposal_app_action"],
];
const reviewActions = new Set([...reviewFixtures.map(([, , action]) => action),
  "get_public_product_feedback_app_state", "read_public_product_feedback_image"]);
const assertCodexBootstrap = (tools, networkFailure = true) => {
  const expected = [...(networkFailure ? ["trelio_retry_catalog"] : []), "trelio_connect", "trelio_read",
    "trelio_call_tool", "get_fippo_guide", "approve_agent_workspace_bridge_pairing", "prepare_codex_connection",
    ...reviewFixtures.map(([family]) => "show_" + family.replaceAll("-", "_")), ...reviewActions];
  assert.deepEqual(tools.map(tool => tool.name).sort(), expected.sort());
  for (const tool of tools) {
    if (reviewActions.has(tool.name)) {
      assert.deepEqual(tool._meta.ui.visibility, ["app"]);
      assert.equal(tool._meta["openai/visibility"], "private");
      assert.equal(tool._meta["trelio/sensitiveInput"], true);
    } else if (tool.name.startsWith("show_")) {
      assert.equal(tool.annotations.readOnlyHint, false);
      assert.ok(tool._meta.ui.resourceUri);
      assert.equal(tool._meta.ui.resourceUri, tool._meta["openai/outputTemplate"]);
      assert.deepEqual(tool.inputSchema.required, ["name", "arguments"]);
    }
  }
};

test("frozen Codex inventory routes every review surface and its private actions after DNS recovery", async t => {
  for (const profile of ["split", "unified", "fippo"]) {
    const fippo = profile === "fippo";
    const definitions = new Map(), resources = [], calls = [], prepared = [], events = [];
    for (const [family, name] of [...reviewFixtures, ["task-proposals", "propose_task_comment"],
      ["task-proposals", "render_task_comment_proposal"], ["change-proposal", "update_task_title"]]) {
      const base = "ui://trelio/" + family;
      const resourceUri = base + "/v41/en.html";
      definitions.set(name, { name, inputSchema: { type: "object" }, _meta: { ui: { resourceUri } } });
      if (resources.some(row => row.uri === resourceUri)) continue;
      const label = (["work-review", "change-proposal", "task-creation-proposal"].includes(family) ? "fippo-" : "trelio-") + family;
      resources.push({ name: label + "-v2", uri: base + "/v2.html" },
        { name: label, uri: base + "/v41.html" }, { name: label, uri: resourceUri });
    }
    for (const name of reviewActions) definitions.set(name, { name, inputSchema: { type: "object" },
      _meta: { ui: { visibility: ["app"] } } });
    let offline = true, lists = 0;
    const ctx = { clientInfo, notifyClient: event => events.push(event.method),
      loadCatalogPermissions: async () => ({ companySkillManagement: false }) };
    const options = {
      prepare: async ({ toolName, input }) => {
        prepared.push(toolName);
        return { ...input, runtimeSessionProof: "fixture-current-call" };
      },
      connect: () => ({
        listTools: async (_signal, { toolNames, readRecovery, onStage }) => {
          if (offline) {
            onStage("mcp_initialize");
            throw Object.assign(new Error("fixture DNS"), { code: "ENOTFOUND" });
          }
          if (!toolNames) { lists++; return [...definitions.values()]; }
          assert.equal(toolNames.length, 1);
          assert.equal(readRecovery, false);
          return toolNames.map(name => definitions.get(name)).filter(Boolean);
        },
        listResources: async () => ({ resources }),
        readResource: async uri => ({ contents: [{ uri, mimeType: "text/html;profile=mcp-app",
          text: "document " + uri, _meta: { ui: { csp: { connectDomains: [] } } } }] }),
        call: async (name, args) => {
          calls.push([name, args]);
          return { content: [{ type: "text", text: "fixture" }], _meta: { "fippo/hidden": name } };
        },
      }),
    };
    const native = profile === "split" ? createCodexMcpHandler(options) : createCodexUnifiedMcpHandler(options);
    const handler = fippo ? withFippoMcpNames(native) : native;
    t.after(() => handler.close());
    const prefix = fippo ? "fippo_" : "trelio_";
    const call = (name, args) => handler(frame("tools/call", { name, arguments: args }), ctx);
    await handler(frame("initialize"), ctx);
    const frozen = (await handler(frame("tools/list"), ctx)).result;
    assert.equal(frozen._meta["trelio/catalogReason"], "ENOTFOUND");
    assert.ok(!frozen.tools.some(tool => tool.name === "render_control_decision"));
    offline = false;
    // Retry can succeed even when Codex ignores the notification. Exact
    // routes must also work without retry and without a second full list.
    if (profile !== "split") {
      assert.equal(readResult(await call(prefix + "retry_catalog", {})).catalogStatus, "ready");
      assert.deepEqual(events, ["notifications/tools/list_changed"]);
    }
    for (const [name, tool] of definitions) {
      const args = { clientRequestId: "unique-" + name };
      if (reviewActions.has(name)) {
        const visible = frozen.tools.find(item => item.name === name);
        assert.deepEqual(visible._meta.ui.visibility, ["app"]);
        const privateArgs = { capabilityToken: "fixture-private" };
        const blocked = await call(prefix + "call_tool", { name, arguments: privateArgs });
        assert.equal(readResult(blocked).code, "TRELIO_CODEX_TOOL_UNAVAILABLE");
        assert.doesNotMatch(JSON.stringify(blocked), /fixture-private/u);
        await call(name, privateArgs);
        assert.deepEqual(calls.at(-1), [name, privateArgs]);
        continue;
      }
      const envelope = { name, arguments: args };
      const before = calls.length;
      const route = readResult(await call(prefix + "call_tool", envelope));
      assert.equal(route.dispatched, false);
      assert.equal(calls.length, before);
      assert.doesNotMatch(JSON.stringify(route), /unique-|fixture-current-call/u);
      const view = frozen.tools.find(item => item.name === route.nextCall.toolName);
      const uri = view._meta.ui.resourceUri;
      assert.ok(uri.startsWith("ui://" + (fippo ? "fippo" : "trelio") + "/"));
      const shown = await call(view.name, envelope);
      assert.equal(shown.result._meta["fippo/hidden"], name);
      const savedUri = fippo ? tool._meta.ui.resourceUri.replace("ui://trelio/", "ui://fippo/") : tool._meta.ui.resourceUri;
      assert.equal(shown.result._meta.ui.resourceUri, savedUri);
      assert.equal(shown.result._meta["openai/outputTemplate"], savedUri);
      assert.deepEqual(calls.at(-1), [name, { ...args, runtimeSessionProof: "fixture-current-call" }]);
      assert.equal(calls.length, before + 1);
      const resource = (await handler(frame("resources/read", { uri }), ctx)).result.contents[0];
      assert.equal(resource.uri, uri);
      assert.equal(resource.text, "document " + tool._meta.ui.resourceUri);
      assert.deepEqual(resource._meta.ui.csp, { connectDomains: [] });
    }
    assert.equal(lists, profile === "split" ? 0 : 1);
    assert.equal(calls.length, definitions.size);
    assert.deepEqual(prepared, [...definitions.keys()].filter(name => !reviewActions.has(name)).map(name => "mcp__trelio__" + name));
  }
});

test("recovery checks the live view and private callbacks before dispatch and never retries a lost decision", async t => {
  const input = { name: "render_control_decision", arguments: { action: "fixture", clientRequestId: "one" } };
  const card = "show_change_proposal", action = "change_app_action";
  const ui = { resourceUri: "ui://trelio/change-proposal/v42.html" };
  let online = false, current = ui, delivered = 0, proofs = 0;
  const handler = createCodexUnifiedMcpHandler({
    local: async () => null,
    prepare: async ({ input }) => { proofs++; return input; },
    connect: () => ({
      listTools: async (_signal, { toolNames }) => {
        if (!online) throw Object.assign(new Error(), { code: "ENOTFOUND" });
        return current ? [{ name: toolNames[0], inputSchema: { type: "object" }, _meta: { ui: current } }] : [];
      },
      call: async () => { delivered++; throw retryFixtureTimeout(); },
    }),
  });
  t.after(() => handler.close());
  const ctx = { clientInfo };
  const call = async (name, args = input) => readResult(await handler(frame("tools/call", { name, arguments: args }), ctx));
  await handler(frame("initialize"), ctx);
  await handler(frame("tools/list"), ctx);
  online = true;
  assert.equal((await call("trelio_call_tool")).nextCall.toolName, card);
  for (current of [null, {}, { visibility: ["app"] }, { ...ui, visibility: ["app"] },
    { resourceUri: "ui://trelio/task-proposals/local/unified-v3.html" },
    { resourceUri: "ui://outside/change-proposal/v1.html" }, { resourceUri: "ui://trelio/work-review/v1.html" }]) {
    assert.equal((await call(card)).code, "TRELIO_CODEX_TOOL_UNAVAILABLE");
  }
  current = ui;
  assert.equal((await call(action, {})).code, "TRELIO_CODEX_TOOL_UNAVAILABLE");
  assert.equal((await call(card, { name: card, arguments: {} })).code, "TRELIO_CODEX_INPUT_INVALID");
  assert.equal(proofs, 0);
  assert.equal(delivered, 0);
  assert.equal((await call(card)).code, "ETIMEDOUT");
  current = { visibility: ["app"] };
  assert.equal((await call(action, {})).code, "ETIMEDOUT");
  assert.equal(proofs, 1);
  assert.equal(delivered, 2);
});

test("catalogue transport failures preserve visible recovery and only closed reasons", async () => {
  const privateMessage = "private-url?token=fixture-secret /private/credential.json";
  const errors = [
    ...["REMOTE_MCP_TIMEOUT", "REMOTE_MCP_HTTP_ERROR", "REMOTE_MCP_CONNECTION_CLOSED"]
      .map(code => new RemoteMcpHostError(code, privateMessage, { privateMessage })),
    ...["REMOTE_MCP_OAUTH_TIMEOUT", "REMOTE_MCP_OAUTH_NETWORK_ERROR", "REMOTE_MCP_OAUTH_HTTP_ERROR"]
      .map(code => new RemoteMcpOAuthError(code, privateMessage)),
    ...["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ECONNABORTED",
      "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "EPIPE"]
      .map(code => Object.assign(new Error(privateMessage), { code, cause: privateMessage })),
  ];
  for (const error of errors) {
    let reads = 0;
    const handler = createCodexMcpHandler({ connect: () => ({
      listTools: async () => { reads++; throw error; },
      connect: () => assert.fail("network failure must not start OAuth"),
      call: () => assert.fail("catalogue recovery must not dispatch work"),
    }), prepare: () => assert.fail("catalogue read needs no fabricated runtime proof") });
    await handler(frame("initialize"), { clientInfo });
    const listed = await handler(frame("tools/list"));
    assert.equal(listed.error, undefined);
    assertCodexBootstrap(listed.result.tools);
    assert.equal(listed.result._meta["trelio/catalogReason"], error.code);
    assert.ok(listed.result.tools[0].description.includes(error.code), "reason reaches model without hidden metadata");
    assert.equal(listed.result.tools[0].annotations.readOnlyHint, true);
    assert.ok(Buffer.byteLength(JSON.stringify(listed.result.tools[0])) <= 750,
      "failure-only schema and its closed reason stay bounded without enlarging the healthy catalogue");
    const retried = await handler(frame("tools/call", { name: "trelio_retry_catalog", arguments: {} }));
    assert.equal(retried.result.isError, true);
    assert.equal(readResult(retried).code, "TRELIO_CODEX_CATALOG_UNAVAILABLE");
    assert.equal(readResult(retried).reason, error.code);
    assert.equal(readResult(retried).automaticRetry, false);
    assert.equal(reads, 2, "one read per explicit request, no automatic retry");
    assert.doesNotMatch(JSON.stringify([listed, retried]), /fixture-secret|credential\.json|privateMessage/u);
    const invalid = await handler(frame("tools/call", { name: "trelio_retry_catalog", arguments: { reauthorize: true } }));
    assert.equal(readResult(invalid).code, "TRELIO_CODEX_INPUT_INVALID");
    assert.equal(reads, 2);
  }
});

test("catalogue auth, integrity, vault and cancellation failures are not network recovery", async () => {
  for (const code of ["TRELIO_CODEX_AUTH_REQUIRED", "REMOTE_MCP_AUTH_REJECTED", "REMOTE_MCP_INSUFFICIENT_SCOPE",
    "TRELIO_HARNESS_CATALOG_INVALID", "TRELIO_CODEX_CATALOG_CONFLICT", "REMOTE_MCP_HOST_BLOCKED",
    "ERR_TLS_CERT_ALTNAME_INVALID", "PRIVATE_VAULT_FAILED"]) {
    const handler = createCodexMcpHandler({ connect: () => ({
      listTools: async () => { throw new RemoteMcpHostError(code, "private error prose"); },
    }) });
    await handler(frame("initialize"), { clientInfo });
    const response = await handler(frame("tools/list"));
    if (["TRELIO_CODEX_AUTH_REQUIRED", "REMOTE_MCP_AUTH_REJECTED", "REMOTE_MCP_INSUFFICIENT_SCOPE"].includes(code)) {
      assertCodexBootstrap(response.result.tools, false);
    } else {
      const expectedCode = code === "PRIVATE_VAULT_FAILED" ? "TRELIO_CODEX_MCP_FAILED" : code;
      const expectedReason = code === "PRIVATE_VAULT_FAILED" ? "UNKNOWN" : code;
      assert.equal(response.error.message, `${expectedCode} (stage=tools_list reason=${expectedReason})`);
      assert.deepEqual(response.error.data, { stage: "tools_list", reason: expectedReason });
    }
    assert.doesNotMatch(JSON.stringify(response), /private error prose/u);
  }
  for (const reserved of ["trelio_connect", "trelio_retry_catalog", "trelio_read", "trelio_call_tool", "get_fippo_guide"]) {
    const handler = createCodexMcpHandler({ connect: () => ({ listTools: async () => [{ name: reserved }] }) });
    await handler(frame("initialize"), { clientInfo });
    assert.equal((await handler(frame("tools/list"))).error.message,
      "TRELIO_CODEX_CATALOG_CONFLICT (stage=tools_list reason=TRELIO_CODEX_CATALOG_CONFLICT)");
  }
  const controller = new AbortController();
  const handler = createCodexMcpHandler({ connect: () => ({ listTools: async () => {
    controller.abort(new RemoteMcpHostError("REMOTE_MCP_TIMEOUT", "caller cancellation"));
    throw controller.signal.reason;
  } }) });
  await handler(frame("initialize"), { clientInfo });
  assert.equal((await handler(frame("tools/list"), { signal: controller.signal })).error.message,
    "REMOTE_MCP_TIMEOUT (stage=tools_list reason=REMOTE_MCP_TIMEOUT)");
});

test("Codex stdio startup exposes the closed Keychain stage and reason in its loggable message", async () => {
  const privateDetail = "fixture-token /private/credential.json";
  const input = new PassThrough(), output = new PassThrough();
  const connection = createHarnessConnection({ nativeClient: "codex",
    httpJson: async () => ({ body: { issuer: "https://trelio.ru", scopes_supported: ["mcp:read"] } }),
    vault: { read: async () => {
      throw new MacosKeychainHelperError(privateDetail, "MACOS_KEYCHAIN_TIMEOUT", { cause: new Error(privateDetail) });
    } },
    httpRequest: () => assert.fail("credential failure must stop before sending credentials to MCP"),
    connectOAuth: () => assert.fail("startup must not start OAuth"),
  });
  const host = runCodexMcpStdioHost({ profile: "remote", connect: () => connection, inputStream: input, outputStream: output,
    environment: {}, preservePlugin: () => null, startupTrace() {}, diagnosticReporter: { record() {}, close() {} } });
  const request = async (id, method, params) => {
    const response = once(output, "data");
    input.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return JSON.parse(String((await response)[0]));
  };
  try {
    assert.ok((await request(1, "initialize", { clientInfo })).result);
    const reply = await request(2, "tools/list");
    assert.deepEqual(reply.error, {
      code: -32000, message: "TRELIO_CODEX_MCP_FAILED (stage=credential_store reason=MACOS_KEYCHAIN_TIMEOUT)",
      data: { stage: "credential_store", reason: "MACOS_KEYCHAIN_TIMEOUT" },
    });
    assert.doesNotMatch(JSON.stringify(reply), /fixture-token|credential\.json/u);
  } finally {
    input.end();
    await host;
  }
});

test("Keychain preparation timeouts keep Codex recovery available without opening OAuth", async () => {
  for (const reason of ["MACOS_KEYCHAIN_PREPARATION_TIMEOUT", "MACOS_KEYCHAIN_COMPILATION_TIMEOUT"]) {
    const privateDetail = "fixture-token /private/credential.json";
    const dispatched = [];
    let blocked = true;
    const connection = createHarnessConnection({ nativeClient: "codex",
      httpJson: async () => ({ body: { issuer: "https://trelio.ru", scopes_supported: ["mcp:read"] } }),
      vault: { read: async () => {
        if (blocked) throw new MacosKeychainHelperError(privateDetail, reason);
        return { accessToken: "fixture-token", expiresAt: Date.now() + 60_000 };
      } },
      connectOAuth: () => assert.fail("a blocked vault must not open browser OAuth"),
      httpRequest: async ({ payload }) => {
        dispatched.push(payload.method);
        return { sessionId: "synthetic", message: { jsonrpc: "2.0", id: payload.id,
          result: payload.method === "initialize" ? { protocolVersion: "2025-03-26" }
            : { tools: [{ name: "list_companies" }] } } };
      },
    });
    const handler = createCodexMcpHandler({ connect: () => connection });
    assert.ok((await handler(frame("initialize"), { clientInfo })).result);
    const listing = await handler(frame("tools/list"));
    assertCodexBootstrap(listing.result.tools);
    assert.match(listing.result.tools[0].description, new RegExp(reason, "u"));
    assert.equal(listing.result._meta["trelio/catalogReason"], reason);
    assert.equal(listing.result._meta["trelio/catalogTiming"].stage, "keychain_preparation");
    const connect = await handler(frame("tools/call", { name: "trelio_connect" }));
    assert.equal(connect.result.isError, true);
    assert.equal(readResult(connect).code, reason);
    assert.equal(readResult(connect).stage, "keychain_preparation");
    const retry = () => handler(frame("tools/call", { name: "trelio_retry_catalog" }));
    const failed = await retry();
    assert.equal(readResult(failed).reason, reason);
    assert.equal(readResult(failed).code, "TRELIO_CODEX_CATALOG_UNAVAILABLE");
    assert.doesNotMatch(JSON.stringify([listing, connect, failed]), /fixture-token|credential\.json/u);
    assert.deepEqual(dispatched, []);

    blocked = false;
    assert.equal(readResult(await retry()).catalogStatus, "ready");
    assert.deepEqual(dispatched, ["initialize", "notifications/initialized", "tools/list"]);
  }
});

test("Codex first sign-in joins the same cold Keychain build after its initial catalogue expires", {
  skip: process.platform !== "darwin",
  timeout: 60_000,
}, async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const cacheDirectory = await mkdtemp(path.join(await realpath(os.tmpdir()), "trelio-codex-keychain-build-"));
  const compilerStarted = Promise.withResolvers(), completeBuild = Promise.withResolvers();
  const catalogueWaiting = Promise.withResolvers(), connectWaiting = Promise.withResolvers();
  let compiles = 0, waits = 0, keychainReads = 0, oauthStarts = 0, saved = null;
  const prepare = createMacosBridgeKeychainPreparation({ cacheDirectory, compile: async (_source, output) => {
    compiles++;
    compilerStarted.resolve();
    await completeBuild.promise;
    await writeFile(output, "fixture executable");
  } });
  const vault = createRemoteMcpOAuthVault({
    platform: "darwin", credentialFile: path.join(cacheDirectory, "credential.json"), nativeClient: "codex",
    keychain: {
      read: async (_service, _account, { signal, sharePreparation, onStage }) => {
        assert.equal(sharePreparation, true);
        onStage?.("keychain_preparation");
        const executable = prepare(signal);
        if (++waits === 2) catalogueWaiting.resolve();
        if (waits === 3) connectWaiting.resolve();
        await executable;
        keychainReads++;
        return saved;
      },
      write: async (_service, _account, serialized) => { saved = serialized; },
    },
  });
  const handler = createCodexUnifiedMcpHandler({ local: async () => null,
    connect: (_caps, recovery) => createHarnessConnection({
      nativeClient: "codex", ...recovery, vault,
      httpJson: async () => ({ body: { issuer: "https://fippo.to", scopes_supported: ["mcp:read"] } }),
      connectOAuth: async () => {
        oauthStarts++;
        return { issuer: "https://fippo.to", clientId: "trelio_agent_workspaces_v1",
          accessToken: "fixture-grant", expiresAt: Date.now() + 60_000 };
      },
      httpRequest: async ({ payload }) => retryFixtureResult(payload, "fixture-session",
        payload.method === "initialize" ? { protocolVersion: "2025-03-26" }
          : payload.method === "tools/list" ? { tools: [{ name: "list_companies" }] } : {}),
    }),
  });
  const requests = [];
  try {
    const probe = new AbortController();
    requests.push(handler(frame("initialize"), { clientInfo, signal: probe.signal }));
    await compilerStarted.promise;
    // The short initialize probe exits while the one compiler still owns its
    // claim. It cannot reach the credential store after losing its signal.
    probe.abort();
    assert.ok((await requests[0]).result);

    requests.push(handler(frame("tools/list")));
    await catalogueWaiting.promise;
    t.mock.timers.tick(45_000);
    const listing = await requests[1];
    assert.equal(listing.result._meta["trelio/catalogReason"], "TRELIO_CODEX_CATALOG_TIMEOUT");
    assert.equal(listing.result._meta["trelio/catalogTiming"].stage, "keychain_preparation");
    assert.ok(listing.result.tools.some(tool => tool.name === "trelio_connect"));

    requests.push(handler(frame("tools/call", { name: "trelio_connect" })));
    await connectWaiting.promise;
    assert.equal(compiles, 1);
    assert.equal(keychainReads, 0);
    assert.equal(oauthStarts, 0);

    completeBuild.resolve();
    assert.equal(readResult(await requests[2]).connected, true);
    assert.equal(compiles, 1);
    assert.equal(oauthStarts, 1);
    assert.ok((await handler(frame("tools/list"))).result.tools.some(tool => tool.name === "list_companies"));
  } finally {
    completeBuild.resolve();
    await Promise.allSettled(requests);
    await handler.close();
    await rm(cacheDirectory, { recursive: true, force: true });
  }
});

test("Codex startup projects unknown stages and reasons without changing other desktop clients", async () => {
  const privateDetail = "PRIVATE_ERROR_FROM_UPSTREAM";
  const options = { connect: () => ({
    listTools: async (_signal, { onStage }) => {
      onStage(privateDetail);
      throw new RemoteMcpHostError(privateDetail, "fixture external diagnostic");
    },
  }) };
  const codex = createCodexMcpHandler(options);
  await codex(frame("initialize"), { clientInfo });
  const reply = await codex(frame("tools/list"));
  assert.deepEqual(reply.error, {
    code: -32000, message: "TRELIO_CODEX_MCP_FAILED (stage=tools_list reason=UNKNOWN)",
    data: { stage: "tools_list", reason: "UNKNOWN" },
  });
  const other = createDesktopOAuthMcpHandler("claude-code", options);
  await other(frame("initialize"), { clientInfo });
  assert.deepEqual((await other(frame("tools/list"))).error, { code: -32000, message: privateDetail });
});

test("catalogue startup is bounded and late readers cannot restore stale dispatch", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let release, observedSignal, reads = 0;
  const started = Promise.withResolvers();
  const handler = createCodexMcpHandler({ connect: () => ({ listTools: async (signal, { onStage }) => {
    reads++;
    if (reads === 1) {
      observedSignal = signal;
      onStage("catalog_body");
      started.resolve();
      return await new Promise(resolve => { release = resolve; });
    }
    return [{ name: "current_tool" }];
  }, call: () => assert.fail("late catalogue must not authorise removed tool") }) });
  await handler(frame("initialize"), { clientInfo });
  const listing = handler(frame("tools/list"));
  await started.promise;
  t.mock.timers.tick(44_999);
  assert.equal(observedSignal.aborted, false, "a viable transfer gets the complete catalogue budget");
  t.mock.timers.tick(1);
  const failed = await listing;
  assert.equal(failed.result._meta["trelio/catalogReason"], "TRELIO_CODEX_CATALOG_TIMEOUT");
  assert.equal(failed.result._meta["trelio/catalogTiming"].stage, "catalog_body");
  assert.equal(failed.result._meta["trelio/catalogTiming"].timeoutMs, 45_000);
  assert.match(failed.result.tools[0].description, /catalog_body/u);
  assert.equal(observedSignal.aborted, true);
  const notifications = [];
  const recovered = await handler(frame("tools/call", { name: "trelio_retry_catalog", arguments: {} }),
    { notifyClient: notification => notifications.push(notification) });
  assert.equal(readResult(recovered).catalogStatus, "ready");
  assert.deepEqual(notifications.map(row => row.method), ["notifications/tools/list_changed"]);
  release([{ name: "stale_tool" }]);
  await new Promise(resolve => setImmediate(resolve));
  const stale = await handler(frame("tools/call", { name: "stale_tool", arguments: {} }));
  assert.equal(readResult(stale).code, "TRELIO_CODEX_TOOL_UNAVAILABLE");
  assert.equal(reads, 2);
});

test("stable Codex read uses a fresh exact definition and the normal guarded dispatch", async () => {
  const lookups = [], calls = [], observations = [];
  const metadata = meta("gpt-6.1-sol", "high");
  const nativeInput = { companySlug: "fixture", projectSlug: "tasks", taskNumber: 7 };
  const returned = { isError: true, content: [], structuredContent: {
    code: "MCP_LOCAL_CONTEXT_REQUIRED", providerSelection: { provider: "local_company_context" },
  } };
  const definition = {
    name: "get_task",
    inputSchema: { type: "object", properties: { taskNumber: {}, runtimeSessionProof: {}, knownInstructionLayerKeys: {} } },
    annotations: { readOnlyHint: true, destructiveHint: false },
    _meta: { "trelio/readRecovery": 1 },
  };
  let exactDefinitions = [definition];
  const handler = createCodexMcpHandler({
    connect: () => ({
      listTools: async (_signal, { toolNames, readRecovery }) => {
        lookups.push({ toolNames, readRecovery });
        if (!toolNames) throw new RemoteMcpHostError("TRELIO_CODEX_CATALOG_TIMEOUT", "fixture private detail");
        return exactDefinitions;
      },
      call: async (name, input) => { calls.push([name, input]); return returned; },
    }),
    prepare: async (input) => {
      observations.push(input);
      return { ...input.input, runtimeSessionProof: "fixture-signed" };
    },
  });
  await handler(frame("initialize"), { clientInfo });
  const listing = await handler(frame("tools/list"));
  const stable = listing.result.tools.find(tool => tool.name === "trelio_read");
  assert.match("new_registered_read", new RegExp(stable.inputSchema.properties.name.pattern, "u"));
  assert.equal(stable.inputSchema.properties.name.enum, undefined);
  assert.ok(Buffer.byteLength(JSON.stringify(stable)) <= 1000, "stable schema remains compact");
  const recover = args => handler(frame("tools/call", { name: "trelio_read", arguments: args, _meta: metadata }), { clientInfo });

  const schema = readResult(await recover({ name: "get_task" }));
  assert.deepEqual(schema.tool, { name: "get_task", inputSchema: { type: "object", properties: { taskNumber: {} } } });
  assert.deepEqual(calls, []);
  assert.deepEqual(observations, []);
  assert.deepEqual((await recover({
    name: "get_task", arguments: { ...nativeInput, runtimeSessionProof: "forged", knownInstructionLayerKeys: ["forged"] },
  })).result, returned);
  assert.deepEqual(lookups, [{ toolNames: undefined, readRecovery: undefined },
    { toolNames: ["get_task"], readRecovery: true }, { toolNames: ["get_task"], readRecovery: true }]);
  assert.deepEqual(calls, [["get_task", { ...nativeInput, runtimeSessionProof: "fixture-signed" }]]);
  assert.equal(observations[0].metadata, metadata);
  assert.equal(observations[0].toolName, "mcp__trelio__get_task");
  assert.deepEqual(observations[0].input, nativeInput);

  for (const invalid of [{ name: "trelio_read", arguments: {} }, { name: "get_*" }, { name: "get_task", arguments: [] },
    { name: "get_task", arguments: {}, extra: true }]) {
    assert.equal(readResult(await recover(invalid)).code, "TRELIO_CODEX_INPUT_INVALID");
  }
  assert.equal(lookups.length, 3, "rejected envelopes do not read any catalogue");
  for (const denied of [[], [definition, definition], [{ ...definition, annotations: {} }],
    [{ ...definition, _meta: undefined }],
    [{ ...definition, _meta: { ...definition._meta, ui: { visibility: ["app"] } } }]]) {
    exactDefinitions = denied;
    assert.equal(readResult(await recover({ name: "get_task", arguments: nativeInput })).code,
      "TRELIO_CODEX_TOOL_UNAVAILABLE");
  }
  exactDefinitions = [{ ...definition, name: "update_task_status", annotations: { readOnlyHint: false } }];
  assert.equal(readResult(await recover({ name: "update_task_status", arguments: {} })).code,
    "TRELIO_CODEX_TOOL_UNAVAILABLE");
  exactDefinitions = [{ ...definition, name: "request_user_approval", _meta: undefined }];
  assert.equal(readResult(await recover({ name: "request_user_approval", arguments: {} })).code,
    "TRELIO_CODEX_TOOL_UNAVAILABLE");
  assert.equal(calls.length, 1, "missing scope, ambiguous definitions and App-only tools fail before dispatch");
  assert.equal(observations.length, 1);

  exactDefinitions = [{ ...definition, name: "get_registry" }];
  const registryInput = { companySlug: "fixture", registrySlug: "people" };
  assert.deepEqual((await recover({ name: "get_registry", arguments: registryInput })).result, returned);
  assert.deepEqual(calls.at(-1), ["get_registry", { ...registryInput, runtimeSessionProof: "fixture-signed" }]);
  assert.equal(observations.at(-1).toolName, "mcp__trelio__get_registry");
});

test("Codex uses one 140-second budget for exact native search and its recovery read", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tools = ["search", "list_projects"].map(name => ({
    name, inputSchema: { type: "object" },
    annotations: { readOnlyHint: true, destructiveHint: false },
    _meta: { "trelio/readRecovery": 1 },
  }));
  let started;
  const handler = createCodexMcpHandler({ connect: () => ({
    listTools: async (_signal, { toolNames } = {}) => toolNames ? tools.filter(tool => toolNames.includes(tool.name)) : tools,
    call: async (name, _input, signal) => {
      started.resolve({ name, signal });
      return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    },
  }), prepare: async ({ input }) => input });
  await handler(frame("initialize"), { clientInfo });
  await handler(frame("tools/list"), { clientInfo });

  for (const [params, expectedTool, budget] of [
    [{ name: "search", arguments: { queries: ["fixture"] } }, "search", 140_000],
    [{ name: "trelio_read", arguments: { name: "search", arguments: { queries: ["fixture"] } } }, "search", 140_000],
    [{ name: "list_projects", arguments: { nativeTool: "search" } }, "list_projects", 60_000],
  ]) {
    started = Promise.withResolvers();
    const pending = handler(frame("tools/call", params), { clientInfo });
    const { name, signal } = await started.promise;
    assert.equal(name, expectedTool);
    t.mock.timers.tick(budget - 1);
    assert.equal(signal.aborted, false);
    t.mock.timers.tick(1);
    const result = readResult(await pending);
    assert.equal(result.code, "TRELIO_CALL_TIMEOUT");
    if (expectedTool === "search") assert.match(result.message, /140 секунд/u);
    assert.equal(signal.aborted, true);
  }
});

test("Codex native skill reads report a read deadline for direct and recovery calls", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tools = ["list_agent_skills", "get_agent_skill"].map(name => ({
    name, inputSchema: { type: "object" },
    annotations: { readOnlyHint: true, destructiveHint: false },
    _meta: { "trelio/readRecovery": 1 },
  }));
  let started;
  const handler = createCodexMcpHandler({ connect: () => ({
    listTools: async (_signal, { toolNames } = {}) => toolNames ? tools.filter(tool => toolNames.includes(tool.name)) : tools,
    call: async (name, _input, signal) => {
      started.resolve({ name, signal });
      return new Promise(() => {});
    },
  }), prepare: async ({ input }) => input });
  await handler(frame("initialize"), { clientInfo });
  await handler(frame("tools/list"), { clientInfo });

  for (const [params, expectedTool] of [
    [{ name: "list_agent_skills", arguments: { companySlug: "fixture" } }, "list_agent_skills"],
    [{ name: "trelio_read", arguments: { name: "get_agent_skill", arguments: { companySlug: "fixture", skillId: "demo" } } }, "get_agent_skill"],
  ]) {
    started = Promise.withResolvers();
    const pending = handler(frame("tools/call", params), { clientInfo });
    const { name, signal } = await started.promise;
    assert.equal(name, expectedTool);
    t.mock.timers.tick(60_000);
    const response = await pending;
    assert.equal(response.result.isError, true);
    assert.equal(signal.aborted, true);
    assert.deepEqual(readResult(response), {
      code: "TRELIO_CALL_TIMEOUT",
      message: "Fippo не завершил чтение навыков за 60 секунд.",
      details: { timeoutMs: 60_000, automaticRetry: false },
    });
  }
});

test("CAPTCHA approval has one 60-second deadline and requests handoff of the original tab", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const preparationStarted = Promise.withResolvers();
  const finishPreparation = Promise.withResolvers();
  const dispatched = Promise.withResolvers();
  const lateResponse = Promise.withResolvers();
  const otherDispatched = Promise.withResolvers();
  const deadlineTool = "request_user_approval";
  const calls = [];
  const handler = createCodexMcpHandler({ connect: () => ({
    listTools: async () => [deadlineTool, "list_projects"].map(name => ({
      name, inputSchema: { type: "object" },
    })),
    call: async (name, _input, signal) => {
      calls.push(name);
      if (name === "list_projects") {
        otherDispatched.resolve(signal);
        return new Promise(() => {});
      }
      dispatched.resolve(signal);
      // A stuck dependency need not honor abort for Codex to get a result.
      return lateResponse.promise;
    },
  }), prepare: async ({ toolName, input }) => {
    if (toolName.endsWith(`__${deadlineTool}`)) {
      preparationStarted.resolve();
      await finishPreparation.promise;
    }
    return input;
  } });
  await handler(frame("initialize"), { clientInfo });
  await handler(frame("tools/list"), { clientInfo });

  const pending = handler(frame("tools/call", { name: deadlineTool }), { clientInfo });
  await preparationStarted.promise;
  t.mock.timers.tick(5_000);
  finishPreparation.resolve();
  const signal = await dispatched.promise;
  // The clock starts before preparation and never restarts at HTTP dispatch.
  t.mock.timers.tick(54_999);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);

  const response = await pending;
  assert.equal(response.result.isError, true);
  assert.equal(signal.aborted, true);
  const error = readResult(response);
  assert.equal(error.code, "TRELIO_CALL_TIMEOUT");
  assert.deepEqual(error.details, { timeoutMs: 60_000, automaticRetry: false });
  assert.match(error.message, /той же вкладкой для ручного прохождения CAPTCHA/u);
  assert.match(error.message, /Не повторяйте запрос/u);

  lateResponse.resolve({ content: [] });
  const otherCall = handler(frame("tools/call", {
    name: "list_projects", arguments: { nativeTool: deadlineTool },
  }), { clientInfo });
  const otherSignal = await otherDispatched.promise;
  t.mock.timers.tick(59_999);
  assert.equal(otherSignal.aborted, false);
  t.mock.timers.tick(1);
  const otherError = readResult(await otherCall);
  assert.equal(otherError.code, "TRELIO_CALL_TIMEOUT");
  assert.doesNotMatch(otherError.message, /CAPTCHA/u);
  assert.deepEqual(calls, [deadlineTool, "list_projects"], "neither the late result nor a lookalike input retries approval");
});

test("explicit catalogue recovery and its subsequent live list each get the full catalogue budget", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const phases = [Promise.withResolvers(), Promise.withResolvers()];
  let reads = 0, observedSignal;
  const handler = createCodexMcpHandler({ connect: () => ({
    listTools: async (signal, { onStage }) => {
      if (reads++ === 0) throw new RemoteMcpHostError("REMOTE_MCP_HTTP_ERROR", "fixture");
      observedSignal = signal;
      onStage("catalog_headers");
      return await phases[reads - 2].promise;
    },
  }) });
  await handler(frame("initialize"), { clientInfo });
  await handler(frame("tools/list"));
  const retry = handler(frame("tools/call", { name: "trelio_retry_catalog", arguments: {} }));
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(30_000);
  assert.equal(observedSignal.aborted, false);
  phases[0].resolve([{ name: "get_task" }]);
  const result = readResult(await retry);
  assert.equal(result.catalogTiming.stage, "catalog_headers");
  assert.equal(result.catalogTiming.timeoutMs, 45_000);
  assert.equal(result.catalogEvidence.readTools.get_task, true);

  const relist = handler(frame("tools/list"));
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(30_000);
  assert.equal(observedSignal.aborted, false);
  phases[1].resolve([{ name: "list_companies" }]);
  assert.deepEqual((await relist).result.tools.map(tool => tool.name), ["list_companies", "trelio_connect", "trelio_read", "trelio_call_tool", "get_fippo_guide"]);
  assert.equal(reads, 3, "the following list receives fresh server ACL metadata");
});

test("an older concurrent catalogue result cannot replace or clear the latest dispatch map", async () => {
  for (const fails of [false, true]) {
    const first = Promise.withResolvers(), started = Promise.withResolvers();
    let reads = 0;
    const called = [];
    const handler = createCodexMcpHandler({ connect: () => ({
      listTools: async () => {
        if (++reads === 1) { started.resolve(); return await first.promise; }
        return [{ name: "current_tool" }];
      },
      call: async name => { called.push(name); return { content: [] }; },
    }), prepare: async ({ input }) => input });
    await handler(frame("initialize"), { clientInfo });
    const older = handler(frame("tools/list"));
    await started.promise;
    await handler(frame("tools/list"));
    if (fails) first.reject(new RemoteMcpHostError("REMOTE_MCP_HTTP_ERROR", "old failure"));
    else first.resolve([{ name: "stale_tool" }]);
    await older;
    assert.equal(readResult(await handler(frame("tools/call", { name: "stale_tool" }))).code,
      "TRELIO_CODEX_TOOL_UNAVAILABLE");
    assert.equal((await handler(frame("tools/call", { name: "current_tool" }))).result.isError, undefined);
    assert.deepEqual(called, ["current_tool"]);
    assert.equal(reads, 2, "old failure cannot erase the completed newer read");
  }
});

test("failed refresh invalidates cached tools while a dispatched mutation is never retried", async () => {
  let unavailable = false, reads = 0, dispatched = 0, prepared = 0;
  const handler = createCodexMcpHandler({ connect: () => ({ listTools: async () => {
    reads++;
    if (unavailable) throw new RemoteMcpHostError("REMOTE_MCP_HTTP_ERROR", "private upstream cause");
    return [{ name: "update_task_title", outputSchema: { type: "object", required: ["updated"] } }];
  }, call: async () => { dispatched++; throw new RemoteMcpHostError("REMOTE_MCP_HTTP_ERROR", "request outcome unknown"); } }),
  prepare: async ({ input }) => { prepared++; return input; } });
  await handler(frame("initialize"), { clientInfo });
  await handler(frame("tools/list"));
  const mutation = frame("tools/call", { name: "update_task_title", arguments: {} });
  const unknown = await handler(mutation);
  assert.equal(readResult(unknown).code, "REMOTE_MCP_HTTP_ERROR");
  assert.equal(readResult(unknown).catalogStatus, undefined, "dispatch failure is never a catalogue failure");
  assert.equal(dispatched, 1);
  unavailable = true;
  await handler(frame("tools/list"));
  const observations = [];
  const blocked = await handler(mutation, {
    recordDiagnostic: (name, _args, code) => observations.push([name, code]),
  });
  assert.equal(readResult(blocked).code, "TRELIO_CODEX_CATALOG_UNAVAILABLE");
  assert.equal(blocked.result.structuredContent, undefined, "cached success-only output schema stays valid");
  assert.deepEqual(observations, [["update_task_title", "TRELIO_CODEX_CATALOG_UNAVAILABLE"]],
    "the reporter receives the typed host failure even when the wire result must omit its structured code");
  assert.equal(prepared, 1);
  assert.equal(dispatched, 1);
  assert.equal(reads, 3, "failed refresh cannot leave the old dispatch map active");
});

test("real Codex stdio survives HTTP 503 catalogue failure and reloads without OAuth or work replay", { timeout: 60_000 }, async () => {
  let unavailable = true, catalogReads = 0, businessCalls = 0;
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks));
    if (payload.method === "tools/list") {
      catalogReads++;
      assert.equal(request.headers["accept-encoding"], "gzip");
      if (unavailable) { response.writeHead(503); response.end("private backend diagnostic"); return; }
      const tool = { name: "list_companies", inputSchema: { type: "object", properties: {} } };
      if (payload.params?._meta) {
        assert.deepEqual(payload.params._meta, { "trelio/toolNames": ["list_companies"], "trelio/readRecovery": 1 });
        tool.annotations = { readOnlyHint: true, destructiveHint: false };
        tool._meta = { "trelio/readRecovery": 1 };
      }
      const data = JSON.stringify({ jsonrpc: "2.0", id: payload.id, result: { tools: [tool] } });
      response.writeHead(200, { "content-type": "text/event-stream", "content-encoding": "gzip", "mcp-session-id": "fixture-session" });
      response.end(gzipSync(`event: message\ndata: ${data}\n\n`));
      return;
    }
    assert.equal(request.headers["accept-encoding"], undefined, "encoding opt-in covers only the finite catalogue");
    if (payload.method === "tools/call") businessCalls++;
    response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "fixture-session" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: payload.id ?? null,
      result: payload.method === "initialize" ? { protocolVersion: "2025-03-26" }
        : { tools: [{ name: "list_companies", inputSchema: { type: "object", properties: {} } }] } }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const input = new PassThrough(), output = new PassThrough();
  let sequence = 0, buffer = "";
  const pending = new Map(), notifications = [];
  output.on("data", bytes => {
    buffer += bytes.toString();
    for (;;) {
      const end = buffer.indexOf("\n"); if (end < 0) break;
      const row = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
      if (row.id === undefined) notifications.push(row);
      else { pending.get(row.id)?.(row); pending.delete(row.id); }
    }
  });
  const request = (method, params = {}) => new Promise(resolve => {
    const id = ++sequence; pending.set(id, resolve);
    input.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  const connection = createHarnessConnection({ nativeClient: "codex",
    httpJson: async () => ({ body: { issuer: "https://trelio.ru", scopes_supported: ["mcp:read"] } }),
    vault: { read: async () => ({ accessToken: "synthetic-token", expiresAt: Date.now() + 60_000 }),
      write: () => assert.fail("catalogue retry must not replace credentials") },
    connectOAuth: () => assert.fail("catalogue retry must not open OAuth"),
    httpRequest: (args, options) => remoteMcpHttpRequest(args, { ...options, resolveEndpoint: async () => ({
      endpoint: new URL(`http://mcp.test:${server.address().port}/mcp`), address: "127.0.0.1", family: 4,
    }) }),
  });
  const running = runCodexMcpStdioHost({ profile: "remote", connect: () => connection,
    inputStream: input, outputStream: output, environment: {}, preservePlugin: () => null,
    startupTrace() {}, diagnosticReporter: { record() {}, close() {} } });
  try {
    assert.ok((await request("initialize", { clientInfo, protocolVersion: "2025-03-26" })).result);
    const initial = await request("tools/list");
    assertCodexBootstrap(initial.result.tools);
    const retry = () => request("tools/call", { name: "trelio_retry_catalog", arguments: {} });
    assert.equal(readResult(await retry()).reason, "REMOTE_MCP_HTTP_ERROR");
    assert.equal(notifications.length, 0);
    unavailable = false;
    const recovered = readResult(await retry());
    assert.equal(recovered.catalogStatus, "ready");
    assert.equal(recovered.catalogTiming.stage, "catalog_validation");
    assert.deepEqual(recovered.catalogEvidence, {
      nativeToolCount: 1,
      readTools: { list_companies: true, get_agent_instructions: false, get_task: false, list_my_tasks: false, list_project_tasks: false },
      listChangedNotification: "sent",
      clientToolExposure: "not_checked",
    });
    assert.deepEqual(notifications.map(row => row.method), ["notifications/tools/list_changed"]);
    const exact = readResult(await request("tools/call", { name: "trelio_read", arguments: { name: "list_companies" } }));
    assert.deepEqual(exact.tool, { name: "list_companies", inputSchema: { type: "object", properties: {} } });
    const fresh = await request("tools/list");
    assert.deepEqual(fresh.result.tools.map(tool => tool.name), ["list_companies", "trelio_connect", "trelio_read", "trelio_call_tool", "get_fippo_guide"]);
    assert.equal(fresh.result._meta, undefined, "healthy catalogue has no failure diagnostics");
    assert.equal(catalogReads, 5);
    assert.equal(businessCalls, 0);
    assert.doesNotMatch(JSON.stringify([initial, fresh, notifications]), /private backend diagnostic|synthetic-token/u);
  } finally {
    input.end();
    await running;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test("catalogue gzip preserves JSON responses and enforces the decoded byte limit", async () => {
  const diagnosticTool = { name: "list_companies", inputSchema: { type: "object", properties: {} } };
  const valid = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 7, result: { tools: [diagnosticTool] } }));
  const oversized = gzipSync(Buffer.alloc(4 * 1024 * 1024 + 1));
  let responseBody = valid, encoding = "identity";
  const encodings = [];
  const server = http.createServer((request, response) => {
    encodings.push(request.headers["accept-encoding"]);
    request.resume();
    response.writeHead(200, { "content-type": "application/json", "content-encoding": encoding });
    response.end(responseBody);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const phases = [];
  const read = (method = "tools/list") => remoteMcpHttpRequest({
    config: { endpoint: "https://trelio.ru/mcp", protocolVersion: "2025-03-26", authentication: { type: "oauth2_pkce" } },
    credential: "synthetic-token", payload: { jsonrpc: "2.0", id: 7, method },
  }, {
    acceptCatalogGzip: true, onCatalogPhase: phase => phases.push(phase),
    resolveEndpoint: async () => ({ endpoint: new URL(`http://mcp.test:${server.address().port}/mcp`),
      address: "127.0.0.1", family: 4 }),
  });
  try {
    const plain = await read();
    assert.deepEqual(plain.message.result.tools, [diagnosticTool]);
    assert.deepEqual(phases, ["catalog_first_byte", "catalog_body", "catalog_decode"]);

    encoding = "gzip";
    responseBody = gzipSync(valid);
    assert.deepEqual(await read(), plain);
    responseBody = oversized;
    await assert.rejects(read(), { code: "REMOTE_MCP_RESPONSE_TOO_LARGE" });
    responseBody = gzipSync(valid).subarray(0, -4);
    await assert.rejects(read(), { code: "REMOTE_MCP_INVALID_RESPONSE" });
    encoding = "br";
    await assert.rejects(read(), { code: "REMOTE_MCP_INVALID_RESPONSE" });

    encoding = "identity";
    responseBody = valid;
    await read("tools/call");
    assert.deepEqual(encodings, ["gzip", "gzip", "gzip", "gzip", "gzip", undefined]);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test("Codex returns a manual OAuth link through ordinary tool text without premature connection or App capabilities", async () => {
  let ready = false, catalogReads = 0, notifications = 0, closes = 0;
  const pending = { connected: false, status: "awaiting_authorization",
    authorizationUrl: "https://trelio.ru/oauth/authorize?state=synthetic-state&code_challenge=synthetic-challenge",
    expiresAt: "2026-11-16T10:00:00.000Z", browser: { stage: "shell_execute", nativeCode: 5 } };
  const handler = createCodexMcpHandler({ connect: () => ({
    connect: async () => ready ? { connected: true } : pending,
    listTools: async () => { catalogReads++; return []; },
    close: async () => { closes++; },
  }) });
  await handler(frame("initialize"), { clientInfo, clientCapabilities: {} });
  const call = () => handler(frame("tools/call", { name: "trelio_connect", arguments: {} }),
    { clientInfo, notifyClient: async () => { notifications++; } });
  const first = await call();
  assert.equal(first.result.isError, undefined);
  assert.deepEqual(JSON.parse(first.result.content[0].text), pending);
  assert.equal(catalogReads, 0); assert.equal(notifications, 0);
  ready = true;
  assert.equal(JSON.parse((await call()).result.content[0].text).connected, true);
  assert.equal(catalogReads, 1); assert.equal(notifications, 1);
  await handler.close(); assert.equal(closes, 1);
});

test("Codex preserves typed OAuth causes while discarding arbitrary process messages", async () => {
  const failures = [
    new RemoteMcpOAuthError("REMOTE_MCP_OAUTH_TIMEOUT", "Время входа истекло (10 минут). Начните новую попытку подключения.", { stage: "spawn", causeCode: "ENOENT" }),
    new RemoteMcpOAuthError("REMOTE_MCP_OAUTH_REJECTED", "OAuth-подключение отклонено."),
    new Error("private callback code=synthetic-secret"),
  ];
  const handler = createCodexMcpHandler({ connect: () => ({ connect: async () => { throw failures.shift(); } }) });
  await handler(frame("initialize"), { clientInfo });
  const call = async () => (await handler(frame("tools/call", { name: "trelio_connect" }), { clientInfo })).result;
  const timeout = await call();
  assert.equal(timeout.isError, true);
  assert.match(timeout.structuredContent.message, /10 минут/u);
  assert.deepEqual(timeout.structuredContent.browser, { stage: "spawn", causeCode: "ENOENT" });
  assert.equal((await call()).structuredContent.message, "OAuth-подключение отклонено.");
  assert.doesNotMatch(JSON.stringify(await call()), /synthetic-secret/u);
});

test("Codex observes the current outer MCP frame and ignores legacy proof if its observation is absent", async () => {
  assert.equal(observeCodexMcpTurn(meta("gpt-6.1-sol", "high"), clientInfo).observation.effortLevel, "high");
  assert.equal(observeCodexMcpTurn(meta("gpt-6.1-sol", "low"), clientInfo).observation.effortLevel, "low");
  assert.equal(observeCodexMcpTurn(meta("gpt-6.1-sol", undefined), clientInfo).observation.effortLevel, null);
  assert.equal(observeCodexMcpTurn(meta("gpt-6.1-sol", "high"), { name: "claude-code" }), null);
  assert.equal(observeCodexMcpTurn({ threadId }, clientInfo), null);
  for (const metadata of [undefined, { threadId, windowId: "window-2" },
    meta("invalid model", "high", "window-3"),
    { ...meta("gpt-6.1-sol", "high"), "x-codex-turn-metadata": { model: "gpt-6.1-sol" } },
  ]) {
    assert.deepEqual(await prepareCodexMcpToolArguments({ metadata, clientInfo, toolName: "mcp__trelio__get_task",
      input: { taskNumber: 42, runtimeSessionProof: "old-hook-proof", knownInstructionLayerKeys: ["old-layer"],
        knownInstructionRevisionKey: "old-revision", knownInstructionKey: "old-skill" },
    }), { taskNumber: 42 });
  }
});

test("Codex MCP keeps current proof and Apps across context changes without refusing unseen pinned reads", async () => {
  const received = [];
  const tools = [
    { name: "get_task", _meta: { "trelio/runtimePolicy": { class: "context" } } },
    { name: "update_task_title", _meta: { "trelio/runtimePolicy": { class: "mutation" } } },
    { name: "apply_proposal", _meta: { ui: { visibility: ["app"] } } },
  ];
  const result = { content: [], structuredContent: {}, _meta: { appPayload: "private-to-app" } };
  const handler = createCodexMcpHandler({
    connect: (caps) => {
      assert.deepEqual(caps, { extensions: { "io.modelcontextprotocol/ui": {} } });
      return {
        listTools: async () => tools,
        call: async (name, args) => { received.push({ name, args }); return result; },
        readResource: async uri => ({ contents: [{ uri }] }),
      };
    },
    prepare: async ({ metadata, input }) => ({
      ...cleanNativeRuntimeToolArguments(input),
      runtimeSessionProof: observeCodexMcpTurn(metadata, clientInfo).observation.effortLevel,
    }),
  });
  await handler(frame("initialize", { protocolVersion: "2025-06-18" }),
    { clientInfo, clientCapabilities: { extensions: { "io.modelcontextprotocol/ui": {} } } });
  await handler(frame("tools/list"), { clientInfo });
  const call = (name, effort, windowId) => handler(frame("tools/call", {
    name, arguments: { runtimeSessionProof: "old-hook-proof" }, _meta: meta("gpt-6.1-sol", effort, windowId),
  }), { clientInfo });
  assert.deepEqual((await call("get_task", "high")).result, result);
  assert.deepEqual((await call("get_task", "low")).result, result);
  assert.deepEqual((await call("apply_proposal", undefined, "window-2")).result, result);
  // Pinned files read through shell/Code Mode or the independent local MCP do
  // not produce remote MCP frames. Their absence in this handler is not proof
  // of a skipped reread and must not cause a false refusal or a mutation retry.
  assert.equal((await call("update_task_title", "high", "window-2")).result, result);
  assert.deepEqual(received, [
    { name: "get_task", args: { runtimeSessionProof: "high" } },
    { name: "get_task", args: { runtimeSessionProof: "low" } },
    { name: "apply_proposal", args: {} },
    { name: "update_task_title", args: { runtimeSessionProof: "high" } },
  ]);
  assert.deepEqual((await handler(frame("resources/read", { uri: "ui://fixture" }), { clientInfo })).result,
    { contents: [{ uri: "ui://fixture" }] });
});

test("paged and standalone authority responses remain opaque to Codex transport across context changes", async () => {
  const results = {
    get_task: { content: [], structuredContent: { schemaVersion: 3,
      effectiveInstructions: { status: "incomplete", layers: [], delivery: { pageCount: 2 } } } },
    get_agent_instructions: { content: [], structuredContent: {
      instructionRevisionKey: "fixture-revision", effective: { compiledMarkdown: "Fixture rules" },
      personalProfile: { effective: { compiledMarkdown: "Fixture profile" } },
    } },
    get_agent_skill: { content: [{ type: "text", text: "Fixture skill instructions" }], structuredContent: { ready: true } },
  };
  const received = [];
  const handler = createCodexMcpHandler({
    connect: () => ({
      listTools: async () => [...Object.keys(results), "get_task_instruction_page"].map(name => ({
        name, _meta: { "trelio/runtimePolicy": { class: "context" } },
      })),
      call: async (name, args) => {
        received.push({ name, args });
        // Page responses deliberately have no effectiveInstructions.status:
        // the domain reader owns assembly/digests, not the MCP transport.
        return name === "get_task_instruction_page" ? { content: [], structuredContent: {
          schemaVersion: 3, responseKind: "instruction_page", catalogRevisionKey: "fixture-catalog",
          part: { partIndex: args.pageIndex, partCount: 2, markdown: `Fixture part ${args.pageIndex}` },
          nextPageIndex: args.pageIndex === 0 ? 1 : null,
        } } : results[name];
      },
    }),
    prepare: async ({ input }) => ({ ...input, runtimeSessionProof: "fresh-fixture-proof" }),
  });
  await handler(frame("initialize"), { clientInfo });
  const call = (name, windowId, args = {}) => handler(frame("tools/call", {
    name, arguments: args, _meta: meta("gpt-6.1-sol", "high", windowId),
  }), { clientInfo });
  await call("get_task", "window-1");
  assert.equal((await call("get_task", "window-2")).result, results.get_task);
  for (let pageIndex = 0; pageIndex < 2; pageIndex++) {
    const page = await call("get_task_instruction_page", "window-2", { pageIndex });
    assert.equal(page.result.structuredContent.part.partIndex, pageIndex);
  }
  assert.equal((await call("get_agent_skill", "window-2")).result, results.get_agent_skill);
  assert.equal((await call("get_agent_instructions", "window-3")).result, results.get_agent_instructions);
  assert.equal((await call("get_agent_skill", "window-3")).result, results.get_agent_skill);
  assert.deepEqual(received.map(({ name }) => name), ["get_task", "get_task", "get_task_instruction_page",
    "get_task_instruction_page", "get_agent_skill", "get_agent_instructions", "get_agent_skill"]);
});

test("parallel changed-window calls preserve each admission and exact backend refusal without replay", async () => {
  const received = [], prepared = [];
  // A tool with a success-only outputSchema reports errors in text; adding a
  // code/reason structured object would itself violate that real client ABI.
  const refusal = { isError: true, content: [{ type: "text", text: "TRELIO_RUNTIME_POLICY_DENIED (fixture-policy)" }],
    _meta: { appPayload: { preserved: true } } };
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const handler = createCodexMcpHandler({
    connect: () => ({
      listTools: async () => [{ name: "update_task_title",
        outputSchema: { type: "object", properties: { updated: { type: "boolean" } }, required: ["updated"] },
        _meta: { "trelio/runtimePolicy": { class: "mutation" } } }],
      call: async (_name, args) => {
        received.push(args);
        if (args.title !== "baseline") await pending;
        return refusal;
      },
    }),
    prepare: async ({ metadata, input }) => {
      const observation = observeCodexMcpTurn(metadata, clientInfo);
      prepared.push({ title: input.title, effort: observation?.observation.effortLevel });
      if (input.title === "denied") throw Object.assign(new Error("Fixture admission refusal"),
        { code: "TRELIO_RUNTIME_OBSERVATION_REQUIRED" });
      return { ...input, runtimeSessionProof: observation?.observation.effortLevel };
    },
  });
  await handler(frame("initialize"), { clientInfo });
  // Warm the catalog before parallel calls; the test exercises overlapping
  // business requests, not unrelated first-initialize catalog behavior.
  await handler(frame("tools/list"), { clientInfo });
  const call = (title, effort, windowId) => handler(frame("tools/call", {
    name: "update_task_title", _meta: meta("gpt-6.1-sol", effort, windowId),
    arguments: { title, runtimeSessionProof: "forged", knownInstructionLayerKeys: ["stale"],
      knownInstructionRevisionKey: "stale-revision", knownInstructionKey: "stale-skill" },
  }), { clientInfo });
  assert.equal((await call("baseline", "high", "window-1")).result, refusal);
  const calls = [call("left", "high", "window-2"), call("right", "low", "window-3")];
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(received.length, 3, "both concurrent requests reach their independent backend decision once");
  } finally { release(); }
  for (const response of await Promise.all(calls)) assert.equal(response.result, refusal);
  const denial = (await call("denied", "high", "window-4")).result;
  assert.equal(denial.isError, true);
  assert.equal(denial.structuredContent, undefined);
  assert.equal(JSON.parse(denial.content[0].text).code, "TRELIO_RUNTIME_OBSERVATION_REQUIRED");
  assert.deepEqual(prepared, [
    { title: "baseline", effort: "high" }, { title: "left", effort: "high" }, { title: "right", effort: "low" },
    { title: "denied", effort: "high" },
  ]);
  assert.deepEqual(received, [
    { title: "baseline", runtimeSessionProof: "high" },
    { title: "left", runtimeSessionProof: "high" }, { title: "right", runtimeSessionProof: "low" },
  ]);
});

test("new Codex diagnostics offer a real MCP read without probing anonymous HTTP or legacy hooks", async () => {
  const result = await handleToolCall("https://trelio.ru", "diagnose_trelio_installation", {
    clientKind: "codex", intent: "diagnostics", readTarget: { companySlug: "demo" },
  }, {
    codexMcpRuntime: true,
    localPrerequisiteDiagnosis: async ({ includeHookStartup }) => {
      assert.equal(includeHookStartup, false);
      return { status: "ready", node: { status: "ready" }, git: { status: "ready" },
        plugin: { status: "not_applicable", hooks: { status: "not_applicable" } }, connection: { status: "ready" } };
    },
    codexHookSettingsRead: () => assert.fail("new route does not inspect trust"),
    codexRoutingPlan: () => assert.fail("new route does not plan legacy config edits"),
    publicServiceDiagnosis: () => assert.fail("the available Codex diagnostic route does not need an anonymous probe"),
    folderDiagnosticPrepare: async () => ({ status: "ready" }),
  });
  const report = result.structuredContent ?? JSON.parse(result.content[0].text);
  assert.equal(report.liveVerification.read.namespace, "mcp__trelio_runtime");
  assert.equal(report.liveVerification.read.invocation, "direct_or_code_mode");
  assert.deepEqual(report.liveVerification.read.nextCall, {
    toolName: "get_agent_instructions", arguments: { companySlug: "demo" },
  });
  assert.equal(report.liveVerification.connectionRecovery.state, "verify_current_client_tools");
  assert.equal(report.publicService, undefined);
  assert.match(report.liveVerification.read.instructions, /Code Mode/u);
  assert.equal(report.clientInspection.toolExposure.invocation, "direct_or_code_mode");
  assert.deepEqual(report.clientInspection.toolExposure.checks, ["tool_available_on_current_route", "safe_read_result"]);
  const recovery = report.clientInspection.mcpRecovery;
  assert.match(recovery.evidence.instructions, /direct и Code Mode/u);
  assert.equal(recovery.sameThreadFallback, undefined);
  assert.equal(recovery.restartAlternative.state, "requires_client_evidence");
  assert.equal(report.liveVerification.hook.state, "not_applicable");
  assert.equal(report.clientInspection.hookDispatch, undefined);
  assert.deepEqual(report.requiredActions, []);
});

test("standalone Codex diagnostics offer owner MCP reload without a plugin toggle", async t => {
  const handler = createCodexUnifiedMcpHandler({
    local: (message, context) => handleLocalMcpMessage(message, {
      ...context,
      callTool: (origin, name, args, options) => handleToolCall(origin, name, args, {
        ...options,
        // A leftover ready shell is not evidence that the standalone
        // connection belongs to an enabled plugin.
        localPrerequisiteDiagnosis: async () => ({ status: "ready", node: { status: "ready" },
          git: { status: "ready" }, plugin: { status: "ready", loadedVersion: "3.3.2" },
          connection: { status: "ready" } }),
      }),
    }),
  });
  t.after(() => handler.close());
  await handler(frame("initialize"), { clientInfo });
  const reply = await handler(frame("tools/call", {
    name: "diagnose_trelio_installation", arguments: { clientKind: "codex", intent: "diagnostics" },
  }), { clientInfo });
  const report = readResult(reply);
  assert.deepEqual(report.clientInspection.toolExposure.expectedNamespaces, ["mcp__trelio_runtime"]);
  assert.deepEqual(report.requiredActions, []);
  assert.equal(report.clientInspection.pluginInventory, undefined);
  const recovery = report.clientInspection.mcpRecovery;
  assert.equal(recovery.preferred.method, "config/mcpServer/reload");
  assert.equal(recovery.preferred.availability, "not_checked");
  assert.deepEqual(recovery.userOptions, ["fully_quit_and_reopen_application"]);
  assert.equal(recovery.sameThreadFallback, undefined);
  assert.equal(recovery.restartAlternative.state, "requires_client_evidence");
  assert.ok(recovery.evidence.insufficient.includes("unsupported_operation_in_loaded_runtime"));
  assert.match(recovery.evidence.instructions, /проверь опубликованную подписанную версию/u);
  assert.doesNotMatch(JSON.stringify(recovery), /toggle_trelio_plugin|выключить и снова включить/u);
});

test("a stalled Codex component check returns partial diagnostics before the total deadline", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const started = Promise.withResolvers();
  const checks = [];
  let localSignal;
  const reply = handleLocalMcpMessage(frame("tools/call", {
    name: "diagnose_trelio_installation",
    arguments: { clientKind: "codex", intent: "diagnostics", readTarget: { companySlug: "demo" } },
  }), {
    clientInfo, codexMcpRuntime: true,
    callTool: (origin, name, args, options) => handleToolCall(origin, name, args, {
      ...options,
      localPrerequisiteDiagnosis: ({ signal }) => {
        localSignal = signal;
        started.resolve();
        return new Promise(() => {});
      },
      folderDiagnosticPrepare: async () => {
        checks.push("working_folder");
        return { status: "ready" };
      },
    }),
  });
  await started.promise;
  assert.deepEqual(checks, ["working_folder"], "the independent folder check starts while local inspection is blocked");
  // Let the folder check clear its fake timer.
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(60_000);
  assert.equal(localSignal.aborted, false, "business tool deadline must not cancel installation diagnostics");
  t.mock.timers.tick(90_000);
  const response = await reply;
  const report = readResult(response);
  assert.equal(response.result.isError, undefined);
  assert.equal(report.status, "partial");
  assert.deepEqual(report.diagnosticTimeouts, [{ stage: "local_components", timeoutMs: 150_000 }]);
  assert.equal(localSignal.aborted, true);
  assert.equal(report.local.status, "not_checked");
  assert.equal(report.local.connection.deviceSessionConfigured, null);
  assert.ok(report.local.hostRuntime.loadedVersion);
  assert.equal(report.workingFolder.status, "ready");
  assert.deepEqual(report.requiredActions, []);
  assert.equal(report.liveVerification.read.state, "prerequisites_not_checked");
  assert.equal(report.liveVerification.read.nextCall, null);
  assert.equal(report.liveVerification.toolExposure.state, "not_checked");
});

test("a stalled folder check preserves the exact ordinary read plan while caller cancellation stays terminal", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const input = { clientKind: "codex", intent: "diagnostics", readTarget: { companySlug: "demo" } };
  const controller = new AbortController();
  const options = {
    codexMcpRuntime: true,
    localPrerequisiteDiagnosis: async () => ({ status: "ready", node: { status: "ready" }, git: { status: "ready" },
      plugin: { status: "ready" }, connection: { status: "ready" } }),
    folderDiagnosticPrepare: () => new Promise(() => {}),
  };
  const diagnose = extra => handleToolCall("https://trelio.ru", "diagnose_trelio_installation", input, { ...options, ...extra });
  const reply = diagnose();
  const cancelled = diagnose({ signal: controller.signal });
  const reason = new Error("Client cancelled the diagnostic.");
  const rejected = assert.rejects(cancelled, error => error === reason);
  controller.abort(reason);
  await rejected;
  t.mock.timers.tick(120_000);
  const report = readResult({ result: await reply });
  assert.equal(report.status, "partial");
  assert.deepEqual(report.diagnosticTimeouts, [{ stage: "working_folder", timeoutMs: 120_000 }]);
  assert.equal(report.workingFolder.status, "not_checked");
  assert.deepEqual(report.liveVerification.read.nextCall, { toolName: "get_agent_instructions", arguments: input.readTarget });
  assert.equal(report.liveVerification.read.readResult, "not_checked");
});

test("legacy routing and public service deadlines preserve confirmed local diagnostic evidence", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const waitingHookConfig = Promise.withResolvers();
  let publicSignal;
  let routingPlans = 0;
  const reply = handleToolCall("https://trelio.ru", "diagnose_trelio_installation", {
    clientKind: "codex", intent: "diagnostics",
  }, {
    localPrerequisiteDiagnosis: async () => ({ status: "action_required", node: { status: "ready" },
      git: { status: "missing" }, plugin: { status: "ready" }, connection: { status: "ready" } }),
    codexHookSettingsRead: () => waitingHookConfig.promise,
    codexRoutingPlan: async () => {
      routingPlans++;
      return { status: "ready" };
    },
    publicServiceDiagnosis: (_origin, { signal }) => {
      publicSignal = signal;
      return new Promise(() => {});
    },
  });
  await new Promise(resolve => setImmediate(resolve));
  // All four concurrent endpoint rounds and their three pauses must fit.
  // A hung service still returns a partial report before the 180s parent.
  t.mock.timers.tick(4 * 30_000 + 2_000 + 5_000 + 15_000);
  assert.equal(publicSignal.aborted, false);
  t.mock.timers.tick(8_000);
  assert.equal(publicSignal.aborted, true);
  const report = readResult({ result: await reply });
  assert.equal(report.status, "partial");
  assert.deepEqual(report.diagnosticTimeouts, [
    { stage: "codex_hook_routing", timeoutMs: 60_000 },
    { stage: "public_service", timeoutMs: 150_000 },
  ]);
  assert.deepEqual(report.requiredActions.map(({ code }) => code), ["INSTALL_STANDALONE_GIT"]);
  assert.equal(report.readiness.checks.publicService, "not_checked");
  assert.equal(report.liveVerification.read.nextCall, null);
  const recovery = report.clientInspection.mcpRecovery;
  assert.equal(recovery.evidence.state, "not_checked");
  assert.equal(recovery.sameThreadFallback, undefined);
  assert.equal(recovery.restartAlternative.state, "requires_client_evidence");
  waitingHookConfig.resolve({ status: "ready" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(routingPlans, 0, "an expired hook inspection must not start a routing plan");
});

test("only explicit installation diagnostics can finish after 60 seconds and have a read-only timeout at 180", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const completed = Promise.withResolvers();
  const calls = (intent, callTool) => handleLocalMcpMessage(frame("tools/call", {
    name: "diagnose_trelio_installation", arguments: { clientKind: "codex", intent },
  }), { codexMcpRuntime: true, clientInfo, callTool });
  const answer = { content: [{ type: "text", text: "Diagnostic report" }] };
  const slow = calls("diagnostics", () => completed.promise);
  const stalled = calls("diagnostics", () => new Promise(() => {}));
  const onboarding = calls("onboarding", () => new Promise(() => {}));
  await new Promise(resolve => setImmediate(resolve));

  t.mock.timers.tick(60_000);
  assert.equal(readResult(await onboarding).code, "TRELIO_CALL_TIMEOUT");
  t.mock.timers.tick(15_000);
  completed.resolve(answer);
  assert.deepEqual((await slow).result, answer);

  t.mock.timers.tick(105_000);
  const timeout = await stalled;
  assert.equal(timeout.result.isError, true);
  const error = readResult(timeout);
  assert.equal(error.code, "TRELIO_INSTALLATION_DIAGNOSTIC_TIMEOUT");
  assert.deepEqual(error.details, { timeoutMs: 180_000, automaticRetry: false });
  assert.doesNotMatch(error.message, /запис/u);
});

test("bootstrap recovery keeps the hook-free Codex route when local tools are unavailable", () => {
  const report = buildTrelioBootstrapVerification({
    local: { plugin: { status: "ready", hooks: { runtimeAdmission: "codex_mcp" } },
      node: { status: "ready" }, git: { status: "ready" } },
  });
  assert.equal(report.readVerification.invocation, "direct_or_code_mode");
  assert.match(report.clientRecoveryByKind.selection, /Code Mode/u);
  assert.ok(report.clientRecoveryByKind.codex.verification.checks.includes("safe_read_in_target_thread"));
});

test("Codex preserves native admission reasons in both MCP error shapes", async () => {
  const observed = [];
  let calls = 0;
  const handler = createCodexMcpHandler({
    connect: () => ({
      listTools: async () => [{ name: "get_workspace" }, { name: "get_task",
        outputSchema: { type: "object", properties: { task: { type: "object" } }, required: ["task"] } }],
      call: async name => {
        calls++;
        return name === "get_workspace"
          ? { isError: true, structuredContent: { code: "TRELIO_RUNTIME_HOOK_REQUIRED",
            reason: "invalid", message: "PRIVATE_FIXTURE" }, content: [] }
          : { isError: true, content: [{ type: "text",
            text: "TRELIO_RUNTIME_HOOK_REQUIRED (expired): PRIVATE_FIXTURE [expiredCause=runtime_session_expired]" }] };
      },
    }),
    prepare: async ({ input }) => ({ ...input, runtimeSessionProof: "synthetic" }),
  });
  const options = { clientInfo, recordDiagnostic: (_name, _args, code) => observed.push(code) };
  await handler(frame("initialize"), options);
  for (const [name, reason] of [["get_workspace", "invalid"], ["get_task", "expired"]]) {
    const { result } = await handler(frame("tools/call", { name }), options);
    assert.equal(result.isError, true);
    assert.doesNotMatch(JSON.stringify(result), /TRELIO_RUNTIME_HOOK_REQUIRED|PRIVATE_FIXTURE/u);
    const diagnostic = JSON.parse(result.content[0].text);
    assert.equal(diagnostic.code, "TRELIO_RUNTIME_ADMISSION_REJECTED");
    assert.equal(diagnostic.reason, reason);
    assert.equal(diagnostic.recovery.diagnosticSkill, "trelio-diagnostics");
    if (reason === "expired") {
      assert.equal(diagnostic.expiredCause, "runtime_session_expired");
      assert.equal(result.structuredContent, undefined);
    } else assert.deepEqual(result.structuredContent, diagnostic);
  }
  assert.deepEqual(observed, ["TRELIO_RUNTIME_HOOK_REQUIRED", "TRELIO_RUNTIME_HOOK_REQUIRED"]);
  assert.equal(calls, 2);
});

test("an unpaired Codex call leaves the company decision to the backend and returns exact pairing on denial", async () => {
  const received = [];
  let enforcement = false;
  const pairing = { pairingId: "11111111-1111-4111-8111-111111111111", deviceName: "Fixture device", codeVerifier: "private" };
  const handler = createCodexMcpHandler({
    connect: () => ({
      listTools: async () => [{ name: "get_task" }],
      call: async (_name, args) => {
        received.push(args);
        return enforcement ? { isError: true, content: [],
          structuredContent: { code: "TRELIO_RUNTIME_HOOK_REQUIRED", reason: "missing" } }
          : { content: [], structuredContent: { task: "fixture" } };
      },
    }),
    prepare: async () => { throw Object.assign(new Error(), { code: "TRELIO_BRIDGE_PAIRING_REQUIRED", pairing }); },
  });
  await handler(frame("initialize", { protocolVersion: "2025-06-18" }), { clientInfo });
  const call = () => handler(frame("tools/call", { name: "get_task", _meta: meta("gpt-6.1-sol", "high"),
    arguments: { taskNumber: 42, runtimeSessionProof: "old" } }), { clientInfo });
  assert.equal((await call()).result.structuredContent.task, "fixture");
  enforcement = true;
  const denial = (await call()).result;
  assert.equal(denial.isError, true);
  assert.equal(denial.structuredContent.code, "TRELIO_BRIDGE_PAIRING_REQUIRED");
  assert.equal(denial.structuredContent.pairingId, pairing.pairingId);
  const nextCall = { tool: "approve_agent_workspace_bridge_pairing",
    arguments: { pairingId: pairing.pairingId, deviceName: pairing.deviceName } };
  assert.deepEqual(denial.structuredContent.nextCall, nextCall);
  assert.doesNotMatch(JSON.stringify(denial), /codeVerifier/u);
  assert.deepEqual(received, [{ taskNumber: 42 }, { taskNumber: 42 }]);
  const local = await handleLocalMcpMessage(frame("tools/call", {
    name: "open_codex_connection_wizard", arguments: { companySlug: "fixture" },
  }), { clientInfo, codexMcpRuntime: true,
    callTool: async () => { throw Object.assign(new Error(), { code: "TRELIO_BRIDGE_PAIRING_REQUIRED", pairing }); } });
  assert.deepEqual(readResult(local).nextCall, nextCall);
  assert.doesNotMatch(JSON.stringify(local), /codeVerifier/u);
});

test("Codex can approve the device and prepare the wizard from its cached pre-OAuth list", async () => {
  const approval = "approve_agent_workspace_bridge_pairing", wizard = "prepare_codex_connection";
  const pairing = { pairingId: "11111111-1111-4111-8111-111111111111", deviceName: "Fixture device" };
  const calls = [], lookups = [];
  let signedIn = false, approvalAvailable = true;
  const definitions = [
    { name: approval, inputSchema: { type: "object" },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
    { name: wizard, inputSchema: { type: "object" },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
  ];
  const handler = createCodexMcpHandler({ connect: () => ({
    listTools: async (_signal, { toolNames, readRecovery } = {}) => {
      lookups.push(toolNames);
      assert.ok(!readRecovery, "setup stays in the server's ordinary native catalog");
      if (!signedIn) throw new RemoteMcpHostError("TRELIO_CODEX_AUTH_REQUIRED", "fixture");
      return definitions.filter(tool => (approvalAvailable || tool.name !== approval) && (!toolNames || toolNames.includes(tool.name)));
    },
    connect: async () => { signedIn = true; return { connected: true }; },
    call: async (name, args) => { calls.push([name, args]); return { structuredContent: { dispatched: name }, content: [] }; },
  }) });
  const call = (name, args) => handler(frame("tools/call", { name, arguments: args }), { clientInfo });
  await handler(frame("initialize"), { clientInfo });
  const first = (await handler(frame("tools/list"))).result.tools;
  assert.deepEqual(first.find(tool => tool.name === approval).annotations, definitions[0].annotations);
  assert.deepEqual(first.find(tool => tool.name === wizard).annotations, definitions[1].annotations);
  assert.equal(readResult(await call(approval, pairing)).code, "TRELIO_CODEX_AUTH_REQUIRED");
  assert.equal(readResult(await call("trelio_connect", {})).connected, true);
  // The client has not re-listed. The original, visible approved tool still
  // dispatches only after an exact live selection on the authenticated route.
  assert.equal(readResult(await call(approval, pairing)).dispatched, approval);
  assert.equal(readResult(await call(wizard, { companySlug: "fixture" })).dispatched, wizard);
  assert.equal(readResult(await call("trelio_read", { name: wizard, arguments: { companySlug: "fixture" } })).code, "TRELIO_CODEX_INPUT_INVALID");
  assert.equal(readResult(await call("trelio_read", { name: approval, arguments: pairing })).code, "TRELIO_CODEX_INPUT_INVALID");
  assert.equal(readResult(await call(approval, { ...pairing, codeVerifier: "private" })).code, "TRELIO_CODEX_INPUT_INVALID");
  approvalAvailable = false;
  assert.equal(readResult(await call(approval, pairing)).code, "TRELIO_CODEX_TOOL_UNAVAILABLE");
  assert.deepEqual(lookups, [undefined, [approval], undefined, [approval], [wizard], [approval]]);
  assert.deepEqual(calls, [[approval, pairing], [wizard, { companySlug: "fixture" }]]);
});

test("standalone Codex never replays a timed-out native setup call", async t => {
  const approval = "approve_agent_workspace_bridge_pairing", wizard = "prepare_codex_connection";
  const attempts = [];
  let generation = 0;
  const handler = standaloneRetryFixture(async ({ payload, sessionId }) => {
    if (payload.method === "initialize") {
      return retryFixtureResult(payload, `session-${++generation}`, { protocolVersion: "2025-03-26" });
    }
    if (payload.method === "notifications/initialized") return retryFixtureResult(payload, sessionId, {});
    if (payload.method === "tools/list") {
      const { "trelio/toolNames": [name], "trelio/readRecovery": readRecovery } = payload.params._meta;
      assert.equal(readRecovery, undefined);
      return retryFixtureResult(payload, sessionId, { tools: [{ name, inputSchema: { type: "object" },
        annotations: { readOnlyHint: name === wizard, destructiveHint: false, openWorldHint: false } }] });
    }
    attempts.push(payload.params.name);
    throw retryFixtureTimeout();
  }, async ({ input }) => input);
  t.after(() => handler.close());
  const context = { clientInfo };
  await handler(frame("initialize"), context);
  const cases = [[wizard, { companySlug: "fixture" }],
    [approval, { pairingId: "11111111-1111-4111-8111-111111111111", deviceName: "Fixture device" }]];
  for (const [name, args] of cases) {
    const failed = await handler(frame("tools/call", { name, arguments: args }), context);
    assert.equal(failed.result.isError, true);
    assert.equal(readResult(failed).code, "ETIMEDOUT");
  }
  assert.deepEqual(attempts, [wizard, approval]);
});

test("a verified upgrade before remote dispatch hands the original Codex frame to the signed delegate", async () => {
  const handler = createCodexMcpHandler({
    connect: () => ({ listTools: async () => [{ name: "get_task" }], call: () => assert.fail("remote dispatch") }),
    prepare: async () => { throw new TrelioApiError(426, "fixture", null, "AGENT_WORKSPACE_HOST_RUNTIME_UPGRADE_REQUIRED"); },
  });
  await handler(frame("initialize", { protocolVersion: "2025-06-18" }), { clientInfo });
  const original = frame("tools/call", { name: "get_task", _meta: meta("gpt-6.1-sol", "high"), arguments: {} });
  let handedOff = false;
  let observations = 0;
  assert.equal(await handler(original, { clientInfo, recordDiagnostic: () => { observations++; }, runtimeUpgradeRecovery: (_error, message) => {
    assert.equal(message, original);
    handedOff = true;
    return true;
  } }), null);
  assert.ok(handedOff);
  assert.equal(observations, 0, "the delegate owns the observation");
});

test("native diagnostics keep routing, login, malformed input and opaque failures distinct", async () => {
  const observations = [], dispatched = [];
  const results = [
    { isError: true, structuredContent: { code: "MCP_LOCAL_CONTEXT_REQUIRED" }, content: [] },
    // A success-only output schema may omit structured errors. Do not parse
    // text or App metadata to recover a code; the backend owns that evidence.
    { isError: true, content: [{ type: "text", text: "PRIVATE_ERROR" }], _meta: { private: true } },
  ];
  const handler = createCodexMcpHandler({ connect: () => ({
    listTools: async () => [{ name: "get_task" }],
    call: async name => { dispatched.push(name); return results.shift(); },
    connect: async () => { throw new RemoteMcpHostError("TRELIO_CODEX_AUTH_REQUIRED", "PRIVATE_AUTH"); },
  }), prepare: async ({ input }) => input });
  const options = { clientInfo, recordDiagnostic: (name, _args, code) => observations.push([name, code]) };
  await handler(frame("initialize"), options);
  await handler(frame("tools/list"), options);
  for (const params of [{ name: "get_task" }, { name: "get_task" }, { name: "trelio_connect" },
    { name: "get_task", arguments: [] }, { name: "missing_tool" }]) {
    assert.equal((await handler(frame("tools/call", params), options)).result.isError, true);
  }
  assert.deepEqual(observations, [["get_task", "ROUTED"], ["get_task", "MCP_TOOL_ERROR"],
    ["trelio_connect", "TRELIO_CODEX_AUTH_REQUIRED"], ["get_task", "TRELIO_CODEX_INPUT_INVALID"],
    ["missing_tool", "TRELIO_CODEX_TOOL_UNAVAILABLE"]]);
  assert.deepEqual(dispatched, ["get_task", "get_task"]);
  assert.doesNotMatch(JSON.stringify(observations), /PRIVATE/);
});


test("native Codex calls record one outcome through the real reporter, including pre-dispatch refusals", async () => {
  const { createAgentDiagnosticReporter } = await import("../host-runtime/scripts/trelio-agent-diagnostics.mjs");
  const batches = [], dispatched = [];
  const reporter = createAgentDiagnosticReporter({ origin: "https://fixture.invalid", journal: null, delayMs: 60000,
    send: async (_origin, samples) => { batches.push(...structuredClone(samples)); } });
  const native = { content: [], structuredContent: { code: "ACCESS_DENIED", message: "PRIVATE_NATIVE" }, isError: true };
  const local = { content: [], structuredContent: { code: "MCP_LOCAL_CONTEXT_REQUIRED", providerSelection: {
    automatic: true, provider: "local_company_context", server: "trelio-remote-skills",
    tool: "continue_trelio_local_action", nativeTool: "get_task",
  } } };
  const textOnly = { content: [{ type: "text", text: "PRIVATE_INPUT" }], isError: true,
    _meta: { "trelio/diagnosticCode": "INVALID_INPUT", "private/method": "PRIVATE_META" } };
  const untrustedMeta = { ...textOnly, _meta: { "trelio/diagnosticCode": "PRIVATE_UNREVIEWED_CODE" } };
  const invalidRoute = { ...local, structuredContent: { ...local.structuredContent,
    providerSelection: { ...local.structuredContent.providerSelection, nativeTool: "another_tool" } } };
  const names = ["get_task", "search", "get_task_review_context", "get_task_instruction_page", "get_agent_instructions", "get_agent_skill", "get_project_meta"];
  const nativeResponses = { get_task: local, search: native, get_task_instruction_page: textOnly,
    get_agent_instructions: untrustedMeta, get_agent_skill: invalidRoute,
    get_project_meta: { isError: true, content: [], structuredContent: { code: "MCP_PROJECT_METADATA_ACCESS_REQUIRED" } } };
  const handler = createCodexMcpHandler({ connect: () => ({
    listTools: async () => names.map(name => ({ name })),
    call: async name => { dispatched.push(name); return nativeResponses[name]; },
  }), prepare: async ({ input, toolName }) => {
    if (toolName.endsWith("get_task_review_context")) throw new TrelioApiError(403, "PRIVATE_ERROR", null, "ACCESS_DENIED");
    return input;
  } });
  const options = { clientInfo, recordDiagnostic: reporter.record };
  try {
    await handler(frame("initialize"), options); await handler(frame("tools/list"), options);
    const results = await Promise.all(names.map(name => handler(frame("tools/call", {
      name, arguments: { companySlug: "PRIVATE_SCOPE" }, _meta: meta("gpt-6.1-sol", "high"),
    }), options)));
    assert.equal(results[0].result, local);
    assert.equal(results[1].result, native);
    assert.equal(results[3].result, textOnly);
    assert.deepEqual(dispatched.sort(), Object.keys(nativeResponses).sort());
    await reporter.flush();
    assert.deepEqual(batches.map(sample => [sample.tool, sample.outcomes[0].code, sample.outcomes[0].count]).sort(), [
      ["get_agent_instructions", "MCP_TOOL_ERROR", 1], ["get_agent_skill", "OK", 1], ["get_project_meta", "ACCESS_DENIED", 1],
      ["get_task", "ROUTED", 1], ["get_task_instruction_page", "INVALID_INPUT", 1],
      ["get_task_review_context", "ACCESS_DENIED", 1], ["search", "ACCESS_DENIED", 1],
    ]);
    assert.doesNotMatch(JSON.stringify(batches), /PRIVATE/);
    // Telemetry failures are isolated from the native result and do not retry it.
    assert.equal((await handler(frame("tools/call", { name: "search", arguments: {} }), {
      clientInfo, recordDiagnostic: () => { throw Error("collector down"); },
    })).result, native);
    assert.equal(dispatched.length, names.length);
  } finally { reporter.close(); }
});

test("native task-instruction SQL admission stays classified through the reporter", async () => {
  const { createObservationTransport, createAgentDiagnosticReporter } =
    await import("../host-runtime/scripts/trelio-diagnostic-reporter.mjs");
  const name = "get_task_instruction_page", code = "AGENT_SQL_ADMISSION_LIMITED";
  const refusal = { isError: true, structuredContent: { code, retryable: true }, content: [] };
  const posts = [];
  const send = createObservationTransport({
    readToken: async () => "synthetic",
    fetchImpl: async (url, options) => {
      if (url.pathname.endsWith("/capabilities")) return Response.json({
        schemaVersion: 2, errorCodes: [code, "UNKNOWN", "DIAGNOSTICS_CODE_UNSUPPORTED"],
        lossReasons: ["unknown_code"], tools: [name, "unknown"],
      });
      posts.push(JSON.parse(options.body));
      return new Response(null, { status: 204 });
    },
  });
  const reporter = createAgentDiagnosticReporter({ origin: "https://fixture.invalid", journal: null,
    delayMs: 60000, send });
  let calls = 0;
  const handler = createCodexMcpHandler({ connect: () => ({ listTools: async () => [{ name }],
    call: async () => { calls++; return refusal; },
  }), prepare: async ({ input }) => input });
  const options = { clientInfo, recordDiagnostic: reporter.record };
  try {
    await handler(frame("initialize"), options);
    assert.equal((await handler(frame("tools/call", { name }), options)).result, refusal);
    assert.equal(calls, 1);
    await reporter.flush();
    assert.deepEqual(posts.map(({ samples }) => samples.map(sample => [sample.tool, sample.outcomes, sample.losses])), [
      [[name, [{ code, field: "unknown", count: 1 }], []]],
    ]);
  } finally { reporter.close(); }
});

test("unknown native codes retain only UNKNOWN plus the existing collector gap", async () => {
  const { createAgentDiagnosticReporter } = await import("../host-runtime/scripts/trelio-agent-diagnostics.mjs");
  const batches = [];
  const reporter = createAgentDiagnosticReporter({ origin: "https://fixture.invalid", journal: null, delayMs: 60000,
    send: async (_origin, samples) => { batches.push(...structuredClone(samples)); } });
  const handler = createCodexMcpHandler({ connect: () => ({ listTools: async () => [{ name: "search" }],
    call: async () => ({ isError: true, structuredContent: { code: "PRIVATE_UNREVIEWED_CODE" }, content: [] }),
  }), prepare: async ({ input }) => input });
  const options = { clientInfo, recordDiagnostic: reporter.record };
  try {
    await handler(frame("initialize"), options);
    await handler(frame("tools/call", { name: "search" }), options);
    assert.equal(reporter.health().losses.unknown_code, 1);
    await reporter.flush();
    assert.equal(batches.find(sample => sample.tool === "search").outcomes[0].code, "UNKNOWN");
    assert.doesNotMatch(JSON.stringify(batches), /PRIVATE/);
  } finally { reporter.close(); }
});

test("the native OAuth tool tells agents whether to retry, wait for a new consent or verify the connection", async () => {
  for (const [oauthStage, nextAction] of [
    ["metadata", /Повторите trelio_connect один раз/u],
    ["browser_confirmation", /подтверждение не пришло в срок/u],
    ["token_exchange", /Проверьте доступ через list_companies.*При успехе продолжите задачу/u],
  ]) {
    const handler = createCodexMcpHandler({ connect: () => ({
      listTools: async () => [],
      connect: async () => { throw new RemoteMcpOAuthError("REMOTE_MCP_OAUTH_TIMEOUT", "Synthetic timeout", null, oauthStage); },
    }) });
    await handler(frame("initialize"), { clientInfo });
    const response = await handler(frame("tools/call", { name: "trelio_connect" }), { clientInfo });
    assert.equal(response.result.isError, true);
    const result = readResult(response);
    assert.equal(result.code, "REMOTE_MCP_OAUTH_TIMEOUT");
    assert.equal(result.oauthStage, oauthStage);
    assert.match(result.nextAction, nextAction);
    assert.equal(result.authorizationUrl, undefined);
  }
});

test("desktop OAuth leaves approvals, Apps and exact Claude hook proof with the original tool", async () => {
  for (const nativeClient of ["claude-code", "cursor", "antigravity", "generic"]) {
    const forwarded = [];
    const tool = { name: "get_task", description: "Approved PreToolUse hook", _meta: { ui: { resourceUri: "ui://fixture" } } };
    const admissionFailure = { isError: true, structuredContent: { code: "TRELIO_RUNTIME_HOOK_REQUIRED", reason: "missing" } };
    const handler = createDesktopOAuthMcpHandler(nativeClient, {
      connect: caps => {
        assert.deepEqual(caps, { extensions: { "io.modelcontextprotocol/ui": {} } });
        return {
          listTools: async () => [tool],
          readResource: async uri => ({ contents: [{ uri }] }),
          call: async (name, args) => { forwarded.push({ name, args }); return admissionFailure; },
        };
      },
      prepare: () => assert.fail("these clients cannot mint Codex proof"),
    });
    const context = { clientInfo: { name: nativeClient }, clientCapabilities: { extensions: { "io.modelcontextprotocol/ui": {} } } };
    await handler(frame("initialize"), context);
    assert.deepEqual((await handler(frame("tools/list"), context)).result.tools[0], tool);
    for (const proof of [undefined, "synthetic-hook-proof"]) {
      const result = await handler(frame("tools/call", { name: tool.name,
        arguments: { taskNumber: 42, runtimeSessionProof: proof, knownInstructionKey: "model-authored" } }), context);
      assert.deepEqual(result.result, admissionFailure);
    }
    assert.deepEqual(forwarded, [
      { name: "get_task", args: { taskNumber: 42 } },
      { name: "get_task", args: { taskNumber: 42, ...(nativeClient === "claude-code"
        ? { runtimeSessionProof: "synthetic-hook-proof" } : {}) } },
    ]);
    assert.deepEqual((await handler(frame("resources/read", { uri: "ui://fixture" }), context)).result,
      { contents: [{ uri: "ui://fixture" }] });
  }
});

test("native review keeps the five-minute form inside one call deadline only on negotiated form routes", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const form = { elicitation: { form: {} } };
  const apps = { extensions: { "io.modelcontextprotocol/ui": {} } };
  const tool = "render_task_comment_proposal";
  for (const [capabilities, name, budget] of [
    [form, tool, 360_000],
    [{ elicitation: {} }, "render_task_proposals", 360_000],
    [{ ...form, ...apps }, tool, 60_000],
    [{ elicitation: { url: {} } }, tool, 60_000],
    [{}, tool, 60_000],
    [form, "create_task", 60_000],
  ]) {
    for (const desktop of ["claude", "kimi"]) {
      // Hold the real tools/call open. A form response is a separate RPC on
      // the same session, so timing out here would discard a valid decision.
      const started = Promise.withResolvers();
      let calls = 0;
      const connection = {
        listTools: async () => [{ name, inputSchema: { type: "object" } }],
        call: async (method, _args, signal) => {
          calls++;
          started.resolve({ method, signal });
          return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
        },
      };
      const handler = desktop === "claude"
        ? createDesktopOAuthMcpHandler("claude-code", { connect: () => connection })
        : createKimiMcpHandler({ connection });
      const context = { clientCapabilities: capabilities, requestClient: async () => ({ action: "cancel" }) };
      await handler(frame("initialize"), context);
      const pending = handler(frame("tools/call", { name, arguments: {} }), context);
      const { method, signal } = await started.promise;
      assert.equal(method, name);
      t.mock.timers.tick(budget - 1);
      assert.equal(signal.aborted, false, desktop + " " + name);
      t.mock.timers.tick(1);
      assert.equal((await pending).result.isError, true);
      assert.equal(signal.reason.timeoutMs, budget);
      assert.equal(calls, 1);
    }
  }
});

test("desktop OAuth transport preserves an exact form request on the original SSE tool stream", async t => {
  let pending;
  const httpBudgets = [];
  let formMode = "form";
  const sessionId = "desktop-fixture";
  const decision = [];
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body);
    assert.equal(request.headers.authorization, "Bearer fixture-bearer");
    if (payload.method !== "initialize") assert.equal(request.headers["mcp-session-id"], sessionId);
    if (payload.method === "tools/call") {
      response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": sessionId });
      pending = { id: payload.id, response };
      // An identical ID in the opposite direction is legal. It cannot serve
      // as the result for this call, nor deliver a second decision.
      response.write("data: " + JSON.stringify({ jsonrpc: "2.0", id: payload.id, method: "elicitation/create",
        params: { mode: formMode, message: "Exact fixture approval", ...(formMode === "url" ? { url: "https://example.test" } : {}) } }) + "\n\n");
    } else if (payload.method === "initialize") {
      assert.deepEqual(payload.params.capabilities, { elicitation: { form: {} } });
      response.writeHead(200, { "content-type": "application/json", "mcp-session-id": sessionId });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result: { protocolVersion: "2025-03-26" } }));
    } else if (payload.method === "tools/list") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result: { tools: [{ name: "render_task_proposals" }] } }));
    } else if (payload.method === "notifications/initialized") {
      response.writeHead(202).end();
    } else {
      assert.equal(payload.id, pending.id);
      decision.push(payload.result ?? payload.error);
      response.writeHead(202).end();
      pending.response.end("data: " + JSON.stringify({ jsonrpc: "2.0", id: pending.id,
        result: { content: [{ type: "text", text: "proposal fixture" }] } }) + "\n\n");
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const endpoint = new URL(`http://127.0.0.1:${server.address().port}/mcp`);
  const handler = createDesktopOAuthMcpHandler("claude-code", {
    connect: clientCapabilities => createHarnessConnection({ nativeClient: "claude-code", clientCapabilities,
      vault: { read: async () => ({ accessToken: "fixture-bearer", expiresAt: Date.now() + 10_000 }) },
      httpJson: async () => ({ body: { issuer: "https://fippo.to", scopes_supported: ["mcp:read"] } }),
      httpRequest: (request, options) => {
        if (request.payload.method === "tools/call") httpBudgets.push(options.timeoutMs);
        return remoteMcpHttpRequest(request, { ...options,
          resolveEndpoint: async () => ({ endpoint, address: "127.0.0.1", family: 4 }) });
      },
    }),
  });
  const context = { clientInfo: { name: "claude-code" }, clientCapabilities: { elicitation: {} },
    requestClient: async (method, params) => {
      assert.equal(method, "elicitation/create");
      assert.equal(params.message, "Exact fixture approval");
      assert.equal(params.mode, "form");
      return { action: "accept", content: { decision: "dismiss" } };
    },
  };
  await handler(frame("initialize"), context);
  const call = async () => (await handler(frame("tools/call", { name: "render_task_proposals" }), context)).result;
  assert.equal((await call()).content[0].text, "proposal fixture");
  formMode = "url";
  assert.equal((await call()).content[0].text, "proposal fixture");
  assert.deepEqual(httpBudgets, [360_000, 360_000]);
  assert.deepEqual(decision, [
    { action: "accept", content: { decision: "dismiss" } },
    { code: -32601, message: "Only MCP form elicitation is supported." },
  ]);
});


test("Windows Codex continuations use one registered bridge for open, encrypted restore and signed skills", async () => {
  const runtimeSessionId = "a352413b-a06b-497a-92df-67eb7d43a1f0";
  const otherThread = "019f9fcd-899a-72b3-91f6-fdf3134381bd";
  const origin = "https://trelio.ru";
  const remoteDirectory = "C:/Users/fixture/remote/Trelio/workspace-bridge";
  const localBridgeDirectory = "C:/Users/fixture/local/Trelio/workspace-bridge";
  const homeDirectory = "C:/Users/fixture";
  const credentialFile = path.win32.join(remoteDirectory, "credentials.json");
  const protectedCredential = { ciphertext: "paired-remote-bridge" };
  const files = new Map([[credentialFile, { [origin]: protectedCredential }]]);
  const readPrivateJsonFile = async file => files.get(file) ?? {};
  let credentialReads = 0;
  const readProtectedSession = async (credentialOrigin, credential) => {
    assert.equal(credentialOrigin, origin);
    assert.equal(credential, protectedCredential);
    credentialReads++;
    return "twb_remote";
  };
  const load = () => loadNativeCodexBridgeToken(origin, { readPrivateJsonFile, readProtectedSession });
  await saveNativeCodexBridge({ origin, threadId, runtimeSessionId, bridgeDirectory: remoteDirectory,
    expiresAt: new Date(Date.now() + 60_000).toISOString() }, {
    homeDirectory, writePrivateJsonFile: async (file, record) => files.set(file, record),
  });
  assert.equal(files.size, 2);
  const calls = [];
  const testOptions = {
    clientInfo, codexMcpRuntime: true, platform: "win32", origin,
    nativeCodexBridgeDependencies: { homeDirectory, localBridgeDirectory, readPrivateJsonFile },
    callTool: async (_origin, name, args) => {
      const token = await load();
      const environment = nativeCodexBridgeChildEnvironment({});
      let childToken = null;
      if (token) {
        // Bridge children (including the nested restore steps) resolve only the
        // opaque locator. The credential and local path never enter child env.
        assert.equal(await load(), token);
        assert.deepEqual(Object.keys(environment), ["TRELIO_CODEX_BRIDGE_BINDING"]);
        assert.match(environment.TRELIO_CODEX_BRIDGE_BINDING, /^[0-9a-f]{64}$/u);
        childToken = await withNativeCodexBridgeChild(load, { environment, platform: "win32",
          homeDirectory, readPrivateJsonFile });
        assert.deepEqual(environment, {});
      }
      calls.push({ name, route: args.operation ?? args.parameters.operation, token, childToken });
      return { content: [{ type: "text", text: "done" }] };
    },
  };
  const send = (name, args, metadataThread = threadId) => handleLocalMcpMessage(frame("tools/call", {
    name, arguments: { schemaVersion: 1, ...args }, _meta: { threadId: metadataThread },
  }), testOptions);
  const workspace = "edc32592-e0c1-4de8-8d81-32a660350d00";
  const actions = [
    ["continue_trelio_workspace_action", { operation: "open", parameters: { workspaceId: workspace, runtimeSessionId } }],
    ["continue_trelio_local_action", { route: "workspace", parameters: {
      nativeTool: "restore_agent_workspace_revision", operation: "restore_revision", runtimeSessionId,
      arguments: { workspaceId: workspace },
    } }],
    ["continue_trelio_workspace_action", { operation: "skill_run", parameters: { skillId: "example", runtimeSessionId } }],
  ];
  for (const [name, args] of actions) {
    assert.equal((await send(name, args)).result.isError, undefined);
  }
  await send(...actions[0], otherThread);
  assert.deepEqual(calls.map(({ route, token, childToken }) => [route, token, childToken]), [
    ["open", "twb_remote", "twb_remote"], ["restore_revision", "twb_remote", "twb_remote"],
    ["skill_run", "twb_remote", "twb_remote"], ["open", null, null],
  ]);
  assert.equal(credentialReads, 6, "one protected load per scoped process");
  assert.equal(nativeCodexBridge(), undefined);

  files.delete(credentialFile);
  const unavailable = await send(...actions[0]);
  assert.equal(unavailable.result.isError, true);
  assert.match(JSON.stringify(unavailable.result), /исходное подключение Codex/u);
  assert.doesNotMatch(JSON.stringify(unavailable.result), /paired-remote-bridge|Users\/fixture/u);
  assert.equal(calls.length, 4);
});

test("desktop and unified MCP publish clean Fippo catalogs without mutating saved registrations", async () => {
  const context = { clientInfo, origin: "https://fixture.invalid",
    loadCatalogPermissions: async () => ({ companySkillManagement: true }) };
  const connect = () => ({ instructions: () =>
    "Codex: direct Trelio outside functions.exec: mcp__trelio.get_task. ALL_TOOLS/ready/CLI ≠ model exposure. No direct schema: trelio-diagnostics before reporting a blocker. "
    + "Use trelio-diagnostics and search_trelio_tools. "
    + "Before final Trelio reply, including research without Run, follow trelio-workspace-worker/references/workspace-context-review.md under exact rules. ",
    listTools: async () => ["get_task", "search_trelio_tools", "get_trelio_tool_contract"].map(name =>
      ({ name, title: "Trelio", description: "Use continue_trelio_local_action.", inputSchema: { type: "object" } })) });
  const handlers = [createCodexUnifiedMcpHandler({ connect }), createKimiLocalMcpHandler(),
    createKimiMcpHandler({ connection: connect() }), createKimiMcpHandler({ connection: connect(), multiTool: true })];
  for (const nativeClient of ["mimo-desktop", "minimax-code", "opencode-desktop"]) {
    handlers.push(createKimiLocalMcpHandler({ nativeClient }), createKimiMcpHandler({ nativeClient, connection: connect() }));
  }
  for (const original of handlers) {
    const current = withFippoMcpNames(original);
    const init = (await current(frame("initialize"), context)).result;
    assert.doesNotMatch(init.instructions, /trelio|трелио/iu);
    const list = async handler => (await handler(frame("tools/list"), context)).result.tools;
    const before = await list(original);
    const after = await list(current);
    // App-only operations and their URIs are saved in already open cards.
    // Compare the model's actual discovery surface, not opaque transport data.
    const visible = tools => tools.filter(tool => !tool._meta?.ui?.visibility?.every(value => value === "app"));
    assert.deepEqual(visible(after).map(tool => tool.name), visible(before).map(tool => tool.name.replace("trelio", "fippo")));
    for (const { name, title, description, inputSchema } of visible(after)) {
      assert.doesNotMatch(JSON.stringify({ name, title, description, inputSchema }), /trelio|трелио/iu, name);
    }
    assert.deepEqual((await list(original)).map(tool => tool.name), before.map(tool => tool.name));
    await original.close?.();
  }
});

test("recovery guidance uses the called profile in diagnostic text and structured results", async () => {
  for (const clientKind of ["codex", "deepseek-harness", "kimi-work"]) {
    const report = buildTrelioInstallationDiagnostic({ clientKind, intent: "diagnostics", local: {},
      codexMcpRuntime: clientKind === "codex", codexMcpUnified: clientKind === "codex" });
    const handle = withFippoMcpNames(async () => ({ result: {
      ...(clientKind === "kimi-work" ? {} : { structuredContent: report }),
      content: [{ type: "text", text: JSON.stringify(report) }],
    } }));
    const response = await handle(frame("tools/call", { name: clientKind === "kimi-work" ? "diag" : "diagnose_fippo_installation" }));
    const payload = JSON.parse(response.result.content[0].text);
    if (response.result.structuredContent) assert.deepEqual(JSON.parse(JSON.stringify(response.result.structuredContent)), payload);
    assert.deepEqual(payload.requiredActions, JSON.parse(JSON.stringify(report.requiredActions)));
    if (clientKind === "codex") {
      assert.match(payload.clientInspection.mcpRecovery.evidence.instructions, /fippo_read/u);
      assert.match(report.clientInspection.mcpRecovery.evidence.instructions, /trelio_read/u);
    }
    if (clientKind === "deepseek-harness") assert.match(payload.clientInspection.nativeAdapter.instructions, /fippo_connect/u);
  }
});

test("clean Fippo registration exposes one catalog, preserves canonical calls, App URIs and customer content", async () => {
  const calls = [];
  const task = { title: "Trelio", description: "use_trelio_browser", body: { name: "trelio_read" } };
  const action = { server: "trelio-remote-skills", tool: "continue_trelio_local_action",
    arguments: { route: "context", parameters: { seed: "Trelio", name: "trelio_connect" } } };
  const context = { clientInfo, origin: "https://fixture.invalid",
    loadCatalogPermissions: async () => ({ companySkillManagement: false }),
    callTool: async (_origin, name, args) => { calls.push([name, args]); return { content: [] }; } };
  const handler = withFippoMcpNames(createCodexUnifiedMcpHandler({
    local: (message, options) => message.method === "tools/call"
      ? options.callTool(options.origin, message.params.name, message.params.arguments).then(result => ({ result }))
      : handleLocalMcpMessage(message, options),
    prepare: async ({ input }) => input,
    connect: () => ({
      instructions: () => "Unknown Trelio tool: search_trelio_tools. Use get_trelio_tool_contract.",
      listTools: async () => ["get_task", "search_trelio_tools", "get_trelio_tool_contract", "prepare_agent_workspace_read"]
        .map(name => ({ name, title: "Trelio", inputSchema: { type: "object" }, _meta: { "trelio/readRecovery": 1 },
          annotations: { readOnlyHint: true, destructiveHint: false } })),
      call: async (name, args) => {
        calls.push([name, args]);
        return { structuredContent: name === "search_trelio_tools"
          ? { query: args.query, tools: [{ name: args.query, title: "Trelio" }] }
          : { task, bridge: { action }, providerSelection: action }, content: [] };
      },
    }),
  }));
  const init = await handler(frame("initialize"), context);
  assert.equal(init.result.serverInfo.name, "Fippo");
  assert.match(init.result.instructions, /mcp__fippo_runtime.*search_fippo_tools/u);
  assert.doesNotMatch(init.result.instructions, /\bTrelio\b|mcp__trelio_runtime|trelio_read/u);
  const list = (await handler(frame("tools/list"), context)).result.tools;
  for (const name of ["fippo_connect", "fippo_read", "fippo_call_tool", "get_fippo_tool_contract",
    "search_fippo_tools", "diagnose_fippo_installation", "continue_fippo_local_action"]) {
    assert.equal(list.filter(tool => tool.name === name).length, 1, name);
    assert.ok(!list.some(tool => tool.name === name.replace("fippo", "trelio")), name);
  }
  const invoke = async (name, args) => handler(frame("tools/call", { name, arguments: args, _meta: meta("gpt-5.5", "high") }), context);
  const found = readResult(await invoke("search_fippo_tools", { query: "get_fippo_tool_contract" }));
  assert.equal(found.tools[0].name, "get_fippo_tool_contract");
  assert.deepEqual(calls[0], ["search_trelio_tools", { query: "get_trelio_tool_contract" }]);
  const result = readResult(await invoke("prepare_agent_workspace_read", {}));
  assert.deepEqual(result.task, task);
  assert.deepEqual(result.bridge.action, { ...action, server: "fippo-remote-skills", tool: "continue_fippo_local_action" });
  assert.deepEqual(result.providerSelection, result.bridge.action);
  const schema = readResult(await invoke("fippo_read", { name: "search_fippo_tools" }));
  assert.equal(schema.tool.name, "search_fippo_tools");
  assert.match(schema.instruction, /fippo_read/u);
  await invoke(result.bridge.action.tool, result.bridge.action.arguments);
  assert.deepEqual(calls.at(-1), [action.tool, action.arguments]);
  await handler.close();
});

// Model the two OS cells with the resource key for Codex and the recorded
// scope fingerprint for the other clients.
// A second process must notice the change without a restart or business replay.
for (const nativeClient of ["codex", "claude-code", "cursor", "antigravity", "generic", "deepseek-harness",
  "kimi-work", "multitool", "mimo-desktop", "minimax-code"]) {
  test(nativeClient + " keeps the original grant until Fippo consent is verified", async () => {
    const old = "https://trelio.ru", fippo = "https://fippo.to";
    const requested = ["mcp:read", "mcp:projects:manage"];
    const byResource = new Map(), sessions = new Map();
    let opens = 0, writes = 0, mode = "cancel";
    const started = Promise.withResolvers(), finish = Promise.withResolvers();
    const oldToken = { accessToken: "existing", issuer: old, expiresAt: Date.now() + 600_000 };
    // Dynamic clients use DCR. The other clients must receive their exact
    // new public registration, never the old ID or a different client family.
    const fixed = { codex: "agent_workspaces", "claude-code": "agent_workspaces",
      cursor: "cursor_local_agent_workspaces", antigravity: "antigravity_local_agent_workspaces",
      "kimi-work": "kimi_work_agent_workspaces", multitool: "multitool_agent_workspaces",
      "mimo-desktop": "mimo_desktop_agent_workspaces", "minimax-code": "minimax_code_agent_workspaces" }[nativeClient];
    const create = () => createHarnessConnection({
      nativeClient, vault: {
        read: async (_origin, key) => byResource.get(key.fixedCodexGrant?.resource ?? key.remoteMcp.configFingerprint),
        write: async (_origin, key, value) => {
          assert.equal(value.resource, fippo + "/mcp");
          writes++;
          byResource.set(nativeClient === "codex" ? value.resource : key.remoteMcp.configFingerprint, value);
        },
      },
      httpJson: async url => {
        assert.equal(url, fippo + "/.well-known/oauth-authorization-server");
        return { body: { issuer: fippo, scopes_supported: requested } };
      },
      connectOAuth: async (config, options) => {
        opens++;
        assert.equal(config.authentication.clientIssuer, fippo);
        assert.equal(config.endpoint, fippo + "/mcp");
        assert.equal(options.resource, config.endpoint);
        assert.equal(options.resourceMetadataUrl, fippo + "/.well-known/oauth-protected-resource");
        assert.equal(options.publicClientId, fixed && "fippo_" + fixed + "_v1");
        if (mode === "cancel") throw new RemoteMcpOAuthError("REMOTE_MCP_OAUTH_CANCELLED", "cancelled");
        started.resolve();
        await finish.promise;
        return { ...oldToken, issuer: fippo, clientId: options.publicClientId ?? "fippo_mcp_dynamic", accessToken: "new" };
      },
      httpRequest: async ({ config, payload, credential, sessionId }) => {
        const fresh = credential === "new";
        assert.equal(config.endpoint, (fresh ? fippo : old) + "/mcp");
        if (payload.method === "initialize") {
          const id = "session-" + sessions.size;
          sessions.set(id, credential);
          return retryFixtureResult(payload, id, { protocolVersion: "2025-03-26" });
        }
        assert.equal(sessions.get(sessionId), credential);
        if (payload.params?.name === "plan_project_change") {
          assert.equal(fresh, false, "no automatic replay");
          return retryFixtureResult(payload, sessionId, { isError: true, structuredContent: {
            code: "MCP_REAUTHORIZATION_REQUIRED", requestedScopes: requested } });
        }
        if (payload.params?.name === "get_my_context") {
          assert.equal(writes, 0, "verify before making the new grant visible");
          return retryFixtureResult(payload, sessionId, { structuredContent: { scopes: requested } });
        }
        return retryFixtureResult(payload, sessionId, { structuredContent: { fresh } });
      },
    });
    const resource = old + "/mcp";
    const fingerprint = createHash("sha256").update(JSON.stringify({ endpoint: resource,
      protocolVersion: "2025-03-26", scopes: nativeClient === "multitool"
        ? ["mcp:read", "mcp:workspaces:read", "mcp:workspaces:write"] : [...requested].sort(),
      ...(nativeClient !== "deepseek-harness" && { nativeClient }) })).digest("hex");
    byResource.set(nativeClient === "codex" ? resource : fingerprint, oldToken);
    const owner = create(), reader = create();
    const read = async client => (await client.call("list_companies", {})).structuredContent.fresh;
    try {
      assert.equal((await owner.call("plan_project_change", {})).isError, true);
      await assert.rejects(owner.connect(undefined, true), { code: "REMOTE_MCP_OAUTH_CANCELLED" });
      assert.equal(await read(owner), false);
      mode = "approve";
      const transition = owner.connect(undefined, true);
      await started.promise;
      try {
        assert.equal(await read(reader), false);
        assert.equal(await read(owner), false);
        assert.equal(writes, 0);
      } finally { finish.resolve(); }
      assert.equal((await transition).connected, true);
      assert.equal(await read(reader), true);
      assert.equal(await read(owner), true);
      assert.equal(opens, 2);
      assert.equal(writes, 1);
    } finally { finish.resolve(); await owner.close(); await reader.close(); }
  });
}

for (const [resource, issuer] of [
  ["https://trelio.ru/mcp", "https://trelio.ru"],
  ["https://fippo.to/mcp", "https://trelio.ru"],
  ["https://fippo.to/mcp", "https://fippo.to"],
]) {
  test("Codex replaces an expired grant from " + issuer + " for " + resource + " only at Fippo", async () => {
    const target = "https://fippo.to";
    const cells = new Map([[resource, { resource, issuer, clientId: "trelio_agent_workspaces_v1", expiresAt: 0 }]]);
    const connection = createHarnessConnection({
      nativeClient: "codex",
      vault: {
        read: async (_origin, key) => cells.get(key.fixedCodexGrant.resource),
        write: async (_origin, _key, grant) => { cells.set(grant.resource, grant); },
      },
      httpJson: async url => {
        assert.equal(url, target + "/.well-known/oauth-authorization-server");
        return { body: { issuer: target, scopes_supported: ["mcp:read"] } };
      },
      connectOAuth: async (config, options) => {
        assert.equal(config.endpoint, target + "/mcp");
        assert.equal(options.publicClientId, "fippo_agent_workspaces_v1");
        assert.equal(config.authentication.clientIssuer, target);
        assert.equal(options.resourceMetadataUrl, target + "/.well-known/oauth-protected-resource");
        return { issuer: target, accessToken: "fixture-renewed", expiresAt: Date.now() + 60_000 };
      },
      httpRequest: async ({ config, payload }) => {
        assert.equal(config.endpoint, target + "/mcp");
        return { message: { jsonrpc: "2.0", id: payload.id, result: { protocolVersion: "2025-03-26" } } };
      },
    });
    try {
      await connection.connect(new AbortController().signal, false);
      assert.equal(cells.get(target + "/mcp").accessToken, "fixture-renewed");
    } finally { await connection.close(); }
  });
}

test("Fippo App links open through the original handler and saved URIs remain usable", async () => {
  const uri = "ui://trelio/task-proposals/local/u1/en.html";
  const visible = "ui://fippo/task-proposals/local/u1/en.html";
  const metadata = { ui: { resourceUri: uri }, "openai/outputTemplate": uri, "trelio/taskProposalApp": { id: "unchanged" } };
  const handle = withFippoMcpNames(async ({ method, params }) => {
    if (method === "resources/read") {
      assert.equal(params.uri, uri);
      return { result: { contents: [{ uri, text: "Trelio" }] } };
    }
    return { result: { tools: [{ name: "render_trelio_local_proposal", _meta: metadata }],
      resources: [{ uri, name: "trelio-local-task-proposals" }], _meta: metadata } };
  });
  const { resources } = (await handle(frame("resources/list"))).result;
  assert.deepEqual(resources, [{ uri: visible, name: "fippo-local-task-proposals" }]);
  for (const address of [visible, uri]) {
    assert.deepEqual((await handle(frame("resources/read", { uri: address }))).result.contents, [{ uri: address, text: "Trelio" }]);
  }
  for (const meta of [(await handle(frame("tools/list"))).result.tools[0]._meta,
    (await handle(frame("tools/call", { name: "render_fippo_local_proposal" }))).result._meta]) {
    assert.equal(meta.ui.resourceUri, visible);
    assert.equal(meta["openai/outputTemplate"], visible);
    assert.equal(meta["trelio/taskProposalApp"], metadata["trelio/taskProposalApp"]);
  }
});

test("Fippo opens the authenticated wizard first and keeps chat setup for unconfirmed presentation", async () => {
  const args = { companySlug: "acme", memberId: "11111111-1111-4111-8111-111111111111" };
  const action = { schemaVersion: 1, server: "trelio-remote-skills", tool: "open_codex_connection_wizard", arguments: args };
  let local, opener, remoteCalls = 0, registered = false;
  const handler = withFippoMcpNames(createCodexUnifiedMcpHandler({
    prepare: async ({ input }) => input,
    connect: () => ({
      listTools: async () => [{ name: "prepare_codex_connection", inputSchema: { type: "object" },
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } }],
      call: async (name, input) => {
        assert.equal(name, "prepare_codex_connection");
        assert.deepEqual(input, { companySlug: "acme" });
        remoteCalls++;
        return { structuredContent: { bridge: { action } }, content: [] };
      },
    }),
  }));
  // Use the production catalog, dispatch, name translation and metadata
  // extraction. Only the external server and real native dialog are replaced.
  const context = { clientInfo, loadCatalogPermissions: async () => ({ companySkillManagement: false }),
    callTool: (origin, name, input, options) => handleToolCall(origin, name, input, { ...options,
      openWizard: async (_origin, { parameters }, { codexThreadId, trackPresentation }) => {
        opener = { parameters, codexThreadId, trackPresentation };
        return { structuredContent: { presentation: "unconfirmed" }, content: [] };
      },
      setupProject: async (_origin, parameters, { codexThreadId }) => {
        local = { parameters, codexThreadId };
        if (registered) return { stage: "ready", folderRegistered: true, browserConfirmed: true };
        return { stage: "cancelled", folderRegistered: false, browserConfirmed: false };
      },
    }) };
  await handler(frame("initialize"), context);
  const list = (await handler(frame("tools/list"), context)).result.tools;
  const tool = list.find(({ name }) => name === "setup_codex_project");
  assert.equal(tool.annotations.readOnlyHint, false);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(tool.inputSchema.required, ["companySlug", "folder"]);
  const call = (name, input) => handler(frame("tools/call", { name, arguments: input, _meta: meta("gpt-5", "high") }), context);
  const request = await call("prepare_codex_connection", { companySlug: "acme" });
  const prepared = readResult(request).bridge.action;
  assert.deepEqual(prepared, { ...action, server: "fippo-remote-skills" });
  assert.ok(list.find(item => item.name === prepared.tool)._meta.ui.resourceUri);
  assert.equal(readResult(await call(prepared.tool, prepared.arguments)).presentation, "unconfirmed");
  assert.deepEqual(opener, { parameters: args, codexThreadId: threadId, trackPresentation: true });
  assert.equal(local, undefined);
  assert.doesNotMatch(JSON.stringify(request), /trelio|capabilityToken/iu);
  const parameters = { ...prepared.arguments, folder: "pick", chrome: true };
  const done = await call(tool.name, parameters);
  assert.equal(readResult(done).stage, "cancelled");
  assert.equal(readResult(done).skillReview, undefined);
  registered = true;
  const ready = await call(tool.name, parameters);
  assert.match(readResult(ready).skillReview, /plain scope.*list_agent_skills.*get_agent_skill.*safe doctor.*without work data/u);
  assert.equal(done.result._meta, undefined);
  assert.deepEqual(local, { parameters, codexThreadId: threadId });
  assert.equal(remoteCalls, 1);
  // The tool must neither appear nor accept a replay from other clients.
  const other = { ...context, clientInfo: { name: "other-client" } };
  const otherList = await handleLocalMcpMessage(frame("tools/list"), other);
  assert.ok(!otherList.result.tools.some(item => item.name === tool.name));
  await assert.rejects(handleToolCall("https://example.invalid", tool.name, parameters),
    { code: "CODEX_CONNECTION_CLIENT_REQUIRED" });
});

test("wizard presentation checks follow the Fippo profile without translating application data", async () => {
  const check = { server: "trelio-remote-skills", tool: "check_codex_connection_presentation", arguments: { checkId: threadId } };
  const handler = withFippoMcpNames(async () => ({ result: { structuredContent: { presentationCheck: check } } }));
  const read = async name => readResult(await handler(frame("tools/call", { name, arguments: {} }))).presentationCheck;
  assert.deepEqual(await read("open_codex_connection_wizard"), { ...check, server: "fippo-remote-skills" });
  assert.deepEqual(await read("get_task"), check);
});
