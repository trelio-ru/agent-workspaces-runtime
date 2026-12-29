import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { diagnoseWindowsHookStartup, probeProcess, probePublicHttps, probePublicHttpsWithRetries } from '../host-runtime/scripts/trelio-hook-startup-diagnostic.mjs';
import { windowsPrivateWorkerOptions } from '../host-runtime/scripts/trelio-hook-private-session.mjs';
import { diagnoseLocalPrerequisites, request } from '../host-runtime/scripts/trelio-workspace.mjs';
import { diagnosePublicTrelioService } from '../host-runtime/scripts/trelio-public-service-diagnostic.mjs';
import { sendAgentDiagnosticBatch } from '../host-runtime/scripts/trelio-agent-diagnostics.mjs';

test('desktop startup uses Fippo for discovery and bridge without moving the paired account', async t => {
  const profile = 'https://trelio.ru';
  const host = 'https://fippo.to';
  const probes = [];
  const result = await diagnosePublicTrelioService(profile, {
    fetchImpl: async (url, options) => {
      probes.push(url.href);
      assert.equal(options.credentials, 'omit');
      if (url.pathname === '/mcp') return new Response(null, { status: 405 });
      return Response.json({ resource: host + '/mcp', issuer: host });
    },
  });
  assert.equal(result.state, 'available');
  assert.deepEqual(probes.sort(), ['/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource', '/mcp']
    .map(path => host + path));
  await sendAgentDiagnosticBatch(profile, [], {
    readToken: async origin => { assert.equal(origin, profile); return 'fixture'; },
    fetchImpl: async url => { assert.equal(url.origin, host); return new Response(null, { status: 204 }); },
  });

  // Сбой публичного DNS допускает запасной адрес только на этапе загрузки
  // без учётных данных. Ни повторной записи, ни передачи токена туда нет.
  const destinations = [];
  t.mock.method(globalThis, 'fetch', async url => {
    destinations.push(url.origin);
    if (url.origin === host) throw Object.assign(new Error('DNS'), { code: 'ENOTFOUND' });
    return new Response(null, { status: 204 });
  });
  await assert.rejects(request(profile, 'fixture', '/api/agent-workspaces/runtime-policy/sessions', { method: 'POST' }));
  for (const origin of ['https://e2ee.trelio.ru', 'http://127.0.0.1:9010']) {
    await request(origin, 'fixture', '/api/agent-workspaces/bridge-compatibility');
  }
  assert.deepEqual(destinations, [host, 'https://e2ee.trelio.ru', 'http://127.0.0.1:9010']);
});

test('startup diagnostic returns only measurements and bounds stdout/stderr without disclosing them', async () => {
  const output = await probeProcess({executable: process.execPath, captureStderr: true,
    args: ['-e', 'console.error("private-path-token");console.log("private-path-token");console.log(JSON.stringify({ready:true}));process.stdin.resume()']});
  assert.equal(output.status, 'ready');
  assert.ok(output.readyMs >= 0);
  assert.ok(output.stdoutBytes > 0); assert.ok(output.stderrBytes > 0);
  assert.equal(output.exitCode, 0);
  assert.doesNotMatch(JSON.stringify(output), /private-path-token/);
});

test('startup diagnostic holds stdin open for baseline, closes it only for the EOF control, and reaps timeout child', async () => {
  let child;
  const options = {executable: process.execPath, timeoutMs: 400,
    args: ['-e', 'process.stdin.resume();process.stdin.on("end",()=>console.log(JSON.stringify({ready:true})))'],
    spawnProcess: (program, args, config) => {
      assert.equal(config.windowsHide, true); assert.equal(config.shell, false);
      assert.deepEqual(config.stdio, ['pipe','pipe','ignore']);
      child = spawn(program, args, config); return child;
    }};
  const held = await probeProcess(options);
  assert.equal(held.status, 'timeout');
  assert.ok(child.exitCode !== null || child.signalCode !== null);
  // The short budget above belongs only to the deliberately never-ready child.
  // The positive EOF control must include real Node startup on a loaded runner;
  // use the same 30s budget as the production diagnostic's nodePipe probe.
  const ended = await probeProcess({...options,timeoutMs:30_000,endInput:true});
  assert.equal(ended.status, 'ready'); assert.equal(ended.exitCode, 0);
});

test('startup diagnostic fails closed on excessive output without preserving child text', async () => {
  const result = await probeProcess({executable: process.execPath,
    args:['-e','process.stdout.write("private".repeat(1000));process.stdin.resume()']});
  assert.equal(result.status, 'unexpected_output');
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test('startup diagnostic cancels and reaps a child without waiting for the private process deadline', async () => {
  const controller = new AbortController();
  let child;
  const result = await probeProcess({ executable: process.execPath,
    args: ['-e', 'process.stdin.resume()'], signal: controller.signal,
    spawnProcess: (...args) => {
      child = spawn(...args); child.once('spawn', () => controller.abort()); return child;
    } });
  assert.equal(result.status, 'cancelled');
  assert.ok(child.exitCode !== null || child.signalCode !== null);
});

test('public HTTPS records stages and status without reading response data or following redirects', async () => {
  let destroyed = false;
  const result = await probePublicHttps({ requestHttps: (url, options, callback) => {
    assert.equal(url, 'https://fippo.to/api/health');
    assert.deepEqual(options, { agent: false });
    const request = new EventEmitter(); request.destroy = () => {};
    queueMicrotask(() => {
      const socket = new EventEmitter(); request.emit('socket', socket);
      for (const event of ['lookup', 'connect', 'secureConnect']) socket.emit(event);
      callback({ statusCode: 302, destroy() { destroyed = true; },
        get headers() { throw Error('do not read headers'); },
        on() { throw Error('do not collect a body'); } });
    });
    return request;
  } });
  assert.equal(destroyed, true); assert.equal(result.httpStatus, 302);
  for (const key of ['dnsMs', 'connectMs', 'tlsMs']) assert.ok(result[key] >= 0);
});

test('public network timeout destroys the request and raw error text cannot escape', async () => {
  let destroyed = false;
  const timeout = await probePublicHttps({ timeoutMs: 10, requestHttps: () => {
    const request = new EventEmitter(); request.destroy = () => { destroyed = true; }; return request;
  } });
  assert.equal(timeout.status, 'timeout'); assert.equal(destroyed, true);
  const error = await probePublicHttps({ requestHttps: () => {
    throw Object.assign(Error('private proxy path'), { code: 'ENOTFOUND' });
  } });
  assert.equal(error.code, 'ENOTFOUND'); assert.doesNotMatch(JSON.stringify(error), /private/);
});

test('public probe retries transport, rate-limit and server failures only with bounded pauses', async () => {
  const delays = []; let attempts = 0;
  const result = await probePublicHttpsWithRetries({ pause: async ms => delays.push(ms), probe: async () => {
    attempts++;
    return attempts === 1 ? { status: 'network_error', code: 'ECONNRESET' }
      : { status: 'http_response', httpStatus: attempts === 2 ? 503 : attempts === 3 ? 429 : 200 };
  } });
  assert.equal(result.length, 4); assert.deepEqual(delays, [300, 600, 1000]);
  assert.equal((await probePublicHttpsWithRetries({ probe: async () => ({ status:'http_response', httpStatus:403 }) })).length, 1);
});

test('Windows HTTPS retries share one deadline and keep both local measurements on timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stalled = Promise.withResolvers();
  let calls = 0, destroyed = false;
  // The second GET stalls after 20s of work and 300ms of backoff. Exercise
  // both production timers and the real request cancellation path. Only
  // the remote socket, process readiness and passage of time are synthetic.
  const diagnosis = diagnoseWindowsHookStartup({ platform: 'win32', executable: 'fixture',
    runProcess: async () => ({ status: 'ready', readyMs: 20, exitCode: 0 }),
    networkProbe: options => probePublicHttpsWithRetries({
      ...options,
      pause: async ms => t.mock.timers.tick(ms),
      probe: async ({ signal }) => {
        if (++calls === 1) {
          t.mock.timers.tick(20_000);
          return { status: 'http_response', httpStatus: 503 };
        }
        return probePublicHttps({ signal, requestHttps: () => {
          const request = new EventEmitter();
          request.destroy = () => { destroyed = true; };
          stalled.resolve();
          return request;
        } });
      },
    }),
  });
  await stalled.promise;
  t.mock.timers.tick(9_699);
  assert.equal(destroyed, false);
  t.mock.timers.tick(1);
  assert.equal(destroyed, true);
  const report = await diagnosis;
  assert.equal(report.status, 'ready');
  assert.equal(report.probes.workerOpenInput.status, 'ready');
  assert.equal(report.probes.nodePipe.status, 'ready');
  assert.deepEqual(report.publicHttps.map(result => result.status), ['http_response', 'timeout']);
  assert.equal(calls, 2);
});

test('Windows HTTPS distinguishes caller cancellation from its own budget', async () => {
  const controller = new AbortController();
  const attempts = await probePublicHttpsWithRetries({ signal: controller.signal,
    probe: ({ signal }) => probePublicHttps({ signal, requestHttps: () => {
      const request = new EventEmitter();
      request.destroy = () => {};
      queueMicrotask(() => controller.abort());
      return request;
    } }),
  });
  assert.deepEqual(attempts.map(result => result.status), ['cancelled']);
});

test('standard Windows diagnosis separates startup and network, uses no ACL input and bounds comparisons', async () => {
  const calls = [];
  const report = await diagnoseWindowsHookStartup({ platform: 'win32', executable: 'native-worker.exe', args: [],
    aclScript: 'throw "ACL must never run"', environment: { PSModulePath: 'private', PsModulePath: 'other-private' },
    networkProbe: async () => [{status:'http_response',httpStatus:200}],
    runProcess: async options => {
      calls.push(options);
      return calls.length === 1 ? { status:'ready',readyMs:31000,exitCode:0 }
        : { status:'ready',readyMs:2,exitCode:0 };
    } });
  assert.equal(report.status, 'attention', 'a worker ready after the real hook deadline remains blocked');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].args, []);
  assert.equal(report.workerKind, "windows_native");
  assert.equal(calls[0].timeoutMs, 35_000);
  assert.equal(calls[1].timeoutMs, 30_000);
  assert.equal(calls[0].endInput, undefined); assert.equal(calls[0].captureStderr, undefined);
  for (const call of calls) assert.equal(call.input, undefined);
  assert.doesNotMatch(JSON.stringify(report), /other-private|ACL must never|C:\\\\Windows/);
});

test('failed startup skips private state inspection, without claiming empty sessions or missing pairing', async () => {
  const report = await diagnoseLocalPrerequisites({ includeHookStartup:true,
    hookStartupDiagnosis:async () => ({status:'attention',probes:{workerOpenInput:{status:'timeout'}}}) });
  assert.equal(report.runtimeSessions.status, 'not_checked');
  assert.equal(report.runtimeSessions.activeCount, undefined);
  assert.equal(report.connection.status, 'not_checked');
  assert.equal(report.connection.deviceSessionConfigured, undefined);
  assert.ok(report.issues.includes('WINDOWS_HOOK_STARTUP_NOT_READY'));
});

test('non-Windows standard diagnosis creates no worker or network request', async () => {
  const result = await diagnoseWindowsHookStartup({platform:'linux',
    runProcess:async()=>{throw Error('unexpected process');},
    networkProbe:async()=>{throw Error('unexpected network');}});
  assert.deepEqual(result, {status:'not_applicable'});
});

test('Windows report probes the actual installed worker without any ACL request or business network', {
  skip: process.platform !== 'win32',
}, async () => {
  const report = await diagnoseWindowsHookStartup({...windowsPrivateWorkerOptions(), networkProbe:async()=>[]});
  assert.deepEqual(report.publicHttps, []);
  for (const [name, result] of Object.entries(report.probes)) {
    assert.equal(result.status, 'ready', name + ': ' + JSON.stringify(result));
    assert.equal(result.exitCode, 0, name);
  }
  // The worker's readiness response is its only output: no request/ACL phase
  // ran. Hook registration, credential reads and actual private paths are absent.
  for (const name of Object.keys(report.probes).filter(name => name.startsWith('worker'))) {
    assert.ok(report.probes[name].stdoutBytes <= 16, name);
  }
  assert.doesNotMatch(JSON.stringify(report), /runtimeSessionProof|Bearer|C:\\\\Users/);
 });

test('native readiness inside the budget is accepted', async () => {
  const report=await diagnoseWindowsHookStartup({platform:'win32',executable:'fixture',networkProbe:async()=>[],
    runProcess:async()=>({status:'ready',readyMs:10,exitCode:0})});
  assert.equal(report.status,'ready');
  assert.equal(report.hookStartupTimeoutMs,30_000);
  assert.equal(report.hookPrivateProcessTimeoutMs,30_000);
});

test('synchronous spawn time counts against the diagnostic budget', async () => {
  const result = await probeProcess({executable:process.execPath, args:['-e','console.log(JSON.stringify({ready:true}));process.stdin.resume()'],
    timeoutMs:50, spawnProcess:(...args) => {
      const start=performance.now(); while(performance.now()-start<100) { /* synthetic blocked spawn */ }
      return spawn(...args);
    }});
  assert.equal(result.status,'timeout');
});
