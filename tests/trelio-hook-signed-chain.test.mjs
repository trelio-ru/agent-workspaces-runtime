import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stageHostRuntime, packHostRuntime } from "../scripts/build-host-runtime-package.mjs";
import { pluginDirectory } from "./test-layout.mjs";
import {
  buildAgentSkillPackage,
  resolveWorkspaceBridgeConfigDirectory,
  writePrivateJsonFile,
} from "../host-runtime/scripts/trelio-workspace.mjs";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

const runProcess = (program, args, environment, input) => new Promise((resolve, reject) => {
  const child = spawn(program, args, {
    env: environment, shell: false, windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"], timeout: 35_000,
  });
  const stdout = [];
  const stderr = [];
  child.stdout.on("data", (chunk) => stdout.push(chunk));
  child.stderr.on("data", (chunk) => stderr.push(chunk));
  child.once("error", reject);
  child.once("close", (code, signal) => resolve({
    code, signal,
    stdout: Buffer.concat(stdout).toString("utf8"),
    stderr: Buffer.concat(stderr).toString("utf8"),
  }));
  child.stdin.end(typeof input === "string" || input === undefined ? input : JSON.stringify(input));
});

test("stable loader reaches the signed package for legacy hooks, Codex diagnostics, and Claude Local MCP", async (t) => {
  const temporaryHome = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-signed-hook-"));
  t.after(() => fs.rm(temporaryHome, { recursive: true, force: true }));
  const launcherPluginDirectory = path.join(temporaryHome, "plugin-alias");
  await fs.symlink(pluginDirectory, launcherPluginDirectory, process.platform === "win32" ? "junction" : "dir");
  const packagePath = path.join(temporaryHome, "runtime.skillpkg");
  const built = await runProcess(process.execPath, [
    path.join(repositoryRoot, "scripts/build-host-runtime-package.mjs"),
    "--runtime-version", "0.0.0", "--output", packagePath,
  ], process.env);
  assert.equal(built.code, 0, built.stderr);
  const packageBytes = await fs.readFile(packagePath);
  const signingKey = crypto.generateKeyPairSync("ed25519");
  const descriptor = {
    schemaVersion: 1,
    runtime: {
      runtimeVersion: "0.0.0", minimumRuntimeVersion: "0.0.0", minimumPluginVersion: "3.0.0",
      packageSha256: crypto.createHash("sha256").update(packageBytes).digest("hex"),
      packageSizeBytes: packageBytes.length,
      packageUrl: "/fixture.skillpkg",
      packageSignature: crypto.sign(null, packageBytes, signingKey.privateKey).toString("base64"),
      signingPublicKeySpki: signingKey.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    },
  };
  let downloads = 0;
  const server = createServer((request, response) => {
    if (request.url.startsWith("/api/agent-workspaces/host-runtime/current?")) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(descriptor));
    } else if (request.url === "/fixture.skillpkg") {
      downloads += 1;
      response.end(packageBytes);
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const hooks = JSON.parse(await fs.readFile(path.join(pluginDirectory, "hooks/hooks.json"), "utf8"));
  const definition = hooks.hooks.PreToolUse[0].hooks[0];
  const systemRoot = process.env.SystemRoot || "C:\\Windows";
  const windowsPowerShell = path.join(systemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
  const command = process.platform === "win32" ? definition.commandWindows : definition.command;
  const shells = process.platform === "win32" ? [
    { name: "cmd.exe", program: process.env.ComSpec || path.join(systemRoot, "System32/cmd.exe"), args: ["/d", "/s", "/c", command] },
    { name: "Windows PowerShell", program: windowsPowerShell, args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command] },
  ] : [{ name: "POSIX", program: "/bin/sh", args: ["-c", command] }];
  if (process.platform === "win32") {
    const pwsh = spawnSync(path.join(systemRoot, "System32/where.exe"), ["pwsh.exe"], { encoding: "utf8" });
    assert.equal(pwsh.status, 0, "PowerShell 7 must be installed on Windows CI");
    shells.push({ name: "PowerShell 7", program: pwsh.stdout.trim().split(/\r?\n/u)[0], args: ["-NoProfile", "-Command", command] });
  }

  for (const [index, shell] of shells.entries()) {
    await t.test(shell.name, async (shellTest) => {
      const physicalHome = path.join(temporaryHome, `physical-${index}`);
      const home = path.join(temporaryHome, `home-${index}`);
      await fs.mkdir(physicalHome);
      // Windows junctions do not require Developer Mode/admin symlink rights.
      // An aliased cache parent is supported; package entries themselves must
      // still be real, digest-verified files. This deterministically reproduces
      // argv[1] versus import.meta.url spelling differences on all three OSes.
      await fs.symlink(physicalHome, home, process.platform === "win32" ? "junction" : "dir");
      const sessionId = crypto.randomUUID();
      const runtimeSessionId = crypto.randomUUID();
      const environment = {
        ...process.env,
        HOME: home, USERPROFILE: home, LOCALAPPDATA: path.join(home, "AppData/Local"),
        XDG_CONFIG_HOME: path.join(home, ".config"), CODEX_HOME: path.join(home, ".codex"),
        CODEX_THREAD_ID: sessionId, CODEX_MCP_NODE_PATH: process.execPath,
        CLAUDE_PLUGIN_ROOT: launcherPluginDirectory, PLUGIN_ROOT: launcherPluginDirectory,
        TRELIO_ORIGIN: origin, TRELIO_WORKSPACE_ORIGIN: origin,
        TRELIO_HOST_RUNTIME_DISABLE_AUTO_UPDATE: "1",
        TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
        CLAUDE_CODE_ENTRYPOINT: "", CLAUDE_EFFORT: "",
      };
      // Only fixture metadata and package bytes are served over loopback. This
      // builds and verifies actual runtime source, rather than replacing the
      // stable loader with a child-process stub as launcher-only tests do.
      const installed = await runProcess(process.execPath, [
        fileURLToPath(new URL("../mcp/scripts/trelio-host-runtime-loader.mjs", import.meta.url)), "__update",
      ], environment);
      assert.equal(installed.code, 0, installed.stderr);
      // Из checkout рантайма доступны только fippo.mjs и mcp/scripts.
      // Настоящий подписанный установщик должен вернуть рабочие регистрации
      // для обоих клиентов без marketplace, клиентских манифестов и hooks.
      if (index === 0) for (const client of ["cursor", "antigravity"]) {
        const cli = fileURLToPath(new URL("../fippo.mjs", import.meta.url));
        const reply = await runProcess(process.execPath, [cli, "bridge", client, "install"], environment);
        assert.equal(reply.code, 0, reply.stderr);
        const { mcpServers } = JSON.parse(reply.stdout);
        const remote = mcpServers.fippo, local = mcpServers["fippo-remote-skills"];
        assert.equal(remote.args[0], local.args[0]);
        assert.deepEqual(remote.args.slice(1), ["mcp", "--desktop-oauth", client]);
        assert.deepEqual(local.args.slice(1), ["mcp"]);
        for (const server of [remote, local]) {
          assert.deepEqual(server.env, { FIPPO_MCP_NAMES: "1", ...(client === "antigravity" && { TRELIO_WORKSPACE_CLIENT_PROFILE: client }) });
          const request = { jsonrpc: "2.0", id: 9, method: "initialize", params: {
            protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: client, version: "1" },
          } };
          const init = await runProcess(server.command, server.args, { ...environment, ...server.env },
            JSON.stringify(request) + "\n");
          assert.equal(init.code, 0, init.stderr);
          assert.ok(JSON.parse(init.stdout).result?.serverInfo, init.stdout);
        }
      }
      // Qualify the native bootstrap against the actual signed package too.
      // Source-only imports would miss a renamed/omitted entry or the frozen
      // package inventory ceiling. Loading exports must not request OAuth.
      const nativeInstall = await runProcess(process.execPath, [
        fileURLToPath(new URL("../mcp/scripts/trelio-host-runtime-loader.mjs", import.meta.url)), "bridge", "deepseek", "install",
      ], environment);
      assert.equal(nativeInstall.code, 0, nativeInstall.stderr);
      const nativeDirectory = JSON.parse(nativeInstall.stdout).bundleDirectory;
      const nativeLoad = await runProcess(process.execPath, ["--input-type=module", "-e",
        "import assert from 'node:assert/strict'; import {pathToFileURL} from 'node:url'; const m=await import(pathToFileURL(process.argv[1]).href); assert.equal(m.name,'trelio-deepseek-harness'); assert.equal(typeof m.apply,'function'); process.stdout.write('native-loaded');",
        path.join(nativeDirectory, "index.mjs"),
      ], environment);
      assert.equal(nativeLoad.code, 0, nativeLoad.stderr);
      assert.equal(nativeLoad.stdout, "native-loaded");
      const config = resolveWorkspaceBridgeConfigDirectory({ environment, homeDirectory: home });
      if (index === 0) await shellTest.test("the signed package loads every watch adapter and the standalone MultiTool extension", async () => {
        // A source import cannot prove that lazy transports survived packaging.
        // Run against the verified installation in its own HOME. The synthetic
        // SDK only supplies a project and a session, with no real prompt.
        const scripts = path.join(config, "host-runtimes", "0.0.0", descriptor.runtime.packageSha256, "scripts");
        const probe = await runProcess(process.execPath, ["--input-type=module", "-e", `
          import assert from "node:assert/strict";
          import fs from "node:fs/promises";
          import path from "node:path";
          import { pathToFileURL } from "node:url";
          const load = name => import(pathToFileURL(path.join(process.argv[1], name + ".mjs")).href);
          for (const [client, entry] of Object.entries({
            codex: "codexSubscriptionDelivery", claude: "claudeSubscriptionDelivery",
            opencode: "openCodeSubscriptionDelivery", deepseek: "deepseekSubscriptionDelivery",
            antigravity: "antigravityDelivery",
          })) assert.ok((await load("trelio-subscription-" + client))[entry], entry);
          const { buildMultiToolExtensionSource, MULTITOOL_CHAT_RECEIPT_FIELD } = await load("trelio-folder-onboarding");
          const { ensurePrivateDirectory, consumeMultiToolSkillCallReceipt } = await load("trelio-workspace");
          const folder = await fs.realpath(process.argv[2]);
          const directory = path.join(folder, "receipts");
          await ensurePrivateDirectory(directory);
          const code = buildMultiToolExtensionSource(directory, folder, process.env.TRELIO_ORIGIN);
          const extension = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
          const sessionID = "ses_SignedFixture";
          const scope = { companySlug: "fixture", projectSlug: "demo" };
          const unexpected = () => assert.fail("observation must not send a prompt");
          const hooks = extension.createTrelioMultiToolExtension({ client: { session: {
            get: async () => ({ data: { id: sessionID, directory: folder } }),
            status: unexpected, message: unexpected, promptAsync: unexpected,
          } } }, scope, "fippo");
          try {
            const input = { schemaVersion: 1, operation: "skill_run",
              parameters: { skillId: "telegram-mtproto", arguments: ["watch", "list"] } };
            const args = structuredClone(input);
            await hooks["tool.execute.before"]({ sessionID, callID: "fixture",
              tool: "fippo_continue_fippo_workspace_action" }, { args });
            const chat = await consumeMultiToolSkillCallReceipt(args[MULTITOOL_CHAT_RECEIPT_FIELD],
              input, { directory, chatOpen: true });
            assert.deepEqual(chat, { sessionId: sessionID, directory: folder, scope });
          } finally {
            await hooks.event({ event: { type: "server.instance.disposed", properties: { directory: folder } } });
          }
          process.stdout.write("watch-loaded");
        `, scripts, physicalHome], environment);
        assert.equal(probe.code, 0, probe.stderr);
        assert.equal(probe.stdout, "watch-loaded");
      });
      const pointerPath = path.join(config, "host-runtimes/current.json");
      const pointerBefore = await fs.readFile(pointerPath, "utf8");
      if (index === 0) for (const [server, profile] of [["fippo-runtime", "fippo"], ["trelio-runtime", "unified"]]) {
        await shellTest.test(`the install receipt diagnoses a broken MCP command for ${server}`, async diagnostics => {
          const codexHome = path.join(home, `doctor's profile ${profile}`);
          // A disabled plugin marks a profile that may own historical App
          // cards. Let the signed installer choose its actual registrations.
          if (server === "trelio-runtime") {
            await fs.mkdir(codexHome);
            await fs.writeFile(path.join(codexHome, "config.toml"),
              '[plugins."trelio-agent-workspaces@trelio-plugins"]\nenabled = false\n');
          }
          const standalone = await runProcess(process.execPath, [
            fileURLToPath(new URL("../mcp/scripts/trelio-host-runtime-loader.mjs", import.meta.url)), "bridge", "codex", "install",
          ], { ...environment, CODEX_HOME: codexHome });
          assert.equal(standalone.code, 0, standalone.stderr);
          const { configurationPath, diagnosticCommand, serverName, compatibilityServerNames } = JSON.parse(standalone.stdout);
          assert.equal(serverName, "fippo-runtime");
          assert.deepEqual(compatibilityServerNames, server === "trelio-runtime"
            ? ["trelio-runtime", "trelio-runtime-local"] : undefined);
          assert.equal(configurationPath, path.join(codexHome, "config.toml"));
          const diagnose = () => runProcess(diagnosticCommand.command, diagnosticCommand.args, environment);
          const healthy = await diagnose();
          assert.equal(healthy.code, 0, healthy.stderr);
          const healthyReport = JSON.parse(healthy.stdout);
          assert.equal(healthyReport.configuration.path, configurationPath);
          assert.equal(healthyReport.configuration.status, "configured");
          assert.equal(healthyReport.hostRuntime.loadedVersion, "0.0.0");

          // Break the visible server in a fresh profile, then the hidden
          // unified alias in a migrated one. Doctor must name the actual
          // broken entry without changing the other registrations.
          const healthyConfig = await fs.readFile(configurationPath, "utf8");
          if (profile === "unified") await diagnostics.test("signed runtime migrates on initialize and honors each saved launcher", async () => {
            // An active stdio client keeps stdin open. Closing it alongside
            // initialize deliberately cancels a still-pending migration.
            // Exercise the installed loader, package and broker, including
            // the aliased HOME. No production credentials or tools are used.
            const env = { ...environment, CODEX_HOME: codexHome };
            for (const key of ["CLAUDE_PLUGIN_ROOT", "PLUGIN_ROOT", "TRELIO_WORKSPACE_DISABLE_AUTO_UPDATE",
              "FIPPO_CODEX_APP_HISTORY", "TRELIO_WORKSPACE_CLIENT_PROFILE", "CLAUDE_ENV_FILE"]) delete env[key];
            const previous = healthyConfig.slice(healthyConfig.indexOf("[mcp_servers.trelio-runtime]"))
              .replace('env.FIPPO_CODEX_APP_HISTORY = "1"\n', "")
              .replace('["direct","deferred","code_mode"]', "[]");
            await fs.writeFile(configurationPath, previous);
            const args = JSON.parse(previous.match(/^args = (.*)$/mu)[1]);
            const frame = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize",
              params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "codex-mcp-client" } } }) + "\n";
            const child = spawn(diagnosticCommand.command, args, { env, windowsHide: true, timeout: 35_000 });
            const closed = once(child, "close");
            let stdout = "", stderr = "";
            child.stdout.on("data", chunk => { stdout += chunk; });
            child.stderr.on("data", chunk => { stderr += chunk; });
            child.stdin.write(frame);
            let updated = previous;
            try {
              while (updated === previous && child.exitCode === null && child.signalCode === null) {
                await new Promise(resolve => setTimeout(resolve, 50));
                updated = await fs.readFile(configurationPath, "utf8");
              }
            } finally {
              child.stdin.end();
              assert.equal((await closed)[0], 0, stderr);
            }
            assert.match(JSON.parse(stdout).result.instructions, /mcp__trelio_runtime/u);
            assert.match(updated, /env\.FIPPO_CODEX_APP_HISTORY = "1"/u);
            const next = JSON.parse(updated.split("[mcp_servers.fippo-runtime]")[1].match(/^args = (.*)$/mu)[1]);
            assert.deepEqual(next, [args[0], "mcp", "--codex", "fippo"]);
            const visible = await runProcess(diagnosticCommand.command, next, env, frame);
            const hidden = await runProcess(diagnosticCommand.command, args, { ...env, FIPPO_CODEX_APP_HISTORY: "1" }, frame);
            assert.equal(visible.code, 0, visible.stderr);
            assert.equal(hidden.code, 0, hidden.stderr);
            assert.match(JSON.parse(visible.stdout).result.instructions, /mcp__fippo_runtime/u);
            assert.equal(JSON.parse(hidden.stdout).result.instructions, undefined);
            assert.equal(await fs.readFile(configurationPath, "utf8"), updated);
          });
          const missingCommand = path.join(home, "private-fixture-command-does-not-exist");
          const registration = `[mcp_servers.${server}]\ncommand = `;
          const brokenConfig = healthyConfig.replace(registration + JSON.stringify(diagnosticCommand.command),
            registration + JSON.stringify(missingCommand));
          assert.notEqual(brokenConfig, healthyConfig);
          await fs.writeFile(configurationPath, brokenConfig);
          assert.equal(spawnSync(missingCommand, [diagnosticCommand.args[0], "mcp", "--codex", profile]).error?.code, "ENOENT");
          const terminal = process.platform === "win32"
            ? [windowsPowerShell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", diagnosticCommand.shellCommand]]
            : ["/bin/sh", ["-c", diagnosticCommand.shellCommand]];
          const broken = await runProcess(...terminal, environment);
          assert.equal(broken.code, 0, broken.stderr);
          assert.doesNotMatch(broken.stdout, /private-fixture-command/u);
          const report = JSON.parse(broken.stdout);
          assert.equal(report.status, "action_required");
          assert.equal(report.configuration.issue.code, "TRELIO_CODEX_ROUTING_CONFIG_UNSUPPORTED");
          assert.ok(report.configuration.issue.message.includes(`${server}.command`), report.configuration.issue.message);
          assert.equal(await fs.readFile(configurationPath, "utf8"), brokenConfig);
        });
      }
      const nativeRelative = `scripts/native-private-process/bin/${process.arch}/trelio-private-process.exe`;
      if (process.platform === "win32") {
        // File APIs can read a long installed path even when CreateProcess
        // cannot launch its ordinary spelling. Assert delivery separately;
        // the actual hook below must launch the exact installed native bytes.
        const nativeInstalled = path.join(config, "host-runtimes", "0.0.0",
          descriptor.runtime.packageSha256, nativeRelative);
        assert.deepEqual(await fs.readFile(nativeInstalled), await fs.readFile(
          path.join(repositoryRoot, "host-runtime", nativeRelative)));
      }

      // Simulate an already paired device and its pre-registered session using
      // private files under this shell's temporary home. The hook verifies the
      // same origin and device binding before signing each fresh nonce. Pairing
      // and registration have separate tests, so the loopback server still
      // answers only package requests.
      const fixtureToken = `twb_signed_chain_fixture_${crypto.randomUUID()}`;
      await writePrivateJsonFile(path.join(config, "credentials.json"), {
        [origin]: { bridgeSessionToken: fixtureToken },
      });
      const bridgeBinding = crypto.createHash("sha256")
        .update("trelio-runtime-bridge-v1\0").update(origin).update("\0").update(fixtureToken).digest("hex");
      const signingSession = crypto.generateKeyPairSync("ed25519");
      const stateDigest = crypto.createHash("sha256").update(`${origin}\n${sessionId}`).digest("hex");
      await writePrivateJsonFile(path.join(config, "runtime-sessions", `${stateDigest}.json`), {
        schemaVersion: 1, runtimeSessionId,
        runtimeRefreshSupported: false,
        bridgeBinding,
        expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        privateKeyPkcs8: signingSession.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url"),
      });
      const input = {
        hook_event_name: "PreToolUse", session_id: sessionId,
        tool_name: "mcp__trelio__get_agent_instructions",
        tool_input: { companySlug: "synthetic-company" },
      };
      const nonces = new Set();
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const result = await runProcess(shell.program, shell.args, environment, input);
        assert.equal(result.code, 0, result.stderr);
        assert.equal(result.signal, null);
        // Windows PowerShell can write a first-use progress record as CLIXML
        // to stderr. Codex reads the successful protocol response from stdout;
        // progress is not a hook failure and must not invalidate a valid proof.
        if (process.platform !== "win32") assert.equal(result.stderr, "");
        assert.doesNotMatch(result.stderr, /TRELIO_|S="error"|not recognized|not found|could not find Node|CouldNotAutoLoadModule/iu);
        assert.ok(result.stdout.trim(), "A successful hook must not silently omit its protocol response");
        const output = JSON.parse(result.stdout).hookSpecificOutput;
        // Never put the full updatedInput/proof in an assertion failure or CI log.
        assert.equal(output.permissionDecision, "allow", output.permissionDecisionReason);
        assert.equal(output.updatedInput.companySlug, input.tool_input.companySlug);
        const proof = output.updatedInput.runtimeSessionProof;
        assert.ok(proof && typeof proof.signature === "string", "One-use proof is required");
        assert.equal(proof.runtimeSessionId, runtimeSessionId);
        assert.equal(crypto.verify(null, Buffer.from([
          "trelio-runtime-proof-v1", runtimeSessionId, "get_agent_instructions", proof.issuedAt, proof.nonce,
        ].join("\n")), signingSession.publicKey, Buffer.from(proof.signature, "base64url")), true);
        assert.equal(nonces.has(proof.nonce), false, "Each invocation must sign a new nonce");
        nonces.add(proof.nonce);
      }
      // Keep the legacy hook above and exercise the new Claude installer and
      // its actual signed stdio entry separately. The two modes must not share
      // a hook session, and the local launcher must reject hosted clients.
      if (index === 0) await shellTest.test("Claude Local MCP reaches the signed package without hooks", async () => {
        const profile = path.join(home, "Claude profile");
        await fs.mkdir(profile);
        const settingsFile = path.join(profile, "settings.json");
        const existingSettings = '{"disableAllHooks":true}';
        await fs.writeFile(settingsFile, existingSettings);
        const claudeSessionId = crypto.randomUUID();
        const env = { ...environment, CLAUDE_CONFIG_DIR: profile, FIPPO_MCP_NAMES: "1",
          CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli",
          CLAUDE_CODE_SESSION_ID: claudeSessionId, CLAUDE_PROJECT_DIR: physicalHome };
        for (const key of ["CODEX_THREAD_ID", "CLAUDE_PLUGIN_ROOT", "PLUGIN_ROOT",
          "CLAUDE_CODE_REMOTE", "CLAUDE_CODE_REMOTE_SESSION_ID"]) delete env[key];
        const install = await runProcess(process.execPath, [
          fileURLToPath(new URL("../mcp/scripts/trelio-host-runtime-loader.mjs", import.meta.url)), "bridge", "claude", "install",
        ], env);
        assert.equal(install.code, 0, install.stderr);
        assert.equal(JSON.parse(install.stdout).restartRequired, true);
        assert.equal(await fs.readFile(settingsFile, "utf8"), existingSettings);

        const { mcpServers } = JSON.parse(await fs.readFile(path.join(profile, ".claude.json"), "utf8"));
        const { fippo, "fippo-remote-skills": local } = mcpServers;
        assert.deepEqual(fippo.args.slice(1), ["mcp", "--claude-local", "remote"]);
        assert.deepEqual(local.args, [fippo.args[0], "mcp", "--claude-local", "local"]);
        const initialize = { jsonrpc: "2.0", id: 1, method: "initialize",
          params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1.259" } } };
        const launch = async ({ command, args }, host) => {
          const result = await runProcess(command, args, { ...env, ...host }, JSON.stringify(initialize) + "\n");
          assert.equal(result.code, 0, result.stderr);
          return JSON.parse(result.stdout);
        };
        assert.equal((await launch(local, {})).result?.serverInfo.name, "Fippo");
        assert.equal((await launch(local, { CLAUDE_CODE_ENTRYPOINT: "claude-desktop",
          CLAUDE_CODE_HOST_SESSION_ID: "local_" + crypto.randomUUID() })).result?.serverInfo.name, "Fippo");
        for (const registration of [fippo, local]) {
          for (const host of [{ CLAUDE_CODE_REMOTE: "true" }, { CLAUDE_CODE_ENTRYPOINT: "cowork" }]) {
            assert.equal((await launch(registration, host)).error?.message, "FIPPO_CLAUDE_CODE_LOCAL_REQUIRED");
          }
        }

        // Reuse a synthetic paired credential and pre-registered snapshot to
        // verify the installed package's protected MCP dispatch. Only the
        // outbound connection is replaced. Transcript matching, private key
        // access and signing run inside the package that the loader verified.
        const nativeOrigin = "https://trelio.ru";
        const nativeSession = crypto.randomUUID();
        const observation = { schemaVersion: 1, clientFamily: "claude-code", source: "claude_mcp",
          evidenceLevel: "local_observed", modelId: "claude-opus-5", effortLevel: "high",
          observedAt: new Date().toISOString() };
        await writePrivateJsonFile(path.join(config, "credentials.json"), {
          [origin]: { bridgeSessionToken: fixtureToken },
          [nativeOrigin]: { bridgeSessionToken: fixtureToken },
        });
        const nativeDigest = crypto.createHash("sha256").update(`${nativeOrigin}\nclaude-mcp:${claudeSessionId}`).digest("hex");
        await writePrivateJsonFile(path.join(config, "runtime-sessions", `${nativeDigest}.json`), {
          schemaVersion: 1, runtimeSessionId: nativeSession, runtimeRefreshSupported: true, observation,
          bridgeBinding: crypto.createHash("sha256").update("trelio-runtime-bridge-v1\0")
            .update(nativeOrigin).update("\0").update(fixtureToken).digest("hex"),
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          privateKeyPkcs8: signingSession.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url"),
        });
        const project = path.join(profile, "projects", physicalHome.replace(/[^A-Za-z0-9]/gu, "-"));
        const toolUseId = "toolu_signed_fixture";
        await fs.mkdir(project, { recursive: true });
        await fs.writeFile(path.join(project, claudeSessionId + ".jsonl"), JSON.stringify({
          type: "assistant", sessionId: claudeSessionId, effort: observation.effortLevel,
          message: { model: observation.modelId, content: [{ type: "tool_use", id: toolUseId }] },
        }) + "\n");
        const packagedMcp = path.join(config, "host-runtimes", "0.0.0",
          descriptor.runtime.packageSha256, "scripts", "trelio-remote-mcp.mjs");
        const invocations = await runProcess(process.execPath, ["--input-type=module", "-e", `
          import assert from "node:assert/strict";
          import { pathToFileURL } from "node:url";
          const { createClaudeLocalMcpHandler, createDesktopOAuthMcpHandler } =
            await import(pathToFileURL(process.argv[2]).href);
          globalThis.fetch = () => assert.fail("Pre-registered fixture must not contact Fippo");
          const proofs = [];
          const remote = createDesktopOAuthMcpHandler("claude-code", {
            claudeLocal: true,
            connect: () => ({
              listTools: async () => [{ name: "get_agent_instructions" }],
              call: async (_, args) => {
                proofs.push(args.runtimeSessionProof);
                return { content: [] };
              },
            }),
          });
          const handle = createClaudeLocalMcpHandler({ lane: "remote", remote });
          const initialize = ${JSON.stringify(initialize)};
          const context = { clientInfo: initialize.params.clientInfo };
          assert.ok((await handle(initialize, context)).result);
          const call = _meta => handle({ jsonrpc: "2.0", id: 2, method: "tools/call",
            params: { name: "get_agent_instructions", arguments: { companySlug: "synthetic-company" }, _meta } }, context);
          const refused = await call({});
          assert.equal(refused.result.structuredContent.code, "TRELIO_RUNTIME_OBSERVATION_REQUIRED");
          assert.equal(proofs.length, 0);
          for (let i = 0; i < 2; i++) {
            const success = await call({ "claudecode/toolUseId": process.argv[3] });
            assert.notEqual(success.result?.isError, true, success.result?.structuredContent?.code);
          }
          console.log(JSON.stringify(proofs));
        `, "fixture-probe", packagedMcp, toolUseId], { ...env, TRELIO_HOST_RUNTIME_VERSION: "0.0.0", TRELIO_PLUGIN_VERSION: "3.0.0" });
        assert.equal(invocations.code, 0, invocations.stderr);
        const proofs = JSON.parse(invocations.stdout);
        assert.equal(proofs.length, 2);
        for (const proof of proofs) {
          assert.equal(proof.runtimeSessionId, nativeSession);
          assert.equal(nonces.has(proof.nonce), false);
          assert.ok(crypto.verify(null, Buffer.from([
            "trelio-runtime-proof-v1", nativeSession, "get_agent_instructions", proof.issuedAt, proof.nonce,
          ].join("\n")), signingSession.publicKey, Buffer.from(proof.signature, "base64url")));
          nonces.add(proof.nonce);
        }
      });
      const rejected = await runProcess(shell.program, shell.args, environment, {
        ...input,
        tool_name: "mcp__trelio_remote_skills__continue_trelio_local_action",
        tool_input: { schemaVersion: 1, route: "action", parameters: { nativeTool: "INVALID" } },
      });
      assert.equal(rejected.code, 0, rejected.stderr);
      const denial = JSON.parse(rejected.stdout).hookSpecificOutput;
      assert.equal(denial.permissionDecision, "deny");
      assert.match(denial.permissionDecisionReason, /TRELIO_HOOK_TOOL_IDENTITY_INVALID/u);
      assert.equal(await fs.readFile(pointerPath, "utf8"), pointerBefore);
    });
  }
  assert.equal(downloads, shells.length);
});

test("stable loader keeps the previous signed runtime across an interrupted upgrade and converges on MCP restart", async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-signed-upgrade-"));
  t.after(() => fs.rm(home, { recursive: true, force: true, maxRetries: 3 }));
  const environment = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    TEMP: home, TMP: home, TMPDIR: home, APPDATA: path.join(home, "AppData/Roaming"),
    HOME: home, USERPROFILE: home, LOCALAPPDATA: path.join(home, "AppData/Local"),
    XDG_CONFIG_HOME: path.join(home, ".config"), CODEX_HOME: path.join(home, ".codex"),
    TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1", FIPPO_MCP_NAMES: "1",
  };
  // Exercise the real distribution at the limit, including native assets.
  // The MCP handshake must actually execute all the extra modules: a packer
  // dropping even one import must not pass by merely shrinking the manifest.
  const staging = await fs.mkdtemp(path.join(home, "staging-"));
  await stageHostRuntime(staging);
  const scripts = path.join(staging, "scripts");
  const count = (await fs.readdir(scripts, { recursive: true, withFileTypes: true })).filter(e => e.isFile()).length;
  const imports = [];
  for (let i = count + 1; i <= 1_000; i++) {
    const name = "fixture-" + i + ".mjs";
    await fs.writeFile(path.join(scripts, name), "export const id = " + i + ";\n", { flag: "wx" });
    imports.push('import { id as id' + i + ' } from "./' + name + '";');
  }
  // Use an existing internal bundle so the test does not replace the native
  // entry, install a different loader or run a second distribution format.
  const ids = Array.from({ length: imports.length }, (_, i) => "id" + (count + 1 + i));
  await fs.appendFile(path.join(scripts, "trelio-local-context.mjs"), [
    "", ...imports,
    "if ([" + ids.join(",") + "].some((n, i) => n !== " + (count + 1) + " + i)) throw Error('incomplete runtime');",
    "export const fixtureModules = " + ids.length + ";", "",
  ].join("\n"));
  // Ordinary skills, even with the reserved host ID, still have to satisfy
  // the existing v1 transport contract. Only the host build groups modules.
  await assert.rejects(buildAgentSkillPackage({
    skillId: "trelio-host-runtime", runtimeVersion: "9.9.9", sourceDirectory: staging,
    entrypointPath: "scripts/trelio-host-runtime-entry.mjs", interpreter: "node",
  }), /больше 100 файлов/u);
  const overflow = path.join(scripts, "fixture-overflow.mjs");
  await fs.writeFile(overflow, "export const extra = 1;", { flag: "wx" });
  await assert.rejects(packHostRuntime(staging, "9.9.9"), /exceeds 1000 files/u);
  await fs.unlink(overflow);
  const { packageBytes, runtimeFileCount } = await packHostRuntime(staging, "9.9.9");
  assert.equal(runtimeFileCount, 1_000);
  assert.ok(JSON.parse(packageBytes).files.length <= 100);

  // The old runtime answers initialize itself. Merely finding its pointer
  // after a broken download would not prove that the loader can still run it.
  const previousEntry = Buffer.from(`
    let input = "";
    for await (const chunk of process.stdin) input += chunk;
    const { id, params } = JSON.parse(input);
    console.log(JSON.stringify({ jsonrpc: "2.0", id, result: {
      protocolVersion: params.protocolVersion, capabilities: {},
      serverInfo: { name: "previous", version: process.env.TRELIO_HOST_RUNTIME_VERSION },
    } }));
  `);
  const entryPath = "scripts/trelio-host-runtime-entry.mjs";
  const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
  const key = crypto.generateKeyPairSync("ed25519");
  const signed = (runtimeVersion, bytes) => ({
    bytes,
    runtime: {
      runtimeVersion, minimumRuntimeVersion: "9.9.8", minimumPluginVersion: "3.0.0",
      packageUrl: `/${runtimeVersion}.skillpkg`, packageSha256: digest(bytes), packageSizeBytes: bytes.length,
      packageSignature: crypto.sign(null, bytes, key.privateKey).toString("base64"),
      signingPublicKeySpki: key.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    },
  });
  const previous = signed("9.9.8", Buffer.from(JSON.stringify({
    format: "trelio-agent-skill-package/v1", skill: { id: "trelio-host-runtime", runtimeVersion: "9.9.8" },
    entrypoint: { path: entryPath, interpreter: "node" }, capabilities: ["local-session", "network"],
    files: [{ path: entryPath, mode: 0o644, sha256: digest(previousEntry), contentBase64: previousEntry.toString("base64") }],
  })));
  const upgrade = signed("9.9.9", packageBytes);
  let published = previous;
  let interrupt = false;
  let interruptedDownloads = 0;
  let completeDownloads = 0;
  const server = createServer((request, response) => {
    if (request.url.startsWith("/api/agent-workspaces/host-runtime/current?")) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ schemaVersion: 1, runtime: published.runtime }));
    } else if (request.url === published.runtime.packageUrl) {
      response.setHeader("content-length", published.bytes.length);
      if (interrupt) {
        // Interrupt every transport retry after the headers and a prefix.
        // A stalled socket would exercise the much slower idle deadline.
        interruptedDownloads += 1;
        response.write(published.bytes.subarray(0, 1024), () => response.destroy());
      } else {
        completeDownloads++;
        response.end(published.bytes);
      }
    } else response.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  environment.TRELIO_ORIGIN = environment.TRELIO_WORKSPACE_ORIGIN = `http://127.0.0.1:${server.address().port}`;
  const cache = path.join(resolveWorkspaceBridgeConfigDirectory({ environment, homeDirectory: home }), "host-runtimes");
  const launch = async (expected, name) => {
    const result = await runProcess(process.execPath, [
      fileURLToPath(new URL("../mcp/scripts/trelio-host-runtime-loader.mjs", import.meta.url)), "mcp", "--generic", "local",
    ], environment, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "fixture", version: "1" } } }) + "\n");
    assert.equal(result.code, 0, result.stderr);
    const { runtimeVersion, packageSha256 } = expected.runtime;
    const info = JSON.parse(result.stdout).result.serverInfo;
    assert.equal(info.name, name);
    assert.equal(info.version, runtimeVersion);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(cache, "current.json"), "utf8")), { runtimeVersion, packageSha256 });
  };

  await launch(previous, "previous");
  published = upgrade;
  interrupt = true;
  await launch(previous, "previous");
  assert.ok(interruptedDownloads > 0, "the second startup must actually try downloading the upgrade");
  // Foreground MCP startup checks the channel independently of the detached
  // updater's five-minute retry window. Never edit its clock or call __update.
  interrupt = false;
  // All bytes and the advertised digest are now correct, but a signature
  // belonging to the previous release must never advance the pointer.
  const beforeRetry = completeDownloads;
  published = { ...upgrade, runtime: { ...upgrade.runtime, packageSignature: previous.runtime.packageSignature } };
  await launch(previous, "previous");
  assert.ok(completeDownloads > beforeRetry);
  published = upgrade;
  await launch(upgrade, "Fippo");
  const installed = path.join(cache, "9.9.9", upgrade.runtime.packageSha256, "scripts/trelio-local-context.mjs");
  const loaded = await runProcess(process.execPath, ["--input-type=module", "-e", `
    import { pathToFileURL } from "node:url";
    const local = await import(pathToFileURL(process.argv[1]));
    process.stdout.write(String(local.fixtureModules));
  `, installed], environment);
  assert.equal(loaded.code, 0, loaded.stderr);
  assert.equal(loaded.stdout, String(imports.length));
  assert.deepEqual(await fs.readFile(path.join(cache, "9.9.8", previous.runtime.packageSha256, entryPath)), previousEntry);
});

test("packaged entry points share state and keep dynamic dependencies reachable", async (t) => {
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-pack-shared-"));
  t.after(() => fs.rm(staging, { recursive: true, force: true }));
  const scripts = path.join(staging, "scripts");
  await fs.mkdir(scripts);
  const write = (name, source) => fs.writeFile(path.join(scripts, name), source);
  // These are the two independent startup routes used by the stable shell
  // and by already installed DeepSeek integrations. A duplicated singleton
  // could pass both startups individually but break a shared session.
  await write("trelio-host-runtime-entry.mjs", 'export { session } from "./private-state.mjs";');
  await write("trelio-remote-mcp.mjs", 'export const read = async () => (await import("./private-state.mjs")).session;');
  await write("private-state.mjs", "export const session = {};");
  await write("unreferenced.mjs", "export const lost = true;");
  await assert.rejects(packHostRuntime(staging, "9.9.9"), /unreferenced\.mjs.*reachable import/u);
  await fs.unlink(path.join(scripts, "unreferenced.mjs"));
  const { packageBytes } = await packHostRuntime(staging, "9.9.9");
  const manifest = JSON.parse(packageBytes);
  assert.ok(!manifest.files.some(file => file.path === "scripts/private-state.mjs"));
  const load = name => import(pathToFileURL(path.join(scripts, name)));
  const entry = await load("trelio-host-runtime-entry.mjs");
  const direct = await load("trelio-remote-mcp.mjs");
  assert.equal(typeof entry.session, "object");
  assert.equal(await direct.read(), entry.session);
});
