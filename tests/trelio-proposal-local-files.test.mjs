import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { selectEncryptedProposalFilesFromManifest } from "../host-runtime/scripts/trelio-local-context.mjs";
import { ensurePrivateDirectory, writePrivateJsonFile } from "../host-runtime/scripts/trelio-workspace.mjs";
import { withMirrorRetentionLock } from "../host-runtime/scripts/trelio-mirror-retention.mjs";
import { buildRuntimeSessionProof } from "../host-runtime/scripts/trelio-runtime-session.mjs";
import { buildLocalProposalRenderResult, createCodexMcpHandler } from "../host-runtime/scripts/trelio-remote-mcp.mjs";
import { LOCAL_PROPOSAL_FILES, addProposalPreviewRefs, resolveProposalPreview, bindLocalProposalFilePreviews, localProposalFileProofPayload, selectNativeProposalFiles,
  prepareLocalProposalFiles, pruneLocalProposalFilePreviews } from "../host-runtime/scripts/trelio-proposal-local-files.mjs";

const runId = "11111111-1111-4111-8111-111111111111";
const workspaceId = "22222222-2222-4222-8222-222222222222";
const origin = "https://trelio.test";
const now = Date.now();
const bytes = Buffer.from("# Проверенный результат\n");
const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");

async function fixture(t, encrypted = false) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-preview-test-"));
  t.after(async () => {
    // The snapshots deliberately deny ordinary editor writes. Restore only
    // fixture-owned modes before removing the synthetic tree on every OS.
    async function unlock(p) { for (const e of await fs.readdir(p, { withFileTypes: true })) {
      const child = path.join(p, e.name); if (e.isSymbolicLink()) continue;
      await fs.chmod(child, e.isDirectory() ? 0o700 : 0o600);
      if (e.isDirectory()) await unlock(child);
    } }
    await unlock(directory); await fs.rm(directory, { recursive: true, force: true });
  });
  await ensurePrivateDirectory(directory);
  const root = path.join(directory, "run");
  const workspaceDirectory = path.join(root, "workspace");
  await ensurePrivateDirectory(root);
  await ensurePrivateDirectory(workspaceDirectory);
  await writePrivateJsonFile(path.join(root, ".trelio-run.json"), { origin, runId, workspaceId,
    workspaceDirectory, company: { slug: "demo" }, encryption: { enabled: encrypted } });
  const source = path.join(workspaceDirectory, "result.md");
  await fs.writeFile(source, bytes, { mode: 0o600 });
  const options = { readRegistry: async () => [root], configDirectory: path.join(directory, "config"), now };
  const files = [{ sourceRunId: runId, filePath: "result.md" }];
  return { directory, root, workspaceDirectory, source, options, files };
}

test("native selection covers single, mixed bundles and completion decisions", () => {
  const single = { runId, filePaths: ["result.md"] };
  assert.equal(selectNativeProposalFiles("propose_task_comment", single).length, 1);
  assert.equal(selectNativeProposalFiles("render_task_proposals", { blocks: [{ type: "text", markdown: "hi" }, single] }).length, 1);
  assert.deepEqual(selectNativeProposalFiles("render_task_proposals", { companySlug: "demo", completions: [{
    decisions: { comment: { filePaths: ["result.md"] } },
  }] }), [{ companySlug: "demo", filePath: "result.md" }]);
  assert.deepEqual(selectNativeProposalFiles("get_task", single), []);
});

test("private snapshot preserves exact bytes after the editable source changes", async (t) => {
  const f = await fixture(t);
  const [preview] = await prepareLocalProposalFiles({ origin, files: f.files }, f.options);
  assert.ok(preview);
  assert.equal(preview.sha256, sha256);
  assert.equal(preview.sizeBytes, bytes.length);
  assert.notEqual(preview.localPath, f.source);
  await fs.writeFile(f.source, "Changed after review");
  assert.deepEqual(await fs.readFile(preview.localPath), bytes);
  if (process.platform !== "win32") {
    assert.equal((await fs.stat(preview.localPath)).mode & 0o777, 0o400);
    assert.equal((await fs.stat(path.dirname(preview.localPath))).mode & 0o777, 0o500);
  }
  await pruneLocalProposalFilePreviews(path.dirname(path.dirname(preview.localPath)), now + 30 * 86400000);
  assert.deepEqual(await fs.readFile(preview.localPath), bytes);
  await pruneLocalProposalFilePreviews(path.dirname(path.dirname(preview.localPath)), now + 32 * 86400000);
  await assert.rejects(fs.stat(preview.localPath), { code: "ENOENT" });
});

test("preview lookup reaches an exact Run beyond the old registry prefix", async (t) => {
  const f = await fixture(t);
  // Real registries retain old/missing Run paths. Their position must not
  // decide whether a later valid attachment can open in the Codex viewer.
  const staleRoots = Array.from({ length: 700 }, (_, index) => path.join(f.directory, `old-${index}`));
  const options = { ...f.options, readRegistry: async () => [...staleRoots, f.root] };
  const [preview] = await prepareLocalProposalFiles({ origin, files: f.files }, options);
  assert.equal(preview?.sourceRunId, runId);
  assert.deepEqual(await fs.readFile(preview.localPath), bytes);

  // Finding one early match is not permission to stop checking uniqueness:
  // a second registered copy of that same Run still keeps downloads active.
  assert.deepEqual(await prepareLocalProposalFiles({ origin, files: f.files },
    { ...options, readRegistry: async () => [f.root, ...staleRoots, f.root] }), []);
});

test("completion previews count actual snapshots rather than unrelated Run candidates", async (t) => {
  const f = await fixture(t);
  const unrelatedRoots = [];
  for (let index = 0; index < 25; index++) {
    const root = path.join(f.directory, `unrelated-${index}`);
    const workspaceDirectory = path.join(root, "workspace");
    await ensurePrivateDirectory(root);
    await ensurePrivateDirectory(workspaceDirectory);
    await writePrivateJsonFile(path.join(root, ".trelio-run.json"), {
      origin, runId: crypto.randomUUID(), workspaceId: crypto.randomUUID(),
      workspaceDirectory, company: { slug: "demo" }, encryption: { enabled: false },
    });
    unrelatedRoots.push(root);
  }
  const files = selectNativeProposalFiles("render_task_proposals", {
    companySlug: "demo", completions: [{ decisions: { comment: { filePaths: ["result.md"] } } }],
  });
  // Completion refs intentionally keep the exact source Run model-hidden.
  // Missing files in other Runs must not consume the twenty-file quota.
  const [preview] = await prepareLocalProposalFiles({ origin, files },
    { ...f.options, readRegistry: async () => [...unrelatedRoots, f.root] });
  assert.equal(preview?.sourceRunId, runId);
  assert.deepEqual(await fs.readFile(preview.localPath), bytes);

  // Lifting the candidate-prefix bug must not lift the actual snapshot quota.
  for (const root of unrelatedRoots) await fs.writeFile(path.join(root, "workspace", "result.md"), bytes, { mode: 0o600 });
  const bounded = await prepareLocalProposalFiles({ origin, files },
    { ...f.options, readRegistry: async () => [...unrelatedRoots, f.root] });
  assert.equal(bounded.length, 20);
  assert.equal(new Set(bounded.map(item => item.localPath)).size, 1);
  assert.equal(new Set(bounded.map(item => item.sourceRunId)).size, 20);
  assert.ok(bounded.every((file) => file.sha256 === sha256 && file.sizeBytes === bytes.length));
});

test("registry discovery retains the caller deadline without publishing partial previews", async (t) => {
  const f = await fixture(t);
  const controller = new AbortController();
  const files = await prepareLocalProposalFiles({ origin, files: f.files, signal: controller.signal }, {
    ...f.options, readRegistry: async () => { controller.abort(); return [f.root]; },
  });
  assert.deepEqual(files, []);
  await assert.rejects(fs.stat(path.join(f.options.configDirectory, "proposal-file-previews")), { code: "ENOENT" });
});

test("missing files, traversal, ambiguous roots and symlinks retain download", async (t) => {
  const f = await fixture(t);
  for (const filePath of ["missing.md", "../result.md", "/result.md", "a/../../result.md", "AGENTS.md", ".git/config"])
    assert.deepEqual(await prepareLocalProposalFiles({ origin, files: [{ sourceRunId: runId, filePath }] }, f.options), []);
  assert.deepEqual(await prepareLocalProposalFiles({ origin, files: f.files },
    { ...f.options, readRegistry: async () => [f.root, f.root] }), []);
  await fs.unlink(f.source);
  try {
    await fs.symlink(path.join(f.root, ".trelio-run.json"), f.source);
    assert.deepEqual(await prepareLocalProposalFiles({ origin, files: f.files }, f.options), []);
  } catch (error) {
    if (process.platform !== "win32" || error.code !== "EPERM") throw error;
    t.diagnostic("Windows account lacks symlink creation privilege; POSIX covers symlink rejection");
  }
  // A registry must never turn an arbitrary existing file outside a Run into
  // a preview merely because a caller supplied a plausible filename.
  assert.deepEqual(await prepareLocalProposalFiles({ origin: "https://other.test", files: f.files }, f.options), []);
});

test("encrypted files require the authenticated plaintext manifest digest and stay local", async (t) => {
  const f = await fixture(t, true);
  assert.deepEqual(await prepareLocalProposalFiles({ origin, files: f.files }, f.options), []);
  assert.deepEqual(await prepareLocalProposalFiles({ origin, allowEncrypted: true, files: f.files }, f.options), []);
  const selected = { ...f.files[0], workspaceId, sha256, sizeBytes: bytes.length };
  assert.equal((await prepareLocalProposalFiles({ origin, allowEncrypted: true, files: [selected] }, f.options)).length, 1);
  assert.deepEqual(await prepareLocalProposalFiles({ origin, allowEncrypted: true, files: [{ ...selected, sha256: "a".repeat(64) }] }, f.options), []);
});

test("preview signature is independent of the compatible one-use admission proof", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const files = [{ sourceRunId: runId, workspaceId, filePath: "result.md", sha256, sizeBytes: bytes.length,
    localPath: "/private/snapshot/result.md", expiresAt: new Date(now + 86400000).toISOString() }];
  const proof = buildRuntimeSessionProof({ state: { runtimeSessionId: runId,
    privateKeyPkcs8: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url") },
    toolName: "propose_task_comment", localFiles: files, localFilePayload: localProposalFileProofPayload });
  const original = Buffer.from(["trelio-runtime-proof-v1", proof.runtimeSessionId, "propose_task_comment", proof.issuedAt, proof.nonce].join("\n"));
  assert.equal(crypto.verify(null, original, publicKey, Buffer.from(proof.signature, "base64url")), true);
  assert.equal(crypto.verify(null, localProposalFileProofPayload(proof, "propose_task_comment", files), publicKey,
    Buffer.from(proof.localFilePreviews.signature, "base64url")), true);
  assert.equal(crypto.verify(null, localProposalFileProofPayload(proof, "render_task_comment_proposal", files), publicKey,
    Buffer.from(proof.localFilePreviews.signature, "base64url")), false);
});

test("local proposal paths appear only in hidden App metadata, never model receipts", async () => {
  const proposal = { schemaVersion: 4, currentDraft: { proposalId: runId, revision: 1, bodyText: "Done", attachments: [] } };
  const previews = [{ proposalId: runId, attachmentId: workspaceId, sha256, localPath: "/private/snapshot/result.md",
    expiresAt: new Date(now + 86400000).toISOString() }];
  Object.defineProperty(proposal, LOCAL_PROPOSAL_FILES, { value: previews });
  const result = await buildLocalProposalRenderResult({ result: { proposal }, companySlug: "demo", kind: "comment", operation: "save" });
  assert.deepEqual(result._meta["trelio/taskProposalLocalFiles"], previews);
  assert.doesNotMatch(JSON.stringify(result.structuredContent) + JSON.stringify(result.content), /private\/snapshot/);
});


test("full byte cache only allocates on click and reuses that view after Run cleanup", async (t) => {
  const f = await fixture(t);
  const cache = path.join(f.options.configDirectory, "proposal-file-previews");
  await fs.mkdir(cache, { recursive: true, mode: 0o700 });
  const existing = path.join(cache, `${now}-${crypto.randomUUID()}`);
  await fs.mkdir(existing, { mode: 0o700 });
  const large = path.join(existing, "existing.bin");
  const handle = await fs.open(large, "wx", 0o600);
  await handle.truncate(512 * 1024 * 1024); await handle.close();
  assert.deepEqual(await prepareLocalProposalFiles({ origin, files: f.files }, f.options), []);
  const request = { origin, files: [{ ...f.files[0], workspaceId, sha256, sizeBytes: bytes.length }], onClick: true };
  const [first] = await prepareLocalProposalFiles(request, f.options);
  assert.deepEqual(await fs.readFile(first.localPath), bytes);
  await fs.unlink(f.source);
  const [second] = await prepareLocalProposalFiles(request, { ...f.options,
    readRegistry: async () => assert.fail("a matching snapshot needs no registry") });
  assert.deepEqual(second, first);
  assert.equal((await fs.stat(large)).size, 512 * 1024 * 1024);
  assert.deepEqual(await prepareLocalProposalFiles(request, { ...f.options, now: now + 3600001 }), []);
  await assert.rejects(fs.stat(first.localPath), { code: "ENOENT" });
});


test("accepted E2EE manifest digest remains non-enumerable and never enters save JSON", () => {
  const projectionId = crypto.randomUUID(), sourceFileId = crypto.randomUUID(), acceptedHead = "c".repeat(40);
  const manifest = { schemaVersion: 1, kind: "agent-workspace-browser-manifest", projectionId, workspaceId,
    workspaceHead: acceptedHead, files: [{ id: sourceFileId, path: "result.md", contentType: "text/markdown",
      sizeBytes: bytes.length, plaintextSha256: sha256 }] };
  const [selected] = selectEncryptedProposalFilesFromManifest({ manifest, projectionId, workspaceId,
    acceptedHead, projectionFileCount: 1, filePaths: ["result.md"] });
  assert.equal(selected[LOCAL_PROPOSAL_FILES].sha256, sha256);
  assert.doesNotMatch(JSON.stringify(selected), new RegExp(sha256));
  delete manifest.files[0].plaintextSha256;
  const [legacy] = selectEncryptedProposalFilesFromManifest({ manifest, projectionId, workspaceId,
    acceptedHead, projectionFileCount: 1, filePaths: ["result.md"] });
  assert.equal(legacy[LOCAL_PROPOSAL_FILES], undefined);
});


test("a concurrent cache owner leaves preview optional without waiting or changing live files", async (t) => {
  const f = await fixture(t);
  const [original] = await prepareLocalProposalFiles({ origin, files: f.files }, f.options);
  const cacheRoot = path.dirname(path.dirname(original.localPath));
  await withMirrorRetentionLock(cacheRoot, async () => {
    assert.deepEqual(await prepareLocalProposalFiles({ origin, files: f.files }, f.options), []);
    assert.deepEqual(await fs.readFile(original.localPath), bytes);
  });
});

test("full entry cache reuses identical files and keeps distinct revisions", async t => {
  const f = await fixture(t);
  const [original] = await prepareLocalProposalFiles({ origin, files: f.files }, f.options);
  const root = path.dirname(path.dirname(original.localPath));
  for (let i = 1; i < 512; i++) {
    const directory = path.join(root, String(now) + "-" + crypto.randomUUID());
    await fs.mkdir(directory, { mode: 0o700 });
    await fs.writeFile(path.join(directory, "other.md"), "x", { mode: 0o400 });
  }
  const [hit] = await prepareLocalProposalFiles({ origin, files: f.files }, { ...f.options, now: now + 100 });
  assert.deepEqual(hit, original, "reusing a snapshot must not extend its physical lifetime");
  const changed = Buffer.from(bytes);
  changed[0] ^= 1;
  await fs.writeFile(f.source, changed);
  assert.deepEqual(await prepareLocalProposalFiles({ origin, files: f.files }, f.options), []);
  const request = { origin, files: [{ ...f.files[0], workspaceId, sizeBytes: changed.length,
    sha256: crypto.createHash("sha256").update(changed).digest("hex") }], onClick: true };
  const [view] = await prepareLocalProposalFiles(request, f.options);
  assert.notEqual(view.localPath, original.localPath);
  assert.deepEqual(await fs.readFile(view.localPath), changed);
  assert.deepEqual(await fs.readFile(original.localPath), bytes);
  assert.equal((await fs.readdir(root)).length, 512);
});

test("scratch space recycles the oldest view and a modified snapshot is never reused", async t => {
  const f = await fixture(t);
  const [original] = await prepareLocalProposalFiles({ origin, files: f.files }, f.options);
  await fs.chmod(original.localPath, 0o600);
  await fs.writeFile(original.localPath, Buffer.alloc(bytes.length));
  await fs.chmod(original.localPath, 0o400);
  const [verified] = await prepareLocalProposalFiles({ origin, files: f.files }, f.options);
  assert.notEqual(verified.localPath, original.localPath);
  assert.deepEqual(await fs.readFile(verified.localPath), bytes);
  // A foreign entry prevents new writes to the retained cache. Temporary
  // allocations for selected files are still bounded independently.
  const cache = path.dirname(path.dirname(verified.localPath));
  await fs.writeFile(path.join(cache, "foreign"), "keep");
  const clicked = [];
  for (let i = 0; i < 21; i++) {
    const data = Buffer.from(String(i));
    await fs.writeFile(f.source, data);
    const [view] = await prepareLocalProposalFiles({ origin, onClick: true, files: [{
      ...f.files[0], workspaceId, sha256: crypto.createHash("sha256").update(data).digest("hex"), sizeBytes: data.length,
    }] }, { ...f.options, now: now + i });
    clicked.push(view.localPath);
  }
  await assert.rejects(fs.stat(clicked[0]), { code: "ENOENT" });
  assert.equal((await fs.readdir(path.dirname(path.dirname(clicked[1])))).length, 20);
  assert.deepEqual(await fs.readFile(verified.localPath), bytes);
  assert.equal(await fs.readFile(path.join(cache, "foreign"), "utf8"), "keep");
});

test("native App resolves only its own published attachment through live ACL even after a restart", async t => {
  const f = await fixture(t);
  const nativeOrigin = "https://trelio.ru";
  await writePrivateJsonFile(path.join(f.root, ".trelio-run.json"), { origin: nativeOrigin, runId, workspaceId,
    workspaceDirectory: f.workspaceDirectory, encryption: { enabled: false } });
  const proposalId = crypto.randomUUID(), id = crypto.randomUUID();
  const attachment = { ...f.files[0], id, sha256, sizeBytes: bytes.length, workspaceId };
  const capabilityToken = "test-grant";
  const proposal = { currentDraft: { proposalId, attachments: [attachment] } };
  const state = { lastPublished: { proposalId, attachments: [{ proposalAttachmentId: id, sha256 }] } };
  const refresh = "get_task_proposal_app_state", render = "render_task_proposals";
  let live = { structuredContent: state };
  const connect = () => ({
    listTools: async () => [{ name: refresh, inputSchema: { type: "object", properties: {} }, _meta: { ui: { visibility: ["app"] } } },
      { name: render, inputSchema: { type: "object" } }],
    call: async (name, args) => {
      if (name === render) return { content: [], structuredContent: { receipt: true }, _meta: {
        "trelio/taskProposalApp": { capabilityToken },
        "trelio/taskProposalPayload": { blocks: [{ type: "commentProposal", proposal }] },
      } };
      assert.equal(name, refresh);
      assert.deepEqual(Object.keys(args).sort(), ["capabilityToken", "proposalId"], "local ref must not leave device");
      return live;
    },
  });
  const start = () => createCodexMcpHandler({ connect, prepare: ({ input }) => input, previewOptions: f.options });
  let handler = start();
  const send = async (method, params = {}) => (await handler({ jsonrpc: "2.0", id: 1, method, params },
    { clientInfo: { name: "codex-mcp-client" } })).result;
  await send("initialize");
  assert.ok((await send("tools/list")).tools[0].inputSchema.properties.localPreviewRef);
  const rendered = await send("tools/call", { name: render, arguments: {} });
  const [{ previewRef }] = rendered._meta["trelio/taskProposalLocalFiles"];
  assert.ok(previewRef);
  assert.doesNotMatch(JSON.stringify(rendered.structuredContent), new RegExp(previewRef));
  handler = start();
  await send("initialize");
  const click = async (override = {}) => (await send("tools/call", { name: refresh, arguments: {
    capabilityToken, proposalId, localPreviewRef: previewRef, ...override,
  } }))._meta?.["trelio/taskProposalResolvedFile"];
  assert.equal(await click({ capabilityToken: "other-grant" }), undefined);
  assert.equal(await click({ localPreviewRef: "Xx" + previewRef.slice(3) }), undefined);
  live = { isError: true, structuredContent: state };
  assert.equal(await click(), undefined);
  live = { structuredContent: { lastPublished: { proposalId, attachments: [] } } };
  assert.equal(await click(), undefined);
  live = { structuredContent: state };
  const opened = await click();
  assert.deepEqual(await fs.readFile(opened.localPath), bytes);
  assert.equal(opened.attachmentId, id);
  assert.equal((await click()).localPath, opened.localPath);
  await fs.unlink(f.source);
  const inline = await send("tools/call", { name: refresh, arguments: {
    capabilityToken, proposalId, localPreviewRef: previewRef, previewAttachmentId: id,
  } });
  assert.deepEqual(inline._meta["trelio/taskProposalPreview"], {
    proposalId, attachmentId: id, sha256, dataBase64: bytes.toString("base64"),
  });
  assert.deepEqual(inline.structuredContent, state);
  assert.equal(inline._meta["trelio/taskProposalResolvedFile"], undefined);
});

test("encrypted deferred reference keeps plaintext hash local and only accepts the verified manifest bytes", async t => {
  const f = await fixture(t, true);
  const sourceFileId = crypto.randomUUID(), proposalId = crypto.randomUUID();
  const attachment = { id: crypto.randomUUID(), encryptedSourceFileId: sourceFileId, sha256: "f".repeat(64) };
  const proposal = { currentDraft: { proposalId, attachments: [attachment] } };
  const sources = [{ ...f.files[0], workspaceId, sourceFileId, sha256, sizeBytes: bytes.length }];
  const key = crypto.randomBytes(32);
  const options = { ...f.options, origin, encrypted: true, loadKey: async () => key,
    bindings: bindLocalProposalFilePreviews(proposal, [], sources) };
  const capabilityToken = "protected";
  const rendered = await addProposalPreviewRefs({ _meta: {
    "trelio/taskProposalApp": { capabilityToken }, "trelio/taskProposalPayload": proposal,
  } }, options);
  assert.doesNotMatch(JSON.stringify(rendered), new RegExp(sha256 + "|result.md"));
  const [{ previewRef: localPreviewRef }] = rendered._meta["trelio/taskProposalLocalFiles"];
  const click = async () => (await resolveProposalPreview({ structuredContent: proposal },
    { capabilityToken, proposalId, localPreviewRef }, options))._meta?.["trelio/taskProposalResolvedFile"];
  await fs.writeFile(f.source, Buffer.alloc(bytes.length));
  assert.equal(await click(), undefined);
  await fs.writeFile(f.source, bytes);
  const view = await click();
  assert.equal(view.sha256, attachment.sha256);
  assert.deepEqual(await fs.readFile(view.localPath), bytes);
  const preview = async (previewAttachmentId, extra = {}) => resolveProposalPreview({ structuredContent: proposal },
    { capabilityToken, proposalId, localPreviewRef, previewAttachmentId, ...extra }, options);
  assert.equal((await preview(crypto.randomUUID()))._meta, undefined);
  assert.equal((await preview(attachment.id, { actionRequest: {} }))._meta, undefined);
  const inline = await preview(attachment.id);
  assert.deepEqual(inline._meta["trelio/taskProposalPreview"], {
    proposalId, attachmentId: attachment.id, sha256: attachment.sha256, dataBase64: bytes.toString("base64"),
  });
  assert.doesNotMatch(JSON.stringify(inline), new RegExp(sha256 + "|result.md|localPath"));
});
