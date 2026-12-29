import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import path from "node:path";
import fs from "node:fs/promises";
import os from "node:os";
import { Duplex, PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import { execFile, fork, spawn, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createMcpStartupTrace } from "../host-runtime/scripts/trelio-mcp-startup-trace.mjs";
import { detectAgentRuntimeAttestation, readCodexTurnContext } from "../host-runtime/scripts/trelio-runtime-attestation.mjs";

// Устаревший запуск с сохранённой машины не должен находить второй
// исполнитель ни через общий загрузчик, ни через отдельный скрипт. Проверяем
// также автономные тестовые точки входа, которые запускали его напрямую.
test("the shared MCP and bridge ship without a separate background executor", async () => {
  const mcp = resolveHostRuntimeInvocation(["mcp"]);
  const bridge = resolveHostRuntimeInvocation(["bridge", "assistant", "mcp-direct"]);
  assert.equal(path.basename(bridge.entrypointPath), "trelio-workspace.mjs");
  await fs.access(mcp.entrypointPath);
  await fs.access(bridge.entrypointPath);
  for (const retired of [
    new URL("../host-runtime/scripts/trelio-assistant-codex.mjs", import.meta.url),
    new URL("../host-runtime/scripts/trelio-assistant-coordinator.mjs", import.meta.url),
    new URL("../host-runtime/scripts/trelio-assistant-entry.mjs", import.meta.url),
    new URL("../host-runtime/scripts/trelio-assistant-hook.mjs", import.meta.url),
    new URL("../host-runtime/scripts/trelio-assistant-inbox.mjs", import.meta.url),
    new URL("../host-runtime/scripts/trelio-assistant-private.mjs", import.meta.url),
    new URL("../host-runtime/scripts/trelio-assistant-scheduler.mjs", import.meta.url),
    new URL("../host-runtime/scripts/trelio-assistant-setup.mjs", import.meta.url),
    new URL("../host-runtime/scripts/trelio-assistant-transport.mjs", import.meta.url),
    new URL("../scripts/assistant-qa-pilot.mjs", import.meta.url),
    new URL("../tests/fixtures/assistant-company-context/backend.mjs", import.meta.url),
    new URL("../tests/fixtures/assistant-company-context/native-context.mjs", import.meta.url),
    new URL("../tests/fixtures/assistant-company-context/question-driver.mjs", import.meta.url),
    new URL("../tests/fixtures/assistant-company-context/question-provider.mjs", import.meta.url),
    new URL("../tests/fixtures/assistant-company-context/question-telegram.py", import.meta.url),
    new URL("../tests/fixtures/assistant-company-context/workspace-driver.mjs", import.meta.url),
    new URL("../tests/fixtures/assistant-native-rpc.mjs", import.meta.url),
  ]) {
    await assert.rejects(fs.lstat(retired), { code: "ENOENT" }, retired.pathname);
  }
});

test("removed MCP profiles fail before spawning a host or reading another client", async () => {
  for (const args of [["assistant"], ["gigacode"], ["gigacode", "--token"], ["unknown"]]) {
    let spawned = false;
    await assert.rejects(runHostRuntime({ rawArguments: ["mcp", ...args],
      spawnProcess: () => { spawned = true; throw new Error("must not spawn"); },
    }), /TRELIO_MCP_ARGUMENTS_UNSUPPORTED/);
    assert.equal(spawned, false);
  }
});

test("a slow current attestation is accepted only inside the observation and caller budgets", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "attestation-clock-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "fixture.jsonl");
  const payload = { turn_id: "current", model: "fixture", effort: "high" };
  await fs.writeFile(file, JSON.stringify({ type: "turn_context", payload }) + "\n");
  // Advance a synthetic clock once between opening and inspecting the file.
  // No sleep or wall-clock scheduling assumption is needed on a busy runner.
  const clock = elapsed => {
    let started = false;
    return () => { if (started) return elapsed; started = true; return 0; };
  };
  assert.deepEqual(await readCodexTurnContext(file, { now: clock(29_999) }), payload);
  assert.equal(await readCodexTurnContext(file, { now: clock(30_000) }), null);
  assert.equal(await readCodexTurnContext(file, { now: clock(40), timeoutMs: 40 }), null);
  const reason = new Error("cancelled by host");
  await assert.rejects(detectAgentRuntimeAttestation({ environment: {}, signal: AbortSignal.abort(reason),
    hookInput: { transcript_path: file, model: "fixture" } }), error => error === reason);
});

test("unsupported imported hooks cannot borrow Codex or Claude model evidence", async () => {
  const observed = await detectAgentRuntimeAttestation({
    hookInput: { session_id: "synthetic-session", model: "gpt-6.1-sol",
      effort: { level: "ultra" }, transcript_path: "/must-not-read" },
    environment: { GIGACODE_PROJECT_DIR: "/synthetic-root",
      CODEX_THREAD_ID: "inherited", CLAUDE_CODE_ENTRYPOINT: "inherited" },
  });
  assert.equal(observed.clientFamily, "other");
  assert.equal(observed.source, "unknown");
  assert.equal(observed.evidenceLevel, "unavailable");
  assert.equal(observed.modelId, null);
  assert.equal(observed.effortLevel, null);
});
import { RUNTIME_HOOK_START_TIME_ENV } from "../host-runtime/scripts/trelio-runtime-session-limits.mjs";

import {
  resolveHostRuntimeInvocation,
  relayCodexStdio,
  runHostRuntime,
  codexPoolDirectory, connectElectedCodex, connectPrivatePipe, privatePipeServer, windowsPipeRecord,
} from "../host-runtime/scripts/trelio-host-runtime-entry.mjs";

test("cloud bridge uses a separate public grant profile before loading credentials", async () => {
  const grant = "41123070-88aa-40e0-af11-d0553db33d43";
  const environment = { TRELIO_WORKSPACE_CLIENT_PROFILE: "generic", TRELIO_PLUGIN_VERSION: "3.3.4", TRELIO_HOST_RUNTIME_VERSION: "3.3.4" };
  const spawnProcess = (_command, args, { env }) => {
    assert.equal(env.TRELIO_WORKSPACE_CLIENT_PROFILE, "cloud-" + grant);
    assert.deepEqual(args.slice(1), ["cloud", grant]);
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("exit", 0));
    return child;
  };
  await runHostRuntime({ rawArguments: ["bridge", "cloud", grant], environment, spawnProcess });
  assert.equal(environment.TRELIO_WORKSPACE_CLIENT_PROFILE, "generic");
  for (const args of [[], ["../generic"], [grant, "--origin", "https://other.example"]]) {
    await assert.rejects(runHostRuntime({ rawArguments: ["bridge", "cloud", ...args], environment,
      spawnProcess: () => assert.fail("unexpected spawn") }), /FIPPO_CLOUD_GRANT_INVALID/u);
  }
});

test("only the cloud profile uses the loader's exact Fippo origin for control and encrypted routing", async () => {
  // Import afresh for every launcher profile. A previous import in this
  // process would have already selected the credential store and origin.
  const workspace = new URL("../host-runtime/scripts/trelio-workspace.mjs", import.meta.url);
  const code = `
    const api = await import(${JSON.stringify(workspace.href)});
    const origin = api.normalizeOrigin();
    const encrypted = api.resolveEncryptedDataPlaneOrigin(origin, "https://e2ee.trelio.ru");
    process.stdout.write(JSON.stringify({ origin, encrypted }));
  `;
  const cloud = "cloud-" + randomUUID();
  for (const [profile, requested, expected] of [
    [cloud, "https://fippo.to", "https://fippo.to"],
    [cloud, "", "https://trelio.ru"],
    ["generic", "https://fippo.to", "https://trelio.ru"],
    [cloud, "https://fippo.to.example", "https://trelio.ru"],
  ]) {
    const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "--eval", code],
      { env: { ...process.env, TRELIO_WORKSPACE_CLIENT_PROFILE: profile, TRELIO_ORIGIN: requested } });
    assert.deepEqual(JSON.parse(stdout), { origin: expected, encrypted: "https://e2ee.trelio.ru" });
  }
});

test("cloud bridge reveals only the public pairing and rejects a different source grant", async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "fippo-cloud-"));
  t.after(() => fs.rm(home, { force: true, recursive: true }));
  const grant = "41123070-88aa-40e0-af11-d0553db33d43";
  const pairingId = "89515d7b-03f2-475a-9722-150d16033690";
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(request.url);
    request.resume();
    response.setHeader("Content-Type", "application/json");
    if (request.url.endsWith("/bridge-pairings")) {
      response.end(JSON.stringify({ pairingId, deviceName: "Fippo Cloud", expiresAt: new Date(Date.now() + 60_000) }));
    } else if (request.url.endsWith("/exchange")) {
      response.end(JSON.stringify({ accessToken: "twb_fixture" }));
    } else {
      // A valid transport for a different connector must stop before any
      // company routing or registration, even without cached platform rules.
      response.end(JSON.stringify({ supported: true, cloudGrantId: pairingId }));
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const entry = fileURLToPath(new URL("../host-runtime/scripts/trelio-host-runtime-entry.mjs", import.meta.url));
  const run = () => new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [entry, "bridge", "cloud", grant,
      "--origin", "http://127.0.0.1:" + server.address().port], {
      cwd: home, env: { HOME: home, USERPROFILE: home, LOCALAPPDATA: home, PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot, TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
        TRELIO_PLUGIN_VERSION: "3.3.4", TRELIO_HOST_RUNTIME_VERSION: "3.3.4" },
    }, (error, stdout, stderr) => {
      try { resolve({ exit: error?.code ?? 0, result: JSON.parse(stdout), stderr }); }
      catch (parseError) { reject(parseError); }
    });
    child.stdin.on("error", reject).end(JSON.stringify({ schemaVersion: 1, operation: "setup", parameters: { companySlug: "demo" } }));
  });
  assert.deepEqual(await run(), { exit: 0, result: { status: "pairing_required", pairingId, deviceName: "Fippo Cloud" }, stderr: "" });
  assert.deepEqual(await run(), { exit: 1, result: { status: "error", code: "FIPPO_CLOUD_GRANT_MISMATCH" }, stderr: "" });
  assert.deepEqual(requests, ["/api/agent-workspaces/bridge-pairings",
    "/api/agent-workspaces/bridge-pairings/" + pairingId + "/exchange", "/api/agent-workspaces/bridge-compatibility"]);
});

test("host runtime keeps one stable three-mode entrypoint", () => {
  const bridge = resolveHostRuntimeInvocation(["bridge", "doctor", "--json"]);
  assert.equal(path.basename(bridge.entrypointPath), "trelio-workspace.mjs");
  assert.deepEqual(bridge.arguments, ["doctor", "--json"]);

  const hook = resolveHostRuntimeInvocation(["hook"]);
  assert.equal(path.basename(hook.entrypointPath), "trelio-runtime-session.mjs");
  assert.deepEqual(hook.arguments, []);

  const mcp = resolveHostRuntimeInvocation(["mcp"]);
  assert.equal(path.basename(mcp.entrypointPath), "trelio-remote-mcp.mjs");
  assert.deepEqual(mcp.arguments, []);

  assert.throws(() => resolveHostRuntimeInvocation(["unknown"]), /bridge, hook/u);
});

test("desktop stdio selectors keep the two local commands in the same private profile", () => {
  for (const client of ["mimo-desktop", "minimax-code", "opencode-desktop"]) {
    const flag = "--" + client;
    for (const lane of ["remote", "local"]) {
      assert.equal(resolveHostRuntimeInvocation(["mcp", flag, lane]).profile, client);
    }
    for (const args of [[flag], [flag, "unified"], [flag, "local", "remote"], ["--desktop-oauth", client]]) {
      assert.throws(() => resolveHostRuntimeInvocation(["mcp", ...args]), /TRELIO_MCP_ARGUMENTS_UNSUPPORTED/u);
    }
  }
});

test("desktop OAuth startup accepts only the three assigned native selectors", () => {
  for (const client of ["claude-code", "cursor", "antigravity"]) {
    assert.deepEqual(resolveHostRuntimeInvocation(["mcp", "--desktop-oauth", client]).arguments, ["--desktop-oauth", client]);
  }
  for (const args of [["mcp", "--desktop-oauth"], ["mcp", "--desktop-oauth", "codex"],
    ["mcp", "--desktop-oauth", "constructor"], ["mcp", "--desktop-oauth", "cursor", "local"]]) {
    assert.throws(() => resolveHostRuntimeInvocation(args), /TRELIO_MCP_ARGUMENTS_UNSUPPORTED/);
  }
});

test("generic remote and local MCP use one isolated namespace at the signed entry", async () => {
  for (const lane of ["remote", "local"]) {
    const rawArguments = ["mcp", "--generic", lane];
    assert.equal(resolveHostRuntimeInvocation(rawArguments).profile, "generic");
    await runHostRuntime({ rawArguments, environment: {
      TRELIO_PLUGIN_VERSION: "3.3.2", TRELIO_HOST_RUNTIME_VERSION: "3.31.4",
      TRELIO_WORKSPACE_CLIENT_PROFILE: "kimi-work",
    }, runMcp: (args, { env }) => {
      assert.deepEqual(args, ["--generic", lane]);
      assert.equal(env.TRELIO_WORKSPACE_CLIENT_PROFILE, "generic");
    } });
  }
  for (const args of [["--generic"], ["--generic", "codex"], ["--generic", "remote", "other"],
    ["--desktop-oauth", "generic"]]) {
    assert.throws(() => resolveHostRuntimeInvocation(["mcp", ...args]), /TRELIO_MCP_ARGUMENTS_UNSUPPORTED/u);
  }
});


test("host runtime rejects a production launch without exact component versions", async () => {
  let spawned = false;

  await assert.rejects(
    runHostRuntime({
      rawArguments: ["bridge", "doctor", "--json"],
      environment: {},
      spawnProcess: () => {
        spawned = true;
        return new EventEmitter();
      },
    }),
    /TRELIO_PLUGIN_VERSION and TRELIO_HOST_RUNTIME_VERSION/u,
  );
  assert.equal(spawned, false);
});

test("shared Windows transport rejects a different key before dispatch and drains the response on EOF", {
  timeout: 60_000,
}, async t => {
  // The exact same TLS code runs over a temporary Unix socket on developer
  // Macs and over a real Windows named pipe in native CI.
  const address = process.platform === "win32" ? "\\\\.\\pipe\\fippo-test-" + randomUUID()
    : "/tmp/fippo-test-" + randomUUID() + ".sock";
  const key = randomBytes(32);
  let accepted = 0;
  const server = await privatePipeServer(key, socket => {
    accepted++;
    socket.once("end", () => socket.end("finished"));
    socket.resume();
  });
  t.after(() => { server.close(); key.fill(0); });
  server.listen(address);
  await once(server, "listening");
  const mismatch = randomBytes(32);
  await assert.rejects(connectPrivatePipe(address, mismatch));
  assert.equal(mismatch.every(byte => byte === 0), true);
  assert.equal(accepted, 0);
  const clientKey = Buffer.from(key);
  const client = await connectPrivatePipe(address, clientKey);
  t.after(() => client.destroy());
  assert.equal(clientKey.every(byte => byte === 0), true);
  const response = once(client, "data");
  client.end("request");
  assert.equal((await response)[0].toString(), "finished");
  assert.equal(accepted, 1);
});

test("shared Windows broker record binds the caller to one profile and one process generation", async () => {
  // A portable, opaque lookup double tests entropy selection and readback.
  // Only the Windows process tests below use real CurrentUser DPAPI.
  const slots = new Map();
  const worker = { async dpapi(mode, entropy, input) {
    const name = entropy.toString("hex");
    if (mode === "protect") {
      const marker = randomBytes(48);
      slots.set(name, { marker, value: Buffer.from(input) });
      return marker;
    }
    const slot = slots.get(name);
    if (!slot || !input.equals(slot.marker)) throw new Error("unavailable");
    return Buffer.from(slot.value);
  } };
  const record = await windowsPipeRecord(worker, "local", "101");
  const read = await windowsPipeRecord(worker, "local", "101", record.marker);
  assert.equal(read.key.equals(record.key), true);
  assert.equal(read.address, record.address);
  assert.match(read.address, /^\\\\\.\\pipe\\fippo-mcp-[\da-f]{64}$/u);
  assert.equal(record.marker.includes(record.key), false);
  await assert.rejects(windowsPipeRecord(worker, "remote", "101", record.marker));
  await assert.rejects(windowsPipeRecord(worker, "local", "102", record.marker));
  const replacement = await windowsPipeRecord(worker, "local", "101");
  assert.notEqual(replacement.address, record.address);
  assert.equal(replacement.key.equals(record.key), false);
  await assert.rejects(windowsPipeRecord({ dpapi: async () => randomBytes(32) }, "local", "101"),
    /verification failed/u);
});

test("Unix broker closes its listener before the owner PID disappears", async () => {
  // Model the period between EOF and waitpid without relying on when the
  // test runner happens to reap the real SIGKILL fixture below.
  const refused = Object.assign(new Error("listener closed"), { code: "ECONNREFUSED" });
  const attempts = [];
  let reads = 0;
  const socket = await connectElectedCodex(
    async () => ({ owner: ++reads < 4 ? "123" : "456" }),
    async ({ owner }) => {
      attempts.push(owner);
      if (owner === "123") throw refused;
      return "new socket";
    }, async () => {});
  assert.equal(socket, "new socket");
  assert.deepEqual(attempts, ["123", "456"]);
});

test("Codex keeps a live owner and never retries a private pipe or a denied socket", async () => {
  for (const [target, code, expectedWait] of [
    [{ owner: "123" }, "ECONNREFUSED", 630],
    [{ owner: "123" }, "EACCES", 0],
    [{ address: "private pipe", key: Buffer.alloc(32) }, "ECONNREFUSED", 0],
  ]) {
    let opens = 0, wait = 0;
    const failure = Object.assign(new Error("unavailable"), { code });
    await assert.rejects(connectElectedCodex(async () => target,
      async () => { opens++; throw failure; },
      async delay => { wait += delay; }), error => error === failure);
    assert.equal(opens, 1);
    assert.equal(wait, expectedWait);
  }
});

const sharedEntry = fileURLToPath(new URL("../host-runtime/scripts/trelio-host-runtime-entry.mjs", import.meta.url));
const sharedClients = async (t, lane) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-shared-stdio-"));
  const env = { HOME: root, USERPROFILE: root, LOCALAPPDATA: root, CODEX_HOME: root, TRELIO_CONFIG_HOME: root,
    TRELIO_CACHE_HOME: root, PATH: "/usr/bin:/bin", TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
    TRELIO_PLUGIN_VERSION: "3.3.4", TRELIO_HOST_RUNTIME_VERSION: "3.42.1" };
  if (process.env.__CF_USER_TEXT_ENCODING) env.__CF_USER_TEXT_ENCODING = process.env.__CF_USER_TEXT_ENCODING;
  if (process.platform === "win32") Object.assign(env, {
    SystemRoot: process.env.SystemRoot, PATH: path.join(process.env.SystemRoot, "System32"), TEMP: root, TMP: root,
  });
  // The Windows process launcher adds mandatory OS variables. Read the
  // resulting directory from this unique fixture profile, never invent its
  // environment hash in the parent.
  const pool = async () => {
    if (process.platform !== "win32") return codexPoolDirectory(lane, env);
    const parent = path.join(root, "Fippo-MCP");
    const names = await fs.readdir(parent);
    assert.equal(names.length, 1);
    return path.join(parent, names[0]);
  };
  const clients = [];
  t.after(async () => {
    for (const { child } of clients) if (child.exitCode === null && !child.signalCode) child.kill();
    await Promise.allSettled(clients.map(c => c.closed));
    await fs.rm(root, { recursive: true, force: true });
  });
  const start = () => {
    const child = spawn(process.execPath, [sharedEntry, "mcp", "--codex", lane], { env });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const client = { child, closed: once(child, "close"), async call(method, protocolVersion) {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { protocolVersion } }) + "\n");
      return JSON.parse((await lines.next()).value);
    } };
    clients.push(client);
    return client;
  };
  return { env, start, pool };
};

// Launching the clients and handshaking with the broker precedes the measured
// retirement or replacement. Reserve a separate interval for that setup.
const brokerTransitionTimeoutMs = 30_000;
test("shared Codex host elects one private PID, handles overlapping IDs and retires on last EOF", {
  timeout: 2 * brokerTransitionTimeoutMs,
}, async t => {
  const { start, pool } = await sharedClients(t, "local");
  const pair = [start(), start()];
  const answers = await Promise.all(pair.map((client, index) => client.call("initialize", "session-" + index)));
  assert.deepEqual(answers.map(row => row.result.protocolVersion), ["session-0", "session-1"]);
  const directory = await pool();
  const claim = path.join(directory, "owner");
  const [owner] = await fs.readdir(claim);
  assert.match(owner, /^[0-9]+$/u);
  if (process.platform !== "win32") {
    assert.equal((await fs.stat(directory)).mode & 0o777, 0o700);
    assert.equal((await fs.stat(path.join(directory, owner + ".sock"))).mode & 0o777, 0o600);
  }
  const next = start();
  assert.deepEqual((await next.call("ping")).result, {});
  for (const item of pair) {
    item.child.stdin.end();
    assert.deepEqual(await item.closed, [0, null]);
    assert.deepEqual(await fs.readdir(claim), [owner]);
    assert.deepEqual((await next.call("ping")).result, {});
  }
  next.child.stdin.end();
  assert.deepEqual(await next.closed, [0, null]);
  const deadline = Date.now() + brokerTransitionTimeoutMs;
  while (Date.now() < deadline) {
    try { process.kill(Number(owner), 0); }
    catch (error) {
      if (error.code !== "ESRCH") throw error;
      await assert.rejects(fs.lstat(claim), { code: "ENOENT" });
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail("Shared broker did not stop after final EOF");
});

for (const lane of ["remote", "local"]) {
  test(`the same ${lane} stdio client recovers the lost broker without a new chat`, {
    timeout: 2 * brokerTransitionTimeoutMs,
  }, async t => {
    const { env, pool, start } = await sharedClients(t, lane);
    // Own the test process directly. Never signal a PID learned from a file.
    const fixture = fork(sharedEntry, ["mcp", "--codex", lane], {
      env: { ...env, TRELIO_INTERNAL_MCP_BROKER: "1" }, execArgv: [],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    const stopped = once(fixture, "exit");
    t.after(() => { if (fixture.exitCode === null && !fixture.signalCode) fixture.kill(); });
    const [status] = await once(fixture, "message");
    assert.equal(status, "ready");
    fixture.disconnect();
    const directory = await pool();
    const claim = path.join(directory, "owner");
    const client = start();
    if (lane === "local") {
      // Exercise the full handshake without loading a real OAuth credential.
      const hello = await client.call("initialize", "2025-06-18");
      assert.equal(hello.result.protocolVersion, "2025-06-18");
      client.child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    }
    assert.deepEqual((await client.call("ping")).result, {});
    assert.deepEqual(await fs.readdir(claim), [String(fixture.pid)]);
    fixture.kill("SIGKILL");
    await stopped;
    // Keep the original stdio process. No CLI reload, new launcher, or
    // second client is allowed to clear the stale owner on its behalf.
    // Wait for election itself. The OS can reap the dead process before
    // the launcher receives EOF. No client call may trigger this election.
    const deadline = Date.now() + brokerTransitionTimeoutMs;
    let newOwner;
    while (Date.now() < deadline) {
      try { [newOwner] = await fs.readdir(claim); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
      if (newOwner && newOwner !== String(fixture.pid)) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(newOwner && newOwner !== String(fixture.pid));
    assert.deepEqual((await client.call("ping")).result, {});
    if (process.platform !== "win32") {
      await assert.rejects(fs.lstat(path.join(directory, fixture.pid + ".sock")), { code: "ENOENT" });
    }
    client.child.stdin.end();
    assert.deepEqual(await client.closed, [0, null]);
  });
}

// Script the two sides independently: closing a socket halfway through a
// response must not close the outer stream or prepend bytes to a later frame.
const relayFixture = async (t, options = {}) => {
  const input = new PassThrough();
  const output = new PassThrough();
  const responses = [];
  createInterface({ input: output }).on("line", line => responses.push(JSON.parse(line)));
  const brokers = [];
  const open = () => {
    const received = [];
    const socket = new Duplex({
      read() {},
      write(chunk, _encoding, done) { received.push(JSON.parse(chunk)); done(); },
      final(done) { this.push(null); done(); },
    });
    brokers.push({ socket, received, send: frame => socket.push(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n") });
    return socket;
  };
  const done = relayCodexStdio(open(), async () => open(), { input, output, ...options });
  const send = frame => input.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const hello = { protocolVersion: "2025-06-18", serverInfo: { name: "test" }, capabilities: { tools: { listChanged: true } } };
  const accept = (broker, result = hello) => broker.send({ id: broker.received[0].id, result });
  t.after(async () => { input.end(); assert.equal(await done, 0); output.end(); });
  send({ method: "initialize", id: 0, params: { protocolVersion: hello.protocolVersion,
    clientInfo: { name: "codex-mcp-client" }, capabilities: {}, _meta: { note: "not retained" } } });
  await tick();
  accept(brokers[0]);
  await tick();
  send({ method: "notifications/initialized" });
  return { input, send, brokers, responses, tick, accept, hello, done };
};

test("a torn reply fails only outstanding calls, queues fresh calls once and isolates old forms", async t => {
  const { send, brokers, responses, tick, accept } = await relayFixture(t);
  const first = brokers[0];
  const tool = (id, name) => send({ method: "tools/call", id, params: { name } });
  tool("1", "create_comment");
  tool(1, "get_task");
  tool(2, "finish");
  first.send({ id: 1, result: { ok: true } });
  first.send({ id: "form", method: "elicitation/create" });
  first.socket.push('{"jsonrpc":"2.0","id":2,"result":');
  await tick();
  const oldForm = responses.at(-1).id;
  first.socket.destroy(new Error("synthetic private failure"));
  await tick();
  tool(3, "get_task");
  tool(4, "create_comment");
  send({ method: "notifications/cancelled", params: { requestId: 4 } });
  tool(5, "get_fippo_guide");
  const next = brokers[1];
  assert.equal(brokers.length, 2);
  assert.deepEqual(next.received.map(f => f.method), ["initialize"]);
  assert.equal(next.received[0].params.clientInfo.name, "codex-mcp-client");
  assert.equal(next.received[0].params._meta, undefined);
  accept(next);
  await tick();
  assert.deepEqual(next.received.map(f => f.params?.name ?? f.method),
    ["initialize", "notifications/initialized", "get_task", "get_fippo_guide"]);
  assert.deepEqual(responses.filter(f => f.error).map(f => [f.id, f.error.data.code]),
    [["1", "TRELIO_MCP_RESULT_UNKNOWN"], [2, "TRELIO_MCP_RESULT_UNKNOWN"]]);
  assert.equal(responses.filter(f => f.id === 1).length, 1);
  assert.equal(responses.some(f => f.method === "notifications/tools/list_changed"), true);
  assert.equal(responses.some(f => f.method === "notifications/cancelled" && f.params.requestId === oldForm), true);
  assert.doesNotMatch(JSON.stringify(responses), /synthetic private/);
  next.send({ id: "form", method: "elicitation/create" });
  await tick();
  const newForm = responses.at(-1).id;
  assert.notEqual(oldForm, newForm);
  send({ id: oldForm, result: { action: "accept" } });
  send({ id: newForm, result: { action: "decline" } });
  assert.deepEqual(next.received.filter(f => f.result).map(f => [f.id, f.result.action]), [["form", "decline"]]);
  next.send({ id: 5, result: { ok: true } });
  next.send({ id: 3, result: { ok: true } });
  await tick();
  assert.deepEqual(responses.slice(-2).map(f => f.id), [5, 3]);
  // A successful recovery must not exhaust the next independent outage.
  next.socket.destroy();
  await tick();
  tool(6, "get_task");
  accept(brokers[2]);
  await tick();
  assert.deepEqual(brokers[2].received.map(f => f.params?.name ?? f.method),
    ["initialize", "notifications/initialized", "get_task"]);
});

test("a failed handshake never receives work or spins, a fresh call reconnects and client EOF retires it", async t => {
  const { send, brokers, responses, tick, accept, hello, input, done } = await relayFixture(t);
  brokers[0].socket.destroy();
  await tick();
  send({ id: 1, method: "tools/call", params: { name: "finish" } });
  accept(brokers[1], { ...hello, capabilities: {} });
  await tick();
  assert.equal(responses.at(-1).error.data.code, "TRELIO_MCP_RECONNECT_FAILED");
  assert.equal(brokers[1].received.length, 1);
  assert.equal(brokers.length, 2);
  send({ id: 2, method: "ping" });
  await tick();
  accept(brokers[2]);
  await tick();
  assert.equal(brokers[2].received.at(-1).id, 2);
  brokers[2].send({ id: 2, result: {} });
  await tick();
  input.end();
  assert.equal(await done, 0);
  assert.equal(brokers.length, 3);
});

test("cold reconnect keeps unsent requests beyond ten seconds, observes cancellation and still expires", async t => {
  const { send, brokers, responses, tick } = await relayFixture(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  brokers[0].socket.destroy();
  await tick();
  send({ id: 7, method: "ping" });
  send({ id: 8, method: "ping" });
  t.mock.timers.tick(30_000);
  assert.equal(brokers[1].socket.destroyed, false);
  send({ method: "notifications/cancelled", params: { requestId: 7 } });
  t.mock.timers.tick(150_000);
  await tick();
  assert.equal(brokers[1].socket.destroyed, true);
  assert.deepEqual(brokers[1].received.map(frame => frame.method), ["initialize"]);
  assert.deepEqual(responses.filter(frame => frame.error).map(frame => [frame.id, frame.error.data.code]),
    [[8, "TRELIO_MCP_RECONNECT_FAILED"]]);
});

test("a stalled replacement is bounded and EOF during the next handshake suppresses restart", async t => {
  const { send, brokers, responses, tick, input, done } = await relayFixture(t, { initializeTimeoutMs: 40 });
  brokers[0].socket.destroy();
  await tick();
  send({ id: 9, method: "ping" });
  await once(brokers[1].socket, "close");
  assert.equal(responses.at(-1).error.data.code, "TRELIO_MCP_RECONNECT_FAILED");
  send({ id: 10, method: "ping" });
  await tick();
  input.end();
  assert.equal(await done, 0);
  assert.equal(brokers[2].socket.destroyed, true);
  assert.equal(brokers.length, 3);
});

test("signed MCP keeps both Codex lanes in the entry process through EOF", async () => {
  const environment = { TRELIO_PLUGIN_VERSION: "3.3.4", TRELIO_HOST_RUNTIME_VERSION: "3.42.1" };
  for (const args of [[], ["--codex", "local"], ["--codex", "remote"]]) {
    const phases = [];
    const code = await runHostRuntime({
      rawArguments: ["mcp", ...args], environment, startupTrace: stage => phases.push(stage),
      spawnProcess: () => assert.fail("no waiting parent"),
      runMcp: async (actual, options) => {
        assert.deepEqual(actual, args);
        assert.deepEqual(options.env, environment);
        await new Promise(setImmediate);
        phases.push("EOF");
      },
    });
    assert.equal(code, 0);
    assert.deepEqual(phases, ["runtime_entry", "EOF"]);
  }
});

test("MCP startup trace is opt-in, closed and content-free even on stderr failure", () => {
  const lines = [];
  const options = { write: line => lines.push(line), now: () => 123, uptime: () => 0.25 };
  createMcpStartupTrace({ ...options, environment: {} })("stdio_start");
  assert.deepEqual(lines, []);
  const trace = createMcpStartupTrace({ ...options, environment: { TRELIO_MCP_STARTUP_TRACE: "1" } });
  trace("private-path-or-message");
  trace("stdio_start");
  assert.deepEqual(lines.map(JSON.parse), [{ type: "trelio_mcp_startup", stage: "stdio_start",
    pid: process.pid, parentPid: process.ppid, timestampMs: 123, elapsedMs: 250 }]);
  assert.doesNotThrow(() => createMcpStartupTrace({ environment: { TRELIO_MCP_STARTUP_TRACE: "1" },
    write: () => { throw new Error("closed stderr"); } })("stdio_start"));
});

test("only an exact hook upgrade retains its earlier startup clock", async () => {
  for (const mode of ["hook", "bridge", "mcp"]) {
    for (const recovery of [false, true]) {
      let childEnvironment;
      const before = Date.now();
      await runHostRuntime({ rawArguments: [mode],
        environment: { TRELIO_PLUGIN_VERSION: "3.2.3", TRELIO_HOST_RUNTIME_VERSION: "3.8.12",
          [RUNTIME_HOOK_START_TIME_ENV]: "1000",
          ...(recovery ? { TRELIO_HOST_RUNTIME_UPDATE_REEXEC: "1" } : {}) },
        runMcp: (_args, options) => { childEnvironment = options.env; },
        spawnProcess: (_command, _args, options) => {
          childEnvironment = options.env;
          const child = new EventEmitter();
          queueMicrotask(() => child.emit("exit", 0));
          return child;
        },
      });
      if (mode !== "hook") assert.equal(childEnvironment[RUNTIME_HOOK_START_TIME_ENV], undefined);
      else if (recovery) assert.equal(childEnvironment[RUNTIME_HOOK_START_TIME_ENV], "1000");
      else {
        const startedAt = Number(childEnvironment[RUNTIME_HOOK_START_TIME_ENV]);
        assert.ok(startedAt > 1000 && startedAt <= before);
        assert.ok(startedAt <= Date.now() - process.uptime() * 1_000 + 10);
      }
    }
  }
});


test("bridge runtime recovery preserves the Run cwd once without affecting MCP or hook", async () => {
  const directory = path.resolve("synthetic workspace with spaces");
  for (const mode of ["bridge", "hook", "mcp"]) {
    let options;
    await runHostRuntime({
      rawArguments: [mode, ...(mode === "bridge" ? ["status"] : [])],
      environment: { TRELIO_PLUGIN_VERSION: "3.2.3", TRELIO_HOST_RUNTIME_VERSION: "3.8.12",
        TRELIO_HOST_RUNTIME_UPDATE_REEXEC: "1", TRELIO_HOST_RUNTIME_BRIDGE_CWD: directory },
      runMcp: (_args, input) => { options = input; },
      spawnProcess: (_command, _args, input) => {
        options = input;
        const child = new EventEmitter();
        queueMicrotask(() => child.emit("exit", 0));
        return child;
      },
    });
    assert.equal(options.cwd === directory, mode === "bridge");
    assert.equal(options.env.TRELIO_HOST_RUNTIME_BRIDGE_CWD, undefined);
  }
  for (const directory of ["relative", "", "/bad\0path"]) {
    await assert.rejects(runHostRuntime({ rawArguments: ["bridge", "finish"],
      environment: { TRELIO_PLUGIN_VERSION: "3.2.3", TRELIO_HOST_RUNTIME_VERSION: "3.8.12",
        TRELIO_HOST_RUNTIME_UPDATE_REEXEC: "1", TRELIO_HOST_RUNTIME_BRIDGE_CWD: directory },
      spawnProcess: () => assert.fail("invalid cwd must fail before bridge starts"),
    }), /absolute local directory/u);
  }
});


test("actual upgraded bridge finds Run metadata despite the loader package cwd", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-handoff-cwd-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const workspaceDirectory = path.join(directory, "run with spaces", "workspace");
  await fs.mkdir(workspaceDirectory, { recursive: true });
  // An intentionally invalid ID stops before token/network access. RUN_ID_MISSING
  // proves the actual bridge found this exact metadata; NOT_FOUND was the bug.
  await fs.writeFile(path.join(workspaceDirectory, "..", ".trelio-run.json"),
    JSON.stringify({ runId: "synthetic-invalid-run-id" }));
  const entrypoint = fileURLToPath(new URL("../host-runtime/scripts/trelio-host-runtime-entry.mjs", import.meta.url));
  const environment = { ...process.env, HOME: directory, USERPROFILE: directory,
    LOCALAPPDATA: path.join(directory, "local"), XDG_CACHE_HOME: path.join(directory, "cache"),
    CODEX_HOME: path.join(directory, "codex"), TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
    TRELIO_PLUGIN_VERSION: "3.2.3", TRELIO_HOST_RUNTIME_VERSION: "3.8.12",
    TRELIO_HOST_RUNTIME_UPDATE_REEXEC: "1", TRELIO_HOST_RUNTIME_BRIDGE_CWD: workspaceDirectory };
  for (const handoff of [false, true]) {
    const env = { ...environment };
    if (!handoff) delete env.TRELIO_HOST_RUNTIME_BRIDGE_CWD;
    await assert.rejects(promisify(execFile)(process.execPath, [entrypoint, "bridge", "status"], {
      // The stable loader changes cwd to the signed package on every launch.
      cwd: path.dirname(path.dirname(entrypoint)), env, timeout: 60_000,
    }), error => {
      assert.match(error.stderr, handoff ? /RUN_ID_MISSING/u : /RUN_METADATA_NOT_FOUND/u);
      assert.doesNotMatch(error.stderr, /BRIDGE_SESSION|token|Keychain/u);
      return true;
    });
  }
});
