import test from 'node:test';
import assert from 'node:assert/strict';
import { createVisualOriginPolicy } from '../host-runtime/scripts/trelio-visual-browser.mjs';
import { loadVisualDependencies, validateWindowsVisualLaunchRoot, windowsVisualLaunchRoot } from '../host-runtime/scripts/trelio-visual-bootstrap.mjs';
import { validateVisualCommandResult, validateVisualStartupDiagnostic, visualMcpResult, visualStatus } from '../host-runtime/scripts/trelio-visual-result.mjs';
import { ExtensionVisualBrowser, visualBrowserHeadless, visualExtensionManifest, visualNativeLogEvidence, visualNativeStartupEvidence, waitVisualBrowserStopped, spawnVisualBrowserProcess, visualNativePresentationSwitches, visualProfileFailureReason } from '../host-runtime/scripts/trelio-visual-extension-browser.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { ownFixtureHttpServer } from './fixtures/visual-owned-http.mjs';

test('owned headed Chromium uses a fresh screenshot surface and Windows separately keeps MV3 scheduled', () => {
  assert.deepEqual(visualNativePresentationSwitches('win32', false), [
    '--disable-features=CalculateNativeWinOcclusion',
    '--enable-features=CDPScreenshotNewSurface,ExtensionServiceWorkerVoter',
  ]);
  // X11 minimized windows need the SAME fresh-surface path independently of
  // Windows' native occlusion tracker. Do not copy its unrelated switch or
  // change hidden/manual presentation to make a screenshot test pass.
  assert.deepEqual(visualNativePresentationSwitches('linux', false), ['--enable-features=CDPScreenshotNewSurface']);
  for (const [platform, headless] of [['win32', true], ['linux', true], ['darwin', false], ['darwin', true], ['other', false]]) {
    assert.deepEqual(visualNativePresentationSwitches(platform, headless), []);
  }
});

test('signed hidden presentation never hides human setup or changes the legacy windowed default', () => {
  assert.equal(visualBrowserHeadless('hidden', false), true);
  assert.equal(visualBrowserHeadless('hidden', true), false);
  assert.equal(visualBrowserHeadless('windowed', false), false);
  assert.equal(visualBrowserHeadless('windowed', true), false);
  for (const mode of [true, false, 'headless', '', null, undefined]) {
    assert.throws(() => visualBrowserHeadless(mode, false), { code: 'invalid_input' });
  }
  assert.throws(() => visualBrowserHeadless('hidden', 'false'), { code: 'invalid_input' });
});

test('GUI browser launch sends native Windows SW_SHOWNOACTIVATE startup presentation', { skip: process.platform !== 'win32', timeout: 30_000 }, async t => {
  // Read the actual CreateProcess startup contract inside a real native child.
  // This catches direct and SW_HIDE launches without mocking spawn or adding a public
  // production test override. It is independent of Chromium's extension hello:
  // a live extension/renderer does not prove that its OS window is painted.
  // Only two numeric Win32 fields from our synthetic child reach the fixture.
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'visual-gui-startup-'));
  const receipt = path.join(directory, 'startup.json');
  const stagePath = path.join(directory, 'stage.txt');
  const stageWrite = stage => `[System.IO.File]::WriteAllText('${stagePath.replaceAll("'", "''")}', '${stage}')`;
  const source = `
    $ErrorActionPreference = 'Stop'
    ${stageWrite('script')}
    $PSModuleAutoLoadingPreference = 'None'
    Microsoft.PowerShell.Core\\Import-Module -Name ([System.IO.Path]::Combine($PSHOME, 'Modules', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Utility.psd1')) -ErrorAction Stop
    ${stageWrite('utility_loaded')}
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class VisualGuiStartup {
  [StructLayout(LayoutKind.Sequential)]
  private struct StartupInfo {
    public uint cb;
    public IntPtr reserved, desktop, title;
    public uint x, y, width, height, charsX, charsY, fill, flags;
    public ushort show, reservedSize;
    public IntPtr reservedBytes, stdin, stdout, stderr;
  }
  [DllImport("kernel32.dll", EntryPoint="GetStartupInfoW", ExactSpelling=true)]
  private static extern void GetStartupInfo(out StartupInfo info);
  public static uint[] Read() {
    StartupInfo info;
    GetStartupInfo(out info);
    return new uint[] { info.flags, info.show };
  }
}
'@
    ${stageWrite('native_loaded')}
    $info = [VisualGuiStartup]::Read()
    [System.IO.File]::WriteAllText('${receipt.replaceAll("'", "''")}', (ConvertTo-Json -Compress -InputObject $info))
    ${stageWrite('receipt_written')}
  `;
  // Match the existing native scheduler fixture's fixed-PSHOME import rather
  // than scanning user/installed modules on the first Add-Type/ConvertTo-Json.
  // Cold command discovery has already cost 22–35s on hosted ARM64. Keep this
  // test's original 30s bound and the real GetStartupInfo assertion;
  // a timeout reports only the last closed stage, never paths or native prose.
  const executable = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawnVisualBrowserProcess(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(source, 'utf16le').toString('base64')], process.env);
  const abort = () => {
    let stage = 'not_started';
    try { stage = readFileSync(stagePath, 'utf8'); } catch {}
    t.diagnostic(JSON.stringify({ fixture: 'visual-gui-startup', stage: ['script', 'utility_loaded', 'native_loaded', 'receipt_written'].includes(stage) ? stage : 'not_started' }));
    if (child.exitCode === null && child.signalCode === null) child.kill();
  };
  t.signal.addEventListener('abort', abort, { once: true });
  try {
    const [code, signal] = await once(child, 'close');
    assert.equal(code, 0); assert.equal(signal, null);
    const [flags, show] = JSON.parse(await fs.readFile(receipt, 'utf8'));
    assert.equal(Number.isInteger(flags) && Number.isInteger(show), true);
    assert.equal(Boolean(flags & 0x00000001), true, 'headed child must receive STARTF_USESHOWWINDOW');
    assert.equal(show, 4, 'headed child must receive SW_SHOWNOACTIVATE');
    assert.equal(child.stdin, null); assert.equal(child.stdout, null); assert.equal(child.stderr, null);
  } finally {
    t.signal.removeEventListener('abort', abort);
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('fixture stage diagnostics retain production browser flags without implicitly creating native.log',async()=>{
  const origins=['http://127.0.0.1:12345'];
  const browser=new ExtensionVisualBrowser({origins,policy:createVisualOriginPolicy({origins,allowLoopback:true}),dependencies:{},
    store:{close(){}},lease:{deadlineAt:Date.now()+5000},testDiagnostics:()=>{}});
  try{assert.equal(browser.testNativeLogging,false);}finally{await browser.close();}
});

test('native diagnostic logging cannot add a descendant-held pipe to browser shutdown', { timeout: 60_000 }, async () => {
  // Chromium helpers may inherit stderr after the main browser has exited.
  // Exercise the same launch boundary with a real native descendant, rather
  // than changing the stop guard or granting that guard more time. File-based
  // fixture diagnostics must not add a pipe which production never opens.
  const source = `const {spawn}=require('node:child_process');spawn(process.execPath,['-e','setTimeout(()=>{},1200)'],{stdio:['ignore','ignore','inherit'],windowsHide:true}).unref();setTimeout(()=>process.exit(0),20);`;
  const child = spawnVisualBrowserProcess(process.execPath, ['-e', source], process.env);
  let closed = false; child.once('close', () => { closed = true; });
  try {
    assert.equal(child.stderr === null, true, 'logging must retain ordinary ignored browser stdio');
    const [code] = await once(child, 'exit'); assert.equal(code, 0);
    await waitVisualBrowserStopped(child, () => closed, Date.now() + 700);
    assert.equal(closed, true);
  } finally {
    child.stderr?.destroy(); if (child.exitCode === null) child.kill();
    // Allow the synthetic descendant's finite timer to settle; never inspect
    // or terminate an arbitrary PID while cleaning up this test.
    await new Promise(resolve => setTimeout(resolve, 1300));
  }
});

test('stopped browser joins native stdio closure after main exit without extending its stop deadline', { timeout: 60_000 }, async () => {
  // Exercise the actual native pipe on every OS. Windows can deliver 'close'
  // in the same event-loop batch as 'exit'; a POSIX descendant's delayed pipe
  // inheritance is not a portable assertion about Windows process lifetime.
  const child = spawn(process.execPath, ['-e', "process.stderr.write('SYNTHETIC_NATIVE_PIPE');"], { stdio: ['ignore', 'ignore', 'pipe'], env: {} });
  child.stderr.resume();
  let closed = false;
  child.once('close', () => { closed = true; });
  try {
    const [code] = await once(child, 'exit'); assert.equal(code, 0);
    const deadline = Date.now() + 30_000;
    await waitVisualBrowserStopped(child, () => closed, deadline);
    assert.equal(closed, true); assert.ok(Date.now() < deadline);
    // Control only the close observation for the separate ordering invariant.
    // Even an already-exited child must not permit profile I/O while that
    // boundary is still pending. This does not weaken the real browser tests.
    let observed = false, settled = false;
    const pending = waitVisualBrowserStopped(child, () => observed, deadline).then(() => { settled = true; });
    await Promise.resolve(); assert.equal(settled, false);
    observed = true; await pending; assert.equal(settled, true);
    await assert.rejects(waitVisualBrowserStopped(child, () => false, Date.now()), error => {
      assert.equal(error.code, 'operation_failed');
      assert.equal(visualProfileFailureReason(error), 'operation_failed', 'a stop timeout is not a failed disk write');
      return true;
    });
  } finally { child.stderr.destroy(); if (child.exitCode === null) child.kill(); }
});

test('extension transport has an exact loopback CSP without expanding page navigation or content injection', () => {
  const matches = ['https://example.test/*'], manifest = visualExtensionManifest(matches, 23145);
  assert.deepEqual(manifest.host_permissions, [...matches, 'http://127.0.0.1/*']);
  assert.deepEqual(manifest.content_scripts[0].matches, matches);
  assert.ok(manifest.content_scripts[0].js.includes('error-text-observer.js'));
  assert.ok(visualExtensionManifest(matches, 23145, 'text').content_scripts[0].js.includes('text-observer.js'));
  assert.equal(manifest.content_security_policy.extension_pages, "script-src 'self'; object-src 'self'; connect-src ws://127.0.0.1:23145");
  const savedProfile = visualExtensionManifest(matches, 23145, 'image', false, false, true);
  assert.ok(savedProfile.host_permissions.includes('https://*/*'), 'the owned profile can restore an identity host cookie');
  assert.deepEqual(savedProfile.content_scripts, manifest.content_scripts);
  // Enabling file actions must not move general readers, account access
  // or click handling into third-party documents alongside the receiver.
  const files = visualExtensionManifest(matches, 23145, 'image', true);
  assert.equal(manifest.permissions.includes('webNavigation'), false);
  assert.equal(manifest.web_accessible_resources, undefined);
  assert.ok(files.permissions.includes('webNavigation'));
  assert.deepEqual(files.web_accessible_resources, [{ resources: ['attachment-stop.html'], matches }]);
  const embedded = value => value.content_scripts.filter(item => item.all_frames).flatMap(item => item.js);
  assert.deepEqual(embedded(files), ['attachment-receiver.js', ...embedded(manifest)]);
  assert.deepEqual(files.host_permissions, manifest.host_permissions);
  assert.deepEqual(savedProfile.content_security_policy, manifest.content_security_policy);
  assert.throws(() => visualExtensionManifest(matches, '23145'), { code: 'invalid_input' });
  const counts = visualNativeLogEvidence('[1:ERROR:os_crypt_win.cc:3] PRIVATE_COOKIE\n[2:ERROR:sqlite.cc:5] PRIVATE_PATH\n[3:INFO:cookie.cc:1] PRIVATE_TOKEN');
  assert.deepEqual(counts, { osCryptErrors: 1, cookieErrors: 0, sqliteErrors: 1, networkSandboxErrors: 0 });
  assert.equal(JSON.stringify(counts).includes('PRIVATE'), false);
  const startup = visualNativeStartupEvidence('PRIVATE_COOKIE No usable sandbox\nPRIVATE_PATH cannot open display\nPRIVATE_TOKEN Failed to load extension');
  assert.deepEqual(startup, { sandboxUnavailable: true, displayUnavailable: true, extensionUnavailable: true });
  assert.doesNotMatch(JSON.stringify(startup), /PRIVATE/);
});

test('a file click without a confirmed destination exposes only its closed stage with the original refusal', () => {
  const reason = 'attachment_link_required';
  const operation = 'download-attachment';
  const refusal = visualStatus('error', reason);
  // An older worker cannot distinguish these outcomes. Never infer a stage
  // (in particular, that no press occurred) from the original reason alone.
  const project = value => {
    const verified = validateVisualCommandResult(value, operation);
    const result = visualMcpResult(verified, { standaloneOperation: operation });
    assert.equal(result.isError, true);
    const metadata = JSON.parse(result.content[0].text);
    assert.equal(metadata.reason, reason);
    return metadata.attachmentDiagnostic;
  };
  assert.equal(project(refusal), undefined);
  for (const stage of ['button_no_destination', 'button_no_press', 'popup_unmatched', 'popup_unconfirmed', 'source_navigated',
    'popup_no_address', 'popup_no_gesture', 'popup_activation_missing', 'popup_origin_mismatch', 'popup_no_relay']) {
    const attachmentDiagnostic = { stage };
    assert.deepEqual(project({ ...refusal, attachmentDiagnostic }), attachmentDiagnostic);
    assert.throws(() => visualStatus('error', 'navigation_blocked', { attachmentDiagnostic }), { code: 'VISUAL_RESULT_INVALID' });
  }
  const stage = 'popup_unconfirmed';
  for (const attachmentDiagnostic of [
    {}, { stage: 'redirect' }, { stage: [stage] }, { stage: 'PRIVATE_NATIVE_ERROR' },
    { stage, code: 'origin_not_allowed' }, { stage, originSha256: 'a'.repeat(64) },
    { stage, url: 'https://synthetic.test/private' },
  ]) assert.throws(() => project({ ...refusal, attachmentDiagnostic }), { code: 'VISUAL_RESULT_INVALID' });
  assert.throws(() => visualStatus('ready', reason, { attachmentDiagnostic: { stage } }), { code: 'VISUAL_RESULT_INVALID' });
  assert.throws(() => visualStatus('error', 'attachment_unsupported', { attachmentDiagnostic: { stage } }), { code: 'VISUAL_RESULT_INVALID' });
});

test('origin policy rejects source resources, credentials, schemes and sibling origins', () => {
  const policy = createVisualOriginPolicy({ origins: ['https://example.test'] });
  assert.equal(policy.navigate('https://example.test/listing/123'), 'https://example.test/listing/123');
  const options = { checkResponseType: true };
  const manifest = 'https://example.test/app%2Ejson';
  assert.equal(policy.navigate(manifest, options), manifest);
  for (const url of ['file:///private/data.json', 'https://user:secret@example.test/app.json', 'https://other.test/app.json'])
    assert.throws(() => policy.navigate(url, options), { code: 'navigation_blocked' });
  for (const url of ['view-source:https://example.test', 'file:///private/data', 'https://user:secret@example.test', 'https://example.test/app%2Ejs', 'https://example.test/app.json', 'https://other.test']) assert.throws(() => policy.navigate(url), { code: 'navigation_blocked' });
  assert.equal(policy.allowsCookie('.example.test'), true);
  assert.equal(policy.allowsCookie('.other.test'), false);
});

test('signed external navigation opens web documents without widening cookie or credential origins', async () => {
  const origins = ['https://example.test'];
  const policy = createVisualOriginPolicy({ origins, externalNavigation: true });
  for (const url of ['https://documents.other.test/contract?view=1', 'http://other.test/document', 'https://other.test:8443/page']) {
    assert.equal(policy.navigate(url), url);
  }
  for (const url of ['file:///private/data', 'javascript:alert(1)', 'data:text/html,document', 'https://user:secret@other.test', 'https://other.test/code.js']) {
    assert.throws(() => policy.navigate(url), { code: 'navigation_blocked' });
  }
  assert.equal(policy.allowsCookie('.other.test'), false);
  assert.equal(policy.allowsCookie('.example.test'), true);
  assert.throws(() => createVisualOriginPolicy({ origins, externalNavigation: 'true' }), { code: 'invalid_input' });
  const { normalizeVisualAuthentication } = await import('../host-runtime/scripts/trelio-visual-session.mjs');
  assert.throws(() => normalizeVisualAuthentication({ steps: [{ id: 'login', origin: 'https://other.test',
    challenge: '#form', fields: { password: '#password' }, submit: '#submit' }],
    success: [{ origin: origins[0], selector: '#ready' }] }, { origins }), { code: 'navigation_blocked' });
});

test('Windows transient root is independent of the protected account nesting and accepts Unicode paths', () => {
  const localAppData = String.raw`D:\Имя пользователя\Local`;
  assert.equal(windowsVisualLaunchRoot({ localAppData }), String.raw`D:\Имя пользователя\Local\Trelio\v`);
  assert.equal(windowsVisualLaunchRoot({ localAppData: '', userProfile: String.raw`C:\Users\QA` }),
    String.raw`C:\Users\QA\AppData\Local\Trelio\v`);
  assert.equal(windowsVisualLaunchRoot({ fixtureDirectory: String.raw`C:\Temp\synthetic` }),
    String.raw`C:\Temp\synthetic\v`);

  const boundary = 'D:\\' + 'я'.repeat(150);
  assert.equal(validateWindowsVisualLaunchRoot(boundary), boundary);
  assert.throws(() => validateWindowsVisualLaunchRoot(boundary + 'я'), {
    diagnostic: { stage: 'profile_prepare', code: 'profile_path_too_long' },
  });
  assert.throws(() => validateWindowsVisualLaunchRoot(String.raw`\relative`), {
    diagnostic: { stage: 'profile_prepare', code: 'storage_unavailable' },
  });
});

test('overlong Windows launch path refuses setup before touching the saved login', async () => {
  const origins = ['https://example.test'];
  const browser = new ExtensionVisualBrowser({ origins, dependencies: {},
    windowsLaunchRoot: 'C:\\' + 'PRIVATE_SYNTHETIC_PATH'.repeat(10),
    store: { async read() { assert.fail('preflight must precede private storage'); }, close() {} },
    policy: createVisualOriginPolicy({ origins }), lease: { deadlineAt: Date.now() + 60_000 } });
  try {
    const failed = await browser.call('setup', { url: origins[0] });
    assert.equal(failed.reason, 'bootstrap_failed');
    assert.deepEqual(failed.diagnostic, { stage: 'profile_prepare', code: 'profile_path_too_long' });
    assert.deepEqual((await browser.call('status')).diagnostic, failed.diagnostic);
    assert.doesNotMatch(JSON.stringify(failed), /PRIVATE_SYNTHETIC_PATH/);
  } finally { await browser.close(); }
});

test('extension transport diagnostics are enums restricted to extension connection failures', () => {
  const base = { stage: 'extension_connect', code: 'extension_not_connected' };
  assert.deepEqual(validateVisualStartupDiagnostic(base), base, 'old workers may omit the new field');
  for (const extensionTransport of ['upgrade_unobserved', 'upgrade_authenticated', 'connected', 'closed']) {
    assert.deepEqual(validateVisualStartupDiagnostic({ ...base, extensionTransport }), { ...base, extensionTransport });
  }
  assert.throws(() => validateVisualStartupDiagnostic({ ...base, extensionTransport: 'PRIVATE_TOKEN' }));
  assert.throws(() => validateVisualStartupDiagnostic({ stage: 'browser_spawn', code: 'browser_exited', extensionTransport: 'closed' }));
});

test('native storage failure precedes browser I/O and remains visible in status', async () => {
  const browser = new ExtensionVisualBrowser({ origins: ['https://example.test'], dependencies: {}, store: {
    async read() { throw Object.assign(new Error('SYNTHETIC_PRIVATE_DETAIL'), { code: 'VISUAL_STORAGE_UNAVAILABLE' }); }, close() {},
  }, policy: createVisualOriginPolicy({ origins: ['https://example.test'] }), lease: { deadlineAt: Date.now() + 60_000 } });
  try {
    const failed = await browser.call('setup', { url: 'https://example.test' });
    assert.equal(failed.reason, 'storage_unavailable');
    assert.deepEqual(failed.diagnostic, { stage: 'storage_read', code: 'storage_unavailable' });
    const status = await browser.call('status');
    assert.equal(status.state, 'error'); assert.equal(status.reason, 'storage_unavailable');
    assert.deepEqual(status.diagnostic, failed.diagnostic);
    assert.doesNotMatch(JSON.stringify(status), /SYNTHETIC_PRIVATE_DETAIL/);
  } finally { await browser.close(); }
});

test('invalid private auth state cannot launch Chromium, echo credentials or overwrite the previous encrypted state', async () => {
  let writes = 0;
  const browser = new ExtensionVisualBrowser({ origins: ['https://example.test'], dependencies: {}, store: {
    async read() { return { schemaVersion: 2, profile: 'unused', sessionCookies: [{ value: 'SYNTHETIC_PRIVATE_AUTH', domain: '.other.test' }] }; },
    async write() { writes++; }, close() {},
  }, policy: createVisualOriginPolicy({ origins: ['https://example.test'] }), lease: { deadlineAt: Date.now() + 60_000 } });
  try {
    const status = await browser.call('setup', { url: 'https://example.test' });
    assert.equal(status.state, 'error'); assert.equal(status.reason, 'storage_unavailable');
    assert.deepEqual(status.diagnostic, { stage: 'profile_restore', code: 'storage_corrupt' });
    assert.equal(JSON.stringify(status).includes('SYNTHETIC_PRIVATE_AUTH'), false); assert.equal(writes, 0);
  } finally { await browser.close(); }
});

test('startup stage and closed native cause survive status without retrying storage or trusting error prose', async () => {
  for (const cause of ['EACCES', 'ENOSPC', 'PRIVATE_PATH_COOKIE_TOKEN']) {
    let reads = 0;
    const browser = new ExtensionVisualBrowser({ origins: ['https://example.test'], dependencies: {}, store: {
      async read() { reads++; throw Object.assign(new Error('PRIVATE_PATH_COOKIE_TOKEN'), {
        code: cause, diagnostic: { stage: 'browser_spawn', code: 'browser_exited', exitCode: 1 },
        path: '/PRIVATE_PATH_COOKIE_TOKEN', stack: 'PRIVATE_PATH_COOKIE_TOKEN' }); }, close() {},
    }, policy: createVisualOriginPolicy({ origins: ['https://example.test'] }), lease: { deadlineAt: Date.now() + 60000 } });
    try {
      const failed = await browser.call('navigate', { url: 'https://example.test' });
      assert.deepEqual(failed.diagnostic, { stage: 'storage_read', code: 'storage_unavailable',
        ...(cause === 'PRIVATE_PATH_COOKIE_TOKEN' ? {} : { causeCode: cause }) });
      for (const command of ['status', 'setup', 'navigate']) {
        const value = await browser.call(command, command === 'status' ? {} : { url: 'https://example.test' });
        assert.deepEqual(value.diagnostic, failed.diagnostic);
      }
      assert.equal(reads, 1, 'observations and repeated requests cannot retry a failed startup');
      assert.doesNotMatch(JSON.stringify(failed), /PRIVATE_PATH_COOKIE_TOKEN|browser_exited/);
    } finally { await browser.close(); }
  }
});

test('manual completion and worker shutdown retain the same closed profile failure', () => {
  for (const [code, expected] of [
    ['VISUAL_PROFILE_TOO_LARGE', 'profile_too_large'], ['browser_process_lost', 'browser_process_lost'],
    ['VISUAL_STORAGE_CONFLICT', 'storage_unavailable'], ['storage_unavailable', 'storage_unavailable'],
    ['operation_failed', 'operation_failed'], ['unexpected', 'operation_failed'],
  ]) assert.equal(visualProfileFailureReason({ code }), expected);
});

test('public visual API rejects private transport commands and extra fields before storage or browser I/O', async () => {
  let reads = 0;
  const browser = new ExtensionVisualBrowser({ origins: ['https://example.test'], dependencies: {}, store: { async read() { reads++; }, close() {} }, policy: createVisualOriginPolicy({ origins: ['https://example.test'] }), lease: { deadlineAt: Date.now() + 60_000 } });
  try {
    assert.equal((await browser.call('download-audio', { frameId: 'fresh', x: 10, y: 20 })).reason, 'invalid_input', 'existing signed file/browser opt-ins never grant audio');
    for (const operation of ['evaluate', 'manual', 'authentication-resume', 'heartbeat', 'close-windows', 'fixture-close-windows', 'restore-session-auth', 'snapshot-session-auth', 'Runtime.evaluate']) assert.equal((await browser.call(operation)).reason, 'invalid_input');
    assert.equal((await browser.call('status', { script: 'not-executed' })).reason, 'invalid_input');
    assert.equal((await browser.call('click', { frameId: 'x', x: 1, y: 1, selector: '#unsafe' })).reason, 'invalid_input');
    assert.equal(reads, 0);
  } finally { await browser.close(); }
});

test('lease expiry during native preparation prevents a late browser launch', { timeout: 60_000 }, async () => {
  let resume, closed = false;
  const browser = new ExtensionVisualBrowser({ origins: ['https://example.test'], dependencies: {},
    store: { async read() { await new Promise(resolve => { resume = resolve; }); return null; }, close() { closed = true; } },
    policy: createVisualOriginPolicy({ origins: ['https://example.test'] }), lease: { deadlineAt: Date.now() + 40 } });
  const starting = browser.call('setup', { url: 'https://example.test' });
  await new Promise(resolve => setTimeout(resolve, 80)); resume();
  assert.equal((await starting).reason, 'lease_expired');
  for (let i = 0; i < 3000 && !closed; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(closed, true);
});

test('a fresh navigation waits for manual window close and observes a refused save', {
  skip: process.env.TRELIO_VISUAL_NATIVE_TEST !== '1', timeout: 120_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-manual-save-')));
  const listenerServer = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<!doctype html><title>Synthetic manual session</title>');
  });
  const listener = ownFixtureHttpServer(listenerServer, t.signal);
  const writing = Promise.withResolvers(), release = Promise.withResolvers();
  let browser, window, reads = 0, writes = 0;
  t.signal.addEventListener('abort', () => { release.resolve(); browser?.abort(); }, { once: true });
  try {
    await listener.listen();
    const origin = 'http://127.0.0.1:' + listenerServer.address().port;
    browser = new ExtensionVisualBrowser({
      dependencies: await loadVisualDependencies({ install: false }),
      store: { directory, async read() { reads++; return null; }, async write() {
        writes++;
        writing.resolve();
        await release.promise;
        throw Object.assign(new Error('synthetic private data'), { code: 'VISUAL_PROFILE_TOO_LARGE' });
      }, close() {} },
      origins: [origin], policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
      testWindowController: value => { window = value; }, testHeadless: true,
      lease: { deadlineAt: Date.now() + 90_000 },
    });
    const setup = await browser.call('setup', { url: origin + '/login' });
    assert.equal(setup.state, 'manual_input_required', JSON.stringify({ reason: setup.reason, diagnostic: setup.diagnostic }));
    await window.close().catch(() => {}); // Chromium may exit before the window reply.
    await writing.promise;
    const next = browser.call('navigate', { url: origin });
    await new Promise(resolve => setImmediate(resolve));
    release.resolve();
    const refused = await next;
    assert.equal(reads, 1, 'a stale head cannot be mounted while the preceding save is pending');
    assert.equal(refused.reason, 'profile_too_large');
    await assert.rejects(browser.close(), { code: 'VISUAL_PROFILE_TOO_LARGE' });
    assert.equal(writes, 1);
  } finally {
    release.resolve();
    await browser?.close().catch(() => {});
    await listener.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('a concurrent close waits for the original stopped profile write', {
  skip: process.env.TRELIO_VISUAL_NATIVE_TEST !== '1', timeout: 120_000,
}, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'visual-close-join-')));
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<!doctype html><title>Synthetic profile</title>');
  });
  const listener = ownFixtureHttpServer(server, t.signal);
  const writing = Promise.withResolvers(), release = Promise.withResolvers();
  let browser, first, writes = 0, closed = 0;
  t.signal.addEventListener('abort', () => { release.resolve(); browser?.abort(); }, { once: true });
  try {
    await listener.listen();
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = new ExtensionVisualBrowser({
      dependencies: await loadVisualDependencies({ install: false }),
      store: { directory, async read() { return null; }, async write() {
        writes++;
        writing.resolve();
        await release.promise;
      }, close() { closed++; } },
      origins: [origin], policy: createVisualOriginPolicy({ origins: [origin], allowLoopback: true }),
      observationMode: 'text', presentation: 'hidden', lease: { deadlineAt: Date.now() + 90_000 },
    });
    const page = await browser.call('navigate', { url: origin });
    assert.equal(page.state, 'ready', JSON.stringify({ reason: page.reason, diagnostic: page.diagnostic }));
    first = browser.close();
    // Both worker shutdown and the lease can request close. Stop exactly
    // inside the original store write so a second caller returning early
    // cannot mistake an in-memory close flag for a durable profile.
    await Promise.race([writing.promise, first.then(() => assert.fail('closed before writing the profile'))]);
    let secondFinished = false;
    const second = browser.close().then(() => { secondFinished = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(secondFinished, false, 'the second close must wait before releasing the owner');
    assert.equal(closed, 0);
    release.resolve();
    await Promise.all([first, second]);
    assert.equal(writes, 1);
    assert.equal(closed, 1);
  } finally {
    release.resolve();
    try { await (first ?? browser?.close()); } finally {
      await listener.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
});
