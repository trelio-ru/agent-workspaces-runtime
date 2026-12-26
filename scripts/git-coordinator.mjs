#!/usr/bin/env node
/** Maintainer infrastructure, deliberately outside host-runtime and plugin payloads.
 * One implementation is consumed as an exact Git-pinned development dependency.
 * Integration owns the main FIFO. Repositories with a tag-only transport can
 * reserve an integrated release source while other worktrees advance main.
 * Remote fast-forward and immutable tag checks still fence other clones.
 */
import {spawn, spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {acknowledgeAdmission, attachChatFollowUp, finishIntegratedWorktree, integrationLaunchResult, launchBackground, waitForIntegration} from './git-background.mjs';

const SHA = /^[a-f0-9]{40}$/u;
const ID = /^\d{12}$/u;
const TASK_BRANCH = /^codex\/[a-z0-9][a-z0-9._-]*$/u;
const RELEASE_TAG = /^(?:v|skill-[a-z0-9-]+-v|codex-hooks-source-v)\d+\.\d+\.\d+$/u;
const startHost = os.hostname();
const localName = process.platform === 'darwin'
  ? spawnSync('/usr/sbin/scutil', ['--get', 'LocalHostName'], {encoding: 'utf8', timeout: 30_000}) : null;
const stableHost = localName?.status === 0 && !localName.stderr
  && /^[A-Za-z0-9-]+\n?$/u.test(localName.stdout) ? localName.stdout.replace(/\n$/u, '') + '.local' : null;
const local = entry => entry.host === startHost || stableHost && entry.stableHost === stableHost;

export function read(command, args, cwd) {
  const result = spawnSync(command, args, {cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 120_000});
  if (result.error || result.status !== 0 || result.stderr) throw Error(`Incomplete ${command} metadata: ${args[0]}`);
  // Remove only Git/CLI's terminator: whitespace can belong to a legal path.
  return result.stdout.replace(/\n$/u, '');
}
const git = (cwd, ...args) => read('git', args, cwd);
const common = cwd => fs.realpathSync(path.resolve(cwd, git(cwd, 'rev-parse', '--git-common-dir')));
const root = cwd => path.join(common(cwd), 'trelio-git-coordination');

function privatePath(filename, directory = false) {
  const stat = fs.lstatSync(filename);
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile())
    || stat.mode & 0o077 || process.getuid && stat.uid !== process.getuid()) throw Error('Unsafe coordination state');
}
function save(filename, value) {
  if (fs.existsSync(filename)) privatePath(filename);
  const temp = `${filename}.${randomUUID()}`;
  fs.writeFileSync(temp, JSON.stringify(value) + '\n', {mode: 0o600, flag: 'wx'});
  fs.renameSync(temp, filename);
}
function inventory() {
  const result = spawnSync('ps', ['-axo', 'pid=,ppid=,pgid=,stat='], {encoding: 'utf8'});
  if (result.error || result.status !== 0 || result.stderr) throw Error('Incomplete process inventory');
  return result.stdout.replace(/\n$/u, '').split('\n').map(line => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s*$/u.exec(line);
    if (!match) throw Error('Incomplete process inventory');
    return {pid: +match[1], ppid: +match[2], pgid: +match[3], live: !match[4].startsWith('Z')};
  }).filter(row => row.pid !== result.pid);
}

function descendant(pid, owner, rows = inventory()) {
  const parents = new Map(rows.map(row => [row.pid, row.ppid])), seen = new Set();
  while (pid > 0 && !seen.has(pid)) {
    if (pid === owner) return true;
    seen.add(pid); pid = parents.get(pid) ?? 0;
  }
  return false;
}
export function policy(cwd) {
  const value = JSON.parse(fs.readFileSync(path.join(cwd, 'git-coordination.json'), 'utf8'));
  if (value.schemaVersion !== 1 || !/^[\w.-]+\/[\w.-]+$/u.test(value.repository ?? '')
    || !/^[\w.-]+$/u.test(value.mainMutex ?? '') || typeof value.canonicalKey !== 'string'
    || !Array.isArray(value.verify) || !value.verify.length || value.verify.some(item => typeof item !== 'string')
    || (value.verifyLocal !== undefined && (!Array.isArray(value.verifyLocal) || !value.verifyLocal.length
      || value.verifyLocal.some(item => typeof item !== 'string')))
    || (value.remoteBranchCleanup !== undefined && typeof value.remoteBranchCleanup !== 'boolean')
    || (value.releaseTagOnly !== undefined && typeof value.releaseTagOnly !== 'boolean')
    || !Array.isArray(value.transport) || !value.transport.length || value.transport.some(item => typeof item !== 'string')) {
    throw Error('Invalid repository coordination policy');
  }
  return value;
}
function ticketFile(cwd, id, {deferredRelease, tagOnly} = {}) {
  const suffix = tagOnly ? '.tag' : deferredRelease ? '.release' : '';
  return path.join(root(cwd), id + suffix + '.json');
}

function releaseFile(cwd, tag) {
  if (!RELEASE_TAG.test(tag)) throw Error('Invalid immutable release tag');
  return path.join(root(cwd), 'releases', tag + '.json');
}

export function readPinnedRelease(cwd, tag) {
  const filename = releaseFile(cwd, tag);
  if (!fs.existsSync(path.dirname(filename))) return null;
  privatePath(path.dirname(filename), true);
  if (!fs.existsSync(filename)) return null;
  privatePath(filename);
  const release = JSON.parse(fs.readFileSync(filename, 'utf8'));
  if (release.tag !== tag || !SHA.test(release.sha) || !SHA.test(release.baseSha)
    || (release.dispatchRequested !== undefined && release.dispatchRequested !== true)
    || (release.runId !== undefined && (!Number.isSafeInteger(release.runId) || release.runId < 1))) {
    throw Error('Invalid pinned release state');
  }
  return release;
}

export function recordReleaseCi(cwd, tag, change) {
  // The verifier runs as a child of the tag ticket. Persist the dispatch marker
  // before making the request and record the selected run as soon as it appears.
  // A new local worker can then observe the same hosted run after interruption.
  const ticket = queue(cwd).find(row => row.tagOnly && row.tag === tag);
  const release = readPinnedRelease(cwd, tag);
  if (!ticket || !release || ticket.sha !== release.sha || ticket.state !== 'running'
    || ticket.cwd !== fs.realpathSync(cwd) || !local(ticket) || !descendant(process.pid, ticket.pid)) {
    throw Error('Recording CI requires the live pinned release owner');
  }
  if (change.dispatchRequested === true && !release.dispatchRequested && !release.runId) {
    release.dispatchRequested = true;
  } else if (Number.isSafeInteger(change.runId) && change.runId > 0 && !release.runId) {
    release.runId = change.runId;
  } else {
    throw Error('Pinned release CI would change an existing selection');
  }
  save(releaseFile(cwd, tag), release);
}

export function queue(cwd, attempt = 0) {
  if (!fs.existsSync(root(cwd))) return [];
  privatePath(root(cwd), true);
  try {
    const ordinary = [], deferred = [], tags = [], ids = new Set();
    for (const name of fs.readdirSync(root(cwd)).sort()) {
      const match = /^(\d{12})(\.release|\.tag)?\.json$/u.exec(name);
      if (!match) continue;
      const [, id, suffix] = match;
      const filename = path.join(root(cwd), name); privatePath(filename);
      const row = JSON.parse(fs.readFileSync(filename, 'utf8'));
      if (row.schemaVersion !== 1 || row.id !== id || ids.has(id) || row.deferredRelease !== undefined
        || (suffix === '.release' && (!row.tag || row.state !== 'waiting' || row.sourceSha !== row.sha))
        || (suffix === '.tag' ? row.tagOnly !== true || !RELEASE_TAG.test(row.tag)
          || row.sourceSha !== row.sha : row.tagOnly !== undefined)
        || !Number.isSafeInteger(row.pid) || row.pid < 1
        || row.pgid !== row.pid || typeof row.host !== 'string' || typeof row.cwd !== 'string'
        || !TASK_BRANCH.test(row.branch ?? '') || !SHA.test(row.sha ?? '')
        || (row.finishWorktree !== undefined && (row.finishWorktree !== true || row.tag))
        || (row.remoteCleanupSha !== undefined && !SHA.test(row.remoteCleanupSha))
        || !['waiting', 'running', 'verified'].includes(row.state) || typeof row.tag !== 'string') throw Error('Invalid coordination ticket');
      ids.add(id);
      if (suffix === '.tag') tags.push(row);
      else if (suffix === '.release') deferred.push({...row, deferredRelease: true});
      else ordinary.push(row);
    }
    // Older pins see only numeric tickets. A release enters that inventory
    // only at claim, with an ID earlier than every later ordinary admission.
    return [...ordinary, ...deferred, ...tags];
  } catch (error) {
    // A predecessor may finish between readdir and read. Retry the inventory,
    // never interpret disappearing/malformed state as an empty queue.
    if (error.code === 'ENOENT' && attempt < 3) return queue(cwd, attempt + 1);
    throw error;
  }
}

function resultPath(cwd, id, create = false) {
  if (!ID.test(id)) throw Error('Status requires one exact ticket');
  if (!fs.existsSync(root(cwd))) return path.join(root(cwd), 'results', id + '.json');
  privatePath(root(cwd), true);
  const directory = path.join(root(cwd), 'results');
  if (create && !fs.existsSync(directory)) fs.mkdirSync(directory, {mode: 0o700});
  if (fs.existsSync(directory)) privatePath(directory, true);
  return path.join(directory, id + '.json');
}
function result(cwd, id) {
  const filename = resultPath(cwd, id);
  if (!fs.existsSync(filename)) return null;
  privatePath(filename);
  const value = JSON.parse(fs.readFileSync(filename, 'utf8'));
  if (value.schemaVersion !== 1 || value.id !== id || !SHA.test(value.sha ?? '') || !SHA.test(value.sourceSha ?? '')
    || !['succeeded', 'failed', 'interrupted', 'recovered'].includes(value.state)
    || (value.remoteCleanupSha !== undefined && (!SHA.test(value.remoteCleanupSha) || !TASK_BRANCH.test(value.branch ?? '')))
    || (value.remoteCleanupState !== undefined && (!value.remoteCleanupSha
      || !['complete', 'changed', 'pending'].includes(value.remoteCleanupState)))
    || (value.localCleanupState !== undefined && !['complete', 'pending'].includes(value.localCleanupState))
    || typeof value.cwd !== 'string' || typeof value.branch !== 'string' || typeof value.tag !== 'string'
    || !Number.isFinite(Date.parse(value.finishedAt))) throw Error('Invalid coordination result');
  return value;
}
function settle(cwd, entry, observation) {
  const filename = resultPath(cwd, entry.id, true);
  if (fs.existsSync(filename)) throw Error('Coordination result already exists; inspect before recovery');
  // Persist the outcome before releasing FIFO. A missing ticket, launcher exit
  // or lost IPC message never stands in for successful guarded read-back.
  save(filename, {...entry, ...observation, sourceSha: entry.sourceSha ?? entry.sha, finishedAt: new Date().toISOString()});
}
export function status(cwd, id) {
  if (!ID.test(id)) throw Error('Status requires one exact ticket');
  const rows = queue(cwd), index = rows.findIndex(row => row.id === id);
  let value;
  if (index >= 0) {
    const entry = rows[index];
    const live = local(entry) && inventory().some(row => row.pid === entry.pid && row.live);
    value = {...entry, state: live ? entry.state : 'recovery_required', ...(entry.tagOnly ? {} : {position: index + 1})};
  } else value = result(cwd, id) ?? {id, state: 'unknown'};
  const release = value.tagOnly && readPinnedRelease(cwd, value.tag);
  if (release?.runId && release.sha === value.sha) value = {...value, ciRunId: release.runId};
  if (value.logFile !== undefined) {
    if (!/^[a-f0-9]{32}\.log$/u.test(value.logFile)) throw Error('Invalid coordination log');
    value.logPath = path.join(root(cwd), 'logs', value.logFile);
  }
  return value;
}

/** This is the SAME mutex used by existing worktree/transport shell helpers.
 * Keep it short, owner-compatible and never steal an unknown or dead lock.
 * CI is protected by the durable FIFO ticket, so worktree creation stays usable.
 */
async function mutex(cwd, config, action, cancelled = () => false) {
  const directory = path.join(common(cwd), config.mainMutex), owner = path.join(directory, 'owner');
  const sameDirectory = (left, right) => left.dev === right.dev && left.ino === right.ino
    && left.birthtimeNs === right.birthtimeNs;
  let unpublishedOwner;
  for (;;) {
    if (cancelled()) throw Error('Coordination interrupted');
    try { fs.mkdirSync(directory, {mode: 0o700}); break; } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let observed;
      try { observed = fs.lstatSync(directory, {bigint: true}); }
      catch (failure) { if (failure.code === 'ENOENT') continue; throw failure; }
      let value;
      try { value = fs.readFileSync(owner, 'utf8'); } catch (failure) { if (failure.code !== 'ENOENT') throw failure; }
      if (value) {
        unpublishedOwner = undefined;
        const pid = +(/^pid=(\d+)$/mu.exec(value)?.[1] ?? 0), host = /^host=(.+)$/mu.exec(value)?.[1];
        if (host !== startHost || !inventory().some(row => row.pid === pid && row.live)) {
          // A normal holder may remove its SAME mutex and exit between our
          // owner-file read and ps. Only a fresh no-follow absence/replacement
          // permits another acquisition attempt. Never remove/steal an
          // unchanged dead or unknown claim, infer age, or replay its action.
          // Birth identity also distinguishes promptly reused directory inodes.
          let current;
          try { current = fs.lstatSync(directory, {bigint: true}); }
          catch (failure) { if (failure.code === 'ENOENT') continue; throw failure; }
          if (!sameDirectory(current, observed)) continue;
          throw Error('Inspect existing main mutex; owner is not confirmed live');
        }
      } else {
        // mkdir/write and unlink/rmdir have a normal short ownerless interval.
        // A preceding wait for a LIVE owner must not consume that allowance.
        // Bind it to this exact, freshly rechecked directory and reset it once
        // an owner is published; an unchanged empty claim still fails after
        // 30 seconds. Never remove a lock or borrow a dead/unknown owner's
        // authority merely because the queue has waited a long time.
        let current;
        try { current = fs.lstatSync(directory, {bigint: true}); }
        catch (failure) { if (failure.code === 'ENOENT') { unpublishedOwner = undefined; continue; } throw failure; }
        if (!sameDirectory(current, observed)) { unpublishedOwner = undefined; continue; }
        if (!unpublishedOwner || !sameDirectory(unpublishedOwner.directory, current)) {
          unpublishedOwner = {directory: current, since: Date.now()};
        } else if (Date.now() - unpublishedOwner.since > 30_000) throw Error('Main mutex has no owner');
      }
      await delay(100);
    }
  }
  try {
    fs.writeFileSync(owner, `operation=FIFO coordination\npid=${process.pid}\nhost=${startHost}\n`, {mode: 0o600, flag: 'wx'});
    return await action();
  } finally { fs.unlinkSync(owner); fs.rmdirSync(directory); }
}
function candidate(cwd, entry) {
  const branch = git(cwd, 'symbolic-ref', '--short', 'HEAD'), sha = git(cwd, 'rev-parse', 'HEAD');
  if (!TASK_BRANCH.test(branch)
    || git(cwd, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none')) throw Error('Use a clean committed codex/* worktree');
  for (const marker of ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG']) {
    if (fs.existsSync(path.resolve(cwd, git(cwd, 'rev-parse', '--git-path', marker)))) throw Error('Unfinished Git operation');
  }
  if (entry && (entry.branch !== branch || entry.sha !== sha)) throw Error('Queued source changed; prepare and enqueue again');
  return {branch, sha};
}
function pushOwner(cwd, tag, scope) {
  const rows = queue(cwd);
  const pinned = tag && rows.find(row => row.tagOnly && row.tag === tag);
  if (pinned) return scope === 'tag' ? pinned : undefined;
  return rows.find(row => !row.tagOnly);
}

function owned(cwd, entry) {
  const first = pushOwner(cwd, entry.tag, entry.tagOnly ? 'tag' : 'main');
  if (first?.id !== entry.id || first.pid !== process.pid || !local(first)) throw Error('FIFO ownership changed');
  return first;
}
export function assertPush(cwd, sha, tag = '', scope = 'main') {
  const entry = pushOwner(cwd, tag, scope);
  if (!SHA.test(sha) || !entry || !local(entry) || entry.state !== 'verified' || entry.cwd !== fs.realpathSync(cwd)
    || entry.sha !== sha || entry.tag !== tag || !descendant(process.pid, entry.pid)) {
    throw Error('Protected push requires the verified live FIFO owner; use git:integrate');
  }
  candidate(cwd, entry);
  if (!tag && policy(cwd).verifyLocal && entry.localCheckBase !== git(cwd, 'rev-parse', 'refs/remotes/origin/main')) {
    throw Error('Local checks must match the published base');
  }
}
const releaseWorktreeReason = entry => `Trelio runtime release ${entry.id}`;

function unlockReleaseWorktree(entry) {
  if (!entry.tagOnly || !fs.existsSync(entry.cwd)) return;
  const lock = path.resolve(entry.cwd, git(entry.cwd, 'rev-parse', '--git-path', 'locked'));
  // An integrated release checkout otherwise looks like a cleanup candidate.
  // Unlock this ticket's native worktree lock, including after exact dead-owner
  // recovery. A pre-existing/manual lock belongs to its original owner.
  if (fs.existsSync(lock) && fs.readFileSync(lock, 'utf8').trimEnd() === releaseWorktreeReason(entry)) {
    git(entry.cwd, 'worktree', 'unlock', '--', entry.cwd);
  }
}

export async function recover(cwd, id) {
  if (!ID.test(id)) throw Error('Recovery requires one exact ticket');
  return mutex(cwd, policy(cwd), () => {
    const entry = queue(cwd).find(row => row.id === id);
    // A killed launcher does not make its Git/npm grandchildren safe to ignore.
    // No age expiry, broad process termination, or lock deletion is permitted.
    if (!entry || !local(entry) || inventory().some(row => row.live && (row.pid === entry.pid || row.pgid === entry.pgid))) {
      throw Error('Cannot recover an unknown or live owner/process group');
    }
    unlockReleaseWorktree(entry);
    if (!result(cwd, id)) settle(cwd, entry, {state: 'recovered'});
    fs.unlinkSync(ticketFile(cwd, id, entry));
  });
}
const ORIGIN_READ_DELAYS_MS = [500, 1500];
const ORIGIN_DIAGNOSTIC_LIMIT = 16 * 1024;
const TRANSIENT_ORIGIN_READ_FAILURE = 'GIT_ORIGIN_READ_TRANSIENT_TRANSPORT';

function originReadFailure(operation, code, signal, stderr) {
  const failure = `${operation} failed (${signal ?? code})`;
  if (code !== 128) return Error(failure);

  const accessDenied = [
    /^fatal: Authentication failed for /mu,
    /^\S+@\S+: Permission denied \(/mu,
    /^fatal: repository '[^\r\n]+' not found\r?$/mu,
    /^fatal: unable to access '[^\r\n]+': The requested URL returned error: (?:401|403)\r?$/mu,
  ].some(pattern => pattern.test(stderr));
  if (accessDenied) return Error(`${failure}: authentication or repository access denied`);
  if (/^Host key verification failed\.\r?$/mu.test(stderr)) return Error(`${failure}: host key verification failed`);

  // Match transport diagnostics from SSH/Git, not a generic exit code,
  // remote-side prose, or Git's generic "Could not read" error.
  const interruptedSsh = [
    /^Connection (?:closed|reset) by [a-f0-9:.]+ port \d+\r?$/imu,
    /^ssh: connect to host \S+ port \d+: Connection timed out\r?$/mu,
    /^Connection timed out during banner exchange\r?$/mu,
    /^kex_exchange_identification: (?:Connection closed by remote host|read: Connection reset by peer)\r?$/mu,
  ].some(pattern => pattern.test(stderr));
  const temporaryHttp = [
    /^fatal: unable to access '[^\r\n]+': The requested URL returned error: (?:502|503|504)\r?$/mu,
    /^error: RPC failed; HTTP (?:502|503|504) curl 22\b/mu,
  ].some(pattern => pattern.test(stderr));
  if (!interruptedSsh && !temporaryHttp) return Error(failure);
  // Only the closed reason leaves this function. Git and credential helpers
  // can include a private remote or account details in their diagnostics.
  const reason = interruptedSsh ? 'SSH transport interrupted' : 'temporary HTTP transport failure';
  return Object.assign(Error(`${failure}: ${reason}`), {code: TRANSIENT_ORIGIN_READ_FAILURE});
}

function run(command, args, cwd, {inspectOrigin = false, refTimeoutMs} = {}) {
  const exactRef = refTimeoutMs !== undefined;
  const stdoutLimit = 8192;
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {cwd, shell: false,
      stdio: exactRef ? ['ignore', 'pipe', 'pipe'] : inspectOrigin ? ['inherit', 'inherit', 'pipe'] : 'inherit',
      ...(exactRef ? {timeout: refTimeoutMs} : {}),
      env: {...process.env, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}`,
        ...(inspectOrigin ? {LC_ALL: 'C'} : {})}});
    const output = {stdout: '', stderr: ''};
    for (const [channel, limit] of [['stdout', stdoutLimit], ['stderr', ORIGIN_DIAGNOSTIC_LIMIT]]) {
      const stream = child[channel];
      if (!stream) continue;
      // Drain the entire pipe. A truncated prefix cannot establish eligibility
      // because a later line may report a permanent rejection.
      stream.setEncoding('utf8');
      stream.on('data', chunk => { output[channel] += chunk.slice(0, limit + 1 - output[channel].length); });
    }
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) {
        if (exactRef && (output.stderr || output.stdout.length > stdoutLimit)) {
          return reject(Error('Incomplete git ls-remote metadata'));
        }
        return resolve(output.stdout);
      }
      const operation = exactRef ? 'git ls-remote' : 'git fetch --prune origin';
      reject(inspectOrigin
        ? originReadFailure(operation, code, signal, output.stderr.length <= ORIGIN_DIAGNOSTIC_LIMIT ? output.stderr : '')
        : Error(`${command} failed (${signal ?? code})`));
    });
  });
}

async function retryOriginRead(cwd, args, {cancelled = () => false, command = run, refTimeoutMs} = {}) {
  // Retain the caller's FIFO admission. Only a recognized read failure is
  // repeated, with the same argv. Writes and CI never enter this loop.
  for (let attempt = 0; ; attempt++) {
    if (cancelled()) throw Error('Coordination interrupted');
    let observation;
    try {
      observation = await command('git', args, cwd, {inspectOrigin: true, refTimeoutMs});
    } catch (error) {
      const pause = ORIGIN_READ_DELAYS_MS[attempt];
      if (cancelled() || error.code !== TRANSIENT_ORIGIN_READ_FAILURE || pause === undefined) throw error;
      console.error(`${error.message}. Retrying ${args[0]} (${attempt + 2}/${ORIGIN_READ_DELAYS_MS.length + 1}).`);
      await delay(pause);
      continue;
    }
    if (cancelled()) throw Error('Coordination interrupted');
    return observation;
  }
}

// The product queue has its own admission and CI but shares both origin read
// commands with this coordinator. Neither export accepts arbitrary Git argv.
export function fetchGitOrigin(cwd, {cancelled, command} = {}) {
  return retryOriginRead(cwd, ['fetch', '--prune', 'origin'], {cancelled, command});
}

export async function readGitOriginRef(cwd, ref, {cancelled, timeoutMs = 120_000} = {}) {
  const stdout = await retryOriginRead(cwd, ['ls-remote', '--refs', 'origin', ref], {cancelled, refTimeoutMs: timeoutMs});
  if (stdout === '') return '';
  const observation = stdout.replace(/\n$/u, '');
  const sha = observation.split('\t')[0];
  if (!SHA.test(sha) || observation !== `${sha}\t${ref}`) throw Error('Incomplete remote Git ref');
  return sha;
}

async function cleanPublishedBranch(cwd, {branch, sha, remoteCleanupSha}, cancelled) {
  if (!TASK_BRANCH.test(branch) || !SHA.test(sha) || !SHA.test(remoteCleanupSha)) {
    throw Error('Invalid recorded branch cleanup');
  }
  const ref = `refs/heads/${branch}`;
  git(cwd, 'check-ref-format', ref);
  const origin = git(cwd, 'remote', 'get-url', '--all', 'origin');
  if (!origin || origin.includes('\n') || origin !== git(cwd, 'remote', 'get-url', '--push', '--all', 'origin')) {
    throw Error('Remote cleanup requires one matching origin read and push URL');
  }
  const main = await readGitOriginRef(cwd, 'refs/heads/main', {cancelled});
  // This also covers recovery after a lost push response. A recorded cleanup
  // plan on its own never proves the rebased commit reached main.
  if (!main) throw Error('Cannot confirm origin/main');
  try { git(cwd, 'merge-base', '--is-ancestor', sha, main); }
  catch { throw Error('Cannot confirm the integrated commit on origin/main'); }

  const before = await readGitOriginRef(cwd, ref, {cancelled});
  if (!before) return 'complete';
  if (before !== remoteCleanupSha) return 'changed';
  // Git checks the expected remote SHA at mutation time. A separate fresh
  // observation settles both success and an ambiguous transport response.
  spawnSync('git', ['push', `--force-with-lease=${ref}:${remoteCleanupSha}`, 'origin', `:${ref}`], {
    cwd, stdio: 'ignore', timeout: 30_000,
  });
  const after = await readGitOriginRef(cwd, ref, {cancelled});
  if (!after) return 'complete';
  if (after !== remoteCleanupSha) return 'changed';
  throw Error('Remote task branch is still present at the expected SHA');
}

async function finishRemoteCleanup(cwd, entry, cancelled) {
  if (!entry.remoteCleanupSha) return {};
  try {
    const remoteCleanupState = await cleanPublishedBranch(cwd, entry, cancelled);
    if (remoteCleanupState === 'changed') console.log(`Remote branch ${entry.branch} changed and was kept.`);
    return {remoteCleanupState};
  } catch (error) {
    // Guarded transport has succeeded. Keep that outcome and let the
    // operator retry housekeeping independently of CI and the main push.
    console.error(`Integrated; remote cleanup pending (${error.message}). Retry: npm run git:integrate -- --retry-cleanup ${entry.id}`);
    return {remoteCleanupState: 'pending'};
  }
}

async function retryRemoteCleanup(cwd, id) {
  if (!ID.test(id)) throw Error('Cleanup requires one exact ticket');
  const config = policy(cwd);
  const receipt = result(cwd, id);
  if (!receipt?.remoteCleanupSha) throw Error('The ticket has no recorded remote cleanup');
  if (receipt.remoteCleanupState && receipt.remoteCleanupState !== 'pending') return receipt.remoteCleanupState;
  if (queue(cwd).some(row => row.branch === receipt.branch)) {
    throw Error('Wait for the branch integration to settle before retrying cleanup');
  }
  // Network I/O does not hold the main mutex. The exact remote lease fences
  // concurrent writers, and the short lock below preserves terminal receipts.
  const observed = await cleanPublishedBranch(cwd, receipt);
  return mutex(cwd, config, () => {
    const current = result(cwd, id);
    if (!current || current.branch !== receipt.branch || current.sha !== receipt.sha
      || current.remoteCleanupSha !== receipt.remoteCleanupSha) throw Error('The cleanup receipt changed');
    if (current.remoteCleanupState && current.remoteCleanupState !== 'pending') return current.remoteCleanupState;
    save(resultPath(cwd, id), {...current, remoteCleanupState: observed});
    return observed;
  });
}

/** Enqueue before reading the final base or reserving a version. The verifier
 * belongs to the repository: runtime's exact native plan, plugin's OS matrix,
 * provider selection and product CI are never replaced by a generic green flag.
 */
async function publishPinnedRelease(cwd, config, entry, command, cancelled) {
  const {sha, tag, branch} = entry;
  const tagRef = `refs/tags/${tag}`;
  const branchRef = `refs/heads/${branch}`;
  const origin = git(cwd, 'remote', 'get-url', '--all', 'origin');
  if (origin.includes('\n') || origin !== git(cwd, 'remote', 'get-url', '--push', '--all', 'origin')) {
    throw Error('Release requires one matching origin read and push URL');
  }
  const readOrigin = ref => readGitOriginRef(cwd, ref, {cancelled});
  const confirmIntegrated = async () => {
    await fetchGitOrigin(cwd, {command, cancelled});
    try { git(cwd, 'merge-base', '--is-ancestor', sha, 'refs/remotes/origin/main'); }
    catch { throw Error('Release source must be in origin/main; integrate it before starting the release'); }
  };

  await confirmIntegrated();
  if (await readOrigin(tagRef)) throw Error('Release version already exists; inspect its published tag before continuing');
  let release = readPinnedRelease(cwd, tag);
  if (!release) {
    const directory = path.dirname(releaseFile(cwd, tag));
    fs.mkdirSync(directory, {mode: 0o700, recursive: true});
    privatePath(directory, true);
    // Full CI tests the exact tree. Its plan uses a fixed ancestor, even
    // when an already-integrated source is older than today's tip of main.
    const [, parent] = git(cwd, 'rev-list', '--parents', '-1', sha).split(' ');
    release = {tag, sha, baseSha: parent ?? sha};
    save(releaseFile(cwd, tag), release);
  }
  if (release.sha !== sha) throw Error(`Release ${tag} is pinned to ${release.sha}`);

  const remoteBranch = await readOrigin(branchRef);
  if (!release.runId && !release.dispatchRequested) {
    // Publishing the worktree ref makes an exact workflow dispatch possible.
    // Once requested or observed, the run can be followed by SHA and run ID
    // even if the temporary ref has since been deleted.
    if (remoteBranch && remoteBranch !== sha) throw Error('Release branch changed on origin');
    if (!remoteBranch) await command('git', ['push', 'origin', `${sha}:${branchRef}`], cwd);
  }
  if (config.remoteBranchCleanup && (remoteBranch === sha || !release.runId && !release.dispatchRequested)) {
    entry.remoteCleanupSha = sha;
    save(ticketFile(cwd, entry.id, entry), entry);
  }
  await command(config.verify[0], [...config.verify.slice(1), '--prepare', sha, tag], cwd);
  release = readPinnedRelease(cwd, tag);
  if (!release?.runId) throw Error('Release verification did not record its CI run');

  // Refresh containment immediately before pushing the tag. A fast-forward
  // of main while CI was running preserves this ancestry and the exact proof.
  await confirmIntegrated();
  candidate(cwd, entry);
  owned(cwd, entry);
  entry.state = 'verified';
  save(ticketFile(cwd, entry.id, entry), entry);
  const proof = `Trelio-CI-Run: ${release.runId}`;
  const localTag = spawnSync('git', ['rev-parse', '--verify', tagRef], {cwd, encoding: 'utf8'});
  if (localTag.status !== 0) await command('git', ['tag', '-a', tag, '-m', tag, '-m', proof, sha], cwd);
  if (git(cwd, 'rev-parse', '--verify', `${tagRef}^{commit}`) !== sha
    || git(cwd, 'for-each-ref', '--format=%(contents:trailers:key=Trelio-CI-Run)', tagRef).trim() !== proof) {
    throw Error('Local tag does not match the pinned release source and CI run');
  }

  const tagObject = git(cwd, 'rev-parse', '--verify', tagRef);
  assertPush(cwd, sha, tag, 'tag');
  try { await command('git', ['push', 'origin', `${tagRef}:${tagRef}`], cwd); }
  catch (error) {
    // A lost push response must be reconciled against the exact annotated
    // tag object. Matching only its peeled commit would lose the CI binding.
    if (await readOrigin(tagRef) !== tagObject) throw error;
  }
  if (await readOrigin(tagRef) !== tagObject) throw Error('Remote tag read-back does not match the pinned release');
  await confirmIntegrated();
}

export async function coordinate(cwd, tag = '', actions = {}) {
  const config = policy(cwd), initial = candidate(cwd);
  if (tag && actions.finishWorktree) throw Error('Release worktrees remain available for release finalization');
  if (actions.expected) candidate(cwd, actions.expected);
  if (tag && !RELEASE_TAG.test(tag)) throw Error('Invalid immutable release tag');
  const canonical = fs.realpathSync(git(cwd, 'config', '--get', config.canonicalKey));
  if (common(canonical) !== common(cwd) || git(canonical, 'branch', '--show-current') !== 'main'
    || git(canonical, 'status', '--porcelain=v1', '-z', '--untracked-files=all')) throw Error('Canonical main must be configured and clean');
  const processRow = inventory().find(row => row.pid === process.pid);
  if (processRow?.pgid !== process.pid) throw Error('Coordinator must own its isolated process group');
  let cancelled = false, entry, observation = {state: 'failed'};
  const stop = () => { if (!cancelled) { cancelled = true; process.kill(-process.pid, 'SIGTERM'); } };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  const command = actions.run ?? run;
  const tagOnly = Boolean(tag && config.releaseTagOnly);
  try {
    const admission = await mutex(cwd, config, () => {
      if (!fs.existsSync(root(cwd))) fs.mkdirSync(root(cwd), {mode: 0o700});
      privatePath(root(cwd), true);
      const counter = path.join(root(cwd), 'sequence');
      let next = 1;
      if (fs.existsSync(counter)) { privatePath(counter); next = JSON.parse(fs.readFileSync(counter, 'utf8')); }
      const existing = queue(cwd);
      if (!Number.isSafeInteger(next) || next < 1 || next >= 1e12 || existing.some(row => +row.id >= next)) throw Error('Invalid FIFO sequence');
      const duplicate = existing.find(row => row.cwd === cwd || row.branch === initial.branch);
      const release = tag && existing.find(row => row.tag === tag);
      if (release && (!duplicate || duplicate.id === release.id)) {
        // A join grants access to the existing result only. Do not discard a
        // different source, replace its version, or attach after claim.
        if ((release.deferredRelease || release.tagOnly) && release.sourceSha === initial.sha) {
          return {joinedRelease: release.id};
        }
        if (!duplicate) throw Error(`Release ${tag} already has candidate ${release.id}; inspect its status before CI`);
      }
      if (duplicate) throw Object.assign(Error(`FIFO ${duplicate.id} already owns this task; inspect its status`), {code: 'INTEGRATION_ALREADY_QUEUED'});
      // A pinned release owns its version and worktree, but never a place in
      // the main FIFO. Ordinary pushes can proceed while its CI runs.
      const pinned = tagOnly && readPinnedRelease(cwd, tag);
      if (pinned && pinned.sha !== initial.sha) throw Error(`Release ${tag} is pinned to ${pinned.sha}`);
      const row = {schemaVersion: 1, id: String(next).padStart(12, '0'), pid: process.pid, pgid: process.pid,
        host: startHost, stableHost, cwd: fs.realpathSync(cwd), ...initial, sourceSha: initial.sha, tag,
        ...(tagOnly ? {tagOnly: true} : {}), state: tagOnly ? 'running' : 'waiting',
        createdAt: new Date().toISOString(), ...(actions.logFile ? {logFile: actions.logFile} : {}),
        ...(actions.finishWorktree ? {finishWorktree: true} : {})};
      save(counter, next + 1);
      save(ticketFile(cwd, row.id, {tagOnly, deferredRelease: Boolean(tag)}), row);
      return row;
    }, () => cancelled);
    if (admission.joinedRelease) {
      if (actions.logFile) return await acknowledgeAdmission({id: admission.joinedRelease, releaseRole: 'observer'});
      return await waitForReleaseObserver(canonical, admission.joinedRelease);
    }
    entry = admission;
    console.log(`${tagOnly ? 'Release' : 'FIFO'} ${entry.id}: ${entry.branch}${tag ? ' / ' + tag : ''}`);
    await acknowledgeAdmission({id: entry.id});
    if (tagOnly) {
      await command('git', ['worktree', 'lock', '--reason', releaseWorktreeReason(entry), '--', entry.cwd], cwd);
      await publishPinnedRelease(cwd, config, entry, command, () => cancelled);
      observation = {state: 'succeeded', outcome: 'tag_published', ...(await finishRemoteCleanup(cwd, entry, () => cancelled))};
      return;
    }
    for (;;) {
      if (cancelled) throw Error('Coordination interrupted');
      // Normal completion removes a ticket under this same short mutex before
      // its owner exits. Observe ticket and process together: a stale unlocked
      // ticket snapshot can otherwise outlive that successful predecessor and
      // falsely demand dead-owner recovery. A crashed owner retains its ticket
      // and is still refused; no age/takeover or unknown-child rule changes.
      const entered = await mutex(cwd, config, () => {
        const first = queue(cwd).find(row => !row.tagOnly);
        if (!first || !local(first) || !inventory().some(row => row.pid === first.pid && row.live)) {
          throw Error('First FIFO owner is not live; inspect --status and --recover TICKET');
        }
        if (first.id !== entry.id) return false;
        if (first.pid !== process.pid || first.cwd !== entry.cwd) throw Error('FIFO ownership changed');
        if (first.deferredRelease) {
          // Admission and promotion share the mutex. An ordinary ticket is
          // either visible first or waits behind the already claimed release.
          fs.renameSync(ticketFile(cwd, entry.id, first), ticketFile(cwd, entry.id));
        }
        entry.state = 'running';
        save(ticketFile(cwd, entry.id), entry);
        return true;
      }, () => cancelled);
      if (entered) break;
      await delay(250);
    }
    candidate(cwd, entry);
    await fetchGitOrigin(cwd, {command, cancelled: () => cancelled});
    // Reserve the exact tag BEFORE CI. A stale proposed version fails here,
    // rather than spending another full gate and discovering the collision later.
    if (tag && await readGitOriginRef(cwd, `refs/tags/${tag}`, {cancelled: () => cancelled})) throw Error('Release version already exists; choose a fresh version before CI');
    if (git(cwd, 'rev-list', '--merges', 'refs/remotes/origin/main..HEAD')) throw Error('Resolve merge history explicitly before integration');
    const remoteRef = `refs/heads/${entry.branch}`;
    const remoteSha = await readGitOriginRef(cwd, remoteRef, {cancelled: () => cancelled});
    if (remoteSha) git(cwd, 'merge-base', '--is-ancestor', remoteSha, initial.sha);
    await command('git', ['rebase', '--no-autostash', 'refs/remotes/origin/main'], cwd);
    entry.sha = git(cwd, 'rev-parse', 'HEAD');
    if (config.remoteBranchCleanup && remoteSha) entry.remoteCleanupSha = remoteSha;
    save(path.join(root(cwd), entry.id + '.json'), entry);
    candidate(cwd, entry);
    if (!tag && entry.sha === git(cwd, 'rev-parse', 'refs/remotes/origin/main')) {
      await command('git', ['merge', '--ff-only', entry.sha], canonical);
      observation = {state: 'succeeded', outcome: 'already_integrated', ...(await finishRemoteCleanup(cwd, entry, () => cancelled))}; return;
    }
    const base = git(cwd, 'rev-parse', 'refs/remotes/origin/main');
    if (!tag && config.verifyLocal) {
      // An ordinary runtime integration neither publishes a task branch nor
      // starts Actions. Only this live owner can advance its ticket to verified.
      await command(config.verifyLocal[0], [...config.verifyLocal.slice(1), base, entry.sha], cwd);
      if (git(cwd, 'rev-parse', 'refs/remotes/origin/main') !== base) throw Error('Local check base changed');
      entry.localCheckBase = base;
    } else {
      await command('git', ['push', `--force-with-lease=${remoteRef}:${remoteSha}`, 'origin', `HEAD:${remoteRef}`], cwd);
      if (config.remoteBranchCleanup) {
        entry.remoteCleanupSha = entry.sha;
        save(path.join(root(cwd), entry.id + '.json'), entry);
      }
      await command(config.verify[0], [...config.verify.slice(1), '--prepare', entry.sha], cwd);
    }
    if (cancelled) throw Error('Coordination interrupted');
    candidate(cwd, entry); owned(cwd, entry);
    entry.state = 'verified'; save(path.join(root(cwd), entry.id + '.json'), entry);
    if (tag) {
      const localTag = spawnSync('git', ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`], {cwd, encoding: 'utf8'});
      if (localTag.status === 0 && localTag.stdout.replace(/\n$/u, '') !== entry.sha) throw Error('Local release tag points to another commit; never move it automatically');
      if (localTag.status !== 0) await command('git', ['tag', '-a', tag, '-m', tag, entry.sha], cwd);
    }
    assertPush(cwd, entry.sha, tag);
    await command(config.transport[0], [...config.transport.slice(1), ...(tag ? ['--tag', tag] : [])], cwd);
    if (!entry.finishWorktree) console.log(`FIFO ${entry.id} complete; finish this worktree from canonical main`);
    observation = {state: 'succeeded', outcome: 'integrated', ...(await finishRemoteCleanup(cwd, entry, () => cancelled))};
  } catch (error) {
    observation = {state: cancelled ? 'interrupted' : 'failed', error: error.message.slice(0, 2000)};
    throw error;
  } finally {
    if (entry) {
      const deadline = Date.now() + 30_000;
      while (inventory().some(row => row.pgid === process.pid && row.pid !== process.pid && row.live)) {
        if (Date.now() > deadline) throw Error(`FIFO ${entry.id} retained: child process group is still active`);
        await delay(100);
      }
      if (entry.finishWorktree && observation.state === 'succeeded') {
        try {
          // Refresh ancestry outside the mutex. The live FIFO ticket still
          // excludes a new main integration while the network read runs.
          await fetchGitOrigin(canonical, {command, cancelled: () => cancelled});
          await mutex(canonical, config, () => finishIntegratedWorktree(canonical, entry, git, candidate), () => cancelled);
          observation.localCleanupState = 'complete';
        } catch (error) {
          // Main has already been pushed and read back. Cleanup refusal must
          // not replay CI or change the integration's terminal outcome.
          console.error(`Integrated; local cleanup pending: ${error.message}`);
          observation.localCleanupState = 'pending';
        }
      }
      // A successful worker may have removed its original cwd. Queue identity
      // and durable receipts are shared with the canonical checkout.
      await mutex(canonical, config, () => {
        const current = queue(canonical).find(row => row.id === entry.id);
        if (current && (current.pid !== process.pid || !local(current))) throw Error('Cannot remove another ticket');
        if (current) {
          unlockReleaseWorktree(entry);
          settle(canonical, entry, observation);
          fs.unlinkSync(ticketFile(canonical, entry.id, current));
        }
      });
    }
    process.off('SIGINT', stop); process.off('SIGTERM', stop);
  }
}

async function waitForReleaseObserver(canonical, id) {
  await waitForIntegration(id, ticket => ({...status(canonical, ticket), releaseRole: 'observer'}));
  // A shared successful integration must not trigger another caller's
  // deploy or publish command when it is chained on a zero exit code.
  if (!process.exitCode) process.exitCode = 3;
}

function reusable(cwd, canonical, tag, identity, finishWorktree) {
  const entry = queue(canonical).find(row => row.cwd === cwd);
  if (!entry) return null;
  if (entry.branch !== identity.branch || entry.tag !== tag || entry.sha !== identity.sha && entry.sourceSha !== identity.sha) {
    throw Error(`FIFO ${entry.id} owns another candidate; inspect before retrying`);
  }
  if (finishWorktree && entry.finishWorktree !== true) throw Error(`FIFO ${entry.id} already owns this task without automatic worktree cleanup`);
  const value = status(canonical, entry.id);
  if (value.state === 'recovery_required') throw Error(`FIFO ${entry.id} needs recovery; no replacement was started`);
  return tag ? {...value, releaseRole: 'observer'} : value;
}
async function background(cwd, canonical, tag, finishWorktree, followUp) {
  // Reattachment precedes clean-tree checks: the worker may be rebasing now.
  const identity = {branch: git(cwd, 'symbolic-ref', '--short', 'HEAD'), sha: git(cwd, 'rev-parse', 'HEAD')};
  const existing = reusable(cwd, canonical, tag, identity, finishWorktree);
  if (existing) return attachChatFollowUp(existing, followUp);
  candidate(cwd); policy(cwd);
  if (!fs.existsSync(root(cwd))) {
    try { fs.mkdirSync(root(cwd), {mode: 0o700}); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  return launchBackground({cwd, script: fileURLToPath(import.meta.url), ...identity,
    followUp,
    tagArguments: tag ? ['--tag', tag] : finishWorktree ? ['--finish-worktree'] : [], logDirectory: path.join(root(cwd), 'logs'),
    observe: message => {
      const value = message?.duplicate ? reusable(cwd, canonical, tag, identity, finishWorktree) : status(canonical, message?.id);
      if (!value || value.state === 'unknown') throw Error('No durable coordination admission was found');
      return message?.releaseRole === 'observer' ? {...value, releaseRole: 'observer'} : value;
    }});
}

export async function main(args = process.argv.slice(2)) {
  const cwd = fs.realpathSync(process.cwd());
  if (args[0] === '--assert-push' && args.length >= 2 && args.length <= 4) return assertPush(cwd, args[1], args[2], args[3]);
  if (args[0] === '--status' && args.length === 1) return console.log(JSON.stringify(queue(cwd), null, 2));
  if (args[0] === '--status' && args.length === 2) return console.log(JSON.stringify(status(cwd, args[1])));
  if (args[0] === '--wait' && args.length === 2) return waitForIntegration(args[1], id => status(cwd, id));
  if (args[0] === '--recover' && args.length === 2) return recover(cwd, args[1]);
  if (args[0] === '--retry-cleanup' && args.length === 2) {
    return console.log(JSON.stringify({id: args[1], remoteCleanupState: await retryRemoteCleanup(cwd, args[1])}));
  }
  const worker = args[0] === '--worker', backgroundWorker = args[0] === '--background-worker';
  const detached = args[0] === '--background', foreground = args[0] === '--foreground', wait = args[0] === '--wait';
  const expected = backgroundWorker ? {logFile: args[1], sha: args[2], branch: args[3]} : null;
  if (backgroundWorker && (!/^[a-f0-9]{32}\.log$/u.test(expected.logFile ?? '') || !SHA.test(expected.sha ?? '')
    || !TASK_BRANCH.test(expected.branch ?? ''))) throw Error('Invalid background worker identity');
  if (backgroundWorker) args = args.slice(4);
  else if (worker || detached || foreground || wait) args = args.slice(1);
  const finishWorktree = args.length === 1 && args[0] === '--finish-worktree';
  if (!(args.length === 0 || args.length === 2 && args[0] === '--tag' || finishWorktree && !wait && !worker && !foreground)) {
    throw Error('Use git:integrate -- [--background] [--finish-worktree] | [--background | --foreground | --wait] [--tag TAG] | --wait TICKET | --status [TICKET] | --recover TICKET | --retry-cleanup TICKET');
  }
  if (!['darwin', 'linux'].includes(process.platform) || Number(process.versions.node.split('.')[0]) < 22) throw Error('Coordinator requires native Linux/macOS and Node >=22');
  if (worker) return coordinate(cwd, args[1] ?? '');
  if (backgroundWorker) {
    try { return await coordinate(cwd, args[1] ?? '', {expected, logFile: expected.logFile, finishWorktree}); }
    catch (error) {
      await acknowledgeAdmission(error.code === 'INTEGRATION_ALREADY_QUEUED' ? {duplicate: true} : {error: error.message});
      throw error;
    }
  }
  if (!foreground) {
    // Even with a waiting caller, the same detached worker owns the FIFO and
    // survives an interruption of the caller. Foreground remains diagnostic.
    const canonical = git(cwd, 'config', '--get', policy(cwd).canonicalKey);
    const tag = args[1] ?? '';
    // The shared status reader is pinned outside the source. A canonical
    // wrapper can still load an older installed dependency until its next
    // bootstrap, including one that cannot read an exact retained receipt.
    // Product's separate queue retains its own repository reader.
    let followUp;
    if (!tag && !wait && process.env.CODEX_THREAD_ID && process.env.CODEX_APP_RUNTIME_CLI_PATH) {
      const entryPath = path.relative(cwd, path.resolve(process.argv[1]));
      if (path.isAbsolute(entryPath) || entryPath.startsWith('..' + path.sep)) throw Error('Invalid integration entry point');
      followUp = {canonical, statusScript: path.join(canonical, entryPath), statusEngine: 'shared'};
    }
    const result = await background(cwd, canonical, tag, finishWorktree, followUp);
    if (result.releaseRole === 'observer') {
      if (wait) return waitForReleaseObserver(canonical, result.id);
      process.exitCode = 3;
      return console.log(JSON.stringify(result));
    }
    if (wait) return waitForIntegration(result.id, id => status(canonical, id));
    return console.log(JSON.stringify(integrationLaunchResult(result, canonical)));
  }
  // Each worker owns an observable group, including all ordinary Git/gh children.
  // A SIGKILL keeps its ticket until exact dead-group recovery is established.
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', ...args], {cwd, stdio: 'inherit', detached: true});
  const forward = () => { try { process.kill(child.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; } };
  process.on('SIGINT', forward); process.on('SIGTERM', forward);
  await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (code, signal) => { process.exitCode = signal ? 1 : code; resolve(); }); });
  process.off('SIGINT', forward); process.off('SIGTERM', forward);
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(`ERROR: ${error.message}`); process.exitCode = 1; });
}
