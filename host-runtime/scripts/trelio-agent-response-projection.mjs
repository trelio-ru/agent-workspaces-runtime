// Generated portable Trelio response contract. Do not edit by hand.
import { AGENT_SKILL_GUIDES_FILE } from "./trelio-agent-skill-budget.mjs";
const AGENT_SKILL_CAPTCHA_INSTRUCTIONS = [
    "When CAPTCHA appears in any current or future Agent Skill, call request_user_approval with the exact current skillId and action=captcha.solve, even if the skill's signed instructions never mention CAPTCHA.",
    "For CAPTCHA in a plain browser outside a skill, call the same tool with action=captcha.solve and a fresh browser:<UUIDv4> (lowercase) as skillId. Keep the reference associated with this exact browser session, tab, challenge origin and challenge in the current client context. Never reuse it for another challenge or send browser identifiers or site data in the request.",
    "Proceed only after the response has type=user_approval, decision=approved, approved=true and the same skillId/action. Stay in the same skill, account, provider flow and session, or verify the original browser session, tab, origin and challenge before proceeding. Solve only the standard controls presented by the current site. Do not ask the user again or switch to another search, provider or skill merely because CAPTCHA appeared.",
    "This approval covers CAPTCHA solving only, never login, sending, payment or another mutation. Never put CAPTCHA images or text, URLs, cookies or tokens in the approval exchange; never use a third-party solver or bypass the site's protection.",
    "If approval is declined or unavailable, use ordinary manual handoff in the original surface. Discard the browser approval if its context changes or cannot be verified. Independent browser or tool permissions still apply. If the outcome is unknown, use read-back in the original surface before any further action; never replay or switch providers automatically.",
].join(" ");
const AGENT_SKILL_BROWSER_INPUT_INSTRUCTIONS = "Browser skills with type-text: read authorized work text from the source window. Focus the destination field in the selected skill and account. Within the skill's input limit, pass the entire text, preserving line breaks, in one type-text call with the fresh frameId and the declared text parameter. Use protected input for passwords, codes and other secrets. Verify the inserted text before a separately authorized send or save.";
import { createHash, createHmac } from "node:crypto";
export const MCP_RESPONSE_PROJECTION_VERSION = 4;
// Remote host reads at most 4 MiB including the JSON-RPC envelope and
// framing. Keep space for that framing and measure the *serialized* result
// after delivery selection, including escaped and duplicated text.
export const MCP_READ_RESULT_MAX_BYTES = 4 * 1024 * 1024 - 16 * 1024;
export const MCP_REGISTRY_ROW_PAGE_BYTES = 256 * 1024;
const MCP_READ_PAGE_MAX_CHARACTERS = 4096;
export const MCP_READ_PAGE_CURSOR_PATTERN = /^([0-9a-f]{64})\.([1-9][0-9]{0,9})$/u;
export const MCP_RESULT_PAGE_TOOLS = new Set([
    "fetch", "get_registry", "get_contact", "get_knowledge_base_page", "get_regular_work",
    "get_meeting", "get_meeting_source", "get_task_activity", "get_task_sections",
    "get_workspace", "get_agent_workspace", "get_agent_workspace_by_scope",
    "get_project_meta", "get_task_create_meta", "get_agent_instructions",
    "list_recent_activity", "list_company_activity", "list_project_objects",
    "list_projects", "list_project_tasks", "list_my_tasks", "list_notifications",
    "read_messenger", "list_contacts", "list_regular_work", "list_agent_workspace_revisions", "list_registries",
    "list_workspaces", "get_agent_workspace_file", "read_workspace_revision_file", "download_attachment",
]);
const serializedBytes = (json) => Buffer.byteLength(json, "utf8");
/** A continuation is a new ordinary read. This layer sees only its already
 * authorized result and never caches payloads, dispatches tools or grants
 * access. The revision covers the entire projected result, so reordered or
 * changed content cannot be joined to an older page. */
export const boundMcpReadResult = (toolName, result, rawCursor, options = {}) => {
    const envelope = record(result);
    if (!envelope || envelope.isError === true)
        return result;
    const encoded = JSON.stringify(result);
    if (rawCursor === undefined && serializedBytes(encoded) <= MCP_READ_RESULT_MAX_BYTES)
        return result;
    const failure = (code, message) => ({ isError: true,
        structuredContent: { code, retryable: false }, content: [{ type: "text", text: message }] });
    // Only a reviewed data read can be replayed by the caller. Never transform
    // hidden App state, resource blocks, action grants or independent media.
    const pageable = options.pageable !== false && MCP_RESULT_PAGE_TOOLS.has(toolName)
        && !own(envelope, "_meta") && Array.isArray(envelope.content)
        && envelope.content.every(block => record(block)?.type === "text" && !own(record(block), "_meta"));
    if (!pageable)
        return failure("MCP_READ_RESULT_TOO_LARGE", "This read exceeds the MCP delivery limit. Request a smaller page or select only the required fields.");
    // Prefer one canonical payload. Verified transport summaries and exact
    // duplicate TextContent may be recreated by the caller after assembly.
    const content = envelope.content;
    const structured = record(envelope.structuredContent);
    let contentsOnly = structured;
    if (content.length === 1 && typeof content[0]?.text === "string") {
        try {
            const text = JSON.parse(content[0].text);
            if (!structured)
                contentsOnly = text;
            else if (!equal(text, structured) && !["trelio-structured-content-summary", "trelio-local-structured-content-summary"]
                .includes(String(record(text)?.kind)))
                contentsOnly = envelope;
        }
        catch {
            contentsOnly = envelope;
        }
    }
    else {
        contentsOnly = envelope;
    }
    const body = JSON.stringify(contentsOnly ?? envelope);
    const hash = options.localKey ? createHmac("sha256", options.localKey) : createHash("sha256");
    const revision = hash.update(toolName).update("\0").update(body).digest("hex");
    const cursor = typeof rawCursor === "string" ? MCP_READ_PAGE_CURSOR_PATTERN.exec(rawCursor) : null;
    const offset = cursor ? Number(cursor[2]) : 0;
    if (rawCursor !== undefined && (cursor?.[1] !== revision || offset >= body.length
        || /[\udc00-\udfff]/u.test(body[offset] ?? ""))) {
        return failure("MCP_READ_PAGE_CHANGED", "The read changed or its cursor is invalid. Repeat the original read without responsePage.");
    }
    const start = offset;
    let end = Math.min(start + MCP_READ_PAGE_MAX_CHARACTERS, body.length);
    // Offsets are UTF-16 indices in the serialized text. A split is never
    // allowed between the two code units of a supplementary character.
    if (/[\udc00-\udfff]/u.test(body[end] ?? ""))
        end--;
    const resultPage = {
        schemaVersion: 1,
        responseKind: "mcp_read_page",
        tool: toolName,
        encoding: "json-text",
        revision,
        offset: start,
        totalCharacters: body.length,
        text: body.slice(start, end),
        nextPage: end === body.length ? null : `${revision}.${end}`,
        instruction: options.localKey
            ? "Repeat the same local read, keeping its arguments. Copy nextPage into the local continuation parameters.responsePage. Join text in order and parse JSON after the last page."
            : "Repeat the same tool with the same arguments and put nextPage in responsePage. Join text in order and parse JSON after the last page.",
    };
    return { structuredContent: resultPage, content: [{ type: "text", text: JSON.stringify(resultPage) }] };
};
/** Prefer complete rows and the ordinary row-offset API. If even the first
 * row exceeds the soft target, retain it verbatim for the exact response
 * continuation; silently dropping cells or advancing past it would be loss. */
export const boundMcpRegistryRows = (payload) => {
    const page = record(payload.page);
    const rows = payload.rows;
    if (!page || typeof page.offset !== "number" || typeof page.total !== "number" || !Array.isArray(rows))
        return payload;
    let bytes = 2;
    let count = 0;
    for (const row of rows) {
        const rowBytes = serializedBytes(JSON.stringify(row)) + 1;
        if (count > 0 && bytes + rowBytes > MCP_REGISTRY_ROW_PAGE_BYTES)
            break;
        bytes += rowBytes;
        count++;
    }
    if (count === rows.length)
        return payload;
    return {
        ...payload,
        rows: rows.slice(0, count),
        page: { ...page, limit: count, requestedLimit: page.requestedLimit ?? page.limit,
            nextOffset: page.offset + count, limitedByBytes: true },
    };
};
/**
 * Compatibility for a host which forwards only TextContent to its model.
 * Apply AFTER semantic projection/local hydration. Only structuredContent is
 * serialized: root _meta may contain App state and one-use capabilities, and
 * must never become model text. Other clients keep their exact previous bytes.
 * This is delivery selection, not runtime/model attestation or new authority.
 */
export const deliverMcpStructuredText = (result, enabled = false) => {
    const source = record(result);
    if (!enabled || !source || !own(source, "structuredContent")
        || !Array.isArray(source.content))
        return result;
    const serialized = JSON.stringify(source.structuredContent);
    if (typeof serialized !== "string")
        return result;
    // Idempotent even when another boundary already provided the JSON block.
    if (source.content.some((block) => record(block)?.type === "text"
        && record(block)?.text === serialized))
        return result;
    const only = source.content.length === 1 ? record(source.content[0]) : null;
    let summary = false;
    if (only?.type === "text" && typeof only.text === "string"
        && Object.keys(only).every((key) => key === "type" || key === "text")) {
        try {
            const parsed = record(JSON.parse(only.text));
            summary = ["trelio-structured-content-summary", "trelio-local-structured-content-summary"].includes(String(parsed?.kind));
        }
        catch { /* Independent prose is preserved alongside the payload. */ }
    }
    const text = { type: "text", text: serialized };
    return {
        ...source,
        content: only && summary ? [text] : [...source.content, text],
    };
};
export const MCP_RESPONSE_DETAIL_TOOLS = new Set([
    "get_contact", "get_registry", "get_knowledge_base_page", "get_project_meta",
    "get_task_create_meta", "get_regular_work", "list_recent_activity", "list_agent_skills",
    "get_agent_skill", "get_agent_workspace", "get_agent_workspace_by_scope",
    "list_agent_secrets", "get_agent_instructions", "get_workspace", "fetch",
    "list_company_activity",
]);
export const MCP_RESPONSE_FIELD_TOOLS = {
    get_contact: ["richText", "options"],
    get_project_meta: ["workflowOptions", "taskCustomFields", "taskTemplates", "members", "memberGroups"],
    get_registry: ["richText", "history", "comments", "commentsPagination", "mentionableMembers"],
    get_knowledge_base_page: ["richText", "pages"],
    get_regular_work: ["richText", "history", "preparation", "options", "mentionableMembers"],
    list_recent_activity: ["feeds", "filterOptions"],
};
// These two project reads resolve the same current authority for the same
// authenticated member. The caller may reuse that immutable payload across the
// pair, but only while the exact revision key and the full previous bytes still
// exist in the current model context.
export const MCP_EFFECTIVE_INSTRUCTION_REUSE_TOOLS = new Set([
    "get_agent_instructions",
    "get_workspace",
    "fetch",
    "get_project_meta",
    "get_task_create_meta",
]);
export const MCP_AGENT_SKILL_SECTION_NAMES = [
    "instructions", "connection", "execution", "publication",
];
const record = (value) => (value !== null && typeof value === "object" && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
    ? value : null);
const own = (value, key) => Object.hasOwn(value, key);
const mapArray = (value, project) => (Array.isArray(value) ? value.map(project) : value);
const mapFields = (value, fields) => {
    const source = record(value);
    if (!source)
        return value;
    const result = { ...source };
    for (const [key, project] of Object.entries(fields)) {
        if (own(source, key))
            result[key] = project(source[key]);
    }
    return result;
};
const list = (project) => (value) => mapArray(value, project);
const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const stringArray = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);
// Явный набор смысловых полей человека/группы. Если service добавит неизвестное
// поле, сохраняем весь объект: новый смысл нельзя потерять молча. Budget fixtures
// на настоящих builders заметят возврат оформления и потребуют классификации.
const PERSON_FIELDS = new Set([
    "id", "memberId", "userId", "groupId", "displayName", "userDisplayName",
    "displayNameOverride", "username", "name", "profileNote", "lastSeenAt",
    "companyRole", "projectRole", "role", "entityType", "memberCount",
    "isPlaceholder", "isActive", "availability", "permissions", "profilePath",
    "absence", "substitution", "status", "canSelect", "disabledReason",
    "avatarUrl", "initials", "color", "members",
]);
export const projectMcpPerson = (value) => {
    const person = record(value);
    if (!person || Object.keys(person).some((key) => !PERSON_FIELDS.has(key)))
        return value;
    const result = Object.fromEntries(Object.entries(person).filter(([key]) => (key !== "avatarUrl" && key !== "initials" && key !== "color")));
    // Effective name уже сформирован canonical member builder. Удалять отличающееся
    // исходное имя нельзя: оно может объяснять совпадение поиска или различать людей.
    // Null/false в профильных заметках, доступе и состоянии сохраняются буквально.
    for (const key of ["userDisplayName", "displayNameOverride"]) {
        if (typeof result.displayName === "string" && result[key] === result.displayName)
            delete result[key];
    }
    if (Array.isArray(result.members))
        result.members = result.members.map(projectMcpPerson);
    return result;
};
const person = projectMcpPerson;
const persons = list(person);
const control = (value) => mapFields(value, { createdBy: person });
const attachment = (value) => mapFields(value, { uploadedBy: person, deletedBy: person });
const memberLink = (value) => mapFields(value, { member: person });
const comment = (value) => {
    const source = record(mapFields(value, { author: person, createdBy: person, actor: person }));
    if (!source)
        return value;
    const { avatarUrl: _avatar, initials: _initials, ...result } = source;
    // content/entries содержат пользовательский rich text и immutable audit.
    // Их поля и прошлые значения сохраняются, даже если они похожи на UI metadata.
    return result;
};
const checklist = (value) => mapFields(value, {
    createdBy: person,
    items: list((item) => mapFields(item, { createdBy: person, completedBy: person, assignee: person })),
});
const task = (value) => mapFields(value, {
    assignee: person, assignees: persons, createdBy: person, participants: persons, participantGroups: persons,
    availableMembers: persons, availableMemberGroups: persons, mentionableMembers: persons,
    controls: list(control), comments: list(comment), checklists: list(checklist),
    attachments: list(attachment), deletedAttachments: list(attachment),
    subscriptions: list(memberLink), substitution: (item) => mapFields(item, { member: person }),
});
const TASK_LIST_ENTITY_FIELDS = {
    project: "projects",
    status: "statuses",
    createdBy: "actors",
    assignee: "actors",
};
/**
 * Списки задач повторяют один и тот же project/status/member DTO десятки раз.
 * Словарь остаётся полностью обратимым: в него попадает exact projected JSON,
 * а строка получает zero-based ref. Неизвестные поля сущности не теряются.
 */
const projectTaskListPayload = (value) => {
    if (!Array.isArray(value.tasks) || value.tasks.length < 2 || record(value.taskListEntities)) {
        return value;
    }
    const topLevelCompany = record(value.company);
    const topLevelProject = record(value.project);
    const dictionaries = {
        projects: [],
        statuses: [],
        actors: [],
    };
    const indexes = {
        projects: new Map(),
        statuses: new Map(),
        actors: new Map(),
    };
    const intern = (dictionaryName, entity) => {
        const serialized = JSON.stringify(entity);
        const dictionaryIndex = indexes[dictionaryName];
        const dictionary = dictionaries[dictionaryName];
        const existing = dictionaryIndex.get(serialized);
        if (existing !== undefined)
            return existing;
        const index = dictionary.length;
        dictionary.push(entity);
        dictionaryIndex.set(serialized, index);
        return index;
    };
    const sharedTaskFields = new Set();
    const tasks = value.tasks.map((rawTask) => {
        const source = record(rawTask);
        if (!source)
            return rawTask;
        const result = { ...source };
        // Company/project already present on the envelope are the canonical value
        // for rows with the exact same bytes. A mismatch remains inline fail-safe.
        if (own(source, "company") && topLevelCompany && equal(source.company, topLevelCompany)) {
            delete result.company;
            sharedTaskFields.add("company");
        }
        if (own(source, "project") && topLevelProject && equal(source.project, topLevelProject)) {
            delete result.project;
            sharedTaskFields.add("project");
        }
        for (const [field, dictionaryName] of Object.entries(TASK_LIST_ENTITY_FIELDS)) {
            if (!own(result, field) || source[field] === null || !record(source[field]))
                continue;
            result[`${field}Ref`] = intern(dictionaryName, source[field]);
            delete result[field];
        }
        if (Array.isArray(source.participants) && source.participants.every((item) => record(item))) {
            result.participantRefs = source.participants.map((item) => intern("actors", item));
            delete result.participants;
        }
        return result;
    });
    const taskListEntities = Object.fromEntries(Object.entries(dictionaries).filter(([, entities]) => entities.length > 0));
    const candidate = {
        ...value,
        tasks,
        ...(Object.keys(taskListEntities).length ? { taskListEntities, taskListRefBase: 0 } : {}),
        ...(sharedTaskFields.size ? { sharedTaskFields: [...sharedTaskFields] } : {}),
    };
    // Маленькая страница может стать больше из-за заголовка словарей. В таком
    // случае возвращаем прежний lossless payload, а не навязываем новый формат.
    return JSON.stringify(candidate).length < JSON.stringify(value).length ? candidate : value;
};
const proposalInstructionKey = (instruction) => (`task-proposal-instruction-sha256:${createHash("sha256").update(instruction).digest("hex")}`);
const projectInstructionField = (value) => {
    const source = record(value);
    if (!source || typeof source.instruction !== "string")
        return value;
    const { instruction, ...rest } = source;
    return { ...rest, instructionKey: proposalInstructionKey(instruction) };
};
/**
 * Эти prose-инструкции статичны и уже входят в versioned tool description /
 * выбранный skill. В model-facing ответе достаточно content-addressed key:
 * изменение хотя бы одного байта автоматически создаёт другую версию.
 */
const projectProposalInstructions = (value, includeEnvelopeInstruction = false) => {
    const hasProjectedInstruction = [
        value.proposalAuthoring,
        value.authoringBasis,
        value.publicCommentsSnapshot,
        value.pendingHumanUpdateBasis,
    ].some((item) => typeof record(item)?.instruction === "string")
        || (includeEnvelopeInstruction && typeof value.instruction === "string");
    let result = mapFields(value, {
        proposalAuthoring: projectInstructionField,
        authoringBasis: projectInstructionField,
        publicCommentsSnapshot: projectInstructionField,
        pendingHumanUpdateBasis: projectInstructionField,
    });
    if (includeEnvelopeInstruction && typeof result.instruction === "string") {
        const instruction = result.instruction;
        result = { ...result, instructionKey: proposalInstructionKey(instruction) };
        delete result.instruction;
    }
    return hasProjectedInstruction
        ? { ...result, proposalInstructionSource: "tool_description" }
        : result;
};
const PROPOSAL_SHARED_ENTITY_FIELDS = {
    run: "runs",
    contextRequest: "contextRequests",
    company: "companies",
    project: "projects",
    task: "tasks",
};
/**
 * Bundle сохраняет независимые stateRevision/CAS/snapshot поля inline. Только
 * одинаковые координаты цели переносятся в общие словари и заменяются ref.
 */
const projectTaskReviewContext = (value) => {
    const rawContexts = record(value.proposalContexts);
    if (!rawContexts || record(value.proposalEntities))
        return value;
    const projectedContexts = Object.fromEntries(Object.entries(rawContexts).map(([kind, contextValue]) => {
        const context = record(contextValue);
        if (!context)
            return [kind, contextValue];
        // Bundled cards must expose the same target coordinates as the singular
        // proposal readers. The shared dictionary is built after this projection,
        // so restoring a card cannot reintroduce duplicate browser routes.
        return [kind, mapFields(projectProposalInstructions(context), {
                project: withoutDuplicatePublicPath,
                task: withoutDuplicatePublicPath,
            })];
    }));
    const counts = new Map();
    for (const contextValue of Object.values(projectedContexts)) {
        const context = record(contextValue);
        if (!context)
            continue;
        for (const field of Object.keys(PROPOSAL_SHARED_ENTITY_FIELDS)) {
            if (!own(context, field) || context[field] === null || !record(context[field]))
                continue;
            const key = `${field}:${JSON.stringify(context[field])}`;
            counts.set(key, (counts.get(key) ?? 0) + 1);
        }
    }
    const dictionaries = {};
    const indexes = new Map();
    const contexts = Object.fromEntries(Object.entries(projectedContexts).map(([kind, contextValue]) => {
        const context = record(contextValue);
        if (!context)
            return [kind, contextValue];
        const result = { ...context };
        for (const [field, dictionaryName] of Object.entries(PROPOSAL_SHARED_ENTITY_FIELDS)) {
            if (!own(context, field) || context[field] === null || !record(context[field]))
                continue;
            const serialized = JSON.stringify(context[field]);
            const identity = `${field}:${serialized}`;
            if ((counts.get(identity) ?? 0) < 2)
                continue;
            const entities = dictionaries[dictionaryName] ??= [];
            let index = indexes.get(identity);
            if (index === undefined) {
                index = entities.length;
                entities.push(context[field]);
                indexes.set(identity, index);
            }
            result[`${field}Ref`] = index;
            delete result[field];
        }
        return [kind, result];
    }));
    const candidate = projectProposalInstructions({
        ...value,
        proposalContexts: contexts,
        ...(Object.keys(dictionaries).length ? {
            proposalEntities: dictionaries,
            proposalEntityRefBase: 0,
        } : {}),
    }, true);
    return JSON.stringify(candidate).length < JSON.stringify(value).length ? candidate : value;
};
const proposalContextTools = new Set([
    "get_task_comment_proposal_context", "get_task_status_proposal_context",
    "get_task_control_clear_proposal_context", "get_task_checklist_proposal_context",
]);
const taskMutationTools = new Set([
    "create_task", "apply_task_patch", "update_task_title", "update_task_description",
    "update_task_status", "update_task_due_date", "update_task_urgency", "update_task_assignee",
    "set_task_participants", "update_task_custom_field", "move_task_to_project", "create_subtask",
    "convert_checklist_item_to_subtask", "create_checklist", "update_checklist", "delete_checklist",
    "add_checklist_items", "complete_checklist_item", "create_task_control", "update_task_control",
    "clear_task_control", "delete_attachment", "upload_attachment", "upload_inline_image",
]);
const taskReadTools = new Set([
    "get_task", "get_tasks", "get_task_sections", "get_task_review_context", "plan_task_update",
    "get_task_activity", "list_my_tasks", "list_project_tasks", "search_tasks",
]);
const contactTools = new Set([
    "get_contact", "create_contact", "update_contact", "list_contacts",
    "create_contact_comment", "update_contact_comment",
]);
const registryTools = new Set([
    "get_registry", "create_registry", "update_registry_definition", "upsert_registry_rows",
    "archive_registry_rows", "set_registry_workspaces", "set_registry_tasks", "list_registries",
]);
const meetingTools = new Set([
    "get_meeting", "create_meeting", "set_meeting_access", "record_meeting_result",
    "plan_meeting_context_updates", "confirm_meeting_context_updates", "record_meeting_context_update_outcome",
]);
const regularWorkTools = new Set([
    "get_regular_work", "create_or_update_regular_work", "create_regular_check_comment", "complete_regular_check",
]);
const peopleTools = new Set([
    "get_project_meta", "get_task_create_meta", "resolve_user", "resolve_company_member", "resolve_status",
]);
const SEARCH_RESULT_FIELDS = new Set([
    "id", "title", "url", "type", "scope", "document", "matches",
    "matchedQueries", "matchCount", "preview",
]);
const SEARCH_SCOPE_FIELDS = new Set([
    "company", "project", "workspace", "task", "registry",
    "knowledgeBasePage", "contact", "regularWork",
]);
const SEARCH_MATCH_FIELDS = new Set([
    "query", "source", "previewText", "lexicalQuality", "resultRank", "registryRow",
]);
const SEARCH_REGISTRY_ROW_FIELDS = new Set(["id", "rowKey", "verificationStatus"]);
const SEARCH_DOCUMENT_FIELDS = new Set([
    "path", "name", "contentType", "sizeBytes", "snippet", "artifactType", "verificationStatus", "searchCoverage",
]);
const SEARCH_SCOPE_ENTITY_FIELDS = {
    company: new Set(["id", "slug", "name"]),
    project: new Set(["id", "slug", "name", "url"]),
    workspace: new Set(["id", "title", "state", "head", "scopeType", "scopeKey"]),
    task: new Set(["id", "number", "title", "url", "isArchived", "archivedAt"]),
    registry: new Set(["id", "slug", "title", "scopeType", "state", "schemaRevision", "url"]),
    knowledgeBasePage: new Set(["id", "slug", "title", "url", "updatedAt"]),
    contact: new Set(["id", "kind", "displayName", "url", "revision"]),
    regularWork: new Set(["id", "title", "state", "revision", "url"]),
};
const hasOnlyFields = (value, fields) => (Object.keys(value).every((key) => fields.has(key)));
const definedEntries = (value) => Object.fromEntries(Object.entries(value).filter(([, field]) => field !== null && field !== undefined));
const projectMcpContextSearchResult = (value) => {
    const result = record(value);
    const scope = record(result?.scope);
    const matches = Array.isArray(result?.matches) ? result.matches.map(record) : null;
    const document = record(result?.document);
    const coverage = record(document?.searchCoverage);
    if (document?.searchCoverage && (!coverage || !hasOnlyFields(coverage, new Set(["status", "indexedBytes", "totalBytes"]))))
        return value;
    const knownScopeEntities = scope && Object.entries(SEARCH_SCOPE_ENTITY_FIELDS).every(([key, fields]) => {
        const entity = record(scope[key]);
        return scope[key] === null || scope[key] === undefined
            || (entity !== null && hasOnlyFields(entity, fields));
    });
    if (!result
        || !scope
        || !matches
        || !knownScopeEntities
        || (result.document !== null && (!document || !hasOnlyFields(document, SEARCH_DOCUMENT_FIELDS)))
        || matches.some((match) => !match)
        || !hasOnlyFields(result, SEARCH_RESULT_FIELDS)
        || !hasOnlyFields(scope, SEARCH_SCOPE_FIELDS)
        || matches.some((match) => !hasOnlyFields(match, SEARCH_MATCH_FIELDS))) {
        return value;
    }
    const registryRows = matches.flatMap((match) => {
        const row = record(match.registryRow);
        if (!row)
            return [];
        // A future row field may carry semantic evidence. In that case retain the
        // complete result until this projection is explicitly reviewed.
        if (!hasOnlyFields(row, SEARCH_REGISTRY_ROW_FIELDS))
            return [null];
        return [definedEntries({ rowKey: row.rowKey, verificationStatus: row.verificationStatus })];
    });
    if (registryRows.some((row) => row === null))
        return value;
    const company = record(scope.company);
    const project = record(scope.project);
    const workspace = record(scope.workspace);
    const taskScope = record(scope.task);
    const registry = record(scope.registry);
    const page = record(scope.knowledgeBasePage);
    const contact = record(scope.contact);
    const regularWork = record(scope.regularWork);
    const locator = definedEntries({
        companySlug: company?.slug,
        projectSlug: project?.slug,
        workspaceId: workspace?.id,
        workspaceHead: workspace?.head,
        taskId: taskScope?.id,
        taskNumber: taskScope?.number,
        registrySlug: registry?.slug,
        pageSlug: page?.slug,
        contactId: contact?.id,
        regularWorkId: regularWork?.id,
        documentPath: document?.path,
    });
    const state = definedEntries({
        workspace: workspace?.state,
        taskArchived: taskScope?.isArchived,
        taskArchivedAt: taskScope?.archivedAt,
        registry: registry?.state,
        regularWork: regularWork?.state,
        artifactType: document?.artifactType,
        verificationStatus: document?.verificationStatus,
        searchCoverage: coverage ?? undefined,
    });
    const matchedSources = [...new Set(matches
            .map((match) => match.source)
            .filter((source) => typeof source === "string"))];
    return definedEntries({
        id: result.id,
        type: result.type,
        title: result.title,
        url: result.url,
        matchedQueries: result.matchedQueries,
        preview: result.preview,
        locator: Object.keys(locator).length ? locator : undefined,
        state: Object.keys(state).length ? state : undefined,
        matchedSources: matchedSources.length ? matchedSources : undefined,
        matchedRows: registryRows.length ? registryRows : undefined,
    });
};
const projectMcpContextSearch = (payload) => mapFields(payload, {
    results: list(projectMcpContextSearchResult),
});
const projectTaskPayload = (payload) => mapFields(payload, {
    task, tasks: list((item) => {
        const entry = record(item);
        return entry && own(entry, "task") ? mapFields(entry, { task }) : task(item);
    }),
    controls: list(control), checklists: list(checklist), comments: list(comment),
    sections: (value) => {
        const sections = record(value);
        if (!sections)
            return value;
        return Object.fromEntries(Object.entries(sections).map(([name, section]) => [name, task(section)]));
    },
});
const addDeferred = (payload, fields, readBack, rawArguments = {}, virtualFields = []) => {
    if (own(payload, "deferredData"))
        return payload;
    const present = fields.filter((field) => own(payload, field));
    const requested = new Set(stringArray(rawArguments.responseFields));
    let result = { ...payload };
    const virtualDeferredFields = [];
    for (const virtual of virtualFields) {
        if (requested.has(virtual.field))
            continue;
        const projected = virtual.project(result);
        if (!equal(projected, result)) {
            result = projected;
            virtualDeferredFields.push(virtual.field);
        }
    }
    const deferredFields = [
        ...virtualDeferredFields,
        ...present.filter((field) => !requested.has(field)),
    ];
    if (!deferredFields.length)
        return payload;
    for (const field of present) {
        if (!requested.has(field))
            delete result[field];
    }
    const deferred = {
        ...result,
        deferredData: {
            fields: deferredFields,
            tool: readBack.tool,
            arguments: {
                ...readBack.arguments,
                responseFields: deferredFields,
            },
            instruction: "Поля отложены. Запросите через responseFields только нужный subset; повторная mutation для получения подробностей запрещена.",
        },
    };
    // Пустой/короткий справочник дешевле передать сразу, чем объявлять отложенное
    // чтение. Это также не заставляет агента делать второй call ради пары записей.
    // Сравниваем только изменённую часть: повторная сериализация всех registry
    // rows ради маленького history/sidebar не должна удваивать память ответа.
    const omitted = Object.fromEntries(deferredFields
        .filter((field) => own(payload, field))
        .map((field) => [field, payload[field]]));
    // Explicit selection is a semantic projection, not merely a size hint:
    // never reintroduce a small unrequested field because it serialized cheaply.
    // The default path may still inline a tiny collection to avoid a net increase.
    return virtualDeferredFields.length > 0 || requested.size > 0
        || JSON.stringify({ deferredData: deferred.deferredData }).length < JSON.stringify(omitted).length
        ? deferred : payload;
};
// Rich-text JSON is necessary for editor-preserving writes, but ordinary model
// reasoning needs only the already-derived semantic text. Strip a rich field
// only when its sibling plain-text representation is present; an unfamiliar
// shape therefore remains lossless until explicitly reviewed.
const withoutRichTextWhenPlain = (value, richField, plainField) => {
    const source = record(value);
    if (!source || typeof source[plainField] !== "string" || !own(source, richField))
        return value;
    const result = { ...source };
    delete result[richField];
    return result;
};
const projectCommentSemanticText = (value) => (withoutRichTextWhenPlain(value, "content", "bodyPlainText"));
const projectContactSemanticText = (payload) => mapFields(payload, {
    contact: (value) => {
        const compact = record(withoutRichTextWhenPlain(value, "descriptionJson", "descriptionPlainText"));
        return compact ? mapFields(compact, { activity: list(projectCommentSemanticText) }) : value;
    },
});
const projectRegistrySemanticText = (payload) => mapFields(payload, {
    comments: list(projectCommentSemanticText),
});
const projectKnowledgePageSemanticText = (payload) => mapFields(payload, {
    page: (value) => {
        const compact = record(withoutRichTextWhenPlain(value, "bodyJson", "bodyPlainText"));
        return compact ? mapFields(compact, { comments: list(projectCommentSemanticText) }) : value;
    },
});
const projectRegularWorkSemanticText = (payload) => mapFields(payload, {
    // Regular-work rows expose the task template fields directly with a
    // task-prefixed name; the nested `task` shape exists only in mutation input.
    items: list((value) => withoutRichTextWhenPlain(value, "taskDescriptionJson", "taskDescriptionPlainText")),
    comments: list(projectCommentSemanticText),
});
const taskLocator = (payload, argumentsObject) => {
    const document = record(payload.document);
    const metadata = record(document?.metadata);
    const currentTask = record(payload.task);
    const companySlug = metadata?.company ?? argumentsObject.companySlug;
    const projectSlug = metadata?.project ?? argumentsObject.projectSlug;
    const taskNumber = currentTask?.number ?? metadata?.taskNumber ?? argumentsObject.taskNumber;
    return typeof companySlug === "string" && typeof projectSlug === "string"
        && (typeof taskNumber === "number" || typeof taskNumber === "string")
        && Number.isSafeInteger(Number(taskNumber)) && Number(taskNumber) > 0
        ? { companySlug, projectSlug, taskNumber: Number(taskNumber) } : null;
};
const TASK_SECTION_FIELDS = {
    rich_description: ["descriptionJson"],
    comments: ["commentsIncluded", "comments", "commentsUnread", "commentsPagination", "subscriptions", "viewerSubscription"],
    checklists: ["checklists"],
    attachments: ["attachments", "deletedAttachments"],
    controls: ["controls"],
    relationships: ["parentTask", "subtasks"],
    workflow: ["statuses", "absenceConflicts"],
    people: ["availableMembers", "availableMemberGroups", "mentionableMembers"],
    templates: ["templates"],
    custom_fields: ["customFields"],
};
const TASK_SECTION_NAMES = Object.keys(TASK_SECTION_FIELDS);
const TASK_DEFERRED_FIELDS = new Set([
    ...TASK_SECTION_NAMES.flatMap((name) => [...TASK_SECTION_FIELDS[name]]),
    // This is the derived plain copy of `descriptionJson`. A bounded prefix in
    // summary keeps the receipt useful without returning the whole document.
    "descriptionPlainText",
]);
const arrayLength = (value) => Array.isArray(value) ? value.length : 0;
const nestedArrayLength = (value, field) => arrayLength(record(value)?.[field]);
const taskSectionItemCount = (currentTask, section) => {
    switch (section) {
        case "rich_description": return String(currentTask.descriptionPlainText ?? "").trim() ? 1 : 0;
        case "comments": {
            if (currentTask.commentsIncluded !== true)
                return null;
            const total = record(currentTask.commentsPagination)?.total;
            return typeof total === "number" && Number.isSafeInteger(total) && total >= 0
                ? total : arrayLength(currentTask.comments);
        }
        case "checklists": return arrayLength(currentTask.checklists);
        case "attachments": return arrayLength(currentTask.attachments) + arrayLength(currentTask.deletedAttachments);
        case "controls": return arrayLength(currentTask.controls);
        case "relationships": return (currentTask.parentTask ? 1 : 0) + arrayLength(currentTask.subtasks);
        case "workflow": return arrayLength(currentTask.statuses) + arrayLength(currentTask.absenceConflicts);
        case "people": return arrayLength(currentTask.availableMembers) + arrayLength(currentTask.availableMemberGroups);
        case "templates": return Array.isArray(currentTask.templates)
            ? currentTask.templates.length
            : nestedArrayLength(currentTask.templates, "description") + nestedArrayLength(currentTask.templates, "checklist");
        case "custom_fields": return Array.isArray(currentTask.customFields)
            ? currentTask.customFields.length : nestedArrayLength(currentTask.customFields, "fields");
    }
};
// Plain field plans and receipts can supply the visible count directly.
// Apply the same section list and summary before serializing a large card.
// The regular projection remains idempotent for an already compact core.
export const projectTaskMutationCore = (currentTask, locator, visibleCommentCount, attachmentCount) => {
    if (own(currentTask, "deferredSections"))
        return currentTask;
    const core = Object.fromEntries(Object.entries(currentTask).filter(([field]) => !TASK_DEFERRED_FIELDS.has(field)));
    const description = typeof currentTask.descriptionPlainText === "string"
        ? Array.from(currentTask.descriptionPlainText) : null;
    return {
        ...core,
        ...(!own(core, "summary") && description ? { summary: {
                descriptionPreview: description.slice(0, 320).join(""),
                descriptionTruncated: description.length > 320,
                fullDescriptionSection: "rich_description",
            } } : {}),
        deferredSections: {
            tool: "get_task_sections",
            arguments: { ...locator, sections: TASK_SECTION_NAMES },
            available: TASK_SECTION_NAMES.map((name) => ({
                name,
                // План передаёт оба счётчика из SQL, квитанция только число реплик.
                // Ноль — известное значение. Для полной карточки остаются её массивы.
                itemCount: name === "comments" && visibleCommentCount !== undefined ? visibleCommentCount
                    : name === "attachments" && attachmentCount !== undefined ? attachmentCount
                        : taskSectionItemCount(currentTask, name),
            })),
            instruction: "После этого ответа загружайте одним get_task_sections только нужные sections; повторять plan/mutation или полное чтение задачи для этого запрещено.",
        },
    };
};
const projectTaskMutation = (payload, argumentsObject) => {
    let result = projectTaskPayload(payload);
    result = mapFields(result, { subtask: task, checklist, comment, attachment, deletedAttachment: attachment });
    const currentTask = record(result.task);
    const document = record(result.document);
    const locator = taskLocator(payload, argumentsObject);
    if (!currentTask || !document || !locator)
        return result;
    // document.text – производное представление той же задачи. Сохраняем его
    // identity/URL/company/project metadata, чтобы перенос задачи не оставил агенту
    // прежний locator. Остальные domain поля, явные effects и replayed не трогаем.
    const { text: _text, ...documentIdentity } = document;
    result = { ...result, document: documentIdentity };
    result.task = projectTaskMutationCore(currentTask, locator);
    // imageNode является полным каноническим результатом вставки. Примеры имеют
    // право исчезнуть только при наличии этого узла; legacy replay без него цел.
    if (record(result.imageNode)) {
        delete result.bodyJsonExample;
        delete result.descriptionJsonExample;
    }
    return result;
};
const projectTaskUpdatePlan = (payload, argumentsObject) => {
    const result = projectTaskPayload(payload);
    const currentTask = record(result.task);
    const locator = taskLocator(result, argumentsObject);
    // Validation messages, absence conflicts, requested diff, permissions and
    // every unknown top-level field remain intact. Only the same ten typed heavy
    // task sections that exact reads already expose through get_task_sections are
    // replaced with an explicit continuation.
    if (!currentTask || !locator)
        return result;
    return { ...result, task: projectTaskMutationCore(currentTask, locator) };
};
const projectEffectiveInstructionReuse = (payload, args) => {
    const effectiveInstructions = record(payload.effectiveInstructions);
    const revisionKey = effectiveInstructions?.revisionKey;
    const workingRules = record(effectiveInstructions?.workingRules);
    const personalProfile = effectiveInstructions?.personalProfile === null
        ? null : record(effectiveInstructions?.personalProfile);
    // Unknown/new envelopes are preserved whole until their semantics are
    // reviewed. A requires_scope envelope has no authority bytes to cache.
    if (effectiveInstructions?.status !== "loaded"
        || typeof revisionKey !== "string"
        || !workingRules
        || (effectiveInstructions.personalProfile !== null && !personalProfile)) {
        return payload;
    }
    const nextReadArguments = { knownInstructionRevisionKey: revisionKey };
    if (args.knownInstructionRevisionKey !== revisionKey) {
        return {
            ...payload,
            effectiveInstructions: { ...effectiveInstructions, nextReadArguments },
        };
    }
    const { compiledMarkdown: _workingRulesMarkdown, ...workingRulesIdentity } = workingRules;
    const compactPersonalProfile = personalProfile
        ? (() => {
            const { compiledMarkdown: _personalMarkdown, ...profileIdentity } = personalProfile;
            return profileIdentity;
        })()
        : null;
    return {
        ...payload,
        effectiveInstructions: {
            ...effectiveInstructions,
            workingRules: workingRulesIdentity,
            personalProfile: compactPersonalProfile,
            reusedInstructionRevisionKey: revisionKey,
            nextReadArguments,
        },
    };
};
const withoutInstructionMarkdown = (value) => {
    const source = record(value);
    if (!source || !own(source, "instructionsMarkdown"))
        return value;
    const result = { ...source };
    delete result.instructionsMarkdown;
    return result;
};
const projectAgentInstructionSettings = (payload, args) => {
    const revisionKey = payload.instructionRevisionKey;
    const effective = record(payload.effective);
    const personalProfile = record(payload.personalProfile);
    const personalEffective = record(personalProfile?.effective);
    // This route intentionally keeps current/inherited/history source revisions:
    // they are needed to plan an exact replacement. Only duplicate authority
    // fragments inside the compiled effective snapshots are compacted.
    if (typeof revisionKey !== "string"
        || revisionKey.length !== 64
        || !effective
        || typeof effective.compiledMarkdown !== "string"
        || !personalProfile
        || !personalEffective
        || typeof personalEffective.compiledMarkdown !== "string") {
        return payload;
    }
    const compactEffective = mapFields(effective, {
        platform: (value) => {
            const source = record(value);
            if (!source || !own(source, "rulesMarkdown"))
                return value;
            const result = { ...source };
            delete result.rulesMarkdown;
            return result;
        },
        company: withoutInstructionMarkdown,
        project: withoutInstructionMarkdown,
        followUpPolicy: withoutInstructionMarkdown,
        managedWorkPolicy: withoutInstructionMarkdown,
    });
    const profileSnapshot = record(personalEffective.profile);
    const compactPersonalEffective = {
        ...personalEffective,
        ...(profileSnapshot ? { profile: withoutInstructionMarkdown(profileSnapshot) } : {}),
    };
    const nextReadArguments = { knownInstructionRevisionKey: revisionKey };
    if (args.knownInstructionRevisionKey !== revisionKey) {
        return {
            ...payload,
            effective: compactEffective,
            personalProfile: { ...personalProfile, effective: compactPersonalEffective },
            nextReadArguments,
        };
    }
    const { compiledMarkdown: _workingRulesMarkdown, ...effectiveIdentity } = compactEffective;
    const { compiledMarkdown: _personalProfileMarkdown, ...personalEffectiveIdentity } = compactPersonalEffective;
    return {
        ...payload,
        effective: effectiveIdentity,
        personalProfile: { ...personalProfile, effective: personalEffectiveIdentity },
        reusedInstructionRevisionKey: revisionKey,
        nextReadArguments,
    };
};
const projectProjectMeta = (payload, args) => {
    let result = mapFields(payload, {
        members: persons,
        memberGroups: persons,
        availableMembers: persons,
        availableMemberGroups: persons,
    });
    // getProjectSettings and getTaskCreateOptions are independent ACL-aware
    // builders. Alias the nested status list only when their serialized DTOs are
    // byte-for-byte equal; otherwise both policy views remain visible.
    const taskCreate = record(result.taskCreate);
    if (taskCreate && Array.isArray(result.statuses) && Array.isArray(taskCreate.statuses)
        && equal(result.statuses, taskCreate.statuses)) {
        const { statuses: _duplicateStatuses, ...taskCreateCore } = taskCreate;
        result = {
            ...result,
            taskCreate: taskCreateCore,
            collectionAliases: {
                ...(record(result.collectionAliases) ?? {}),
                "taskCreate.statuses": "statuses",
            },
        };
    }
    result = projectEffectiveInstructionReuse(result, args);
    const company = record(result.company);
    const project = record(result.project);
    const companySlug = company?.slug ?? args.companySlug;
    const projectSlug = project?.slug ?? args.projectSlug;
    if (typeof companySlug !== "string" || typeof projectSlug !== "string")
        return result;
    return addDeferred(result, ["workflowOptions", "taskCustomFields", "taskTemplates", "members", "memberGroups"], {
        tool: "get_project_meta",
        arguments: { companySlug, projectSlug },
    }, args);
};
const projectRegularWorkDetail = (value) => mapFields(value, {
    mentionableMembers: persons,
    options: (item) => mapFields(item, {
        availableMembers: persons,
        availableMemberGroups: persons,
        members: persons,
        groups: persons,
    }),
});
const deferRegularWorkDetail = (value, args) => {
    const payload = record(projectRegularWorkDetail(value));
    if (!payload)
        return value;
    // Exact check reads are already bounded to one occurrence and its own
    // discussion; set-only heavy sections do not exist on this projection.
    if (record(payload.occurrence))
        return payload;
    // Продолжение календаря уже содержит ровно одну запрошенную страницу.
    // Повторное откладывание history оставило бы только ссылку на первую
    // страницу набора и потеряло бы текущие даты вместе со следующим курсором.
    if (typeof args.historyCursor === "string" && record(payload.history))
        return payload;
    const company = record(payload.company);
    const project = record(payload.project);
    const set = record(payload.set);
    const companySlug = company?.slug ?? args.companySlug;
    const projectSlug = project?.slug ?? args.projectSlug;
    const setId = set?.id ?? args.setId;
    if (typeof companySlug !== "string" || typeof projectSlug !== "string" || typeof setId !== "string") {
        return payload;
    }
    return addDeferred(payload, ["history", "preparation", "options", "mentionableMembers"], {
        tool: "get_regular_work",
        arguments: { companySlug, projectSlug, setId },
    }, args, [{ field: "richText", project: projectRegularWorkSemanticText }]);
};
const ACTIVITY_ENTITY_FIELDS = ["actor", "project", "task", "workspace"];
const internActivityItems = (payload, items, replaceItems) => {
    if (own(payload, "activityEntities"))
        return payload;
    const tables = Object.fromEntries(ACTIVITY_ENTITY_FIELDS.map((field) => [field, []]));
    const indexes = Object.fromEntries(ACTIVITY_ENTITY_FIELDS.map((field) => [field, new Map()]));
    let failed = false;
    const compactItems = items.map((value) => {
        const item = record(value);
        if (!item || ACTIVITY_ENTITY_FIELDS.some((field) => own(item, `${field}Ref`))) {
            failed = true;
            return value;
        }
        const compact = { ...item };
        for (const field of ACTIVITY_ENTITY_FIELDS) {
            if (!own(item, field))
                continue;
            const entity = item[field];
            delete compact[field];
            if (entity === null) {
                compact[`${field}Ref`] = null;
                continue;
            }
            if (!record(entity)) {
                failed = true;
                return value;
            }
            const key = JSON.stringify(entity);
            let index = indexes[field].get(key);
            if (index === undefined) {
                index = tables[field].length;
                indexes[field].set(key, index);
                tables[field].push(entity);
            }
            compact[`${field}Ref`] = index;
        }
        return compact;
    });
    if (failed)
        return payload;
    const activityEntities = Object.fromEntries(ACTIVITY_ENTITY_FIELDS
        .filter((field) => tables[field].length > 0)
        .map((field) => [`${field}s`, tables[field]]));
    if (!Object.keys(activityEntities).length)
        return payload;
    const candidate = {
        ...replaceItems(compactItems),
        activityEntities,
    };
    // A one-row page or a page without repetition can grow after adding the
    // dictionaries. Use references only when the exact serialized response wins.
    return JSON.stringify(candidate).length < JSON.stringify(payload).length ? candidate : payload;
};
const projectRecentActivity = (payload) => {
    const events = record(payload.events);
    let projected;
    if (events && Array.isArray(events.items)) {
        projected = mapFields(payload, {
            events: (value) => mapFields(value, {
                items: list((item) => mapFields(item, { actor: person, author: person })),
            }),
        });
        const projectedEvents = record(projected.events);
        return internActivityItems(projected, projectedEvents.items, (items) => ({
            ...projected,
            events: { ...projectedEvents, items },
        }));
    }
    projected = mapFields(payload, {
        events: list((item) => mapFields(item, { actor: person, author: person })),
    });
    return Array.isArray(projected.events)
        ? internActivityItems(projected, projected.events, (items) => ({ ...projected, events: items }))
        : projected;
};
const projectCompanyActivity = (payload) => {
    const projected = mapFields(payload, {
        items: list((item) => mapFields(item, { actor: person })),
    });
    return Array.isArray(projected.items)
        ? internActivityItems(projected, projected.items, (items) => ({ ...projected, items }))
        : projected;
};
const projectCatalogSkill = (value) => {
    const skill = record(value);
    if (!skill || typeof skill.id !== "string")
        return value;
    const { instructionsMarkdown: _instructions, connectionDefinition: _definition, runtimeRelease, remoteMcp, connection, ...summary } = skill;
    // Все остальные assignment/routing/readiness/requirements поля сохраняются.
    // Здесь нет truncation description: это смысловой материал для выбора навыка.
    const runtime = record(runtimeRelease);
    const remote = record(remoteMcp);
    const configuredConnection = record(connection);
    return {
        ...summary,
        ...(runtime ? { runtimeRelease: Object.fromEntries(Object.entries(runtime).filter(([key]) => (key !== "manifest" && key !== "publication"))) } : { runtimeRelease }),
        ...(remote ? { remoteMcp: Object.fromEntries(Object.entries(remote).filter(([key]) => key !== "config")) } : { remoteMcp }),
        ...(configuredConnection ? { connection: Object.fromEntries(Object.entries(configuredConnection).filter(([key]) => (key !== "config" && key !== "secretBindings"))) } : { connection }),
    };
};
const RUN_SNAPSHOT_FIELDS = [
    "agentInstructionsSnapshotJson", "userProfileSnapshotJson", "runtimePolicySnapshotJson",
    "runtimeAttestationJson", "clientMetadataJson",
];
const ACTIVE_RUN_STATUSES = new Set(["running", "waiting_for_human", "review"]);
const WORKSPACE_RECENT_TERMINAL_RUN_LIMIT = 5;
const WORKSPACE_RECENT_CHECKPOINT_LIMIT = 10;
const WORKSPACE_CHECKPOINT_SUMMARY_LIMIT = 512;
const WORKSPACE_INVENTORY_SOURCE_FIELDS = new Set([
    "id", "title", "description", "state", "ownerScope", "companyScopeReason",
    "company", "project", "accessSource", "updatedAt", "createdAt", "createdByMemberId",
    "deletedAt", "deletedByMemberId", "deletionReason", "deletionSource", "task",
    "repository", "acceptedFileCount", "linkedTaskCount", "permissions", "acceptedHead",
    "accessibleThroughProjectIds",
]);
const WORKSPACE_INVENTORY_REPOSITORY_FIELDS = new Set([
    "id", "scopeType", "scopeKey", "companyId", "projectId", "taskId", "title",
    "description", "parentWorkspaceId", "acceptedHead", "formatVersion", "state",
    "createdAt", "updatedAt", "createdByMemberId", "deletedAt", "deletedByMemberId",
    "deletionReason", "deletionSource",
]);
const WORKSPACE_INVENTORY_COMPACT_FIELDS = [
    "id", "title", "description", "state", "ownerScope", "accessSource", "updatedAt",
    "acceptedFileCount", "linkedTaskCount", "permissions",
];
/**
 * Inventory needs enough data to choose one Workspace, not the complete
 * repository DTO repeated for every row. The owner envelope already carries
 * company/project identity, while an exact get_workspace read remains the
 * authoritative continuation after selection.
 */
const projectWorkspaceInventoryItem = (value, listedOwner) => {
    const source = record(value);
    if (!source || Object.keys(source).some((key) => !WORKSPACE_INVENTORY_SOURCE_FIELDS.has(key))) {
        return value;
    }
    const repository = own(source, "repository") && source.repository !== null
        ? record(source.repository) : null;
    if (own(source, "repository") && source.repository !== null && !repository)
        return value;
    if (repository && Object.keys(repository).some((key) => !WORKSPACE_INVENTORY_REPOSITORY_FIELDS.has(key))) {
        return value;
    }
    if (!own(source, "acceptedHead") && !own(repository ?? {}, "acceptedHead"))
        return value;
    const compact = Object.fromEntries(WORKSPACE_INVENTORY_COMPACT_FIELDS
        .filter((field) => own(source, field))
        .map((field) => [field, source[field]]));
    const owner = record(listedOwner);
    const project = record(source.project);
    const ownerProject = record(owner?.project);
    return {
        ...compact,
        // The listing project may only be a secondary link. Keep a different
        // primary owner here so the agent does not mistake it for the owner scope.
        ...(project && (typeof project.id !== "string" || project.id !== ownerProject?.id) ? { project } : {}),
        ...(source.companyScopeReason !== null && source.companyScopeReason !== undefined
            && source.companyScopeReason !== "" ? { companyScopeReason: source.companyScopeReason } : {}),
        ...(source.task ? { task: source.task } : {}),
        // Null is meaningful for a not-yet-initialized repository and must not be
        // confused with a missing field or an inaccessible Workspace.
        acceptedHead: own(source, "acceptedHead") ? source.acceptedHead : repository?.acceptedHead ?? null,
    };
};
const projectWorkspaceInventory = (payload) => {
    if (!Array.isArray(payload.workspaces))
        return payload;
    const result = {
        ...payload,
        workspaces: payload.workspaces.map((workspace) => projectWorkspaceInventoryItem(workspace, payload.owner)),
    };
    // These are browser creation defaults, not facts needed to select or read a
    // Workspace. The create_workspace schema and exact tool contract own them.
    delete result.defaults;
    return result;
};
const projectWorkspaceOverview = (payload, hasFilePage = false) => {
    if (!Array.isArray(payload.runs) || own(payload, "overviewSummary"))
        return payload;
    // Overview is a navigation/readiness read, not an authority-materialization
    // endpoint. Keep every active Run plus a bounded recent terminal history;
    // pinned rules/profile/runtime snapshots remain available through an exact
    // explicit full read and through the bridge that actually executes the Run.
    const activeRuns = payload.runs.filter((run) => {
        const entry = record(run);
        return entry ? ACTIVE_RUN_STATUSES.has(String(entry.status ?? "")) : false;
    });
    const terminalRuns = payload.runs.filter((run) => {
        const entry = record(run);
        return entry ? !ACTIVE_RUN_STATUSES.has(String(entry.status ?? "")) : true;
    }).slice(0, WORKSPACE_RECENT_TERMINAL_RUN_LIMIT);
    const selectedRuns = [...activeRuns, ...terminalRuns];
    const selectedRunIds = new Set(selectedRuns.flatMap((run) => {
        const entry = record(run);
        return typeof entry?.id === "string" ? [entry.id] : [];
    }));
    const checkpoints = Array.isArray(payload.checkpoints) ? payload.checkpoints : [];
    const selectedCheckpoints = checkpoints.filter((checkpoint) => {
        const entry = record(checkpoint);
        return typeof entry?.runId !== "string" || selectedRunIds.has(entry.runId);
    }).slice(0, WORKSPACE_RECENT_CHECKPOINT_LIMIT);
    const compactRun = (run) => {
        const entry = record(run);
        if (!entry)
            return run;
        const result = { ...entry };
        for (const field of RUN_SNAPSHOT_FIELDS)
            delete result[field];
        delete result.handoffJson;
        return result;
    };
    const workspace = record(payload.workspace);
    const { derivedArtifacts: _derivedArtifacts, acceptedFiles, ...overview } = payload;
    return {
        ...overview,
        // The domain reader has already bounded this inventory by accepted head,
        // count and bytes. Overview-only tools delegate files to that same reader.
        ...(hasFilePage && acceptedFiles !== undefined ? { acceptedFiles } : {}),
        runs: selectedRuns.map(compactRun),
        checkpoints: selectedCheckpoints.map((checkpoint) => {
            const entry = record(checkpoint);
            if (!entry)
                return checkpoint;
            // The count limit alone does not bound evidence, file paths or questions.
            // Keep navigation and a Unicode-safe preview. Exact recovery owns the
            // complete checkpoint, so this never changes a saved handoff.
            const compact = withoutFields(entry, ["evidenceJson", "filesChangedJson", "openQuestionsJson", "nextActionJson"]);
            if (typeof entry.summary !== "string" || entry.summary.length <= WORKSPACE_CHECKPOINT_SUMMARY_LIMIT) {
                return compact;
            }
            const summary = Array.from(entry.summary).slice(0, WORKSPACE_CHECKPOINT_SUMMARY_LIMIT).join("");
            return summary.length < entry.summary.length ? { ...compact, summary, summaryTruncated: true } : compact;
        }),
        overviewSummary: {
            runsTotal: payload.runs.length,
            runsReturned: selectedRuns.length,
            checkpointsTotal: checkpoints.length,
            checkpointsReturned: selectedCheckpoints.length,
            activeRunsAreAlwaysIncluded: true,
        },
        deferredData: {
            fields: ["completeRunHistory", "completeCheckpointHistory", "pinnedRunAuthoritySnapshots", "derivedArtifacts"],
            tool: "get_agent_workspace",
            arguments: {
                ...(typeof workspace?.id === "string" ? { workspaceId: workspace.id } : {}),
                responseDetail: "full",
            },
            instruction: "Use responseDetail=full only for an explicit historical or pinned-authority audit. Ordinary Workspace navigation and Run recovery use this compact overview or the prepared bridge action.",
        },
        ...(!hasFilePage && typeof workspace?.id === "string" ? {
            acceptedFilesRead: { tool: "get_workspace", arguments: { workspaceId: workspace.id } },
        } : {}),
    };
};
const projectAgentSecretInventory = (payload, args) => {
    if (!Array.isArray(payload.secrets) || own(payload, "deferredData"))
        return payload;
    return {
        ...payload,
        secrets: payload.secrets.map((value) => {
            const secret = record(value);
            if (!secret)
                return value;
            const { publicDescription: _publicDescription, fields: _fields, publicPath: _publicPath, createdByMemberId: _createdBy, createdAt: _createdAt, updatedAt: _updatedAt, rotationReminderDays: _rotationReminderDays, notifyOnSensitiveEvents: _notifyOnSensitiveEvents, ...summary } = secret;
            return summary;
        }),
        deferredData: {
            fields: ["publicDescription", "fields", "auditMetadata", "rotationPolicy"],
            tool: "list_agent_secrets",
            arguments: {
                scopeType: payload.scope ? record(payload.scope)?.type ?? args.scopeType : args.scopeType,
                scopeId: args.scopeId,
                includeParents: args.includeParents ?? true,
                responseDetail: "full",
            },
            instruction: "Choose exact secretIds from this inventory and request responseDetail=full only for those secrets. Values are never returned.",
        },
    };
};
const projectCancelledWorkspaceRun = (payload) => {
    const run = record(payload.run);
    if (!run)
        return payload;
    return {
        schemaVersion: 1,
        action: "cancel_agent_workspace_run",
        run: {
            id: run.id ?? null,
            workspaceId: run.workspaceId ?? null,
            status: run.status ?? null,
            fencingToken: run.fencingToken ?? null,
            cancelledAt: run.cancelledAt ?? null,
            updatedAt: run.updatedAt ?? null,
        },
    };
};
// Common guidance is a model-facing layer. Keep it independent of the signed
// provider Markdown, including for skill reads hydrated on the local host.
// The browser rule is conditional in the text because private releases may
// have opaque capability metadata. The rule cannot enable a missing command.
const skillPlatformInstructions = [AGENT_SKILL_CAPTCHA_INSTRUCTIONS, AGENT_SKILL_BROWSER_INPUT_INSTRUCTIONS].join("\n\n");
const skillPlatformInstructionsKey = createHash("sha256").update(skillPlatformInstructions).digest("hex");
const projectAgentSkillDetail = (payload, args) => {
    const skill = record(payload.skill);
    if (!skill || typeof skill.id !== "string" || own(payload, "deferredData"))
        return payload;
    const runtimeRelease = record(skill.runtimeRelease);
    const executionKind = runtimeRelease
        ? "signed_runtime"
        : record(skill.remoteMcp) ? "remote_mcp" : "instructions_only";
    const releaseIdentity = typeof skill.currentReleaseId === "string"
        ? skill.currentReleaseId
        : typeof runtimeRelease?.releaseId === "string"
            ? runtimeRelease.releaseId
            : typeof skill.version === "string" ? skill.version : "unversioned";
    // Project scope is part of the structural key: the same catalog skill and
    // release may resolve to different effective instructions per assignment.
    // Intent remains a caller-side reuse condition and is never inferred here.
    const personalRules = record(skill.personalRules);
    // Очистка и смена пользователя также инвалидируют ранее прочитанный слой.
    const personalKey = personalRules
        ? `:${String(personalRules.memberId)}:${String(personalRules.revisionId ?? "empty")}`
        : "";
    // Platform policy is independent from immutable provider Markdown. Its digest
    // invalidates warm reads when the common guidance changes, without a new
    // provider signature, release or device consent.
    const instructionKey = `agent-skill:${String(payload.companySlug ?? args.companySlug ?? "unknown")}:${String(payload.projectSlug ?? args.projectSlug ?? "company")}:${skill.id}:${releaseIdentity}${personalKey}:platform:${skillPlatformInstructionsKey}`;
    const requested = new Set(stringArray(args.sections).filter((section) => (MCP_AGENT_SKILL_SECTION_NAMES.includes(section))));
    const available = [
        ...(own(skill, "instructionsMarkdown") ? ["instructions"] : []),
        ...(own(skill, "connectionDefinition") || own(skill, "connection") || own(payload, "localIdentity")
            ? ["connection"] : []),
        ...(own(skill, "runtimeRequirements") || own(skill, "runtimeRelease") || own(skill, "remoteMcp")
            || own(payload, "runtimeExecution") || own(payload, "remoteMcpExecution") ? ["execution"] : []),
        ...(runtimeRelease && own(runtimeRelease, "publication")
            && runtimeRelease.publication !== null && runtimeRelease.publication !== undefined
            ? ["publication"] : []),
    ];
    const reuseInstructions = requested.has("instructions")
        && !skill.authorTrial
        && args.knownInstructionKey === instructionKey;
    const { instructionsMarkdown, personalRules: _personalRules, connectionDefinition, connection, runtimeRequirements, runtimeRelease: _runtimeRelease, remoteMcp, ...skillSummary } = skill;
    let projectedSkill = {
        ...skillSummary,
        instructionKey,
        executionSummary: {
            kind: executionKind,
            releaseId: releaseIdentity,
            trustLevel: runtimeRelease?.trustLevel ?? null,
            minimumHostVersion: runtimeRelease?.minimumHostVersion
                ?? record(remoteMcp)?.minimumHostVersion ?? skill.minPluginVersion ?? null,
            contentProtection: runtimeRelease?.contentProtection
                ?? record(remoteMcp)?.contentProtection ?? null,
        },
    };
    if (requested.has("instructions") && !reuseInstructions) {
        projectedSkill = {
            ...projectedSkill, instructionsMarkdown,
            platformInstructions: skillPlatformInstructions,
            ...(personalRules && typeof personalRules.instructionsMarkdown === "string"
                && personalRules.instructionsMarkdown.trim() ? { personalRules } : {}),
        };
    }
    if (requested.has("connection")) {
        projectedSkill = { ...projectedSkill, connectionDefinition, connection };
    }
    if (requested.has("execution")) {
        let projectedRuntimeRelease = _runtimeRelease;
        if (runtimeRelease && !requested.has("publication")) {
            const { publication: _publication, ...withoutPublication } = runtimeRelease;
            projectedRuntimeRelease = withoutPublication;
        }
        projectedSkill = {
            ...projectedSkill,
            runtimeRequirements,
            runtimeRelease: projectedRuntimeRelease,
            remoteMcp,
        };
    }
    else if (requested.has("publication") && runtimeRelease) {
        projectedSkill = {
            ...projectedSkill,
            runtimeRelease: {
                releaseId: runtimeRelease.releaseId ?? releaseIdentity,
                publication: runtimeRelease.publication,
            },
        };
    }
    let runtimeExecution = payload.runtimeExecution;
    if (requested.has("execution")) {
        const execution = record(runtimeExecution);
        if (execution) {
            const trust = record(execution.trust);
            const { command: _legacyCommand, ...modernExecution } = execution;
            runtimeExecution = {
                ...modernExecution,
                ...(trust ? { trust: {
                        ...Object.fromEntries(Object.entries(trust).filter(([key]) => key !== "publication")),
                        ...(own(trust, "publication") && trust.publication !== null
                            && trust.publication !== undefined ? { publicationSection: "publication" } : {}),
                    } } : {}),
            };
        }
    }
    const includedSections = available.filter((section) => (requested.has(section) && !(section === "instructions" && reuseInstructions)));
    const deferredSections = available.filter((section) => (!requested.has(section) && !(section === "instructions" && reuseInstructions)));
    const projected = {
        ...Object.fromEntries(Object.entries(payload).filter(([key]) => (!["skill", "localIdentity", "runtimeExecution", "remoteMcpExecution"].includes(key)))),
        schemaVersion: 2,
        skill: projectedSkill,
        responseProjection: {
            includedSections,
            reusedSections: reuseInstructions ? ["instructions"] : [],
            revision: {
                skillId: skill.id,
                version: skill.version ?? null,
                releaseId: releaseIdentity,
            },
        },
        ...(requested.has("connection") ? { localIdentity: payload.localIdentity } : {}),
        ...(requested.has("execution") ? {
            runtimeExecution,
            remoteMcpExecution: payload.remoteMcpExecution,
        } : {}),
    };
    if (!deferredSections.length)
        return projected;
    return {
        ...projected,
        deferredData: {
            sections: deferredSections,
            tool: "get_agent_skill",
            arguments: {
                companySlug: payload.companySlug ?? args.companySlug,
                ...(payload.projectSlug ?? args.projectSlug
                    ? { projectSlug: payload.projectSlug ?? args.projectSlug } : {}),
                skillId: skill.id,
                ...(args.trial ? { trial: args.trial } : {}),
                sections: deferredSections,
            },
            instruction: "Загрузите только нужные sections. Перед первым внешним действием нужны instructions и execution; connection – только для настройки, publication – для проверки происхождения релиза.",
        },
    };
};
/** Полный обход только известных domain positions; errors/Apps обрабатывает caller. */
const projectMcpAgentPayloadBase = (toolName, value, rawArguments = {}) => {
    const payload = record(value);
    const args = record(rawArguments) ?? {};
    if (!payload || (MCP_RESPONSE_DETAIL_TOOLS.has(toolName) && args.responseDetail === "full"))
        return value;
    if (toolName === "get_agent_skill")
        return projectAgentSkillDetail(payload, args);
    if (toolName === "get_agent_instructions")
        return projectAgentInstructionSettings(payload, args);
    if (toolName === "get_workspace" || toolName === "fetch") {
        return projectEffectiveInstructionReuse(payload, args);
    }
    if (toolName === "get_agent_workspace" || toolName === "get_agent_workspace_by_scope")
        return projectWorkspaceOverview(payload);
    if (toolName === "list_workspaces")
        return projectWorkspaceInventory(payload);
    if (toolName === "list_agent_secrets")
        return projectAgentSecretInventory(payload, args);
    if (toolName === "cancel_agent_workspace_run")
        return projectCancelledWorkspaceRun(payload);
    if (toolName === "search")
        return projectMcpContextSearch(payload);
    if (taskMutationTools.has(toolName))
        return projectTaskMutation(payload, args);
    if (toolName === "plan_task_update")
        return projectTaskUpdatePlan(payload, args);
    if (toolName === "batch_update_tasks") {
        return mapFields(payload, { results: list((item) => {
                const result = record(item);
                // Failed elements содержат errors/conflicts, а не обычный task payload.
                const nested = record(result?.payload);
                if (!result || result.ok !== true || !nested)
                    return item;
                const operation = Array.isArray(args.operations) && typeof result.index === "number"
                    ? record(args.operations[result.index]) ?? {} : {};
                return { ...result, payload: payload.dryRun === false
                        ? projectTaskMutation(nested, operation) : projectTaskUpdatePlan(nested, operation) };
            }) });
    }
    if (toolName === "list_my_tasks" || toolName === "list_project_tasks") {
        return projectTaskListPayload(projectTaskPayload(payload));
    }
    if (toolName === "get_task_review_context") {
        return projectTaskReviewContext(projectTaskPayload(payload));
    }
    if (proposalContextTools.has(toolName)) {
        return projectProposalInstructions(projectTaskPayload(payload));
    }
    if (taskReadTools.has(toolName))
        return projectTaskPayload(payload);
    if (toolName === "create_comment" || toolName === "update_comment")
        return mapFields(payload, { comment });
    if (peopleTools.has(toolName)) {
        if (toolName === "get_project_meta")
            return projectProjectMeta(payload, args);
        let result = mapFields(payload, {
            members: persons, groups: persons, memberGroups: persons,
            availableMembers: persons, availableMemberGroups: persons, mentionableMembers: persons,
        });
        // Удаляем только доказанное равенство списков. Различие ACL/candidates остаётся
        // видимым, даже если два списка имеют почти одинаковые display names.
        const aliases = {};
        for (const [alias, canonical] of [["availableMembers", "members"], ["availableMemberGroups", "memberGroups"]]) {
            if (Array.isArray(result[alias]) && Array.isArray(result[canonical]) && equal(result[alias], result[canonical])) {
                delete result[alias];
                aliases[alias] = canonical;
            }
        }
        if (Object.keys(aliases).length)
            result = { ...result, collectionAliases: aliases };
        if (toolName === "get_task_create_meta") {
            result = projectEffectiveInstructionReuse(result, args);
        }
        return result;
    }
    if (contactTools.has(toolName)) {
        const projectContact = (item) => mapFields(item, {
            createdBy: person, updatedBy: person, memberLinks: list(memberLink), comments: list(comment),
            activity: list(comment), events: list(comment),
        });
        let result = mapFields(payload, { contact: projectContact, contacts: list(projectContact), comment });
        const contactRecord = record(result.contact);
        const company = record(result.company);
        if (contactRecord && typeof contactRecord.id === "string" && typeof company?.slug === "string") {
            result = addDeferred(result, ["options"], { tool: "get_contact", arguments: {
                    companySlug: company.slug, contactId: contactRecord.id,
                } }, args, toolName === "get_contact"
                ? [{ field: "richText", project: projectContactSemanticText }]
                : []);
        }
        return result;
    }
    if (registryTools.has(toolName)) {
        let result = mapFields(payload, { mentionableMembers: persons, comments: list(comment) });
        const registry = record(result.registry);
        const company = record(result.company);
        const project = record(result.project);
        if (registry && typeof registry.slug === "string" && typeof company?.slug === "string") {
            const readArgs = {
                ...args, companySlug: company.slug,
                ...(typeof project?.slug === "string" ? { projectSlug: project.slug } : {}),
                registrySlug: registry.slug,
            };
            // Не переносим mutation fields в read hint. Контекст выбранной страницы
            // сохраняет только реально поддерживаемые read filters/limits.
            const readFields = new Set(["companySlug", "projectSlug", "registrySlug", "query", "filters", "sortKey", "sortDirection", "offset", "limit", "includeArchivedRows", "historyLimit", "responseDetail"]);
            result = addDeferred(result, ["history", "comments", "commentsPagination", "mentionableMembers"], {
                tool: "get_registry", arguments: Object.fromEntries(Object.entries(readArgs).filter(([key]) => readFields.has(key))),
            }, args, toolName === "get_registry"
                ? [{ field: "richText", project: projectRegistrySemanticText }]
                : []);
        }
        return result;
    }
    if (meetingTools.has(toolName))
        return mapFields(payload, {
            meeting: (item) => mapFields(item, { createdBy: person }),
            participants: list((item) => mapFields(item, { member: person })),
            additionalAccess: list(memberLink),
        });
    if (regularWorkTools.has(toolName)) {
        if (toolName === "get_regular_work" || toolName === "create_regular_check_comment") {
            return deferRegularWorkDetail(payload, args);
        }
        const detail = record(payload.regularWork);
        return detail ? { ...payload, regularWork: deferRegularWorkDetail(detail, args) } : payload;
    }
    if (toolName === "list_agent_skills" && Array.isArray(payload.skills)) {
        return { ...payload, skills: payload.skills.map(projectCatalogSkill), skillDetails: {
                tool: "get_agent_skill", instruction: "Перед использованием загрузите точный skillId в той же компании/проекте: полный текст инструкций, схему подключения и декларацию исполнения.",
            } };
    }
    if (toolName === "get_knowledge_base_page") {
        const company = record(payload.company);
        let result = mapFields(payload, { page: (item) => mapFields(item, { createdBy: person, updatedBy: person }) });
        const page = record(result.page);
        if (typeof page?.slug === "string" && typeof company?.slug === "string")
            result = addDeferred(result, ["pages"], {
                tool: "get_knowledge_base_page", arguments: { companySlug: company.slug, pageSlug: page.slug },
            }, args, [{ field: "richText", project: projectKnowledgePageSemanticText }]);
        return result;
    }
    if (toolName === "list_recent_activity") {
        let result = projectRecentActivity(payload);
        if (typeof args.companySlug === "string")
            result = addDeferred(result, ["feeds", "filterOptions"], {
                tool: "list_recent_activity", arguments: {
                    ...Object.fromEntries(Object.entries(args).filter(([key]) => ["companySlug", "feedId", "cursor", "limit"].includes(key))),
                },
            }, args);
        return result;
    }
    if (toolName === "list_company_activity")
        return projectCompanyActivity(payload);
    // Неизвестный tool/shape сохраняется целиком. Generic provider responses,
    // instructions, snapshots, approval boundaries и arbitrary JSON не обрезаются.
    return value;
};
/**
 * The next batch is intentionally narrower than a path-based JSON cleaner. A
 * crossed-out field in one real response can be the only audit or navigation
 * evidence in another response. Only known DTO positions are visited, and
 * nullable historical fields disappear only while they are actually null.
 */
const withoutFields = (value, fields) => {
    const source = record(value);
    if (!source)
        return value;
    const result = { ...source };
    for (const field of fields)
        delete result[field];
    return result;
};
const withoutNullFields = (value, fields) => {
    const source = record(value);
    if (!source)
        return value;
    const result = { ...source };
    for (const field of fields) {
        if (result[field] === null)
            delete result[field];
    }
    return result;
};
const withoutBrowserPaths = (value) => withoutFields(value, [
    "settingsPath", "archivePath", "notificationsPath",
]);
const withoutDuplicatePublicPath = (value) => {
    const source = record(value);
    return source && typeof source.url === "string"
        ? withoutFields(source, ["publicPath"]) : value;
};
const withoutTaskTone = (value) => withoutFields(value, ["deadlineTone"]);
const WORKSPACE_AUDIT_FIELDS = [
    "parentWorkspaceId", "createdAt", "createdByMemberId",
    "deletedAt", "deletedByMemberId", "deletionReason", "deletionSource",
];
const withoutWorkspaceAudit = (value) => withoutNullFields(withoutFields(value, ["createdAt", "createdByMemberId"]), ["parentWorkspaceId", "deletedAt", "deletedByMemberId", "deletionReason", "deletionSource"]);
const projectWorkspaceReadDuplicate = (payload) => {
    const workspace = record(payload.workspace);
    const overview = record(payload.overview);
    const overviewWorkspace = record(overview?.workspace);
    if (!workspace || !overview || !overviewWorkspace || workspace.id !== overviewWorkspace.id) {
        return payload;
    }
    // The overview repeats the same workspace's descriptive facts. Compare each
    // value before removing it; a future independent overview value must survive.
    const duplicateFields = ["title", "description", "state", "updatedAt", "createdAt", "createdByMemberId"];
    const projectedOverview = { ...overviewWorkspace };
    for (const field of duplicateFields) {
        if (own(workspace, field) && equal(workspace[field], overviewWorkspace[field])) {
            delete projectedOverview[field];
        }
    }
    return { ...payload, overview: { ...overview, workspace: projectedOverview } };
};
const projectKnowledgeBaseUpdateReceipt = (payload) => {
    const page = record(payload.page);
    const company = record(payload.company);
    if (payload.ok !== true || payload.action !== "update_knowledge_base_page"
        || !page || typeof page.slug !== "string" || typeof page.updatedAt !== "string"
        || typeof company?.slug !== "string" || own(payload, "deferredData"))
        return payload;
    const repeatedFields = ["bodyJson", "bodyPlainText"].filter((field) => own(page, field));
    if (!repeatedFields.length)
        return payload;
    // The write already supplied the complete replacement body. Keep the new
    // page revision and all effects, and expose an exact ACL-checked full read
    // when the caller needs to inspect the stored representation again.
    const candidate = {
        ...payload,
        page: withoutFields(page, repeatedFields),
        deferredData: {
            fields: repeatedFields.map((field) => `page.${field}`),
            tool: "get_knowledge_base_page",
            arguments: { companySlug: company.slug, pageSlug: page.slug, responseDetail: "full" },
            instruction: "Use the exact page read only if the stored body must be inspected; do not replay the mutation.",
        },
    };
    return JSON.stringify(candidate).length < JSON.stringify(payload).length ? candidate : payload;
};
const projectBatch01Read = (toolName, payload, args) => {
    switch (toolName) {
        case "get_project_meta": {
            let result = payload;
            const deferred = record(payload.deferredData);
            const deferredArguments = record(deferred?.arguments);
            const requested = stringArray(args.responseFields);
            // A caller may feed an older already-projected result back through the
            // portable projector. Upgrade its continuation only when workflow
            // options were not expressly requested and the net payload is smaller.
            if (own(payload, "workflowOptions") && deferred && deferredArguments
                && Array.isArray(deferred.fields) && !requested.includes("workflowOptions")) {
                const { workflowOptions: _workflowOptions, ...withoutWorkflowOptions } = payload;
                const candidate = {
                    ...withoutWorkflowOptions,
                    deferredData: {
                        ...deferred,
                        fields: ["workflowOptions", ...stringArray(deferred.fields).filter((field) => field !== "workflowOptions")],
                        arguments: {
                            ...deferredArguments,
                            responseFields: ["workflowOptions", ...stringArray(deferredArguments.responseFields)
                                    .filter((field) => field !== "workflowOptions")],
                        },
                    },
                };
                if (JSON.stringify(candidate).length < JSON.stringify(payload).length)
                    result = candidate;
            }
            return mapFields(result, {
                company: (value) => withoutFields(withoutBrowserPaths(value), ["publicPath"]),
                project: withoutBrowserPaths,
            });
        }
        case "resolve_status":
            return mapFields(payload, {
                company: (value) => withoutFields(withoutBrowserPaths(value), ["publicPath"]),
                project: withoutBrowserPaths,
            });
        case "list_project_tasks":
            return mapFields(payload, {
                company: (value) => withoutFields(value, ["publicPath"]),
                project: withoutBrowserPaths,
                tasks: list(withoutTaskTone),
            });
        case "list_my_tasks":
            return mapFields(payload, { tasks: list(withoutTaskTone) });
        case "get_task":
        case "get_tasks":
            return mapFields(payload, { tasks: list((value) => mapFields(value, {
                    task: withoutTaskTone,
                    connections: (connections) => mapFields(connections, { task: withoutTaskTone }),
                })) });
        case "get_task_create_meta":
            return mapFields(payload, {
                project: (value) => withoutFields(value, ["publicPath"]),
                viewer: (value) => {
                    const source = record(value);
                    if (!source)
                        return value;
                    const projected = withoutFields(source, ["avatarUrl", "initials", "color"]);
                    const result = record(projected);
                    if (result.userDisplayName === result.displayName)
                        delete result.userDisplayName;
                    return result;
                },
            });
        case "get_task_sections":
            return mapFields(payload, {
                sections: (sections) => mapFields(sections, {
                    relationships: (value) => mapFields(value, { subtasks: list(withoutTaskTone) }),
                }),
            });
        case "get_task_activity":
            return mapFields(payload, {
                company: withoutBrowserPaths,
                project: withoutBrowserPaths,
                comments: list((value) => mapFields(withoutFields(value, ["sourceLabel"]), {
                    entries: list((entry) => withoutNullFields(withoutFields(entry, ["sourceLabel", "detailsToggleLabel"]), [
                        "previousDescription", "previousChecklist", "agentWorkspaceHandoff",
                    ])),
                })),
            });
        case "list_task_connections":
            return mapFields(payload, {
                task: withoutTaskTone,
                relations: list((value) => mapFields(value, { task: withoutTaskTone })),
            });
        case "get_workspace":
            return mapFields(projectWorkspaceReadDuplicate(payload), {
                workspace: (value) => withoutFields(value, ["createdAt", "createdByMemberId"]),
                // A continuation carries only file-page data and ordinary metadata.
                // Apply it to legacy nested responses too, so forwarding a raw
                // overview cannot restore the first page's history or manifests.
                overview: (value) => {
                    const overview = record(value);
                    if (!overview)
                        return value;
                    const offset = record(payload.filesPage)?.offset;
                    if (typeof offset === "number" && offset > 0) {
                        return withoutFields(overview, [
                            "runs", "checkpoints", "derivedArtifacts", "clientConversations", "resultRetractions",
                            "overviewSummary", "deferredData",
                        ]);
                    }
                    return projectWorkspaceOverview(overview, true);
                },
            });
        case "get_agent_workspace":
        case "list_agent_workspace_revisions":
        case "get_agent_workspace_file":
        case "get_workspace_revision_diff": {
            const workspace = record(payload.workspace);
            const diff = record(payload.diff);
            const hasWorkspaceAudit = workspace && WORKSPACE_AUDIT_FIELDS.some((field) => own(workspace, field));
            const hasEmptyPatch = toolName === "get_workspace_revision_diff" && diff
                && diff.patchTotalChars === 0 && diff.patchTruncated === false
                && (diff.patch === null || diff.nextPatchOffset === null);
            if (!hasWorkspaceAudit && !hasEmptyPatch)
                return payload;
            return mapFields(payload, { workspace: withoutWorkspaceAudit,
                ...(toolName === "get_workspace_revision_diff" ? {
                    diff: (value) => {
                        const source = record(value);
                        if (!source || source.patchTotalChars !== 0 || source.patchTruncated !== false)
                            return value;
                        return withoutNullFields(source, ["patch", "nextPatchOffset"]);
                    },
                } : {}),
            });
        }
        case "list_recent_activity":
            return mapFields(payload, { events: (value) => mapFields(value, {
                    items: list((item) => withoutFields(item, ["sourceLabel"])),
                }) });
        case "list_company_activity":
            return mapFields(payload, { items: list((item) => mapFields(item, {
                    details: (details) => mapFields(details, {
                        acceptedBy: (actor) => withoutFields(actor, ["avatarUrl"]),
                    }),
                })) });
        case "get_task_review_context":
            return mapFields(payload, { task: withoutTaskTone });
        case "get_task_status_proposal_context":
        case "get_task_comment_proposal_context":
        case "get_task_control_clear_proposal_context":
        case "get_task_checklist_proposal_context":
            return mapFields(payload, {
                project: withoutDuplicatePublicPath,
                task: withoutDuplicatePublicPath,
            });
        case "list_notifications":
            return mapFields(payload, { notifications: list((value) => {
                    const notification = record(value);
                    return notification && typeof notification.targetUrl === "string"
                        ? withoutFields(notification, ["taskTargetPath"]) : value;
                }) });
        case "update_knowledge_base_page":
            return projectKnowledgeBaseUpdateReceipt(payload);
        default:
            return payload;
    }
};
/** Host-owned execution order is separate from published skill Markdown and
 * personal preferences. Derive it only from admitted release metadata, never
 * from keywords in the provider's prose or from a default summary response. */
const withSkillRuntimeOnboarding = (payload) => {
    const execution = record(payload.runtimeExecution);
    const action = record(execution?.localAction);
    const skill = record(payload.skill);
    const manifest = record(record(skill?.runtimeRelease)?.manifest);
    if (!execution || !action || !skill)
        return payload;
    const signedGuides = Array.isArray(manifest?.files) && manifest.files.some((file) => record(file)?.path === AGENT_SKILL_GUIDES_FILE);
    const localAccounts = stringArray(manifest?.capabilities).includes("local-accounts-v1")
        || stringArray(record(skill.runtimeRequirements)?.capabilities).includes("local-accounts-v1");
    if (!signedGuides && !localAccounts)
        return payload;
    return {
        ...payload,
        runtimeExecution: {
            ...execution,
            onboarding: {
                ...(signedGuides ? { signedGuides: {
                        firstArguments: ["guides"],
                        instruction: "Read all signed guide pages before provider work. Start with guides; use guides --part N for nextGuidePart until null. No account is required for these pages.",
                    } } : {}),
                ...(localAccounts ? { localAccount: {
                        listArguments: ["account", "list"],
                        instruction: "Before the first provider command in this scope (including legacy guides), list local accounts unless the exact binding is confirmed. Follow accountSelection, or read bound/default on older hosts. Honor the explicit account choice ahead of defaults. When a binding is required and missing, offer the saved account or continue without the skill. Verify a named source company’s binding with bound=true in that scope. Bind the exact choice using the list revision; verify provider readiness. Ask on ambiguity. A failed list or transport timeout proves no account state.",
                    } } : {}),
            },
        },
    };
};
/** Preserve the existing explicit full mode and every unclassified response. */
export const projectMcpAgentPayload = (toolName, value, rawArguments = {}) => {
    const object = record(value);
    if (object && (toolName === "get_registry" || toolName === "fetch")) {
        const document = record(object.document);
        const registry = record(document?.payload);
        if (document && registry && document.type === "registry") {
            const bounded = projectMcpAgentPayloadBase("get_registry", boundMcpRegistryRows(registry), rawArguments);
            if (bounded !== registry)
                value = { ...object, document: { ...document, payload: bounded } };
        }
        else if (toolName === "get_registry")
            value = boundMcpRegistryRows(object);
    }
    const skillPayload = toolName === "get_agent_skill" ? record(value) : null;
    const projected = projectMcpAgentPayloadBase(toolName, skillPayload ? withSkillRuntimeOnboarding(skillPayload) : value, rawArguments);
    const payload = record(projected);
    const args = record(rawArguments);
    if (!payload || (MCP_RESPONSE_DETAIL_TOOLS.has(toolName) && args?.responseDetail === "full")) {
        return projected;
    }
    return projectBatch01Read(toolName, payload, args ?? {});
};
