import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  applyInstructionCleanup, applyTrelioFolderOnboarding, prepareTrelioFolderOnboarding,
  prepareTrelioFolderDiagnostic, refreshCodexFolderInstructions,
} from "../host-runtime/scripts/trelio-folder-onboarding.mjs";
import { handleTrelioWorkspaceActionOperation } from "../host-runtime/scripts/trelio-local-context.mjs";
import { handleToolCall } from "../host-runtime/scripts/trelio-remote-mcp.mjs";
import { unlockTestInstructions } from "./folder-instructions-fixture.mjs";

const company = { slug: "company-one", name: "Company one" };
const expectedLock = process.platform === "darwin" ? "immutable" : "read_only";
const diagnose = folderPath => prepareTrelioFolderDiagnostic({ folderPath }, "codex");
const prepare = async folderOnboarding => {
  const result = await handleToolCall("https://fippo.example", "diagnose_trelio_installation", {
    clientKind: "codex", intent: "folder_onboarding", folderOnboarding,
  });
  return JSON.parse(result.content[0].text).plan;
};
const apply = (plan, extra = {}) => handleTrelioWorkspaceActionOperation("https://fippo.example", {
  ...plan.apply.arguments, parameters: { ...plan.apply.arguments.parameters, ...extra },
}, { runBridge: async () => assert.fail("Never pass local review data to a child") });

async function folder(t, { target = "AGENTS.md", mixed = true } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "fippo-review-"));
  t.after(async () => {
    await unlockTestInstructions(root);
    await fs.rm(root, { recursive: true, force: true });
  });
  const file = path.join(root, target);
  const block = (await prepare({ folderPath: root, company })).preview.managedBlock;
  const prefix = "Already recorded  \r\nRetired note\r\n";
  const suffix = "\nПриватная запись 🐾 \r\nKeep unresolved  ";
  const initial = mixed ? prefix + block + suffix : block + "\n";
  await fs.writeFile(file, initial);
  return { root, file, block, prefix, suffix, initial };
}

const invalid = { code: "TRELIO_FOLDER_INSTRUCTION_REVIEW_INVALID" };
const stale = { code: "TRELIO_FOLDER_ONBOARDING_PLAN_STALE" };
const duplicate = { fromLine: 1, toLine: 1, decision: "duplicate", reference: "task-121" };
const approved = (plan, verifiedItems = [{ item: 1, readBackId: duplicate.reference }]) => ({
  userApprovedPlanHash: plan.planHash, verifiedItems,
});

test("a review discloses no notes, preserves failed transfers and seals only after the last approval", async t => {
  const { root, file, block, suffix, initial } = await folder(t);
  const diagnostic = await diagnose(root);
  assert.equal(diagnostic.refresh, null);
  const review = diagnostic.instructionReview;
  assert.equal(review.status, "review_required");
  assert.deepEqual(review.scope, { companySlug: company.slug });
  assert.equal(review.target, "AGENTS.md");
  assert.doesNotMatch(JSON.stringify(review), /Приватная запись|Already recorded|fippo-review-/u);
  assert.match(review.guidance, /exact read/u);
  assert.match(review.guidance, /No hit/u);
  assert.match(review.guidance, /explicit approval/u);
  assert.deepEqual((await prepare({ folderPath: root, company })).instructionReview, review);
  const start = review.managedLines[1] + 1;
  const items = [
    duplicate, { fromLine: 2, toLine: 2, decision: "obsolete", reference: "version-3" },
    { fromLine: start, toLine: start, decision: "workspace", reference: "workspace-8" },
    { fromLine: start + 1, toLine: start + 1, decision: "skill", reference: "skill-2" },
  ];
  const plan = await prepare({ folderPath: root, reviewId: review.reviewId, items });
  assert.equal(plan.status, "approval_required");
  assert.doesNotMatch(JSON.stringify(plan), /Приватная запись|Already recorded/u);
  await assert.rejects(apply(plan), { code: "TRELIO_FOLDER_INSTRUCTION_APPROVAL_REQUIRED" });
  await assert.rejects(apply(plan, { ...approved(plan), userExplicitlyRequestedFolderSetup: true }),
    { code: "TRELIO_WORKSPACE_ACTION_INVALID_INPUT" });
  await assert.rejects(apply(plan, approved(plan, [{ item: 1, readBackId: "different" }])), invalid);
  await assert.rejects(apply(plan, approved(plan, [{ item: 3 }])), invalid);
  await assert.rejects(apply(plan, { ...approved(plan), userApprovedPlanHash: "0".repeat(64) }), stale);
  assert.equal(await fs.readFile(file, "utf8"), initial);

  // Item 4 was not verified. Discard neither its text nor its trailing spaces.
  const first = await apply(plan, approved(plan, [
    { item: 1, readBackId: "task-121" }, { item: 2, readBackId: "version-3" },
    { item: 3, readBackId: "accepted-head-21" },
  ]));
  assert.deepEqual(first.removedItems, [1, 2, 3]);
  assert.equal(await fs.readFile(file, "utf8"), block + "\n" + suffix.split("\n").at(-1));
  assert.equal(first.protection, "review_required");
  assert.notEqual(first.instructionReview.reviewId, review.reviewId);
  await assert.rejects(apply(plan, approved(plan)), stale);

  const { reviewId, lineCount } = first.instructionReview;
  const final = await prepare({ folderPath: root, reviewId, items: [
    { fromLine: lineCount, toLine: lineCount, decision: "rules", reference: "project-1" },
  ] });
  const done = await apply(final, approved(final, [{ item: 1, readBackId: "published-77" }]));
  assert.equal(done.instructionReview, undefined);
  assert.equal(done.protection, expectedLock);
  assert.equal(await fs.readFile(file, "utf8"), block + "\n");
  assert.equal((await diagnose(root)).refresh, null);
});

test("cleanup refuses marker ranges, stale selections, other roots and a newly active override", async t => {
  const { root, file, initial } = await folder(t);
  const other = await folder(t);
  const { reviewId, managedLines } = (await diagnose(root)).instructionReview;
  const request = { folderPath: root, reviewId, items: [duplicate] };
  for (const items of [
    [duplicate, duplicate], [], [{ ...duplicate, toLine: managedLines[0] }],
    [{ ...duplicate, fromLine: 0 }], [{ ...duplicate, text: "no local body" }],
    [{ ...duplicate, decision: "unknown" }],
  ]) await assert.rejects(prepare({ ...request, items }), invalid);
  await assert.rejects(prepare({ ...request, folderPath: other.root }), stale);
  const plan = await prepare(request);
  await assert.rejects(apply(plan, { ...approved(plan), items: [{ ...duplicate, toLine: 2 }] }), stale);
  const override = path.join(root, "AGENTS.override.md");
  await fs.writeFile(override, initial);
  await assert.rejects(apply(plan, approved(plan)), stale);
  assert.equal(await fs.readFile(override, "utf8"), initial);
  await fs.rm(override);
  await assert.rejects(applyInstructionCleanup({ ...plan.apply.arguments.parameters, ...approved(plan) }, {
    ...fs, writeFile: async (...args) => {
      await fs.writeFile(...args);
      await fs.appendFile(file, "\nconcurrent edit");
    },
  }), stale);
  assert.equal(await fs.readFile(file, "utf8"), initial + "\nconcurrent edit");
  assert.deepEqual(await fs.readdir(root), ["AGENTS.md"]);
});

test("refresh keeps the inactive base and user bytes, even after an ordinary diagnostic repair", async t => {
  const { root, file, initial } = await folder(t, { target: "AGENTS.override.md" });
  const base = path.join(root, "AGENTS.md");
  await fs.writeFile(base, "independent rules");
  await fs.writeFile(file, initial.replace("## Fippo", "## Trelio"));
  const before = await diagnose(root);
  const result = await applyTrelioFolderOnboarding(before.refresh.action.arguments.parameters);
  assert.equal(result.protection, "review_required");
  assert.equal(result.instructionReview.target, "AGENTS.override.md");
  assert.notEqual(result.instructionReview.reviewId, before.instructionReview.reviewId);
  assert.equal(await fs.readFile(file, "utf8"), initial);
  const plan = await prepare({ folderPath: root, reviewId: result.instructionReview.reviewId, items: [duplicate] });
  await apply(plan, approved(plan));
  assert.equal(await fs.readFile(file, "utf8"), initial.slice(initial.indexOf("\n") + 1));
  assert.equal(await fs.readFile(base, "utf8"), "independent rules");
});

test("background repairs a removed flag and a failed rebind restores protection", async t => {
  const { root, file, initial } = await folder(t, { mixed: false });
  assert.equal(await refreshCodexFolderInstructions(root, [{ companySlug: company.slug }]), true);
  assert.equal((await diagnose(root)).instructions.protection, expectedLock);
  const plan = await prepare({ folderPath: root, company: { ...company, name: "Updated" } });
  const failed = { ...fs, rename: async () => { throw new Error("publish failed"); } };
  await assert.rejects(applyTrelioFolderOnboarding(plan.apply.arguments.parameters, { filesystem: failed }), /publish failed/u);
  assert.equal(await fs.readFile(file, "utf8"), initial);
  assert.equal((await diagnose(root)).instructions.protection, expectedLock);
  const result = await apply(plan);
  assert.equal(result.protection, expectedLock);
  assert.match(await fs.readFile(file, "utf8"), /Updated/u);
});

test("a legacy file needs a fresh review after refresh, including the shifted line numbers", async t => {
  const { root, file, initial } = await folder(t);
  const legacy = initial.replace(/^This root instruction file .*\n/mu, "");
  await fs.writeFile(file, legacy);
  const diagnostic = await diagnose(root);
  const { reviewId, managedLines } = diagnostic.instructionReview;
  await assert.rejects(prepare({ folderPath: root, reviewId, items: [duplicate] }),
    { code: "TRELIO_FOLDER_INSTRUCTION_REFRESH_REQUIRED" });
  assert.equal(await fs.readFile(file, "utf8"), legacy);
  const result = await applyTrelioFolderOnboarding(diagnostic.refresh.action.arguments.parameters);
  assert.equal(result.instructionReview.managedLines[1], managedLines[1] + 1);
  await assert.rejects(prepare({ folderPath: root, reviewId, items: [duplicate] }), stale);
});

test("an expanded binding must still fit the reader before either writer publishes it", async t => {
  const { root, file, block } = await folder(t);
  const old = block.replace(/^This root instruction file .*\n/mu, "");
  const bytes = old + "\n" + "x".repeat(256 * 1024 - Buffer.byteLength(old) - 1);
  await fs.writeFile(file, bytes);
  await assert.rejects(diagnose(root), { code: "TRELIO_FOLDER_ONBOARDING_FILE_TOO_LARGE" });
  assert.equal(await refreshCodexFolderInstructions(root, [{ companySlug: company.slug }]), false);
  assert.equal(await fs.readFile(file, "utf8"), bytes);
});

test("readiness separates a local review or unsupported lock from mandatory connection repairs", async t => {
  const { root } = await folder(t);
  const report = async workingFolder => {
    const result = await handleToolCall("https://fippo.example", "diagnose_trelio_installation", {
      clientKind: "codex", intent: "diagnostics", folderOnboarding: { folderPath: root },
    }, {
      codexMcpRuntime: true,
      localPrerequisiteDiagnosis: async () => ({ status: "ready", connection: { status: "ready" } }),
      folderDiagnosticPrepare: async () => workingFolder,
    });
    return JSON.parse(result.content[0].text);
  };
  const current = await diagnose(root);
  const review = await report(current);
  assert.ok(review.warnings.some(w => w.code === "FOLDER_INSTRUCTION_REVIEW_REQUIRED"));
  assert.deepEqual(review.workingFolder.instructionReview, current.instructionReview);
  assert.doesNotMatch(JSON.stringify(review), /Приватная запись|Already recorded/u);
  const unsupported = await report({ status: "ready", scope: current.scope, instructions: { protection: "unavailable" } });
  assert.ok(unsupported.warnings.some(w => w.code === "FOLDER_INSTRUCTION_PROTECTION_UNAVAILABLE"));
  assert.deepEqual(review.requiredActions, unsupported.requiredActions);
});
