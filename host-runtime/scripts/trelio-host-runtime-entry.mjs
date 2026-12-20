#!/usr/bin/env node

/**
 * Единый entrypoint independently released Trelio host runtime.
 *
 * Stable plugin shell знает только этот маленький контракт. Runtime package
 * может менять внутренние bridge, hook и MCP implementation без изменения
 * plugin manifest и без удаления Codex plugin cache, откуда уже работают
 * открытые задачи.
 */
import { spawn } from "node:child_process";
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

// The launcher has already verified this immutable tree. Serve the transport
// here instead of retaining another Node process just to await its exit.
// Set the storage namespace before importing anything that derives paths at
// module evaluation time. Hook clocks and bridge cwd belong to other modes.
const serveMcp = async (args, { env, cwd }) => {
  delete process.env.TRELIO_HOST_RUNTIME_BRIDGE_CWD;
  delete process.env[RUNTIME_HOOK_START_TIME_ENV];
  if (env.TRELIO_WORKSPACE_CLIENT_PROFILE) process.env.TRELIO_WORKSPACE_CLIENT_PROFILE = env.TRELIO_WORKSPACE_CLIENT_PROFILE;
  process.chdir(cwd);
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
    await runMcp(invocation.arguments, { env: childEnvironment, cwd });
    return 0;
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
    if (invocation.profile !== "assistant") {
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
