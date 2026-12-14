import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { nextAssistantRun, createAssistantScheduler, claimNextAssistantTask } from '../host-runtime/scripts/trelio-assistant-scheduler.mjs';
import { createAssistantInbox,readAssistantInboxDispatchSummary } from '../host-runtime/scripts/trelio-assistant-inbox.mjs';
const at = text => Date.parse(text);
const next = (cadence, anchor, after, timeZone='Europe/Moscow') => new Date(nextAssistantRun({ cadence,
  anchorAt: at(anchor), after: at(after), timeZone })).toISOString();

test('a blocked company can be excluded without rolling forward its due cycle', t=>{
  const database=new DatabaseSync(':memory:');t.after(()=>database.close());
  let clock=at('2026-10-20T09:00:00Z');
  const scheduler=createAssistantScheduler({database,now:()=>clock});
  const assistantId=randomUUID(),companyA=randomUUID(),companyB=randomUUID();
  const register=companyId=>{
    const scope={origin:'https://example.test',assistantId,companyId,taskId:randomUUID()};
    const source={origin:scope.origin,assistantId,companyId,provider:'trelio',accountId:randomUUID(),bindingId:randomUUID()};
    return scheduler.register({scope,source,threadId:randomUUID(),cadence:'every_30_minutes',timeZone:'Europe/Moscow'});
  };
  const first=register(companyA);clock+=60000;register(companyB);clock+=1800000;
  assert.equal(scheduler.nextDue().companyId,companyA);
  assert.equal(scheduler.nextDue([companyA]).companyId,companyB);
  assert.equal(scheduler.get({origin:first.origin,assistantId:first.assistantId,companyId:first.companyId,taskId:first.taskId}).nextRunAt,first.nextRunAt);
  assert.equal(scheduler.nextDue([companyA,companyB]),null);
  assert.throws(()=>scheduler.nextDue(['invalid']),/INVALID_INPUT/);
});

test('calendar monthly preserves original day and skips missed cycles without a catch-up burst', () => {
  assert.equal(next('monthly','2026-01-31T09:00:00Z','2026-01-31T09:00:00Z'), '2026-02-28T09:00:00.000Z');
  assert.equal(next('monthly','2026-01-31T09:00:00Z','2026-02-28T09:00:00Z'), '2026-03-31T09:00:00.000Z');
  assert.equal(next('monthly','2024-02-29T09:00:00Z','2027-02-28T09:00:00Z'), '2027-03-29T09:00:00.000Z');
  assert.equal(next('every_30_minutes','2026-01-01T00:00:00Z','2026-10-20T00:04:00Z'), '2026-10-20T00:30:00.000Z');
});

test('daily/weekly wall times follow DST; overlaps run once and gaps move forward', () => {
  assert.equal(next('daily','2026-03-07T14:00:00Z','2026-03-07T14:00:00Z','America/New_York'), '2026-03-08T13:00:00.000Z');
  assert.equal(next('daily','2026-03-07T07:30:00Z','2026-03-07T07:30:00Z','America/New_York'), '2026-03-08T07:30:00.000Z');
  assert.equal(next('daily','2026-10-31T05:30:00Z','2026-10-31T05:30:00Z','America/New_York'), '2026-11-01T05:30:00.000Z');
  assert.equal(next('daily','2026-10-31T05:30:00Z','2026-11-01T05:40:00Z','America/New_York'), '2026-11-02T06:30:00.000Z');
  assert.equal(next('weekly','2026-03-01T14:00:00Z','2026-03-01T14:00:00Z','America/New_York'), '2026-03-08T13:00:00.000Z');
  assert.throws(() => next('monthly','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z','Unknown/Zone'), /INVALID_INPUT/);
});

test('a fixed daily time uses the next local slot, never a late completion anchor', () => {
  const run = (after, dailyLocalTime = '20:00', timeZone = 'Europe/Moscow') => new Date(nextAssistantRun({
    cadence:'daily', anchorAt:at('2026-03-01T02:00:00Z'), after:at(after), timeZone, dailyLocalTime,
  })).toISOString();
  assert.equal(run('2026-11-13T16:59:59Z'), '2026-11-13T17:00:00.000Z');
  assert.equal(run('2026-11-13T17:00:00Z'), '2026-11-14T17:00:00.000Z');
  assert.equal(run('2026-11-13T17:17:00Z'), '2026-11-14T17:00:00.000Z');
  assert.equal(run('2026-03-08T06:30:00Z','02:30','America/New_York'), '2026-03-08T07:30:00.000Z');
  assert.equal(run('2026-11-01T05:40:00Z','01:30','America/New_York'), '2026-11-02T06:30:00.000Z');
  for (const invalid of ['8:00','24:00','20:60','20:00Z'])
    assert.throws(() => run('2026-11-13T16:59:59Z',invalid), /INVALID_INPUT/);
});

test('legacy schedule rows upgrade without losing the timer and fixed receipt survives restart atomically', async t => {
  const database = new DatabaseSync(':memory:'); t.after(() => database.close());
  let clock = at('2026-11-13T16:45:00Z');
  let scheduler = createAssistantScheduler({database,now:()=>clock});
  const scope={origin:'https://example.test',assistantId:randomUUID(),companyId:randomUUID(),taskId:randomUUID()};
  const source={origin:scope.origin,assistantId:scope.assistantId,companyId:scope.companyId,
    provider:'trelio',accountId:randomUUID(),bindingId:randomUUID()};
  const summary=()=>readAssistantInboxDispatchSummary({database,
    identity:{origin:scope.origin,assistantId:scope.assistantId,deviceId:source.bindingId},
    companies:[{companyId:scope.companyId,memberId:source.accountId}]});
  const plan=scheduler.register({scope,source,threadId:randomUUID(),cadence:'every_30_minutes',timeZone:'Europe/Moscow'});
  database.exec('ALTER TABLE assistant_schedule_tasks DROP COLUMN daily_local_time');
  scheduler = createAssistantScheduler({database,now:()=>clock});
  assert.deepEqual(scheduler.get(scope),plan);
  let interrupt=true;
  const inbox=createAssistantInbox({database,now:()=>clock,onDeliveryCompleted:result=>{
    scheduler.completeInsideInboxTransaction(result);
    if(interrupt) throw new Error('interrupt after schedule write');
  }});
  inbox.register(source); inbox.applyTaskState(source,{taskId:scope.taskId,state:'accepted',expectedRevision:0});
  const pass=async()=>{
    const delivery=await inbox.claimDelivery({authorize:async()=>true,scheduledTask:{scope:source,taskId:scope.taskId}});
    inbox.startDelivery(delivery.deliveryId);
    return delivery.deliveryId;
  };
  const receipt={bindingState:'accepted',continuation:{goalState:'waiting_external',cadence:'daily',timeZone:'Europe/Moscow',dailyLocalTime:'20:00'}};
  clock=at('2026-11-13T17:17:00Z');
  const first=await pass();
  assert.equal(summary().uncertainDeliveries,1,'legacy status retains the started native delivery');
  assert.throws(()=>inbox.completeDelivery(first,'verified-one',receipt),/interrupt after schedule write/);
  assert.deepEqual(scheduler.get(scope),plan);
  assert.equal(database.prepare('SELECT version FROM assistant_schedule_meta').get().version,1);
  assert.equal(summary().uncertainDeliveries,1,'rollback cannot turn uncertainty into an empty queue');
  interrupt=false;inbox.completeDelivery(first,'verified-one',receipt);
  assert.equal(database.prepare('SELECT version FROM assistant_schedule_meta').get().version,2);
  assert.equal(summary().uncertainDeliveries,0,'the same committed fixed clock must remain readable to recovery');
  assert.equal(summary().acceptedTasks,1);
  assert.equal(summary().unprovisionedTasks,0);
  scheduler=createAssistantScheduler({database,now:()=>clock});
  assert.equal(scheduler.get(scope).dailyLocalTime,'20:00');
  assert.equal(scheduler.get(scope).nextRunAt,at('2026-11-14T17:00:00Z'));
  assert.throws(()=>scheduler.setCadence(scope,{cadence:'weekly',timeZone:'Europe/Moscow',expectedRevision:1}),/CLOCK_PROTOCOL_REQUIRED/);
  clock=at('2026-11-14T17:12:00Z'); const second=await pass();
  assert.equal(summary().uncertainDeliveries,1,'schema2 still fences a newly started pass');
  const {dailyLocalTime,...legacy}=receipt.continuation;
  assert.throws(()=>inbox.completeDelivery(second,'verified-two',{...receipt,continuation:{...legacy,cadence:'weekly'}}),/CLOCK_PROTOCOL_REQUIRED/);
  inbox.completeDelivery(second,'verified-two',{...receipt,continuation:legacy});
  assert.equal(summary().uncertainDeliveries,0);
  assert.equal(scheduler.get(scope).nextRunAt,at('2026-11-15T17:00:00Z'));
  clock=at('2026-11-15T17:24:00Z');const third=await pass();
  inbox.completeDelivery(third,'verified-three',{...receipt,continuation:{...legacy,dailyLocalTime:null}});
  assert.equal(scheduler.get(scope).dailyLocalTime,undefined);
  assert.equal(scheduler.get(scope).nextRunAt,at('2026-11-16T17:24:00Z'));
});

test('one chat per task; actual cyclic completion and inbox event processing commit atomically', async t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  let clock = at('2026-10-20T09:00:00Z');
  const scheduler = createAssistantScheduler({ database: db, now: () => clock });
  let failCompletion = false;
  const inbox = createAssistantInbox({ database: db, now: () => clock, onDeliveryCompleted: result => {
    scheduler.completeInsideInboxTransaction(result);
    if (failCompletion) throw new Error('synthetic completion failure');
  } });
  const scope = { origin: 'https://example.test', assistantId: randomUUID(), companyId: randomUUID(), taskId: randomUUID() };
  const source = { origin: scope.origin, assistantId: scope.assistantId, companyId: scope.companyId,
    provider: 'trelio', accountId: randomUUID(), bindingId: randomUUID() };
  const threadId = randomUUID();
  const registration = { scope, source, threadId, cadence: 'every_30_minutes', timeZone: 'Europe/Moscow' };
  const first = scheduler.register(registration);
  assert.equal(first.nextRunAt, clock+1_800_000);
  assert.equal(scheduler.register(registration).threadId, threadId);
  assert.throws(() => scheduler.register({ ...registration, threadId: randomUUID() }), /CONFLICT/);
  assert.throws(() => scheduler.register({ ...registration, scope: { ...scope, taskId: randomUUID() } }), /CONFLICT/);
  inbox.register(source); inbox.applyTaskState(source, { taskId: scope.taskId, state: 'accepted', expectedRevision: 0 });
  inbox.commitPage(source, { ...inbox.claimPoll(source), nextCursor: 'one', hasMore: false,
    events: [{ id: 'event', revision: '1', taskId: scope.taskId, wake: true }] });
  let work = await inbox.claimDelivery({ authorize: async () => true }); inbox.startDelivery(work.deliveryId);
  clock += 1_800_001;
  // An event pass may handle only an answer or mention. Closing it must not
  // consume the due scheduled review that the dispatcher has not yet claimed.
  inbox.completeDelivery(work.deliveryId, 'native-event-turn');
  assert.equal(scheduler.get(scope).lastCompletedAt, clock);
  assert.equal(scheduler.get(scope).lastCycleAt, null);
  assert.equal(scheduler.get(scope).nextRunAt, first.nextRunAt);
  assert.equal(scheduler.nextDue().threadId, threadId);
  work = await inbox.claimDelivery({ authorize: async () => true, scheduledTask: { scope: source, taskId: scope.taskId } });
  inbox.startDelivery(work.deliveryId);
  failCompletion = true;
  assert.throws(() => inbox.completeDelivery(work.deliveryId, 'native-cycle-turn'), /synthetic/);
  assert.equal(scheduler.get(scope).nextRunAt, first.nextRunAt, 'failed combined commit leaves the cycle due');
  assert.equal(scheduler.get(scope).lastCycleAt, null);
  failCompletion = false;
  inbox.completeDelivery(work.deliveryId, 'native-cycle-turn');
  inbox.completeDelivery(work.deliveryId, 'native-cycle-turn');
  assert.equal(scheduler.get(scope).lastCycleAt, clock);
  assert.equal(scheduler.get(scope).nextRunAt, at('2026-10-20T10:00:00Z'));
  assert.equal(scheduler.nextDue(), null);
  const paused = scheduler.setState(scope, { state: 'done', expectedRevision: first.revision });
  clock += 86_400_000;
  assert.equal(scheduler.nextDue(), null);
  assert.equal(paused.nextRunAt, null);
  assert.throws(() => scheduler.setCadence(scope, { cadence: 'daily', timeZone: 'UTC', expectedRevision: paused.revision }), /CONFLICT/);
});

test('new authority revisions permit a confirmed re-assignment without reviving old decisions', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const inbox = createAssistantInbox({ database: db });
  const source = { origin: 'https://example.test', assistantId: randomUUID(), companyId: randomUUID(), provider: 'trelio', accountId: randomUUID(), bindingId: randomUUID() };
  const taskId = randomUUID(), bindingId = randomUUID(); inbox.register(source);
  let revision = inbox.applyTaskState(source, { taskId, state: 'accepted', expectedRevision: 0, authority: { bindingId, revision: 0 } }).revision;
  assert.equal(inbox.applyTaskState(source, { taskId, state: 'accepted', expectedRevision: revision, authority: { bindingId, revision: 0 } }).revision, revision);
  revision = inbox.applyTaskState(source, { taskId, state: 'revoked', expectedRevision: revision, authority: { bindingId, revision: 1 } }).revision;
  assert.throws(() => inbox.applyTaskState(source, { taskId, state: 'accepted', expectedRevision: revision, authority: { bindingId, revision: 0 } }), /CONFLICT/);
  assert.throws(() => inbox.applyTaskState(source, { taskId, state: 'accepted', expectedRevision: revision }), /CONFLICT/);
  revision = inbox.applyTaskState(source, { taskId, state: 'accepted', expectedRevision: revision, authority: { bindingId, revision: 2 } }).revision;
  assert.equal(inbox.taskState(source,taskId).state, 'accepted');
  assert.throws(() => inbox.applyTaskState(source, { taskId, state: 'accepted', expectedRevision: revision, authority: { bindingId: randomUUID(), revision: 3 } }), /CONFLICT/);
  assert.equal(inbox.listSources().length, 1);
  const poll = inbox.claimPoll(source); inbox.abandonPoll(source, { token: poll.token, retryAfterMs: 300_000 });
  assert.equal(inbox.claimPoll(source), null);
});

test('forward SQLite migration preserves v1 cursors and task state', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  let inbox = createAssistantInbox({ database: db });
  const source = { origin: 'https://example.test', assistantId: randomUUID(), companyId: randomUUID(), provider: 'trelio', accountId: randomUUID(), bindingId: randomUUID() };
  const taskId = randomUUID(); inbox.register(source); inbox.applyTaskState(source, { taskId, state: 'paused', expectedRevision: 0 });
  inbox.commitPage(source, { ...inbox.claimPoll(source), nextCursor: 'old-position', hasMore: false, events: [] });
  // Materialize the actual old schema, not a current table with a v1 marker.
  // Neither intake table existed in v1. Their recreation must be part of the
  // same forward migration that preserves the pre-existing cursor/task state.
  db.exec('DROP TABLE assistant_source_intake_events; DROP TABLE assistant_owner_intakes');
  db.exec('ALTER TABLE assistant_inbox_sources DROP COLUMN ack_verified_revision; ALTER TABLE assistant_inbox_events DROP COLUMN ack_verify_only; ALTER TABLE assistant_inbox_events DROP COLUMN read_original_sha256');
  db.exec('ALTER TABLE assistant_inbox_sources DROP COLUMN configuration_revision');
  db.exec('ALTER TABLE assistant_inbox_deliveries DROP COLUMN failure_code; ALTER TABLE assistant_inbox_deliveries DROP COLUMN failure_stage; ALTER TABLE assistant_inbox_deliveries DROP COLUMN pass_recovery_json; ALTER TABLE assistant_inbox_deliveries DROP COLUMN pass_continuation_json');
  for(const name of ['conversation_key','provider_wake','dispatch_source_key','route_id','route_source_revision','route_checked_at','dispatched','read_delivery_id'])
    db.exec(`ALTER TABLE assistant_inbox_events DROP COLUMN ${name}`);
  for(const name of ['conversation_key','route_id','route_source_revision','event_ordinal'])db.exec(`ALTER TABLE assistant_inbox_delivery_events DROP COLUMN ${name}`);
  db.exec('ALTER TABLE assistant_inbox_events DROP COLUMN owner_question_id; ALTER TABLE assistant_inbox_events DROP COLUMN ack_started; ALTER TABLE assistant_inbox_events DROP COLUMN ack_attempt_token; ALTER TABLE assistant_inbox_events DROP COLUMN ack_retry_at; ALTER TABLE assistant_inbox_tasks DROP COLUMN authority_binding_id; ALTER TABLE assistant_inbox_tasks DROP COLUMN authority_revision; ALTER TABLE assistant_inbox_deliveries DROP COLUMN scheduled; ALTER TABLE assistant_inbox_deliveries DROP COLUMN kind; ALTER TABLE assistant_inbox_deliveries DROP COLUMN native_thread_id; ALTER TABLE assistant_inbox_deliveries DROP COLUMN native_started; UPDATE assistant_inbox_meta SET version=1');
  inbox = createAssistantInbox({ database: db });
  assert.equal(inbox.status(source).cursorRevision, 1);
  assert.equal(inbox.taskState(source, taskId).state, 'paused');
  // An actual v1 journal must reach the current schema, including the separate
  // no-send fence and the independent generation-only recovery discriminator.
  // Recreating the intake table must reach v27 with an empty prepared-output cell, without resetting v1 state;
  // merely restoring the legacy v19/v24 tables would leave newer rows unusable.
  assert.equal(db.prepare('SELECT version FROM assistant_inbox_meta').get().version, 31);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name IN ('assistant_owner_intakes','assistant_source_intake_events')").get().count, 2);
  assert.ok(db.prepare('PRAGMA table_info(assistant_owner_intakes)').all().some(row => row.name === 'kind'));
  assert.ok(db.prepare('PRAGMA table_info(assistant_owner_intakes)').all().some(row => row.name === 'reply_abandon_receipt_id'));
});

test('a paused first source cannot monopolize due work or move either clock',async t=>{
  const database=new DatabaseSync(':memory:');t.after(()=>database.close());
  let clock=at('2026-12-14T05:00:00Z');
  const now=()=>clock, schedule=createAssistantScheduler({database,now}), inbox=createAssistantInbox({database,now});
  const identity={origin:'https://example.test',assistantId:randomUUID()},deviceId=randomUUID();
  const register=()=>{
    const companyId=randomUUID(),taskId=randomUUID(),scope={...identity,companyId,taskId};
    const source={...identity,companyId,provider:'trelio',accountId:randomUUID(),bindingId:deviceId};
    inbox.register(source);
    inbox.applyTaskState(source,{taskId,state:'accepted',expectedRevision:0});
    return schedule.register({scope,source,threadId:randomUUID(),cadence:'hourly',timeZone:'Europe/Moscow'});
  };
  const old=register();clock+=1000;
  const live=register();clock+=3600000;
  inbox.setSourceState(old.source,{state:'paused',expectedRevision:0});
  const claim=()=>claimNextAssistantTask({inbox,schedule,findSchedule:(source,taskId)=>
    schedule.get({...identity,companyId:source.companyId,taskId}),blockedCompanies:new Set(),
    deferredProvisionCompanies:new Set(),independentTaskPasses:true,authorize:async()=>true});
  assert.equal((await claim()).taskId,live.taskId);
  assert.deepEqual(schedule.dueTasks(),[old,live]);
});
