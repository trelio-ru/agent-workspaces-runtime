import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {queue, assertPush, recover, status, readPinnedRelease} from './git-coordinator.mjs';
import {validateJobs, verifyHosted, waitForCi, verifyCapacityJobs} from './git-hosted-ci.mjs';
import {integrationLaunchResult} from './git-background.mjs';

const source = fileURLToPath(new URL('.', import.meta.url));
// Allow real fixture processes to start and publish their state. A zero budget
// still asks for one observation only, and the polling cadence stays separate.
const fixtureProgressTimeoutMs = 30_000;
const command = (cwd, ...args) => {
  const result = spawnSync('git', args, {cwd, encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.replace(/\n$/u, '');
};
const until = async predicate => {
  const deadline = Date.now() + fixtureProgressTimeoutMs;
  while (!predicate()) { assert.ok(Date.now() < deadline, 'fixture progress deadline'); await delay(50); }
};
function fixture(t, {remoteBranchCleanup = true, releaseTagOnly = false, gitEnv = {}} = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'git-coordination-')));
  const main = path.join(root, 'main'), remote = path.join(root, 'remote.git');
  fs.mkdirSync(main);
  command(root, 'init', '--bare', '--initial-branch=main', remote);
  command(main, 'init', '--initial-branch=main');
  command(main, 'config', 'user.name', 'Coordination fixture');
  command(main, 'config', 'user.email', 'fixture@example.invalid');
  fs.mkdirSync(path.join(main, 'scripts'));
  for (const name of ['git-coordinator.mjs', 'git-background.mjs', 'git-follow-up.mjs', 'assert-coordination.mjs']) fs.copyFileSync(path.join(source, name), path.join(main, 'scripts', name));
  fs.writeFileSync(path.join(main, 'git-coordination.json'), JSON.stringify({schemaVersion: 1, repository: 'fixture/runtime',
    canonicalKey: 'trelio.canonicalMainWorktree', mainMutex: 'main.lock', remoteBranchCleanup, releaseTagOnly, verify: ['node', 'scripts/ci.mjs'], verifyLocal: ['node', 'scripts/ci.mjs'], transport: ['node', 'scripts/push.mjs']}));
  fs.writeFileSync(path.join(main, 'scripts/ci.mjs'), `import fs from 'node:fs'; import {execFileSync} from 'node:child_process';
import {readPinnedRelease, recordReleaseCi} from './git-coordinator.mjs';
const tag=process.argv[2]==='--prepare' && process.argv[4];
if(tag) {
  const cwd=process.cwd();
  const release=readPinnedRelease(cwd, tag);
  if (!release.dispatchRequested) {
    recordReleaseCi(cwd, tag, {dispatchRequested:true});
    fs.appendFileSync(${JSON.stringify(path.join(root, 'release-dispatches'))}, tag+'\\n');
  }
  if(fs.existsSync(${JSON.stringify(path.join(root, 'lost-dispatch-response'))})) throw Error('Synthetic lost CI response');
  if(!release.runId) recordReleaseCi(cwd, tag, {runId: 12345});
}
const branch=execFileSync('git',['branch','--show-current'],{encoding:'utf8'}).trim();
fs.appendFileSync(${JSON.stringify(path.join(root, 'events'))},branch+'\\n');
if(fs.existsSync(${JSON.stringify(path.join(root, 'fail'))}))throw Error('Synthetic executed CI failure');
if(branch==='codex/release-task') while(fs.existsSync(${JSON.stringify(path.join(root, 'hold-release'))})) await new Promise(r=>setTimeout(r,30));
if(branch==='codex/one') while(!fs.existsSync(${JSON.stringify(path.join(root, 'release'))})) await new Promise(r=>setTimeout(r,30));\n`);
  fs.writeFileSync(path.join(main, 'scripts/push.mjs'), `import {assertPush} from './git-coordinator.mjs'; import {execFileSync} from 'node:child_process';
const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(); const tag=process.argv[3]??''; assertPush(process.cwd(),sha,tag);
execFileSync('git',['push',...(tag?['--atomic']:[]),'origin','HEAD:main',...(tag?['refs/tags/'+tag]:[])],{stdio:'inherit'});
execFileSync('git',['-C',${JSON.stringify(main)},'merge','--ff-only',sha],{stdio:'inherit'});\n`);
  command(main, 'add', '.'); command(main, 'commit', '-m', 'Основа');
  command(main, 'remote', 'add', 'origin', remote); command(main, 'push', '-u', 'origin', 'main');
  command(main, 'config', 'trelio.canonicalMainWorktree', main);
  if (releaseTagOnly) {
    // Exercise the real protected ref hook during both ordinary and tag-only
    // pushes. The synthetic CI never contacts a real GitHub repository.
    const hooks = path.join(main, '.githooks');
    fs.mkdirSync(hooks);
    fs.copyFileSync(path.join(source, '../.githooks/pre-push'), path.join(hooks, 'pre-push'));
    fs.chmodSync(path.join(hooks, 'pre-push'), 0o755);
    command(main, 'config', 'core.hooksPath', hooks);
    // Keep the fixture hooks outside committed changes to the task.
    fs.writeFileSync(path.join(main, '.git/info/exclude'), '\n/.githooks/\n', {flag: 'a'});
  }
  const processes = [];
  t.after(async () => {
    // These are only process groups created by this synthetic fixture.
    for (const child of processes) { try { process.kill(-child.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; } }
    for (const entry of queue(main)) {
      try { process.kill(-entry.pgid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    await delay(100); fs.rmSync(root, {recursive: true, force: true});
  });
  const branch = name => {
    const cwd = path.join(root, name);
    command(main, 'worktree', 'add', '-b', 'codex/' + name, cwd, 'origin/main');
    fs.writeFileSync(path.join(cwd, name + '.txt'), name);
    command(cwd, 'add', '.'); command(cwd, 'commit', '-m', name);
    return cwd;
  };
  const launch = (cwd, ...args) => {
    const env = {...process.env, ...gitEnv}; delete env.CODEX_THREAD_ID; delete env.CODEX_APP_RUNTIME_CLI_PATH;
    const child = spawn(process.execPath, [path.join(source, 'git-coordinator.mjs'), ...args], {cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe']});
    processes.push(child); let output = '';
    child.stdout.on('data', value => { output += value; }); child.stderr.on('data', value => { output += value; });
    const done = new Promise(resolve => child.on('close', code => resolve({code, output})));
    return {child, done, output: () => output};
  };
  return {root, main, remote, branch, launch, start: (cwd, ...args) => launch(cwd, '--worker', ...args),
    events: () => fs.existsSync(path.join(root, 'events')) ? fs.readFileSync(path.join(root, 'events'), 'utf8').trim().split('\n') : []};
}

// Inject transport stderr at one exact origin read boundary. All other
// operations use the real Git binary and the fixture's guarded transport.
function originReadFixture(t, failures, ref = "") {
  const gitEnv = {};
  const f = fixture(t, {gitEnv});
  const bin = path.join(f.root, 'bin'), calls = path.join(f.root, 'origin-read-calls');
  fs.mkdirSync(bin);
  const git = spawnSync('which', ['git'], {encoding: 'utf8'});
  assert.equal(git.status, 0, git.stderr);
  const gitPath = git.stdout.trim();
  Object.assign(gitEnv, {PATH: bin + path.delimiter + process.env.PATH,
    TRELIO_TEST_ORIGIN_NODE: process.execPath, TRELIO_TEST_ORIGIN_SCRIPT: path.join(bin, 'read.mjs'),
    TRELIO_TEST_ORIGIN_GIT: gitPath, TRELIO_TEST_ORIGIN_REF: ref});
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh
if { [ -z "$TRELIO_TEST_ORIGIN_REF" ] && [ "$#" = 3 ] && [ "$1" = fetch ] && [ "$2" = --prune ] && [ "$3" = origin ]; } \
  || { [ -n "$TRELIO_TEST_ORIGIN_REF" ] && [ "$#" = 4 ] && [ "$1" = ls-remote ] && [ "$2" = --refs ] && [ "$3" = origin ] && [ "$4" = "$TRELIO_TEST_ORIGIN_REF" ]; }; then
  exec "$TRELIO_TEST_ORIGIN_NODE" "$TRELIO_TEST_ORIGIN_SCRIPT" "$@"
fi
exec "$TRELIO_TEST_ORIGIN_GIT" "$@"
`, {mode: 0o700});
  const readCalls = () => fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trimEnd().split('\n') : [];
  fs.writeFileSync(path.join(bin, 'read.mjs'), `import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
const calls = ${JSON.stringify(calls)};
const attempt = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trimEnd().split('\\n').length : 0;
fs.appendFileSync(calls, process.cwd() + '\\n');
const error = ${JSON.stringify(failures)}[attempt];
if (error) {
  if (typeof error === 'string') {
    process.stderr.write(error + '\\n');
    process.exitCode = 128;
  } else {
    process.stdout.write(error.stdout ?? '');
    process.stderr.write(error.stderr ?? '');
  }
} else {
  process.exitCode = spawnSync(process.env.TRELIO_TEST_ORIGIN_GIT, process.argv.slice(2), {stdio: 'inherit'}).status ?? 1;
}
`);
  return {...f, readCalls};
}

const interruptedSsh = 'Connection closed by 140.82.121.36 port 443\r\n'
  + 'fatal: Could not read from remote repository.\n\n'
  + 'Please make sure you have the correct access rights\nand the repository exists.';
const temporaryHttp = "fatal: unable to access 'https://fixture-secret@example.invalid/': The requested URL returned error: 503";

test('release fetch recovers within its original ticket before CI and tag publication', async t => {
  const f = originReadFixture(t, [interruptedSsh, temporaryHttp]), cwd = f.branch('release');
  const source = command(cwd, 'rev-parse', 'HEAD');
  const worker = f.start(cwd, '--tag', 'v9.9.9');
  await until(() => worker.output().includes('Retrying fetch (2/3)'));
  const [active] = queue(f.main);
  assert.equal(active.state, 'running');
  assert.equal(active.sourceSha, source);
  assert.equal(command(f.main, 'ls-remote', '--tags', 'origin'), '');
  assert.deepEqual(f.events(), []);
  const result = await worker.done;
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /temporary HTTP transport failure/u);
  assert.doesNotMatch(result.output, /fixture-secret/u);
  assert.deepEqual(f.readCalls(), [cwd, cwd, cwd]);
  assert.deepEqual(f.events(), ['codex/release']);
  assert.equal(status(f.main, active.id).state, 'succeeded');
  assert.equal(command(f.remote, 'rev-parse', 'refs/heads/main'), source);
  assert.equal(command(f.remote, 'rev-parse', 'refs/tags/v9.9.9^{}'), source);
});

test('ordinary integration retries both its initial fetch and the read for worktree cleanup', async t => {
  const f = originReadFixture(t, [interruptedSsh, null, interruptedSsh]), cwd = f.branch('task');
  const launched = await f.launch(cwd, '--finish-worktree').done;
  assert.equal(launched.code, 0, launched.output);
  const {id} = JSON.parse(launched.output);
  const finished = await f.launch(f.main, '--wait', id).done;
  assert.equal(finished.code, 0, finished.output);
  assert.equal(status(f.main, id).localCleanupState, 'complete');
  assert.deepEqual(f.readCalls(), [cwd, cwd, f.main, f.main]);
  assert.deepEqual(f.events(), ['codex/task']);
  assert.equal(fs.existsSync(cwd), false);
});

test('fetch failure preserves the source and never starts CI or a push', async t => {
  const authentication = interruptedSsh + "\n"
    + "fatal: Authentication failed for 'https://fixture-secret@example.invalid/'";
  for (const [label, failures, count, reason] of [
    ['access refusal', [authentication], 1, /authentication or repository access denied/u],
    ['unknown failure', ['fatal: Could not read from remote repository.'], 1, /git fetch --prune origin failed/u],
    ['exhausted network repeats', [interruptedSsh, interruptedSsh, interruptedSsh], 3, /SSH transport interrupted/u],
  ]) {
    await t.test(label, async t => {
      const f = originReadFixture(t, failures), cwd = f.branch('task');
      const source = command(cwd, 'rev-parse', 'HEAD');
      const base = command(f.remote, 'rev-parse', 'refs/heads/main');
      const result = await f.launch(cwd, '--wait', '--tag', 'v9.9.9').done;
      assert.equal(result.code, 1, result.output);
      const receipt = JSON.parse(result.output.trim().split('\n').at(-1));
      assert.equal(receipt.state, 'failed');
      assert.match(receipt.error, reason);
      assert.doesNotMatch(result.output, /fixture-secret/u);
      assert.equal(f.readCalls().length, count);
      assert.deepEqual(f.events(), []);
      assert.equal(command(cwd, 'rev-parse', 'HEAD'), source);
      assert.equal(command(f.remote, 'rev-parse', 'refs/heads/main'), base);
      assert.equal(command(f.main, 'ls-remote', '--tags', 'origin'), '');
      assert.equal(command(f.main, 'ls-remote', '--refs', 'origin', 'refs/heads/codex/task'), '');
    });
  }
});

test('interrupting the owner during fetch backoff leaves the original source without another fetch', async t => {
  const f = originReadFixture(t, [interruptedSsh]), cwd = f.branch('task');
  const worker = f.start(cwd);
  await until(() => worker.output().includes('Retrying fetch (2/3)'));
  const [active] = queue(f.main);
  assert.equal(worker.child.kill('SIGTERM'), true);
  assert.notEqual((await worker.done).code, 0);
  assert.equal(status(f.main, active.id).state, 'interrupted');
  assert.deepEqual(f.readCalls(), [cwd]);
  assert.deepEqual(f.events(), []);
});

test('a failed tag read retries the exact ref and does not mistake a reserved tag for an empty response', async t => {
  const ref = 'refs/tags/v9.9.9';
  const f = originReadFixture(t, [interruptedSsh], ref), cwd = f.branch('release');
  command(f.main, 'tag', 'v9.9.9');
  command(f.main, 'push', 'origin', ref);
  const completed = await f.start(cwd, '--tag', 'v9.9.9').done;
  assert.equal(completed.code, 1, completed.output);
  assert.match(completed.output, /Retrying ls-remote \(2\/3\)/u);
  assert.match(completed.output, /Release version already exists/u);
  assert.deepEqual(f.readCalls(), [cwd, cwd]);
  assert.deepEqual(f.events(), []);
});

test('ref cleanup retries read-back after a guarded deletion while preserving its exact lease', async t => {
  const ref = 'refs/heads/codex/published';
  const f = originReadFixture(t, [interruptedSsh, null, null, temporaryHttp], ref), cwd = f.branch('published');
  command(cwd, 'push', 'origin', `HEAD:${ref}`);
  const result = await f.launch(cwd, '--wait').done;
  assert.equal(result.code, 0, result.output);
  const receipt = JSON.parse(result.output.trim().split('\n').at(-1));
  assert.equal(receipt.remoteCleanupState, 'complete');
  assert.deepEqual(f.readCalls(), [cwd, cwd, cwd, cwd, cwd]);
  assert.deepEqual(f.events(), ['codex/published']);
  assert.equal(command(f.main, 'ls-remote', '--refs', 'origin', ref), '');
});

test('a successful ref command with warnings or malformed output fails exact admission', async t => {
  for (const [label, injected, reason] of [
    ['warning', {stderr: 'warning: incomplete inventory'}, /Incomplete git ls-remote metadata/u],
    ['extra record', {stdout: 'first\nsecond\n'}, /Incomplete remote Git ref/u],
    ['empty line', {stdout: '\n'}, /Incomplete remote Git ref/u],
  ]) {
    await t.test(label, async t => {
      const f = originReadFixture(t, [injected], 'refs/tags/v9.9.9'), cwd = f.branch('release');
      const completed = await f.start(cwd, '--tag', 'v9.9.9').done;
      assert.equal(completed.code, 1, completed.output);
      assert.match(completed.output, reason);
      assert.deepEqual(f.readCalls(), [cwd]);
      assert.deepEqual(f.events(), []);
    });
  }
});

test('default admission detaches and the background alias reuses one owner through FIFO completion', async t => {
  const f = fixture(t), one = f.branch('one'), two = f.branch('two');
  const background = async (cwd, ...args) => {
    const result = await f.launch(cwd, ...args).done;
    assert.equal(result.code, 0, result.output); return JSON.parse(result.output);
  };
  const [first, duplicate] = await Promise.all([background(one), background(one, '--background')]);
  assert.equal(first.id, duplicate.id); assert.equal(queue(one).length, 1);
  assert.deepEqual(first.followUp, duplicate.followUp);
  assert.equal(first.followUp.action, 'end_turn_after_admission');
  assert.equal(first.followUp.canonicalDirectory, f.main);
  assert.deepEqual(first.followUp.statusArgs, ['--status', first.id]);
  assert.equal(first.followUp.blockingWaitArgs, undefined);
  await until(() => f.events().length === 1);
  assert.equal(fs.statSync(first.logPath).mode & 0o777, 0o600);
  // --tag without a launch-mode flag must detach as well; the same worker
  // still reserves the exact version and performs the guarded atomic push.
  const original = command(two, 'rev-parse', 'HEAD'), second = await background(two, '--tag', 'v9.9.8');
  assert.equal(second.tag, 'v9.9.8');
  assert.equal(status(f.main, second.id).state, 'waiting');
  fs.writeFileSync(path.join(f.root, 'release'), 'go');
  await until(() => status(f.main, second.id).state === 'succeeded');
  assert.deepEqual(f.events(), ['codex/one', 'codex/two']);
  assert.equal(status(f.main, second.id).sourceSha, original);
  assert.equal(status(f.main, second.id).sha, command(two, 'rev-parse', 'HEAD'));
  assert.equal(status(f.main, second.id).remoteCleanupState, 'complete');
  assert.equal(command(f.main, 'ls-remote', '--refs', 'origin', 'refs/heads/codex/two'), '');
  assert.equal(status(f.main, first.id).remoteCleanupSha, undefined, 'ordinary local-only work has no cleanup lease');
  assert.equal(status(f.main, first.id).outcome, 'integrated');
  assert.equal(command(f.main, 'rev-parse', 'v9.9.8^{}'), command(two, 'rev-parse', 'HEAD'));
  const observed = await f.launch(f.main, '--status', second.id).done;
  assert.equal(JSON.parse(observed.output).state, 'succeeded');
  assert.equal(JSON.parse(observed.output).followUp, undefined, 'status is an observation, not another scheduling request');
  assert.equal(status(f.main, '999999999999').state, 'unknown');
});

test('a detached task cleans only its own integrated worktree and records cleanup refusals', async t => {
  const f = fixture(t), one = f.branch('one'), locked = f.branch('locked');
  command(f.main, 'worktree', 'lock', locked);
  const admit = async cwd => {
    const launcher = await f.launch(cwd, '--finish-worktree').done;
    assert.equal(launcher.code, 0, launcher.output);
    return JSON.parse(launcher.output);
  };
  const first = await admit(one), second = await admit(locked);
  assert.equal(status(f.main, second.id).state, 'waiting');
  assert.equal(first.finishWorktree, true);
  assert.equal(fs.existsSync(one), true);
  fs.writeFileSync(path.join(f.root, 'release'), 'go');
  await until(() => status(f.main, second.id).state === 'succeeded');
  const integrated = status(f.main, first.id);
  assert.equal(integrated.localCleanupState, 'complete');
  assert.equal(fs.existsSync(one), false);
  assert.equal(command(f.main, 'branch', '--list', 'codex/one'), '');
  assert.equal(status(f.main, second.id).localCleanupState, 'pending');
  assert.equal(fs.existsSync(locked), true);
  assert.equal(command(f.main, 'rev-parse', 'codex/locked'), command(f.main, 'rev-parse', 'origin/main'));
  assert.deepEqual(f.events(), ['codex/one', 'codex/locked']);
});

test('a rebased published task cleans up only the observed remote SHA', async t => {
  const f = fixture(t), published = f.branch('published'), baseUpdate = f.branch('base-update');
  const source = command(published, 'rev-parse', 'HEAD');
  command(published, 'push', 'origin', 'HEAD:refs/heads/codex/published');
  const first = await f.launch(baseUpdate, '--wait').done;
  assert.equal(first.code, 0, first.output);
  const second = await f.launch(published, '--wait').done;
  assert.equal(second.code, 0, second.output);
  const outcome = JSON.parse(second.output.trim().split('\n').at(-1));
  assert.notEqual(outcome.sha, source);
  assert.equal(outcome.remoteCleanupSha, source);
  assert.equal(outcome.remoteCleanupState, 'complete');
  assert.equal(command(f.main, 'ls-remote', '--refs', 'origin', 'refs/heads/codex/published'), '');
});

test('the deletion lease preserves a remote update after the initial read', async t => {
  const f = fixture(t), cwd = f.branch('task'), other = f.branch('other');
  const ref = 'refs/heads/codex/task', before = command(cwd, 'rev-parse', 'HEAD');
  const newer = command(other, 'rev-parse', 'HEAD');
  command(cwd, 'push', 'origin', `HEAD:${ref}`);
  command(other, 'push', 'origin', 'HEAD:refs/heads/codex/other');
  // Real Git invokes pre-push after discovering the advertised remote ref.
  // Advance that ref inside the hook, immediately before the server update.
  const hooks = path.join(f.root, 'hooks');
  fs.mkdirSync(hooks);
  fs.writeFileSync(path.join(hooks, 'pre-push'), `#!/bin/sh
while read -r local_ref local_oid remote_ref remote_oid; do
  if [ "$local_ref" = "(delete)" ] && [ "$remote_ref" = "${ref}" ]; then
    git --git-dir="${f.remote}" update-ref "${ref}" "${newer}" "${before}" || exit 1
  fi
done
`, {mode: 0o700});
  command(cwd, 'config', 'core.hooksPath', hooks);
  const finished = await f.launch(cwd, '--wait').done;
  assert.equal(finished.code, 0, finished.output);
  const outcome = JSON.parse(finished.output.trim().split('\n').at(-1));
  assert.equal(outcome.remoteCleanupState, 'changed');
  assert.equal(command(f.main, 'ls-remote', '--refs', 'origin', ref), `${newer}\t${ref}`);
});

test('a rejected release branch delete can be retried from main without CI or push', async t => {
  const f = fixture(t), release = f.branch('release'), ref = 'refs/heads/codex/release';
  command(f.main, `--git-dir=${f.remote}`, 'config', 'receive.denyDeletes', 'true');
  const finished = await f.launch(release, '--wait', '--tag', 'v9.9.8').done;
  assert.equal(finished.code, 0, finished.output);
  const outcome = JSON.parse(finished.output.trim().split('\n').at(-1));
  assert.equal(outcome.state, 'succeeded');
  assert.equal(outcome.remoteCleanupState, 'pending');
  assert.equal(command(f.main, 'ls-remote', '--refs', 'origin', ref), `${outcome.sha}\t${ref}`);
  command(f.main, `--git-dir=${f.remote}`, 'config', 'receive.denyDeletes', 'false');
  const retried = await f.launch(f.main, '--retry-cleanup', outcome.id).done;
  assert.equal(retried.code, 0, retried.output);
  assert.equal(JSON.parse(retried.output).remoteCleanupState, 'complete');
  assert.equal(status(f.main, outcome.id).remoteCleanupState, 'complete');
  assert.equal(command(f.main, 'ls-remote', '--refs', 'origin', ref), '');
  assert.equal(command(f.main, 'rev-parse', 'v9.9.8^{}'), outcome.sha);
  assert.deepEqual(f.events(), ['codex/release'], 'retry never runs CI');
  command(f.main, 'push', 'origin', `HEAD:${ref}`);
  const duplicate = await f.launch(f.main, '--retry-cleanup', outcome.id).done;
  assert.equal(duplicate.code, 0, duplicate.output);
  assert.equal(JSON.parse(duplicate.output).remoteCleanupState, 'complete');
  assert.equal(command(f.main, 'ls-remote', '--refs', 'origin', ref), `${outcome.sha}\t${ref}`,
    'a ref created again after confirmed cleanup is left alone');
});

test('other coordinator consumers retain task refs unless cleanup is enabled', async t => {
  const f = fixture(t, {remoteBranchCleanup: false}), release = f.branch('release');
  const finished = await f.launch(release, '--wait', '--tag', 'v9.9.8').done;
  assert.equal(finished.code, 0, finished.output);
  const outcome = JSON.parse(finished.output.trim().split('\n').at(-1));
  assert.equal(outcome.remoteCleanupSha, undefined);
  assert.equal(command(f.main, 'ls-remote', '--refs', 'origin', 'refs/heads/codex/release'),
    `${outcome.sha}\trefs/heads/codex/release`);
});

test('wait follows the exact ticket through FIFO and can reattach after cancellation', async t => {
  const f = fixture(t), one = f.branch('one'), two = f.branch('two');
  const first = await f.launch(one).done;
  assert.equal(first.code, 0, first.output);
  await until(() => f.events().length === 1);

  const waiting = f.launch(two, '--wait');
  await until(() => waiting.output().includes('Waiting for integration '));
  const entry = queue(f.main)[1];
  assert.equal(entry.branch, 'codex/two');
  assert.equal(status(f.main, entry.id).state, 'waiting');
  assert.match(waiting.output(), new RegExp(entry.id));
  assert.equal(waiting.child.exitCode, null);
  waiting.child.kill('SIGTERM');
  assert.notEqual((await waiting.done).code, 0);
  assert.equal(status(f.main, entry.id).pid, entry.pid, 'cancelling the reader leaves the original worker');

  const resumed = f.launch(f.main, '--wait', entry.id);
  await until(() => resumed.output().includes('Waiting for integration '));
  assert.equal(resumed.child.exitCode, null);
  assert.equal(queue(f.main).length, 2);
  fs.writeFileSync(path.join(f.root, 'release'), 'go');
  const result = await resumed.done;
  assert.equal(result.code, 0, result.output);
  const outcome = JSON.parse(result.output.trim().split('\n').at(-1));
  assert.equal(outcome.id, entry.id);
  assert.equal(outcome.state, 'succeeded');
  assert.equal(outcome.sourceSha, entry.sourceSha);
  assert.equal(command(f.main, 'ls-remote', 'origin', 'refs/heads/main'), `${outcome.sha}\trefs/heads/main`);
  assert.deepEqual(f.events(), ['codex/one', 'codex/two']);
  assert.deepEqual(queue(f.main), []);
});

test('wait propagates terminal failures and unknown tickets without a new worker', async t => {
  const f = fixture(t), cwd = f.branch('failure');
  fs.writeFileSync(path.join(f.root, 'fail'), 'fail CI');
  const failed = await f.launch(cwd, '--wait', '--tag', 'v9.9.8').done;
  assert.equal(failed.code, 1, failed.output);
  const outcome = JSON.parse(failed.output.trim().split('\n').at(-1));
  assert.equal(outcome.state, 'failed');
  assert.equal(outcome.tag, 'v9.9.8');
  assert.equal(outcome.remoteCleanupSha, outcome.sha);
  const refused = await f.launch(f.main, '--retry-cleanup', outcome.id).done;
  assert.equal(refused.code, 1);
  assert.match(refused.output, /Cannot confirm the integrated commit/);
  assert.equal(command(f.main, 'ls-remote', '--refs', 'origin', 'refs/heads/codex/failure'),
    `${outcome.sha}\trefs/heads/codex/failure`);
  const observed = await f.launch(f.main, '--wait', outcome.id).done;
  assert.equal(observed.code, 1, observed.output);
  assert.deepEqual(JSON.parse(observed.output), outcome);
  const missing = await f.launch(f.main, '--wait', '999999999999').done;
  assert.equal(missing.code, 1, missing.output);
  assert.equal(JSON.parse(missing.output).state, 'unknown');
  assert.deepEqual(f.events(), ['codex/failure']);
  assert.deepEqual(queue(f.main), []);
});

test('explicit foreground waits for the worker and propagates its failure', async t => {
  const f = fixture(t), cwd = f.branch('one');
  const running = f.launch(cwd, '--foreground');
  await until(() => f.events().length === 1);
  assert.equal(running.child.exitCode, null, 'foreground remains attached while CI is held');
  fs.writeFileSync(path.join(f.root, 'release'), 'go');
  const completed = await running.done;
  assert.equal(completed.code, 0, completed.output);
  fs.writeFileSync(path.join(f.root, 'fail'), 'fail CI');
  const failed = await f.launch(f.branch('failure'), '--foreground').done;
  assert.notEqual(failed.code, 0);
  assert.match(failed.output, /failed/);
});

test('conflicting launch modes refuse before admission', async t => {
  const f = fixture(t), cwd = f.branch('modes');
  for (const args of [['--foreground', '--background'], ['--background', '--foreground']]) {
    const refused = await f.launch(cwd, ...args).done;
    assert.notEqual(refused.code, 0); assert.match(refused.output, /Use git:integrate/);
  }
  assert.deepEqual(queue(cwd), []); assert.deepEqual(f.events(), []);
});

test('settled launch observations request outcome review without claiming a scheduled wake', () => {
  for (const state of ['succeeded', 'failed', 'interrupted', 'recovery_required', 'recovered', 'unknown']) {
    const value = integrationLaunchResult({id: '000000000001', state}, '/canonical');
    assert.equal(value.followUp.action, 'review_integration_result');
    assert.equal(value.followUp.intervalMinutes, undefined);
    assert.equal(value.followUp.schedulingState, undefined);
  }
});

test('background failure retains a private terminal result without assuming ticket disappearance is success', async t => {
  const f = fixture(t), cwd = f.branch('failure'), before = command(f.main, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(f.root, 'fail'), 'fail CI');
  const launched = await f.launch(cwd, '--background').done;
  assert.equal(launched.code, 0, launched.output);
  const {id} = JSON.parse(launched.output);
  await until(() => status(f.main, id).state === 'failed');
  assert.deepEqual(queue(cwd), []); assert.equal(command(f.main, 'rev-parse', 'HEAD'), before);
  const file = path.join(f.main, '.git/trelio-git-coordination/results', id + '.json');
  fs.chmodSync(file, 0o644); assert.throws(() => status(f.main, id), /Unsafe coordination/);
  fs.chmodSync(file, 0o600);
  const saved = fs.readFileSync(file); fs.writeFileSync(file, '{}');
  assert.throws(() => status(f.main, id), /Invalid coordination result/); fs.writeFileSync(file, saved);
});

test('killed background owner stays fenced until exact dead-group recovery, without replacement', async t => {
  const f = fixture(t), cwd = f.branch('one');
  const launched = await f.launch(cwd, '--background').done;
  assert.equal(launched.code, 0, launched.output);
  const entry = JSON.parse(launched.output);
  await until(() => f.events().length === 1);
  process.kill(entry.pid, 'SIGKILL');
  await until(() => status(cwd, entry.id).state === 'recovery_required');
  await assert.rejects(recover(cwd, entry.id), /live owner/);
  const duplicate = await f.launch(cwd, '--background').done;
  assert.notEqual(duplicate.code, 0); assert.match(duplicate.output, /needs recovery/);
  process.kill(-entry.pgid, 'SIGKILL'); await delay(100);
  await recover(cwd, entry.id);
  assert.equal(status(f.main, entry.id).state, 'recovered');
});

test('real linked worktrees serialize preparation/CI/push and rebase only after predecessor', async t => {
  const f = fixture(t), one = f.branch('one'), two = f.branch('two');
  const first = f.start(one); await until(() => f.events().length === 1);
  const second = f.start(two); await until(() => queue(one).length === 2);
  assert.deepEqual(f.events(), ['codex/one']);
  assert.throws(() => assertPush(two, command(two, 'rev-parse', 'HEAD')), /FIFO owner/);
  fs.writeFileSync(path.join(f.root, 'release'), 'go');
  assert.equal((await first.done).code, 0);
  const result = await second.done; assert.equal(result.code, 0, result.output);
  assert.deepEqual(f.events(), ['codex/one', 'codex/two']);
  assert.equal(command(two, 'show', 'HEAD:one.txt'), 'one');
  assert.deepEqual(queue(two), []);
});

test('only an unclaimed release yields to new main work and shares its exact result', async t => {
  const f = fixture(t), one = f.branch('one'), release = f.branch('release-task'), two = f.branch('two');
  const other = f.branch('other'), sourceSha = command(release, 'rev-parse', 'HEAD');
  const observer = path.join(f.root, 'observer');
  command(f.main, 'worktree', 'add', '-b', 'codex/observer', observer, sourceSha);
  const first = f.start(one);
  await until(() => f.events().length === 1);
  const launched = await f.launch(release, '--tag', 'v9.9.9').done;
  assert.equal(launched.code, 0, launched.output);
  const ticket = JSON.parse(launched.output);
  assert.equal(ticket.deferredRelease, true);
  assert.equal(f.events().length, 1);
  assert.throws(() => assertPush(release, sourceSha, 'v9.9.9'), /requires the verified live FIFO owner/);

  const joined = f.launch(observer, '--wait', '--tag', 'v9.9.9');
  await until(() => joined.output().includes(`Waiting for integration ${ticket.id}`));
  const second = f.start(two);
  await until(() => queue(f.main).length === 3);
  assert.deepEqual(queue(f.main).map(entry => entry.branch), ['codex/one', 'codex/two', 'codex/release-task']);
  const conflict = await f.launch(other, '--wait', '--tag', 'v9.9.9').done;
  assert.equal(conflict.code, 1, conflict.output);
  assert.match(conflict.output, /already has candidate .* before CI/);
  assert.equal(queue(f.main).length, 3);

  // Require an observable release CI start before enqueueing the next task.
  // This proves that a claimed release stays ahead of a later main integration.
  fs.writeFileSync(path.join(f.root, 'hold-release'), 'hold');
  fs.writeFileSync(path.join(f.root, 'release'), 'go');
  assert.equal((await first.done).code, 0);
  assert.equal((await second.done).code, 0);
  await until(() => f.events().includes('codex/release-task'));
  const third = f.start(other);
  await until(() => queue(f.main).length === 2);
  assert.deepEqual(queue(f.main).map(entry => entry.branch), ['codex/release-task', 'codex/other']);
  const late = await f.launch(observer, '--wait', '--tag', 'v9.9.9').done;
  assert.equal(late.code, 1, late.output);
  assert.match(late.output, /already has candidate/);
  fs.rmSync(path.join(f.root, 'hold-release'));
  const shared = await joined.done;
  assert.equal(shared.code, 3, shared.output);
  const outcome = JSON.parse(shared.output.trim().split('\n').at(-1));
  assert.equal(outcome.releaseRole, 'observer');
  assert.equal(outcome.id, ticket.id);
  assert.equal(outcome.state, 'succeeded');
  assert.equal(outcome.sha, command(f.main, 'rev-parse', 'v9.9.9^{}'));
  assert.equal(command(f.main, 'show', 'v9.9.9:two.txt'), 'two');
  assert.equal(command(observer, 'rev-parse', 'HEAD'), sourceSha);
  assert.equal((await third.done).code, 0);
  assert.deepEqual(f.events(), ['codex/one', 'codex/two', 'codex/release-task', 'codex/other']);
});

test('an integrated release resumes the same CI and tags the fixed source while main advances', async t => {
  const f = fixture(t, {releaseTagOnly: true}), release = f.branch('release-task');
  const tag = 'v9.9.9', sha = command(release, 'rev-parse', 'HEAD');
  const premature = await f.start(release, '--tag', tag).done;
  assert.equal(premature.code, 1, premature.output);
  assert.match(premature.output, /integrate it before starting the release/);
  assert.deepEqual(f.events(), []);
  const integrated = await f.start(release).done;
  assert.equal(integrated.code, 0, integrated.output);

  const lostResponse = path.join(f.root, 'lost-dispatch-response');
  fs.writeFileSync(lostResponse, '');
  const interrupted = await f.start(release, '--tag', tag).done;
  assert.equal(interrupted.code, 1, interrupted.output);
  assert.match(interrupted.output, /lost CI response/);
  const pinned = readPinnedRelease(release, tag);
  assert.equal(pinned.sha, sha);
  assert.equal(pinned.dispatchRequested, true);
  assert.equal(pinned.runId, undefined);
  fs.rmSync(lostResponse);

  const hold = path.join(f.root, 'hold-release');
  fs.writeFileSync(hold, '');
  const resumed = f.start(release, '--tag', tag);
  await until(() => f.events().length === 2);
  assert.equal(readPinnedRelease(release, tag).runId, 12345);
  const cleanup = (...args) => spawnSync(process.execPath, [path.join(source, 'git-finish-worktree.mjs'), ...args],
    {cwd: f.main, encoding: 'utf8'});
  const audit = cleanup('--check', '--no-fetch');
  assert.equal(audit.status, 0, audit.stderr);
  const cleanupRelease = cleanup('--dry-run', '--no-fetch', release);
  assert.notEqual(cleanupRelease.status, 0);
  assert.match(cleanupRelease.stderr, /worktree удерживается Git lock/u);
  const next = f.branch('next');
  const nextSha = command(next, 'rev-parse', 'HEAD');
  const advanced = f.start(next);
  await until(() => command(f.main, 'rev-parse', 'HEAD') === nextSha);
  const advancedResult = await advanced.done;
  assert.equal(advancedResult.code, 0, advancedResult.output);
  assert.equal(queue(f.main)[0].tagOnly, true);
  fs.rmSync(hold);
  const published = await resumed.done;
  assert.equal(published.code, 0, published.output);
  assert.equal(command(f.remote, 'rev-parse', 'main'), nextSha);
  assert.equal(command(f.remote, 'rev-parse', `refs/tags/${tag}^{}`), sha);
  assert.equal(command(f.remote, 'for-each-ref', '--format=%(contents:trailers:key=Trelio-CI-Run,valueonly)', `refs/tags/${tag}`).trim(), '12345');
  assert.equal(fs.readFileSync(path.join(f.root, 'release-dispatches'), 'utf8'), tag + '\n');
  assert.equal(command(release, 'rev-parse', 'HEAD'), sha);
  const after = cleanup('--dry-run', '--no-fetch', release);
  assert.equal(after.status, 0, after.stderr);
  assert.deepEqual(queue(f.main), []);
});

test('exact recovery releases a dead waiting release without skipping ordinary work', async t => {
  const f = fixture(t), one = f.branch('one'), release = f.branch('waiting-release');
  const first = f.start(one);
  await until(() => f.events().length === 1);
  const waiting = f.start(release, '--tag', 'v9.9.9');
  await until(() => queue(f.main).some(entry => entry.deferredRelease));
  const [, ticket] = queue(f.main);
  await assert.rejects(recover(f.main, ticket.id), /live owner/);
  process.kill(-ticket.pgid, 'SIGKILL');
  await waiting.done;
  assert.equal(status(f.main, ticket.id).state, 'recovery_required');
  await recover(f.main, ticket.id);
  assert.equal(status(f.main, ticket.id).state, 'recovered');
  assert.equal(queue(f.main).length, 1);
  fs.writeFileSync(path.join(f.root, 'release'), 'go');
  const completed = await first.done;
  assert.equal(completed.code, 0, completed.output);
  assert.deepEqual(f.events(), ['codex/one']);
  assert.equal(command(f.main, 'ls-remote', '--refs', 'origin', 'refs/tags/v9.9.9'), '');
});

test('an already occupied version fails before CI, with no source/tag overwrite', async t => {
  const f = fixture(t), cwd = f.branch('version');
  command(cwd, 'tag', 'v9.9.9'); command(cwd, 'push', 'origin', 'refs/tags/v9.9.9');
  const result = await f.start(cwd, '--tag', 'v9.9.9').done;
  assert.notEqual(result.code, 0); assert.match(result.output, /before CI/); assert.deepEqual(f.events(), []);
  assert.deepEqual(queue(cwd), []);
});

test('ordinary predecessor exit between ticket read and process inventory is a handoff, not a dead owner', {timeout: 60_000}, async t => {
  const f = fixture(t), one = f.branch('one'), two = f.branch('two');
  const first = f.start(one); await until(() => f.events().length === 1);
  const bin = path.join(f.root, 'bin'), observed = path.join(f.root, 'handoff-observed.json');
  fs.mkdirSync(bin);
  // This fixture-only ps wrapper makes the real race deterministic. Only the
  // waiting synthetic worker releases its own predecessor's blocked CI. With
  // the production mutex held, predecessor settlement must wait for this short
  // observation; without it the ticket disappears before the process snapshot.
  // No process is killed and no production queue or repository is accessed.
  const helper = path.join(bin, 'handoff.mjs');
  fs.writeFileSync(helper, `import fs from 'node:fs'; import path from 'node:path';
const directory=${JSON.stringify(path.join(f.main, '.git', 'trelio-git-coordination'))};
const observed=${JSON.stringify(observed)};
const rows=fs.existsSync(directory)?fs.readdirSync(directory).filter(name=>/^\\d{12}\\.json$/u.test(name)).map(name=>JSON.parse(fs.readFileSync(path.join(directory,name),'utf8'))).sort((a,b)=>a.id.localeCompare(b.id)):[];
if(rows.length===2&&rows[1].pid===Number(process.argv[2])&&!fs.existsSync(observed)){
  fs.writeFileSync(observed,JSON.stringify({triggered:true}),{flag:'wx'});
  fs.writeFileSync(${JSON.stringify(path.join(f.root, 'release'))},'go');
  const predecessor=path.join(directory,rows[0].id+'.json'), deadline=Date.now()+1500;
  while(fs.existsSync(predecessor)&&Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,10));
  const removed=!fs.existsSync(predecessor);
  if(removed) await new Promise(resolve=>setTimeout(resolve,100));
  fs.writeFileSync(observed,JSON.stringify({triggered:true,removedBeforeInventory:removed}));
}
`, {mode: 0o600});
  // exec preserves the actual ps PID; a second resident wrapper process would
  // itself look like a live descendant to the coordinator's strict cleanup.
  fs.writeFileSync(path.join(bin, 'ps'), `#!/bin/sh
"${process.execPath}" "${helper}" "$PPID" || exit $?
exec /bin/ps "$@"
`, {mode: 0o700});
  const originalPath = process.env.PATH;
  let second;
  try { process.env.PATH = bin + path.delimiter + originalPath; second = f.start(two); }
  finally { process.env.PATH = originalPath; }
  // A wrapper/setup failure must not leave our first synthetic CI blocked.
  second.done.finally(() => fs.writeFileSync(path.join(f.root, 'release'), 'go'));
  assert.equal((await first.done).code, 0);
  const result = await second.done; assert.equal(result.code, 0, result.output);
  assert.deepEqual(JSON.parse(fs.readFileSync(observed, 'utf8')),
    {triggered: true, removedBeforeInventory: false}, 'predecessor removal waits for the same inventory mutex');
  assert.deepEqual(f.events(), ['codex/one', 'codex/two']);
  assert.deepEqual(queue(two), []);
});

test('changed waiting candidate is retained without running its final CI', async t => {
  const f = fixture(t), one = f.branch('one'), two = f.branch('two');
  const first = f.start(one); await until(() => f.events().length === 1);
  const second = f.start(two); await until(() => queue(one).length === 2);
  fs.writeFileSync(path.join(two, 'extra.txt'), 'new commit'); command(two, 'add', '.'); command(two, 'commit', '-m', 'Изменить ожидающий SHA');
  fs.writeFileSync(path.join(f.root, 'release'), 'go'); await first.done;
  const result = await second.done;
  assert.notEqual(result.code, 0); assert.match(result.output, /source changed/); assert.deepEqual(f.events(), ['codex/one']);
  assert.equal(command(two, 'show', 'HEAD:extra.txt'), 'new commit');
});

test('recovery refuses live descendants after owner SIGKILL, then permits exact dead group', async t => {
  const f = fixture(t), one = f.branch('one'), running = f.start(one);
  await until(() => f.events().length === 1);
  const entry = queue(one)[0];
  await assert.rejects(recover(one, entry.id), /live owner/);
  process.kill(running.child.pid, 'SIGKILL'); await delay(100);
  await assert.rejects(recover(one, entry.id), /live owner/);
  process.kill(-running.child.pid, 'SIGKILL'); await running.done; await delay(100);
  await recover(one, entry.id); assert.deepEqual(queue(one), []);
});

test('capacity proof covers only an unassigned exact job, survives read-only release verification and never hides tests', async () => {
  const repo = 'fixture/skills', repository = {full_name: repo};
  const run = {id: 17, run_attempt: 2, status: 'completed', conclusion: 'failure', head_sha: 'a'.repeat(40),
    actor: {id: 23, type: 'User'}, repository, head_repository: repository};
  const native = {id: 10, run_id: 17, run_attempt: 2, head_sha: run.head_sha, name: 'Mac', status: 'completed',
    conclusion: 'cancelled', steps: [], labels: ['macos-latest'], runner_name: '', runner_id: 0, runner_group_id: 0,
    completed_at: '2026-01-01T09:00:00Z', check_run_url: 'https://api.github.com/repos/fixture/skills/check-runs/10'};
  const linux = {...native, id: 11, name: 'Linux', run_attempt: 1, runner_id: 5, conclusion: 'success', runner_group_name: 'GitHub Actions'};
  const note = {path: '.github', annotation_level: 'failure',
    message: 'The job was not acquired by Runner of type hosted even after multiple attempts'};
  const receipts = [], notes = [note];
  const options = {repo, run, names: ['Mac', 'Linux'], pages: [{jobs: [native, linux], total_count: 2}],
    supports: job => job.name === 'Mac',
    get: endpoint => {
      if (endpoint === 'repos/fixture/skills/check-runs/10/annotations?per_page=100') return notes;
      assert.equal(endpoint, 'repos/fixture/skills/commits/' + run.head_sha + '/statuses?per_page=100&page=1');
      return receipts;
    }};
  const verify = (changes = {}) => verifyCapacityJobs({...options, ...changes});
  await assert.rejects(verify(), /Missing local CI receipt/);
  await assert.rejects(verify({execute: () => { throw Error('failed local test'); }}), /failed local test/);
  await assert.rejects(verify({execute: () => {}}), /Unconfirmed/);
  const evidence = await verify({execute: (job, proof) => {
    assert.equal(job, native);
    receipts.push({...proof, state: 'success', creator: {id: 23}, created_at: '2026-01-01T09:01:00Z'});
  }});
  assert.deepEqual([...evidence], [10]);
  assert.deepEqual(await verify(), evidence);
  assert.throws(() => validateJobs(run, options.pages, options.names));
  for (const change of [{steps: [{}]}, {runner_id: 1}, {conclusion: 'failure'}, {runner_name: 'busy'},
    {labels: ['self-hosted']}, {check_run_url: 'https://example.org'}, {run_attempt: 1}]) {
    await assert.rejects(verify({pages: [{total_count: 2, jobs: [{...native, ...change}, linux]}]}));
  }
  for (const change of [{conclusion: 'failure'}, {conclusion: 'skipped'}, {runner_group_name: 'Other'}]) {
    await assert.rejects(verify({pages: [{total_count: 2, jobs: [native, {...linux, ...change}]}]}));
  }
  await assert.rejects(verify({run: {...run, head_repository: {full_name: 'untrusted/fork'}}}));
  const valid = receipts[0];
  for (const patch of [{creator: {id: 42}}, {state: 'failure'}, {context: 'old'}, {created_at: '2025-01-01'},
    {description: 'manual'}, {target_url: 'https://example.org'}]) {
    receipts[0] = {...valid, ...patch}; await assert.rejects(verify());
  }
  receipts[0] = valid;
  notes.push({...note, message: 'Cancelled by owner'});
  await assert.rejects(verify(), /shortage/);
  notes.splice(0);
  await assert.rejects(verify(), /shortage/);
});

test('hosted gate rejects missing/skipped required jobs, stale attempts and self-hosted', () => {
  const run = {id: 1, run_attempt: 2, head_sha: 'a'.repeat(40)};
  const job = {id: 3, run_id: 1, run_attempt: 2, head_sha: run.head_sha, name: 'Native Windows', status: 'completed', conclusion: 'success', runner_group_name: 'GitHub Actions'};
  const check = value => validateJobs(run, [{total_count: 1, jobs: [value]}], ['Native Windows']);
  check(job);
  for (const patch of [{run_attempt: 1}, {conclusion: 'skipped'}, {name: 'Unrelated'}, {runner_group_name: 'Private'}]) assert.throws(() => check({...job, ...patch}));
  assert.throws(() => validateJobs(run, [{total_count: 2, jobs: [job]}], ['Native Windows']));
});

test('a job-only rerun keeps other good jobs and supersedes the earlier failed job', () => {
  const run = {id: 5, run_attempt: 2, head_sha: 'a'.repeat(40)};
  const job = (id, name, attempt, conclusion) => ({id, name, run_id: 5, head_sha: run.head_sha,
    run_attempt: attempt, status: 'completed', conclusion, runner_group_name: 'GitHub Actions'});
  const mac = job(1, 'macOS', 1, 'success');
  const first = job(2, 'Windows', 1, 'failure');
  const retry = job(3, 'Windows', 2, 'success');
  const gate = jobs => validateJobs(run, [{total_count: jobs.length, jobs}], ['Windows', 'macOS']);
  assert.deepEqual(gate([retry, mac, first]), [retry, mac]);
  assert.throws(() => gate([mac, {...first, conclusion: 'success'}, {...retry, conclusion: 'failure'}]), /Unsuccessful/u);
  assert.throws(() => gate([mac, first, retry, {...retry, id: 4}]), /Ambiguous/u);
  assert.throws(() => gate([mac, {...first, head_sha: 'b'.repeat(40)}, retry]), /Wrong hosted job source/u);
});

test('CI waiting accepts only an explicit pending observation and stops at its original deadline', async () => {
  const options = {timeoutMs: fixtureProgressTimeoutMs, pollMs: 1, timeoutMessage: 'CI resource is still busy'};
  let calls = 0;
  await waitForCi({...options, observe: () => ++calls === 1 ? 'pending' : 'ready'});
  assert.equal(calls, 2);
  await assert.rejects(waitForCi({...options, timeoutMs: 0, observe: () => 'pending'}), /still busy/);
  await assert.rejects(waitForCi({...options, observe: () => { throw Error('Unverified owner'); }}), /Unverified owner/);
  await assert.rejects(waitForCi({...options, observe: () => undefined}), /Unexpected CI observation/);
});

test('already integrated release skips empty PR creation but still requires latest exact hosted proof', async t => {
  const f = fixture(t), cwd = f.main, sha = command(cwd, 'rev-parse', 'HEAD');
  // Only GitHub is synthetic. Real Git metadata identifies the exact integrated
  // SHA; the actual verifier still performs its complete CLI/API state machine.
  command(cwd, 'remote', 'set-url', 'origin', 'https://github.com/fixture/runtime.git');
  const bin = path.join(f.root, 'bin'), state = path.join(f.root, 'api-state.json');
  const jobQueries = path.join(f.root, 'job-queries');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs');
const s = JSON.parse(fs.readFileSync(${JSON.stringify(state)}, 'utf8'));
const [verb, endpoint] = process.argv.slice(2);
if (verb !== 'api' || endpoint.includes('/pulls?')) process.exit(90);
const run = {id: 5, run_attempt: 2, head_sha: ${JSON.stringify(sha)}, event: s.event ?? 'pull_request',
  repository: {full_name: 'fixture/runtime'}, path: '.github/workflows/check.yml',
  status: 'completed', conclusion: s.mode === 'failed' ? 'failure' : 'success'};
let result;
if (endpoint.includes('/workflows/')) {
  const runs = s.mode === 'missing' ? [] : s.mode === 'newer' ? [run, {...run, id: 6}] : [run];
  result = {total_count: runs.length, workflow_runs: runs};
}
else if (endpoint.includes('/jobs?')) {
  const params = new URLSearchParams(endpoint.split('?')[1]);
  const pageSize = Number(params.get('per_page'));
  if (params.get('filter') !== 'all') process.exit(92);
  const page = Number(params.get('page'));
  const offset = (page - 1) * pageSize;
  const split = ['split-job-pages', 'split-job-pages-failed'].includes(s.mode);
  if (split) {
    fs.appendFileSync(${JSON.stringify(jobQueries)}, pageSize + ':' + page + '\\n');
    // Both larger requests fail for the same unread offset. Page 1 was
    // received already and must not be discarded or requested again.
    if (offset >= 25 && pageSize > 1) {
      process.stdout.write('HTTP/2.0 502 Bad Gateway\\r\\n\\r\\n{}');
      process.exitCode = 1;
      return;
    }
  }
  if (page === 2 && ['temporary-jobs', 'denied-jobs'].includes(s.mode)) {
    const temporary = s.mode === 'temporary-jobs';
    fs.writeFileSync(${JSON.stringify(state)}, JSON.stringify({mode: 'success'}));
    process.stdout.write('HTTP/2.0 ' + (temporary ? '502 Bad Gateway' : '403 Forbidden') + '\\r\\n\\r\\n{}');
    process.exitCode = 1;
    return;
  }
  if (page === 2 && ['dial-timeout', 'other-dial-timeout', 'partial-dial-timeout'].includes(s.mode)) {
    fs.writeFileSync(${JSON.stringify(state)}, JSON.stringify({mode: 'success'}));
    const url = 'https://api.github.com/' + (s.mode === 'other-dial-timeout' ? 'repos/other/runtime' : endpoint);
    if (s.mode === 'partial-dial-timeout') process.stdout.write('HTTP/2.0 200 OK\\r\\n\\r\\n{');
    process.stderr.write('Get ' + JSON.stringify(url) + ': dial tcp 192.0.2.3:443: i/o timeout\\n');
    process.exitCode = 1;
    return;
  }
  // The required job comes on the second page. A partial inventory must not
  // substitute for the complete exact attempt, even if the workflow is green.
  const jobs = Array.from({length: 26}, (_, index) => ({id: 9 + index, run_id: 5,
    run_attempt: 2, head_sha: run.head_sha, name: index === 25 ? 'Required' : 'Other ' + index,
    status: 'completed', conclusion: s.mode === 'split-job-pages-failed' && index === 25 ? 'failure' : 'success',
    runner_group_name: 'GitHub Actions'}));
  result = {total_count: jobs.length,
    jobs: s.mode === 'truncated-jobs' && page === 2 ? [] : jobs.slice(offset, offset + pageSize)};
}
else if (endpoint.endsWith('/actions/runs/5')) result = run;
else process.exit(91);
process.stdout.write('HTTP/2.0 200 OK\\r\\n\\r\\n' + JSON.stringify(result));
`, {mode: 0o700});
  const originalPath = process.env.PATH;
  process.env.PATH = bin + path.delimiter + originalPath;
  try {
    let validated = 0, dispatched = 0;
    const verify = (timeoutMs = 0) => verifyHosted(cwd, sha, [{file: 'check.yml', jobs: ['Required']}],
      {prepare: true, timeoutMs, pollMs: 1, validate: () => { validated++; },
        dispatch: () => { dispatched++; }});
    fs.writeFileSync(state, JSON.stringify({mode: 'success'}));
    await verify();
    assert.equal(validated, 1, 'repository-specific receipt validation is still mandatory');
    for (const mode of ['missing', 'failed']) {
      fs.writeFileSync(state, JSON.stringify({mode}));
      await assert.rejects(verify(), mode === 'missing' ? /incomplete/ : /gate failed/);
    }
    fs.writeFileSync(state, JSON.stringify({mode: 'truncated-jobs'}));
    await assert.rejects(verify(), /Truncated hosted pagination/);
    assert.equal(validated, 1, 'main equality cannot substitute for successful evidence');
    fs.writeFileSync(state, JSON.stringify({mode: 'temporary-jobs'}));
    await verify(fixtureProgressTimeoutMs);
    assert.equal(validated, 2, 'a retry reads the entire exact attempt before validation');
    fs.writeFileSync(state, JSON.stringify({mode: 'denied-jobs'}));
    await assert.rejects(verify(fixtureProgressTimeoutMs), /Incomplete GitHub CI metadata/);
    assert.equal(validated, 2, 'access denial cannot become a successful retry');
    fs.writeFileSync(state, JSON.stringify({mode: 'dial-timeout'}));
    await verify(fixtureProgressTimeoutMs);
    assert.equal(validated, 3, 'a socket timeout still requires complete evidence');
    // A lost workflow-dispatch response keeps the original marker, and a
    // resumed exact run is read by ID even if a newer one now exists.
    const releaseEvent = 'workflow_dispatch';
    const pinned = {record: change => Object.assign(pinned, change)};
    const releaseGate = dispatch => verifyHosted(cwd, sha, [{file: 'check.yml', jobs: ['Required']}],
      {prepare: true, timeoutMs: 0, event: releaseEvent, pinnedRelease: pinned, dispatch});
    fs.writeFileSync(state, JSON.stringify({mode: 'missing', event: releaseEvent}));
    await assert.rejects(releaseGate(() => { throw Error('Synthetic dispatch response lost'); }), /response lost/);
    assert.equal(pinned.dispatchRequested, true);
    await assert.rejects(releaseGate(() => assert.fail('would dispatch twice')), /incomplete/);
    fs.writeFileSync(state, JSON.stringify({mode: 'success', event: releaseEvent}));
    await releaseGate();
    assert.equal(pinned.runId, 5);
    fs.writeFileSync(state, JSON.stringify({mode: 'newer', event: releaseEvent}));
    await releaseGate();

    for (const mode of ['other-dial-timeout', 'partial-dial-timeout']) {
      fs.writeFileSync(state, JSON.stringify({mode}));
      await assert.rejects(verify(fixtureProgressTimeoutMs), /Incomplete GitHub CI metadata/);
    }
    assert.equal(validated, 3, 'unrelated errors and partial responses stay closed');
    assert.equal(dispatched, 1, 'only the confirmed empty inventory can dispatch');
    fs.writeFileSync(state, JSON.stringify({mode: 'split-job-pages'}));
    await verify();
    assert.deepEqual(fs.readFileSync(jobQueries, 'utf8').trim().split('\n'), ['25:1', '25:2', '5:6', '1:26']);
    assert.equal(validated, 4, 'smaller pages still supply the complete exact attempt');
    fs.writeFileSync(state, JSON.stringify({mode: 'split-job-pages-failed'}));
    await assert.rejects(verify(), /Unsuccessful exact hosted job/);
    assert.equal(validated, 4, 'a failed required job on a smaller page still blocks publication');
  } finally { process.env.PATH = originalPath; }
});

// A long wait for a LIVE owner must not spend the short allowance for a later
// unpublished owner file. A normal mkdir/write or unlink/rmdir handoff has a
// brief ownerless interval, independently of how long the queue already waited.
// Exercise that interval in a disposable real Git repository, not the live lock.
for (const mode of ['late_publication', 'unchanged_ownerless']) test(`main mutex ownerless allowance belongs to its current directory (${mode})`, {timeout: 120_000}, async t => {
  const f = fixture(t), cwd = f.branch('ownerless'), directory = path.join(f.main, '.git', 'main.lock');
  const ready = path.join(f.root, 'ready'), gap = path.join(f.root, 'gap'), release = path.join(f.root, 'release');
  if (mode === 'late_publication') {
    const script = path.join(f.root, 'owner.mjs');
    fs.writeFileSync(script, `import fs from 'node:fs'; import os from 'node:os';
const directory=${JSON.stringify(directory)}, owner=directory+'/owner';
const value='operation=synthetic ownerless handoff\\npid='+process.pid+'\\nhost='+os.hostname()+'\\n';
fs.mkdirSync(directory,{mode:0o700});fs.writeFileSync(owner,value,{mode:0o600});
fs.writeFileSync(${JSON.stringify(ready)},'ready');
while(!fs.existsSync(${JSON.stringify(release)}))await new Promise(r=>setTimeout(r,10));
fs.unlinkSync(owner);fs.writeFileSync(${JSON.stringify(gap)},'gap');
await new Promise(r=>setTimeout(r,700));
fs.writeFileSync(owner,value,{mode:0o600});
await new Promise(r=>setTimeout(r,300));
fs.unlinkSync(owner);fs.rmdirSync(directory);
`, {mode: 0o600});
    const owner = spawn(process.execPath, [script], {stdio: 'ignore'});
    const done = new Promise(resolve => owner.once('close', resolve));
    t.after(async () => { owner.kill(); await done; });
    await until(() => fs.existsSync(ready));
  } else fs.mkdirSync(directory, {mode: 0o700});
  const identity = fs.lstatSync(directory, {bigint: true});
  const worker = f.start(cwd);
  if (mode === 'late_publication') {
    // The old implementation compared an ownerless observation against the
    // WHOLE mutex wait, so this later subsecond interval immediately failed.
    await delay(30_500);fs.writeFileSync(release, 'go');
    await until(() => fs.existsSync(gap));
  }
  const result = await worker.done;
  if (mode === 'late_publication') {
    assert.equal(result.code, 0, result.output);
    assert.deepEqual(f.events(), ['codex/ownerless']);
    assert.deepEqual(queue(cwd), []);
    assert.equal(fs.existsSync(directory), false);
  } else {
    assert.notEqual(result.code, 0);assert.match(result.output, /Main mutex has no owner/);
    const current = fs.lstatSync(directory, {bigint: true});
    assert.equal(current.ino, identity.ino);assert.equal(current.birthtimeNs, identity.birthtimeNs);
    assert.equal(fs.existsSync(path.join(directory, 'owner')), false);
    assert.deepEqual(f.events(), [], 'an unchanged ownerless claim never permits CI or lock removal');
  }
});

// The occupied short mutex may disappear normally AFTER its owner file is
// read but BEFORE the process snapshot. Make that exact observation ordering
// deterministic; no production process, queue or lock is involved.
// The replacement case waits for the first owner, then observes two handoffs
// in sequence. Leave a separate interval for repository setup and completion.
for(const mode of ['normal_release','normal_replacement','unchanged_dead'])test(`main mutex owner observation keeps its path identity (${mode})`, {timeout: 4 * fixtureProgressTimeoutMs},async t=>{
 const f=fixture(t),cwd=f.branch('mutex'),directory=path.join(f.main,'.git','main.lock');
 const ready=path.join(f.root,'owner-ready'),release=path.join(f.root,'owner-release'),observed=path.join(f.root,'mutex-observed');
 const activateSecond=path.join(f.root,'second-activate'),readySecond=path.join(f.root,'second-ready'),releaseSecond=path.join(f.root,'second-release');
 const ownerScript=path.join(f.root,'owner.mjs');
 fs.writeFileSync(ownerScript,`import fs from 'node:fs';import os from 'node:os';
const directory=${JSON.stringify(directory)},second=process.argv[2]==='second';
const release=second?${JSON.stringify(releaseSecond)}:${JSON.stringify(release)};
if(second)while(!fs.existsSync(${JSON.stringify(activateSecond)}))await new Promise(r=>setTimeout(r,5));
fs.mkdirSync(directory,{mode:0o700});fs.writeFileSync(directory+'/owner','operation=synthetic mutex\\npid='+process.pid+'\\nhost='+os.hostname()+'\\n',{mode:0o600});
fs.writeFileSync(second?${JSON.stringify(readySecond)}:${JSON.stringify(ready)},'ready');
if(${JSON.stringify(mode)}==='unchanged_dead')process.exit(0);
while(!fs.existsSync(release))await new Promise(r=>setTimeout(r,5));
fs.unlinkSync(directory+'/owner');fs.rmdirSync(directory);
`,{mode:0o600});
 const owner=spawn(process.execPath,[ownerScript],{stdio:'ignore'}),ownerDone=new Promise(resolve=>owner.once('close',resolve));
 let successor,successorDone;
 if(mode==='normal_replacement'){
  successor=spawn(process.execPath,[ownerScript,'second'],{stdio:'ignore'});
  successorDone=new Promise(resolve=>successor.once('close',resolve));
 }
 t.after(async()=>{try{owner.kill();successor?.kill();}catch{}await ownerDone;if(successorDone)await successorDone;});
 await until(()=>fs.existsSync(ready));
 const contents=fs.readFileSync(path.join(directory,'owner'),'utf8');
 if(mode==='unchanged_dead')await ownerDone;
 const bin=path.join(f.root,'bin');fs.mkdirSync(bin);
 const helper=path.join(bin,'observe.mjs');
 fs.writeFileSync(helper,`import fs from 'node:fs';
const observed=${JSON.stringify(observed)},release=${JSON.stringify(release)},directory=${JSON.stringify(directory)},counter=observed+'.count';
const activateSecond=${JSON.stringify(activateSecond)},readySecond=${JSON.stringify(readySecond)},releaseSecond=${JSON.stringify(releaseSecond)};
const count=(fs.existsSync(counter)?Number(fs.readFileSync(counter,'utf8')):0)+1;fs.writeFileSync(counter,String(count));
// The first inventory verifies the worker's own isolated process group.
// The SECOND runs only after the occupied mutex owner has been read.
if(count===2&&!fs.existsSync(observed)){
 fs.writeFileSync(observed,'observed',{flag:'wx'});
 if(${JSON.stringify(mode)}!=='unchanged_dead'){
  fs.writeFileSync(release,'go');const deadline=Date.now()+${fixtureProgressTimeoutMs};
  while(fs.existsSync(directory)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
  if(fs.existsSync(directory))throw Error('synthetic owner did not release its own mutex');
  if(${JSON.stringify(mode)}==='normal_replacement'){
   fs.writeFileSync(activateSecond,'go');
   while(!fs.existsSync(readySecond)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
   if(!fs.existsSync(readySecond))throw Error('synthetic successor did not publish its own mutex');
  }
  await new Promise(r=>setTimeout(r,100));
 }
}else if(count===3&&${JSON.stringify(mode)}==='normal_replacement'){
 fs.writeFileSync(releaseSecond,'go');const deadline=Date.now()+${fixtureProgressTimeoutMs};
 while(fs.existsSync(directory)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
 if(fs.existsSync(directory))throw Error('synthetic successor did not release its own mutex');
 await new Promise(r=>setTimeout(r,100));
}

`,{mode:0o600});
 fs.writeFileSync(path.join(bin,'ps'),`#!/bin/sh\n"${process.execPath}" "${helper}" || exit $?\nexec /bin/ps "$@"\n`,{mode:0o700});
 const originalPath=process.env.PATH;let worker;
 try{process.env.PATH=bin+path.delimiter+originalPath;worker=f.start(cwd);}finally{process.env.PATH=originalPath;}
 const result=await worker.done;assert.equal(fs.readFileSync(observed,'utf8'),'observed');
 if(mode!=='unchanged_dead'){
  assert.equal(result.code,0,result.output);assert.equal(await ownerDone,0);if(successorDone)assert.equal(await successorDone,0);assert.deepEqual(f.events(),['codex/mutex']);
  assert.equal(fs.existsSync(directory),false);assert.deepEqual(queue(cwd),[]);
 }else{
  assert.notEqual(result.code,0);assert.match(result.output,/owner is not confirmed live/);
  assert.equal(fs.readFileSync(path.join(directory,'owner'),'utf8'),contents,'unchanged dead mutex is never stolen or cleared');
  assert.deepEqual(f.events(),[]);
 }
});
