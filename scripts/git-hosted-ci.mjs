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

class TemporaryHostedRead extends Error {
  constructor(httpStatus) {
    super('GitHub CI metadata is temporarily unavailable');
    this.httpStatus = httpStatus;
  }
}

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
    throw new TemporaryHostedRead(status);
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

// A cancelled hosted job is never converted to a hosted success. Only an
// explicitly supported test can supply separate evidence, after the provider
// confirms no runner AND no steps. A skipped job, an offline API, a manual
// cancellation and even a real test failure with the same log text cannot.
const noRunner = 'The job was not acquired by Runner of type hosted even after multiple attempts';
export async function confirmRunnerShortage(repo, job, get) {
  const check = 'repos/' + repo + '/check-runs/' + job.id;
  if (job.status !== 'completed' || job.conclusion !== 'cancelled'
    || job.check_run_url !== 'https://api.github.com/' + check
    || !Array.isArray(job.steps) || job.steps.length || job.runner_id !== 0
    || job.runner_name || job.runner_group_id !== 0 || job.labels?.length !== 1
    || !/^(?:macos-(?:latest|15-intel)|ubuntu-(?:latest|24\.04)|windows-latest)$/u.test(job.labels[0])) {
    throw Error('Expected an unassigned hosted job without executed steps');
  }
  // Read the check attached to this job, never logs or an arbitrary URL
  // supplied by a checkout. The first-party scheduler emits one failure and
  // may add a platform-specific notice. Reject incomplete or mixed failures.
  const notes = await get(check + '/annotations?per_page=100');
  if (!Array.isArray(notes) || notes.length >= 100
    || !notes.some(n => n.annotation_level === 'failure' && n.path === '.github' && n.message === noRunner)
    || notes.some(n => n.annotation_level !== 'notice' && (n.annotation_level !== 'failure' || n.message !== noRunner))) {
    throw Error('GitHub did not confirm a hosted runner shortage');
  }
}

// Use an explicit commit status so the tag verifier can independently read
// the exact result after the worktree has gone. This is a maintainer assertion,
// never a replacement check-run, and contains no test output, paths or secrets.
// Each new attempt (including a partial retry) changes the evidence key.
function receipt(repo, run, job) {
  return {
    context: 'fippo/local-v1/' + run.id + '/' + run.run_attempt + '/' + job.id,
    description: 'Local tests passed (' + job.labels[0] + ') after GitHub runner shortage',
    target_url: 'https://github.com/' + repo + '/actions/runs/' + run.id + '/job/' + job.id,
  };
}

async function readReceipt(get, repo, run, job) {
  const expected = receipt(repo, run, job);
  // Status history is newest first. A later revocation cannot be hidden by
  // an older success, and only the user who initiated this same-repo run
  // can attest its local execution. A workflow bot or fork is not that user.
  for (let page = 1; page <= 20; page++) {
    const rows = await get('repos/' + repo + '/commits/' + run.head_sha + '/statuses?per_page=100&page=' + page);
    if (!Array.isArray(rows)) throw Error('Missing local CI status inventory');
    const row = rows.find(s => s.context === expected.context);
    if (row) {
      if (row.creator?.id !== run.actor.id || row.state !== 'success' || row.target_url !== expected.target_url
        || row.description !== expected.description || !(Date.parse(row.created_at) >= Date.parse(job.completed_at))) {
        throw Error('Invalid local CI receipt: ' + job.name);
      }
      return true;
    }
    if (rows.length < 100) return false;
  }
  throw Error('Incomplete local CI status inventory');
}

export async function verifyCapacityJobs({repo, run, pages, names, supports, get, execute}) {
  if (!['failure', 'cancelled'].includes(run.conclusion) || run.status !== 'completed'
    || run.repository?.full_name !== repo || run.head_repository?.full_name !== repo
    || !Number.isSafeInteger(run.actor?.id) || run.actor.type !== 'User') {
    throw Error('Local CI requires an exact completed same-repository run');
  }
  const jobs = effectiveHostedJobs(run, pages);
  const missing = jobs.filter(job => !['success', 'skipped'].includes(job.conclusion));
  if (!missing.length) throw Error('Unexplained failed workflow');
  const pending = new Set();
  for (const job of missing) {
    if (!names.includes(job.name) || job.run_attempt !== run.run_attempt || !supports(job)) {
      throw Error('No local equivalent for ' + job.name);
    }
    await confirmRunnerShortage(repo, job, get);
    pending.add(job.id);
  }
  // Check the entire remaining matrix *before* spending time on local work.
  // No callback gets to choose a smaller plan or cover an unsuccessful sibling.
  validateMatrix(jobs, names, pending);
  for (const job of missing) {
    if (await readReceipt(get, repo, run, job)) continue;
    if (!execute) throw Error('Missing local CI receipt: ' + job.name);
    await execute(job, receipt(repo, run, job));
    if (!await readReceipt(get, repo, run, job)) throw Error('Unconfirmed local test result: ' + job.name);
  }
  return pending;
}

async function runEquivalent(cwd, repo, run, job, proof, local, jobsPages) {
  const label = job.labels[0];
  const compatible = {
    'macos-latest': 'darwin-arm64', 'macos-15-intel': 'darwin-x64',
    'ubuntu-latest': 'linux-x64', 'ubuntu-24.04': 'linux-x64', 'windows-latest': 'win32-x64',
  };
  if (compatible[label] !== process.platform + '-' + process.arch) throw Error('Local CI requires ' + label);
  if (label.startsWith('ubuntu-') && !/^ID=ubuntu$/mu.test(fs.readFileSync('/etc/os-release', 'utf8'))) {
    throw Error('Local CI requires Ubuntu');
  }
  const user = api(cwd, 'user');
  if (user.id !== run.actor.id || read('git', ['rev-parse', 'HEAD'], cwd) !== run.head_sha) {
    throw Error('Local CI requires the exact initiating maintainer and checked-out source');
  }
  // Export only tracked bytes at the verified SHA. Run a fixed repository
  // adapter, without inheriting GitHub tokens or the developer's SDK sessions.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fippo-local-ci-'));
  const source = path.join(root, 'source');
  const home = path.join(root, 'home');
  fs.mkdirSync(source); fs.mkdirSync(home);
  const env = {HOME: home, USERPROFILE: home, CI: 'true', TMPDIR: root, TEMP: root, TMP: root};
  for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'LANG', 'LC_ALL']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const command = (file, args, extra = {}) => {
    const child = spawnSync(file, args, {cwd: source, env: {...env, ...extra}, stdio: ['ignore', 'inherit', 'inherit']});
    if (child.error || child.status !== 0) throw Error('Local CI failed: ' + job.name + ' / ' + file);
  };
  try {
    console.log('Testing locally after confirmed GitHub capacity denial:', job.name, run.head_sha);
    const archive = path.join(root, 'source.tar');
    command('git', ['-C', cwd, 'archive', '--output', archive, run.head_sha]);
    command('tar', ['-xf', archive]);
    // A runtime consumer must resolve inputs from the same validated matrix
    // as the verifier, including retained producer jobs from earlier attempts.
    // Only the adapter sees the inventory. Child environments stay isolated.
    await local.run({job, source, root, command, cwd, run, jobsPages});
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
  const current = api(cwd, 'repos/' + repo + '/actions/runs/' + run.id);
  if (current.run_attempt !== run.run_attempt || current.head_sha !== run.head_sha
    || current.conclusion !== run.conclusion || current.status !== 'completed') throw Error('CI changed during local testing');
  // One write only. The caller reconciles a lost response via the exact
  // status history instead of replaying a possibly successful request.
  const post = spawnSync('gh', ['api', '--method', 'POST', 'repos/' + repo + '/statuses/' + run.head_sha,
    '--input', '-'], {cwd, input: JSON.stringify({...proof, state: 'success'}), encoding: 'utf8', timeout: 60_000});
  if (post.status !== 0) console.warn('Checking uncertain local CI status write');
}

export function validateJobs(run, pages, names) {
  return validateMatrix(effectiveHostedJobs(run, pages), names, new Set());
}
function validateMatrix(jobs, names, local) {
  for (const job of jobs) {
    if (local.has(job.id)) continue;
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
    if (matches.length !== 1 || (!local.has(matches[0].id) && matches[0].conclusion !== 'success')) throw Error(`Missing required hosted job: ${name}`);
  }
  return jobs;
}
function pages(cwd, endpoint, key) {
  let pageSize = key === 'jobs' ? 25 : 100;
  let offset = 0;
  const result = [];
  while (offset < 2_000) {
    const page = offset / pageSize + 1;
    let value;
    try {
      value = api(cwd, `${endpoint}${endpoint.includes('?') ? '&' : '?'}per_page=${pageSize}&page=${page}`);
    } catch (error) {
      // GitHub has returned 502 for job pages of 25 and 5 while still
      // serving individual entries. Each smaller size
      // divides the previous one, so resume at the same unread offset. Never
      // skip a failed page or switch away from the original filter and run.
      if (key !== 'jobs' || !(error instanceof TemporaryHostedRead)
        || error.httpStatus !== '502' || pageSize === 1) throw error;
      pageSize /= 5;
      continue;
    }
    if (!Array.isArray(value[key]) || !Number.isSafeInteger(value.total_count)) throw Error('Incomplete hosted pagination');
    result.push(value);
    offset += value[key].length;
    if (offset === value.total_count) return result;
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
  async function observe() {
    if (checkPull) {
      const pulls = api(cwd, `repos/${repo}/pulls?head=${encodeURIComponent(repo.split('/')[0] + ':' + branch)}&base=main&state=open&per_page=100`);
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
        const all = pages(cwd, `repos/${repo}/actions/workflows/${requirement.file}/runs?head_sha=${sha}&event=${event}`, 'workflow_runs');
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
      const run = api(cwd, `repos/${repo}/actions/runs/${runId}`);
      if (run.id !== runId || run.repository?.full_name !== repo || run.head_sha !== sha || run.event !== event
        || run.path !== `.github/workflows/${requirement.file}`) throw Error(`Wrong hosted CI run: ${requirement.file}`);
      if (pinnedRelease && !pinnedRunId) {
        pinnedRelease.record({runId});
        pinnedRunId = runId;
      }
      if (run.status !== 'completed') { pending = true; continue; }
      if (run.conclusion !== 'success' && !requirement.local) {
        throw Error(`Exact hosted gate failed: ${requirement.file} (run ${runId}); rerun the failed jobs on that run`);
      }
      const jobsPages = pages(cwd, `repos/${repo}/actions/runs/${run.id}/jobs?filter=all`, 'jobs');
      let localJobs = new Set();
      if (run.conclusion === 'success') validateJobs(run, jobsPages, requirement.jobs);
      else {
        const local = requirement.local;
        localJobs = await verifyCapacityJobs({repo, run, pages: jobsPages, names: requirement.jobs,
          supports: local.supports, get: endpoint => api(cwd, endpoint),
          execute: prepare ? (job, proof) => runEquivalent(cwd, repo, run, job, proof, local, jobsPages) : undefined});
        // Local tests can outlive a new dispatch of this SHA. Never admit a
        // superseded PR run just because the old one remains unchanged.
        if (!pinnedRelease) {
          const latest = api(cwd, `repos/${repo}/actions/workflows/${requirement.file}/runs?head_sha=${sha}&event=${event}&per_page=1`);
          if (latest.workflow_runs?.[0]?.id !== run.id) throw Error('Local CI run was superseded');
        }
      }
      await validate?.({run, jobsPages, requirement, localJobs});
      const current = api(cwd, `repos/${repo}/actions/runs/${run.id}`);
      if (current.run_attempt !== run.run_attempt || current.status !== 'completed' || current.conclusion !== run.conclusion) throw Error('Hosted attempt changed while verifying');
    }
    return pending ? 'pending' : 'ready';
  }
  await waitForCi({observe: async () => {
    try { return await observe(); } catch (error) {
      if (!(error instanceof TemporaryHostedRead) || !prepare) throw error;
      return 'pending';
    }
  }, timeoutMs: prepare ? timeoutMs : 0, pollMs,
    onPending: () => console.log(`Waiting for exact hosted PR gate: ${sha}`),
    timeoutMessage: 'Exact hosted PR gate is incomplete; source retained'});
}

/** Runtime policy stays in its canonical repository, outside this package.
 * Download only the structural plan, then recompute its full pinned source diff.
 * Temporary receipts never contain credentials or company data.
 */
export async function verifyRuntimePlan(cwd, {run, jobsPages, localJobs}, implementation) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'trelio-ci-plan-'));
  try {
    const selection = {runId: run.id, runAttempt: run.run_attempt, headSha: run.head_sha, event: run.event};
    const {planArtifact} = implementation.runtimeCiInputs(selection, jobsPages);
    const result = spawnSync('gh', ['run', 'download', String(run.id), '--repo', policy(cwd).repository,
      '--name', planArtifact, '--dir', directory], {cwd, stdio: 'inherit'});
    if (result.error || result.status !== 0) throw Error('Missing exact runtime CI plan');
    const receipt = JSON.parse(fs.readFileSync(path.join(directory, 'ci-plan.json'), 'utf8'));
    const recomputedPlan = implementation.readRuntimeCiPlan({repository: cwd, baseSha: receipt.baseSha, headSha: run.head_sha, full: run.event === 'workflow_dispatch'});
    return implementation.verifyRuntimeCiGate({receipt, recomputedPlan, jobsPages, localJobs,
      selection});
  } finally { fs.rmSync(directory, {recursive: true}); }
}
