/** Shared read-only hosted gate. Repository adapters declare the exact required
 * workflows/jobs; runtime additionally recomputes its native signed-source plan.
 * A pending/new failed attempt never falls back to an older successful run.
 */
import fs from 'node:fs';
import {isIP} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {read, policy} from './git-coordinator.mjs';

/** A CI adapter can wait on confirmed contention or a pending read without
 * giving up its ticket. Rejection means failure and is never retried here.
 * Keep one monotonic budget even when the observed owner or run changes.
 */
export async function waitForCi({observe, timeoutMs, pollMs, onPending = () => {}, timeoutMessage}) {
  const deadline = performance.now() + timeoutMs;
  let first = true;
  for (;;) {
    if (!first && performance.now() >= deadline) throw Error(timeoutMessage);
    first = false;
    const state = await observe();
    if (state === 'ready') return;
    if (state !== 'pending') throw Error('Unexpected CI observation');
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw Error(timeoutMessage);
    onPending();
    await delay(Math.min(pollMs, remaining));
  }
}

class TemporaryHostedRead extends Error {}

function isGitHubDialTimeout(endpoint, result) {
  // gh reports this exact Go transport error before it receives any HTTP
  // response. Keep it tied to our own GitHub GET URL and socket address.
  // Arbitrary error prose, partial HTTP responses and other exits stay closed.
  if (result.error || result.status !== 1 || result.stdout || !endpoint.startsWith('repos/')) return false;
  const prefix = `Get ${JSON.stringify('https://api.github.com/' + endpoint)}: dial tcp `;
  const stderr = result.stderr?.trimEnd() ?? '';
  if (!stderr.startsWith(prefix)) return false;
  const socket = /^(?:\[([a-f0-9:.]+)\]|([0-9.]+)):443: i\/o timeout$/iu.exec(stderr.slice(prefix.length));
  return Boolean(socket && isIP(socket[1] ?? socket[2]));
}

export function api(cwd, endpoint) {
  // Only metadata GETs use this path. HTTP retries require a real status line
  // and transport retries require the exact pre-response dial diagnostic.
  const result = spawnSync('gh', ['api', endpoint, '--include'], {
    cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 120_000,
  });
  const status = /^HTTP\/\S+ (\d{3})(?: [^\r\n]*)?\r?\n/u.exec(result.stdout ?? '')?.[1];
  if ((!result.error && result.status === 1 && ['502', '503', '504'].includes(status))
    || isGitHubDialTimeout(endpoint, result)) {
    throw new TemporaryHostedRead('GitHub CI metadata is temporarily unavailable');
  }
  const separator = /\r?\n\r?\n/u.exec(result.stdout ?? '');
  if (result.error || result.status !== 0 || result.stderr || status !== '200' || !separator) {
    throw Error('Incomplete GitHub CI metadata');
  }
  return JSON.parse(result.stdout.slice(separator.index + separator[0].length));
}
// GitHub re-runs can contain only a subset of the original jobs. Read the
// complete same-run history and take each job's last execution, including a
// failure or cancellation. Never let a superseded success supply evidence.
export function effectiveHostedJobs(run, pages) {
  if (!Array.isArray(pages) || !pages.length || pages.some(page => !Array.isArray(page.jobs)
    || !Number.isSafeInteger(page.total_count) || page.total_count !== pages[0].total_count)) {
    throw Error('Incomplete hosted job inventory');
  }
  const jobs = pages.flatMap(page => page.jobs);
  if (!Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1
    || pages[0].total_count !== jobs.length || new Set(jobs.map(job => job.id)).size !== jobs.length
    || !jobs.some(job => job.run_attempt === run.run_attempt)) throw Error('Incomplete hosted job inventory');
  const latest = new Map(), executions = new Set();
  for (const job of jobs) {
    if (!Number.isSafeInteger(job.id) || job.id < 1 || typeof job.name !== 'string' || !job.name
      || job.run_id !== run.id || job.head_sha !== run.head_sha || !Number.isSafeInteger(job.run_attempt)
      || job.run_attempt < 1 || job.run_attempt > run.run_attempt) throw Error('Wrong hosted job source or attempt');
    const key = JSON.stringify([job.name, job.run_attempt]);
    if (executions.has(key)) throw Error('Ambiguous hosted job name within an attempt');
    executions.add(key);
    if (!latest.has(job.name) || latest.get(job.name).run_attempt < job.run_attempt) latest.set(job.name, job);
  }
  return [...latest.values()];
}

// GitHub can copy a retained job into the new attempt under a new ID. It
// preserves the original execution interval and runner. A copy did not upload
// anything, so resolve the original record before naming its artifacts.
export function hostedJobExecution(job, pages) {
  const started = Date.parse(job.started_at), finished = Date.parse(job.completed_at);
  if (!Number.isFinite(started) || !Number.isFinite(finished) || started > finished || job.conclusion !== 'success') {
    throw Error('Missing successful hosted job execution');
  }
  const copies = pages.flatMap(page => page.jobs).filter(row => row.name === job.name
    && row.status === 'completed' && row.conclusion === 'success'
    && row.run_id === job.run_id && row.head_sha === job.head_sha && row.runner_id === job.runner_id
    && row.started_at === job.started_at && row.completed_at === job.completed_at);
  return {attempt: Math.min(...copies.map(row => row.run_attempt)), started, finished};
}

export function validateJobs(run, pages, names) {
  const jobs = effectiveHostedJobs(run, pages);
  for (const job of jobs) {
    if (job.status !== 'completed' || !['success', 'skipped'].includes(job.conclusion)) throw Error('Unsuccessful exact hosted job');
    if (job.conclusion === 'success' && (!job.labels?.includes('github-hosted')
      && !/^GitHub Actions /u.test(job.runner_group_name ?? ''))) {
      // GitHub's ordinary public runners expose runner_group_name="GitHub
      // Actions" and OS labels; private/self-hosted results are not equivalent.
      if (job.runner_group_name !== 'GitHub Actions') throw Error('Required gate must use GitHub-hosted runners');
    }
  }
  for (const name of names) {
    const matches = jobs.filter(job => job.name === name);
    if (matches.length !== 1 || matches[0].conclusion !== 'success') throw Error(`Missing required hosted job: ${name}`);
  }
  return jobs;
}
function pages(readApi, cwd, endpoint, key) {
  // Job inventories contain full step arrays. Large workflow matrices can
  // trigger GitHub 502 responses for pages of 100 even after a successful run.
  // Read smaller job pages and retain the original 2,000-entry safety bound.
  const pageSize = key === 'jobs' ? 25 : 100;
  const maximumPageCount = 2_000 / pageSize;
  const result = [];
  for (let page = 1; page <= maximumPageCount; page++) {
    const value = readApi(cwd, `${endpoint}${endpoint.includes('?') ? '&' : '?'}per_page=${pageSize}&page=${page}`);
    if (value === undefined) return undefined;
    if (!Array.isArray(value[key]) || !Number.isSafeInteger(value.total_count)) throw Error('Incomplete hosted pagination');
    result.push(value);
    if (result.flatMap(item => item[key]).length === value.total_count) return result;
    if (value[key].length < pageSize) throw Error('Truncated hosted pagination');
  }
  throw Error('Hosted pagination exceeded bound');
}
export async function verifyHosted(cwd, sha, requirements, {prepare = false, validate, timeoutMs = 3_600_000, pollMs = 15_000,
  event = 'pull_request', dispatch, pinnedRelease} = {}) {
  if (!['pull_request', 'workflow_dispatch'].includes(event)) throw Error('Unsupported hosted CI event');
  const config = policy(cwd), repo = config.repository;
  const origin = read('git', ['config', '--get', 'remote.origin.url'], cwd);
  const identity = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/u.exec(origin)?.[1];
  if (identity !== repo) throw Error('CI policy does not match exact origin repository');
  if (!requirements.length || requirements.some(item => !/^[a-z0-9-]+\.yml$/u.test(item.file) || !item.jobs.length)) throw Error('No exact hosted gate configured');
  const branch = read('git', ['symbolic-ref', '--short', 'HEAD'], cwd);
  // A release may tag a commit that the queue has already integrated. GitHub
  // cannot open another PR with no commits against main. Skip only that PR
  // creation step for the exact freshly fetched main SHA; the mandatory run,
  // attempt, jobs and repository-specific proof below are still verified in
  // full. Equality is not CI evidence and never admits a missing/failed gate.
  let checkPull = prepare && event === 'pull_request' && sha !== read('git', ['rev-parse', 'refs/remotes/origin/main'], cwd);
  if (pinnedRelease && (event !== 'workflow_dispatch' || requirements.length !== 1)) {
    throw Error('A pinned release follows one exact dispatched workflow');
  }
  let pinnedRunId = pinnedRelease?.runId;
  const dispatched = new Set();
  if (pinnedRelease?.dispatchRequested) dispatched.add(requirements[0].file);
  function readApi(...args) {
    try { return api(...args); } catch (error) {
      if (!(error instanceof TemporaryHostedRead) || !prepare) throw error;
      return undefined;
    }
  }
  async function observe() {
    if (checkPull) {
      const pulls = readApi(cwd, `repos/${repo}/pulls?head=${encodeURIComponent(repo.split('/')[0] + ':' + branch)}&base=main&state=open&per_page=100`);
      if (pulls === undefined) return 'pending';
      if (!Array.isArray(pulls) || pulls.length > 1) throw Error('Ambiguous pull-request inventory');
      if (!pulls.length) {
        const result = spawnSync('gh', ['pr', 'create', '--repo', repo, '--base', 'main', '--head', branch,
          '--title', read('git', ['log', '-1', '--format=%s'], cwd), '--body', 'Изменение проходит общую очередь интеграции и проверки exact SHA.'], {cwd, stdio: 'inherit'});
        if (result.error || result.status !== 0) throw Error('Could not create exact source PR');
      }
      checkPull = false;
    }
    let pending = false;
    for (const requirement of requirements) {
      let runId = pinnedRunId;
      if (!runId) {
        const all = pages(readApi, cwd, `repos/${repo}/actions/workflows/${requirement.file}/runs?head_sha=${sha}&event=${event}`, 'workflow_runs');
        if (all === undefined) return 'pending';
        const matching = all.flatMap(page => page.workflow_runs).filter(run => run.head_sha === sha && run.event === event)
          .sort((a, b) => b.id - a.id);
        if (!matching.length && prepare && dispatch && !dispatched.has(requirement.file)) {
          // A lost response after dispatch is an unknown write. Record the
          // request before dispatch so a resumed release searches the same SHA
          // rather than starting another matrix while GitHub is indexing it.
          pinnedRelease?.record({dispatchRequested: true});
          dispatched.add(requirement.file);
          await dispatch(requirement.file);
        }
        if (!matching.length || !pinnedRelease && matching[0].status !== 'completed') {
          pending = true; continue;
        }
        runId = matching[0].id;
      }
      const run = readApi(cwd, `repos/${repo}/actions/runs/${runId}`);
      if (run === undefined) return 'pending';
      if (run.id !== runId || run.repository?.full_name !== repo || run.head_sha !== sha || run.event !== event
        || run.path !== `.github/workflows/${requirement.file}`) throw Error(`Wrong hosted CI run: ${requirement.file}`);
      if (pinnedRelease && !pinnedRunId) {
        pinnedRelease.record({runId});
        pinnedRunId = runId;
      }
      if (run.status !== 'completed') { pending = true; continue; }
      if (run.conclusion !== 'success') {
        throw Error(`Exact hosted gate failed: ${requirement.file} (run ${runId}); rerun the failed jobs on that run`);
      }
      const jobsPages = pages(readApi, cwd, `repos/${repo}/actions/runs/${run.id}/jobs?filter=all`, 'jobs');
      if (jobsPages === undefined) return 'pending';
      validateJobs(run, jobsPages, requirement.jobs);
      await validate?.({run, jobsPages, requirement});
      const current = readApi(cwd, `repos/${repo}/actions/runs/${run.id}`);
      if (current === undefined) return 'pending';
      if (current.run_attempt !== run.run_attempt || current.status !== 'completed' || current.conclusion !== 'success') throw Error('Hosted attempt changed while verifying');
    }
    return pending ? 'pending' : 'ready';
  }
  await waitForCi({observe, timeoutMs: prepare ? timeoutMs : 0, pollMs,
    onPending: () => console.log(`Waiting for exact hosted PR gate: ${sha}`),
    timeoutMessage: 'Exact hosted PR gate is incomplete; source retained'});
}

/** Runtime policy stays in its canonical repository, outside this package.
 * Download only the structural plan, then recompute its full pinned source diff.
 * Temporary receipts never contain credentials or company data.
 */
export async function verifyRuntimePlan(cwd, {run, jobsPages}, implementation) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'trelio-ci-plan-'));
  try {
    const selection = {runId: run.id, runAttempt: run.run_attempt, headSha: run.head_sha, event: run.event};
    const {planArtifact} = implementation.runtimeCiInputs(selection, jobsPages);
    const result = spawnSync('gh', ['run', 'download', String(run.id), '--repo', policy(cwd).repository,
      '--name', planArtifact, '--dir', directory], {cwd, stdio: 'inherit'});
    if (result.error || result.status !== 0) throw Error('Missing exact runtime CI plan');
    const receipt = JSON.parse(fs.readFileSync(path.join(directory, 'ci-plan.json'), 'utf8'));
    const recomputedPlan = implementation.readRuntimeCiPlan({repository: cwd, baseSha: receipt.baseSha, headSha: run.head_sha, full: run.event === 'workflow_dispatch'});
    return implementation.verifyRuntimeCiGate({receipt, recomputedPlan, jobsPages,
      selection});
  } finally { fs.rmSync(directory, {recursive: true}); }
}
