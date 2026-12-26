import crypto from "node:crypto";
import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { withMirrorRetentionLock } from "./trelio-mirror-retention.mjs";
import {
  ensurePrivateDirectory, hardenWindowsPrivatePath, readPrivateJsonFile,
  readRunRegistry, isHumanFacingEncryptedWorkspacePath, resolveWorkspaceBridgeConfigDirectory,
} from "./trelio-workspace.mjs";

export const LOCAL_PROPOSAL_FILES = Symbol("local-proposal-files");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const SHA256 = /^[0-9a-f]{64}$/u;
const MAX_FILES = 20;
const MAX_BYTES = 24 * 1024 * 1024;
const MAX_CACHE_BYTES = 512 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 512;
// App review grants live for at most thirty days. Keep immutable previews one
// day longer: cleaning a Run must not invalidate a still-readable review card.
const RETENTION_MS = 31 * 24 * 60 * 60 * 1000;
const NATIVE_RENDERERS = new Set(["propose_task_comment", "render_task_comment_proposal", "render_task_proposals"]);

export const bindLocalProposalFilePreviews = (proposal, files, sources = []) => {
  const draft = proposal?.currentDraft;
  if (!draft?.proposalId || !Array.isArray(draft.attachments)) return [];
  return draft.attachments.flatMap((attachment) => {
    const matching = files.filter((file) => file.sourceFileId && file.sourceFileId === attachment.encryptedSourceFileId);
    const source = sources.find(item => item.sourceFileId === attachment.encryptedSourceFileId);
    const file = matching.length === 1 ? matching[0] : null;
    if (!source && !file) return [];
    const binding = { proposalId: draft.proposalId, attachmentId: attachment.id, sha256: attachment.sha256,
      ...(file ? { localPath: file.localPath, expiresAt: file.expiresAt } : {}) };
    // Retain the authenticated manifest even when eager copying hit quota.
    // This plaintext descriptor must not be serialized into any MCP result.
    if (source) Object.defineProperty(binding, LOCAL_PROPOSAL_FILES, { value: source });
    return [binding];
  });
};

// A view is created only on a user's click. Its path never backs a long-lived
// card: replacing an old view is safe because every click resolves it afresh.
// Use the same budget as a single preparation and keep 31-day copies separate.
const VIEW_RETENTION_MS = 60 * 60 * 1000;

const inspectSnapshot = async (root, entry, lifetime) => {
  const match = /^(\d{13})-([0-9a-f-]{36})$/u.exec(entry.name);
  if (!match || !UUID.test(match[2]) || !entry.isDirectory()) return null;
  const directory = path.join(root, entry.name);
  const parent = await assertRealOwnedPath(directory, "directory");
  const children = await fs.readdir(directory);
  if (children.length !== 1) return null;
  const localPath = path.join(directory, children[0]);
  const stat = await assertRealOwnedPath(localPath, "file");
  // In particular never chmod a hard link to some unrelated file on cleanup.
  if (stat.nlink !== 1) return null;
  const immutable = process.platform === "win32" ? !(stat.mode & 0o200)
    : (parent.mode & 0o777) === 0o500 && (stat.mode & 0o777) === 0o400;
  return { directory, localPath, sizeBytes: stat.size, immutable, expires: Number(match[1]) + lifetime };
};

const removeSnapshot = async ({ directory, localPath }) => {
  await fs.chmod(directory, 0o700);
  if (process.platform === "win32") await fs.chmod(localPath, 0o600);
  await fs.unlink(localPath);
  await fs.rmdir(directory);
};

// Inspect once under the shared retention lock. Saturation stops allocations,
// never lookups. Unknown entries prevent writes but cannot be pruned or reused.
const inventory = async (root, now, lifetime, signal) => {
  const cache = { files: [], bytes: 0, writable: true };
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (entry.name === "retention.lock") continue;
    signal?.throwIfAborted();
    try {
      const file = await inspectSnapshot(root, entry, lifetime);
      if (!file) { cache.writable = false; continue; }
      if (file.expires <= now) { await removeSnapshot(file); continue; }
      cache.files.push(file);
      cache.bytes += file.sizeBytes;
    } catch { cache.writable = false; }
  }
  return cache;
};

export const pruneLocalProposalFilePreviews = async (cacheRoot, now = Date.now()) => {
  await inventory(cacheRoot, now, RETENTION_MS).catch(() => undefined);
};

// Read exactly the bounded bytes we hash and later persist. A growing or
// truncated source cannot exceed the budget or change between hash and copy.
const readSnapshotBytes = async (filePath, limit, signal) => {
  signal?.throwIfAborted();
  await assertRealOwnedPath(filePath, "file");
  const file = await fs.open(filePath, constants.O_RDONLY | (process.platform === "win32" ? 0 : constants.O_NOFOLLOW));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.size > limit) throw new Error("preview size");
    const bytes = Buffer.alloc(stat.size);
    for (let offset = 0; offset < bytes.length;) {
      signal?.throwIfAborted();
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error("preview truncated");
      offset += bytesRead;
    }
    if ((await file.stat()).size !== bytes.length) throw new Error("preview size changed");
    return { bytes, sizeBytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex") };
  } finally { await file.close(); }
};

const findSnapshot = async (cache, name, expected, signal, inline = false) => {
  for (const file of cache.files) {
    if (!file.immutable || path.basename(file.localPath) !== name || file.sizeBytes !== expected.sizeBytes) continue;
    signal?.throwIfAborted();
    try {
      // Older caches have no index. Check actual bytes even on a name/size
      // hit, preserving the original timestamp used by older cleanup workers.
      const { sha256, bytes } = await readSnapshotBytes(file.localPath, file.sizeBytes, signal);
      signal?.throwIfAborted();
      // Reuse the verified bytes while still under the cache lock. Opening
      // the temporary path again after eviction could read a different file.
      if (sha256 === expected.sha256) return inline ? { ...file, bytes } : file;
    } catch { /* Missing or changed snapshots are misses. */ }
  }
};

const storeSnapshot = async (root, cache, name, source, now, temporary) => {
  if (!cache.writable) return;
  if (temporary) {
    // Only replace scratch views, oldest first. Each path is unique, so even
    // an old open file handle can never start pointing at different bytes.
    cache.files.sort((a, b) => a.expires - b.expires);
    while (cache.files.length >= MAX_FILES || cache.bytes + source.sizeBytes > MAX_BYTES) {
      const oldest = cache.files.shift();
      await removeSnapshot(oldest);
      cache.bytes -= oldest.sizeBytes;
    }
  } else if (cache.files.length >= MAX_CACHE_ENTRIES || cache.bytes + source.sizeBytes > MAX_CACHE_BYTES) return;

  const directory = path.join(root, String(now) + "-" + crypto.randomUUID());
  await fs.mkdir(directory, { mode: 0o700 });
  try {
    await ensurePrivateDirectory(directory);
    const localPath = path.join(directory, name);
    const target = await fs.open(localPath, "wx", 0o600);
    try {
      if (process.platform === "win32") await hardenWindowsPrivatePath(localPath, "file");
      await target.writeFile(source.bytes);
      await target.sync();
    } finally { await target.close(); }
    await fs.chmod(localPath, 0o400);
    if (process.platform !== "win32") await fs.chmod(directory, 0o500);
    const snapshot = { directory, localPath, immutable: true, sizeBytes: source.sizeBytes,
      expires: now + (temporary ? VIEW_RETENTION_MS : RETENTION_MS) };
    cache.files.push(snapshot);
    cache.bytes += source.sizeBytes;
    return snapshot;
  } catch (error) {
    await fs.chmod(directory, 0o700).catch(() => undefined);
    await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
};

export const localProposalFileProofPayload = (proof, toolName, files) => Buffer.from([
  "trelio-proposal-local-files-v1", proof.runtimeSessionId, toolName, proof.issuedAt, proof.nonce,
  JSON.stringify(files.map(({ sourceRunId, workspaceId, filePath, sha256, sizeBytes, localPath, expiresAt }) =>
    [sourceRunId, workspaceId, filePath, sha256, sizeBytes, localPath, expiresAt])),
].join("\n"), "utf8");

export const selectNativeProposalFiles = (toolName, input) => {
  if (!NATIVE_RENDERERS.has(toolName)) return [];
  const completionMode = toolName === "render_task_proposals" && Array.isArray(input.completions);
  const cards = toolName === "render_task_proposals" ? (input.blocks ?? input.completions ?? []) : [input];
  return cards.flatMap((card) => {
    const runId = card?.runId;
    const filePaths = card?.filePaths ?? card?.decisions?.comment?.filePaths ?? card?.comment?.filePaths;
    if (!Array.isArray(filePaths)) return [];
    if (UUID.test(String(runId))) return filePaths.slice(0, 10).map((filePath) => ({ sourceRunId: runId, filePath }));
    // Completion refs hide their task/Run target from the model. Candidates
    // stay in the explicit company; the backend will select only the exact
    // accepted source of the claimed plan. No candidate grants preview rights.
    if (completionMode && typeof input.companySlug === "string") return filePaths.slice(0, 10)
      .map((filePath) => ({ companySlug: input.companySlug, filePath }));
    return [];
  }).slice(0, MAX_FILES);
};

const safeRelativeFile = (filePath) => typeof filePath === "string" && filePath.length > 0
  && filePath.length <= 2048 && !path.isAbsolute(filePath) && !/[\\\x00-\x1f]/u.test(filePath)
  && filePath.split("/").every((part) => part && part !== "." && part !== "..");

const assertRealOwnedPath = async (entry, kind) => {
  const stat = await fs.lstat(entry);
  if (stat.isSymbolicLink() || (kind === "file" ? !stat.isFile() : !stat.isDirectory())
    || (process.getuid && stat.uid !== process.getuid())) throw new Error("unsafe preview source");
  return stat;
};

const registeredSources = async ({ files, origin, allowEncrypted, signal, readRegistry }) => {
  const roots = [];
  const requestedRuns = new Set(files.map((file) => file.sourceRunId).filter(Boolean));
  const requestedCompanies = new Set(files.filter((file) => !file.sourceRunId)
    .map((file) => file.companySlug).filter(Boolean));
  try {
    // Registry order is not a source selector: stale entries can precede a
    // current Run, and a later duplicate must still invalidate uniqueness.
    // Inspect the complete registry under the caller's original abort budget,
    // retaining only the explicitly requested Run/company metadata. Never
    // touch unrelated workspace files or grant access from registry position.
    for (const root of await readRegistry()) {
      signal?.throwIfAborted();
      try {
        await assertRealOwnedPath(root, "directory");
        const metadata = await readPrivateJsonFile(path.join(root, ".trelio-run.json"), { maximumBytes: 1024 * 1024 });
        if (metadata.origin !== origin || !UUID.test(String(metadata.runId)) || !UUID.test(String(metadata.workspaceId))
          || (allowEncrypted ? !metadata.encryption?.enabled : metadata.encryption?.enabled !== false)
          || path.resolve(metadata.workspaceDirectory || "") !== path.join(path.resolve(root), "workspace")) continue;
        if (requestedRuns.has(metadata.runId) || requestedCompanies.has(metadata.company?.slug)) roots.push({ root, metadata });
      } catch { /* Unknown, stale and unsafe registry entries grant no file access. */ }
    }
    // Cancellation during the final metadata read must not turn an incomplete
    // inventory into a unique source, even when there is no next iteration.
    signal?.throwIfAborted();
    return roots;
  } catch { return []; }
};

/**
 * Prepare a private read-only snapshot, never a link to the mutable worktree.
 * No network or Git mutation is needed. For native plain cards the backend
 * later compares this digest with its accepted Run; encrypted cards supply
 * the digest from their authenticated, locally decrypted file manifest.
 * Any optional-preview failure leaves the ordinary download path available.
 */
export const prepareLocalProposalFiles = async ({ origin, files, allowEncrypted = false, signal, onClick = false, inline = false }, {
  readRegistry = readRunRegistry,
  configDirectory = resolveWorkspaceBridgeConfigDirectory(),
  now = Date.now(),
} = {}) => {
  if (!Array.isArray(files) || files.length === 0) return [];
  // A repeat click can succeed even after the registry was cleaned up. Only
  // scan it on a miss. Eager hooks still do discovery outside the cache lock.
  const discover = () => registeredSources({ files, origin, allowEncrypted, signal, readRegistry });
  let roots = onClick ? null : await discover();
  if (signal?.aborted) return [];
  const cacheRoot = path.join(configDirectory, "proposal-file-previews");
  try {
    await ensurePrivateDirectory(configDirectory);
    await fs.mkdir(cacheRoot, { mode: 0o700 }).catch(error => {
      if (error.code !== "EEXIST") throw error;
    });
    // Use the existing PID-owned private-directory lock so concurrent hooks
    // cannot exceed the quota or clean a snapshot while it is being copied.
    // An eager admission hook never waits for another writer. A click can
    // reuse that writer's completed file within the caller's abort budget.
    const prepared = await withMirrorRetentionLock(cacheRoot, async () => {
      await ensurePrivateDirectory(cacheRoot);
      const cache = await inventory(cacheRoot, now, RETENTION_MS, signal);
      const viewRoot = path.join(configDirectory, "proposal-file-views");
      let views;
      if (onClick) {
        await ensurePrivateDirectory(viewRoot);
        views = await inventory(viewRoot, now, VIEW_RETENTION_MS, signal);
      }
      const result = [];
      let remaining = MAX_BYTES;
      // A click always carries the exact source Run in its sealed reference.
      const candidatesByFile = onClick ? files : files.flatMap((selected) => selected.sourceRunId ? [selected]
        : roots.filter(({ metadata }) => metadata.company?.slug === selected.companySlug)
          .map(({ metadata }) => ({ ...selected, sourceRunId: metadata.runId, workspaceId: metadata.workspaceId })));
      const seen = new Set();
      for (const selected of candidatesByFile) {
        // Completion plans expose a company and filename, not their source
        // Run. Missing files in other Runs are lookup misses, not prepared
        // previews; only successful immutable copies consume the file quota.
        // The byte/cache quotas and the same caller deadline still bound work.
        if (result.length >= MAX_FILES || signal?.aborted) break;
        try {
          signal?.throwIfAborted();
          if (!safeRelativeFile(selected.filePath) || !isHumanFacingEncryptedWorkspacePath(selected.filePath)
            || selected.filePath.split("/").includes(".git")) continue;
          // E2EE must compare with the authenticated decrypted manifest. Native
          // plain previews are compared with accepted server bytes after signing.
          if ((allowEncrypted || onClick) && (!SHA256.test(String(selected.sha256))
            || !Number.isSafeInteger(selected.sizeBytes) || selected.sizeBytes <= 0 || selected.sizeBytes > remaining)) continue;
          const key = `${selected.sourceRunId}:${selected.filePath}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const parts = selected.filePath.split("/");
          const name = parts.at(-1);
          // A click already has the trusted accepted digest. It can reuse an
          // immutable copy after Run cleanup. Eager native preparation must
          // still establish the source from the registry before signing it.
          let snapshot = onClick && (await findSnapshot(cache, name, selected, signal, inline)
            ?? await findSnapshot(views, name, selected, signal, inline));
          let { workspaceId, sha256, sizeBytes } = selected;
          if (!snapshot) {
            roots ??= await discover();
            const candidates = roots.filter(({ metadata }) => metadata.runId === selected.sourceRunId
              && (!workspaceId || metadata.workspaceId === workspaceId));
            if (candidates.length !== 1) continue;
            const { metadata } = candidates[0];
            workspaceId = metadata.workspaceId;
            let sourcePath = metadata.workspaceDirectory;
            await assertRealOwnedPath(sourcePath, "directory");
            for (const part of parts.slice(0, -1)) {
              sourcePath = path.join(sourcePath, part);
              await assertRealOwnedPath(sourcePath, "directory");
            }
            const source = await readSnapshotBytes(path.join(sourcePath, name), remaining, signal);
            if ((sha256 !== undefined && sha256 !== source.sha256)
              || (sizeBytes !== undefined && sizeBytes !== source.sizeBytes)) continue;
            ({ sha256, sizeBytes } = source);
            signal?.throwIfAborted();
            if (!onClick) snapshot = await findSnapshot(cache, name, source, signal);
            signal?.throwIfAborted();
            if (!snapshot) snapshot = await storeSnapshot(cacheRoot, cache, name, source, now, false);
            if (!snapshot && onClick) snapshot = await storeSnapshot(viewRoot, views, name, source, now, true);
            if (inline && snapshot) snapshot = { ...snapshot, bytes: source.bytes };
          }
          if (!snapshot) continue;
          // Deduplication shares bytes only. Every binding retains the exact
          // Run/Workspace/path and encrypted file ID of this proposal.
          result.push({ sourceRunId: selected.sourceRunId, workspaceId, filePath: selected.filePath,
            sha256, sizeBytes, localPath: snapshot.localPath, expiresAt: new Date(snapshot.expires).toISOString(),
            ...(inline ? { bytes: snapshot.bytes } : {}),
            ...(selected.sourceFileId ? { sourceFileId: selected.sourceFileId } : {}) });
          remaining -= sizeBytes;
        } catch { /* Preview is optional; neither errors nor source paths enter diagnostics. */ }
      }
      return result;
    }, { waitMs: onClick ? 30_000 : 0, signal });
    return Array.isArray(prepared) ? prepared : [];
  } catch { return []; }
};

// A published state exposes attachment IDs and hashes, but no longer the
// accepted Run source. Seal its coordinates at render time on this device.
// Derive a distinct key per review grant and provider so a reference cannot
// be transplanted to a different card family or survive a grant replacement.
// The grant itself still goes through the normal live ACL check on each read.
const previewKey = (key, origin, encrypted, token) => crypto.hkdfSync("sha256", key, Buffer.alloc(0),
  crypto.createHash("sha256").update(JSON.stringify(["trelio-preview-v1", origin, encrypted, token])).digest(), 32);

const LOCAL_FILES_META = "trelio/taskProposalLocalFiles";

export const addProposalPreviewRefs = async (result, { origin, encrypted, loadKey, bindings = [], toolName }) => {
  if (!encrypted && !NATIVE_RENDERERS.has(toolName)) return result;
  const metadata = result?._meta;
  const grant = metadata?.["trelio/taskProposalApp"];
  const payload = metadata?.["trelio/taskProposalPayload"];
  if (!grant?.capabilityToken || result.isError || !payload) return result;
  const files = [...(metadata[LOCAL_FILES_META] ?? [])];
  let key;
  try {
    const proposals = payload.blocks?.map(block => block.proposal) ?? [payload];
    for (const proposal of proposals) {
      const draft = proposal?.currentDraft;
      for (const attachment of draft?.attachments ?? []) {
        const { proposalId } = draft;
        const { id: attachmentId, sha256 } = attachment;
        const matches = file => file.proposalId === proposalId && file.attachmentId === attachmentId && file.sha256 === sha256;
        const index = files.findIndex(matches);
        // Even a ready path cannot be read from a sandboxed MCP App. Bind
        // its source for clients without a native opener and for renewals.
        const source = encrypted ? bindings.find(matches)?.[LOCAL_PROPOSAL_FILES]
          : !attachment.encryptedSourceFileId && attachment;
        if (!source || !UUID.test(source.sourceRunId) || !UUID.test(source.workspaceId)
          || !safeRelativeFile(source.filePath) || !SHA256.test(source.sha256)
          || !Number.isSafeInteger(source.sizeBytes) || source.sizeBytes <= 0 || source.sizeBytes > MAX_BYTES) continue;
        const binding = { proposalId, attachmentId, sha256 };
        const { sourceRunId, workspaceId, filePath, sizeBytes } = source;
        key ??= previewKey(await loadKey(), origin, encrypted, grant.capabilityToken);
        const nonce = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
        const body = cipher.update(JSON.stringify({ binding, source: {
          sourceRunId, workspaceId, filePath, sha256: source.sha256, sizeBytes,
        } }));
        const previewRef = Buffer.concat([nonce, body, cipher.final(), cipher.getAuthTag()]).toString("base64url");
        if (index >= 0) files[index] = { ...files[index], previewRef };
        else files.push({ ...binding, previewRef });
      }
    }
  } catch { return result; } // Optional preview failure cannot invalidate a saved proposal.
  return files.length ? { ...result, _meta: { ...metadata, [LOCAL_FILES_META]: files } } : result;
};

export const resolveProposalPreview = async (result, args, { origin, encrypted, loadKey, signal, ...options }) => {
  if (result?.isError || args.actionRequest !== undefined || !args.capabilityToken || !args.localPreviewRef) return result;
  const state = result?.structuredContent;
  const draft = state?.currentDraft ?? state?.lastPublished;
  if (!draft || draft.proposalId !== args.proposalId) return result;
  try {
    const key = previewKey(await loadKey(), origin, encrypted, args.capabilityToken);
    const bytes = Buffer.from(args.localPreviewRef, "base64url");
    const cipher = crypto.createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    cipher.setAuthTag(bytes.subarray(-16));
    const { binding, source } = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString());
    // Only the selected subset survives publication. A removed attachment or
    // superseding draft must fail before reading even the local Run registry.
    if (binding.proposalId !== draft.proposalId || !draft.attachments?.some(file =>
      (file.proposalAttachmentId ?? file.id) === binding.attachmentId && file.sha256 === binding.sha256)) return result;
    // Only this App-only read may return bytes. The opaque ref binds the
    // plaintext manifest locally, while the wire digest may identify E2EE
    // ciphertext. Keep the native path protocol unchanged for old cards.
    const inline = args.previewAttachmentId !== undefined;
    if (inline && (args.previewAttachmentId !== binding.attachmentId || source.sizeBytes > 8 * 1024 * 1024)) return result;
    const [file] = await prepareLocalProposalFiles({
      origin, allowEncrypted: encrypted, signal, onClick: true, files: [source], inline,
    }, options);
    if (!file) return result;
    if (inline) return { ...result, _meta: { ...result._meta, "trelio/taskProposalPreview":
      { ...binding, dataBase64: file.bytes.toString("base64") } } };
    // A host may replay this result as a notification. Keep it separate
    // from the initial array so a click never unbinds the other attachments.
    return { ...result, _meta: { ...result._meta, "trelio/taskProposalResolvedFile":
      { ...binding, localPath: file.localPath, expiresAt: file.expiresAt } } };
  } catch { return result; } // Stale key, malformed reference or missing source keeps normal download.
};
