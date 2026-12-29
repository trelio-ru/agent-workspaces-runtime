import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

// These scenarios share the folder onboarding suite on every hosted OS.
import "./folder-instruction-review.mjs";
import "./folder-protection.mjs";
import { unlockTestInstructions } from "./folder-instructions-fixture.mjs";
import {
  TrelioFolderOnboardingError,
  applyTrelioFolderOnboarding,
  buildMultiToolExtensionSource,
  ensureWorkingFolderGitIgnore,
  MULTITOOL_FOLDER_LOADER, FIPPO_MULTITOOL_FOLDER_LOADER,
  MULTITOOL_CHAT_RECEIPT_FIELD,
  MULTITOOL_SCOPE_TOOL_NAME,
  MULTITOOL_SKILL_RECEIPT_FIELD,
  MULTITOOL_SKILL_RECEIPT_TTL_MS,
  prepareTrelioFolderOnboarding,
  prepareTrelioFolderDiagnostic,
  refreshCodexFolderInstructions,
  projectFolderGitHistoryBlocker,
  readMultiToolExtensionScope,
} from "../host-runtime/scripts/trelio-folder-onboarding.mjs";
import { handleTrelioWorkspaceActionOperation } from "../host-runtime/scripts/trelio-local-context.mjs";
import { withMcpConnection } from "../host-runtime/scripts/trelio-runtime-chat-binding.mjs";
import { createCodexMcpHandler, createCodexUnifiedMcpHandler, createKimiLocalMcpHandler, createKimiMcpHandler, createMultiToolConnection,
  handleLocalMcpMessage, handleToolCall } from "../host-runtime/scripts/trelio-remote-mcp.mjs";
import { buildAgentSkillRuntimeEnvironment, consumeMultiToolSkillCallReceipt, ensurePrivateDirectory, writePrivateJsonFile,
  withWorkspaceExecutionProfile } from "../host-runtime/scripts/trelio-workspace.mjs";
import { browserExecutionDirectory } from "../host-runtime/scripts/trelio-browser-session.mjs";

const execFileAsync = promisify(execFile);
const temporaryRoots = new Set();

const makeRoot = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-folder-onboarding-"));
  temporaryRoots.add(root);
  return root;
};

const runGit = async (root, ...argumentsList) => execFileAsync(
  "git",
  argumentsList,
  { cwd: root, encoding: "utf8" },
);

const runGitWithEnvironment = async (root, environment, ...argumentsList) => execFileAsync(
  "git",
  argumentsList,
  {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, ...environment },
  },
);

// Codex turn-diff refs intentionally point straight to trees. Building one
// through an isolated temporary index lets the test exercise the real object
// graph without creating a commit, HEAD or user-visible staging state.
const writeTurnDiffTree = async (root, ...paths) => {
  const indexPath = path.join(root, ".git", "onboarding-test-index");
  const environment = { GIT_INDEX_FILE: indexPath };
  await runGitWithEnvironment(root, environment, "add", "--", ...(paths.length ? paths : ["AGENTS.md"]));
  const { stdout } = await runGitWithEnvironment(root, environment, "write-tree");
  await fs.rm(indexPath, { force: true });
  return stdout.trim();
};

const binding = {
  company: { name: "Тестовая компания", slug: "test-company" },
};
const legacyProject = { name: "Рабочий проект", slug: "work-project" };
const managedRootRule = "This root instruction file is managed by Fippo. Never edit, unlock or replace it, or create AGENTS.override.md here. Save work and rules in Fippo.";

const mockMultiToolLauncher = async () => {
  const pluginRoot = await makeRoot();
  await fs.mkdir(path.join(pluginRoot, "scripts"));
  const loader = path.join(pluginRoot, "scripts", "trelio-host-runtime-loader.mjs");
  await fs.writeFile(loader, "");
  return { loader, dependencies: { multiToolLauncher: { pluginRoot } } };
};

for (const clientKind of ["codex", "claude-code", "cursor", "antigravity", "deepseek-harness", "kimi-work", "multitool", "mimo-desktop", "minimax-code", "opencode-desktop"]) {
  test(`${clientKind} binds and refreshes the folder without replacing personal instructions`, async () => {
    const root = await makeRoot();
    const personal = "# Personal\n\nKeep my formatting.\n";
    await fs.writeFile(path.join(root, "AGENTS.md"), personal);
    const native = ["cursor", "antigravity", "deepseek-harness", "kimi-work", "multitool", "mimo-desktop", "minimax-code", "opencode-desktop"].includes(clientKind);
    const { dependencies } = clientKind === "multitool" ? await mockMultiToolLauncher() : {};
    await assert.rejects(handleToolCall("https://trelio.example", "diagnose_trelio_installation", {
      clientKind, intent: "folder_onboarding",
      folderOnboarding: { folderPath: root, ...binding, project: legacyProject },
    }), { code: "TRELIO_FOLDER_ONBOARDING_INVALID_INPUT" });
    const response = await handleToolCall("https://trelio.example", "diagnose_trelio_installation", {
      clientKind, intent: "folder_onboarding", folderOnboarding: { folderPath: root, ...binding },
    }, dependencies ? { folderOnboardingPrepare: (input) => prepareTrelioFolderOnboarding(input, dependencies) } : {});
    const prepared = JSON.parse(response.content[0].text);
    assert.deepEqual(prepared.plan.changes.map((change) => change.path), [
      "AGENTS.md",
      ...(!native ? ["CLAUDE.md"] : []),
      ...(clientKind === "multitool" ? [MULTITOOL_FOLDER_LOADER] : []),
    ]);
    // Execute the exact advertised action through the production dispatcher.
    // Calling the file writer directly would miss a client rejected between
    // a successful plan and its apply, including the native Harness adapter.
    const actionOptions = {
      runBridge: async () => assert.fail("Folder binding must stay in the host"),
      ...(dependencies ? { folderOnboardingApply: (input) => applyTrelioFolderOnboarding(input, dependencies) } : {}),
    };
    const result = await handleTrelioWorkspaceActionOperation(
      "https://trelio.example", prepared.plan.apply.arguments, actionOptions,
    );
    assert.equal(result.status, "applied");
    const current = await fs.readFile(path.join(root, "AGENTS.md"), "utf8");
    assert.equal(current, personal + "\n" + [
      "<!-- trelio-agent-workspaces:start -->", "## Fippo", "",
      'This folder is linked to the company "Тестовая компания" (`test-company`).', "",
      "Use Fippo context for every request in this folder.",
      managedRootRule,
      "<!-- trelio-agent-workspaces:end -->", "",
    ].join("\n"));
    assert.equal((current.match(/trelio-agent-workspaces:start/gu) ?? []).length, 1);
    if (native) await assert.rejects(fs.stat(path.join(root, "CLAUDE.md")), { code: "ENOENT" });
    if (clientKind === "multitool") {
      assert.equal(result.nextAction.code, "RESTART_MULTITOOL_AND_START_NEW_CHAT");
      assert.deepEqual(await readMultiToolExtensionScope(root), { companySlug: binding.company.slug });
    }
    const healthy = await prepareTrelioFolderDiagnostic({ folderPath: root }, clientKind);
    assert.equal(healthy.status, "ready");
    assert.equal(healthy.scope.companySlug, binding.company.slug);
    const codex = await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
    assert.equal(codex.instructions.templateSha256, healthy.instructions.templateSha256);
    await makeTemplateOutdated(root);
    const outdated = await prepareTrelioFolderDiagnostic({ folderPath: root }, clientKind);
    assert.equal(outdated.status, "refresh_available");
    await handleTrelioWorkspaceActionOperation(
      "https://trelio.example", outdated.refresh.action.arguments, actionOptions,
    );
    assert.equal(await fs.readFile(path.join(root, "AGENTS.md"), "utf8"), current);
  });
}

for (const fippo of [false, true]) test(`MultiTool installs and reuses the ${fippo ? "new" : "original"} loader for a bound folder`, async () => {
  const root = await makeRoot();
  const previous = await prepareTrelioFolderOnboarding({ folderPath: root, clientKind: "mimo-desktop", ...binding });
  await applyTrelioFolderOnboarding(previous.plan.apply.arguments.parameters);
  const agents = await fs.readFile(path.join(root, "AGENTS.md"));
  assert.equal((await prepareTrelioFolderDiagnostic({ folderPath: root }, "multitool")).refresh, null);
  await assert.rejects(fs.stat(path.join(root, MULTITOOL_FOLDER_LOADER)), { code: "ENOENT" });

  const { loader, dependencies } = await mockMultiToolLauncher();
  dependencies.multiToolLauncher.fippo = fippo;
  const exactFolder = await fs.realpath(root);
  const writeArtifact = (version) => fs.writeFile(loader, [
    "import assert from 'node:assert/strict';",
    "import { realpath } from 'node:fs/promises';",
    `assert.deepEqual(process.argv.slice(2, 6), ${JSON.stringify(["bridge", "multitool", "extension", "--folder"])});`,
    // Windows can put a short 8.3 profile path in TEMP. The signed entry
    // resolves both spellings to the same folder before reading its binding.
    `assert.equal(await realpath(process.argv[6]), ${JSON.stringify(exactFolder)});`,
    "assert.equal(process.argv.length, 7);",
    `console.log(JSON.stringify({ schemaVersion: 1, scope: { companySlug: 'test-company' },
      source: 'export const createTrelioMultiToolExtension = () => ({ version: ${version} });' }));`,
  ].join("\n"));
  await writeArtifact(1);
  const file = fippo ? FIPPO_MULTITOOL_FOLDER_LOADER : MULTITOOL_FOLDER_LOADER;
  const input = { folderPath: root, clientKind: "multitool", ...binding };
  const prepared = await prepareTrelioFolderOnboarding(input, dependencies);
  assert.deepEqual(prepared.plan.changes.map(({ path: file, action }) => [file, action]),
    [["AGENTS.md", "none"], [file, "create"]]);
  const args = prepared.plan.apply.arguments.parameters;
  await applyTrelioFolderOnboarding(args, dependencies);
  const extension = path.join(root, file);
  const source = await fs.readFile(extension, "utf8");
  assert.equal(source.includes('artifact.scope, "fippo"'), fippo);
  const adapter = (await import(pathToFileURL(extension).href))[fippo ? "fippo" : "trelio"];
  assert.deepEqual(await adapter({ directory: root }), { version: 1 });
  await writeArtifact(2);
  assert.deepEqual(await adapter({ directory: root }), { version: 2 });
  assert.deepEqual(await fs.readFile(path.join(root, "AGENTS.md")), agents);
  assert.equal(await fs.readFile(extension, "utf8"), source);
  assert.equal((await applyTrelioFolderOnboarding(args, dependencies)).status, "already_configured");

  // Upgrade the exact old template under the regular reviewed apply plan.
  // An extra byte, even in the old version, belongs to the user.
  assert.match(source, /timeout: 120000,/u);
  const legacy = source.replace("timeout: 120000,", "timeout: 20000,");
  await fs.writeFile(extension, legacy + "\n");
  await assert.rejects(prepareTrelioFolderOnboarding(input, dependencies), { code: "TRELIO_MULTITOOL_PLUGIN_CONFLICT" });
  await fs.writeFile(extension, legacy);
  const upgrade = await prepareTrelioFolderOnboarding(input, dependencies);
  assert.equal(upgrade.plan.multiToolExtension.restartRequired, true);
  await applyTrelioFolderOnboarding(upgrade.plan.apply.arguments.parameters, dependencies);
  assert.equal(await fs.readFile(extension, "utf8"), source);
  assert.equal((await prepareTrelioFolderOnboarding(input, dependencies)).plan.multiToolExtension.restartRequired, false);
  await fs.writeFile(extension, "// Local plugin\n");
  await assert.rejects(prepareTrelioFolderOnboarding(input, dependencies), { code: "TRELIO_MULTITOOL_PLUGIN_CONFLICT" });
  assert.equal(await fs.readFile(extension, "utf8"), "// Local plugin\n");
});

for (const server of ["trelio", "fippo"]) for (const encrypted of [false, true]) {
  test(`MultiTool ${server} transfers complete ${encrypted ? "encrypted project" : "plain company"} rules through the native extension`, async () => {
    const root = await makeRoot();
    const source = buildMultiToolExtensionSource(root, root);
    const { createTrelioMultiToolExtension: factory } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
    const scope = { companySlug: "test-company", ...(encrypted && { projectSlug: "work-project" }) };
    const hooks = factory({ client: { session: {
      get: async ({ path: { id } }) => ({ data: id === "child" ? { parentID: "chat" } : { id } }),
    } } }, scope, server === "trelio" ? undefined : server);
    const read = { sessionID: "chat", callID: "1", tool: `${server}_${MULTITOOL_SCOPE_TOOL_NAME}` };
    const browser = { ...read, callID: "browser", tool: "browser_tabs_list" };
    const prompt = async (sessionID) => {
      const output = { system: [] };
      await hooks["experimental.chat.system.transform"]({ sessionID }, output);
      return output.system.join("\n");
    };

    // The report was a 51 KiB one-line JSON result. Use UTF-8 bytes that
    // exceed that result and verify both independent Markdown fields to EOF.
    const workingRulesMarkdown = "Действующее правило.\n".repeat(1800) + "Последнее рабочее правило.";
    const personalProfileMarkdown = "Личное предпочтение.\n".repeat(40) + "Конец профиля.";
    const payload = { company: { slug: scope.companySlug }, project: scope.projectSlug ? { slug: scope.projectSlug } : null,
      effective: { compiledMarkdown: workingRulesMarkdown }, personalProfile: { effective: { compiledMarkdown: personalProfileMarkdown } },
      current: { instructionsMarkdown: "Редактируемая версия для другого режима." },
      unfiledQueue: { companySlug: scope.companySlug, count: 0 },
    };
    const nativeResult = { structuredContent: payload, content: [{ type: "text", text: JSON.stringify(payload) }] };
    const continuation = { schemaVersion: 1, route: "action", parameters: {
      companySlug: scope.companySlug, nativeTool: "get_agent_instructions", arguments: { ...scope, includeHistory: false },
    } };
    const route = { structuredContent: { code: "MCP_LOCAL_CONTEXT_REQUIRED", providerSelection: {
      provider: "local_company_context", server: "trelio", tool: "continue_trelio_local_action",
      nativeTool: "get_agent_instructions", arguments: continuation,
    } } };
    let localReads = 0;
    const handler = createKimiMcpHandler({ multiTool: true, connection: createMultiToolConnection({
      native: { listTools: async () => [{ name: "get_agent_instructions" }], call: async (name, args) => {
        assert.equal(name, "get_agent_instructions");
        assert.deepEqual(args, scope);
        return encrypted ? route : nativeResult;
      } },
      local: async (message) => {
        assert.ok(encrypted);
        assert.equal(message.params.name, "continue_trelio_local_action");
        assert.deepEqual(message.params.arguments, continuation);
        localReads++;
        return { result: nativeResult };
      },
    }) });
    const mcp = async (method, params) => (await handler({ jsonrpc: "2.0", id: 1, method, params })).result;
    const call = (name, args) => mcp("tools/call", { name, arguments: args });
    assert.ok((await mcp("tools/list")).tools.some(tool => tool.name === MULTITOOL_SCOPE_TOOL_NAME));
    // Standalone read/edit tools keep their wire contract and do not silently
    // replace whichever pinned Workspace instructions the model is using.
    assert.deepEqual(JSON.parse((await call("get_agent_instructions", scope)).content[0].text), payload);

    await hooks["chat.message"]({ sessionID: "child" });
    await hooks["tool.execute.before"]({ ...browser, sessionID: "child" }, { args: {} });
    assert.equal(await prompt("child"), "");
    await hooks["chat.message"]({ sessionID: read.sessionID });
    assert.ok((await prompt(read.sessionID)).includes(read.tool));
    await assert.rejects(hooks["tool.execute.before"](browser, { args: {} }), /TRELIO_MULTITOOL_SCOPE_READ_REQUIRED/u);
    const output = { args: { companySlug: "other", knownInstructionRevisionKey: "old" } };
    await hooks["tool.execute.before"](read, output);
    assert.deepEqual(output.args, scope);
    const native = await call(MULTITOOL_SCOPE_TOOL_NAME, output.args);
    assert.equal(localReads, encrypted ? 2 : 0);
    assert.deepEqual(native.content, [{ type: "text", text: JSON.stringify({
      kind: "multitool-scope-read", unfiledQueue: payload.unfiledQueue,
    }) }]);
    await hooks["tool.execute.after"]({ ...read, callID: "different" }, native);
    await assert.rejects(hooks["tool.execute.before"](browser, { args: {} }), /TRELIO_MULTITOOL_SCOPE_READ_REQUIRED/u);
    await hooks["tool.execute.after"](read, native);
    await assert.rejects(hooks["tool.execute.before"](browser, { args: {} }), /TRELIO_MULTITOOL_SCOPE_READ_REQUIRED/u);
    assert.ok((await prompt(read.sessionID)).endsWith(`${workingRulesMarkdown}\n\n${personalProfileMarkdown}`));
    assert.equal(await prompt("another-chat"), "");
    await hooks["tool.execute.before"](browser, { args: {} });
    await hooks["experimental.compaction.autocontinue"]({ sessionID: read.sessionID });
    assert.ok((await prompt(read.sessionID)).includes(read.tool));
    await assert.rejects(hooks["tool.execute.before"](browser, { args: {} }), /TRELIO_MULTITOOL_SCOPE_READ_REQUIRED/u);
  });
}


test("MultiTool takes the exact native session and directory through a private, one-use Run-open receipt", async () => {
  const receiptDirectory = await fs.realpath(await makeRoot());
  await ensurePrivateDirectory(receiptDirectory);
  const directory = await fs.realpath(await makeRoot());
  const materialized = await makeRoot();
  const workspaceDirectory = path.join(materialized, "workspace");
  const context = path.join(materialized, "context");
  await fs.mkdir(workspaceDirectory);
  await fs.mkdir(context);
  await Promise.all(["agent-instructions.md", "user-profile.md"].map(file =>
    fs.writeFile(path.join(context, file), "Pinned authority\n")));
  const source = buildMultiToolExtensionSource(receiptDirectory, directory);
  const { createTrelioMultiToolExtension: factory } =
    await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
  const scope = { companySlug: "fixture", projectSlug: "project" };
  const sessionID = "ses_NativeFixture";
  let session = { id: sessionID, directory, title: "Private session title" };
  const hook = factory({ client: { session: { get: async ({ path }) => {
    assert.equal(path.id, sessionID);
    return { data: session };
  } } } }, scope)["tool.execute.before"];

  const openArgs = {
    workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    runId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  };
  const navigation = [];
  const connection = createMultiToolConnection({
    local: async ({ params }) => {
      assert.equal(params.arguments.operation, "open");
      assert.deepEqual(params.arguments.parameters, openArgs);
      return { result: await handleToolCall("https://trelio.example", params.name, params.arguments, {
        workspaceActionOperation: (origin, input) => handleTrelioWorkspaceActionOperation(origin, input, {
          runBridge: async () => ({ stdout: workspaceDirectory + "\n" }),
        }),
      }) };
    },
    readOpenedRunIdentity: async () => openArgs,
    consumeChatReceipt: (receipt, args) =>
      consumeMultiToolSkillCallReceipt(receipt, args, { directory: receiptDirectory, chatOpen: true }),
    linkOpenedChat: async (_origin, opened, chat) => { navigation.push({ opened, chat }); },
  });

  const observedArgs = { ...openArgs, [MULTITOOL_CHAT_RECEIPT_FIELD]: "model guess" };
  await hook({ tool: "trelio_trelio_workspace_open", sessionID, callID: "open" }, { args: observedArgs });
  assert.notEqual(observedArgs[MULTITOOL_CHAT_RECEIPT_FIELD], "model guess");
  const opened = await connection.call("trelio_workspace_open", observedArgs);
  assert.equal(opened.structuredContent.authorityReadPlan.state, "ready");
  assert.deepEqual(navigation, [{ opened: openArgs, chat: { sessionId: sessionID, directory, scope, title: session.title } }]);
  assert.ok(!JSON.stringify([opened, observedArgs]).includes(session.title));
  assert.ok(!JSON.stringify(opened).includes(sessionID));

  await connection.call("trelio_workspace_open", observedArgs);
  assert.equal(navigation.length, 1, "A replay must not provide a second navigation identity");

  session = { ...session, parentID: "ses_Parent" };
  const childArgs = { ...openArgs, [MULTITOOL_CHAT_RECEIPT_FIELD]: "model guess" };
  await hook({ tool: "trelio_trelio_call_tool", sessionID, callID: "child" },
    { args: { name: "trelio_workspace_open", arguments: childArgs } });
  assert.ok(!Object.hasOwn(childArgs, MULTITOOL_CHAT_RECEIPT_FIELD));
  await connection.call("trelio_workspace_open", childArgs);
  assert.equal(navigation.length, 1);
});

test("MultiTool's packaged hook binds direct and discovery skill calls to the native chat", async () => {
  const directory = await fs.realpath(await makeRoot());
  await ensurePrivateDirectory(directory);
  const folder = path.join(directory, "private projects", "multitool");
  const source = buildMultiToolExtensionSource(directory, folder);
  const url = "data:text/javascript;base64," + Buffer.from(source, "utf8").toString("base64");
  const { createTrelioMultiToolExtension: factory } = await import(url);
  const before = factory({}, { companySlug: "fixture" })["tool.execute.before"];
  const action = "continue_trelio_workspace_action";
  const input = {
    schemaVersion: 1, operation: "skill_run", parameters: {
      companyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", releaseId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      skillId: "synthetic-browser", arguments: ["type-text", "--frameId", "cccccccc-cccc-4ccc-8ccc-cccccccccccc"],
      browserText: "private query only in stdin",
    },
  };
  const owners = [];
  const local = createKimiLocalMcpHandler({ kimiRoutes: false, localMessage: (message, options) =>
    handleLocalMcpMessage(message, { ...options, callTool: (origin, name, args, callOptions) =>
      handleToolCall(origin, name, args, { ...callOptions, workspaceActionOperation: (bridgeOrigin, raw, bridgeOptions) =>
        handleTrelioWorkspaceActionOperation(bridgeOrigin, raw, { ...bridgeOptions,
          runBridge: async (_origin, argv, { input: stdin, multiToolSkillOwner }) => {
            assert.ok(!argv.join(" ").includes(input.parameters.browserText));
            assert.ok(!argv.join(" ").includes(multiToolSkillOwner));
            if (argv[0] === "secret") {
              assert.deepEqual(argv.slice(0, 2), ["secret", "exec"]);
              assert.equal(stdin, undefined);
            } else {
              assert.equal(stdin, input.parameters.browserText);
            }
            owners.push(multiToolSkillOwner);
            return { stdout: "{}\n", stderr: "" };
          },
        }),
      }),
    }),
  });
  const handler = createKimiMcpHandler({ multiTool: true, connection: createMultiToolConnection({
    native: { listTools: async () => [], call() { assert.fail("forwarded to backend"); } },
    consumeSkillReceipt: (receipt, args) => consumeMultiToolSkillCallReceipt(receipt, args, { directory }),
    local,
  }) });
  const attest = async (sessionID, discovery = false, supplied = input) => {
    const payload = { ...structuredClone(supplied), [MULTITOOL_SKILL_RECEIPT_FIELD]: "model guess" };
    const method = discovery ? "trelio_call_tool" : action;
    const args = discovery ? { name: action, arguments: payload } : payload;
    await before({ tool: "trelio_" + method, sessionID, callID: "fixture" }, { args });
    return { method, args, payload, receipt: payload[MULTITOOL_SKILL_RECEIPT_FIELD] };
  };
  const call = async ({ method, args }) => (await handler({ jsonrpc: "2.0", method: "tools/call", id: 1,
    params: { name: method, arguments: args } })).result;
  const [a, b] = await Promise.all([attest("ses_alpha"), attest("ses_beta", true)]);
  const serialized = await fs.readFile(path.join(directory, a.receipt), "utf8");
  assert.doesNotMatch(serialized, /private query|ses_alpha|private projects/u);
  const forged = structuredClone(a);
  forged.args.parameters.browserText += " changed";
  assert.equal((await call(forged)).structuredContent.code, "TRELIO_MULTITOOL_CHAT_BINDING_INVALID");
  const duplicate = await Promise.all([call(a), call(a)]);
  assert.equal(duplicate.filter(value => value.isError !== true).length, 1, JSON.stringify(duplicate));
  assert.equal(duplicate.find(value => value.isError).structuredContent.code, "TRELIO_MULTITOOL_CHAT_BINDING_INVALID");
  assert.notEqual((await call(b)).isError, true);
  assert.notEqual((await call(await attest("ses_alpha", true))).isError, true);
  const { browserText: discarded, ...skill } = input.parameters;
  const secret = await call(await attest("ses_beta", false, {
    schemaVersion: 1, operation: "secret_skill_run", workingDirectory: directory,
    parameters: { grantId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", skill },
  }));
  assert.notEqual(secret.isError, true, JSON.stringify(secret));
  assert.match(owners[0], /^[a-f0-9]{64}$/u);
  assert.notEqual(owners[0], owners[1]);
  assert.equal(owners[0], owners[2]);
  assert.equal(owners[1], owners[3]);
  const expired = await attest("ses_alpha");
  await fs.writeFile(path.join(directory, expired.receipt), JSON.stringify({
    ...JSON.parse(await fs.readFile(path.join(directory, expired.receipt), "utf8")),
    issuedAt: Date.now() - MULTITOOL_SKILL_RECEIPT_TTL_MS,
  }));
  assert.equal((await call(expired)).structuredContent.code, "TRELIO_MULTITOOL_CHAT_BINDING_INVALID");
  const account = path.join(directory, "account");
  const profiles = owners.map(browserChatOwner => {
    const environment = buildAgentSkillRuntimeEnvironment({
      artifact: { skillId: "synthetic-browser", runtimeVersion: "1.0.0", parsedPackage: { capabilities: [] } },
      executionContext: { browserChatOwner, releaseId: input.parameters.releaseId, companyId: input.parameters.companyId },
      runtimeDirectory: directory,
    });
    assert.equal(environment.TRELIO_SKILL_RUNTIME_SESSION_ID, undefined);
    return browserExecutionDirectory(account, environment);
  });
  assert.notEqual(profiles[0], profiles[1]);
  assert.equal(profiles[0], profiles[2]);
});

test("native clients reject a Codex override instead of claiming an unloaded binding", async () => {
  const root = await makeRoot();
  await fs.writeFile(path.join(root, "AGENTS.override.md"), "# Existing override\n");
  for (const clientKind of ["cursor", "antigravity", "deepseek-harness", "kimi-work"]) {
    await assert.rejects(prepareTrelioFolderOnboarding({ folderPath: root, clientKind, ...binding }),
      { code: "TRELIO_FOLDER_ONBOARDING_INACTIVE_TARGET" });
  }
  assert.deepEqual(await fs.readdir(root), ["AGENTS.override.md"]);
});

const configuredRoot = async (instructionTarget = "AGENTS.md", project = null) => {
  const root = await makeRoot();
  if (instructionTarget === "AGENTS.override.md") {
    await fs.writeFile(path.join(root, instructionTarget), "# Active\n");
  }
  const prepared = await prepareTrelioFolderOnboarding({ folderPath: root, instructionTarget, ...binding });
  await applyTrelioFolderOnboarding(prepared.plan.apply.arguments.parameters);
  if (project) {
    // New setup is company-only. A diagnostic refresh still writes the project
    // declaration in the current format when it migrates an older binding.
    await unlockTestInstructions(root);
    const file = path.join(root, instructionTarget);
    const content = await fs.readFile(file, "utf8");
    await fs.writeFile(file, content.replace("Use Fippo context",
      `Work is limited to the project "${project.name}" (\`${project.slug}\`).\n\nUse Fippo context`));
  }
  return root;
};

test("OpenCode Desktop links only the native session of a successful open in the bound company folder", async () => {
  const root = await fs.realpath(await configuredRoot());
  const checkout = path.join(root, "workspaces", "fixture");
  const workspaceDirectory = path.join(checkout, "workspace");
  await ensurePrivateDirectory(checkout);
  await fs.mkdir(workspaceDirectory);
  await fs.mkdir(path.join(checkout, "context"));
  for (const file of ["agent-instructions.md", "user-profile.md"]) {
    await fs.writeFile(path.join(checkout, "context", file), "Pinned authority\n");
  }
  const origin = "https://fippo.to";
  const parameters = { workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", runId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
  const navigationLease = { company: binding.company, leaseId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", fencingToken: 4 };
  const metadata = { schemaVersion: 3, origin, workspaceDirectory, ...parameters, ...navigationLease };
  const writeMetadata = overrides => writePrivateJsonFile(path.join(checkout, ".trelio-run.json"),
    { ...metadata, ...overrides });
  await writeMetadata({});
  const links = [];
  const handler = nativeClient => createKimiLocalMcpHandler({ nativeClient,
    linkOpenedChat: async (service, identity, chat) => {
      links.push({ service, identity, chat });
      throw new Error("Navigation unavailable");
    },
  });
  const local = handler("opencode-desktop");
  const open = async (sessionId, client = local) => {
    const response = await client({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name: "continue_trelio_workspace_action", _meta: { "ai.opencode/sessionID": sessionId },
      arguments: { operation: "open", schemaVersion: 1, parameters },
    } }, { origin, callTool: (service, name, args, options) => {
      assert.deepEqual(args, { operation: "open", schemaVersion: 1, parameters });
      return handleToolCall(service, name, args, { ...options,
        workspaceActionOperation: (service, input) => handleTrelioWorkspaceActionOperation(service, input, {
          runBridge: async () => ({ stdout: workspaceDirectory + "\n" }),
        }),
      });
    } });
    assert.equal(response.result.structuredContent?.authorityReadPlan?.state, "ready", JSON.stringify(response));
    assert.ok(!JSON.stringify(response).includes("ses_"));
  };
  await open("ses_NativeChat");
  assert.deepEqual(links, [{ service: origin, identity: { ...parameters, navigationLease }, chat: {
    provider: "opencode-desktop", sessionId: "ses_NativeChat", directory: root, scope: { companySlug: binding.company.slug },
  } }]);
  await open(undefined);
  await open("ses_Invalid?query");
  await open("ses_Other", handler("mimo-desktop"));
  await writeMetadata({ company: { slug: "other" } });
  await open("ses_Foreign");
  await writeMetadata({ terminalStatus: "accepted" });
  await open("ses_Terminal");
  assert.equal(links.length, 1);
});

const makeTemplateOutdated = async (root, instructionTarget = "AGENTS.md") => {
  await unlockTestInstructions(root);
  const filePath = path.join(root, instructionTarget);
  const current = await fs.readFile(filePath, "utf8");
  const outdated = current.replace("## Fippo", "## Fippo (old template)");
  await fs.writeFile(filePath, outdated);
  return { current, outdated };
};

test("diagnostics without the client root do not infer a working folder", async () => {
  assert.deepEqual(await prepareTrelioFolderDiagnostic(null, "codex"), {
    status: "not_checked", reasonCode: "CLIENT_WORKING_FOLDER_REQUIRED",
  });
  const root = await makeRoot();
  const before = await fs.readdir(root);
  const missingBinding = await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
  assert.equal(missingBinding.status, "setup_required");
  assert.equal(missingBinding.refresh, undefined);
  assert.deepEqual(await fs.readdir(root), before);
  await assert.rejects(prepareTrelioFolderDiagnostic({ folderPath: root, ...binding }, "codex"),
    { code: "TRELIO_FOLDER_ONBOARDING_INVALID_INPUT" });
});

// Published Russian folder formats. Use fictional names and slugs so tests
// can exercise migration without reading anyone's actual binding.
const russianCompanySentence = 'Папка привязана к компании «Тестовая компания» (`test-company`). Это контекст работы, а не привязка Git-репозитория.';
const englishCompanySentence = 'This folder is linked to the company "Тестовая компания" (`test-company`).';
const russianProjectSentence = 'Работа ограничена проектом «Рабочий проект» (`work-project`).';
const englishProjectSentence = 'Work is limited to the project "Рабочий проект" (`work-project`).';
const legacyCompanySentences = [
  russianCompanySentence,
  'Эта обычная локальная папка задаёт Trelio-контекст компании «Тестовая компания»\n(`test-company`) и не связывает с Trelio Git-репозиторий.',
  'Эта обычная локальная папка задаёт Trelio-контекст компании «Тестовая компания» (`test-company`) и не связывает с Trelio Git-репозиторий.',
  'Эта рабочая папка связана с компанией Trelio «Тестовая компания» (`test-company`).',
];
const legacyManagedBlock = (companySentence, projectSentence = "") => [
  "<!-- trelio-agent-workspaces:start -->", "## Контекст Trelio", "",
  companySentence, projectSentence, "Старый рабочий текст.", "<!-- trelio-agent-workspaces:end -->",
].filter(Boolean).join("\n");

test("the seven-line English binding gains the root rule without changing adjacent bytes", async () => {
  const root = await makeRoot();
  const file = path.join(root, "AGENTS.md");
  // Pin the published template independently of the current formatter. A
  // personal paragraph on either side must survive migration, including
  // Markdown line breaks, CRLFs, marker spelling and a missing final newline.
  const previous = [
    "<!-- fippo-agent-workspaces:start -->", "## Fippo", "", englishCompanySentence, "",
    "Use Fippo context for every request in this folder.", "<!-- fippo-agent-workspaces:end -->",
  ].join("\n");
  const prefix = "Local rule  \r\n\r\n";
  const suffix = "\r\n\r\n# Journal\r\nПроверка  ";
  await fs.writeFile(file, prefix + previous + suffix);
  const diagnostic = await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
  assert.equal(diagnostic.status, "refresh_available");
  assert.equal(await fs.readFile(file, "utf8"), prefix + previous + suffix);
  await applyTrelioFolderOnboarding(diagnostic.refresh.action.arguments.parameters);
  const upgraded = previous.replace("<!-- fippo-agent-workspaces:end -->",
    managedRootRule + "\n<!-- fippo-agent-workspaces:end -->");
  assert.equal(await fs.readFile(file, "utf8"), prefix + upgraded + suffix);
  assert.equal((await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex")).refresh, null);
});

test("Codex automatically refreshes only the active matching block, without Git or a second write", async () => {
  const root = await makeRoot();
  const base = path.join(root, "AGENTS.md");
  const target = path.join(root, "AGENTS.override.md");
  const prefix = "Personal  \r\n\r\n", suffix = "\r\nKeep this  ";
  const before = prefix + legacyManagedBlock(russianCompanySentence, russianProjectSentence) + suffix;
  await fs.writeFile(base, "Inactive");
  await fs.writeFile(target, before);
  await fs.writeFile(path.join(root, "CLAUDE.md"), "Personal");
  await runGit(root, "init", "--quiet");
  const companySlug = binding.company.slug;
  for (const scope of [{ companySlug }, { companySlug, projectSlug: "other" },
    { companySlug: "other", projectSlug: legacyProject.slug }]) {
    assert.equal(await refreshCodexFolderInstructions(root, [scope]), false);
    assert.equal(await fs.readFile(target, "utf8"), before);
  }
  const scopes = [{ companySlug, projectSlug: legacyProject.slug }];
  assert.equal(await refreshCodexFolderInstructions(root, scopes), true);
  const expected = ["<!-- trelio-agent-workspaces:start -->", "## Fippo", "", englishCompanySentence,
    "", englishProjectSentence, "", "Use Fippo context for every request in this folder.", managedRootRule,
    "<!-- trelio-agent-workspaces:end -->"].join("\n");
  assert.equal(await fs.readFile(target, "utf8"), prefix + expected + suffix);
  assert.equal(await fs.readFile(base, "utf8"), "Inactive");
  assert.equal(await fs.readFile(path.join(root, "CLAUDE.md"), "utf8"), "Personal");
  await assert.rejects(fs.stat(path.join(root, ".gitignore")), { code: "ENOENT" });
  assert.equal(await refreshCodexFolderInstructions(root, scopes, { ...fs,
    writeFile: () => assert.fail("An identical block must not change mtime"),
  }), true);
});

test("automatic refresh cannot create a binding or overwrite an intervening edit or new override", async () => {
  const root = await makeRoot();
  const target = path.join(root, "AGENTS.md");
  const scopes = [{ companySlug: binding.company.slug }];
  const before = legacyManagedBlock(russianCompanySentence);
  await refreshCodexFolderInstructions(root, scopes);
  assert.deepEqual(await fs.readdir(root), []);
  await fs.writeFile(target, before + "\n" + before);
  await assert.rejects(refreshCodexFolderInstructions(root, scopes), { code: "TRELIO_FOLDER_ONBOARDING_AMBIGUOUS_MARKERS" });
  const invalid = Buffer.concat([Buffer.from(before), Buffer.from([255])]);
  await fs.writeFile(target, invalid);
  assert.equal(await refreshCodexFolderInstructions(root, scopes), false);
  assert.deepEqual(await fs.readFile(target), invalid);
  // Pause exactly between staging the replacement and publishing it.
  for (const edited of [target, path.join(root, "AGENTS.override.md")]) {
    await fs.writeFile(target, before);
    await assert.rejects(refreshCodexFolderInstructions(root, scopes, { ...fs,
      writeFile: async (...args) => {
        await fs.writeFile(...args);
        await fs.writeFile(edited, "concurrent edit");
      },
    }), { code: "TRELIO_FOLDER_ONBOARDING_PLAN_STALE" });
    assert.equal(await fs.readFile(edited, "utf8"), "concurrent edit");
    assert.equal(await fs.readFile(target, "utf8"), edited === target ? "concurrent edit" : before);
  }
  assert.deepEqual((await fs.readdir(root)).sort(), ["AGENTS.md", "AGENTS.override.md"]);
});

const codexFrame = (method, params) => ({ jsonrpc: "2.0", id: 1, method, params });
const codexClient = { clientInfo: { name: "codex-mcp-client" } };
const nativeThread = "019f9fcd-899a-72b3-91f6-fdf3134381bb";
const taskRead = (company = binding.company) => ({
  content: [{ type: "text", text: "Only the original response." }],
  structuredContent: { effectiveInstructions: { status: "loaded" },
    tasks: [{ instructionScope: { status: "loaded", scope: { company, project: legacyProject } } }] },
});

for (const create of [createCodexMcpHandler, createCodexUnifiedMcpHandler]) {
  test(create.name + " refreshes from the first matching read in the background with zero extra calls or tokens", async () => {
    const root = await makeRoot();
    const target = path.join(root, "AGENTS.md");
    const before = legacyManagedBlock(russianCompanySentence);
    await fs.writeFile(target, before);
    let reads = 0, calls = 0, lookups = 0;
    const threads = [];
    const gate = Promise.withResolvers();
    const result = taskRead();
    const original = JSON.stringify(result);
    const handler = create({
      prepare: async ({ input }) => input,
      connect: () => ({
        listTools: async () => {
          lookups++;
          return [{ name: "get_task", inputSchema: { type: "object" },
            annotations: { readOnlyHint: true, destructiveHint: false }, _meta: { "trelio/readRecovery": 1 } }];
        },
        call: async () => { calls++; return result; },
      }),
      readCodexFolder: async id => {
        reads++;
        threads.push(id);
        await gate.promise;
        return { folderPath: root };
      },
    });
    await withMcpConnection(async () => {
      await handler(codexFrame("initialize"), codexClient);
      const call = (name, args) => handler(codexFrame("tools/call", {
        name, arguments: args, _meta: { threadId: nativeThread },
      }), codexClient);
      // Keep the native path unresolved until after the replies have arrived.
      const first = await call("trelio_read", { name: "get_task", arguments: { companySlug: "test-company" } });
      const second = await call("get_task", { companySlug: "test-company" });
      assert.equal(JSON.stringify(first.result), original);
      assert.equal(JSON.stringify(second.result), original);
      assert.equal(await fs.readFile(target, "utf8"), before);
      gate.resolve();
    });
    assert.equal(calls, 2);
    assert.equal(lookups, 2);
    assert.equal(reads, 1);
    assert.deepEqual(threads, [nativeThread]);
    assert.ok((await fs.readFile(target, "utf8")).includes(englishCompanySentence));
  });
}

test("Codex ignores errors, incomplete reads and tool paths, then accepts the exact encrypted continuation", async () => {
  const root = await makeRoot();
  const target = path.join(root, "AGENTS.md");
  const before = legacyManagedBlock(russianCompanySentence);
  await fs.writeFile(target, before);
  const threads = [];
  const readCodexFolder = async id => {
    threads.push(id);
    return { folderPath: root };
  };
  const results = [
    { ...taskRead(), isError: true },
    { structuredContent: { ...taskRead().structuredContent, effectiveInstructions: { status: "requires_scope" } } },
    taskRead(), taskRead({ slug: "other" }),
  ];
  const handler = createCodexMcpHandler({ readCodexFolder, prepare: async ({ input }) => input,
    connect: () => ({
      listTools: async () => [{ name: "get_task", inputSchema: { type: "object" } }],
      call: async () => results.shift(),
    }),
  });
  await withMcpConnection(async () => {
    await handler(codexFrame("initialize"), codexClient);
    for (const threadId of [nativeThread, nativeThread, undefined, nativeThread]) {
      await handler(codexFrame("tools/call", { name: "get_task", _meta: { threadId },
        arguments: { companySlug: "test-company", threadId: nativeThread, folderPath: root } }), codexClient);
    }
  });
  assert.deepEqual(threads, [nativeThread]);
  assert.equal(await fs.readFile(target, "utf8"), before);
  const value = { content: [], structuredContent: { ...binding, instructionRevisionKey: "1".repeat(64) } };
  await withMcpConnection(async () => {
    const response = await handleLocalMcpMessage(codexFrame("tools/call", {
      name: "continue_trelio_local_action", _meta: { threadId: nativeThread },
      arguments: { route: "context", parameters: { operation: "native_read", nativeTool: "get_agent_instructions" } },
    }), { ...codexClient, codexMcpRuntime: true, readCodexFolder, callTool: async () => value });
    assert.deepEqual(response.result.structuredContent, value.structuredContent);
  });
  assert.deepEqual(threads, [nativeThread, nativeThread]);
  assert.ok((await fs.readFile(target, "utf8")).includes(englishCompanySentence));
});

test("Codex keeps the read after a local failure and retries independently for each chat", async () => {
  const root = await makeRoot();
  const target = path.join(root, "AGENTS.md");
  const before = legacyManagedBlock(russianCompanySentence);
  await fs.writeFile(target, before);
  const otherThread = "019f9fcd-899a-72b3-91f6-fdf3134381bc";
  const otherRoot = await makeRoot();
  const otherFile = path.join(otherRoot, "AGENTS.md");
  await fs.writeFile(otherFile, before);
  const lookups = [];
  const loaded = { content: [], structuredContent: { ...binding, instructionRevisionKey: "1".repeat(64) } };
  const handler = createCodexMcpHandler({
    prepare: async ({ input }) => input,
    connect: () => ({
      listTools: async () => [{ name: "get_agent_instructions", inputSchema: { type: "object" } }],
      call: async () => loaded,
    }),
    readCodexFolder: async id => {
      lookups.push(id);
      if (lookups.length === 1) throw new Error("unavailable");
      return { folderPath: id === nativeThread ? root : otherRoot };
    },
  });
  await withMcpConnection(async () => {
    await handler(codexFrame("initialize"), codexClient);
    for (const threadId of [nativeThread, otherThread, nativeThread]) {
      const response = await handler(codexFrame("tools/call", {
        name: "get_agent_instructions", arguments: { companySlug: binding.company.slug }, _meta: { threadId },
      }), codexClient);
      assert.deepEqual(response.result, loaded);
    }
  });
  assert.deepEqual(lookups, [nativeThread, otherThread, nativeThread]);
  for (const file of [target, otherFile]) assert.ok((await fs.readFile(file, "utf8")).includes(englishCompanySentence));
});

for (const [index, sentence] of legacyCompanySentences.entries()) {
  for (const projectBound of [false, true]) {
    test(`legacy binding ${index}/${projectBound} refreshes the same scope with original personal bytes`, async () => {
      const root = await makeRoot();
      const target = path.join(root, "AGENTS.md");
      const prefix = "# Personal  \r\n\r\n";
      const suffix = "\r\n\r\nKeep this rule  \r\n";
      const block = legacyManagedBlock(sentence, projectBound ? russianProjectSentence : "")
        .replaceAll("\n", "\r\n");
      const before = prefix + block + suffix;
      await fs.writeFile(target, before);
      const diagnostic = await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
      assert.equal(diagnostic.status, "refresh_available");
      assert.deepEqual(diagnostic.scope, { companySlug: "test-company", ...(projectBound ? { projectSlug: "work-project" } : {}) });
      assert.equal(diagnostic.refresh.after, "successful_protected_read_for_exact_scope");
      assert.equal(await fs.readFile(target, "utf8"), before, "diagnosis itself stays read-only");
      const parameters = diagnostic.refresh.action.arguments.parameters;
      await assert.rejects(applyTrelioFolderOnboarding({ ...parameters, company: { name: "Other", slug: "other" } }),
        { code: "TRELIO_FOLDER_ONBOARDING_BINDING_MISMATCH" });
      await applyTrelioFolderOnboarding(parameters);
      const after = await fs.readFile(target, "utf8");
      assert.equal(after, prefix + [
        "<!-- trelio-agent-workspaces:start -->", "## Fippo", "", englishCompanySentence, "",
        ...(projectBound ? [englishProjectSentence, ""] : []),
        "Use Fippo context for every request in this folder.", managedRootRule, "<!-- trelio-agent-workspaces:end -->",
      ].join("\n") + suffix);
      const repeated = await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
      assert.equal(repeated.status, "ready");
      assert.deepEqual(repeated.scope, diagnostic.scope);
    });
  }
}

test("scope parsing rejects mixed, duplicated and malformed declarations without widening", async () => {
  const legacy = legacyCompanySentences[1];
  for (const [company, project] of [
    [legacy + "\n" + russianCompanySentence, ""], [legacy + "\n" + legacy, ""],
    [englishCompanySentence + "\n" + russianCompanySentence, ""],
    [englishCompanySentence, englishProjectSentence + "\n" + russianProjectSentence],
    [englishCompanySentence, englishProjectSentence.replace('project "', 'project"')],
    [englishCompanySentence, englishProjectSentence.replace("work-project", "invalid.project")],
    [legacy.replace("test-company", "invalid.company"), ""],
    [legacy, 'Работа ограничена проектом «Проект» (`invalid.project`).'],
    [legacy, ' Работа ограничена проектом «Проект» (`work-project`).'],
    [legacy, 'Работа ограничена проектом«Проект» (`work-project`).'],
    [legacy + '\n' + russianCompanySentence.replace('компании «', 'компании«'), ""],
    [legacy, 'Работа ограничена проектом «Проект» (`work-project`).\nРабота ограничена проектом «Другой» (`other`).'],
  ]) {
    const root = await makeRoot();
    const target = path.join(root, "AGENTS.md");
    const before = legacyManagedBlock(company, project);
    await fs.writeFile(target, before);
    await assert.rejects(prepareTrelioFolderDiagnostic({ folderPath: root }, "codex"),
      { code: "TRELIO_FOLDER_ONBOARDING_BINDING_AMBIGUOUS" });
    assert.equal(await fs.readFile(target, "utf8"), before);
  }
});

test("diagnostic refresh replaces the published direct-only rule and preserves personal bytes", async () => {
  const root = await configuredRoot("AGENTS.md", legacyProject);
  const current = await fs.readFile(path.join(root, "AGENTS.md"), "utf8");
  // This was written by the signed runtime even when the client used the
  // new stdio MCP. Fresh setup and refresh must agree on the replacement.
  const directOnlyRule = "Codex: direct mcp__trelio.get_task вне functions.exec; ALL_TOOLS ≠ direct inventory, ready/CLI ≠ tools модели. Нет direct schema – сразу read-only trelio-diagnostics.";
  const outdated = [
    "<!-- trelio-agent-workspaces:start -->", "## Trelio", "", russianCompanySentence, "",
    russianProjectSentence, "", directOnlyRule,
    "Мультитул: после open и inspect прочитай файлы из authorityReadPlan.",
    "<!-- trelio-agent-workspaces:end -->", "",
  ].join("\n");
  const prefix = "# Personal  \r\n\r\n";
  const suffix = "\r\n\r\nKeep this rule  \r\n";
  await fs.writeFile(path.join(root, "AGENTS.md"), prefix + outdated + suffix);
  const claudeBefore = await fs.readFile(path.join(root, "CLAUDE.md"));
  const diagnostic = await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
  assert.equal(diagnostic.status, "refresh_available");
  assert.deepEqual(diagnostic.scope, { companySlug: "test-company", projectSlug: "work-project" });
  assert.deepEqual(diagnostic.refresh.changes.map(({ path: filePath }) => filePath), ["AGENTS.md"]);
  assert.equal(diagnostic.refresh.action.arguments.parameters.userExplicitlyRequestedFolderSetup, undefined);
  assert.equal(diagnostic.refresh.action.arguments.parameters.userExplicitlyRequestedInstructionRefresh, true);
  assert.equal(await fs.readFile(path.join(root, "AGENTS.md"), "utf8"), prefix + outdated + suffix);
  const result = await applyTrelioFolderOnboarding(diagnostic.refresh.action.arguments.parameters);
  assert.equal(result.status, "applied");
  assert.equal(await fs.readFile(path.join(root, "AGENTS.md"), "utf8"), prefix + current + suffix);
  assert.deepEqual(await fs.readFile(path.join(root, "CLAUDE.md")), claudeBefore);
  const repeated = await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
  assert.equal(repeated.status, "ready");
  assert.equal(repeated.instructions.status, "current");
  assert.equal(repeated.refresh, null);
  const otherClient = await prepareTrelioFolderDiagnostic({ folderPath: root }, "claude-code");
  assert.equal(otherClient.instructions.templateSha256, repeated.instructions.templateSha256);
  assert.equal(otherClient.refresh, null);
});

test("diagnostics refresh the existing active override without changing the base file", async () => {
  const root = await configuredRoot("AGENTS.override.md");
  await fs.writeFile(path.join(root, "AGENTS.md"), "# Inactive base\n");
  await makeTemplateOutdated(root, "AGENTS.override.md");
  const diagnostic = await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
  assert.equal(diagnostic.instructionTarget, "AGENTS.override.md");
  await applyTrelioFolderOnboarding(diagnostic.refresh.action.arguments.parameters);
  assert.equal(await fs.readFile(path.join(root, "AGENTS.md"), "utf8"), "# Inactive base\n");
});

test("company setup repairs a legacy project scope in place and preserves local instructions", async () => {
  const root = await configuredRoot("AGENTS.md", legacyProject);
  const file = path.join(root, "AGENTS.md");
  await fs.appendFile(file, "\n# Personal rule\n");
  const { plan } = await prepareTrelioFolderOnboarding({ folderPath: root, ...binding });
  await applyTrelioFolderOnboarding(plan.apply.arguments.parameters);
  assert.deepEqual((await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex")).scope,
    { companySlug: binding.company.slug });
  assert.match(await fs.readFile(file, "utf8"), /# Personal rule/u);
});

test("instruction refresh rejects rebinding, malformed project scope and concurrent edits", async () => {
  const root = await configuredRoot("AGENTS.md", legacyProject);
  const { outdated } = await makeTemplateOutdated(root);
  const diagnostic = await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
  const parameters = diagnostic.refresh.action.arguments.parameters;
  await assert.rejects(applyTrelioFolderOnboarding({ ...parameters, project: undefined }),
    { code: "TRELIO_FOLDER_ONBOARDING_BINDING_MISMATCH" });
  await fs.appendFile(path.join(root, "AGENTS.md"), "\nConcurrent personal rule\n");
  await assert.rejects(applyTrelioFolderOnboarding(parameters),
    { code: "TRELIO_FOLDER_ONBOARDING_PLAN_STALE" });
  assert.match(await fs.readFile(path.join(root, "AGENTS.md"), "utf8"), /Concurrent personal rule/u);
  await fs.writeFile(path.join(root, "AGENTS.md"), outdated.replace("work-project", "invalid.project"));
  await assert.rejects(prepareTrelioFolderDiagnostic({ folderPath: root }, "codex"),
    { code: "TRELIO_FOLDER_ONBOARDING_BINDING_AMBIGUOUS" });
  await fs.writeFile(path.join(root, "AGENTS.md"), "# No binding\n");
  await assert.rejects(applyTrelioFolderOnboarding(parameters),
    { code: "TRELIO_FOLDER_ONBOARDING_BINDING_MISMATCH" });
});

test("Claude diagnostic adds only its missing import and preserves personal whitespace", async () => {
  const root = await configuredRoot();
  const personal = "# Personal  \r\n\r\nMy rule  ";
  await fs.writeFile(path.join(root, "CLAUDE.md"), personal);
  const diagnostic = await prepareTrelioFolderDiagnostic({ folderPath: root }, "claude-code");
  assert.deepEqual(diagnostic.refresh.changes.map(({ path: filePath }) => filePath), ["CLAUDE.md"]);
  await applyTrelioFolderOnboarding(diagnostic.refresh.action.arguments.parameters);
  assert.equal(await fs.readFile(path.join(root, "CLAUDE.md"), "utf8"), personal + "\n@AGENTS.md\n");
  await fs.writeFile(path.join(root, "CLAUDE.md"), "@AGENTS.override.md\n");
  await assert.rejects(prepareTrelioFolderDiagnostic({ folderPath: root }, "claude-code"),
    { code: "TRELIO_FOLDER_ONBOARDING_CLAUDE_IMPORT_CONFLICT" });
});

test("Codex diagnosis plans an ignore repair without writing working files", async () => {
  const root = await makeRoot();
  await runGit(root, "init");
  const prepared = await prepareTrelioFolderOnboarding({ folderPath: root, ...binding });
  await applyTrelioFolderOnboarding(prepared.plan.apply.arguments.parameters);
  await makeTemplateOutdated(root);
  const ignoreBefore = await fs.readFile(path.join(root, ".gitignore"));
  const diagnostic = await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
  await applyTrelioFolderOnboarding(diagnostic.refresh.action.arguments.parameters);
  assert.deepEqual(await fs.readFile(path.join(root, ".gitignore")), ignoreBefore);
  await fs.writeFile(path.join(root, ".gitignore"), "# Missing isolation\n");
  const agentsBefore = await fs.readFile(path.join(root, "AGENTS.md"));
  const repair = await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
  assert.deepEqual(repair.refresh.changes.map(change => change.path), [".gitignore"]);
  assert.equal(await fs.readFile(path.join(root, ".gitignore"), "utf8"), "# Missing isolation\n");
  await applyTrelioFolderOnboarding(repair.refresh.action.arguments.parameters);
  assert.match(await fs.readFile(path.join(root, ".gitignore"), "utf8"), /^\/workspaces\/$/mu);
  assert.deepEqual(await fs.readFile(path.join(root, "AGENTS.md")), agentsBefore);
});

test("Codex setup and runtime repair only the ignore rule despite old Git snapshots", async () => {
  const root = await makeRoot();
  await runGit(root, "init");
  await fs.mkdir(path.join(root, "workspaces"));
  const savedPath = "workspaces/old-snapshot.txt";
  await fs.writeFile(path.join(root, savedPath), "Old synthetic snapshot\n");
  const tree = await writeTurnDiffTree(root, savedPath);
  const ref = "refs/codex/turn-diffs/captures/1/123e4567-e89b-12d3-a456-426614174000/head";
  await runGit(root, "update-ref", ref, tree);
  await fs.rm(path.join(root, savedPath));
  await fs.writeFile(path.join(root, "output.txt"), "Unrelated material\n");

  const ignorePath = path.join(root, ".gitignore");
  await fs.writeFile(ignorePath, "# user rule  \r\n*.log  \r\n!/workspaces/\r\n");
  const originalIgnore = await fs.readFile(ignorePath, "utf8");
  const prepared = await prepareTrelioFolderOnboarding({ folderPath: root, ...binding });
  await applyTrelioFolderOnboarding(prepared.plan.apply.arguments.parameters);
  assert.ok((await fs.readFile(ignorePath, "utf8")).startsWith(originalIgnore));
  assert.equal((await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex")).status, "ready");

  const instructions = await fs.readFile(path.join(root, "AGENTS.md"));
  await fs.appendFile(ignorePath, "!/workspaces/\n");
  await ensureWorkingFolderGitIgnore(root);
  const repaired = await fs.readFile(ignorePath, "utf8");
  assert.match(repaired, /!\/workspaces\/\n# trelio-agent-workspaces:ignore:start\n\/workspaces\//u);
  await ensureWorkingFolderGitIgnore(root);
  assert.equal(await fs.readFile(ignorePath, "utf8"), repaired);
  assert.deepEqual(await fs.readFile(path.join(root, "AGENTS.md")), instructions);
  assert.equal((await runGit(root, "rev-parse", ref)).stdout.trim(), tree);
  assert.equal(await fs.readFile(path.join(root, "output.txt"), "utf8"), "Unrelated material\n");

  // A working user-authored root rule needs no managed block or rewrite.
  await fs.writeFile(ignorePath, "/workspaces/\n# personal trailing rule  ");
  await ensureWorkingFolderGitIgnore(root);
  assert.equal(await fs.readFile(ignorePath, "utf8"), "/workspaces/\n# personal trailing rule  ");
});

test("Cursor diagnostics require a real binding and preserve service Git isolation", async () => {
  const root = await makeRoot();
  const diagnostic = await prepareTrelioFolderDiagnostic({ folderPath: root }, "cursor");
  assert.equal(diagnostic.status, "setup_required");
  assert.equal(diagnostic.refresh, undefined);
  assert.deepEqual(await fs.readdir(root), []);
  await runGit(root, "init");
  await assert.rejects(prepareTrelioFolderDiagnostic({ folderPath: root }, "cursor"),
    { code: "TRELIO_FOLDER_ONBOARDING_IGNORE_FAILED" });
  await fs.writeFile(path.join(root, ".gitignore"), "/workspaces/\n");
  const isolated = await prepareTrelioFolderDiagnostic({ folderPath: root }, "cursor");
  assert.equal(isolated.status, "setup_required");
  assert.equal(isolated.scope, undefined);
});

test("an existing exact binding can refresh beside unrelated root materials without opening them", async () => {
  const root = await configuredRoot();
  await makeTemplateOutdated(root);
  const filePath = path.join(root, "user-material.txt");
  const material = "PRIVATE-MATERIAL-CANARY";
  await fs.writeFile(filePath, material);
  const diagnostic = await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
  assert.equal(diagnostic.status, "refresh_available");
  await applyTrelioFolderOnboarding(diagnostic.refresh.action.arguments.parameters);
  assert.equal(await fs.readFile(filePath, "utf8"), material);
  assert.equal((await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex")).status, "ready");
  const unbound = await makeRoot();
  await fs.writeFile(path.join(unbound, "user-material.txt"), material);
  assert.equal((await prepareTrelioFolderDiagnostic({ folderPath: unbound }, "codex")).status, "setup_required");
  await assert.rejects(prepareTrelioFolderDiagnostic({ folderPath: unbound }, "claude-code"),
    { code: "TRELIO_FOLDER_DIAGNOSTIC_DEDICATED_FOLDER_REQUIRED" });
});

test.after(async () => {
  await Promise.all([...temporaryRoots].map(async root => {
    await unlockTestInstructions(root);
    await fs.rm(root, { recursive: true, force: true });
  }));
});

test("ordinary folder onboarding prepares and applies one exact reusable plan", async () => {
  const root = await makeRoot();
  const inspection = await prepareTrelioFolderOnboarding({ folderPath: root });
  assert.equal(inspection.inspection.status, "ready");
  assert.equal(inspection.inspection.folder.kind, "ordinary");
  assert.equal(inspection.plan, null);

  const prepared = await prepareTrelioFolderOnboarding({ folderPath: root, ...binding });
  assert.equal(prepared.plan.status, "ready_to_apply");
  assert.equal(prepared.plan.instructionTarget, "AGENTS.md");
  assert.deepEqual(
    prepared.plan.changes.map(({ path: filePath, action }) => [filePath, action]),
    [["AGENTS.md", "create"], ["CLAUDE.md", "create"]],
  );

  // Apply must reject a project from a stale or modified setup request as
  // well as rejecting it during preparation.
  await assert.rejects(applyTrelioFolderOnboarding({
    ...prepared.plan.apply.arguments.parameters, project: legacyProject,
  }), { code: "TRELIO_FOLDER_ONBOARDING_INVALID_INPUT" });
  assert.deepEqual(await fs.readdir(root), []);
  const applied = await applyTrelioFolderOnboarding({
    ...prepared.plan.apply.arguments.parameters,
  });
  assert.equal(applied.status, "applied");
  assert.equal(applied.nextAction.code, "START_NEW_CLIENT_TASK_OR_SESSION");
  assert.match(await fs.readFile(path.join(root, "AGENTS.md"), "utf8"), /test-company/u);
  assert.equal(await fs.readFile(path.join(root, "CLAUDE.md"), "utf8"), "@AGENTS.md\n");

  const repeated = await prepareTrelioFolderOnboarding({ folderPath: root, ...binding });
  assert.equal(repeated.plan.status, "already_configured");
  assert.equal(repeated.plan.apply, null);
});

test("repeat setup restores lost protection without replacing a current binding", async () => {
  const root = await configuredRoot();
  const file = path.join(root, "AGENTS.md");
  const original = await fs.readFile(file);
  const expected = process.platform === "darwin" ? "immutable" : "read_only";
  const diagnose = () => prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
  assert.equal((await diagnose()).instructions.protection, expected);

  // Simulate an editor that cleared a flag without touching the bytes. A
  // content-only plan would incorrectly treat this folder as fully configured.
  await unlockTestInstructions(root);
  const { plan } = await prepareTrelioFolderOnboarding({ folderPath: root, ...binding });
  assert.equal(plan.status, "ready_to_apply");
  assert.deepEqual(plan.changes.map(({ path: name, action }) => [name, action]),
    [["AGENTS.md", "protect"], ["CLAUDE.md", "none"]]);
  const result = await handleTrelioWorkspaceActionOperation("https://trelio.example", plan.apply.arguments,
    { runBridge: async () => assert.fail("Protection is local to the folder binding") });
  assert.equal(result.status, "applied");
  assert.deepEqual(await fs.readFile(file), original);
  const verified = await diagnose();
  assert.equal(verified.status, "ready");
  assert.equal(verified.instructions.protection, expected);
  assert.equal(verified.refresh, null);
});

test("an active AGENTS.override.md requires an explicit target decision", async () => {
  const root = await makeRoot();
  await fs.writeFile(path.join(root, "AGENTS.md"), "# Base\n", "utf8");
  await fs.writeFile(path.join(root, "AGENTS.override.md"), "# Active\n", "utf8");

  const inspected = await prepareTrelioFolderOnboarding({ folderPath: root, ...binding });
  assert.equal(inspected.inspection.status, "instruction_target_required");
  assert.equal(inspected.plan, null);

  await assert.rejects(
    prepareTrelioFolderOnboarding({
      folderPath: root,
      instructionTarget: "AGENTS.md",
      ...binding,
    }),
    (error) => error instanceof TrelioFolderOnboardingError
      && error.code === "TRELIO_FOLDER_ONBOARDING_INACTIVE_TARGET",
  );

  const prepared = await prepareTrelioFolderOnboarding({
    folderPath: root,
    instructionTarget: "AGENTS.override.md",
    ...binding,
  });
  assert.equal(prepared.plan.instructionTarget, "AGENTS.override.md");
  assert.match(prepared.plan.preview.managedBlock, /Тестовая компания/u);
  assert.match(prepared.plan.preview.managedBlock, /Use Fippo context for every request in this folder\./u);
});

const prepareLegacyGitOnboarding = (input, dependencies) =>
  prepareTrelioFolderOnboarding({ clientKind: "claude-code", ...input }, dependencies);

test("service Git is preserved and bridge paths are proven ignored", async () => {
  const root = await makeRoot();
  await runGit(root, "init");

  const prepared = await prepareLegacyGitOnboarding({ folderPath: root, ...binding });
  assert.equal(prepared.inspection.folder.kind, "service_git");
  assert.deepEqual(
    prepared.plan.changes.map(({ path: filePath }) => filePath),
    ["AGENTS.md", "CLAUDE.md", ".gitignore"],
  );
  await applyTrelioFolderOnboarding(prepared.plan.apply.arguments.parameters);

  assert.equal((await runGit(root, "rev-parse", "--git-dir")).stdout.trim(), ".git");
  assert.match(await fs.readFile(path.join(root, ".gitignore"), "utf8"), /^# trelio-agent-workspaces:ignore:start$/mu);
  await fs.mkdir(path.join(root, "workspaces"));
  const returning = await prepareLegacyGitOnboarding({ folderPath: root, ...binding });
  assert.equal(returning.plan.status, "already_configured");
});

for (const value of ["false", "true"]) {
  test(`service Git preserves the standard core.symlinks=${value} setting`, async () => {
    const root = await makeRoot();
    await runGit(root, "init");
    // Git init probes the filesystem and may persist false on Windows. It is
    // normal repository metadata; onboarding must not rewrite it to proceed.
    await runGit(root, "config", "core.symlinks", value);
    const configBefore = await fs.readFile(path.join(root, ".git", "config"));
    const prepared = await prepareLegacyGitOnboarding({ folderPath: root, ...binding });
    assert.equal(prepared.inspection.folder.kind, "service_git");
    await applyTrelioFolderOnboarding(prepared.plan.apply.arguments.parameters);
    assert.equal((await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex")).status, "ready");
    assert.deepEqual(await fs.readFile(path.join(root, ".git", "config")), configBefore);
  });
}

test("allowing core.symlinks still rejects unrelated local config before writing", async () => {
  const root = await makeRoot();
  await runGit(root, "init");
  await runGit(root, "config", "core.symlinks", "false");
  await runGit(root, "config", "core.autocrlf", "true");
  const configBefore = await fs.readFile(path.join(root, ".git", "config"));
  await assert.rejects(prepareLegacyGitOnboarding({ folderPath: root, ...binding }),
    { code: "TRELIO_FOLDER_ONBOARDING_GIT_UNSUPPORTED" });
  assert.deepEqual(await fs.readdir(root), [".git"]);
  assert.deepEqual(await fs.readFile(path.join(root, ".git", "config")), configBefore);
});

test("core.symlinks=false does not admit a physical instruction symlink", {
  skip: process.platform === "win32" ? "Unprivileged Windows cannot reliably create symlinks" : false,
}, async () => {
  const root = await makeRoot();
  const targetRoot = await makeRoot();
  const target = path.join(targetRoot, "instructions.md");
  await fs.writeFile(target, "# Keep this external file\n");
  await runGit(root, "init");
  await runGit(root, "config", "core.symlinks", "false");
  await fs.symlink(target, path.join(root, "AGENTS.md"));
  await assert.rejects(prepareLegacyGitOnboarding({ folderPath: root, ...binding }),
    { code: "TRELIO_FOLDER_ONBOARDING_UNSAFE_FILE" });
  assert.deepEqual((await fs.readdir(root)).sort(), [".git", "AGENTS.md"]);
  assert.equal(await fs.readFile(target, "utf8"), "# Keep this external file\n");
});

test("core.symlinks=false does not admit symlink modes in Codex trees on any platform", async () => {
  const root = await makeRoot();
  await runGit(root, "init");
  await runGit(root, "config", "core.symlinks", "false");
  const source = path.join(root, ".git", "synthetic-symlink-target");
  await fs.writeFile(source, "external-instructions.md");
  const blob = (await runGit(root, "hash-object", "-w", source)).stdout.trim();
  await fs.rm(source);
  const indexPath = path.join(root, ".git", "onboarding-test-index");
  const environment = { GIT_INDEX_FILE: indexPath };
  // Construct the actual Git symlink object without OS symlink privileges;
  // this negative path also runs on the unprivileged Windows CI account.
  await runGitWithEnvironment(root, environment, "update-index", "--add", "--cacheinfo",
    `120000,${blob},.codex-remote-attachments/turn/link.pdf`);
  const tree = (await runGitWithEnvironment(root, environment, "write-tree")).stdout.trim();
  await fs.rm(indexPath);
  const ref = "refs/codex/turn-diffs/captures/1720000000000/123e4567-e89b-12d3-a456-426614174000/base";
  await runGit(root, "update-ref", ref, tree);
  await assert.rejects(prepareLegacyGitOnboarding({ folderPath: root, ...binding }),
    { code: "TRELIO_FOLDER_ONBOARDING_GIT_HISTORY_PRESENT" });
  assert.deepEqual(await fs.readdir(root), [".git"]);
  assert.equal((await runGit(root, "rev-parse", ref)).stdout.trim(), tree);
});

for (const ref of [
  "refs/heads/broken",
  "refs/codex/turn-diffs/captures/1720000000000/123e4567-e89b-12d3-a456-426614174000/base",
]) {
  test(`a broken ${ref} stops preparation and apply before any writes`, async () => {
    const root = await makeRoot();
    await runGit(root, "init");
    const healthyRef = "refs/codex/turn-diffs/captures/1720000000000/123e4567-e89b-12d3-a456-426614174000/head";
    const tree = (await runGit(root, "write-tree")).stdout.trim();
    await runGit(root, "update-ref", healthyRef, tree);
    const prepared = await prepareLegacyGitOnboarding({ folderPath: root, ...binding });
    const headBefore = await fs.readFile(path.join(root, ".git", "HEAD"));
    const configBefore = await fs.readFile(path.join(root, ".git", "config"));
    const refPath = path.join(root, ".git", ref);
    await fs.mkdir(path.dirname(refPath), { recursive: true });
    const brokenBytes = "not-an-object-id\n";
    await fs.writeFile(refPath, brokenBytes);
    // Real Git exits zero while omitting the broken ref, retaining the healthy
    // one and warning on stderr. A partial list must not prove a ref-safe repo.
    const enumerated = await runGit(root, "for-each-ref");
    assert.match(enumerated.stdout, new RegExp(healthyRef, "u"));
    assert.ok(enumerated.stderr.trim());
    for (const action of [
      () => prepareLegacyGitOnboarding({ folderPath: root, ...binding }),
      () => applyTrelioFolderOnboarding(prepared.plan.apply.arguments.parameters),
    ]) await assert.rejects(action(), { code: "TRELIO_FOLDER_ONBOARDING_GIT_INSPECTION_FAILED" });
    assert.deepEqual(await fs.readdir(root), [".git"]);
    assert.equal(await fs.readFile(refPath, "utf8"), brokenBytes);
    assert.equal((await runGit(root, "rev-parse", healthyRef)).stdout.trim(), tree);
    assert.deepEqual(await fs.readFile(path.join(root, ".git", "HEAD")), headBefore);
    assert.deepEqual(await fs.readFile(path.join(root, ".git", "config")), configBefore);
  });
}

test("all successful metadata reads fail closed on diagnostics regardless of language", async () => {
  const root = await makeRoot();
  await runGit(root, "init");
  for (const command of ["rev-parse", "remote", "ls-files", "worktree", "config", "for-each-ref", "cat-file"]) {
    const execFileCommand = async (executable, argumentsList, options) => {
      const result = await execFileAsync(executable, argumentsList, options);
      return argumentsList.includes(command)
        ? { ...result, stderr: "Диагностика неполного чтения\n" } : result;
    };
    await assert.rejects(prepareLegacyGitOnboarding({ folderPath: root, ...binding }, { execFileCommand }),
      { code: "TRELIO_FOLDER_ONBOARDING_GIT_INSPECTION_FAILED" }, command);
    assert.deepEqual(await fs.readdir(root), [".git"]);
  }
});

test("a successful Git probe with diagnostics cannot fall back to ordinary-folder onboarding", async () => {
  const root = await makeRoot();
  const execFileCommand = async (executable, argumentsList, options) => {
    if (options.cwd === await fs.realpath(root) && argumentsList.includes("rev-parse")) {
      return { stdout: "", stderr: "synthetic incomplete Git probe\n" };
    }
    return execFileAsync(executable, argumentsList, options);
  };
  await assert.rejects(prepareLegacyGitOnboarding({ folderPath: root, ...binding }, { execFileCommand }),
    { code: "TRELIO_FOLDER_ONBOARDING_GIT_INSPECTION_FAILED" });
  assert.deepEqual(await fs.readdir(root), []);
});

const unusualFolderNames = process.platform === "win32"
  ? ["Рабочая папка"]
  : ["Рабочая папка", "Work\nFolder", "Work\rFolder", "Work\tFolder", "Work ", "Work\n",
    "Work\nHEAD 0000000\n\nworktree fake"];
for (const name of unusualFolderNames) {
  test(`service Git handles the literal folder name ${JSON.stringify(name)}`, async t => {
    const parent = await makeRoot();
    const root = path.join(parent, name);
    t.after(() => unlockTestInstructions(root));
    await fs.mkdir(root);
    await runGit(root, "init");
    const prepared = await prepareLegacyGitOnboarding({ folderPath: root, ...binding });
    assert.equal(prepared.inspection.folder.kind, "service_git");
    await applyTrelioFolderOnboarding(prepared.plan.apply.arguments.parameters);
    assert.equal((await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex")).status, "ready");
  });
}

test("worktree parsing keeps Git 2.28 commands and rejects extra or incomplete records", async () => {
  const root = await makeRoot();
  await runGit(root, "init");
  const transformOutput = [
    (stdout) => `${stdout}worktree ${root}\nHEAD ${"0".repeat(40)}\nbranch refs/heads/other\n\n`,
    (stdout) => stdout.slice(0, -1),
    (stdout) => stdout.replace(/HEAD [0-9a-f]+\n/u, ""),
    (stdout) => `${stdout.slice(0, -1)}unknown attribute\n\n`,
  ];
  for (const transform of transformOutput) {
    const execFileCommand = async (executable, argumentsList, options) => {
      const result = await execFileAsync(executable, argumentsList, options);
      if (!argumentsList.includes("worktree")) return result;
      // -z is unavailable in Git 2.28; do not hide an increased minimum behind
      // fixtures running a newer developer/hosted Git installation.
      assert.deepEqual(argumentsList.slice(-3), ["worktree", "list", "--porcelain"]);
      return { ...result, stdout: transform(result.stdout) };
    };
    await assert.rejects(prepareLegacyGitOnboarding({ folderPath: root, ...binding }, { execFileCommand }),
      { code: "TRELIO_FOLDER_ONBOARDING_GIT_UNSUPPORTED" });
    assert.deepEqual(await fs.readdir(root), [".git"]);
  }
});

for (const segmentLength of [32, 64]) {
  test(`service Git preserves ${segmentLength}-hex Codex checkpoints with instruction trees`, async () => {
    const root = await makeRoot();
    await runGit(root, "init");
    await fs.writeFile(path.join(root, "AGENTS.md"), "# Existing instructions\n", "utf8");
    const tree = await writeTurnDiffTree(root);
    const checkpointRef = [
      "refs/codex/turn-diffs/checkpoints",
      "a".repeat(segmentLength),
      "b".repeat(segmentLength),
      "1",
      "123e4567-e89b-12d3-a456-426614174000",
    ].join("/");
    // Mirror the runtime's process-only longpaths option. A real checkpoint ref
    // exceeds MAX_PATH in Windows temp roots; never alter the user's Git config.
    await runGit(root, "-c", "core.longpaths=true", "update-ref", checkpointRef, tree);

    const prepared = await prepareLegacyGitOnboarding({ folderPath: root, ...binding });
    assert.equal(prepared.inspection.folder.kind, "service_git");
    await applyTrelioFolderOnboarding(prepared.plan.apply.arguments.parameters);
    assert.equal((await runGit(root, "-c", "core.longpaths=true", "rev-parse", checkpointRef)).stdout.trim(), tree);
  });
}

for (const segmentLength of [32, 64]) {
  test(`service Git accepts ${segmentLength}-hex checkpoints and captures sharing one empty tree`, async () => {
    const root = await makeRoot();
    await runGit(root, "init");
    // Reproduce feedback #18 with real Git: no commits, index entries or blobs,
    // and both refs point at the same empty tree. The scope segments are ref
    // identifiers, independent of the 40/64-hex Git object ID stored in the ref.
    const tree = (await runGit(root, "write-tree")).stdout.trim();
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    const refs = [
      `refs/codex/turn-diffs/captures/1720000000000/${uuid}/base`,
      `refs/codex/turn-diffs/checkpoints/${"a".repeat(segmentLength)}/${"b".repeat(segmentLength)}/1720000000000/${uuid}`,
    ];
    for (const ref of refs) {
      await runGit(root, "-c", "core.longpaths=true", "update-ref", ref, tree);
    }
    const beforeRefs = (await runGit(root, "-c", "core.longpaths=true", "for-each-ref")).stdout;
    const beforeObjects = (await runGit(root, "cat-file", "--batch-all-objects", "--batch-check=%(objectname) %(objecttype) %(objectsize)")).stdout;
    assert.equal(beforeObjects.trim(), `${tree} tree 0`);

    const prepared = await prepareLegacyGitOnboarding({ folderPath: root, ...binding });
    assert.equal(prepared.inspection.folder.kind, "service_git");
    await applyTrelioFolderOnboarding(prepared.plan.apply.arguments.parameters);
    const diagnostic = await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex");
    assert.equal(diagnostic.status, "ready");
    assert.equal((await runGit(root, "-c", "core.longpaths=true", "for-each-ref")).stdout, beforeRefs);
    assert.equal((await runGit(root, "cat-file", "--batch-all-objects", "--batch-check=%(objectname) %(objecttype) %(objectsize)")).stdout, beforeObjects);
  });
}

test("onboarding keeps an unreferenced empty Git tree and connects the same folder", async () => {
  const root = await makeRoot();
  await runGit(root, "init");
  const instructionPath = path.join(root, "AGENTS.md");
  const personalInstructions = "# Keep these instructions\n";
  await fs.writeFile(instructionPath, personalInstructions);

  // Git writes the canonical empty tree from an empty index. The fixture has
  // no refs, so the object cannot be admitted through Codex snapshot reachability.
  const emptyTree = (await runGit(root, "write-tree")).stdout.trim();
  const readGitState = async () => {
    const [head, config, refs, inventory, index] = await Promise.all([
      fs.readFile(path.join(root, ".git", "HEAD"), "utf8"),
      fs.readFile(path.join(root, ".git", "config"), "utf8"),
      runGit(root, "for-each-ref"),
      runGit(root, "cat-file", "--batch-all-objects", "--batch-check=%(objectname) %(objecttype) %(objectsize)"),
      runGit(root, "ls-files", "--stage", "-z"),
    ]);
    return { head, config, refs: refs.stdout, inventory: inventory.stdout, index: index.stdout };
  };
  const before = await readGitState();
  assert.equal(before.refs, "");
  assert.equal(before.inventory.trim(), `${emptyTree} tree 0`);
  assert.equal(before.index, "");

  const prepared = await prepareLegacyGitOnboarding({ folderPath: root, ...binding });
  assert.equal(prepared.inspection.folder.kind, "service_git");
  const result = await handleTrelioWorkspaceActionOperation(
    "https://trelio.example", prepared.plan.apply.arguments,
    { runBridge: async () => assert.fail("Folder binding must stay in the host") },
  );
  assert.equal(result.status, "applied");
  assert.equal((await prepareTrelioFolderDiagnostic({ folderPath: root }, "codex")).status, "ready");
  assert.ok((await fs.readFile(instructionPath, "utf8")).startsWith(personalInstructions));
  assert.match(
    (await runGit(root, "check-ignore", "--no-index", "--verbose", "--", "workspaces/.test")).stdout,
    /^\.gitignore:\d+:\/workspaces\/\tworkspaces\/\.test\r?\n$/u,
  );
  assert.deepEqual(await readGitState(), before);
});

test("service Git requires both the canonical ID and a complete zero-byte tree record", async () => {
  const root = await makeRoot();
  await runGit(root, "init");
  const emptyTree = (await runGit(root, "write-tree")).stdout.trim();
  for (const [record, reason] of [
    [`${"a".repeat(emptyTree.length)} tree 0`, "orphan_tree"],
    [`${emptyTree} tree 1`, "orphan_tree"],
    [`${emptyTree} tree  0`, "malformed_inventory_entry"],
  ]) {
    const execFileCommand = async (executable, argumentsList, options) => {
      const result = await execFileAsync(executable, argumentsList, options);
      // Simulate inconsistent inventory output without relying on how a
      // particular Git version reports a damaged on-disk object.
      return argumentsList.includes("--batch-all-objects")
        ? { ...result, stdout: `${record}\n` }
        : result;
    };
    await assert.rejects(
      prepareLegacyGitOnboarding({ folderPath: root, ...binding }, { execFileCommand }),
      (error) => projectFolderGitHistoryBlocker(error)?.details.gitBlocker.reason === reason,
      record,
    );
    assert.deepEqual(await fs.readdir(root), [".git"]);
  }
});

test("service Git rejects unknown checkpoint widths and malformed ref components", async () => {
  const prefix = "refs/codex/turn-diffs/checkpoints";
  const uuid = "123e4567-e89b-12d3-a456-426614174000";
  const validSuffix = `1720000000000/${uuid}`;
  const rejectedRefs = [
    ...[[31, 32], [33, 32], [63, 64], [65, 64], [32, 64], [64, 32]].map(
      ([firstLength, secondLength]) => `${prefix}/${"a".repeat(firstLength)}/${"b".repeat(secondLength)}/${validSuffix}`,
    ),
    `${prefix}/${"A".repeat(32)}/${"b".repeat(32)}/${validSuffix}`,
    `${prefix}/${"a".repeat(32)}/${"g".repeat(32)}/${validSuffix}`,
    `${prefix}/${"a".repeat(32)}/${"b".repeat(32)}/0/${uuid}`,
    `${prefix}/${"a".repeat(32)}/${"b".repeat(32)}/01720000000000/${uuid}`,
    `${prefix}/${"a".repeat(32)}/${"b".repeat(32)}/1720000000000/not-a-uuid`,
    `${prefix}/${"a".repeat(32)}/${"b".repeat(32)}/1720000000000/${uuid}/extra`,
    `refs/codex/snapshots/${validSuffix}`,
  ];
  for (const ref of rejectedRefs) {
    const root = await makeRoot();
    await runGit(root, "init");
    const tree = (await runGit(root, "write-tree")).stdout.trim();
    await runGit(root, "-c", "core.longpaths=true", "update-ref", ref, tree);
    await assert.rejects(
      prepareLegacyGitOnboarding({ folderPath: root }),
      (error) => error?.code === "TRELIO_FOLDER_ONBOARDING_GIT_HISTORY_PRESENT",
      ref,
    );
  }
});

test("32-hex checkpoint names do not admit commit, tag or forbidden tree content", async () => {
  const ref = `refs/codex/turn-diffs/checkpoints/${"a".repeat(32)}/${"b".repeat(32)}/1/123e4567-e89b-12d3-a456-426614174000`;
  for (const objectKind of ["commit", "tag", "forbidden-tree"]) {
    const root = await makeRoot();
    await runGit(root, "init");
    let objectId = objectKind === "forbidden-tree"
      ? null
      : (await runGit(root, "write-tree")).stdout.trim();
    if (objectKind === "commit") {
      objectId = (await runGit(root, "-c", "user.name=Trelio Test", "-c", "user.email=test@example.invalid", "commit-tree", objectId, "-m", "history")).stdout.trim();
    } else if (objectKind === "tag") {
      await runGit(root, "-c", "user.name=Trelio Test", "-c", "user.email=test@example.invalid", "tag", "-a", "fixture", objectId, "-m", "tagged tree");
      objectId = (await runGit(root, "rev-parse", "refs/tags/fixture")).stdout.trim();
      // Remove the ordinary tag ref so only the allowlisted checkpoint name
      // remains. Its object type must still block onboarding before any write.
      await runGit(root, "update-ref", "-d", "refs/tags/fixture");
    } else {
      const indexPath = path.join(root, ".git", "onboarding-test-index");
      const environment = { GIT_INDEX_FILE: indexPath };
      await fs.writeFile(path.join(root, "private.txt"), "synthetic forbidden content\n");
      await runGitWithEnvironment(root, environment, "add", "private.txt");
      objectId = (await runGitWithEnvironment(root, environment, "write-tree")).stdout.trim();
      await fs.rm(indexPath);
      await fs.rm(path.join(root, "private.txt"));
      // Keep no forbidden root file or orphan tree: the snapshot itself must
      // cause rejection, after the checkpoint name and object type pass.
    }
    await runGit(root, "-c", "core.longpaths=true", "update-ref", ref, objectId);
    await assert.rejects(
      prepareLegacyGitOnboarding({ folderPath: root, ...binding }),
      (error) => error?.code === "TRELIO_FOLDER_ONBOARDING_GIT_HISTORY_PRESENT",
      objectKind,
    );
    assert.deepEqual(await fs.readdir(root), [".git"]);
  }
});

test("reachable snapshots and live Codex metadata still enforce their path allowlist", async () => {
  const ref = "refs/codex/turn-diffs/captures/1720000000000/123e4567-e89b-12d3-a456-426614174000/head";
  for (const file of ["workspaces/context/secret.txt", ".codex/other.toml", ".codex-remote-attachments/.hidden/file.txt"]) {
    const root = await makeRoot();
    await runGit(root, "init");
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), "synthetic forbidden content");
    if (!file.startsWith("workspaces/")) {
      // The check also covers cache files Codex has not snapshotted yet.
      await assert.rejects(prepareLegacyGitOnboarding({ folderPath: root, ...binding }),
        { code: "TRELIO_FOLDER_ONBOARDING_GIT_UNSUPPORTED" });
    }
    const tree = await writeTurnDiffTree(root, file);
    await runGit(root, "update-ref", ref, tree);
    await fs.rm(path.join(root, file.split("/")[0]), { recursive: true });
    await assert.rejects(prepareLegacyGitOnboarding({ folderPath: root, ...binding }), (error) => {
      assert.deepEqual(projectFolderGitHistoryBlocker(error)?.details.gitBlocker,
        { reason: "unexpected_tree_entry", object: { type: "tree", id: tree } });
      return true;
    });
    assert.deepEqual(await fs.readdir(root), [".git"]);
  }
});

test("service Git rejects commit objects and orphan objects even without HEAD", async () => {
  const commitRoot = await makeRoot();
  await runGit(commitRoot, "init");
  await fs.writeFile(path.join(commitRoot, "AGENTS.md"), "# Existing instructions\n", "utf8");
  const tree = await writeTurnDiffTree(commitRoot);
  const { stdout: commitId } = await runGit(
    commitRoot,
    "-c", "user.name=Trelio Test",
    "-c", "user.email=test@example.invalid",
    "commit-tree", tree, "-m", "detached history",
  );
  await assert.rejects(
    prepareLegacyGitOnboarding({ folderPath: commitRoot }),
    (error) => {
      assert.equal(error.code, "TRELIO_FOLDER_ONBOARDING_GIT_HISTORY_PRESENT");
      assert.deepEqual(projectFolderGitHistoryBlocker(error).details.gitBlocker,
        { reason: "commit_or_tag_object", object: { type: "commit", id: commitId.trim() } });
      return true;
    },
  );

  const orphanTreeRoot = await makeRoot();
  await runGit(orphanTreeRoot, "init");
  await runGit(orphanTreeRoot, "write-tree");
  await fs.writeFile(path.join(orphanTreeRoot, "AGENTS.md"), "# Orphan tree\n", "utf8");
  const orphanTreeId = await writeTurnDiffTree(orphanTreeRoot);
  await assert.rejects(
    prepareLegacyGitOnboarding({ folderPath: orphanTreeRoot }),
    (error) => {
      assert.equal(error.code, "TRELIO_FOLDER_ONBOARDING_GIT_HISTORY_PRESENT");
      assert.deepEqual(projectFolderGitHistoryBlocker(error).details.gitBlocker,
        { reason: "orphan_tree", object: { type: "tree", id: orphanTreeId } });
      return true;
    },
  );

  const orphanRoot = await makeRoot();
  await runGit(orphanRoot, "init");
  // An allowed empty tree must not conceal a separate orphan blob.
  await runGit(orphanRoot, "write-tree");
  const orphanFile = path.join(orphanRoot, ".git", "orphan-source");
  await fs.writeFile(orphanFile, "unreferenced object\n", "utf8");
  const { stdout: orphanBlobId } = await runGit(orphanRoot, "hash-object", "-w", orphanFile);
  await fs.rm(orphanFile);
  await assert.rejects(
    prepareLegacyGitOnboarding({ folderPath: orphanRoot }),
    (error) => {
      assert.equal(error.code, "TRELIO_FOLDER_ONBOARDING_GIT_HISTORY_PRESENT");
      assert.deepEqual(projectFolderGitHistoryBlocker(error).details.gitBlocker,
        { reason: "orphan_blob", object: { type: "blob", id: orphanBlobId.trim() } });
      return true;
    },
  );
});

test("folder setup and both diagnostic intents preserve an orphan Git tree refusal through MCP", async () => {
  const root = await makeRoot();
  await runGit(root, "init");
  const instructions = "# Private instruction canary\n";
  const file = path.join(root, "AGENTS.md");
  await fs.writeFile(file, instructions);
  const prepared = await prepareLegacyGitOnboarding({ folderPath: root, ...binding });
  const treeId = await writeTurnDiffTree(root);
  const historyCode = "TRELIO_FOLDER_ONBOARDING_GIT_HISTORY_PRESENT";
  const details = {
    gitBlocker: { reason: "orphan_tree", object: { type: "tree", id: treeId } },
    recovery: { action: "select_separate_folder", sameFolderSupported: false },
  };
  // Keep real Git inspection and MCP serialization. The independent component
  // probes are stubbed so the fixture never diagnoses the real installation.
  const telemetry = [];
  const call = (params, overrides = {}) => handleLocalMcpMessage({
    id: 1, jsonrpc: "2.0", method: "tools/call", params,
  }, {
    recordDiagnostic: (_tool, _args, code) => telemetry.push(code),
    callTool: (origin, name, args, options) => handleToolCall(origin, name, args, {
      ...options, codexMcpRuntime: true,
      localPrerequisiteDiagnosis: async () => ({
        status: "ready", platform: process.platform, node: { status: "ready" },
        git: { status: "ready" }, connection: { status: "ready" },
      }),
      publicServiceDiagnosis: async () => ({ state: "available", attempts: [] }),
      ...overrides,
    }),
  });
  const diagnosticParams = intent => ({
    name: "diagnose_trelio_installation",
    arguments: { clientKind: "claude-code", intent, folderOnboarding: { folderPath: root } },
  });
  const planned = (await call(diagnosticParams("folder_onboarding"))).result;
  assert.equal(planned.isError, true);
  const failed = JSON.parse(planned.content[0].text);
  assert.equal(failed.code, historyCode);
  assert.deepEqual(failed.details, details);
  assert.ok(failed.message.includes(treeId));
  assert.match(failed.message, /отдельной папке вне Git-репозиториев/u);
  const applied = (await call({ name: prepared.plan.apply.toolName, arguments: prepared.plan.apply.arguments })).result;
  assert.equal(applied.isError, true);
  assert.deepEqual(JSON.parse(applied.content[0].text), failed);

  const diagnosed = (await call(diagnosticParams("diagnostics"))).result;
  const diagnostic = JSON.parse(diagnosed.content[0].text);
  assert.deepEqual(diagnostic.workingFolder,
    { status: "blocked", reasonCode: historyCode, message: failed.message, details });
  assert.equal(diagnostic.liveVerification.oauth.nextTool, "list_companies");
  for (const response of [planned, applied, diagnosed]) {
    assert.ok(!JSON.stringify(response).includes(root));
    assert.doesNotMatch(JSON.stringify(response), /Private instruction canary/u);
  }

  const lookalike = (await call(diagnosticParams("folder_onboarding"), { folderOnboardingPrepare: async () => {
    throw new TrelioFolderOnboardingError(historyCode, "synthetic", { gitBlocker: { reason: "arbitrary detail" } });
  } })).result;
  assert.equal(JSON.parse(lookalike.content[0].text).code, "REMOTE_MCP_HOST_ERROR");
  assert.doesNotMatch(JSON.stringify(lookalike), /arbitrary detail/u);
  assert.deepEqual(telemetry, ["REMOTE_MCP_HOST_ERROR", "REMOTE_MCP_HOST_ERROR", "OK", "REMOTE_MCP_HOST_ERROR"]);
  assert.equal(await fs.readFile(file, "utf8"), instructions);
  assert.equal((await runGit(root, "cat-file", "-t", treeId)).stdout.trim(), "tree");
  assert.equal((await runGit(root, "for-each-ref")).stdout, "");
  await assert.rejects(fs.access(path.join(root, "CLAUDE.md")), { code: "ENOENT" });
  await assert.rejects(fs.access(path.join(root, ".gitignore")), { code: "ENOENT" });
});

test("service Git rejects history and unmanaged pre-existing Workspace paths", async () => {
  const historyRoot = await makeRoot();
  await runGit(historyRoot, "init");
  await fs.writeFile(path.join(historyRoot, "AGENTS.md"), "# Existing\n", "utf8");
  await runGit(historyRoot, "add", "AGENTS.md");
  await runGit(
    historyRoot,
    "-c", "user.name=Trelio Test",
    "-c", "user.email=test@example.invalid",
    "commit", "-m", "history",
  );
  await assert.rejects(
    prepareLegacyGitOnboarding({ folderPath: historyRoot }),
    (error) => error?.code === "TRELIO_FOLDER_ONBOARDING_GIT_HISTORY_PRESENT",
  );

  const unmanagedRoot = await makeRoot();
  await runGit(unmanagedRoot, "init");
  await fs.mkdir(path.join(unmanagedRoot, "workspaces"));
  await assert.rejects(
    prepareLegacyGitOnboarding({ folderPath: unmanagedRoot }),
    (error) => error?.code === "TRELIO_FOLDER_ONBOARDING_GIT_UNSUPPORTED",
  );
});

test("failed apply rolls back every runtime-owned write", async () => {
  const root = await makeRoot();
  await runGit(root, "init");
  const prepared = await prepareLegacyGitOnboarding({ folderPath: root, ...binding });
  const failingFilesystem = {
    ...fs,
    rename: async (sourcePath, targetPath) => {
      if (path.basename(targetPath) === "AGENTS.md") {
        const error = new Error("simulated instruction activation failure");
        error.code = "EIO";
        throw error;
      }
      return fs.rename(sourcePath, targetPath);
    },
  };

  await assert.rejects(
    applyTrelioFolderOnboarding(
      prepared.plan.apply.arguments.parameters,
      { filesystem: failingFilesystem },
    ),
    /simulated instruction activation failure/u,
  );
  await assert.rejects(fs.access(path.join(root, ".gitignore")), { code: "ENOENT" });
  await assert.rejects(fs.access(path.join(root, "AGENTS.md")), { code: "ENOENT" });
  await assert.rejects(fs.access(path.join(root, "CLAUDE.md")), { code: "ENOENT" });
});

test("new MultiTool folders get one Fippo loader and preserve existing managed files", async () => {
  const previous = process.env.FIPPO_MCP_NAMES;
  const { dependencies } = await mockMultiToolLauncher();
  const old = { folderPath: await makeRoot(), clientKind: "multitool", ...binding };
  const fresh = { ...old, folderPath: await makeRoot() };
  const install = async input => {
    const { plan } = await prepareTrelioFolderOnboarding(input, dependencies);
    await applyTrelioFolderOnboarding(plan.apply.arguments.parameters, dependencies);
    return fs.readFile(path.join(input.folderPath, "AGENTS.md"), "utf8");
  };
  try {
    delete process.env.FIPPO_MCP_NAMES;
    const original = await install(old);
    process.env.FIPPO_MCP_NAMES = "1";
    assert.match(await install(fresh), /<!-- fippo-agent-workspaces:start -->/u);
    const files = root => fs.readdir(path.join(root, ".gigatool/plugins"));
    assert.deepEqual(await files(fresh.folderPath), ["fippo.js"]);
    assert.equal((await prepareTrelioFolderOnboarding(old, dependencies)).plan.status, "already_configured");
    assert.deepEqual(await files(old.folderPath), ["trelio.js"]);
    assert.equal(await fs.readFile(path.join(old.folderPath, "AGENTS.md"), "utf8"), original);
    delete process.env.FIPPO_MCP_NAMES;
    assert.equal((await prepareTrelioFolderOnboarding(fresh, dependencies)).plan.status, "already_configured");
  } finally {
    if (previous === undefined) delete process.env.FIPPO_MCP_NAMES;
    else process.env.FIPPO_MCP_NAMES = previous;
  }
});
