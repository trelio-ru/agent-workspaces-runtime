import assert from "node:assert/strict";
import test from "node:test";
import { compactLocalMcpResult, compactLocalNativeMcpResult, compactRemoteDoctorPayload, resolveLocalMcpTextCompatibility, deliverLocalMcpResult } from "../host-runtime/scripts/trelio-mcp-results.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { projectMcpAgentPayload } from "../host-runtime/scripts/trelio-agent-response-projection.mjs";
import { handleLocalMcpMessage } from "../host-runtime/scripts/trelio-remote-mcp.mjs";

test("local Workspace delivery bounds a legacy overview and retains the exact file continuation", () => {
  const workspaceId = "11111111-1111-4111-8111-111111111111";
  const workspaceHead = "a".repeat(40);
  const workspace = { id: workspaceId, acceptedHead: workspaceHead };
  const run = { id: "run", status: "accepted" };
  const files = Array.from({ length: 9_000 }, (_, i) => ({ path: `work/${"long-folder/".repeat(40)}${i}.md` }));
  const derivedArtifacts = Array.from({ length: 250 }, (_, i) => ({
    artifactPath: `derived/report-${i}/text.md`,
    manifestJson: { warnings: Array.from({ length: 25 }, () => "Строка для сверки с источником. ".repeat(25)) },
  }));
  const overview = {
    workspace, runs: [run],
    checkpoints: [{ runId: run.id, summary: "📄".repeat(513), filesChangedJson: files.slice(0, 70) }],
    derivedArtifacts,
  };
  const envelope = payload => ({ structuredContent: payload,
    content: [{ type: "text", text: JSON.stringify(payload) }] });
  const bytes = result => Buffer.byteLength(JSON.stringify(result));
  assert.ok(bytes(files) > 4 * 1024 * 1024 && bytes(derivedArtifacts) > 4 * 1024 * 1024);
  for (const tool of ["get_agent_workspace", "get_agent_workspace_by_scope"]) {
    const raw = { ...overview, acceptedFiles: files };
    const { structuredContent } = compactLocalNativeMcpResult(tool, envelope(raw));
    assert.ok(bytes(structuredContent) < 64 * 1024);
    assert.deepEqual(structuredContent.acceptedFilesRead, { tool: "get_workspace", arguments: { workspaceId } });
    assert.equal(structuredContent.acceptedFiles, undefined);
    assert.equal(structuredContent.derivedArtifacts, undefined);
    assert.equal(structuredContent.checkpoints[0].summary, "📄".repeat(512));
    assert.equal(structuredContent.checkpoints[0].filesChangedJson, undefined);
    assert.equal(projectMcpAgentPayload(tool, raw, { responseDetail: "full" }), raw);
  }
  const filesPage = { workspaceHead, offset: 100, total: files.length, nextArguments: { workspaceHead, offset: 200 } };
  const acceptedFiles = files.slice(100, 200);
  const source = { workspace, filesPage, overview: { ...overview, acceptedFiles } };
  const delivered = compactLocalNativeMcpResult("get_workspace", envelope(source));
  assert.ok(bytes(delivered) < 64 * 1024);
  assert.deepEqual(delivered.structuredContent.filesPage, filesPage);
  assert.deepEqual(delivered.structuredContent.overview, { workspace, acceptedFiles });
});

test("local exact task and final instruction page delivery preserve the chat title reminder", () => {
  const reminder = "Codex only: after assembling and verifying every instruction page, call codex_app__set_thread_title once with tasks[0].task.title";
  for (const [tool, payload] of [
    ["get_task", { effectiveInstructions: { status: "loaded" }, tasks: [{ task: { title: "Human title" } }], codexThreadTitleReminder: reminder }],
    ["get_task_instruction_page", { responseKind: "instruction_page_batch", nextPageIndex: null, parts: [{ markdown: "Working rules" }], codexThreadTitleReminder: reminder }],
  ]) {
    const textOnly = compactLocalNativeMcpResult(tool, { content: [{ type: "text", text: JSON.stringify(payload) }] });
    assert.equal(JSON.parse(textOnly.content[0].text).codexThreadTitleReminder, reminder);
    const structured = compactLocalNativeMcpResult(tool, { structuredContent: payload,
      content: [{ type: "text", text: JSON.stringify(payload) }] });
    assert.equal(structured.structuredContent.codexThreadTitleReminder, reminder);
    if (tool === "get_task_instruction_page") assert.equal(structured.structuredContent.tasks, undefined);
  }
});

test("Antigravity text-only local delivery follows hydration/projection and keeps App grants hidden", async () => {
  const payload = { task: { title: "Расшифрованная задача", assignee: { displayName: "Анна", profileNote: "Проверяет договоры", avatarUrl: "decorative" } } };
  const hydrated = compactLocalNativeMcpResult("get_task", { structuredContent: payload,
    content: [{ type: "text", text: JSON.stringify(payload) }], _meta: { capabilityToken: "hidden-human-only" } });
  const message = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fixture" } };
  const normal = await handleLocalMcpMessage(message, { callTool: async () => hydrated });
  const compatible = await handleLocalMcpMessage(message, { callTool: async () => hydrated, textCompatibility: true });
  assert.deepEqual(compatible.result.structuredContent, normal.result.structuredContent);
  assert.deepEqual(JSON.parse(compatible.result.content[0].text), normal.result.structuredContent);
  assert.equal(compatible.result.structuredContent.task.assignee.profileNote, "Проверяет договоры");
  assert.equal(compatible.result.structuredContent.task.assignee.avatarUrl, undefined);
  assert.equal(compatible.result._meta, hydrated._meta);
  assert.doesNotMatch(compatible.result.content[0].text, /hidden-human-only/u);
  for (const client of ["codex", "claude-code", "cursor"]) {
    const unchanged = await handleLocalMcpMessage(message, { callTool: async () => hydrated, textCompatibility: false });
    assert.equal(JSON.stringify(unchanged), JSON.stringify(normal), client);
  }
});

test("only the exact native Antigravity manifest selects local text compatibility", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-text-delivery-"));
  try {
    const environment = { TRELIO_PLUGIN_ROOT: root, CODEX_THREAD_ID: "unrelated", CLIENT_KIND: "antigravity" };
    assert.equal(await resolveLocalMcpTextCompatibility(environment), false);
    await fs.writeFile(path.join(root, "plugin.json"), JSON.stringify({ name: "trelio-agent-workspaces" }));
    assert.equal(await resolveLocalMcpTextCompatibility(environment), true);
    await fs.writeFile(path.join(root, "plugin.json"), JSON.stringify({ name: "other" }));
    assert.equal(await resolveLocalMcpTextCompatibility(environment), false);
    await fs.rm(path.join(root, "plugin.json"));
    await fs.writeFile(path.join(root, "gigacode-extension.json"), JSON.stringify({ name: "trelio-agent-workspaces", version: "3.2.3" }));
    assert.equal(await resolveLocalMcpTextCompatibility(environment), false);
    await fs.writeFile(path.join(root, "gigacode-extension.json"), JSON.stringify({ name: "other" }));
    assert.equal(await resolveLocalMcpTextCompatibility(environment), false);
    await fs.rm(path.join(root, "gigacode-extension.json"));
    await fs.symlink(path.join(root, "nonexistent"), path.join(root, "plugin.json"));
    assert.equal(await resolveLocalMcpTextCompatibility(environment), false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("local mutation projection preserves all equal executors and their semantic profile notes", () => {
  const executors = [
    { memberId: "first", displayName: "Первый", avatarUrl: "decorative" },
    { memberId: "second", displayName: "Второй", profileNote: "Согласует договоры", initials: "В" },
    { groupId: "group", entityType: "group", displayName: "Команда", color: "blue" },
  ];
  for (const tool of ["create_task", "update_task_assignee", "apply_task_patch"]) {
    const payload = { task: { id: "task", assignee: executors[0], assignees: executors, assigneeMemberIds: ["first", "second"], assigneeGroupIds: ["group"] } };
    const result = compactLocalNativeMcpResult(tool, { structuredContent: payload, content: [{ type: "text", text: JSON.stringify(payload) }] });
    assert.deepEqual(result.structuredContent.task.assigneeMemberIds, ["first", "second"]);
    assert.equal(result.structuredContent.task.assignees.length, 3);
    assert.equal(result.structuredContent.task.assignees[1].profileNote, executors[1].profileNote);
    assert.equal(result.structuredContent.task.assignees[2].groupId, "group");
    assert.ok(result.structuredContent.task.assignees.every((person) => !person.avatarUrl && !person.initials && !person.color));
  }
});

test("local MCP emits one copy of successful data without altering hidden App capabilities", async () => {
  const structuredContent = { proposalId: "proposal", revision: 2, bodyText: "private proposal".repeat(500) };
  const metadata = { ui: { resourceUri: "ui://trelio/test" }, capabilityToken: "hidden-human-only" };
  const original = { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }], _meta: metadata };
  const response = await handleLocalMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fixture" } }, {
    callTool: async () => original,
  });
  assert.equal(response.result.structuredContent, structuredContent);
  assert.equal(response.result._meta, metadata);
  assert.doesNotMatch(response.result.content[0].text, /private proposal|hidden-human-only/u);
  assert.match(response.result.content[0].text, /structuredContent/u);
  assert.ok(JSON.stringify(response.result).length < JSON.stringify(original).length * 0.55);
  assert.equal(compactLocalMcpResult(response.result), response.result);
});

test("local MCP preserves errors, independent text, partial projections and mixed media", () => {
  const structuredContent = { a: 1, b: 2 };
  const duplicate = { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
  for (const result of [
    null,
    { ...duplicate, isError: true },
    { ...duplicate, content: [{ type: "text", text: "Human explanation" }] },
    { ...duplicate, content: [{ type: "text", text: JSON.stringify({ a: 1 }) }] },
    { ...duplicate, content: [{ type: "text", text: JSON.stringify({ ...structuredContent, extra: "must survive" }) }] },
    { ...duplicate, content: [...duplicate.content, { type: "image", data: "image", mimeType: "image/png" }] },
    { content: duplicate.content },
  ]) assert.equal(compactLocalMcpResult(result), result);
});

test("local projection preserves hydrated notes, explicit states and arbitrary document keys", () => {
  const person = { memberId: "member", displayName: "Анна – закупки", userDisplayName: "Анна Иванова",
    displayNameOverride: "Анна – закупки", profileNote: "Отвечает за договоры", avatarUrl: "image", initials: "АИ", color: "slate" };
  const payload = { schemaVersion: 3, taskRevision: { id: "task", updatedAt: "exact" }, sections: {
    controls: { controls: [{ createdBy: person, permissions: { canClear: false }, note: null }] },
    custom_fields: { customFields: { color: "green", avatarUrl: "user-value" } },
  } };
  const expected = projectMcpAgentPayload("get_task_sections", payload);
  for (const original of [
    { content: [{ type: "text", text: JSON.stringify(payload) }] },
    { structuredContent: payload, content: [{ type: "text", text: JSON.stringify(payload) }], _meta: { secret: "hidden" } },
  ]) {
    const result = compactLocalNativeMcpResult("get_task_sections", original);
    const value = result.structuredContent ?? JSON.parse(result.content[0].text);
    assert.deepEqual(value, expected);
    assert.equal(value.sections.controls.controls[0].createdBy.profileNote, person.profileNote);
    assert.equal(value.sections.controls.controls[0].createdBy.userDisplayName, person.userDisplayName);
    assert.equal("avatarUrl" in value.sections.controls.controls[0].createdBy, false);
    assert.equal(value.sections.controls.controls[0].permissions.canClear, false);
    assert.equal(value.sections.controls.controls[0].note, null);
    assert.deepEqual(value.sections.custom_fields, payload.sections.custom_fields);
    assert.equal(result._meta, original._meta);
  }
});

test("local hydration applies the conservative notification and page receipt projection", () => {
  const notifications = { notifications: [{ id: "notice-1", taskTargetPath: "/demo/tasks/1/",
    targetUrl: "https://example.invalid/demo/tasks/1/", readAt: null }],
  pagination: { hasMore: false } };
  const localNotices = compactLocalNativeMcpResult("list_notifications", {
    structuredContent: notifications,
    content: [{ type: "text", text: JSON.stringify(notifications) }],
  }).structuredContent;
  assert.equal("taskTargetPath" in localNotices.notifications[0], false);
  assert.equal(localNotices.notifications[0].targetUrl, notifications.notifications[0].targetUrl);
  assert.equal(localNotices.notifications[0].readAt, null);

  const page = { ok: true, action: "update_knowledge_base_page", company: { slug: "demo" },
    page: { id: "page-1", slug: "article", updatedAt: "2026-09-24T00:00:00.000Z",
      bodyPlainText: "Содержимое ".repeat(100) } };
  const localPage = compactLocalNativeMcpResult("update_knowledge_base_page", {
    structuredContent: page, content: [{ type: "text", text: JSON.stringify(page) }],
  }).structuredContent;
  assert.equal("bodyPlainText" in localPage.page, false);
  assert.equal(localPage.page.updatedAt, page.page.updatedAt);
  assert.equal(localPage.deferredData.arguments.responseDetail, "full");
});

test("local workspace inventory keeps accepted head and removes mirror routing metadata", () => {
  const company = { id: "company", slug: "demo", name: "Demo" };
  const project = { id: "project", slug: "mobile", name: "Mobile" };
  const payload = {
    schemaVersion: 1,
    provider: "local_company_context",
    owner: { scope: "project", company, project },
    generation: "accepted-generation",
    workspaces: [{
      id: "workspace-1", title: "Архитектура", description: "Решение команды",
      state: "active", ownerScope: "project", company, project,
      accessibleThroughProjectIds: ["project"], acceptedHead: "a".repeat(40),
      permissions: { canRead: true, canWrite: false },
    }],
  };
  const compact = compactLocalNativeMcpResult("list_workspaces", {
    content: [{ type: "text", text: JSON.stringify(payload) }],
  });
  const result = JSON.parse(compact.content[0].text);
  assert.equal(result.provider, "local_company_context");
  assert.equal(result.generation, "accepted-generation");
  assert.deepEqual(result.owner, payload.owner);
  assert.deepEqual(result.workspaces[0], {
    id: "workspace-1", title: "Архитектура", description: "Решение команды",
    state: "active", ownerScope: "project", permissions: { canRead: true, canWrite: false },
    acceptedHead: "a".repeat(40),
  });
});

test("local task lists and proposal reviews use the generated shared-entity contracts", () => {
  const company = { id: "company", slug: "demo", name: "Demo" };
  const project = { id: "project", slug: "mobile", name: "Mobile" };
  const status = { id: "status", code: "active", name: "В работе", kind: "active" };
  const actor = { memberId: "member", displayName: "Анна", username: "anna", profileNote: "Закупки" };
  const tasks = Array.from({ length: 10 }, (_, index) => ({
    id: `task-${index}`, number: index + 1, title: `Задача ${index + 1}`,
    company, project, status, createdBy: actor, assignee: actor, participants: [actor],
  }));
  const listEnvelope = { content: [{ type: "text", text: JSON.stringify({
    company, project, tasks, pagination: { total: tasks.length, hasMore: false },
  }) }] };
  const compactList = JSON.parse(compactLocalNativeMcpResult(
    "list_project_tasks", listEnvelope, { companySlug: "demo", projectSlug: "mobile" },
  ).content[0].text);
  assert.deepEqual(compactList.sharedTaskFields, ["company", "project"]);
  assert.equal(compactList.taskListEntities.statuses.length, 1);
  assert.equal(compactList.taskListEntities.actors.length, 1);
  assert.equal(compactList.tasks[0].statusRef, 0);
  assert.equal(compactList.tasks[0].participantRefs[0], 0);

  const run = { id: "run", status: "accepted" };
  const contextRequest = { runId: "run" };
  const proposalProject = { ...project, publicPath: "/demo/mobile/", url: "https://example.invalid/demo/mobile/" };
  const task = { id: "task-1", number: 1, currentStatus: status,
    publicPath: "/demo/mobile/tasks/1/", url: "https://example.invalid/demo/mobile/tasks/1/" };
  const instruction = "Static proposal instruction ".repeat(40);
  const comment = {
    schemaVersion: 4, run, contextRequest, company, project: proposalProject, task,
    stateRevision: 7, currentDraft: null,
    proposalAuthoring: { voice: "first_person", instruction },
    authoringBasis: { snapshotSha256: "a".repeat(64), instruction },
  };
  const reviewEnvelope = { content: [{ type: "text", text: JSON.stringify({
    schemaVersion: 1,
    task: { id: "task-1", status }, controls: [], checklists: [],
    proposalContexts: {
      comment,
      checklist: { schemaVersion: 1, run, contextRequest, company, project: proposalProject, task,
        stateRevision: 8, currentDraft: null },
    },
    instruction,
  }) }] };
  const compactReview = JSON.parse(compactLocalNativeMcpResult(
    "get_task_review_context", reviewEnvelope, { runId: "run", proposalKinds: ["comment", "checklist"] },
  ).content[0].text);
  assert.equal(compactReview.proposalContexts.comment.stateRevision, 7);
  assert.equal(compactReview.proposalContexts.checklist.stateRevision, 8);
  assert.equal(compactReview.proposalContexts.comment.authoringBasis.snapshotSha256, "a".repeat(64));
  assert.equal(compactReview.proposalContexts.comment.task, undefined);
  assert.equal(compactReview.proposalEntities.tasks[compactReview.proposalContexts.comment.taskRef].id, "task-1");
  assert.equal("publicPath" in compactReview.proposalEntities.projects[0], false);
  assert.equal("publicPath" in compactReview.proposalEntities.tasks[0], false);
  assert.equal(compactReview.proposalEntities.projects[0].url, proposalProject.url);
  assert.equal(compactReview.proposalEntities.tasks[0].url, task.url);
  assert.match(compactReview.proposalContexts.comment.proposalAuthoring.instructionKey,
    /^task-proposal-instruction-sha256:[0-9a-f]{64}$/u);
  assert.equal(compactReview.proposalInstructionSource, "tool_description");
});

test("local exact reads restore selected deferred fields without changing errors or human App results", () => {
  const payload = { company: { slug: "demo" }, contact: { id: "contact", description: "Details" }, options: { contacts: ["Другой контакт\n".repeat(100)] } };
  const envelope = { content: [{ type: "text", text: JSON.stringify(payload) }] };
  const compact = JSON.parse(compactLocalNativeMcpResult("get_contact", envelope).content[0].text);
  assert.equal(compact.deferredData.tool, "get_contact");
  assert.deepEqual(compact.deferredData.arguments.responseFields, ["options"]);
  const full = compactLocalNativeMcpResult(compact.deferredData.tool, envelope, compact.deferredData.arguments);
  assert.deepEqual(JSON.parse(full.content[0].text), payload);
  const error = { ...envelope, isError: true };
  assert.equal(compactLocalNativeMcpResult("get_contact", error), error);
  for (const tool of ["get_task_proposal_app_state", "render_task_proposals", "external_provider_tool"]) {
    assert.deepEqual(compactLocalNativeMcpResult(tool, envelope), envelope);
  }
});

test("local skill detail loads authority sections lazily and reuses only an exact in-context revision", () => {
  const payload = {
    instructionsValidUntil: "2026-09-16T10:00:00.000Z",
    companySlug: "demo",
    projectSlug: "mobile",
    updatePolicy: "current",
    skill: {
      id: "provider-skill",
      title: "Provider skill",
      version: "3.1.0",
      currentReleaseId: "release-3",
      readiness: { company: "configured", personal: "configured" },
      instructionsMarkdown: "Полные обязательные инструкции\n".repeat(300),
      personalRules: { memberId: "member", revisionId: "personal-1", version: 1,
        instructionsMarkdown: "Мой адрес", authority: "Личный слой" },
      connectionDefinition: { fields: [{ key: "account" }] },
      connection: { id: "connection", config: { account: "demo" }, secretBindings: [] },
      runtimeRequirements: { capabilities: ["network"] },
      runtimeRelease: {
        releaseId: "release-3",
        trustLevel: "company_unverified",
        manifest: { commands: ["run"] },
        publication: { id: "publication-3", summary: "Версия администратора" },
      },
      remoteMcp: null,
    },
    localIdentity: { companyId: "company", projectId: "project", connectionId: "connection" },
    runtimeExecution: {
      releaseId: "release-3",
      trust: { level: "company_unverified", publication: { id: "publication-3", summary: "Версия администратора" } },
      localAction: { schemaVersion: 1, operation: "skill_run", parameters: { releaseId: "release-3" } },
      command: ["legacy", "run"],
    },
    remoteMcpExecution: null,
  };
  const envelope = { content: [{ type: "text", text: JSON.stringify(payload) }] };
  const baseArgs = { companySlug: "demo", projectSlug: "mobile", skillId: "provider-skill" };
  const summary = JSON.parse(compactLocalNativeMcpResult("get_agent_skill", envelope, baseArgs).content[0].text);
  assert.equal(summary.skill.instructionsMarkdown, undefined);
  assert.equal(summary.skill.platformInstructions, undefined);
  assert.equal(summary.skill.personalRules, undefined);
  assert.equal(summary.runtimeExecution, undefined);
  assert.deepEqual(summary.deferredData.sections, ["instructions", "connection", "execution", "publication"]);
  assert.match(summary.skill.instructionKey, /demo:mobile:provider-skill:release-3/u);

  const selectedArgs = { ...baseArgs, sections: ["instructions", "execution"] };
  const selected = JSON.parse(compactLocalNativeMcpResult("get_agent_skill", envelope, selectedArgs).content[0].text);
  assert.equal(selected.skill.instructionsMarkdown, payload.skill.instructionsMarkdown);
  assert.match(selected.skill.platformInstructions, /source window.*in one type-text call.*fresh frameId/u);
  assert.deepEqual(selected.skill.personalRules, payload.skill.personalRules);
  assert.deepEqual(selected.runtimeExecution.localAction, payload.runtimeExecution.localAction);
  assert.equal(selected.runtimeExecution.command, undefined);
  assert.equal(selected.runtimeExecution.trust.publication, undefined);
  assert.equal(selected.runtimeExecution.trust.publicationSection, "publication");

  // A key is only an acknowledgement that the complete Markdown is still in
  // this model context; a different project creates a different key.
  const reused = JSON.parse(compactLocalNativeMcpResult("get_agent_skill", envelope, {
    ...selectedArgs,
    knownInstructionKey: summary.skill.instructionKey,
  }).content[0].text);
  assert.equal(reused.skill.instructionsMarkdown, undefined);
  assert.equal(reused.skill.platformInstructions, undefined);
  assert.equal(reused.skill.personalRules, undefined);
  // Local hydration delivers the same separate personal layer; changing it or
  // clearing it invalidates reuse without modifying the signed base Markdown.
  for (const personalRules of [
    { ...payload.skill.personalRules, revisionId: "personal-2" },
    { ...payload.skill.personalRules, memberId: "other" },
    { ...payload.skill.personalRules, revisionId: "personal-cleared", instructionsMarkdown: "" },
  ]) {
    const changed = projectMcpAgentPayload("get_agent_skill", {
      ...payload, skill: { ...payload.skill, personalRules },
    }, { ...selectedArgs, knownInstructionKey: selected.skill.instructionKey });
    assert.notEqual(changed.skill.instructionKey, selected.skill.instructionKey);
    assert.equal(changed.skill.instructionsMarkdown, payload.skill.instructionsMarkdown);
    assert.equal(Boolean(changed.skill.personalRules), Boolean(personalRules.instructionsMarkdown));
  }
  assert.deepEqual(reused.responseProjection.includedSections, ["execution"]);
  assert.deepEqual(reused.responseProjection.reusedSections, ["instructions"]);
  const trial = { draftId: "draft", expectedRevision: 2, expectedReleaseId: "release-3" };
  const trialEnvelope = { content: [{ type: "text", text: JSON.stringify({ ...payload,
    skill: { ...payload.skill, authorTrial: { cachePolicy: "live_admission_only" } } }) }] };
  const authorRead = JSON.parse(compactLocalNativeMcpResult("get_agent_skill", trialEnvelope, {
    ...selectedArgs, trial, knownInstructionKey: summary.skill.instructionKey,
  }).content[0].text);
  assert.equal(authorRead.skill.instructionsMarkdown, payload.skill.instructionsMarkdown);
  assert.deepEqual(authorRead.responseProjection.reusedSections, []);
  assert.deepEqual(authorRead.deferredData.arguments.trial, trial);
  const otherProject = projectMcpAgentPayload("get_agent_skill", { ...payload, projectSlug: "other" }, {
    ...selectedArgs,
    projectSlug: "other",
    knownInstructionKey: summary.skill.instructionKey,
  });
  assert.equal(otherProject.skill.instructionsMarkdown, payload.skill.instructionsMarkdown);
  const commandOnlyEnvelope = { content: [{ type: "text", text: JSON.stringify({
    ...payload,
    runtimeExecution: { releaseId: "release-3", trust: { level: "platform_verified" }, command: ["legacy", "only"] },
  }) }] };
  const commandOnly = JSON.parse(compactLocalNativeMcpResult(
    "get_agent_skill", commandOnlyEnvelope, { ...baseArgs, sections: ["execution"] },
  ).content[0].text);
  assert.equal(commandOnly.runtimeExecution.command, undefined);
  assert.equal(commandOnly.runtimeExecution.releaseId, "release-3");
});

test("local task mutation returns a compact receipt with an exact section continuation", () => {
  const payload = {
    ok: true,
    action: "update_task_title",
    replayed: false,
    task: {
      id: "task-id", number: 61, updatedAt: "revision", title: "Новый заголовок",
      descriptionPlainText: "Полное описание\n".repeat(500),
      descriptionJson: { type: "doc", content: [{ type: "paragraph" }] },
      commentsIncluded: true,
      comments: Array.from({ length: 40 }, (_, index) => ({ id: `comment-${index}`, content: "Контекст" })),
      checklists: [{ id: "checklist" }],
      availableMembers: Array.from({ length: 20 }, (_, index) => ({ memberId: `member-${index}`, displayName: `Участник ${index}` })),
    },
    document: { id: "task:demo/mobile/61", url: "/demo/mobile/tasks/61/", text: "duplicate", metadata: { company: "demo", project: "mobile", taskNumber: 61 } },
  };
  const compact = projectMcpAgentPayload("update_task_title", payload, {
    companySlug: "demo", projectSlug: "mobile", taskNumber: 61,
  });
  assert.equal(compact.task.comments, undefined);
  assert.equal(compact.task.descriptionJson, undefined);
  assert.equal(compact.task.availableMembers, undefined);
  assert.equal(compact.document.text, undefined);
  assert.equal(compact.task.summary.descriptionTruncated, true);
  assert.equal(compact.task.deferredSections.tool, "get_task_sections");
  assert.deepEqual(compact.task.deferredSections.arguments.companySlug, "demo");
  assert.ok(JSON.stringify(compact).length < JSON.stringify(payload).length * 0.25);
});

test("local task update plan preserves the decision surface without the repeated full task", () => {
  const payload = {
    dryRun: true,
    ok: false,
    task: {
      id: "task-id",
      number: 61,
      permissions: { canEditTask: true },
      descriptionPlainText: "Полное описание\n".repeat(500),
      descriptionJson: { type: "doc", content: [{ type: "paragraph" }] },
      commentsIncluded: true,
      commentsPagination: { total: 40 },
      comments: Array.from({ length: 5 }, (_, index) => ({ id: `comment-${index}`, content: "Контекст" })),
      availableMembers: Array.from({ length: 20 }, (_, index) => ({ memberId: `member-${index}`, displayName: `Участник ${index}` })),
      templates: Array.from({ length: 10 }, (_, index) => ({ id: `template-${index}` })),
    },
    requestedChanges: [{ field: "dueAt", value: "2026-09-20" }],
    validationMessages: ["Missing update scope"],
    absenceConflicts: [{ memberId: "member-1", startsAt: "2026-09-19", endsAt: "2026-09-21" }],
    requiresAbsenceConflictAcknowledgement: true,
  };
  const compact = projectMcpAgentPayload("plan_task_update", payload, {
    companySlug: "demo", projectSlug: "mobile", taskNumber: 61,
  });
  assert.deepEqual(compact.requestedChanges, payload.requestedChanges);
  assert.deepEqual(compact.validationMessages, payload.validationMessages);
  assert.deepEqual(compact.absenceConflicts, payload.absenceConflicts);
  assert.equal(compact.task.comments, undefined);
  assert.equal(compact.task.availableMembers, undefined);
  assert.equal(compact.task.templates, undefined);
  assert.equal(compact.task.deferredSections.tool, "get_task_sections");
  assert.equal(compact.task.deferredSections.available.find(({ name }) => name === "comments").itemCount, 40);
  assert.ok(JSON.stringify(compact).length < JSON.stringify(payload).length * 0.3);
});

test("local project reads defer specialist metadata and reuse only exact authority bytes", () => {
  const revisionKey = "a".repeat(64);
  const effectiveInstructions = {
    schemaVersion: 1,
    status: "loaded",
    revisionKey,
    workingRules: {
      platformRevision: { id: "platform", version: 1, sha256: "b".repeat(64) },
      companyRevision: null,
      projectRevision: null,
      compiledMarkdown: "Точные правила\n".repeat(500),
    },
    personalProfile: { revisionId: "profile", version: 1, compiledMarkdown: "Профиль\n".repeat(100) },
  };
  const statuses = [{ id: "status", code: "queue" }];
  const payload = {
    effectiveInstructions,
    company: { slug: "demo" },
    project: { slug: "mobile" },
    statuses,
    taskCreate: { statuses, defaults: { statusCode: "queue", urgency: 0 } },
    taskCustomFields: { companyFields: Array.from({ length: 20 }, (_, index) => ({ id: `field-${index}` })) },
    taskTemplates: Array.from({ length: 20 }, (_, index) => ({ id: `template-${index}` })),
    availableMembers: [{ memberId: "member", displayName: "Анна" }],
    availableMemberGroups: [],
    members: [{ memberId: "member", displayName: "Анна" }],
    memberGroups: [],
  };
  const cold = projectMcpAgentPayload("get_project_meta", payload, {
    companySlug: "demo", projectSlug: "mobile",
  });
  assert.equal(cold.taskTemplates, undefined);
  assert.equal(cold.taskCustomFields, undefined);
  assert.equal(cold.members, undefined);
  assert.equal(cold.taskCreate.statuses, undefined);
  assert.deepEqual(cold.effectiveInstructions.nextReadArguments, { knownInstructionRevisionKey: revisionKey });

  const warm = projectMcpAgentPayload("get_project_meta", payload, {
    companySlug: "demo", projectSlug: "mobile", knownInstructionRevisionKey: revisionKey,
  });
  assert.equal(warm.effectiveInstructions.workingRules.compiledMarkdown, undefined);
  assert.equal(warm.effectiveInstructions.personalProfile.compiledMarkdown, undefined);
  assert.equal(warm.effectiveInstructions.reusedInstructionRevisionKey, revisionKey);

  const stale = projectMcpAgentPayload("get_task_create_meta", {
    effectiveInstructions,
    project: { slug: "mobile" },
    statuses,
    availableMembers: [],
    availableMemberGroups: [],
  }, { knownInstructionRevisionKey: "c".repeat(64) });
  assert.equal(stale.effectiveInstructions.workingRules.compiledMarkdown, effectiveInstructions.workingRules.compiledMarkdown);
  assert.equal(stale.effectiveInstructions.reusedInstructionRevisionKey, undefined);
});

test("local regular-work detail uses the generated native response projection", () => {
  const payload = {
    company: { slug: "demo" },
    project: { slug: "mobile" },
    set: { id: "99999999-9999-4999-8999-999999999999", revision: 4, latePolicy: "missed" },
    items: [{ id: "item-1", revision: 2, mode: "check", requireNote: true,
      latePolicy: "overdue", checkDeadline: { weekday: "thu", time: "10:30" } }],
    current: [{ id: "occurrence-1", dateKey: "2026-09-18", dueDateKey: "2026-09-17", dueTime: "10:30",
      isDone: false, lateStatus: "overdue", hasComments: true, hasUnreadComments: true }],
    history: { nextCursor: "cGFnZQ", occurrences: Array.from({ length: 20 }, (_, index) => ({ id: `old-${index}` })) },
    preparation: { missing: [] },
    options: { availableMembers: [{ memberId: "member", displayName: "Анна", avatarUrl: "image" }] },
  };
  const envelope = { content: [{ type: "text", text: JSON.stringify(payload) }] };
  const compact = JSON.parse(compactLocalNativeMcpResult(
    "get_regular_work",
    envelope,
    { companySlug: "demo", projectSlug: "mobile", setId: "99999999-9999-4999-8999-999999999999" },
  ).content[0].text);
  assert.equal(compact.deferredData.tool, "get_regular_work");
  assert.deepEqual(compact.deferredData.fields, ["history", "preparation", "options"]);
  assert.deepEqual(compact.items, payload.items);
  assert.deepEqual(compact.current, payload.current);

  const selected = JSON.parse(compactLocalNativeMcpResult(
    "get_regular_work",
    envelope,
    compact.deferredData.arguments,
  ).content[0].text);
  assert.deepEqual(selected.history, payload.history);
  const older = { history: {
    periodKeys: ["2026-07-03"], nextCursor: null, occurrences: [{
      id: "old-20", dateKey: "2026-07-03", dueDateKey: "2026-07-02", dueTime: "10:30",
      note: "Выполнено", isDone: true, lateStatus: null, hasComments: false, hasUnreadComments: false,
    }],
  } };
  const page = JSON.parse(compactLocalNativeMcpResult(
    "get_regular_work",
    { content: [{ type: "text", text: JSON.stringify(older) }] },
    { companySlug: "demo", projectSlug: "mobile", setId: payload.set.id, historyCursor: selected.history.nextCursor },
  ).content[0].text);
  assert.deepEqual(page, older, "explicit history pages must not be deferred again");
  assert.deepEqual(selected.preparation, payload.preparation);
  assert.equal(selected.options.availableMembers[0].displayName, "Анна");
  assert.equal(selected.options.availableMembers[0].avatarUrl, undefined);

  const full = JSON.parse(compactLocalNativeMcpResult(
    "get_regular_work",
    envelope,
    { companySlug: "demo", projectSlug: "mobile", setId: payload.set.id, responseDetail: "full" },
  ).content[0].text);
  assert.deepEqual(full, payload, "Compatibility full read still exposes the original hydrated DTO");

  const occurrencePayload = {
    company: payload.company,
    project: payload.project,
    set: payload.set,
    item: payload.items[0],
    occurrence: payload.current[0],
    comments: [{ id: "comment-1", type: "manual", bodyPlainText: "Проверить причину" }],
    commentsPagination: { total: 1, hasMore: false },
  };
  const occurrenceEnvelope = { content: [{ type: "text", text: JSON.stringify(occurrencePayload) }] };
  const exactOccurrence = JSON.parse(compactLocalNativeMcpResult(
    "get_regular_work",
    occurrenceEnvelope,
    { companySlug: "demo", projectSlug: "mobile", setId: payload.set.id, occurrenceId: "occurrence-1" },
  ).content[0].text);
  assert.deepEqual(exactOccurrence, occurrencePayload);
  assert.equal(exactOccurrence.deferredData, undefined);

  const commentResult = JSON.parse(compactLocalNativeMcpResult(
    "create_regular_check_comment",
    occurrenceEnvelope,
    { companySlug: "demo", projectSlug: "mobile", setId: payload.set.id, occurrenceId: "occurrence-1" },
  ).content[0].text);
  assert.deepEqual(commentResult, occurrencePayload);
});

test("local file read carries exactly one full copy with revision and coverage", () => {
  const payload = { text: "Большой файл\n".repeat(500), revisionHead: "exact-head", truncated: true, nextOffset: 500 };
  const original = { structuredContent: payload, content: [{ type: "text", text: payload.text }] };
  const compact = compactLocalNativeMcpResult("get_agent_workspace_file", original);
  assert.equal(compact.structuredContent, payload);
  assert.doesNotMatch(compact.content[0].text, /Большой файл/);
  assert.equal(compactLocalNativeMcpResult("external_provider_tool", original).content, original.content);
});

test("provider doctor omits only unselected schemas, and exact read restores required arguments", async () => {
  const payload = { ok: true, toolPolicy: "all_read_only", configFingerprint: "fingerprint", ignoredTools: [{ name: "write", reason: "write_like_name" }], tools: [
    { name: "read_one", description: "Find records", annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: { type: "object", required: ["sourceId"], properties: { sourceId: { type: "string" } }, additionalProperties: false } },
    { name: "read_two", description: "Read a second domain", inputSchema: { type: "object", required: ["revision"] } },
  ] };
  const args = {
    companyId: "11111111-1111-4111-8111-111111111111",
    projectId: "22222222-2222-4222-8222-222222222222",
    skillId: "generic-skill",
    releaseId: "33333333-3333-4333-8333-333333333333",
  };
  const catalog = compactRemoteDoctorPayload(payload, args);
  assert.equal(catalog.tools.length, 2);
  assert.equal(catalog.tools[0].inputSchema, undefined);
  assert.deepEqual(catalog.ignoredTools, payload.ignoredTools);
  assert.equal(catalog.configFingerprint, payload.configFingerprint);
  assert.deepEqual(catalog.schemaSelection.arguments, args);
  const next = { ...catalog.schemaSelection.arguments, schemaToolName: "read_one" };
  const catalogue = await handleLocalMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" },
    { loadCatalogPermissions: async () => ({}) });
  const { inputSchema } = catalogue.result.tools.find(tool => tool.name === catalog.schemaSelection.tool);
  assert.ok(inputSchema.required.every(field => Object.hasOwn(next, field)));
  assert.ok(Object.keys(next).every(field => Object.hasOwn(inputSchema.properties, field)));
  const exact = compactRemoteDoctorPayload(payload, next);
  assert.deepEqual(exact.tools[0], payload.tools[0]);
  assert.equal(exact.tools[1].inputSchema, undefined);
  assert.equal(exact.schemaSelection.found, true);
  assert.equal(compactRemoteDoctorPayload(payload, { ...args, schemaToolName: "unknown" }).schemaSelection.found, false);
  assert.equal(payload.tools[0].inputSchema.required[0], "sourceId", "Original doctor/credential validation result stays intact");
});


test("local skill guard measures complete hydrated and final text-compatible envelopes", () => {
  const skill = { companySlug: "sample", skill: { id: "synthetic", version: "1.0.0", instructionsMarkdown: "a".repeat(23000) } };
  const original = { structuredContent: skill, content: [{ type: "text", text: JSON.stringify(skill) }] };
  const projected = compactLocalNativeMcpResult("get_agent_skill", original, { sections: ["instructions"] });
  assert.equal(projected.isError, undefined);
  const resultWithText = deliverLocalMcpResult(projected, true, "get_agent_skill");
  assert.equal(resultWithText.structuredContent, undefined);
  assert.deepEqual(JSON.parse(resultWithText.content[0].text), projected.structuredContent);
  assert.ok(Buffer.byteLength(JSON.stringify(resultWithText)) <= 40000);
  const oversized = structuredClone(original);
  oversized.structuredContent.skill.instructionsMarkdown = "я".repeat(28000);
  oversized.content[0].text = JSON.stringify(oversized.structuredContent);
  const result = compactLocalNativeMcpResult("get_agent_skill", oversized, { sections: ["instructions"] });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.code, "AGENT_SKILL_RESPONSE_TOO_LARGE");
  assert.doesNotMatch(JSON.stringify(result), /instructionsMarkdown|localAction/);
});

test("Antigravity local continuation sizes the final text before rejecting a near-limit skill", async () => {
  const nativeTool = "get_agent_skill";
  const args = { sections: ["instructions"] };
  const sampleText = "я".repeat(18000);
  const structuredContent = { companySlug: "sample", skill: { id: "synthetic", instructionsMarkdown: sampleText } };
  // Measure the fixed metadata in the single-copy fallback. A tiny sample
  // fits in the duplicate envelope and would measure a different shape.
  const sample = { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
  const sampleResult = compactLocalNativeMcpResult(nativeTool, sample, args, true);
  assert.equal(sampleResult.structuredContent, undefined);
  const metadataBytes = Buffer.byteLength(JSON.stringify(sampleResult)) - Buffer.byteLength(sampleText);
  structuredContent.skill.instructionsMarkdown = "я".repeat(Math.floor((40000 - metadataBytes) / 2));
  const original = { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] };
  assert.equal(compactLocalNativeMcpResult(nativeTool, original, args).isError, true);
  const reply = await handleLocalMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "continue_trelio_local_action", arguments: { parameters: { nativeTool } } } }, {
    textCompatibility: true,
    callTool: async (_origin, _name, _input, options) => compactLocalNativeMcpResult(nativeTool, original, args, options.textCompatibility),
  });
  assert.equal(reply.result.isError, undefined);
  assert.equal(reply.result.structuredContent, undefined);
  const finalBytes = Buffer.byteLength(JSON.stringify(reply.result));
  assert.ok(finalBytes >= 39999 && finalBytes <= 40000);
  assert.equal(JSON.parse(reply.result.content[0].text).skill.instructionsMarkdown, structuredContent.skill.instructionsMarkdown);
});
