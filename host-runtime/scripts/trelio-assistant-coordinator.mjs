/** Model-free coordinator. Provider authority and native execution stay behind
 * explicit trusted adapters; SQLite records no messages, secrets or prompts. */
import { createAssistantInbox, readAssistantInboxDispatchSummary, assistantDeliveryFailure, assistantReadOnlyRecoveryMetadata,
  assistantOwnerReadOnlyRecovery, assistantOwnerReplyCapacityOpen, validateAssistantRetainedHandoff,
  assistantWorkspaceCheckpointLocator, validateAssistantIntermediateDraft, isAssistantLocalDraftFinalization,
  assistantRetiredOutcomeCompletion, validateAssistantTaskWriterRetirement, ASSISTANT_DELIVERY_WITHOUT_COMPLETED_SUCCESSOR } from './trelio-assistant-inbox.mjs';
import { createAssistantScheduler } from './trelio-assistant-scheduler.mjs';
import { assistantExecutionConfiguration, assistantWorkStateContext } from './trelio-assistant-codex.mjs';
import { validateAssistantPassOutcome, sameAssistantSourceRegistration as sameRegistration, assistantMaxChatUrl, ASSISTANT_SOURCE_MONITOR_ERROR_CODES } from './trelio-assistant-transport.mjs';
import { matchesAssistantRetiredPass, validateAssistantActivePass } from './trelio-assistant-hook.mjs';
import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export class AssistantCoordinatorError extends Error {
  constructor(code, status = null) { super(code); this.code = code; this.status = status; }
}
const fail = code => { throw new AssistantCoordinatorError(code); };
const errorCode = error => typeof error?.code === 'string' && (/^ASSISTANT_[A-Z_]{1,100}$/u.test(error.code)||ASSISTANT_SOURCE_MONITOR_ERROR_CODES.includes(error.code))
  ? error.code : 'ASSISTANT_COORDINATOR_UNAVAILABLE';
const safeError = error => new AssistantCoordinatorError(errorCode(error), Number.isInteger(error?.status)?error.status:null);
const sameSource = (a,b) => ['origin','assistantId','companyId','provider','accountId','bindingId'].every(key => a[key] === b[key]);
// These are native receipt values. A protected-store read and an HTTP reply
// each deserialize their own objects. The source, due time and notification
// must still identify exactly the same restricted work before a new marker.
const sameReconciliationScope = (left,right) =>
  isDeepStrictEqual(left.retiredReconcile,right.retiredReconcile)
  && isDeepStrictEqual(left.retiredScheduled,right.retiredScheduled)
  && left.notificationId===right.notificationId;
const scopeFor = (source,taskId) => ({ origin:source.origin,assistantId:source.assistantId,companyId:source.companyId,taskId });
const sourceFor = (identity,company) => ({ origin:identity.origin,assistantId:identity.assistantId,companyId:company.companyId,
  provider:'trelio',accountId:company.memberId,bindingId:identity.deviceId });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const externalProviders=Object.freeze({'telegram-mtproto':'telegram','email-imap-smtp':'email','max-web':'max'});
const externalSourceFor=(identity,row)=>({origin:identity.origin,assistantId:identity.assistantId,companyId:row.companyId,
  provider:externalProviders[row.skillId],accountId:row.localAccountId,bindingId:row.id});

/** Presentation only: native company execution remains authority at every
 * launch. Missing model selection blocks even an empty initial queue. Failed
 * or incomplete reads never become an empty/idle snapshot. No IDs, labels,
 * cursor, pass, notification or provider content leave this aggregate. */
export const assistantDispatchDiagnostics = ({companies=null,summary=null,now=Date.now(),active=false}={}) => {
  const counts=['pendingEvents','acceptedTasks','waitingOwnerTasks','unprovisionedTasks','uncertainDeliveries'];
  const result={schemaVersion:1,state:'unknown',reasons:['not_checked'],checkedAt:new Date(now).toISOString(),
    ...Object.fromEntries(counts.map(key=>[key,null])),failure:null};
  if(!Array.isArray(companies)||companies.length>256||new Set(companies.map(row=>row?.companyId)).size!==companies.length)return result;
  const reasons=[];
  for(const row of companies){
    if(!uuid.test(row?.companyId??'')||!uuid.test(row?.memberId??''))return result;
    if(row.execution?.state==='unconfigured')reasons.push('model_selection_required');
    else if(row.execution?.state==='policy_blocked')reasons.push('model_policy_blocked');
    else if(row.execution?.state==='ready'){
      try{assistantExecutionConfiguration(row.execution.configuration);}catch{return result;}
    }else return result;
  }
  if(!companies.length)reasons.push('configuration_required');
  const complete=summary&&Object.keys(summary).sort().join(',')===[...counts,'failure'].sort().join(',')
    &&counts.every(key=>Number.isSafeInteger(summary[key])&&summary[key]>=0&&summary[key]<=50_000);
  if(complete){
    let failure=null;
    try{
      if(summary.failure!==null){
        if(!summary.failure||Object.keys(summary.failure).sort().join(',')!=='code,stage')return result;
        failure=assistantDeliveryFailure(summary.failure.code,summary.failure.stage);
      }
    }catch{return result;}
    Object.assign(result,Object.fromEntries(counts.map(key=>[key,summary[key]])),{failure});
    if(summary.uncertainDeliveries)reasons.push(failure?.code==='ASSISTANT_CODEX_MODEL_CAPACITY'?'model_capacity':'delivery_uncertain');
    if(summary.waitingOwnerTasks)reasons.push('waiting_owner');
  }else reasons.push('not_checked');
  result.reasons=[...new Set(reasons)];
  result.state=reasons.some(reason=>reason!=='not_checked')?'blocked':!complete?'unknown':active?'active'
    :summary.pendingEvents||summary.unprovisionedTasks?'queued':'idle';
  return Object.freeze(result);
};

export const createAssistantCoordinator = ({ database, client, native, workspaceForTask, timeZone,
  passHost = null, verifyRetainedLocalCheckpoint = null, inspectLocalDraft = null, verifyRecoveredProviderOutcome = null,
  verifyReadOnlyPrelude = null,
  workspaceForIntake = null, readSourceMonitor = null,
  acknowledgeSource = null, verifyOwnerReply = null,
  deliverPreparedOwnerReply = null, verifyPreparedOwnerReply = null, sourceHealth = null, onBusinessConfirmed = null, now = Date.now, notify = () => {}, watchIntervalMs = 30_000 }) => {
  if (!client?.identity || !native || typeof workspaceForTask !== 'function' || typeof native.ready !== 'function'
    || typeof notify !== 'function' || !Number.isSafeInteger(watchIntervalMs) || watchIntervalMs < 100 || watchIntervalMs > 30_000) fail('ASSISTANT_COORDINATOR_INVALID_INPUT');
  if(passHost!==null && ['readActivePass','activatePass','releasePass'].some(key=>typeof passHost[key]!=='function')) fail('ASSISTANT_COORDINATOR_INVALID_INPUT');
  if(verifyOwnerReply!==null&&typeof verifyOwnerReply!=='function')fail('ASSISTANT_COORDINATOR_INVALID_INPUT');
  if([deliverPreparedOwnerReply,verifyPreparedOwnerReply].some(value=>value!==null&&typeof value!=='function'))fail('ASSISTANT_COORDINATOR_INVALID_INPUT');
  if(onBusinessConfirmed!==null&&typeof onBusinessConfirmed!=='function')fail('ASSISTANT_COORDINATOR_INVALID_INPUT');
  if(sourceHealth!==null&&(!sourceHealth||typeof sourceHealth.read!=='function'||typeof sourceHealth.report!=='function'))fail('ASSISTANT_COORDINATOR_INVALID_INPUT');
  if(readSourceMonitor!==null && (typeof readSourceMonitor!=='function' || typeof client.sourceAccounts!=='function')) fail('ASSISTANT_COORDINATOR_INVALID_INPUT');
  if(acknowledgeSource!==null && (typeof acknowledgeSource!=='function'||typeof client.sourceAccounts!=='function'))fail('ASSISTANT_COORDINATOR_INVALID_INPUT');
  const schedule = createAssistantScheduler({database,now});
  const inbox = createAssistantInbox({database,now,onDeliveryCompleted:schedule.completeInsideInboxTransaction});
  const identity = client.identity;
  // A legacy embedding provides one method for all modes. The installed host
  // supplies a dedicated recovery executor which enforces the narrower grant.
  const recover = (input,options) => (native.recover ?? native.run)(input,options);
  // A short transactional coordinator lease fences concurrent service processes.
  // It is separate from the longer delivery lease: after a crash another host
  // can poll/reconcile, while a started/uncertain native turn still blocks work.
  database.exec('CREATE TABLE IF NOT EXISTS assistant_coordinator_lease(singleton INTEGER PRIMARY KEY CHECK(singleton=1),token TEXT NOT NULL,expires_at INTEGER NOT NULL)');
  const token = randomUUID();
  const lifetime = new AbortController();
  const combinedSignal = signal => signal ? AbortSignal.any([signal,lifetime.signal]) : lifetime.signal;
  let closed = false;
  const lease = () => {
    if(closed) fail('ASSISTANT_COORDINATOR_STOPPED');
    database.exec('BEGIN IMMEDIATE');
    try {
      const current = database.prepare('SELECT * FROM assistant_coordinator_lease WHERE singleton=1').get();
      if (current && current.token !== token && current.expires_at > now()) fail('ASSISTANT_COORDINATOR_BUSY');
      database.prepare('INSERT INTO assistant_coordinator_lease VALUES(1,?,?) ON CONFLICT(singleton) DO UPDATE SET token=excluded.token,expires_at=excluded.expires_at').run(token,now()+90_000);
      database.exec('COMMIT');
    } catch(error) { database.exec('ROLLBACK'); throw error; }
  };
  let active = null, polling = false, nextDiscoveryAt = 0, externalInventoryComplete=false;
  let independentTaskPasses = false;
  // This map contains only the current invocation's native structural refs.
  // Persistent positions/events use the SAME inbox as Trelio. A failed source
  // inventory never becomes authoritative absence or permits stale polling.
  const externalRegistrations=new Map();
  const reports = new Map();
  const notices = new Set();
  let blockedCompanies = new Set();
  const deferredProvisionCompanies = new Set();
  const emit = code => {
    // An unchanged blocked state must not notify the owner on every 30s tick.
    // Reset only after a completed native pass, not a successful HTTP poll.
    if(notices.has(code)) return;
    if(notices.size>=64) notices.clear(); notices.add(code);
    try { notify({ code }); } catch { /* Notification transport cannot retry native work. */ }
  };
  const findSchedule = (source,taskId) => {
    try { return schedule.get(scopeFor(source,taskId)); }
    catch(error) { if (error.code==='ASSISTANT_SCHEDULE_TASK_REQUIRED') return null; throw error; }
  };
  // Presentation only, refreshed from native task/binding responses before
  // admission. The protected pass ABI and native domain permissions stay exact;
  // this bounded metadata never grants access or becomes a second task journal.
  const taskWorkModes=new Map();
  const modeKey=(source,taskId)=>`${source.companyId}:${taskId}`;
  const apply = (source,binding) => {
    const mode=binding.workMode??'task';
    if(!['task','discussion'].includes(mode))fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
    if(taskWorkModes.size>=10_000&&!taskWorkModes.has(modeKey(source,binding.taskId)))fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
    taskWorkModes.set(modeKey(source,binding.taskId),mode);
    const old=inbox.taskState(source,binding.taskId);
    inbox.applyTaskState(source,{ taskId:binding.taskId,state:binding.state,expectedRevision:old?.revision??0,
      authority:{bindingId:binding.id,revision:binding.revision} });
    let plan=findSchedule(source,binding.taskId);
    if (!plan) return;
    if(old?.authority?.revision!==binding.revision) plan=schedule.touchAuthority(scopeFor(source,binding.taskId),plan.revision);
    if (binding.state==='accepted' && !sameSource(plan.source,source)) plan=schedule.rebindSource(scopeFor(source,binding.taskId),{source,expectedRevision:plan.revision});
    // A completed personal goal is sticky during ordinary source polls. A new
    // explicit mention may still run in the same chat and commit a new goal;
    // rediscovering an accepted task alone must not resurrect its cycle.
    const state=binding.state==='accepted'?(plan.state==='done'?'done':mode==='discussion'?'paused':'active'):binding.state==='done'?'done':binding.state==='revoked'?'revoked':'paused';
    if (plan.state!==state) schedule.setState(scopeFor(source,binding.taskId),{state,expectedRevision:plan.revision});
  };
  const authorize = async ({scope,taskId},signal,{captureExecution=null,captureBinding=null,requireModel=true,allowTaskDone=false,job=null}={}) => {
    lease();
    const value=await client.task(scope.companyId,taskId,signal);
    lease(); apply(scope,value);
    if(value.hostState==='other_device') fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
    if(job)await verifyExternalDelivery(job,value,signal,{allowTaskDone});
    if(captureBinding) captureBinding(value);
    // Only completion/recovery of an already started exact pass opts in. New
    // claims/launches still require accepted task authority and model policy.
    if(value.state!=='accepted' && !(value.state==='done' && allowTaskDone)) return false;
    // A completed native/business receipt may still be reconciled while new
    // launches are blocked. This never performs another native invocation.
    if(!requireModel) return true;
    if(value.execution?.state!=='ready') {
      blockedCompanies.add(scope.companyId);
      emit(value.execution?.state==='policy_blocked'?'ASSISTANT_COORDINATOR_MODEL_POLICY_BLOCKED':'ASSISTANT_COORDINATOR_MODEL_SELECTION_REQUIRED');
      return false;
    }
    const execution=assistantExecutionConfiguration(value.execution.configuration);
    if(captureExecution) captureExecution(execution);
    return true;
  };
  const syncTasks = async (source,signal) => {
    let after=null;
    for(let page=0;page<101;page++) {
      lease(); const result=await client.tasks(source.companyId,after,signal); lease();
      for(const value of result.bindings) apply(source,value);
      if(result.nextCursor===null) return;
      if(result.nextCursor===after) fail('ASSISTANT_COORDINATOR_INVALID_CURSOR');
      after=result.nextCursor;
    }
    fail('ASSISTANT_COORDINATOR_TASK_LIMIT');
  };
  const pollSource = async (source,signal) => {
    for(let page=0;page<10;page++) {
      lease(); const poll=inbox.claimPoll(source); if(!poll) break;
      let result;
      try { result=await client.poll(source.companyId,poll.cursor,signal); }
      catch(error) {
        inbox.abandonPoll(source,{token:poll.token,retryAfterMs:300_000}); throw error;
      }
      lease();
      for(const event of result.events) apply(source,{id:event.bindingId,taskId:event.taskId,state:event.taskState,revision:event.bindingRevision,
        ...(event.workMode===undefined?{}:{workMode:event.workMode})});
      inbox.commitPage(source,{...poll,nextCursor:result.nextCursor,hasMore:result.hasMore,
        events:result.events.map(({id,revision,taskId,wake,ownerQuestionId})=>({id,revision,taskId,wake,
          ...(ownerQuestionId === undefined ? {} : {ownerQuestionId})}))});
      if(!result.hasMore) break;
    }
    const ack=inbox.claimAcknowledgements(source); if(!ack) return;
    const events=ack.events.map(event=>{
      const authority=inbox.taskState(source,event.task_id)?.authority;
      if(!authority) fail('ASSISTANT_COORDINATOR_AUTHORITY_REQUIRED');
      return {id:event.event_id,revision:event.event_revision,bindingId:authority.bindingId,bindingRevision:authority.revision};
    });
    // A failed/ambiguous read-state acknowledgement is retried idempotently
    // under a later lease. It never resets the cursor or retries task execution.
    await client.acknowledge(source.companyId,events,signal); lease();
    inbox.completeAcknowledgements(source,ack.token);
  };
  const syncExternalSources=async(companyId,signal)=>{
    const rows=await client.sourceAccounts(companyId,signal);lease();
    // Local setup reservations are discoverable settings, never inbox sources.
    // Keep them out of SQLite entirely until the native owner activation. No
    // initial cursor, history scan, model wake or ACK can be created by login.
    const refs=rows.filter(row=>row.state!=='available').map(row=>({row,scope:externalSourceFor(identity,row)}));
    for(const old of inbox.listSources()){
      if(old.scope.companyId!==companyId || old.scope.provider==='trelio' || old.state==='revoked'
        || refs.some(({scope})=>sameSource(scope,old.scope)))continue;
      // Only this successful exact source inventory, never the company/task
      // inventory, can retire an absent external registration in this device DB.
      inbox.setSourceState(old.scope,{state:'revoked',expectedRevision:inbox.status(old.scope).revision});
    }
    for(const {row,scope} of refs){
      const existing=inbox.register(scope);
      if(existing.state==='revoked' && row.state!=='revoked')fail('ASSISTANT_COORDINATOR_SOURCE_REBIND_REQUIRED');
      if(existing.state!==row.state)inbox.setSourceState(scope,{state:row.state,expectedRevision:existing.revision});
      inbox.observeExternalSourceRevision(scope,row.revision);
    }
    for(const {row} of refs)if(row.state==='active')externalRegistrations.set(row.id,row);
  };
  // Telegram cloud deletions carry native message IDs but no peer. Provider
  // policy permits only an exact prior account reference, never guessing from
  // sender/title/another account or a channel's independent message numbering.
  // This is deletion metadata, not content-read/owner/sending/ACK evidence.
  const resolveCloudDeletions=(source,result)=>{
    const ids=result.unresolvedDeletionIds??[];
    if(!Array.isArray(ids)||ids.length>100||ids.some(id=>typeof id!=='string'||!/^[1-9]\d{0,18}$/u.test(id))
      ||new Set(ids).size!==ids.length)fail('ASSISTANT_COORDINATOR_SOURCE_REFERENCE_REQUIRED');
    if(!ids.length)return [];
    if(source.provider!=='telegram')fail('ASSISTANT_COORDINATOR_SOURCE_REFERENCE_REQUIRED');
    const known=inbox.findEventRefsBySuffix(source,ids.map(id=>`:${id}`));
    return ids.flatMap(messageId=>{
      const matches=known.filter(({id})=>{
        const match=/^message:(-?[1-9]\d{0,18}):([1-9]\d{0,18})$/u.exec(id);
        // Marked channel IDs are <= -10^12. Their local numbering must never
        // satisfy an unqualified cloud deletion, even with the same suffix.
        return match&&match[2]===messageId&&BigInt(match[1])>-1000000000000n;
      });
      // Ordinary group messages are deliberately absent from this journal.
      // Their deletion is not a source-history gap and must not stop future
      // mentions. Ambiguous known identities still refuse, never guess a peer.
      if(!matches.length)return [];
      if(matches.length!==1)fail('ASSISTANT_COORDINATOR_SOURCE_REFERENCE_REQUIRED');
      const id=matches[0].id;
      return [{id,revision:createHash('sha256').update(JSON.stringify(['telegram-cloud-delete/v1',source,
        id,result.nextCursor])).digest('hex')}];
    });
  };
  // Report an ACK observation independently of passive reading. The SAME
  // journal supplies only closed facts: no queue bit grants provider execution.
  // Report/CAS failures do not replay work or discard its original fence; a
  // later poll can reconcile a durably confirmed completion after a lost report.
  const observeAcknowledgementHealth=async(row,signal,observation=null)=>{
    if(!sourceHealth||!['telegram-mtproto','email-imap-smtp','max-web'].includes(row.skillId))return;
    try{
      const code=inbox.externalAcknowledgementHealth(externalSourceFor(identity,row));if(code===null)return;
      const snapshot=observation??await sourceHealth.read(row,signal);lease();
      if(snapshot?.sourceRevision!==row.revision||!Number.isSafeInteger(snapshot.revision)||snapshot.revision<0)
        fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
      await sourceHealth.report(row,{expectedRevision:snapshot.revision,sourceRevision:row.revision,
        clientRequestId:randomUUID(),code,phase:'acknowledgement'},signal);lease();
    }catch{emit('ASSISTANT_COORDINATOR_SOURCE_HEALTH_UNAVAILABLE');}
  };
  const pollExternalSource=async(row,signal,streamId=null)=>{
    const source=externalSourceFor(identity,row);
    // One page per source per coordinator tick: a large backlog cannot occupy
    // the worker indefinitely before another company or native task gets time.
    lease();const poll=streamId===null?inbox.claimPoll(source):inbox.claimStreamPoll(source,streamId);if(!poll)return;
    let observation=null;
    // Capture the native CAS BEFORE reading the provider. A later report uses
    // that exact snapshot once; report failures never replay a provider read or
    // overwrite its committed page/outcome. Nothing is inferred from prose.
    const report=async code=>{
      if(!observation||!code)return;
      try{await sourceHealth.report(row,{expectedRevision:observation.revision,sourceRevision:row.revision,
        clientRequestId:randomUUID(),code},signal);}
      catch{emit('ASSISTANT_COORDINATOR_SOURCE_HEALTH_UNAVAILABLE');}
    };
    try{
      const current=await client.sourceAccounts(row.companyId,signal);lease();
      if(!sameRegistration(row,current.find(value=>value.id===row.id)))fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
      if(sourceHealth)try{
        const snapshot=await sourceHealth.read(row,signal);lease();
        if(snapshot?.sourceRevision!==row.revision||!Number.isSafeInteger(snapshot.revision)||snapshot.revision<0)
          fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
        observation=snapshot;
      }catch{emit('ASSISTANT_COORDINATOR_SOURCE_HEALTH_UNAVAILABLE');}
      lease(); // Diagnostic failure cannot hide expiry of the original poll lease.
      // A native owner-selected MAX account is its root stream. Numeric child
      // IDs come only from complete signed native inventory, never a title,
      // username or model target. Existing exact-chat registrations stay exact.
      const max=row.skillId==='max-web',maxAccount=max&&row.maxChatUrl==null;
      if(max&&(maxAccount?streamId!==null&&!assistantMaxChatUrl(`https://web.max.ru/${streamId}`):!assistantMaxChatUrl(row.maxChatUrl)||streamId!==null))fail('ASSISTANT_COORDINATOR_SOURCE_STREAM_REQUIRED');
      if(streamId!==null && poll.cursor===null && typeof poll.initialCursor!=='string')fail('ASSISTANT_COORDINATOR_SOURCE_STREAM_REQUIRED');
      const email=row.skillId==='email-imap-smtp';
      if(email&&streamId!==null)fail('ASSISTANT_COORDINATOR_SOURCE_STREAM_REQUIRED');
      // Automatic checking starts at the provider's first forward checkpoint.
      // Unread is not an arrival boundary: never request an old-mail seed.
      // Existing forward cursors and retained history/ACK records stay intact.
      // Native linked ID is observed before AND after the signed metadata
      // read. A username, quoted author or saved inbox label supplies no owner
      // candidate. Only its structural binding UUID is persisted with refs.
      const ownerBefore=row.ownerTaskIntakeAllowed===true&&['telegram-mtproto','max-web'].includes(row.skillId)
        ?await client.ownerIdentities(signal):null;
      const result=await readSourceMonitor({companyId:row.companyId,projectId:row.projectId,skillId:row.skillId,sourceId:row.id,sourceRevision:row.revision,
        accountId:row.localAccountId,cursor:poll.cursor,
        ...(max?{...(maxAccount?streamId===null?{}:{chat:`https://web.max.ru/${streamId}`,...(poll.cursor===null?{initialAccountCursor:poll.initialCursor}:{})}:{chat:row.maxChatUrl})}:email?{}:streamId===null?{}:{chat:streamId,
          ...(poll.cursor===null?{initialAccountCursor:poll.initialCursor}:{})})},signal);lease();
      // A native Channel constructor supplies a positive channel ID, not an
      // untyped chat number. Apply Telethon's documented marked representation
      // only to this typed hint; never guess a peer from an incoming message.
      const channelHints=result.channelsToSync??[];
      if(!Array.isArray(channelHints) || channelHints.length>100 || new Set(channelHints).size!==channelHints.length
        || channelHints.some(value=>typeof value!=='string'||!/^[1-9]\d{0,18}$/u.test(value))
        || channelHints.length && (row.skillId!=='telegram-mtproto'||streamId!==null||typeof poll.cursor!=='string'))fail('ASSISTANT_COORDINATOR_SOURCE_STREAM_REQUIRED');
      const streams=channelHints.map(channelId=>{
        const marked=-1000000000000n-BigInt(channelId);
        if(marked<=-9223372036854775808n)fail('ASSISTANT_COORDINATOR_SOURCE_STREAM_REQUIRED');
        return {id:String(marked),revision:createHash('sha256').update(JSON.stringify(['telegram-channel-signal/v1',source,
          channelId,result.nextCursor])).digest('hex'),initialCursor:poll.cursor};
      });
      const maxHints=result.conversationsToSync??[];
      if(poll.cursor===null&&maxHints?.length)fail('ASSISTANT_COORDINATOR_SOURCE_STREAM_REQUIRED');
      if(!Array.isArray(maxHints)||maxHints.length>1000||new Set(maxHints).size!==maxHints.length
        ||maxHints.length&&(!maxAccount||streamId!==null)||maxHints.some(chatId=>!assistantMaxChatUrl(`https://web.max.ru/${chatId}`)))fail('ASSISTANT_COORDINATOR_SOURCE_STREAM_REQUIRED');
      if(maxAccount&&streamId===null){
        if(result.baselineOnly!==true||result.events?.length||typeof result.initialAccountCursor!=='string'
          ||result.initialAccountCursor.length>2048)fail('ASSISTANT_COORDINATOR_SOURCE_STREAM_REQUIRED');
        for(const chatId of maxHints)streams.push({id:chatId,revision:createHash('sha256').update(JSON.stringify([
          'max-conversation-signal/v1',source,chatId,result.nextCursor])).digest('hex'),initialCursor:result.initialAccountCursor});
      }else if(result.initialAccountCursor!==undefined)fail('ASSISTANT_COORDINATOR_SOURCE_STREAM_REQUIRED');
      if(result.initialUnreadCursor!==undefined)fail('ASSISTANT_COORDINATOR_SOURCE_STREAM_REQUIRED');
      if(streamId!==null && ((maxAccount?result.baselineOnly!==(poll.cursor===null&&result.events?.length===0):result.baselineOnly!==false) || (result.unresolvedDeletionIds??[]).length
        || (maxAccount?poll.cursor===null&&result.initialAccountBackfill!==true:row.skillId!=='telegram-mtproto'
          || poll.cursor===null && result.initialAccountBackfill!==true)))fail('ASSISTANT_COORDINATOR_SOURCE_STREAM_REQUIRED');
      const deletions=resolveCloudDeletions(source,result);
      if(!Array.isArray(result.events)||result.events.length+deletions.length>100)fail('ASSISTANT_COORDINATOR_SOURCE_REFERENCE_REQUIRED');
      if(typeof result.nextCursor==='string' && result.nextCursor.length>2048)fail('ASSISTANT_COORDINATOR_SOURCE_CURSOR_LIMIT');
      const after=await client.sourceAccounts(row.companyId,signal);lease();
      if(!sameRegistration(row,after.find(value=>value.id===row.id)))fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
      // Polling is not routing, owner-command authority or content handling.
      // Keep new refs unrouted and non-waking. No provider ACK is attempted;
      // body read, native mapping and committed processing remain required.
      const ownerAfter=ownerBefore?await client.ownerIdentities(signal):null;lease();
      if(ownerBefore&&ownerAfter.bindingRevision!==ownerBefore.bindingRevision)fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
      const owner=ownerAfter?.identities.find(item=>item.provider===externalProviders[row.skillId]);
      // The provider, which knows the authenticated native account, supplies
      // attention metadata. Never classify group text with a model merely to
      // decide whether to wake that model. Missing metadata must retain the
      // old cursor, rather than silently lose a direct request after upgrade.
      const incoming=result.events.filter(event=>row.skillId==='email-imap-smtp'||event.kind!=='delete'&&event.outgoing===false);
      if(row.skillId!=='email-imap-smtp'&&incoming.some(event=>!['direct','mention','reply','none'].includes(event.attention)))
        fail('ASSISTANT_SOURCE_ATTENTION_REQUIRED');
      // Ordinary group discussion remains in provider history, not in an
      // ever-growing unprocessed inbox. Scheduled task passes use their OWN
      // accepted conversation bookmarks; this scanner's cursor cannot consume
      // another task's context. Filtering never marks an original read/handled.
      const admitted=incoming.filter(event=>row.skillId==='email-imap-smtp'||event.attention!=='none');
      const page={...poll,nextCursor:result.nextCursor,hasMore:result.hasMore,
        events:[...admitted,...result.events.filter(event=>event.kind==='delete'||event.outgoing===true),...deletions]
          .map(({id,revision,conversationKey,kind,outgoing,forwarded,viaBot,senderNamespace,senderUserId,attention})=>({id,revision,taskId:null,wake:false,
          // Group read receipts cover a range containing intentionally skipped
          // discussion. A handled mention cannot grant ACK of that whole range.
          ...(row.skillId!=='email-imap-smtp'&&['mention','reply'].includes(attention)?{automaticAck:false}:{}),
          ...(owner&&senderNamespace===(row.skillId==='max-web'?'max_user_id':'telegram_user_id')&&senderUserId===owner.externalUserId&&kind==='new'&&outgoing===false&&forwarded===false&&(row.skillId==='max-web'||viaBot===false)&&conversationKey
            ?{ownerIdentityId:owner.bindingId}:{}),
          ...(conversationKey?{conversationKey,providerWake:row.skillId==='email-imap-smtp'||kind!=='delete' && outgoing===false}:{})}))};
      if(streamId===null)inbox.commitPage(source,{...page,streams});
      else inbox.commitStreamPage(source,{...page,streamId});
      // An unrelated successful account/page cannot hide an outstanding child
      // history/login failure. Only all committed stream generations being
      // caught up permits the existing native source health to recover.
      if(!inbox.hasPendingStreams(source))await report('ready');
      await observeAcknowledgementHealth(row,signal);
    }catch(error){
      // Read-only recovery retains both position and queued events. Neither
      // a provider gap nor changed owner configuration resets the source.
      if(streamId===null)inbox.abandonPoll(source,{token:poll.token,retryAfterMs:300_000});
      else inbox.abandonStreamPoll(source,{streamId,token:poll.token,generation:poll.generation,retryAfterMs:300_000});
      const code=error?.code;
      const reason=code==='ASSISTANT_COORDINATOR_SOURCE_CHANGED'?null:
        ['ACCOUNT_NOT_FOUND','ACCOUNT_NOT_BOUND','ASSISTANT_SOURCE_SETUP_REQUIRED','ASSISTANT_COORDINATOR_SOURCE_STREAM_REQUIRED',
          'ASSISTANT_SOURCE_HISTORY_CAPABILITY_REQUIRED','ASSISTANT_SOURCE_ATTENTION_REQUIRED'].includes(code)?'setup_required':
        /^(?:TELEGRAM|EMAIL|MAX)_MONITOR_(?:SCOPE_CHANGED|UIDVALIDITY_CHANGED)$/u.test(code??'')?'scope_changed':
        /^(?:TELEGRAM|EMAIL|MAX)_MONITOR_(?:GAP|REFERENCE_UNAVAILABLE)$/u.test(code??'')||['ASSISTANT_COORDINATOR_SOURCE_CURSOR_LIMIT','ASSISTANT_COORDINATOR_SOURCE_REFERENCE_REQUIRED','ASSISTANT_INBOX_REFERENCE_AMBIGUOUS'].includes(code)?'history_gap':'read_failed';
      await report(reason);await observeAcknowledgementHealth(row,signal);throw error;
    }
  };
  const canonicalSourceFor=companyId=>{
    const sources=inbox.listSources().filter(value=>value.state==='active'&&value.scope.provider==='trelio'
      &&value.scope.origin===identity.origin&&value.scope.assistantId===identity.assistantId&&value.scope.companyId===companyId);
    if(sources.length!==1)fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
    return sources[0].scope;
  };
  const routeExternalSource=async(row,signal,pending=inbox.pendingExternalRoutes(externalSourceFor(identity,row)))=>{
    if(!['telegram-mtproto','email-imap-smtp','max-web'].includes(row.skillId)||typeof client.sourceRoutes!=='function')return;
    const source=externalSourceFor(identity,row);
    if(!pending.length)return;
    await client.sourceRoutes({companyId:row.companyId,sourceId:row.id,sourceRevision:row.revision,
      conversationKeys:[...new Set(pending.map(event=>event.conversation_key))]},signal);lease();
    const canonicalSource=canonicalSourceFor(row.companyId);
    // Conversation bindings are historical correlation hints, never an
    // inbound task selector: the same person/chat can discuss several tasks.
    // Still require a successful native lookup before classification so an
    // authority/transport failure cannot masquerade as an empty inventory.
    const current=await client.sourceAccounts(row.companyId,signal);lease();
    if(!sameRegistration(row,current.find(value=>value.id===row.id)))fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
    inbox.routeExternalEvents(source,{canonicalSource,sourceRevision:row.revision,
      eventKeys:pending.map(event=>event.event_key),routes:[]});
    // Absence is known only after this successful fresh native route lookup.
    // Read-only errors never enqueue a competing classification/model turn.
    const preferredFor=event=>{
      const maxChat=row.skillId==='max-web'?/^message:(-?[1-9]\d{0,18}):/u.exec(event.event_id)?.[1]:null;
      return externalInventoryComplete?[...externalRegistrations.values()].filter(candidate=>candidate.state==='active'
        &&candidate.skillId===row.skillId&&candidate.localAccountId===row.localAccountId
        &&(row.skillId!=='max-web'||maxChat&&(candidate.maxChatUrl==null||candidate.maxChatUrl===`https://web.max.ru/${maxChat}`)))
        .sort((a,b)=>a.id.localeCompare(b.id))[0]:null;
    };
    // Company-scoped keys cannot dedup follow-ups across company registrations.
    // Choose ONE source for local intake cost only, from a complete successful
    // inventory. Native company selection still asks the owner and alone grants
    // the selected scope; this preference grants no body/task/source authority.
    if(typeof client.beginSourceIntake==='function')inbox.queueExistingTaskIntakes(source,{sourceRevision:row.revision,
      eventKeys:pending.filter(event=>preferredFor(event)?.id===row.id).map(event=>event.event_key)});
  };
  const verifyExternalDelivery=async(job,binding,signal,{allowTaskDone=false}={})=>{
    const external=job.events.filter(event=>JSON.parse(event.event_scope_json).provider!=='trelio');
    if(!external.length)return;
    if(typeof client.sourceRoutes!=='function')fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
    const saved=allowTaskDone&&binding.state==='done'&&passHost
      ?validateAssistantActivePass(await passHost.readActivePass(),identity):null;
    // Only the protected ORIGINAL pass may inspect retained route receipts
    // after terminal status. Native lookup independently checks its live
    // canonical Run; this never authorizes new body reads or provider actions.
    if(saved&&(saved.deliveryId!==job.deliveryId||saved.taskId!==job.taskId
      ||saved.companyId!==job.scope.companyId||saved.bindingId!==binding.id))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
    const rows=await client.sourceAccounts(job.scope.companyId,signal);lease();
    for(const sourceId of new Set(external.map(event=>JSON.parse(event.event_scope_json).bindingId))){
      const events=external.filter(event=>JSON.parse(event.event_scope_json).bindingId===sourceId),row=rows.find(value=>value.id===sourceId);
      if(!row||row.state!=='active'||!['telegram-mtproto','email-imap-smtp','max-web'].includes(row.skillId)
        ||events.some(event=>!sameSource(externalSourceFor(identity,row),JSON.parse(event.event_scope_json))
          ||event.route_source_revision!==row.revision||!event.conversation_key))fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
      const routes=await client.sourceRoutes({companyId:row.companyId,sourceId:row.id,sourceRevision:row.revision,
        routeIds:[...new Set(events.map(event=>event.route_id))],...(saved?{settlementPassId:saved.passId}:{})},signal);lease();
      if(events.some(event=>!routes.some(route=>route.id===event.route_id&&route.conversationKey===event.conversation_key
        &&route.taskId===job.taskId&&route.bindingId===binding.id&&route.bindingRevision===(saved?.bindingRevision??binding.revision))))
        fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
    }
  };
  const acknowledgeExternalSource=async(row,signal)=>{
    const source=externalSourceFor(identity,row);
    const current=await client.sourceAccounts(row.companyId,signal);lease();
    if(!sameRegistration(row,current.find(value=>value.id===row.id)))fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
    const ack=inbox.claimAcknowledgements(source);if(!ack)return;
    // Capture CAS before native work, independently of whether it can report.
    // Missing diagnostics cannot block or duplicate an admitted provider action.
    let observation=null;
    if(sourceHealth)try{
      const snapshot=await sourceHealth.read(row,signal);lease();
      if(snapshot?.sourceRevision!==row.revision||!Number.isSafeInteger(snapshot.revision)||snapshot.revision<0)
        fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
      observation=snapshot;
    }catch{emit('ASSISTANT_COORDINATOR_SOURCE_HEALTH_UNAVAILABLE');}
    try{
      const read=()=>inbox.externalAcknowledgementReferences(source,{token:ack.token,sourceRevision:row.revision,verifyOnly:ack.reconcileOnly});
      const references=read(),snapshot=JSON.stringify(references),groups=new Map();
      for(const ref of references){
        // Email ACK is exact-UID, never a whole thread/range write. Fresh
        // leases contain one UID; legacy unknown groups verify every UID.
        const key=source.provider==='email'?ref.eventKey:ref.conversationKey;
        if(!groups.has(key))groups.set(key,[]);groups.get(key).push(ref);
      }
      if(!ack.reconcileOnly&&groups.size!==1)fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
      const assertReferences=()=>{lease();if(JSON.stringify(read())!==snapshot)fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');};
      // A legacy uncertain token may span several conversations. All are
      // verified read-only; no one positive chat can complete the whole token.
      // Fresh tokens are already one conversation before their write fence.
      for(const selected of groups.values()){
        const result=await acknowledgeSource({source:row,references:selected,verifyOnly:ack.reconcileOnly,assertReferences,
          beforeInvoke:()=>{assertReferences();if(!ack.reconcileOnly)inbox.startExternalAcknowledgements(source,ack.token);}},signal);
        assertReferences();
        if(!result||typeof result.acknowledged!=='boolean'||typeof result.notAttempted!=='boolean')fail('ASSISTANT_COORDINATOR_SOURCE_CHANGED');
        if(!result.acknowledged){
          inbox.deferExternalAcknowledgements(source,{token:ack.token,retryAfterMs:300_000,
            notAttempted:!ack.reconcileOnly&&result.notAttempted});
          if(result.code)emit(errorCode(result));return;
        }
      }
      inbox.completeAcknowledgements(source,ack.token);
    }catch(error){
      // A failed/native-unknown write never clears the original attempt bit.
      // Expiry/pause may already have invalidated this lease; retain that exact
      // fence and let a future current source do read-only reconciliation.
      try{inbox.deferExternalAcknowledgements(source,{token:ack.token,retryAfterMs:300_000});}catch{}
      throw error;
    }finally{
      // Even failed/unknown writes have a durable diagnostic, while successful
      // polling has no authority to erase it. With no initial CAS, do not invent
      // revision zero or report from a stale pre-provider observation.
      if(observation)await observeAcknowledgementHealth(row,signal,observation);
    }
  };
  const reportSchedules = async signal => {
    for(const plan of schedule.list()) {
      if(inbox.status(plan.source).state!=='active') continue;
      const authority=inbox.taskState(plan.source,plan.taskId)?.authority;if(!authority) continue;
      const key=`${plan.companyId}:${plan.taskId}`, stamp=`${authority.revision}:${plan.reportSequence}`;
      if(reports.get(key)===stamp) continue;
      await client.reportSchedule({companyId:plan.companyId,taskId:plan.taskId,bindingId:authority.bindingId,bindingRevision:authority.revision,
        sequence:plan.reportSequence,threadId:plan.threadId,cadence:plan.cadence,timeZone:plan.timeZone,state:plan.state,
        nextRunAt:plan.nextRunAt,lastCycleAt:plan.lastCycleAt,lastCompletedAt:plan.lastCompletedAt},signal);
      lease();reports.set(key,stamp);
    }
  };
  const pollOnce = async signal => {
    if(closed || polling) return false; polling=true;
    signal=combinedSignal(signal);
    try {
      lease();
      if(nextDiscoveryAt<=now()) {
        const heartbeat=await client.heartbeat(signal);
        const companies=await client.companies(signal); lease();
        independentTaskPasses=heartbeat?.independentTaskPasses===true;
        const sources=companies.map(company=>sourceFor(identity,company));
        // Only a successful authoritative company inventory permits revocation
        // reconciliation. A timeout/denial is never interpreted as empty.
        for(const old of inbox.listSources()) {
          // This inventory is authoritative only for Trelio. It says nothing
          // about a separately registered mailbox or messenger stream. Never
          // revoke another provider because it is absent from a Trelio list.
          if(old.scope.provider!=='trelio' || old.state==='revoked' || sources.some(source=>sameSource(source,old.scope))) continue;
          inbox.setSourceState(old.scope,{state:'revoked',expectedRevision:inbox.status(old.scope).revision});
          for(const plan of schedule.list().filter(plan=>sameSource(plan.source,old.scope))) {
            if(plan.state!=='revoked') schedule.setState(scopeFor(old.scope,plan.taskId),{state:'revoked',expectedRevision:plan.revision});
          }
        }
        for(const source of sources) {
          const registered=inbox.register(source);
          if(registered.state==='revoked') fail('ASSISTANT_COORDINATOR_SOURCE_REBIND_REQUIRED');
          await syncTasks(source,signal);
        }
        if(readSourceMonitor){
          externalRegistrations.clear();externalInventoryComplete=false;let complete=true;
          for(const company of companies){
            try{await syncExternalSources(company.companyId,signal);}
            catch(error){complete=false;emit(errorCode(error));}
          }
          externalInventoryComplete=complete;
        }
        nextDiscoveryAt=now()+300_000;
      }
      // The native notification client and its ACK endpoint understand only
      // Trelio IDs. External sources need their own reviewed reader/ACK adapter;
      // a generic SQLite row cannot silently select the Trelio transport.
      for(const {scope,state} of inbox.listSources()) if(scope.provider==='trelio' && state==='active') {
        try { await pollSource(scope,signal); }
        catch(error) {
          // A provider/company failure must not stop independent companies.
          // Dispatch still does a fresh exact task authorization before start.
          if([401,403].includes(error.status)) throw error;
          emit(errorCode(error));
        }
      }
      // Oldest persisted due position wins across restarts; no in-memory
      // round-robin cursor can repeatedly starve later accounts after a crash.
      const externalDue=[...externalRegistrations.values()].flatMap(row=>{
        const source=externalSourceFor(identity,row),status=inbox.status(source);
        if(status.state!=='active')return [];
        return [...(status.nextPollAt<=now()?[{row,streamId:null,nextPollAt:status.nextPollAt}]:[]),
          ...inbox.dueStreamPolls(source).map(stream=>({row,...stream}))];
      }).sort((left,right)=>left.nextPollAt-right.nextPollAt||left.row.id.localeCompare(right.row.id)
        || (left.streamId??'').localeCompare(right.streamId??'')).slice(0,4);
      for(const {row,streamId} of externalDue){
        try{await pollExternalSource(row,signal,streamId);}
        catch(error){emit(errorCode(error));}
      }
      // Routing is its own native read. A failed lookup neither rolls back an
      // already committed provider page nor masquerades as an empty inventory.
      const routingDue=[...externalRegistrations.values()].flatMap(row=>{
        if(!['telegram-mtproto','email-imap-smtp','max-web'].includes(row.skillId)||inbox.status(externalSourceFor(identity,row)).state!=='active')return [];
        const pending=inbox.pendingExternalRoutes(externalSourceFor(identity,row));return pending.length?[{row,pending}]:[];
      }).sort((a,b)=>a.pending[0].route_checked_at-b.pending[0].route_checked_at||a.row.id.localeCompare(b.row.id)).slice(0,4);
      for(const {row,pending} of routingDue){
        try{await routeExternalSource(row,signal,pending);}catch(error){
          try{inbox.deferExternalRouting(externalSourceFor(identity,row),{sourceRevision:row.revision,eventKeys:pending.map(value=>value.event_key)});}
          catch{/* A changed/paused source cannot receive this old local backoff. */}
          emit(errorCode(error));
        }
      }
      // Upgrade/restart reconciliation reads the native exact-body witness,
      // never a local reply/created flag. It does not re-read provider content,
      // replay a reply or claim business processing. Fresh deliveries record
      // the same witness at their complete model-materialization boundary.
      if(acknowledgeSource&&typeof client.readSourceIntake==='function')for(const row of externalRegistrations.values()){
        const source=externalSourceFor(identity,row);
        if(inbox.status(source).state!=='active')continue;
        for(const intake of inbox.modelReadReconciliationCandidates(source))try{
          const live=await client.readSourceIntake(intakeLocator(intake),signal);lease();
          if(live.id!==intake.id||live.sourceId!==row.id||live.sourceRevision!==intake.source_revision
            ||live.eventId!==intake.original_event_id||live.threadId!==intake.thread_id||live.readConfirmed!==true
            ||intake.kind==='route_existing'&&(live.kind!=='route_existing'||JSON.stringify(live.eventIds)!==JSON.stringify(intake.eventIds)))continue;
          inbox.confirmIntakeModelRead(intake.id);
        }catch(error){emit(errorCode(error));}
      }
      const acknowledgementDue=acknowledgeSource?[...externalRegistrations.values()].flatMap(row=>{
        if(!['telegram-mtproto','email-imap-smtp','max-web'].includes(row.skillId))return [];
        const ordinal=inbox.externalAcknowledgementDue(externalSourceFor(identity,row));return ordinal===null?[]:[{row,ordinal}];
      }).sort((a,b)=>a.ordinal-b.ordinal).slice(0,4):[];
      for(const {row} of acknowledgementDue){
        try{await acknowledgeExternalSource(row,signal);}catch(error){emit(errorCode(error));}
      }
      await reportSchedules(signal);
      return true;
    } catch(error) { throw safeError(error); } finally { polling=false; }
  };
  const registerChat = (job,threadId) => {
    const existing=findSchedule(job.scope,job.taskId);
    if(existing) {
      if(existing.threadId!==threadId) fail('ASSISTANT_COORDINATOR_THREAD_CONFLICT');
      return existing;
    }
    const plan=schedule.register({scope:scopeFor(job.scope,job.taskId),source:job.scope,threadId,cadence:'every_30_minutes',timeZone});
    // A mention-only discussion has a permanent chat but no periodic work.
    // Pause just the timer immediately, before any native schedule report.
    // The accepted inbox binding and its first queued mention remain runnable.
    return taskWorkModes.get(modeKey(job.scope,job.taskId))==='discussion'
      ?schedule.setState(scopeFor(job.scope,job.taskId),{state:'paused',expectedRevision:plan.revision}):plan;
  };
  const completionScope = async (job,threadId) => {
    if(typeof client.readBusinessOutcome!=='function' || !passHost) fail('ASSISTANT_COORDINATOR_SETUP_REQUIRED');
    const pass=validateAssistantActivePass(await passHost.readActivePass(),identity);
    if(pass.companyId!==job.scope.companyId || pass.taskId!==job.taskId || pass.deliveryId!==job.deliveryId
      || pass.threadId!==threadId) fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
    const expected={assistantId:identity.assistantId,deviceId:identity.deviceId,companyId:job.scope.companyId,
      taskId:job.taskId,bindingId:pass.bindingId,bindingRevision:pass.bindingRevision,deliveryId:job.deliveryId,threadId};
    return {pass,expected};
  };
  const observeTaskOutcome = async (job,threadId,signal) => {
    const {expected}=await completionScope(job,threadId);
    // A native turn can end while waiting for a reply, on a tool denial, or
    // before any Workspace save. Only a trusted live backend outcome for this
    // exact pass can acknowledge its source events. This adapter is supplied
    // by the host, never a model-authored "success" boolean or file content.
    let outcome;
    try { outcome=validateAssistantPassOutcome(await client.readBusinessOutcome(expected,signal),expected); }
    catch { fail('ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED'); }
    lease();
    return outcome;
  };
  const completedReceipt = async (job,threadId,nativeReceipt,signal,expectedReceiptId) => {
    if(job.kind==='provision') return {receipt:nativeReceipt,outcome:null};
    const outcome=await observeTaskOutcome(job,threadId,signal);
    const nativeParts=typeof nativeReceipt==='string'?nativeReceipt.split(':'):[];
    const nativeWitnessMatches=nativeParts.length===3&&nativeParts[1]===threadId
      &&(nativeParts[0]==='codex'&&uuid.test(nativeParts[2])
        ||nativeParts[0]==='codex-writer-released'&&nativeParts[2]===job.deliveryId);
    if(outcome.state!=='confirmed'||expectedReceiptId!==undefined&&outcome.receiptId!==expectedReceiptId
      ||!nativeWitnessMatches) {
      fail('ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED');
    }
    return {receipt:`assistant:${outcome.receiptId}:${nativeReceipt}`,outcome};
  };
  const observeReleasedTaskOutcome = async (job,threadId,signal) => {
    if(typeof native.readWriterReleased!=='function')return null;
    let outcome;
    try{outcome=await observeTaskOutcome(job,threadId,signal);}
    catch(error){
      // An unavailable outcome leaves the existing pending recovery path in
      // charge. Only a positive matching receipt can enter writer settlement.
      if(error?.code!=='ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED')throw error;
      return null;
    }
    if(outcome.state!=='confirmed')return null;
    // The backend closed this exact pass and revoked its signing sessions.
    // The exclusive probe also proves that its native writer has released
    // the thread. Persist the original delivery, without inventing a turn ID.
    const cwd=await workspaceForTask(scopeFor(job.scope,job.taskId));
    signal.throwIfAborted();
    if(await native.readWriterReleased(threadId,cwd,{signal})!==true)
      fail('ASSISTANT_COORDINATOR_DELIVERY_REVIEW_REQUIRED');
    lease();signal.throwIfAborted();
    return {receiptId:outcome.receiptId,receipt:`codex-writer-released:${threadId}:${job.deliveryId}`};
  };
  const observeLegacyCommittedTaskOutcome = async (job,threadId,marker,turn,signal) => {
    if(typeof native.readWriterReleased==='function'||turn.state!=='uncertain'||!uuid.test(turn.turnId??''))return null;
    const {pass,expected}=await completionScope(job,threadId);
    // Older adapters can positively identify only the exact successful call.
    // That receipt remains a candidate until confirmed by the backend.
    const observed=await native.readDelivery(threadId,marker,{signal,committedTaskOutcome:{
      turnId:turn.turnId,taskPass:{companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId},expected}});
    lease();
    return observed.state==='committed_task_outcome'&&observed.turnId===turn.turnId&&uuid.test(observed.receiptId??'')
      &&observed.receipt===`codex:${threadId}:${turn.turnId}`
      ?observed:null;
  };
  const businessConfirmed = async () => {
    // Same fixed journal reader counts ALL uncertainty still holding the device,
    // including removed companies and taskless intakes. Health must not claim
    // recovery just because this task, company or fresh inventory is empty.
    // This runs after durable completion, outside its transaction; diagnostic
    // I/O failure never changes a business receipt or authorizes a second turn.
    if(!onBusinessConfirmed)return;
    try {
      const summary=readAssistantInboxDispatchSummary({database,identity,companies:[]});
      if(summary.uncertainDeliveries===0)await onBusinessConfirmed();
    } catch { /* Keep the independent server incident until a later real completion. */ }
  };
  const commitCompletion = async (job,threadId,nativeReceipt,signal,expectedReceiptId,expectedPass) => {
    const result=await completedReceipt(job,threadId,nativeReceipt,signal,expectedReceiptId);
    let binding;
    if(!await authorize({scope:job.scope,taskId:job.taskId},signal,{requireModel:false,
      allowTaskDone:job.kind!=='provision',captureBinding:value=>{binding=value;}})) fail('ASSISTANT_COORDINATOR_TASK_STOPPED');
    if(expectedPass){
      // Restore may have rolled SQLite behind a separately persisted closed
      // pass. Recheck the exact protected identity after all network reads.
      if(!isDeepStrictEqual(await passHost.readActivePass(),expectedPass))fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
      lease();signal.throwIfAborted();
    }
    // Schedule decision and event processing share the same SQLite commit.
    // Only afterwards may the protected pass journal/key be released. If that
    // release fails, the next reconcile reads this completed row and receipt.
    inbox.completeDelivery(job.deliveryId,result.receipt,result.outcome?{
      continuation:result.outcome.continuation,bindingState:binding.state,
      ...(result.outcome.processedSourceReferences?{processedSourceReferences:result.outcome.processedSourceReferences}:{})}:null);
    if(result.outcome) {await passHost.releasePass(result.outcome);await businessConfirmed();}
  };
  const intakeSource=async(row,signal)=>{
    const selected=(await client.sourceAccounts(row.scope.companyId,signal)).find(source=>source.id===row.scope.bindingId);lease();
    if(!selected||selected.state!=='active'||row.kind!=='route_existing'&&selected.ownerTaskIntakeAllowed!==true||selected.revision!==row.source_revision
      ||!sameSource(externalSourceFor(identity,selected),row.scope))fail('ASSISTANT_INTAKE_CHANGED');
    return selected;
  };
  const intakeLocator=row=>({companyId:row.scope.companyId,sourceId:row.scope.bindingId,intakeId:row.id});
  const intakePassFor=row=>validateAssistantActivePass({schemaVersion:1,kind:'source_intake',
    assistantId:identity.assistantId,deviceId:identity.deviceId,companyId:row.scope.companyId,
    sourceId:row.scope.bindingId,sourceRevision:row.source_revision,passId:row.id,deliveryId:row.delivery_id,
    eventId:row.original_event_id,threadId:row.thread_id,
    ...(row.kind==='route_existing'?{intakeKind:'route_existing',eventIds:row.eventIds}:{})},identity);

  const reconcileIntakeReply=async(row,outcome,signal,terminal=null)=>{
    if(outcome.state!=='reply_pending')return outcome;
    if(row.reply_receipt_id===null&&row.reply_message_id===null){
      // A native intent is committed before provider preflight. Distinguish
      // the durable ABSENCE of its final spawn fence from an unknown send.
      // Require the exact stopped original marker and expired native lease;
      // absence of a Telegram answer or model completion alone grants nothing.
      const pass=await passHost.readActivePass();lease();
      if(row.kind!=='owner_command'||!['started','uncertain'].includes(row.state)||row.native_started!==1
        ||!['completed','failed'].includes(terminal?.state)||!uuid.test(terminal?.turnId??'')
        ||outcome.id!==row.id||outcome.sourceId!==row.scope.bindingId||outcome.sourceRevision!==row.source_revision
        ||outcome.eventId!==row.original_event_id||outcome.threadId!==row.thread_id||outcome.taskId!==null
        ||outcome.ownerPrivateRead!==true||outcome.readConfirmed!==true||!uuid.test(outcome.receiptId??'')
        ||!Number.isFinite(Date.parse(outcome.leaseExpiresAt))||Date.parse(outcome.leaseExpiresAt)>now()
        ||pass?.kind!=='source_intake'||pass.intakeKind==='route_existing'||pass.assistantId!==identity.assistantId||pass.deviceId!==identity.deviceId
        ||pass.passId!==row.id||pass.deliveryId!==row.delivery_id||pass.sourceId!==row.scope.bindingId
        ||pass.sourceRevision!==row.source_revision||pass.eventId!==row.original_event_id
        ||pass.threadId!==row.thread_id||pass.companyId!==row.scope.companyId
        ||row.reply_abandon_receipt_id!==null||typeof client.abandonUnattemptedOwnerReply!=='function')
        fail('ASSISTANT_OWNER_REPLY_UNCERTAIN');
      // One SQLite transaction freezes STARTED -> UNCERTAIN and writes this
      // technical attempt before HTTP. A racing old beforeInvoke either saved
      // its send fence first (and this fails), or can no longer start a send.
      // Lost HTTP results permit only exact native read-back on later ticks.
      inbox.startOwnerReplyAbandonment(row.id,outcome.receiptId);
      const closed=await client.abandonUnattemptedOwnerReply({intakePass:intakeLocator(row),receiptId:outcome.receiptId},signal);
      lease();return closed;
    }
    if(outcome.receiptId!==row.reply_receipt_id)fail('ASSISTANT_OWNER_REPLY_UNCERTAIN');
    if(row.reply_message_id===null&&verifyOwnerReply&&typeof native.readOwnerReply==='function'){
      // Reconcile only after the exact original model turn is terminal. The
      // historical text is a private equality target, not a second command;
      // each candidate is an existing signed monitor ref. This path has no
      // send callback, start fence, model invocation, ACK or absence-as-retry.
      const replyText=await native.readOwnerReply(row.thread_id,row.delivery_id,intakeLocator(row),{signal});lease();
      if(replyText){for(const candidateMessageId of inbox.ownerReplyCandidates(row.id)){
        const positive=await verifyOwnerReply({row,outcome,replyText,candidateMessageId},signal);lease();
        if(positive){inbox.confirmOwnerReply(row.id,positive);row=inbox.ownerIntake(row.id);break;}
      }}
    }
    if(row.reply_message_id===null)fail('ASSISTANT_OWNER_REPLY_UNCERTAIN');
    const confirmed=await client.confirmOwnerReply({intakePass:intakeLocator(row),receiptId:row.reply_receipt_id},signal);
    lease();return confirmed;
  };
  const settleIntake=async(row,outcome,signal,terminal=null)=>{
    if(outcome.id!==row.id||outcome.eventId!==row.original_event_id||outcome.threadId!==row.thread_id||!uuid.test(outcome.receiptId??'')
      ||row.kind==='route_existing'&&(outcome.kind!=='route_existing'||JSON.stringify(outcome.eventIds)!==JSON.stringify(row.eventIds)))
      fail('ASSISTANT_INTAKE_CHANGED');
    if(['pending','ready','started','uncertain','waiting_owner'].includes(row.state))inbox.finishOwnerIntake(row.id,outcome);
    row=inbox.ownerIntake(row.id);
    const activePass=await passHost.readActivePass();
    if(activePass){
      if(activePass.kind!=='source_intake'||activePass.passId!==row.id)fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
      await passHost.releasePass(outcome);
    }
    if(outcome.state==='replied'){
      // This is real positive business work, not metadata/login success.
      // Reuse the SAME all-device uncertainty check before clearing dispatch
      // health; another retained task/intake still prevents false recovery.
      await businessConfirmed();return;
    }
    const confirmRecoveredTriage=async()=>{
      if(row.kind!=='route_existing'||outcome.readConfirmed!==true||!inbox.triageProvision(row.id)?.attachStarted)return;
      const evidence=terminal??await native.readDelivery(row.thread_id,row.delivery_id,{signal});lease();
      if(evidence.state==='completed'&&uuid.test(evidence.turnId??'')&&inbox.ownerIntake(row.id).settled===1)
        await businessConfirmed();
    };
    if(outcome.state==='ignored'){await confirmRecoveredTriage();return;}
    if(['waiting_owner','cancelled','reply_abandoned'].includes(outcome.state))return;
    if(outcome.state==='redirected'){
      const target=outcome.redirect;
      if(!target||target.sourceId===row.scope.bindingId)fail('ASSISTANT_INTAKE_CHANGED');
      const current=(await client.sourceAccounts(target.companyId,signal)).find(source=>source.id===target.sourceId);lease();
      if(!current||current.state!=='active'||current.revision!==target.sourceRevision||row.kind!=='route_existing'&&current.ownerTaskIntakeAllowed!==true
        ||current.localAccountId!==row.scope.accountId||externalProviders[current.skillId]!==row.scope.provider)fail('ASSISTANT_INTAKE_CHANGED');
      const scope=externalSourceFor(identity,current);inbox.register(scope);inbox.observeExternalSourceRevision(scope,current.revision);
      inbox.redirectOwnerIntake(row.id,{scope,sourceRevision:current.revision,receiptId:outcome.receiptId});
      inbox.settleOwnerIntake(row.id);return;
    }
    const selected=outcome.routes??(outcome.route?[{...outcome.route,taskId:outcome.taskId}]:[]);
    if(!['created','routed'].includes(outcome.state)||!selected.length||selected.length>100)fail('ASSISTANT_INTAKE_CHANGED');
    const companies=await client.companies(signal),company=companies.find(value=>value.companyId===row.scope.companyId);lease();
    if(!company)fail('ASSISTANT_INTAKE_CHANGED');
    const canonical=sourceFor(identity,company);inbox.register(canonical);
    // Validate and project EVERY target before routing ANY original. A partly
    // provisioned batch survives restart under its original immutable receipt;
    // it is never reclassified or delivered wholesale to the first task.
    let ready=true;
    for(const route of selected){
      const binding=await client.task(row.scope.companyId,route.taskId,signal);lease();apply(canonical,binding);
      if(binding.state!=='accepted'||binding.id!==route.bindingId||binding.revision!==route.bindingRevision)
        fail('ASSISTANT_INTAKE_CHANGED');
      if(!findSchedule(canonical,route.taskId))ready=false;
    }
    if(!ready)return;
    const routes=await client.sourceRoutes({companyId:row.scope.companyId,sourceId:row.scope.bindingId,
      sourceRevision:row.source_revision,routeIds:selected.map(route=>route.id)},signal);lease();
    if(routes.length!==selected.length||selected.some(expected=>!routes.some(route=>route.id===expected.id&&route.taskId===expected.taskId
      &&JSON.stringify(route.eventIds??[])===JSON.stringify(expected.eventIds??[]))))fail('ASSISTANT_INTAKE_CHANGED');
    inbox.routeExternalEvents(row.scope,{canonicalSource:canonical,sourceRevision:row.source_revision,
      eventKeys:row.kind==='route_existing'?row.originals.map(event=>event.event_key):[row.event_key],routes,intakeId:row.id});
    inbox.settleOwnerIntake(row.id);
    await confirmRecoveredTriage();
  };
  const deferredIntake=row=>Object.freeze({state:'deferred',kind:'source_intake',intakeId:row.id});
  const blockedIntake=()=>{emit('ASSISTANT_INTAKE_REVIEW_REQUIRED');return {state:'blocked',kind:'source_intake'};};
  const ownerCapacityCancellationAttempted=row=>{
    const episode=row.model_capacity_json?JSON.parse(row.model_capacity_json):null;
    return episode?.markerId===row.delivery_id&&episode.waiting===false;
  };
  // The server settles business state. The exclusive native writer and exact
  // interrupted marker independently establish that it is safe to free the
  // device. Reuse the ordinary journal for the original outcome in both cases.
  const stoppedIntakeWriter=async(row,saved,outcome,turn,signal)=>{
    if(!['created','routed','waiting_owner','ignored','redirected','cancelled'].includes(outcome.state)
      ||turn.state!=='uncertain'||!uuid.test(turn.turnId??'')||!saved||typeof native.withWriter!=='function'
      ||row.native_started!==1||!isDeepStrictEqual(saved,intakePassFor(row))
      ||row.scope.assistantId!==identity.assistantId||row.scope.origin!==identity.origin
      ||row.reply_receipt_id!==null||row.reply_message_id!==null||row.reply_abandon_receipt_id!==null
      ||row.prepared_reply_json!==null||row.readonly_recovery_json!==null||row.answered_recovery_json!==null
      ||row.model_capacity_json!==null||!uuid.test(outcome.receiptId??'')||outcome.companyId!==saved.companyId
      ||outcome.id!==saved.passId||outcome.sourceId!==saved.sourceId||outcome.sourceRevision!==saved.sourceRevision
      ||outcome.threadId!==saved.threadId||outcome.eventId!==saved.eventId
      ||(outcome.kind==='route_existing')!==(row.kind==='route_existing')
      ||!isDeepStrictEqual(outcome.kind==='route_existing'?outcome.eventIds:[outcome.eventId],row.eventIds))return false;
    // A stopped or rebound source can retire its old device slot against the
    // cancelled receipt. Other results still require its original live scope.
    if(outcome.state!=='cancelled'&&(row.source_state!=='active'||row.configuration_revision!==row.source_revision))return false;
    if(outcome.state==='routed'&&row.kind==='owner_command'&&(outcome.readConfirmed!==true
      ||!uuid.test(outcome.taskId??'')||!isDeepStrictEqual(outcome.route?.eventIds,row.eventIds)
      ||outcome.route.conversationKey!==row.conversation_key||outcome.route.sourceId!==saved.sourceId
      ||outcome.route.sourceRevision!==saved.sourceRevision))return false;
    // A local terminal row can outlive the slot after a crash. It is safe to
    // finish that release only for the very same domain receipt and route.
    if(['complete','waiting_owner'].includes(row.state)){
      if(row.outcome_state!==outcome.state||row.outcome_receipt!==outcome.receiptId)return false;
      if(outcome.state==='routed'){
        // finishOwnerIntake indexes a single target, including legacy owner
        // receipts. A partitioned receipt keeps both index columns empty.
        const routes=outcome.routes??(outcome.route?[{...outcome.route,taskId:outcome.taskId}]:[]);
        if(!routes.length)return false;
        const single=routes.length===1?routes[0]:null;
        if(row.outcome_route_id!==(single?.id??null)||row.outcome_task_id!==(single?.taskId??null))return false;
      }
    }
    const cwd=await workspaceForIntake({companyId:saved.companyId,sourceId:saved.sourceId});
    const unchanged=async checkSignal=>{
      const current=await passHost.readActivePass();
      lease();checkSignal.throwIfAborted();
      return isDeepStrictEqual(saved,current)&&isDeepStrictEqual(row,inbox.ownerIntake(row.id));
    };
    try{
      const verified=await native.withWriter(saved.threadId,cwd,async writerSignal=>{
        // This callback runs under the actual exclusive Codex writer, with
        // an empty queue and no model or plugins. The native closed receipt
        // is reread with this device's grant, under the writer's deadline.
        const current=await client.readSourceIntake(intakeLocator(row),writerSignal);
        return isDeepStrictEqual(current,outcome)&&await unchanged(writerSignal);
      },{signal,interruptedDelivery:{deliveryId:saved.deliveryId,turnId:turn.turnId}});
      // The writer primitive returns only after its owned process closes.
      // Recheck the local evidence before the caller commits synchronously.
      return verified===true&&await unchanged(signal);
    }catch(error){
      if(['ASSISTANT_CODEX_THREAD_BUSY','ASSISTANT_CODEX_DELIVERY_UNCERTAIN'].includes(error?.code))return false;
      throw error;
    }
  };
  const nativeIntakeStopped=async(row,signal,saved,outcome)=>{
    // Native domain cancellation revokes mutation authority, but cannot prove
    // that an orphaned Codex invocation stopped after a host crash. Only this
    // exact original turn marker permits releasing the global pass and
    // starting unrelated native work, including after an owned adapter abort.
    const result=await native.readDelivery(row.thread_id,row.delivery_id,{signal});lease();
    return ['completed','failed'].includes(result.state)||await stoppedIntakeWriter(row,saved,outcome,result,signal);
  };
  const recoverUnreadCancelledIntake=async signal=>{
    if(typeof native.readPrerequisites!=='function')return;
    if(await native.ready(identity,signal)!==true)return;lease();
    // The native cancellation lock has already excluded late domain writes.
    // This narrowly repairs a terminal PRE-BODY failure, not uncertain sends,
    // classified/declined work, owner questions or general triage. The original
    // row/marker/cancelled receipt remain immutable; a fresh native intake gets
    // the SAME original event and fresh owner/source/model admission.
    for(const row of inbox.unreadCancelledIntakes()){
      let inspectCancelledRead=false;
      try{
        await intakeSource(row,signal);
        const outcome=await client.readSourceIntake(intakeLocator(row),signal);lease();
        if(outcome.id!==row.id||outcome.sourceId!==row.scope.bindingId||outcome.sourceRevision!==row.source_revision
          ||outcome.eventId!==row.original_event_id||outcome.threadId!==row.thread_id||outcome.state!=='cancelled'
          ||outcome.receiptId!==row.outcome_receipt||outcome.taskId!==null)continue;
        // These two profiles share a structural candidate row but have
        // disjoint native body certificates. Do not let the unread profile's
        // backoff starve a due, newly supported read-confirmed file failure.
        // This observation grants no retry: the next profile rereads native
        // scope/receipt/capability and certifies the entire terminal itself.
        if(outcome.readConfirmed===true&&outcome.ownerPrivateRead===true
          &&(outcome.readOnlyCancelledContextRecoveryProtocolVersion===1||outcome.readOnlyCancelledSourceRecoveryProtocolVersion===1)&&row.scope.provider==='telegram'
          &&row.retry_of_id===null&&row.retry_ordinal===0&&row.model_capacity_json===null
          &&row.reply_abandon_receipt_id===null&&typeof row.intake_prerequisite==='string'){
          inspectCancelledRead=true;continue;
        }
        if(outcome.readConfirmed!==false)continue;
        const terminal=await native.readDelivery(row.thread_id,row.delivery_id,{signal});lease();
        if(!['completed','failed'].includes(terminal.state)||!uuid.test(terminal.turnId??''))continue;
        const capacity=row.model_capacity_json?JSON.parse(row.model_capacity_json):null;
        // A cancelled capacity attempt has its own durable paced episode. It
        // does not borrow changed-hook authority or replay its turn. The existing
        // total owner-chain bound remains unchanged.
        // Reread the exact native terminal after cancellation and before cloning.
        const retryCapacity=capacity?.markerId===row.delivery_id&&capacity.turnId===terminal.turnId
          &&capacity.waiting===false&&terminal.state==='failed'&&terminal.failure==='model_capacity';
        if(capacity?.markerId===row.delivery_id&&!retryCapacity)continue;
        if(retryCapacity&&capacity.nextAt>now())continue;
        const cwd=await workspaceForIntake({companyId:row.scope.companyId,sourceId:row.scope.bindingId});
        const prerequisite=await native.readPrerequisites(cwd,{signal});lease();
        if(!/^[0-9a-f]{64}$/u.test(prerequisite?.fingerprint??''))continue;
        if(!retryCapacity){
          // Compare to the trusted prerequisites observed for this actual
          // attempt, including the root. A different build is relevant only
          // after the exact terminal history proves a hook preflight refusal.
          // A provider/read failure or an unknown tool result grants no replay.
          if(!/^[0-9a-f]{64}$/u.test(row.intake_prerequisite??'')
            ||[row.intake_prerequisite,row.retry_prerequisite].includes(prerequisite.fingerprint))continue;
          const witness=await native.readDelivery(row.thread_id,row.delivery_id,{
            signal,unreadOwnerPreflight:intakeLocator(row)});lease();
          if(witness.state!=='unread_owner_hook_refused'||witness.turnId!==terminal.turnId)continue;
        }
        await intakeSource(row,signal);
        inbox.retryUnreadOwnerIntake(row.id,{receiptId:outcome.receiptId,terminalTurnId:terminal.turnId,
          prerequisiteKey:prerequisite.fingerprint,...(retryCapacity?{capacity:true}:{})});
        return;
      }catch{
        // No mutation/provider is retried by a failed observation. Back off
        // this exact closed row so another company's work remains eligible.
      }finally{if(!inspectCancelledRead)inbox.deferOwnerIntake(row.id);}
    }
  };
  const recoverySuccessors=async(row,signal,{dispatch=false,excludeIntakeId=null}={})=>{
    const successors=inbox.readonlyRecoverySuccessors(row.id,excludeIntakeId),settledCreationSuccessors=[],settledReplySuccessors=[];
    if(successors.length>8)fail('ASSISTANT_INTAKE_CHANGED');
    for(const successor of successors){
      // A later independent original never proves the old question ran.
      // The dispatch-only profile may also skip a separately settled
      // positive reply, but only with its OWN durable provider observation
      // and fresh native receipt. Unknown sends and recovery rows refuse.
      // `created` historically leaves local outcome_task_id null; require
      // the real task UUID from its fresh immutable native receipt instead.
      const reply=dispatch&&successor.outcome_state==='replied';
      if(successor.kind!=='owner_command'||successor.state!=='complete'||successor.settled!==1
        ||!reply&&successor.outcome_state!=='created'||successor.native_started!==1
        ||successor.source_key!==row.source_key||successor.source_revision!==row.source_revision
        ||successor.account_key!==row.account_key||successor.owner_identity_id!==row.owner_identity_id
        ||successor.conversation_key!==row.conversation_key||successor.thread_id!==row.thread_id
        ||successor.original_event_id===row.original_event_id||successor.reply_abandon_receipt_id!==null
        ||(reply?successor.reply_receipt_id!==successor.outcome_receipt||successor.outcome_task_id!==null
          ||!Number.isSafeInteger(successor.reply_message_id)||successor.reply_message_id<1||successor.reply_message_id>2147483647
          ||!assistantOwnerReplyCapacityOpen(successor):successor.reply_receipt_id!==null||successor.reply_message_id!==null)
        ||successor.readonly_recovery_json!==null||!uuid.test(successor.outcome_receipt??''))fail('ASSISTANT_INTAKE_CHANGED');
      const created=await client.readSourceIntake(intakeLocator(successor),signal);lease();
      if(created.id!==successor.id||created.companyId!==row.scope.companyId||created.sourceId!==row.scope.bindingId
        ||created.sourceRevision!==row.source_revision||created.eventId!==successor.original_event_id
        ||created.threadId!==row.thread_id||created.state!==(reply?'replied':'created')||created.receiptId!==successor.outcome_receipt
        ||created.ownerPrivateRead!==true||created.readConfirmed!==true||(reply?created.taskId!==null:!uuid.test(created.taskId??''))
        ||successor.outcome_task_id!==null&&successor.outcome_task_id!==created.taskId)fail('ASSISTANT_INTAKE_CHANGED');
      (reply?settledReplySuccessors:settledCreationSuccessors).push({...intakeLocator(successor),sourceRevision:created.sourceRevision,
        eventId:created.eventId,threadId:created.threadId,deliveryId:successor.delivery_id,taskId:created.taskId,receiptId:created.receiptId});
    }
    return {settledCreationSuccessors,settledReplySuccessors};
  };
  const recoverReadonlyOwnerIntake=async signal=>{
    if(typeof native.readPrerequisites!=='function'||await native.ready(identity,signal)!==true)return;lease();
    for(const {row,generation=false,dispatch=false,cancelledContextRead=false} of [
      ...[...inbox.readonlyFailedIntakes(),...inbox.technicalReplyIntakes(),...inbox.cancelledReadonlyIntakes()].map(row=>({row})),
      ...(inbox.cancelledContextReadIntakes?.()??[]).map(row=>({row,cancelledContextRead:true})),
      ...(inbox.generationReplyIntakes?.()??[]).map(row=>({row,generation:true})),
      ...(inbox.dispatchReplyIntakes?.()??[]).map(row=>({row,dispatch:true}))]){
      try{
        await intakeSource(row,signal);
        const outcome=await client.readSourceIntake(intakeLocator(row),signal);lease();
        const correction=row.outcome_state==='replied';
        const continuation=row.outcome_state==='cancelled';
        if(outcome.readOnlyRecoveryProtocolVersion!==1||correction&&outcome.readOnlyReplyCorrectionProtocolVersion!==1
          ||continuation&&outcome.readOnlyContinuationProtocolVersion!==1
          ||cancelledContextRead&&outcome.readOnlyCancelledContextRecoveryProtocolVersion!==1&&outcome.readOnlyCancelledSourceRecoveryProtocolVersion!==1
          ||cancelledContextRead&&!Number.isFinite(Date.parse(outcome.leaseExpiresAt))
          ||generation&&outcome.readOnlyGenerationCorrectionProtocolVersion!==1
          ||dispatch&&outcome.readOnlyReplyDispatchCorrectionProtocolVersion!==1
          ||!correction&&!continuation&&!dispatch&&outcome.readOnlyRecovery!==undefined
          ||outcome.id!==row.id||outcome.companyId!==row.scope.companyId||outcome.sourceId!==row.scope.bindingId
          ||outcome.sourceRevision!==row.source_revision||outcome.eventId!==row.original_event_id||outcome.threadId!==row.thread_id
          ||outcome.state!==(correction?'replied':continuation?'cancelled':'reply_abandoned')||outcome.receiptId!==row.outcome_receipt
          ||outcome.readConfirmed!==true||outcome.ownerPrivateRead!==true||outcome.taskId!==null
          ||!correction&&Date.parse(outcome.leaseExpiresAt)>now())continue;
        if(generation&&(row.reply_receipt_id!==outcome.receiptId||!Number.isSafeInteger(row.reply_message_id)
          ||row.reply_message_id<1||row.reply_message_id>2147483647||row.reply_abandon_receipt_id!==null))continue;
        if(dispatch&&(row.reply_receipt_id!==null||row.reply_message_id!==null||row.reply_abandon_receipt_id!==outcome.receiptId
          ||!assistantOwnerReplyCapacityOpen(row)))continue;
        if(continuation||generation||dispatch){
          // Native CANCELLED is necessary, not sufficient. Walk this SAME
          // immutable reply-only ancestry with fresh native receipts. No
          // read-confirmed ordinary intake, unknown provider attempt, unbound
          // local retry or missing ancestor can acquire another model/send.
          const visited=new Set();let child=row,closed=outcome;
          for(;;){
            if(visited.size>=20||visited.has(child.id))fail('ASSISTANT_INTAKE_CHANGED');
            visited.add(child.id);
            const binding=child.readonly_recovery_json?assistantReadOnlyRecoveryMetadata(JSON.parse(child.readonly_recovery_json),{local:true}):null;
            // The old continuation capability deliberately refuses ordinary
            // cancellations. Independent native capabilities admit only their
            // original-root FILE/SOURCE read certificates:
            // no earlier recovery/capacity episode or local provider fence may
            // borrow it. The whole native terminal is still certified below,
            // after fresh scope/receipt/prerequisite checks, before any append.
            if(cancelledContextRead&&child===row&&!binding){
              if(row.readonly_recovery_json!==null||row.retry_of_id!==null||row.retry_ordinal!==0
                ||row.model_capacity_json!==null||closed.readOnlyRecovery!==undefined)fail('ASSISTANT_INTAKE_CHANGED');
              break;
            }
            // An ordinary positive root has no earlier recovery binding. A
            // generation/dispatch correction may start here too. Only dispatch
            // may walk an earlier generation link, never another dispatch.
            if((generation||dispatch)&&!binding&&child===row){if(closed.readOnlyRecovery!==undefined)fail('ASSISTANT_INTAKE_CHANGED');break;}
            if(binding?.replyDispatchCorrection||binding?.generationReplyCorrection&&!dispatch||!binding?.beginAttempted||binding.parentIntakeId!==child.retry_of_id||!closed.readOnlyRecovery
              ||Object.entries(binding).some(([key,value])=>key!=='beginAttempted'&&closed.readOnlyRecovery[key]!==value))
              fail('ASSISTANT_INTAKE_CHANGED');
            const ancestor=inbox.ownerIntake(binding.parentIntakeId);
            if(ancestor.state!=='complete'||ancestor.settled!==1||ancestor.native_started!==1||ancestor.outcome_task_id!==null
              ||ancestor.outcome_receipt!==binding.receiptId
              ||['source_key','source_revision','account_key','owner_identity_id','conversation_key','thread_id','original_event_id']
                .some(key=>ancestor[key]!==row[key]))fail('ASSISTANT_INTAKE_CHANGED');
            const current=await client.readSourceIntake(intakeLocator(ancestor),signal);lease();
            if(current.id!==ancestor.id||current.companyId!==row.scope.companyId||current.sourceId!==row.scope.bindingId
              ||current.sourceRevision!==row.source_revision||current.eventId!==row.original_event_id||current.threadId!==row.thread_id
              ||current.state!==ancestor.outcome_state||current.receiptId!==binding.receiptId
              ||current.readConfirmed!==true||current.ownerPrivateRead!==true||current.taskId!==null)
              fail('ASSISTANT_INTAKE_CHANGED');
            const prior=ancestor.readonly_recovery_json?assistantReadOnlyRecoveryMetadata(JSON.parse(ancestor.readonly_recovery_json),{local:true}):null;
            if(ancestor.readonly_recovery_json&&!prior||prior?.generationReplyCorrection||Boolean(prior)!==Boolean(current.readOnlyRecovery))fail('ASSISTANT_INTAKE_CHANGED');
            if(binding.generationReplyCorrection){
              // The separate final-dispatch certificate may walk ONE earlier
              // generation link, preserving its confirmed positive ancestor.
              // Nothing here reclassifies that older provider send as absent.
              if(!dispatch||current.state!=='replied'||ancestor.reply_receipt_id!==current.receiptId
                ||!Number.isSafeInteger(ancestor.reply_message_id)||ancestor.reply_message_id<1||ancestor.reply_message_id>2147483647
                ||ancestor.reply_abandon_receipt_id!==null||prior&&binding.previousPrerequisiteKey!==prior.prerequisiteKey)
                fail('ASSISTANT_INTAKE_CHANGED');
            }else if(binding.readOnlyContinuation){
              const cancelledRoot=(current.readOnlyCancelledContextRecoveryProtocolVersion===1||current.readOnlyCancelledSourceRecoveryProtocolVersion===1)&&prior===null
                &&ancestor.readonly_recovery_json===null&&ancestor.retry_of_id===null&&ancestor.retry_ordinal===0
                &&ancestor.model_capacity_json===null&&current.readOnlyRecovery===undefined
                &&binding.previousPrerequisiteKey===ancestor.intake_prerequisite
                &&Number.isFinite(Date.parse(current.leaseExpiresAt));
              if(current.state!=='cancelled'||!cancelledRoot&&!prior?.beginAttempted||Date.parse(current.leaseExpiresAt)>now()
                ||ancestor.reply_receipt_id!==null||ancestor.reply_message_id!==null||ancestor.reply_abandon_receipt_id!==null
                ||!cancelledRoot&&binding.previousPrerequisiteKey!==prior.prerequisiteKey)fail('ASSISTANT_INTAKE_CHANGED');
            }else if(binding.technicalReplyCorrection){
              if(current.state!=='replied'||ancestor.reply_receipt_id!==current.receiptId
                ||!Number.isSafeInteger(ancestor.reply_message_id)||ancestor.reply_message_id<1||ancestor.reply_message_id>2147483647
                ||ancestor.reply_abandon_receipt_id!==null||prior?.technicalReplyCorrection||prior?.readOnlyContinuation)
                fail('ASSISTANT_INTAKE_CHANGED');
            }else if(current.state!=='reply_abandoned'||prior||Date.parse(current.leaseExpiresAt)>now()
              ||ancestor.reply_abandon_receipt_id!==current.receiptId||ancestor.reply_receipt_id!==null||ancestor.reply_message_id!==null)
              fail('ASSISTANT_INTAKE_CHANGED');
            if(!prior)break;
            child=ancestor;closed=current;
          }
          if(!generation&&!dispatch&&(row.reply_receipt_id!==null||row.reply_message_id!==null||row.reply_abandon_receipt_id!==null))
            fail('ASSISTANT_INTAKE_CHANGED');
        }
        if(correction&&!generation){
          // A known positive send is not a negative receipt. Recheck its SAME
          // durable provider observation and the optional ONE legacy abandoned
          // parent. Never adopt a newer reply, another event or a correction
          // chain merely because a model's prose says that something failed.
          const prior=row.readonly_recovery_json?assistantReadOnlyRecoveryMetadata(JSON.parse(row.readonly_recovery_json),{local:true}):null;
          if(row.reply_receipt_id!==outcome.receiptId||!Number.isSafeInteger(row.reply_message_id)||row.reply_message_id<1
            ||row.reply_message_id>2147483647||row.reply_abandon_receipt_id!==null
            ||row.readonly_recovery_json&&!prior||prior?.technicalReplyCorrection===true||prior?.readOnlyContinuation===true
            ||Boolean(prior)!==Boolean(outcome.readOnlyRecovery)
            ||prior&&(!prior.beginAttempted||prior.parentIntakeId!==row.retry_of_id
              ||Object.entries(prior).some(([key,value])=>key!=='beginAttempted'&&outcome.readOnlyRecovery[key]!==value)))continue;
          if(prior){
            const root=inbox.ownerIntake(prior.parentIntakeId);
            if(root.state!=='complete'||root.settled!==1||root.outcome_state!=='reply_abandoned'||root.native_started!==1
              ||root.readonly_recovery_json!==null||root.reply_receipt_id!==null||root.reply_message_id!==null
              ||root.reply_abandon_receipt_id!==prior.receiptId||root.outcome_receipt!==prior.receiptId||root.outcome_task_id!==null
              ||['source_key','source_revision','account_key','owner_identity_id','conversation_key','thread_id','original_event_id']
                .some(key=>root[key]!==row[key]))continue;
            const nativeRoot=await client.readSourceIntake(intakeLocator(root),signal);lease();
            if(nativeRoot.id!==root.id||nativeRoot.companyId!==row.scope.companyId||nativeRoot.sourceId!==row.scope.bindingId
              ||nativeRoot.sourceRevision!==row.source_revision||nativeRoot.eventId!==row.original_event_id||nativeRoot.threadId!==row.thread_id
              ||nativeRoot.state!=='reply_abandoned'||nativeRoot.receiptId!==prior.receiptId||nativeRoot.readConfirmed!==true
              ||nativeRoot.ownerPrivateRead!==true||nativeRoot.taskId!==null||nativeRoot.readOnlyRecovery!==undefined
              ||Date.parse(nativeRoot.leaseExpiresAt)>now())continue;
          }
        }
        const previous=row.intake_prerequisite??row.retry_prerequisite;
        if(!/^[0-9a-f]{64}$/u.test(previous??''))continue;
        const cwd=await workspaceForIntake({companyId:row.scope.companyId,sourceId:row.scope.bindingId});
        const prerequisite=await native.readPrerequisites(cwd,{signal});lease();
        if(!/^[0-9a-f]{64}$/u.test(prerequisite?.fingerprint??'')||prerequisite.fingerprint===previous)continue;
        const {settledCreationSuccessors,settledReplySuccessors}=await recoverySuccessors(row,signal,{dispatch});
        const terminal=await native.readDelivery(row.thread_id,row.delivery_id,{signal,readOnlyPreparation:intakeLocator(row),settledCreationSuccessors,
          ...(dispatch?{settledReplySuccessors}:{}),
          ...(cancelledContextRead?{
            ...(outcome.readOnlyCancelledContextRecoveryProtocolVersion===1?{cancelledContextRead:true}:{}),
            ...(outcome.readOnlyCancelledSourceRecoveryProtocolVersion===1?{cancelledSourceRead:true}:{})
          }:continuation?{readOnlyContinuation:true}:{}),...(dispatch?{replyDispatchCorrection:true}:{}),
          ...(correction?{[generation?'generationReplyCorrection':'technicalReplyCorrection']:{receiptId:outcome.receiptId,eventId:outcome.eventId,sourceRevision:outcome.sourceRevision,threadId:outcome.threadId}}:{})});lease();
        // Positive technical replies have two distinct whole-turn certificates.
        // Both still require the SAME native correction capability/receipt above;
        // a label alone cannot cross the full-history reader or append a child.
        const matchesFailure=correction&&!generation
          ?['company_context_rate_limited_reply','company_context_exact_read_failed_reply'].includes(terminal.readOnlyFailure)
          :cancelledContextRead
            ?terminal.readOnlyFailure==='company_context_file_read_cancelled'&&outcome.readOnlyCancelledContextRecoveryProtocolVersion===1
              ||terminal.readOnlyFailure==='owner_source_read_deadline_cancelled'&&outcome.readOnlyCancelledSourceRecoveryProtocolVersion===1
          :terminal.readOnlyFailure===(dispatch?'owner_reply_dispatch_refused'
            :generation?'company_context_generation_changed_reply':continuation?'company_context_read_cancelled':'company_context_preparation_timeout');
        if(!['completed','failed'].includes(terminal.state)||!uuid.test(terminal.turnId??'')||!matchesFailure)continue;
        await intakeSource(row,signal);
        // The child is appended only after a positive immutable native outcome,
        // complete read-only history and fresh changed trusted prerequisite.
        // The old row/pass/lease and its provider fence are never reset.
        inbox.retryReadonlyOwnerIntake(row.id,{receiptId:outcome.receiptId,terminalTurnId:terminal.turnId,
          previousPrerequisiteKey:previous,prerequisiteKey:prerequisite.fingerprint,
          ...(cancelledContextRead?{cancelledContextRead:true}:{}),
          ...(dispatch?{replyDispatchCorrection:true}:generation?{generationReplyCorrection:true}:correction?{technicalReplyCorrection:true}:{}),...(continuation?{readOnlyContinuation:true}:{})});
        return;
      }catch{/* Unknown native/history/ACL/prerequisite stays closed, no write replay. */}
      finally{inbox.deferOwnerIntake(row.id);}
    }
  };
  /** Deliver an already settled prepared output WITHOUT another native/model
   * invocation. Old arbitrary tools are data, never certified effect-free and
   * never replayed. Independent native grant + SAME final-spawn journal CAS
   * are the authority. Every unknown outcome has a read-only continuation. */
  const recoverPreparedOwnerReply=async signal=>{
    if(!passHost||await passHost.readActivePass()!==null||typeof workspaceForIntake!=='function'||!deliverPreparedOwnerReply
      ||typeof native.readPreparedOwnerReply!=='function'||typeof native.readPrerequisites!=='function'
      ||['prepareOwnerReplyDelivery','readOwnerReplyDelivery','confirmOwnerReplyDelivery'].some(key=>typeof client[key]!=='function'))return null;
    for(let row of inbox.preparedOwnerReplyCandidates()){
      let frozen=inbox.preparedOwnerReply(row.id);
      try{
        if(await native.ready(identity,signal)!==true)continue;lease();
        const source=await intakeSource(row,signal),locator=intakeLocator(row);
        const original=await client.readSourceIntake(locator,signal);lease();
        if(original.preparedOwnerReplyDeliveryProtocolVersion!==1||original.state!=='cancelled'
          ||original.id!==row.id||original.sourceId!==row.scope.bindingId||original.companyId!==row.scope.companyId
          ||original.eventId!==row.original_event_id||original.threadId!==row.thread_id||original.sourceRevision!==row.source_revision
          ||original.receiptId!==row.outcome_receipt||original.ownerPrivateRead!==true||original.readConfirmed!==true
          ||original.taskId!==null||original.readOnlyRecovery!==undefined||Date.parse(original.leaseExpiresAt)>now())continue;
        // Inventory ALL later originals before applying the eight-row bound.
        // Only independently settled CREATED receipts can be skipped. Unknown
        // work, a different account/owner, later reply or recovery stays fenced.
        const later=inbox.readonlyRecoverySuccessors(row.id),settledCreationSuccessors=[];
        if(later.length>8)continue;
        for(const successor of later){
          if(successor.kind!=='owner_command'||successor.state!=='complete'||successor.settled!==1||successor.outcome_state!=='created'
            ||successor.native_started!==1||successor.reply_receipt_id!==null||successor.reply_message_id!==null
            ||successor.reply_abandon_receipt_id!==null||successor.readonly_recovery_json!==null||successor.prepared_reply_json!==null
            ||['source_key','source_revision','account_key','owner_identity_id','conversation_key','thread_id'].some(key=>successor[key]!==row[key])
            ||successor.original_event_id===row.original_event_id||!uuid.test(successor.outcome_receipt??''))fail('ASSISTANT_INTAKE_CHANGED');
          const receipt=await client.readSourceIntake(intakeLocator(successor),signal);lease();
          if(receipt.id!==successor.id||receipt.companyId!==row.scope.companyId||receipt.sourceId!==row.scope.bindingId
            ||receipt.sourceRevision!==row.source_revision||receipt.eventId!==successor.original_event_id||receipt.threadId!==row.thread_id
            ||receipt.state!=='created'||receipt.receiptId!==successor.outcome_receipt||receipt.readConfirmed!==true
            ||receipt.ownerPrivateRead!==true||!uuid.test(receipt.taskId??'')
            ||successor.outcome_task_id!==null&&successor.outcome_task_id!==receipt.taskId)fail('ASSISTANT_INTAKE_CHANGED');
          settledCreationSuccessors.push({...intakeLocator(successor),sourceRevision:receipt.sourceRevision,eventId:receipt.eventId,
            threadId:receipt.threadId,deliveryId:successor.delivery_id,taskId:receipt.taskId,receiptId:receipt.receiptId});
        }
        const capture=()=>native.readPreparedOwnerReply(row.thread_id,row.delivery_id,locator,{signal,settledCreationSuccessors});
        const prepared=await capture();lease();
        if(!prepared||!uuid.test(prepared.turnId??'')||typeof prepared.replyText!=='string')continue;
        if(!frozen){
          const cwd=await workspaceForIntake({companyId:row.scope.companyId,sourceId:row.scope.bindingId});
          const prerequisite=await native.readPrerequisites(cwd,{signal});lease();
          if(!/^[0-9a-f]{64}$/u.test(prerequisite?.fingerprint??'')||prerequisite.fingerprint===row.intake_prerequisite)continue;
          const summary=readAssistantInboxDispatchSummary({database,identity,companies:[]});
          if(summary.uncertainDeliveries!==0)continue;
          frozen=inbox.freezePreparedOwnerReply(row.id,{terminalTurnId:prepared.turnId,previousPrerequisiteKey:row.intake_prerequisite,
            prerequisiteKey:prerequisite.fingerprint});
          // Intent is durable BEFORE native POST. A thrown/lost response may
          // only reach read below on a later cycle, never this POST again.
          await client.prepareOwnerReplyDelivery({...locator,originalReceiptId:original.receiptId,
            terminalTurnId:frozen.terminalTurnId,previousPrerequisiteKey:frozen.previousPrerequisiteKey,
            prerequisiteKey:frozen.prerequisiteKey,clientRequestId:frozen.clientRequestId},signal);lease();
        }
        if(prepared.turnId!==frozen.terminalTurnId)fail('ASSISTANT_INTAKE_CHANGED');
        const grant=await client.readOwnerReplyDelivery(locator,signal);lease();
        if(!grant||grant.intakeId!==row.id||grant.sourceId!==source.id||grant.sourceRevision!==source.revision
          ||grant.deviceId!==identity.deviceId||grant.localAccountId!==source.localAccountId||grant.ownerIdentityId!==row.owner_identity_id
          ||grant.eventId!==row.original_event_id||grant.threadId!==row.thread_id||grant.originalReceiptId!==row.outcome_receipt
          ||['clientRequestId','terminalTurnId','previousPrerequisiteKey','prerequisiteKey'].some(key=>grant[key]!==frozen[key]))fail('ASSISTANT_INTAKE_CHANGED');
        inbox.observePreparedOwnerReply(row.id,{receiptId:grant.receiptId,leaseExpiresAt:Date.parse(grant.leaseExpiresAt)});
        frozen=inbox.preparedOwnerReply(row.id);
        if(grant.state==='replied'){
          // Native success cannot substitute a missing local positive provider
          // observation. Keep uncertainty if its independently durable fence
          // was lost/corrupted; never invent a message ID from that receipt.
          if(frozen.messageId===null)fail('ASSISTANT_OWNER_REPLY_UNCERTAIN');
        }else if(frozen.messageId===null&&frozen.attempted){
          if(!verifyPreparedOwnerReply)fail('ASSISTANT_OWNER_REPLY_UNCERTAIN');
          for(const candidateMessageId of inbox.ownerReplyCandidates(row.id)){
            const positive=await verifyPreparedOwnerReply({row,grant,replyText:prepared.replyText,candidateMessageId},signal);lease();
            if(positive){inbox.confirmPreparedOwnerReply(row.id,positive);break;}
          }
        }else if(frozen.messageId===null){
          if(Date.parse(grant.leaseExpiresAt)<=now())fail('ASSISTANT_OWNER_REPLY_UNCERTAIN');
          await deliverPreparedOwnerReply({row,grant,replyText:prepared.replyText,
            beforeInvoke:async()=>{
              lease();if(await passHost.readActivePass()!==null)fail('ASSISTANT_INTAKE_CHANGED');
              const current=await capture();lease();
              if(current?.turnId!==prepared.turnId||current.replyText!==prepared.replyText)fail('ASSISTANT_INTAKE_CHANGED');
              const summary=readAssistantInboxDispatchSummary({database,identity,companies:[]});
              if(summary.uncertainDeliveries!==1)fail('ASSISTANT_INTAKE_CHANGED');
              inbox.startPreparedOwnerReply(row.id,grant.receiptId);
            },onConfirmed:positive=>{lease();inbox.confirmPreparedOwnerReply(row.id,positive);}},signal);lease();
        }
        frozen=inbox.preparedOwnerReply(row.id);
        if(frozen.messageId===null)fail('ASSISTANT_OWNER_REPLY_UNCERTAIN');
        if(grant.state!=='replied')await client.confirmOwnerReplyDelivery({...locator,receiptId:grant.receiptId},signal);
        lease();inbox.finishPreparedOwnerReply(row.id,grant.receiptId);await businessConfirmed();
        return {state:'completed',kind:'prepared_owner_reply'};
      }catch{if(frozen)emit('ASSISTANT_OWNER_REPLY_UNCERTAIN');}
      finally{inbox.deferOwnerIntake(row.id);}
      // The exact reply remains pending even after source or owner revocation.
      // Returning without a completion leaves it available for read-back only
      // once the original attempt has been recorded.
      if(frozen)break;
    }
    return null;
  };
  const recoverOwnerCapacity=async(row,outcome,terminal,signal)=>{
    if(terminal.state!=='failed'||terminal.failure!=='model_capacity'||!uuid.test(terminal.turnId??''))return false;
    // Native capacity alone never proves no business action. Only an original
    // private owner intake whose native body is STILL unread and whose local
    // provider fences are absent may retire its leased authority early.
    if(row.kind!=='owner_command'||outcome.state!=='leased'||outcome.readConfirmed!==false
      ||outcome.id!==row.id||outcome.companyId!==row.scope.companyId||outcome.sourceId!==row.scope.bindingId
      ||outcome.sourceRevision!==row.source_revision||outcome.eventId!==row.original_event_id||outcome.threadId!==row.thread_id
      ||outcome.taskId!==null||outcome.receiptId!==null||row.reply_receipt_id!==null||row.reply_message_id!==null
      ||row.reply_abandon_receipt_id!==null||row.outcome_task_id!==null||row.outcome_receipt!==null)return false;
    if(row.retry_ordinal>=20)fail('ASSISTANT_INTAKE_REVIEW_REQUIRED');
    const episode=inbox.observeOwnerModelCapacity(row.id,{turnId:terminal.turnId,markerId:row.delivery_id});
    if(now()<episode.nextAt||!episode.waiting)return true;
    await intakeSource(row,signal);lease();
    inbox.startOwnerCapacityCancellation(row.id,terminal.turnId);
    const cancelled=await client.cancelSourceIntake(intakeLocator(row),signal);lease();
    if(cancelled.id!==row.id||cancelled.companyId!==row.scope.companyId||cancelled.sourceId!==row.scope.bindingId||cancelled.sourceRevision!==row.source_revision
      ||cancelled.eventId!==row.original_event_id||cancelled.threadId!==row.thread_id||cancelled.readConfirmed!==false
      ||cancelled.state!=='cancelled'||cancelled.taskId!==null||!uuid.test(cancelled.receiptId??''))
      fail('ASSISTANT_INTAKE_REVIEW_REQUIRED');
    await settleIntake(inbox.ownerIntake(row.id),cancelled,signal);
    return true;
  };
  const verifyOwnerProvision=async(row,prepared,signal)=>{
    // The old queue outcome remains unknown. Do NOT replay its marker, reset
    // native_started, create a chat, or admit/read an owner body here. The only
    // new operation is ONE independent tool-free GUI readiness verification,
    // after a native exact completed bootstrap with no other turn/tool items.
    if(row.kind!=='owner_command'||prepared.state!=='prepared'||prepared.markerId!==row.provision_id
      ||!uuid.test(prepared.turnId??'')||await passHost.readActivePass())return false;
    await intakeSource(row,signal);lease();
    const company=(await client.companies(signal)).find(value=>value.companyId===row.scope.companyId);lease();
    if(company?.execution?.state!=='ready')return false;
    const execution=assistantExecutionConfiguration(company.execution.configuration);
    const review=inbox.prepareOwnerProvisionReview(row.id,{turnId:prepared.turnId,markerId:row.provision_id});
    if(review.started)return false;
    const cwd=await workspaceForIntake({companyId:row.scope.companyId,sourceId:row.scope.bindingId});
    const result=await native.provision({deliveryId:review.reviewId,threadId:row.thread_id,cwd,execution},{signal,chatKind:'owner_dialogue',readinessOnly:true,
      beforeInvocation:async()=>{
        // Reauthorise after native model/cwd/empty-queue checks, immediately
        // before the durable CAS and the new technical queue write. If the
        // old GUI READY arrived meanwhile, next tick adopts that positive
        // receipt instead; this attempted verification never starts.
        if(await passHost.readActivePass())fail('ASSISTANT_INTAKE_PROVISION_REVIEW_REQUIRED');
        await intakeSource(row,signal);lease();
        const current=(await client.companies(signal)).find(value=>value.companyId===row.scope.companyId);lease();
        if(current?.execution?.state!=='ready'||JSON.stringify(assistantExecutionConfiguration(current.execution.configuration))!==JSON.stringify(execution))
          fail('ASSISTANT_INTAKE_PROVISION_REVIEW_REQUIRED');
        const original=await native.readDelivery(row.thread_id,row.provision_id,{signal,provision:true,allowPrepared:true});lease();
        if(original.state!=='prepared'||original.turnId!==review.turnId||original.markerId!==review.markerId)
          fail('ASSISTANT_INTAKE_PROVISION_REVIEW_REQUIRED');
      },
      startInvocation:()=>{lease();inbox.startOwnerProvisionReview(row.id,review.reviewId);},
      onThreadStarted:()=>fail('ASSISTANT_COORDINATOR_THREAD_CONFLICT')});lease();
    return result.state==='completed'&&result.threadId===row.thread_id;
  };
  const exactTriageLedger=(row,live)=>live.kind==='route_existing'&&live.id===row.id&&live.companyId===row.scope.companyId
    &&live.sourceId===row.scope.bindingId&&live.sourceRevision===row.source_revision&&live.eventId===row.original_event_id
    &&JSON.stringify(live.eventIds)===JSON.stringify(row.eventIds)&&live.state==='leased'
    &&live.readConfirmed===false&&live.ownerPrivateRead===false&&live.receiptId===null&&live.taskId===null;
  const expiredTriageReservation=(row,live)=>exactTriageLedger(row,live)&&live.threadId===null
    &&live.unattachedLeaseExpiresAt===live.leaseExpiresAt&&Number.isFinite(Date.parse(live.unattachedLeaseExpiresAt))
    &&Date.parse(live.unattachedLeaseExpiresAt)<=now();
  const recoverTriageProvision=async(row,signal)=>{
    const retained=inbox.triageProvision(row.id);
    let preCatalogAttempt=null;
    if(retained?.started){
      if(!retained.threadId)return false;
      try{
        const result=await native.readDelivery(retained.threadId,retained.markerId,
          {signal,provision:true,readinessOnly:true,chatKind:'source_triage'});lease();
        if(result.state!=='completed')return false;
        inbox.readyTriageProvision(row.id,retained.markerId);return true;
      }catch(error){
        // Earlier staging formats refused pending native MCP states before
        // the first turn. The corrected enum never retries a lost modern
        // start. Only the exact never-attached backend reservation and every
        // historical chat's native not-loaded observation can cross below.
        if(retained.catalogReadinessVersion===2||error?.code!=='ASSISTANT_CODEX_READ_UNAVAILABLE')throw error;
        preCatalogAttempt=retained;
      }
    }
    if(typeof native.readUnmaterializedTriage!=='function')return false;
    const verify=async()=>{
      if(await passHost.readActivePass())fail('ASSISTANT_INTAKE_PROVISION_REVIEW_REQUIRED');
      await intakeSource(row,signal);
      const live=await client.readSourceIntake(intakeLocator(row),signal);lease();
      if(!expiredTriageReservation(row,live))return null;
      const company=(await client.companies(signal)).find(value=>value.companyId===row.scope.companyId);lease();
      if(company?.execution?.state!=='ready')return null;
      const execution=assistantExecutionConfiguration(company.execution.configuration);
      if(JSON.stringify(assistantExecutionConfiguration(live.execution))!==JSON.stringify(execution))return null;
      // Only an independently certified never-attached reservation has had
      // no business authority. Native absence alone is not that certificate
      // and does not authorize replay of the old chat or model input.
      const abandoned=[row.thread_id,preCatalogAttempt?.threadId,retained?.priorProvision?.threadId,
        retained?.priorNativeStartupProvision?.threadId].filter(Boolean);
      for(const threadId of abandoned){
        if(await native.readUnmaterializedTriage(threadId,{signal})!==true)return null;
        lease();
      }
      return {leaseExpiresAt:live.unattachedLeaseExpiresAt,execution};
    };
    const evidence=await verify();
    if(!evidence)return false;
    const recovery=inbox.prepareTriageProvision(row.id,evidence.leaseExpiresAt,preCatalogAttempt?.markerId??null);
    const cwd=await workspaceForIntake({companyId:row.scope.companyId,sourceId:row.scope.bindingId});
    const result=await native.provision({deliveryId:recovery.markerId,cwd,execution:evidence.execution},{
      signal,chatKind:'source_triage',readinessOnly:true,
      beforeInvocation:async()=>{
        const current=await verify();
        if(!current||JSON.stringify(current)!==JSON.stringify(evidence))
          fail('ASSISTANT_INTAKE_PROVISION_REVIEW_REQUIRED');
      },
      startInvocation:()=>{lease();inbox.startTriageProvision(row.id,recovery.markerId);},
      onThreadStarted:threadId=>{lease();inbox.bindTriageProvision(row.id,recovery.markerId,threadId);},
    });lease();
    if(result.state!=='completed'||result.threadId!==inbox.triageProvision(row.id).threadId)return false;
    inbox.readyTriageProvision(row.id,recovery.markerId);return true;
  };
  /** The old begin protocol always refused dialogue. A genuinely consumed
   * source answer permits ONE independently advertised admission of the SAME
   * never-started child, not replay of that old request. Native SQL separately
   * verifies the sole answered question/claim and unique parent. The complete
   * original terminal certificate and all current/local fences remain required.
   * A lost new response leaves this separate intent GET-only forever. */
  const prepareAnsweredSourceAdmission=async(row,prerequisite,signal)=>{
    if(row.answered_recovery_json!==null||typeof client.reconcileAnsweredSourceIntake!=='function')return false;
    const old=assistantOwnerReadOnlyRecovery(row);
    if(!old||old.readOnlyContinuation!==true||row.kind!=='owner_command'||row.state!=='ready'||row.native_started!==0
      ||row.scope.provider!=='telegram'||row.retry_ordinal!==1||row.retry_of_id!==old.parentIntakeId)return false;
    const parent=inbox.ownerIntake(old.parentIntakeId);
    if(parent.state!=='complete'||parent.settled!==1||parent.native_started!==1||parent.outcome_state!=='cancelled'
      ||parent.outcome_receipt!==old.receiptId||parent.outcome_task_id!==null||parent.retry_of_id!==null||parent.retry_ordinal!==0
      ||parent.readonly_recovery_json!==null||parent.answered_recovery_json!==null||parent.model_capacity_json!==null
      ||parent.prepared_reply_json!==null||parent.reply_receipt_id!==null||parent.reply_message_id!==null||parent.reply_abandon_receipt_id!==null
      ||parent.intake_prerequisite!==old.previousPrerequisiteKey
      ||['source_key','source_revision','account_key','owner_identity_id','conversation_key','thread_id','original_event_id']
        .some(key=>parent[key]!==row[key]))return false;
    const closed=await client.readSourceIntake(intakeLocator(parent),signal);lease();
    if(closed.answeredSourceRecoveryProtocolVersion!==1||!uuid.test(closed.answeredSourceRecoveryClaimId??'')
      ||closed.readOnlyCancelledSourceRecoveryProtocolVersion!==1||closed.readOnlyRecovery!==undefined
      ||closed.id!==parent.id||closed.companyId!==row.scope.companyId||closed.sourceId!==row.scope.bindingId
      ||closed.sourceRevision!==row.source_revision||closed.eventId!==row.original_event_id||closed.threadId!==row.thread_id
      ||closed.state!=='cancelled'||closed.receiptId!==old.receiptId||closed.taskId!==null
      ||closed.ownerPrivateRead!==true||closed.readConfirmed!==true
      ||!Number.isFinite(Date.parse(closed.leaseExpiresAt))||Date.parse(closed.leaseExpiresAt)>now()
      ||!/^[0-9a-f]{64}$/u.test(prerequisite?.fingerprint??'')
      ||prerequisite.fingerprint===old.previousPrerequisiteKey||old.beginAttempted&&prerequisite.fingerprint===old.prerequisiteKey)return false;
    // A positive existing child belongs to its ORIGINAL intent. A transport,
    // auth or unknown result never proves missing admission. Even the exact
    // native changed/409 read is not permission by itself: the independent
    // service repeats all predicates atomically and refuses another binding.
    try{await client.readSourceIntake(intakeLocator(row),signal);lease();return false;}
    catch(error){if(error?.code!=='ASSISTANT_INTAKE_CHANGED'||error.status!==409)throw error;lease();}
    const {settledCreationSuccessors}=await recoverySuccessors(parent,signal,{excludeIntakeId:row.id});
    const terminal=await native.readDelivery(parent.thread_id,parent.delivery_id,{signal,readOnlyPreparation:intakeLocator(parent),
      settledCreationSuccessors,cancelledSourceRead:true});lease();
    if(!['completed','failed'].includes(terminal.state)||terminal.readOnlyFailure!=='owner_source_read_deadline_cancelled'
      ||terminal.turnId!==old.terminalTurnId)return false;
    await intakeSource(parent,signal);await intakeSource(row,signal);lease();
    inbox.startAnsweredSourceAdmission(row.id,{claimReceiptId:closed.answeredSourceRecoveryClaimId,prerequisiteKey:prerequisite.fingerprint});
    return true;
  };
  const reconcileRejectedTriageIgnore=async signal=>{
    if(typeof native.readRejectedTriageIgnore!=='function'||typeof client.readRejectedTriageIgnore!=='function'
      ||typeof client.reconcileRejectedTriageIgnore!=='function')return;
    for(const row of inbox.rejectedTriageIgnoreCandidates()){
      const provision=inbox.triageProvision(row.id);
      if(!provision?.attachStarted||provision.threadId!==row.thread_id)continue;
      try{
        const locator=intakeLocator(row),intent=inbox.rejectedTriageIgnore(row.id);
        let terminalTurnId=intent?.terminalTurnId;
        if(!intent){
          // Only this existing, expired pass is inspected. The read-only
          // App Server proves the original complete turn and typed rejection;
          // no model turn, native MCP, provider or source read runs again.
          const terminal=await native.readRejectedTriageIgnore(row.thread_id,row.delivery_id,locator,row.eventIds,{signal});lease();
          if(!terminal||!uuid.test(terminal.terminalTurnId??''))continue;
          terminalTurnId=terminal.terminalTurnId;
        }
        const request={...locator,threadId:row.thread_id,eventIds:row.eventIds,sourceRevision:row.source_revision,
          originalReceiptId:row.outcome_receipt,terminalTurnId};
        let receipt=await client.readRejectedTriageIgnore(request,signal);lease();
        if(!intent){
          inbox.startRejectedTriageIgnore(row.id,row.outcome_receipt,terminalTurnId);
          if(!receipt){receipt=await client.reconcileRejectedTriageIgnore(request,signal);lease();}
        }
        // A missing read-back after an attempted write grants no replay. The
        // original cancelled receipt and frozen event history remain intact.
        if(!receipt)continue;
        if(receipt.state!=='ignored'||receipt.intakeId!==row.id||receipt.companyId!==locator.companyId||receipt.sourceId!==locator.sourceId
          ||receipt.threadId!==row.thread_id||receipt.originalReceiptId!==row.outcome_receipt||receipt.terminalTurnId!==terminalTurnId
          ||receipt.sourceRevision!==row.source_revision||JSON.stringify(receipt.eventIds)!==JSON.stringify(row.eventIds))
          fail('ASSISTANT_INTAKE_CHANGED');
        inbox.confirmRejectedTriageIgnore(row.id,receipt);
        await businessConfirmed();
      }catch(error){emit(errorCode(error));}
      finally{inbox.deferOwnerIntake(row.id);}
    }
  };
  const workIntake=async(signal,visited)=>{
    if(!passHost||typeof workspaceForIntake!=='function')return null;
    const saved=await passHost.readActivePass();
    if(saved&&saved.kind!=='source_intake')return null;
    if(!saved){await reconcileRejectedTriageIgnore(signal);await recoverUnreadCancelledIntake(signal);await recoverReadonlyOwnerIntake(signal);}
    const candidates=inbox.ownerIntakes(),rowSaved=saved?inbox.ownerIntake(saved.passId):null;
    // A closed receipt may still need its new chat provisioned. Don't reenter
    // provisioning on the same tick when its binding read is in backoff.
    // Established chats have their own binding and dispatch admission.
    for(const candidate of candidates)if(candidate.state==='complete'&&candidate.next_check_at>now())
      deferredProvisionCompanies.add(candidate.scope.companyId);
    if(rowSaved&&visited.has(rowSaved.id))fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
    let row=rowSaved??candidates.find(value=>!visited.has(value.id)&&(['started','uncertain'].includes(value.state)
      ||value.state==='provisioning'&&value.native_started===1||value.next_check_at<=now()));
    if(!row)return null;
    if(await native.ready(identity,signal)!==true)fail('ASSISTANT_COORDINATOR_SETUP_REQUIRED');
    row=inbox.ownerIntake(row.id);
    if(row.state==='provisioning'&&row.native_started===1){
      // An unknown tool-free provision is still a real native invocation.
      // Recover its exact original marker BEFORE source/policy backoff; a new
      // policy cannot turn uncertainty into permission to start another chat.
      if(!row.thread_id){emit('ASSISTANT_INTAKE_PROVISION_REVIEW_REQUIRED');return {state:'blocked',kind:'source_intake'};}
      const review=inbox.ownerProvisionReview(row.id),marker=review?.started?review.reviewId:row.provision_id;
      const recovery=row.kind==='route_existing'?inbox.triageProvision(row.id):null;
      if(recovery?.started){
        if(!await recoverTriageProvision(row,signal))return blockedIntake();
      }else{
        let result;
        try{
          result=await native.readDelivery(row.thread_id,marker,{signal,provision:true,
            ...(!review?.started?{allowPrepared:true}:{readinessOnly:true})});lease();
        }catch(error){
          if(row.kind!=='route_existing'||error?.code!=='ASSISTANT_CODEX_READ_UNAVAILABLE')throw error;
          if(!await recoverTriageProvision(row,signal))return blockedIntake();
        }
        if(result){
          if(result.state!=='completed'&&!await verifyOwnerProvision(row,result,signal)){
            emit('ASSISTANT_INTAKE_PROVISION_REVIEW_REQUIRED');return {state:'blocked',kind:'source_intake'};
          }
          inbox.readyOwnerIntake(row.id);
        }
      }
      row=inbox.ownerIntake(row.id);
    }
    if(saved&&row.native_started===1&&['complete','waiting_owner'].includes(row.state)){
      const turn=await native.readDelivery(row.thread_id,row.delivery_id,{signal});lease();
      if(!['completed','failed'].includes(turn.state)){
        const outcome=await client.readSourceIntake(intakeLocator(row),signal);lease();
        if(!await stoppedIntakeWriter(row,saved,outcome,turn,signal))return blockedIntake();
        await settleIntake(row,outcome,signal);return deferredIntake(row);
      }
    }
    if(row.state==='waiting_owner'){
      try{await intakeSource(row,signal);}catch(error){
        // The old question cannot survive a stopped generation. Close that
        // exact native lease; only its positive cancelled receipt may seed a
        // later owner-resumed generation. Unknown never becomes a new attempt.
        try{const closed=await client.cancelSourceIntake(intakeLocator(row),signal);lease();
          if(!['created','routed','ignored','redirected','cancelled','replied'].includes(closed.state))throw error;
          await settleIntake(row,closed,signal);
        }catch(closing){if(saved)throw closing;inbox.deferOwnerIntake(row.id);}
        return deferredIntake(row);
      }
    }
    if(row.state==='complete'||row.state==='waiting_owner'){
      let outcome;try{outcome=await client.readSourceIntake(intakeLocator(row),signal);lease();}
      catch(error){if(saved)throw error;inbox.deferOwnerIntake(row.id);return deferredIntake(row);}
      if(outcome.state==='leased'&&row.state==='waiting_owner'){
        inbox.resumeOwnerIntake(row.id);row=inbox.ownerIntake(row.id);
      }else{
        try{await settleIntake(row,outcome,signal);}
        catch(error){
          // A positive created receipt is immutable even if its later task
          // binding was revoked or a fresh ACL/network read failed. With no
          // remaining native pass, defer the receipt and provisioning. Due
          // work in an established chat does not depend on this receipt.
          if(await passHost.readActivePass())throw error;
          deferredProvisionCompanies.add(row.scope.companyId);inbox.deferOwnerIntake(row.id);emit(errorCode(error));return deferredIntake(row);
        }
        if(outcome.state==='waiting_owner')inbox.deferOwnerIntake(row.id);return deferredIntake(row);
      }
    }
    let source;
    try{source=await intakeSource(row,signal);}
    catch(error){
      if(saved?.passId===row.id||['started','uncertain'].includes(row.state)){
        // A source change does not erase a lost capacity-cancel response. Its
        // durable attempt permits only exact GET, even under revoked admission.
        const outcome=await client[ownerCapacityCancellationAttempted(row)?'readSourceIntake':'cancelSourceIntake'](intakeLocator(row),signal);lease();
        if(!['created','routed','ignored','redirected','cancelled','replied'].includes(outcome.state)||!uuid.test(outcome.receiptId??''))throw error;
        if(row.native_started===1&&!await nativeIntakeStopped(row,signal,saved,outcome))return blockedIntake();
        inbox.finishOwnerIntake(row.id,outcome);if(saved)await passHost.releasePass(outcome);
        // Source revocation does not prove an old native process stopped.
        // A started invocation needs exact terminal read-back; a never-started
        // preparation does not invent a marker. Continue without further task
        // ACL/route reads. Original refs stay unprocessed/unacked.
        if(['created','routed','redirected'].includes(outcome.state))inbox.settleOwnerIntake(row.id);
      }else if(row.state==='ready'||row.kind==='route_existing'&&row.state==='pending'&&row.frozen){
        try{const closed=await client.cancelSourceIntake(intakeLocator(row),signal);lease();
          if(!['created','routed','ignored','redirected','cancelled','replied'].includes(closed.state))throw error;
          inbox.finishOwnerIntake(row.id,closed);if(['created','routed','redirected'].includes(closed.state))inbox.settleOwnerIntake(row.id);
        }catch{inbox.deferOwnerIntake(row.id);}
      }else inbox.deferOwnerIntake(row.id);
      return deferredIntake(row);
    }
    if(['started','uncertain'].includes(row.state)){
      let outcome=await client.readSourceIntake(intakeLocator(row),signal);lease();
      const nativeResult=await native.readDelivery(row.thread_id,row.delivery_id,{signal});lease();
      if(await recoverOwnerCapacity(row,outcome,nativeResult,signal))return await passHost.readActivePass()?{state:'blocked',kind:'source_intake'}:deferredIntake(row);
      // Existing native cancellation may fence an expired LEASED intake even
      // while its original turn is still running; release still waits for the
      // marker below. Only reply reconciliation itself needs terminal proof.
      if(outcome.state==='reply_pending'&&!['completed','failed'].includes(nativeResult.state))return blockedIntake();
      outcome=await reconcileIntakeReply(row,outcome,signal,nativeResult);
      if(outcome.state!=='leased'&&(['completed','failed'].includes(nativeResult.state)
        ||await stoppedIntakeWriter(row,saved,outcome,nativeResult,signal))){
        await settleIntake(row,outcome,signal,nativeResult);return deferredIntake(row);
      }
      // Native history may later be incomplete/running instead of repeating
      // the capacity marker. That cannot revive an already consumed POST or
      // turn its expired lease into automatic cancellation/replay authority.
      if(ownerCapacityCancellationAttempted(row))return blockedIntake();
      // Closed intakes keep their original lease timestamp. Their receipt is
      // already fixed; wait for the original Codex turn to finish above.
      if(outcome.state==='leased'&&Date.parse(outcome.leaseExpiresAt)<=now()){
        const closed=await client.cancelSourceIntake(intakeLocator(row),signal);lease();
        if(closed.state!=='cancelled')fail('ASSISTANT_INTAKE_REVIEW_REQUIRED');
        if(!['completed','failed'].includes(nativeResult.state)&&!await stoppedIntakeWriter(row,saved,closed,nativeResult,signal))
          return blockedIntake();
        await settleIntake(row,closed,signal);emit('ASSISTANT_INTAKE_REVIEW_REQUIRED');return deferredIntake(row);
      }
      return blockedIntake();
    }
    let selection=null;
    if(row.kind==='route_existing'&&row.state==='pending'){
      // Select the company under the native account/owner engine BEFORE even a
      // tool-free Codex chat exists. Unknown begin is safe only as exact native
      // receipt read-back/idempotent admission, never a model or provider retry.
      row=inbox.freezeExistingTaskIntake(row.id);
      selection=await client.beginSourceIntake({...intakeLocator(row),kind:'route_existing',sourceRevision:row.source_revision,
        eventId:row.original_event_id,eventIds:row.eventIds,threadId:null,conversationKey:row.conversation_key,
        ...(row.redirect_from_intake_id?{redirectFromIntakeId:row.redirect_from_intake_id}:{})},signal);lease();
      if(selection.state!=='leased'){await settleIntake(row,selection,signal);return deferredIntake(row);}
      if(Date.parse(selection.leaseExpiresAt)<=now()){
        const closed=await client.cancelSourceIntake(intakeLocator(row),signal);lease();
        await settleIntake(row,closed,signal);return deferredIntake(row);
      }
    }
    const company=(await client.companies(signal)).find(value=>value.companyId===row.scope.companyId);lease();
    if(company?.execution?.state!=='ready'){
      // No native turn/pass has started. Preserve this original event and
      // back off only its row; another company's due intake/task may proceed.
      blockedCompanies.add(row.scope.companyId);inbox.deferOwnerIntake(row.id);
      emit('ASSISTANT_COORDINATOR_MODEL_POLICY_BLOCKED');return deferredIntake(row);
    }
    let execution=assistantExecutionConfiguration(selection?.execution??company.execution.configuration);
    const cwd=await workspaceForIntake({companyId:row.scope.companyId,sourceId:row.scope.bindingId});
    if(row.state==='pending'){inbox.prepareOwnerIntake(row.id);row=inbox.ownerIntake(row.id);}
    if(row.state==='provisioning'){
      if(row.native_started)fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
      const result=await native.provision({deliveryId:row.provision_id,cwd,execution},{signal,chatKind:row.kind==='route_existing'?'source_triage':'owner_dialogue',
        startInvocation:()=>{lease();inbox.startOwnerIntakeProvision(row.id);},onThreadStarted:threadId=>inbox.bindOwnerIntakeThread(row.id,threadId)});
      if(result.state!=='completed')fail('ASSISTANT_INTAKE_PROVISION_REVIEW_REQUIRED');
      inbox.readyOwnerIntake(row.id);row=inbox.ownerIntake(row.id);
    }
    if(row.state!=='ready')fail('ASSISTANT_INTAKE_CHANGED');
    let owner;
    if(row.kind!=='route_existing'){
      owner=(await client.ownerIdentities(signal)).identities.find(value=>value.provider===row.scope.provider);lease();
      if(!owner||owner.bindingId!==row.owner_identity_id)fail('ASSISTANT_INTAKE_OWNER_UNVERIFIED');
    }
    let recovery=assistantOwnerReadOnlyRecovery(row),answeredAdmission=false;
    if(typeof native.readPrerequisites==='function'){
      const prerequisite=await native.readPrerequisites(cwd,{signal});lease();
      answeredAdmission=await prepareAnsweredSourceAdmission(row,prerequisite,signal);
      row=inbox.ownerIntake(row.id);recovery=assistantOwnerReadOnlyRecovery(row);
      inbox.rememberIntakePrerequisite(row.id,prerequisite.fingerprint);
    }
    const input={...intakeLocator(row),sourceRevision:row.source_revision,eventId:row.original_event_id,
      threadId:row.thread_id,conversationKey:row.conversation_key,...(row.kind==='route_existing'
        ?{kind:'route_existing',eventIds:row.eventIds,...(row.redirect_from_intake_id?{redirectFromIntakeId:row.redirect_from_intake_id}:{})}
        :{ownerIdentityId:owner.bindingId,senderExternalUserId:owner.externalUserId}),
      ...(recovery?{readOnlyRecovery:Object.fromEntries(Object.entries(recovery).filter(([key])=>key!=='beginAttempted'))}:{})};
    // The one new native begin has its own durable pre-HTTP attempt fence.
    // After a lost response, only exact child read-back is allowed across restart;
    // even an idempotent endpoint is not blindly replayed or allocated another ID.
    let admitted;
    const triage=row.kind==='route_existing'?inbox.triageProvision(row.id):null;
    if(triage){
      const live=await client.readSourceIntake(intakeLocator(row),signal);lease();
      if(triage.attachStarted){
        // A lost attach response is resolved by this exact GET only. A
        // second request cannot extend the clock or assign a different chat.
        if(!exactTriageLedger(row,live)||live.threadId!==row.thread_id)fail('ASSISTANT_INTAKE_REVIEW_REQUIRED');
        admitted=live;
      }else{
        if(!expiredTriageReservation(row,live)||live.unattachedLeaseExpiresAt!==triage.leaseExpiresAt)
          fail('ASSISTANT_INTAKE_REVIEW_REQUIRED');
        inbox.startTriageAttachment(row.id,triage.markerId);
        admitted=await client.beginSourceIntake({...input,unattachedLeaseExpiresAt:triage.leaseExpiresAt},signal);
      }
    }
    else if(answeredAdmission)admitted=await client.reconcileAnsweredSourceIntake(input,signal);
    else if(recovery?.beginAttempted)admitted=await client.readSourceIntake(intakeLocator(row),signal);
    else{
      if(recovery)inbox.startReadonlyIntakeBegin(row.id);
      admitted=await client.beginSourceIntake(input,signal);
    }
    lease();
    if(recovery&&(!admitted.readOnlyRecovery||Object.keys(input.readOnlyRecovery).some(key=>admitted.readOnlyRecovery[key]!==input.readOnlyRecovery[key])
      ||admitted.readOnlyRecovery.replyOnly!==true))fail('ASSISTANT_INTAKE_REVIEW_REQUIRED');
    if(admitted.state!=='leased'||admitted.threadId!==row.thread_id||Date.parse(admitted.leaseExpiresAt)<=now())fail('ASSISTANT_INTAKE_REVIEW_REQUIRED');
    if(recovery&&admitted.readConfirmed!==false)fail('ASSISTANT_INTAKE_REVIEW_REQUIRED');
    const remaining=Math.min(30*60_000,Date.parse(admitted.leaseExpiresAt)-now());
    if(!Number.isSafeInteger(remaining)||remaining<100)fail('ASSISTANT_INTAKE_REVIEW_REQUIRED');
    execution=assistantExecutionConfiguration(admitted.execution);
    const pass=intakePassFor(row);
    await passHost.activatePass(pass);
    let started=false,watching=false,cancelledOutcome=null;
    const settleOwnedCancellation=async()=>{
      // The native CLI adapter may reject immediately after requesting kill;
      // that promise alone is not proof of child/turn termination. Reconcile
      // the original marker with the independent outer signal before release.
      // Before the synchronous durable start CAS there is no model invocation;
      // a cancelled preparation can close without inventing a turn marker.
      if(started&&!await nativeIntakeStopped(inbox.ownerIntake(row.id),signal,pass,cancelledOutcome)){
        if(started&&inbox.ownerIntake(row.id).state==='started')inbox.uncertainOwnerIntake(row.id);
        return blockedIntake();
      }
      await settleIntake(inbox.ownerIntake(row.id),cancelledOutcome,signal);
      return {state:'cancelled',kind:'source_intake'};
    };
    const controller=new AbortController(),combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
    // Sample ONE budget from this NEW native lease. The old attempt is never
    // renewed. Fifteen minutes was shorter than the unchanged 600s+600s company
    // preparation and masked its later terminal result. An absolute timer and
    // the original native lease bound this observer; polling never extends it.
    const leaseTimer=setTimeout(()=>controller.abort(),Math.max(0,Math.min(remaining,Date.parse(admitted.leaseExpiresAt)-now())));leaseTimer.unref?.();
    const watch=setInterval(()=>{if(watching)return;watching=true;
      void client.readSourceIntake(intakeLocator(row),combined).then(value=>{
        // Explicit native cancellation is the one closed outcome that stops a
        // running intake immediately. Created/waiting/ignored still need its
        // ordinary final marker; only this positive original receipt releases
        // the pass after the exact original native terminal read-back.
        if(value.state==='cancelled'){
          if(!uuid.test(value.receiptId??''))fail('ASSISTANT_INTAKE_CHANGED');
          cancelledOutcome=value;controller.abort();
        }else if(value.state==='leased'&&Date.parse(value.leaseExpiresAt)<=now())controller.abort();
      }).catch(()=>controller.abort()).finally(()=>{watching=false;});},watchIntervalMs);
    try{
      const execute = recovery || triage || answeredAdmission ? recover : native.run;
      const result=await execute({threadId:row.thread_id,deliveryId:row.delivery_id,cwd,execution,
        intakeContext:{assistantId:identity.assistantId,companyId:row.scope.companyId,sourceId:source.id,sourceRevision:source.revision,
          intakeId:row.id,eventId:row.original_event_id,...(row.kind==='route_existing'?{intakeKind:'route_existing',eventIds:row.eventIds}:{})}}, {signal:combined,passTimeoutMs:remaining,...(recovery?{replyOnlyRecovery:true,...(recovery.technicalReplyCorrection||recovery.generationReplyCorrection?{technicalReplyCorrection:true}:{})}:{}),startInvocation:()=>{lease();inbox.startOwnerIntake(row.id);started=true;}});
      if(cancelledOutcome)return settleOwnedCancellation();
      let outcome=await client.readSourceIntake(intakeLocator(row),combined);lease();
      if(await recoverOwnerCapacity(inbox.ownerIntake(row.id),outcome,result,combined))return await passHost.readActivePass()?{state:'blocked',kind:'source_intake'}:deferredIntake(row);
      outcome=await reconcileIntakeReply(inbox.ownerIntake(row.id),outcome,combined);
      if(result.state!=='completed'||outcome.state==='leased')fail('ASSISTANT_INTAKE_REVIEW_REQUIRED');
      await settleIntake(inbox.ownerIntake(row.id),outcome,combined,result);return {state:'completed',kind:'source_intake'};
    }catch(error){
      if(cancelledOutcome)return settleOwnedCancellation();
      if(started&&inbox.ownerIntake(row.id).state==='started')inbox.uncertainOwnerIntake(row.id);
      throw error;
    }finally{clearInterval(watch);clearTimeout(leaseTimer);controller.abort();}
  };
  // Both the original invocation and recovery reconstruct exactly the same
  // structural stdin context from the immutable delivery events, never from
  // untrusted prompt text extracted by the history reader.
  const taskContextForJob=(job,mode)=>({assistantId:identity.assistantId,companyId:job.scope.companyId,taskId:job.taskId,
    ...(inbox.readDelivery(job.deliveryId).scheduled?{scheduled:true}:{}),
    ...(mode==='discussion'?{workMode:'discussion'}:{}),
    ...(job.events.some(event=>event.conversation_key)?{sourceReferences:job.events.filter(event=>event.conversation_key).map(event=>{
      const source=JSON.parse(event.event_scope_json);
      return {sourceId:source.bindingId,sourceRevision:event.route_source_revision,routeId:event.route_id,eventOrdinal:event.event_ordinal,provider:source.provider,
        accountId:source.accountId,eventId:event.event_id,eventRevision:event.event_revision,conversationKey:event.conversation_key,
        ...(inbox.sourceIntakeKind({eventKey:event.event_key,routeId:event.route_id,sourceRevision:event.route_source_revision})==='route_existing'?{intakeKind:'route_existing'}:{})};
    })}:{}),
    // Only structural question locators enter stdin; fresh read authority
    // remains bound to each original question during the task.
    ...(job.events.some(event=>event.owner_question_id)?{ownerQuestionIds:[...new Set(job.events
      .flatMap(event=>event.owner_question_id?[event.owner_question_id]:[]))]}:{})});
  const continueTerminalPass = async (job,result,signal,terminalMarkerId) => {
    const capacity=result.state==='failed'&&result.failure==='model_capacity';
    const workspaceDraft=['interrupted_workspace_draft','recovered_outcome_ready'].includes(result.state)?result.workspaceDraft:null;
    const parentRead=result.state==='interrupted_task_read'?result.taskReadParent:null;
    const readOnlyPrelude=parentRead?.technicalPrelude?.kind==='read_only_skill_guides_v2'
      ?parentRead.technicalPrelude:null;
    const archive=result.state==='named_archive_saved'?result.namedArchiveSettled:null;
    const ownedHistory=workspaceDraft||parentRead||archive;
    if(job.kind!=='task'||result.state!=='completed'&&!capacity&&!ownedHistory||!uuid.test(result.turnId??'')||!passHost?.continuePass)
      fail('ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED');
    if(capacity){
      const waiting=inbox.observeModelCapacity(job.deliveryId,{turnId:result.turnId,markerId:terminalMarkerId});
      // Persistent clock, not sleep: the signed worker can exit while source
      // polling/health continue. A restart cannot reset the wait or retry cap.
      if(now()<waiting.nextAt)return true;
    }
    const saved=validateAssistantActivePass(await passHost.readActivePass(),identity);
    const recheck=async (ownedSignal=signal)=>{
      lease();
      ownedSignal.throwIfAborted();
      if(saved.deliveryId!==job.deliveryId||saved.taskId!==job.taskId||saved.companyId!==job.scope.companyId
        ||!isDeepStrictEqual(saved,await passHost.readActivePass()))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      let execution;
      if(!await authorize({scope:job.scope,taskId:job.taskId},ownedSignal,{job,allowTaskDone:!parentRead&&!workspaceDraft?.namedArchive&&!archive,captureExecution:value=>{execution=value;}}))
        fail('ASSISTANT_COORDINATOR_TASK_STOPPED');
      return assistantExecutionConfiguration(execution);
    };
    const execution=await recheck(),live=await client.readTaskPass({companyId:saved.companyId,taskId:saved.taskId,passId:saved.passId},signal);
    if(live.state==='closed'||!sameReconciliationScope(saved,live)||live.deliveryId!==saved.deliveryId||live.threadId!==saved.threadId||live.bindingId!==saved.bindingId
      ||live.bindingRevision!==saved.bindingRevision||JSON.stringify(live.execution)!==JSON.stringify(execution))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
    const retained=inbox.readPassContinuation(job.deliveryId);
    const recoveredOutcome=workspaceDraft?.recoveredOutcome;
    const postArchive=Boolean(retained?.namedArchiveSettled&&retained.started&&result.state==='completed'&&!ownedHistory);
    // An interrupted snapshot alone is never a terminal receipt. Wait for the
    // exact prior lease to expire. An event-free scheduled root requires its
    // own complete native read witness and cannot borrow another turn as parent.
    const independentSave=workspaceDraft?.portableFinish||workspaceDraft?.localDraft;
    const localFinalization=isAssistantLocalDraftFinalization(retained?.workspaceDraft,workspaceDraft);
    if(workspaceDraft&&(!retained&&!independentSave||retained?.workspaceDraft&&retained.started&&!localFinalization&&!recoveredOutcome||live.workMode!=='task'
      ||job.events.some(event=>event.conversation_key)
      ||(!retained?.workspaceDraft||localFinalization)&&(live.state!=='review_required'||Date.parse(live.leaseExpiresAt)>now())))return true;
    if(recoveredOutcome&&(!inbox.readDelivery(job.deliveryId).scheduled||job.events.length
      ||inbox.taskState(job.scope,job.taskId)?.state!=='accepted'
      ||retained?.started&&(retained.reviewId!==(recoveredOutcome.plan.retryFromReviewId??recoveredOutcome.plan.saveReviewId)
        ||live.state!=='review_required'||Date.parse(live.leaseExpiresAt)>now())))return true;
    if(parentRead&&((parentRead.intermediateDraft
      ?terminalMarkerId!==job.deliveryId||job.events.some(event=>event.conversation_key)
        ||retained&&!retained.taskReadParent?.intermediateDraft
      :parentRead.initialScheduled
        ?job.events.length>0||!inbox.readDelivery(job.deliveryId).scheduled||terminalMarkerId!==job.deliveryId
      :!retained||job.events.some(event=>event.conversation_key||event.owner_question_id))
      ||retained?.capacity||retained?.workspaceDraft||live.workMode!=='task'
      ||inbox.taskState(job.scope,job.taskId)?.state!=='accepted'
      ||retained?.taskReadParent&&retained.started
      ||!retained?.taskReadParent&&(live.state!=='review_required'||Date.parse(live.leaseExpiresAt)>now())))return true;
    const assertPendingOutcome=async ownedSignal=>{
      const pending=await client.readBusinessOutcome({assistantId:saved.assistantId,deviceId:saved.deviceId,
        companyId:saved.companyId,taskId:saved.taskId,bindingId:saved.bindingId,bindingRevision:saved.bindingRevision,
        deliveryId:saved.deliveryId,threadId:saved.threadId},ownedSignal);
      lease();
      if(pending?.schemaVersion!==1||pending.state!=='pending'||Object.keys(pending).sort().join(',')!=='schemaVersion,state')
        fail('ASSISTANT_PASS_REVIEW_REQUIRED');
    };
    if(archive&&(!retained||!retained.workspaceDraft?.namedArchive&&!retained.namedArchiveSettled
      ||retained.workspaceDraft?.namedArchive&&!retained.started||retained.namedArchiveSettled&&retained.started
      ||live.workMode!=='task'||job.events.some(event=>event.conversation_key||event.owner_question_id)
      ||inbox.taskState(job.scope,job.taskId)?.state!=='accepted'))return true;
    if(postArchive&&(live.workMode!=='task'||job.events.some(event=>event.conversation_key||event.owner_question_id)
      ||inbox.taskState(job.scope,job.taskId)?.state!=='accepted'))return true;
    const saveWithIndependentOutcomeCheck=workspaceDraft?.namedArchive||workspaceDraft?.retainedHandoff||independentSave||recoveredOutcome;
    if(parentRead||saveWithIndependentOutcomeCheck||archive||postArchive)await assertPendingOutcome(signal);
    if(readOnlyPrelude&&await verifyReadOnlyPrelude?.(saved,readOnlyPrelude,signal)!==true)return true;
    // Do not consume another continuation intent/lease while the actual native
    // client has no usable hooks. Production reads its current task folder;
    // this is a budget/preflight witness only, not backend or observed proof.
    const prerequisites=typeof native.readPrerequisites==='function'
      ?await native.readPrerequisites(await workspaceForTask({origin:job.scope.origin,assistantId:identity.assistantId,
        companyId:job.scope.companyId,taskId:job.taskId}),{signal}):null;
    if(typeof native.readPrerequisites==='function'&&(!prerequisites||typeof prerequisites.fingerprint!=='string'
      ||!/^[0-9a-f]{64}$/u.test(prerequisites.fingerprint)))fail('ASSISTANT_COORDINATOR_SETUP_REQUIRED');
    // Native completion is not task success. After the ordinary post-archive
    // turn, wait for an actual verified repair before generic reconciliation;
    // the journal checks this again atomically when appending the new marker.
    if(postArchive&&(!prerequisites||!inbox.readPassContinuationPrerequisite(job.deliveryId)
      ||inbox.readPassContinuationPrerequisite(job.deliveryId)===prerequisites.fingerprint))return true;
    lease();await recheck();
    let intent=inbox.readPassContinuation(job.deliveryId);
    // A positively completed continuation without business material may inspect
    // the task again under a NEW bounded marker, never replay the old turn.
    if(!intent||intent.started){
      try{
        intent=inbox.preparePassContinuation(job.deliveryId,{passId:saved.passId,
          expectedLeaseRevision:live.leaseRevision,terminalTurnId:result.turnId,terminalMarkerId,
          ...(prerequisites?{prerequisiteKey:prerequisites.fingerprint}:{}),...(capacity?{capacity:true}:{}),...(workspaceDraft?{workspaceDraft}:{}),
          ...(parentRead?{taskReadParent:parentRead}:{}),...(archive?{namedArchiveSettled:archive}:{})});
      }catch(error){
        // The exact completed turn has no business receipt and the journal
        // cannot give it another marker. Only technical retirement may free
        // the device. A conflicting start or a missing receipt is never a limit.
        if(error?.code!=='ASSISTANT_INBOX_CONTINUATION_LIMIT'||result.state!=='completed'||!intent?.started)throw error;
        return !await retireInterruptedWriter(job,saved,saved.threadId,signal,intent,result);
      }
    }
    if(intent.passId!==saved.passId||intent.terminalTurnId!==result.turnId
      ||JSON.stringify(intent.workspaceDraft??null)!==JSON.stringify(workspaceDraft)
      ||JSON.stringify(intent.taskReadParent??null)!==JSON.stringify(parentRead)
      ||JSON.stringify(intent.namedArchiveSettled??null)!==JSON.stringify(archive))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
    const request={companyId:saved.companyId,taskId:saved.taskId,passId:saved.passId,expectedLeaseRevision:intent.expectedLeaseRevision,
      clientRequestId:intent.clientRequestId,terminalTurnId:intent.terminalTurnId,
      ...(intent.taskReadParent?.technicalPrelude?{technicalPrelude:intent.taskReadParent.technicalPrelude}:{}),
      ...(intent.taskReadParent?.intermediateDraft?{intermediateDraft:intent.taskReadParent.intermediateDraft}:{}),
      ...(intent.workspaceDraft?.retainedHandoff?{retainedFinish:intent.workspaceDraft.retainedHandoff.locators}:{}),
      ...(intent.workspaceDraft?.portableFinish?{portableFinish:intent.workspaceDraft.portableFinish}:{}),
      ...(intent.workspaceDraft?.localDraft?{localDraft:intent.workspaceDraft.localDraft.basis}:{}),
      ...(recoveredOutcome?{recoveredOutcome:recoveredOutcome.plan}:{})};
    let review=await passHost.continuePass({...request,automatic:true,continuation:intent.reviewId?'read':'review',
      ...(intent.reviewId?{reviewId:intent.reviewId}:{})},saved,signal);
    const validateReview=()=>{
      if(!review.pass||!sameReconciliationScope(saved,review.pass)
        ||saved.retiredReconcile&&review.schemaVersion!==2
        ||parentRead?.intermediateDraft&&review.schemaVersion!==6||request.localDraft&&review.schemaVersion!==7
        ||recoveredOutcome&&review.schemaVersion!==8)
        fail('ASSISTANT_PASS_REVIEW_REQUIRED');
    };
    validateReview();
    // A former runtime may have left a purely technical owner question. Ask
    // the SAME native ledger to migrate only that pending intent; its UUID and
    // original native-start fence survive, including an expired pending prompt.
    // Native migration still refuses an explicit decline/Other decision.
    if(review.schemaVersion===1&&['waiting_owner','expired','approved'].includes(review.state)&&!intent.resumeAttempted){
      review=await passHost.continuePass({...request,automatic:true,continuation:'review'},saved,signal);
      validateReview();
    }
    lease();await recheck();
    if(!intent.reviewId)intent=inbox.updatePassContinuation(job.deliveryId,intent.clientRequestId,{reviewId:review.reviewId});
    if(review.reviewId!==intent.reviewId||review.invocationId!==intent.reviewId)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
    const resume=async ownedSignal=>{
      // Re-read under the same native writer. The server also checks this
      // absence in the existing renewal CAS; neither check replays work.
      if(parentRead||saveWithIndependentOutcomeCheck||archive||postArchive)await assertPendingOutcome(ownedSignal);
      if(readOnlyPrelude&&await verifyReadOnlyPrelude?.(saved,readOnlyPrelude,ownedSignal)!==true)
        fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      // A generic pre-receipt checkpoint success never identifies its bytes
      // by itself. The same local Git witness must still hold under the writer.
      if(parentRead?.intermediateDraft?.retainedLocalCheckpoint
        &&await verifyRetainedLocalCheckpoint?.(saved,parentRead.intermediateDraft,ownedSignal)!==true)
        fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      if(workspaceDraft?.localDraft){
        const {basis,replacements,retainedArtifacts}=workspaceDraft.localDraft;
        if(await inspectLocalDraft?.(saved,basis,replacements,ownedSignal,retainedArtifacts)!==basis.deltaSha256)
          fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      }
      if(recoveredOutcome?.plan.evidence.providerEffect
        &&await verifyRecoveredProviderOutcome?.(saved,recoveredOutcome.plan.evidence,ownedSignal)!==true)
        fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      lease();ownedSignal.throwIfAborted();
      if(review.state==='approved'&&!intent.resumeAttempted){
        // Persist before HTTP. A lost response is resolved ONLY by the read
        // branch; it cannot repeat the renewal or native model invocation.
        intent=inbox.updatePassContinuation(job.deliveryId,intent.clientRequestId,{resumeAttempted:true});
        review=await passHost.continuePass({...request,automatic:true,continuation:'resume',reviewId:intent.reviewId},saved,ownedSignal);
        lease();await recheck(ownedSignal);
        validateReview();
      }
      if(review.state!=='resumed')return null;
      if(!intent.resumeAttempted||review.pass.state!=='leased'||Date.parse(review.pass.leaseExpiresAt)<=now()
        ||review.pass.leaseRevision<review.resumed.leaseRevision||review.resumed.leaseRevision!==intent.expectedLeaseRevision+1
        ||review.pass.passId!==saved.passId||review.pass.deliveryId!==saved.deliveryId||review.pass.threadId!==saved.threadId
        ||review.pass.bindingId!==saved.bindingId||review.pass.bindingRevision!==saved.bindingRevision
        ||JSON.stringify(review.pass.execution)!==JSON.stringify(execution))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      if(!intent.resumed)intent=inbox.updatePassContinuation(job.deliveryId,intent.clientRequestId,{resumed:true});
      return intent;
    };
    if(review.state!=='resumed'&&(review.state!=='approved'||intent.resumeAttempted))return true;
    if(await native.ready(identity,signal)!==true)fail('ASSISTANT_COORDINATOR_SETUP_REQUIRED');
    // Review reserves a marker only. Both ordinary and restricted recoveries
    // renew inside the existing before-start callback of the exclusive
    // App Server writer. A busy chat cannot spend the renewal or start bit.
    const continuationResult=await perform(job,signal,intent,resume);
    // A restricted save still needs accepted read-back on its next tick.
    return continuationResult.state==='archive_settlement'||continuationResult.state==='portable_finish_settlement';
  };
  const continueCapacityProvision = async (job,result,signal,marker) => {
    const waiting=inbox.observeModelCapacity(job.deliveryId,{turnId:result.turnId,markerId:marker});
    if(now()<waiting.nextAt)return true;
    // Tool-free READY has no business pass to renew. Keep the SAME provision,
    // task claim and UUID; only its new marker gets a local one-use fence.
    let intent=inbox.readPassContinuation(job.deliveryId);
    if(!intent||intent.started)intent=inbox.preparePassContinuation(job.deliveryId,{passId:null,expectedLeaseRevision:0,
      terminalTurnId:result.turnId,terminalMarkerId:marker,prerequisiteKey:'0'.repeat(64),capacity:true});
    if(!intent.capacity||intent.passId!==null||intent.terminalTurnId!==result.turnId)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
    if(!intent.reviewId)intent=inbox.updatePassContinuation(job.deliveryId,intent.clientRequestId,{reviewId:randomUUID(),resumeAttempted:true,resumed:true});
    await perform(job,signal,intent);return false;
  };
  /** Recover only a technical first-chat failure. The native host cannot
   * begin a business pass before the original claim has a registered thread.
   * Keep that exact claim and old start; a separate marker can obtain one
   * tool-free READY after two exact native not-loaded refusals. */
  const recoverTaskProvision = async (job,retained,signal) => {
    const claim = async (settledThread=null) => {
      lease();
      const plan=findSchedule(job.scope,job.taskId);
      if(!passHost||await passHost.readActivePass()||plan&&plan.threadId!==settledThread
        ||!inbox.readTaskProvisionRecovery(job.deliveryId).eligible)return null;
      let execution,binding;
      if(!await authorize({scope:job.scope,taskId:job.taskId},signal,{job,captureBinding:value=>{binding=value;},
        captureExecution:value=>{execution=value;}})||binding.hostState!=='this_device')return null;
      // This is the existing exact same-id host claim. 'this_device' is
      // independently read first; the native CAS rejects competing provision
      // IDs/devices. Only the already completed SAME marker may reconcile a
      // partially registered result after a crash; no registered thread may
      // authorize another native start.
      const host=await client.claimTaskHost({companyId:job.scope.companyId,taskId:job.taskId,
        bindingId:binding.id,bindingRevision:binding.revision,provisionId:job.deliveryId},signal);
      lease();
      if(host.bindingId!==binding.id||host.provisionId!==job.deliveryId||host.threadId!==null&&host.threadId!==settledThread
        ||!inbox.readTaskProvisionRecovery(job.deliveryId).eligible||await passHost.readActivePass())return null;
      lease();
      return {bindingId:binding.id,revision:binding.revision,execution};
    };
    const settle=async (result,threadId)=>{
      if(result.state!=='completed'||!uuid.test(result.turnId??'')
        ||result.receipt!==`codex:${threadId}:${result.turnId}`||!await claim(threadId))return true;
      registerChat(job,threadId);
      await commitCompletion(job,threadId,result.receipt,signal);
      // A technical READY does not clear a dispatch warning as business
      // recovery. Only an actual task pass and its accepted result can do so.
      return false;
    };
    if(retained?.started){
      // A lost start response is never retried, even if no thread was saved.
      if(!retained.threadId)return true;
      const result=await native.readDelivery(retained.threadId,retained.markerId,{signal,taskProvisionRecovery:true});lease();
      return settle(result,retained.threadId);
    }
    if(typeof native.readUnmaterializedTaskProvision!=='function')return true;
    const verify=async()=>{
      const evidence=await claim();
      if(!evidence||await native.readUnmaterializedTaskProvision(job.threadId,{signal})!==true)return null;
      lease();return evidence;
    };
    const evidence=await verify();
    if(!evidence||await native.ready(identity,signal)!==true)return true;
    lease();
    const cwd=await workspaceForTask(scopeFor(job.scope,job.taskId));
    const intent=inbox.prepareTaskProvisionRecovery(job.deliveryId);
    const result=await native.provision({deliveryId:intent.markerId,cwd,execution:evidence.execution},{
      signal,chatKind:'task',taskProvisionRecovery:true,
      beforeInvocation:async()=>{
        const current=await verify();
        if(!current||JSON.stringify(current)!==JSON.stringify(evidence))
          fail('ASSISTANT_COORDINATOR_PROVISION_REVIEW_REQUIRED');
      },
      startInvocation:()=>{lease();inbox.startTaskProvisionRecovery(job.deliveryId,intent.markerId);},
      onThreadStarted:threadId=>{lease();inbox.bindTaskProvisionRecovery(job.deliveryId,intent.markerId,threadId);},
    });
    lease();
    const final=inbox.readTaskProvisionRecovery(job.deliveryId).intent;
    if(!final?.started||final.markerId!==intent.markerId||!final.threadId||result.threadId!==final.threadId)return true;
    return settle(result,final.threadId);
  };
  // The live invocation and a later coordinator use the same exact native
  // read-back. A restart after the save must never reopen or submit the Run
  // just to recover the receipt. The original business fence is independent.
  const readWorkspaceSave = async (pass,workspaceDraft,markerId,turnId,signal) => {
    const {portableFinish,localDraft}=workspaceDraft;
    const {deltaSha256:_localDelta,historicalSkillReleases:_legacy,...localDraftBasis}=localDraft?.basis??{};
    const save=await native.readDelivery(pass.threadId,markerId,{signal,
      [localDraft?'acceptedLocalDraft':'acceptedPortableFinish']:{
        taskPass:{companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId},
        receipt:localDraft?localDraftBasis:portableFinish}});lease();
    return save.state==='portable_finish_saved'&&save.turnId===turnId
      &&typeof save.acceptedHead==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(save.acceptedHead)
      &&(!portableFinish||save.acceptedHead===portableFinish.draftHead)?save.acceptedHead:null;
  };
  const verifyRootProviderOutcome=async(pass,evidence,proof,signal)=>{
    // This bridge receives only the private projection of the exact native
    // history. Neither the backend lease nor SQLite receives provider hashes
    // in the root evidence. The existing verifier still checks accepted bytes.
    const root=evidence?.rootDelivery;
    return root?.sourceMarkerId===pass.deliveryId&&proof?.kind==='outbound_delivery'
      &&proof.sourceMarkerId===root.sourceMarkerId&&proof.sourceTurnId===root.sourceTurnId
      &&await verifyRecoveredProviderOutcome?.(pass,{...evidence,providerEffect:proof},signal)===true;
  };
  const observeRecoveredOutcome = async (job,pass,continuation,saveTurnId,acceptedHead,signal) => {
    if(!inbox.readDelivery(job.deliveryId).scheduled||job.events.length
      ||typeof client.readTaskRecoveredOutcomeEvidence!=='function')return null;
    // A save turn may have completed while its renewed pass still owns the
    // device. Observe only after that exact lease expires. This lookup does
    // not renew it or accept later work on a different binding or thread.
    const locator={companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId};
    const live=await client.readTaskPass(locator,signal);lease();
    if(live.state!=='review_required'||live.workMode!=='task'||!(Date.parse(live.leaseExpiresAt)<=now())
      ||live.leaseRevision!==continuation.expectedLeaseRevision+1||live.bindingId!==pass.bindingId
      ||live.bindingRevision!==pass.bindingRevision||live.threadId!==pass.threadId||live.deliveryId!==pass.deliveryId)return null;
    const {portableFinish,localDraft}=continuation.workspaceDraft;
    const sourceMarkerId=continuation.terminalMarkerId===job.deliveryId?undefined:continuation.terminalMarkerId;
    if(sourceMarkerId&&!localDraft)return null;
    const {deltaSha256:_localDelta,historicalSkillReleases:_legacy,...basis}=localDraft?.basis??{};
    const selection={deliveryId:job.deliveryId,originalTurnId:continuation.terminalTurnId,saveMarkerId:continuation.reviewId,
      saveTurnId,taskPass:locator,mode:localDraft?'local_draft':'portable_draft',receipt:localDraft?basis:portableFinish,
      ...(sourceMarkerId?{sourceMarkerId}:localDraft&&verifyRecoveredProviderOutcome?{assistantId:identity.assistantId}:{})};
    const nativeResult=await native.readDelivery(pass.threadId,continuation.reviewId,{signal,recoveredWorkspaceOutcome:selection});lease();
    const evidence=nativeResult.evidence;
    if(nativeResult.state!=='recovered_outcome_observed'||nativeResult.turnId!==saveTurnId
      ||evidence?.acceptedHead!==acceptedHead||evidence.workspaceId!==continuation.workspaceDraft.workspaceId
      ||evidence.runId!==continuation.workspaceDraft.runId)return null;
    if(sourceMarkerId&&!evidence.localResult&&(!evidence.providerEffect||evidence.providerEffect.sourceMarkerId!==sourceMarkerId
      ||await verifyRecoveredProviderOutcome?.(pass,evidence,signal)!==true))return null;
    if(evidence.localResult&&(!localDraft||evidence.localResult.sourceMarkerId!==(sourceMarkerId??job.deliveryId)
      ||evidence.localResult.sourceTurnId!==selection.originalTurnId
      ||!isDeepStrictEqual(nativeResult.localResultArtifacts,localDraft.retainedArtifacts??[])
      ||await verifyRecoveredProviderOutcome?.(pass,{...evidence,localResultArtifacts:nativeResult.localResultArtifacts},signal)!==true))
      return null;
    if(evidence.rootDelivery){
      const proof=nativeResult.rootDeliveryProof;
      if(sourceMarkerId||!localDraft?.retainedArtifacts?.some(artifact=>isDeepStrictEqual(artifact,proof?.artifact))
        ||!await verifyRootProviderOutcome(pass,evidence,proof,signal))return null;
    }
    const schedule=await client.readTaskRecoveredOutcomeEvidence({...locator,expectedLeaseRevision:live.leaseRevision,...evidence},signal);lease();
    return schedule?{workspaceId:evidence.workspaceId,runId:evidence.runId,acceptedHead,
      recoveredOutcome:{plan:{saveReviewId:continuation.reviewId,evidence,schedule},
        originalTurnId:selection.originalTurnId,mode:selection.mode,receipt:selection.receipt}}:null;
  };
  const observePendingOutcomeConfirmation = async (job,pass,continuation,terminalTurnId,signal) => {
    const draft=continuation.workspaceDraft, previous=draft.recoveredOutcome;
    const {plan,originalTurnId,mode,receipt}=previous;
    if(plan.retryFromReviewId||continuation.terminalMarkerId!==plan.saveReviewId
      ||!inbox.readDelivery(job.deliveryId).scheduled||job.events.length
      ||typeof client.readTaskRecoveredOutcomeEvidence!=='function')return null;
    const locator={companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId};
    const live=await client.readTaskPass(locator,signal);lease();
    if(live.state!=='review_required'||live.workMode!=='task'||Date.parse(live.leaseExpiresAt)>now()
      ||live.leaseRevision!==continuation.expectedLeaseRevision+1||live.bindingId!==pass.bindingId
      ||live.bindingRevision!==pass.bindingRevision||live.threadId!==pass.threadId||live.deliveryId!==pass.deliveryId)return null;
    // Read the failed confirmation AND both original prerequisite turns. The
    // expired native lease and missing outcome are checked again under CAS,
    // so this successor cannot turn an ambiguous external write into replay.
    const {rootDelivery,providerEffect}=plan.evidence;
    const selection={deliveryId:job.deliveryId,originalTurnId,saveMarkerId:plan.saveReviewId,saveTurnId:continuation.terminalTurnId,
      taskPass:locator,mode,receipt,...(providerEffect||rootDelivery?{sourceMarkerId:(providerEffect??rootDelivery).sourceMarkerId}:{}),
      ...(rootDelivery?{assistantId:identity.assistantId}:{}),
      retry:{plan,retryFromReviewId:continuation.reviewId,terminalTurnId}};
    const result=await native.readDelivery(pass.threadId,continuation.reviewId,{signal,recoveredWorkspaceOutcome:selection});lease();
    if(result.state!=='recovered_outcome_observed'||result.turnId!==terminalTurnId
      ||!isDeepStrictEqual(result.evidence,plan.evidence))return null;
    if(rootDelivery&&!await verifyRootProviderOutcome(pass,result.evidence,result.rootDeliveryProof,signal))return null;
    const schedule=await client.readTaskRecoveredOutcomeEvidence({...locator,expectedLeaseRevision:live.leaseRevision,...plan.evidence},signal);lease();
    if(!isDeepStrictEqual(schedule,plan.schedule))return null;
    return {...draft,recoveredOutcome:{...previous,saveTurnId:selection.saveTurnId,
      plan:{...plan,retryFromReviewId:continuation.reviewId}}};
  };
  const releaseRetiredWriter = async (job,saved,signal,confirmed=null) => {
    if(job.kind!=='task')return false;
    const recorded=inbox.readRetiredTaskWriter(job.deliveryId);
    const receipt=confirmed??recorded?.receipt;
    if(!receipt)return false;
    const plan=findSchedule(job.scope,job.taskId);
    if(confirmed&&(!saved||recorded&&!isDeepStrictEqual(receipt,recorded.receipt)))fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
    if(!passHost||typeof passHost.releaseRetiredTaskPass!=='function'
      ||receipt.assistantId!==identity.assistantId||receipt.deviceId!==identity.deviceId||job.scope.origin!==identity.origin
      ||plan?.threadId!==receipt.threadId||saved&&['companyId','taskId','passId','bindingId','bindingRevision','deliveryId','threadId']
        .some(key=>saved[key]!==receipt[key]))fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
    if(recorded?.released&&!saved)return true;
    // The persisted positive retirement is separate from the business
    // outcome. Recheck the exact server fence before clearing the old key.
    // An outage or changed pass keeps the device blocked, including after
    // a crash that removed the key before marking this SQLite cell released.
    const live=await client.readTaskPass({companyId:receipt.companyId,taskId:receipt.taskId,passId:receipt.passId},signal);
    lease();signal.throwIfAborted();
    if(live?.state!=='closed'||saved&&(!isDeepStrictEqual(live.retiredScheduled,saved.retiredScheduled)
      ||!isDeepStrictEqual(live.retiredReconcile,saved.retiredReconcile)||live.notificationId!==saved.notificationId)
      ||live.retiredAnswer!==undefined&&(live.workMode!=='task'||live.retiredReconcile!==undefined)
      ||['passId','bindingId','bindingRevision','deliveryId','threadId','leaseRevision']
      .some(key=>live[key]!==receipt[key])||!isDeepStrictEqual(await passHost.readActivePass(),saved))
      fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
    lease();signal.throwIfAborted();
    // The native closed-pass read binds a second retirement to its existing
    // owner notification. Journal that proof before deleting the local key.
    // Losing this read retains the original retirement intent for exact retry.
    // A crash may already have erased the protected key. In that case match
    // the fresh closed server's selectors to the persisted delivery as well.
    const closed=saved??{...receipt,...(live.retiredReconcile?{retiredReconcile:live.retiredReconcile,
      notificationId:live.notificationId,retiredScheduled:live.retiredScheduled}:{})};
    inbox.recordRetiredTaskWriter(closed,receipt,live.retiredAnswer);
    if(saved)await passHost.releaseRetiredTaskPass(receipt);
    lease();signal.throwIfAborted();
    if(await passHost.readActivePass()!==null)fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
    inbox.releaseRetiredTaskWriter(job.deliveryId,receipt);
    return true;
  };
  const finishWriterRetirement = async (job,saved,response,signal) => {
    if(response?.state!=='retired')return false;
    return releaseRetiredWriter(job,saved,signal,validateAssistantTaskWriterRetirement(response.receipt));
  };
  const recoverWriterRetirement = async (job,saved,attempt,signal) => {
    if(!saved||saved.passId!==attempt.passId||saved.deliveryId!==job.deliveryId||typeof client.readTaskWriterRetirement!=='function')
      fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
    const response=await client.readTaskWriterRetirement({...saved,...attempt},signal);
    lease();signal.throwIfAborted();
    // This flag never opens a second invocation. A server which still sees
    // an eligible pass may be observing a request whose result is unknown.
    return !await finishWriterRetirement(job,saved,response,signal);
  };
  const retireInterruptedWriter = async (job,saved,threadId,signal,continued=null,result=null) => {
    if(saved?.deliveryId!==job.deliveryId||saved.threadId!==threadId||job.kind!=='task'
      ||typeof native.withWriter!=='function'||typeof client.readTaskWriterRetirement!=='function'
      ||typeof client.retireTaskWriter!=='function'||typeof passHost.releaseRetiredTaskPass!=='function')return false;
    const live=await client.readTaskPass({companyId:saved.companyId,taskId:saved.taskId,passId:saved.passId},signal);
    lease();signal.throwIfAborted();
    if(live?.state!=='review_required'||live.workMode!=='task'||!(Date.parse(live.leaseExpiresAt)<=now())
      ||['passId','bindingId','bindingRevision','deliveryId','threadId'].some(key=>live[key]!==saved[key]))return false;
    if(!sameReconciliationScope(saved,live))return false;
    // A reserved or partially resumed marker may still start. Only retire a
    // continuation after its persisted native start and an exact observation
    // of that distinct turn. The writer repeats the observation on its own RPC.
    if(continued&&(!continued.started||!continued.resumeAttempted||!continued.resumed
      ||continued.passId!==saved.passId||!uuid.test(continued.reviewId??'')
      ||live.leaseRevision<=continued.expectedLeaseRevision||!uuid.test(result?.turnId??'')
      ||result.turnId===continued.terminalTurnId||!['uncertain','failed','completed'].includes(result.state)
      ||result.state==='completed'&&result.receipt!==`codex:${threadId}:${result.turnId}`
      ||result.state==='failed'&&result.receipt!==`codex-failed:${threadId}:${result.turnId}`))return false;
    const stoppedContinuation=continued?{deliveryId:continued.reviewId,turnId:result.turnId,
      status:result.state==='uncertain'?'interrupted':result.state}:null;
    const scope={...saved,leaseRevision:live.leaseRevision,clientRequestId:randomUUID()};
    const cwd=await workspaceForTask(scopeFor(job.scope,job.taskId));
    lease();signal.throwIfAborted();
    const response=await native.withWriter(threadId,cwd,async writerSignal=>{
      if(!await verifyCurrentWriterRetirement(job,saved,scope,continued,writerSignal))return null;
      // Hold the exclusive native writer through the server CAS. If either
      // the process or HTTP is lost after this point, reopen by exact read.
      inbox.startTaskWriterRetirement(job.deliveryId,scope);
      return client.retireTaskWriter(scope,writerSignal);
    },{signal,...(stoppedContinuation?{stoppedContinuation}:{})});
    lease();signal.throwIfAborted();
    return finishWriterRetirement(job,saved,response,signal);
  };
  const verifyCurrentWriterRetirement = async (job,saved,scope,continued,signal) => {
    const read=await client.readTaskWriterRetirement(scope,signal);
    lease();signal.throwIfAborted();
    if(read?.state!=='eligible')return false;
    if(!isDeepStrictEqual(await passHost.readActivePass(),saved)
      ||!isDeepStrictEqual(inbox.readPassContinuation(job.deliveryId),continued))fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
    lease();signal.throwIfAborted();
    return true;
  };
  const releaseRetiredInspection = async (job,pass,signal) => {
    const recorded=inbox.readRetiredTaskWriter(job.deliveryId);
    if(!recorded?.released||recorded.receipt.receiptId!==pass.retiredPass.writerRetirementReceiptId
      ||typeof native.readWriterReleased!=='function')fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
    const cwd=await workspaceForTask(scopeFor(job.scope,job.taskId));
    lease();signal.throwIfAborted();
    // Even a crashed or timed-out inspection can still have a native writer.
    // Clear its signing slot only after confirming ownership is free.
    if(await native.readWriterReleased(pass.threadId,cwd,{signal})!==true) return false;
    lease();signal.throwIfAborted();
    if(!isDeepStrictEqual(await passHost.readActivePass(),pass))fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
    await passHost.releaseRetiredTaskPass(recorded.receipt);
    return true;
  };
  const confirmRetiredOutcome = async (job,recorded,signal) => {
    if(!recorded.outcomeMarker)return false;
    const {receipt}=recorded;
    const {assistantId,deviceId,companyId,taskId,bindingId,bindingRevision,deliveryId,threadId}=receipt;
    const expected={assistantId,deviceId,companyId,taskId,bindingId,bindingRevision,deliveryId,threadId};
    const read=async()=>{
      const outcome=validateAssistantPassOutcome(await client.readBusinessOutcome(expected,signal),expected);
      lease();signal.throwIfAborted();
      return outcome;
    };
    const outcome=await read();
    if(outcome.state!=='confirmed')return false;
    const cwd=await workspaceForTask(scopeFor(job.scope,taskId));
    if(await native.readWriterReleased(threadId,cwd,{signal})!==true)return false;
    let binding;
    if(!await authorize({scope:job.scope,taskId},signal,{requireModel:false,captureBinding:value=>{binding=value;}})
      ||binding?.state!=='accepted'||!isDeepStrictEqual(outcome,await read())
      ||!isDeepStrictEqual(inbox.readRetiredTaskWriter(deliveryId),recorded)
      ||await passHost.readActivePass()!==null)return false;
    lease();signal.throwIfAborted();
    if(outcome.processedSourceReferences?.length)fail('ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED');
    // Consume the original scheduled slot and the verified receipt in one
    // transaction. Leave retirement history intact. No provider or source
    // slot can be acknowledged by this accepted-material confirmation.
    inbox.completeDelivery(deliveryId,`assistant:${outcome.receiptId}:codex-writer-released:${threadId}:${deliveryId}`,
      {continuation:outcome.continuation,bindingState:binding.state},receipt.receiptId);
    await businessConfirmed();
    return true;
  };
  // Scoped read failures leave one original unresolved. Losing the device
  // lease or an ambiguous native mutation always escapes this read-only path.
  const scopedRetirementReadRefusal=error=>[403,404,409].includes(error?.status)
    ||['ASSISTANT_CODEX_READ_UNAVAILABLE','ASSISTANT_CODEX_THREAD_NOT_LOADED','ASSISTANT_CODEX_THREAD_BUSY',
      'ASSISTANT_CODEX_DELIVERY_UNCERTAIN','ASSISTANT_TRANSPORT_INVALID_RESPONSE'].includes(error?.code);
  const resolveRetiredAcceptedTask = async signal => {
    if(!passHost||typeof passHost.releaseRetiredTaskPass!=='function'
      ||typeof native.readWriterReleased!=='function'||typeof client.readTaskRetiredOutcomeEvidence!=='function')return null;
    for(const job of inbox.pendingRetiredTaskOutcomes()){
      signal.throwIfAborted();lease();
      const recorded=inbox.readRetiredTaskWriter(job.deliveryId),{receipt}=recorded;
      const {companyId,taskId,passId,threadId,bindingId,bindingRevision,receiptId}=receipt;
      if(blockedCompanies.has(companyId)||findSchedule(job.scope,taskId)?.threadId!==threadId)continue;
      const failedConfirmationMarker=recorded.outcomeMarker;
      if(failedConfirmationMarker){
        if(await confirmRetiredOutcome(job,recorded,signal))return {state:'completed',kind:'task'};
        if(recorded.outcomeRepairMarker)continue;
      }
      const locator={companyId,taskId,passId};
      let observed,selected;
      try{
        observed=await native.readDelivery(threadId,job.deliveryId,{signal,retiredAcceptedOutcome:{
          taskPass:locator,assistantId:identity.assistantId,retirementReceiptId:receiptId,
          ...(failedConfirmationMarker?{failedConfirmationMarker}:{}),
        }});
        lease();
        if(observed.state!=='retired_outcome_observed'||!uuid.test(observed.turnId??'')
          ||failedConfirmationMarker&&!uuid.test(observed.refusal?.turnId??''))continue;
        selected=await client.readTaskRetiredOutcomeEvidence(receipt,observed.evidence,signal);
      }catch(error){
        signal.throwIfAborted();lease();
        if(scopedRetirementReadRefusal(error))continue;
        throw error;
      }
      if(!selected)continue;
      // A mere missing receipt or a model error is ambiguous. A historical
      // local refusal still needs the current native accepted evidence,
      // including every exact argument on the single benign confirmation.
      if(failedConfirmationMarker&&!isDeepStrictEqual(observed.refusal.arguments,assistantRetiredOutcomeCompletion(
        observed.evidence,selected.schedule,selected.goalState,receiptId)))continue;
      let execution;
      if(!await authorize({scope:job.scope,taskId},signal,{captureExecution:value=>{execution=value;}}))continue;
      execution=assistantExecutionConfiguration(execution);
      const retiredPass={writerRetirementReceiptId:receiptId,expectedLeaseRevision:receipt.leaseRevision,outcome:observed.evidence};
      const pass=validateAssistantActivePass({schemaVersion:1,assistantId:identity.assistantId,deviceId:identity.deviceId,
        ...locator,threadId,bindingId,bindingRevision,deliveryId:job.deliveryId,retiredPass},identity);
      const cwd=await workspaceForTask(scopeFor(job.scope,taskId)),marker=randomUUID();
      lease();signal.throwIfAborted();
      if(await passHost.readActivePass()!==null)fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
      await passHost.activatePass(pass);
      try{
        await recover({threadId,deliveryId:marker,cwd,execution,taskContext:{assistantId:identity.assistantId,companyId,taskId}},{
          signal,retiredPass,requireAbsentMarker:true,
          retiredOutcome:{...selected,taskPass:locator,originalDeliveryId:job.deliveryId,originalTurnId:observed.turnId,
            ...(failedConfirmationMarker?{failedConfirmationMarker,refusal:observed.refusal}:{})},
          beforeInvocation:async ownedSignal=>{
            const live=await client.readTaskRetiredOutcomeEvidence(receipt,observed.evidence,ownedSignal);
            let currentChoice;
            if(!await authorize({scope:job.scope,taskId},ownedSignal,{captureExecution:value=>{currentChoice=value;}})
              ||!isDeepStrictEqual(assistantExecutionConfiguration(currentChoice),execution)||!isDeepStrictEqual(live,selected)
              ||!isDeepStrictEqual(await passHost.readActivePass(),pass)
              ||!isDeepStrictEqual(inbox.readRetiredTaskWriter(job.deliveryId),recorded))
              fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            lease();ownedSignal.throwIfAborted();
          },
          startInvocation:({threadId:actualThread,deliveryId:actualMarker})=>{
            lease();signal.throwIfAborted();
            if(actualThread!==threadId||actualMarker!==marker)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            inbox.startRetiredTaskOutcome(job.deliveryId,receiptId,marker,failedConfirmationMarker);
          },
        });
      }finally{
        if(!signal.aborted&&!await releaseRetiredInspection(job,pass,signal))fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
      }
      if(await confirmRetiredOutcome(job,inbox.readRetiredTaskWriter(job.deliveryId),signal))return {state:'completed',kind:'task'};
      return {state:'retired_inspection',kind:'task'};
    }
    return null;
  };
  // A real answer is a separate delivery. Inspect the entire stopped root,
  // its original workspace and the server's current question/assignment before
  // reserving that exact pending event. No recovery turn or old outcome is
  // created; only the ordinary task worker will interpret the human answer.
  const takeRetiredAnswer=async signal=>{
    if(!passHost||typeof native.readWriterReleased!=='function'||typeof client.readTaskRecoveryContext!=='function')return null;
    for(const job of inbox.pendingRetiredTaskOutcomes(true)){
      let next;
      try {
        const wake=inbox.pendingRetiredAnswer(job.deliveryId);
        if(!wake||blockedCompanies.has(job.scope.companyId))continue;
        const {receipt}=inbox.readRetiredTaskWriter(job.deliveryId);
        if(findSchedule(job.scope,job.taskId)?.threadId!==receipt.threadId)continue;
        const contextArgs={...receipt,expectedLeaseRevision:receipt.leaseRevision,writerRetirement:receipt};
        const context=await client.readTaskRecoveryContext(contextArgs,signal),basis=context?.materialBasis;
        if(!basis||context.operations?.hasMore!==false||!Array.isArray(context.operations.receipts)||context.operations.receipts.length
          ||context.draftEvidence?.intermediateDraft||context.draftEvidence?.portableFinish)continue;
        const taskPass={companyId:receipt.companyId,taskId:receipt.taskId,passId:receipt.passId};
        const select={taskPass,assistantId:identity.assistantId,retirementReceiptId:receipt.receiptId,
          questionId:wake.questionId,localDraft:context.draftEvidence?.localDraft??null};
        const observed=await native.readDelivery(receipt.threadId,job.deliveryId,{signal,retiredOwnerQuestion:select});
        if(observed.state!=='owner_question_observed'||observed.questionId!==wake.questionId||!uuid.test(observed.turnId??''))continue;
        const review={workspaceId:basis.workspaceId,acceptedHead:basis.workspaceHead,pendingOwnerCheck:{
          questionId:wake.questionId,priorReceiptId:basis.receiptId,sourceMarkerId:job.deliveryId,sourceTurnId:observed.turnId}};
        const selected=await client.readTaskRecoveryContext({...contextArgs,review,notificationId:wake.notificationId},signal);
        if(selected?.review?.questionState!=='answered'||!isDeepStrictEqual(selected.draftEvidence,context.draftEvidence)
          ||!isDeepStrictEqual(selected.materialBasis,basis)||!isDeepStrictEqual(selected.operations,context.operations))continue;
        const cwd=await workspaceForTask(scopeFor(job.scope,job.taskId));
        if(!await authorize({scope:job.scope,taskId:job.taskId},signal)
          ||await native.readWriterReleased(receipt.threadId,cwd,{signal})!==true||await passHost.readActivePass()!==null)continue;
        // A server-side empty Run can still contain meaningful uncommitted
        // local bytes. The existing full Git/index/hydration check must see its
        // exact originally accepted base, under the same task/device namespace.
        const draft=select.localDraft;
        if(draft&&(draft.workspaceId!==basis.workspaceId||draft.baseHead!==basis.workspaceHead||draft.checkpointId!==null
          ||draft.anchorHead!==draft.baseHead||await verifyReadOnlyPrelude?.(receipt,draft,signal)!==true))continue;
        lease();signal.throwIfAborted();
        next=inbox.claimRetiredAnswer(job.deliveryId,receipt.receiptId,review,wake.notificationId,draft);
      } catch(error) {
        // A denial scoped to one old task or native chat cannot suppress
        // another valid notification. Device/lease/transport errors propagate.
        signal.throwIfAborted();lease();
        if(scopedRetirementReadRefusal(error))continue;
        throw error;
      }
      if(next){
        const result=await perform(next,signal,null,null,'answer');
        if(result.state!=='not_admitted')return result;
      }
    }
    return null;
  };
  const settleEmptyReconciliation = async signal => {
    if(!passHost||typeof native.withWriter!=='function'||typeof verifyReadOnlyPrelude!=='function'
      ||typeof client.settleEmptyReconciliation!=='function')return null;
    for(const {job,original,successor} of inbox.pendingEmptyReconciliations()){
      signal.throwIfAborted();lease();
      const {scope,taskId,deliveryId}=job;
      const plan=findSchedule(scope,taskId);
      if(blockedCompanies.has(scope.companyId)||plan?.state!=='active'||plan.threadId!==original.threadId
        ||!Number.isSafeInteger(plan.nextRunAt)||plan.nextRunAt>now())continue;
      const selection={original,successor};
      try{
        if(!await authorize({scope,taskId},signal)||await passHost.readActivePass()!==null)continue;
        const observed=await native.readDelivery(original.threadId,deliveryId,{signal,emptyReconciliation:selection});
        if(observed?.state!=='empty_reconciliation'||!await verifyReadOnlyPrelude(successor,observed.material,signal))continue;
        const {material}=observed, review={...material,dueAt:plan.nextRunAt};
        const cwd=await workspaceForTask(scopeFor(scope,taskId));
        const result=await native.withWriter(original.threadId,cwd,async ownedSignal=>{
          lease();ownedSignal.throwIfAborted();
          // Repeat the checkout observation after the native writer matches
          // both turns. Read an existing receipt before every mutation so
          // a lost reply can settle the journal without another operation.
          const current=findSchedule(scope,taskId);
          if(current?.state!=='active'||current.threadId!==original.threadId||current.nextRunAt!==review.dueAt
            ||!await verifyReadOnlyPrelude(successor,material,ownedSignal))return null;
          let receipt=await client.settleEmptyReconciliation(original,successor,review,true,ownedSignal);
          if(receipt?.state==='pending'){
            lease();ownedSignal.throwIfAborted();
            receipt=await client.settleEmptyReconciliation(original,successor,review,false,ownedSignal);
          }
          return receipt;
        },{signal,emptyReconciliation:{selection,material}});
        if(result?.state!=='empty_chain_settled')continue;
        lease();signal.throwIfAborted();
        inbox.recordEmptyReconciliationSettlement(original,successor,result.receiptId);
        return {state:'retired_settled',kind:'task'};
      }catch(error){
        signal.throwIfAborted();
        if(errorCode(error)==='ASSISTANT_INBOX_CONFLICT')throw error;
        // A missing witness or unavailable writer belongs to this task. Its
        // original fences survive and other tasks retain their own dispatch.
      }
    }
    return null;
  };
  const checkpointSelection=(receipt,questionId,checkpoint,ordinary=false)=>({
    assistantId:receipt.assistantId,taskPass:{companyId:receipt.companyId,taskId:receipt.taskId,passId:receipt.passId},
    questionId,workspaceId:checkpoint.workspaceId,runId:checkpoint.runId,retirementReceiptId:receipt.receiptId,
    ...(ordinary?{ordinaryDraft:{workspaceId:checkpoint.workspaceId,runId:checkpoint.runId,
      checkpointId:checkpoint.checkpointId,draftHead:checkpoint.draftHead}}:{}),
  });
  const observeOrdinaryCheckpoint=async(receipt,answer,signal)=>{
    const input={...receipt,expectedLeaseRevision:receipt.leaseRevision,writerRetirement:receipt};
    const context=await client.readTaskRecoveryContext(input,signal);
    const basis=context?.materialBasis,draft=context?.draftEvidence?.intermediateDraft;
    if(!basis||!draft||context.draftEvidence.localDraft?.baseHead!==basis.workspaceHead||draft.workspaceId!==basis.workspaceId)return null;
    const observation=await native.readDelivery(receipt.threadId,receipt.deliveryId,{signal,
      scheduledCheckpoint:checkpointSelection(receipt,answer.questionId,draft,true)});
    if(observation?.state!=='checkpoint_observed'||!uuid.test(observation.material?.sourceTurnId??''))return null;
    const {sourceTurnId,workspaceId,runId,checkpointId,draftHead,path,beforeSha256,afterSha256}=observation.material;
    if(!isDeepStrictEqual({workspaceId,runId,checkpointId,draftHead},draft))return null;
    // The local native marker cannot certify the notification. Bind the exact
    // original answer to the same immutable draft with the closed-pass reader.
    const reviewed=await client.readTaskRecoveryContext({...input,notificationId:answer.notificationId,ordinaryDraft:true,
      review:{workspaceId,acceptedHead:basis.workspaceHead,pendingOwnerCheck:{questionId:answer.questionId,
        priorReceiptId:basis.receiptId,sourceMarkerId:receipt.deliveryId,sourceTurnId}}},signal);
    if(!isDeepStrictEqual(reviewed?.ordinaryDraft,draft))return null;
    return {review:{sourceMarkerId:receipt.deliveryId,sourceTurnId,workspaceId,runId,checkpointId,draftHead,
      previousReceiptId:basis.receiptId},path,beforeSha256,afterSha256};
  };
  const reconcileRetiredTask = async signal => {
    if(!passHost||typeof native.readWriterReleased!=='function'||typeof client.readTaskRecoveryContext!=='function')return null;
    for(const candidate of inbox.pendingReconciliationTasks()){
      signal.throwIfAborted();lease();
      const {scope,taskId,deliveryId}=candidate,plan=findSchedule(scope,taskId);
      const source=candidate.scheduled?null:inbox.readRetiredAnswer(deliveryId);
      const ordinary=candidate.scheduled||source?null:inbox.ordinaryAnswerSource(deliveryId);
      const wake=inbox.reconciliationWake(deliveryId);
      if(blockedCompanies.has(scope.companyId)||!plan)continue;
      const activeSchedule=plan.state==='active'&&Number.isSafeInteger(plan.nextRunAt);
      const due=activeSchedule&&plan.nextRunAt<=now();
      const mentions=activeSchedule&&!wake?inbox.reconciliationMentionCandidates(deliveryId):[];
      if(!candidate.scheduled&&(wake||!source?.localDraft&&!ordinary&&!mentions.length))continue;
      // Settling old technical evidence is independent of the calendar. A
      // future timer stays where it is, and an ordinary wake can use the
      // released task slot without waiting for the next day.
      const carried=source&&activeSchedule&&typeof client.settleCarriedAnswer==='function'?inbox.carriedAnswerBasis(deliveryId):null;
      if(!wake&&!due&&!carried&&!mentions.length)continue;
      const {receipt}=inbox.readRetiredTaskWriter(deliveryId);
      if(plan.threadId!==receipt.threadId)continue;
      let job;
      try {
        let retained=null;
        let selectedWake=wake,current;
        const readContext=(event,material)=>client.readTaskRecoveryContext({...receipt,expectedLeaseRevision:receipt.leaseRevision,
          writerRetirement:receipt,...(material?{scheduled:material.review}:{reconcile:true}),
          ...(event?{notificationId:event.notificationId}:{})},signal);
        try {
          if(ordinary)retained=inbox.firstScheduledMaterial(deliveryId)??await observeOrdinaryCheckpoint(receipt,ordinary,signal);
          if(source?.localDraft){
            retained=carried?.material??inbox.firstScheduledMaterial(deliveryId);
            if(!retained){
              const prior=source.request.review.pendingOwnerCheck;
              const options=checkpointSelection(receipt,prior.questionId,source.localDraft);
              const observation=await native.readDelivery(receipt.threadId,deliveryId,{signal,scheduledCheckpoint:options});
              if(observation?.state==='checkpoint_observed'){
                const {sourceTurnId,workspaceId,runId,checkpointId,draftHead,path,beforeSha256,afterSha256}=observation.material;
                retained={review:{sourceMarkerId:deliveryId,sourceTurnId,workspaceId,runId,checkpointId,draftHead,previousReceiptId:prior.priorReceiptId},
                  path,beforeSha256,afterSha256};
              }
            }
          }
        }catch(error){
          signal.throwIfAborted();lease();
          // A scoped refusal to read the old draft can leave the independent
          // owner mention eligible. A device, journal or lease failure still stops.
          if(!mentions.length||!scopedRetirementReadRefusal(error))throw error;
          retained=null;
        }
        if(retained){
          retained={...retained,review:{...retained.review,dueAt:plan.nextRunAt}};
          if(carried){
            const cwd=await workspaceForTask(scopeFor(scope,taskId));
            const ownsReleasedWriter=async()=>await native.readWriterReleased(receipt.threadId,cwd,{signal})===true
              &&await passHost.readActivePass()===null;
            if(!await authorize({scope,taskId},signal)||!await ownsReleasedWriter())continue;
            lease();signal.throwIfAborted();
            // Read back before a mutation. A previous worker may have received
            // a timeout after the server committed the same immutable receipt.
            // That case can no longer use the separate eligibility reader.
            let settlement=await client.settleCarriedAnswer(receipt,carried.previousReceiptId,retained.review,true,signal);
            if(settlement?.state==='pending'){
              const witness=await native.readDelivery(receipt.threadId,deliveryId,{signal,carriedAnswer:{
                assistantId:identity.assistantId,taskPass:{companyId:receipt.companyId,taskId,passId:receipt.passId},
                questionId:source.request.review.pendingOwnerCheck.questionId,workspaceId:retained.review.workspaceId,
                runId:retained.review.runId,retirementReceiptId:receipt.receiptId,sourceTurnId:retained.review.sourceTurnId}});
              const {path,beforeSha256,afterSha256}=retained;
              const {sourceTurnId,workspaceId,runId,checkpointId,draftHead}=retained.review;
              if(witness?.state==='carried_answer_read_only'&&isDeepStrictEqual(witness.material,{
                path,beforeSha256,afterSha256,sourceTurnId,workspaceId,runId,checkpointId,draftHead})
                &&await ownsReleasedWriter()){
                lease();signal.throwIfAborted();
                if(findSchedule(scope,taskId)?.nextRunAt!==retained.review.dueAt)continue;
                settlement=await client.settleCarriedAnswer(receipt,carried.previousReceiptId,retained.review,false,signal);
              }
            }
            if(settlement?.state==='read_only_settled'){
              lease();signal.throwIfAborted();
              inbox.recordCarriedAnswerSettlement(deliveryId,receipt.receiptId,carried.previousReceiptId,settlement.receiptId);
              return {state:'retired_settled',kind:'task'};
            }
          }
        }
        // Prefer the existing calendar admission when available. It retains
        // the independently guarded report command and the old evidence.
        // Both admission routes preserve the next regular calendar slot.
        if(retained)for(const mention of mentions){
          let observed;
          try{observed=await readContext(mention,retained);}
          catch(error){
            signal.throwIfAborted();lease();
            if(!scopedRetirementReadRefusal(error))throw error;
            continue;
          }
          if(observed?.scheduled?.eligible!==true)continue;
          selectedWake=mention;current=observed;
          retained={...retained,review:{...retained.review,dueAt:observed.scheduled.dueAt}};
          break;
        }
        // With no admitted checkpoint, a new owner request can still start
        // fresh reading. Only the exact native notification chooses that path.
        if(!current)for(const mention of mentions){
          const observed=await readContext(mention,null);
          if(observed?.reconcile?.eligible!==true||observed.reconcile.notificationId!==mention.notificationId
            ||observed.reconcile.ownerQuestionId!==undefined)continue;
          retained=null;selectedWake=mention;current=observed;break;
        }
        if(!selectedWake&&(!due||!candidate.scheduled&&!retained))continue;
        current??=await readContext(selectedWake,retained);
        // An applicable owner decision, missing authority, or an unfinished
        // Workspace stays on its existing path. Never classify old provider
        // effects by parsing model prose or infer undo from the new read.
        const permission=retained?current?.scheduled:current?.reconcile;
        if(permission?.eligible!==true||!retained&&(permission.notificationId!==selectedWake?.notificationId||permission.ownerQuestionId!==selectedWake?.questionId)
          ||!retained&&(current.draftEvidence?.intermediateDraft||current.draftEvidence?.portableFinish))continue;
        if(retained)retained={...retained,baseHead:permission.baseHead};
        const cwd=await workspaceForTask(scopeFor(scope,taskId));
        if(!await authorize({scope,taskId},signal)||await native.readWriterReleased(receipt.threadId,cwd,{signal})!==true
          ||await passHost.readActivePass()!==null)continue;
        lease();signal.throwIfAborted();
        const draft=current.draftEvidence?.localDraft;
        if(!retained&&draft&&(draft.checkpointId!==null||draft.anchorHead!==draft.baseHead||draft.baseHead!==current.materialBasis?.workspaceHead
          ||draft.workspaceId!==current.materialBasis?.workspaceId||await verifyReadOnlyPrelude?.(receipt,draft,signal)!==true))continue;
        lease();signal.throwIfAborted();
        if(retained&&findSchedule(scope,taskId)?.nextRunAt!==plan.nextRunAt)continue;
        job=inbox.claimReconciliation(deliveryId,receipt.receiptId,permission.previousReceiptId??null,selectedWake,retained);
      } catch(error){
        signal.throwIfAborted();lease();
        if(scopedRetirementReadRefusal(error))continue;
        throw error;
      }
      if(job){
        const result=await perform(job,signal,null,null,'reconcile');
        if(result.state!=='not_admitted')return result;
      }
    }
    return null;
  };
  const inspectRetiredTask = async signal => {
    if(!passHost||typeof passHost.releaseRetiredTaskPass!=='function'
      ||typeof native.readWriterReleased!=='function'||typeof client.readTaskRecoveryContext!=='function')return null;
    for(const job of inbox.pendingRetiredTaskInspections()) {
      signal.throwIfAborted();lease();
      if(blockedCompanies.has(job.scope.companyId))continue;
      const {receipt}=inbox.readRetiredTaskWriter(job.deliveryId);
      if(findSchedule(job.scope,job.taskId)?.threadId!==receipt.threadId)continue;
      const locator={companyId:receipt.companyId,taskId:job.taskId,passId:receipt.passId};
      const observeExecution=async currentSignal=>{
        const task=await client.task(locator.companyId,locator.taskId,currentSignal);
        lease();currentSignal.throwIfAborted();
        if(task.state!=='accepted'||task.id!==receipt.bindingId||task.revision!==receipt.bindingRevision
          ||task.hostState==='other_device'||task.execution?.state!=='ready')return null;
        return assistantExecutionConfiguration(task.execution.configuration);
      };
      let execution,context;
      try {
        execution=await observeExecution(signal);
        if(!execution)continue;
        context=await client.readTaskRecoveryContext({...receipt,expectedLeaseRevision:receipt.leaseRevision,
          writerRetirement:receipt},signal);
      } catch(error) {
        signal.throwIfAborted();
        emit(errorCode(error));
        continue;
      }
      if(!context)continue;
      // The retired calendar pass can expose its own checkpoint coordinates
      // for inspection. Its closed signer is read-only, even if a checkpoint
      // exists. An ordinary retired writer retains the pinned-draft route.
      const draft=inbox.readReconciliation(job.deliveryId)?.retiredScheduled
        ?undefined:context.draftEvidence?.intermediateDraft;
      const retiredPass={writerRetirementReceiptId:receipt.receiptId,expectedLeaseRevision:receipt.leaseRevision,
        ...(draft?{run:{workspaceId:draft.workspaceId,runId:draft.runId,draftHead:draft.draftHead}}:{})};
      const pass=validateAssistantActivePass({schemaVersion:1,assistantId:identity.assistantId,deviceId:identity.deviceId,
        ...locator,deliveryId:receipt.deliveryId,threadId:receipt.threadId,bindingId:receipt.bindingId,
        bindingRevision:receipt.bindingRevision,retiredPass},identity);
      const cwd=await workspaceForTask(scopeFor(job.scope,job.taskId));
      lease();signal.throwIfAborted();
      if(await passHost.readActivePass()!==null)fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
      await passHost.activatePass(pass);
      let result;
      try {
        result=await recover({threadId:pass.threadId,deliveryId:receipt.receiptId,cwd,execution,
          taskContext:{assistantId:identity.assistantId,companyId:pass.companyId,taskId:pass.taskId}},{
          signal,retiredPass,requireAbsentMarker:true,
          beforeInvocation:async ownedSignal=>{
            const current=await observeExecution(ownedSignal);
            const live=await client.readTaskPass(locator,ownedSignal);
            lease();ownedSignal.throwIfAborted();
            if(!isDeepStrictEqual(current,execution)||!matchesAssistantRetiredPass(pass,live)
              ||!isDeepStrictEqual(await passHost.readActivePass(),pass))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
          },
          startInvocation:({threadId,deliveryId})=>{
            lease();signal.throwIfAborted();
            if(threadId!==pass.threadId||deliveryId!==receipt.receiptId)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            inbox.startRetiredTaskInspection(job.deliveryId,receipt);
          },
        });
      } finally {
        if(!signal.aborted&&!await releaseRetiredInspection(job,pass,signal))
          fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
      }
      // Native termination is only observation of the technical turn. It
      // never reads a business receipt or advances the old schedule.
      if(result.state!=='completed')fail('ASSISTANT_COORDINATOR_DELIVERY_REVIEW_REQUIRED');
      return {state:'retired_inspection',kind:'task'};
    }
    return null;
  };
  const reconcile = async signal => {
    const saved=passHost?await passHost.readActivePass():null;
    if(saved) {
      const pass=validateAssistantActivePass(saved,identity);
      if(pass.kind==='source_intake')return true;
      const row=inbox.readDelivery(pass.deliveryId);
      if(row.taskId!==pass.taskId || row.scope.companyId!==pass.companyId || row.scope.assistantId!==identity.assistantId
        || row.kind!=='task') fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
      if(pass.retiredPass)return !await releaseRetiredInspection(row,pass,signal);
      if(await releaseRetiredWriter(row,saved,signal))return false;
      if(row.state==='complete') {
        // The SQLite completion was committed only after native read-back and
        // the exact backend outcome. A crash before local key removal does not
        // require observing the old turn or applying that transaction twice.
        // Keep the existing receipt format and validate its scope again with
        // the live backend before releasing the protected pass.
        const [kind,businessId,...nativeParts]=typeof row.receipt==='string'?row.receipt.split(':'):[];
        if(kind!=='assistant'||!uuid.test(businessId??'')) fail('ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED');
        const result=await completedReceipt(row,pass.threadId,nativeParts.join(':'),signal,businessId);
        await passHost.releasePass(result.outcome);
        await businessConfirmed();
      }
    }
    const [job]=inbox.incompleteDeliveries(); if(!job) return false;
    if(!saved&&await releaseRetiredWriter(job,null,signal))return false;
    const retiring=inbox.readTaskWriterRetirementAttempt(job.deliveryId);
    if(retiring)return recoverWriterRetirement(job,saved,retiring,signal);
    if(job.state==='leased') return true;
    if(!job.nativeStarted) {
      // Only the host/pass claim is uncertain. The persisted native-start bit proves
      // no CLI invocation crossed its one-use boundary; retry this same claim
      // and original provision ID, never allocate a replacement job/chat.
      if(await native.ready(identity,signal)!==true) fail('ASSISTANT_COORDINATOR_SETUP_REQUIRED');
      await perform(job,signal);return false;
    }
    const threadId=job.kind==='provision'?job.threadId:findSchedule(job.scope,job.taskId)?.threadId;
    if(!threadId) { emit('ASSISTANT_COORDINATOR_PROVISION_REVIEW_REQUIRED'); return true; }
    const recovery=job.kind==='provision'?inbox.readTaskProvisionRecovery(job.deliveryId):null;
    if(recovery?.intent?.started)return recoverTaskProvision(job,recovery.intent,signal);
    const continued=inbox.readPassContinuation(job.deliveryId);
    const maySettleCommitted=saved&&job.kind==='task'&&(!continued||continued.started||!continued.resumeAttempted&&!continued.resumed);
    if(maySettleCommitted){
      const closed=await observeReleasedTaskOutcome(job,threadId,signal);
      if(closed){
        await commitCompletion(job,threadId,closed.receipt,signal,closed.receiptId);
        notices.clear();
        return false;
      }
    }
    // A compatible server admits ordinary work after this writer is closed.
    // Use the existing exclusive writer and expired lease to release it.
    // The full old turn is unnecessary when no continuation was reserved.
    if(independentTaskPasses&&!continued&&saved&&!saved.retiredReconcile
      &&await retireInterruptedWriter(job,saved,threadId,signal))return false;
    const marker=continued?(continued.started?continued.reviewId:continued.terminalMarkerId):job.deliveryId;
    let observedDraftScope,observedRecoveryContext;
    const readRecoveryDraft=async (kind,legacy,pass,live)=>{
      const locator={...pass,expectedLeaseRevision:live.leaseRevision};
      if(typeof client.readTaskRecoveryContext==='function'){
        const key=`${pass.passId}:${live.leaseRevision}`;
        if(key!==observedDraftScope){
          observedRecoveryContext=await client.readTaskRecoveryContext({...locator,bindingId:live.bindingId,
            bindingRevision:live.bindingRevision,deliveryId:live.deliveryId,threadId:live.threadId},signal);
          lease();observedDraftScope=key;
        }
        // Keep one coherent snapshot for this observation. It locates a draft
        // only. The original native and renewal fences still select any write.
        if(observedRecoveryContext)return observedRecoveryContext.draftEvidence?.[kind]??null;
      }
      return legacy(locator,signal);
    };
    let result;
    try{result=await native.readDelivery(threadId,marker,{signal,...(job.kind==='provision'?{provision:true}:{})});}
    catch(error){
      // A generic history failure is not absence. The separate native probe
      // below accepts only the two exact not-loaded refusals for this UUID.
      if(!recovery?.eligible||error?.code!=='ASSISTANT_CODEX_READ_UNAVAILABLE')throw error;
      return recoverTaskProvision(job,recovery.intent,signal);
    }
    lease();
    if(result.state==='completed') {
      if(job.kind==='provision') registerChat(job,threadId);
      try{await commitCompletion(job,threadId,result.receipt,signal);}
      catch(error){
        if(error?.code!=='ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED')throw error;
        const savedDraft=continued?.workspaceDraft;
        if(saved&&savedDraft?.recoveredOutcome){
          // A crash before native start resumes the same intent. A started
          // attempt can only continue from a positively observed preparation
          // refusal and the still-pending native outcome of this SAME pass.
          const workspaceDraft=continued.started
            ?await observePendingOutcomeConfirmation(job,saved,continued,result.turnId,signal)
            :result.turnId===continued.terminalTurnId?savedDraft:null;
          return workspaceDraft
            ?continueTerminalPass(job,{state:'recovered_outcome_ready',turnId:result.turnId,workspaceDraft},signal,marker)
            :true;
        }
        if(saved&&continued?.started&&(savedDraft?.localDraft||savedDraft?.portableFinish)){
          const acceptedHead=await readWorkspaceSave(saved,savedDraft,marker,result.turnId,signal);
          if(acceptedHead){
            const workspaceDraft=await observeRecoveredOutcome(job,saved,continued,result.turnId,acceptedHead,signal);
            if(workspaceDraft)return continueTerminalPass(job,{state:'recovered_outcome_ready',turnId:result.turnId,workspaceDraft},signal,marker);
            emit('ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED');
          }
          return true;
        }
        const savedArchive=continued?.workspaceDraft?.namedArchive&&continued.started?continued.workspaceDraft:null;
        const retainedArchive=savedArchive??continued?.namedArchiveSettled;
        if(retainedArchive&&saved&&(!continued.namedArchiveSettled||!continued.started)){
          const {workspaceId,runId}=retainedArchive;
          const archive=await native.readDelivery(threadId,marker,{signal,acceptedNamedArchive:{
            run:{workspaceId,runId},taskPass:{companyId:saved.companyId,taskId:saved.taskId,passId:saved.passId}}});lease();
          if(archive.state==='named_archive_saved'&&archive.turnId===result.turnId)
            return continueTerminalPass(job,archive,signal,marker);
          return true;
        }
        if(continued?.workspaceDraft||continued?.taskReadParent||continued?.namedArchiveSettled&&!continued.started)return true;
        if(continued?.started&&!continued.capacity&&!continued.namedArchiveSettled
          &&inbox.readPassContinuationPrerequisite(job.deliveryId)){
          // The ordinary continuation already had its chance to recover
          // this outcome. Starting it again without a new witness just
          // renews the device-wide lease. Match the last turn under the
          // exclusive native writer and retire only after server expiry.
          // Old unkeyed hook attempts keep their existing repair path. The
          // original task, events and unknown effects stay unsettled.
          return !await retireInterruptedWriter(job,saved,threadId,signal,continued,result);
        }
        return continueTerminalPass(job,result,signal,marker);
      }
      notices.clear();
      return false;
    }
    if(maySettleCommitted){
      const closed=await observeLegacyCommittedTaskOutcome(job,threadId,marker,result,signal);
      if(closed){
        await commitCompletion(job,threadId,closed.receipt,signal,closed.receiptId);
        notices.clear();
        return false;
      }
    }
    const namedArchive=Boolean(continued?.taskReadParent?.parentMarkerId||continued?.workspaceDraft?.namedArchive);
    // A full native outcome witness can still finish the original pass.
    // Prefer that established path before reserving a save-only recovery.
    if(saved&&job.kind==='task'&&continued&&!continued.taskReadParent?.initialScheduled&&!continued.namedArchiveSettled&&!(continued.workspaceDraft&&continued.started)&&result.state==='uncertain'&&uuid.test(result.turnId??'')
      &&!job.events.some(event=>event.conversation_key||namedArchive&&event.owner_question_id)){
      const interruptedWorkspaceDraft={companyId:saved.companyId,taskId:saved.taskId,passId:saved.passId,
        ...(namedArchive?{namedArchive:true}:{})};
      const candidate=await native.readDelivery(threadId,marker,{signal,interruptedWorkspaceDraft});lease();
      if(candidate.state==='interrupted_workspace_draft'&&candidate.turnId===result.turnId)return continueTerminalPass(job,candidate,signal,marker);
    }
    if(saved&&job.kind==='task'&&result.state==='uncertain'&&uuid.test(result.turnId??'')
      &&!job.events.length&&inbox.readDelivery(job.deliveryId).scheduled&&!continued?.capacity&&!continued?.namedArchiveSettled
      &&(!continued?.workspaceDraft||continued.workspaceDraft.portableFinish&&!continued.started
        ||continued.workspaceDraft.localDraft&&continued.started)
      &&typeof client.readTaskPortableFinishEvidence==='function'){
      const pass={companyId:saved.companyId,taskId:saved.taskId,passId:saved.passId};
      const live=await client.readTaskPass(pass,signal);lease();
      if(live.bindingId!==saved.bindingId||live.bindingRevision!==saved.bindingRevision||live.threadId!==saved.threadId
        ||live.deliveryId!==saved.deliveryId||live.state==='closed')return true;
      let portableFinish=continued?.workspaceDraft?.portableFinish;
      if(!portableFinish&&live.state==='review_required'&&Date.parse(live.leaseExpiresAt)<=now()){
        // Finalizing an already opened Run has its separate terminal-task
        // authority. The ordinary recovery context requires an accepted task.
        portableFinish=await client.readTaskPortableFinishEvidence({...pass,expectedLeaseRevision:live.leaseRevision},signal);
        lease();
      }
      if(portableFinish){
        const candidate=await native.readDelivery(threadId,marker,{signal,interruptedWorkspaceDraft:{...pass,portableFinish}});lease();
        if(candidate.state!=='interrupted_portable_finish'||candidate.turnId!==result.turnId)return true;
        return continueTerminalPass(job,{state:'interrupted_workspace_draft',turnId:candidate.turnId,
          workspaceDraft:{workspaceId:portableFinish.workspaceId,runId:portableFinish.runId,finishPending:true,portableFinish}},signal,marker);
      }
    }
    let unavailableLegacyHandoff;
    if(saved&&job.kind==='task'&&continued&&result.state==='uncertain'&&uuid.test(result.turnId??'')
      &&!job.events.length&&inbox.readDelivery(job.deliveryId).scheduled
      &&(continued.started&&continued.taskReadParent?.initialScheduled&&continued.taskReadParent.technicalPrelude
        ||!continued.started&&continued.workspaceDraft?.retainedHandoff)){
      const pass={companyId:saved.companyId,taskId:saved.taskId,passId:saved.passId};
      const existing=continued.workspaceDraft?.retainedHandoff;
      let candidate;
      try{
        candidate=await native.readDelivery(threadId,marker,{signal,
          interruptedWorkspaceDraft:{...pass,retainedHandoff:true}});
      }catch(error){
        if(existing||error?.code!=='ASSISTANT_CODEX_READ_UNAVAILABLE')throw error;
        signal.throwIfAborted();
        // This was only a speculative observation. Its failure can neither
        // select a legacy handoff nor invalidate a positive, independent
        // local-delta proof for the same turn. Keep the original failure if
        // that check cannot authorize the exact save.
        unavailableLegacyHandoff=error;
      }
      lease();
      if(candidate?.state==='interrupted_retained_handoff'&&candidate.turnId===result.turnId){
        const observed=validateAssistantRetainedHandoff(candidate.proof,{selected:false});
        const live=await client.readTaskPass(pass,signal);lease();
        if(live.bindingId!==saved.bindingId||live.bindingRevision!==saved.bindingRevision||live.threadId!==saved.threadId
          ||live.deliveryId!==saved.deliveryId||live.state==='closed')return true;
        if(!existing&&(live.state!=='review_required'||Date.parse(live.leaseExpiresAt)>now()))return true;
        // Before any new marker, require independent native grant/checkpoint
        // evidence. An already reserved continuation keeps its own read-back
        // route after an ambiguous renewal, without requesting a second one.
        if(existing){
          const {checkpointId,draftHead,...previous}=existing.locators;
          if(JSON.stringify(previous)!==JSON.stringify(observed.locators))return true;
        }
        const locators=existing?.locators??await client.readTaskRetainedFinishEvidence({
          ...pass,expectedLeaseRevision:live.leaseRevision,locators:observed.locators},signal);
        lease();
        if(!locators)return true;
        const proof=validateAssistantRetainedHandoff({...observed,locators});
        if(existing&&JSON.stringify(existing)!==JSON.stringify(proof))return true;
        return continueTerminalPass(job,{state:'interrupted_workspace_draft',turnId:candidate.turnId,
          workspaceDraft:{workspaceId:locators.workspaceId,runId:locators.runId,finishPending:true,retainedHandoff:proof}},signal,marker);
      }
      // A speculative observation of legacy recovery is not a reservation.
      // No matching legacy proof leaves the next independently fenced save
      // eligible. A retained selection, changed turn or conflicting native
      // state still refuses; none authorizes switching an existing attempt.
      if(candidate&&(existing||candidate.state!=='uncertain'||candidate.turnId!==undefined&&candidate.turnId!==result.turnId))return true;
    }
    // A successfully started read continuation can later make its own
    // ordinary local edits. Use that turn's current Run, draft and bytes to
    // select the one save, regardless of what originally admitted the read
    // continuation. Neither its old witness nor this save grants task replay.
    if(saved&&job.kind==='task'&&result.state==='uncertain'&&uuid.test(result.turnId??'')
      &&!job.events.length&&inbox.readDelivery(job.deliveryId).scheduled
      &&(!continued||continued.started&&continued.taskReadParent
        ||!continued.started&&continued.workspaceDraft?.localDraft)
      &&typeof client.readTaskLocalDraftEvidence==='function'&&typeof inspectLocalDraft==='function'){
      const pass={companyId:saved.companyId,taskId:saved.taskId,passId:saved.passId};
      const live=await client.readTaskPass(pass,signal);lease();
      if(live.bindingId!==saved.bindingId||live.bindingRevision!==saved.bindingRevision||live.threadId!==saved.threadId
        ||live.deliveryId!==saved.deliveryId||live.state==='closed'||live.workMode!=='task')return true;
      const retained=continued?.workspaceDraft?.localDraft;
      const {deltaSha256:previousHash,historicalSkillReleases:previousReleases,...previousBasis}=retained?.basis??{};
      const localDraftBasis=retained?previousBasis:live.state==='review_required'&&Date.parse(live.leaseExpiresAt)<=now()
        ?await readRecoveryDraft('localDraft',client.readTaskLocalDraftEvidence,pass,live):null;
      lease();
      if(localDraftBasis){
        const candidate=await native.readDelivery(threadId,marker,{signal,interruptedWorkspaceDraft:{...pass,localDraftBasis}});
        lease();
        if(candidate.state==='interrupted_local_draft'&&candidate.turnId===result.turnId){
          const {replacements,retainedArtifacts,historicalSkillReleases}=candidate;
          const deltaSha256=await inspectLocalDraft(saved,localDraftBasis,replacements,signal,retainedArtifacts);
          lease();
          if(deltaSha256&&(!retained||deltaSha256===previousHash&&isDeepStrictEqual(retained.replacements,replacements)
            &&isDeepStrictEqual(retained.retainedArtifacts,retainedArtifacts)&&isDeepStrictEqual(previousReleases,historicalSkillReleases))){
            const {workspaceId,runId}=localDraftBasis;
            return continueTerminalPass(job,{state:'interrupted_workspace_draft',turnId:candidate.turnId,
              workspaceDraft:{workspaceId,runId,finishPending:true,localDraft:{basis:{...localDraftBasis,deltaSha256,
                ...(historicalSkillReleases?{historicalSkillReleases}:{})},replacements,...(retainedArtifacts?{retainedArtifacts}:{})}}},
            signal,marker);
          }
        }
        if(retained)return true;
      }
    }
    if(unavailableLegacyHandoff)throw unavailableLegacyHandoff;
    if(saved&&job.kind==='task'&&result.state==='uncertain'&&uuid.test(result.turnId??'')
      &&marker===job.deliveryId&&(!continued||continued.taskReadParent?.intermediateDraft&&!continued.started)
      &&!job.events.some(event=>event.conversation_key)&&typeof client.readTaskIntermediateDraftEvidence==='function'){
      const pass={companyId:saved.companyId,taskId:saved.taskId,passId:saved.passId};
      const live=await client.readTaskPass(pass,signal);lease();
      if(live.bindingId!==saved.bindingId||live.bindingRevision!==saved.bindingRevision||live.threadId!==saved.threadId
        ||live.deliveryId!==saved.deliveryId||live.state==='closed'||live.workMode!=='task')return true;
      let checkpoint=continued?.taskReadParent?.intermediateDraft;
      if(!checkpoint&&live.state==='review_required'&&Date.parse(live.leaseExpiresAt)<=now()){
        checkpoint=await readRecoveryDraft('intermediateDraft',client.readTaskIntermediateDraftEvidence,pass,live);lease();
      }
      if(checkpoint){
        const workStateContext=assistantWorkStateContext(taskContextForJob(job,live.workMode));
        const candidate=await native.readDelivery(threadId,marker,{signal,
          interruptedWorkspaceDraft:{...pass,intermediateDraft:{
            checkpoint:assistantWorkspaceCheckpointLocator(checkpoint),workStateContext}}});lease();
        if(candidate.state==='interrupted_task_checkpoint'&&candidate.turnId===result.turnId){
          const witness=validateAssistantIntermediateDraft(candidate.checkpoint);
          if(JSON.stringify(assistantWorkspaceCheckpointLocator(witness))!==JSON.stringify(assistantWorkspaceCheckpointLocator(checkpoint))
            ||continued&&JSON.stringify(witness)!==JSON.stringify(checkpoint))return true;
          if(witness.retainedLocalCheckpoint&&await verifyRetainedLocalCheckpoint?.(saved,witness,signal)!==true)return true;
          return continueTerminalPass(job,{state:'interrupted_task_read',turnId:result.turnId,
            taskReadParent:{intermediateDraft:witness}},signal,marker);
        }
        // A pending reservation for this exact checkpoint cannot switch to
        // another proof after the original native history changes.
        if(continued)return true;
      }
    }
    const scheduledRoot=!continued&&job.events.length===0&&inbox.readDelivery(job.deliveryId).scheduled;
    if(saved&&job.kind==='task'&&(continued||scheduledRoot)&&!continued?.workspaceDraft&&!continued?.namedArchiveSettled&&!continued?.capacity
      &&(!continued?.taskReadParent||!continued.started)&&result.state==='uncertain'&&uuid.test(result.turnId??'')
      &&!job.events.some(event=>event.conversation_key||event.owner_question_id)){
      const taskReadParent=continued
        ?continued.taskReadParent??{parentMarkerId:continued.terminalMarkerId,parentTurnId:continued.terminalTurnId}
        :{initialScheduled:true};
      const interruptedTaskRead={...taskReadParent,assistantId:identity.assistantId,
        taskPass:{companyId:saved.companyId,taskId:saved.taskId,passId:saved.passId}};
      const candidate=await native.readDelivery(threadId,marker,{signal,interruptedTaskRead});lease();
      if(candidate.state==='interrupted_task_read'&&candidate.turnId===result.turnId){
        // Freeze the certified prelude on the same intent; a later native
        // history read cannot substitute a different release or empty Run.
        const witness=candidate.technicalPrelude?{...taskReadParent,technicalPrelude:candidate.technicalPrelude}:taskReadParent;
        return continueTerminalPass(job,{...candidate,taskReadParent:witness},signal,marker);
      }
    }
    if(result.state==='failed'&&result.failure==='model_capacity'&&job.kind==='task'&&!continued?.workspaceDraft&&!continued?.taskReadParent&&!continued?.namedArchiveSettled)
      return continueTerminalPass(job,result,signal,marker);
    if(result.state==='failed'&&result.failure==='model_capacity'&&job.kind==='provision'&&uuid.test(result.turnId??''))
      return continueCapacityProvision(job,result,signal,marker);
    // There is no recoverable step left in this original invocation. Whether
    // Codex recorded a terminal error or lost the turn cannot establish any
    // business effect. The exclusive writer, expired lease and server CAS can
    // release the computer in either case, retaining the original task fence.
    if ((result.state === 'uncertain' || result.state === 'failed')
      && await retireInterruptedWriter(job,saved,threadId,signal,continued,result)) return false;
    if(result.state==='failed') emit('ASSISTANT_COORDINATOR_DELIVERY_REVIEW_REQUIRED');
    return true;
  };
  const perform = async (job,signal,continuation=null,resumeOwnedPass=null,freshRetiredSelection=null) => {
    const controller=new AbortController();
    const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
    let checking=false,started=false,taskPass=null,observationTimer=null,failureStage='native_claim';
    let ordinaryObservation=null;
    // Only this first attempt follows the successful transactional claim.
    // A replay after network loss has no authority to declare the pass absent.
    let beforeBegin=freshRetiredSelection!==null,beginRejected=false;
    const maxObservationMs=30*60_000;
    const armObservation=deadline=>{
      const remaining=deadline-now();
      if(!Number.isSafeInteger(remaining)||remaining<100)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      clearTimeout(observationTimer);
      observationTimer=setTimeout(()=>controller.abort(),remaining);
      observationTimer.unref?.();
      return remaining;
    };
    const checkOrdinaryLease=live=>{
      // The local timer is an additional cutoff for the one active writer.
      // Move it only for a positively observed live renewal of the SAME
      // native pass. A late response cannot revive an already expired window.
      const observed=Date.parse(live?.leaseExpiresAt);
      if(!ordinaryObservation||!taskPass||!isDeepStrictEqual(taskPass.retiredReconcile,live?.retiredReconcile)||!isDeepStrictEqual(taskPass.retiredScheduled,live?.retiredScheduled)||taskPass.retiredReconcile&&taskPass.notificationId!==live?.notificationId||live?.state!=='leased'||live.workMode!=='task'
        ||['passId','bindingId','bindingRevision','deliveryId','threadId'].some(key=>live[key]!==taskPass[key])
        ||!Number.isSafeInteger(live.leaseRevision)||live.leaseRevision<ordinaryObservation.revision
        ||!Number.isFinite(observed)||observed<=now()||ordinaryObservation.deadline<=now())
        fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      if(live.leaseRevision===ordinaryObservation.revision){
        if(observed!==ordinaryObservation.leaseExpiry)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
        return;
      }
      if(observed<=ordinaryObservation.leaseExpiry)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      const deadline=Math.min(ordinaryObservation.limit,observed);
      if(deadline!==ordinaryObservation.deadline)armObservation(deadline);
      ordinaryObservation={...ordinaryObservation,revision:live.leaseRevision,leaseExpiry:observed,deadline};
    };
    const watch=setInterval(()=>{
      if(checking) return; checking=true;
      void (async()=>{
        let watchedBinding;
        if(!await authorize({scope:job.scope,taskId:job.taskId},combined,{job,allowTaskDone:job.kind!=='provision' && started,
          captureBinding:value=>{watchedBinding=value;}})) fail('ASSISTANT_COORDINATOR_TASK_STOPPED');
        if(started) inbox.renewDelivery(job.deliveryId,{allowTaskDone:Boolean(taskPass)});
        if(taskPass && inbox.readDelivery(job.deliveryId).nativeStarted) {
          const live=await client.readTaskPass({companyId:job.scope.companyId,taskId:job.taskId,passId:taskPass.passId},combined);
          if(live.state==='closed') return;
          if(live.state!=='leased') fail('ASSISTANT_PASS_REVIEW_REQUIRED');
          combined.throwIfAborted();
          if(ordinaryObservation)checkOrdinaryLease(live);
          if(Date.parse(live.leaseExpiresAt)-now()<300_000
            &&(!ordinaryObservation||ordinaryObservation.deadline<ordinaryObservation.limit)){
            const expectedLeaseRevision=live.leaseRevision;
            const renewed=await client.renewTaskPass({companyId:job.scope.companyId,
              taskId:job.taskId,passId:taskPass.passId,expectedLeaseRevision,clientRequestId:randomUUID()},combined);
            combined.throwIfAborted();
            if(ordinaryObservation){
              if(renewed?.leaseRevision!==expectedLeaseRevision+1)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
              checkOrdinaryLease(renewed);
            }
          }
        }
      })().catch(()=>controller.abort()).finally(()=>{checking=false;});
    },watchIntervalMs);
    try {
      let execution;
      if(!await authorize({scope:job.scope,taskId:job.taskId},combined,{job,allowTaskDone:Boolean(continuation),captureExecution:value=>{execution=value;}})) fail('ASSISTANT_COORDINATOR_TASK_STOPPED');
      const cwd=await workspaceForTask(scopeFor(job.scope,job.taskId));
      if(!await authorize({scope:job.scope,taskId:job.taskId},combined,{job,allowTaskDone:Boolean(continuation),captureExecution:value=>{execution=value;}})) fail('ASSISTANT_COORDINATOR_TASK_STOPPED');
      const options={signal:combined,startInvocation:()=>{lease();
        if(continuation&&job.kind==='task'&&!taskPass)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
        if(continuation)inbox.updatePassContinuation(job.deliveryId,continuation.clientRequestId,{started:true},{allowTaskDone:!continuation.taskReadParent&&!continuation.workspaceDraft?.namedArchive&&!continuation.namedArchiveSettled});
        else inbox.startDelivery(job.deliveryId);
        started=true;failureStage='native_started';}};
      let result;
      if(job.kind==='provision') {
        if(continuation){
          options.beforeInvocation=async()=>{
            const previous=await native.readDelivery(job.threadId,continuation.terminalMarkerId,{signal:combined,provision:true});lease();
            if(previous.state!=='failed'||previous.failure!=='model_capacity'||previous.turnId!==continuation.terminalTurnId)
              fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            if(JSON.stringify(inbox.readPassContinuation(job.deliveryId))!==JSON.stringify(continuation))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
          };
          failureStage='native_preflight';
          result=await native.provision({deliveryId:continuation.reviewId,threadId:job.threadId,cwd,execution},
            {...options,onThreadStarted:()=>fail('ASSISTANT_COORDINATOR_THREAD_CONFLICT')});
        }else{
        inbox.prepareProvision(job.deliveryId);started=true;
        const authority=inbox.taskState(job.scope,job.taskId).authority;
        const claim=await client.claimTaskHost({companyId:job.scope.companyId,taskId:job.taskId,bindingId:authority.bindingId,
          bindingRevision:authority.revision,provisionId:job.deliveryId},combined);
        if(claim.threadId!==null) {
          // A restored local snapshot may lag the server's already registered
          // chat. Adopt only exact positive native read-back on this host.
          failureStage='readback';result=await native.readDelivery(claim.threadId,job.deliveryId,{signal:combined});
          if(result.state!=='completed') fail('ASSISTANT_COORDINATOR_PROVISION_REVIEW_REQUIRED');
          options.startInvocation();inbox.bindProvisionedThread(job.deliveryId,claim.threadId);
          result={...result,threadId:claim.threadId};
        } else {
        failureStage='native_preflight';
        result=await native.provision({deliveryId:job.deliveryId,cwd,execution},{...options,
          onThreadStarted:threadId=>inbox.bindProvisionedThread(job.deliveryId,threadId)});
        }
        }
        if(result.state==='completed')registerChat(job,result.threadId);
      } else {
        if(!passHost || ['beginTaskPass','readTaskPass','renewTaskPass','readBusinessOutcome'].some(key=>typeof client[key]!=='function')) fail('ASSISTANT_COORDINATOR_SETUP_REQUIRED');
        const plan=findSchedule(job.scope,job.taskId);
        if(!plan) fail('ASSISTANT_COORDINATOR_THREAD_REQUIRED');
        if(!continuation){inbox.prepareTaskPass(job.deliveryId);started=true;}
        const taskState=inbox.taskState(job.scope,job.taskId);
        const savedContinuation=continuation?validateAssistantActivePass(await passHost.readActivePass(),identity):null;
        // A terminal status advances the scheduling binding. Recovery keeps
        // the ORIGINAL protected pass generation; native continuation admission
        // independently permits only its existing canonical Workspace Run.
        if(savedContinuation && (savedContinuation.deliveryId!==job.deliveryId
          || savedContinuation.taskId!==job.taskId || savedContinuation.companyId!==job.scope.companyId
          || savedContinuation.bindingId!==taskState.authority.bindingId))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
        const authority=continuation&&taskState.state==='done'
          ?{bindingId:savedContinuation.bindingId,revision:savedContinuation.bindingRevision}:taskState.authority;
        const handed=inbox.readRetiredAnswer(job.deliveryId),retiredAnswer=handed?.request;
        const reconciliation=inbox.readReconciliation(job.deliveryId);
        if(retiredAnswer&&reconciliation)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
        const calendar=reconciliation?.retiredScheduled;
        const selector=calendar?{retiredScheduled:calendar,...(reconciliation.previousReceiptId?{previousReceiptId:reconciliation.previousReceiptId}:{}),
          ...(reconciliation.notificationId?{notificationId:reconciliation.notificationId}:{})}:reconciliation;
        const calendarLink=calendar?{writerRetirementReceiptId:calendar.writerRetirementReceiptId,dueAt:calendar.review.dueAt}:undefined;
        let admitted;
        beforeBegin=false;
        try {
          admitted=continuation?await client.readTaskPass({companyId:job.scope.companyId,taskId:job.taskId,passId:continuation.passId},combined)
          :await client.beginTaskPass({companyId:job.scope.companyId,taskId:job.taskId,bindingId:authority.bindingId,
            bindingRevision:authority.revision,deliveryId:job.deliveryId,threadId:plan.threadId,...(retiredAnswer?{retiredAnswer}:{}),...selector},combined);
        }catch(error){
          // These are definitive native ACL/ownership/CAS refusals of the first
          // request. A timeout, malformed reply or an uncertain retry stays held.
          beginRejected=freshRetiredSelection!==null&&[403,404,409].includes(error?.status);
          throw error;
        }
        lease();
        if(!isDeepStrictEqual(admitted.retiredAnswer,retiredAnswer?{writerRetirementReceiptId:retiredAnswer.writerRetirementReceiptId,
          notificationId:retiredAnswer.notificationId}:undefined))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
        if(!isDeepStrictEqual(calendarLink,admitted.retiredScheduled)||reconciliation?.notificationId!==admitted.notificationId
          ||!isDeepStrictEqual(reconciliation?.retiredReconcile,admitted.retiredReconcile)
          ||reconciliation&&(!continuation&&!admitted.startState||admitted.workMode!=='task'))
          fail('ASSISTANT_PASS_REVIEW_REQUIRED');
        if(admitted.bindingId!==authority.bindingId||admitted.bindingRevision!==authority.revision
          ||admitted.deliveryId!==job.deliveryId||admitted.threadId!==plan.threadId)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
        const expectedPass=validateAssistantActivePass({schemaVersion:1,assistantId:identity.assistantId,deviceId:identity.deviceId,companyId:job.scope.companyId,taskId:job.taskId,
          passId:admitted.passId,deliveryId:job.deliveryId,threadId:plan.threadId,bindingId:authority.bindingId,bindingRevision:authority.revision,
          ...(reconciliation?{retiredReconcile:reconciliation.retiredReconcile,...(calendarLink?{retiredScheduled:calendarLink}:{}),
            ...(reconciliation.notificationId?{notificationId:reconciliation.notificationId}:{})}:{})},identity);
        if(calendar)options.scheduledMaterial=(reconciliation.notificationId?'early_':'')+(reconciliation.carriesCheckpoint?'carry':'current');
        if(reconciliation)options.retiredReconcile=reconciliation.retiredReconcile;
        const samePass=value=>isDeepStrictEqual(value,expectedPass);
        if(!continuation&&admitted.state==='closed'){
          // A restored zero-start row cannot reopen a closed grant. Only the
          // retained signer identity, matching business receipt and exclusive
          // writer probe can settle its original pending delivery.
          if(!samePass(await passHost.readActivePass()))fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
          const closed=await observeReleasedTaskOutcome(job,plan.threadId,combined);
          if(!closed)fail('ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED');
          await commitCompletion(job,plan.threadId,closed.receipt,combined,closed.receiptId,expectedPass);
          return {state:'completed',kind:job.kind};
        }
        const recoveryIntent=continuation?null:inbox.readPassRecovery(job.deliveryId);
        const recovering=admitted.state==='review_required'||recoveryIntent!==null;
        if(!['leased','review_required'].includes(admitted.state)||!Number.isFinite(Date.parse(admitted.leaseExpiresAt))
          ||!recovering&&Date.parse(admitted.leaseExpiresAt)<=now())fail('ASSISTANT_PASS_REVIEW_REQUIRED');
        execution=assistantExecutionConfiguration(admitted.execution);
        // An ordinary turn follows the exact renewable writer lease whether
        // it starts fresh or resumes after a terminal marker. Before a resume
        // acquires that lease, the existing recovery budget still bounds its
        // native preflight. Restricted recovery retains its original clock.
        const followContinuationLease=admitted.workMode==='task'&&!reconciliation&&continuation
          &&!continuation.workspaceDraft&&!continuation.taskReadParent&&!continuation.namedArchiveSettled&&!continuation.capacity;
        const followTaskLease=admitted.workMode==='task'&&!reconciliation
          &&(followContinuationLease||!continuation&&!recovering);
        const limit=followTaskLease?Infinity:now()+maxObservationMs;
        const observePassUntil=leaseExpiresAt=>{
          if(observationTimer!==null)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
          return armObservation(Math.min(limit,Date.parse(leaseExpiresAt)));
        };
        const observeTaskLease=live=>{
          const leaseExpiry=Date.parse(live.leaseExpiresAt);
          if(ordinaryObservation!==null||!Number.isSafeInteger(live.leaseRevision)||live.leaseRevision<0)
            fail('ASSISTANT_PASS_REVIEW_REQUIRED');
          const deadline=Math.min(limit,leaseExpiry);
          armObservation(deadline);
          ordinaryObservation={limit,leaseExpiry,deadline,revision:live.leaseRevision};
        };
        if(followContinuationLease){
          armObservation(now()+maxObservationMs);
          options.followTaskLease=true;
        }else if(continuation||recovering){
          // These paths have no usable lease at native entry. Preflight is
          // bounded now. The corresponding callback arms the actual lease
          // only after the server has confirmed its recovery.
          options.passTimeoutMs=maxObservationMs;
        }else if(admitted.workMode==='task'){
          observeTaskLease(admitted);
          if(followTaskLease)options.followTaskLease=true;
          else options.passTimeoutMs=maxObservationMs;
        }else options.passTimeoutMs=observePassUntil(admitted.leaseExpiresAt);
        if(continuation){
          options.requireAbsentMarker=true;
          options.continuationReview={priorTurnId:continuation.terminalTurnId,reviewId:continuation.reviewId};
          if(continuation.workspaceDraft)options.workspaceDraftRecovery={
            workspaceDraft:continuation.workspaceDraft,terminalTurnId:continuation.terminalTurnId,
            terminalMarkerId:continuation.terminalMarkerId,
            taskPass:{companyId:expectedPass.companyId,taskId:expectedPass.taskId,passId:expectedPass.passId},
            ...(continuation.workspaceDraft.recoveredOutcome?{originalDeliveryId:job.deliveryId}:{}),
          };
          if(continuation.workspaceDraft?.recoveredOutcome?.plan.evidence.rootDelivery)
            options.verifyRootDelivery=(evidence,proof,signal)=>verifyRootProviderOutcome(expectedPass,evidence,proof,signal);
          if(continuation.workspaceDraft?.recoveredOutcome?.plan.evidence.localResult)
            options.verifyRecoveredLocalResult=(evidence,localResultArtifacts,signal)=>verifyRecoveredProviderOutcome?.(
              expectedPass,{...evidence,localResultArtifacts},signal);
          if(continuation.taskReadParent)options.taskReadRecovery={
            ...continuation.taskReadParent,terminalTurnId:continuation.terminalTurnId,terminalMarkerId:continuation.terminalMarkerId,
            taskPass:{companyId:expectedPass.companyId,taskId:expectedPass.taskId,passId:expectedPass.passId},
          };
          if(continuation.namedArchiveSettled)options.namedArchiveResume={
            archive:continuation.namedArchiveSettled,terminalTurnId:continuation.terminalTurnId,terminalMarkerId:continuation.terminalMarkerId,
            taskPass:{companyId:expectedPass.companyId,taskId:expectedPass.taskId,passId:expectedPass.passId},
          };
          options.beforeInvocation=async (ownedSignal=combined)=>{
            lease();
            ownedSignal.throwIfAborted();
            if(!samePass(await passHost.readActivePass()))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            const prior=inbox.readPassContinuation(job.deliveryId);
            if(JSON.stringify(prior)!==JSON.stringify(continuation)||prior.started)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            // The native process repeats restricted history checks. For
            // ordinary recovery, recheck the original terminal marker here
            // under that same writer, before issuing the renewal.
            if(!continuation.workspaceDraft&&!continuation.taskReadParent&&!continuation.namedArchiveSettled){
              const terminal=await native.readDelivery(plan.threadId,continuation.terminalMarkerId,{signal:ownedSignal});lease();
              if((continuation.capacity?terminal.state!=='failed'||terminal.failure!=='model_capacity':terminal.state!=='completed')
                ||terminal.turnId!==prior.terminalTurnId)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            }
            ownedSignal.throwIfAborted();
            if(typeof resumeOwnedPass!=='function'||!await resumeOwnedPass(ownedSignal))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            const live=await client.readTaskPass({companyId:job.scope.companyId,taskId:job.taskId,passId:expectedPass.passId},ownedSignal);
            if(!sameReconciliationScope(expectedPass,live)
              ||live.state!=='leased'||live.leaseRevision<continuation.expectedLeaseRevision+1||Date.parse(live.leaseExpiresAt)<=now()
              ||live.bindingId!==expectedPass.bindingId||live.bindingRevision!==expectedPass.bindingRevision
              ||live.threadId!==expectedPass.threadId||live.deliveryId!==expectedPass.deliveryId
              ||JSON.stringify(live.execution)!==JSON.stringify(execution))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            if(!await authorize({scope:job.scope,taskId:job.taskId},ownedSignal,{job,allowTaskDone:!continuation.taskReadParent&&!continuation.workspaceDraft?.namedArchive&&!continuation.namedArchiveSettled,captureExecution:value=>{
              if(JSON.stringify(assistantExecutionConfiguration(value))!==JSON.stringify(execution))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            }}))fail('ASSISTANT_COORDINATOR_TASK_STOPPED');
            if(!samePass(await passHost.readActivePass()))fail('ASSISTANT_PASS_REVIEW_REQUIRED');lease();
            ownedSignal.throwIfAborted();
            if(followContinuationLease)observeTaskLease(live);
            else observePassUntil(live.leaseExpiresAt);
            taskPass=expectedPass;
          };
        }else if(recovering){
          if(typeof passHost.recoverPass!=='function')fail('ASSISTANT_PASS_REVIEW_REQUIRED');
          // Recovery cannot manufacture a missing protected host pass or adopt
          // another task/chat. The irreversible persisted zero-start bit is the
          // local authority; native marker absence is an independent denial.
          const recheck=async()=>{
            lease();const row=inbox.readDelivery(job.deliveryId);
            if(row.nativeStarted||row.kind!=='task'||row.taskId!==job.taskId||row.scope.companyId!==job.scope.companyId
              ||!['started','uncertain'].includes(row.state))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            if(!samePass(await passHost.readActivePass()))fail('ASSISTANT_PASS_REVIEW_REQUIRED');lease();
            let currentExecution;
            if(!await authorize({scope:job.scope,taskId:job.taskId},combined,{job,captureExecution:value=>{currentExecution=value;}}))
              fail('ASSISTANT_COORDINATOR_TASK_STOPPED');lease();
            if(JSON.stringify(assistantExecutionConfiguration(currentExecution))!==JSON.stringify(execution))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
          };
          await recheck();
          let intent=inbox.preparePassRecovery(job.deliveryId,{passId:admitted.passId,
            expectedLeaseRevision:recoveryIntent?.expectedLeaseRevision??admitted.leaseRevision});
          const confirmRenewal=async request=>{
            const recovered=await passHost.recoverPass({companyId:job.scope.companyId,taskId:job.taskId,...request},expectedPass,combined);
            lease();await recheck();
            const live=await client.readTaskPass({companyId:job.scope.companyId,taskId:job.taskId,passId:request.passId},combined);
            lease();await recheck();
            // The committed reply and current pass must refer to the same
            // lease revision and expiry. A stale or foreign reply never
            // selects a new intent or authorizes execution.
            if(recovered.passId!==request.passId||recovered.leaseRevision!==request.expectedLeaseRevision+1
              ||live.state!==recovered.state||live.leaseExpiresAt!==recovered.leaseExpiresAt
              ||live.leaseRevision!==recovered.leaseRevision||live.passId!==request.passId
              ||live.bindingId!==expectedPass.bindingId||live.bindingRevision!==expectedPass.bindingRevision
              ||live.deliveryId!==expectedPass.deliveryId||live.threadId!==expectedPass.threadId
              ||JSON.stringify(live.execution)!==JSON.stringify(execution)
              ||live.workMode!==admitted.workMode||!sameReconciliationScope(expectedPass,live))
              fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            return live;
          };
          options.requireAbsentMarker=true;
          options.beforeInvocation=async()=>{
            // Normal native.run performs account/model preflight once before
            // entering this callback. Watchdog cannot overwrite its CAS receipt:
            // taskPass becomes live only after recovery has settled.
            await recheck();
            let live=await confirmRenewal(intent);
            if(live.state==='review_required'&&Date.parse(live.leaseExpiresAt)<=now()){
              // The same protected writer has verified this delivery still
              // has no native invocation. Reacquire its now-expired lease
              // using the server's ordinary pre-native checks and a new CAS.
              intent=inbox.preparePassRecovery(job.deliveryId,{passId:intent.passId,expectedLeaseRevision:live.leaseRevision},intent);
              live=await confirmRenewal(intent);
            }
            if(live.state!=='leased'||!(Date.parse(live.leaseExpiresAt)>now()))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            if(live.workMode==='task')observeTaskLease(live);
            else observePassUntil(live.leaseExpiresAt);
            taskPass=expectedPass;
          };
        }else{
          if(admitted.startState==='observe'){
            let retained=await passHost.readActivePass();
            if(retained===null){
              // The server can commit begin before its first reply reaches this
              // device. Restore that exact live reservation so expiry can use
              // the guarded pre-native renewal. This observation cannot start
              // a turn, even when the chat has no matching delivery marker.
              lease();combined.throwIfAborted();
              if(Date.parse(admitted.leaseExpiresAt)<=now())fail('ASSISTANT_PASS_REVIEW_REQUIRED');
              await passHost.activatePass(expectedPass);
              retained=await passHost.readActivePass();
            }
            if(!samePass(retained))fail('ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED');
            options.startInvocation=()=>fail('ASSISTANT_PASS_REVIEW_REQUIRED');
          }else await passHost.activatePass(expectedPass);
          taskPass=expectedPass;
        }
        if(calendar&&!continuation){
          const previous=options.beforeInvocation;
          options.beforeInvocation=async ownedSignal=>{
            if(previous)await previous(ownedSignal);
            const current=await client.readTaskPass({companyId:job.scope.companyId,taskId:job.taskId,passId:expectedPass.passId},ownedSignal);
            const currentSchedule=findSchedule(job.scope,job.taskId);
            const clockMatches=reconciliation.notificationId
              ?currentSchedule?.state==='active'&&currentSchedule.nextRunAt>calendarLink.dueAt
              :currentSchedule?.nextRunAt===calendarLink.dueAt;
            // The native reservation bound the immutable checkpoint and calendar
            // under CAS. Re-read that reservation under the exclusive thread
            // writer. An expired/replaced pass or changed clock cannot start.
            if(current.state!=='leased'||!(Date.parse(current.leaseExpiresAt)>now())||current.workMode!=='task'
              ||!['passId','bindingId','bindingRevision','threadId','deliveryId'].every(key=>current[key]===expectedPass[key])
              ||!isDeepStrictEqual(current.retiredScheduled,calendarLink)||!isDeepStrictEqual(current.retiredReconcile,expectedPass.retiredReconcile)
              ||current.notificationId!==expectedPass.notificationId
              ||!samePass(await passHost.readActivePass())||!isDeepStrictEqual(inbox.readReconciliation(job.deliveryId),reconciliation)
              ||!clockMatches)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            // Verify the live source history before its first carry. A
            // same-slot successor already has the exact frozen checkpoint
            // proven at its predecessor's native start. The calendar turn
            // itself can move the source outside the first-carry read window.
            const ordinary=!reconciliation.previousReceiptId&&inbox.ordinaryAnswerSource(calendar.review.sourceMarkerId);
            if(ordinary){
              const {receipt}=inbox.readRetiredTaskWriter(calendar.review.sourceMarkerId);
              const {sourceTurnId,workspaceId,runId,checkpointId,draftHead}=calendar.review;
              const {path,beforeSha256,afterSha256}=reconciliation.scheduledMaterial;
              // The owned writer may have taken time to acquire. An edited
              // history or another real turn between preflight and launch
              // must not serve as material for this new delivery.
              const observed=await native.readDelivery(current.threadId,receipt.deliveryId,{signal:ownedSignal,
                scheduledCheckpoint:checkpointSelection(receipt,ordinary.questionId,calendar.review,true)});
              if(observed?.state!=='checkpoint_observed'||!isDeepStrictEqual(observed.material,
                {sourceTurnId,workspaceId,runId,checkpointId,draftHead,path,beforeSha256,afterSha256}))
                fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            }
            lease();ownedSignal.throwIfAborted();
          };
        }
        if(handed&&!inbox.readDelivery(job.deliveryId).nativeStarted){
          const {receipt,localDraft}=handed,{review}=retiredAnswer;
          // Repeat the ORIGINAL evidence under the exclusive writer and an
          // independent fresh native receipt, before the ordinary new turn.
          // The SQLite intent also survives a lost begin response on restart.
          options.retiredAnswerCheck={taskPass:{companyId:receipt.companyId,taskId:receipt.taskId,passId:receipt.passId},
            assistantId:identity.assistantId,retirementReceiptId:receipt.receiptId,localDraft,
            questionId:review.pendingOwnerCheck.questionId,sourceMarkerId:receipt.deliveryId,sourceTurnId:review.pendingOwnerCheck.sourceTurnId};
          const previous=options.beforeInvocation;
          options.beforeInvocation=async ownedSignal=>{
            if(previous)await previous(ownedSignal);
            if(!isDeepStrictEqual(await passHost.readActivePass(),expectedPass)
              ||!isDeepStrictEqual(handed,inbox.readRetiredAnswer(job.deliveryId))
              ||localDraft&&await verifyReadOnlyPrelude?.(receipt,localDraft,ownedSignal,expectedPass)!==true)
              fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            lease();ownedSignal.throwIfAborted();
          };
        }
        // Admission selects the executor. A fresh task goes straight to its
        // native chat. A previously started or expired reservation keeps its
        // narrower recovery authority and its original no-replay evidence.
        // Both settle through the same backend receipt and SQLite transaction.
        const execute = continuation || recovering ? recover : native.run;
        if (!continuation && !recovering && admitted.startState !== undefined) options.startState = admitted.startState;
        failureStage='native_preflight';
        result=await execute({threadId:plan.threadId,deliveryId:continuation?.reviewId??job.deliveryId,cwd,execution,
          taskContext:taskContextForJob(job,admitted.workMode)},options);
        if(!continuation&&!recovering&&!inbox.readDelivery(job.deliveryId).nativeStarted){
          // The native reader can return a stored terminal turn without
          // invoking startInvocation. Restore the existing fact through the
          // same SQLite lease/task/source CAS. No model call follows this
          // write; a still-pending business receipt uses ordinary reconciliation.
          const prefix=result?.state==='completed'?'codex':result?.state==='failed'?'codex-failed':null;
          if(admitted.startState==='created'||!prefix||!uuid.test(result.turnId??'')||result.receipt!==`${prefix}:${plan.threadId}:${result.turnId}`
            ||!samePass(await passHost.readActivePass()))fail('ASSISTANT_COORDINATOR_DELIVERY_REVIEW_REQUIRED');
          lease();combined.throwIfAborted();inbox.startDelivery(job.deliveryId);
        }

      }
      failureStage='readback';
      if(result.state==='failed'&&result.failure==='model_capacity'&&uuid.test(result.turnId??''))
        inbox.observeModelCapacity(job.deliveryId,{turnId:result.turnId,markerId:continuation?.reviewId??job.deliveryId});
      if(result.state!=='completed') fail('ASSISTANT_COORDINATOR_DELIVERY_REVIEW_REQUIRED');
      const threadId=job.kind==='provision'?result.threadId:findSchedule(job.scope,job.taskId)?.threadId;
      if(continuation?.workspaceDraft?.namedArchive){
        // This turn could only save the named archive. Its completed marker is
        // reconciled separately against exact native acceptance on the next
        // coordinator cycle; never project a task receipt from this turn.
        return {state:'archive_settlement',kind:job.kind};
      }
      if(continuation?.workspaceDraft?.portableFinish||continuation?.workspaceDraft?.localDraft){
        if(!await readWorkspaceSave(taskPass,continuation.workspaceDraft,continuation.reviewId,result.turnId,combined))
          fail('ASSISTANT_COORDINATOR_DRAFT_OUTCOME_REQUIRED');
        // The verified save is independent of any original provider effect,
        // so keep the pass unresolved until its business evidence is known.
        inbox.markDeliveryUncertain(job.deliveryId,assistantDeliveryFailure('ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED','readback'));
        return {state:'portable_finish_settlement',kind:job.kind};
      }
      await commitCompletion(job,threadId,result.receipt,combined);
      return {state:'completed',kind:job.kind};
    } catch(error) {
      if(error?.code==='ASSISTANT_CODEX_MODEL_CAPACITY'&&job.kind==='provision'){
        // The first owned bootstrap persists its UUID before model start.
        // A closed error alone cannot authorize retry: independently read its
        // exact stored PREPARE/READY turn before recording a capacity wait.
        try{const row=inbox.readDelivery(job.deliveryId),marker=continuation?.reviewId??job.deliveryId;
          if(row.threadId){const result=await native.readDelivery(row.threadId,marker,{signal:combined,provision:true});lease();
            if(result.state==='failed'&&result.failure==='model_capacity'&&uuid.test(result.turnId??''))
              inbox.observeModelCapacity(job.deliveryId,{turnId:result.turnId,markerId:marker});}
        }catch{/* Incomplete native evidence retains the ordinary no-replay fence. */}
      }
      if(freshRetiredSelection!==null&&(beginRejected||beforeBegin&&(error?.code==='ASSISTANT_COORDINATOR_TASK_STOPPED'||[403,404,409].includes(error?.status)))){
        lease();combined.throwIfAborted();
        if(freshRetiredSelection==='answer')inbox.deferRetiredAnswer(job.deliveryId);
        else inbox.deferReconciliation(job.deliveryId);
        return {state:'not_admitted',kind:'task'};
      }
      if(started||continuation||inbox.readRetiredAnswer(job.deliveryId)||inbox.readReconciliation(job.deliveryId)) {
        if(inbox.readDelivery(job.deliveryId).state!=='complete') inbox.markDeliveryUncertain(job.deliveryId,assistantDeliveryFailure(error?.code,failureStage));
      } else inbox.abandonUnstartedDelivery(job.deliveryId);
      const code=started?'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN':errorCode(error);
      emit(code); throw new AssistantCoordinatorError(code);
    } finally { clearInterval(watch);clearTimeout(observationTimer); controller.abort(); }
  };
  const workOnce = async signal => {
    if(closed || active) return null;
    signal=combinedSignal(signal);
    // Set the in-process fence before the first await as well as the cross-host
    // SQLite lease, so a tick and manual kick cannot both provision the task.
    active=(async()=>{
      blockedCompanies=new Set();
      deferredProvisionCompanies.clear();
      lease();
      const saved=passHost?await passHost.readActivePass():null;
      if(saved?.kind!=='source_intake'&&await reconcile(signal))return {state:'blocked'};
      if(!saved){const prepared=await recoverPreparedOwnerReply(signal);if(prepared)return prepared;}
      // A prepared reply belongs to a cancelled, settled intake. Its receipt
      // protects the taskless owner chat, but holds no native task writer.
      // Keep that reply and its original conversation available to read-back
      // while independent assignments use their ordinary admission below.
      const pendingReply=inbox.hasPendingPreparedOwnerReply();
      // Read-only waiting/policy/source recovery owns no native invocation.
      // Walk the bounded existing page so its oldest row cannot starve every
      // later company on each five-minute worker. Unknown/started work still
      // returns blocked and preserves the protected active-pass fence.
      const visitedIntakes=new Set();
      for(let attempt=0;!pendingReply&&attempt<100;attempt++){
        const intake=await workIntake(signal,visitedIntakes);
        // A positive created receipt may still await ordinary task provision.
        // Inspect it once on THIS worker, then allow that provision instead of
        // rereading the same zero-backoff receipt up to the page limit.
        if(intake?.state==='deferred'){visitedIntakes.add(intake.intakeId);continue;}
        if(intake)return intake;
        break;
      }
      if(await reconcile(signal)) return {state:'blocked'};
      // Readiness includes the dedicated assistant MCP/plugin admission. A
      // working executable or human OAuth alone cannot enable business work.
      if(await native.ready(identity,signal)!==true) fail('ASSISTANT_COORDINATOR_SETUP_REQUIRED');
      // Use the heartbeat from the existing discovery. Pre-upgrade servers
      // still require a restricted successor for a released task writer.
      const independent = independentTaskPasses;
      const claim = async input => {
        const before=blockedCompanies.size;
        try { return await inbox.claimDelivery({...input,independentTaskPasses:independent,
          excludeCompanyIds:[...blockedCompanies],authorize:value=>authorize(value,signal)}); }
        catch(error) {
          // A policy-blocked first candidate must not starve another company.
          // No delivery was allocated, events acknowledged or schedule changed.
          if(error.code==='ASSISTANT_INBOX_ACCESS_DENIED' && blockedCompanies.size>before) return undefined;
          throw error;
        }
      };
      for(const {scope,state} of inbox.listSources()) {
        if(scope.provider!=='trelio'||state!=='active'||blockedCompanies.has(scope.companyId)
          ||deferredProvisionCompanies.has(scope.companyId)) continue;
        for(const task of inbox.listTasks(scope).filter(task=>task.state==='accepted' && !findSchedule(scope,task.taskId))) {
          const job=await claim({provisionTask:{scope,taskId:task.taskId}});
          if(job) return perform(job,signal);
          if(blockedCompanies.has(scope.companyId)) break;
        }
      }
      for(let attempt=0;attempt<=256;attempt++) {
        const job=await claim({});
        if(job) return perform(job,signal);
        if(job===null) break;
      }
      for(let attempt=0;attempt<=256;attempt++) {
        const due=schedule.nextDue([...blockedCompanies],independent?[]:inbox.tasksAwaitingRetiredSlot());
        if(!due) break;
        const job=await claim({scheduledTask:{scope:due.source,taskId:due.taskId}});
        if(job) return perform(job,signal);
        if(job===null) break;
      }
      // Holds from already-started recovery remain in reconcile() above. New
      // work on a released binding needs no historical restricted model turn.
      const legacyRecovery = independent ? null
        : await takeRetiredAnswer(signal)??await settleEmptyReconciliation(signal)??await resolveRetiredAcceptedTask(signal)
          ??await reconcileRetiredTask(signal)??await inspectRetiredTask(signal);
      return legacyRecovery
        ??(pendingReply?{state:'blocked',kind:'prepared_owner_reply'}:null);
    })();
    try { return await active; } catch(error) { throw safeError(error); } finally { active=null; }
  };
  return {
    pollOnce,workOnce,
    /** Keep the coordinator lease throughout native CLI/GUI work. Release of
     * a retired writer already proves its delivery no longer owns the device
     * slot. Use the same rule as task dispatch so historical uncertainty cannot
     * prevent maintenance. The old result and all effect receipts remain in
     * place. Active passes, unfinished intakes and prepared replies still own
     * their boundaries. No polling, task claim or recovery occurs here. */
    async maintainPluginAtIdleBoundary(action,signal) {
      if(typeof action!=='function')fail('ASSISTANT_COORDINATOR_INVALID_INPUT');
      if(closed||active||polling)return {state:'deferred'};
      active=(async()=>{
        signal=combinedSignal(signal);lease();
        const guard=async()=>{
          signal.throwIfAborted();lease();
          if(!passHost || await passHost.readActivePass()!==null||inbox.hasPendingPreparedOwnerReply()
            || inbox.hasActiveDelivery()
            || database.prepare("SELECT 1 FROM assistant_owner_intakes WHERE state IN ('provisioning','started','uncertain') LIMIT 1").get())
            fail('ASSISTANT_PASS_REVIEW_REQUIRED');
        };
        try{await guard();}catch(error){if(error.code==='ASSISTANT_PASS_REVIEW_REQUIRED')return {state:'deferred'};throw error;}
        let leaseFailure=null;
        const timer=setInterval(()=>{try{lease();}catch(error){leaseFailure=error;}},20_000);timer.unref();
        try{return await action(async()=>{if(leaseFailure)throw leaseFailure;await guard();});}
        finally{clearInterval(timer);}
      })();
      try{return await active;}finally{active=null;}
    },
    async updateRuntimeAtBoundary(update,signal) {
      if(typeof update!=='function')fail('ASSISTANT_COORDINATOR_INVALID_INPUT');
      if(closed||active||polling)return false;
      // A retained pass is not itself a running process. Keep the SAME private
      // coordinator lease while checking the former writer and downloading
      // the signed update. The pass, delivery and their operation fences stay
      // in place until ordinary reconciliation proves their outcomes.
      active=(async()=>{
        lease();signal=combinedSignal(signal);
        const saved=passHost?await passHost.readActivePass():null;
        if(!saved)return false;
        const pass=validateAssistantActivePass(saved,identity);
        if(pass.kind==='source_intake'){
          const row=inbox.ownerIntake(pass.passId);
          if(!['started','uncertain'].includes(row.state)||row.native_started!==1
            ||row.id!==pass.passId||row.delivery_id!==pass.deliveryId||row.thread_id!==pass.threadId
            ||row.scope.companyId!==pass.companyId||row.scope.bindingId!==pass.sourceId||row.source_revision!==pass.sourceRevision
            ||row.original_event_id!==pass.eventId||row.scope.origin!==identity.origin||row.scope.assistantId!==identity.assistantId
            ||(row.kind==='route_existing')!==(pass.intakeKind==='route_existing'))return false;
          const terminal=await native.readDelivery(row.thread_id,row.delivery_id,{signal});lease();
          if(!['completed','failed'].includes(terminal.state)||!uuid.test(terminal.turnId??''))return false;
          // The SAME signed code-maintenance boundary must also be reachable
          // when a taskless turn ended before its receipt settled. No model,
          // send, receipt reset or pass release occurs here. A changed local
          // source/marker/pass while downloading refuses before activation.
          const unchanged=async()=>{
            lease();signal.throwIfAborted();
            if(JSON.stringify(await passHost.readActivePass())!==JSON.stringify(saved)
              ||JSON.stringify(inbox.ownerIntake(row.id))!==JSON.stringify(row))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
          };
          await unchanged();await update();await unchanged();return true;
        }
        const row=inbox.readDelivery(pass.deliveryId);
        const plan=findSchedule(row.scope,pass.taskId);
        if(!plan||plan.threadId!==pass.threadId||row.kind!=='task'||!row.nativeStarted||row.taskId!==pass.taskId
          ||row.scope.origin!==identity.origin||row.scope.companyId!==pass.companyId||row.scope.assistantId!==identity.assistantId)return false;
        const intent=inbox.readPassContinuation(pass.deliveryId);
        // A lease renewal with an unknown new-start result stays read only.
        // Never mistake the old completed marker for that newer invocation.
        if(intent&&!intent.started&&(intent.resumeAttempted||intent.resumed))return false;
        const unchanged=async()=>{
          lease();signal.throwIfAborted();
          if(!isDeepStrictEqual(await passHost.readActivePass(),saved)
            ||!isDeepStrictEqual(inbox.readPassContinuation(pass.deliveryId),intent)
            ||!isDeepStrictEqual(inbox.readDelivery(pass.deliveryId),row)
            ||!isDeepStrictEqual(findSchedule(row.scope,pass.taskId),plan))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
          lease();signal.throwIfAborted();
        };
        const marker=intent?(intent.started?intent.reviewId:intent.terminalMarkerId):pass.deliveryId;
        let closed=await observeReleasedTaskOutcome(row,pass.threadId,signal);
        if(!closed&&typeof native.readWriterReleased==='function'&&['started','uncertain'].includes(row.state)){
          const locator={companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId};
          const readPass=async()=>{
            const live=await client.readTaskPass(locator,signal);
            await unchanged();
            if(!live||['passId','bindingId','bindingRevision','deliveryId','threadId'].some(key=>live[key]!==pass[key]))
              fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            return live;
          };
          const live=await readPass();
          const expiry=Date.parse(live.leaseExpiresAt);
          if(!Number.isFinite(expiry)||!Number.isSafeInteger(live.leaseRevision)||live.leaseRevision<0)
            fail('ASSISTANT_PASS_REVIEW_REQUIRED');
          if(live.state==='review_required'&&live.workMode==='task'&&expiry<=now()){
            // Expiry stops assistant tool admission on the server. Independently
            // acquire and release the exact native writer without tools or a
            // model turn. This authorizes only signed code maintenance, including
            // when the interrupted turn cannot be classified at all.
            const cwd=await workspaceForTask(scopeFor(row.scope,pass.taskId));
            await unchanged();
            if(await native.readWriterReleased(pass.threadId,cwd,{signal})!==true)return false;
            const requireExpired=async()=>{
              const current=await readPass();
              if(current.state!==live.state||current.workMode!==live.workMode
                ||current.leaseRevision!==live.leaseRevision||current.leaseExpiresAt!==live.leaseExpiresAt)
                fail('ASSISTANT_PASS_REVIEW_REQUIRED');
            };
            await requireExpired();await update();await requireExpired();
            return true;
          }
        }
        const terminal=closed?null:await native.readDelivery(pass.threadId,marker,{signal});lease();
        if(terminal){
          if(!uuid.test(terminal.turnId??''))return false;
          closed=await observeLegacyCommittedTaskOutcome(row,pass.threadId,marker,terminal,signal);
        }
        if(closed)await completedReceipt(row,pass.threadId,closed.receipt,signal,closed.receiptId);
        if(!closed&&terminal?.state!=='completed'){
          // Code maintenance after a positively classified interrupted save
          // still holds the coordinator and read-backs. It cannot renew the
          // pass, start Codex, settle the Run or clear a dispatch notice.
          if(!intent?.started||terminal.state!=='uncertain')return false;
          const saved=await client.readTaskPass({companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId},signal);
          if(saved.state!=='review_required'||saved.bindingId!==pass.bindingId||saved.bindingRevision!==pass.bindingRevision
            ||saved.threadId!==pass.threadId||saved.deliveryId!==pass.deliveryId||!(Date.parse(saved.leaseExpiresAt)<=now()))return false;
          const witness=await native.readDelivery(pass.threadId,marker,{signal,
            interruptedWorkspaceDraft:{companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId,
              ...(intent.taskReadParent?{namedArchive:true}:{})}});
          // An ordinary continuation may have already saved its canonical
          // result. It needs no read-only-parent marker, but must prove the
          // full accepted history (not a draft or pending finish). This only
          // admits immutable signed code maintenance; the following worker
          // still acquires its own writer and settles the exact native pass.
          const eligible=intent.taskReadParent?witness.workspaceDraft?.namedArchive===true
            :typeof witness.workspaceDraft?.acceptedHead==='string'
              &&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(witness.workspaceDraft.acceptedHead)
              &&witness.workspaceDraft.finishPending!==true&&witness.workspaceDraft.namedArchive!==true;
          if(witness.state!=='interrupted_workspace_draft'||witness.turnId!==terminal.turnId||!eligible)return false;
        }
        await unchanged();await update();await unchanged();return true;
      })();
      try{return await active;}finally{active=null;}
    },
    async setCadence(source,taskId,input,signal) {
      if(!await authorize({scope:source,taskId},signal)) fail('ASSISTANT_COORDINATOR_TASK_STOPPED');
      return schedule.setCadence(scopeFor(source,taskId),input);
    },
    status() { return schedule.list(); },
    async dispatchStatus(signal) {
      // This is deliberately not pollOnce/syncTasks: status cannot advance a
      // cursor, claim a delivery, process/ACK an event or alter model choices.
      try{
        const companies=await client.companies(combinedSignal(signal));
        const summary=readAssistantInboxDispatchSummary({database,identity,companies});
        return assistantDispatchDiagnostics({companies,summary,now:now(),active:active!==null});
      }catch{return assistantDispatchDiagnostics({now:now()});}
    },
    modelCapacityRetryDelay() {
      const rows=database.prepare(`SELECT model_capacity_json FROM assistant_inbox_deliveries d WHERE state IN ('started','uncertain')
        AND model_capacity_json IS NOT NULL AND ${ASSISTANT_DELIVERY_WITHOUT_COMPLETED_SUCCESSOR} LIMIT 2`).all();
      // The current owner wait and its positively cancelled parent share the
      // SAME clock. Wake promptly for a due child without a timer in SQLite or
      // an extra model writer; unknown cancellation has waiting=false and no
      // positive native receipt, so it cannot create a retry loop here.
      const owners=database.prepare(`SELECT i.delivery_id,i.state,i.model_capacity_json FROM assistant_owner_intakes i
        WHERE i.model_capacity_json IS NOT NULL AND (i.state IN ('started','uncertain')
          OR i.state='complete' AND i.outcome_state='cancelled' AND i.settled=1 AND i.retry_ordinal<20
            AND NOT EXISTS(SELECT 1 FROM assistant_owner_intakes child WHERE child.retry_of_id=i.id)) LIMIT 2`).all();
      for(const row of owners){const value=JSON.parse(row.model_capacity_json);
        if(value.markerId===row.delivery_id&&(value.waiting||row.state==='complete')&&Number.isSafeInteger(value.nextAt))
          return Math.max(1000,Math.min(300_000,value.nextAt-now()));}
      if(rows.length!==1)return null;
      const value=JSON.parse(rows[0].model_capacity_json);
      if(!value.waiting||!Number.isSafeInteger(value.nextAt))return null;
      return Math.max(1000,Math.min(300_000,value.nextAt-now()));
    },
    async run(signal) {
      if(!signal) fail('ASSISTANT_COORDINATOR_INVALID_INPUT');
      while(!signal.aborted && !closed) {
        try {
          await pollOnce(signal);
          if(!active) void workOnce(signal).catch(error=>emit(errorCode(error)));
        } catch(error) { emit(errorCode(error)); }
        await new Promise(resolve=>{
          const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
          const timer=setTimeout(done,30_000);signal.addEventListener('abort',done,{once:true});
          if(signal.aborted || closed) done();
        });
      }
      if(active) await active.catch(()=>{});
    },
    async close() {
      closed=true;lifetime.abort();
      if(active) await active.catch(()=>{});
      database.prepare('DELETE FROM assistant_coordinator_lease WHERE token=?').run(token);
    },
  };
};
