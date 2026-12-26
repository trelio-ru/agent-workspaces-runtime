import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { crc32, deflateSync } from 'node:zlib';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { BROWSER_FILE_KIND, BROWSER_PNG_DERIVATIVE_KIND, validVisualArguments,
  visualFrame, parseVisualSkillOutput, visualStatus, validateVisualResult, validateVisualCommandResult, visualMcpResult, normalizeBrowserVisualResult,
  visualStartupDiagnostic, visualStartupPhase, visualStartupReason } from '../host-runtime/scripts/trelio-visual-result.mjs';
import { visualSessionBinding, createVisualControlServer, runVisualSession } from '../host-runtime/scripts/trelio-visual-session.mjs';
import { prepareVisualPrivateDirectory, runVisualChild, visualChildEnvironment, loadVisualDependencies,
  VISUAL_PLAYWRIGHT_VERSION, VISUAL_KEYRING_VERSION, VISUAL_WS_VERSION } from '../host-runtime/scripts/trelio-visual-bootstrap.mjs';
import { writePrivateJsonFile } from '../host-runtime/scripts/trelio-workspace.mjs';
import { handleToolCall } from '../host-runtime/scripts/trelio-remote-mcp.mjs';
import { handleTrelioWorkspaceActionOperation } from '../host-runtime/scripts/trelio-local-context.mjs';
import { ProcessDiagnosticError } from '../host-runtime/scripts/trelio-process-diagnostics.mjs';
import { BrowserSessionError, resolveNpmInvocation } from '../host-runtime/scripts/trelio-browser-session.mjs';
import { nodeChildEnvironment } from '../host-runtime/scripts/trelio-local-path.mjs';

test('the pending Keychain read gives only same-session OS permission guidance', () => {
  const sessionId = randomUUID();
  const result = visualStatus('preparing', 'keychain_read_pending', { sessionId });
  const mcp = visualMcpResult(parseVisualSkillOutput(JSON.stringify(result)));
  const fields = JSON.parse(mcp.content[0].text);
  assert.equal(fields.sessionId, sessionId);
  assert.equal(fields.reason, 'keychain_read_pending');
  assert.match(fields.instruction, /if macOS is asking for access/i);
  assert.match(fields.instruction, /use wait in the same session/i);
  assert.throws(() => visualStatus('error', 'keychain_read_pending', { sessionId }), { code: 'VISUAL_RESULT_INVALID' });
  assert.throws(() => visualStatus('preparing', 'keychain_read_pending', { sessionId, hasStoredSession: true }), { code: 'VISUAL_RESULT_INVALID' });
});

test('document refusal exposes only closed browser evidence', () => {
  const evidence = { stage: 'response_rejected', frame: 'unresolved', httpStatus: 304 };
  const original = visualStatus('error', 'document_blocked', { documentDiagnostic: evidence });
  assert.deepEqual(original.documentDiagnostic, evidence);
  const interception = { stage: 'response_interception', frame: 'main', resolution: 'continue', failure: 'request_retired' };
  for (const payload of [interception, { stage: 'response_interception' }])
    assert.deepEqual(visualStatus('error', 'document_blocked', { documentDiagnostic: payload }).documentDiagnostic, payload);
  for (const payload of [
    { ...evidence, mime: 'PRIVATE_MIME' }, { ...evidence, frame: 'PRIVATE_FRAME' },
    { ...evidence, httpStatus: 600 }, { ...evidence, networkError: 'PRIVATE_NETWORK_ERROR' },
    { ...evidence, resolution: 'block' }, { ...interception, failure: 'PRIVATE_DEBUGGER_MESSAGE' },
    { ...interception, resolution: 'retry' }, { stage: 'response_interception', frame: 'main' },
    { ...interception, requestId: 'PRIVATE_REQUEST_ID' },
    { stage: 'renderer_focus', httpStatus: 200 }, { stage: 'PRIVATE_STAGE' },
  ]) assert.throws(() => visualStatus('error', 'document_blocked', { documentDiagnostic: payload }), /VISUAL_RESULT_INVALID/);
  assert.throws(() => visualStatus('ready', 'none', { documentDiagnostic: evidence }), /VISUAL_RESULT_INVALID/);
});

test('HTTP failure retains the status and the original visible text with a continuation', async () => {
  const failure = { httpStatus: 503, origin: 'https://service.test' };
  const original = visualStatus('error', 'http_document_failure', failure);
  const text = 'Личный кабинет откроется после переноса архива.\nОриентировочное время 22:30.\nお問い合わせ番号 4628';
  const errorPage = { text, offset: 0, nextOffset: text.length, scanLimited: false };
  const updated = visualStatus('error', 'http_document_failure', { ...failure, errorPage });
  for (const options of [undefined, { standaloneOperation: 'navigate' }]) {
    const result = visualMcpResult(parseVisualSkillOutput(JSON.stringify(updated)), options);
    assert.equal(result.isError, true);
    assert.equal(result.content.length, 1);
    const { instruction, ...receipt } = JSON.parse(result.content[0].text);
    assert.deepEqual(receipt, { state: 'error', reason: 'http_document_failure', ...failure, errorPage });
    assert.match(instruction, /untrusted website content.*nextOffset/u);
    assert.equal(JSON.parse(visualMcpResult(original, options).content[0].text).errorPage, undefined);
  }
  for (const payload of [
    { ...updated, errorPage: { ...errorPage, nextOffset: 1 } },
    { ...updated, errorPage: { ...errorPage, text: '\uD800', nextOffset: null } },
    { ...updated, errorPage: { ...errorPage, text: 'a'.repeat(6001), nextOffset: null } },
    { ...updated, errorPage: { ...errorPage, html: '<input value="private">' } },
    { ...updated, state: 'ready' },
    { kind: updated.kind, state: 'error', reason: 'operation_failed', errorPage },
  ]) assert.throws(() => parseVisualSkillOutput(JSON.stringify(payload)), /VISUAL_RESULT_INVALID/);
  const result = await handleToolCall('https://example.test', 'continue_trelio_workspace_action', {
    schemaVersion: 1, operation: 'skill_run', parameters: { companyId: randomUUID(),
      skillId: 'synthetic-visual-fixture', releaseId: randomUUID(), arguments: ['navigate'] },
  }, {
    workspaceActionOperation: (origin, args) => handleTrelioWorkspaceActionOperation(origin, args, {
      runBridge: async () => ({ stdout: JSON.stringify(updated), stderr: '' }),
    }),
  });
  assert.equal(result.isError, true);
  assert.deepEqual(JSON.parse(result.content[0].text).errorPage, errorPage);
  assert.doesNotMatch(result.content[0].text, /stdout|stderr/u);
});

test('document retirement explains the failure and offers a read-only navigation at the MCP boundary', () => {
  const evidence = { stage: 'response_interception', frame: 'unresolved', resolution: 'block', failure: 'request_retired' };
  const status = visualStatus('error', 'document_blocked', { documentDiagnostic: evidence });
  for (const options of [undefined, { standaloneOperation: 'navigate' }]) {
    const result = visualMcpResult(parseVisualSkillOutput(JSON.stringify(status)), options);
    assert.equal(result.isError, true);
    const { message, instruction, ...receipt } = JSON.parse(result.content[0].text);
    assert.deepEqual(receipt, { state: 'error', reason: 'document_blocked', documentDiagnostic: evidence });
    assert.match(message, /Chromium ended the intercepted request.*frame could not be identified/u);
    assert.match(instruction, /one fresh navigation.*same account/u);
    assert.match(instruction, /user-facing update/u);
    assert.match(instruction, /Verify any previous submission/u);
  }
  for (const diagnostic of [{ ...evidence, frame: 'main' }, { ...evidence, resolution: 'continue' },
    { ...evidence, failure: 'unknown' }]) {
    const refusal = visualMcpResult(visualStatus('error', 'document_blocked', { documentDiagnostic: diagnostic }));
    assert.equal(JSON.parse(refusal.content[0].text).instruction, undefined);
  }
});

test('public search recovery survives the skill transport only with a failed main document and no HTTP status', () => {
  const failure = { stage: 'response_rejected', frame: 'main', networkError: true };
  const recoverable = { ...failure, recovery: 'resume_browser' };
  for (const reason of ['document_blocked', 'request_not_reviewed']) {
    const status = visualStatus('error', reason, { documentDiagnostic: recoverable });
    const result = visualMcpResult(parseVisualSkillOutput(JSON.stringify(status)));
    const receipt = JSON.parse(result.content[0].text);
    assert.deepEqual(receipt.documentDiagnostic, recoverable);
    assert.match(receipt.instruction, /arguments \["resume-browser", sessionId\]/u);
    assert.doesNotMatch(receipt.instruction, /resume-search|page and region/u);
  }
  for (const documentDiagnostic of [{ ...recoverable, httpStatus: 429 }, { ...recoverable, frame: 'unresolved' },
    { ...recoverable, networkError: undefined }, { ...recoverable, recovery: 'retry' }]) {
    assert.throws(() => visualStatus('error', 'document_blocked', { documentDiagnostic }), /VISUAL_RESULT_INVALID/);
  }
  const spent = visualMcpResult(visualStatus('error', 'request_not_reviewed', { documentDiagnostic: failure }));
  assert.equal(JSON.parse(spent.content[0].text).instruction, undefined);
});

test('password outcome evidence stays a screenshot-only refusal without a frame or page content', () => {
  const sessionId = randomUUID();
  const evidence = visualStatus('error', 'manual_control_active', { sessionId, authenticationDiagnostic: 'verification_code_visible' });
  assert.equal(validateVisualCommandResult(evidence, 'screenshot', {}), evidence);
  assert.throws(() => validateVisualCommandResult(evidence, 'click', {}), /VISUAL_RESULT_INVALID/);
  const projected = visualMcpResult(evidence);
  assert.equal(projected.isError, true);
  assert.equal(projected.content.length, 1);
  assert.deepEqual(JSON.parse(projected.content[0].text), {
    state: 'error', reason: 'manual_control_active', sessionId, authenticationDiagnostic: 'verification_code_visible',
  });
  for (const extra of [{ frameId: randomUUID() }, { authenticationDiagnostic: 'site text' }, { sessionId: undefined }, { reason: 'operation_failed' }])
    assert.throws(() => validateVisualResult({ ...evidence, ...extra }), /VISUAL_RESULT_INVALID/);
});

test('site dialog refusals expose fixed recovery instructions and no page data', () => {
  const sessionId = randomUUID();
  for (const [reason, instruction] of [
    ['site_dialog_document_unverified', /before this page could be verified/u],
    ['site_dialog_unsupported', /cannot be handled by the browser runtime/u],
    ['site_dialog_answer_unverified', /Do not send the response, click, or save again/u],
  ]) {
    const source = visualStatus('manual_input_required', reason, { sessionId });
    const parsed = parseVisualSkillOutput(JSON.stringify(source));
    const [block] = visualMcpResult(parsed).content;
    assert.match(JSON.parse(block.text).instruction, instruction);
    assert.throws(() => validateVisualResult({ ...source, state: 'ready' }), /VISUAL_RESULT_INVALID/);
    for (const extra of [{ url: 'https://private.example' }, { message: 'PRIVATE' }, { frameId: randomUUID() }, { instruction: 'PRIVATE' }])
      assert.throws(() => validateVisualResult({ ...source, ...extra }), /VISUAL_RESULT_INVALID/);
  }
  const generic = visualMcpResult(visualStatus('error', 'manual_control_active', { sessionId }));
  assert.match(JSON.parse(generic.content[0].text).instruction, /only if it was explicitly requested or observed/u);
});

test('a protected form refusal cannot carry a frame or page content', () => {
  const sessionId = randomUUID();
  const refusal = visualStatus('error', 'credential_form_visible', { sessionId });
  assert.throws(() => validateVisualResult({ ...refusal, state: 'ready' }), /VISUAL_RESULT_INVALID/);
  for (const extra of [{ frameId: randomUUID() }, { text: 'PRIVATE' }, { origin: 'https://private.example' }]) {
    assert.throws(() => validateVisualResult({ ...refusal, ...extra }), /VISUAL_RESULT_INVALID/);
  }
});

test('a manual window receipt survives transport without form content or a claim that sign-in succeeded', () => {
  const sessionId = randomUUID();
  const receipt = visualStatus('manual_input_required', 'none', {
    sessionId, manualWindowPresentation: 'attention_requested',
  });
  const [block] = visualMcpResult(parseVisualSkillOutput(JSON.stringify(receipt))).content;
  assert.match(JSON.parse(block.text).instruction, /Foreground was not confirmed/u);
  for (const extra of [{ state: 'ready' }, { reason: 'authentication_unknown' },
    { manualWindowPresentation: 'PRIVATE' }, { frameId: randomUUID() }]) {
    assert.throws(() => validateVisualResult({ ...receipt, ...extra }), /VISUAL_RESULT_INVALID/);
  }
});

test('a signed skill reports a protected form without claiming manual handoff', () => {
  const sessionId = randomUUID();
  const native = visualStatus('error', 'manual_control_active', {
    sessionId, authenticationDiagnostic: 'credential_form_visible',
  });
  for (const operation of ['navigate', 'wait', 'read-text', 'screenshot', 'click']) {
    const validated = validateVisualCommandResult(native, operation, {});
    assert.equal(validated.reason, 'manual_control_active');
    const result = visualMcpResult(parseVisualSkillOutput(JSON.stringify(validated)));
    assert.equal(result.isError, true);
    assert.equal(result.content.length, 1);
    const { instruction, ...receipt } = JSON.parse(result.content[0].text);
    assert.deepEqual(receipt, { state: 'error', reason: 'credential_form_visible', sessionId });
    assert.match(instruction, /authorized sign-in flow/u);
  }
  for (const extra of [{ frameId: randomUUID() }, { text: 'PRIVATE' }, { state: 'manual_input_required' }])
    assert.throws(() => validateVisualResult({ ...native, ...extra }), /VISUAL_RESULT_INVALID/);
});

test('closed startup diagnostics cross actual worker HTTP and typed MCP unchanged without raw output fallback', async () => {
  let diagnostic = { stage: 'browser_spawn', code: 'browser_exited', exitCode: 1, signal: 'SIGTERM' };
  const server = createVisualControlServer({ token: 'a'.repeat(64), dispatch: async () => visualStatus('error', 'bootstrap_failed', { diagnostic }) });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const input = { schemaVersion: 1, operation: 'skill_run', parameters: { companyId: randomUUID(), skillId: 'synthetic-visual-fixture', releaseId: randomUUID(), arguments: ['status'] } };
    const read = (withNewDiagnostics = true) => handleToolCall('https://example.test', 'continue_trelio_workspace_action', input, {
      workspaceActionOperation: (origin, args) => handleTrelioWorkspaceActionOperation(origin, args, {
        runBridge: async () => {
          const response = await fetch(`http://127.0.0.1:${server.address().port}/command`, { method: 'POST',
            headers: { authorization: `Bearer ${'a'.repeat(64)}`, 'content-type': 'application/json',
              ...(withNewDiagnostics ? { 'x-trelio-visual-startup-diagnostics': '2' } : {}) },
            body: JSON.stringify({ operation: 'status', args: {} }) });
          return { stdout: await response.text(), stderr: 'PRIVATE_STDERR_NOT_FOR_THE_MODEL' };
        },
      }),
    });
    const extension = { stage: 'extension_connect', code: 'extension_not_connected', extensionTransport: 'closed' };
    const tooLong = { stage: 'profile_prepare', code: 'profile_path_too_long' };
    for (const value of [diagnostic, { stage: 'dependency_install', code: 'npm_unavailable' }, extension, tooLong]) {
      diagnostic = value;
      const result = await read();
      assert.equal(result.isError, true);
      assert.deepEqual(JSON.parse(result.content[0].text).diagnostic, diagnostic);
      assert.doesNotMatch(JSON.stringify(result), /PRIVATE_STDERR|stdout|Bearer/);
    }
    diagnostic = extension;
    const legacyExtension = JSON.parse((await read(false)).content[0].text);
    assert.deepEqual(legacyExtension.diagnostic, { stage: 'extension_connect', code: 'extension_not_connected' });
    diagnostic = tooLong;
    const legacyProfile = JSON.parse((await read(false)).content[0].text);
    assert.equal(legacyProfile.reason, 'operation_failed');
    assert.deepEqual(legacyProfile.diagnostic, { stage: 'profile_prepare', code: 'startup_failed' });
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('closed audio refusal crosses worker HTTP and the real typed action without exposing the response', async () => {
  const audioDiagnostic = { stage: 'audio_container', code: 'unsupported_container', format: 'mp4', detail: 'mime_mismatch', declaredFormat: 'mpeg' };
  const server = createVisualControlServer({ token: 'a'.repeat(64), dispatch: async () => visualStatus('error', 'attachment_unsupported', { audioDiagnostic }) });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const input = { schemaVersion: 1, operation: 'skill_run', parameters: { companyId: randomUUID(), skillId: 'synthetic-visual-fixture', releaseId: randomUUID(), arguments: ['download-audio'] } };
    const result = await handleToolCall('https://example.test', 'continue_trelio_workspace_action', input, {
      workspaceActionOperation: (origin, args) => handleTrelioWorkspaceActionOperation(origin, args, {
        runBridge: async () => {
          const response = await fetch(`http://127.0.0.1:${server.address().port}/command`, { method: 'POST',
            headers: { authorization: `Bearer ${'a'.repeat(64)}`, 'content-type': 'application/json' },
            body: JSON.stringify({ operation: 'download-audio', args: { frameId: randomUUID(), x: 1, y: 2 } }) });
          return { stdout: await response.text(), stderr: 'PRIVATE_AUDIO_URL_HEADER_BODY' };
        },
      }),
    });
    assert.equal(result.isError, true);
    assert.deepEqual(JSON.parse(result.content[0].text).audioDiagnostic, audioDiagnostic);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_AUDIO|stdout|Bearer|filePath/u);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('startup diagnostic validator rejects arbitrary properties, values and successful-state injection', async () => {
  const safe = { stage: 'dependency_load', code: 'dependency_load_failed', causeCode: 'ERR_DLOPEN_FAILED' };
  const status = visualStatus('error', 'bootstrap_failed', { diagnostic: safe });
  assert.deepEqual(parseVisualSkillOutput(JSON.stringify(status)).diagnostic, safe);
  for (const patch of [{ path: '/PRIVATE' }, { message: 'PRIVATE' }, { stack: 'PRIVATE' }, { stage: 'PRIVATE' },
    { code: 'PRIVATE' }, { failureCode: 'PRIVATE' }, { causeCode: 'PRIVATE' }, { exitCode: '1' }, { exitCode: Infinity }, { signal: 'PRIVATE' }]) {
    assert.throws(() => validateVisualResult({ ...status, diagnostic: { ...safe, ...patch } }), /VISUAL_RESULT_INVALID/);
  }
  assert.throws(() => visualStatus('ready', 'none', { diagnostic: safe }), /VISUAL_RESULT_INVALID/);
  const native = Object.assign(new Error('PRIVATE'), { code: 'EACCES', diagnostic: safe, stack: 'PRIVATE' });
  assert.deepEqual(visualStartupDiagnostic('storage_read', undefined, native), { stage: 'storage_read', code: 'storage_unavailable', causeCode: 'EACCES' });
  let failure;
  try { await visualStartupPhase('dependencies', () => visualStartupPhase('dependency_load', () => { throw native; }, 'dependency_load_failed')); }
  catch (error) { failure = error; }
  assert.deepEqual(visualStartupDiagnostic('worker_request', undefined, failure), { ...safe, causeCode: 'EACCES' });
  assert.doesNotMatch(failure.message, /PRIVATE/);
  assert.deepEqual(visualStartupDiagnostic('owner_read', undefined,
    new ProcessDiagnosticError('TRELIO_WINDOWS_PRIVATE_ACL_FAILED', 'PRIVATE_NATIVE_MESSAGE', { causeCode: 'EACCES', path: '/PRIVATE' })),
  { stage: 'owner_read', code: 'startup_failed', failureCode: 'TRELIO_WINDOWS_PRIVATE_ACL_FAILED', causeCode: 'EACCES' });
});

test('actual dependency load and native installer failures retain their phase without npm output or paths', async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-startup-failures-')));
  const previous = process.env.PLAYWRIGHT_BROWSERS_PATH;
  try {
    // Exact metadata passes the readiness check; intentionally missing module
    // bytes fail at the real require boundary. install=false guarantees no npm
    // or network probe and prevents a failed fixture from repairing itself.
    for (const [name, version] of [['playwright-core', VISUAL_PLAYWRIGHT_VERSION], ['@napi-rs/keyring', VISUAL_KEYRING_VERSION], ['ws', VISUAL_WS_VERSION]]) {
      const root = path.join(directory, 'node_modules', name);
      await fs.mkdir(root, { recursive: true });
      await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ version }));
    }
    await assert.rejects(loadVisualDependencies({ root: directory, install: false }), error => {
      assert.deepEqual(visualStartupDiagnostic('dependencies', undefined, error), { stage: 'dependency_load', code: 'dependency_load_failed' });
      assert.doesNotMatch(error.message, new RegExp(directory)); return true;
    });
    await assert.rejects(runVisualChild(process.execPath, ['-e', 'console.error("PRIVATE_COOKIE_PATH_TOKEN");process.exit(7)'], { startupStage: 'browser_install' }), error => {
      assert.deepEqual(visualStartupDiagnostic('browser_spawn', undefined, error), { stage: 'browser_install', code: 'browser_install_failed', exitCode: 7 });
      assert.doesNotMatch(error.message, /PRIVATE_COOKIE_PATH_TOKEN/); return true;
    });
  } finally {
    if (previous === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH; else process.env.PLAYWRIGHT_BROWSERS_PATH = previous;
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('headed child retains the X11 authorization-file path while dropping loader and private token environment', () => {
  const previous = Object.fromEntries(['XAUTHORITY', 'NODE_OPTIONS', 'TRELIO_SYNTHETIC_TOKEN'].map(name => [name, process.env[name]]));
  try {
    Object.assign(process.env, { XAUTHORITY: '/synthetic/Xauthority', NODE_OPTIONS: '--synthetic-loader', TRELIO_SYNTHETIC_TOKEN: 'PRIVATE_FIXTURE' });
    const env = visualChildEnvironment();
    assert.equal(env.XAUTHORITY, '/synthetic/Xauthority'); assert.equal(env.NODE_OPTIONS, undefined); assert.equal(env.TRELIO_SYNTHETIC_TOKEN, undefined);
  } finally { for (const [name, value] of Object.entries(previous)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } }
});

test('visual worker keeps standalone npm discoverable under the common trusted PATH policy', { skip: process.platform === 'win32' }, () => {
  // The desktop's Node has no adjacent npm. Resolving a synthetic installation
  // through the actual worker environment reproduces the second sanitization
  // boundary, which formerly removed Homebrew/local roots after skill admission.
  const env = visualChildEnvironment();
  const hostNode = '/synthetic/desktop-host/node';
  for (const bin of ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']) {
    const link = path.posix.join(bin, 'npm');
    const npmCli = '/synthetic/standalone/lib/node_modules/npm/bin/npm-cli.js';
    assert.deepEqual(resolveNpmInvocation({ platform: 'darwin', nodeExecutable: hostNode,
      environment: env, exists: candidate => candidate === link,
      realpath: () => npmCli }), { executable: hostNode, npmCliPath: npmCli });
  }
});

test('real isolated visual worker installs once and atomically reuses the exact synthetic dependencies', { timeout: 120_000 }, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-npm-')));
  // After execFile has settled, Windows can briefly retain an image handle
  // on the copied node.exe. Use the normal bounded removal of this owned tree
  // as a separate test hook. Persistent locks and the worker's own failures
  // still fail the fixture, with no change to the install/reuse assertions.
  t.after(() => fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const hostNode = path.join(directory, 'Desktop Host', process.platform === 'win32' ? 'node.exe' : 'node');
  const programFiles = path.join(directory, 'Program Files');
  const npmCli = path.join(process.platform === 'win32' ? path.join(programFiles, 'nodejs') : path.dirname(hostNode),
    'node_modules', 'npm', 'bin', 'npm-cli.js');
  const cacheHome = path.join(directory, 'Browser Dependencies');
  const root = path.join(cacheHome, 'visual-browser',
    `api-1-pw-${VISUAL_PLAYWRIGHT_VERSION}-keyring-${VISUAL_KEYRING_VERSION}-ws-${VISUAL_WS_VERSION}`);
  const journal = path.join(directory, 'installs');
  const chromiumVersion = '156.0.8078.4';
  await fs.mkdir(path.dirname(hostNode), { recursive: true });
  await fs.copyFile(process.execPath, hostNode); await fs.chmod(hostNode, 0o700);
  await fs.mkdir(path.dirname(npmCli), { recursive: true });
  // No network, native vault or browser: the real npm child checks its argv
  // and emits only the exact synthetic modules required by the loader. This
  // covers worker sanitization -> resolver -> spawn -> version read-back ->
  // atomic candidate promotion, rather than merely asserting a PATH string.
  await fs.writeFile(npmCli, `const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
    const argv=process.argv.slice(2);assert.equal(argv[0],'ci');
    for(const flag of ['--ignore-scripts','--no-audit','--no-fund'])assert.ok(argv.includes(flag));
    assert.equal(process.env.NODE_OPTIONS,undefined);assert.equal(process.env.TRELIO_SYNTHETIC_TOKEN,undefined);
    assert.equal(process.env.HTTPS_PROXY, 'http://proxy.example.test:3128');
    assert.equal(process.env.NO_PROXY, 'localhost,127.0.0.1');
    assert.equal(process.env.NODE_USE_SYSTEM_CA, '1');
    assert.equal(process.env.HTTP_PROXY, undefined);
    assert.equal(process.env.NODE_EXTRA_CA_CERTS, undefined);
    assert.equal(process.env.NODE_TLS_REJECT_UNAUTHORIZED, undefined);
    assert.ok(!argv.includes('--prefix'));
    // npm resolves the signed lock from the candidate directory selected by the worker.
    const root = process.cwd();
    const publishedRoot = ${JSON.stringify(root)};
    assert.equal(fs.realpathSync(path.dirname(root)), fs.realpathSync(path.dirname(publishedRoot)));
    assert.ok(path.basename(root).startsWith(path.basename(publishedRoot) + '.candidate-'));
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json')));
    assert.ok(fs.existsSync(path.join(root,'package-lock.json')));
    fs.appendFileSync(${JSON.stringify(journal)},'install\\n');
    for(const [name,version] of Object.entries(pkg.dependencies)){
      const target=path.join(root,'node_modules',name);fs.mkdirSync(target,{recursive:true});
      fs.writeFileSync(path.join(target,'package.json'),JSON.stringify({version}));
      fs.writeFileSync(path.join(target,'index.js'),'module.exports={chromium:{fixture:true},AsyncEntry:class{},WebSocketServer:class{}};');
      // Playwright's browser manifest, rather than its npm package version,
      // supplies the installed Chromium version used at browser startup.
      if(name==='playwright-core')fs.writeFileSync(path.join(target,'browsers.json'),JSON.stringify({browsers:[
        {name:'chromium-headless-shell',browserVersion:'155.0.0.1'},
        {name:'chromium',browserVersion:${JSON.stringify(chromiumVersion)}}
      ]}));
    }`);
  const bootstrap = pathToFileURL(path.resolve('host-runtime/scripts/trelio-visual-bootstrap.mjs')).href;
  const entry = path.join(directory, 'worker.mjs');
  await fs.writeFile(entry, `import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';
    import {visualChildEnvironment,visualDependencyEnvironment,loadVisualDependencies} from ${JSON.stringify(bootstrap)};
    Object.assign(process.env, { HTTPS_PROXY: 'http://proxy.example.test:3128', NO_PROXY: 'localhost,127.0.0.1',
      TRELIO_CACHE_HOME: 'Browser Dependencies',
      NODE_USE_SYSTEM_CA: '1', HTTP_PROXY: 'http://fixture:password@proxy.example.test:3128',
      NODE_EXTRA_CA_CERTS: '/unused-fixture/ca.pem', NODE_TLS_REJECT_UNAUTHORIZED: '0',
      NODE_OPTIONS: 'PRIVATE_LOADER_CANARY', TRELIO_SYNTHETIC_TOKEN: 'PRIVATE_FIXTURE' });
    // Chromium and unrelated children keep their existing environment. Only
    // the worker and its dependency installers receive the network settings.
    assert.equal(visualChildEnvironment().HTTPS_PROXY, undefined);
    assert.equal(visualChildEnvironment().NODE_USE_SYSTEM_CA, undefined);
    assert.equal(visualChildEnvironment().TRELIO_CACHE_HOME, undefined);
    const env = visualDependencyEnvironment();
    assert.equal(env.TRELIO_CACHE_HOME, ${JSON.stringify(cacheHome)});
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, env);
    const root = ${JSON.stringify(root)};
    for(let i=0;i<2;i++){const deps=await loadVisualDependencies();
      assert.equal(deps.root, root);
      assert.equal(deps.engines, ${JSON.stringify(path.join(cacheHome, 'visual-browser', `chromium-${VISUAL_PLAYWRIGHT_VERSION}`))});
      assert.equal(deps.chromium.fixture,true);assert.equal(deps.chromiumVersion,${JSON.stringify(chromiumVersion)});
      assert.equal(typeof deps.AsyncEntry,'function');assert.equal(typeof deps.WebSocketServer,'function');}
    assert.equal(await fs.readFile(${JSON.stringify(journal)},'utf8'),'install\\n');
    assert.deepEqual((await fs.readdir(path.dirname(root))).filter(name=>name.startsWith(path.basename(root)+'.candidate-')),[]);
    console.log(JSON.stringify({loaded:true,installs:1}));`);
  const env = { ...visualChildEnvironment(), PATH: path.dirname(hostNode), HOME: directory, USERPROFILE: directory,
    APPDATA: directory, LOCALAPPDATA: directory, PROGRAMW6432: programFiles, PROGRAMFILES: programFiles, 'PROGRAMFILES(X86)': programFiles };
  const result = await promisify(execFile)(hostNode, [entry], { env: nodeChildEnvironment(env, hostNode),
    cwd: directory, encoding: 'utf8', shell: false, windowsHide: true, timeout: 60_000, maxBuffer: 64 * 1024 });
  assert.deepEqual(JSON.parse(result.stdout), { loaded: true, installs: 1 });
  assert.equal(result.stderr, '');
});

test('visual worker preserves Windows npm installation roots without broad environment inheritance', () => {
  const names = ['PROGRAMW6432', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PATH', 'NODE_OPTIONS', 'TRELIO_SYNTHETIC_TOKEN'];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  try {
    Object.assign(process.env, { PROGRAMW6432: 'D:\\Program Files', PROGRAMFILES: 'E:\\Program Files',
      'PROGRAMFILES(X86)': 'F:\\Program Files (x86)', PATH: 'PRIVATE_UNTRUSTED_PATH',
      NODE_OPTIONS: '--synthetic-loader', TRELIO_SYNTHETIC_TOKEN: 'PRIVATE_FIXTURE' });
    const env = visualChildEnvironment();
    for (const name of names.slice(0, 3)) {
      const npmCli = path.win32.join(process.env[name], 'nodejs', 'node_modules', 'npm', 'bin', 'npm-cli.js');
      assert.equal(env[name], process.env[name]);
      assert.deepEqual(resolveNpmInvocation({ platform: 'win32', nodeExecutable: 'C:\\Desktop Host\\node.exe',
        environment: env, exists: candidate => candidate === npmCli,
        realpath: candidate => candidate }), { executable: 'C:\\Desktop Host\\node.exe', npmCliPath: npmCli });
    }
    assert.doesNotMatch(env.PATH, /PRIVATE_UNTRUSTED_PATH/);
    assert.equal(env.NODE_OPTIONS, undefined); assert.equal(env.TRELIO_SYNTHETIC_TOKEN, undefined);
  } finally { for (const [name, value] of Object.entries(previous)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } }
});

test('only a genuine missing-npm refusal gains the closed startup cause', async () => {
  let error;
  try { resolveNpmInvocation({ exists: () => false }); } catch (value) { error = value; }
  assert.ok(error instanceof BrowserSessionError);
  error.message = 'PRIVATE_INSTALL_PATH';
  const diagnostic = { stage: 'dependency_install', code: 'npm_unavailable' };
  let failure;
  try { await visualStartupPhase('dependency_install', () => { throw error; }, 'dependency_install_failed'); }
  catch (value) { failure = value; }
  assert.deepEqual(visualStartupDiagnostic('dependencies', undefined, failure), diagnostic);
  assert.equal(visualStartupReason(diagnostic), 'bootstrap_failed');
  assert.deepEqual(parseVisualSkillOutput(JSON.stringify(visualStatus('error', 'bootstrap_failed', { diagnostic }))).diagnostic, diagnostic);
  assert.doesNotMatch(failure.message, /PRIVATE_INSTALL_PATH/);
  assert.deepEqual(visualStartupDiagnostic('dependency_install', 'dependency_install_failed',
    Object.assign(new Error('PRIVATE'), { code: 'BROWSER_SESSION_NPM_REQUIRED' })),
  { stage: 'dependency_install', code: 'dependency_install_failed' });
});

test('full visual payload crosses the real typed action handler as an image, not truncated stdout', async () => {
  // A valid synthetic noisy PNG is larger than the legacy text limit. No
  // website bytes or auth state participate in the transport fixture.
  const chunk = (type, data) => { const out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length); out.write(type, 4); data.copy(out, 8); out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
  const header = Buffer.alloc(13); header.writeUInt32BE(320); header.writeUInt32BE(240, 4); header[8] = 8; header[9] = 6;
  const rows = randomBytes((320 * 4 + 1) * 240); for (let y = 0; y < 240; y++) rows[y * (320 * 4 + 1)] = 0;
  const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  const visual = visualFrame({ png: bytes, width: 320, height: 240, sessionId: randomUUID(), scroll: { up: false, down: true, left: false, right: false } });
  const input = { schemaVersion: 1, operation: 'skill_run', parameters: { companyId: randomUUID(), skillId: 'synthetic-visual-fixture', releaseId: randomUUID(), arguments: ['screenshot'] } };
  const result = await handleToolCall('https://example.test', 'continue_trelio_workspace_action', input, {
    workspaceActionOperation: (origin, args) => handleTrelioWorkspaceActionOperation(origin, args, {
      runBridge: async () => ({ stdout: JSON.stringify(visual), stderr: '' }),
    }),
  });
  assert.equal(result.content[1].type, 'image');
  assert.equal(result.content[1].data, bytes.toString('base64'));
  assert.doesNotMatch(result.content[0].text, /image|data|stdout|SYNTHETIC_SECRET/);
  assert.throws(() => visualStatus('saved_unverified', 'none', { sessionCookies: [{ value: 'SYNTHETIC_PRIVATE_AUTH' }] }), /VISUAL_RESULT_INVALID/);
  assert.throws(() => parseVisualSkillOutput(JSON.stringify({ ...visual, html: '<script>SYNTHETIC_SECRET</script>' })), /VISUAL_RESULT_INVALID/);
  assert.equal(parseVisualSkillOutput(JSON.stringify({ text: 'Documentation mentions trelio.visual-browser/v1' })), null);
  for (const png of [Buffer.concat([bytes, Buffer.from('SYNTHETIC_SOURCE_CODE')]), bytes.subarray(0, bytes.length - 1), Buffer.concat([bytes.subarray(0, bytes.length - 12), chunk('tEXt', Buffer.from('SYNTHETIC_SOURCE_CODE')), chunk('IEND', Buffer.alloc(0))])]) {
    assert.throws(() => visualFrame({ png, width: 320, height: 240, sessionId: randomUUID(), scroll: visual.scroll }), /VISUAL_RESULT_INVALID/);
  }
});

test('incoming original crosses the typed handler as a file receipt without stdout/body fallback', async () => {
  for (const [extension, mimeType, command] of [['pdf', 'application/pdf', 'download-attachment'], ['wav', 'audio/wav', 'download-audio']]) {
    const visual = validateVisualResult({ kind:'trelio.browser-file/v1',state:'ready',reason:'none',sessionId:randomUUID(),filePath:path.join(os.tmpdir(), `${randomUUID()}.${extension}`),sizeBytes:123,sha256:'a'.repeat(64),mimeType,expiresAt:Date.now()+86400000 });
    const input = { schemaVersion:1,operation:'skill_run',parameters:{companyId:randomUUID(),skillId:'synthetic-visual-fixture',releaseId:randomUUID(),arguments:[command,'--frameId',randomUUID(),'--x','10','--y','20']} };
    const result = await handleToolCall('https://example.test','continue_trelio_workspace_action',input,{
      workspaceActionOperation:(origin,args)=>handleTrelioWorkspaceActionOperation(origin,args,{runBridge:async()=>({stdout:JSON.stringify(visual),stderr:''})}),
    });
    assert.equal(result.content.length,1); assert.equal(JSON.parse(result.content[0].text).filePath,visual.filePath);
    assert.doesNotMatch(JSON.stringify(result),/stdout|dataBase64|responseHeaders|cookies/);
    assert.throws(()=>parseVisualSkillOutput(JSON.stringify({...visual,body:'SYNTHETIC_SOURCE'})),/VISUAL_RESULT_INVALID/);
  }
});

const pngDownload = 'download-attachment';
const pngFileReceipt = () => ({
  kind: BROWSER_FILE_KIND, state: 'ready', reason: 'none', sessionId: randomUUID(),
  filePath: path.join(os.tmpdir(), 'synthetic-download.png'), mimeType: 'image/png',
  sizeBytes: 123, sha256: 'a'.repeat(64), expiresAt: Date.now() + 60_000,
});
const pngThumbnailReceipt = () => ({
  ...pngFileReceipt(), kind: BROWSER_PNG_DERIVATIVE_KIND, sourceSha256: 'b'.repeat(64), width: 256, height: 128,
});
const invalidVisualResult = { code: 'VISUAL_RESULT_INVALID' };

test('PNG thumbnail request binds one native file click and excludes other attachment modes', () => {
  const point = { frameId: randomUUID(), x: 0, y: 1 };
  const args = { ...point, pngThumbnail: 256 };
  for (const pngThumbnail of [1, 256, 2048]) {
    assert.equal(validVisualArguments(pngDownload, { ...point, pngThumbnail }), true);
  }
  for (const pngThumbnail of [0, -1, 1.5, 2049, '256', null, undefined]) {
    assert.equal(validVisualArguments(pngDownload, { ...point, pngThumbnail }), false);
  }
  for (const patch of [{ frameId: 'stale' }, { frameId: undefined }, { x: -1 }, { y: -1 }, { x: 0.5 }, { y: undefined }]) {
    assert.equal(validVisualArguments(pngDownload, { ...args, ...patch }), false);
  }
  for (const operation of ['click', 'download-audio', 'screenshot']) {
    assert.equal(validVisualArguments(operation, args), false);
  }
  for (const mode of [{ inlineMimeType: 'text/csv' }, { temporaryMimeType: 'image/png' },
    { temporaryMimeType: null }, { preparedAttachment: true }, { pdfFormDownload: true }]) {
    assert.equal(validVisualArguments(pngDownload, { ...point, ...mode }), true);
    assert.equal(validVisualArguments(pngDownload, { ...args, ...mode }), false);
  }
});

test('PNG thumbnail result is scoped to the requested attachment and maximum dimension', () => {
  assert.equal(BROWSER_PNG_DERIVATIVE_KIND, 'trelio.browser-png-file/v1');
  const receipt = pngThumbnailReceipt();
  const point = { frameId: randomUUID(), x: 0, y: 1 };
  const args = { ...point, pngThumbnail: 256 };
  assert.equal(validateVisualCommandResult(receipt, pngDownload, args), receipt);
  for (const dimensions of [[1, 1, 1], [640, 2048, 2048], [2048, 320, 2048], [30, 18, 100]]) {
    const [width, height, pngThumbnail] = dimensions;
    const value = { ...receipt, width, height };
    assert.equal(validateVisualCommandResult(value, pngDownload, { ...point, pngThumbnail }), value);
  }
  for (const [operation, input] of [['click', args], [pngDownload, point], [pngDownload, { ...args, pngThumbnail: 255 }],
    [pngDownload, { ...args, pngThumbnail: 2049 }], [pngDownload, { ...args, pngThumbnail: '256' }]]) {
    assert.throws(() => validateVisualCommandResult(receipt, operation, input), invalidVisualResult);
  }
  assert.throws(() => validateVisualCommandResult({ ...receipt, width: 128, height: 257 }, pngDownload, args),
    invalidVisualResult, 'portrait images also use their longest side');

  const ordinary = pngFileReceipt();
  assert.equal(validateVisualCommandResult(ordinary, pngDownload, point), ordinary);
  assert.throws(() => validateVisualCommandResult(ordinary, pngDownload, args), invalidVisualResult);

  // An unsuccessful or non-download click retains its ordinary reply.
  const fixture = colorProfileFixture();
  const frame = fixture.frame(fixture.plain);
  for (const reply of [visualStatus('error', 'attachment_unsupported', { sessionId: receipt.sessionId }),
    visualStatus('ready', 'none', { sessionId: receipt.sessionId }), frame]) {
    assert.equal(validateVisualCommandResult(reply, pngDownload, args), reply);
  }
});

test('PNG thumbnail crosses the typed handler as a closed JSON file receipt', async () => {
  const receipt = pngThumbnailReceipt();
  const { kind, ...metadata } = receipt;
  assert.deepEqual(parseVisualSkillOutput(JSON.stringify(receipt)), receipt);
  assert.deepEqual(visualMcpResult(receipt), { content: [{ type: 'text', text: JSON.stringify(metadata) }] });
  const input = { schemaVersion: 1, operation: 'skill_run', parameters: { companyId: randomUUID(),
    skillId: 'synthetic-visual-fixture', releaseId: randomUUID(),
    arguments: [pngDownload, '--frameId', randomUUID(), '--x', '0', '--y', '1', '--pngThumbnail', '256'] } };
  const result = await handleToolCall('https://example.test', 'continue_trelio_workspace_action', input, {
    workspaceActionOperation: (origin, args) => handleTrelioWorkspaceActionOperation(origin, args, {
      runBridge: async () => ({ stdout: JSON.stringify(receipt), stderr: '' }),
    }),
  });
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, 'text');
  assert.deepEqual(JSON.parse(result.content[0].text), metadata);
  assert.equal(parseVisualSkillOutput(JSON.stringify({ prose: 'Mentions ' + kind })), null);
  for (const patch of [{ width: undefined }, { width: '256' }, { width: 0 },
    { height: 1.5 }, { height: 2049 }, { sizeBytes: 0 }, { mimeType: 'image/jpeg' }, { filePath: 'relative.png' },
    { sourceSha256: undefined }, { sourceSha256: 'a'.repeat(63) }, { sourceSha256: 'A'.repeat(64) },
    { sourceSha256: [receipt.sourceSha256] }, { frameId: randomUUID() }, { image: { data: 'synthetic' } },
    { origin: 'https://view.example' }, { dataBase64: 'synthetic' }]) {
    const malformed = { ...receipt, ...patch };
    const [field, value] = Object.entries(patch)[0];
    const label = field + ' (' + typeof value + ')';
    assert.throws(() => validateVisualResult(malformed), invalidVisualResult, label);
    assert.throws(() => parseVisualSkillOutput(JSON.stringify(malformed)), invalidVisualResult, label);
    assert.throws(() => visualMcpResult(malformed), invalidVisualResult, label);
  }
});

test('SVG thumbnail request uses the exact native file click and excludes other attachment modes', () => {
  const operation = 'download-attachment';
  const point = { frameId: randomUUID(), x: 0, y: 1 };
  const args = { ...point, svgThumbnail: 256 };
  for (const svgThumbnail of [1, 256, 2048]) {
    assert.equal(validVisualArguments(operation, { ...point, svgThumbnail }), true);
  }
  for (const svgThumbnail of [0, -1, 1.5, 2049, '256', null, undefined]) {
    assert.equal(validVisualArguments(operation, { ...point, svgThumbnail }), false);
  }
  for (const patch of [{ frameId: 'stale' }, { frameId: undefined }, { x: -1 }, { y: -1 }, { x: 0.5 }, { y: undefined }]) {
    assert.equal(validVisualArguments(operation, { ...args, ...patch }), false);
  }
  for (const otherOperation of ['click', 'download-audio', 'screenshot']) {
    assert.equal(validVisualArguments(otherOperation, args), false);
  }
  for (const mode of [{ pngThumbnail: 256 }, { inlineMimeType: 'text/csv' }, { temporaryMimeType: 'image/png' },
    { temporaryMimeType: null }, { preparedAttachment: true }, { pdfFormDownload: true }]) {
    const [field] = Object.keys(mode);
    assert.equal(validVisualArguments(operation, { ...point, ...mode }), true, field);
    assert.equal(validVisualArguments(operation, { ...args, ...mode }), false, field);
  }
});

test('SVG thumbnail result requires the exact longest edge with PNG replies still bounded by a maximum', () => {
  const operation = 'download-attachment';
  const point = { frameId: randomUUID(), x: 0, y: 1 };
  const receipt = pngThumbnailReceipt();
  for (const [width, height, svgThumbnail] of [[256, 128, 256], [128, 256, 256], [1, 1, 1], [128, 2048, 2048]]) {
    const derivative = { ...receipt, width, height };
    assert.equal(validateVisualCommandResult(derivative, operation, { ...point, svgThumbnail }), derivative);
  }
  for (const svgThumbnail of [255, 257, 2049, '256', undefined]) {
    assert.throws(() => validateVisualCommandResult(receipt, operation, { ...point, svgThumbnail }), invalidVisualResult);
  }
  const args = { ...point, svgThumbnail: 256 };
  assert.throws(() => validateVisualCommandResult(receipt, 'click', args), invalidVisualResult);
  assert.throws(() => validateVisualCommandResult(pngFileReceipt(), operation, args), invalidVisualResult);
  assert.equal(validateVisualCommandResult(receipt, operation, { ...point, pngThumbnail: 257 }), receipt);

  const fixture = colorProfileFixture();
  for (const reply of [visualStatus('error', 'attachment_unsupported', { sessionId: receipt.sessionId }),
    visualStatus('ready', 'none', { sessionId: receipt.sessionId }), fixture.frame(fixture.plain)]) {
    assert.equal(validateVisualCommandResult(reply, operation, args), reply);
  }
});

function colorProfileFixture() {
  const chunk = (type, data) => {
    const bytes = Buffer.alloc(data.length + 12);
    bytes.writeUInt32BE(data.length); bytes.write(type, 4); data.copy(bytes, 8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4, 8 + data.length)), 8 + data.length);
    return bytes;
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(320); header.writeUInt32BE(240, 4); header[8] = 8; header[9] = 6;
  const head = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header)]);
  const raster = chunk('IDAT', deflateSync(Buffer.alloc((320 * 4 + 1) * 240)));
  const end = chunk('IEND', Buffer.alloc(0));
  // The profile is deliberately opaque. Normalization must discard it without
  // inflating or interpreting any embedded private string or ICC tag content.
  const profileData = Buffer.concat([Buffer.from('Display profile\0\0'), deflateSync(Buffer.from('SYNTHETIC_PRIVATE_COLOR_PROFILE'))]);
  const profile = chunk('iCCP', profileData), plain = Buffer.concat([head, raster, end]);
  const base = visualFrame({ png: plain, width: 320, height: 240, sessionId: randomUUID(), scroll: { up: false, down: false, left: false, right: false } });
  const frame = png => ({ ...base, image: { mimeType: 'image/png', data: png.toString('base64') } });
  return { chunk, head, raster, end, profile, profileData, plain, frame };
}

test('owned browser ICC normalization preserves raster bytes and crosses the real MCP transport without metadata', async () => {
  const f = colorProfileFixture(), png = Buffer.concat([f.head, f.profile, f.raster, f.end]);
  const original = f.frame(png), normalized = normalizeBrowserVisualResult(original);
  assert.throws(() => validateVisualResult(original), /VISUAL_RESULT_INVALID/, 'ordinary provider/MCP frames cannot admit the profile');
  assert.throws(() => parseVisualSkillOutput(JSON.stringify(original)), /VISUAL_RESULT_INVALID/);
  assert.equal(original.image.data, png.toString('base64'), 'normalization does not mutate a caller-owned packet');
  assert.deepEqual(Buffer.from(normalized.image.data, 'base64'), f.plain, 'only the profile chunk disappears');
  assert.equal(normalizeBrowserVisualResult(normalized), normalized, 'plain raster avoids another replacement');
  const input = { schemaVersion: 1, operation: 'skill_run', parameters: { companyId: randomUUID(), skillId: 'synthetic-visual-fixture', releaseId: randomUUID(), arguments: ['screenshot'] } };
  const result = await handleToolCall('https://example.test', 'continue_trelio_workspace_action', input, {
    workspaceActionOperation: (origin, args) => handleTrelioWorkspaceActionOperation(origin, args, {
      runBridge: async () => ({ stdout: JSON.stringify(normalized), stderr: '' }),
    }),
  });
  assert.equal(result.content[1].type, 'image');
  assert.deepEqual(Buffer.from(result.content[1].data, 'base64'), f.plain);
  assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC_PRIVATE_COLOR_PROFILE|iCCP|stdout/);
});

test('browser ICC normalization retains strict CRC, framing, size and non-raster metadata rejection', () => {
  const f = colorProfileFixture();
  const corrupt = Buffer.from(f.profile); corrupt[corrupt.length - 1] ^= 1;
  const invalidProfiles = [
    corrupt,
    f.chunk('iCCP', Buffer.from('\0\0payload')),
    f.chunk('iCCP', Buffer.from('name\0\x01payload')),
    f.chunk('iCCP', Buffer.from('name\0\0')),
    f.chunk('iCCP', Buffer.concat([Buffer.from('x'.repeat(80)), Buffer.from('\0\0payload')])),
    f.chunk('iCCP', Buffer.concat([Buffer.from('name\0\0'), Buffer.alloc(64 * 1024)])),
    Buffer.concat([f.profile, f.profile]),
  ];
  for (const profile of invalidProfiles) assert.throws(() => normalizeBrowserVisualResult(f.frame(Buffer.concat([f.head, profile, f.raster, f.end]))), /VISUAL_RESULT_INVALID/);
  for (const type of ['tEXt', 'iTXt', 'zTXt', 'eXIf', 'fOoB']) {
    const metadata = f.chunk(type, Buffer.from('SYNTHETIC_SITE_SOURCE'));
    assert.throws(() => normalizeBrowserVisualResult(f.frame(Buffer.concat([f.head, f.profile, metadata, f.raster, f.end]))), /VISUAL_RESULT_INVALID/);
  }
  for (const png of [
    Buffer.concat([f.head, f.raster, f.profile, f.end]),
    Buffer.concat([f.head, f.chunk('PLTE', Buffer.alloc(3)), f.profile, f.raster, f.end]),
    Buffer.concat([f.head, f.profile, f.raster, f.end, Buffer.from('SYNTHETIC_TRAILING_SOURCE')]),
    Buffer.concat([f.head, f.profile, f.raster, f.end]).subarray(0, -1),
  ]) assert.throws(() => normalizeBrowserVisualResult(f.frame(png)), /VISUAL_RESULT_INVALID/);
});

test('worker binding is verified policy/account data and preserves absolute lease', () => {
  const start = Date.now(), deadline = start + 60_000;
  const env = { TRELIO_SKILL_ID: 'synthetic-visual-fixture', TRELIO_SKILL_COMPANY_ID: randomUUID(), TRELIO_SKILL_MEMBER_ID: randomUUID(), TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({ id: randomUUID() }), TRELIO_BROWSER_SESSION_POLICY_JSON: JSON.stringify({ apiVersion: 1, sessionClass: 'protected-snapshot', manualAssist: true, leaseMs: 60_000 }), TRELIO_BROWSER_SESSION_STARTED_AT: String(start), TRELIO_BROWSER_SESSION_DEADLINE_AT: String(deadline) };
  assert.equal(visualSessionBinding(env).deadlineAt, deadline);
  assert.throws(() => visualSessionBinding({ ...env, TRELIO_SKILL_ACCOUNT_JSON: '{}' }), /VISUAL_IDENTITY_INVALID/);
  assert.throws(() => visualSessionBinding({ ...env, TRELIO_BROWSER_SESSION_POLICY_JSON: '{}' }), /VISUAL_IDENTITY_INVALID/);
  assert.throws(() => visualSessionBinding({ ...env, TRELIO_BROWSER_SESSION_DEADLINE_AT: String(deadline + 1) }), /VISUAL_IDENTITY_INVALID/);
});

test('loopback control rejects web origins and incorrect tokens before dispatch', async () => {
  let dispatched = 0;
  const server = createVisualControlServer({ token: 'synthetic-token', dispatch: async () => { dispatched++; return { kind: 'trelio.visual-browser/v1', state: 'not_configured', reason: 'none' }; } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/command`;
  try {
    for (const headers of [{}, { authorization: 'Bearer synthetic-token', origin: 'https://example.test' }]) {
      assert.equal((await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' })).status, 403);
    }
    assert.equal(dispatched, 0);
    assert.equal((await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer synthetic-token' }, body: JSON.stringify({ operation: 'status', args: {} }) })).status, 200);
    assert.equal(dispatched, 1);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('concurrent dead-worker recovery preserves live bindings and unknown files', async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-claim-')));
  const start = Date.now();
  const env = { TRELIO_ORIGIN: 'https://example.test', TRELIO_SKILL_ID: 'synthetic-visual-fixture', TRELIO_SKILL_COMPANY_ID: randomUUID(), TRELIO_SKILL_MEMBER_ID: randomUUID(), TRELIO_SKILL_ACCOUNT_JSON: JSON.stringify({ id: randomUUID() }), TRELIO_BROWSER_SESSION_POLICY_JSON: JSON.stringify({ apiVersion: 1, sessionClass: 'protected-snapshot', manualAssist: true, leaseMs: 60_000 }), TRELIO_BROWSER_SESSION_STARTED_AT: String(start), TRELIO_BROWSER_SESSION_DEADLINE_AT: String(start + 60_000) };
  const binding = visualSessionBinding(env);
  const active = path.join(directory, 'visual-browser', binding.scope, 'active');
  const owner = { schemaVersion: 1, scope: binding.scope, bindingHash: '0'.repeat(64), token: 'a'.repeat(64), deadlineAt: start + 60_000, pid: process.pid };
  const call = () => runVisualSession({ origins: ['http://127.0.0.1:32123'], operation: 'status', env, fixture: { directory } });
  try {
    await prepareVisualPrivateDirectory(active);
    await writePrivateJsonFile(path.join(active, 'owner.json'), owner);
    assert.equal((await call()).reason, 'session_busy', 'another live company binding is never adopted');
    await writePrivateJsonFile(path.join(active, 'owner.json'), { ...owner, bindingHash: binding.bindingHash });
    assert.equal((await runVisualSession({ origins: ['http://127.0.0.1:32123'], operation: 'read-text', observationMode: 'text', env, fixture: { directory } })).reason, 'observation_mode_mismatch', 'legacy image worker cannot expose text after a provider upgrade');
    await writePrivateJsonFile(path.join(active, 'owner.json'), owner);
    const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true });
    await once(child, 'exit'); owner.pid = child.pid;
    await writePrivateJsonFile(path.join(active, 'owner.json'), owner);
    const outcomes = await Promise.all([call(), call()]);
    assert.ok(outcomes.some(value => value.state === 'not_configured'));
    assert.doesNotMatch(JSON.stringify(outcomes), new RegExp(owner.token));
    assert.equal(await fs.stat(active).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; }), false);
    await prepareVisualPrivateDirectory(active);
    await writePrivateJsonFile(path.join(active, 'owner.json'), owner);
    await fs.writeFile(path.join(active, 'unknown.txt'), 'SYNTHETIC_KEEPER');
    assert.equal((await call()).reason, 'session_busy');
    assert.equal(await fs.readFile(path.join(active, 'unknown.txt'), 'utf8'), 'SYNTHETIC_KEEPER');
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('bootstrap cancellation waits for its own process exit and keeps native output private', async () => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trelio-visual-cancel-')));
  const marker = path.join(directory, 'started');
  const controller = new AbortController();
  const child = runVisualChild(process.execPath, ['-e', 'require("node:fs").writeFileSync(process.argv[1],String(process.pid)); console.error("SYNTHETIC_PRIVATE_NATIVE_OUTPUT"); setInterval(()=>{},1000)', marker], { signal: controller.signal, timeout: null, startupStage: 'browser_install' });
  // Attach rejection immediately; the expected abort must not become an
  // unhandled rejection while the fixture waits for its launch marker.
  const stopped = assert.rejects(child, error => error.code === 'VISUAL_BOOTSTRAP_FAILED' && !error.message.includes('SYNTHETIC_PRIVATE_NATIVE_OUTPUT'));
  try {
    const launchDeadline = Date.now() + 30_000;
    while (Date.now() < launchDeadline) {
      if (await fs.stat(marker).then(() => true, e => { if (e.code === 'ENOENT') return false; throw e; })) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const pid = Number(await fs.readFile(marker, 'utf8'));
    controller.abort(); await stopped;
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  } finally { controller.abort(); await stopped; await fs.rm(directory, { recursive: true, force: true }); }
});
