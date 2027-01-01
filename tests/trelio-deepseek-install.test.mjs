import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { buildTrelioInstallationDiagnostic } from "../host-runtime/scripts/trelio-installation-diagnostic.mjs";

import { installClaudeStandaloneMcp, inspectClaudeStandaloneMcp, installCodexStandaloneMcp, installDeepseekBundle, readCodexPluginUpdateInventory,
  verifyCodexStandaloneMigration } from "../host-runtime/scripts/trelio-workspace.mjs";
import { fileURLToPath } from "node:url";
import { pluginDirectory as archivedPlugin } from "./test-layout.mjs";
const mcpRoot = fileURLToPath(new URL("../mcp", import.meta.url));
import { DEEPSEEK_HARNESS_VERSION_RANGE, DEEPSEEK_HARNESS_QUALIFIED_VERSION } from "../host-runtime/scripts/trelio-component-versions.mjs";

test("Codex installs only a persistent signed-runtime launcher and preserves history and OAuth files", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-codex-install-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const codexHome = path.join(directory, "Codex profile");
  await fs.mkdir(codexHome);
  const configPath = path.join(codexHome, "config.toml");
  const legacy = '[plugins."trelio-agent-workspaces@trelio-plugins"]\nenabled = true\n';
  await fs.writeFile(configPath, legacy);
  for (const fixture of ["auth.json", "history.jsonl"]) {
    await fs.writeFile(path.join(codexHome, fixture), "opaque fixture\n", { mode: 0o600 });
  }
  const options = { shellRoot: mcpRoot, configDirectory: directory, configPath };
  await assert.rejects(installCodexStandaloneMcp(options), { code: "TRELIO_CODEX_PLUGIN_MIGRATION_REQUIRED" });
  await assert.rejects(installCodexStandaloneMcp({ ...options, migratePlugin: true, verifyMigration: async () => false }),
    { code: "TRELIO_CODEX_PLUGIN_MIGRATION_UNVERIFIED" });
  assert.equal(await fs.readFile(configPath, "utf8"), legacy);
  const installed = await installCodexStandaloneMcp({ ...options, migratePlugin: true, verifyMigration: async () => true });
  assert.equal(installed.migratedPlugin, true);
  assert.equal(installed.restartRequired, true);
  const shells = path.join(directory, "native-clients", "codex", "shells");
  const [digest] = await fs.readdir(shells);
  const shell = path.join(shells, digest);
  assert.deepEqual(await fs.readdir(shell), ["scripts"]);
  const scripts = path.join(shell, "scripts");
  assert.equal((await fs.readdir(scripts)).length, 4);
  const loaderName = "trelio-host-runtime-loader.mjs";
  assert.deepEqual(await fs.readFile(path.join(scripts, loaderName)),
    await fs.readFile(path.join(mcpRoot, "scripts", loaderName)));
  const configured = await fs.readFile(configPath, "utf8");
  assert.ok(configured.includes(JSON.stringify(path.join(scripts, loaderName))));
  assert.equal((await installCodexStandaloneMcp(options)).changed, false);
  for (const fixture of ["auth.json", "history.jsonl"]) {
    assert.equal(await fs.readFile(path.join(codexHome, fixture), "utf8"), "opaque fixture\n");
  }
  await fs.appendFile(path.join(scripts, loaderName), "// user edit\n");
  await assert.rejects(installCodexStandaloneMcp(options), /TRELIO_CODEX_SHELL_CHANGED/u);
  assert.equal(await fs.readFile(configPath, "utf8"), configured);
});

test("Codex migration qualifies the official bundled marketplace without changing updater acceptance", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-codex-marketplace-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const marketplace = "trelio-plugins", name = "trelio-agent-workspaces";
  const root = path.join(directory, "marketplace");
  const codexHome = path.join(directory, "codex");
  const manifest = JSON.parse(await fs.readFile(path.join(archivedPlugin, ".codex-plugin/plugin.json"), "utf8"));
  const installedManifest = path.join(codexHome, "plugins/cache", marketplace, name, manifest.version, ".codex-plugin/plugin.json");
  await fs.mkdir(path.dirname(installedManifest), { recursive: true });
  await fs.writeFile(installedManifest, JSON.stringify(manifest));
  const marketplaceManifest = path.join(root, ".agents/plugins/marketplace.json");
  await fs.mkdir(path.dirname(marketplaceManifest), { recursive: true });
  const setPath = bundledPath => fs.writeFile(marketplaceManifest, JSON.stringify({ name: marketplace,
    plugins: [{ name, source: { source: "local", path: bundledPath } }] }));
  await setPath("./plugins/trelio-agent-workspaces");
  const official = { sourceType: "git", source: "https://github.com/trelio-ru/agent-workspaces.git" };
  let marketplaceSource = official;
  const execFileCommand = async (_command, args) => {
    if (args[1] === "marketplace" && args[2] === "list") {
      return { stdout: JSON.stringify({ marketplaces: [{ name: marketplace, root, marketplaceSource }] }) };
    }
    assert.deepEqual(args, ["plugin", "list", "--marketplace", marketplace, "--json"]);
    return { stdout: JSON.stringify({ installed: [{ pluginId: `${name}@${marketplace}`,
      version: manifest.version, installed: true, enabled: true }] }) };
  };
  const options = { environment: { CODEX_HOME: codexHome }, execFileCommand };
  assert.equal(await verifyCodexStandaloneMigration(options), true);
  await assert.rejects(readCodexPluginUpdateInventory(options), /Invalid immutable plugin source/u);
  for (const origin of ["https://fippo.to", "https://fippo.ru", "https://trelio.ru"]) {
    marketplaceSource = { sourceType: "git", source: origin + "/downloads/codex/agent-workspaces.git" };
    assert.equal(await verifyCodexStandaloneMigration(options), true);
    // The old button's source qualifies only an existing installation.
    // It must not become an approved update channel for plugin code.
    await assert.rejects(readCodexPluginUpdateInventory(options), /официального Git marketplace/u);
  }
  marketplaceSource = official;
  await setPath("./foreign-plugin");
  await assert.rejects(verifyCodexStandaloneMigration(options), /Invalid immutable plugin source/u);
  await setPath("./plugins/trelio-agent-workspaces");
  marketplaceSource = { sourceType: "local", source: root };
  await assert.rejects(verifyCodexStandaloneMigration(options), /официального Git marketplace/u);
  marketplaceSource = official;
  await fs.writeFile(installedManifest, JSON.stringify({ ...manifest, mcpServers: {} }));
  assert.equal(await verifyCodexStandaloneMigration(options), false);
});

test("native bundle is immutable, uses signed selection and never edits a Harness profile", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-dsh-install-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const options = { pluginRoot: mcpRoot, configDirectory: directory };
  const installed = await installDeepseekBundle(options);
  assert.equal(installed.installedInHarness, false);
  assert.equal(Object.hasOwn(installed, "experimental"), false);
  assert.deepEqual(await installDeepseekBundle(options), installed);
  const pkg = JSON.parse(await fs.readFile(path.join(installed.bundleDirectory, "package.json"), "utf8"));
  assert.equal(pkg.engines.dsh, DEEPSEEK_HARNESS_VERSION_RANGE);
  assert.equal(installed.supportedHarnessVersionRange, pkg.engines.dsh);
  assert.equal(installed.qualifiedHarnessVersion, DEEPSEEK_HARNESS_QUALIFIED_VERSION);
  const entry = await fs.readFile(path.join(installed.bundleDirectory, "index.mjs"), "utf8");
  assert.match(entry, /await selectHostRuntime\(\)/);
  assert.match(entry, /selected.runtimeVersion/);
  assert.match(entry, /trelio-remote-mcp\.mjs/);
  assert.match(entry, /module.deepseekHarnessPlugin/);
  assert.doesNotMatch(entry, /runtimeSessionProof|accessToken|CODEX_THREAD_ID/);
  await fs.appendFile(path.join(installed.bundleDirectory, "index.mjs"), "// user edit\n");
  await assert.rejects(installDeepseekBundle(options), /TRELIO_HARNESS_BUNDLE_CHANGED/);
});

test("native adapter reaches the same private state and creates fresh method-bound signatures", async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-dsh-proof-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const source = `
    import assert from 'node:assert/strict'; import crypto from 'node:crypto'; import path from 'node:path';
    import { writePrivateJsonFile, resolveWorkspaceBridgeConfigDirectory } from './host-runtime/scripts/trelio-workspace.mjs';
    import { prepareNativeRuntimeToolArguments } from './host-runtime/scripts/trelio-runtime-session.mjs';
    globalThis.fetch = () => assert.fail('A saved binding must sign locally without a pairing or registration request.');
    const observation = {schemaVersion:1,clientFamily:'deepseek-harness',modelId:'deepseek/v4',effortLevel:null,
      source:'deepseek_native',evidenceLevel:'local_observed',observedAt:new Date().toISOString()};
    const pair = crypto.generateKeyPairSync('ed25519'), runtimeSessionId=crypto.randomUUID();
    const origin = 'https://trelio.ru'; // The native adapter pins its origin.
    const configDirectory = resolveWorkspaceBridgeConfigDirectory();
    const fixtureToken = 'twb_deepseek_native_signature_fixture';
    // The real admission engine verifies the saved session against its
    // current device grant before it can sign another native call.
    await writePrivateJsonFile(path.join(configDirectory, 'credentials.json'), {
      [origin]: { bridgeSessionToken: fixtureToken },
    });
    const bridgeBinding = crypto.createHash('sha256')
      .update('trelio-runtime-bridge-v1\\0').update(origin).update('\\0').update(fixtureToken).digest('hex');
    const key = crypto.createHash('sha256').update(origin).update('\\ndsh:test-native').digest('hex');
    await writePrivateJsonFile(path.join(configDirectory,'runtime-sessions',key+'.json'),{
      schemaVersion:1,runtimeSessionId,expiresAt:new Date(Date.now()+60000).toISOString(),observation,runtimeRefreshSupported:true,bridgeBinding,
      privateKeyPkcs8:pair.privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')});
    const nonces=new Set();
    for (let i=0;i<2;i++) {
      const input={companySlug:'synthetic-company',runtimeSessionProof:{forged:true},knownInstructionRevisionKey:'forged'};
      const prepared=await prepareNativeRuntimeToolArguments({sessionId:'test-native',observation,
        toolName:'mcp__trelio__get_agent_instructions',input});
      assert.equal(input.runtimeSessionProof.forged,true);
      assert.equal(prepared.knownInstructionRevisionKey,undefined);
      const proof=prepared.runtimeSessionProof; assert.ok(proof); assert.equal(nonces.has(proof.nonce),false); nonces.add(proof.nonce);
      const bytes=Buffer.from(['trelio-runtime-proof-v1',runtimeSessionId,'get_agent_instructions',proof.issuedAt,proof.nonce].join('\\n'));
      assert.equal(crypto.verify(null,bytes,pair.publicKey,Buffer.from(proof.signature,'base64url')),true);
    }
    process.stdout.write('verified');
  `;
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", source], { shell: false,
      cwd: new URL("../", import.meta.url), stdio: ["ignore", "pipe", "pipe"], timeout: 30_000,
      env: { ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: path.join(home, "AppData/Local"),
        XDG_CONFIG_HOME: path.join(home, ".config"), CODEX_HOME: path.join(home, ".codex"),
        TRELIO_WORKSPACE_ORIGIN: "https://trelio.ru", TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1" } });
    let out = "", err = "";
    child.stdout.on("data", chunk => { out += chunk; }); child.stderr.on("data", chunk => { err += chunk; });
    child.once("error", reject); child.once("close", code => resolve({ code, out, err }));
  });
  assert.equal(result.code, 0, result.err);
  assert.equal(result.out, "verified");
});

test("new Codex installations use only the Fippo registration and reuse its signed launcher", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "fippo-codex-new-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const previous = process.env.FIPPO_MCP_NAMES;
  try {
    process.env.FIPPO_MCP_NAMES = "1";
    const configPath = path.join(directory, "config.toml");
    const options = { shellRoot: mcpRoot, configDirectory: directory, configPath };
    const installed = await installCodexStandaloneMcp(options);
    const source = await fs.readFile(configPath, "utf8");
    assert.match(source, /\[mcp_servers.fippo-runtime\]/u);
    assert.match(source, /fippo\.mjs/u);
    assert.doesNotMatch(source, /trelio-runtime|trelio-host-runtime-loader/u);
    assert.match(JSON.stringify(installed.diagnosticCommand), /fippo\.mjs/u);
    assert.equal((await installCodexStandaloneMcp(options)).changed, false);
    assert.equal(await fs.readFile(configPath, "utf8"), source);
  } finally {
    if (previous === undefined) delete process.env.FIPPO_MCP_NAMES;
    else process.env.FIPPO_MCP_NAMES = previous;
  }
});

const claudeFixture = async t => {
  // An isolated home is essential here. Neither the installer nor doctor may
  // touch the developer's own Claude settings, OAuth store or approved hooks.
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "Fippo Claude's profile-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  return { home, environment: {}, shellRoot: mcpRoot, configDirectory: path.join(home, "bridge") };
};

test("Claude Code registers both signed Local MCP routes with hooks disabled", async t => {
  const options = await claudeFixture(t);
  const settings = path.join(options.home, ".claude", "settings.json");
  await fs.mkdir(path.dirname(settings));
  const existingSettings = '{"disableAllHooks":true}';
  await fs.writeFile(settings, existingSettings);
  const result = await installClaudeStandaloneMcp(options);
  assert.equal(result.restartRequired, true);
  assert.equal(result.migratedPlugin, false);
  const config = path.join(options.home, ".claude.json");
  const { mcpServers } = JSON.parse(await fs.readFile(config, "utf8"));
  const loader = mcpServers.fippo.args[0];
  const root = path.dirname(path.dirname(loader));
  assert.deepEqual(await fs.readdir(root), ["scripts"]);
  assert.match(await fs.readFile(loader, "utf8"), /FIPPO_MCP_NAMES/);
  assert.deepEqual(mcpServers.fippo, { type: "stdio", command: process.execPath,
    args: [loader, "mcp", "--claude-local", "remote"] });
  assert.deepEqual(mcpServers["fippo-remote-skills"].args, [loader, "mcp", "--claude-local", "local"]);
  assert.equal(await fs.readFile(settings, "utf8"), existingSettings);
  assert.equal((await installClaudeStandaloneMcp(options)).changed, false);
  const plugin = await inspectClaudeStandaloneMcp({ ...options, pluginDirectory: root });
  assert.equal(plugin.status, "ready");
  const diagnostic = buildTrelioInstallationDiagnostic({ clientKind: "claude-code", intent: "diagnostics",
    local: { plugin, git: { status: "ready" }, node: { status: "ready" } } });
  assert.equal(diagnostic.clientInspection.mcpInventory.remoteServerName, "fippo");
  assert.equal(diagnostic.liveVerification.oauth.recovery.connectTool, "fippo_connect");
  assert.equal(diagnostic.liveVerification.oauth.recovery.loginCommand, undefined);
  assert.equal(diagnostic.liveVerification.hook.state, "not_applicable");
});

test("Claude Local upgrade removes only the registered predecessor's hook groups", async t => {
  const options = await claudeFixture(t);
  await installClaudeStandaloneMcp(options);
  const config = path.join(options.home, ".claude.json");
  const profile = JSON.parse(await fs.readFile(config, "utf8"));
  const [loader] = profile.mcpServers.fippo.args;
  profile.mcpServers.fippo.args = [loader, "mcp", "--desktop-oauth", "claude-code"];
  profile.mcpServers["fippo-remote-skills"].args = [loader, "mcp"];
  await fs.writeFile(config, JSON.stringify(profile));
  const settings = path.join(options.home, ".claude", "settings.json");
  await fs.mkdir(path.dirname(settings));
  const { CLAUDE_DIRECT_MATCHER } = await import("../host-runtime/scripts/trelio-hook-tool-identity.mjs");
  const { LEGACY_HOOK_TIMEOUT_SECONDS: timeouts } = await import("../host-runtime/scripts/trelio-runtime-session-limits.mjs");
  const unrelated = { matcher: "Write", hooks: [{ type: "command", command: "lint" }] };
  const hooks = Object.fromEntries(Object.entries(timeouts).map(([event, timeout]) => [
    event, [{ matcher: event === "PreToolUse" ? CLAUDE_DIRECT_MATCHER : "*",
      hooks: [{ type: "command", command: process.execPath, args: [loader, "hook"], timeout }] }],
  ]));
  hooks.PreToolUse.push(unrelated);
  await fs.writeFile(settings, JSON.stringify({ hooks }));
  assert.equal((await installClaudeStandaloneMcp(options)).restartRequired, true);
  assert.deepEqual(JSON.parse(await fs.readFile(settings, "utf8")), { hooks: { PreToolUse: [unrelated] } });
  assert.equal((await installClaudeStandaloneMcp(options)).changed, false);
});

test("Claude migration respects the selected profile and preserves foreign settings and hooks", async t => {
  const options = await claudeFixture(t);
  const dir = path.join(options.home, "alternate");
  await fs.mkdir(dir);
  options.environment.CLAUDE_CONFIG_DIR = dir;
  const config = path.join(dir, ".claude.json");
  const settings = path.join(dir, "settings.json");
  const legacy = "trelio-agent-workspaces@trelio-plugins";
  const branded = "fippo-agent-workspaces@fippo-plugins";
  const group = { matcher: "Write", hooks: [{ type: "command", command: "lint" }] };
  const original = JSON.stringify({ enabledPlugins: { [legacy]: true, [branded]: true, other: true },
    hooks: { PreToolUse: [group] }, permissions: { allow: ["Read"] } });
  await fs.writeFile(settings, original);
  await fs.writeFile(config, JSON.stringify({ projects: {}, mcpServers: { other: { command: "foreign" } } }));
  await assert.rejects(installClaudeStandaloneMcp(options), { code: "FIPPO_CLAUDE_PLUGIN_MIGRATION_REQUIRED" });
  assert.equal(await fs.readFile(settings, "utf8"), original);
  assert.equal((await installClaudeStandaloneMcp({ ...options, migratePlugin: true })).migratedPlugin, true);
  const updated = JSON.parse(await fs.readFile(settings, "utf8"));
  assert.deepEqual(updated.enabledPlugins, { [legacy]: false, [branded]: false, other: true });
  assert.deepEqual(updated.hooks.PreToolUse[0], group);
  assert.deepEqual(updated.permissions, { allow: ["Read"] });
  const profile = JSON.parse(await fs.readFile(config, "utf8"));
  assert.deepEqual(profile.mcpServers.other, { command: "foreign" });
  assert.deepEqual(profile.projects, {});
  assert.equal((await installClaudeStandaloneMcp(options)).changed, false);
  await assert.rejects(fs.stat(path.join(options.home, ".claude.json")), { code: "ENOENT" });
});

test("invalid Claude config or another server occupying either name cannot partially disable the plugin", async t => {
  const options = await claudeFixture(t);
  const settings = path.join(options.home, ".claude", "settings.json");
  await fs.mkdir(path.dirname(settings));
  const original = '{"enabledPlugins":{"fippo-agent-workspaces@fippo-plugins":true}}';
  await fs.writeFile(settings, original);
  for (const before of ['{"private":"hidden data"', '{"mcpServers":{"fippo":{"command":"other"}}}',
    '{"mcpServers":{"fippo-remote-skills":{"command":"other"}}}']) {
    const config = path.join(options.home, ".claude.json");
    await fs.writeFile(config, before);
    await assert.rejects(installClaudeStandaloneMcp({ ...options, migratePlugin: true }),
      /^Error: FIPPO_CLAUDE_(CONFIG_INVALID|SERVER_CONFLICT)$/);
    assert.equal(await fs.readFile(config, "utf8"), before);
    assert.equal(await fs.readFile(settings, "utf8"), original);
  }
});
