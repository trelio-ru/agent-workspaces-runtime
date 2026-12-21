import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID, sign, webcrypto } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer, request as requestHttp } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { applyTrelioFolderOnboarding, prepareTrelioFolderOnboarding } from "../host-runtime/scripts/trelio-folder-onboarding.mjs";
import { ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT } from "../host-runtime/scripts/trelio-skill-accounts.mjs";

const TEST_AGENT_RULES_MARKDOWN = "# Platform rules\n\nUse exact typed actions.\n";
const TEST_AGENT_RULES_SHA256 = createHash("sha256")
  .update(TEST_AGENT_RULES_MARKDOWN, "utf8")
  .digest("hex");
const TEST_AGENT_RULES_REVISION_ID = "10000000-0000-4000-8000-000000000001";

// Every current bridge handshake carries the immutable platform rules snapshot.
// Tests use one shared fixture so a missing handshake cannot accidentally model
// a backend generation that the v3 runtime no longer supports.
const buildTestBridgeCompatibility = (request) => {
  const rulesAreCurrent = (
    request.headers["x-trelio-agent-rules-sha256"] === TEST_AGENT_RULES_SHA256
  );
  return {
    supported: true,
    minimumVersion: PLUGIN_VERSION,
    agentRules: {
      status: rulesAreCurrent ? "current" : "update_required",
      revisionId: TEST_AGENT_RULES_REVISION_ID,
      version: 1,
      sha256: TEST_AGENT_RULES_SHA256,
      ...(rulesAreCurrent ? {} : { rulesMarkdown: TEST_AGENT_RULES_MARKDOWN }),
    },
  };
};

const respondToPlainTestBridgeRouting = (request, response) => {
  if (
    request.method !== "GET"
    || !request.url?.startsWith("/api/agent-workspaces/bridge-routing?")
  ) {
    return false;
  }

  const requestUrl = new URL(request.url, "http://loopback");
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({
    schemaVersion: 1,
    company: {
      id: testCompany.id,
      slug: requestUrl.searchParams.get("companySlug") || testCompany.slug,
    },
    encryptionState: "plain",
  }));
  return true;
};

import {
  AGENT_SKILL_LARGE_PACKAGE_HOST_MINIMUM_VERSION,
  AGENT_SKILL_BROWSER_SESSION_DEFAULT_LEASE_MS,
  AGENT_SKILL_BROWSER_SESSION_MAX_LEASE_MS,
  AGENT_SKILL_LEGACY_MAX_PACKAGE_BYTES,
  AGENT_SKILL_MAX_DECODED_FILE_BYTES,
  AGENT_SKILL_MAX_ENCRYPTED_PACKAGE_BYTES,
  AGENT_SKILL_MAX_FILE_COUNT,
  AGENT_SKILL_MAX_PACKAGE_BYTES,
  AGENT_SKILL_RUNTIME_HOST_MINIMUM_VERSION,
  AGENT_WORKSPACE_DEFAULT_WORKLOG_MARKDOWN,
  AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN,
  AGENT_WORKSPACE_RUNTIME_CLAUDE_MARKDOWN,
  AGENT_WORKSPACE_WORKLOG_FORMAT_MARKDOWN,
  HOST_RUNTIME_VERSION,
  PLUGIN_VERSION,
  COMPANY_STORAGE_BALANCE_REQUIRED_CODE,
  LEGACY_WORKSPACE_CONTEXT_FILE_NAME,
  WORKING_FOLDER_WORKSPACES_DIRECTORY_NAME,
  WORKSPACE_CONTEXT_FILE_NAME,
  BridgePluginUpgradeRequiredError,
  BridgeTransportError,
  BrowserOpenError,
  AgentSkillDeviceConsentDeclinedError,
  TrelioApiError,
  WINDOWS_PRIVATE_ACL_SCRIPT,
  assertEncryptedCandidateSafe,
  readEncryptedWorkspaceContextWarning,
  assertMaterializedWorkspaceFileTypes,
  assertPristineIncompleteWorkspaceRoots,
  applyAgentRulesHandshake,
  buildAgentWorkspaceRuntimeAgentsMarkdown,
  buildCompanyE2eeAgentSecretWrite,
  buildCompleteAgentSecretValues,
  buildEncryptedDerivedArtifactsDigest,
  buildAgentSkillPackage,
  buildAgentSkillRuntimePath,
  buildAgentSkillRuntimeEnvironment,
  buildIsolatedPythonRuntimeArguments,
  resolveTrustedPythonInvocation,
  sanitizeAgentSkillInheritedEnvironment,
  buildWindowsPrivateAclPowerShellInvocation,
  canOmitAgentWorkspaceHandoffFiles,
  buildRunContextSpecifications,
  buildBridgeRequestHeaders,
  buildWindowsBridgeDpapiInvocation,
  collectAgentSkillDeviceConsentThroughLoopback,
  collectCompanyEncryptionKeyThroughLoopback,
  waitForCompanyDeviceSelfEnrollment,
  hardenWindowsPrivatePath,
  resolveWindowsPowerShellExecutable,
  getGitStatus,
  runGit as runWorkspaceGit,
  hydrateAgentCompanyEncryptedJson,
  hydrateEncryptedAgentSkillRuntimeResolution,
  inspectWorkspaceFile,
  isCodexPluginAutoUpdateEnvironment,
  isProtectedWorkspaceControlPath,
  isStableVersionAtLeast,
  isTransientCodexMarketplaceUpdateError,
  materializeRuntimeControlFiles,
  normalizeLegacyWorkspaceScaffold,
  resolveWorkspaceContextFileName,
  recoverBridgeHostRuntimeUpgrade,
  ensureAutomaticRunWorklog,
  verifyRetainedAssistantHandoff,
  findTrelioWorkingFolderRoot,
  formatBridgeCommandError,
  ensureBridgeCompatibility,
  readDesktopComputerGroupKey,
  readDesktopComputerName,
  normalizeAgentSkillPackagePath,
  normalizeAgentSkillBrowserSession,
  normalizeAgentSkillDeviceConsentChallenge,
  normalizeResolvedSkillRuntimeArtifact,
  resolveMacosBridgeKeychainHelper,
  openCompanyE2eeAgentSecretCheckout,
  openBrowser,
  parseAndValidateAgentSkillPackage,
  parseAgentSecretSetInput,
  parseWorkspaceObjectPointer,
  protectWindowsBridgeSessionToken,
  recoverBridgePluginUpgrade,
  restoreRetainedCodexPluginInstallations,
  retainLoadedCodexPluginInstallation,
  readBoundedResponseBuffer,
  readPrivateJsonFile,
  reconcileMaterializedContextDirectories,
  request,
  renderAgentSkillDeviceConsentPage,
  renderCompanyEncryptionKeyPage,
  runCompanyEncryptionSelfTest,
  resolveAgentSkillRuntimeWithDeviceConsent,
  resolveBridgeDataPlaneRoutingResponse,
  resolveCompanyEncryptionRequestOrigin,
  resolveEncryptedDataPlaneOrigin,
  resolveReusableEncryptedDraftRevision,
  shouldFallbackFromEncryptedDraftPromotion,
  shouldUploadEncryptedDerivedArtifactPayloads,
  resolveWorkspaceBridgeConfigDirectory,
  retainCurrentContextObjects,
  updateCodexPluginMarketplace,
  readCodexPluginUpdateInventory,
  readAssistantPluginPublishedRef,
  readAssistantPluginLatestVersion,
  inspectAssistantHookComponent,
  verifyAssistantHookComponentIntegrity,
  installAssistantHookComponent,
  unprotectWindowsBridgeSessionToken,
  validateHandoffTaskOutcome,
  validateEncryptedAgentWorkspaceDerivedArtifacts,
  withEncryptedWorkspaceBrowserProjection,
  withEncryptedWorkspaceTransport,
  writePrivateJsonFile,
} from "../host-runtime/scripts/trelio-workspace.mjs";
import { saveRuntimeChatBinding, saveNativeCodexBridge, withNativeCodexBridge } from "../host-runtime/scripts/trelio-runtime-chat-binding.mjs";
import {
  parseWorkspaceDraftRecoveryRequiredError,
  parseWorkspaceLayoutMigrationBlockedError,
  parseWorkspaceLocalRecoveryRequiredError,
  parseWorkspaceMergeError,
} from "../host-runtime/scripts/trelio-workspace-directory.mjs";
import {
  COMPANY_ENCRYPTION_SUITE,
  createAgentEncryptionDevice,
  decryptFileFromCompanyContainer,
  encryptCompanyPayload,
  hpkeSeal,
  wrapAndRememberAgentEncryptionDevice,
} from "../host-runtime/scripts/trelio-company-encryption.mjs";
import { handleTrelioWorkspaceActionOperation, selectEncryptedProposalFilesFromManifest } from "../host-runtime/scripts/trelio-local-context.mjs";
import {
  buildSecretBrowserArguments,
  controlSecretBrowserViaDevTools,
  createSecretBrowserControllerExpression,
  normalizeSecretBrowserFieldSelector,
  normalizeSecretBrowserTarget,
  resolveTrustedSecretBrowserExecutable,
  runSecretBrowserFill,
  SecretBrowserFillError,
} from "../host-runtime/scripts/trelio-secret-browser.mjs";
import { pluginDirectory, pluginRepositoryRoot } from "./test-layout.mjs";
import { RUNTIME_CI_SUITES } from "../scripts/runtime-ci-plan.mjs";

const execFileAsync = promisify(execFile);
const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const bridgePath = path.resolve(testDirectory, "../host-runtime/scripts/trelio-workspace.mjs");
const runId = "11111111-1111-4111-8111-111111111111";
const companyWorkspaceId = "22222222-2222-4222-8222-222222222222";
const relatedWorkspaceId = "33333333-3333-4333-8333-333333333333";
const testCompany = {
  id: "99999999-9999-4999-8999-999999999999",
  slug: "bridge-test-company",
  name: "Bridge test company",
};
const testRunAuthor = {
  memberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  displayName: "Владислав Тестов",
  username: "vladislav-test",
};
const companyHead = "a".repeat(40);
const relatedHead = "b".repeat(40);

test("working-folder binding lookup walks ancestors and rejects lookalike instruction files", async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-working-folder-"));
  const workingFolderDirectory = path.join(temporaryDirectory, "company");
  const nestedDirectory = path.join(workingFolderDirectory, "nested", "shell");
  const instructionsPath = path.join(workingFolderDirectory, "AGENTS.md");

  try {
    await mkdir(nestedDirectory, { recursive: true });
    await writeFile(
      instructionsPath,
      [
        "<!-- trelio-agent-workspaces:start -->",
        "## Trelio",
        "Папка привязана к компании «Bridge test company» (`bridge-test-company`). Это контекст работы, а не привязка Git-репозитория.",
        "<!-- trelio-agent-workspaces:end -->",
        "",
      ].join("\n"),
      "utf8",
    );
    assert.equal(
      await realpath(await findTrelioWorkingFolderRoot(nestedDirectory)),
      await realpath(workingFolderDirectory),
    );
    assert.equal(WORKING_FOLDER_WORKSPACES_DIRECTORY_NAME, "workspaces");

    const overridePath = path.join(workingFolderDirectory, "AGENTS.override.md");
    await writeFile(overridePath, "# Personal instruction without a Trelio binding\n");
    assert.equal(await findTrelioWorkingFolderRoot(nestedDirectory), null,
      "an active override hides the otherwise valid base binding");
    await rm(overridePath);

    await writeFile(
      instructionsPath,
      "<!-- trelio-agent-workspaces:start -->\n## Контекст Trelio\nЭта рабочая папка связана с компанией Trelio «Bridge test company» (`bridge-test-company`).\n<!-- trelio-agent-workspaces:end -->\n",
      "utf8",
    );
    assert.equal(
      await realpath(await findTrelioWorkingFolderRoot(nestedDirectory)),
      await realpath(workingFolderDirectory),
      "an already-onboarded folder with the legacy managed heading stays bound",
    );

    await writeFile(
      instructionsPath,
      [
        "<!-- trelio-agent-workspaces:start -->",
        "Это только похожий фрагмент документации без managed-заголовка.",
        "<!-- trelio-agent-workspaces:end -->",
        "",
      ].join("\n"),
      "utf8",
    );
    await assert.rejects(findTrelioWorkingFolderRoot(nestedDirectory),
      { code: "TRELIO_FOLDER_ONBOARDING_BINDING_AMBIGUOUS" });

    if (process.platform !== "win32") {
      const linkedInstructionsPath = path.join(temporaryDirectory, "linked-agents.md");
      await writeFile(
        linkedInstructionsPath,
        "<!-- trelio-agent-workspaces:start -->\n## Trelio\nПапка привязана к компании «Bridge test company» (`bridge-test-company`). Это контекст работы, а не привязка Git-репозитория.\n<!-- trelio-agent-workspaces:end -->\n",
        "utf8",
      );
      await rm(instructionsPath);
      await symlink(linkedInstructionsPath, instructionsPath);
      assert.equal(
        await findTrelioWorkingFolderRoot(nestedDirectory),
        null,
        "a symlinked instruction file cannot select the materialization root",
      );
      await rm(instructionsPath);
    }

    await writeFile(
      instructionsPath,
      `${"x".repeat(256 * 1024)}\n<!-- trelio-agent-workspaces:start -->\n## Trelio\n`
        + "Папка привязана к компании «Bridge test company» (`bridge-test-company`). Это контекст работы, а не привязка Git-репозитория.\n<!-- trelio-agent-workspaces:end -->\n",
      "utf8",
    );
    assert.equal(
      await findTrelioWorkingFolderRoot(nestedDirectory),
      null,
      "an oversized instruction file cannot select a plaintext materialization root",
    );
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("encrypted data-plane routing is exact and never moves plain companies", () => {
  const company = {
    id: "99999999-9999-4999-8999-999999999999",
    slug: "bridge-test-company",
  };
  const encrypted = resolveBridgeDataPlaneRoutingResponse({
    origin: "https://trelio.ru",
    companySlug: company.slug,
    routing: {
      schemaVersion: 1,
      company,
      encryptionState: "encrypted",
      encryptedDataPlaneOrigin: "https://e2ee.trelio.ru",
    },
  });
  assert.equal(encrypted.requestOrigin, "https://e2ee.trelio.ru");
  assert.equal(resolveCompanyEncryptionRequestOrigin("https://trelio.ru", {
    metadata: { dataPlaneOrigin: encrypted.requestOrigin },
  }), "https://e2ee.trelio.ru");

  const plain = resolveBridgeDataPlaneRoutingResponse({
    origin: "https://trelio.ru/",
    companySlug: company.slug,
    routing: {
      schemaVersion: 1,
      company,
      encryptionState: "plain",
    },
  });
  assert.equal(plain.requestOrigin, "https://trelio.ru");

  assert.throws(
    () => resolveBridgeDataPlaneRoutingResponse({
      origin: "https://trelio.ru",
      companySlug: company.slug,
      routing: {
        schemaVersion: 1,
        company,
        encryptionState: "plain",
        encryptedDataPlaneOrigin: "https://e2ee.trelio.ru",
      },
    }),
    /некорректный маршрут/u,
  );
  assert.throws(
    () => resolveEncryptedDataPlaneOrigin("https://trelio.ru", "https://example.com"),
    /неподдерживаемый origin/u,
  );
  assert.throws(
    () => resolveEncryptedDataPlaneOrigin(
      "https://trelio.ru",
      "https://e2ee.trelio.ru/api/agent-workspaces",
    ),
    /небезопасный origin/u,
  );
});

/**
 * Execute the real bridge entrypoint while supplying protected stdin bytes.
 * `execFile` does not have an `input` option, so tests must close the pipe
 * explicitly just like a real producer would.
 */
const execBridgeWithInput = (argumentsList, input, options, nodeArguments = []) => new Promise((resolve, reject) => {
  const child = execFile(
    process.execPath,
    [...nodeArguments, bridgePath, ...argumentsList],
    options,
    (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    },
  );

  child.stdin.end(input);
});

test("run-bound bridge command identifies a read-only inspection without calling Trelio", async () => {
  const inspectionRoot = await mkdtemp(path.join(os.tmpdir(), "trelio-read-only-run-required-"));
  const workspaceDirectory = path.join(inspectionRoot, "workspace");

  try {
    await mkdir(workspaceDirectory);
    await writeFile(
      path.join(inspectionRoot, ".trelio-inspection.json"),
      JSON.stringify({ mode: "read_only_accepted_workspace" }),
      "utf8",
    );
    await assert.rejects(
      execFileAsync(process.execPath, [
        bridgePath,
        "secret",
        "exec",
        "--grant",
        "44444444-4444-4444-8444-444444444444",
        "--",
        process.execPath,
      ], {
        cwd: workspaceDirectory,
        encoding: "utf8",
        timeout: 8_000,
        env: {
          ...process.env,
          TRELIO_WORKSPACE_DISABLE_AUTO_UPDATE: "1",
          TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
        },
      }),
      (error) => {
        const prefix = "Ошибка: ";
        assert.equal(error.stderr.startsWith(prefix), true);
        const payload = JSON.parse(error.stderr.trim().slice(prefix.length));
        assert.equal(payload.code, "TRELIO_WORKSPACE_ACTIVE_RUN_REQUIRED");
        assert.deepEqual(payload.details, {
          requiredAction: "prepare_and_open_workspace_run",
          reasonCode: "READ_ONLY_INSPECTION",
          automaticChangesPerformed: false,
        });
        assert.equal(Object.hasOwn(payload.details, "rootDirectory"), false);
        return true;
      },
    );
  } finally {
    await rm(inspectionRoot, { recursive: true, force: true });
  }
});

/**
 * Read a skill together with its one-level Markdown references.
 *
 * Worker procedures intentionally use progressive disclosure, so regression
 * tests must validate the complete semantic bundle rather than forcing every
 * invariant back into the always-loaded SKILL.md.
 */
const readSkillBundle = async (skillName) => {
  const skillDirectory = path.join(pluginDirectory, "skills", skillName);
  const main = await readFile(path.join(skillDirectory, "SKILL.md"), "utf8");
  const referencesDirectory = path.join(skillDirectory, "references");
  const referenceNames = await readdir(referencesDirectory).catch(() => []);
  const references = await Promise.all(referenceNames
    .filter((name) => name.endsWith(".md"))
    .sort()
    .map((name) => readFile(path.join(referencesDirectory, name), "utf8")));

  return [main, ...references].join("\n\n");
};

const runGit = (workingDirectory, args, options = {}) => execFileAsync(
  "git",
  ["-c", "core.hooksPath=/dev/null", "-c", "init.templateDir=", ...args],
  {
    cwd: workingDirectory,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
    },
    ...options,
  },
);

const readRequestBody = async (request) => {
  const chunks = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return Buffer.concat(chunks);
};

// HOME alone is not a Windows identity/configuration boundary. The portable
// lifecycle fixtures must never read credentials or registries from the hosted
// runner's profile, and must write exactly the path used by the real resolver.
const workspaceFixtureEnvironment = (homeDirectory) => ({
  ...process.env, HOME: homeDirectory, USERPROFILE: homeDirectory,
  LOCALAPPDATA: path.join(homeDirectory, "AppData", "Local"),
  XDG_CONFIG_HOME: path.join(homeDirectory, ".config"),
  CODEX_HOME: path.join(homeDirectory, ".codex"),
  TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
});

const writeTestCredential = async (homeDirectory, origin, environment = null) => {
  const credentialDirectory = environment ? resolveWorkspaceBridgeConfigDirectory({ environment, homeDirectory }) : path.join(
    homeDirectory,
    ".config",
    "trelio",
    "workspace-bridge",
  );
  if (environment) {
    await writePrivateJsonFile(path.join(credentialDirectory, "credentials.json"), {
      [origin]: { accessToken: "integration-token" },
    });
    return;
  }
  await mkdir(credentialDirectory, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") {
    await chmod(credentialDirectory, 0o700);
  }
  await writeFile(
    path.join(credentialDirectory, "credentials.json"),
    `${JSON.stringify({ [origin]: { accessToken: "integration-token" } }, null, 2)}\n`,
    { mode: 0o600 },
  );
};

const createExportBundle = async (temporaryDirectory, files) => {
  const repositoryDirectory = path.join(temporaryDirectory, "repository");
  const bundlePath = path.join(temporaryDirectory, "workspace.bundle");
  await mkdir(repositoryDirectory, { recursive: true });
  await runGit(repositoryDirectory, ["init", "--initial-branch=main"]);
  await runGit(repositoryDirectory, ["config", "user.name", "Trelio Bridge Test"]);
  await runGit(repositoryDirectory, ["config", "user.email", "bridge-test@trelio.local"]);

  for (const [relativePath, contents] of Object.entries(files)) {
    const filePath = path.join(repositoryDirectory, relativePath);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, contents);
  }

  await runGit(repositoryDirectory, ["add", "--all"]);
  await runGit(repositoryDirectory, ["commit", "-m", "Test workspace"]);
  const head = (await runGit(repositoryDirectory, ["rev-parse", "HEAD"])).stdout.trim();
  await runGit(repositoryDirectory, ["update-ref", `refs/trelio/exports/${head}`, head]);
  await runGit(repositoryDirectory, [
    "bundle",
    "create",
    bundlePath,
    `refs/trelio/exports/${head}`,
  ]);

  return { bundle: await readFile(bundlePath), head };
};

const pathExists = async (filePath) => {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
};

test("encrypted project routing slugs become process-only aliases", async () => {
  const companyId = "11111111-1111-4111-8111-111111111111";
  const scopeId = "22222222-2222-4222-8222-222222222222";
  const entityId = "33333333-3333-4333-8333-333333333333";
  const deviceId = "44444444-4444-4444-8444-444444444444";
  const unrelatedEntityId = "55555555-5555-4555-8555-555555555555";
  const scope = await webcrypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const scopePublicEncryptionJwk = await webcrypto.subtle.exportKey("jwk", scope.publicKey);
  const scopePrivateJwk = await webcrypto.subtle.exportKey("jwk", scope.privateKey);
  const encryptedPayload = {
    ...(await encryptCompanyPayload({
      payload: { values: { slug: "readable-project" } },
      scopePublicEncryptionJwk,
      aad: {
        companyId,
        scopeId,
        scopeEpoch: 1,
        entityType: "api.browser_mutation",
        entityId,
        entityRevision: 1,
        purpose: "content",
      },
    })),
    scopeId,
    scopeEpoch: 1,
    entityId,
    entityRevision: 1,
  };
  let resolverRequest = null;
  let serverError = null;
  const server = createServer(async (incoming, outgoing) => {
    try {
      resolverRequest = JSON.parse((await readRequestBody(incoming)).toString("utf8"));
      outgoing.writeHead(200, { "content-type": "application/json" });
      outgoing.end(JSON.stringify({ payloads: [encryptedPayload] }));
    } catch (error) {
      serverError = error;
      outgoing.writeHead(500, { "content-type": "application/json" });
      outgoing.end(JSON.stringify({ message: "test server failed" }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const address = server.address();
    const hydrated = await hydrateAgentCompanyEncryptedJson({
      value: {
        projects: [{
          id: "66666666-6666-4666-8666-666666666666",
          slug: `e-${entityId}`,
          slugAliases: [],
        }],
        // Without slugAliases this is ordinary data, not a routing object.
        unrelated: { slug: `e-${unrelatedEntityId}` },
      },
      origin: `http://127.0.0.1:${address.port}`,
      token: "test-token",
      companyEncryption: {
        runtime: {
          company: { id: companyId, slug: "encrypted-company" },
          device: { id: deviceId },
        },
        scopePrivateEncryptionKey: {
          privateKey: scope.privateKey,
          privateJwk: scopePrivateJwk,
        },
      },
    });

    assert.ifError(serverError);
    assert.deepEqual(resolverRequest.entityIds, [entityId]);
    assert.equal(hydrated.projects[0].slug, `e-${entityId}`);
    assert.deepEqual(hydrated.projects[0].slugAliases, ["readable-project"]);
    assert.equal(hydrated.unrelated.slug, `e-${unrelatedEntityId}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("platform rules handshake reuses a matching hash and verifies updated bytes", async () => {
  const rulesMarkdown = "# Platform rules\n\nLink only human-facing results.\n";
  const sha256 = createHash("sha256").update(rulesMarkdown, "utf8").digest("hex");
  const cached = {
    revisionId: "44444444-4444-4444-8444-444444444444",
    version: 3,
    sha256,
    rulesMarkdown,
  };

  assert.deepEqual(
    await applyAgentRulesHandshake("https://trelio.ru", {
      status: "current",
      revisionId: cached.revisionId,
      version: cached.version,
      sha256,
    }, cached),
    cached,
  );

  let restoredMetadata = null;
  const restored = await applyAgentRulesHandshake("https://trelio.ru", {
    status: "current",
    revisionId: "55555555-5555-4555-8555-555555555555",
    version: 4,
    sha256,
  }, cached, {
    cacheRules: async (_origin, snapshot) => {
      restoredMetadata = snapshot;
      return snapshot;
    },
  });
  assert.equal(restored.version, 4);
  assert.equal(restored.rulesMarkdown, rulesMarkdown);
  assert.equal(restoredMetadata.revisionId, restored.revisionId);

  let saved = null;
  const updated = await applyAgentRulesHandshake("https://trelio.ru", {
    status: "update_required",
    ...cached,
  }, null, {
    cacheRules: async (origin, snapshot) => {
      saved = { origin, snapshot };
      return snapshot;
    },
  });
  assert.equal(updated.sha256, sha256);
  assert.equal(saved.origin, "https://trelio.ru");
  assert.equal(saved.snapshot.rulesMarkdown, rulesMarkdown);

  await assert.rejects(
    applyAgentRulesHandshake("https://trelio.ru", {
      status: "update_required",
      ...cached,
      rulesMarkdown: `${rulesMarkdown}tampered`,
    }, null, {
      cacheRules: async () => {
        throw new Error("tampered rules must not reach cache");
      },
    }),
    /SHA-256/u,
  );
});

test("Codex plugin updater is scoped to an active Codex task and supports opt-out", () => {
  assert.equal(isCodexPluginAutoUpdateEnvironment({
    CODEX_THREAD_ID: "11111111-1111-4111-8111-111111111111",
  }), true);
  assert.equal(isCodexPluginAutoUpdateEnvironment({
    CODEX_THREAD_ID: "11111111-1111-4111-8111-111111111111",
    TRELIO_WORKSPACE_DISABLE_AUTO_UPDATE: "1",
  }), false);
  assert.equal(isCodexPluginAutoUpdateEnvironment({
    CODEX_THREAD_ID: "11111111-1111-4111-8111-111111111111",
    CLAUDE_CODE_ENTRYPOINT: "cli",
  }), false);
  assert.equal(isCodexPluginAutoUpdateEnvironment({}), false);
});

test("every bridge transport request preserves upgrade compatibility for recovery", async () => {
  const server = createServer((_request, response) => {
    response.writeHead(409, { "content-type": "application/json" });
    response.end(JSON.stringify({
      code: "AGENT_WORKSPACE_PLUGIN_UPGRADE_REQUIRED",
      message: "upgrade required",
      packageName: "trelio-ru/agent-workspaces",
      installedVersion: "1.5.10",
      minimumVersion: "1.5.11",
      supported: false,
      update: {
        automaticCodexUpdate: true,
        sameTaskRetryAllowed: true,
      },
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await assert.rejects(
      request(
        `http://127.0.0.1:${address.port}`,
        "bridge-session",
        "/api/agent-workspaces/example",
      ),
      (error) => (
        error instanceof BridgePluginUpgradeRequiredError
        && error.compatibility.minimumVersion === "1.5.11"
        && error.compatibility.update.sameTaskRetryAllowed === true
      ),
    );
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (
      error ? reject(error) : resolve()
    )));
  }
});

test("encrypted Workspace transport fails immediately without sleeping or replaying", async () => {
  for (const failure of [
    new TrelioApiError(503, "upstream"),
    Object.assign(new Error("transport"), { code: "ECONNRESET" }),
    Object.assign(new TypeError("fetch failed"), { cause: { code: "ETIMEDOUT" } }),
  ]) {
    let attempts = 0;
    await assert.rejects(withEncryptedWorkspaceTransport(async () => {
      attempts++;
      throw failure;
    }), error => error === failure);
    assert.equal(attempts, 1);
  }
});

test("storage billing blocker preserves the current Run and gives one exact recovery", () => {
  const error = new TrelioApiError(
    400,
    "raw backend message",
    null,
    COMPANY_STORAGE_BALANCE_REQUIRED_CODE,
    { code: COMPANY_STORAGE_BALANCE_REQUIRED_CODE },
  );
  const finishMessage = formatBridgeCommandError(error, "finish");

  assert.match(finishMessage, /^COMPANY_STORAGE_BALANCE_REQUIRED:/u);
  assert.match(finishMessage, /Локальные файлы не удалены/u);
  assert.match(finishMessage, /текущий Agent Run сохранён/u);
  assert.match(finishMessage, /не создавайте новый/u);
  assert.match(finishMessage, /повторите ту же команду trelio-workspace finish/u);
  assert.doesNotMatch(finishMessage, /Fippo API 400/u);

  assert.match(
    formatBridgeCommandError(error, "open"),
    /Автоматически повторять запрос не нужно/u,
  );
  const leaseMessage = formatBridgeCommandError(
    new TrelioApiError(409, "Run lease expired", null, "LEASE_EXPIRED", {
      code: "LEASE_EXPIRED",
      message: "Run lease expired",
    }),
    "checkpoint",
  );
  assert.match(leaseMessage, /^LEASE_EXPIRED:/u);
  assert.match(leaseMessage, /Повторно откройте этот exact Run/u);
  assert.match(
    formatBridgeCommandError(
      new TrelioApiError(409, "Run cannot be claimed", null, "RUN_NOT_CLAIMABLE", {
        code: "RUN_NOT_CLAIMABLE",
        message: "Run cannot be claimed",
      }),
      "open",
    ),
    /^RUN_NOT_CLAIMABLE:.*не повторяйте сохранение/u,
  );
  assert.match(
    formatBridgeCommandError(
      new TrelioApiError(409, "Stale fencing token", null, "STALE_FENCING_TOKEN", {
        code: "STALE_FENCING_TOKEN",
        message: "Stale fencing token",
      }),
      "checkpoint",
    ),
    /^STALE_FENCING_TOKEN:.*не выполняйте автоматический takeover/u,
  );
  assert.equal(formatBridgeCommandError(new Error("обычная ошибка"), "finish"), "обычная ошибка");
  const httpError = new TrelioApiError(429, "Rate limited", 1000, "PRIVATE_CANARY", {
    message: "PRIVATE_CANARY protected response", credentials: "PRIVATE_CANARY",
  });
  const runtimeFrame = JSON.parse(formatBridgeCommandError(new TrelioApiError(409,
    "runtime expired", null, "TRELIO_RUNTIME_HOOK_REQUIRED", {
      reason: "expired", expiredCause: "runtime_session_ended", proofAgeMs: 12,
      runtimeSessionId: "PRIVATE_CANARY", token: "PRIVATE_CANARY",
    }), "skill"));
  assert.deepEqual(runtimeFrame.details.runtime, {
    reason: "expired", expiredCause: "runtime_session_ended", proofAgeMs: 12,
  });
  assert.doesNotMatch(JSON.stringify(runtimeFrame), /PRIVATE_CANARY|runtimeSessionId|token/u);
  const httpFrame = JSON.parse(formatBridgeCommandError(httpError, "open"));
  assert.deepEqual(httpFrame, {
    code: "TRELIO_BRIDGE_HTTP_ERROR",
    message: "Fippo API 429: Rate limited",
    details: { httpStatus: 429 },
  });
  assert.doesNotMatch(JSON.stringify(httpFrame), /PRIVATE_CANARY|credentials|retryAfter/u);
  assert.equal(
    formatBridgeCommandError(
      new SecretBrowserFillError("Browser preflight failed.", "field_not_found"),
      "secret",
    ),
    "Browser preflight failed. [reasonCode=field_not_found]",
  );
  const preflight = new SecretBrowserFillError("Browser preflight failed.", "field_not_found");
  preflight.preflight = true;
  assert.deepEqual(JSON.parse(formatBridgeCommandError(preflight, "secret")), {
    code: "SECRET_BROWSER_PREFLIGHT_FAILED", message: "Browser preflight failed.",
    stage: "preflight", reasonCode: "field_not_found", secretRequested: false, grantConsumedByAttempt: false,
  });
});

test("bridge transport diagnostics preserve phase and safe cause code without leaking fetch details", async (t) => {
  const privateText = "private-proxy.example/secret-token";
  const cause = Object.assign(new TypeError(`fetch failed: ${privateText}`), {
    cause: Object.assign(new Error(privateText), { code: "ECONNRESET" }),
  });
  const diagnostic = new BridgeTransportError("bridge_compatibility", cause);
  assert.deepEqual(JSON.parse(formatBridgeCommandError(diagnostic)), {
    code: "TRELIO_BRIDGE_TRANSPORT_FAILED",
    message: "Fippo bridge transport failed before an HTTP response.",
    details: { phase: "bridge_compatibility", causeCode: "ECONNRESET" },
  });
  assert.doesNotMatch(formatBridgeCommandError(diagnostic), /private-proxy|secret-token/u);
  const enriched = new BridgeTransportError(privateText, new Error(privateText));
  enriched.causeCode = privateText;
  enriched.details = { privateText };
  assert.deepEqual(enriched.toJSON().details, { phase: "unknown", causeCode: "UNKNOWN" });
  assert.doesNotMatch(JSON.stringify(enriched), /private-proxy|secret-token/u);

  const server = createServer((incoming) => incoming.socket.destroy());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  await assert.rejects(
    ensureBridgeCompatibility(origin, "private-test-token"),
    (error) => {
      assert.equal(error?.code, "TRELIO_BRIDGE_TRANSPORT_FAILED");
      assert.equal(error?.phase, "bridge_compatibility");
      assert.doesNotMatch(formatBridgeCommandError(error), /private-test-token|127\.0\.0\.1/u);
      return true;
    },
  );
});

test("encrypted draft reuse requires an exact head, scope and writer device", () => {
  const metadata = {
    baseHead: "a".repeat(40),
    encryptedDraft: {
      revisionId: "11111111-1111-4111-8111-111111111111",
      workspaceHead: "b".repeat(40),
      baseHead: "a".repeat(40),
      scopeId: "22222222-2222-4222-8222-222222222222",
      scopeEpoch: 3,
      writerDeviceId: "33333333-3333-4333-8333-333333333333",
      ciphertextSha256: "c".repeat(64),
      ciphertextSizeBytes: 8192,
    },
  };
  const companyEncryption = {
    runtime: {
      scope: { id: metadata.encryptedDraft.scopeId, epoch: 3 },
      device: { id: metadata.encryptedDraft.writerDeviceId },
    },
  };

  assert.deepEqual(resolveReusableEncryptedDraftRevision({
    metadata,
    companyEncryption,
    workspaceHead: metadata.encryptedDraft.workspaceHead,
  }), metadata.encryptedDraft);
  assert.equal(resolveReusableEncryptedDraftRevision({
    metadata,
    companyEncryption: {
      runtime: {
        scope: companyEncryption.runtime.scope,
        device: { id: "44444444-4444-4444-8444-444444444444" },
      },
    },
    workspaceHead: metadata.encryptedDraft.workspaceHead,
  }), null);
  assert.equal(resolveReusableEncryptedDraftRevision({
    metadata,
    companyEncryption,
    workspaceHead: "d".repeat(40),
  }), null);
});

test("encrypted draft promotion falls back only for a stale draft", () => {
  assert.equal(
    shouldFallbackFromEncryptedDraftPromotion(
      new TrelioApiError(409, "draft changed", null, "ENCRYPTED_DRAFT_CHANGED"),
    ),
    true,
  );
  assert.equal(
    shouldFallbackFromEncryptedDraftPromotion(new TrelioApiError(404, "route not found")),
    false,
  );
  assert.equal(
    shouldFallbackFromEncryptedDraftPromotion(
      new TrelioApiError(409, "workspace changed", null, "WORKSPACE_OUTDATED"),
    ),
    false,
  );
  assert.equal(
    shouldFallbackFromEncryptedDraftPromotion(new TypeError("fetch failed")),
    false,
  );
});

test("encrypted derived-artifact payload upload is retried only when the server requests it", () => {
  assert.equal(
    shouldUploadEncryptedDerivedArtifactPayloads(
      new TrelioApiError(
        409,
        "payloads have not been uploaded",
        null,
        "ENCRYPTED_DERIVED_ARTIFACT_PAYLOADS_MISSING",
      ),
    ),
    true,
  );
  assert.equal(
    shouldUploadEncryptedDerivedArtifactPayloads(
      new TrelioApiError(
        409,
        "inventory changed",
        null,
        "ENCRYPTED_DERIVED_ARTIFACTS_CHANGED",
      ),
    ),
    false,
  );
  assert.equal(
    shouldUploadEncryptedDerivedArtifactPayloads(new TrelioApiError(404, "route not found")),
    false,
  );
});

test("runtime-host upgrade remains a runtime error and does not trigger plugin recovery", async () => {
  const server = createServer((_request, response) => {
    response.writeHead(409, { "content-type": "application/json" });
    response.end(JSON.stringify({
      code: "AGENT_SKILL_RUNTIME_HOST_UPGRADE_REQUIRED",
      message: "runtime host upgrade required",
      installedVersion: "1.5.11",
      minimumVersion: "1.5.12",
      updateCommand: "codex plugin marketplace upgrade trelio-plugins",
      update: {
        automaticCodexUpdate: true,
        sameTaskRetryAllowed: true,
      },
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await assert.rejects(
      request(
        `http://127.0.0.1:${address.port}`,
        "bridge-session",
        "/api/agent-skills/runtime/resolve",
      ),
      (error) => (
        error instanceof TrelioApiError
        && error.code === "AGENT_SKILL_RUNTIME_HOST_UPGRADE_REQUIRED"
        && error.payload.minimumVersion === "1.5.12"
        && error.payload.update.sameTaskRetryAllowed === true
      ),
    );
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (
      error ? reject(error) : resolve()
    )));
  }
});

test("runtime-host gate refreshes the signed runtime and re-dispatches the exact bridge command", async () => {
  const calls = [];
  const spawnProcess = (command, argumentsList, options) => {
    calls.push({ command, argumentsList, options });
    const child = new EventEmitter();
    queueMicrotask(() => { child.emit("exit", 0, null); child.emit("close", 0, null); });
    return child;
  };
  const error = new TrelioApiError(
    409,
    "runtime host upgrade required",
    null,
    "AGENT_WORKSPACE_HOST_RUNTIME_UPGRADE_REQUIRED",
    { minimumRuntimeVersion: "2.3.1" },
  );
  const recovery = await recoverBridgeHostRuntimeUpgrade(error, {
    rawArguments: ["open", "--workspace", "workspace-id"],
    environment: {
      TRELIO_PLUGIN_ROOT: path.join(path.sep, "trusted", "plugin"),
      TRELIO_HOST_RUNTIME_VERSION: "2.2.3",
    },
    spawnProcess,
    statFile: async () => ({ isFile: () => true, isSymbolicLink: () => false }),
    accessFile: async () => {},
  });

  assert.deepEqual(recovery, { handled: true, exitCode: 0 });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].command, process.execPath);
  assert.deepEqual(calls[0].argumentsList, [
    path.join(path.sep, "trusted", "plugin", "scripts", "trelio-host-runtime-loader.mjs"),
    "__update",
  ]);
  assert.equal(calls[0].options.env.TRELIO_HOST_RUNTIME_UPDATE_WAIT_FOR_LOCK, "1");
  assert.deepEqual(calls[1].argumentsList.slice(1), [
    "bridge",
    "open",
    "--workspace",
    "workspace-id",
  ]);
  assert.equal(calls[1].options.env.TRELIO_HOST_RUNTIME_UPDATE_REEXEC, "1");
  assert.equal(calls[1].options.env.TRELIO_HOST_RUNTIME_DISABLE_AUTO_UPDATE, "1");
});

test("Codex plugin updater retries transient network failures and validates exact install", async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-plugin-update-"));
  const installedPath = path.join(temporaryDirectory, "trelio-agent-workspaces", "1.5.12");
  const invocations = [];
  const waits = [];
  let marketplaceAttempt = 0;

  try {
    await Promise.all([
      mkdir(path.join(installedPath, ".codex-plugin"), { recursive: true }),
      mkdir(path.join(installedPath, "scripts"), { recursive: true }),
    ]);
    await Promise.all([
      writeFile(
        path.join(installedPath, ".codex-plugin", "plugin.json"),
        JSON.stringify({ name: "trelio-agent-workspaces", version: "1.5.12" }),
      ),
      writeFile(
        path.join(installedPath, "scripts", "trelio-workspace.mjs"),
        "export const PLUGIN_VERSION = '1.5.12';\n",
      ),
    ]);

    const installation = await updateCodexPluginMarketplace({
      minimumVersion: "1.5.12",
      preserveLoadedPlugin: false,
      environment: {
        CODEX_THREAD_ID: "11111111-1111-4111-8111-111111111111",
      },
      waitForRetry: async (milliseconds) => {
        waits.push(milliseconds);
      },
      execFileCommand: async (command, args, options) => {
        invocations.push({ command, args, options });

        if (args[1] === "marketplace" && args[2] === "list") {
          return {
            stdout: JSON.stringify({
              marketplaces: [{
                name: "trelio-plugins",
                root: temporaryDirectory,
                marketplaceSource: {
                  sourceType: "git",
                  source: "https://github.com/trelio-ru/agent-workspaces.git",
                },
              }],
            }),
            stderr: "",
          };
        }

        if (args[1] === "marketplace" && args[2] === "upgrade") {
          marketplaceAttempt += 1;
          if (marketplaceAttempt < 3) {
            const error = new Error("temporary marketplace failure");
            error.stderr = marketplaceAttempt === 1
              ? "SSL_ERROR_SYSCALL in connection to github.com"
              : "git ls-remote failed: ECONNRESET";
            throw error;
          }
          return {
            stdout: JSON.stringify({
              selectedMarketplaces: ["trelio-plugins"],
              upgradedRoots: [temporaryDirectory],
              errors: [],
            }),
            stderr: "",
          };
        }

        assert.deepEqual(args, [
          "plugin",
          "add",
          "trelio-agent-workspaces@trelio-plugins",
          "--json",
        ]);
        return {
          stdout: JSON.stringify({
            pluginId: "trelio-agent-workspaces@trelio-plugins",
            name: "trelio-agent-workspaces",
            marketplaceName: "trelio-plugins",
            version: "1.5.12",
            installedPath,
          }),
          stderr: "",
        };
      },
    });

    assert.equal(installation.version, "1.5.12");
    assert.equal(installation.bridgePath, path.join(
      installedPath,
      "scripts",
      "trelio-workspace.mjs",
    ));
    assert.deepEqual(waits, [1_000, 3_000]);
    assert.equal(invocations.length, 5);
    for (const invocation of invocations) {
      assert.equal(invocation.command, "codex");
      assert.equal(invocation.options.shell, false);
      assert.equal(invocation.options.timeout, 120_000);
      assert.equal(invocation.options.env.GIT_TERMINAL_PROMPT, "0");
    }
    assert.equal(isTransientCodexMarketplaceUpdateError({
      stderr: "fatal: unable to access repository: TLS handshake failed",
    }), true);
    assert.equal(isTransientCodexMarketplaceUpdateError({
      killed: true,
      message: "Command failed without stderr",
    }), true);
    assert.equal(isStableVersionAtLeast("1.5.12", "1.5.11"), true);
    assert.equal(isStableVersionAtLeast("1.5.10", "1.5.11"), false);
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("Codex plugin updater retains exact versioned skill paths across repeated cache pruning", async () => {
  const temporaryDirectory = await mkdtemp(path.join(
    os.tmpdir(),
    "trelio-plugin-retention-",
  ));
  const pluginCacheDirectory = path.join(
    temporaryDirectory,
    "plugins",
    "cache",
    "trelio-plugins",
    "trelio-agent-workspaces",
  );
  const retentionDirectory = path.join(
    temporaryDirectory,
    "private",
    "codex-plugin-retention",
  );

  const createPluginVersion = async (version) => {
    const installedPath = path.join(pluginCacheDirectory, version);
    await Promise.all([
      mkdir(path.join(installedPath, ".codex-plugin"), { recursive: true }),
      mkdir(path.join(installedPath, "scripts"), { recursive: true }),
      mkdir(path.join(
        installedPath,
        "skills",
        "trelio-skill-catalog",
      ), { recursive: true }),
    ]);
    await Promise.all([
      writeFile(
        path.join(installedPath, ".codex-plugin", "plugin.json"),
        JSON.stringify({ name: "trelio-agent-workspaces", version }),
      ),
      writeFile(
        path.join(installedPath, "scripts", "trelio-workspace.mjs"),
        `export const PLUGIN_VERSION = ${JSON.stringify(version)};\n`,
      ),
      writeFile(
        path.join(
          installedPath,
          "skills",
          "trelio-skill-catalog",
          "SKILL.md",
        ),
        `exact skill ${version}\n`,
      ),
    ]);
    return installedPath;
  };

  const pruneAndInstall = async (version) => {
    const names = await readdir(pluginCacheDirectory).catch(() => []);
    await Promise.all(names.map((name) => rm(
      path.join(pluginCacheDirectory, name),
      { recursive: true, force: true },
    )));
    return createPluginVersion(version);
  };

  const updateFrom = async (loadedVersion, installedVersion) => {
    const loadedPluginDirectory = path.join(
      pluginCacheDirectory,
      loadedVersion,
    );
    const installedPath = path.join(pluginCacheDirectory, installedVersion);
    let marketplaceAttempt = 0;
    return updateCodexPluginMarketplace({
      minimumVersion: installedVersion,
      loadedPluginDirectory,
      loadedPluginVersion: loadedVersion,
      retentionDirectory,
      waitForRetry: async () => {},
      execFileCommand: async (_command, args) => {
        if (args[1] === "marketplace" && args[2] === "list") {
          return {
            stdout: JSON.stringify({
              marketplaces: [{
                name: "trelio-plugins",
                marketplaceSource: {
                  sourceType: "git",
                  source: "https://github.com/trelio-ru/agent-workspaces.git",
                },
              }],
            }),
            stderr: "",
          };
        }
        if (args[1] === "marketplace" && args[2] === "upgrade") {
          marketplaceAttempt += 1;
          if (loadedVersion === "1.6.19" && marketplaceAttempt === 1) {
            await pruneAndInstall(installedVersion);
            const error = new Error("marketplace connection reset after cleanup");
            error.code = "ECONNRESET";
            throw error;
          }
          if (loadedVersion === "1.6.19" && marketplaceAttempt === 2) {
            assert.equal(
              await readFile(path.join(
                loadedPluginDirectory,
                "skills",
                "trelio-skill-catalog",
                "SKILL.md",
              ), "utf8"),
              "exact skill 1.6.19\n",
              "failed mutation must restore the old skill before retry",
            );
          }
          await pruneAndInstall(installedVersion);
          return {
            stdout: JSON.stringify({
              selectedMarketplaces: ["trelio-plugins"],
              upgradedRoots: [pluginCacheDirectory],
              errors: [],
            }),
            stderr: "",
          };
        }

        assert.deepEqual(args, [
          "plugin",
          "add",
          "trelio-agent-workspaces@trelio-plugins",
          "--json",
        ]);
        // Codex currently performs the same old-version cleanup for `add`,
        // even when the requested plugin is already installed.
        await pruneAndInstall(installedVersion);
        return {
          stdout: JSON.stringify({
            pluginId: "trelio-agent-workspaces@trelio-plugins",
            name: "trelio-agent-workspaces",
            marketplaceName: "trelio-plugins",
            version: installedVersion,
            installedPath,
          }),
          stderr: "",
        };
      },
    });
  };

  try {
    const version119Path = await createPluginVersion("1.6.19");
    const firstUpdate = await updateFrom("1.6.19", "1.6.20");
    assert.equal(firstUpdate.version, "1.6.20");
    assert.equal(
      await readFile(path.join(
        version119Path,
        "skills",
        "trelio-skill-catalog",
        "SKILL.md",
      ), "utf8"),
      "exact skill 1.6.19\n",
    );

    const version120Path = path.join(pluginCacheDirectory, "1.6.20");
    const secondUpdate = await updateFrom("1.6.20", "1.6.21");
    assert.equal(secondUpdate.version, "1.6.21");
    assert.equal(
      await readFile(path.join(
        version119Path,
        "skills",
        "trelio-skill-catalog",
        "SKILL.md",
      ), "utf8"),
      "exact skill 1.6.19\n",
    );
    assert.equal(
      await readFile(path.join(
        version120Path,
        "skills",
        "trelio-skill-catalog",
        "SKILL.md",
      ), "utf8"),
      "exact skill 1.6.20\n",
    );

    const version121Path = path.join(pluginCacheDirectory, "1.6.21");
    const thirdUpdate = await updateFrom("1.6.21", "1.6.22");
    assert.equal(thirdUpdate.version, "1.6.22");
    assert.equal(
      await readFile(path.join(
        version121Path,
        "skills",
        "trelio-skill-catalog",
        "SKILL.md",
      ), "utf8"),
      "exact skill 1.6.21\n",
    );

    const version122Path = path.join(pluginCacheDirectory, "1.6.22");
    const fourthUpdate = await updateFrom("1.6.22", "1.6.23");
    assert.equal(fourthUpdate.version, "1.6.23");
    assert.equal(
      await readFile(path.join(
        version122Path,
        "skills",
        "trelio-skill-catalog",
        "SKILL.md",
      ), "utf8"),
      "exact skill 1.6.22\n",
    );

    const version123Path = path.join(pluginCacheDirectory, "1.6.23");
    await retainLoadedCodexPluginInstallation({
      loadedPluginDirectory: version123Path,
      loadedPluginVersion: "1.6.23",
      retentionDirectory,
    });
    await Promise.all([
      rm(version119Path, { recursive: true, force: true }),
      rm(version120Path, { recursive: true, force: true }),
    ]);
    assert.equal(
      await restoreRetainedCodexPluginInstallations({ retentionDirectory }),
      5,
    );
    assert.equal(
      await readFile(path.join(
        version119Path,
        "skills",
        "trelio-skill-catalog",
        "SKILL.md",
      ), "utf8"),
      "exact skill 1.6.19\n",
    );
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("Codex plugin updater refuses a marketplace name redirected to another source", async () => {
  let invocationCount = 0;

  await assert.rejects(
    updateCodexPluginMarketplace({
      preserveLoadedPlugin: false,
      execFileCommand: async () => {
        invocationCount += 1;
        return {
          stdout: JSON.stringify({
            marketplaces: [{
              name: "trelio-plugins",
              root: "/tmp/not-official",
              marketplaceSource: {
                sourceType: "git",
                source: "https://example.com/lookalike.git",
              },
            }],
          }),
          stderr: "",
        };
      },
    }),
    /только для официального Git marketplace Fippo/u,
  );
  assert.equal(invocationCount, 1);
});

test("Codex plugin updater does not report success when the required release is absent", async () => {
  await assert.rejects(
    updateCodexPluginMarketplace({
      minimumVersion: "1.5.12",
      preserveLoadedPlugin: false,
      execFileCommand: async (_command, args) => {
        if (args[1] === "marketplace" && args[2] === "list") {
          return {
            stdout: JSON.stringify({
              marketplaces: [{
                name: "trelio-plugins",
                marketplaceSource: {
                  sourceType: "git",
                  source: "https://github.com/trelio-ru/agent-workspaces.git",
                },
              }],
            }),
            stderr: "",
          };
        }
        if (args[1] === "marketplace" && args[2] === "upgrade") {
          return {
            stdout: JSON.stringify({
              selectedMarketplaces: ["trelio-plugins"],
              upgradedRoots: [],
              errors: [],
            }),
            stderr: "",
          };
        }
        return {
          stdout: JSON.stringify({
            pluginId: "trelio-agent-workspaces@trelio-plugins",
            marketplaceName: "trelio-plugins",
            version: "1.5.11",
            installedPath: "/unused/below-minimum",
          }),
          stderr: "",
        };
      },
    }),
    /не установил требуемую стабильную версию v1\.5\.12/u,
  );
});

test("upgrade-required re-dispatches the exact installed bridge in the same Codex task", async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-plugin-reexec-"));
  const installedPath = path.join(temporaryDirectory, "trelio-agent-workspaces", "1.5.12");
  const bridgePath = path.join(installedPath, "scripts", "trelio-workspace.mjs");
  const spawned = [];

  try {
    await Promise.all([
      mkdir(path.join(installedPath, ".codex-plugin"), { recursive: true }),
      mkdir(path.dirname(bridgePath), { recursive: true }),
    ]);
    await Promise.all([
      writeFile(
        path.join(installedPath, ".codex-plugin", "plugin.json"),
        JSON.stringify({ name: "trelio-agent-workspaces", version: "1.5.12" }),
      ),
      writeFile(bridgePath, "export const PLUGIN_VERSION = '1.5.12';\n"),
    ]);

    const environment = {
      CODEX_THREAD_ID: "11111111-1111-4111-8111-111111111111",
    };
    const recovery = await recoverBridgePluginUpgrade(
      new BridgePluginUpgradeRequiredError({
        minimumVersion: "1.5.12",
        update: {
          sameTaskRetryAllowed: true,
          codexCommand: "codex plugin marketplace upgrade trelio-plugins",
        },
      }),
      {
        rawArguments: ["open", "--workspace", companyWorkspaceId],
        environment,
        preserveLoadedPlugin: false,
        execFileCommand: async (command, args, options) => {
          assert.equal(command, "codex");
          if (args[1] === "marketplace") {
            assert.deepEqual(args, [
              "plugin",
              "marketplace",
              "list",
              "--json",
            ]);
            return {
              stdout: JSON.stringify({
                marketplaces: [{
                  name: "trelio-plugins",
                  root: temporaryDirectory,
                  marketplaceSource: {
                    sourceType: "git",
                    source: "https://github.com/trelio-ru/agent-workspaces.git",
                  },
                }],
              }),
              stderr: "",
            };
          }
          assert.deepEqual(args, [
            "plugin",
            "add",
            "trelio-agent-workspaces@trelio-plugins",
            "--json",
          ]);
          assert.equal(options.shell, false);
          return {
            stdout: JSON.stringify({
              pluginId: "trelio-agent-workspaces@trelio-plugins",
              name: "trelio-agent-workspaces",
              marketplaceName: "trelio-plugins",
              version: "1.5.12",
              installedPath,
            }),
            stderr: "",
          };
        },
        spawnProcess: (command, args, options) => {
          const child = new EventEmitter();
          spawned.push({ command, args, options });
          queueMicrotask(() => child.emit("exit", 0, null));
          return child;
        },
      },
    );

    assert.deepEqual(recovery, { handled: true, exitCode: 0 });
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].command, process.execPath);
    assert.deepEqual(spawned[0].args, [
      bridgePath,
      "open",
      "--workspace",
      companyWorkspaceId,
    ]);
    assert.equal(spawned[0].options.shell, false);
    assert.equal(spawned[0].options.env.TRELIO_WORKSPACE_AUTO_UPDATE_REEXEC, "1");
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("browser opener waits for a successful process exit instead of spawn", async () => {
  const child = new EventEmitter();
  let invocation;
  let resolved = false;
  const opening = openBrowser("http://127.0.0.1:45678/?nonce=private", {
    platform: "darwin",
    spawnProcess: (command, args, options) => {
      invocation = { command, args, options };
      return child;
    },
  }).then(() => {
    resolved = true;
  });

  child.emit("spawn");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(resolved, false, "spawn alone must not acknowledge browser handoff");

  child.emit("close", 0, null);
  await opening;
  assert.equal(resolved, true);
  assert.equal(invocation.command, "/usr/bin/open");
  assert.deepEqual(invocation.args, ["http://127.0.0.1:45678/?nonce=private"]);
  assert.equal(invocation.options.detached, undefined);
});

test("browser opener rejects a non-zero exit without exposing its URL", async () => {
  const child = new EventEmitter();
  const secretUrl = "http://127.0.0.1:45678/?nonce=must-not-leak";
  const opening = openBrowser(secretUrl, {
    platform: "darwin",
    spawnProcess: () => child,
  });
  child.emit("close", 1, null);

  await assert.rejects(opening, (error) => (
    error instanceof BrowserOpenError
    && error.code === "BROWSER_OPEN_FAILED"
    && /код 1/u.test(error.message)
    && !error.message.includes(secretUrl)
    && !error.message.includes("must-not-leak")
  ));
});

test("browser opener converts a spawn error to a nonce-safe diagnostic", async () => {
  const child = new EventEmitter();
  const opening = openBrowser("http://127.0.0.1:45678/?nonce=must-not-leak", {
    platform: "darwin",
    spawnProcess: () => child,
  });
  child.emit("error", new Error("LaunchServices unavailable"));

  await assert.rejects(opening, (error) => (
    error instanceof BrowserOpenError
    && error.code === "BROWSER_OPEN_FAILED"
    && !error.message.includes("must-not-leak")
  ));
});

test("browser opener cancellation stops its short-lived child immediately", async () => {
  const child = new EventEmitter();
  let killCalls = 0;
  child.kill = () => {
    killCalls += 1;
  };
  const controller = new AbortController();
  const cancellation = new Error("test cancellation");
  const opening = openBrowser("http://127.0.0.1:45678/?nonce=must-not-leak", {
    platform: "darwin",
    spawnProcess: () => child,
    openerTimeoutMs: 10_000,
    signal: controller.signal,
  });
  controller.abort(cancellation);

  await assert.rejects(opening, (error) => error === cancellation);
  assert.equal(killCalls, 1);
});

const buildCompanyRuntimeConsentChallenge = () => ({
  schemaVersion: 1,
  trustLevel: "company_unverified",
  company: {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Example & Company",
  },
  skill: {
    id: "company-11111111-1111-4111-8111-111111111111-synthetic-runtime",
    title: "Synthetic <Runtime>",
    version: "1.1.0",
    releaseId: "22222222-2222-4222-8222-222222222222",
  },
  publication: {
    id: "33333333-3333-4333-8333-333333333333",
    sequence: 2,
    summary: "Обновлён synthetic runtime protocol",
    changeReason: "Нужно проверить новую версию generic host protocol",
    publishedAt: "2026-08-28T10:00:00.000Z",
    publisher: {
      displayName: "Company Admin",
      username: "company-admin",
    },
  },
  artifact: {
    id: "44444444-4444-4444-8444-444444444444",
    runtimeVersion: "1.1.0",
    packageSha256: "a".repeat(64),
    packageSizeBytes: 65_536,
    instructionsSha256: "b".repeat(64),
    capabilities: ["browser", "local-session"],
  },
  changes: {
    kind: "update",
    previousVersion: "1.0.0",
    packageChanged: true,
    instructionsChanged: true,
    capabilitiesAdded: ["browser"],
    capabilitiesRemoved: [],
  },
});

/**
 * Open a loopback decision request and send only its headers at first.
 *
 * Keeping the body pending lets the regression place two requests inside the
 * server's asynchronous body-read window. That makes the one-shot race
 * deterministic instead of relying on two ordinary `fetch` calls happening to
 * overlap on a particular machine.
 */
const startPendingCompanyRuntimeConsentDecision = (
  consentUrl,
  {
    nonce = consentUrl.searchParams.get("nonce"),
    decision = "accept",
    origin = consentUrl.origin,
    host = consentUrl.host,
  } = {},
) => {
  const body = new URLSearchParams({ nonce, decision }).toString();
  let finish;
  const response = new Promise((resolve, reject) => {
    const outgoing = requestHttp(new URL("/decision", consentUrl), {
      method: "POST",
      headers: {
        "content-length": Buffer.byteLength(body),
        "content-type": "application/x-www-form-urlencoded",
        host,
        origin,
      },
    }, async (incoming) => {
      const chunks = [];
      for await (const chunk of incoming) {
        chunks.push(chunk);
      }
      resolve({
        statusCode: incoming.statusCode,
        body: Buffer.concat(chunks).toString("utf8"),
      });
    });
    outgoing.once("error", reject);
    outgoing.flushHeaders();
    finish = () => outgoing.end(body);
  });

  return { finish, response };
};

test("company runtime consent page exposes provenance and escapes admin text", () => {
  const input = buildCompanyRuntimeConsentChallenge();
  input.artifact.capabilities.push("local-accounts-v1");
  input.changes.capabilitiesAdded.push("local-accounts-v1");
  const challenge = normalizeAgentSkillDeviceConsentChallenge(
    input,
  );
  const html = renderAgentSkillDeviceConsentPage({
    challenge,
    nonce: "private-nonce",
  });

  assert.match(html, /Навык не проверен Fippo/u);
  assert.match(html, /Нужно проверить новую версию generic host protocol/u);
  assert.match(html, /Company Admin \(@company-admin\)/u);
  assert.match(html, /Synthetic &lt;Runtime&gt;/u);
  assert.doesNotMatch(html, /Synthetic <Runtime>/u);
  assert.match(html, /Установить и запустить/u);
  assert.ok(challenge.artifact.capabilities.includes("local-accounts-v1"));
  assert.match(html, /Личный каталог аккаунтов с привязками к компаниям/u);
});

test("company encryption key page is local-only copy and escapes company names", () => {
  const html = renderCompanyEncryptionKeyPage({
    companyName: 'Private <Company> & "team"',
    nonce: "one-time-nonce",
  });

  assert.match(html, /Ключ шифрования/u);
  assert.match(html, /Private &lt;Company&gt; &amp; &quot;team&quot;/u);
  assert.doesNotMatch(html, /Private <Company>/u);
  assert.match(html, /не попадёт в Fippo, командную строку, папку в Fippo или логи/u);
  assert.match(html, /name="secret"/u);
  assert.match(html, /name="confirmation"/u);
});

test("company encryption key is returned only after an exact loopback form submission", async () => {
  const key = "correct horse battery staple";
  const received = await collectCompanyEncryptionKeyThroughLoopback({
    companyName: "Encrypted company",
  }, {
    openBrowserFn: async (url) => {
      const keyUrl = new URL(url);
      const pageResponse = await fetch(keyUrl);
      assert.equal(pageResponse.status, 200);
      assert.doesNotMatch(await pageResponse.text(), new RegExp(key, "u"));

      const unlockResponse = await fetch(new URL("/unlock", keyUrl), {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: keyUrl.origin,
        },
        body: new URLSearchParams({
          nonce: keyUrl.searchParams.get("nonce"),
          decision: "save",
          secret: key,
          confirmation: key,
        }),
      });
      assert.equal(unlockResponse.status, 200);
      assert.doesNotMatch(await unlockResponse.text(), new RegExp(key, "u"));
    },
    timeoutMs: 5_000,
  });

  assert.equal(received, key);
});

test("company encryption onboarding self-test round-trips the production TRELIOE1 codec", async () => {
  const scopeKeyPair = await webcrypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const [scopePublicEncryptionJwk, scopePrivateEncryptionJwk, device] = await Promise.all([
    webcrypto.subtle.exportKey("jwk", scopeKeyPair.publicKey),
    webcrypto.subtle.exportKey("jwk", scopeKeyPair.privateKey),
    createAgentEncryptionDevice(),
  ]);
  const result = await runCompanyEncryptionSelfTest({
    runtime: {
      suite: COMPANY_ENCRYPTION_SUITE,
      state: "encrypted",
      accessState: "ready",
      company: {
        id: "11111111-1111-4111-8111-111111111111",
        slug: "encrypted-company",
        name: "Encrypted company",
      },
      scope: {
        id: "22222222-2222-4222-8222-222222222222",
        epoch: 1,
        publicEncryptionJwk: scopePublicEncryptionJwk,
      },
      device: { id: "33333333-3333-4333-8333-333333333333" },
    },
    device,
    scopePrivateEncryptionKey: {
      privateKey: scopeKeyPair.privateKey,
      privateJwk: scopePrivateEncryptionJwk,
    },
  });

  assert.deepEqual(result, {
    status: "passed",
    format: "TRELIOE1",
    suite: COMPANY_ENCRYPTION_SUITE,
  });
});

test("device self-enrollment opens only the exact Trelio page and polls readiness without writes", async () => {
  const initial = { state: "encrypted", accessState: "access_pending",
    company: { id: "company", slug: "acme" }, viewer: { userId: "member" },
    scope: { id: "scope", epoch: 1 },
    device: { id: "device", fingerprint: "public-fingerprint" },
    selfEnrollmentPath: "/acme/?connectAgentDevice=device&deviceFingerprint=public-fingerprint" };
  let opens = 0, reads = 0;
  const ready = await waitForCompanyDeviceSelfEnrollment({ origin: "https://trelio.test", runtime: initial,
    pollIntervalMs: 1, timeoutMs: 1000,
    openBrowserFn: async url => { opens++; assert.equal(url, `https://trelio.test${initial.selfEnrollmentPath}`); },
    readRuntime: async () => ({ ...initial, accessState: ++reads === 1 ? "access_pending" : "ready" }),
  });
  assert.equal(ready.accessState, "ready");
  assert.equal(opens, 1);
  assert.equal(reads, 2);
  for (const change of [{ viewer: { userId: "other" } }, { device: { id: "other", fingerprint: "public-fingerprint" } },
    { company: { id: "other", slug: "acme" } }, { device: { id: "device", fingerprint: "other" } },
    { scope: { id: "scope", epoch: 2 } }, { state: "decrypting" }]) {
    await assert.rejects(waitForCompanyDeviceSelfEnrollment({ origin: "https://trelio.test", runtime: initial,
      openBrowserFn: async () => {}, readRuntime: async () => ({ ...initial, ...change, accessState: "ready" }),
    }));
  }
  await assert.rejects(waitForCompanyDeviceSelfEnrollment({ origin: "https://trelio.test",
    runtime: { ...initial, selfEnrollmentPath: "https://attacker.test/" },
    openBrowserFn: () => assert.fail("must not open a changed path"), readRuntime: () => assert.fail("must not read"),
  }), /некорректную ссылку/u);
  const aborted = AbortSignal.abort(new Error("cancelled"));
  await assert.rejects(waitForCompanyDeviceSelfEnrollment({ origin: "https://trelio.test", runtime: initial, signal: aborted,
    openBrowserFn: () => assert.fail("must not open after cancellation"), readRuntime: () => assert.fail("must not read"),
  }), /cancelled/u);
  await assert.rejects(waitForCompanyDeviceSelfEnrollment({ origin: "https://trelio.test", runtime: initial,
    timeoutMs: 10, pollIntervalMs: 1, openBrowserFn: async () => {}, readRuntime: async () => initial,
  }), /не подтверждено/u);
});

test("encryption setup reports plain companies without creating a Run", async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-encryption-setup-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const requests = [];
  let serverError = null;
  const server = createServer((request, response) => {
    try {
      requests.push({ method: request.method, url: request.url });
      assert.equal(request.headers.authorization, "Bearer integration-token");
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);

      if (respondToPlainTestBridgeRouting(request, response)) return;
      response.setHeader("content-type", "application/json");
      if (request.url === "/api/agent-workspaces/bridge-compatibility") {
        response.end(JSON.stringify(buildTestBridgeCompatibility(request)));
        return;
      }
      if (request.url?.startsWith("/api/agent-workspaces/encryption/runtime?")) {
        response.end(JSON.stringify({
          suite: COMPANY_ENCRYPTION_SUITE,
          state: "plain",
          company: testCompany,
        }));
        return;
      }
      throw new Error(`Unexpected encryption setup request: ${request.method} ${request.url}`);
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  try {
    await mkdir(homeDirectory, { recursive: true });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    await writeTestCredential(homeDirectory, origin);

    const result = await execFileAsync(
      process.execPath,
      [
        bridgePath,
        "encryption",
        "setup",
        "--company",
        testCompany.slug,
        "--json",
        "--origin",
        origin,
      ],
      {
        cwd: temporaryDirectory,
        encoding: "utf8",
        timeout: 10_000,
        // This fixture checks plain-company HTTP routing with a synthetic
        // legacy credential, not OS Keychain. A temporary HOME otherwise
        // triggers a cold Swift helper build before the first loopback read.
        // Native Keychain fixtures below retain their independent real gate.
        env: { ...process.env, HOME: homeDirectory, TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1" },
      },
    );
    assert.deepEqual(JSON.parse(result.stdout), {
      schemaVersion: 1,
      status: "not_required",
      company: { slug: testCompany.slug },
      encryptionState: "plain",
      selfTest: null,
    });
    assert.equal(requests.some(({ method }) => method !== "GET"), false);
    assert.equal(requests.some(({ url }) => String(url).includes("/runs")), false);
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("company runtime consent requires a real loopback form decision before server grant", async () => {
  const challenge = buildCompanyRuntimeConsentChallenge();
  const consentRequests = [];
  const accepted = await collectAgentSkillDeviceConsentThroughLoopback({
    origin: "https://trelio.example",
    token: "paired-device-token",
    challenge,
    companyId: challenge.company.id,
    skillId: challenge.skill.id,
    releaseId: challenge.skill.releaseId,
  }, {
    requestFn: async (origin, token, pathname, options) => {
      consentRequests.push({ origin, token, pathname, options });
      return new Response(JSON.stringify({ consent: { id: "accepted" } }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    },
    openBrowserFn: async (url) => {
      const consentUrl = new URL(url);
      const pageResponse = await fetch(consentUrl);
      assert.equal(pageResponse.status, 200);
      assert.match(await pageResponse.text(), /Навык не проверен Fippo/u);

      const decisionResponse = await fetch(new URL("/decision", consentUrl), {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: consentUrl.origin,
        },
        body: new URLSearchParams({
          nonce: consentUrl.searchParams.get("nonce"),
          decision: "accept",
        }),
      });
      assert.equal(decisionResponse.status, 200);
      assert.match(await decisionResponse.text(), /Эта версия разрешена/u);
    },
    timeoutMs: 5_000,
  });

  assert.equal(accepted, true);
  assert.equal(consentRequests.length, 1);
  assert.equal(consentRequests[0].pathname, "/api/agent-skills/runtime/device-consents");
  assert.equal(consentRequests[0].token, "paired-device-token");
  assert.deepEqual(JSON.parse(consentRequests[0].options.body), {
    companyId: challenge.company.id,
    skillId: challenge.skill.id,
    expectedReleaseId: challenge.skill.releaseId,
    publicationId: challenge.publication.id,
    runtimeArtifactId: challenge.artifact.id,
    packageSha256: challenge.artifact.packageSha256,
    instructionsSha256: challenge.artifact.instructionsSha256,
  });
});

test("declining company runtime consent never calls the server grant endpoint", async () => {
  const challenge = buildCompanyRuntimeConsentChallenge();
  let consentRequestCount = 0;

  await assert.rejects(
    collectAgentSkillDeviceConsentThroughLoopback({
      origin: "https://trelio.example",
      token: "paired-device-token",
      challenge,
      companyId: challenge.company.id,
      skillId: challenge.skill.id,
      releaseId: challenge.skill.releaseId,
    }, {
      requestFn: async () => {
        consentRequestCount += 1;
      },
      openBrowserFn: async (url) => {
        const consentUrl = new URL(url);
        await fetch(consentUrl);
        await fetch(new URL("/decision", consentUrl), {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            origin: consentUrl.origin,
          },
          body: new URLSearchParams({
            nonce: consentUrl.searchParams.get("nonce"),
            decision: "decline",
          }),
        });
      },
      timeoutMs: 5_000,
    }),
    (error) => error instanceof AgentSkillDeviceConsentDeclinedError,
  );
  assert.equal(consentRequestCount, 0);
});

test("company runtime consent rejects wrong origin, host and nonce without consuming the form", async () => {
  const challenge = buildCompanyRuntimeConsentChallenge();
  let consentRequestCount = 0;

  const accepted = await collectAgentSkillDeviceConsentThroughLoopback({
    origin: "https://trelio.example",
    token: "paired-device-token",
    challenge,
    companyId: challenge.company.id,
    skillId: challenge.skill.id,
    releaseId: challenge.skill.releaseId,
  }, {
    requestFn: async () => {
      consentRequestCount += 1;
      return new Response(JSON.stringify({ consent: { id: "accepted" } }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    },
    openBrowserFn: async (url) => {
      const consentUrl = new URL(url);
      const pageResponse = await fetch(consentUrl);
      assert.equal(pageResponse.status, 200);

      const wrongOrigin = startPendingCompanyRuntimeConsentDecision(consentUrl, {
        origin: "http://attacker.invalid",
      });
      wrongOrigin.finish();
      assert.equal((await wrongOrigin.response).statusCode, 403);

      const wrongHost = startPendingCompanyRuntimeConsentDecision(consentUrl, {
        host: `localhost:${consentUrl.port}`,
      });
      wrongHost.finish();
      assert.equal((await wrongHost.response).statusCode, 403);

      const wrongNonce = startPendingCompanyRuntimeConsentDecision(consentUrl, {
        nonce: "not-the-one-time-nonce",
      });
      wrongNonce.finish();
      assert.equal((await wrongNonce.response).statusCode, 403);

      assert.equal(consentRequestCount, 0);
      const validDecision = startPendingCompanyRuntimeConsentDecision(consentUrl);
      validDecision.finish();
      assert.equal((await validDecision.response).statusCode, 200);
    },
    timeoutMs: 5_000,
  });

  assert.equal(accepted, true);
  assert.equal(consentRequestCount, 1);
});

test("company runtime consent times out without creating a server grant", async () => {
  const challenge = buildCompanyRuntimeConsentChallenge();
  let consentRequestCount = 0;

  await assert.rejects(
    collectAgentSkillDeviceConsentThroughLoopback({
      origin: "https://trelio.example",
      token: "paired-device-token",
      challenge,
      companyId: challenge.company.id,
      skillId: challenge.skill.id,
      releaseId: challenge.skill.releaseId,
    }, {
      requestFn: async () => {
        consentRequestCount += 1;
      },
      openBrowserFn: async (url) => {
        const pageResponse = await fetch(url);
        assert.equal(pageResponse.status, 200);
      },
      timeoutMs: 100,
    }),
    /AGENT_SKILL_DEVICE_CONSENT_TIMEOUT/u,
  );
  assert.equal(consentRequestCount, 0);
});

test("concurrent accept decisions create exactly one device grant", async () => {
  const challenge = buildCompanyRuntimeConsentChallenge();
  let consentRequestCount = 0;

  const accepted = await collectAgentSkillDeviceConsentThroughLoopback({
    origin: "https://trelio.example",
    token: "paired-device-token",
    challenge,
    companyId: challenge.company.id,
    skillId: challenge.skill.id,
    releaseId: challenge.skill.releaseId,
  }, {
    requestFn: async () => {
      consentRequestCount += 1;
      return new Response(JSON.stringify({ consent: { id: "accepted" } }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    },
    openBrowserFn: async (url) => {
      const consentUrl = new URL(url);
      const first = startPendingCompanyRuntimeConsentDecision(consentUrl);
      const second = startPendingCompanyRuntimeConsentDecision(consentUrl);

      // Both handlers have received valid headers and are waiting for their
      // bounded bodies before either request is allowed to claim the decision.
      await new Promise((resolve) => setTimeout(resolve, 25));
      first.finish();
      second.finish();

      const responses = await Promise.all([first.response, second.response]);
      assert.deepEqual(
        responses.map(({ statusCode }) => statusCode).sort(),
        [200, 403],
      );
    },
    timeoutMs: 5_000,
  });

  assert.equal(accepted, true);
  assert.equal(consentRequestCount, 1);
});

test("a concurrent decline wins without a hidden accept grant", async () => {
  const challenge = buildCompanyRuntimeConsentChallenge();
  let consentRequestCount = 0;

  await assert.rejects(
    collectAgentSkillDeviceConsentThroughLoopback({
      origin: "https://trelio.example",
      token: "paired-device-token",
      challenge,
      companyId: challenge.company.id,
      skillId: challenge.skill.id,
      releaseId: challenge.skill.releaseId,
    }, {
      requestFn: async () => {
        consentRequestCount += 1;
      },
      openBrowserFn: async (url) => {
        const consentUrl = new URL(url);
        const decline = startPendingCompanyRuntimeConsentDecision(consentUrl, {
          decision: "decline",
        });
        const accept = startPendingCompanyRuntimeConsentDecision(consentUrl, {
          decision: "accept",
        });

        await new Promise((resolve) => setTimeout(resolve, 25));
        decline.finish();
        await new Promise((resolve) => setImmediate(resolve));
        accept.finish();

        const [declineResponse, acceptResponse] = await Promise.all([
          decline.response,
          accept.response,
        ]);
        assert.equal(declineResponse.statusCode, 200);
        assert.equal(acceptResponse.statusCode, 403);
      },
      timeoutMs: 5_000,
    }),
    (error) => error instanceof AgentSkillDeviceConsentDeclinedError,
  );
  assert.equal(consentRequestCount, 0);
});

test("device consent returns only after a second live resolve and before package access", async () => {
  const challenge = buildCompanyRuntimeConsentChallenge();
  const events = [];
  const finalResponse = new Response(JSON.stringify({ releaseId: challenge.skill.releaseId }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  let resolveCount = 0;

  const response = await resolveAgentSkillRuntimeWithDeviceConsent({
    origin: "https://trelio.example",
    token: "paired-device-token",
    companyId: challenge.company.id,
    projectId: null,
    skillId: challenge.skill.id,
    releaseId: challenge.skill.releaseId,
  }, {
    requestFn: async (_origin, _token, pathname) => {
      assert.equal(pathname, "/api/agent-skills/runtime/resolve");
      resolveCount += 1;
      events.push(resolveCount === 1 ? "resolve-before-consent" : "resolve-after-consent");
      if (resolveCount === 1) {
        throw new TrelioApiError(
          409,
          "Device consent is required",
          null,
          "AGENT_SKILL_DEVICE_CONSENT_REQUIRED",
          { challenge },
        );
      }
      return finalResponse;
    },
    collectConsentFn: async (input) => {
      events.push("consent");
      assert.equal(input.challenge, challenge);
      assert.equal(input.releaseId, challenge.skill.releaseId);
    },
  });

  assert.equal(response, finalResponse);
  // Package/cache work lives in the caller and cannot begin until the consent
  // helper returns the response from the second exact live resolve.
  events.push("package-access");
  assert.deepEqual(events, [
    "resolve-before-consent",
    "consent",
    "resolve-after-consent",
    "package-access",
  ]);
});

test("encrypted runtime is locally inspected before consent and then resolved again", async () => {
  const challenge = buildCompanyRuntimeConsentChallenge();
  const preview = {
    artifact: { contentProtection: "company_e2ee_v1" },
    trust: { requiresDeviceConsent: true, consentId: null },
    consentChallenge: challenge,
  };
  const finalResponse = new Response(JSON.stringify({
    artifact: { contentProtection: "company_e2ee_v1" },
    trust: { requiresDeviceConsent: true, consentId: crypto.randomUUID() },
  }), { status: 200, headers: { "content-type": "application/json" } });
  const events = [];
  let resolveCount = 0;

  const response = await resolveAgentSkillRuntimeWithDeviceConsent({
    origin: "https://trelio.example",
    token: "paired-device-token",
    companyId: challenge.company.id,
    projectId: null,
    skillId: challenge.skill.id,
    releaseId: challenge.skill.releaseId,
  }, {
    requestFn: async () => {
      resolveCount += 1;
      events.push(resolveCount === 1 ? "encrypted-preview" : "resolve-after-consent");
      return resolveCount === 1
        ? new Response(JSON.stringify(preview), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        : finalResponse;
    },
    prepareEncryptedConsentFn: async (input) => {
      events.push("decrypt-inspect-consent");
      assert.deepEqual(input.rawResolution.consentChallenge, challenge);
      assert.equal(input.releaseId, challenge.skill.releaseId);
    },
  });

  assert.equal(response, finalResponse);
  assert.deepEqual(events, [
    "encrypted-preview",
    "decrypt-inspect-consent",
    "resolve-after-consent",
  ]);
});

test("plain platform runtime hydrates an encrypted company connection locally", async () => {
  const companyId = "11111111-1111-4111-8111-111111111111";
  const encryptedConfig = {
    $trelioE2ee: {
      v: 1,
      id: "22222222-2222-4222-8222-222222222222",
      field: "config_json",
    },
  };
  const rawResolution = {
    company: { id: companyId, slug: "encrypted-company", name: "Encrypted Company" },
    artifact: { contentProtection: "plain", manifest: {} },
    trust: {
      level: "platform_verified",
      artifactLevel: "platform_verified",
      requiresDeviceConsent: false,
      consentId: null,
    },
    companyConnection: {
      id: "33333333-3333-4333-8333-333333333333",
      status: "configured",
      configured: true,
      config: encryptedConfig,
      secretBindings: [],
    },
  };
  const companyEncryption = { ready: true };
  let hydrationCount = 0;

  const hydrated = await hydrateEncryptedAgentSkillRuntimeResolution({
    rawResolution,
    origin: "https://trelio.example",
    token: "paired-device-token",
    companyId,
  }, {
    ensureCompanyEncryptionContextFn: async (input) => {
      assert.deepEqual(input.company, rawResolution.company);
      return companyEncryption;
    },
    hydrateCompanyJsonFn: async (input) => {
      hydrationCount += 1;
      assert.equal(input.companyEncryption, companyEncryption);
      return {
        ...input.value,
        companyConnection: {
          ...input.value.companyConnection,
          config: { allowAutonomous: true },
        },
      };
    },
  });

  assert.equal(hydrationCount, 1);
  assert.equal(hydrated.companyEncryption, companyEncryption);
  assert.deepEqual(hydrated.rawResolution.companyConnection.config, {
    allowAutonomous: true,
  });
  assert.equal(hydrated.rawResolution.encryptedManifestEntityId, undefined);

  await assert.rejects(
    hydrateEncryptedAgentSkillRuntimeResolution({
      rawResolution: {
        ...rawResolution,
        companyConnection: {
          ...rawResolution.companyConnection,
          config: {
            $trelioE2ee: {
              ...encryptedConfig.$trelioE2ee,
              field: "description_json",
            },
          },
        },
      },
      origin: "https://trelio.example",
      token: "paired-device-token",
      companyId,
    }, {
      ensureCompanyEncryptionContextFn: async () => companyEncryption,
      hydrateCompanyJsonFn: async ({ value }) => value,
    }),
    /некорректную E2EE binding runtime resolution/u,
  );

  await assert.rejects(
    hydrateEncryptedAgentSkillRuntimeResolution({
      rawResolution: {
        ...rawResolution,
        trust: {
          level: "company_unverified",
          artifactLevel: "company_unverified",
          requiresDeviceConsent: true,
          consentId: "44444444-4444-4444-8444-444444444444",
        },
      },
      origin: "https://trelio.example",
      token: "paired-device-token",
      companyId,
    }, {
      ensureCompanyEncryptionContextFn: async () => companyEncryption,
      hydrateCompanyJsonFn: async ({ value }) => value,
    }),
    /некорректную E2EE binding runtime resolution/u,
  );
});

test("bridge maps parent and related contexts to stable read-only paths", () => {
  const contexts = buildRunContextSpecifications(runId, {
    company: { workspaceId: companyWorkspaceId, head: companyHead },
    related: [{
      workspaceId: relatedWorkspaceId,
      head: relatedHead,
      scopeType: "task",
      scopeKey: "task:with/slash",
    }],
  });

  assert.equal(contexts.length, 2);
  assert.deepEqual(contexts.map((context) => context.dependencyKind), ["company", "related"]);
  assert.equal(contexts[0].relativeDirectory, path.join("context", "company"));
  assert.equal(
    contexts[1].relativeDirectory,
    path.join("context", "related", relatedWorkspaceId),
    "untrusted scopeKey must not become a local path segment",
  );
  assert.equal(
    contexts[1].endpoint,
    `/api/agent-workspaces/runs/${runId}/context/related/${relatedWorkspaceId}/bundle`,
  );
});

test("bridge rejects duplicate workspace ids and malformed pinned heads", () => {
  assert.throws(() => buildRunContextSpecifications(runId, {
    company: { workspaceId: companyWorkspaceId, head: companyHead },
    related: [{ workspaceId: companyWorkspaceId, head: relatedHead, scopeType: "company" }],
  }), /повторяется/);
  assert.throws(() => buildRunContextSpecifications(runId, {
    related: [{ workspaceId: relatedWorkspaceId, head: "main", scopeType: "task" }],
  }), /Git head/);
});

test("persistent root removes only stale dependency contexts from the previous Run", async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-context-reconcile-"));
  const contextDirectory = path.join(temporaryDirectory, "context");
  const projectDirectory = path.join(contextDirectory, "project");
  const currentRelatedDirectory = path.join(contextDirectory, "related", relatedWorkspaceId);
  const staleRelatedWorkspaceId = "44444444-4444-4444-8444-444444444444";
  const staleRelatedDirectory = path.join(contextDirectory, "related", staleRelatedWorkspaceId);

  try {
    await Promise.all([
      mkdir(path.join(contextDirectory, "company"), { recursive: true }),
      mkdir(projectDirectory, { recursive: true }),
      mkdir(currentRelatedDirectory, { recursive: true }),
      mkdir(staleRelatedDirectory, { recursive: true }),
    ]);
    await Promise.all([
      writeFile(path.join(contextDirectory, "company", "old.md"), "old company\n"),
      writeFile(path.join(projectDirectory, "current.md"), "current project\n"),
      writeFile(path.join(currentRelatedDirectory, "current.md"), "current related\n"),
      writeFile(path.join(staleRelatedDirectory, "old.md"), "old related\n"),
      writeFile(path.join(contextDirectory, "agent-instructions.md"), "authority\n"),
      writeFile(path.join(contextDirectory, "index.json"), "{}\n"),
    ]);

    if (process.platform !== "win32") {
      await Promise.all([
        chmod(path.join(contextDirectory, "company", "old.md"), 0o444),
        chmod(path.join(contextDirectory, "company"), 0o555),
        chmod(path.join(staleRelatedDirectory, "old.md"), 0o444),
        chmod(staleRelatedDirectory, 0o555),
      ]);
    }

    const specifications = buildRunContextSpecifications(runId, {
      project: {
        workspaceId: companyWorkspaceId,
        head: companyHead,
        scopeType: "project",
        scopeKey: "project",
      },
      related: [{
        workspaceId: relatedWorkspaceId,
        head: relatedHead,
        scopeType: "task",
        scopeKey: "task:current",
      }],
    });
    await reconcileMaterializedContextDirectories(temporaryDirectory, specifications);

    assert.equal(await pathExists(path.join(contextDirectory, "company")), false);
    assert.equal(await pathExists(staleRelatedDirectory), false);
    assert.equal(await pathExists(projectDirectory), true);
    assert.equal(await pathExists(currentRelatedDirectory), true);
    assert.equal(await pathExists(path.join(contextDirectory, "agent-instructions.md")), true);
    assert.equal(await pathExists(path.join(contextDirectory, "index.json")), true);
  } finally {
    if (process.platform !== "win32") {
      await execFileAsync("chmod", ["-R", "u+w", temporaryDirectory]).catch(() => undefined);
    }
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("context sync retains object-cache references only for current pinned revisions", () => {
  const currentContexts = [{
    workspaceId: relatedWorkspaceId,
    head: relatedHead,
  }];
  const currentObject = {
    workspaceId: relatedWorkspaceId,
    workspaceHead: relatedHead,
    filePath: "sources/current.pdf",
  };

  assert.deepEqual(retainCurrentContextObjects([
    currentObject,
    {
      workspaceId: relatedWorkspaceId,
      workspaceHead: companyHead,
      filePath: "sources/old-head.pdf",
    },
    {
      workspaceId: companyWorkspaceId,
      workspaceHead: companyHead,
      filePath: "sources/removed-context.pdf",
    },
  ], currentContexts), [currentObject]);
});

const verifyOpenWithLazyParentContext = async ({ codexGit = false } = {}) => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-lazy-open-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const environment = workspaceFixtureEnvironment(homeDirectory);
  const writableWorkspaceId = "44444444-4444-4444-8444-444444444444";
  const workingFolderDirectory = path.join(temporaryDirectory, "company-project");
  const sessionDirectory = codexGit ? workingFolderDirectory : path.join(workingFolderDirectory, "session");
  const defaultRoot = path.join(homeDirectory, "Trelio Workspaces", writableWorkspaceId);
  const folderLocalRoot = path.join(workingFolderDirectory, "workspaces", writableWorkspaceId);
  const rootDirectory = folderLocalRoot;
  const platformRulesRevisionId = "88888888-8888-4888-8888-888888888888";
  const platformRulesMarkdown = [
    "# Платформенные правила Agent Workspaces",
    "",
    "Маркер проверенного правила локальных ссылок.",
    "",
  ].join("\n");
  const platformRulesSha256 = createHash("sha256")
    .update(platformRulesMarkdown, "utf8")
    .digest("hex");
  const largeDigest = "d".repeat(64);
  const largePointer = [
    "version https://trelio.ru/spec/workspace-object/v1",
    `oid sha256:${largeDigest}`,
    `size ${757 * 1024 * 1024}`,
    "content-type application/pdf",
    "",
  ].join("\n");
  const primaryFiles = [
    ["sources/copy-of-one.bin", Buffer.from([0, 1, 2])],
    ["sources/one.bin", Buffer.from([0, 1, 2])],
    ["sources/two.bin", Buffer.from([0, 3, 4])],
    ["sources/removed.bin", Buffer.from([0, 5, 6])],
  ].map(([filePath, bytes]) => {
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const pointer = `version https://trelio.ru/spec/workspace-object/v1\noid sha256:${sha256}\nsize ${bytes.length}\ncontent-type application/octet-stream\n`;
    return { filePath, bytes, sha256, pointer };
  });
  const [baseExport, companyExport] = await Promise.all([
    createExportBundle(path.join(temporaryDirectory, "base"), {
      "WORKSPACE_CONTEXT.md": "# Task context\n",
      ...Object.fromEntries(primaryFiles.map(file => [file.filePath, file.pointer])),
    }),
    createExportBundle(path.join(temporaryDirectory, "company"), {
      "WORKSPACE_CONTEXT.md": "# Company context\n",
      "sources/large-parent.pdf": largePointer,
    }),
  ]);
  const seenUrls = [];
  let compatibilityRequests = 0;
  let denyObjectRead = false;
  let serverError = null;

  const server = createServer(async (request, response) => {
    try {
      seenUrls.push(request.url || "");
      const signedFile = primaryFiles.find(file => request.url === `/signed-main-object/${file.sha256}`);
      if (signedFile) {
        assert.equal(request.headers.authorization, undefined, "signed storage requests must not carry the Trelio token");
        response.setHeader("content-type", "application/octet-stream");
        response.end(signedFile.bytes);
        return;
      }

      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      assert.equal(request.headers.authorization, "Bearer integration-token");

      if (respondToPlainTestBridgeRouting(request, response)) return;
      if (request.url === "/api/agent-workspaces/bridge-compatibility") {
        compatibilityRequests += 1;
        response.setHeader("content-type", "application/json");
        const hasCurrentRules = (
          request.headers["x-trelio-agent-rules-sha256"]
          === platformRulesSha256
        );
        response.end(JSON.stringify({
          supported: true,
          minimumVersion: PLUGIN_VERSION,
          agentRules: {
            status: hasCurrentRules ? "current" : "update_required",
            revisionId: platformRulesRevisionId,
            version: 1,
            sha256: platformRulesSha256,
            ...(hasCurrentRules ? {} : { rulesMarkdown: platformRulesMarkdown }),
          },
        }));
        return;
      }

      if (request.url?.startsWith("/api/agent-workspaces/encryption/runtime?")) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          suite: "trelio-e2ee-v1",
          state: "plain",
          company: testCompany,
        }));
        return;
      }

      if (
        request.method === "GET"
        && request.url === `/api/agent-workspaces/workspaces/${writableWorkspaceId}`
      ) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          workspace: { id: writableWorkspaceId, acceptedHead: baseExport.head },
          company: testCompany,
          runs: [{
            id: runId,
            status: "running",
            initiatedByMemberId: testRunAuthor.memberId,
            initiatedByDisplayName: testRunAuthor.displayName,
            initiatedByUsername: testRunAuthor.username,
          }],
        }));
        return;
      }

      if (
        request.method === "POST"
        && request.url === `/api/agent-workspaces/workspaces/${writableWorkspaceId}/runs`
      ) {
        const startPayload = JSON.parse(
          (await readRequestBody(request)).toString("utf8"),
        );
        assert.equal(startPayload.platformRulesSha256, platformRulesSha256);
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          run: {
            id: runId,
            initiatedByMemberId: testRunAuthor.memberId,
            leaseId: "55555555-5555-4555-8555-555555555555",
            fencingToken: 1,
            baseHead: baseExport.head,
            contextHeadsJson: {
              company: {
                workspaceId: companyWorkspaceId,
                head: companyExport.head,
                scopeType: "company",
                scopeKey: "company",
              },
            },
            agentInstructionsSnapshotJson: {
              // Backend может добавлять управляемые policy metadata без
              // обновления transport: bridge обязан материализовать exact
              // compiledMarkdown и не отбрасывать новую инструкцию.
              schemaVersion: 3,
              platform: {
                revisionId: platformRulesRevisionId,
                version: 1,
                sha256: platformRulesSha256,
                rulesMarkdown: platformRulesMarkdown,
              },
              company: null,
              project: null,
              followUpPolicy: {
                mode: "confirm",
                revisionId: null,
                version: 0,
                instructionsMarkdown: "Спроси пользователя перед созданием автопроверки.",
              },
              compiledMarkdown: [
                "# Рабочие правила агентов Trelio",
                "",
                platformRulesMarkdown.trim(),
                "",
                "## Плановые проверки агентом",
                "",
                "Спроси пользователя перед созданием автопроверки.",
                "",
              ].join("\n"),
            },
            userProfileSnapshotJson: {
              schemaVersion: 1,
              profile: {
                revisionId: "77777777-7777-4777-8777-777777777777",
                version: 3,
                instructionsMarkdown: "Пиши коротко.\n",
              },
              compiledMarkdown: "# Как агенту работать со мной\n\nПиши коротко.\n",
            },
          },
          workspace: { id: writableWorkspaceId },
          company: testCompany,
        }));
        return;
      }

      if (request.url === `/api/agent-workspaces/runs/${runId}/bundle`) {
        response.setHeader("content-type", "application/octet-stream");
        response.end(baseExport.bundle);
        return;
      }

      if (request.url === `/api/agent-workspaces/runs/${runId}/context/company/bundle`) {
        response.setHeader("content-type", "application/octet-stream");
        response.end(companyExport.bundle);
        return;
      }

      if (request.url === `/api/agent-workspaces/workspaces/${writableWorkspaceId}/runs/${runId}`) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ run: {
          id: runId, workspaceId: writableWorkspaceId, status: "running",
          leaseId: "55555555-5555-4555-8555-555555555555", fencingToken: 1, baseHead: baseExport.head,
        }, latestCheckpoint: null }));
        return;
      }

      const selected = primaryFiles.find(file => request.url === `/api/agent-workspaces/runs/${runId}/objects/${file.sha256}`);
      if (selected) {
        if (denyObjectRead) {
          response.writeHead(403);
          response.end("Run no longer permits reading this object.");
          return;
        }
        response.writeHead(302, { location: `/signed-main-object/${selected.sha256}` });
        response.end();
        return;
      }

      if (request.url?.includes("/objects/") || request.url?.includes("/context-objects/")) {
        throw new Error(`open must not request external object bytes: ${request.url}`);
      }

      response.statusCode = 404;
      response.end();
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  try {
    await mkdir(homeDirectory, { recursive: true });
    await mkdir(sessionDirectory, { recursive: true });
    const instructions = path.join(workingFolderDirectory, "AGENTS.md");
    let gitBefore;
    const readGitFacts = async () => Promise.all([
      runGit(workingFolderDirectory, ["for-each-ref"]).then(result => result.stdout),
      runGit(workingFolderDirectory, ["cat-file", "--batch-all-objects", "--batch-check"]).then(result => result.stdout),
      runGit(workingFolderDirectory, ["ls-files", "--stage", "-z"]).then(result => result.stdout),
    ]);
    if (codexGit) {
      await runGit(workingFolderDirectory, ["init"]);
      const setup = await prepareTrelioFolderOnboarding({
        folderPath: workingFolderDirectory,
        company: { name: testCompany.name, slug: testCompany.slug },
      });
      await applyTrelioFolderOnboarding(setup.plan.apply.arguments.parameters);
      // Codex can have historical Workspace paths and unrelated ordinary
      // outputs. New open repairs only the active ignore rule.
      const index = path.join(workingFolderDirectory, ".git", "fixture-index");
      const options = { env: { ...process.env, GIT_INDEX_FILE: index } };
      const oldName = "workspaces/old.txt";
      await mkdir(path.dirname(path.join(workingFolderDirectory, oldName)));
      await writeFile(path.join(workingFolderDirectory, oldName), "Old synthetic data\n");
      await writeFile(path.join(workingFolderDirectory, "output.txt"), "Ordinary local file\n");
      await runGit(workingFolderDirectory, ["add", "--force", "--", oldName, "output.txt"], options);
      const { stdout } = await runGit(workingFolderDirectory, ["write-tree"], options);
      await runGit(workingFolderDirectory, ["update-ref",
        "refs/codex/turn-diffs/captures/1/123e4567-e89b-12d3-a456-426614174000/base", stdout.trim()]);
      await rm(index);
      await rm(path.join(workingFolderDirectory, oldName));
      await writeFile(path.join(workingFolderDirectory, ".gitignore"), "# keep this rule\n!important.txt\n");
      gitBefore = await readGitFacts();
    } else {
      await writeFile(instructions, [
        "<!-- trelio-agent-workspaces:start -->",
        "## Trelio",
        "",
        "Папка привязана к компании «Bridge test company» (`bridge-test-company`). Это контекст работы, а не привязка Git-репозитория.",
        "<!-- trelio-agent-workspaces:end -->",
        "",
      ].join("\n"), "utf8");
    }
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const serverAddress = server.address();
    assert.ok(serverAddress && typeof serverAddress === "object");
    const origin = `http://127.0.0.1:${serverAddress.port}`;
    await writeTestCredential(homeDirectory, origin, environment);

    const open = (cwd) => execFileAsync(process.execPath, [
        bridgePath,
        "open",
        "--origin",
        origin,
        "--workspace",
        writableWorkspaceId,
      ],
      {
        // The command may run from a descendant shell. The nearest managed
        // onboarding binding, not the arbitrary cwd, owns `workspaces/`.
        cwd,
        encoding: "utf8",
        timeout: 10_000,
        env: environment,
      },
    );
    const opened = await open(sessionDirectory);

    assert.equal(
      await realpath(opened.stdout.trim()),
      await realpath(path.join(rootDirectory, "workspace")),
    );
    await assert.rejects(stat(defaultRoot), { code: "ENOENT" });
    if (codexGit) {
      assert.deepEqual(await readGitFacts(), gitBefore);
      assert.match(await readFile(path.join(workingFolderDirectory, ".gitignore"), "utf8"),
        /^# keep this rule\n!important\.txt\n[\s\S]*^\/workspaces\/$/mu);
      assert.equal(await readFile(path.join(workingFolderDirectory, "output.txt"), "utf8"), "Ordinary local file\n");
    }
    if (process.platform !== "win32") {
      assert.equal(
        (await stat(rootDirectory)).mode & 0o777,
        0o700,
        "a newly materialized root containing decrypted bytes stays owner-only",
      );
    }
    assert.equal(
      await readFile(path.join(rootDirectory, "workspace", "AGENTS.md"), "utf8"),
      AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN,
    );
    assert.match(
      AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN,
      /Native Fippo MCP и bundled bridge – единственный control\/data plane/u,
    );
    assert.match(
      AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN,
      /загружай только соответствующий reference.*не читай все references заранее/u,
    );
    assert.equal(
      await readFile(path.join(rootDirectory, "workspace", "CLAUDE.md"), "utf8"),
      AGENT_WORKSPACE_RUNTIME_CLAUDE_MARKDOWN,
    );
    assert.equal(
      await readFile(path.join(rootDirectory, "context", "user-profile.md"), "utf8"),
      "# Как агенту работать со мной\n\nПиши коротко.\n",
    );
    assert.match(
      await readFile(path.join(rootDirectory, "context", "agent-instructions.md"), "utf8"),
      /Маркер проверенного правила локальных ссылок/u,
    );
    assert.match(
      await readFile(path.join(rootDirectory, "context", "agent-instructions.md"), "utf8"),
      /Спроси пользователя перед созданием автопроверки/u,
    );
    const contextIndex = JSON.parse(
      await readFile(path.join(rootDirectory, "context", "index.json"), "utf8"),
    );
    const runMetadata = JSON.parse(
      await readFile(path.join(rootDirectory, ".trelio-run.json"), "utf8"),
    );
    assert.deepEqual(runMetadata.runAuthor, testRunAuthor);
    assert.equal(contextIndex.userProfile.profile.revisionId, "77777777-7777-4777-8777-777777777777");
    assert.equal(
      await readFile(path.join(rootDirectory, "context", "worklog-format.md"), "utf8"),
      AGENT_WORKSPACE_WORKLOG_FORMAT_MARKDOWN,
    );
    assert.equal(
      await realpath(contextIndex.worklogFormat.path),
      await realpath(path.join(rootDirectory, "context", "worklog-format.md")),
    );
    assert.match(AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN, /plan_my_agent_profile_update/u);
    assert.match(AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN, /user-profile\.md/u);
    assert.match(
      AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN,
      /Комментарий, статус, checklist и control задачи являются отдельными user-decision flows/u,
    );
    assert.equal(
      await getGitStatus(path.join(rootDirectory, "workspace")),
      "",
      "runtime control files must not make the Run dirty",
    );
    assert.equal(
      (await runGit(path.join(rootDirectory, "workspace"), ["status", "--porcelain"])).stdout,
      "",
      "the runtime worklog format must stay outside accepted Git",
    );
    assert.equal(
      (await runGit(path.join(rootDirectory, "workspace"), [
        "ls-files",
        "--",
        "AGENTS.md",
        "CLAUDE.md",
      ])).stdout,
      "",
      "format-v4 accepted Git must not track runtime control files",
    );
    assert.equal(
      await readFile(
        path.join(rootDirectory, "context", "company", "sources", "large-parent.pdf"),
        "utf8",
      ),
      largePointer,
    );
    assert.equal(
      seenUrls.filter((url) => url.includes("/objects/") || url.includes("/context-objects/")).length,
      0,
    );
    const cwd = path.join(rootDirectory, "workspace");
    for (const file of primaryFiles) assert.equal(await readFile(path.join(cwd, file.filePath), "utf8"), file.pointer);
    const inventoryPath = path.join(rootDirectory, "context", "workspace-files.json");
    const inventory = JSON.parse(await readFile(inventoryPath, "utf8"));
    assert.deepEqual(inventory.files.map(file => file.filePath).sort(), primaryFiles.map(file => file.filePath).sort());

    if (!codexGit) {
      const fetchFiles = (...args) => execFileAsync(process.execPath, [bridgePath, "files", "fetch", ...args], {
        cwd, env: environment, encoding: "utf8", timeout: 8000,
      }).then(result => JSON.parse(result.stdout));
      const [copy, one, two, removed] = primaryFiles;
      assert.deepEqual(await fetchFiles("--path", one.filePath), { fetched: 1, skipped: [], pending: 3 });
      assert.deepEqual(await readFile(path.join(cwd, one.filePath)), one.bytes);
      denyObjectRead = true;
      await assert.rejects(fetchFiles("--path", copy.filePath), /Run no longer permits reading this object/u);
      denyObjectRead = false;
      assert.equal(await readFile(path.join(cwd, copy.filePath), "utf8"), copy.pointer,
        "cached bytes still need a live authorization for this Run");
      assert.equal(await readFile(path.join(cwd, two.filePath), "utf8"), two.pointer);
      const partiallyHydrated = JSON.parse(await readFile(path.join(rootDirectory, ".trelio-run.json"), "utf8"));
      assert.equal(await getGitStatus(cwd, partiallyHydrated.objects), "");
      // Fetch-all uses the same Run and must respect an already removed
      // local path, even while the deletion is staged in the index.
      await runGit(cwd, ["rm", "--", removed.filePath]);
      assert.deepEqual(await fetchFiles("--all"), { fetched: 2, skipped: [removed.filePath], pending: 1 });
      // A matching working pointer also cannot override a staged deletion.
      await writeFile(path.join(cwd, removed.filePath), removed.pointer);
      assert.deepEqual(await fetchFiles("--all"), { fetched: 0, skipped: [removed.filePath], pending: 1 });
      assert.equal(await readFile(path.join(cwd, removed.filePath), "utf8"), removed.pointer);
      assert.deepEqual(await readFile(path.join(cwd, copy.filePath)), copy.bytes);
      assert.deepEqual(await readFile(path.join(cwd, two.filePath)), two.bytes);
      assert.deepEqual(seenUrls.filter(url => url.startsWith("/signed-main-object/")).map(url => url.split("/").at(-1)),
        [one.sha256, two.sha256]);
    }
    await assert.rejects(
      open(temporaryDirectory),
      /незавершённый Agent Run/u,
      "the bridge must reuse the first root outside its binding cwd",
    );
    assert.equal(
      compatibilityRequests,
      3,
      "fresh compatibility is required for each open",
    );
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (process.platform !== "win32") {
      await execFileAsync("chmod", ["-R", "u+w", temporaryDirectory]).catch(() => undefined);
    }
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
};

test("bridge open defers main and related objects, then fetches one main file or the remainder", {
  timeout: 30_000,
}, () => verifyOpenWithLazyParentContext());

test("bridge open repairs the ignore rule in the bound Codex folder despite existing snapshots", {
  timeout: 15_000,
}, () => verifyOpenWithLazyParentContext({ codexGit: true }));

test("open and heartbeat complete while background retention is still stalled", {
  timeout: 30_000,
}, async (t) => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-open-retention-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const environment = workspaceFixtureEnvironment(homeDirectory);
  const configDirectory = resolveWorkspaceBridgeConfigDirectory({ environment, homeDirectory });
  const workspaceId = "41414141-4141-4141-8141-414141414141";
  const otherWorkspaceId = "42424242-4242-4242-8242-424242424242";
  const otherRoot = path.join(temporaryDirectory, "retained-root");
  const exported = await createExportBundle(path.join(temporaryDirectory, "export"), {
    "WORKSPACE_CONTEXT.md": "# Opened before optional retention\n",
  });
  const run = { id: runId, workspaceId, status: "running", leaseId: relatedWorkspaceId,
    fencingToken: 2, baseHead: exported.head, draftHead: null, contextHeadsJson: {},
    agentInstructionsSnapshotJson: { compiledMarkdown: "# Pinned instructions\n" },
    userProfileSnapshotJson: { compiledMarkdown: "# Pinned profile\n" } };
  let claims = 0;
  let stalledReads = 0;
  let markStalled;
  const cleanupStalled = new Promise((resolve) => { markStalled = resolve; });
  let heartbeats = 0;
  let serverError;
  const sockets = new Set();
  const server = createServer((request, response) => {
    try {
      response.setHeader("content-type", "application/json");
      if (respondToPlainTestBridgeRouting(request, response)) return;
      if (request.url === "/api/agent-workspaces/bridge-compatibility") {
        response.end(JSON.stringify(buildTestBridgeCompatibility(request))); return;
      }
      if (request.url?.startsWith("/api/agent-workspaces/encryption/runtime?")) {
        response.end(JSON.stringify({ suite: "trelio-e2ee-v1", state: "plain", company: testCompany })); return;
      }
      if (request.url === `/api/agent-workspaces/workspaces/${otherWorkspaceId}`) {
        // Keep this response open until after the foreground heartbeat. A
        // timed-out inline cleanup cannot pass this assertion by returning fast.
        stalledReads++;
        response.write("{\"runs\":[");
        markStalled(response);
        return;
      }
      if (request.url === `/api/agent-workspaces/workspaces/${workspaceId}`) {
        response.end(JSON.stringify({ workspace: { id: workspaceId, acceptedHead: exported.head },
          company: testCompany, runs: [run], checkpoints: [] })); return;
      }
      if (request.url === `/api/agent-workspaces/runs/${runId}/claim`) {
        claims++; response.end(JSON.stringify(run)); return;
      }
      if (request.url === `/api/agent-workspaces/runs/${runId}/bundle`) {
        response.setHeader("content-type", "application/vnd.git.bundle");
        response.end(exported.bundle); return;
      }
      if (request.url === `/api/agent-workspaces/runs/${runId}/heartbeat`) {
        heartbeats++; response.end(JSON.stringify(run)); return;
      }
      response.statusCode = 404; response.end();
    } catch (error) { serverError = error; response.statusCode = 500; response.end(); }
  });
  server.on("connection", (socket) => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
    if (process.platform !== "win32") await execFileAsync("chmod", ["-R", "u+w", temporaryDirectory]);
    await rm(temporaryDirectory, { recursive: true, force: true });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  await writeTestCredential(homeDirectory, origin, environment);
  await mkdir(path.join(otherRoot, "workspace"), { recursive: true });
  await runGit(path.join(otherRoot, "workspace"), ["init", "--initial-branch=main"]);
  const originalMetadata = JSON.stringify({ schemaVersion: 3, origin,
    workspaceId: otherWorkspaceId, runId: companyWorkspaceId,
    workspaceDirectory: path.join(otherRoot, "workspace") });
  await writeFile(path.join(otherRoot, ".trelio-run.json"), originalMetadata);
  await writePrivateJsonFile(path.join(configDirectory, "runs.json"), { schemaVersion: 1, roots: [otherRoot] });
  const executionOptions = { cwd: temporaryDirectory, encoding: "utf8", env: environment,
    timeout: 12_000, windowsHide: true };
  const opened = await execFileAsync(process.execPath, [bridgePath, "open", "--origin", origin,
    "--workspace", workspaceId, "--run", runId], executionOptions);
  const directory = opened.stdout.trim();
  const blockedResponse = await cleanupStalled;
  assert.equal(opened.stderr, "");
  assert.equal(claims, 1);
  assert.equal(stalledReads, 1, "the real retention HTTP body must have stalled");
  assert.equal(await readFile(path.join(directory, "WORKSPACE_CONTEXT.md"), "utf8"),
    "# Opened before optional retention\n");
  assert.equal(await readFile(path.join(otherRoot, ".trelio-run.json"), "utf8"), originalMetadata);
  assert.equal(blockedResponse.destroyed, false, "open already returned with retention still waiting");
  await execFileAsync(process.execPath, [bridgePath, "heartbeat"], { ...executionOptions, cwd: directory });
  assert.equal(heartbeats, 1, "the opened lease is usable without another open or plugin toggle");
  assert.equal(claims, 1);
  assert.equal(blockedResponse.destroyed, false, "heartbeat did not wait for retention either");
  blockedResponse.destroy();

  const cleanupStatePath = path.join(configDirectory, "automatic-cleanup.json");
  const cleanupLockPath = path.join(configDirectory, "workspace-open-locks", "automatic-cleanup.lock");
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await pathExists(cleanupStatePath) && !(await pathExists(cleanupLockPath))) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(await pathExists(cleanupLockPath), false, "the detached fixture finished before teardown");
  const state = JSON.parse(await readFile(cleanupStatePath, "utf8"));
  assert.equal(state.lastSuccessfulAtByOrigin[origin], undefined,
    "a failed Workspace read cannot publish the daily success marker");
  assert.ok(state.progressByOrigin[origin].retryAfter > Date.now());
  assert.ifError(serverError);
});

// The recovery variant runs at most sixteen sequential real bridge children.
// Budget their unchanged individual deadlines plus fixture setup/cleanup;
// a slow Windows process start must not cancel valid later recovery evidence.
const legacyLayoutChildTimeoutMs = 10_000;
for (const recoverDirtyLegacy of [false, true]) test(`legacy layout migration ignores only safe OS metadata and reports exact blockers (${recoverDirtyLegacy ? "automatic recovery" : "clean sibling"})`, {
  timeout: 16 * legacyLayoutChildTimeoutMs + 20_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-legacy-layout-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const childEnvironment = workspaceFixtureEnvironment(homeDirectory);
  const workspaceId = "41414141-4141-4141-8141-414141414141";
  const legacyRunId = "42424242-4242-4242-8242-424242424242";
  const targetRunId = "43434343-4343-4343-8343-434343434343";
  const contextOnlyRunId = "45454545-4545-4545-8545-454545454545";
  const unknownRunId = "46464646-4646-4646-8646-464646464646";
  const expiredRunId = "47474747-4747-4747-8747-474747474747";
  const expiredResidueRunId = "48484848-4848-4848-8848-484848484848";
  const oldActivityAt = new Date(Date.now() - 72 * 60 * 60 * 1_000).toISOString();
  const expiredActivityAt = new Date().toISOString();
  const expiredCheckpoint = { id: "49494949-4949-4949-8949-494949494949", runId: expiredRunId };
  let expiredRunKnown = true;
  let expiredRunStatus = "expired";
  const targetExport = await createExportBundle(path.join(temporaryDirectory, "target"), {
    "WORKSPACE_CONTEXT.md": "# Migrated persistent workspace\n",
    "result.md": "new Run content\n",
  });
  let startCount = 0;
  let claimCount = 0;
  let serverError = null;

  const serializeRun = (id, status) => ({
    id,
    status,
    leaseId: "44444444-4444-4444-8444-444444444444",
    fencingToken: 1,
    baseHead: targetExport.head,
    draftHead: null,
    contextHeadsJson: {},
    agentInstructionsSnapshotJson: {
      schemaVersion: 1,
      company: null,
      project: null,
      compiledMarkdown: "# Рабочие правила агентов Trelio\n",
    },
    userProfileSnapshotJson: {
      schemaVersion: 1,
      profile: null,
      compiledMarkdown: "# Как агенту работать со мной\n",
    },
  });

  const server = createServer((request, response) => {
    try {
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      assert.equal(request.headers.authorization, "Bearer integration-token");
      response.setHeader("content-type", "application/json");

      if (respondToPlainTestBridgeRouting(request, response)) return;
      if (request.url === "/api/agent-workspaces/bridge-compatibility") {
        response.end(JSON.stringify(buildTestBridgeCompatibility(request)));
        return;
      }
      if (request.url?.startsWith("/api/agent-workspaces/encryption/runtime?")) {
        response.end(JSON.stringify({
          suite: "trelio-e2ee-v1",
          state: "plain",
          company: testCompany,
        }));
        return;
      }
      if (
        request.method === "GET"
        && request.url === `/api/agent-workspaces/workspaces/${workspaceId}`
      ) {
        response.end(JSON.stringify({
          workspace: { id: workspaceId, acceptedHead: targetExport.head },
          company: testCompany,
          runs: [
            serializeRun(legacyRunId, "accepted"),
            serializeRun(contextOnlyRunId, "running"),
            { ...serializeRun(expiredRunId, expiredRunStatus), updatedAt: expiredActivityAt },
            { ...serializeRun(expiredResidueRunId, "expired"), updatedAt: oldActivityAt },
          ],
          checkpoints: [],
        }));
        return;
      }
      if (
        request.method === "GET"
        && request.url === `/api/agent-workspaces/workspaces/${workspaceId}/runs/${expiredRunId}`
      ) {
        if (!expiredRunKnown) {
          response.statusCode = 404;
          response.end();
          return;
        }
        response.end(JSON.stringify({
          run: {
            ...serializeRun(expiredRunId, expiredRunStatus),
            workspaceId,
            updatedAt: expiredActivityAt,
          },
          latestCheckpoint: expiredCheckpoint,
        }));
        return;
      }
      if (
        request.method === "GET"
        && request.url === `/api/agent-workspaces/workspaces/${workspaceId}/runs/${expiredResidueRunId}`
      ) {
        response.end(JSON.stringify({
          run: {
            ...serializeRun(expiredResidueRunId, "expired"),
            workspaceId,
            updatedAt: oldActivityAt,
          },
          latestCheckpoint: null,
        }));
        return;
      }
      if (
        request.method === "GET"
        && request.url === `/api/agent-workspaces/workspaces/${workspaceId}/runs/${targetRunId}`
      ) {
        response.end(JSON.stringify({
          run: { ...serializeRun(targetRunId, "running"), workspaceId },
          latestCheckpoint: null,
        }));
        return;
      }
      if (
        request.method === "POST"
        && request.url === `/api/agent-workspaces/runs/${targetRunId}/claim`
      ) {
        claimCount += 1;
        response.end(JSON.stringify(serializeRun(targetRunId, "running")));
        return;
      }
      if (
        request.method === "POST"
        && request.url === `/api/agent-workspaces/workspaces/${workspaceId}/runs`
      ) {
        startCount += 1;
        response.end(JSON.stringify({
          run: serializeRun(targetRunId, "running"),
          workspace: { id: workspaceId, acceptedHead: targetExport.head },
          company: testCompany,
        }));
        return;
      }
      if (request.url === `/api/agent-workspaces/runs/${targetRunId}/bundle`) {
        response.setHeader("content-type", "application/vnd.git.bundle");
        response.end(targetExport.bundle);
        return;
      }
      response.statusCode = 404;
      response.end();
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  try {
    await mkdir(homeDirectory, { recursive: true });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const serverAddress = server.address();
    assert.ok(serverAddress && typeof serverAddress === "object");
    const origin = `http://127.0.0.1:${serverAddress.port}`;
    await writeTestCredential(homeDirectory, origin, childEnvironment);

    const rootDirectory = path.join(homeDirectory, "Trelio Workspaces", workspaceId);
    const legacyRoot = path.join(rootDirectory, legacyRunId);
    const legacyWorkspaceDirectory = path.join(legacyRoot, "workspace");
    await mkdir(legacyWorkspaceDirectory, { recursive: true });
    await runGit(legacyWorkspaceDirectory, ["init", "--initial-branch=trelio-candidate"]);
    await runGit(legacyWorkspaceDirectory, ["config", "user.name", "Trelio Bridge Test"]);
    await runGit(legacyWorkspaceDirectory, ["config", "user.email", "bridge-test@trelio.local"]);
    await writeFile(
      path.join(legacyWorkspaceDirectory, "WORKSPACE_CONTEXT.md"),
      "# Legacy Run\n",
      "utf8",
    );
    await runGit(legacyWorkspaceDirectory, ["add", "--all"]);
    await runGit(legacyWorkspaceDirectory, ["commit", "-m", "Legacy Run"]);
    const legacyHead = (await runGit(
      legacyWorkspaceDirectory,
      ["rev-parse", "HEAD"],
    )).stdout.trim();
    await writeFile(path.join(legacyRoot, ".trelio-run.json"), JSON.stringify({
      schemaVersion: 3,
      origin,
      workspaceId,
      runId: legacyRunId,
      workspaceDirectory: legacyWorkspaceDirectory,
      materializedHead: legacyHead,
      objects: [],
    }));
    const contextOnlyRoot = path.join(rootDirectory, contextOnlyRunId);
    const contextOnlyFile = path.join(contextOnlyRoot, "context", "project", "pinned.txt");
    await mkdir(path.dirname(contextOnlyFile), { recursive: true });
    await writeFile(contextOnlyFile, "old read-only context\n", "utf8");

    const command = [
      bridgePath, "open", "--origin", origin, "--workspace", workspaceId, "--run", targetRunId,
    ];
    const executionOptions = {
      cwd: temporaryDirectory,
      encoding: "utf8",
      timeout: legacyLayoutChildTimeoutMs,
      env: childEnvironment,
    };
    const readStructuredBridgeError = async () => {
      const error = await execFileAsync(process.execPath, command, executionOptions)
        .then(() => null, (value) => value);
      assert.ok(error);
      assert.match(error.stderr, /^Ошибка: \{/u);
      return JSON.parse(error.stderr.trim().slice("Ошибка: ".length));
    };

    await mkdir(path.join(rootDirectory, ".DS_Store"));
    const unsafeMetadataError = await readStructuredBridgeError();
    assert.equal(unsafeMetadataError.code, "TRELIO_WORKSPACE_LAYOUT_MIGRATION_BLOCKED");
    assert.deepEqual(unsafeMetadataError.details.blockingEntries, [{
      name: ".DS_Store",
      entryType: "directory",
      reasonCode: "SYSTEM_METADATA_NOT_REGULAR_FILE",
    }]);
    assert.equal(unsafeMetadataError.details.rootDirectory, rootDirectory);
    assert.equal(unsafeMetadataError.details.automaticChangesPerformed, false);
    assert.equal(startCount, 0, "unsafe metadata must fail before server Run creation");

    await rm(path.join(rootDirectory, ".DS_Store"), { recursive: true });
    await writeFile(path.join(rootDirectory, ".DS_Store"), Buffer.alloc(6 * 1024));
    await writeFile(path.join(rootDirectory, "keep-me.txt"), "user content\n", "utf8");
    const unknownEntryError = await readStructuredBridgeError();
    assert.equal(unknownEntryError.code, "TRELIO_WORKSPACE_LAYOUT_MIGRATION_BLOCKED");
    assert.deepEqual(unknownEntryError.details.blockingEntries, [{
      name: "keep-me.txt",
      entryType: "file",
      reasonCode: "UNRECOGNIZED_ENTRY",
    }]);
    assert.equal(startCount, 0, "unknown content must fail before server Run creation");

    await rm(path.join(rootDirectory, "keep-me.txt"));
    await mkdir(path.join(contextOnlyRoot, "workspace"));
    const missingMetadataError = await readStructuredBridgeError();
    assert.equal(missingMetadataError.code, "TRELIO_WORKSPACE_LAYOUT_MIGRATION_BLOCKED");
    assert.deepEqual(missingMetadataError.details.blockingEntries, [{
      name: contextOnlyRunId,
      entryType: "directory",
      reasonCode: "LEGACY_RUN_METADATA_NOT_FOUND",
    }]);
    assert.equal(missingMetadataError.details.automaticChangesPerformed, false);
    assert.equal(startCount, 0, "a writable legacy tree without metadata must remain blocked");
    await rm(path.join(contextOnlyRoot, "workspace"), { recursive: true });

    const unknownRoot = path.join(rootDirectory, unknownRunId);
    await mkdir(path.join(unknownRoot, "context"), { recursive: true });
    const unknownRunError = await readStructuredBridgeError();
    assert.equal(unknownRunError.code, "TRELIO_WORKSPACE_LAYOUT_MIGRATION_BLOCKED");
    assert.equal(unknownRunError.details.blockingEntries[0].name, unknownRunId);
    assert.equal(startCount, 0, "unknown Run identity must not be treated as terminal");
    await rm(unknownRoot, { recursive: true });

    const legacyMetadataPath = path.join(legacyRoot, ".trelio-run.json");
    const originalLegacyMetadata = await readFile(legacyMetadataPath, "utf8");
    await writeFile(legacyMetadataPath, JSON.stringify({
      ...JSON.parse(originalLegacyMetadata),
      runId: targetRunId,
    }));
    const mismatchedRun = await readStructuredBridgeError();
    assert.equal(mismatchedRun.details.blockingEntries[0].reasonCode, "LEGACY_RUN_ID_MISMATCH");
    await writeFile(legacyMetadataPath, originalLegacyMetadata);

    const expiredRoot = path.join(rootDirectory, expiredRunId);
    const expiredWorkspaceDirectory = path.join(expiredRoot, "workspace");
    await mkdir(expiredWorkspaceDirectory, { recursive: true });
    await runGit(expiredWorkspaceDirectory, ["init", "--initial-branch=trelio-candidate"]);
    await runGit(expiredWorkspaceDirectory, ["config", "user.name", "Trelio Bridge Test"]);
    await runGit(expiredWorkspaceDirectory, ["config", "user.email", "bridge-test@trelio.local"]);
    await writeFile(path.join(expiredWorkspaceDirectory, "old.md"), "old clean result\n");
    await runGit(expiredWorkspaceDirectory, ["add", "--all"]);
    await runGit(expiredWorkspaceDirectory, ["commit", "-m", "Old clean Run"]);
    const expiredHead = (await runGit(expiredWorkspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();
    await writeFile(path.join(expiredRoot, ".trelio-run.json"), JSON.stringify({
      schemaVersion: 3,
      origin,
      workspaceId,
      runId: expiredRunId,
      workspaceDirectory: expiredWorkspaceDirectory,
      baseHead: expiredHead,
      materializedHead: expiredHead,
      createdAt: oldActivityAt,
      objects: [],
    }));
    const expiredResidueFile = path.join(
      rootDirectory,
      expiredResidueRunId,
      "context",
      "pinned.txt",
    );
    await mkdir(path.dirname(expiredResidueFile), { recursive: true });
    await writeFile(expiredResidueFile, "retained read-only context\n");

    expiredRunKnown = false;
    const unknownMaterializedRun = await readStructuredBridgeError();
    assert.equal(unknownMaterializedRun.code, "TRELIO_WORKSPACE_LAYOUT_MIGRATION_BLOCKED", JSON.stringify(unknownMaterializedRun));
    assert.deepEqual(unknownMaterializedRun.details.blockingEntries, [{
      name: expiredRunId,
      entryType: "directory",
      reasonCode: "LEGACY_RUN_STATUS_UNKNOWN",
    }], JSON.stringify(unknownMaterializedRun));
    assert.equal(startCount, 0, "an unknown server Run cannot authorize migration");
    expiredRunKnown = true;
    await writeFile(path.join(expiredWorkspaceDirectory, "unsaved.txt"), "local draft\n");
    const dirtyLegacyRun = await readStructuredBridgeError();
    assert.equal(dirtyLegacyRun.code, "TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED");
    assert.equal(dirtyLegacyRun.details.runId, expiredRunId);
    assert.equal(dirtyLegacyRun.details.targetRunId, targetRunId);
    assert.equal(dirtyLegacyRun.details.reasonCode, "LOCAL_EXPIRED_RUN_REQUIRES_REVIEW");
    assert.equal(await readFile(path.join(expiredWorkspaceDirectory, "unsaved.txt"), "utf8"), "local draft\n");
    for (const status of ["running", "waiting_for_human", "review"]) {
      expiredRunStatus = status;
      const unfinishedLegacy = await readStructuredBridgeError();
      assert.equal(unfinishedLegacy.code, "TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED");
      assert.equal(unfinishedLegacy.details.runId, expiredRunId);
      assert.equal(unfinishedLegacy.details.targetRunId, targetRunId);
      assert.equal(unfinishedLegacy.details.reasonCode, "LOCAL_UNFINISHED_RUN_REQUIRES_REVIEW");
      assert.equal(claimCount, 0, "lifecycle review never claims a live legacy Run");
    }
    expiredRunStatus = "expired";
    await rm(path.join(expiredWorkspaceDirectory, "unsaved.txt"));
    assert.equal(startCount, 0, "unsafe legacy state must fail before server start");

    // A terminal legacy Run with real local work follows the ordinary
    // non-destructive recovery route. The agent can open the target elsewhere
    // and compare the delta without asking to move the old directory.
    await writeFile(path.join(legacyWorkspaceDirectory, "unsaved.txt"), "local draft\n");
    const terminalRecovery = await readStructuredBridgeError();
    assert.equal(terminalRecovery.code, "TRELIO_WORKSPACE_LOCAL_RECOVERY_REQUIRED");
    assert.equal(terminalRecovery.details.sourceDirectory, legacyRoot);
    assert.equal(terminalRecovery.details.sourceRunId, legacyRunId);
    assert.equal(terminalRecovery.details.targetRunId, targetRunId);
    assert.deepEqual(terminalRecovery.details.changes, ["?? unsaved.txt"]);
    assert.equal(terminalRecovery.details.sourceFilesMustRemainUntouched, true);
    assert.equal(await readFile(path.join(legacyWorkspaceDirectory, "unsaved.txt"), "utf8"), "local draft\n");
    await rm(path.join(legacyWorkspaceDirectory, "unsaved.txt"));
    assert.equal(startCount, 0, "recovery preflight must not create another Run");

    // A clean worktree can still contain unpublished commits. Opening a new
    // checkout must surface that history for comparison, not silently skip it.
    await writeFile(path.join(legacyWorkspaceDirectory, "committed-only.md"), "local commit\n");
    await runGit(legacyWorkspaceDirectory, ["add", "committed-only.md"]);
    await runGit(legacyWorkspaceDirectory, ["commit", "-m", "Local history"]);
    const committedRecovery = await readStructuredBridgeError();
    assert.equal(committedRecovery.code, "TRELIO_WORKSPACE_LOCAL_RECOVERY_REQUIRED");
    assert.deepEqual(committedRecovery.details.changes, ["DIVERGED_HISTORY"]);
    await runGit(legacyWorkspaceDirectory, ["reset", "--hard", legacyHead]);

    // The old bridge wrote these protected files outside Git. A newer
    // template must not make a clean historical checkout block its sibling.
    await mkdir(path.join(legacyWorkspaceDirectory, ".git", "info"), { recursive: true });
    await writeFile(path.join(legacyWorkspaceDirectory, ".git", "info", "exclude"),
      "AGENTS.md\nCLAUDE.md\nnotes.tmp\n", "utf8");
    await writeFile(path.join(legacyWorkspaceDirectory, "AGENTS.md"),
      "# Previous bridge template\n", "utf8");
    await writeFile(path.join(legacyWorkspaceDirectory, "CLAUDE.md"),
      "@AGENTS.md\n", "utf8");
    await writeFile(path.join(legacyWorkspaceDirectory, "notes.tmp"),
      "unique ignored work\n", "utf8");
    const ignoredRecovery = await readStructuredBridgeError();
    assert.equal(ignoredRecovery.code, "TRELIO_WORKSPACE_LOCAL_RECOVERY_REQUIRED");
    assert.deepEqual(ignoredRecovery.details.changes, ["IGNORED\tnotes.tmp"]);
    await rm(path.join(legacyWorkspaceDirectory, "notes.tmp"));

    // Keep the original clean-sibling scenario as well as ordinary MCP recovery
    // against the REAL bridge/Git/HTTP fixture. Neither may modify the old
    // checkout or the recent expired sibling with its durable checkpoint.
    const retainedDraft = path.join(legacyWorkspaceDirectory, "unsaved.txt");
    if (recoverDirtyLegacy) await writeFile(retainedDraft, "local draft already saved elsewhere\n");
    const opened = recoverDirtyLegacy ? await handleTrelioWorkspaceActionOperation(origin, {
      schemaVersion: 1, operation: "open", parameters: { workspaceId, runId: targetRunId },
      workingDirectory: temporaryDirectory,
    }, {
      runBridge: (requestOrigin, args, options) => execFileAsync(process.execPath,
        [bridgePath, ...args, "--origin", requestOrigin], { ...executionOptions, ...options }),
    }) : await execFileAsync(process.execPath, command, executionOptions);
    const recoveredWorkspaceDirectory = path.join(recoverDirtyLegacy
      ? terminalRecovery.details.suggestedDirectory : rootDirectory, "workspace");
    assert.equal(opened.stdout.trim(), recoveredWorkspaceDirectory);
    if (recoverDirtyLegacy) {
      assert.equal(opened.recovery.sourceDirectory, legacyRoot);
      assert.deepEqual(opened.recovery.changes, ["?? unsaved.txt"]);
      assert.equal(await readFile(retainedDraft, "utf8"), "local draft already saved elsewhere\n");
      assert.equal(await pathExists(path.join(rootDirectory, "workspace")), false);
    }
    assert.equal(await readFile(legacyMetadataPath, "utf8"), originalLegacyMetadata);
    assert.equal(startCount, 0, "an exact prepared Run must be claimed, not recreated");
    assert.equal(claimCount, 1);
    assert.equal((await stat(path.join(rootDirectory, ".DS_Store"))).size, 6 * 1024);
    assert.equal(
      await readFile(path.join(recoveredWorkspaceDirectory, "result.md"), "utf8"),
      "new Run content\n",
    );
    assert.equal(await pathExists(legacyRoot), true, "legacy Run history must remain untouched");
    assert.equal(await readFile(path.join(legacyWorkspaceDirectory, "AGENTS.md"), "utf8"),
      "# Previous bridge template\n");
    assert.equal(await pathExists(expiredRoot), true, "expired Run history must remain untouched");
    assert.equal(await readFile(path.join(expiredWorkspaceDirectory, "old.md"), "utf8"), "old clean result\n");
    assert.equal(await readFile(contextOnlyFile, "utf8"), "old read-only context\n");
    assert.equal(await readFile(expiredResidueFile, "utf8"), "retained read-only context\n");
    if (recoverDirtyLegacy) {
      let launches = 0;
      const continued = await handleTrelioWorkspaceActionOperation(origin, {
        schemaVersion: 1, operation: "open", parameters: { workspaceId, runId: targetRunId },
        workingDirectory: temporaryDirectory,
      }, {
        runBridge: (requestOrigin, args, options) => {
          launches++;
          return execFileAsync(process.execPath, [bridgePath, ...args, "--origin", requestOrigin],
            { ...executionOptions, ...options });
        },
      });
      assert.equal(continued.stdout.trim(), recoveredWorkspaceDirectory);
      assert.equal(continued.recovery, undefined, "the exact registered recovery is reused directly");
      assert.equal(launches, 1, "retained legacy data must not trigger recovery on every open");
      assert.equal(await readFile(retainedDraft, "utf8"), "local draft already saved elsewhere\n");
      assert.equal(await readFile(legacyMetadataPath, "utf8"), originalLegacyMetadata);
    }
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (process.platform !== "win32") {
      await execFileAsync("chmod", ["-R", "u+w", temporaryDirectory]).catch(() => undefined);
    }
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

// This fixture opens real Git workspaces fifteen times, including the deliberate
// concurrent-lock refusal. Preserve every 10s child deadline and budget their
// full chain plus setup/cleanup instead of cancelling valid Windows work at 20s.
const portableWorkspaceChildTimeoutMs = 10_000;
test("open bypasses a terminal legacy locator with no checkout for the existing bound checkout", {
  timeout: 7 * portableWorkspaceChildTimeoutMs + 20_000,
}, async (t) => {
  const temporaryDirectory = await realpath(await mkdtemp(path.join(os.tmpdir(), "trelio-missing-legacy-checkout-")));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const binding = path.join(temporaryDirectory, "bound folder");
  const workspaceId = "41414141-4141-4141-8141-414141414141";
  const legacyRunId = "42424242-4242-4242-8242-424242424242";
  const boundRunId = "43434343-4343-4343-8343-434343434343";
  const targetRunId = "44444444-4444-4444-8444-444444444444";
  const childEnvironment = workspaceFixtureEnvironment(homeDirectory);
  const { head, bundle } = await createExportBundle(path.join(temporaryDirectory, "export"), {
    "WORKSPACE_CONTEXT.md": "# Workspace\n",
  });
  const claimed = [];
  const exactReads = [];
  let legacyStatus = "running";
  let boundStatus = "running";
  const buildRun = (id, status) => ({
    id, workspaceId, status, baseHead: head, draftHead: null,
    leaseId: "45454545-4545-4545-8545-454545454545", fencingToken: 1,
    contextHeadsJson: {},
    agentInstructionsSnapshotJson: { schemaVersion: 1, compiledMarkdown: "# Working rules\n" },
    userProfileSnapshotJson: { schemaVersion: 1, compiledMarkdown: "# User profile\n" },
  });
  const workspaceUrl = `/api/agent-workspaces/workspaces/${workspaceId}`;
  const server = createServer((request, response) => {
    if (respondToPlainTestBridgeRouting(request, response)) return;
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/agent-workspaces/bridge-compatibility") {
      response.end(JSON.stringify(buildTestBridgeCompatibility(request)));
    } else if (request.url?.startsWith("/api/agent-workspaces/encryption/runtime?")) {
      response.end(JSON.stringify({ suite: "trelio-e2ee-v1", state: "plain", company: testCompany }));
    } else if (request.url === workspaceUrl) {
      response.end(JSON.stringify({
        workspace: { id: workspaceId, acceptedHead: head }, company: testCompany,
        // The legacy Run is old enough to require an exact native read.
        runs: [buildRun(boundRunId, boundStatus), buildRun(targetRunId, "running")], checkpoints: [],
      }));
    } else if (request.url === `${workspaceUrl}/runs/${legacyRunId}`) {
      exactReads.push(legacyStatus);
      response.end(JSON.stringify({ run: buildRun(legacyRunId, legacyStatus), latestCheckpoint: null }));
    } else if ([boundRunId, targetRunId].some(id => request.url === `/api/agent-workspaces/runs/${id}/claim`)) {
      const id = request.url.split("/").at(-2);
      claimed.push(id);
      response.end(JSON.stringify(buildRun(id, "running")));
    } else if (request.url === `/api/agent-workspaces/runs/${boundRunId}/bundle`) {
      response.setHeader("content-type", "application/vnd.git.bundle");
      response.end(bundle);
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(temporaryDirectory, { recursive: true, force: true });
  });
  await mkdir(homeDirectory);
  await mkdir(binding);
  await writeFile(path.join(binding, "AGENTS.md"),
    "<!-- trelio-agent-workspaces:start -->\n## Trelio\nПапка привязана к компании «Bridge test company» (`bridge-test-company`). Это контекст работы, а не привязка Git-репозитория.\n<!-- trelio-agent-workspaces:end -->\n");
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  await writeTestCredential(homeDirectory, origin, childEnvironment);
  const retainWorker = new URL("./fixtures/workspace-open-retention.mjs", import.meta.url);
  const open = (id, extra = []) => execFileAsync(process.execPath,
    ["--import", retainWorker.href, bridgePath, "open", "--origin", origin,
      "--workspace", workspaceId, "--run", id, ...extra],
    { cwd: binding, env: childEnvironment, encoding: "utf8", timeout: portableWorkspaceChildTimeoutMs });
  const boundWorkspace = path.join(binding, "workspaces", workspaceId, "workspace");
  assert.equal((await open(boundRunId)).stdout.trim(), boundWorkspace);
  boundStatus = "accepted";

  const legacyRoot = path.join(homeDirectory, "Trelio Workspaces", workspaceId);
  const backup = path.join(legacyRoot, "workspace-archive", "preserved.md");
  await mkdir(path.dirname(backup), { recursive: true });
  await writeFile(backup, "retained legacy copy\n");
  const metadataPath = path.join(legacyRoot, ".trelio-run.json");
  const legacyWorkspace = path.join(legacyRoot, "workspace");
  const metadata = JSON.stringify({
    schemaVersion: 3, origin, workspaceId, runId: legacyRunId,
    workspaceDirectory: legacyWorkspace, candidateHead: head, company: testCompany,
  });
  await writeFile(metadataPath, metadata, { mode: 0o600 });
  const readLegacyPermissions = async () => {
    if (process.platform !== "win32") return (await stat(metadataPath)).mode & 0o777;
    const icacls = path.join(process.env.SystemRoot, "System32", "icacls.exe");
    const { stdout } = await execFileAsync(icacls, [metadataPath], { windowsHide: true });
    return createHash("sha256").update(stdout).digest("hex");
  };
  const originalPermissions = await readLegacyPermissions();

  const missingCheckout = (error) => {
    const details = parseWorkspaceLayoutMigrationBlockedError(error.stderr, workspaceId)?.details;
    assert.equal(details?.rootDirectory, legacyRoot);
    assert.equal(details.automaticChangesPerformed, false);
    assert.deepEqual(details.blockingEntries, [
      { name: ".trelio-run.json", entryType: "file", reasonCode: "RUN_CHECKOUT_MISSING" },
    ]);
    return true;
  };
  await assert.rejects(open(targetRunId), missingCheckout);
  assert.deepEqual(exactReads, ["running"]);
  legacyStatus = "accepted";
  await assert.rejects(open(legacyRunId), missingCheckout);
  await assert.rejects(open(targetRunId, ["--dir", legacyRoot]), missingCheckout);
  const draftPath = path.join(legacyWorkspace, "local-only.md");
  await mkdir(legacyWorkspace);
  await writeFile(draftPath, "unsaved legacy work\n");
  await assert.rejects(open(targetRunId), missingCheckout, "an existing checkout without Git may contain edits");
  assert.equal(await readFile(draftPath, "utf8"), "unsaved legacy work\n");
  assert.deepEqual(claimed, [boundRunId], "every blocked open must stop before claim");
  await rm(legacyWorkspace, { recursive: true });

  assert.equal((await open(targetRunId)).stdout.trim(), boundWorkspace);
  assert.deepEqual(exactReads, ["running", "accepted"]);
  assert.deepEqual(claimed, [boundRunId, targetRunId]);
  assert.equal(await readFile(metadataPath, "utf8"), metadata);
  assert.equal(await readLegacyPermissions(), originalPermissions, "legacy metadata inspection must not rewrite its ACL");
  assert.equal(await readFile(backup, "utf8"), "retained legacy copy\n");
  await assert.rejects(lstat(legacyWorkspace), { code: "ENOENT" });
});

test("future Runs reuse one persistent Workspace folder and sync accepted head before start", {
  timeout: 15 * portableWorkspaceChildTimeoutMs + 20_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-persistent-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const childEnvironment = workspaceFixtureEnvironment(homeDirectory);
  const workspaceId = "44444444-4444-4444-8444-444444444444";
  const secondRunId = "55555555-5555-4555-8555-555555555555";
  const thirdRunId = "66666666-6666-4666-8666-666666666666";
  const fourthRunId = "12121212-1212-4212-8212-121212121212";
  const parallelRunId = "13131313-1313-4313-8313-131313131313";
  let thirdRunStatus = "running";
  const firstExport = await createExportBundle(path.join(temporaryDirectory, "first"), {
    "WORKSPACE_CONTEXT.md": "# Persistent workspace\n",
    "shared.md": "first accepted version\n",
  });
  const secondExport = await createExportBundle(path.join(temporaryDirectory, "second"), {
    "WORKSPACE_CONTEXT.md": "# Persistent workspace\n",
    "shared.md": "second accepted version\n",
    "reused.md": "same local folder\n",
  });
  const events = [];
  let acceptedHead = firstExport.head;
  let firstRunStatus = "running";
  let firstRunActivityAt = new Date().toISOString();
  let secondRunStatus = null;
  let omitSecondRunFromOverview = false;
  let startCount = 0;
  let serverError = null;
  let markFirstStartSeen;
  let releaseFirstStart;
  const firstStartSeen = new Promise((resolve) => {
    markFirstStartSeen = resolve;
  });
  const firstStartGate = new Promise((resolve) => {
    releaseFirstStart = resolve;
  });

  const serializeRun = (id, head, status, lifecycle = {}) => ({
    id,
    status,
    leaseId: id === runId
      ? "77777777-7777-4777-8777-777777777777"
      : "88888888-8888-4888-8888-888888888888",
    fencingToken: 1,
    baseHead: head,
    draftHead: null,
    contextHeadsJson: {},
    agentInstructionsSnapshotJson: {
      schemaVersion: 1,
      company: null,
      project: null,
      compiledMarkdown: "# Рабочие правила агентов Trelio\n",
    },
    userProfileSnapshotJson: {
      schemaVersion: 1,
      profile: null,
      compiledMarkdown: "# Как агенту работать со мной\n",
    },
    ...lifecycle,
  });

  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      assert.equal(request.headers.authorization, "Bearer integration-token");

      if (respondToPlainTestBridgeRouting(request, response)) return;
      if (request.url === "/api/agent-workspaces/bridge-compatibility") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(buildTestBridgeCompatibility(request)));
        return;
      }

      if (request.url?.startsWith("/api/agent-workspaces/encryption/runtime?")) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          suite: "trelio-e2ee-v1",
          state: "plain",
          company: testCompany,
        }));
        return;
      }

      if (
        request.method === "GET"
        && request.url === `/api/agent-workspaces/workspaces/${workspaceId}`
      ) {
        events.push("overview");
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          workspace: { id: workspaceId, acceptedHead },
          company: testCompany,
          runs: [
            serializeRun(runId, firstExport.head, firstRunStatus, {
              createdAt: firstRunActivityAt,
              updatedAt: firstRunActivityAt,
              lastHeartbeatAt: firstRunActivityAt,
              leaseExpiresAt: firstRunActivityAt,
            }),
            ...(secondRunStatus && !omitSecondRunFromOverview
              ? [serializeRun(secondRunId, secondExport.head, secondRunStatus)]
              : []),
          ],
          checkpoints: [],
        }));
        return;
      }

      if (
        request.method === "GET"
        && request.url === `/api/agent-workspaces/workspaces/${workspaceId}/runs/${runId}`
      ) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          run: {
            ...serializeRun(runId, firstExport.head, firstRunStatus, {
              lastHeartbeatAt: firstRunActivityAt,
              leaseExpiresAt: firstRunActivityAt,
              updatedAt: firstRunActivityAt,
            }),
            workspaceId,
          },
          latestCheckpoint: null,
        }));
        return;
      }

      if (
        request.method === "GET"
        && request.url === `/api/agent-workspaces/workspaces/${workspaceId}/runs/${secondRunId}`
      ) {
        events.push("exact-second-run");
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          run: {
            ...serializeRun(secondRunId, secondExport.head, secondRunStatus),
            workspaceId,
          },
          latestCheckpoint: null,
        }));
        return;
      }

      if (
        request.method === "GET"
        && request.url === `/api/agent-workspaces/workspaces/${workspaceId}/runs/${thirdRunId}`
      ) {
        events.push("exact-third-run");
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          run: { ...serializeRun(thirdRunId, secondExport.head, thirdRunStatus), workspaceId },
          latestCheckpoint: {
            id: "99999999-9999-4999-8999-999999999999",
            runId: thirdRunId,
            checkpointType: "draft",
            summary: "Resume this exact Run",
          },
        }));
        return;
      }

      if (
        request.method === "POST"
        && request.url === `/api/agent-workspaces/runs/${thirdRunId}/claim`
      ) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(serializeRun(thirdRunId, secondExport.head, "running")));
        return;
      }

      if (request.method === "GET"
        && request.url === `/api/agent-workspaces/workspaces/${workspaceId}/runs/${fourthRunId}`) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ run: { ...serializeRun(fourthRunId, secondExport.head, "running"), workspaceId }, latestCheckpoint: null }));
        return;
      }
      if (request.method === "POST" && request.url === `/api/agent-workspaces/runs/${fourthRunId}/claim`) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(serializeRun(fourthRunId, secondExport.head, "running")));
        return;
      }

      if (
        request.method === "POST"
        && request.url === `/api/agent-workspaces/workspaces/${workspaceId}/runs`
      ) {
        startCount += 1;
        events.push(`start-${startCount}`);
        if (startCount === 1) {
          markFirstStartSeen();
          await firstStartGate;
        }
        const currentRun = startCount === 1
          ? serializeRun(runId, firstExport.head, firstRunStatus)
          : startCount === 2
            ? serializeRun(secondRunId, secondExport.head, "running")
            : serializeRun(thirdRunId, secondExport.head, "running");
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          run: currentRun,
          workspace: { id: workspaceId, acceptedHead },
          company: testCompany,
        }));
        return;
      }

      if (request.url === `/api/agent-workspaces/workspaces/${workspaceId}/runs/${parallelRunId}`) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ run: { ...serializeRun(parallelRunId, firstExport.head, "running"), workspaceId }, latestCheckpoint: null }));
        return;
      }
      if (request.url === `/api/agent-workspaces/runs/${parallelRunId}/claim`) {
        events.push("claim-parallel");
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(serializeRun(parallelRunId, firstExport.head, "running")));
        return;
      }
      if (request.url === `/api/agent-workspaces/runs/${parallelRunId}/bundle`) {
        response.setHeader("content-type", "application/vnd.git.bundle");
        response.end(firstExport.bundle);
        return;
      }
      if (request.url === `/api/agent-workspaces/runs/${runId}/bundle`) {
        response.setHeader("content-type", "application/vnd.git.bundle");
        response.end(firstExport.bundle);
        return;
      }

      if (request.url === `/api/agent-workspaces/runs/${secondRunId}/bundle`) {
        response.setHeader("content-type", "application/vnd.git.bundle");
        response.end(secondExport.bundle);
        return;
      }

      if (request.url === `/api/agent-workspaces/runs/${thirdRunId}/bundle`) {
        response.setHeader("content-type", "application/vnd.git.bundle");
        response.end(secondExport.bundle);
        return;
      }
      if (request.url === `/api/agent-workspaces/runs/${fourthRunId}/bundle`) {
        response.setHeader("content-type", "application/vnd.git.bundle");
        response.end(secondExport.bundle);
        return;
      }

      if (
        request.url
        === `/api/agent-workspaces/workspaces/${workspaceId}/bundle?head=${secondExport.head}`
      ) {
        events.push("accepted-bundle");
        response.setHeader("content-type", "application/vnd.git.bundle");
        response.setHeader("x-trelio-accepted-head", secondExport.head);
        response.end(secondExport.bundle);
        return;
      }

      response.statusCode = 404;
      response.end();
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  try {
    await mkdir(homeDirectory, { recursive: true });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const serverAddress = server.address();
    assert.ok(serverAddress && typeof serverAddress === "object");
    const origin = `http://127.0.0.1:${serverAddress.port}`;
    await writeTestCredential(homeDirectory, origin, childEnvironment);
    const command = [
      bridgePath,
      "open",
      "--origin",
      origin,
      "--workspace",
      workspaceId,
    ];
    // Portable-Run fixtures use a file credential and their own HTTP server.
    // Cold compiling a Keychain helper inside each synthetic HOME is outside
    // this workflow; dedicated native Keychain cases below enable/check it.
    const executionOptions = {
      cwd: temporaryDirectory,
      encoding: "utf8",
      timeout: portableWorkspaceChildTimeoutMs,
      env: childEnvironment,
    };
    const expectedWorkspaceDirectory = path.join(
      homeDirectory,
      "Trelio Workspaces",
      workspaceId,
      "workspace",
    );

    const firstOpenPromise = execFileAsync(process.execPath, command, executionOptions);
    // A child that fails before the synthetic server start must reject this
    // fixture instead of leaving its barrier/server alive indefinitely.
    await Promise.race([firstStartSeen, firstOpenPromise.then(() => {
      throw new Error("Synthetic open completed before its start barrier");
    })]);
    try {
      await assert.rejects(
        execFileAsync(process.execPath, command, executionOptions),
        /уже открывается другим локальным процессом/u,
      );
      assert.equal(startCount, 1, "concurrent open must stop at the local lock");
    } finally {
      releaseFirstStart();
    }
    const firstOpen = await firstOpenPromise;
    assert.equal(firstOpen.stdout.trim(), expectedWorkspaceDirectory);
    assert.equal(
      await readFile(path.join(expectedWorkspaceDirectory, "shared.md"), "utf8"),
      "first accepted version\n",
    );
    assert.equal(
      await pathExists(path.join(homeDirectory, "Trelio Workspaces", workspaceId, runId)),
      false,
      "new layout must not create a per-Run directory",
    );
    const metadataPath = path.join(path.dirname(expectedWorkspaceDirectory), ".trelio-run.json");
    const beforeMetadata = await readFile(metadataPath, "utf8");
    const beforeMaterial = await readFile(path.join(expectedWorkspaceDirectory, "shared.md"), "utf8");
    await assert.rejects(
      execFileAsync(process.execPath, command, executionOptions),
      error => {
        const result = JSON.parse(error.stderr.trim().slice("Ошибка: ".length));
        assert.equal(result.code, "TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED");
        assert.equal(result.details.reasonCode, "LOCAL_UNFINISHED_RUN_REQUIRES_REVIEW");
        assert.equal(result.details.runId, runId);
        assert.equal(result.details.workspaceId, workspaceId);
        assert.equal(result.details.targetRunId, null);
        return true;
      },
    );
    assert.equal(await readFile(metadataPath, "utf8"), beforeMetadata);
    assert.equal(await readFile(path.join(expectedWorkspaceDirectory, "shared.md"), "utf8"), beforeMaterial);
    assert.equal(startCount, 1, "one local Workspace root permits only one active Run");

    // A prepared independent branch is different from an unqualified CLI
    // start/recovery. It gets its own checkout while even dirty live source
    // work and its exact lease metadata remain byte-for-byte untouched.
    await writeFile(path.join(expectedWorkspaceDirectory, "live-design.md"), "unfinished design\n");
    const parallel = await execFileAsync(process.execPath, [...command, "--run", parallelRunId], executionOptions);
    const parallelWorkspace = parallel.stdout.trim();
    assert.notEqual(parallelWorkspace, expectedWorkspaceDirectory);
    assert.match(path.basename(path.dirname(parallelWorkspace)), /^p-[A-Za-z0-9_-]{43}$/u);
    assert.equal(await readFile(metadataPath, "utf8"), beforeMetadata);
    assert.equal(await readFile(path.join(expectedWorkspaceDirectory, "live-design.md"), "utf8"), "unfinished design\n");
    assert.equal(await pathExists(path.join(parallelWorkspace, "live-design.md")), false);
    const reopened = await execFileAsync(process.execPath, [...command, "--run", parallelRunId], executionOptions);
    assert.equal(reopened.stdout.trim(), parallelWorkspace, "exact reopen must reuse its own branch");
    await assert.rejects(execFileAsync(process.execPath, [...command, "--run", parallelRunId,
      "--dir", path.dirname(expectedWorkspaceDirectory)], executionOptions), /TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED/u);
    assert.equal(startCount, 1, "opening a prepared parallel Run must not start or take over another Run");
    await rm(path.join(expectedWorkspaceDirectory, "live-design.md"));

    firstRunStatus = "expired";
    firstRunActivityAt = new Date().toISOString();
    await assert.rejects(
      execFileAsync(process.execPath, command, executionOptions),
      /TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED[\s\S]*prepare_agent_workspace_run\(runId\)/u,
      "a recent expired Run stays recoverable instead of being silently replaced",
    );
    assert.equal(startCount, 1, "recent expired Run must fail before a new server start");

    acceptedHead = secondExport.head;
    secondRunStatus = "running";
    const firstMetadataPath = path.join(
      homeDirectory,
      "Trelio Workspaces",
      workspaceId,
      ".trelio-run.json",
    );
    const firstMetadata = JSON.parse(await readFile(firstMetadataPath, "utf8"));
    const staleActivityAt = new Date(Date.now() - 49 * 60 * 60 * 1000).toISOString();
    firstRunActivityAt = staleActivityAt;
    await writeFile(firstMetadataPath, JSON.stringify({
      ...firstMetadata,
      automaticWorklogPath: `worklog/2026-09-14-run-${runId}.md`,
      createdAt: staleActivityAt,
      claimedAt: staleActivityAt,
      lastUsedAt: staleActivityAt,
    }));
    // A prior encrypted publish removes its own per-Run staging area.
    // Even an empty per-Run subdirectory still belongs to that upload.
    const cache = path.join(path.dirname(firstMetadataPath), ".encrypted-uploads");
    const upload = path.join(cache, runId);
    await mkdir(upload, { recursive: true, mode: 0o700 });
    await assert.rejects(execFileAsync(process.execPath, command, executionOptions),
      /TRELIO_WORKSPACE_RUN_RECLAIM_REQUIRED/u);
    assert.equal(startCount, 1);
    assert.deepEqual(await readdir(cache), [runId]);
    await rm(upload, { recursive: true });
    // The remaining empty parent is ordinary bridge layout. Leave it intact
    // and reuse the exact same root under the usual native and Git checks.
    const eventOffset = events.length;
    const secondOpen = await execFileAsync(process.execPath, command, executionOptions);
    assert.equal(secondOpen.stdout.trim(), expectedWorkspaceDirectory);
    assert.equal(
      await readFile(path.join(expectedWorkspaceDirectory, "shared.md"), "utf8"),
      "second accepted version\n",
    );
    assert.equal(
      await readFile(path.join(expectedWorkspaceDirectory, "reused.md"), "utf8"),
      "same local folder\n",
    );
    const secondEvents = events.slice(eventOffset);
    assert.ok(
      secondEvents.indexOf("accepted-bundle") < secondEvents.indexOf("start-2"),
      "accepted head must be downloaded before the next server Run is created",
    );
    const metadata = JSON.parse(await readFile(
      path.join(homeDirectory, "Trelio Workspaces", workspaceId, ".trelio-run.json"),
      "utf8",
    ));
    assert.equal(metadata.runId, secondRunId);
    assert.equal(metadata.baseHead, secondExport.head);
    assert.equal(
      Object.hasOwn(metadata, "automaticWorklogPath"),
      false,
      "a new Run in the persistent root must not inherit the previous Run worklog path",
    );
    assert.ok(Number.isFinite(Date.parse(metadata.lastUsedAt)));

    secondRunStatus = "accepted";
    await writeFile(path.join(expectedWorkspaceDirectory, "local-only.md"), "do not overwrite\n");
    await assert.rejects(
      execFileAsync(process.execPath, command, executionOptions),
      /TRELIO_WORKSPACE_LOCAL_RECOVERY_REQUIRED[\s\S]*несохранённые изменения завершённого Agent Run/u,
    );
    assert.equal(startCount, 2, "dirty reuse must fail before creating another server Run");
    assert.equal(
      await readFile(path.join(expectedWorkspaceDirectory, "local-only.md"), "utf8"),
      "do not overwrite\n",
    );
    await rm(path.join(expectedWorkspaceDirectory, "local-only.md"));
    await writeFile(
      path.join(expectedWorkspaceDirectory, "committed-only.md"),
      "clean working tree but unpublished commit\n",
    );
    await runGit(expectedWorkspaceDirectory, ["add", "committed-only.md"]);
    await runGit(expectedWorkspaceDirectory, ["commit", "-m", "Local unpublished commit"]);
    await assert.rejects(
      execFileAsync(process.execPath, command, executionOptions),
      /clean committed changes/u,
    );
    assert.equal(startCount, 2, "diverged clean history must also fail before server start");
    assert.equal(
      await readFile(path.join(expectedWorkspaceDirectory, "committed-only.md"), "utf8"),
      "clean working tree but unpublished commit\n",
    );
    await runGit(expectedWorkspaceDirectory, ["reset", "--hard", secondExport.head]);
    omitSecondRunFromOverview = true;
    const thirdOpen = await execFileAsync(process.execPath, command, executionOptions);
    assert.equal(thirdOpen.stdout.trim(), expectedWorkspaceDirectory);
    assert.equal(startCount, 3, "an older accepted Run must not block the next open");
    assert.ok(events.includes("exact-second-run"), "the bridge must verify the old Run by exact ID");
    const thirdMetadata = JSON.parse(await readFile(firstMetadataPath, "utf8"));
    assert.equal(thirdMetadata.runId, thirdRunId);
    const continued = await execFileAsync(process.execPath, [
      ...command,
      "--run",
      thirdRunId,
    ], executionOptions);
    assert.equal(continued.stdout.trim(), expectedWorkspaceDirectory);
    assert.ok(events.includes("exact-third-run"));
    const checkpoint = JSON.parse(await readFile(path.join(
      path.dirname(expectedWorkspaceDirectory), "context", "run-checkpoint.json",
    ), "utf8"));
    assert.equal(checkpoint.summary, "Resume this exact Run");
    thirdRunStatus = "accepted";
    await writeFile(path.join(expectedWorkspaceDirectory, "preserved-source.md"), "Unsaved source must stay\n");
    const recoveryFailure = await execFileAsync(process.execPath,
      [...command, "--run", fourthRunId], executionOptions).then(() => null, (error) => error);
    const recovery = parseWorkspaceLocalRecoveryRequiredError(recoveryFailure?.stderr, workspaceId, fourthRunId);
    assert.ok(recovery, "a new Run preserves a dirty terminal canonical source");
    const recoveryRoot = recovery.details.suggestedDirectory;
    await execFileAsync(process.execPath,
      [...command, "--run", fourthRunId, "--dir", recoveryRoot], executionOptions);
    const repeatedRecovery = await execFileAsync(process.execPath,
      [...command, "--run", fourthRunId], executionOptions);
    assert.equal(repeatedRecovery.stdout.trim(), path.join(recoveryRoot, "workspace"),
      "the old default path cannot keep forcing another recovery after a proven terminal-source handoff");
    assert.equal(await readFile(path.join(expectedWorkspaceDirectory, "preserved-source.md"), "utf8"), "Unsaved source must stay\n");
    const registry = JSON.parse(await readFile(path.join(resolveWorkspaceBridgeConfigDirectory({ environment: childEnvironment, homeDirectory }), "runs.json"), "utf8"));
    assert.equal(registry.roots.includes(path.dirname(expectedWorkspaceDirectory)), false);
    assert.equal(registry.retainedRoots.includes(path.dirname(expectedWorkspaceDirectory)), true);
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

// The full transfer/recovery chain has NINE sequential CLI invocations. Each
// retains its existing 10s deadline. The outer fixture also budgets Git and
// credential setup/cleanup: the former 20s total could cancel valid Windows
// work while no individual command had exceeded its own unchanged deadline.
test("blocker checkpoint transfers the exact draft and continuation state to another device", {
  timeout: 9 * portableWorkspaceChildTimeoutMs + 20_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-draft-resume-"));
  const firstHomeDirectory = path.join(temporaryDirectory, "home-first");
  const secondHomeDirectory = path.join(temporaryDirectory, "home-second");
  const firstRootDirectory = path.join(temporaryDirectory, "run-first");
  const secondRootDirectory = path.join(temporaryDirectory, "run-second");
  const draftRepository = path.join(temporaryDirectory, "draft-repository");
  const baseImportPath = path.join(temporaryDirectory, "base-import.bundle");
  const draftUploadPath = path.join(temporaryDirectory, "uploaded-draft.bundle");
  const draftExportPath = path.join(temporaryDirectory, "exported-draft.bundle");
  const writableWorkspaceId = "44444444-4444-4444-8444-444444444444";
  const firstLeaseId = "55555555-5555-4555-8555-555555555555";
  const secondLeaseId = "66666666-6666-4666-8666-666666666666";
  const checkpointId = "77777777-7777-4777-8777-777777777777";
  const draftCheckpointId = "88888888-8888-4888-8888-888888888888";
  const baseExport = await createExportBundle(path.join(temporaryDirectory, "base"), {
    "WORKSPACE_CONTEXT.md": "# Task context\n",
  });
  let draftHead = null;
  let firstDraftHead = null;
  let draftBundle = null;
  let draftCheckpointPayload = null;
  let blockerCheckpointPayload = null;
  let currentStatus = "running";
  let fencingToken = 1;
  let serverError = null;

  await mkdir(draftRepository, { recursive: true });
  await runGit(draftRepository, ["init", "--initial-branch=main"]);
  // Реальный backend уже хранит pinned base commit в bare repository. Fake
  // server импортирует его заранее, потому что draft bundle намеренно передаёт
  // только delta и перечисляет base commit как prerequisite.
  await writeFile(baseImportPath, baseExport.bundle);
  await runGit(draftRepository, [
    "fetch",
    baseImportPath,
    "+refs/trelio/exports/*:refs/remotes/base-export/*",
  ]);

  const serializeRun = () => ({
    id: runId,
    status: currentStatus,
    leaseId: fencingToken === 1 ? firstLeaseId : secondLeaseId,
    fencingToken,
    baseHead: baseExport.head,
    draftHead,
    contextHeadsJson: {},
    agentInstructionsSnapshotJson: {
      schemaVersion: 1,
      company: null,
      project: null,
      compiledMarkdown: "# Рабочие правила агентов Trelio\n",
    },
    userProfileSnapshotJson: {
      schemaVersion: 1,
      profile: null,
      compiledMarkdown: "# Как агенту работать со мной\n",
    },
  });

  const server = createServer(async (request, response) => {
    try {
      const body = request.method === "POST" ? await readRequestBody(request) : Buffer.alloc(0);
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      assert.equal(request.headers.authorization, "Bearer integration-token");

      if (respondToPlainTestBridgeRouting(request, response)) return;
      if (request.url === "/api/agent-workspaces/bridge-compatibility") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(buildTestBridgeCompatibility(request)));
        return;
      }


      if (request.url?.startsWith("/api/agent-workspaces/encryption/runtime?")) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          suite: "trelio-e2ee-v1",
          state: "plain",
          company: testCompany,
        }));
        return;
      }

      if (
        request.method === "POST"
        && request.url === `/api/agent-workspaces/workspaces/${writableWorkspaceId}/runs`
      ) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          run: serializeRun(),
          workspace: { id: writableWorkspaceId, acceptedHead: baseExport.head },
          company: testCompany,
        }));
        return;
      }

      if (request.url === `/api/agent-workspaces/runs/${runId}/heartbeat`) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          ...serializeRun(),
          leaseExpiresAt: new Date(Date.now() + 60_000).toISOString(),
        }));
        return;
      }

      if (
        request.method === "POST"
        && request.url === `/api/agent-workspaces/runs/${runId}/draft`
      ) {
        assert.ok(body.byteLength > 0, "blocker must upload a non-empty draft bundle");
        await writeFile(draftUploadPath, body);
        await runGit(draftRepository, [
          "fetch",
          draftUploadPath,
          "+refs/heads/trelio-candidate:refs/heads/draft",
        ]);
        draftHead = (await runGit(draftRepository, ["rev-parse", "refs/heads/draft"])).stdout.trim();
        assert.notEqual(draftHead, baseExport.head);
        firstDraftHead ||= draftHead;
        await runGit(draftRepository, [
          "update-ref",
          `refs/trelio/exports/${runId}`,
          draftHead,
        ]);
        await runGit(draftRepository, [
          "bundle",
          "create",
          draftExportPath,
          `refs/trelio/exports/${runId}`,
        ]);
        draftBundle = await readFile(draftExportPath);
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          run: {
            ...serializeRun(),
            draftUpdatedAt: new Date().toISOString(),
          },
          draft: { head: draftHead, baseHead: baseExport.head },
        }));
        return;
      }

      if (
        request.method === "POST"
        && request.url === `/api/agent-workspaces/runs/${runId}/checkpoints`
      ) {
        const checkpointPayload = JSON.parse(body.toString("utf8"));
        assert.equal(checkpointPayload.draftHead, draftHead);
        const isBlocker = checkpointPayload.checkpointType === "blocker";

        if (isBlocker) {
          blockerCheckpointPayload = checkpointPayload;
          assert.deepEqual(checkpointPayload.openQuestions, ["Какой вариант согласовать?"]);
          assert.equal(
            checkpointPayload.nextAction.instruction,
            "Выберите вариант, затем продолжите этот Run.",
          );
          currentStatus = "waiting_for_human";
        } else {
          assert.equal(checkpointPayload.checkpointType, "draft");
          assert.deepEqual(checkpointPayload.openQuestions, undefined);
          // NUL-delimited porcelain expands untracked directories so the
          // checkpoint and recovery envelope identify exact transferable files.
          assert.deepEqual(checkpointPayload.filesChanged, ["artifacts/decision.md"]);
          draftCheckpointPayload = checkpointPayload;
          assert.equal(currentStatus, "running");
        }
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          id: isBlocker ? checkpointId : draftCheckpointId,
          runId,
          checkpointType: checkpointPayload.checkpointType,
          candidateHead: draftHead,
          summary: checkpointPayload.summary,
          evidenceJson: [],
          filesChangedJson: checkpointPayload.filesChanged || [],
          openQuestionsJson: checkpointPayload.openQuestions,
          nextActionJson: checkpointPayload.nextAction,
          createdAt: new Date().toISOString(),
        }));
        return;
      }

      if (
        request.method === "GET"
        && request.url === `/api/agent-workspaces/workspaces/${writableWorkspaceId}`
      ) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          workspace: { id: writableWorkspaceId, acceptedHead: baseExport.head },
          company: testCompany,
          runs: [serializeRun()],
          checkpoints: blockerCheckpointPayload
            ? [{
                id: checkpointId,
                runId,
                checkpointType: "blocker",
                candidateHead: draftHead,
                summary: blockerCheckpointPayload.summary,
                evidenceJson: [],
                filesChangedJson: blockerCheckpointPayload.filesChanged || [],
                openQuestionsJson: blockerCheckpointPayload.openQuestions,
                nextActionJson: blockerCheckpointPayload.nextAction,
                createdAt: new Date().toISOString(),
              }, ...(draftCheckpointPayload ? [{
                id: draftCheckpointId,
                runId,
                checkpointType: "draft",
                candidateHead: firstDraftHead,
                summary: draftCheckpointPayload.summary,
                evidenceJson: [],
                filesChangedJson: draftCheckpointPayload.filesChanged || [],
                openQuestionsJson: [],
                nextActionJson: null,
                createdAt: new Date(Date.now() - 1_000).toISOString(),
              }] : [])]
            : [],
        }));
        return;
      }

      if (
        request.method === "POST"
        && request.url === `/api/agent-workspaces/runs/${runId}/claim`
      ) {
        const claim = JSON.parse(body.toString("utf8"));
        assert.ok(
          ["waiting_for_human", "running"].includes(currentStatus),
          "an exact open may intentionally reclaim a waiting or active portable Run",
        );
        assert.equal(claim.expectedFencingToken, fencingToken);
        fencingToken += 1;
        currentStatus = "running";
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(serializeRun()));
        return;
      }

      if (request.url === `/api/agent-workspaces/runs/${runId}/bundle`) {
        response.setHeader("content-type", "application/vnd.git.bundle");
        response.end(draftBundle || baseExport.bundle);
        return;
      }

      response.statusCode = 404;
      response.end();
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  try {
    await Promise.all([
      mkdir(firstHomeDirectory, { recursive: true }),
      mkdir(secondHomeDirectory, { recursive: true }),
    ]);
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const serverAddress = server.address();
    assert.ok(serverAddress && typeof serverAddress === "object");
    const origin = `http://127.0.0.1:${serverAddress.port}`;
    await Promise.all([
      writeTestCredential(firstHomeDirectory, origin, workspaceFixtureEnvironment(firstHomeDirectory)),
      writeTestCredential(secondHomeDirectory, origin, workspaceFixtureEnvironment(secondHomeDirectory)),
    ]);

    await execFileAsync(
      process.execPath,
      [
        bridgePath,
        "open",
        "--origin",
        origin,
        "--workspace",
        writableWorkspaceId,
        "--dir",
        firstRootDirectory,
      ],
      {
        cwd: temporaryDirectory,
        encoding: "utf8",
        timeout: portableWorkspaceChildTimeoutMs,
        env: workspaceFixtureEnvironment(firstHomeDirectory),
      },
    );
    const firstWorkspaceDirectory = path.join(firstRootDirectory, "workspace");
    await mkdir(path.join(firstWorkspaceDirectory, "artifacts"), { recursive: true });
    await writeFile(
      path.join(firstWorkspaceDirectory, "artifacts", "decision.md"),
      "# Варианты решения\n\nDraft с первого компьютера.\n",
      "utf8",
    );

    const portableCheckpoint = await execFileAsync(
      process.execPath,
      [
        bridgePath,
        "checkpoint",
        "--type",
        "draft",
        "--summary",
        "Подготовлен первый переносимый вариант для продолжения другим агентом.",
      ],
      {
        cwd: firstWorkspaceDirectory,
        encoding: "utf8",
        timeout: portableWorkspaceChildTimeoutMs,
        env: workspaceFixtureEnvironment(firstHomeDirectory),
      },
    );
    assert.match(portableCheckpoint.stdout, /Draft snapshot сохранён/u);
    assert.match(portableCheckpoint.stdout, /Checkpoint сохранён/u);
    assert.equal(currentStatus, "running");
    assert.ok(firstDraftHead);
    await assert.rejects(
      execFileAsync(
        process.execPath,
        [
          bridgePath,
          "checkpoint",
          "--type",
          "draft",
          "--summary",
          "Повторный checkpoint без новой дельты не должен создаваться.",
        ],
        {
          cwd: firstWorkspaceDirectory,
          encoding: "utf8",
          timeout: portableWorkspaceChildTimeoutMs,
          env: workspaceFixtureEnvironment(firstHomeDirectory),
        },
      ),
      /нет новых изменений/u,
    );
    await writeFile(
      path.join(firstWorkspaceDirectory, "artifacts", "decision.md"),
      "# Варианты решения\n\nDraft с первого компьютера.\n\nДобавлен вопрос для согласования.\n",
      "utf8",
    );

    const checkpointed = await execFileAsync(
      process.execPath,
      [
        bridgePath,
        "pause",
        "--summary",
        "Подготовлены варианты, нужен выбор человека.",
        "--question",
        "Какой вариант согласовать?",
        "--next-action",
        "Выберите вариант, затем продолжите этот Run.",
      ],
      {
        cwd: firstWorkspaceDirectory,
        encoding: "utf8",
        timeout: portableWorkspaceChildTimeoutMs,
        env: workspaceFixtureEnvironment(firstHomeDirectory),
      },
    );
    assert.match(checkpointed.stdout, /Draft snapshot сохранён/u);
    assert.match(checkpointed.stdout, /Checkpoint сохранён/u);
    assert.match(checkpointed.stdout, /Проверены изменённые пути/u);
    assert.equal(currentStatus, "waiting_for_human");
    assert.ok(draftHead);
    assert.notEqual(draftHead, firstDraftHead);

    await execFileAsync(
      process.execPath,
      [
        bridgePath,
        "open",
        "--origin",
        origin,
        "--workspace",
        writableWorkspaceId,
        "--run",
        runId,
        "--dir",
        secondRootDirectory,
      ],
      {
        cwd: temporaryDirectory,
        encoding: "utf8",
        timeout: portableWorkspaceChildTimeoutMs,
        env: workspaceFixtureEnvironment(secondHomeDirectory),
      },
    );

    assert.equal(
      await readFile(
        path.join(secondRootDirectory, "workspace", "artifacts", "decision.md"),
        "utf8",
      ),
      "# Варианты решения\n\nDraft с первого компьютера.\n\nДобавлен вопрос для согласования.\n",
    );
    const transferredCheckpoint = JSON.parse(
      await readFile(
        path.join(secondRootDirectory, "context", "run-checkpoint.json"),
        "utf8",
      ),
    );
    assert.equal(transferredCheckpoint.checkpointId, checkpointId);
    assert.equal(transferredCheckpoint.draftHead, draftHead);
    assert.deepEqual(transferredCheckpoint.openQuestions, ["Какой вариант согласовать?"]);
    assert.equal(
      transferredCheckpoint.nextAction.instruction,
      "Выберите вариант, затем продолжите этот Run.",
    );
    assert.equal(currentStatus, "running");
    assert.equal(
      baseExport.head,
      JSON.parse(
        await readFile(path.join(secondRootDirectory, ".trelio-run.json"), "utf8"),
      ).baseHead,
      "server draft must not replace the accepted base head",
    );

    // The first checkout now receives a clean local commit while the second
    // checkout advances the server draft. Reopening the first checkout must
    // return an exact recovery route instead of flattening either history or
    // collapsing the failure into a generic child-process error.
    await writeFile(
      path.join(firstWorkspaceDirectory, "artifacts", "local-only.md"),
      "Локальный материал, который ещё не попал в server draft.\n",
      "utf8",
    );
    await runGit(firstWorkspaceDirectory, ["add", "artifacts/local-only.md"]);
    await runGit(firstWorkspaceDirectory, ["commit", "-m", "Local divergent work"]);
    const localDivergedHead = (await runGit(
      firstWorkspaceDirectory,
      ["rev-parse", "HEAD"],
    )).stdout.trim();

    const secondWorkspaceDirectory = path.join(secondRootDirectory, "workspace");
    await writeFile(
      path.join(secondWorkspaceDirectory, "artifacts", "decision.md"),
      "# Варианты решения\n\nServer draft продолжен со второго компьютера.\n",
      "utf8",
    );
    await execFileAsync(
      process.execPath,
      [
        bridgePath,
        "checkpoint",
        "--type",
        "draft",
        "--summary",
        "Server draft продолжен на втором компьютере.",
      ],
      {
        cwd: secondWorkspaceDirectory,
        encoding: "utf8",
        timeout: portableWorkspaceChildTimeoutMs,
        env: workspaceFixtureEnvironment(secondHomeDirectory),
      },
    );
    const latestServerDraftHead = draftHead;

    const divergence = await execFileAsync(
      process.execPath,
      [
        bridgePath,
        "open",
        "--origin",
        origin,
        "--workspace",
        writableWorkspaceId,
        "--run",
        runId,
        "--dir",
        firstRootDirectory,
      ],
      {
        cwd: temporaryDirectory,
        encoding: "utf8",
        timeout: portableWorkspaceChildTimeoutMs,
        env: workspaceFixtureEnvironment(firstHomeDirectory),
      },
    ).then(() => null, (error) => error);
    assert.ok(divergence, "diverged same-Run history must stop the original open");
    const recovery = parseWorkspaceDraftRecoveryRequiredError(
      divergence.stderr,
      writableWorkspaceId,
      runId,
    );
    assert.equal(recovery?.code, "TRELIO_WORKSPACE_DRAFT_RECOVERY_REQUIRED");
    assert.equal(recovery?.details.reasonCode, "DIVERGED_HISTORY");
    assert.equal(recovery?.details.localHead, localDivergedHead);
    assert.equal(recovery?.details.serverDraftHead, latestServerDraftHead);
    assert.deepEqual(recovery?.details.changes, ["A\tartifacts/local-only.md"]);
    assert.equal(
      await readFile(path.join(firstWorkspaceDirectory, "artifacts", "local-only.md"), "utf8"),
      "Локальный материал, который ещё не попал в server draft.\n",
      "the source history must remain untouched",
    );

    const recoveryDirectory = recovery.details.suggestedDirectory;
    await execFileAsync(
      process.execPath,
      [
        bridgePath,
        "open",
        "--origin",
        origin,
        "--workspace",
        writableWorkspaceId,
        "--run",
        runId,
        "--dir",
        recoveryDirectory,
      ],
      {
        cwd: temporaryDirectory,
        encoding: "utf8",
        timeout: portableWorkspaceChildTimeoutMs,
        env: workspaceFixtureEnvironment(firstHomeDirectory),
      },
    );
    assert.equal(
      await readFile(path.join(recoveryDirectory, "workspace", "artifacts", "decision.md"), "utf8"),
      "# Варианты решения\n\nServer draft продолжен со второго компьютера.\n",
    );
    await assert.rejects(
      readFile(path.join(recoveryDirectory, "workspace", "artifacts", "local-only.md"), "utf8"),
      { code: "ENOENT" },
    );
    const registryPath = path.join(resolveWorkspaceBridgeConfigDirectory({
      environment: workspaceFixtureEnvironment(firstHomeDirectory), homeDirectory: firstHomeDirectory,
    }), "runs.json");
    const recoveredRegistry = JSON.parse(await readFile(registryPath, "utf8"));
    assert.equal(recoveredRegistry.roots.includes(firstRootDirectory), false,
      "the superseded source cannot reintroduce duplicate-Run selection ambiguity");
    assert.equal(recoveredRegistry.retainedRoots.includes(firstRootDirectory), true,
      "the preserved source remains indexed for safe future retention checks");
    const reopened = await execFileAsync(process.execPath, [bridgePath, "open", "--origin", origin,
      "--workspace", writableWorkspaceId, "--run", runId], {
      cwd: temporaryDirectory, encoding: "utf8", timeout: portableWorkspaceChildTimeoutMs,
      env: workspaceFixtureEnvironment(firstHomeDirectory),
    });
    assert.ok(reopened.stdout.includes(path.join(recoveryDirectory, "workspace")),
      "a repeated exact open reuses the registered recovery instead of creating another copy");
    assert.equal((await readdir(path.dirname(recoveryDirectory))).filter((name) => /^r-/.test(name)).length, 1);
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (process.platform !== "win32") {
      await execFileAsync("chmod", ["-R", "u+w", temporaryDirectory]).catch(() => undefined);
    }
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

for (const recovery of ["clean", "outdated", "outdated_task", "lingering_handles", "before_acceptance", "after_acceptance",
  "accepted_dirty", "accepted_identity_changed", "lost_checkpoint", "changed_input", "changed_draft", "read_denied",
  "assistant_lost_checkpoint", "assistant_conflicting_checkpoint", "assistant_concurrent_edit",
  "assistant_intermediate_draft", "assistant_intermediate_draft_wrong_head"]) test(
  `bridge finish recovers saved handoff: ${recovery}`, {
  timeout: 30_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-finish-saved-draft-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const runDirectory = path.join(temporaryDirectory, "run");
  const workspaceDirectory = path.join(runDirectory, "workspace");
  const fixtureEnv = { ...process.env, HOME: homeDirectory, USERPROFILE: homeDirectory,
    XDG_CONFIG_HOME: path.join(homeDirectory, ".config"), LOCALAPPDATA: path.join(homeDirectory, "AppData", "Local"),
    CODEX_HOME: path.join(homeDirectory, ".codex"), TRELIO_CONFIG_HOME: path.join(homeDirectory, "trelio"),
    TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1" };
  let baseHead, draftHead, originalDraftHead, latestCheckpoint = null;
  const assistantFinish = recovery.startsWith("assistant_");
  const intermediateDraft = recovery.startsWith("assistant_intermediate_draft");
  const outdated = ["outdated", "outdated_task"].includes(recovery);
  const interrupted = !["clean", "outdated", "outdated_task", "lingering_handles"].includes(recovery);
  let serverAccepted = false, serverCandidateHead = null, denyRecoveryRead = recovery === "read_denied";
  let handoffAttempts = 0;
  let draftAttempts = 0;
  let handoffPayload = null;
  let candidateAttempts = 0;
  let heartbeatAttempts = 0;
  let serverError = null;

  const server = createServer(async (request, response) => {
    try {
      const body = await readRequestBody(request);
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      assert.equal(request.headers.authorization, "Bearer integration-token");

      if (request.url?.endsWith("/heartbeat")) {
        heartbeatAttempts += 1;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ leaseExpiresAt: new Date(Date.now() + 60_000).toISOString() }));
        return;
      }

      if (request.method === "GET" && request.url?.endsWith(`/runs/${runId}`)) {
        if (denyRecoveryRead) {
          response.writeHead(403, { "content-type": "application/json" });
          response.end(JSON.stringify({ code: "ACCESS_DENIED", message: "Synthetic denied recovery read" }));
          return;
        }
        if (recovery === "accepted_identity_changed") {
          // Simulate another open replacing this local binding while the old
          // Run's exact read is in flight. Its receipt must not erase the new
          // identity or a fresh metadata field written by that other process.
          const metadataPath = path.join(runDirectory, ".trelio-run.json");
          const fresh = JSON.parse(await readFile(metadataPath, "utf8"));
          await writeFile(metadataPath, JSON.stringify({ ...fresh,
            runId: "77777777-7777-4777-8777-777777777777", replacementCanary: true }), "utf8");
        }
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ run: { id: runId, workspaceId: "44444444-4444-4444-8444-444444444444",
          status: serverAccepted ? "accepted" : "running", baseHead, draftHead,
          candidateHead: serverCandidateHead, acceptedAt: serverAccepted ? new Date().toISOString() : null,
          leaseId: "55555555-5555-4555-8555-555555555555", fencingToken: 7 }, latestCheckpoint }));
        return;
      }

      if (request.url?.endsWith("/checkpoints")) {
        if (intermediateDraft) {
          const payload = JSON.parse(body.toString("utf8"));
          assert.equal(payload.checkpointType, "draft");
          assert.equal(payload.draftHead, draftHead);
          assert.equal(payload.assistantFinalDraft, undefined);
          latestCheckpoint = {
            id: "88888888-8888-4888-8888-888888888888", runId, checkpointType: "draft",
            candidateHead: recovery.endsWith("_wrong_head") ? originalDraftHead : draftHead,
          };
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify(latestCheckpoint));
          return;
        }
        if (outdated && JSON.parse(body.toString("utf8")).checkpointType === "draft") {
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ id: "88888888-8888-4888-8888-888888888888", createdAt: new Date().toISOString() }));
          return;
        }
        handoffAttempts += 1;
        handoffPayload = JSON.parse(body.toString("utf8"));
        assert.equal(handoffPayload.checkpointType, "handoff");
        assert.deepEqual(handoffPayload.filesChanged, ["artifacts/result.md"]);
        if (assistantFinish) {
          assert.equal(draftAttempts, 1, "the complete tree must already be portable when handoff is written");
          assert.equal(handoffPayload.draftHead, draftHead);
          assert.equal(handoffPayload.assistantFinalDraft, true);
          assert.notEqual(draftHead, originalDraftHead);
          assert.match((await runGit(workspaceDirectory, ["show", `${draftHead}:artifacts/result.md`])).stdout,
            /Правка непосредственно перед finish/u);
          assert.equal((await runGit(workspaceDirectory, ["status", "--porcelain"])).stdout, "");
          assert.match((await runGit(workspaceDirectory, ["ls-tree", "-r", "--name-only", draftHead, "--", "worklog"])).stdout,
            new RegExp(`-run-${runId}\\.md`, "u"));
        } else assert.equal(handoffPayload.assistantFinalDraft, undefined);
        latestCheckpoint = { id: "99999999-9999-4999-8999-999999999999", runId,
          checkpointType: "handoff", candidateHead: recovery === "assistant_conflicting_checkpoint" ? originalDraftHead : draftHead,
          summary: handoffPayload.summary,
          evidenceJson: handoffPayload.evidence ?? [], filesChangedJson: handoffPayload.filesChanged ?? [],
          openQuestionsJson: handoffPayload.openQuestions ?? [],
          nextActionJson: handoffPayload.taskOutcome
            ? { ...handoffPayload.nextAction, taskOutcome: handoffPayload.taskOutcome }
            : handoffPayload.nextAction ?? null,
          createdAt: new Date().toISOString() };
        if (["lost_checkpoint", "assistant_lost_checkpoint"].includes(recovery) && handoffAttempts === 1) {
          // The record exists, but its response never reaches this process.
          request.socket.destroy();
          return;
        }
        if (recovery === "assistant_concurrent_edit") {
          await writeFile(path.join(workspaceDirectory, "artifacts", "result.md"), "Отдельная локальная правка.\n", "utf8");
        }
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(latestCheckpoint));
        return;
      }

      if (outdated && request.url === "/api/agent-workspaces/workspaces/44444444-4444-4444-8444-444444444444") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ workspace: { acceptedHead: "d".repeat(40) } }));
        return;
      }
      if ((outdated || assistantFinish) && request.url?.endsWith("/draft")) {
        draftAttempts += 1;
        assert.ok(body.byteLength > 0);
        draftHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ run: { draftHead }, draft: { head: draftHead } }));
        return;
      }
      if (request.url?.endsWith("/candidate")) {
        candidateAttempts += 1;
        assert.ok(body.byteLength > 0, "saved draft candidate bundle must reach the server");
        if (outdated) {
          response.statusCode = 409;
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ code: "WORKSPACE_OUTDATED", message: "Synthetic competing acceptance" }));
          return;
        }
        if (interrupted && !["lost_checkpoint", "assistant_lost_checkpoint"].includes(recovery) && candidateAttempts === 1) {
          // The handoff was committed already. A later connection loss must
          // not make a new bridge process append the same immutable record.
          if (["after_acceptance", "accepted_dirty", "accepted_identity_changed"].includes(recovery)) {
            serverAccepted = true;
            serverCandidateHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();
          }
          request.socket.destroy();
          return;
        }
        serverAccepted = true;
        serverCandidateHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          run: { status: "accepted" },
          projection: { status: "projected" },
        }));
        return;
      }

      response.statusCode = 404;
      response.end();
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  try {
    await Promise.all([
      mkdir(homeDirectory, { recursive: true }),
      mkdir(workspaceDirectory, { recursive: true }),
    ]);
    await runGit(workspaceDirectory, ["init", "--initial-branch=trelio-candidate"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Bridge Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "bridge-test@trelio.local"]);
    await writeFile(path.join(workspaceDirectory, "README.md"), "# Base\n", "utf8");
    await runGit(workspaceDirectory, ["add", "README.md"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Base"]);
    baseHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const serverAddress = server.address();
    assert.ok(serverAddress && typeof serverAddress === "object");
    const origin = `http://127.0.0.1:${serverAddress.port}`;
    // Use the same native config resolver/private writer as the bridge. A
    // legacy HOME/.config credential on Windows would start auth migration
    // instead of exercising the intended saving and recovery boundaries.
    const credentialDirectory = resolveWorkspaceBridgeConfigDirectory({
      environment: fixtureEnv, homeDirectory,
    });
    await writePrivateJsonFile(path.join(credentialDirectory, "credentials.json"), {
      [origin]: { accessToken: "integration-token" },
    });
    const metadataPath = path.join(runDirectory, ".trelio-run.json");
    const baseMetadata = {
      schemaVersion: 3,
      origin,
      pluginVersion: PLUGIN_VERSION,
      hostRuntimeVersion: HOST_RUNTIME_VERSION,
      scopeType: recovery === "outdated_task" || assistantFinish ? "task" : "project",
      workspaceId: "44444444-4444-4444-8444-444444444444",
      runId,
      leaseId: "55555555-5555-4555-8555-555555555555",
      fencingToken: 7,
      baseHead,
      workspaceDirectory,
      contextHeads: {},
      contexts: [],
      objects: [],
    };
    await writeFile(metadataPath, `${JSON.stringify(baseMetadata, null, 2)}\n`, "utf8");

    // Пустой Run остаётся запрещён: сохранённый draft является допустимым
    // основанием для finish только когда candidate head отличается от pinned
    // base, а не просто из-за наличия metadata/checkpoint.
    await assert.rejects(
      execFileAsync(
        process.execPath,
        [
          bridgePath,
          "finish",
          "--summary",
          "Пустой Run не должен быть принят как результат.",
          "--evidence",
          "Проверено отсутствие изменений.",
          "--next-action",
          "Продолжите работу до появления результата.",
        ],
        {
          cwd: workspaceDirectory,
          encoding: "utf8",
          timeout: 8_000,
          env: fixtureEnv,
        },
      ),
      /В папке нет изменений для finish/u,
    );
    assert.equal(heartbeatAttempts, 0);

    await mkdir(path.join(workspaceDirectory, "artifacts"), { recursive: true });
    await writeFile(
      path.join(workspaceDirectory, "artifacts", "result.md"),
      "# Итог\n\nМатериал сохранён переносимым draft checkpoint.\n",
      "utf8",
    );
    await runGit(workspaceDirectory, ["add", "artifacts/result.md"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Сохранить draft checkpoint"]);
    draftHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();
    originalDraftHead = draftHead;
    assert.notEqual(draftHead, baseHead);
    assert.equal(
      (await runGit(workspaceDirectory, ["status", "--short"])).stdout,
      "",
      "regression requires the clean tree produced by draft checkpoint",
    );
    await writeFile(
      metadataPath,
      `${JSON.stringify({
        ...baseMetadata,
        draftHead,
        candidateHead: draftHead,
        materializedHead: draftHead,
      }, null, 2)}\n`,
      "utf8",
    );

    const finishArguments = [bridgePath, "finish", "--summary",
      "Завершён уже сохранённый переносимый draft без искусственной правки.", "--evidence",
      "Проверен полный candidate delta относительно pinned base.", "--next-action",
      "Используйте принятый итоговый материал."];
    if (intermediateDraft) {
      await writeFile(path.join(workspaceDirectory, "artifacts", "result.md"), "# Новый промежуточный результат\n", "utf8");
      // Run the production draft upload and native checkpoint in the same
      // disposable profile used by the final-save checks below.
      const script = `import * as common from ${JSON.stringify(pathToFileURL(bridgePath).href)};
        const result = await common.withWorkspaceExecutionProfile({
          kind: "digital_assistant",
          requireToken: async () => "integration-token",
          prepareRequest: async ({origin, pathname, options, buildHeaders}) => ({
            url: new URL(pathname, origin), headers: buildHeaders("integration-token", options.headers || {}), options: {},
          }),
        }, () => common.runWorkspaceCommand(["checkpoint", "--type", "draft", "--summary", "Промежуточный результат"]));
        console.log(JSON.stringify(result ?? null));`;
      const saved = await execFileAsync(process.execPath, ["--input-type=module", "-e", script],
        { cwd: workspaceDirectory, encoding: "utf8", timeout: 8_000, env: fixtureEnv });
      const result = JSON.parse(saved.stdout.trimEnd().split("\n").at(-1));
      assert.notEqual(draftHead, originalDraftHead);
      assert.deepEqual(result, recovery.endsWith("_wrong_head") ? null : { taskDraftCheckpoint: {
        workspaceId: baseMetadata.workspaceId, runId, checkpointId: latestCheckpoint.id, draftHead,
      } });
      assert.equal(draftAttempts, 1);
      assert.equal(candidateAttempts, 0);
      assert.ifError(serverError);
      return;
    }
    if (assistantFinish) {
      // Only the test HTTP profile replaces native auth. The disposable
      // child still runs the common lock, draft upload, handoff and submit.
      await writeFile(path.join(workspaceDirectory, "artifacts", "result.md"),
        "# Итог\n\nПравка непосредственно перед finish.\n", "utf8");
      finishArguments.push("--task-outcome", "no_status_change");
      const script = `import * as common from ${JSON.stringify(pathToFileURL(bridgePath).href)};
        await common.withWorkspaceExecutionProfile({
          kind: "digital_assistant",
          requireToken: async () => "integration-token",
          prepareRequest: async ({origin, pathname, options, buildHeaders}) => ({
            url: new URL(pathname, origin), headers: buildHeaders("integration-token", options.headers || {}), options: {},
          }),
        }, () => common.runWorkspaceCommand(${JSON.stringify(finishArguments.slice(1))}));`;
      finishArguments.splice(0, finishArguments.length, "--input-type=module", "-e", script);
    }
    if (recovery === "lingering_handles") {
      // Exercise the actual CLI through server acceptance, metadata and lock
      // cleanup. A referenced dependency handle must not retain a settled
      // finish child forever; its complete piped output must still be drained.
      const preloadPath = path.join(temporaryDirectory, "lingering-handles.mjs");
      await writeFile(preloadPath, 'process.stdout.write("x".repeat(256 * 1024) + "\\n"); setInterval(() => {}, 1000);');
      // A drive path is not an ESM module specifier on Windows.
      finishArguments.unshift("--import", pathToFileURL(preloadPath).href);
    }
    if (recovery === "outdated_task") finishArguments.push("--task-outcome", "no_status_change");
    const finishOptions = { cwd: workspaceDirectory, encoding: "utf8", timeout: 8_000, env: fixtureEnv };
    if (["assistant_conflicting_checkpoint", "assistant_concurrent_edit"].includes(recovery)) {
      const refusal = recovery === "assistant_conflicting_checkpoint"
        ? /handoff для другой ревизии draft/u : /изменились после сохранения handoff/u;
      await assert.rejects(execFileAsync(process.execPath, finishArguments, finishOptions), refusal);
      assert.equal(handoffAttempts, 1);
      assert.equal(candidateAttempts, 0, "a mismatched native handoff cannot publish a candidate");
      if (recovery === "assistant_concurrent_edit") {
        assert.equal(await readFile(path.join(workspaceDirectory, "artifacts", "result.md"), "utf8"), "Отдельная локальная правка.\n");
      }
      assert.ifError(serverError);
      return;
    }
    if (outdated) {
      await assert.rejects(execFileAsync(process.execPath, finishArguments, finishOptions), error => {
        const envelope = parseWorkspaceMergeError(error.stderr);
        assert.equal(envelope?.code, "TRELIO_WORKSPACE_MERGE_REQUIRED");
        assert.equal(envelope.details.sourceHead, draftHead);
        assert.equal(envelope.details.acceptedHead, "d".repeat(40));
        assert.equal(envelope.details.nextCall.arguments.startNewRun, true);
        return true;
      });
      const retained = JSON.parse(await readFile(metadataPath, "utf8"));
      assert.equal(retained.baseHead, baseHead, "the losing Run keeps its immutable base");
      assert.equal(retained.draftHead, draftHead, "the complete losing result remains portable");
      assert.notEqual(retained.terminalStatus, "accepted");
      assert.equal(candidateAttempts, 1, "a CAS refusal never replays publication");
      assert.ifError(serverError);
      return;
    }
    if (interrupted) {
      await assert.rejects(execFileAsync(process.execPath, finishArguments, finishOptions), (error) => {
        assert.match(error.stderr, /TRELIO_BRIDGE_TRANSPORT_FAILED/u);
        return true;
      });
      assert.equal(handoffAttempts, 1);
      if (recovery === "accepted_identity_changed") {
        await assert.rejects(execFileAsync(process.execPath, finishArguments, finishOptions), /Agent Run изменился во время восстановления finish/u);
        const replacement = JSON.parse(await readFile(metadataPath, "utf8"));
        assert.equal(replacement.runId, "77777777-7777-4777-8777-777777777777");
        assert.equal(replacement.replacementCanary, true);
        assert.notEqual(replacement.terminalStatus, "accepted");
        assert.equal(handoffAttempts, 1);
        assert.equal(candidateAttempts, 1);
        assert.equal(heartbeatAttempts, 3);
        assert.ifError(serverError);
        return;
      }
      if (recovery === "accepted_dirty") {
        await writeFile(path.join(workspaceDirectory, "artifacts", "result.md"), "User edit after the lost acceptance response\n", "utf8");
        await assert.rejects(execFileAsync(process.execPath, finishArguments, finishOptions), /локальные файлы отличаются/u);
        assert.equal(candidateAttempts, 1);
        assert.equal(handoffAttempts, 1);
        assert.equal(heartbeatAttempts, 3);
        const pending = JSON.parse(await readFile(metadataPath, "utf8"));
        assert.notEqual(pending.terminalStatus, "accepted");
        assert.ok(pending.finishRecovery, "dirty recovery stays pending and preserves the user edit");
        assert.match(await readFile(path.join(workspaceDirectory, "artifacts", "result.md"), "utf8"), /User edit/u);
        assert.ifError(serverError);
        return;
      }
      if (recovery === "changed_input") {
        finishArguments[3] = "Уточнённый итог требует нового handoff после предыдущей попытки.";
      }
      if (recovery === "changed_draft") {
        draftHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();
        const persisted = JSON.parse(await readFile(metadataPath, "utf8"));
        await writeFile(metadataPath, JSON.stringify({ ...persisted, draftHead }), "utf8");
      }
      if (recovery === "read_denied") {
        await assert.rejects(execFileAsync(process.execPath, finishArguments, finishOptions), /403/u);
        assert.equal(handoffAttempts, 1, "a denied read must not authorize another checkpoint");
        assert.equal(candidateAttempts, 1, "a denied read must not replay candidate upload");
        denyRecoveryRead = false;
      }
    }
    const finished = await execFileAsync(process.execPath, finishArguments, finishOptions);
    if (recovery === "lingering_handles") {
      assert.ok(finished.stdout.startsWith("x".repeat(256 * 1024) + "\n"), "stdout must drain before exit");
      const lockDirectory = path.join(resolveWorkspaceBridgeConfigDirectory({
        environment: fixtureEnv, homeDirectory,
      }), "workspace-open-locks", `finish-${runId}.lock`);
      await assert.rejects(lstat(lockDirectory), { code: "ENOENT" }, "finish must release its owned lock before exit");
    }

    if (recovery === "after_acceptance") {
      assert.match(finished.stdout, /Run уже принят; повторная загрузка не требуется/u);
    } else {
      assert.match(finished.stdout, /Проверены изменённые пути \(1\):/u);
      assert.match(finished.stdout, /- artifacts\/result\.md/u);
      assert.match(finished.stdout, /Статус: принят автоматически/u);
    }
    assert.deepEqual(handoffPayload?.filesChanged, ["artifacts/result.md"]);
    assert.equal(handoffAttempts, ["changed_input", "changed_draft"].includes(recovery) ? 2 : 1,
      "reuse only the exact live handoff, preserving changed semantic input/draft");
    assert.equal(candidateAttempts, ["before_acceptance", "changed_input", "changed_draft", "read_denied"].includes(recovery) ? 2 : 1);
    assert.equal(heartbeatAttempts, ["clean", "lingering_handles", "after_acceptance"].includes(recovery) ? 3 : recovery === "lost_checkpoint" ? 4 : 6);
    if (assistantFinish) {
      assert.equal(draftAttempts, 1, "the confirmed handoff reuses the original portable draft after response loss");
      assert.equal(serverCandidateHead, draftHead);
    }
    const receipt = JSON.parse(await readFile(metadataPath, "utf8"));
    assert.equal(receipt.terminalStatus, "accepted");
    assert.equal(receipt.finishRecovery, undefined, "confirmed acceptance retires the local recovery marker");
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    // Every CLI/Git child above has settled and the synthetic server is closed.
    // Windows can still briefly retain a handle on that child's disposable cwd
    // after process close (the native changed_input gate observed EBUSY here).
    // Retry only deletion of this fixture-owned tree, bounded to 1.5 seconds;
    // never retry a bridge request, change a process deadline or hide a failure.
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("context fetch downloads one exact path, reuses verified cache and rejects tampered cache", {
  timeout: 15_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-context-fetch-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const objectBytes = Buffer.from("exact lazy workspace object bytes", "utf8");
  const objectDigest = createHash("sha256").update(objectBytes).digest("hex");
  const pointer = [
    "version https://trelio.ru/spec/workspace-object/v1",
    `oid sha256:${objectDigest}`,
    `size ${objectBytes.byteLength}`,
    "content-type application/octet-stream",
    "",
  ].join("\n");
  const runIds = [
    runId,
    "66666666-6666-4666-8666-666666666666",
    "77777777-7777-4777-8777-777777777777",
  ];
  let authorizationRequests = 0;
  let objectDownloads = 0;
  let serverError = null;

  const server = createServer(async (request, response) => {
    try {
      if (request.url?.startsWith("/api/agent-workspaces/runs/")) {
        authorizationRequests += 1;
        const url = new URL(request.url, "http://127.0.0.1");
        assert.equal(url.searchParams.get("head"), companyHead);
        assert.equal(url.searchParams.get("path"), "sources/exact.bin");
        assert.equal(url.searchParams.get("sha256"), objectDigest);
        assert.equal(url.searchParams.get("sizeBytes"), String(objectBytes.byteLength));
        assert.match(
          url.pathname,
          new RegExp(`/context-objects/${companyWorkspaceId}$`),
        );
        const address = server.address();
        assert.ok(address && typeof address === "object");
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          workspaceId: companyWorkspaceId,
          workspaceHead: companyHead,
          filePath: "sources/exact.bin",
          sha256: objectDigest,
          sizeBytes: objectBytes.byteLength,
          contentType: "application/octet-stream",
          url: `http://127.0.0.1:${address.port}/signed-object`,
        }));
        return;
      }

      if (request.url === "/signed-object") {
        objectDownloads += 1;
        response.setHeader("content-type", "application/octet-stream");
        response.end(objectBytes);
        return;
      }

      response.statusCode = 404;
      response.end();
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  const createMaterializedRun = async (origin, currentRunId, suffix) => {
    const rootDirectory = path.join(temporaryDirectory, `run-${suffix}`);
    const workspaceDirectory = path.join(rootDirectory, "workspace");
    const contextDirectory = path.join(rootDirectory, "context", "company");
    const objectPath = path.join(contextDirectory, "sources", "exact.bin");
    await mkdir(workspaceDirectory, { recursive: true });
    await mkdir(path.dirname(objectPath), { recursive: true });
    await writeFile(objectPath, pointer, "utf8");
    await writeFile(
      path.join(rootDirectory, ".trelio-run.json"),
      `${JSON.stringify({
        schemaVersion: 3,
        origin,
        pluginVersion: PLUGIN_VERSION,
        hostRuntimeVersion: HOST_RUNTIME_VERSION,
        workspaceId: "44444444-4444-4444-8444-444444444444",
        runId: currentRunId,
        workspaceDirectory,
        contexts: [{
          dependencyKind: "company",
          workspaceId: companyWorkspaceId,
          head: companyHead,
          directory: contextDirectory,
        }],
        objects: [],
      }, null, 2)}\n`,
      { mode: 0o600 },
    );
    return { rootDirectory, workspaceDirectory, objectPath };
  };

  try {
    await mkdir(homeDirectory, { recursive: true });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const serverAddress = server.address();
    assert.ok(serverAddress && typeof serverAddress === "object");
    const origin = `http://127.0.0.1:${serverAddress.port}`;
    await writeTestCredential(homeDirectory, origin);

    const firstRun = await createMaterializedRun(origin, runIds[0], "first");
    const firstFetch = await execFileAsync(
      process.execPath,
      [bridgePath, "context", "fetch", "--path", firstRun.objectPath],
      {
        cwd: firstRun.rootDirectory,
        encoding: "utf8",
        env: { ...process.env, HOME: homeDirectory },
      },
    );
    assert.match(firstFetch.stdout, /Fippo object storage/);
    assert.deepEqual(await readFile(firstRun.objectPath), objectBytes);
    assert.equal(authorizationRequests, 1);
    assert.equal(objectDownloads, 1);

    const secondRun = await createMaterializedRun(origin, runIds[1], "second");
    const secondFetch = await execFileAsync(
      process.execPath,
      [bridgePath, "context", "fetch", "--path", secondRun.objectPath],
      {
        cwd: secondRun.rootDirectory,
        encoding: "utf8",
        env: { ...process.env, HOME: homeDirectory },
      },
    );
    assert.match(secondFetch.stdout, /локальный cache/);
    assert.deepEqual(await readFile(secondRun.objectPath), objectBytes);
    assert.equal(authorizationRequests, 2, "every Run still requires exact backend authorization");
    assert.equal(objectDownloads, 1, "the second Run must not redownload verified bytes");

    const cachePath = path.join(
      homeDirectory,
      ".cache",
      "trelio",
      "workspace-bridge",
      "objects",
      objectDigest.slice(0, 2),
      objectDigest,
    );
    await writeFile(cachePath, Buffer.alloc(objectBytes.byteLength, 0x78));
    const thirdRun = await createMaterializedRun(origin, runIds[2], "third");
    const thirdFetch = await execFileAsync(
      process.execPath,
      [bridgePath, "context", "fetch", "--path", thirdRun.objectPath],
      {
        cwd: thirdRun.rootDirectory,
        encoding: "utf8",
        env: { ...process.env, HOME: homeDirectory },
      },
    );
    assert.match(thirdFetch.stdout, /Fippo object storage/);
    assert.deepEqual(await readFile(thirdRun.objectPath), objectBytes);
    assert.equal(authorizationRequests, 3);
    assert.equal(objectDownloads, 2, "tampered cache bytes must be discarded and downloaded again");
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (process.platform !== "win32") {
      await execFileAsync("chmod", ["-R", "u+w", temporaryDirectory]).catch(() => undefined);
    }
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("clean lists exact reclaimable roots and never removes active, unknown or dirty Runs", {
  // The expanded fixture prepares 24 real Git checkouts (hosted Windows
  // already needs about eight seconds before its first plan), then executes
  // dry-run, a resumed worker and a locked manual revalidation/deletion. Budget
  // setup independently from the individually bounded invocations. No production
  // deadline, assertion, cleanup guard or mutation is retried by this fixture.
  timeout: 60_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-clean-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const childEnvironment = workspaceFixtureEnvironment(homeDirectory);
  const configDirectory = resolveWorkspaceBridgeConfigDirectory({ environment: childEnvironment, homeDirectory });
  const acceptedRunId = runId;
  const dirtyRunId = "66666666-6666-4666-8666-666666666666";
  const activeRunId = "77777777-7777-4777-8777-777777777777";
  const unknownRunId = "88888888-8888-4888-8888-888888888888";
  const recentRunId = "99999999-9999-4999-8999-999999999999";
  const unmanagedRunId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const committedRunId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const ignoredRunId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const busyTerminalRunId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const busyActiveRunId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const expiredSiblingTerminalRunId = "12121212-1212-4212-8212-121212121212";
  const expiredSiblingRunId = "13131313-1313-4313-8313-131313131313";
  const expiredLocalRunId = "14141414-1414-4414-8414-141414141414";
  const expiredCheckpointRunId = "16161616-1616-4616-8616-161616161616";
  const legacyOldRunId = "17171717-1717-4717-8717-171717171717";
  const legacyActiveSiblingRunId = "18181818-1818-4818-8818-181818181818";
  const unsafeSystemMetadataRunId = "15151515-1515-4515-8515-151515151515";
  const runStates = new Map([
    [acceptedRunId, "accepted"],
    [dirtyRunId, "accepted"],
    [activeRunId, "active"],
    [recentRunId, "accepted"],
    [unmanagedRunId, "accepted"],
    [committedRunId, "accepted"],
    [ignoredRunId, "accepted"],
    [busyTerminalRunId, "accepted"],
    [expiredSiblingTerminalRunId, "accepted"],
    [expiredLocalRunId, "expired"],
    [expiredCheckpointRunId, "expired"],
    [legacyOldRunId, "accepted"],
    [legacyActiveSiblingRunId, "running"],
    [unsafeSystemMetadataRunId, "accepted"],
  ]);
  const workspaceIdByRunId = new Map(
    [...runStates.keys(), unknownRunId].map((currentRunId, index) => [
      currentRunId,
      `dddddddd-dddd-4ddd-8ddd-${String(index + 1).padStart(12, "0")}`,
    ]),
  );
  workspaceIdByRunId.set(legacyActiveSiblingRunId, workspaceIdByRunId.get(legacyOldRunId));
  const roots = new Map();
  let serverError = null;
  let concurrentOverviewRequests = 0;
  let maximumConcurrentOverviewRequests = 0;
  const readWorkspaceIds = new Set();

  const createLocalRunRoot = async (
    origin,
    name,
    currentRunId,
    {
      dirty = false,
      committed = false,
      ignored = false,
      lastUsedAt = null,
      unmanaged = false,
      unsafeSystemMetadata = false,
      legacy = false,
      recovery = null,
    } = {},
  ) => {
    const currentWorkspaceId = workspaceIdByRunId.get(currentRunId);
    const recoveryName = recovery === "compact" ? "r-" + "A".repeat(43)
      : recovery === "historic" ? "recovery-" + currentRunId
      : currentWorkspaceId + "-recovery-" + currentRunId.slice(0, 8)
        + (recovery === "nested" ? "-recovery-" + currentRunId.slice(0, 8) : "");
    const rootDirectory = recovery ? path.join(temporaryDirectory, name, recoveryName) : legacy
      ? path.join(homeDirectory, "Trelio Workspaces", workspaceIdByRunId.get(currentRunId), currentRunId)
      : path.join(temporaryDirectory, name);
    const workspaceDirectory = path.join(rootDirectory, "workspace");
    await mkdir(workspaceDirectory, { recursive: true });
    await runGit(workspaceDirectory, ["init", "--initial-branch=trelio-candidate"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Bridge Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "bridge-test@trelio.local"]);
    await writeFile(path.join(workspaceDirectory, "README.md"), "# Clean test\n", "utf8");
    if (ignored) {
      await writeFile(path.join(workspaceDirectory, ".gitignore"), "*.private\n", "utf8");
    }
    await runGit(workspaceDirectory, ["add", "README.md", ...(ignored ? [".gitignore"] : [])]);
    await runGit(workspaceDirectory, ["commit", "-m", "Clean base"]);
    const materializedHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"]))
      .stdout.trim();

    if (dirty) {
      await writeFile(path.join(workspaceDirectory, "local-draft.md"), "Do not delete\n", "utf8");
    }
    if (committed) {
      await writeFile(path.join(workspaceDirectory, "local-commit.md"), "Do not delete\n", "utf8");
      await runGit(workspaceDirectory, ["add", "local-commit.md"]);
      await runGit(workspaceDirectory, ["commit", "-m", "Unpublished local commit"]);
    }
    if (ignored) {
      await writeFile(path.join(workspaceDirectory, "local.private"), "Ignored user data\n", "utf8");
    }
    if (unmanaged) {
      await writeFile(path.join(rootDirectory, "keep-me.txt"), "Unknown user data\n", "utf8");
    }
    if (unsafeSystemMetadata) {
      await mkdir(path.join(rootDirectory, ".DS_Store"));
    }

    await writeFile(
      path.join(rootDirectory, ".trelio-run.json"),
      `${JSON.stringify({
        schemaVersion: 3,
        origin,
        pluginVersion: PLUGIN_VERSION,
        hostRuntimeVersion: HOST_RUNTIME_VERSION,
        workspaceId: workspaceIdByRunId.get(currentRunId),
        runId: currentRunId,
        workspaceDirectory,
        materializedHead,
        objects: [],
        contextObjects: [],
        lastUsedAt: lastUsedAt
          || new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
      }, null, 2)}\n`,
      { mode: 0o600 },
    );
    roots.set(name, rootDirectory);
    return rootDirectory;
  };

  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      assert.equal(request.headers.authorization, "Bearer integration-token");

      if (respondToPlainTestBridgeRouting(request, response)) return;
      if (request.url === "/api/agent-workspaces/bridge-compatibility") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(buildTestBridgeCompatibility(request)));
        return;
      }

      const exactRunMatch = request.url?.match(
        /^\/api\/agent-workspaces\/workspaces\/([0-9a-f-]+)\/runs\/([0-9a-f-]+)$/iu,
      );
      if (exactRunMatch) {
        const [, requestedWorkspaceId, requestedRunId] = exactRunMatch;
        const status = runStates.get(requestedRunId);
        if (!status || workspaceIdByRunId.get(requestedRunId) !== requestedWorkspaceId) {
          response.statusCode = 404;
          response.end();
          return;
        }
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          run: {
            id: requestedRunId,
            workspaceId: requestedWorkspaceId,
            status,
            updatedAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
          },
          latestCheckpoint: requestedRunId === expiredCheckpointRunId
            ? { runId: requestedRunId, checkpointType: "analysis" }
            : null,
        }));
        return;
      }

      const workspaceMatch = request.url?.match(
        /^\/api\/agent-workspaces\/workspaces\/([0-9a-f-]+)$/iu,
      );
      if (workspaceMatch) {
        readWorkspaceIds.add(workspaceMatch[1]);
        concurrentOverviewRequests += 1;
        maximumConcurrentOverviewRequests = Math.max(
          maximumConcurrentOverviewRequests,
          concurrentOverviewRequests,
        );
        // A short overlap makes the bounded worker pool observable without
        // coupling the regression to network timing or request order.
        await new Promise((resolve) => setTimeout(resolve, 20));
        const oldTimestamp = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
        const currentRunEntry = [...workspaceIdByRunId.entries()]
          .find(([, currentWorkspaceId]) => currentWorkspaceId === workspaceMatch[1]);
        const currentRunId = currentRunEntry?.[0] || null;
        const currentStatus = currentRunId ? runStates.get(currentRunId) : null;
        response.setHeader("content-type", "application/json");
        const currentRuns = currentStatus
          ? [{
                id: currentRunId,
                status: currentStatus,
                ...(currentStatus === "accepted"
                  ? { acceptedAt: oldTimestamp }
                  : { updatedAt: oldTimestamp }),
              }]
          : [];
        if (currentRunId === busyTerminalRunId) {
          currentRuns.push({ id: busyActiveRunId, status: "running", updatedAt: new Date().toISOString() });
        }
        if (currentRunId === expiredSiblingTerminalRunId) {
          currentRuns.push({ id: expiredSiblingRunId, status: "expired", updatedAt: oldTimestamp });
        }
        if (currentRunId === legacyOldRunId) {
          currentRuns.push({
            id: legacyActiveSiblingRunId,
            status: "running",
            updatedAt: new Date().toISOString(),
          });
        }
        response.end(JSON.stringify({ company: testCompany, runs: currentRuns }));
        concurrentOverviewRequests -= 1;
        return;
      }

      response.statusCode = 404;
      response.end();
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  try {
    await mkdir(homeDirectory, { recursive: true });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const serverAddress = server.address();
    assert.ok(serverAddress && typeof serverAddress === "object");
    const origin = `http://127.0.0.1:${serverAddress.port}`;
    await writeTestCredential(homeDirectory, origin, childEnvironment);
    const acceptedRoot = await createLocalRunRoot(origin, "accepted-clean", acceptedRunId);
    // All generated versions are reclaimable, but a one-byte edit to an
    // ignored template must keep the entire checkout.
    // Older templates predate both the brand change and deferred files.
    // Reconstruct their exact spelling, including the localized folder name.
    // Freeze the published 3.40.57 bytes independently of the current text.
    // Derive the earlier variants from their last common base only.
    const publishedTemplate = [
      "# Инструкции папки",
      "",
      "Этот защищённый файл создан bridge для текущего Run и не входит в принятую Git-историю папки.",
      "",
      "## Границы",
      "",
      "- Отвечай на выбранном пользователем языке, иначе на языке беседы с человеком или, если он неясен, на языке аккаунта из закреплённых правил. Язык служебного запроса не учитывай. Кратко объясни причину ограничения и следующий шаг. Сохраняй точные цитаты и ссылки, обозначай перевод цитаты. Команды, поля и коды ошибок не переводи.",
      "- Соблюдай Fippo ACL, закреплённые правила и прямые указания пользователя. Не записывай в Git секреты, cookies, токены, локальные сессии, зависимости или кэши.",
      "- Не изменяй `AGENTS.md`, `CLAUDE.md`, `.trelio/**` и read-only `../context/**`.",
      "- Новый Run записывает ровно в одну папку в Fippo: папку задачи либо выбранную именованную папку. Company/project задают ACL и immutable правила, а дополнительный контекст приходит только через явно закреплённые related task/workspace heads.",
      "- Для изменения личного профиля или company/project правил оцени область `current_request` / `task` / `personal` / `project` / `company`, подготовь exact diff через `plan_my_agent_profile_update` или `plan_agent_instructions_update` и публикуй только после явного подтверждения. Не прячь инструкции в `WORKSPACE_CONTEXT.md`; новая revision действует только на будущие Runs.",
      "- Доказательство допуска добавляет клиент. Не создавай, не копируй и не передавай runtimeSessionProof либо model attestation вручную. При отказе останови защищённую работу, сохрани код и reason, используй trelio-diagnostics для фактического маршрута. Проверяй Hooks только у подтверждённого прежнего маршрута Codex или Claude Code. Не обходи gate другим MCP, HTTP, browser или shell.",
      "- Native Fippo MCP и bundled bridge – единственный control/data plane папки. Для внешних сервисов, Agent Secrets, поиска контекста и task proposals загружай только соответствующий reference навыка trelio-workspace-worker; не читай все references заранее и не заменяй защищённый маршрут альтернативным инструментом.",
      "- При наличии `../context/workspace-files.json` используй `workspace_fetch` перед чтением или правкой указателя, `workspace_fetch_all` для всей основной папки.",
      "",
      "## Начало Run",
      "",
      "- До работы и после compaction полностью прочитай по порядку: `../context/agent-instructions.md`, `../context/user-profile.md`, при наличии `../context/run-checkpoint.json`, затем `WORKSPACE_CONTEXT.md`. Первые три файла read-only. Это pinned authority snapshot текущего Run: не заменяй его более новой live revision; профиль, checkpoint и workspace-контекст не отменяют ACL, approval, company/project rules или системные ограничения.",
      "- Храни в `WORKSPACE_CONTEXT.md` короткое активное резюме: только устойчивые факты, решения и открытые вопросы, ориентир до 15 000 символов. Формат журнала доступен read-only в `../context/worklog-format.md`; bridge сам создаёт одну краткую запись в `worklog/` из handoff при `finish`. Не создавай дубликат вручную и не сохраняй переписку, chain-of-thought, рутинные команды, raw tool output или секреты.",
      "- Если выбранный Agent Secret стал устойчивой зависимостью папки, запиши в `WORKSPACE_CONTEXT.md` только `Agent Secret: <текущее safe название> (secretId: <UUID>) — <назначение>`. `secretId` каноничен; освежай название через `list_agent_secrets`. Не сохраняй value, version, grant, setup URL или runtime arguments и не добавляй ссылки для неиспользованных найденных секретов.",
      "",
      "## Маршрутизация",
      "",
      "- Выполняй returned `action.arguments` без изменений через `continue_trelio_workspace_action` из exact папки, без shell. Имя поля не operation. Неизменный reference используй повторно, пока полный текст в контексте.",
      "- За пределами Run соблюдай exact instruction scope ответа Fippo; не переноси company/project/personal layer на непривязанную задачу.",
      "- Секретные значения никогда не передавай модели, MCP, prompt, env, argv, literal Browser/Chrome tool, логам или Git. Допустим только защищённый bridge flow из agent-secrets reference; в папке сохраняется лишь safe ссылка по secretId без value, grant, setup URL или runtime arguments.",
      "",
      "## Работа и результат",
      "",
      "- До финального ответа выполни references/workspace-context-review.md навыка trelio-workspace-worker: проверь фиксацию результата по pinned rules, затем независимые task decisions.",
      "- Реальные источники храни в `sources/`, промежуточные материалы в `work/`, результаты в `artifacts/`. Для короткого уточнения обнови канонический материал; bridge перенесёт краткий итог handoff в worklog. Не создавай отдельные файлы с повтором тех же фактов.",
      "- После coherent file change сохрани action `checkpoint` с `type=draft`, opened directory и `summary` до дальнейшей работы, ожидания, границы реплики/сессии, compaction или передачи. При немедленном завершении вместо draft вызывай `finish`: он сам делает handoff checkpoint и submit. Не сохраняй незавершённый или пустой checkpoint.",
      "- Перед финалом выполни `bridge.actions.turnCheck.arguments` без изменений; dirty требует `checkpoint`/`pause`/`finish`. Это не filesystem autosave.",
      "- Перед блокирующим вопросом с полезными изменениями выполни action `pause` с exact папкой, `summary`, `questions` и `nextAction`; подготовительный вопрос не требует draft.",
      "- Комментарий, статус, checklist и control задачи являются отдельными user-decision flows. Примени exact reference и свежий proposal context (можно из `get_task_review_context`) и не публикуй, не применяй и не отклоняй proposal без действия пользователя в MCP App либо его явной команды. Accepted Run, вывод агента и inferred progress сами не разрешают immediate mutation.",
      "- Заверши Run action `finish` из exact папки с результатом, evidence, файлами, вопросами и `nextAction`. Для task scope оцени всю задачу и передай returned `taskOutcome`; он только рекомендует status proposal.",
      "- Сначала сообщай человеку итог и требуемое решение, не SHA/UUID/Run status. Candidate отправляй только через bridge. Если Fippo отклонил устаревший base head, начни новый Run и перенеси изменения осознанно; не переписывай protected refs и не обходи conflict guard.",
      "",
    ].join("\n");
    const preFippo = publishedTemplate
      .replace("одну папку в Fippo:", "одну папку в Трелио:").replaceAll("Fippo", "Trelio");
    const preDeferredTemplate = preFippo.replace(
      /^- При наличии `\.\.\/context\/workspace-files\.json`[^\n]*\n/mu, "",
    );
    const previousTemplate = preDeferredTemplate.replace(
      /^- Отвечай на выбранном пользователем языке.*$/mu,
      "- По умолчанию отвечай по-русски; сохраняй явный выбор другого языка. Ограничение объясняй кратко: причина и следующий шаг. Обязательные точные цитаты и ссылки сохраняй, перевод цитаты обозначай. Команды, поля и коды ошибок не переводи.",
    );
    assert.notEqual(preDeferredTemplate, preFippo);
    assert.notEqual(previousTemplate, preDeferredTemplate);
    const writeIgnoredTemplate = async (root, template) => {
      const directory = path.join(root, "workspace");
      await mkdir(path.join(directory, ".git", "info"), { recursive: true });
      await writeFile(path.join(directory, ".git", "info", "exclude"), "AGENTS.md\n");
      await writeFile(path.join(directory, "AGENTS.md"), template);
    };
    await writeIgnoredTemplate(acceptedRoot, previousTemplate);
    await writeFile(path.join(acceptedRoot, ".DS_Store"), "finder metadata\n", "utf8");
    const dirtyRoot = await createLocalRunRoot(origin, "accepted-dirty", dirtyRunId, { dirty: true });
    // Real materialized related snapshots contain 0555 directories and 0444
    // files. A clean Git tree alone must not make recursive POSIX removal fail
    // halfway through an otherwise authorised cleanup. The dirty sibling must
    // retain both its snapshot and the original read-only protection.
    const readonlySnapshots = [];
    for (const root of [acceptedRoot, dirtyRoot]) {
      const sources = path.join(root, "context", "related", "11111111-1111-4111-8111-111111111111", "sources");
      await mkdir(sources, { recursive: true });
      await writeFile(path.join(sources, "snapshot.json"), "{}\n");
      if (process.platform !== "win32") {
        await chmod(path.join(sources, "snapshot.json"), 0o444);
        await chmod(sources, 0o555);
        await chmod(path.dirname(sources), 0o555);
      }
      readonlySnapshots.push(sources);
    }
    const outsideContextFile = path.join(temporaryDirectory, "outside-context.txt");
    await writeFile(outsideContextFile, "Do not chmod or remove\n");
    if (process.platform !== "win32") {
      await chmod(outsideContextFile, 0o444);
      await symlink(outsideContextFile, path.join(acceptedRoot, "context", "external-link"));
    }
    const activeRoot = await createLocalRunRoot(origin, "active", activeRunId);
    const unknownRoot = await createLocalRunRoot(origin, "unknown", unknownRunId);
    const recentRoot = await createLocalRunRoot(origin, "recent", recentRunId, {
      lastUsedAt: new Date().toISOString(),
    });
    const unmanagedRoot = await createLocalRunRoot(origin, "unmanaged", unmanagedRunId, {
      unmanaged: true,
    });
    const committedRoot = await createLocalRunRoot(origin, "committed", committedRunId, {
      committed: true,
    });
    const ignoredRoot = await createLocalRunRoot(origin, "ignored", ignoredRunId, {
      ignored: true,
    });
    const busyRoot = await createLocalRunRoot(origin, "workspace-with-active-run", busyTerminalRunId);
    const expiredSiblingRoot = await createLocalRunRoot(
      origin,
      "workspace-with-expired-sibling",
      expiredSiblingTerminalRunId,
    );
    const expiredLocalRoot = await createLocalRunRoot(
      origin,
      "expired-local-run",
      expiredLocalRunId,
    );
    await writeIgnoredTemplate(expiredLocalRoot, publishedTemplate);
    const expiredCheckpointRoot = await createLocalRunRoot(
      origin,
      "expired-with-checkpoint",
      expiredCheckpointRunId,
    );
    const legacyOldRoot = await createLocalRunRoot(
      origin,
      "legacy-old-run",
      legacyOldRunId,
      { legacy: true },
    );
    const unsafeSystemMetadataRoot = await createLocalRunRoot(
      origin,
      "unsafe-system-metadata",
      unsafeSystemMetadataRunId,
      { unsafeSystemMetadata: true },
    );
    const recoveryRoots = [];
    for (const recovery of ["legacy", "nested", "compact", "historic"]) {
      recoveryRoots.push(await createLocalRunRoot(origin, "recovery-" + recovery,
        busyTerminalRunId, { recovery }));
    }
    const recentRecoveryRoot = await createLocalRunRoot(origin, "recent-recovery", busyTerminalRunId, {
      recovery: "compact", lastUsedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    });
    const dirtyRecoveryRoot = await createLocalRunRoot(origin, "dirty-recovery", busyTerminalRunId, {
      recovery: "legacy", dirty: true,
    });
    const committedRecoveryRoot = await createLocalRunRoot(origin, "committed-recovery", busyTerminalRunId, {
      recovery: "compact", committed: true,
    });
    await writeIgnoredTemplate(recoveryRoots[0], AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN);
    await writeIgnoredTemplate(recoveryRoots[1], preDeferredTemplate);
    await writeIgnoredTemplate(recoveryRoots[2], preFippo);
    const ignoredRecoveryRoot = await createLocalRunRoot(origin, "ignored-recovery", busyTerminalRunId, {
      recovery: "legacy",
    });
    await writeIgnoredTemplate(ignoredRecoveryRoot, previousTemplate + "!");
    const unmanagedRecoveryRoot = await createLocalRunRoot(origin, "unmanaged-recovery", busyTerminalRunId, {
      recovery: "historic", unmanaged: true,
    });
    const retainedOnlyRoot = await createLocalRunRoot(origin, "retained-recovery", busyTerminalRunId, {
      recovery: "nested",
    });
    const missingRegistryRoot = path.join(temporaryDirectory, "already-removed-root");
    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      path.join(configDirectory, "settings.json"),
      `${JSON.stringify({
        workspaceRetentionDays: 1,
        objectCacheMaxAgeDays: 30,
        objectCacheMaxBytes: 10 * 1024 * 1024 * 1024,
      }, null, 2)}\n`,
      { mode: 0o600 },
    );
    await writeFile(
      path.join(configDirectory, "runs.json"),
      `${JSON.stringify({
        schemaVersion: 1,
        roots: [
          acceptedRoot,
          dirtyRoot,
          activeRoot,
          unknownRoot,
          recentRoot,
          unmanagedRoot,
          committedRoot,
          ignoredRoot,
          busyRoot,
          expiredSiblingRoot,
          expiredLocalRoot,
          expiredCheckpointRoot,
          legacyOldRoot,
          unsafeSystemMetadataRoot,
          ...recoveryRoots, recentRecoveryRoot, dirtyRecoveryRoot, committedRecoveryRoot,
          ignoredRecoveryRoot, unmanagedRecoveryRoot,
          missingRegistryRoot,
        ],
        retainedRoots: [retainedOnlyRoot],
      }, null, 2)}\n`,
      { mode: 0o600 },
    );

    const preview = await execFileAsync(
      process.execPath,
      [bridgePath, "clean", "--dry-run", "--origin", origin],
      {
        cwd: temporaryDirectory,
        encoding: "utf8",
        timeout: 15_000,
        env: childEnvironment,
      },
    );
    assert.match(preview.stdout, /Inactive Workspace roots: 9/);
    for (const root of recoveryRoots) assert.ok(preview.stdout.includes(root + " · accepted"));
    assert.ok(preview.stdout.includes(recentRecoveryRoot + " · retention_period_active · accepted"));
    assert.match(preview.stdout, /accepted-clean/);
    assert.match(preview.stdout, /workspace-with-expired-sibling/);
    assert.match(preview.stdout, /accepted-dirty · workspace_dirty · accepted/);
    assert.match(preview.stdout, /workspace-with-active-run · workspace_has_open_run · accepted/);
    assert.match(preview.stdout, /expired-local-run · expired/);
    assert.match(preview.stdout, /expired-with-checkpoint · run_not_terminal · expired/);
    assert.match(preview.stdout, /17171717-1717-4717-8717-171717171717 · accepted/);
    assert.match(preview.stdout, /unmanaged · unmanaged_root_entry · accepted/);
    assert.match(preview.stdout, /unsafe-system-metadata · unmanaged_root_entry · accepted/);
    assert.equal(await pathExists(acceptedRoot), true, "dry-run must not delete candidates");
    if (process.platform !== "win32") {
      assert.equal((await stat(readonlySnapshots[0])).mode & 0o777, 0o555,
        "planning never changes snapshot permissions");
    }
    assert.equal(
      JSON.parse(await readFile(path.join(configDirectory, "runs.json"), "utf8")).roots
        .includes(missingRegistryRoot),
      false,
      "a confirmed missing path is pruned from the registry even during dry-run",
    );

    // Simulate the durable cursor left by a previous worker. The next worker
    // still uses the real Git, registry, exact server status and lock guards.
    const cleanupStatePath = path.join(configDirectory, "automatic-cleanup.json");
    const cursor = workspaceIdByRunId.get(dirtyRunId);
    await writePrivateJsonFile(cleanupStatePath, {
      schemaVersion: 1,
      progressByOrigin: { [origin]: { afterWorkspaceId: cursor, incomplete: false } },
    });
    readWorkspaceIds.clear();
    await execFileAsync(process.execPath, [bridgePath, "automatic-cleanup-worker", origin], {
      cwd: temporaryDirectory, env: childEnvironment, timeout: 25_000,
    });
    assert.equal(readWorkspaceIds.has(workspaceIdByRunId.get(acceptedRunId)), false);
    assert.equal(readWorkspaceIds.has(cursor), false);
    assert.equal(await pathExists(acceptedRoot), true, "the worker resumes after the saved cursor");
    assert.equal(await pathExists(expiredSiblingRoot), false, "later eligible roots are reclaimed");
    for (const root of [...recoveryRoots, retainedOnlyRoot]) {
      assert.equal(await pathExists(root), false, "recovery cleanup revalidates the same roots under lock");
    }
    const cleanupState = JSON.parse(await readFile(cleanupStatePath, "utf8"));
    assert.ok(cleanupState.lastSuccessfulAtByOrigin[origin], "daily completion requires a full sweep");
    assert.equal(cleanupState.progressByOrigin[origin], undefined);

    const cleaned = await execFileAsync(
      process.execPath,
      [bridgePath, "clean", "--origin", origin],
      {
        cwd: temporaryDirectory,
        encoding: "utf8",
        timeout: 15_000,
        env: childEnvironment,
      },
    );
    assert.match(cleaned.stdout, /Очистка завершена/);
    assert.equal(await pathExists(acceptedRoot), false);
    assert.equal(await pathExists(expiredSiblingRoot), false);
    assert.equal(await pathExists(dirtyRoot), true);
    assert.equal(await readFile(path.join(readonlySnapshots[1], "snapshot.json"), "utf8"), "{}\n");
    assert.equal(await readFile(outsideContextFile, "utf8"), "Do not chmod or remove\n");
    if (process.platform !== "win32") {
      assert.equal((await stat(readonlySnapshots[1])).mode & 0o777, 0o555,
        "a rejected root keeps its read-only snapshot unchanged");
      assert.equal((await stat(outsideContextFile)).mode & 0o777, 0o444,
        "cleanup never follows a context symlink to chmod its target");
    }
    assert.equal(await pathExists(activeRoot), true);
    assert.equal(await pathExists(unknownRoot), true);
    assert.equal(await pathExists(recentRoot), true, "recent local use restarts retention");
    assert.equal(await pathExists(unmanagedRoot), true, "unknown root data is never deleted");
    assert.equal(await pathExists(committedRoot), true, "unpublished clean commits are never deleted");
    assert.equal(await pathExists(ignoredRoot), true, "ignored user files are never deleted");
    assert.equal(await readFile(path.join(ignoredRecoveryRoot, "workspace", "AGENTS.md"), "utf8"), previousTemplate + "!");
    assert.equal(await pathExists(busyRoot), true, "any open Run keeps the Workspace root active");
    assert.equal(await pathExists(expiredLocalRoot), false, "an old empty expired Run is reclaimed");
    assert.equal(await pathExists(expiredCheckpointRoot), true, "a checkpoint keeps an expired Run resumable");
    assert.equal(await pathExists(legacyOldRoot), false, "a new active Run does not retain a clean old legacy child");
    for (const root of [...recoveryRoots, retainedOnlyRoot]) {
      assert.equal(await pathExists(root), false, "an active sibling does not retain a verified isolated recovery");
    }
    for (const root of [recentRecoveryRoot, dirtyRecoveryRoot, committedRecoveryRoot, ignoredRecoveryRoot, unmanagedRecoveryRoot]) {
      assert.equal(await pathExists(root), true, "short recovery retention preserves recent or unsaved material");
    }
    assert.deepEqual(JSON.parse(await readFile(path.join(configDirectory, "runs.json"), "utf8")).retainedRoots, [],
      "deleted retention-only sources leave no dangling registry entry");
    assert.ok(
      maximumConcurrentOverviewRequests > 1 && maximumConcurrentOverviewRequests <= 4,
      "cleanup should read distinct Workspace states through the bounded pool",
    );
    assert.equal(
      await pathExists(unsafeSystemMetadataRoot),
      true,
      "a directory disguised as system metadata is never deleted",
    );
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (process.platform !== "win32") {
      await execFileAsync("chmod", ["-R", "u+w", temporaryDirectory]).catch(() => undefined);
    }
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("encrypted browser projection exposes only opaque ranges before local decryption", async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-browser-projection-test-"));
  const workspaceDirectory = path.join(temporaryDirectory, "workspace");
  const decryptedManifestPath = path.join(temporaryDirectory, "manifest.json");
  const decryptedFilePath = path.join(temporaryDirectory, "result.md");
  const companyId = "11111111-1111-4111-8111-111111111111";
  const workspaceId = "22222222-2222-4222-8222-222222222222";
  const scopeId = "33333333-3333-4333-8333-333333333333";
  const deviceId = "44444444-4444-4444-8444-444444444444";
  const scope = await webcrypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const scopePublicEncryptionJwk = await webcrypto.subtle.exportKey("jwk", scope.publicKey);
  const scopePrivateJwk = await webcrypto.subtle.exportKey("jwk", scope.privateKey);
  const device = await createAgentEncryptionDevice();

  try {
    await mkdir(path.join(workspaceDirectory, "artifacts"), { recursive: true });
    await mkdir(path.join(workspaceDirectory, ".trelio"), { recursive: true });
    await writeFile(path.join(workspaceDirectory, "AGENTS.md"), "protected\n");
    await writeFile(path.join(workspaceDirectory, "CLAUDE.md"), "@AGENTS.md\n");
    await writeFile(path.join(workspaceDirectory, ".trelio", "workspace.json"), "{}\n");
    await writeFile(path.join(workspaceDirectory, "artifacts", ".gitkeep"), "");
    await writeFile(path.join(workspaceDirectory, "README.md"), "# Итог в README\n");
    await writeFile(path.join(workspaceDirectory, "artifacts", "result.md"), "# Готово\n");
    await execFileAsync("git", ["init", "-b", "main"], { cwd: workspaceDirectory });
    await execFileAsync("git", ["config", "user.name", "Trelio Test"], { cwd: workspaceDirectory });
    await execFileAsync("git", ["config", "user.email", "test@trelio.local"], { cwd: workspaceDirectory });
    await execFileAsync("git", ["add", "--all"], { cwd: workspaceDirectory });
    await execFileAsync("git", ["commit", "-m", "Тест"], { cwd: workspaceDirectory });
    const { stdout: workspaceHeadOutput } = await execFileAsync(
      "git",
      ["rev-parse", "HEAD"],
      { cwd: workspaceDirectory, encoding: "utf8" },
    );
    const workspaceHead = workspaceHeadOutput.trim();

    await withEncryptedWorkspaceBrowserProjection({
      metadata: { workspaceId, workspaceDirectory, objects: [] },
      workspaceHead,
      companyEncryption: {
        runtime: {
          company: { id: companyId },
          scope: { id: scopeId, epoch: 1, publicEncryptionJwk: scopePublicEncryptionJwk },
          device: { id: deviceId },
        },
        device,
      },
      temporaryPrefix: "trelio-browser-projection-test",
    }, async (projection) => {
      const bytes = await readFile(projection.projectionPath);
      assert.equal(bytes.subarray(0, 8).toString("ascii"), "TRELIOP1");
      const indexLength = bytes.readUInt32BE(8);
      const index = JSON.parse(bytes.subarray(12, 12 + indexLength).toString("utf8"));
      const clearIndex = JSON.stringify(index);
      const payloadOffset = 12 + indexLength;

      assert.equal(clearIndex.includes("artifacts"), false);
      assert.equal(clearIndex.includes("result.md"), false);
      assert.equal(clearIndex.includes("README.md"), false);
      assert.equal(index.files.length, 3);
      const manifestRange = index.files.find((file) => file.kind === "manifest");
      await writeFile(
        path.join(temporaryDirectory, "manifest.trelioe1"),
        bytes.subarray(
          payloadOffset + manifestRange.offset,
          payloadOffset + manifestRange.offset + manifestRange.sizeBytes,
        ),
      );
      await decryptFileFromCompanyContainer({
        sourcePath: path.join(temporaryDirectory, "manifest.trelioe1"),
        destinationPath: decryptedManifestPath,
        scopePrivateKey: scope.privateKey,
        scopePrivateJwk,
      });
      const manifest = JSON.parse(await readFile(decryptedManifestPath, "utf8"));
      assert.deepEqual(manifest.files.map((file) => file.path), ["README.md", "artifacts/result.md"]);
      // Проверяем producer и consumer вместе: README из реальной подписанной
      // проекции должен разрешаться в opaque attachment selector того же head.
      const [readmeAttachment] = selectEncryptedProposalFilesFromManifest({
        manifest,
        projectionId: projection.projectionId,
        projectionFileCount: 2,
        workspaceId,
        acceptedHead: workspaceHead,
        filePaths: ["README.md"],
      });
      assert.equal(readmeAttachment.fileName, "README.md");
      const contentRange = index.files.find((file) => file.id === readmeAttachment.sourceFileId);
      assert.equal(contentRange.kind, "content");
      await writeFile(
        path.join(temporaryDirectory, "result.trelioe1"),
        bytes.subarray(
          payloadOffset + contentRange.offset,
          payloadOffset + contentRange.offset + contentRange.sizeBytes,
        ),
      );
      await decryptFileFromCompanyContainer({
        sourcePath: path.join(temporaryDirectory, "result.trelioe1"),
        destinationPath: decryptedFilePath,
        scopePrivateKey: scope.privateKey,
        scopePrivateJwk,
      });
      assert.equal(await readFile(decryptedFilePath, "utf8"), "# Итог в README\n");
    });
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("encrypted derived artifacts validate exact committed source and canonical inventory", async () => {
  const workspaceDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-derived-encrypted-"));
  try {
    await runGit(workspaceDirectory, ["init", "--initial-branch=main"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "trelio@example.test"]);
    const sourceBytes = Buffer.from([0, 1, 2, 3, 4, 255]);
    const sourceDigest = `sha256:${createHash("sha256").update(sourceBytes).digest("hex")}`;
    await mkdir(path.join(workspaceDirectory, "sources"), { recursive: true });
    await mkdir(path.join(workspaceDirectory, "derived", "report"), { recursive: true });
    await writeFile(path.join(workspaceDirectory, "sources", "input.bin"), sourceBytes);
    await writeFile(path.join(workspaceDirectory, "derived", "report", "report.md"), "# Отчёт\n");
    await writeFile(
      path.join(workspaceDirectory, "derived", "report", "extraction-manifest.json"),
      JSON.stringify({
        schemaVersion: 1,
        source: { path: "sources/input.bin", digest: sourceDigest },
        artifact: { path: "derived/report/report.md", type: "markdown" },
        extraction: { method: "test-parser", verificationStatus: "machine_extracted" },
      }),
    );
    await runGit(workspaceDirectory, ["add", "--all"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Derived artifact"]);
    const workspaceHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();

    // An uncommitted replacement must not affect validation of the exact head
    // that the encrypted bundle and signature will publish.
    await writeFile(path.join(workspaceDirectory, "sources", "input.bin"), Buffer.from("changed"));
    const manifests = await validateEncryptedAgentWorkspaceDerivedArtifacts({
      workspaceDirectory,
      workspaceHead,
    });
    assert.equal(manifests.length, 1);
    assert.equal(manifests[0].sourceDigest, sourceDigest);
    assert.equal(manifests[0].artifactPath, "derived/report/report.md");

    const left = {
      id: "11111111-1111-4111-8111-111111111111",
      verificationStatus: "machine_extracted",
      ciphertextSha256: "a".repeat(64),
    };
    const right = {
      id: "22222222-2222-4222-8222-222222222222",
      verificationStatus: "agent_visually_checked",
      ciphertextSha256: "b".repeat(64),
    };
    assert.equal(
      buildEncryptedDerivedArtifactsDigest([left, right]),
      buildEncryptedDerivedArtifactsDigest([right, left]),
      "inventory digest must not depend on local manifest traversal order",
    );
  } finally {
    await rm(workspaceDirectory, { recursive: true, force: true });
  }
});

test("encrypted projection migration uses the backend's canonical id header", async () => {
  const bridgeSource = await readFile(bridgePath, "utf8");

  assert.match(bridgeSource, /\/encrypted-browser-projection-migration`/u);
  assert.match(bridgeSource, /"x-trelio-browser-projection-id": projection\.projectionId/u);
  assert.doesNotMatch(bridgeSource, /"x-trelio-projection-id"/u);
});

test("plugin manifests stay internally synchronized without coupling runtime releases", async () => {
  const codexManifest = JSON.parse(await readFile(
    path.join(pluginDirectory, ".codex-plugin", "plugin.json"),
    "utf8",
  ));
  const claudeManifest = JSON.parse(await readFile(
    path.join(pluginDirectory, ".claude-plugin", "plugin.json"),
    "utf8",
  ));
  const claudeMcpManifest = JSON.parse(await readFile(
    path.join(pluginDirectory, ".mcp.json"),
    "utf8",
  ));
  const claudeMarketplace = JSON.parse(await readFile(
    path.resolve(pluginDirectory, "..", "..", ".claude-plugin", "marketplace.json"),
    "utf8",
  ));
  const claudeMarketplaceEntry = claudeMarketplace.plugins.find(
    (plugin) => plugin.name === "trelio-agent-workspaces",
  );

  assert.match(PLUGIN_VERSION, /^\d+\.\d+\.\d+$/u);
  assert.match(HOST_RUNTIME_VERSION, /^\d+\.\d+\.\d+$/u);
  assert.equal(codexManifest.version, claudeManifest.version);
  assert.equal(claudeMarketplaceEntry?.version, codexManifest.version);
  // Marketplace copy must describe only the stable host contract. Provider
  // capability lists and delivery details come from the live catalog instead.
  for (const description of [
    codexManifest.description,
    claudeManifest.description,
    claudeMarketplaceEntry?.description,
  ]) {
    assert.match(description, /live skill catalogs/u);
    assert.match(description, /backend-managed signed runtimes/u);
    assert.doesNotMatch(description, /local communication runtimes/u);
  }
  assert.match(
    codexManifest.interface.longDescription,
    /backend-managed навыками.*декларативный Remote MCP.*signed runtimes/u,
  );
  assert.equal(typeof codexManifest.mcpServers, "object");
  assert.deepEqual(
    {
      brandColor: codexManifest.interface.brandColor,
      composerIcon: codexManifest.interface.composerIcon,
      logo: codexManifest.interface.logo,
      logoDark: codexManifest.interface.logoDark,
    },
    {
      brandColor: "#1F8FFF",
      composerIcon: "./assets/trelio-composer-icon.svg",
      logo: "./assets/trelio-logo.svg",
      logoDark: "./assets/trelio-logo-dark.svg",
    },
  );
  for (const assetPath of [
    codexManifest.interface.composerIcon,
    codexManifest.interface.logo,
    codexManifest.interface.logoDark,
  ]) {
    assert.equal((await stat(path.join(pluginDirectory, assetPath))).isFile(), true);
  }
  // The runtime is released before its companion shell. Check the exact
  // registration and routing for the installed generation. The 3.3.0 tag
  // declares the Code Mode exception. Older shells pin eager exposure,
  // while the hybrid shell leaves discovery to the client for both routes.
  const servers = codexManifest.mcpServers;
  const localMcp = {
    command: "./scripts/launch-trelio-node",
    omit_tools_from: ["deferred", "code_mode"],
    args: ["./scripts/trelio-host-runtime-loader.mjs", "mcp"],
    cwd: ".",
    env_vars: [
      "CODEX_MCP_NODE_PATH",
      "CODEX_BROWSER_USE_NODE_PATH",
      "CODEX_ELECTRON_RESOURCES_PATH",
      "CODEX_CLI_PATH",
      "CODEX_HOME",
      "XDG_CACHE_HOME",
      "HOME",
      "USERPROFILE",
      "LOCALAPPDATA",
      "PATH",
    ],
    tool_timeout_sec: 660,
  };
  if (Object.hasOwn(servers, "trelio-runtime")) {
    assert.deepEqual(Object.keys(servers).sort(), ["trelio-runtime", "trelio-runtime-local"]);
    const omitToolsFrom = servers["trelio-runtime"].omit_tools_from;
    const legacyException = codexManifest.version === "3.3.0" && omitToolsFrom?.includes("code_mode");
    const codexMcp = {
      ...localMcp,
      omit_tools_from: legacyException ? localMcp.omit_tools_from : omitToolsFrom?.length === 0 ? [] : ["deferred"],
    };
    assert.deepEqual(servers["trelio-runtime"], {
      ...codexMcp, args: [...codexMcp.args, "--codex", "remote"], startup_timeout_sec: 60,
    });
    // The independently released Codex shell can add a startup deadline
    // while the deployed plugin still inherits Codex's earlier default.
    const { startup_timeout_sec: localStartupTimeout, ...localServer } = servers["trelio-runtime-local"];
    if (localStartupTimeout !== undefined) assert.equal(localStartupTimeout, 60);
    assert.deepEqual(localServer, {
      ...codexMcp, args: [...codexMcp.args, "--codex", "local"],
    });
  } else {
    const { startup_timeout_sec: remoteStartupTimeout, ...remoteMcp } = servers.trelio;
    if (remoteStartupTimeout !== undefined) assert.equal(remoteStartupTimeout, 60);
    assert.deepEqual(remoteMcp, {
      url: "https://trelio.ru/mcp",
      omit_tools_from: ["deferred", "code_mode"],
      oauth: { clientId: "trelio_agent_workspaces_v1" },
    });
    assert.deepEqual(servers["trelio-remote-skills"], localMcp);
  }
  const claudeLocalMcp = {
    type: "stdio",
    command: "${CLAUDE_PLUGIN_ROOT}/scripts/launch-trelio-node",
    args: ["${CLAUDE_PLUGIN_ROOT}/scripts/trelio-host-runtime-loader.mjs", "mcp"],
    cwd: "${CLAUDE_PLUGIN_ROOT}",
  };
  assert.deepEqual(Object.keys(claudeMcpManifest.mcpServers).sort(), ["trelio", "trelio-remote-skills"]);
  assert.deepEqual(claudeMcpManifest.mcpServers["trelio-remote-skills"], claudeLocalMcp);
  // The signed runtime ships before the shell. Both generations must keep
  // their exact server name and transport with no change to the local lane.
  const claudeRemote = claudeMcpManifest.mcpServers.trelio;
  if (claudeRemote.type === "stdio") {
    assert.deepEqual(claudeRemote, {
      ...claudeLocalMcp,
      args: [...claudeLocalMcp.args, "--desktop-oauth", "claude-code"],
    });
  } else {
    // The current shell points to Fippo. The previous shell can still use
    // Trelio, so allow both exact endpoints while checking the rest as before.
    const { url, ...httpServer } = claudeRemote;
    assert.ok(
      ["https://fippo.to/mcp", "https://trelio.ru/mcp"].includes(url),
      "Claude HTTP MCP must use the current Fippo endpoint or the previous Trelio endpoint.",
    );
    assert.deepEqual(httpServer, {
      type: "http",
      oauth: { clientId: "trelio_agent_workspaces_v1" },
    });
  }

  const posixLauncher = await stat(path.join(
    pluginDirectory,
    "scripts",
    "launch-trelio-node",
  ));
  const windowsLauncher = await stat(path.join(
    pluginDirectory,
    "scripts",
    "launch-trelio-node.cmd",
  ));
  assert.equal(posixLauncher.isFile(), true);
  assert.notEqual(posixLauncher.mode & 0o111, 0, "POSIX launcher must remain executable");
  assert.equal(windowsLauncher.isFile(), true);
});

test("runtime CI pins Node 22 and avoids the parent test-runner IPC", async () => {
  const workflowSource = await readFile(
    path.resolve(testDirectory, "..", ".github", "workflows", "runtime-tests.yml"),
    "utf8",
  );

  // A floating `22` selected 22.23.1 from the macOS runner cache while the
  // other platforms used 22.23.2. Exact patch parity removes that mismatch.
  // Direct execution keeps each file's node:test harness in its own process
  // and avoids the parent runner's intermittent serialized IPC corruption.
  // Both Windows jobs pin the same patch as generic tests, the native
  // build, tagged packaging and the two diff/receipt verifier jobs.
  assert.equal([...workflowSource.matchAll(/node-version: 22\.23\.2/gu)].length, 8);
  assert.doesNotMatch(workflowSource, /node-version: 22(?:\s|$)/u);
  // Read only the generic job. Its adjacent job can change as CI is split.
  const genericJobSource = workflowSource.match(/^  node-tests:\n([\s\S]*?)(?=^  [\w-]+:)/mu)?.[1];
  assert.ok(genericJobSource, "generic host job is present");
  const directTests = [
    ...genericJobSource.matchAll(/node tests\/([^\s]+\.test\.mjs)/gu),
  ].map((match) => match[1]);
  const partitionedTests = [
    ...genericJobSource.matchAll(/node scripts\/runtime-ci-plan\.mjs run-suite --name ([\w-]+)/gu),
  ].map(([, suite]) => path.basename(RUNTIME_CI_SUITES[suite]));
  // The host and its dedicated native partition together must cover every
  // test file exactly once. A missing or duplicate suite still fails here.
  const hostTests = (await readdir(testDirectory))
    .filter((name) => name.endsWith(".test.mjs")).sort();
  assert.deepEqual([...directTests, ...partitionedTests].sort(), hostTests);
  assert.doesNotMatch(genericJobSource, /node --test/u);
});

test("POSIX Node launcher uses the bundled Codex runtime without a PATH alias", {
  skip: process.platform === "win32",
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-node-launcher-"));
  const cacheDirectory = path.join(temporaryDirectory, "cache");
  const emptyBinDirectory = path.join(temporaryDirectory, "empty-bin");
  const oldNodePath = path.join(temporaryDirectory, "old-node");
  const bundledNodePath = path.join(
    cacheDirectory,
    "codex-runtimes",
    "codex-primary-runtime",
    "dependencies",
    "node",
    "bin",
    "node",
  );
  const invocationPath = path.join(temporaryDirectory, "invocation.txt");
  const launcherPath = path.join(pluginDirectory, "scripts", "launch-trelio-node");

  try {
    await mkdir(path.dirname(bundledNodePath), { recursive: true });
    await mkdir(emptyBinDirectory, { recursive: true });
    await writeFile(oldNodePath, [
      "#!/bin/sh",
      "if [ \"${1:-}\" = \"--version\" ]; then printf '%s\\n' 'v20.19.0'; exit 0; fi",
      `printf '%s\\n' 'old runtime must not launch' > ${JSON.stringify(invocationPath)}`,
      "exit 97",
      "",
    ].join("\n"), { mode: 0o755 });
    await writeFile(bundledNodePath, [
      "#!/bin/sh",
      "if [ \"${1:-}\" = \"--version\" ]; then printf '%s\\n' 'v24.19.0'; exit 0; fi",
      `printf '%s\\n' \"$@\" > ${JSON.stringify(invocationPath)}`,
      "",
    ].join("\n"), { mode: 0o755 });

    await execFileAsync(
      launcherPath,
      ["./scripts/trelio-remote-mcp.mjs", "--launcher-probe"],
      {
        cwd: pluginDirectory,
        encoding: "utf8",
        env: {
          CODEX_MCP_NODE_PATH: oldNodePath,
          XDG_CACHE_HOME: cacheDirectory,
          HOME: temporaryDirectory,
          PATH: emptyBinDirectory,
        },
      },
    );

    assert.equal(
      await readFile(invocationPath, "utf8"),
      "./scripts/trelio-remote-mcp.mjs\n--launcher-probe\n",
    );
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("compact protected runtime keeps the immutable Run safety kernel", () => {
  assert.doesNotMatch(AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN, /continue_(?:trelio|fippo)_workspace_action/u);
  // Runtime AGENTS.md is always loaded. Pin only immutable safety and lifecycle
  // boundaries here; scenario procedures are validated in their references.
  for (const identifier of [
    "plan_my_agent_profile_update",
    "plan_agent_instructions_update",
    "runtimeSessionProof",
    "WORKSPACE_CONTEXT.md",
    "worklog-format.md",
    "action.server",
    "action.tool",
  ]) {
    assert.match(AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN, new RegExp(identifier, "u"));
  }

  for (const invariant of [
    /Не записывай в Git секреты, cookies, токены, локальные сессии, зависимости или кэши/u,
    /Не изменяй `AGENTS\.md`, `CLAUDE\.md`, `\.trelio\/\*\*` и read-only `\.\.\/context\/\*\*`/u,
    /Новый Run записывает ровно в одну папку в Fippo: папку задачи либо выбранную именованную папку/u,
    /exact diff.*только после явного подтверждения/u,
    /Доказательство допуска добавляет клиент/u,
    /сохрани код и reason.*диагностику Fippo/u,
    /Проверяй Hooks только у подтверждённого прежнего маршрута Codex или Claude Code/u,
    /Не обходи gate другим MCP, HTTP, browser или shell/iu,
    /Native Fippo MCP и bundled bridge – единственный control\/data plane/u,
    /загружай только соответствующий reference.*не читай все references заранее/u,
    /`\.\.\/context\/agent-instructions\.md`.*`\.\.\/context\/user-profile\.md`.*`\.\.\/context\/run-checkpoint\.json`.*`WORKSPACE_CONTEXT\.md`/u,
    /pinned authority snapshot.*не заменяй его более новой live revision/u,
    /До работы и после compaction полностью прочитай по порядку/u,
    /короткое активное резюме.*до 15 000 символов/u,
    /Формат журнала доступен read-only в `\.\.\/context\/worklog-format\.md`.*bridge сам создаёт/u,
    /Не создавай дубликат вручную/u,
    /Agent Secret: <текущее safe название> \(secretId: <UUID>\)/u,
    /Секретные значения никогда не передавай модели, MCP, prompt, env, argv/u,
    /returned `action\.arguments` без изменений через указанные в ответе `action\.server` и `action\.tool`/u,
    /без shell/u,
    /`sources\/`.*`work\/`.*`artifacts\/`/u,
    /action `checkpoint`.*границы реплики\/сессии, compaction или передачи/u,
    /Перед блокирующим вопросом.*action `pause`/u,
    /отдельными user-decision flows.*без действия пользователя/u,
    /Accepted Run, вывод агента и inferred progress сами не разрешают immediate mutation/u,
    /Заверши Run action `finish`/u,
    /`taskOutcome`.*только рекомендует status proposal/u,
    /устаревший base head.*начни новый Run/u,
  ]) {
    assert.match(AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN, invariant);
  }

  for (const conditionalProcedure of [
    "search_agent_guidance",
    "integrationRouting",
    "MCP_SEARCH_TIMEOUT",
    "prepare_agent_secret_browser_fill",
    "propose_task_comment",
    "workStartProposal",
  ]) {
    assert.doesNotMatch(
      AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN,
      new RegExp(conditionalProcedure, "u"),
    );
  }
});

// The published shell and candidate can phrase the same rule differently.
// Both forms require reading the applicable references before the tool call
// and processing follow-ups after compaction.
const workerReadsReferencesBeforeCall =
  /(?:До связанного tool call\s+полностью прочитай все подходящие references|Для каждого запроса и дополнения до вызова полностью прочитай подходящие\s+references)/u;
const workerHandlesFollowUpsAfterCompaction =
  /(?:Поздняя просьба не поглощается текущей работой даже после compaction|После compaction\s+учти все поздние просьбы)/u;

test("workspace worker routes every high-risk scenario to a mandatory reference", async () => {
  const workerDirectory = path.join(pluginDirectory, "skills", "trelio-workspace-worker");
  const mainSkill = await readFile(path.join(workerDirectory, "SKILL.md"), "utf8");
  const references = [
    "setup-and-recovery.md",
    "instruction-management.md",
    "meetings.md",
    "scope-and-context.md",
    "workspace-relations.md",
    "run-recovery.md",
    "accepted-workspace-read.md",
    "workspace-context-review.md",
    "workspace-transfer.md",
    "task-controls.md",
    "task-comment-proposals.md",
    "task-status-proposals.md",
    "task-checklist-proposals.md",
    "task-proposal-bundles.md",
    "agent-run.md",
    "task-run.md",
    "ocr-and-vision.md",
    "external-services.md",
    "agent-procedures.md",
    "agent-secrets.md",
  ];

  assert.match(mainSkill, workerReadsReferencesBeforeCall);
  assert.match(mainSkill, workerHandlesFollowUpsAfterCompaction);
  const agentRunReference = await readFile(
    path.join(workerDirectory, "references", "agent-run.md"),
    "utf8",
  );
  assert.match(agentRunReference, /последний переносимый draft инициатора на текущем принятом\s+head/u);
  assert.match(agentRunReference, /через `checkpoint`/u);
  assert.match(agentRunReference, /startNewRun=true/u);
  assert.match(agentRunReference, /с точным `workspaceId`\s+либо координатами задачи/u);
  assert.match(agentRunReference, /Один Run пишет в один Workspace/u);
  assert.match(agentRunReference, /Сначала выполни `scope-and-context\.md`/u);
  assert.match(agentRunReference, /Не угадывай\s+ID, не повторяй discovery/u);
  const scopeReference = await readFile(
    path.join(workerDirectory, "references", "scope-and-context.md"),
    "utf8",
  );
  assert.match(scopeReference, /Не вызывай `list_workspaces` лишь для поиска контекста/u);
  assert.match(scopeReference, /Один раз вызови единый `search`/u);
  assert.match(scopeReference, /Вызов ищет активные\/\s+архивные Workspace, проекты, активные\/архивные задачи/u);
  assert.match(scopeReference, /Архив имеет `\[Архив\]`\s+в названии/u);
  assert.match(scopeReference, /необязательные уточнения[\s\S]*не обязательные этапы подряд/u);
  assert.match(scopeReference, /не сужай поиск Workspace до\s+одного проекта, если он связан с несколькими/u);
  assert.match(scopeReference, /Правила компании\/проекта не\s+поисковые документы/u);
  assert.match(scopeReference, /вызови один `get_tasks` в нужном порядке, не последовательные `get_task`/u);
  assert.match(scopeReference, /Текущие `get_task`\/`get_tasks` возвращают `schemaVersion: 3`/u);
  assert.match(scopeReference, /текстовый `content` –\s+лишь краткое описание/u);
  assert.match(scopeReference, /одна структурированная `task`; текстовый `content` –\s+лишь краткое описание/u);
  assert.match(scopeReference, /Разреши `instructionScope\.orderedLayerKeys` item по этому объединению/u);
  assert.match(scopeReference, /Не переноси\s+company\/project\/personal слой на задачу, которая на него не ссылается/u);
  assert.match(scopeReference, /проверь `task\.deferredSections`/u);
  assert.match(scopeReference, /Один `get_task_sections`/u);
  assert.match(scopeReference, /не повторяй `get_task` и не запрашивай всё\s+по умолчанию/u);
  assert.match(scopeReference, /`itemCount: 0` – точно пусто, `null` – не посчитано/u);
  assert.match(scopeReference, /без повторения\s+инструкций, core, connections и related workspaces/u);
  assert.match(scopeReference, /Schema v1\/v2 не поддерживаются/u);
  assert.match(scopeReference, /несовместимость plugin\/backend/u);
  assert.match(scopeReference, /Внутри Run действуют закреплённые\s+`agent-instructions\.md`\/`user-profile\.md`/u);
  assert.match(scopeReference, /После загрузки не повторяй его,\s+кроме управления правилами/u);
  const relationsReference = await readFile(
    path.join(workerDirectory, "references", "workspace-relations.md"), "utf8",
  );
  assert.match(scopeReference, /workspace-relations\.md/u);
  assert.match(agentRunReference, /run-recovery\.md/u);
  assert.match(relationsReference, /двумя независимыми стабильными\s+идентификаторами/u);
  assert.match(relationsReference, /вызови\s+`link_workspace_task` без формального подтверждения/u);
  assert.match(relationsReference, /всю принятую папку\s+текущим и будущим читателям задачи/u);
  assert.match(relationsReference, /редакторы –\s+write\/Run/u);
  assert.match(relationsReference, /Комментарий или\s+уведомление не добавляй без отдельной просьбы/u);
  assert.match(relationsReference, /неясность раскрытия всей папки требуют вопроса/u);
  assert.match(relationsReference, /Слабое совпадение\s+игнорируй/u);
  assert.match(relationsReference, /`link_workspace_project`/u);
  assert.match(relationsReference, /Основной проект и правила сохраняются/u);
  assert.match(scopeReference, /Доступ к Workspace – объединение/u);
  assert.match(scopeReference, /участник\/модератор получает write\/Run/u);
  assert.match(scopeReference, /Производный доступ не даёт управление связями/u);
  assert.match(scopeReference, /Реестр, контакт и встреча дают смысловые ссылки, сами по себе не доступ/u);
  const acceptedReadReference = await readFile(
    path.join(workerDirectory, "references", "accepted-workspace-read.md"),
    "utf8",
  );
  assert.match(mainSkill, /references\/accepted-workspace-read\.md/u);
  assert.match(acceptedReadReference, /Один раз вызови `prepare_agent_workspace_read`/u);
  assert.match(acceptedReadReference, /точный `bridge\.action`/u);
  assert.match(acceptedReadReference, /не превращай в shell-команду и не ищи в PATH/u);
  assert.match(acceptedReadReference, /не создаёт Run, lease,\s+checkpoint, предложение статуса/u);
  assert.match(acceptedReadReference, /сначала прочитай `\.\.\/context\/agent-instructions\.md`,\s+затем/u);
  assert.match(acceptedReadReference, /Само чтение не требует Run/u);
  assert.match(acceptedReadReference, /фиксация разрешена effective rules или поручением/u);
  assert.match(acceptedReadReference, /workspace-context-review\.md/u);
  const taskControlsReference = await readFile(
    path.join(workerDirectory, "references", "task-controls.md"),
    "utf8",
  );
  assert.match(taskControlsReference, /`get_task_sections\.sections\.controls`/u);
  assert.match(taskControlsReference, /личные\s+контроли авторизованного пользователя/u);
  for (const referenceName of references) {
    assert.match(mainSkill, new RegExp(`references/${referenceName.replaceAll(".", "\\.")}`, "u"));
    const reference = await readFile(path.join(workerDirectory, "references", referenceName), "utf8");
    assert.match(reference, /Полностью прочитай файл/u);
  }
});

test("bundled instructions narrow structured MCP search timeouts without a blind retry", async () => {
  const scopeReference = await readFile(
    path.join(
      pluginDirectory,
      "skills",
      "trelio-workspace-worker",
      "references",
      "scope-and-context.md",
    ),
    "utf8",
  );
  const diagnosticsSkill = await readFile(
    path.join(pluginDirectory, "skills", "trelio-diagnostics", "SKILL.md"),
    "utf8",
  );

  for (const instructions of [scopeReference, diagnosticsSkill]) {
    assert.match(instructions, /`MCP_SEARCH_TIMEOUT`/u);
    assert.match(instructions, /не транспорт|не 504/iu);
    assert.match(instructions, /точны(?:е|ми)\s+`companySlugs`/iu);
    assert.match(instructions, /максимум один/iu);
    assert.match(instructions, /не больше двух|не более чем двумя/iu);
    assert.match(instructions, /`projectSlugs`/u);
  }

  assert.match(scopeReference, /Не склеивай/u);
  assert.match(scopeReference, /HTTP 504 без структурированного `MCP_SEARCH_TIMEOUT`/u);
  assert.match(diagnosticsSkill, /Не запускай login, не переустанавливай плагин/u);
  assert.match(diagnosticsSkill, /Обычный HTTP 504 относится к транспортным ошибкам/u);
});

test("Claude OAuth recovery keeps the plugin-qualified MCP server name", async () => {
  const diagnosticsSkill = await readFile(
    path.join(pluginDirectory, "skills", "trelio-diagnostics", "SKILL.md"),
    "utf8",
  );
  const onboardingSkill = await readFile(
    path.join(pluginDirectory, "skills", "trelio-project-onboarding", "SKILL.md"),
    "utf8",
  );
  const repositoryRoot = pluginRepositoryRoot;
  const publicInstructions = await Promise.all([
    readFile(path.join(repositoryRoot, "README.md"), "utf8"),
    readFile(path.join(repositoryRoot, "docs", "plugin-setup-and-policies.md"), "utf8"),
    readFile(path.join(pluginDirectory, "README.md"), "utf8"),
  ]);
  const exactLogin = /claude mcp login plugin:trelio-agent-workspaces:trelio/u;
  const unqualifiedLogin = /claude mcp login trelio(?:\s|`)/u;

  const manifest = JSON.parse(await readFile(path.join(pluginDirectory, ".mcp.json"), "utf8"));
  const localOAuth = manifest.mcpServers.trelio.type === "stdio";
  for (const instructions of publicInstructions) {
    assert.doesNotMatch(instructions, unqualifiedLogin);
    // Public setup follows the configured transport; the CLI login stays
    // documented only in recovery for older HTTP registrations.
    if (localOAuth) {
      assert.match(instructions, /`trelio_connect` на сервере `plugin:trelio-agent-workspaces:trelio`/u);
      assert.match(instructions, /`list_companies` в этом же чате/u);
      assert.doesNotMatch(instructions, exactLogin);
    } else {
      assert.match(instructions, exactLogin);
    }
  }
  if (localOAuth) {
    assert.match(diagnosticsSkill, /Прежняя HTTP-регистрация/u);
    assert.match(onboardingSkill, /подтверждённых прежних HTTP-регистраций/u);
  }
  for (const instructions of [diagnosticsSkill, onboardingSkill]) {
    assert.match(instructions, exactLogin);
    assert.doesNotMatch(instructions, unqualifiedLogin);
    assert.match(instructions, /`Connected`/u);
    assert.match(instructions, /`list_companies`/u);
    assert.match(instructions, /запусти новую `claude` из той же (?:точной\s+рабочей )?папки/u);
  }
});

test("folder onboarding keeps Git and file mechanics in the host runtime", async () => {
  const onboardingSkill = await readFile(
    path.join(pluginDirectory, "skills", "trelio-project-onboarding", "SKILL.md"),
    "utf8",
  );
  const runtimeSource = await readFile(
    path.resolve(testDirectory, "../host-runtime/scripts/trelio-folder-onboarding.mjs"),
    "utf8",
  );

  assert.match(onboardingSkill, /`intent=folder_onboarding`/u);
  assert.match(onboardingSkill, /`folder_onboarding_apply`/u);
  assert.match(onboardingSkill, /не воспроизводи эти проверки shell-командами/iu);
  assert.doesNotMatch(onboardingSkill, /```gitignore|git cat-file|git ls-tree|git check-ignore/u);
  assert.doesNotMatch(onboardingSkill, /refs\/codex\/turn-diffs\/checkpoints/u);

  assert.match(runtimeSource, /refs\\\/codex\\\/turn-diffs\\\/checkpoints/u);
  assert.match(runtimeSource, /--batch-all-objects/u);
  assert.match(runtimeSource, /check-ignore/u);
  assert.match(runtimeSource, /\/workspaces\//u);
  assert.match(runtimeSource, /TRELIO_FOLDER_ONBOARDING_PLAN_STALE/u);
  assert.match(runtimeSource, /restoreWrittenFile/u);
});

test("plugin exposes folder-first onboarding and delegates local setup decisions to runtime", async () => {
  const codexManifest = JSON.parse(await readFile(
    path.join(pluginDirectory, ".codex-plugin", "plugin.json"),
    "utf8",
  ));
  const workerAgentMetadata = await readFile(
    path.join(pluginDirectory, "skills", "trelio-workspace-worker", "agents", "openai.yaml"),
    "utf8",
  );
  const onboardingSkill = await readFile(
    path.join(pluginDirectory, "skills", "trelio-project-onboarding", "SKILL.md"),
    "utf8",
  );
  const onboardingAgentMetadata = await readFile(
    path.join(pluginDirectory, "skills", "trelio-project-onboarding", "agents", "openai.yaml"),
    "utf8",
  );
  const normalized = onboardingSkill.replace(/\s+/gu, " ");

  // The shell owns the public name. Check all three prompts verbatim for
  // the tested shell generation while keeping the installed legacy shell
  // compatible with the same folder-first runtime contract.
  const { displayName, developerName, defaultPrompt } = codexManifest.interface;
  assert.ok(["Trelio", "Fippo"].includes(developerName));
  assert.equal(displayName, `${developerName} Agent Workspaces`);
  assert.deepEqual(defaultPrompt, [
    `Настрой ${displayName} для текущей рабочей папки.`,
    `Проверь установку ${displayName} и объясни, что мешает работе.`,
    `Возьми доступную задачу ${developerName}, выполни её, содержательно сообщи результат и сохрани материалы в рабочем пространстве.`,
  ]);
  const folderGateIndex = onboardingSkill.indexOf('id="confirm-the-working-folder-first"');
  const prerequisiteIndex = onboardingSkill.indexOf('id="check-prerequisites"');
  const diagnosticIndex = onboardingSkill.indexOf("diagnose_trelio_installation");
  const companyResolutionIndex = onboardingSkill.indexOf("Выбери компанию только");
  assert.ok(folderGateIndex >= 0);
  assert.ok(prerequisiteIndex > folderGateIndex);
  assert.ok(diagnosticIndex > folderGateIndex && diagnosticIndex < prerequisiteIndex);
  assert.ok(companyResolutionIndex > prerequisiteIndex);

  // The plugin owns user choices; the runtime owns Git/file classification.
  assert.match(onboardingSkill, /основная папка открытого локального проекта/u);
  assert.match(onboardingSkill, /"intent":"folder_onboarding"/u);
  assert.match(onboardingSkill, /единственная каноническая классификация папки/u);
  assert.match(onboardingSkill, /отдельную обычную\s+постоянную папку без Git/u);
  assert.doesNotMatch(onboardingSkill, /папку проекта без Git/u);
  assert.doesNotMatch(normalized, /git check-ignore|git ls-files|git cat-file|git ls-tree/u);
  assert.match(onboardingSkill, /`plan\.preview\.managedBlock`/u);
  assert.match(onboardingSkill, /`folder_onboarding_apply`/u);
  assert.match(onboardingSkill, /без изменения operation\/parameters/u);
  assert.match(onboardingSkill, /stale\/CAS conflict/u);

  // Runtime owns the local state machine and returns actions with explicit
  // authority instead of asking the model to combine doctor fields.
  assert.match(onboardingSkill, /`diagnose_trelio_installation`/u);
  assert.match(onboardingSkill, /`intent=onboarding`/u);
  for (const code of [
    "INSTALL_NODE_RUNTIME",
    "INSTALL_STANDALONE_GIT",
    "REPAIR_LOADED_PLUGIN_SHELL",
    "REVIEW_CODEX_DIRECT_ROUTING",
    "REPAIR_CODEX_DIRECT_ROUTING_MANUALLY",
    "START_BRIDGE_PAIRING",
    "CONTINUE_BRIDGE_PAIRING",
  ]) {
    assert.ok(onboardingSkill.includes(`\`${code}\``), `${code} must remain an explicit action code`);
  }
  assert.match(onboardingSkill, /второй doctor не запускай/u);
  assert.match(onboardingSkill, /после отдельного подтверждения вызови exact apply/u);
  assert.match(onboardingSkill, /Stale plan\s+перечитай/u);
  assert.match(onboardingSkill, /полностью перезапусти Codex\/ChatGPT/u);
  assert.match(onboardingSkill, /вернись в этот\s+же чат/u);
  assert.match(onboardingSkill, /Новый чат с той же выбранной папкой нужен только/u);
  assert.doesNotMatch(onboardingSkill, /новый чат\s+(?:того же )?проекта/iu);
  assert.match(onboardingSkill, /bootstrap fallback/u);
  assert.match(onboardingSkill, /trelio-host-runtime-loader\.mjs bridge doctor --json/u);
  assert.match(onboardingSkill, /Не сканируй caches/u);
  assert.match(onboardingSkill, /Node\.js LTS ≥22/u);
  assert.match(onboardingSkill, /`INSTALL_STANDALONE_GIT`/u);
  assert.match(onboardingSkill, /не ищи глобальный `trelio-workspace`/u);

  assert.match(onboardingSkill, /`claude mcp login plugin:trelio-agent-workspaces:trelio`/u);
  assert.doesNotMatch(onboardingSkill, /`claude mcp login trelio`/u);
  assert.match(onboardingSkill, /`Connected`/u);
  assert.match(onboardingSkill, /`list_companies`/u);
  assert.match(onboardingSkill, /запусти новую\s+`claude` из той же папки/u);
  assert.match(onboardingSkill, /`\/reload-plugins`/u);

  // OAuth, the manual trust boundary and company selection stay independent.
  // The bundled admission test below covers both generations of shell guidance.
  assert.match(onboardingSkill, /Проверь OAuth свежим `list_companies`/u);
  assert.match(onboardingSkill, /Не автоматизируй\s+доверие/u);
  assert.match(onboardingSkill, /явный slug – полное совпадение/u);
  assert.match(onboardingSkill, /display name – единственное точное совпадение/u);
  assert.match(onboardingSkill, /имя папки\/repository[\s\S]{0,100}не являются\s+evidence/iu);
  assert.match(onboardingSkill, /Для `plain` и точного `encrypted` прочитай `get_agent_instructions`/u);
  assert.match(onboardingSkill, /`operation=encryption_setup`/u);
  assert.match(onboardingSkill, /`encryptionState=encrypted` и\s+`selfTest\.status=passed`/u);

  assert.doesNotMatch(onboardingSkill, /<!-- trelio-agent-workspaces:start -->/u);
  assert.match(onboardingSkill, /Их канонический текст принадлежит runtime/u);
  assert.match(onboardingSkill, /Не предлагай commit/u);

  assert.match(normalized, /Остальные загрузи через `get_agent_skill`/u);
  assert.match(onboardingSkill, /`setup_required` – администраторская настройка/u);
  assert.match(onboardingSkill, /`project_membership`/u);
  assert.match(onboardingSkill, /строго проектные навыки появятся/u);
  assert.doesNotMatch(onboardingSkill, /\[TODO:/u);
  assert.match(onboardingAgentMetadata, /Настройка (?:Fippo|Trelio) в папке/u);
  assert.match(onboardingAgentMetadata, /\$trelio-project-onboarding/u);
  assert.match(workerAgentMetadata, /для работы с (?:Fippo|Trelio) и безопасного сохранения результата/u);
});
test("Codex installation checks the loaded transport before starter onboarding", async () => {
  const repositoryRoot = pluginRepositoryRoot;
  const instructionPaths = [
    path.join(repositoryRoot, "README.md"),
    path.join(repositoryRoot, "docs", "plugin-setup-and-policies.md"),
    path.join(pluginDirectory, "README.md"),
  ];

  const manifest = JSON.parse(await readFile(path.join(pluginDirectory, ".codex-plugin", "plugin.json"), "utf8"));
  const mcpRuntime = Object.hasOwn(manifest.mcpServers, "trelio-runtime");
  const legacyInstallCommand = "codex plugin add trelio-agent-workspaces@trelio-plugins";
  for (const instructionPath of instructionPaths) {
    const instructions = await readFile(instructionPath, "utf8");
    // Hosted CI checks the current plugin source, while the shipped shell
    // can still document marketplace onboarding. Keep the same ordering
    // contract across both supported entry points.
    const directSetup = instructions.includes("#codex-standalone-mcp");
    const installIndex = instructions.indexOf(directSetup
      ? "«Подключить Codex»"
      : legacyInstallCommand);
    const liveProbeIndex = instructions.indexOf("get_agent_instructions");
    const starterIndex = instructions.search(/starter prompt|готовый запрос/u);

    assert.ok(installIndex >= 0, `${instructionPath} must include the supported setup entry point`);
    assert.ok(
      liveProbeIndex > installIndex,
      `${instructionPath} must describe the protected read after setup`,
    );
    assert.ok(
      starterIndex > liveProbeIndex,
      `${instructionPath} must describe the protected read before the starter prompt`,
    );
    if (directSetup) {
      const installerIndex = instructions.indexOf("#codex-standalone-mcp", installIndex);
      assert.ok(installerIndex > installIndex && installerIndex < liveProbeIndex);
      assert.match(instructions.slice(installerIndex, liveProbeIndex), /OAuth|trelio_connect/u);
      assert.ok(!instructions.slice(installIndex, liveProbeIndex).includes(legacyInstallCommand),
        `${instructionPath} must keep plugin installation out of direct MCP setup`);
    } else if (mcpRuntime) {
      const connectIndex = instructions.indexOf("trelio_connect", installIndex);
      assert.ok(connectIndex > installIndex && connectIndex < liveProbeIndex);
      assert.match(instructions, /(?:hooks|PreToolUse|matcher)/u);
    } else {
      assert.match(instructions, /Codex Desktop/u);
      assert.match(instructions, /Codex CLI[\s\S]{0,100}`\/hooks`/u);
      assert.match(instructions, /настройка\s+продолжается\s+без паузы/u);
      assert.match(instructions, /TRELIO_RUNTIME_HOOK_REQUIRED/u);
      assert.match(instructions, /reason=missing/u);
      assert.match(instructions, /не доверяет\s+plugin-bundled\s+hooks\s+автоматически/u);
      assert.match(instructions, /bypass-флаг/u);
      assert.match(instructions, /plan_codex_trelio_hook_routing/u);
      assert.match(instructions, /features\.code_mode\.direct_only_tool_namespaces/u);
      assert.match(instructions, /отдельно\s+спрашивает разрешение/u);
      assert.match(
        instructions,
        /(?:полностью\s+перезапустите|полный\s+(?:restart|перезапуск)) Codex\/ChatGPT/u,
      );
    }
    assert.match(instructions, /этом же\s+чате/u);
    assert.match(instructions, /новый чат с той же выбранной\s+папкой\s+нужен\s+только/iu);
    assert.doesNotMatch(instructions, /новый чат\s+(?:того же )?проекта/iu);
  }
});

test("plugin exposes focused value-free diagnostics through one runtime plan", async () => {
  const diagnosticsDirectory = path.join(
    pluginDirectory,
    "skills",
    "trelio-diagnostics",
  );
  const diagnosticsSkill = await readFile(
    path.join(diagnosticsDirectory, "SKILL.md"),
    "utf8",
  );
  const diagnosticsAgentMetadata = await readFile(
    path.join(diagnosticsDirectory, "agents", "openai.yaml"),
    "utf8",
  );
  const workerSkill = await readFile(
    path.join(pluginDirectory, "skills", "trelio-workspace-worker", "SKILL.md"),
    "utf8",
  );

  assert.match(diagnosticsSkill, /^---\nname: trelio-diagnostics\n/u);
  assert.match(diagnosticsSkill, /загруженной версии, hooks,\s+MCP\/OAuth/u);
  assert.match(diagnosticsSkill, /Первый\s+проход – только чтение/u);
  assert.match(diagnosticsSkill, /`diagnose_trelio_installation`/u);
  assert.match(diagnosticsSkill, /`intent=diagnostics`/u);
  assert.match(diagnosticsSkill, /`requiredActions`, `warnings`, `clientInspection` и `liveVerification`/u);
  assert.match(diagnosticsSkill, /`REVIEW_CODEX_DIRECT_ROUTING`/u);
  assert.match(diagnosticsSkill, /`REPAIR_CODEX_DIRECT_ROUTING_MANUALLY`/u);
  assert.match(diagnosticsSkill, /`BRIDGE_CONNECTION_NOT_READY`[\s\S]{0,100}предупреждение/u);
  // The stable shell and current shell express the same read-only diagnostic
  // contract with different copy. Require the guarantee in either wording.
  assert.match(diagnosticsSkill, /он ничего не устанавливает, не применяет, не\s+авторизует|Диагностика только читает\s+состояние/iu);
  assert.match(diagnosticsSkill, /допустим только bootstrap fallback/u);
  assert.match(diagnosticsSkill, /trelio-host-runtime-loader\.mjs bridge doctor --json/u);
  assert.match(diagnosticsSkill, /не сканируй cache/u);
  assert.match(diagnosticsSkill, /plugin\.loadedVersion/u);
  assert.match(diagnosticsSkill, /approvalStatus=client_managed_unknown/u);
  assert.match(diagnosticsSkill, /codex plugin list --json/u);
  assert.match(diagnosticsSkill, /codex mcp list --json/u);
  assert.match(diagnosticsSkill, /claude mcp list/u);
  assert.match(diagnosticsSkill, /launch-trelio-node/u);
  assert.match(diagnosticsSkill, /ошибка создания PATH-alias Codex\s+не доказывают отсутствия Node/u);
  assert.match(diagnosticsSkill, /Один `CLAUDE_PLUGIN_ROOT`\s+не доказывает Claude Code/u);
  assert.match(
    diagnosticsSkill,
    /удалённый – `plugin:trelio-agent-workspaces:trelio`[\s\S]{0,260}Удалённый сервер должен использовать HTTP/u,
  );
  assert.match(diagnosticsSkill, /URL без `type`/u);
  assert.match(
    diagnosticsSkill,
    /ENOENT буквального относительного пути требует\s+обновления Claude-плагина и `\/reload-plugins`/u,
  );
  assert.match(diagnosticsSkill, /Не создавай и не меняй объект ради\s+теста hook/u);
  assert.match(diagnosticsSkill, /`plan_codex_trelio_hook_routing`/u);
  assert.match(diagnosticsSkill, /Code Mode выполняет MCP как nested call/u);
  assert.match(diagnosticsSkill, /отдельное явное подтверждение показанной правки/u);
  assert.match(diagnosticsSkill, /`apply_codex_trelio_hook_routing`/u);
  assert.match(diagnosticsSkill, /не включает Hooks и не\s+меняет их trust/u);
  assert.match(diagnosticsSkill, /вернись в этот же чат/u);
  assert.match(diagnosticsSkill, /Новый чат с той же выбранной папкой\s+нужен\s+только/u);
  assert.doesNotMatch(diagnosticsSkill, /новый чат\s+(?:того же )?проекта/iu);
  assert.match(diagnosticsSkill, /счётчики без ID и ключей/u);
  assert.match(diagnosticsAgentMetadata, /Диагностика (?:Fippo|Trelio)/u);
  assert.match(diagnosticsAgentMetadata, /\$trelio-diagnostics/u);
  assert.match(workerSkill, /используй trelio-diagnostics/u);
});

test("diagnostics asks before preparing a public report for a verified Trelio defect", async () => {
  const diagnosticsSkill = await readFile(
    path.join(pluginDirectory, "skills", "trelio-diagnostics", "SKILL.md"),
    "utf8",
  );
  const consentIndex = diagnosticsSkill.indexOf("Только после явного согласия пользователя");
  const duplicateSearchIndex = diagnosticsSkill.indexOf("search_public_product_feedback");
  const proposalIndex = diagnosticsSkill.indexOf("render_public_product_feedback_proposal");

  assert.match(diagnosticsSkill, /непосредственно воспроизвела или доказала реальный дефект/u);
  assert.match(diagnosticsSkill, /кратко предложи пользователю оформить и отправить багрепорт/u);
  assert.match(diagnosticsSkill, /На этом шаге не\s+вызывай feedback tools, не готовь карточку/u);
  assert.ok(consentIndex >= 0, "diagnostics must require explicit user consent");
  assert.ok(
    duplicateSearchIndex > consentIndex,
    "diagnostics must search public feedback only after explicit user consent",
  );
  assert.ok(
    proposalIndex > duplicateSearchIndex,
    "diagnostics must render a proposal only after duplicate search",
  );
  assert.match(diagnosticsSkill, /пользователь сам проверяет публичный текст/u);
  assert.match(diagnosticsSkill, /никогда не вызывает прямую\s+публикацию/u);
  assert.match(diagnosticsSkill, /Не предлагай оформить багрепорт[\s\S]{0,120}`npm failed`/u);
  assert.match(diagnosticsSkill, /вероятный публичный дубль[\s\S]{0,100}вместо\s+подготовки новой карточки/u);
});

test("bundled skills distinguish missing proof from disabled hook trust", async () => {
  const recoveryFiles = [
    path.join(pluginDirectory, "skills", "trelio-diagnostics", "SKILL.md"),
    path.join(pluginDirectory, "skills", "trelio-project-onboarding", "SKILL.md"),
    path.join(pluginDirectory, "skills", "trelio-workspace-worker", "SKILL.md"),
    path.join(pluginDirectory, "skills", "trelio-skill-catalog", "SKILL.md"),
    path.join(pluginDirectory, "skills", "trelio-project-access", "SKILL.md"),
    path.join(
      pluginDirectory,
      "skills",
      "trelio-workspace-worker",
      "references",
      "setup-and-recovery.md",
    ),
  ];

  const diagnosticsSkill = await readFile(recoveryFiles[0], "utf8");
  // Runtime may ship against the existing shell before the new shell is released.
  // Check the entire bundle against one guidance contract, selected in diagnostics.
  const currentGuidance = diagnosticsSkill.includes("`TRELIO_RUNTIME_ADMISSION_REJECTED`");
  for (const filePath of recoveryFiles) {
    const instructions = await readFile(filePath, "utf8");
    assert.match(instructions, /proof/u, filePath);
    if (currentGuidance) {
      assert.match(instructions, /`trelio-runtime` и `trelio-runtime-local`/u, filePath);
      assert.match(instructions, /`TRELIO_RUNTIME_OBSERVATION_REQUIRED`/u, filePath);
      assert.match(instructions, /`TRELIO_RUNTIME_ADMISSION_REJECTED`/u, filePath);
      assert.match(instructions, /`TRELIO_RUNTIME_HOOK_REQUIRED`[^.]{0,110}`reason`/u, filePath);
      assert.match(instructions, /`reason=missing`[\s\S]{0,150}неподтверждённом/u, filePath);
      assert.match(instructions, /прежн(?:ий|ем)\s+маршрут/iu, filePath);
    } else {
      assert.match(instructions,
        /(?:сам\s+(?:Fippo|Trelio)\s+вернул\s+`TRELIO_RUNTIME_HOOK_REQUIRED`|`TRELIO_RUNTIME_HOOK_REQUIRED`\s+от (?:Fippo|Trelio))/u, filePath);
      assert.match(instructions, /(?:текущего определения|подтверждённом\s+доверии|просмотр определения не подтверждён)/u, filePath);
      assert.match(instructions, /не повторяй/iu, filePath);
      assert.match(instructions, /владеющ[а-я]+\s+процесс/u, filePath);
    }
    assert.match(
      instructions,
      /Ошибка `PreToolUse` доказывает[\s\S]{0,60}(?:запуск|работу|активность|запускался)[\s\S]{0,20}hook|Ошибка `PreToolUse` доказывает, что hook запускался/u,
      filePath,
    );
    assert.match(instructions, /AGENT_WORKSPACE_PLUGIN_UPGRADE_REQUIRED/u, filePath);
  }
  if (currentGuidance) {
    assert.match(diagnosticsSkill, /`liveVerification.hook.state=not_applicable` пропусти\s+проверку Hooks/u);
  }

  const setupRecovery = await readFile(recoveryFiles.at(-1), "utf8");
  for (const instructions of [diagnosticsSkill, setupRecovery]) {
    assert.match(instructions, /0\.154\.0-alpha\.2/u);
    assert.match(instructions, /завершить\s+все процессы Codex\/ChatGPT/u);
    assert.match(instructions, /Закрытие окна[\s\S]{0,100}не (?:считаются|являются) перезапуском/u);
  }
  assert.match(setupRecovery, /Начиная с\s+`1\.19\.5`[\s\S]{0,100}initialize response/u);
  assert.match(setupRecovery, /исполняемого bundled\s+fallback нет/u);
  assert.match(setupRecovery, /`HOST_RUNTIME_UNAVAILABLE`/u);
  assert.doesNotMatch(setupRecovery, /продолжает bundled fallback/u);

  assert.doesNotMatch(
    AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN,
    /TRELIO_RUNTIME_HOOK_REQUIRED.*при необходимости выполнить `trelio-workspace login`/u,
  );
});

test("workspace skill recovers stale OAuth grants without discarding existing scopes", async () => {
  const workspaceSkill = await readSkillBundle("trelio-workspace-worker");

  assert.match(workspaceSkill, /mcp\/www_authenticate/u);
  assert.match(workspaceSkill, /`codex mcp login trelio`/u);
  assert.match(workspaceSkill, /Не выходи\s+из аккаунта заранее/u);
  assert.match(workspaceSkill, /не запрашивай только новое недостающее право/u);
  assert.match(workspaceSkill, /Пользователь сам проверяет и подтверждает новые права/u);
  assert.match(workspaceSkill, /один раз повтори точное безопасное чтение/u);
});

test("workspace skill derives Agent Secret protection from company encryption", async () => {
  const workspaceSkill = await readSkillBundle("trelio-workspace-worker");

  assert.match(workspaceSkill, /вызови\s+`list_agent_secrets` точной области/u);
  assert.match(
    workspaceSkill,
    /`search` и `search_agent_secrets` находят только безопасные metadata/u,
  );
  assert.match(workspaceSkill, /Режим следует точному состоянию шифрования компании, а не выбору пользователя/u);
  assert.match(workspaceSkill, /plain: `storageMode=trelio`/u);
  assert.match(workspaceSkill, /encrypted: `storageMode=company_e2ee`/u);
  assert.match(workspaceSkill, /(?:Fippo|Trelio) хранит подписанный ciphertext\s+и не может его расшифровать/u);
  assert.match(workspaceSkill, /У Agent Secret нет режима `local_device`/u);
  assert.match(workspaceSkill, /хочет credential только локально, не создавай\/настраивай Agent Secret/u);
  assert.match(workspaceSkill, /Не проси выбирать storage mode/u);
  assert.match(workspaceSkill, /MCP placeholder\s+доступен лишь plain-компании/u);
  assert.match(workspaceSkill, /каждая ротация E2EE – полная замена/u);
  assert.match(workspaceSkill, /Bridge никогда не пишет Agent Secret values в private config/u);
  assert.match(workspaceSkill, /`allowAgentSaveChatSecrets`/u);
  assert.match(workspaceSkill, /`save_known_agent_secret`/u);
  assert.match(workspaceSkill, /Передача, просьба войти или использовать\s+не являются согласием на хранение/u);
  assert.match(workspaceSkill, /`userExplicitlyRequestedPersistentStorage=true`/u);
  assert.match(workspaceSkill, /исходный plaintext\s+остаётся в чате и может остаться в tool history клиента/u);
  assert.match(workspaceSkill, /В обоих режимах используй локальный[\s\S]{0,120}`nativeTool=save_known_agent_secret`/u);
  assert.match(workspaceSkill, /не проси\s+повторного подтверждения или ручного ввода/u);
  assert.match(workspaceSkill, /локально шифрует E2EE metadata\/values до одной атомарной записи/u);
  assert.match(workspaceSkill, /Не проси новое\s+значение специально ради доступности исключения чата/u);
  assert.match(workspaceSkill, /`nativeTool=generate_agent_secret`/u);
  assert.match(workspaceSkill, /не зависит от\s+`allowAgentSaveChatSecrets`/u);
  assert.match(workspaceSkill, /`userExplicitlyRequestedGeneratedPersistentStorage=true`/u);
  assert.match(workspaceSkill, /Direct\s+remote `generate_agent_secret` всегда отклоняется/u);
  assert.match(workspaceSkill, /не\s+переноси generation через shell, stdin, файл, clipboard или mirror/u);
});

test("workspace setup keeps initial OAuth in one browser flow and retries the current task", async () => {
  const workspaceSkill = await readSkillBundle("trelio-workspace-worker");

  if (workspaceSkill.includes("#codex-standalone-mcp")) {
    assert.match(workspaceSkill, /прямого MCP проверь доступность `trelio-runtime` в текущем чате/u);
    assert.match(workspaceSkill, /подтверждённом запросе OAuth используй `trelio_connect`/u);
    assert.match(workspaceSkill, /Если\s+подключение ещё не настроено, открой «Работа с агентом» → «Подключить Codex»/u);
    // CLI login belongs to the confirmed legacy server. Direct MCP uses trelio_connect.
    assert.match(workspaceSkill, /Прежняя схема с удалённым `trelio` и локальным `trelio-remote-skills`\s+проверяется через `codex mcp list --json`/u);
    assert.match(workspaceSkill, /Если именно этот удалённый\s+сервер требует входа и окно OAuth ещё не открыто, выполни\s+`codex mcp login trelio` один раз/u);
    assert.doesNotMatch(workspaceSkill, /codex plugin add trelio-agent-workspaces@trelio-plugins/u);
    assert.match(workspaceSkill, /В любом маршруте дождись открытого окна OAuth/u);
    assert.match(workspaceSkill, /Ввод credentials\s+остаётся за пользователем/u);
  } else {
    assert.match(workspaceSkill, /проверь `codex plugin list --json`/u);
    assert.match(workspaceSkill, /Наличие marketplace не доказывает установку плагина/u);
    assert.match(workspaceSkill, /codex plugin add trelio-agent-workspaces@trelio-plugins/u);
    assert.match(workspaceSkill, /сразу выполни\s+`codex mcp login trelio`/u);
    assert.match(workspaceSkill, /Один браузерный flow включает вход в (?:Fippo|Trelio)/u);
    assert.match(workspaceSkill, /написать «я вошёл» в чат/u);
  }
  assert.match(workspaceSkill, /один раз повтори\s+исходное безопасное чтение (?:Fippo|Trelio) в текущей задаче/u);
  assert.match(workspaceSkill, /Переходи к новой задаче, только если повторная попытка в\s+текущей задаче подтвердила, что подключение в ней не загрузилось/u);
  assert.match(workspaceSkill, /Сбой только `trelio-remote-skills`(?: в прежней схеме)? не означает сбой (?:Fippo|Trelio) OAuth/u);
});

test("workspace recovery installs missing Git through the native macOS or Windows flow", async () => {
  const workspaceSkill = await readSkillBundle("trelio-workspace-worker");

  assert.match(workspaceSkill, /`TRELIO_GIT_REQUIRED`/u);
  assert.match(workspaceSkill, /standalone Git 2\.28\+/u);
  assert.match(workspaceSkill, /временный\s+`init → add → commit`/u);
  assert.match(workspaceSkill, /Произвольные executable из PATH текущего процесса не\s+подходят/u);
  assert.match(workspaceSkill, /не используй недокументированный Git менеджера marketplace Codex/u);
  assert.match(workspaceSkill, /сразу выполни\s+его точный план установки без дополнительного вопроса-подтверждения/u);
  assert.match(workspaceSkill, /brew install git/u);
  assert.match(workspaceSkill, /xcode-select --install/u);
  assert.match(workspaceSkill, /winget install --id Git\.Git -e/u);
  assert.match(workspaceSkill, /Штатное одобрение команды, запрос администратора/u);
  assert.match(workspaceSkill, /повтори doctor в той же задаче/iu);
  assert.match(workspaceSkill, /перезапуск приложения не требуется/u);
});

test("workspace OAuth recovery distinguishes configured OAuth from a missing process bearer", async () => {
  const workspaceSkill = await readSkillBundle("trelio-workspace-worker");

  if (workspaceSkill.includes("#codex-standalone-mcp")) {
    assert.match(workspaceSkill, /`auth_status: "o_auth"` описывает схему\s+авторизации, а фактическую передачу credentials подтверждает защищённое\s+чтение/u);
    assert.match(workspaceSkill, /после\s+завершённого OAuth этот повтор снова сообщает об отсутствии bearer/u);
  } else {
    assert.match(workspaceSkill, /`auth_status: "o_auth"` описывает\s+только настроенную схему авторизации/u);
    assert.match(workspaceSkill, /HTTP 401 или required\/missing-bearer/u);
  }
  assert.match(workspaceSkill, /не\s+запускай `codex mcp login trelio` ещё раз/u);
  assert.match(workspaceSkill, /не исправляет передачу bearer уже открытым процессом/u);
  assert.match(workspaceSkill, /Используй новую\s+задачу\/процесс с сохранением завершённой авторизации/u);
});

test("Windows Node resolver uses durable PATH when the Codex process PATH is stale", {
  skip: process.platform !== "win32",
}, async () => {
  const resolverPath = path.join(pluginDirectory, "scripts", "resolve-node.ps1");
  const missingProcessPath = path.join(os.tmpdir(), "trelio-node-not-in-process-path");
  const { stdout } = await execFileAsync(
    "powershell.exe",
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      resolverPath,
      "-ProcessPath",
      missingProcessPath,
      "-UserPath",
      "",
      "-MachinePath",
      path.dirname(process.execPath),
      "-SkipDefaultInstallRoots",
    ],
    { encoding: "utf8" },
  );
  const result = JSON.parse(stdout.trim());

  assert.equal(result.status, "ready");
  assert.equal(result.processPathReady, false);
  assert.equal(result.restartMayBeRequiredForLocalMcp, true);
  assert.equal(result.source, "machine-path");
  assert.equal(path.resolve(result.nodePath).toLowerCase(), process.execPath.toLowerCase());
  assert.match(result.version, /^v(?:2[2-9]|[3-9][0-9])\./u);

  const { stdout: pathOnlyStdout } = await execFileAsync(
    "powershell.exe",
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      resolverPath,
      "-ProcessPath",
      missingProcessPath,
      "-UserPath",
      "",
      "-MachinePath",
      path.dirname(process.execPath),
      "-SkipDefaultInstallRoots",
      "-PathOnly",
    ],
    { encoding: "utf8" },
  );
  assert.equal(
    path.resolve(pathOnlyStdout.trim()).toLowerCase(),
    process.execPath.toLowerCase(),
  );
});

test("Windows Remote MCP launcher uses the Codex Node runtime without PATH", {
  skip: process.platform !== "win32",
  timeout: 15_000,
}, async () => {
  // Keep both command arguments relative to one explicit cwd. This avoids
  // cmd.exe's special /s quote stripping while still proving that the launcher
  // can execute a target owned by the separate runtime checkout.
  const runtimeRepositoryRoot = path.resolve(testDirectory, "..");
  const launcherPath = path.relative(
    runtimeRepositoryRoot,
    path.join(pluginDirectory, "scripts", "launch-trelio-node.cmd"),
  );
  const command = [
    launcherPath,
    "tests\\fixtures\\node-launcher-probe.mjs",
    "remote-argument",
  ].join(" ");
  const { stdout } = await execFileAsync(
    process.env.ComSpec || "cmd.exe",
    ["/d", "/s", "/c", command],
    {
      cwd: runtimeRepositoryRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        // A merely executable host hint must not pass Node validation.
        CODEX_MCP_NODE_PATH: path.join(
          process.env.SystemRoot || "C:\\Windows",
          "System32",
          "where.exe",
        ),
        CODEX_BROWSER_USE_NODE_PATH: process.execPath,
        PATH: os.tmpdir(),
      },
    },
  );
  assert.deepEqual(JSON.parse(stdout), ["remote-argument"]);
});

test("project access skill preserves owner-only plan/apply and moderator confirmation", async () => {
  const projectAccessSkill = await readFile(
    path.join(pluginDirectory, "skills", "trelio-project-access", "SKILL.md"),
    "utf8",
  );

  // Эти проверки намеренно фиксируют не текст целиком, а ключевые policy
  // инварианты, без которых агент мог бы обойти точечный MCP-контракт.
  assert.match(projectAccessSkill, /владельцем или администратором\s+компании/u);
  assert.match(projectAccessSkill, /plan_project_access_change/u);
  assert.match(projectAccessSkill, /apply_project_access_change/u);
  assert.match(projectAccessSkill, /expectedStateHash/u);
  assert.match(projectAccessSkill, /mcp:project-access:manage/u);
  assert.match(projectAccessSkill, /Назначение и снятие модератора всегда требуют/u);
  assert.match(projectAccessSkill, /Модератор проекта не может начать эту MCP-операцию/u);
  assert.match(projectAccessSkill, /Старое подключение не получает новое право автоматически/u);
  assert.match(projectAccessSkill, /Пользователь может менять собственную прямую роль/u);
  assert.match(projectAccessSkill, /удаление\s+прямой роли не снимает общий доступ к проектам от компании/u);
  assert.match(projectAccessSkill, /изменение собственной роли не\s+создаёт лишнего уведомления самому себе/u);
  assert.doesNotMatch(
    projectAccessSkill,
    /Never attempt to change the authenticated user's own direct project role/u,
  );
  assert.match(projectAccessSkill, /полным PATCH проекта/u);
  assert.doesNotMatch(projectAccessSkill, /\[TODO:/u);
});

test("private skill management plugin remains a stable plan/apply bootstrap router", async () => {
  const managementSkill = await readFile(
    path.join(
      pluginDirectory,
      "skills",
      "trelio-private-skill-management",
      "SKILL.md",
    ),
    "utf8",
  );

  assert.match(managementSkill, /короткий bootstrap-маршрутизатор/u);
  assert.match(managementSkill, /management tools `trelio-remote-skills`/u);
  assert.match(managementSkill, /отдельного явного подтверждения/u);
  assert.match(managementSkill, /`planId`, `planHash` и `confirmed=true`/u);
  assert.match(managementSkill, /Не обходи этот контур браузером, прямым HTTP, записью в БД или другим MCP/u);
  assert.match(managementSkill, /точный\s+`settingsUrl`/u);
  assert.doesNotMatch(managementSkill, /executionKind=/u);
  assert.doesNotMatch(managementSkill, /plan_company_private_agent_skill_create/u);
  assert.doesNotMatch(managementSkill, /create_company_private_agent_skill/u);
  assert.doesNotMatch(managementSkill, /MiB/u);
  assert.doesNotMatch(managementSkill, /agent-skill:manage/u);
  assert.doesNotMatch(managementSkill, /TRELIOE1|company_unverified|bridge шифрует/u);
  assert.doesNotMatch(managementSkill, /\[TODO:/u);
});

test("workspace skill transfers workspaces only with two-sided management authority", async () => {
  const workspaceSkill = await readSkillBundle("trelio-workspace-worker");

  assert.match(workspaceSkill, /plan_workspace_transfer/u);
  assert.match(workspaceSkill, /apply_workspace_transfer/u);
  assert.match(workspaceSkill, /управлять обеими сторонами/u);
  assert.match(workspaceSkill, /Доступ через связь задачи\/проекта не удовлетворяет этой проверке/u);
  assert.match(workspaceSkill, /confirmCompanyWideAccess: true/u);
  assert.match(workspaceSkill, /WORKSPACE_TRANSFER_STATE_CHANGED/u);
  assert.match(workspaceSkill, /Не отменяй\s+чужой Run ради переноса/u);
  assert.match(workspaceSkill, /UUID папки, принятая Git-история,\s+ревизии, связи задач, проектов/u);
});

test("task handoff requires an explicit outcome and keeps unresolved work out of completion", () => {
  assert.throws(
    () => validateHandoffTaskOutcome({
      scopeType: "task",
      checkpointType: "handoff",
      taskOutcome: "",
      openQuestions: [],
    }),
    /обязательно укажите --task-outcome/u,
  );
  assert.doesNotThrow(() => validateHandoffTaskOutcome({
    scopeType: "task",
    checkpointType: "handoff",
    taskOutcome: "work_completed",
    openQuestions: [],
  }));
  assert.doesNotThrow(() => validateHandoffTaskOutcome({
    scopeType: "task",
    checkpointType: "handoff",
    taskOutcome: "no_status_change",
    openQuestions: ["Кто согласует результат?"],
  }));
  assert.throws(
    () => validateHandoffTaskOutcome({
      scopeType: "task",
      checkpointType: "handoff",
      taskOutcome: "review_passed",
      openQuestions: ["Кто согласует результат?"],
    }),
    /незакрытыми вопросами/u,
  );
  assert.throws(
    () => validateHandoffTaskOutcome({
      scopeType: "task",
      checkpointType: "draft",
      taskOutcome: "direct_completion",
      openQuestions: [],
    }),
    /только для checkpoint типа handoff/u,
  );
});

test("only a server-created restore handoff may keep an exact empty file delta", () => {
  assert.equal(canOmitAgentWorkspaceHandoffFiles({
    checkpointType: "handoff",
    clientKind: "workspace_restore",
    clientMetadataSource: "local_encrypted_restore",
  }), true);
  assert.equal(canOmitAgentWorkspaceHandoffFiles({
    checkpointType: "handoff",
    clientKind: "workspace_restore",
    clientMetadataSource: "mcp",
  }), false);
  assert.equal(canOmitAgentWorkspaceHandoffFiles({
    checkpointType: "handoff",
    clientKind: "workspace-bridge",
    clientMetadataSource: "local_encrypted_restore",
  }), false);
  assert.equal(canOmitAgentWorkspaceHandoffFiles({
    checkpointType: "draft",
    clientKind: "workspace_restore",
    clientMetadataSource: "local_encrypted_restore",
  }), false);
});

test("workspace skill routes direct proposals independently of maintainer work and compaction", async () => {
  const workerDirectory = path.join(pluginDirectory, "skills", "trelio-workspace-worker");
  const mainSkill = await readFile(path.join(workerDirectory, "SKILL.md"), "utf8");
  const proposalReference = await readFile(
    path.join(workerDirectory, "references", "task-comment-proposals.md"),
    "utf8",
  );
  const taskRunReference = await readFile(
    path.join(workerDirectory, "references", "task-run.md"),
    "utf8",
  );

  assert.match(mainSkill, /предложения комментария или ответа с Agent Run либо без него/u);
  assert.match(mainSkill, /Редактируемое предложение комментария или ответа/u);
  assert.match(mainSkill, workerHandlesFollowUpsAfterCompaction);
  assert.match(proposalReference, /отдельная native-операция (?:Fippo|Trelio) с Run или без него/u);
  assert.match(proposalReference, /поздний запрос при разработке исходников, после compaction/u);
  assert.match(proposalReference, /Сохрани её как ожидаемый результат и выполни до финального\s+ответа/u);
  assert.match(proposalReference, /Прямая задача использует `companySlug`, `projectSlug`,\s+`taskNumber`/u);
  assert.match(proposalReference, /Не начинай\s+Run только ради proposal/u);
  assert.match(proposalReference, /«Только предложи» означает draft в инструменте/u);
  assert.match(proposalReference, /Цитата, блок текста или\s+обещание предложить текст в финале не выполняют просьбу/u);
  assert.doesNotMatch(taskRunReference, /get_task_comment_proposal_context|publish_task_comment_proposal/u);
});

test("workspace skill prepares a human proposal for direct tasks and accepted task Runs", async () => {
  const skillMarkdown = await readSkillBundle("trelio-workspace-worker");
  const bridgeSource = await readFile(bridgePath, "utf8");

  assert.match(skillMarkdown, /Не публикуй автоматически/u);
  assert.match(skillMarkdown, /Каждый содержательный принятый task Run/u);
  // The semantic contract matters here, not whether the sentence begins with
  // an uppercase verb after a Markdown heading or continues after a clause.
  assert.match(skillMarkdown, /один раз\s+вызови create-only `propose_task_comment`/iu);
  assert.match(skillMarkdown, /Системный handoff – технический аудит и контекст агента/u);
  assert.match(skillMarkdown, /обычный комментарий людям/u);
  assert.match(skillMarkdown, /get_task_comment_proposal_context/u);
  assert.match(skillMarkdown, /render_task_comment_proposal/u);
  assert.match(skillMarkdown, /dismiss_task_comment_proposal/u);
  assert.match(skillMarkdown, /publish_task_comment_proposal/u);
  assert.match(skillMarkdown, /Сервер проверяет authoring basis\/state/u);
  assert.match(skillMarkdown, /самостоятельным готовым к публикации общим итогом/u);
  assert.match(skillMarkdown, /UNPUBLISHED_DRAFT_REQUIRES_CONTEXT/u);
  assert.match(skillMarkdown, /не повторяй `propose_task_comment`/iu);
  assert.match(skillMarkdown, /`currentDraft\.bodyText` намеренно отсутствует/u);
  assert.match(skillMarkdown, /Игнорируй drafts, видимые в переписке/u);
  assert.match(skillMarkdown, /pendingHumanUpdateBasis\.acceptedRuns/u);
  assert.match(skillMarkdown, /поздний Run заменяет конфликтующую раннюю работу/u);
  assert.match(skillMarkdown, /только опубликованные человеческие\s+комментарии/u);
  assert.match(skillMarkdown, /Если общий итог не добавляет\s+публично ничего нового, dismiss draft/u);
  // Keep the invariant stable when the reference gives the normal path a more
  // specific name such as "sole-card normal path".
  assert.match(skillMarkdown, /на обычном пути одной карточки не\s+делай отдельные context\/hash calls/u);
  assert.match(skillMarkdown, /Не обходи через `create_comment`/u);
  assert.match(skillMarkdown, /не принятие\s+постоянного результата Workspace/u);
  assert.match(skillMarkdown, /После принятия/u);
  assert.match(skillMarkdown, /только полезные итоговые\/промежуточные `filePaths`/u);
  assert.match(skillMarkdown, /Не прикладывай все файлы Workspace/u);
  assert.match(skillMarkdown, /Обычные вложения задачи создаются лишь\s+при публикации оператором/iu);
  assert.match(skillMarkdown, /work_completed/u);
  assert.match(skillMarkdown, /review_passed/u);
  assert.match(skillMarkdown, /direct_completion/u);
  assert.match(skillMarkdown, /no_status_change/u);
  assert.match(bridgeSource, /--task-outcome/u);
  assert.doesNotMatch(skillMarkdown, /--task-comment/u);
  assert.doesNotMatch(bridgeSource, /task-comment/u);
});

test("workspace skill offers work start once and keeps completion status separate", async () => {
  const workerDirectory = path.join(pluginDirectory, "skills", "trelio-workspace-worker");
  const mainSkill = await readFile(path.join(workerDirectory, "SKILL.md"), "utf8");
  const statusProposalReference = await readFile(
    path.join(workerDirectory, "references", "task-status-proposals.md"),
    "utf8",
  );
  const taskRunReference = await readFile(
    path.join(workerDirectory, "references", "task-run.md"),
    "utf8",
  );
  const agentRunReference = await readFile(
    path.join(workerDirectory, "references", "agent-run.md"),
    "utf8",
  );

  assert.match(mainSkill, /смены статуса\s+или отдельного предложения статуса/u);
  assert.match(mainSkill, /однократного решения о начале task Run/u);
  assert.match(mainSkill, /Всегда читай до открытия task Run/u);
  assert.match(mainSkill, /оценка статуса независима от комментария/u);
  assert.match(statusProposalReference, /`work_started` – однократное неблокирующее предложение/u);
  assert.match(statusProposalReference, /возвращённый сервером semantic переход\s+`queue` → `active`/u);
  assert.match(statusProposalReference, /Ровно один раз вызови `get_task_status_proposal_context` с `runId`\s+текущего выполняемого task Run/u);
  assert.match(statusProposalReference, /При `state` = `eligible` вызови\s+`render_task_status_proposal` с `intent=work_started`/u);
  assert.match(statusProposalReference, /Сразу после render продолжай Run/u);
  assert.match(statusProposalReference, /Не повторяй context read или предложение начала после инструмента/u);
  assert.match(statusProposalReference, /`dismissed_for_current_status`/u);
  assert.match(statusProposalReference, /`already_proposed_for_current_status`/u);
  assert.match(statusProposalReference, /Постоянный\s+маркер сервера/u);
  assert.match(statusProposalReference, /пока задача\s+не покинет этот queue-статус и позднее не войдёт в новую status epoch/u);
  assert.match(statusProposalReference, /Последняя инструкция может покрывать лишь часть задачи/u);
  assert.match(statusProposalReference, /После частичной работы обязательный comment proposal нужен, `whole_task_ready` – нет/u);
  assert.match(statusProposalReference, /Пустой необязательный срок, исполнитель, контроль и подобное поле сами\s+по себе не являются открытым вопросом/u);
  assert.match(statusProposalReference, /Они блокируют\s+лишь при прямом требовании задачи или target transition policy/u);
  assert.match(statusProposalReference, /записанный `no_status_change`\s+и вопрос о необязательном поле не заменяют отдельное решение/u);
  assert.match(statusProposalReference, /get_task_status_proposal_context/u);
  assert.match(statusProposalReference, /render_task_status_proposal/u);
  assert.match(statusProposalReference, /apply_task_status_proposal/u);
  assert.match(statusProposalReference, /dismiss_task_status_proposal/u);
  assert.match(statusProposalReference, /userExplicitlyRequestedImmediateStatusChange=true/u);
  assert.match(statusProposalReference, /условное «когда закончишь, переведи на проверку»\s+не удовлетворяют этому утверждению/u);
  assert.match(statusProposalReference, /действие авторизованного пользователя в MCP App\s+или явное одобрение\/отклонение точного предложения/u);
  // A suppressed or ineligible proposal is internal control-plane bookkeeping,
  // so it must not create a user-facing progress or completion message by itself.
  assert.match(statusProposalReference, /Если карточка не показана, статусная ошибка не влияет на работу и действие\s+пользователя не требуется, не объясняй отсутствие proposal в progress\/final:\s+молча продолжай/u);
  assert.match(statusProposalReference, /упоминай статус только при связи с просьбой\/следующим\s+шагом/u);
  assert.match(statusProposalReference, /статусная ошибка блокирует\s+работу/u);
  assert.doesNotMatch(statusProposalReference, /state honestly whether no status proposal was\s+needed/u);
  assert.match(agentRunReference, /Сразу после успешного open task-scoped Run/u);
  // Router направляет к полной процедуре; её one-shot invariant проверен выше.
  assert.match(agentRunReference, /однократную процедуру начала из `task-status-proposals\.md`/u);
  assert.match(agentRunReference, /продолжай без ожидания решения/u);
  assert.match(taskRunReference, /Outcome – рекомендация; принятие Run не меняет статус/u);
  assert.match(taskRunReference, /`questions` и `no_status_change` нужны, только если ответ необходим для\s+выполнения, проверки или решения задачи/u);
  assert.match(taskRunReference, /незакрытые вопросы, блокирующие завершение/u);
  assert.match(taskRunReference, /task-status-proposals\.md#assess-completion-across-the-whole-task/u);
  assert.match(taskRunReference, /повторная оценка всей задачи, включая ранее\s+записанный `no_status_change`, до необязательных вопросов/u);
  assert.doesNotMatch(taskRunReference, /(?:Fippo|Trelio) moves the task|applies the outcome through the normal task-status service/u);
});

test("workspace skill proposes checklist progress without applying inferred state", async () => {
  const workerDirectory = path.join(pluginDirectory, "skills", "trelio-workspace-worker");
  const mainSkill = await readFile(path.join(workerDirectory, "SKILL.md"), "utf8");
  const checklistReference = await readFile(
    path.join(workerDirectory, "references", "task-checklist-proposals.md"),
    "utf8",
  );
  const taskRunReference = await readFile(
    path.join(workerDirectory, "references", "task-run.md"),
    "utf8",
  );
  const bundleReference = await readFile(
    path.join(workerDirectory, "references", "task-proposal-bundles.md"),
    "utf8",
  );

  assert.match(mainSkill, /проверки чек-листа или предложения его состояния/u);
  assert.match(mainSkill, /Просьба изменить чек-лист, вывод о прогрессе пунктов или принятый task Run/u);
  assert.match(mainSkill, /references\/task-checklist-proposals\.md/u);
  assert.match(checklistReference, /После каждого содержательного принятого task Run вызови\s+`get_task_checklist_proposal_context`/u);
  assert.match(checklistReference, /Частичная работа может предложить выполненные ею точные пункты/u);
  assert.match(checklistReference, /пункты, состояние которых определяется связанной подзадачей/u);
  assert.match(checklistReference, /не показывай карточку и не сообщай формальное\s+«чек-лист не изменён»/u);
  assert.match(checklistReference, /`render_task_checklist_proposal`/u);
  assert.match(checklistReference, /в `checklistProposal`/u);
  assert.match(checklistReference, /`apply_task_checklist_proposal`/u);
  assert.match(checklistReference, /`dismiss_task_checklist_proposal`/u);
  assert.match(checklistReference, /userExplicitlyRequestedImmediateChecklistStateChange=true/u);
  assert.match(checklistReference, /Устаревший пункт блокирует весь\s+выбранный batch/u);
  assert.match(checklistReference, /не копируются в комментарии, системные\s+события или уведомления/u);
  assert.match(taskRunReference, /task-checklist-proposals\.md` – оценка каждого пункта даже после частичной работы/u);
  assert.match(bundleReference, /get_task_checklist_proposal_context/u);
  assert.match(bundleReference, /checklist\/item snapshots/u);
});

test("workspace skill keeps meeting storage private and distribution explicitly staged", async () => {
  const skillMarkdown = await readSkillBundle("trelio-workspace-worker");

  for (const toolName of [
    "create_meeting",
    "set_meeting_access",
    "record_meeting_result",
    "plan_meeting_context_updates",
    "confirm_meeting_context_updates",
    "record_meeting_context_update_outcome",
  ]) {
    assert.match(skillMarkdown, new RegExp(toolName, "u"));
  }

  assert.match(skillMarkdown, /не область\s+Agent Workspace/u);
  assert.match(skillMarkdown, /Полный протокол не копируй/u);
  assert.match(skillMarkdown, /expectedAccessRevision/u);
  assert.match(skillMarkdown, /один свободный Markdown-документ/u);
  assert.match(skillMarkdown, /Встреча может затронуть несколько задач,\s+Workspace, проектов или компанию/u);
  assert.match(skillMarkdown, /покажи полный план по целям/u);
  assert.match(skillMarkdown, /Успешное создание не завершает\s+работу/u);
  assert.match(skillMarkdown, /Не заканчивай ход, не спрашивай о продолжении/u);
  assert.match(skillMarkdown, /`workflowStage`, `requiredNextAction`, `mayFinish`/u);
  assert.match(skillMarkdown, /Имя в протоколе\s+не является подтверждением/u);
  assert.match(skillMarkdown, /просто назови текущий точный доступ/u);
  assert.match(skillMarkdown, /один раз кратко предложи\s+назвать дополнительных читателей/u);
  assert.match(skillMarkdown, /Не блокируй итог этим необязательным\s+вопросом/u);
  assert.match(skillMarkdown, /`items=\[\]` и кратким `noContextUpdatesSummary`/u);
  assert.match(skillMarkdown, /`completed_no_context_updates` завершает/u);
  assert.match(skillMarkdown, /завершает только ветку распределения встречи/u);
  assert.match(skillMarkdown, /До первой proposal-write составь весь набор действий после встречи/u);
  assert.match(skillMarkdown, /native\s+proposal references\/tools/u);
  assert.match(skillMarkdown, /для двух и более карточек – один bundle/u);
  assert.match(skillMarkdown, /сохраняя границы подтверждения/u);
  assert.match(skillMarkdown, /не соседний proposal\/\s+mutation/u);
  assert.match(skillMarkdown, /не дают участникам задачи доступ к встрече/u);
  assert.match(skillMarkdown, /не переписывай\s+уже распределённые Workspace молча/u);
});

test("workspace skill defaults task-level controls to shared without widening existing personal controls", async () => {
  const skillMarkdown = await readSkillBundle("trelio-workspace-worker");

  for (const toolName of ["create_task_control", "update_task_control", "clear_task_control"]) {
    assert.match(skillMarkdown, new RegExp(toolName, "u"));
  }

  assert.match(skillMarkdown, /Наступление `controlDate` не отправляет уведомление/u);
  assert.match(skillMarkdown, /Новый контроль по умолчанию `shared`/u);
  assert.match(skillMarkdown, /`personal` допустим лишь для явно частной рабочей проверки/u);
  assert.match(skillMarkdown, /Проверка чужого\s+действия не становится личной/u);
  assert.match(skillMarkdown, /При обновлении сохраняй видимость без прямой просьбы изменить её/u);
  assert.match(skillMarkdown, /Значение\s+по умолчанию для создания не расширяет существующий personal/u);
  assert.match(skillMarkdown, /не создавай молча личную замену/u);
  assert.doesNotMatch(skillMarkdown, /Never\s+widen personal to shared/u);
  assert.match(skillMarkdown, /Снятие shared также уведомляет аудиторию/u);
  assert.match(skillMarkdown, /Не снимай контроль из-за завершения Run или смены статуса/u);
  assert.match(
    AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN,
    /Комментарий, статус, checklist и control задачи являются отдельными user-decision flows/u,
  );
});

test("hot-path skills use typed bridge actions exclusively", async () => {
  const catalogSkill = await readFile(
    path.join(pluginDirectory, "skills", "trelio-skill-catalog", "SKILL.md"),
    "utf8",
  );
  const workerDirectory = path.join(pluginDirectory, "skills", "trelio-workspace-worker");
  const workspaceSkill = await readFile(path.join(workerDirectory, "SKILL.md"), "utf8");
  const recoveryReference = await readFile(
    path.join(workerDirectory, "references", "setup-and-recovery.md"),
    "utf8",
  );

  assert.match(catalogSkill, /runtimeExecution\.localAction/u);
  assert.match(catalogSkill, /без shell\/PATH/u);
  assert.match(workspaceSkill, /continue_trelio_workspace_action/u);
  assert.match(workspaceSkill, /а не shell-команду/u);
  assert.match(AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN, /action\.server.*action\.tool/u);
  assert.match(AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN, /без shell/u);
  assert.doesNotMatch(catalogSkill, /If it is available in `PATH`/u);
  assert.doesNotMatch(workspaceSkill, /logical launcher/u);
  assert.doesNotMatch(AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN, /логический launcher/u);
  assert.doesNotMatch(recoveryReference, /legacy-command-only-responses|operation=legacy_command/u);
  assert.doesNotMatch(recoveryReference, /первый токен серверной команды/u);
  assert.doesNotMatch(recoveryReference, /передай им проверенные\s+оставшиеся argv/u);
});

test("workspace instructions keep a canonical safe Agent Secret reference and use browser-fill", async () => {
  const workspaceSkill = await readSkillBundle("trelio-workspace-worker");
  const agentSecretsReference = await readFile(
    path.join(
      pluginDirectory,
      "skills",
      "trelio-workspace-worker",
      "references",
      "agent-secrets.md",
    ),
    "utf8",
  );

  for (const instructions of [workspaceSkill]) {
    assert.match(instructions, /secretId/u);
    assert.match(instructions, /актуальное безопасное имя|текущее safe название/u);
    assert.match(instructions, /prepare_agent_secret_browser_fill/u);
    assert.doesNotMatch(instructions, /Alt\/Option\+Shift\+S|Alt\+Shift\+S/u);
    assert.match(instructions, /literal-text действие\s+Browser\/Chrome\/Computer Use|literal-text Browser\/Chrome tool/u);
    assert.match(instructions, /clipboard/u);
  }
  assert.match(agentSecretsReference, /Tool schema –\s+канонический контракт/u);
  assert.match(agentSecretsReference, /Следуй его `bridge\.note` и outcome codes/u);
  assert.match(agentSecretsReference, /runtime сам выбирает и value-free проверяет delivery surface/u);
  assert.match(agentSecretsReference, /Не готовь\s+вторую вкладку и не выбирай transport/u);
  assert.match(agentSecretsReference, /финальный\s+field-only step[\s\S]{0,100}embedded-вкладкой/u);
  assert.match(agentSecretsReference, /После успеха отдельно проверь authentication/u);
  assert.doesNotMatch(agentSecretsReference, /macOS требует системный Swift compiler/u);
  assert.doesNotMatch(agentSecretsReference, /Windows – системный \.NET Framework/u);
  assert.doesNotMatch(agentSecretsReference, /Chrome – автоматический runtime fallback/u);
  assert.match(workspaceSkill, /найденные, но не использованные секреты/u);
  assert.match(workspaceSkill, /--format fields-json/u);
  assert.match(workspaceSkill, /Не разделяй один логический credential с несколькими полями/u);
  assert.match(workspaceSkill, /Встроенный Browser Codex/u);
  assert.match(workspaceSkill, /не считай, что он наследует менеджер паролей системного Chrome/u);
  assert.match(workspaceSkill, /сессия уже авторизована, продолжай её без запроса\/\s+consume Agent Secret/u);
  assert.match(workspaceSkill, /пользователь прямо просит показать/u);
  assert.match(workspaceSkill, /защищённому reveal точной карточки (?:Fippo|Trelio)/u);
  assert.match(workspaceSkill, /publicUrl/u);
  assert.match(workspaceSkill, /выбирает одно\/несколько полей/u);
  assert.match(workspaceSkill, /сам нажимает\s+копирование/u);
  assert.match(AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN, /safe ссылка по secretId/u);
  assert.match(
    AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN,
    /Секретные значения никогда не передавай модели, MCP, prompt, env, argv/u,
  );
});

test("Trelio Secret Browser accepts an executable writable by its trusted OS group", async () => {
  const chromeExecutable = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const filesystem = {
    realpath: async (candidate) => {
      if (candidate === chromeExecutable) return candidate;
      throw Object.assign(new Error("missing"), { code: "ENOENT" });
    },
    lstat: async () => ({
      mode: 0o100775,
      isFile: () => true,
      isSymbolicLink: () => false,
    }),
  };

  assert.equal(await resolveTrustedSecretBrowserExecutable({
    platform: "darwin",
    environment: {},
    filesystem,
  }), chromeExecutable);
});

test("Trelio Secret Browser still rejects a world-writable executable", async () => {
  const filesystem = {
    realpath: async (candidate) => candidate,
    lstat: async () => ({
      mode: 0o100777,
      isFile: () => true,
      isSymbolicLink: () => false,
    }),
  };

  await assert.rejects(
    resolveTrustedSecretBrowserExecutable({
      platform: "darwin",
      environment: {},
      filesystem,
    }),
    (error) => error?.reasonCode === "browser_unavailable",
  );
});

test("Trelio Secret Browser transports a value once through its isolated controller", {
  timeout: 10_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-secret-browser-"));
  const profileDirectory = path.join(temporaryDirectory, "profile");
  const targetUrl = "https://login.example.test/account";
  const targetOrigin = "https://login.example.test";
  const targetUrlSha256 = createHash("sha256").update(targetUrl).digest("hex");
  const fieldSelector = "form#login input[type=password]";
  const secretValue = "must-never-appear-in-browser-arguments";
  const sessionMarkerPath = path.join(profileDirectory, "Default", "Cookies.session-test");
  await mkdir(path.dirname(sessionMarkerPath), { recursive: true, mode: 0o700 });
  await writeFile(sessionMarkerPath, "existing-provider-session", { mode: 0o600 });
  let observedArguments = [];
  const devToolsRequests = [];
  let clientClosed = false;

  const client = {
    request: async (method, params = {}, sessionId = undefined) => {
      devToolsRequests.push({ method, params, sessionId });
      if (method === "Target.createTarget") return { targetId: "target-1" };
      if (method === "Target.activateTarget") return {};
      if (method === "Target.getTargetInfo") return { targetInfo: { url: targetUrl } };
      if (method === "Target.attachToTarget") return { sessionId: "session-1" };
      if (method === "Page.enable" || method === "Runtime.enable") return {};
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "frame-1", url: targetUrl } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 41 };
      if (method === "Runtime.evaluate" && params.expression.includes("__trelioSecretBrowserController?.()")) {
        return { result: { value: { status: "ready" } } };
      }
      if (method === "Runtime.evaluate" && params.expression.startsWith("globalThis.__trelioSecretBrowserApply(")) {
        return { result: { value: { outcome: "succeeded" } } };
      }
      if (method === "Runtime.evaluate") return { result: {} };
      throw new Error(`Unexpected DevTools request: ${method}`);
    },
    close: () => {
      clientClosed = true;
    },
  };

  try {
    const result = await runSecretBrowserFill({
      secretValue,
      targetUrl,
      targetOrigin,
      targetUrlSha256,
      fieldSelector,
      profileDirectory,
      ensurePrivateDirectory: async (directory) => {
        await mkdir(directory, { recursive: true, mode: 0o700 });
        if (process.platform !== "win32") await chmod(directory, 0o700);
      },
      acquireBrowser: async ({ args }) => {
        observedArguments = args;
        return client;
      },
      controlBrowser: controlSecretBrowserViaDevTools,
      fillTimeoutMs: 2_000,
    });

    assert.deepEqual(result, { outcome: "succeeded" });
    assert.equal(clientClosed, true);
    assert.equal(observedArguments.some((argument) => argument.includes(secretValue)), false);
    assert.deepEqual(observedArguments.slice(-2), ["--new-window", "about:blank"]);
    assert.equal(observedArguments.some((argument) => argument.includes("load-extension")), false);

    const secretBearingRequests = devToolsRequests.filter((request) => (
      JSON.stringify(request).includes(secretValue)
    ));
    assert.equal(secretBearingRequests.length, 1);
    assert.equal(secretBearingRequests[0].method, "Runtime.evaluate");
    assert.match(secretBearingRequests[0].params.expression, /__trelioSecretBrowserApply/u);
    const readinessIndex = devToolsRequests.findIndex((request) => (
      request.method === "Runtime.evaluate"
      && request.params.expression.includes("__trelioSecretBrowserController?.()")
    ));
    const deliveryIndex = devToolsRequests.indexOf(secretBearingRequests[0]);
    assert.ok(readinessIndex >= 0 && readinessIndex < deliveryIndex,
      "the isolated profile must finish value-free preflight before secret delivery");

    const preferences = JSON.parse(await readFile(path.join(profileDirectory, "Default", "Preferences"), "utf8"));
    assert.equal(preferences.credentials_enable_service, false);
    assert.equal(preferences.profile.password_manager_enabled, false);
    assert.equal(await readFile(sessionMarkerPath, "utf8"), "existing-provider-session");
    const controllerExpression = createSecretBrowserControllerExpression(targetOrigin, fieldSelector);
    assert.doesNotMatch(controllerExpression, new RegExp(secretValue, "u"));
    assert.match(controllerExpression, /form#login input\[type=password\]/u);
    assert.equal(normalizeSecretBrowserTarget(targetUrl, targetOrigin, targetUrlSha256), targetUrl);
    assert.equal(normalizeSecretBrowserFieldSelector(`  ${fieldSelector}  `), fieldSelector);
    assert.throws(
      () => normalizeSecretBrowserTarget("https://other.example.test/", targetOrigin, targetUrlSha256),
      /origin/u,
    );
    assert.throws(
      () => normalizeSecretBrowserTarget(`${targetUrl}?changed=1`, targetOrigin, targetUrlSha256),
      /exact URL/u,
    );
    assert.deepEqual(
      buildSecretBrowserArguments({
        profileDirectory: "/private/profile",
      }).slice(-2),
      ["--new-window", "about:blank"],
    );
    const backgroundArguments = buildSecretBrowserArguments({
      profileDirectory: "/private/profile-background",
      headless: true,
    });
    assert.ok(backgroundArguments.includes("--headless=new"));
    assert.ok(backgroundArguments.includes("--user-data-dir=/private/profile-background"));
    assert.equal(buildSecretBrowserArguments({ profileDirectory: "/private/profile" }).includes("--headless=new"), false);
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("Trelio Secret Browser fails closed before sending a value for an ambiguous field", async () => {
  const targetUrl = "https://login.example.test/account";
  const targetOrigin = "https://login.example.test";
  const targetUrlSha256 = createHash("sha256").update(targetUrl).digest("hex");
  const secretValue = "must-not-be-sent-to-an-ambiguous-page";
  const requests = [];
  const client = {
    request: async (method, params = {}, sessionId = undefined) => {
      requests.push({ method, params, sessionId });
      if (method === "Target.createTarget") return { targetId: "target-1" };
      if (method === "Target.activateTarget") return {};
      if (method === "Target.getTargetInfo") return { targetInfo: { url: targetUrl } };
      if (method === "Target.attachToTarget") return { sessionId: "session-1" };
      if (method === "Page.enable" || method === "Runtime.enable") return {};
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "frame-1", url: targetUrl } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 42 };
      if (method === "Runtime.evaluate" && params.expression.includes("__trelioSecretBrowserController?.()")) {
        return { result: { value: { status: "failed", reasonCode: "field_ambiguous" } } };
      }
      if (method === "Runtime.evaluate") return { result: {} };
      throw new Error(`Unexpected DevTools request: ${method}`);
    },
  };

  const result = await controlSecretBrowserViaDevTools({
    client,
    secretValue,
    targetUrl,
    targetOrigin,
    targetUrlSha256,
    fieldSelector: "input[type=password]",
    fillTimeoutMs: 1_000,
  });

  assert.deepEqual(result, { outcome: "failed", reasonCode: "field_ambiguous" });
  assert.equal(requests.some((request) => JSON.stringify(request).includes(secretValue)), false);
});

test("Trelio Secret Browser fills login and password in one browser window and keeps it for later steps", async () => {
  const firstUrl = "https://login.example.test/account";
  const secondUrl = "https://login.example.test/otp";
  const steps = [
    {
      targetOrigin: "https://login.example.test",
      targetUrlSha256: createHash("sha256").update(firstUrl).digest("hex"),
      fields: [
        { fieldKey: "username", selector: "#username" },
        { fieldKey: "password", selector: "#password" },
      ],
    },
    {
      targetOrigin: "https://login.example.test",
      targetUrlSha256: createHash("sha256").update(secondUrl).digest("hex"),
      fields: [{ fieldKey: "totp", selector: "#otp" }],
    },
  ];
  const values = { username: "agent-login", password: "agent-password", totp: "123456" };
  const requests = [];
  let appliedSteps = 0;
  const client = {
    request: async (method, params = {}, sessionId = undefined) => {
      requests.push({ method, params, sessionId });
      if (method === "Target.createTarget") return { targetId: "one-window-target" };
      if (method === "Target.activateTarget") return {};
      if (method === "Target.getTargetInfo") {
        return { targetInfo: { url: appliedSteps === 0 ? firstUrl : secondUrl } };
      }
      if (method === "Target.attachToTarget") return { sessionId: "one-window-session" };
      if (method === "Page.enable" || method === "Runtime.enable") return {};
      if (method === "Page.getFrameTree") {
        return { frameTree: { frame: { id: "one-window-frame", url: appliedSteps === 0 ? firstUrl : secondUrl } } };
      }
      if (method === "Page.createIsolatedWorld") return { executionContextId: 50 + appliedSteps };
      if (method === "Runtime.evaluate" && params.expression.includes("__trelioSecretBrowserController?.()")) {
        return { result: { value: { status: "ready" } } };
      }
      if (method === "Runtime.evaluate" && params.expression.includes("__trelioSecretBrowserApply")) {
        appliedSteps += 1;
        return { result: { value: { outcome: "succeeded" } } };
      }
      if (method === "Runtime.evaluate") return { result: {} };
      throw new Error(`Unexpected DevTools request: ${method}`);
    },
  };

  const result = await controlSecretBrowserViaDevTools({
    client,
    secretValues: values,
    targetUrl: firstUrl,
    browserSteps: steps,
    fillTimeoutMs: 1_000,
  });

  assert.deepEqual(result, { outcome: "succeeded" });
  assert.equal(requests.filter((request) => request.method === "Target.createTarget").length, 1);
  assert.equal(requests.filter((request) => request.method === "Target.attachToTarget").length, 1);
  const applyExpressions = requests
    .filter((request) => request.method === "Runtime.evaluate" && request.params.expression.startsWith("globalThis.__trelioSecretBrowserApply("))
    .map((request) => request.params.expression);
  assert.equal(applyExpressions.length, 2);
  assert.match(applyExpressions[0], /agent-login/u);
  assert.match(applyExpressions[0], /agent-password/u);
  assert.doesNotMatch(applyExpressions[0], /123456/u);
  assert.match(applyExpressions[1], /123456/u);
});

test("secret set requires an explicit fields-json format and keeps scalar JSON compatible", () => {
  const scalarJson = '{"username":"synthetic-scalar-value"}';
  assert.deepEqual(parseAgentSecretSetInput(scalarJson, undefined), {
    value: scalarJson,
  });

  const structured = parseAgentSecretSetInput(JSON.stringify({
    Username: "synthetic-login-value",
    password: "synthetic-password-value",
    totp: null,
  }), "fields-json");
  assert.deepEqual({ ...structured.values }, {
    username: "synthetic-login-value",
    password: "synthetic-password-value",
    totp: null,
  });
  assert.equal(Object.getPrototypeOf(structured.values), null);

  assert.throws(
    () => parseAgentSecretSetInput("{}", "fields-json"),
    /от 1 до 50/u,
  );
  assert.throws(
    () => parseAgentSecretSetInput('["synthetic-password-value"]', "fields-json"),
    /JSON-объектом именованных полей/u,
  );
  assert.throws(
    () => parseAgentSecretSetInput('{"username":42}', "fields-json"),
    /строкой или null/u,
  );
  assert.throws(
    () => parseAgentSecretSetInput(
      '{"Username":"synthetic-first-value","username":"synthetic-second-value"}',
      "fields-json",
    ),
    /повторяющийся ключ/u,
  );

  const invalidPlaintext = "synthetic-value-that-must-not-reach-errors";
  assert.throws(
    () => parseAgentSecretSetInput(`{"password":"${invalidPlaintext}"`, "fields-json"),
    (error) => {
      assert.match(error.message, /корректным JSON-объектом/u);
      assert.equal(error.message.includes(invalidPlaintext), false);
      return true;
    },
  );
});

test("secret set sends one atomic named-field bundle from protected stdin", {
  timeout: 10_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-secret-set-fields-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const rootDirectory = path.join(temporaryDirectory, "run");
  const workspaceDirectory = path.join(rootDirectory, "workspace");
  const secretId = "77777777-7777-4777-8777-777777777777";
  const values = {
    username: "synthetic-login-value",
    password: "synthetic-password-value",
  };
  let compatibilityCount = 0;
  const writes = [];
  let serverError = null;

  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers.authorization, "Bearer integration-token");
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);

      if (respondToPlainTestBridgeRouting(request, response)) return;
      if (
        request.method === "GET"
        && request.url === "/api/agent-workspaces/bridge-compatibility"
      ) {
        compatibilityCount += 1;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(buildTestBridgeCompatibility(request)));
        return;
      }

      if (
        request.method === "GET"
        && request.url === `/api/agent-secrets/secrets/${secretId}/bridge-write-context?runId=${runId}`
      ) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          storageMode: "trelio",
          secretId,
          companyId: "88888888-8888-4888-8888-888888888888",
          companyMemberId: "99999999-9999-4999-8999-999999999999",
          currentVersion: 0,
          fields: [
            { key: "username", label: "Логин", type: "username", required: true },
            { key: "password", label: "Пароль", type: "password", required: true },
          ],
        }));
        return;
      }

      if (
        request.method === "PUT"
        && request.url === `/api/agent-secrets/secrets/${secretId}/value-from-bridge`
      ) {
        writes.push(JSON.parse((await readRequestBody(request)).toString("utf8")));
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ status: "active" }));
        return;
      }

      throw new Error(`Unexpected Agent Secret request: ${request.method} ${request.url}`);
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end("Synthetic Agent Secret test failure");
    }
  });

  try {
    await Promise.all([
      mkdir(homeDirectory, { recursive: true }),
      mkdir(workspaceDirectory, { recursive: true }),
    ]);
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    await writeTestCredential(homeDirectory, origin);
    await writeFile(
      path.join(rootDirectory, ".trelio-run.json"),
      `${JSON.stringify({ schemaVersion: 3, origin, runId }, null, 2)}\n`,
      "utf8",
    );

    const result = await execBridgeWithInput(
      [
        "secret",
        "set",
        "--secret",
        secretId,
        "--format",
        "fields-json",
      ],
      JSON.stringify(values),
      {
        cwd: workspaceDirectory,
        encoding: "utf8",
        timeout: 8_000,
        env: {
          ...process.env,
          HOME: homeDirectory,
          TRELIO_WORKSPACE_DISABLE_AUTO_UPDATE: "1",
          TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
        },
      },
    );

    assert.match(result.stdout, /Значение секрета зашифровано/u);
    assert.equal(result.stdout.includes(values.username), false);
    assert.equal(result.stdout.includes(values.password), false);
    assert.equal(result.stderr, "");
    assert.equal(compatibilityCount, 2);
    assert.deepEqual(writes, [{ runId, values }]);
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("company-E2EE Agent Secret is signed, opaque and opened only for granted fields", async () => {
  const companyId = "88888888-8888-4888-8888-888888888888";
  const companyMemberId = "99999999-9999-4999-8999-999999999999";
  const secretId = "77777777-7777-4777-8777-777777777771";
  const scopeId = "55555555-5555-4555-8555-555555555555";
  const deviceId = "44444444-4444-4444-8444-444444444444";
  const scope = await webcrypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const [scopePublicEncryptionJwk, scopePrivateJwk, device] = await Promise.all([
    webcrypto.subtle.exportKey("jwk", scope.publicKey),
    webcrypto.subtle.exportKey("jwk", scope.privateKey),
    createAgentEncryptionDevice(),
  ]);
  const companyEncryption = {
    runtime: {
      state: "encrypted",
      accessState: "ready",
      company: { id: companyId, slug: "encrypted-company" },
      scope: { id: scopeId, epoch: 3, publicEncryptionJwk: scopePublicEncryptionJwk },
      device: { id: deviceId },
    },
    device,
    scopePrivateEncryptionKey: {
      privateKey: scope.privateKey,
      privateJwk: scopePrivateJwk,
    },
  };
  const context = {
    storageMode: "company_e2ee",
    encryptionState: "encrypted",
    secretId,
    companyId,
    companyMemberId,
    currentVersion: 4,
    fields: [
      { key: "username", type: "username", required: true },
      { key: "password", type: "password", required: true },
      { key: "totp", type: "totp", required: true },
    ],
  };
  const plaintextValues = {
    username: "synthetic-e2ee-login",
    password: "synthetic-e2ee-password",
    // RFC 6238 SHA-256 seed: the eight-digit code at Unix time 59 is 46119246.
    totp: "otpauth://totp/Example?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA&algorithm=SHA256&digits=8&period=30",
  };

  assert.throws(
    () => buildCompleteAgentSecretValues({
      context,
      valuePayload: { values: { ...plaintextValues, totp: "otpauth://totp?secret=JBSWY3DPEHPK3PXP&algorithm=MD5" } },
    }),
    /SHA1, SHA256 или SHA512/u,
  );

  const write = await buildCompanyE2eeAgentSecretWrite({
    context,
    valuePayload: { values: plaintextValues },
    companyEncryption,
  });
  assert.equal(write.contentProtection, "company_e2ee_v1");
  assert.equal(write.expectedCurrentVersion, 4);
  assert.deepEqual(write.fieldKeys, ["username", "password", "totp"]);
  assert.deepEqual(write.values, {
    $trelioE2ee: { v: 1, id: secretId, field: "values_json" },
  });
  assert.equal(write.encryptedPayloads[0].entityRevision, 5);
  assert.equal(write.encryptedPayloads[0].writerDeviceId, deviceId);
  assert.equal(typeof write.encryptedPayloads[0].signature, "string");
  assert.doesNotMatch(JSON.stringify(write), /synthetic-e2ee-login|synthetic-e2ee-password|GEZDGNB/u);

  const checkout = {
    storageMode: "company_e2ee",
    grantId: "66666666-6666-4666-8666-666666666661",
    secretId,
    runId,
    companyId,
    companyMemberId,
    secretVersion: 5,
    fieldKeys: ["username", "totp"],
    fields: [
      { key: "username", label: "opaque", type: "username", required: true },
      { key: "totp", label: "opaque", type: "totp", required: true },
    ],
    values: write.values,
    encryptedPayload: write.encryptedPayloads[0],
  };
  const opened = await openCompanyE2eeAgentSecretCheckout({
    payload: checkout,
    companyEncryption,
    nowMs: 59_000,
  });
  assert.deepEqual({ ...opened }, {
    username: plaintextValues.username,
    totp: "46119246",
  });
  assert.equal("password" in opened, false);

  // The ordinary UI signs the same payload shape with a browser identity.
  // Checkout must accept it too: otherwise only bridge-created versions could
  // ever be consumed by an Agent Run.
  const browserWrittenCheckout = {
    ...checkout,
    encryptedPayload: {
      ...checkout.encryptedPayload,
      writerDeviceId: null,
      writerIdentityId: "33333333-3333-4333-8333-333333333333",
    },
  };
  const browserWrittenOpened = await openCompanyE2eeAgentSecretCheckout({
    payload: browserWrittenCheckout,
    companyEncryption,
    nowMs: 59_000,
  });
  assert.deepEqual({ ...browserWrittenOpened }, {
    username: plaintextValues.username,
    totp: "46119246",
  });

  await assert.rejects(
    openCompanyE2eeAgentSecretCheckout({
      payload: {
        ...checkout,
        encryptedPayload: {
          ...checkout.encryptedPayload,
          writerIdentityId: "33333333-3333-4333-8333-333333333333",
        },
      },
      companyEncryption,
      nowMs: 59_000,
    }),
    /не совпадает с consumed grant/u,
  );

  await assert.rejects(
    openCompanyE2eeAgentSecretCheckout({
      payload: { ...checkout, secretVersion: 6 },
      companyEncryption,
      nowMs: 59_000,
    }),
    /не совпадает с consumed grant/u,
  );
});


const verifyEncryptedSecretApiRouting = async (dedicatedDataPlane) => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-secret-e2ee-roundtrip-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const rootDirectory = path.join(temporaryDirectory, "run");
  const workspaceDirectory = path.join(rootDirectory, "workspace");
  const companyId = "88888888-8888-4888-8888-888888888888";
  const companyMemberId = "99999999-9999-4999-8999-999999999999";
  const userId = "12121212-1212-4212-8212-121212121212";
  const secretId = "77777777-7777-4777-8777-777777777772";
  const grantId = "66666666-6666-4666-8666-666666666662";
  const owner = { kind: "stdio", id: randomUUID() };
  const observation = { sessionId: randomUUID(), frameId: randomUUID(), observedFrameSha256: "d".repeat(64) };
  const browserGrants = [
    { id: "66666666-6666-4666-8666-666666666666", selector: "#password", outcome: "succeeded", observed: true },
    { id: "66666666-6666-4666-8666-666666666663", selector: "#password", outcome: "succeeded" },
    { id: "66666666-6666-4666-8666-666666666664", selector: "#missing", outcome: "failed" },
    { id: "66666666-6666-4666-8666-666666666665", selector: "#throws", outcome: "failed" },
  ];
  const targetUrl = "https://service.example/login";
  const scopeId = "55555555-5555-4555-8555-555555555556";
  const deviceId = "44444444-4444-4444-8444-444444444445";
  const company = { id: companyId, slug: "encrypted-company", name: "Encrypted company" };
  const secretValues = {
    username: "synthetic-roundtrip-login",
    password: "synthetic-roundtrip-password",
  };
  const scope = await webcrypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const [scopePublicEncryptionJwk, scopePrivateEncryptionJwk, device] = await Promise.all([
    webcrypto.subtle.exportKey("jwk", scope.publicKey),
    webcrypto.subtle.exportKey("jwk", scope.privateKey),
    createAgentEncryptionDevice(),
  ]);
  const envelopeAad = {
    purpose: "test-company-scope-envelope",
    companyId,
    scopeId,
    scopeEpoch: 1,
    recipientId: deviceId,
  };
  const envelope = await hpkeSeal({
    recipientPublicEncryptionJwk: device.publicEncryptionJwk,
    plaintext: Buffer.from(JSON.stringify({
      suite: COMPANY_ENCRYPTION_SUITE,
      version: 1,
      scopePrivateEncryptionJwk,
    }), "utf8"),
    aad: envelopeAad,
  });
  let writeBody = null;
  let consumeCount = 0;
  let serverError = null;
  const outcomes = [];
  const outcomeAttempts = new Map();
  const encryptionRequestPlanes = [];
  const consumedGrantIds = new Set();
  const contextGrantIds = new Set();
  const browserBinding = (grant) => ({
    grantId: grant.id, runId, secretVersion: 1, clientFamily: null,
    fieldKeys: ["username", "password"],
    executable: "trelio-workspace", deliveryMode: "browser",
    targetOrigin: new URL(targetUrl).origin,
    targetUrlSha256: createHash("sha256").update(targetUrl).digest("hex"),
    browserSteps: [{
      targetOrigin: new URL(targetUrl).origin,
      targetUrlSha256: createHash("sha256").update(targetUrl).digest("hex"),
      ...(grant.observed && { observedFrameSha256: observation.observedFrameSha256 }),
      fields: [{ fieldKey: "username", selector: "#username" }, { fieldKey: "password", selector: grant.selector }],
    }],
  });

  const handleRequest = async (request, response, plane) => {
    try {
      // Run-bound Secret operations follow the same selected transport as the
      // encrypted Workspace. Only the five bridge endpoints are published on
      // that host; browser/card/ACL APIs remain outside this narrow boundary.
      const isSecretBridgePath = /^\/api\/agent-secrets\/(?:secrets\/[0-9a-f-]{36}\/(?:bridge-write-context|value-from-bridge)|checkout-grants\/[0-9a-f-]{36}\/(?:consume|browser-fill-context|browser-fill-outcome))(?:\?|$)/u.test(request.url);
      if (plane === "encrypted" && !request.url?.startsWith("/api/agent-workspaces/") && !isSecretBridgePath) {
        response.statusCode = 404;
        response.setHeader("content-type", "text/html");
        response.end("<html><h1>404 Not Found</h1></html>");
        return;
      }
      if (isSecretBridgePath) {
        assert.equal(plane, dedicatedDataPlane ? "encrypted" : "canonical");
      }
      assert.equal(request.headers.authorization, "Bearer integration-token");
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      assert.equal(request.headers["x-trelio-agent-secret-company-e2ee"], "v1");
      response.setHeader("content-type", "application/json");

      if (request.method === "GET" && request.url?.startsWith("/api/agent-workspaces/bridge-routing?")) {
        assert.equal(plane, "canonical");
        response.end(JSON.stringify({
          schemaVersion: 1,
          company,
          encryptionState: "encrypted",
          encryptedDataPlaneOrigin: dedicatedDataPlane ? "https://e2ee.trelio.ru" : "https://trelio.ru",
        }));
        return;
      }
      if (request.method === "GET" && request.url === "/api/agent-workspaces/bridge-compatibility") {
        assert.equal(plane, "canonical");
        response.end(JSON.stringify(buildTestBridgeCompatibility(request)));
        return;
      }
      if (request.method === "GET" && request.url?.startsWith("/api/agent-workspaces/encryption/runtime?")) {
        assert.equal(plane, dedicatedDataPlane ? "encrypted" : "canonical");
        encryptionRequestPlanes.push(plane);
        const fingerprint = new URL(request.url, "http://loopback").searchParams.get("fingerprint");
        response.end(JSON.stringify({
          suite: COMPANY_ENCRYPTION_SUITE,
          state: "encrypted",
          company,
          viewer: { userId },
          ...(fingerprint
            ? {
                accessState: "ready",
                scope: { id: scopeId, epoch: 1, publicEncryptionJwk: scopePublicEncryptionJwk },
                device: { id: deviceId, fingerprint: device.fingerprint },
                envelope: {
                  recipientType: "agent_device",
                  recipientId: deviceId,
                  scopeId,
                  scopeEpoch: 1,
                  hpkeEnc: envelope.enc,
                  ciphertext: envelope.ciphertext,
                  aad: envelopeAad,
                },
              }
            : {}),
        }));
        return;
      }
      if (
        request.method === "GET"
        && request.url === "/api/agent-secrets/secrets/" + secretId
          + "/bridge-write-context?runId=" + runId
      ) {
        response.end(JSON.stringify({
          storageMode: "company_e2ee",
          encryptionState: "encrypted",
          secretId,
          companyId,
          companyMemberId,
          currentVersion: 0,
          fields: [
            { key: "username", label: "opaque", type: "username", required: true },
            { key: "password", label: "opaque", type: "password", required: true },
          ],
        }));
        return;
      }
      if (
        request.method === "PUT"
        && request.url === "/api/agent-secrets/secrets/" + secretId + "/value-from-bridge"
      ) {
        writeBody = JSON.parse((await readRequestBody(request)).toString("utf8"));
        response.end(JSON.stringify({ status: "active" }));
        return;
      }
      const contextGrant = browserGrants.find((grant) => (
        request.url === `/api/agent-secrets/checkout-grants/${grant.id}/browser-fill-context?runId=${runId}`
      ));
      if (request.method === "GET" && contextGrant) {
        assert.equal(consumedGrantIds.has(contextGrant.id), false, "native selection precedes consume");
        assert.equal(request.headers["x-trelio-agent-secret-observed-frame-sha256"],
          contextGrant?.observed ? observation.observedFrameSha256 : undefined);
        contextGrantIds.add(contextGrant.id);
        response.end(JSON.stringify(browserBinding(contextGrant)));
        return;
      }
      const browserGrant = browserGrants.find((grant) => (
        request.url === `/api/agent-secrets/checkout-grants/${grant.id}/consume`
      ));
      if (request.method === "POST" && (
        request.url === "/api/agent-secrets/checkout-grants/" + grantId + "/consume"
        || browserGrant
      )) {
        assert.ok(writeBody);
        assert.deepEqual(
          JSON.parse((await readRequestBody(request)).toString("utf8")),
          { runId },
        );
        assert.equal(request.headers["x-trelio-agent-secret-observed-frame-sha256"],
          browserGrant?.observed ? observation.observedFrameSha256 : undefined);
        const consumedGrantId = browserGrant?.id ?? grantId;
        assert.equal(consumedGrantIds.has(consumedGrantId), false, "checkout must remain one-use");
        consumedGrantIds.add(consumedGrantId);
        consumeCount += 1;
        response.end(JSON.stringify({
          storageMode: "company_e2ee",
          grantId: consumedGrantId,
          secretId,
          runId,
          companyId,
          companyMemberId,
          secretVersion: 1,
          fieldKeys: ["username", "password"],
          fields: [
            { key: "username", label: "opaque", type: "username", required: true },
            { key: "password", label: "opaque", type: "password", required: true },
          ],
          values: writeBody.values,
          encryptedPayload: writeBody.encryptedPayloads[0],
          ...(browserGrant ? {
            ...browserBinding(browserGrant),
          } : {
            executable: process.execPath,
            deliveryMode: "env",
            environmentVariables: {
              username: "E2EE_USERNAME",
              password: "E2EE_PASSWORD",
            },
          }),
        }));
        return;
      }
      const outcomeGrant = browserGrants.find((grant) => (
        request.url === `/api/agent-secrets/checkout-grants/${grant.id}/browser-fill-outcome`
      ));
      if (request.method === "POST" && outcomeGrant) {
        assert.equal(consumedGrantIds.has(outcomeGrant.id), true);
        const body = (await readRequestBody(request)).toString("utf8");
        const outcome = JSON.parse(body);
        assert.deepEqual(outcome, {
          runId,
          outcome: outcomeGrant.outcome,
          ...(outcomeGrant.outcome === "failed" ? { reasonCode: "field_not_found" } : {}),
        });
        const attempts = outcomeAttempts.get(outcomeGrant.id) ?? [];
        if (attempts.length) assert.equal(body, attempts[0], "only the exact committed receipt is replayed");
        else outcomes.push({ grantId: outcomeGrant.id, ...outcome });
        attempts.push(body);
        outcomeAttempts.set(outcomeGrant.id, attempts);
        if (outcomeGrant.outcome === "succeeded" && attempts.length < 3) {
          // Commit the receipt once, then lose the network response twice.
          response.destroy();
          return;
        }
        response.end(JSON.stringify({ status: "recorded" }));
        return;
      }
      throw new Error("Unexpected encrypted Agent Secret request: " + request.method + " " + request.url);
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end("Synthetic encrypted Agent Secret test failure");
    }
  };
  const server = createServer((request, response) => handleRequest(request, response, "canonical"));
  const dataPlaneServer = createServer((request, response) => handleRequest(request, response, "encrypted"));

  try {
    await Promise.all([
      mkdir(homeDirectory, { recursive: true }),
      mkdir(workspaceDirectory, { recursive: true }),
    ]);
    await Promise.all([server, dataPlaneServer].map((listener) => new Promise((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", resolve);
    })));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const dataPlaneAddress = dataPlaneServer.address();
    assert.ok(dataPlaneAddress && typeof dataPlaneAddress === "object");
    const origin = "https://trelio.ru";
    const dataPlaneOrigin = "https://e2ee.trelio.ru";
    const preloadPath = path.join(temporaryDirectory, "synthetic-transport.mjs");
    // Keep the actual routing allowlist and CLI intact. Only this disposable
    // child redirects the two allowed production origins to loopback fixtures;
    // every other destination fails before any network request. The browser
    // adapter is replaced at the module boundary so tests cannot launch or
    // inspect a real browser, while checkout, E2EE opening and audit stay real.
    const browserModuleUrl = pathToFileURL(
      path.join(path.dirname(bridgePath), "trelio-secret-browser.mjs"),
    ).href;
    const browserFixtureSource = `
      export { normalizeSecretBrowserTarget, normalizeSecretBrowserFieldSelector }
        from ${JSON.stringify(browserModuleUrl + "?unmocked")};
      export class SecretBrowserFillError extends Error {
        constructor(message, reasonCode) { super(message); this.reasonCode = reasonCode; }
      }
      export async function runSecretBrowserFill({ secretValues, fieldSelector }) {
        if (JSON.stringify(secretValues) !== ${JSON.stringify(JSON.stringify(secretValues))}) {
          throw new Error("Synthetic browser received incorrect fields");
        }
        if (fieldSelector === "#throws") {
          throw new SecretBrowserFillError("Synthetic field missing", "field_not_found");
        }
        return fieldSelector === "#missing"
          ? { outcome: "failed", reasonCode: "field_not_found" }
          : { outcome: "succeeded" };
      }
      export async function prepareSecretBrowserFill(options) {
        return {
          fill: ({ secretValues }) => runSecretBrowserFill({
            ...options,
            secretValues,
            fieldSelector: options.fieldSelector
              || options.browserSteps?.[0]?.fields?.at(-1)?.selector,
          }),
          close: () => {},
        };
      }
    `;
    // Only the browser boundary is synthetic. Exercise the actual CLI stdin,
    // control origin selection, observed header on both requests and E2EE.
    const visualModuleUrl = pathToFileURL(path.join(path.dirname(bridgePath), "trelio-visual-session.mjs")).href;
    const visualFixtureSource = `
      import assert from "node:assert/strict";
      import { prepareSecretBrowserFill } from ${JSON.stringify(browserModuleUrl)};
      export async function prepareStandaloneVisualSecret(input) {
        assert.equal(input.origin, ${JSON.stringify(origin)});
        assert.deepEqual(input.owner, ${JSON.stringify(owner)});
        assert.deepEqual(input.observation, ${JSON.stringify(observation)});
        return { ...await prepareSecretBrowserFill(input.context), surface: "managed" };
      }
    `;
    await writeFile(preloadPath, `
      import { registerHooks } from "node:module";
      const destinations = new Map(${JSON.stringify([
        [origin, `http://127.0.0.1:${address.port}`],
        [dataPlaneOrigin, `http://127.0.0.1:${dataPlaneAddress.port}`],
      ])});
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (input, options) => {
        const requested = new URL(input);
        const destination = destinations.get(requested.origin);
        if (!destination) throw new Error("Unexpected synthetic transport origin");
        return originalFetch(new URL(requested.pathname + requested.search, destination), options);
      };
      registerHooks({ load(url, context, nextLoad) {
        if (url === ${JSON.stringify(visualModuleUrl)})
          return { format: "module", source: ${JSON.stringify(visualFixtureSource)}, shortCircuit: true };
        return url === ${JSON.stringify(browserModuleUrl)}
          ? { format: "module", source: ${JSON.stringify(browserFixtureSource)}, shortCircuit: true }
          : nextLoad(url, context);
      } });
    `, "utf8");
    const nodeArguments = ["--import", pathToFileURL(preloadPath).href];
    await writeTestCredential(homeDirectory, origin);

    const wrapped = await wrapAndRememberAgentEncryptionDevice({
      device,
      encryptionSecret: "synthetic encryption phrase",
      companyId,
    });
    const originHash = createHash("sha256").update(origin).digest("hex").slice(0, 32);
    const deviceDirectory = path.join(
      homeDirectory,
      ".config",
      "trelio",
      "workspace-bridge",
      "company-encryption",
      originHash,
      companyId,
    );
    await mkdir(deviceDirectory, { recursive: true, mode: 0o700 });
    await writeFile(
      path.join(deviceDirectory, "device.json"),
      JSON.stringify(wrapped.record) + "\n",
      { mode: 0o600 },
    );
    await writeFile(
      path.join(deviceDirectory, "trusted-unlock.json"),
      JSON.stringify({
        format: "trelio-agent-encryption-device-unlock",
        version: 1,
        companyId,
        fingerprint: wrapped.record.fingerprint,
        trustedUnlockKey: wrapped.trustedUnlockKey,
        createdAt: new Date().toISOString(),
      }) + "\n",
      { mode: 0o600 },
    );
    await writeFile(
      path.join(rootDirectory, ".trelio-run.json"),
      JSON.stringify({
        schemaVersion: 3,
        origin,
        workspaceId: "23232323-2323-4232-8232-232323232323",
        runId,
        company,
        encryption: {
          enabled: true,
          dataPlaneOrigin: dedicatedDataPlane ? dataPlaneOrigin : origin,
        },
      }, null, 2) + "\n",
      "utf8",
    );
    const childEnvironment = {
      ...process.env,
      HOME: homeDirectory,
      TRELIO_WORKSPACE_DISABLE_AUTO_UPDATE: "1",
      TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
    };

    const saved = await execBridgeWithInput([
      "secret",
      "set",
      "--secret",
      secretId,
      "--format",
      "fields-json",
    ], JSON.stringify(secretValues), {
      cwd: workspaceDirectory,
      encoding: "utf8",
      timeout: 10_000,
      env: childEnvironment,
    }, nodeArguments);
    assert.match(saved.stdout, /локально зашифровано ключом компании/u);
    assert.equal(saved.stderr, "");
    assert.doesNotMatch(saved.stdout, /synthetic-roundtrip-login|synthetic-roundtrip-password/u);
    assert.ok(writeBody);
    assert.equal(writeBody.contentProtection, "company_e2ee_v1");
    assert.equal(writeBody.expectedCurrentVersion, 0);
    assert.doesNotMatch(
      JSON.stringify(writeBody),
      /synthetic-roundtrip-login|synthetic-roundtrip-password/u,
    );
    assert.equal(
      await pathExists(path.join(homeDirectory, ".config", "trelio", "workspace-bridge", "agent-secrets")),
      false,
    );

    const checkout = await execFileAsync(process.execPath, [
      ...nodeArguments,
      bridgePath,
      "secret",
      "exec",
      "--grant",
      grantId,
      "--",
      process.execPath,
      "-e",
      "if (process.env.E2EE_USERNAME !== 'synthetic-roundtrip-login'"
        + " || process.env.E2EE_PASSWORD !== 'synthetic-roundtrip-password') process.exit(2);"
        + " process.stdout.write('e2ee-ok')",
    ], {
      cwd: workspaceDirectory,
      encoding: "utf8",
      timeout: 10_000,
      env: childEnvironment,
    });
    assert.equal(checkout.stdout, "e2ee-ok");
    assert.equal(checkout.stderr, "");
    assert.equal(consumeCount, 1);
    for (const grant of browserGrants) {
      const fill = execFileAsync(process.execPath, [
        ...nodeArguments,
        bridgePath,
        "secret", "browser-fill", "--grant", grant.id,
        ...(grant.observed ? ["--standalone-observation-input"] : ["--target", targetUrl]),
      ], {
        cwd: workspaceDirectory,
        encoding: "utf8",
        timeout: 10_000,
        env: childEnvironment,
      });
      if (grant.observed) fill.child.stdin.end(JSON.stringify({ owner, observation }));
      if (grant.outcome === "succeeded") {
        const result = await fill;
        if (grant.observed) assert.match(result.stdout, /browser=managed/u);
        assert.match(result.stdout, /Секрет автоматически вставлен/u);
        assert.equal(result.stderr, "");
        assert.doesNotMatch(result.stdout, /synthetic-roundtrip-login|synthetic-roundtrip-password/u);
      } else {
        await assert.rejects(fill, (error) => {
          assert.equal(error.code, 1);
          assert.doesNotMatch(error.stdout + error.stderr, /synthetic-roundtrip-login|synthetic-roundtrip-password/u);
          assert.doesNotMatch(error.stderr, /audit outcome|Fippo API 404/u);
          return true;
        });
      }
    }
    assert.equal(consumeCount, 5);
    assert.equal(contextGrantIds.size, 4);
    assert.equal(outcomes.length, 4);
    assert.deepEqual([...outcomeAttempts.values()].map(attempts => attempts.length).sort(), [1, 1, 3, 3]);
    assert.ok(encryptionRequestPlanes.length >= 10, "each operation must still open its company scope");
    assert.ifError(serverError);
  } finally {
    await Promise.all([server, dataPlaneServer].map((listener) => new Promise((resolve) => listener.close(resolve))));
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
};

for (const dedicatedDataPlane of [false, true]) {
  test(`encrypted-company secrets keep set, exec and browser fill on the selected Workspace transport (${dedicatedDataPlane ? "separate" : "shared"} data plane)`, {
    timeout: 25_000,
  }, () => verifyEncryptedSecretApiRouting(dedicatedDataPlane));
}

test("secret exec waits for stdin delivery and reports an early reader exit without replay", {
  timeout: 30_000,
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-secret-stdin-"));
  const home = path.join(root, "home");
  const cwd = path.join(root, "workspace");
  const env = workspaceFixtureEnvironment(home);
  const grants = [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
    "33333333-3333-4333-8333-333333333333",
  ];
  const consumed = [];
  // Several legal fields exceed the pipe buffer even when the child starts
  // slowly. A short write could fit entirely before the reader closes stdin.
  const values = Object.fromEntries(Array.from({ length: 8 }, (_, index) =>
    ["field" + index, "PRIVATE_PIPE_CANARY".padEnd(65_536, "x")]));
  const server = createServer(async (request, response) => {
    await readRequestBody(request);
    consumed.push(request.url);
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ runId, executable: process.execPath, deliveryMode: "stdin",
      fieldKeys: Object.keys(values), values }));
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  await Promise.all([mkdir(home), mkdir(cwd)]);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  await writeTestCredential(home, origin, env);
  await writeFile(path.join(root, ".trelio-run.json"), JSON.stringify({ schemaVersion: 3, origin, runId }));
  const run = (grant, script) => execFileAsync(process.execPath, [
    bridgePath, "secret", "exec", "--grant", grant, "--", process.execPath, "-e", script,
  ], { cwd, env, timeout: 12_000 });

  const ok = await run(grants[0], "let n=0; process.stdin.on('data', b => n+=b.length).on('end', () => console.log(n));");
  assert.equal(Number(ok.stdout), Buffer.byteLength(JSON.stringify(values)));
  assert.equal(ok.stderr, "");
  await assert.rejects(run(grants[1], "process.exit(0)"), error => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, "");
    assert.doesNotMatch(error.stderr, /PRIVATE_PIPE_CANARY|Unhandled|node:internal/);
    assert.match(error.stderr, /Не удалось передать данные локальной команде через stdin/);
    return true;
  });
  await assert.rejects(run(grants[2], "process.exit(7)"), error => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, "");
    assert.match(error.stderr, /Локальная команда завершилась с кодом 7/);
    assert.doesNotMatch(error.stderr, /PRIVATE_PIPE_CANARY|Unhandled|node:internal/);
    return true;
  });
  assert.deepEqual(consumed, grants.map(id => "/api/agent-secrets/checkout-grants/" + id + "/consume"));
});

test("secret checkout self-dispatches trelio-workspace without resolving PATH", {
  timeout: 10_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-secret-self-dispatch-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const emptyPathDirectory = path.join(temporaryDirectory, "empty-path");
  const rootDirectory = path.join(temporaryDirectory, "run");
  const workspaceDirectory = path.join(rootDirectory, "workspace");
  const grantId = "66666666-6666-4666-8666-666666666666";
  const secretValue = "must-not-appear-in-output";
  let serverError = null;
  let consumeCount = 0;

  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.method, "POST");
      assert.equal(
        request.url,
        `/api/agent-secrets/checkout-grants/${grantId}/consume`,
      );
      assert.equal(request.headers.authorization, "Bearer integration-token");
      assert.equal(
        request.headers["x-trelio-agent-workspaces-version"],
        PLUGIN_VERSION,
      );
      assert.deepEqual(
        JSON.parse((await readRequestBody(request)).toString("utf8")),
        { runId },
      );
      consumeCount += 1;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({
        runId,
        executable: "trelio-workspace",
        deliveryMode: "env",
        environmentVariable: "TRELIO_TEST_SECRET",
        value: secretValue,
      }));
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  try {
    await Promise.all([
      mkdir(homeDirectory, { recursive: true }),
      mkdir(emptyPathDirectory, { recursive: true }),
      mkdir(workspaceDirectory, { recursive: true }),
    ]);
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    await writeTestCredential(homeDirectory, origin);
    await writeFile(
      path.join(rootDirectory, ".trelio-run.json"),
      `${JSON.stringify({ schemaVersion: 3, origin, runId }, null, 2)}\n`,
      "utf8",
    );

    const result = await execFileAsync(
      process.execPath,
      [
        bridgePath,
        "secret",
        "exec",
        "--grant",
        grantId,
        "--",
        "trelio-workspace",
        "help",
      ],
      {
        cwd: workspaceDirectory,
        encoding: "utf8",
        timeout: 8_000,
        env: {
          ...process.env,
          HOME: homeDirectory,
          PATH: emptyPathDirectory,
          TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
        },
      },
    );

    assert.match(result.stdout, /Fippo Agent Workspace Runtime/u);
    assert.equal(result.stdout.includes(secretValue), false);
    assert.equal(result.stderr, "");
    assert.equal(consumeCount, 1);
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("bridge private credential path and Windows ACL are explicit and user-scoped", () => {
  assert.equal(
    resolveWorkspaceBridgeConfigDirectory({
      platform: "win32",
      environment: {
        LOCALAPPDATA: "C:\\Users\\vlad\\AppData\\Local",
      },
      homeDirectory: "C:\\Users\\vlad",
    }),
    "C:\\Users\\vlad\\AppData\\Local\\Trelio\\workspace-bridge",
  );
  assert.equal(
    resolveWorkspaceBridgeConfigDirectory({
      platform: "linux",
      environment: {},
      homeDirectory: "/home/vlad",
    }),
    "/home/vlad/.config/trelio/workspace-bridge",
  );
  assert.match(WINDOWS_PRIVATE_ACL_SCRIPT, /SetAccessRuleProtection\(\$true, \$false\)/u);
  assert.match(WINDOWS_PRIVATE_ACL_SCRIPT, /WindowsIdentity\]::GetCurrent\(\)\.User/u);
  assert.match(
    WINDOWS_PRIVATE_ACL_SCRIPT,
    /GetAccessControl\([\s\S]*AccessControlSections\]::Owner/u,
  );
  assert.match(WINDOWS_PRIVATE_ACL_SCRIPT, /\$targetInfo\.SetAccessControl\(\$acl\)/u);
  assert.match(
    WINDOWS_PRIVATE_ACL_SCRIPT,
    /\$ownerAcl\.SetOwner\(\$sid\)[\s\S]*\$targetInfo\.SetAccessControl\(\$ownerAcl\)/u,
  );
  assert.doesNotMatch(WINDOWS_PRIVATE_ACL_SCRIPT, /(?:^|\n)\s*Set-Acl\b/u);
  assert.doesNotMatch(WINDOWS_PRIVATE_ACL_SCRIPT, /\$acl\.SetOwner\(/u);
  assert.doesNotMatch(
    WINDOWS_PRIVATE_ACL_SCRIPT,
    /AccessControlSections\]::Audit/u,
  );
  assert.match(WINDOWS_PRIVATE_ACL_SCRIPT, /foreach \(\$accessRule in \$accessRules\)/u);
  assert.match(WINDOWS_PRIVATE_ACL_SCRIPT, /if \(-not \$hasFullControl\)/u);
});

test("Windows ACL command transports its path without PowerShell argument parsing", () => {
  const targetPath = String.raw`C:\Users\Влад\App Data\Trelio\path with 'quotes' & symbols`;
  const invocation = buildWindowsPrivateAclPowerShellInvocation(
    targetPath,
    "directory",
  );

  assert.equal(invocation.args.at(-2), "-Command");
  assert.equal(invocation.args.at(-1), WINDOWS_PRIVATE_ACL_SCRIPT);
  assert.equal(invocation.args.includes(targetPath), false);
  assert.equal(
    Buffer.from(
      invocation.environment.TRELIO_WINDOWS_PRIVATE_ACL_PATH_BASE64,
      "base64",
    ).toString("utf8"),
    targetPath,
  );
  assert.equal(
    invocation.environment.TRELIO_WINDOWS_PRIVATE_ACL_KIND,
    "directory",
  );
  assert.match(
    WINDOWS_PRIVATE_ACL_SCRIPT,
    /GetEnvironmentVariable\(\s*"TRELIO_WINDOWS_PRIVATE_ACL_PATH_BASE64"/u,
  );
  assert.doesNotMatch(WINDOWS_PRIVATE_ACL_SCRIPT, /Import-Module/u);
  // The optional worker-only progress callback receives no path or identity.
  // Paths still arrive exclusively through the literal base64 transport.
  assert.match(WINDOWS_PRIVATE_ACL_SCRIPT, /param\(\[scriptblock\]\$ReportPhase = \$null\)/u);
  assert.doesNotMatch(WINDOWS_PRIVATE_ACL_SCRIPT, /param\([^\n]*(?:TargetPath|TargetKind)/u);
  assert.throws(
    () => buildWindowsPrivateAclPowerShellInvocation("", "directory"),
    /non-empty string/u,
  );
  assert.throws(
    () => buildWindowsPrivateAclPowerShellInvocation(targetPath, "junction"),
    /Unsupported Windows private path kind/u,
  );
});

test("Windows private ACL resolves inbox PowerShell without process PATH", () => {
  assert.equal(
    resolveWindowsPowerShellExecutable({ SystemRoot: "D:\\Windows" }),
    "D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  );
  assert.equal(
    resolveWindowsPowerShellExecutable({ SYSTEMROOT: "E:\\Windows" }),
    "E:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  );
});

test("Windows DPAPI command keeps bridge tokens out of argv and environment", () => {
  const origin = "https://dpapi-transport.test";
  const token = "twb_token-must-stay-on-stdin";
  const invocation = buildWindowsBridgeDpapiInvocation(origin, "protect", {
    SystemRoot: "D:\\Windows",
  });
  const serializedInvocation = JSON.stringify(invocation);

  assert.equal(
    invocation.executable,
    "D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  );
  assert.equal(invocation.args.at(-2), "-EncodedCommand");
  assert.equal(serializedInvocation.includes(token), false);
  assert.equal(serializedInvocation.includes(origin), false);
  assert.equal(invocation.environment.TRELIO_WINDOWS_BRIDGE_DPAPI_MODE, "protect");
  assert.match(
    invocation.environment.TRELIO_WINDOWS_BRIDGE_DPAPI_ENTROPY_BASE64,
    /^[A-Za-z0-9+/]+={0,2}$/u,
  );
  assert.throws(
    () => buildWindowsBridgeDpapiInvocation(origin, "rotate"),
    /Unsupported Windows bridge DPAPI mode/u,
  );
});

test("Windows DPAPI protects and restores a bridge session for the current user", {
  skip: process.platform !== "win32",
}, async () => {
  const origin = "https://dpapi-roundtrip.test";
  const token = "twb_windows-dpapi-roundtrip";
  const ciphertext = await protectWindowsBridgeSessionToken(origin, token);

  assert.notEqual(ciphertext, token);
  assert.equal(ciphertext.includes("windows-dpapi-roundtrip"), false);
  assert.equal(
    await unprotectWindowsBridgeSessionToken(origin, ciphertext),
    token,
  );
  await assert.rejects(
    unprotectWindowsBridgeSessionToken("https://another-origin.test", ciphertext),
    (error) => {
      const message = String(error);
      // A failed secrecy assertion must not print the token or ciphertext into
      // public CI logs while checking the Windows DPAPI error boundary.
      assert.equal(message.includes("Windows DPAPI не выполнил операцию unprotect"), true);
      assert.equal(message.includes(token), false);
      assert.equal(message.includes(ciphertext), false);
      assert.equal(error.stdout, undefined);
      assert.equal(error.stderr, undefined);
      return true;
    },
  );
});

test("Windows DPAPI reopens the exact native Codex bridge from a second storage root", {
  skip: process.platform !== "win32",
}, async () => {
  const homeDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-codex-bridge-session-"));
  const origin = "https://dpapi-native-codex.test";
  const threadId = "019f9fcd-899a-72b3-91f6-fdf3134381bc";
  const runtimeSessionId = "4843b6cb-29db-47f4-a209-ee24b24518bd";
  const bridgeDirectory = path.join(homeDirectory, "remote", "Trelio", "workspace-bridge");
  const localBridgeDirectory = path.join(homeDirectory, "local", "Trelio", "workspace-bridge");
  const token = "twb_windows-original-bridge";
  try {
    const ciphertext = await protectWindowsBridgeSessionToken(origin, token);
    await writePrivateJsonFile(path.join(bridgeDirectory, "credentials.json"), { [origin]: {
      bridgeSessionTokenProtected: { schemaVersion: 1, provider: "windows-dpapi-current-user", ciphertext },
    } });
    await saveNativeCodexBridge({ origin, threadId, runtimeSessionId, bridgeDirectory,
      expiresAt: new Date(Date.now() + 60_000).toISOString() }, { homeDirectory, writePrivateJsonFile });
    const { loadToken } = await import(pathToFileURL(bridgePath).href);
    const loaded = await withNativeCodexBridge({ origin, threadId, runtimeSessionId }, () => loadToken(origin), {
      homeDirectory, localBridgeDirectory, readPrivateJsonFile,
    });
    assert.ok(loaded === token, "DPAPI returned the registered bridge's original token");
  } finally {
    await rm(homeDirectory, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
});

// Storage migrations are local operations. Exercise the exported reader rather
// than login, which now deliberately verifies the session against the server.
// The child reports presence only; fixture credentials never enter stdout.
const storedSessionReadArguments = (origin) => [
  "--input-type=module",
  "--eval",
  `import { loadToken } from ${JSON.stringify(pathToFileURL(bridgePath).href)}; process.stdout.write(String(Boolean(await loadToken(process.argv[1]))));`,
  origin,
];

test("Windows DPAPI migrates a legacy plaintext bridge session before reuse", {
  skip: process.platform !== "win32",
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-dpapi-migration-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const localAppDataDirectory = path.join(temporaryDirectory, "local-app-data");
  const origin = "https://dpapi-migration.test";
  const legacyToken = "twb_windows-legacy-plaintext";
  const childEnvironment = {
    ...process.env,
    HOME: homeDirectory,
    USERPROFILE: homeDirectory,
    LOCALAPPDATA: localAppDataDirectory,
  };
  const configDirectory = resolveWorkspaceBridgeConfigDirectory({
    environment: childEnvironment,
    homeDirectory,
  });
  const credentialFile = path.join(configDirectory, "credentials.json");

  try {
    await mkdir(configDirectory, { recursive: true });
    await writeFile(
      credentialFile,
      `${JSON.stringify({ [origin]: { bridgeSessionToken: legacyToken } }, null, 2)}\n`,
      "utf8",
    );

    const migrated = await execFileAsync(
      process.execPath,
      storedSessionReadArguments(origin),
      { encoding: "utf8", env: childEnvironment },
    );
    assert.equal(migrated.stdout, "true");

    const credentials = JSON.parse(await readFile(credentialFile, "utf8"));
    assert.equal(credentials[origin].bridgeSessionToken, undefined);
    assert.equal(
      credentials[origin].bridgeSessionTokenProtected?.provider,
      "windows-dpapi-current-user",
    );
    assert.equal(JSON.stringify(credentials).includes(legacyToken), false);

    const reused = await execFileAsync(
      process.execPath,
      storedSessionReadArguments(origin),
      { encoding: "utf8", env: childEnvironment },
    );
    assert.equal(reused.stdout, "true");
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("Windows bridge resolves differing DPAPI and legacy file sessions from live state", {
  skip: process.platform !== "win32",
  timeout: 30_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-dpapi-conflict-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const localAppDataDirectory = path.join(temporaryDirectory, "local-app-data");
  const validTokens = new Set();
  const revokedTokens = [];
  let serverError = null;

  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      const authorization = String(request.headers.authorization || "");
      const token = authorization.startsWith("Bearer ")
        ? authorization.slice("Bearer ".length)
        : "";

      if (
        request.method === "GET"
        && request.url === "/api/agent-workspaces/bridge-compatibility"
      ) {
        response.setHeader("content-type", "application/json");
        if (validTokens.has(token)) {
          response.end(JSON.stringify(buildTestBridgeCompatibility(request)));
        } else {
          response.statusCode = 401;
          response.end(JSON.stringify({
            code: "BRIDGE_SESSION_INVALID",
            message: "Bridge session is invalid.",
          }));
        }
        return;
      }

      if (
        request.method === "POST"
        && request.url === "/api/agent-workspaces/bridge-session/self-revoke"
      ) {
        let requestBody = "";
        for await (const chunk of request) requestBody += chunk;
        assert.equal(request.headers["content-type"], "application/json");
        assert.deepEqual(
          JSON.parse(requestBody),
          { reasonCode: "duplicate_legacy_session" },
        );
        response.setHeader("content-type", "application/json");
        if (!validTokens.has(token)) {
          response.statusCode = 401;
          response.end(JSON.stringify({
            code: "BRIDGE_SESSION_INVALID",
            message: "Bridge session is invalid.",
          }));
          return;
        }
        validTokens.delete(token);
        revokedTokens.push(token);
        response.end(JSON.stringify({ revoked: true }));
        return;
      }

      response.statusCode = 404;
      response.end("Not found");
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(String(error));
    }
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const childEnvironment = {
    ...process.env,
    HOME: homeDirectory,
    USERPROFILE: homeDirectory,
    LOCALAPPDATA: localAppDataDirectory,
  };
  const configDirectory = resolveWorkspaceBridgeConfigDirectory({
    environment: childEnvironment,
    homeDirectory,
  });
  const credentialFile = path.join(configDirectory, "credentials.json");
  const runLogin = () => execFileAsync(
    process.execPath,
    [bridgePath, "login", "--origin", origin],
    { encoding: "utf8", env: childEnvironment },
  );
  const writeLegacyToken = async (token) => {
    await mkdir(configDirectory, { recursive: true });
    let credentials = {};
    try {
      credentials = JSON.parse(await readFile(credentialFile, "utf8"));
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    credentials[origin] = {
      ...credentials[origin],
      bridgeSessionToken: token,
    };
    await writeFile(
      credentialFile,
      `${JSON.stringify(credentials, null, 2)}\n`,
      "utf8",
    );
  };
  const seedProtectedToken = async (token) => {
    await rm(credentialFile, { force: true });
    await writeLegacyToken(token);
    const migrated = await execFileAsync(process.execPath, storedSessionReadArguments(origin), {
      encoding: "utf8", env: childEnvironment,
    });
    assert.equal(migrated.stdout, "true");
  };
  const readCredentials = async () => JSON.parse(await readFile(credentialFile, "utf8"));

  try {
    const protectedReady = "twb_windows-conflict-dpapi-ready";
    await seedProtectedToken(protectedReady);
    await writeLegacyToken("twb_windows-conflict-file-stale");
    validTokens.clear();
    validTokens.add(protectedReady);
    const preferredResult = await runLogin();
    assert.match(preferredResult.stdout, /уже подключён через device-session/u);
    assert.equal((await readCredentials())[origin]?.bridgeSessionToken, undefined);

    const protectedAlsoReady = "twb_windows-conflict-dpapi-second-ready";
    const legacyAlsoReady = "twb_windows-conflict-file-second-ready";
    await seedProtectedToken(protectedAlsoReady);
    await writeLegacyToken(legacyAlsoReady);
    validTokens.clear();
    validTokens.add(protectedAlsoReady);
    validTokens.add(legacyAlsoReady);
    const duplicateResult = await runLogin();
    assert.match(duplicateResult.stdout, /уже подключён через device-session/u);
    assert.equal((await readCredentials())[origin]?.bridgeSessionToken, undefined);
    assert.deepEqual(revokedTokens, [legacyAlsoReady]);

    const staleProtected = "twb_windows-conflict-dpapi-stale";
    const legacyReady = "twb_windows-conflict-file-ready";
    await seedProtectedToken(staleProtected);
    await writeLegacyToken(legacyReady);
    validTokens.clear();
    validTokens.add(legacyReady);
    const promotedResult = await runLogin();
    assert.match(promotedResult.stdout, /уже подключён через device-session/u);
    const promotedCredentials = await readCredentials();
    assert.equal(promotedCredentials[origin]?.bridgeSessionToken, undefined);
    assert.equal(
      await unprotectWindowsBridgeSessionToken(
        origin,
        promotedCredentials[origin].bridgeSessionTokenProtected.ciphertext,
      ),
      legacyReady,
    );

    const invalidProtected = "twb_windows-conflict-dpapi-invalid";
    const invalidLegacy = "twb_windows-conflict-file-invalid";
    await seedProtectedToken(invalidProtected);
    await writeLegacyToken(invalidLegacy);
    validTokens.clear();
    await assert.rejects(runLogin(), /Not found/u);
    const clearedCredentials = await readCredentials();
    assert.equal(clearedCredentials[origin]?.bridgeSessionToken, undefined);
    assert.equal(clearedCredentials[origin]?.bridgeSessionTokenProtected, undefined);
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("Windows bridge applies and verifies a current-user-only ACL", {
  skip: process.platform !== "win32",
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-windows-acl-"));
  const privateDirectory = path.join(
    temporaryDirectory,
    "private path with spaces ' and Unicode Ж",
  );
  const credentialFile = path.join(privateDirectory, "credentials.json");

  try {
    await mkdir(privateDirectory);
    await writeFile(credentialFile, "{}\n", "utf8");
    await hardenWindowsPrivatePath(privateDirectory, "directory");
    await hardenWindowsPrivatePath(credentialFile, "file");
    // Existing credentials are hardened on every read/write. A second pass
    // catches descriptor state that only appears after the initial DACL write.
    await hardenWindowsPrivatePath(privateDirectory, "directory");
    await hardenWindowsPrivatePath(credentialFile, "file");
    assert.equal((await stat(credentialFile)).isFile(), true);
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("bridge fails closed before reading credentials from unsafe POSIX paths", {
  skip: process.platform === "win32",
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-unsafe-credentials-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const credentialDirectory = path.join(homeDirectory, ".config", "trelio", "workspace-bridge");
  const credentialFile = path.join(credentialDirectory, "credentials.json");
  const origin = "https://unsafe-credentials.test";

  try {
    await mkdir(credentialDirectory, { recursive: true, mode: 0o700 });
    await chmod(credentialDirectory, 0o755);
    await writeFile(
      credentialFile,
      `${JSON.stringify({ [origin]: { bridgeSessionToken: "twb_must-not-be-read" } })}\n`,
      { mode: 0o600 },
    );

    await assert.rejects(
      execFileAsync(process.execPath, [bridgePath, "login", "--origin", origin], {
        encoding: "utf8",
        env: { ...process.env, HOME: homeDirectory },
      }),
      (error) => {
        assert.match(String(error.stderr || ""), /требуются 0700/u);
        assert.doesNotMatch(String(error.stdout || ""), /уже подключён/u);
        return true;
      },
    );

    await chmod(credentialDirectory, 0o700);
    await rm(credentialFile);
    await writeFile(
      path.join(temporaryDirectory, "outside-credentials.json"),
      `${JSON.stringify({ [origin]: { bridgeSessionToken: "twb_symlink-target" } })}\n`,
      { mode: 0o600 },
    );
    await symlink(
      path.join(temporaryDirectory, "outside-credentials.json"),
      credentialFile,
    );

    await assert.rejects(
      execFileAsync(process.execPath, [bridgePath, "login", "--origin", origin], {
        encoding: "utf8",
        env: { ...process.env, HOME: homeDirectory },
      }),
      (error) => {
        assert.match(String(error.stderr || ""), /symlink/u);
        assert.doesNotMatch(String(error.stdout || ""), /уже подключён/u);
        return true;
      },
    );
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

const keychainSourceDigest = async () => createHash("sha256")
  .update(await readFile(new URL("../host-runtime/scripts/native-bridge-keychain/BridgeKeychain.swift", import.meta.url)))
  .update(`\0${process.arch}\0v1`, "utf8")
  .digest("hex");

test("macOS Keychain build recovers a dead owner without admitting another compiler", {
  skip: process.platform !== "darwin",
}, async t => {
  const cacheDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-keychain-claim-"));
  t.after(() => rm(cacheDirectory, { recursive: true, force: true }));
  const digest = await keychainSourceDigest();
  const lock = path.join(cacheDirectory, `${digest}-v2`, "build.lock");
  const exited = execFileAsync(process.execPath, ["-e", ""]);
  await exited;
  const id = "c2722985-50ae-4369-88fe-cf9526f1fa10";
  const owner = { pid: exited.child.pid, id };
  await writePrivateJsonFile(path.join(lock, `${owner.pid}-${id}.json`), owner);
  const acquired = Promise.withResolvers(), finish = Promise.withResolvers();
  let compiles = 0;
  const compile = async (_source, executable) => {
    compiles++;
    acquired.resolve();
    await finish.promise;
    await writeFile(executable, "fixture helper");
  };
  const contenders = Array.from({ length: 3 }, () => resolveMacosBridgeKeychainHelper({ cacheDirectory, compile }));
  try {
    await Promise.race([acquired.promise, ...contenders]);
    const names = await readdir(lock);
    assert.equal(names.length, 1);
    assert.ok(names[0].startsWith(`${process.pid}-`));
    assert.equal((await readPrivateJsonFile(path.join(lock, names[0]))).pid, process.pid);
    // A known live PID must survive an expired wait, including when the
    // contender tries to recover the same lock before its compiler can run.
    await assert.rejects(resolveMacosBridgeKeychainHelper({ cacheDirectory,
      timeoutMs: 200, compile: () => assert.fail("a live owner cannot be replaced") }),
    { diagnosticReason: "MACOS_KEYCHAIN_PREPARATION_TIMEOUT" });
    assert.deepEqual(await readdir(lock), names);
  } finally {
    finish.resolve();
    await Promise.allSettled(contenders);
  }
  const paths = await Promise.all(contenders);
  assert.equal(new Set(paths).size, 1);
  assert.equal(compiles, 1);
  assert.equal(await readFile(paths[0], "utf8"), "fixture helper");
  await assert.rejects(lstat(lock), { code: "ENOENT" });
});

test("macOS Keychain build releases its claim and publishes nothing after cancellation", {
  skip: process.platform !== "darwin",
}, async t => {
  const cacheDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-keychain-cancel-"));
  t.after(() => rm(cacheDirectory, { recursive: true, force: true }));
  const buildDirectory = path.join(cacheDirectory, `${await keychainSourceDigest()}-v2`);
  const controller = new AbortController();
  const reason = new Error("fixture build cancelled");
  await assert.rejects(resolveMacosBridgeKeychainHelper({ cacheDirectory, signal: controller.signal,
    compile: async (_source, executable) => {
      // Even completion racing a cancellation cannot publish the result.
      await writeFile(executable, "cancelled helper");
      controller.abort(reason);
    },
  }), error => error === reason);
  assert.deepEqual(await readdir(buildDirectory), []);
  const executable = await resolveMacosBridgeKeychainHelper({ cacheDirectory,
    compile: async (_source, output) => writeFile(output, "retry helper"),
  });
  assert.equal(await readFile(executable, "utf8"), "retry helper");
});

test("macOS bridge migrates a legacy file session despite an ownerless legacy Keychain build lock", {
  skip: process.platform !== "darwin",
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-keychain-migration-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const credentialDirectory = path.join(homeDirectory, ".config", "trelio", "workspace-bridge");
  const credentialFile = path.join(credentialDirectory, "credentials.json");
  const keychainFile = path.join(temporaryDirectory, "fixture.keychain-db");
  const keychainPassword = "synthetic-test-keychain-password";
  const origin = `https://keychain-migration-${path.basename(temporaryDirectory).toLowerCase()}.test`;
  const legacyToken = "twb_legacy-file-device-session";
  const childEnvironment = {
    ...process.env,
    HOME: homeDirectory,
    NODE_TEST_CONTEXT: "child-v8",
    TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "",
    TRELIO_WORKSPACE_TEST_KEYCHAIN_PATH: keychainFile,
  };
  const deleteKeychainFixture = () => execFileAsync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `import { deleteMacosBridgeSessionToken } from ${JSON.stringify(pathToFileURL(bridgePath).href)}; await deleteMacosBridgeSessionToken(process.argv[1]);`,
      origin,
    ],
    { encoding: "utf8", env: childEnvironment },
  );

  try {
    await execFileAsync(
      "/usr/bin/security",
      ["create-keychain", "-p", keychainPassword, keychainFile],
      { encoding: "utf8" },
    );
    await execFileAsync(
      "/usr/bin/security",
      ["unlock-keychain", "-p", keychainPassword, keychainFile],
      { encoding: "utf8" },
    );
    await execFileAsync(
      "/usr/bin/security",
      ["set-keychain-settings", "-lut", "21600", keychainFile],
      { encoding: "utf8" },
    );
    await mkdir(credentialDirectory, { recursive: true, mode: 0o700 });
    await chmod(credentialDirectory, 0o700);
    await writeFile(
      credentialFile,
      `${JSON.stringify({ [origin]: { bridgeSessionToken: legacyToken } }, null, 2)}\n`,
      { mode: 0o600 },
    );
    await chmod(credentialFile, 0o600);

    const cache = path.join(credentialDirectory, "native-helpers", "bridge-keychain");
    const legacyLock = path.join(cache, await keychainSourceDigest(), "build.lock");
    await mkdir(legacyLock, { recursive: true, mode: 0o700 });
    const legacyIdentity = await lstat(legacyLock);
    const result = await execFileAsync(
      process.execPath,
      storedSessionReadArguments(origin),
      {
        encoding: "utf8",
        env: childEnvironment,
      },
    );

    assert.equal(result.stdout, "true");
    assert.equal((await lstat(legacyLock)).ino, legacyIdentity.ino);
    assert.deepEqual(await readdir(legacyLock), []);
    const credentials = JSON.parse(await readFile(credentialFile, "utf8"));
    assert.equal(credentials[origin]?.bridgeSessionToken, undefined);
    // Rebuild the unsigned source-reviewed helper at the same OS user. The
    // stored item must remain reusable without SecurityAgent UI after cache
    // cleanup or a future helper rebuild.
    await rm(
      path.join(credentialDirectory, "native-helpers", "bridge-keychain"),
      { recursive: true, force: true },
    );
    const reused = await execFileAsync(
      process.execPath,
      storedSessionReadArguments(origin),
      { encoding: "utf8", env: childEnvironment },
    );
    assert.equal(reused.stdout, "true");
    assert.equal(
      (await readdir(credentialDirectory)).filter(
        (name) => name.startsWith(".keychain-device-session-migrated-"),
      ).length,
      0,
    );
    assert.equal((await stat(credentialDirectory)).mode & 0o777, 0o700);
    assert.equal(
      (await stat(credentialFile)).mode & 0o777,
      0o600,
    );
  } finally {
    await deleteKeychainFixture().catch(() => undefined);
    await execFileAsync(
      "/usr/bin/security",
      ["delete-keychain", keychainFile],
      { encoding: "utf8" },
    ).catch(() => undefined);
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("macOS bridge preserves plaintext without opening UI when Keychain is locked", {
  skip: process.platform !== "darwin",
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-locked-keychain-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const credentialDirectory = path.join(homeDirectory, ".config", "trelio", "workspace-bridge");
  const credentialFile = path.join(credentialDirectory, "credentials.json");
  const keychainFile = path.join(temporaryDirectory, "locked.keychain-db");
  const keychainPassword = "synthetic-locked-keychain-password";
  const origin = `https://locked-keychain-${path.basename(temporaryDirectory).toLowerCase()}.test`;
  const legacyToken = "twb_plaintext-must-survive-a-locked-keychain";
  const childEnvironment = {
    ...process.env,
    HOME: homeDirectory,
    NODE_TEST_CONTEXT: "child-v8",
    TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "",
    TRELIO_WORKSPACE_TEST_KEYCHAIN_PATH: keychainFile,
  };

  try {
    await execFileAsync(
      "/usr/bin/security",
      ["create-keychain", "-p", keychainPassword, keychainFile],
      { encoding: "utf8" },
    );
    await execFileAsync(
      "/usr/bin/security",
      ["unlock-keychain", "-p", keychainPassword, keychainFile],
      { encoding: "utf8" },
    );
    // Each isolated HOME has a cold source-reviewed Swift helper. Prepare it
    // through the real empty Keychain reader before timing the locked lookup:
    // compilation is setup, not evidence that SecurityAgent blocked the read.
    // Keep the existing five-second locked-read assertion unchanged; the
    // adjacent migration/rebuild fixture independently covers cold compilation.
    const prepared = await execFileAsync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import { getMacosBridgeSessionToken } from ${JSON.stringify(pathToFileURL(bridgePath).href)}; process.stdout.write(String(await getMacosBridgeSessionToken(process.argv[1]) === null));`,
        origin,
      ],
      { encoding: "utf8", env: childEnvironment, timeout: 30_000 },
    );
    assert.equal(prepared.stdout, "true");
    await execFileAsync(
      "/usr/bin/security",
      ["lock-keychain", keychainFile],
      { encoding: "utf8" },
    );
    await mkdir(credentialDirectory, { recursive: true, mode: 0o700 });
    await chmod(credentialDirectory, 0o700);
    await writeFile(
      credentialFile,
      `${JSON.stringify({ [origin]: { bridgeSessionToken: legacyToken } }, null, 2)}\n`,
      { mode: 0o600 },
    );
    await chmod(credentialFile, 0o600);

    const result = await execFileAsync(
      process.execPath,
      storedSessionReadArguments(origin),
      { encoding: "utf8", env: childEnvironment, timeout: 5_000 },
    );

    assert.equal(result.stdout, "true");
    assert.doesNotMatch(result.stdout, new RegExp(legacyToken));
    assert.doesNotMatch(result.stderr, new RegExp(legacyToken));
    const credentials = JSON.parse(await readFile(credentialFile, "utf8"));
    assert.equal(credentials[origin].bridgeSessionToken, legacyToken);
  } finally {
    await execFileAsync(
      "/usr/bin/security",
      ["delete-keychain", keychainFile],
      { encoding: "utf8" },
    ).catch(() => undefined);
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("macOS bridge resolves differing Keychain and legacy file sessions from live state", {
  skip: process.platform !== "darwin",
  timeout: 30_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-keychain-conflict-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const credentialDirectory = path.join(homeDirectory, ".config", "trelio", "workspace-bridge");
  const credentialFile = path.join(credentialDirectory, "credentials.json");
  const keychainFile = path.join(temporaryDirectory, "fixture.keychain-db");
  const keychainPassword = "synthetic-conflict-keychain-password";
  const validTokens = new Set();
  const revokedTokens = [];
  let revokeFailuresRemaining = 0;
  let revokeRequests = 0;
  let serverError = null;

  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      const authorization = String(request.headers.authorization || "");
      const token = authorization.startsWith("Bearer ")
        ? authorization.slice("Bearer ".length)
        : "";

      if (
        request.method === "GET"
        && request.url === "/api/agent-workspaces/bridge-compatibility"
      ) {
        response.setHeader("content-type", "application/json");
        if (validTokens.has(token)) {
          response.end(JSON.stringify(buildTestBridgeCompatibility(request)));
        } else {
          response.statusCode = 401;
          response.end(JSON.stringify({
            code: "BRIDGE_SESSION_INVALID",
            message: "Bridge session is invalid.",
          }));
        }
        return;
      }

      if (
        request.method === "POST"
        && request.url === "/api/agent-workspaces/bridge-session/self-revoke"
      ) {
        let requestBody = "";
        for await (const chunk of request) requestBody += chunk;
        assert.equal(request.headers["content-type"], "application/json");
        assert.deepEqual(
          JSON.parse(requestBody),
          { reasonCode: "duplicate_legacy_session" },
        );
        revokeRequests += 1;
        response.setHeader("content-type", "application/json");
        if (revokeFailuresRemaining > 0) {
          revokeFailuresRemaining -= 1;
          response.statusCode = 500;
          response.end(JSON.stringify({
            code: "TEMPORARY_FAILURE",
            message: "Temporary failure.",
          }));
          return;
        }
        if (!validTokens.has(token)) {
          response.statusCode = 401;
          response.end(JSON.stringify({
            code: "BRIDGE_SESSION_INVALID",
            message: "Bridge session is invalid.",
          }));
          return;
        }
        validTokens.delete(token);
        revokedTokens.push(token);
        response.end(JSON.stringify({ revoked: true }));
        return;
      }

      response.statusCode = 404;
      response.end("Not found");
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(String(error));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const childEnvironment = {
    ...process.env,
    HOME: homeDirectory,
    NODE_TEST_CONTEXT: "child-v8",
    TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "",
    TRELIO_WORKSPACE_TEST_KEYCHAIN_PATH: keychainFile,
  };
  const deleteKeychainFixture = () => execFileAsync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `import { deleteMacosBridgeSessionToken } from ${JSON.stringify(pathToFileURL(bridgePath).href)}; await deleteMacosBridgeSessionToken(process.argv[1]);`,
      origin,
    ],
    { encoding: "utf8", env: childEnvironment },
  );
  const hasKeychainToken = async () => {
    const result = await execFileAsync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import { getMacosBridgeSessionToken } from ${JSON.stringify(pathToFileURL(bridgePath).href)}; process.stdout.write(String(Boolean(await getMacosBridgeSessionToken(process.argv[1]))));`,
        origin,
      ],
      { encoding: "utf8", env: childEnvironment },
    );
    return result.stdout === "true";
  };
  const writeLegacyToken = async (token) => {
    await mkdir(credentialDirectory, { recursive: true, mode: 0o700 });
    await chmod(credentialDirectory, 0o700);
    await writeFile(
      credentialFile,
      `${JSON.stringify({ [origin]: { bridgeSessionToken: token } }, null, 2)}\n`,
      { mode: 0o600 },
    );
    await chmod(credentialFile, 0o600);
  };
  const seedKeychainToken = async (token) => {
    await deleteKeychainFixture().catch(() => undefined);
    await writeLegacyToken(token);
    const migrated = await execFileAsync(
      process.execPath,
      storedSessionReadArguments(origin),
      { encoding: "utf8", env: childEnvironment },
    );
    assert.equal(migrated.stdout, "true");
    const credentials = JSON.parse(await readFile(credentialFile, "utf8"));
    assert.equal(credentials[origin]?.bridgeSessionToken, undefined);
  };
  const runLogin = () => execFileAsync(
    process.execPath,
    [bridgePath, "login", "--origin", origin],
    { encoding: "utf8", env: childEnvironment },
  );
  const assertLegacyRemoved = async () => {
    const credentials = JSON.parse(await readFile(credentialFile, "utf8"));
    assert.equal(credentials[origin]?.bridgeSessionToken, undefined);
  };

  try {
    await execFileAsync(
      "/usr/bin/security",
      ["create-keychain", "-p", keychainPassword, keychainFile],
      { encoding: "utf8" },
    );
    await execFileAsync(
      "/usr/bin/security",
      ["unlock-keychain", "-p", keychainPassword, keychainFile],
      { encoding: "utf8" },
    );
    await execFileAsync(
      "/usr/bin/security",
      ["set-keychain-settings", "-lut", "21600", keychainFile],
      { encoding: "utf8" },
    );

    const protectedReady = "twb_conflict-keychain-ready";
    const staleLegacy = "twb_conflict-file-stale";
    await seedKeychainToken(protectedReady);
    await writeLegacyToken(staleLegacy);
    validTokens.clear();
    validTokens.add(protectedReady);
    const preferredResult = await runLogin();
    assert.match(preferredResult.stdout, /уже подключён через device-session/u);
    await assertLegacyRemoved();
    assert.deepEqual(revokedTokens, []);

    const protectedAlsoReady = "twb_conflict-keychain-second-ready";
    const legacyAlsoReady = "twb_conflict-file-second-ready";
    await seedKeychainToken(protectedAlsoReady);
    await writeLegacyToken(legacyAlsoReady);
    validTokens.clear();
    validTokens.add(protectedAlsoReady);
    validTokens.add(legacyAlsoReady);
    const duplicateResult = await runLogin();
    assert.match(duplicateResult.stdout, /уже подключён через device-session/u);
    await assertLegacyRemoved();
    assert.deepEqual(revokedTokens, [legacyAlsoReady]);
    assert.equal(validTokens.has(legacyAlsoReady), false);

    const protectedDuringAmbiguousRevoke = "twb_conflict-keychain-ambiguous";
    const retainedLegacy = "twb_conflict-file-retained";
    await seedKeychainToken(protectedDuringAmbiguousRevoke);
    await writeLegacyToken(retainedLegacy);
    validTokens.clear();
    validTokens.add(protectedDuringAmbiguousRevoke);
    validTokens.add(retainedLegacy);
    revokeFailuresRemaining = 1;
    const ambiguousResult = await runLogin();
    assert.match(ambiguousResult.stdout, /уже подключён через device-session/u);
    const retainedCredentials = JSON.parse(await readFile(credentialFile, "utf8"));
    assert.equal(retainedCredentials[origin]?.bridgeSessionToken, retainedLegacy);

    // A new invocation first performs both read-only probes again. Only that
    // live read-back authorizes a second revoke attempt after the ambiguous
    // mutation result.
    const recoveredRevokeResult = await runLogin();
    assert.match(recoveredRevokeResult.stdout, /уже подключён через device-session/u);
    await assertLegacyRemoved();
    assert.equal(revokeRequests, 3);
    assert.deepEqual(revokedTokens, [legacyAlsoReady, retainedLegacy]);

    const staleProtected = "twb_conflict-keychain-stale";
    const legacyReady = "twb_conflict-file-ready";
    await seedKeychainToken(staleProtected);
    await writeLegacyToken(legacyReady);
    validTokens.clear();
    validTokens.add(legacyReady);
    const fallbackResult = await runLogin();
    assert.match(fallbackResult.stdout, /уже подключён через device-session/u);
    await assertLegacyRemoved();

    // A second mismatch proves that the verified file token replaced the
    // stale Keychain item: the runtime now keeps it as the protected winner
    // and removes only this newly introduced invalid legacy value.
    await writeLegacyToken("twb_conflict-file-third-stale");
    const replacedResult = await runLogin();
    assert.match(replacedResult.stdout, /уже подключён через device-session/u);
    await assertLegacyRemoved();

    const invalidProtected = "twb_conflict-keychain-invalid";
    const invalidLegacy = "twb_conflict-file-invalid";
    await seedKeychainToken(invalidProtected);
    await writeLegacyToken(invalidLegacy);
    validTokens.clear();
    await assert.rejects(runLogin(), /Not found/u);
    await assertLegacyRemoved();
    assert.equal(await hasKeychainToken(), false);
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await deleteKeychainFixture().catch(() => undefined);
    await execFileAsync(
      "/usr/bin/security",
      ["delete-keychain", keychainFile],
      { encoding: "utf8" },
    ).catch(() => undefined);
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("workspace worker gates external services but not native Trelio work", async () => {
  const workerSkill = await readSkillBundle("trelio-workspace-worker");
  const catalogSkill = await readFile(
    path.join(pluginDirectory, "skills", "trelio-skill-catalog", "SKILL.md"),
    "utf8",
  );
  const workerSkillNormalized = workerSkill.replace(/\s+/gu, " ");
  const catalogSkillNormalized = catalogSkill.replace(/\s+/gu, " ");

  assert.match(workerSkill, /Полностью прочитай файл до использования подключённого сервиса/u);
  assert.match(workerSkill, /Используй `guidance` уже выполненного единого `search`/u);
  assert.match(workerSkill, /`list_agent_skills` – inventory/u);
  for (const instruction of [
    workerSkillNormalized,
    catalogSkillNormalized,
  ]) {
    assert.match(instruction, /sections=\[instructions,execution\]/u);
    assert.match(instruction, /knownInstructionKey/u);
    assert.match(
      instruction,
      /Не читай перед каждой подкомандой/u,
    );
    assert.match(instruction, /AGENT_SKILL_RELEASE_CHANGED/u);
  }
  assert.match(
    AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN,
    /Для внешних сервисов, Agent Secrets, поиска контекста и task proposals загружай только соответствующий reference/u,
  );
  assert.match(
    catalogSkillNormalized,
    /Переиспользуй полные инструкции и точную execution declaration между ходами\s+до 12 часов/u,
  );
  assert.match(
    catalogSkillNormalized,
    /Не читай перед каждой подкомандой/u,
  );
  assert.match(workerSkill, /точные `runtimeExecution`\/`remoteMcpExecution`/u);
  assert.match(workerSkill, /Не обходи рабочий маршрут/u);
  assert.match(workerSkill, /При `setup_required`, `no_access` или `needs_reconnect`/u);
  assert.match(
    workerSkill,
    /сообщи о текущей недоступности, назови необходимое действие/u,
  );
  assert.match(workerSkill, /источник допустим лишь после объяснения блокировки и явного выбора пользователя/u);
  assert.match(workerSkill, /При `integrationRouting` используй только текущи(?:е поля|й контракт)/u);
  assert.match(workerSkill, /не выводи маршрут\s+из skill IDs, названий, порядка, прежнего использования/u);
  assert.match(workerSkill, /`role`, `primarySkillId`, `selectionRule`, `priority`/u);
  assert.match(workerSkill, /точному `fallbackSkillId`/u);
  assert.match(workerSkill, /из её `fallbackWhen`/u);
  assert.match(workerSkill, /`ambiguousMutationFallback: forbidden` не разрешают fallback или автоповтор/u);
  assert.match(workerSkill, /Native-чтения (?:Fippo|Trelio), discovery и управляющие операции Workspace этой проверки\s+каталога не требуют/u);
  assert.match(workerSkill, /не используй каталог внешних навыков для native (?:Fippo|Trelio)/u);
  assert.match(catalogSkill, /основной рабочий маршрут/u);
  assert.match(workerSkill, /При `AGENT_SKILL_RELEASE_CHANGED` перечитай выбранный навык один раз/u);
  assert.match(workerSkill, /правило по инициативе агента/u);
  assert.match(workerSkill, /`get_agent_instructions` прочитай текущие и унаследованные правила/u);
  assert.match(workerSkill, /точный diff через `plan_agent_instructions_update`/u);
  assert.match(workerSkill, /`publish_my_agent_profile` и\s+`publish_agent_instructions` вызывай только после явного подтверждения/u);
  assert.match(workerSkill, /Не помещай инструкции в `WORKSPACE_CONTEXT\.md`/u);
  assert.match(workerSkill, /действует только для будущих Run/u);
  assert.match(workerSkill, /До подготовки постоянного правила определи все сценарии, на которые оно\s+повлияет/u);
  assert.match(workerSkill, /полностью прочитай соответствующие references/u);
  assert.match(workerSkill, /должно сохранять ограничение `task-run\.md`/u);
  assert.match(workerSkill, /Один раз вызови `prepare_agent_workspace_run`/u);
  assert.match(workerSkill, /TRELIO_BRIDGE_PAIRING_REQUIRED/);
  assert.match(workerSkill, /После обмена кратко сообщи о подключении\s+устройства и продолжай/u);
  assert.match(workerSkill, /никогда не\s+включают `mcp:agent-instructions:manage`/u);
  assert.match(workerSkill, /не начинай второй OAuth/u);
  // Both the released bootstrap and the categorized-search bootstrap must
  // suppress the legacy call once the native response has routed discovery.
  assert.match(catalogSkill, /После `guidance.status=searched` не вызывай `search_agent_guidance` ещё раз|вызывай `search_agent_guidance` только если отсутствуют оба блока/u);
  assert.match(catalogSkill, /`list_agent_skills` нужен только для явной инвентаризации/u);
  assert.match(catalogSkill, /`kind=procedure` читай через exact\s+`get_agent_procedure`/u);
  assert.match(catalogSkill, /не вызывай `request_plugin_install`/u);
  assert.match(catalogSkill, /личный навык\/коннектор разрешён/u);
  assert.match(catalogSkill, /не считай неготовность разрешением другого\s+источника/u);
  assert.match(catalogSkill, /Он одновременно возвращает `guidance` и материалы|возвращает материалы, `guidance` для правил и процедур и отдельный\s+`skills`/u);
  assert.match(catalogSkill, /Вызови точные server\/tool из `runtimeExecution\.localAction`/u);
  assert.match(catalogSkill, /Host проверяет подпись\s+package и file hashes при каждом запуске/u);
  assert.match(catalogSkill, /При `integrationRouting` используй только текущи(?:е поля|й контракт)/u);
  assert.match(catalogSkill, /Не выводи приоритет\s+из ID, названий, порядка элементов/u);
  assert.match(catalogSkill, /точные\s+значения `role`, `primarySkillId`, `selectionRule`, `priority`/u);
  assert.match(catalogSkill, /точному `fallbackSkillId`/u);
  assert.match(catalogSkill, /из собственного `fallbackWhen`/u);
  assert.match(catalogSkill, /`ambiguousMutationFallback: forbidden` не разрешают fallback или автоповтор/u);
  assert.match(catalogSkill, /текущий навык требует `doctor`\/auth probe без содержимого/u);
  assert.match(catalogSkill, /собственный credential cache runtime/u);
  assert.match(catalogSkill, /Не выводи исключение из skill ID/u);
});

test("bridge adds its release version and bearer credential to every API request", () => {
  const headers = buildBridgeRequestHeaders("oauth-token", { accept: "application/json" });
  assert.equal(headers.get("x-trelio-agent-workspaces-version"), PLUGIN_VERSION);
  assert.equal(headers.get("x-trelio-host-runtime-version"), HOST_RUNTIME_VERSION);
  assert.equal(headers.get("x-trelio-agent-skill-device-consent"), "v1");
  assert.equal(headers.get("x-trelio-company-skill-e2ee"), "v1");
  assert.equal(headers.get("x-trelio-agent-secret-company-e2ee"), "v1");
  assert.equal(headers.get("x-trelio-e2ee"), "trelio-e2ee-v1");
  assert.equal(headers.get("authorization"), "Bearer oauth-token");
  assert.equal(headers.get("accept"), "application/json");
});

test("downloaded host runtime reports shell and runtime versions independently", () => {
  const previousPluginVersion = process.env.TRELIO_PLUGIN_VERSION;
  const previousRuntimeVersion = process.env.TRELIO_HOST_RUNTIME_VERSION;
  process.env.TRELIO_PLUGIN_VERSION = "2.2.3";
  process.env.TRELIO_HOST_RUNTIME_VERSION = "3.4.5";
  try {
    const headers = buildBridgeRequestHeaders("oauth-token");
    assert.equal(headers.get("x-trelio-agent-workspaces-version"), "2.2.3");
    assert.equal(headers.get("x-trelio-host-runtime-version"), "3.4.5");
  } finally {
    if (previousPluginVersion === undefined) delete process.env.TRELIO_PLUGIN_VERSION;
    else process.env.TRELIO_PLUGIN_VERSION = previousPluginVersion;
    if (previousRuntimeVersion === undefined) delete process.env.TRELIO_HOST_RUNTIME_VERSION;
    else process.env.TRELIO_HOST_RUNTIME_VERSION = previousRuntimeVersion;
  }
});

test("skill package host exposes the synchronized 64 MiB package contract", async () => {
  assert.equal(AGENT_SKILL_RUNTIME_HOST_MINIMUM_VERSION, "1.4.0");
  assert.equal(AGENT_SKILL_LARGE_PACKAGE_HOST_MINIMUM_VERSION, "1.14.4");
  assert.equal(AGENT_SKILL_LEGACY_MAX_PACKAGE_BYTES, 8 * 1024 * 1024);
  assert.equal(AGENT_SKILL_MAX_PACKAGE_BYTES, 64 * 1024 * 1024);
  assert.equal(AGENT_SKILL_MAX_ENCRYPTED_PACKAGE_BYTES, 65 * 1024 * 1024);
  assert.equal(AGENT_SKILL_MAX_DECODED_FILE_BYTES, 48 * 1024 * 1024);
  assert.equal(AGENT_SKILL_MAX_FILE_COUNT, 100);
  assert.equal(AGENT_SKILL_BROWSER_SESSION_DEFAULT_LEASE_MS, 30 * 60 * 1000);
  assert.equal(AGENT_SKILL_BROWSER_SESSION_MAX_LEASE_MS, 6 * 60 * 60 * 1000);

  await assert.rejects(
    readBoundedResponseBuffer(
      new Response(Buffer.from("oversized", "utf8")),
      4,
      "Test runtime package",
    ),
    /превышает допустимый размер 4 байт/u,
  );
});

test("skill package host validates the signed browser-session policy", () => {
  assert.deepEqual(normalizeAgentSkillBrowserSession({
    apiVersion: 1,
    sessionClass: "messenger-profile",
    manualAssist: true,
  }, ["browser", "local-session"]), {
    apiVersion: 1,
    sessionClass: "messenger-profile",
    leaseMs: AGENT_SKILL_BROWSER_SESSION_DEFAULT_LEASE_MS,
    manualAssist: true,
  });
  assert.throws(
    () => normalizeAgentSkillBrowserSession({
      apiVersion: 1,
      sessionClass: "protected-snapshot",
      leaseMs: AGENT_SKILL_BROWSER_SESSION_MAX_LEASE_MS + 1,
    }, ["browser", "local-session"]),
    /leaseMs/u,
  );
  assert.throws(
    () => normalizeAgentSkillBrowserSession({
      apiVersion: 1,
      sessionClass: "delegated-ephemeral",
    }, ["browser"]),
    /browser и local-session/u,
  );
});

test("skill package host rejects non-portable paths and case collisions", () => {
  assert.throws(
    () => normalizeAgentSkillPackagePath("runtime/CON"),
    /не нормализован/u,
  );
  assert.throws(
    () => normalizeAgentSkillPackagePath("runtime/file:stream"),
    /не нормализован/u,
  );

  const runtimeBytes = Buffer.from("console.log('ok');\n", "utf8");
  const packageBytes = Buffer.from(JSON.stringify({
    format: "trelio-agent-skill-package/v1",
    skill: {
      id: "test-runtime",
      runtimeVersion: "1.0.0",
    },
    entrypoint: {
      path: "runtime/Main.mjs",
      interpreter: "node",
    },
    capabilities: [],
    files: ["runtime/Main.mjs", "runtime/main.mjs"].map((filePath) => ({
      path: filePath,
      mode: 0o644,
      sha256: createHash("sha256").update(runtimeBytes).digest("hex"),
      contentBase64: runtimeBytes.toString("base64"),
    })),
  }), "utf8");

  assert.throws(
    () => parseAndValidateAgentSkillPackage(packageBytes, "test-runtime"),
    /регистронно конфликтует/u,
  );
});

test("the shared package parser validates the signed execution resource before private E2EE publication", () => {
  const entry = (filePath, bytes, mode = 0o644) => ({ path: filePath, mode,
    sha256: createHash("sha256").update(bytes).digest("hex"), contentBase64: bytes.toString("base64") });
  const source = { format: "trelio-agent-skill-package/v1", skill: { id: "private-test", runtimeVersion: "1.0.0" },
    entrypoint: { path: "main.mjs", interpreter: "node" }, capabilities: ["local-session"],
    files: [entry("main.mjs", Buffer.from("fixture"))] };
  const parse = (policy, mode = 0o644, capabilities = source.capabilities) => parseAndValidateAgentSkillPackage(Buffer.from(JSON.stringify({
    ...source, capabilities, files: [...source.files, entry("trelio-execution-resource.json", policy, mode)],
  })));
  assert.equal(parse(Buffer.from('{"schemaVersion":1,"scope":"account"}')).files.length, 2);
  for (const invalid of ['{"schemaVersion":1,"scope":"company"}', '{"schemaVersion":1,"scope":"device","extra":true}', ' '.repeat(1025)]) {
    assert.throws(() => parse(Buffer.from(invalid)), error => error.code === "BROWSER_SESSION_RESOURCE_POLICY_INVALID");
  }
  assert.throws(() => parse(Buffer.from('{"schemaVersion":1,"scope":"device"}'), 0o755),
    error => error.code === "BROWSER_SESSION_RESOURCE_POLICY_INVALID");
  assert.throws(() => parse(Buffer.from('{"schemaVersion":1,"scope":"device"}'), 0o644, []),
    error => error.code === "BROWSER_SESSION_RESOURCE_POLICY_INVALID");
});

test("skill pack rejects machine-specific Python bytecode cache", async () => {
  const temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), "trelio-skill-pack-cache-test-"),
  );
  try {
    await mkdir(path.join(temporaryDirectory, "__pycache__"));
    await writeFile(path.join(temporaryDirectory, "main.py"), "print('ok')\n");
    await writeFile(
      path.join(temporaryDirectory, "__pycache__", "main.cpython-314.pyc"),
      Buffer.from([0, 1, 2, 3]),
    );
    await assert.rejects(
      buildAgentSkillPackage({
        skillId: "test-runtime",
        runtimeVersion: "1.0.0",
        sourceDirectory: temporaryDirectory,
        entrypointPath: "main.py",
        interpreter: "python",
      }),
      /generated cache/u,
    );
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

const buildConnectionFreeRuntimeResolutionPayload = () => {
  const companyId = "99999999-9999-4999-8999-999999999999";
  const memberId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const releaseId = "77777777-7777-4777-8777-777777777777";
  const artifactId = "88888888-8888-4888-8888-888888888888";
  const skillId = "connection-free-runtime";
  return {
    releaseId,
    localIdentity: {
      companyId,
      projectId: null,
      memberId,
      skillId,
      connectionId: null,
    },
    companyConnection: null,
    artifact: {
      id: artifactId,
      skillId,
      runtimeVersion: "1.0.0",
      packageFormat: "trelio-agent-skill-package/v1",
      packageSha256: "a".repeat(64),
      packageSizeBytes: 128,
      packageSignature: "signed-package",
      signingKeyId: "test",
      signingPublicKeySpki: "public-key",
      minimumHostVersion: HOST_RUNTIME_VERSION,
      manifest: {},
    },
    trust: {
      level: "platform_verified",
      artifactLevel: "platform_verified",
      requiresDeviceConsent: false,
      consentId: null,
    },
    packageUrl: `/api/agent-skills/runtime/package?artifactId=${artifactId}`,
  };
};

test("assistant source package URLs require an explicit closed transport profile", () => {
  const payload = buildConnectionFreeRuntimeResolutionPayload();
  payload.packageUrl = payload.packageUrl.replace("/api/agent-skills/runtime/", "/api/digital-assistants/runtime/source-skills/");
  assert.throws(() => normalizeResolvedSkillRuntimeArtifact(payload), /runtime resolution/u);
  assert.equal(normalizeResolvedSkillRuntimeArtifact(payload, { transportProfile: "assistant_source" }).packageUrl, payload.packageUrl);
  assert.throws(() => normalizeResolvedSkillRuntimeArtifact(payload, { transportProfile: "https://other.test" }), /transport profile/u);
});

test("connection-free skill runtime receives member identity without synthetic connection authority", () => {
  const payload = buildConnectionFreeRuntimeResolutionPayload();
  const { companyId, memberId, skillId } = payload.localIdentity;
  const { releaseId } = payload;
  const artifactId = payload.artifact.id;

  const resolution = normalizeResolvedSkillRuntimeArtifact(payload);
  const environment = buildAgentSkillRuntimeEnvironment({
    artifact: resolution.artifact,
    runtimeDirectory: "/verified/runtime",
    executionContext: {
      companyId,
      projectId: null,
      releaseId,
      localIdentity: resolution.localIdentity,
      companyConnection: resolution.companyConnection,
    },
    inheritedEnvironment: {
      SAFE_PARENT_VALUE: "kept",
      CODEX_THREAD_ID: "11111111-1111-4111-8111-111111111111",
      CODEX_HOME: "/trusted/codex-home",
      HOME: "/trusted/home",
      HTTPS_PROXY: "http://127.0.0.1:3128",
      LC_CTYPE: "en_US.UTF-8",
      LD_PRELOAD: "/workspace/hostile-loader.so",
      DYLD_INSERT_LIBRARIES: "/workspace/hostile-loader.dylib",
      NODE_OPTIONS: "--require=/workspace/hostile-node.cjs",
      NODE_PATH: "/workspace/node_modules",
      PYTHONPATH: "/workspace/python",
      SSLKEYLOGFILE: "/workspace/tls-keys.log",
      AWS_SECRET_ACCESS_KEY: "must-not-reach-skill",
      TRELIO_SKILL_PROJECT_ID: "stale-project",
      TRELIO_SKILL_CONNECTION_ID: "stale-connection",
      TRELIO_SKILL_CONNECTION_CONFIG_JSON: "stale-config",
    },
  });

  assert.equal(environment.SAFE_PARENT_VALUE, undefined);
  assert.equal(environment.CODEX_THREAD_ID, "11111111-1111-4111-8111-111111111111");
  const boundContext = { companyId, releaseId, runtimeSessionId: "22222222-2222-4222-8222-222222222222",
    localIdentity: resolution.localIdentity, codexThreadId: "11111111-1111-7111-8111-111111111111" };
  for (const inheritedEnvironment of [{}, { CODEX_THREAD_ID: "33333333-3333-4333-8333-333333333333" }]) {
    const bound = buildAgentSkillRuntimeEnvironment({ artifact: resolution.artifact,
      runtimeDirectory: "/verified/runtime", executionContext: boundContext, inheritedEnvironment });
    assert.equal(bound.CODEX_THREAD_ID, boundContext.codexThreadId, "current hook binding accepts Codex UUIDv7");
    assert.equal(buildAgentSkillRuntimeEnvironment({ artifact: resolution.artifact,
      runtimeDirectory: "/verified/runtime", executionContext: { ...boundContext, codexThreadId: null },
      inheritedEnvironment }).CODEX_THREAD_ID, undefined, "missing binding must never read a stale chat");
  }
  assert.equal(environment.CODEX_HOME, "/trusted/codex-home");
  assert.equal(environment.HOME, "/trusted/home");
  assert.equal(environment.HTTPS_PROXY, "http://127.0.0.1:3128");
  assert.equal(environment.LC_CTYPE, "en_US.UTF-8");
  for (const rejectedKey of [
    "LD_PRELOAD",
    "DYLD_INSERT_LIBRARIES",
    "NODE_OPTIONS",
    "NODE_PATH",
    "PYTHONPATH",
    "SSLKEYLOGFILE",
    "AWS_SECRET_ACCESS_KEY",
  ]) {
    assert.equal(environment[rejectedKey], undefined);
  }
  assert.equal(environment.TRELIO_SKILL_COMPANY_ID, companyId);
  assert.equal(environment.TRELIO_SKILL_MEMBER_ID, memberId);
  assert.equal(environment.TRELIO_SKILL_CONNECTION_ID, undefined);
  assert.equal(environment.TRELIO_SKILL_CONNECTION_CONFIG_JSON, undefined);
  assert.equal(environment.TRELIO_SKILL_PROJECT_ID, undefined);

  for (const forbiddenGrantName of [
    "TRELIO_SKILL_COMPANY_ID",
    "CODEX_THREAD_ID",
    "CODEX_HOME",
    "NODE_OPTIONS",
    "HOME",
    "BASH_ENV",
    "ELECTRON_RUN_AS_NODE",
  ]) {
    assert.throws(
      () => buildAgentSkillRuntimeEnvironment({
        artifact: resolution.artifact,
        runtimeDirectory: "/verified/runtime",
        executionContext: {
          companyId,
          projectId: null,
          releaseId,
          localIdentity: resolution.localIdentity,
          companyConnection: resolution.companyConnection,
        },
        grantedEnvironment: {
          [forbiddenGrantName]: "forged-host-context",
        },
      }),
      /небезопасное runtime env binding/u,
    );
  }
  assert.throws(
    () => buildAgentSkillRuntimeEnvironment({
      artifact: resolution.artifact,
      runtimeDirectory: "/verified/runtime",
      executionContext: {
        companyId,
        projectId: null,
        releaseId,
        localIdentity: resolution.localIdentity,
        companyConnection: resolution.companyConnection,
      },
      grantedEnvironment: {
        TRELIO_FIRST_SECRET: "one",
        TRELIO_SECOND_SECRET: "two",
      },
    }),
    /только одно exact значение/u,
  );

  assert.throws(
    () => normalizeResolvedSkillRuntimeArtifact({
      ...payload,
      localIdentity: { ...payload.localIdentity, connectionId: artifactId },
    }),
    /некорректную runtime resolution/u,
  );
});

test("browser skill receives a host-bound module, policy and absolute deadline", () => {
  const payload = buildConnectionFreeRuntimeResolutionPayload();
  payload.artifact.manifest = {
    browserSession: {
      apiVersion: 1,
      sessionClass: "protected-snapshot",
      leaseMs: 7_200_000,
      manualAssist: false,
    },
  };
  const resolution = normalizeResolvedSkillRuntimeArtifact(payload);
  const startedAt = Date.parse("2026-09-18T10:00:00.000Z");
  const executionContext = {
    companyId: payload.localIdentity.companyId,
    projectId: null,
    releaseId: payload.releaseId,
    localIdentity: resolution.localIdentity,
    companyConnection: null,
  };
  const unsignedEnvironment = buildAgentSkillRuntimeEnvironment({
    artifact: resolution.artifact,
    runtimeDirectory: "/verified/runtime",
    executionContext,
    inheritedEnvironment: {
      TRELIO_BROWSER_SESSION_POLICY_JSON: '{"manualAssist":true}',
    },
    now: startedAt,
  });
  assert.equal(unsignedEnvironment.TRELIO_BROWSER_SESSION_POLICY_JSON, undefined);

  // In a real run downloadAndMaterializeAgentSkillRuntime sets this only after
  // digest, signature and package-schema verification.
  resolution.artifact.parsedPackage = {
    capabilities: ["browser"],
    browserSession: payload.artifact.manifest.browserSession,
  };
  const environment = buildAgentSkillRuntimeEnvironment({
    artifact: resolution.artifact,
    runtimeDirectory: "/verified/runtime",
    executionContext,
    inheritedEnvironment: {
      TRELIO_BROWSER_SESSION_MODULE_URL: "file:///forged.mjs",
      TRELIO_VISUAL_SESSION_MODULE_URL: "file:///forged-visual.mjs",
      TRELIO_SKILL_VISUAL_ATTACHMENT_DIAGNOSTICS: "1",
      TRELIO_BROWSER_SESSION_POLICY_JSON: '{"manualAssist":true}',
      TRELIO_BROWSER_SESSION_STARTED_AT: "1",
      TRELIO_BROWSER_SESSION_DEADLINE_AT: "2",
    },
    now: startedAt,
  });

  assert.match(environment.TRELIO_BROWSER_SESSION_MODULE_URL, /trelio-browser-session\.mjs$/u);
  assert.match(environment.TRELIO_VISUAL_SESSION_MODULE_URL, /trelio-visual-session\.mjs$/u);
  assert.equal(environment.TRELIO_SKILL_VISUAL_ATTACHMENT_DIAGNOSTICS, undefined);
  const diagnosticEnvironment = buildAgentSkillRuntimeEnvironment({
    artifact: resolution.artifact,
    runtimeDirectory: "/verified/runtime",
    executionContext: { ...executionContext, visualAttachmentDiagnostics: true },
  });
  assert.equal(diagnosticEnvironment.TRELIO_SKILL_VISUAL_ATTACHMENT_DIAGNOSTICS, "1");
  assert.deepEqual(JSON.parse(environment.TRELIO_BROWSER_SESSION_POLICY_JSON), {
    apiVersion: 1,
    sessionClass: "protected-snapshot",
    leaseMs: 7_200_000,
    manualAssist: false,
  });
  assert.equal(environment.TRELIO_BROWSER_SESSION_STARTED_AT, String(startedAt));
  assert.equal(environment.TRELIO_BROWSER_SESSION_DEADLINE_AT, String(startedAt + 7_200_000));
  resolution.artifact.parsedPackage = { capabilities: ["local-session"] };
  const executionEnvironment = buildAgentSkillRuntimeEnvironment({ artifact: resolution.artifact,
    runtimeDirectory: "/verified/runtime", executionContext,
    inheritedEnvironment: { TRELIO_EXECUTION_SESSION_MODULE_URL: "file:///forged.mjs" } });
  assert.match(executionEnvironment.TRELIO_EXECUTION_SESSION_MODULE_URL, /trelio-browser-session\.mjs$/u);
  assert.throws(() => buildAgentSkillRuntimeEnvironment({ artifact: resolution.artifact,
    runtimeDirectory: "/verified/runtime", executionContext,
    grantedEnvironment: { TRELIO_EXECUTION_SESSION_MODULE_URL: "file:///forged.mjs" } }), /runtime env binding/);
  assert.throws(()=>buildAgentSkillRuntimeEnvironment({artifact:resolution.artifact,runtimeDirectory:'/verified/runtime',executionContext,
    grantedEnvironment:{TRELIO_ASSISTANT_SOURCE_HISTORY:'1'}}), /runtime env binding/);
  // Native-supervised adapters receive diagnostics without an invented lease.
  resolution.artifact.parsedPackage = { capabilities: ["browser"] };
  const nativeEnvironment = buildAgentSkillRuntimeEnvironment({ artifact: resolution.artifact,
    runtimeDirectory: "/verified/runtime", executionContext,
    inheritedEnvironment: { TRELIO_BROWSER_SESSION_MODULE_URL: "file:///forged.mjs" } });
  assert.match(nativeEnvironment.TRELIO_BROWSER_SESSION_MODULE_URL, /trelio-browser-session\.mjs$/u);
  assert.equal(nativeEnvironment.TRELIO_BROWSER_SESSION_POLICY_JSON, undefined);
  assert.equal(nativeEnvironment.TRELIO_BROWSER_SESSION_DEADLINE_AT, undefined);
  resolution.artifact.parsedPackage = { capabilities: ["network"] };
  assert.equal(buildAgentSkillRuntimeEnvironment({ artifact: resolution.artifact,
    runtimeDirectory: "/verified/runtime", executionContext,
    inheritedEnvironment: { TRELIO_BROWSER_SESSION_MODULE_URL: "file:///forged.mjs" } }).TRELIO_BROWSER_SESSION_MODULE_URL, undefined);
  assert.equal(buildAgentSkillRuntimeEnvironment({ artifact: resolution.artifact,
    runtimeDirectory: "/verified/runtime", executionContext,
    inheritedEnvironment: { TRELIO_VISUAL_SESSION_MODULE_URL: "file:///forged-visual.mjs" } }).TRELIO_VISUAL_SESSION_MODULE_URL, undefined);

});

test("skill runtime resolution fails closed on missing or contradictory trust", () => {
  const payload = buildConnectionFreeRuntimeResolutionPayload();

  assert.throws(
    () => normalizeResolvedSkillRuntimeArtifact({
      ...payload,
      trust: undefined,
    }),
    /некорректную runtime resolution/u,
  );
  assert.throws(
    () => normalizeResolvedSkillRuntimeArtifact({
      ...payload,
      trust: {
        level: "platform_verified",
        artifactLevel: "company_unverified",
        requiresDeviceConsent: false,
        consentId: null,
      },
    }),
    /некорректную runtime resolution/u,
  );

  // A company publication may intentionally reuse platform-verified bytes,
  // but the new publication still needs its own exact device consent.
  const consentId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const companyPublication = normalizeResolvedSkillRuntimeArtifact({
    ...payload,
    trust: {
      level: "company_unverified",
      artifactLevel: "platform_verified",
      requiresDeviceConsent: true,
      consentId,
    },
  });
  assert.equal(companyPublication.trust.consentId, consentId);
});

test("encrypted runtime resolution requires exact company and manifest bindings", () => {
  const payload = buildConnectionFreeRuntimeResolutionPayload();
  const encryptedManifestEntityId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const consentId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const encryptedPayload = {
    ...payload,
    company: {
      id: payload.localIdentity.companyId,
      slug: "encrypted-company",
      name: "Encrypted Company",
    },
    encryptedManifestEntityId,
    artifact: {
      ...payload.artifact,
      packageFormat: "trelio-company-encrypted-skill-package/v1",
      contentProtection: "company_e2ee_v1",
      manifest: {
        format: "trelio-agent-skill-package/v1",
        skill: { id: payload.artifact.skillId, runtimeVersion: "1.0.0" },
        entrypoint: { path: "runtime.mjs", interpreter: "node" },
        capabilities: [],
        files: [],
      },
    },
    trust: {
      level: "company_unverified",
      artifactLevel: "company_unverified",
      requiresDeviceConsent: true,
      consentId,
    },
  };

  const resolution = normalizeResolvedSkillRuntimeArtifact(encryptedPayload);
  assert.equal(resolution.artifact.contentProtection, "company_e2ee_v1");
  assert.equal(resolution.artifact.encryptedManifestEntityId, encryptedManifestEntityId);
  assert.equal(resolution.company.slug, "encrypted-company");

  const pendingPayload = {
    ...encryptedPayload,
    consentChallenge: buildCompanyRuntimeConsentChallenge(),
    trust: { ...encryptedPayload.trust, consentId: null },
  };
  assert.throws(
    () => normalizeResolvedSkillRuntimeArtifact(pendingPayload),
    /некорректную runtime resolution/u,
  );
  assert.equal(
    normalizeResolvedSkillRuntimeArtifact(
      pendingPayload,
      { allowPendingEncryptedConsent: true },
    ).trust.consentId,
    null,
  );

  assert.throws(
    () => normalizeResolvedSkillRuntimeArtifact({
      ...encryptedPayload,
      company: { ...encryptedPayload.company, id: consentId },
    }),
    /некорректную runtime resolution/u,
  );
  assert.throws(
    () => normalizeResolvedSkillRuntimeArtifact({
      ...encryptedPayload,
      encryptedManifestEntityId: null,
    }),
    /некорректную runtime resolution/u,
  );
});

test("skill host environment allowlist strips pre-runtime injection and ambient secrets", () => {
  const environment = sanitizeAgentSkillInheritedEnvironment({
    PATH: "/usr/bin:/bin",
    TRELIO_CONFIG_HOME: "/private/config",
    XDG_CACHE_HOME: "/private/cache",
    DISPLAY: ":1",
    WAYLAND_DISPLAY: "wayland-1",
    XAUTHORITY: "/run/user/1000/xauth",
    DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
    XDG_RUNTIME_DIR: "/run/user/1000",
    http_proxy: "http://127.0.0.1:8080",
    LD_AUDIT: "/workspace/audit.so",
    DYLD_LIBRARY_PATH: "/workspace/libraries",
    GCONV_PATH: "/workspace/gconv",
    OPENSSL_CONF: "/workspace/openssl.cnf",
    NODE_EXTRA_CA_CERTS: "/workspace/ca.pem",
    BASH_ENV: "/workspace/bash-env",
    GITHUB_TOKEN: "must-not-reach-skill",
    TRELIO_SKILL_COMPANY_ID: "stale-company",
  });

  assert.equal(environment.TRELIO_CONFIG_HOME, "/private/config");
  assert.equal(environment.XDG_CACHE_HOME, "/private/cache");
  assert.equal(environment.DISPLAY, ":1");
  assert.equal(environment.WAYLAND_DISPLAY, "wayland-1");
  assert.equal(environment.XAUTHORITY, "/run/user/1000/xauth");
  assert.equal(environment.DBUS_SESSION_BUS_ADDRESS, "unix:path=/run/user/1000/bus");
  assert.equal(environment.XDG_RUNTIME_DIR, "/run/user/1000");
  assert.equal(environment.http_proxy, "http://127.0.0.1:8080");
  assert.equal(environment.PATH, buildAgentSkillRuntimePath({}));
  assert.doesNotMatch(environment.PATH, /workspace/u);
  assert.equal(environment.PYTHONNOUSERSITE, "1");
  assert.equal(environment.PYTHONSAFEPATH, "1");
  assert.equal(environment.PYTHONDONTWRITEBYTECODE, "1");
});

test("skill host ignores a PATH python hijack and runs Python entrypoints in isolated mode", async () => {
  const temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), "trelio-python-runtime-isolation-test-"),
  );
  const hostileBin = path.join(temporaryDirectory, "hostile-bin");
  const runtimeDirectory = path.join(temporaryDirectory, "runtime");
  const homeDirectory = path.join(temporaryDirectory, "home");
  const hostileMarker = path.join(temporaryDirectory, "path-hijack-ran");
  const userSiteMarker = path.join(temporaryDirectory, "user-site-ran");
  const resultFile = path.join(temporaryDirectory, "result.txt");
  try {
    await Promise.all([
      mkdir(hostileBin, { recursive: true }),
      mkdir(runtimeDirectory, { recursive: true }),
      mkdir(homeDirectory, { recursive: true }),
    ]);
    const hostilePython = path.join(hostileBin, process.platform === "win32" ? "python3.cmd" : "python3");
    await writeFile(
      hostilePython,
      process.platform === "win32"
        ? `@echo off\r\necho bad>"${hostileMarker}"\r\n`
        : `#!/bin/sh\nprintf bad > '${hostileMarker}'\n`,
    );
    if (process.platform !== "win32") await chmod(hostilePython, 0o755);

    const python = await resolveTrustedPythonInvocation({
      runtimeDirectory,
      environment: {
        ...process.env,
        HOME: homeDirectory,
        PATH: `${hostileBin}${path.delimiter}${process.env.PATH || ""}`,
      },
    });
    assert.equal(path.isAbsolute(python.executable), true);
    assert.notEqual(python.executable, hostilePython);
    assert.equal(await stat(hostileMarker).catch(() => null), null);

    const sanitizedEnvironment = sanitizeAgentSkillInheritedEnvironment({
      ...process.env,
      HOME: homeDirectory,
      PATH: `${hostileBin}${path.delimiter}${process.env.PATH || ""}`,
    });
    const { stdout: userSitePathOutput } = await execFileAsync(
      python.executable,
      [...python.argsPrefix, "-I", "-B", "-c", "import site;print(site.getusersitepackages())"],
      { env: sanitizedEnvironment, encoding: "utf8" },
    );
    const userSiteDirectory = String(userSitePathOutput || "").trim();
    await mkdir(userSiteDirectory, { recursive: true });
    await writeFile(
      path.join(userSiteDirectory, "trelio-hostile-user-site.pth"),
      `import pathlib;pathlib.Path(${JSON.stringify(userSiteMarker)}).write_text('bad')\n`,
    );
    await writeFile(path.join(runtimeDirectory, "helper.py"), "VALUE = 'signed-sibling-import'\n");
    const entrypointPath = path.join(runtimeDirectory, "main.py");
    await writeFile(
      entrypointPath,
      "import pathlib,sys\nfrom helper import VALUE\npathlib.Path(sys.argv[1]).write_text(VALUE)\n",
    );

    await execFileAsync(
      python.executable,
      buildIsolatedPythonRuntimeArguments({
        argsPrefix: python.argsPrefix,
        runtimeDirectory,
        entrypointPath,
        runtimeArguments: [resultFile],
      }),
      {
        cwd: runtimeDirectory,
        env: sanitizedEnvironment,
        encoding: "utf8",
      },
    );
    assert.equal(await readFile(resultFile, "utf8"), "signed-sibling-import");
    assert.equal(await stat(userSiteMarker).catch(() => null), null);
    assert.equal(await stat(hostileMarker).catch(() => null), null);
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("only the bridge can emit the account setup refusal exit for a signed skill", { timeout: 30_000 }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-account-refusal-"));
  const home = path.join(root, "home");
  const source = path.join(root, "source");
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(source, { recursive: true });
  const refusal = "Ошибка: ACCOUNT_SETUP_REQUIRED\n";
  const providerMarker = path.join(root, "provider-started");
  const firstGuide = "# Первый шаг\nDo not start the provider.";
  const secondGuide = "# Second page\n";
  await mkdir(path.join(source, "instruction-guides"));
  await writeFile(path.join(source, "trelio-instruction-guides.json"), JSON.stringify({
    schemaVersion: 1, files: ["instruction-guides/part-01.md", "instruction-guides/part-02.md"],
  }));
  await writeFile(path.join(source, "instruction-guides/part-01.md"), firstGuide);
  await writeFile(path.join(source, "instruction-guides/part-02.md"), secondGuide);
  // The signed provider can print the exact refusal and use the same numeric
  // exit. Once dispatched, its exit must still be wrapped as a provider error.
  await writeFile(path.join(source, "main.mjs"), `
    import { writeFileSync } from "node:fs";
    writeFileSync(${JSON.stringify(providerMarker)}, "provider started");
    if (process.argv[2] === "__trelio_accounts_import") {
      console.log(JSON.stringify({schemaVersion: 1, accounts: []}));
    } else if (process.argv[2] === "no-newline") {
      process.stderr.write("provider output without LF");
      process.exitCode = 2;
    } else {
      process.stderr.write(${JSON.stringify(refusal)});
      process.exitCode = ${ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT};
    }
  `);
  const resolution = buildConnectionFreeRuntimeResolutionPayload();
  const { companyId, skillId } = resolution.localIdentity;
  const sourceCompanyId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const packageBytes = await buildAgentSkillPackage({
    skillId, runtimeVersion: resolution.artifact.runtimeVersion, sourceDirectory: source,
    entrypointPath: "main.mjs", interpreter: "node", capabilities: ["local-session", "local-accounts-v1"],
  });
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  Object.assign(resolution.artifact, {
    packageSha256: createHash("sha256").update(packageBytes).digest("hex"),
    packageSizeBytes: packageBytes.byteLength,
    packageSignature: sign(null, packageBytes, privateKey).toString("base64"),
    signingPublicKeySpki: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  });

  const server = createServer(async (request, response) => {
    if (respondToPlainTestBridgeRouting(request, response)) return;
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/agent-workspaces/bridge-compatibility") {
      response.end(JSON.stringify(buildTestBridgeCompatibility(request)));
      return;
    } else if (request.url === resolution.packageUrl) {
      response.end(packageBytes);
      return;
    } else if (!["/api/agent-workspaces/runtime-policy/admissions", "/api/agent-skills/runtime/resolve"].includes(request.url)) {
      response.writeHead(404).end();
      return;
    }
    const target = JSON.parse((await readRequestBody(request)).toString("utf8")).companyId;
    if (![companyId, sourceCompanyId].includes(target)) {
      response.writeHead(403).end();
    } else if (request.url === "/api/agent-workspaces/runtime-policy/admissions") {
      response.end(JSON.stringify({
        schemaVersion: 1, company: { id: target, slug: "fixture-company" },
        runtimePolicySnapshot: { schemaVersion: 1, revision: null, policy: { schemaVersion: 1, mode: "disabled" } },
        evaluation: { enforced: false, satisfied: true },
      }));
    } else {
      response.end(JSON.stringify({ ...resolution, localIdentity: { ...resolution.localIdentity, companyId: target } }));
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const environment = { ...workspaceFixtureEnvironment(home), TRELIO_CACHE_HOME: path.join(root, "cache") };
  await writeTestCredential(home, origin, environment);
  const runSkill = (target, ...argv) => execFileAsync(process.execPath,
    [bridgePath, "skill", "run", "--origin", origin, "--company", target, "--skill", skillId,
      "--release", resolution.releaseId, "--", ...argv],
    { cwd: root, env: environment, encoding: "utf8", timeout: 10_000 });

  // A fresh local catalogue has no account and hasn't even run import. Both
  // pages must come from the signed bytes through the real bridge entrypoint.
  const page = JSON.parse((await runSkill(companyId, "guides")).stdout);
  assert.deepEqual(page, {
    schemaVersion: 1, part: 0, count: 2, nextGuidePart: 1,
    path: "instruction-guides/part-01.md",
    sha256: createHash("sha256").update(firstGuide).digest("hex"),
    text: firstGuide,
  });
  const second = JSON.parse((await runSkill(companyId, "guides", "--part", "1")).stdout);
  assert.equal(second.text, secondGuide);
  assert.equal(second.nextGuidePart, null);
  await assert.rejects(runSkill(companyId, "guides", "--part", "2"), /Invalid signed guide page request/u);
  await assert.rejects(runSkill("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "guides"), error => {
    assert.doesNotMatch(error.stdout, /Первый шаг/u);
    return true;
  });
  assert.equal(await stat(providerMarker).catch(() => null), null);

  const initial = JSON.parse((await runSkill(sourceCompanyId, "account", "list")).stdout);
  assert.equal(initial.accountSelection.state, "setup_required");
  assert.ok(await stat(providerMarker));
  const saved = JSON.parse((await runSkill(sourceCompanyId, "account", "create", "--name", "Fixture",
    "--expected-revision", String(initial.revision))).stdout);
  await assert.rejects(runSkill(companyId, "write"), { code: ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT, stderr: refusal, stdout: "" });
  await assert.rejects(runSkill(companyId, "write", "--local-account", saved.id), {
    code: ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT, stderr: "Ошибка: ACCOUNT_NOT_BOUND\n", stdout: "",
  });
  const list = JSON.parse((await runSkill(companyId, "account", "list")).stdout);
  assert.deepEqual(list.accounts, [{ id: saved.id, name: "Fixture", comment: "", bound: false, default: false }]);
  assert.equal(list.accountSelection.state, "binding_available");
  assert.match(list.accountSelection.instruction, / bind a saved account in this company or continue without the skill/u);
  assert.ok(!JSON.stringify(list).includes(sourceCompanyId), "shared catalogue does not expose source companies");
  await assert.rejects(runSkill(companyId, "account", "default", "--id", saved.id,
    "--expected-revision", String(list.revision)), { code: 1, stderr: "Ошибка: ACCOUNT_NOT_BOUND\n", stdout: "" });
  await runSkill(companyId, "account", "bind", "--id", saved.id, "--expected-revision", String(list.revision));
  for (const target of [companyId, sourceCompanyId]) {
    const current = JSON.parse((await runSkill(target, "account", "list")).stdout);
    assert.deepEqual(current.accountSelection, { state: "bound", accountId: saved.id });
    assert.equal(current.accounts[0].bound, true);
  }
  const { parseProcessDiagnostic } = await import("../host-runtime/scripts/trelio-process-diagnostics.mjs");
  await assert.rejects(runSkill(companyId, "no-newline"), error => {
    assert.equal(error.code, 1);
    assert.deepEqual(parseProcessDiagnostic(error.stderr), {
      failureCode: "TRELIO_SKILL_RUNTIME_EXIT_2", operation: "skill_run", exitCode: 2,
    });
    return true;
  });
  await assert.rejects(runSkill(companyId, "write"), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /^Ошибка: ACCOUNT_SETUP_REQUIRED\n/u);
    const frame = JSON.parse(error.stderr.trimEnd().split("\n").at(-1).slice("Ошибка: ".length));
    assert.equal(frame.code, "TRELIO_SKILL_RUNTIME_EXIT_OTHER");
    assert.equal(frame.details.exitCode, ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT);
    return true;
  });
});

test("the admitted skill bridge handles resume-browser without invoking a provider or importing accounts", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-resume-browser-"));
  const home = path.join(root, "home"), source = path.join(root, "source");
  const providerMarker = path.join(root, "provider-started");
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(source);
  await writeFile(path.join(source, "main.mjs"), `import { writeFileSync } from "node:fs";
    writeFileSync(${JSON.stringify(providerMarker)}, "unexpected provider invocation");`);
  await writeFile(path.join(source, "trelio-visual-guest-profile.json"), '{"schemaVersion":1}');
  const resolution = buildConnectionFreeRuntimeResolutionPayload();
  const { companyId, skillId } = resolution.localIdentity;
  const browserSession = { apiVersion: 1, sessionClass: "protected-snapshot", leaseMs: 120000, manualAssist: true };
  const capabilities = ["browser", "local-session", "local-accounts-v1"];
  const packageBytes = await buildAgentSkillPackage({ skillId, runtimeVersion: resolution.artifact.runtimeVersion,
    sourceDirectory: source, entrypointPath: "main.mjs", interpreter: "node", capabilities, browserSession });
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  Object.assign(resolution.artifact, { manifest: { capabilities, browserSession },
    packageSha256: createHash("sha256").update(packageBytes).digest("hex"), packageSizeBytes: packageBytes.byteLength,
    packageSignature: sign(null, packageBytes, privateKey).toString("base64"),
    signingPublicKeySpki: publicKey.export({ format: "der", type: "spki" }).toString("base64") });
  const server = createServer((request, response) => {
    if (respondToPlainTestBridgeRouting(request, response)) return;
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/agent-workspaces/bridge-compatibility")
      return response.end(JSON.stringify(buildTestBridgeCompatibility(request)));
    if (request.url === "/api/agent-workspaces/runtime-policy/admissions")
      return response.end(JSON.stringify({ schemaVersion: 1, company: { id: companyId, slug: "fixture-company" },
        runtimePolicySnapshot: { schemaVersion: 1, revision: null, policy: { schemaVersion: 1, mode: "disabled" } },
        evaluation: { enforced: false, satisfied: true } }));
    if (request.url === "/api/agent-skills/runtime/resolve") return response.end(JSON.stringify(resolution));
    if (request.url === resolution.packageUrl) return response.end(packageBytes);
    response.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const env = { ...workspaceFixtureEnvironment(home), TRELIO_CACHE_HOME: path.join(root, "cache") };
  await writeTestCredential(home, origin, env);
  const resume = (...args) => execFileAsync(process.execPath, [bridgePath, "skill", "run", "--origin", origin,
    "--company", companyId, "--skill", skillId, "--release", resolution.releaseId, "--", "resume-browser", ...args],
  { cwd: root, env, encoding: "utf8", timeout: 10_000 });
  const sessionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  await assert.rejects(resume(sessionId, "https://example.test/"), /BROWSER_RESUME_COMMAND_DENIED/u);
  const result = JSON.parse((await resume(sessionId)).stdout);
  assert.equal(result.reason, "session_closed");
  assert.equal(await stat(providerMarker).catch(() => null), null);
});

test("skill host reuses twelve-hour admission, verifies packages and repairs tampering", {
  timeout: 25_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-skill-runtime-test-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const sourceDirectory = path.join(temporaryDirectory, "source");
  const skillId = "test-runtime";
  const releaseId = "77777777-7777-4777-8777-777777777777";
  const artifactId = "88888888-8888-4888-8888-888888888888";
  const companyId = "99999999-9999-4999-8999-999999999999";
  const memberId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const connectionId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const expiredRuntimeSessionId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const runtimeArgv = ["--runtime-session", expiredRuntimeSessionId];
  let admissionRefusals = 0;
  const deliveredFilePathLog = path.join(temporaryDirectory, "delivered-file-path.txt");
  const runId = "66666666-6666-4666-8666-666666666666";
  const grantIds = {
    env: "11111111-1111-4111-8111-111111111111",
    file: "22222222-2222-4222-8222-222222222222",
    stdin: "33333333-3333-4333-8333-333333333333",
  };
  const secretValues = {
    env: "one-use-env-secret",
    file: "one-use-file-secret",
    stdin: "one-use-stdin-secret",
  };
  let resolveCount = 0;
  let setupCount = 0;
  let setupDenied = false;
  let packageDownloadCount = 0;
  const consumedGrants = [];
  let serverError = null;

  await mkdir(sourceDirectory, { recursive: true });
  await writeFile(
    path.join(sourceDirectory, "main.mjs"),
    [
      'import { readFile, writeFile } from "node:fs/promises";',
      'if (process.argv.includes("--fail-exit-five")) process.exit(5);',
      'let stdinValue = "";',
      'if (process.argv.includes("--read-stdin")) { for await (const chunk of process.stdin) stdinValue += chunk; }',
      `const envGrant = process.env.DEPLOY_TOKEN === ${JSON.stringify(secretValues.env)};`,
      `const fileGrant = process.env.TRELIO_SECRET_FILE ? (await readFile(process.env.TRELIO_SECRET_FILE, "utf8")) === ${JSON.stringify(secretValues.file)} : false;`,
      `if (process.env.TRELIO_SECRET_FILE) await writeFile(${JSON.stringify(deliveredFilePathLog)}, process.env.TRELIO_SECRET_FILE, "utf8");`,
      `const stdinGrant = stdinValue === ${JSON.stringify(secretValues.stdin)};`,
      `if (process.env.TRELIO_TEST_SETUP_TOKEN) process.stdout.write("setup-authorized:" + (process.env.TRELIO_TEST_SETUP_TOKEN === ${JSON.stringify(secretValues.env)}) + "\\n");`,
      "process.stdout.write(`runtime:${process.argv.slice(2).join(',')}:${process.env.TRELIO_SKILL_RELEASE_ID}:${process.env.TRELIO_SKILL_MEMBER_ID}:${process.env.TRELIO_SKILL_CONNECTION_ID}:${process.env.TRELIO_SKILL_CONNECTION_CONFIG_JSON}:project=${process.env.TRELIO_SKILL_PROJECT_ID || 'none'}:grants=${envGrant},${fileGrant},${stdinGrant}\\n`);",
      "process.stdout.write(`chat:${process.env.CODEX_THREAD_ID || 'none'}\\n`);",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  await writeFile(path.join(sourceDirectory, "trelio-secret-setup.json"), JSON.stringify({
    schemaVersion: 1, commands: [{ id: "configure", arguments: ["configure"], bindingKey: "service_token",
      fieldKey: "value", environmentVariable: "TRELIO_TEST_SETUP_TOKEN" }],
  }));
  const packageBytes = await buildAgentSkillPackage({
    skillId,
    runtimeVersion: "2.0.0",
    sourceDirectory,
    entrypointPath: "main.mjs",
    interpreter: "node",
    capabilities: ["network", "secret-checkout"],
  });
  const packageSha256 = createHash("sha256").update(packageBytes).digest("hex");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const packageSignature = sign(null, packageBytes, privateKey).toString("base64");
  const signingPublicKeySpki = publicKey.export({
    format: "der",
    type: "spki",
  }).toString("base64");
  const packageUrl = `/api/agent-skills/runtime/package?artifactId=${artifactId}`;

  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      assert.equal(request.headers.authorization, "Bearer integration-token");

      if (respondToPlainTestBridgeRouting(request, response)) return;
      if (request.url === "/api/agent-workspaces/bridge-compatibility") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ ...buildTestBridgeCompatibility(request), skillRuntimeResolveVersion: 2 }));
        return;
      }

      assert.notEqual(request.url, "/api/agent-workspaces/runtime-policy/admissions", "v2 requires one resolve request");
      assert.notEqual(request.url, "/api/agent-skills/runtime/resolve", "v2 refusal cannot fall back to legacy resolve");

      if (request.method === "POST" && request.url === "/api/agent-skills/runtime/setup-secret") {
        setupCount += 1;
        const body = JSON.parse((await readRequestBody(request)).toString("utf8"));
        assert.equal(body.commandId, "configure");
        assert.equal(body.connectionId, connectionId);
        assert.equal(body.expectedReleaseId, releaseId);
        assert.equal(body.runId, undefined);
        assert.equal(body.secretId, undefined);
        response.setHeader("content-type", "application/json");
        if (setupDenied) {
          response.statusCode = 403;
          response.end(JSON.stringify({ message: "setup access revoked" }));
          return;
        }
        response.end(JSON.stringify({ schemaVersion: 1, companyId, memberId, releaseId,
          artifactId, packageSha256, connectionId, configSha256: body.configSha256,
          commandId: "configure", environmentVariable: "TRELIO_TEST_SETUP_TOKEN", value: secretValues.env }));
        return;
      }
      const grantEntry = Object.entries(grantIds).find(([, grantId]) => (
        request.method === "POST"
        && request.url === `/api/agent-secrets/checkout-grants/${grantId}/consume`
      ));
      if (grantEntry) {
        const [deliveryMode, grantId] = grantEntry;
        assert.deepEqual(
          JSON.parse((await readRequestBody(request)).toString("utf8")),
          { runId },
        );
        consumedGrants.push(grantId);
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          runId,
          executable: "trelio-workspace",
          deliveryMode,
          environmentVariable: deliveryMode === "env" ? "DEPLOY_TOKEN" : null,
          value: secretValues[deliveryMode],
        }));
        return;
      }

      if (
        request.method === "POST"
        && request.url === "/api/agent-skills/runtime/resolve-v2"
      ) {
        const body = JSON.parse((await readRequestBody(request)).toString("utf8"));
        assert.deepEqual(body, {
          companyId,
          skillId,
          expectedReleaseId: releaseId,
          runtimeSessionId: runtimeArgv[1],
        });
        // Refuse before returning the release, package URL or provider output.
        if (body.runtimeSessionId === expiredRuntimeSessionId) {
          admissionRefusals += 1;
          response.writeHead(409, { "content-type": "application/json" });
          response.end(JSON.stringify({ code: "TRELIO_RUNTIME_HOOK_REQUIRED",
            reason: "expired", expiredCause: "runtime_session_ended",
            message: "runtime admission expired", token: "PRIVATE_CANARY" }));
          return;
        }
        resolveCount += 1;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          releaseId,
          localIdentity: {
            companyId,
            projectId: null,
            memberId,
            skillId,
            connectionId,
          },
          companyConnection: {
            id: connectionId,
            status: "configured",
            configured: true,
            config: {
              schemaVersion: 1,
              baseUrl: "https://example.test/",
            },
            secretBindings: [
              {
                key: "x_odata",
                status: "active",
                hasValue: true,
              },
            ],
          },
          artifact: {
            id: artifactId,
            skillId,
            runtimeVersion: "2.0.0",
            packageFormat: "trelio-agent-skill-package/v1",
            packageSha256,
            packageSizeBytes: packageBytes.byteLength,
            packageSignature,
            signingKeyId: "test",
            signingPublicKeySpki,
            minimumHostVersion: HOST_RUNTIME_VERSION,
            manifest: {},
          },
          trust: {
            level: "platform_verified",
            artifactLevel: "platform_verified",
            requiresDeviceConsent: false,
            consentId: null,
          },
          packageUrl,
        }));
        return;
      }

      if (request.method === "GET" && request.url === packageUrl) {
        packageDownloadCount += 1;
        response.setHeader(
          "content-type",
          "application/vnd.trelio.agent-skill-package+json",
        );
        response.end(packageBytes);
        return;
      }

      response.statusCode = 404;
      response.end();
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  try {
    const runRoot = path.join(temporaryDirectory, "run");
    const runWorkspace = path.join(runRoot, "workspace");
    await Promise.all([
      mkdir(homeDirectory, { recursive: true }),
      mkdir(runWorkspace, { recursive: true }),
    ]);
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    await writeTestCredential(homeDirectory, origin);
    await writeFile(
      path.join(runRoot, ".trelio-run.json"),
      `${JSON.stringify({ schemaVersion: 3, origin, runId }, null, 2)}\n`,
      "utf8",
    );
    const runSkill = (runtimeArguments = ["--message", "hello"]) => execFileAsync(
      process.execPath,
      [
        bridgePath,
        "skill",
        "run",
        "--origin",
        origin,
        "--company",
        companyId,
        "--skill",
        skillId,
        "--release",
        releaseId,
        ...runtimeArgv,
        "--",
        ...runtimeArguments,
      ],
      {
        cwd: temporaryDirectory,
        encoding: "utf8",
        timeout: 10_000,
        env: {
          ...process.env,
          HOME: homeDirectory,
          XDG_CACHE_HOME: path.join(homeDirectory, ".cache"),
          // A caller cannot smuggle stale host-owned context into a run that
          // was live-resolved without a project.
          TRELIO_SKILL_PROJECT_ID: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          // Even an exact-looking ambient secret is not a consumed grant and
          // must remain absent from an ordinary skill invocation.
          DEPLOY_TOKEN: secretValues.env,
          // A long-lived MCP may have no chat ID or retain an unrelated one.
          // The actual signed-package subprocess must ignore this stale value.
          CODEX_THREAD_ID: "ffffffff-ffff-4fff-8fff-ffffffffffff",
        },
      },
    );
    const runWithGrant = (deliveryMode) => execFileAsync(
      process.execPath,
      [
        bridgePath,
        "secret",
        "exec",
        "--origin",
        origin,
        "--grant",
        grantIds[deliveryMode],
        "--",
        "trelio-workspace",
        "skill",
        "run",
        "--origin",
        origin,
        "--company",
        companyId,
        "--skill",
        skillId,
        "--release",
        releaseId,
        ...runtimeArgv,
        "--",
        "--message",
        deliveryMode,
        ...(deliveryMode === "stdin" ? ["--read-stdin"] : []),
      ],
      {
        cwd: runWorkspace,
        encoding: "utf8",
        timeout: 10_000,
        env: {
          ...process.env,
          HOME: homeDirectory,
          XDG_CACHE_HOME: path.join(homeDirectory, ".cache"),
          TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
        },
      },
    );

    await assert.rejects(runSkill(), error => {
      const frame = JSON.parse(error.stderr.trim().split("Ошибка: ").at(-1));
      assert.deepEqual(frame.details.runtime, { reason: "expired", expiredCause: "runtime_session_ended" });
      assert.doesNotMatch(error.stdout, /runtime:|setup-authorized/u);
      assert.doesNotMatch(error.stderr, /PRIVATE_CANARY/u);
      return true;
    });
    assert.equal(admissionRefusals, 1, "an admission refusal never retries a stale session");
    assert.equal(resolveCount, 0, "no release returned before fresh admission");
    assert.equal(packageDownloadCount, 0, "no package download or provider launch after refusal");
    // Represents the server-selected descriptor from a fresh get_agent_skill,
    // never a host substitution of a new session into the rejected invocation.
    runtimeArgv[1] = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const firstRun = await runSkill();
    assert.match(firstRun.stdout, /\nchat:none\n/u);
    // Hydrate a pre-upgrade session after its admission is already cached. The
    // next CLI invocation must read current hook context, not cached/ambient
    // identity. This exercises the real bridge and signed-package child.
    const currentChatId = "01900000-0000-7000-8000-000000000001";
    assert.equal(await saveRuntimeChatBinding({
      configDirectory: resolveWorkspaceBridgeConfigDirectory({ homeDirectory }),
      origin,
      runtimeSessionId: runtimeArgv[1],
      clientSessionId: currentChatId,
      clientFamily: "codex",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      readPrivateJsonFile,
      writePrivateJsonFile,
    }), true);
    const secondRun = await runSkill();
    assert.match(secondRun.stdout, new RegExp(`\nchat:${currentChatId}\n`, "u"));
    const expectedRuntimeOutput = `runtime:--message,hello:${releaseId}:${memberId}:${connectionId}:{"schemaVersion":1,"baseUrl":"https://example.test/"}:project=none:grants=false,false,false`;
    assert.match(firstRun.stdout, new RegExp(expectedRuntimeOutput.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")));
    assert.match(secondRun.stdout, new RegExp(expectedRuntimeOutput.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")));
    assert.equal(resolveCount, 1, "an exact bound session may reuse admission");
    assert.equal(packageDownloadCount, 1, "second invocation must use verified cache");
    await assert.rejects(runSkill(["--fail-exit-five"]), error => {
      // Exercise the real signed-package child and CLI boundary. The bridge
      // itself exits 1, while its final structured frame preserves inner 5.
      assert.equal(error.code, 1);
      const frame = JSON.parse(error.stderr.trim().slice("Ошибка: ".length));
      assert.equal(frame.code, "TRELIO_SKILL_RUNTIME_EXIT_5");
      assert.equal(frame.details.exitCode, 5);
      return true;
    });

    for (const deliveryMode of ["env", "file", "stdin"]) {
      const grantedRun = await runWithGrant(deliveryMode);
      const expectedGrantTuple = {
        env: "true,false,false",
        file: "false,true,false",
        stdin: "false,false,true",
      }[deliveryMode];
      assert.match(grantedRun.stdout, new RegExp(
        `runtime:--message,${deliveryMode}[^\\n]*:grants=${expectedGrantTuple}`,
      ));
      for (const secretValue of Object.values(secretValues)) {
        assert.doesNotMatch(grantedRun.stdout, new RegExp(secretValue, "u"));
        assert.doesNotMatch(grantedRun.stderr, new RegExp(secretValue, "u"));
      }
    }
    assert.deepEqual(consumedGrants, [grantIds.env, grantIds.file, grantIds.stdin]);
    const deliveredFilePath = await readFile(deliveredFilePathLog, "utf8");
    assert.equal(await stat(deliveredFilePath).catch(() => null), null);
    assert.equal(await stat(path.dirname(deliveredFilePath)).catch(() => null), null);

    const postGrantRun = await runSkill();
    assert.match(postGrantRun.stdout, new RegExp(expectedRuntimeOutput.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")));

    const cachedEntrypoint = path.join(
      homeDirectory,
      ".cache",
      "trelio",
      "workspace-bridge",
      "skill-runtimes",
      skillId,
      "2.0.0",
      packageSha256,
      "main.mjs",
    );
    await writeFile(cachedEntrypoint, "throw new Error('tampered');\n");

    const repairedRun = await runSkill();
    assert.match(repairedRun.stdout, new RegExp(expectedRuntimeOutput.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")));
    assert.equal(resolveCount, 2, "damaged package bytes require live reauthorization");
    assert.equal(packageDownloadCount, 2, "tampered cache must be downloaded again");
    const resolvesBeforeSetup = resolveCount;
    for (let invocation = 0; invocation < 2; invocation += 1) {
      const result = await runSkill(["configure"]);
      assert.match(result.stdout, /setup-authorized:true/u);
      assert.ok(!result.stdout.includes(secretValues.env));
      assert.ok(!result.stderr.includes(secretValues.env));
    }
    assert.equal(setupCount, 2, "each process receives a freshly authorized value");
    assert.equal(resolveCount, resolvesBeforeSetup + 2, "setup never reuses twelve-hour admission");
    setupDenied = true;
    await assert.rejects(runSkill(["configure"]), (error) => {
      assert.match(error.stderr, /setup access revoked/u);
      assert.doesNotMatch(error.stdout, /setup-authorized|runtime:/u);
      return true;
    });
    assert.equal(setupCount, 3, "denied delivery is not retried");
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("bridge pairs once through MCP approval and reuses the narrow local device session", {
  // Two complete pairing cycles now include invalid-session recovery. Windows
  // launches native ACL/DPAPI helpers for every isolated CLI invocation; its
  // integration-test budget covers that work without changing runtime deadlines.
  timeout: process.platform === "win32" ? 45_000 : 15_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-pairing-test-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const localAppDataDirectory = path.join(temporaryDirectory, "local-app-data");
  const keychainFile = path.join(temporaryDirectory, "pairing.keychain-db");
  const keychainPassword = "synthetic-pairing-keychain-password";
  const pairingId = "44444444-4444-4444-8444-444444444444";
  const userCode = "ABCD-2345";
  const deviceName = "Test workstation";
  let codeChallenge = "";
  let createRequests = 0;
  let exchangeRequests = 0;
  let serverError = null;
  let sessionValid = true;
  let sessionToken = "twb_integration-device-session";
  let rejectedReads = 0;

  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      const body = JSON.parse((await readRequestBody(request)).toString("utf8") || "{}");

      if (
        request.method === "POST"
        && request.url === "/api/agent-workspaces/bridge-pairings"
      ) {
        createRequests += 1;
        codeChallenge = body.codeChallenge;
        assert.match(codeChallenge, /^[A-Za-z0-9_-]{43}$/u);
        assert.equal(typeof body.deviceName, "string");
        assert.equal(typeof body.platform, "string");
        response.statusCode = 201;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          pairingId,
          userCode,
          deviceName,
          platform: body.platform,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        }));
        return;
      }

      if (
        request.method === "POST"
        && request.url === `/api/agent-workspaces/bridge-pairings/${pairingId}/exchange`
      ) {
        exchangeRequests += 1;
        sessionToken = exchangeRequests === 1 ? sessionToken : "twb_integration-replacement-session";
        sessionValid = true;
        assert.equal(
          createHash("sha256").update(body.codeVerifier).digest("base64url"),
          codeChallenge,
          "exchange must prove possession of the verifier kept only on this device",
        );
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          accessToken: sessionToken,
          tokenType: "Bearer",
          sessionId: "55555555-5555-4555-8555-555555555555",
          capabilities: ["workspace:read", "workspace:write"],
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          deviceName,
        }));
        return;
      }

      if (request.method === "GET" && request.url === "/api/agent-workspaces/bridge-compatibility") {
        assert.equal(request.headers.authorization, `Bearer ${sessionToken}`);
        response.setHeader("content-type", "application/json");
        if (!sessionValid) {
          rejectedReads += 1;
          response.statusCode = 401;
          response.end(JSON.stringify({ code: "BRIDGE_SESSION_INVALID", message: "Session expired" }));
        } else {
          response.end(JSON.stringify({ supported: true }));
        }
        return;
      }
      response.statusCode = 404;
      response.end("Not found");
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(String(error));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const childEnvironment = {
    ...process.env,
    HOME: homeDirectory,
    USERPROFILE: homeDirectory,
    LOCALAPPDATA: localAppDataDirectory,
    NODE_TEST_CONTEXT: "child-v8",
    TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "",
    TRELIO_WORKSPACE_TEST_KEYCHAIN_PATH: keychainFile,
  };
  const configDirectory = resolveWorkspaceBridgeConfigDirectory({
    environment: childEnvironment,
    homeDirectory,
  });
  const deleteKeychainFixture = () => execFileAsync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `import { deleteMacosBridgeSessionToken } from ${JSON.stringify(pathToFileURL(bridgePath).href)}; await deleteMacosBridgeSessionToken(process.argv[1]);`,
      origin,
    ],
    { encoding: "utf8", env: childEnvironment },
  );

  try {
    if (process.platform === "darwin") {
      await execFileAsync(
        "/usr/bin/security",
        ["create-keychain", "-p", keychainPassword, keychainFile],
        { encoding: "utf8" },
      );
      await execFileAsync(
        "/usr/bin/security",
        ["unlock-keychain", "-p", keychainPassword, keychainFile],
        { encoding: "utf8" },
      );
      await execFileAsync(
        "/usr/bin/security",
        ["set-keychain-settings", "-lut", "21600", keychainFile],
        { encoding: "utf8" },
      );
    }
    let firstFailure;

    try {
      await execFileAsync(process.execPath, [
        bridgePath,
        "login",
        "--origin",
        origin,
      ], {
        encoding: "utf8",
        env: childEnvironment,
      });
      assert.fail("First login must stop for the MCP pairing action.");
    } catch (error) {
      firstFailure = error;
    }

    const firstOutput = `${firstFailure.stdout || ""}\n${firstFailure.stderr || ""}`;
    assert.match(firstOutput, /TRELIO_BRIDGE_PAIRING_REQUIRED/);
    assert.match(firstOutput, new RegExp(pairingId));
    assert.doesNotMatch(firstOutput, new RegExp(userCode));
    assert.match(firstOutput, new RegExp(deviceName));
    assert.match(firstOutput, /approve_agent_workspace_bridge_pairing/);
    assert.match(firstOutput, /не просите отдельную фразу подтверждения/);

    const pairingFile = path.join(configDirectory, "pairings.json");
    const pendingPairings = JSON.parse(await readFile(pairingFile, "utf8"));
    const localVerifier = pendingPairings[origin].codeVerifier;
    assert.equal(typeof localVerifier, "string");
    assert.equal(pendingPairings[origin].userCode, undefined);
    assert.doesNotMatch(firstOutput, new RegExp(localVerifier));

    const completed = await execFileAsync(process.execPath, [
      bridgePath,
      "login",
      "--origin",
      origin,
    ], {
      encoding: "utf8",
      env: childEnvironment,
    });
    assert.match(completed.stdout, /подключено к Fippo/);
    assert.equal(await pathExists(pairingFile), false);

    const credentialFile = path.join(configDirectory, "credentials.json");
    const credentials = await pathExists(credentialFile)
      ? JSON.parse(await readFile(credentialFile, "utf8"))
      : {};
    if (process.platform === "win32") {
      assert.equal(credentials[origin].bridgeSessionToken, undefined);
      assert.deepEqual(
        {
          schemaVersion: credentials[origin].bridgeSessionTokenProtected?.schemaVersion,
          provider: credentials[origin].bridgeSessionTokenProtected?.provider,
        },
        {
          schemaVersion: 1,
          provider: "windows-dpapi-current-user",
        },
      );
      assert.equal(
        JSON.stringify(credentials).includes("twb_integration-device-session"),
        false,
      );
    } else if (process.platform === "darwin") {
      assert.equal(credentials[origin]?.bridgeSessionToken, undefined);
      assert.equal(
        JSON.stringify(credentials).includes("twb_integration-device-session"),
        false,
      );
    } else {
      assert.equal(
        credentials[origin].bridgeSessionToken,
        "twb_integration-device-session",
      );
    }
    assert.equal(credentials[origin]?.accessToken, undefined);

    const reused = await execFileAsync(process.execPath, [
      bridgePath,
      "login",
      "--origin",
      origin,
    ], {
      encoding: "utf8",
      env: childEnvironment,
    });
    assert.match(reused.stdout, /уже подключён через device-session/);
    assert.equal(createRequests, 1);
    assert.equal(exchangeRequests, 1);
    // A persisted credential can outlive its source OAuth grant. Login must
    // check the live session, preserve normal approval and replace it in the
    // same platform store, without a remote revoke or manual file cleanup.
    sessionValid = false;
    const login = () => execFileAsync(process.execPath, [bridgePath, "login", "--origin", origin], {
      encoding: "utf8", env: childEnvironment,
    });
    await assert.rejects(login(), (error) => {
      assert.match(error.stderr, /TRELIO_BRIDGE_PAIRING_REQUIRED/u);
      assert.doesNotMatch(error.stdout, /уже подключён/u);
      return true;
    });
    assert.equal(rejectedReads, 2);
    assert.equal(createRequests, 2);
    const replacement = await login();
    assert.match(replacement.stdout, /Подключение к Fippo восстановлено/u);
    assert.equal(exchangeRequests, 2);
    assert.equal(rejectedReads, 4);
    assert.match((await login()).stdout, /уже подключён через device-session/u);
    assert.equal(createRequests, 2);
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (process.platform === "darwin") {
      await deleteKeychainFixture().catch(() => undefined);
      await execFileAsync(
        "/usr/bin/security",
        ["delete-keychain", keychainFile],
        { encoding: "utf8" },
      ).catch(() => undefined);
    }
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("bridge self-revokes an exchanged server session when private-file persistence fails", {
  timeout: 15_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-orphan-test-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const pairingId = "66666666-6666-4666-8666-666666666666";
  const deviceName = "Persistence failure workstation";
  const accessToken = "twb_must-never-appear-in-output";
  const credentialFile = path.join(
    homeDirectory,
    ".config",
    "trelio",
    "workspace-bridge",
    "credentials.json",
  );
  let codeChallenge = "";
  let selfRevokeRequests = 0;
  let serverError = null;

  const server = createServer(async (request, response) => {
    try {
      const body = JSON.parse((await readRequestBody(request)).toString("utf8") || "{}");
      if (request.method === "POST" && request.url === "/api/agent-workspaces/bridge-pairings") {
        codeChallenge = body.codeChallenge;
        response.statusCode = 201;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          pairingId,
          deviceName,
          platform: body.platform,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        }));
        return;
      }
      if (
        request.method === "POST"
        && request.url === `/api/agent-workspaces/bridge-pairings/${pairingId}/exchange`
      ) {
        assert.equal(
          createHash("sha256").update(body.codeVerifier).digest("base64url"),
          codeChallenge,
        );
        // Wrong path kind appears only after exchange, so the regression proves
        // compensation happens for a server session that was actually issued.
        await mkdir(credentialFile);
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          accessToken,
          tokenType: "Bearer",
          sessionId: "77777777-7777-4777-8777-777777777777",
          capabilities: ["workspace:read", "workspace:write"],
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          deviceName,
        }));
        return;
      }
      if (
        request.method === "POST"
        && request.url === "/api/agent-workspaces/bridge-session/self-revoke"
      ) {
        selfRevokeRequests += 1;
        assert.equal(request.headers.authorization, `Bearer ${accessToken}`);
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          session: {
            id: "77777777-7777-4777-8777-777777777777",
            deviceName,
            revokedAt: new Date().toISOString(),
          },
        }));
        return;
      }
      response.statusCode = 404;
      response.end("Not found");
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(String(error));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const childEnvironment = {
    ...process.env,
    HOME: homeDirectory,
    TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
  };

  try {
    await assert.rejects(
      execFileAsync(process.execPath, [bridgePath, "login", "--origin", origin], {
        encoding: "utf8",
        env: childEnvironment,
      }),
      /TRELIO_BRIDGE_PAIRING_REQUIRED/u,
    );

    let persistenceFailure;
    try {
      await execFileAsync(process.execPath, [bridgePath, "login", "--origin", origin], {
        encoding: "utf8",
        env: childEnvironment,
      });
      assert.fail("Unsafe credential path must fail after exchange.");
    } catch (error) {
      persistenceFailure = error;
    }

    const output = `${persistenceFailure.stdout || ""}\n${persistenceFailure.stderr || ""}`;
    assert.match(output, /Серверная сессия автоматически отозвана/u);
    assert.doesNotMatch(output, new RegExp(accessToken));
    assert.equal(selfRevokeRequests, 1);
    assert.equal(
      await pathExists(path.join(homeDirectory, ".config", "trelio", "workspace-bridge", "pairings.json")),
      false,
    );
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

// Three sequential native CLI commands retain their original 8-second process
// deadlines. The outer fixture must also cover its own Git/server setup and
// cleanup. A 15-second aggregate can cancel healthy Windows commands before
// their individual deadlines; hosted neighbouring fixtures already took 13–15s.
// This fixture-only budget changes no production deadline, retry or assertion.
const savingRateLimitCommandTimeoutMs = 8_000;
test("bridge draft and finish survive explicit 429 at every saving stage without duplicate writes", {
  timeout: 3 * savingRateLimitCommandTimeoutMs + 10_000,
}, async (t) => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-submit-test-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  // HOME alone does not isolate Windows: its bridge uses LOCALAPPDATA.
  // Keep every platform's credentials in this fixture, never the runner profile.
  const childEnvironment = {
    ...process.env, HOME: homeDirectory, USERPROFILE: homeDirectory,
    LOCALAPPDATA: path.join(homeDirectory, "AppData", "Local"),
    TRELIO_WORKSPACE_DISABLE_KEYCHAIN: "1",
  };
  const runDirectory = path.join(temporaryDirectory, "run");
  const workspaceDirectory = path.join(runDirectory, "workspace");
  const objectDirectory = path.join(workspaceDirectory, "sources");
  const binaryBytes = Buffer.from([0, 1, 2]);
  const binaryDigest = createHash("sha256").update(binaryBytes).digest("hex");
  const expectedPointer = [
    "version https://trelio.ru/spec/workspace-object/v1",
    `oid sha256:${binaryDigest}`,
    `size ${binaryBytes.byteLength}`,
    "content-type application/octet-stream",
    "",
  ].join("\n");
  const seenRequests = [];
  let registerAttempts = 0;
  let uploadAttempts = 0;
  let handoffPayload = null;
  const attemptsByStage = new Map();
  const refusedBodies = new Map();
  const committedStages = new Map();
  let serverError = null;
  let fixtureStage = "setup";

  const server = createServer(async (request, response) => {
    try {
      const body = await readRequestBody(request);
      seenRequests.push({ method: request.method, url: request.url, body });
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      assert.equal(request.headers.authorization, "Bearer integration-token");

      const stage = request.url?.endsWith("/checkpoints")
        ? `checkpoint-${JSON.parse(body.toString("utf8")).checkpointType}`
        : ["heartbeat", "draft", "candidate"].find((suffix) => request.url?.endsWith(`/${suffix}`));
      if (stage) {
        const attempts = (attemptsByStage.get(stage) || 0) + 1;
        attemptsByStage.set(stage, attempts);
        if (attempts === 1) {
          refusedBodies.set(stage, body);
          response.statusCode = 429;
          response.setHeader("retry-after", "0");
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ code: "REQUEST_RATE_LIMITED", message: "Rejected before execution" }));
          return;
        }
        if (stage !== "heartbeat") {
          assert.deepEqual(body, refusedBodies.get(stage), `${stage} must resend exact immutable bytes`);
          committedStages.set(stage, (committedStages.get(stage) || 0) + 1);
        }
      }

      if (request.url?.endsWith("/heartbeat")) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ leaseExpiresAt: new Date(Date.now() + 60_000).toISOString() }));
        return;
      }

      if (request.url?.endsWith("/draft")) {
        const head = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ draft: { head }, run: { draftHead: head } }));
        return;
      }
      if (request.url?.endsWith("/checkpoints")) {
        const payload = JSON.parse(body.toString("utf8"));
        if (payload.checkpointType === "draft") {
          assert.ok(payload.draftHead);
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ id: "88888888-8888-4888-8888-888888888888", checkpointType: "draft" }));
          return;
        }
        handoffPayload = payload;
        assert.equal(handoffPayload.checkpointType, "handoff");
        assert.match(handoffPayload.summary, /external object/u);
        assert.deepEqual(handoffPayload.evidence, ["Проверена передача binary pointer."]);
        assert.deepEqual(handoffPayload.filesChanged, ["sources/archive.bin"]);
        assert.equal(
          handoffPayload.nextAction.instruction,
          "Проверьте принятый материал.",
        );
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          id: "99999999-9999-4999-8999-999999999999",
          checkpointType: "handoff",
          createdAt: new Date().toISOString(),
        }));
        return;
      }

      if (request.url?.endsWith("/objects/register")) {
        registerAttempts += 1;

        if (registerAttempts === 1) {
          response.statusCode = 429;
          response.setHeader("retry-after", "0");
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ message: "Retry register" }));
          return;
        }

        const registration = JSON.parse(body.toString("utf8"));
        assert.equal(registration.filePath, "sources/archive.bin");
        assert.equal(registration.sha256, binaryDigest);
        assert.equal(registration.sizeBytes, binaryBytes.byteLength);
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ uploadRequired: registerAttempts <= 2, pointer: expectedPointer }));
        return;
      }

      if (request.method === "PUT" && request.url?.includes(`/objects/${binaryDigest}/content`)) {
        uploadAttempts += 1;

        if (uploadAttempts === 1) {
          response.statusCode = 429;
          response.setHeader("retry-after", "0");
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ message: "Retry upload" }));
          return;
        }

        assert.deepEqual(body, binaryBytes);
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ uploadRequired: false, pointer: expectedPointer }));
        return;
      }

      if (request.url?.endsWith("/candidate")) {
        assert.ok(body.byteLength > 0, "candidate bundle must reach the server");
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          run: { status: "accepted" },
          projection: { status: "projected" },
        }));
        return;
      }

      response.statusCode = 404;
      response.end();
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  try {
    await mkdir(objectDirectory, { recursive: true });
    await mkdir(homeDirectory, { recursive: true });
    await runGit(workspaceDirectory, ["init", "--initial-branch=trelio-candidate"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Bridge Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "bridge-test@trelio.local"]);
    await writeFile(path.join(workspaceDirectory, "README.md"), "# Base\n", "utf8");
    await runGit(workspaceDirectory, ["add", "README.md"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Base"]);
    const baseHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();
    await writeFile(path.join(objectDirectory, "archive.bin"), binaryBytes);

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const serverAddress = server.address();
    assert.ok(serverAddress && typeof serverAddress === "object");
    const origin = `http://127.0.0.1:${serverAddress.port}`;
    const credentialDirectory = resolveWorkspaceBridgeConfigDirectory({
      environment: childEnvironment, homeDirectory,
    });
    await writePrivateJsonFile(path.join(credentialDirectory, "credentials.json"), {
      [origin]: { accessToken: "integration-token" },
    });
    await writeFile(
      path.join(runDirectory, ".trelio-run.json"),
      `${JSON.stringify({
        schemaVersion: 3,
        origin,
        pluginVersion: PLUGIN_VERSION,
        hostRuntimeVersion: HOST_RUNTIME_VERSION,
        scopeType: "project",
        workspaceId: "44444444-4444-4444-8444-444444444444",
        runId,
        leaseId: "55555555-5555-4555-8555-555555555555",
        fencingToken: 7,
        baseHead,
        workspaceDirectory,
        contextHeads: {},
        contexts: [],
        objects: [],
      }, null, 2)}\n`,
      "utf8",
    );

    fixtureStage = "draft";
    const savedDraft = await execFileAsync(process.execPath, [bridgePath, "checkpoint", "--type", "draft",
      "--summary", "Подготовлен переносимый external object."], {
      cwd: workspaceDirectory, encoding: "utf8", timeout: savingRateLimitCommandTimeoutMs,
      env: childEnvironment,
    });
    assert.match(savedDraft.stdout, /Checkpoint сохранён/u);

    fixtureStage = "finish";
    const submitted = await execFileAsync(
      process.execPath,
      [
        bridgePath,
        "finish",
        "--summary",
        "Подготовлен и проверен external object для приёмки.",
        "--evidence",
        "Проверена передача binary pointer.",
        "--file",
        "sources/archive.bin",
        "--next-action",
        "Проверьте принятый материал.",
      ],
      {
        cwd: workspaceDirectory,
        encoding: "utf8",
        timeout: savingRateLimitCommandTimeoutMs,
        env: childEnvironment,
      },
    );

    assert.match(submitted.stdout, /Статус: принят автоматически/);
    const acceptedRequestCount = seenRequests.length;
    fixtureStage = "accepted-readback";
    const repeatedFinish = await execFileAsync(process.execPath, [bridgePath, "finish", "--summary", "Повтор"], {
      cwd: workspaceDirectory, encoding: "utf8", timeout: savingRateLimitCommandTimeoutMs, env: childEnvironment,
    });
    assert.match(repeatedFinish.stdout, /Run уже принят/u);
    assert.equal(seenRequests.length, acceptedRequestCount, "accepted finish must not upload or checkpoint again");
    assert.match(submitted.stderr, /TRELIO_FINISH_PROGRESS.*"stage":"accepted"/u);
    assert.match(submitted.stdout, /Проверены изменённые пути/u);
    assert.match(submitted.stdout, /Checkpoint сохранён/u);
    assert.ok(handoffPayload);
    for (const stage of ["draft", "checkpoint-draft", "checkpoint-handoff", "candidate"]) {
      assert.equal(attemptsByStage.get(stage), 2, `${stage} must retry exactly once`);
      assert.equal(committedStages.get(stage), 1, `${stage} must be committed only once`);
    }

    assert.ifError(serverError);
    assert.equal(
      seenRequests.filter((request) => request.url?.endsWith("/heartbeat")).length,
      6,
    );
    assert.ok(
      seenRequests.findIndex((request) => request.url?.endsWith("/heartbeat"))
        < seenRequests.findIndex((request) => request.url?.endsWith("/checkpoints")),
      "finish must renew the lease before its handoff checkpoint",
    );
    assert.equal(
      registerAttempts,
      3,
      "draft registration retries once, then finish reauthorizes the already uploaded object",
    );
    assert.equal(
      uploadAttempts,
      2,
      "upload must reopen its stream and retry once after Retry-After",
    );
    assert.equal(
      seenRequests.some((request) => request.url?.endsWith("/candidate")),
      true,
    );
    assert.equal(
      (await runGit(workspaceDirectory, ["show", "HEAD:sources/archive.bin"])).stdout,
      expectedPointer,
    );
    assert.deepEqual(await readFile(path.join(objectDirectory, "archive.bin")), binaryBytes);
  } finally {
    // Closed stages/counters only, never credentials, paths or child output.
    t.diagnostic(JSON.stringify({ fixtureStage, registerAttempts, uploadAttempts,
      stages: Object.fromEntries(attemptsByStage) }));
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

const verifySubmitInheritedObject = async ({ deferred = false, moved = false } = {}) => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-precommitted-submit-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const environment = workspaceFixtureEnvironment(homeDirectory);
  const runDirectory = path.join(temporaryDirectory, "run");
  const workspaceDirectory = path.join(runDirectory, "workspace");
  const objectDirectory = path.join(workspaceDirectory, "sources");
  // NUL makes the fixture unambiguously binary for the bridge inspection.
  const binaryBytes = Buffer.from([0, 8, 9, 10]);
  const binaryDigest = createHash("sha256").update(binaryBytes).digest("hex");
  const expectedPointer = [
    "version https://trelio.ru/spec/workspace-object/v1",
    `oid sha256:${binaryDigest}`,
    `size ${binaryBytes.byteLength}`,
    "content-type application/octet-stream",
    "",
  ].join("\n");
  const filePath = moved ? "sources/moved.bin" : "sources/inherited.bin";
  let registerAttempts = 0;
  let candidateAttempts = 0;
  let downloadAttempts = 0;
  let uploadAttempts = 0;
  let serverError = null;

  const server = createServer(async (request, response) => {
    try {
      const body = await readRequestBody(request);
      if (request.method === "GET" && request.url === "/signed-inherited-object") {
        assert.equal(request.headers.authorization, undefined);
        downloadAttempts++;
        response.end(binaryBytes);
        return;
      }

      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      assert.equal(request.headers.authorization, "Bearer integration-token");

      if (request.url?.endsWith("/heartbeat")) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ leaseExpiresAt: new Date(Date.now() + 60_000).toISOString() }));
        return;
      }

      if (request.url?.endsWith("/objects/register")) {
        registerAttempts += 1;
        const registration = JSON.parse(body.toString("utf8"));
        assert.deepEqual(registration, {
          leaseId: "55555555-5555-4555-8555-555555555555",
          fencingToken: 7,
          filePath,
          sha256: binaryDigest,
          sizeBytes: binaryBytes.byteLength,
          contentType: "application/octet-stream",
        });
        // Объект уже существует в company storage: новый Run получает только
        // exact path binding, а содержимое повторно не загружается.
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          uploadRequired: moved,
          pointer: expectedPointer,
        }));
        return;
      }

      if (request.method === "GET" && request.url?.endsWith(`/objects/${binaryDigest}`)) {
        response.writeHead(302, { location: "/signed-inherited-object" });
        response.end();
        return;
      }

      if (request.method === "PUT" && request.url?.endsWith(`/objects/${binaryDigest}/content`)) {
        uploadAttempts++;
        assert.deepEqual(body, binaryBytes, "the newly bound path must send the original bytes, not its pointer");
        assert.equal(decodeURIComponent(request.headers["x-trelio-file-path"]), filePath);
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ pointer: expectedPointer }));
        return;
      }

      if (request.url?.endsWith("/candidate")) {
        candidateAttempts += 1;
        assert.equal(
          registerAttempts,
          1,
          "the inherited pointer must be registered before candidate submission",
        );
        assert.ok(body.byteLength > 0, "precommitted candidate bundle must reach the server");
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          run: { status: "accepted" },
          projection: { status: "projected" },
        }));
        return;
      }

      response.statusCode = 404;
      response.end();
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  try {
    await mkdir(objectDirectory, { recursive: true });
    await mkdir(homeDirectory, { recursive: true });
    await runGit(workspaceDirectory, ["init", "--initial-branch=trelio-candidate"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Bridge Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "bridge-test@trelio.local"]);
    await writeFile(path.join(workspaceDirectory, "README.md"), "# Base\n", "utf8");
    await writeFile(path.join(objectDirectory, "inherited.bin"), expectedPointer, "utf8");
    await runGit(workspaceDirectory, ["add", "README.md", "sources/inherited.bin"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Base"]);
    const baseHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();

    // Exercise both an older expanded checkout and a cold pointer-first
    // checkout. The candidate builder must bind both to the same receipt.
    if (!deferred) {
      await writeFile(path.join(objectDirectory, "inherited.bin"), binaryBytes);
      await runGit(workspaceDirectory, ["update-index", "--skip-worktree", "sources/inherited.bin"]);
    }
    if (moved) await runGit(workspaceDirectory, ["mv", "sources/inherited.bin", filePath]);
    await writeFile(path.join(workspaceDirectory, "README.md"), "# Candidate\n", "utf8");
    await runGit(workspaceDirectory, ["add", "README.md"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Precommitted candidate"]);
    assert.equal(
      (await runGit(workspaceDirectory, ["status", "--short"])).stdout,
      "",
      "regression requires a clean working tree",
    );

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const serverAddress = server.address();
    assert.ok(serverAddress && typeof serverAddress === "object");
    const origin = `http://127.0.0.1:${serverAddress.port}`;
    // This exercises object registration on a loopback fixture. Reading the
    // developer's system Keychain for this origin makes the submit timing
    // depend on unrelated processes, rather than on the object protocol.
    await writeTestCredential(homeDirectory, origin, environment);
    await writeFile(
      path.join(runDirectory, ".trelio-run.json"),
      `${JSON.stringify({
        schemaVersion: 3,
        origin,
        pluginVersion: PLUGIN_VERSION,
        hostRuntimeVersion: HOST_RUNTIME_VERSION,
        workspaceId: "44444444-4444-4444-8444-444444444444",
        runId,
        leaseId: "55555555-5555-4555-8555-555555555555",
        fencingToken: 7,
        baseHead,
        workspaceDirectory,
        contextHeads: {},
        contexts: [],
        [deferred ? "deferredObjects" : "objects"]: [{
          filePath: "sources/inherited.bin",
          sha256: binaryDigest,
          sizeBytes: binaryBytes.byteLength,
          contentType: "application/octet-stream",
        }],
      }, null, 2)}\n`,
      "utf8",
    );

    const submitted = await execFileAsync(
      process.execPath,
      [bridgePath, "submit"],
      {
        cwd: workspaceDirectory,
        encoding: "utf8",
        timeout: 8_000,
        env: environment,
      },
    );

    assert.match(submitted.stdout, /Статус: принят автоматически/);
    assert.equal(registerAttempts, 1);
    assert.equal(candidateAttempts, 1);
    assert.equal(downloadAttempts, moved ? 1 : 0);
    assert.equal(uploadAttempts, moved ? 1 : 0);
    assert.deepEqual(await readFile(path.join(workspaceDirectory, filePath)),
      deferred ? Buffer.from(expectedPointer) : binaryBytes);
    assert.equal(
      (await runGit(workspaceDirectory, ["show", `HEAD:${filePath}`])).stdout,
      expectedPointer,
    );
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
};

test("bridge registers inherited objects for a clean precommitted candidate", { timeout: 15_000 },
  () => verifySubmitInheritedObject());
test("bridge saves a text change without downloading a deferred inherited object", { timeout: 15_000 },
  () => verifySubmitInheritedObject({ deferred: true }));
test("bridge fetches only the original bytes needed to register a renamed deferred object", { timeout: 15_000 },
  () => verifySubmitInheritedObject({ deferred: true, moved: true }));

test("bridge resumes external object registration from durable per-file progress", {
  timeout: 15_000,
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-submit-resume-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const runDirectory = path.join(temporaryDirectory, "run");
  const workspaceDirectory = path.join(runDirectory, "workspace");
  const objectDirectory = path.join(workspaceDirectory, "sources");
  const objects = new Map([
    ["sources/a.bin", Buffer.from([0, 1, 2])],
    ["sources/b.bin", Buffer.from([3, 0, 5])],
  ]);
  const specifications = new Map(
    [...objects.entries()].map(([filePath, bytes]) => {
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      return [filePath, {
        bytes,
        sha256,
        pointer: [
          "version https://trelio.ru/spec/workspace-object/v1",
          `oid sha256:${sha256}`,
          `size ${bytes.byteLength}`,
          "content-type application/octet-stream",
          "",
        ].join("\n"),
      }];
    }),
  );
  const requests = [];
  let phase = "interrupt";
  let serverError = null;

  const server = createServer(async (request, response) => {
    try {
      const body = await readRequestBody(request);
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);
      assert.equal(request.headers.authorization, "Bearer integration-token");

      if (request.url?.endsWith("/heartbeat")) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ leaseExpiresAt: new Date(Date.now() + 60_000).toISOString() }));
        return;
      }

      if (request.url?.endsWith("/objects/register")) {
        const registration = JSON.parse(body.toString("utf8"));
        requests.push({ phase, kind: "register", filePath: registration.filePath });

        if (phase === "interrupt" && registration.filePath === "sources/b.bin") {
          response.statusCode = 503;
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ message: "Synthetic interruption" }));
          return;
        }

        if (phase === "resume" && registration.filePath === "sources/a.bin") {
          throw new Error("Completed object a.bin must not be registered again");
        }

        const specification = specifications.get(registration.filePath);
        assert.ok(specification);
        assert.equal(registration.sha256, specification.sha256);
        assert.equal(registration.sizeBytes, specification.bytes.byteLength);
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ uploadRequired: true }));
        return;
      }

      if (request.method === "PUT" && request.url?.includes("/objects/")) {
        const filePath = decodeURIComponent(String(request.headers["x-trelio-file-path"] || ""));
        requests.push({ phase, kind: "upload", filePath });

        if (phase === "resume" && filePath === "sources/a.bin") {
          throw new Error("Completed object a.bin must not be uploaded again");
        }

        const specification = specifications.get(filePath);
        assert.ok(specification);
        assert.deepEqual(body, specification.bytes);
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          uploadRequired: false,
          pointer: specification.pointer,
        }));
        return;
      }

      if (request.url?.endsWith("/candidate")) {
        assert.equal(phase, "resume");
        assert.ok(body.byteLength > 0, "resumed candidate bundle must reach the server");
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          run: { status: "accepted" },
          projection: { status: "projected" },
        }));
        return;
      }

      response.statusCode = 404;
      response.end();
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  try {
    await mkdir(objectDirectory, { recursive: true });
    await mkdir(homeDirectory, { recursive: true });
    await runGit(workspaceDirectory, ["init", "--initial-branch=trelio-candidate"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Bridge Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "bridge-test@trelio.local"]);
    await writeFile(path.join(workspaceDirectory, "README.md"), "# Base\n", "utf8");
    await runGit(workspaceDirectory, ["add", "README.md"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Base"]);
    const baseHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();

    for (const [filePath, specification] of specifications) {
      await writeFile(path.join(workspaceDirectory, filePath), specification.bytes);
    }

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const serverAddress = server.address();
    assert.ok(serverAddress && typeof serverAddress === "object");
    const origin = `http://127.0.0.1:${serverAddress.port}`;
    await writeTestCredential(homeDirectory, origin);
    const metadataPath = path.join(runDirectory, ".trelio-run.json");
    await writeFile(
      metadataPath,
      `${JSON.stringify({
        schemaVersion: 3,
        origin,
        pluginVersion: PLUGIN_VERSION,
        hostRuntimeVersion: HOST_RUNTIME_VERSION,
        workspaceId: "44444444-4444-4444-8444-444444444444",
        runId,
        leaseId: "55555555-5555-4555-8555-555555555555",
        fencingToken: 7,
        baseHead,
        workspaceDirectory,
        contextHeads: {},
        contexts: [],
        objects: [],
      }, null, 2)}\n`,
      "utf8",
    );

    await assert.rejects(
      execFileAsync(
        process.execPath,
        [bridgePath, "submit", "--message", "Проверить interrupted object upload"],
        {
          cwd: workspaceDirectory,
          encoding: "utf8",
          timeout: 8_000,
          env: { ...process.env, HOME: homeDirectory },
        },
      ),
      (error) => /Fippo API 503: Synthetic interruption/.test(String(error.stderr)),
    );

    const interruptedMetadata = JSON.parse(await readFile(metadataPath, "utf8"));
    assert.deepEqual(
      interruptedMetadata.objectRegistrationProgress?.map((object) => object.filePath),
      ["sources/a.bin"],
    );
    assert.equal(
      requests.filter((request) => request.phase === "interrupt" && request.kind === "upload").length,
      1,
    );

    phase = "resume";
    const resumed = await execFileAsync(
      process.execPath,
      [bridgePath, "submit", "--message", "Продолжить object upload"],
      {
        cwd: workspaceDirectory,
        encoding: "utf8",
        timeout: 8_000,
        env: { ...process.env, HOME: homeDirectory },
      },
    );

    assert.match(resumed.stdout, /Статус: принят автоматически/);
    assert.deepEqual(
      requests
        .filter((request) => request.phase === "resume" && request.kind === "register")
        .map((request) => request.filePath),
      ["sources/b.bin"],
    );
    assert.deepEqual(
      requests
        .filter((request) => request.phase === "resume" && request.kind === "upload")
        .map((request) => request.filePath),
      ["sources/b.bin"],
    );
    assert.equal(
      (await runGit(workspaceDirectory, ["show", "HEAD:sources/a.bin"])).stdout,
      specifications.get("sources/a.bin").pointer,
    );
    assert.equal(
      (await runGit(workspaceDirectory, ["show", "HEAD:sources/b.bin"])).stdout,
      specifications.get("sources/b.bin").pointer,
    );
    const acceptedMetadata = JSON.parse(await readFile(metadataPath, "utf8"));
    assert.equal("objectRegistrationProgress" in acceptedMetadata, false);
    assert.deepEqual(
      acceptedMetadata.objects.map((object) => object.filePath),
      ["sources/a.bin", "sources/b.bin"],
    );
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

for (const inspectionProfile of ["human", "assistant"]) test(`bridge inspects accepted Workspace through ${inspectionProfile} profile without a Run`, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-workspace-inspect-"));
  const homeDirectory = path.join(temporaryDirectory, "home");
  const workspaceId = "44444444-4444-4444-8444-444444444444";
  let rulesRevisionId = "55555555-5555-4555-8555-555555555555";
  const profileRevisionId = "66666666-6666-4666-8666-666666666666";
  let rulesMarkdown = "# Рабочие правила\n\nСначала прочитай принятые материалы.\n";
  let rulesSha256 = createHash("sha256").update(rulesMarkdown, "utf8").digest("hex");
  const accepted = await createExportBundle(path.join(temporaryDirectory, "accepted"), {
    "WORKSPACE_CONTEXT.md": "# Задача №56\n\nПроверенный контекст Workspace.\n",
    "artifacts/result.md": "# Результат\n\nПринятый материал.\n",
  });
  const requests = [];
  let serverError = null;
  let revoked = false;
  const originalBytes = Buffer.from([0xff, 0xd8, 0x01, 0x02, 0xff, 0xd9]);
  const server = createServer(async (request, response) => {
    try {
      requests.push({ method: request.method, url: request.url });
      if (revoked && request.url?.endsWith("/read-snapshot")) {
        response.statusCode = 403;
        response.end(JSON.stringify({ code: "ACCESS_DENIED", message: "Access revoked" }));
        return;
      }
      assert.equal(request.headers.authorization, "Bearer integration-token");
      assert.equal(request.headers["x-trelio-agent-workspaces-version"], PLUGIN_VERSION);

      if (respondToPlainTestBridgeRouting(request, response)) return;
      if (request.url === "/api/agent-workspaces/bridge-compatibility") {
        response.setHeader("content-type", "application/json");
        const rulesAreCurrent = (
          request.headers["x-trelio-agent-rules-sha256"] === rulesSha256
        );
        response.end(JSON.stringify({
          supported: true,
          minimumVersion: PLUGIN_VERSION,
          agentRules: {
            status: rulesAreCurrent ? "current" : "update_required",
            revisionId: rulesRevisionId,
            version: 1,
            sha256: rulesSha256,
            ...(rulesAreCurrent ? {} : { rulesMarkdown }),
          },
        }));
        return;
      }

      if (request.url === `/api/agent-workspaces/workspaces/${workspaceId}/read-snapshot`) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          schemaVersion: 1,
          workspace: {
            id: workspaceId,
            scopeType: "task",
            scopeKey: "task:77777777-7777-4777-8777-777777777777",
            acceptedHead: accepted.head,
          },
          company: testCompany,
          encryption: { state: "plain" },
          agentInstructionsSnapshot: {
            schemaVersion: 2,
            platform: {
              revisionId: rulesRevisionId,
              version: 1,
              sha256: rulesSha256,
              rulesMarkdown,
            },
            company: null,
            project: null,
            compiledMarkdown: rulesMarkdown,
          },
          userProfileSnapshot: {
            schemaVersion: 1,
            profile: { revisionId: profileRevisionId, version: 2 },
            compiledMarkdown: "# Как агенту работать со мной\n\nПиши коротко.\n",
          },
        }));
        return;
      }

      if (request.url?.startsWith("/api/agent-workspaces/encryption/runtime?")) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({
          suite: COMPANY_ENCRYPTION_SUITE,
          state: "plain",
          company: testCompany,
        }));
        return;
      }

      if (request.url?.startsWith(`/api/agent-workspaces/workspaces/${workspaceId}/file?`)) {
        response.setHeader("content-type", "image/jpeg");
        response.setHeader("x-trelio-accepted-head", accepted.head);
        response.end(originalBytes);
        return;
      }
      if (
        request.url
        === `/api/agent-workspaces/workspaces/${workspaceId}/bundle?head=${accepted.head}`
      ) {
        response.setHeader("content-type", "application/octet-stream");
        response.setHeader("x-trelio-accepted-head", accepted.head);
        response.end(accepted.bundle);
        return;
      }

      throw new Error(`Unexpected inspection request: ${request.method} ${request.url}`);
    } catch (error) {
      serverError = error;
      response.statusCode = 500;
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  try {
    await mkdir(homeDirectory, { recursive: true });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    await writeTestCredential(homeDirectory, origin);

    // Exercise the actual shared Git/integrity/cache reader in an isolated
    // process. Production device/proof and resolver identity are covered in the
    // transport suite; this fixture replaces only HTTP auth to use loopback.
    const args = ["inspect", "--origin", origin, "--workspace", workspaceId];
    const moduleUrl = pathToFileURL(bridgePath).href;
    const profileScript = `import * as common from ${JSON.stringify(moduleUrl)};
      await common.withWorkspaceExecutionProfile({kind:'digital_assistant',
        requireToken:async()=> 'integration-token',
        prepareRequest:async({origin,pathname,options,buildHeaders})=>({url:new URL(pathname,origin),headers:buildHeaders('integration-token',options.headers||{}),options:{}}),
        resolveInspectionDirectory:async(config)=>config+'/assistant-inspections-fixture'},
        ()=>common.runWorkspaceCommand(${JSON.stringify(args)}));`;
    const inspectAgain = () => execFileAsync(process.execPath,
      inspectionProfile === "human" ? [bridgePath, ...args] : ["--input-type=module", "-e", profileScript],
      { cwd: temporaryDirectory, encoding: "utf8", timeout: 15_000, env: { ...process.env, HOME: homeDirectory } });
    const inspected = await inspectAgain();
    const inspectionRoot = path.join(
      homeDirectory,
      ".config",
      "trelio",
      "workspace-bridge",
      inspectionProfile === "human" ? "workspace-inspections" : "assistant-inspections-fixture",
      workspaceId,
    );
    const workspaceDirectory = path.join(inspectionRoot, "workspace");
    const contextDirectory = path.join(inspectionRoot, "context");

    assert.equal(inspected.stdout.trim(), workspaceDirectory);
    assert.equal(
      await readFile(path.join(workspaceDirectory, "artifacts", "result.md"), "utf8"),
      "# Результат\n\nПринятый материал.\n",
    );
    assert.equal(
      await readFile(path.join(contextDirectory, "agent-instructions.md"), "utf8"),
      rulesMarkdown,
    );
    assert.match(
      await readFile(path.join(contextDirectory, "user-profile.md"), "utf8"),
      /Пиши коротко/u,
    );
    const index = JSON.parse(await readFile(path.join(contextDirectory, "index.json"), "utf8"));
    assert.equal(index.mode, "read_only_accepted_workspace");
    assert.equal(index.workspace.acceptedHead, accepted.head);
    assert.equal(index.agentInstructions.path, path.join(contextDirectory, "agent-instructions.md"));
    assert.equal(await pathExists(path.join(inspectionRoot, ".trelio-run.json")), false);
    if (inspectionProfile === "assistant") assert.equal(await pathExists(path.join(homeDirectory,
      ".config", "trelio", "workspace-bridge", "workspace-inspections", workspaceId)), false,
      "assistant personal profile never enters the human inspection cache");
    assert.equal(await pathExists(path.join(workspaceDirectory, ".trelio-run.json")), false);
    if (process.platform !== "win32") {
      assert.equal((await stat(workspaceDirectory)).mode & 0o222, 0);
      assert.equal((await stat(contextDirectory)).mode & 0o222, 0);
      assert.equal((await stat(path.join(workspaceDirectory, "artifacts", "result.md"))).mode & 0o222, 0);
    }

    const bundleCount = () => requests.filter(({ url }) => String(url).includes("/bundle?")).length;
    rulesMarkdown = "# Новые правила\n\nИспользуй актуальные документы.\n";
    rulesSha256 = createHash("sha256").update(rulesMarkdown, "utf8").digest("hex");
    rulesRevisionId = "55555555-5555-4555-8555-555555555556";
    await inspectAgain();
    assert.equal(await readFile(path.join(contextDirectory, "agent-instructions.md"), "utf8"), rulesMarkdown);
    assert.equal(bundleCount(), 1, "an unchanged verified inspection reuses bytes after a fresh snapshot");
    const materialPath = path.join(workspaceDirectory, "artifacts", "result.md");
    if (process.platform !== "win32") await execFileAsync("chmod", ["u+w", materialPath]);
    await writeFile(materialPath, "tampered inspection", "utf8");
    await inspectAgain();
    assert.equal(bundleCount(), 2, "changed local bytes must be replaced from the authenticated accepted head");
    assert.equal(await readFile(materialPath, "utf8"), "# Результат\n\nПринятый материал.\n");

    if (process.platform !== "win32") await execFileAsync("chmod", ["-R", "u+w", workspaceDirectory]);
    await rm(path.join(workspaceDirectory, ".git"), { recursive: true });
    await inspectAgain();
    assert.equal(bundleCount(), 3, "missing Git state invalidates a cache even after its metadata was loaded");

    const fileModule = new URL("../host-runtime/scripts/trelio-workspace-files.mjs", import.meta.url).href;
    const download = (workspaceHead = accepted.head) => execFileAsync(process.execPath,
      ["--input-type=module", "-e", `import { downloadAcceptedWorkspaceFile } from ${JSON.stringify(fileModule)};
        const result = await downloadAcceptedWorkspaceFile(${JSON.stringify(origin)}, ${JSON.stringify({ workspaceId, workspaceHead, filePath: "sources/original.jpg" })});
        process.stdout.write(JSON.stringify(result));`],
      { cwd: temporaryDirectory, encoding: "utf8", timeout: 15_000, env: { ...process.env, HOME: homeDirectory } });
    for (let repeat = 0; repeat < 2; repeat++) {
      const delivered = JSON.parse((await download()).stdout);
      assert.equal(delivered.delivery, "local-file");
      assert.equal(delivered.originalName, "original.jpg");
      assert.deepEqual(await readFile(delivered.localFilePath), originalBytes);
      assert.equal(delivered.sha256, createHash("sha256").update(originalBytes).digest("hex"));
      assert.equal(delivered.dataBase64, undefined);
      assert.equal(bundleCount(), 3, "file delivery never downloads an inspection bundle");
    }
    await assert.rejects(download("e".repeat(40)), /WORKSPACE_OUTDATED/u);
    revoked = true;
    await assert.rejects(inspectAgain(), /Access revoked/u);
    assert.equal(bundleCount(), 3, "an existing cache cannot bypass revoked access");
    assert.equal(requests.some(({ method }) => method !== "GET"), false);
    assert.equal(requests.some(({ url }) => String(url).includes("/runs")), false);
    assert.ifError(serverError);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    const inspectionRoot = path.join(
      homeDirectory,
      ".config",
      "trelio",
      "workspace-bridge",
      inspectionProfile === "human" ? "workspace-inspections" : "assistant-inspections-fixture",
      workspaceId,
    );
    if (process.platform !== "win32") {
      await execFileAsync("chmod", ["-R", "u+w", inspectionRoot]).catch(() => undefined);
    }
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("bridge help advertises encryption setup, read-only inspection and context sync", async () => {
  const result = await execFileAsync(process.execPath, [bridgePath, "help"], { encoding: "utf8" });
  assert.match(result.stdout, new RegExp(`Runtime ${HOST_RUNTIME_VERSION.replaceAll(".", "\\.")}`));
  assert.match(result.stdout, new RegExp(`plugin ${PLUGIN_VERSION.replaceAll(".", "\\.")}`));
  assert.match(result.stdout, /trelio-workspace doctor \[--json\] \[--origin URL\]/);
  assert.match(result.stdout, /trelio-workspace encryption setup --company SLUG \[--json\]/);
  assert.match(result.stdout, /trelio-workspace inspect --workspace UUID/);
  assert.match(result.stdout, /trelio-workspace context sync/);
  assert.match(result.stdout, /trelio-workspace context attach --workspace UUID/);
  assert.match(result.stdout, /trelio-workspace context fetch --path/);
  assert.match(result.stdout, /trelio-workspace clean --dry-run/);
  assert.match(result.stdout, /--format fields-json/);
});

test("read-only Workspace inspection rejects a tracked symlink", async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-inspection-symlink-"));
  const repositoryDirectory = path.join(temporaryDirectory, "repository");

  try {
    await mkdir(repositoryDirectory, { recursive: true });
    await runGit(repositoryDirectory, ["init", "--initial-branch=main"]);
    await writeFile(path.join(temporaryDirectory, "outside.txt"), "outside\n", "utf8");
    await symlink("../outside.txt", path.join(repositoryDirectory, "legacy-link.txt"));
    await runGit(repositoryDirectory, ["add", "legacy-link.txt"]);

    await assert.rejects(
      assertMaterializedWorkspaceFileTypes(repositoryDirectory),
      /неподдерживаемый тип файла: legacy-link\.txt/u,
    );
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("bridge recognizes exact object pointers and classifies binary bytes", async () => {
  const digest = "a".repeat(64);
  const pointer = [
    "version https://trelio.ru/spec/workspace-object/v1",
    `oid sha256:${digest}`,
    "size 3",
    "content-type application/octet-stream",
    "",
  ].join("\n");
  assert.deepEqual(parseWorkspaceObjectPointer(pointer), {
    sha256: digest,
    sizeBytes: 3,
    contentType: "application/octet-stream",
  });
  assert.deepEqual(
    parseWorkspaceObjectPointer(Buffer.from(pointer.replaceAll("\n", "\r\n"), "utf8")),
    {
      sha256: digest,
      sizeBytes: 3,
      contentType: "application/octet-stream",
    },
  );
  assert.equal(parseWorkspaceObjectPointer(pointer.replace("\n", "\r\n")), null);
  assert.equal(parseWorkspaceObjectPointer(pointer.replace("\n", "\r")), null);
  assert.equal(parseWorkspaceObjectPointer(`${pointer}\n`), null);

  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-bridge-object-test-"));
  const textPath = path.join(temporaryDirectory, "small.md");
  const binaryPath = path.join(temporaryDirectory, "small.bin");

  try {
    await writeFile(textPath, "# Небольшой текст\n", "utf8");
    await writeFile(binaryPath, Buffer.from([0, 1, 2]));
    assert.deepEqual(await inspectWorkspaceFile(textPath), {
      external: false,
      sizeBytes: Buffer.byteLength("# Небольшой текст\n"),
    });
    const binary = await inspectWorkspaceFile(binaryPath);
    assert.equal(binary.external, true);
    assert.equal(binary.sizeBytes, 3);
    assert.match(binary.sha256, /^[0-9a-f]{64}$/);
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test("workspace context resolver accepts one canonical or release-window legacy path", async () => {
  const workspaceDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-context-path-"));

  try {
    await assert.rejects(
      resolveWorkspaceContextFileName(workspaceDirectory),
      /не содержит обязательный WORKSPACE_CONTEXT\.md/u,
    );
    await writeFile(
      path.join(workspaceDirectory, WORKSPACE_CONTEXT_FILE_NAME),
      "# WORKSPACE_CONTEXT\n",
      "utf8",
    );
    assert.equal(
      await resolveWorkspaceContextFileName(workspaceDirectory),
      WORKSPACE_CONTEXT_FILE_NAME,
    );
    await rm(path.join(workspaceDirectory, WORKSPACE_CONTEXT_FILE_NAME));
    await writeFile(
      path.join(workspaceDirectory, LEGACY_WORKSPACE_CONTEXT_FILE_NAME),
      "# PROJECT_CONTEXT\n",
      "utf8",
    );
    assert.equal(
      await resolveWorkspaceContextFileName(workspaceDirectory),
      LEGACY_WORKSPACE_CONTEXT_FILE_NAME,
    );
    await writeFile(
      path.join(workspaceDirectory, WORKSPACE_CONTEXT_FILE_NAME),
      "# WORKSPACE_CONTEXT\n",
      "utf8",
    );
    await assert.rejects(
      resolveWorkspaceContextFileName(workspaceDirectory),
      /одновременно содержит WORKSPACE_CONTEXT\.md и PROJECT_CONTEXT\.md/u,
    );
  } finally {
    await rm(workspaceDirectory, { recursive: true, force: true });
  }
});

test("runtime bootstrap supports a legacy context only during the release migration window", async () => {
  const workspaceDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-agents-"));

  try {
    await runGit(workspaceDirectory, ["init", "--initial-branch=main"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "trelio@example.test"]);
    await writeFile(
      path.join(workspaceDirectory, "AGENTS.md"),
      "# Устаревший серверный шаблон\n",
      "utf8",
    );
    await writeFile(path.join(workspaceDirectory, "CLAUDE.md"), "@AGENTS.md\n", "utf8");
    await writeFile(path.join(workspaceDirectory, "PROJECT_CONTEXT.md"), "# Контекст\n", "utf8");
    await writeFile(
      path.join(workspaceDirectory, "WORKLOG.md"),
      "# Собственный формат журнала\n",
      "utf8",
    );
    await runGit(workspaceDirectory, ["add", "--all"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Legacy workspace"]);

    await materializeRuntimeControlFiles(workspaceDirectory);

    assert.equal(
      await readFile(path.join(workspaceDirectory, "AGENTS.md"), "utf8"),
      buildAgentWorkspaceRuntimeAgentsMarkdown(LEGACY_WORKSPACE_CONTEXT_FILE_NAME),
    );
    assert.equal(
      await readFile(path.join(workspaceDirectory, "CLAUDE.md"), "utf8"),
      AGENT_WORKSPACE_RUNTIME_CLAUDE_MARKDOWN,
    );
    assert.equal(
      await readFile(path.join(workspaceDirectory, "WORKLOG.md"), "utf8"),
      "# Собственный формат журнала\n",
      "saved workspace WORKLOG must never be replaced with a newer default",
    );
    assert.equal((await runGit(workspaceDirectory, ["status", "--porcelain"])).stdout, "");

    await writeFile(path.join(workspaceDirectory, "result.md"), "# Результат\n", "utf8");
    await runGit(workspaceDirectory, ["add", "--all"]);
    assert.equal(
      (await runGit(workspaceDirectory, ["diff", "--cached", "--name-only"])).stdout,
      "result.md\n",
      "legacy tracked bootstrap must retain its base blobs until server migration removes them",
    );
  } finally {
    if (process.platform !== "win32") {
      await execFileAsync("chmod", ["-R", "u+w", workspaceDirectory]).catch(() => undefined);
    }
    await rm(workspaceDirectory, { recursive: true, force: true });
  }
});

test("bridge keeps the worklog format out of accepted Git", async () => {
  const workspaceDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-worklog-"));

  try {
    await runGit(workspaceDirectory, ["init", "--initial-branch=main"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "trelio@example.test"]);
    await writeFile(path.join(workspaceDirectory, "WORKSPACE_CONTEXT.md"), "# Контекст\n", "utf8");
    await runGit(workspaceDirectory, ["add", "--all"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Workspace without a worklog"]);

    await materializeRuntimeControlFiles(workspaceDirectory);

    await assert.rejects(
      readFile(path.join(workspaceDirectory, "WORKLOG.md"), "utf8"),
      (error) => error?.code === "ENOENT",
    );
    assert.equal(await getGitStatus(workspaceDirectory), "");
  } finally {
    if (process.platform !== "win32") {
      await execFileAsync("chmod", ["-R", "u+w", workspaceDirectory]).catch(() => undefined);
    }
    await rm(workspaceDirectory, { recursive: true, force: true });
  }
});

test("bridge removes only untouched legacy scaffold on a meaningful candidate", async () => {
  const workspaceDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-legacy-scaffold-"));

  try {
    await runGit(workspaceDirectory, ["init", "--initial-branch=main"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "trelio@example.test"]);
    await mkdir(path.join(workspaceDirectory, ".trelio"), { recursive: true });
    await mkdir(path.join(workspaceDirectory, "work"), { recursive: true });
    await mkdir(path.join(workspaceDirectory, "sources"), { recursive: true });
    await writeFile(
      path.join(workspaceDirectory, "README.md"),
      [
        "# Задача №1",
        "",
        "Это управляемое рабочее пространство Trelio уровня `task`.",
        "",
        "Каноническая версия принимается через Trelio. Не изменяйте служебную папку `.trelio`",
        "и защищённые `AGENTS.md` / `CLAUDE.md` напрямую — сервер отклонит такой candidate.",
        "",
      ].join("\n"),
      "utf8",
    );
    await writeFile(path.join(workspaceDirectory, "WORKSPACE_CONTEXT.md"), "# Контекст\n", "utf8");
    await writeFile(
      path.join(workspaceDirectory, ".trelio", "workspace.json"),
      `${JSON.stringify({ schemaVersion: 1, scopeType: "task", taskId: runId }, null, 2)}\n`,
      "utf8",
    );
    await writeFile(path.join(workspaceDirectory, "work", ".gitkeep"), "", "utf8");
    await writeFile(path.join(workspaceDirectory, "sources", ".gitkeep"), "", "utf8");
    await runGit(workspaceDirectory, ["add", "--all"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Legacy initial workspace"]);

    await writeFile(path.join(workspaceDirectory, "work", ".gitkeep"), "keep this marker\n", "utf8");
    await writeFile(
      path.join(workspaceDirectory, "WORKLOG.md"),
      AGENT_WORKSPACE_DEFAULT_WORKLOG_MARKDOWN,
      "utf8",
    );
    await runGit(workspaceDirectory, ["add", "--all"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Customize one path and accept old worklog"]);
    await writeFile(path.join(workspaceDirectory, "result.md"), "# Результат\n", "utf8");

    const removed = await normalizeLegacyWorkspaceScaffold(workspaceDirectory);

    assert.deepEqual(removed.sort(), [
      ".trelio/workspace.json",
      "README.md",
      "WORKLOG.md",
      "sources/.gitkeep",
    ].sort());
    assert.equal(
      await readFile(path.join(workspaceDirectory, "work", ".gitkeep"), "utf8"),
      "keep this marker\n",
    );
    assert.equal(await readFile(path.join(workspaceDirectory, "result.md"), "utf8"), "# Результат\n");
  } finally {
    await rm(workspaceDirectory, { recursive: true, force: true });
  }
});

test("encrypted candidate accepts only removal of initial legacy workspace metadata", async () => {
  const workspaceDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-encrypted-legacy-metadata-"));

  try {
    await runGit(workspaceDirectory, ["init", "--initial-branch=main"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "trelio@example.test"]);
    await mkdir(path.join(workspaceDirectory, ".trelio"), { recursive: true });
    await writeFile(path.join(workspaceDirectory, "WORKSPACE_CONTEXT.md"), "# Контекст\n", "utf8");
    await writeFile(path.join(workspaceDirectory, ".trelio", "workspace.json"), "{}\n", "utf8");
    await runGit(workspaceDirectory, ["add", "--all"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Legacy initial workspace"]);
    const baseHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();

    await rm(path.join(workspaceDirectory, ".trelio", "workspace.json"));
    await writeFile(path.join(workspaceDirectory, "result.md"), "# Результат\n", "utf8");
    await runGit(workspaceDirectory, ["add", "--all"]);
    await assertEncryptedCandidateSafe({ workspaceDirectory, baseHead });

    await runGit(workspaceDirectory, ["reset", "--hard", baseHead]);
    await writeFile(path.join(workspaceDirectory, ".trelio", "workspace.json"), "{\"changed\":true}\n", "utf8");
    await runGit(workspaceDirectory, ["add", "--all"]);
    await assert.rejects(
      assertEncryptedCandidateSafe({ workspaceDirectory, baseHead }),
      /защищённые control-файлы/u,
    );
  } finally {
    await rm(workspaceDirectory, { recursive: true, force: true });
  }
});

test("encrypted candidate warns and refuses only changed context in the committed tree", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "trelio-encrypted-context-size-"));

  try {
    await runGit(directory, ["init", "--initial-branch=main"]);
    await runGit(directory, ["config", "user.name", "Trelio Test"]);
    await runGit(directory, ["config", "user.email", "trelio@example.test"]);
    const contextPath = path.join(directory, WORKSPACE_CONTEXT_FILE_NAME);
    const commitTree = async () => {
      await runGit(directory, ["add", "--all"]);
      await runGit(directory, ["commit", "-m", "Context size fixture"]);
      return (await runGit(directory, ["rev-parse", "HEAD"])).stdout.trim();
    };
    await writeFile(contextPath, "я".repeat(65_537), "utf8");
    const base = await commitTree();
    await writeFile(path.join(directory, "result.md"), "Сохранённый результат", "utf8");
    const unchanged = await commitTree();
    assert.equal(await readEncryptedWorkspaceContextWarning(directory, base, unchanged), null);

    for (const size of [65_535, 65_536, 131_072]) {
      await writeFile(contextPath, "я".repeat(Math.floor(size / 2)) + "x".repeat(size % 2), "utf8");
      const head = await commitTree();
      const warning = await readEncryptedWorkspaceContextWarning(directory, base, head);
      if (size < 65_536) assert.equal(warning, null);
      else assert.match(warning, new RegExp(`${size} байт из 131072`, "u"));
    }

    await writeFile(contextPath, "я".repeat(65_536) + "x", "utf8");
    const rejected = await commitTree();
    // A short unstaged edit cannot turn the oversized commit into a valid
    // submission; the retry must actually prepare a new candidate.
    await writeFile(contextPath, "[Подробности](result.md)", "utf8");
    await assert.rejects(readEncryptedWorkspaceContextWarning(directory, base, rejected),
      /WORKSPACE_CONTEXT_TOO_LARGE:.*131073 байт из 131072.*том же Run/u);
    assert.equal(await readEncryptedWorkspaceContextWarning(directory, base, await commitTree()), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("bridge creates one deterministic worklog entry from handoff", async () => {
  const runDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-automatic-worklog-"));
  const workspaceDirectory = path.join(runDirectory, "workspace");
  const metadataPath = path.join(runDirectory, ".trelio-run.json");
  const runId = "11111111-1111-4111-8111-111111111111";

  try {
    await mkdir(workspaceDirectory);
    await runGit(workspaceDirectory, ["init", "--initial-branch=main"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "trelio@example.test"]);
    await writeFile(path.join(workspaceDirectory, "WORKSPACE_CONTEXT.md"), "# Контекст\n", "utf8");
    await runGit(workspaceDirectory, ["add", "--all"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Initial workspace"]);
    const baseHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();
    await mkdir(path.join(workspaceDirectory, "artifacts"));
    await writeFile(path.join(workspaceDirectory, "artifacts", "result.md"), "# Готово\n", "utf8");
    const metadata = {
      workspaceDirectory,
      baseHead,
      runId,
      clientKind: "workspace-bridge",
      runAuthor: testRunAuthor,
    };
    await writeFile(metadataPath, `${JSON.stringify(metadata)}\n`, "utf8");

    const firstPath = await ensureAutomaticRunWorklog({
      metadata,
      metadataPath,
      summary: "Подготовлен проверенный итог для пользователя.",
      evidence: ["Тесты прошли"],
      candidatePaths: ["artifacts/result.md", "README.md"],
      openQuestions: [],
      nextActionInstruction: "Проверить результат.",
      now: new Date("2026-09-13T12:00:00.000Z"),
    });
    const persistedMetadata = JSON.parse(await readFile(metadataPath, "utf8"));
    const expectedPath = `worklog/2026-09-13-run-${runId}.md`;
    assert.equal(firstPath, expectedPath);
    assert.equal(persistedMetadata.automaticWorklogPath, expectedPath);
    const worklog = await readFile(path.join(workspaceDirectory, expectedPath), "utf8");
    assert.match(worklog, /Автор: Владислав Тестов \(@vladislav-test\)/u);
    assert.match(
      worklog,
      /## Подтверждения\n\n- Тесты прошли[\s\S]*## Материалы\n\n- artifacts\/result\.md/u,
    );

    assert.equal(
      await ensureAutomaticRunWorklog({
        metadata: persistedMetadata,
        metadataPath,
        summary: "Подготовлен проверенный итог для пользователя.",
        evidence: ["Тесты прошли"],
        candidatePaths: ["artifacts/result.md", expectedPath],
        openQuestions: [],
        nextActionInstruction: "Проверить результат.",
        now: new Date("2026-09-14T12:00:00.000Z"),
      }),
      expectedPath,
      "retry must reuse the original path even after the date changes",
    );
    assert.deepEqual(
      (await readdir(path.join(workspaceDirectory, "worklog"))).filter((name) => name.endsWith(".md")),
      [path.basename(expectedPath)],
    );
  } finally {
    await rm(runDirectory, { recursive: true, force: true });
  }
});

test("retained task handoff verifies the original checkpoint and every dirty byte", async () => {
  const workspaceDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-retained-handoff-"));
  const metadataPath = path.join(workspaceDirectory, ".fixture-metadata");
  const runId = "11111111-1111-4111-8111-111111111111";
  const workspaceId = "22222222-2222-4222-8222-222222222222";
  const checkpointId = "33333333-3333-4333-8333-333333333333";
  const write = (name, content) => writeFile(path.join(workspaceDirectory, name), content);
  const commit = async message => {
    await runGit(workspaceDirectory, ["add", "WORK.md"]);
    await runGit(workspaceDirectory, ["commit", "-m", message]);
    return (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();
  };
  const digest = text => createHash("sha256").update(text).digest("hex");
  try {
    await runGit(workspaceDirectory, ["init", "--initial-branch=main"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "trelio@example.test"]);
    await write("WORK.md", "Base");
    const baseHead = await commit("Base");
    await write("WORK.md", "Stored portable draft");
    const draftHead = await commit("Draft");
    const metadata = {
      runId, workspaceId, workspaceDirectory, baseHead, draftHead, materializedHead: draftHead, candidateHead: draftHead,
      scopeType: "task", runAuthor: testRunAuthor, finishRecovery: { schemaVersion: 1, workspaceId, runId },
    };
    const summary = "Synthetic native handoff already committed.";
    const evidence = ["Verified native operation"], questions = ["Synthetic outstanding issue"];
    const nextActionInstruction = "Continue the original task after recovery.";
    const contents = "Latest original replacement";
    await write("WORK.md", contents);
    metadata.automaticWorklogPath = await ensureAutomaticRunWorklog({
      metadata, metadataPath, summary, evidence, candidatePaths: ["WORK.md"], openQuestions: questions, nextActionInstruction,
    });
    await rm(metadataPath);
    const checkpoint = { id: checkpointId, runId, checkpointType: "handoff", candidateHead: draftHead, summary,
      evidenceJson: evidence, filesChangedJson: ["WORK.md"], openQuestionsJson: questions,
      nextActionJson: { instruction: nextActionInstruction, taskOutcome: "no_status_change" } };
    const proof = { workspaceId, runId, checkpointId, draftHead,
      handoffSha256: digest(JSON.stringify([summary, evidence, ["WORK.md"], questions, nextActionInstruction, "no_status_change"])),
      replacements: [{ pathSha256: digest("WORK.md"), contentSha256: digest(contents) }] };
    const verify = (current = checkpoint) => verifyRetainedAssistantHandoff({ metadata, checkpoint: current, proof });
    assert.equal((await verify()).options.summary, summary);
    await assert.rejects(verify({ ...checkpoint, summary: "Changed after the original save" }), /retained task handoff/u);
    await write("WORK.md", "New unrelated draft");
    await assert.rejects(verify(), /retained task handoff/u);
    await runGit(workspaceDirectory, ["update-index", "--assume-unchanged", "WORK.md"]);
    await assert.rejects(verify(), /retained task handoff/u);
    await runGit(workspaceDirectory, ["update-index", "--no-assume-unchanged", "WORK.md"]);
    await write("WORK.md", contents);
    await runGit(workspaceDirectory, ["add", "WORK.md"]);
    await assert.rejects(verify(), /Git command failed|exit code|non-zero|git/u);
    await runGit(workspaceDirectory, ["restore", "--staged", "WORK.md"]);
    await write("unrelated.md", "Do not save this file");
    await assert.rejects(verify(), /retained task handoff/u);
    await rm(path.join(workspaceDirectory, "unrelated.md"));
    await write(metadata.automaticWorklogPath, "The original worklog was replaced");
    await assert.rejects(verify(), /retained task handoff/u);
    assert.equal(await readFile(path.join(workspaceDirectory, "WORK.md"), "utf8"), contents);
  } finally {
    await rm(workspaceDirectory, { recursive: true, force: true });
  }
});

test("bridge repairs a legacy automatic worklog pointer inherited from the previous Run", async () => {
  const runDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-legacy-automatic-worklog-"));
  const workspaceDirectory = path.join(runDirectory, "workspace");
  const metadataPath = path.join(runDirectory, ".trelio-run.json");
  const previousRunId = "11111111-1111-4111-8111-111111111111";
  const currentRunId = "22222222-2222-4222-8222-222222222222";
  const previousPath = `worklog/2026-09-12-run-${previousRunId}.md`;

  try {
    await mkdir(path.join(workspaceDirectory, "worklog"), { recursive: true });
    await runGit(workspaceDirectory, ["init", "--initial-branch=main"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "trelio@example.test"]);
    await writeFile(path.join(workspaceDirectory, "WORKSPACE_CONTEXT.md"), "# Контекст\n", "utf8");
    await writeFile(path.join(workspaceDirectory, previousPath), "# Предыдущий Run\n", "utf8");
    await runGit(workspaceDirectory, ["add", "--all"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Accepted previous Run"]);
    const baseHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();
    const metadata = {
      workspaceDirectory,
      baseHead,
      runId: currentRunId,
      clientKind: "workspace-bridge",
      automaticWorklogPath: previousPath,
    };
    await writeFile(metadataPath, `${JSON.stringify(metadata)}\n`, "utf8");

    const currentPath = await ensureAutomaticRunWorklog({
      metadata,
      metadataPath,
      summary: "Исправлен совместимый Run.",
      evidence: ["Путь перепривязан"],
      candidatePaths: ["result.md"],
      openQuestions: [],
      nextActionInstruction: "Проверить результат.",
      now: new Date("2026-09-15T12:00:00.000Z"),
    });

    assert.equal(currentPath, `worklog/2026-09-15-run-${currentRunId}.md`);
    assert.equal(
      JSON.parse(await readFile(metadataPath, "utf8")).automaticWorklogPath,
      currentPath,
    );
    assert.equal(
      await readFile(path.join(workspaceDirectory, previousPath), "utf8"),
      "# Предыдущий Run\n",
      "the accepted journal of the previous Run must stay untouched",
    );
  } finally {
    await rm(runDirectory, { recursive: true, force: true });
  }
});

test("bridge rejects an unproven mismatched automatic worklog pointer", async () => {
  const runDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-invalid-automatic-worklog-"));
  const workspaceDirectory = path.join(runDirectory, "workspace");
  const metadataPath = path.join(runDirectory, ".trelio-run.json");
  const currentRunId = "22222222-2222-4222-8222-222222222222";

  try {
    await mkdir(workspaceDirectory);
    await runGit(workspaceDirectory, ["init", "--initial-branch=main"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "trelio@example.test"]);
    await writeFile(path.join(workspaceDirectory, "WORKSPACE_CONTEXT.md"), "# Контекст\n", "utf8");
    await runGit(workspaceDirectory, ["add", "--all"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Initial workspace"]);
    const baseHead = (await runGit(workspaceDirectory, ["rev-parse", "HEAD"])).stdout.trim();
    const metadata = {
      workspaceDirectory,
      baseHead,
      runId: currentRunId,
      clientKind: "workspace-bridge",
      automaticWorklogPath: "worklog/2026-09-12-run-11111111-1111-4111-8111-111111111111.md",
    };
    await writeFile(metadataPath, `${JSON.stringify(metadata)}\n`, "utf8");

    await assert.rejects(
      ensureAutomaticRunWorklog({
        metadata,
        metadataPath,
        summary: "Итог.",
        evidence: [],
        candidatePaths: [],
        openQuestions: [],
        nextActionInstruction: "Проверить результат.",
      }),
      /metadata содержит некорректный путь автоматического worklog/u,
    );
  } finally {
    await rm(runDirectory, { recursive: true, force: true });
  }
});

test("bridge preserves the leading status column for the first changed path", async () => {
  const workspaceDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-status-columns-"));

  try {
    await runGit(workspaceDirectory, ["init", "--initial-branch=main"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "trelio@example.test"]);
    await writeFile(path.join(workspaceDirectory, "WORKSPACE_CONTEXT.md"), "# Контекст\n", "utf8");
    await runGit(workspaceDirectory, ["add", "--all"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Initial workspace context"]);

    await writeFile(
      path.join(workspaceDirectory, "WORKSPACE_CONTEXT.md"),
      "# Обновлённый контекст\n",
      "utf8",
    );

    assert.equal(
      await getGitStatus(workspaceDirectory),
      " M WORKSPACE_CONTEXT.md",
      "the first short-status line must retain both positional status columns",
    );
  } finally {
    await rm(workspaceDirectory, { recursive: true, force: true });
  }
});

test("bridge rejects status exit 0 with an unreadable untracked directory", {
  skip: process.platform === "win32" || process.getuid?.() === 0,
}, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-partial-status-"));
  const hidden = path.join(directory, "unreadable");
  try {
    await runGit(directory, ["init", "--initial-branch=main"]);
    await mkdir(hidden);
    await writeFile(path.join(hidden, "work.txt"), "unsaved work\n");
    await chmod(hidden, 0);
    const observed = await runGit(directory, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"]);
    assert.equal(observed.stdout, "");
    assert.match(observed.stderr, /could not open directory/);
    await assert.rejects(getGitStatus(directory), /Git read returned diagnostics/);
  } finally {
    await chmod(hidden, 0o700).catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});

test("Workspace Git selectors are literal for diffs and index mode reads", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-literal-paths-"));
  try {
    await runGit(directory, ["init", "--initial-branch=main"]);
    await runGit(directory, ["config", "user.name", "Fixture"]);
    await runGit(directory, ["config", "user.email", "fixture@example.invalid"]);
    await writeFile(path.join(directory, "note[1].md"), "selected\n");
    await writeFile(path.join(directory, "note1.md"), "sibling\n");
    await runGit(directory, ["add", "--all"]);
    // Different modes catch the sibling selection that previously changed the
    // executable bit when replacing an external file with an index pointer.
    await runGit(directory, ["update-index", "--chmod=+x", "note1.md"]);
    await runGit(directory, ["commit", "-m", "Fixture"]);
    await writeFile(path.join(directory, "note[1].md"), "selected change\n");
    await writeFile(path.join(directory, "note1.md"), "sibling change\n");
    assert.equal((await runWorkspaceGit(["diff", "--name-only", "-z", "HEAD", "--", "note[1].md"], { cwd: directory })).stdout, "note[1].md\0");
    const index = await runWorkspaceGit(["ls-files", "-s", "-z", "--", "note[1].md"], { cwd: directory });
    assert.match(index.stdout, /^100644 /);
    assert.equal(index.stdout.split("\0").length, 2);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("bridge ignores only safe untracked OS metadata inside the Git workspace", async () => {
  const workspaceDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-os-metadata-"));

  try {
    await runGit(workspaceDirectory, ["init", "--initial-branch=main"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "trelio@example.test"]);
    await writeFile(path.join(workspaceDirectory, "WORKSPACE_CONTEXT.md"), "# Контекст\n", "utf8");
    await runGit(workspaceDirectory, ["add", "--all"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Initial workspace context"]);

    await mkdir(path.join(workspaceDirectory, "nested folder"));
    await writeFile(path.join(workspaceDirectory, ".DS_Store"), Buffer.alloc(6 * 1024));
    await writeFile(path.join(workspaceDirectory, "nested folder", "Thumbs.db"), "metadata", "utf8");
    await writeFile(path.join(workspaceDirectory, "desktop.ini"), "metadata", "utf8");
    assert.equal(
      await getGitStatus(workspaceDirectory),
      "",
      "plain and encrypted preflight share this transport-neutral status filter",
    );

    await writeFile(path.join(workspaceDirectory, "nested folder", "result.md"), "meaningful\n", "utf8");
    assert.equal(await getGitStatus(workspaceDirectory), "?? nested folder/result.md");
    await rm(path.join(workspaceDirectory, "nested folder", "result.md"));

    await writeFile(
      path.join(workspaceDirectory, ".DS_Store"),
      Buffer.alloc(1024 * 1024 + 1),
    );
    assert.equal(
      await getGitStatus(workspaceDirectory),
      "?? .DS_Store",
      "an anomalously large same-named file must remain fail-closed",
    );

    await writeFile(path.join(workspaceDirectory, ".DS_Store"), "tracked metadata\n", "utf8");
    await runGit(workspaceDirectory, ["add", ".DS_Store"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Track deliberate same-named file"]);
    await writeFile(path.join(workspaceDirectory, ".DS_Store"), "changed deliberately\n", "utf8");
    assert.equal(
      await getGitStatus(workspaceDirectory),
      " M .DS_Store",
      "tracked content must never be hidden by the untracked metadata exception",
    );
  } finally {
    await rm(workspaceDirectory, { recursive: true, force: true });
  }
});

test("bridge keeps an untracked metadata symlink dirty", {
  skip: process.platform === "win32" ? "Creating symlinks requires separate Windows privileges" : false,
}, async () => {
  const workspaceDirectory = await mkdtemp(path.join(os.tmpdir(), "trelio-runtime-os-metadata-link-"));

  try {
    await runGit(workspaceDirectory, ["init", "--initial-branch=main"]);
    await runGit(workspaceDirectory, ["config", "user.name", "Trelio Test"]);
    await runGit(workspaceDirectory, ["config", "user.email", "trelio@example.test"]);
    await writeFile(path.join(workspaceDirectory, "target"), "metadata\n", "utf8");
    await runGit(workspaceDirectory, ["add", "target"]);
    await runGit(workspaceDirectory, ["commit", "-m", "Track symlink target"]);
    await symlink("target", path.join(workspaceDirectory, ".DS_Store"));
    assert.match(await getGitStatus(workspaceDirectory), /^\?\? \.DS_Store$/mu);
  } finally {
    await rm(workspaceDirectory, { recursive: true, force: true });
  }
});

test("bridge keeps AGENTS.md, CLAUDE.md and .trelio as protected inline control files", () => {
  assert.equal(isProtectedWorkspaceControlPath("AGENTS.md"), true);
  assert.equal(isProtectedWorkspaceControlPath("CLAUDE.md"), true);
  assert.equal(isProtectedWorkspaceControlPath(".trelio/workspace.json"), true);
  assert.equal(isProtectedWorkspaceControlPath("WORKSPACE_CONTEXT.md"), false);
  assert.equal(isProtectedWorkspaceControlPath("PROJECT_CONTEXT.md"), false);
  assert.equal(isProtectedWorkspaceControlPath("work/CLAUDE.md"), false);
});


test("assistant plugin updater reuses official native CLI and rejects disabled/foreign/ref-mismatched inventory",async t=>{
  const fs=await import('node:fs/promises'),root=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-plugin-updater-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const market=path.join(root,'market'),home=path.join(root,'codex'),name='trelio-digital-assistant',marketplace='trelio-digital-assistants';
  const cache=v=>path.join(home,'plugins','cache',marketplace,name,v);
  const writePlugin=async v=>{await fs.mkdir(path.join(cache(v),'.codex-plugin'),{recursive:true});await fs.mkdir(path.join(cache(v),'scripts'),{recursive:true});
    await fs.writeFile(path.join(cache(v),'.codex-plugin','plugin.json'),JSON.stringify({name,version:v}));
    await fs.writeFile(path.join(cache(v),'scripts','trelio-host-runtime-loader.mjs'),'// synthetic immutable loader');};
  await writePlugin('0.1.3');await fs.mkdir(path.join(market,'.agents','plugins'),{recursive:true});
  const writeMarket=ref=>fs.writeFile(path.join(market,'.agents','plugins','marketplace.json'),JSON.stringify({name:marketplace,
    plugins:[{name,source:{source:'url',url:'https://github.com/trelio-ru/digital-assistants.git',ref}}]}));
  await writeMarket('plugin-v0.1.3');let version='0.1.3',enabled=true,source='https://github.com/trelio-ru/digital-assistants.git',adds=0,prepared=null;
  let latest='0.1.4',registered=true,sourceRef='main';
  await fs.writeFile(path.join(home,'config.toml'),'[plugins."trelio-digital-assistant@trelio-digital-assistants"]\nenabled=true\n');
  // Real installed Codex also reports bundled marketplaces without a Git
  // source descriptor. They do not grant our source provenance or disappear
  // when this updater's native source-remove result is lost.
  const builtins=[{name:'openai-bundled',root:path.join(root,'builtin')},
    {name:'native-default',root:path.join(root,'native'),marketplaceSource:null}];
  const argsSeen=[];
  const execFileCommand=async(_command,args)=>{
    argsSeen.push(args);let value;
    if(args[1]==='marketplace'&&args[2]==='list')value={marketplaces:[...builtins,...(registered?[{name:marketplace,root:market,marketplaceSource:{sourceType:'git',source}}]:[])]};
    else if(args[1]==='list')value={installed:[{pluginId:`${name}@${marketplace}`,version,installed:true,enabled}]};
    else if(args[1]==='marketplace'){
      assert.equal(prepared,latest,'intent must precede source switching too');
      if(args[2]==='remove'){assert.equal(args[3],marketplace);registered=false;}
      else{assert.deepEqual(args,['plugin','marketplace','add',source,'--ref',`v${latest}`,'--json']);registered=true;sourceRef=`v${latest}`;await writeMarket(`plugin-v${latest}`);}
      value={};
    }else{
      assert.deepEqual(args,['plugin','add',`${name}@${marketplace}`,'--json']);
      assert.equal(prepared,latest,'intent must be durable before native add');adds++;version=latest;await writePlugin(version);
      value={pluginId:`${name}@${marketplace}`,marketplaceName:marketplace,version,installedPath:cache(version)};
    }
    return {stdout:JSON.stringify(value)};
  };
  let published=false,publicationReads=0;
  const options={profile:'assistant',environment:{CODEX_HOME:home},execFileCommand,preserveLoadedPlugin:false,
    readLatestVersion:async()=>latest,readSource:async()=>({configured:registered,ref:sourceRef}),
    readPublishedRef:async selection=>{publicationReads++;assert.equal(selection.profile,'assistant');assert.equal(selection.version,latest);
      assert.ok(selection.sourceTag===undefined||selection.sourceTag===true);return published;}};
  const before=await readCodexPluginUpdateInventory(options);assert.equal(before.version,'0.1.3');assert.match(before.treeSha256,/^[a-f0-9]{64}$/);
  const pending=await updateCodexPluginMarketplace({...options,onlyIfNewerThan:'0.1.3',beforeInstall:()=>assert.fail('unpublished version must not acquire an install intent')});
  assert.equal(pending.publicationPending,true);assert.equal(pending.unchanged,true);assert.equal(adds,0);assert.equal(prepared,null);assert.equal(version,'0.1.3');
  await assert.rejects(updateCodexPluginMarketplace({...options,onlyIfNewerThan:'0.1.3',
    readPublishedRef:async()=>{throw Error('synthetic incomplete Git read');},beforeInstall:()=>assert.fail('unknown publication must not install')}));
  assert.equal(adds,0);assert.equal(prepared,null);published=true;
  await updateCodexPluginMarketplace({...options,onlyIfNewerThan:'0.1.3',beforeInstall:async target=>{prepared=target;}});
  assert.equal(adds,1);const after=await readCodexPluginUpdateInventory(options);assert.equal(after.version,'0.1.4');assert.notEqual(after.treeSha256,before.treeSha256);
  await updateCodexPluginMarketplace({...options,onlyIfNewerThan:'0.1.4',beforeInstall:()=>assert.fail('unchanged must not install')});assert.equal(adds,1);
  assert.equal(publicationReads,3,'both immutable refs are checked once; current needs neither another Git probe nor another add');
  latest='0.1.3';
  assert.equal((await updateCodexPluginMarketplace({...options,onlyIfNewerThan:'0.1.2',beforeInstall:()=>assert.fail('public metadata must not downgrade a newer native installation')})).unchanged,true);
  latest='0.1.5';
  assert.equal((await updateCodexPluginMarketplace({...options,onlyIfNewerThan:'0.1.4',
    readPublishedRef:async selection=>!selection.sourceTag,beforeInstall:()=>assert.fail('missing immutable source ref must not acquire intent')})).publicationPending,true);
  assert.equal(prepared,'0.1.4');assert.equal(adds,1);
  latest='0.1.5';let removes=0;
  const lost={...options,execFileCommand:async(command,args,settings)=>{
    const result=await execFileCommand(command,args,settings);if(args[1]==='marketplace'&&args[2]==='remove'){removes++;throw Error('lost source removal response');}return result;
  }};
  await assert.rejects(updateCodexPluginMarketplace({...lost,onlyIfNewerThan:'0.1.4',beforeInstall:async target=>{prepared=target;}}),/lost source removal response/);
  assert.equal(removes,1);assert.equal(adds,1,'unknown source switch never repeats target install');
  await assert.rejects(readCodexPluginUpdateInventory(options));
  assert.deepEqual(await readCodexPluginUpdateInventory({...options,allowMissingMarketplace:true}),{state:'marketplace_absent'});
  for(const marketplaces of [[null],[{}],[{name:'foreign'}]])await assert.rejects(readCodexPluginUpdateInventory({
    ...options,allowMissingMarketplace:true,execFileCommand:async()=>({stdout:JSON.stringify({marketplaces})})}),/Invalid native/);
  await assert.rejects(readCodexPluginUpdateInventory({...options,allowMissingMarketplace:true,
    execFileCommand:async()=>({stdout:JSON.stringify({marketplaces:[...builtins,{name:marketplace,root:market}]})})}),
    'a present selected source without Git provenance is never an absent source');
  await fs.writeFile(path.join(home,'config.toml'),'[plugins."trelio-digital-assistant@trelio-digital-assistants"]\nenabled=false\n');
  await assert.rejects(readCodexPluginUpdateInventory({...options,allowMissingMarketplace:true}));
  await assert.rejects(readCodexPluginUpdateInventory({...options,allowMissingMarketplace:true,execFileCommand:async()=>({stdout:'{}'})}));
  registered=true;
  enabled=false;assert.deepEqual(await readCodexPluginUpdateInventory(options),{state:'disabled'});
  source='https://github.com/other/foreign.git';await assert.rejects(readCodexPluginUpdateInventory(options));await assert.rejects(readCodexPluginUpdateInventory({...options,allowMissingMarketplace:true}));source='https://github.com/trelio-ru/digital-assistants.git';
  await writeMarket('main');await assert.rejects(readCodexPluginUpdateInventory(options));
  assert.ok(argsSeen.every(args=>!args.includes('trelio-plugins')&&!args.includes('trelio-agent-workspaces@trelio-plugins')));
});

test('assistant public marketplace discovery is fixed, bounded and never executable/native-install authority',async()=>{
  const manifest={name:'trelio-digital-assistants',plugins:[{name:'trelio-digital-assistant',source:{source:'url',url:'https://github.com/trelio-ru/digital-assistants.git',ref:'plugin-v0.1.4'}}]};
  let calls=0;
  const fetchResponse=async(url,options)=>{calls++;assert.equal(url,'https://raw.githubusercontent.com/trelio-ru/digital-assistants/main/.agents/plugins/marketplace.json');
    assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');assert.equal(options.signal.aborted,false);
    return new Response(JSON.stringify(manifest));};
  assert.equal(await readAssistantPluginLatestVersion({fetchResponse}),'0.1.4');assert.equal(calls,1);
  for(const response of [new Response('',{status:404}),new Response('',{status:429}),new Response('bad JSON PRIVATE_SENTINEL'),
    new Response(Buffer.from([0xff])),new Response('x',{headers:{'content-length':String(256*1024+1)}}),
    new Response('x'.repeat(256*1024+1)),new Response(JSON.stringify({...manifest,name:'foreign'})),
    new Response(JSON.stringify({...manifest,plugins:[{...manifest.plugins[0],source:{...manifest.plugins[0].source,url:'https://foreign.invalid/x'}}]}))]){
    let count=0;await assert.rejects(readAssistantPluginLatestVersion({fetchResponse:async()=>{count++;return response;}}));assert.equal(count,1);
  }
  const cancelled=new AbortController();cancelled.abort();
  await assert.rejects(readAssistantPluginLatestVersion({signal:cancelled.signal,fetchResponse:()=>assert.fail('cancelled before network')}),{name:'AbortError'});
  const late=new AbortController();await assert.rejects(readAssistantPluginLatestVersion({signal:late.signal,fetchResponse:async()=>{
    late.abort();return new Response(JSON.stringify(manifest));}}),{name:'AbortError'});
});

for (const componentVersion of ['0.1.0','0.1.1']) {
test(`stable assistant hook ${componentVersion} uses the SAME official installer, exact bytes and one durable attempt`,async t=>{
  const fs=await import('node:fs/promises'),root=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-hook-component-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const home=path.join(root,'codex'),market=path.join(root,'market'),name='trelio-digital-assistant-hooks',marketplace='trelio-digital-assistants';
  const cache=v=>path.join(home,'plugins','cache',marketplace,name,v),digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  const files={'.gitattributes':'* -text\n','.codex-plugin/plugin.json':JSON.stringify({name,version:componentVersion,hooks:'./hooks/hooks.json'}),'hooks/hooks.json':'{}'};
  for(const file of ['launch-trelio-node','launch-trelio-node.cmd','resolve-node.ps1','trelio-host-runtime-download.mjs','trelio-host-runtime-loader.mjs','trelio-host-runtime-shell.mjs','trelio-mcp-startup-budget.mjs'])files[`scripts/${file}`]='// synthetic immutable executable';
  const inventory={schemaVersion:1,plugin:name,version:componentVersion,sharedShell:{},files:Object.entries(files).map(([p,text])=>({path:p,mode:0o644,size:Buffer.byteLength(text),sha256:digest(text)}))};
  const bytes=JSON.stringify(inventory)+'\n',requirement={pluginId:`${name}@${marketplace}`,version:componentVersion,integritySha256:digest(bytes)};
  const create=async()=>{
    // Match the actual native Git-URL cache, not a directory-copy fixture:
    // Codex leaves its real .git metadata alongside the immutable payload.
    const sourceDirectory=path.join(root,'published-source');
    for(const [p,text] of [...Object.entries(files),['package-integrity.json',bytes]]){
      await fs.mkdir(path.dirname(path.join(sourceDirectory,p)),{recursive:true});await fs.writeFile(path.join(sourceDirectory,p),text);
    }
    await runGit(sourceDirectory,['init','-q']);await runGit(sourceDirectory,['add','.']);
    await runGit(sourceDirectory,['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-qm','Immutable fixture']);
    if(componentVersion==='0.1.0')await runGit(root,['clone','--quiet','--no-hardlinks',sourceDirectory,cache(componentVersion)]);
    else await fs.cp(sourceDirectory,cache(componentVersion),{recursive:true,filter:p=>path.basename(p)!=='.git'});
  };
  await fs.mkdir(path.join(market,'.agents/plugins'),{recursive:true});
  await fs.writeFile(path.join(market,'.agents/plugins/marketplace.json'),JSON.stringify({name:marketplace,plugins:[{name,source:{source:componentVersion==='0.1.0'?'url':'git-subdir',...(componentVersion==='0.1.0'?{}:{path:'./plugin'}),url:'https://github.com/trelio-ru/digital-assistants.git',ref:`hooks-v${componentVersion}`}}]}));
  let present=false,enabled=true,source='https://github.com/trelio-ru/digital-assistants.git',adds=0,intent=null;
  const execFileCommand=async(_c,args)=>{
    let result;
    if(args[1]==='marketplace'&&args[2]==='list')result={marketplaces:[{name:marketplace,root:market,marketplaceSource:{sourceType:'git',source}}]};
    else if(args[1]==='list')result={installed:present?[{pluginId:requirement.pluginId,version:componentVersion,installed:true,enabled}]:[]};
    else {assert.deepEqual(args,['plugin','add',requirement.pluginId,'--json']);assert.deepEqual(intent,{...requirement,previousVersion:null});adds++;await create();present=true;
      result={pluginId:requirement.pluginId,marketplaceName:marketplace,version:componentVersion,installedPath:cache(componentVersion)};}
    return {stdout:JSON.stringify(result)};
  };
  let published=false;
  const options={requirement,environment:{CODEX_HOME:home},execFileCommand,
    readPublishedRef:async selection=>{assert.deepEqual(selection,{profile:'assistantHooks',version:componentVersion,signal:undefined});return published;}};
  const marketFile=path.join(market,'.agents/plugins/marketplace.json');
  const selectedMarket=JSON.parse(await fs.readFile(marketFile,'utf8'));
  const validSource=selectedMarket.plugins[0].source;
  for(const change of [{source:'local'},{path:'./other'},{ref:'main'},{sha:'a'.repeat(40)},
    {source:componentVersion==='0.1.0'?'git-subdir':'url'}]){
    selectedMarket.plugins[0].source={...validSource,...change};await fs.writeFile(marketFile,JSON.stringify(selectedMarket));
    await assert.rejects(inspectAssistantHookComponent(options));assert.equal(adds,0);assert.equal(intent,null);
  }
  selectedMarket.plugins[0].source=validSource;await fs.writeFile(marketFile,JSON.stringify(selectedMarket));
  assert.equal((await inspectAssistantHookComponent(options)).state,'absent');
  const pending=await installAssistantHookComponent({...options,beforeInstall:()=>assert.fail('unpublished dependency must not record an attempt')});
  assert.equal(pending.publicationPending,true);assert.equal(pending.matches,false);assert.equal(adds,0);assert.equal(intent,null);
  published=true;
  const installed=await installAssistantHookComponent({...options,beforeInstall:async record=>{intent=record;}});
  assert.equal(installed.matches,true);assert.equal(adds,1);
  const gitDirectory=path.join(cache(componentVersion),'.git');
  if(componentVersion==='0.1.0'){
    assert.equal((await fs.lstat(gitDirectory)).isDirectory(),true);
    await assert.rejects(verifyAssistantHookComponentIntegrity(cache(componentVersion),{...requirement,filesystem:{...fs,
      lstat:async p=>p===gitDirectory?{isDirectory:()=>true,isSymbolicLink:()=>true}:fs.lstat(p)}}),/Unsafe hook checkout metadata/);
    const savedMetadata=path.join(root,'saved-git');await fs.rename(gitDirectory,savedMetadata);
    await fs.writeFile(gitDirectory,'gitdir: external\n');await assert.rejects(inspectAssistantHookComponent(options),/Unsafe hook checkout metadata/);
    await fs.rm(gitDirectory);await fs.rename(savedMetadata,gitDirectory);
  }else{
    await assert.rejects(fs.lstat(gitDirectory),{code:'ENOENT'});
    await fs.mkdir(gitDirectory);
    await assert.rejects(inspectAssistantHookComponent(options),/Unexpected hook checkout metadata/);
    assert.equal((await fs.lstat(gitDirectory)).isDirectory(),true,'verification must preserve unexpected metadata');
    await fs.rm(gitDirectory,{recursive:true}); // owned synthetic fixture only
  }
  await fs.writeFile(path.join(cache(componentVersion),'.git-extra'),'untrusted sibling');
  await assert.rejects(inspectAssistantHookComponent(options),/Unexpected hook component file/);await fs.rm(path.join(cache(componentVersion),'.git-extra'));
  assert.equal((await installAssistantHookComponent({...options,beforeInstall:()=>assert.fail('unchanged executable component cannot require a new install intent')})).unchanged,true);
  enabled=false;await assert.rejects(installAssistantHookComponent(options));assert.equal(adds,1,'a human-disabled component is never enabled');enabled=true;
  source='https://github.com/foreign/plugin.git';await assert.rejects(inspectAssistantHookComponent(options));source='https://github.com/trelio-ru/digital-assistants.git';
  await fs.appendFile(path.join(cache(componentVersion),'scripts/trelio-host-runtime-loader.mjs'),'\n// tampered');
  await assert.rejects(inspectAssistantHookComponent(options));assert.equal(adds,1,'changed installed bytes cannot be overwritten by replay');
});

}

test('assistant publication preflight reads only one exact official public ref and preserves unknown/aborted results',async()=>{
  const ref='refs/tags/plugin-v0.1.6',signal=new AbortController().signal;
  let reads=0,result={stdout:'',stderr:''};
  const readGit=async(args,options)=>{reads++;
    assert.deepEqual(args,['-c','credential.helper=','-c','core.askPass=','ls-remote','--refs',
      'https://github.com/trelio-ru/digital-assistants.git',ref]);
    assert.deepEqual(options,{signal,timeout:10000,maxBuffer:16*1024,
      env:{GIT_TERMINAL_PROMPT:'0',GIT_PAGER:'cat',GIT_ASKPASS:'',SSH_ASKPASS:''}});
    return result;
  };
  const options={profile:'assistant',version:'0.1.6',signal,readGit};
  assert.equal(await readAssistantPluginPublishedRef(options),false);
  result={stdout:`${'a'.repeat(40)}\t${ref}\n`,stderr:''};assert.equal(await readAssistantPluginPublishedRef(options),true);
  for(const value of [{stdout:result.stdout,stderr:'warning'},{stdout:'a'.repeat(1025),stderr:''},
    {stdout:`${'a'.repeat(40)}\trefs/tags/plugin-v0.1.5\n`,stderr:''},
    {stdout:result.stdout+result.stdout,stderr:''},{stdout:'',stderr:null},{stdout:null,stderr:''}]){
    result=value;await assert.rejects(readAssistantPluginPublishedRef(options));
  }
  const count=reads;
  for(const change of [{profile:'human'},{profile:'foreign'},{version:'../bad'},{version:'main'}])
    await assert.rejects(readAssistantPluginPublishedRef({...options,...change}));
  assert.equal(reads,count,'invalid selection refuses before Git');
  await assert.rejects(readAssistantPluginPublishedRef({...options,readGit:async()=>{throw Error('synthetic network failure');}}),/network failure/);
  const cancelled=new AbortController();cancelled.abort();
  await assert.rejects(readAssistantPluginPublishedRef({...options,signal:cancelled.signal,readGit:()=>assert.fail('cancelled before Git')}),{name:'AbortError'});
  const late=new AbortController();
  await assert.rejects(readAssistantPluginPublishedRef({...options,signal:late.signal,readGit:async()=>{late.abort();return {stdout:`${'a'.repeat(40)}\t${ref}\n`,stderr:''};}}),{name:'AbortError'});
  assert.equal(await readAssistantPluginPublishedRef({profile:'assistant',version:'0.1.6',sourceTag:true,readGit:async args=>{
    assert.equal(args.at(-1),'refs/tags/v0.1.6');return {stdout:`${'b'.repeat(40)}\trefs/tags/v0.1.6\n`,stderr:''};}}),true);
  await assert.rejects(readAssistantPluginPublishedRef({profile:'assistantHooks',version:'0.1.0',sourceTag:true,readGit:()=>assert.fail('invalid source tag profile')}));
  assert.equal(await readAssistantPluginPublishedRef({profile:'assistantHooks',version:'0.1.0',readGit:async args=>{
    assert.equal(args.at(-1),'refs/tags/hooks-v0.1.0');return {stdout:`${'b'.repeat(40)}\trefs/tags/hooks-v0.1.0\n`,stderr:''};}}),true);
});


// This boundary deliberately reads real Git + filesystem state. Git's clean
// bit is insufficient: ignored files, staged-only edits and assume-unchanged
// work must never be abandoned by a new pre-metadata recovery checkout.
test("incomplete Workspace recovery preserves pristine bytes and refuses hidden or divergent work", async () => {
  const { cp, rename } = await import("node:fs/promises");
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-partial-open-"));
  const fresh = path.join(root, "fresh");
  await mkdir(fresh);
  try {
    await runGit(fresh, ["init", "--initial-branch=main"]);
    await runGit(fresh, ["config", "user.name", "Fixture"]);
    await runGit(fresh, ["config", "user.email", "fixture@example.invalid"]);
    await writeFile(path.join(fresh, "result.md"), "original\n");
    await writeFile(path.join(fresh, ".gitignore"), "ignored.txt\n");
    await runGit(fresh, ["add", "--all"]);
    await runGit(fresh, ["commit", "-m", "Base"]);
    const head = (await runGit(fresh, ["rev-parse", "HEAD"])).stdout.trim();
    const mutations = {
      pristine: async () => {},
      edited: d => writeFile(path.join(d, "result.md"), "local edit\n"),
      untracked: d => writeFile(path.join(d, "extra.md"), "local work\n"),
      ignored: d => writeFile(path.join(d, "ignored.txt"), "local work\n"),
      empty_directory: d => mkdir(path.join(d, "unsaved")),
      deleted: d => rm(path.join(d, "result.md")),
      staged_only: async d => {
        await writeFile(path.join(d, "result.md"), "staged edit\n");
        await runGit(d, ["add", "result.md"]);
        await writeFile(path.join(d, "result.md"), "original\n");
      },
      assumed_unchanged: async d => {
        await runGit(d, ["update-index", "--assume-unchanged", "result.md"]);
        await writeFile(path.join(d, "result.md"), "hidden edit\n");
      },
      skip_worktree: async d => {
        await runGit(d, ["update-index", "--skip-worktree", "result.md"]);
        await writeFile(path.join(d, "result.md"), "hidden edit\n");
      },
      divergent_head: d => runGit(d, ["commit", "--allow-empty", "-m", "Local history"]),
      metadata: d => writeFile(path.join(path.dirname(d), ".trelio-run.json"), "{}"),
      unknown_root_file: d => writeFile(path.join(path.dirname(d), "notes.md"), "local work\n"),
      missing_git: d => rm(path.join(d, ".git"), {recursive:true}),
      git_file: async d => { await rename(path.join(d,".git"),path.join(root,"retained-git")); await writeFile(path.join(d,".git"),"gitdir: ../retained-git\n"); },
      // Directory junctions need no symlink privilege on native Windows.
      linked_git: async d => { await rm(path.join(d,".git"),{recursive:true}); await symlink(path.join(fresh,".git"),path.join(d,".git"),"junction"); },
      linked_metadata: d => symlink(path.join(fresh,".git","objects"),path.join(d,".git","linked"),"junction"),
      cancelled: async () => {},
    };
    // Hash every regular byte, including Git, and record links without following
    // them. The refused operation must not even rewrite source Git metadata.
    const capture = async directory => {
      const rows=[];
      const walk=async(relative="")=>{
        for(const entry of (await readdir(path.join(directory,relative),{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
          const item=path.join(relative,entry.name),absolute=path.join(directory,item),info=await lstat(absolute);
          if(info.isSymbolicLink())rows.push([item,"link"]);
          else if(info.isDirectory()){rows.push([item,"dir"]);await walk(item);}
          else rows.push([item,createHash("sha256").update(await readFile(absolute)).digest("hex")]);
        }
      };await walk();return rows;
    };
    for (const [kind, mutate] of Object.entries(mutations)) {
      const partial=path.join(root,kind),directory=path.join(partial,"workspace");
      await mkdir(partial);await cp(fresh,directory,{recursive:true});await mkdir(path.join(partial,"context"));
      await mutate(directory);
      const before=await capture(partial),controller=new AbortController();
      if(kind==="cancelled")controller.abort(new Error("synthetic cancellation"));
      const check=()=>assertPristineIncompleteWorkspaceRoots([partial],fresh,head,controller.signal);
      if(kind==="pristine")await check();else await assert.rejects(check,undefined,kind);
      assert.deepEqual(await capture(partial),before,kind+" source preserved");
      await rm(partial,{recursive:true,force:true});
    }
  } finally { await rm(root,{recursive:true,force:true}); }
});

test("desktop names use system display names and a portable hostname fallback", async () => {
  const calls = [];
  const execFileCommand = async (file, args) => {
    calls.push([file, args]);
    return { stdout: file.endsWith("scutil") ? "MacBook Air — Дом\n" : "Рабочий Linux\n" };
  };
  assert.equal(await readDesktopComputerName({ platform: "darwin", hostname: "dhcp.lan", execFileCommand }), "MacBook Air — Дом");
  assert.equal(await readDesktopComputerName({ platform: "linux", hostname: "linux.lan", execFileCommand }), "Рабочий Linux");
  assert.equal(await readDesktopComputerName({ platform: "win32", hostname: "Studio-PC", execFileCommand }), "Studio-PC");
  assert.deepEqual(calls, [
    ["/usr/sbin/scutil", ["--get", "ComputerName"]],
    ["/usr/bin/hostnamectl", ["--pretty"]],
  ]);
  const missingPrettyName = async () => { throw new Error("command unavailable"); };
  assert.equal(await readDesktopComputerName({ platform: "linux", hostname: "linux.lan", execFileCommand: missingPrettyName }), "linux.lan");
});

test("concurrent desktop clients agree on a private installation identity scoped to the origin", async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), "trelio-computer-group-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const installation = path.join(base, "one-computer");
  const origin = "https://trelio.test";
  const keys = await Promise.all(Array.from({ length: 8 }, () => readDesktopComputerGroupKey(origin, installation)));
  assert.equal(new Set(keys).size, 1);
  assert.match(keys[0], /^[0-9a-f]{64}$/u);
  assert.notEqual(await readDesktopComputerGroupKey(origin, path.join(base, "another-computer")), keys[0]);
  assert.notEqual(await readDesktopComputerGroupKey("https://other.test", installation), keys[0]);
  assert.deepEqual(await readdir(installation), ["desktop-computer.json"]);
});

test("the proposal form header accompanies only the requested handshake including a rules update", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "trelio-form-compatibility-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const requests = [];
  const server = createServer((incoming, response) => {
    const labelMode = incoming.headers["x-trelio-proposal-labels"];
    requests.push([incoming.url, labelMode, incoming.headers["x-trelio-agent-rules-sha256"]]);
    response.setHeader("content-type", "application/json");
    if (incoming.url.startsWith("/api/agent-workspaces/encryption/runtime?")) {
      response.end(JSON.stringify({ suite: "trelio-e2ee-v1", company: testCompany, state: "plain" }));
      return;
    }
    response.end(JSON.stringify({ ...buildTestBridgeCompatibility(incoming), accountLanguage: "de",
      ...(labelMode ? { proposalFormLabels: { task: "Aufgabe" } } : {}) }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  // Keep the handshake's persistent rules cache isolated from real profiles.
  // A plain provider returns before any save or mirror IO. That lets us
  // exercise the real proposal adapter through its presentation callback.
  const environment = workspaceFixtureEnvironment(home);
  await writeTestCredential(home, origin, environment);
  const script = `
    import { ensureBridgeCompatibility } from ${JSON.stringify(pathToFileURL(bridgePath).href)};
    import { handleTrelioLocalProposalOperation } from ${JSON.stringify(new URL("trelio-local-context.mjs", pathToFileURL(bridgePath)).href)};
    const origin = ${JSON.stringify(origin)};
    let form;
    const provider = await handleTrelioLocalProposalOperation(origin, {
      companySlug: ${JSON.stringify(testCompany.slug)}, operation: "save", kind: "comment", payload: {},
    }, { requestProposalFormLabels: true, onProposalPresentation: value => { form = value; } });
    const plain = await ensureBridgeCompatibility(origin, "twb_form_fixture");
    console.log(JSON.stringify([form.accountLanguage, form.proposalFormLabels.task, !!plain.proposalFormLabels,
      provider.provider, !!provider.proposalFormLabels]));
  `;
  const { stdout } = await execFileAsync(process.execPath, ["--input-type=module", "-e", script], {
    env: environment,
  });
  assert.deepEqual(JSON.parse(stdout), ["de", "Aufgabe", false, "native_trelio", false]);
  const endpoint = "/api/agent-workspaces/bridge-compatibility";
  assert.deepEqual(requests, [
    [endpoint, "form-v1", undefined],
    [endpoint, "form-v1", TEST_AGENT_RULES_SHA256],
    [`/api/agent-workspaces/encryption/runtime?companySlug=${testCompany.slug}`, undefined, undefined],
    [endpoint, undefined, TEST_AGENT_RULES_SHA256],
  ]);
});

test("an existing bridge reports its computer during a supported handshake once per display name", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "trelio-computer-report-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const token = "twb_synthetic_computer_fixture";
  let currentName = null;
  let reports = 0;
  const server = createServer(async (incoming, response) => {
    if (incoming.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401).end();
      return;
    }
    if (incoming.method === "GET" && incoming.url === "/api/agent-workspaces/bridge-compatibility") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ ...buildTestBridgeCompatibility(incoming), desktopComputer: { name: currentName } }));
      return;
    }
    if (incoming.method === "PUT" && incoming.url === "/api/agent-workspaces/bridge-session/computer") {
      const bytes = [];
      for await (const chunk of incoming) bytes.push(chunk);
      const body = JSON.parse(Buffer.concat(bytes).toString("utf8"));
      if (!/^[0-9a-f]{64}$/u.test(body.groupKey) || !body.name) {
        response.writeHead(400).end();
        return;
      }
      reports += 1;
      currentName = body.name;
      response.writeHead(204).end();
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const workspaceModule = pathToFileURL(bridgePath).href;
  const script = `
    import { ensureBridgeCompatibility } from ${JSON.stringify(workspaceModule)};
    await ensureBridgeCompatibility(${JSON.stringify(origin)}, ${JSON.stringify(token)});
    await ensureBridgeCompatibility(${JSON.stringify(origin)}, ${JSON.stringify(token)});
  `;
  await execFileAsync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: path.join(home, "AppData", "Local"),
      TRELIO_WORKSPACE_CLIENT_PROFILE: "multitool" },
  });
  assert.equal(reports, 1);
  assert.ok(currentName);
});
