import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { installCodexStandaloneMcp, installDeepseekBundle, readCodexPluginUpdateInventory,
  verifyCodexStandaloneMigration } from "../host-runtime/scripts/trelio-workspace.mjs";
import { pluginDirectory } from "./test-layout.mjs";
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
  const options = { shellRoot: pluginDirectory, configDirectory: directory, configPath };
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
    await fs.readFile(path.join(pluginDirectory, "scripts", loaderName)));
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
  const manifest = JSON.parse(await fs.readFile(path.join(pluginDirectory, ".codex-plugin/plugin.json"), "utf8"));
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
  const options = { pluginRoot: pluginDirectory, configDirectory: directory };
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
    const options = { shellRoot: pluginDirectory, configDirectory: directory, configPath };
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
