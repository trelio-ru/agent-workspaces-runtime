import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { before } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { bundleHostRuntimeCrypto } from "../scripts/bundle-host-runtime-crypto.mjs";
import { workspaceActionFailureCode } from "../host-runtime/scripts/trelio-local-context.mjs";
import {
  bridgeHttpDiagnosticCode, buildBridgeHttpErrorFrame, parseBridgeHttpDiagnostic, projectRuntimeAdmissionFailure, runtimeAdmissionRecovery,
} from "../host-runtime/scripts/trelio-bridge-http-diagnostics.mjs";

const execFileAsync = promisify(execFile);
const scriptsDirectory = fileURLToPath(new URL("../host-runtime/scripts/", import.meta.url));
let installedCrypto;
before(async () => { installedCrypto = await bundleHostRuntimeCrypto(); });
const origin = "https://example.test";
const workspaceId = "33333333-3333-4333-8333-333333333333";
const runId = "44444444-4444-4444-8444-444444444444";
const skillAction = {
  schemaVersion: 1,
  operation: "skill_run",
  parameters: {
    companyId: "11111111-1111-4111-8111-111111111111",
    skillId: "example-skill",
    releaseId: "22222222-2222-4222-8222-222222222222",
    arguments: ["inspect"],
  },
};
const openAction = {
  schemaVersion: 1,
  operation: "open",
  parameters: { workspaceId, runId },
};

// Import the real facade before replacing only this disposable copy's bridge
// entrypoint. The subprocess then exercises the production execFile path without
// connecting to Trelio, resolving a provider package or reading any credentials.
const bridgeProbe = `
import fs from "node:fs/promises";
import { skillRuntimeExitError } from "./trelio-process-diagnostics.mjs";
import { buildBridgeHttpErrorFrame } from "./trelio-bridge-http-diagnostics.mjs";
await fs.appendFile(process.env.TRELIO_TEST_EXECUTIONS, "started\\n");
if (process.env.TRELIO_TEST_LAYOUT_FAILURE === "1") {
  process.stderr.write("Ошибка: " + JSON.stringify({
    code: "TRELIO_WORKSPACE_LAYOUT_MIGRATION_BLOCKED",
    message: "Старая локальная структура содержит блокирующие записи.",
    details: {
      workspaceId: process.env.TRELIO_TEST_WORKSPACE_ID,
      rootDirectory: process.env.TRELIO_TEST_LAYOUT_ROOT,
      operation: "open",
      requiredAction: "inspect_workspace_root_entries",
      automaticChangesPerformed: false,
      blockingEntries: [{
        name: "keep-me.txt",
        entryType: "file",
        reasonCode: "UNRECOGNIZED_ENTRY",
      }],
      omittedBlockingEntryCount: 0,
    },
  }) + "\\n");
  process.exitCode = 7;
} else if (process.env.TRELIO_TEST_ACTIVE_RUN_FAILURE === "1") {
  process.stderr.write("Ошибка: " + JSON.stringify({
    code: "TRELIO_WORKSPACE_ACTIVE_RUN_REQUIRED",
    message: "Для этого действия нужен открытый активный Trelio Agent Run.",
    details: {
      requiredAction: "prepare_and_open_workspace_run",
      reasonCode: "READ_ONLY_INSPECTION",
      automaticChangesPerformed: false,
    },
  }) + "\\n");
  process.exitCode = 7;
} else if (process.env.TRELIO_TEST_RUNTIME_RECOVERY_FAILURE === "1") {
  process.stderr.write("Ошибка: " + JSON.stringify({
    code: "TRELIO_PLUGIN_RESTART_REQUIRED", message: "PRIVATE_CANARY",
    details: { reason: "loaded_plugin_unavailable", requiredAction: "PRIVATE_CANARY",
      originalCode: "AGENT_WORKSPACE_HOST_RUNTIME_UPGRADE_REQUIRED", secret: "PRIVATE_CANARY" },
  }) + "\\n");
  process.exitCode = 7;
} else if (process.env.TRELIO_TEST_TRANSPORT_FAILURE === "1") {
  if (process.env.TRELIO_TEST_TRANSPORT_STYLE === "prefix") process.stderr.write("PRIVATE_CANARY warning before bridge failure\\n");
  process.stderr.write("Ошибка: " + JSON.stringify({
    code: "TRELIO_BRIDGE_TRANSPORT_FAILED",
    message: "Fippo bridge transport failed before an HTTP response.",
    details: {
      phase: "bridge_compatibility",
      causeCode: "UND_ERR_CONNECT_TIMEOUT",
      privateExtra: "private-proxy.example/secret-token",
    },
  }) + "\\n");
  if (process.env.TRELIO_TEST_TRANSPORT_STYLE === "suffix") process.stderr.write("Legacy failure after a frame\\n");
  process.exitCode = 7;
} else if (process.env.TRELIO_TEST_HTTP_STATUS) {
  process.stderr.write("PRIVATE_CANARY provider stderr\\n");
  process.stderr.write("Ошибка: " + JSON.stringify(buildBridgeHttpErrorFrame(
    Number(process.env.TRELIO_TEST_HTTP_STATUS), process.env.TRELIO_TEST_HTTP_CODE,
    "PRIVATE_CANARY original local explanation",
    process.env.TRELIO_TEST_RUNTIME_PAYLOAD ? JSON.parse(process.env.TRELIO_TEST_RUNTIME_PAYLOAD) : null,
  )) + "\\n");
  process.exitCode = 1;
} else if (process.env.TRELIO_TEST_PROVIDER_FAILURE) {
  process.stdout.write(JSON.stringify({ ok: false,
    code: process.env.TRELIO_TEST_PROVIDER_FAILURE,
    message: "PRIVATE_CANARY", details: { secret: "PRIVATE_CANARY" } }));
  if (['VISUAL_PROFILE_TOO_LARGE', 'MANAGED_SEARCH_INVALID_INPUT'].includes(process.env.TRELIO_TEST_PROVIDER_FAILURE)) {
    process.stderr.write('Ошибка: ' + JSON.stringify({
      code: 'TRELIO_SKILL_RUNTIME_EXIT_2', message: 'PRIVATE_CANARY',
      details: { failureCode: 'TRELIO_SKILL_RUNTIME_EXIT_2', operation: 'skill_run', exitCode: 2 },
    }) + '\\n');
    process.exitCode = 1;
  } else process.exitCode = 7;
} else if (process.env.TRELIO_TEST_INNER_EXIT_STYLE === "telegram-exact-read") {
  process.stdout.write("PRIVATE_CANARY stdout");
  process.stderr.write("PRIVATE_CANARY stderr\\n");
  process.stderr.write("Ошибка: " + JSON.stringify({
    code: "TRELIO_SKILL_RUNTIME_EXIT_2", message: "PRIVATE_CANARY",
    details: { failureCode: "TRELIO_SKILL_RUNTIME_EXIT_2", operation: "skill_run", exitCode: 2,
      providerCode: "TELEGRAM_EXACT_READ_UNAVAILABLE",
      diagnostic: { category: "unknown", stage: "message_lookup", nextStep: "PRIVATE_CANARY",
        automaticRetry: true, original: "PRIVATE_CANARY" } },
  }) + "\\n");
  process.exitCode = 1;
} else if (process.env.TRELIO_TEST_INNER_EXIT) {
  const style = process.env.TRELIO_TEST_INNER_EXIT_STYLE;
  process.stderr.write("PRIVATE_CANARY provider stderr\\n");
  if (style !== "") process.stderr.write("я".repeat(33000) + "\\n");
  const frame = "Ошибка: " + JSON.stringify(skillRuntimeExitError(Number(process.env.TRELIO_TEST_INNER_EXIT)));
  process.stderr.write((style === "joined" ? "foreign " : "") + frame + "\\n");
  if (style === "suffix") process.stderr.write("Later failure\\n");
  process.exitCode = 1;
} else if (process.env.TRELIO_TEST_CHILD_FAILURE === "1") {
  process.stderr.write("synthetic bridge failure");
  process.exitCode = 7;
} else {
  process.stdout.write(JSON.stringify({
    cwd: process.cwd(), executable: process.execPath, argv: process.argv.slice(2),
  }));
}
`;

const hostProbe = `
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
const options = JSON.parse(process.argv[2]);
const initialCwd = await fs.stat(".");
const entrypoint = path.join(options.pluginDirectory, "scripts", "trelio-workspace.mjs");
const { handleTrelioWorkspaceActionOperation } = await import(pathToFileURL(
  path.join(options.pluginDirectory, "scripts", "trelio-local-context.mjs"),
));
const { readDiagnosticDetail } = await import(pathToFileURL(
  path.join(options.pluginDirectory, "scripts", "trelio-diagnostic-observation.mjs"),
));
await fs.writeFile(entrypoint, ${JSON.stringify(bridgeProbe)});

// A separate host process lets POSIX remove its actual cwd inode without ever
// changing the test runner's cwd or racing another test's filesystem operations.
if (options.removeHostDirectory) await fs.rmdir(process.cwd());
if (options.removal === "plugin" || options.removal === "plugin_replaced_by_file") {
  await fs.rm(options.pluginDirectory, { recursive: true });
  if (options.removal === "plugin_replaced_by_file") {
    await fs.writeFile(options.pluginDirectory, "unavailable plugin");
  }
} else if (options.removal === "entrypoint" || options.removal === "entrypoint_directory") {
  await fs.rm(entrypoint);
  if (options.removal === "entrypoint_directory") await fs.mkdir(entrypoint);
} else if (options.removal === "before_spawn" || options.removal === "access_denied") {
  const originalStat = fs.stat;
  fs.stat = async (target, ...args) => {
    if (target === entrypoint && options.removal === "access_denied") {
      throw Object.assign(new Error("synthetic access denial"), { code: "EACCES" });
    }
    const result = await originalStat(target, ...args);
    // Make the preflight succeed, then remove the exact plugin before execFile.
    // This deterministically covers the update race without sleep-based timing.
    if (target === entrypoint && options.removal === "before_spawn") {
      await fs.rm(options.pluginDirectory, { recursive: true });
    }
    return result;
  };
}

let outcome;
const controller = new AbortController();
if (options.abortBeforeLaunch) controller.abort();
try {
  const result = await handleTrelioWorkspaceActionOperation(options.origin, options.action, {
    signal: controller.signal,
  });
  outcome = { result, child: JSON.parse(result.stdout) };
} catch (error) {
  outcome = { evidence: readDiagnosticDetail(error), error: { name: error.name, code: error.code, diagnosticCode: error.diagnosticCode, message: error.message, details: error.details } };
}
const finalCwd = await fs.stat(".");
outcome.parentCwdUnchanged = initialCwd.dev === finalCwd.dev && initialCwd.ino === finalCwd.ino;
try { outcome.parentCwd = process.cwd(); }
catch (error) { outcome.parentCwdError = error.code; }
process.stdout.write(JSON.stringify(outcome));
`;

const createFixture = async (t) => {
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-action-process-"));
  t.after(() => fs.rm(temporaryDirectory, { recursive: true, force: true }));
  // Resolve macOS /var and /private/var once so paths returned by process.cwd()
  // can be compared directly. A space also exercises the no-shell launch route.
  const root = await fs.realpath(temporaryDirectory);
  const pluginDirectory = path.join(root, "loaded plugin");
  const hostDirectory = path.join(root, "host");
  const workspaceDirectory = path.join(root, "task workspace");
  const installedScripts = path.join(pluginDirectory, "scripts");
  // The subprocess loads the deployed layout from a temporary directory
  // outside the checkout. Use the same offline codec as the signed package
  // so the fixture cannot accidentally resolve developer node_modules.
  await fs.cp(scriptsDirectory, installedScripts, {
    recursive: true,
    filter: source => !["trelio-company-encryption.mjs", "trelio-company-encryption-v2.mjs"].includes(path.basename(source)),
  });
  await fs.writeFile(path.join(installedScripts, "trelio-company-encryption.mjs"), installedCrypto);
  await fs.mkdir(hostDirectory);
  await fs.mkdir(workspaceDirectory);
  const hostPath = path.join(root, "host.mjs");
  const executionsPath = path.join(root, "executions.log");
  await fs.writeFile(hostPath, hostProbe);
  const run = async ({ childFailure = false, layoutFailure = false, activeRunFailure = false, transportFailure = false, transportStyle = "", runtimeRecoveryFailure = false, providerFailure = "", innerExit = "", innerExitStyle = "", httpStatus = "", httpCode = "", runtimePayload = null, ...options } = {}) => {
    const { stdout, stderr } = await execFileAsync(process.execPath, [
      hostPath,
      JSON.stringify({ pluginDirectory, origin, action: skillAction, ...options }),
    ], {
      cwd: hostDirectory,
      env: {
        ...process.env,
        TRELIO_TEST_EXECUTIONS: executionsPath,
        TRELIO_TEST_CHILD_FAILURE: childFailure ? "1" : "0",
        TRELIO_TEST_PROVIDER_FAILURE: providerFailure,
        TRELIO_TEST_INNER_EXIT: String(innerExit),
        TRELIO_TEST_INNER_EXIT_STYLE: innerExitStyle,
        TRELIO_TEST_HTTP_STATUS: String(httpStatus),
        TRELIO_TEST_HTTP_CODE: httpCode,
        TRELIO_TEST_RUNTIME_PAYLOAD: JSON.stringify(runtimePayload),
        TRELIO_TEST_LAYOUT_FAILURE: layoutFailure ? "1" : "0",
        TRELIO_TEST_ACTIVE_RUN_FAILURE: activeRunFailure ? "1" : "0",
        TRELIO_TEST_TRANSPORT_FAILURE: transportFailure ? "1" : "0",
        TRELIO_TEST_TRANSPORT_STYLE: transportStyle,
        TRELIO_TEST_RUNTIME_RECOVERY_FAILURE: runtimeRecoveryFailure ? "1" : "0",
        TRELIO_TEST_LAYOUT_ROOT: workspaceDirectory,
        TRELIO_TEST_WORKSPACE_ID: workspaceId,
      },
      timeout: 60_000,
      windowsHide: true,
    });
    assert.equal(stderr, "");
    const executions = await fs.readFile(executionsPath, "utf8").catch((error) => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
    return { ...JSON.parse(stdout), executions };
  };
  return { run, pluginDirectory, hostDirectory, workspaceDirectory };
};

test("Workspace bridge uses its exact loaded plugin cwd and current Node executable", async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run();
  assert.equal(outcome.error, undefined);
  assert.equal(outcome.child.cwd, fixture.pluginDirectory);
  assert.equal(outcome.child.executable, process.execPath);
  assert.deepEqual(outcome.child.argv.slice(-4), ["--origin", origin, "--", "inspect"]);
  assert.equal(outcome.parentCwd, fixture.hostDirectory);
  assert.equal(outcome.executions, "started\n");
});

test("MCP sees the inner skill exit, not the bridge CLI exit, with no action replay", async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run({ innerExit: 5 });
  assert.equal(outcome.error.code, "TRELIO_WORKSPACE_ACTION_FAILED");
  assert.equal(outcome.error.diagnosticCode, "TRELIO_SKILL_RUNTIME_EXIT_5");
  assert.equal(outcome.error.details.process.exitCode, 5);
  assert.equal(outcome.executions, "started\n");
});

test("a completed skill exit preserves a final bounded diagnostic after a long UTF-8 prelude", async (t) => {
  for (const [innerExitStyle, action, expected] of [
    ["long", skillAction, "TRELIO_SKILL_RUNTIME_EXIT_2"],
    ["long", { schemaVersion: 1, operation: "secret_skill_run",
      parameters: { grantId: workspaceId, skill: skillAction.parameters } }, "TRELIO_SKILL_RUNTIME_EXIT_2"],
    ["suffix", skillAction, "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED"],
    ["joined", skillAction, "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED"],
    ["long", openAction, "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED"],
  ]) {
    const fixture = await createFixture(t);
    const outcome = await fixture.run({ innerExit: 2, innerExitStyle, action: action.operation === "secret_skill_run"
      ? { ...action, workingDirectory: fixture.workspaceDirectory } : action });
    assert.equal(outcome.error.code, "TRELIO_WORKSPACE_ACTION_FAILED");
    assert.equal(outcome.error.diagnosticCode, expected, innerExitStyle);
    if (action.operation === "secret_skill_run") assert.equal(outcome.evidence.reason, "REFUSAL_PROTECTED");
    assert.equal(outcome.error.details.process?.exitCode, expected.endsWith("EXIT_2") ? 2 : undefined);
    assert.equal(outcome.executions, "started\n");
  }
});

test("HTTP diagnostics share the in-process projection and reject private or legacy frames", () => {
  const frame = (status, backendCode) => "Ошибка: " + JSON.stringify(
    buildBridgeHttpErrorFrame(status, backendCode, "PRIVATE_CANARY"),
  ) + "\n";
  for (const [status, backendCode, expected] of [
    [400, "PRIVATE_CANARY", "TRELIO_BACKEND_HTTP_400"],
    [401, null, "TRELIO_BACKEND_HTTP_401"],
    [403, null, "TRELIO_BACKEND_HTTP_403"],
    [404, null, "TRELIO_BACKEND_HTTP_404"],
    [409, null, "TRELIO_BACKEND_HTTP_409"],
    [429, "REQUEST_RATE_LIMITED", "TRELIO_BACKEND_HTTP_429"],
    [429, "UNKNOWN", "TRELIO_BACKEND_HTTP_429"],
    [503, null, "TRELIO_BACKEND_HTTP_5XX"],
    [422, null, "TRELIO_BACKEND_HTTP_OTHER"],
    [422, "INVALID_INPUT", "INVALID_INPUT"],
  ]) {
    assert.equal(bridgeHttpDiagnosticCode(status, backendCode), expected);
    const parsed = parseBridgeHttpDiagnostic("PRIVATE_CANARY prelude\n" + frame(status, backendCode));
    assert.deepEqual(parsed, { httpStatus: status, failureCode: expected });
    assert.doesNotMatch(JSON.stringify(parsed), /PRIVATE_CANARY/u);
    assert.equal(workspaceActionFailureCode({ code: 1, stderr: frame(status, backendCode) }, "open"), expected);
  }
  for (const stderr of [
    frame(429) + "Ошибка: legacy failure\n",
    "Ошибка: Trelio API 429: arbitrary legacy/provider prose",
    "Ошибка: " + JSON.stringify({ code: "TRELIO_BRIDGE_HTTP_ERROR", details: { httpStatus: "429" } }),
    "Ошибка: " + JSON.stringify({ code: "TRELIO_BRIDGE_HTTP_ERROR", details: { httpStatus: 429, backendCode: "PRIVATE_CANARY" } }),
    frame(200), frame(600), frame(429).replace("PRIVATE_CANARY", "я".repeat(33000)),
    frame(429).replace("PRIVATE_CANARY", "x".repeat(8200)),
  ]) {
    assert.equal(parseBridgeHttpDiagnostic(stderr), null);
    assert.equal(workspaceActionFailureCode({ code: 1, stderr }, "open"), "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED");
  }
});

test("real HTTP bridge failures preserve the action wrapper and never repeat a child", async (t) => {
  const { buildAgentDiagnosticEvent } = await import("../host-runtime/scripts/trelio-agent-diagnostics.mjs");
  for (const [httpStatus, httpCode, expected] of [
    [429, "REQUEST_RATE_LIMITED", "TRELIO_BACKEND_HTTP_429"],
    [400, "PRIVATE_CANARY", "TRELIO_BACKEND_HTTP_400"],
    [422, "INVALID_INPUT", "INVALID_INPUT"],
    [403, "", "TRELIO_BACKEND_HTTP_403"],
  ]) {
    const fixture = await createFixture(t);
    const outcome = await fixture.run({ action: openAction, httpStatus, httpCode });
    assert.equal(outcome.error.code, "TRELIO_WORKSPACE_ACTION_FAILED");
    assert.equal(outcome.error.diagnosticCode, expected);
    assert.deepEqual(outcome.error.details.http, { httpStatus, failureCode: expected });
    assert.equal(outcome.executions, "started\n", "an HTTP classification cannot replay open");
    const event = buildAgentDiagnosticEvent("continue_trelio_workspace_action", openAction, outcome.error.diagnosticCode);
    assert.equal(event.code, expected);
    assert.doesNotMatch(JSON.stringify(event), /PRIVATE_CANARY|httpStatus|backendCode/u);
  }
});

test("Workspace bridge starts when a long-lived host inherited a deleted cwd", {
  skip: process.platform === "win32" ? "Windows locks the current directory against deletion" : false,
}, async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run({ removeHostDirectory: true });
  assert.equal(outcome.error, undefined);
  assert.equal(outcome.child.cwd, fixture.pluginDirectory);
  // Node can cache the parent's old cwd string. Check the actual directory
  // removal and cwd inode, rather than relying on another process.cwd() call.
  await assert.rejects(fs.stat(fixture.hostDirectory), { code: "ENOENT" });
  assert.equal(outcome.parentCwdUnchanged, true);
  assert.equal(outcome.executions, "started\n");
});

test("Workspace bridge preserves the action's explicit working directory", async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run({ action: {
    schemaVersion: 1, operation: "status", parameters: {},
    workingDirectory: fixture.workspaceDirectory,
  } });
  assert.equal(outcome.error, undefined);
  assert.equal(outcome.child.cwd, fixture.workspaceDirectory);
  assert.equal(outcome.parentCwd, fixture.hostDirectory);
});

for (const removal of ["plugin", "plugin_replaced_by_file", "entrypoint", "entrypoint_directory", "before_spawn"]) {
  test(`Workspace bridge requires a client restart for missing loaded files: ${removal}`, async (t) => {
    const fixture = await createFixture(t);
    const outcome = await fixture.run({ removal });
    assert.equal(outcome.error?.code, "TRELIO_PLUGIN_RESTART_REQUIRED");
    assert.match(outcome.error.message, /restart.*Codex.*Claude Code/iu);
    assert.match(outcome.error.message, /reload the runtime/u);
    assert.deepEqual(outcome.error.details, {
      requiredAction: "restart_client", reason: "loaded_plugin_unavailable",
    });
    assert.equal(outcome.executions, "");
    assert.equal(outcome.parentCwd, fixture.hostDirectory);
  });
}

test("Workspace bridge does not substitute the plugin cwd for a missing task directory", async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run({ action: {
    schemaVersion: 1, operation: "status", parameters: {},
    workingDirectory: path.join(fixture.workspaceDirectory, "missing"),
  } });
  assert.equal(outcome.error?.code, "TRELIO_WORKSPACE_ACTION_FAILED");
  assert.equal(outcome.executions, "");
});

test("Workspace bridge does not classify permission denial as a removed plugin", async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run({ removal: "access_denied" });
  assert.equal(outcome.error?.code, "TRELIO_WORKSPACE_ACTION_FAILED");
  assert.equal(outcome.executions, "");
});

test("Workspace bridge preserves a child failure without restarting or replaying it", async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run({ childFailure: true });
  assert.equal(outcome.error?.code, "TRELIO_WORKSPACE_ACTION_FAILED");
  assert.equal(outcome.error.message, "synthetic bridge failure");
  assert.equal(outcome.executions, "started\n");
});

test("Workspace bridge forwards only sanitized transport diagnostics without replaying the action", async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run({ transportFailure: true });
  assert.equal(outcome.error?.code, "TRELIO_BRIDGE_TRANSPORT_FAILED");
  assert.equal(outcome.error.message, "Fippo bridge transport failed before an HTTP response.");
  assert.deepEqual(outcome.error.details, {
    operation: "skill_run",
    phase: "bridge_compatibility",
    causeCode: "UND_ERR_CONNECT_TIMEOUT",
  });
  assert.doesNotMatch(JSON.stringify(outcome.error), /private-proxy|secret-token/u);
  assert.equal(outcome.executions, "started\n");
});

test("Workspace bridge preserves the final transport frame after earlier stderr", async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run({ transportFailure: true, transportStyle: "prefix" });
  assert.equal(outcome.error?.code, "TRELIO_BRIDGE_TRANSPORT_FAILED");
  assert.equal(outcome.error.details.causeCode, "UND_ERR_CONNECT_TIMEOUT");
  assert.doesNotMatch(JSON.stringify(outcome.error), /PRIVATE_CANARY|private-proxy|secret-token/u);
  assert.equal(outcome.executions, "started\n");
});

test("Workspace bridge rejects an earlier transport frame followed by a different failure", async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run({ transportFailure: true, transportStyle: "suffix" });
  assert.equal(outcome.error?.code, "TRELIO_WORKSPACE_ACTION_FAILED");
  assert.equal(outcome.executions, "started\n");
});

test("Workspace bridge preserves actionable legacy-layout blockers across the process boundary", async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run({ action: openAction, layoutFailure: true });
  assert.equal(outcome.error?.code, "TRELIO_WORKSPACE_LAYOUT_MIGRATION_BLOCKED");
  assert.equal(outcome.error.message.includes("Старая локальная структура"), true);
  assert.deepEqual(outcome.error.details, {
    workspaceId,
    rootDirectory: fixture.workspaceDirectory,
    operation: "open",
    requiredAction: "inspect_workspace_root_entries",
    automaticChangesPerformed: false,
    blockingEntries: [{
      name: "keep-me.txt",
      entryType: "file",
      reasonCode: "UNRECOGNIZED_ENTRY",
    }],
    omittedBlockingEntryCount: 0,
  });
  assert.equal(outcome.executions, "started\n");
});

test("Workspace bridge distinguishes a missing active Run from a legacy-layout blocker", async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run({ activeRunFailure: true });
  assert.equal(outcome.error?.code, "TRELIO_WORKSPACE_ACTIVE_RUN_REQUIRED");
  assert.equal(outcome.error.message.includes("активный Fippo Agent Run"), true);
  assert.deepEqual(outcome.error.details, {
    requiredAction: "prepare_and_open_workspace_run",
    reasonCode: "READ_ONLY_INSPECTION",
    automaticChangesPerformed: false,
    operation: "skill_run",
  });
  assert.equal(Object.hasOwn(outcome.error.details, "rootDirectory"), false);
  assert.equal(outcome.executions, "started\n");
});

test("Workspace bridge preserves cancellation before checking removed plugin files", async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run({ removal: "plugin", abortBeforeLaunch: true });
  assert.equal(outcome.error?.name, "AbortError");
  assert.equal(outcome.executions, "");
});

test("Workspace failure categories never export provider content or authorize a replay", () => {
  for (const code of ["VISUAL_PROFILE_TOO_LARGE", "MAX_ASSIST_SNAPSHOT_STALE", "MAX_ASSIST_TARGET_INVALID", "MAX_ASSIST_WORKER_FAILED", "MAX_ASSIST_WORKER_START_FAILED", "MAX_ASSIST_START_TIMEOUT"]) {
    const failure = { code: 1, stdout: JSON.stringify({ ok: false, code, message: "PRIVATE_CANARY", details: { secret: "PRIVATE_CANARY" } }) };
    assert.equal(workspaceActionFailureCode(failure, "skill_run", undefined, "max-web"), code);
    if (code.startsWith("MAX_")) {
      assert.equal(workspaceActionFailureCode(failure, "skill_run", undefined, "other"), "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED");
    }
  }
  for (const stdout of [JSON.stringify({ ok: false, code: "PRIVATE_CANARY" }), JSON.stringify({ ok: true, code: "MAX_ASSIST_SNAPSHOT_STALE" }), "prefix MAX_ASSIST_SNAPSHOT_STALE", "x".repeat(65537),
    // A short JavaScript string may still exceed the UTF-8 byte budget.
    JSON.stringify({ ok: false, code: "MAX_ASSIST_SNAPSHOT_STALE", message: "я".repeat(33000) })]) {
    assert.equal(workspaceActionFailureCode({ code: 1, stdout }, "skill_run"), "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED");
  }
  assert.equal(workspaceActionFailureCode({ code: 1, stdout: JSON.stringify({ ok: false, code: "MAX_ASSIST_SNAPSHOT_STALE" }) }, "open"), "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED");
  assert.equal(workspaceActionFailureCode({ code: "ENOENT" }, "open"), "TRELIO_WORKSPACE_DIRECTORY_UNAVAILABLE");
  assert.equal(workspaceActionFailureCode({ code: "EPERM" }, "skill_run"), "TRELIO_WORKSPACE_PERMISSION_DENIED");
  assert.equal(workspaceActionFailureCode({ killed: true }, "skill_run"), "TRELIO_WORKSPACE_PROCESS_TERMINATED");
  assert.equal(workspaceActionFailureCode({ code: 1, killed: true,
    stdout: JSON.stringify({ ok: false, code: "VISUAL_PROFILE_TOO_LARGE" }) }, "skill_run"), "TRELIO_WORKSPACE_PROCESS_TERMINATED");
  const refusal = JSON.stringify({ schemaVersion: 1, state: "error", code: "VISUAL_PROFILE_TOO_LARGE", outcome: "unknown" });
  assert.equal(workspaceActionFailureCode({ code: 1, stdout: refusal }, "skill_run"), "VISUAL_PROFILE_TOO_LARGE");
  assert.equal(workspaceActionFailureCode({ code: 1, stdout: refusal }, "skill_run",
    { failureCode: "TRELIO_SKILL_RUNTIME_LEASE_EXPIRED" }), "TRELIO_SKILL_RUNTIME_LEASE_EXPIRED");
  assert.equal(workspaceActionFailureCode({ killed: true, code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" }, "skill_run"), "TRELIO_WORKSPACE_OUTPUT_LIMIT");
  const oversizedPrelude = "я".repeat(33000) + "\n";
  const skillExit = (details, message = "") => "Ошибка: " + JSON.stringify({
    code: "TRELIO_SKILL_RUNTIME_EXIT_2", message, details: {
      failureCode: "TRELIO_SKILL_RUNTIME_EXIT_2", operation: "skill_run", ...details,
    },
  }) + "\n";
  const stderr = oversizedPrelude + skillExit({});
  assert.equal(workspaceActionFailureCode({ code: 1, stderr }, "skill_run"), "TRELIO_SKILL_RUNTIME_EXIT_2");
  assert.equal(workspaceActionFailureCode({ code: 1, stderr: stderr.slice(0, -1) }, "skill_run"), "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED");
  assert.equal(workspaceActionFailureCode({ code: 1, stderr: oversizedPrelude + skillExit({ operation: "local_state" }) }, "skill_run"), "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED");
  assert.equal(workspaceActionFailureCode({ code: 1, stderr: oversizedPrelude + skillExit({}, "я".repeat(4200)) }, "skill_run"), "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED");
  assert.equal(workspaceActionFailureCode({ code: 1, killed: true, stderr }, "skill_run"), "TRELIO_WORKSPACE_PROCESS_TERMINATED");
  assert.equal(workspaceActionFailureCode({ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", stderr }, "skill_run"), "TRELIO_WORKSPACE_OUTPUT_LIMIT");
});

test("real failed skill preserves the action ABI, reports only a fixed category and is never replayed", async (t) => {
  for (const code of ["MAX_ASSIST_SNAPSHOT_STALE", "VISUAL_PROFILE_TOO_LARGE", "PRIVATE_CANARY"]) {
    const fixture = await createFixture(t);
    const action = { ...skillAction, parameters: { ...skillAction.parameters, skillId: "max-web" } };
    const outcome = await fixture.run({ action, providerFailure: code });
    assert.equal(outcome.error.code, "TRELIO_WORKSPACE_ACTION_FAILED");
    assert.equal(outcome.error.details.failureCode, code === "PRIVATE_CANARY"
      ? "TRELIO_WORKSPACE_CHILD_PROCESS_FAILED" : code);
    if (code === "VISUAL_PROFILE_TOO_LARGE") {
      assert.match(outcome.error.message, /64 МиБ.*в новом сеансе.*Перед повтором/u);
      assert.doesNotMatch(JSON.stringify(outcome.error), /PRIVATE_CANARY/u);
      assert.equal(outcome.error.diagnosticCode, "TRELIO_SKILL_RUNTIME_EXIT_2");
    } else assert.equal(outcome.error.details.failureCode, outcome.error.diagnosticCode);
    assert.equal(outcome.executions, "started\n", "classification cannot repeat a child action");
    // Local recovery may retain provider output; the telemetry serializer has
    // its own content-free boundary and receives only diagnosticCode.
    const { buildAgentDiagnosticEvent } = await import("../host-runtime/scripts/trelio-agent-diagnostics.mjs");
    const event = buildAgentDiagnosticEvent("continue_trelio_workspace_action", skillAction, outcome.error.diagnosticCode);
    assert.equal(event.code, outcome.error.diagnosticCode);
    assert.equal(JSON.stringify(event).includes("PRIVATE_CANARY"), false);
  }
});

test("workspace action exposes only closed diagnostics for a completed exact Telegram read", async (t) => {
  const fixture = await createFixture(t);
  const parameters = { ...skillAction.parameters, skillId: "telegram-mtproto",
    arguments: ["read", "--chat", "fixture", "--message-id", "42", "--context", "0"] };
  const outcome = await fixture.run({ action: { ...skillAction, parameters }, innerExitStyle: "telegram-exact-read" });
  assert.equal(outcome.error.code, "TRELIO_WORKSPACE_ACTION_FAILED");
  assert.equal(outcome.error.diagnosticCode, "TRELIO_SKILL_RUNTIME_EXIT_2");
  assert.equal(outcome.error.details.process.providerCode, "TELEGRAM_EXACT_READ_UNAVAILABLE");
  assert.deepEqual(outcome.error.details.process.diagnostic, {
    category: "unknown", stage: "message_lookup", nextStep: "verify_original_link_and_chat_access", automaticRetry: false,
  });
  assert.doesNotMatch(JSON.stringify(outcome.error), /PRIVATE_CANARY/u);
  assert.equal(outcome.executions, "started\n");
  const selectedFixture = await createFixture(t);
  const selected = await selectedFixture.run({ action: { ...skillAction, parameters: { ...parameters,
    arguments: ["--local-account", workspaceId, ...parameters.arguments] } }, innerExitStyle: "telegram-exact-read" });
  assert.deepEqual(selected.evidence, outcome.evidence);
  assert.equal(selected.error.details.process.providerCode, "TELEGRAM_EXACT_READ_UNAVAILABLE");
  assert.doesNotMatch(JSON.stringify(selected.error), /PRIVATE_CANARY/u);
  const foreignFixture = await createFixture(t);
  const foreign = await foreignFixture.run({ innerExitStyle: "telegram-exact-read" });
  assert.equal(foreign.error.details.process.providerCode, undefined);
  assert.equal(foreign.error.details.process.diagnostic, undefined);
});

test("Workspace bridge preserves runtime recovery through the subprocess boundary without replay or private stderr", async (t) => {
  const fixture = await createFixture(t);
  const outcome = await fixture.run({ runtimeRecoveryFailure: true });
  assert.equal(outcome.error.code, "TRELIO_PLUGIN_RESTART_REQUIRED");
  assert.match(outcome.error.message, /заново загрузить рантайм/u);
  assert.deepEqual(outcome.error.details, {
    reason: "loaded_plugin_unavailable", requiredAction: "restart_client",
    originalCode: "AGENT_WORKSPACE_HOST_RUNTIME_UPGRADE_REQUIRED",
  });
  assert.equal(outcome.executions, "started\n");
  assert.doesNotMatch(JSON.stringify(outcome), /PRIVATE_CANARY/u);
});

// Exercise the complete child -> final frame -> MCP path for every admission
// clock. A legacy/missing diagnosis remains unknown; no text-shaped error may
// earn context replacement, provider replay, plugin toggle or a new Run.
test("runtime admission clocks survive the real child boundary with bounded same-chat recovery", async (t) => {
  const causes = ["proof_age", "proof_clock_skew", "runtime_session_unavailable",
    "runtime_session_ended", "runtime_session_expired", "bridge_session_revoked",
    "bridge_session_expired", "source_grant_revoked", "source_grant_expired"];
  for (const expiredCause of causes) {
    const fixture = await createFixture(t);
    const runtimePayload = { reason: "expired", expiredCause, proofAgeMs: 245000,
      beforeDispatch: expiredCause === "proof_age", runtimeSessionProof: "PRIVATE_CANARY", token: "PRIVATE_CANARY" };
    const outcome = await fixture.run({ httpStatus: 409,
      httpCode: "TRELIO_RUNTIME_HOOK_REQUIRED", runtimePayload });
    assert.equal(outcome.error.code, "TRELIO_WORKSPACE_ACTION_FAILED");
    assert.equal(outcome.error.diagnosticCode, "TRELIO_RUNTIME_HOOK_REQUIRED");
    assert.deepEqual(outcome.error.details.http.runtime, {
      reason: "expired", expiredCause, proofAgeMs: 245000, beforeDispatch: expiredCause === "proof_age",
    });
    assert.deepEqual(outcome.error.details.recovery,
      runtimeAdmissionRecovery(outcome.error.details.http.runtime, "skill_run"));
    assert.equal(outcome.error.details.recovery.requiredAction,
      ["runtime_session_ended", "runtime_session_expired"].includes(expiredCause)
        ? "reload_agent_skill_in_current_chat" : "diagnose_runtime_admission");
    assert.equal(outcome.executions, "started\n", "a refused provider action is never replayed");
    assert.doesNotMatch(JSON.stringify(outcome.error), /PRIVATE_CANARY|token|runtimeSessionProof/u);
    assert.match(outcome.error.message, new RegExp(expiredCause, "u"));
  }
});

test("runtime projection keeps unknown evidence unknown and cannot change Run/Secret recovery", () => {
  assert.equal(projectRuntimeAdmissionFailure("PRIVATE_CANARY", { reason: "expired" }), null);
  assert.equal(projectRuntimeAdmissionFailure("TRELIO_RUNTIME_HOOK_REQUIRED", { reason: "PRIVATE_CANARY" }), null);
  const projected = projectRuntimeAdmissionFailure("TRELIO_RUNTIME_HOOK_REQUIRED", {
    reason: "expired", expiredCause: "PRIVATE_CANARY", proofAgeMs: "245000",
    beforeDispatch: "true", runtimeSessionId: "PRIVATE_CANARY", recovery: { automaticRetry: true },
  });
  assert.deepEqual(projected, { reason: "expired" });
  assert.equal(parseBridgeHttpDiagnostic("Ошибка: " + JSON.stringify({
    code: "TRELIO_BRIDGE_HTTP_ERROR", details: { httpStatus: 503,
      backendCode: "TRELIO_RUNTIME_HOOK_REQUIRED", runtime: { reason: "expired", expiredCause: "runtime_session_expired" } },
  })).runtime, undefined, "a non-admission status cannot earn runtime recovery");
  const runtime = { reason: "expired", expiredCause: "runtime_session_expired" };
  for (const operation of ["open", "finish", "checkpoint", "secret_skill_run"]) {
    assert.deepEqual(runtimeAdmissionRecovery(runtime, operation), {
      requiredAction: "diagnose_runtime_admission", diagnosticSkill: "trelio-diagnostics",
      automaticRetry: false, pluginToggleRequired: false, restartRequired: false,
    });
  }
  for (const reason of ["missing", "invalid", "replayed"]) {
    assert.deepEqual(projectRuntimeAdmissionFailure("TRELIO_RUNTIME_HOOK_REQUIRED", {
      reason, expiredCause: "runtime_session_expired", proofAgeMs: 20,
    }), { reason });
    assert.equal(runtimeAdmissionRecovery({ reason }, "skill_run").requiredAction, "diagnose_runtime_admission");
  }
});

test("complete failed output is attributed to its provider and never replayed", async t => {
  for (const [skillId, reason] of [["yandex-search", "MANAGED_SEARCH_INVALID_INPUT"], ["example-skill", "REFUSAL_CODE_UNREVIEWED"]]) {
    const fixture = await createFixture(t);
    const action = { ...skillAction, parameters: { ...skillAction.parameters, skillId } };
    const outcome = await fixture.run({ action, providerFailure: "MANAGED_SEARCH_INVALID_INPUT" });
    assert.equal(outcome.error.diagnosticCode, "TRELIO_SKILL_RUNTIME_EXIT_2");
    assert.deepEqual(outcome.evidence, { kind: "skill", stage: "skill_run", reason, count: 1 });
    assert.equal(outcome.executions, "started\n");
  }
});
