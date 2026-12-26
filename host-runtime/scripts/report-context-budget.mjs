import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { get_encoding } from "tiktoken";

import { AGENT_SKILL_ROUTING_INSTRUCTIONS, buildLocalProposalRenderResult, handleLocalMcpMessage, handleToolCall } from "./trelio-remote-mcp.mjs";
import { buildLocalAttachmentFileResult } from "./trelio-local-attachments.mjs";
import { compactRemoteDoctorPayload } from "./trelio-mcp-results.mjs";
import { collectCodexInstructionHints, instructionContextBoundary } from "./trelio-instruction-reuse.mjs";

import { AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN } from "./trelio-workspace.mjs";
import { TRELIO_COMPACTION_RECOVERY_CONTEXT } from "./trelio-context-recovery.mjs";
import {
  TRELIO_LOCAL_ACTION_TOOL,
  TRELIO_LOCAL_PROPOSAL_RENDER_TOOL,
  TRELIO_WORKSPACE_ACTION_TOOL,
  fetchMirrorResult,
} from "./trelio-local-context.mjs";

export const PLUGIN_CONTEXT_BUDGET_SCHEMA_VERSION = 1;

// Словарь поставляется с закреплённой devDependency: отчёт работает офлайн,
// без ключа API и без загрузки tokenizer-а в bridge/MCP runtime. Фиксированная
// кодировка делает языки сравнимыми; соответствие текущей модели не предполагается.
export const CONTEXT_TOKENIZER = Object.freeze({
  encoding: "o200k_base",
  package: "tiktoken@1.0.22",
  aggregation: "sum-of-parts",
  scope: "raw-text-without-model-framing",
});
const tokenEncoder = get_encoding(CONTEXT_TOKENIZER.encoding);
process.once("exit", () => tokenEncoder.free());

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const defaultPluginRoot = process.env.TRELIO_AGENT_WORKSPACES_PLUGIN_ROOT
  ? path.resolve(process.env.TRELIO_AGENT_WORKSPACES_PLUGIN_ROOT)
  : path.resolve(
    scriptDirectory,
    "..",
    "..",
    "..",
    "agent-workspaces",
    "plugins",
    "trelio-agent-workspaces",
  );

// Это не список всех reference-файлов plugin. Он описывает именно обычный
// task-scoped Run: discovery, lifecycle и три обязательных post-acceptance
// решения. Отдельный bundle-reference добавляется во второй сценарий, потому
// что он нужен только когда в одном ответе действительно появляются 2+ cards.
export const TASK_RUN_REQUIRED_SKILL_PATHS = [
  "skills/trelio-workspace-worker/SKILL.md",
  "skills/trelio-workspace-worker/references/scope-and-context.md",
  "skills/trelio-workspace-worker/references/agent-run.md",
  "skills/trelio-workspace-worker/references/workspace-context-review.md",
  "skills/trelio-workspace-worker/references/task-run.md",
  "skills/trelio-workspace-worker/references/task-status-proposals.md",
  "skills/trelio-workspace-worker/references/task-comment-proposals.md",
  "skills/trelio-workspace-worker/references/task-checklist-proposals.md",
];

export const TASK_RUN_PROPOSAL_BUNDLE_PATH =
  "skills/trelio-workspace-worker/references/task-proposal-bundles.md";
export const LOCAL_COMPANY_CONTEXT_PATH =
  "skills/trelio-workspace-worker/references/local-company-context.md";

export const PLUGIN_CONTEXT_BUDGET_LIMITS = Object.freeze({
  runtimeAgentsBytes: 10_000,
  workerSkillBytes: 13_500,
  // Канонические правила русские: кириллица занимает два UTF-8 байта.
  // Пределы учитывают этот язык с небольшим запасом, без дублирования EN/RU.
  // Общая финальная проверка добавляет один reference (~5 KiB) к завершённому
  // Run и явно учитывается здесь. Recovery и local-provider остаются условными.
  requiredTaskRunSkillsBytes: 76_000,
  taskRunWithProposalBundleBytes: 81_000,
  requiredTaskRunPluginLayerBytes: 85_000,
  taskRunWithProposalBundlePluginLayerBytes: 90_000,
  // The proposal schemas spend a bounded extra discriminator on target,
  // bundle and final-action shapes. This prevents an invalid render attempt
  // from becoming a host-level App surface after local provider selection.
  // One bounded layer-key array costs 46 bytes across the provider subset and
  // removes tens of KiB from each repeated exact read in the measured fixture.
  // Five typed handoff fields add exactly 329 bytes / 82 o200k tokens to one
  // tool, preventing evidence/nextAction objects from reaching the dispatcher.
  // Account for this bounded ABI addition; prose/results and historical
  // baselines retain their existing ceilings and comparison corpus.
  localProviderToolSchemasBytes: 2_500 + 329,
  plainCompanyTaskRunPluginLayerBytes: 89_000,
  encryptedCompanyTaskRunPluginLayerBytes: 105_500,
  localMcpInstructionsBytes: 4_200,
  // One read-only installation diagnostic plus the two Codex routing tools
  // centralize host decisions while preserving a separate exact-confirmation
  // apply boundary. Its bounded schema is intentionally always visible; the
  // much larger client/Node/Git/pairing decision tree is no longer duplicated
  // in each triggered onboarding or diagnostics skill.
  // The prefixed ceiling counts the client's worst-case repetition of the
  // initialize instructions once per schema, not extra runtime instructions.
  // New setup-only opener: its own reviewed 672-byte/160-token ceiling is
  // additive. Existing method limits and normal task-Run ceilings stay fixed.
  // One unified author/reviewer operation adds its independently measured
  // 3,200-byte schema; existing per-method and historical baselines stay fixed.
  // The wizard receipt check adds one setup-only schema and one client prefix.
  // Native dropdown selection extends one existing browser schema by 146 bytes.
  modelVisibleLocalToolSchemasBytes: 15_500 + 672 + 329 + 3_200 + 400 + 1_232 + 146,
  // +schemaToolName lets doctor load one exact schema instead of every schema;
  // skill section routing adds one bounded initialize prefix, not response data.
  // The new method also receives the client initialize prefix once.
  clientPrefixedLocalToolSchemasBytes: 75_000 + 3_200 + 4_200 + 400 + 4_200 + 4_680 + 146,
  clientPrefixedTaskRunLocalToolSchemasBytes: 4_700,
  representativeLocalProposalResultBytes: 14_500,
  representativeLocalAttachmentResultBytes: 1_400,
  representativeReusedInstructionResultBytes: 2_200,
});

// Эти независимые потолки фиксируют токенизацию текущего русского текста.
// Байтовый лимит не обнаружит, например, замену сжатого текста на дорогой base64.
export const PLUGIN_CONTEXT_TOKEN_LIMITS = Object.freeze({
  runtimeAgents: 1_550,
  workerSkill: 2_200,
  requiredTaskRunSkills: 12_250,
  taskRunWithProposalBundle: 13_000,
  requiredTaskRunPluginLayer: 13_750,
  taskRunWithProposalBundlePluginLayer: 14_500,
  plainCompanyTaskRunPluginLayer: 14_800,
  encryptedCompanyTaskRunPluginLayer: 17_600,
  // The two local continuation titles add 22 tokens to these definitions.
  localProviderToolSchemas: 600 + 22,
  localMcpInstructions: 650,
  modelVisibleLocalToolSchemas: 3_500 + 160 + 768 + 92 + 312 + 14,
  // One more client copy of initialize for setup_codex_project. Its schema
  // fits the existing aggregate budget by shortening setup descriptions.
  // No additional instructions in individual task or Run contexts.
  clientPrefixedLocalToolSchemas: 13_000 + 160 + 650 + 768 + 650 + 92 + 650 + 942 + 14 + 650,
  // The explicit browserText string type adds three tokens to this one tool.
  // Its display title adds 12 more without changing the dispatch schema.
  clientPrefixedTaskRunLocalToolSchemas: 750 + 82 + 3 + 12,
  representativeLocalProposalResult: 1_650,
  representativeLocalAttachmentResult: 200,
  representativeReusedInstructionResult: 520,
});

export const measureContextText = (text) => {
  const normalizedText = String(text ?? "");
  const bytesUtf8 = Buffer.byteLength(normalizedText, "utf8");

  return {
    bytesUtf8,
    // Array.from считает Unicode code points, а не UTF-16 code units. Это
    // делает отчёт стабильным для emoji и русского текста.
    characters: Array.from(normalizedText).length,
    words: normalizedText.match(/\S+/gu)?.length ?? 0,
    // Маркеры вроде <|endoftext|> здесь обычный текст документа, не служебные
    // tokens протокола. Пустые allow/deny списки сохраняют именно этот смысл.
    tokensO200kBase: tokenEncoder.encode(normalizedText, [], []).length,
    // Старое поле остаётся для совместимости JSON; это эвристика, не tokenizer.
    estimatedTokensUtf8Div4: Math.ceil(bytesUtf8 / 4),
  };
};

export const sumMeasurements = (measurements) => {
  // Суммируем независимо измеренные части, а не воображаемый объединённый prompt:
  // разделители сообщений, скрытые инструкции и framing клиента здесь неизвестны.
  const total = measurements.reduce((sum, measurement) => ({
    bytesUtf8: sum.bytesUtf8 + measurement.bytesUtf8,
    characters: sum.characters + measurement.characters,
    words: sum.words + measurement.words,
    tokensO200kBase: sum.tokensO200kBase + measurement.tokensO200kBase,
  }), { bytesUtf8: 0, characters: 0, words: 0, tokensO200kBase: 0 });

  return {
    ...total,
    estimatedTokensUtf8Div4: Math.ceil(total.bytesUtf8 / 4),
  };
};

const readMeasuredFile = async (relativePath, pluginRoot) => {
  const text = await readFile(path.join(pluginRoot, relativePath), "utf8");

  return {
    id: relativePath,
    source: relativePath,
    ...measureContextText(text),
  };
};

// MCP App-only tools are callable by the App but are not model tool schemas.
// Mixed ["model", "app"] visibility remains visible; private takes precedence.
export const isModelVisibleLocalTool = (tool) => (
  tool._meta?.["openai/visibility"] !== "private"
  && (!Array.isArray(tool._meta?.ui?.visibility) || tool._meta.ui.visibility.includes("model"))
);

const measureModelResult = (result) => measureContextText(JSON.stringify({
  structuredContent: result.structuredContent, content: result.content,
}));
const measureDuplicatedResult = (result) => measureModelResult({
  structuredContent: result.structuredContent,
  content: [{ type: "text", text: JSON.stringify(result.structuredContent) }],
});

const buildLocalResponseMeasurements = async () => {
  // Fixed synthetic content makes versions comparable without reading company
  // data, materializing files or minting hidden App capabilities.
  const proposal = { schemaVersion: 3, currentDraft: {
    proposalId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", revision: 1,
    bodyText: "Проверен итоговый материал задачи. ".repeat(200),
    contextRequest: { runId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
  } };
  const result = { provider: "local_company_context", proposal };
  const context = await handleToolCall("https://context-budget.invalid", "continue_trelio_local_action", {
    schemaVersion: 1,
    route: "proposal_context",
    parameters: {
      companySlug: "demo",
      kind: "comment",
      arguments: { runId: proposal.currentDraft.contextRequest.runId },
    },
  }, { proposalOperation: async () => result });
  const render = await buildLocalProposalRenderResult({ result, companySlug: "demo", kind: "comment", operation: "save" });
  const attachmentPayload = {
    attachmentId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", originalName: "sample.pdf",
    mimeType: "application/pdf", sizeBytes: 1024 * 1024,
    delivery: "inline-base64", dataBase64: Buffer.alloc(1024 * 1024, 97).toString("base64"),
  };
  const attachment = buildLocalAttachmentFileResult({
    result: { structuredContent: attachmentPayload }, opened: attachmentPayload,
    file: {
      localFilePath: "/private/trelio/attachment-downloads/download-ABC123/attachment.pdf",
      expiresAt: "2026-01-01T01:00:00.000Z", sizeBytes: attachmentPayload.sizeBytes, sha256: "a".repeat(64),
    },
  });
  const doctorPayload = { ok: true, configFingerprint: "a".repeat(64), toolPolicy: "all_read_only", ignoredTools: [],
    tools: Array.from({ length: 12 }, (_, index) => ({ name: `read_domain_${index}`, description: `Чтение области ${index}`,
      annotations: { readOnlyHint: true, destructiveHint: false }, inputSchema: { type: "object", required: ["query"],
        properties: { query: { type: "string", description: "Условия поиска и допустимые ограничения. ".repeat(100) } },
        additionalProperties: false },
    })),
  };
  const doctorArgs = { companySlug: "demo", skillId: "generic-skill" };
  const measureDoctor = (payload) => measureModelResult({ content: [{ type: "text", text: JSON.stringify(payload) }] });
  const instructionMirror = {
    company: { id: "11111111-1111-4111-8111-111111111111", slug: "demo", name: "Demo" },
    viewer: { memberId: "22222222-2222-4222-8222-222222222222" },
    projects: [{ id: "33333333-3333-4333-8333-333333333333", slug: "project", name: "Проект" }],
    instructions: {
      company: {
        compiledMarkdown: "Правило компании с проверенной полной формулировкой. ".repeat(320),
        company: { revisionId: "44444444-4444-4444-8444-444444444444", version: 7 },
      },
      projects: [],
      userProfile: {
        compiledMarkdown: "Предпочтение пользователя. ".repeat(120),
        profile: { revisionId: "55555555-5555-4555-8555-555555555555", version: 3 },
      },
    },
    workspaceEntries: [{
      id: "66666666-6666-4666-8666-666666666666",
      title: "Workspace",
      state: "active",
      project: { id: "33333333-3333-4333-8333-333333333333", slug: "project", name: "Проект" },
    }],
    workspaces: [],
  };
  const coldInstructions = fetchMirrorResult(
    instructionMirror,
    "workspace:66666666-6666-4666-8666-666666666666",
  );
  // Exercise the production receipt adapter, rather than treating a returned
  // nextReadArguments hint as proof that the model retained full Markdown.
  // All content/session paths below are synthetic and never read from disk.
  const localRead = { schemaVersion: 1, route: "context", parameters: {
    companySlug: "demo", operation: "native_read", nativeTool: "fetch",
    arguments: { id: "workspace:66666666-6666-4666-8666-666666666666" },
  } };
  const hookInput = { session_id: "budget-fixture", tool_use_id: "current",
    transcript_path: path.resolve("synthetic-budget-rollout.jsonl") };
  const timestamp = "2026-10-07T10:00:01.000Z";
  const call = (callId) => ({ timestamp, type: "response_item", payload: {
    type: "function_call", namespace: "mcp__trelio_remote_skills",
    name: "continue_trelio_local_action", call_id: callId, arguments: JSON.stringify(localRead),
  } });
  const delivered = { timestamp, type: "response_item", metadata: { fallback_token_limit_override: 12000 },
    payload: { type: "function_call_output", call_id: "first",
      output: [{ type: "input_text", text: JSON.stringify(coldInstructions) }] } };
  const inspect = (rows) => collectCodexInstructionHints({ rows, hookInput, input: localRead,
    header: { id: hookInput.session_id, cli_version: "0.160.0" },
    identity: { status: "local", toolName: "fetch" },
    boundary: instructionContextBoundary(hookInput, new Date("2026-10-07T10:00:00.000Z")),
  });
  const hints = inspect([call("first"), delivered, call("current")]);
  const warmInstructions = fetchMirrorResult(instructionMirror, localRead.parameters.arguments.id,
    hints.knownInstructionLayerKeys);
  const measureLocalPayload = (payload) => measureModelResult({
    content: [{ type: "text", text: JSON.stringify(payload) }],
  });
  return {
    note: "Synthetic fixtures through production result builders; hidden App _meta and local file bytes are excluded. Baselines repeat the identical structured payload in text.",
    attachmentFileBytes: attachmentPayload.sizeBytes,
    proposalContext: { duplicated: measureDuplicatedResult(context), compact: measureModelResult(context) },
    proposalRender: { duplicated: measureDuplicatedResult(render), compact: measureModelResult(render) },
    attachmentDownload: {
      duplicatedBase64: measureDuplicatedResult({ structuredContent: attachmentPayload }),
      localFile: measureModelResult(attachment),
    },
    remoteDoctor: {
      tools: doctorPayload.tools.length,
      full: measureDoctor(doctorPayload),
      catalog: measureDoctor(compactRemoteDoctorPayload(doctorPayload, doctorArgs)),
      selected: measureDoctor(compactRemoteDoctorPayload(doctorPayload, { ...doctorArgs, schemaToolName: "read_domain_0" })),
    },
    instructionReuse: {
      cold: measureLocalPayload(coldInstructions),
      warm: measureLocalPayload(warmInstructions),
      layerCount: coldInstructions.effectiveInstructions.layers.length,
      adapter: {
        verifiedLayerCount: hints.knownInstructionLayerKeys?.length ?? 0,
        coldRequest: measureContextText(JSON.stringify(localRead)),
        warmRequest: measureContextText(JSON.stringify({ ...localRead, parameters: { ...localRead.parameters,
          arguments: { ...localRead.parameters.arguments, ...hints } } })),
        codeModeHints: inspect([call("first"), { ...delivered,
          payload: { ...delivered.payload, type: "custom_tool_call_output" } }, call("current")]),
        afterCompactionHints: inspect([call("first"), delivered,
          { timestamp, type: "compacted", payload: {} }, call("current")]),
      },
    },
  };
};

export const buildPluginContextBudgetReport = async ({
  pluginRoot = defaultPluginRoot,
} = {}) => {
  // The runtime and plugin deliberately live in different repositories. The
  // report accepts the exact plugin checkout instead of recreating or vendoring
  // its model-visible files inside the runtime repository.
  const resolvedPluginRoot = path.resolve(pluginRoot);
  // A fixed fictional owner measures the full historical surface offline.
  // Live rights filtering must not make this ceiling pass by dropping tools.
  const listed = await handleLocalMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" }, {
    clientInfo: { name: "codex-mcp-client" },
    loadCatalogPermissions: async () => ({ companySkillManagement: true, companySkillAuthoring: true }),
  });
  const localTools = listed.result.tools.filter(isModelVisibleLocalTool);
  const taskRunLocalTools = localTools.filter((tool) => tool.name === TRELIO_WORKSPACE_ACTION_TOOL.name);
  if (taskRunLocalTools.length !== 1) throw new Error("Task Run local action descriptor is missing or hidden.");
  const measureTools = (tools, prefixed = false) => measureContextText(JSON.stringify(
    tools.map((tool) => prefixed ? { ...tool, description: `${AGENT_SKILL_ROUTING_INSTRUCTIONS}${tool.description ?? ""}` } : tool),
  ));
  const localResponses = await buildLocalResponseMeasurements();
  const requiredSkillFiles = await Promise.all(
    TASK_RUN_REQUIRED_SKILL_PATHS.map((relativePath) => (
      readMeasuredFile(relativePath, resolvedPluginRoot)
    )),
  );
  const proposalBundleFile = await readMeasuredFile(
    TASK_RUN_PROPOSAL_BUNDLE_PATH,
    resolvedPluginRoot,
  );
  const localCompanyContextFile = await readMeasuredFile(
    LOCAL_COMPANY_CONTEXT_PATH,
    resolvedPluginRoot,
  );
  const localProviderToolSchemas = {
    id: "local-provider-tool-schemas",
    source: "scripts/trelio-local-context.mjs#local-provider-tools",
    // Count the complete permanent local provider surface exactly as the MCP
    // server advertises it. Retired rollout aliases must not silently return
    // to the always-visible model context through this synthetic subset.
    ...measureContextText(JSON.stringify([
      TRELIO_LOCAL_ACTION_TOOL,
      TRELIO_LOCAL_PROPOSAL_RENDER_TOOL,
      TRELIO_WORKSPACE_ACTION_TOOL,
    ])),
  };
  const runtimeAgents = {
    id: "runtime-agents",
    source: "scripts/trelio-workspace.mjs#AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN",
    ...measureContextText(AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN),
  };
  const workerSkill = requiredSkillFiles[0];
  const requiredTaskRunSkills = sumMeasurements(requiredSkillFiles);
  const taskRunWithProposalBundle = sumMeasurements([
    ...requiredSkillFiles,
    proposalBundleFile,
  ]);

  return {
    schemaVersion: PLUGIN_CONTEXT_BUDGET_SCHEMA_VERSION,
    kind: "trelio-agent-workspaces-plugin-context-budget",
    tokenizer: CONTEXT_TOKENIZER,
    estimator: {
      name: "utf8-bytes-div-4",
      note: "Legacy JSON heuristic only; tokensO200kBase uses the fixed offline tokenizer. Bytes and tokens have independent regression limits.",
    },
    dimensions: {
      localTools: listed.result.tools.length,
      modelVisibleLocalTools: localTools.length,
      appOnlyLocalTools: listed.result.tools.length - localTools.length,
      taskRunLocalTools: taskRunLocalTools.length,
      requiredTaskRunSkillFiles: TASK_RUN_REQUIRED_SKILL_PATHS.length,
      proposalBundleSkillFiles: TASK_RUN_REQUIRED_SKILL_PATHS.length + 1,
    },
    layers: {
      runtimeAgents,
      workerSkill,
      requiredSkillFiles,
      proposalBundleFile,
      localCompanyContextFile,
      localProviderToolSchemas,
      localMcpInstructions: measureContextText(AGENT_SKILL_ROUTING_INSTRUCTIONS),
      modelVisibleLocalToolSchemas: measureTools(localTools),
      clientPrefixedLocalToolSchemas: measureTools(localTools, true),
      taskRunLocalToolSchemas: measureTools(taskRunLocalTools),
      clientPrefixedTaskRunLocalToolSchemas: measureTools(taskRunLocalTools, true),
    },
    localResponses,
    // Paid once after compaction, never on ordinary startup or per tool schema.
    // Keep it separate from permanent layers to expose the actual recovery cost.
    conditionalInstructions: {
      compactionRecovery: measureContextText(TRELIO_COMPACTION_RECOVERY_CONTEXT),
    },
    scenarios: {
      requiredTaskRunSkills,
      taskRunWithProposalBundle,
      requiredTaskRunPluginLayer: sumMeasurements([
        runtimeAgents,
        requiredTaskRunSkills,
      ]),
      taskRunWithProposalBundlePluginLayer: sumMeasurements([
        runtimeAgents,
        taskRunWithProposalBundle,
      ]),
      // Historical five-schema subset retained for revision comparisons. It
      // is not the complete local tools/list: the explicit local layers above
      // cover all model-visible tools and client instruction prefixes. The
      // encrypted manual remains conditional, never an ordinary Run input.
      plainCompanyTaskRunPluginLayer: sumMeasurements([
        runtimeAgents,
        requiredTaskRunSkills,
        localProviderToolSchemas,
      ]),
      encryptedCompanyTaskRunPluginLayer: sumMeasurements([
        runtimeAgents,
        requiredTaskRunSkills,
        localProviderToolSchemas,
        localCompanyContextFile,
      ]),
    },
    limits: PLUGIN_CONTEXT_BUDGET_LIMITS,
    tokenLimits: PLUGIN_CONTEXT_TOKEN_LIMITS,
  };
};

const formatNumber = (value) => new Intl.NumberFormat("ru-RU").format(value);

const formatMeasurement = (label, measurement) => (
  `${label.padEnd(42)} ${formatNumber(measurement.bytesUtf8).padStart(10)} B  `
  + `${formatNumber(measurement.tokensO200kBase).padStart(8)} tokens (o200k_base)`
);

export const formatPluginContextBudgetReport = (report) => [
  "Trelio Agent Workspaces · context budget",
  "",
  formatMeasurement("Runtime AGENTS.md", report.layers.runtimeAgents),
  formatMeasurement("After compaction: recovery reminder", report.conditionalInstructions.compactionRecovery),
  formatMeasurement("Worker SKILL.md", report.layers.workerSkill),
  formatMeasurement("Required task Run skills", report.scenarios.requiredTaskRunSkills),
  formatMeasurement(
    "Task Run skills + proposal bundle",
    report.scenarios.taskRunWithProposalBundle,
  ),
  formatMeasurement(
    "Required plugin layer",
    report.scenarios.requiredTaskRunPluginLayer,
  ),
  formatMeasurement(
    "Plugin layer + proposal bundle",
    report.scenarios.taskRunWithProposalBundlePluginLayer,
  ),
  formatMeasurement("Local provider tool schemas", report.layers.localProviderToolSchemas),
  formatMeasurement("Plain-company task Run layer", report.scenarios.plainCompanyTaskRunPluginLayer),
  formatMeasurement(
    "Encrypted-company task Run layer",
    report.scenarios.encryptedCompanyTaskRunPluginLayer,
  ),
  formatMeasurement("Local initialize instructions", report.layers.localMcpInstructions),
  formatMeasurement("All model-visible local schemas", report.layers.modelVisibleLocalToolSchemas),
  formatMeasurement("Client · prefixed local schemas", report.layers.clientPrefixedLocalToolSchemas),
  formatMeasurement("Task Run · prefixed local action", report.layers.clientPrefixedTaskRunLocalToolSchemas),
  formatMeasurement("Proposal context · duplicated", report.localResponses.proposalContext.duplicated),
  formatMeasurement("Proposal context · compact", report.localResponses.proposalContext.compact),
  formatMeasurement("Proposal card · duplicated", report.localResponses.proposalRender.duplicated),
  formatMeasurement("Proposal card · compact", report.localResponses.proposalRender.compact),
  formatMeasurement("1 MiB attachment · duplicated base64", report.localResponses.attachmentDownload.duplicatedBase64),
  formatMeasurement("1 MiB attachment · local file", report.localResponses.attachmentDownload.localFile),
  formatMeasurement("Exact read · instruction layers", report.localResponses.instructionReuse.cold),
  formatMeasurement("Exact read · reused layer keys", report.localResponses.instructionReuse.warm),
  "",
  "Local catalog excludes App-only tools. Prefixes describe a client serialization scenario, not every host.",
  "Local file bytes and these optional result fixtures are not added to a normal task Run total.",
  "Tokens: fixed o200k_base, ordinary text, sum of measured parts; not a model billing trace.",
  "JSON retains the legacy estimatedTokensUtf8Div4 heuristic separately from tokensO200kBase.",
].join("\n");

const isEntrypoint = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  const rawArguments = process.argv.slice(2);
  const pluginRootFlagIndex = rawArguments.indexOf("--plugin-root");
  const pluginRoot = pluginRootFlagIndex === -1
    ? defaultPluginRoot
    : rawArguments[pluginRootFlagIndex + 1];

  if (!pluginRoot || rawArguments.some((argument, index) => (
    argument !== "--json"
    && argument !== "--plugin-root"
    && index !== pluginRootFlagIndex + 1
  ))) {
    throw new Error("Use [--json] [--plugin-root /path/to/plugin].");
  }

  const report = await buildPluginContextBudgetReport({ pluginRoot });

  if (rawArguments.includes("--json")) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatPluginContextBudgetReport(report)}\n`);
  }
}
