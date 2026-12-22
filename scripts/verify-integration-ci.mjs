import {execFileSync} from 'node:child_process';
import {read, policy, readPinnedRelease, recordReleaseCi} from './git-coordinator.mjs';
import {verifyHosted, verifyRuntimePlan} from './git-hosted-ci.mjs';
import * as runtime from './runtime-ci-plan.mjs';

const [mode, sha, tag] = process.argv.slice(2);
if (mode !== '--prepare' || !/^[a-f0-9]{40}$/u.test(sha ?? '')) throw Error('Use --prepare SHA TAG');
const cwd = process.cwd();
const branch = read('git', ['symbolic-ref', '--short', 'HEAD'], cwd);
const release = readPinnedRelease(cwd, tag ?? '');
if (!release || release.sha !== sha) throw Error('Release verification requires the pinned candidate');

// The queued release branch is published before dispatch. The verifier still
// reads the exact successful run and recomputes its plan before allowing a tag.
await verifyHosted(cwd, sha, [{file: 'runtime-tests.yml', jobs: runtime.requiredRuntimeCiJobs('full'), local: runtime.localGuard}], {
  prepare: true,
  event: 'workflow_dispatch',
  pinnedRelease: {...release, record: change => recordReleaseCi(cwd, tag, change)},
  dispatch: file => execFileSync('gh', ['workflow', 'run', file, '--repo', policy(cwd).repository,
    '--ref', branch, '-f', `base_sha=${release.baseSha}`, '-f', `head_sha=${sha}`], {cwd, stdio: 'inherit'}),
  validate: evidence => verifyRuntimePlan(cwd, evidence, runtime),
});
