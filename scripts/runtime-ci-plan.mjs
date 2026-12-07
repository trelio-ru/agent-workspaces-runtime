#!/usr/bin/env node
/** Maintainer-only CI policy. This file never enters the signed runtime.
 * A small, closed source set may omit unrelated browser/native GUI suites.
 * Every other change, including this policy/workflow/contract itself, retains
 * the complete gate. The tag verifier recomputes the same decision from Git;
 * a receipt, PR label, skipped job or successful workflow is not a waiver.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { effectiveHostedJobs, hostedJobExecution } from './git-hosted-ci.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHA = /^[a-f0-9]{40}$/u;
const ENTRY = 'host-runtime/scripts/trelio-assistant-entry.mjs';
const SOURCES = new Set(['codex', 'coordinator', 'inbox', 'scheduler'].map(name =>
  `host-runtime/scripts/trelio-assistant-${name}.mjs`));
const ASSISTANT_TESTS = ['inbox', 'scheduler', 'codex', 'private', 'transport',
  'source-reader', 'setup', 'windows-background', 'maintenance', 'hook', 'coordinator']
  .map(name => `tests/trelio-assistant-${name}.test.mjs`);
const TEST_CHANGES = new Set(ASSISTANT_TESTS);
// These are maintainer documentation only, never runtime-loaded instructions
// or packaged policy. They do not make an otherwise broad code diff narrow.
const maintainerDocument = name => name === 'AGENTS.md' || name === 'README.md'
  || name.startsWith('docs/') && name.endsWith('.md');

// The mixed entry module also contains encryption/Secret/admission code. Only
// its existing lifecycle parameter forwarding block is in the narrow policy.
// Compare complete old/new files with that ONE uniquely anchored block removed;
// line numbers, a matching hunk header or a path alone cannot admit other edits.
const ACTION_START = '    const action={...plan.localAction,parameters:{...plan.localAction.parameters,\n';
const ACTION_END = '    let nativeReason,nativeHealthCause,nativeCommandPolicyCause;';
const outsideLifecycleParameters = source => {
  if (typeof source !== 'string' || source.length > 2 * 1024 * 1024) return null;
  const first = source.indexOf(ACTION_START), end = source.indexOf(ACTION_END);
  if (first < 0 || end <= first || source.indexOf(ACTION_START, first + 1) >= 0
    || source.indexOf(ACTION_END, end + 1) >= 0) return null;
  const block = source.slice(first, end);
  // The allowed region remains one parameter declaration, not a place to add
  // another executable statement before the ending anchor. Extra semicolons
  // (even in a comment/string) conservatively require full rather than parsing
  // or executing candidate JavaScript in the planner.
  if (!block.endsWith('    }};\n') || block.slice(0, -6).includes(';')) return null;
  return source.slice(0, first) + source.slice(end);
};
const imports = source => source.match(/\bimport\s*(?:\([^)]*\)|[^;]*;)/gu) ?? [];

export const ASSISTANT_CI_TESTS = Object.freeze([
  'tests/context-budget.test.mjs', ...ASSISTANT_TESTS,
  ...['codex-conversation', 'host-runtime-entry', 'host-runtime-recovery',
    'hook-signed-chain', 'hook-tool-identity', 'hook-private-session',
    'runtime-policy', 'runtime-proof-preparation', 'local-context', 'local-path',
    'instruction-reuse', 'local-continuation', 'plugin-preservation',
    'workspace-action-process', 'workspace-finish-progress', 'workspace-directory',
    'workspace-files'].map(name => `tests/trelio-${name}.test.mjs`),
]);
export const RUNTIME_CI_SUITES = Object.freeze({
  'owner-company-context': 'tests/trelio-assistant-company-context-e2e.test.mjs',
  'visual-extension': 'tests/trelio-visual-extension-browser.test.mjs',
});

const visualParts = ['core', 'extension', 'session', 'focus'];
const desktopWithoutExtension = ['core', 'session', 'focus'];
const visualLane = (os, parts, label) => ({
  os,
  name: `Native visual browser (${os}${label ? `, ${label}` : ''})`,
  core: parts.includes('core'),
  extension: parts.includes('extension'),
  session: parts.includes('session'),
  focus: parts.includes('focus'),
});

// The planner feeds these exact names to both Actions and the release verifier.
// Keep native Intel macOS on the same hosted pool. Extension fixtures get
// their own desktops on Windows x64 and macOS, with focus still isolated on ARM.
const hostLanes = [
  ...['ubuntu-latest', 'macos-15-intel'].map(os => ({os, name: `Runtime tests (${os})`, suite: 'host'})),
  {os: 'macos-15-intel', name: 'Owner company context (macos-15-intel)', suite: 'owner-company-context'},
];
const visualLanes = [
  ...['macos-15-intel', 'windows-latest'].flatMap(os => [
    visualLane(os, desktopWithoutExtension),
    visualLane(os, ['extension'], 'extension'),
  ]),
  visualLane('ubuntu-latest', visualParts),
  ...visualParts.map(part => visualLane('windows-11-arm', [part], part)),
];
export const BASE_CI_JOBS = Object.freeze(['Runtime CI plan', 'Canonical main Git guard',
  ...hostLanes.map(lane => lane.name),
  'Windows assistant runtime', 'Windows runtime and private ACL', 'Build native Windows private worker',
  'Native Windows private worker (arm64)']);
export const VISUAL_CI_JOBS = Object.freeze(visualLanes.map(lane => lane.name));
export const requiredRuntimeCiJobs = profile => {
  if (!['full', 'assistant-orchestration'].includes(profile)) throw Error('Unknown runtime CI profile');
  return [...BASE_CI_JOBS, ...(profile === 'full' ? VISUAL_CI_JOBS : [])];
};

/** Git raw -z includes both modes/object IDs and every pathname, without rename
 * heuristics or external diff/textconv. A bounded complete result is mandatory.
 * Deletions, additions, copies, renames and mode changes select full, even when
 * the destination happens to be an allowlisted assistant file.
 */
export const parseRuntimeCiDiff = raw => {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > 4 * 1024 * 1024) throw Error('Incomplete CI diff');
  if (!raw) return [];
  const parts = raw.split('\0');
  if (parts.pop() !== '' || parts.length % 2 || parts.length > 4000) throw Error('Incomplete CI diff');
  return Array.from({length: parts.length / 2}, (_, index) => {
    const match = /^:(\d{6}) (\d{6}) ([a-f0-9]{40}) ([a-f0-9]{40}) ([A-Z])$/u.exec(parts[index * 2]);
    const name = parts[index * 2 + 1];
    if (!match || !name || name.startsWith('/') || name.split('/').some(piece => !piece || piece === '..' || piece === '.')
      || /[\x00-\x1f\x7f\\]/u.test(name)) throw Error('Invalid CI diff');
    return {path: name, oldMode: match[1], newMode: match[2], oldOid: match[3], newOid: match[4], status: match[5]};
  });
};
export const planRuntimeCi = ({baseSha, headSha, changes, readSource}) => {
  if (!SHA.test(baseSha ?? '') || !SHA.test(headSha ?? '') || !Array.isArray(changes)
    || new Set(changes.map(change => change.path)).size !== changes.length) throw Error('Invalid CI revisions');
  let profile = 'assistant-orchestration', reason = 'closed-assistant-diff', sourceChanged = false;
  if (!changes.length) { profile = 'full'; reason = 'empty-diff'; }
  for (const change of changes) {
    if (change.status !== 'M' || change.oldMode !== '100644' || change.newMode !== '100644') {
      profile = 'full'; reason = 'structural-change'; break;
    }
    if (TEST_CHANGES.has(change.path) || maintainerDocument(change.path)) continue;
    if (!SOURCES.has(change.path) && change.path !== ENTRY) { profile = 'full'; reason = 'outside-closed-source-set'; break; }
    sourceChanged = true;
    const oldSource = readSource(baseSha, change.path), newSource = readSource(headSha, change.path);
    if (typeof oldSource !== 'string' || typeof newSource !== 'string'
      || JSON.stringify(imports(oldSource)) !== JSON.stringify(imports(newSource))) {
      profile = 'full'; reason = 'changed-imports'; break;
    }
    if (change.path === ENTRY) {
      const before = outsideLifecycleParameters(oldSource), after = outsideLifecycleParameters(newSource);
      if (before === null || after === null || before !== after) { profile = 'full'; reason = 'mixed-entry-change'; break; }
    }
  }
  if (profile !== 'full' && !sourceChanged) { profile = 'full'; reason = 'no-source-change'; }
  const sorted = [...changes].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return {schemaVersion: 1, policyVersion: 1, baseSha, headSha, profile, reason,
    changesSha256: createHash('sha256').update(JSON.stringify(sorted)).digest('hex'),
    changedPaths: sorted.map(change => change.path), requiredJobs: requiredRuntimeCiJobs(profile)};
};

const git = (repository, args, maximum = 4 * 1024 * 1024) => {
  const result = spawnSync('git', ['-C', repository, ...args], {encoding: 'utf8', maxBuffer: maximum, shell: false});
  // A successful exit does not make a warning-bearing metadata read complete.
  // Keep the same fail-closed boundary as the canonical Git transport, without
  // copying stderr (which can contain local paths) into the CI receipt.
  if (result.error || result.status !== 0 || result.stderr !== '') throw Error('Cannot read complete CI Git evidence');
  return result.stdout;
};
export const readRuntimeCiPlan = ({repository = ROOT, baseSha, headSha, full = false}) => {
  if (!SHA.test(baseSha ?? '') || !SHA.test(headSha ?? '')) throw Error('Invalid CI revisions');
  for (const revision of [baseSha, headSha]) {
    if (git(repository, ['rev-parse', '--verify', `${revision}^{commit}`]).trim() !== revision) throw Error('Unknown CI revision');
  }
  // Compare complete pinned trees, not a merge-base/limited path list. A stale
  // branch also includes the base's missing changes and conservatively goes full.
  const changes = parseRuntimeCiDiff(git(repository, ['diff', '--raw', '-z', '--no-abbrev', '--no-renames',
    '--no-ext-diff', '--no-textconv', baseSha, headSha, '--']));
  if (full) git(repository, ['merge-base', '--is-ancestor', baseSha, headSha]);
  const plan = planRuntimeCi({baseSha, headSha, changes,
    readSource: (revision, name) => git(repository, ['show', `${revision}:${name}`], 2 * 1024 * 1024)});
  // Release evidence always binds the full matrix, even for a docs-only,
  // already-integrated candidate or an otherwise narrow assistant change.
  return full ? {...plan, profile: 'full', reason: 'release-requested', requiredJobs: requiredRuntimeCiJobs('full')} : plan;
};

const positive = value => Number.isSafeInteger(value) && value > 0;
export const selectRuntimeCiRun = (pages, {headSha, repository, event = 'pull_request', runId}) => {
  if (!SHA.test(headSha ?? '') || typeof repository !== 'string'
    || (runId !== undefined && !positive(runId))) throw Error('Invalid CI run target');
  if (!Array.isArray(pages) || !pages.length || pages.some(page => !Array.isArray(page.workflow_runs))) throw Error('Incomplete CI runs');
  const candidates = pages.flatMap(page => page.workflow_runs).filter(run => run.head_sha === headSha
    && run.event === event
    && run.repository?.full_name === repository && positive(run.id) && positive(run.run_attempt)
    && (runId === undefined || run.id === runId));
  const run = candidates.sort((a, b) => b.id - a.id)[0];
  if (!run || run.status !== 'completed' || run.conclusion !== 'success') throw Error('Exact successful hosted gate is required');
  return {runId: run.id, runAttempt: run.run_attempt, headSha, event: run.event};
};
export const runtimeCiInputs = (selection, jobsPages) => {
  const jobs = effectiveHostedJobs({
    id: selection.runId, run_attempt: selection.runAttempt, head_sha: selection.headSha,
  }, jobsPages);
  const completed = name => {
    const job = jobs.find(row => row.name === name);
    if (job?.conclusion !== 'success' || job.status !== 'completed') throw Error(`Incomplete exact CI gate: ${name}`);
    return job;
  };
  const planner = completed('Runtime CI plan');
  const worker = completed('Build native Windows private worker');
  const planExecution = hostedJobExecution(planner, jobsPages);
  const workerExecution = hostedJobExecution(worker, jobsPages);
  // A copied row can get the new attempt number without observing a new
  // producer. Compare the actual start of each consumer to its inputs.
  const consumesWorker = new Set(requiredRuntimeCiJobs('full')
    .filter(name => ![planner.name, worker.name, 'Canonical main Git guard'].includes(name)));
  const requiredNames = new Set(requiredRuntimeCiJobs('full'));
  for (const job of jobs) {
    if (job.name === planner.name || job.conclusion !== 'success' || !requiredNames.has(job.name)) continue;
    const start = Date.parse(job.started_at);
    if (!Number.isFinite(start) || start < planExecution.finished
      || consumesWorker.has(job.name) && start < workerExecution.finished) {
      throw Error('Hosted job used superseded CI inputs');
    }
  }
  return {jobs, planAttempt: planExecution.attempt,
    planArtifact: `runtime-ci-plan-a${planExecution.attempt}`,
    workerArtifact: `windows-private-worker-a${workerExecution.attempt}`};
};

export const verifyRuntimeCiGate = ({receipt, selection, jobsPages, recomputedPlan}) => {
  if (!positive(selection?.runId) || !positive(selection?.runAttempt) || selection.headSha !== recomputedPlan.headSha
    || !['pull_request', 'workflow_dispatch'].includes(selection.event) || receipt?.event !== selection.event
    || (selection.event === 'pull_request' && !positive(receipt.pullRequestNumber))
    || (selection.event === 'workflow_dispatch' && (receipt.pullRequestNumber !== undefined || recomputedPlan.profile !== 'full'))
    || receipt?.runId !== selection.runId) throw Error('Stale CI run receipt');
  const {jobs, planAttempt, workerArtifact} = runtimeCiInputs(selection, jobsPages);
  if (receipt.runAttempt !== planAttempt) throw Error('CI receipt is not from the effective planner job');
  const {runId: _run, runAttempt: _attempt, event: _event, pullRequestNumber: _pr, ...recordedPlan} = receipt;
  assert.deepEqual(recordedPlan, recomputedPlan, 'CI plan must match complete exact Git diff');
  for (const name of requiredRuntimeCiJobs(receipt.profile)) {
    const job = jobs.find(row => row.name === name);
    if (job?.conclusion !== 'success' || job.status !== 'completed') throw Error(`Incomplete exact CI gate: ${name}`);
  }
  if (jobs.some(job => !['success', 'skipped'].includes(job.conclusion) || job.status !== 'completed')) throw Error('Unsuccessful CI job');
  return {runId: selection.runId, runAttempt: selection.runAttempt, profile: receipt.profile, workerArtifact};
};

const json = name => JSON.parse(fs.readFileSync(name, 'utf8'));
const write = (name, value) => fs.writeFileSync(name, JSON.stringify(value, null, 2) + '\n');
const options = raw => {
  if (raw.length % 2) throw Error('Use named CI arguments');
  const values = {};
  for (let index = 0; index < raw.length; index += 2) {
    if (!/^--[a-z-]+$/u.test(raw[index]) || Object.hasOwn(values, raw[index].slice(2))) throw Error('Invalid CI arguments');
    values[raw[index].slice(2)] = raw[index + 1];
  }
  return values;
};
const runRequiredSuite = file => {
  console.log(`Running ${file}`);
  const result = spawnSync(process.execPath, [file], {cwd: ROOT, stdio: 'inherit', shell: false});
  if (result.error || result.status !== 0) throw Error(`Required runtime suite failed: ${file}`);
};
const main = () => {
  const [command, ...raw] = process.argv.slice(2), args = options(raw);
  if (command === 'create') {
    const event = process.env.GITHUB_EVENT_NAME;
    const runId = Number(process.env.GITHUB_RUN_ID), runAttempt = Number(process.env.GITHUB_RUN_ATTEMPT);
    if (!positive(runId) || !positive(runAttempt) || event !== 'workflow_dispatch' || args.head !== process.env.GITHUB_SHA || args.head !== args.expected)
      throw Error('Exact dispatched release run identity is required');
    const plan = readRuntimeCiPlan({baseSha: args.base, headSha: args.head, full: true});
    write(args.output, {...plan, runId, runAttempt, event});
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, [
      `profile=${plan.profile}`,
      `host_matrix=${JSON.stringify({include: hostLanes})}`,
      `visual_matrix=${JSON.stringify({include: visualLanes})}`,
      '',
    ].join('\n'));
    console.log(`Runtime CI profile: ${plan.profile} (${plan.reason})`);
  } else if (command === 'select-run') {
    // The release annotation selects a run, not the authority to publish it.
    // Revalidate the exact source, workflow inventory, result and job proofs.
    const selection = selectRuntimeCiRun(json(args.runs), {headSha: args.head, repository: process.env.GITHUB_REPOSITORY,
      event: 'workflow_dispatch', runId: Number(args['run-id'])});
    write(args.output, selection);
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `run-id=${selection.runId}\nrun-attempt=${selection.runAttempt}\n`);
  } else if (command === 'select-inputs') {
    const selection = json(args.selection);
    if (selection.headSha !== args.head) throw Error('Wrong tagged source');
    const {planArtifact, workerArtifact} = runtimeCiInputs(selection, json(args.jobs));
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `plan-artifact=${planArtifact}\nworker-artifact=${workerArtifact}\n`);
  } else if (command === 'verify') {
    const receipt = json(args.plan), selection = json(args.selection);
    if (selection.headSha !== args.head) throw Error('Wrong tagged source');
    const recomputedPlan = readRuntimeCiPlan({baseSha: receipt.baseSha, headSha: args.head, full: selection.event === 'workflow_dispatch'});
    console.log(JSON.stringify(verifyRuntimeCiGate({receipt, selection, jobsPages: json(args.jobs), recomputedPlan})));
  } else if (command === 'assistant-tests') {
    for (const file of ASSISTANT_CI_TESTS) runRequiredSuite(file);
    const proof = spawnSync(process.execPath, ['--test', '--test-name-pattern=first protected call',
      'tests/trelio-runtime-session.test.mjs'], {cwd: ROOT, stdio: 'inherit', shell: false});
    if (proof.error || proof.status !== 0) throw Error('Required observed-proof suite failed');
  } else if (command === 'run-suite') {
    if (!Object.hasOwn(RUNTIME_CI_SUITES, args.name)) throw Error('Unknown runtime CI suite');
    runRequiredSuite(RUNTIME_CI_SUITES[args.name]);
  } else throw Error('Unknown runtime CI operation');
};
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
