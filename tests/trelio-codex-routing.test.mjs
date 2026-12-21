import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  CODEX_TRELIO_DIRECT_TOOL_NAMESPACES,
  CodexRoutingConfigError,
  applyCodexTrelioHookRouting,
  buildCodexLegacyMcpRemovalPatch,
  buildCodexRoutingConfigPatch,
  buildCodexStandaloneMcpPatch,
  configureCodexStandaloneMcp,
  inspectCodexTrelioHookSettings,
  readCodexPluginEnablement,
  readCodexAssistantMarketplaceSource,
  parseCodexTrelioHookSettings,
  migrateCodexLegacyTrelioMcpForRuntime,
  planCodexTrelioHookRouting,
  removeCodexLegacyTrelioMcpRegistration,
  resolveCodexConfigPath,
} from "../host-runtime/scripts/trelio-codex-routing.mjs";

const standalonePaths = { nodePath: path.resolve("fixture/Node 22/node.exe"),
  loaderPath: path.resolve("fixture/Трелио/trelio-host-runtime-loader.mjs") };
const legacyMainPlugin = '[plugins."trelio-agent-workspaces@trelio-plugins"]';
const legacyHookPlugin = '[plugins."trelio-agent-workspaces-hooks@trelio-plugins"]';

test("standalone config retains the original MCP App names and excludes the history alias from every model surface", () => {
  const config = [
    'model_reasoning_effort = "xhigh"',
    '[mcp_servers.other]', 'command = "keep-this"',
    legacyMainPlugin, 'enabled = true # original grant stays',
    legacyHookPlugin, 'enabled = true', "",
  ].join("\r\n");
  assert.throws(() => buildCodexStandaloneMcpPatch(config, standalonePaths),
    { code: "TRELIO_CODEX_PLUGIN_MIGRATION_REQUIRED" });
  const patch = buildCodexStandaloneMcpPatch(config, { ...standalonePaths, migratePlugin: true });
  assert.equal(patch.migratedPlugin, true);
  assert.ok(patch.nextSource.startsWith(config.replace("true # original", "false # original")));
  assert.match(patch.nextSource, /\[mcp_servers\.trelio-runtime\]\r\n[\s\S]*"mcp","--codex","unified"/u);
  assert.match(patch.nextSource, /\[mcp_servers\.trelio-runtime-local\]\r\n[\s\S]*"mcp","--codex","app-compat"[\s\S]*omit_tools_from = \["direct","deferred","code_mode"\]/u);
  assert.deepEqual(buildCodexStandaloneMcpPatch(patch.nextSource, standalonePaths),
    { nextSource: patch.nextSource, migratedPlugin: false });
  const formatted = patch.nextSource.replace('["direct","deferred","code_mode"]', '[ "direct", "deferred", "code_mode" ]');
  assert.equal(buildCodexStandaloneMcpPatch(formatted, standalonePaths).nextSource, formatted);
  const fresh = buildCodexStandaloneMcpPatch("", standalonePaths);
  assert.doesNotMatch(fresh.nextSource, /plugins|token|runtimeSessionProof|trelio-runtime|app-compat/u);
  assert.match(fresh.nextSource, /\[mcp_servers\.fippo-runtime\][\s\S]*"mcp","--codex","fippo"/u);
  assert.equal(buildCodexStandaloneMcpPatch(fresh.nextSource, standalonePaths).nextSource, fresh.nextSource);
  const old = patch.nextSource.slice(patch.nextSource.indexOf("[mcp_servers.trelio-runtime]"));
  assert.equal(buildCodexStandaloneMcpPatch(old, standalonePaths).nextSource, old);
  assert.throws(() => buildCodexStandaloneMcpPatch(old + fresh.nextSource, standalonePaths),
    { code: "TRELIO_CODEX_ROUTING_CONFIG_UNSUPPORTED" });
});

test("assistant standalone setup switches its two legacy plugins atomically and preserves human settings", () => {
  const legacy=[
    '[plugins."trelio-agent-workspaces@trelio-plugins"]', 'enabled = true', '',
    '[plugins."trelio-digital-assistant@trelio-digital-assistants"]', 'enabled = true', '',
    '[plugins."trelio-digital-assistant-hooks@trelio-digital-assistants"]', 'enabled = true', '',
  ].join("\n");
  const config={...standalonePaths,assistant:true};
  const applied=buildCodexStandaloneMcpPatch(legacy,{...config,migratePlugin:true});
  assert.equal(applied.migratedPlugin,true);
  assert.match(applied.nextSource,/trelio-agent-workspaces@trelio-plugins"\]\nenabled = true/);
  assert.match(applied.nextSource,/trelio-digital-assistant@trelio-digital-assistants"\]\nenabled = false/);
  assert.match(applied.nextSource,/trelio-digital-assistant-hooks@trelio-digital-assistants"\]\nenabled = false/);
  assert.match(applied.nextSource,/\[mcp_servers.trelio-assistant\]/);
  assert.match(applied.nextSource,/"bridge","assistant","mcp-direct"/);
  assert.deepEqual(buildCodexStandaloneMcpPatch(applied.nextSource,config),
    {nextSource:applied.nextSource,migratedPlugin:false});
});
test("explicit reinstall only upgrades exact eager Codex registrations and preserves App history", () => {
  for (const initial of ["", legacyMainPlugin + "\r\nenabled = false\r\n"]) {
    const fresh = buildCodexStandaloneMcpPatch(initial, standalonePaths).nextSource;
    assert.equal(fresh.match(/omit_tools_from = \[\]/gu)?.length, 1);
    const previous = fresh.replace("omit_tools_from = []", "omit_tools_from = [ 'deferred' ] # saved");
    const upgraded = buildCodexStandaloneMcpPatch(previous, standalonePaths).nextSource;
    assert.equal(upgraded, previous.replace("[ 'deferred' ]", "[]"));
    if (initial) {
      // A plugin switch and a shorter array may occur in either order.
      // Replacing one value must not move the other edit or touch App history.
      const header = initial.replace("false", "true");
      const after = previous.slice(initial.length) + header;
      const moved = buildCodexStandaloneMcpPatch(after, { ...standalonePaths, migratePlugin: true });
      assert.equal(moved.nextSource, upgraded.slice(initial.length) + initial);
      const hiddenConflict = previous.replace('["direct","deferred","code_mode"]', '["deferred"]');
      assert.throws(() => buildCodexStandaloneMcpPatch(hiddenConflict, standalonePaths),
        { code: "TRELIO_CODEX_ROUTING_CONFIG_UNSUPPORTED" });
    }
    assert.equal(buildCodexStandaloneMcpPatch(upgraded, standalonePaths).nextSource, upgraded);
    for (const conflict of [previous.replace("'deferred'", "'direct'"), previous.replace("[ 'deferred' ]", "[]\nomit_tools_from = []"),
      previous.replace("command = ", "command = 'foreign' # ")]) {
      assert.throws(() => buildCodexStandaloneMcpPatch(conflict, standalonePaths), { code: "TRELIO_CODEX_ROUTING_CONFIG_UNSUPPORTED" });
    }
  }
});

test("standalone installer leaves unknown MCP or plugin configuration intact", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-codex-mcp-config-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const configPath = path.join(root, "config.toml");
  for (const source of [
    '[mcp_servers."trelio-runtime"]\ncommand = "foreign"\n',
    'mcp_servers = { trelio-runtime = { command = "foreign" } }\n',
    '[mcp_servers]\n"trelio-runtime-local".command = "foreign"\n',
    '[mcp_servers.trelio-runtime-local.env]\nEXTRA = "foreign"\n',
    `${legacyMainPlugin}\nenabled = true\nenabled = false\n`,
  ]) {
    await writeFile(configPath, source);
    await assert.rejects(configureCodexStandaloneMcp({ ...standalonePaths, configPath, migratePlugin: true }),
      { code: "TRELIO_CODEX_ROUTING_CONFIG_UNSUPPORTED" });
    assert.equal(await readFile(configPath, "utf8"), source);
  }

  const unrelated = '\ufeff# leave unrelated settings byte-for-byte\r\nmodel_reasoning_effort = "high"\r\n';
  await writeFile(configPath, unrelated);
  assert.equal((await configureCodexStandaloneMcp({ ...standalonePaths, configPath })).restartRequired, true);
  const written = await readFile(configPath, "utf8");
  assert.ok(written.startsWith(unrelated));
  assert.equal((await configureCodexStandaloneMcp({ ...standalonePaths, configPath })).restartRequired, false);
  assert.equal(await readFile(configPath, "utf8"), written);
});

const hookStateKey = (event) => `trelio-agent-workspaces@trelio-plugins:hooks/hooks.json:${event}:0:0`;

test("dependency opt-out survives missing native cache and focused TOML reading never guesses inline or duplicate settings", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-plugin-enabled-")), configPath = path.join(root, "config.toml");
  const pluginId = "trelio-agent-workspaces-hooks@trelio-plugins";
  const read = () => readCodexPluginEnablement({ pluginId, configPath });
  try {
    assert.equal(await read(), null);
    for (const source of [
      `[plugins."${pluginId}"]\nenabled = false # explicit choice\n`,
      `plugins.'${pluginId}'.enabled = false\n`,
      `[plugins]\n"${pluginId}".enabled = false\n`,
    ]) {
      await writeFile(configPath, source);
      assert.equal(await read(), false);
      assert.equal(await readFile(configPath, "utf8"), source);
    }
    for (const source of [
      'plugins = {}', `[plugins]\n'${pluginId}' = { enabled = false }`,
      `[plugins.'${pluginId}']\nenabled = false\nenabled = true`,
      `[plugins.'${pluginId}']\nenabled = "false"`,
      `[[plugins.'${pluginId}']]\nenabled = false`,
    ]) { await writeFile(configPath, source); await assert.rejects(read(), CodexRoutingConfigError); }
    await writeFile(configPath, `[plugins.'other-${pluginId}']\nenabled=false\n[unrelated]\nnotes="""\n[plugins.'${pluginId}']\nenabled=false\n"""`);
    assert.equal(await read(), null);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('assistant marketplace source reads exact native TOML without guessing refs, opt-out or config writes',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'trelio-assistant-source-')),configPath=path.join(root,'config.toml');
  const read=()=>readCodexAssistantMarketplaceSource({configPath}),id='trelio-digital-assistant@trelio-digital-assistants';
  try{
    assert.deepEqual(await read(),{configured:false});
    const fields='source_type = "git"\n source = "https://github.com/trelio-ru/digital-assistants.git"\n ref = "v0.1.3" # exact native pin\n';
    for(const source of ['[marketplaces.trelio-digital-assistants]\n'+fields,
      '[marketplaces."trelio-digital-assistants"]\n'+fields,
      fields.split('\n').filter(Boolean).map(line=>'marketplaces.trelio-digital-assistants.'+line.trim()).join('\n')]){
      await writeFile(configPath,source);assert.deepEqual(await read(),{configured:true,ref:'v0.1.3'});
      assert.equal(await readFile(configPath,'utf8'),source);
    }
    await writeFile(configPath,'[marketplaces.trelio-digital-assistants]\nsource_type="git"\nsource="https://github.com/trelio-ru/digital-assistants.git"\n');
    assert.deepEqual(await read(),{configured:true,ref:null},'native default is observed, never called pinned');
    for(const source of ['[marketplaces.trelio-digital-assistants]',
      '[marketplaces]\ntrelio-digital-assistants={source_type="git"}',
      '[marketplaces.trelio-digital-assistants.ref]\nx="v0.1.3"',
      '[[marketplaces.trelio-digital-assistants]]\n'+fields,
      '[["marketplaces"."trelio-digital-assistants"]]\n'+fields,
      '[marketplaces.trelio-digital-assistants]\n'+fields+'[marketplaces.trelio-digital-assistants]\n',
      '[marketplaces.trelio-digital-assistants]\n'+fields+'ref="main"',
      '[marketplaces.trelio-digital-assistants]\n'+fields.replace('"v0.1.3"','true'),
      '[marketplaces.trelio-digital-assistants]\n'+fields.replace('trelio-ru/digital-assistants.git','other/foreign.git')]){
      await writeFile(configPath,source);await assert.rejects(read(),CodexRoutingConfigError);
      assert.equal(await readFile(configPath,'utf8'),source);
    }
    await writeFile(configPath,`[plugins."${id}"]\nenabled=true\n`);
    assert.equal(await readCodexPluginEnablement({pluginId:id,configPath}),true);
    await writeFile(configPath,`[plugins."${id}"]\nenabled=false\n`);
    assert.equal(await readCodexPluginEnablement({pluginId:id,configPath}),false);
    await assert.rejects(readCodexPluginEnablement({pluginId:'foreign',configPath}));
  }finally{await rm(root,{recursive:true,force:true});}
});

test("persisted hook inspection separates disabled PreToolUse, saved trust and unknown live state", () => {
  const source = [
    'api_key = "synthetic-private-value"',
    '[features]', 'hooks = true',
    `[hooks.state."${hookStateKey("session_start")}"]`, 'enabled = true',
    `[hooks.state."${hookStateKey("pre_tool_use")}"]`,
    'enabled = false # a trusted hook can still be disabled',
    'trusted_hash = "sha256:synthetic-private-hash"',
    `[hooks.state."${hookStateKey("session_end")}"]`, 'enabled = true',
  ].join('\r\n');
  const result = parseCodexTrelioHookSettings(source);
  assert.equal(result.scope, "user_config_on_disk");
  assert.equal(result.effectiveState, "unknown");
  assert.equal(result.hooksFeatureEnabled, true);
  assert.equal(result.events.SessionStart.enabled, true);
  assert.equal(result.events.SessionEnd.enabled, true);
  assert.deepEqual(result.events.PreToolUse, { enabled: false, trustedHashPresent: true });
  assert.doesNotMatch(JSON.stringify(result), /synthetic-private|api_key|sha256:/u);
});

test("persisted hook inspection respects exact TOML keys and never merges profiles or lookalikes", () => {
  const key = hookStateKey("pre_tool_use");
  const source = [
    `hooks.state.'${key}'.enabled = true`,
    `[hooks.state.'other-${key}']`, 'enabled = false',
    `[hooks.state.'${key}:extra']`, 'enabled = false',
    `[profiles.work.hooks.state.'${key}']`, 'enabled = false',
    '[unrelated]', 'notes = """',
    `[hooks.state.'${key}']`, 'enabled = false', '"""',
  ].join('\n');
  const result = parseCodexTrelioHookSettings(source);
  assert.equal(result.events.PreToolUse.enabled, true);
  assert.equal(result.events.PreToolUse.trustedHashPresent, false);
  assert.equal(result.events.SessionStart.enabled, null);
  assert.equal(result.hooksFeatureEnabled, null);
  assert.equal(parseCodexTrelioHookSettings('[features]\ncodex_hooks = false').legacyHooksFeatureEnabled, false);
  for (const source of [
    'hooks = { state = {} }',
    `[hooks.state.'${key}']\nenabled = "false"`,
    `[hooks.state.'${key}']\nenabled = false\nenabled = true`,
    `[[hooks.state.'${key}']]\nenabled = false`,
  ]) assert.throws(() => parseCodexTrelioHookSettings(source), CodexRoutingConfigError);
});

test("persisted hook reader is read-only and unavailable settings never become disabled", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "trelio-hook-settings-"));
  const configPath = path.join(directory, "config.toml");
  try {
    assert.equal((await inspectCodexTrelioHookSettings({ configPath })).status, "config_missing");
    const source = `[hooks.state.'${hookStateKey("pre_tool_use")}']\nenabled = false\n`;
    await writeFile(configPath, source);
    const result = await inspectCodexTrelioHookSettings({ configPath });
    assert.equal(result.events.PreToolUse.enabled, false);
    assert.equal(await readFile(configPath, "utf8"), source);
    await writeFile(configPath, 'hooks = { state = {} }');
    assert.deepEqual(await inspectCodexTrelioHookSettings({ configPath }), {
      status: "unsupported", scope: "user_config_on_disk", effectiveState: "unknown",
    });
    await rm(configPath);
    await mkdir(configPath);
    assert.deepEqual(await inspectCodexTrelioHookSettings({ configPath }), {
      status: "unavailable", scope: "user_config_on_disk", effectiveState: "unknown",
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Codex config path follows CODEX_HOME and the Windows user profile", () => {
  assert.equal(resolveCodexConfigPath({
    platform: "win32",
    environment: { USERPROFILE: "C:\\Users\\Ada" },
    homeDirectory: "C:\\Fallback",
  }), "C:\\Users\\Ada\\.codex\\config.toml");
  assert.equal(resolveCodexConfigPath({
    platform: "win32",
    environment: { CODEX_HOME: "D:\\CodexData", USERPROFILE: "C:\\Users\\Ada" },
    homeDirectory: "C:\\Fallback",
  }), "D:\\CodexData\\config.toml");
});

test("legacy Trelio MCP patch removes the exact server and all descendant tables", () => {
  const source = [
    "model = \"gpt-test\"",
    "",
    "[mcp_servers.\"trelio-mcp\"]",
    "command = \"node\"",
    "args = [\"legacy-server.mjs\"]",
    "",
    "[mcp_servers.\"trelio-mcp\".env]",
    "LEGACY_ONLY = \"1\"",
    "",
    "[mcp_servers.trelio-mcp.tools.get_task]",
    "enabled = false",
    "",
    "[mcp_servers.\"trelio-mcp-dev\"]",
    "command = \"keep-me\"",
    "",
    "[mcp_servers.trelio]",
    "url = \"https://trelio.example/mcp\"",
    "",
  ].join("\n");

  const patch = buildCodexLegacyMcpRemovalPatch(source);

  assert.equal(patch.status, "action_required");
  assert.doesNotMatch(patch.nextSource, /legacy-server|LEGACY_ONLY|tools\.get_task/u);
  assert.match(patch.nextSource, /\[mcp_servers\."trelio-mcp-dev"\]/u);
  assert.match(patch.nextSource, /command = "keep-me"/u);
  assert.match(patch.nextSource, /\[mcp_servers\.trelio\]/u);
  assert.match(patch.nextSource, /https:\/\/trelio\.example\/mcp/u);
  assert.equal(buildCodexLegacyMcpRemovalPatch(patch.nextSource).status, "ready");
});

test("legacy Trelio MCP patch removes exact dotted assignments only", () => {
  const source = [
    "mcp_servers.trelio-mcp.command = \"remove-me\"",
    "mcp_servers.\"trelio-mcp\".args = [\"remove-me-too\"]",
    "mcp_servers.trelio-mcp-dev.command = \"keep-me\"",
    "",
  ].join("\r\n");

  const patch = buildCodexLegacyMcpRemovalPatch(source);

  assert.equal(patch.status, "action_required");
  assert.doesNotMatch(patch.nextSource, /remove-me/u);
  assert.match(patch.nextSource, /trelio-mcp-dev\.command = "keep-me"\r\n/u);
  assert.equal(patch.nextSource.replaceAll("\r\n", "").includes("\n"), false);
});

test("legacy Trelio MCP migration is automatic, value-free and idempotent", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "trelio-codex-legacy-mcp-"));
  const configPath = path.join(directory, "config.toml");
  try {
    await writeFile(configPath, [
      "secret_setting = \"must-stay-private\"",
      "",
      "[mcp_servers.trelio-mcp]",
      "command = \"legacy\"",
      "",
      "[mcp_servers.trelio]",
      "url = \"https://trelio.example/mcp\"",
      "",
    ].join("\n"), { mode: 0o600 });

    const removed = await removeCodexLegacyTrelioMcpRegistration({ configPath });
    assert.deepEqual(removed, {
      schemaVersion: 1,
      status: "removed",
      serverName: "trelio-mcp",
      restartRequired: true,
    });
    assert.doesNotMatch(JSON.stringify(removed), /must-stay-private|trelio-codex-legacy/u);
    const nextSource = await readFile(configPath, "utf8");
    assert.match(nextSource, /secret_setting = "must-stay-private"/u);
    assert.doesNotMatch(nextSource, /\[mcp_servers\.trelio-mcp\]/u);
    assert.match(nextSource, /\[mcp_servers\.trelio\]/u);

    assert.deepEqual(await removeCodexLegacyTrelioMcpRegistration({ configPath }), {
      schemaVersion: 1,
      status: "not_found",
      serverName: "trelio-mcp",
      restartRequired: false,
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("runtime migration skips Claude and converts Codex write failures to a typed blocker", async () => {
  let migrationCalls = 0;
  const skipped = await migrateCodexLegacyTrelioMcpForRuntime({
    environment: {
      CLAUDE_PLUGIN_ROOT: "/plugin",
      // A shell may carry this unrelated variable into Claude Code; it must
      // not turn a Claude plugin process into a Codex migration owner.
      CODEX_HOME: "/inherited/codex",
    },
    migrate: async () => {
      migrationCalls += 1;
      return { status: "removed" };
    },
  });
  assert.equal(skipped.status, "not_applicable");
  assert.equal(migrationCalls, 0);

  const blocked = await migrateCodexLegacyTrelioMcpForRuntime({
    environment: { CODEX_HOME: "/codex" },
    migrate: async () => {
      throw new CodexRoutingConfigError(
        "TRELIO_CODEX_ROUTING_CONFIG_UNSAFE",
        "config is a symlink",
      );
    },
  });
  assert.equal(blocked.status, "blocked");
  assert.equal(blocked.error.code, "TRELIO_CODEX_ROUTING_CONFIG_UNSAFE");
  assert.match(blocked.error.message, /config is a symlink/u);
});

for (const manifest of ["plugin.json", "gigacode-extension.json"]) {
test(`native ${manifest} startup never migrates a foreign Codex configuration`, async (t) => {
  const pluginRoot = await mkdtemp(path.join(os.tmpdir(), "trelio-antigravity-startup-"));
  t.after(() => rm(pluginRoot, { recursive: true, force: true }));
  await writeFile(path.join(pluginRoot, manifest), JSON.stringify({ name: "trelio-agent-workspaces" }));
  const result = await migrateCodexLegacyTrelioMcpForRuntime({
    environment: { TRELIO_PLUGIN_ROOT: pluginRoot, CODEX_HOME: "/foreign", CODEX_THREAD_ID: "inherited-thread" },
    migrate: async () => assert.fail("Native startup must not read or change Codex config"),
  });
  assert.equal(result.status, "not_applicable");
  assert.equal(result.restartRequired, false);
});
}

test("routing patch creates one focused Code Mode table", () => {
  const patch = buildCodexRoutingConfigPatch("model = \"gpt-test\"\n");

  assert.equal(patch.status, "action_required");
  assert.deepEqual(patch.missingNamespaces, CODEX_TRELIO_DIRECT_TOOL_NAMESPACES);
  assert.equal(
    patch.nextSource,
    "model = \"gpt-test\"\n\n[features.code_mode]\n"
      + "direct_only_tool_namespaces = [\"mcp__trelio\",\"mcp__trelio_remote_skills\"]\n",
  );
});

test("routing patch merges existing namespaces and preserves CRLF plus trailing comments", () => {
  const source = [
    "[features.code_mode]",
    "direct_only_tool_namespaces = [\"mcp__other\", \"mcp__trelio\"] # keep",
    "",
    "[features]",
    "hooks = true",
    "",
  ].join("\r\n");
  const patch = buildCodexRoutingConfigPatch(source);

  assert.equal(patch.status, "action_required");
  assert.deepEqual(patch.missingNamespaces, ["mcp__trelio_remote_skills"]);
  assert.match(
    patch.nextSource,
    /direct_only_tool_namespaces = \["mcp__other", "mcp__trelio", "mcp__trelio_remote_skills"\] # keep\r\n/u,
  );
  assert.equal(patch.nextSource.replaceAll("\r\n", "").includes("\n"), false);

  const ready = buildCodexRoutingConfigPatch(patch.nextSource);
  assert.equal(ready.status, "ready");
  assert.equal(ready.nextSource, patch.nextSource);
});

test("routing patch keeps an existing table and unrelated settings", () => {
  const source = [
    "[features.code_mode]",
    "enabled = false",
    "",
    "[projects.\"C:/work\"]",
    "trust_level = \"trusted\"",
    "",
  ].join("\n");
  const patch = buildCodexRoutingConfigPatch(source);

  assert.match(
    patch.nextSource,
    /enabled = false\n\ndirect_only_tool_namespaces = \["mcp__trelio","mcp__trelio_remote_skills"\]\n\n\[projects\./u,
  );
  assert.match(patch.nextSource, /trust_level = "trusted"/u);
});

test("routing patch recognizes quoted Code Mode table keys", () => {
  const source = [
    "[features.\"code\\U0000005Fmode\"]",
    "'direct_only_tool_namespaces' = ['mcp__other']",
    "",
  ].join("\n");
  const patch = buildCodexRoutingConfigPatch(source);

  assert.equal(patch.status, "action_required");
  assert.match(
    patch.nextSource,
    /'direct_only_tool_namespaces' = \['mcp__other', "mcp__trelio", "mcp__trelio_remote_skills"\]/u,
  );
  assert.doesNotMatch(patch.nextSource, /\n\[features\.code_mode\]\n/u);
});

test("routing patch migrates the legacy Codex feature boolean without changing its value", () => {
  for (const enabled of ["true", "false"]) {
    const source = [
      "[features]",
      `code_mode = ${enabled} # keep state`,
      "hooks = true",
      "",
    ].join("\r\n");
    const patch = buildCodexRoutingConfigPatch(source);

    assert.equal(patch.status, "action_required");
    assert.equal(patch.migratesLegacyBoolean, true);
    assert.doesNotMatch(patch.nextSource, /^code_mode\s*=/mu);
    assert.match(patch.nextSource, /\[features\]\r\nhooks = true/u);
    assert.match(
      patch.nextSource,
      new RegExp(`\\[features\\.code_mode\\]\\r\\nenabled = ${enabled} # keep state`, "u"),
    );
    assert.equal(patch.nextSource.replaceAll("\r\n", "").includes("\n"), false);
  }
});

test("routing patch fails closed for ambiguous tables and commented target arrays", () => {
  assert.throws(
    () => buildCodexRoutingConfigPatch("features = { code_mode = { enabled = true } }\n"),
    (error) => error instanceof CodexRoutingConfigError
      && error.code === "TRELIO_CODEX_ROUTING_CONFIG_UNSUPPORTED",
  );
  assert.throws(
    () => buildCodexRoutingConfigPatch("[features]\ncode_mode = { enabled = false }\n"),
    (error) => error instanceof CodexRoutingConfigError
      && error.code === "TRELIO_CODEX_ROUTING_CONFIG_UNSUPPORTED",
  );
  assert.throws(
    () => buildCodexRoutingConfigPatch("features.code_mode.enabled = true\n"),
    (error) => error instanceof CodexRoutingConfigError
      && error.code === "TRELIO_CODEX_ROUTING_CONFIG_UNSUPPORTED",
  );
  assert.throws(
    () => buildCodexRoutingConfigPatch([
      "[features.code_mode]",
      "direct_only_tool_namespaces = [",
      "  \"mcp__other\", # user note",
      "]",
      "",
    ].join("\n")),
    (error) => error instanceof CodexRoutingConfigError
      && error.code === "TRELIO_CODEX_ROUTING_CONFIG_UNSUPPORTED",
  );
});

test("plan is value-free and apply requires exact confirmation", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "trelio-codex-routing-"));
  const configPath = path.join(directory, "config.toml");
  try {
    await writeFile(configPath, "api_key = \"must-not-leak\"\n", { mode: 0o600 });
    const plan = await planCodexTrelioHookRouting({ configPath });

    assert.equal(plan.status, "action_required");
    assert.match(plan.planHash, /^[0-9a-f]{64}$/u);
    assert.deepEqual(plan.change.add, CODEX_TRELIO_DIRECT_TOOL_NAMESPACES);
    assert.doesNotMatch(JSON.stringify(plan), /must-not-leak|trelio-codex-routing-/u);
    assert.match(plan.verification, /вернитесь в этот же чат/u);
    assert.match(plan.verification, /Новый чат с той же выбранной папкой нужен только если/u);
    assert.doesNotMatch(plan.verification, /новый чат\s+(?:того же )?проекта/iu);
    assert.doesNotMatch(plan.verification, /новую задачу/u);

    await assert.rejects(
      applyCodexTrelioHookRouting({ configPath, planHash: plan.planHash, confirmed: false }),
      (error) => error.code === "TRELIO_CODEX_ROUTING_CONFIRMATION_REQUIRED",
    );
    const applied = await applyCodexTrelioHookRouting({
      configPath,
      planHash: plan.planHash,
      confirmed: true,
    });
    assert.equal(applied.status, "applied");
    assert.equal(applied.restartRequired, true);
    assert.match(applied.verification, /вернитесь в этот же чат/u);
    assert.match(applied.verification, /Новый чат с той же выбранной папкой нужен только если/u);
    assert.doesNotMatch(applied.verification, /новый чат\s+(?:того же )?проекта/iu);
    assert.doesNotMatch(applied.verification, /новую задачу/u);
    assert.match(await readFile(configPath, "utf8"), /mcp__trelio_remote_skills/u);

    const ready = await planCodexTrelioHookRouting({ configPath });
    assert.equal(ready.status, "ready");
    assert.equal(ready.planHash, null);
    assert.match(ready.verification, /Пользовательский config Codex/u);
    assert.match(ready.verification, /текущем чате/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("apply rejects a stale plan without overwriting the newer config", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "trelio-codex-routing-stale-"));
  const configPath = path.join(directory, "config.toml");
  try {
    await writeFile(configPath, "model = \"first\"\n");
    const plan = await planCodexTrelioHookRouting({ configPath });
    await writeFile(configPath, "model = \"newer\"\n");

    await assert.rejects(
      applyCodexTrelioHookRouting({
        configPath,
        planHash: plan.planHash,
        confirmed: true,
      }),
      (error) => error.code === "TRELIO_CODEX_ROUTING_PLAN_STALE",
    );
    assert.equal(await readFile(configPath, "utf8"), "model = \"newer\"\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("plan refuses a non-file config target", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "trelio-codex-routing-unsafe-"));
  const configPath = path.join(directory, "config.toml");
  try {
    await mkdir(configPath);
    await assert.rejects(
      planCodexTrelioHookRouting({ configPath }),
      (error) => error.code === "TRELIO_CODEX_ROUTING_CONFIG_UNSAFE",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("assistant bootstrap uses only the official native installation and reconciles a lost reply", async t => {
  const { setupAssistantPlugin } = await import("../host-runtime/scripts/trelio-workspace.mjs");
  const home = await mkdtemp(path.join(os.tmpdir(), "fippo-assistant-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const name = "trelio-digital-assistants";
  const pluginId = "trelio-digital-assistant@" + name;
  let source = "https://github.com/trelio-ru/digital-assistants.git";
  const writes = [];
  let registered = false, installed = false, enabled = true;
  const options = { environment: { CODEX_HOME: home }, execFileCommand: async (command, args) => {
    assert.equal(command, "codex");
    const json = object => ({ stdout: JSON.stringify(object) });
    if (args[2] === "list") return json({ marketplaces: registered ? [
      { name, root: home, marketplaceSource: { sourceType: "git", source } }] : [] });
    if (args[1] === "list") return json({ installed: installed ? [{ pluginId, installed, enabled }] : [] });
    writes.push(args);
    if (args[1] === "marketplace") registered = true;
    else installed = true;
    throw new Error("lost reply");
  } };
  assert.equal((await setupAssistantPlugin("status", options)).installed, false);
  assert.equal(writes.length, 0);
  assert.deepEqual(await setupAssistantPlugin("install", options), { state: "plugin", installed: true, enabled: true });
  assert.deepEqual(writes, [["plugin", "marketplace", "add", source, "--ref", "main", "--json"],
    ["plugin", "add", pluginId, "--json"]]);
  enabled = false;
  assert.equal((await setupAssistantPlugin("install", options)).enabled, false);
  source = "https://example.org/another.git";
  await assert.rejects(setupAssistantPlugin("install", options), /официального/u);
  assert.equal(writes.length, 2);
});
