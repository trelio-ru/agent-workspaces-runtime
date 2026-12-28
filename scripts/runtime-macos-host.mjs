import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {installReleaseWorker} from './runtime-windows-worker-preflight.mjs';

const label = 'macos-15-intel';
const nodeVersion = '22.23.2';
const skillsRef = '101dbe178690d40e1685b511f0a72787133762a2';
const setup = [
  ['npm', 'run', 'worktree:bootstrap'],
  ['npm', 'ci', '--prefix', 'tests/fixtures/deepseek-native', '--ignore-scripts', '--no-audit', '--no-fund'],
  ['npm', 'run', 'check:dependencies'],
];

// Only the generic host lane runs without a dedicated visible desktop. The
// two native browser jobs exercise real window focus and stay GitHub-only.
export function supportsMacHost(job) {
  return job.name === 'Runtime tests (' + label + ')' && job.labels?.length === 1 && job.labels[0] === label;
}

export function assertIntelHost({platform, arch, version, hardware, translated}) {
  // An x64 Node running under Rosetta also says darwin-x64. Check the
  // physical machine and actual OS release, not the process ABI alone.
  if (platform !== 'darwin' || arch !== 'x64' || !/^15(?:\.\d+){1,2}$/u.test(version)
    || hardware !== 'x86_64' || !['0', ''].includes(translated)) {
    throw Error('Runtime host fallback requires native Intel macOS 15');
  }
}

function requireNativeHost() {
  const read = (file, ...args) => execFileSync(file, args, {encoding: 'utf8'}).trim();
  assertIntelHost({platform: process.platform, arch: process.arch,
    version: read('/usr/bin/sw_vers', '-productVersion'),
    hardware: read('/usr/sbin/sysctl', '-n', 'hw.machine'),
    // Intel kernels may not expose this Apple Silicon-only flag.
    translated: read('/usr/sbin/sysctl', '-in', 'sysctl.proc_translated')});
}

// Use the very same ordered host test list as the hosted shell step. Never
// execute YAML/shell text. Admit only direct test paths, and require every
// test file in tests/ exactly once, just like trelio-workspace.test.mjs.
export function macHostTests(workflow, tests) {
  const block = workflow.replaceAll('\r\n', '\n').match(/^  node-tests:\n([\s\S]+?)(?=^  [\w-]+:)/mu)?.[1];
  const rows = block?.match(/- name: Run host runtime tests\n[^\n]*\n        run: \|\n([\s\S]+?)\n\n      - name: Build deterministic runtime packages/u)?.[1];
  // A newly added action or setup command would otherwise be silently
  // omitted by the adapter while still receiving a successful job receipt.
  const steps = [...(block ?? '').matchAll(/^      (?:- |  )(?:uses|run): (.+)$/gmu)].map(match => match[1]);
  const reviewed = ['actions/checkout@v4', 'actions/download-artifact@v4', 'actions/checkout@v4',
    'actions/checkout@v4', 'actions/setup-node@v4', ...setup.map(step => step.join(' ')), '|', '|'];
  if (!rows || !block.includes('node-version: ' + nodeVersion + '\n')
    || steps.length !== reviewed.length || steps.some((step, index) => step !== reviewed[index])
    || !block.includes('repository: trelio-ru/agent-skills\n          ref: ' + skillsRef + '\n')
    || !block.includes('repository: trelio-ru/agent-workspaces\n          path: _contracts/agent-workspaces\n')
    || !block.trimEnd().endsWith([
      'node scripts/build-host-runtime-package.mjs --runtime-version 0.0.0 --output "$RUNNER_TEMP/runtime-a.skillpkg"',
      'node scripts/build-host-runtime-package.mjs --runtime-version 0.0.0 --output "$RUNNER_TEMP/runtime-b.skillpkg"',
      'cmp "$RUNNER_TEMP/runtime-a.skillpkg" "$RUNNER_TEMP/runtime-b.skillpkg"',
    ].join('\n          '))) {
    throw Error('Unrecognized runtime host CI contract');
  }
  const suites = rows.split('\n').map(row => /^          node ((?:tests|scripts)\/[a-z0-9-]+\.test\.mjs)$/u.exec(row)?.[1]);
  const expected = new Set(['scripts/runtime-ci-plan.test.mjs', 'scripts/runtime-main-checks.test.mjs',
    ...tests.filter(file => file.endsWith('.test.mjs')).map(file => 'tests/' + file)]);
  if (suites.some(file => !expected.delete(file)) || expected.size) throw Error('Incomplete or unsupported runtime host suite');
  return suites;
}

export async function runMacHost({job, run, source, cwd, root, command}, workerArtifact,
  {verifyHost = requireNativeHost, installWorker = installReleaseWorker} = {}) {
  if (!supportsMacHost(job) || run.event !== 'workflow_dispatch' || run.path !== '.github/workflows/runtime-tests.yml'
    || run.repository.full_name !== 'trelio-ru/agent-workspaces-runtime' || run.head_sha !== job.head_sha
    || run.id !== job.run_id || run.run_attempt !== job.run_attempt) throw Error('Wrong macOS host release run');
  verifyHost();
  const suites = macHostTests(fs.readFileSync(path.join(source, '.github/workflows/runtime-tests.yml'), 'utf8'),
    fs.readdirSync(path.join(source, 'tests')));
  const env = {RUNNER_TEMP: root, TRELIO_AGENT_SKILLS_ROOT: path.join(source, '_contracts/agent-skills'),
    TRELIO_AGENT_WORKSPACES_PLUGIN_ROOT: path.join(source, '_contracts/agent-workspaces/plugins/trelio-agent-workspaces')};
  const step = (program, ...args) => command(program, args, env);
  // Check the executable resolved by the isolated PATH: it is used by each
  // direct suite and by npm scripts, not necessarily the coordinator's Node.
  step('node', '-e', "if (process.platform !== 'darwin' || process.arch !== 'x64' || process.versions.node !== '" +
    nodeVersion + "') throw Error('Wrong Intel runtime test Node')");
  // The shared runner exports an archive. Bootstrap and Git regression tests
  // require HEAD, so populate a fresh private Git directory with only this
  // commit. Never attach the temporary source to a developer's worktree.
  step('git', 'init', '-q');
  step('git', 'fetch', '--quiet', '--no-tags', '--depth=1', cwd, run.head_sha);
  step('git', 'update-ref', '--no-deref', 'HEAD', run.head_sha);
  step('git', 'read-tree', 'HEAD');
  step('git', 'diff', '--quiet', '--no-ext-diff', '--no-textconv', 'HEAD', '--');
  await installWorker({cwd, root, source, run, workerArtifact});
  // As in actions/checkout: a fixed provider commit and the stable shell's
  // default HEAD. FETCH_HEAD freezes that exact revision for all test files.
  for (const [repo, ref] of [['agent-skills', skillsRef], ['agent-workspaces', 'HEAD']]) {
    const dir = '_contracts/' + repo;
    step('git', 'init', '-q', dir);
    step('git', '-C', dir, 'fetch', '--quiet', '--no-tags', '--depth=1', 'https://github.com/trelio-ru/' + repo + '.git', ref);
    step('git', '-C', dir, 'checkout', '--quiet', '--detach', 'FETCH_HEAD');
  }
  for (const args of setup) step(...args);
  for (const file of suites) step('node', file);
  // These disposable deterministic fixtures are never release artifacts.
  const packages = ['runtime-a.skillpkg', 'runtime-b.skillpkg'].map(file => path.join(root, file));
  for (const file of packages) step('node', 'scripts/build-host-runtime-package.mjs', '--runtime-version', '0.0.0', '--output', file);
  step('cmp', ...packages);
}
