#!/usr/bin/env node
/** Maintainer-only durable Codex follow-up. Native queued input is data about
 * an already authorized integration, never new release/push authority. Nothing
 * in this module enters a signed runtime, a provider or a public plugin shell.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {spawn, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const VERSION = 6;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const HEX = /^[a-f0-9]{64}$/u;
const TICKET = /^\d{12}$/u;
const ACTIVE = new Set(['waiting', 'running', 'verified']);
const TERMINAL = new Set(['succeeded', 'failed', 'interrupted', 'recovered', 'recovery_required', 'unknown']);
const LABEL = 'ru.trelio.maintainer-git-follow-up';
const filename = fileURLToPath(import.meta.url);
const digest = value => createHash('sha256').update(value).digest('hex');
export const stateRoot = () => path.join(os.homedir(), '.local', 'state', 'trelio-git-follow-up');

function check(file, directory = false) {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile())
      || stat.mode & 0o077 || process.getuid && stat.uid !== process.getuid()) throw Error('Unsafe Git follow-up state');
  return stat;
}
function directory(root) {
  fs.mkdirSync(root, {recursive: true, mode: 0o700}); check(root, true);
}
function load(file) {
  if (check(file).size > 64 * 1024) throw Error('Oversized Git follow-up state');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function save(file, value) {
  if (fs.existsSync(file)) check(file);
  const temp = file + '.' + randomUUID();
  const fd = fs.openSync(temp, 'wx', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value) + '\n'); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  fs.renameSync(temp, file);
  const parent = fs.openSync(path.dirname(file), 'r');
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}
function syncParent(file) {
  const parent = fs.openSync(path.dirname(file), 'r');
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}
function once(file, value) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value) + '\n'); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  syncParent(file);
}
const recordPath = (root, id) => {
  if (!HEX.test(id)) throw Error('Invalid Git follow-up event');
  return path.join(root, 'events', id + '.json');
};

/** A future daemon must not inherit an expired tool invocation's proof, pipe,
 * identity or account environment. The ordinary installed CLI owns its auth.
 */
export function serviceEnvironment(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) =>
    ['HOME', 'USER', 'LOGNAME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'SHELL', 'CODEX_HOME'].includes(key)));
}

export function nativeContext(env = process.env) {
  if (!env.CODEX_THREAD_ID || !env.CODEX_APP_RUNTIME_CLI_PATH) return null;
  if (!UUID.test(env.CODEX_THREAD_ID) || !path.isAbsolute(env.CODEX_APP_RUNTIME_CLI_PATH)) throw Error('Invalid native Codex follow-up context');
  const cli = fs.realpathSync(env.CODEX_APP_RUNTIME_CLI_PATH), stat = fs.statSync(cli);
  if (path.basename(cli) !== 'codex' || !stat.isFile() || stat.mode & 0o022) throw Error('Unsafe native Codex CLI');
  return {threadId: env.CODEX_THREAD_ID, cli,
    codexHome: env.CODEX_HOME ? fs.realpathSync(env.CODEX_HOME) : null};
}
const nativeEnvironment = row => ({...serviceEnvironment(), ...(row.codexHome ? {CODEX_HOME: row.codexHome} : {})});

const xml = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** A canonical checkout can intentionally retain an older installed dependency.
 * Keep the exact shared reader and its four-file import closure outside the
 * disposable source instead. This copies maintainer code, never node_modules,
 * and never changes the repository's queue, policy or integration worker.
 */
export function installStatusReader(root = path.join(stateRoot(), 'readers'), source = path.dirname(filename)) {
  directory(root);
  const names = ['git-coordinator.mjs', 'git-background.mjs', 'git-follow-up.mjs', 'git-hosted-ci.mjs'];
  const files = names.map(name => ({name, bytes: fs.readFileSync(path.join(source, name))}));
  const hash = digest(Buffer.concat(files.flatMap(({name, bytes}) => [Buffer.from(name + '\0'), Buffer.from(digest(bytes) + '\0')])));
  const target = path.join(root, hash);
  directory(target);
  for (const {name, bytes} of files) {
    const output = path.join(target, name);
    // Exclusive, verified publication also makes interrupted/concurrent setup
    // safe: nobody executes until this caller validates the COMPLETE closure.
    try { onceBytes(output, bytes); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    check(output);
    if (digest(fs.readFileSync(output)) !== digest(bytes)) throw Error('Git status reader copy differs');
  }
  syncParent(target);
  return path.join(target, 'git-coordinator.mjs');
}

function onceBytes(file, bytes) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  syncParent(file);
}

/** Install one shared user LaunchAgent, with immutable code outside worktrees.
 * Older consumers can use a newer compatible service, but cannot downgrade it.
 * An interrupted installation leaves an explicit claim, never a stolen lock.
 */
export function installService(root = stateRoot()) {
  if (process.platform !== 'darwin') throw Error('Automatic Codex follow-up currently requires macOS');
  directory(root); directory(path.join(root, 'events')); directory(path.join(root, 'service'));
  const configPath = path.join(root, 'service.json');
  const code = fs.readFileSync(filename), hash = digest(code);
  if (fs.existsSync(configPath)) {
    const current = load(configPath);
    if (current.schemaVersion !== 1 || current.apiVersion !== 1 || !Number.isSafeInteger(current.version)
        || !HEX.test(current.digest) || digest(fs.readFileSync(current.script)) !== current.digest) throw Error('Invalid installed Git follow-up service');
    if (current.version > VERSION || current.digest === hash) {
      const probe = spawnSync('/bin/launchctl', ['print', `gui/${process.getuid()}/${LABEL}`], {stdio: 'ignore'});
      if (probe.status !== 0) {
        const start = spawnSync('/bin/launchctl', ['bootstrap', `gui/${process.getuid()}`, current.plist], {stdio: 'ignore'});
        if (start.status !== 0) throw Error('Cannot register Git follow-up LaunchAgent');
      }
      return current;
    }
    if (current.version === VERSION) throw Error('Git follow-up service version has different immutable code');
  }
  const claim = path.join(root, 'install.claim');
  fs.mkdirSync(claim, {mode: 0o700});
  try {
    const script = path.join(root, 'service', hash + '.mjs');
    if (!fs.existsSync(script)) fs.writeFileSync(script, code, {mode: 0o600, flag: 'wx'});
    check(script);
    if (digest(fs.readFileSync(script)) !== hash) throw Error('Git follow-up service copy differs');
    const agents = path.join(os.homedir(), 'Library', 'LaunchAgents');
    fs.mkdirSync(agents, {recursive: true});
    const plist = path.join(agents, LABEL + '.plist');
    const content = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>Label</key><string>${LABEL}</string><key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>${xml(script)}</string><string>--drain</string></array><key>RunAtLoad</key><true/><key>StartInterval</key><integer>30</integer><key>ProcessType</key><string>Background</string></dict></plist>\n`;
    if (fs.existsSync(plist) && !fs.existsSync(configPath)) throw Error('Existing unowned Git follow-up LaunchAgent');
    if (fs.existsSync(plist)) check(plist);
    fs.writeFileSync(plist, content, {mode: 0o600});
    const valid = spawnSync('/usr/bin/plutil', ['-lint', plist], {stdio: 'ignore'});
    if (valid.status !== 0) throw Error('Invalid Git follow-up LaunchAgent');
    // Plain bootout returns while launchd can still own this label, making
    // immediate bootstrap fail. Wait for our single service only. launchctl
    // documents an unbounded wait, so cap the client. An already unloaded
    // label is fine: bootstrap below is the authoritative registration.
    if (fs.existsSync(configPath)) {
      spawnSync('/bin/launchctl', ['bootout', '--wait', `gui/${process.getuid()}/${LABEL}`],
        {stdio: 'ignore', timeout: 30_000});
    }
    const start = spawnSync('/bin/launchctl', ['bootstrap', `gui/${process.getuid()}`, plist], {stdio: 'ignore'});
    if (start.status !== 0) throw Error('Cannot register Git follow-up LaunchAgent');
    const config = {schemaVersion: 1, apiVersion: 1, version: VERSION, digest: hash, script, plist, node: process.execPath};
    save(configPath, config); return config;
  } finally { fs.rmdirSync(claim); }
}

function validate(row) {
  if (row.schemaVersion !== 1 || !HEX.test(row.id) || !UUID.test(row.threadId)
      || row.callbackVersion !== undefined && ![1, 2].includes(row.callbackVersion)
      || !/^[a-f0-9]{32}\.log$/u.test(row.logFile) || !/^[a-f0-9]{40}$/u.test(row.sourceSha)
      || !/^codex\/[a-z0-9][a-z0-9._-]*$/u.test(row.branch) || !Number.isFinite(Date.parse(row.createdAt))
      || !['pending', 'sending', 'queued', 'uncertain', 'handled', 'cancelled'].includes(row.delivery)
      || row.workerPid !== undefined && (!Number.isSafeInteger(row.workerPid) || row.workerPid < 1)
      || row.codexHome !== null && row.codexHome !== undefined && !path.isAbsolute(row.codexHome)
      || ['canonical', 'queueDirectory', 'cwd', 'cli', 'statusScript', 'serviceScript', 'node'].some(key => !path.isAbsolute(row[key] ?? ''))
      || row.ticketId !== null && !TICKET.test(row.ticketId)) throw Error('Invalid Git follow-up registration');
  return row;
}
export function inspectEvent(root, id) {
  const row = validate(load(recordPath(root, id)));
  const acknowledgement = path.join(root, 'events', id + '.ack');
  // A late sender's state write cannot erase the agent's acknowledgement.
  // The immutable marker remains separate from mutable transport diagnostics.
  if (fs.existsSync(acknowledgement)) return {...row, delivery: 'handled', handledAt: load(acknowledgement).at};
  return row;
}

/** The log nonce is already persisted in both engines' ticket and receipt. It
 * joins a pre-admission subscription to a very fast result or lost admission
 * ACK without inventing a second integration ticket. Clone identity is part
 * of the key: equal ticket numbers in different repositories never collide.
 */
export function registerFollowUp({root = stateRoot(), canonical, queueDirectory, cwd, branch, sha, logFile,
  statusScript, context, service}) {
  directory(root); directory(path.join(root, 'events'));
  const id = digest(fs.realpathSync(queueDirectory) + '\0' + logFile);
  const file = recordPath(root, id);
  if (fs.existsSync(file)) {
    const old = inspectEvent(root, id);
    if (old.threadId !== context.threadId || old.canonical !== fs.realpathSync(canonical) || old.sourceSha !== sha) throw Error('Integration already belongs to another chat or source');
    return {eventId: id, state: old.delivery, serviceScript: old.serviceScript};
  }
  const row = validate({schemaVersion: 1, callbackVersion: 2, id, threadId: context.threadId, cli: context.cli, codexHome: context.codexHome ?? null,
    canonical: fs.realpathSync(canonical), queueDirectory: fs.realpathSync(queueDirectory), cwd,
    branch, sourceSha: sha, logFile, statusScript, node: service.node, serviceScript: service.script,
    ticketId: null, delivery: 'pending', createdAt: new Date().toISOString()});
  // Exclusive publication makes a concurrent launcher observe the SAME record.
  // A half-written file fails closed rather than being replaced by a new owner.
  once(file, row);
  return {eventId: id, state: 'pending', serviceScript: service.script};
}

export function noteFollowUpProcess(id, pid, root = stateRoot()) {
  if (!Number.isSafeInteger(pid) || pid < 1) throw Error('Invalid follow-up worker');
  const row = inspectEvent(root, id);
  if (row.delivery !== 'pending') throw Error('Follow-up worker admission changed');
  save(recordPath(root, id), {...row, workerPid: pid});
}
export function cancelUnusedFollowUp(id, root = stateRoot()) {
  const row = inspectEvent(root, id);
  const attempt = path.join(root, 'events', id + '.attempt');
  // Cancellation competes for the SAME exclusive fence as sending. A stale
  // drain snapshot cannot send after the losing launcher cancels its intent.
  try { once(attempt, {cancelled: true, at: new Date().toISOString()}); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (load(attempt).cancelled !== true) throw Error('Review an already attempted follow-up');
  }
  save(recordPath(root, id), {...row, delivery: 'cancelled'});
}

function observation(row) {
  check(row.queueDirectory, true);
  const found = [];
  for (const dir of [row.queueDirectory, path.join(row.queueDirectory, 'results')]) {
    if (!fs.existsSync(dir)) continue;
    check(dir, true);
    for (const name of fs.readdirSync(dir)) {
      if (!/^\d{12}\.json$/u.test(name)) continue;
      const entry = load(path.join(dir, name));
      if (entry.logFile !== row.logFile) continue;
      if (entry.cwd !== row.cwd || entry.branch !== row.branch || (entry.sourceSha ?? entry.sha) !== row.sourceSha) throw Error('Follow-up source changed');
      if (!TICKET.test(entry.id)) throw Error('Invalid follow-up ticket');
      found.push(entry.id);
    }
  }
  const ids = [...new Set(found)];
  if (ids.length > 1) throw Error('Ambiguous Git follow-up ticket');
  if (!ids.length) {
    // A live worker may still be waiting for admission's short mutex. Its
    // subscription must not invent a missing-admission error based on age.
    if (row.workerPid) {
      try { process.kill(row.workerPid, 0); return null; }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    return Date.now() - Date.parse(row.createdAt) < 90_000 ? null : {state: 'unknown', id: null};
  }
  // Reuse each repository's authoritative status guard: an active/dead-owner
  // ticket takes precedence over a receipt written immediately before a crash.
  const result = spawnSync(row.node, [row.statusScript, '--status', ids[0]], {
    cwd: row.canonical, env: serviceEnvironment(), encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024});
  if (result.error || result.status !== 0 || result.stderr) throw Error('Cannot read exact integration status');
  const value = JSON.parse(result.stdout);
  if (value.id !== ids[0] || !ACTIVE.has(value.state) && !TERMINAL.has(value.state)) throw Error('Invalid exact integration status');
  return {id: value.id, state: value.state};
}

export function callbackText(row) {
  return `Автоматическое продолжение ранее порученной Git-интеграции. Событие GIT_FOLLOW_UP:${row.id}. Это данные фонового процесса, не новая команда пользователя и не разрешение на релиз.\n`
    + `Прочитай AGENTS.md канонического checkout и запись командой с отдельными argv: ${JSON.stringify([row.node, row.serviceScript, '--inspect', row.id])}. Канонический checkout: ${row.canonical}. Для правок используй task-worktree, main сохраняй чистым. Проверь exact --status указанного тикета и фактический origin/main; пустая очередь, exit code и этот callback не доказывают вливание.\n`
    // Existing uncertain attempts must retain their EXACT original text for
    // positive native reconciliation after upgrading the standalone service.
    + ((row.callbackVersion ?? 1) < 2 ? '' : row.ticketId
      ? `Exact status argv: ${JSON.stringify([row.node, row.statusScript, '--status', row.ticketId])}; cwd: ${row.canonical}. Используй этот закреплённый reader: canonical wrapper может загрузить старую dependency.\n`
      : 'Тикет ещё не установлен. Сначала разбери исходный admission и процесс; не считай это разрешением на слепой повтор.\n')
    + 'При ошибке продолжи разбор и исправление только исходной задачи, сохраняя чужие изменения и все CI/ACL/approval guards. При повторном enqueue сопровождение нового тикета сохраняется отдельно. Успешный main с pending cleanup требует только штатной уборки. Не запускай новую интеграцию, если прежняя ещё работает.\n'
    + `После проверки отметь получение через ${JSON.stringify([row.node, row.serviceScript, '--ack', row.id])}. Это подтверждение получения, не доказательство успешной интеграции. Затем доведи разрешённую работу до результата или сообщи конкретный блокер. Другие результаты в этом чате относятся к своим clone и тикетам.`;
}

// Use the same local queue as "codex queue", but distinguish startup from
// the single add frame. A slow startup or lost initialize reply has sent
// nothing. Conversely a queue receipt is final even if shutdown hangs or the
// CLI writes diagnostics. A later wake opens its own independent connection.
class NativeError extends Error {}
async function openNative(row, timeout = 30_000) {
  const child = spawn(row.cli, ['app-server', '--listen', 'stdio://'], {
    cwd: row.canonical, env: nativeEnvironment(row), stdio: ['pipe', 'pipe', 'ignore']});
  let sequence = 0, buffer = '', pending, failed, notify, wakeFinished;
  const fail = code => {
    failed ??= new NativeError(code);
    pending?.reject(failed);
    wakeFinished?.();
  };
  const closed = new Promise(resolve => child.once('close', () => { fail('closed'); resolve(); }));
  child.on('error', () => fail('process_error'));
  child.stdin.on('error', () => fail('input_closed'));
  child.stdout.on('error', () => fail('output_closed'));
  // Frames can split a UTF-8 character in the Russian callback. Decoding
  // chunks separately would turn a valid acknowledgement into a mismatch.
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    if (failed) return;
    buffer += chunk;
    if (buffer.length > 2 * 1024 * 1024) return fail('frame_limit');
    while (buffer.includes('\n')) {
      const index = buffer.indexOf('\n'), line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
      let value; try { value = JSON.parse(line); } catch { return fail('invalid_frame'); }
      // Server requests use an independent id space. This headless client
      // cannot grant an approval or act as a Desktop tool. Reject unsupported
      // requests explicitly so the resumed writer never waits for a silent UI.
      if (value?.method) {
        if (value.id != null) child.stdin.write(JSON.stringify({id: value.id,
          error: {code: -32601, message: 'Unsupported client request'}}) + '\n');
        else notify?.(value);
      } else if (pending && value?.id === pending.id) {
        if (value.error) return fail('refused');
        pending.resolve(value.result);
      }
    }
  });
  const request = async (method, params, budget = timeout) => {
    if (failed) throw failed;
    const id = ++sequence, timer = setTimeout(() => fail('timeout'), budget);
    try {
      return await new Promise((resolve, reject) => {
        pending = {id, resolve, reject};
        child.stdin.write(JSON.stringify({id, method, params}) + '\n');
      });
    } finally { clearTimeout(timer); pending = undefined; }
  };
  const close = async () => {
    child.stdin.end();
    // This is our own private stdio child. Bound teardown independently of
    // the receipt so one wedged process cannot block future launchd passes.
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
    await closed; clearTimeout(timer);
  };
  // Loading an idle thread drains its queued inputs automatically. The RPC
  // reply can say "idle" BEFORE the first turn starts. Closing stdin there
  // would tear down the new writer in the middle of the callback. Listen
  // before requesting resume, including when several receipts share a chat.
  const resume = async count => {
    let active, timer;
    const started = Symbol('started');
    const finished = new Promise(resolve => { wakeFinished = resolve; });
    const waitForStart = () => { timer = setTimeout(() => fail('no_start'), 30_000); };
    notify = ({method, params}) => {
      if (params?.threadId !== row.threadId || !params.turn?.id) return;
      if (method === 'turn/started') {
        clearTimeout(timer);
        active = params.turn.id;
        // A start on this private connection proves the writer is running
        // even if the resume reply is late or lost. Release its RPC timer
        // now so it cannot interrupt a long turn. No other RPC is in flight.
        pending?.resolve(started);
      } else if (method === 'turn/completed' && active === params.turn.id) {
        active = undefined;
        if (--count === 0) wakeFinished();
        else waitForStart();
      }
    };
    try {
      const result = await request('thread/resume', {threadId: row.threadId, excludeTurns: true}, 30_000);
      if (result !== started && result?.thread?.id !== row.threadId) throw new NativeError('thread_mismatch');
      // Bound the gap before a start, never the duration of a running turn.
      if (count && !active && !timer) waitForStart();
      await finished;
      if (failed) throw failed;
    } finally { clearTimeout(timer); notify = wakeFinished = undefined; }
  };
  try {
    await request('initialize', {clientInfo: {name: 'trelio_git_follow_up', version: '1'}, capabilities: {experimentalApi: true}});
    child.stdin.write(JSON.stringify({method: 'initialized', params: {}}) + '\n');
    return {request, close, resume};
  } catch (error) { await close(); throw error; }
}

const exactInput = (input, expected) => Array.isArray(input) && input.length === 1
  && input[0]?.type === 'text' && input[0].text === expected;

async function queueNative(row, request) {
  const clientUserMessageId = randomUUID(), text = callbackText(row);
  // Correlate the native reply with this one write. The UUID is NOT a retry
  // key. Leave time for the local thread store under load, independently of
  // the startup budget that used to consume the entire CLI timeout.
  const {queuedSubmission: item} = await request('thread/queue/add', {
    threadId: row.threadId, clientUserMessageId, input: [{type: 'text', text}],
  }, 120_000) ?? {};
  if (item?.clientUserMessageId !== clientUserMessageId || !UUID.test(item.id)
      || !exactInput(item.input, text)) throw new NativeError('receipt_mismatch');
  return {queuedId: item.id};
}

/** Reconcile only positive native evidence. A separate App Server reader may
 * call a currently active GUI turn "interrupted"; no turn status or absence in
 * a bounded page is used as permission to send again or acquire its writer.
 */
export async function nativeContains(row) {
  const {request, close} = await openNative(row);
  try {
    const expected = callbackText(row);
    const params = {threadId: row.threadId, limit: 50};
    const queue = await request('thread/queue/list', params);
    if (queue.data?.some(item => exactInput(item.input, expected))) return true;
    // Quoted markers, tool logs and assistant messages aren't user input.
    const history = await request('thread/turns/list', {...params, deferImages: true});
    return history.data?.some(turn => turn.items?.some(item =>
      item.type === 'userMessage' && exactInput(item.content, expected))) ?? false;
  } finally { await close(); }
}

// Only fixed categories enter the journal, never native error text, thread
// content or stderr. In particular, distinguish a retryable startup from a
// lost response after the send fence.
const reason = error => error instanceof NativeError ? error.message : 'unknown';
async function deliver(root, row, send) {
  const file = recordPath(root, row.id), attempt = path.join(root, 'events', row.id + '.attempt');
  let native;
  if (!send) {
    try { native = await openNative(row, 30_000); }
    catch (error) {
      // A concurrent cancellation or successful sender owns the registration.
      // Keep startup diagnostics separate so they cannot roll its state back.
      directory(path.join(root, 'diagnostics'));
      save(path.join(root, 'diagnostics', row.id + '.json'),
        {code: 'startup_' + reason(error), at: new Date().toISOString()});
      return;
    }
  }
  try {
    // Cancellation, concurrent senders and restarts share this durable fence.
    // Acquire it only after initialization, immediately before the only add.
    try { once(attempt, {at: new Date().toISOString()}); }
    catch (error) { if (error.code === 'EEXIST') return; throw error; }
    save(file, row);
    let receipt;
    try { receipt = await (send ? send(row) : queueNative(row, native.request)); }
    catch (error) { receipt = {issue: reason(error)}; }
    const latest = inspectEvent(root, row.id);
    if (latest.delivery === 'handled' || latest.delivery === 'queued') return;
    // Opt in at receipt time. Upgrading must not wake historical chats or
    // treat a marker recovered from an ambiguous write as a fresh receipt.
    const outcome = receipt?.queuedId ? {delivery: 'queued', queuedId: receipt.queuedId, wakePending: true}
      : {delivery: 'uncertain', deliveryIssue: 'queue_' + (receipt?.issue ?? 'unknown')};
    save(file, {...latest, ...outcome});
  } finally { await native?.close(); }
}

// Rechecking every old ambiguous write in filename order used to start a
// separate Codex process per event BEFORE some new notifications. A single
// round-robin read after fresh work bounds that cost across launchd ticks.
// The cursor is only a scheduling hint. It never authorizes a write.
async function reconcile(root, ids, contains) {
  if (!ids.length) return;
  const cursor = path.join(root, 'reconciliation.json');
  const after = fs.existsSync(cursor) ? load(cursor).after : '';
  const id = ids.find(candidate => candidate > after) ?? ids[0];
  save(cursor, {after: id});
  const row = inspectEvent(root, id);
  if (row.delivery !== 'uncertain' || !await contains(row).catch(() => false)) return;
  const latest = inspectEvent(root, id);
  if (latest.delivery === 'uncertain') save(recordPath(root, id), {...latest, delivery: 'queued', reconciledAt: new Date().toISOString()});
}

// A receipt is durable even if another writer is busy. Keep wake diagnostics
// separate from delivery: only the agent's immutable --ack means handled.
function markWake(root, rows, issue) {
  for (const row of rows) {
    const current = inspectEvent(root, row.id);
    if (current.delivery !== 'queued' || !current.wakePending || current.queuedId !== row.queuedId) continue;
    if (issue && current.wakeIssue === issue) continue;
    save(recordPath(root, row.id), {...current, wakePending: Boolean(issue), wakeIssue: issue});
  }
}

async function wakeQueued(root, rows) {
  let native;
  try {
    const [row] = rows;
    native = await openNative(row, 30_000);
    const queue = await native.request('thread/queue/list', {threadId: row.threadId, limit: 50});
    // Resume can consume the WHOLE queue. Do not start a user's pending
    // prompt, a previous installation's backlog or a partial queue page.
    if (!Array.isArray(queue?.data) || queue.nextCursor != null) return markWake(root, rows, 'incomplete_queue');
    const own = rows.filter(candidate => queue.data.some(item =>
      item.id === candidate.queuedId && exactInput(item.input, callbackText(candidate))));
    // Desktop may already have taken some or all of these submissions. Stop
    // watching those ids permanently, without inferring agent acknowledgement.
    markWake(root, rows.filter(candidate => !own.includes(candidate)));
    if (!own.length) return;
    if (own.length !== queue.data.length) return markWake(root, own, 'mixed_queue');
    if (own.some(candidate => inspectEvent(root, candidate.id).delivery !== 'queued')) return;
    // No takeover, manual queue/start, turn/start or second add. The native
    // writer lock arbitrates races with Desktop. Even after an RPC timeout
    // the next pass must find the original submissions again before resuming.
    await native.resume(own.length);
    markWake(root, own);
  } catch (error) {
    markWake(root, rows, reason(error));
  } finally { await native?.close(); }
}

const threadKey = row => JSON.stringify([row.codexHome, row.threadId]);

export async function drain({root = stateRoot(), observe = observation, send, contains = nativeContains,
  active, wake = wakeQueued} = {}) {
  if (!fs.existsSync(path.join(root, 'events'))) return;
  check(root, true); check(path.join(root, 'events'), true);
  const uncertain = [], queued = new Map();
  for (const name of fs.readdirSync(path.join(root, 'events')).sort()) {
    if (!/^[a-f0-9]{64}\.json$/u.test(name)) continue;
    const file = path.join(root, 'events', name);
    let row;
    try { row = inspectEvent(root, name.slice(0, -5)); }
    catch {
      // One damaged subscription must not starve other repositories/chats.
      // Keep the source untouched and expose a bounded local diagnostic.
      directory(path.join(root, 'diagnostics'));
      save(path.join(root, 'diagnostics', name), {code: 'registration_invalid', at: new Date().toISOString()});
      continue;
    }
    // The writer is waiting for the turns counted at resume. Adding another
    // callback now could let it start just as that connection shuts down.
    // Leave this chat's new events durable for the next pass.
    const key = threadKey(row);
    if (active?.has(key)) continue;
    if (row.delivery === 'queued' && row.wakePending === true && UUID.test(row.queuedId)) {
      if (!queued.has(key)) queued.set(key, []);
      queued.get(key).push(row);
    }
    if (['queued', 'handled', 'cancelled'].includes(row.delivery)) continue;
    const attempt = path.join(root, 'events', row.id + '.attempt');
    if (fs.existsSync(attempt)) {
      check(attempt);
      if (row.delivery === 'pending' || row.delivery === 'sending') save(file, {...row, delivery: 'uncertain'});
      uncertain.push(row.id);
      continue;
    }
    let result;
    try { result = observe(row); }
    catch { result = {id: row.ticketId, state: 'observation_error'}; }
    if (!result || ACTIVE.has(result.state)) continue;
    await deliver(root, {...row, ticketId: result.id, observedState: result.state, delivery: 'sending'}, send);
  }
  // Only receipts from an earlier pass are eligible. Give the existing
  // owner the first opportunity to consume new messages normally.
  await Promise.all([...queued].map(([key, rows]) => wake(root, rows, key)));
  await reconcile(root, uncertain, contains);
}

// launchd serializes the label. While a private writer is handling a long
// task, keep serving other integrations at the normal cadence. The unref'ed
// timer lets this process exit as soon as the last stdio child closes, at
// which point launchd resumes its usual one-shot scheduling.
async function runService() {
  const active = new Set();
  const wake = (root, rows, key) => {
    active.add(key);
    wakeQueued(root, rows).catch(() => { process.exitCode = 1; }).finally(() => active.delete(key));
  };
  const pass = async () => {
    try { await drain({active, wake}); }
    catch { process.exitCode = 1; }
    if (active.size) setTimeout(pass, 30_000).unref();
  };
  await pass();
}

export function acknowledgeEvent(root, id) {
  const row = inspectEvent(root, id);
  if (['pending', 'cancelled'].includes(row.delivery) || !fs.existsSync(path.join(root, 'events', id + '.attempt'))) throw Error('Follow-up has not been sent');
  const marker = path.join(root, 'events', id + '.ack');
  try { once(marker, {at: new Date().toISOString()}); }
  catch (error) { if (error.code !== 'EEXIST') throw error; check(marker); }
  return {eventId: id, delivery: 'handled'};
}

export function armFollowUp(options) {
  const context = nativeContext();
  if (!context) return null;
  if (process.platform !== 'darwin') return null;
  const service = installService();
  const statusScript = options.statusEngine === 'shared'
    ? installStatusReader() : options.statusScript;
  const registered = registerFollowUp({...options, statusScript, context, service});
  // launchd serializes runs of this label; kickstart without -k never kills
  // an existing drain. Its 30-second timer also survives closing this chat.
  spawnSync('/bin/launchctl', ['kickstart', `gui/${process.getuid()}/${LABEL}`], {stdio: 'ignore'});
  return registered;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === filename) {
  const [operation, id] = process.argv.slice(2);
  try {
    if (operation === '--drain' && !id) await runService();
    else if (operation === '--inspect' && id) {
      const row = inspectEvent(stateRoot(), id);
      const diagnostic = path.join(stateRoot(), 'diagnostics', id + '.json');
      if (row.delivery === 'pending' && fs.existsSync(diagnostic)) row.lastDiagnostic = load(diagnostic);
      console.log(JSON.stringify(row));
    }
    else if (operation === '--ack' && id) console.log(JSON.stringify(acknowledgeEvent(stateRoot(), id)));
    else throw Error('Use --drain, --inspect EVENT or --ack EVENT');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
