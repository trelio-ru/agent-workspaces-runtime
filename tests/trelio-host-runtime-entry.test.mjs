import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import path from "node:path";
import fs from "node:fs/promises";
import os from "node:os";
import { createInterface } from "node:readline";
import { execFile, fork, spawn, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createMcpStartupTrace } from "../host-runtime/scripts/trelio-mcp-startup-trace.mjs";
import { detectAgentRuntimeAttestation } from "../host-runtime/scripts/trelio-runtime-attestation.mjs";

test("removed MCP profiles fail before spawning a host or reading another client", async () => {
  for (const args of [["gigacode"], ["gigacode", "--token"], ["unknown"]]) {
    let spawned = false;
    await assert.rejects(runHostRuntime({ rawArguments: ["mcp", ...args],
      spawnProcess: () => { spawned = true; throw new Error("must not spawn"); },
    }), /TRELIO_MCP_ARGUMENTS_UNSUPPORTED/);
    assert.equal(spawned, false);
  }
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
  runHostRuntime,
  codexPoolDirectory, connectPrivatePipe, privatePipeServer, windowsPipeRecord,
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

test("assistant bridge profile selects its own entrypoint and rejects unknown commands before spawn", () => {
  for (const command of ["mcp", "hook", "request", "background", "background-install", "background-status", "background-start", "background-remove"]) {
    const invocation = resolveHostRuntimeInvocation(["bridge", "assistant", command]);
    assert.equal(invocation.profile, "assistant");
    assert.equal(path.basename(invocation.entrypointPath), "trelio-assistant-entry.mjs");
    assert.deepEqual(invocation.arguments, [command]);
  }
  for (const args of [["bridge", "assistant"], ["bridge", "assistant", "login"],
    ["bridge", "assistant", "mcp", "--human"]]) {
    assert.throws(() => resolveHostRuntimeInvocation(args), /ASSISTANT_COMMAND_UNSUPPORTED/);
  }
});

test("assistant hook retains the hook clock and never consumes a human Run cwd handoff", async () => {
  let observed;
  await runHostRuntime({ rawArguments: ["bridge", "assistant", "hook"],
    environment: { TRELIO_PLUGIN_VERSION: "3.2.3", TRELIO_HOST_RUNTIME_VERSION: "3.8.12",
      TRELIO_HOST_RUNTIME_UPDATE_REEXEC: "1", TRELIO_HOST_RUNTIME_BRIDGE_CWD: path.resolve("human-run"),
      [RUNTIME_HOOK_START_TIME_ENV]: "1000" },
    spawnProcess: (_command, args, options) => {
      observed = { args, options };
      const child = new EventEmitter(); queueMicrotask(() => child.emit("exit", 0)); return child;
    },
  });
  assert.equal(observed.options.env[RUNTIME_HOOK_START_TIME_ENV], "1000");
  assert.equal(observed.options.env.TRELIO_HOST_RUNTIME_BRIDGE_CWD, undefined);
  assert.notEqual(observed.options.cwd, path.resolve("human-run"));
  assert.deepEqual(observed.args.slice(1), ["hook"]);
});

test("assistant installer policy crosses the signed runtime entry and the managed setup boundary", async () => {
  const { runAssistantEntry } = await import("../host-runtime/scripts/trelio-assistant-entry.mjs");
  for (const enabled of [true, false]) {
    let received, setup, output = "";
    await runHostRuntime({ rawArguments: ["bridge", "assistant", "background-install", `--auto-update-plugin=${enabled ? "on" : "off"}`],
      environment: { TRELIO_PLUGIN_VERSION: "3.2.4", TRELIO_HOST_RUNTIME_VERSION: "3.21.1" },
      spawnProcess: (_command, args) => {
        received = args;
        const child = new EventEmitter(); queueMicrotask(() => child.emit("exit", 0)); return child;
      },
    });
    assert.equal(path.basename(received[0]), "trelio-assistant-entry.mjs");
    await runAssistantEntry(received.slice(1), {
      createBackground: async () => async (operation, options) => { setup = { operation, options }; return { installed: true }; },
      output: { write: text => { output += text; } },
    });
    assert.deepEqual(setup, { operation: "install", options: { autoUpdatePlugin: enabled } });
    assert.deepEqual(JSON.parse(output), { installed: true });
  }
  for (const args of [
    ["background-start", "--auto-update-plugin=on"], ["background-install", "--auto-update-plugin=true"],
    ["background-install", "--auto-update-plugin=on", "extra"], ["background-install", "--auto-update-plugin=off", "--auto-update-plugin=on"],
  ]) {
    let spawned = false;
    await assert.rejects(runHostRuntime({ rawArguments: ["bridge", "assistant", ...args],
      spawnProcess: () => { spawned = true; throw Error("must not spawn"); },
    }), /ASSISTANT_COMMAND_UNSUPPORTED/);
    assert.equal(spawned, false);
  }
});

test('Desktop policy override crosses BOTH entry boundaries separately and rejects duplicate/foreign flags',async()=>{
  const {runAssistantEntry}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  for(const flags of [['--auto-update-codex=on'],['--auto-update-codex=off'],['--auto-update-plugin=on','--auto-update-codex=on']]){
    const route=resolveHostRuntimeInvocation(['bridge','assistant','background-install',...flags]);let actual;
    await runAssistantEntry(route.arguments,{createBackground:async()=>async(operation,options)=>{actual={operation,options};return {};},output:{write:()=>{}}});
    assert.equal(actual.operation,'install');assert.equal(actual.options.autoUpdateCodex,flags[0].endsWith('=off')?false:true);
    assert.equal(actual.options.autoUpdatePlugin,flags.length===2?true:undefined);
  }
  for(const flags of [['--auto-update-codex=true'],['--auto-update-codex=on','--auto-update-codex=off'],['--auto-update-codex=on','extra']]){
    assert.throws(()=>resolveHostRuntimeInvocation(['bridge','assistant','background-install',...flags]),/COMMAND_UNSUPPORTED/);
    await assert.rejects(runAssistantEntry(['background-install',...flags]),/COMMAND_UNSUPPORTED/);
  }
});

test("actual runtime assistant MCP discovers setup and broken hooks deny without human auth", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-assistant-entry-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("../host-runtime/scripts/trelio-host-runtime-entry.mjs", import.meta.url));
  const env = { ...process.env, HOME: directory, USERPROFILE: directory,
    LOCALAPPDATA: path.join(directory, "local"), XDG_CACHE_HOME: path.join(directory, "cache"),
    CODEX_HOME: path.join(directory, "codex"), TRELIO_PLUGIN_VERSION: "3.2.3", TRELIO_HOST_RUNTIME_VERSION: "3.8.12" };
  const input = [{ jsonrpc: "2.0", id: 1, method: "initialize" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" }].map(JSON.stringify).join("\n") + "\n";
  const mcp = spawnSync(process.execPath, [entry, "bridge", "assistant", "mcp"], { env, input, encoding: "utf8", timeout: 20_000 });
  assert.equal(mcp.status, 0, mcp.stderr);
  const messages = mcp.stdout.trim().split("\n").map(JSON.parse);
  assert.equal(messages[0].result.serverInfo.name, "trelio-assistant");
  assert.deepEqual(messages[1].result.tools.map(tool => tool.name),
    ["begin_assistant_setup", "finish_assistant_setup", "get_assistant_setup_status", "install_assistant_background", "get_assistant_background_status", "start_assistant_background"]);
  const hook = spawnSync(process.execPath, [entry, "bridge", "assistant", "hook"], { env, input: "invalid", encoding: "utf8", timeout: 20_000 });
  assert.equal(hook.status, 0, hook.stderr);
  assert.equal(JSON.parse(hook.stdout).hookSpecificOutput.permissionDecision, "deny");
  assert.deepEqual(await fs.readdir(directory), [], "discovery/denial must not create private state or mutate human configuration");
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
  timeout: 15_000,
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

test("shared Codex host elects one private PID, handles overlapping IDs and retires on last EOF", {
  timeout: 30_000,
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
  for (let tries = 0; tries < 100; tries++) {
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

test("lost remote host closes its pipe without reconnect and a new client recovers the stale claim", {
  timeout: 30_000,
}, async t => {
  const { env, pool, start } = await sharedClients(t, "remote");
  // Own the test process directly. Never signal a PID learned from a file.
  const fixture = fork(sharedEntry, ["mcp", "--codex", "remote"], {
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
  assert.deepEqual((await client.call("ping")).result, {});
  assert.deepEqual(await fs.readdir(claim), [String(fixture.pid)]);
  fixture.kill("SIGKILL");
  await stopped;
  assert.deepEqual(await client.closed, [1, null]);
  assert.deepEqual(await fs.readdir(claim), [String(fixture.pid)]);
  const replacement = start();
  assert.deepEqual((await replacement.call("ping")).result, {});
  const [newOwner] = await fs.readdir(claim);
  assert.notEqual(newOwner, String(fixture.pid));
  if (process.platform !== "win32") {
    await assert.rejects(fs.lstat(path.join(directory, fixture.pid + ".sock")), { code: "ENOENT" });
  }
  replacement.child.stdin.end();
  assert.deepEqual(await replacement.closed, [0, null]);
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
      cwd: path.dirname(path.dirname(entrypoint)), env, timeout: 20_000,
    }), error => {
      assert.match(error.stderr, handoff ? /RUN_ID_MISSING/u : /RUN_METADATA_NOT_FOUND/u);
      assert.doesNotMatch(error.stderr, /BRIDGE_SESSION|token|Keychain/u);
      return true;
    });
  }
});
