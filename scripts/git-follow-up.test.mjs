import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess, {spawnSync} from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {registerFollowUp, drain, inspectEvent, acknowledgeEvent, cancelUnusedFollowUp, noteFollowUpProcess, serviceEnvironment, nativeContext, callbackText, nativeContains, installStatusReader, installService} from './git-follow-up.mjs';
import {attachChatFollowUp} from './git-background.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'git-follow-up-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const store = path.join(root, 'state');
  const context = {threadId: '11111111-2222-3333-4444-555555555555', cli: path.join(root, 'codex')};
  const service = {node: process.execPath, script: path.join(root, 'service.mjs')};
  const register = (repository = 'one', log = 'a'.repeat(32), changed = {}) => {
    const canonical = path.join(root, repository);
    fs.mkdirSync(canonical, {recursive: true, mode: 0o700});
    const queueDirectory = path.join(canonical, '.git', 'queue');
    fs.mkdirSync(queueDirectory, {recursive: true, mode: 0o700});
    return registerFollowUp({root: store, canonical, queueDirectory, cwd: path.join(root, repository + '-task'),
      branch: 'codex/task', sha: 'a'.repeat(40), logFile: log + '.log',
      statusScript: path.join(canonical, 'scripts', 'git-integrate.mjs'), context, service, ...changed});
  };
  const observe = () => ({id: '000000000001', state: 'succeeded'});
  return {root, store, context, service, register, observe};
}

test('launcher registers the queue root above logs, not the log directory', () => {
  let options;
  const result = attachChatFollowUp({cwd: '/task', branch: 'codex/task', sha: 'a'.repeat(40),
    logFile: 'b'.repeat(32) + '.log', logPath: '/canonical/.git/queue/logs/' + 'b'.repeat(32) + '.log'},
  {canonical: '/canonical', statusScript: '/canonical/scripts/git-integrate.mjs', statusEngine: 'shared', arm: value => {
    options = value; return {eventId: 'c'.repeat(64), state: 'pending'};
  }});
  assert.equal(options.queueDirectory, '/canonical/.git/queue');
  assert.equal(options.statusEngine, 'shared');
  assert.equal(result.chatFollowUp.eventId, 'c'.repeat(64));
});

test('pinned shared reader survives source cleanup and stale canonical dependencies, with complete byte validation', async t => {
  const f = fixture(t), canonical = path.join(f.root, 'canonical'), source = path.join(f.root, 'source');
  fs.mkdirSync(source);
  for (const name of ['git-coordinator.mjs', 'git-background.mjs', 'git-follow-up.mjs', 'git-hosted-ci.mjs']) {
    fs.copyFileSync(new URL(name, import.meta.url), path.join(source, name));
  }
  const readers = path.join(f.store, 'readers');
  const reader = installStatusReader(readers, source);
  assert.equal(installStatusReader(readers, source), reader);
  const original = fs.readFileSync(reader);
  fs.writeFileSync(reader, 'throw Error("corrupt copy");');
  assert.throws(() => installStatusReader(readers, source), /copy differs/);
  assert.match(fs.readFileSync(reader, 'utf8'), /corrupt copy/, 'damaged immutable code is never overwritten');
  fs.writeFileSync(reader, original);
  fs.rmSync(source, {recursive: true});

  const initialized = spawnSync('git', ['init', '-q', canonical]);
  assert.equal(initialized.status, 0);
  fs.mkdirSync(path.join(canonical, 'scripts'));
  const stale = path.join(canonical, 'scripts', 'git-integrate.mjs');
  fs.writeFileSync(stale, 'process.exit(23);');
  assert.equal(spawnSync(process.execPath, [stale, '--status', '000000000001']).status, 23);
  const queueDirectory = path.join(canonical, '.git', 'trelio-git-coordination');
  fs.mkdirSync(queueDirectory, {mode: 0o700});
  fs.mkdirSync(path.join(queueDirectory, 'results'), {mode: 0o700});
  const registration = f.register('one', 'a'.repeat(32), {canonical, queueDirectory, statusScript: reader});
  const row = inspectEvent(f.store, registration.eventId);
  fs.writeFileSync(path.join(queueDirectory, 'results', '000000000001.json'), JSON.stringify({
    schemaVersion: 1, id: '000000000001', cwd: row.cwd, branch: row.branch, sha: row.sourceSha,
    sourceSha: row.sourceSha, logFile: row.logFile, tag: '', state: 'succeeded', finishedAt: new Date().toISOString(),
  }), {mode: 0o600});
  let writes = 0;
  await drain({root: f.store, send: result => {
    assert.equal(result.observedState, 'succeeded');
    writes++; return {queuedId: '22222222-2222-3333-4444-555555555555'};
  }});
  assert.equal(writes, 1);
  assert.equal(inspectEvent(f.store, registration.eventId).ticketId, '000000000001');
});

test('one chat keeps equal ticket IDs in different repositories independent and sends each once', async t => {
  const f = fixture(t), first = f.register('one'), second = f.register('two');
  assert.notEqual(first.eventId, second.eventId);
  assert.equal(f.register('one').eventId, first.eventId, 'reattachment reuses its subscription');
  const writes = [];
  const send = row => { writes.push(row); return {queuedId: '22222222-2222-3333-4444-555555555555'}; };
  await Promise.all([drain({root: f.store, observe: f.observe, send, contains: async () => false}),
    drain({root: f.store, observe: f.observe, send, contains: async () => false})]);
  assert.equal(writes.length, 2);
  assert.deepEqual(new Set(writes.map(row => row.id)), new Set([first.eventId, second.eventId]));
  assert.equal(new Set(writes.map(row => row.threadId)).size, 1);
  assert.equal(new Set(writes.map(row => row.ticketId)).size, 1, 'ticket ID alone is not identity');
  await drain({root: f.store, observe: f.observe, send});
  assert.equal(writes.length, 2);
});

test('waiting never invokes a model and failed/recovery outcomes wake without modifying the integration', async t => {
  const f = fixture(t), first = f.register(), states = ['waiting', 'running', 'verified'];
  let writes = 0;
  const send = () => { writes++; return {queuedId: '22222222-2222-3333-4444-555555555555'}; };
  for (const state of states) await drain({root: f.store, observe: () => ({id: '000000000001', state}), send});
  assert.equal(writes, 0);
  await drain({root: f.store, observe: () => ({id: '000000000001', state: 'recovery_required'}), send});
  assert.equal(writes, 1);
  assert.equal(inspectEvent(f.store, first.eventId).observedState, 'recovery_required');
  const second = f.register('one', 'b'.repeat(32));
  await drain({root: f.store, observe: () => ({id: '000000000002', state: 'failed'}), send});
  assert.equal(writes, 2);
  assert.equal(inspectEvent(f.store, second.eventId).observedState, 'failed');
});

test('unknown write outcome survives a new process drain and reconciles only positive native evidence', async t => {
  const f = fixture(t), registration = f.register();
  let writes = 0;
  const send = () => { writes++; return {uncertain: true}; };
  await drain({root: f.store, observe: f.observe, send});
  assert.equal(inspectEvent(f.store, registration.eventId).delivery, 'uncertain');
  await drain({root: f.store, observe: f.observe, send, contains: async () => false});
  assert.equal(writes, 1, 'bounded absence never authorizes another native write');
  await drain({root: f.store, observe: f.observe, send, contains: async () => true});
  assert.equal(inspectEvent(f.store, registration.eventId).delivery, 'queued');
  assert.equal(writes, 1);
});

test('crash after exclusive send claim but before transport never replays the uncertain attempt', async t => {
  const f = fixture(t), registration = f.register();
  fs.writeFileSync(path.join(f.store, 'events', registration.eventId + '.attempt'), '{}', {mode: 0o600});
  let writes = 0;
  await drain({root: f.store, observe: f.observe, send: () => { writes++; }, contains: async () => false});
  assert.equal(writes, 0);
  assert.equal(inspectEvent(f.store, registration.eventId).delivery, 'uncertain');
});

test('agent acknowledgement wins a transport completion race and is idempotent', async t => {
  const f = fixture(t), registration = f.register();
  assert.throws(() => acknowledgeEvent(f.store, registration.eventId), /not been sent/);
  await drain({root: f.store, observe: f.observe, send: row => {
    acknowledgeEvent(f.store, row.id);
    return {queuedId: '22222222-2222-3333-4444-555555555555'};
  }});
  assert.equal(inspectEvent(f.store, registration.eventId).delivery, 'handled');
  acknowledgeEvent(f.store, registration.eventId);
  await drain({root: f.store, observe: f.observe, send: () => assert.fail('duplicate native write')});
});

test('private registrations reject another chat, unsafe modes and symlink state before delivery', t => {
  const f = fixture(t), registration = f.register();
  assert.throws(() => f.register('one', 'a'.repeat(32), {context: {...f.context, threadId: '22222222-2222-3333-4444-555555555555'}}), /another chat/);
  const file = path.join(f.store, 'events', registration.eventId + '.json');
  fs.chmodSync(file, 0o644);
  assert.throws(() => inspectEvent(f.store, registration.eventId), /Unsafe/);
  fs.chmodSync(file, 0o600);
  const saved = fs.readFileSync(file); fs.unlinkSync(file);
  const target = path.join(f.root, 'other'); fs.writeFileSync(target, saved, {mode: 0o600});
  fs.symlinkSync(target, file);
  assert.throws(() => inspectEvent(f.store, registration.eventId), /Unsafe/);
});

test('callback carries exact clone/source and read-back instructions, never raw CI error or new authority', t => {
  const f = fixture(t), registration = f.register(), row = inspectEvent(f.store, registration.eventId);
  const text = callbackText({...row, ticketId: '000000000001', error: 'PRIVATE TEST LOG'});
  assert.match(text, new RegExp('GIT_FOLLOW_UP:' + registration.eventId));
  assert.ok(text.includes(row.canonical));
  assert.match(text, /не разрешение на релиз/);
  assert.match(text, /origin\/main/);
  assert.match(text, /--ack/);
  assert.ok(text.includes(JSON.stringify([row.node, row.statusScript, '--status', '000000000001'])));
  const legacy = callbackText({...row, callbackVersion: undefined, ticketId: '000000000001'});
  assert.doesNotMatch(legacy, /Exact status argv|Тикет ещё не установлен/);
  assert.equal(legacy, callbackText({...row, callbackVersion: 1, ticketId: '000000000001'}),
    'pre-upgrade attempts retain their exact native reconciliation text');
  assert.doesNotMatch(text, /PRIVATE TEST LOG/);
});

test('service does not inherit tool proof, app pipe or model/account environment', () => {
  assert.deepEqual(serviceEnvironment({HOME: '/home/fixture', PATH: '/bin', CODEX_HOME: '/fixture/codex',
    CODEX_THREAD_ID: 'secret-session', CODEX_APP_TOOLS_PIPE_PATH: '/private/pipe', OPENAI_API_KEY: 'not-forwarded'}),
  {HOME: '/home/fixture', PATH: '/bin', CODEX_HOME: '/fixture/codex'});
  assert.equal(nativeContext({}), null);
  assert.throws(() => nativeContext({CODEX_THREAD_ID: 'bad', CODEX_APP_RUNTIME_CLI_PATH: '/bin/codex'}), /Invalid/);
});

// Exercise the real stdio boundary. The child knows only a disposable chat,
// checks the persisted fence at write time and never sends data to a model.
function nativeFixture(f, ...registrations) {
  const mode = path.join(f.root, 'mode'), log = path.join(f.root, 'requests');
  const attempts = registrations.map(({eventId}) => [eventId, path.join(f.store, 'events', eventId + '.attempt')]);
  const marker = attempts[0][1];
  fs.writeFileSync(path.join(f.root, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(f.context.cli, `#!${process.execPath}
import fs from 'node:fs';
import readline from 'node:readline';
const mode = fs.readFileSync(${JSON.stringify(mode)}, 'utf8');
const marker = ${JSON.stringify(marker)};
const queue = marker + '.queue';
const reply = value => process.stdout.write(JSON.stringify(value) + '\\n');
readline.createInterface({input:process.stdin}).on('line', line => {
  const {method, id, params} = JSON.parse(line);
  fs.appendFileSync(${JSON.stringify(log)}, method + '\\n');
  if (method === 'initialize') {
    if (mode === 'offline') return reply({id, error:{message:'PRIVATE NATIVE ERROR'}});
    return reply({id, result:{}});
  }
  if (method === 'initialized') return;
  if (method === 'thread/queue/list' && fs.existsSync(queue)) {
    if (params.threadId !== ${JSON.stringify(f.context.threadId)}) process.exit(2);
    return reply({id, result: JSON.parse(fs.readFileSync(queue, 'utf8'))});
  }
  if (method === 'thread/resume') {
    const threadId = ${JSON.stringify(f.context.threadId)};
    if (params.threadId !== threadId || params.excludeTurns !== true || Object.keys(params).length !== 2) process.exit(2);
    if (mode === 'busy') return reply({id, error:{code:-32600, message:'thread ' + threadId + ' already has an active writer'}});
    const notify = (status, n) => reply({method:status === 'completed' ? 'turn/completed' : 'turn/started',
      params:{threadId, turn:{id:'33333333-2222-3333-4444-55555555555' + n, status}}});
    // The queued input starts the turn. No separate turn/start is needed.
    let completed = false;
    process.stdin.once('end', () => fs.writeFileSync(marker + '.closed', completed ? 'completed' : 'early'));
    if (mode !== 'after') notify('inProgress', 1);
    if (mode !== 'lost_reply') reply({id, result:{thread:{id:threadId, turns:[]}}});
    if (mode === 'after') setTimeout(() => notify('inProgress', 1), 10);
    if (mode === 'pair') {
      // Desktop may emit the next turn separately, after the first has finished.
      setTimeout(() => notify('completed', 1), 10);
      setTimeout(() => notify('inProgress', 2), 25);
    }
    setTimeout(() => { completed = true; notify('completed', mode === 'pair' ? 2 : 1); }, 50);
    return;
  }
  if (method !== 'thread/queue/add') return reply({id, result:{data:[]}});
  const attempt = ${JSON.stringify(attempts)}.find(([event]) => params.input[0].text.includes('GIT_FOLLOW_UP:' + event));
  if (!attempt || !fs.existsSync(attempt[1]) || params.threadId !== ${JSON.stringify(f.context.threadId)}) process.exit(2);
  if (mode === 'lost') process.exit(3);
  if (mode === 'refused') return reply({id, error:{message:'PRIVATE NATIVE ERROR'}});
  const queuedSubmission = {id:'22222222-2222-3333-4444-555555555555',
    clientUserMessageId:params.clientUserMessageId, input:params.input};
  if (mode === 'enqueue') {
    const page = fs.existsSync(queue) ? JSON.parse(fs.readFileSync(queue, 'utf8')) : {data:[], nextCursor:null};
    if (page.data.length) queuedSubmission.id = '55555555-2222-3333-4444-555555555555';
    page.data.push(queuedSubmission);
    fs.writeFileSync(queue, JSON.stringify(page));
  }
  if (mode === 'foreign') queuedSubmission.clientUserMessageId = 'other';
  if (mode === 'wrong_text') queuedSubmission.input[0].text = 'other';
  // An exact reply before teardown remains authoritative even if the child
  // later fails. Force the UTF-8 boundary inside a Cyrillic character.
  process.stderr.write('PRIVATE NATIVE WARNING');
  const bytes = Buffer.from(JSON.stringify({id, result:{queuedSubmission}}) + '\\n');
  const split = bytes.indexOf('А') + 1;
  process.stdout.write(bytes.subarray(0, split));
  setTimeout(() => process.stdout.write(bytes.subarray(split)), 10);
  process.exitCode = 4;
});
`, {mode: 0o700});
  return {marker, setMode: value => fs.writeFileSync(mode, value),
    requests: () => fs.readFileSync(log, 'utf8').trim().split('\n')};
}

// Persist the exact native reply across separate stdio processes, just as a
// later launchd pass sees the queue created by the original submission.
async function queuedFixture(t, count = 1) {
  const f = fixture(t), events = Array.from({length:count}, (_, index) => f.register('repo-' + index));
  const {eventId} = events[0], cli = nativeFixture(f, ...events);
  const row = () => inspectEvent(f.store, eventId);
  const pass = mode => { cli.setMode(mode); return drain({root: f.store, observe: f.observe}); };
  const calls = () => cli.requests().filter(name => name.startsWith('thread/') || name.startsWith('turn/'));
  await pass('enqueue');
  assert.deepEqual(calls(), events.map(() => 'thread/queue/add'));
  for (const event of events) {
    const receipt = inspectEvent(f.store, event.eventId);
    assert.equal(receipt.delivery, 'queued');
    assert.equal(receipt.wakePending, true);
  }
  return {pass, calls, row, marker: cli.marker, ack: () => acknowledgeEvent(f.store, eventId),
    file: path.join(f.store, 'events', eventId + '.json')};
}

test('resume holds the original writer until completion whether turn/started precedes or follows its reply', async t => {
  for (const timing of ['before', 'after', 'lost_reply']) {
    const f = await queuedFixture(t);
    await f.pass(timing);
    assert.equal(fs.readFileSync(f.marker + '.closed', 'utf8'), 'completed', timing);
    assert.notEqual(f.row().wakePending, true);
    await f.pass(timing);
    assert.deepEqual(f.calls(), ['thread/queue/add', 'thread/queue/list', 'thread/resume']);
  }
});

test('a live wake defers a new callback in the same chat while another chat proceeds', async t => {
  const f = fixture(t), first = f.register(), other = {...f.context, threadId:'22222222-2222-3333-4444-555555555555'};
  const active = new Set(), writes = [];
  const pass = () => drain({root: f.store, observe: f.observe, active,
    send: row => { writes.push(row.id); return {queuedId: row.threadId}; },
    wake: (_root, rows, key) => { active.add(key); }});
  await pass();
  await pass();
  const next = f.register('two'), independent = f.register('three', 'b'.repeat(32), {context:other});
  await pass();
  assert.deepEqual(writes, [first.eventId, independent.eventId]);
  assert.equal(inspectEvent(f.store, next.eventId).delivery, 'pending');
  active.clear();
  await pass();
  assert.deepEqual(writes, [first.eventId, independent.eventId, next.eventId]);
});

test('a busy writer defers resume and rechecks the exact queue without a second add', async t => {
  const f = await queuedFixture(t);
  await f.pass('busy');
  assert.equal(f.row().wakePending, true);
  await f.pass('after');
  assert.equal(fs.readFileSync(f.marker + '.closed', 'utf8'), 'completed');
  assert.deepEqual(f.calls(), ['thread/queue/add', 'thread/queue/list', 'thread/resume', 'thread/queue/list', 'thread/resume']);
});

test('two confirmed callbacks in one thread share a single resume through the second turn', async t => {
  const f = await queuedFixture(t, 2);
  await f.pass('pair');
  assert.equal(fs.readFileSync(f.marker + '.closed', 'utf8'), 'completed');
  await f.pass('pair');
  assert.deepEqual(f.calls(), ['thread/queue/add', 'thread/queue/add', 'thread/queue/list', 'thread/resume']);
});

test('only confirmed callbacks, with no other input, can resume their thread', async t => {
  for (const scenario of ['other-id', 'other-text', 'user-input', 'more', 'consumed', 'ack', 'legacy']) {
    const f = await queuedFixture(t);
    const file = f.marker + '.queue', page = JSON.parse(fs.readFileSync(file, 'utf8'));
    const otherId = '44444444-2222-3333-4444-555555555555';
    if (scenario === 'other-id') page.data[0].id = otherId;
    if (scenario === 'other-text') page.data[0].input[0].text += ' changed';
    if (scenario === 'user-input') page.data.push({id:otherId, input:[{type:'text', text:'my own message'}]});
    if (scenario === 'more') page.nextCursor = 'more';
    if (scenario === 'consumed') page.data = [];
    if (scenario === 'ack') f.ack();
    if (scenario === 'legacy') fs.writeFileSync(f.file, JSON.stringify({...f.row(), wakePending:undefined}));
    fs.writeFileSync(file, JSON.stringify(page));
    await f.pass('after');
    assert.deepEqual(f.calls(), ['ack', 'legacy'].includes(scenario)
      ? ['thread/queue/add'] : ['thread/queue/add', 'thread/queue/list'], scenario);
  }
});

test('failed Codex startup leaves add available, concurrent recovery accepts one exact reply despite stderr and late exit', async t => {
  const f = fixture(t), reg = f.register(), cli = nativeFixture(f, reg);
  const pass = () => drain({root: f.store, observe: f.observe});
  cli.setMode('offline');
  await pass();
  assert.deepEqual(cli.requests(), ['initialize']);
  assert.equal(fs.existsSync(cli.marker), false);
  assert.equal(inspectEvent(f.store, reg.eventId).delivery, 'pending');
  const diagnostic = fs.readFileSync(path.join(f.store, 'diagnostics', reg.eventId + '.json'), 'utf8');
  assert.equal(JSON.parse(diagnostic).code, 'startup_refused');
  assert.doesNotMatch(diagnostic, /PRIVATE/);
  cli.setMode('ready');
  await Promise.all([pass(), pass()]);
  await pass();
  const row = inspectEvent(f.store, reg.eventId);
  assert.equal(row.delivery, 'queued');
  assert.equal(row.queuedId, '22222222-2222-3333-4444-555555555555');
  assert.equal(cli.requests().filter(method => method === 'thread/queue/add').length, 1);
  assert.doesNotMatch(JSON.stringify(row), /PRIVATE/);
});

test('lost, refused and mismatched native replies keep the attempt and only allow read-back', async t => {
  for (const [mode, issue] of Object.entries({lost: 'closed', refused: 'refused', foreign: 'receipt_mismatch', wrong_text: 'receipt_mismatch'})) {
    const f = fixture(t), reg = f.register(), cli = nativeFixture(f, reg);
    cli.setMode(mode);
    await drain({root: f.store, observe: f.observe});
    const row = inspectEvent(f.store, reg.eventId);
    assert.equal(row.delivery, 'uncertain');
    assert.equal(row.deliveryIssue, 'queue_' + issue);
    assert.doesNotMatch(JSON.stringify(row), /PRIVATE/);
    cli.setMode('ready');
    await drain({root: f.store, observe: f.observe});
    assert.deepEqual(cli.requests(), ['initialize', 'initialized', 'thread/queue/add',
      'initialize', 'initialized', 'thread/queue/list', 'thread/turns/list']);
  }
});

test('fresh callbacks precede a rotating single historical read even after restart', async t => {
  const f = fixture(t);
  const ids = ['a', 'b', 'c', 'd'].map(key => f.register(key).eventId).sort();
  const fresh = ids.pop(), events = [];
  for (const id of ids) fs.writeFileSync(path.join(f.store, 'events', id + '.attempt'), '{}', {mode: 0o600});
  const pass = () => drain({root: f.store, observe: f.observe,
    send: row => { events.push('send ' + row.id); return {queuedId: f.context.threadId}; },
    contains: async row => { events.push('read ' + row.id); throw Error('temporary failure'); }});
  await pass();
  assert.deepEqual(events, ['send ' + fresh, 'read ' + ids[0]]);
  await pass(); await pass(); await pass();
  assert.deepEqual(events.slice(2), [ids[1], ids[2], ids[0]].map(id => 'read ' + id));
});

test('real native metadata child reconciles a marker without resume, turn start or model invocation', async t => {
  const f = fixture(t), registration = f.register(), row = inspectEvent(f.store, registration.eventId);
  const cli = f.context.cli, requests = path.join(f.root, 'requests');
  fs.writeFileSync(cli, `#!${process.execPath}\nimport readline from 'node:readline';import fs from 'node:fs';
const lines=readline.createInterface({input:process.stdin});lines.on('line',line=>{const m=JSON.parse(line);fs.appendFileSync(${JSON.stringify(requests)},m.method+'\\n');if(m.id)console.log(JSON.stringify({id:m.id,result:m.method==='thread/queue/list'?{data:[{input:[{type:'text',text:${JSON.stringify(callbackText(row))}}]}]}:{}}));});\n`, {mode: 0o700});
  // The temporary executable has an extensionless native CLI name; Node treats
  // it as CommonJS without a package scope, so this fixture declares that scope.
  fs.writeFileSync(path.join(f.root, 'package.json'), '{"type":"module"}');
  assert.equal(await nativeContains(row), true);
  assert.deepEqual(fs.readFileSync(requests, 'utf8').trim().split('\n'), ['initialize', 'initialized', 'thread/queue/list']);
});

test('a quoted event marker in agent history is not native delivery evidence', async t => {
  const f = fixture(t), registration = f.register(), row = inspectEvent(f.store, registration.eventId);
  fs.writeFileSync(path.join(f.root, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(f.context.cli, `#!${process.execPath}\nimport readline from 'node:readline';
readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id)console.log(JSON.stringify({id:m.id,result:{data:[{items:[{type:'agentMessage',text:${JSON.stringify(callbackText(row))}}]}]}}));});\n`, {mode: 0o700});
  assert.equal(await nativeContains(row), false);
});

test('macOS upgrade waits for its old label before bootstrap and reuses the new service',
  {skip: process.platform !== 'darwin'}, t => {
    const f = fixture(t), commands = [];
    // Exercise the installer in a disposable home. Never touch the developer's
    // actual launchd job or run a second drain from a test process.
    t.mock.method(os, 'homedir', () => f.root);
    const mock = t.mock.method(childProcess, 'spawnSync', (program, args, options) => {
      if (program === '/usr/bin/plutil') return {status: 0};
      assert.equal(program, '/bin/launchctl');
      commands.push(args[0]);
      if (args[0] === 'bootout') {
        assert.deepEqual(args, ['bootout', '--wait', `gui/${process.getuid()}/ru.trelio.maintainer-git-follow-up`]);
        assert.ok(options.timeout > 0);
      }
      return {status: 0};
    });
    syncBuiltinESMExports();
    t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
    const first = installService(f.store);
    const config = path.join(f.store, 'service.json');
    // Simulate the coherent digest and older version from a prior installation.
    const script = path.join(f.store, 'service', 'older.mjs');
    fs.writeFileSync(script, '', {mode: 0o600});
    fs.writeFileSync(config, JSON.stringify({...first, script, version: first.version - 1,
      digest: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'}));
    assert.deepEqual(installService(f.store), first);
    assert.deepEqual(installService(f.store), first);
    assert.deepEqual(commands, ['bootstrap', 'bootout', 'bootstrap', 'print']);
  });

test('installed service is absent from signed host runtime package inputs', () => {
  const packageJson = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(packageJson.files.includes('scripts/git-follow-up.mjs'));
  assert.ok(packageJson.files.every(file => file.startsWith('scripts/')));
  const syntax = spawnSync(process.execPath, ['--check', new URL('./git-follow-up.mjs', import.meta.url).pathname]);
  assert.equal(syntax.status, 0);
});

test('real receipt discovery reuses canonical status and respects an active ticket over its receipt', async t => {
  const f = fixture(t), registration = f.register();
  const row = inspectEvent(f.store, registration.eventId);
  const entry = {schemaVersion: 1, id: '000000000001', cwd: row.cwd, branch: row.branch,
    sourceSha: row.sourceSha, logFile: row.logFile};
  fs.mkdirSync(path.dirname(row.statusScript), {recursive: true});
  const statusFile = path.join(f.root, 'status.json');
  fs.writeFileSync(statusFile, JSON.stringify({id: entry.id, state: 'running'}));
  fs.writeFileSync(row.statusScript, `import fs from 'node:fs';console.log(fs.readFileSync(${JSON.stringify(statusFile)},'utf8'));`);
  fs.writeFileSync(path.join(row.queueDirectory, entry.id + '.json'), JSON.stringify(entry), {mode: 0o600});
  fs.mkdirSync(path.join(row.queueDirectory, 'results'), {mode: 0o700});
  fs.writeFileSync(path.join(row.queueDirectory, 'results', entry.id + '.json'), JSON.stringify({...entry, state: 'succeeded'}), {mode: 0o600});
  let writes = 0;
  const send = () => { writes++; return {queuedId: '22222222-2222-3333-4444-555555555555'}; };
  await drain({root: f.store, send});
  assert.equal(writes, 0, 'persisted success cannot override the repository reader');
  fs.writeFileSync(statusFile, JSON.stringify({id: entry.id, state: 'succeeded'}));
  fs.unlinkSync(path.join(row.queueDirectory, entry.id + '.json'));
  fs.rmSync(row.cwd, {force: true, recursive: true});
  await drain({root: f.store, send});
  assert.equal(writes, 1, 'source directory removal does not lose the receipt');
  assert.equal(inspectEvent(f.store, registration.eventId).ticketId, entry.id);
});

test('a damaged subscription cannot prevent another repository delivery', async t => {
  const f = fixture(t), bad = f.register('one'), good = f.register('two');
  fs.writeFileSync(path.join(f.store, 'events', bad.eventId + '.json'), '{}');
  const writes = [];
  await drain({root: f.store, observe: f.observe, send: row => {
    writes.push(row.id); return {queuedId: '22222222-2222-3333-4444-555555555555'};
  }});
  assert.deepEqual(writes, [good.eventId]);
  const diagnostic = JSON.parse(fs.readFileSync(path.join(f.store, 'diagnostics', bad.eventId + '.json')));
  assert.equal(diagnostic.code, 'registration_invalid');
});

test('a duplicate admission cancels only its unsent intent and a live pre-admission worker never wakes by age', async t => {
  const f = fixture(t), winner = f.register('one'), duplicate = f.register('one', 'b'.repeat(32));
  cancelUnusedFollowUp(duplicate.eventId, f.store);
  await drain({root: f.store, observe: f.observe, send: row => {
    assert.equal(row.id, winner.eventId); return {queuedId: '22222222-2222-3333-4444-555555555555'};
  }});
  assert.equal(inspectEvent(f.store, duplicate.eventId).delivery, 'cancelled');
  assert.throws(() => cancelUnusedFollowUp(winner.eventId, f.store), /already attempted/);
  const admission = f.register('two');
  noteFollowUpProcess(admission.eventId, process.pid, f.store);
  const file = path.join(f.store, 'events', admission.eventId + '.json');
  const row = JSON.parse(fs.readFileSync(file)); row.createdAt = '2000-01-01T00:00:00Z';
  fs.writeFileSync(file, JSON.stringify(row));
  await drain({root: f.store, send: () => assert.fail('a live pre-admission worker is not a terminal result')});
  assert.equal(inspectEvent(f.store, admission.eventId).delivery, 'pending');
});
