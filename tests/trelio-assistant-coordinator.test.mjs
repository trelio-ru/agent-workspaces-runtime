import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAssistantInbox, readAssistantScheduledProviderSource, readAssistantScheduledSource, readAssistantWorkspaceDraftRecovery, assistantRetiredOutcomeCompletion } from '../host-runtime/scripts/trelio-assistant-inbox.mjs';
import { createAssistantCoordinator } from '../host-runtime/scripts/trelio-assistant-coordinator.mjs';
import { assistantTaskStorageDirectory, createAssistantDeviceClient, createAssistantHttp, createAssistantOutgoingConversationObserver } from '../host-runtime/scripts/trelio-assistant-transport.mjs';
import { ownedRpc } from './fixtures/assistant-native-rpc.mjs';
import { ASSISTANT_RECONCILE_TASK_TOOLS } from '../host-runtime/scripts/trelio-assistant-hook.mjs';
import { assistantInterruptedAcceptedWorkspace, assistantDeliveryMarker, assistantFreshPrompt, assistantWorkStateContext,
  runAssistantTurn, runAssistantCodexPass } from '../host-runtime/scripts/trelio-assistant-codex.mjs';
import { createAssistantRuntimeHost } from '../host-runtime/scripts/trelio-assistant-entry.mjs';
import { ensurePrivateDirectory, runGit, verifyAssistantReadOnlyPrelude, writePrivateJsonFile } from '../host-runtime/scripts/trelio-workspace.mjs';

const fixture = (t,{database=new DatabaseSync(':memory:'),ownsDatabase=true}={}) => {
  if(ownsDatabase)t.after(()=>database.close());
  let clock=Date.parse('2026-01-01T09:00:00Z'),cursor=0,starts=0,provisions=0,runs=0,acks=0;
  const assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),memberId=randomUUID(),taskId=randomUUID(),bindingId=randomUUID();
  const authority={id:bindingId,taskId,state:'accepted',revision:0};
  const execution={state:'ready',configuration:{modelId:'gpt-6.1-sol',effortLevel:'high',revision:1}};
  const events=[],deliveries=new Map(),notifications=[]; let nativeFailure=false,inventoryFailure=false;
  const businessReceipts=new Map();
  const passes=new Map();let activePass=null;
  const continuation={goalState:'active',cadence:'every_30_minutes',timeZone:'Europe/Moscow'};
  const identity={origin:'https://assistant.test',assistantId,deviceId};
  const client={identity,heartbeat:async()=>({assistantId,deviceId}),
    companies:async()=>{if(inventoryFailure)throw Object.assign(new Error('transport'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});return[{companyId,memberId,execution}];},
    tasks:async()=>({bindings:[{...authority}],nextCursor:null}),task:async()=>({...authority,execution}),
    poll:async(_company,position)=>{
      const start=position===null?0:Number(position); const page=events.slice(start);
      cursor=events.length;return{events:page.map(event=>({...event,bindingId,bindingRevision:authority.revision,taskState:authority.state})),nextCursor:String(cursor),hasMore:false};
    },
    acknowledge:async(_company,values)=>{acks+=values.length;return{acknowledged:values.length};},
    claimTaskHost:async input=>({bindingId:input.bindingId,provisionId:input.provisionId,threadId:null}),
    reportSchedule:async input=>({sequence:input.sequence}),
    beginTaskPass:async input=>{
      if(!passes.has(input.deliveryId)) passes.set(input.deliveryId,{...input,passId:randomUUID(),leaseRevision:0,
        leaseExpiresAt:new Date(clock+1200000).toISOString(),state:'leased',execution:execution.configuration,
        ...(authority.workMode?{workMode:authority.workMode}:{})});
      return passes.get(input.deliveryId);
    },
    readTaskPass:async input=>[...passes.values()].find(pass=>pass.passId===input.passId),
    renewTaskPass:async input=>{
      const pass=[...passes.values()].find(pass=>pass.passId===input.passId);
      assert.equal(pass.leaseRevision,input.expectedLeaseRevision);
      Object.assign(pass,{leaseRevision:pass.leaseRevision+1,leaseExpiresAt:new Date(clock+1200000).toISOString()});return pass;
    },
    readBusinessOutcome:async input=>{
      if(!businessReceipts.has(input.deliveryId)) businessReceipts.set(input.deliveryId,randomUUID());
      if(passes.has(input.deliveryId)) passes.get(input.deliveryId).state='closed';
      return {schemaVersion:1,state:'confirmed',receiptId:businessReceipts.get(input.deliveryId),...input,continuation:{...continuation}};
    },
  };
  const passHost={readActivePass:async()=>activePass,activatePass:async pass=>{
    if(activePass) assert.deepEqual(pass,activePass);activePass=pass;
  },releasePass:async outcome=>{
    assert.equal(outcome.deliveryId,activePass.deliveryId);assert.equal(outcome.threadId,activePass.threadId);activePass=null;
  }};
  const native={ready:async()=>true,readDelivery:async(_thread,deliveryId)=>deliveries.get(deliveryId)??{state:'uncertain'},
    provision:async({deliveryId,execution:choice},options)=>{
      assert.deepEqual(choice,execution.configuration);
      provisions++;options.startInvocation();starts++;const threadId=randomUUID();options.onThreadStarted(threadId);
      const result={state:'completed',threadId,receipt:`codex:${threadId}:${randomUUID()}`};deliveries.set(deliveryId,result);return result;
    },
    run:async({threadId,deliveryId,taskContext,execution:choice},options)=>{
      assert.deepEqual(choice,execution.configuration);
      const {ownerQuestionIds,scheduled,...task}=taskContext; assert.deepEqual(task,{assistantId,companyId,taskId,
        ...(authority.workMode==='discussion'?{workMode:'discussion'}:{})});
      if(ownerQuestionIds) assert.ok(ownerQuestionIds.every(id=>/^[0-9a-f-]{36}$/u.test(id)));
      runs++;options.startInvocation();starts++;
      const result={state:'completed',receipt:`codex:${threadId}:${randomUUID()}`};deliveries.set(deliveryId,result);
      if(nativeFailure)throw Object.assign(new Error('response lost'),{code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});
      return result;
    },
  };
  const options={database,client,native,passHost,workspaceForTask:async()=>process.cwd(),timeZone:'Europe/Moscow',now:()=>clock,notify:value=>notifications.push(value)};
  const coordinator=createAssistantCoordinator(options);
  return {database,coordinator,options,identity,companyId,memberId,taskId,bindingId,authority,execution,events,deliveries,notifications,continuation,passes,
    activePass:()=>activePass,
    counts:()=>({starts,provisions,runs,acks}),advance:ms=>{clock+=ms;},failNative:value=>{nativeFailure=value;},failInventory:value=>{inventoryFailure=value;}};
};

// Check the actual scheduler boundary. Only the server which inserted the
// pass can spare the executor its restart lookup. This hint must not affect
// the native work scope the model receives, or the independent outcome check.
test('a queued assignment runs one task turn with the current begin result',async t=>{
  const f=fixture(t);
  const begin=f.options.client.beginTaskPass, nativeRun=f.options.native.run;
  f.options.client.beginTaskPass=async(...args)=>({...await begin(...args),startState:'created'});
  let count=0;
  f.options.native.run=async(input,options)=>{
    count++;
    assert.equal(options.startState,'created');
    assert.equal(Object.hasOwn(input.taskContext,'startState'),false);
    return nativeRun(input,options);
  };
  f.options.native.recover=()=>assert.fail('fresh work reached the recovery executor');
  f.events.push({id:randomUUID(),revision:'fresh-turn',taskId:f.taskId,wake:true});
  await f.coordinator.pollOnce();
  await f.coordinator.workOnce();
  assert.equal((await f.coordinator.workOnce()).state,'completed');
  assert.equal(count,1);
  assert.equal(f.activePass(),null);
});

test('a released writer preserves old events while the same chat runs ordinary early and scheduled work',async t=>{
  const f=fixture(t);
  f.options.client.heartbeat=async()=>({...f.identity,independentTaskPasses:true});
  await f.coordinator.pollOnce();
  await f.coordinator.workOnce();
  // Prime its normal schedule, then let an unrelated older notice become
  // part of the interrupted scheduled delivery.
  f.events.push({id:randomUUID(),revision:'start',taskId:f.taskId,wake:true});
  await f.coordinator.pollOnce();
  await f.coordinator.workOnce();
  const plan=f.coordinator.status()[0];
  const oldNotice=randomUUID();
  f.events.push({id:oldNotice,revision:'old',taskId:f.taskId,wake:false});
  f.advance(300_000);
  await f.coordinator.pollOnce();
  f.advance(plan.nextRunAt-f.options.now());
  f.failNative(true);
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  const previous=f.activePass(),pass=f.passes.get(previous.deliveryId);
  const {schemaVersion,...scope}=previous;
  const retirement={...scope,schemaVersion,state:'retired',leaseRevision:pass.leaseRevision,receiptId:randomUUID()};
  f.advance(21*60_000);
  Object.assign(pass,{state:'review_required',workMode:'task'});
  const inbox=createAssistantInbox({database:f.database,now:f.options.now});
  const readNotice=()=>f.database.prepare(`SELECT e.processed,de.delivery_id FROM assistant_inbox_events e
    LEFT JOIN assistant_inbox_delivery_events de ON de.event_key=e.event_key WHERE e.event_id=?`).all(oldNotice);
  assert.deepEqual(readNotice().map(row=>({...row})),[{processed:0,delivery_id:previous.deliveryId}]);
  // An expired lease alone cannot run another writer. The coordinator must
  // obtain the native writer and record the confirmed release first.
  assert.equal(await inbox.claimDelivery({scheduledTask:{scope:plan.source,taskId:f.taskId},independentTaskPasses:true,
    authorize:async()=>assert.fail('the old local writer has not been released')}),null);
  const history=inbox.readDelivery(previous.deliveryId);
  const read=f.options.native.readDelivery,begin=f.options.client.beginTaskPass;
  const readOutcome=f.options.client.readBusinessOutcome;
  f.options.client.readBusinessOutcome=async input=>input.deliveryId===previous.deliveryId
    ?{schemaVersion:1,state:'pending'}:readOutcome(input);
  f.options.client.readTaskWriterRetirement=async()=>({state:'eligible'});
  let writerHeld=false,retirements=0;
  f.options.native.withWriter=async(thread,cwd,action,{signal})=>{
    assert.equal(thread,plan.threadId);
    assert.equal(cwd,process.cwd());
    writerHeld=true;
    try{return await action(signal);}finally{writerHeld=false;}
  };
  f.options.client.retireTaskWriter=async({passId,deliveryId})=>{
    assert.equal(writerHeld,true);
    assert.equal(passId,previous.passId);
    assert.equal(deliveryId,previous.deliveryId);
    retirements++;
    pass.state='closed';
    return {state:'retired',receipt:retirement};
  };
  f.options.passHost.releaseRetiredTaskPass=f.options.passHost.releasePass;
  f.options.native.readDelivery=async(thread,id,options)=>{
    assert.notEqual(id,previous.deliveryId,'independent work needs no scan of the old turn');
    return read(thread,id,options);
  };
  const started=[];
  f.options.client.beginTaskPass=async input=>{
    assert.equal(input.threadId,plan.threadId);
    assert.notEqual(input.deliveryId,previous.deliveryId);
    assert.equal(input.retiredAnswer,undefined);
    assert.equal(input.retiredScheduled,undefined);
    assert.equal(input.retiredReconcile,undefined);
    started.push(input.deliveryId);
    return begin(input);
  };
  f.options.native.recover=()=>assert.fail('a new delivery uses the ordinary executor');
  f.failNative(false);
  await f.coordinator.close();
  const restarted=createAssistantCoordinator(f.options);
  try{
    const newNotice=randomUUID();
    f.events.push({id:newNotice,revision:'early',taskId:f.taskId,wake:true});
    await restarted.pollOnce();
    assert.equal((await restarted.workOnce()).state,'completed');
    assert.equal(restarted.status()[0].nextRunAt,plan.nextRunAt);
    assert.equal((await restarted.workOnce()).state,'completed');
    assert.equal(started.length,2);
    assert.equal(restarted.status()[0].lastCycleAt,f.options.now());
    assert.ok(restarted.status()[0].nextRunAt>f.options.now());
    assert.equal(f.activePass(),null);
    assert.equal(retirements,1);
    assert.equal(f.counts().provisions,1);
    assert.deepEqual(inbox.readDelivery(previous.deliveryId),history);
    assert.deepEqual(readNotice().map(row=>({...row})),[{processed:0,delivery_id:previous.deliveryId}]);
    assert.deepEqual(inbox.readRetiredTaskWriter(previous.deliveryId),{receipt:retirement,released:true});
    const events=f.database.prepare('SELECT event_id,processed FROM assistant_inbox_events WHERE event_id IN (?,?)')
      .all(oldNotice,newNotice).map(row=>[row.event_id,row.processed]);
    assert.deepEqual(new Map(events),new Map([[oldNotice,0],[newNotice,1]]));
  }finally{await restarted.close();}
});

// This is journal/coordinator coverage, not the native HTTP system stand. It
// deliberately keeps the positive old send and the cancelled no-send child in
// one real SQLite history, then restarts the coordinator over that SAME file.
for(const mode of ['success','lost_committed','lost_unknown','no_capability','bad_receipt','foreign_ancestor',
  'attempted','wrong_terminal','unchanged_prerequisite'])test(`cancelled reply-only continuation retains the original and its no-replay fences (${mode})`,async t=>{
 const f=fixture(t);await f.coordinator.close();
 const sourceId=randomUUID(),accountId=randomUUID(),ownerId=randomUUID(),threadId=randomUUID();
 const source={id:sourceId,companyId:f.companyId,deviceId:f.identity.deviceId,localAccountId:accountId,
  projectId:null,skillId:'telegram-mtproto',state:'active',revision:0,ownerTaskIntakeAllowed:true};
 f.options.client.tasks=async()=>({bindings:[],nextCursor:null});f.options.client.sourceAccounts=async()=>[source];
 f.options.client.sourceRoutes=async()=>[];
 f.options.client.ownerIdentities=async()=>({bindingRevision:'a'.repeat(64),identities:[{provider:'telegram',bindingId:ownerId,externalUserId:'123'}]});
 f.options.workspaceForIntake=async()=>process.cwd();
 const inbox=createAssistantInbox({database:f.database,now:f.options.now});
 const scope={origin:f.identity.origin,assistantId:f.identity.assistantId,companyId:f.companyId,provider:'telegram',accountId,bindingId:sourceId};
 inbox.register(scope);inbox.observeExternalSourceRevision(scope,0);
 inbox.commitPage(scope,{...inbox.claimPoll(scope),nextCursor:'1',hasMore:false,events:[{id:'message:123:1',revision:'a'.repeat(64),taskId:null,wake:false,
  providerWake:true,ownerIdentityId:ownerId,conversationKey:`telegram-conversation/v1.${'a'.repeat(64)}`}]});
 const original=inbox.ownerIntakes()[0];inbox.prepareOwnerIntake(original.id);inbox.startOwnerIntakeProvision(original.id);
 inbox.bindOwnerIntakeThread(original.id,threadId);inbox.readyOwnerIntake(original.id);
 inbox.rememberIntakePrerequisite(original.id,'a'.repeat(64));inbox.startOwnerIntake(original.id);inbox.confirmIntakeModelRead(original.id);
 const positive=randomUUID();inbox.startOwnerReply(original.id,positive);inbox.confirmOwnerReply(original.id,{receiptId:positive,messageId:77});
 inbox.finishOwnerIntake(original.id,{state:'replied',receiptId:positive});inbox.settleOwnerIntake(original.id);f.advance(1);
 const cancelled=inbox.retryReadonlyOwnerIntake(original.id,{receiptId:positive,terminalTurnId:randomUUID(),
  previousPrerequisiteKey:'a'.repeat(64),prerequisiteKey:'b'.repeat(64),technicalReplyCorrection:true});
 inbox.startReadonlyIntakeBegin(cancelled.id);inbox.startOwnerIntake(cancelled.id);inbox.confirmIntakeModelRead(cancelled.id);
 if(mode==='attempted')inbox.startOwnerReply(cancelled.id,randomUUID());
 const negative=randomUUID();inbox.finishOwnerIntake(cancelled.id,{state:'cancelled',receiptId:negative});inbox.settleOwnerIntake(cancelled.id);
 createAssistantInbox({database:f.database,now:f.options.now});
 const snapshots=f.database.prepare('SELECT * FROM assistant_owner_intakes ORDER BY id').all();
 f.advance(300001);
 const common={schemaVersion:1,companyId:f.companyId,sourceId,sourceRevision:0,eventId:original.original_event_id,threadId,
  taskId:null,readConfirmed:true,ownerPrivateRead:true,execution:f.execution.configuration,
  leaseExpiresAt:new Date(f.options.now()-1).toISOString(),readOnlyRecoveryProtocolVersion:1,readOnlyReplyCorrectionProtocolVersion:1,
  ...(mode==='no_capability'?{}:{readOnlyContinuationProtocolVersion:1})};
 const metadata=JSON.parse(inbox.ownerIntake(cancelled.id).readonly_recovery_json);delete metadata.beginAttempted;
 const outcomes=new Map([[original.id,{...common,id:original.id,state:'replied',receiptId:positive}],
  [cancelled.id,{...common,id:cancelled.id,state:'cancelled',receiptId:negative,readOnlyRecovery:{...metadata,replyOnly:true}}]]);
 if(mode==='bad_receipt')outcomes.get(cancelled.id).receiptId=randomUUID();
 if(mode==='foreign_ancestor')outcomes.get(original.id).eventId=randomUUID();
 let begins=0,starts=0,sends=0,active=null;
 f.options.passHost={readActivePass:async()=>active,activatePass:async value=>{assert.equal(active,null);active=value;},
  releasePass:async value=>{assert.equal(value.id,active.passId);active=null;}};
 f.options.client.readSourceIntake=async input=>{
  const value=outcomes.get(input.intakeId);if(!value)throw Object.assign(new Error('unknown admission'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
  return structuredClone(value);
 };
 f.options.client.beginSourceIntake=async input=>{
  begins++;assert.equal(begins,1,'one durable attempt, including across a coordinator restart');
  assert.equal(JSON.parse(inbox.ownerIntake(input.intakeId).readonly_recovery_json).beginAttempted,true);
  assert.equal(input.eventId,original.original_event_id);assert.equal(input.threadId,threadId);
  assert.equal(input.readOnlyRecovery.readOnlyContinuation,true);assert.equal(input.readOnlyRecovery.technicalReplyCorrection,undefined);
  const value={...common,id:input.intakeId,state:'leased',receiptId:null,readConfirmed:false,ownerPrivateRead:false,
   leaseExpiresAt:new Date(f.options.now()+1800000).toISOString(),readOnlyRecovery:{...input.readOnlyRecovery,replyOnly:true}};
  if(mode!=='lost_unknown')outcomes.set(input.intakeId,value);
  if(mode.startsWith('lost_'))throw Object.assign(new Error('lost begin outcome'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
  return structuredClone(value);
 };
 f.options.native.readPrerequisites=async()=>({fingerprint:(mode==='unchanged_prerequisite'?'b':'c').repeat(64)});
 f.options.native.provision=async()=>assert.fail('a continuation must reuse the permanent owner chat');
 f.options.native.readDelivery=async(thread,marker,options)=>{
  assert.equal(thread,threadId);
  if(marker===cancelled.delivery_id){assert.equal(options.readOnlyContinuation,true);
   return {state:'completed',turnId:randomUUID(),...(mode==='wrong_terminal'?{}:{readOnlyFailure:'company_context_read_cancelled'})};}
  return f.deliveries.get(marker)??{state:'uncertain'};
 };
 f.options.native.run=async(input,options)=>{
  starts++;assert.equal(starts,1);assert.equal(input.threadId,threadId);assert.equal(input.intakeContext.eventId,original.original_event_id);
  assert.equal(options.replyOnlyRecovery,true);assert.notEqual(options.technicalReplyCorrection,true);
  options.startInvocation();inbox.confirmIntakeModelRead(active.passId);
  const receiptId=randomUUID();inbox.startOwnerReply(active.passId,receiptId);sends++;
  inbox.confirmOwnerReply(active.passId,{receiptId,messageId:78});
  Object.assign(outcomes.get(active.passId),{state:'replied',receiptId,readConfirmed:true,ownerPrivateRead:true});
  const result={state:'completed',turnId:randomUUID()};f.deliveries.set(input.deliveryId,result);return result;
 };
 let coordinator=createAssistantCoordinator(f.options);
 try{
  await coordinator.workOnce().catch(error=>assert.match(error.code,/UNAVAILABLE|UNCERTAIN/u));
  await coordinator.close();f.advance(300001);coordinator=createAssistantCoordinator(f.options);
  await coordinator.workOnce().catch(error=>assert.match(error.code,/UNAVAILABLE|UNCERTAIN/u));
  assert.equal(begins,['success','lost_committed','lost_unknown'].includes(mode)?1:0);
  assert.equal(starts,['success','lost_committed'].includes(mode)?1:0);assert.equal(sends,starts);
  const immutable=rows=>rows.map(({next_check_at,...row})=>row);
  assert.deepEqual(immutable(f.database.prepare('SELECT * FROM assistant_owner_intakes WHERE id IN(?,?) ORDER BY id').all(original.id,cancelled.id)),
   immutable(snapshots),'only the existing read-only inspection backoff may advance; no receipt, lease, send fence or event is rewritten');
  assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_deliveries').get().n,0);
  assert.equal(f.database.prepare('SELECT sum(processed)+sum(acked) n FROM assistant_inbox_events').get().n,0);
 }finally{await coordinator.close();}
});

for(const mode of ['success','lost','unknown','changed_boundary','policy_blocked','active_pass'])test(`owner completed bootstrap resumes SAME original through one independent readiness verification (${mode})`,async t=>{
  const f=fixture(t);await f.coordinator.close();
  const sourceId=randomUUID(),accountId=randomUUID(),ownerId=randomUUID(),threadId=randomUUID(),turnId=randomUUID();
  const source={id:sourceId,companyId:f.companyId,deviceId:f.identity.deviceId,localAccountId:accountId,
    projectId:null,skillId:'telegram-mtproto',state:'active',revision:0,ownerTaskIntakeAllowed:true};
  f.options.client.tasks=async()=>({bindings:[],nextCursor:null});
  f.options.client.sourceAccounts=async()=>[source];f.options.client.sourceRoutes=async()=>[];
  f.options.client.ownerIdentities=async()=>({bindingRevision:'a'.repeat(64),identities:[{provider:'telegram',bindingId:ownerId,externalUserId:'123'}]});
  const inbox=createAssistantInbox({database:f.database,now:f.options.now});
  const scope={origin:f.identity.origin,assistantId:f.identity.assistantId,companyId:f.companyId,provider:'telegram',accountId,bindingId:sourceId};
  inbox.register(scope);inbox.observeExternalSourceRevision(scope,0);
  inbox.commitPage(scope,{...inbox.claimPoll(scope),nextCursor:'1',hasMore:false,events:[{id:'message:123:1',revision:'a'.repeat(64),taskId:null,wake:false,
    providerWake:true,ownerIdentityId:ownerId,conversationKey:`telegram-conversation/v1.${'a'.repeat(64)}`}]});
  const original=inbox.ownerIntakes()[0];inbox.prepareOwnerIntake(original.id);inbox.startOwnerIntakeProvision(original.id);inbox.bindOwnerIntakeThread(original.id,threadId);
  let oldReads=0,verifications=0,queueStarts=0,bodies=0,active=mode==='active_pass'?{schemaVersion:1,kind:'source_intake',
    assistantId:f.identity.assistantId,deviceId:f.identity.deviceId,companyId:f.companyId,sourceId,sourceRevision:0,
    passId:original.id,deliveryId:original.delivery_id,eventId:original.original_event_id,threadId}:null,intake=null;
  f.options.passHost={readActivePass:async()=>active,activatePass:async pass=>{assert.equal(active,null);active=pass;},releasePass:async()=>{active=null;}};
  f.options.workspaceForIntake=async()=>process.cwd();
  f.options.client.beginSourceIntake=async input=>{
    assert.equal(queueStarts,1,'business admission follows its positive independent GUI verification');
    intake={schemaVersion:1,id:input.intakeId,companyId:f.companyId,sourceId,sourceRevision:0,eventId:input.eventId,threadId,
      state:'leased',leaseExpiresAt:'2099-01-01T00:00:00.000Z',taskId:null,receiptId:null,execution:f.execution.configuration,readConfirmed:false};return {...intake};};
  f.options.client.readSourceIntake=async()=>({...intake});
  f.options.native.readDelivery=async(thread,marker,options)=>{
    assert.equal(thread,threadId);
    if(marker===original.provision_id){oldReads++;
      return mode==='changed_boundary'&&oldReads>1?{state:'uncertain'}:{state:'prepared',turnId,markerId:marker};}
    return f.deliveries.get(marker)??{state:'uncertain'};
  };
  f.options.native.provision=async(input,options)=>{
    verifications++;assert.equal(input.threadId,threadId);assert.notEqual(input.deliveryId,original.provision_id);assert.equal(active,null);
    await options.beforeInvocation();options.startInvocation();queueStarts++;
    assert.equal(inbox.ownerProvisionReview(original.id).started,true,'durable fence precedes the ONE new verification submission');
    const completed={state:'completed',threadId,receipt:`codex:${threadId}:${randomUUID()}`};
    if(mode!=='unknown')f.deliveries.set(input.deliveryId,completed);
    if(mode==='lost'||mode==='unknown')throw Object.assign(new Error('synthetic lost technical outcome'),{code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});
    return completed;
  };
  f.options.native.run=async(input,options)=>{assert.equal(input.intakeContext.intakeId,original.id);assert.equal(input.threadId,threadId);
    options.startInvocation();bodies++;Object.assign(intake,{state:'ignored',receiptId:randomUUID(),readConfirmed:true});
    const result={state:'completed',receipt:`codex:${threadId}:${randomUUID()}`};f.deliveries.set(input.deliveryId,result);return result;};
  if(mode==='policy_blocked')f.execution.state='policy_blocked';
  let coordinator=createAssistantCoordinator(f.options);try{
    await coordinator.workOnce().catch(error=>assert.match(error.code,/UNCERTAIN|REVIEW|CONFLICT/u));
    await coordinator.close();coordinator=createAssistantCoordinator(f.options);
    await coordinator.workOnce().catch(error=>assert.match(error.code,/UNCERTAIN|REVIEW|CONFLICT/u));
    assert.equal(queueStarts,['changed_boundary','policy_blocked','active_pass'].includes(mode)?0:1);
    assert.equal(bodies,['success','lost'].includes(mode)?1:0);
    assert.ok(verifications<=2);if(mode==='unknown')assert.equal(verifications,1,'unknown verification never requeues across restart');
    const retained=inbox.ownerIntake(original.id);
    assert.equal(retained.provision_id,original.provision_id);assert.equal(retained.delivery_id,original.delivery_id);assert.equal(retained.thread_id,threadId);
    assert.equal(f.database.prepare('SELECT count(*) AS n FROM assistant_owner_intakes').get().n,1);
    assert.equal(f.database.prepare('SELECT count(*) AS n FROM assistant_inbox_deliveries').get().n,0,'no task/pass is fabricated');
    assert.equal(f.database.prepare('SELECT sum(processed)+sum(acked) AS n FROM assistant_inbox_events').get().n,0);
  }finally{await coordinator.close();}
});

test('missing model is blocked before events and retains the original mention through a real SQLite reopen until owner configuration',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-model-dispatch-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const file=path.join(directory,'inbox.sqlite');let database=new DatabaseSync(file),coordinator;
  const f=fixture(t,{database,ownsDatabase:false});coordinator=f.coordinator;
  const chosen={...f.execution.configuration};f.execution.state='unconfigured';f.execution.configuration=null;
  try{
    let diagnostic=await coordinator.dispatchStatus();
    assert.equal(diagnostic.state,'blocked');assert.deepEqual(diagnostic.reasons,['model_selection_required']);
    assert.equal(diagnostic.pendingEvents,0,'an initialized empty inbox still has an explicit model block');
    const original={id:randomUUID(),revision:'original-mention',taskId:f.taskId,wake:true};f.events.push(original);
    await coordinator.pollOnce();assert.equal(await coordinator.workOnce(),null);
    diagnostic=await coordinator.dispatchStatus();
    assert.equal(diagnostic.state,'blocked');assert.equal(diagnostic.pendingEvents,1);assert.equal(diagnostic.unprovisionedTasks,1);
    assert.deepEqual(f.counts(),{starts:0,provisions:0,runs:0,acks:1});
    const saved={...database.prepare('SELECT event_key,event_id,event_revision,processed FROM assistant_inbox_events').get()};
    assert.equal(saved.event_id,original.id);assert.equal(saved.processed,0);
    await coordinator.close();database.close();database=new DatabaseSync(file);
    coordinator=createAssistantCoordinator({...f.options,database});
    assert.equal((await coordinator.dispatchStatus()).pendingEvents,1,'a new coordinator reads the SAME original durable event');
    f.execution.state='ready';f.execution.configuration=chosen;
    assert.equal((await coordinator.dispatchStatus()).state,'queued','ready permits ordinary work; status itself cannot claim it');
    assert.deepEqual(f.counts(),{starts:0,provisions:0,runs:0,acks:1});
    await coordinator.pollOnce();assert.equal((await coordinator.workOnce()).kind,'provision');
    assert.equal((await coordinator.workOnce()).state,'completed');
    const completed={...database.prepare('SELECT event_key,event_id,event_revision,processed FROM assistant_inbox_events').get()};
    assert.deepEqual(completed,{...saved,processed:1});assert.equal(f.events.length,1,'no replacement mention is required');
    f.advance(300000);await coordinator.pollOnce();
    assert.deepEqual(f.counts(),{starts:2,provisions:1,runs:1,acks:1});
    assert.equal((await coordinator.dispatchStatus()).pendingEvents,0);
  }finally{await coordinator.close();database.close();}
});

test('dispatch diagnostics distinguish policy, missing company configuration and unknown inventory without exporting IDs',async t=>{
  const f=fixture(t);
  try{
    f.execution.state='policy_blocked';
    assert.deepEqual((await f.coordinator.dispatchStatus()).reasons,['model_policy_blocked']);
    f.failInventory(true);const unknown=await f.coordinator.dispatchStatus();
    assert.equal(unknown.state,'unknown');assert.equal(unknown.pendingEvents,null);assert.deepEqual(unknown.reasons,['not_checked']);
    f.failInventory(false);f.options.client.companies=async()=>[];
    const empty=await f.coordinator.dispatchStatus();assert.equal(empty.state,'blocked');assert.deepEqual(empty.reasons,['configuration_required']);
    assert.ok(!JSON.stringify(empty).includes(f.companyId));assert.ok(!JSON.stringify(empty).includes(f.taskId));
  }finally{await f.coordinator.close();}
});

test('dispatch never calls a retained native outcome active or turns unknown references/future timers into queued work',async t=>{
  const f=fixture(t);
  try{
    await f.coordinator.pollOnce();assert.equal((await f.coordinator.dispatchStatus()).state,'queued');
    await f.coordinator.workOnce();
    assert.equal((await f.coordinator.dispatchStatus()).state,'idle','a future cycle alone is not currently queued work');
    const source=f.database.prepare('SELECT source_key FROM assistant_inbox_sources').get().source_key;
    f.database.prepare(`INSERT INTO assistant_inbox_events(event_key,source_key,event_id,event_revision,task_id,wake)
      VALUES(?,?,?,?,NULL,0)`).run(randomUUID(),source,randomUUID(),'unknown');
    assert.equal((await f.coordinator.dispatchStatus()).state,'idle','unrouted unknown refs grant no queued task');
    f.events.push({id:randomUUID(),revision:'mention',taskId:f.taskId,wake:true});f.advance(300000);
    await f.coordinator.pollOnce();f.failNative(true);
    await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
    let result=await f.coordinator.dispatchStatus();assert.equal(result.state,'blocked');
    assert.equal(result.uncertainDeliveries,1);assert.deepEqual(result.reasons,['delivery_uncertain']);
    const before={...f.counts()};f.options.client.companies=async()=>[];
    result=await f.coordinator.dispatchStatus();assert.equal(result.state,'blocked');
    assert.equal(result.uncertainDeliveries,1,'removed company inventory cannot erase the global native fence');
    assert.deepEqual(result.reasons,['configuration_required','delivery_uncertain']);assert.deepEqual(f.counts(),before);
  }finally{await f.coordinator.close();}
});

test('the SAME uncertain delivery row retains a closed original claim/preflight/native cause without changing its retry fence',async t=>{
  for(const [stage,code] of [['native_claim','ASSISTANT_SCOPE_REQUIRED'],['native_preflight','ASSISTANT_CODEX_MODEL_UNAVAILABLE'],
    ['native_started','ASSISTANT_CODEX_READ_UNAVAILABLE'],['native_preflight','ASSISTANT_PRIVATE_CANARY_NOT_A_REAL_CODE']]){
    const f=fixture(t);
    if(stage==='native_claim')f.options.client.claimTaskHost=async()=>{throw Object.assign(new Error('PRIVATE RAW CAUSE'),{code});};
    else f.options.native.provision=async(_input,options)=>{
      if(stage==='native_started')options.startInvocation();
      throw Object.assign(new Error('PRIVATE RAW CAUSE'),{code});
    };
    try{
      await f.coordinator.pollOnce();
      await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
      const status=await f.coordinator.dispatchStatus(),failure=status.failure;
      assert.deepEqual(failure,{code:code.endsWith('NOT_A_REAL_CODE')?'ASSISTANT_COORDINATOR_UNAVAILABLE':code,stage});
      const saved=f.database.prepare('SELECT state,native_started,failure_code,failure_stage FROM assistant_inbox_deliveries').get();
      assert.equal(saved.state,'uncertain');assert.equal(saved.native_started,stage==='native_started'?1:0);
      assert.equal(saved.failure_code,failure.code);assert.equal(saved.failure_stage,stage);
      const before={...saved};await f.coordinator.dispatchStatus();
      assert.deepEqual({...f.database.prepare('SELECT state,native_started,failure_code,failure_stage FROM assistant_inbox_deliveries').get()},before);
      assert.ok(!JSON.stringify(status).includes('PRIVATE'));assert.equal(f.counts().starts,0);
    }finally{await f.coordinator.close();}
  }
});

for(const duration of [90_000,30*60_000,45*60_000])test(`new task observer fences preflight by the native lease (${duration})`,async t=>{
  const f=fixture(t),timers=[];
  f.authority.workMode='task';
  const originalSetTimeout=globalThis.setTimeout,begin=f.options.client.beginTaskPass,run=f.options.native.run;
  t.mock.method(globalThis,'setTimeout',(callback,delay,...args)=>{
    const timer=originalSetTimeout(callback,delay,...args);timers.push({callback,delay,timer});return timer;
  });
  f.options.client.beginTaskPass=async input=>{
    const pass=await begin(input);pass.leaseExpiresAt=new Date(f.options.now()+duration).toISOString();return pass;
  };
  f.options.native.run=async(input,options)=>{
    assert.equal(options.followTaskLease,true);
    assert.equal(options.passTimeoutMs,undefined);
    assert.equal(options.signal.aborted,false);
    assert.ok(timers.some(timer=>timer.delay===duration),'preflight must also stop at the current native lease');
    return run(input,options);
  };
  try{
    f.events.push({id:randomUUID(),revision:'native-lease',taskId:f.taskId,wake:true});
    await f.coordinator.pollOnce();assert.equal((await f.coordinator.workOnce()).kind,'provision');
    assert.equal((await f.coordinator.workOnce()).state,'completed');
    assert.equal(f.counts().runs,1);assert.equal(f.activePass(),null);
  }finally{await f.coordinator.close();}
});

for(const mode of ['completed','renewed','foreign','missing_binding','changed_mode','late','unknown'])test(`ordinary task observation follows its exact live lease (${mode})`,async t=>{
  const f=fixture(t),timers=[],watchers=[],originalSetTimeout=globalThis.setTimeout,originalSetInterval=globalThis.setInterval;
  f.authority.workMode='task';
  t.mock.method(globalThis,'setTimeout',(callback,delay,...args)=>{
    const timer=originalSetTimeout(callback,delay,...args);timers.push({callback,delay,timer});return timer;
  });
  t.mock.method(globalThis,'setInterval',(callback,delay,...args)=>{
    const timer=originalSetInterval(callback,delay,...args);watchers.push({callback,delay});return timer;
  });
  // Exercise the real HTTP decoding and device projection on every pass read
  // and write. A mock that returns its in-memory pass directly hides missing
  // binding fields between the native renewal receipt and the watchdog.
  const {beginTaskPass,readTaskPass,renewTaskPass}=f.options.client;
  let renewals=0;
  let originalCutoff;
  const http=createAssistantHttp({origin:f.identity.origin,fetchImpl:async(url,request)=>{
    const input=JSON.parse(request.body),operation=new URL(url).pathname;
    let pass;
    switch(operation){
      case '/api/digital-assistants/runtime/task-pass/begin': pass=await beginTaskPass(input);break;
      case '/api/digital-assistants/runtime/task-pass/read': pass=await readTaskPass(input);break;
      case '/api/digital-assistants/runtime/task-pass/renew':
        renewals++;pass=await renewTaskPass(input);
        // The server may have committed even when its reply arrives after
        // the old cutoff, goes missing, or identifies a different writer.
        if(mode==='late')originalCutoff.callback();
        if(mode==='unknown')throw new Error('synthetic lost response');
        if(mode==='foreign')pass={...pass,threadId:randomUUID()};
        if(mode==='missing_binding')pass={...pass,bindingId:undefined};
        if(mode==='changed_mode')pass={...pass,workMode:'discussion'};
        break;
      default: assert.fail(operation);
    }
    const {passId,bindingId,bindingRevision,deliveryId,threadId,workMode,leaseExpiresAt,leaseRevision,state,execution}=pass;
    return Response.json({passId,bindingId,bindingRevision,deliveryId,threadId,workMode,leaseExpiresAt,leaseRevision,state,execution,businessReady:false});
  }});
  const wire=createAssistantDeviceClient({...f.identity,http,
    store:{get:async()=>({...f.identity,credential:`tda_${'a'.repeat(43)}`,expiresAt:1})}});
  Object.assign(f.options.client,{beginTaskPass:wire.beginTaskPass,readTaskPass:wire.readTaskPass,renewTaskPass:wire.renewTaskPass});
  let nativeStarts=0,observed;
  f.options.native.run=async(input,options)=>{
    nativeStarts++;options.startInvocation();
    const elapsed=15*60_000+30_000,lease=20*60_000;
    originalCutoff=timers.find(timer=>timer.delay===lease);
    assert.ok(originalCutoff);
    const watch=watchers.findLast(watch=>watch.delay===30_000);
    const advanceWithWatchdog=async duration=>{
      for(let remaining=duration;remaining>0;remaining-=watch.delay){
        f.advance(Math.min(remaining,watch.delay));
        watch.callback();
        // Run the actual authorization, inbox heartbeat and native renewal
        // at their regular intervals, using the injected clock for the wait.
        await new Promise(resolve=>setImmediate(resolve));
      }
    };
    await advanceWithWatchdog(elapsed);
    const extended=timers.filter(timer=>timer.delay===lease).at(1);
    observed={followsLease:options.followTaskLease,isExtended:Boolean(extended),afterRenewalAborted:options.signal.aborted};
    if(mode==='renewed'||mode==='completed'){
      await advanceWithWatchdog(lease-elapsed+1);
      observed.afterFirstExpiryAborted=options.signal.aborted;
      observed.leaseTimerCount=timers.filter(timer=>timer.delay===lease).length;
      if(mode==='completed'){
        // Run through a second verified renewal and beyond both former
        // deadlines while the original native invocation still owns the job.
        await advanceWithWatchdog(16*60_000);
        assert.equal(options.signal.aborted,false);
        return {state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};
      }
      extended?.callback();
    }
    observed.finalAborted=options.signal.aborted;
    throw Object.assign(new Error(),{code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});
  };
  try{
    f.events.push({id:randomUUID(),revision:'uncertain-original',taskId:f.taskId,wake:true});
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    if(mode==='completed'){
      assert.equal((await f.coordinator.workOnce()).state,'completed');
      assert.equal(f.activePass(),null);
    }else{
      await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
      assert.equal(f.activePass().taskId,f.taskId);
      assert.equal((await f.coordinator.dispatchStatus()).uncertainDeliveries,1);
      assert.equal((await f.coordinator.workOnce()).state,'blocked');
      assert.equal(f.database.prepare("SELECT count(*) n FROM assistant_inbox_deliveries WHERE state='uncertain' AND native_started=1").get().n,1);
      assert.equal(observed.finalAborted,true);
    }
    // Assertions must live outside the adapter. Its exceptions deliberately
    // become uncertain deliveries, the expected failure for the denied cases.
    assert.equal(nativeStarts,1);
    assert.equal(renewals,mode==='completed'?2:1);
    assert.equal(observed.followsLease,true);
    const shouldExtend=['completed','renewed'].includes(mode);
    assert.equal(observed.isExtended,shouldExtend);
    assert.equal(observed.afterRenewalAborted,!shouldExtend);
    if(shouldExtend){
      assert.equal(observed.afterFirstExpiryAborted,false);
      assert.equal(observed.leaseTimerCount,2,'unchanged observations cannot slide the deadline');
    }
  }finally{await f.coordinator.close();}
});

test('ordinary continuation follows the renewed lease of its one native turn', async t=>{
  const f=fixture(t),originalRun=f.options.native.run,readOutcome=f.options.client.readBusinessOutcome;
  f.authority.workMode='task';
  f.options.native.readPrerequisites=async()=>({fingerprint:'a'.repeat(64)});
  let nativeCompleted=false;
  f.options.client.readBusinessOutcome=async input=>nativeCompleted?readOutcome(input):{schemaVersion:1,state:'pending'};
  f.options.native.run=async(input,options)=>{
    const result=await originalRun(input,options);
    result.turnId=result.receipt.split(':')[2];
    return result;
  };
  f.events.push({id:randomUUID(),revision:'lease-continuation',taskId:f.taskId,wake:true});
  await f.coordinator.pollOnce();
  await f.coordinator.workOnce();
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  const original=f.activePass(),pass=f.passes.get(original.deliveryId),marker=randomUUID();
  f.advance(21*60_000);
  pass.state='review_required';
  f.options.passHost.continuePass=async input=>{
    const resumed=input.continuation==='resume';
    if(resumed)Object.assign(pass,{state:'leased',leaseRevision:input.expectedLeaseRevision+1,
      leaseExpiresAt:new Date(f.options.now()+20*60_000).toISOString()});
    return {schemaVersion:2,state:resumed?'resumed':'approved',reviewId:marker,invocationId:marker,
      terminalTurnId:input.terminalTurnId,expectedLeaseRevision:input.expectedLeaseRevision,questionPath:null,
      resumed:resumed?{leaseRevision:pass.leaseRevision,leaseExpiresAt:pass.leaseExpiresAt}:null,pass:{...pass}};
  };
  const timers=[],cancelled=new Set(),nativeTimeouts=[];
  const {setTimeout:setTimer,clearTimeout:clearTimer,setInterval:setWatcher}=globalThis;
  const timeout=AbortSignal.timeout.bind(AbortSignal);
  let heartbeat;
  t.mock.method(globalThis,'setTimeout',(callback,delay,...args)=>{
    const timer=setTimer(callback,delay,...args);
    timers.push({callback,deadline:f.options.now()+delay,timer});
    return timer;
  });
  t.mock.method(globalThis,'clearTimeout',timer=>{cancelled.add(timer);return clearTimer(timer);});
  t.mock.method(globalThis,'setInterval',(callback,delay,...args)=>{
    if(delay===30_000)heartbeat=callback;
    return setWatcher(callback,delay,...args);
  });
  t.mock.method(AbortSignal,'timeout',ms=>{nativeTimeouts.push(ms);return timeout(ms);});
  const cwd=await fs.realpath(process.cwd());
  const heldTerminal=Promise.withResolvers();
  let starts=0,turnId;
  const native=ownedRpc({threadId:original.threadId,cwd,onInput:text=>{
    starts++;
    assert.ok(text.startsWith(assistantDeliveryMarker(marker)+'\n'));
  }});
  f.options.native.recover=(input,options)=>runAssistantCodexPass(input,{
    ...options,executable:process.execPath,environment:{},readWorkflow:async()=>'Installed task workflow',
    readExecutionAvailability:async()=>true,readHookReadiness:async()=>{},
    readMetadata:async()=>({threadId:original.threadId,cwd}),
    readDelivery:async()=>nativeCompleted
      ?{state:'completed',turnId,receipt:`codex:${original.threadId}:${turnId}`}
      :{state:'uncertain',markerEvidence:'absent'},
    spawnProcess:(...args)=>{
      const child=native(...args);
      const write=child.stdout.write.bind(child.stdout);
      child.stdout.write=(line,...rest)=>{
        const event=JSON.parse(line);
        if(event.method!=='turn/completed')return write(line,...rest);
        turnId=event.params.turn.id;
        heldTerminal.resolve(()=>{nativeCompleted=true;write(line,...rest);});
        return true;
      };
      return child;
    },
  });
  await f.coordinator.close();
  const coordinator=createAssistantCoordinator(f.options);
  try{
    const work=coordinator.workOnce();
    work.catch(()=>{});
    const release=await Promise.race([heldTerminal.promise,work.then(()=>assert.fail('continuation never started'))]);
    // Let the active turn cross both the original twenty-minute lease and the
    // former adapter's thirty-minute cap while the real watchdog renews it.
    for(let tick=0;tick<74;tick++){
      f.advance(30_000);
      for(const entry of timers)if(entry.deadline<=f.options.now()&&!cancelled.has(entry.timer)){
        cancelled.add(entry.timer);
        entry.callback();
      }
      heartbeat();
      await new Promise(resolve=>setImmediate(resolve));
    }
    release();
    assert.equal((await work).state,'completed');
    assert.equal(nativeTimeouts.some(ms=>ms>=20*60_000),false,'the native adapter cannot stop a renewed writer');
    assert.equal(pass.leaseRevision,3,'the original resume and two ordinary renewals share one writer');
    assert.equal(starts,1);
    assert.equal(f.activePass(),null);
    const inbox=createAssistantInbox({database:f.database,now:f.options.now});
    assert.equal(inbox.readDelivery(original.deliveryId).state,'complete');
    assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,1);
  }finally{await coordinator.close();}
});

test('real SQLite coordinator provisions one chat and wakes only on a mention or due cycle', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();
  assert.equal((await f.coordinator.workOnce()).kind,'provision');
  const threadId=f.coordinator.status()[0].threadId;
  assert.equal(await f.coordinator.workOnce(),null);
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:false});f.advance(300000);
  await f.coordinator.pollOnce();assert.equal(await f.coordinator.workOnce(),null);
  assert.equal(f.counts().acks,1);assert.equal(f.counts().runs,0);
  f.events.push({id:randomUUID(),revision:'2',taskId:f.taskId,wake:true});f.advance(300000);
  await f.coordinator.pollOnce();assert.equal((await f.coordinator.workOnce()).state,'completed');
  assert.equal(f.coordinator.status()[0].threadId,threadId);
  assert.equal(f.coordinator.status()[0].lastCycleAt,null);
  f.advance(30*60000);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  assert.ok(f.coordinator.status()[0].lastCycleAt);assert.equal(f.counts().provisions,1);assert.equal(f.counts().runs,2);
  assert.equal(await f.coordinator.workOnce(),null);
});

test('a deferred creation receipt does not block a due established chat in the same company', async t=>{
  const f=fixture(t);
  await f.coordinator.close();
  const sourceId=randomUUID(),accountId=randomUUID(),ownerId=randomUUID(),newTaskId=randomUUID();
  const source={...f.identity,companyId:f.companyId,provider:'telegram',accountId,bindingId:sourceId};
  delete source.deviceId;
  f.options.workspaceForIntake=async()=>process.cwd();
  f.options.client.sourceAccounts=async()=>[{id:sourceId,companyId:f.companyId,deviceId:f.identity.deviceId,
    localAccountId:accountId,projectId:null,skillId:'telegram-mtproto',state:'active',revision:0,ownerTaskIntakeAllowed:true}];
  const normalTask=f.options.client.task;
  let deferredReads=0;
  f.options.client.task=async(companyId,taskId)=>{
    if(taskId===newTaskId){
      deferredReads++;
      throw Object.assign(new Error('fixture'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE',status:503});
    }
    return normalTask(companyId,taskId);
  };
  const coordinator=createAssistantCoordinator(f.options);
  try{
    await coordinator.pollOnce();
    assert.equal((await coordinator.workOnce()).kind,'provision');
    const established=coordinator.status()[0];

    const inbox=createAssistantInbox({database:f.database,now:f.options.now});
    inbox.register(source);
    inbox.observeExternalSourceRevision(source,0);
    const inboxPoll=inbox.claimPoll(source);
    inbox.commitPage(source,{...inboxPoll,nextCursor:'1',hasMore:false,events:[{
      id:'message:123:1',revision:'a'.repeat(64),taskId:null,wake:false,providerWake:true,ownerIdentityId:ownerId,
      conversationKey:`telegram-conversation/v1.${'b'.repeat(64)}`,
    }]});
    const [intake]=inbox.ownerIntakes(),threadId=randomUUID(),receiptId=randomUUID();
    inbox.prepareOwnerIntake(intake.id);
    inbox.startOwnerIntakeProvision(intake.id);
    inbox.bindOwnerIntakeThread(intake.id,threadId);
    inbox.readyOwnerIntake(intake.id);
    inbox.startOwnerIntake(intake.id);
    inbox.finishOwnerIntake(intake.id,{state:'created',receiptId});
    f.options.client.readSourceIntake=async()=>({id:intake.id,threadId,receiptId,state:'created',
      eventId:intake.original_event_id,taskId:newTaskId,route:{id:randomUUID(),bindingId:randomUUID(),bindingRevision:0}});

    f.advance(established.nextRunAt-f.options.now());
    assert.equal((await coordinator.workOnce()).state,'completed');
    assert.equal(coordinator.status()[0].threadId,established.threadId);
    assert.ok(coordinator.status()[0].lastCycleAt);
    assert.deepEqual(f.counts(),{starts:2,provisions:1,runs:1,acks:0});
    assert.equal(deferredReads,1);
    assert.equal(inbox.ownerIntake(intake.id).outcome_receipt,receiptId);
    assert.equal(inbox.ownerIntake(intake.id).settled,0);
    assert.equal(await coordinator.workOnce(),null);
    assert.equal(deferredReads,1);
  }finally{await coordinator.close();}
});

test('a stopped private reply retains its send fence while an independent daily task completes', async t=>{
  const database=new DatabaseSync(':memory:');
  const f=fixture(t,{database,ownsDatabase:false});
  t.after(async()=>{await f.coordinator.close();database.close();});
  Object.assign(f.continuation,{cadence:'daily',dailyLocalTime:'20:00'});
  await f.coordinator.pollOnce();
  assert.equal((await f.coordinator.workOnce()).kind,'provision');
  f.events.push({id:randomUUID(),revision:'daily-cadence',taskId:f.taskId,wake:true});
  f.advance(300001);
  await f.coordinator.pollOnce();
  assert.equal((await f.coordinator.workOnce()).state,'completed');
  const scheduled=f.coordinator.status()[0];
  assert.equal(scheduled.dailyLocalTime,'20:00');

  const inbox=createAssistantInbox({database:f.database,now:f.options.now});
  const telegram={origin:f.identity.origin,assistantId:f.identity.assistantId,companyId:f.companyId,
    provider:'telegram',accountId:randomUUID(),bindingId:randomUUID()};
  inbox.register(telegram);
  inbox.observeExternalSourceRevision(telegram,0);
  inbox.commitPage(telegram,{...inbox.claimPoll(telegram),nextCursor:'1',hasMore:false,events:[{
    id:'message:123:1',revision:'a'.repeat(64),taskId:null,wake:false,providerWake:true,ownerIdentityId:randomUUID(),
    conversationKey:`telegram-conversation/v1.${'b'.repeat(64)}`,
  }]});
  const [intake]=inbox.ownerIntakes();
  inbox.prepareOwnerIntake(intake.id);
  inbox.startOwnerIntakeProvision(intake.id);
  inbox.bindOwnerIntakeThread(intake.id,randomUUID());
  inbox.readyOwnerIntake(intake.id);
  inbox.rememberIntakePrerequisite(intake.id,'a'.repeat(64));
  inbox.startOwnerIntake(intake.id);
  inbox.finishOwnerIntake(intake.id,{state:'cancelled',receiptId:randomUUID()});
  inbox.settleOwnerIntake(intake.id);
  inbox.freezePreparedOwnerReply(intake.id,{terminalTurnId:randomUUID(),previousPrerequisiteKey:'a'.repeat(64),
    prerequisiteKey:'b'.repeat(64)});
  const receiptId=randomUUID();
  inbox.observePreparedOwnerReply(intake.id,{receiptId,leaseExpiresAt:f.options.now()+1_800_000});
  inbox.startPreparedOwnerReply(intake.id,receiptId);
  const original=inbox.preparedOwnerReply(intake.id);

  // The due task owns a different native chat and business receipt. Its
  // completion must neither consume the private reply nor permit a resend.
  f.advance(scheduled.nextRunAt-f.options.now());
  assert.equal((await f.coordinator.workOnce()).state,'completed');
  assert.equal(f.coordinator.status()[0].threadId,scheduled.threadId);
  assert.equal(f.coordinator.status()[0].nextRunAt,scheduled.nextRunAt+86_400_000);
  assert.deepEqual(f.counts(),{starts:3,provisions:1,runs:2,acks:1});
  assert.deepEqual(inbox.preparedOwnerReply(intake.id),original);
  assert.throws(()=>inbox.startPreparedOwnerReply(intake.id,receiptId),/CONFLICT/);
  assert.deepEqual(await f.coordinator.workOnce(),{state:'blocked',kind:'prepared_owner_reply'});
});

test('a mention-only discussion uses the permanent chat without enabling a timer, including across restart',async t=>{
  const f=fixture(t),reports=[],observed=[];
  f.authority.workMode='discussion';f.continuation.goalState='completed';
  f.options.client.reportSchedule=async input=>{reports.push(input);return {sequence:input.sequence};};
  const run=f.options.native.run;
  f.options.native.run=async(input,options)=>{observed.push(input);return run(input,options);};
  f.events.push({id:randomUUID(),revision:'mention-1',taskId:f.taskId,wake:true});
  await f.coordinator.pollOnce();assert.equal((await f.coordinator.workOnce()).kind,'provision');
  const initial=f.coordinator.status()[0],threadId=initial.threadId;
  assert.equal(initial.state,'paused');assert.equal(initial.nextRunAt,null);
  assert.equal((await f.coordinator.workOnce()).state,'completed','first queued mention runs despite the paused timer');
  assert.equal(observed[0].taskContext.workMode,'discussion');assert.equal(f.activePass(),null);
  assert.equal(f.coordinator.status()[0].state,'done');assert.equal(f.coordinator.status()[0].nextRunAt,null);
  await f.coordinator.close();const restarted=createAssistantCoordinator(f.options);
  f.advance(24*60*60000);
  await restarted.pollOnce();assert.equal(await restarted.workOnce(),null,'restart and elapsed time cannot invent discussion work');
  f.events.push({id:randomUUID(),revision:'ordinary-comment',taskId:f.taskId,wake:false});f.advance(300000);
  await restarted.pollOnce();assert.equal(await restarted.workOnce(),null);
  f.events.push({id:randomUUID(),revision:'mention-2',taskId:f.taskId,wake:true});f.advance(300000);
  await restarted.pollOnce();assert.equal((await restarted.workOnce()).state,'completed');
  assert.equal(restarted.status()[0].threadId,threadId);assert.equal(restarted.status()[0].nextRunAt,null);
  assert.deepEqual(f.counts(),{starts:3,provisions:1,runs:2,acks:3});
  assert.ok(reports.length>0);assert.ok(reports.every(report=>report.state!=='active'&&report.nextRunAt===null),
    'no transient active schedule is reported before or after the first reply');
  await restarted.close();
});

test('an ordinary native poll cannot turn an existing paused discussion into a recurring timer',async t=>{
  const f=fixture(t),reports=[];f.authority.workMode='discussion';
  f.options.client.reportSchedule=async report=>{reports.push(report);return {sequence:report.sequence};};
  try{
    await f.coordinator.pollOnce();assert.equal((await f.coordinator.workOnce()).kind,'provision');
    assert.equal(f.coordinator.status()[0].state,'paused');
    f.events.push({id:randomUUID(),revision:'ordinary-before-reply',taskId:f.taskId,wake:false,workMode:'discussion'});
    f.advance(300000);await f.coordinator.pollOnce();
    assert.equal(f.coordinator.status()[0].state,'paused');assert.equal(f.coordinator.status()[0].nextRunAt,null);
    assert.equal(await f.coordinator.workOnce(),null,'ordinary discussion notifications cannot invent periodic work');
    assert.ok(reports.every(report=>report.state!=='active'&&report.nextRunAt===null));
    assert.equal(f.counts().runs,0);
  }finally{await f.coordinator.close();}
});

test('the next wake uses the company owner choice in the same permanent chat', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  const threadId=f.coordinator.status()[0].threadId;
  f.execution.configuration={...f.execution.configuration,effortLevel:'max',revision:2};
  const observed=[];const run=f.options.native.run;
  f.options.native.run=async(input,options)=>{observed.push(input);return run(input,options);};
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);
  await f.coordinator.pollOnce();await f.coordinator.workOnce();
  assert.equal(observed.length,1);assert.equal(observed[0].threadId,threadId);
  assert.deepEqual(observed[0].execution,f.execution.configuration);
  assert.equal(f.counts().provisions,1);
});

test('a company policy block preserves its queued mention while another company provisions and works', async t=>{
  const f=fixture(t), companyB=randomUUID(),memberB=randomUUID(),taskB=randomUUID(),bindingB=randomUUID();
  const second={id:bindingB,taskId:taskB,state:'accepted',revision:0};
  const executionB={state:'ready',configuration:{...f.execution.configuration}};
  const eventsB=[];
  f.options.client.companies=async()=>[{companyId:f.companyId,memberId:f.memberId},{companyId:companyB,memberId:memberB}];
  f.options.client.tasks=async companyId=>({bindings:[companyId===companyB?second:f.authority],nextCursor:null});
  f.options.client.task=async companyId=>({...(companyId===companyB?second:f.authority),
    execution:companyId===companyB?executionB:f.execution});
  f.options.client.poll=async(companyId,position)=>{
    const events=companyId===companyB?eventsB:f.events, authority=companyId===companyB?second:f.authority;
    return {events:events.slice(Number(position??0)).map(event=>({...event,bindingId:authority.id,bindingRevision:0,taskState:'accepted'})),
      nextCursor:String(events.length),hasMore:false};
  };
  f.execution.state='policy_blocked';
  await f.coordinator.pollOnce();assert.equal((await f.coordinator.workOnce()).kind,'provision');
  assert.equal(f.coordinator.status().length,1);assert.equal(f.coordinator.status()[0].companyId,companyB);
  assert.equal(f.counts().provisions,1);
  f.execution.state='ready';await f.coordinator.workOnce();
  assert.equal(f.counts().provisions,2);
  f.execution.state='policy_blocked';
  // Commit A first so its oldest queued mention really is the head candidate.
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);await f.coordinator.pollOnce();
  eventsB.push({id:randomUUID(),revision:'1',taskId:taskB,wake:true});f.advance(300000);await f.coordinator.pollOnce();
  let runs=0;
  f.options.native.run=async(input,options)=>{
    assert.equal(input.taskContext.companyId,companyB);assert.equal(input.taskContext.taskId,taskB);
    assert.deepEqual(input.execution,executionB.configuration);runs++;options.startInvocation();
    const result={state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};f.deliveries.set(input.deliveryId,result);return result;
  };
  assert.equal((await f.coordinator.workOnce()).state,'completed');assert.equal(runs,1);
  const events=f.database.prepare('select task_id,processed from assistant_inbox_events').all();
  assert.equal(events.find(row=>row.task_id===f.taskId).processed,0);
  assert.equal(events.find(row=>row.task_id===taskB).processed,1);
  assert.equal(f.coordinator.status().find(row=>row.companyId===f.companyId).lastCompletedAt,null);
  const unchanged=f.coordinator.status().find(row=>row.companyId===f.companyId).nextRunAt;
  f.advance(30*60000);
  assert.equal((await f.coordinator.workOnce()).state,'completed');assert.equal(runs,2);
  assert.equal(f.coordinator.status().find(row=>row.companyId===f.companyId).nextRunAt,unchanged);
  assert.ok(f.coordinator.status().find(row=>row.companyId===companyB).lastCycleAt);
});

test('a completed native turn cannot acknowledge work without an exact durable business outcome', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);await f.coordinator.pollOnce();
  const confirmed=f.options.client.readBusinessOutcome;
  f.options.client.readBusinessOutcome=async input=>({...await confirmed(input),companyId:randomUUID()});
  await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
  assert.equal(f.counts().runs,1);
  assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,0);
  await assert.rejects(f.coordinator.workOnce(),/BUSINESS_OUTCOME_REQUIRED/);
  assert.equal(f.counts().runs,1,'reconciliation does not replay a completed native invocation');
  f.options.client.readBusinessOutcome=confirmed;
  assert.equal(await f.coordinator.workOnce(),null);
  assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,1);
  const receipt=f.database.prepare("SELECT external_receipt FROM assistant_inbox_deliveries WHERE kind<>'provision'").get().external_receipt;
  assert.match(receipt,/^assistant:[0-9a-f-]{36}:codex:/u);
});

test('missing business adapter blocks native work instead of silently accepting a native receipt', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);await f.coordinator.pollOnce();
  delete f.options.client.readBusinessOutcome;
  await assert.rejects(f.coordinator.workOnce(),/SETUP_REQUIRED/);
  assert.equal(f.counts().runs,0);
  assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,0);
});

test('accepted continuation changes the recurring cadence and a completed goal stays stopped through rediscovery', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  const thread=f.coordinator.status()[0].threadId;
  f.continuation.cadence='daily';f.continuation.goalState='waiting_external';
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);
  await f.coordinator.pollOnce();await f.coordinator.workOnce();
  let plan=f.coordinator.status()[0];assert.equal(plan.cadence,'daily');
  assert.equal(plan.nextRunAt-plan.lastCompletedAt,86400000);
  f.continuation.goalState='completed';
  f.events.push({id:randomUUID(),revision:'2',taskId:f.taskId,wake:true});f.advance(300000);
  await f.coordinator.pollOnce();await f.coordinator.workOnce();
  assert.equal(f.coordinator.status()[0].state,'done');assert.equal(f.coordinator.status()[0].nextRunAt,null);
  f.advance(40*86400000);await f.coordinator.pollOnce();assert.equal(await f.coordinator.workOnce(),null);
  assert.equal(f.coordinator.status()[0].state,'done','accepted task inventory alone cannot revive a completed personal goal');
  f.continuation.goalState='active';
  f.events.push({id:randomUUID(),revision:'3',taskId:f.taskId,wake:true});f.advance(300000);
  await f.coordinator.pollOnce();await f.coordinator.workOnce();
  plan=f.coordinator.status()[0];assert.equal(plan.state,'active');assert.equal(plan.threadId,thread);assert.equal(f.counts().provisions,1);
});

test('crash after SQLite completion releases only the same backend receipt without native history', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  const release=f.options.passHost.releasePass;let crash=true;
  f.options.passHost.releasePass=async receipt=>{if(crash){crash=false;throw new Error('synthetic journal release lost');}return release(receipt);};
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);await f.coordinator.pollOnce();
  await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
  assert.equal(f.database.prepare('select processed from assistant_inbox_events').get().processed,1);
  assert.ok(f.activePass());assert.equal(f.counts().runs,1);
  await f.coordinator.close();
  const readOutcome=f.options.client.readBusinessOutcome;
  let replaceReceipt=true;
  f.options.client.readBusinessOutcome=async input=>{
    const outcome=await readOutcome(input);
    return replaceReceipt?{...outcome,receiptId:randomUUID()}:outcome;
  };
  f.options.native.readDelivery=async()=>assert.fail('the durable completion already contains the native receipt');
  const next=createAssistantCoordinator(f.options);
  try{
    const saved=f.activePass(),schedule=next.status();
    await assert.rejects(next.workOnce(),{code:'ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED'});
    assert.deepEqual(f.activePass(),saved);
    replaceReceipt=false;
    assert.equal(await next.workOnce(),null);
    assert.equal(f.activePass(),null);
    assert.equal(f.counts().runs,1);
    assert.deepEqual(next.status(),schedule,'release does not apply the completed delivery twice');
  }finally{await next.close();}
});

test('lost server pass-claim response repeats only that exact claim before the durable native-start boundary', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  const begin=f.options.client.beginTaskPass;let lost=true;
  f.options.client.beginTaskPass=async input=>{const result=await begin(input);if(lost){lost=false;throw new Error('synthetic lost response');}return result;};
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);await f.coordinator.pollOnce();
  await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
  assert.equal(f.counts().runs,0);assert.equal(f.passes.size,1);
  const passId=[...f.passes.values()][0].passId;
  assert.equal(await f.coordinator.workOnce(),null);
  assert.equal(f.counts().runs,1);assert.equal(f.passes.size,1);assert.equal([...f.passes.values()][0].passId,passId);
});

test('a SQLite failure rolls back accepted continuation and inbox processing together; recovery does not rerun Codex', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  f.continuation.cadence='weekly';
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);await f.coordinator.pollOnce();
  const before=f.coordinator.status()[0];
  f.database.exec("CREATE TRIGGER synthetic_completion_failure BEFORE UPDATE OF processed ON assistant_inbox_events WHEN NEW.processed=1 BEGIN SELECT RAISE(ABORT,'synthetic crash'); END");
  await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
  assert.deepEqual(f.coordinator.status()[0],before);
  assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,0);assert.ok(f.activePass());
  f.database.exec('DROP TRIGGER synthetic_completion_failure');
  assert.equal(await f.coordinator.workOnce(),null);
  assert.equal(f.counts().runs,1);assert.equal(f.coordinator.status()[0].cadence,'weekly');assert.equal(f.activePass(),null);
});

test('a task completed by its own pass can reconcile the original receipt but cannot launch another pass', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  const run=f.options.native.run;
  f.options.native.run=async(...args)=>{const result=await run(...args);f.authority.state='done';f.authority.revision++;return result;};
  f.continuation.goalState='completed';
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);await f.coordinator.pollOnce();
  assert.equal((await f.coordinator.workOnce()).state,'completed');assert.equal(f.activePass(),null);
  assert.equal(f.coordinator.status()[0].state,'done');assert.equal(f.counts().runs,1);
  f.advance(86400000);await f.coordinator.pollOnce();assert.equal(await f.coordinator.workOnce(),null);
});

test('long native work renews the same backend pass by CAS while retaining the protected hook identity', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();await f.coordinator.close();
  const begin=f.options.client.beginTaskPass;
  f.options.client.beginTaskPass=async input=>{
    const pass=await begin(input);pass.leaseExpiresAt=new Date(Date.parse(pass.leaseExpiresAt)-1140000).toISOString();return pass;
  };
  const run=f.options.native.run;
  f.options.native.run=async(input,options)=>{
    const active=f.activePass();assert.equal(active.deliveryId,input.deliveryId);assert.equal(active.threadId,input.threadId);
    const result=await run(input,options);
    await new Promise(resolve=>setTimeout(resolve,280));return result;
  };
  const next=createAssistantCoordinator({...f.options,watchIntervalMs:100});
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);await next.pollOnce();
  assert.equal((await next.workOnce()).state,'completed');
  assert.equal([...f.passes.values()][0].leaseRevision,1);assert.equal(f.counts().runs,1);assert.equal(f.activePass(),null);
  await next.close();
});

test('revocation after the native turn ends still prevents business acknowledgement', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);await f.coordinator.pollOnce();
  const run=f.options.native.run;
  f.options.native.run=async(...args)=>{const result=await run(...args);f.authority.state='paused';f.authority.revision++;return result;};
  await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
  assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,0);
  await assert.rejects(f.coordinator.workOnce(),/TASK_STOPPED/);
  assert.equal(f.counts().runs,1);
});

test('a pending owner decision prevents provisioning, delivery and read acknowledgement', async t=>{
  const f=fixture(t);f.authority.state='waiting_owner';
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});
  await f.coordinator.pollOnce();assert.equal(await f.coordinator.workOnce(),null);
  assert.deepEqual(f.counts(),{starts:0,provisions:0,runs:0,acks:0});
  f.authority.state='accepted';f.authority.revision++;f.advance(300000);
  await f.coordinator.pollOnce();await f.coordinator.workOnce();await f.coordinator.workOnce();
  assert.equal(f.counts().runs,1);assert.equal(f.counts().provisions,1);
});

test('a lost native response is reconciled in the same chat after host restart, never replayed', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);await f.coordinator.pollOnce();
  f.failNative(true);await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
  assert.equal(f.counts().runs,1);const original=f.coordinator.status()[0].threadId;
  f.coordinator.close();const restarted=createAssistantCoordinator(f.options);
  await restarted.pollOnce();assert.equal(await restarted.workOnce(),null);
  assert.equal(f.counts().runs,1);assert.equal(restarted.status()[0].threadId,original);
  assert.equal(f.database.prepare("SELECT count(*) AS n FROM assistant_inbox_events WHERE processed=1").get().n,1);
});


for(const failure of ['none','closed_receipt_mismatch','key_removal_response_lost'])
test(`retired writer preserves the original task and admits an independent overdue task after restart (${failure})`,async t=>{
  const f=fixture(t),second={id:randomUUID(),taskId:randomUUID(),state:'accepted',revision:0};
  f.options.client.tasks=async()=>({bindings:[f.authority,second],nextCursor:null});
  f.options.client.task=async(companyId,taskId)=>{
    assert.equal(companyId,f.companyId);
    const binding=taskId===f.taskId?f.authority:second;
    assert.equal(binding.taskId,taskId);
    return {...binding,execution:f.execution};
  };
  await f.coordinator.pollOnce();
  await f.coordinator.workOnce();f.advance(60_000);await f.coordinator.workOnce();
  const plans=f.coordinator.status().sort((a,b)=>a.nextRunAt-b.nextRunAt);
  assert.equal(plans.length,2);
  f.advance(2*60*60_000);
  const starts=[],readDelivery=f.options.native.readDelivery,readOutcome=f.options.client.readBusinessOutcome,readPass=f.options.client.readTaskPass;
  f.options.native.run=async(input,options)=>{
    starts.push(input.taskContext.taskId);
    options.startInvocation();
    if(starts.length===1)throw new Error('the provider response may have been lost');
    assert.equal(input.taskContext.taskId,plans[1].taskId);
    const result={state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};
    f.deliveries.set(input.deliveryId,result);
    return result;
  };
  f.options.client.readBusinessOutcome=async input=>{
    if(input.taskId===plans[0].taskId)return {schemaVersion:1,state:'pending'};
    return readOutcome(input);
  };
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  f.options.native.readDelivery=async(thread,id,options)=>{
    assert.notEqual(thread,plans[0].threadId,'a positively retired task never reads or starts the old native history');
    return readDelivery(thread,id,options);
  };
  const pass=f.activePass(),identity={...pass};delete identity.schemaVersion;
  const old=f.passes.get(pass.deliveryId);
  assert.equal(pass.taskId,plans[0].taskId);
  f.advance(21*60_000);
  const current=await readPass({passId:pass.passId});
  Object.assign(current,{state:'closed',workMode:'task'});
  assert.equal(current,old);
  const receipt={...identity,schemaVersion:1,state:'retired',leaseRevision:old.leaseRevision,receiptId:randomUUID()};
  let inbox=createAssistantInbox({database:f.database,now:f.options.now});
  assert.throws(()=>inbox.recordRetiredTaskWriter(pass,{...receipt,deliveryId:randomUUID()}),/CONFLICT/);
  assert.throws(()=>inbox.recordRetiredTaskWriter(pass,{...receipt,body:'private'}),/INVALID_INPUT/);
  assert.equal(f.database.prepare('SELECT version FROM assistant_inbox_meta').get().version,31);
  assert.equal(inbox.recordRetiredTaskWriter(pass,receipt).released,false);
  assert.equal(f.database.prepare('SELECT version FROM assistant_inbox_meta').get().version,32);
  const beforeRelease = await f.coordinator.dispatchStatus();
  assert.equal(beforeRelease.uncertainDeliveries,1);
  assert.ok(beforeRelease.reasons.includes('delivery_uncertain'));
  assert.throws(()=>inbox.preparePassContinuation(pass.deliveryId,{passId:pass.passId,expectedLeaseRevision:0,
    terminalTurnId:randomUUID(),terminalMarkerId:pass.deliveryId}),/STALE_DELIVERY/);
  assert.throws(()=>inbox.releaseRetiredTaskWriter(pass.deliveryId,{...receipt,receiptId:randomUUID()}),/CONFLICT/);
  assert.equal(await inbox.claimDelivery({scheduledTask:{scope:plans[1].source,taskId:plans[1].taskId},
    authorize:async()=>assert.fail('recording alone cannot free the writer')}),null);
  const original=f.database.prepare('SELECT * FROM assistant_inbox_deliveries WHERE delivery_id=?').get(pass.deliveryId);
  const release=f.options.passHost.releasePass;let lost=failure==='key_removal_response_lost',changed=failure==='closed_receipt_mismatch';
  f.options.passHost.releaseRetiredTaskPass=async value=>{
    assert.deepEqual(value,receipt);
    await release(value);
    if(lost){lost=false;throw Object.assign(new Error('process interrupted after key removal'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});}
  };
  f.options.client.readTaskPass=async input=>{
    const value=await readPass(input);
    return changed&&input.passId===pass.passId?{...value,leaseRevision:value.leaseRevision+1}:value;
  };
  await f.coordinator.close();
  let healthRecoveries=0;
  f.options.onBusinessConfirmed=async()=>{healthRecoveries++;};
  let restarted=createAssistantCoordinator(f.options);
  try{
    if(lost||changed){
      await assert.rejects(restarted.workOnce(),{code:failure==='key_removal_response_lost'
        ?'ASSISTANT_TRANSPORT_UNAVAILABLE':'ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED'});
      assert.deepEqual(starts,[plans[0].taskId]);
      assert.equal(inbox.readRetiredTaskWriter(pass.deliveryId).released,false);
      assert.equal((await restarted.dispatchStatus()).uncertainDeliveries,1);
      assert.equal(healthRecoveries,0);
      assert.deepEqual(await restarted.maintainPluginAtIdleBoundary(
        () => assert.fail('an unconfirmed release cannot grant maintenance')), {state:'deferred'});
      changed=false;
      await restarted.close();restarted=createAssistantCoordinator(f.options);
    }
    await restarted.workOnce();
    assert.deepEqual(starts,plans.map(plan=>plan.taskId));
    assert.equal(f.activePass(),null);
    inbox=createAssistantInbox({database:f.database,now:f.options.now});
    assert.deepEqual(inbox.readRetiredTaskWriter(pass.deliveryId),{receipt,released:true});
    const afterRelease = await restarted.dispatchStatus();
    assert.equal(afterRelease.uncertainDeliveries,0);
    assert.equal(afterRelease.failure,null);
    assert.ok(!afterRelease.reasons.includes('delivery_uncertain'));
    assert.equal(healthRecoveries,1,'real completion of the independent task can now clear the device incident');
    // The verified release frees the same device slot for code maintenance
    // and independent work. Maintenance must leave the interrupted job intact.
    const maintenance = await restarted.maintainPluginAtIdleBoundary(async guard => {
      await guard();
      assert.equal(await restarted.workOnce(), null);
      return {state:'current'};
    });
    assert.deepEqual(maintenance, {state:'current'});
    assert.deepEqual(f.database.prepare('SELECT * FROM assistant_inbox_deliveries WHERE delivery_id=?').get(pass.deliveryId),original);
    assert.equal(restarted.status().find(plan=>plan.taskId===pass.taskId).nextRunAt,plans[0].nextRunAt);
    assert.ok(restarted.status().find(plan=>plan.taskId===plans[1].taskId).lastCompletedAt>0);
    assert.equal(await inbox.claimDelivery({scheduledTask:{scope:plans[0].source,taskId:pass.taskId},authorize:async()=>false}),null);
    assert.throws(()=>inbox.completeDelivery(pass.deliveryId,'forged'),/STALE_DELIVERY/);
    assert.equal(await restarted.workOnce(),null);
    if(failure!=='none')return;

    const run={workspaceId:randomUUID(),runId:randomUUID(),draftHead:'a'.repeat(40)};
    f.options.client.readTaskRecoveryContext=async input=>{
      assert.deepEqual(input.writerRetirement,receipt);
      return {draftEvidence:{intermediateDraft:run}};
    };
    f.options.native.readWriterReleased=async threadId=>threadId===pass.threadId;
    let inspections=0;
    f.options.native.run=async(input,options)=>{
      inspections++;
      assert.equal(input.threadId,pass.threadId);
      assert.equal(input.deliveryId,receipt.receiptId);
      assert.deepEqual(options.retiredPass.run,run);
      assert.deepEqual(f.activePass().retiredPass,options.retiredPass);
      await options.beforeInvocation(options.signal);
      options.startInvocation({threadId:input.threadId,deliveryId:input.deliveryId});
      // A lost completion response spends only the inspection marker.
      throw new Error('native response lost');
    };
    await assert.rejects(restarted.workOnce());
    assert.equal(f.activePass(),null);
    await restarted.close();
    restarted=createAssistantCoordinator(f.options);
    assert.equal(await restarted.workOnce(),null);
    assert.equal(inspections,1);
    assert.equal(f.database.prepare('SELECT version FROM assistant_inbox_meta').get().version,33);
    assert.deepEqual(f.database.prepare('SELECT * FROM assistant_inbox_deliveries WHERE delivery_id=?').get(pass.deliveryId),original);
    assert.equal(restarted.status().find(plan=>plan.taskId===pass.taskId).nextRunAt,plans[0].nextRunAt);
  }finally{await restarted.close();}
});

for(const mode of ['completed','lost_committed','unknown_write','lost_unknown','repair','repair_lost','repair_wrong_arguments'])
test(`retired accepted task can settle only its existing scheduled receipt (${mode})`,async t=>{
  const repairing=mode.startsWith('repair');
  const f=fixture(t);f.authority.workMode='task';
  const ordinaryRun=f.options.native.run,ordinaryOutcome=f.options.client.readBusinessOutcome;
  f.options.client.readBusinessOutcome=async()=>({schemaVersion:1,state:'pending'});
  await f.coordinator.pollOnce();
  await f.coordinator.workOnce();
  const plan=f.coordinator.status()[0];
  f.advance(plan.nextRunAt-f.options.now());
  f.failNative(true);
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  const pass=f.activePass(),live=f.passes.get(pass.deliveryId);
  f.advance(21*60_000);
  live.state='closed';
  const receipt={...pass,receiptId:randomUUID(),state:'retired',leaseRevision:live.leaseRevision};
  const inbox=createAssistantInbox({database:f.database,now:f.options.now});
  inbox.recordRetiredTaskWriter(pass,receipt);
  inbox.releaseRetiredTaskWriter(pass.deliveryId,receipt);
  await f.options.passHost.releasePass(receipt);
  f.options.passHost.releaseRetiredTaskPass=f.options.passHost.releasePass;
  let outcome,starts=0,recoveryClears=0,reads=0;
  const evidence={workspaceId:randomUUID(),runId:randomUUID(),acceptedHead:'a'.repeat(40),nativeControlReceipts:[]};
  const originalTurn=randomUUID();
  const selected={goalState:'active',schedule:{priorReceiptId:randomUUID(),cadence:'every_30_minutes',timeZone:'Europe/Moscow',dailyLocalTime:null}};
  const failedMarker=repairing?randomUUID():undefined;
  const failureTurn=randomUUID();
  if(failedMarker)inbox.startRetiredTaskOutcome(pass.deliveryId,receipt.receiptId,failedMarker);
  f.options.onBusinessConfirmed=async()=>{recoveryClears++;};
  f.options.client.readBusinessOutcome=async()=>outcome??{schemaVersion:1,state:'pending'};
  f.options.client.readTaskRetiredOutcomeEvidence=async (original,witness)=>{
    reads++;assert.deepEqual(original,receipt);assert.deepEqual(witness,evidence);return selected;
  };
  f.options.native.readWriterReleased=async thread=>{
    assert.equal(thread,pass.threadId);return true;
  };
  f.options.native.readDelivery=async (thread,marker,options)=>{
    assert.equal(thread,pass.threadId);assert.equal(marker,pass.deliveryId);
    assert.equal(options.retiredAcceptedOutcome.retirementReceiptId,receipt.receiptId);
    if(mode==='unknown_write')return {state:'uncertain'};
    if(repairing)assert.equal(options.retiredAcceptedOutcome.failedConfirmationMarker,failedMarker);
    const refusal=repairing?{turnId:failureTurn,arguments:assistantRetiredOutcomeCompletion(evidence,
      selected.schedule,selected.goalState,receipt.receiptId)}:null;
    if(mode==='repair_wrong_arguments')refusal.arguments.cadence='daily';
    return {state:'retired_outcome_observed',turnId:originalTurn,evidence,...(refusal?{refusal}:{})};
  };
  f.options.native.run=async(input,options)=>{
    starts++;
    assert.equal(input.threadId,pass.threadId);assert.notEqual(input.deliveryId,pass.deliveryId);
    assert.notEqual(input.deliveryId,receipt.receiptId);assert.deepEqual(options.retiredPass.outcome,evidence);
    assert.equal(options.retiredOutcome.originalTurnId,originalTurn);
    assert.equal(inbox.readRetiredTaskWriter(pass.deliveryId).outcomeMarker,failedMarker);
    if(repairing)assert.equal(options.retiredOutcome.refusal.turnId,failureTurn);
    await options.beforeInvocation(options.signal);
    options.startInvocation(input);
    const record=inbox.readRetiredTaskWriter(pass.deliveryId);
    assert.equal(record.outcomeMarker,failedMarker??input.deliveryId);
    assert.equal(record.outcomeRepairMarker,repairing?input.deliveryId:undefined);
    if(!['lost_unknown','repair_lost'].includes(mode)){
      const {assistantId,deviceId,companyId,taskId,bindingId,bindingRevision,deliveryId,threadId}=pass;
      outcome={schemaVersion:1,state:'confirmed',receiptId:randomUUID(),assistantId,deviceId,companyId,taskId,bindingId,bindingRevision,deliveryId,threadId,
        continuation:{goalState:'active',cadence:'every_30_minutes',timeZone:'Europe/Moscow'}};
    }
    if(mode.startsWith('lost_')||mode==='repair_lost')
      throw Object.assign(new Error(),{code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});
    return {state:'completed'};
  };
  await f.coordinator.close();
  let restarted=createAssistantCoordinator(f.options);
  try{
    if(mode.startsWith('lost_')||mode==='repair_lost'){
      await assert.rejects(restarted.workOnce(),{code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});
      await restarted.close();
      restarted=createAssistantCoordinator(f.options);
    }
    if(mode!=='completed')await restarted.workOnce();
    else assert.equal((await restarted.workOnce()).state,'completed');
    const settled=['completed','lost_committed','repair'].includes(mode);
    assert.equal(starts,['unknown_write','repair_wrong_arguments'].includes(mode)?0:1);
    assert.equal(reads,mode==='unknown_write'?0:mode==='repair_wrong_arguments'?1:2);
    assert.equal(recoveryClears,settled?1:0);
    assert.equal(inbox.readDelivery(pass.deliveryId).state,settled?'complete':'uncertain');
    assert.deepEqual(inbox.retiredTaskIds(),settled?[]:[pass.taskId]);
    assert.equal(inbox.readRetiredTaskWriter(pass.deliveryId).receipt.receiptId,receipt.receiptId);
    assert.equal(f.database.prepare('SELECT version FROM assistant_inbox_meta').get().version,
      mode==='unknown_write'?32:repairing&&mode!=='repair_wrong_arguments'?35:34);
    const actual=restarted.status()[0];
    assert.equal(f.activePass(),null);
    if(settled){
      assert.ok(actual.nextRunAt>f.options.now());
      f.options.native.run=ordinaryRun;
      f.options.client.readBusinessOutcome=ordinaryOutcome;
      f.failNative(false);
      f.advance(actual.nextRunAt-f.options.now());
      assert.equal((await restarted.workOnce()).state,'completed',
        'the next ordinary slot uses a fresh delivery and the same task chat');
      assert.equal(inbox.readDelivery(pass.deliveryId).state,'complete');
      assert.equal(f.counts().runs,2);
    }else assert.equal(actual.nextRunAt,plan.nextRunAt);
  }finally{await restarted.close();}
});

for(const [committed,terminal,early=false] of [[true,'uncertain'],[false,'uncertain'],[true,'failed'],[true,'failed',true]])
test(`retirement lost its HTTP reply and only the original device receipt can release it (committed=${committed}, terminal=${terminal}, early=${early})`,async t=>{
  const f=fixture(t);f.authority.workMode='task';
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-writer-retirement-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const second={id:randomUUID(),taskId:randomUUID(),state:'accepted',revision:0,workMode:'task'};
  f.options.client.tasks=async()=>({bindings:[f.authority,second],nextCursor:null});
  f.options.client.task=async(_company,taskId)=>({...(taskId===f.taskId?f.authority:second),execution:f.execution});
  const readOutcome=f.options.client.readBusinessOutcome;
  f.options.client.readBusinessOutcome=input=>input.taskId===f.taskId?{schemaVersion:1,state:'pending'}:readOutcome(input);
  await f.coordinator.pollOnce();await f.coordinator.workOnce();await f.coordinator.workOnce();
  // Both schedules exist before the failing delivery is even created. An
  // event selects the first task; the second must run on its actual due slot.
  const plans=f.coordinator.status(),originalPlan=plans.find(row=>row.taskId===f.taskId),secondPlan=plans.find(row=>row.taskId===second.taskId);
  f.advance(Math.max(originalPlan.nextRunAt,secondPlan.nextRunAt)-f.options.now()+300_000);
  const starts=[],errorTurn=randomUUID();
  f.options.native.run=async({taskContext,threadId},options)=>{
    starts.push(taskContext.taskId);options.startInvocation();
    if(taskContext.taskId===f.taskId){
      if(terminal==='uncertain')throw new Error('lost native response');
      return {state:'failed',turnId:errorTurn,receipt:`codex-failed:${threadId}:${errorTurn}`};
    }
    assert.equal(taskContext.taskId,second.taskId);assert.equal(threadId,secondPlan.threadId);
    return {state:'completed',receipt:`codex:${threadId}:${randomUUID()}`};
  };
  f.events.push({id:randomUUID(),revision:'writer-retire',taskId:f.taskId,wake:true});
  await f.coordinator.pollOnce();
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  assert.deepEqual(starts,[f.taskId]);
  const saved=f.activePass(),pass=f.passes.get(saved.deliveryId);
  if(early)pass.canReleaseStoppedWriter=true;
  else { f.advance(21*60_000);pass.state='review_required'; }
  const terminalResult=terminal==='failed'?{state:terminal,turnId:errorTurn,receipt:`codex-failed:${saved.threadId}:${errorTurn}`}:{state:terminal};
  let observedTurn=terminalResult;
  f.options.native.readDelivery=async()=>observedTurn;
  const inbox=createAssistantInbox({database:f.database,now:f.options.now});
  let retained,receipt,attempts=0,reads=0,writer=false,setupLocked=false;
  f.options.native.withWriter=async(thread,cwd,action,{signal,stoppedContinuation})=>{
    assert.equal(thread,saved.threadId);
    if(early)assert.deepEqual(stoppedContinuation,{deliveryId:saved.deliveryId,turnId:errorTurn,status:'failed'});
    assert.equal(cwd,path.join(assistantTaskStorageDirectory(directory,{...f.identity,companyId:f.companyId,taskId:f.taskId}),'chat'));
    writer=true;
    try{return await action(signal);}finally{writer=false;}
  };
  f.options.client.readTaskWriterRetirement=async input=>{
    reads++;
    if(retained)assert.deepEqual(input,retained);
    else {
      assert.equal(writer,true);
      retained=structuredClone(input);
    }
    return receipt?{state:'retired',receipt}:{state:'eligible'};
  };
  f.options.client.retireTaskWriter=async input=>{
    assert.ok(writer&&setupLocked);assert.equal(++attempts,1);
    assert.deepEqual(input,early?{...retained,releaseStopped:true}:retained);
    const journaled=inbox.readTaskWriterRetirementAttempt(saved.deliveryId);
    assert.deepEqual(journaled,{passId:saved.passId,leaseRevision:pass.leaseRevision,clientRequestId:input.clientRequestId});
    if(committed){
      pass.state='closed';
      receipt={...saved,state:'retired',leaseRevision:pass.leaseRevision,receiptId:randomUUID()};
    }
    throw Object.assign(new Error('lost reply'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
  };
  const release=f.options.passHost.releasePass;
  f.options.passHost.releaseRetiredTaskPass=async value=>{
    assert.deepEqual(value,receipt);assert.ok(setupLocked&&!writer);return release(value);
  };
  await f.coordinator.close();
  const openHost=()=>createAssistantRuntimeHost({context:async action=>action(f.options.client,{
    ...f.options.passHost,readIdentity:async()=>f.identity,readActivation:async()=>null,withSetupLock:async action=>{
      assert.equal(setupLocked,false);
      setupLocked=true;
      try{return await action();}finally{setupLocked=false;}
    },
  }),dependencies:{directory,ensureDirectory:async()=>{},now:f.options.now,timeZone:'UTC',native:f.options.native,
    openDatabase:async()=>({database:f.database,close:async()=>{}}),
    readStatus:async()=>({structuredContent:{schemaVersion:1,assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,
      authorizedByUserId:f.memberId,businessReady:true,availableCapabilities:['task_context','task_mutations','task_pass_outcome',
        'workspace_execution','owner_decisions','background_service']}}),
  }});
  let host=await openHost();
  if(early){
    // A disconnected observer or a receipt for another turn does not prove
    // this writer stopped, even on a server supporting voluntary release.
    for(const observed of [{state:'uncertain',turnId:errorTurn},
      {...terminalResult,receipt:`codex-failed:${saved.threadId}:${randomUUID()}`}]){
      observedTurn=observed;
      assert.equal((await host.coordinator.workOnce()).state,'blocked');
      assert.equal(inbox.readTaskWriterRetirementAttempt(saved.deliveryId),null);
      assert.equal(reads,0);
    }
    observedTurn=terminalResult;
  }
  await assert.rejects(host.coordinator.workOnce(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
  assert.equal(attempts,1);assert.equal(reads,1);assert.deepEqual(f.activePass(),saved);
  const before=f.counts();
  f.options.native.readDelivery=async()=>assert.fail('an attempted retirement only reads its exact HTTP receipt');
  await host.close();host=await openHost();
  try{
    await host.coordinator.workOnce();await host.coordinator.workOnce();
    assert.equal(attempts,1);
    assert.equal(f.activePass()===null,committed);
    assert.equal(inbox.readRetiredTaskWriter(saved.deliveryId)?.released??false,committed);
    assert.equal(inbox.readDelivery(saved.deliveryId).state,'uncertain');
    assert.deepEqual(starts,committed?[f.taskId,second.taskId]:[f.taskId]);
    const after=host.coordinator.status();
    assert.equal(after.find(row=>row.taskId===f.taskId).nextRunAt,originalPlan.nextRunAt);
    assert.equal(after.find(row=>row.taskId===f.taskId).lastCompletedAt,originalPlan.lastCompletedAt);
    const independent=after.find(row=>row.taskId===second.taskId);
    assert.equal(independent.lastCompletedAt>0,committed);
    assert.equal(independent.nextRunAt>f.options.now(),committed);
    assert.deepEqual(f.counts(),before);
    assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,0);
  }finally{await host.close();}
});


for(const failure of ['backend response','local key release','completion tool response'])test(`two overdue cycles recover after lost ${failure} on their original cadence`,async t=>{
  const f=fixture(t);
  const second={id:randomUUID(),taskId:randomUUID(),state:'accepted',revision:0};
  f.options.client.tasks=async()=>({bindings:[f.authority,second],nextCursor:null});
  f.options.client.task=async(companyId,taskId)=>{
    assert.equal(companyId,f.companyId);
    const binding=taskId===f.taskId?f.authority:second;
    assert.equal(taskId,binding.taskId);
    return {...binding,execution:f.execution};
  };
  await f.coordinator.pollOnce();
  await f.coordinator.workOnce();
  f.advance(60_000);
  await f.coordinator.workOnce();
  const plans=f.coordinator.status().sort((left,right)=>left.nextRunAt-right.nextRunAt);
  assert.equal(plans.length,2);
  const interval=30*60_000;
  f.advance(3*interval+1234);

  // Model and source adapters are synthetic, but these receipts outlive the
  // first worker. The receiver independently deduplicates each original pass.
  const attempts=[],accepted=new Map();
  const backendOutcome=f.options.client.readBusinessOutcome;
  const release=f.options.passHost.releasePass,readDelivery=f.options.native.readDelivery;
  let releaseInterrupted=false,writerAvailable=false,writerChecks=0,changeReceiptAfterProbe=false,loseSettledKeyRelease=false;
  f.options.client.readBusinessOutcome=async input=>{
    assert.equal(accepted.get(input.deliveryId)?.taskId,input.taskId);
    const receipt=await backendOutcome(input);
    return changeReceiptAfterProbe&&writerChecks===2?{...receipt,receiptId:randomUUID()}:receipt;
  };
  f.options.native.run=async(input,options)=>{
    const plan=plans.find(plan=>plan.taskId===input.taskContext.taskId);
    assert.equal(input.threadId,plan.threadId);
    assert.equal(input.taskContext.scheduled,true);
    assert.ok(!accepted.has(input.deliveryId));
    options.startInvocation();
    attempts.push(input.taskContext.taskId);
    accepted.set(input.deliveryId,{taskId:plan.taskId});
    if(attempts.length===1&&failure==='completion tool response'){
      // The backend has committed. Codex can no longer supply the first turn
      // or even its UUID, but it can still verify the exact thread's writer.
      throw Error('tool response lost after commit');
    }
    const result={state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};
    f.deliveries.set(input.deliveryId,result);
    if(attempts.length===1&&failure==='backend response')throw Error('response lost after acceptance');
    return result;
  };
  if(failure==='completion tool response'){
    f.options.native.readDelivery=async(threadId,deliveryId,options)=>{
      assert.notEqual(deliveryId,accepted.keys().next().value,'settlement must work without opening the old history');
      return readDelivery(threadId,deliveryId,options);
    };
    f.options.native.readWriterReleased=async(threadId,cwd)=>{
      assert.equal(threadId,plans[0].threadId);
      assert.equal(cwd,process.cwd());
      assert.equal(accepted.get(f.activePass().deliveryId)?.taskId,plans[0].taskId);
      writerChecks++;
      if(!writerAvailable)throw Object.assign(Error(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
      return true;
    };
    f.options.passHost.releasePass=async outcome=>{
      if(loseSettledKeyRelease)throw Object.assign(Error(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
      return release(outcome);
    };
  }
  if(failure==='local key release'){
    f.options.passHost.releasePass=async outcome=>{
      if(!releaseInterrupted){
        releaseInterrupted=true;
        throw Error('process lost after local commit');
      }
      return release(outcome);
    };
    f.options.native.readDelivery=async(threadId,deliveryId,options)=>{
      // The first task's durable completion must be enough for the second one
      // to run, even when the original conversation can no longer be read.
      if(releaseInterrupted&&deliveryId===accepted.keys().next().value)
        assert.fail('the first task must not read completed chat history again');
      return readDelivery(threadId,deliveryId,options);
    };
  }
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  assert.equal(f.activePass().taskId,plans[0].taskId);
  await f.coordinator.close();

  let restarted=createAssistantCoordinator(f.options);
  try{
    if(failure==='completion tool response'){
      await assert.rejects(restarted.workOnce(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
      assert.deepEqual(attempts,[plans[0].taskId]);
      assert.equal(f.activePass().taskId,plans[0].taskId);
      writerAvailable=true;
      changeReceiptAfterProbe=true;
      await assert.rejects(restarted.workOnce(),{code:'ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED'});
      assert.deepEqual(attempts,[plans[0].taskId]);
      assert.equal(f.activePass().taskId,plans[0].taskId);
      changeReceiptAfterProbe=false;
      assert.equal(await restarted.updateRuntimeAtBoundary(async()=>{
        assert.deepEqual(attempts,[plans[0].taskId]);
        assert.equal(f.activePass().taskId,plans[0].taskId,'code maintenance cannot settle the pass');
      }),true);
      loseSettledKeyRelease=true;
      await assert.rejects(restarted.workOnce(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
      const {deliveryId,threadId}=f.activePass();
      assert.equal(writerChecks,4);
      assert.equal(f.database.prepare('SELECT state FROM assistant_inbox_deliveries WHERE delivery_id=?').get(deliveryId).state,'complete');
      const receipt=f.database.prepare('SELECT external_receipt FROM assistant_inbox_deliveries WHERE delivery_id=?').get(deliveryId).external_receipt;
      assert.ok(receipt.endsWith(`codex-writer-released:${threadId}:${deliveryId}`));
      await restarted.close();
      loseSettledKeyRelease=false;
      restarted=createAssistantCoordinator(f.options);
    }
    await restarted.workOnce();
    if(failure==='completion tool response')assert.equal(writerChecks,4);
    assert.deepEqual(attempts,plans.map(plan=>plan.taskId));
    assert.equal(f.activePass(),null);
    assert.equal(accepted.size,2);
    for(const before of plans){
      const after=restarted.status().find(plan=>plan.taskId===before.taskId);
      assert.equal(after.threadId,before.threadId);
      assert.ok(after.nextRunAt>f.options.now()&&after.nextRunAt<=f.options.now()+interval);
      assert.equal((after.nextRunAt-before.nextRunAt)%interval,0,'keep the original schedule anchor');
    }
    assert.equal(await restarted.workOnce(),null);
    assert.equal(attempts.length,2,'missed intervals do not create repeated passes');
  }finally{await restarted.close();}
});

test('an unknown native provision blocks duplicate chats even when the ID response was lost', async t=>{
  const f=fixture(t);f.options.native.provision=async(_input,options)=>{options.startInvocation();throw new Error('lost first ID');};
  await f.coordinator.pollOnce();await assert.rejects(f.coordinator.workOnce(),/DELIVERY_UNCERTAIN/);
  assert.equal((await f.coordinator.workOnce()).state,'blocked');
  assert.equal(f.coordinator.status().length,0);
  assert.ok(f.notifications.some(value=>value.code==='ASSISTANT_COORDINATOR_PROVISION_REVIEW_REQUIRED'));
});

test('concurrent coordinator instances cannot both start; failed inventory is not a company removal', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  const second=createAssistantCoordinator(f.options);await assert.rejects(second.pollOnce(),/COORDINATOR_BUSY/);
  f.failInventory(true);f.advance(300000);await assert.rejects(f.coordinator.pollOnce(),/TRANSPORT_UNAVAILABLE/);
  assert.equal(f.coordinator.status()[0].state,'active');
  assert.equal(f.database.prepare('SELECT state FROM assistant_inbox_sources').get().state,'active');
  f.failInventory(false);f.authority.state='done';f.authority.revision++;
  await f.coordinator.pollOnce();assert.equal(f.coordinator.status()[0].state,'done');
  f.advance(40*24*3600000);assert.equal(await f.coordinator.workOnce(),null);
});

test('live revocation before native invocation stops the task without consuming its event', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);await f.coordinator.pollOnce();
  f.authority.state='revoked';f.authority.revision++;
  await assert.rejects(f.coordinator.workOnce(),/ACCESS_DENIED/);
  assert.equal(f.counts().runs,0);assert.equal(f.coordinator.status()[0].state,'revoked');
  assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,0);
});

test('an ambiguous server host claim resumes the same durable provision before the native-start boundary', async t=>{
  const f=fixture(t);const attempts=[];
  f.options.client.claimTaskHost=async input=>{
    attempts.push(input.provisionId);
    if(attempts.length===1) throw new Error('claim response lost');
    return{bindingId:input.bindingId,provisionId:input.provisionId,threadId:null};
  };
  await f.coordinator.pollOnce();await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
  assert.equal(f.counts().provisions,0);
  const row=f.database.prepare('SELECT native_started,state FROM assistant_inbox_deliveries').get();
  assert.equal(row.native_started,0);assert.equal(row.state,'uncertain');
  await f.coordinator.close();const restarted=createAssistantCoordinator(f.options);
  await restarted.pollOnce();await restarted.workOnce();
  assert.equal(attempts.length,2);assert.equal(attempts[0],attempts[1]);assert.equal(f.counts().provisions,1);
  assert.equal(restarted.status().length,1);
});

for(const mode of ['recovered','committed_reply_lost','register_then_crash','start_lost','history_present','claim_registered','hard_failure'])
  test(`unmaterialized task provision preserves its original start and admits only one technical recovery (${mode})`,async t=>{
    const f=fixture(t),oldThread=randomUUID(),newThread=randomUUID(),turnId=randomUUID();
    const claims=[],witnesses=[],attempts=[];
    let registered=null,receipt=null;
    f.options.client.task=async()=>({...f.authority,execution:f.execution,hostState:claims.length?'this_device':'unclaimed'});
    f.options.client.claimTaskHost=async input=>{
      claims.push(input.provisionId);return {bindingId:input.bindingId,provisionId:input.provisionId,threadId:registered};
    };
    f.options.native.readDelivery=async(thread,marker,options)=>{
      if(thread===oldThread){
        assert.equal(marker,claims[0]);assert.equal(options.provision,true);
        throw Object.assign(Error(),{code:mode==='hard_failure'?'ASSISTANT_CODEX_READ_TIMEOUT':'ASSISTANT_CODEX_READ_UNAVAILABLE'});
      }
      assert.equal(thread,newThread);assert.equal(marker,attempts[1]);assert.equal(options.taskProvisionRecovery,true);
      return receipt??{state:'uncertain'};
    };
    f.options.native.readUnmaterializedTaskProvision=async thread=>{
      witnesses.push(thread);assert.equal(thread,oldThread);return mode!=='history_present';
    };
    f.options.native.provision=async(input,options)=>{
      attempts.push(input.deliveryId);
      if(attempts.length===1){
        options.startInvocation();options.onThreadStarted(oldThread);
        throw Object.assign(Error(),{code:'ASSISTANT_CODEX_EXECUTION_POLICY_UNAVAILABLE'});
      }
      assert.equal(options.taskProvisionRecovery,true);assert.equal(input.threadId,undefined);
      assert.notEqual(input.deliveryId,attempts[0]);await options.beforeInvocation();options.startInvocation();
      if(mode==='start_lost')throw Error('native start outcome unknown');
      options.onThreadStarted(newThread);
      receipt={state:'completed',threadId:newThread,turnId,receipt:`codex:${newThread}:${turnId}`};
      if(mode==='committed_reply_lost')throw Error('terminal response lost');
      return receipt;
    };
    await f.coordinator.pollOnce();await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
    const before=f.database.prepare('SELECT * FROM assistant_inbox_deliveries').get();
    if(mode==='claim_registered')registered=randomUUID();
    if(mode==='register_then_crash'){
      // Stop after local registration but before the delivery's SQLite commit.
      // The next worker adopts the SAME accepted READY, never starts again.
      f.database.exec(`CREATE TRIGGER deny_completion BEFORE UPDATE ON assistant_inbox_deliveries
        WHEN NEW.state='complete' BEGIN SELECT RAISE(ABORT,'fixture crash'); END;`);
    }
    if(mode==='hard_failure')await assert.rejects(f.coordinator.workOnce(),/READ_TIMEOUT/);
    else if(['start_lost','committed_reply_lost','register_then_crash'].includes(mode))await assert.rejects(f.coordinator.workOnce());
    else await f.coordinator.workOnce();
    if(mode==='register_then_crash'){
      assert.equal(f.coordinator.status()[0].threadId,newThread);
      f.database.exec('DROP TRIGGER deny_completion');
      registered=newThread;
    }
    await f.coordinator.close();
    const restarted=createAssistantCoordinator(f.options);
    if(mode==='hard_failure')await assert.rejects(restarted.workOnce(),/READ_TIMEOUT/);
    else await restarted.workOnce();
    const after=f.database.prepare('SELECT * FROM assistant_inbox_deliveries WHERE delivery_id=?').get(before.delivery_id);
    assert.equal(after.native_thread_id,oldThread);assert.equal(after.native_started,1);
    assert.equal(after.failure_code,before.failure_code);
    const finished=['recovered','committed_reply_lost','register_then_crash'].includes(mode);
    assert.equal(after.state,finished?'complete':'uncertain');
    assert.equal(attempts.length,['recovered','committed_reply_lost','register_then_crash','start_lost'].includes(mode)?2:1);
    assert.ok(claims.every(id=>id===before.delivery_id));
    assert.ok(witnesses.every(id=>id===oldThread));
    assert.equal(restarted.status()[0]?.threadId,finished?newThread:undefined);
    assert.equal(f.passes.size,0);
    await restarted.close();
  });

test('another valid device host blocks native business work even with an accepted task binding', async t=>{
  const f=fixture(t);await f.coordinator.pollOnce();await f.coordinator.workOnce();
  f.options.client.task=async()=>({...f.authority,hostState:'other_device'});
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300000);await f.coordinator.pollOnce();
  await assert.rejects(f.coordinator.workOnce(),/HOST_REVIEW_REQUIRED/);assert.equal(f.counts().runs,0);
});


test('owner answer refs wake the existing chat and survive a lost pre-launch claim without copying answer text', async t => {
  const f=fixture(t); await f.coordinator.pollOnce(); await f.coordinator.workOnce();
  const threadId=f.coordinator.status()[0].threadId, questionId=randomUUID(), contexts=[];
  const run=f.options.native.run;
  f.options.native.run=async(input,options)=>{contexts.push(input.taskContext);return run(input,options);};
  const begin=f.options.client.beginTaskPass; let claims=0;
  f.options.client.beginTaskPass=async input=>{const result=await begin(input);if(++claims===1)throw new Error('lost');return result;};
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true,ownerQuestionId:questionId});
  f.advance(300000);await f.coordinator.pollOnce();
  await assert.rejects(f.coordinator.workOnce(),/DELIVERY_UNCERTAIN/);
  f.advance(90001); // The departed host retains its short lease until expiry.
  const restarted=createAssistantCoordinator(f.options);await restarted.workOnce();
  assert.equal(contexts.length,1);assert.deepEqual(contexts[0].ownerQuestionIds,[questionId]);
  assert.equal(restarted.status()[0].threadId,threadId);assert.equal(f.counts().provisions,1);
  f.advance(300000);await restarted.pollOnce();assert.equal(await restarted.workOnce(),null);
  assert.equal(f.counts().runs,1);
});

test('Trelio inventory and notification ACK do not revoke or poll external provider rows',async t=>{
  const f=fixture(t),inbox=createAssistantInbox({database:f.database});
  const external=[];
  for(const provider of ['telegram','email','max']){
    const scope={origin:f.identity.origin,assistantId:f.identity.assistantId,companyId:f.companyId,
      provider,accountId:randomUUID(),bindingId:randomUUID()};
    inbox.register(scope);external.push(scope);
  }
  // Any accidental call with an external cursor is a real test failure, not a
  // permissive mock that returns an empty notification page for every provider.
  const poll=f.options.client.poll;let polls=0;
  f.options.client.poll=async(...args)=>{polls++;assert.equal(args[1],null);return poll(...args);};
  await f.coordinator.pollOnce();
  assert.equal(polls,1);assert.equal(f.counts().acks,0);
  for(const source of external){
    const status=inbox.status(source);assert.equal(status.state,'active');assert.equal(status.cursorRevision,0);
    assert.equal(status.nextPollAt,0,'independent poller retains its own clock');
  }
  // Removing this company from Trelio inventory revokes only its Trelio source.
  f.options.client.companies=async()=>[];f.advance(300000);await f.coordinator.pollOnce();
  for(const source of external)assert.equal(inbox.status(source).state,'active');
});

// The real coordinator and SQLite are used here. Provider I/O is the same
// trusted injected boundary as the native notification client above; synthetic
// private text is a canary that must never become queue data or a task wake.
const externalFixture=async (t,{sourceHealth=null,acknowledgeSource=null}={})=>{
  const f=fixture(t);await f.coordinator.close();
  const row={id:randomUUID(),companyId:f.companyId,deviceId:f.identity.deviceId,localAccountId:randomUUID(),projectId:null,
    skillId:'telegram-mtproto',state:'active',revision:0,executionVerified:false};
  let rows=[row],inventoryFailure=false,read=async source=>({schemaVersion:1,baselineOnly:source.cursor===null,
    events:[],nextCursor:'baseline',hasMore:false,channelsToSync:[],unresolvedDeletionIds:[],
    ...(source.skillId==='email-imap-smtp'&&source.initialUnread?
      source.cursor===null?{initialUnreadCursor:'email-initial-seed'}:{initialUnreadBackfill:true}:{})}),reads=0;
  f.options.client.sourceAccounts=async companyId=>{
    assert.equal(companyId,f.companyId);
    if(inventoryFailure)throw Object.assign(new Error('PRIVATE_SOURCE_ERROR'),{code:'ASSISTANT_SOURCE_UNAVAILABLE'});
    return structuredClone(rows);
  };
  const options={...f.options,sourceHealth,acknowledgeSource,readSourceMonitor:async(source,signal)=>{
    reads++;const page=await read(source,signal);
    // Synthetic signed-reader boundary: old test cases describe private
    // incoming messages unless they explicitly choose another native signal.
    return {...page,events:page.events.map(event=>({kind:'new',outgoing:false,attention:'direct',
      attention:event.outgoing===true?'none':'direct',...event}))};
  }};
  let coordinator=createAssistantCoordinator(options);
  const inbox=createAssistantInbox({database:f.database,now:f.options.now});
  const scope=()=>({origin:f.identity.origin,assistantId:f.identity.assistantId,companyId:f.companyId,
    provider:row.skillId==='email-imap-smtp'?'email':row.skillId==='max-web'?'max':'telegram',accountId:row.localAccountId,bindingId:row.id});
  return {...f,row,inbox,scope,get coordinator(){return coordinator;},read:value=>{read=value;},rows:value=>{rows=value;},
    failSources:value=>{inventoryFailure=value;},reads:()=>reads,position:()=>f.database.prepare('SELECT scope_json,cursor FROM assistant_inbox_sources').all().find(value=>JSON.parse(value.scope_json).bindingId===row.id)?.cursor,restart:async()=>{await coordinator.close();coordinator=createAssistantCoordinator(options);}};
};

for(const skillId of ['telegram-mtproto','max-web'])test(`${skillId} attention gates model intake before queueing, across restart`,async t=>{
  const f=await externalFixture(t);f.row.skillId=skillId;
  if(skillId==='max-web')f.row.maxChatUrl='https://web.max.ru/123';
  const key=`${skillId==='max-web'?'max':'telegram'}-conversation/v1.${'e'.repeat(64)}`;
  f.options.client.sourceRoutes=async()=>[];
  f.options.client.beginSourceIntake=async()=>assert.fail('polling never starts the model');
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();f.advance(300000);
    const events=['none','direct','mention','reply','none'].map((attention,index)=>({id:`message:123:${index+1}`,
      revision:String(index+1).repeat(64),kind:'new',outgoing:false,attention,conversationKey:key,text:'PRIVATE_GROUP_BODY'}));
    f.read(async()=>({events,nextCursor:'attention-page',hasMore:false}));await f.coordinator.pollOnce();
    assert.equal(f.position(),'attention-page');
    assert.deepEqual(f.database.prepare('SELECT event_id FROM assistant_inbox_events ORDER BY rowid').all().map(row=>row.event_id),
      ['message:123:2','message:123:3','message:123:4']);
    assert.deepEqual(f.database.prepare('SELECT automatic_ack FROM assistant_inbox_events ORDER BY rowid').all().map(row=>row.automatic_ack),[1,0,0],
      'handled group requests never grant a range read receipt over skipped discussion');
    const intake=f.inbox.ownerIntake(f.inbox.ownerIntakes()[0].id);assert.equal(intake.eventIds.length,3,'all addressed originals share the existing bounded batch');
    assert.equal(f.counts().runs,0);assert.equal(f.counts().acks,0);
    await f.restart();f.advance(300000);await f.coordinator.pollOnce();
    assert.equal(f.inbox.ownerIntakes().length,1);assert.equal(f.inbox.ownerIntake(f.inbox.ownerIntakes()[0].id).eventIds.length,3);
    // A busy group cannot fill the pending journal while advancing its
    // scanner checkpoint. Its history remains available to scheduled work.
    f.advance(300000);f.read(async()=>({events:Array.from({length:100},(_,index)=>({...events[0],
      id:`message:123:${index+100}`,revision:'a'.repeat(64)})),nextCursor:'ordinary-page',hasMore:false,
      ...(skillId==='telegram-mtproto'?{unresolvedDeletionIds:['999']}: {})}));
    await f.coordinator.pollOnce();assert.equal(f.position(),'ordinary-page');
    assert.equal(f.database.prepare('SELECT count(*) AS n FROM assistant_inbox_events').get().n,3);
    assert.equal(f.counts().runs,0);assert.equal(f.counts().acks,0);
    f.advance(300000);f.read(async()=>({events:[{...events[0],attention:undefined}],nextCursor:'missing-capability',hasMore:false}));
    await f.coordinator.pollOnce();assert.equal(f.position(),'ordinary-page','legacy metadata cannot consume an incoming page');
    assert.ok(f.notifications.some(value=>value.code==='ASSISTANT_SOURCE_ATTENTION_REQUIRED'));
  }finally{await f.coordinator.close();}
});

test('email sends every new INBOX original to the existing batch without an attention heuristic',async t=>{
  const f=await externalFixture(t);f.row.skillId='email-imap-smtp';
  f.options.client.sourceRoutes=async()=>[];f.options.client.beginSourceIntake=async()=>assert.fail('poll cannot run a model');
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();f.advance(300000);
    const key='email-conversation/v1.'+'e'.repeat(64);
    f.read(async()=>({events:[1,2,3].map(uid=>({id:`uid:17:${uid}`,revision:String(uid).repeat(64),conversationKey:key})),
      nextCursor:'all-inbox',hasMore:false}));
    await f.coordinator.pollOnce();assert.equal(f.position(),'all-inbox');
    assert.equal(f.inbox.ownerIntake(f.inbox.ownerIntakes()[0].id).eventIds.length,3);assert.equal(f.counts().runs,0);assert.equal(f.counts().acks,0);
  }finally{await f.coordinator.close();}
});

test('scheduled review flag comes from the durable delivery and survives recovery without an incoming wake',async t=>{
  const f=fixture(t),contexts=[],run=f.options.native.run;
  f.options.native.run=async(input,options)=>{contexts.push(input.taskContext);return run(input,options);};
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    f.advance(1800000);await f.coordinator.workOnce();
    assert.equal(contexts.length,1);assert.equal(contexts[0].scheduled,true);
    const row=f.database.prepare("SELECT delivery_id FROM assistant_inbox_deliveries WHERE scheduled=1").get();
    assert.equal(createAssistantInbox({database:f.database,now:f.options.now}).readDelivery(row.delivery_id).scheduled,true);
  }finally{await f.coordinator.close();}
});

test('local connection remains outside the real SQLite inbox until native owner selection',async t=>{
  const f=await externalFixture(t);f.row.state='available';
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    assert.equal(f.reads(),0);assert.equal(f.counts().runs,0);assert.equal(f.counts().acks,0);
    assert.ok(f.inbox.listSources().every(row=>row.scope.provider==='trelio'),'setup creates no external cursor/queue');
    await f.restart();f.advance(300000);await f.coordinator.pollOnce();assert.equal(f.reads(),0);
    f.row.state='active';f.row.revision++;f.advance(300000);await f.coordinator.pollOnce();
    assert.equal(f.reads(),1);assert.equal(f.position(),'baseline');
  }finally{await f.coordinator.close();}
});

test('native source refs poll every five minutes into durable unrouted SQLite refs without model starts or read ACKs',async t=>{
  const f=await externalFixture(t);
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    assert.equal(f.position(),'baseline');assert.equal(f.reads(),1);
    f.read(async source=>{assert.equal(source.cursor,'baseline');return {schemaVersion:1,baselineOnly:false,
      events:[{id:'message:123:5',revision:'a'.repeat(64),text:'PRIVATE_MESSAGE',senderUserId:'123',taskId:f.taskId,wake:true}],
      nextCursor:'next',hasMore:false,channelsToSync:[],unresolvedDeletionIds:[]};});
    await f.coordinator.pollOnce();assert.equal(f.reads(),1,'30-second coordinator ticks do not repeat a five-minute source read');
    f.advance(300000);await f.coordinator.pollOnce();
    const stored=f.database.prepare('SELECT event_id,event_revision,task_id,wake,processed,acked FROM assistant_inbox_events').all();
    assert.deepEqual(stored.map(row=>({...row})),[{event_id:'message:123:5',event_revision:'a'.repeat(64),task_id:null,wake:0,processed:0,acked:0}]);
    assert.equal(f.position(),'next');assert.equal(await f.coordinator.workOnce(),null);
    assert.equal(f.counts().runs,0);assert.equal(f.counts().acks,0);
    await f.restart();f.advance(300000);f.read(async source=>{assert.equal(source.cursor,'next');return {schemaVersion:1,baselineOnly:false,
      events:[{id:'message:123:5',revision:'a'.repeat(64)}],nextCursor:'next',hasMore:false,channelsToSync:[],unresolvedDeletionIds:[]};});
    await f.coordinator.pollOnce();assert.equal(f.database.prepare('SELECT count(*) AS n FROM assistant_inbox_events').get().n,1);
    assert.equal(f.counts().provisions,1,'a restarted source does not create another task chat');
  }finally{await f.coordinator.close();}
});

test('email auto-check establishes only a forward position and never requests old unread history, across SQLite restart',async t=>{
  const f=await externalFixture(t);f.row.skillId='email-imap-smtp';const requests=[];
  f.read(async source=>{requests.push({...source});assert.equal(source.initialUnread,undefined);assert.equal(source.cursor,null);
    return {baselineOnly:true,events:[],nextCursor:'forward-10',hasMore:false};});
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    assert.equal(f.position(),'forward-10');assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_streams').get().n,0);
    assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_events').get().n,0);
    await f.restart();f.advance(300000);
    f.read(async source=>{requests.push({...source});assert.equal(source.initialUnread,undefined);assert.equal(source.cursor,'forward-10');
      return {baselineOnly:false,events:[{id:'uid:17:11',revision:'c'.repeat(64),subject:'PRIVATE_SUBJECT'}],nextCursor:'forward-11',hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(f.position(),'forward-11');
    assert.deepEqual(f.database.prepare('SELECT event_id,task_id,wake,processed,acked FROM assistant_inbox_events').all().map(row=>({...row})),
      [{event_id:'uid:17:11',task_id:null,wake:0,processed:0,acked:0}]);
    await f.restart();f.advance(300000);await f.coordinator.pollOnce();
    assert.equal(requests.length,3);assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_events').get().n,1);
    assert.equal(await f.coordinator.workOnce(),null);assert.equal(f.counts().runs,0);assert.equal(f.counts().acks,0);
    // Even a first/later provider history seed is an invalid automatic page,
    // never an instruction to create or reset a historical child stream.
    f.advance(300000);f.read(async()=>({baselineOnly:false,events:[],nextCursor:'lost',initialUnreadCursor:'replacement',hasMore:false}));
    await f.coordinator.pollOnce();assert.equal(f.position(),'forward-11');
    assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_streams').get().n,0);
    assert.ok(!JSON.stringify(f.database.prepare('SELECT * FROM assistant_inbox_events').all()).includes('PRIVATE'));
  }finally{await f.coordinator.close();}
});

test('email forward position and refs roll back together on SQLite failure or a late source pause',async t=>{
  const f=await externalFixture(t);f.row.skillId='email-imap-smtp';
  f.read(async()=>({baselineOnly:true,events:[],nextCursor:'forward-10',hasMore:false}));
  try{
    f.inbox.register(f.scope());
    const key=f.database.prepare('SELECT source_key FROM assistant_inbox_sources').get().source_key;
    assert.match(key,/^[a-f0-9]{64}$/);
    f.database.exec(`CREATE TEMP TRIGGER fail_email_baseline BEFORE UPDATE OF cursor ON assistant_inbox_sources
      WHEN NEW.source_key='${key}' BEGIN SELECT RAISE(ABORT,'synthetic baseline failure'); END;`);
    await f.coordinator.pollOnce();assert.equal(f.position(),null);
    f.database.exec('DROP TRIGGER fail_email_baseline');f.advance(300000);
    f.read(async()=>{f.row.state='paused';f.row.revision++;return {baselineOnly:true,events:[],nextCursor:'lost',hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(f.position(),null);
    f.row.state='active';f.row.revision++;f.advance(300000);
    f.read(async()=>({baselineOnly:true,events:[],nextCursor:'forward-10',hasMore:false}));
    await f.coordinator.pollOnce();assert.equal(f.position(),'forward-10');
    assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_streams').get().n,0);
    assert.equal(f.counts().runs,0);assert.equal(f.counts().acks,0);
  }finally{await f.coordinator.close();}
});

test('failed source inventories retain positions and cannot revoke or continue polling stale registrations',async t=>{
  const f=await externalFixture(t);
  try{
    await f.coordinator.pollOnce();f.failSources(true);f.advance(300000);
    await f.coordinator.pollOnce();assert.equal(f.reads(),1);assert.equal(f.inbox.status(f.scope()).state,'active');
    assert.equal(f.position(),'baseline');assert.ok(f.notifications.some(value=>value.code==='ASSISTANT_SOURCE_UNAVAILABLE'));
    f.failSources(false);f.advance(300000);await f.coordinator.pollOnce();assert.equal(f.reads(),2);
    f.rows([]);f.advance(300000);await f.coordinator.pollOnce();assert.equal(f.inbox.status(f.scope()).state,'revoked');
    assert.equal(f.reads(),2,'only the successful exact empty inventory retires the registration');
  }finally{await f.coordinator.close();}
});

test('an unavailable company source does not stop another company account from reaching the durable inbox',async t=>{
  const f=await externalFixture(t),companyB=randomUUID(),memberB=randomUUID();
  const second={...f.row,id:randomUUID(),companyId:companyB,skillId:'email-imap-smtp'};
  f.options.client.companies=async()=>[{companyId:f.companyId,memberId:f.memberId},{companyId:companyB,memberId:memberB}];
  const tasks=f.options.client.tasks,poll=f.options.client.poll;
  f.options.client.tasks=async company=>company===companyB?{bindings:[],nextCursor:null}:tasks(company);
  f.options.client.poll=async(company,cursor)=>company===companyB?{events:[],nextCursor:'0',hasMore:false}:poll(company,cursor);
  f.options.client.sourceAccounts=async company=>{
    if(company===f.companyId)throw Object.assign(new Error('PRIVATE_FIRST_COMPANY'),{code:'ASSISTANT_SOURCE_UNAVAILABLE'});
    assert.equal(company,companyB);return [second];
  };
  f.read(async source=>{assert.equal(source.companyId,companyB);assert.equal(source.accountId,second.localAccountId);
    return source.cursor===null?{baselineOnly:true,events:[],nextCursor:'mail-next',hasMore:false}:
      {events:[{id:'uid:2:3',revision:'a'.repeat(64),subject:'PRIVATE_SUBJECT'}],nextCursor:'mail-next',hasMore:false};});
  try{
    await f.coordinator.pollOnce();assert.equal(f.reads(),1);
    f.advance(300000);await f.coordinator.pollOnce();assert.equal(f.reads(),2,'only the forward stream gets bounded turns');
    const stored=f.database.prepare('SELECT e.event_id,e.task_id,e.wake,s.scope_json FROM assistant_inbox_events e JOIN assistant_inbox_sources s USING(source_key)').get();
    assert.equal(stored.event_id,'uid:2:3');assert.equal(stored.task_id,null);assert.equal(stored.wake,0);
    assert.equal(JSON.parse(stored.scope_json).companyId,companyB);assert.equal(f.counts().acks,0);
    assert.ok(!JSON.stringify(stored).includes('PRIVATE'));
  }finally{await f.coordinator.close();}
});

test('changed owner registration after provider read rolls back page acceptance and preserves the original cursor',async t=>{
  const f=await externalFixture(t);
  try{
    await f.coordinator.pollOnce();f.advance(300000);
    f.read(async()=>{f.row.state='paused';f.row.revision++;return {events:[{id:'uncommitted',revision:'1'}],nextCursor:'lost',hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(f.position(),'baseline');
    assert.equal(f.database.prepare('SELECT count(*) AS n FROM assistant_inbox_events').get().n,0);
    assert.ok(f.notifications.some(value=>value.code==='ASSISTANT_COORDINATOR_SOURCE_CHANGED'));
    f.advance(300000);await f.coordinator.pollOnce();assert.equal(f.inbox.status(f.scope()).state,'paused');
    f.row.state='active';f.row.revision++;f.read(async()=>({events:[],nextCursor:'resumed',hasMore:false}));
    f.advance(300000);await f.coordinator.pollOnce();assert.equal(f.position(),'resumed');
  }finally{await f.coordinator.close();}
});

test('invalid stream hints and oversized cursor refuse advancement instead of losing provider events',async t=>{
  for(const extra of [{channelsToSync:['not-a-native-channel']},{unresolvedDeletionIds:['not-an-id']},{nextCursor:'x'.repeat(2049)}]){
    const f=await externalFixture(t);
    try{
      await f.coordinator.pollOnce();f.advance(300000);
      f.read(async()=>({events:[{id:'not-yet-durable',revision:'1'}],nextCursor:'do-not-advance',hasMore:false,...extra}));
      await f.coordinator.pollOnce();assert.equal(f.position(),'baseline');
      assert.equal(f.database.prepare('SELECT count(*) AS n FROM assistant_inbox_events').get().n,0);
      assert.equal(f.counts().acks,0);assert.equal(f.inbox.status(f.scope()).nextPollAt,f.options.now()+300000);
    }finally{await f.coordinator.close();}
  }
});

test('MAX account discovery uses native hints and one busy source cannot consume the whole coordinator tick',async t=>{
  const f=await externalFixture(t);
  try{
    f.row.skillId='max-web';f.read(async source=>{assert.equal(source.chat,undefined);assert.equal(source.initialUnread,undefined);return {baselineOnly:true,events:[],nextCursor:'max-complete',initialAccountCursor:'max-complete',conversationsToSync:[],hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(f.reads(),1);assert.equal(f.position(),'max-complete');
    f.row.skillId='telegram-mtproto';const rows=Array.from({length:6},()=>({...f.row,id:randomUUID(),localAccountId:randomUUID()}));
    f.rows(rows);f.advance(300000);f.read(async()=>({events:[],nextCursor:'more',hasMore:true,channelsToSync:[],unresolvedDeletionIds:[]}));
    await f.coordinator.pollOnce();assert.equal(f.reads(),5,'one page from at most four oldest due registrations');
    // No time advance: the two never-polled rows retain due=0 and must win.
    f.read(async()=>({events:[],nextCursor:'end',hasMore:false}));
    await f.coordinator.pollOnce();assert.equal(f.reads(),9);
    assert.equal(rows.filter(row=>f.inbox.status({...f.scope(),accountId:row.localAccountId,bindingId:row.id}).cursorRevision>0).length,6);
  }finally{await f.coordinator.close();}
});


test('source health snapshots precede provider reads; reports never replay work, lose positions or clear global health',async t=>{
  let revision=0,readFailure=false,reportFailure=false,phase='idle';const reports=[];
  const sourceHealth={read:async row=>{
    phase='snapshot';if(readFailure)throw Object.assign(new Error('PRIVATE_HEALTH'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
    return {revision,sourceRevision:row.revision,code:'not_checked'};
  },report:async(row,value)=>{
    assert.equal(value.expectedRevision,revision);assert.equal(value.sourceRevision,row.revision);
    assert.equal(phase,'provider');reports.push({...value,sourceId:row.id});
    if(reportFailure)throw Object.assign(new Error('PRIVATE_REPORT'),{code:'ASSISTANT_SOURCE_HEALTH_CHANGED'});
    revision++;
  }};
  const f=await externalFixture(t,{sourceHealth});
  try{
    f.read(async()=>{assert.equal(phase,'snapshot');phase='provider';return {events:[],nextCursor:'baseline',hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(reports.length,1);assert.equal(reports[0].code,'ready');
    f.advance(300000);reportFailure=true;
    f.read(async()=>{phase='provider';throw Object.assign(new Error('PRIVATE_PROVIDER'),{code:'EMAIL_MONITOR_GAP'});});
    await f.coordinator.pollOnce();assert.equal(reports.length,2);assert.equal(reports[1].code,'history_gap');
    assert.equal(f.reads(),2);assert.equal(f.position(),'baseline');
    assert.ok(f.notifications.some(value=>value.code==='EMAIL_MONITOR_GAP'),'original provider reason survives diagnostic failure');
    f.advance(300000);f.read(async()=>{phase='provider';return {events:[{id:'mail:1',revision:'1'}],nextCursor:'committed',hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(f.reads(),3);assert.equal(f.position(),'committed');
    assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,0);
    assert.equal(f.counts().acks,0);assert.equal(reports[2].code,'ready');
    // Failure to read diagnostic CAS cannot block or duplicate the independent
    // signed reader. It also cannot synthesize a blind write from revision=0.
    f.advance(300000);readFailure=true;
    await f.coordinator.pollOnce();assert.equal(f.reads(),4);assert.equal(reports.length,3);
    readFailure=false;reportFailure=false;f.advance(300000);
    f.read(async()=>{phase='provider';f.row.state='paused';f.row.revision++;return {events:[],nextCursor:'late',hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(reports.length,3,'late owner change never reports recovery');
    assert.equal(f.position(),'committed');assert.ok(!JSON.stringify(f.notifications).includes('PRIVATE'));
  }finally{await f.coordinator.close();}
});

test('native cloud deletions resolve only exact durable account references and survive restart without wake or ACK',async t=>{
  const f=await externalFixture(t);
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();f.advance(300000);
    f.read(async()=>({events:[{id:'message:123:5',revision:'a'.repeat(64)}],nextCursor:'known',hasMore:false}));
    await f.coordinator.pollOnce();assert.equal(f.position(),'known');f.advance(300000);
    const deleted={events:[],nextCursor:'deleted',hasMore:false,unresolvedDeletionIds:['5']};
    f.read(async()=>deleted);await f.coordinator.pollOnce();assert.equal(f.position(),'deleted');
    const rows=()=>f.database.prepare('SELECT event_id,event_revision,task_id,wake,processed,acked FROM assistant_inbox_events ORDER BY rowid').all();
    assert.equal(rows().length,2);assert.equal(rows()[1].event_id,'message:123:5');assert.match(rows()[1].event_revision,/^[a-f0-9]{64}$/u);
    assert.notEqual(rows()[1].event_revision,'a'.repeat(64));assert.equal(rows()[1].task_id,null);
    assert.ok(rows().every(row=>!row.wake&&!row.processed&&!row.acked));
    await f.restart();f.advance(300000);await f.coordinator.pollOnce();assert.equal(rows().length,2,'exact page replay has the same metadata revision');
    assert.equal(await f.coordinator.workOnce(),null);assert.equal(f.counts().runs,0);assert.equal(f.counts().acks,0);
  }finally{await f.coordinator.close();}
});

test('ambiguous and mixed-overflow deletions retain the original account position',async t=>{
  for(const kind of ['ambiguous','oversized']){
    const f=await externalFixture(t);
    try{
      await f.coordinator.pollOnce();f.advance(300000);
      const ids=kind==='ambiguous'?['message:123:5','message:456:5']:kind==='channel'?['message:-1000000000123:5']:
        kind==='unknown'?['message:123:25']:['message:123:5'];
      f.read(async()=>({events:ids.map(id=>({id,revision:'a'.repeat(64)})),nextCursor:'before-delete',hasMore:false}));
      await f.coordinator.pollOnce();f.advance(300000);
      f.read(async()=>({events:kind==='oversized'?Array.from({length:100},(_,n)=>({id:`message:123:${n+100}`,revision:'b'.repeat(64)})):[],
        nextCursor:'must-not-commit',hasMore:false,unresolvedDeletionIds:['5']}));
      await f.coordinator.pollOnce();assert.equal(f.position(),'before-delete',kind);
      assert.equal(f.database.prepare('SELECT count(*) AS n FROM assistant_inbox_events').get().n,ids.length);
      assert.ok(f.notifications.some(value=>value.code==='ASSISTANT_COORDINATOR_SOURCE_REFERENCE_REQUIRED'),kind);
      assert.equal(f.counts().acks,0);assert.equal(f.counts().runs,0);
    }finally{await f.coordinator.close();}
  }
});

test('Telegram channel hints survive restart, initial unread catch-up and final idle without waking or acknowledging',async t=>{
  const f=await externalFixture(t),chat='-1000000000123';
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();f.advance(300000);
    f.read(async source=>{assert.equal(source.chat,undefined);return {baselineOnly:false,events:[],
      nextCursor:'account-hint-1',hasMore:false,channelsToSync:['123']};});
    await f.coordinator.pollOnce();assert.equal(f.position(),'account-hint-1');
    assert.equal(f.inbox.hasPendingStreams(f.scope()),true,'hint commits with account cursor before any channel I/O');
    const calls=[];
    f.read(async source=>{calls.push({...source});assert.equal(source.chat,chat);
      assert.equal(source.initialAccountCursor,'baseline');assert.equal(source.initialUnread,undefined);assert.equal(source.cursor,null);
      return {baselineOnly:false,initialAccountBackfill:true,events:[{id:`message:${chat}:9`,revision:'a'.repeat(64)}],
        nextCursor:'initial-unread-page',hasMore:true};});
    await f.coordinator.pollOnce();await f.restart();f.advance(1);
    f.read(async source=>{calls.push({...source});assert.equal(source.chat,chat);assert.equal(source.initialAccountCursor,undefined);
      assert.equal(source.cursor,'initial-unread-page');return {baselineOnly:false,initialAccountBackfill:true,
        events:[],nextCursor:'original-pts',hasMore:true};});
    await f.coordinator.pollOnce();f.advance(1);
    f.read(async source=>{calls.push({...source});assert.equal(source.cursor,'original-pts');return {baselineOnly:false,
      events:[{id:`message:${chat}:10`,revision:'b'.repeat(64)}],nextCursor:'channel-final',hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(f.inbox.hasPendingStreams(f.scope()),false);
    const count=f.reads();await f.coordinator.pollOnce();f.advance(30000);await f.coordinator.pollOnce();
    assert.equal(f.reads(),count,'a final channel is not polled again without a new native account hint');
    f.advance(300000);
    f.read(async source=>{assert.equal(source.chat,undefined);return {baselineOnly:false,events:[],
      nextCursor:'account-hint-2',hasMore:false,channelsToSync:['123']};});
    await f.coordinator.pollOnce();f.advance(1);
    f.read(async source=>{calls.push({...source});assert.equal(source.cursor,'channel-final');assert.equal(source.initialAccountCursor,undefined);
      return {baselineOnly:false,events:[{id:`message:${chat}:9`,revision:'a'.repeat(64)}],nextCursor:'channel-final-2',hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(f.inbox.hasPendingStreams(f.scope()),false);
    assert.equal(f.database.prepare('SELECT count(*) AS n FROM assistant_inbox_events').get().n,2);
    assert.equal(f.counts().runs,0);assert.equal(f.counts().acks,0);
    assert.ok(f.database.prepare('SELECT task_id,wake,processed,acked FROM assistant_inbox_events').all()
      .every(row=>row.task_id===null&&!row.wake&&!row.processed&&!row.acked));
    assert.equal(calls.length,4);assert.equal(f.counts().provisions,1);
  }finally{await f.coordinator.close();}
});

test('a legacy baseline or changed owner registration cannot advance a channel cursor or hide pending source recovery',async t=>{
  let revision=0;const reports=[];
  const f=await externalFixture(t,{sourceHealth:{read:async row=>({revision,sourceRevision:row.revision,code:'not_checked'}),
    report:async(_row,value)=>{reports.push(value.code);revision++;}}});
  try{
    await f.coordinator.pollOnce();f.advance(300000);
    f.read(async()=>({baselineOnly:false,events:[],nextCursor:'with-channel',hasMore:false,channelsToSync:['123']}));
    await f.coordinator.pollOnce();assert.deepEqual(reports,['ready'],'account success does not clear a pending channel');
    f.advance(1);f.read(async()=>({baselineOnly:true,events:[],nextCursor:'silent-baseline',hasMore:false}));
    await f.coordinator.pollOnce();assert.equal(reports.at(-1),'setup_required');
    assert.equal(f.database.prepare('SELECT cursor FROM assistant_inbox_streams').get().cursor,null);
    f.advance(300000);
    f.read(async source=>source.chat?{baselineOnly:false,initialAccountBackfill:true,events:[],nextCursor:'unread',hasMore:true}
      :{baselineOnly:false,events:[],nextCursor:'account-fresh',hasMore:false});
    await f.coordinator.pollOnce();assert.equal(reports.filter(value=>value==='ready').length,1,
      'another successful account page cannot hide the unresolved child incident');
    f.advance(1);f.read(async()=>{f.row.revision++;f.row.state='paused';return {baselineOnly:false,
      events:[{id:'must-not-commit',revision:'1'}],nextCursor:'changed',hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(f.database.prepare('SELECT cursor FROM assistant_inbox_streams').get().cursor,'unread');
    assert.equal(f.database.prepare('SELECT count(*) AS n FROM assistant_inbox_events').get().n,0);
    assert.equal(f.counts().acks,0);assert.equal(f.counts().runs,0);
  }finally{await f.coordinator.close();}
});

for(const provider of ['telegram','email'])test(`${provider} conversation history never assigns a new subject or wakes its former task`,async t=>{
  const f=await externalFixture(t),key=`${provider}-conversation/v1.${'a'.repeat(64)}`;
  if(provider==='email')f.row.skillId='email-imap-smtp';
  const route={id:randomUUID(),sourceId:f.row.id,sourceRevision:0,conversationKey:key,bindingId:f.bindingId,bindingRevision:0,taskId:f.taskId};
  f.options.client.sourceRoutes=async()=>[route]; // Also exercise an older native backend.
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    if(provider==='email')await f.coordinator.pollOnce();
    f.read(async()=>({baselineOnly:false,nextCursor:'different-subject',hasMore:false,events:[{
      id:provider==='email'?'uid:17:11':'message:123:1',revision:'c'.repeat(64),kind:'new',outgoing:false,attention:'direct',conversationKey:key}]}));
    f.advance(300000);await f.coordinator.pollOnce();
    assert.equal(await f.coordinator.workOnce(),null);
    assert.equal(f.counts().runs,0);assert.equal(f.counts().provisions,1);
    const event=f.database.prepare('SELECT * FROM assistant_inbox_events').get();
    assert.equal(event.task_id,null);assert.equal(event.route_id,null);assert.equal(event.processed,0);assert.equal(event.acked,0);
  }finally{await f.coordinator.close();}
});

// ACK/revocation fixtures start AFTER classification. Admit an exact immutable
// original batch through the real journal; a conversation lookup is no longer
// a shortcut for setting up these independent read/processing/ACK assertions.
const routeAcceptedBatch=(f,routes)=>{
  const scope=f.scope(),pending=f.database.prepare('SELECT event_key FROM assistant_inbox_events WHERE task_id IS NULL AND provider_wake=1').all();
  f.inbox.queueExistingTaskIntakes(scope,{sourceRevision:f.row.revision,eventKeys:pending.map(row=>row.event_key)});
  for(const saved of f.inbox.ownerIntakes()){
    if(saved.state!=='pending')continue;
    const original=f.inbox.freezeExistingTaskIntake(saved.id),route=routes.find(route=>route.conversationKey===original.conversation_key);
    if(!route)continue;
    const selected={...route,eventIds:original.eventIds};
    f.inbox.finishOwnerIntake(original.id,{state:'routed',receiptId:randomUUID(),routes:[selected]});
    f.inbox.routeExternalEvents(scope,{canonicalSource:f.coordinator.status()[0].source,sourceRevision:f.row.revision,
      eventKeys:original.originals.map(ref=>ref.event_key),routes:[selected],intakeId:original.id});
    f.inbox.settleOwnerIntake(original.id);
  }
};

test('route/source revocation immediately before native launch blocks delivery without a second chat, ACK or stale source adoption',async t=>{
  const f=await externalFixture(t),key=`telegram-conversation/v1.${'a'.repeat(64)}`;
  const route={id:randomUUID(),sourceId:f.row.id,sourceRevision:0,conversationKey:key,bindingId:f.bindingId,bindingRevision:0,taskId:f.taskId};
  f.options.client.sourceRoutes=async()=>[route];
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    f.read(async()=>({baselineOnly:false,events:[{id:'message:123:1',revision:'b'.repeat(64),kind:'new',outgoing:false,attention:'direct',conversationKey:key}],
      nextCursor:'pending',hasMore:false,channelsToSync:[],unresolvedDeletionIds:[]}));
    f.advance(300_000);await f.coordinator.pollOnce();routeAcceptedBatch(f,[route]);
    f.options.client.sourceRoutes=async()=>[];
    await assert.rejects(f.coordinator.workOnce(),/SOURCE_CHANGED/);
    assert.equal(f.counts().runs,0);assert.equal(f.counts().provisions,1);
    assert.equal(f.inbox.claimAcknowledgements(f.scope()),null);
    f.row.revision=1;f.advance(300_000);await f.coordinator.pollOnce();
    assert.equal(await f.coordinator.workOnce(),null);
    assert.equal(f.position(),'pending','source changes retain the native cursor');
    assert.equal(f.database.prepare('SELECT task_id FROM assistant_inbox_events').get().task_id,null);
  }finally{await f.coordinator.close();}
});

test('routing outage cannot roll back a committed provider page or become authoritative absence',async t=>{
  const f=await externalFixture(t),key=`telegram-conversation/v1.${'a'.repeat(64)}`;
  f.options.client.sourceRoutes=async()=>{throw Object.assign(new Error('PRIVATE_BODY'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});};
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    f.read(async()=>({baselineOnly:false,events:[{id:'message:123:1',revision:'b'.repeat(64),kind:'new',outgoing:false,attention:'direct',conversationKey:key}],
      nextCursor:'retained',hasMore:false,channelsToSync:[],unresolvedDeletionIds:[]}));
    f.advance(300_000);await f.coordinator.pollOnce();
    assert.equal(f.position(),'retained');assert.equal(f.database.prepare('SELECT count(*) AS n FROM assistant_inbox_events').get().n,1);
    assert.equal(await f.coordinator.workOnce(),null);assert.equal(f.inbox.claimAcknowledgements(f.scope()),null);
    assert.ok(!JSON.stringify(f.notifications).includes('PRIVATE_BODY'));
  }finally{await f.coordinator.close();}
});


for(const scenario of ['telegram','email','email-history','max'])test(`${scenario} committed processing ACK survives a lost write with read-only recovery`,async t=>{
  const history=scenario==='email-history',provider=history?'email':scenario;
  const eventId=provider==='email'?`uid:17:${history?5:11}`:'message:123:1';
  let mode='unknown',calls=[],f;
  let healthRevision=0,healthRead='ready',healthAck='ready',reportFailure=false,healthReadFailure=false;const healthReports=[];
  const sourceHealth={read:async row=>{
    if(healthReadFailure)throw Object.assign(new Error('PRIVATE_HEALTH_READ'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
    return {revision:healthRevision,sourceRevision:row.revision};
  },report:async(row,value)=>{
    assert.equal(value.expectedRevision,healthRevision);assert.equal(value.sourceRevision,row.revision);
    healthReports.push({...value});
    if(value.phase==='acknowledgement')healthAck=value.code;else healthRead=value.code;
    healthRevision++;
    if(reportFailure&&value.phase==='acknowledgement')throw Object.assign(new Error('PRIVATE_HEALTH_LOST'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
  }};
  const acknowledgeSource=async input=>{
    calls.push(input.verifyOnly);input.assertReferences();input.beforeInvoke();
    assert.equal(f.database.prepare('SELECT ack_started FROM assistant_inbox_events').get().ack_started,1,'durable fence precedes ONE native invocation');
    assert.equal(input.references.length,1);assert.equal(input.references[0].id,eventId);
    if(provider==='email')assert.equal(input.references[0].originalSha256,'f'.repeat(64));
    if(mode==='unknown')throw Object.assign(new Error('PRIVATE_PROVIDER_LOST'),{code:'ASSISTANT_SOURCE_UNAVAILABLE'});
    return {acknowledged:mode==='confirmed',notAttempted:true,code:null};
  };
  f=await externalFixture(t,{acknowledgeSource,sourceHealth});if(provider==='email')f.row.skillId='email-imap-smtp';
  if(provider==='max'){f.row.skillId='max-web';f.row.maxChatUrl='https://web.max.ru/123';}
  const key=provider+'-conversation/v1.'+'a'.repeat(64),route={id:randomUUID(),sourceId:f.row.id,sourceRevision:0,
    conversationKey:key,bindingId:f.bindingId,bindingRevision:0,taskId:f.taskId};
  f.options.client.sourceRoutes=async()=>[route];
  const outcome=f.options.client.readBusinessOutcome;let selected=false;
  f.options.client.readBusinessOutcome=async input=>({...await outcome(input),...(selected?{
    processedSourceReferences:[{sourceId:f.row.id,sourceRevision:0,routeId:route.id,eventOrdinal:0}]}:{})});
  f.options.native.run=async(input,options)=>{
    options.startInvocation();const ref=input.taskContext.sourceReferences[0];
    const event=f.database.prepare('SELECT event_key FROM assistant_inbox_events WHERE event_id=?').get(ref.eventId);
    f.inbox.recordExternalRead(f.scope(),{deliveryId:input.deliveryId,eventKey:event.event_key,sourceRevision:0,routeId:route.id,...(provider==='email'?{originalSha256:'f'.repeat(64)}:{})});
    const result={state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};f.deliveries.set(input.deliveryId,result);return result;
  };
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    if(provider==='email'&&!history)await f.coordinator.pollOnce();
    const thread=f.coordinator.status()[0].threadId;
    f.read(async source=>({baselineOnly:false,nextCursor:history&&source.initialUnread?'history-end':'message',hasMore:false,
      ...(history&&source.initialUnread?{initialUnreadBackfill:true}:{}),channelsToSync:[],unresolvedDeletionIds:[],
      events:history&&!source.initialUnread?[]:[{id:eventId,revision:'b'.repeat(64),kind:'new',outgoing:false,attention:'direct',conversationKey:key}]}));
    f.advance(300000);
    if(history){
      // Simulate a page already durably captured by an OLD worker. New code
      // must stop historical scans without deleting the old material/ACK flow.
      f.inbox.commitPage(f.scope(),{...f.inbox.claimPoll(f.scope()),nextCursor:'retained-forward',hasMore:false,
        streams:[{id:'email-initial-unread/v1',revision:'legacy',initialCursor:'original-history'}],
        events:[{id:eventId,revision:'b'.repeat(64),taskId:null,wake:false,conversationKey:key,providerWake:true}]});
    }
    await f.coordinator.pollOnce();assert.deepEqual(calls,[]);routeAcceptedBatch(f,[route]);
    await f.coordinator.workOnce();await f.coordinator.pollOnce();assert.deepEqual(calls,[],'body read with omitted processing is never ACK eligible');
    selected=true;f.advance(1800000);await f.coordinator.workOnce();await f.coordinator.pollOnce();
    assert.deepEqual(calls,[false]);assert.equal(f.database.prepare('SELECT acked FROM assistant_inbox_events').get().acked,0);
    assert.equal(healthAck,'acknowledgement_uncertain');assert.equal(healthRead,'ready');
    f.row.state='paused';f.row.revision=1;f.advance(300001);await f.coordinator.pollOnce();assert.deepEqual(calls,[false]);
    f.row.state='active';f.row.revision=2;
    await f.restart();mode='not-read';healthReadFailure=true;f.advance(300001);await f.coordinator.pollOnce();assert.deepEqual(calls,[false,true]);
    assert.equal(healthAck,'acknowledgement_uncertain','passive success and verify-only false cannot clear the unknown write');
    assert.equal(f.database.prepare('SELECT ack_started FROM assistant_inbox_events').get().ack_started,1,'a verify-only no-write result never clears the older unknown write');
    healthReadFailure=false;f.authority.state='done';f.authority.revision++;mode='confirmed';reportFailure=true;f.advance(300001);await f.coordinator.pollOnce();
    assert.deepEqual(calls,[false,true,true]);assert.equal(f.database.prepare('SELECT acked FROM assistant_inbox_events').get().acked,1);
    assert.equal(f.database.prepare('SELECT route_source_revision FROM assistant_inbox_events').get().route_source_revision,0,'resume never revives the old route');
    assert.equal(f.database.prepare('SELECT ack_verified_revision FROM assistant_inbox_sources WHERE configuration_revision=2').get().ack_verified_revision,2);
    assert.equal(f.coordinator.status()[0].threadId,thread);assert.equal(f.counts().provisions,1);assert.equal(f.counts().acks,0,'native Trelio ACK never receives Telegram IDs');
    assert.equal(healthAck,'ready');const reported=healthReports.length;
    await f.restart();reportFailure=false;f.advance(300001);await f.coordinator.pollOnce();
    assert.deepEqual(calls,[false,true,true],'reconciling a lost diagnostic never repeats the provider action');
    assert.ok(healthReports.slice(reported).some(value=>value.phase==='acknowledgement'&&value.code==='ready'),
      'positive completion in the SAME journal survives restart even when no ACK remains due');
    assert.ok(f.notifications.some(value=>value.code==='ASSISTANT_COORDINATOR_SOURCE_HEALTH_UNAVAILABLE'));
    assert.ok(!JSON.stringify(f.notifications).includes('PRIVATE_PROVIDER'));
  }finally{await f.coordinator.close();}
});


test('one positive conversation never completes a legacy mixed uncertain ACK token',async t=>{
  let f,allRead=false,calls=0;
  let healthRevision=0;const observations=[];
  const sourceHealth={read:async row=>({revision:healthRevision,sourceRevision:row.revision}),report:async(_row,value)=>{
    assert.equal(value.expectedRevision,healthRevision++);if(value.phase)observations.push(value.code);
  }};
  const acknowledgeSource=async input=>{
    calls++;assert.equal(input.verifyOnly,true);input.assertReferences();input.beforeInvoke();
    return {acknowledged:allRead||input.references[0].id==='message:123:1',notAttempted:true,code:null};
  };
  f=await externalFixture(t,{acknowledgeSource,sourceHealth});
  const keys=['a','b'].map(n=>'telegram-conversation/v1.'+n.repeat(64));
  const routes=keys.map(conversationKey=>({id:randomUUID(),sourceId:f.row.id,sourceRevision:0,conversationKey,
    bindingId:f.bindingId,bindingRevision:0,taskId:f.taskId}));
  f.options.client.sourceRoutes=async()=>routes;
  const outcome=f.options.client.readBusinessOutcome;
  f.options.client.readBusinessOutcome=async input=>({...await outcome(input),processedSourceReferences:routes.map((route,eventOrdinal)=>({
    sourceId:f.row.id,sourceRevision:0,routeId:route.id,eventOrdinal}))});
  f.options.native.run=async(input,options)=>{
    options.startInvocation();for(const ref of input.taskContext.sourceReferences){
      const event=f.database.prepare('SELECT event_key FROM assistant_inbox_events WHERE event_id=?').get(ref.eventId);
      f.inbox.recordExternalRead(f.scope(),{deliveryId:input.deliveryId,eventKey:event.event_key,sourceRevision:0,routeId:ref.routeId});
    }
    const result={state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};f.deliveries.set(input.deliveryId,result);return result;
  };
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    f.read(async()=>({baselineOnly:false,nextCursor:'mixed',hasMore:false,channelsToSync:[],unresolvedDeletionIds:[],
      events:keys.map((conversationKey,index)=>({id:`message:${123+index}:1`,revision:'b'.repeat(64),kind:'new',outgoing:false,attention:'direct',conversationKey}))}));
    f.advance(300000);await f.coordinator.pollOnce();routeAcceptedBatch(f,routes);await f.coordinator.workOnce();
    const first=f.inbox.claimAcknowledgements(f.scope());f.inbox.startExternalAcknowledgements(f.scope(),first.token);
    const second=f.inbox.claimAcknowledgements(f.scope());assert.equal(second.events.length,1);
    // Reconstruct an older persisted attempt that could contain both chats.
    // New claims above are one conversation; only migration/recovery sees this.
    f.database.prepare('UPDATE assistant_inbox_events SET ack_token=?,ack_attempt_token=?,ack_started=1').run(first.token,first.token);
    f.advance(120001);await f.coordinator.pollOnce();assert.equal(calls,2);
    assert.equal(f.database.prepare('SELECT sum(acked) AS n FROM assistant_inbox_events').get().n,0);
    assert.equal(observations.at(-1),'acknowledgement_uncertain');assert.ok(!observations.includes('ready'));
    allRead=true;f.advance(300001);await f.coordinator.pollOnce();assert.equal(calls,4);
    assert.equal(f.database.prepare('SELECT sum(acked) AS n FROM assistant_inbox_events').get().n,2);
    assert.equal(observations.at(-1),'ready','only ALL original conversations being positive can clear the source incident');
    assert.equal(f.counts().provisions,1);
  }finally{await f.coordinator.close();}
});

for(const {name,reuseExisting=false,interrupted=false,recoverWriter=false,closed=null} of [
  {name:'creates a new goal'},
  ...['created','waiting_owner','ignored','cancelled'].map(closed=>({
    name:'releases the interrupted device after native '+closed,interrupted:true,recoverWriter:true,closed})),

  {name:'reuses the existing task',reuseExisting:true},
  {name:'waits for an interrupted routed turn',reuseExisting:true,interrupted:true},
  {name:'releases the stopped writer on its original routed receipt',reuseExisting:true,interrupted:true,recoverWriter:true},
  {name:'preserves a separately fenced provider attempt',reuseExisting:true,interrupted:true,recoverWriter:'attempted'},
])test(`owner command intake ${name} with SAME SQLite/native routing and restart dedup`,async t=>{
  const database=new DatabaseSync(':memory:');
  let clock=Date.now(),poll=0,created=0,active=null,provisions=0,intakeTurns=0,intakeReads=0,releases=0;
  const identity={origin:'https://assistant.test',assistantId:randomUUID(),deviceId:randomUUID()},companyId=randomUUID(),memberId=randomUUID();
  const ownerIdentityId=randomUUID(),accountId=randomUUID(),sourceId=randomUUID(),key=`telegram-conversation/v1.${'f'.repeat(64)}`;
  const execution={modelId:'gpt-6.1-sol',effortLevel:'high',revision:1};
  const row={id:sourceId,companyId,deviceId:identity.deviceId,localAccountId:accountId,projectId:null,skillId:'telegram-mtproto',
    state:'active',revision:0,ownerTaskIntakeAllowed:true,executionVerified:false};
  const tasks=new Map(),intakes=new Map(),turns=new Map();
  const client={identity,heartbeat:async()=>{},companies:async()=>[{companyId,memberId,execution:{state:'ready',configuration:execution}}],
    tasks:async()=>({bindings:[...tasks.values()],nextCursor:null}),task:async(_company,id)=>({...tasks.get(id),execution:{state:'ready',configuration:execution}}),
    poll:async()=>({events:[],nextCursor:'0',hasMore:false}),acknowledge:async()=>({acknowledged:0}),sourceAccounts:async()=>[{...row}],
    ownerIdentities:async()=>({bindingRevision:'a'.repeat(64),identities:[{provider:'telegram',bindingId:ownerIdentityId,externalUserId:'123'}]}),
    sourceRoutes:async input=>{
      if(input.conversationKeys)return []; // Never a whole-owner-dialog route.
      return [...intakes.values()].filter(value=>value.route&&input.routeIds.includes(value.route.id))
        .map(value=>({...value.route,taskId:value.taskId}));
    },
    beginSourceIntake:async input=>{
      assert.equal(input.ownerIdentityId,ownerIdentityId);assert.equal(input.senderExternalUserId,'123');
      if(!intakes.has(input.intakeId))intakes.set(input.intakeId,{schemaVersion:1,id:input.intakeId,companyId,sourceId,
        sourceRevision:0,eventId:input.eventId,threadId:input.threadId,state:'leased',leaseExpiresAt:new Date(clock+1800000).toISOString(),
        taskId:null,receiptId:null,execution,readConfirmed:false});
      return structuredClone(intakes.get(input.intakeId));
    },readSourceIntake:async input=>{intakeReads++;return structuredClone(intakes.get(input.intakeId));},
    claimTaskHost:async input=>({bindingId:input.bindingId,provisionId:input.provisionId,threadId:null}),reportSchedule:async input=>({sequence:input.sequence}),
  };
  const native={ready:async()=>true,readDelivery:async(_thread,id)=>turns.get(id)??{state:'uncertain'},
    provision:async(input,options)=>{provisions++;options.startInvocation();const threadId=randomUUID();options.onThreadStarted(threadId);
      const result={state:'completed',threadId,receipt:`codex:${threadId}:${randomUUID()}`};turns.set(input.deliveryId,result);return result;},
    run:async(input,options)=>{
      assert.ok(input.intakeContext,'the fixture stops before normal task business work');intakeTurns++;options.startInvocation();
      const current=intakes.get(input.intakeContext.intakeId),reuse=reuseExisting&&intakeTurns>1;
      const taskId=reuse?[...tasks.keys()][0]:randomUUID(),bindingId=reuse?tasks.get(taskId).id:randomUUID();
      const closedState=intakeTurns===2?closed:null;
      if(!reuse&&(!closedState||closedState==='created')){created++;tasks.set(taskId,{id:bindingId,taskId,state:'accepted',revision:0});}
      Object.assign(current,{state:reuse?'routed':'created',taskId,receiptId:randomUUID(),readConfirmed:true,route:{id:randomUUID(),sourceId,
        sourceRevision:0,bindingId,bindingRevision:0,conversationKey:key,eventIds:[current.eventId]}});
      if(closedState&&closedState!=='created')Object.assign(current,{state:closedState,taskId:null,route:null,
        readConfirmed:closedState==='ignored'});
      const turnId=randomUUID();
      const result=interrupted&&intakeTurns===2?{state:'uncertain',turnId}:{state:'completed',turnId,receipt:`codex:${input.threadId}:${turnId}`};
      turns.set(input.deliveryId,result);return result;
    }};
  const options={database,client,native,passHost:{readActivePass:async()=>active,activatePass:async pass=>{assert.equal(active,null);active=pass;},
    releasePass:async outcome=>{assert.equal(outcome.id,active.passId);releases++;active=null;}},workspaceForTask:async()=>process.cwd(),workspaceForIntake:async()=>process.cwd(),
    timeZone:'Europe/Moscow',now:()=>clock,readSourceMonitor:async()=>({schemaVersion:1,baselineOnly:poll===0,nextCursor:String(poll++),hasMore:false,
      events:poll===1||poll>3?[]:[{id:`message:123:${poll}`,revision:String(poll).repeat(64),conversationKey:key,kind:'new',outgoing:false,attention:'direct',
        forwarded:false,viaBot:false,senderNamespace:'telegram_user_id',senderUserId:'123'}]})};
  let coordinator=createAssistantCoordinator(options);t.after(async()=>{await coordinator.close();database.close();});
  await coordinator.pollOnce();clock+=300000;await coordinator.pollOnce();
  assert.equal(database.prepare('SELECT count(*) AS n FROM assistant_owner_intakes').get().n,1);
  assert.equal((await coordinator.workOnce()).kind,'source_intake');assert.equal(created,1);assert.equal(active,null);
  const firstTask=[...tasks.keys()][0];
  const readsBefore=intakeReads;
  assert.equal((await coordinator.workOnce()).kind,'provision','native task enters ordinary permanent chat provision');
  assert.equal(intakeReads-readsBefore,1,'created receipt without a task chat is read only once before ordinary provision');
  await coordinator.workOnce().catch(error=>assert.match(error.code,/SETUP_REQUIRED|UNAVAILABLE/u)); // Task business is deliberately not mocked as success.
  const event=database.prepare('SELECT * FROM assistant_inbox_events WHERE task_id=?').get(firstTask);
  assert.ok(event?.route_id);assert.equal(event.processed,0);assert.equal(event.acked,0,'creating a task never earns ACK');
  await coordinator.close();coordinator=createAssistantCoordinator(options);
  const countBefore=created;await coordinator.workOnce().catch(()=>{});assert.equal(created,countBefore,'restart never repeats native create');
  // A second independent command in the SAME private owner conversation gets
  // another task, while reusing the restricted intake chat. No conversation
  // route can hijack it into the first task.
  clock+=300000;await coordinator.pollOnce();
  if(interrupted){
    await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_INTAKE_REVIEW_REQUIRED'});
    const pass=structuredClone(active),receipt=intakes.get(pass.passId);
    const local=()=>database.prepare('SELECT state,settled,outcome_receipt FROM assistant_owner_intakes WHERE id=?').get(pass.passId);
    assert.equal(receipt.state,closed??'routed');
    let cancellations=0;
    client.cancelSourceIntake=async()=>{cancellations++;return structuredClone(receipt);};
    clock=Date.parse(receipt.leaseExpiresAt)+1;
    await coordinator.close();coordinator=createAssistantCoordinator(options);
    assert.equal((await coordinator.workOnce()).state,'blocked');
    assert.deepEqual(active,pass);assert.equal(local().state,'uncertain');assert.equal(local().outcome_receipt,null);
    assert.equal(cancellations,0);assert.equal(releases,1);assert.equal(intakeTurns,2);
    const {turnId}=turns.get(pass.deliveryId);
    if(recoverWriter){
      // Keep the real original in interrupted state throughout. A busy
      // writer or an immutable receipt changed between the two reads must
      // leave the same slot and start bit intact.
      let mode='busy',held=false;
      const read=client.readSourceIntake;
      client.readSourceIntake=async(...args)=>{
        const value=await read(...args);
        return held&&mode==='changed'?{...value,receiptId:randomUUID()}:value;
      };
      native.withWriter=async(thread,cwd,check,options)=>{
        assert.equal(thread,pass.threadId);assert.equal(cwd,process.cwd());
        assert.deepEqual(options.interruptedDelivery,{deliveryId:pass.deliveryId,turnId});
        if(mode==='busy')throw Object.assign(new Error('busy'),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
        held=true;try{return await check(options.signal);}finally{held=false;}
      };
      for(mode of ['busy','changed']){
        assert.equal((await coordinator.workOnce()).state,'blocked');
        assert.deepEqual(active,pass);assert.equal(local().state,'uncertain');assert.equal(releases,1);
      }
      if(recoverWriter==='attempted'){
        // A historical provider-attempt fence is an independent unresolved
        // effect. Leave the synthetic inconsistent row intact for inspection.
        const attemptedReply=randomUUID();
        database.prepare('UPDATE assistant_owner_intakes SET reply_receipt_id=? WHERE id=?').run(attemptedReply,pass.passId);
        mode='released';
        assert.equal((await coordinator.workOnce()).state,'blocked');
        assert.deepEqual(active,pass);assert.equal(releases,1);
        assert.equal(database.prepare('SELECT reply_receipt_id FROM assistant_owner_intakes WHERE id=?').get(pass.passId).reply_receipt_id,attemptedReply);
        return;
      }
      const release=options.passHost.releasePass;
      options.passHost.releasePass=async outcome=>{
        assert.equal(held,false,'native observer must have exited before slot release');
        assert.equal(local().outcome_receipt,receipt.receiptId);
        if(mode==='crash')throw Object.assign(new Error('before private slot removal'),{code:'ASSISTANT_PRIVATE_UNAVAILABLE'});
        return release(outcome);
      };
      mode='crash';
      await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_PRIVATE_UNAVAILABLE'});
      const localState=closed==='waiting_owner'?'waiting_owner':'complete';
      const immediatelySettled=Number(['ignored','cancelled'].includes(closed));
      assert.deepEqual({...local()},{state:localState,settled:immediatelySettled,outcome_receipt:receipt.receiptId});
      assert.deepEqual(active,pass);assert.equal(releases,1);
      await coordinator.close();coordinator=createAssistantCoordinator(options);
      mode='busy';
      assert.equal((await coordinator.workOnce()).state,'blocked','a restarted writer must obtain a fresh exclusive claim');
      const independent=randomUUID();
      tasks.set(independent,{id:randomUUID(),taskId:independent,state:'accepted',revision:0});
      clock+=300000;await coordinator.pollOnce();
      mode='released';
      assert.equal((await coordinator.workOnce()).kind,'provision','an independent accepted assignment gets this tick');
      assert.deepEqual(turns.get(pass.deliveryId),{state:'uncertain',turnId});
      assert.equal(database.prepare('SELECT native_started FROM assistant_owner_intakes WHERE id=?').get(pass.passId).native_started,1);
      if(closed){
        // The stored domain state and original native turn survive both
        // restarts. No new pass, provider call or ACK can be inferred from
        // the unrelated assignment just provisioned by the same coordinator.
        assert.equal(active,null);assert.equal(intakeTurns,2);assert.equal(releases,2);
        assert.equal(local().state,localState);assert.equal(local().outcome_receipt,receipt.receiptId);
        assert.equal(created,closed==='created'?2:1);
        const sourceEvent=database.prepare('SELECT e.acked FROM assistant_inbox_events e JOIN assistant_owner_intakes i ON i.event_key=e.event_key WHERE i.id=?').get(pass.passId);
        assert.equal(sourceEvent.acked,0);
        return;
      }
    }else{
      // Without writer ownership only a terminal read of the original can
      // release the device. The server route is already committed.
      turns.set(pass.deliveryId,{state:'completed',turnId,receipt:`codex:${pass.threadId}:${turnId}`});
      await coordinator.workOnce().catch(error=>assert.match(error.code,/SETUP_REQUIRED|UNAVAILABLE/u));
    }
    assert.deepEqual({...local()},{state:'complete',settled:1,outcome_receipt:receipt.receiptId});
    assert.equal(active,null);assert.equal(releases,2);assert.equal(cancellations,0);
    const routedEvent=database.prepare(`SELECT e.route_id,e.processed,e.acked FROM assistant_inbox_events e
      JOIN assistant_owner_intakes i ON i.event_key=e.event_key WHERE i.id=?`).get(pass.passId);
    assert.deepEqual({...routedEvent},{route_id:receipt.route.id,processed:0,acked:0});
    await coordinator.workOnce().catch(error=>assert.match(error.code,/SETUP_REQUIRED|UNAVAILABLE/u));
    assert.equal(releases,2);assert.equal(cancellations,0);
  }else await coordinator.workOnce();
  assert.equal(created,reuseExisting?1:2);assert.equal(intakeTurns,2);assert.equal(provisions,recoverWriter?3:2,'one intake chat plus the expected independent task chats');
  assert.equal(new Set([...intakes.values()].map(value=>value.threadId)).size,1);
  assert.equal(database.prepare('SELECT count(*) AS n FROM assistant_owner_intakes WHERE outcome_state=\'created\'').get().n,reuseExisting?1:2);
  assert.equal(database.prepare('SELECT count(*) AS n FROM assistant_owner_intakes WHERE outcome_state=\'routed\'').get().n,reuseExisting?1:0);
});


for(const loseConfirmation of [false,true,'provider_result'])test(`owner-private answer settles without task/Run and restores only positive receipt after restart (lost=${loseConfirmation})`,async t=>{
 const f=fixture(t,{ownsDatabase:false});await f.coordinator.close();f.authority.state='done';
 const sourceId=randomUUID(),accountId=randomUUID(),ownerIdentityId=randomUUID(),key=`telegram-conversation/v1.${'f'.repeat(64)}`;
 const source={id:sourceId,companyId:f.companyId,deviceId:f.identity.deviceId,localAccountId:accountId,projectId:null,
   skillId:'telegram-mtproto',state:'active',revision:0,ownerTaskIntakeAllowed:true,executionVerified:false};
 let clock=Date.now(),poll=0,active=null,intake=null,turns=0,confirms=0,recoveries=0,lose=loseConfirmation===true,verified=0;
 const client={...f.options.client,sourceAccounts:async()=>[source],tasks:async()=>({bindings:[],nextCursor:null}),
   sourceRoutes:async()=>[],ownerIdentities:async()=>({bindingRevision:'a'.repeat(64),identities:[{provider:'telegram',bindingId:ownerIdentityId,externalUserId:'123'}]}),
   beginSourceIntake:async input=>{intake??={schemaVersion:1,id:input.intakeId,companyId:f.companyId,sourceId,sourceRevision:0,
     eventId:input.eventId,threadId:input.threadId,state:'leased',leaseExpiresAt:new Date(clock+1800000).toISOString(),
     taskId:null,receiptId:null,execution:f.execution.configuration,readConfirmed:false};return structuredClone(intake);},
   readSourceIntake:async()=>structuredClone(intake),
   confirmOwnerReply:async input=>{confirms++;assert.equal(input.receiptId,intake.receiptId);
     if(lose){lose=false;throw Object.assign(new Error('synthetic lost confirm'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});}
     intake.state='replied';return structuredClone(intake);}};
 const native={...f.options.native,run:async(input,options)=>{
   assert.ok(input.intakeContext);assert.equal(input.taskContext,undefined);turns++;options.startInvocation();
   intake.state='reply_pending';intake.receiptId=randomUUID();intake.ownerPrivateRead=true;intake.readConfirmed=true;
   const inbox=createAssistantInbox({database:f.database});inbox.startOwnerReply(intake.id,intake.receiptId);
   if(loseConfirmation!=='provider_result')inbox.confirmOwnerReply(intake.id,{receiptId:intake.receiptId,messageId:91});
   const result={state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};
   f.deliveries.set(input.deliveryId,result);if(loseConfirmation==='provider_result')throw Object.assign(new Error(),{code:'ASSISTANT_OWNER_REPLY_UNCERTAIN'});return result;},
   readOwnerReply:async(thread,delivery,locator)=>{assert.equal(thread,intake.threadId);assert.equal(locator.intakeId,intake.id);assert.equal(f.deliveries.get(delivery).state,'completed');return 'Synthetic answer';}};
 const options={...f.options,client,native,now:()=>clock,verifyOwnerReply:async input=>{verified++;assert.equal(input.candidateMessageId,91);assert.equal(input.replyText,'Synthetic answer');return {receiptId:intake.receiptId,messageId:91};},onBusinessConfirmed:()=>{recoveries++;},passHost:{readActivePass:async()=>active,
   activatePass:async pass=>{assert.equal(active,null);active=pass;},releasePass:async outcome=>{
     assert.equal(outcome.state,'replied');assert.equal(outcome.id,active.passId);active=null;}},
   workspaceForIntake:async()=>process.cwd(),readSourceMonitor:async()=>({schemaVersion:1,baselineOnly:poll===0,
     nextCursor:String(poll++),hasMore:false,events:poll===1?[]:[{id:'message:123:8',revision:'b'.repeat(64),
       conversationKey:key,kind:'new',outgoing:false,attention:'direct',forwarded:false,viaBot:false,senderNamespace:'telegram_user_id',senderUserId:'123'},...(poll>=3?[{id:'message:123:91',revision:'c'.repeat(64),conversationKey:key,kind:'new',outgoing:true,attention:'none',forwarded:false,viaBot:false,senderNamespace:'telegram_user_id',senderUserId:'456'}]:[])]})};
 let coordinator=createAssistantCoordinator(options);t.after(async()=>{await coordinator.close();f.database.close();});
 await coordinator.pollOnce();clock+=300001;await coordinator.pollOnce();
 if(loseConfirmation){
   await assert.rejects(coordinator.workOnce(),loseConfirmation==='provider_result'?/OWNER_REPLY_UNCERTAIN/:/TRANSPORT_UNAVAILABLE/);assert.ok(active);assert.equal(turns,1);
   await coordinator.close();coordinator=createAssistantCoordinator(options);
   if(loseConfirmation==='provider_result'){clock+=300001;await coordinator.pollOnce();}
 }
 await coordinator.workOnce();assert.equal(intake.state,'replied');assert.equal(active,null);assert.equal(turns,1);
 assert.equal(confirms,loseConfirmation===true?2:1);assert.equal(verified,loseConfirmation==='provider_result'?1:0);
 assert.equal(recoveries,1,'only the durably settled positive reply can clear the SAME independent health latch');
 const row=f.database.prepare('SELECT state,settled,outcome_state,reply_message_id FROM assistant_owner_intakes').get();
 assert.deepEqual({...row},{state:'complete',settled:1,outcome_state:'replied',reply_message_id:91});
 assert.equal(f.database.prepare('SELECT count(*) AS n FROM assistant_inbox_deliveries').get().n,0,'no task delivery or fake business pass');
 assert.equal(f.passes.size,0,'ordinary task pass creator is never called');
 await coordinator.close();coordinator=createAssistantCoordinator(options);await coordinator.workOnce();assert.equal(turns,1);
 assert.equal(f.database.prepare('SELECT sum(processed)+sum(acked) AS n FROM assistant_inbox_events').get().n,0,'reply evidence is not a blanket read ACK');
 let ackCalls=0;await coordinator.close();
 coordinator=createAssistantCoordinator({...options,acknowledgeSource:async input=>{
   ackCalls++;assert.equal(input.verifyOnly,false);assert.equal(input.references.length,1);
   assert.equal(input.references[0].intakeId,intake.id);assert.equal(input.references[0].originalEventId,intake.eventId);
   assert.equal(Object.hasOwn(input.references[0],'taskId'),false);
   input.assertReferences();input.beforeInvoke();return {acknowledged:true,notAttempted:false};
 }});
 await coordinator.pollOnce();
 assert.equal(ackCalls,1,'native model-read evidence reconciles an already-replied legacy DM after upgrade');
 assert.equal(f.database.prepare('SELECT sum(processed) n FROM assistant_inbox_events').get().n,0);
 assert.equal(f.database.prepare('SELECT sum(acked) n FROM assistant_inbox_events').get().n,1);
 await coordinator.pollOnce();assert.equal(ackCalls,1,'a positive committed read ACK is not repeated');

});

for(const scenario of ['completed','failed','active','missing_turn','attempted','lost_settlement','unknown_not_committed'])test(`expired owner reply intent preserves no-replay across SQLite reopen: ${scenario}`,async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-no-send-'));
 const file=path.join(directory,'inbox.sqlite');let database=new DatabaseSync(file),coordinator;
 const f=fixture(t,{database,ownsDatabase:false});await f.coordinator.close();
 const sourceId=randomUUID(),accountId=randomUUID(),ownerIdentityId=randomUUID(),key=`telegram-conversation/v1.${'e'.repeat(64)}`;
 const source={id:sourceId,companyId:f.companyId,deviceId:f.identity.deviceId,localAccountId:accountId,projectId:null,
  skillId:'telegram-mtproto',state:'active',revision:0,ownerTaskIntakeAllowed:true};
 let clock=Date.now(),poll=0,active=null,intake=null,turns=0,settlements=0,business=0;
 const client={...f.options.client,tasks:async()=>({bindings:[],nextCursor:null}),sourceAccounts:async()=>[source],sourceRoutes:async()=>[],
  ownerIdentities:async()=>({bindingRevision:'a'.repeat(64),identities:[{provider:'telegram',bindingId:ownerIdentityId,externalUserId:'123'}]}),
  beginSourceIntake:async input=>{intake??={schemaVersion:1,id:input.intakeId,companyId:f.companyId,sourceId,sourceRevision:0,
   eventId:input.eventId,threadId:input.threadId,state:'leased',leaseExpiresAt:new Date(clock+1800000).toISOString(),
   taskId:null,receiptId:null,execution:f.execution.configuration,readConfirmed:false};return structuredClone(intake);},
  readSourceIntake:async()=>structuredClone(intake),
  confirmOwnerReply:async()=>assert.fail('an unobserved reply is never positive delivery'),
  abandonUnattemptedOwnerReply:async input=>{
   settlements++;assert.deepEqual(input,{intakePass:{companyId:f.companyId,sourceId,intakeId:intake.id},receiptId:intake.receiptId});
   const row=createAssistantInbox({database}).ownerIntake(intake.id);
   assert.equal(row.state,'uncertain');assert.equal(row.reply_receipt_id,null);assert.equal(row.reply_message_id,null);
   assert.equal(row.reply_abandon_receipt_id,intake.receiptId,'durable fence precedes the native request');
   assert.throws(()=>createAssistantInbox({database}).startOwnerReply(intake.id,intake.receiptId),{code:'ASSISTANT_INBOX_CONFLICT'},
    'a late stale provider callback cannot cross the local send fence');
   if(scenario==='unknown_not_committed')throw Object.assign(Error('synthetic unknown HTTP outcome'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
   intake.state='reply_abandoned';
   if(scenario==='lost_settlement')throw Object.assign(Error('synthetic lost HTTP result'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
   return structuredClone(intake);
  }};
 const native={...f.options.native,run:async(input,options)=>{
  turns++;options.startInvocation();Object.assign(intake,{state:'reply_pending',receiptId:randomUUID(),ownerPrivateRead:true,readConfirmed:true});
  if(scenario==='attempted')createAssistantInbox({database}).startOwnerReply(intake.id,intake.receiptId);
  const result={state:'completed',turnId:randomUUID(),receipt:`codex:${input.threadId}:${randomUUID()}`};
  f.deliveries.set(input.deliveryId,result);return result;
 }};
 const options={...f.options,client,native,now:()=>clock,onBusinessConfirmed:()=>{business++;},passHost:{readActivePass:async()=>active,
  activatePass:async pass=>{assert.equal(active,null);active=pass;},releasePass:async outcome=>{
   assert.equal(outcome.state,'reply_abandoned');assert.equal(outcome.id,active.passId);assert.equal(outcome.receiptId,intake.receiptId);active=null;
  }},workspaceForIntake:async()=>directory,readSourceMonitor:async()=>({schemaVersion:1,baselineOnly:poll===0,nextCursor:String(poll++),hasMore:false,
   events:poll===1?[]:[{id:'message:123:8',revision:'b'.repeat(64),conversationKey:key,kind:'new',outgoing:false,attention:'direct',
    forwarded:false,viaBot:false,senderNamespace:'telegram_user_id',senderUserId:'123'}]})};
 coordinator=createAssistantCoordinator({...options,database});
 try{
  await coordinator.pollOnce();clock+=300001;await coordinator.pollOnce();
  await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_OWNER_REPLY_UNCERTAIN'});
  assert.equal(turns,1);assert.ok(active);assert.equal(settlements,0,'terminal work alone cannot shorten the native lease');
  createAssistantInbox({database}); // Complete the existing conversation-key backfill before the reopen comparison.
  const before={...database.prepare('SELECT * FROM assistant_owner_intakes').get()},pass=structuredClone(active);
  clock+=31*60000;
  const marker=f.deliveries.get(before.delivery_id);
  if(scenario==='active')marker.state='running';
  if(scenario==='failed')marker.state='failed';
  if(scenario==='missing_turn')delete marker.turnId;
  await coordinator.close();database.close();database=new DatabaseSync(file);coordinator=createAssistantCoordinator({...options,database});
  let updates=0;
  assert.equal(await coordinator.updateRuntimeAtBoundary(async()=>{updates++;assert.equal(await coordinator.workOnce(),null);}),!['active','missing_turn'].includes(scenario));
  assert.equal(updates,!['active','missing_turn'].includes(scenario)?1:0);
  assert.deepEqual({...database.prepare('SELECT * FROM assistant_owner_intakes').get()},before,'code maintenance cannot settle or reset the intake');
  assert.deepEqual(active,pass);
  if(scenario==='completed'){
   await assert.rejects(coordinator.updateRuntimeAtBoundary(async()=>{active={...active,deliveryId:randomUUID()};}),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
   active=structuredClone(pass); // Restore only this synthetic in-memory host fixture after checking the immutable guard.
  }
  if(['active','missing_turn','attempted'].includes(scenario)){
   await coordinator.workOnce().catch(error=>assert.equal(error.code,'ASSISTANT_OWNER_REPLY_UNCERTAIN'));
   assert.equal(settlements,0);assert.deepEqual(active,pass);
   assert.deepEqual({...database.prepare('SELECT * FROM assistant_owner_intakes').get()},before);
  }else if(scenario==='unknown_not_committed'){
   await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
   await coordinator.close();database.close();database=new DatabaseSync(file);coordinator=createAssistantCoordinator({...options,database});
   await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_OWNER_REPLY_UNCERTAIN'});
   assert.equal(settlements,1,'unknown negative settlement is read back, never automatically attempted again');
   assert.deepEqual(active,pass);assert.equal(intake.state,'reply_pending');
   const row=database.prepare('SELECT state,reply_abandon_receipt_id,reply_receipt_id FROM assistant_owner_intakes').get();
   assert.deepEqual({...row},{state:'uncertain',reply_abandon_receipt_id:intake.receiptId,reply_receipt_id:null});
  }else{
   if(scenario==='lost_settlement'){
    await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});assert.ok(active);
    await coordinator.close();database.close();database=new DatabaseSync(file);coordinator=createAssistantCoordinator({...options,database});
   }
   await coordinator.workOnce();assert.equal(settlements,1);assert.equal(active,null);assert.equal(intake.state,'reply_abandoned');
   const row=database.prepare('SELECT state,settled,outcome_state,reply_receipt_id,reply_message_id,reply_abandon_receipt_id FROM assistant_owner_intakes').get();
   assert.deepEqual({...row},{state:'complete',settled:1,outcome_state:'reply_abandoned',reply_receipt_id:null,reply_message_id:null,reply_abandon_receipt_id:intake.receiptId});
   await coordinator.workOnce();assert.equal(settlements,1);assert.equal(turns,1);
  }
  assert.equal(business,0,'negative settlement cannot clear the independent business health latch');
  assert.equal(database.prepare('SELECT count(*) n FROM assistant_inbox_deliveries').get().n,0);
  assert.equal(database.prepare('SELECT sum(processed)+sum(acked) n FROM assistant_inbox_events').get().n,0);
 }finally{await coordinator.close();database.close();await fs.rm(directory,{recursive:true,force:true});}
});

for(const firstState of ['policy_blocked','waiting_owner','unknown_provision','unknown_provision_no_thread',
  'created_revoked','created_changed','created_denied','created_network'])test(`${firstState} owner intake retains its event while another company intake and ordinary task proceed`,async t=>{
  const f=fixture(t);await f.coordinator.close();
  const companyB=randomUUID(),memberB=randomUUID(),taskB=randomUUID(),bindingB=randomUUID(),ownerId=randomUUID();
  const second={id:bindingB,taskId:taskB,state:'accepted',revision:0},account=randomUUID(),receipts=new Map();
  f.execution.state='policy_blocked';
  const execution={...f.execution.configuration};
  f.options.client.companies=async()=>[{companyId:f.companyId,memberId:f.memberId,execution:f.execution},
    {companyId:companyB,memberId:memberB,execution:{state:'ready',configuration:execution}}];
  f.options.client.tasks=async id=>({bindings:[id===companyB?second:f.authority],nextCursor:null});
  f.options.client.task=async id=>{
    if(id===f.companyId&&['created_denied','created_network'].includes(firstState))throw Object.assign(new Error('fixture'),
      {code:firstState==='created_denied'?'ASSISTANT_ACCESS_DENIED':'ASSISTANT_TRANSPORT_UNAVAILABLE',status:firstState==='created_denied'?403:503});
    return {...(id===companyB?second:f.authority),execution:id===companyB?{state:'ready',configuration:execution}:f.execution};
  };
  if(firstState==='created_revoked')f.authority.state='revoked';
  if(firstState==='created_changed')f.authority.revision=1;
  const sources=[f.companyId,companyB].map(companyId=>({id:randomUUID(),companyId,deviceId:f.identity.deviceId,
    localAccountId:account,projectId:null,skillId:'telegram-mtproto',state:'active',revision:0,ownerTaskIntakeAllowed:true}));
  f.options.client.sourceAccounts=async companyId=>sources.filter(row=>row.companyId===companyId);
  f.options.client.ownerIdentities=async()=>({bindingRevision:'a'.repeat(64),identities:[{provider:'telegram',bindingId:ownerId,externalUserId:'123'}]});
  f.options.client.beginSourceIntake=async input=>{assert.equal(input.companyId,companyB);
    const value={schemaVersion:1,id:input.intakeId,companyId:companyB,sourceId:input.sourceId,sourceRevision:0,
      eventId:input.eventId,threadId:input.threadId,state:'leased',leaseExpiresAt:'2099-01-01T00:00:00.000Z',
      taskId:null,receiptId:null,execution,readConfirmed:false};receipts.set(input.intakeId,value);return value;};
  let firstReads=0;
  f.options.client.readSourceIntake=async input=>{if(input.companyId===f.companyId)firstReads++;return receipts.get(input.intakeId);};
  f.options.client.sourceRoutes=async()=>{throw new Error('invalid created binding must never reach route/ACK');};
  let active=null,intakeRuns=0;
  f.options.passHost={readActivePass:async()=>active,activatePass:async pass=>{assert.equal(active,null);active=pass;},
    releasePass:async receipt=>{assert.equal(receipt.id,active.passId);active=null;}};
  f.options.workspaceForIntake=async()=>process.cwd();
  f.options.native.run=async(input,options)=>{assert.equal(input.intakeContext.companyId,companyB);options.startInvocation();intakeRuns++;
    const value=receipts.get(input.intakeContext.intakeId);Object.assign(value,{state:'ignored',receiptId:randomUUID(),readConfirmed:true});
    const result={state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};f.deliveries.set(input.deliveryId,result);return result;};
  const inbox=createAssistantInbox({database:f.database,now:f.options.now});
  for(const [index,row]of sources.entries()){
    const source={...f.identity,companyId:row.companyId,provider:'telegram',accountId:account,bindingId:row.id};delete source.deviceId;
    inbox.register(source);inbox.observeExternalSourceRevision(source,0);
    const poll=inbox.claimPoll(source);
    inbox.commitPage(source,{...poll,nextCursor:'1',hasMore:false,events:[{id:`message:123:${index+1}`,revision:'a'.repeat(64),
      taskId:null,wake:false,providerWake:true,ownerIdentityId:ownerId,conversationKey:`telegram-conversation/v1.${'b'.repeat(64)}`}]});
    f.advance(1);
  }
  let recovering=null;
  if(firstState==='waiting_owner'||firstState.startsWith('unknown_provision')||firstState.startsWith('created_')){
    const pending=inbox.ownerIntakes().find(row=>row.scope.companyId===f.companyId);
    inbox.prepareOwnerIntake(pending.id);inbox.startOwnerIntakeProvision(pending.id);
    if(firstState!=='unknown_provision_no_thread')inbox.bindOwnerIntakeThread(pending.id,randomUUID());
    if(firstState.startsWith('unknown_provision')){recovering=inbox.ownerIntake(pending.id);inbox.deferOwnerIntake(pending.id);}
    else{inbox.readyOwnerIntake(pending.id);inbox.startOwnerIntake(pending.id);
    const row=inbox.ownerIntake(pending.id),receiptId=randomUUID(),state=firstState.startsWith('created_')?'created':'waiting_owner';
    inbox.finishOwnerIntake(row.id,{state,receiptId});
    receipts.set(row.id,{schemaVersion:1,id:row.id,companyId:f.companyId,sourceId:row.scope.bindingId,sourceRevision:0,
      eventId:row.original_event_id,threadId:row.thread_id,state,leaseExpiresAt:'2099-01-01T00:00:00.000Z',
      taskId:state==='created'?f.taskId:null,receiptId,execution,readConfirmed:true,
      ...(state==='created'?{route:{id:randomUUID(),bindingId:f.authority.id,bindingRevision:0}}:{})});
    f.advance(300000); // The oldest unanswered/closed receipt is due on this worker.
    }
  }
  let recoveryReads=0;const read=f.options.native.readDelivery;
  f.options.native.readDelivery=async(thread,id,options)=>{if(id===recovering?.provision_id)recoveryReads++;return read(thread,id,options);};
  const coordinator=createAssistantCoordinator(f.options);try{await coordinator.pollOnce();
  if(recovering){
    assert.equal((await coordinator.workOnce()).state,'blocked');assert.equal(intakeRuns,0);assert.equal(f.counts().provisions,0);
    assert.equal(inbox.ownerIntake(recovering.id).native_started,1,'policy change cannot erase the original unknown invocation');
    assert.equal(recoveryReads,recovering.thread_id?1:0);
    if(!recovering.thread_id)return; // No read-back target means no automatic replacement chat.
    f.deliveries.set(recovering.provision_id,{state:'completed',threadId:recovering.thread_id,receipt:`codex:${recovering.thread_id}:${randomUUID()}`});
  }
  assert.equal((await coordinator.workOnce()).kind,'source_intake');assert.equal(intakeRuns,1);assert.equal(active,null);
  const retained=inbox.ownerIntakes().find(row=>row.scope.companyId===f.companyId);
  assert.equal(retained.state,firstState==='waiting_owner'?'waiting_owner':firstState.startsWith('created_')?'complete':recovering?'ready':'pending');
  assert.equal(retained.native_started,firstState==='waiting_owner'||firstState.startsWith('created_')?1:0);
  assert.equal(typeof retained.thread_id,firstState==='waiting_owner'||firstState.startsWith('created_')||recovering?'string':'object');
  if(recovering)assert.equal(recoveryReads,2,'only exact positive read-back permits the other company to continue');
  assert.ok(retained.next_check_at>0);
  if(firstState.startsWith('created_')){
    assert.equal(firstReads,1,'positive created receipt with lost binding is deferred once, never recreated');
    assert.ok(f.notifications.some(value=>value.code===(firstState==='created_denied'?'ASSISTANT_ACCESS_DENIED'
      :firstState==='created_network'?'ASSISTANT_TRANSPORT_UNAVAILABLE':'ASSISTANT_INTAKE_CHANGED')),'typed ACL/transport cause survives the shared followup');
    assert.equal(retained.settled,0,'inaccessible positive receipt remains available for later exact reconciliation');
  }
  assert.equal((await coordinator.workOnce()).kind,'provision');
  assert.equal(coordinator.status().length,1);assert.equal(coordinator.status()[0].companyId,companyB);
  assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE source_key=?').get(retained.source_key).processed,0);
  }finally{await coordinator.close();}
});


for(const nativeState of ['failed','completed','unknown','not_started'])test(`positive native cancellation dominates ${nativeState} owned turn and releases only its exact receipt`,async t=>{
 const f=fixture(t);await f.coordinator.close();const sourceId=randomUUID(),accountId=randomUUID(),ownerId=randomUUID();
 const row={id:sourceId,companyId:f.companyId,deviceId:f.identity.deviceId,localAccountId:accountId,projectId:null,
  skillId:'telegram-mtproto',state:'active',revision:0,ownerTaskIntakeAllowed:true};let outcome,active=null,stopped=false;
 f.options.client.companies=async()=>[{companyId:f.companyId,memberId:f.memberId,execution:f.execution}];
 f.options.client.tasks=async()=>({bindings:[],nextCursor:null});f.options.client.sourceAccounts=async()=>[row];
 f.options.client.ownerIdentities=async()=>({bindingRevision:'a'.repeat(64),identities:[{provider:'telegram',bindingId:ownerId,externalUserId:'123'}]});
 f.options.client.beginSourceIntake=async input=>(outcome={schemaVersion:1,id:input.intakeId,companyId:f.companyId,sourceId,sourceRevision:0,
  eventId:input.eventId,threadId:input.threadId,state:'leased',leaseExpiresAt:'2099-01-01T00:00:00.000Z',taskId:null,receiptId:null,
  execution:f.execution.configuration,readConfirmed:false});
 f.options.client.readSourceIntake=async()=>structuredClone(outcome);
 f.options.passHost={readActivePass:async()=>active,activatePass:async value=>{active=value;},
  releasePass:async value=>{assert.equal(value.id,active.passId);assert.equal(value.receiptId,outcome.receiptId);active=null;}};
 f.options.workspaceForIntake=async()=>process.cwd();f.options.watchIntervalMs=100;
 f.options.native.run=async(input,options)=>{if(nativeState!=='not_started')options.startInvocation();Object.assign(outcome,{state:'cancelled',receiptId:randomUUID()});
  await new Promise(resolve=>options.signal.addEventListener('abort',()=>{stopped=true;resolve();},{once:true}));
  if(!['unknown','not_started'].includes(nativeState))f.deliveries.set(input.deliveryId,{state:nativeState,receipt:`codex:${input.threadId}:${randomUUID()}`});
  return {state:nativeState==='unknown'?'failed':nativeState};};
 const inbox=createAssistantInbox({database:f.database,now:f.options.now}),source={origin:f.identity.origin,assistantId:f.identity.assistantId,
  companyId:f.companyId,provider:'telegram',accountId,bindingId:sourceId};
 inbox.register(source);inbox.observeExternalSourceRevision(source,0);
 inbox.commitPage(source,{...inbox.claimPoll(source),nextCursor:'1',hasMore:false,events:[{id:'message:123:1',revision:'a'.repeat(64),
  taskId:null,wake:false,providerWake:true,ownerIdentityId:ownerId,conversationKey:`telegram-conversation/v1.${'a'.repeat(64)}`}]});
 const coordinator=createAssistantCoordinator(f.options);try{
  await coordinator.pollOnce();assert.equal((await coordinator.workOnce()).state,nativeState==='unknown'?'blocked':'cancelled');assert.equal(stopped,true);
  if(nativeState==='unknown'){
    assert.ok(active,'an aborted adapter is not a native terminal marker');
    const original=inbox.ownerIntake(active.passId);assert.equal(original.state,'uncertain');
    assert.equal((await coordinator.workOnce()).state,'blocked');
    f.deliveries.set(original.delivery_id,{state:'failed',receipt:`codex:${original.thread_id}:${randomUUID()}`});
    assert.equal(await coordinator.workOnce(),null,'only the exact native terminal read-back releases cancellation');
  }
  assert.equal(active,null);
  if(nativeState==='not_started')assert.equal(f.deliveries.size,1,'only the completed tool-free provision exists, no model turn invented');
  const closed=f.database.prepare('SELECT state,outcome_state,outcome_receipt FROM assistant_owner_intakes').get();
  assert.equal(closed.state,'complete');assert.equal(closed.outcome_state,'cancelled');assert.equal(closed.outcome_receipt,outcome.receiptId);
  assert.equal(await coordinator.workOnce(),null);assert.equal(f.counts().provisions,1,'cancelled original is not provisioned again');
  assert.deepEqual({...f.database.prepare('SELECT processed,acked FROM assistant_inbox_events').get()},{processed:0,acked:0});
 }finally{await coordinator.close();}
});


for(const recovery of ['source_paused','lease_expired','release_pending'])test(`${recovery} after restart retains the original pass until exact native terminal read-back`,async t=>{
  const f=fixture(t);await f.coordinator.close();
  const companyA=randomUUID(),memberA=randomUUID(),sourceId=randomUUID(),accountId=randomUUID(),ownerId=randomUUID();
  const source={origin:f.identity.origin,assistantId:f.identity.assistantId,companyId:companyA,provider:'telegram',accountId,bindingId:sourceId};
  const sourceRow={id:sourceId,companyId:companyA,deviceId:f.identity.deviceId,localAccountId:accountId,projectId:null,
    skillId:'telegram-mtproto',state:recovery==='source_paused'?'paused':'active',revision:0,ownerTaskIntakeAllowed:true};
  f.options.client.companies=async()=>[{companyId:companyA,memberId:memberA,execution:f.execution},
    {companyId:f.companyId,memberId:f.memberId,execution:f.execution}];
  f.options.client.tasks=async companyId=>({bindings:companyId===f.companyId?[f.authority]:[],nextCursor:null});
  f.options.client.sourceAccounts=async companyId=>companyId===companyA?[sourceRow]:[];
  f.options.workspaceForIntake=async()=>process.cwd();
  const inbox=createAssistantInbox({database:f.database,now:f.options.now});
  inbox.register(source);inbox.observeExternalSourceRevision(source,0);
  inbox.commitPage(source,{...inbox.claimPoll(source),nextCursor:'1',hasMore:false,events:[{id:'message:123:1',revision:'a'.repeat(64),
    taskId:null,wake:false,providerWake:true,ownerIdentityId:ownerId,conversationKey:`telegram-conversation/v1.${'a'.repeat(64)}`}]});
  let row=inbox.ownerIntakes()[0];inbox.prepareOwnerIntake(row.id);inbox.startOwnerIntakeProvision(row.id);
  inbox.bindOwnerIntakeThread(row.id,randomUUID());inbox.readyOwnerIntake(row.id);inbox.startOwnerIntake(row.id);
  inbox.uncertainOwnerIntake(row.id);row=inbox.ownerIntake(row.id);
  let active={schemaVersion:1,kind:'source_intake',assistantId:f.identity.assistantId,deviceId:f.identity.deviceId,companyId:companyA,
    sourceId,sourceRevision:0,passId:row.id,deliveryId:row.delivery_id,eventId:row.original_event_id,threadId:row.thread_id};
  let outcome={schemaVersion:1,id:row.id,companyId:companyA,sourceId,sourceRevision:0,eventId:row.original_event_id,
    threadId:row.thread_id,state:'leased',leaseExpiresAt:new Date(f.options.now()-1).toISOString(),taskId:null,receiptId:null,
    execution:f.execution.configuration,readConfirmed:true};
  if(recovery==='release_pending'){
    Object.assign(outcome,{state:'cancelled',receiptId:randomUUID()});inbox.finishOwnerIntake(row.id,outcome);
  }
  let terminal=false,nativeReads=0,cancellations=0,releases=0;
  f.options.native.readDelivery=async(thread,id)=>{
    assert.equal(thread,row.thread_id);assert.equal(id,row.delivery_id);nativeReads++;
    return terminal?{state:'failed',receipt:`codex:${thread}:${randomUUID()}`}:{state:'running'};
  };
  f.options.client.readSourceIntake=async()=>structuredClone(outcome);
  f.options.client.cancelSourceIntake=async()=>{cancellations++;Object.assign(outcome,{state:'cancelled',receiptId:outcome.receiptId??randomUUID()});return structuredClone(outcome);};
  f.options.passHost={readActivePass:async()=>active,activatePass:async()=>{throw new Error('old pass must not be replaced');},
    releasePass:async value=>{assert.equal(value.id,row.id);assert.equal(value.receiptId,outcome.receiptId);assert.equal(terminal,true);releases++;active=null;}};
  let coordinator=createAssistantCoordinator(f.options);
  try{
    await coordinator.pollOnce();assert.equal((await coordinator.workOnce()).state,'blocked');
    assert.equal(f.counts().provisions,0);assert.equal(releases,0);assert.equal(active.passId,row.id);
    assert.equal(inbox.ownerIntake(row.id).state,recovery==='release_pending'?'complete':'uncertain');
    assert.equal(nativeReads,1);assert.equal(cancellations,recovery==='release_pending'?0:1);
    // A fresh coordinator sees the SAME positive backend cancellation, but it
    // still cannot substitute that domain receipt for the original live turn.
    await coordinator.close();coordinator=createAssistantCoordinator(f.options);
    assert.equal((await coordinator.workOnce()).state,'blocked');assert.equal(releases,0);assert.equal(f.counts().provisions,0);
    if(recovery==='lease_expired')assert.equal(cancellations,1,'the committed cancellation survives the restart');
    terminal=true;
    assert.equal((await coordinator.workOnce()).kind,'provision','only terminal read-back releases unrelated task work');
    assert.equal(releases,1);assert.equal(active,null);assert.equal(f.counts().provisions,1);
    const closed=inbox.ownerIntake(row.id);assert.equal(closed.state,'complete');assert.equal(closed.outcome_state,'cancelled');
    assert.equal(closed.outcome_receipt,outcome.receiptId);
    assert.deepEqual({...f.database.prepare('SELECT processed,acked FROM assistant_inbox_events WHERE event_key=?').get(row.event_key)},
      {processed:0,acked:0});
  }finally{await coordinator.close();}
});


for(const provider of ['telegram','email','max'])test(`${provider} first outgoing correlation hint cannot automatically assign a future reply`,async t=>{
  const f=await externalFixture(t),key=`${provider}-conversation/v1.${'f'.repeat(64)}`;
  f.row.skillId={telegram:'telegram-mtproto',email:'email-imap-smtp',max:'max-web'}[provider];
  if(provider==='max')f.row.maxChatUrl='https://web.max.ru/123';
  let bound=null,sends=0,replies=0;
  f.options.client.sourceRoutes=async input=>bound&&(input.routeIds?.includes(bound.id)||input.conversationKeys?.includes(key))?[bound]:[];
  const observer=createAssistantOutgoingConversationObserver({identity:f.identity,client:f.options.client,
    host:{readActivePass:async()=>f.activePass()},now:f.options.now});
  try{
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    const threadId=f.coordinator.status()[0].threadId;
    f.options.native.run=async(input,options)=>{
      assert.equal(input.threadId,threadId);options.startInvocation();
      if(!bound){
        const ticket=await observer.prepare({artifact:{skillId:f.row.skillId},executionContext:{companyId:f.companyId,projectId:null,account:{id:f.row.localAccountId}},
          runtimeArguments:['send','--chat',provider==='max'?f.row.maxChatUrl:'123','--conversation-reference']});
        sends++;
        const response=await observer.project(ticket,{stdout:JSON.stringify({sent:true,conversationReference:{available:true,conversationKey:key}})});
        const hint=JSON.parse(response.stdout).assistantSourceConversation;
        assert.equal(hint.state,'ready');assert.deepEqual(hint.candidates,[{sourceId:f.row.id,sourceRevision:0}]);
        // Runtime fixture stands in for the ALREADY separately PG-tested native
        // bind: only its exact provider/native coordinates enter this route.
        bound={id:randomUUID(),sourceId:hint.candidates[0].sourceId,sourceRevision:0,conversationKey:hint.conversationKey,
          bindingId:f.bindingId,bindingRevision:0,taskId:f.taskId};
      }else{
        replies++;assert.equal(input.taskContext.sourceReferences.length,1);
        assert.equal(input.taskContext.sourceReferences[0].conversationKey,key);
      }
      const result={state:'completed',receipt:`codex:${threadId}:${randomUUID()}`};f.deliveries.set(input.deliveryId,result);return result;
    };
    f.events.push({id:randomUUID(),revision:'first-outgoing',taskId:f.taskId,wake:true});f.advance(300000);
    await f.coordinator.pollOnce();await f.coordinator.workOnce();assert.equal(sends,1);assert.ok(bound);
    f.read(async()=>({schemaVersion:1,baselineOnly:false,nextCursor:'reply',hasMore:false,channelsToSync:[],unresolvedDeletionIds:[],
      events:[{id:provider==='email'?'uid:17:11':'message:123:5',revision:'a'.repeat(64),kind:'new',outgoing:false,attention:'direct',conversationKey:key}]}));
    f.advance(300000);await f.coordinator.pollOnce();await f.coordinator.workOnce();
    assert.equal(replies,0);assert.equal(sends,1);assert.equal(f.counts().provisions,1);
    assert.equal(f.coordinator.status()[0].threadId,threadId);
    assert.equal(f.inbox.claimAcknowledgements(f.scope()),null,'route/hint is not read or processing proof');
  }finally{await f.coordinator.close();}
});

for(const provider of ['telegram','email','max'])for(const partitioned of [false,true])
for(const interrupted of provider==='telegram'&&partitioned?[false,true]:[false])test(`${provider} existing-task triage ${interrupted?'after native interruption ':''}${partitioned?'partitions one conversation between two tasks and ignored originals':'retains legacy single-task results'} without ACK`,async t=>{
  const database=new DatabaseSync(':memory:');let clock=Date.now(),active=null,provisions=0,triageTurns=0,wait=true;
  const identity={origin:'https://assistant.test',assistantId:randomUUID(),deviceId:randomUUID()},companyId=randomUUID(),memberId=randomUUID();
  const sourceId=randomUUID(),accountId=randomUUID(),taskId=randomUUID(),bindingId=randomUUID(),key=`${provider}-conversation/v1.${'8'.repeat(64)}`;
  const otherTaskId=randomUUID(),otherBindingId=randomUUID();
  const skillId={telegram:'telegram-mtproto',email:'email-imap-smtp',max:'max-web'}[provider];
  const execution={modelId:'gpt-6.1-sol',effortLevel:'high',revision:1};
  const source={id:sourceId,companyId,deviceId:identity.deviceId,localAccountId:accountId,projectId:null,skillId,state:'active',revision:0,
    ...(provider==='max'?{maxChatUrl:'https://web.max.ru/123'}:{})};
  const intake=new Map(),markers=new Map(),begins=[];
  const client={identity,heartbeat:async()=>{},companies:async()=>[{companyId,memberId,execution:{state:'ready',configuration:execution}}],
    tasks:async()=>({bindings:[{id:bindingId,taskId,state:'accepted',revision:0}],nextCursor:null}),
    task:async(_company,requested)=>({id:requested===otherTaskId?otherBindingId:bindingId,taskId:requested,state:'accepted',revision:0,execution:{state:'ready',configuration:execution}}),
    poll:async()=>({events:[],nextCursor:'0',hasMore:false}),acknowledge:async()=>({acknowledged:0}),sourceAccounts:async()=>[{...source}],
    sourceRoutes:async input=>input.conversationKeys?[]:[...intake.values()].flatMap(value=>value.routes??(value.route?[{...value.route,taskId}]:[])).filter(route=>input.routeIds.includes(route.id)),
    beginSourceIntake:async input=>{
      begins.push(structuredClone(input));assert.equal(input.kind,'route_existing');assert.equal(input.ownerIdentityId,undefined);
      if(!intake.has(input.intakeId)){
        assert.equal(input.threadId,null);assert.equal(provisions,0,'native company selection precedes tool-free chat');
        intake.set(input.intakeId,{schemaVersion:1,kind:'route_existing',id:input.intakeId,companyId,sourceId,sourceRevision:0,
          eventId:input.eventId,eventIds:input.eventIds,threadId:null,state:'waiting_owner',companySelectionRequired:true,
          leaseExpiresAt:new Date(clock+1800000).toISOString(),taskId:null,receiptId:randomUUID(),readConfirmed:false,execution:null});
      }
      const result=intake.get(input.intakeId);if(input.threadId!==null){assert.equal(wait,false);result.threadId=input.threadId;}
      return structuredClone(result);
    },readSourceIntake:async input=>structuredClone(intake.get(input.intakeId)),
    claimTaskHost:async input=>({bindingId:input.bindingId,provisionId:input.provisionId,threadId:null}),reportSchedule:async input=>({sequence:input.sequence})};
  const native={ready:async()=>true,readDelivery:async(_thread,id)=>markers.get(id)??{state:'uncertain'},
    provision:async(input,options)=>{provisions++;options.startInvocation();const threadId=randomUUID();options.onThreadStarted(threadId);
      const result={state:'completed',threadId,receipt:'fixture-provision'};markers.set(input.deliveryId,result);return result;},
    run:async(input,options)=>{
      if(!input.intakeContext)throw Object.assign(new Error(),{code:'ASSISTANT_FIXTURE_TASK_BOUNDARY'});
      options.startInvocation();triageTurns++;assert.equal(input.intakeContext.intakeKind,'route_existing');
      assert.equal(input.intakeContext.eventIds.length,partitioned?3:2);assert.deepEqual(active.eventIds,input.intakeContext.eventIds);
      const current=intake.get(input.intakeContext.intakeId);Object.assign(current,{state:'routed',taskId,receiptId:randomUUID(),readConfirmed:true,
        route:{id:randomUUID(),sourceId,sourceRevision:0,bindingId,bindingRevision:0,conversationKey:key}});
      if(partitioned){
        const route=current.route,ids=input.intakeContext.eventIds;
        current.routes=[{...route,taskId,eventIds:[ids[0]]},{...route,id:randomUUID(),taskId:otherTaskId,bindingId:otherBindingId,eventIds:[ids[1]]}];
        current.ignoredEventIds=[ids[2]];current.taskId=null;delete current.route;
      }
      const result=interrupted?{state:'uncertain',turnId:randomUUID()}:{state:'completed',receipt:'fixture-triage'};
      markers.set(input.deliveryId,result);return result;
    }};
  const options={database,client,native,passHost:{readActivePass:async()=>active,activatePass:async pass=>{assert.equal(active,null);active=pass;},
    releasePass:async outcome=>{assert.equal(outcome.id,active.passId);active=null;}},workspaceForTask:async()=>process.cwd(),workspaceForIntake:async()=>process.cwd(),
    timeZone:'Europe/Moscow',now:()=>clock};
  let coordinator=createAssistantCoordinator(options);t.after(async()=>{await coordinator.close();database.close();});
  await coordinator.pollOnce();
  const inbox=createAssistantInbox({database,now:()=>clock}),scope={origin:identity.origin,assistantId:identity.assistantId,companyId,provider,accountId,bindingId:sourceId};
  inbox.register(scope);inbox.observeExternalSourceRevision(scope,0);
  const poll=inbox.claimPoll(scope),events=(partitioned?[1,2,3]:[1,2]).map(i=>({id:provider==='email'?`uid:12:${i}`:`message:123:${i}`,revision:String(i).repeat(64),
    taskId:null,wake:false,providerWake:true,conversationKey:key}));
  inbox.commitPage(scope,{...poll,nextCursor:'2',hasMore:false,events});
  inbox.queueExistingTaskIntakes(scope,{sourceRevision:0,eventKeys:inbox.pendingExternalRoutes(scope).map(row=>row.event_key)});
  await coordinator.workOnce();assert.equal(provisions,1,'ordinary accepted task may provision while the source waits');assert.equal(triageTurns,0);assert.equal(active,null);
  const original=inbox.ownerIntakes()[0];assert.equal(original.frozen,1);assert.equal(original.state,'waiting_owner');
  const selected=intake.get(original.id);wait=false;Object.assign(selected,{state:'leased',execution,receiptId:null});delete selected.companySelectionRequired;
  clock+=300001;
  if(interrupted){
    await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_INTAKE_REVIEW_REQUIRED'});
    const pass=structuredClone(active),ids=pass.eventIds,turn=markers.get(pass.deliveryId);
    assert.equal(ids.length,3);
    native.withWriter=async(thread,cwd,check,options)=>{
      assert.equal(thread,pass.threadId);
      assert.deepEqual(options.interruptedDelivery,{deliveryId:pass.deliveryId,turnId:turn.turnId});
      return check(options.signal);
    };
    await coordinator.close();coordinator=createAssistantCoordinator(options);
    await coordinator.workOnce().catch(error=>assert.match(error.code,/BOUNDARY|SETUP_REQUIRED|UNAVAILABLE/u));
    assert.equal(markers.get(pass.deliveryId),turn,'original native status is retained');
  }else assert.equal((await coordinator.workOnce()).kind,'source_intake');assert.equal(triageTurns,1);assert.equal(provisions,interrupted?3:2,'one triage chat and ordinary independent task provisioning');
  assert.equal(begins[0].threadId,null);assert.ok(begins.at(-1).threadId);assert.equal(active,null);
  await coordinator.workOnce().catch(error=>assert.match(error.code,/BOUNDARY|SETUP_REQUIRED|UNAVAILABLE/u));
  if(partitioned)for(let i=0;i<3;i++)await coordinator.workOnce().catch(()=>{});
  const routed=database.prepare('SELECT * FROM assistant_inbox_events WHERE source_key=?').all(original.source_key);
  assert.equal(routed.length,partitioned?3:2);assert.ok(routed.every(row=>row.processed===0&&row.acked===0));
  if(partitioned){assert.deepEqual(new Set(routed.map(row=>row.task_id)),new Set([taskId,otherTaskId,null]));
    assert.equal(routed.filter(row=>row.route_id).length,2);assert.equal(provisions,3,'two permanent task chats and one shared classification chat');
  }else assert.ok(routed.every(row=>row.task_id===taskId&&row.route_id));
  await coordinator.close();coordinator=createAssistantCoordinator(options);
  await coordinator.workOnce().catch(()=>{});assert.equal(triageTurns,1,'restart never reclassifies a frozen original batch');
});

test('complete native inventory chooses one local triage queue per physical account; frozen follow-ups cannot create cross-company questions',async t=>{
 for(const incomplete of [false,true]){
  const database=new DatabaseSync(':memory:');let clock=Date.now(),sequence=1;
  const identity={origin:'https://assistant.test',assistantId:randomUUID(),deviceId:randomUUID()},companies=[randomUUID(),randomUUID()],accountId=randomUUID();
  const rows=companies.map((companyId,index)=>({id:`00000000-0000-4000-8000-00000000000${index+1}`,companyId,deviceId:identity.deviceId,localAccountId:accountId,
    projectId:null,skillId:'telegram-mtproto',state:'active',revision:0}));
  const client={identity,heartbeat:async()=>{},companies:async()=>companies.map(companyId=>({companyId,memberId:randomUUID()})),
    tasks:async()=>({bindings:[],nextCursor:null}),poll:async()=>({events:[],nextCursor:'0',hasMore:false}),acknowledge:async()=>({acknowledged:0}),
    sourceAccounts:async companyId=>{if(incomplete&&companyId===companies[1])throw Object.assign(new Error(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});return rows.filter(row=>row.companyId===companyId);},
    sourceRoutes:async()=>[],beginSourceIntake:async()=>assert.fail('polling must not invoke a model/native intake')};
  const options={database,client,native:{ready:async()=>assert.fail('polling cannot start Codex')},workspaceForTask:async()=>process.cwd(),timeZone:'Europe/Moscow',now:()=>clock,
    readSourceMonitor:async input=>({schemaVersion:1,baselineOnly:false,nextCursor:String(sequence),hasMore:false,
      events:[{id:`message:123:${sequence}`,revision:String(sequence).repeat(64),kind:'new',outgoing:false,attention:'direct',
        conversationKey:`telegram-conversation/v1.${(input.sourceId===rows[0].id?'a':'b').repeat(64)}`}]})};
  const coordinator=createAssistantCoordinator(options);
  try{
    await coordinator.pollOnce();const inbox=createAssistantInbox({database,now:()=>clock});
    if(incomplete){assert.equal(inbox.ownerIntakes().length,0,'partial inventory never becomes a singleton company choice');continue;}
    assert.equal(inbox.ownerIntakes().length,1);const row=inbox.ownerIntakes()[0];assert.equal(row.scope.bindingId,rows[0].id);
    inbox.freezeExistingTaskIntake(row.id);sequence=2;clock+=300001;await coordinator.pollOnce();
    assert.equal(inbox.ownerIntakes().length,1,'second-company scoped key cannot create another follow-up classification');
    assert.equal(inbox.ownerIntake(row.id).eventIds.length,1,'frozen batch remains immutable');
  }finally{await coordinator.close();database.close();}
 }
});


test('MAX complete account sync persists original child seed, seen-elsewhere events and restart dedup in SAME SQLite streams',async t=>{
  const f=await externalFixture(t),chat='77',url='https://web.max.ru/77';f.row.skillId='max-web';
  const position=time=>Buffer.from(JSON.stringify({v:3,scope:'f'.repeat(64),startedAt:time})).toString('base64url');
  try{
    f.read(async source=>{assert.equal(source.chat,undefined);assert.equal(source.cursor,null);return {baselineOnly:true,events:[],
      nextCursor:position(100),initialAccountCursor:position(100),conversationsToSync:[],hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(f.position(),position(100));assert.equal(f.inbox.hasPendingStreams(f.scope()),false);
    f.advance(300000);f.read(async source=>{assert.equal(source.cursor,position(100));return {baselineOnly:true,events:[],nextCursor:position(150),initialAccountCursor:position(100),conversationsToSync:[chat],hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(f.inbox.hasPendingStreams(f.scope()),true);
    await f.restart();f.advance(1);
    f.read(async source=>{assert.equal(source.chat,url);assert.equal(source.initialAccountCursor,position(100));assert.equal(source.initialUnread,undefined);
      assert.equal(source.cursor,null);return {baselineOnly:false,initialAccountBackfill:true,events:[{id:'message:77:11',revision:'a'.repeat(64)}],nextCursor:'native-history-1',hasMore:true};});
    await f.coordinator.pollOnce();await f.restart();f.advance(1);
    f.read(async source=>{assert.equal(source.chat,url);assert.equal(source.cursor,'native-history-1');assert.equal(source.initialAccountCursor,undefined);
      return {baselineOnly:false,events:[{id:'message:77:12',revision:'b'.repeat(64)}],nextCursor:'native-history-2',hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(f.inbox.hasPendingStreams(f.scope()),false);
    // Native account changes, rather than an unread counter, reactivate the
    // exact same stream after a message was read on another device.
    f.advance(300000);f.read(async source=>{assert.equal(source.chat,undefined);assert.equal(source.cursor,position(150));
      return {baselineOnly:true,events:[],nextCursor:position(200),initialAccountCursor:position(150),conversationsToSync:[chat],hasMore:false};});
    await f.coordinator.pollOnce();await f.restart();f.advance(1);
    f.read(async source=>{assert.equal(source.cursor,'native-history-2');assert.equal(source.initialAccountCursor,undefined);
      return {baselineOnly:false,events:[{id:'message:77:12',revision:'b'.repeat(64)},{id:'message:77:13',revision:'c'.repeat(64)}],nextCursor:'native-history-3',hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_events').get().n,3);
    assert.equal(f.database.prepare('SELECT initial_cursor FROM assistant_inbox_streams').get().initial_cursor,position(100));
    assert.ok(f.database.prepare('SELECT task_id,wake,processed,acked FROM assistant_inbox_events').all().every(r=>r.task_id===null&&!r.wake&&!r.processed&&!r.acked));
    assert.equal(f.counts().runs,0);assert.equal(f.counts().acks,0);
  }finally{await f.coordinator.close();}
});

test('MAX partial inventory, wrong child seed or paused registration cannot advance account or child cursor',async t=>{
  const f=await externalFixture(t);f.row.skillId='max-web';
  try{
    for(const result of [{baselineOnly:false,events:[],nextCursor:'bad',hasMore:false},
      {baselineOnly:true,events:[],nextCursor:'bad',initialAccountCursor:'seed',conversationsToSync:['77','77'],hasMore:false},
      {baselineOnly:true,events:[],nextCursor:'bad',initialAccountCursor:'seed',conversationsToSync:['not-a-native-id'],hasMore:false}]){
      f.read(async()=>result);await f.coordinator.pollOnce();assert.equal(f.position(),null);f.advance(300000);
    }
    f.read(async()=>({baselineOnly:true,events:[],nextCursor:'original',initialAccountCursor:'original',conversationsToSync:[],hasMore:false}));
    await f.coordinator.pollOnce();f.advance(300000);
    f.read(async()=>({baselineOnly:true,events:[],nextCursor:'account',initialAccountCursor:'original',conversationsToSync:['77'],hasMore:false}));
    await f.coordinator.pollOnce();f.advance(1);
    f.read(async()=>({baselineOnly:true,events:[],nextCursor:'silent-child',hasMore:false}));await f.coordinator.pollOnce();
    assert.equal(f.database.prepare('SELECT cursor FROM assistant_inbox_streams').get().cursor,null);
    f.advance(300000);f.read(async()=>{f.row.revision++;f.row.state='paused';return {baselineOnly:true,initialAccountBackfill:true,events:[],nextCursor:'changed',hasMore:false};});
    await f.coordinator.pollOnce();assert.equal(f.position(),'account');assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_events').get().n,0);
    assert.equal(f.counts().acks,0);
  }finally{await f.coordinator.close();}
});


test('coexisting MAX account root and exact-chat sources select one triage queue from actual native chat coverage',async()=>{
  const database=new DatabaseSync(':memory:');let clock=Date.now(),sequence=1;
  const identity={origin:'https://assistant.test',assistantId:randomUUID(),deviceId:randomUUID()},companyId=randomUUID(),accountId=randomUUID();
  const rows=[null,'https://web.max.ru/123'].map((maxChatUrl,index)=>({id:`00000000-0000-4000-8000-00000000000${index+1}`,
    companyId,deviceId:identity.deviceId,localAccountId:accountId,projectId:null,skillId:'max-web',state:'active',revision:0,maxChatUrl}));
  const key='max-conversation/v1.'+'f'.repeat(64);
  const client={identity,heartbeat:async()=>{},companies:async()=>[{companyId,memberId:randomUUID()}],tasks:async()=>({bindings:[],nextCursor:null}),
    poll:async()=>({events:[],nextCursor:'0',hasMore:false}),acknowledge:async()=>({acknowledged:0}),sourceAccounts:async()=>rows,
    sourceRoutes:async()=>[],beginSourceIntake:async()=>assert.fail('polling cannot start native intake')};
  const coordinator=createAssistantCoordinator({database,client,native:{ready:async()=>assert.fail('polling cannot start Codex')},workspaceForTask:async()=>process.cwd(),timeZone:'Europe/Moscow',now:()=>clock,
    readSourceMonitor:async input=>input.chat===undefined?{baselineOnly:true,events:[],nextCursor:'account-'+sequence,initialAccountCursor:'seed',conversationsToSync:input.cursor===null?[]:['123'],hasMore:false}:
      {baselineOnly:false,initialAccountBackfill:true,nextCursor:'child-'+sequence,hasMore:false,events:[{id:`message:123:${sequence}`,revision:String(sequence).repeat(64),kind:'new',outgoing:false,attention:'direct',conversationKey:key}]}});
  try{
    await coordinator.pollOnce();clock+=300001;await coordinator.pollOnce();clock++;await coordinator.pollOnce();const inbox=createAssistantInbox({database,now:()=>clock});
    assert.equal(inbox.ownerIntakes().length,1);const row=inbox.ownerIntakes()[0];assert.equal(row.scope.bindingId,rows[0].id);
    inbox.freezeExistingTaskIntake(row.id);sequence=2;clock+=300001;await coordinator.pollOnce();clock++;await coordinator.pollOnce();
    assert.equal(inbox.ownerIntakes().length,1,'exact-chat copy cannot create a competing frozen follow-up');
    assert.equal(inbox.ownerIntake(row.id).eventIds.length,1);
  }finally{await coordinator.close();database.close();}
});


for(const fixedClock of [false,true])test(`dispatch recovery requires native/business receipt plus durable completion, released pass and no retained uncertainty (fixed clock=${fixedClock})`,async t=>{
  const f=fixture(t);let recoveries=0;
  if(fixedClock)Object.assign(f.continuation,{cadence:'daily',dailyLocalTime:'20:00'});
  f.options.onBusinessConfirmed=async()=>{
    recoveries++;assert.equal(f.activePass(),null);
    assert.equal(f.database.prepare("select count(*) n from assistant_inbox_deliveries where state in ('started','uncertain')").get().n,0);
    assert.equal(f.database.prepare('select count(*) n from assistant_inbox_events where processed=0').get().n,0);
  };
  await f.coordinator.close();let next=createAssistantCoordinator(f.options);
  await next.pollOnce();await next.workOnce();assert.equal(recoveries,0,'tool-free READY provisioning never clears an incident');
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300001);await next.pollOnce();
  f.failNative(true);await assert.rejects(next.workOnce(),/UNCERTAIN/);assert.equal(recoveries,0);
  await next.close();next=createAssistantCoordinator(f.options);
  // Restart reconciles the original positive native marker/business receipt.
  // No fresh mention/turn is needed and a rejected health report is inert.
  await next.workOnce();assert.equal(recoveries,1);assert.equal(f.counts().runs,1);
  f.options.onBusinessConfirmed=async()=>{throw new Error('synthetic health CAS/network refusal');};
  await next.close();next=createAssistantCoordinator(f.options);
  f.failNative(false);f.events.push({id:randomUUID(),revision:'2',taskId:f.taskId,wake:true});f.advance(300001);
  await next.pollOnce();await next.workOnce();assert.equal(f.counts().runs,2);
  assert.equal(f.activePass(),null,'health failure cannot reopen/replay an already committed pass');
  await next.close();
});


test('fixed daily completion survives file reopen, stays readable and starts the next scheduled cycle once',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-daily-summary-')),file=path.join(directory,'inbox.sqlite');
  let database=new DatabaseSync(file),coordinator;
  const f=fixture(t,{database,ownsDatabase:false});coordinator=f.coordinator;
  Object.assign(f.continuation,{cadence:'daily',dailyLocalTime:'20:00'});
  let recoveries=0;f.options.onBusinessConfirmed=async()=>{assert.equal(f.activePass(),null);recoveries++;};
  try{
    await coordinator.close();coordinator=createAssistantCoordinator(f.options);
    await coordinator.pollOnce();await coordinator.workOnce();
    f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300001);
    await coordinator.pollOnce();await coordinator.workOnce();
    assert.equal(recoveries,1,'durable daily completion reaches the normal health boundary');
    const original=coordinator.status()[0],snapshot=database.prepare('SELECT * FROM assistant_schedule_tasks').all();
    assert.equal(original.dailyLocalTime,'20:00');
    assert.equal(original.nextRunAt,Date.parse('2026-01-01T17:00:00Z'));
    await coordinator.close();database.close();database=new DatabaseSync(file,{readOnly:true});
    const before=database.prepare('PRAGMA data_version').get().data_version;
    const identity=f.identity,companies=[{companyId:f.companyId,memberId:f.memberId}];
    // Use an actual read-only handle after restart, not a writable constructor:
    // schema compatibility cannot silently migrate schedules or erase fences.
    const {readAssistantInboxDispatchSummary}=await import('../host-runtime/scripts/trelio-assistant-inbox.mjs');
    const summary=readAssistantInboxDispatchSummary({database,identity,companies});
    assert.equal(summary.uncertainDeliveries,0);assert.equal(summary.acceptedTasks,1);assert.equal(summary.unprovisionedTasks,0);
    assert.equal(database.prepare('PRAGMA data_version').get().data_version,before);
    assert.deepEqual(database.prepare('SELECT * FROM assistant_schedule_tasks').all(),snapshot);
    database.close();database=new DatabaseSync(file);coordinator=createAssistantCoordinator({...f.options,database});
    assert.notEqual((await coordinator.dispatchStatus()).state,'unknown');
    await coordinator.workOnce();assert.equal(f.counts().runs,1,'status/restart does not replay completed work');
    f.advance(original.nextRunAt-f.options.now());await coordinator.workOnce();
    assert.equal(f.counts().runs,2);assert.equal(recoveries,2);
    assert.equal(coordinator.status()[0].threadId,original.threadId,'the next cycle retains the permanent task chat');
    assert.equal(coordinator.status()[0].nextRunAt,Date.parse('2026-01-02T17:00:00Z'));
    await coordinator.workOnce();assert.equal(f.counts().runs,2,'one slot never produces a catch-up burst');
  }finally{await coordinator.close();database.close();await fs.rm(directory,{recursive:true,force:true});}
});

test('a committed interrupted task settles the same journal across loss, reopen and the next daily slot',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-committed-outcome-'));
  const file=path.join(directory,'queue.sqlite');
  let database=new DatabaseSync(file);
  const f=fixture(t,{database,ownsDatabase:false});
  Object.assign(f.continuation,{goalState:'waiting_owner',cadence:'daily',dailyLocalTime:'20:00'});
  const ordinaryRun=f.options.native.run,ordinaryReceipt=f.options.client.readBusinessOutcome;
  const release=f.options.passHost.releasePass,turnId=randomUUID();
  let coordinator=f.coordinator,interrupted,durable,observations=0,health=0,loseRelease=true,matchBackend=false;
  f.options.onBusinessConfirmed=()=>{assert.equal(f.activePass(),null);health++;};
  f.options.native.run=async(input,options)=>{
    if(interrupted)return ordinaryRun(input,options);
    await ordinaryRun(input,options);
    interrupted={deliveryId:input.deliveryId,threadId:input.threadId};
    f.deliveries.set(input.deliveryId,{state:'uncertain',turnId});
    throw Object.assign(new Error('native turn interrupted after committed receipt'),{code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});
  };
  f.options.native.readDelivery=async(thread,marker,options)=>{
    if(!options.committedTaskOutcome)return f.deliveries.get(marker)??{state:'uncertain'};
    assert.deepEqual({threadId:thread,deliveryId:marker},interrupted);
    const {taskPass,expected}=options.committedTaskOutcome;
    assert.equal(taskPass.passId,f.activePass().passId);
    assert.equal(options.committedTaskOutcome.turnId,turnId);
    assert.deepEqual(f.deliveries.get(marker),{state:'uncertain',turnId});
    durable??=await ordinaryReceipt(expected);
    observations++;
    return {state:'committed_task_outcome',turnId,receiptId:durable.receiptId,receipt:`codex:${thread}:${turnId}`};
  };
  f.options.client.readBusinessOutcome=async args=>{
    if(args.deliveryId!==interrupted?.deliveryId)return ordinaryReceipt(args);
    const outcome=await ordinaryReceipt(args);
    return matchBackend?outcome:{...outcome,receiptId:randomUUID()};
  };
  f.options.passHost.releasePass=async outcome=>{
    if(loseRelease)throw Object.assign(new Error(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
    return release(outcome);
  };
  try{
    await coordinator.close();coordinator=createAssistantCoordinator(f.options);
    await coordinator.pollOnce();await coordinator.workOnce();
    f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});
    f.advance(300001);await coordinator.pollOnce();
    await assert.rejects(coordinator.workOnce(),/UNCERTAIN/);
    const state=()=>database.prepare('SELECT state FROM assistant_inbox_deliveries WHERE delivery_id=?').get(interrupted.deliveryId).state;
    await assert.rejects(coordinator.workOnce(),/BUSINESS_OUTCOME_REQUIRED/);
    assert.equal(state(),'uncertain');assert.equal(health,0);assert.equal(f.counts().runs,1);
    matchBackend=true;
    assert.equal(await coordinator.updateRuntimeAtBoundary(async()=>{
      assert.equal(state(),'uncertain');assert.equal(health,0);assert.equal(f.counts().runs,1);
    }),true);
    await assert.rejects(coordinator.workOnce(),/UNAVAILABLE/);
    // The schedule and journal committed before the lost independent pass
    // release. Reopen on disk and compare the exact receipt again.
    assert.equal(state(),'complete');assert.ok(f.activePass());assert.equal(health,0);
    await coordinator.close();database.close();database=new DatabaseSync(file);
    loseRelease=false;coordinator=createAssistantCoordinator({...f.options,database});
    await coordinator.workOnce();
    assert.equal(f.activePass(),null);assert.equal(health,1);assert.equal(observations,3);assert.equal(f.counts().runs,1);
    const next=coordinator.status()[0];
    assert.equal(next.threadId,interrupted.threadId);assert.equal(next.nextRunAt,Date.parse('2026-01-01T17:00:00Z'));
    f.advance(next.nextRunAt-f.options.now());await coordinator.workOnce();await coordinator.workOnce();
    assert.equal(f.counts().runs,2);
    assert.equal(coordinator.status()[0].nextRunAt,Date.parse('2026-01-02T17:00:00Z'));
  }finally{await coordinator.close();database.close();await fs.rm(directory,{recursive:true,force:true});}
});

test('another retained device delivery suppresses dispatch recovery even after this task committed',async t=>{
  const f=fixture(t);let recoveries=0;f.options.onBusinessConfirmed=async()=>{recoveries++;};
  Object.assign(f.continuation,{cadence:'daily',dailyLocalTime:'20:00'});
  await f.coordinator.close();const next=createAssistantCoordinator(f.options);
  await next.pollOnce();await next.workOnce();
  const release=f.options.passHost.releasePass;
  f.options.passHost.releasePass=async receipt=>{
    await release(receipt);
    // Model a second coordinator's already retained fence using the SAME inbox
    // APIs, after the first delivery's local commit. It cannot earn recovery.
    const inbox=createAssistantInbox({database:f.database});
    const pending=await inbox.claimDelivery({authorize:async()=>true,
      scheduledTask:{scope:next.status()[0].source,taskId:f.taskId}});
    inbox.prepareTaskPass(pending.deliveryId);inbox.markDeliveryUncertain(pending.deliveryId);
  };
  f.events.push({id:randomUUID(),revision:'1',taskId:f.taskId,wake:true});f.advance(300001);
  await next.pollOnce();await next.workOnce();assert.equal(f.counts().runs,1);assert.equal(recoveries,0);
  assert.equal((await next.dispatchStatus()).reasons.includes('delivery_uncertain'),true);
  await next.close();
});


for(const mode of ['confirmed','absent','foreign','pending','busy','lost_identity','live_marker','foreign_marker'])
test(`restored zero-start delivery reconciles the original protected pass (${mode})`,async t=>{
  const f=fixture(t);
  f.events.push({id:randomUUID(),revision:'restored',taskId:f.taskId,wake:true});
  // The model may already have worked in the original machine state. The
  // restored SQLite copy knows only that the same pass had been reserved.
  f.options.native.run=async()=>{throw new Error('restore at the pre-start snapshot');};
  await f.coordinator.pollOnce();await f.coordinator.workOnce();
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  const original=f.activePass(),server=f.passes.get(original.deliveryId),inbox=createAssistantInbox({database:f.database,now:f.options.now});
  assert.equal(inbox.readDelivery(original.deliveryId).nativeStarted,false);
  const live=['live_marker','foreign_marker'].includes(mode);
  Object.assign(server,{state:live?'leased':'closed',startState:'observe'});
  let identity=mode==='absent'?null:mode==='foreign'?{...original,passId:randomUUID()}:original;
  const receiptId=randomUUID(),turnId=randomUUID();let pending=mode==='pending'||live,probes=0,markers=0;
  f.options.passHost.readActivePass=async()=>identity;
  f.options.passHost.activatePass=async()=>assert.fail('a restored pass may never regain signer authority');
  const release=f.options.passHost.releasePass;
  f.options.passHost.releasePass=async outcome=>{await release(outcome);identity=null;};
  f.options.client.readBusinessOutcome=async input=>pending?{schemaVersion:1,state:'pending'}:{
    ...input,schemaVersion:1,state:'confirmed',receiptId,continuation:f.continuation};
  f.options.native.readWriterReleased=async thread=>{
    assert.equal(thread,original.threadId);probes++;
    if(mode==='lost_identity')identity=null;
    return mode!=='busy';
  };
  f.options.native.run=async(input,options)=>{
    assert.ok(live,'closed grants cannot invoke the model or inspect its old turns');
    assert.equal(options.startState,'observe');assert.equal(input.threadId,original.threadId);markers++;
    return {state:'completed',turnId,receipt:`codex:${mode==='foreign_marker'?randomUUID():original.threadId}:${turnId}`};
  };
  if(mode==='confirmed')await f.coordinator.workOnce();
  else await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  assert.equal(inbox.readDelivery(original.deliveryId).nativeStarted,mode==='live_marker');
  if(mode==='live_marker'){
    // The existing terminal receipt restores the start fence once. The next
    // worker settles a later positive business result without another begin.
    pending=false;server.state='closed';
    f.options.client.beginTaskPass=async()=>assert.fail('an observed native turn cannot reserve a second start');
    await f.coordinator.workOnce();
  }
  const settled=mode==='confirmed'||mode==='live_marker';
  assert.equal(inbox.readDelivery(original.deliveryId).state,settled?'complete':'uncertain');
  assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,settled?1:0);
  assert.equal(probes,['confirmed','busy','lost_identity','live_marker'].includes(mode)?1:0);
  assert.equal(markers,live?1:0);assert.equal(f.counts().runs,0);
  await f.coordinator.close();
});

for(const mode of ['unstarted','registered','foreign'])
test(`lost first pass response preserves the exact reservation until guarded recovery (${mode})`,async t=>{
  const f=fixture(t);f.authority.workMode='task';
  const begin=f.options.client.beginTaskPass,run=f.options.native.run,renew=f.options.client.renewTaskPass;
  const inbox=createAssistantInbox({database:f.database,now:f.options.now});
  let begins=0,observations=0,renewals=0;
  f.options.client.beginTaskPass=async input=>{
    const pass=await begin(input);
    if(++begins===1)throw Object.assign(new Error('insert committed, response lost'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
    return {...pass,startState:'observe'};
  };
  f.options.native.run=async(input,options)=>{
    assert.equal(options.startState,'observe');observations++;
    assert.equal(input.deliveryId,f.activePass().deliveryId);
    assert.throws(options.startInvocation,{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
    throw Object.assign(new Error('no delivery marker'),{code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});
  };
  f.events.push({id:randomUUID(),revision:'lost-reservation',taskId:f.taskId,wake:true});
  await f.coordinator.pollOnce();await f.coordinator.workOnce();
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  assert.equal(f.activePass(),null);assert.equal(f.passes.size,1);assert.equal(f.counts().runs,0);
  const [server]=f.passes.values(),{passId,deliveryId,threadId}=server;
  const expected={schemaVersion:1,assistantId:f.identity.assistantId,deviceId:f.identity.deviceId,companyId:f.companyId,
    taskId:f.taskId,bindingId:f.bindingId,bindingRevision:f.authority.revision,passId,deliveryId,threadId};
  const foreign={...expected,passId:randomUUID()};
  if(mode==='foreign')await f.options.passHost.activatePass(foreign);
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  assert.deepEqual(f.activePass(),mode==='foreign'?foreign:expected);
  assert.equal(observations,mode==='foreign'?0:1);
  assert.equal(inbox.readDelivery(deliveryId).nativeStarted,false);
  assert.equal(inbox.readPassRecovery(deliveryId),null);
  await f.coordinator.close();

  // Expiry enters the real protected host's recovery method. Only the
  // separate pre-native renewal can authorize start after marker absence.
  f.advance(21*60_000);server.state='review_required';
  let locked=false;
  f.options.native.recover=async(input,options)=>{
    assert.equal(options.requireAbsentMarker,true);
    await options.beforeInvocation();return run(input,options);
  };
  f.options.client.renewTaskPass=async input=>{
    assert.ok(locked);assert.equal(input.preNativeRecovery,true);assert.equal(input.passId,passId);
    assert.equal(input.expectedLeaseRevision,0);renewals++;
    if(mode==='registered')throw Object.assign(new Error('pass already registered a runtime'),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
    server.state='leased';return renew(input);
  };
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-lost-reservation-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const host=await createAssistantRuntimeHost({context:async action=>action(f.options.client,{
    ...f.options.passHost,readIdentity:async()=>f.identity,readActivation:async()=>null,withSetupLock:async action=>{
      locked=true;try{return await action();}finally{locked=false;}
    },
  }),dependencies:{directory,ensureDirectory:async()=>{},now:f.options.now,timeZone:'UTC',native:f.options.native,
    openDatabase:async()=>({database:f.database,close:async()=>{}}),
    readStatus:async()=>({structuredContent:{schemaVersion:1,assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,
      authorizedByUserId:f.memberId,businessReady:true,availableCapabilities:['task_context','task_mutations','task_pass_outcome',
        'workspace_execution','owner_decisions','background_service']}}),
  }});
  try{
    if(mode==='unstarted'){await host.coordinator.workOnce();await host.coordinator.workOnce();}
    else await assert.rejects(host.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
    assert.equal(f.passes.size,1);assert.equal(renewals,mode==='foreign'?0:1);
    const complete=mode==='unstarted';
    assert.equal(f.counts().runs,complete?1:0);
    assert.equal(inbox.readDelivery(deliveryId).nativeStarted,complete);
    assert.equal(inbox.readDelivery(deliveryId).state,complete?'complete':'uncertain');
    assert.deepEqual(f.activePass(),complete?null:mode==='registered'?expected:foreign);
    assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,complete?1:0);
  }finally{await host.close();}
});

for(const renewalExpired of [false,true])
test(`pre-native recovery survives a lost renewal response and launches once (renewalExpired=${renewalExpired})`,async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-pre-native-recovery-'));
  const file=path.join(directory,'inbox.sqlite');let database=new DatabaseSync(file),coordinator;
  const f=fixture(t,{database,ownsDatabase:false});coordinator=f.coordinator;
  const originalRun=f.options.native.run;let nativePreflights=0;const requests=[];
  f.options.native.run=async(input,options)=>{
    nativePreflights++;
    if(nativePreflights===1)throw Object.assign(new Error('closed fixture preflight'),{code:'ASSISTANT_CODEX_UNAVAILABLE'});
    assert.equal(options.requireAbsentMarker,true);
    await options.beforeInvocation();return originalRun(input,options);
  };
  let receipt=null;
  f.options.passHost.recoverPass=async(input,expected)=>{
    assert.deepEqual(expected,f.activePass());requests.push({...input});
    const pass=f.passes.get(expected.deliveryId);
    if(!receipt){
      assert.equal(pass.leaseRevision,input.expectedLeaseRevision);
      // Short clock on the fixture renewal keeps the next scheduled cycle
      // outside this test of the original delivery.
      Object.assign(pass,{state:'leased',leaseRevision:input.expectedLeaseRevision+1,leaseExpiresAt:new Date(f.options.now()+60_000).toISOString()});
      receipt={...pass};throw Object.assign(new Error('closed lost response'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
    }
    if(input.clientRequestId===requests[0].clientRequestId){
      assert.deepEqual(input,requests[0]);return {...receipt,state:pass.state};
    }
    // The previous idempotent native reply identified an already expired
    // renewal. The next revision is still for the same zero-start delivery.
    assert.ok(renewalExpired);
    assert.equal(pass.leaseRevision,input.expectedLeaseRevision);
    assert.equal(input.passId,pass.passId);
    assert.equal(pass.state,'review_required');
    Object.assign(pass,{state:'leased',leaseRevision:input.expectedLeaseRevision+1,leaseExpiresAt:new Date(f.options.now()+20*60_000).toISOString()});
    return {...pass};
  };
  try{
    const original={id:randomUUID(),revision:'original',taskId:f.taskId,wake:true};f.events.push(original);
    await coordinator.pollOnce();await coordinator.workOnce();
    await assert.rejects(coordinator.workOnce(),/DELIVERY_UNCERTAIN/);
    const pass=[...f.passes.values()][0],deliveryId=pass.deliveryId,passId=pass.passId,threadId=pass.threadId;
    assert.equal(database.prepare(`SELECT native_started FROM assistant_inbox_deliveries WHERE kind='task'`).get().native_started,0);
    f.advance(21*60_000);pass.state='review_required';
    await assert.rejects(coordinator.workOnce(),/DELIVERY_UNCERTAIN/);
    const stored=database.prepare(`SELECT pass_recovery_json,delivery_id FROM assistant_inbox_deliveries WHERE kind='task'`).get();
    assert.deepEqual(JSON.parse(stored.pass_recovery_json),{passId,expectedLeaseRevision:0,clientRequestId:requests[0].clientRequestId});
    assert.equal(f.counts().runs,0);assert.equal(database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,0);
    if(renewalExpired){f.advance(2*60_000);pass.state='review_required';}
    await coordinator.close();database.close();database=new DatabaseSync(file);coordinator=createAssistantCoordinator({...f.options,database});
    await coordinator.workOnce();
    assert.equal(requests.length,renewalExpired?3:2);assert.deepEqual(requests[1],requests[0]);assert.equal(f.counts().runs,1);
    if(renewalExpired){
      assert.notEqual(requests[2].clientRequestId,requests[0].clientRequestId);
      assert.equal(requests[2].expectedLeaseRevision,1);
      assert.equal(pass.leaseRevision,2);
    }
    assert.equal(f.passes.size,1);assert.equal(f.passes.get(deliveryId).passId,passId);assert.equal(f.passes.get(deliveryId).threadId,threadId);
    assert.equal(database.prepare(`SELECT count(*) AS n FROM assistant_inbox_deliveries WHERE kind='task'`).get().n,1);
    assert.equal(database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,1);
    assert.equal(database.prepare(`SELECT native_started FROM assistant_inbox_deliveries WHERE kind='task'`).get().native_started,1);
  }finally{await coordinator.close();database.close();await fs.rm(directory,{recursive:true,force:true});}
});

for(const changed of ['native_started','coordinator_lease','protected_pass','model_revision','server_mode','server_reconciliation'])
test(`pre-native recovery refuses ${changed} changing while native renew is in flight`,async t=>{
  const f=fixture(t),originalRun=f.options.native.run;let preflights=0,renewals=0;
  f.options.native.run=async(input,options)=>{
    if(++preflights===1)throw Object.assign(new Error('closed preflight fixture'),{code:'ASSISTANT_CODEX_UNAVAILABLE'});
    await options.beforeInvocation();return originalRun(input,options);
  };
  f.options.passHost.recoverPass=async(input,expected)=>{
    renewals++;const pass=f.passes.get(expected.deliveryId);
    Object.assign(pass,{state:'leased',leaseRevision:input.expectedLeaseRevision+1,leaseExpiresAt:'2026-01-01T10:00:00Z'});
    if(changed==='native_started')createAssistantInbox({database:f.database,now:()=>Date.parse('2026-01-01T09:21:00Z')}).startDelivery(expected.deliveryId);
    if(changed==='coordinator_lease')f.database.prepare('UPDATE assistant_coordinator_lease SET token=?,expires_at=?').run(randomUUID(),Date.parse('2026-01-01T10:00:00Z'));
    if(changed==='protected_pass')f.options.passHost.readActivePass=async()=>({...expected,passId:randomUUID()});
    if(changed==='model_revision')f.execution.configuration={...f.execution.configuration,revision:2};
    if(changed==='server_mode')f.options.client.readTaskPass=async()=>({...pass,workMode:'discussion'});
    if(changed==='server_reconciliation')f.options.client.readTaskPass=async()=>({...pass,retiredReconcile:{
      passId:randomUUID(),writerRetirementReceiptId:randomUUID(),expectedLeaseRevision:0}});
    return {...pass};
  };
  try{
    f.events.push({id:randomUUID(),revision:'original',taskId:f.taskId,wake:true});
    await f.coordinator.pollOnce();await f.coordinator.workOnce();await assert.rejects(f.coordinator.workOnce(),/DELIVERY_UNCERTAIN/);
    const pass=[...f.passes.values()][0];f.advance(21*60000);pass.state='review_required';
    await assert.rejects(f.coordinator.workOnce(),/DELIVERY_UNCERTAIN/);
    assert.equal(renewals,1);assert.equal(f.counts().runs,0,'stale worker cannot cross its native launch boundary');
    assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,0);
    const row=f.database.prepare("SELECT native_started,state,pass_recovery_json FROM assistant_inbox_deliveries WHERE kind='task'").get();
    assert.equal(row.state,'uncertain');assert.equal(row.native_started,changed==='native_started'?1:0);assert.ok(row.pass_recovery_json);
    assert.equal(f.passes.size,1);
  }finally{await f.coordinator.close();}
});

// Exercise the real coordinator + persisted SQLite journal. Native/domain
// adapters here are controlled witnesses, not claims about a live Windows run.
for(const legacyPending of [false,'waiting_owner','expired'])for(const lostResume of [false,true])for(const terminalTask of [false,true])test(`automatic NEW turn preserves original delivery across SQLite restart (legacy=${legacyPending}, lost resume=${lostResume}, terminal=${terminalTask})`,async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-terminal-continuation-'));
  const file=path.join(directory,'inbox.sqlite');let database=new DatabaseSync(file),coordinator;
  const f=fixture(t,{database,ownsDatabase:false});coordinator=f.coordinator;
  const ordinaryOutcome=f.options.client.readBusinessOutcome,ordinaryRun=f.options.native.run;
  let confirmed=false,ownerState='approved',reviewId=null,reviewCalls=0,resumes=0,health=0,newRuns=0,lose=lostResume,legacy=legacyPending;
  let writerBusy=false,ownsWriter=false,expireWriterDuringRead=false;
  let writerDeadline;
  f.options.onBusinessConfirmed=()=>{health++;};
  f.options.client.readBusinessOutcome=async input=>{
    if(!confirmed)throw Object.assign(new Error('no business receipt'),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
    return ordinaryOutcome(input);
  };
  f.options.native.readDelivery=async(_thread,id,options)=>{
    if(expireWriterDuringRead&&writerDeadline&&options?.signal===writerDeadline.signal)writerDeadline.abort();
    return f.deliveries.get(id)??{state:'uncertain',...(options?.requireAbsentMarker?{markerEvidence:'absent'}:{})};
  };
  f.options.native.run=async(input,options)=>{
    if(options.continuationReview){
      assert.equal(options.requireAbsentMarker,true);assert.equal(input.threadId,f.activePass().threadId);
      assert.equal(input.deliveryId,reviewId);assert.notEqual(input.deliveryId,f.activePass().deliveryId);
      if(writerBusy)throw Object.assign(new Error(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
      ownsWriter=true;
      writerDeadline=new AbortController();
      try{await options.beforeInvocation(writerDeadline.signal);}finally{ownsWriter=false;writerDeadline=undefined;}
      newRuns++;confirmed=true;
    }
    const {sourceReferences,...taskContext}=input.taskContext;
    if(sourceReferences)assert.equal(sourceReferences[0].eventId,'message:123:99');
    const result=await ordinaryRun({...input,taskContext},options);result.turnId=result.receipt.split(':')[2];return result;
  };
  f.options.passHost.continuePass=async(input,expected)=>{
    assert.deepEqual(expected,f.activePass());const pass=f.passes.get(expected.deliveryId);
    assert.equal(input.automatic,true,'technical recovery needs no new human decision');
    if(input.continuation==='review'){reviewCalls++;reviewId??=randomUUID();legacy=false;}
    if(input.continuation==='resume'){
      assert.equal(ownsWriter,true,'renewal requires the exclusive native writer');
      resumes++;assert.equal(ownerState,'approved');assert.equal(pass.leaseRevision,input.expectedLeaseRevision);
      Object.assign(pass,{state:'leased',leaseRevision:pass.leaseRevision+1,leaseExpiresAt:new Date(Date.parse(pass.leaseExpiresAt)+3600000).toISOString()});
      ownerState='resumed';if(lose){lose=false;throw Object.assign(new Error('lost exact response'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});}
    }
    return {schemaVersion:legacy?1:2,state:legacy?legacyPending:ownerState,reviewId,invocationId:reviewId,terminalTurnId:input.terminalTurnId,
      expectedLeaseRevision:input.expectedLeaseRevision,questionPath:legacy?'/owner-control':null,
      resumed:ownerState==='resumed'?{leaseRevision:input.expectedLeaseRevision+1,leaseExpiresAt:pass.leaseExpiresAt}:null,pass:{...pass}};
  };
  const reopen=async()=>{await coordinator.close();database.close();database=new DatabaseSync(file);coordinator=createAssistantCoordinator({...f.options,database});};
  try{
    f.events.push({id:randomUUID(),revision:'original',taskId:f.taskId,wake:true});
    await coordinator.pollOnce();await coordinator.workOnce();
    if(terminalTask){
      const row={id:randomUUID(),companyId:f.companyId,deviceId:f.identity.deviceId,localAccountId:randomUUID(),
        projectId:null,skillId:'telegram-mtproto',state:'active',revision:0};
      const source={...f.identity,companyId:f.companyId,provider:'telegram',accountId:row.localAccountId,bindingId:row.id};
      delete source.deviceId;
      const inbox=createAssistantInbox({database,now:f.options.now}),key=`telegram-conversation/v1.${'b'.repeat(64)}`;
      inbox.register(source);
      inbox.observeExternalSourceRevision(source,0);
      inbox.commitPage(source,{...inbox.claimPoll(source),nextCursor:'original',hasMore:false,
        events:[{id:'message:123:99',revision:'original',taskId:null,wake:false,providerWake:true,conversationKey:key}]});
      const route={id:randomUUID(),sourceId:row.id,sourceRevision:0,conversationKey:key,taskId:f.taskId,bindingId:f.bindingId,bindingRevision:0};
      f.options.client.sourceAccounts=async()=>[row];
      f.options.client.sourceRoutes=async input=>{
        if(f.authority.state==='done')assert.equal(input.settlementPassId,f.activePass().passId,'terminal lookup must select ORIGINAL protected pass');
        else assert.equal(input.settlementPassId,undefined);
        return [route];
      };
      routeAcceptedBatch({...f,inbox,row,scope:()=>source,coordinator},[route]);
    }
    await assert.rejects(coordinator.workOnce(),/UNCERTAIN/);
    const pass=[...f.passes.values()][0],original={...f.activePass()},oldHistory=JSON.stringify({passId:pass.passId,expectedLeaseRevision:0,clientRequestId:randomUUID()});
    database.prepare('UPDATE assistant_inbox_deliveries SET pass_recovery_json=? WHERE delivery_id=?').run(oldHistory,pass.deliveryId);
    if(terminalTask){f.authority.state='done';f.authority.revision++;f.continuation.goalState='completed';}
    f.advance(21*60_000);pass.state='review_required';
    if(legacyPending){
      reviewId=randomUUID();
      const terminalTurnId=f.deliveries.get(pass.deliveryId).turnId;
      database.prepare('UPDATE assistant_inbox_deliveries SET pass_continuation_json=? WHERE delivery_id=?')
        .run(JSON.stringify([{passId:pass.passId,expectedLeaseRevision:pass.leaseRevision,clientRequestId:randomUUID(),terminalTurnId,
          terminalMarkerId:pass.deliveryId,reviewId,resumeAttempted:false,resumed:false,started:false}]),pass.deliveryId);
    }
    await reopen();
    if(!legacyPending&&!lostResume&&!terminalTask){
      writerBusy=true;
      await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
      writerBusy=false;
      // The App Server may lose its writer while the terminal marker is read.
      // A late successful read cannot authorize a renewal after cancellation.
      expireWriterDuringRead=true;
      await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_UNAVAILABLE'});
      expireWriterDuringRead=false;
      const inbox=createAssistantInbox({database,now:f.options.now});
      assert.equal(inbox.readPassContinuation(original.deliveryId).resumeAttempted,false);
      assert.equal(inbox.readPassContinuation(original.deliveryId).started,false);
      assert.equal(pass.leaseRevision,0);
      assert.equal(resumes,0);
      assert.equal(f.counts().runs,1);
    }
    if(lostResume){await assert.rejects(coordinator.workOnce(),/TRANSPORT_UNAVAILABLE/);await reopen();}
    await coordinator.workOnce();
    assert.equal(newRuns,1);assert.equal(resumes,1);assert.equal(reviewCalls,1);assert.equal(f.counts().runs,2);
    assert.equal(f.activePass(),null);assert.equal(health,1);
    const row=database.prepare('SELECT * FROM assistant_inbox_deliveries WHERE delivery_id=?').get(pass.deliveryId);
    assert.equal(row.state,'complete');assert.equal(row.native_started,1);assert.equal(row.pass_recovery_json,oldHistory);
    assert.equal(JSON.parse(row.pass_continuation_json).length,1);assert.equal(JSON.parse(row.pass_continuation_json)[0].started,true);
    assert.equal(database.prepare("SELECT count(*) n FROM assistant_inbox_deliveries WHERE kind='task'").get().n,1);
    assert.equal(database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(f.events[0].id).processed,1);
    if(terminalTask)assert.deepEqual({...database.prepare("SELECT processed,acked FROM assistant_inbox_events WHERE event_id='message:123:99'").get()},
      {processed:0,acked:0},'settlement routing never manufactures source body evidence, processing or ACK');
    assert.equal(pass.passId,original.passId);assert.equal(pass.threadId,original.threadId);
    await reopen();await coordinator.workOnce();assert.equal(newRuns,1,'restart cannot replay the recovery invocation');
  }finally{await coordinator.close();database.close();await fs.rm(directory,{recursive:true,force:true});}
});

test('done settlement still blocks a NEW recovery invocation under a changed model policy',async t=>{
  const f=fixture(t);let reviews=0;
  f.options.client.readBusinessOutcome=async()=>{throw new Error('no business receipt');};
  f.options.passHost.continuePass=async()=>{reviews++;assert.fail('blocked model cannot renew a model invocation');};
  f.options.native.readDelivery=async(_thread,id)=>{
    const value=f.deliveries.get(id);return value?{...value,turnId:value.receipt.split(':')[2]}:{state:'uncertain'};
  };
  try{
    f.events.push({id:randomUUID(),revision:'original',taskId:f.taskId,wake:true});
    await f.coordinator.pollOnce();await f.coordinator.workOnce();await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
    f.authority.state='done';f.authority.revision++;f.execution.state='policy_blocked';
    await assert.rejects(f.coordinator.workOnce(),/TASK_STOPPED/);
    assert.equal(reviews,0);assert.equal(f.counts().runs,1);assert.ok(f.activePass());
    assert.ok(f.notifications.some(value=>value.code==='ASSISTANT_COORDINATOR_MODEL_POLICY_BLOCKED'));
  }finally{await f.coordinator.close();}
});

for(const kind of ['draft','accepted','finish_pending'])test(`interrupted Workspace settlement waits for expiry and native ownership, then uses one new marker on the same pass (${kind})`,async t=>{
  const f=fixture(t),originalRun=f.options.native.run,originalOutcome=f.options.client.readBusinessOutcome;
  const terminalTurnId=randomUUID(),priorMarker=randomUUID(),reviewId=randomUUID();
  const workspaceDraft={workspaceId:randomUUID(),runId:randomUUID(),
    ...(kind==='accepted'?{acceptedHead:'a'.repeat(40)}:kind==='finish_pending'?{finishPending:true}:{})};
  let outcome=false,busy=true,resumes=0,reviews=0,ownAttempts=0;
  f.authority.workMode='task';
  f.options.native.readPrerequisites=async()=>({fingerprint:'a'.repeat(64)});
  f.options.client.readBusinessOutcome=async args=>{
    if(!outcome)throw new Error('no verified outcome');
    return originalOutcome(args);
  };
  f.options.native.readDelivery=async(_thread,marker,options)=>{
    if(marker===priorMarker)return options.interruptedWorkspaceDraft
      ?{state:'interrupted_workspace_draft',turnId:terminalTurnId,workspaceDraft}:{state:'uncertain',turnId:terminalTurnId};
    return f.deliveries.get(marker)??{state:'uncertain'};
  };
  f.options.passHost.continuePass=async (args,expected)=>{
    assert.deepEqual(expected,f.activePass());
    const pass=f.passes.get(expected.deliveryId);
    assert.equal(args.terminalTurnId,terminalTurnId);
    if(args.continuation==='review')reviews++;
    if(args.continuation==='resume'){
      assert.equal(busy,false,'a merely interrupted history must not renew a live writer');
      assert.equal(pass.state,'review_required');assert.equal(args.expectedLeaseRevision,pass.leaseRevision);resumes++;
      Object.assign(pass,{state:'leased',leaseRevision:pass.leaseRevision+1,
        leaseExpiresAt:new Date(f.options.now()+1200000).toISOString()});
    }
    return {schemaVersion:2,state:resumes?'resumed':'approved',reviewId,invocationId:reviewId,
      resumed:resumes?{leaseRevision:pass.leaseRevision,leaseExpiresAt:pass.leaseExpiresAt}:null,pass:{...pass}};
  };
  f.options.native.run=async(input,options)=>{
    if(options.workspaceDraftRecovery){
      ownAttempts++;
      assert.equal(input.deliveryId,reviewId);
      assert.equal(input.threadId,f.activePass().threadId);
      assert.equal(options.workspaceDraftRecovery.terminalMarkerId,priorMarker);
      assert.deepEqual(readAssistantWorkspaceDraftRecovery(f.database,f.activePass()),workspaceDraft);
      if(busy)throw Object.assign(new Error(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
      await options.beforeInvocation();
      outcome=true;f.continuation.goalState=kind==='accepted'?'active':kind==='finish_pending'?'waiting_owner':'completed';
    }
    return originalRun(input,options);
  };
  try{
    f.events.push({id:randomUUID(),revision:'original',taskId:f.taskId,wake:true});
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
    const original=f.activePass(),pass=f.passes.get(original.deliveryId);
    const prior=createAssistantInbox({database:f.database,now:f.options.now});
    const intent=prior.preparePassContinuation(original.deliveryId,{passId:original.passId,expectedLeaseRevision:0,
      terminalTurnId:randomUUID(),terminalMarkerId:original.deliveryId,prerequisiteKey:'a'.repeat(64)});
    prior.updatePassContinuation(original.deliveryId,intent.clientRequestId,{reviewId:priorMarker,resumeAttempted:true,resumed:true,started:true});
    prior.markDeliveryUncertain(original.deliveryId);
    assert.equal((await f.coordinator.workOnce()).state,'blocked');assert.equal(reviews,0);
    f.advance(21*60_000);Object.assign(pass,{state:'review_required',leaseRevision:1});
    await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
    assert.equal(ownAttempts,1);assert.equal(resumes,0);assert.equal(reviews,1);
    assert.equal(prior.readPassContinuation(original.deliveryId).started,false);
    busy=false;
    await f.coordinator.workOnce();
    assert.equal(ownAttempts,2);assert.equal(resumes,1);assert.equal(reviews,1);
    assert.equal(f.activePass(),null);
    assert.equal(f.database.prepare('SELECT state FROM assistant_inbox_deliveries WHERE delivery_id=?').get(original.deliveryId).state,'complete');
    await f.coordinator.workOnce();assert.equal(f.counts().runs,2,'only one real recovery turn crossed the start fence');
  }finally{await f.coordinator.close();}
});

test('accepted control/save history survives signed maintenance, settlement and disk reopen into the next daily cycle',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-accepted-control-')),file=path.join(directory,'inbox.sqlite');
  let database=new DatabaseSync(file),coordinator;
  const f=fixture(t,{database,ownsDatabase:false});await f.coordinator.close();
  const ordinaryRun=f.options.native.run,ordinaryOutcome=f.options.client.readBusinessOutcome;
  const marker=randomUUID(),turnId=randomUUID(),reviewId=randomUUID();
  const run={workspaceId:randomUUID(),runId:randomUUID()},oldRun={...run,runId:randomUUID()},head='a'.repeat(40);
  let history,confirmed=false,recoveries=0,updates=0,settlements=0;
  Object.assign(f.continuation,{cadence:'daily',dailyLocalTime:'20:00'});f.authority.workMode='task';
  f.options.native.readPrerequisites=async()=>({fingerprint:'a'.repeat(64)});
  f.options.client.readBusinessOutcome=async args=>confirmed?ordinaryOutcome(args):{schemaVersion:1,state:'pending'};
  f.options.onBusinessConfirmed=async()=>{assert.equal(f.activePass(),null);recoveries++;};
  f.options.native.readDelivery=async(_thread,id,options={})=>{
    if(id!==marker)return f.deliveries.get(id)??{state:'uncertain'};
    // Real history classification is composed with the durable coordinator,
    // not a hard-coded "recoverable" result hiding an impossible live trace.
    const witness=options.interruptedWorkspaceDraft&&assistantInterruptedAcceptedWorkspace(history,marker,options.interruptedWorkspaceDraft);
    return witness?{state:'interrupted_workspace_draft',turnId,workspaceDraft:witness}:{state:'uncertain',turnId};
  };
  f.options.passHost.continuePass=async(args,expected)=>{
    assert.deepEqual(expected,f.activePass());const pass=f.passes.get(expected.deliveryId);
    assert.equal(args.terminalTurnId,turnId);
    if(args.continuation==='resume')Object.assign(pass,{state:'leased',leaseRevision:pass.leaseRevision+1,
      leaseExpiresAt:new Date(f.options.now()+1_200_000).toISOString()});
    const resumed=pass.leaseRevision>args.expectedLeaseRevision;
    return {schemaVersion:2,state:resumed?'resumed':'approved',reviewId,invocationId:reviewId,
      resumed:resumed?{leaseRevision:pass.leaseRevision,leaseExpiresAt:pass.leaseExpiresAt}:null,pass:{...pass}};
  };
  f.options.native.run=async(input,options)=>{
    if(options.workspaceDraftRecovery){
      assert.equal(input.deliveryId,reviewId);assert.equal(updates,1);
      assert.deepEqual(options.workspaceDraftRecovery.workspaceDraft,{...run,acceptedHead:head});
      await options.beforeInvocation();confirmed=true;settlements++;
    }
    return ordinaryRun(input,options);
  };
  const reopen=async()=>{await coordinator.close();database.close();database=new DatabaseSync(file);
    coordinator=createAssistantCoordinator({...f.options,database});};
  coordinator=createAssistantCoordinator(f.options);
  try{
    f.events.push({id:randomUUID(),revision:'accepted-control',taskId:f.taskId,wake:true});
    await coordinator.pollOnce();await coordinator.workOnce();await assert.rejects(coordinator.workOnce(),/UNCERTAIN/);
    const active=f.activePass(),pass=f.passes.get(active.deliveryId),taskPass={companyId:f.companyId,taskId:f.taskId,passId:active.passId};
    const item=(tool,args,result)=>({type:'mcpToolCall',server:'trelio-assistant',tool,status:'completed',
      arguments:{taskPass,...args},result:{structuredContent:result}});
    const action=(operation,parameters,result,identity=run)=>item('continue_assistant_workspace_action',
      {schemaVersion:1,operation,parameters,runIdentity:identity},{schemaVersion:1,operation,...result});
    const accepted=(identity,candidateHead,baseHead)=>({nativeRunStatus:{status:'accepted',candidateHead,baseHead},
      stdout:JSON.stringify({...identity,terminalStatus:'accepted',dirty:false,candidateHead,baseHead})});
    const operation=randomUUID(),controlId=randomUUID(),request=randomUUID(),text='Synthetic accepted work';
    const receipt=item('get_assistant_status',{},null);receipt.arguments={operationReceipt:request,view:'task'};
    receipt.result={content:[{type:'text',text:JSON.stringify({state:'not_recorded',clientRequestId:request,companies:[]})}]};
    history={id:turnId,status:'interrupted',items:[
      {type:'userMessage',content:[{type:'text',text:assistantDeliveryMarker(marker)+'\nExisting synthetic task'}]},receipt,
      action('status',{},accepted(oldRun,'b'.repeat(40),'c'.repeat(40)),oldRun),
      item('prepare_assistant_workspace_run',{workspaceId:run.workspaceId},{prepared:true,run:{id:run.runId},
        workspace:{id:run.workspaceId,scopeType:'task',companyId:f.companyId,taskId:f.taskId}}),
      action('open',run,{}),
      ...['agent-instructions.md','user-profile.md'].map(path=>item('use_assistant_workspace_files',
        {runIdentity:run,command:{action:'read',source:'authority',path}},{text:'Synthetic pinned authority'})),
      item('use_assistant_workspace_files',{runIdentity:run,command:{action:'replace',path:'WORK.md',expectedSha256:null,text}},
        {state:'draft_updated',sha256:createHash('sha256').update(text).digest('hex')}),
      item('update_task_control',{clientRequestId:randomUUID(),controlId,visibility:'shared'},
        {schemaVersion:1,operation:'update_task_control',taskId:f.taskId,resultId:controlId,receiptId:randomUUID()}),
      action('checkpoint',{type:'draft'},{}),action('finish',{taskOutcome:'no_status_change'},{operationId:operation,state:'running'}),
      action('status',{finishOperationId:operation},{operation:'finish',operationId:operation,state:'completed'}),
      action('status',{},accepted(run,head,'b'.repeat(40))),
    ]};
    const inbox=createAssistantInbox({database,now:f.options.now});
    const intent=inbox.preparePassContinuation(active.deliveryId,{passId:active.passId,expectedLeaseRevision:0,
      terminalTurnId:randomUUID(),terminalMarkerId:active.deliveryId,prerequisiteKey:'a'.repeat(64)});
    inbox.updatePassContinuation(active.deliveryId,intent.clientRequestId,{reviewId:marker,resumeAttempted:true,resumed:true,started:true});
    f.advance(21*60_000);Object.assign(pass,{state:'review_required',leaseRevision:1});
    await reopen();
    const before=database.prepare('SELECT * FROM assistant_pass_continuations').all();
    const intact=structuredClone(history);
    for(const damage of ['missing_receipt','pending_finish','different_head']){
      history=structuredClone(intact);
      if(damage==='missing_receipt')delete history.items.find(i=>i.tool==='update_task_control').result.structuredContent.receiptId;
      if(damage==='pending_finish')history.items.splice(-2);
      if(damage==='different_head')history.items.at(-1).result.structuredContent.nativeRunStatus.candidateHead='e'.repeat(40);
      assert.equal(await coordinator.updateRuntimeAtBoundary(async()=>{updates++;}),false,damage);
    }
    history=intact;assert.equal(updates,0,'uncertain effects never admit the maintenance boundary');
    assert.equal(await coordinator.updateRuntimeAtBoundary(async()=>{updates++;assert.equal(await coordinator.workOnce(),null);}),true);
    assert.deepEqual(database.prepare('SELECT * FROM assistant_pass_continuations').all(),before,'maintenance preserves every business bit');
    assert.equal(recoveries,0);assert.equal(confirmed,false);assert.deepEqual(f.activePass(),active);
    await coordinator.workOnce();assert.equal(settlements,1);assert.equal(recoveries,1);assert.equal(f.activePass(),null);
    assert.equal(database.prepare('SELECT state FROM assistant_inbox_deliveries WHERE delivery_id=?').get(active.deliveryId).state,'complete');
    const next=coordinator.status()[0];assert.equal(next.nextRunAt,Date.parse('2026-01-01T17:00:00Z'));
    await reopen();await coordinator.workOnce();assert.equal(f.counts().runs,2,'restart cannot replay control or saved work');
    f.advance(next.nextRunAt-f.options.now());await coordinator.workOnce();
    assert.equal(f.counts().runs,3);assert.equal(settlements,1);assert.equal(recoveries,2);
    assert.equal(coordinator.status()[0].threadId,next.threadId);
    assert.equal(coordinator.status()[0].nextRunAt,Date.parse('2026-01-02T17:00:00Z'));
    await coordinator.workOnce();assert.equal(f.counts().runs,3);
  }finally{await coordinator.close();database.close();await fs.rm(directory,{recursive:true,force:true});}
});

for(const nativeState of ['uncertain','running','failed'])test(`terminal review cannot be created from ${nativeState} native evidence`,async t=>{
  const f=fixture(t);let reviews=0;
  f.options.client.readBusinessOutcome=async()=>{throw new Error('no outcome');};
  f.options.passHost.continuePass=async()=>{reviews++;throw new Error('must not request');};
  await f.coordinator.pollOnce();await f.coordinator.workOnce();
  f.events.push({id:randomUUID(),revision:'original',taskId:f.taskId,wake:true});f.advance(300001);await f.coordinator.pollOnce();
  await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
  f.options.native.readDelivery=async()=>({state:nativeState,turnId:randomUUID()});
  assert.equal((await f.coordinator.workOnce()).state,'blocked');assert.equal(reviews,0);assert.equal(f.counts().runs,1);
  assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,0);await f.coordinator.close();
});

for(const lostResume of [false,true])test(`fixed native hooks recover all twenty retained legacy starts without reset (lost resume=${lostResume})`,async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-hook-budget-')),file=path.join(directory,'inbox.sqlite');
  let database=new DatabaseSync(file),coordinator;const f=fixture(t,{database,ownsDatabase:false});coordinator=f.coordinator;
  const ordinaryRun=f.options.native.run,ordinaryOutcome=f.options.client.readBusinessOutcome;
  let trusted=false,confirmed=false,reviews=0,resumes=0,newRuns=0,lose=lostResume,reviewId,reviewState='approved';
  f.options.native.readPrerequisites=async()=>{
    if(!trusted)throw Object.assign(new Error('closed hook failure'),{code:'ASSISTANT_HOOK_REVIEW_REQUIRED'});
    return {fingerprint:'a'.repeat(64)};
  };
  f.options.client.readBusinessOutcome=async input=>{
    if(!confirmed)throw Object.assign(new Error('no business outcome'),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
    return ordinaryOutcome(input);
  };
  f.options.native.readDelivery=async(_thread,marker,options)=>f.deliveries.get(marker)
    ??{state:'uncertain',...(options?.requireAbsentMarker?{markerEvidence:'absent'}:{})};
  f.options.native.run=async(input,options)=>{
    if(options.continuationReview){assert.equal(input.deliveryId,reviewId);await options.beforeInvocation();newRuns++;confirmed=true;}
    const result=await ordinaryRun(input,options);result.turnId=result.receipt.split(':')[2];return result;
  };
  f.options.passHost.continuePass=async(input,expected)=>{
    assert.deepEqual(expected,f.activePass());const pass=f.passes.get(expected.deliveryId);
    if(input.continuation==='review'){reviews++;reviewId??=randomUUID();}
    if(input.continuation==='resume'){
      resumes++;assert.equal(pass.leaseRevision,input.expectedLeaseRevision);reviewState='resumed';
      Object.assign(pass,{state:'leased',leaseRevision:pass.leaseRevision+1,leaseExpiresAt:new Date(Date.now()+3600000).toISOString()});
      if(lose){lose=false;throw Object.assign(new Error('lost exact response'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});}
    }
    return {schemaVersion:2,state:reviewState,reviewId,invocationId:reviewId,terminalTurnId:input.terminalTurnId,
      expectedLeaseRevision:input.expectedLeaseRevision,questionPath:null,
      resumed:reviewState==='resumed'?{leaseRevision:input.expectedLeaseRevision+1,leaseExpiresAt:pass.leaseExpiresAt}:null,pass:{...pass}};
  };
  const reopen=async()=>{await coordinator.close();database.close();database=new DatabaseSync(file);coordinator=createAssistantCoordinator({...f.options,database});};
  try{
    f.events.push({id:randomUUID(),revision:'original',taskId:f.taskId,wake:true});
    await coordinator.pollOnce();await coordinator.workOnce();await assert.rejects(coordinator.workOnce(),/UNCERTAIN/);
    const pass=f.activePass(),nativePass=[...f.passes.values()][0],history=[];let marker=pass.deliveryId;
    for(let i=0;i<20;i++){
      const intent={passId:pass.passId,expectedLeaseRevision:i,clientRequestId:randomUUID(),terminalTurnId:randomUUID(),
        terminalMarkerId:marker,reviewId:randomUUID(),resumeAttempted:true,resumed:true,started:true};history.push(intent);marker=intent.reviewId;
    }
    const legacy=JSON.stringify(history),terminalTurnId=randomUUID();
    f.deliveries.set(marker,{state:'completed',turnId:terminalTurnId,receipt:`codex:${pass.threadId}:${terminalTurnId}`});
    database.prepare('UPDATE assistant_inbox_deliveries SET pass_continuation_json=? WHERE delivery_id=?').run(legacy,pass.deliveryId);
    database.exec('DROP TABLE assistant_pass_continuations; UPDATE assistant_inbox_meta SET version=13');
    f.advance(21*60000);Object.assign(nativePass,{state:'review_required',leaseRevision:21});await reopen();
    await assert.rejects(coordinator.workOnce(),/HOOK_REVIEW_REQUIRED/);
    assert.equal(reviews,0);assert.equal(resumes,0);assert.equal(newRuns,0);
    assert.equal(database.prepare('SELECT count(*) n FROM assistant_pass_continuations').get().n,0);
    trusted=true;
    if(lostResume){await assert.rejects(coordinator.workOnce(),/TRANSPORT_UNAVAILABLE/);await reopen();}
    await coordinator.workOnce();assert.equal(newRuns,1);assert.equal(reviews,1);assert.equal(resumes,1);assert.equal(f.activePass(),null);
    const row=database.prepare('SELECT * FROM assistant_inbox_deliveries WHERE delivery_id=?').get(pass.deliveryId);
    assert.equal(row.pass_continuation_json,legacy);assert.equal(row.native_started,1);assert.equal(row.state,'complete');
    assert.equal(database.prepare('SELECT count(*) n FROM assistant_pass_continuations').get().n,1);
    assert.equal(database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,1);
    await reopen();await coordinator.workOnce();assert.equal(newRuns,1,'no new marker or replay after committed completion');
  }finally{await coordinator.close();database.close();await fs.rm(directory,{recursive:true,force:true});}
});

for(const state of ['completed','running','uncertain','failed','missing_turn','read_error'])test(`signed update retained-pass boundary: ${state}`,async t=>{
  const f=fixture(t);let updates=0;
  const ordinaryRun=f.options.native.run;
  f.options.native.run=async(...args)=>{const result=await ordinaryRun(...args);result.turnId=randomUUID();return result;};
  f.options.client.readBusinessOutcome=async()=>{throw Object.assign(new Error('no outcome'),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});};
  f.events.push({id:randomUUID(),revision:'update-boundary',taskId:f.taskId,wake:true});
  await f.coordinator.pollOnce();await f.coordinator.workOnce();
  await assert.rejects(f.coordinator.workOnce());
  const pass=f.activePass(),before=f.database.prepare('SELECT * FROM assistant_inbox_deliveries').all();
  const counts=f.counts();
  const previousRead=f.options.native.readDelivery;
  f.options.native.readDelivery=async(thread,marker)=>{
    assert.equal(thread,pass.threadId);assert.equal(marker,pass.deliveryId);
    if(state==='read_error')throw new Error('native read unavailable');
    const result=await previousRead(thread,marker);
    return {...result,state:state==='missing_turn'?'completed':state,...(state==='missing_turn'?{turnId:null}:{})};
  };
  try{
    const operation=()=>f.coordinator.updateRuntimeAtBoundary(async()=>{
      updates++;assert.equal(await f.coordinator.workOnce(),null,'same-process work cannot overlap download');
      const other=createAssistantCoordinator({...f.options});
      try{await assert.rejects(other.workOnce(),{code:'ASSISTANT_COORDINATOR_BUSY'});}
      finally{await other.close();}
    });
    if(state==='read_error')await assert.rejects(operation());
    else assert.equal(await operation(),state==='completed');
    assert.equal(updates,state==='completed'?1:0);
    assert.deepEqual(f.activePass(),pass);assert.deepEqual(f.counts(),counts);
    assert.deepEqual(f.database.prepare('SELECT * FROM assistant_inbox_deliveries').all(),before,
      'code maintenance neither resets start/history nor claims business completion');
  }finally{await f.coordinator.close();}
});

for(const scenario of ['released','busy','no_release','foreign_pass','renewed_during_probe','renewed_during_update','live_lease'])
  test(`an expired task uses the exact native writer for signed maintenance (${scenario})`,async t=>{
    const f=fixture(t);f.authority.workMode='task';
    f.options.client.readBusinessOutcome=async()=>({schemaVersion:1,state:'pending'});
    f.events.push({id:randomUUID(),revision:'writer-claim',taskId:f.taskId,wake:true});
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
    const pass=f.activePass(),nativePass=f.passes.get(pass.deliveryId);
    if(scenario!=='live_lease'){f.advance(21*60_000);nativePass.state='review_required';}
    const before=f.database.prepare('SELECT * FROM assistant_inbox_deliveries').all(),status=f.coordinator.status();
    const counts=f.counts(),read=f.options.client.readTaskPass,renew=()=>{
      nativePass.leaseRevision++;nativePass.state='leased';
      nativePass.leaseExpiresAt=new Date(f.options.now()+1_200_000).toISOString();
    };
    let reads=0,probes=0,updates=0;
    f.options.client.readTaskPass=async input=>{
      reads++;
      assert.deepEqual(input,{companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId});
      return {...await read(input),...(scenario==='foreign_pass'?{deliveryId:randomUUID()}:{})};
    };
    f.options.client.renewTaskPass=async()=>assert.fail('maintenance never renews the pass');
    f.options.native.readDelivery=async()=>{
      assert.equal(scenario,'live_lease','the stopped writer needs no old history');
      return {state:'uncertain'};
    };
    f.options.native.readWriterReleased=async(threadId,cwd)=>{
      probes++;
      assert.equal(threadId,pass.threadId);assert.equal(cwd,process.cwd());
      const other=createAssistantCoordinator(f.options);
      try{await assert.rejects(other.workOnce(),{code:'ASSISTANT_COORDINATOR_BUSY'});}
      finally{await other.close();}
      if(scenario==='busy')throw Object.assign(new Error('writer is busy'),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
      if(scenario==='renewed_during_probe')renew();
      return scenario!=='no_release';
    };
    try{
      const update=()=>f.coordinator.updateRuntimeAtBoundary(async()=>{
        updates++;
        assert.equal(await f.coordinator.workOnce(),null);
        if(scenario==='renewed_during_update')renew();
      });
      if(scenario==='busy')await assert.rejects(update(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
      else if(['foreign_pass','renewed_during_probe','renewed_during_update'].includes(scenario))
        await assert.rejects(update(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
      else assert.equal(await update(),scenario==='released');
      assert.equal(probes,['foreign_pass','live_lease'].includes(scenario)?0:1);
      assert.equal(updates,['released','renewed_during_update'].includes(scenario)?1:0);
      if(scenario==='released')assert.equal(reads,3,'verify the same expired lease after claim and after download');
      assert.deepEqual(f.activePass(),pass);
      assert.deepEqual(f.coordinator.status(),status);
      assert.deepEqual(f.counts(),counts);
      assert.deepEqual(f.database.prepare('SELECT * FROM assistant_inbox_deliveries').all(),before);
      assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events').get().processed,0);
    }finally{await f.coordinator.close();}
  });


test('retained update boundary refuses a renewed continuation with an unknown start',async t=>{
  const f=fixture(t);f.options.client.readBusinessOutcome=async()=>{throw new Error('no outcome');};
  f.events.push({id:randomUUID(),revision:'update-boundary',taskId:f.taskId,wake:true});
  await f.coordinator.pollOnce();await f.coordinator.workOnce();await assert.rejects(f.coordinator.workOnce());
  const pass=f.activePass();
  f.database.prepare('UPDATE assistant_inbox_deliveries SET pass_continuation_json=? WHERE delivery_id=?').run(JSON.stringify([{
    passId:pass.passId,expectedLeaseRevision:0,clientRequestId:randomUUID(),terminalTurnId:randomUUID(),terminalMarkerId:pass.deliveryId,
    reviewId:randomUUID(),resumeAttempted:true,resumed:false,started:false}]),pass.deliveryId);
  try{assert.equal(await f.coordinator.updateRuntimeAtBoundary(()=>assert.fail('unknown start cannot update')),false);}
  finally{await f.coordinator.close();}
});

for(const change of ['new_marker','identity'])test(`retained update refuses ${change} after an earlier completed turn`,async t=>{
  const f=fixture(t);f.options.client.readBusinessOutcome=async()=>{throw new Error('no outcome');};
  f.events.push({id:randomUUID(),revision:'update-race',taskId:f.taskId,wake:true});
  await f.coordinator.pollOnce();await f.coordinator.workOnce();await assert.rejects(f.coordinator.workOnce());
  const pass=f.activePass(),newMarker=randomUUID();
  if(change==='new_marker')f.database.prepare('UPDATE assistant_inbox_deliveries SET pass_continuation_json=? WHERE delivery_id=?')
    .run(JSON.stringify([{passId:pass.passId,expectedLeaseRevision:0,clientRequestId:randomUUID(),terminalTurnId:randomUUID(),
      terminalMarkerId:pass.deliveryId,reviewId:newMarker,resumeAttempted:true,resumed:true,started:true}]),pass.deliveryId);
  f.options.native.readDelivery=async(thread,marker)=>{
    assert.equal(thread,pass.threadId);
    if(change==='new_marker'){assert.equal(marker,newMarker);return {state:'uncertain'};}
    f.options.passHost.readActivePass=async()=>({...pass,deviceId:randomUUID()});
    return {state:'completed',turnId:randomUUID()};
  };
  try{
    const attempt=()=>f.coordinator.updateRuntimeAtBoundary(()=>assert.fail('changed boundary must not download'));
    if(change==='identity')await assert.rejects(attempt(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
    else assert.equal(await attempt(),false);
  }finally{await f.coordinator.close();}
});


test('plugin maintenance owns the SAME SQLite lease and never overlaps incomplete delivery or retained pass',async t=>{
  const f=fixture(t);let calls=0;
  assert.equal(await f.coordinator.maintainPluginAtIdleBoundary(async guard=>{
    calls++;await guard();assert.equal(await f.coordinator.workOnce(),null);
    const other=createAssistantCoordinator({...f.options});
    try{await assert.rejects(other.workOnce(),{code:'ASSISTANT_COORDINATOR_BUSY'});}finally{await other.close();}
    return {state:'current'};
  }).then(v=>v.state),'current');
  f.events.push({id:randomUUID(),revision:'plugin-update-pending',taskId:f.taskId,wake:true});
  await f.coordinator.pollOnce();
  // Start one native attempt and retain its uncertainty instead of inventing a
  // completed receipt. Neither lease expiry nor a new updater permits restart.
  f.options.native.provision=async(_input,options)=>{options.startInvocation();throw Object.assign(new Error(),{code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});};
  await assert.rejects(f.coordinator.workOnce());
  assert.deepEqual(await f.coordinator.maintainPluginAtIdleBoundary(()=>assert.fail('must not update')),{state:'deferred'});
  assert.equal(calls,1);
});


test('an unfinished native intake also defers plugin restart even before a protected pass or task delivery exists',async t=>{
  const f=fixture(t);f.events.push({id:randomUUID(),revision:'intake-maintenance-fence',taskId:f.taskId,wake:true});
  await f.coordinator.pollOnce();
  const event=f.database.prepare('SELECT event_key,source_key FROM assistant_inbox_events LIMIT 1').get();
  f.database.prepare(`INSERT INTO assistant_owner_intakes(id,original_event_id,event_key,account_key,native_event_id,native_revision,
    source_key,source_revision,state,provision_id,delivery_id,native_started,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(randomUUID(),randomUUID(),event.event_key,'synthetic-account','synthetic-native-event','v1',event.source_key,0,'provisioning',randomUUID(),randomUUID(),1,1);
  assert.equal(f.activePass(),null);
  assert.deepEqual(await f.coordinator.maintainPluginAtIdleBoundary(()=>assert.fail('native intake is not idle')),{state:'deferred'});
});

test('a terminal cancelled PRE-BODY owner intake recovers automatically under fresh hooks without task/Run or send replay',async t=>{
 const f=fixture(t,{ownsDatabase:false});await f.coordinator.close();f.authority.state='done';
 const sourceId=randomUUID(),accountId=randomUUID(),ownerIdentityId=randomUUID(),key=`telegram-conversation/v1.${'f'.repeat(64)}`;
 const source={id:sourceId,companyId:f.companyId,deviceId:f.identity.deviceId,localAccountId:accountId,projectId:null,
  skillId:'telegram-mtproto',state:'active',revision:0,ownerTaskIntakeAllowed:true,executionVerified:false};
 let clock=Date.now(),poll=0,active=null,runs=0,provisions=0,sends=0,closed=0,hookWitness=null;
 let fingerprint='a'.repeat(64);
 const intakes=new Map(),markers=new Map();
 const client={...f.options.client,tasks:async()=>({bindings:[],nextCursor:null}),sourceAccounts:async()=>[source],sourceRoutes:async()=>[],
  ownerIdentities:async()=>({bindingRevision:'a'.repeat(64),identities:[{provider:'telegram',bindingId:ownerIdentityId,externalUserId:'123'}]}),
  beginSourceIntake:async input=>{assert.equal(input.senderExternalUserId,'123');assert.equal(input.ownerIdentityId,ownerIdentityId);
   if(!intakes.has(input.intakeId))intakes.set(input.intakeId,{schemaVersion:1,id:input.intakeId,companyId:f.companyId,
    sourceId,sourceRevision:0,eventId:input.eventId,threadId:input.threadId,state:'leased',readConfirmed:false,
    taskId:null,receiptId:null,leaseExpiresAt:new Date(clock+1800000).toISOString(),execution:f.execution.configuration});
   return structuredClone(intakes.get(input.intakeId));},
  readSourceIntake:async input=>structuredClone(intakes.get(input.intakeId)),
  cancelSourceIntake:async input=>{closed++;const current=intakes.get(input.intakeId);assert.equal(current.state,'leased');
   Object.assign(current,{state:'cancelled',receiptId:randomUUID()});return structuredClone(current);},
  confirmOwnerReply:async input=>{const current=intakes.get(input.intakePass.intakeId);assert.equal(current.receiptId,input.receiptId);
   current.state='replied';return structuredClone(current);}};
 const native={...f.options.native,readPrerequisites:async()=>({fingerprint}),
  readDelivery:async(_thread,id,options)=>options?.unreadOwnerPreflight
    ?hookWitness??{state:'uncertain'}:markers.get(id)??{state:'uncertain'},
  provision:async(input,options)=>{provisions++;options.startInvocation();const threadId=randomUUID();options.onThreadStarted(threadId);
   const result={state:'completed',threadId,turnId:randomUUID(),receipt:`codex:${threadId}:${randomUUID()}`};markers.set(input.deliveryId,result);return result;},
  run:async(input,options)=>{runs++;options.startInvocation();const current=intakes.get(input.intakeContext.intakeId);
   if(runs>1){assert.equal(current.readConfirmed,false);current.readConfirmed=true;current.state='reply_pending';current.receiptId=randomUUID();
    const inbox=createAssistantInbox({database:f.database});inbox.startOwnerReply(current.id,current.receiptId);sends++;
    inbox.confirmOwnerReply(current.id,{receiptId:current.receiptId,messageId:92});}
   const result={state:'completed',turnId:randomUUID(),receipt:`codex:${input.threadId}:${randomUUID()}`};markers.set(input.deliveryId,result);return result;}};
 const options={...f.options,client,native,now:()=>clock,passHost:{readActivePass:async()=>active,
  activatePass:async pass=>{assert.equal(active,null);active=pass;},releasePass:async outcome=>{assert.equal(outcome.id,active.passId);active=null;}},
  workspaceForIntake:async()=>process.cwd(),readSourceMonitor:async()=>({schemaVersion:1,baselineOnly:poll===0,nextCursor:String(poll++),hasMore:false,
   events:poll===1?[]:[{id:'message:123:9',revision:'b'.repeat(64),conversationKey:key,kind:'new',outgoing:false,attention:'direct',
    forwarded:false,viaBot:false,senderNamespace:'telegram_user_id',senderUserId:'123'}]})};
 let coordinator=createAssistantCoordinator(options);t.after(async()=>{await coordinator.close();f.database.close();});
 await coordinator.pollOnce();clock+=300001;await coordinator.pollOnce();
 await assert.rejects(coordinator.workOnce(),/INTAKE_REVIEW_REQUIRED/);assert.equal(runs,1);assert.ok(active);
 const original={...f.database.prepare('SELECT * FROM assistant_owner_intakes').get()};
 // A terminated but still leased turn never authorizes another native start.
 await coordinator.workOnce();assert.equal(runs,1);assert.equal(closed,0);
 clock+=1800001;await coordinator.workOnce();assert.equal(closed,1);assert.equal(active,null);
 createAssistantInbox({database:f.database}); // Existing source-key backfill precedes the immutable recovery snapshot.
 const cancelled={...f.database.prepare('SELECT * FROM assistant_owner_intakes WHERE id=?').get(original.id)};
 assert.equal(cancelled.outcome_state,'cancelled');assert.equal(cancelled.native_started,1);
 await coordinator.close();coordinator=createAssistantCoordinator(options);
 const nativeOriginal=intakes.get(original.id),terminal=markers.get(original.delivery_id);
 for(const denied of ['same_prerequisite','provider_refusal','wrong_turn','read_body','native_running','source_paused','native_unknown','native_task']){
  fingerprint=(denied==='same_prerequisite'?'a':'c').repeat(64);
  hookWitness=denied==='provider_refusal'?null:{state:'unread_owner_hook_refused',
    turnId:denied==='wrong_turn'?randomUUID():terminal.turnId};
  nativeOriginal.readConfirmed=denied==='read_body';nativeOriginal.state=denied==='native_unknown'?'leased':'cancelled';
  nativeOriginal.taskId=denied==='native_task'?randomUUID():null;
  source.state=denied==='source_paused'?'paused':'active';markers.set(original.delivery_id,denied==='native_running'?{state:'running'}:terminal);
  clock+=300001;await coordinator.workOnce();assert.equal(runs,1,denied+' cannot authorize another native invocation');
  assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_owner_intakes').get().n,1);
 }
 nativeOriginal.readConfirmed=false;nativeOriginal.state='cancelled';nativeOriginal.taskId=null;source.state='active';markers.set(original.delivery_id,terminal);
 clock+=300001;await coordinator.workOnce();assert.equal(runs,2);assert.equal(provisions,2,'fresh visible retry chat gets the current native catalogue');
 assert.equal(sends,1);assert.equal(closed,1);assert.equal(active,null);
 assert.deepEqual({...f.database.prepare('SELECT * FROM assistant_owner_intakes WHERE id=?').get(original.id)},
  {...cancelled,next_check_at:clock+300000},'the original start fence, native IDs and cancelled receipt remain intact');
 const rows=f.database.prepare('SELECT id,original_event_id,thread_id,retry_of_id,retry_ordinal,outcome_state FROM assistant_owner_intakes ORDER BY retry_ordinal').all();
 assert.equal(rows.length,2);assert.equal(rows[1].retry_of_id,original.id);assert.equal(rows[1].original_event_id,original.original_event_id);
 assert.notEqual(rows[1].thread_id,rows[0].thread_id);assert.equal(rows[1].outcome_state,'replied');
 await coordinator.close();coordinator=createAssistantCoordinator(options);clock+=300001;await coordinator.workOnce();
 assert.equal(runs,2);assert.equal(sends,1);assert.equal(f.passes.size,0);
 assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_deliveries').get().n,0);
 assert.equal(f.database.prepare('SELECT sum(processed)+sum(acked) n FROM assistant_inbox_events').get().n,0);
});

test('owner capacity cancels the unread lease promptly, persists pacing across restart and replies once in the SAME chat',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'owner-capacity-'));
 const file=path.join(directory,'inbox.sqlite');let database=new DatabaseSync(file),coordinator;
 const f=fixture(t,{database,ownsDatabase:false});await f.coordinator.close();f.authority.state='done';
 const sourceId=randomUUID(),accountId=randomUUID(),ownerIdentityId=randomUUID();
 const source={id:sourceId,companyId:f.companyId,deviceId:f.identity.deviceId,localAccountId:accountId,projectId:null,
  skillId:'telegram-mtproto',state:'active',revision:0,ownerTaskIntakeAllowed:true,executionVerified:false};
 let clock=Date.now(),poll=0,active=null,runs=0,provisions=0,cancels=0,sends=0;
 const intakes=new Map(),markers=new Map(),threads=[];
 const client={...f.options.client,tasks:async()=>({bindings:[],nextCursor:null}),sourceAccounts:async()=>[source],sourceRoutes:async()=>[],
  ownerIdentities:async()=>({bindingRevision:'a'.repeat(64),identities:[{provider:'telegram',bindingId:ownerIdentityId,externalUserId:'123'}]}),
  beginSourceIntake:async input=>{assert.equal(input.ownerIdentityId,ownerIdentityId);
   if(!intakes.has(input.intakeId))intakes.set(input.intakeId,{schemaVersion:1,id:input.intakeId,companyId:f.companyId,
    sourceId,sourceRevision:0,eventId:input.eventId,threadId:input.threadId,state:'leased',readConfirmed:false,
    taskId:null,receiptId:null,leaseExpiresAt:new Date(clock+1800000).toISOString(),execution:f.execution.configuration});
   return structuredClone(intakes.get(input.intakeId));},
  readSourceIntake:async input=>structuredClone(intakes.get(input.intakeId)),
  cancelSourceIntake:async input=>{cancels++;const current=intakes.get(input.intakeId);assert.equal(current.readConfirmed,false);
   assert.ok(Date.parse(current.leaseExpiresAt)>clock,'capacity recovery must not wait thirty minutes');
   const live=createAssistantInbox({database,now:()=>clock}).ownerIntake(input.intakeId);
   assert.equal(live.state,'uncertain');assert.equal(JSON.parse(live.model_capacity_json).waiting,false,'durable cancellation fence precedes HTTP');
   assert.throws(()=>createAssistantInbox({database}).startOwnerReply(input.intakeId,randomUUID()),{code:'ASSISTANT_INBOX_CONFLICT'});
   Object.assign(current,{state:'cancelled',receiptId:randomUUID()});return structuredClone(current);},
  confirmOwnerReply:async input=>{const current=intakes.get(input.intakePass.intakeId);assert.equal(current.receiptId,input.receiptId);
   current.state='replied';return structuredClone(current);}};
 const native={...f.options.native,readPrerequisites:async()=>({fingerprint:'c'.repeat(64)}),
  readDelivery:async(_thread,id)=>markers.get(id)??{state:'uncertain'},
  provision:async(input,options)=>{provisions++;options.startInvocation();const threadId=randomUUID();options.onThreadStarted(threadId);
   const result={state:'completed',threadId,turnId:randomUUID()};markers.set(input.deliveryId,result);return result;},
  run:async(input,options)=>{runs++;threads.push(input.threadId);options.startInvocation();const current=intakes.get(input.intakeContext.intakeId);
   if(runs===3){current.readConfirmed=true;current.state='reply_pending';current.receiptId=randomUUID();
    const inbox=createAssistantInbox({database,now:()=>clock});inbox.startOwnerReply(current.id,current.receiptId);sends++;
    inbox.confirmOwnerReply(current.id,{receiptId:current.receiptId,messageId:92});}
   const result={state:runs<3?'failed':'completed',turnId:randomUUID(),...(runs<3?{failure:'model_capacity'}:{})};
   markers.set(input.deliveryId,result);return result;}};
 const options={...f.options,client,native,now:()=>clock,passHost:{readActivePass:async()=>active,
  activatePass:async pass=>{assert.equal(active,null);active=pass;},releasePass:async outcome=>{assert.equal(outcome.id,active.passId);active=null;}},
  workspaceForIntake:async()=>process.cwd(),readSourceMonitor:async()=>({schemaVersion:1,baselineOnly:poll===0,nextCursor:String(poll++),hasMore:false,
   events:poll===1?[]:[{id:'message:123:9',revision:'b'.repeat(64),conversationKey:`telegram-conversation/v1.${'f'.repeat(64)}`,
    kind:'new',outgoing:false,attention:'direct',forwarded:false,viaBot:false,senderNamespace:'telegram_user_id',senderUserId:'123'}]})};
 const reopen=async()=>{await coordinator?.close();database.close();database=new DatabaseSync(file);coordinator=createAssistantCoordinator({...options,database});};
 coordinator=createAssistantCoordinator({...options,database});t.after(async()=>{await coordinator.close();database.close();await fs.rm(directory,{recursive:true,force:true});});
 await coordinator.pollOnce();clock+=300001;await coordinator.pollOnce();
 await coordinator.workOnce();assert.equal(runs,1);assert.equal(cancels,0);
 const original={...database.prepare('SELECT * FROM assistant_owner_intakes').get()},first=JSON.parse(original.model_capacity_json);
 assert.equal(first.nextAt,clock+60000);assert.equal(coordinator.modelCapacityRetryDelay(),60000);
 assert.equal((await coordinator.dispatchStatus()).failure?.code,'ASSISTANT_CODEX_MODEL_CAPACITY');
 await reopen();clock+=59999;await coordinator.workOnce();assert.equal(cancels,0);assert.equal(runs,1);
 assert.equal(JSON.parse(database.prepare('SELECT model_capacity_json FROM assistant_owner_intakes WHERE id=?').get(original.id).model_capacity_json).nextAt,first.nextAt);
 clock++;await coordinator.workOnce();assert.equal(cancels,1);
 await reopen();await coordinator.workOnce();assert.equal(runs,2);assert.equal(provisions,1,'reuse the permanent owner chat');
 const second=database.prepare('SELECT * FROM assistant_owner_intakes WHERE retry_of_id=?').get(original.id);
 assert.equal(second.original_event_id,original.original_event_id);assert.notEqual(second.delivery_id,original.delivery_id);
 const wait=JSON.parse(second.model_capacity_json);assert.equal(wait.firstAt,first.firstAt);assert.equal(wait.step,1);assert.equal(wait.nextAt,clock+300000);
 clock+=299999;await coordinator.workOnce();assert.equal(cancels,1);clock++;await coordinator.workOnce();assert.equal(cancels,2);
 await reopen();await coordinator.workOnce();assert.equal(runs,3);assert.equal(sends,1);assert.equal(active,null);
 assert.equal(new Set(threads).size,1);assert.equal(database.prepare('SELECT count(*) n FROM assistant_inbox_deliveries').get().n,0);
 clock+=3600000;await coordinator.workOnce();assert.equal(sends,1);assert.equal(runs,3);
 assert.equal(database.prepare('SELECT sum(processed)+sum(acked) n FROM assistant_inbox_events').get().n,0);
});

test('capacity backoff survives SQLite restart, continues beyond twenty attempts and never replays an original turn',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-capacity-')),file=path.join(directory,'inbox.sqlite');
  let database=new DatabaseSync(file),coordinator;
  const f=fixture(t,{database,ownsDatabase:false});coordinator=f.coordinator;
  const run=f.options.native.run,outcome=f.options.client.readBusinessOutcome;
  const reviews=new Map(),markers=new Set();let attempts=0,confirmed=false,resumes=0;
  f.options.native.readPrerequisites=async()=>({fingerprint:'a'.repeat(64)});
  f.options.native.readDelivery=async(_thread,id,options)=>f.deliveries.get(id)
    ??{state:'uncertain',...(options?.requireAbsentMarker?{markerEvidence:'absent'}:{})};
  f.options.client.readBusinessOutcome=async input=>{
    if(!confirmed)throw Object.assign(new Error('no business receipt'),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
    return outcome(input);
  };
  f.options.native.run=async(input,options)=>{
    assert.ok(!markers.has(input.deliveryId),'each attempted model turn has a NEW durable marker');markers.add(input.deliveryId);
    if(options.continuationReview){
      assert.equal(options.requireAbsentMarker,true);await options.beforeInvocation();
      assert.equal(input.threadId,f.activePass().threadId);
    }
    const result=await run(input,options);attempts++;
    result.turnId=result.receipt.split(':')[2];
    if(attempts<=25){result.state='failed';result.failure='model_capacity';}
    else confirmed=true;
    return result;
  };
  f.options.passHost.continuePass=async(input,saved)=>{
    const pass=f.passes.get(saved.deliveryId);
    let row=reviews.get(input.clientRequestId);
    if(!row){assert.equal(input.continuation,'review');row={id:randomUUID(),resumed:null};reviews.set(input.clientRequestId,row);}
    if(input.continuation==='resume'&&!row.resumed){
      assert.equal(pass.leaseRevision,input.expectedLeaseRevision);resumes++;
      Object.assign(pass,{state:'leased',leaseRevision:pass.leaseRevision+1,
        leaseExpiresAt:new Date(Date.parse(pass.leaseExpiresAt)+7200000).toISOString()});
      row.resumed={leaseRevision:pass.leaseRevision,leaseExpiresAt:pass.leaseExpiresAt};
    }
    return {schemaVersion:2,state:row.resumed?'resumed':'approved',reviewId:row.id,invocationId:row.id,
      terminalTurnId:input.terminalTurnId,expectedLeaseRevision:input.expectedLeaseRevision,questionPath:null,
      resumed:row.resumed,pass:{...pass}};
  };
  const reopen=async()=>{await coordinator.close();database.close();database=new DatabaseSync(file);coordinator=createAssistantCoordinator({...f.options,database});};
  try{
    await coordinator.pollOnce();await coordinator.workOnce();
    f.events.push({id:randomUUID(),revision:'capacity-event',taskId:f.taskId,wake:true});f.advance(300001);await coordinator.pollOnce();
    await assert.rejects(coordinator.workOnce(),/UNCERTAIN/);
    const deliveryId=f.activePass().deliveryId;
    let row=database.prepare('SELECT * FROM assistant_inbox_deliveries WHERE delivery_id=?').get(deliveryId);
    const first=JSON.parse(row.model_capacity_json),originalStart=row.native_started;
    assert.equal(first.nextAt-first.firstAt,60_000);
    for(let i=0;i<25;i++){
      await reopen();
      const waiting=JSON.parse(database.prepare('SELECT model_capacity_json FROM assistant_inbox_deliveries WHERE delivery_id=?').get(deliveryId).model_capacity_json);
      assert.equal(waiting.firstAt,first.firstAt);
      assert.equal((await coordinator.dispatchStatus()).failure.code,'ASSISTANT_CODEX_MODEL_CAPACITY');
      const count=attempts;
      assert.equal((await coordinator.workOnce()).state,'blocked');assert.equal(attempts,count,'poll does not defeat backoff');
      f.advance([60_000,300_000,900_000,1_800_000][Math.min(i,3)]);
      if(i<24){
        await assert.rejects(coordinator.workOnce(),/UNCERTAIN/);
        assert.equal(attempts,count+1);
      }else{
        // Once the original event settles, this same coordinator tick can
        // claim the single overdue timer with its own pass and native marker.
        assert.equal((await coordinator.workOnce()).state,'completed');
        assert.equal(attempts,count+2);
      }
    }
    assert.equal(attempts,27);assert.equal(resumes,25);assert.equal(f.activePass(),null);
    row=database.prepare('SELECT * FROM assistant_inbox_deliveries WHERE delivery_id=?').get(deliveryId);
    assert.equal(row.native_started,originalStart);assert.equal(row.state,'complete');
    assert.equal(database.prepare('SELECT count(*) n FROM assistant_pass_continuations WHERE delivery_id=?').get(deliveryId).n,25);
    assert.equal(database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_revision=?').get('capacity-event').processed,1);
    assert.equal(database.prepare(
      'SELECT count(*) n FROM assistant_inbox_deliveries WHERE scheduled=1 AND state=?'
    ).get('complete').n,1);
    const before=attempts;await reopen();await coordinator.workOnce();assert.equal(attempts,before);
  }finally{await coordinator.close();database.close();await fs.rm(directory,{recursive:true,force:true});}
});

for(const bootstrap of [false,true])test(`capacity during empty READY retains the original chat/claim and retries only a new READY marker (bootstrap=${bootstrap})`,async t=>{
  const f=fixture(t);let attempts=0,threadId=null;const markers=new Set();
  f.options.native.provision=async(input,options)=>{
    attempts++;
    assert.ok(!markers.has(input.deliveryId));markers.add(input.deliveryId);
    if(attempts===1){options.startInvocation();threadId=randomUUID();options.onThreadStarted(threadId);}
    else{
      assert.equal(input.threadId,threadId);await options.beforeInvocation();options.startInvocation();
      assert.notEqual(input.deliveryId,[...markers][0]);
    }
    const turnId=randomUUID(),result={state:attempts===1?'failed':'completed',turnId,threadId,
      receipt:`codex:${threadId}:${turnId}`,...(attempts===1?{failure:'model_capacity'}:{})};
    f.deliveries.set(input.deliveryId,result);
    if(attempts===1&&bootstrap)throw Object.assign(new Error('closed native bootstrap'),{code:'ASSISTANT_CODEX_MODEL_CAPACITY'});
    return result;
  };
  try{
    await f.coordinator.pollOnce();await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
    assert.equal((await f.coordinator.dispatchStatus()).failure.code,'ASSISTANT_CODEX_MODEL_CAPACITY');
    assert.equal((await f.coordinator.workOnce()).state,'blocked');assert.equal(attempts,1);
    f.advance(60_000);await f.coordinator.workOnce();assert.equal(attempts,2);
    assert.equal(f.coordinator.status()[0].threadId,threadId);
    assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_deliveries').get().n,1);
    assert.equal(f.database.prepare('SELECT native_started FROM assistant_inbox_deliveries').get().native_started,1);
  }finally{await f.coordinator.close();}
});

test('an unknown next READY restores ordinary dispatch review, never a repeated capacity launch',async t=>{
  const f=fixture(t);let attempts=0,threadId;
  f.options.native.provision=async(input,options)=>{
    attempts++;
    if(attempts===1){options.startInvocation();threadId=randomUUID();options.onThreadStarted(threadId);
      f.deliveries.set(input.deliveryId,{state:'failed',turnId:randomUUID(),failure:'model_capacity'});
      throw Object.assign(new Error('closed'),{code:'ASSISTANT_CODEX_MODEL_CAPACITY'});
    }
    await options.beforeInvocation();options.startInvocation();
    throw Object.assign(new Error('unknown GUI response'),{code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});
  };
  try{
    await f.coordinator.pollOnce();await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
    assert.deepEqual((await f.coordinator.dispatchStatus()).reasons,['model_capacity']);
    f.advance(60_000);await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
    assert.deepEqual((await f.coordinator.dispatchStatus()).reasons,['delivery_uncertain']);
    f.advance(86400_000);assert.equal((await f.coordinator.workOnce()).state,'blocked');assert.equal(attempts,2);
  }finally{await f.coordinator.close();}
});

for(const certificate of ['file','source'])for(const mode of ['success','lost_committed','lost_unknown','legacy_capability','wrong_terminal','other_certificate','unchanged_prerequisite',
 'bad_receipt','provider_attempt','unexpired','foreign_owner','capability_revoked','invalid_capability','invalid_lease'])test(`ordinary cancelled ${certificate}-read recovery uses its own native capability and one begin (${mode})`,async t=>{
 const capability=certificate==='file'?'readOnlyCancelledContextRecoveryProtocolVersion':'readOnlyCancelledSourceRecoveryProtocolVersion';
 const failure=certificate==='file'?'company_context_file_read_cancelled':'owner_source_read_deadline_cancelled';
 const f=fixture(t);await f.coordinator.close();
 const sourceId=randomUUID(),accountId=randomUUID(),ownerId=randomUUID(),threadId=randomUUID();
 const source={id:sourceId,companyId:f.companyId,deviceId:f.identity.deviceId,localAccountId:accountId,
  projectId:null,skillId:'telegram-mtproto',state:'active',revision:0,ownerTaskIntakeAllowed:true};
 f.options.client.tasks=async()=>({bindings:[],nextCursor:null});f.options.client.sourceAccounts=async()=>[source];
 f.options.client.sourceRoutes=async()=>[];
 f.options.client.ownerIdentities=async()=>({bindingRevision:'a'.repeat(64),identities:[{provider:'telegram',bindingId:ownerId,externalUserId:'123'}]});
 f.options.workspaceForIntake=async()=>process.cwd();
 const inbox=createAssistantInbox({database:f.database,now:f.options.now});
 const scope={origin:f.identity.origin,assistantId:f.identity.assistantId,companyId:f.companyId,provider:'telegram',accountId,bindingId:sourceId};
 inbox.register(scope);inbox.observeExternalSourceRevision(scope,0);
 inbox.commitPage(scope,{...inbox.claimPoll(scope),nextCursor:'1',hasMore:false,events:[{id:'message:123:1',revision:'a'.repeat(64),taskId:null,
  wake:false,providerWake:true,ownerIdentityId:ownerId,conversationKey:`telegram-conversation/v1.${'a'.repeat(64)}`}]});
 const original=inbox.ownerIntakes()[0];inbox.prepareOwnerIntake(original.id);inbox.startOwnerIntakeProvision(original.id);
 inbox.bindOwnerIntakeThread(original.id,threadId);inbox.readyOwnerIntake(original.id);
 inbox.rememberIntakePrerequisite(original.id,'a'.repeat(64));inbox.startOwnerIntake(original.id);inbox.confirmIntakeModelRead(original.id);
 const receiptId=randomUUID();inbox.finishOwnerIntake(original.id,{state:'cancelled',receiptId});inbox.settleOwnerIntake(original.id);
 if(mode==='provider_attempt')f.database.prepare('UPDATE assistant_owner_intakes SET reply_receipt_id=? WHERE id=?').run(randomUUID(),original.id);
 createAssistantInbox({database:f.database,now:f.options.now});
 const immutable={...f.database.prepare('SELECT * FROM assistant_owner_intakes WHERE id=?').get(original.id)};
 f.advance(300001);let begins=0,starts=0,sends=0,active=null;
 const common={schemaVersion:1,companyId:f.companyId,sourceId,sourceRevision:0,eventId:original.original_event_id,threadId,
  taskId:null,readConfirmed:true,ownerPrivateRead:true,execution:f.execution.configuration,
  leaseExpiresAt:new Date(f.options.now()+(mode==='unexpired'?1800000:-1)).toISOString(),readOnlyRecoveryProtocolVersion:1,readOnlyContinuationProtocolVersion:1,
  ...(mode==='legacy_capability'?{}:{[capability]:mode==='invalid_capability'?2:1})};
 if(mode==='foreign_owner')common.ownerPrivateRead=false;
 if(mode==='invalid_lease')common.leaseExpiresAt='UNKNOWN';
 const outcomes=new Map([[original.id,{...common,id:original.id,state:'cancelled',receiptId:mode==='bad_receipt'?randomUUID():receiptId}]]);
 f.options.passHost={readActivePass:async()=>active,activatePass:async value=>{assert.equal(active,null);active=value;},
  releasePass:async value=>{assert.equal(value.id,active.passId);active=null;}};
 let originalReads=0;
 f.options.client.readSourceIntake=async input=>{
  const value=outcomes.get(input.intakeId);if(!value)throw Object.assign(new Error('unknown admission'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
  const result=structuredClone(value);
  if(input.intakeId===original.id&&++originalReads>1&&mode==='capability_revoked')delete result[capability];
  return result;
 };
 f.options.client.beginSourceIntake=async input=>{
  assert.equal(++begins,1,'lost begin never permits another POST');
  const metadata=JSON.parse(inbox.ownerIntake(input.intakeId).readonly_recovery_json);
  assert.equal(metadata.beginAttempted,true);assert.equal(input.eventId,original.original_event_id);assert.equal(input.threadId,threadId);
  assert.equal(input.readOnlyRecovery.readOnlyContinuation,true);assert.equal(input.readOnlyRecovery.cancelledContextRead,undefined);
  const value={...common,id:input.intakeId,state:'leased',receiptId:null,readConfirmed:false,ownerPrivateRead:false,
   leaseExpiresAt:new Date(f.options.now()+1800000).toISOString(),readOnlyRecovery:{...input.readOnlyRecovery,replyOnly:true}};
  if(mode!=='lost_unknown')outcomes.set(input.intakeId,value);
  if(mode.startsWith('lost_'))throw Object.assign(new Error('lost begin outcome'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
  return structuredClone(value);
 };
 f.options.native.readPrerequisites=async()=>({fingerprint:(mode==='unchanged_prerequisite'?'a':'b').repeat(64)});
 f.options.native.provision=async()=>assert.fail('a read recovery retains the permanent owner chat');
 f.options.native.readDelivery=async(thread,marker,options)=>{
  assert.equal(thread,threadId);
  if(marker===original.delivery_id){
   assert.equal(options[certificate==='file'?'cancelledContextRead':'cancelledSourceRead'],true);assert.equal(options.readOnlyContinuation,undefined);
   assert.equal(options[certificate==='file'?'cancelledSourceRead':'cancelledContextRead'],undefined,'the other capability is never inferred');
   return {state:'completed',turnId:randomUUID(),...(mode==='wrong_terminal'?{}:{readOnlyFailure:mode==='other_certificate'
    ?certificate==='file'?'owner_source_read_deadline_cancelled':'company_context_file_read_cancelled':failure})};
  }
  return f.deliveries.get(marker)??{state:'uncertain'};
 };
 f.options.native.run=async(input,options)=>{
  assert.equal(++starts,1);assert.equal(options.replyOnlyRecovery,true);
  assert.equal(input.threadId,threadId);assert.equal(input.intakeContext.eventId,original.original_event_id);
  options.startInvocation();inbox.confirmIntakeModelRead(active.passId);
  const delivered=randomUUID();inbox.startOwnerReply(active.passId,delivered);sends++;
  inbox.confirmOwnerReply(active.passId,{receiptId:delivered,messageId:81});
  Object.assign(outcomes.get(active.passId),{state:'replied',receiptId:delivered,readConfirmed:true,ownerPrivateRead:true});
  const result={state:'completed',turnId:randomUUID()};f.deliveries.set(input.deliveryId,result);return result;
 };
 let coordinator=createAssistantCoordinator(f.options);
 try{
  await coordinator.workOnce().catch(error=>assert.match(error.code,/UNAVAILABLE|UNCERTAIN/u));
  await coordinator.close();f.advance(300001);coordinator=createAssistantCoordinator(f.options);
  await coordinator.workOnce().catch(error=>assert.match(error.code,/UNAVAILABLE|UNCERTAIN/u));
  assert.equal(begins,['success','lost_committed','lost_unknown'].includes(mode)?1:0);
  assert.equal(starts,['success','lost_committed'].includes(mode)?1:0);assert.equal(sends,starts);
  const {next_check_at:beforeCheck,...before}=immutable;
  const {next_check_at:afterCheck,...after}=f.database.prepare('SELECT * FROM assistant_owner_intakes WHERE id=?').get(original.id);
  assert.deepEqual(after,before,'old cancellation, receipt, lease, marker and provider fences remain immutable');
  assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_deliveries').get().n,0);
  assert.equal(f.database.prepare('SELECT sum(processed)+sum(acked) n FROM assistant_inbox_events').get().n,0);
 }finally{await coordinator.close();}
});
for(const profile of ['generation','dispatch'])for(const mode of ['success','lost_committed','lost_unknown','no_capability','bad_receipt','foreign_ancestor',
  'attempted','wrong_terminal','unchanged_prerequisite',...(profile==='dispatch'?['later_uncertain','later_unknown_send','later_native_pending']:[])])test(`${profile} positive continuation correction is bounded and durable (${mode})`,async t=>{
 const f=fixture(t);await f.coordinator.close();
 const sourceId=randomUUID(),accountId=randomUUID(),ownerId=randomUUID(),threadId=randomUUID();
 const source={id:sourceId,companyId:f.companyId,deviceId:f.identity.deviceId,localAccountId:accountId,
  projectId:null,skillId:'telegram-mtproto',state:'active',revision:0,ownerTaskIntakeAllowed:true};
 f.options.client.tasks=async()=>({bindings:[],nextCursor:null});f.options.client.sourceAccounts=async()=>[source];
 f.options.client.sourceRoutes=async()=>[];
 f.options.client.ownerIdentities=async()=>({bindingRevision:'a'.repeat(64),identities:[{provider:'telegram',bindingId:ownerId,externalUserId:'123'}]});
 f.options.workspaceForIntake=async()=>process.cwd();
 const inbox=createAssistantInbox({database:f.database,now:f.options.now});
 const scope={origin:f.identity.origin,assistantId:f.identity.assistantId,companyId:f.companyId,provider:'telegram',accountId,bindingId:sourceId};
 inbox.register(scope);inbox.observeExternalSourceRevision(scope,0);
 inbox.commitPage(scope,{...inbox.claimPoll(scope),nextCursor:'1',hasMore:false,events:[{id:'message:123:1',revision:'a'.repeat(64),taskId:null,wake:false,
  providerWake:true,ownerIdentityId:ownerId,conversationKey:`telegram-conversation/v1.${'a'.repeat(64)}`}]});
 const original=inbox.ownerIntakes()[0];inbox.prepareOwnerIntake(original.id);inbox.startOwnerIntakeProvision(original.id);
 inbox.bindOwnerIntakeThread(original.id,threadId);inbox.readyOwnerIntake(original.id);
 inbox.rememberIntakePrerequisite(original.id,'a'.repeat(64));inbox.startOwnerIntake(original.id);inbox.confirmIntakeModelRead(original.id);
 const positive=randomUUID();inbox.startOwnerReply(original.id,positive);inbox.confirmOwnerReply(original.id,{receiptId:positive,messageId:77});
 inbox.finishOwnerIntake(original.id,{state:'replied',receiptId:positive});inbox.settleOwnerIntake(original.id);f.advance(1);
 let cancelled=inbox.retryReadonlyOwnerIntake(original.id,{receiptId:positive,terminalTurnId:randomUUID(),
  previousPrerequisiteKey:'a'.repeat(64),prerequisiteKey:'b'.repeat(64),technicalReplyCorrection:true});
 inbox.startReadonlyIntakeBegin(cancelled.id);inbox.startOwnerIntake(cancelled.id);inbox.confirmIntakeModelRead(cancelled.id);

 const negative=randomUUID();inbox.finishOwnerIntake(cancelled.id,{state:'cancelled',receiptId:negative});inbox.settleOwnerIntake(cancelled.id);
 const oldCancelled=cancelled;f.advance(1);
 const prior=inbox.retryReadonlyOwnerIntake(oldCancelled.id,{receiptId:negative,terminalTurnId:randomUUID(),
  previousPrerequisiteKey:'b'.repeat(64),prerequisiteKey:'c'.repeat(64),readOnlyContinuation:true});
 inbox.startReadonlyIntakeBegin(prior.id);inbox.startOwnerIntake(prior.id);inbox.confirmIntakeModelRead(prior.id);
 const delivered=randomUUID();inbox.startOwnerReply(prior.id,delivered);inbox.confirmOwnerReply(prior.id,{receiptId:delivered,messageId:79});
 inbox.finishOwnerIntake(prior.id,{state:'replied',receiptId:delivered});inbox.settleOwnerIntake(prior.id);
 cancelled=prior;let generationParent,later;
 if(profile==='dispatch'){
  f.advance(1);generationParent=prior;
  cancelled=inbox.retryReadonlyOwnerIntake(prior.id,{receiptId:delivered,terminalTurnId:randomUUID(),
   previousPrerequisiteKey:'c'.repeat(64),prerequisiteKey:'d'.repeat(64),generationReplyCorrection:true});
  inbox.startReadonlyIntakeBegin(cancelled.id);inbox.startOwnerIntake(cancelled.id);inbox.confirmIntakeModelRead(cancelled.id);
  const receiptId=randomUUID();inbox.startOwnerReplyAbandonment(cancelled.id,receiptId);
  inbox.finishOwnerIntake(cancelled.id,{state:'reply_abandoned',receiptId});inbox.settleOwnerIntake(cancelled.id);
  f.advance(300001); // Only the existing injected test clock, so the ordinary source poll is due.
  inbox.commitPage(scope,{...inbox.claimPoll(scope),nextCursor:'later',hasMore:false,events:[{id:'message:123:2',revision:'b'.repeat(64),
   taskId:null,wake:false,providerWake:true,ownerIdentityId:ownerId,conversationKey:`telegram-conversation/v1.${'a'.repeat(64)}`}]});
  later=inbox.ownerIntakes().find(row=>row.original_event_id!==original.original_event_id);
  assert.equal(inbox.prepareOwnerIntake(later.id).thread_id,threadId); // Ordinary permanent-chat reuse.
  inbox.startOwnerIntake(later.id);inbox.confirmIntakeModelRead(later.id);
  const positive=randomUUID();inbox.startOwnerReply(later.id,positive);inbox.confirmOwnerReply(later.id,{receiptId:positive,messageId:80});
  inbox.finishOwnerIntake(later.id,{state:'replied',receiptId:positive});inbox.settleOwnerIntake(later.id);
  later=inbox.ownerIntake(later.id);
  if(mode==='later_uncertain')f.database.prepare("UPDATE assistant_owner_intakes SET state='uncertain',settled=0 WHERE id=?").run(later.id);
  if(mode==='later_unknown_send')f.database.prepare('UPDATE assistant_owner_intakes SET reply_message_id=NULL WHERE id=?').run(later.id);
 }
 if(mode==='attempted'){
  if(profile==='dispatch')f.database.prepare('UPDATE assistant_owner_intakes SET reply_receipt_id=? WHERE id=?').run(randomUUID(),cancelled.id);
  else f.database.prepare('UPDATE assistant_owner_intakes SET reply_message_id=NULL WHERE id=?').run(cancelled.id);
 }
 createAssistantInbox({database:f.database,now:f.options.now});
 const snapshots=f.database.prepare('SELECT * FROM assistant_owner_intakes ORDER BY id').all();
 f.advance(300001);
 const common={schemaVersion:1,companyId:f.companyId,sourceId,sourceRevision:0,eventId:original.original_event_id,threadId,
  taskId:null,readConfirmed:true,ownerPrivateRead:true,execution:f.execution.configuration,
  leaseExpiresAt:new Date(f.options.now()-1).toISOString(),readOnlyRecoveryProtocolVersion:1,readOnlyReplyCorrectionProtocolVersion:1,
  readOnlyContinuationProtocolVersion:1,...(mode==='no_capability'&&profile==='generation'?{}:{readOnlyGenerationCorrectionProtocolVersion:1}),
  ...(mode==='no_capability'&&profile==='dispatch'?{}:{readOnlyReplyDispatchCorrectionProtocolVersion:1})};
 const metadata=JSON.parse(inbox.ownerIntake(cancelled.id).readonly_recovery_json);delete metadata.beginAttempted;
 const outcomes=new Map([[original.id,{...common,id:original.id,state:'replied',receiptId:positive}],
  [oldCancelled.id,{...common,id:oldCancelled.id,state:'cancelled',receiptId:negative,readOnlyRecovery:{...JSON.parse(oldCancelled.readonly_recovery_json),beginAttempted:undefined,replyOnly:true}}],
  [cancelled.id,{...common,id:cancelled.id,state:profile==='dispatch'?'reply_abandoned':'replied',receiptId:profile==='dispatch'?inbox.ownerIntake(cancelled.id).outcome_receipt:delivered,readOnlyRecovery:{...metadata,replyOnly:true}}]]);
 delete outcomes.get(oldCancelled.id).readOnlyRecovery.beginAttempted;
 if(generationParent){
  const binding=JSON.parse(inbox.ownerIntake(generationParent.id).readonly_recovery_json);delete binding.beginAttempted;
  outcomes.set(generationParent.id,{...common,id:generationParent.id,state:'replied',receiptId:delivered,readOnlyRecovery:{...binding,replyOnly:true}});
  outcomes.set(later.id,{...common,id:later.id,eventId:later.original_event_id,state:mode==='later_native_pending'?'reply_pending':'replied',receiptId:later.outcome_receipt});
 }
 if(mode==='bad_receipt')outcomes.get(cancelled.id).receiptId=randomUUID();
 if(mode==='foreign_ancestor')outcomes.get(original.id).eventId=randomUUID();
 let begins=0,starts=0,sends=0,active=null;
 f.options.passHost={readActivePass:async()=>active,activatePass:async value=>{assert.equal(active,null);active=value;},
  releasePass:async value=>{assert.equal(value.id,active.passId);active=null;}};
 f.options.client.readSourceIntake=async input=>{
  const value=outcomes.get(input.intakeId);if(!value)throw Object.assign(new Error('unknown admission'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
  return structuredClone(value);
 };
 f.options.client.beginSourceIntake=async input=>{
  begins++;assert.equal(begins,1,'one durable attempt, including across a coordinator restart');
  assert.equal(JSON.parse(inbox.ownerIntake(input.intakeId).readonly_recovery_json).beginAttempted,true);
  assert.equal(input.eventId,original.original_event_id);assert.equal(input.threadId,threadId);
  assert.equal(input.readOnlyRecovery[profile==='dispatch'?'replyDispatchCorrection':'generationReplyCorrection'],true);assert.equal(input.readOnlyRecovery.technicalReplyCorrection,undefined);
  const value={...common,id:input.intakeId,state:'leased',receiptId:null,readConfirmed:false,ownerPrivateRead:false,
   leaseExpiresAt:new Date(f.options.now()+1800000).toISOString(),readOnlyRecovery:{...input.readOnlyRecovery,replyOnly:true}};
  if(mode!=='lost_unknown')outcomes.set(input.intakeId,value);
  if(mode.startsWith('lost_'))throw Object.assign(new Error('lost begin outcome'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
  return structuredClone(value);
 };
 f.options.native.readPrerequisites=async()=>({fingerprint:(profile==='dispatch'?(mode==='unchanged_prerequisite'?'d':'e'):(mode==='unchanged_prerequisite'?'c':'d')).repeat(64)});
 f.options.native.provision=async()=>assert.fail('a continuation must reuse the permanent owner chat');
 f.options.native.readDelivery=async(thread,marker,options)=>{
  assert.equal(thread,threadId);
  if(marker===cancelled.delivery_id){
   if(profile==='dispatch'){assert.equal(options.replyDispatchCorrection,true);assert.equal(options.settledReplySuccessors.length,1);assert.equal(options.settledReplySuccessors[0].receiptId,later.outcome_receipt);}
   else assert.equal(options.generationReplyCorrection.receiptId,delivered);
   return {state:'completed',turnId:randomUUID(),...(mode==='wrong_terminal'?{}:{readOnlyFailure:profile==='dispatch'?'owner_reply_dispatch_refused':'company_context_generation_changed_reply'})};}
  return f.deliveries.get(marker)??{state:'uncertain'};
 };
 f.options.native.run=async(input,options)=>{
  starts++;assert.equal(starts,1);assert.equal(input.threadId,threadId);assert.equal(input.intakeContext.eventId,original.original_event_id);
  assert.equal(options.replyOnlyRecovery,true);assert.equal(options.technicalReplyCorrection===true,profile==='generation');
  options.startInvocation();inbox.confirmIntakeModelRead(active.passId);
  const receiptId=randomUUID();inbox.startOwnerReply(active.passId,receiptId);sends++;
  inbox.confirmOwnerReply(active.passId,{receiptId,messageId:79});
  Object.assign(outcomes.get(active.passId),{state:'replied',receiptId,readConfirmed:true,ownerPrivateRead:true});
  const result={state:'completed',turnId:randomUUID()};f.deliveries.set(input.deliveryId,result);return result;
 };
 let coordinator=createAssistantCoordinator(f.options);
 try{
  await coordinator.workOnce().catch(error=>assert.match(error.code,/UNAVAILABLE|UNCERTAIN/u));
  await coordinator.close();f.advance(300001);coordinator=createAssistantCoordinator(f.options);
  await coordinator.workOnce().catch(error=>assert.match(error.code,/UNAVAILABLE|UNCERTAIN/u));
  assert.equal(begins,['success','lost_committed','lost_unknown'].includes(mode)?1:0);
  assert.equal(starts,['success','lost_committed'].includes(mode)?1:0);assert.equal(sends,starts);
  const immutable=rows=>rows.map(({next_check_at,...row})=>row);
  const oldIds=new Set(snapshots.map(row=>row.id));
  assert.deepEqual(immutable(f.database.prepare('SELECT * FROM assistant_owner_intakes ORDER BY id').all().filter(row=>oldIds.has(row.id))),
   immutable(snapshots),'only the existing read-only inspection backoff may advance; no receipt, lease, send fence or event is rewritten');
  assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_deliveries').get().n,0);
  assert.equal(f.database.prepare('SELECT sum(processed)+sum(acked) n FROM assistant_inbox_events').get().n,0);
 }finally{await coordinator.close();}
});

for(const mode of ['confirmed','lost_committed','lost_unconfirmed','unproven'])test(`recovered triage ignore preserves the original receipt and never reruns the pass (${mode})`,async t=>{
  const f=fixture(t);await f.coordinator.close();
  const sourceId=randomUUID(),accountId=randomUUID(),threadId=randomUUID(),terminalTurnId=randomUUID(),originalReceiptId=randomUUID();
  const scope={origin:f.identity.origin,assistantId:f.identity.assistantId,companyId:f.companyId,provider:'telegram',accountId,bindingId:sourceId};
  f.options.client.tasks=async()=>({bindings:[],nextCursor:null});f.options.workspaceForIntake=async()=>process.cwd();
  const inbox=createAssistantInbox({database:f.database,now:f.options.now});
  inbox.register(scope);inbox.observeExternalSourceRevision(scope,0);
  const poll=inbox.claimPoll(scope);
  inbox.commitPage(scope,{...poll,nextCursor:'1',hasMore:false,events:[{id:'message:123:1',revision:'a'.repeat(64),taskId:null,
    wake:false,providerWake:true,conversationKey:`telegram-conversation/v1.${'a'.repeat(64)}`}]});
  inbox.queueExistingTaskIntakes(scope,{sourceRevision:0,eventKeys:inbox.pendingExternalRoutes(scope).map(row=>row.event_key)});
  const {id}=inbox.ownerIntakes()[0];inbox.freezeExistingTaskIntake(id);inbox.prepareOwnerIntake(id);inbox.startOwnerIntakeProvision(id);
  inbox.bindOwnerIntakeThread(id,randomUUID());
  const provision=inbox.prepareTriageProvision(id,new Date(f.options.now()-1000).toISOString());
  inbox.startTriageProvision(id,provision.markerId);inbox.bindTriageProvision(id,provision.markerId,threadId);
  inbox.readyTriageProvision(id,provision.markerId);inbox.startTriageAttachment(id,provision.markerId);inbox.startOwnerIntake(id);
  inbox.finishOwnerIntake(id,{state:'cancelled',receiptId:originalReceiptId});f.advance(300001);
  const original=inbox.ownerIntake(id);const locator={companyId:f.companyId,sourceId,intakeId:id};
  const expected={...locator,threadId,eventIds:original.eventIds,sourceRevision:0,originalReceiptId,terminalTurnId};
  const positive={...expected,receiptId:randomUUID(),state:'ignored'};
  let proofReads=0,posts=0,confirmed=0,receipt=null;
  f.options.native.readRejectedTriageIgnore=async(thread,delivery,pass,events)=>{
    proofReads++;assert.equal(thread,threadId);assert.equal(delivery,original.delivery_id);assert.deepEqual(pass,locator);assert.deepEqual(events,original.eventIds);
    return mode==='unproven'?null:{terminalTurnId};};
  f.options.client.readRejectedTriageIgnore=async request=>{assert.deepEqual(request,expected);return receipt;};
  f.options.client.reconcileRejectedTriageIgnore=async request=>{
    posts++;assert.deepEqual(request,expected);assert.equal(inbox.rejectedTriageIgnore(id).receiptId,null);
    if(mode!=='lost_unconfirmed')receipt=positive;
    if(mode.startsWith('lost_'))throw Object.assign(new Error(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
    return receipt;};
  f.options.onBusinessConfirmed=async()=>{confirmed++;};
  f.options.native.run=async()=>assert.fail('the original model turn is never started again');
  let c=createAssistantCoordinator(f.options);
  try{await c.workOnce();}finally{await c.close();}
  f.advance(300001);c=createAssistantCoordinator(f.options);
  try{await c.workOnce();}finally{await c.close();}
  assert.equal(posts,mode==='unproven'?0:1);
  assert.equal(proofReads,mode==='unproven'?2:1);
  assert.equal(confirmed,receipt?1:0);
  assert.equal(inbox.rejectedTriageIgnore(id)?.receiptId??null,receipt?.receiptId??null);
  assert.deepEqual({...inbox.ownerIntake(id),next_check_at:original.next_check_at},original,'preserve every original journal field apart from pacing');
  assert.equal(f.activePass(),null);assert.deepEqual(f.counts(),{starts:0,provisions:0,runs:0,acks:0});
});

for(const ending of ['completed','interrupted','receipt-appeared'])test(`one read-only task continuation after exact native expiry (${ending})`,async t=>{
  const f=fixture(t),ordinaryRun=f.options.native.run,ordinaryOutcome=f.options.client.readBusinessOutcome;
  const oldTurn=randomUUID(),oldMarker=randomUUID(),parentTurn=randomUUID(),newMarker=randomUUID();
  let durableOutcome=false,owned=false,views=0,renewals=0,attempts=0;
  const timers=[],setTimer=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',(callback,delay,...args)=>{
    timers.push(delay);return setTimer(callback,delay,...args);
  });
  f.authority.workMode='task';
  f.options.native.readPrerequisites=async()=>({fingerprint:'a'.repeat(64)});
  f.options.client.readBusinessOutcome=async args=>durableOutcome?ordinaryOutcome(args):{schemaVersion:1,state:'pending'};
  f.options.native.readDelivery=async(_thread,marker,options)=>{
    if(marker===oldMarker)return {state:options.interruptedTaskRead?'interrupted_task_read':'uncertain',turnId:oldTurn};
    if(marker===newMarker&&ending==='interrupted')return {state:'uncertain',turnId:randomUUID()};
    return f.deliveries.get(marker)??{state:'uncertain'};
  };
  f.options.passHost.continuePass=async (args,expected)=>{
    assert.deepEqual(expected,f.activePass());const pass=f.passes.get(expected.deliveryId);
    assert.equal(args.terminalTurnId,oldTurn);
    if(args.continuation==='review')views++;
    if(args.continuation==='resume'){
      assert.ok(owned,'only the native owner authorizes renewal');
      assert.equal(pass.state,'review_required');assert.equal(pass.leaseRevision,args.expectedLeaseRevision);renewals++;
      Object.assign(pass,{state:'leased',leaseRevision:pass.leaseRevision+1,leaseExpiresAt:new Date(f.options.now()+1200000).toISOString()});
    }
    return {schemaVersion:2,state:renewals?'resumed':'approved',reviewId:newMarker,invocationId:newMarker,
      resumed:renewals?{leaseRevision:pass.leaseRevision,leaseExpiresAt:pass.leaseExpiresAt}:null,pass:{...pass}};
  };
  f.options.native.run=async(input,options)=>{
    if(!options.taskReadRecovery)return ordinaryRun(input,options);
    attempts++;
    assert.equal(input.deliveryId,newMarker);assert.equal(input.threadId,f.activePass().threadId);
    assert.equal(options.taskReadRecovery.parentTurnId,parentTurn);
    assert.equal(options.taskReadRecovery.terminalMarkerId,oldMarker);
    if(!owned)throw Object.assign(new Error(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
    assert.equal(options.passTimeoutMs,30*60_000,'one outer bound includes preflight');
    const nativeLeaseTimersBefore=timers.filter(delay=>delay===20*60_000).length;
    if(ending==='receipt-appeared')durableOutcome=true;
    await options.beforeInvocation();
    assert.equal(timers.filter(delay=>delay===20*60_000).length,nativeLeaseTimersBefore+1,'sample only the exact renewed lease once');
    if(ending==='interrupted'){options.startInvocation();return {state:'uncertain'};}
    durableOutcome=true;return ordinaryRun(input,options);
  };
  try{
    f.events.push({id:randomUUID(),revision:'original',taskId:f.taskId,wake:true});
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
    const original=f.activePass(),pass=f.passes.get(original.deliveryId);
    const inbox=createAssistantInbox({database:f.database,now:f.options.now});
    const first=inbox.preparePassContinuation(original.deliveryId,{passId:original.passId,expectedLeaseRevision:0,
      terminalTurnId:parentTurn,terminalMarkerId:original.deliveryId,prerequisiteKey:'a'.repeat(64)});
    inbox.updatePassContinuation(original.deliveryId,first.clientRequestId,{reviewId:oldMarker,resumeAttempted:true,resumed:true,started:true});
    inbox.markDeliveryUncertain(original.deliveryId);
    assert.equal((await f.coordinator.workOnce()).state,'blocked');assert.equal(views,0);
    f.advance(21*60_000);Object.assign(pass,{state:'review_required',leaseRevision:1});
    await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
    assert.equal(views,1);assert.equal(renewals,0);assert.equal(inbox.readPassContinuation(original.deliveryId).started,false);
    owned=true;
    if(ending==='interrupted'){
      await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN|REVIEW_REQUIRED/);
      f.advance(21*60_000);Object.assign(pass,{state:'review_required'});
      assert.equal((await f.coordinator.workOnce()).state,'blocked');
      assert.ok(f.activePass());assert.equal(inbox.readPassContinuation(original.deliveryId).started,true);
      assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(f.events[0].id).processed,0);
    }else if(ending==='receipt-appeared'){
      await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
      assert.ok(f.activePass());assert.equal(inbox.readPassContinuation(original.deliveryId).started,false);
    }else{
      await f.coordinator.workOnce();assert.equal(f.activePass(),null);
      assert.equal(f.database.prepare('SELECT state FROM assistant_inbox_deliveries WHERE delivery_id=?').get(original.deliveryId).state,'complete');
    }
    assert.equal(views,1);assert.equal(renewals,ending==='receipt-appeared'?0:1);assert.equal(attempts,2);
  }finally{await f.coordinator.close();}
});
test('read-only prelude verifies the unchanged real private Git checkout',async t=>{
  const cwd=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'assistant-guide-tree-')));
  t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  const git=args=>runGit(args,{cwd});
  await git(['init']);
  await fs.writeFile(path.join(cwd,'WORK.md'),'original work state\n');
  await fs.writeFile(path.join(cwd,'.gitignore'),'/AGENTS.md\n/ignored.txt\n');
  await git(['add','--all']);
  await git(['-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-m','fixture base']);
  await fs.writeFile(path.join(cwd,'AGENTS.md'),'generated client control\n');
  const baseHead=(await git(['rev-parse','HEAD'])).stdout.trim();
  const witness={workspaceId:randomUUID(),runId:randomUUID(),baseHead};
  const metadata={...witness,scopeType:'task',workspaceDirectory:cwd,materializedHead:baseHead};
  const verify=()=>verifyAssistantReadOnlyPrelude({metadata,witness});
  await verify();
  await fs.writeFile(path.join(cwd,'ignored.txt'),'unexpected retained material\n');
  await assert.rejects(verify(),{code:'ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED'});
  await fs.unlink(path.join(cwd,'ignored.txt'));
  await git(['update-index','--assume-unchanged','WORK.md']);
  await assert.rejects(verify(),{code:'ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED'});
  await git(['update-index','--no-assume-unchanged','WORK.md']);
  await fs.writeFile(path.join(cwd,'WORK.md'),'uncommitted user result\n');
  await assert.rejects(verify(),{code:'ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED'});
  assert.equal(await fs.readFile(path.join(cwd,'WORK.md'),'utf8'),'uncommitted user result\n');
});

for(const ending of ['completed','interrupted','unproven','lost-renewal','technical-prelude','read-only-guides','retained-handoff'])
  test('event-free scheduled original uses the same pass across restart ('+ending+')',async t=>{
    const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-scheduled-recovery-'));
    const filename=path.join(directory,'queue.sqlite');
    let database=new DatabaseSync(filename);
    const f=fixture(t,{database,ownsDatabase:false});
    let coordinator=f.coordinator,successfulBasis=true,owned=false,original=null;
    const ordinaryRun=f.options.native.run,ordinaryOutcome=f.options.client.readBusinessOutcome;
    const originalTurn=randomUUID(),retryMarker=randomUUID();
    const retained=ending==='retained-handoff';
    const readOnlyGuides=ending==='read-only-guides';
    const technicalPrelude=readOnlyGuides?{kind:'read_only_skill_guides_v2',workspaceId:randomUUID(),runId:randomUUID(),
      baseHead:'a'.repeat(40),historicalSkillReleases:[{skillId:'fixture-signed-guide',releaseId:randomUUID(),packageSha256:'b'.repeat(64)}]}
      :retained||ending==='technical-prelude'?{kind:'local_skill_diagnostics_v1',
      workspaceId:randomUUID(),runId:randomUUID(),skillId:'telegram-mtproto',releaseId:randomUUID(),projectId:randomUUID()}:undefined;
    const interruptedTurn=randomUUID(),finishMarker=randomUUID();
    const oldProof=retained?{locators:{workspaceId:technicalPrelude.workspaceId,runId:technicalPrelude.runId,releaseId:technicalPrelude.releaseId,
      browserGrantId:randomUUID(),questionId:randomUUID(),questionRequestId:randomUUID(),
      controlReceiptId:randomUUID(),controlId:randomUUID(),controlRequestId:randomUUID()},
      automaticFiles:true,handoffSha256:'b'.repeat(64),replacements:[{pathSha256:'c'.repeat(64),contentSha256:'d'.repeat(64)}]}:null;
    const finishLocators=retained?{...oldProof.locators,checkpointId:randomUUID(),draftHead:'a'.repeat(40)}:null;
    let nativeEvidence=false,finishReviews=0,finishRenewals=0,finishStarts=0;
    let provisionedNotice=0,rootStarts=0,reviews=0,renewals=0,recoveryStarts=0;
    let changedFile,changeUnderWriter=false;
    if(readOnlyGuides){
      // Enter the recovery through the production host, including the exact
      // local Run lookup and its before/after metadata comparison. Stubbing
      // the coordinator's verifier would hide an unconditional host refusal.
      const root=path.join(assistantTaskStorageDirectory(directory,{...f.identity,companyId:f.companyId,taskId:f.taskId}),
        'workspaces',technicalPrelude.workspaceId);
      const cwd=path.join(root,'workspace');
      await ensurePrivateDirectory(cwd);
      await runGit(['init','--quiet'],{cwd});
      await runGit(['-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','--allow-empty','--quiet','-m','base'],{cwd});
      technicalPrelude.baseHead=(await runGit(['rev-parse','HEAD'],{cwd})).stdout.trim();
      await writePrivateJsonFile(path.join(root,'.trelio-run.json'),{
        schemaVersion:3,origin:f.identity.origin,scopeType:'task',company:{id:f.companyId},
        workspaceId:technicalPrelude.workspaceId,runId:technicalPrelude.runId,workspaceDirectory:cwd,
        baseHead:technicalPrelude.baseHead,materializedHead:technicalPrelude.baseHead,
      });
      changedFile=path.join(cwd,'unsaved.txt');
      const {client}=f.options;
      client.sourceAccounts=async()=>[];
      client.sourceRoutes=async()=>[];
      // This native pass has no final candidate, local edits or checkpoint.
      client.readTaskPortableFinishEvidence=async()=>null;
      client.readTaskLocalDraftEvidence=async()=>null;
      client.readTaskIntermediateDraftEvidence=async()=>null;
      client.readHealth=async()=>({code:'dispatch_review_required',revision:1});
      client.reportHealth=async input=>{
        assert.equal(input.clearedReason,'dispatch_review_required');
        assert.equal(f.activePass(),null);
        provisionedNotice++;
      };
    }
    const openCoordinator=async()=>{
      if(!readOnlyGuides)return createAssistantCoordinator({...f.options,database});
      const host=await createAssistantRuntimeHost({context:async action=>action(f.options.client,{
        ...f.options.passHost,readIdentity:async()=>f.identity,readActivation:async()=>null,withSetupLock:action=>action(),
      }),dependencies:{directory,ensureDirectory:async()=>{},now:f.options.now,timeZone:'Europe/Moscow',native:f.options.native,
        readHookReadiness:f.options.native.readPrerequisites,
        openDatabase:async()=>({database,close:async()=>{}}),
        readStatus:async()=>({structuredContent:{schemaVersion:1,assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,
          authorizedByUserId:f.memberId,businessReady:true,availableCapabilities:['task_context','task_mutations','task_pass_outcome',
            'workspace_execution','owner_decisions','background_service']}}),
      }});
      return {...host.coordinator,close:()=>host.close()};
    };
    f.authority.workMode='task';
    Object.assign(f.continuation,{cadence:'daily',dailyLocalTime:'20:00'});
    f.options.onBusinessConfirmed=async()=>{
      assert.equal(f.activePass(),null);
      provisionedNotice++;
    };
    f.options.native.readPrerequisites=async()=>({fingerprint:'a'.repeat(64)});
    f.options.client.readBusinessOutcome=async args=>successfulBasis?ordinaryOutcome(args):{schemaVersion:1,state:'pending'};
    if(retained)f.options.client.readTaskRetainedFinishEvidence=async ({locators,expectedLeaseRevision})=>{
      assert.deepEqual(locators,oldProof.locators);
      assert.equal(expectedLeaseRevision,1);
      return nativeEvidence?finishLocators:null;
    };
    f.options.native.readDelivery=async(_thread,marker,options={})=>{
      if(marker===original?.deliveryId){
        if(options.interruptedTaskRead){
          assert.equal(options.interruptedTaskRead.initialScheduled,true);
          assert.equal(options.interruptedTaskRead.parentTurnId,undefined);
          assert.deepEqual(options.interruptedTaskRead.taskPass,
            {companyId:original.companyId,taskId:original.taskId,passId:original.passId});
          if(ending!=='unproven')return {state:'interrupted_task_read',turnId:originalTurn,...(technicalPrelude?{technicalPrelude}:{})};
        }
        return {state:'uncertain',turnId:originalTurn};
      }
      if(marker===retryMarker&&ending==='interrupted')return {state:'uncertain',turnId:randomUUID()};
      if(marker===retryMarker&&retained)return options.interruptedWorkspaceDraft?.retainedHandoff===true
        ?{state:'interrupted_retained_handoff',turnId:interruptedTurn,proof:oldProof}:{state:'uncertain',turnId:interruptedTurn};
      return f.deliveries.get(marker)??{state:'uncertain'};
    };
    f.options.passHost.continuePass=async(args,expected)=>{
      const pass=f.passes.get(expected.deliveryId);
      assert.deepEqual(expected,original);
      if(args.retainedFinish){
        assert.deepEqual(args.retainedFinish,finishLocators);
        assert.equal(args.terminalTurnId,interruptedTurn);
        assert.equal(args.expectedLeaseRevision,1);
        if(args.continuation==='review')finishReviews++;
        if(args.continuation==='resume'){
          assert.ok(owned);assert.equal(finishRenewals++,0);
          Object.assign(pass,{state:'leased',leaseRevision:pass.leaseRevision+1,
            leaseExpiresAt:new Date(f.options.now()+1200000).toISOString()});
        }
        return {schemaVersion:4,state:finishRenewals?'resumed':'approved',reviewId:finishMarker,invocationId:finishMarker,
          resumed:finishRenewals?{leaseRevision:pass.leaseRevision,leaseExpiresAt:pass.leaseExpiresAt}:null,pass:{...pass}};
      }
      assert.equal(args.terminalTurnId,originalTurn);
      assert.deepEqual(args.technicalPrelude,technicalPrelude);
      if(args.continuation==='review')reviews++;
      if(args.continuation==='resume'){
        assert.ok(owned);
        assert.equal(renewals++,0);
        Object.assign(pass,{state:'leased',leaseRevision:pass.leaseRevision+1,
          leaseExpiresAt:new Date(f.options.now()+1200000).toISOString()});
        if(ending==='lost-renewal')throw Object.assign(new Error(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
      }
      return {schemaVersion:technicalPrelude?3:2,state:renewals?'resumed':'approved',reviewId:retryMarker,invocationId:retryMarker,
        resumed:renewals?{leaseRevision:pass.leaseRevision,leaseExpiresAt:pass.leaseExpiresAt}:null,pass:{...pass}};
    };
    if(readOnlyGuides)f.options.client.continueTaskPass=args=>f.options.passHost.continuePass(args,f.activePass());
    f.options.native.run=async(input,options)=>{
      if(retained&&options.workspaceDraftRecovery){
        assert.equal(input.deliveryId,finishMarker);
        assert.equal(input.threadId,original.threadId);
        assert.equal(input.taskContext.scheduled,true);
        const expected={workspaceId:finishLocators.workspaceId,runId:finishLocators.runId,finishPending:true,
          retainedHandoff:{...oldProof,locators:finishLocators}};
        assert.deepEqual(options.workspaceDraftRecovery.workspaceDraft,expected);
        assert.deepEqual(readAssistantWorkspaceDraftRecovery(database,original),expected);
        if(!owned)throw Object.assign(new Error(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
        await options.beforeInvocation();finishStarts++;
      }else if(options.taskReadRecovery){
        assert.equal(input.deliveryId,retryMarker);
        assert.equal(input.threadId,original.threadId);
        assert.equal(options.taskReadRecovery.initialScheduled,true);
        assert.equal(options.taskReadRecovery.terminalMarkerId,original.deliveryId);
        if(!owned)throw Object.assign(new Error(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
        if(changeUnderWriter)await fs.writeFile(changedFile,'local work appeared under the writer');
        try{await options.beforeInvocation();}
        finally{if(changeUnderWriter)await fs.unlink(changedFile);}
        recoveryStarts++;
        if(ending==='interrupted'||retained){options.startInvocation();return {state:'uncertain'};}
      }else if(!successfulBasis&&!original){
        assert.equal(input.taskContext.scheduled,true);
        original=f.activePass();
        rootStarts++;
        options.startInvocation();
        return {state:'uncertain'};
      }
      successfulBasis=true;
      return ordinaryRun(input,options.taskReadRecovery?{...options,beforeInvocation:undefined}:options);
    };
    try{
      await coordinator.close();coordinator=await openCoordinator();
      await coordinator.pollOnce();await coordinator.workOnce();
      f.events.push({id:randomUUID(),revision:'first',taskId:f.taskId,wake:true});
      f.advance(300001);await coordinator.pollOnce();await coordinator.workOnce();
      assert.equal(provisionedNotice,1);
      const schedule=coordinator.status()[0];
      f.advance(schedule.nextRunAt-f.options.now());
      successfulBasis=false;
      await assert.rejects(coordinator.workOnce(),/UNCERTAIN/);
      assert.equal(rootStarts,1);
      assert.equal((await coordinator.workOnce()).state,'blocked');
      assert.equal(reviews,0,'the original live lease cannot be renewed as recovery');
      const pass=f.passes.get(original.deliveryId);
      f.advance(21*60_000);pass.state='review_required';
      if(ending==='unproven'){
        assert.equal((await coordinator.workOnce()).state,'blocked');
        assert.equal(reviews,0);assert.equal(renewals,0);assert.equal(recoveryStarts,0);
        assert.equal(provisionedNotice,1);
        return;
      }
      if(readOnlyGuides){
        await fs.writeFile(changedFile,'uncommitted local work');
        assert.equal((await coordinator.workOnce()).state,'blocked');
        assert.equal(reviews,0,'unverified local state cannot reserve a native continuation');
        await fs.unlink(changedFile);
      }
      await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
      const readIntent=()=>createAssistantInbox({database,now:f.options.now}).readPassContinuation(original.deliveryId);
      assert.equal(renewals,0);assert.equal(readIntent().started,false);
      await coordinator.close();database.close();
      database=new DatabaseSync(filename);coordinator=await openCoordinator();
      assert.deepEqual(readIntent().taskReadParent,{initialScheduled:true,...(technicalPrelude?{technicalPrelude}:{})});
      owned=true;
      if(retained){
        await assert.rejects(coordinator.workOnce(),/UNCERTAIN/);
        f.advance(21*60_000);pass.state='review_required';
        assert.equal((await coordinator.workOnce()).state,'blocked');
        assert.equal(finishReviews,0,'no server handoff proof means no continuation');
        nativeEvidence=true;owned=false;
        await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
        assert.equal(finishReviews,1);assert.equal(finishRenewals,0);
        await coordinator.close();database.close();
        database=new DatabaseSync(filename);coordinator=createAssistantCoordinator({...f.options,database});
        owned=true;
        await coordinator.workOnce();
        assert.equal(finishReviews,1);assert.equal(finishRenewals,1);assert.equal(finishStarts,1);
        assert.equal(f.activePass(),null);assert.equal(provisionedNotice,2);
        const settled=coordinator.status()[0];
        assert.equal(settled.nextRunAt,schedule.nextRunAt+86400000);
        f.advance(settled.nextRunAt-f.options.now());
        await coordinator.workOnce();
        assert.equal(provisionedNotice,3);
      }else if(ending==='interrupted'){
        await assert.rejects(coordinator.workOnce(),/UNCERTAIN/);
        f.advance(21*60_000);pass.state='review_required';
        assert.equal((await coordinator.workOnce()).state,'blocked');
        assert.equal(provisionedNotice,1);
        assert.equal(f.activePass().deliveryId,original.deliveryId);
      }else{
        if(readOnlyGuides){
          // A positively identified change under the owned writer must stop
          // before consuming the reservation or starting the new turn.
          // Change it after the preliminary read in this very invocation.
          changeUnderWriter=true;
          await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
          assert.equal(renewals,0);
          assert.equal(readIntent().started,false);
          changeUnderWriter=false;
        }
        if(ending==='lost-renewal'){
          await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
          assert.equal(readIntent().resumeAttempted,true);
          assert.equal(readIntent().started,false);
        }
        await coordinator.workOnce();
        assert.equal(provisionedNotice,2);
        assert.equal(f.activePass(),null);
        const settled=coordinator.status()[0];
        assert.equal(settled.nextRunAt,schedule.nextRunAt+86400000);
        await coordinator.workOnce();
        assert.equal(provisionedNotice,2);
        f.advance(settled.nextRunAt-f.options.now());await coordinator.workOnce();
        assert.equal(provisionedNotice,3);
        assert.equal(coordinator.status()[0].threadId,original.threadId);
      }
      assert.equal(readIntent().started,true);
      assert.equal(rootStarts,1);assert.equal(reviews,1);assert.equal(renewals,1);assert.equal(recoveryStarts,1);
    }finally{await coordinator.close();database.close();await fs.rm(directory,{recursive:true,force:true});}
  });


for(const retained of [false,true])test(`intermediate checkpoint resumes the original owner-answer pass across restart (${retained?'retained':'portable'})`,async t=>{
  const f=fixture(t),questionId=randomUUID(),originalTurn=randomUUID(),marker=randomUUID();
  f.authority.workMode='task';
  await f.coordinator.close();
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-intermediate-checkpoint-'));
  const filename=path.join(directory,'journal.sqlite');
  const native=f.options.native,client=f.options.client,readOutcome=client.readBusinessOutcome;
  const checkpoint={workspaceId:randomUUID(),runId:randomUUID(),checkpointId:randomUUID(),draftHead:'a'.repeat(40)};
  let witness=checkpoint,untrackedFile;
  if(retained){
    // Create the same protected task namespace and actual private Git state.
    // The production factory must perform its own check before reservation
    // and under the final writer, even if the native history mock accepts.
    const root=path.join(assistantTaskStorageDirectory(directory,{...f.identity,companyId:f.companyId,taskId:f.taskId}),'workspaces',checkpoint.workspaceId);
    const workspaceDirectory=path.join(root,'workspace');
    await ensurePrivateDirectory(workspaceDirectory);
    const options={cwd:workspaceDirectory};
    await runGit(['init','--quiet'],options);
    const commit=message=>runGit(['-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','--quiet','-m',message],options);
    await runGit(['-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','--allow-empty','--quiet','-m','base'],options);
    const head=async()=>(await runGit(['rev-parse','HEAD'],options)).stdout.trim();
    const baseHead=await head();
    await fs.writeFile(path.join(workspaceDirectory,'WORK.md'),'fixture draft');
    await runGit(['add','WORK.md'],options);
    await commit('draft');
    checkpoint.draftHead=await head();
    witness={...checkpoint,retainedLocalCheckpoint:true};
    await writePrivateJsonFile(path.join(root,'.trelio-run.json'),{
      schemaVersion:3,origin:f.identity.origin,scopeType:'task',company:{id:f.companyId},
      runId:checkpoint.runId,workspaceId:checkpoint.workspaceId,workspaceDirectory,baseHead,
      draftHead:checkpoint.draftHead,latestDraftCheckpointId:checkpoint.checkpointId,leaseId:randomUUID(),fencingToken:2,
    });
    untrackedFile=path.join(workspaceDirectory,'unsaved.txt');
  }
  let original,database,host,writerReady=false,qualified=false,businessComplete=false,reviews=0,renewals=0,starts=0,clears=0;
  // Enter via the production factory. A disconnected host-only device
  // method would let isolated coordinator and HTTP fixtures pass separately.
  client.sourceAccounts=async()=>[];
  client.sourceRoutes=async()=>[];
  client.readHealth=async()=>({code:'dispatch_review_required',revision:1});
  client.reportHealth=async input=>{assert.equal(input.clearedReason,'dispatch_review_required');clears++;};
  const openHost=()=>createAssistantRuntimeHost({context:async action=>action(client,{
    ...f.options.passHost,readIdentity:async()=>f.identity,readActivation:async()=>null,withSetupLock:action=>action(),
  }),dependencies:{directory,ensureDirectory:async()=>{},now:f.options.now,timeZone:'UTC',native,
    readHookReadiness:async()=>({fingerprint:'b'.repeat(64)}),
    openDatabase:async()=>{database=new DatabaseSync(filename);return {database,close:async()=>database.close()};},
    readStatus:async()=>({structuredContent:{schemaVersion:1,assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,
      authorizedByUserId:f.memberId,businessReady:true,availableCapabilities:['task_context','task_mutations','task_pass_outcome',
        'workspace_execution','owner_decisions','background_service']}}),
  }});
  native.readPrerequisites=async()=>({fingerprint:'b'.repeat(64)});
  client.readBusinessOutcome=async args=>businessComplete?readOutcome(args):{schemaVersion:1,state:'pending'};
  client.readTaskIntermediateDraftEvidence=async args=>{
    assert.equal(retained,false,'a supported context supplies the checkpoint without a second native selector');
    assert.equal(args.passId,original.passId);
    assert.equal(args.expectedLeaseRevision,0);
    return checkpoint;
  };
  if(retained)client.readTaskRecoveryContext=async args=>{
    const {companyId,taskId,passId,bindingId,bindingRevision,deliveryId,threadId}=original;
    assert.deepEqual(args,{companyId,taskId,passId,bindingId,bindingRevision,deliveryId,threadId,expectedLeaseRevision:0});
    return {draftEvidence:{intermediateDraft:checkpoint}};
  };
  native.readDelivery=async(thread,id,{interruptedWorkspaceDraft}={})=>{
    assert.equal(thread,original.threadId);
    assert.equal(id,original.deliveryId);
    if(interruptedWorkspaceDraft?.intermediateDraft){
      assert.deepEqual(interruptedWorkspaceDraft.intermediateDraft.checkpoint,checkpoint);
      assert.deepEqual(interruptedWorkspaceDraft.intermediateDraft.workStateContext.ownerQuestionIds,[questionId]);
      if(qualified)return {state:'interrupted_task_checkpoint',turnId:originalTurn,checkpoint:witness};
    }
    return {state:'uncertain',turnId:originalTurn};
  };
  client.continueTaskPass=async args=>{
    assert.deepEqual(f.activePass(),original);
    assert.deepEqual(args.intermediateDraft,witness);
    assert.equal(args.terminalTurnId,originalTurn);
    const live=f.passes.get(original.deliveryId);
    if(args.continuation==='review')reviews++;
    if(args.continuation==='resume'){
      assert.equal(renewals++,0);
      Object.assign(live,{state:'leased',leaseRevision:1,leaseExpiresAt:new Date(f.options.now()+1_200_000).toISOString()});
    }
    return {schemaVersion:6,state:renewals?'resumed':'approved',reviewId:marker,invocationId:marker,
      resumed:renewals?{leaseRevision:1,leaseExpiresAt:live.leaseExpiresAt}:null,pass:{...live}};
  };
  const run=native.run=async(input,options)=>{
    assert.deepEqual(input.taskContext.ownerQuestionIds,[questionId]);
    if(!original){
      original=f.activePass();
      options.startInvocation();
      return {state:'uncertain'};
    }
    assert.equal(input.deliveryId,marker);
    assert.deepEqual(options.taskReadRecovery.intermediateDraft,witness);
    if(!writerReady)throw Object.assign(new Error('busy'),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
    await options.beforeInvocation();
    options.startInvocation();starts++;businessComplete=true;
    return {state:'completed',turnId:randomUUID(),receipt:`codex:${original.threadId}:${randomUUID()}`};
  };
  try{
    host=await openHost();
    let {coordinator}=host;
    await coordinator.pollOnce();await coordinator.workOnce();
    f.events.push({id:randomUUID(),revision:'owner-reply',taskId:f.taskId,wake:true,ownerQuestionId:questionId});
    f.advance(300001);await coordinator.pollOnce();
    await assert.rejects(coordinator.workOnce(),/UNCERTAIN/);
    f.advance(21*60_000);f.passes.get(original.deliveryId).state='review_required';
    assert.equal((await coordinator.workOnce()).state,'blocked');
    assert.deepEqual([reviews,renewals,starts],[0,0,0]);
    qualified=true;
    if(retained){
      await fs.writeFile(untrackedFile,'dirty before reservation');
      assert.equal((await coordinator.workOnce()).state,'blocked');
      assert.deepEqual([reviews,renewals,starts],[0,0,0]);
      await fs.unlink(untrackedFile);
    }
    await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
    assert.deepEqual([reviews,renewals,starts],[1,0,0]);
    await host.close();
    host=await openHost();coordinator=host.coordinator;
    const inbox=createAssistantInbox({database,now:f.options.now});
    assert.deepEqual(inbox.readPassContinuation(original.deliveryId).taskReadParent,{intermediateDraft:witness});
    writerReady=true;
    if(retained){
      native.run=async(...args)=>{
        await fs.writeFile(untrackedFile,'changed after observation and writer acquisition');
        return run(...args);
      };
      await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
      assert.deepEqual([reviews,renewals,starts],[1,0,0]);
      native.run=run;
      await fs.unlink(untrackedFile);
    }
    await coordinator.workOnce();
    assert.deepEqual([reviews,renewals,starts],[1,1,1]);
    assert.equal(clears,1);
    assert.equal(f.activePass(),null);
    assert.equal(coordinator.status()[0].threadId,original.threadId);
  }finally{await host?.close();await fs.rm(directory,{recursive:true,force:true});}
});

for(const {local,settled,retry=false,provider=false,rootDelivery=false,readContinuation=false} of [{local:false,settled:false},{local:true,settled:false},
  {local:true,settled:true,readContinuation:true},
  {local:false,settled:true},{local:true,settled:true},{local:true,settled:true,retry:true},
  {local:true,settled:true,provider:true},{local:true,settled:true,provider:true,rootDelivery:true},
  {local:true,settled:true,provider:true,rootDelivery:true,retry:true}])test(
  `native draft recovery keeps save and original outcome independent (local=${local}, settled=${settled}, retry=${retry}, provider=${provider}, root=${rootDelivery}, readContinuation=${readContinuation})`,async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-outcome-recovery-'));
  const filename=path.join(directory,'journal.sqlite');
  let database=new DatabaseSync(filename);
  const f=fixture(t,{database,ownsDatabase:false});
  f.authority.workMode='task';
  Object.assign(f.continuation,{cadence:'daily',dailyLocalTime:'20:00'});
  await f.coordinator.close();
  const native=f.options.native, client=f.options.client,readBusinessOutcome=client.readBusinessOutcome;
  const run={workspaceId:randomUUID(),runId:randomUUID()},acceptedHead='a'.repeat(40);
  const intermediate=provider&&!rootDelivery;
  const hasCheckpoint=intermediate||readContinuation;
  const basis={...run,baseHead:'b'.repeat(40),anchorHead:(hasCheckpoint?'f':'b').repeat(40),checkpointId:hasCheckpoint?randomUUID():null};
  const receipt=local?basis:{...run,checkpointId:randomUUID(),draftHead:acceptedHead};
  // Retain an artifact-only delta in the provider case. Its journal witness
  // must survive writer acquisition, acceptance and the later outcome read.
  const replacements=provider?[]:[{pathSha256:'c'.repeat(64),contentSha256:'d'.repeat(64)}],deltaSha256='e'.repeat(64);
  const artifact={pathSha256:'1'.repeat(64),contentSha256:'2'.repeat(64),sizeBytes:154};
  const historicalSkillReleases=[{skillId:'email-imap-smtp',releaseId:randomUUID(),packageSha256:'3'.repeat(64)}];
  const hasArtifact=provider||readContinuation;
  const savedLocalDraft={basis:{...basis,deltaSha256,...(provider?{historicalSkillReleases}:{})},replacements,
    ...(hasArtifact?{retainedArtifacts:[artifact]}:{})};
  let inspectCount=0;
  if(local)f.options.inspectLocalDraft=async(_pass,selected,received,_signal,artifacts)=>{
    assert.deepEqual(selected,inspectCount++===0?basis:savedLocalDraft.basis);
    assert.deepEqual(received,replacements);
    assert.deepEqual(artifacts,hasArtifact?[artifact]:undefined);
    return deltaSha256;
  };
  const originalTurn=randomUUID(),marker=randomUUID(),settlementTurn=randomUUID();
  const sourceMarkerId=randomUUID(),initialRevision=readContinuation?2:provider?1:0;
  const outcomeMarker=randomUUID(),outcomeTurn=randomUUID(),priorReceiptId=randomUUID();
  const retryMarker=randomUUID(),retryTurn=randomUUID();
  let handoffObservation='missing',retainedHandoffReads=0;
  let original,admitted=false,completedSave=false,reviews=0,renewals=0,starts=0,saveReads=0,outcomeObservations=0;
  let writerBusy=true,confirmed=false,outcomeReviews=0,outcomeRenewals=0,outcomeStarts=0,retryStarts=0;
  const questionId=randomUUID(),questionRequestId=randomUUID();
  const preservedSchedule={priorReceiptId,cadence:'daily',timeZone:'Europe/Moscow',dailyLocalTime:'20:00'};
  const providerEffect={schemaVersion:1,kind:'outbound_delivery',sourceMarkerId,sourceTurnId:originalTurn,
    attemptSha256:'4'.repeat(64),artifact,replyHeaderSha256:'5'.repeat(64)};
  const evidence={...run,acceptedHead,...(provider?{historicalSkillReleases,
    ...(rootDelivery?{rootDelivery:{sourceMarkerId,sourceTurnId:originalTurn},nativeControlReceipts:[]}:{providerEffect})
  }:readContinuation?{localResult:{sourceMarkerId,sourceTurnId:originalTurn},nativeControlReceipts:[]}
    :{questionId,questionRequestId})};
  let providerChecks=0,providerIntact=false;
  if(hasArtifact) f.options.verifyRecoveredProviderOutcome=async(pass,value)=>{
    assert.deepEqual(pass,original);
    assert.deepEqual(value,rootDelivery?{...evidence,providerEffect}:readContinuation
      ?{...evidence,localResultArtifacts:[artifact]}:evidence);
    providerChecks++;
    return providerIntact;
  };
  const plan={saveReviewId:marker,evidence,schedule:preservedSchedule};
  if(settled) client.readTaskRecoveredOutcomeEvidence=async args=>{
    outcomeObservations++;
    assert.equal(args.passId,original.passId);
    assert.equal(args.expectedLeaseRevision,initialRevision+(retry&&outcomeStarts===1?2:1));
    assert.deepEqual({workspaceId:args.workspaceId,runId:args.runId},run);
    assert.equal(args.acceptedHead,acceptedHead);
    if(rootDelivery){
      assert.deepEqual(args.rootDelivery,evidence.rootDelivery);
      assert.deepEqual(args.nativeControlReceipts,[]);
      assert.equal(args.providerEffect,undefined,'native reservation receives structural evidence only');
    }
    return preservedSchedule;
  };
  native.readPrerequisites=async()=>({fingerprint:'b'.repeat(64)});
  let coordinator=createAssistantCoordinator(f.options);
  try{
    await coordinator.pollOnce();await coordinator.workOnce();
    f.events.push({id:randomUUID(),revision:'first',taskId:f.taskId,wake:true});
    f.advance(300001);await coordinator.pollOnce();await coordinator.workOnce();
    const schedule=coordinator.status()[0];
    f.advance(schedule.nextRunAt-f.options.now());
    client.readBusinessOutcome=async args=>confirmed?readBusinessOutcome(args):{schemaVersion:1,state:'pending'};
    client[local?'readTaskLocalDraftEvidence':'readTaskPortableFinishEvidence']=async args=>{
      assert.equal(args.passId,original.passId);
      assert.equal(args.expectedLeaseRevision,initialRevision);
      return admitted?receipt:null;
    };
    if(!local)client.readTaskRecoveryContext=async()=>assert.fail('a final checkpoint keeps its separate terminal-task selector');
    native.readDelivery=async(_thread,id,options={})=>{
      if(id===outcomeMarker){
        assert.ok(confirmed||retry&&outcomeStarts===1);
        if(options.recoveredWorkspaceOutcome){
          assert.deepEqual(options.recoveredWorkspaceOutcome.retry,{plan,retryFromReviewId:outcomeMarker,terminalTurnId:outcomeTurn});
          assert.equal(options.recoveredWorkspaceOutcome.saveTurnId,settlementTurn);
          return {state:'recovered_outcome_observed',turnId:outcomeTurn,evidence,...(rootDelivery?{rootDeliveryProof:providerEffect}:{})};
        }
        return {state:'completed',turnId:outcomeTurn,receipt:`codex:${original.threadId}:${outcomeTurn}`};
      }
      if(id===(hasCheckpoint?sourceMarkerId:original?.deliveryId)){
        if(options.interruptedWorkspaceDraft?.retainedHandoff){
          assert.equal(readContinuation,true);
          retainedHandoffReads++;
          // An absent older proof is normal. An observed different turn is
          // independent uncertainty and cannot select another save mode.
          if(handoffObservation==='unavailable')
            throw Object.assign(new Error('read unavailable'),{code:'ASSISTANT_CODEX_READ_UNAVAILABLE'});
          return handoffObservation==='changed_turn'?{state:'uncertain',turnId:retryTurn}:{state:'uncertain'};
        }
        if(options.interruptedWorkspaceDraft?.localDraftBasis){
          assert.deepEqual(options.interruptedWorkspaceDraft.localDraftBasis,basis);
          return {state:'interrupted_local_draft',turnId:originalTurn,replacements,
            ...(hasArtifact?{retainedArtifacts:[artifact]}:{}),...(provider?{historicalSkillReleases}:{})};
        }
        if(options.interruptedWorkspaceDraft?.portableFinish){
          assert.deepEqual(options.interruptedWorkspaceDraft.portableFinish,receipt);
          return {state:'interrupted_portable_finish',turnId:originalTurn};
        }
        return {state:'uncertain',turnId:originalTurn};
      }
      assert.equal(id,marker);
      if(options.recoveredWorkspaceOutcome){
        assert.deepEqual(options.recoveredWorkspaceOutcome.receipt,receipt);
        assert.equal(options.recoveredWorkspaceOutcome.originalTurnId,originalTurn);
        assert.equal(options.recoveredWorkspaceOutcome.saveTurnId,settlementTurn);
        assert.equal(options.recoveredWorkspaceOutcome.sourceMarkerId,hasCheckpoint?sourceMarkerId:undefined);
        if(rootDelivery)assert.equal(options.recoveredWorkspaceOutcome.assistantId,original.assistantId);
        return settled?{state:'recovered_outcome_observed',turnId:settlementTurn,evidence,
          ...(rootDelivery?{rootDeliveryProof:providerEffect}:readContinuation?{localResultArtifacts:[artifact]}:{})}:{state:'uncertain'};
      }
      const inspectSave=options.acceptedPortableFinish??options.acceptedLocalDraft;
      if(inspectSave){
        assert.deepEqual(inspectSave.receipt,receipt);
        saveReads++;
        return {state:'portable_finish_saved',turnId:settlementTurn,acceptedHead};
      }
      return completedSave?{state:'completed',turnId:settlementTurn,receipt:`codex:${original.threadId}:${settlementTurn}`}:{state:'uncertain'};
    };
    f.options.passHost.continuePass=async(args,pass)=>{
      assert.deepEqual(pass,original);
      const live=f.passes.get(original.deliveryId);
      if(args.recoveredOutcome){
        const isRetry=args.recoveredOutcome.retryFromReviewId!==undefined;
        const selectedMarker=isRetry?retryMarker:outcomeMarker;
        const requiredRevision=initialRevision+(isRetry?2:1);
        assert.deepEqual(args.recoveredOutcome,isRetry?{...plan,retryFromReviewId:outcomeMarker}:plan);
        assert.equal(args.terminalTurnId,isRetry?outcomeTurn:settlementTurn);
        assert.equal(args.expectedLeaseRevision,requiredRevision);
        if(args.continuation==='review')outcomeReviews++;
        else assert.equal(args.reviewId,selectedMarker);
        if(args.continuation==='resume'){
          assert.equal(outcomeRenewals++,isRetry?1:0);
          Object.assign(live,{state:'leased',leaseRevision:requiredRevision+1,leaseExpiresAt:new Date(f.options.now()+1200000).toISOString()});
        }
        const resumed=outcomeRenewals>=(isRetry?2:1);
        return {schemaVersion:8,state:resumed?'resumed':'approved',reviewId:selectedMarker,invocationId:selectedMarker,
          resumed:resumed?{leaseRevision:requiredRevision+1,leaseExpiresAt:live.leaseExpiresAt}:null,pass:{...live}};
      }
      if(local)assert.deepEqual(args.localDraft,savedLocalDraft.basis);
      else assert.deepEqual(args.portableFinish,receipt);
      assert.equal(args.terminalTurnId,originalTurn);
      if(args.continuation==='review')reviews++;
      if(args.continuation==='resume'){
        assert.equal(renewals++,0);
        Object.assign(live,{state:'leased',leaseRevision:initialRevision+1,leaseExpiresAt:new Date(f.options.now()+1200000).toISOString()});
      }
      return {schemaVersion:local?7:5,state:renewals?'resumed':'approved',reviewId:marker,invocationId:marker,
        resumed:renewals?{leaseRevision:initialRevision+1,leaseExpiresAt:live.leaseExpiresAt}:null,pass:{...live}};
    };
    native.run=async(input,options)=>{
      if(!original){
        original=f.activePass();
        if(rootDelivery){
          // The original scheduled delivery has no intermediate predecessor.
          // Obtain its real admitted marker from the coordinator fixture.
          providerEffect.sourceMarkerId=original.deliveryId;
          evidence.rootDelivery.sourceMarkerId=original.deliveryId;
        }
        options.startInvocation();
        return {state:'uncertain'};
      }
      if(input.deliveryId===outcomeMarker){
        const selected=options.workspaceDraftRecovery;
        assert.equal(selected.originalDeliveryId,original.deliveryId);
        assert.equal(selected.terminalMarkerId,marker);
        assert.deepEqual(selected.workspaceDraft.recoveredOutcome,{plan,originalTurnId:originalTurn,
          mode:local?'local_draft':'portable_draft',receipt});
        if(writerBusy)throw Object.assign(new Error('busy'),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
        if(rootDelivery)assert.equal(await options.verifyRootDelivery(evidence,providerEffect),true);
        if(readContinuation)assert.equal(await options.verifyRecoveredLocalResult(evidence,[artifact]),true);
        await options.beforeInvocation();
        options.startInvocation();
        outcomeStarts++;confirmed=!retry;f.continuation.goalState=hasArtifact?'active':'waiting_owner';
        return {state:'completed',turnId:outcomeTurn,receipt:`codex:${original.threadId}:${outcomeTurn}`};
      }
      if(input.deliveryId===retryMarker){
        const selected=options.workspaceDraftRecovery;
        assert.equal(selected.terminalMarkerId,outcomeMarker);
        assert.equal(selected.terminalTurnId,outcomeTurn);
        assert.equal(selected.workspaceDraft.recoveredOutcome.saveTurnId,settlementTurn);
        if(rootDelivery)assert.equal(await options.verifyRootDelivery(evidence,providerEffect),true);
        await options.beforeInvocation();options.startInvocation();retryStarts++;confirmed=true;
        return {state:'completed',turnId:retryTurn,receipt:`codex:${original.threadId}:${retryTurn}`};
      }
      assert.equal(input.deliveryId,marker);
      assert.deepEqual(options.workspaceDraftRecovery.workspaceDraft,{...run,finishPending:true,
        ...(local?{localDraft:savedLocalDraft}:{portableFinish:receipt})});
      await options.beforeInvocation();
      options.startInvocation();starts++;completedSave=true;
      return {state:'completed',turnId:settlementTurn,receipt:`codex:${original.threadId}:${settlementTurn}`};
    };
    await assert.rejects(coordinator.workOnce(),/UNCERTAIN/);
    const pass=f.passes.get(original.deliveryId);
    if(hasCheckpoint){
      // Retain the same v6 start fence before saving files left by its
      // interrupted turn. A different prior marker cannot settle this send.
      const inbox=createAssistantInbox({database,now:f.options.now});
      const prior=inbox.preparePassContinuation(original.deliveryId,{passId:original.passId,expectedLeaseRevision:0,
        terminalTurnId:randomUUID(),terminalMarkerId:original.deliveryId,prerequisiteKey:'b'.repeat(64),
        taskReadParent:readContinuation?{initialScheduled:true,technicalPrelude:{kind:'read_only_skill_guides_v2',
          ...run,baseHead:basis.baseHead,historicalSkillReleases}}
          :{intermediateDraft:{...run,checkpointId:basis.checkpointId,draftHead:basis.anchorHead}}});
      inbox.updatePassContinuation(original.deliveryId,prior.clientRequestId,
        {reviewId:sourceMarkerId,resumeAttempted:true,resumed:true,started:true});
    }
    if(provider||readContinuation)Object.assign(pass,{leaseRevision:initialRevision});
    f.advance(21*60_000);pass.state='review_required';
    assert.equal((await coordinator.workOnce()).state,'blocked');
    assert.equal(reviews,0);
    if(readContinuation){
      handoffObservation='unavailable';
      await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_CODEX_READ_UNAVAILABLE'});
      assert.deepEqual([inspectCount,reviews,renewals,starts],[0,0,0,0],'a failed read alone cannot select a save');
    }
    admitted=true;
    if(readContinuation){
      handoffObservation='changed_turn';
      assert.equal((await coordinator.workOnce()).state,'blocked');
      assert.deepEqual([inspectCount,reviews,renewals,starts],[0,0,0,0],'a changed turn cannot select the local draft');
      // This is the obsolete handoff reader, not the independent local-delta
      // reader. Its transport failure proves nothing about either operation.
      handoffObservation='unavailable';
    }
    assert.equal((await coordinator.workOnce()).state,'blocked');
    if(readContinuation)assert.equal(retainedHandoffReads,4,'an unavailable legacy reader can give way to a separately proved save');
    assert.equal(saveReads,1,'recovery reads the accepted Run after its one save');
    assert.equal((await coordinator.workOnce()).state,'blocked');
    assert.equal(saveReads,2,'the next cycle rereads the same native receipt without another save');
    assert.deepEqual([reviews,renewals,starts],[1,1,1]);
    if(local)assert.equal(inspectCount,2,'repeated filesystem proof under owned writer');
    assert.deepEqual(f.activePass(),original);
    assert.equal(coordinator.status()[0].nextRunAt,schedule.nextRunAt);
    if(settled){
      // Even with verified bytes the recovery must wait for the save lease to
      // expire, then independently look for native business evidence. The
      // fixture has a pending owner question and no unconfirmed external effect;
      // an accepted Run alone must never release the queue in either variant.
      assert.equal(outcomeObservations,0);
      f.advance(21*60_000);pass.state='review_required';
      if(hasArtifact){
        assert.equal((await coordinator.workOnce()).state,'blocked','unbound immutable bytes cannot reserve settlement');
        assert.deepEqual([providerChecks,outcomeObservations,outcomeReviews],[1,0,0]);
        providerIntact=true;
      }
      await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
      assert.equal(outcomeObservations,1,'verified save must reach an independent original-outcome observation');
      assert.deepEqual([outcomeReviews,outcomeRenewals,outcomeStarts],[1,0,0]);
      await coordinator.close();database.close();
      database=new DatabaseSync(filename);
      coordinator=createAssistantCoordinator({...f.options,database});
      writerBusy=false;
      if(retry)await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
      else await coordinator.workOnce();
      assert.deepEqual([outcomeReviews,outcomeRenewals,outcomeStarts],[1,1,1]);
      if(retry){
        assert.equal((await coordinator.workOnce()).state,'blocked','no confirmation before the original lease ends');
        f.advance(21*60_000);pass.state='review_required';
        await coordinator.workOnce();
        assert.deepEqual([outcomeReviews,outcomeRenewals,outcomeStarts,retryStarts],[2,2,1,1]);
      }
      assert.deepEqual([reviews,renewals,starts],[1,1,1], 'outcome confirmation never repeats the save');
      assert.equal(f.activePass(),null);
      const inbox=createAssistantInbox({database,now:f.options.now});
      assert.equal(inbox.readDelivery(original.deliveryId).state,'complete');
      assert.equal(coordinator.status()[0].state,'active','waiting preserves the original recurring assignment');
      assert.ok(coordinator.status()[0].nextRunAt>f.options.now());
      assert.equal(coordinator.status()[0].dailyLocalTime,'20:00');
      if(hasArtifact)assert.equal(providerChecks,rootDelivery&&retry?5:3,
        'verify before reservation and under the writer after reopening the journal');
    }
  }finally{await coordinator.close();database.close();await fs.rm(directory,{recursive:true,force:true});}
});

for(const repaired of [false,true])test(`retained named archive settles once, then requires a separate native task outcome (repair=${repaired})`,async t=>{
  const f=fixture(t),ordinaryRun=f.options.native.run,ordinaryOutcome=f.options.client.readBusinessOutcome;
  const originalTurn=randomUUID(),readMarker=randomUUID(),interruptedRead=randomUUID();
  const saveMarker=randomUUID(),savedTurn=randomUUID(),resumeMarker=randomUUID(),ordinaryTurn=randomUUID(),repairedMarker=randomUUID();
  const archive={workspaceId:randomUUID(),runId:randomUUID()};
  const acceptedHead='a'.repeat(40);
  let finishedArchive=false,businessComplete=false,saveStarts=0,businessStarts=0,renewals=0,updates=0,repairedStarts=0,fingerprint='a'.repeat(64);
  f.authority.workMode='task';
  f.options.native.readPrerequisites=async()=>({fingerprint});
  f.options.client.readBusinessOutcome=async args=>businessComplete?ordinaryOutcome(args):{schemaVersion:1,state:'pending'};
  f.options.native.readDelivery=async(_thread,marker,options={})=>{
    if(marker===readMarker)return options.interruptedWorkspaceDraft?.namedArchive
      ?{state:'interrupted_workspace_draft',turnId:interruptedRead,workspaceDraft:{...archive,finishPending:true,namedArchive:true}}
      :{state:'uncertain',turnId:interruptedRead};
    if(marker===saveMarker){
      if(!finishedArchive)return {state:'uncertain',turnId:savedTurn};
      if(options.acceptedNamedArchive){
        assert.deepEqual(options.acceptedNamedArchive.run,archive);
        return {state:'named_archive_saved',turnId:savedTurn,namedArchiveSettled:{...archive,acceptedHead}};
      }
      return {state:'completed',turnId:savedTurn,receipt:`codex:${_thread}:${savedTurn}`};
    }
    return f.deliveries.get(marker)??{state:'uncertain'};
  };
  f.options.passHost.continuePass=async(args,expected)=>{
    assert.deepEqual(expected,f.activePass());
    const pass=f.passes.get(expected.deliveryId);
    const marker=args.terminalTurnId===interruptedRead?saveMarker:args.terminalTurnId===savedTurn?resumeMarker:repairedMarker;
    if(args.continuation==='resume'){
      assert.equal(pass.leaseRevision,args.expectedLeaseRevision);renewals++;
      Object.assign(pass,{state:'leased',leaseRevision:pass.leaseRevision+1,
        leaseExpiresAt:new Date(f.options.now()+1_200_000).toISOString()});
    }
    const resumed=pass.leaseRevision>args.expectedLeaseRevision;
    return {schemaVersion:2,state:resumed?'resumed':'approved',reviewId:marker,invocationId:marker,
      resumed:resumed?{leaseRevision:pass.leaseRevision,leaseExpiresAt:pass.leaseExpiresAt}:null,pass:{...pass}};
  };
  f.options.native.run=async(input,options)=>{
    if(options.workspaceDraftRecovery?.workspaceDraft.namedArchive){
      assert.equal(input.deliveryId,saveMarker);assert.equal(options.namedArchiveResume,undefined);
      await options.beforeInvocation();options.startInvocation();saveStarts++;finishedArchive=true;
      return {state:'completed',turnId:savedTurn,receipt:`codex:${input.threadId}:${savedTurn}`};
    }
    if(options.namedArchiveResume){
      assert.equal(input.deliveryId,resumeMarker);
      assert.deepEqual(options.namedArchiveResume.archive,{...archive,acceptedHead});
      assert.equal(options.namedArchiveResume.terminalMarkerId,saveMarker);
      assert.equal(finishedArchive,true);businessStarts++;
      // Keep the native pending outcome until the existing start CAS is crossed.
      await options.beforeInvocation();businessComplete=!repaired;
      const result={...await ordinaryRun(input,{...options,beforeInvocation:undefined}),turnId:ordinaryTurn};
      f.deliveries.set(input.deliveryId,result);return result;
    }
    if(input.deliveryId===repairedMarker){
      assert.equal(options.namedArchiveResume,undefined);assert.equal(options.workspaceDraftRecovery,undefined);
      assert.equal(options.continuationReview.priorTurnId,ordinaryTurn);
      await options.beforeInvocation();businessComplete=true;repairedStarts++;
      return ordinaryRun(input,{...options,beforeInvocation:undefined});
    }
    return ordinaryRun(input,options);
  };
  try{
    f.events.push({id:randomUUID(),revision:'archive-recovery',taskId:f.taskId,wake:true});
    await f.coordinator.pollOnce();await f.coordinator.workOnce();
    await assert.rejects(f.coordinator.workOnce(),/UNCERTAIN/);
    const active=f.activePass(),pass=f.passes.get(active.deliveryId),inbox=createAssistantInbox({database:f.database,now:f.options.now});
    const first=inbox.preparePassContinuation(active.deliveryId,{passId:active.passId,expectedLeaseRevision:0,
      terminalTurnId:originalTurn,terminalMarkerId:active.deliveryId,prerequisiteKey:'a'.repeat(64)});
    const parentMarker=randomUUID();
    inbox.updatePassContinuation(active.deliveryId,first.clientRequestId,{reviewId:parentMarker,resumeAttempted:true,resumed:true,started:true});
    const read=inbox.preparePassContinuation(active.deliveryId,{passId:active.passId,expectedLeaseRevision:1,
      terminalTurnId:randomUUID(),terminalMarkerId:parentMarker,prerequisiteKey:'a'.repeat(64),
      taskReadParent:{parentMarkerId:active.deliveryId,parentTurnId:originalTurn}});
    inbox.updatePassContinuation(active.deliveryId,read.clientRequestId,{reviewId:readMarker,resumeAttempted:true,resumed:true,started:true});
    f.advance(21*60_000);Object.assign(pass,{state:'review_required',leaseRevision:2});
    assert.equal(await f.coordinator.updateRuntimeAtBoundary(async()=>{updates++;assert.equal(await f.coordinator.workOnce(),null);}),true);
    assert.equal(updates,1);assert.equal(renewals,0);
    await f.coordinator.workOnce();
    assert.equal(saveStarts,1);assert.equal(businessStarts,0);assert.ok(f.activePass());
    assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(f.events[0].id).processed,0);
    if(repaired){
      await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
      assert.equal(f.database.prepare('SELECT failure_code FROM assistant_inbox_deliveries WHERE delivery_id=?').get(active.deliveryId).failure_code,
        'ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED');
      const preserved=f.database.prepare('SELECT * FROM assistant_pass_continuations ORDER BY ordinal').all();
      assert.equal(preserved.length,4);assert.equal(renewals,2);
      await f.coordinator.workOnce();
      assert.deepEqual(f.database.prepare('SELECT * FROM assistant_pass_continuations ORDER BY ordinal').all(),preserved);
      assert.equal(repairedStarts,0,'same verified code cannot spin another ordinary turn');
      // Reopen the real journal/coordinator as the signed runtime update does.
      // Old archive/save/start evidence stays byte-identical after the repair.
      await f.coordinator.close();fingerprint='b'.repeat(64);
      const next=createAssistantCoordinator(f.options);
      try{await next.workOnce();await next.workOnce();}finally{await next.close();}
      assert.equal(repairedStarts,1);assert.equal(renewals,3);
      assert.deepEqual(f.database.prepare('SELECT * FROM assistant_pass_continuations WHERE ordinal<=4 ORDER BY ordinal').all(),preserved);
    }else{await f.coordinator.workOnce();assert.equal(renewals,2);}
    assert.equal(saveStarts,1);assert.equal(businessStarts,1);assert.equal(f.activePass(),null);
    assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(f.events[0].id).processed,1);
  }finally{await f.coordinator.close();}
});

// A stopped scheduled review and an actual later answer have distinct lifetimes.
// Use the normal notifier ACK, SQLite claim, registered chat and business receipt.
// Restart the same journal at each native boundary: no original operation may run.
for(const mode of ['no_run','clean_run','after_begin','preflight_refusal','after_start','dirty_run','unknown_effect','missing_answer','wrong_receipt','revoked_begin'])
test(`the genuine owner answer belongs to exactly one new task pass (${mode})`,async t=>{
  const f=fixture(t);f.authority.workMode='task';
  const heldTerminal=Promise.withResolvers();
  const originalReadOutcome=f.options.client.readBusinessOutcome;
  f.options.client.readBusinessOutcome=async()=>({schemaVersion:1,state:'pending'});
  await f.coordinator.pollOnce();await f.coordinator.workOnce();
  const plan=f.coordinator.status()[0];f.advance(plan.nextRunAt-f.options.now());
  f.failNative(true);await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  f.failNative(false);
  const pass=f.activePass(),old=f.passes.get(pass.deliveryId);
  old.state='closed';f.advance(21*60_000);
  const receipt={...pass,receiptId:randomUUID(),state:'retired',leaseRevision:old.leaseRevision};
  const inbox=createAssistantInbox({database:f.database,now:f.options.now});
  inbox.recordRetiredTaskWriter(pass,receipt);inbox.releaseRetiredTaskWriter(pass.deliveryId,receipt);
  await f.options.passHost.releasePass(receipt);inbox.startRetiredTaskInspection(pass.deliveryId,receipt);
  const snapshot=()=>({...f.database.prepare('SELECT * FROM assistant_inbox_deliveries WHERE delivery_id=?').get(pass.deliveryId)});
  // A prior capacity diagnostic may still be retained on this historical
  // row. The released writer retains that evidence without holding maintenance.
  if(mode==='no_run')inbox.observeModelCapacity(pass.deliveryId,{turnId:randomUUID(),markerId:pass.deliveryId});
  const frozen=snapshot(),questionId=randomUUID(),notificationId=randomUUID(),sourceTurnId=randomUUID(),head='a'.repeat(40);
  const basis={workspaceId:randomUUID(),workspaceHead:head,receiptId:randomUUID()};
  const draft=['clean_run','dirty_run'].includes(mode)?{workspaceId:basis.workspaceId,runId:randomUUID(),checkpointId:null,baseHead:head,anchorHead:head}:null;
  let nativeStarts=0,begins=0,oldReads=0,checks=0,newDelivery,completed=false;
  f.events.push({id:notificationId,revision:'owner-answer',taskId:pass.taskId,wake:true,ownerQuestionId:questionId});
  await f.coordinator.pollOnce();
  f.options.client.readTaskRecoveryContext=async input=>{
    assert.deepEqual(input.writerRetirement,receipt);
    if(input.review){
      assert.equal(input.notificationId,notificationId);
      assert.deepEqual(input.review,{workspaceId:basis.workspaceId,acceptedHead:head,pendingOwnerCheck:{
        priorReceiptId:basis.receiptId,sourceMarkerId:pass.deliveryId,sourceTurnId,questionId}});
    }
    return {draftEvidence:draft?{localDraft:draft,intermediateDraft:null,portableFinish:null}:null,materialBasis:basis,
      operations:{coverage:'partial',hasMore:false,receipts:[]},...(input.review?{review:mode==='missing_answer'?null:{questionState:'answered'}}:{})};
  };
  f.options.native.readWriterReleased=async thread=>thread===pass.threadId;
  f.options.verifyReadOnlyPrelude=async(oldReceipt,candidate,_signal,newPass)=>{
    checks++;assert.deepEqual(oldReceipt,receipt);assert.deepEqual(candidate,draft);
    if(newPass)assert.equal(newPass.deliveryId,newDelivery);
    return mode!=='dirty_run';
  };
  const originalNativeRead=f.options.native.readDelivery;
  f.options.native.readDelivery=async(thread,marker,options)=>{
    if(options.retiredOwnerQuestion){
      oldReads++;assert.equal(thread,pass.threadId);assert.equal(marker,pass.deliveryId);
      return mode==='unknown_effect'?{state:'uncertain'}:{state:'owner_question_observed',questionId,turnId:sourceTurnId};
    }
    return originalNativeRead(thread,marker,options);
  };
  const begin=f.options.client.beginTaskPass;
  f.options.client.beginTaskPass=async input=>{
    begins++;
    if(newDelivery)assert.equal(input.deliveryId,newDelivery);else newDelivery=input.deliveryId;
    assert.notEqual(input.deliveryId,pass.deliveryId);
    assert.deepEqual(inbox.readRetiredAnswer(input.deliveryId).request,input.retiredAnswer);
    assert.deepEqual(snapshot(),frozen);
    if(mode==='revoked_begin'&&begins===1)throw Object.assign(new Error('revision changed before begin'),{status:409});
    const observed=await begin(input);
    observed.retiredAnswer={writerRetirementReceiptId:receipt.receiptId,notificationId:mode==='wrong_receipt'?randomUUID():notificationId};
    if(mode==='after_begin'&&begins===1)throw Object.assign(new Error('lost begin'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
    return {...observed,startState:begins===1||mode==='revoked_begin'?'created':'observe'};
  };
  f.options.passHost.recoverPass=async(request,expected)=>{
    assert.deepEqual(expected,f.activePass());assert.equal(request.passId,f.passes.get(newDelivery).passId);
    const live=f.passes.get(newDelivery);assert.equal(live.state,'review_required');
    live.state='leased';
    return f.options.client.renewTaskPass(request);
  };
  const run=f.options.native.run;
  f.options.native.run=async(input,options)=>{
    if(options.startState==='observe'){
      assert.throws(()=>options.startInvocation(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
      throw Object.assign(new Error('no positive native result for the new marker'),{code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});
    }
    nativeStarts++;assert.equal(nativeStarts,1);assert.equal(input.threadId,pass.threadId);
    assert.equal(input.deliveryId,newDelivery);assert.deepEqual(input.taskContext.ownerQuestionIds,[questionId]);
    assert.equal(input.taskContext.scheduled,undefined);assert.equal(options.retiredPass,undefined);
    assert.equal(options.retiredAnswerCheck.sourceMarkerId,pass.deliveryId);
    assert.equal(options.retiredAnswerCheck.sourceTurnId,sourceTurnId);
    await options.beforeInvocation(options.signal);
    const value=await run(input,options);completed=true;
    if(mode==='after_start')throw Object.assign(new Error('lost after positive new native turn'),{code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});
    return value;
  };
  if(['no_run','after_begin','preflight_refusal'].includes(mode)){
    // Drive the coordinator's actual option objects through both production
    // runners. Only the App Server streams and installed role are synthetic.
    const taskPass={passId:pass.passId,companyId:pass.companyId,taskId:pass.taskId};
    const original={id:sourceTurnId,status:'interrupted',items:[
      {type:'userMessage',content:[{type:'text',text:assistantFreshPrompt(pass.deliveryId,
        assistantWorkStateContext({assistantId:f.identity.assistantId,companyId:pass.companyId,taskId:pass.taskId,scheduled:true}))}]},
      {type:'mcpToolCall',server:'trelio-assistant',tool:'get_assistant_owner_question',status:'completed',
        arguments:{taskPass,questionId},result:{structuredContent:{id:questionId,state:'pending',taskId:pass.taskId,assistantUserId:f.identity.assistantId}}}]};
    const rpc=ownedRpc({threadId:pass.threadId,onHistoryRead:()=>({result:{data:[original],nextCursor:null}}),
      onInput:text=>{
        nativeStarts++;assert.equal(nativeStarts,1);
        assert.ok(text.startsWith(assistantDeliveryMarker(newDelivery)+'\n'));
        assert.ok(text.includes(questionId));assert.ok(!text.includes(sourceTurnId));
      }});
    const spawnProcess=(...args)=>{
      const child=rpc(...args);
      if(mode!=='preflight_refusal')return child;
      const write=child.stdout.write.bind(child.stdout);
      child.stdout.write=(line,...rest)=>{
        if(JSON.parse(line).method!=='turn/completed')return write(line,...rest);
        heldTerminal.resolve(()=>write(line,...rest));return true;
      };
      return child;
    };
    const adapters={executable:process.execPath,environment:{},spawnProcess,readExecutionAvailability:async()=>true,
      readHookReadiness:async()=>{},readWorkflow:async()=>'Installed task workflow'};
    const invoke=async(runner,input,options)=>{
      assert.equal(input.threadId,pass.threadId);assert.equal(input.deliveryId,newDelivery);
      assert.equal(input.taskContext.scheduled,undefined);assert.deepEqual(input.taskContext.ownerQuestionIds,[questionId]);
      assert.equal(options.retiredAnswerCheck.sourceTurnId,sourceTurnId);
      const value=await runner(input,{...options,...adapters,
        ...(mode==='preflight_refusal'&&options.startState==='created'?{unknownNativeOption:true}:{})});
      f.deliveries.set(input.deliveryId,value);completed=true;return value;
    };
    f.options.native.run=(input,options)=>invoke(runAssistantTurn,input,options);
    f.options.native.recover=(input,options)=>invoke(runAssistantCodexPass,input,options);
  }
  f.options.client.readBusinessOutcome=async input=>{
    if(input.deliveryId===pass.deliveryId||!completed)return {schemaVersion:1,state:'pending'};
    assert.equal(input.deliveryId,newDelivery);
    // The new ordinary decision controls future cadence. This fixture chooses
    // a confirmed daily schedule, making further independent work future.
    f.continuation.cadence='daily';f.continuation.dailyLocalTime='22:00';
    return originalReadOutcome(input);
  };
  await f.coordinator.close();
  let coordinator=createAssistantCoordinator(f.options);
  try{
    const maintenance=()=>coordinator.maintainPluginAtIdleBoundary(async guard=>{await guard();return {state:'current'};});
    assert.equal((await maintenance()).state,'current');
    if(mode==='no_run')assert.ok(coordinator.modelCapacityRetryDelay()>0);
    const work=()=>coordinator.workOnce();
    if(['after_begin','preflight_refusal','after_start','wrong_receipt'].includes(mode))await assert.rejects(work());
    else await work();
    assert.deepEqual(snapshot(),frozen);assert.equal(old.state,'closed');
    if(!completed)assert.equal(coordinator.status()[0].nextRunAt,plan.nextRunAt);
    if(['after_begin','preflight_refusal','after_start'].includes(mode)){
      if(mode==='preflight_refusal'){
        const row=inbox.readDelivery(newDelivery);
        assert.equal(row.nativeStarted,false);
        const failure=f.database.prepare('SELECT failure_stage,failure_code FROM assistant_inbox_deliveries WHERE delivery_id=?').get(newDelivery);
        assert.equal(failure.failure_stage,'native_preflight');assert.equal(failure.failure_code,'ASSISTANT_CODEX_INVALID_INPUT');
      }
      await coordinator.close();coordinator=createAssistantCoordinator(f.options);
      if(['after_begin','preflight_refusal'].includes(mode)){
        await assert.rejects(work(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
        assert.equal(nativeStarts,0);assert.deepEqual(snapshot(),frozen);
        assert.equal(coordinator.status()[0].nextRunAt,plan.nextRunAt);
        f.advance(21*60_000);f.passes.get(newDelivery).state='review_required';
      }
      if(mode==='preflight_refusal'){
        // Keep the actual recovered App Server turn open across its first
        // native lease. Drive the real heartbeat and deadlines on a local
        // clock; the only model start and terminal stay on the original pipe.
        const timers=[],watchers=[];
        const setTimeoutNative=globalThis.setTimeout,clearTimeoutNative=globalThis.clearTimeout,setIntervalNative=globalThis.setInterval;
        const cleared=new Set();
        t.mock.method(globalThis,'clearTimeout',timer=>{cleared.add(timer);return clearTimeoutNative(timer);});
        t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{
          const timer=setTimeoutNative(fn,ms,...args);
          if(ms>=60_000)timers.push({fn,at:f.options.now()+ms,timer});
          return timer;
        });
        t.mock.method(globalThis,'setInterval',(fn,ms,...args)=>{
          const timer=setIntervalNative(fn,ms,...args);if(ms===30_000)watchers.push(fn);return timer;
        });
        const finished=work();finished.catch(()=>{});
        const release=await Promise.race([heldTerminal.promise,finished.then(()=>assert.fail('missing native turn'))]);
        const live=f.passes.get(newDelivery),revision=live.leaseRevision;
        let fired=0;
        for(let tick=0;tick<42;tick++){
          f.advance(30_000);
          for(const timer of timers){if(!timer.fired&&!cleared.has(timer.timer)&&timer.at<=f.options.now()){
            timer.fired=true;fired++;timer.fn();
          }}
          for(const watch of watchers)watch();
          await new Promise(resolve=>setImmediate(resolve));
        }
        release();await finished;
        assert.equal(fired,0,'a verified live renewal moves the lease deadline of this turn');
        assert.equal(live.leaseRevision,revision+1);assert.equal(nativeStarts,1);
      }else await work();
    }
    if(mode==='revoked_begin'){
      assert.equal(nativeStarts,0);assert.equal(f.activePass(),null);
      assert.deepEqual(inbox.incompleteDeliveries(),[]);
      assert.equal(inbox.readDelivery(newDelivery).state,'not_accepted');
      assert.equal(coordinator.status()[0].nextRunAt,plan.nextRunAt);
      await coordinator.close();coordinator=createAssistantCoordinator(f.options);
      assert.equal((await work()).state,'completed');
    }
    const event=f.database.prepare('SELECT acked,processed FROM assistant_inbox_events WHERE event_id=?').get(notificationId);
    assert.equal(event.acked,1);assert.equal(oldReads,mode==='revoked_begin'?2:1);
    assert.equal(checks,mode==='dirty_run'?1:mode==='clean_run'?2:0);
    assert.equal(event.processed,Number(completed));
    const related=f.database.prepare('SELECT count(*) n FROM assistant_retired_answer_deliveries').get().n;
    assert.equal(related,['dirty_run','unknown_effect','missing_answer'].includes(mode)?0:1);
    assert.equal(nativeStarts,['no_run','clean_run','after_start','after_begin','preflight_refusal','revoked_begin'].includes(mode)?1:0);
    assert.equal(begins,related+(['after_begin','preflight_refusal'].includes(mode)?2:mode==='revoked_begin'?1:0));
    if(completed){
      assert.equal((await maintenance()).state,'current');
      assert.deepEqual(inbox.status(plan.source).uncertain,[]);
      const dispatch=await coordinator.dispatchStatus();
      assert.equal(dispatch.uncertainDeliveries,0);assert.equal(dispatch.failure,null);
      assert.equal(coordinator.modelCapacityRetryDelay(),null);
      assert.equal(inbox.readDelivery(newDelivery).state,'complete');assert.deepEqual(inbox.retiredTaskIds(),[]);
      assert.deepEqual(inbox.pendingReconciliationTasks(),[]);
      assert.equal(inbox.claimReconciliation(pass.deliveryId,receipt.receiptId),null);
      assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_delivery_events WHERE delivery_id=?').get(newDelivery).n,1);
    }else assert.deepEqual(inbox.retiredTaskIds(),[pass.taskId]);
    assert.deepEqual(snapshot(),frozen);
  }finally{await coordinator.close();}
});

for(const errorAt of ['native_read','backend_preflight','first_begin'])
test(`one scoped owner-answer refusal permits another independently verified answer in the same cycle (${errorAt})`,async t=>{
  const f=fixture(t),first=f.authority,second={id:randomUUID(),taskId:randomUUID(),state:'accepted',revision:0,workMode:'task'};
  first.workMode='task';
  const assignments=new Map([first,second].map(binding=>[binding.taskId,binding]));
  f.options.client.tasks=async()=>({bindings:[first,second],nextCursor:null});
  f.options.client.task=async(_company,id)=>({...assignments.get(id),execution:f.execution});
  f.options.client.poll=async(_company,position)=>({events:f.events.slice(Number(position)).map(event=>({...event,
    bindingId:assignments.get(event.taskId).id,bindingRevision:0,taskState:'accepted'})),nextCursor:String(f.events.length),hasMore:false});
  await f.coordinator.pollOnce();await f.coordinator.workOnce();f.advance(60_000);await f.coordinator.workOnce();
  f.advance(2*60*60_000);
  const retired=new Map(),inbox=createAssistantInbox({database:f.database,now:f.options.now});
  const readOutcome=f.options.client.readBusinessOutcome, nativeStarts=[];
  let finished=null;
  f.options.client.readBusinessOutcome=async input=>input.deliveryId===finished?readOutcome(input):{schemaVersion:1,state:'pending'};
  f.options.native.run=async(input,options)=>{
    options.startInvocation(input);throw Object.assign(new Error('interrupted original scheduled turn'),{code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});
  };
  for(let i=0;i<2;i++){
    await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
    const old=f.activePass(),live=f.passes.get(old.deliveryId),receipt={...old,state:'retired',leaseRevision:live.leaseRevision,receiptId:randomUUID()};
    f.advance(21*60_000);live.state='closed';
    inbox.recordRetiredTaskWriter(old,receipt);inbox.releaseRetiredTaskWriter(old.deliveryId,receipt);
    await f.options.passHost.releasePass(receipt);inbox.startRetiredTaskInspection(old.deliveryId,receipt);
    retired.set(old.taskId,{receipt,questionId:randomUUID(),notificationId:randomUUID(),sourceTurnId:randomUUID(),
      basis:{workspaceId:randomUUID(),workspaceHead:'a'.repeat(40),receiptId:randomUUID()}});
  }
  const [denied,allowed]=[...retired.values()];
  for(const {receipt,questionId,notificationId} of retired.values())f.events.push({id:notificationId,revision:'owner-answer',
    taskId:receipt.taskId,wake:true,ownerQuestionId:questionId});
  await f.coordinator.pollOnce();
  const consulted=new Set();
  f.options.client.readTaskRecoveryContext=async input=>{
    const record=retired.get(input.taskId);consulted.add(input.taskId);
    if(record===denied&&input.review&&errorAt==='backend_preflight')throw Object.assign(new Error('scope withdrawn'),{status:403});
    return {draftEvidence:null,operations:{coverage:'partial',hasMore:false,receipts:[]},materialBasis:record.basis,
      ...(input.review?{review:{questionState:'answered'}}:{})};
  };
  f.options.native.readDelivery=async(_thread,_marker,opts)=>{
    const record=retired.get(opts.retiredOwnerQuestion.taskPass.taskId);
    if(record===denied&&errorAt==='native_read')throw Object.assign(new Error('old chat unavailable'),{code:'ASSISTANT_CODEX_READ_UNAVAILABLE'});
    return {state:'owner_question_observed',questionId:record.questionId,turnId:record.sourceTurnId};
  };
  f.options.native.readWriterReleased=async()=>true;
  const begin=f.options.client.beginTaskPass;
  f.options.client.beginTaskPass=async input=>{
    const record=retired.get(input.taskId);
    if(record===denied&&errorAt==='first_begin')throw Object.assign(new Error('native CAS denied'),{status:409});
    const live=await begin(input);
    return {...live,startState:'created',retiredAnswer:{writerRetirementReceiptId:record.receipt.receiptId,notificationId:record.notificationId}};
  };
  f.options.native.run=async(input,opts)=>{
    assert.deepEqual(input.taskContext.ownerQuestionIds,[allowed.questionId]);await opts.beforeInvocation(opts.signal);opts.startInvocation();
    finished=input.deliveryId;nativeStarts.push(input.taskContext.taskId);
    return {state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};
  };
  assert.equal((await f.coordinator.workOnce()).state,'completed');
  assert.deepEqual([...consulted],[denied.receipt.taskId,allowed.receipt.taskId]);assert.deepEqual(nativeStarts,[allowed.receipt.taskId]);
  assert.deepEqual(inbox.retiredTaskIds(),[denied.receipt.taskId]);assert.deepEqual(inbox.incompleteDeliveries(),[]);
  for(const record of retired.values()){
    assert.equal(inbox.readDelivery(record.receipt.deliveryId).state,'uncertain');
    assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(record.notificationId).processed,
      Number(record===allowed));
  }
  await f.coordinator.close();
});

test('one verified empty scheduled chain releases its existing due slot after lost settlement response',async t=>{
  const f=fixture(t),{client,native,passHost}=f.options;
  f.authority.workMode='task';
  await f.coordinator.pollOnce();
  await f.coordinator.workOnce();
  const plan=f.coordinator.status()[0];
  f.advance(plan.nextRunAt-f.options.now());f.failNative(true);
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  const inbox=createAssistantInbox({database:f.database,now:f.options.now});
  const retire=async pass=>{
    f.advance(21*60_000);
    const {retiredReconcile:_link,...scope}=pass;
    const receipt={...scope,state:'retired',receiptId:randomUUID(),leaseRevision:0};
    inbox.recordRetiredTaskWriter(pass,receipt);
    inbox.releaseRetiredTaskWriter(pass.deliveryId,receipt);await passHost.releasePass(receipt);
    return receipt;
  };
  const active=f.activePass(),original=await retire(active);
  f.passes.get(active.deliveryId).state='closed';
  const child=inbox.claimReconciliation(original.deliveryId,original.receiptId);
  const restricted={...active,deliveryId:child.deliveryId,passId:randomUUID(),
    retiredReconcile:inbox.readReconciliation(child.deliveryId).retiredReconcile};
  await passHost.activatePass(restricted);
  inbox.prepareTaskPass(child.deliveryId);inbox.startDelivery(child.deliveryId);inbox.markDeliveryUncertain(child.deliveryId);
  const successor=await retire(restricted);
  assert.equal(inbox.pendingEmptyReconciliations().length,1);
  assert.deepEqual(inbox.retiredTaskIds(),[f.taskId]);
  const material={rootTurnId:randomUUID(),reconciliationTurnId:randomUUID(),workspaceId:randomUUID(),
    runId:randomUUID(),baseHead:'a'.repeat(40)};
  const selection={original,successor};
  const starts=f.counts().starts,settlementId=randomUUID();
  let owned=false,changed=true,committed=false,readBacks=0,writes=0;
  const read=native.readDelivery;
  native.readDelivery=(thread,id,options)=>{
    if(!options.emptyReconciliation)return read(thread,id,options);
    assert.equal(thread,plan.threadId);assert.equal(id,original.deliveryId);
    assert.deepEqual(options.emptyReconciliation,selection);
    return {state:'empty_reconciliation',material};
  };
  native.withWriter=async(thread,cwd,callback,options)=>{
    assert.equal(thread,plan.threadId);assert.equal(cwd,process.cwd());
    assert.deepEqual(options.emptyReconciliation,{selection,material});
    owned=true;
    try{return await callback(options.signal);}finally{owned=false;}
  };
  client.settleEmptyReconciliation=async(first,second,review,observe)=>{
    assert.deepEqual({original:first,successor:second},selection);
    assert.deepEqual(review,{...material,dueAt:plan.nextRunAt});assert.equal(owned,true);
    if(observe){readBacks++;return committed?{state:'empty_chain_settled',receiptId:settlementId}:{state:'pending'};}
    writes++;committed=true;
    throw Object.assign(new Error('response lost after server commit'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
  };
  f.options.verifyReadOnlyPrelude=async(receipt,witness)=>{
    assert.deepEqual(receipt,successor);assert.deepEqual(witness,material);
    return !owned||!changed;
  };
  await f.coordinator.close();f.failNative(false);
  let coordinator=createAssistantCoordinator(f.options);
  await coordinator.workOnce();
  assert.equal(readBacks,0);assert.equal(writes,0);assert.equal(f.counts().starts,starts);
  changed=false;
  await coordinator.workOnce();
  assert.equal(readBacks,1);assert.equal(writes,1);assert.equal(f.counts().starts,starts);
  assert.deepEqual(inbox.retiredTaskIds(),[f.taskId]);
  await coordinator.close();
  coordinator=createAssistantCoordinator(f.options);
  assert.deepEqual(await coordinator.workOnce(),{state:'retired_settled',kind:'task'});
  assert.equal(readBacks,2);assert.equal(writes,1);
  assert.deepEqual(inbox.retiredTaskIds(),[]);
  assert.equal(coordinator.status()[0].nextRunAt,plan.nextRunAt);
  for(const old of [original,successor])assert.equal(inbox.readDelivery(old.deliveryId).state,'uncertain');
  assert.equal((await coordinator.workOnce()).state,'completed');
  assert.equal(f.counts().starts,starts+1);
  assert.ok(coordinator.status()[0].nextRunAt>f.options.now());
  await coordinator.close();
});

for(const ending of ['confirmed','interrupted','completed_pending','budget'])
test(`a completed restricted pass resumes on its own marker after rereading the protected slot (${ending})`,async t=>{
  const f=fixture(t);
  if(ending==='completed_pending'){
    // The current native worker has an observed prerequisite fingerprint.
    // Historical unkeyed hook attempts still use the existing repair path.
    f.options.native.readPrerequisites=async()=>({fingerprint:'a'.repeat(64)});
  }
  f.authority.workMode='task';
  await f.coordinator.pollOnce();
  await f.coordinator.workOnce();
  f.advance(f.coordinator.status()[0].nextRunAt-f.options.now());
  f.failNative(true);
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  const original=f.activePass(),inbox=createAssistantInbox({database:f.database,now:f.options.now});
  f.advance(21*60_000);
  const retired={...original,state:'retired',receiptId:randomUUID(),leaseRevision:0};
  f.passes.get(original.deliveryId).state='closed';
  inbox.recordRetiredTaskWriter(original,retired);
  inbox.releaseRetiredTaskWriter(original.deliveryId,retired);
  await f.options.passHost.releasePass(retired);
  const child=inbox.claimReconciliation(original.deliveryId,retired.receiptId);
  const link=inbox.readReconciliation(child.deliveryId).retiredReconcile;
  const pass={...original,passId:randomUUID(),deliveryId:child.deliveryId,retiredReconcile:link};
  await f.options.passHost.activatePass(pass);
  const live={...pass,state:'review_required',workMode:'task',leaseRevision:0,
    leaseExpiresAt:new Date(f.options.now()-1).toISOString(),execution:f.execution.configuration};
  f.passes.set(child.deliveryId,live);
  inbox.prepareTaskPass(child.deliveryId);
  inbox.startDelivery(child.deliveryId);
  inbox.markDeliveryUncertain(child.deliveryId);
  const marker=randomUUID(),terminal=randomUUID();
  f.deliveries.set(child.deliveryId,{state:'completed',turnId:terminal,receipt:`codex:${pass.threadId}:${terminal}`});
  await f.coordinator.close();
  // Both private-store and backend reads cross serialization boundaries in production.
  const outcome=f.options.client.readBusinessOutcome;
  let finished=false,changedAt='live';
  const phases=[],started=[];
  f.options.passHost.readActivePass=async()=>structuredClone(f.activePass());
  f.options.client.readBusinessOutcome=async input=>finished&&input.deliveryId===child.deliveryId
    ?outcome(input):{schemaVersion:1,state:'pending'};
  f.options.client.readTaskPass=async input=>{
    assert.equal(input.passId,pass.passId);
    const reply=structuredClone(live);
    if(changedAt==='live')reply.retiredReconcile.passId=randomUUID();
    return reply;
  };
  f.options.passHost.continuePass=async input=>{
    phases.push(input.continuation);
    assert.equal(input.passId,pass.passId);
    assert.equal(input.terminalTurnId,terminal);
    const resumed=input.continuation==='resume';
    if(resumed)Object.assign(live,{state:'leased',leaseRevision:1,leaseExpiresAt:new Date(f.options.now()+1200000).toISOString()});
    const echoed=structuredClone(live);
    if(changedAt==='review')delete echoed.retiredReconcile;
    return {schemaVersion:2,state:resumed?'resumed':'approved',reviewId:marker,invocationId:marker,pass:echoed,
      resumed:resumed?{leaseRevision:1,leaseExpiresAt:live.leaseExpiresAt}:null};
  };
  f.options.native.recover=async(input,options)=>{
    assert.deepEqual(options.retiredReconcile,link);
    assert.equal(input.deliveryId,marker);
    assert.equal(input.threadId,pass.threadId);
    assert.equal(options.continuationReview.priorTurnId,terminal);
    await options.beforeInvocation();
    options.startInvocation();
    started.push(input.deliveryId);
    if(ending!=='confirmed')throw new Error('interrupted after persisted v2 start');
    finished=true;
    return {state:'completed',receipt:`codex:${pass.threadId}:${randomUUID()}`};
  };
  const coordinator=createAssistantCoordinator(f.options);
  try{
    await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
    assert.equal(inbox.readPassContinuation(child.deliveryId),null);
    changedAt='review';
    await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
    assert.deepEqual(phases,['review']);
    assert.deepEqual(started,[]);
    changedAt=null;
    if(ending==='confirmed')await coordinator.workOnce();
    else await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
    assert.deepEqual(phases,['review','review','resume']);
    assert.deepEqual(started,[marker]);
    assert.equal(inbox.readDelivery(original.deliveryId).state,'uncertain');
    if(ending==='confirmed'){
      assert.equal(inbox.readDelivery(child.deliveryId).state,'complete');
      return;
    }
    // Exercise the same persisted journal after restarting the coordinator.
    // The first continuation was approved, resumed and actually started above.
    let lastMarker=marker;
    if(ending==='budget'){
      for(let n=1;n<20;n++){
        const intent=inbox.preparePassContinuation(child.deliveryId,{passId:pass.passId,
          expectedLeaseRevision:n,terminalTurnId:randomUUID(),terminalMarkerId:lastMarker});
        lastMarker=randomUUID();
        inbox.updatePassContinuation(child.deliveryId,intent.clientRequestId,
          {reviewId:lastMarker,resumeAttempted:true,resumed:true,started:true});
      }
      live.leaseRevision=20;
    }
    const lastTurn=randomUUID(),receipt=`codex:${pass.threadId}:${lastTurn}`;
    const completed=ending==='budget'||ending==='completed_pending';
    const stopped=completed?{state:'completed',turnId:lastTurn,receipt}:{state:'uncertain',turnId:lastTurn};
    f.deliveries.set(lastMarker,stopped);
    f.advance(21*60_000);
    live.state='review_required';
    await coordinator.close();
    // A completed native receipt still cannot settle the business task.
    const blocked=new Set([original.deliveryId,child.deliveryId]);
    f.options.client.readBusinessOutcome=input=>blocked.has(input.deliveryId)?{schemaVersion:1,state:'pending'}:outcome(input);
    const second={id:randomUUID(),taskId:randomUUID(),state:'accepted',revision:0};
    f.options.client.tasks=async()=>({bindings:[f.authority,second],nextCursor:null});
    f.options.client.task=async(_company,taskId)=>({...taskId===f.taskId?f.authority:second,execution:f.execution});
    const newOutcomes=[];
    f.options.native.run=async(input,options)=>{
      assert.equal(input.taskContext.taskId,second.taskId);options.startInvocation();
      newOutcomes.push(input.deliveryId);
      return {state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};
    };
    const otherPass=async input=>[...f.passes.values()].find(value=>value.passId===input.passId);
    f.options.client.readTaskPass=async input=>structuredClone(await otherPass(input));
    let permit=false,underWriter=false,retirements=0;
    f.options.native.withWriter=async(thread,cwd,action,options)=>{
      assert.equal(thread,pass.threadId);
      assert.deepEqual(options.stoppedContinuation,{deliveryId:lastMarker,turnId:lastTurn,status:completed?'completed':'interrupted'});
      if(!permit)throw Object.assign(new Error('still owned'),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
      underWriter=true;
      try{return await action(options.signal);}finally{underWriter=false;}
    };
    f.options.client.readTaskWriterRetirement=async input=>{
      assert.equal(input.passId,pass.passId);assert.equal(input.leaseRevision,live.leaseRevision);
      assert.deepEqual(input.retiredReconcile,link);
      return {state:'eligible'};
    };
    f.options.client.retireTaskWriter=async input=>{
      assert.equal(underWriter,true);assert.equal(++retirements,1);
      assert.equal(input.releaseStopped===true,ending==='completed_pending');
      assert.equal(input.passId,pass.passId);
      live.state='closed';
      const {retiredReconcile:_restriction,...identity}=pass;
      return {state:'retired',receipt:{...identity,state:'retired',receiptId:randomUUID(),leaseRevision:live.leaseRevision}};
    };
    f.options.passHost.releaseRetiredTaskPass=f.options.passHost.releasePass;
    const restarted=createAssistantCoordinator(f.options);
    try{
      await restarted.pollOnce();
      if(ending==='interrupted'){
        f.deliveries.set(lastMarker,{state:'uncertain'}); // Missing native observation retains ownership.
        await restarted.workOnce();
        assert.equal(inbox.readTaskWriterRetirementAttempt(child.deliveryId),null);
        f.deliveries.set(lastMarker,stopped);
      }
      if(ending==='completed_pending'){
        // A live lease must still exclude the next task, even when the
        // native turn already reports completion without a business receipt.
        live.state='leased';
        live.leaseExpiresAt=new Date(f.options.now()+60_000).toISOString();
        assert.equal((await restarted.workOnce()).state,'blocked');
        assert.equal(inbox.readTaskWriterRetirementAttempt(child.deliveryId),null);
        assert.deepEqual(started,[marker]);
        // A server advertising voluntary release can close this same writer
        // now, but only under the verified, exclusive Codex writer below.
        live.canReleaseStoppedWriter=true;
      }
      await assert.rejects(restarted.workOnce(),{code:'ASSISTANT_CODEX_THREAD_BUSY'});
      assert.equal(retirements,0);
      permit=true;
      await restarted.workOnce();
      assert.equal(retirements,1);
      assert.equal(inbox.readRetiredTaskWriter(child.deliveryId).released,true);
      const healthy=restarted.status().find(row=>row.taskId===second.taskId);
      f.advance(Math.max(1,healthy.nextRunAt-f.options.now()+1));
      await restarted.workOnce();
      assert.equal(newOutcomes.length,1);
      assert.equal(inbox.readDelivery(newOutcomes[0]).state,'complete');
      for(const id of blocked)assert.equal(inbox.readDelivery(id).state,'uncertain');
      assert.equal(inbox.readPassContinuation(child.deliveryId).reviewId,lastMarker);
      assert.deepEqual(started,[marker]);
    }finally{await restarted.close();}
  }finally{await coordinator.close();}
});

for (const [withAnswer,restart] of [[false,false],[true,false],[true,true]])
test(`only the interrupted calendar slot uses reconciliation (answer=${withAnswer}, restart=${restart})`,async t=>{
  const f=fixture(t);f.authority.workMode='task';
  await f.coordinator.pollOnce();await f.coordinator.workOnce();
  const plan=f.coordinator.status()[0];f.advance(plan.nextRunAt-f.options.now());
  f.failNative(true);
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  const old=f.activePass(),live=f.passes.get(old.deliveryId),inbox=createAssistantInbox({database:f.database,now:f.options.now});
  f.advance(21*60_000);live.state='closed';const receipt={...old,receiptId:randomUUID(),state:'retired',leaseRevision:live.leaseRevision};
  inbox.recordRetiredTaskWriter(old,receipt);inbox.releaseRetiredTaskWriter(old.deliveryId,receipt);
  await f.options.passHost.releasePass(receipt);
  inbox.startRetiredTaskInspection(old.deliveryId,receipt);
  f.options.passHost.releaseRetiredTaskPass=async()=>assert.fail('old writer already released');
  const wake={notificationId:randomUUID(),questionId:randomUUID()};
  if(withAnswer){f.events.push({id:wake.notificationId,revision:'1',taskId:f.taskId,wake:true,ownerQuestionId:wake.questionId});
    f.advance(300001);await f.coordinator.pollOnce();}
  f.failNative(false);f.options.native.readWriterReleased=async thread=>thread===old.threadId;
  const prior=f.database.prepare('SELECT * FROM assistant_inbox_deliveries WHERE delivery_id=?').get(old.deliveryId);
  const begin=f.options.client.beginTaskPass,readOutcome=f.options.client.readBusinessOutcome;
  const selected=[],begins=[],accepted=new Map();
  let rejectFirst=true, inspectedOriginal=0;
  f.options.client.readTaskRetiredOutcomeEvidence=async()=>assert.fail('no accepted original');
  const readDelivery=f.options.native.readDelivery;
  f.options.native.readDelivery=async(thread,marker,options)=>{
    if(options?.retiredAcceptedOutcome)throw Object.assign(new Error('old archive not loaded'),{code:'ASSISTANT_CODEX_THREAD_NOT_LOADED'});
    if(!options?.retiredOwnerQuestion)return readDelivery(thread,marker,options);
    // The original tool could have had an effect. An actual owner answer
    // still reaches the restricted worker exactly once.
    inspectedOriginal++;assert.equal(thread,old.threadId);assert.equal(marker,old.deliveryId);
    return {state:'uncertain'};
  };
  f.options.client.readTaskRecoveryContext=async args=>{
    assert.deepEqual(args.writerRetirement,receipt);
    if(!args.reconcile)return withAnswer?{draftEvidence:null,materialBasis:{workspaceId:randomUUID(),workspaceHead:'a'.repeat(40),
      receiptId:randomUUID()},operations:{coverage:'partial',hasMore:false,receipts:[]}}:null;
    const expectedAnswer=withAnswer&&!accepted.size;
    assert.equal(args.notificationId,expectedAnswer?wake.notificationId:undefined);
    return {draftEvidence:null,reconcile:{eligible:true,
      ...(accepted.size?{previousReceiptId:[...accepted.values()].at(-1)}:{}),
      ...(expectedAnswer?{notificationId:wake.notificationId,ownerQuestionId:wake.questionId}:{})}};
  };
  f.options.client.beginTaskPass=async args=>{
    if(!accepted.size)
      assert.deepEqual(args.retiredReconcile,{passId:old.passId,writerRetirementReceiptId:receipt.receiptId,expectedLeaseRevision:live.leaseRevision});
    else assert.equal(args.retiredReconcile,undefined);
    assert.equal(args.previousReceiptId,undefined);
    assert.notEqual(args.deliveryId,old.deliveryId);
    begins.push(args.deliveryId);
    if(rejectFirst){rejectFirst=false;throw Object.assign(new Error('native revision conflict before creation'),{status:409});}
    const known=f.passes.has(args.deliveryId);
    return {...await begin(args),startState:known?'observe':'created'};
  };
  const invoke=async(runner,args,options)=>{
    // Exercise the protected store as a new process sees it: nested receipt
    // values are deserialized independently on every read.
    if(restart&&!selected.length&&!options.requireAbsentMarker)throw Object.assign(new Error('native unavailable before start'),{code:'ASSISTANT_CODEX_UNAVAILABLE'});
    assert.equal(args.threadId,old.threadId);assert.equal(args.taskContext.scheduled,true);
    assert.deepEqual(args.taskContext.ownerQuestionIds,withAnswer&&!selected.length?[wake.questionId]:undefined);
    const recovering=!selected.length;
    if(recovering)assert.deepEqual(options.retiredReconcile,f.activePass().retiredReconcile);
    else assert.equal(options.retiredReconcile,undefined);
    assert.equal(args.taskContext.sourceReferences,undefined);
    const result=await runner(args,{...options,executable:process.execPath,environment:{},
      readExecutionAvailability:async()=>true,readHookReadiness:async()=>{},readWorkflow:async()=>'Installed task workflow',
      spawnProcess:ownedRpc({threadId:args.threadId,cwd:args.cwd,onInput:text=>{
        assert.ok(text.startsWith(assistantDeliveryMarker(args.deliveryId)+'\n'));
        if(recovering){assert.ok(text.includes('unresolved external effect'));assert.ok(text.includes('noChange'));}
        assert.equal(text.includes(wake.questionId),withAnswer&&!selected.length);
        selected.push(args.deliveryId);
      },executionPolicy:(request,reply)=>{
        if(recovering&&request.method==='mcpServerStatus/list')
          reply.result.data[0].tools=Object.fromEntries(ASSISTANT_RECONCILE_TASK_TOOLS.map(name=>[name,{name}]));
        return reply;
      }})});
    f.deliveries.set(args.deliveryId,result);return result;
  };
  f.options.native.run=(args,options)=>invoke(runAssistantTurn,args,options);
  f.options.native.recover=(args,options)=>invoke(runAssistantCodexPass,args,options);
  f.options.client.readBusinessOutcome=async args=>{
    if(args.deliveryId===old.deliveryId)return {schemaVersion:1,state:'pending'};
    assert.ok(selected.includes(args.deliveryId));
    const outcome=await readOutcome(args);accepted.set(args.deliveryId,outcome.receiptId);
    return outcome;
  };
  await f.coordinator.close();
  let coordinator=createAssistantCoordinator(f.options),close=()=>coordinator.close();
  await coordinator.workOnce();
  assert.deepEqual(selected,[]);
  assert.deepEqual(inbox.incompleteDeliveries(),[]);
  assert.equal(begins.length,1);
  if(restart){
    await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
    const active=f.activePass(),server=f.passes.get(active.deliveryId);
    assert.equal(inbox.readDelivery(active.deliveryId).nativeStarted,false);
    assert.deepEqual(active.retiredReconcile,server.retiredReconcile);
    await coordinator.close();
    f.advance(21*60_000);server.state='review_required';
    let locked=false;
    const renew=f.options.client.renewTaskPass;
    f.options.client.renewTaskPass=async input=>{
      assert.ok(locked);assert.equal(input.preNativeRecovery,true);assert.equal(input.passId,server.passId);
      server.state='leased';return renew(input);
    };
    const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'assistant-reconcile-restart-')));
    t.after(()=>fs.rm(directory,{recursive:true,force:true}));
    const host=await createAssistantRuntimeHost({context:async action=>action(f.options.client,{
      ...f.options.passHost,readActivePass:async()=>structuredClone(f.activePass()),readIdentity:async()=>f.identity,
      readActivation:async()=>null,withSetupLock:async work=>{locked=true;try{return await work();}finally{locked=false;}}
    }),dependencies:{directory,ensureDirectory:dir=>fs.mkdir(dir,{recursive:true}),now:f.options.now,timeZone:'UTC',native:f.options.native,
      openDatabase:async()=>({database:f.database,close:async()=>{}}),
      readStatus:async()=>({structuredContent:{schemaVersion:1,assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,
        authorizedByUserId:f.memberId,businessReady:true,availableCapabilities:['task_context','task_mutations','task_pass_outcome',
          'workspace_execution','owner_decisions','background_service']}})}});
    coordinator=host.coordinator;close=()=>host.close();
  }
  for(let cycle=0;cycle<2;cycle++){
    const result=await coordinator.workOnce();
    // A recovered delivery settles inside reconcile, before a new selection.
    if(!restart||cycle>0)assert.equal(result?.state,'completed');
    assert.equal(accepted.size,cycle+1);
    assert.deepEqual(f.database.prepare('SELECT * FROM assistant_inbox_deliveries WHERE delivery_id=?').get(old.deliveryId),prior);
    assert.deepEqual(inbox.retiredTaskIds(),[f.taskId]);
    assert.deepEqual(inbox.tasksAwaitingRetiredSlot(),[]);
    assert.equal(f.database.prepare('SELECT version FROM assistant_inbox_meta').get().version,37);
    if(withAnswer)assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(wake.notificationId).processed,1);
    const next=coordinator.status()[0].nextRunAt;
    assert.ok(next>f.options.now());f.advance(next-f.options.now());
  }
  assert.deepEqual(begins,[selected[0],selected[0],...(restart?[selected[0]]:[]),selected[1]]);
  assert.equal(inspectedOriginal,Number(withAnswer));
  assert.equal(new Set(selected).size,2);
  // Even a second interrupted writer can release the device. Neither source
  // attempt can be retried or replaced without its own verified outcome.
  const firstReconciledReceipt=accepted.get(selected[0]);
  const next=inbox.claimReconciliation(old.deliveryId,receipt.receiptId,firstReconciledReceipt);
  assert.ok(next);
  inbox.prepareTaskPass(next.deliveryId);inbox.startDelivery(next.deliveryId);
  inbox.markDeliveryUncertain(next.deliveryId);
  f.advance(21*60_000);
  const interrupted={...old,passId:randomUUID(),deliveryId:next.deliveryId,
    retiredReconcile:inbox.readReconciliation(next.deliveryId).retiredReconcile};
  const {retiredReconcile,...coordinates}=interrupted;
  const second={...coordinates,receiptId:randomUUID(),state:'retired',leaseRevision:0};
  assert.throws(()=>inbox.recordRetiredTaskWriter({...interrupted,retiredReconcile:{...retiredReconcile,passId:randomUUID()}},second));
  inbox.recordRetiredTaskWriter(interrupted,second);inbox.releaseRetiredTaskWriter(next.deliveryId,second);
  assert.deepEqual(inbox.incompleteDeliveries(),[]);
  assert.equal(inbox.claimReconciliation(old.deliveryId,receipt.receiptId,firstReconciledReceipt),null);
  assert.deepEqual(inbox.readRetiredTaskWriter(old.deliveryId),{receipt,released:true});
  assert.deepEqual(inbox.readRetiredTaskWriter(next.deliveryId),{receipt:second,released:true});
  await close();
});

for(const mismatch of [null,'notification','parent','missing','wrong_mode','mixed_links','wrong_revision','lost_key'])
test(`a closed owner-answer writer releases the device while both task outcomes remain pending (${mismatch??'matching'})`,async t=>{
  const f=fixture(t),inbox=createAssistantInbox({database:f.database,now:f.options.now});
  const valid=mismatch===null||mismatch==='lost_key';
  f.authority.workMode='task';
  const readOutcome=f.options.client.readBusinessOutcome;
  f.options.client.readBusinessOutcome=input=>input.taskId===f.taskId?{schemaVersion:1,state:'pending'}:readOutcome(input);
  await f.coordinator.pollOnce();await f.coordinator.workOnce();
  const originalPlan=f.coordinator.status()[0];f.advance(originalPlan.nextRunAt-f.options.now());
  f.failNative(true);await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  const original=f.activePass(),parent={...original,state:'retired',leaseRevision:0,receiptId:randomUUID()};
  f.advance(21*60_000);f.passes.get(original.deliveryId).state='closed';
  inbox.recordRetiredTaskWriter(original,parent);inbox.releaseRetiredTaskWriter(original.deliveryId,parent);
  await f.options.passHost.releasePass(parent);inbox.startRetiredTaskInspection(original.deliveryId,parent);
  const second={id:randomUUID(),taskId:randomUUID(),state:'accepted',revision:0,workMode:'task'};
  f.options.client.tasks=async()=>({bindings:[f.authority,second],nextCursor:null});
  f.options.client.task=async(_company,id)=>({...([f.authority,second].find(x=>x.taskId===id)),execution:f.execution});
  f.failNative(false);await f.coordinator.pollOnce();assert.equal((await f.coordinator.workOnce()).kind,'provision');
  const secondPlan=f.coordinator.status().find(row=>row.taskId===second.taskId);
  const questionId=randomUUID(),notificationId=randomUUID();
  f.events.push({id:notificationId,revision:'1',taskId:f.taskId,wake:true,ownerQuestionId:questionId});
  f.advance(300_001);await f.coordinator.pollOnce();
  const review={workspaceId:randomUUID(),acceptedHead:'a'.repeat(40),pendingOwnerCheck:{
    questionId,priorReceiptId:randomUUID(),sourceMarkerId:original.deliveryId,sourceTurnId:randomUUID()}};
  const job=inbox.claimRetiredAnswer(original.deliveryId,parent.receiptId,review,notificationId);
  assert.ok(job);const pass={...original,deliveryId:job.deliveryId,passId:randomUUID()};
  await f.options.passHost.activatePass(pass);
  inbox.prepareTaskPass(job.deliveryId);inbox.startDelivery(job.deliveryId);inbox.markDeliveryUncertain(job.deliveryId);
  f.advance(2*60*60_000);
  const attempt={passId:pass.passId,clientRequestId:randomUUID(),leaseRevision:1};
  inbox.startTaskWriterRetirement(job.deliveryId,attempt);
  const receipt={...pass,state:'retired',leaseRevision:1,receiptId:randomUUID()};
  const nativeLink={writerRetirementReceiptId:mismatch==='parent'?randomUUID():parent.receiptId,
    notificationId:mismatch==='notification'?randomUUID():notificationId};
  const readPass=f.options.client.readTaskPass;
  let receiptReads=0,releases=0,independent=0;
  // Exercise the production device reader. The response to a closed pass
  // carries its original notification even after its signing session ended.
  const http=createAssistantHttp({origin:f.identity.origin,fetchImpl:async(url,request)=>{
    const body=JSON.parse(request.body),route=new URL(url).pathname;
    if(route.endsWith('/task-pass/writer-retirement')){
      const {schemaVersion,assistantId,deviceId,...scope}=pass;
      assert.deepEqual(body,{...scope,...attempt,action:'read'});receiptReads++;
      return Response.json({schemaVersion:1,state:'retired',clientRequestId:attempt.clientRequestId,receipt});
    }
    assert.equal(route,'/api/digital-assistants/runtime/task-pass/read');
    assert.deepEqual(body,{companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId});
    const {passId,bindingId,bindingRevision,deliveryId,threadId}=pass;
    return Response.json({passId,bindingId,bindingRevision,deliveryId,threadId,businessReady:false,execution:f.execution.configuration,
      workMode:mismatch==='wrong_mode'?'discussion':'task',state:'closed',
      leaseExpiresAt:new Date(f.options.now()-1).toISOString(),leaseRevision:mismatch==='wrong_revision'?2:1,
      ...(mismatch==='mixed_links'?{retiredReconcile:{passId:parent.passId,writerRetirementReceiptId:parent.receiptId,expectedLeaseRevision:0}}:{}),
      ...(mismatch==='missing'?{}:{retiredAnswer:nativeLink})});
  }});
  const wire=createAssistantDeviceClient({...f.identity,http,
    store:{get:async()=>({...f.identity,credential:`tda_${'a'.repeat(43)}`,expiresAt:1})}});
  f.options.client.readTaskPass=(input,signal)=>input.passId===pass.passId?wire.readTaskPass(input,signal):readPass(input,signal);
  f.options.client.readTaskWriterRetirement=wire.readTaskWriterRetirement;
  f.options.client.retireTaskWriter=async()=>assert.fail('the server has already committed this retirement');
  f.options.passHost.releaseRetiredTaskPass=async value=>{
    assert.deepEqual(value,receipt);releases++;await f.options.passHost.releasePass(value);
    if(mismatch==='lost_key')throw Object.assign(new Error('device stopped after deleting its key'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
  };
  f.options.native.readDelivery=async()=>assert.fail('the stopped turn is never sent or replayed');
  f.options.native.run=async(input,options)=>{
    assert.equal(input.taskContext.taskId,second.taskId);assert.equal(input.threadId,secondPlan.threadId);
    assert.ok(input.taskContext.scheduled);independent++;options.startInvocation();
    return {state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};
  };
  await f.coordinator.close();
  let coordinator=createAssistantCoordinator(f.options);
  try{
    if(mismatch==='lost_key'){
      await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
      assert.equal(f.activePass(),null);assert.equal(inbox.readRetiredTaskWriter(job.deliveryId).released,false);
      await coordinator.close();coordinator=createAssistantCoordinator(f.options);
    }
    const rejection={wrong_mode:'ASSISTANT_TRANSPORT_INVALID_RESPONSE',mixed_links:'ASSISTANT_TRANSPORT_INVALID_RESPONSE',
      wrong_revision:'ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED'};
    if(!valid)await assert.rejects(coordinator.workOnce(),{code:rejection[mismatch]??'ASSISTANT_INBOX_CONFLICT'});
    else{await coordinator.workOnce();await coordinator.workOnce();}
    assert.equal(receiptReads,1);assert.equal(releases,valid?1:0);assert.equal(independent,valid?1:0);
    assert.deepEqual(f.activePass(),valid?null:pass);
    assert.deepEqual(inbox.readRetiredTaskWriter(original.deliveryId).receipt,parent);
    const child=inbox.readRetiredTaskWriter(job.deliveryId);
    if(!valid)assert.equal(child,null);else{assert.deepEqual(child.receipt,receipt);assert.equal(child.released,true);}
    for(const id of [original.deliveryId,job.deliveryId])assert.equal(inbox.readDelivery(id).state,'uncertain');
    assert.equal(inbox.pendingRetiredAnswer(original.deliveryId),null);
    assert.deepEqual(inbox.pendingReconciliationTasks(),[]);
    assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(notificationId).processed,0);
    assert.equal(coordinator.status().find(row=>row.taskId===f.taskId).nextRunAt,originalPlan.nextRunAt);
    assert.equal(coordinator.status().find(row=>row.taskId===second.taskId).lastCompletedAt>0,valid);
  }finally{await coordinator.close();}
});

for(const history of ['same','changed','interrupted calendar','early owner mention','early mention with both admissions',
  'early mention falls back to fresh read','early mention falls back after checkpoint refusal','early repeat without task draft'])
test(`a due slot carries a stopped ordinary owner answer only while its native checkpoint agrees (${history})`,async t=>{
  const changedHistory=history==='changed';
  const interruptedCalendar=history==='interrupted calendar';
  const noDraft=history==='early repeat without task draft';
  const bothAdmissions=history==='early mention with both admissions';
  const checkpointRefused=history==='early mention falls back after checkpoint refusal';
  const onlyFreshRead=history==='early mention falls back to fresh read'||checkpointRefused;
  const repeatRead=noDraft||onlyFreshRead;
  const early=history==='early owner mention'||repeatRead||bothAdmissions;
  const f=fixture(t),inbox=createAssistantInbox({database:f.database,now:f.options.now});
  const {client,native,passHost}=f.options;
  f.authority.workMode='task';
  await f.coordinator.pollOnce();await f.coordinator.workOnce();
  const plan=f.coordinator.status()[0],questionId=randomUUID(),notificationId=randomUUID();
  f.events.push({id:notificationId,revision:'ordinary-answer',taskId:f.taskId,wake:true,ownerQuestionId:questionId});
  f.advance(300_001);await f.coordinator.pollOnce();
  assert.ok(f.options.now()<plan.nextRunAt);
  f.failNative(true);
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  const original=f.activePass(),{deliveryId}=original;
  assert.ok(deliveryId);
  f.deliveries.delete(deliveryId);
  f.advance(21*60_000);f.passes.get(deliveryId).state='closed';
  const retirement={...original,state:'retired',leaseRevision:0,receiptId:randomUUID()};
  inbox.recordRetiredTaskWriter(original,retirement);inbox.releaseRetiredTaskWriter(deliveryId,retirement);
  await passHost.releasePass(retirement);
  inbox.startRetiredTaskInspection(deliveryId,retirement);
  f.failNative(false);
  assert.deepEqual(inbox.ordinaryAnswerSource(deliveryId),{questionId,notificationId});
  assert.deepEqual(inbox.pendingReconciliationTasks().map(row=>row.deliveryId),[deliveryId]);

  const draft={workspaceId:randomUUID(),runId:randomUUID(),checkpointId:randomUUID(),draftHead:'b'.repeat(40)};
  const {draftHead,...anchor}=draft,baseHead='a'.repeat(40),previousReceiptId=randomUUID(),sourceTurnId=randomUUID();
  const basis={receiptId:previousReceiptId,workspaceId:draft.workspaceId,workspaceHead:baseHead};
  const selected={sourceMarkerId:deliveryId,sourceTurnId,previousReceiptId,dueAt:plan.nextRunAt,...draft};
  const earlyNotice=early?randomUUID():undefined,earlyTime=f.options.now();
  const admittedReview={...selected,dueAt:early?earlyTime:selected.dueAt};
  if(early){
    f.events.push({id:earlyNotice,revision:'owner-mention',taskId:f.taskId,wake:true});
    await f.coordinator.pollOnce();
    assert.ok(f.options.now()<plan.nextRunAt);
  }
  const material={sourceTurnId,...draft,path:`assistants/${f.identity.assistantId}/WORK.md`,beforeSha256:'a'.repeat(64),afterSha256:'b'.repeat(64)};
  let claims=0,starts=0,observations=0,authenticAnswer=false,allowEarly=false;
  const begin=client.beginTaskPass, readNative=native.readDelivery,readOutcome=client.readBusinessOutcome;
  const retiredReconcile={passId:original.passId,expectedLeaseRevision:0,writerRetirementReceiptId:retirement.receiptId};
  const retiredScheduled={writerRetirementReceiptId:retirement.receiptId,dueAt:admittedReview.dueAt};
  passHost.releaseRetiredTaskPass=value=>passHost.releasePass(value);
  native.readWriterReleased=async()=>true;
  client.readBusinessOutcome=input=>input.deliveryId===deliveryId?{schemaVersion:1,state:'pending'}:readOutcome(input);
  client.readTaskRecoveryContext=async input=>{
    assert.deepEqual(input.writerRetirement,retirement);
    if(noDraft){
      assert.equal(input.scheduled,undefined);
      assert.equal(input.ordinaryDraft,undefined);
      return input.reconcile&&allowEarly?{reconcile:{eligible:true,notificationId:earlyNotice}}
        :{reconcile:null,materialBasis:basis,draftEvidence:null};
    }
    if(input.scheduled){
      assert.deepEqual(input.scheduled,selected);
      assert.equal(input.notificationId,earlyNotice);
      if(checkpointRefused&&allowEarly)throw Object.assign(new Error('Checkpoint is unavailable'),{status:409});
      return {scheduled:onlyFreshRead||early&&!allowEarly?null:{eligible:true,baseHead,...(early?{dueAt:earlyTime}:{})}};
    }
    if(input.ordinaryDraft){
      assert.equal(input.notificationId,notificationId);
      assert.deepEqual(input.review,{workspaceId:draft.workspaceId,acceptedHead:baseHead,
        pendingOwnerCheck:{questionId,priorReceiptId:previousReceiptId,sourceMarkerId:deliveryId,sourceTurnId}});
      return {ordinaryDraft:authenticAnswer?draft:null};
    }
    if(input.reconcile&&allowEarly&&(bothAdmissions||onlyFreshRead))
      return {reconcile:{eligible:true,notificationId:earlyNotice}};
    return {materialBasis:basis,draftEvidence:{intermediateDraft:draft,
      localDraft:{...anchor,baseHead,anchorHead:draftHead},portableFinish:null}};
  };
  native.readDelivery=(thread,id,options)=>{
    if(!options?.scheduledCheckpoint)return readNative(thread,id,options);
    assert.equal(thread,original.threadId);assert.equal(id,deliveryId);
    assert.equal(options.scheduledCheckpoint.questionId,questionId);
    assert.deepEqual(options.scheduledCheckpoint.ordinaryDraft,draft);
    observations++;
    if(changedHistory&&observations===3)return {state:'checkpoint_observed',material:{...material,sourceTurnId:randomUUID()}};
    // The calendar turn and its inspection now follow the original answer.
    // The first-carry reader can no longer find that answer in its own window.
    if(interruptedCalendar&&starts>0)return {state:'uncertain'};
    return {state:'checkpoint_observed',material};
  };
  client.beginTaskPass=async input=>{
    claims++;
    assert.notEqual(input.deliveryId,deliveryId);
    assert.equal(input.notificationId,earlyNotice);
    assert.deepEqual(input.retiredScheduled,repeatRead?undefined:{...retiredReconcile,review:admittedReview});
    return Object.assign(await begin(input),{retiredReconcile,retiredScheduled:repeatRead?undefined:retiredScheduled,startState:'created'});
  };
  native.run=async(input,options)=>{
    assert.equal(input.taskContext.scheduled,true);
    assert.equal(input.taskContext.ownerQuestionIds,undefined);
    assert.equal(options.scheduledMaterial,repeatRead?undefined:early?'early_carry':'carry');
    await options.beforeInvocation?.(options.signal);
    starts++;
    options.startInvocation();
    if(repeatRead){
      // The owner wake remains independent even when reading runs past the
      // next normal cycle. The old delivery and its event remain unresolved.
      f.advance(plan.nextRunAt-f.options.now()+1);
    }else {
      assert.deepEqual(readAssistantScheduledSource(f.database,f.activePass()),{review:admittedReview,baseHead,path:material.path,
        beforeSha256:material.beforeSha256,afterSha256:material.afterSha256});
      // The report claim needs this immutable origin. Catch choosing a
      // reading-only profile while the exact calendar admission is available.
      assert.deepEqual(readAssistantScheduledProviderSource(f.database,f.activePass()),{deliveryId,threadId:original.threadId,
        taskPass:{companyId:original.companyId,taskId:original.taskId,passId:original.passId},
        assistantId:f.identity.assistantId,sourceTurnId});
    }
    if(interruptedCalendar)throw Object.assign(new Error('calendar turn interrupted after native start'),
      {code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});
    const result={state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};
    f.deliveries.set(input.deliveryId,result);
    return result;
  };
  await f.coordinator.close();const coordinator=createAssistantCoordinator(f.options);
  try{
    if(!early)f.advance(Math.max(0,plan.nextRunAt-f.options.now()));
    await coordinator.workOnce();
    assert.equal(claims,0,'a frozen file without the exact native owner event cannot start work');
    authenticAnswer=true;
    if(early){
      await coordinator.workOnce();
      assert.equal(claims,0,'a pending mention is only a hint until native owner admission');
      allowEarly=true;
      assert.equal((await coordinator.workOnce()).state,'completed');
      assert.equal(claims,1);
      assert.equal(starts,1);
      assert.equal(inbox.readDelivery(deliveryId).state,'uncertain');
      assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(notificationId).processed,0);
      assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(earlyNotice).processed,1);
      assert.equal(coordinator.status()[0].nextRunAt,plan.nextRunAt);
      return;
    }
    if(changedHistory){
      await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
      assert.equal(claims,1);assert.equal(starts,0);assert.equal(observations,3);
      assert.equal(inbox.readDelivery(f.activePass().deliveryId).nativeStarted,false);
      assert.equal(coordinator.status()[0].nextRunAt,plan.nextRunAt);
      return;
    }
    if(interruptedCalendar){
      await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
      const current=f.activePass(),server=f.passes.get(current.deliveryId);
      const {retiredReconcile:predecessor,retiredScheduled:calendar,...coordinates}=current;
      assert.deepEqual(predecessor,retiredReconcile);
      assert.deepEqual(calendar,retiredScheduled);
      const stopped={...coordinates,state:'retired',leaseRevision:0,receiptId:randomUUID()};
      const attempt={passId:current.passId,clientRequestId:randomUUID(),leaseRevision:0};
      f.advance(21*60_000);server.state='closed';
      inbox.startTaskWriterRetirement(current.deliveryId,attempt);
      client.readTaskWriterRetirement=async()=>({state:'retired',clientRequestId:attempt.clientRequestId,receipt:stopped});
      await coordinator.workOnce();
      assert.equal(f.activePass(),null);
      assert.equal(inbox.readRetiredTaskWriter(current.deliveryId).released,true);
      assert.equal(claims,1);
      assert.equal(starts,1);
      assert.equal(inbox.readDelivery(deliveryId).state,'uncertain');
      assert.equal(inbox.readDelivery(current.deliveryId).state,'uncertain');
      assert.equal(coordinator.status()[0].nextRunAt,plan.nextRunAt);
      assert.deepEqual(inbox.pendingEmptyReconciliations(),[],
        'a stopped answer with a committed checkpoint is not an empty scheduled chain');
      assert.deepEqual(inbox.firstScheduledMaterial(deliveryId),{review:selected,baseHead,path:material.path,
        beforeSha256:material.beforeSha256,afterSha256:material.afterSha256});

      // Reproduce the real split between writer retirement and business
      // completion. A native check can name the exact predecessor without
      // claiming that it advanced the schedule or settled an old action.
      let eligiblePredecessor=randomUUID();
      client.readTaskRecoveryContext=async input=>{
        assert.deepEqual(input.writerRetirement,retirement);
        assert.deepEqual(input.scheduled,selected);
        return {scheduled:{eligible:true,baseHead,previousReceiptId:eligiblePredecessor}};
      };
      await coordinator.workOnce();
      assert.equal(claims,1,'an unrelated receipt cannot replace the stopped writer');
      eligiblePredecessor=stopped.receiptId;
      let freshDelivery;
      client.beginTaskPass=async input=>{
        claims++;
        assert.equal(input.previousReceiptId,stopped.receiptId);
        assert.deepEqual(input.retiredScheduled,{...retiredReconcile,review:selected});
        assert.equal(input.notificationId,undefined);
        assert.notEqual(input.deliveryId,deliveryId);
        assert.notEqual(input.deliveryId,current.deliveryId);
        freshDelivery=input.deliveryId;
        return Object.assign(await begin(input),{retiredReconcile,retiredScheduled,startState:'created'});
      };
      native.run=async(input,options)=>{
        assert.equal(input.taskContext.scheduled,true);
        assert.equal(input.taskContext.ownerQuestionIds,undefined);
        assert.deepEqual(options.retiredReconcile,retiredReconcile);
        assert.equal(options.scheduledMaterial,'carry');
        await options.beforeInvocation(options.signal);
        options.startInvocation();
        starts++;
        assert.deepEqual(readAssistantScheduledSource(f.database,f.activePass()),{review:selected,baseHead,path:material.path,
          beforeSha256:material.beforeSha256,afterSha256:material.afterSha256});
        // The fixture separates native completion from the server's business
        // receipt. Only the latter advances this same scheduled slot.
        const result={state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};
        f.deliveries.set(input.deliveryId,result);
        return result;
      };
      assert.equal((await coordinator.workOnce()).state,'completed');
      assert.equal(claims,2);
      assert.equal(starts,2);
      assert.equal(observations,3,'the same-slot successor uses the checkpoint already checked before the original start');
      assert.equal(inbox.readDelivery(freshDelivery).state,'complete');
      assert.equal(inbox.readDelivery(deliveryId).state,'uncertain');
      assert.equal(inbox.readDelivery(current.deliveryId).state,'uncertain');
      assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(notificationId).processed,0);
      assert.ok(coordinator.status()[0].nextRunAt>plan.nextRunAt);
      assert.equal(f.database.prepare('SELECT version FROM assistant_inbox_meta').get().version,40);
      return;
    }
    assert.equal((await coordinator.workOnce()).state,'completed');
    assert.equal(claims,1);assert.equal(starts,1);assert.equal(observations,3);
    assert.equal(inbox.readDelivery(deliveryId).state,'uncertain');
    assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(notificationId).processed,0);
    assert.equal(f.activePass(),null);
    assert.ok(coordinator.status()[0].nextRunAt>plan.nextRunAt);
  }finally{await coordinator.close();}
});

for(const mode of ['carry','interrupted','settled','lost_settlement','unknown_effect'])
test(`the due calendar after a stopped owner answer uses its frozen file and leaves the device available (${mode})`,async t=>{
  const interrupt=mode==='interrupted';
  const settle=['settled','lost_settlement','unknown_effect'].includes(mode);
  const f=fixture(t),inbox=createAssistantInbox({database:f.database,now:f.options.now});
  const client=f.options.client,native=f.options.native,host=f.options.passHost;
  f.authority.workMode='task';
  const prior=new Set(),readOutcome=client.readBusinessOutcome;
  client.readBusinessOutcome=args=>prior.has(args.deliveryId)?{schemaVersion:1,state:'pending'}:readOutcome(args);
  await f.coordinator.pollOnce();await f.coordinator.workOnce();
  const plan=f.coordinator.status()[0];f.advance(plan.nextRunAt-f.options.now());f.failNative(true);
  await assert.rejects(f.coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
  const initial=f.activePass();prior.add(initial.deliveryId);f.deliveries.delete(initial.deliveryId);
  f.advance(21*60_000);f.passes.get(initial.deliveryId).state='closed';
  const parent={...initial,state:'retired',leaseRevision:0,receiptId:randomUUID()};
  inbox.recordRetiredTaskWriter(initial,parent);inbox.releaseRetiredTaskWriter(initial.deliveryId,parent);
  await host.releasePass(parent);
  const questionId=randomUUID(),notificationId=randomUUID();
  f.events.push({id:notificationId,revision:'1',taskId:f.taskId,wake:true,ownerQuestionId:questionId});
  f.advance(300_001);await f.coordinator.pollOnce();
  const workspaceId=randomUUID(),runId=randomUUID(),checkpointId=randomUUID(),baseHead='a'.repeat(40),draftHead='b'.repeat(40);
  const review={workspaceId,acceptedHead:baseHead,pendingOwnerCheck:{questionId,priorReceiptId:randomUUID(),
    sourceMarkerId:initial.deliveryId,sourceTurnId:randomUUID()}};
  const a=inbox.claimRetiredAnswer(initial.deliveryId,parent.receiptId,review,notificationId,{
    workspaceId,runId,baseHead,anchorHead:baseHead,checkpointId:null});
  const answer={...initial,deliveryId:a.deliveryId,passId:randomUUID()};prior.add(a.deliveryId);
  await host.activatePass(answer);
  inbox.prepareTaskPass(a.deliveryId);inbox.startDelivery(a.deliveryId);inbox.markDeliveryUncertain(a.deliveryId);
  f.advance(21*60_000);
  const released={...answer,state:'retired',leaseRevision:1,receiptId:randomUUID()};
  inbox.recordRetiredTaskWriter(answer,released,{writerRetirementReceiptId:parent.receiptId,notificationId});
  inbox.releaseRetiredTaskWriter(a.deliveryId,released);await host.releasePass(released);
  assert.deepEqual(inbox.pendingReconciliationTasks().map(row=>row.deliveryId),[a.deliveryId]);
  const material={sourceTurnId:randomUUID(),workspaceId,runId,checkpointId,draftHead,
    path:`assistants/${f.identity.assistantId}/WORK.md`,beforeSha256:'a'.repeat(64),afterSha256:'b'.repeat(64)};
  const {path:filepath,beforeSha256,afterSha256,...witness}=material;
  const expected={...witness,sourceMarkerId:a.deliveryId,previousReceiptId:review.pendingOwnerCheck.priorReceiptId,dueAt:plan.nextRunAt};
  const select={passId:answer.passId,expectedLeaseRevision:released.leaseRevision,writerRetirementReceiptId:released.receiptId};
  const pair={writerRetirementReceiptId:released.receiptId,dueAt:expected.dueAt};
  const readNative=native.readDelivery,begin=client.beginTaskPass;
  let observed=0,starts=0,refusal=true,newId=null,independent=null,ownReceipt=null;
  native.readWriterReleased=async()=>true;
  native.readDelivery=(thread,id,options)=>{if(!options.scheduledCheckpoint)return readNative(thread,id,options);
    assert.equal(thread,answer.threadId);assert.equal(id,a.deliveryId);
    assert.equal(options.scheduledCheckpoint.taskPass.passId,answer.passId);observed++;
    return {state:'checkpoint_observed',material};};
  client.readTaskRecoveryContext=async input=>{
    assert.deepEqual(input.scheduled,expected);assert.deepEqual(input.writerRetirement,released);
    return {scheduled:refusal?null:{eligible:true,baseHead:ownReceipt?'c'.repeat(40):baseHead,...(ownReceipt?{previousReceiptId:ownReceipt}:{})}};
  };
  client.beginTaskPass=async input=>{
    if(input.taskId===independent?.taskId)return begin(input);
    assert.deepEqual(input.retiredScheduled,{...select,review:expected});
    assert.equal(input.previousReceiptId,ownReceipt??undefined);assert.equal(input.notificationId,undefined);assert.equal(input.retiredAnswer,undefined);
    assert.equal(input.retiredReconcile,undefined);assert.ok(!prior.has(input.deliveryId));
    newId=input.deliveryId;const server=await begin(input);
    Object.assign(server,{startState:'created',retiredReconcile:select,retiredScheduled:pair});return server;
  };
  native.run=async(input,options)=>{
    if(input.taskContext.taskId===independent?.taskId){await options.beforeInvocation?.();options.startInvocation();
      return {state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};}
    assert.equal(input.taskContext.scheduled,true);assert.equal(input.taskContext.ownerQuestionIds,undefined);
    assert.equal(input.deliveryId,newId);assert.equal(options.scheduledMaterial,ownReceipt?'current':'carry');
    assert.deepEqual(f.activePass().retiredScheduled,pair);
    const result=await runAssistantTurn(input,{...options,executable:process.execPath,environment:{},
      readExecutionAvailability:async()=>true,readHookReadiness:async()=>{},readWorkflow:async()=>'Installed task workflow',
      spawnProcess:ownedRpc({threadId:input.threadId,cwd:input.cwd,onInput:()=>starts++,
        executionPolicy:(request,reply)=>{
          if(request.method==='mcpServerStatus/list')reply.result.data[0].tools=Object.fromEntries(ASSISTANT_RECONCILE_TASK_TOOLS.map(name=>[name,{name}]));
          return reply;
        }})});
    if(ownReceipt)assert.throws(()=>readAssistantScheduledSource(f.database,f.activePass()));
    else assert.deepEqual(readAssistantScheduledSource(f.database,f.activePass()),{review:expected,baseHead,path:filepath,beforeSha256,afterSha256});
    assert.throws(()=>readAssistantScheduledSource(f.database,{...f.activePass(),retiredScheduled:{...pair,dueAt:pair.dueAt+1}}));
    if(interrupt)throw Object.assign(new Error('lost model result'),{code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN'});
    f.deliveries.set(newId,result);return result;
  };
  host.releaseRetiredTaskPass=value=>host.releasePass(value);
  await f.coordinator.close();const coordinator=createAssistantCoordinator(f.options);
  // A native refusal on this exact calendar claim cannot turn the prior
  // notification into a second wake, nor advance its schedule.
  await coordinator.workOnce();assert.equal(newId,null);assert.equal(starts,0);
  refusal=false;
  if(interrupt){
    await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});
    const stopped=f.activePass();prior.add(newId);f.advance(21*60_000);
    const {retiredReconcile,retiredScheduled,...coordinates}=stopped;
    const retirement={...coordinates,state:'retired',leaseRevision:0,receiptId:randomUUID()};
    const attempt={passId:stopped.passId,clientRequestId:randomUUID(),leaseRevision:0};
    inbox.startTaskWriterRetirement(newId,attempt);f.passes.get(newId).state='closed';
    client.readTaskWriterRetirement=async()=>({state:'retired',clientRequestId:attempt.clientRequestId,receipt:retirement});
    client.retireTaskWriter=async()=>assert.fail('already closed');
    await coordinator.workOnce();
    assert.equal(f.activePass(),null);assert.equal(inbox.readRetiredTaskWriter(newId).released,true);
    assert.equal(inbox.readDelivery(newId).state,'uncertain');
    // A separate task uses the same device while all three pass outcomes
    // remain unresolved. No old wake, provider invocation or task is replayed.
    independent={id:randomUUID(),taskId:randomUUID(),state:'accepted',revision:0,workMode:'task'};
    client.tasks=async()=>({bindings:[f.authority,independent],nextCursor:null});
    client.task=async(_company,id)=>({...([f.authority,independent].find(x=>x.taskId===id)),execution:f.execution});
    await coordinator.pollOnce();assert.equal((await coordinator.workOnce()).kind,'provision');
    const next=coordinator.status().find(row=>row.taskId===independent.taskId);
    f.advance(Math.max(0,next.nextRunAt-f.options.now()));assert.equal((await coordinator.workOnce()).state,'completed');
    assert.ok(coordinator.status().find(row=>row.taskId===independent.taskId).lastCompletedAt);
  }else{
    assert.equal((await coordinator.workOnce()).state,'completed');
    assert.equal(inbox.readDelivery(newId).state,'complete');
    const stored=f.database.prepare('SELECT external_receipt FROM assistant_inbox_deliveries WHERE delivery_id=?').get(newId).external_receipt;
    assert.match(stored,/^assistant:/u);ownReceipt=stored.split(':')[1];
    const later=coordinator.status()[0].nextRunAt,first=newId;
    assert.ok(later>plan.nextRunAt);
    // A normal release of the technical fence must not wait for tomorrow,
    // start a future calendar pass early, or change its scheduled time.
    if(mode!=='settled')f.advance(later-f.options.now());
    expected.dueAt=later;pair.dueAt=later;
    if(settle){
      inbox.startRetiredTaskInspection(a.deliveryId,released);
      const settlementReceipt=randomUUID(),readCheckpoint=native.readDelivery;
      let persisted=false,reads=0,writes=0;
      native.readDelivery=(thread,id,options)=>{
        if(!options.carriedAnswer)return readCheckpoint(thread,id,options);
        assert.equal(thread,answer.threadId);assert.equal(id,a.deliveryId);
        assert.equal(options.carriedAnswer.retirementReceiptId,released.receiptId);
        assert.equal(options.carriedAnswer.sourceTurnId,expected.sourceTurnId);
        return mode==='unknown_effect'?{state:'uncertain'}:{state:'carried_answer_read_only',material};
      };
      client.settleCarriedAnswer=async(retirement,previous,selector,observe)=>{
        assert.deepEqual(retirement,released);assert.equal(previous,ownReceipt);assert.deepEqual(selector,expected);
        if(observe)reads++;
        else{
          writes++;persisted=true;
          if(mode==='lost_settlement')throw Object.assign(new Error('unavailable'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
        }
        return persisted?{state:'read_only_settled',receiptId:settlementReceipt}:{state:'pending'};
      };
      if(mode!=='unknown_effect'){
        if(mode==='lost_settlement'){
          await assert.rejects(coordinator.workOnce(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
          assert.equal(inbox.retiredTaskIds().includes(f.taskId),true);
        }
        assert.deepEqual(await coordinator.workOnce(),{state:'retired_settled',kind:'task'});
        assert.equal(reads,mode==='lost_settlement'?2:1);assert.equal(writes,1);
        assert.equal(inbox.retiredTaskIds().includes(f.taskId),false);
        assert.equal(inbox.readDelivery(a.deliveryId).state,'uncertain');
        assert.equal(inbox.readDelivery(initial.deliveryId).state,'uncertain');
        assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(notificationId).processed,1);
        assert.equal(coordinator.status()[0].nextRunAt,later);
        if(mode==='settled'){
          assert.ok(f.options.now()<later);
          assert.equal(await coordinator.workOnce(),null);
          f.advance(later-f.options.now());
        }
        client.beginTaskPass=async input=>{
          assert.equal(input.retiredScheduled,undefined);assert.equal(input.notificationId,undefined);assert.ok(!prior.has(input.deliveryId));
          newId=input.deliveryId;return begin(input);
        };
        native.run=async(input,options)=>{
          assert.equal(input.taskContext.scheduled,true);
          assert.equal(input.taskContext.ownerQuestionIds,undefined);
          await options.beforeInvocation?.();options.startInvocation();
          const result={state:'completed',receipt:`codex:${input.threadId}:${randomUUID()}`};
          f.deliveries.set(input.deliveryId,result);
          return result;
        };
        assert.equal((await coordinator.workOnce()).state,'completed');
        assert.notEqual(newId,first);
        assert.equal(inbox.readDelivery(newId).state,'complete');
        await coordinator.close();
        return;
      }
      assert.equal((await coordinator.workOnce()).state,'completed');
      assert.equal(reads,1);assert.equal(writes,0);
      assert.equal(inbox.retiredTaskIds().includes(f.taskId),true);
      assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(notificationId).processed,0);
      await coordinator.close();
      return;
    }
    assert.equal((await coordinator.workOnce()).state,'completed');assert.notEqual(newId,first);
    assert.equal(inbox.readDelivery(first).state,'complete');assert.equal(inbox.readDelivery(newId).state,'complete');
  }
  assert.equal(starts,interrupt?1:2);assert.equal(observed,2);
  for(const id of prior){assert.equal(inbox.readDelivery(id).state,'uncertain');assert.equal(inbox.readRetiredTaskWriter(id).released,true);}
  assert.equal(f.database.prepare('SELECT processed FROM assistant_inbox_events WHERE event_id=?').get(notificationId).processed,0);
  assert.equal(f.database.prepare('SELECT count(*) n FROM assistant_inbox_delivery_events WHERE delivery_id=?').get(newId).n,0);
  await coordinator.close();
});
