import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { readSessionStatus, requestSessionControl, waitForSessionChange } from '../host-runtime/scripts/trelio-browser-session.mjs';

const sessionId = '11111111-1111-4111-8111-111111111111';
const ready = { sessionId, phase: 'ready' };
const clock = () => {
  let time = 0;
  return { now: () => time, sleep: async ms => { time += ms; } };
};
async function listen(t, handler) {
  const token = 'a'.repeat(64);
  const server = http.createServer((req, res) => {
    assert.equal(req.headers.authorization, 'Bearer ' + token);
    assert.equal(req.method, 'POST');
    let body = '';
    req.on('data', data => { body += data; });
    req.on('end', () => handler(JSON.parse(body), res));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return { port: server.address().port, token };
}

test('only an observation may recover a lost connection to the same worker', async t => {
  const packets = [], sockets = new Set();
  const control = await listen(t, (packet, res) => {
    packets.push(packet);
    sockets.add(res.socket);
    if (packets.length !== 2) return res.socket.destroy();
    res.end(JSON.stringify(ready));
  });
  const timer = clock();
  const status = { command: 'status', sessionId };
  const read = timeoutMs => requestSessionControl(control, status, { timeoutMs });
  assert.deepEqual(await readSessionStatus(read, sessionId, 5000, timer), ready);
  assert.equal(timer.now(), 250);
  // Lost acknowledgement of an action cannot trigger a second dispatch.
  const action = { command: 'click', sessionId };
  await assert.rejects(requestSessionControl(control, action), { code: 'session_unreachable' });
  assert.deepEqual(packets, [status, status, action]);
  assert.equal(sockets.size, 3);
});

test('partial, invalid, excessive and explicit failure replies are final', async t => {
  let count = 0;
  const control = await listen(t, ({ command }, res) => {
    count++;
    if (command === 'partial') {
      res.writeHead(200, { 'Content-Length': 100 });
      res.write('{', () => res.destroy());
    } else if (command === 'refuse') {
      res.writeHead(403); res.end('{"error":"session_unreachable"}');
    } else res.end(command === 'invalid' ? 'x' : '"аб"');
  });
  for (const [command, code] of [['partial', 'control_result_incomplete'], ['refuse', 'session_unreachable'],
    ['invalid', 'control_result_invalid'], ['large', 'control_result_too_large']]) {
    const read = () => requestSessionControl(control, { command }, command === 'large' ? { maxBytes: 4 } : {});
    await assert.rejects(readSessionStatus(read, sessionId, 2000, clock()), { code });
  }
  assert.equal(count, 4);
  assert.equal(await requestSessionControl(control, { command: 'chars' }, { maxCharacters: 4 }), 'аб');
});

test('attempts stay within the deadline and check exact session and phase', async () => {
  for (const [deadline, budgets] of [[400, [400, 150]], [60000, [30000, 30000, 30000, 30000]]]) {
    const calls = [];
    await assert.rejects(readSessionStatus(async ms => {
      calls.push(ms);
      throw Object.assign(new Error(), { code: 'session_unreachable' });
    }, sessionId, deadline, clock()), { code: 'session_unreachable' });
    assert.deepEqual(calls, budgets);
  }
  for (const [state, code] of [[{ ...ready, sessionId: 'other' }, 'exact_session_required'],
    [{ ...ready, phase: 'INVALID' }, 'local_state_invalid']]) {
    await assert.rejects(readSessionStatus(async () => state, sessionId, 5000, clock()), { code });
  }
});

test('wait respects a provider interruption and never reads past expiry', async () => {
  const state = { sessionId, phase: 'starting', expiresAt: 100 };
  for (const interrupt of [false, true]) {
    const budgets = [];
    const result = await waitForSessionChange(async ms => { budgets.push(ms); return state; },
      { ...clock(), sessionId, afterPhase: state.phase, timeoutMs: 800, complete: new Set(['ready']),
        interrupt: () => interrupt });
    assert.deepEqual(budgets, interrupt ? [800] : [800, 300]);
    assert.deepEqual(result, { ...state, wait: { changed: false, timedOut: !interrupt } });
  }
});
