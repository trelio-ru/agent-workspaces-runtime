import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertIntelHost, macHostTests, runMacHost } from './runtime-macos-host.mjs';
import { localGuard, parseRuntimeCiDiff, planRuntimeCi, readRuntimeCiPlan, selectRuntimeCiRun,
  verifyRuntimeCiGate, requiredRuntimeCiJobs, RUNTIME_CI_SUITES } from './runtime-ci-plan.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseSha = 'a'.repeat(40), headSha = 'b'.repeat(40);
const sourcePath = 'host-runtime/scripts/trelio-workspace-files.mjs';
const modified = name => ({path: name, status: 'M', oldMode: '100644', newMode: '100644', oldOid: baseSha, newOid: headSha});
const plan = (changes = [modified(sourcePath)], readSource = () => 'import fs from "node:fs";\nconst value = 1;') =>
  planRuntimeCi({baseSha, headSha, changes, readSource});
const time = minute => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const jobsFor = profile => requiredRuntimeCiJobs(profile).map((name, index) => {
  const started = name === 'Runtime CI plan' ? 0 : name === 'Build native Windows private worker' ? 2 : 4 + index;
  return {id: index + 1, run_id: 50, run_attempt: 2, head_sha: headSha, name, status: 'completed', conclusion: 'success',
    runner_id: index + 10, started_at: time(started), completed_at: time(started + 1)};
});
const setup = (selected = plan()) => ({receipt: {...selected, runId: 50, runAttempt: 2, event: 'pull_request', pullRequestNumber: 7}, recomputedPlan: selected,
  selection: {runId: 50, runAttempt: 2, headSha, event: 'pull_request'},
  jobsPages: [{jobs: jobsFor(selected.profile), total_count: requiredRuntimeCiJobs(selected.profile).length}]});

test('local release evidence is scoped to the Intel host consumer, never a desktop or producer', () => {
  const state = setup();
  state.selection.event = state.receipt.event = 'workflow_dispatch';
  delete state.receipt.pullRequestNumber;
  const jobs = state.jobsPages[0].jobs;
  const host = jobs.find(job => job.name === 'Runtime tests (macos-15-intel)');
  Object.assign(host, {labels: ['macos-15-intel'], conclusion: 'cancelled'});
  assert.equal(localGuard.supports(host), true);
  assert.throws(() => verifyRuntimeCiGate(state));
  state.localJobs = new Set([host.id]);
  assert.equal(verifyRuntimeCiGate(state).workerArtifact, 'windows-private-worker-a2');
  for (const labels of [['macos-latest'], ['self-hosted'], ['macos-15-intel', 'x64']]) {
    assert.equal(localGuard.supports({...host, labels}), false);
  }
  for (const other of jobs.filter(job => job !== host)) {
    assert.equal(localGuard.supports({...other, labels: host.labels}), false, other.name);
    const broken = structuredClone(state);
    const sibling = broken.jobsPages[0].jobs.find(job => job.id === other.id);
    Object.assign(sibling, {labels: host.labels, conclusion: 'cancelled'});
    broken.localJobs.add(sibling.id);
    assert.throws(() => verifyRuntimeCiGate(broken), other.name);
  }
  for (const patch of [{conclusion: 'failure'}, {run_attempt: 1}]) {
    const broken = structuredClone(state);
    Object.assign(broken.jobsPages[0].jobs.find(job => job.id === host.id), patch);
    assert.throws(() => verifyRuntimeCiGate(broken));
  }
});

test('the Intel host adapter checks physical hardware, runs every direct suite, and compares both builds', async () => {
  const intel = {platform: 'darwin', arch: 'x64', version: '15.7.1', hardware: 'x86_64', translated: ''};
  assert.doesNotThrow(() => assertIntelHost(intel));
  for (const patch of [{platform: 'linux'}, {arch: 'arm64'}, {version: '26.1'}, {hardware: 'arm64'}, {translated: '1'}]) {
    assert.throws(() => assertIntelHost({...intel, ...patch}));
  }
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/runtime-tests.yml'), 'utf8');
  const files = fs.readdirSync(path.join(root, 'tests'));
  const suites = macHostTests(workflow, files);
  assert.deepEqual(macHostTests(workflow.replace(/\r?\n/gu, '\r\n'), files), suites);
  for (const [before, after] of [['npm run worktree:bootstrap', 'npm run alternate-bootstrap'],
    ['- name: Run host runtime tests', '- run: npm run extra-check\n      - name: Run host runtime tests'],
    ['cmp "$RUNNER_TEMP/runtime-a.skillpkg"', 'diff "$RUNNER_TEMP/runtime-a.skillpkg"']]) {
    assert.throws(() => macHostTests(workflow.replaceAll(before, after), files));
  }
  const required = '          node tests/trelio-workspace.test.mjs';
  for (const replacement of ['', required + '\n' + required, '          node tests/trelio-workspace.test.mjs --test-name-pattern filtered']) {
    assert.throws(() => macHostTests(workflow.replace(required, replacement), files));
  }
  const output = [], workerArtifact = 'windows-private-worker-a1';
  const job = {name: 'Runtime tests (macos-15-intel)', labels: ['macos-15-intel'], run_id: 3, run_attempt: 2, head_sha: headSha};
  const run = {id: 3, run_attempt: 2, head_sha: headSha, repository: {full_name: 'trelio-ru/agent-workspaces-runtime'},
    event: 'workflow_dispatch', path: '.github/workflows/runtime-tests.yml'};
  const context = {job, run, root: '/temporary', source: root, cwd: '/release', command: (cmd, args, env) => {
    assert.equal(env.TRELIO_AGENT_SKILLS_ROOT, path.join(root, '_contracts/agent-skills'));
    assert.equal(env.TRELIO_VISUAL_NATIVE_TEST, undefined);
    output.push([cmd, ...args]);
  }};
  const checks = {verifyHost: () => assertIntelHost(intel), installWorker: inputs => {
    assert.equal(inputs.run, run);
    assert.equal(inputs.workerArtifact, workerArtifact);
  }};
  await assert.rejects(runMacHost({...context, run: {...run, head_sha: baseSha}}, workerArtifact, checks));
  await assert.rejects(runMacHost(context, workerArtifact, {...checks, verifyHost: () => assertIntelHost({...intel, arch: 'arm64'})}));
  assert.deepEqual(output, []);
  await runMacHost(context, workerArtifact, checks);
  assert.ok(output[0][2].includes('22.23.2'));
  assert.ok(output.some(row => row.includes('101dbe178690d40e1685b511f0a72787133762a2')));
  assert.ok(output.some(row => row.includes('https://github.com/trelio-ru/agent-workspaces.git')));
  assert.ok(output.some(row => row.includes('worktree:bootstrap')));
  assert.ok(output.some(row => row.includes('tests/fixtures/deepseek-native')));
  assert.ok(output.some(row => row.includes('check:dependencies')));
  assert.deepEqual(output.filter(row => row[0] === 'node' && row.length === 2).map(row => row[1]), suites);
  const packages = ['runtime-a.skillpkg', 'runtime-b.skillpkg'].map(name => path.join(context.root, name));
  assert.deepEqual(output.slice(-3), [...packages.map(file =>
    ['node', 'scripts/build-host-runtime-package.mjs', '--runtime-version', '0.0.0', '--output', file]), ['cmp', ...packages]]);
});

test('unknown/shared/native/crypto/hook/transport/CI/runtime instructions always retain full gate', () => {
  for (const name of [ 'host-runtime/scripts/trelio-company-encryption.mjs',
    'host-runtime/scripts/trelio-workspace.mjs', 'host-runtime/scripts/native-private-process/PrivateProcess.cpp',
    'host-runtime/scripts/instructions.md', 'host-runtime/scripts/visual-browser-dependencies/package-lock.json',
    'scripts/runtime-ci-plan.mjs', '.github/workflows/runtime-tests.yml', '.github/scripts/fixture.ps1',
    'package-lock.json', 'tests/test-layout.mjs', 'unclassified-file']) {
    const selected = plan([modified(sourcePath), modified(name)]);
    assert.equal(selected.profile, 'full', name);
    assert.ok(selected.requiredJobs.includes('Native visual browser (windows-latest, extension)'), name);
  }
  for (const changes of [[], [modified('AGENTS.md')], [modified('docs/runtime-ci.md')],
    [modified('tests/trelio-workspace.test.mjs')]]) assert.equal(plan(changes).profile, 'full');
});

test('any structural change or changed import is full, even with an allowlisted destination', () => {
  for (const status of ['A', 'D', 'R', 'C', 'T', 'U']) assert.equal(plan([{...modified(sourcePath), status}]).profile, 'full');
  assert.equal(plan([{...modified(sourcePath), newMode: '100755'}]).profile, 'full');
  assert.equal(plan([{...modified(sourcePath), oldMode: '120000'}]).profile, 'full');
  for (const after of ['import fs from "node:path";\nconst value=1;', 'import fs from "node:fs";\nawait import("new-security-module");']) {
    assert.equal(plan(undefined, revision => revision === baseSha ? 'import fs from "node:fs";\nconst value=1;' : after).profile, 'full');
  }
});

test('raw diff requires complete bounded modes, IDs and NUL records, never a partial path inventory', () => {
  const raw = `:100644 100644 ${baseSha} ${headSha} M\0${sourcePath}\0`;
  assert.deepEqual(parseRuntimeCiDiff(raw), [modified(sourcePath)]);
  assert.deepEqual(parseRuntimeCiDiff(''), []);
  for (const bad of [raw.slice(0, -1), raw + 'partial', raw.replace('100644', 'bad'), raw.replace(sourcePath, '../escape'),
    raw.replace(sourcePath, 'tests/line\nname'), 'x'.repeat(4 * 1024 * 1024 + 1)]) assert.throws(() => parseRuntimeCiDiff(bad));
});

test('complete Git tree diff sees hidden shared changes, rename/delete/mode and stale branch base', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-ci-diff-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const git = (...args) => {const result = spawnSync('git', ['-C', directory, ...args], {encoding: 'utf8'});
    assert.equal(result.status, 0, result.stderr); return result.stdout.trim();};
  const write = (name, text) => {fs.mkdirSync(path.dirname(path.join(directory, name)), {recursive: true}); fs.writeFileSync(path.join(directory, name), text);};
  const commit = message => {git('add', '-A'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', message); return git('rev-parse', 'HEAD');};
  git('init', '-q'); write(sourcePath, 'import fs from "node:fs";\nconst value=1;');
  write('host-runtime/scripts/trelio-workspace.mjs', 'shared-old'); const base = commit('base');
  write(sourcePath, 'import fs from "node:fs";\nconst value=2;'); const narrow = commit('shared');
  assert.equal(readRuntimeCiPlan({repository: directory, baseSha: base, headSha: narrow}).profile, 'full');
  // Real Git trace exits successfully while emitting metadata on stderr. The
  // planner must refuse that incomplete channel, not silently certify a diff.
  const previousTrace = process.env.GIT_TRACE;
  process.env.GIT_TRACE = '1';
  try {
    assert.throws(() => readRuntimeCiPlan({repository: directory, baseSha: base, headSha: narrow}), /complete CI Git evidence/u);
  } finally {
    if (previousTrace === undefined) delete process.env.GIT_TRACE;
    else process.env.GIT_TRACE = previousTrace;
  }
  write('host-runtime/scripts/trelio-workspace.mjs', 'shared-new'); const broad = commit('shared');
  assert.equal(readRuntimeCiPlan({repository: directory, baseSha: base, headSha: broad}).profile, 'full');
  // Comparing base..head, rather than a merge-base/path-filter, also sees a
  // shared base change absent from the proposed old branch tree.
  assert.equal(readRuntimeCiPlan({repository: directory, baseSha: broad, headSha: narrow}).profile, 'full');
  fs.renameSync(path.join(directory, sourcePath), path.join(directory, 'renamed.mjs')); const renamed = commit('rename');
  assert.equal(readRuntimeCiPlan({repository: directory, baseSha: broad, headSha: renamed}).profile, 'full');
  assert.throws(() => readRuntimeCiPlan({repository: directory, baseSha: '0'.repeat(40), headSha: renamed}));
});

test('tag gate accepts every required result, never workflow success alone', () => {
  for (const profile of [plan(), plan([modified('scripts/runtime-ci-plan.mjs')])]) {
    const state = setup(profile);
    assert.equal(verifyRuntimeCiGate(state).profile, profile.profile);
    for (let index = 0; index < state.jobsPages[0].jobs.length; index++) {
      for (const conclusion of ['skipped', 'failure', 'cancelled', null]) {
        const changed = structuredClone(state); changed.jobsPages[0].jobs[index].conclusion = conclusion;
        assert.throws(() => verifyRuntimeCiGate(changed), `${profile.profile}/${index}/${conclusion}`);
      }
    }
  }
  const narrow = setup(); narrow.jobsPages[0].jobs.push({id: 99, run_id: 50, run_attempt: 2, head_sha: headSha,
    name: 'Native visual browser', status: 'completed', conclusion: 'skipped'});
  narrow.jobsPages[0].total_count++;
  assert.equal(verifyRuntimeCiGate(narrow).profile, 'full');
});

test('tag gate rejects forged diff/profile, stale run/attempt/base/head and incomplete/duplicate jobs', () => {
  const variants = [
    state => state.receipt.runId++, state => state.receipt.runAttempt++,
    state => {state.receipt.baseSha = headSha;}, state => {state.receipt.headSha = baseSha;},
    state => {state.receipt.changesSha256 = '0'.repeat(64);}, state => {state.receipt.profile = 'incomplete';},
    state => {state.receipt.requiredJobs = [];}, state => {state.receipt.extra = true;},
    state => {state.selection.event = 'push';}, state => {state.receipt.event = 'push';},
    state => {state.receipt.pullRequestNumber = 0;},
    state => {state.jobsPages[0].total_count++;}, state => {state.jobsPages[0].jobs.pop();},
    state => {state.jobsPages[0].jobs[1].id = state.jobsPages[0].jobs[0].id;},
    state => {state.jobsPages[0].jobs[1].name = state.jobsPages[0].jobs[0].name;},
    state => {state.jobsPages[0].jobs[0].status = 'in_progress';},
    state => {state.jobsPages[0].jobs[0].run_id++;}, state => {state.jobsPages[0].jobs[0].run_attempt++;},
    state => {state.jobsPages[0].jobs[0].head_sha = baseSha;},
  ];
  for (const alter of variants) {const state = setup(); alter(state); assert.throws(() => verifyRuntimeCiGate(state));}
  const pages = setup(), jobs = pages.jobsPages[0].jobs;
  pages.jobsPages = [{total_count: jobs.length, jobs: jobs.slice(0, 3)}, {total_count: jobs.length, jobs: jobs.slice(3)}];
  assert.equal(verifyRuntimeCiGate(pages).runId, 50);
  pages.jobsPages[1].total_count++;
  assert.throws(() => verifyRuntimeCiGate(pages));
});

test('copied jobs with new IDs still bind to their original immutable plan and worker', () => {
  const state = setup(plan([modified('scripts/runtime-ci-plan.mjs')]));
  state.receipt.runAttempt = 1;
  const jobs = state.jobsPages[0].jobs;
  const failedName = 'Native visual browser (windows-11-arm, focus)';
  for (const job of jobs) job.run_attempt = 1;
  const failed = jobs.find(job => job.name === failedName);
  failed.conclusion = 'failure';
  // This is the actual GitHub all-attempts shape. Retained jobs have new IDs
  // and attempt numbers, but their original execution intervals and runner.
  jobs.push(...jobs.map((job, index) => ({...job, id: 700 + index, run_attempt: 2,
    ...(job === failed ? {conclusion: 'success', started_at: time(30), completed_at: time(31)} : {})})));
  state.jobsPages[0].total_count = jobs.length;
  assert.equal(verifyRuntimeCiGate(state).workerArtifact, 'windows-private-worker-a1');
  const rerunWorker = jobs.find(job => job.name === 'Build native Windows private worker' && job.run_attempt === 2);
  Object.assign(rerunWorker, {started_at: time(28), completed_at: time(29)});
  assert.throws(() => verifyRuntimeCiGate(state), /superseded CI inputs/u);
});

test('run selection needs exact successful PR source and repository even when merged PR metadata is empty', () => {
  const run = {id: 50, run_attempt: 2, head_sha: headSha, event: 'pull_request', status: 'completed', conclusion: 'success',
    repository: {full_name: 'trelio-ru/agent-workspaces-runtime'}, pull_requests: [{number: 7, base: {sha: baseSha}, head: {sha: headSha}}]};
  const target = {headSha, repository: run.repository.full_name};
  assert.deepEqual(selectRuntimeCiRun([{workflow_runs: [run]}], target), setup().selection);
  assert.deepEqual(selectRuntimeCiRun([{workflow_runs: [{...run, pull_requests: []}]}], target), setup().selection);
  const dispatched = {...run, event: 'workflow_dispatch'};
  const releaseTarget = {...target, event: 'workflow_dispatch'};
  assert.equal(selectRuntimeCiRun([{workflow_runs: [dispatched]}], releaseTarget).runId, run.id);
  assert.throws(() => selectRuntimeCiRun([{workflow_runs: [dispatched,
    {...dispatched, id: run.id + 1, conclusion: 'failure'}]}], releaseTarget), /successful hosted gate/u);
  const withNewerRun = [{workflow_runs: [dispatched, {...dispatched, id: run.id + 1, conclusion: 'failure'}]}];
  assert.equal(selectRuntimeCiRun(withNewerRun, {...releaseTarget, runId: run.id}).runId, run.id);
  assert.throws(() => selectRuntimeCiRun(withNewerRun, {...releaseTarget, runId: run.id + 1}), /successful hosted gate/u);
  assert.throws(() => selectRuntimeCiRun(withNewerRun, {...releaseTarget, runId: run.id + 2}), /successful hosted gate/u);
  for (const changed of [{head_sha: baseSha}, {event: 'push'}, {status: 'in_progress'}, {conclusion: 'failure'},
    {repository: {full_name: 'other/repository'}}, {run_attempt: 0}, {id: 0}])
    assert.throws(() => selectRuntimeCiRun([{workflow_runs: [{...run, ...changed}]}], target));
});

test('actual CLI creates and verifies an exact Git/run receipt; tampered source evidence fails without a release call', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-ci-receipt-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const head = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], {encoding: 'utf8'}).stdout.trim();
  const output = path.join(directory, 'ci-plan.json'), selectionPath = path.join(directory, 'selection.json');
  const jobsPath = path.join(directory, 'jobs.json'), outputs = path.join(directory, 'outputs');
  const invoke = args => spawnSync(process.execPath, [path.join(root, 'scripts/runtime-ci-plan.mjs'), ...args], {
    cwd: root, encoding: 'utf8', env: {...process.env, GITHUB_RUN_ID: '50', GITHUB_RUN_ATTEMPT: '2',
      GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_SHA: head, GITHUB_OUTPUT: outputs},
  });
  let result = invoke(['create', '--base', head, '--head', head, '--expected', head, '--output', output]);
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(fs.readFileSync(output, 'utf8'));
  const actionOutputs = new Map(fs.readFileSync(outputs, 'utf8').trimEnd().split('\n')
    .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  assert.equal(receipt.profile, 'full');
  assert.equal(actionOutputs.get('profile'), receipt.profile);
  const host = JSON.parse(actionOutputs.get('host_matrix')).include;
  const visual = JSON.parse(actionOutputs.get('visual_matrix')).include;
  assert.deepEqual(host.map(({os, name, suite}) => [os, name, suite]), [
    ['ubuntu-latest', 'Runtime tests (ubuntu-latest)', 'host'],
    ['macos-15-intel', 'Runtime tests (macos-15-intel)', 'host'],
  ]);
  // Assert the distribution independently of the manifest. Each original
  // fixture group runs exactly once in its OS's native-browser matrix.
  const parts = ['core', 'extension', 'session', 'focus'];
  for (const [os, expected] of [
    ['macos-15-intel', [['core', 'session', 'focus'], ['extension']]],
    ['windows-latest', [['core', 'session', 'focus'], ['extension']]],
    ['ubuntu-latest', [parts]],
    ['windows-11-arm', parts.map(part => [part])],
  ]) {
    assert.deepEqual(visual.filter(lane => lane.os === os).map(lane => parts.filter(part => lane[part])), expected, os);
  }
  assert.deepEqual([...new Set(visual.map(lane => lane.os))], ['macos-15-intel', 'windows-latest', 'ubuntu-latest', 'windows-11-arm']);
  const matrixNames = [...host, ...visual].map(lane => lane.name);
  assert.equal(new Set(matrixNames).size, matrixNames.length);
  assert.deepEqual(receipt.requiredJobs.filter(name => matrixNames.includes(name)), matrixNames);
  assert.deepEqual(RUNTIME_CI_SUITES, {
    'visual-extension': 'tests/trelio-visual-extension-browser.test.mjs',
  });
  assert.equal(invoke(['run-suite', '--name', 'unknown']).status, 1);
  fs.writeFileSync(selectionPath, JSON.stringify({runId: 50, runAttempt: 2, headSha: head, event: 'workflow_dispatch'}));
  const jobs = jobsFor('full').map(job => ({...job, head_sha: head}));
  fs.writeFileSync(jobsPath, JSON.stringify([{total_count: jobs.length, jobs}]));
  const args = ['verify', '--plan', output, '--selection', selectionPath, '--jobs', jobsPath, '--head', head];
  result = invoke(args); assert.equal(result.status, 0, result.stderr);
  receipt.changesSha256 = '0'.repeat(64); fs.writeFileSync(output, JSON.stringify(receipt));
  result = invoke(args); assert.equal(result.status, 1); assert.match(result.stderr, /complete exact Git diff/u);
});

test('workflow connects the planner, exact attempt artifact verification and selected Windows native boundaries', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/runtime-tests.yml'), 'utf8');
  // Both actual matrices and the gate must move together. A green result from
  // the old floating label must not satisfy the explicitly selected native OS.
  const visual = workflow.split('  visual-browser:\n')[1].split('  windows-private-build:\n')[0];
  const host = workflow.split('  node-tests:\n')[1].split('  windows-acl:\n')[0];
  for (const [block, output] of [[host, 'host_matrix'], [visual, 'visual_matrix']]) {
    assert.ok(workflow.includes(output + ': ${{ steps.plan.outputs.' + output + ' }}'));
    assert.ok(block.includes('matrix: ${{ fromJSON(needs.ci-plan.outputs.' + output + ') }}'));
    assert.ok(block.includes('name: ${{ matrix.name }}'));
    assert.match(block, /needs: \[ci-plan, windows-private-build\]/u);
  }
  // A dedicated job invokes the whole named suite. No per-test name filter
  // or surviving sibling job can stand in for that required result.
  for (const [suite, command] of [
    ['extension', 'node scripts/runtime-ci-plan.mjs run-suite --name visual-extension'],
    ['session', 'node tests/trelio-visual-session.test.mjs'],
    ['focus', 'node tests/trelio-visual-native-focus.test.mjs'],
  ]) {
    assert.ok(visual.includes(
      `if: runner.os != 'Linux' && matrix.${suite}\n        shell: bash\n        run: ${command}\n`));
  }
  const state = setup(plan([modified('.github/workflows/runtime-tests.yml')]));
  for (const job of state.jobsPages[0].jobs) job.name = job.name.replace('macos-15-intel', 'macos-latest');
  assert.throws(() => verifyRuntimeCiGate(state), /Incomplete exact CI gate/u);
  for (const lane of requiredRuntimeCiJobs('full').filter(name => name.includes('(windows-11-arm, '))) {
    const incomplete = setup(plan([modified('.github/workflows/runtime-tests.yml')]));
    incomplete.jobsPages[0].jobs.find(job => job.name === lane).name = 'Native visual browser (windows-11-arm)';
    assert.throws(() => verifyRuntimeCiGate(incomplete), {message: `Incomplete exact CI gate: ${lane}`});
  }
  for (const lane of ['Native visual browser (windows-latest, extension)',
    'Native visual browser (macos-15-intel, extension)']) {
    const incomplete = setup(plan([modified('.github/workflows/runtime-tests.yml')]));
    incomplete.jobsPages[0].jobs = incomplete.jobsPages[0].jobs.filter(job => job.name !== lane);
    incomplete.jobsPages[0].total_count--;
    assert.throws(() => verifyRuntimeCiGate(incomplete), {message: `Incomplete exact CI gate: ${lane}`});
  }
  assert.match(workflow, /RELEASE_BASE_SHA: \$\{\{ inputs\.base_sha \}\}/u);
  assert.match(workflow, /RELEASE_HEAD_SHA: \$\{\{ github\.sha \}\}/u);
  assert.match(workflow, /fetch-depth: 0/u);
  assert.match(workflow, /\/jobs\?filter=all&per_page=25/u);
  assert.match(workflow, /runtime-ci-plan\.mjs verify --plan/u);
  assert.match(workflow, /Run Windows hook timeout regressions\n        if: needs\.ci-plan\.outputs\.profile == 'full'/u);
  const windowsAcl = workflow.split('  windows-acl:\n')[1].split('  release-artifact:\n')[0];
  const windowsArm = workflow.split('  windows-native-arm:\n')[1].split('  git-main-guard:\n')[0];
  // Every preservation fixture reads the real Codex manifest and pinned
  // launcher. A checkout in a different matrix job cannot supply them.
  for (const job of [host, windowsAcl, windowsArm]) {
    const preservation = job.indexOf('node tests/trelio-plugin-preservation.test.mjs');
    assert.ok(preservation >= 0, 'run plugin preservation on each host');
    assert.match(job.slice(0, preservation),
      /uses: actions\/checkout@\S+\s+with:\s+repository: trelio-ru\/agent-workspaces\s+path: _contracts\/agent-workspaces\s/u,
      'check out the plugin in the same job before reading its manifest');
  }
  // Run every layer directly on both desktop OS families. A new timer
  // test alone would miss the private file and stdio behavior of the drain.
  for (const section of [host, windowsAcl]) {
    for (const suite of ['subscription-binding', 'subscription-sources', 'subscription-codex', 'subscription-scheduler', 'subscriptions']) {
      const command = `node tests/trelio-${suite}.test.mjs`;
      assert.ok(section.split('\n').some(line => line.trim() === command), command);
    }
  }
  for (const section of [windowsAcl]) {
    assert.match(section, /needs: \[ci-plan, windows-private-build\]/u);
    assert.ok(section.includes('name: ${{ needs.windows-private-build.outputs.artifact }}'));
  }
  for (const name of [
    'Verify signed runtime hook through the complete Windows shell chain',
    'Run Windows Codex conversation metadata tests', 'Run native Windows private process regressions',
    'Run Windows ACL regression as a standard user']) {
    const block = workflow.split(`      - name: ${name}\n`)[1]?.split('      - name: ')[0];
    assert.ok(block, name); assert.ok(!block.includes("profile == 'full'"), name);
  }
});

// Actual provider controllers are cross-repository input, never copied fixtures.
// Pin every pacing checkout alike so a later provider publication cannot change
// the meaning of an unchanged runtime candidate or turn its exact gate red.
test('every real search pacing checkout uses the reviewed immutable provider source', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/runtime-tests.yml'), 'utf8');
  const blocks = [...workflow.matchAll(/      - name: Read actual search pacing contract sources\n([\s\S]*?)(?=\n      - |$)/gu)];
  assert.equal(blocks.length, 2);
  for (const [, block] of blocks) {
    assert.match(block, /repository: trelio-ru\/agent-skills\n/u);
    assert.match(block, /ref: 101dbe178690d40e1685b511f0a72787133762a2\n/u);
    assert.match(block, /path: _contracts\/agent-skills(?:\n|$)/u);
  }
});
