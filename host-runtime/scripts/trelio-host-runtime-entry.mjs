#!/usr/bin/env node

/**
 * Единый entrypoint independently released Trelio host runtime.
 *
 * Stable plugin shell знает только этот маленький контракт. Runtime package
 * может менять внутренние bridge, hook и MCP implementation без изменения
 * plugin manifest и без удаления Codex plugin cache, откуда уже работают
 * открытые задачи.
 */
import { fork, spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getTextDesktopProfile, isDesktopOAuthInvocation, isGenericMcpInvocation,
  requireTrelioComponentVersions, resolveTextDesktopClient } from "./trelio-component-versions.mjs";
import { isDirectModuleInvocation } from "./trelio-local-path.mjs";
import { createMcpStartupTrace } from "./trelio-mcp-startup-trace.mjs";
import { RUNTIME_HOOK_START_TIME_ENV, resolveRuntimeHookStartedAt } from "./trelio-runtime-session-limits.mjs";

const SCRIPT_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const MODE_ENTRYPOINTS = Object.freeze({
  bridge: "trelio-workspace.mjs",
  hook: "trelio-runtime-session.mjs",
  mcp: "trelio-remote-mcp.mjs",
});

export const resolveHostRuntimeInvocation = (rawArguments) => {
  const [mode, ...argumentsAfterMode] = rawArguments;
  const entrypointName = MODE_ENTRYPOINTS[mode];

  if (!entrypointName) {
    throw new Error("Fippo host runtime ожидает mode bridge, hook или mcp.");
  }

  // Kimi's generated bootstrap uses the SAME stable loader's MCP startup,
  // including its bounded foreground update and signature verification. Keep
  // the forwarded selector closed at both executable boundaries: an old
  // runtime rejects these arguments instead of entering a foreign local host.
  const codexProfile = mode === "mcp" && argumentsAfterMode.length === 2
    && argumentsAfterMode[0] === "--codex" && ["remote", "local", "unified", "fippo", "app-compat"].includes(argumentsAfterMode[1]);
  const kimiProfile = mode === "mcp" && argumentsAfterMode.length === 2
    && argumentsAfterMode[0] === "--kimi-work"
    && ["remote", "local"].includes(argumentsAfterMode[1]);
  const desktopClient = mode === "mcp" ? resolveTextDesktopClient(argumentsAfterMode) : null;
  const multiToolProfile = mode === "mcp" && argumentsAfterMode.length === 1
    && argumentsAfterMode[0] === "--multitool";
  const genericProfile = mode === "mcp" && isGenericMcpInvocation(argumentsAfterMode);
  if (mode === "mcp" && argumentsAfterMode.length && !kimiProfile && !desktopClient && !multiToolProfile && !codexProfile
    && !genericProfile && !isDesktopOAuthInvocation(argumentsAfterMode)) {
    throw new Error("TRELIO_MCP_ARGUMENTS_UNSUPPORTED");
  }

  if (mode === "bridge" && argumentsAfterMode[0] === "cloud") {
    // Выбираем каталог до загрузки bridge. UUID из list_companies служит
    // адресом профиля, полномочия даёт только подтверждённая сервером пара.
    const [, grantId, option, origin] = argumentsAfterMode;
    const loopback = argumentsAfterMode.length === 4 && option === "--origin"
      && /^http:\/\/127\.0\.0\.1:\d+$/u.test(origin);
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/u.test(grantId)
      || (argumentsAfterMode.length !== 2 && !loopback)) throw new Error("FIPPO_CLOUD_GRANT_INVALID");
    return { mode, profile: "cloud", entrypointPath: path.join(SCRIPT_DIRECTORY, MODE_ENTRYPOINTS.bridge), arguments: argumentsAfterMode };
  }

  // Keep the stable three-mode shell ABI. The dedicated plugin selects an
  // explicit bridge subprofile; neither an unknown assistant command nor a
  // missing capability may fall through to human bridge/MCP authentication.
  if (mode === "bridge" && argumentsAfterMode[0] === "assistant") {
    // The optional setup policy is closed at BOTH entry boundaries. Forward
    // only the exact installer flag; other commands, values or extra arguments
    // must still refuse before importing/spawning the assistant implementation.
    const flags=argumentsAfterMode.slice(2);
    const pluginPolicy = argumentsAfterMode[1] === "background-install" && flags.length>0 && flags.length<=2
      && flags.every(flag=>/^--auto-update-(plugin|codex)=(on|off)$/u.test(flag))
      && new Set(flags.map(flag=>flag.split('=')[0])).size===flags.length;
    if ((!pluginPolicy && argumentsAfterMode.length !== 2) || !["mcp", "mcp-direct", "standalone-install", "hook", "request", "background", "workspace",
      "background-install", "background-status", "background-start", "background-remove"].includes(argumentsAfterMode[1])) {
      throw new Error("ASSISTANT_COMMAND_UNSUPPORTED");
    }
    return { mode, profile: "assistant", entrypointPath: path.join(SCRIPT_DIRECTORY, "trelio-assistant-entry.mjs"),
      arguments: argumentsAfterMode.slice(1) };
  }

  return {
    mode,
    ...(kimiProfile ? { profile: "kimi-work" }
      : desktopClient ? { profile: desktopClient }
      : multiToolProfile ? { profile: "multitool" }
      : genericProfile ? { profile: "generic" } : {}),
    entrypointPath: path.join(SCRIPT_DIRECTORY, entrypointName),
    arguments: argumentsAfterMode,
  };
};

const assertHostRuntimeNamespace = (invocation, environment) => {
  // This marker selects storage only; it never grants OAuth or object access.
  // Check before optional maintenance as well as spawn, since both may touch
  // private state. A selector alone cannot borrow the common client's paths.
  if (invocation.profile === "kimi-work" && environment.TRELIO_WORKSPACE_CLIENT_PROFILE !== "kimi-work") {
    throw new Error("TRELIO_KIMI_PROFILE_REQUIRED");
  }
  if (invocation.profile === "multitool" && environment.TRELIO_WORKSPACE_CLIENT_PROFILE !== "multitool") {
    throw new Error("TRELIO_MULTITOOL_PROFILE_REQUIRED");
  }
  const desktop = getTextDesktopProfile(invocation.profile);
  if (desktop && environment.TRELIO_WORKSPACE_CLIENT_PROFILE !== invocation.profile) {
    throw new Error(desktop.errorPrefix + "_PROFILE_REQUIRED");
  }
};

// The public shell only knows stdio. Multiplex by accepting a separate
// owner-private Unix stream per signed entry, never by routing on a JSON-RPC
// field. Windows needs its own named-pipe ACL contract and stays dedicated.
// Pool identity includes the verified package directory, exact executable,
// registration lane and inherited environment. No environment is serialized
// to the filesystem or exchanged over the socket.
const brokerMarker = "TRELIO_INTERNAL_MCP_BROKER";
const privateDirectory = async directory => {
  try { await fs.mkdir(directory, { mode: 0o700 }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw new Error("MCP directory unavailable");
};

export const codexPoolDirectory = async (profile, environment = process.env) => {
  // macOS tmpdir can already exceed sockaddr_un. The per-UID root under
  // sticky /tmp must be a real private directory before any lookup below it.
  const root = "/tmp/fippo-mcp-" + process.getuid();
  await privateDirectory(root);
  const digest = createHash("sha256").update(JSON.stringify([import.meta.url, process.execPath, profile,
    Object.keys(environment).sort().map(key => [key, environment[key]])])).digest("hex");
  const directory = path.join(root, digest.slice(0, 40));
  await privateDirectory(directory);
  return directory;
};

const endpoint = (directory, owner) => path.join(directory, owner + ".sock");
const removeOwner = async (directory, owner) => {
  // The directory is nonempty until this one exact PID marker is removed.
  // Never unlink a successor's socket or clear a live claim by elapsed time.
  const claim = path.join(directory, "owner");
  await fs.unlink(path.join(claim, owner));
  await fs.rmdir(claim).catch(() => {});
};

const currentEndpoint = async directory => {
  const claim = path.join(directory, "owner");
  const owners = await fs.readdir(claim).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  if (!owners.length) return null;
  const [owner] = owners;
  if (owners.length !== 1 || !/^[1-9][0-9]{0,9}$/u.test(owner)) throw new Error("Invalid MCP owner");
  const address = endpoint(directory, owner);
  try { process.kill(Number(owner), 0); }
  catch (error) {
    if (error.code !== "ESRCH") throw error;
    await removeOwner(directory, owner).catch(() => {});
    await fs.unlink(address).catch(() => {});
    return null;
  }
  const stat = await fs.lstat(address);
  if (!stat.isSocket() || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw new Error("Invalid MCP socket");
  return address;
};

const startBroker = args => new Promise((resolve, reject) => {
  // A simultaneous cold start may elect another launcher. Candidates publish
  // an already listening endpoint before importing the expensive host graph.
  // They have no inherited stdio and cannot consume even one caller frame.
  const child = fork(fileURLToPath(import.meta.url), ["mcp", ...args], {
    detached: true, execPath: process.execPath, execArgv: [],
    env: { ...process.env, [brokerMarker]: "1" }, stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  child.once("error", reject);
  child.once("exit", () => reject(new Error("MCP startup ended")));
  child.once("message", () => {
    if (child.connected) child.disconnect();
    child.unref();
    resolve();
  });
});

// Only an election receipt crosses the launch pipe. A vanished initiator
// must not terminate a broker that another signed entry has already joined.
const announceBroker = status => {
  if (process.connected) process.send(status, () => {});
};

const serveSharedCodex = async (directory, profile) => {
  const owner = String(process.pid);
  const address = endpoint(directory, owner);
  const candidate = path.join(directory, owner);
  let sessions = 0, idleTimer, preservation;
  const retire = () => {
    clearTimeout(idleTimer);
    // Stop accepting before releasing ownership. A peer racing shutdown can
    // still start a dedicated host if it has not sent any bytes.
    server.close();
    void preservation?.close().catch(() => {});
    void removeOwner(directory, owner).then(() => fs.rmdir(directory)).catch(() => {});
  };
  const server = net.createServer({ allowHalfOpen: true }, socket => {
    clearTimeout(idleTimer);
    sessions++;
    // Normalize a disconnected Unix peer to the same EOF as a disappearing
    // stdin. This aborts its pending tool requests, closes its OAuth listener
    // and drains only its own saves. No connection receives a sibling's data.
    const inputStream = new PassThrough();
    socket.on("error", () => socket.destroy());
    socket.once("close", () => inputStream.end());
    socket.pipe(inputStream);
    Promise.all([import("./trelio-remote-mcp.mjs"), import("./trelio-workspace.mjs")])
      .then(([{ runCodexMcpStdioHost }, { startHumanCodexPluginPreservation }]) => runCodexMcpStdioHost({
        profile, inputStream, outputStream: socket,
        // One filesystem watcher for the exact same plugin. Its lifecycle
        // follows the last client, independently of MCP session authority.
        preservePlugin: options => {
          preservation ??= startHumanCodexPluginPreservation(options);
          return { close: () => {} };
        },
      })).catch(() => socket.destroy()).finally(() => {
        socket.end();
        if (--sessions === 0) retire();
      });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(address, resolve);
  });
  try {
    await fs.chmod(address, 0o600);
    await fs.mkdir(candidate, { mode: 0o700 });
    await fs.writeFile(path.join(candidate, owner), "", { mode: 0o600, flag: "wx" });
    // POSIX rename cannot replace another NONEMPTY directory. Unlike a PID
    // written after lock acquisition this has no partially initialized state.
    try { await fs.rename(candidate, path.join(directory, "owner")); }
    catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
      server.close();
      await fs.unlink(path.join(candidate, owner));
      await fs.rmdir(candidate);
      announceBroker("peer");
      return;
    }
    // If the initiating entry died before connecting, nobody owns this host.
    if (!sessions) idleTimer = setTimeout(retire, 5000);
    announceBroker("ready");
    const { startMirrorCacheMaintenance } = await import("./trelio-mirror-retention.mjs");
    startMirrorCacheMaintenance();
  } catch (error) {
    server.close();
    throw error;
  }
};

const connectSharedCodex = async args => {
  const directory = await codexPoolDirectory(args[1]);
  let address = await currentEndpoint(directory);
  if (!address) {
    await startBroker(args);
    address = await currentEndpoint(directory);
  }
  if (!address) throw new Error("MCP unavailable");
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(address);
    socket.once("error", reject);
    socket.once("connect", () => resolve(socket));
  });
};

const relayStdio = socket => new Promise(resolve => {
  // This is the irreversible transport boundary. Never reconnect or replay
  // after piping starts, even if the broker exits before the first response.
  socket.on("error", () => socket.destroy());
  socket.once("close", () => {
    process.stdin.unpipe(socket);
    process.stdin.pause();
    resolve(process.stdin.readableEnded ? 0 : 1);
  });
  socket.pipe(process.stdout, { end: false });
  process.stdin.pipe(socket);
});

// The launcher has already verified this immutable tree. Use the same
// entry for the lightweight relay and the dedicated compatibility path.
// Set the storage namespace before importing anything that derives paths at
// module evaluation time. Hook clocks and bridge cwd belong to other modes.
const serveMcp = async (args, { env, cwd }) => {
  delete process.env.TRELIO_HOST_RUNTIME_BRIDGE_CWD;
  delete process.env[RUNTIME_HOOK_START_TIME_ENV];
  if (env.TRELIO_WORKSPACE_CLIENT_PROFILE) process.env.TRELIO_WORKSPACE_CLIENT_PROFILE = env.TRELIO_WORKSPACE_CLIENT_PROFILE;
  process.chdir(cwd);
  const broker = process.env[brokerMarker] === "1";
  delete process.env[brokerMarker];
  // A launcher can disappear before fork initialization completes. This
  // child owns no stdio, so it must never recursively start another relay.
  if (broker && !process.connected) return 1;
  // Explicit startup tracing measures the dedicated bootstrap with its own
  // stderr and PID. A detached server must not redirect another chat's trace.
  if (process.platform !== "win32" && args[0] === "--codex"
    && !env.TRELIO_WORKSPACE_CLIENT_PROFILE && env.TRELIO_MCP_STARTUP_TRACE !== "1") {
    if (broker) return serveSharedCodex(await codexPoolDirectory(args[1]), args[1]);
    // Only connection establishment is optional. No failed MCP call, ACL
    // refusal or unknown mutation result can ever select the dedicated path.
    const socket = await connectSharedCodex(args).catch(() => null);
    if (socket) return relayStdio(socket);
  }
  const { startMirrorCacheMaintenance } = await import("./trelio-mirror-retention.mjs");
  startMirrorCacheMaintenance();
  const { runMcpProfile } = await import("./trelio-remote-mcp.mjs");
  await runMcpProfile(args);
};

export const runHostRuntime = async ({
  rawArguments = process.argv.slice(2),
  spawnProcess = spawn,
  runMcp = serveMcp,
  environment = process.env,
  startupTrace = createMcpStartupTrace({ environment }),
} = {}) => {
  const invocation = resolveHostRuntimeInvocation(rawArguments);
  assertHostRuntimeNamespace(invocation, environment);
  const isHook = invocation.mode === "hook" || invocation.profile === "assistant" && invocation.arguments[0] === "hook";
  const isMcp = invocation.mode === "mcp" || invocation.profile === "assistant" && ["mcp","mcp-direct"].includes(invocation.arguments[0]);
  // A downloaded runtime is meaningful only together with the exact shell and
  // runtime releases selected by the signed loader. Rejecting an incomplete
  // launch here keeps every child mode from inventing a stale fallback version.
  requireTrelioComponentVersions(environment);
  if (isMcp) startupTrace("runtime_entry");

  // The signed loader selects/verifies the runtime from its own immutable
  // directory. A bridge hard-gate replay must still run inside the original
  // Workspace: cwd is part of that invocation, not the downloaded package.
  // Consume the host-only handoff exactly once and only for bridge recovery;
  // hook/MCP and ordinary startup retain the established package cwd. Run ACL,
  // origin, metadata and fencing remain validated by the bridge itself.
  const handoffDirectory = environment.TRELIO_HOST_RUNTIME_BRIDGE_CWD;
  const bridgeHandoff = invocation.mode === "bridge"
    && invocation.profile !== "assistant"
    && environment.TRELIO_HOST_RUNTIME_UPDATE_REEXEC === "1"
    && handoffDirectory !== undefined;
  if (bridgeHandoff && (typeof handoffDirectory !== "string"
    || !path.isAbsolute(handoffDirectory) || handoffDirectory.includes("\0"))) {
    throw new Error("TRELIO_HOST_RUNTIME_BRIDGE_CWD must be an absolute local directory.");
  }
  const childEnvironment = { ...environment };
  if (invocation.profile === "cloud") childEnvironment.TRELIO_WORKSPACE_CLIENT_PROFILE = "cloud-" + invocation.arguments[1];
  delete childEnvironment.TRELIO_HOST_RUNTIME_BRIDGE_CWD;
  if (invocation.profile === "generic") {
    // Both halves of this connection must see the same local namespace.
    // The signed entry selects it before the child reads any credentials.
    childEnvironment.TRELIO_WORKSPACE_CLIENT_PROFILE = "generic";
  }
  if (isHook) {
    // This process also spends time importing runtime modules before spawning
    // the hook. Start at its Node bootstrap, rather than granting the child a
    // new budget. An exact upgrade replay may only retain an earlier clock.
    childEnvironment[RUNTIME_HOOK_START_TIME_ENV] = String(resolveRuntimeHookStartedAt({
      environment: environment.TRELIO_HOST_RUNTIME_UPDATE_REEXEC === "1" ? environment : {},
    }));
  } else {
    // Long-lived MCP/bridge processes must not carry an unrelated hook clock
    // into future commands or provider runtimes.
    delete childEnvironment[RUNTIME_HOOK_START_TIME_ENV];
  }

  const cwd = bridgeHandoff ? handoffDirectory : path.resolve(SCRIPT_DIRECTORY, "..");
  if (invocation.mode === "mcp") {
    const result = await runMcp(invocation.arguments, { env: childEnvironment, cwd });
    return result ?? 0;
  }

  return await new Promise((resolve, reject) => {
    // Запускаем exact Node, которым stable shell уже был запущен. Это не
    // зависит от PATH и не допускает смены runtime между loader и payload.
    const child = spawnProcess(
      process.execPath,
      [invocation.entrypointPath, ...invocation.arguments],
      {
        cwd,
        env: childEnvironment,
        shell: false,
        stdio: "inherit",
        windowsHide: true,
      },
    );
    // Marks spawn returning, not child readiness or successful initialize.
    if (isMcp) startupTrace("mcp_spawn");

    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (signal) {
        process.kill(process.pid, signal);
        return;
      }
      resolve(code ?? 1);
    });
  });
};

if (isDirectModuleInvocation(import.meta.url)) {
  Promise.resolve().then(async () => {
    // Reject invalid modes/versions before even optional cache maintenance.
    const invocation = resolveHostRuntimeInvocation(process.argv.slice(2));
    assertHostRuntimeNamespace(invocation, process.env);
    requireTrelioComponentVersions(process.env);
    // Сборщик кэша запускается до основного процесса и наследует профиль.
    // На облачной машине у него должен быть тот же каталог, что и у bridge.
    if (invocation.profile === "cloud") process.env.TRELIO_WORKSPACE_CLIENT_PROFILE = "cloud-" + invocation.arguments[1];
    if (invocation.profile === "generic") process.env.TRELIO_WORKSPACE_CLIENT_PROFILE = "generic";
    if (invocation.profile !== "assistant" && invocation.mode !== "mcp") {
      const { startMirrorCacheMaintenance } = await import("./trelio-mirror-retention.mjs");
      startMirrorCacheMaintenance();
    }
    return runHostRuntime();
  })
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error) => {
      process.stderr.write(`Fippo host runtime failed: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
