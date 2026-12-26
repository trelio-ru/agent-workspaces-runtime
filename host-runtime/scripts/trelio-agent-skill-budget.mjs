// Generated portable agent skill budget. Do not edit by hand.
// Generated from trelio-ru/agent-skills/platform-skills/tools/skill-source-metadata.mjs. Do not edit by hand.
/**
 * SKILL.md keeps discovery prose and human catalog copy separate. Only the
 * explicit metadata.catalog_title/catalog_description pair may update a card;
 * legacy description/H1 can be English routing instructions, never UI copy.
 * This bounded reader accepts simple scalars/folded text, never YAML execution.
 * Unsupported or legacy documents retain the explicit draft/current card.
 * The same pure module is used by the browser and the maintainer publisher.
 */
export const readAgentSkillSourceMetadata = (source, expectedSkillId) => {
  const normalized = String(source || "").replace(/\r\n?/gu, "\n").trim();
  if (normalized.length > 200_000) return null;
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/u.exec(`${normalized}\n`);
  if (!match) return null;
  const lines = match[1].split("\n");
  const scalar = value => {
    const text = value.trim();
    if (text.startsWith('"')) {
      try { const parsed = JSON.parse(text); return typeof parsed === "string" ? parsed : null; }
      catch { return null; }
    }
    if (text.startsWith("'")) return /^'(?:[^']|'')*'$/u.test(text) ? text.slice(1, -1).replaceAll("''", "'") : null;
    if (!text || /^[!&*[{|>#]/u.test(text) || /^(?:true|false|null|~)$/iu.test(text)) return null;
    return text.replace(/\s+#.*$/u, "");
  };
  const field = (key, scope = lines) => {
    const indexes = scope.flatMap((line, index) => line.startsWith(`${key}:`) ? [index] : []);
    if (indexes.length !== 1) return null;
    const index = indexes[0];
    const value = scope[index].slice(key.length + 1).trim();
    if (/^[>|][-+]?$/u.test(value)) {
      const continuation = [];
      for (let i = index + 1; i < scope.length && /^(?:\s|$)/u.test(scope[i]); i += 1) {
        continuation.push(scope[i].trim());
      }
      return continuation.join(value.startsWith(">") ? " " : "\n").trim();
    }
    return scalar(value);
  };
  const id = field("name");
  const blocks = lines.flatMap((line, index) => line.startsWith("metadata:") ? [index] : []);
  if (blocks.length !== 1 || lines[blocks[0]].trim() !== "metadata:") return null;
  const metadata = [];
  for (let i = blocks[0] + 1; i < lines.length; i += 1) {
    if (lines[i] && !/^\s/u.test(lines[i])) break;
    if (lines[i] && !lines[i].startsWith("  ")) return null;
    metadata.push(lines[i].slice(2));
  }
  // Match the API normalizer before hashing a publication plan. Never fall
  // back to the agent's technical description or a guessed Markdown heading.
  const description = field("catalog_description", metadata)?.trim();
  const title = field("catalog_title", metadata)?.trim();
  if (!id || (expectedSkillId !== undefined && id !== expectedSkillId) || !description || description.length > 10_000 || !title || title.length > 255) return null;
  return { title, description };
};

/** Catalog presentation is not executable/discovery instruction text. Remove
 * only a validated explicit pair, preserving technical description, body and
 * unrelated metadata. Legacy/unsupported sources remain byte-for-byte intact.
 * This projection is shared by publishers, pre-encryption and budget reports. */
export const stripAgentSkillCatalogMetadata = (source) => {
  if (!readAgentSkillSourceMetadata(source)) return source;
  const text = String(source).trim();
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text);
  if (!match) return source;
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const header = match[1].split(/\r?\n/u);
  const start = header.findIndex(line => line === "metadata:");
  let end = start + 1;
  while (end < header.length && (!header[end] || /^\s/u.test(header[end]))) end += 1;
  const retained = [];
  for (let index = start + 1; index < end; index += 1) {
    if (/^  catalog_(?:title|description):/u.test(header[index])) {
      // Folded continuations belong to this field, never the next mapping key.
      while (index + 1 < end && /^(?:    |$)/u.test(header[index + 1])) index += 1;
    } else retained.push(header[index]);
  }
  const keepBlock = retained.some(line => line.trim() && !line.trim().startsWith("#"));
  const nextHeader = [...header.slice(0, start), ...(keepBlock ? ["metadata:", ...retained] : []), ...header.slice(end)];
  return ["---", ...nextHeader, "---"].join(newline)
    + (match[0].endsWith("\n") ? newline : "") + text.slice(match[0].length);
};

/**
 * One portable policy for publication and final model delivery. UTF-8 bytes,
 * rather than string.length or tokenizer guesses, account for Cyrillic and
 * emoji consistently in Node, browser E2EE and the generated local host copy.
 */
export const AGENT_SKILL_INSTRUCTIONS_MAX_BYTES = 16 * 1024;
export const AGENT_SKILL_MCP_MAX_RESULT_BYTES = 40_000;

/** @param {string} value */
export const agentSkillUtf8Bytes = (value) => new TextEncoder().encode(value).byteLength;

export class AgentSkillInstructionBudgetError extends Error {
  code = "AGENT_SKILL_INSTRUCTIONS_TOO_LARGE";
  /** @param {number} actualBytes */
  constructor(actualBytes) {
    super(`Основная инструкция навыка занимает ${actualBytes} байт; предел – 16384 байта (16 КиБ UTF-8). Вынесите подробные сценарии в доступные документы, сохранив обязательные правила безопасности.`);
    this.actualBytes = actualBytes;
    this.maximumBytes = AGENT_SKILL_INSTRUCTIONS_MAX_BYTES;
  }
}

/** Existing immutable releases are never normalized by this publication guard.
 * @param {string} value
 */
export const normalizeAgentSkillInstructions = (value) => {
  const normalized = stripAgentSkillCatalogMetadata(value).trim();
  const bytes = agentSkillUtf8Bytes(normalized);
  if (bytes > AGENT_SKILL_INSTRUCTIONS_MAX_BYTES) throw new AgentSkillInstructionBudgetError(bytes);
  return normalized;
};

/** Measure the complete serialized envelope visible to tools, without hidden
 * App metadata. Unknown visible fields and repeated/escaped JSON count too.
 * @param {unknown} result
 */
export const measureAgentSkillMcpResultBytes = (result) => {
  if (result && typeof result === "object" && !Array.isArray(result)) {
    const { _meta: _hidden, ...visible } = /** @type {Record<string, unknown>} */ (result);
    return agentSkillUtf8Bytes(JSON.stringify(visible));
  }
  return agentSkillUtf8Bytes(JSON.stringify(result) ?? "null");
};

/** Final read guard: never return a runtime action beside incomplete authority.
 * This also covers old immutable releases, personal rules and future fields.
 * The original result remains untouched; oversized text is not truncated.
 * @param {string} toolName
 * @param {unknown} result
 * @param {boolean} textCompatibility A trusted delivery mode, not a tool argument.
 */
export const enforceAgentSkillMcpBudget = (toolName, result, textCompatibility = false) => {
  if (toolName !== "get_agent_skill" || !result || typeof result !== "object"
    || /** @type {Record<string, unknown>} */ (result).isError === true) return result;
  let actualBytes = measureAgentSkillMcpResultBytes(result);
  if (actualBytes <= AGENT_SKILL_MCP_MAX_RESULT_BYTES) return result;
  if (textCompatibility) {
    const { structuredContent, ...textResult } = /** @type {Record<string, unknown>} */ (result);
    const json = JSON.stringify(structuredContent);
    // The compatibility client reads TextContent. Drop only a proven second
    // copy, after projection/hydration. Independent text, media and App
    // metadata stay on the envelope, and the single-copy wire size is rechecked.
    if (typeof json === "string" && Array.isArray(textResult.content)
      && textResult.content.some((block) => block?.type === "text" && block.text === json)) {
      actualBytes = measureAgentSkillMcpResultBytes(textResult);
      if (actualBytes <= AGENT_SKILL_MCP_MAX_RESULT_BYTES) return textResult;
    }
  }
  const payload = {
    code: "AGENT_SKILL_RESPONSE_TOO_LARGE",
    actualBytes,
    maximumBytes: AGENT_SKILL_MCP_MAX_RESULT_BYTES,
    message: "Полный ответ навыка превышает 40000 байт. Инструкции не обрезаны и исполнение не разрешено этим ответом. Издателю нужно сократить основную инструкцию или служебные данные; подробные сценарии должны оставаться доступными отдельно.",
  };
  return { isError: true, structuredContent: payload, content: [{ type: "text", text: JSON.stringify(payload) }] };
};

/** Publisher-owned discovery prose, shared by server and browser encryption.
 * ASCII English keeps the always-on layer small; searchTerms remain multilingual.
 * This is a capability description, never a replacement for skill authority.
 */
export const AGENT_SKILL_ROUTING_SUMMARY_MAX_CHARS = 180;

/** @param {unknown} value */
export const normalizeAgentSkillRoutingSummary = (value) => {
  if (typeof value !== "string") throw new Error("routingSummary is required.");
  const normalized = value.trim();
  if (normalized.length < 12 || normalized.length > AGENT_SKILL_ROUTING_SUMMARY_MAX_CHARS
    || !/^[\x20-\x7e]+$/u.test(normalized) || /~e1:|https?:\/\//iu.test(normalized)) {
    throw new Error("routingSummary must be one English capability sentence (12–180 ASCII characters), without URLs or markers.");
  }
  return normalized;
};

// Shared by publication validators and the local signed host. The marker is
// itself an ordinary hashed package file, so existing package formats and
// encrypted envelopes need no new fields.
export const AGENT_SKILL_GUIDES_FILE = "trelio-instruction-guides.json";
export const AGENT_SKILL_GUIDES_MINIMUM_HOST = "3.35.0";
export const AGENT_SKILL_MAX_GUIDE_PARTS = 64;
export const AGENT_SKILL_MAX_GUIDE_BYTES = 16 * 1024;

const guidePathPattern = /^(?:(?:scripts\/)?instruction-guides\/part-[0-9]{2}\.md|references\/[a-zA-Z0-9_-]{1,96}\.md)$/u;
const invalid = () => new Error("Invalid signed skill instruction guides declaration.");
const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export const decodeSkillInstructionGuide = (bytes) => strictUtf8.decode(bytes);

/**
 * Select only declared, portable Markdown files in the immutable package.
 * readBytes reads an already verified package member, never a filesystem path
 * or an output from a provider process. Encrypted callers can clear their
 * temporary bytes after the synchronous reader returns.
 * @template {{path: string, mode: number}} File
 * @param {readonly File[]} files
 * @param {(file: File) => Uint8Array} readBytes
 * @returns {string[] | null}
 */
export const readSignedSkillInstructionGuides = (files, readBytes) => {
  const marker = files.find(file => file.path === AGENT_SKILL_GUIDES_FILE);
  if (!marker) return null;
  const declarationBytes = readBytes(marker);
  if (marker.mode !== 0o644 || declarationBytes.byteLength > 8 * 1024) throw invalid();
  let declaration;
  try {
    declaration = JSON.parse(strictUtf8.decode(declarationBytes));
  } catch {
    throw invalid();
  }
  if (!declaration || typeof declaration !== "object" || Array.isArray(declaration)
    || Object.keys(declaration).length !== 2 || declaration.schemaVersion !== 1
    || !Array.isArray(declaration.files) || declaration.files.length < 1
    || declaration.files.length > AGENT_SKILL_MAX_GUIDE_PARTS
    || new Set(declaration.files).size !== declaration.files.length) throw invalid();

  const byPath = new Map(files.map(file => [file.path, file]));
  return declaration.files.map(relativePath => {
    if (typeof relativePath !== "string" || !guidePathPattern.test(relativePath)) throw invalid();
    const file = byPath.get(relativePath);
    if (!file || file.mode !== 0o644) throw invalid();
    const bytes = readBytes(file);
    if (!bytes.byteLength || bytes.byteLength > AGENT_SKILL_MAX_GUIDE_BYTES) throw invalid();
    // Control characters could inflate the paged JSON beyond the MCP output
    // bound. Ordinary Markdown whitespace (tab, CR and LF) stays byte-exact.
    if (bytes.some(byte => byte < 32 && byte !== 9 && byte !== 10 && byte !== 13)) throw invalid();
    try {
      strictUtf8.decode(bytes);
    } catch {
      throw invalid();
    }
    return relativePath;
  });
};

// Portable admission for new releases. The browser and paired host have the
// last opportunity to inspect plaintext before encryption. The signed host
// consumes these exact bytes through build-agent-skill-budget.mjs. Neither the
// backend nor the browser executes, imports or probes an uploaded package.
export const SKILL_DIAGNOSTIC_CONTRACT = "trelio.skill-diagnostic/v1";
export const SKILL_DIAGNOSTIC_FILE = "trelio-diagnostics.json";

// These are portable failure scenarios, independent of provider or language.
// Their exact codes must also belong to the telemetry vocabulary. Arbitrary
// provider text, a generic refusal or one repeated example cannot stand in
// for evidence of eight different failures.
export const SKILL_DIAGNOSTIC_CASES = Object.freeze({
  missing_dependency: "SKILL_DEPENDENCY_MISSING",
  access_denied: "SKILL_ACCESS_DENIED",
  expired_session: "SKILL_SESSION_EXPIRED",
  provider_5xx: "SKILL_HTTP_5XX",
  timeout: "SKILL_REQUEST_TIMEOUT",
  malformed_result: "SKILL_RESULT_MALFORMED",
  process_failure: "SKILL_PROCESS_START_FAILED",
  ambiguous_mutation: "SKILL_MUTATION_REPLY_LOST",
});

const diagnosticObject = (value, required, optional = []) =>
  value !== null && typeof value === "object" && !Array.isArray(value)
  && required.every(key => Object.hasOwn(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const diagnosticId = value => typeof value === "string" && /^[A-Z][A-Z0-9_]{1,79}$/u.test(value);
const diagnosticVersion = value => typeof value === "string" && /^\d+\.\d+\.\d+$/u.test(value);

/** Validate exactly the value-free JSON envelope. The caller still has to
 * check code membership before projecting a reason into global telemetry.
 * Unknown business outcome and unknown technical cause are distinct facts. */
export const isSkillDiagnostic = value => {
  if (!diagnosticObject(value, ["contract", "code", "category", "operationKind", "operation",
    "stage", "outcome", "checks", "evidence", "versions", "recovery"])) return false;
  const { category, operationKind, operation, stage, outcome, checks, evidence, versions, recovery } = value;
  return value.contract === SKILL_DIAGNOSTIC_CONTRACT && diagnosticId(value.code)
    && ["setup", "access", "validation", "runtime", "provider", "unsupported", "unknown"].includes(category)
    && ["read", "write"].includes(operationKind)
    && typeof operation === "string" && /^[a-z][a-z0-9_-]{0,79}$/u.test(operation)
    && ["preflight", "startup", "connection", "authentication", "request", "response", "verification", "cleanup", "unknown"].includes(stage)
    && ["not_dispatched", "confirmed_failed", "confirmed_succeeded", "unknown"].includes(outcome)
    && (outcome !== "confirmed_succeeded" || stage === "cleanup" || stage === "verification")
    && Array.isArray(checks) && checks.length <= 32
    && checks.every(check => diagnosticObject(check, ["check", "result"], ["code"])
      && diagnosticId(check.check) && ["passed", "failed", "not_checked"].includes(check.result)
      && (!Object.hasOwn(check, "code") || diagnosticId(check.code)))
    && diagnosticObject(evidence, [], ["httpStatus", "exitCode", "timedOut"])
    && (!Object.hasOwn(evidence, "httpStatus")
      || Number.isInteger(evidence.httpStatus) && evidence.httpStatus >= 400 && evidence.httpStatus <= 599)
    && (!Object.hasOwn(evidence, "exitCode")
      || Number.isInteger(evidence.exitCode) && evidence.exitCode >= 0 && evidence.exitCode <= 255)
    && (!Object.hasOwn(evidence, "timedOut") || typeof evidence.timedOut === "boolean")
    && diagnosticObject(versions, ["skill", "host", "platform"]) && diagnosticVersion(versions.skill)
    && (versions.host === null || diagnosticVersion(versions.host))
    && ["darwin", "win32", "linux", "unknown"].includes(versions.platform)
    && diagnosticObject(recovery, ["action", "retry", "diagnosticComplete"])
    && ["configure", "request_access", "read_status", "update", "retry_read", "report", "none"].includes(recovery.action)
    && ["forbidden", "read_only", "idempotent"].includes(recovery.retry)
    && typeof recovery.diagnosticComplete === "boolean"
    && (operationKind !== "write" || outcome !== "unknown" || recovery.retry === "forbidden")
    && (recovery.retry !== "idempotent" || checks.some(c => c.check === "IDEMPOTENCY" && c.result === "passed"));
};

// Only fixed labels enter validation errors. Malformed UTF-8/JSON, offending
// keys, test objects and company instructions never appear in error messages.
const diagnosticError = label => new Error("Skill diagnostics require trelio.skill-diagnostic/v1: " + label);
const diagnosticJson = (source, label) => {
  try { return JSON.parse(source); } catch { throw diagnosticError(label); }
};
const diagnosticSteps = steps => Array.isArray(steps) && steps.length > 0
  && steps.every(step => typeof step === "string" && step.trim().length > 0);

export const assertSkillDiagnosticInstructions = (instructionsMarkdown, remoteMcp) => {
  const label = remoteMcp ? "trelio-diagnostics with host and provider checks" : "trelio-diagnostics with Markdown checks";
  const lines = instructionsMarkdown.split(/\r?\n/u);
  const fence = "\x60\x60\x60", tag = fence + "trelio-diagnostics";
  const start = lines.indexOf(tag);
  const end = lines.indexOf(fence, start + 1);
  if (start === -1 || end === -1 || start !== lines.lastIndexOf(tag)) throw diagnosticError(label);
  const declaration = diagnosticJson(lines.slice(start + 1, end).join("\n"), label);
  const keys = remoteMcp ? ["host", "provider"] : ["checks"];
  if (!diagnosticObject(declaration, ["contract", "mode", "readOnly", ...keys])
    || declaration.contract !== SKILL_DIAGNOSTIC_CONTRACT || declaration.readOnly !== true
    || declaration.mode !== (remoteMcp ? "remote_mcp" : "markdown")
    || !keys.every(key => diagnosticSteps(declaration[key]))) throw diagnosticError(label);
};

export const assertSkillDiagnosticPackage = runtimePackage => {
  // All callers already verified the signed package paths and member hashes.
  // Bound this additional decode separately from the 64 MiB package limit.
  const file = runtimePackage.files.find(member => member.path === SKILL_DIAGNOSTIC_FILE);
  if (!file || file.mode !== 0o644 || file.contentBase64.length > 4 * Math.ceil(64 * 1024 / 3)) {
    throw diagnosticError(SKILL_DIAGNOSTIC_FILE);
  }
  let declaration;
  try {
    const bytes = Uint8Array.from(atob(file.contentBase64), ch => ch.charCodeAt(0));
    try {
      if (bytes.length > 64 * 1024) throw diagnosticError(SKILL_DIAGNOSTIC_FILE);
      declaration = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } finally { bytes.fill(0); }
  } catch { throw diagnosticError(SKILL_DIAGNOSTIC_FILE); }

  if (!diagnosticObject(declaration, ["contract", "mode", "tests", "readOnly", "redaction", "bounded"])
    || declaration.contract !== SKILL_DIAGNOSTIC_CONTRACT || !["doctor", "diagnose"].includes(declaration.mode)
    || declaration.readOnly !== true || declaration.redaction !== true || declaration.bounded !== true
    || !diagnosticObject(declaration.tests, Object.keys(SKILL_DIAGNOSTIC_CASES))) {
    throw diagnosticError(SKILL_DIAGNOSTIC_FILE);
  }
  for (const [scenario, code] of Object.entries(SKILL_DIAGNOSTIC_CASES)) {
    const result = declaration.tests[scenario];
    // Every executable has a process boundary and a result parser. Requiring
    // real samples there prevents an all-N/A report. A read-only skill can
    // legitimately have no mutation, an offline one no HTTP service, etc.
    if (scenario !== "process_failure" && scenario !== "malformed_result"
      && diagnosticObject(result, ["notApplicable"]) && typeof result.notApplicable === "string"
      && result.notApplicable.trim().length > 0) continue;
    if (!isSkillDiagnostic(result) || result.code !== code
      || result.versions.skill !== runtimePackage.skill.runtimeVersion
      || result.stage === "unknown" || result.category === "unknown" || !result.recovery.diagnosticComplete
      || !result.checks.some(check => check.result === "failed")
      || (scenario === "provider_5xx" && !(result.evidence.httpStatus >= 500))
      || (scenario === "timeout" && result.evidence.timedOut !== true)
      || (scenario === "ambiguous_mutation" && (result.operationKind !== "write" || result.outcome !== "unknown"))) {
      throw diagnosticError(SKILL_DIAGNOSTIC_FILE + " / " + scenario);
    }
  }
};

/** @param {{instructionsMarkdown: string, remoteMcp: boolean, runtimePackage?: {skill: {runtimeVersion: string}, files: {path: string, mode: number, contentBase64: string}[]} | null}} input */
export const assertSkillPublicationDiagnostics = ({ instructionsMarkdown, remoteMcp, runtimePackage }) => {
  if (runtimePackage) assertSkillDiagnosticPackage(runtimePackage);
  // Combined platform releases must cover both independently failing paths.
  if (!runtimePackage || remoteMcp) assertSkillDiagnosticInstructions(instructionsMarkdown, remoteMcp);
};
