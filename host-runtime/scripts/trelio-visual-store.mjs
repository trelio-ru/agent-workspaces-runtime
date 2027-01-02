import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensurePrivateDirectory, readPrivateJsonFile, writePrivateJsonFile, privateJsonFileByteLength, assertPrivatePathKind } from './trelio-workspace.mjs';
import { browserProfilePublication, withBrowserAccountState, browserSnapshotRevision, browserExecutionDirectories, BROWSER_PROFILE_LIMIT_ERROR, browserProfileTooLarge } from './trelio-browser-session.mjs';
import { base64Bytes, MAX_ENCODED_BROWSER_PROFILE_BYTES, profileJsonError } from './trelio-visual-profile.mjs';
import { MAX_VISUAL_COOKIE_STATE_BYTES } from './trelio-visual-cookie-state.mjs';

const FORMAT = 'trelio.protected-browser-state/v1';
const CREDENTIAL_FORMAT = 'trelio.protected-browser-credentials/v1';
const MAX_CREDENTIAL_BYTES = 16 * 1024 * 1024;
const MAX_CREDENTIAL_RECORD_BYTES = Math.ceil(MAX_CREDENTIAL_BYTES * 1.5);
const MAX_PROFILE_STATE_BYTES = MAX_ENCODED_BROWSER_PROFILE_BYTES + MAX_VISUAL_COOKIE_STATE_BYTES
  + Buffer.byteLength(JSON.stringify({ schemaVersion: 2, profile: '', sessionCookies: [] })) - 2;
// OS authorization may include a user prompt. The native promise still
// has to settle before this deadline to make a key available to the caller.
const VAULT_OPERATION_MS = 30_000;
const MACOS_SHARED_KEYCHAIN_READ_MS = 60_000;
const invalid = code => Object.assign(new Error(code), { code });
const envelopeRevision = envelope => Object.keys(envelope).length ? browserSnapshotRevision(JSON.stringify(envelope)) : null;
const removedAccountFile = directory => path.join(directory, 'account-removed.json');
export const visualCloseFailureFile = directory => path.join(directory, 'close-failure.json');

// Check under the same lock as the deletion and worker reservation. A process
// that selected the account before its catalogue CAS may still reach this store.
export async function assertVisualAccountPresent(directory) {
  try { await fs.lstat(removedAccountFile(directory)); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  throw invalid('VISUAL_ACCOUNT_REMOVED');
}

/** Native Keychain calls can remain inside an OS dialog after a N-API abort.
 * Enforce the same original deadline at the JS boundary instead of assuming
 * the native promise will reject promptly. A late response is discarded and
 * zeroed; it never resumes key creation or turns a timed-out preflight ready.
 * No operation is retried here, including a set with an unknown late outcome.
 */
export function awaitVisualVault(operation, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const abort = () => {
      if (settled) return;
      settled = true; signal.removeEventListener('abort', abort);
      reject(invalid('VISUAL_STORAGE_UNAVAILABLE'));
    };
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(() => {
      if (settled) return undefined;
      return operation();
    }).then(value => {
      if (settled) { if (value instanceof Uint8Array) value.fill(0); return; }
      settled = true; signal.removeEventListener('abort', abort); resolve(value);
    }, () => {
      if (settled) return;
      settled = true; signal.removeEventListener('abort', abort);
      reject(invalid('VISUAL_STORAGE_UNAVAILABLE'));
    });
  });
}

/** Retain a private input copy until the native set actually settles, even if
 * its JS deadline expires first. The caller zeroes its own candidate on error;
 * that must not change the bytes of an OS write still in flight. No late set
 * is retried or treated as a verified key, and its input is cleared on settle.
 */
export function writeVisualVaultSecret(entry, bytes, signal) {
  return awaitVisualVault(() => {
    const nativeBytes = Buffer.from(bytes);
    try { return Promise.resolve(entry.setSecret(nativeBytes, signal)).finally(() => nativeBytes.fill(0)); }
    catch (error) { nativeBytes.fill(0); throw error; }
  }, signal);
}

const visualUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const visualScopeKey = (origin, skillId, identity) => {
  const parsed = new URL(origin);
  if (parsed.origin !== origin || !['http:', 'https:'].includes(parsed.protocol)
      || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(skillId)) throw invalid('VISUAL_IDENTITY_INVALID');
  return crypto.createHash('sha256').update(JSON.stringify([origin, skillId, ...identity])).digest('hex');
};

export function visualStorageScope({ origin, skillId, accountId }) {
  if (!visualUuid.test(accountId)) throw invalid('VISUAL_IDENTITY_INVALID');
  return visualScopeKey(origin, skillId, [accountId]);
}

// An unbound browser never sees an existing account's state or a guest
// snapshot from another company/member. Keep the legacy account keys intact.
export function visualGuestStorageScope({ origin, skillId, companyId, memberId }) {
  if (!visualUuid.test(companyId) || !visualUuid.test(memberId)) throw invalid('VISUAL_IDENTITY_INVALID');
  return visualScopeKey(origin, skillId, ['guest/v1', companyId, memberId]);
}

export function visualStandaloneStorageScope({ origin, kind, id }) {
  if (!['codex', 'stdio'].includes(kind) || typeof id !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(id))
    throw invalid('VISUAL_IDENTITY_INVALID');
  return visualScopeKey(origin, 'standalone-browser', ['local-mcp/v1', kind, id.toLowerCase()]);
}

/** The caller holds the account lock for worker reservation. Unlike named
 * profiles, a chat has no catalogue entry. A pre-upgrade snapshot must stay
 * protected on every restore. Record the new format only when initializing
 * an empty chat, before its first encrypted snapshot can be saved. The
 * marker allows a choice on each launch and never persists that choice.
 */
export async function standaloneChatProfileMode(directory) {
  const marker = path.join(directory, 'chat-modes.json');
  const settings = await readPrivateJsonFile(marker, { maximumBytes: 128 });
  if (settings.schemaVersion === 1) return 'normal';
  try {
    await assertPrivatePathKind(path.join(directory, 'state.enc'), 'file');
    return 'protected';
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await writePrivateJsonFile(marker, { schemaVersion: 1 });
  return 'normal';
}

export function visualNamedProfileStorageScope({ origin, profileId }) {
  if (!visualUuid.test(profileId)) throw invalid('VISUAL_IDENTITY_INVALID');
  // The name is a label. A separate UUID namespace gives named profiles their
  // own snapshot and key, independent of chat IDs and provider accounts.
  return visualScopeKey(origin, 'standalone-browser', ['named-profile/v1', profileId]);
}

export function normalizeVisualProfileName(value) {
  if (typeof value !== 'string' || /[\p{Cc}]/u.test(value) || [...value].length > 120) return null;
  const name = value.trim().normalize('NFC');
  return name && [...name].length <= 120 ? name : null;
}

const profileNameKey = name => name.toLowerCase().normalize('NFC');
// Keep the full catalogue within the 40 KB model output budget even when
// names with quotes or backslashes are escaped in both JSON envelopes.
const MAX_PROFILE_CATALOGUE_BYTES = 16_384;

/** Shares metadata across ordinary chats of this OS user and Trelio origin.
 * The catalogue holds only labels, selectors and the maximum access mode.
 * Keep v1 readable by older clients, which only support protected browsing.
 * Missing mode always means a pre-DOM profile, including on a create retry.
 * Chromium state and keys stay in the existing protected store, which
 * profile selection does not open.
 */
export async function standaloneProfileCatalogue({ directory, origin, name, mode = 'normal', signal }) {
  const namespace = visualScopeKey(origin, 'standalone-browser', ['named-profile-catalogue/v1']);
  const root = path.join(directory, 'visual-browser-profile-catalogues', namespace);
  const file = path.join(root, 'profiles.json');
  // Serialize the read/modify/write across MCP processes. Readers use the same
  // lock so a Windows reader cannot hold the old file during atomic replace.
  return withBrowserAccountState(root, async () => {
    const state = await readPrivateJsonFile(file, { maximumBytes: MAX_PROFILE_CATALOGUE_BYTES, fatalUtf8: true });
    const missing = state && typeof state === 'object' && !Array.isArray(state) && Object.keys(state).length === 0;
    const profiles = missing ? [] : state?.profiles;
    if (!missing && (state?.schemaVersion !== 1 || !Array.isArray(profiles)
        || profiles.some(profile => typeof profile?.id !== 'string' || !visualUuid.test(profile.id)
          || typeof profile.name !== 'string' || normalizeVisualProfileName(profile.name) !== profile.name
          || (profile.mode !== undefined && !['normal', 'protected'].includes(profile.mode))))) {
      throw invalid('VISUAL_STORAGE_CORRUPT');
    }
    const describe = ({ id, name, mode = 'protected' }) => ({ id, name, mode });
    if (name === undefined) return profiles.map(describe);

    // A repeat of the same name (including a retry after lost delivery)
    // returns the same saved profile without creating another login slot.
    const key = profileNameKey(name);
    const existing = profiles.find(profile => profileNameKey(profile.name) === key);
    if (existing) return describe(existing);
    const profile = { id: crypto.randomUUID(), name, mode };
    const next = { schemaVersion: 1, profiles: [...profiles, profile] };
    if (Buffer.byteLength(JSON.stringify(next, null, 2)) + 1 > MAX_PROFILE_CATALOGUE_BYTES) {
      throw invalid('VISUAL_PROFILE_CATALOGUE_FULL');
    }
    signal?.throwIfAborted();
    await writePrivateJsonFile(file, next);
    return profile;
  }, { signal });
}

/**
 * A device-local AEAD snapshot, with the random key held by the native OS
 * credential service. The verified host binds it to a personal account or
 * to the company/member of an opted-in guest browser.
 * Linux explicitly requires Secret Service: keyutils' volatile fallback would
 * lose the decryption key after reboot and therefore is never selected here.
 */
export class ProtectedVisualStore {
  #key;
  #entry;
  #sharedMacVaultRead;
  #waitingForMacKeychain = false;
  #revisions = new Map();
  #publication;
  constructor({ directory, scope, executionOwner, AsyncEntry, sharedMacVaultRead }) {
    if (!/^[0-9a-f]{64}$/u.test(scope) || !path.isAbsolute(directory)) throw invalid('VISUAL_IDENTITY_INVALID');
    this.scope = scope;
    this.directory = path.join(directory, 'visual-browser', scope);
    this.file = path.join(this.directory, 'state.enc');
    this.credentialsFile = path.join(this.directory, 'credentials.enc');
    if (executionOwner !== undefined && !/^[a-f0-9]{64}$/u.test(executionOwner)) throw invalid('VISUAL_IDENTITY_INVALID');
    this.executionOwner = executionOwner;
    this.#publication = browserProfilePublication(this.directory);
    this.#sharedMacVaultRead = sharedMacVaultRead;
    this.#entry = new AsyncEntry('trelio.visual-browser.v1', scope, { linux: { store: 'secret-service' } });
  }

  init() { return withBrowserAccountState(this.directory, () => this.#init()); }

  async #init({ allowRemoved = false } = {}) {
    // Windows validation also hardens DACLs. It is a write, not a harmless
    // preflight: every internal caller holds the SAME account transaction so
    // a second worker cannot alter parent ACLs while the first publishes a
    // private file/claim. Public init uses that lock too; never nest it here.
    // Check every ancestor before following it. Credentials must not be
    // redirected into a checkout or a symlink-backed public directory.
    let cursor = this.directory;
    const missing = [];
    for (;;) {
      try {
        const stat = await fs.lstat(cursor);
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw invalid('VISUAL_STORAGE_UNSAFE');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        missing.push(cursor);
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
    for (const directory of missing.reverse()) await ensurePrivateDirectory(directory);
    await ensurePrivateDirectory(this.directory);
    await assertPrivatePathKind(this.directory, 'directory');
    if (!allowRemoved) await assertVisualAccountPresent(this.directory);
  }

  // This reports an in-flight native read. Only macOS can decide whether
  // it needs to present an approval dialog to finish that read.
  get waitingForMacKeychain() { return this.#waitingForMacKeychain; }

  async #keyBytes(create, existingRecord = false) {
    if (this.#key) return this.#key;
    const shared = !create && existingRecord ? this.#sharedMacVaultRead : undefined;
    if (shared) this.#sharedMacVaultRead = undefined;
    try {
      // A different macOS client can cause Keychain to ask for consent to
      // read this exact existing key. Let that same read finish in the owned
      // worker, inside its original expiry. Never retry the native read,
      // extend key creation or allow late bytes after close/expiry.
      const timeout = shared ? Math.max(0, Math.min(MACOS_SHARED_KEYCHAIN_READ_MS, shared.deadlineAt - Date.now())) : VAULT_OPERATION_MS;
      if (timeout <= 0) throw invalid('VISUAL_STORAGE_UNAVAILABLE');
      const timer = AbortSignal.timeout(timeout);
      const signal = shared ? AbortSignal.any([shared.signal, timer]) : timer;
      this.#waitingForMacKeychain = Boolean(shared);
      let bytes = await awaitVisualVault(() => this.#entry.getSecret(signal), signal);
      if (bytes === null && create) {
        const candidate = crypto.randomBytes(32);
        try {
          await writeVisualVaultSecret(this.#entry, candidate, signal);
          bytes = await awaitVisualVault(() => this.#entry.getSecret(signal), signal);
          if (!bytes || bytes.length !== 32 || !crypto.timingSafeEqual(candidate, Buffer.from(bytes))) throw invalid('VISUAL_STORAGE_UNAVAILABLE');
        } finally { candidate.fill(0); }
      }
      if (!bytes || bytes.length !== 32) throw invalid('VISUAL_STORAGE_UNAVAILABLE');
      this.#key = Buffer.from(bytes);
      return this.#key;
    } catch { throw invalid('VISUAL_STORAGE_UNAVAILABLE'); }
    finally { this.#waitingForMacKeychain = false; }
  }

  async #readRecord(file, format) {
    await this.#init();
    const storedProfile = format === FORMAT;
    const envelope = await this.#readEnvelope(file, format);
    this.#revisions.set(file, envelopeRevision(envelope));
    if (Object.keys(envelope).length === 0) return null;
    let plain;
    try {
      if (envelope.format !== format || envelope.scope !== this.scope || Object.keys(envelope).sort().join() !== 'data,format,iv,scope,tag') throw invalid('VISUAL_STORAGE_CORRUPT');
      const iv = Buffer.from(envelope.iv, 'base64'), tag = Buffer.from(envelope.tag, 'base64');
      if (iv.length !== 12 || tag.length !== 16) throw invalid('VISUAL_STORAGE_CORRUPT');
      const decipher = crypto.createDecipheriv('aes-256-gcm', await this.#keyBytes(false, true), iv);
      decipher.setAAD(Buffer.from(`${format}/${this.scope}`));
      decipher.setAuthTag(tag);
      plain = Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]);
      if (storedProfile && plain.length > MAX_PROFILE_STATE_BYTES) throw browserProfileTooLarge();
      if (!storedProfile && plain.length > MAX_CREDENTIAL_BYTES) throw invalid('VISUAL_STORAGE_CORRUPT');
      return JSON.parse(plain.toString('utf8'));
    } catch (error) {
      if (['VISUAL_STORAGE_UNAVAILABLE', BROWSER_PROFILE_LIMIT_ERROR].includes(error.code)) throw error;
      throw invalid('VISUAL_STORAGE_CORRUPT');
    } finally { plain?.fill(0); }
  }

  // A new worker reads the account revision even if a previous worker for the
  // same chat retained a conflicting candidate. Restoring that candidate would
  // both hide a newer login and keep every later save on the obsolete base.
  read({ deadlineAt, login = false } = {}) {
    return withBrowserAccountState(this.directory, async () => {
      const snapshot = await this.#readRecord(this.file, FORMAT);
      // A metadata read never mounts a browser. Register only the launch,
      // in the same transaction that pins its exact encrypted revision.
      if (this.executionOwner && deadlineAt !== undefined)
        await this.#publication.join(this.#revisions.get(this.file), deadlineAt, login);
      return snapshot;
    });
  }
  beginLogin() { return this.#publication.login(); }
  cancelPublication() { return this.#publication.cancel(); }
  readCredentials() { return withBrowserAccountState(this.directory, () => this.#readRecord(this.credentialsFile, CREDENTIAL_FORMAT)); }

  async #hasEncryptedRecord() {
    // A credentials-only account already owns a key. Losing that key must not
    // silently create a replacement merely because no browser snapshot exists.
    const candidates = (await browserExecutionDirectories(this.directory)).slice(1).map(directory => path.join(directory, 'state.enc'));
    const exists = await Promise.all([this.file, this.credentialsFile, ...candidates].map(file => fs.lstat(file).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })));
    return exists.some(Boolean);
  }

  async prepare() {
    // Verify the native vault before opening a human login window. A missing
    // desktop Secret Service must not be discovered only after somebody has
    // entered their password. Existing ciphertext never permits key replacement.
    await withBrowserAccountState(this.directory, async () => {
      await this.#init();
      const exists = await this.#hasEncryptedRecord();
      await this.#keyBytes(!exists, exists);
      // Pin the encrypted pair the human is replacing before opening the
      // form. A fresh worker has never read it. Reading only the envelope
      // avoids decrypting the old pair and preserves CAS if another worker
      // changes or deletes it while the form is open.
      const current = await readPrivateJsonFile(this.credentialsFile, { maximumBytes: MAX_CREDENTIAL_RECORD_BYTES });
      this.#revisions.set(this.credentialsFile, envelopeRevision(current));
    });
  }

  #recordLimit(format) {
    if (format !== FORMAT) return MAX_CREDENTIAL_RECORD_BYTES;
    // AES-GCM preserves payload length. Account-bound metadata, IV and tag
    // add only fixed bytes to the Base64 ciphertext and its JSON envelope.
    return base64Bytes(MAX_PROFILE_STATE_BYTES) + base64Bytes(12) + base64Bytes(16)
      + privateJsonFileByteLength({ format, scope: this.scope, iv: '', tag: '', data: '' });
  }

  #readEnvelope(file, format) {
    // Both initial restore and the write-side CAS read the very same record.
    // A profile refusal must reach either caller before any replacement.
    const read = readPrivateJsonFile(file, { maximumBytes: this.#recordLimit(format) });
    return format === FORMAT ? read.catch(profileJsonError) : read;
  }

  async #writeRecord(file, format, value, change) {
    return withBrowserAccountState(this.directory, async () => {
      await this.#init();
      // A damaged/missing OS key must never be replaced merely because a caller
      // wants to save new data over an existing encrypted session.
      const exists = await this.#hasEncryptedRecord();
      const plain = Buffer.from(JSON.stringify(value));
      try {
        if (format === FORMAT && plain.length > MAX_PROFILE_STATE_BYTES) throw browserProfileTooLarge();
        if (format !== FORMAT && plain.length > MAX_CREDENTIAL_BYTES) throw invalid('VISUAL_STORAGE_TOO_LARGE');
        const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', await this.#keyBytes(!exists), iv);
        cipher.setAAD(Buffer.from(`${format}/${this.scope}`));
        const data = Buffer.concat([cipher.update(plain), cipher.final()]);
        const envelope = { format, scope: this.scope, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
        const current = await this.#readEnvelope(file, format);
        const revision = envelopeRevision(current);
        // Browser housekeeping also changes the encrypted bytes. Neither a
        // passive close nor a background refresh during an explicit sign-in
        // should consume the shared revision ahead of the other chat.
        const signingIn = format === FORMAT && this.#publication.signingIn;
        const publish = format !== FORMAT || await this.#publication.finish(change);
        if (!publish || (this.#revisions.get(file) ?? null) !== revision) {
          // Browser state is an opaque archive: merging it could resurrect an
          // explicit logout or corrupt IndexedDB. Retain this stopped session's
          // encrypted candidate without overwriting the newer account snapshot.
          // Credentials/fences cannot fork: a stale writer must refuse BEFORE
          // another secret-delivery step can be authorised.
          if (file !== this.file || !this.executionOwner) throw invalid('VISUAL_STORAGE_CONFLICT');
          const retained = path.join(this.directory, 'sessions', this.executionOwner);
          await ensurePrivateDirectory(retained);
          await writePrivateJsonFile(path.join(retained, 'state.enc'), envelope);
          await writePrivateJsonFile(path.join(retained, 'state-base.json'), { revision: this.#revisions.get(file) ?? null });
          // A second explicit login from an obsolete base did not become
          // reusable. Do not report that setup as a successful shared save.
          if (signingIn) throw invalid('VISUAL_STORAGE_CONFLICT');
          return { hasStoredSession: revision !== null };
        }
        await writePrivateJsonFile(file, envelope);
        this.#revisions.set(file, browserSnapshotRevision(JSON.stringify(envelope)));
      } finally { plain.fill(0); }
    });
  }

  // Legacy callers know only that the profile changed. This never counts
  // as a renewal or a revocation of the inherited cookies.
  write(value, { changed = false, transition } = {}) {
    return this.#writeRecord(this.file, FORMAT, value, transition ?? changed);
  }
  writeCredentials(value) { return this.#writeRecord(this.credentialsFile, CREDENTIAL_FORMAT, value); }
  async forgetCredentials() {
    return withBrowserAccountState(this.directory, async () => {
      await this.#init();
      // Deletion shares the same CAS boundary as pending credential delivery.
      // A stale setup/fence writer cannot resurrect a forgotten credential.
      const current = await readPrivateJsonFile(this.credentialsFile, { maximumBytes: MAX_CREDENTIAL_RECORD_BYTES });
      const revision = envelopeRevision(current);
      if (this.#revisions.has(this.credentialsFile) && this.#revisions.get(this.credentialsFile) !== revision) throw invalid('VISUAL_STORAGE_CONFLICT');
      try { await assertPrivatePathKind(this.credentialsFile, 'file'); await fs.unlink(this.credentialsFile); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      this.#revisions.set(this.credentialsFile, null);
    });
  }

  // Disconnect allows signing in again. Account removal retires the storage
  // identity before deleting anything, so a partially failed removal can be
  // retried without an old selection recreating the key or snapshot in between.
  async remove({ retire = false } = {}) {
    return withBrowserAccountState(this.directory, async () => {
      await this.#init({ allowRemoved: retire });
      const directories = await browserExecutionDirectories(this.directory);
      for (const directory of directories) {
        try {
          await assertPrivatePathKind(path.join(directory, 'active'), 'directory');
          throw invalid('VISUAL_STORAGE_CONFLICT');
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      if (retire) await writePrivateJsonFile(removedAccountFile(this.directory), { schemaVersion: 1 });
      const signal = AbortSignal.timeout(VAULT_OPERATION_MS);
      await awaitVisualVault(() => this.#entry.deleteCredential(signal), signal);
      await this.#publication.remove();
      await fs.rm(this.file, { force: true });
      await fs.rm(this.credentialsFile, { force: true });
      for (const directory of directories) {
        await fs.unlink(visualCloseFailureFile(directory)).catch(error => { if (error.code !== 'ENOENT') throw error; });
      }
      for (const directory of directories.slice(1)) {
        for (const file of ['state.enc', 'state-base.json']) {
          const candidate = path.join(directory, file);
          try { await assertPrivatePathKind(candidate, 'file'); await fs.unlink(candidate); }
          catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
      }
      this.close();
    });
  }
  close() { this.#key?.fill(0); this.#key = undefined; }
}
