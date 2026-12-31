import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { inspectCodexLaunchFolder, synchronizeDesktopLaunchFolder, codexLaunchFolderId, createDeepseekDesktopNavigation, confirmDesktopBrowser, confirmManualCodexBrowser } from "../host-runtime/scripts/trelio-codex-conversation.mjs";
import { createHash, randomUUID } from "node:crypto";
import { BrowserOpenError, TrelioApiError, findTrelioWorkingFolderRoot, readWorkingFolderInstructionFile } from "../host-runtime/scripts/trelio-workspace.mjs";
import { prepareTrelioFolderDiagnostic } from "../host-runtime/scripts/trelio-folder-onboarding.mjs";
import { unlockTestInstructions } from "./folder-instructions-fixture.mjs";
import { createKimiLocalMcpHandler, createMultiToolConnection, handleLocalMcpMessage, handleToolCall, withFippoMcpNames } from "../host-runtime/scripts/trelio-remote-mcp.mjs";

const managed = line => `<!-- trelio-agent-workspaces:start -->\n## Trelio\n${line}\n<!-- trelio-agent-workspaces:end -->\n`;
const canonical = managed("Папка привязана к компании «Company A» (`company-a`). Это контекст работы, а не привязка Git-репозитория.");
const localBridge = { findTrelioWorkingFolderRoot, readWorkingFolderInstructionFile };
const execFileAsync = promisify(execFile);

// Production client names can differ from the provider used by the
// challenge endpoint. Cover the same desktop set on success and rejection.
const desktopProviders = {
  codex: "codex", "claude-code": "claude", cursor: "cursor-grok", antigravity: "antigravity",
  "deepseek-harness": "deepseek", "kimi-work": "kimi-work", multitool: "multitool",
  "mimo-desktop": "mimo-desktop", "minimax-code": "minimax-code", "opencode-desktop": "opencode-desktop",
};

test("desktop onboarding opens browser confirmation on the working site and finishes through the paired API", async t => {
  const cases = [
    ...Object.keys(desktopProviders).map(clientKind =>
      ({ clientKind, apiOrigin: "https://fippo.to", browserOrigin: "https://fippo.to" })),
    { clientKind: "minimax-code", apiOrigin: "https://trelio.ru", browserOrigin: "https://fippo.to" },
    { clientKind: "mimo-desktop", apiOrigin: "https://fippo.ru", browserOrigin: "https://fippo.to" },
    { clientKind: "minimax-code", apiOrigin: "https://trelio.example", browserOrigin: "https://trelio.example" },
  ];
  for (const { clientKind, apiOrigin, browserOrigin } of cases) {
    await t.test(`${clientKind} paired with ${apiOrigin}`, async () => {
      const id = randomUUID();
      const receipt = "A".repeat(43);
      const connections = "/api/agent-workspaces";
      const returnUrl = `${browserOrigin}/company-a/agent-work/`;
      let port, challenge, openedUrl, callback;
      const bridge = {
        loadToken: async origin => {
          assert.equal(origin, apiOrigin);
          return "twb_fixture";
        },
        request: async (origin, token, endpoint, request) => {
          assert.equal(origin, apiOrigin);
          assert.equal(token, "twb_fixture");
          const input = JSON.parse(request.body);
          if (endpoint === `${connections}/companies/company-a/desktop-connections/challenges`) {
            assert.equal(input.provider, desktopProviders[clientKind]);
            ({ port, codeChallenge: challenge } = input);
            return { json: async () => ({ id }) };
          }
          assert.equal(endpoint, `${connections}/desktop-connections/challenges/${id}/finish`);
          assert.equal(input.receipt, receipt);
          assert.equal(createHash("sha256").update(input.verifier).digest("base64url"), challenge);
          return { json: async () => ({ connected: true }) };
        },
      };
      const result = await handleToolCall(apiOrigin, "diagnose_trelio_installation", {
        clientKind, intent: "onboarding",
        folderOnboarding: { companySlug: "company-a", confirmBrowser: true },
      }, {
        confirmDesktopBrowserOperation: (origin, scope, execution) => confirmDesktopBrowser(origin, scope, {
          ...execution,
          bridge,
          openBrowser: async url => {
            openedUrl = url;
            const base = `http://127.0.0.1:${port}`;
            assert.equal((await fetch(`${base}/wrong?receipt=${receipt}`)).status, 403);
            callback = await fetch(`${base}/trelio-device?receipt=${receipt}`, { redirect: "manual" });
          },
        }),
      });
      assert.deepEqual(JSON.parse(result.content[0].text), { connected: true });
      assert.equal(openedUrl, `${returnUrl}?confirmComputer=${id}`);
      assert.equal(callback.status, 303);
      assert.equal(callback.headers.get("location"), returnUrl);
    });
  }
});
test("desktop setup routes an expired bridge to login in the active client namespace", async t => {
  const companySlug = "company-a";
  for (const clientKind of Object.keys(desktopProviders)) {
    await t.test(clientKind, async () => {
      let attempts = 0;
      const local = (message, options) => handleLocalMcpMessage(message, { ...options,
        callTool: (origin, name, args, execution) => handleToolCall(origin, name, args, {
          ...execution, confirmDesktopBrowserOperation: (service, scope, input) => confirmDesktopBrowser(service, scope, {
            ...input, bridge: {
              loadToken: async () => "twb_fixture",
              request: async () => {
                attempts++;
                throw new TrelioApiError(401, "private message", null, "BRIDGE_SESSION_INVALID");
              },
              openBrowser: () => assert.fail("Rejected device cannot start browser confirmation"),
            },
          }),
        }),
      });
      const multi = clientKind === "multitool";
      const kimi = clientKind === "kimi-work";
      const connection = multi && createMultiToolConnection({ native: {}, local });
      const handler = multi ? async ({ params }) => ({ result: await connection.call(params.name, params.arguments) })
        : ["kimi-work", "mimo-desktop", "minimax-code", "opencode-desktop"].includes(clientKind)
          ? createKimiLocalMcpHandler({ nativeClient: clientKind, localMessage: local }) : local;
      const { result } = await withFippoMcpNames(handler)({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
        name: kimi ? "diag" : "diagnose_fippo_installation",
        arguments: { clientKind, intent: "onboarding", folderOnboarding: { companySlug, confirmBrowser: true } },
      } }, { origin: "https://example.invalid" });
      assert.equal(attempts, 1);
      assert.equal(result.isError, true);
      const recovery = JSON.parse(result.content[0].text);
      assert.equal(recovery.code, "BRIDGE_SESSION_INVALID");
      assert.deepEqual(recovery.details, { stage: "create_challenge", statusCode: 401 });
      assert.deepEqual(recovery.nextCall, { server: multi ? "fippo" : "fippo-remote-skills",
        tool: kimi ? "ws" : "continue_fippo_workspace_action",
        arguments: { schemaVersion: 1, operation: "login", parameters: {} } });
      assert.doesNotMatch(JSON.stringify(result), /private message|twb_fixture/u);
    });
  }
});

const state = { runtimeSessionId: "11111111-1111-4111-8111-111111111111",
  observation: { clientFamily: "codex" }, expiresAt: new Date(Date.now() + 60_000).toISOString() };

test("actual folder discovery uses the managed company, legacy templates and the parent root", async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "trelio-codex-launch-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const nested = path.join(root, "workspaces", "workspace", "workspace");
  await fs.mkdir(nested, { recursive: true });
  await fs.writeFile(path.join(root, "AGENTS.md"), canonical);
  const found = await inspectCodexLaunchFolder(nested, { bridge: localBridge });
  assert.equal(found.folderPath, root);
  assert.equal(found.company.slug, "company-a");
  await fs.writeFile(path.join(root, "AGENTS.md"), managed("Эта рабочая папка связана с компанией Trelio «Company A» (`company-a`)."));
  assert.equal((await inspectCodexLaunchFolder(root, { bridge: localBridge })).company.slug, "company-a");
  await fs.writeFile(path.join(root, "AGENTS.override.md"), "# Unrelated override\n");
  assert.deepEqual(await inspectCodexLaunchFolder(root, { bridge: localBridge }), { state: "unbound", folderPath: root });
  assert.equal(await inspectCodexLaunchFolder("relative", { bridge: localBridge }), null);
});

test("a chat about B in A registers only A; a lost PUT is reconciled through GET without replay", async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "trelio-codex-launch-http-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "AGENTS.md"), canonical);
  let registered = null, puts = 0;
  const files = new Map();
  const bridge = { ...localBridge,
    resolveWorkspaceBridgeConfigDirectory: () => root,
    readPrivateJsonFile: async file => files.get(file) ?? {},
    writePrivateJsonFile: async (file, value) => files.set(file, value),
    loadToken: async () => "twb_disposable-fixture",
    resolveBridgeDataPlaneRouting: async input => {
      assert.equal(input.companySlug, "company-a");
      return { encryptionState: "plain", requestOrigin: input.origin };
    },
    request: async (_origin, _token, endpoint, options = {}) => {
      assert.match(endpoint, /\/companies\/company-a\/codex-folders/u);
      if (options.method === "PUT") {
        puts += 1;
        const body = JSON.parse(options.body);
        assert.equal(body.folderPath, root);
        registered = endpoint.split("/").at(-1);
        throw new Error("lost response after commit");
      }
      return { json: async () => ({ folders: registered ? [{ id: registered }] : [] }) };
    },
    ensureCompanyEncryptionContext: () => assert.fail("Plain metadata must not start encryption setup"),
  };
  const input = { hookInput: { cwd: root }, state, origin: "https://trelio.ru", toolInput: { companySlug: "company-b" } };
  assert.equal(await synchronizeDesktopLaunchFolder(input, { bridge }), null);
  assert.equal(puts, 1);
  assert.equal(await synchronizeDesktopLaunchFolder(input, { bridge }), null);
  assert.equal(puts, 1);
  await synchronizeDesktopLaunchFolder(input, { bridge });
  assert.equal(puts, 1);
  assert.equal(await synchronizeDesktopLaunchFolder({ ...input, state: { ...state,
    runtimeSessionId: "22222222-2222-4222-8222-222222222222" } }, { bridge }), null);
  assert.equal(puts, 1, "A new chat reuses the registered binding without another write or setup prompt");
  const folder = await inspectCodexLaunchFolder(root, { bridge });
  assert.equal(codexLaunchFolderId("twb_one", input.origin, folder), codexLaunchFolderId("twb_one", input.origin, folder));
  assert.notEqual(codexLaunchFolderId("twb_one", input.origin, folder), codexLaunchFolderId("twb_two", input.origin, folder));
});

test("Claude Desktop folders require the confirmed native locator and use a separate registry", async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "trelio-claude-launch-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "AGENTS.md"), canonical);
  const endpoints = [];
  const bridge = { ...localBridge,
    resolveWorkspaceBridgeConfigDirectory: () => root,
    readPrivateJsonFile: async () => ({}),
    writePrivateJsonFile: async () => {},
    loadToken: async () => "twb_disposable-fixture",
    resolveBridgeDataPlaneRouting: async ({ origin }) => ({ requestOrigin: origin, encryptionState: "plain" }),
    request: async (_origin, _token, endpoint, options = {}) => {
      endpoints.push([options.method ?? "GET", endpoint, options.body]);
      return { json: async () => ({ folders: [] }) };
    },
  };
  const origin = "https://trelio.ru";
  const claudeState = { ...state, observation: { clientFamily: "claude-code" } };
  await synchronizeDesktopLaunchFolder({ origin, state: claudeState, hookInput: { cwd: root } }, { bridge });
  assert.deepEqual(endpoints, [], "A CLI session cannot register a Desktop path");
  await synchronizeDesktopLaunchFolder({ origin, state: { ...claudeState,
    claudeDesktopSessionId: "local_11111111-1111-4111-8111-111111111111",
  }, hookInput: { cwd: root } }, { bridge });
  assert.deepEqual(endpoints.map(([method]) => method), ["GET", "PUT"]);
  const folder = await inspectCodexLaunchFolder(root, { bridge });
  const id = codexLaunchFolderId("twb_disposable-fixture", origin, folder, "claude");
  assert.notEqual(id, codexLaunchFolderId("twb_disposable-fixture", origin, folder));
  assert.equal(endpoints[1][1], `/api/agent-workspaces/companies/company-a/claude-folders/${id}`);
  assert.equal(JSON.parse(endpoints[1][2]).runtimeSessionId, state.runtimeSessionId);
});

test("unbound selected projects stay silent across chats, including folders with real Git history", async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "trelio-codex-launch-unbound-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const withGit of [false, true]) {
    await t.test(withGit ? "ordinary Git project" : "ordinary folder", async () => {
      const folder = path.join(root, withGit ? "git-project" : "plain-project");
      await fs.mkdir(folder);
      const instructions = "# Personal project instructions\n\nKeep this selected project as it is.\n";
      await fs.writeFile(path.join(folder, "AGENTS.md"), instructions);
      const git = (...args) => execFileAsync("git", args, { cwd: folder, encoding: "utf8" });
      if (withGit) {
        await git("init", "--initial-branch=main");
        await git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
          "-c", `core.hooksPath=${path.join(root, "no-hooks")}`, "commit", "--allow-empty", "-m", "Fixture history");
      }
      const refsBefore = withGit ? (await git("show-ref")).stdout : null;
      const configBefore = withGit ? await fs.readFile(path.join(folder, ".git", "config")) : null;
      let privateCalls = 0;
      const unexpected = () => { privateCalls++; throw new Error("Unbound navigation must stop before private state or setup"); };
      const bridge = { ...localBridge, resolveWorkspaceBridgeConfigDirectory: unexpected,
        readPrivateJsonFile: unexpected, writePrivateJsonFile: unexpected,
        loadToken: unexpected, resolveBridgeDataPlaneRouting: unexpected, request: unexpected };
      // A per-session reminder used to ask again in each new chat. Exercise
      // distinct runtime identities as well as repeated reads in the same chat;
      // task company metadata never authorizes onboarding the selected project.
      for (const runtimeSessionId of [state.runtimeSessionId, "22222222-2222-4222-8222-222222222222"]) {
        const input = { hookInput: { cwd: folder }, state: { ...state, runtimeSessionId },
          origin: "https://trelio.ru", toolInput: { companySlug: "company-b" } };
        assert.equal(await synchronizeDesktopLaunchFolder(input, { bridge }), null);
        assert.equal(await synchronizeDesktopLaunchFolder(input, { bridge }), null);
        assert.equal(await synchronizeDesktopLaunchFolder({ ...input, hookInput: {} }, { bridge }), null);
      }
      assert.equal(privateCalls, 0, "No consent memo, credentials, registration or onboarding for an unbound folder");
      assert.equal(await fs.readFile(path.join(folder, "AGENTS.md"), "utf8"), instructions);
      assert.deepEqual((await fs.readdir(folder)).sort(), withGit ? [".git", "AGENTS.md"] : ["AGENTS.md"]);
      if (withGit) {
        assert.equal((await git("show-ref")).stdout, refsBefore);
        assert.deepEqual(await fs.readFile(path.join(folder, ".git", "config")), configBefore);
      }
    });
  }
});

test("encryption failure never uploads plaintext or starts a different transport", async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "trelio-codex-launch-encrypted-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "AGENTS.md"), canonical);
  let puts = 0;
  const bridge = { ...localBridge, resolveWorkspaceBridgeConfigDirectory: () => root,
    readPrivateJsonFile: async () => ({}), writePrivateJsonFile: () => assert.fail("Cannot remember a failed registration"),
    loadToken: async () => "twb_disposable-fixture",
    resolveBridgeDataPlaneRouting: async () => ({ encryptionState: "encrypted", requestOrigin: "https://e2ee.trelio.ru" }),
    request: async (origin, _token, _endpoint, options = {}) => {
      assert.equal(origin, "https://e2ee.trelio.ru");
      if (options.method === "PUT") puts++;
      return { json: async () => ({ folders: [] }) };
    },
    ensureCompanyEncryptionContext: async input => {
      assert.equal(input.existingOnly, true);
      throw new Error("device not unlocked");
    },
  };
  await synchronizeDesktopLaunchFolder({ hookInput: { cwd: root }, state,
    origin: "https://trelio.ru", toolInput: {} }, { bridge });
  assert.equal(puts, 0);
});

// These cases exercise the actual planner/apply and navigation writer together.
// Only the remote server, private state store and human native dialog are fakes.
import { setupCodexProject, openCodexConnectionWizard, checkCodexConnectionPresentation, handleCodexConnectionAction, chooseCodexConnectionFolder,
  registerAndVerifyCodexLaunchFolder, codexConnectionAppResource, runCodexFolderPickerProcess, recoverCodexChromeExtension } from "../host-runtime/scripts/trelio-codex-conversation.mjs";
import vm from "node:vm";

const wizardFixture = async (t, pairedSetup = false, { openWizard = true } = {}) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "trelio-wizard-")));
  // Capture the exact selected roots, including platform-specific defaults.
  // A failed registration can already have installed a protected instruction
  // file, so record the local inspection before any simulated network error.
  const folders = new Set();
  t.after(async () => {
    for (const folder of folders) await unlockTestInstructions(folder);
    await fs.rm(root, { recursive: true, force: true });
  });
  const origin = "https://trelio.ru", files = new Map();
  let rows = [], puts = 0, allowed = true, loseResponse = false, memberId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const originalMemberId = memberId;
  const company = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Company A", slug: "company-a" };
  const bridge = { ...localBridge, resolveWorkspaceBridgeConfigDirectory: () => path.join(root, "private"),
    findTrelioWorkingFolderRoot: async selected => {
      if (selected === root || selected.startsWith(root + path.sep)) folders.add(selected);
      return findTrelioWorkingFolderRoot(selected);
    },
    readPrivateJsonFile: async file => files.get(file) ?? {},
    writePrivateJsonFile: async (file, value) => files.set(file, structuredClone(value)),
    loadToken: async () => "twb_wizard-fixture",
    requireToken: async () => "twb_wizard-fixture",
    resolveBridgeDataPlaneRouting: async () => ({ requestOrigin: origin, encryptionState: "plain" }),
    request: async (_origin, _token, endpoint, options = {}) => {
      if (!allowed) throw Object.assign(new Error("native private message"), { code: "ACCESS_DENIED" });
      if (endpoint.includes("/codex-connection")) {
        assert.equal(endpoint.includes("runtimeSessionId="), !pairedSetup);
        return { json: async () => ({ company, memberId, encryptionState: "plain" }) };
      }
      if (options.method === "PUT") {
        puts++;
        const body = JSON.parse(options.body);
        assert.equal(Object.hasOwn(body, "runtimeSessionId"), !pairedSetup);
        rows.push({ id: endpoint.split("/").at(-1), folderPath: body.folderPath, platform: body.platform, projectId: null });
        if (loseResponse) throw new Error("lost mutation response");
        return { json: async () => ({ id: rows.at(-1).id, registered: true }) };
      }
      return { json: async () => ({ folders: rows }) };
    },
  };
  const raw = { schemaVersion: 1, operation: "codex_connection_open", parameters: { companySlug: "company-a",
    ...(pairedSetup ? { memberId: originalMemberId } : { runtimeSessionId: state.runtimeSessionId }) } };
  const open = (extra = {}) => openCodexConnectionWizard(origin, raw, { bridge, ...extra });
  const token = openWizard ? (await open())._meta["trelio/codexConnection"].capabilityToken : null;
  const action = (action, settings, extra = {}) => handleCodexConnectionAction(origin, { capabilityToken: token, action,
    ...(settings ? { settings } : {}) }, { bridge, ...extra });
  return { root, origin, bridge, open, action, token, company, files, get puts() { return puts; },
    set allowed(value) { allowed = value; }, set loseResponse(value) { loseResponse = value; },
    set memberId(value) { memberId = value; } };
};

test("paired setup picks and registers a folder without a hook, and rejects an account switch", async t => {
  const fixture = await wizardFixture(t, true);
  const chosen = path.join(fixture.root, "Selected folder");
  await fs.mkdir(chosen);
  const pick = await fixture.action("pick", undefined, { chooseFolder: async () => chosen });
  assert.equal(pick._meta["trelio/codexConnection"].folderPath, chosen);
  const result = await fixture.action("connect");
  assert.equal(result.structuredContent.verified, true, JSON.stringify(result.content));
  assert.equal(fixture.puts, 1);
  fixture.memberId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  await assert.rejects(fixture.open(), /CODEX_CONNECTION_SCOPE_CHANGED/u);
  assert.equal((await fixture.action("connect")).structuredContent.code, "CODEX_CONNECTION_SCOPE_CHANGED");
  assert.equal(fixture.puts, 1);
});

test("wizard preselects the native project and one Connect click applies and verifies that folder", async t => {
  const fixture = await wizardFixture(t, true);
  const saved = path.join(fixture.root, "Saved folder");
  const folderPath = path.join(fixture.root, "Project folder");
  await fs.mkdir(saved);
  await fs.mkdir(folderPath);
  await execFileAsync("git", ["init", "--quiet"], { cwd: folderPath });
  await fixture.action("save", { folderPath: saved, displayName: "Fixture", createFolder: true });
  const codexThreadId = "33333333-3333-7333-8333-333333333333";
  const projectId = "44444444-4444-4444-8444-444444444444";
  const readProjectFolder = async threadId => {
    assert.equal(threadId, codexThreadId);
    return { projectId, folderPath };
  };
  const fallback = await fixture.open({ codexThreadId, readProjectFolder: async () => null });
  assert.equal(fallback._meta["trelio/codexConnection"].folderPath, saved);

  const opened = await fixture.open({ codexThreadId, readProjectFolder });
  const meta = opened._meta["trelio/codexConnection"];
  assert.equal(meta.folderPath, folderPath);
  assert.equal(meta.createFolder, false);
  assert.equal(opened.structuredContent.verified, false);
  assert.ok(!JSON.stringify(opened).includes(codexThreadId) && !JSON.stringify(opened).includes(projectId));
  await assert.rejects(fs.access(path.join(folderPath, "AGENTS.md")), { code: "ENOENT" });
  assert.equal(fixture.puts, 0);

  const connected = await handleCodexConnectionAction(fixture.origin, {
    capabilityToken: meta.capabilityToken, action: "connect",
    settings: { folderPath: meta.folderPath, displayName: meta.displayName, createFolder: meta.createFolder },
  }, { bridge: fixture.bridge, readProjectFolder });
  assert.equal(connected.structuredContent.verified, true, JSON.stringify(connected.content));
  assert.equal(connected._meta["trelio/codexConnection"].folderPath, folderPath);
  assert.equal((await prepareTrelioFolderDiagnostic({ folderPath }, "codex")).status, "ready");
  assert.match(await fs.readFile(path.join(folderPath, ".gitignore"), "utf8"), /^\/workspaces\/$/mu);
  assert.deepEqual(await fs.readdir(saved), []);
  assert.equal(fixture.puts, 1);
});

test("a project change after the wizard opened blocks both folder writes and registration", async t => {
  const fixture = await wizardFixture(t, true);
  const first = path.join(fixture.root, "First folder");
  const second = path.join(fixture.root, "Second folder");
  await fs.mkdir(first);
  await fs.mkdir(second);
  let folderPath = first;
  const readProjectFolder = async () => ({ projectId: "44444444-4444-4444-8444-444444444444", folderPath });
  const opened = await fixture.open({ codexThreadId: "33333333-3333-7333-8333-333333333333", readProjectFolder });
  const meta = opened._meta["trelio/codexConnection"];
  folderPath = second;
  const connected = await handleCodexConnectionAction(fixture.origin, {
    capabilityToken: meta.capabilityToken, action: "connect",
    settings: { folderPath: first, displayName: meta.displayName, createFolder: false },
  }, { bridge: fixture.bridge, readProjectFolder });
  assert.equal(connected.structuredContent.code, "CODEX_CONNECTION_PROJECT_FOLDER_CHANGED");
  assert.equal(connected.structuredContent.verified, false);
  assert.deepEqual(await fs.readdir(first), []);
  assert.deepEqual(await fs.readdir(second), []);
  assert.equal(fixture.files.size, 0);
  assert.equal(fixture.puts, 0);
});

test("a projectless wizard requires an explicit choice and revalidates a listed project", async t => {
  const fixture = await wizardFixture(t, true);
  const projectId = "44444444-4444-4444-8444-444444444444";
  const folderPath = path.join(fixture.root, "Existing project");
  await fs.mkdir(folderPath);
  const opened = await fixture.open({ codexThreadId: "33333333-3333-7333-8333-333333333333", readProjectFolder: async () => null });
  const meta = opened._meta["trelio/codexConnection"];
  assert.equal(meta.selection, null);
  let project = { projectId, name: "Existing project", folderPaths: [folderPath] };
  const dependencies = { bridge: fixture.bridge, listProjectFolders: async () => [project],
    readProjectById: async () => project,
    openProject: async () => assert.fail("An existing project must not prompt for trust again") };
  const action = (action, fields) => handleCodexConnectionAction(fixture.origin, {
    capabilityToken: meta.capabilityToken, action, ...fields,
  }, dependencies);
  assert.equal((await action("connect")).structuredContent.code, "CODEX_CONNECTION_SELECTION_REQUIRED");
  const selection = { settings: { projectId } };
  assert.equal((await action("select_project", selection)).structuredContent.code, "CODEX_CONNECTION_INVALID_INPUT");
  const list = await action("list_projects");
  assert.deepEqual(list._meta["trelio/codexConnection"].projectChoices, [{ projectId, name: project.name, folderPath }]);
  assert.ok(!JSON.stringify(list.structuredContent).includes(projectId));
  assert.ok(!JSON.stringify(list.content).includes(folderPath));
  assert.equal((await action("select_project", { settings: { projectId, folderPath } })).structuredContent.code,
    "CODEX_CONNECTION_INVALID_INPUT");
  // No native result is inconclusive, both before selection and at final
  // read-back. A positive recheck of a moved project remains a distinct error.
  const original = project;
  project = null;
  assert.equal((await action("select_project", selection)).structuredContent.code, "CODEX_CONNECTION_BINDING_UNCONFIRMED");
  project = original;
  assert.equal((await action("select_project", selection))._meta["trelio/codexConnection"].selection, "project");
  project = null;
  assert.equal((await action("connect")).structuredContent.code, "CODEX_CONNECTION_BINDING_UNCONFIRMED");
  project = { ...original, folderPaths: [path.join(fixture.root, "Moved")] };
  assert.equal((await action("connect")).structuredContent.code, "CODEX_CONNECTION_PROJECT_FOLDER_CHANGED");
  assert.equal(fixture.puts, 0);
  assert.deepEqual(await fs.readdir(folderPath), []);
  project.folderPaths = [folderPath];
  assert.equal((await action("connect")).structuredContent.verified, true);
  assert.equal(fixture.puts, 1);
});

test("a new Mac folder waits for native trust before Trelio writes and retries the same root", async t => {
  const fixture = await wizardFixture(t, true);
  const folderPath = path.join(fixture.root, "New folder");
  const opened = await fixture.open({ codexThreadId: "33333333-3333-7333-8333-333333333333", readProjectFolder: async () => null });
  const { capabilityToken } = opened._meta["trelio/codexConnection"];
  let openedCount = 0;
  let projects = [];
  const dependencies = { bridge: fixture.bridge, platform: "darwin", projectTrustWaitMs: 0,
    listProjectFolders: async () => projects,
    openProject: async selected => {
      assert.equal(selected, folderPath);
      openedCount++;
      assert.deepEqual(await fs.readdir(folderPath), []);
    } };
  const first = await handleCodexConnectionAction(fixture.origin, { capabilityToken, action: "connect",
    settings: { folderPath, displayName: "New folder", createFolder: true, selection: "folder" } }, dependencies);
  assert.deepEqual(first.structuredContent, { stage: "project_pending", verified: false });
  assert.equal(fixture.puts, 0);
  assert.deepEqual(await fs.readdir(folderPath), []);
  projects = [{ projectId: "native-project", name: "New folder", folderPaths: [folderPath] }];
  assert.equal((await handleCodexConnectionAction(fixture.origin, { capabilityToken, action: "connect" }, dependencies))
    .structuredContent.verified, true);
  assert.equal(openedCount, 1);
  assert.equal(fixture.puts, 1);
});

for (const phase of ["registration", "browser confirmation"]) {
  test(`wizard verifies isolation before success when service Git appears during ${phase}`, async t => {
    const fixture = await wizardFixture(t, true);
    const folderPath = path.join(fixture.root, "Selected folder");
    await fs.mkdir(folderPath);
    const ignorePath = path.join(folderPath, ".gitignore");
    const instructionPath = path.join(folderPath, "AGENTS.md");
    let originalInstructions;
    const initializeServiceGit = async () => {
      await assert.rejects(fs.access(ignorePath), { code: "ENOENT" });
      originalInstructions = await fs.readFile(instructionPath, "utf8");
      await execFileAsync("git", ["init", "--quiet"], { cwd: folderPath });
    };

    const connected = await fixture.action("connect", { folderPath, displayName: "Fixture", createFolder: false }, {
      register: async (input, dependencies) => {
        const receipt = await registerAndVerifyCodexLaunchFolder(input, dependencies);
        if (phase === "registration") await initializeServiceGit();
        return receipt;
      },
    });
    assert.equal(connected.structuredContent.verified, true, JSON.stringify(connected.content));
    assert.equal((await prepareTrelioFolderDiagnostic({ folderPath }, "codex")).status, "ready");

    const confirmed = await fixture.action("confirm_browser", undefined, {
      confirmBrowser: async () => {
        if (phase === "browser confirmation") await initializeServiceGit();
      },
    });
    assert.equal(confirmed.structuredContent.verified, true, JSON.stringify(confirmed.content));
    assert.equal(confirmed._meta["trelio/codexConnection"].browserConfirmed, true);
    assert.equal((await prepareTrelioFolderDiagnostic({ folderPath }, "codex")).status, "ready");
    assert.match(await fs.readFile(ignorePath, "utf8"), /^\/workspaces\/$/mu);
    assert.equal(await fs.readFile(instructionPath, "utf8"), originalInstructions);
    assert.equal((await fs.lstat(path.join(folderPath, ".git"))).isDirectory(), true);
    assert.equal(fixture.puts, 1, "Local recovery must not register the folder again");
  });
}

test("wizard recovery cannot repair Git by overwriting an intervening company binding", async t => {
  const fixture = await wizardFixture(t, true);
  const folderPath = path.join(fixture.root, "Selected folder");
  await fs.mkdir(folderPath);
  const instructionPath = path.join(folderPath, "AGENTS.md");
  const replacement = managed("Папка привязана к компании «Company B» (`company-b`). Это контекст работы, а не привязка Git-репозитория.");

  const connected = await fixture.action("connect", { folderPath, displayName: "Fixture", createFolder: false }, {
    register: async (input, dependencies) => {
      const receipt = await registerAndVerifyCodexLaunchFolder(input, dependencies);
      await execFileAsync("git", ["init", "--quiet"], { cwd: folderPath });
      await unlockTestInstructions(folderPath);
      await fs.writeFile(instructionPath, replacement);
      return receipt;
    },
  });
  assert.deepEqual(connected.structuredContent, {
    stage: "folder", verified: false, code: "CODEX_CONNECTION_BINDING_UNCONFIRMED",
  });
  assert.equal(await fs.readFile(instructionPath, "utf8"), replacement);
  await assert.rejects(fs.access(path.join(folderPath, ".gitignore")), { code: "ENOENT" });
  assert.equal(fixture.puts, 1);
});

test("wizard registers a service Git folder with nested Codex snapshot metadata and preserves isolation", async t => {
  const fixture = await wizardFixture(t, true);
  const chosen = path.join(fixture.root, "Codex snapshots");
  await fs.mkdir(chosen);
  const git = (...args) => execFileAsync("git", args, { cwd: chosen, encoding: "utf8" });
  await git("init", "--quiet");
  const indexPath = path.join(chosen, ".git", "snapshot-test-index");
  const snapshotGit = (...args) => execFileAsync("git", args, {
    cwd: chosen, encoding: "utf8", env: { ...process.env, GIT_INDEX_FILE: indexPath },
  });
  const config = ".codex/config.toml";
  const cache = ".codex-remote-attachments/turn-id";
  const attachments = new Map([
    [`${cache}/image/1-Фото.JPG`, Buffer.from("synthetic image fixture")],
    [`${cache}/document/report.pdf`, Buffer.from("synthetic PDF fixture")],
    [`${cache}/text/plain text.txt`, Buffer.from("synthetic text fixture")],
    [`${cache}/readme/README`, Buffer.from("synthetic extensionless fixture")],
  ]);
  const configContent = "# Local Codex config\n";
  for (const [file, content] of [[config, configContent], ...attachments]) {
    await fs.mkdir(path.dirname(path.join(chosen, file)), { recursive: true });
    await fs.writeFile(path.join(chosen, file), content);
  }
  // Like Codex turn-diff, stage the native Git status paths in a temporary
  // index and point each capture ref directly at its immutable tree.
  const snapshot = async (ref) => {
    const { stdout } = await git("status", "--no-renames", "--porcelain=v1", "-z", "--untracked-files=normal");
    const records = stdout.split("\0").slice(0, -1);
    assert.ok(records.length > 0 && records.every(line => line.startsWith("?? ")));
    await snapshotGit("add", "--", ...records.map(line => line.slice(3)));
    const tree = (await snapshotGit("write-tree")).stdout.trim();
    await fs.rm(indexPath);
    await git("update-ref", ref, tree);
    return tree;
  };
  const capture = "refs/codex/turn-diffs/captures/1720000000000/123e4567-e89b-12d3-a456-426614174000";
  const base = await snapshot(`${capture}/base`);
  await fs.writeFile(path.join(chosen, "AGENTS.md"), "# Personal instructions\n");
  const head = await snapshot(`${capture}/head`);
  assert.notEqual(base, head);
  const readRepository = async () => ({
    refs: (await git("for-each-ref")).stdout,
    objects: (await git("cat-file", "--batch-all-objects", "--batch-check")).stdout,
    head: await fs.readFile(path.join(chosen, ".git", "HEAD")),
    config: await fs.readFile(path.join(chosen, ".git", "config")),
  });
  const before = await readRepository();

  await fixture.action("pick", undefined, { chooseFolder: async () => chosen });
  const result = await fixture.action("connect");
  assert.equal(result.structuredContent.verified, true, JSON.stringify(result.content));
  assert.equal(fixture.puts, 1);
  assert.deepEqual(await readRepository(), before);
  for (const [file, content] of attachments) {
    assert.deepEqual(await fs.readFile(path.join(chosen, file)), content);
  }
  assert.equal(await fs.readFile(path.join(chosen, config), "utf8"), configContent);

  await fs.mkdir(path.join(chosen, "workspaces"));
  await fs.writeFile(path.join(chosen, "workspaces", ".trelio-run.json"), "synthetic protected data");
  const next = await snapshot(capture.replace("1720000000000", "1720000000001") + "/head");
  const { stdout } = await git("ls-tree", "-r", "--name-only", "-z", next);
  assert.deepEqual(new Set(stdout.split("\0").slice(0, -1)), new Set([
    ".gitignore", "AGENTS.md", "CLAUDE.md", config, ...attachments.keys(),
  ]));
  assert.equal((await git("ls-files", "--stage", "-z")).stdout, "");
  const reopened = await fixture.action("connect");
  assert.equal(reopened.structuredContent.verified, true);
  assert.equal(fixture.puts, 1);
});

test("wizard creates a chosen folder, preserves existing text, registers and reads back before ready", async t => {
  const fixture = await wizardFixture(t);
  const chosen = path.join(fixture.root, "Моя команда & проект");
  fixture.loseResponse = true;
  const result = await fixture.action("connect", { folderPath: chosen, displayName: "Моя команда", createFolder: true });
  assert.equal(result.structuredContent.verified, true, JSON.stringify(result.content));
  assert.equal(fixture.puts, 1);
  const binding = await inspectCodexLaunchFolder(chosen, { bridge: fixture.bridge });
  assert.equal(binding.company.slug, "company-a");
  assert.ok((await fs.readFile(path.join(chosen, "CLAUDE.md"), "utf8")).includes("AGENTS.md"));
  assert.ok(!JSON.stringify({ content: result.content, structuredContent: result.structuredContent }).includes(chosen), "Private paths/names stay outside model content");
  assert.equal(result._meta["trelio/codexConnection"].folderPath, chosen);
  const instruction = path.join(chosen, "AGENTS.md");
  const humanText = "# My existing human rules\n\n" + await fs.readFile(instruction, "utf8");
  await unlockTestInstructions(chosen);
  await fs.writeFile(instruction, humanText);
  const reconnect = await fixture.action("connect");
  assert.ok(reconnect.structuredContent.instructionReview);
  assert.ok(!JSON.stringify(reconnect.structuredContent).includes(chosen));
  assert.doesNotMatch(JSON.stringify(reconnect), /My existing human rules/u);
  assert.doesNotMatch(JSON.stringify([...fixture.files.values()]), /instructionReview/u);
  assert.equal(await fs.readFile(instruction, "utf8"), humanText);
  assert.equal(fixture.puts, 1, "Retry reconciles the same immutable registration");
  const reopened = (await fixture.open())._meta["trelio/codexConnection"];
  assert.equal(reopened.folderPath, chosen);
  assert.equal(reopened.displayName, "Моя команда");
  assert.equal(reopened.stage, "folder", "A previous receipt cannot claim current readiness without a new check");
  fixture.allowed = false;
  const denied = await fixture.action("connect");
  assert.equal(denied.isError, true);
  assert.equal(denied.structuredContent.verified, false);
  assert.equal(denied.structuredContent.instructionReview, undefined);
  assert.ok(!JSON.stringify(denied).includes("native private message"));
});

test("Codex wizard and chat recover only rejected device credentials before touching a folder", async t => {
  const fixture = await wizardFixture(t, true, { openWizard: false });
  const prepared = { companySlug: fixture.company.slug, memberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
  let status = 401, code = "BRIDGE_SESSION_INVALID";
  fixture.bridge.resolveBridgeDataPlaneRouting = async () => { throw new TrelioApiError(status, "private", null, code); };
  const setup = name => handleToolCall(fixture.origin, name, name === "setup_codex_project"
    ? { ...prepared, folder: "default" } : prepared, {
    codexFolderSetupClient: true,
    openWizard: (origin, input, options) => openCodexConnectionWizard(origin, input, { ...options, bridge: fixture.bridge }),
    setupProject: (origin, input, options) => setupCodexProject(origin, input, { ...options, bridge: fixture.bridge, home: fixture.root }),
  });
  for (const name of ["open_codex_connection_wizard", "setup_codex_project"]) {
    const result = await setup(name);
    assert.equal(result.isError, true);
    const recovery = JSON.parse(result.content[0].text);
    assert.equal(recovery.nextCall.arguments.operation, "login");
    assert.match(recovery.message, /prepare_codex_connection again/u);
    assert.doesNotMatch(JSON.stringify(result), /private|twb_|capabilityToken/u);
  }
  for ([status, code] of [[403, "BRIDGE_SESSION_INVALID"], [401, "OAUTH_REQUIRED"], [503, "BRIDGE_SESSION_INVALID"]]) {
    await assert.rejects(setup("open_codex_connection_wizard"), error => error.code === code && !error.details.nextCall);
  }
  assert.equal(fixture.files.size, 0);
  assert.equal(fixture.puts, 0);
  assert.deepEqual(await fs.readdir(fixture.root), []);
});

test("a device rejection while the wizard is visible reaches the exact chat receipt", async t => {
  const fixture = await wizardFixture(t, true, { openWizard: false });
  const codexThreadId = randomUUID();
  const opened = await handleToolCall(fixture.origin, "open_codex_connection_wizard",
    { companySlug: fixture.company.slug, memberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }, {
      codexThreadId, codexFolderSetupClient: true,
      openWizard: (origin, input, options) => openCodexConnectionWizard(origin, input,
        { ...options, bridge: fixture.bridge, readProjectFolder: async () => null }),
    });
  const { capabilityToken } = opened._meta["trelio/codexConnection"];
  const act = action => handleCodexConnectionAction(fixture.origin, { capabilityToken, action }, { bridge: fixture.bridge });
  const check = () => checkCodexConnectionPresentation(fixture.origin, undefined, { codexThreadId });
  await act("presented");
  const route = fixture.bridge.resolveBridgeDataPlaneRouting;
  fixture.bridge.resolveBridgeDataPlaneRouting = async () => {
    throw new TrelioApiError(401, "private failure", null, "BRIDGE_SESSION_INVALID");
  };
  assert.equal((await act("connect")).isError, true);
  const receipt = await check();
  assert.equal(receipt.presentation, "presented");
  assert.equal(receipt.folderRegistered, false);
  assert.equal(receipt.nextCall.arguments.operation, "login");
  assert.doesNotMatch(JSON.stringify(receipt), /private failure|twb_|capabilityToken/u);
  assert.equal(fixture.puts, 0);
  fixture.bridge.resolveBridgeDataPlaneRouting = route;
  await act("state");
  assert.equal((await check()).nextCall, undefined, "Fresh evidence supersedes the refusal");
});

test("wizard preparation gives a text-only client the same-chat recovery without any folder write", async t => {
  const fixture = await wizardFixture(t, true);
  const opened = await fixture.open();
  const text = opened.content[0].text;
  assert.match(text, /wizard prepared.*Execute presentationCheck immediately if returned/u);
  assert.match(text, /If presented, leave setup in the card.*check_codex_connection_presentation\(\{\}\)/u);
  assert.match(text, /If the check is unavailable and no card appeared, use setup_codex_project/u);
  assert.doesNotMatch(text, /prepare_codex_connection again|Ask once/u);
  assert.doesNotMatch(text, /trelio/iu);
  assert.deepEqual(opened.structuredContent, { stage: "folder", verified: false });
  assert.equal(opened._meta.ui.resourceUri, codexConnectionAppResource().uri);
  assert.ok(!text.includes(opened._meta["trelio/codexConnection"].folderPath));
  assert.ok(!text.includes(opened._meta["trelio/codexConnection"].capabilityToken));
  assert.equal(fixture.puts, 0);
  assert.equal(fixture.files.size, 0);
});

test("the presentation check accepts only the App receipt from this wizard and native chat", async t => {
  const fixture = await wizardFixture(t, true, { openWizard: false });
  const threadId = randomUUID();
  const options = { trackPresentation: true, codexThreadId: threadId, readProjectFolder: async () => null };
  const opened = await fixture.open(options);
  const { checkId } = opened.structuredContent.presentationCheck.arguments;
  const { capabilityToken } = opened._meta["trelio/codexConnection"];
  const appAction = (action, dependencies = {}) => handleCodexConnectionAction(fixture.origin,
    { capabilityToken, action }, { bridge: fixture.bridge, ...dependencies });
  assert.notEqual(checkId, capabilityToken);
  await assert.rejects(checkCodexConnectionPresentation(fixture.origin, checkId, {
    codexThreadId: "44444444-4444-7444-8444-444444444444", waitMs: 0,
  }), /CODEX_CONNECTION_PRESENTATION_UNAVAILABLE/u);
  await assert.rejects(checkCodexConnectionPresentation(fixture.origin, undefined, {
    codexThreadId: randomUUID(), waitMs: 0,
  }), /CODEX_CONNECTION_PRESENTATION_UNAVAILABLE/u);
  await assert.rejects(appAction("connect"), /CODEX_CONNECTION_CONTINUE_IN_CHAT/u);
  const pending = checkCodexConnectionPresentation(fixture.origin, checkId, { codexThreadId: threadId, waitMs: 1000 });
  assert.deepEqual((await appAction("presented")).structuredContent, { presentation: "presented" });
  const presented = { presentation: "presented", folderSelected: false, folderRegistered: false, browserConfirmed: false };
  assert.deepEqual(await pending, presented);
  await appAction("pick", { chooseFolder: async () => fixture.root });
  const selected = { ...presented, folderSelected: true };
  assert.deepEqual(await checkCodexConnectionPresentation(fixture.origin, undefined, { codexThreadId: threadId }), selected);
  await fixture.open(options);
  await assert.rejects(checkCodexConnectionPresentation(fixture.origin, undefined, {
    codexThreadId: threadId, waitMs: 0,
  }), /CODEX_CONNECTION_PRESENTATION_AMBIGUOUS/u);
  assert.deepEqual(await checkCodexConnectionPresentation(fixture.origin, checkId, { codexThreadId: threadId }), selected);
  assert.equal(fixture.puts, 0);
});

test("a missing or late App receipt switches to chat without an actionable duplicate card", async t => {
  const { f: fixture, opts, projects, connect } = await chatFixture(t);
  const detached = await fixture.open({ trackPresentation: true });
  assert.equal(detached.structuredContent.presentation, "unconfirmed");
  assert.equal(detached._meta, undefined);
  const threadId = "33333333-3333-7333-8333-333333333333";
  const opened = await fixture.open({ trackPresentation: true, codexThreadId: threadId, readProjectFolder: async () => null });
  const { checkId } = opened.structuredContent.presentationCheck.arguments;
  const { capabilityToken } = opened._meta["trelio/codexConnection"];
  const appAction = (action) => handleCodexConnectionAction(fixture.origin, { capabilityToken, action }, { bridge: fixture.bridge });
  const fallback = await checkCodexConnectionPresentation(fixture.origin, checkId, { codexThreadId: threadId, waitMs: 0 });
  assert.equal(fallback.presentation, "unconfirmed");
  assert.equal(fallback.nextAction, detached.content[0].text);
  assert.match(fallback.nextAction, /setup_codex_project.*original bridge.action.arguments.*system dialog.*only with consent.*live @Chrome/u);
  assert.doesNotMatch(fallback.nextAction, /prepare_codex_connection|capabilityToken|twb_/u);
  assert.deepEqual((await appAction("presented")).structuredContent, { presentation: "unconfirmed" });
  await assert.rejects(appAction("connect"), /CODEX_CONNECTION_CONTINUE_IN_CHAT/u);
  assert.equal(fixture.puts, 0);
  assert.equal(fixture.files.size, 0);
  // A late App cannot compete with the same company's chat continuation.
  opts.chooseFolder = async () => fixture.root;
  projects.push({ projectId: "one", folderPaths: [fixture.root] });
  assert.deepEqual(await connect("pick"), { stage: "ready", projectVerified: true,
    folderRegistered: true, browserConfirmed: true, chromeStatus: "skipped" });
  await assert.rejects(appAction("connect"), /CODEX_CONNECTION_CONTINUE_IN_CHAT/u);
  assert.equal(fixture.puts, 1);
});

test("manual Codex setup verifies the exact managed folder before opening browser confirmation", async t => {
  const fixture = await wizardFixture(t, true);
  const folderPath = path.join(fixture.root, "manual-setup");
  const child = path.join(folderPath, "nested");
  const unbound = path.join(fixture.root, "unbound");
  await fs.mkdir(child, { recursive: true });
  await fs.mkdir(unbound);
  const instructions = path.join(folderPath, "AGENTS.md");
  await fs.writeFile(instructions, canonical);
  const input = { companySlug: "company-a", folderPath };
  let confirmations = 0;
  const dependencies = {
    bridge: fixture.bridge,
    confirmBrowser: async (_origin, scope) => {
      assert.deepEqual(scope, { companySlug: "company-a", provider: "codex", reuseBrowser: true });
      assert.equal(fixture.puts, 1, "Folder registration precedes browser confirmation");
      confirmations++;
      return { connected: true };
    },
  };
  const call = (selectedFolder) => handleToolCall(fixture.origin, "diagnose_trelio_installation", {
    clientKind: "codex", intent: "onboarding",
    folderOnboarding: { ...input, folderPath: selectedFolder, confirmBrowser: true },
  }, {
    codexFolderSetupClient: true,
    confirmCodexFolderBrowser: (origin, scope) => confirmManualCodexBrowser(origin, scope, dependencies),
  });
  for (const selectedFolder of [unbound, child]) {
    // Neither a missing binding nor a parent binding confirms the selected folder.
    // Recovery must keep the original path private and skip the browser challenge.
    await assert.rejects(call(selectedFolder), error => {
      assert.equal(error.code, "CODEX_CONNECTION_BINDING_UNCONFIRMED");
      assert.match(error.message, /рабочей папки.*intent=diagnostics.*intent=folder_onboarding/u);
      assert.doesNotMatch(error.message, /открыть страницу привязки/u);
      assert.ok(!error.message.includes(selectedFolder));
      return true;
    });
  }
  const diagnosis = await prepareTrelioFolderDiagnostic({ folderPath: unbound }, "codex");
  assert.equal(diagnosis.reasonCode, "TRELIO_FOLDER_ONBOARDING_BINDING_REQUIRED");
  assert.equal(fixture.puts, 0);
  assert.equal(confirmations, 0);
  assert.deepEqual(JSON.parse((await call(folderPath)).content[0].text), { connected: true });
  assert.equal(confirmations, 1);
  assert.equal(await fs.readFile(instructions, "utf8"), canonical);
});

const requestCodexBrowserBinding = async (fixture, threadId, options, hostOptions = {}) => {
  const { result } = await handleLocalMcpMessage({
    jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name: "diagnose_trelio_installation", _meta: { threadId,
        "x-codex-turn-metadata": { thread_id: threadId, turn_id: "fixture-turn", model: "fixture-model" } },
      arguments: { clientKind: "codex", intent: "onboarding",
        folderOnboarding: { companySlug: "company-a", confirmBrowser: true } },
    },
  }, {
    origin: fixture.origin,
    clientInfo: { name: "codex-mcp-client", version: "fixture" },
    ...hostOptions,
    callTool: (origin, tool, input, context) => handleToolCall(origin, tool, input, {
      ...context, confirmDesktopBrowserOperation: (source, scope, execution) =>
        confirmDesktopBrowser(source, scope, { ...execution, bridge: fixture.bridge }),
      ...options,
    }),
  });
  return JSON.parse(result.content[0].text);
};

test("Codex opens browser confirmation through its observed session when the existing bridge needs one", async t => {
  for (const needsFolder of [false, true]) await t.test(needsFolder ? "register the bound folder" : "already registered", async t => {
    const fixture = await wizardFixture(t, false, { openWizard: false });
    const folderPath = path.join(fixture.root, "Bound company");
    await fs.mkdir(folderPath);
    await fs.writeFile(path.join(folderPath, "AGENTS.md"), canonical);
    const threadId = randomUUID(), runtimeSessionId = randomUUID(), id = randomUUID(), receipt = "B".repeat(43);
    const calls = [];
    let port, observed = false, opens = 0;
    const request = fixture.bridge.request;
    fixture.bridge.request = async (origin, token, endpoint, options = {}) => {
      if (endpoint.endsWith("/desktop-connections/challenges")) {
        assert.equal(origin, fixture.origin, "Challenge creation uses the original bridge origin");
        assert.equal(token, "twb_wizard-fixture");
        const body = JSON.parse(options.body);
        calls.push(body.runtimeSessionId ?? null);
        assert.equal(body.runtimeSessionProof, undefined, "A native setup proof cannot be sent to a different endpoint");
        if (!body.runtimeSessionId) {
          const message = "A paired human desktop connection is required.";
          throw new TrelioApiError(403, message, null, null, { message });
        }
        assert.equal(body.runtimeSessionId, runtimeSessionId);
        if (needsFolder && !fixture.puts) {
          const message = "Сначала завершите настройку Codex на этом компьютере.";
          throw new TrelioApiError(403, message, null, null, { message });
        }
        port = body.port;
        return { json: async () => ({ id }) };
      }
      if (endpoint.endsWith("/finish")) {
        assert.equal(origin, fixture.origin, "Challenge completion uses the original bridge origin");
        assert.equal(token, "twb_wizard-fixture");
        return { json: async () => ({ connected: true }) };
      }
      if (endpoint.includes("/codex-connection")) {
        assert.equal(new URL(endpoint, origin).searchParams.get("runtimeSessionId"), runtimeSessionId);
      }
      if (options.method === "PUT") assert.equal(JSON.parse(options.body).runtimeSessionId, runtimeSessionId);
      return request(origin, token, endpoint, options);
    };
    fixture.bridge.openBrowser = async url => {
      const page = new URL(url);
      assert.equal(page.origin, "https://fippo.to", "Open the working site directly from a legacy bridge");
      assert.equal(page.pathname, "/company-a/agent-work/");
      assert.equal(page.searchParams.get("confirmComputer"), id);
      assert.equal(page.searchParams.has("runtimeSessionId"), false);
      assert.equal(page.searchParams.has("reuseBrowser"), false);
      const callback = await fetch(`http://127.0.0.1:${port}/trelio-device?receipt=${receipt}`, { redirect: "manual" });
      assert.equal(callback.status, 303);
      assert.equal(callback.headers.get("location"), "https://fippo.to/company-a/agent-work/");
      opens++;
    };
    const bind = () => requestCodexBrowserBinding(fixture, threadId, {
      readCodexBrowserFolder: actualThread => {
        assert.equal(needsFolder, true, "An already registered device does not need a folder read");
        assert.equal(actualThread, threadId);
        return { folderPath };
      },
      confirmCodexFolderBrowser: (origin, input, context) =>
        confirmManualCodexBrowser(origin, input, { ...context, bridge: fixture.bridge }),
    }, {
      prepareCodexBrowserArguments: ({ metadata, clientInfo, input, toolName }) => {
        assert.equal(metadata.threadId, threadId);
        assert.equal(metadata["x-codex-turn-metadata"].turn_id, "fixture-turn");
        assert.equal(clientInfo.name, "codex-mcp-client");
        assert.deepEqual(input, { companySlug: "company-a" });
        assert.equal(toolName, "mcp__trelio__prepare_codex_connection");
        return observed ? { runtimeSessionProof: { runtimeSessionId, signature: "private-fixture-proof" } } : input;
      },
    });

    const refused = await bind();
    assert.equal(refused.code, "TRELIO_BACKEND_HTTP_403");
    assert.equal(refused.details.stage, "create_challenge");
    assert.deepEqual(calls, [null], "Missing native observation preserves the original 403");
    assert.equal(opens, 0);

    observed = true;
    assert.deepEqual(await bind(), { connected: true });
    assert.deepEqual(calls, [null, null, runtimeSessionId, ...(needsFolder ? [runtimeSessionId] : [])]);
    assert.equal(fixture.puts, needsFolder ? 1 : 0);
    assert.equal(opens, 1);
  });
});

test("Codex recovers the browser-only 403 in the same call by verifying its bound native project", async t => {
  const fixture = await wizardFixture(t, true, { openWizard: false });
  const folderPath = path.join(fixture.root, "Selected project");
  await fs.mkdir(folderPath);
  const instructions = path.join(folderPath, "AGENTS.md");
  const threadId = randomUUID(), id = randomUUID(), receipt = "A".repeat(43);
  let creates = 0, reads = 0, opened = 0, port, swapDevice = false;
  const loadToken = fixture.bridge.loadToken;
  const request = fixture.bridge.request;
  fixture.bridge.request = async (origin, token, endpoint, options = {}) => {
    if (endpoint.endsWith("/desktop-connections/challenges")) {
      creates++;
      if (!fixture.puts) {
        const message = "Сначала завершите настройку Codex на этом компьютере.";
        throw new TrelioApiError(403, message, null, null, { message });
      }
      ({ port } = JSON.parse(options.body));
      return { json: async () => ({ id }) };
    }
    if (endpoint.endsWith("/finish")) return { json: async () => ({ connected: true }) };
    return request(origin, token, endpoint, options);
  };
  fixture.bridge.openBrowser = async url => {
    const page = new URL(url);
    assert.equal(page.searchParams.get("confirmComputer"), id);
    assert.equal(page.searchParams.has("reuseBrowser"), false, "Explicit browser binding still requires consent");
    const callback = await fetch(`http://127.0.0.1:${port}/trelio-device?receipt=${receipt}`, { redirect: "manual" });
    assert.equal(callback.status, 303);
    opened++;
  };
  const bind = nativeId => requestCodexBrowserBinding(fixture, nativeId, {
    readCodexBrowserFolder: async observedId => {
      assert.equal(observedId, threadId);
      reads++;
      if (swapDevice) fixture.bridge.loadToken = async () => "twb_new-device";
      return { projectId: "native-project", folderPath };
    },
    confirmCodexFolderBrowser: (origin, scope, context) => confirmManualCodexBrowser(origin, scope,
      { ...context, bridge: fixture.bridge }),
  });
  assert.equal((await bind(undefined)).code, "CODEX_BROWSER_DEVICE_SETUP_REQUIRED");
  assert.equal((await bind(threadId)).code, "CODEX_CONNECTION_BINDING_UNCONFIRMED");
  assert.equal(fixture.puts, 0);
  assert.equal(opened, 0);
  assert.deepEqual(await fs.readdir(folderPath), [], "Browser-only recovery does not initialize an unbound folder");
  await fs.writeFile(instructions, canonical);
  swapDevice = true;
  assert.equal((await bind(threadId)).code, "CODEX_CONNECTION_SCOPE_CHANGED");
  assert.equal(fixture.puts, 0, "A new device cannot inherit the original attempt");
  fixture.bridge.loadToken = loadToken;
  swapDevice = false;
  assert.deepEqual(await bind(threadId), { connected: true });
  assert.equal(creates, 5, "Only the attempt with the bound folder on the original device retries the rejected POST");
  assert.equal(fixture.puts, 1);
  assert.equal(opened, 1);
  assert.equal(reads, 3);
  assert.equal(await fs.readFile(instructions, "utf8"), canonical);
});

test("Claude browser confirmation explains only the exact Desktop refusal without opening or retrying", async t => {
  const legacy = "Сначала завершите настройку рабочей папки в приложении.";
  const required = "CLAUDE_DESKTOP_SESSION_REQUIRED";
  const privateMessage = "private-backend-diagnostic";
  // The same legacy text can come from DeepSeek. An unknown newer code
  // also takes precedence over that text and must stay private.
  for (const [clientKind, status, code, message, expected] of [
    ["claude-code", 403, required, privateMessage, required],
    ["claude-code", 403, null, legacy, required],
    ["claude-code", 403, null, privateMessage, "TRELIO_BACKEND_HTTP_403"],
    ["claude-code", 403, "UNKNOWN_PRIVATE_REASON", legacy, "TRELIO_BACKEND_HTTP_403"],
    ["claude-code", 401, required, privateMessage, "TRELIO_BACKEND_HTTP_401"],
    ["deepseek-harness", 403, null, legacy, "TRELIO_BACKEND_HTTP_403"],
  ]) await t.test(`${clientKind} ${status} ${code ?? message}`, async () => {
    const calls = [];
    const bridge = {
      loadToken: async () => "twb_fixture",
      request: async (_origin, _token, endpoint, options) => {
        calls.push([options.method, endpoint, JSON.parse(options.body).provider]);
        throw new TrelioApiError(status, message, null, code, { message, code });
      },
      openBrowser: () => assert.fail("A refused challenge cannot open a page"),
    };
    const { result } = await handleLocalMcpMessage({
      jsonrpc: "2.0", id: 1, method: "tools/call", params: {
        name: "diagnose_trelio_installation", arguments: { clientKind, intent: "onboarding",
          folderOnboarding: { companySlug: "company-a", confirmBrowser: true } },
      },
    }, {
      origin: "https://trelio.example",
      callTool: (origin, name, args, context) => handleToolCall(origin, name, args, {
        ...context, confirmDesktopBrowserOperation: (source, scope, execution) =>
          confirmDesktopBrowser(source, scope, { ...execution, bridge }),
      }),
    });
    assert.deepEqual(calls, [["POST", "/api/agent-workspaces/companies/company-a/desktop-connections/challenges",
      clientKind === "claude-code" ? "claude" : "deepseek"]]);
    assert.equal(result.isError, true);
    const failure = JSON.parse(result.content[0].text);
    assert.equal(failure.code, expected);
    assert.deepEqual(failure.details, { stage: "create_challenge", statusCode: status });
    assert.doesNotMatch(JSON.stringify(result), /private-backend-diagnostic|UNKNOWN_PRIVATE_REASON|twb_fixture/u);
    if (expected === required) assert.match(failure.message, /CLI.*Claude Desktop → Code → Local.*get_agent_instructions/u);
    else assert.doesNotMatch(failure.message, /Claude Desktop/u);
  });
});

test("Codex reports challenge, system opener and browser receipt failures without leaking their private inputs", async t => {
  for (const phase of ["create_challenge", "open_browser", "finish_challenge"]) await t.test(phase, async t => {
    const fixture = await wizardFixture(t, true, { openWizard: false });
    const id = randomUUID(), receipt = "B".repeat(43), privateMessage = "https://private.example/?receipt=private-value";
    let creates = 0, port, opened = 0, finishes = 0;
    fixture.bridge.request = async (_origin, _token, endpoint, options = {}) => {
      if (endpoint.endsWith("/desktop-connections/challenges")) {
        creates++;
        if (phase === "create_challenge") throw new TrelioApiError(403, privateMessage, null, null, { message: privateMessage });
        ({ port } = JSON.parse(options.body));
        return { json: async () => ({ id }) };
      }
      assert.match(endpoint, /\/finish$/u);
      finishes++;
      throw new TrelioApiError(403, privateMessage, null, null, { message: privateMessage });
    };
    fixture.bridge.openBrowser = async () => {
      opened++;
      if (phase === "open_browser") throw new BrowserOpenError(privateMessage, { stage: "spawn", causeCode: "EACCES" });
      const callback = await fetch(`http://127.0.0.1:${port}/trelio-device?receipt=${receipt}`, { redirect: "manual" });
      assert.equal(callback.status, 400);
    };
    const result = await requestCodexBrowserBinding(fixture, randomUUID(), {
      readCodexBrowserFolder: () => assert.fail("An unrelated 403 must never trigger registration"),
    });
    assert.equal(result.details.stage, phase);
    if (phase === "open_browser") {
      assert.equal(result.code, "BROWSER_OPEN_FAILED");
      assert.deepEqual(result.details.browser, { stage: "spawn", causeCode: "EACCES" });
      assert.match(result.message, /Система не открыла страницу/u);
    } else {
      assert.equal(result.code, "TRELIO_BACKEND_HTTP_403");
      assert.equal(result.details.statusCode, 403);
      assert.match(result.message, phase === "create_challenge" ? /создать запрос/ : /после подтверждения/);
    }
    assert.doesNotMatch(JSON.stringify(result), /private\.example|confirmComputer/);
    assert.ok(!JSON.stringify(result).includes(id) && !JSON.stringify(result).includes(receipt));
    assert.equal(creates, 1);
    assert.equal(opened, phase === "create_challenge" ? 0 : 1);
    assert.equal(finishes, phase === "finish_challenge" ? 1 : 0);
  });
});

test("manual Codex onboarding configures only the native chat's selected root and registers it once", async t => {
  const fixture = await wizardFixture(t, true, { openWizard: false });
  const selected = path.join(fixture.root, "selected");
  const foreign = path.join(fixture.root, "foreign");
  await Promise.all([fs.mkdir(selected), fs.mkdir(foreign)]);
  const personal = "# Personal instructions  ";
  const existingBinding = canonical.replaceAll("company-a", "company-b");
  await Promise.all([
    fs.writeFile(path.join(selected, "AGENTS.md"), personal),
    fs.writeFile(path.join(foreign, "AGENTS.md"), existingBinding),
  ]);
  const threadId = "33333333-3333-7333-8333-333333333333";
  let projectReads = 0;
  const call = (folderPath, metadata = {}) => handleLocalMcpMessage({
    jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name: "diagnose_trelio_installation", _meta: metadata,
      arguments: { clientKind: "codex", intent: "onboarding",
        folderOnboarding: { companySlug: "company-a", folderPath, confirmBrowser: true } },
    },
  }, {
    origin: fixture.origin,
    clientInfo: { name: "codex-mcp-client", version: "fixture" },
    callTool: (origin, tool, input, options) => handleToolCall(origin, tool, input, {
      ...options,
      confirmCodexFolderBrowser: (origin, scope, context) => confirmManualCodexBrowser(origin, scope, {
        ...context, bridge: fixture.bridge,
        readProjectFolder: async id => {
          assert.equal(id, threadId);
          projectReads++;
          return { projectId: "selected-project", folderPath: selected };
        },
        confirmBrowser: async (_origin, input) => {
          assert.equal(input.reuseBrowser, true);
          assert.equal(fixture.puts, 1, "The browser opens only after registration");
          return { connected: true };
        },
      }),
    }),
  });
  assert.match((await call(selected)).result.content[0].text, /CODEX_CONNECTION_BINDING_UNCONFIRMED/u);
  assert.equal(await fs.readFile(path.join(selected, "AGENTS.md"), "utf8"), personal);
  assert.match((await call(foreign, { threadId })).result.content[0].text, /CODEX_CONNECTION_BINDING_CONFLICT/u);
  assert.equal(await fs.readFile(path.join(foreign, "AGENTS.md"), "utf8"), existingBinding);
  assert.equal(fixture.puts, 0);

  const initial = JSON.parse((await call(selected, { threadId })).result.content[0].text);
  assert.equal(initial.connected, true);
  assert.ok(initial.instructionReview);
  assert.ok(!JSON.stringify(initial).includes(selected));
  assert.doesNotMatch(JSON.stringify(initial), /Personal instructions/u);
  assert.deepEqual(JSON.parse((await call(selected, { threadId })).result.content[0].text), initial);
  const saved = await fs.readFile(path.join(selected, "AGENTS.md"), "utf8");
  assert.ok(saved.startsWith(personal));
  assert.match(saved, /This folder is linked to the company .+`company-a`/u);
  assert.equal(projectReads, 1, "The already bound folder needs no native selection read on retry");
  assert.equal(fixture.puts, 1);
});

test("fallback reconciles registration once and resumes after an unconfirmed browser", async t => {
  const fixture = await wizardFixture(t, true);
  const folderPath = path.join(fixture.root, "already-configured");
  await fs.mkdir(folderPath);
  await fs.writeFile(path.join(folderPath, "AGENTS.md"), canonical);
  const input = { companySlug: "company-a", folderPath };
  const code = "DESKTOP_BROWSER_CONFIRMATION_UNCONFIRMED";
  let confirmations = 0;
  fixture.loseResponse = true;
  const dependencies = {
    bridge: fixture.bridge,
    confirmBrowser: async () => {
      // The visible card may recover while chat setup is in progress. Both
      // entry points must share the company/device writer fence.
      await assert.rejects(fixture.action("state"), /CODEX_CONNECTION_BUSY/u);
      confirmations++;
      if (confirmations === 1) throw Object.assign(new Error("Expired browser challenge"), { code });
      return { connected: true };
    },
  };
  assert.deepEqual(await confirmManualCodexBrowser(fixture.origin, input, dependencies),
    { connected: false, folderRegistered: true, code });
  assert.equal(fixture.puts, 1);
  assert.deepEqual(await confirmManualCodexBrowser(fixture.origin, input, dependencies), { connected: true });
  assert.equal(fixture.puts, 1, "Retry reads back the existing folder before the new browser confirmation");
  assert.equal(confirmations, 2);
});

test("fallback hides partial readiness when the account or folder changes during browser confirmation", async t => {
  for (const changed of ["account", "folder"]) {
    await t.test(changed, async t => {
      const fixture = await wizardFixture(t, true);
      const folderPath = path.join(fixture.root, "reconfigured");
      const instructions = path.join(folderPath, "AGENTS.md");
      await fs.mkdir(folderPath);
      await fs.writeFile(instructions, canonical);
      await assert.rejects(confirmManualCodexBrowser(fixture.origin, { companySlug: "company-a", folderPath }, {
        bridge: fixture.bridge,
        confirmBrowser: async () => {
          if (changed === "account") fixture.memberId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
          else await fs.writeFile(instructions, canonical.replaceAll("company-a", "company-b"));
          throw Object.assign(new Error("Expired browser challenge"), { code: "DESKTOP_BROWSER_CONFIRMATION_UNCONFIRMED" });
        },
      }), changed === "account" ? /CODEX_CONNECTION_SCOPE_CHANGED/u : /CODEX_CONNECTION_BINDING_UNCONFIRMED/u);
      assert.equal(fixture.puts, 1);
    });
  }
});

test("browser confirmation rereads access after real challenge and loopback revocation failures", async t => {
  for (const phase of ["challenge", "finish"]) await t.test(phase, async t => {
    const fixture = await wizardFixture(t);
    const chosen = path.join(fixture.root, "browser-recovery");
    const settings = { folderPath: chosen, displayName: "Browser recovery", createFolder: true };
    assert.equal((await fixture.action("connect", settings)).structuredContent.verified, true);
    // Establish a previous receipt too: failing to bind another browser must
    // not keep that old success visible as the result of the new attempt.
    assert.equal((await fixture.action("confirm_browser", undefined, {
      confirmBrowser: async () => ({ connected: true }),
    }))._meta["trelio/codexConnection"].browserConfirmed, true);

    const id = randomUUID(), receipt = "B".repeat(43);
    const request = fixture.bridge.request;
    let port, codeChallenge, creates = 0, finishes = 0, callbackStatus;
    fixture.bridge.request = async (origin, token, endpoint, options = {}) => {
      if (endpoint.endsWith("/desktop-connections/challenges")) {
        creates++;
        if (phase === "challenge") {
          // Revoke only AFTER the action's initial liveWizardContext succeeded.
          fixture.allowed = false;
          return request(origin, token, endpoint, options);
        }
        ({ port, codeChallenge } = JSON.parse(options.body));
        return { json: async () => ({ id }) };
      }
      if (endpoint.endsWith("/finish")) {
        finishes++;
        const input = JSON.parse(options.body);
        assert.equal(input.receipt, receipt);
        assert.equal(createHash("sha256").update(input.verifier).digest("base64url"), codeChallenge);
        fixture.allowed = false;
      }
      return request(origin, token, endpoint, options);
    };
    fixture.bridge.openBrowser = async url => {
      assert.equal(new URL(url).searchParams.get("confirmComputer"), id);
      const callback = await fetch(`http://127.0.0.1:${port}/trelio-device?receipt=${receipt}`, { redirect: "manual" });
      callbackStatus = callback.status;
    };
    // Use the production confirmation helper and real localhost HTTP server.
    // Its safe loopback response intentionally omits the backend's ACL error;
    // the wizard must discover current denial through its own final GET.
    const result = await fixture.action("confirm_browser");
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.verified, false);
    assert.equal(result.structuredContent.stage, "folder");
    assert.equal(result.structuredContent.code, "ACCESS_DENIED");
    assert.equal(result._meta["trelio/codexConnection"].browserConfirmed, undefined);
    assert.equal(creates, 1);
    assert.equal(finishes, phase === "finish" ? 1 : 0, "Never replay confirmation after an ambiguous refusal");
    assert.equal(callbackStatus, phase === "finish" ? 400 : undefined);
    assert.equal(fixture.puts, 1, "Access recovery never re-registers the folder");
    assert.ok(!JSON.stringify(result).includes("native private message"));
  });
});

test("browser success cannot retain readiness after its account changes", async t => {
  const fixture = await wizardFixture(t);
  assert.equal((await fixture.action("connect", { folderPath: path.join(fixture.root, "late-account-change"),
    displayName: "Account fence", createFolder: true })).structuredContent.verified, true);
  const result = await fixture.action("confirm_browser", undefined, {
    confirmBrowser: async () => {
      fixture.memberId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
      return { connected: true };
    },
  });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.verified, false);
  assert.equal(result.structuredContent.code, "CODEX_CONNECTION_SCOPE_CHANGED");
  assert.equal(result._meta["trelio/codexConnection"].browserConfirmed, undefined);
  assert.equal(fixture.puts, 1);
});

test("wizard refuses another company's binding and can then bind the ordinary Git folder", async t => {
  const fixture = await wizardFixture(t);
  const chosen = path.join(fixture.root, "existing"); await fs.mkdir(chosen);
  const original = managed("Папка привязана к компании «Other» (`other-company`). Это контекст работы, а не привязка Git-репозитория.");
  await fs.writeFile(path.join(chosen, "AGENTS.md"), original);
  const settings = { folderPath: chosen, displayName: "New", createFolder: false };
  assert.equal((await fixture.action("connect", settings)).isError, true);
  assert.equal(await fs.readFile(path.join(chosen, "AGENTS.md"), "utf8"), original);
  await fs.rm(path.join(chosen, "AGENTS.md"));
  await execFileAsync("git", ["init", "--quiet", chosen]);
  await fs.writeFile(path.join(chosen, "source.js"), "real project");
  const connected = await fixture.action("connect", settings);
  assert.equal(connected.structuredContent.verified, true);
  assert.match(await fs.readFile(path.join(chosen, "AGENTS.md"), "utf8"), /company-a/u);
  assert.match(await fs.readFile(path.join(chosen, ".gitignore"), "utf8"), /^\/workspaces\/$/mu);
  assert.equal(await fs.readFile(path.join(chosen, "source.js"), "utf8"), "real project");
  assert.equal(fixture.puts, 1);
  await assert.rejects(handleCodexConnectionAction("https://other.example", { capabilityToken: fixture.token, action: "state" }, { bridge: fixture.bridge }), /EXPIRED/u);
  await assert.rejects(handleCodexConnectionAction(fixture.origin, { capabilityToken: "unknown", action: "connect" }, { bridge: fixture.bridge }), /EXPIRED/u);
});

test("explicit encrypted registration protects before PUT and requires locally hydrated read-back", async () => {
  const folder = { folderPath: "/Private/Canary", company: { slug: "company-a", name: "Company A" }, project: null };
  let row = null, puts = 0;
  const bridge = {
    resolveBridgeDataPlaneRouting: async () => ({ requestOrigin: "https://encrypted.example", encryptionState: "encrypted" }),
    ensureCompanyEncryptionContext: async () => ({ ready: true }),
    hydrateAgentCompanyEncryptedJson: async ({ value }) => ({ ...value, folderPath: folder.folderPath }),
    request: async (origin, token, endpoint, options = {}) => {
      assert.equal(origin, "https://encrypted.example");
      if (options.method === "PUT") {
        puts++; assert.ok(!options.body.includes("Canary"));
        row = { id: endpoint.split("/").at(-1), folderPath: "~e1:opaque:folder_path~", platform: process.platform, projectId: null };
        return { json: async () => ({ registered: true, id: row.id }) };
      }
      return { json: async () => ({ folders: row ? [row] : [] }) };
    },
  };
  const local = { protectLocalActionArguments: async () => ({ value: { folderPath: "~e1:opaque:folder_path~" }, payloads: [], expectedPayloadValues: {} }),
    uploadLocalActionPayloads: async () => {} };
  const result = await registerAndVerifyCodexLaunchFolder({ origin: "https://trelio.ru", token: "twb_fixture", folder, state, interactive: true }, { bridge, local });
  assert.equal(result.verified, true); assert.equal(puts, 1);
  bridge.hydrateAgentCompanyEncryptedJson = async ({ value }) => value;
  await assert.rejects(registerAndVerifyCodexLaunchFolder({ origin: "https://trelio.ru", token: "twb_fixture", folder, state }, { bridge, local }), /READBACK_FAILED/u);
});

test("native folder dialog uses fixed code on macOS/Windows/Linux and preserves path whitespace", async () => {
  for (const platform of ["darwin", "win32", "linux"]) {
    const expected = platform === "win32" ? "C:\\Users\\Моя команда " : "/home/Моя команда ";
    const actual = await chooseCodexConnectionFolder({ platform, environment: { SystemRoot: "C:\\Windows" },
      filesystem: { access: async () => {} }, run: async (command, args, options) => {
        assert.equal(options.shell, false); assert.deepEqual(options.stdio, ["ignore", "pipe", "pipe"]); assert.ok(args.every(arg => !arg.includes(expected)));
        return { stdout: expected + "\n" };
      } });
    assert.equal(actual, expected);
  }
  assert.equal(await chooseCodexConnectionFolder({ platform: "darwin", run: async () => { throw { stderr: "cancel (-128)" }; } }), null);
  const html = codexConnectionAppResource().text;
  new vm.Script(html.match(/<script>([\s\S]*?)<\/script>/u)[1]);
  assert.doesNotMatch(html, /fetch\(|localStorage|Позже|window\.location/u);
  assert.match(html, /event\.source !== window\.parent/u);
});

const chromeExtensionId = "hehggadaopoacecdllhhajmbjkdcmajg";
const chromeUpdateUrl = "https://clients2.google.com/service/update2/crx";
const macChromeRoot = home => path.join(home, "Library", "Application Support", "Google", "Chrome");
const chromeFixtureHome = async t => {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "trelio-chrome-")));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  return home;
};

// The chat path is exercised without an App host. A fake project catalog
// replaces native UI, never the folder planner, CAS writer or server read-back.
const chatFixture = async t => {
  const f = await wizardFixture(t, true, { openWizard: false });
  const projects = [];
  const input = { companySlug: f.company.slug, memberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
  const opts = {
    bridge: f.bridge, home: f.root, chromeHome: f.root, platform: "darwin",
    chooseFolder: async () => assert.fail("No implicit picker"),
    listProjectFolders: async () => projects,
    openProject: async () => assert.fail("No implicit Mac navigation"),
    createProject: async () => assert.fail("No implicit project write"),
    confirmBrowser: async () => {
      assert.equal(f.puts, 1, "Only after registration");
      return { connected: true };
    },
  };
  return { f, projects, opts, connect: (folder, more = {}) =>
    setupCodexProject(f.origin, { ...input, folder, ...more }, opts) };
};

test("chat without thread metadata handles picker cancellation without default, files or registration", async t => {
  const { f, opts, connect } = await chatFixture(t);
  opts.chooseFolder = async () => null;
  assert.equal((await connect("pick", { chrome: true })).stage, "cancelled");
  await assert.rejects(connect("current"), /BINDING_UNCONFIRMED/u);
  await assert.rejects(handleToolCall(f.origin, "setup_codex_project", {
    companySlug: f.company.slug, memberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", folder: "current",
  }, {
    codexFolderSetupClient: true, codexThreadId: randomUUID(),
    setupProject: (origin, input, options) => setupCodexProject(origin, input, {
      ...opts, ...options, readProjectFolder: async () => null,
    }),
  }), { code: "CODEX_CONNECTION_BINDING_UNCONFIRMED", message: /folder=pick.*folder=default/u });
  await assert.rejects(connect("saved"), /SELECTION_REQUIRED/u);
  await assert.rejects(connect("default", { chrome: "true" }), /INVALID_INPUT/u);
  await assert.rejects(connect("default", { codexThreadId: randomUUID() }), /INVALID_INPUT/u);
  await assert.rejects(connect("default", { capabilityToken: "other" }), /INVALID_INPUT/u);
  await assert.rejects(connect(path.join(f.root, "unknown")), /BINDING_UNCONFIRMED/u);
  assert.equal(f.files.size, 0);
  assert.equal(f.puts, 0);
  assert.deepEqual(await fs.readdir(f.root), []);
});

test("chat opens the Mac default and resumes the private choice after trust without repeating creation", async t => {
  const { f, projects, opts, connect } = await chatFixture(t);
  const folder = path.join(f.root, "Fippo", f.company.slug);
  let launches = 0;
  opts.projectTrustWaitMs = 0;
  opts.openProject = async chosen => { launches++; assert.equal(chosen, folder); };
  const pending = await connect("default", { chrome: true });
  assert.equal(pending.stage, "project_pending");
  assert.equal(pending.folderRegistered, false);
  assert.equal(f.puts, 0);
  assert.deepEqual(await fs.readdir(folder), []);
  projects.push({ projectId: "one", folderPaths: [folder] });
  f.loseResponse = true;
  const ready = await connect("saved");
  assert.deepEqual(ready, { stage: "ready", projectVerified: true, folderRegistered: true,
    browserConfirmed: true, chromeStatus: "skipped" });
  assert.deepEqual(await connect(folder), ready, "Manual setup for the already bound path");
  assert.equal(f.puts, 1);
  assert.equal(launches, 1);
  assert.match(await fs.readFile(path.join(folder, "AGENTS.md"), "utf8"), /company-a/u);
});

test("chat setup returns only the current review from the bound folder after browser verification", async t => {
  const { f, projects, opts, connect } = await chatFixture(t);
  const folder = path.join(f.root, "Local picker choice");
  await fs.mkdir(folder);
  const file = path.join(folder, "AGENTS.md");
  await fs.writeFile(file, canonical);
  projects.push({ projectId: "one", folderPaths: [folder] });
  // Even a cancelled browser exchange rechecks the registered folder. Only
  // that latest check sees instructions added while the user was away.
  opts.confirmBrowser = async () => {
    await unlockTestInstructions(folder);
    await fs.appendFile(file, "\n## A private local note\n");
    throw Object.assign(new Error("cancelled"), { code: "DESKTOP_BROWSER_CONFIRMATION_UNCONFIRMED" });
  };
  const result = await connect(folder);
  assert.equal(result.stage, "browser_pending");
  assert.equal(result.folderRegistered, true);
  assert.ok(result.instructionReview);
  assert.deepEqual(result.instructionReview, (await prepareTrelioFolderDiagnostic({ folderPath: folder }, "codex")).instructionReview);
  assert.doesNotMatch(JSON.stringify(result), /Local picker choice|A private local note/u);
  opts.confirmBrowser = async () => ({ connected: true });
  const retry = await connect("saved");
  assert.equal(retry.stage, "ready");
  assert.ok(retry.instructionReview);
  assert.equal(f.puts, 1);
});

test("Windows setup reconciles a lost create reply by exact root, never by name or success code", async t => {
  const { f, projects, opts, connect } = await chatFixture(t);
  opts.platform = "win32";
  const folder = path.join(f.root, "Documents", "Fippo", f.company.slug);
  projects.push({ projectId: "wrong", name: f.company.slug, folderPaths: [f.root] });
  let creates = 0;
  opts.createProject = async chosen => {
    assert.equal(chosen, folder);
    creates++;
    projects.push({ projectId: "right", folderPaths: [chosen] });
    return null;
  };
  assert.equal((await connect("default")).projectVerified, true);
  assert.equal((await connect("saved")).stage, "ready");
  assert.equal(creates, 1);
  assert.equal(f.puts, 1);
});

test("unavailable project list or unverified creation cannot complete Windows setup", async t => {
  const { f, opts, connect } = await chatFixture(t);
  opts.platform = "win32";
  opts.listProjectFolders = async () => null;
  const unavailable = await connect("default");
  assert.equal(unavailable.code, "CODEX_CONNECTION_PROJECT_LIST_UNAVAILABLE");
  assert.match(unavailable.nextAction, /folder=saved/u);
  opts.listProjectFolders = async () => [];
  opts.createProject = async () => ({ projectId: "missing" });
  assert.equal((await connect("saved")).stage, "project_pending");
  assert.equal(f.puts, 0);
});

test("a foreign binding written during project creation survives the second plan", async t => {
  const { f, opts, projects, connect } = await chatFixture(t);
  opts.platform = "win32";
  const folder = path.join(f.root, "Documents", "Fippo", f.company.slug);
  const file = path.join(folder, "AGENTS.md");
  const foreign = canonical.replaceAll("company-a", "company-b");
  opts.createProject = async chosen => {
    await fs.writeFile(file, foreign);
    projects.push({ projectId: "new", folderPaths: [chosen] });
  };
  assert.equal((await connect("default")).code, "CODEX_CONNECTION_BINDING_CONFLICT");
  assert.equal(await fs.readFile(file, "utf8"), foreign);
  assert.equal(f.puts, 0);
});

test("a successful browser link still requires a live Chrome check after optional recovery", async t => {
  const { f, opts, projects, connect } = await chatFixture(t);
  const folder = path.join(f.root, "Fippo", f.company.slug);
  projects.push({ projectId: "one", folderPaths: [folder] });
  opts.chromeFilesystem = { lstat: async () => { throw new Error("private path"); } };
  const result = await connect("default", { chrome: true });
  assert.equal(result.stage, "chrome_pending");
  assert.equal(result.chromeStatus, "unavailable");
  assert.equal(result.folderRegistered && result.browserConfirmed && result.projectVerified, true);
  assert.match(result.chromeNext, /live @Chrome/u);
  assert.doesNotMatch(JSON.stringify(result), /private path/u);
  assert.equal(f.puts, 1);
});

test("chat Chrome opt-in uses the store after registration and keeps browser cancellation independent", async t => {
  const { f, projects, opts, connect } = await chatFixture(t);
  const folder = path.join(f.root, "Private folder");
  await fs.mkdir(folder);
  opts.chooseFolder = async () => folder;
  projects.push({ projectId: "one", folderPaths: [folder] });
  const chrome = macChromeRoot(f.root);
  await fs.mkdir(chrome, { recursive: true });
  assert.equal((await connect("pick")).chromeStatus, "skipped");
  assert.deepEqual(await fs.readdir(chrome), []);
  opts.confirmBrowser = async () => {
    const preference = path.join(chrome, "External Extensions", chromeExtensionId + ".json");
    assert.deepEqual(JSON.parse(await fs.readFile(preference, "utf8")), { external_update_url: chromeUpdateUrl });
    throw Object.assign(new Error("cancelled"), { code: "DESKTOP_BROWSER_CONFIRMATION_UNCONFIRMED" });
  };
  const result = await connect("saved", { chrome: true });
  assert.equal(result.chromeStatus, "configured");
  assert.equal(result.stage, "browser_pending");
  assert.equal(result.browserConfirmed, false);
  assert.equal(result.folderRegistered, true);
  assert.match(result.chromeNext, /@Chrome.*chromewebstore.google.com/u);
  assert.ok(!JSON.stringify(result).includes(f.root));
  await fs.mkdir(path.join(chrome, "Default", "Extensions", chromeExtensionId), { recursive: true });
  assert.equal((await connect("saved", { chrome: true })).chromeStatus, "files_present");
  assert.equal(f.puts, 1);
});

test("chat revalidates membership after native selection and reports late loss of project separately", async t => {
  const { f, projects, opts, connect } = await chatFixture(t);
  const folder = path.join(f.root, "Picked");
  await fs.mkdir(folder);
  opts.chooseFolder = async () => { f.memberId = randomUUID(); return folder; };
  assert.equal((await connect("pick")).code, "CODEX_CONNECTION_SCOPE_CHANGED");
  assert.deepEqual(await fs.readdir(folder), []);
  assert.equal(f.puts, 0);
  f.memberId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  opts.codexThreadId = randomUUID();
  opts.readProjectFolder = async () => ({ projectId: "one", folderPath: folder });
  projects.push({ projectId: "one", folderPaths: [folder] });
  opts.confirmBrowser = async () => { projects.length = 0; return { connected: true }; };
  const result = await connect("current", { chrome: true });
  assert.equal(result.stage, "project_pending");
  assert.equal(result.folderRegistered, true);
  assert.equal(result.chromeStatus, "profile_missing");
  assert.equal(result.projectVerified, false);
});

test("Chrome recovery writes only one official Mac preference, preserves conflicts and detects installed files", async t => {
  const home = await chromeFixtureHome(t);
  const chromeRoot = macChromeRoot(home);
  const recovery = () => recoverCodexChromeExtension({ platform: "darwin", home });
  assert.equal(await recovery(), "profile_missing");
  await fs.mkdir(chromeRoot, { recursive: true });

  const destination = path.join(chromeRoot, "External Extensions", `${chromeExtensionId}.json`);
  assert.equal(await recovery(), "configured");
  assert.deepEqual(JSON.parse(await fs.readFile(destination, "utf8")), { external_update_url: chromeUpdateUrl });
  assert.deepEqual(await fs.readdir(path.dirname(destination)), [path.basename(destination)]);
  const saved = await fs.stat(destination);
  assert.equal(await recovery(), "configured");
  assert.equal((await fs.stat(destination)).mtimeMs, saved.mtimeMs);

  const other = '{"external_update_url":"https://other.invalid/example"}\n';
  await fs.writeFile(destination, other);
  assert.equal(await recovery(), "conflict");
  assert.equal(await fs.readFile(destination, "utf8"), other);
  await fs.mkdir(path.join(chromeRoot, "Profile 1", "Extensions", chromeExtensionId), { recursive: true });
  assert.equal(await recovery(), "files_present");
  assert.equal(await fs.readFile(destination, "utf8"), other);
});

test("Mac Chrome preference refuses a redirected target and an entry created concurrently", async t => {
  // Creating symlinks on Windows requires a separate developer/admin setting.
  if (process.platform === "win32") return t.skip("macOS symlink fixture");
  const home = await chromeFixtureHome(t);
  const directory = path.join(macChromeRoot(home), "External Extensions");
  const destination = path.join(directory, `${chromeExtensionId}.json`);
  const other = path.join(home, "other");
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(other, "unrelated");
  await fs.symlink(other, destination);
  const recover = filesystem => recoverCodexChromeExtension({ platform: "darwin", home, filesystem });
  assert.equal(await recover(fs), "conflict");
  assert.equal(await fs.readFile(other, "utf8"), "unrelated");
  await fs.unlink(destination);

  const race = { ...fs, link: async (from, to) => {
    await fs.writeFile(to, "concurrent value");
    return fs.link(from, to);
  } };
  assert.equal(await recover(race), "conflict");
  assert.equal(await fs.readFile(destination, "utf8"), "concurrent value");
  assert.deepEqual(await fs.readdir(directory), [path.basename(destination)]);
});

test("Windows Chrome recovery uses the fixed current-user update URL and reuses a machine preference", async () => {
  const existing = { isDirectory: () => true };
  const filesystem = { lstat: async () => existing, realpath: async file => file, opendir: async () => [] };
  const environment = { SystemRoot: "C:\\Windows", LOCALAPPDATA: "C:\\Users\\Fixture\\AppData\\Local" };
  const missing = () => Object.assign(Error("absent"), { code: 1 });
  let machine, user, added = 0;
  let addRace = false;
  const run = async (executable, args, options) => {
    assert.equal(executable, "C:\\Windows\\System32\\reg.exe");
    assert.equal(options.shell, false);
    assert.ok(args[1].endsWith(`\\Software\\Google\\Chrome\\Extensions\\${chromeExtensionId}`));
    if (args[0] === "query") {
      const isMachine = args[1].startsWith("HKLM\\");
      assert.deepEqual(args.slice(2), isMachine ? ["/reg:32"] : []);
      const value = isMachine ? machine : user;
      if (!value) throw missing();
      return { stdout: `\r\n    update_url    REG_SZ    ${value}\r\n` };
    }
    assert.equal(args[0], "add");
    assert.ok(args[1].startsWith("HKCU\\"));
    assert.deepEqual(args.slice(2), ["/v", "update_url", "/t", "REG_SZ", "/d", chromeUpdateUrl]);
    added++;
    if (addRace) { user = "https://other.invalid"; throw missing(); }
    user = chromeUpdateUrl;
  };
  const recovery = () => recoverCodexChromeExtension({ platform: "win32", filesystem, environment, run });
  machine = "https://other.invalid";
  assert.equal(await recovery(), "conflict");
  machine = chromeUpdateUrl;
  assert.equal(await recovery(), "configured");
  assert.equal(added, 0);
  machine = undefined;
  assert.equal(await recovery(), "configured");
  assert.equal(await recovery(), "configured");
  assert.equal(added, 1);
  user = undefined;
  addRace = true;
  assert.equal(await recovery(), "conflict");
  assert.equal(user, "https://other.invalid");
});

test("wizard App handles real host RPC, disables duplicate actions and renders verified/error results", async t => {
  const fixture = await wizardFixture(t);
  const listeners = {}, messages = [], elements = new Map();
  for (const id of ["title", "company", "setup", "done", "name", "path", "done-path", "display-name", "folder-path", "create", "status", "settings", "modify", "pick", "connect", "main", "browser-actions", "confirm-browser", "browser-help", "choose-target", "choose-help", "selected-folder", "project-list", "choose-folder", "project-picker", "projects", "use-project", "connect-help", "chrome-choice", "recover-chrome-with-setup", "chrome-recovery", "recover-chrome", "chrome-status"]) {
    elements.set(id, { hidden: id === "settings", value: "", checked: false, textContent: "", disabled: false,
      setAttribute() {}, focus() {}, reportValidity: () => true });
  }
  const parent = { postMessage: value => messages.push(value) };
  const window = { parent, addEventListener: (name, callback) => { listeners[name] = callback; } };
  const document = { getElementById: id => elements.get(id), documentElement: { scrollHeight: 700 },
    querySelector: () => elements.get("main"), querySelectorAll: () => [...elements.values()] };
  let show;
  const IntersectionObserver = class {
    constructor(callback) { show = callback; }
    observe(target) { assert.equal(target, elements.get("setup")); }
    disconnect() {}
  };
  const context = vm.createContext({ window, document, Map, Error, setTimeout, clearTimeout, IntersectionObserver });
  const html = codexConnectionAppResource().text;
  assert.match(html, /id="browser-actions"><button[^>]*id="confirm-browser"[^>]*>Привязать к браузеру<\/button><\/div>/u);
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/u)[1], context);
  const receive = data => listeners.message({ source: parent, data });
  receive({ jsonrpc: "2.0", id: messages[0].id, result: { hostCapabilities: { openLinks: {} } } });
  await new Promise(resolve => setImmediate(resolve));
  const codexThreadId = randomUUID();
  const opened = await fixture.open({ trackPresentation: true, platform: "darwin",
    codexThreadId, readProjectFolder: async () => null });
  const checkReceipt = async (args = {}) => {
    const response = await handleLocalMcpMessage({
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "check_codex_connection_presentation", arguments: args, _meta: { threadId: codexThreadId } },
    }, { origin: fixture.origin, clientInfo: { name: "codex-mcp-client" }, codexMcpRuntime: true });
    assert.equal(response.result._meta, undefined);
    return response.result.structuredContent ?? JSON.parse(response.result.content[0].text);
  };
  receive({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: opened });
  assert.equal(elements.get("setup").hidden, false);
  assert.equal(elements.get("connect").hidden, true);
  assert.equal(elements.get("chrome-recovery").hidden, false);
  assert.equal(elements.get("done").hidden, true, "The manual Chrome action is inside the verified screen");
  show([{ isIntersecting: true, intersectionRect: { width: 0, height: 120 } }]);
  assert.equal(messages.some(message => message.method === "tools/call"), false, "Hidden or zero-width controls cannot acknowledge");
  show([{ isIntersecting: true, intersectionRect: { width: 200, height: 120 } }]);
  const presentation = messages.filter(message => message.method === "tools/call").at(-1);
  assert.equal(presentation.params.arguments.action, "presented", "Visible controls acknowledge the opener to the local runtime");
  const prompted = await handleCodexConnectionAction(fixture.origin, structuredClone(presentation.params.arguments), { bridge: fixture.bridge });
  receive({ jsonrpc: "2.0", id: presentation.id, result: prompted });
  const earlyRecovery = await handleCodexConnectionAction(fixture.origin, {
    capabilityToken: opened._meta["trelio/codexConnection"].capabilityToken, action: "chrome",
  }, { bridge: fixture.bridge });
  assert.equal(earlyRecovery.structuredContent.code, "CODEX_CONNECTION_REGISTRATION_UNCONFIRMED");
  const existing = path.join(fixture.root, "existing-git-folder");
  await fs.mkdir(existing);
  const git = (...args) => execFileAsync("git", args, { cwd: existing, encoding: "utf8" });
  await git("init", "--quiet");
  // Keep a real orphan tree and an ordinary file at the selected root. The
  // wizard should keep this directory and repair its ignore rule in place.
  const retainedNote = path.join(existing, "retained-note.txt");
  const noteBytes = "Synthetic original folder contents\n";
  const index = path.join(existing, ".git", "wizard-fixture-index");
  const fixtureGit = (...args) => execFileAsync("git", args, { cwd: existing, encoding: "utf8",
    env: { ...process.env, GIT_INDEX_FILE: index } });
  await fs.writeFile(retainedNote, noteBytes);
  await fs.writeFile(path.join(existing, "AGENTS.md"), "# Private wizard rule\n");
  await fixtureGit("add", "--", "retained-note.txt");
  const { stdout } = await fixtureGit("write-tree");
  await fs.rm(index);
  const treeId = stdout.trim();
  elements.get("choose-folder").onclick();
  elements.get("folder-path").value = existing;
  elements.get("display-name").value = "App fixture"; elements.get("create").checked = true;
  assert.equal(elements.get("chrome-choice").hidden, false);
  elements.get("recover-chrome-with-setup").checked = true;
  const clicked = elements.get("connect").onclick();
  await elements.get("connect").onclick();
  const calls = messages.filter(message => message.method === "tools/call" && message.params.arguments.action !== "presented");
  assert.equal(calls.length, 1);
  assert.equal(elements.get("connect").disabled, true);
  const [connect] = calls;
  const submitted = await handleCodexConnectionAction(fixture.origin, structuredClone(connect.params.arguments), { bridge: fixture.bridge,
    listProjectFolders: async () => [{ projectId: "existing", folderPaths: [existing] }] });
  const { instructionReview } = submitted.structuredContent;
  assert.ok(instructionReview);
  assert.doesNotMatch(JSON.stringify(instructionReview), /Private wizard rule|existing-git-folder/u);
  receive({ jsonrpc: "2.0", id: connect.id, result: submitted });
  assert.match(await fs.readFile(path.join(existing, "AGENTS.md"), "utf8"), /trelio-agent-workspaces:start/u);
  assert.match(await fs.readFile(path.join(existing, ".gitignore"), "utf8"), /^\/workspaces\/$/mu);
  assert.equal(await fs.readFile(retainedNote, "utf8"), noteBytes);
  assert.equal((await git("cat-file", "-t", treeId)).stdout.trim(), "tree");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(elements.get("done").hidden, false);
  const chromeRequest = messages.filter(message => message.method === "tools/call").at(-1);
  assert.equal(chromeRequest.params.arguments.action, "chrome");
  await fs.mkdir(macChromeRoot(fixture.root), { recursive: true });
  const chromeResult = await handleCodexConnectionAction(fixture.origin, structuredClone(chromeRequest.params.arguments), {
    bridge: fixture.bridge, platform: "darwin", chromeHome: fixture.root,
  });
  receive({ jsonrpc: "2.0", id: chromeRequest.id, result: chromeResult });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(elements.get("chrome-status").textContent, /Настройка сохранена/u);
  assert.match(elements.get("status").textContent, /Проверяем привязку/u);
  assert.equal(fixture.puts, 1);
  assert.equal(elements.get("browser-actions").hidden, false);
  assert.equal(elements.get("confirm-browser").disabled, true);
  const bindRequest = messages.filter(message => message.method === "tools/call").at(-1);
  assert.equal(bindRequest.params.arguments.action, "confirm_browser");
  assert.notEqual(bindRequest.id, connect.id);
  await elements.get("confirm-browser").onclick();
  assert.equal(messages.filter(message => message.method === "tools/call").at(-1).id, bindRequest.id,
    "The pending browser exchange prevents a duplicate confirmation");
  const expired = await handleCodexConnectionAction(fixture.origin, structuredClone(bindRequest.params.arguments), {
    bridge: fixture.bridge, confirmBrowser: async (_origin, input) => {
      assert.equal(input.reuseBrowser, true);
      throw Object.assign(new Error("timeout"), { code: "DESKTOP_BROWSER_CONFIRMATION_UNCONFIRMED" });
    },
  });
  receive({ jsonrpc: "2.0", id: bindRequest.id, result: expired }); await clicked;
  assert.equal(elements.get("done").hidden, false);
  assert.match(elements.get("status").textContent, /Привязка не завершена/u);
  assert.equal(elements.get("browser-actions").hidden, false);
  assert.equal(elements.get("confirm-browser").disabled, false);
  assert.doesNotMatch(elements.get("browser-help").textContent, /Привязка подтверждена/u);
  assert.deepEqual(await checkReceipt(), {
    presentation: "presented", folderSelected: true, folderRegistered: true, browserConfirmed: false, instructionReview,
  });

  const retryBinding = elements.get("confirm-browser").onclick();
  const retry = messages.filter(message => message.method === "tools/call").at(-1);
  assert.equal(retry.params.arguments.action, "confirm_browser");
  assert.notEqual(retry.id, bindRequest.id);
  const bound = await handleCodexConnectionAction(fixture.origin, structuredClone(retry.params.arguments), {
    bridge: fixture.bridge,
    confirmBrowser: async (_origin, input) => {
      assert.equal(input.provider, "codex");
      assert.equal(input.reuseBrowser, true);
    },
  });
  receive({ jsonrpc: "2.0", id: retry.id, result: bound }); await retryBinding;
  assert.equal(elements.get("done").hidden, false);
  assert.equal(elements.get("browser-actions").hidden, true);
  assert.match(elements.get("browser-help").textContent, /Привязка подтверждена/u);
  // Reproduce the follow-up after the user finished in the App. A mistyped
  // check ID can fail, yet the same chat can read the finished receipt.
  const { checkId } = opened.structuredContent.presentationCheck.arguments;
  assert.equal((await checkReceipt({ checkId: checkId.slice(0, -1) })).code, "CODEX_CONNECTION_PRESENTATION_UNAVAILABLE");
  assert.deepEqual(await checkReceipt(), {
    presentation: "presented", folderSelected: true, folderRegistered: true, browserConfirmed: true, instructionReview,
  });
  assert.equal(fixture.puts, 1, "Browser retry never repeats folder registration");

  const retryChrome = elements.get("recover-chrome").onclick();
  const failedRequest = messages.filter(message => message.method === "tools/call").at(-1);
  assert.equal(failedRequest.params.arguments.action, "chrome");
  const failed = await handleCodexConnectionAction(fixture.origin, structuredClone(failedRequest.params.arguments), {
    bridge: fixture.bridge, platform: "darwin",
    chromeFilesystem: { lstat: async () => { throw Error("non-public Chrome path"); } },
  });
  assert.doesNotMatch(JSON.stringify(failed), /non-public Chrome path/u);
  receive({ jsonrpc: "2.0", id: failedRequest.id, result: failed }); await retryChrome;
  assert.equal(elements.get("done").hidden, false, "Optional Chrome failure does not invalidate Trelio");
  assert.match(elements.get("chrome-status").textContent, /Не удалось сохранить/u);
  assert.equal(fixture.puts, 1);
});


test("native picker child receives EOF without input and refuses partial early-exit output", async () => {
  const options = { timeout: 60_000, maxBuffer: 16384, shell: false };
  const result = await runCodexFolderPickerProcess(process.execPath,
    ["-e", "process.stdin.resume();process.stdin.on('end',()=>process.stdout.write('EOF'))"], options);
  assert.equal(result.stdout, "EOF");
  await assert.rejects(runCodexFolderPickerProcess(process.execPath,
    ["-e", "process.stdout.write('partial');process.exitCode=7"], options), error => error.code === 7);
  await assert.rejects(runCodexFolderPickerProcess(process.execPath,
    ["-e", "process.stdout.write('x'.repeat(20000))"], options), /OUTPUT_LIMIT/u);
});

test("Harness navigation resolves the requested folder and exact saved session through the local catalogue", async () => {
  const origin = "https://trelio.ru";
  const token = "twb_test-fixture";
  const sessionId = "10000000-0000-4000-8000-000000000001";
  const workspace = name => ({
    workspaceId: `workspace-${name}`, directory: `/Users/test/${name}`, sessionIds: [],
  });
  const first = workspace("A"), second = workspace("B");
  second.sessionIds.push(`session-${sessionId}`);
  const folder = directory => ({ state: "bound", folderPath: directory, company: { slug: "fixture" } });
  let action;
  let canOpenFolder = true;
  let polls = 0;
  const verifiedForBrowser = [];
  const bridge = {
    readExistingBridgeSessionToken: async () => token,
    request: async (_origin, _token, endpoint) => {
      assert.equal(endpoint, "/api/agent-workspaces/deepseek-desktop/next");
      polls += 1;
      return Response.json({ action });
    },
  };
  const navigation = createDeepseekDesktopNavigation({ origin, bridge,
    inspect: async directory => canOpenFolder ? folder(directory) : null,
    register: async ({ folder, readBack }) => {
      if (readBack !== false) verifiedForBrowser.push(folder.folderPath);
      return { registered: true, verified: readBack !== false, id: codexLaunchFolderId(token, origin, folder, "deepseek") };
    },
    confirm: async (_origin, input, { prepareFolder }) => {
      assert.equal(input.provider, "deepseek");
      await prepareFolder({ bridge, token });
      return { connected: true };
    },
  });
  const next = (site = "same-origin") => navigation.route.fetch(new Request(`https://host${navigation.route.path}`, {
    method: "POST", headers: { "x-trelio-desktop-navigation": "1", "sec-fetch-site": site },
    body: JSON.stringify([first, second]),
  }));
  assert.equal((await next("cross-site")).status, 403);
  assert.equal(polls, 0);
  action = { kind: "start", folderId: codexLaunchFolderId(token, origin, folder(second.directory), "deepseek"),
    taskPath: "/fixture/general/tasks/23/" };
  assert.deepEqual((await (await next()).json()).action, { kind: "start", workspaceId: second.workspaceId,
    prompt: "Fippo Agent Workspaces https://fippo.to/fixture/general/tasks/23/ \u2060\n\n\u2060" });
  canOpenFolder = false;
  assert.deepEqual(await (await next()).json(), { action: null }, "A stale registered folder cannot be opened");
  action = { kind: "resume", sessionId: `session-${sessionId}` };
  assert.deepEqual((await (await next()).json()).action, action);
  assert.equal(navigation.hasSession(action.sessionId), true);
  action = { kind: "resume", sessionId: "session-10000000-0000-4000-8000-000000000002" };
  assert.deepEqual(await (await next()).json(), { action: null }, "A foreign session cannot be opened or observed");
  assert.equal(navigation.hasSession(action.sessionId), false);
  await assert.rejects(navigation.confirmBrowser("fixture", `session-${sessionId}`), /DESKTOP_BROWSER_FOLDER_UNAVAILABLE/u);
  canOpenFolder = true;
  await assert.rejects(navigation.confirmBrowser("different-company", `session-${sessionId}`), /DESKTOP_BROWSER_FOLDER_UNAVAILABLE/u);
  await assert.rejects(navigation.confirmBrowser("fixture", action.sessionId), /DESKTOP_BROWSER_FOLDER_UNAVAILABLE/u);
  assert.deepEqual(verifiedForBrowser, []);
  assert.deepEqual(await navigation.confirmBrowser("fixture", `session-${sessionId}`), { connected: true });
  assert.deepEqual(verifiedForBrowser, [second.directory], "Confirmation rechecks only the current native folder");
});
