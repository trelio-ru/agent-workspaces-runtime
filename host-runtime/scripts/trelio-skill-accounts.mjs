/**
 * Device-local personal account catalogue. The host owns selection and company
 * bindings; a signed provider owns its opaque storage reference and credentials.
 * There is deliberately no mutable global “current account”, and no date-based
 * legacy switch. Import compatibility is removed by a future reviewed release.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const ACCOUNT_CAPABILITY = 'local-accounts-v1';
export const ACCOUNT_LIMIT = 64;
// Same desktop profile values that isolate the client's OAuth and bridge
// grants. These names also address the pre-sharing provider vaults on disk.
export const NATIVE_SKILL_ACCOUNT_PROFILES = Object.freeze(['kimi-work', 'multitool', 'mimo-desktop', 'minimax-code', 'opencode-desktop', 'generic', 'antigravity']);
export const LEGACY_SKILL_ACCOUNT_PROFILES = Object.freeze(['base', ...NATIVE_SKILL_ACCOUNT_PROFILES]);
export const ACCOUNT_MINIMUM_HOST_VERSION = '3.7.0';
export const ACCOUNT_SETUP_REQUIRED = 'ACCOUNT_SETUP_REQUIRED';
// Reserved for the bridge's own pre-dispatch refusal. Provider exits are
// wrapped as process diagnostics and never become this outer exit status.
export const ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT = 78;
// Only the MCP bridge which negotiated account diagnostics may use this
// status. A child provider can print the same line or exit with the same
// number, but its outer bridge still reports a process diagnostic (exit 1).
export const ACCOUNT_DIAGNOSTIC_BRIDGE_EXIT = 79;
export const ACCOUNT_SELECTION_FAILURES = Object.freeze([
  ACCOUNT_SETUP_REQUIRED, "ACCOUNT_SELECTION_REQUIRED", "ACCOUNT_NOT_BOUND",
]);
const MAX_BYTES = 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const HASH = /^[0-9a-f]{64}$/u;
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const requireThat = (condition, code) => { if (!condition) throw new SkillAccountError(code); };

const accountErrorMessage = code => code === 'ACCOUNT_SESSION_ACTIVE'
  ? 'ACCOUNT_SESSION_ACTIVE: Закройте окна браузера этого аккаунта и повторите удаление.' : code;
export class SkillAccountError extends Error {
  constructor(code) {
    super(accountErrorMessage(code));
    this.name = 'SkillAccountError';
    this.code = code;
  }
}

// Only a refusal at provider account selection can trigger the ordinary
// read-only discovery continuation. Catalogue edits and import failures have
// their own recovery and may never be mistaken for a rejected provider call.
export class SkillAccountSelectionError extends SkillAccountError {}

// Use the same implicit selector for the inventory and the working command.
// A sole device account without a binding must never become an implicit choice.
const implicitAccountId = ({ defaultAccountId, accountIds }) =>
  defaultAccountId || (accountIds.length === 1 ? accountIds[0] : null);

function describeAccountSelection(binding, accountCount, allowUnboundGuest) {
  const accountId = implicitAccountId(binding);
  if (accountId) return { state: 'bound', accountId };
  if (binding.accountIds.length) return { state: 'choose_bound' };
  if (allowUnboundGuest) return { state: 'guest_available' };
  if (accountCount) return {
    state: 'binding_available',
    instruction: 'Offer to bind a saved account in this company or continue without the skill. Apply only the exact user choice using this list revision. Verify provider access after binding.',
  };
  return {
    state: 'setup_required',
    instruction: 'Offer the skill’s supported account setup or continue without the skill. Open protected setup with user authority.',
  };
}

const ACCOUNT_COMMANDS = {
  list: 'account list',
  create: 'account create --name NAME [--id UUID] [--comment TEXT] --expected-revision N',
  update: 'account update --id UUID [--name NAME] [--comment TEXT] --expected-revision N',
  bind: 'account bind --id UUID --expected-revision N',
  scope: 'account scope --id UUID [--edit | --mode all --expected-revision N | --mode selected --companies UUID[,UUID...] --expected-revision N]',
  unbind: 'account unbind --id UUID --expected-revision N',
  remove: 'account remove --id UUID --expected-revision N --confirm [--all-companies]',
  default: 'account default --id UUID --expected-revision N',
};
const isAccountOperation = operation => Object.hasOwn(ACCOUNT_COMMANDS, operation);
const isHelpFlag = value => value === '--help' || value === '-h';
const accountCommandHelp = operation => ({
  usage: operation ? [ACCOUNT_COMMANDS[operation]] : Object.values(ACCOUNT_COMMANDS),
  help: 'account help [OPERATION] | account [OPERATION] --help',
  notes: [
    'Перед изменением выполните account list (alias accounts) и возьмите revision для --expected-revision.',
    'update требует --name или --comment. unbind сохраняет сессию, default действует в текущей компании.',
    'scope без флагов читает выбор, --edit открывает форму. Меняйте область только по поручению владельца. all включает будущие компании. selected заменяет весь список UUID из list_companies.',
  ],
});

/** Syntax recovery is static: neither argv nor catalogue/provider state may be
 * reflected into diagnostics. Keep the stable error code and a usable command
 * together so callers do not mistake help/typos for a request to retry a write. */
export class SkillAccountCommandError extends SkillAccountError {
  constructor(code, operation) {
    super(code);
    this.details = { operation: 'account_command', ...accountCommandHelp(isAccountOperation(operation) ? operation : null) };
  }
  toJSON() { return { code: this.code, message: this.message, details: this.details }; }
}

/** Parse the host-owned command before creating a catalogue or probing a signed
 * provider. Help is accepted only as an exact command shape, never by searching
 * all tokens: a metadata value of "--help" must stay data, and trailing garbage
 * must not hide an invalid write. Provider argv retains its own syntax. */
export function parseAccountCommand(args) {
  const check = (condition, code = 'ACCOUNT_ARGUMENTS_INVALID', operation) => {
    if (!condition) throw new SkillAccountCommandError(code, operation);
  };
  check(Array.isArray(args) && args.every(value => typeof value === 'string'));
  if (args[0] === 'accounts') {
    check(args.length === 1);
    return { operation: 'list' };
  }
  if (args[0] !== 'account') return null;
  const operation = args[1];
  if (args.length === 1 || args.length === 2 && (operation === 'help' || isHelpFlag(operation))) {
    return { help: accountCommandHelp() };
  }
  if (operation === 'help') {
    check(isAccountOperation(args[2]), 'ACCOUNT_OPERATION_INVALID');
    check(args.length === 3);
    return { help: accountCommandHelp(args[2]) };
  }
  // Reject unknown operations before looking for mutation-only arguments. This
  // prevents `account --help` or a typo from asking for a catalogue revision.
  check(isAccountOperation(operation), 'ACCOUNT_OPERATION_INVALID');
  if (args.length === 3 && isHelpFlag(args[2])) return { help: accountCommandHelp(operation) };
  if (operation === 'list') {
    check(args.length === 2, 'ACCOUNT_ARGUMENTS_INVALID', operation);
    return { operation };
  }
  const options = {};
  const allowed = ['--id', '--expected-revision', ...(['create', 'update'].includes(operation) ? ['--name', '--comment'] : []),
    ...(operation === 'scope' ? ['--mode', '--companies'] : [])];
  for (let index = 2; index < args.length; index += 2) {
    const key = args[index], value = args[index + 1];
    if (operation === 'remove' && ['--confirm', '--all-companies'].includes(key) || operation === 'scope' && key === '--edit') {
      check(!Object.hasOwn(options, key), 'ACCOUNT_ARGUMENTS_INVALID', operation);
      options[key] = true; index--; continue;
    }
    check(allowed.includes(key) && !Object.hasOwn(options, key) && value !== undefined,
      'ACCOUNT_ARGUMENTS_INVALID', operation);
    options[key] = value;
  }
  const revision = options['--expected-revision'];
  if (operation === 'scope') {
    const id = options['--id'], mode = options['--mode'];
    check(UUID.test(id ?? ''), 'ACCOUNT_ARGUMENTS_INVALID', operation);
    // A human editor captures the revision when it renders the choices. Only
    // a direct agent write must supply a revision with its complete selection.
    if (mode === undefined) {
      check(revision === undefined && options['--companies'] === undefined, 'ACCOUNT_ARGUMENTS_INVALID', operation);
      return { operation, id, edit: options['--edit'] === true };
    }
    const companyIds = options['--companies']?.split(',');
    check(!options['--edit'] && (mode === 'all' && !companyIds
      || mode === 'selected' && companyIds?.every(value => UUID.test(value))), 'ACCOUNT_ARGUMENTS_INVALID', operation);
    check(/^\d+$/u.test(revision || '') && Number.isSafeInteger(Number(revision)), 'ACCOUNT_REVISION_REQUIRED', operation);
    return { operation, id, mode, companyIds, expectedRevision: Number(revision) };
  }
  check(/^\d+$/u.test(revision || '') && Number.isSafeInteger(Number(revision)), 'ACCOUNT_REVISION_REQUIRED', operation);
  const id = options['--id'];
  check(operation === 'create' && id === undefined || UUID.test(id || ''), 'ACCOUNT_ARGUMENTS_INVALID', operation);
  check(operation !== 'create' || options['--name'] !== undefined, 'ACCOUNT_ARGUMENTS_INVALID', operation);
  check(operation !== 'update' || options['--name'] !== undefined || options['--comment'] !== undefined,
    'ACCOUNT_ARGUMENTS_INVALID', operation);
  // Validate metadata before import as well. The catalogue repeats these guards
  // inside its transaction for direct callers; parsing does not weaken CAS.
  try {
    if (options['--name'] !== undefined) accountText(options['--name'], 120);
    if (options['--comment'] !== undefined) accountText(options['--comment'], 2000, { empty: true });
  } catch (error) {
    if (!(error instanceof SkillAccountError)) throw error;
    throw new SkillAccountCommandError(error.code, operation);
  }
  check(operation !== 'remove' || options['--confirm'] === true, 'ACCOUNT_REMOVAL_CONFIRMATION_REQUIRED', operation);
  return { operation, id, name: options['--name'], comment: options['--comment'], expectedRevision: Number(revision),
    ...(operation === 'remove' ? { confirmed: true, allCompanies: options['--all-companies'] === true } : {}) };
}

/** Preserve the pre-login failure without reflecting provider output. A child
 * can put private paths, credentials or arbitrary text in any Error property;
 * only closed host-observed categories and a numeric OS exit may cross this
 * boundary. In particular, a native Windows exit is evidence of process failure,
 * never evidence of logout or permission to discard/import an empty catalogue. */
export class SkillAccountImportError extends SkillAccountError {
  constructor(reason, { exitCode, signal, causeCode } = {}) {
    super('ACCOUNT_IMPORT_FAILED');
    const reasons = ['process_start', 'process_exit', 'process_signal', 'process_timeout',
      'output_limit', 'invalid_json', 'invalid_envelope'];
    if (!reasons.includes(reason)) throw new TypeError('Unknown account import failure.');
    this.details = { operation: 'account_import', reason,
      ...(Number.isSafeInteger(exitCode) && exitCode >= 0 && exitCode <= 0xffffffff ? { exitCode } : {}),
      ...(['SIGTERM', 'SIGKILL', 'SIGINT', 'SIGABRT', 'SIGSEGV', 'SIGPIPE', 'SIGHUP', 'SIGBUS'].includes(signal) ? { signal } : {}),
      ...(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EIO', 'EINVAL', 'ENOMEM', 'EMFILE', 'ENFILE', 'UNKNOWN'].includes(causeCode) ? { causeCode } : {}),
    };
  }
  toJSON() { return { code: this.code, message: this.message, details: this.details }; }
}

// The same code can describe different operations. For example, a catalogue
// mutation may lose a binding between list and apply. That is not a failed
// provider selection and does not authorize an account-list continuation.
const catalogueRefusals = [
  'ACCOUNT_ARGUMENTS_INVALID', 'ACCOUNT_CATALOGUE_BUSY', 'ACCOUNT_CATALOGUE_CONFLICT',
  'ACCOUNT_CATALOGUE_INVALID', 'ACCOUNT_CATALOGUE_READBACK_FAILED', 'ACCOUNT_CATALOGUE_TOO_LARGE',
  'ACCOUNT_ID_CONFLICT', 'ACCOUNT_IMPORT_INVALID', 'ACCOUNT_LIMIT', 'ACCOUNT_NOT_BOUND',
  'ACCOUNT_NOT_FOUND', 'ACCOUNT_OPERATION_INVALID', 'ACCOUNT_REMOVAL_CONFIRMATION_REQUIRED',
  'ACCOUNT_REMOVAL_UNSUPPORTED', 'ACCOUNT_REMOVAL_UNVERIFIED', 'ACCOUNT_SCOPE_INVALID',
  'ACCOUNT_SCOPE_UNAVAILABLE', 'ACCOUNT_SESSION_ACTIVE', 'ACCOUNT_TEXT_INVALID', 'ACCOUNT_USED_BY_OTHER_COMPANIES',
];
const commandRefusals = [
  'ACCOUNT_ARGUMENTS_INVALID', 'ACCOUNT_OPERATION_INVALID', 'ACCOUNT_REMOVAL_CONFIRMATION_REQUIRED',
  'ACCOUNT_REVISION_REQUIRED', 'ACCOUNT_SCOPE_ALL', 'ACCOUNT_SCOPE_UNAVAILABLE', 'ACCOUNT_TEXT_INVALID',
];

/** Read only the bridge's reserved, complete final account refusal. Do not
 * search provider output, parse arbitrary stderr or copy any command/help
 * data. Reuse the host serializers to reject extra/duplicate keys, truncation,
 * noncanonical import fields and operation lookalikes. A warning before the
 * final line does not change the observation or expand the recovery ABI. */
export function bridgeAccountEvidence(error) {
  if (![ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT, ACCOUNT_DIAGNOSTIC_BRIDGE_EXIT].includes(error?.code)
    || error.killed || error.signal) return null;
  const { stderr } = error;
  if (typeof stderr !== 'string' || !stderr.endsWith('\n')) return null;
  const line = stderr.slice(stderr.lastIndexOf('\n', stderr.length - 2) + 1, -1);
  if (!line.startsWith('Ошибка: ') || Buffer.byteLength(line) > 8192) return null;
  const message = line.slice('Ошибка: '.length);
  const evidence = (stage, reason) => ({ kind: 'account', stage, reason });
  if (error.code === ACCOUNT_SETUP_REQUIRED_BRIDGE_EXIT) {
    return [...ACCOUNT_SELECTION_FAILURES, 'ACCOUNT_GUEST_UNAVAILABLE'].includes(message)
      ? evidence('account_selection', message) : null;
  }
  if (message === 'ACCOUNT_SELECTOR_INVALID') return evidence('account_command', message);
  if (!message.startsWith('{')) {
    const reason = catalogueRefusals.find(code => accountErrorMessage(code) === message);
    return reason ? evidence('account_catalogue', reason) : null;
  }
  try {
    const { code, details } = JSON.parse(message);
    if (details?.operation === 'account_command' && commandRefusals.includes(code)) {
      const operation = Object.keys(ACCOUNT_COMMANDS).find(key => ACCOUNT_COMMANDS[key] === details.usage?.[0]);
      const canonical = new SkillAccountCommandError(code, details.usage?.length === 1 ? operation : undefined);
      return JSON.stringify(canonical) === message ? evidence('account_command', code) : null;
    }
    if (details?.operation !== 'account_import') return null;
    const canonical = new SkillAccountImportError(details.reason, details);
    if (JSON.stringify(canonical) !== message) return null;
    const { reason, signal, causeCode } = canonical.details;
    // A native numeric exit is not proof of logout, a signal or a crash.
    // Unknown process causes remain explicit gaps in the backend report.
    const suffix = reason === 'process_signal' ? signal
      : reason === 'process_start' && causeCode !== 'UNKNOWN' ? causeCode : null;
    return evidence('account_import', 'ACCOUNT_IMPORT_' + reason.toUpperCase() + (suffix ? '_' + suffix : ''));
  } catch { return null; }
}

export function accountText(value, maximum, { empty = false } = {}) {
  requireThat(typeof value === 'string', 'ACCOUNT_TEXT_INVALID');
  const result = value.replace(/\r\n?/gu, '\n').trim();
  requireThat((empty || result.length > 0) && [...result].length <= maximum &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(result), 'ACCOUNT_TEXT_INVALID');
  return result;
}

export function accountScope({ origin, skillId, companyId, memberId, connectionId = null, userId = null }) {
  let parsedOrigin;
  try { parsedOrigin = new URL(origin).origin; } catch { /* Invalid input remains a typed scope refusal. */ }
  requireThat(typeof origin === 'string' && parsedOrigin === origin &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(skillId) && UUID.test(companyId) && UUID.test(memberId) &&
    (connectionId === null || UUID.test(connectionId)) && (userId === null || UUID.test(userId)), 'ACCOUNT_SCOPE_INVALID');
  return { catalogue: hash([origin, skillId]), company: hash([origin, companyId, memberId]),
    // This value comes only from authenticated human runtime admission, never
    // from command arguments, company names, or provider-supplied metadata.
    ...(userId && { owner: hash([origin, userId]) }),
    importScope: hash([origin, companyId, memberId, connectionId]), skillId };
}

const emptyState = () => ({ schemaVersion: 1, revision: 0, accounts: [], bindings: {}, imports: {} });
const validRef = ref => ref === null || typeof ref === 'string' && ref.length > 0 &&
  Buffer.byteLength(ref, 'utf8') <= 4096 && !/[\u0000-\u001f\u007f]/u.test(ref);

function validateState(value) {
  requireThat(object(value) && [1, 2].includes(value.schemaVersion) && Number.isSafeInteger(value.revision) &&
    value.revision >= 0 && Array.isArray(value.accounts) && value.accounts.length <= ACCOUNT_LIMIT &&
    object(value.bindings) && object(value.imports) &&
    Object.keys(value.bindings).length <= 512 && Object.keys(value.imports).length <= 2048,
  'ACCOUNT_CATALOGUE_INVALID');
  const ids = new Set();
  for (const account of value.accounts) {
    requireThat(object(account) && UUID.test(account.id) && !ids.has(account.id) && validRef(account.providerRef),
      'ACCOUNT_CATALOGUE_INVALID');
    requireThat(accountText(account.name, 120) === account.name &&
      accountText(account.comment, 2000, { empty: true }) === account.comment, 'ACCOUNT_CATALOGUE_INVALID');
    ids.add(account.id);
  }
  // Only an explicit scope change upgrades the catalogue. An older writer
  // cannot safely erase an account used by future companies or replace its
  // selection with a stale list of bindings, so it must reject that version.
  if (value.schemaVersion === 2) {
    requireThat(object(value.scopes), 'ACCOUNT_CATALOGUE_INVALID');
    for (const [id, owners] of Object.entries(value.scopes)) {
      requireThat(ids.has(id) && object(owners), 'ACCOUNT_CATALOGUE_INVALID');
      for (const [owner, choice] of Object.entries(owners)) {
        requireThat(HASH.test(owner) && (choice === 'all' || Array.isArray(choice)
          && choice.every(key => HASH.test(key)) && new Set(choice).size === choice.length), 'ACCOUNT_CATALOGUE_INVALID');
      }
    }
  } else requireThat(value.scopes === undefined, 'ACCOUNT_CATALOGUE_INVALID');
  if (value.migratedClientProfiles !== undefined) {
    requireThat(Array.isArray(value.migratedClientProfiles)
      && new Set(value.migratedClientProfiles).size === value.migratedClientProfiles.length
      && value.migratedClientProfiles.every(profile => LEGACY_SKILL_ACCOUNT_PROFILES.includes(profile)),
    'ACCOUNT_CATALOGUE_INVALID');
  }
  if (value.storageProfiles !== undefined) {
    requireThat(object(value.storageProfiles) && Object.entries(value.storageProfiles)
      .every(([id, profile]) => ids.has(id) && NATIVE_SKILL_ACCOUNT_PROFILES.includes(profile)),
    'ACCOUNT_CATALOGUE_INVALID');
  }
  // Optional v1 provenance shares the SAME atomic catalogue file, but lives
  // outside account records. Older runtimes may spread an account record into
  // provider environment: a top-level receipt cannot leak through that older
  // projection, while their existing read/write path preserves unknown fields.
  // Receipt is never authority; every new invocation needs native owner consent.
  if(value.creations!==undefined){
    requireThat(object(value.creations)&&Object.keys(value.creations).length<=ACCOUNT_LIMIT,'ACCOUNT_CATALOGUE_INVALID');
    const requests=new Set();
    for(const [id,receipt] of Object.entries(value.creations)){
      requireThat(ids.has(id)&&object(receipt)&&Object.keys(receipt).sort().join(',')==='intentHash,requestId,scope'
        &&UUID.test(receipt.requestId)&&!requests.has(receipt.requestId)&&HASH.test(receipt.scope)&&HASH.test(receipt.intentHash),'ACCOUNT_CATALOGUE_INVALID');
      requests.add(receipt.requestId);
    }
  }
  // Owner-authorized extra company bindings share this SAME atomic catalogue.
  // Receipts remain outside account records and never enter provider env.
  if(value.bindingIntents!==undefined){
    requireThat(object(value.bindingIntents)&&Object.keys(value.bindingIntents).length<=512,'ACCOUNT_CATALOGUE_INVALID');
    for(const [request,receipt] of Object.entries(value.bindingIntents))requireThat(UUID.test(request)&&object(receipt)
      &&Object.keys(receipt).sort().join(',')==='accountId,originScope,scope'&&ids.has(receipt.accountId)
      &&HASH.test(receipt.originScope)&&HASH.test(receipt.scope),'ACCOUNT_CATALOGUE_INVALID');
  }
  for (const [scope, binding] of Object.entries(value.bindings)) {
    requireThat(HASH.test(scope) && object(binding) && Array.isArray(binding.accountIds) &&
      (binding.observedOwner === undefined || HASH.test(binding.observedOwner)) &&
      new Set(binding.accountIds).size === binding.accountIds.length &&
      binding.accountIds.every(id => ids.has(id)) && (binding.defaultAccountId === null ||
      binding.accountIds.includes(binding.defaultAccountId)), 'ACCOUNT_CATALOGUE_INVALID');
  }
  for (const [source, id] of Object.entries(value.imports)) {
    requireThat(HASH.test(source) && (id === null || ids.has(id)), 'ACCOUNT_CATALOGUE_INVALID');
  }
  requireThat(Buffer.byteLength(JSON.stringify(value)) <= MAX_BYTES, 'ACCOUNT_CATALOGUE_TOO_LARGE');
  return value;
}

/** Import the old catalogue as metadata only. Each UUID keeps its original
 * vault and company/member bindings. We cannot merge two distinct vaults by
 * label or pick one when independent catalogues selected different accounts.
 * A marker is written with the data, so a later unbind/remove cannot be undone
 * by an older client's retained copy. Old runtimes never see the shared file. */
function mergeClientCatalogue(state, source, profile) {
  if (source.scopes) {
    state.schemaVersion = 2;
    state.scopes = { ...state.scopes, ...source.scopes };
  }
  const ids = new Set(state.accounts.map(account => account.id));
  for (const account of source.accounts) {
    requireThat(!ids.has(account.id), 'ACCOUNT_ID_CONFLICT');
    state.accounts.push(account);
    if (profile !== 'base') (state.storageProfiles ??= {})[account.id] = profile;
  }
  for (const [key, incoming] of Object.entries(source.bindings)) {
    const current = state.bindings[key];
    if (!current?.accountIds.length) {
      state.bindings[key] = incoming;
      continue;
    }
    if (!incoming.accountIds.length) continue;
    if (implicitAccountId(current) !== implicitAccountId(incoming)) current.defaultAccountId = null;
    current.accountIds = [...new Set([...current.accountIds, ...incoming.accountIds])];
  }
  for (const [key, imported] of Object.entries(source.imports)) {
    if (!Object.hasOwn(state.imports, key)) state.imports[key] = imported;
  }
  // Invalidate any CAS revision taken against either pre-upgrade catalogue.
  state.revision = Math.max(state.revision, source.revision);
  (state.migratedClientProfiles ??= []).push(profile);
}

/** Parse the host selector before spawning a provider. Duplicate selectors are
 * errors, even when equal: an appended flag must never silently override one
 * embedded in an earlier approved command. Provider arguments stay in order. */
export function splitAccountArguments(args) {
  requireThat(Array.isArray(args) && args.every(v => typeof v === 'string'), 'ACCOUNT_ARGUMENTS_INVALID');
  let accountId = null;
  let guest = false;
  const providerArguments = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--local-account') {
      requireThat(!guest && accountId === null && UUID.test(args[i + 1] || ''), 'ACCOUNT_SELECTOR_INVALID');
      accountId = args[++i];
    } else if (args[i] === '--local-guest') {
      requireThat(!guest && accountId === null, 'ACCOUNT_SELECTOR_INVALID');
      guest = true;
    } else {
      requireThat(!/^--local-(?:account|guest)=/u.test(args[i]), 'ACCOUNT_SELECTOR_INVALID');
      providerArguments.push(args[i]);
    }
  }
  return { accountId, providerArguments, ...(guest ? { guest } : {}) };
}

/** All I/O uses the host's existing owner/ACL-checked primitives. A lock never
 * expires while its process is alive. Unknown ownership fails closed; callers
 * cannot turn an I/O or permission error into an empty catalogue. */
export function createAccountCatalogue({ directory, scope, io, boundMutationsOnly = false, clientCatalogues = [] }) {
  requireThat(path.isAbsolute(directory) && HASH.test(scope.catalogue), 'ACCOUNT_SCOPE_INVALID');
  const root = path.join(directory, 'skill-accounts');
  const file = path.join(root, `${scope.catalogue}.json`);
  const lock = path.join(root, `${scope.catalogue}.lock`);
  const read = async () => {
    try { await fs.lstat(file); }
    catch (error) { if (error.code === 'ENOENT') return emptyState(); throw error; }
    const value = await io.read(file, { maximumBytes: MAX_BYTES });
    return validateState(value);
  };
  const lockWasReleased = async () => {
    // Windows ACL validation opens the path after its lstat. Another writer
    // can release the lock in that interval, so the private worker reports an
    // ACL failure rather than Node's ENOENT. Only a fresh absence observation
    // permits another acquisition attempt: an existing/unverifiable path keeps
    // the original error. This probe grants no access and never removes a lock.
    try { await fs.lstat(lock); return false; }
    catch (error) { return error.code === 'ENOENT'; }
  };
  async function transaction(operation) {
    await io.ensureDirectory(root);
    // A live writer can be verifying provider cleanup or an initial import.
    // This bounds only the wait to acquire its lock, never the writer's lease.
    const token = crypto.randomUUID(), deadline = Date.now() + 30_000;
    let acquired = false;
    while (!acquired && Date.now() < deadline) {
      try {
        await fs.mkdir(lock, { mode: 0o700 });
        acquired = true;
        await io.ensureDirectory(lock);
        await io.write(path.join(lock, 'owner.json'), { pid: process.pid, token });
      } catch (error) {
        if (acquired) {
          // We created this directory, but its protected owner publication may
          // have failed. Remove only a still-empty directory; rmdir cannot
          // erase a published owner or another writer's state. Keeping a
          // nonempty/unverifiable lock is safer than guessing after I/O failure.
          try { await fs.rmdir(lock); } catch { /* Preserve uncertain state. */ }
          throw error;
        }
        if (error.code !== 'EEXIST') throw error;
        // Do not remove an ownerless/unknown lock: it may be between mkdir and
        // protected owner publication. Crash recovery is an explicit safe error.
        // Validation must never recreate a lock another writer just released.
        let owner;
        try {
          await io.checkDirectory(lock);
          owner = await io.read(path.join(lock, 'owner.json'), { maximumBytes: 1024 });
        } catch (error) {
          // Retry only lock acquisition, under the original deadline and before
          // the catalogue operation. Missing owner.json with a still-present
          // directory is not proof of release or permission to reclaim it.
          if (await lockWasReleased()) continue;
          throw error;
        }
        if (Number.isSafeInteger(owner.pid) && owner.pid > 0) {
          try { process.kill(owner.pid, 0); }
          catch (e) {
            if (e.code === 'ESRCH') {
              // Serialize reclaimers independently from ordinary writers. The
              // exact dead owner's directory is renamed before removal, so a
              // subsequent writer's new lock can never be deleted by recovery.
              const recovery = `${lock}.recovery`;
              try { await fs.mkdir(recovery, { mode: 0o700 }); }
              catch (busy) {
                if (busy.code !== 'EEXIST') throw busy;
                await new Promise(resolve => setTimeout(resolve, 25));
                continue;
              }
              try {
                // A competing normal release can remove the directory. Reading
                // owner.json then returns no owner and never manufactures a lock.
                const current = await io.read(path.join(lock, 'owner.json'), { maximumBytes: 1024 });
                if (current.token === owner.token && current.pid === owner.pid) {
                  const abandoned = `${lock}.${crypto.randomUUID()}.abandoned`;
                  await fs.rename(lock, abandoned);
                  await fs.unlink(path.join(abandoned, 'owner.json'));
                  await fs.rmdir(abandoned);
                }
              } finally { await fs.rmdir(recovery); }
              continue;
            }
            if (e.code !== 'EPERM') throw e;
          }
        }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    }
    requireThat(acquired, 'ACCOUNT_CATALOGUE_BUSY');
    try {
      const state = await read();
      const before = JSON.stringify(state);
      const result = await operation(state);
      if (JSON.stringify(state) !== before) {
        state.revision++;
        validateState(state);
        await io.write(file, state);
        requireThat(JSON.stringify(await read()) === JSON.stringify(state), 'ACCOUNT_CATALOGUE_READBACK_FAILED');
      }
      return result;
    } finally {
      const owner = await io.read(path.join(lock, 'owner.json'), { maximumBytes: 1024 });
      if (owner.token === token) {
        await fs.unlink(path.join(lock, 'owner.json'));
        await fs.rmdir(lock);
      }
    }
  }
  // Bindings keep legacy choices and company-specific defaults. A saved
  // per-user choice supersedes legacy rows, including memberships hidden at
  // edit time that may become active again. Never persist an expansion of
  // "all" during a read, import or unrelated edit in a new company.
  const storedBinding = state => state.bindings[scope.company] ?? { accountIds: [], defaultAccountId: null };
  const choiceFor = (state, id, owner = scope.owner) => state.scopes?.[id]?.[owner];
  const includesAccount = (state, id, key, owner = scope.owner) => {
    // An older server cannot attest the owner. In particular, a historic
    // default cannot bypass a later narrowing of that account's scope.
    if (!owner && state.scopes?.[id]) return false;
    const choice = choiceFor(state, id, owner);
    return choice === 'all' || (choice ? choice.includes(key) : Boolean(state.bindings[key]?.accountIds.includes(id)));
  };
  const binding = (state, owner = scope.owner) => {
    const saved = storedBinding(state);
    if (!state.scopes) return saved;
    const accountIds = state.accounts.filter(({ id }) => includesAccount(state, id, scope.company, owner)).map(({ id }) => id);
    return { accountIds, defaultAccountId: accountIds.includes(saved.defaultAccountId) ? saved.defaultAccountId : null };
  };
  const dropBinding = (row, id) => {
    row.accountIds = row.accountIds.filter(value => value !== id);
    if (row.defaultAccountId === id) row.defaultAccountId = null;
  };
  // Only the host can supply this directory, from the authenticated resolution
  // of the same skill. The caller selects company UUIDs, never membership keys.
  const scopeSnapshot = (state, id, companies) => {
    requireThat(scope.owner && !boundMutationsOnly, 'ACCOUNT_SCOPE_UNAVAILABLE');
    const account = find(state, id);
    const all = choiceFor(state, id) === 'all';
    return { id, name: account.name, revision: state.revision, mode: all ? 'all' : 'selected',
      companyIds: all ? [] : companies.filter(row => includesAccount(state, id, row.key)).map(row => row.companyId) };
  };
  const find = (state, id) => {
    const item = state.accounts.find(a => a.id === id);
    requireThat(item, 'ACCOUNT_NOT_FOUND'); return item;
  };
  // A managed account inventory must not create the directory or mark the
  // legacy import complete. An absent catalogue is a valid empty snapshot;
  // any ACL, I/O or format error in an existing one still propagates.
  const readExisting = async (parent = directory, nativeProfile = false) => {
    const accountRoot = path.join(parent, 'skill-accounts');
    const cataloguePath = path.join(accountRoot, `${scope.catalogue}.json`);
    try {
      // An absent exact catalogue needs no Windows ACL worker. Before
      // reading an existing native catalogue, verify its extra parent too.
      await fs.lstat(cataloguePath);
      if (nativeProfile) await io.checkDirectory(path.dirname(parent));
      await io.checkDirectory(parent);
      await io.checkDirectory(accountRoot);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    return validateState(await io.read(cataloguePath, { maximumBytes: MAX_BYTES }));
  };
  const importClientCatalogues = async state => {
    for (const { profile, directory: legacyDirectory } of clientCatalogues) {
      if (state.migratedClientProfiles?.includes(profile)) continue;
      const source = await readExisting(legacyDirectory, profile !== 'base');
      if (source) mergeClientCatalogue(state, source, profile);
    }
    return state;
  };
  const providerAccount = (state, account) => ({
    id: account.id, name: account.name, comment: account.comment, providerRef: account.providerRef,
    companyBinding: scope.company,
    // Internal routing only. The ordinary account list never includes the
    // locator, and only the signed protected browser consumes it.
    ...(clientCatalogues.length ? { storageProfile: state.storageProfiles?.[account.id] ?? 'base' } : {}),
  });
  return {
    /** Startup discovery must be genuinely read-only: list() creates/hardens a
     * directory and importOnce() can spawn a provider. Inspect only an already
     * validated catalogue and this exact company/member binding. An absent or
     * not-yet-imported catalogue says nothing about legacy login state. */
    async observe() {
      const existing = await readExisting();
      const state = await importClientCatalogues(existing ?? emptyState());
      if (!existing && !state.migratedClientProfiles?.length)
        return { state: 'not_checked', reason: 'catalogue_not_observed' };
      // A startup hint has company/member coordinates but no user ID. Use
      // the last authenticated observation only for this read-only summary.
      // select() and every mutation still require their own admitted owner.
      const observedOwner = scope.owner ?? storedBinding(state).observedOwner;
      if (!observedOwner && Object.keys(state.scopes ?? {}).length)
        return { state: 'not_checked', reason: 'scope_not_observed' };
      const current = binding(state, observedOwner);
      const count = current.accountIds.length;
      if (!count) {
        const observed = Object.hasOwn(state.bindings, scope.company)
          || Object.hasOwn(state.imports, hash([scope.importScope, 'completed']));
        return observed ? { state: 'account_required' } : { state: 'not_checked', reason: 'scope_not_observed' };
      }
      return { state: current.defaultAccountId || count === 1 ? 'account_saved' : 'selection_required',
        accountCount: count, selection: current.defaultAccountId ? 'default' : count === 1 ? 'single' : 'required' };
    },
    async list({ existingOnly = false, includeSelection = false, allowUnboundGuest = false } = {}) {
      if (!existingOnly) await io.ensureDirectory(root);
      const state = existingOnly ? await readExisting() ?? emptyState() : await read();
      const current = binding(state);
      // Project from the same protected revision as the account rows. This
      // describes local selection only and never inspects credentials or login.
      const accounts = state.accounts.map(({ id, name, comment }) => ({
        id, name, comment, bound: current.accountIds.includes(id), default: current.defaultAccountId === id,
        ...(scope.owner && { scope: choiceFor(state, id) === 'all' ? 'all' : 'selected' }),
      }));
      return {
        revision: state.revision,
        ...(includeSelection ? { accountSelection: describeAccountSelection(current, accounts.length, allowUnboundGuest) } : {}),
        accounts,
      };
    },
    async readScope({ id, companies }) {
      return scopeSnapshot(await read(), id, companies);
    },
    async setScope({ id, companies, mode, companyIds, expectedRevision }) {
      requireThat(scope.owner && !boundMutationsOnly, 'ACCOUNT_SCOPE_UNAVAILABLE');
      const selected = new Set(companyIds);
      const keys = companies.filter(row => selected.has(row.companyId)).map(row => row.key).sort();
      requireThat(mode === 'all' && !selected.size || mode === 'selected' && selected.size && keys.length === selected.size,
        'ACCOUNT_SCOPE_INVALID');
      const committed = await transaction(state => {
        requireThat(expectedRevision === state.revision, 'ACCOUNT_CATALOGUE_CONFLICT');
        find(state, id);
        state.schemaVersion = 2;
        state.scopes ??= {};
        (state.scopes[id] ??= {})[scope.owner] = mode === 'all' ? 'all' : keys;
        // Retain defaults for included memberships only. A later switch back
        // to all must not restore an excluded company's old default silently.
        for (const { key } of companies) {
          const row = state.bindings[key];
          if (!row) continue;
          row.observedOwner = scope.owner;
          if (mode === 'selected' && !keys.includes(key)) dropBinding(row, id);
        }
        // transaction() advances this isolated snapshot's revision only when
        // something changed, and verifies it on disk before releasing it.
        return state;
      });
      return scopeSnapshot(committed, id, companies);
    },
    async remove({ id, expectedRevision, confirmed, allCompanies = false, cleanup }) {
      requireThat(confirmed === true && typeof cleanup === 'function', 'ACCOUNT_REMOVAL_CONFIRMATION_REQUIRED');
      return transaction(async state => {
        requireThat(expectedRevision === state.revision, 'ACCOUNT_CATALOGUE_CONFLICT');
        const account = find(state, id);
        // A managed company chat sees only its bound entries. Enforce that
        // SAME scope inside the CAS transaction, not in a stale list/preflight.
        // Removing other companies' login still needs independent native ACL;
        // the model's ordinary --all-companies switch cannot supply it.
        if (boundMutationsOnly) {
          requireThat(binding(state).accountIds.includes(id), 'ACCOUNT_NOT_BOUND');
          requireThat(!allCompanies, 'ACCOUNT_USED_BY_OTHER_COMPANIES');
        }
        const bindingEntries = Object.entries(state.bindings).filter(([, binding]) => binding.accountIds.includes(id));
        const bindings = bindingEntries.map(([, binding]) => binding);
        // A local account can serve several companies. Never silently turn a
        // request made in one company into loss of every company's login.
        // Count explicit memberships once, even if a local default and a
        // selection describe the same binding. "All" has no finite row count.
        const choices = Object.values(state.scopes?.[id] ?? {});
        const explicitKeys = new Set(bindingEntries.map(([key]) => key));
        for (const choice of choices) if (Array.isArray(choice)) for (const key of choice) explicitKeys.add(key);
        requireThat(allCompanies === true || !choices.includes('all') && [...explicitKeys].every(key => key === scope.company),
          'ACCOUNT_USED_BY_OTHER_COMPANIES');
        await cleanup(providerAccount(state, account));
        // Cleanup must return a verified provider receipt BEFORE metadata is
        // committed. A failed/unknown cleanup retains the account for recovery.
        state.accounts = state.accounts.filter(item => item.id !== id);
        for (const binding of bindings) dropBinding(binding, id);
        delete state.scopes?.[id];
        delete state.creations?.[id];
        delete state.storageProfiles?.[id];
        for (const [request, receipt] of Object.entries(state.bindingIntents ?? {}))
          if (receipt.accountId === id) delete state.bindingIntents[request];
        // Retain opaque import tombstones so an old on-disk locator cannot
        // recreate the removed identity in another company's first discovery.
        for (const [source, imported] of Object.entries(state.imports)) if (imported === id) state.imports[source] = null;
        return { id, removed: true, localSessionRemoved: true, bindingsRemoved: explicitKeys.size };
      });
    },
    async change({ operation, id, name, comment, expectedRevision, creationRequestId = null, bindingRequestId = null, bindingOriginScope = null }) {
      requireThat(['create', 'update', 'bind', 'unbind', 'default'].includes(operation), 'ACCOUNT_OPERATION_INVALID');
      requireThat(['create', 'update'].includes(operation) || name === undefined && comment === undefined, 'ACCOUNT_ARGUMENTS_INVALID');
      requireThat(operation !== 'update' || name !== undefined || comment !== undefined, 'ACCOUNT_ARGUMENTS_INVALID');
      requireThat(Number.isSafeInteger(expectedRevision) && expectedRevision>=0, 'ACCOUNT_CATALOGUE_CONFLICT');
      requireThat(creationRequestId === null || operation === 'create' && UUID.test(creationRequestId), 'ACCOUNT_ARGUMENTS_INVALID');
      requireThat(bindingRequestId===null&&bindingOriginScope===null || operation==='bind'&&UUID.test(bindingRequestId)&&HASH.test(bindingOriginScope),'ACCOUNT_ARGUMENTS_INVALID');
      const bindingIntent=bindingRequestId===null?null:{accountId:id,originScope:bindingOriginScope,scope:scope.company};
      const creation = creationRequestId === null ? null : {requestId:creationRequestId,scope:scope.company,
        intentHash:hash([id,accountText(name,120),accountText(comment??'',2000,{empty:true})])};
      return transaction(state => {
        const current = binding(state), stored = storedBinding(state);
        // Without a verified owner a bind/unbind would only touch the old
        // fallback row and falsely report changing the active selection.
        if ((operation === 'bind' || operation === 'unbind') && state.scopes?.[id] && !scope.owner)
          throw new SkillAccountCommandError('ACCOUNT_SCOPE_UNAVAILABLE', 'scope');
        if (boundMutationsOnly && operation !== 'create')
          requireThat(operation !== 'bind' && current.accountIds.includes(id), 'ACCOUNT_NOT_BOUND');
        if(bindingIntent){
          find(state,id);
          requireThat(state.bindings[bindingOriginScope]?.accountIds.includes(id),'ACCOUNT_NOT_BOUND');
          const previous=state.bindingIntents?.[bindingRequestId];
          if(previous){
            requireThat(['accountId','originScope','scope'].every(key=>previous[key]===bindingIntent[key]),'ACCOUNT_ID_CONFLICT');
            requireThat(current.accountIds.includes(id),'ACCOUNT_NOT_BOUND');
            return {id,replayed:true};
          }
          // Already-bound metadata without this intent is not an owned retry.
          requireThat(!current.accountIds.includes(id),'ACCOUNT_ID_CONFLICT');
          requireThat(Object.keys(state.bindingIntents??{}).length<512,'ACCOUNT_LIMIT');
        }
        if (creation) requireThat(!Object.entries(state.creations??{}).some(([key,receipt]) => key!==id && receipt.requestId===creation.requestId), 'ACCOUNT_ID_CONFLICT');
        const previous = creation && state.accounts.find(account => account.id === id);
        if (previous) {
          // Idempotent read-back is allowed only for the SAME native intent
          // and still-bound company/member. It never rebinds, renames, imports
          // or resets a provider session, even if the owner later changed data.
          const receipt=state.creations?.[id];
          requireThat(previous.providerRef === null && receipt
            && ['requestId','scope','intentHash'].every(key => receipt[key] === creation[key]), 'ACCOUNT_ID_CONFLICT');
          requireThat(current.accountIds.includes(id), 'ACCOUNT_NOT_BOUND');
          return {id,replayed:true};
        }
        requireThat(Number.isSafeInteger(expectedRevision) && expectedRevision === state.revision, 'ACCOUNT_CATALOGUE_CONFLICT');
        if (operation === 'create') {
          requireThat(UUID.test(id) && !state.accounts.some(a => a.id === id), 'ACCOUNT_ID_CONFLICT');
          // A provider may retain new accounts beside legacy device entries
          // (email's TOML is one such store). Their canonical import source is
          // the host UUID: reserve it now, so a later company's initial probe
          // cannot duplicate or silently activate this already-known account.
          const source = hash([scope.catalogue, id]);
          requireThat(!Object.hasOwn(state.imports, source), 'ACCOUNT_ID_CONFLICT');
          state.accounts.push({ id, name: accountText(name, 120), comment: accountText(comment ?? '', 2000, { empty: true }), providerRef: null });
          if(creation){state.creations??={};state.creations[id]=creation;}
          state.imports[source] = id;
          const first = !current.accountIds.length;
          stored.accountIds.push(id);
          if (first) stored.defaultAccountId = id;
        } else {
          const item = find(state, id);
          if (operation === 'update') {
            if (name !== undefined) item.name = accountText(name, 120);
            if (comment !== undefined) item.comment = accountText(comment, 2000, { empty: true });
          } else if (operation === 'bind') {
            const choice = choiceFor(state, id);
            if (Array.isArray(choice) && !choice.includes(scope.company)) choice.push(scope.company);
            if (!choice && !stored.accountIds.includes(id)) stored.accountIds.push(id);
            if(bindingIntent){state.bindingIntents??={};state.bindingIntents[bindingRequestId]=bindingIntent;}
          } else if (operation === 'unbind') {
            const choice = choiceFor(state, id);
            // Excluding one company would introduce a third, implicit policy
            // or silently opt out of every future company. Require an exact
            // replacement instead, just like the editor.
            if (choice === 'all') throw new SkillAccountCommandError('ACCOUNT_SCOPE_ALL', 'scope');
            if (choice) state.scopes[id][scope.owner] = choice.filter(key => key !== scope.company);
            dropBinding(stored, id);
          } else if (operation === 'default') {
            requireThat(current.accountIds.includes(id), 'ACCOUNT_NOT_BOUND');
            if (!stored.accountIds.includes(id)) stored.accountIds.push(id);
            stored.defaultAccountId = id;
          } else throw new SkillAccountError('ACCOUNT_OPERATION_INVALID');
        }
        state.bindings[scope.company] = stored;
        return { id, ...(creation||bindingIntent?{replayed:false}:{}) };
      });
    },
    async select(id = null, { allowUnboundGuest = false, existingOnly = false } = {}) {
      // A restricted task may use existing account bindings without creating
      // account storage or running an import when the binding is missing.
      if (!existingOnly) await io.ensureDirectory(root);
      const state = existingOnly ? await readExisting() ?? emptyState() : await read(), current = binding(state);
      const selected = id || implicitAccountId(current);
      // An opted-in browser can run without a binding. An explicit account
      // selection or ambiguity among bound accounts still gets its usual error.
      if (allowUnboundGuest && !selected && current.accountIds.length === 0) return null;
      if (!selected) throw new SkillAccountSelectionError(current.accountIds.length
        ? "ACCOUNT_SELECTION_REQUIRED" : ACCOUNT_SETUP_REQUIRED);
      if (!current.accountIds.includes(selected)) throw new SkillAccountSelectionError("ACCOUNT_NOT_BOUND");
      const account = find(state, selected);
      // Internal native-intent receipts never enter provider environment or
      // ordinary account list output. Keep the original public account shape.
      return providerAccount(state, account);
    },
    async importOnce(discover) {
      return transaction(async state => {
        await importClientCatalogues(state);
        // LEGACY: skill-personal-accounts-v1 (Trelio docs/legacy-registry.json).
        // Store a durable empty result as well. Unbinding must not re-import an
        // old account on the next call, and a failed probe must not mark success.
        const marker = hash([scope.importScope, 'completed']);
        const current = storedBinding(state);
        if (state.scopes && scope.owner) current.observedOwner = scope.owner;
        if (Object.hasOwn(state.imports, marker)) return;
        const entries = await discover();
        requireThat(Array.isArray(entries) && entries.length <= ACCOUNT_LIMIT, 'ACCOUNT_IMPORT_INVALID');
        for (const entry of entries) {
          requireThat(object(entry) && typeof entry.sourceKey === 'string' && entry.sourceKey.length > 0 &&
            entry.sourceKey.length <= 1024 && validRef(entry.providerRef) && entry.providerRef !== null &&
            ['device', 'company'].includes(entry.scope), 'ACCOUNT_IMPORT_INVALID');
          const source = hash([entry.scope === 'device' ? scope.catalogue : scope.importScope, entry.sourceKey]);
          if (Object.hasOwn(state.imports, source) && state.imports[source] === null) continue;
          let id = state.imports[source];
          const newlyImported = !id;
          if (!id) {
            id = crypto.randomUUID();
            state.accounts.push({ id, name: accountText(entry.name, 120),
              comment: accountText(entry.comment ?? '', 2000, { empty: true }), providerRef: entry.providerRef });
            state.imports[source] = id;
          }
          // Legacy mail was device-wide and has no historical company binding.
          // Its first import adopts the current company; discovery elsewhere
          // must only offer the same account, never silently activate it there.
          if ((newlyImported || entry.scope === 'company') && !current.accountIds.includes(id)) current.accountIds.push(id);
        }
        state.bindings[scope.company] = current;
        // An implicit global account must not become a permanent default
        // just because this company performed its first provider import.
        if (current.accountIds.length === 1 && binding(state).accountIds.length === 1)
          current.defaultAccountId = current.accountIds[0];
        state.imports[marker] = null;
      });
    },
  };
}

/** Add a device-local observation beside native authority, never rewrite its
 * Markdown, hashes, retention keys or pinned Run snapshot. Only native-selected
 * structural hints in known authority containers may select catalogue reads;
 * task prose, provider output and arbitrary nested JSON are never traversed. */
const SKILL_HINT_READS = new Set(['get_agent_instructions', 'get_task', 'get_tasks', 'get_project_meta',
  'get_task_create_meta', 'get_workspace', 'fetch', 'prepare_agent_workspace_run', 'prepare_agent_workspace_read', 'open']);

export async function appendSkillConnectionHints(result, { origin, nativeTool, observe, signal, now = () => new Date() }) {
  if (!SKILL_HINT_READS.has(nativeTool) || !result || result.isError || typeof observe !== 'function') return result;
  const containers = ['effectiveInstructions', 'workingRules', 'effective', 'run', 'agentRun',
    'agentInstructionsSnapshot', 'agentInstructionsSnapshotJson', 'agentInstructions', 'settings',
    'context', 'snapshot', 'layers', 'delivery', 'layerManifest'];
  const scopes = [], seen = new Set();
  let visited = 0;
  function visit(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 8 || ++visited > 256) return;
    if (Array.isArray(value)) { for (const entry of value) visit(entry, depth + 1); return; }
    const hints = value.skillConnections;
    if (hints && UUID.test(hints.companyId) && UUID.test(hints.memberId)
      && Array.isArray(hints.skills) && hints.skills.length <= 128) {
      for (const skill of hints.skills) {
        if (!object(skill) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(skill.id)
          || !/^[a-z0-9][a-z0-9_-]{0,119}$/u.test(skill.slug)
          || skill.connectionId !== null && !UUID.test(skill.connectionId)) continue;
        const key = JSON.stringify([hints.companyId, hints.memberId, skill.id, skill.connectionId]);
        if (!seen.has(key) && scopes.length < 128) {
          seen.add(key); scopes.push({ ...skill, companyId: hints.companyId, memberId: hints.memberId });
        }
      }
    }
    for (const key of containers) visit(value[key], depth + 1);
  }
  visit(result.structuredContent);
  if (!scopes.length) return result;
  const rows = [];
  for (const scope of scopes) {
    signal?.throwIfAborted();
    let observation;
    try { observation = await observe({ origin, skillId: scope.id, companyId: scope.companyId,
      memberId: scope.memberId, connectionId: scope.connectionId }); }
    catch { observation = { state: 'not_checked', reason: 'catalogue_read_failed' }; } // I/O/ACL failures never prove logout or absence.
    signal?.throwIfAborted();
    const state = ['account_saved', 'selection_required', 'account_required'].includes(observation?.state)
      ? observation.state : 'not_checked';
    const reasonCode = ['catalogue_not_observed', 'scope_not_observed', 'catalogue_read_failed'].includes(observation?.reason)
      ? observation.reason : 'local_check_unavailable';
    const reason = state === 'not_checked' ? `, reason=${reasonCode}` : '';
    const details = ['default', 'single', 'required'].includes(observation?.selection)
      ? `, selection=${observation.selection}` : '';
    // Company/member coordinates disambiguate multi-company exact reads; no
    // account ID, name, comment, providerRef, credential or path is delivered.
    rows.push(`${scope.slug} (${scope.companyId}/${scope.memberId}): ${state}${details}${reason}`);
  }
  const prefix = `Device-local skill accounts observed ${now().toISOString()}. Authentication: not_checked.\n`
    + 'Saved accounts may still need login. Unperformed or failed checks never mean disconnected. Prefer a suitable saved account for an unspecified service; honor explicit service/account choices, defaults and published routing. Verify login before use; refresh after setup or account changes.\n';
  let count = rows.length, text;
  do {
    text = prefix + rows.slice(0, count).join('\n')
      + (count < rows.length ? `\n${rows.length - count} additional account states not listed; check the selected skill.` : '');
  } while (Buffer.byteLength(text) > 4096 && --count > 0);
  return { ...result, content: [...(result.content ?? []), { type: 'text', text }] };
}
