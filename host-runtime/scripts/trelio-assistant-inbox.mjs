/**
 * Durable, content-free inbox mechanics for a digital assistant.
 *
 * This module is deliberately not a provider, daemon, credential store or MCP
 * authorization layer. A trusted host supplies an already private SQLite handle
 * and fresh provider/backend authorization at the boundaries described below.
 * No message text, instructions, secrets or guessed task mapping enter this DB.
 */
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { assistantPassContinuation } from './trelio-assistant-scheduler.mjs';

export class AssistantInboxError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const fail = code => { throw new AssistantInboxError(code); };
const inputError = () => fail('ASSISTANT_INBOX_INVALID_INPUT');
const object = (value, keys) => {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype
    || Object.keys(value).some(key => !keys.includes(key))) inputError();
};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const uuid = value => {
  if (typeof value !== 'string' || !UUID.test(value)) inputError();
  return value.toLowerCase();
};
const opaque = (value, limit = 256) => {
  if (typeof value !== 'string' || !value.length || value.length > limit || /[\x00-\x20\x7f]/u.test(value)) inputError();
  return value;
};
const integer = (value, min, max) => {
  if (!Number.isSafeInteger(value) || value < min || value > max) inputError();
  return value;
};
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const retiredWriterLocators=['assistantId','deviceId','companyId','taskId','passId','bindingId','deliveryId','threadId'];
export const validateAssistantTaskWriterRetirement=value=>{
  const keys=['schemaVersion','state','receiptId','bindingRevision','leaseRevision',...retiredWriterLocators];
  object(value,keys);
  if(Object.keys(value).length!==keys.length||value.schemaVersion!==1||value.state!=='retired')inputError();
  return Object.freeze({schemaVersion:1,state:'retired',receiptId:uuid(value.receiptId),
    ...Object.fromEntries(retiredWriterLocators.map(key=>[key,uuid(value[key])])),
    bindingRevision:integer(value.bindingRevision,0,2_147_483_647),
    leaseRevision:integer(value.leaseRevision,0,2_147_483_647)});
};
// Intermediate drafts and final handoffs use the same immutable locator.
// Their consumers still verify the checkpoint type and independent authority.
export const validateAssistantWorkspaceCheckpoint=value=>{
  object(value,['workspaceId','runId','checkpointId','draftHead']);
  if(Object.keys(value).length!==4||typeof value.draftHead!=='string'
    ||!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(value.draftHead))inputError();
  return {workspaceId:uuid(value.workspaceId),runId:uuid(value.runId),checkpointId:uuid(value.checkpointId),draftHead:value.draftHead};
};
export const validateAssistantPortableFinish=validateAssistantWorkspaceCheckpoint;
const workspaceObjectId=value=>{
  if(typeof value!=='string'||!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(value))inputError();
  return value;
};
const sha256=value=>{
  if(typeof value!=='string'||!/^[a-f0-9]{64}$/u.test(value))inputError();
  return value;
};
// The backend independently checks the exact two native retirement receipts.
// The witness contains only turn and Run locators, the base and the due slot.
export const validateAssistantEmptyReconciliation=value=>{
  object(value,['rootTurnId','reconciliationTurnId','workspaceId','runId','baseHead','dueAt']);
  const {rootTurnId,reconciliationTurnId,workspaceId,runId,baseHead,dueAt}=value;
  if(rootTurnId===reconciliationTurnId)inputError();
  return {rootTurnId:uuid(rootTurnId),reconciliationTurnId:uuid(reconciliationTurnId),
    workspaceId:uuid(workspaceId),runId:uuid(runId),baseHead:workspaceObjectId(baseHead),dueAt:integer(dueAt,1,Number.MAX_SAFE_INTEGER)};
};
// The server certifies the anchor; only the signed host observes dirty bytes.
// An absent portable checkpoint pins the original base, never local metadata.
export const validateAssistantLocalDraftBasis=value=>{
  object(value,['workspaceId','runId','baseHead','anchorHead','checkpointId']);
  const baseHead=workspaceObjectId(value.baseHead),anchorHead=workspaceObjectId(value.anchorHead);
  const checkpointId=value.checkpointId===null?null:uuid(value.checkpointId);
  if((checkpointId===null)!==(baseHead===anchorHead))inputError();
  return {workspaceId:uuid(value.workspaceId),runId:uuid(value.runId),baseHead,anchorHead,checkpointId};
};
export const validateAssistantLocalDraft=value=>{
  object(value,['workspaceId','runId','baseHead','anchorHead','checkpointId','deltaSha256','historicalSkillReleases']);
  const {deltaSha256,historicalSkillReleases,...basis}=value;
  const releases=historicalSkillReleaseReceipts(historicalSkillReleases);
  return {...validateAssistantLocalDraftBasis(basis),deltaSha256:sha256(deltaSha256),
    ...(releases?{historicalSkillReleases:releases}:{})};
};
const draftReplacementDigests=(value,minimum)=>{
  if(!Array.isArray(value)||value.length<minimum||value.length>64)inputError();
  const replacements=value.map(row=>{
    object(row,['pathSha256','contentSha256']);
    return {pathSha256:sha256(row.pathSha256),contentSha256:sha256(row.contentSha256)};
  });
  if(new Set(replacements.map(row=>row.pathSha256)).size!==replacements.length)inputError();
  return replacements;
};
export const validateAssistantDraftReplacementDigests=value=>draftReplacementDigests(value,1);

// A completed export can be the whole material delta. Allow zero text
// replacements only alongside at least one validated artifact receipt. The
// same Git anchor, path and byte checks still prove every changed file.
export const validateAssistantLocalDraftFiles=({replacements,retainedArtifacts})=>{
  const artifacts=retainedDraftArtifacts(retainedArtifacts);
  return {replacements:draftReplacementDigests(replacements,artifacts?0:1),
    ...(artifacts?{retainedArtifacts:artifacts}:{})};
};
export const validateAssistantLocalDraftWitness=value=>{
  object(value,['basis','replacements','retainedArtifacts']);
  const basis=validateAssistantLocalDraft(value.basis);
  const files=validateAssistantLocalDraftFiles(value);
  if(basis.historicalSkillReleases&&!files.retainedArtifacts)inputError();
  return {basis,...files};
};
// Project an already validated intermediate witness onto the native locator.
export const assistantWorkspaceCheckpointLocator=({workspaceId,runId,checkpointId,draftHead})=>
  ({workspaceId,runId,checkpointId,draftHead});
// Historical facts are content-free and sealed with the same one-use intent.
// No provider arguments, paths, stdout or unverified checkpoint replacements
// enter this journal. A portable modern receipt has no legacy fields.
const historicalSkillReleaseReceipts=historicalSkillReleases=>{
  if(historicalSkillReleases!==undefined&&(!Array.isArray(historicalSkillReleases)
    ||historicalSkillReleases.length<1||historicalSkillReleases.length>8))inputError();
  const releases=historicalSkillReleases?.map(row=>{
    object(row,['skillId','releaseId','packageSha256']);
    if(typeof row.skillId!=='string'||!/^[a-z0-9][a-z0-9-]{0,63}$/u.test(row.skillId)||typeof row.packageSha256!=='string'
      ||!/^[a-f0-9]{64}$/u.test(row.packageSha256))inputError();
    return {skillId:row.skillId,releaseId:uuid(row.releaseId),packageSha256:row.packageSha256};
  });
  if(releases?.some((row,index)=>index>0&&row.releaseId<=releases[index-1].releaseId))inputError();
  return releases;
};
// Both portable-checkpoint and local-delta preservation use this same closed
// artifact witness. Actual file identity and bytes are checked independently.
const retainedDraftArtifacts=value=>{
  if(value===undefined)return undefined;
  if(!Array.isArray(value)||!value.length||value.length>16)inputError();
  const artifacts=value.map(artifact=>{
    object(artifact,['pathSha256','contentSha256','sizeBytes']);
    return {pathSha256:sha256(artifact.pathSha256),contentSha256:sha256(artifact.contentSha256),
      sizeBytes:integer(artifact.sizeBytes,1,512*1024)};
  });
  if(artifacts.some((artifact,index)=>index>0&&artifact.pathSha256<=artifacts[index-1].pathSha256))inputError();
  return artifacts;
};
export const validateAssistantIntermediateDraft=value=>{
  object(value,['workspaceId','runId','checkpointId','draftHead','retainedLocalCheckpoint','historicalSkillReleases','retainedArtifacts']);
  const {retainedLocalCheckpoint,historicalSkillReleases,retainedArtifacts,...checkpoint}=value;
  if(retainedLocalCheckpoint!==undefined&&retainedLocalCheckpoint!==true)inputError();
  const releases=historicalSkillReleaseReceipts(historicalSkillReleases);
  const artifacts=retainedDraftArtifacts(retainedArtifacts);
  if(artifacts&&retainedLocalCheckpoint!==true)inputError();
  return {...validateAssistantWorkspaceCheckpoint(checkpoint),
    ...(retainedLocalCheckpoint?{retainedLocalCheckpoint}:{}),...(releases?{historicalSkillReleases:releases}:{}),
    ...(artifacts?{retainedArtifacts:artifacts}:{})};
};

/** The save and the task outcome are separate. Keep only the recorded
 * question/control locators or closed provider evidence, the accepted head
 * and package references. Goal text and schedules never come from history. */
const settledControlLocator=value=>{
  object(value,['controlId','controlRequestId','controlReceiptId']);
  return {controlId:uuid(value.controlId),controlRequestId:uuid(value.controlRequestId),
    controlReceiptId:uuid(value.controlReceiptId)};
};
// The calendar slot is new. Its only link to the old event is the exact Run
// material observed in that stopped pass. Private WORK bytes stay local.
export const validateAssistantScheduledReview=value=>{
  const {workspaceId,runId,checkpointId,draftHead,sourceMarkerId,sourceTurnId,previousReceiptId,dueAt}=value??{};
  object(value,['workspaceId','runId','checkpointId','draftHead','sourceMarkerId','sourceTurnId','previousReceiptId','dueAt']);
  return {...validateAssistantWorkspaceCheckpoint({workspaceId,runId,checkpointId,draftHead}),
    sourceMarkerId:uuid(sourceMarkerId),sourceTurnId:uuid(sourceTurnId),previousReceiptId:uuid(previousReceiptId),
    dueAt:integer(dueAt,1,Number.MAX_SAFE_INTEGER)};
};
const validateAssistantScheduledMaterial=(value,assistantId)=>{
  object(value,['review','baseHead','path','beforeSha256','afterSha256']);
  validateAssistantScheduledReview(value.review);
  workspaceObjectId(value.baseHead);
  if(value.path!==`assistants/${uuid(assistantId)}/WORK.md`||value.beforeSha256===value.afterSha256
    ||![value.beforeSha256,value.afterSha256].every(hash=>typeof hash==='string'&&/^[a-f0-9]{64}$/u.test(hash)))inputError();
};
// Both the coordinator and the read-only file worker use the same recorded
// edge. A retirement receipt can carry the same checkpoint in the same slot.
// An outcome receipt, used by a later slot, can only read accepted material.
const carriesScheduledCheckpointSql = `(h.previous_receipt_id='' OR EXISTS (
  SELECT 1 FROM assistant_retired_task_writers prior
  JOIN assistant_reconciliation_deliveries link ON link.delivery_id=prior.delivery_id
  JOIN assistant_inbox_deliveries stopped ON stopped.delivery_id=prior.delivery_id
  WHERE prior.receipt_id=h.previous_receipt_id AND prior.released=1
    AND prior.outcome_marker IS NULL AND prior.read_only_settlement_receipt_id IS NULL
    AND stopped.state='uncertain' AND stopped.native_started=1
    AND link.original_id=h.original_id AND link.notification_id IS NULL
    AND link.scheduled_material_json=h.scheduled_material_json
    AND NOT EXISTS (SELECT 1 FROM assistant_reconciliation_deliveries earlier
      JOIN assistant_inbox_deliveries completed ON completed.delivery_id=earlier.delivery_id
      WHERE earlier.original_id=h.original_id AND earlier.rowid<link.rowid AND completed.state='complete')))`;

// The retained turn stays the same when a later due slot reads the last
// accepted material. Only file carry requires the first-checkpoint SQL.
const readScheduledRetirement=(db,pass,carryCheckpoint)=>{
  if(!pass.retiredScheduled)fail('ASSISTANT_INBOX_CONFLICT');
  const row=db.prepare(`SELECT h.scheduled_material_json,w.receipt_json
    FROM assistant_reconciliation_deliveries h
    JOIN assistant_inbox_deliveries d ON d.delivery_id=h.delivery_id
    JOIN assistant_retired_task_writers w ON w.delivery_id=h.original_id
    WHERE h.delivery_id=? ${carryCheckpoint?`AND ${carriesScheduledCheckpointSql}`:''} AND h.notification_id IS ?
      AND h.scheduled_material_json IS NOT NULL AND d.task_id=? AND d.scheduled=1
      AND d.native_started=1 AND d.state IN ('started','uncertain') AND w.released=1`)
    .get(uuid(pass.deliveryId),pass.notificationId??null,uuid(pass.taskId));
  if(!row)fail('ASSISTANT_INBOX_CONFLICT');
  const source=validateAssistantTaskWriterRetirement(JSON.parse(row.receipt_json));
  const material=JSON.parse(row.scheduled_material_json);
  validateAssistantScheduledMaterial(material,pass.assistantId);
  if(['companyId','assistantId','deviceId','taskId','bindingId','bindingRevision','threadId'].some(key=>source[key]!==pass[key])
    ||source.passId===pass.passId||source.deliveryId!==material.review.sourceMarkerId
    ||!isDeepStrictEqual(pass.retiredReconcile,{passId:source.passId,writerRetirementReceiptId:source.receiptId,expectedLeaseRevision:source.leaseRevision})
    ||!isDeepStrictEqual(pass.retiredScheduled,{writerRetirementReceiptId:source.receiptId,dueAt:material.review.dueAt}))fail('ASSISTANT_INBOX_CONFLICT');
  return {source,material};
};

// The local file worker opens the same inbox read-only. Only the exact
// protected delivery can copy its frozen source into its own new Run.
export const readAssistantScheduledSource=(db,pass)=>readScheduledRetirement(db,pass,true).material;

// Only structural locators leave the protected inbox. No checkpoint data is
// needed to inspect the registered turn's independent provider attempts.
export const readAssistantScheduledProviderSource=(db,pass)=>{
  const {source,material}=readScheduledRetirement(db,pass,false);
  return {deliveryId:source.deliveryId,threadId:source.threadId,
    taskPass:{companyId:source.companyId,taskId:source.taskId,passId:source.passId},
    assistantId:source.assistantId,sourceTurnId:material.review.sourceTurnId};
};
export const validateAssistantRetiredOwnerReview=value=>{
  object(value,['workspaceId','acceptedHead','pendingOwnerCheck']);
  const check=value.pendingOwnerCheck;
  object(check,['questionId','priorReceiptId','sourceMarkerId','sourceTurnId']);
  return {workspaceId:uuid(value.workspaceId),acceptedHead:workspaceObjectId(value.acceptedHead),
    pendingOwnerCheck:{questionId:uuid(check.questionId),priorReceiptId:uuid(check.priorReceiptId),
      sourceMarkerId:uuid(check.sourceMarkerId),sourceTurnId:uuid(check.sourceTurnId)}};
};

export const validateAssistantRetiredOutcomeEvidence=value=>{
  object(value,['workspaceId','runId','acceptedHead','question','nativeControlReceipts']);
  if(!Array.isArray(value.nativeControlReceipts)||value.nativeControlReceipts.length>8)inputError();
  const nativeControlReceipts=value.nativeControlReceipts.map(settledControlLocator);
  if(new Set(nativeControlReceipts.map(control=>control.controlReceiptId)).size!==nativeControlReceipts.length)inputError();
  let question;
  if(value.question!==undefined){
    object(value.question,['questionId','questionRequestId']);
    question={questionId:uuid(value.question.questionId),questionRequestId:uuid(value.question.questionRequestId)};
  }
  return {workspaceId:uuid(value.workspaceId),runId:uuid(value.runId),acceptedHead:workspaceObjectId(value.acceptedHead),
    ...(question?{question}:{}),nativeControlReceipts};
};

export const assistantRetiredOutcomeCompletion=(evidence,schedule,goalState,requestId)=>{
  const {workspaceId,runId,acceptedHead,question}=validateAssistantRetiredOutcomeEvidence(evidence);
  const {cadence,timeZone,dailyLocalTime}=validateAssistantRecoveredOutcomeSchedule(schedule);
  if(question?goalState!=='waiting_owner':!['active','waiting_external','blocked'].includes(goalState))inputError();
  return {workspaceId,acceptedRunId:runId,workspaceHead:acceptedHead,goalState,cadence,timeZone,
    noChange:false,clientRequestId:uuid(requestId),...(dailyLocalTime===null?{}:{dailyLocalTime})};
};

export const validateAssistantRecoveredOutcomeEvidence=value=>{
  object(value,['workspaceId','runId','acceptedHead','questionId','questionRequestId','control','historicalSkillReleases',
    'providerEffect','rootDelivery','localResult','nativeControlReceipts']);
  if(!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value.acceptedHead??''))inputError();
  const releases=historicalSkillReleaseReceipts(value.historicalSkillReleases);
  const run={workspaceId:uuid(value.workspaceId),runId:uuid(value.runId),acceptedHead:value.acceptedHead};
  if(value.rootDelivery!==undefined||value.localResult!==undefined){
    if(value.questionId!==undefined||value.questionRequestId!==undefined||value.control!==undefined||value.providerEffect!==undefined
      ||value.rootDelivery!==undefined&&(value.localResult!==undefined||!releases)
      ||!Array.isArray(value.nativeControlReceipts)||value.nativeControlReceipts.length>8)inputError();
    const source=value.rootDelivery??value.localResult;
    object(source,['sourceMarkerId','sourceTurnId']);
    const controls=value.nativeControlReceipts.map(settledControlLocator);
    if(new Set(controls.map(control=>control.controlReceiptId)).size!==controls.length)inputError();
    // Provider/archive proof remains private to the native reader. The
    // service receives the original identifiers and native receipts only.
    return {...run,...(releases?{historicalSkillReleases:releases}:{}),
      [value.rootDelivery!==undefined?'rootDelivery':'localResult']:{
        sourceMarkerId:uuid(source.sourceMarkerId),sourceTurnId:uuid(source.sourceTurnId)},nativeControlReceipts:controls};
  }
  if(value.nativeControlReceipts!==undefined)inputError();
  if(value.providerEffect!==undefined){
    if(value.questionId!==undefined||value.questionRequestId!==undefined||value.control!==undefined||!releases)inputError();
    const effect=value.providerEffect;
    object(effect,['schemaVersion','kind','sourceMarkerId','sourceTurnId','attemptSha256','artifact','replyHeaderSha256']);
    if(effect.schemaVersion!==1||effect.kind!=='outbound_delivery')inputError();
    return {...run,historicalSkillReleases:releases,providerEffect:{schemaVersion:1,kind:'outbound_delivery',
      sourceMarkerId:uuid(effect.sourceMarkerId),sourceTurnId:uuid(effect.sourceTurnId),
      attemptSha256:sha256(effect.attemptSha256),artifact:retainedDraftArtifacts([effect.artifact])[0],
      replyHeaderSha256:sha256(effect.replyHeaderSha256)}};
  }
  const control=value.control===undefined?undefined:settledControlLocator(value.control);
  return {...run,
    questionId:uuid(value.questionId),questionRequestId:uuid(value.questionRequestId),
    ...(control?{control}:{}),...(releases?{historicalSkillReleases:releases}:{})};
};
export const validateAssistantRecoveredOutcomeSchedule=value=>{
  object(value,['priorReceiptId','cadence','timeZone','dailyLocalTime']);
  if(Object.keys(value).length!==4)inputError();
  const {priorReceiptId,...schedule}=value;
  const {cadence,timeZone,dailyLocalTime}=assistantPassContinuation({...schedule,goalState:'waiting_owner'});
  return {priorReceiptId:uuid(priorReceiptId),cadence,timeZone,dailyLocalTime};
};
export const validateAssistantRecoveredOutcomePlan=value=>{
  object(value,['saveReviewId','evidence','schedule','retryFromReviewId']);
  const saveReviewId=uuid(value.saveReviewId);
  const retryFromReviewId=value.retryFromReviewId===undefined?undefined:uuid(value.retryFromReviewId);
  if(retryFromReviewId===saveReviewId)inputError();
  return {saveReviewId,evidence:validateAssistantRecoveredOutcomeEvidence(value.evidence),
    schedule:validateAssistantRecoveredOutcomeSchedule(value.schedule),...(retryFromReviewId?{retryFromReviewId}:{})};
};
// Compute the only effect permitted in this lease from native evidence.
// Neither history prose nor the model can choose a different task outcome.
export const assistantRecoveredOutcomeCompletion=(plan,reviewId)=>{
  const {evidence,schedule}=validateAssistantRecoveredOutcomePlan(plan);
  return {workspaceId:evidence.workspaceId,acceptedRunId:evidence.runId,workspaceHead:evidence.acceptedHead,
    goalState:evidence.questionId?'waiting_owner':'active',noChange:false,clientRequestId:uuid(reviewId),cadence:schedule.cadence,timeZone:schedule.timeZone,
    ...(schedule.dailyLocalTime===null?{}:{dailyLocalTime:schedule.dailyLocalTime})};
};
// The same closed task read surface is used for the native executor
// catalogue and for checking retained history. It does not classify a
// provider command or grant any of these tools outside a live native pass.
export const ASSISTANT_TASK_MCP_READ_TOOLS=Object.freeze([
  'get_assistant_status','review_outgoing_message','get_assistant_operation_contract','download_attachment',
  'get_task_create_meta','get_task','get_task_sections','get_task_instruction_page','prepare_assistant_workspace_read',
  'get_assistant_owner_question','search_agent_guidance','get_agent_skill','get_agent_procedure',
]);
const workspaceDraftIdentity = value => {
  object(value,['workspaceId','runId','acceptedHead','finishPending','namedArchive','retainedHandoff','portableFinish','localDraft','recoveredOutcome']);
  if(value.acceptedHead!==undefined&&!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value.acceptedHead))inputError();
  if(value.finishPending!==undefined&&(value.finishPending!==true||value.acceptedHead!==undefined)
    ||value.namedArchive!==undefined&&(value.namedArchive!==true||value.finishPending!==true)
    ||value.retainedHandoff!==undefined&&(value.namedArchive!==undefined||value.finishPending!==true)
    ||value.portableFinish!==undefined&&(value.namedArchive!==undefined||value.retainedHandoff!==undefined||value.finishPending!==true)
    ||value.localDraft!==undefined&&(value.namedArchive!==undefined||value.retainedHandoff!==undefined
      ||value.portableFinish!==undefined||value.finishPending!==true))inputError();
  const retainedHandoff=value.retainedHandoff===undefined?undefined:validateAssistantRetainedHandoff(value.retainedHandoff);
  if(retainedHandoff&&(retainedHandoff.locators.workspaceId!==value.workspaceId||retainedHandoff.locators.runId!==value.runId))inputError();
  const portableFinish=value.portableFinish===undefined?undefined:validateAssistantPortableFinish(value.portableFinish);
  if(portableFinish&&(portableFinish.workspaceId!==value.workspaceId||portableFinish.runId!==value.runId))inputError();
  const localDraft=value.localDraft===undefined?undefined:validateAssistantLocalDraftWitness(value.localDraft);
  if(localDraft&&(localDraft.basis.workspaceId!==value.workspaceId||localDraft.basis.runId!==value.runId))inputError();
  let recoveredOutcome;
  if(value.recoveredOutcome!==undefined){
    object(value.recoveredOutcome,['plan','originalTurnId','mode','receipt','saveTurnId']);
    const {plan,originalTurnId,mode,receipt,saveTurnId}=value.recoveredOutcome;
    const selected=validateAssistantRecoveredOutcomePlan(plan),evidence=selected.evidence;
    if(!value.acceptedHead||evidence.acceptedHead!==value.acceptedHead||evidence.workspaceId!==value.workspaceId
      ||evidence.runId!==value.runId||!['local_draft','portable_draft'].includes(mode))inputError();
    const basis=mode==='local_draft'?validateAssistantLocalDraftBasis(receipt):validateAssistantPortableFinish(receipt);
    if(basis.workspaceId!==value.workspaceId||basis.runId!==value.runId
      ||mode==='portable_draft'&&basis.draftHead!==value.acceptedHead
      ||Boolean(selected.retryFromReviewId)!==(saveTurnId!==undefined)||saveTurnId===originalTurnId)inputError();
    recoveredOutcome={plan:selected,originalTurnId:uuid(originalTurnId),mode,receipt:basis,
      ...(saveTurnId!==undefined?{saveTurnId:uuid(saveTurnId)}:{})};
  }
  return {workspaceId:uuid(value.workspaceId),runId:uuid(value.runId),
    ...(value.acceptedHead===undefined?{}:{acceptedHead:value.acceptedHead}),
    ...(value.finishPending===true?{finishPending:true}:{}),
    ...(value.namedArchive===true?{namedArchive:true}:{}),...(retainedHandoff?{retainedHandoff}:{}),
    ...(portableFinish?{portableFinish}:{}),...(localDraft?{localDraft}:{}),...(recoveredOutcome?{recoveredOutcome}:{})};
};
// A v7 start may have durably uploaded a final handoff before stopping.
// Only the same Run's new immutable v5 head can follow that one local save.
export const isAssistantLocalDraftFinalization=(previous,next)=>Boolean(previous?.localDraft&&next?.portableFinish
  &&previous.workspaceId===next.workspaceId&&previous.runId===next.runId
  &&previous.localDraft.basis.anchorHead!==next.portableFinish.draftHead);
export const ASSISTANT_WORKSPACE_DRAFT_TOOLS=Object.freeze([
  'get_assistant_status','get_task','get_task_sections','get_task_instruction_page','get_assistant_owner_question','get_trelio_tool_contract',
  'prepare_assistant_workspace_run','continue_assistant_workspace_action','use_assistant_workspace_files','complete_assistant_pass',
]);
// The accepted variant has no writable Workspace capability, even if an
// older client advertises the draft catalogue while the device updates.
export const ASSISTANT_NAMED_ARCHIVE_RECOVERY_TOOLS=Object.freeze(
  ASSISTANT_WORKSPACE_DRAFT_TOOLS.filter(name=>name!=='complete_assistant_pass'),
);
export const ASSISTANT_WORKSPACE_ACCEPTED_TOOLS=Object.freeze([
  'get_assistant_status','get_task','get_task_sections','get_task_instruction_page','get_trelio_tool_contract','complete_assistant_pass',
]);
export const ASSISTANT_RECOVERED_OUTCOME_TOOLS=Object.freeze(['complete_assistant_pass']);
export const validateAssistantTechnicalPrelude=value=>{
  if(value?.kind==='read_only_skill_guides_v2'){
    object(value,['kind','workspaceId','runId','baseHead','historicalSkillReleases']);
    const releases=historicalSkillReleaseReceipts(value.historicalSkillReleases);
    if(!releases)inputError();
    const {workspaceId,runId,baseHead}=validateAssistantLocalDraftBasis({
      workspaceId:value.workspaceId,runId:value.runId,baseHead:value.baseHead,
      anchorHead:value.baseHead,checkpointId:null,
    });
    return {kind:value.kind,workspaceId,runId,baseHead,historicalSkillReleases:releases};
  }
  const fields=['kind','workspaceId','runId','skillId','releaseId','projectId'];
  object(value,fields);
  if(Object.keys(value).length!==fields.length||value.kind!=='local_skill_diagnostics_v1'||value.skillId!=='telegram-mtproto')
    inputError();
  return {kind:value.kind,workspaceId:uuid(value.workspaceId),runId:uuid(value.runId),
    skillId:value.skillId,releaseId:uuid(value.releaseId),projectId:uuid(value.projectId)};
};
const retainedFinishLocatorFields=Object.freeze([
  'workspaceId','runId','releaseId','browserGrantId','questionId','questionRequestId','controlReceiptId','controlId','controlRequestId',
]);
// Exact structural locators are the only historic handoff facts that may cross
// into the pass ledger. Original tool text, URLs and local file paths are not
// accepted even from the trusted host.
export const validateAssistantRetainedFinishLocators=(value,{selected=false}={})=>{
  const fields=selected?[...retainedFinishLocatorFields,'checkpointId','draftHead']:retainedFinishLocatorFields;
  object(value,fields);
  if(Object.keys(value).length!==fields.length)inputError();
  const locators=Object.fromEntries(retainedFinishLocatorFields.map(key=>[key,uuid(value[key])]));
  if(!selected)return locators;
  if(!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value.draftHead??''))inputError();
  return {...locators,checkpointId:uuid(value.checkpointId),draftHead:value.draftHead};
};
export const validateAssistantRetainedHandoff=(value,{selected=true}={})=>{
  object(value,['locators','handoffSha256','automaticFiles','replacements']);
  if(typeof value.automaticFiles!=='boolean')inputError();
  return {locators:validateAssistantRetainedFinishLocators(value.locators,{selected}),
    handoffSha256:sha256(value.handoffSha256),automaticFiles:value.automaticFiles,
    replacements:validateAssistantDraftReplacementDigests(value.replacements)};
};
const taskReadWitness=value=>{
  // A root witness never substitutes for a completed parent. Older workers
  // refuse this distinct shape and keep the original native-start fence.
  if(value?.intermediateDraft!==undefined){
    object(value,['intermediateDraft']);
    return {intermediateDraft:validateAssistantIntermediateDraft(value.intermediateDraft)};
  }
  if(value?.initialScheduled===true){
    object(value,['initialScheduled','technicalPrelude']);
    return {initialScheduled:true,...(value.technicalPrelude===undefined?{}:{technicalPrelude:validateAssistantTechnicalPrelude(value.technicalPrelude)})};
  }
  const fields=['parentMarkerId','parentTurnId'];
  object(value,fields);
  if(Object.keys(value).length!==fields.length)inputError();
  return Object.fromEntries(fields.map(key=>[key,uuid(value[key])]));
};
const namedArchiveAcceptedIdentity = value => {
  const selected=workspaceDraftIdentity(value);
  if(!selected.acceptedHead||selected.finishPending||selected.namedArchive||selected.recoveredOutcome)inputError();
  return selected;
};
const continuationIntent = value => {
  const fields=['passId','expectedLeaseRevision','clientRequestId','terminalTurnId','terminalMarkerId','reviewId','resumeAttempted','resumed','started'];
  object(value,[...fields,'capacity','workspaceDraft','taskReadParent','namedArchiveSettled']);
  const modes=[value.capacity===true,value.workspaceDraft!==undefined,value.taskReadParent!==undefined,value.namedArchiveSettled!==undefined].filter(Boolean).length;
  if(modes>1||Object.keys(value).length!==fields.length+modes
    ||['resumeAttempted','resumed','started'].some(key=>typeof value[key]!=='boolean')
    ||value.resumed&&!value.resumeAttempted||value.started&&!value.resumed||value.resumeAttempted&&value.reviewId===null)inputError();
  return {...Object.fromEntries(['passId','clientRequestId','terminalTurnId','terminalMarkerId'].map(key=>[key,key==='passId'&&value.capacity===true&&value[key]===null?null:uuid(value[key])])),
    expectedLeaseRevision:integer(value.expectedLeaseRevision,0,2_147_483_646),reviewId:value.reviewId===null?null:uuid(value.reviewId),
    resumeAttempted:value.resumeAttempted,resumed:value.resumed,started:value.started,...(value.capacity===true?{capacity:true}:{}),
    ...(value.workspaceDraft===undefined?{}:{workspaceDraft:workspaceDraftIdentity(value.workspaceDraft)}),
    ...(value.taskReadParent===undefined?{}:{taskReadParent:taskReadWitness(value.taskReadParent)}),
    ...(value.namedArchiveSettled===undefined?{}:{namedArchiveSettled:namedArchiveAcceptedIdentity(value.namedArchiveSettled)})};
};
/** A read-only dispatch guard for the current signed MCP worker. Once a draft
 * intent is reserved, even a stale advertised catalogue cannot permit another
 * provider/domain action in that pass. Legacy continuations remain unchanged. */
export const readAssistantWorkspaceDraftRecovery = (database,pass) => {
  // A loader may update between calls of an older active worker, before the
  // next coordinator migrates its v13 or earlier journal. Such a journal
  // cannot contain an indexed draft intent. Any later missing table is an error.
  const versions=database.prepare('SELECT version FROM assistant_inbox_meta LIMIT 2').all();
  if(versions.length!==1||!Number.isSafeInteger(versions[0].version)||versions[0].version<1)fail('ASSISTANT_INBOX_CONFLICT');
  if(versions[0].version<=13)return null;
  const row=database.prepare('SELECT intent_json FROM assistant_pass_continuations WHERE delivery_id=? ORDER BY ordinal DESC LIMIT 1').get(uuid(pass.deliveryId));
  if(!row)return null;
  const intent=continuationIntent(JSON.parse(row.intent_json));
  if(!intent.workspaceDraft)return null;
  if(intent.passId!==uuid(pass.passId))fail('ASSISTANT_INBOX_CONFLICT');
  return Object.freeze(intent.workspaceDraft.recoveredOutcome
    ?{...intent.workspaceDraft,recoveryReviewId:intent.reviewId}:intent.workspaceDraft);
};
const capacityState = value => {
  object(value,['firstAt','nextAt','step','turnId','markerId','waiting']);
  if(Object.keys(value).length!==6||typeof value.waiting!=='boolean')inputError();
  return {firstAt:integer(value.firstAt,0,Number.MAX_SAFE_INTEGER-1_800_000),
    nextAt:integer(value.nextAt,value.firstAt,Number.MAX_SAFE_INTEGER),step:integer(value.step,0,3),
    turnId:uuid(value.turnId),markerId:uuid(value.markerId),waiting:value.waiting};
};
// One pacing policy for task deliveries and unread owner questions. A restart
// or another observation of the SAME terminal marker must not move its clock.
const nextCapacityState=(previous,turnId,markerId,clock)=>{
  if(previous?.turnId===turnId){if(previous.markerId!==markerId)fail('ASSISTANT_INBOX_CONFLICT');return previous;}
  const step=previous?Math.min(3,previous.step+1):0;
  return capacityState({firstAt:previous?.firstAt??clock,nextAt:clock+[60_000,300_000,900_000,1_800_000][step],
    step,turnId,markerId,waiting:true});
};
// This is an independent, tool-free GUI readiness verification, not capacity,
// a replay of the old queue write, or permission to read/send an owner body.
// Keep its original bootstrap witness and one monotonic start bit in the SAME
// intake. A lost verification outcome can only be read back by this marker.
const provisionReview=value=>{
  object(value,['turnId','markerId','reviewId','started']);
  if(Object.keys(value).length!==4||typeof value.started!=='boolean')inputError();
  return {turnId:uuid(value.turnId),markerId:uuid(value.markerId),reviewId:uuid(value.reviewId),started:value.started};
};
// A distinct technical attempt for a triage reservation that Trelio has
// certified never attached. Retain the original chat, marker and start bit
// until the new READY is observed. An interrupted new attempt is read-only.
const triageProvision=value=>{
  const fields=['originalThreadId','markerId','leaseExpiresAt','started','threadId','attachStarted'];
  object(value,[...fields,'catalogReadinessVersion','priorProvision','priorNativeStartupProvision']);
  if(fields.some(key=>!Object.hasOwn(value,key))||typeof value.started!=='boolean'||typeof value.attachStarted!=='boolean'
    ||typeof value.leaseExpiresAt!=='string'||!Number.isFinite(Date.parse(value.leaseExpiresAt))
    ||new Date(value.leaseExpiresAt).toISOString()!==value.leaseExpiresAt
    ||value.threadId!==null&&!value.started||value.attachStarted&&value.threadId===null
    ||value.originalThreadId===value.threadId||value.catalogReadinessVersion!==undefined&&![1,2].includes(value.catalogReadinessVersion))
    inputError();
  const prior={};
  const seenThreads=new Set([value.originalThreadId,value.threadId]),seenMarkers=new Set([value.markerId]);
  for(const key of ['priorProvision','priorNativeStartupProvision']){
    if(value[key]===undefined)continue;
    object(value[key],['markerId','threadId']);
    const markerId=uuid(value[key].markerId),threadId=uuid(value[key].threadId);
    if(value.catalogReadinessVersion===undefined||key==='priorNativeStartupProvision'&&value.catalogReadinessVersion!==2
      ||seenThreads.has(threadId)||seenMarkers.has(markerId))inputError();
    seenThreads.add(threadId);seenMarkers.add(markerId);prior[key]={markerId,threadId};
  }
  return {originalThreadId:uuid(value.originalThreadId),markerId:uuid(value.markerId),leaseExpiresAt:value.leaseExpiresAt,
    started:value.started,threadId:value.threadId===null?null:uuid(value.threadId),attachStarted:value.attachStarted,
    ...(value.catalogReadinessVersion!==undefined?{catalogReadinessVersion:value.catalogReadinessVersion}:{}),...prior};
};

/** One irreversible prepare intent plus the SAME provider's send/result fence.
 * No answer text/history/body digest is durable. Losing prepare/send responses
 * permits only exact native/provider read-back, never a new key or send. */
const preparedReply=value=>{
  const fields=['clientRequestId','terminalTurnId','previousPrerequisiteKey','prerequisiteKey','receiptId','leaseExpiresAt','attempted','messageId','confirmed'];
  object(value,fields);
  if(Object.keys(value).length!==fields.length||['attempted','confirmed'].some(key=>typeof value[key]!=='boolean')
    ||['previousPrerequisiteKey','prerequisiteKey'].some(key=>typeof value[key]!=='string'||!/^[0-9a-f]{64}$/u.test(value[key]))
    ||value.previousPrerequisiteKey===value.prerequisiteKey||(value.receiptId===null)!==(value.leaseExpiresAt===null)
    ||value.attempted&&value.receiptId===null||value.messageId!==null&&!value.attempted||value.confirmed&&value.messageId===null)inputError();
  return {clientRequestId:uuid(value.clientRequestId),terminalTurnId:uuid(value.terminalTurnId),
    previousPrerequisiteKey:value.previousPrerequisiteKey,prerequisiteKey:value.prerequisiteKey,
    receiptId:value.receiptId===null?null:uuid(value.receiptId),leaseExpiresAt:value.leaseExpiresAt===null?null:integer(value.leaseExpiresAt,0,Number.MAX_SAFE_INTEGER),
    attempted:value.attempted,messageId:value.messageId===null?null:integer(value.messageId,1,2147483647),confirmed:value.confirmed};
};
/** Closed host-only metadata. No history, query/body hash, provider ID or
 * caller-authored safety boolean enters this one-use recovery certificate. */
export const assistantReadOnlyRecoveryMetadata=(value,{local=false,response=false}={})=>{
  const fields=['parentIntakeId','receiptId','terminalTurnId','previousPrerequisiteKey','prerequisiteKey',
    ...(value?.technicalReplyCorrection===true?['technicalReplyCorrection']:[]),
    ...(value?.readOnlyContinuation===true?['readOnlyContinuation']:[]),
    ...(value?.generationReplyCorrection===true?['generationReplyCorrection']:[]),
    ...(value?.replyDispatchCorrection===true?['replyDispatchCorrection']:[]),
    ...(value?.answerClaimReceiptId!==undefined?['answerClaimReceiptId']:[]),...(local?['beginAttempted']:[]),...(response?['replyOnly']:[])];
  if(!value||Object.getPrototypeOf(value)!==Object.prototype||Object.keys(value).sort().join(',')!==fields.sort().join(',')
    ||['parentIntakeId','receiptId','terminalTurnId'].some(key=>!UUID.test(value[key]??''))
    ||['previousPrerequisiteKey','prerequisiteKey'].some(key=>typeof value[key]!=='string'||!/^[0-9a-f]{64}$/u.test(value[key]))
    ||[value.technicalReplyCorrection,value.readOnlyContinuation,value.generationReplyCorrection,value.replyDispatchCorrection].filter(value=>value===true).length>1
    ||value.answerClaimReceiptId!==undefined&&(!UUID.test(value.answerClaimReceiptId)||value.readOnlyContinuation!==true)
    ||value.previousPrerequisiteKey===value.prerequisiteKey||local&&typeof value.beginAttempted!=='boolean'
    ||response&&value.replyOnly!==true)return null;
  return Object.freeze({...Object.fromEntries(fields.map(key=>[key,['parentIntakeId','receiptId','terminalTurnId'].includes(key)?value[key].toLowerCase():value[key]]))});
};
/** The original begin intent is never edited after HTTP. A separately
 * journaled answered-source admission binds the SAME child to a newer trusted
 * prerequisite and one native answer-claim UUID. Derive its effective binding
 * centrally, including after restart; malformed/mixed intent never falls back
 * to a fresh legacy begin or resets its consumed attempt. */
export const assistantOwnerReadOnlyRecovery=row=>{
  const legacy=row.readonly_recovery_json?assistantReadOnlyRecoveryMetadata(JSON.parse(row.readonly_recovery_json),{local:true}):null;
  if(row.readonly_recovery_json&&!legacy)fail('ASSISTANT_INBOX_CONFLICT');
  if(row.answered_recovery_json==null)return legacy;
  const intent=JSON.parse(row.answered_recovery_json);
  if(!legacy||legacy.readOnlyContinuation!==true||legacy.answerClaimReceiptId!==undefined
    ||!intent||Object.getPrototypeOf(intent)!==Object.prototype
    ||Object.keys(intent).sort().join(',')!=='claimReceiptId,legacyPrerequisiteKey,prerequisiteKey,schemaVersion'
    ||intent.schemaVersion!==1||!UUID.test(intent.claimReceiptId??'')
    ||intent.legacyPrerequisiteKey!==legacy.prerequisiteKey
    ||typeof intent.prerequisiteKey!=='string'||!/^[0-9a-f]{64}$/u.test(intent.prerequisiteKey)
    ||intent.prerequisiteKey===legacy.previousPrerequisiteKey||legacy.beginAttempted&&intent.prerequisiteKey===legacy.prerequisiteKey)
    fail('ASSISTANT_INBOX_CONFLICT');
  return assistantReadOnlyRecoveryMetadata({...legacy,prerequisiteKey:intent.prerequisiteKey,
    answerClaimReceiptId:intent.claimReceiptId,beginAttempted:true},{local:true});
};

/** Unread capacity recovery carries its CONSUMED pacing episode into the
 * fresh child so restart cannot reset backoff. That older marker is history,
 * not a cancellation fence on the newly admitted delivery. A waiting episode,
 * the current marker, malformed data or a row without a real predecessor stays
 * quiescent. Fresh native admission/lease/owner checks remain independent. */
export const assistantOwnerReplyCapacityOpen=row=>{
  if(row?.model_capacity_json===null)return true;
  try{const episode=capacityState(JSON.parse(row.model_capacity_json));
    return UUID.test(row.retry_of_id??'')&&row.retry_of_id!==row.id&&episode.waiting===false&&episode.markerId!==row.delivery_id;
  }catch{return false;}
};
/** Dispatch observation and a provider attempt are different boundaries. A GUI
 * turn may keep running after its coordinator lost the independent reader. Its
 * freshly native-admitted reply may cross the FIRST provider boundary from
 * UNCERTAIN, but never a capacity-cancel, abandonment, result or attempt fence.
 * The caller must still prove the exact live native intent/pass/source; this
 * local predicate alone grants no send or permission to replay native resolve.
 * Reuse it at admission AND the final SQLite transaction so a racing quiescent
 * fence cannot slip between the asynchronous provider checks and child spawn. */
export const assistantOwnerReplyAttemptReady=row=>row?.kind==='owner_command'
  &&['started','uncertain'].includes(row.state)&&row.native_started===1&&typeof row.thread_id==='string'
  &&row.source_state==='active'&&row.source_revision===row.configuration_revision
  &&assistantOwnerReplyCapacityOpen(row)&&row.outcome_task_id===null&&row.outcome_receipt===null&&row.outcome_state===null
  &&row.reply_receipt_id===null&&row.reply_message_id===null&&row.reply_abandon_receipt_id===null;

const provisionCandidate=row=>row.state==='provisioning'&&row.native_started===1
  &&UUID.test(row.thread_id??'')&&row.settled===0&&row.source_state==='active'&&row.source_revision===row.configuration_revision
  &&row.reply_receipt_id===null&&row.reply_message_id===null&&row.reply_abandon_receipt_id===null
  &&row.outcome_receipt===null&&row.outcome_state===null&&row.outcome_task_id===null;
const ownerProvisionCandidate=row=>row.kind==='owner_command'&&provisionCandidate(row);
const triageProvisionCandidate=row=>row.kind==='route_existing'&&row.frozen===1&&provisionCandidate(row)
  &&row.provision_review_json===null&&row.prepared_reply_json===null&&row.model_capacity_json===null;
/** Provider-owned opaque routing hints, never sender or task authority. Email
 * uses a scoped hash of untrusted threading headers; Telegram uses its native
 * account HMAC; MAX uses its verified native/account-scope key. These remain
 * routing hints, never owner proof. Keep their prefixes bound to the source. */
export const assistantConversationKeyMatches=(provider,value)=>typeof value==='string'
  && ['telegram','email','max'].includes(provider)
  && new RegExp(`^${provider}-conversation/v1\\.[0-9a-f]{64}$`,'u').test(value);
const scopeOf = value => {
  object(value, ['origin', 'assistantId', 'companyId', 'provider', 'accountId', 'bindingId']);
  let origin;
  try { origin = new URL(value.origin); } catch { inputError(); }
  if (origin.protocol !== 'https:' || origin.origin !== value.origin || origin.username || origin.password) inputError();
  if (!['trelio', 'telegram', 'email', 'max'].includes(value.provider)) inputError();
  const scope = { origin: origin.origin, assistantId: uuid(value.assistantId), companyId: uuid(value.companyId),
    provider: value.provider, accountId: uuid(value.accountId), bindingId: uuid(value.bindingId) };
  return { ...scope, key: digest(scope) };
};
const eventOf = value => {
  object(value, ['id', 'revision', 'taskId', 'wake', 'ownerQuestionId', 'conversationKey', 'providerWake', 'ownerIdentityId','automaticAck']);
  if(value.automaticAck!==undefined&&typeof value.automaticAck!=='boolean')inputError();
  if (typeof value.wake !== 'boolean' || value.ownerQuestionId !== undefined && (!value.wake || value.taskId === null)) inputError();
  if(value.conversationKey!==undefined && (typeof value.conversationKey!=='string'
    || !['telegram','email','max'].some(provider=>assistantConversationKeyMatches(provider,value.conversationKey))
    || value.taskId!==null || value.wake || typeof value.providerWake!=='boolean')
    || value.providerWake!==undefined && value.conversationKey===undefined)inputError();
  return { ownerQuestionId: value.ownerQuestionId === undefined ? null : uuid(value.ownerQuestionId), id: opaque(value.id), revision: opaque(value.revision, 128),
    taskId: value.taskId === null ? null : uuid(value.taskId), wake: value.wake,
    conversationKey:value.conversationKey??null,providerWake:Boolean(value.providerWake),
    ownerIdentityId:value.ownerIdentityId===undefined?null:uuid(value.ownerIdentityId),automaticAck:value.automaticAck!==false };
};
const LEASE_MS = 120_000;
const MAX_PAGE = 100;
const MAX_PENDING = 10_000;
const MAX_EVENTS = 50_000;
const MAX_STREAMS = 10_000;
// Fixed implementation codes only. Never retain Error.message, stack, provider
// prose or an arbitrary code prefix in this content-free diagnostic journal.
const DELIVERY_FAILURE_CODES=new Set(['ASSISTANT_CODEX_AUTH_REQUIRED','ASSISTANT_CODEX_MODEL_CAPACITY','ASSISTANT_CODEX_DELIVERY_NOT_STARTED',
  'ASSISTANT_CODEX_DELIVERY_UNCERTAIN','ASSISTANT_CODEX_INVALID_EXECUTION','ASSISTANT_CODEX_INVALID_INPUT',
  'ASSISTANT_CODEX_EXECUTION_POLICY_UNAVAILABLE','ASSISTANT_CODEX_THREAD_BUSY',
  'ASSISTANT_CODEX_MODEL_UNAVAILABLE','ASSISTANT_CODEX_READ_UNAVAILABLE','ASSISTANT_CODEX_UNAVAILABLE',
  'ASSISTANT_CODEX_WORKSPACE_MISMATCH','ASSISTANT_CODEX_WORKSPACE_UNAVAILABLE','ASSISTANT_ACCESS_DENIED',
  'ASSISTANT_TASK_ACCESS_DENIED','ASSISTANT_COMPANY_ACCESS_DENIED','ASSISTANT_HOST_REBIND_REQUIRED','ASSISTANT_HOOK_REVIEW_REQUIRED',
  'ASSISTANT_MODEL_SELECTION_REQUIRED','ASSISTANT_MODEL_POLICY_BLOCKED','ASSISTANT_SCOPE_REQUIRED',
  'ASSISTANT_PASS_REVIEW_REQUIRED','ASSISTANT_PASS_REQUIRED','TRELIO_RUNTIME_HOOK_REQUIRED',
  'ASSISTANT_TRANSPORT_UNAVAILABLE','ASSISTANT_TRANSPORT_INVALID_RESPONSE','ASSISTANT_COORDINATOR_AUTHORITY_REQUIRED',
  'ASSISTANT_COORDINATOR_BUSINESS_OUTCOME_REQUIRED','ASSISTANT_COORDINATOR_DELIVERY_REVIEW_REQUIRED',
  'ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED','ASSISTANT_COORDINATOR_PROVISION_REVIEW_REQUIRED',
  'ASSISTANT_COORDINATOR_SETUP_REQUIRED','ASSISTANT_COORDINATOR_TASK_STOPPED','ASSISTANT_COORDINATOR_THREAD_CONFLICT',
  'ASSISTANT_COORDINATOR_THREAD_REQUIRED','ASSISTANT_COORDINATOR_UNAVAILABLE']);
const DELIVERY_FAILURE_STAGES=['native_claim','native_preflight','native_started','readback'];
export const assistantDeliveryFailure = (code,stage) => {
  if(!DELIVERY_FAILURE_STAGES.includes(stage))inputError();
  return Object.freeze({code:DELIVERY_FAILURE_CODES.has(code)?code:'ASSISTANT_COORDINATOR_UNAVAILABLE',stage});
};

/** Shared private/wire projection of a selected original delivery manifest.
 * No provider ID/body/revision digest can enter a native processing receipt.
 * This is transport validation only, never proof of reading or native ACL. */
export const assistantSourceProcessingReferences=value=>{
  if(!Array.isArray(value)||value.length>100)inputError();
  let previous=-1;
  return value.map(row=>{
    object(row,['sourceId','sourceRevision','routeId','eventOrdinal']);
    if(Object.keys(row).length!==4)inputError();
    const eventOrdinal=integer(row.eventOrdinal,0,99);
    if(eventOrdinal<=previous)inputError();previous=eventOrdinal;
    return Object.freeze({sourceId:uuid(row.sourceId),sourceRevision:integer(row.sourceRevision,0,2_147_483_647),
      routeId:uuid(row.routeId),eventOrdinal});
  });
};

/** Fixed SELECT-only view of the SAME journal. Status never constructs the
 * writable inbox (which performs migrations/recovery), reads event identifiers
 * or exports source/task rows. One read transaction keeps the aggregate counts
 * consistent while a separate coordinator commits a page or completion. Only
 * the fresh native company's exact Trelio member/device scopes participate;
 * historical or foreign device sources cannot become current queue evidence.
 */
// For SELECTs whose delivery table is aliased as d. A historical interrupted
// turn remains in the journal. Its independently confirmed successor removes
// only that original from current-work, capacity and idle-maintenance views.
const deliveryWithoutCompletedSuccessor=`NOT EXISTS (
  SELECT 1 FROM assistant_retired_answer_deliveries h JOIN assistant_inbox_deliveries n ON n.delivery_id=h.delivery_id
  WHERE h.original_id=d.delivery_id AND n.state='complete')`;
export const ASSISTANT_DELIVERY_WITHOUT_COMPLETED_SUCCESSOR=`${deliveryWithoutCompletedSuccessor}
  AND NOT EXISTS (SELECT 1 FROM assistant_retired_task_writers w WHERE w.read_only_settlement_receipt_id IS NOT NULL
    AND (w.delivery_id=d.delivery_id OR w.delivery_id IN (
      SELECT h.delivery_id FROM assistant_retired_answer_deliveries h WHERE h.original_id=d.delivery_id)))`;

// Both dispatch and its diagnostics treat a committed writer release as the
// end of device ownership. The original task and any provider effect keep
// their own uncertainty and replay fences in the untouched delivery history.
const deliveryWithoutReleasedWriter=`NOT EXISTS (
  SELECT 1 FROM assistant_retired_task_writers w WHERE w.delivery_id=d.delivery_id AND w.released=1)`;

// The scheduler and its read-only view use one definition of a wake. A
// released writer frees the device but keeps its original events until the
// operation is settled. Older read-only journals may predate those receipts.
// The writer always has the current tables, even before its first retirement.
const unresolvedRetirement=`d.state<>'complete' AND ${ASSISTANT_DELIVERY_WITHOUT_COMPLETED_SUCCESSOR}`;
const withoutRetiredEvent = version => version < 32 ? '1' : `NOT EXISTS (
  SELECT 1 FROM assistant_inbox_delivery_events de
  JOIN assistant_inbox_deliveries d ON d.delivery_id=de.delivery_id
  JOIN assistant_retired_task_writers w ON w.delivery_id=d.delivery_id
  WHERE de.event_key=e.event_key AND d.state<>'complete'
    ${version>=39 ? `AND ${ASSISTANT_DELIVERY_WITHOUT_COMPLETED_SUCCESSOR}`
      :version>=36 ? `AND ${deliveryWithoutCompletedSuccessor}` : ''})`;
const eventWithoutRetiredDelivery=withoutRetiredEvent(41);
const dispatchEvents = (version=41) => `FROM assistant_inbox_events e
  JOIN assistant_inbox_sources es ON es.source_key=e.source_key
  JOIN assistant_inbox_sources s ON s.source_key=coalesce(e.dispatch_source_key,e.source_key)
  JOIN assistant_inbox_tasks t ON t.source_key=s.source_key AND t.task_id=e.task_id
  WHERE e.processed=0 AND e.dispatched=0 AND (e.wake=1 OR e.dispatch_source_key IS NOT NULL AND e.provider_wake=1)
  AND es.state='active' AND s.state='active' AND t.state='accepted'
  AND ${withoutRetiredEvent(version)}`;

// A confirmed reply remains available for exact read-back. Only outstanding
// replies participate in scheduling, irrespective of how long the host ran.
const outstandingReplies=`FROM assistant_owner_intakes WHERE prepared_reply_json IS NOT NULL
  AND json_type(prepared_reply_json,'$.confirmed') IS NOT 'true'`;

export const readAssistantInboxDispatchSummary = ({ database: db, identity, companies }) => {
  if (!db || typeof db.prepare !== 'function' || !Array.isArray(companies) || companies.length > 256) inputError();
  const scopes=companies.map(company=>scopeOf({origin:identity.origin,assistantId:identity.assistantId,
    companyId:company.companyId,provider:'trelio',accountId:company.memberId,bindingId:identity.deviceId}));
  const get=(sql,...values)=>db.prepare(sql).get(...values);
  db.exec('BEGIN');
  try {
    const versions=db.prepare('SELECT version FROM assistant_inbox_meta').all();
    const schedules=db.prepare('SELECT version FROM assistant_schedule_meta').all();
    // Scheduler v2 records a pinned daily wall clock. Its task/source identity
    // projection is unchanged, so this SELECT-only reader accepts both known
    // formats. Otherwise the very completion that commits a daily pin makes
    // dispatch diagnostics unavailable and prevents its health recovery. This
    // does not admit old schedule executors, interpret clocks or migrate state;
    // unknown/multiple versions and all retained uncertainty still fail closed.
    if(versions.length!==1||![10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41].includes(versions[0].version)||schedules.length!==1||![1,2].includes(schedules[0].version))
      fail('ASSISTANT_INBOX_UNSUPPORTED_SCHEMA');
    // Scheduler keys already index the canonical task scope. Keep this bounded
    // structural map inside the reader instead of a quadratic JSON join for
    // every accepted task in a full ten-thousand-task journal.
    const plans=db.prepare('SELECT task_key,source_json FROM assistant_schedule_tasks LIMIT 10001').all();
    if(plans.length>10_000)fail('ASSISTANT_INBOX_FULL');
    const scheduled=new Map(plans.map(plan=>[plan.task_key,plan.source_json]));
    const result={pendingEvents:0,acceptedTasks:0,waitingOwnerTasks:0,unprovisionedTasks:0,uncertainDeliveries:0};
    for(const scope of scopes){
      const source=get('SELECT scope_json FROM assistant_inbox_sources WHERE source_key=? AND state=\'active\'',scope.key);
      if(!source)continue;
      if(source.scope_json!==JSON.stringify(scope))fail('ASSISTANT_INBOX_CONFLICT');
      result.pendingEvents+=get(`SELECT count(*) AS n ${dispatchEvents(versions[0].version)}
        AND s.source_key=?`,scope.key).n;
      const accepted=db.prepare('SELECT task_id FROM assistant_inbox_tasks WHERE source_key=? AND state=\'accepted\' LIMIT 10001').all(scope.key);
      if(accepted.length>10_000)fail('ASSISTANT_INBOX_FULL');
      result.acceptedTasks+=accepted.length;
      result.waitingOwnerTasks+=get('SELECT count(*) AS n FROM assistant_inbox_tasks WHERE source_key=? AND state=\'waiting_owner\'',scope.key).n;
      const sourceJson=JSON.stringify(Object.fromEntries(Object.entries(scope).filter(([key])=>key!=='key')));
      result.unprovisionedTasks+=accepted.filter(task=>scheduled.get(digest({origin:scope.origin,assistantId:scope.assistantId,
        companyId:scope.companyId,taskId:task.task_id}))!==sourceJson).length;
    }
    // The desktop fence is device-global, including a company removed since
    // the native operation began. A fresh company inventory cannot erase an
    // uncertain operation. A retained marker is never live-process evidence;
    // expiry/status cannot release it or authorize a retry elsewhere.
    const retainedIntakes=db.prepare(`SELECT state,outcome_state,outcome_receipt FROM assistant_owner_intakes WHERE settled=0
      AND (state='uncertain' OR native_started=1 AND state!='complete') LIMIT 50001`).all();
    if(retainedIntakes.length>50_000)fail('ASSISTANT_INBOX_FULL');
    // Waiting for the owner is a positively recorded native outcome, although
    // the intake deliberately remains unsettled until the owner's response.
    // Exclude only that exact state/outcome pair with its original UUID receipt.
    // Missing/damaged receipts, foreign outcomes and any started/uncertain row
    // retain the device-wide diagnostic fence, even after its source disappears.
    // This SELECT-only classification cannot settle, retry or ACK any work;
    // health recovery still requires the separate real business completion.
    const uncertainIntakes=retainedIntakes.filter(row=>row.state!=='waiting_owner'
      ||row.outcome_state!=='waiting_owner'||!UUID.test(row.outcome_receipt??'')).length;
    // Schema 32 first records writer retirement. Older read-only journals
    // have no such proof, so their ambiguous deliveries still count.
    const unreleasedOnly=versions[0].version>=32?` AND ${deliveryWithoutReleasedWriter}`:'';
    const unsettledOnly=versions[0].version>=39?` AND ${ASSISTANT_DELIVERY_WITHOUT_COMPLETED_SUCCESSOR}`
      :versions[0].version>=36?` AND ${deliveryWithoutCompletedSuccessor}`:'';
    const currentOnly=unreleasedOnly+unsettledOnly;
    result.uncertainDeliveries=get(`SELECT count(*) AS n FROM assistant_inbox_deliveries d
      WHERE (state IN ('started','uncertain') OR state='leased' AND native_started=1)${currentOnly}`).n+uncertainIntakes;
    if(versions[0].version>=27){
      const prepared=db.prepare(`SELECT prepared_reply_json ${outstandingReplies} LIMIT 10001`).all();
      if(prepared.length>10_000)fail('ASSISTANT_INBOX_FULL');
      result.uncertainDeliveries+=prepared.filter(row=>!preparedReply(JSON.parse(row.prepared_reply_json)).confirmed).length;
    }
    if(Object.values(result).some(value=>!Number.isSafeInteger(value)||value<0||value>50_000))fail('ASSISTANT_INBOX_FULL');
    const last=versions[0].version>=11?get(`SELECT failure_code,failure_stage FROM assistant_inbox_deliveries d
      WHERE state IN ('started','uncertain') AND failure_code IS NOT NULL${currentOnly} ORDER BY d.rowid DESC LIMIT 1`):null;
    result.failure=last?assistantDeliveryFailure(last.failure_code,last.failure_stage):null;
    if(result.failure?.code==='ASSISTANT_CODEX_MODEL_CAPACITY')result.failure={code:'ASSISTANT_CODEX_DELIVERY_UNCERTAIN',stage:result.failure.stage};
    // This CURRENT waiting flag is separate from the immutable first failure.
    // A later uncertain invocation must immediately recover its ordinary
    // no-replay diagnostic instead of hiding behind an old capacity incident.
    if(versions[0].version>=19){
      const row=get(`SELECT model_capacity_json FROM assistant_inbox_deliveries d WHERE state IN ('started','uncertain')
        AND model_capacity_json IS NOT NULL${currentOnly} ORDER BY d.rowid DESC LIMIT 1`);
      if(result.uncertainDeliveries===1&&row&&capacityState(JSON.parse(row.model_capacity_json)).waiting)
        result.failure={code:'ASSISTANT_CODEX_MODEL_CAPACITY',stage:'readback'};
    }
    if(versions[0].version>=21&&result.uncertainDeliveries===1){
      const row=get("SELECT delivery_id,model_capacity_json FROM assistant_owner_intakes WHERE state IN ('started','uncertain') AND model_capacity_json IS NOT NULL ORDER BY rowid DESC LIMIT 1");
      const wait=row?capacityState(JSON.parse(row.model_capacity_json)):null;
      if(wait?.waiting&&wait.markerId===row.delivery_id)result.failure={code:'ASSISTANT_CODEX_MODEL_CAPACITY',stage:'readback'};
    }
    db.exec('COMMIT');return Object.freeze(result);
  } catch(error){db.exec('ROLLBACK');throw error;}
};

/**
 * The caller owns SQLite file/sidecar protection and lifecycle. Keeping the DB
 * injection explicit prevents importing this module from creating private state
 * or silently falling back to unprotected storage on Windows/older Node hosts.
 * `DatabaseSync` from node:sqlite is exercised in tests, including two connections.
 */
export function createAssistantInbox({ database: db, now = Date.now, onDeliveryCompleted = null }) {
  if (!db || typeof db.prepare !== 'function' || typeof db.exec !== 'function' || typeof now !== 'function') inputError();
  if (onDeliveryCompleted !== null && typeof onDeliveryCompleted !== 'function') inputError();
  const time = () => integer(now(), 0, Number.MAX_SAFE_INTEGER - LEASE_MS);
  const transaction = action => {
    db.exec('BEGIN IMMEDIATE');
    try { const value = action(); db.exec('COMMIT'); return value; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const get = (query, ...args) => db.prepare(query).get(...args);
  const all = (query, ...args) => db.prepare(query).all(...args);
  const run = (query, ...args) => db.prepare(query).run(...args);

  // Prefix-owned tables coexist with a future host schema. Unknown versions
  // are never "repaired" by truncation, deleting the file or resetting cursors.
  db.exec(`CREATE TABLE IF NOT EXISTS assistant_inbox_meta (version INTEGER NOT NULL);`);
  // Follow SQLite's documented generalized ALTER TABLE procedure. Only the
  // migration connection suspends FK enforcement outside the transaction; the
  // complete foreign_key_check BEFORE COMMIT and finally restoration are
  // mandatory. No writable_schema, ignored violation or production reset.
  // https://www.sqlite.org/lang_altertable.html#making_other_kinds_of_table_schema_changes
  const priorVersion=all('SELECT version FROM assistant_inbox_meta');
  const rebuilding=priorVersion.length===0||priorVersion.length===1&&Number.isInteger(priorVersion[0].version)
    &&priorVersion[0].version>=1&&priorVersion[0].version<17;
  const foreignKeys=get('PRAGMA foreign_keys').foreign_keys;
  if(rebuilding&&foreignKeys){db.exec('PRAGMA foreign_keys=OFF');if(get('PRAGMA foreign_keys').foreign_keys!==0)fail('ASSISTANT_INBOX_CONFLICT');}
  try{transaction(() => {
    const versions = all('SELECT version FROM assistant_inbox_meta');
    if (versions.length && (versions.length !== 1 || ![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41].includes(versions[0].version))) fail('ASSISTANT_INBOX_UNSUPPORTED_SCHEMA');
    if(versions[0]?.version>=14&&!get("SELECT name FROM sqlite_master WHERE type='table' AND name='assistant_pass_continuations'"))
      fail('ASSISTANT_INBOX_CONFLICT'); // Missing history is corruption, never a fresh retry budget.
    db.exec(`
      CREATE TABLE IF NOT EXISTS assistant_inbox_sources (
        source_key TEXT PRIMARY KEY, scope_json TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'active'
          CHECK(state IN ('active','paused','revoked')), revision INTEGER NOT NULL DEFAULT 0,
        cursor TEXT, cursor_revision INTEGER NOT NULL DEFAULT 0, next_poll_at INTEGER NOT NULL DEFAULT 0,
        poll_token TEXT, poll_expires_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS assistant_inbox_events (
        event_key TEXT PRIMARY KEY, source_key TEXT NOT NULL REFERENCES assistant_inbox_sources(source_key),
        event_id TEXT NOT NULL, event_revision TEXT NOT NULL, original_task_id TEXT, task_id TEXT,
        wake INTEGER NOT NULL CHECK(wake IN (0,1)), processed INTEGER NOT NULL DEFAULT 0,
        acked INTEGER NOT NULL DEFAULT 0, ack_token TEXT, ack_expires_at INTEGER,
        UNIQUE(source_key,event_id,event_revision)
      );
      CREATE INDEX IF NOT EXISTS assistant_inbox_pending ON assistant_inbox_events(source_key,processed);
      CREATE TABLE IF NOT EXISTS assistant_inbox_tasks (
        source_key TEXT NOT NULL REFERENCES assistant_inbox_sources(source_key), task_id TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('accepted','waiting_owner','paused','done','revoked')),
        revision INTEGER NOT NULL, authority_binding_id TEXT, authority_revision INTEGER, PRIMARY KEY(source_key,task_id)
      );
      CREATE TABLE IF NOT EXISTS assistant_inbox_deliveries (
        delivery_id TEXT PRIMARY KEY, source_key TEXT NOT NULL, task_id TEXT NOT NULL,
        task_revision INTEGER NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('leased','started','complete','uncertain','not_accepted')),
        scheduled INTEGER NOT NULL DEFAULT 0 CHECK(scheduled IN (0,1)),
        kind TEXT NOT NULL DEFAULT 'task' CHECK(kind IN ('task','provision')),
        native_thread_id TEXT,
        native_started INTEGER NOT NULL DEFAULT 0 CHECK(native_started IN (0,1)),
        expires_at INTEGER NOT NULL, external_receipt TEXT
      );
      CREATE TABLE IF NOT EXISTS assistant_inbox_delivery_events (
        delivery_id TEXT NOT NULL REFERENCES assistant_inbox_deliveries(delivery_id),
        event_key TEXT NOT NULL REFERENCES assistant_inbox_events(event_key),
        PRIMARY KEY(delivery_id,event_key)
      );
      -- The primary key starts with delivery_id. Dispatch looks up each
      -- pending event in the opposite direction across retained history.
      CREATE INDEX IF NOT EXISTS assistant_inbox_delivery_by_event ON assistant_inbox_delivery_events(event_key,delivery_id);
      CREATE TABLE IF NOT EXISTS assistant_inbox_streams (
        source_key TEXT NOT NULL REFERENCES assistant_inbox_sources(source_key), stream_id TEXT NOT NULL,
        signal_revision TEXT NOT NULL, signal_generation INTEGER NOT NULL DEFAULT 1,
        completed_generation INTEGER NOT NULL DEFAULT 0, initial_cursor TEXT, cursor TEXT, cursor_revision INTEGER NOT NULL DEFAULT 0,
        next_poll_at INTEGER NOT NULL DEFAULT 0, poll_token TEXT, poll_expires_at INTEGER, poll_generation INTEGER,
        PRIMARY KEY(source_key,stream_id)
      );
    `);
    if (versions[0]?.version === 1) {
      // SQLite DDL and the schema marker commit together. Existing cursors,
      // leases, revocations and uncertain deliveries survive the forward upgrade.
      db.exec("ALTER TABLE assistant_inbox_tasks ADD COLUMN authority_binding_id TEXT; ALTER TABLE assistant_inbox_tasks ADD COLUMN authority_revision INTEGER; ALTER TABLE assistant_inbox_deliveries ADD COLUMN scheduled INTEGER NOT NULL DEFAULT 0; ALTER TABLE assistant_inbox_deliveries ADD COLUMN kind TEXT NOT NULL DEFAULT 'task'; ALTER TABLE assistant_inbox_deliveries ADD COLUMN native_thread_id TEXT; ALTER TABLE assistant_inbox_deliveries ADD COLUMN native_started INTEGER NOT NULL DEFAULT 0;");
      run('UPDATE assistant_inbox_meta SET version=2');
    }
    // Forward-only additive upgrade keeps old leases/cursors and ambiguous
    // deliveries intact. The new column contains a UUID only, never an answer.
    if (!versions.length || versions[0].version < 3) {
      db.exec('ALTER TABLE assistant_inbox_events ADD COLUMN owner_question_id TEXT');
      run('UPDATE assistant_inbox_meta SET version=3');
    }
    // The additive stream journal is in the SAME private database. No cursor,
    // uncertain delivery, ACK or task generation is reset during this upgrade.
    if (versions.length && versions[0].version < 4) run('UPDATE assistant_inbox_meta SET version=4');
    if (!versions.length || versions[0].version < 5) {
      db.exec('ALTER TABLE assistant_inbox_events ADD COLUMN ack_started INTEGER NOT NULL DEFAULT 0 CHECK(ack_started IN (0,1)); ALTER TABLE assistant_inbox_events ADD COLUMN ack_attempt_token TEXT; ALTER TABLE assistant_inbox_events ADD COLUMN ack_retry_at INTEGER NOT NULL DEFAULT 0');
      // A previous external lease might already have reached its provider.
      // Upgrade never turns that ambiguity into a fresh write permission.
      run(`UPDATE assistant_inbox_events SET ack_started=1 WHERE acked=0 AND ack_token IS NOT NULL
        AND source_key IN (SELECT source_key FROM assistant_inbox_sources WHERE json_extract(scope_json,'$.provider')!='trelio')`);
      run('UPDATE assistant_inbox_meta SET version=5');
    }
    if(!versions.length || versions[0].version<6){
      // SAME private journal, forward-only structural routing. Legacy external
      // rows gain no guessed mapping/read proof and existing ambiguous native
      // deliveries/ACK fences/cursors are retained byte-for-byte.
      db.exec(`ALTER TABLE assistant_inbox_sources ADD COLUMN configuration_revision INTEGER;
        ALTER TABLE assistant_inbox_events ADD COLUMN conversation_key TEXT;
        ALTER TABLE assistant_inbox_events ADD COLUMN provider_wake INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE assistant_inbox_events ADD COLUMN dispatch_source_key TEXT;
        ALTER TABLE assistant_inbox_events ADD COLUMN route_id TEXT;
        ALTER TABLE assistant_inbox_events ADD COLUMN route_source_revision INTEGER;
        ALTER TABLE assistant_inbox_events ADD COLUMN route_checked_at INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE assistant_inbox_events ADD COLUMN dispatched INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE assistant_inbox_events ADD COLUMN read_delivery_id TEXT;
        ALTER TABLE assistant_inbox_delivery_events ADD COLUMN conversation_key TEXT;
        ALTER TABLE assistant_inbox_delivery_events ADD COLUMN route_id TEXT;
        ALTER TABLE assistant_inbox_delivery_events ADD COLUMN route_source_revision INTEGER;
        ALTER TABLE assistant_inbox_delivery_events ADD COLUMN event_ordinal INTEGER CHECK(event_ordinal>=0 AND event_ordinal<100);`);
      run('UPDATE assistant_inbox_meta SET version=6');
    }
    if(!versions.length||versions[0].version<7){
      // A new native read-back may confirm an OLD uncertain route under the
      // current source generation. Keep this closed verification revision in
      // the SAME source journal so a lost health response is recoverable after
      // restart. Migration never invents it from legacy processed/acked bits.
      db.exec('ALTER TABLE assistant_inbox_sources ADD COLUMN ack_verified_revision INTEGER CHECK(ack_verified_revision>=0 AND ack_verified_revision<=2147483647)');
      db.exec('ALTER TABLE assistant_inbox_events ADD COLUMN ack_verify_only INTEGER NOT NULL DEFAULT 0 CHECK(ack_verify_only IN (0,1))');
      run('UPDATE assistant_inbox_meta SET version=7');
    }
    if(!versions.length||versions[0].version<8){
      // The SAME private journal retains only the exact original RFC822 digest
      // earned by a trusted full-body read. It is not body text, a new vault or
      // native processing authority. Legacy processed/ACK bits invent no hash.
      db.exec('ALTER TABLE assistant_inbox_events ADD COLUMN read_original_sha256 TEXT CHECK(read_original_sha256 IS NULL OR (length(read_original_sha256)=64 AND read_original_sha256 NOT GLOB \'*[^0-9a-f]*\'))');
      run('UPDATE assistant_inbox_meta SET version=8');
    }
    const createIntakes=(table='assistant_owner_intakes')=>db.exec(`CREATE TABLE IF NOT EXISTS ${table}(
      id TEXT PRIMARY KEY, original_event_id TEXT NOT NULL, event_key TEXT NOT NULL REFERENCES assistant_inbox_events(event_key),
      account_key TEXT NOT NULL, native_event_id TEXT NOT NULL, native_revision TEXT NOT NULL,
      owner_identity_id TEXT, source_key TEXT NOT NULL REFERENCES assistant_inbox_sources(source_key), source_revision INTEGER NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','provisioning','ready','started','uncertain','waiting_owner','complete')),
      provision_id TEXT NOT NULL, delivery_id TEXT NOT NULL, thread_id TEXT, native_started INTEGER NOT NULL DEFAULT 0 CHECK(native_started IN(0,1)),
      outcome_receipt TEXT, outcome_state TEXT, settled INTEGER NOT NULL DEFAULT 0 CHECK(settled IN(0,1)), next_check_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
      kind TEXT NOT NULL DEFAULT 'owner_command' CHECK(kind IN('owner_command','route_existing')),
      frozen INTEGER NOT NULL DEFAULT 0 CHECK(frozen IN(0,1)), redirect_from_intake_id TEXT, conversation_key TEXT,
      outcome_route_id TEXT, outcome_task_id TEXT,
      UNIQUE(account_key,native_event_id,native_revision,source_key,source_revision));`);

    createIntakes();
    if(versions.length&&versions[0].version<10&&!all('PRAGMA table_info(assistant_owner_intakes)').some(column=>column.name==='kind')){
      // Forward migration preserves every original UUID, native-start fence,
      // lease, source generation and receipt. Only route_existing has no owner
      // identity. Empty/legacy rows never acquire that new role by inference.
      createIntakes('assistant_owner_intakes_v10');
      const oldColumns='id,original_event_id,event_key,account_key,native_event_id,native_revision,owner_identity_id,source_key,source_revision,state,provision_id,delivery_id,thread_id,native_started,outcome_receipt,outcome_state,settled,next_check_at,created_at';
      db.exec(`INSERT INTO assistant_owner_intakes_v10(${oldColumns}) SELECT ${oldColumns} FROM assistant_owner_intakes; DROP TABLE assistant_owner_intakes; ALTER TABLE assistant_owner_intakes_v10 RENAME TO assistant_owner_intakes;`);
    }
    db.exec(`UPDATE assistant_owner_intakes SET conversation_key=(SELECT e.conversation_key FROM assistant_inbox_events e WHERE e.event_key=assistant_owner_intakes.event_key) WHERE conversation_key IS NULL;
      CREATE TABLE IF NOT EXISTS assistant_source_intake_events(
      intake_id TEXT NOT NULL REFERENCES assistant_owner_intakes(id), original_event_id TEXT NOT NULL,
      event_key TEXT NOT NULL REFERENCES assistant_inbox_events(event_key), account_key TEXT NOT NULL,
      native_event_id TEXT NOT NULL,native_revision TEXT NOT NULL,ordinal INTEGER NOT NULL CHECK(ordinal>=0 AND ordinal<100),
      PRIMARY KEY(intake_id,event_key),UNIQUE(intake_id,original_event_id),UNIQUE(intake_id,ordinal));
      CREATE INDEX IF NOT EXISTS assistant_source_intake_original ON assistant_source_intake_events(account_key,native_event_id,native_revision);
      CREATE UNIQUE INDEX IF NOT EXISTS assistant_route_intake_active ON assistant_owner_intakes(source_key,source_revision,conversation_key)
        WHERE kind='route_existing' AND state!='complete';
      INSERT OR IGNORE INTO assistant_source_intake_events(intake_id,original_event_id,event_key,account_key,native_event_id,native_revision,ordinal)
        SELECT id,original_event_id,event_key,account_key,native_event_id,native_revision,0 FROM assistant_owner_intakes;`);
    if(!versions.length||versions[0].version<11){
      // Additive diagnostic metadata only: keep every delivery ID, native-start
      // bit, cursor, event, receipt and lease unchanged. Legacy causes are null.
      db.exec(`ALTER TABLE assistant_inbox_deliveries ADD COLUMN failure_code TEXT;
        ALTER TABLE assistant_inbox_deliveries ADD COLUMN failure_stage TEXT;`);
    }
    if(!versions.length||versions[0].version<12){
      // Structural retry intent in the SAME delivery, before any recovery HTTP.
      // Existing start bits, events, cursors, receipts and schedules are intact.
      db.exec('ALTER TABLE assistant_inbox_deliveries ADD COLUMN pass_recovery_json TEXT');
    }
    if(!versions.length||versions[0].version<13){
      // Separate additive intent: never rewrite the original native-start bit
      // or the older bit-zero recovery receipt. Each owner-reviewed NEW turn
      // has its own monotonic start fence in the SAME delivery journal.
      db.exec('ALTER TABLE assistant_inbox_deliveries ADD COLUMN pass_continuation_json TEXT');
    }
    // Keep the entire original v13 JSON byte-for-byte. New definition-scoped
    // budgets append to this SAME SQLite journal, not a replacement delivery,
    // history truncation or reset. Indexed latest/count reads remain bounded
    // even for a long-running human goal with many legitimate continuations.
    db.exec(`CREATE TABLE IF NOT EXISTS assistant_pass_continuations(
      delivery_id TEXT NOT NULL REFERENCES assistant_inbox_deliveries(delivery_id),
      ordinal INTEGER NOT NULL CHECK(ordinal>=1), prerequisite_key TEXT NOT NULL,
      intent_json TEXT NOT NULL, PRIMARY KEY(delivery_id,ordinal));
      CREATE INDEX IF NOT EXISTS assistant_continuation_budget ON assistant_pass_continuations(delivery_id,prerequisite_key);`);
    const hasAckPolicy=all('PRAGMA table_info(assistant_inbox_events)').some(column=>column.name==='automatic_ack');
    if(versions[0]?.version>=15&&!hasAckPolicy)fail('ASSISTANT_INBOX_CONFLICT');
    if(!hasAckPolicy)db.exec('ALTER TABLE assistant_inbox_events ADD COLUMN automatic_ack INTEGER NOT NULL DEFAULT 1 CHECK(automatic_ack IN (0,1))');
    // A restrictive structural policy only. Existing rows, cursors, processed
    // bits and unknown write fences are preserved; migration never claims ACK.
    const replyColumns=all('PRAGMA table_info(assistant_owner_intakes)').map(column=>column.name);
    if(versions[0]?.version>=16&&(!replyColumns.includes('reply_receipt_id')||!replyColumns.includes('reply_message_id')))
      fail('ASSISTANT_INBOX_CONFLICT');
    if(!replyColumns.includes('reply_receipt_id'))db.exec('ALTER TABLE assistant_owner_intakes ADD COLUMN reply_receipt_id TEXT');
    if(!replyColumns.includes('reply_message_id'))db.exec('ALTER TABLE assistant_owner_intakes ADD COLUMN reply_message_id INTEGER CHECK(reply_message_id IS NULL OR (reply_message_id>0 AND reply_message_id<2147483648))');
    // Only attempt/positive-native IDs persist. A missing result remains
    // unknown across restart; neither text nor a new task/Run is journaled.
    const recoveryColumns=all('PRAGMA table_info(assistant_owner_intakes)').map(column=>column.name);
    if(versions[0]?.version>=17&&['retry_of_id','retry_ordinal','retry_prerequisite','retry_terminal_turn_id'].some(name=>!recoveryColumns.includes(name)))fail('ASSISTANT_INBOX_CONFLICT');
    if(!recoveryColumns.includes('retry_of_id')){
      // SQLite cannot drop the original five-column UNIQUE constraint. Rebuild
      // this ONE owned table transactionally, retaining every old row/column,
      // FK name, positive receipt and monotonic native-start bit. Retry rows
      // append a new native intake/marker; they never rewrite an old attempt.
      const constraint='UNIQUE(account_key,native_event_id,native_revision,source_key,source_revision)';
      const ddl=get("SELECT sql FROM sqlite_master WHERE type='table' AND name='assistant_owner_intakes'")?.sql;
      if(typeof ddl!=='string'||ddl.split(constraint).length!==2
        ||recoveryColumns.some(name=>!/^[a-z_]+$/u.test(name)))fail('ASSISTANT_INBOX_CONFLICT');
      const next=ddl.replace(/^CREATE TABLE (?:IF NOT EXISTS )?(?:"assistant_owner_intakes"|assistant_owner_intakes)(?=\s*\()/iu,'CREATE TABLE assistant_owner_intakes_v17')
        .replace(constraint,`retry_of_id TEXT, retry_ordinal INTEGER NOT NULL DEFAULT 0 CHECK(retry_ordinal>=0 AND retry_ordinal<=20),
          retry_prerequisite TEXT, retry_terminal_turn_id TEXT,
          UNIQUE(account_key,native_event_id,native_revision,source_key,source_revision,retry_ordinal)`);
      if(next===ddl||!next.startsWith('CREATE TABLE assistant_owner_intakes_v17'))fail('ASSISTANT_INBOX_CONFLICT');
      const indexes=all("SELECT type,name FROM sqlite_master WHERE tbl_name='assistant_owner_intakes' AND type IN('index','trigger')");
      if(indexes.some(value=>value.type==='trigger'||!value.name.startsWith('sqlite_autoindex_')&&value.name!=='assistant_route_intake_active'))fail('ASSISTANT_INBOX_CONFLICT');
      db.exec(next);
      const columns=recoveryColumns.map(name=>`"${name}"`).join(',');
      db.exec(`INSERT INTO assistant_owner_intakes_v17(${columns}) SELECT ${columns} FROM assistant_owner_intakes;
        DROP TABLE assistant_owner_intakes; ALTER TABLE assistant_owner_intakes_v17 RENAME TO assistant_owner_intakes;
        CREATE UNIQUE INDEX assistant_route_intake_active ON assistant_owner_intakes(source_key,source_revision,conversation_key)
          WHERE kind='route_existing' AND state!='complete';`);
      if(all('PRAGMA foreign_key_check').length)fail('ASSISTANT_INBOX_CONFLICT');
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS assistant_intake_retry_parent ON assistant_owner_intakes(retry_of_id) WHERE retry_of_id IS NOT NULL');
    // Read state and business processing are independent. These UUIDs retain
    // the SAME native exact-body intake witness and the ORIGINAL ACK attempt's
    // selected basis. Migration never invents a read or rewrites an uncertain
    // legacy task-material ACK into permission for a fresh provider write.
    const modelReadColumns=all('PRAGMA table_info(assistant_inbox_events)').map(column=>column.name);
    for(const name of ['model_read_intake_id','ack_model_read_intake_id']){
      if(versions[0]?.version>=18&&!modelReadColumns.includes(name))fail('ASSISTANT_INBOX_CONFLICT');
      if(!modelReadColumns.includes(name))db.exec(`ALTER TABLE assistant_inbox_events ADD COLUMN ${name} TEXT`);
    }
    const deliveryColumns=all('PRAGMA table_info(assistant_inbox_deliveries)').map(column=>column.name);
    if(versions[0]?.version>=19&&!deliveryColumns.includes('model_capacity_json'))fail('ASSISTANT_INBOX_CONFLICT');
    if(!deliveryColumns.includes('model_capacity_json'))db.exec('ALTER TABLE assistant_inbox_deliveries ADD COLUMN model_capacity_json TEXT');
    const abandonColumns=all('PRAGMA table_info(assistant_owner_intakes)').map(column=>column.name);
    if(versions[0]?.version>=20&&!abandonColumns.includes('reply_abandon_receipt_id'))fail('ASSISTANT_INBOX_CONFLICT');
    // Technical no-send settlement has its own one-attempt UUID fence. Never
    // reuse/clear the provider attempt, invent a message ID or rewrite history.
    if(!abandonColumns.includes('reply_abandon_receipt_id'))db.exec('ALTER TABLE assistant_owner_intakes ADD COLUMN reply_abandon_receipt_id TEXT');
    const ownerCapacityColumns=all('PRAGMA table_info(assistant_owner_intakes)').map(column=>column.name);
    if(versions[0]?.version>=21&&!ownerCapacityColumns.includes('model_capacity_json'))fail('ASSISTANT_INBOX_CONFLICT');
    // Additive structural state only: preserve all original messages, receipts,
    // native-start bits and reply fences, including old uncertain attempts.
    if(!ownerCapacityColumns.includes('model_capacity_json'))db.exec('ALTER TABLE assistant_owner_intakes ADD COLUMN model_capacity_json TEXT');
    const provisionColumns=all('PRAGMA table_info(assistant_owner_intakes)').map(column=>column.name);
    if(versions[0]?.version>=22&&!provisionColumns.includes('provision_review_json'))fail('ASSISTANT_INBOX_CONFLICT');
    // Add a nullable witness only. No original event, start bit, chat, lease,
    // provider fence or historical receipt is rewritten during migration.
    if(!provisionColumns.includes('provision_review_json'))db.exec('ALTER TABLE assistant_owner_intakes ADD COLUMN provision_review_json TEXT');
    const readonlyColumns=all('PRAGMA table_info(assistant_owner_intakes)').map(column=>column.name);
    for(const name of ['readonly_recovery_json','intake_prerequisite']){
      if(versions[0]?.version>=23&&!readonlyColumns.includes(name))fail('ASSISTANT_INBOX_CONFLICT');
      // Additive structural witnesses only. Never rewrite the original attempt,
      // provider fence, model-read/ACK basis, lease or negative receipt.
      if(!readonlyColumns.includes(name))db.exec(`ALTER TABLE assistant_owner_intakes ADD COLUMN ${name} TEXT`);
    }
    const preparedColumns=all('PRAGMA table_info(assistant_owner_intakes)').map(column=>column.name);
    if(versions[0]?.version>=27&&!preparedColumns.includes('prepared_reply_json'))fail('ASSISTANT_INBOX_CONFLICT');
    // Additive only. The original cancellation/start/lease/receipt and every
    // unknown legacy provider attempt stay byte-for-byte unchanged.
    if(!preparedColumns.includes('prepared_reply_json'))db.exec('ALTER TABLE assistant_owner_intakes ADD COLUMN prepared_reply_json TEXT');
    const answeredColumns=all('PRAGMA table_info(assistant_owner_intakes)').map(column=>column.name);
    if(versions[0]?.version>=28&&!answeredColumns.includes('answered_recovery_json'))fail('ASSISTANT_INBOX_CONFLICT');
    // Independent pre-HTTP intent. Never replace the old readonly JSON, start
    // bit, parent receipt or original event during this nullable-only upgrade.
    if(!answeredColumns.includes('answered_recovery_json'))db.exec('ALTER TABLE assistant_owner_intakes ADD COLUMN answered_recovery_json TEXT');
    const triageColumns=all('PRAGMA table_info(assistant_owner_intakes)').map(column=>column.name);
    if(versions[0]?.version>=29&&!triageColumns.includes('triage_provision_json'))fail('ASSISTANT_INBOX_CONFLICT');
    // Nullable addition only. Legacy started markers still require live
    // native/backend evidence. No old row is made eligible by migration.
    if(!triageColumns.includes('triage_provision_json'))db.exec('ALTER TABLE assistant_owner_intakes ADD COLUMN triage_provision_json TEXT');
    if(versions[0]?.version>=30&&!get("SELECT name FROM sqlite_master WHERE type='table' AND name='assistant_triage_ignore_reconciliations'"))
      fail('ASSISTANT_INBOX_CONFLICT');
    // Separate receipt history. Migration neither reopens a cancelled pass
    // nor invents an attempted reconciliation for earlier rows.
    db.exec(`CREATE TABLE IF NOT EXISTS assistant_triage_ignore_reconciliations (
      intake_id TEXT PRIMARY KEY REFERENCES assistant_owner_intakes(id) ON DELETE CASCADE,
      original_receipt_id TEXT NOT NULL, terminal_turn_id TEXT NOT NULL, receipt_id TEXT
    )`);
    if(versions[0]?.version>=31&&!get("SELECT name FROM sqlite_master WHERE type='table' AND name='assistant_task_provision_recoveries'"))
      fail('ASSISTANT_INBOX_CONFLICT');
    // A separate marker prevents a corrected technical start from replacing
    // any old thread, start bit or uncertain business record in schema30.
    db.exec(`CREATE TABLE IF NOT EXISTS assistant_task_provision_recoveries (
      delivery_id TEXT PRIMARY KEY REFERENCES assistant_inbox_deliveries(delivery_id) ON DELETE CASCADE,
      original_thread_id TEXT NOT NULL, marker_id TEXT NOT NULL UNIQUE,
      started INTEGER NOT NULL CHECK(started IN (0,1)), thread_id TEXT
    )`);
    if(versions[0]?.version>=32&&['assistant_retired_task_writers','assistant_task_writer_retirement_attempts']
      .some(name=>!get("SELECT name FROM sqlite_master WHERE type='table' AND name=?",name)))fail('ASSISTANT_INBOX_CONFLICT');
    // Keep the original delivery/slots/uncertainty intact. This journal cell
    // records only server retirement and the subsequent protected-key release.
    db.exec(`CREATE TABLE IF NOT EXISTS assistant_retired_task_writers (
      delivery_id TEXT PRIMARY KEY REFERENCES assistant_inbox_deliveries(delivery_id) ON DELETE RESTRICT,
      receipt_id TEXT NOT NULL UNIQUE, receipt_json TEXT NOT NULL,
      released INTEGER NOT NULL DEFAULT 0 CHECK(released IN (0,1))
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS assistant_task_writer_retirement_attempts (
      delivery_id TEXT PRIMARY KEY REFERENCES assistant_inbox_deliveries(delivery_id) ON DELETE RESTRICT,
      pass_id TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE, lease_revision INTEGER NOT NULL CHECK(lease_revision>=0)
    )`);
    if(versions[0]?.version>=37&&!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='assistant_reconciliation_deliveries'"))
      fail('ASSISTANT_INBOX_CONFLICT');
    // Link new work to the original retired pass permanently. An older host
    // cannot open this inbox once the first restricted delivery is claimed.
    db.exec(`CREATE TABLE IF NOT EXISTS assistant_reconciliation_deliveries (
      delivery_id TEXT PRIMARY KEY REFERENCES assistant_inbox_deliveries(delivery_id),
      original_id TEXT NOT NULL REFERENCES assistant_retired_task_writers(delivery_id),
      previous_receipt_id TEXT NOT NULL,
      notification_id TEXT UNIQUE,
      UNIQUE(original_id,previous_receipt_id)
    )`);
    const materialColumn=all('PRAGMA table_info(assistant_reconciliation_deliveries)').some(row=>row.name==='scheduled_material_json');
    if(versions[0]?.version>=38&&!materialColumn)fail('ASSISTANT_INBOX_CONFLICT');
    if(!materialColumn)db.exec('ALTER TABLE assistant_reconciliation_deliveries ADD COLUMN scheduled_material_json TEXT');
    if(versions[0]?.version>=41&&!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='assistant_scheduled_reports'"))
      fail('ASSISTANT_INBOX_CONFLICT');
    // Same calendar slot can get a different native delivery after an
    // interruption. Its one report keeps the original provider intent and
    // selected account across follow-ups. The journal stores only a digest.
    db.exec(`CREATE TABLE IF NOT EXISTS assistant_scheduled_reports (
      binding_id TEXT NOT NULL, due_at INTEGER NOT NULL,
      operation_id TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
      PRIMARY KEY(binding_id,due_at)
    )`);
    const retiredColumns=all('PRAGMA table_info(assistant_retired_task_writers)').map(column=>column.name);
    if(versions[0]?.version>=33&&!retiredColumns.includes('inspection_started')) fail('ASSISTANT_INBOX_CONFLICT');
    if(!retiredColumns.includes('inspection_started'))db.exec(`ALTER TABLE assistant_retired_task_writers
      ADD COLUMN inspection_started INTEGER NOT NULL DEFAULT 0 CHECK(inspection_started IN (0,1))`);
    if(versions[0]?.version>=34&&!retiredColumns.includes('outcome_marker'))fail('ASSISTANT_INBOX_CONFLICT');
    if(!retiredColumns.includes('outcome_marker'))db.exec(`ALTER TABLE assistant_retired_task_writers
      ADD COLUMN outcome_marker TEXT`);
    if(versions[0]?.version>=35&&!retiredColumns.includes('outcome_repair_marker'))fail('ASSISTANT_INBOX_CONFLICT');
    // A disproved first dispatch keeps its original marker. Its one exact
    // correction gets a distinct terminal fence across restarts and rollback.
    if(!retiredColumns.includes('outcome_repair_marker'))db.exec(`ALTER TABLE assistant_retired_task_writers
      ADD COLUMN outcome_repair_marker TEXT`);
    if(versions[0]?.version>=39&&!retiredColumns.includes('read_only_settlement_receipt_id'))fail('ASSISTANT_INBOX_CONFLICT');
    if(!retiredColumns.includes('read_only_settlement_receipt_id'))
      db.exec('ALTER TABLE assistant_retired_task_writers ADD COLUMN read_only_settlement_receipt_id TEXT');
    // One normal wake delivery can succeed one stopped schedule. Keep the
    // original receipt and business uncertainty. A restart recovers exactly
    // the same begin arguments; it cannot select another answer or task.
    if(versions[0]?.version>=36&&!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='assistant_retired_answer_deliveries'"))
      fail('ASSISTANT_INBOX_CONFLICT');
    db.exec(`CREATE TABLE IF NOT EXISTS assistant_retired_answer_deliveries (
      original_id TEXT PRIMARY KEY REFERENCES assistant_retired_task_writers(delivery_id) ON DELETE RESTRICT,
      delivery_id TEXT NOT NULL UNIQUE REFERENCES assistant_inbox_deliveries(delivery_id) ON DELETE CASCADE,
      review_json TEXT NOT NULL, draft_basis_json TEXT, notification_id TEXT NOT NULL UNIQUE
    )`);
    // Empty additive tables remain compatible with v31. Fence older workers
    // before the first request can leave the device.
    if(versions.length)run('UPDATE assistant_inbox_meta SET version=?',Math.max(31,versions[0].version));
    else run('INSERT INTO assistant_inbox_meta(version) VALUES (31)');
    if(rebuilding&&all('PRAGMA foreign_key_check').length)fail('ASSISTANT_INBOX_CONFLICT');
  });}finally{
    if(rebuilding&&foreignKeys){db.exec('PRAGMA foreign_keys=ON');if(get('PRAGMA foreign_keys').foreign_keys!==foreignKeys)fail('ASSISTANT_INBOX_CONFLICT');}
  }
  const source = scope => {
    const row = get('SELECT * FROM assistant_inbox_sources WHERE source_key=?', scope.key);
    if (!row || row.scope_json !== JSON.stringify(scope)) fail('ASSISTANT_INBOX_SOURCE_REQUIRED');
    return row;
  };
  const activeSource = scope => {
    const row = source(scope);
    if (row.state !== 'active') fail('ASSISTANT_INBOX_SOURCE_INACTIVE');
    return row;
  };
  const validPoll = (scope, token) => {
    const row = activeSource(scope);
    if (row.poll_token !== token || row.poll_expires_at <= time()) fail('ASSISTANT_INBOX_STALE_POLL');
    return row;
  };
  const validStreamPoll = (scope, streamId, token, generation) => {
    activeSource(scope);
    const row=get('SELECT * FROM assistant_inbox_streams WHERE source_key=? AND stream_id=?',scope.key,streamId);
    if(!row || row.poll_token!==token || row.poll_expires_at<=time() || row.poll_generation!==generation)
      fail('ASSISTANT_INBOX_STALE_POLL');
    return row;
  };
  // Both account and child-stream pages enter the exact same event journal.
  // Keep dedup/snapshot/bounds in one implementation under the caller's tx.
  const releasePendingTriageOriginal=(scope,event)=>{
    const accountKey=digest([scope.origin,scope.assistantId,scope.provider,scope.accountId]);
    const claims=all(`SELECT i.* FROM assistant_owner_intakes i JOIN assistant_source_intake_events b ON b.intake_id=i.id
      WHERE b.account_key=? AND b.native_event_id=? AND (b.native_revision=? OR ?='email') AND i.kind='route_existing'`,accountKey,event.id,event.revision,scope.provider);
    for(const claim of claims){
      if(claim.frozen||claim.state!=='pending')continue;
      run("DELETE FROM assistant_source_intake_events WHERE intake_id=? AND native_event_id=? AND (native_revision=? OR ?='email')",claim.id,event.id,event.revision,scope.provider);
      const remaining=all('SELECT * FROM assistant_source_intake_events WHERE intake_id=? ORDER BY ordinal',claim.id);
      if(!remaining.length)run('DELETE FROM assistant_owner_intakes WHERE id=?',claim.id);
      else{
        // Stable original UUIDs survive; only the still-local ordering is
        // compacted before the first native request freezes the batch.
        run('DELETE FROM assistant_source_intake_events WHERE intake_id=?',claim.id);
        remaining.forEach((entry,index)=>run('INSERT INTO assistant_source_intake_events(intake_id,original_event_id,event_key,account_key,native_event_id,native_revision,ordinal) VALUES(?,?,?,?,?,?,?)',
          entry.intake_id,entry.original_event_id,entry.event_key,entry.account_key,entry.native_event_id,entry.native_revision,index));
        const first=remaining[0];run('UPDATE assistant_owner_intakes SET original_event_id=?,event_key=?,native_event_id=?,native_revision=? WHERE id=?',
          first.original_event_id,first.event_key,first.native_event_id,first.native_revision,claim.id);
      }
    }
  };
  // Backpressure applies to outstanding work. Completed deliveries and
  // settled batch references are immutable history and consume no queue slot.
  const assertIntakeRoom=(count,newIntake=true)=>{
    if(get(`SELECT count(*) AS n FROM assistant_source_intake_events b
      JOIN assistant_owner_intakes i ON i.id=b.intake_id WHERE i.settled=0`).n+count>MAX_EVENTS
      ||newIntake&&get('SELECT count(*) AS n FROM assistant_owner_intakes WHERE settled=0').n>=MAX_EVENTS)fail('ASSISTANT_INBOX_FULL');
  };
  const commitEvents = (scope,page) => {
    let added=0;
    for(const event of page){
      const key=digest([scope.key,event.id,event.revision]);
      if(scope.provider==='trelio'&&!event.automaticAck)inputError();
      if(event.conversationKey && !assistantConversationKeyMatches(scope.provider,event.conversationKey))inputError();
      const existing=get('SELECT original_task_id,wake,owner_question_id,conversation_key,provider_wake FROM assistant_inbox_events WHERE event_key=?',key);
      if(existing){
        // Replayed legacy metadata cannot re-enable a suppressed range ACK.
        // Already-started attempts retain their original verify-only fence.
        if(!event.automaticAck)run('UPDATE assistant_inbox_events SET automatic_ack=0 WHERE event_key=?',key);
        if(existing.original_task_id!==event.taskId || existing.wake!==Number(event.wake)
          || existing.owner_question_id!==event.ownerQuestionId)fail('ASSISTANT_INBOX_EVENT_CHANGED');
        if(event.conversationKey===null && ['telegram','email','max'].includes(scope.provider))continue; // Never erase a newer hint on legacy replay.
        if(existing.conversation_key===null && event.conversationKey && ['telegram','email','max'].includes(scope.provider)){
          // A verified newer provider may enrich legacy ABSENCE once. This
          // adds no route/read/processed/ACK authority and never revives an
          // already handled event. A known key can never be replaced later.
          run('UPDATE assistant_inbox_events SET conversation_key=?,provider_wake=? WHERE event_key=?',event.conversationKey,Number(event.providerWake),key);
        }else if(existing.conversation_key!==event.conversationKey||existing.provider_wake!==Number(event.providerWake))fail('ASSISTANT_INBOX_EVENT_CHANGED');
        continue;
      }
      const pending=get('SELECT count(*) AS total FROM assistant_inbox_events WHERE processed=0').total;
      if(pending>=MAX_PENDING)fail('ASSISTANT_INBOX_FULL');
      run('INSERT INTO assistant_inbox_events(event_key,source_key,event_id,event_revision,original_task_id,task_id,wake,owner_question_id,conversation_key,provider_wake,automatic_ack) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        key,scope.key,event.id,event.revision,event.taskId,event.taskId,Number(event.wake),event.ownerQuestionId,event.conversationKey,Number(event.providerWake),Number(event.automaticAck));
      if(event.ownerIdentityId!==null){
        if(!['telegram','max'].includes(scope.provider)||!event.conversationKey||!event.providerWake||event.taskId!==null||event.wake)inputError();
        const accountKey=digest([scope.origin,scope.assistantId,scope.provider,scope.accountId]);
        const revision=source(scope).configuration_revision;
        if(!Number.isSafeInteger(revision)||revision<0)fail('ASSISTANT_INBOX_CONFLICT');
        // A later source-company poll can prove this SAME original was an
        // owner command. Only an unfrozen routing batch may yield it; already
        // admitted/native-started work retains its exact role and global fence.
        releasePendingTriageOriginal(scope,event);
        if(get('SELECT 1 FROM assistant_source_intake_events WHERE account_key=? AND native_event_id=? AND native_revision=?',accountKey,event.id,event.revision)){added++;continue;}
        assertIntakeRoom(1);
        run(`INSERT INTO assistant_owner_intakes(id,original_event_id,event_key,account_key,native_event_id,native_revision,
          owner_identity_id,source_key,source_revision,provision_id,delivery_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(account_key,native_event_id,native_revision,source_key,source_revision,retry_ordinal) DO NOTHING`,randomUUID(),randomUUID(),key,accountKey,event.id,event.revision,
          event.ownerIdentityId,scope.key,revision,randomUUID(),randomUUID(),time());
      }
      added++;
    }
    run(`INSERT OR IGNORE INTO assistant_source_intake_events(intake_id,original_event_id,event_key,account_key,native_event_id,native_revision,ordinal)
      SELECT id,original_event_id,event_key,account_key,native_event_id,native_revision,0 FROM assistant_owner_intakes WHERE kind='owner_command'`);
    return added;
  };
  const delivery = id => {
    const row = get('SELECT * FROM assistant_inbox_deliveries WHERE delivery_id=?', uuid(id));
    if (!row) fail('ASSISTANT_INBOX_DELIVERY_REQUIRED');
    return row;
  };
  const readRetiredWriter = row => {
    const recorded=get('SELECT receipt_id,receipt_json,released,outcome_marker,outcome_repair_marker FROM assistant_retired_task_writers WHERE delivery_id=?',row.delivery_id);
    if(!recorded)return null;
    const receipt=validateAssistantTaskWriterRetirement(JSON.parse(recorded.receipt_json));
    const scope=JSON.parse(get('SELECT scope_json FROM assistant_inbox_sources WHERE source_key=?',row.source_key).scope_json);
    const outcomeMarker=recorded.outcome_marker===null?null:uuid(recorded.outcome_marker);
    const outcomeRepairMarker=recorded.outcome_repair_marker===null?null:uuid(recorded.outcome_repair_marker);
    if(outcomeRepairMarker&&(!outcomeMarker||[outcomeMarker,receipt.receiptId,row.delivery_id].includes(outcomeRepairMarker)))
      fail('ASSISTANT_INBOX_CONFLICT');
    const settled=row.state==='complete'&&outcomeMarker&&recorded.released===1&&typeof row.external_receipt==='string';
    if(row.kind!=='task'||!settled&&(row.state!=='uncertain'||row.external_receipt!==null)||row.native_started!==1
      ||receipt.receiptId!==recorded.receipt_id||receipt.deliveryId!==row.delivery_id||receipt.taskId!==row.task_id
      ||scope.provider!=='trelio'||receipt.companyId!==scope.companyId
      ||receipt.assistantId!==scope.assistantId||receipt.deviceId!==scope.bindingId)fail('ASSISTANT_INBOX_CONFLICT');
    return Object.freeze({receipt,released:recorded.released===1,...(outcomeMarker?{outcomeMarker}:{}),
      ...(outcomeRepairMarker?{outcomeRepairMarker}:{})});
  };
  const readWriterRetirementAttempt = row => {
    const attempt=get('SELECT pass_id,request_id,lease_revision FROM assistant_task_writer_retirement_attempts WHERE delivery_id=?',row.delivery_id);
    if(!attempt)return null;
    if(row.kind!=='task'||row.state!=='uncertain'||row.native_started!==1||row.external_receipt!==null)
      fail('ASSISTANT_INBOX_CONFLICT');
    return Object.freeze({passId:uuid(attempt.pass_id),clientRequestId:uuid(attempt.request_id),
      leaseRevision:integer(attempt.lease_revision,0,2_147_483_647)});
  };
  const mutableDelivery = id => {
    const row=delivery(id);
    if(readRetiredWriter(row)||readWriterRetirementAttempt(row))fail('ASSISTANT_INBOX_STALE_DELIVERY');
    return row;
  };
  // The due time advances in the same transaction that completes a scheduled
  // successor. That settles dispatch of the prior slot without settling its
  // unknown effects. A mention-driven early review does not consume a slot.
  const reconciliationOwnerWake = `SELECT 1 FROM assistant_inbox_delivery_events de
    JOIN assistant_inbox_events e ON e.event_key=de.event_key
    WHERE de.delivery_id=h.delivery_id AND e.event_id=h.notification_id AND e.owner_question_id IS NULL`;
  const retirementBlocksOrdinaryWork = `${unresolvedRetirement}
    AND NOT EXISTS (
      SELECT 1 FROM assistant_reconciliation_deliveries h
      JOIN assistant_inbox_deliveries n ON n.delivery_id=h.delivery_id
      WHERE (h.original_id=d.delivery_id OR h.previous_receipt_id=w.receipt_id)
        AND n.scheduled=1 AND n.state='complete'
        AND NOT EXISTS (${reconciliationOwnerWake}))`;
  const isTaskWriterRetired = taskId => Boolean(get(`SELECT 1 FROM assistant_retired_task_writers w
    JOIN assistant_inbox_deliveries d ON d.delivery_id=w.delivery_id
    WHERE d.task_id=? AND ${retirementBlocksOrdinaryWork} LIMIT 1`,taskId));
  const deferredAnswer="n.state='not_accepted' AND n.native_started=0 AND n.external_receipt='host:retired-answer-not-admitted'";
  const answerEvent=(row,questionId)=>all(`SELECT e.* FROM assistant_inbox_events e
    JOIN assistant_inbox_sources s ON s.source_key=e.source_key
    WHERE s.state='active' AND json_extract(s.scope_json,'$.provider')='trelio' AND e.source_key=?
      AND e.dispatch_source_key IS NULL AND e.task_id=? AND e.original_task_id=e.task_id AND e.owner_question_id IS NOT NULL
      AND (? IS NULL OR e.owner_question_id=?) AND e.wake=1 AND e.dispatched=0 AND e.processed=0 AND e.acked=1
      AND NOT EXISTS (SELECT 1 FROM assistant_inbox_delivery_events de WHERE de.event_key=e.event_key
        AND NOT EXISTS (SELECT 1 FROM assistant_retired_answer_deliveries h JOIN assistant_inbox_deliveries n ON n.delivery_id=h.delivery_id
          WHERE h.original_id=? AND n.delivery_id=de.delivery_id AND ${deferredAnswer})
        AND NOT EXISTS (SELECT 1 FROM assistant_reconciliation_deliveries h JOIN assistant_inbox_deliveries n ON n.delivery_id=h.delivery_id
          WHERE h.original_id=? AND n.delivery_id=de.delivery_id AND n.state='not_accepted' AND n.native_started=0
            AND n.external_receipt='host:reconcile-not-admitted'))
      ORDER BY e.rowid LIMIT 2`,row.source_key,row.task_id,questionId,questionId,row.delivery_id,row.delivery_id);
  // Once a complete ordinary answer has a successor, both ledgers retain the
  // old attempt as history. Only a definitively refused first begin can make
  // the same still-pending answer available to the restricted path.
  const establishedAnswer=`EXISTS(SELECT 1 FROM assistant_retired_answer_deliveries a JOIN assistant_inbox_deliveries n
    ON n.delivery_id=a.delivery_id WHERE a.original_id=d.delivery_id AND NOT (${deferredAnswer}))`;
  // The original answer remains attached to its own interrupted delivery.
  // Select only a sole native wake for the same task/source. An external
  // event, an added notice or a successor cannot substitute for that answer.
  const ordinaryAnswerDelivery=`d.kind='task' AND d.scheduled=0 AND d.native_started=1
    AND NOT EXISTS(SELECT 1 FROM assistant_retired_answer_deliveries a WHERE a.delivery_id=d.delivery_id)
    AND (SELECT count(*) FROM assistant_inbox_delivery_events de WHERE de.delivery_id=d.delivery_id)=1
    AND EXISTS(SELECT 1 FROM assistant_inbox_delivery_events de
      JOIN assistant_inbox_events e ON e.event_key=de.event_key
      JOIN assistant_inbox_sources s ON s.source_key=d.source_key
      WHERE de.delivery_id=d.delivery_id AND e.source_key=d.source_key AND e.task_id=d.task_id
        AND e.original_task_id=d.task_id AND e.dispatch_source_key IS NULL AND e.conversation_key IS NULL
        AND e.owner_question_id IS NOT NULL AND e.wake=1 AND e.acked=1
        AND json_extract(s.scope_json,'$.provider')='trelio')`;
  const ordinaryAnswerSource=id=>{
    const row=get(`SELECT e.event_id,e.owner_question_id FROM assistant_inbox_deliveries d
      JOIN assistant_inbox_delivery_events de ON de.delivery_id=d.delivery_id
      JOIN assistant_inbox_events e ON e.event_key=de.event_key
      WHERE d.delivery_id=? AND ${ordinaryAnswerDelivery}`,id);
    return row?{notificationId:uuid(row.event_id),questionId:uuid(row.owner_question_id)}:null;
  };
  // The device slot stays occupied until the native writer release is
  // committed. An uncertain historical result can still fence its own task
  // and external effects after releasing the slot for independent work.
  const unreleasedDelivery = `d.state IN ('leased','started','uncertain') AND ${deliveryWithoutReleasedWriter}`;
  const hasActiveDelivery = () => Boolean(get(`SELECT 1 FROM assistant_inbox_deliveries d WHERE ${unreleasedDelivery} LIMIT 1`));
  const taskProvisionRecovery = row => {
    const record=get('SELECT * FROM assistant_task_provision_recoveries WHERE delivery_id=?',row.delivery_id);
    if(!record)return null;
    if(row.kind!=='provision'||!row.native_started||uuid(record.original_thread_id)!==row.native_thread_id
      ||uuid(record.marker_id)===row.delivery_id||![0,1].includes(record.started)
      ||record.thread_id!==null&&(!record.started||uuid(record.thread_id)===row.native_thread_id))
      fail('ASSISTANT_INBOX_CONFLICT');
    return Object.freeze({markerId:record.marker_id,started:Boolean(record.started),threadId:record.thread_id});
  };
  const canRecoverTaskProvision = row => {
    // Only the exact catalogue-policy failure after native thread registration
    // qualifies. A lost start or any possibly executed task stays uncertain.
    if(row.kind!=='provision'||row.state!=='uncertain'||!row.native_started||!UUID.test(row.native_thread_id??'')
      ||row.failure_code!=='ASSISTANT_CODEX_EXECUTION_POLICY_UNAVAILABLE'||row.failure_stage!=='native_started'
      ||row.pass_continuation_json!==null
      ||get('SELECT 1 FROM assistant_pass_continuations WHERE delivery_id=? LIMIT 1',row.delivery_id)
      ||get('SELECT 1 FROM assistant_inbox_delivery_events WHERE delivery_id=? LIMIT 1',row.delivery_id))return false;
    const source=get('SELECT state,scope_json FROM assistant_inbox_sources WHERE source_key=?',row.source_key);
    const task=get('SELECT state,revision FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?',row.source_key,row.task_id);
    return source?.state==='active'&&JSON.parse(source.scope_json).provider==='trelio'
      &&task?.state==='accepted'&&task.revision===row.task_revision;
  };
  const recoverExpired = () => {
    // Only a lease that never crossed the external-call boundary may retry.
    // Once `started`, loss of the response is uncertain, even after a crash.
    run("DELETE FROM assistant_inbox_delivery_events WHERE delivery_id IN (SELECT delivery_id FROM assistant_inbox_deliveries WHERE state='leased' AND expires_at<=?)", time());
    run("DELETE FROM assistant_inbox_deliveries WHERE state='leased' AND expires_at<=?", time());
    run("UPDATE assistant_inbox_deliveries SET state='uncertain' WHERE state='started' AND expires_at<=?", time());
  };
  const deliveryEvents=id=>all(`SELECT e.event_key,e.event_id,e.event_revision,e.wake,e.owner_question_id,
    de.conversation_key,de.route_id,de.route_source_revision,de.event_ordinal,s.scope_json AS event_scope_json
    FROM assistant_inbox_events e JOIN assistant_inbox_sources s ON s.source_key=e.source_key
    JOIN assistant_inbox_delivery_events de ON de.event_key=e.event_key WHERE de.delivery_id=? ORDER BY coalesce(de.event_ordinal,e.rowid) LIMIT 100`,id);
  const assertExternalDeliverySnapshot=job=>{
    // Native source rechecks happen outside SQLite; close the remaining local
    // race synchronously at prepare/start/renew. A paused/reconfigured/rerouted
    // source cannot revive a delivery snapshot that was allocated earlier.
    const invalid=get(`SELECT 1 FROM assistant_inbox_events e JOIN assistant_inbox_sources s ON s.source_key=e.source_key
      JOIN assistant_inbox_delivery_events de ON de.event_key=e.event_key WHERE de.delivery_id=?
      AND json_extract(s.scope_json,'$.provider')!='trelio' AND (s.state!='active' OR e.conversation_key IS NOT NULL AND (
        e.dispatch_source_key IS NULL OR e.dispatch_source_key!=? OR e.task_id IS NULL OR e.task_id!=?
        OR de.conversation_key IS NULL OR de.conversation_key!=e.conversation_key OR de.route_id IS NULL OR e.route_id IS NULL OR de.route_id!=e.route_id
        OR de.route_source_revision IS NULL OR s.configuration_revision IS NULL OR de.route_source_revision!=s.configuration_revision
        OR e.route_source_revision IS NULL OR e.route_source_revision!=de.route_source_revision)) LIMIT 1`,
      job.delivery_id,job.source_key,job.task_id);
    if(invalid)fail('ASSISTANT_INBOX_STALE_DELIVERY');
  };
  return {
    register(scopeInput) {
      const scope = scopeOf(scopeInput);
      return transaction(() => {
        if (!get('SELECT 1 FROM assistant_inbox_sources WHERE source_key=?', scope.key)
          && get('SELECT count(*) AS total FROM assistant_inbox_sources').total >= 256) fail('ASSISTANT_INBOX_FULL');
        run('INSERT OR IGNORE INTO assistant_inbox_sources(source_key,scope_json) VALUES (?,?)', scope.key, JSON.stringify(scope));
        const row = source(scope);
        return { revision: row.revision, state: row.state };
      });
    },
    setSourceState(scopeInput, { state, expectedRevision }) {
      const scope = scopeOf(scopeInput);
      if (!['active', 'paused', 'revoked'].includes(state)) inputError();
      integer(expectedRevision, 0, Number.MAX_SAFE_INTEGER);
      return transaction(() => {
        const row = source(scope);
        if (row.revision !== expectedRevision || row.state === 'revoked') fail('ASSISTANT_INBOX_CONFLICT');
        if (row.state !== state) {
          run('UPDATE assistant_inbox_sources SET state=?,revision=revision+1,poll_token=NULL,poll_expires_at=NULL WHERE source_key=?', state, scope.key);
          run('UPDATE assistant_inbox_streams SET poll_token=NULL,poll_expires_at=NULL,poll_generation=NULL WHERE source_key=?',scope.key);
          // A source pause/restore cycle invalidates outstanding workers too;
          // merely seeing "active" again must not revive an earlier lease.
          run('UPDATE assistant_inbox_events SET ack_token=NULL,ack_expires_at=NULL WHERE source_key=? AND acked=0', scope.key);
          if(scope.provider!=='trelio')run(`UPDATE assistant_inbox_events SET dispatch_source_key=NULL,route_id=NULL,
            route_source_revision=NULL,read_delivery_id=NULL,task_id=NULL WHERE source_key=? AND processed=0`,scope.key);
          run("DELETE FROM assistant_inbox_delivery_events WHERE delivery_id IN (SELECT delivery_id FROM assistant_inbox_deliveries WHERE source_key=? AND state='leased')", scope.key);
          run("DELETE FROM assistant_inbox_deliveries WHERE source_key=? AND state='leased'", scope.key);
        }
        return { state, revision: row.revision + Number(row.state !== state) };
      });
    },
    observeExternalSourceRevision(scopeInput,nativeRevision){
      const scope=scopeOf(scopeInput);if(scope.provider==='trelio')inputError();integer(nativeRevision,0,2_147_483_647);
      return transaction(()=>{
        const row=source(scope);
        if(row.configuration_revision!==null && nativeRevision<row.configuration_revision)fail('ASSISTANT_INBOX_CONFLICT');
        if(row.configuration_revision!==nativeRevision){
        // Changed source configuration never resets a native stream cursor or
        // adopts an old route/read proof. Explicit current server routes must
        // select the target again; unprocessed refs remain durable throughout.
        run(`UPDATE assistant_inbox_events SET dispatch_source_key=NULL,route_id=NULL,route_source_revision=NULL,
          read_delivery_id=NULL,task_id=NULL WHERE source_key=? AND processed=0`,scope.key);
        run('UPDATE assistant_inbox_sources SET configuration_revision=?,ack_verified_revision=NULL WHERE source_key=?',nativeRevision,scope.key);
        }
        if(row.state!=='active')return;
        // Only an actual native CANCELLED receipt permits another generation.
        // Keep the old lease/outcome immutable and preserve the original event
        // UUID, so native created-event uniqueness remains effective forever.
        const cancelled=all(`SELECT i.* FROM assistant_owner_intakes i WHERE i.source_key=? AND i.state='complete'
          AND i.outcome_state='cancelled' AND i.outcome_receipt IS NOT NULL AND i.source_revision<?
          AND NOT EXISTS(SELECT 1 FROM assistant_owner_intakes n WHERE n.account_key=i.account_key
            AND n.native_event_id=i.native_event_id AND n.native_revision=i.native_revision
            AND (n.outcome_state IN('created','routed','replied','reply_abandoned','ignored','redirected') OR n.source_key=i.source_key
              AND (n.source_revision>i.source_revision OR n.source_revision=i.source_revision AND n.retry_ordinal>i.retry_ordinal)))`,scope.key,nativeRevision);
        for(const old of cancelled){
          const originals=all('SELECT * FROM assistant_source_intake_events WHERE intake_id=? ORDER BY ordinal',old.id);
          assertIntakeRoom(originals.length);
          const next=randomUUID();
          run(`INSERT INTO assistant_owner_intakes(id,original_event_id,event_key,account_key,native_event_id,native_revision,
            owner_identity_id,source_key,source_revision,provision_id,delivery_id,created_at,kind,conversation_key)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,next,old.original_event_id,old.event_key,old.account_key,old.native_event_id,old.native_revision,
            old.owner_identity_id,scope.key,nativeRevision,randomUUID(),randomUUID(),time(),old.kind,old.conversation_key);
          for(const original of originals)run('INSERT INTO assistant_source_intake_events(intake_id,original_event_id,event_key,account_key,native_event_id,native_revision,ordinal) VALUES(?,?,?,?,?,?,?)',
            next,original.original_event_id,original.event_key,original.account_key,original.native_event_id,original.native_revision,original.ordinal);
        }
        // Pending has never provisioned or admitted a native intake; changing
        // its still-unstarted generation cannot duplicate an unknown create.
        run("UPDATE assistant_owner_intakes SET source_revision=?,next_check_at=0 WHERE source_key=? AND state='pending' AND native_started=0 AND frozen=0",nativeRevision,scope.key);
      });
    },
    /** One bounded poll per exact source binding; the host performs provider I/O. */
    claimPoll(scopeInput) {
      const scope = scopeOf(scopeInput);
      return transaction(() => {
        const row = activeSource(scope), timestamp = time();
        if (row.next_poll_at > timestamp || (row.poll_token && row.poll_expires_at > timestamp)) return null;
        const token = randomUUID();
        run('UPDATE assistant_inbox_sources SET poll_token=?,poll_expires_at=? WHERE source_key=?', token, timestamp + LEASE_MS, scope.key);
        return { token, cursor: row.cursor, cursorRevision: row.cursor_revision };
      });
    },
    commitPage(scopeInput, { token, cursorRevision, nextCursor, hasMore, events, streams=[] }) {
      const scope = scopeOf(scopeInput); uuid(token); integer(cursorRevision, 0, Number.MAX_SAFE_INTEGER);
      if (nextCursor !== null) opaque(nextCursor, 2048);
      if (typeof hasMore !== 'boolean' || (hasMore && nextCursor === null) || !Array.isArray(events) || events.length > MAX_PAGE) inputError();
      const page = events.map(eventOf);
      if(!Array.isArray(streams) || streams.length>(scope.provider==='max'?1000:MAX_PAGE) || streams.length && scope.provider==='trelio')inputError();
      const hints=streams.map(value=>{
        object(value,['id','revision','initialCursor']);return {id:opaque(value.id,64),revision:opaque(value.revision,128),
          initialCursor:value.initialCursor==null?null:opaque(value.initialCursor,2048)};
      });
      if(new Set(hints.map(value=>value.id)).size!==hints.length)inputError();
      return transaction(() => {
        const row = validPoll(scope, token);
        if (row.cursor_revision !== cursorRevision || (hasMore && nextCursor === row.cursor)) fail('ASSISTANT_INBOX_CONFLICT');
        for(const hint of hints){
          const old=get('SELECT signal_revision,signal_generation FROM assistant_inbox_streams WHERE source_key=? AND stream_id=?',scope.key,hint.id);
          if(old?.signal_revision===hint.revision)continue;
          if(!old && get('SELECT count(*) AS total FROM assistant_inbox_streams').total>=MAX_STREAMS)fail('ASSISTANT_INBOX_FULL');
          if(old)integer(old.signal_generation+1,1,Number.MAX_SAFE_INTEGER);
          // A hint is durable BEFORE the account cursor can advance. Do not
          // overwrite child cursor/lease/ORIGINAL account seed or claim that
          // the new signal is done. A newer seed could skip earlier messages.
          run(`INSERT INTO assistant_inbox_streams(source_key,stream_id,signal_revision,initial_cursor,next_poll_at) VALUES (?,?,?,?,?)
            ON CONFLICT(source_key,stream_id) DO UPDATE SET signal_revision=excluded.signal_revision,
              signal_generation=signal_generation+1,next_poll_at=min(next_poll_at,excluded.next_poll_at)`,
            scope.key,hint.id,hint.revision,hint.initialCursor,time());
        }
        const added=commitEvents(scope,page);
        // Cursor and durable event acceptance share one transaction. A full
        // inbox or conflicting event rolls BOTH back, so no page gets lost.
        run('UPDATE assistant_inbox_sources SET cursor=?,cursor_revision=cursor_revision+1,next_poll_at=?,poll_token=NULL,poll_expires_at=NULL WHERE source_key=?',
          nextCursor, hasMore ? time() : time() + 300_000, scope.key);
        return { added, cursorRevision: cursorRevision + 1 };
      });
    },
    /** The host resolves native stream identity; this table grants no provider
     * access. Final streams sleep until a NEW durable native account hint. */
    dueStreamPolls(scopeInput,{limit=4}={}) {
      const scope=scopeOf(scopeInput);activeSource(scope);integer(limit,1,MAX_PAGE);
      return all(`SELECT stream_id,next_poll_at FROM assistant_inbox_streams WHERE source_key=?
        AND signal_generation>completed_generation AND next_poll_at<=?
        AND NOT (?='email' AND stream_id='email-initial-unread/v1')
        AND (poll_token IS NULL OR poll_expires_at<=?) ORDER BY next_poll_at,stream_id LIMIT ?`,scope.key,time(),scope.provider,time(),limit)
        .map(row=>({streamId:row.stream_id,nextPollAt:row.next_poll_at}));
    },
    hasPendingStreams(scopeInput) {
      const scope=scopeOf(scopeInput);activeSource(scope);
      // Legacy unread seeds remain durable for inspection; they are no longer
      // automatic work. Do not consume/reset their cursor or any event/ACK fence.
      return Boolean(get("SELECT 1 FROM assistant_inbox_streams WHERE source_key=? AND signal_generation>completed_generation AND NOT (?='email' AND stream_id='email-initial-unread/v1') LIMIT 1",scope.key,scope.provider));
    },
    claimStreamPoll(scopeInput,streamId) {
      const scope=scopeOf(scopeInput);streamId=opaque(streamId,64);
      return transaction(()=>{
        activeSource(scope);
        if(scope.provider==='email'&&streamId==='email-initial-unread/v1')return null;
        const row=get('SELECT * FROM assistant_inbox_streams WHERE source_key=? AND stream_id=?',scope.key,streamId),timestamp=time();
        if(!row || row.signal_generation<=row.completed_generation || row.next_poll_at>timestamp
          || row.poll_token && row.poll_expires_at>timestamp)return null;
        const token=randomUUID();
        run('UPDATE assistant_inbox_streams SET poll_token=?,poll_expires_at=?,poll_generation=? WHERE source_key=? AND stream_id=?',
          token,timestamp+LEASE_MS,row.signal_generation,scope.key,streamId);
        return {token,cursor:row.cursor,cursorRevision:row.cursor_revision,generation:row.signal_generation,initialCursor:row.initial_cursor};
      });
    },
    commitStreamPage(scopeInput,{streamId,token,cursorRevision,generation,nextCursor,hasMore,events}) {
      const scope=scopeOf(scopeInput);streamId=opaque(streamId,64);uuid(token);
      integer(cursorRevision,0,Number.MAX_SAFE_INTEGER);integer(generation,1,Number.MAX_SAFE_INTEGER);
      opaque(nextCursor,2048);
      if(typeof hasMore!=='boolean' || !Array.isArray(events) || events.length>MAX_PAGE)inputError();
      const page=events.map(eventOf);
      return transaction(()=>{
        const row=validStreamPoll(scope,streamId,token,generation);
        if(row.cursor_revision!==cursorRevision || hasMore && nextCursor===row.cursor)fail('ASSISTANT_INBOX_CONFLICT');
        const added=commitEvents(scope,page);
        // Only the generation CLAIMED before provider I/O can be completed.
        // A concurrent newer hint survives final read-back and remains due.
        run(`UPDATE assistant_inbox_streams SET cursor=?,cursor_revision=cursor_revision+1,
          completed_generation=?,next_poll_at=?,poll_token=NULL,poll_expires_at=NULL,poll_generation=NULL
          WHERE source_key=? AND stream_id=?`,nextCursor,hasMore?row.completed_generation:generation,time(),scope.key,streamId);
        return {added,cursorRevision:cursorRevision+1};
      });
    },
    abandonStreamPoll(scopeInput,{streamId,token,generation,retryAfterMs}) {
      const scope=scopeOf(scopeInput);streamId=opaque(streamId,64);uuid(token);
      integer(generation,1,Number.MAX_SAFE_INTEGER);integer(retryAfterMs,30_000,3_600_000);
      return transaction(()=>{
        validStreamPoll(scope,streamId,token,generation);
        run('UPDATE assistant_inbox_streams SET next_poll_at=?,poll_token=NULL,poll_expires_at=NULL,poll_generation=NULL WHERE source_key=? AND stream_id=?',
          time()+retryAfterMs,scope.key,streamId);
      });
    },
    /** Structural lookup in the SAME scoped event journal, never a content
     * index or permission to read/ACK. A trusted provider adapter may resolve
     * an unqualified native ID only from its own previously persisted refs.
     * SQL parameters preserve exact suffixes; no LIKE wildcard or full journal
     * is exposed. Ambiguous/oversized candidates remain an explicit blocker. */
    findEventRefsBySuffix(scopeInput, suffixes) {
      const scope = scopeOf(scopeInput); source(scope);
      if (!Array.isArray(suffixes) || !suffixes.length || suffixes.length > MAX_PAGE
        || new Set(suffixes).size !== suffixes.length) inputError();
      const values = suffixes.map(value => opaque(value, 64));
      const matches = all(`SELECT DISTINCT event_id FROM assistant_inbox_events WHERE source_key=? AND
        (${values.map(() => 'substr(event_id,-length(?))=? COLLATE BINARY').join(' OR ')}) ORDER BY event_id LIMIT 101`,
        scope.key, ...values.flatMap(value => [value, value]));
      if (matches.length > MAX_PAGE) fail('ASSISTANT_INBOX_REFERENCE_AMBIGUOUS');
      return matches.map(row => ({ id: row.event_id }));
    },
    /** Current backend approval, not an inference from an incoming message. */
    applyTaskState(scopeInput, { taskId, state, expectedRevision, authority = null }) {
      const scope = scopeOf(scopeInput); taskId = uuid(taskId); integer(expectedRevision, 0, Number.MAX_SAFE_INTEGER);
      if (!['accepted', 'waiting_owner', 'paused', 'done', 'revoked'].includes(state)) inputError();
      if (authority !== null) {
        object(authority, ['bindingId', 'revision']);
        authority = { bindingId: uuid(authority.bindingId), revision: integer(authority.revision, 0, Number.MAX_SAFE_INTEGER) };
      }
      return transaction(() => {
        activeSource(scope);
        const old = get('SELECT * FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?', scope.key, taskId);
        if (!old && get('SELECT count(*) AS total FROM assistant_inbox_tasks').total >= 10_000) fail('ASSISTANT_INBOX_FULL');
        if ((old?.revision ?? 0) !== expectedRevision) fail('ASSISTANT_INBOX_CONFLICT');
        if (old?.authority_binding_id) {
          if (!authority || old.authority_binding_id !== authority.bindingId || authority.revision < old.authority_revision) fail('ASSISTANT_INBOX_CONFLICT');
          if (authority.revision === old.authority_revision) {
            if (old.state !== state) fail('ASSISTANT_INBOX_CONFLICT');
            return { revision: old.revision };
          }
        } else if (old?.state === 'revoked' && !authority) fail('ASSISTANT_INBOX_CONFLICT');
        // A newer live server decision can resume a removed/re-added assignment;
        // replaying its old revision or dropping provenance cannot. This is only
        // local scheduling state: fresh authorize is still mandatory on dispatch.
        run(`INSERT INTO assistant_inbox_tasks(source_key,task_id,state,revision,authority_binding_id,authority_revision) VALUES (?,?,?,?,?,?)
          ON CONFLICT(source_key,task_id) DO UPDATE SET state=excluded.state,revision=excluded.revision,
            authority_binding_id=excluded.authority_binding_id,authority_revision=excluded.authority_revision`,
          scope.key, taskId, state, expectedRevision + 1, authority?.bindingId ?? null, authority?.revision ?? null);
        return { revision: expectedRevision + 1 };
      });
    },
    taskState(scopeInput, taskId) {
      const scope = scopeOf(scopeInput); taskId = uuid(taskId); source(scope);
      const row = get('SELECT state,revision,authority_binding_id,authority_revision FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?', scope.key, taskId);
      return row ? { state: row.state, revision: row.revision, authority: row.authority_binding_id
        ? { bindingId: row.authority_binding_id, revision: row.authority_revision } : null } : null;
    },
    listTasks(scopeInput) {
      const scope = scopeOf(scopeInput); source(scope);
      return all('SELECT task_id FROM assistant_inbox_tasks WHERE source_key=? ORDER BY task_id LIMIT 10000', scope.key)
        .map(row => ({ taskId: row.task_id, ...this.taskState(scopeInput, row.task_id) }));
    },
    /** Bounded source enumeration contains no labels, credentials or content. */
    listSources() {
      return all('SELECT scope_json,state FROM assistant_inbox_sources ORDER BY source_key LIMIT 256')
        .map(row => ({ scope: scopeInputWithoutKey(JSON.parse(row.scope_json)), state: row.state }));
    },
    /** Failed read-only polls retain their cursor and durable bounded backoff. */
    abandonPoll(scopeInput, { token, retryAfterMs }) {
      const scope = scopeOf(scopeInput); uuid(token); integer(retryAfterMs, 30_000, 3_600_000);
      return transaction(() => {
        validPoll(scope, token);
        run('UPDATE assistant_inbox_sources SET next_poll_at=?,poll_token=NULL,poll_expires_at=NULL WHERE source_key=?', time() + retryAfterMs, scope.key);
      });
    },
    /** Route only previously unmapped IDs after the host verifies the target. */
    routeEvents(scopeInput, { eventKeys, taskId }) {
      const scope = scopeOf(scopeInput); taskId = uuid(taskId);
      if (!Array.isArray(eventKeys) || !eventKeys.length || eventKeys.length > MAX_PAGE
        || eventKeys.some(key => typeof key !== 'string' || !/^[0-9a-f]{64}$/u.test(key))) inputError();
      return transaction(() => {
        activeSource(scope);
        if (!get('SELECT 1 FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?', scope.key, taskId)) fail('ASSISTANT_INBOX_TASK_REQUIRED');
        for (const key of eventKeys) {
          const row = get('SELECT task_id FROM assistant_inbox_events WHERE source_key=? AND event_key=?', scope.key, key);
          if (!row || (row.task_id !== null && row.task_id !== taskId)) fail('ASSISTANT_INBOX_CONFLICT');
          run('UPDATE assistant_inbox_events SET task_id=? WHERE source_key=? AND event_key=?', taskId, scope.key, key);
        }
      });
    },
    /** Queue unknown INCOMING refs for routing to an existing task only.
     * Cross-company duplicates use the physical account/native identity before
     * any body/model work. The first original UUID survives batching/restarts;
     * owner_command records always take precedence, and ignored originals stay
     * classified without earning processing/ACK. No content enters SQLite. */
    queueExistingTaskIntakes(scopeInput,{sourceRevision,eventKeys}){return transaction(()=>{
      const scope=scopeOf(scopeInput);integer(sourceRevision,0,2_147_483_647);
      if(!['telegram','email','max'].includes(scope.provider)||!Array.isArray(eventKeys)||eventKeys.length>100
        ||new Set(eventKeys).size!==eventKeys.length)inputError();
      if(activeSource(scope).configuration_revision!==sourceRevision)fail('ASSISTANT_INBOX_CONFLICT');
      const accountKey=digest([scope.origin,scope.assistantId,scope.provider,scope.accountId]);
      const selected=eventKeys.map(key=>get('SELECT * FROM assistant_inbox_events WHERE source_key=? AND event_key=?',scope.key,key));
      if(selected.some(event=>!event))fail('ASSISTANT_INBOX_CONFLICT');
      for(const event of selected){
        if(!event.conversation_key||!event.provider_wake||event.task_id!==null||event.processed||event.acked)continue;
        if(event.dispatched||get(`SELECT 1 FROM assistant_inbox_events e JOIN assistant_inbox_sources s ON s.source_key=e.source_key
          WHERE e.event_id=? AND (e.event_revision=? OR ?='email') AND e.task_id IS NOT NULL AND e.route_id IS NOT NULL
          AND s.state='active' AND s.configuration_revision=e.route_source_revision
          AND json_extract(s.scope_json,'$.origin')=? AND json_extract(s.scope_json,'$.assistantId')=?
          AND json_extract(s.scope_json,'$.provider')=? AND json_extract(s.scope_json,'$.accountId')=?`,
          event.event_id,event.event_revision,scope.provider,scope.origin,scope.assistantId,scope.provider,scope.accountId))continue;
        if(get(`SELECT 1 FROM assistant_owner_intakes WHERE account_key=? AND native_event_id=? AND (native_revision=? OR ?='email')`,accountKey,event.event_id,event.event_revision,scope.provider)
          ||get("SELECT 1 FROM assistant_source_intake_events WHERE account_key=? AND native_event_id=? AND (native_revision=? OR ?='email')",accountKey,event.event_id,event.event_revision,scope.provider))continue;
        // A frozen batch cannot absorb a follow-up after its native request.
        // The next batch reuses this conversation's restricted chat only once
        // the previous original outcome/native invocation is fully settled.
        const active=get(`SELECT i.* FROM assistant_owner_intakes i LEFT JOIN assistant_owner_intakes parent ON parent.id=i.redirect_from_intake_id
          WHERE i.account_key=? AND i.kind='route_existing' AND i.state!='complete'
          AND (i.conversation_key=? OR parent.source_key=? AND parent.conversation_key=?) ORDER BY i.created_at LIMIT 1`,
          accountKey,event.conversation_key,scope.key,event.conversation_key);
        if(active&&(active.frozen||active.source_key!==scope.key||active.source_revision!==sourceRevision))continue;
        const count=active?get('SELECT count(*) AS n FROM assistant_source_intake_events WHERE intake_id=?',active.id).n:0;
        if(count>=100)continue;
        assertIntakeRoom(1,!active);
        const original=randomUUID(),intake=active?.id??randomUUID();
        if(!active)run(`INSERT INTO assistant_owner_intakes(id,original_event_id,event_key,account_key,native_event_id,native_revision,
          owner_identity_id,source_key,source_revision,provision_id,delivery_id,created_at,kind,conversation_key) VALUES(?,?,?,?,?,?,NULL,?,?,?,?,?,'route_existing',?)`,
          intake,original,event.event_key,accountKey,event.event_id,event.event_revision,scope.key,sourceRevision,randomUUID(),randomUUID(),time(),event.conversation_key);
        run('INSERT INTO assistant_source_intake_events(intake_id,original_event_id,event_key,account_key,native_event_id,native_revision,ordinal) VALUES(?,?,?,?,?,?,?)',
          intake,original,event.event_key,accountKey,event.event_id,event.event_revision,count);
      }
    });},
    freezeExistingTaskIntake(id){return transaction(()=>{
      const row=this.ownerIntake(id);if(row.kind!=='route_existing'||row.source_state!=='active'||row.source_revision!==row.configuration_revision
        ||!['pending','ready','waiting_owner'].includes(row.state))fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET frozen=1 WHERE id=?',row.id);return this.ownerIntake(row.id);
    });},
    /** Private structural original-event journal. Neither a sender username nor
     * a model-authored "owner" bit can call native task creation. The production
     * host still rereads the exact signed body and linked native owner ID. */
    // Preserve unknown native fences ahead of due rows, but keep future owner
    // questions from occupying the entire bounded page after every restart.
    unreadCancelledIntakes(){return all(`SELECT i.id FROM assistant_owner_intakes i
      JOIN assistant_inbox_sources s ON s.source_key=i.source_key
      WHERE i.kind='owner_command' AND i.state='complete' AND i.outcome_state='cancelled'
        AND i.settled=1 AND i.native_started=1 AND i.reply_receipt_id IS NULL AND i.reply_message_id IS NULL
        AND i.outcome_task_id IS NULL AND i.source_revision=s.configuration_revision AND s.state='active'
        AND i.readonly_recovery_json IS NULL AND i.next_check_at<=? AND i.retry_ordinal<20 AND NOT EXISTS(SELECT 1 FROM assistant_owner_intakes n WHERE n.retry_of_id=i.id)
      ORDER BY i.created_at,i.id LIMIT 20`,time()).map(value=>this.ownerIntake(value.id));},
    retryUnreadOwnerIntake(id,{receiptId,terminalTurnId,prerequisiteKey,capacity=false}){return transaction(()=>{
      const old=this.ownerIntake(id);receiptId=uuid(receiptId);terminalTurnId=uuid(terminalTurnId);
      const episode=old.model_capacity_json?capacityState(JSON.parse(old.model_capacity_json)):null;
      if(typeof capacity!=='boolean'||capacity&&(!episode||episode.waiting||episode.markerId!==old.delivery_id
          ||episode.turnId!==terminalTurnId||episode.nextAt>time())
        ||typeof prerequisiteKey!=='string'||!/^[a-f0-9]{64}$/u.test(prerequisiteKey)
        ||old.readonly_recovery_json!==null||old.kind!=='owner_command'||old.state!=='complete'||old.outcome_state!=='cancelled'||old.settled!==1
        ||old.outcome_receipt!==receiptId||old.native_started!==1||!old.thread_id||old.reply_receipt_id!==null
        ||old.reply_message_id!==null||old.outcome_task_id!==null||old.source_state!=='active'
        ||old.source_revision!==old.configuration_revision||old.retry_ordinal>=20)fail('ASSISTANT_INBOX_CONFLICT');
      const child=get('SELECT id,retry_prerequisite,retry_terminal_turn_id FROM assistant_owner_intakes WHERE retry_of_id=?',old.id);
      if(child){if(child.retry_prerequisite!==prerequisiteKey||child.retry_terminal_turn_id!==terminalTurnId)fail('ASSISTANT_INBOX_CONFLICT');return this.ownerIntake(child.id);}
      if(!capacity&&get(`SELECT 1 FROM assistant_owner_intakes WHERE account_key=? AND native_event_id=? AND native_revision=?
        AND source_key=? AND source_revision=? AND retry_prerequisite=?`,old.account_key,old.native_event_id,old.native_revision,
        old.source_key,old.source_revision,prerequisiteKey))fail('ASSISTANT_INBOX_CONFLICT');
      const originals=all('SELECT * FROM assistant_source_intake_events WHERE intake_id=? ORDER BY ordinal',old.id);
      assertIntakeRoom(originals.length);const next=randomUUID();
      run(`INSERT INTO assistant_owner_intakes(id,original_event_id,event_key,account_key,native_event_id,native_revision,
        owner_identity_id,source_key,source_revision,provision_id,delivery_id,created_at,kind,conversation_key,
        retry_of_id,retry_ordinal,retry_prerequisite,retry_terminal_turn_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        next,old.original_event_id,old.event_key,old.account_key,old.native_event_id,old.native_revision,old.owner_identity_id,
        old.source_key,old.source_revision,randomUUID(),randomUUID(),time(),old.kind,old.conversation_key,
        old.id,old.retry_ordinal+1,prerequisiteKey,terminalTurnId);
      for(const original of originals)run('INSERT INTO assistant_source_intake_events(intake_id,original_event_id,event_key,account_key,native_event_id,native_revision,ordinal) VALUES(?,?,?,?,?,?,?)',
        next,original.original_event_id,original.event_key,original.account_key,original.native_event_id,original.native_revision,original.ordinal);
      // Only the exact, cancelled, unread capacity attempt reuses its permanent
      // owner chat. Its new intake/marker starts with bit zero and fresh native
      // admission; the original row/pass/receipt are never reopened or reset.
      if(capacity)run("UPDATE assistant_owner_intakes SET state='ready',thread_id=?,model_capacity_json=? WHERE id=?",
        old.thread_id,JSON.stringify(episode),next);
      return this.ownerIntake(next);
    });},
    readonlyFailedIntakes(){return all(`SELECT i.id FROM assistant_owner_intakes i
      JOIN assistant_inbox_sources s ON s.source_key=i.source_key
      WHERE i.kind='owner_command' AND i.state='complete' AND i.settled=1 AND i.outcome_state='reply_abandoned'
        AND i.native_started=1 AND i.reply_receipt_id IS NULL AND i.reply_message_id IS NULL
        AND i.reply_abandon_receipt_id=i.outcome_receipt AND i.outcome_task_id IS NULL
        AND i.readonly_recovery_json IS NULL AND i.source_revision=s.configuration_revision AND s.state='active'
        AND i.retry_ordinal<20 AND i.next_check_at<=? AND NOT EXISTS(SELECT 1 FROM assistant_owner_intakes n WHERE n.retry_of_id=i.id)
      ORDER BY i.created_at,i.id LIMIT 20`,time()).map(value=>this.ownerIntake(value.id));},
    technicalReplyIntakes(){return all(`SELECT i.id FROM assistant_owner_intakes i
      JOIN assistant_inbox_sources s ON s.source_key=i.source_key
      WHERE i.kind='owner_command' AND i.state='complete' AND i.settled=1 AND i.outcome_state='replied'
        AND json_extract(s.scope_json,'$.provider')='telegram'
        AND i.native_started=1 AND i.reply_receipt_id=i.outcome_receipt AND i.reply_message_id>0
        AND i.reply_abandon_receipt_id IS NULL AND i.outcome_task_id IS NULL
        AND (i.readonly_recovery_json IS NULL OR json_extract(i.readonly_recovery_json,'$.technicalReplyCorrection') IS NULL)
        AND i.source_revision=s.configuration_revision AND s.state='active' AND i.retry_ordinal<20 AND i.next_check_at<=?
        AND NOT EXISTS(SELECT 1 FROM assistant_owner_intakes n WHERE n.retry_of_id=i.id)
      ORDER BY i.created_at,i.id LIMIT 20`,time()).map(value=>this.ownerIntake(value.id));},
    generationReplyIntakes(){return all(`SELECT i.id FROM assistant_owner_intakes i
      JOIN assistant_inbox_sources s ON s.source_key=i.source_key
      WHERE i.kind='owner_command' AND i.state='complete' AND i.settled=1 AND i.outcome_state='replied'
        AND json_extract(s.scope_json,'$.provider')='telegram'
        AND i.native_started=1 AND i.reply_receipt_id=i.outcome_receipt AND i.reply_message_id>0
        AND i.reply_abandon_receipt_id IS NULL AND i.outcome_task_id IS NULL
        AND i.source_revision=s.configuration_revision AND s.state='active' AND i.retry_ordinal<20 AND i.next_check_at<=?
        AND NOT EXISTS(SELECT 1 FROM assistant_owner_intakes n WHERE n.retry_of_id=i.id)
        AND NOT EXISTS(SELECT 1 FROM assistant_owner_intakes n WHERE n.source_key=i.source_key
          AND n.source_revision=i.source_revision AND n.original_event_id=i.original_event_id
          AND json_extract(n.readonly_recovery_json,'$.generationReplyCorrection')=1)
      ORDER BY i.created_at,i.id LIMIT 20`,time()).map(value=>this.ownerIntake(value.id));},
    dispatchReplyIntakes(){return all(`SELECT i.id FROM assistant_owner_intakes i
      JOIN assistant_inbox_sources s ON s.source_key=i.source_key
      WHERE i.kind='owner_command' AND i.state='complete' AND i.settled=1 AND i.outcome_state='reply_abandoned'
        AND json_extract(s.scope_json,'$.provider')='telegram'
        AND i.native_started=1 AND i.reply_receipt_id IS NULL AND i.reply_message_id IS NULL
        AND i.reply_abandon_receipt_id=i.outcome_receipt AND i.outcome_task_id IS NULL
        AND i.source_revision=s.configuration_revision AND s.state='active' AND i.retry_ordinal<20 AND i.next_check_at<=?
        AND NOT EXISTS(SELECT 1 FROM assistant_owner_intakes n WHERE n.retry_of_id=i.id)
        AND NOT EXISTS(SELECT 1 FROM assistant_owner_intakes n WHERE n.source_key=i.source_key
          AND n.source_revision=i.source_revision AND n.original_event_id=i.original_event_id
          AND json_extract(n.readonly_recovery_json,'$.replyDispatchCorrection')=1)
      ORDER BY i.created_at,i.id LIMIT 20`,time()).map(value=>this.ownerIntake(value.id));},
    cancelledReadonlyIntakes(){return all(`SELECT i.id FROM assistant_owner_intakes i
      JOIN assistant_inbox_sources s ON s.source_key=i.source_key
      WHERE i.kind='owner_command' AND i.state='complete' AND i.settled=1 AND i.outcome_state='cancelled'
        AND json_extract(s.scope_json,'$.provider')='telegram'
        AND i.native_started=1 AND i.outcome_receipt IS NOT NULL AND i.outcome_task_id IS NULL
        AND i.reply_receipt_id IS NULL AND i.reply_message_id IS NULL AND i.reply_abandon_receipt_id IS NULL
        AND i.readonly_recovery_json IS NOT NULL AND i.answered_recovery_json IS NULL AND i.source_revision=s.configuration_revision AND s.state='active'
        AND i.retry_ordinal<20 AND i.next_check_at<=? AND NOT EXISTS(SELECT 1 FROM assistant_owner_intakes n WHERE n.retry_of_id=i.id)
      ORDER BY i.created_at,i.id LIMIT 20`,time()).map(value=>this.ownerIntake(value.id));},
    cancelledContextReadIntakes(){return all(`SELECT i.id FROM assistant_owner_intakes i
      JOIN assistant_inbox_sources s ON s.source_key=i.source_key
      WHERE i.kind='owner_command' AND i.state='complete' AND i.settled=1 AND i.outcome_state='cancelled'
        AND json_extract(s.scope_json,'$.provider')='telegram'
        AND i.native_started=1 AND i.outcome_receipt IS NOT NULL AND i.outcome_task_id IS NULL
        AND i.reply_receipt_id IS NULL AND i.reply_message_id IS NULL AND i.reply_abandon_receipt_id IS NULL
        AND i.readonly_recovery_json IS NULL AND i.retry_of_id IS NULL AND i.retry_ordinal=0
        AND i.model_capacity_json IS NULL AND i.intake_prerequisite IS NOT NULL
        AND i.source_revision=s.configuration_revision AND s.state='active' AND i.next_check_at<=?
        AND NOT EXISTS(SELECT 1 FROM assistant_owner_intakes n WHERE n.retry_of_id=i.id)
      ORDER BY i.created_at,i.id LIMIT 20`,time()).map(value=>this.ownerIntake(value.id));},
    readonlyRecoverySuccessors(id,excludeIntakeId=null){
      const row=this.ownerIntake(id);
      // Inventory, not eligibility: include unsettled/foreign/attempted rows so
      // they cannot disappear behind a SQL success filter. The coordinator
      // validates each row and its fresh native receipt. A ninth row refuses
      // the bounded eight-successor exception; nothing is truncated to success.
      if(excludeIntakeId!==null)uuid(excludeIntakeId);
      return all(`SELECT id FROM assistant_owner_intakes WHERE thread_id=? AND id!=? AND created_at>=? AND (? IS NULL OR id!=?)
        ORDER BY created_at DESC,id DESC LIMIT 9`,row.thread_id,row.id,row.created_at,excludeIntakeId,excludeIntakeId).map(value=>this.ownerIntake(value.id));
    },
    rememberIntakePrerequisite(id,key){return transaction(()=>{
      const row=this.ownerIntake(id);
      if(typeof key!=='string'||!/^[0-9a-f]{64}$/u.test(key)||row.state!=='ready'||row.native_started
        ||row.source_state!=='active'||row.source_revision!==row.configuration_revision)fail('ASSISTANT_INBOX_CONFLICT');
      const recovery=assistantOwnerReadOnlyRecovery(row);
      if(row.readonly_recovery_json&&(!recovery||recovery.prerequisiteKey!==key))fail('ASSISTANT_INBOX_CONFLICT');
      // The separately frozen binding owns its current prerequisite. Preserve
      // the original attempted row's historical prerequisite cell as well as
      // its old JSON; neither is a renewable native-admission certificate.
      if(row.answered_recovery_json===null)run('UPDATE assistant_owner_intakes SET intake_prerequisite=? WHERE id=?',key,row.id);
    });},
    retryReadonlyOwnerIntake(id,witness){return transaction(()=>{
      // This host-only discriminator is deliberately NOT persisted or sent as
      // native authority. The coordinator needs a separate native capability and
      // whole-turn certificate before calling this atomic append. Legacy
      // continuation callers cannot accidentally include an ordinary root.
      const {cancelledContextRead,...nativeWitness}=witness;
      if(cancelledContextRead!==undefined&&cancelledContextRead!==true)fail('ASSISTANT_INBOX_CONFLICT');
      const old=this.ownerIntake(id),metadata=assistantReadOnlyRecoveryMetadata({...nativeWitness,parentIntakeId:id,beginAttempted:false},{local:true});
      if(old.prepared_reply_json!==null)fail('ASSISTANT_INBOX_CONFLICT');
      const prior=old.readonly_recovery_json?assistantReadOnlyRecoveryMetadata(JSON.parse(old.readonly_recovery_json),{local:true}):null;
      if(!metadata||old.readonly_recovery_json&&!prior||old.kind!=='owner_command'||old.state!=='complete'||old.settled!==1
        ||old.native_started!==1||!old.thread_id||old.outcome_receipt!==metadata.receiptId||old.outcome_task_id!==null
        ||old.source_state!=='active'||old.source_revision!==old.configuration_revision||old.retry_ordinal>=20
        ||(old.intake_prerequisite??old.retry_prerequisite)!==metadata.previousPrerequisiteKey)fail('ASSISTANT_INBOX_CONFLICT');
      const cancelledRoot=cancelledContextRead===true&&metadata.readOnlyContinuation===true&&prior===null
        &&old.readonly_recovery_json===null&&old.retry_of_id===null&&old.retry_ordinal===0
        &&old.model_capacity_json===null&&old.scope.provider==='telegram';
      if(cancelledContextRead!==undefined&&!cancelledRoot)fail('ASSISTANT_INBOX_CONFLICT');
      // These are disjoint certificates. A positive send may only receive one
      // explicitly marked correction, never the old absent-provider recovery.
      // The prior correction flag survives every terminal state/restart, so a
      // failed corrective child cannot form an unbounded answer chain.
      // Consume this independent certificate once for the entire original,
      // including after failure/restart. SQL repeats this native boundary; a
      // positive send is never recast as absent and no old lease is renewed.
      if(metadata.replyDispatchCorrection===true){
        // A confirmed provider attempt can NEVER use this edge. Only ordinary
        // immutable negative settlement plus a separately certified terminal
        // materializer refusal may admit ONE new read-only child. The old row,
        // expired lease, abandoned receipt and source-read history stay intact.
        if(old.outcome_state!=='reply_abandoned'||old.reply_receipt_id!==null||old.reply_message_id!==null
          ||old.reply_abandon_receipt_id!==metadata.receiptId||!assistantOwnerReplyCapacityOpen(old)
          ||prior&&(!prior.beginAttempted||prior.parentIntakeId!==old.retry_of_id))fail('ASSISTANT_INBOX_CONFLICT');
      }else if(metadata.generationReplyCorrection===true){
        if(old.outcome_state!=='replied'||old.reply_receipt_id!==metadata.receiptId||!Number.isSafeInteger(old.reply_message_id)
          ||old.reply_message_id<1||old.reply_message_id>2147483647||old.reply_abandon_receipt_id!==null
          ||prior&&(!prior.beginAttempted||prior.parentIntakeId!==old.retry_of_id))fail('ASSISTANT_INBOX_CONFLICT');
      }else if(metadata.readOnlyContinuation===true){
        // Positive native CANCELLED plus an immutable earlier reply-only
        // binding (or the separately certified original file-read root) is
        // different from both a positive send and abandonment.
        // The coordinator independently verifies native ancestry/whole-turn
        // evidence before this atomic same-original append; no flag resets a
        // provider fence, old marker, receipt or the shared twenty-child bound.
        if(old.outcome_state!=='cancelled'||!cancelledRoot&&(!prior?.beginAttempted||prior.parentIntakeId!==old.retry_of_id)
          ||old.reply_receipt_id!==null||old.reply_message_id!==null||old.reply_abandon_receipt_id!==null)
          fail('ASSISTANT_INBOX_CONFLICT');
      }else if(metadata.technicalReplyCorrection===true){
        if(old.outcome_state!=='replied'||old.reply_receipt_id!==metadata.receiptId||!Number.isSafeInteger(old.reply_message_id)
          ||old.reply_message_id<1||old.reply_message_id>2147483647||old.reply_abandon_receipt_id!==null
          ||prior&&!prior.beginAttempted||prior?.technicalReplyCorrection===true||prior?.readOnlyContinuation===true)fail('ASSISTANT_INBOX_CONFLICT');
      }else if(old.outcome_state!=='reply_abandoned'||old.readonly_recovery_json!==null
        ||old.reply_receipt_id!==null||old.reply_message_id!==null||old.reply_abandon_receipt_id!==metadata.receiptId)fail('ASSISTANT_INBOX_CONFLICT');
      const previous=get('SELECT id,readonly_recovery_json FROM assistant_owner_intakes WHERE retry_of_id=?',old.id);
      if(previous){const existing=JSON.parse(previous.readonly_recovery_json??'null');
        if(!existing||JSON.stringify({...existing,beginAttempted:false})!==JSON.stringify(metadata))fail('ASSISTANT_INBOX_CONFLICT');
        return this.ownerIntake(previous.id);}
      if(get(`SELECT 1 FROM assistant_owner_intakes WHERE source_key=? AND source_revision=? AND original_event_id=?
        AND (json_extract(readonly_recovery_json,'$.replyDispatchCorrection')=1
          OR json_extract(readonly_recovery_json,'$.generationReplyCorrection')=1 AND ?=0)`,
          old.source_key,old.source_revision,old.original_event_id,metadata.replyDispatchCorrection===true?1:0))fail('ASSISTANT_INBOX_CONFLICT');
      if(get("SELECT 1 FROM assistant_owner_intakes WHERE account_key=? AND native_event_id=? AND state!='complete'",old.account_key,old.native_event_id))fail('ASSISTANT_INBOX_CONFLICT');
      const originals=all('SELECT * FROM assistant_source_intake_events WHERE intake_id=? ORDER BY ordinal',old.id);
      assertIntakeRoom(originals.length);const next=randomUUID();
      run(`INSERT INTO assistant_owner_intakes(id,original_event_id,event_key,account_key,native_event_id,native_revision,
        owner_identity_id,source_key,source_revision,provision_id,delivery_id,created_at,kind,conversation_key,
        retry_of_id,retry_ordinal,retry_prerequisite,retry_terminal_turn_id,state,thread_id,readonly_recovery_json,intake_prerequisite)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'ready',?,?,?)`,
        next,old.original_event_id,old.event_key,old.account_key,old.native_event_id,old.native_revision,old.owner_identity_id,
        old.source_key,old.source_revision,randomUUID(),randomUUID(),time(),old.kind,old.conversation_key,
        old.id,old.retry_ordinal+1,metadata.prerequisiteKey,metadata.terminalTurnId,old.thread_id,JSON.stringify(metadata),metadata.prerequisiteKey);
      for(const original of originals)run('INSERT INTO assistant_source_intake_events(intake_id,original_event_id,event_key,account_key,native_event_id,native_revision,ordinal) VALUES(?,?,?,?,?,?,?)',
        next,original.original_event_id,original.event_key,original.account_key,original.native_event_id,original.native_revision,original.ordinal);
      return this.ownerIntake(next);
    });},
    startAnsweredSourceAdmission(id,{claimReceiptId,prerequisiteKey}){return transaction(()=>{
      const row=this.ownerIntake(id),legacy=assistantOwnerReadOnlyRecovery(row);
      if(row.answered_recovery_json!==null||!legacy||legacy.readOnlyContinuation!==true
        ||row.kind!=='owner_command'||row.state!=='ready'||row.native_started||row.retry_ordinal!==1
        ||row.retry_of_id!==legacy.parentIntakeId||row.scope.provider!=='telegram'
        ||row.source_state!=='active'||row.source_revision!==row.configuration_revision
        ||row.model_capacity_json!==null||row.prepared_reply_json!==null||row.reply_receipt_id!==null
        ||row.reply_message_id!==null||row.reply_abandon_receipt_id!==null||row.outcome_receipt!==null
        ||row.outcome_state!==null||row.outcome_task_id!==null)fail('ASSISTANT_INBOX_CONFLICT');
      const parent=this.ownerIntake(row.retry_of_id);
      if(parent.state!=='complete'||parent.settled!==1||parent.native_started!==1||parent.outcome_state!=='cancelled'
        ||parent.readonly_recovery_json!==null||parent.answered_recovery_json!==null||parent.retry_of_id!==null
        ||parent.retry_ordinal!==0||parent.model_capacity_json!==null||parent.prepared_reply_json!==null
        ||parent.reply_receipt_id!==null||parent.reply_message_id!==null||parent.reply_abandon_receipt_id!==null
        ||parent.outcome_task_id!==null||parent.outcome_receipt!==legacy.receiptId
        ||parent.intake_prerequisite!==legacy.previousPrerequisiteKey
        ||['source_key','source_revision','account_key','owner_identity_id','conversation_key','thread_id','original_event_id']
          .some(key=>parent[key]!==row[key]))fail('ASSISTANT_INBOX_CONFLICT');
      const intent={schemaVersion:1,claimReceiptId:uuid(claimReceiptId),legacyPrerequisiteKey:legacy.prerequisiteKey,prerequisiteKey};
      assistantOwnerReadOnlyRecovery({...row,answered_recovery_json:JSON.stringify(intent)});
      run('UPDATE assistant_owner_intakes SET answered_recovery_json=? WHERE id=?',JSON.stringify(intent),row.id);
      return this.ownerIntake(row.id);
    });},
    startReadonlyIntakeBegin(id){return transaction(()=>{
      const row=this.ownerIntake(id),metadata=row.readonly_recovery_json?assistantReadOnlyRecoveryMetadata(JSON.parse(row.readonly_recovery_json),{local:true}):null;
      if(row.answered_recovery_json!==null||!metadata||metadata.beginAttempted||row.state!=='ready'||row.native_started||row.source_state!=='active'
        ||row.source_revision!==row.configuration_revision)fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET readonly_recovery_json=? WHERE id=?',JSON.stringify({...metadata,beginAttempted:true}),row.id);
    });},
    ownerIntakes(){return all(`SELECT i.*,s.scope_json FROM assistant_owner_intakes i
      JOIN assistant_inbox_sources s ON s.source_key=i.source_key WHERE (i.state!='complete' OR i.settled=0)
      ORDER BY CASE WHEN i.state IN('started','uncertain') OR (i.state='provisioning' AND i.native_started=1) THEN 0
        WHEN i.next_check_at<=? THEN 1 ELSE 2 END,i.created_at,i.id LIMIT 100`,time())
      .map(row=>({...row,scope:scopeInputWithoutKey(JSON.parse(row.scope_json))}));},
    ownerIntake(id){
      const row=get(`SELECT i.*,e.event_id,e.event_revision,CASE WHEN i.kind='owner_command' THEN e.conversation_key ELSE i.conversation_key END AS conversation_key,s.scope_json,s.state AS source_state,
        s.configuration_revision FROM assistant_owner_intakes i JOIN assistant_inbox_events e ON e.event_key=i.event_key
        JOIN assistant_inbox_sources s ON s.source_key=i.source_key WHERE i.id=?`,uuid(id));
      if(!row)fail('ASSISTANT_INBOX_INTAKE_REQUIRED');
      const originals=all('SELECT original_event_id,event_key,native_event_id,native_revision,ordinal FROM assistant_source_intake_events WHERE intake_id=? ORDER BY ordinal',row.id);
      return {...row,eventIds:originals.map(event=>event.original_event_id),originals,scope:scopeInputWithoutKey(JSON.parse(row.scope_json))};
    },
    intakeModelReadComplete(intakeId){
      // Provider reads and native confirmation may precede an oversized/failed
      // MCP delivery. A history page requires the complete original model witness.
      const row=get(`SELECT count(*) total, count(CASE WHEN e.model_read_intake_id=b.intake_id THEN 1 END) delivered
        FROM assistant_source_intake_events b LEFT JOIN assistant_inbox_events e ON e.event_key=b.event_key
        WHERE b.intake_id=?`,uuid(intakeId));
      return row.total>0&&row.total===row.delivered;
    },
    emailUnsubscribeReference(intakeId,eventId){
      const row=this.ownerIntake(intakeId);eventId=uuid(eventId);
      if(row.kind!=='route_existing'||row.scope.provider!=='email'||row.source_state!=='active'
        ||row.source_revision!==row.configuration_revision||!row.frozen)fail('ASSISTANT_INBOX_CONFLICT');
      const original=get(`SELECT b.native_event_id,b.native_revision,e.read_original_sha256,e.model_read_intake_id
        FROM assistant_source_intake_events b JOIN assistant_inbox_events e ON e.event_key=b.event_key
        WHERE b.intake_id=? AND b.original_event_id=?`,row.id,eventId);
      // A classifier's selection is not proof of body delivery. Reuse the
      // original private RFC822 witness instead of reading a new mail for it.
      if(!original||original.model_read_intake_id!==row.id||!(/^[0-9a-f]{64}$/u).test(original.read_original_sha256??''))fail('ASSISTANT_INBOX_CONFLICT');
      return {eventId,id:original.native_event_id,revision:original.native_revision,originalSha256:original.read_original_sha256};
    },
    prepareOwnerIntake(id){return transaction(()=>{
      const row=this.ownerIntake(id);if(row.state!=='pending'||row.source_state!=='active'||row.source_revision!==row.configuration_revision)
        fail('ASSISTANT_INBOX_CONFLICT');
      const previous=row.retry_of_id?null:row.kind==='route_existing'
        ?get("SELECT thread_id FROM assistant_owner_intakes WHERE source_key=? AND source_revision=? AND conversation_key=? AND kind='route_existing' AND state='complete' AND settled=1 AND thread_id IS NOT NULL ORDER BY created_at DESC LIMIT 1",row.source_key,row.source_revision,row.conversation_key)
        :get("SELECT thread_id FROM assistant_owner_intakes WHERE source_key=? AND owner_identity_id=? AND kind='owner_command' AND state='complete' AND thread_id IS NOT NULL ORDER BY created_at DESC LIMIT 1",row.source_key,row.owner_identity_id);
      run('UPDATE assistant_owner_intakes SET state=?,thread_id=? WHERE id=?',previous?'ready':'provisioning',previous?.thread_id??null,row.id);
      return this.ownerIntake(id);
    });},
    startOwnerIntakeProvision(id){return transaction(()=>{
      const row=this.ownerIntake(id);if(row.state!=='provisioning'||row.native_started)fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET native_started=1 WHERE id=?',row.id);
    });},
    bindOwnerIntakeThread(id,threadId){return transaction(()=>{
      const row=this.ownerIntake(id);threadId=uuid(threadId);
      if(row.state!=='provisioning'||row.thread_id!==null&&row.thread_id!==threadId)fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET thread_id=? WHERE id=?',threadId,row.id);
    });},
    readyOwnerIntake(id){return transaction(()=>{
      const row=this.ownerIntake(id);if(row.state!=='provisioning'||!row.thread_id||!row.native_started)fail('ASSISTANT_INBOX_CONFLICT');
      run("UPDATE assistant_owner_intakes SET state='ready',native_started=0 WHERE id=?",row.id);
    });},
    ownerProvisionReview(id){
      const row=this.ownerIntake(id);
      return row.provision_review_json===null?null:Object.freeze(provisionReview(JSON.parse(row.provision_review_json)));
    },
    prepareOwnerProvisionReview(id,{turnId,markerId}){return transaction(()=>{
      const row=this.ownerIntake(id);turnId=uuid(turnId);markerId=uuid(markerId);
      if(!ownerProvisionCandidate(row)||markerId!==row.provision_id)fail('ASSISTANT_INBOX_CONFLICT');
      const existing=this.ownerProvisionReview(id);
      if(existing){if(existing.turnId!==turnId||existing.markerId!==markerId)fail('ASSISTANT_INBOX_CONFLICT');return existing;}
      const review=provisionReview({turnId,markerId,reviewId:randomUUID(),started:false});
      run('UPDATE assistant_owner_intakes SET provision_review_json=? WHERE id=?',JSON.stringify(review),row.id);
      return Object.freeze(review);
    });},
    startOwnerProvisionReview(id,reviewId){return transaction(()=>{
      const row=this.ownerIntake(id),review=this.ownerProvisionReview(id);reviewId=uuid(reviewId);
      if(!ownerProvisionCandidate(row)||!review||review.started||review.reviewId!==reviewId||review.markerId!==row.provision_id)
        fail('ASSISTANT_INBOX_CONFLICT');
      // Commit directly before the ONE new technical queue submission. Preserve
      // native_started and the old provision ID: neither is reset to allow replay.
      run('UPDATE assistant_owner_intakes SET provision_review_json=? WHERE id=?',JSON.stringify({...review,started:true}),row.id);
    });},
    triageProvision(id){
      const row=this.ownerIntake(id);
      return row.triage_provision_json===null?null:Object.freeze(triageProvision(JSON.parse(row.triage_provision_json)));
    },
    prepareTriageProvision(id,leaseExpiresAt,preCatalogMarkerId=null){return transaction(()=>{
      const row=this.ownerIntake(id),prior=this.triageProvision(id);
      if(!triageProvisionCandidate(row)||prior?.leaseExpiresAt!==undefined&&prior.leaseExpiresAt!==leaseExpiresAt)
        fail('ASSISTANT_INBOX_CONFLICT');
      let priorProvision,priorNativeStartupProvision;
      if(preCatalogMarkerId!==null){
        // Compatibility only for the two earlier staging formats. The old
        // worker may have stopped at a pending native status. A start under
        // the corrected enum, a possible first attach, or any lost business
        // result never earns another new chat.
        if(!prior?.started||!prior.threadId||prior.attachStarted||prior.catalogReadinessVersion===2
          ||prior.originalThreadId!==row.thread_id||prior.markerId!==uuid(preCatalogMarkerId))
          fail('ASSISTANT_INBOX_CONFLICT');
        const abandoned={markerId:prior.markerId,threadId:prior.threadId};
        if(prior.catalogReadinessVersion===1){
          priorProvision=prior.priorProvision;
          priorNativeStartupProvision=abandoned;
        }else priorProvision=abandoned;
      }else if(prior){
        if(prior.started)fail('ASSISTANT_INBOX_CONFLICT');
        if(prior.catalogReadinessVersion===2)return prior;
        // A reserved but never-started marker needs no replacement. Stamp
        // the corrected protocol before starting it so a future lost result
        // cannot masquerade as an earlier startup failure.
        const upgraded=triageProvision({...prior,catalogReadinessVersion:2});
        run('UPDATE assistant_owner_intakes SET triage_provision_json=? WHERE id=?',JSON.stringify(upgraded),row.id);
        return Object.freeze(upgraded);
      }
      const recovery=triageProvision({originalThreadId:row.thread_id,markerId:randomUUID(),
        leaseExpiresAt,started:false,threadId:null,attachStarted:false,catalogReadinessVersion:2,
        ...(priorProvision?{priorProvision}:{}),...(priorNativeStartupProvision?{priorNativeStartupProvision}:{})});
      run('UPDATE assistant_owner_intakes SET triage_provision_json=? WHERE id=?',JSON.stringify(recovery),row.id);
      return Object.freeze(recovery);
    });},
    startTriageProvision(id,markerId){return transaction(()=>{
      const row=this.ownerIntake(id),recovery=this.triageProvision(id);
      if(!triageProvisionCandidate(row)||recovery?.markerId!==uuid(markerId)||recovery.started||recovery.originalThreadId!==row.thread_id)
        fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET triage_provision_json=? WHERE id=?',JSON.stringify({...recovery,started:true}),row.id);
    });},
    bindTriageProvision(id,markerId,threadId){return transaction(()=>{
      const row=this.ownerIntake(id),recovery=this.triageProvision(id);threadId=uuid(threadId);
      if(!triageProvisionCandidate(row)||recovery?.markerId!==uuid(markerId)||!recovery.started||recovery.threadId!==null
        ||recovery.originalThreadId!==row.thread_id||recovery.originalThreadId===threadId)fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET triage_provision_json=? WHERE id=?',JSON.stringify({...recovery,threadId}),row.id);
    });},
    readyTriageProvision(id,markerId){return transaction(()=>{
      const row=this.ownerIntake(id),recovery=this.triageProvision(id);
      if(!triageProvisionCandidate(row)||recovery?.markerId!==uuid(markerId)||!recovery.started||!recovery.threadId
        ||recovery.originalThreadId!==row.thread_id)fail('ASSISTANT_INBOX_CONFLICT');
      run("UPDATE assistant_owner_intakes SET state='ready',thread_id=?,native_started=0 WHERE id=?",recovery.threadId,row.id);
    });},
    startTriageAttachment(id,markerId){return transaction(()=>{
      const row=this.ownerIntake(id),recovery=this.triageProvision(id);
      if(row.state!=='ready'||row.kind!=='route_existing'||row.native_started||row.source_state!=='active'
        ||row.source_revision!==row.configuration_revision||recovery?.markerId!==uuid(markerId)||!recovery.started
        ||recovery.threadId!==row.thread_id||recovery.attachStarted)fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET triage_provision_json=? WHERE id=?',JSON.stringify({...recovery,attachStarted:true}),row.id);
    });},
    rejectedTriageIgnoreCandidates(){return all(`SELECT i.id FROM assistant_owner_intakes i
      JOIN assistant_inbox_sources s ON s.source_key=i.source_key
      LEFT JOIN assistant_triage_ignore_reconciliations r ON r.intake_id=i.id
      WHERE i.kind='route_existing' AND i.state='complete' AND i.outcome_state='cancelled' AND i.settled=1
        AND i.frozen=1 AND i.native_started=1 AND i.triage_provision_json IS NOT NULL
        AND i.source_revision=s.configuration_revision AND s.state='active' AND i.next_check_at<=?
        AND r.receipt_id IS NULL ORDER BY i.next_check_at,i.created_at,i.id LIMIT 5`,time()).map(({id})=>this.ownerIntake(id));},
    rejectedTriageIgnore(id){
      const row=get('SELECT original_receipt_id,terminal_turn_id,receipt_id FROM assistant_triage_ignore_reconciliations WHERE intake_id=?',uuid(id));
      return row&&Object.freeze({originalReceiptId:uuid(row.original_receipt_id),terminalTurnId:uuid(row.terminal_turn_id),
        receiptId:row.receipt_id===null?null:uuid(row.receipt_id)});
    },
    startRejectedTriageIgnore(id,originalReceiptId,terminalTurnId){return transaction(()=>{
      const row=this.ownerIntake(id),provision=this.triageProvision(id);
      originalReceiptId=uuid(originalReceiptId);terminalTurnId=uuid(terminalTurnId);
      if(row.kind!=='route_existing'||row.state!=='complete'||row.outcome_state!=='cancelled'||row.settled!==1
        ||row.frozen!==1||row.native_started!==1||row.outcome_receipt!==originalReceiptId||row.source_state!=='active'
        ||row.source_revision!==row.configuration_revision||!provision?.attachStarted||provision.threadId!==row.thread_id
        ||this.rejectedTriageIgnore(id))fail('ASSISTANT_INBOX_CONFLICT');
      // Persist before the one device POST. An interrupted request can only
      // read the immutable server result for this exact original on restart.
      run('INSERT INTO assistant_triage_ignore_reconciliations(intake_id,original_receipt_id,terminal_turn_id) VALUES (?,?,?)',
        row.id,originalReceiptId,terminalTurnId);
    });},
    confirmRejectedTriageIgnore(id,{originalReceiptId,terminalTurnId,receiptId}){return transaction(()=>{
      const row=this.ownerIntake(id),intent=this.rejectedTriageIgnore(id);receiptId=uuid(receiptId);
      if(!intent||intent.originalReceiptId!==uuid(originalReceiptId)||intent.terminalTurnId!==uuid(terminalTurnId)
        ||row.outcome_state!=='cancelled'||row.outcome_receipt!==intent.originalReceiptId||receiptId===intent.originalReceiptId
        ||intent.receiptId!==null&&intent.receiptId!==receiptId)fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_triage_ignore_reconciliations SET receipt_id=? WHERE intake_id=?',receiptId,row.id);
    });},
    startOwnerIntake(id){return transaction(()=>{
      const row=this.ownerIntake(id);if(row.state!=='ready'||row.source_state!=='active'||row.source_revision!==row.configuration_revision)
        fail('ASSISTANT_INBOX_CONFLICT');
      run("UPDATE assistant_owner_intakes SET state='started',native_started=1 WHERE id=?",row.id);
    });},
    uncertainOwnerIntake(id){return transaction(()=>{
      const row=this.ownerIntake(id);if(!['started','uncertain'].includes(row.state))fail('ASSISTANT_INBOX_CONFLICT');
      run("UPDATE assistant_owner_intakes SET state='uncertain' WHERE id=?",row.id);
    });},
    observeOwnerModelCapacity(id,{turnId,markerId}){return transaction(()=>{
      const row=this.ownerIntake(id);turnId=uuid(turnId);markerId=uuid(markerId);
      if(row.kind!=='owner_command'||!['started','uncertain'].includes(row.state)||row.native_started!==1
        ||markerId!==row.delivery_id||row.reply_receipt_id!==null||row.reply_message_id!==null
        ||row.reply_abandon_receipt_id!==null||row.outcome_receipt!==null||row.outcome_task_id!==null)fail('ASSISTANT_INBOX_CONFLICT');
      const previous=row.model_capacity_json?capacityState(JSON.parse(row.model_capacity_json)):null;
      const next=nextCapacityState(previous,turnId,markerId,time());
      // The capacity episode is an explicit quiescence fence, independently
      // of dispatch uncertainty. A late native-admitted reply may never spawn
      // after this episode is persisted or after its cancellation POST.
      run("UPDATE assistant_owner_intakes SET state='uncertain',model_capacity_json=? WHERE id=?",JSON.stringify(next),row.id);
      return Object.freeze(next);
    });},
    startOwnerCapacityCancellation(id,turnId){return transaction(()=>{
      const row=this.ownerIntake(id),episode=row.model_capacity_json?capacityState(JSON.parse(row.model_capacity_json)):null;
      if(row.state!=='uncertain'||!episode?.waiting||episode.turnId!==uuid(turnId)||episode.markerId!==row.delivery_id
        ||episode.nextAt>time()||row.reply_receipt_id!==null||row.reply_message_id!==null||row.reply_abandon_receipt_id!==null)
        fail('ASSISTANT_INBOX_CONFLICT');
      // Consume BEFORE the existing cancel POST. Lost outcomes allow GET only;
      // an unchanged LEASED native row never permits another cancellation POST.
      run('UPDATE assistant_owner_intakes SET model_capacity_json=? WHERE id=?',JSON.stringify({...episode,waiting:false}),row.id);
    });},
    startOwnerReplyAbandonment(id,receiptId){return transaction(()=>{
      const row=this.ownerIntake(id);receiptId=uuid(receiptId);
      if(row.kind!=='owner_command'||!['started','uncertain'].includes(row.state)||row.native_started!==1||!row.thread_id
        ||row.source_state!=='active'||row.source_revision!==row.configuration_revision
        ||row.outcome_task_id!==null||row.outcome_receipt!==null
        ||row.reply_receipt_id!==null||row.reply_message_id!==null||row.reply_abandon_receipt_id!==null)
        fail('ASSISTANT_INBOX_CONFLICT');
      // Serialize against startOwnerReply in this SAME database. The final
      // provider spawn requires an absent abandonment receipt; this explicit
      // quiescence fence survives restart or a lost HTTP response. Dispatch
      // UNCERTAIN alone is not evidence that a provider was ever attempted.
      run("UPDATE assistant_owner_intakes SET state='uncertain',reply_abandon_receipt_id=? WHERE id=?",receiptId,row.id);
    });},
    /** Candidates come only from signed monitor refs in this exact private
     * source/account/conversation. No provider ID is guessed and no neighboring
     * body is stored. The native reader still verifies direction/header/text. */
    ownerReplyCandidates(id){
      const row=this.ownerIntake(id),pieces=row.native_event_id.split(':');
      if(row.kind!=='owner_command'||pieces.length!==3||!row.reply_receipt_id&&!this.preparedOwnerReply(id)?.attempted)return [];
      return all('SELECT event_id FROM assistant_inbox_events WHERE source_key=? AND conversation_key=? AND provider_wake=0 ORDER BY rowid DESC LIMIT 100',row.source_key,row.conversation_key)
        .map(value=>value.event_id.split(':')).filter(value=>value.length===3&&value[0]==='message'&&value[1]===pieces[1]
          &&/^[1-9]\d{0,9}$/u.test(value[2])&&Number(value[2])>Number(pieces[2])&&Number(value[2])<2147483648)
        .map(value=>Number(value[2])).filter((value,index,all)=>all.indexOf(value)===index).slice(0,4);
    },
    preparedOwnerReply(id){const row=this.ownerIntake(id);return row.prepared_reply_json===null?null:preparedReply(JSON.parse(row.prepared_reply_json));},
    preparedOwnerReplyCandidates(){return all(`SELECT i.id FROM assistant_owner_intakes i JOIN assistant_inbox_sources s ON s.source_key=i.source_key
      WHERE i.kind='owner_command' AND i.state='complete' AND i.settled=1 AND i.outcome_state='cancelled'
        AND i.native_started=1 AND i.thread_id IS NOT NULL AND i.outcome_receipt IS NOT NULL AND i.outcome_task_id IS NULL
        AND i.reply_receipt_id IS NULL AND i.reply_message_id IS NULL AND i.reply_abandon_receipt_id IS NULL
        AND i.readonly_recovery_json IS NULL AND i.retry_of_id IS NULL AND i.retry_ordinal=0 AND i.model_capacity_json IS NULL
        AND json_extract(s.scope_json,'$.provider')='telegram' AND i.intake_prerequisite IS NOT NULL
        AND (i.prepared_reply_json IS NULL OR json_extract(i.prepared_reply_json,'$.confirmed') IS NOT 1)
        AND i.next_check_at<=? AND (i.prepared_reply_json IS NOT NULL OR s.state='active' AND i.source_revision=s.configuration_revision)
        AND NOT EXISTS(SELECT 1 FROM assistant_owner_intakes n WHERE n.retry_of_id=i.id)
      ORDER BY (i.prepared_reply_json IS NOT NULL) DESC,i.created_at,i.id LIMIT 20`,time())
      .map(value=>this.ownerIntake(value.id)).filter(row=>!this.preparedOwnerReply(row.id)?.confirmed);},
    freezePreparedOwnerReply(id,value){return transaction(()=>{
      const row=this.ownerIntake(id);
      const metadata=preparedReply({...value,clientRequestId:randomUUID(),receiptId:null,leaseExpiresAt:null,attempted:false,messageId:null,confirmed:false});
      if(row.prepared_reply_json!==null||row.state!=='complete'||row.outcome_state!=='cancelled'||row.settled!==1
        ||row.native_started!==1||row.reply_receipt_id!==null||row.reply_message_id!==null||row.reply_abandon_receipt_id!==null
        ||row.readonly_recovery_json!==null||row.retry_of_id!==null||row.retry_ordinal!==0||row.model_capacity_json!==null
        ||row.scope.provider!=='telegram'||row.source_state!=='active'||row.source_revision!==row.configuration_revision
        ||row.intake_prerequisite!==metadata.previousPrerequisiteKey
        ||get('SELECT id FROM assistant_owner_intakes WHERE retry_of_id=?',row.id))fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET prepared_reply_json=? WHERE id=?',JSON.stringify(metadata),row.id);
      return metadata;
    });},
    observePreparedOwnerReply(id,{receiptId,leaseExpiresAt}){return transaction(()=>{
      const old=this.preparedOwnerReply(id);receiptId=uuid(receiptId);leaseExpiresAt=integer(leaseExpiresAt,0,Number.MAX_SAFE_INTEGER);
      if(!old||old.receiptId!==null&&(old.receiptId!==receiptId||old.leaseExpiresAt!==leaseExpiresAt))fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET prepared_reply_json=? WHERE id=?',JSON.stringify(preparedReply({...old,receiptId,leaseExpiresAt})),id);
    });},
    startPreparedOwnerReply(id,receiptId){return transaction(()=>{
      const row=this.ownerIntake(id),old=this.preparedOwnerReply(id);receiptId=uuid(receiptId);
      if(!old||old.receiptId!==receiptId||old.attempted||old.confirmed||old.leaseExpiresAt<=time()
        ||row.state!=='complete'||row.outcome_state!=='cancelled'||row.reply_receipt_id!==null||row.reply_message_id!==null
        ||row.source_state!=='active'||row.source_revision!==row.configuration_revision)fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET prepared_reply_json=? WHERE id=?',JSON.stringify({...old,attempted:true}),id);
    });},
    confirmPreparedOwnerReply(id,{receiptId,messageId}){return transaction(()=>{
      const old=this.preparedOwnerReply(id);receiptId=uuid(receiptId);messageId=integer(messageId,1,2147483647);
      if(!old||old.receiptId!==receiptId||!old.attempted||old.messageId!==null&&old.messageId!==messageId)fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET prepared_reply_json=? WHERE id=?',JSON.stringify({...old,messageId}),id);
    });},
    finishPreparedOwnerReply(id,receiptId){return transaction(()=>{
      const old=this.preparedOwnerReply(id);receiptId=uuid(receiptId);
      if(!old||old.receiptId!==receiptId||!old.attempted||old.messageId===null)fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET prepared_reply_json=? WHERE id=?',JSON.stringify({...old,confirmed:true}),id);
    });},
    hasPendingPreparedOwnerReply(){
      const rows=all(`SELECT id ${outstandingReplies} LIMIT 10001`);
      if(rows.length>10_000)fail('ASSISTANT_INBOX_FULL');
      return rows.some(row=>!this.preparedOwnerReply(row.id).confirmed);
    },
    startOwnerReply(id,receiptId){return transaction(()=>{
      const row=this.ownerIntake(id);receiptId=uuid(receiptId);
      if(!assistantOwnerReplyAttemptReady(row))fail('ASSISTANT_INBOX_CONFLICT');
      // The SAME process engine calls this once at its final spawn boundary.
      // Persist before any bytes reach Telegram. There is no retry/clear edge.
      run('UPDATE assistant_owner_intakes SET reply_receipt_id=? WHERE id=?',receiptId,row.id);
    });},
    confirmOwnerReply(id,{receiptId,messageId}){return transaction(()=>{
      const row=this.ownerIntake(id);receiptId=uuid(receiptId);messageId=integer(messageId,1,2147483647);
      if(row.kind!=='owner_command'||row.reply_receipt_id!==receiptId||!['started','uncertain'].includes(row.state)
        ||row.reply_message_id!==null&&row.reply_message_id!==messageId)fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET reply_message_id=? WHERE id=?',messageId,row.id);
    });},
    finishOwnerIntake(id,{receiptId,state,route=null,taskId=null,routes=null,ignoredEventIds=[]}){return transaction(()=>{
      const row=this.ownerIntake(id);receiptId=uuid(receiptId);
      if(!(row.kind==='route_existing'?['pending','ready','started','uncertain','waiting_owner']:['ready','started','uncertain','waiting_owner']).includes(row.state)||!['created','routed','ignored','waiting_owner','redirected','cancelled','replied','reply_abandoned'].includes(state))fail('ASSISTANT_INBOX_CONFLICT');
      if(state==='replied'&&(row.kind!=='owner_command'||row.reply_receipt_id!==receiptId||row.reply_message_id===null))fail('ASSISTANT_INBOX_CONFLICT');
      if(state==='reply_abandoned'&&(row.kind!=='owner_command'||row.state!=='uncertain'||row.reply_abandon_receipt_id!==receiptId
        ||row.reply_receipt_id!==null||row.reply_message_id!==null))fail('ASSISTANT_INBOX_CONFLICT');
      if(state==='routed'){
        const selected=routes??(route?[{...route,taskId,eventIds:row.eventIds}]:[]);
        const ids=[...selected.flatMap(item=>item.eventIds??[]),...ignoredEventIds];
        // A native owner-command receipt may reuse one existing assignment.
        // It never becomes batch triage: keep its one original on one worker,
        // and preserve reply/recovery fences even after a lost result/restart.
        const ownerRoute=row.kind==='owner_command';
        if(ownerRoute&&(selected.length!==1||ignoredEventIds.length!==0
          ||row.readonly_recovery_json!==null||row.reply_receipt_id!==null||row.reply_message_id!==null
          ||taskId!==selected[0]?.taskId||selected[0].conversationKey!==row.conversation_key))fail('ASSISTANT_INBOX_CONFLICT');
        if(!selected.length||selected.length>100
          ||selected.some(item=>item.sourceId!==row.scope.bindingId||item.sourceRevision!==row.source_revision||!Array.isArray(item.eventIds)||!item.eventIds.length)
          ||ids.length!==row.eventIds.length||new Set(ids).size!==ids.length||ids.some(id=>!row.eventIds.includes(id)))fail('ASSISTANT_INBOX_CONFLICT');
        for(const item of selected){uuid(item.id);uuid(item.taskId);}
        run('UPDATE assistant_owner_intakes SET outcome_route_id=?,outcome_task_id=? WHERE id=?',selected.length===1?selected[0].id:null,selected.length===1?selected[0].taskId:null,row.id);
      }
      const capacity=row.model_capacity_json?capacityState(JSON.parse(row.model_capacity_json)):null;
      const capacityCancelled=state==='cancelled'&&capacity?.markerId===row.delivery_id&&!capacity.waiting;
      run('UPDATE assistant_owner_intakes SET state=?,outcome_receipt=?,outcome_state=?,settled=?,next_check_at=? WHERE id=?',
        state==='waiting_owner'?'waiting_owner':'complete',receiptId,state,Number(['ignored','cancelled','replied','reply_abandoned'].includes(state)),
        capacityCancelled?capacity.nextAt:['waiting_owner','cancelled'].includes(state)?time()+300000:0,row.id);
    });},
    redirectOwnerIntake(id,{scope:targetScope,sourceRevision,receiptId}){return transaction(()=>{
      const row=this.ownerIntake(id),target=scopeOf(targetScope);receiptId=uuid(receiptId);
      if(row.state!=='complete'||row.outcome_state!=='redirected'||row.outcome_receipt!==receiptId
        ||target.accountId!==row.scope.accountId||target.provider!==row.scope.provider||target.assistantId!==row.scope.assistantId
        ||target.origin!==row.scope.origin||target.bindingId===row.scope.bindingId||activeSource(target).configuration_revision!==sourceRevision)
        fail('ASSISTANT_INBOX_CONFLICT');
      if(row.kind==='route_existing'){
        const previous=get('SELECT id FROM assistant_owner_intakes WHERE redirect_from_intake_id=?',row.id);
        if(previous)return {id:previous.id};
        // Scoped keys/revisions come ONLY from the selected source's actual
        // signed monitor journal. Never clone or hash the origin's key into a
        // different company; no provider body/chat runs while metadata is absent.
        const refs=row.originals.map(original=>{
          const matches=all('SELECT * FROM assistant_inbox_events WHERE source_key=? AND event_id=?',target.key,original.native_event_id)
            .filter(event=>target.provider==='email'||event.event_revision===original.native_revision);
          if(matches.length!==1||!matches[0].conversation_key||matches[0].task_id!==null||matches[0].processed||matches[0].acked)fail('ASSISTANT_INTAKE_SELECTED_REFERENCE_REQUIRED');
          return {...original,target:matches[0]};
        });
        if(new Set(refs.map(ref=>ref.target.conversation_key)).size!==1)fail('ASSISTANT_INTAKE_SELECTED_REFERENCE_REQUIRED');
        assertIntakeRoom(refs.length);
        const first=refs[0],next=randomUUID();
        run(`INSERT INTO assistant_owner_intakes(id,original_event_id,event_key,account_key,native_event_id,native_revision,owner_identity_id,source_key,source_revision,provision_id,delivery_id,created_at,kind,frozen,redirect_from_intake_id,conversation_key) VALUES(?,?,?,?,?,?,NULL,?,?,?,?,?,'route_existing',1,?,?)`,
          next,first.original_event_id,first.target.event_key,row.account_key,first.target.event_id,first.target.event_revision,target.key,sourceRevision,randomUUID(),randomUUID(),time(),row.id,first.target.conversation_key);
        refs.forEach((ref,index)=>run('INSERT INTO assistant_source_intake_events(intake_id,original_event_id,event_key,account_key,native_event_id,native_revision,ordinal) VALUES(?,?,?,?,?,?,?)',
          next,ref.original_event_id,ref.target.event_key,row.account_key,ref.target.event_id,ref.target.event_revision,index));
        return {id:next};
      }
      const previous=get('SELECT id FROM assistant_owner_intakes WHERE account_key=? AND native_event_id=? AND native_revision=? AND source_key=?',
        row.account_key,row.native_event_id,row.native_revision,target.key);
      if(previous)return {id:previous.id};
      if(get("SELECT 1 FROM assistant_owner_intakes WHERE account_key=? AND native_event_id=? AND native_revision=? AND state!='complete'",
        row.account_key,row.native_event_id,row.native_revision))fail('ASSISTANT_INBOX_CONFLICT');
      const event={id:row.native_event_id,revision:row.native_revision,taskId:null,wake:false,conversationKey:row.conversation_key,
        providerWake:true,ownerQuestionId:null,ownerIdentityId:null};
      assertIntakeRoom(1);
      commitEvents(target,[event]);const eventKey=digest([target.key,event.id,event.revision]),next=randomUUID();
      run(`INSERT INTO assistant_owner_intakes(id,original_event_id,event_key,account_key,native_event_id,native_revision,owner_identity_id,
        source_key,source_revision,provision_id,delivery_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,next,row.original_event_id,eventKey,
        row.account_key,row.native_event_id,row.native_revision,row.owner_identity_id,target.key,sourceRevision,randomUUID(),randomUUID(),time());
      run('INSERT INTO assistant_source_intake_events(intake_id,original_event_id,event_key,account_key,native_event_id,native_revision,ordinal) VALUES(?,?,?,?,?,?,0)',next,row.original_event_id,eventKey,row.account_key,row.native_event_id,row.native_revision);
      return {id:next};
    });},
    /** The host calls only after positive native exact-body confirmation for
     * the COMPLETE frozen model response. No body, guessed task, processing
     * bit or provider ACK is recorded here; native admission is repeated at
     * ACK time. A retained unknown ACK keeps its original witness unchanged. */
    confirmIntakeModelRead(id,references=[]){return transaction(()=>{
      const row=this.ownerIntake(uuid(id));activeSource(scopeOf(row.scope));
      if(!row.native_started||!row.thread_id||row.kind==='route_existing'&&!row.frozen)fail('ASSISTANT_INBOX_CONFLICT');
      const originals=all('SELECT original_event_id,event_key FROM assistant_source_intake_events WHERE intake_id=? ORDER BY ordinal',row.id);
      if(!originals.length||originals.length!==row.eventIds.length)fail('ASSISTANT_INBOX_CONFLICT');
      if(!Array.isArray(references)||references.length&&references.length!==originals.length)inputError();
      for(const original of originals){
        const ref=references.find(ref=>ref.eventId===original.original_event_id);
        const previousSha256=get('SELECT read_original_sha256 FROM assistant_inbox_events WHERE event_key=?',original.event_key)?.read_original_sha256;
        const originalSha256=ref?.originalSha256??previousSha256;
        if(previousSha256&&ref?.originalSha256&&previousSha256!==ref.originalSha256)fail('ASSISTANT_INBOX_SOURCE_READ_REQUIRED');
        // Email Seen remains bound to the independently verified COMPLETE
        // RFC822 hash, not the text projection. A historical native read alone
        // cannot reconstruct missing original-byte evidence after an upgrade.
        if(row.scope.provider==='email'&&!/^[0-9a-f]{64}$/u.test(originalSha256??''))fail('ASSISTANT_INBOX_SOURCE_READ_REQUIRED');
        run('UPDATE assistant_inbox_events SET model_read_intake_id=coalesce(model_read_intake_id,?),read_original_sha256=coalesce(read_original_sha256,?) WHERE event_key=?',
          row.id,originalSha256??null,original.event_key);
      }
    });},
    modelReadReconciliationCandidates(scopeInput){
      const scope=scopeOf(scopeInput);activeSource(scope);
      return all(`SELECT DISTINCT i.id FROM assistant_owner_intakes i JOIN assistant_source_intake_events b ON b.intake_id=i.id
        JOIN assistant_inbox_events e ON e.event_key=b.event_key WHERE i.source_key=? AND i.native_started=1
        AND e.acked=0 AND e.model_read_intake_id IS NULL AND i.outcome_state IN ('created','routed','replied','reply_abandoned','waiting_owner')
        ORDER BY i.created_at LIMIT 100`,scope.key).map(row=>this.ownerIntake(row.id));
    },
    settleOwnerIntake(id){return transaction(()=>{
      const row=this.ownerIntake(id);if(row.state!=='complete'||!row.outcome_receipt)fail('ASSISTANT_INBOX_CONFLICT');
      run('UPDATE assistant_owner_intakes SET settled=1 WHERE id=?',row.id);
    });},
    deferOwnerIntake(id){run('UPDATE assistant_owner_intakes SET next_check_at=? WHERE id=?',time()+300000,uuid(id));},
    resumeOwnerIntake(id){return transaction(()=>{
      const row=this.ownerIntake(id);if(row.state!=='waiting_owner')fail('ASSISTANT_INBOX_CONFLICT');
      run("UPDATE assistant_owner_intakes SET state=?,delivery_id=?,native_started=0,outcome_receipt=NULL,next_check_at=0 WHERE id=?",row.thread_id?'ready':'pending',randomUUID(),row.id);
    });},
    unrouted(scopeInput) {
      const scope = scopeOf(scopeInput); activeSource(scope);
      return all('SELECT event_key,event_id,event_revision FROM assistant_inbox_events WHERE source_key=? AND task_id IS NULL ORDER BY rowid LIMIT 100', scope.key);
    },
    pendingExternalRoutes(scopeInput){
      const scope=scopeOf(scopeInput);if(!['telegram','email','max'].includes(scope.provider))inputError();activeSource(scope);
      return all(`SELECT event_key,event_id,event_revision,conversation_key,task_id,route_id,route_source_revision,route_checked_at
        FROM assistant_inbox_events WHERE source_key=? AND processed=0 AND conversation_key IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM assistant_source_intake_events b JOIN assistant_owner_intakes i ON i.id=b.intake_id WHERE b.event_key=assistant_inbox_events.event_key AND (i.state!='complete' OR i.outcome_state IN('created','routed','redirected','ignored')))
        AND NOT EXISTS(SELECT 1 FROM assistant_source_intake_events b JOIN assistant_owner_intakes i ON i.id=b.intake_id
          WHERE b.account_key=? AND b.native_event_id=assistant_inbox_events.event_id
          AND (b.native_revision=assistant_inbox_events.event_revision OR ?='email') AND i.kind='owner_command'
          AND (i.state!='complete' OR i.outcome_state!='cancelled'))
        AND (route_checked_at=0 OR route_checked_at<=?) ORDER BY route_checked_at,rowid LIMIT 100`,scope.key,
        digest([scope.origin,scope.assistantId,scope.provider,scope.accountId]),scope.provider,Math.max(0,time()-300_000));
    },
    deferExternalRouting(scopeInput,{sourceRevision,eventKeys}){
      const scope=scopeOf(scopeInput);if(!['telegram','email','max'].includes(scope.provider))inputError();integer(sourceRevision,0,2_147_483_647);
      if(!Array.isArray(eventKeys)||!eventKeys.length||eventKeys.length>100||new Set(eventKeys).size!==eventKeys.length
        ||eventKeys.some(key=>typeof key!=='string'||!/^[0-9a-f]{64}$/u.test(key)))inputError();
      return transaction(()=>{
        if(activeSource(scope).configuration_revision!==sourceRevision)fail('ASSISTANT_INBOX_CONFLICT');
        // Read-only lookup backoff, NOT an empty native mapping result. Keep
        // any previous route intact; dispatch still repeats live authority.
        // Persisting the attempt clock prevents a broken first account from
        // starving later accounts after every service restart.
        for(const key of eventKeys)run('UPDATE assistant_inbox_events SET route_checked_at=? WHERE source_key=? AND event_key=? AND processed=0',time(),scope.key,key);
      });
    },
    routeExternalEvents(scopeInput,{canonicalSource,sourceRevision,eventKeys,routes,intakeId=null}){
      const scope=scopeOf(scopeInput),canonical=scopeOf(canonicalSource);
      if(!['telegram','email','max'].includes(scope.provider)||canonical.provider!=='trelio'
        ||['origin','assistantId','companyId'].some(key=>scope[key]!==canonical[key])
        ||!Array.isArray(routes)||routes.length>100||!Array.isArray(eventKeys)||!eventKeys.length||eventKeys.length>100
        ||eventKeys.some(key=>typeof key!=='string'||!/^[a-f0-9]{64}$/u.test(key))||new Set(eventKeys).size!==eventKeys.length)inputError();
      integer(sourceRevision,0,2_147_483_647);
      const projected=routes.map(row=>{
        object(row,['id','sourceId','sourceRevision','conversationKey','bindingId','bindingRevision','taskId','eventIds']);
        if(row.sourceId!==scope.bindingId||row.sourceRevision!==sourceRevision
          ||!assistantConversationKeyMatches(scope.provider,row.conversationKey))inputError();
        return {...row,id:uuid(row.id),taskId:uuid(row.taskId),bindingId:uuid(row.bindingId),bindingRevision:integer(row.bindingRevision,0,2_147_483_647)};
      });
      if(new Set(projected.map(row=>row.id)).size!==projected.length||intakeId===null&&new Set(projected.map(row=>row.conversationKey)).size!==projected.length)inputError();
      return transaction(()=>{
        if(activeSource(scope).configuration_revision!==sourceRevision)fail('ASSISTANT_INBOX_CONFLICT');
        activeSource(canonical);
        const selected=eventKeys.map(key=>get('SELECT * FROM assistant_inbox_events WHERE source_key=? AND event_key=? AND processed=0',scope.key,key));
        if(selected.some(row=>!row?.conversation_key))fail('ASSISTANT_INBOX_CONFLICT');
        if(projected.some(route=>!selected.some(row=>row.conversation_key===route.conversationKey)))inputError();
        if(intakeId!==null){
          const intake=get('SELECT * FROM assistant_owner_intakes WHERE id=?',uuid(intakeId));
          if(!intake||intake.source_key!==scope.key||!['started','uncertain','complete'].includes(intake.state)
            ||!projected.length)fail('ASSISTANT_INBOX_CONFLICT');
          const originalKeys=all('SELECT event_key FROM assistant_source_intake_events WHERE intake_id=? ORDER BY ordinal',intake.id).map(event=>event.event_key);
          if(selected.length!==originalKeys.length||selected.some(event=>!originalKeys.includes(event.event_key)))fail('ASSISTANT_INBOX_CONFLICT');
          const originals=all('SELECT original_event_id,event_key FROM assistant_source_intake_events WHERE intake_id=?',intake.id);
          const routed=projected.flatMap(route=>route.eventIds??(projected.length===1?originals.map(ref=>ref.original_event_id):[]));
          if(new Set(routed).size!==routed.length||routed.some(id=>!originals.some(ref=>ref.original_event_id===id))
            ||projected.some(route=>route.eventIds!==undefined&&(!Array.isArray(route.eventIds)||!route.eventIds.length)))fail('ASSISTANT_INBOX_CONFLICT');
        }
        for(const row of projected){
          const task=get('SELECT * FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?',canonical.key,row.taskId);
          // A mapping cannot provision a task or overwrite its permanent chat.
          // The native accepted task inventory remains the scheduling source.
          if(!task||task.state!=='accepted'||task.authority_binding_id!==row.bindingId||task.authority_revision!==row.bindingRevision)
            fail('ASSISTANT_INBOX_TASK_REQUIRED');
          const old=get('SELECT * FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?',scope.key,row.taskId);
          if(!old||old.state!=='accepted'||old.authority_binding_id!==row.bindingId||old.authority_revision!==row.bindingRevision){
            if(!old&&get('SELECT count(*) AS total FROM assistant_inbox_tasks').total>=10_000)fail('ASSISTANT_INBOX_FULL');
            run(`INSERT INTO assistant_inbox_tasks(source_key,task_id,state,revision,authority_binding_id,authority_revision) VALUES (?,?,'accepted',?,?,?)
              ON CONFLICT(source_key,task_id) DO UPDATE SET state=excluded.state,revision=excluded.revision,
                authority_binding_id=excluded.authority_binding_id,authority_revision=excluded.authority_revision`,
              scope.key,row.taskId,(old?.revision??0)+1,row.bindingId,row.bindingRevision);
          }
          const conflict=get(`SELECT 1 FROM assistant_inbox_events WHERE source_key=? AND processed=0
            AND conversation_key=? AND task_id IS NOT NULL AND (task_id!=? OR route_id!=?)`,scope.key,row.conversationKey,row.taskId,row.id);
          if(conflict&&intakeId===null)fail('ASSISTANT_INBOX_CONFLICT');
        }
        // This successful lookup is authoritative only for the exact requested
        // bounded keys. Absent/revoked routes lose dispatch eligibility, while
        // a failed network lookup never reaches this transaction or becomes [].
        for(const event of selected){
          // Only a settled native intake may assign original messages. A
          // new coordinator never passes conversation hints here. Legacy
          // already-admitted deliveries retain the original internal adapter.
          const original=intakeId===null?null:get('SELECT original_event_id FROM assistant_source_intake_events WHERE intake_id=? AND event_key=?',intakeId,event.event_key);
          const route=projected.find(row=>row.conversationKey===event.conversation_key
            &&(intakeId===null||(row.eventIds!==undefined?row.eventIds.includes(original?.original_event_id):projected.length===1)));
          if(route&&intakeId===null)releasePendingTriageOriginal(scope,{id:event.event_id,revision:event.event_revision});
          run(`UPDATE assistant_inbox_events SET task_id=?,dispatch_source_key=?,route_id=?,route_source_revision=?,route_checked_at=?
            WHERE event_key=?`,route?.taskId??null,route?canonical.key:null,route?.id??null,route?sourceRevision:null,time(),event.event_key);
        }
      });
    },
    /** Internal trusted native-read observer, NOT a model tool or read grant.
     * Caller must validate a complete signed provider result for this exact
     * account/key/ref/revision before calling. This ledger only binds that
     * evidence to the current durable delivery; native business completion is
     * still required, and no message body is accepted or saved here. */
    recordExternalRead(scopeInput,{deliveryId,eventKey,sourceRevision,routeId,originalSha256=null}){
      const scope=scopeOf(scopeInput);if(!['telegram','email','max'].includes(scope.provider))inputError();
      if(scope.provider==='email'?!/^[0-9a-f]{64}$/u.test(originalSha256??''):originalSha256!==null)inputError();
      deliveryId=uuid(deliveryId);routeId=uuid(routeId);integer(sourceRevision,0,2_147_483_647);
      if(typeof eventKey!=='string'||!/^[0-9a-f]{64}$/u.test(eventKey))inputError();
      return transaction(()=>{
        if(activeSource(scope).configuration_revision!==sourceRevision)fail('ASSISTANT_INBOX_CONFLICT');
        const job=delivery(deliveryId),event=get(`SELECT e.*,de.route_id AS original_route_id,de.route_source_revision AS original_source_revision FROM assistant_inbox_events e
          JOIN assistant_inbox_delivery_events de ON de.event_key=e.event_key WHERE de.delivery_id=? AND e.event_key=? AND e.source_key=?`,deliveryId,eventKey,scope.key);
        const task=get('SELECT * FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?',job.source_key,job.task_id);
        if(job.state!=='started'||!job.native_started||job.expires_at<=time()||task?.state!=='accepted'||task.revision!==job.task_revision
          ||!event?.conversation_key||event.route_id!==routeId||event.route_source_revision!==sourceRevision
          ||event.original_route_id!==routeId||event.original_source_revision!==sourceRevision
          ||event.dispatch_source_key!==job.source_key||event.task_id!==job.task_id)fail('ASSISTANT_INBOX_STALE_DELIVERY');
        // IMAP identity revisions bind UID/UIDVALIDITY, not mutable RFC822
        // bytes. Never replace independently observed bytes at that same ref.
        if(originalSha256!==null&&event.read_original_sha256!==null&&event.read_original_sha256!==originalSha256)
          fail('ASSISTANT_INBOX_EVENT_CHANGED');
        run('UPDATE assistant_inbox_events SET read_delivery_id=?,read_original_sha256=? WHERE event_key=?',deliveryId,originalSha256,eventKey);
      });
    },
    /** Presentation hint from an already committed exact native intake receipt.
     * It is never a read selector, processing proof or permission to bind. The
     * ordinary task pass/current source/permanent-chat checks remain native. */
    sourceIntakeKind({eventKey,routeId,sourceRevision}){
      if(typeof eventKey!=='string'||!/^[0-9a-f]{64}$/u.test(eventKey))inputError();
      routeId=uuid(routeId);integer(sourceRevision,0,2_147_483_647);
      const row=get(`SELECT 1 FROM assistant_inbox_events e JOIN assistant_source_intake_events b ON b.event_key=e.event_key
        JOIN assistant_owner_intakes i ON i.id=b.intake_id WHERE e.event_key=? AND e.route_id=? AND e.route_source_revision=?
        AND i.source_key=e.source_key AND i.source_revision=e.route_source_revision AND i.kind='route_existing'
        AND i.state='complete' AND i.outcome_state='routed' AND i.settled=1 AND i.outcome_receipt IS NOT NULL
        AND i.outcome_route_id=e.route_id AND i.outcome_task_id=e.task_id`,eventKey,routeId,sourceRevision);
      return row?'route_existing':null;
    },
    /** Protected task/observer lookup, not a model tool. Original slots are
     * rechecked synchronously against current source/route/task generation.
     * Keep read evidence independent from explicit committed processing. */
    externalDeliveryReferences(pass,{selected=null,requireRead=false,allowTaskDone=false}={}){
      const job=delivery(uuid(pass.deliveryId));
      const canonical=JSON.parse(get('SELECT scope_json FROM assistant_inbox_sources WHERE source_key=?',job.source_key).scope_json);
      const task=get('SELECT * FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?',job.source_key,job.task_id);
      if(canonical.provider!=='trelio'||canonical.assistantId!==uuid(pass.assistantId)||canonical.companyId!==uuid(pass.companyId)
        ||job.task_id!==uuid(pass.taskId)||job.kind!=='task'
        ||job.state!=='started'||!job.native_started||job.expires_at<=time()
        ||!(task?.state==='accepted'&&task.revision===job.task_revision&&task.authority_revision===pass.bindingRevision
          ||allowTaskDone&&requireRead&&task?.state==='done'&&task.revision>=job.task_revision)
        ||task.authority_binding_id!==uuid(pass.bindingId))fail('ASSISTANT_INBOX_STALE_DELIVERY');
      assertExternalDeliverySnapshot(job);
      const refs=deliveryEvents(job.delivery_id).filter(row=>row.conversation_key).map(row=>{
        const scope=JSON.parse(row.event_scope_json);
        const live=get('SELECT read_delivery_id,read_original_sha256 FROM assistant_inbox_events WHERE event_key=?',row.event_key);
        return {...row,scope:scopeInputWithoutKey(scope),sourceId:scope.bindingId,sourceRevision:row.route_source_revision,
          routeId:row.route_id,eventOrdinal:row.event_ordinal,read:live?.read_delivery_id===job.delivery_id
            &&(scope.provider!=='email'||/^[0-9a-f]{64}$/u.test(live.read_original_sha256??''))};
      });
      const selection=selected===null?null:assistantSourceProcessingReferences(selected);
      const result=selection===null?refs:selection.map(ref=>{
        const row=refs.find(row=>row.eventOrdinal===ref.eventOrdinal&&row.sourceId===ref.sourceId
          &&row.sourceRevision===ref.sourceRevision&&row.routeId===ref.routeId);
        if(!row)fail('ASSISTANT_INBOX_STALE_DELIVERY');return row;
      });
      if(requireRead&&result.some(row=>!row.read))fail('ASSISTANT_INBOX_SOURCE_READ_REQUIRED');
      return result;
    },
    /**
     * `authorize` MUST use fresh server/provider ACL, assistant lifecycle and
     * task-start approval. Local rows and this callback's return grant no rights.
     * No DB lock is held during I/O; revisions are rechecked after the callback.
     */
    async claimDelivery({ authorize, scheduledTask = null, provisionTask = null, excludeCompanyIds = [], independentTaskPasses = false }) {
      if (typeof authorize !== 'function') inputError();
      if (!Array.isArray(excludeCompanyIds) || excludeCompanyIds.length > 256) inputError();
      const excluded = [...new Set(excludeCompanyIds.map(uuid))];
      // Skip a blocked company without changing source/task state or reading
      // events. Remaining candidates still require their own live authority.
      const exclusion = excluded.length ? ` AND json_extract(s.scope_json,'$.companyId') NOT IN (${excluded.map(()=>'?').join(',')})` : '';
      // A real cyclic adapter may request the next pass for an exact task. It
      // does not turn context-only events into an unsolicited event wake-up.
      let scheduled = null;
      if (scheduledTask !== null && provisionTask !== null) inputError();
      const exactTask = scheduledTask ?? provisionTask;
      if (exactTask !== null) {
        object(exactTask, ['scope', 'taskId']);
        scheduled = { scope: scopeOf(exactTask.scope), taskId: uuid(exactTask.taskId) };
      }
      const candidate = transaction(() => {
        recoverExpired();
        // An uncertain original stays device-wide until the native server
        // retired its writer and the host released the protected active slot.
        if (hasActiveDelivery()) return null;
        if (scheduled&&!independentTaskPasses&&isTaskWriterRetired(scheduled.taskId))return null;
        if (scheduled) return get(`SELECT t.source_key,t.task_id,t.revision,s.scope_json,s.revision AS source_revision FROM assistant_inbox_tasks t
          JOIN assistant_inbox_sources s ON s.source_key=t.source_key
          WHERE t.source_key=? AND t.task_id=? AND t.state='accepted' AND s.state='active'${exclusion}`, scheduled.scope.key, scheduled.taskId,...excluded);
        // A released writer no longer owns ordinary work on this task.
        // An older server still requires a restricted calendar successor.
        // In both cases each original event stays with its original attempt.
        return get(`SELECT t.source_key,e.task_id,t.revision,s.scope_json,s.revision AS source_revision ${dispatchEvents()}
          ${independentTaskPasses?'':`AND NOT EXISTS (SELECT 1 FROM assistant_retired_task_writers w JOIN assistant_inbox_deliveries d
            ON d.delivery_id=w.delivery_id WHERE d.task_id=t.task_id AND ${retirementBlocksOrdinaryWork})`}
          ${exclusion} ORDER BY e.rowid LIMIT 1`,...excluded);
      });
      if (!candidate) return null;
      const scope = JSON.parse(candidate.scope_json);
      if (await authorize({ scope: scopeInputWithoutKey(scope), taskId: candidate.task_id }) !== true) fail('ASSISTANT_INBOX_ACCESS_DENIED');
      return transaction(() => {
        if (activeSource(scope).revision !== candidate.source_revision) fail('ASSISTANT_INBOX_CONFLICT');
        const task = get('SELECT * FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?', scope.key, candidate.task_id);
        if (task?.state !== 'accepted' || task.revision !== candidate.revision) fail('ASSISTANT_INBOX_CONFLICT');
        if (hasActiveDelivery()||!independentTaskPasses&&isTaskWriterRetired(task.task_id)) return null;
        const events = provisionTask ? [] : all(`SELECT e.event_key,e.event_id,e.event_revision,e.wake,e.owner_question_id,
          e.conversation_key,e.route_id,e.route_source_revision,s.scope_json AS event_scope_json
          FROM assistant_inbox_events e JOIN assistant_inbox_sources s ON s.source_key=e.source_key
          WHERE coalesce(e.dispatch_source_key,e.source_key)=? AND e.task_id=? AND e.processed=0 AND s.state='active'
          AND ${eventWithoutRetiredDelivery}
          ORDER BY CASE WHEN e.dispatched=0 AND (e.wake=1 OR e.dispatch_source_key IS NOT NULL AND e.provider_wake=1)
            THEN 0 ELSE 1 END,e.rowid LIMIT 100`,scope.key,task.task_id);
        if (!events.length && !scheduled) return null;
        const id = randomUUID();
        const kind = provisionTask ? 'provision' : 'task';
        run("INSERT INTO assistant_inbox_deliveries(delivery_id,source_key,task_id,task_revision,state,expires_at,scheduled,kind) VALUES (?,?,?,?,'leased',?,?,?)", id, scope.key, task.task_id, task.revision, time() + LEASE_MS, Number(Boolean(scheduledTask)), kind);
        // Put the actual undispatched wake into this bounded batch even when
        // old unread context fills a page. Persist the order/scope snapshot so
        // recovery cannot select a different set or loop on the same old page.
        for (const [ordinal,event] of events.entries()) run(`INSERT INTO assistant_inbox_delivery_events(delivery_id,event_key,conversation_key,route_id,route_source_revision,event_ordinal)
          VALUES (?,?,?,?,?,?)`,id,event.event_key,event.conversation_key,event.route_id,event.route_source_revision,ordinal);
        return { deliveryId: id, taskId: task.task_id, scope: scopeInputWithoutKey(scope),
          events:events.map((event,event_ordinal)=>({...event,event_ordinal})), kind };
      });
    },
    startDelivery(id) {
      return transaction(() => {
        const row = delivery(id);
        const scope = JSON.parse(get('SELECT scope_json FROM assistant_inbox_sources WHERE source_key=?', row.source_key).scope_json);
        activeSource(scope);
        const task = get('SELECT state,revision FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?', row.source_key, row.task_id);
        const eligible = row.state === 'leased' || (row.state === 'started' && !row.native_started);
        if (!eligible || row.native_started || row.expires_at <= time() || task?.state !== 'accepted' || task.revision !== row.task_revision) fail('ASSISTANT_INBOX_STALE_DELIVERY');
        assertExternalDeliverySnapshot(row);
        run("UPDATE assistant_inbox_deliveries SET state='started',native_started=1 WHERE delivery_id=?", id);
      });
    },
    /** A server host claim can be retried by its exact durable ID before native
     * invocation. Persist this fence first; restart can distinguish that safe
     * phase from a lost native launch/ID, which must never be replayed. */
    prepareProvision(id) {
      return transaction(() => {
        const row = delivery(id);
        const scope = JSON.parse(get('SELECT scope_json FROM assistant_inbox_sources WHERE source_key=?', row.source_key).scope_json);
        activeSource(scope);
        const task = get('SELECT state,revision FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?', row.source_key, row.task_id);
        if (row.kind !== 'provision' || row.native_started || !['leased','started','uncertain'].includes(row.state)
          || task?.state !== 'accepted' || task.revision !== row.task_revision) fail('ASSISTANT_INBOX_STALE_DELIVERY');
        run("UPDATE assistant_inbox_deliveries SET state='started',expires_at=? WHERE delivery_id=?", time()+LEASE_MS, id);
      });
    },
    /** Persist the exact delivery before the server pass claim. This journal
     * can safely repeat only that idempotent claim if its response was lost;
     * native_started remains the irreversible native launch boundary. */
    prepareTaskPass(id) {
      return transaction(() => {
        const row = delivery(id);
        const scope = JSON.parse(get('SELECT scope_json FROM assistant_inbox_sources WHERE source_key=?', row.source_key).scope_json);
        activeSource(scope);
        const task = get('SELECT state,revision FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?', row.source_key, row.task_id);
        if (row.kind !== 'task' || row.native_started || !['leased','started','uncertain'].includes(row.state)
          || task?.state !== 'accepted' || task.revision !== row.task_revision) fail('ASSISTANT_INBOX_STALE_DELIVERY');
        assertExternalDeliverySnapshot(row);
        run("UPDATE assistant_inbox_deliveries SET state='started',expires_at=? WHERE delivery_id=?", time()+LEASE_MS, id);
      });
    },
    preparePassRecovery(id, {passId,expectedLeaseRevision}, settledIntent=null) {
      passId=uuid(passId);expectedLeaseRevision=integer(expectedLeaseRevision,0,2_147_483_646);
      return transaction(()=>{
        const row=delivery(id);
        if(row.kind!=='task'||row.native_started||!['started','uncertain'].includes(row.state))fail('ASSISTANT_INBOX_STALE_DELIVERY');
        if(row.pass_recovery_json){
          const prior=JSON.parse(row.pass_recovery_json);
          object(prior,['passId','expectedLeaseRevision','clientRequestId']);
          if(prior.passId!==passId)fail('ASSISTANT_INBOX_CONFLICT');
          uuid(prior.clientRequestId);
          if(settledIntent===null){
            if(prior.expectedLeaseRevision!==expectedLeaseRevision)fail('ASSISTANT_INBOX_CONFLICT');
            return Object.freeze(prior);
          }
          // A lost response keeps its original key. Replace only the exact
          // intent the coordinator confirmed had committed and since expired.
          if(!isDeepStrictEqual(prior,settledIntent)||prior.expectedLeaseRevision+1!==expectedLeaseRevision)
            fail('ASSISTANT_INBOX_CONFLICT');
        }else if(settledIntent!==null)fail('ASSISTANT_INBOX_CONFLICT');
        const intent={passId,expectedLeaseRevision,clientRequestId:randomUUID()};
        run('UPDATE assistant_inbox_deliveries SET pass_recovery_json=? WHERE delivery_id=?',JSON.stringify(intent),id);
        return Object.freeze(intent);
      });
    },
    readPassRecovery(id) {
      const row=delivery(id);
      if(!row.pass_recovery_json)return null;
      const intent=JSON.parse(row.pass_recovery_json);
      object(intent,['passId','expectedLeaseRevision','clientRequestId']);
      return Object.freeze({passId:uuid(intent.passId),expectedLeaseRevision:integer(intent.expectedLeaseRevision,0,2_147_483_646),
        clientRequestId:uuid(intent.clientRequestId)});
    },
    readPassContinuation(id) {
      const row=delivery(uuid(id));
      const latest=get('SELECT intent_json FROM assistant_pass_continuations WHERE delivery_id=? ORDER BY ordinal DESC LIMIT 1',id);
      if(latest)return Object.freeze(continuationIntent(JSON.parse(latest.intent_json)));
      const raw=row.pass_continuation_json;if(!raw)return null;
      const history=JSON.parse(raw);
      if(!Array.isArray(history)||!history.length||history.length>20)inputError();
      return Object.freeze(continuationIntent(history.at(-1)));
    },
    readPassContinuationPrerequisite(id) {
      delivery(uuid(id));
      return get('SELECT prerequisite_key FROM assistant_pass_continuations WHERE delivery_id=? ORDER BY ordinal DESC LIMIT 1',id)?.prerequisite_key??null;
    },
    /** Only structural history is appended. A native continuation permits a NEW
     * marker, never resetting the original native-start or replaying a turn.
     * The coordinator supplies positive terminal read-back before this call. */
    preparePassContinuation(id,{passId,expectedLeaseRevision,terminalTurnId,terminalMarkerId,prerequisiteKey=null,capacity=false,workspaceDraft,taskReadParent:parentRead,namedArchiveSettled}) {
      if(typeof capacity!=='boolean'||capacity&&prerequisiteKey===null)inputError();
      if(workspaceDraft!==undefined){
        if(capacity||prerequisiteKey===null||passId===null)inputError();
        workspaceDraft=workspaceDraftIdentity(workspaceDraft);
      }
      if(parentRead!==undefined){
        if(capacity||workspaceDraft!==undefined||prerequisiteKey===null||passId===null)inputError();
        parentRead=taskReadWitness(parentRead);
      }
      if(namedArchiveSettled!==undefined){
        if(capacity||workspaceDraft!==undefined||parentRead!==undefined||prerequisiteKey===null||passId===null)inputError();
        namedArchiveSettled=namedArchiveAcceptedIdentity(namedArchiveSettled);
      }
      if(prerequisiteKey!==null&&(typeof prerequisiteKey!=='string'||!/^[0-9a-f]{64}$/u.test(prerequisiteKey)))inputError();
      return transaction(()=>{
        const row=mutableDelivery(uuid(id));
        if(row.kind!=='task'&&!(row.kind==='provision'&&capacity&&passId===null)||!row.native_started||!['started','uncertain'].includes(row.state))fail('ASSISTANT_INBOX_STALE_DELIVERY');
        if(row.kind==='task'&&passId===null)inputError();
        const history=row.pass_continuation_json?JSON.parse(row.pass_continuation_json):[];
        if(!Array.isArray(history)||history.length>20)inputError();history.forEach(continuationIntent);
        const latest=get('SELECT ordinal,intent_json,prerequisite_key FROM assistant_pass_continuations WHERE delivery_id=? ORDER BY ordinal DESC LIMIT 1',id);
        const last=latest?continuationIntent(JSON.parse(latest.intent_json)):history.at(-1);
        if(last&&last.terminalTurnId===terminalTurnId){
          if(last.passId!==passId||last.expectedLeaseRevision!==expectedLeaseRevision||last.terminalMarkerId!==terminalMarkerId
            ||JSON.stringify(last.workspaceDraft)!==JSON.stringify(workspaceDraft)
            ||JSON.stringify(last.taskReadParent)!==JSON.stringify(parentRead)
            ||JSON.stringify(last.namedArchiveSettled)!==JSON.stringify(namedArchiveSettled))fail('ASSISTANT_INBOX_CONFLICT');
          return Object.freeze(continuationIntent(last));
        }
        // Twenty remains the unchanged retry bound for one actual trusted hook
        // definition. Returning to an earlier definition does not reset its
        // count. Legacy callers keep their original bound and cannot bypass a
        // newer journal. A ready inventory is never permission to replay the
        // original turn, release a pass, process an event or clear health.
        // The read-only recovery is one shot across all versions and hook
        // definitions. The previous attempt stays in the indexed journal.
        if(parentRead?.intermediateDraft){
          // A native owner answer is a structural input of this SAME
          // delivery. It is never copied into the journal or interpreted
          // as an authorization to reopen unresolved source work.
          if(last||terminalMarkerId!==id||deliveryEvents(id).some(event=>event.conversation_key))fail('ASSISTANT_INBOX_CONFLICT');
        }else if(parentRead?.initialScheduled){
          // No routed input or owner answer may be consumed by a root recovery,
          // even when its original body has since disappeared at the provider.
          if(last||!row.scheduled||terminalMarkerId!==id||deliveryEvents(id).length)fail('ASSISTANT_INBOX_CONFLICT');
        }else if(parentRead!==undefined&&(!latest||!last.started||last.capacity||last.workspaceDraft||last.taskReadParent
          ||last.terminalMarkerId!==parentRead.parentMarkerId||last.terminalTurnId!==parentRead.parentTurnId
          ||last.passId!==passId||last.reviewId!==terminalMarkerId||terminalTurnId===parentRead.parentTurnId
          ||terminalMarkerId===parentRead.parentMarkerId))fail('ASSISTANT_INBOX_CONFLICT');
        // A read-only continuation that reached one exact started archive
        // finish can settle that save once. Never grant another ordinary turn.
        if(workspaceDraft?.namedArchive&&(!last?.taskReadParent?.parentMarkerId||!last.started||last.passId!==passId))
          fail('ASSISTANT_INBOX_CONFLICT');
        if(workspaceDraft?.retainedHandoff){
          // Only the original verified scheduled prelude may end in this
          // one-time save. No routed input or owner answer is replayed.
          const prelude=last?.taskReadParent?.technicalPrelude;
          const {workspaceId,runId,releaseId}=workspaceDraft.retainedHandoff.locators;
          if(!last?.taskReadParent?.initialScheduled||!last.started||last.passId!==passId||!row.scheduled
            ||deliveryEvents(id).length||prelude?.workspaceId!==workspaceId||prelude.runId!==runId||prelude.releaseId!==releaseId)
            fail('ASSISTANT_INBOX_CONFLICT');
        }
        // Only the exact event-free task pass may reserve a save. The saved
        // draft is independent of provider outcomes and grants no task work
        // or permission to consume any original source input.
        const independentSave=workspaceDraft?.portableFinish||workspaceDraft?.localDraft;
        const localFinalization=isAssistantLocalDraftFinalization(last?.workspaceDraft,workspaceDraft);
        const recovered=workspaceDraft?.recoveredOutcome;
        if(independentSave&&(!row.scheduled||deliveryEvents(id).length!==0||last?.capacity
          ||last&&(!last.started||last.workspaceDraft&&!localFinalization||last.passId!==passId)))fail('ASSISTANT_INBOX_CONFLICT');
        // Keep the save as an immutable predecessor in the same journal.
        // A valid continuation result alone cannot establish this lineage.
        if(recovered){
          const saved=last?.workspaceDraft;
          const {retryFromReviewId,...basePlan}=recovered.plan;
          const {deltaSha256:_delta,historicalSkillReleases:_legacy,...localBasis}=saved?.localDraft?.basis??{};
          const priorReceipt=recovered.mode==='local_draft'
            ?saved?.localDraft&&localBasis:saved?.portableFinish;
          const {providerEffect:effect,rootDelivery,localResult}=basePlan.evidence;
          if(!row.scheduled||deliveryEvents(id).length||!latest||!last.started||last.passId!==passId
            ||terminalTurnId===last.terminalTurnId||terminalTurnId===recovered.originalTurnId
            ||expectedLeaseRevision!==last.expectedLeaseRevision+1)fail('ASSISTANT_INBOX_CONFLICT');
          if(retryFromReviewId){
            // Only the immediately preceding outcome-only reservation can be
            // superseded. Keep the accepted save, predecessor start bit and
            // all original effects immutable in the existing journal.
            const previous=saved?.recoveredOutcome;
            if(!previous||previous.plan.retryFromReviewId||last.reviewId!==retryFromReviewId
              ||last.terminalMarkerId!==basePlan.saveReviewId||last.terminalTurnId!==recovered.saveTurnId
              ||previous.originalTurnId!==recovered.originalTurnId||previous.mode!==recovered.mode
              ||JSON.stringify(previous.receipt)!==JSON.stringify(recovered.receipt)
              ||JSON.stringify(previous.plan)!==JSON.stringify(basePlan))fail('ASSISTANT_INBOX_CONFLICT');
          }else{
            if(last.reviewId!==basePlan.saveReviewId||last.terminalMarkerId!==(effect?.sourceMarkerId??rootDelivery?.sourceMarkerId??localResult?.sourceMarkerId??id)
              ||last.terminalTurnId!==recovered.originalTurnId||!priorReceipt
              ||JSON.stringify(priorReceipt)!==JSON.stringify(recovered.receipt))fail('ASSISTANT_INBOX_CONFLICT');
            if(rootDelivery&&(latest.ordinal!==1||rootDelivery.sourceMarkerId!==id||rootDelivery.sourceTurnId!==last.terminalTurnId
              ||!saved?.localDraft?.retainedArtifacts?.length))fail('ASSISTANT_INBOX_CONFLICT');
            if(localResult){
              if(!saved?.localDraft||localResult.sourceTurnId!==last.terminalTurnId)fail('ASSISTANT_INBOX_CONFLICT');
              if(localResult.sourceMarkerId===id){
                if(latest.ordinal!==1)fail('ASSISTANT_INBOX_CONFLICT');
              }else{
                // A save cannot adopt a different continuation's history.
                // Retain the original read-admission start bit before it.
                const row=get('SELECT intent_json FROM assistant_pass_continuations WHERE delivery_id=? AND ordinal=?',id,latest.ordinal-1);
                const source=row&&continuationIntent(JSON.parse(row.intent_json));
                if(!source?.taskReadParent||!source.started||!source.resumed||source.passId!==passId
                  ||source.reviewId!==localResult.sourceMarkerId||source.expectedLeaseRevision>=last.expectedLeaseRevision)
                  fail('ASSISTANT_INBOX_CONFLICT');
              }
            }
            if(effect){
              // The local save must be the successor of this exact resumed
              // intermediate draft. Retain both original native start fences.
              const row=get('SELECT intent_json FROM assistant_pass_continuations WHERE delivery_id=? AND ordinal=?',id,latest.ordinal-1);
              const source=row&&continuationIntent(JSON.parse(row.intent_json));
              const checkpoint=source?.taskReadParent?.intermediateDraft;
              if(!source?.started||!source.resumed||source.passId!==passId||source.reviewId!==effect.sourceMarkerId
                ||effect.sourceTurnId!==last.terminalTurnId||!saved?.localDraft||checkpoint?.workspaceId!==workspaceDraft.workspaceId
                ||checkpoint.runId!==workspaceDraft.runId||checkpoint.draftHead!==localBasis.anchorHead
                ||checkpoint.checkpointId!==localBasis.checkpointId||source.expectedLeaseRevision>=last.expectedLeaseRevision
                ||!saved.localDraft.retainedArtifacts?.some(artifact=>JSON.stringify(artifact)===JSON.stringify(effect.artifact)))
                fail('ASSISTANT_INBOX_CONFLICT');
            }
          }
        }
        if(namedArchiveSettled&&(!last?.workspaceDraft?.namedArchive||!last.started||last.passId!==passId
          ||last.workspaceDraft.workspaceId!==namedArchiveSettled.workspaceId||last.workspaceDraft.runId!==namedArchiveSettled.runId))
          fail('ASSISTANT_INBOX_CONFLICT');
        // The post-archive turn is ordinary task work. If it completed without
        // an outcome, a NEW verified runtime/hook definition may reconcile it
        // through generic completion recovery. Preserve every old intent and
        // start bit; never re-enter a restricted mode or loop on the same build.
        const postArchive=last?.namedArchiveSettled;
        if(postArchive&&(last.passId!==passId||capacity||workspaceDraft||parentRead||namedArchiveSettled
          ||prerequisiteKey===null||!latest||prerequisiteKey===latest.prerequisite_key))fail('ASSISTANT_INBOX_CONFLICT');
        if(last&&(!last.started||last.workspaceDraft&&!namedArchiveSettled&&!localFinalization&&!recovered
          ||last.taskReadParent&&!workspaceDraft?.namedArchive&&!workspaceDraft?.retainedHandoff&&!independentSave)
          ||workspaceDraft&&!independentSave&&!latest||prerequisiteKey===null&&latest)
          fail('ASSISTANT_INBOX_CONFLICT');
        if(last&&terminalMarkerId!==last.reviewId||!last&&terminalMarkerId!==id)fail('ASSISTANT_INBOX_CONFLICT');
        // Only exhaustion on this exact valid predecessor is terminal for
        // this prerequisite. Identity and lineage conflicts remain refusals.
        if(prerequisiteKey===null?history.length>=20:!capacity&&get(
          'SELECT count(*) AS n FROM assistant_pass_continuations WHERE delivery_id=? AND prerequisite_key=?',id,prerequisiteKey).n>=20)
          fail('ASSISTANT_INBOX_CONTINUATION_LIMIT');
        const intent=continuationIntent({passId,expectedLeaseRevision,terminalTurnId,terminalMarkerId,clientRequestId:randomUUID(),reviewId:null,
          resumeAttempted:false,resumed:false,started:false,...(capacity?{capacity:true}:{}),...(workspaceDraft?{workspaceDraft}:{}),
          ...(parentRead?{taskReadParent:parentRead}:{}),...(namedArchiveSettled?{namedArchiveSettled}:{})});
        if(prerequisiteKey!==null){
          const ordinal=integer((latest?.ordinal??0)+1,1,2_147_483_647);
          // Capacity retries have no attempt cap and cannot spend/reset the
          // separate broken-hook budget. The indexed append preserves every
          // old start; reads and each worker invocation stay bounded.
          run('INSERT INTO assistant_pass_continuations(delivery_id,ordinal,prerequisite_key,intent_json) VALUES(?,?,?,?)',id,ordinal,capacity?'model_capacity':prerequisiteKey,JSON.stringify(intent));
        }else{history.push(intent);run('UPDATE assistant_inbox_deliveries SET pass_continuation_json=? WHERE delivery_id=?',JSON.stringify(history),id);}
        return Object.freeze(intent);
      });
    },
    updatePassContinuation(id,clientRequestId,change,{allowTaskDone=false}={}) {
      object(change,['reviewId','resumeAttempted','resumed','started']);
      return transaction(()=>{
        const row=mutableDelivery(uuid(id)),latest=get('SELECT ordinal,intent_json FROM assistant_pass_continuations WHERE delivery_id=? ORDER BY ordinal DESC LIMIT 1',id);
        const history=JSON.parse(row.pass_continuation_json??'[]');
        if(!Array.isArray(history)||!latest&&!history.length||history.length>20)inputError();history.forEach(continuationIntent);
        const last=latest?continuationIntent(JSON.parse(latest.intent_json)):history.at(-1);
        if(row.kind!=='task'&&!(row.kind==='provision'&&last.capacity&&last.passId===null)||!row.native_started||!['started','uncertain'].includes(row.state)
          ||last.clientRequestId!==uuid(clientRequestId))fail('ASSISTANT_INBOX_STALE_DELIVERY');
        const next=continuationIntent({...last,...change});
        if(last.reviewId!==null&&next.reviewId!==last.reviewId
          ||['resumeAttempted','resumed','started'].some(key=>last[key]&&!next[key])||last.started&&change.started===true)
          fail('ASSISTANT_INBOX_CONFLICT');
        if(change.started===true){
          const scope=JSON.parse(get('SELECT scope_json FROM assistant_inbox_sources WHERE source_key=?',row.source_key).scope_json);
          activeSource(scope);
          const task=get('SELECT state,revision FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?',row.source_key,row.task_id);
          if(!(task?.state==='accepted'&&task.revision===row.task_revision
            ||allowTaskDone&&task?.state==='done'&&task.revision>=row.task_revision))fail('ASSISTANT_INBOX_STALE_DELIVERY');
          assertExternalDeliverySnapshot(row);
          run("UPDATE assistant_inbox_deliveries SET state='started',expires_at=? WHERE delivery_id=?",time()+LEASE_MS,id);
          if(row.model_capacity_json){const state=capacityState(JSON.parse(row.model_capacity_json));
            run('UPDATE assistant_inbox_deliveries SET model_capacity_json=? WHERE delivery_id=?',JSON.stringify({...state,waiting:false}),id);}
        }
        if(latest)run('UPDATE assistant_pass_continuations SET intent_json=? WHERE delivery_id=? AND ordinal=?',JSON.stringify(next),id,latest.ordinal);
        else{history[history.length-1]=next;run('UPDATE assistant_inbox_deliveries SET pass_continuation_json=? WHERE delivery_id=?',JSON.stringify(history),id);}
        return Object.freeze(next);
      });
    },
    /** One content-free episode clock in the SAME delivery. Poll/restart of
     * the same failed turn never moves its deadline. Backoff saturates, not
     * the number of attempts; no model fallback or action replay is granted. */
    observeModelCapacity(id,{turnId,markerId}) {
      return transaction(()=>{
        const row=delivery(uuid(id));turnId=uuid(turnId);markerId=uuid(markerId);
        if(!row.native_started||!['started','uncertain'].includes(row.state))fail('ASSISTANT_INBOX_STALE_DELIVERY');
        const previous=row.model_capacity_json?capacityState(JSON.parse(row.model_capacity_json)):null;
        const next=nextCapacityState(previous,turnId,markerId,time());
        run('UPDATE assistant_inbox_deliveries SET model_capacity_json=? WHERE delivery_id=?',JSON.stringify(next),id);
        return Object.freeze(next);
      });
    },
    /** Renew only the exact still-authorized started attempt. An expired lease
     * is never revived: native read-back, rather than a second launch, resolves it. */
    renewDelivery(id,{allowTaskDone=false}={}) {
      return transaction(() => {
        const row = delivery(id);
        const scope = JSON.parse(get('SELECT scope_json FROM assistant_inbox_sources WHERE source_key=?', row.source_key).scope_json);
        activeSource(scope);
        const task = get('SELECT state,revision FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?', row.source_key, row.task_id);
        if (row.state !== 'started' || row.expires_at <= time()
          || !(task?.state === 'accepted' && task.revision === row.task_revision
            || allowTaskDone && row.kind === 'task' && row.native_started && task?.state === 'done' && task.revision >= row.task_revision))
          fail('ASSISTANT_INBOX_STALE_DELIVERY');
        assertExternalDeliverySnapshot(row);
        run('UPDATE assistant_inbox_deliveries SET expires_at=? WHERE delivery_id=?', time() + LEASE_MS, id);
      });
    },
    markDeliveryUncertain(id,failure=null) {
      if(failure!==null){
        object(failure,['code','stage']);
        if(Object.keys(failure).length!==2||!DELIVERY_FAILURE_CODES.has(failure.code)
          ||!DELIVERY_FAILURE_STAGES.includes(failure.stage))inputError();
      }
      return transaction(() => {
        const row = delivery(id);
        if (!['started','uncertain'].includes(row.state)) fail('ASSISTANT_INBOX_STALE_DELIVERY');
        // Retain the FIRST observed closed cause. A later safe pre-native
        // claim retry may fail only because its original pass lease expired;
        // replacing the cause would erase the actual preflight failure. This
        // never reconstructs a legacy cause or changes any replay/lease bit.
        run("UPDATE assistant_inbox_deliveries SET state='uncertain',failure_code=coalesce(failure_code,?),failure_stage=coalesce(failure_stage,?) WHERE delivery_id=?",
          failure?.code??null,failure?.stage??null,id);
      });
    },
    abandonUnstartedDelivery(id) {
      return transaction(() => {
        const row = delivery(id);
        if (row.state !== 'leased') fail('ASSISTANT_INBOX_STALE_DELIVERY');
        run("UPDATE assistant_inbox_deliveries SET state='not_accepted',external_receipt='host:never-started' WHERE delivery_id=?", id);
      });
    },
    /** Journal the native ID synchronously on thread.started, before reading
     * another frame. Losing that response leaves an uncertain provision and
     * blocks creating a second chat for the task. The ID can never be replaced. */
    bindProvisionedThread(id, threadId) {
      threadId = uuid(threadId);
      return transaction(() => {
        const row = delivery(id);
        if (row.kind !== 'provision' || row.state !== 'started' || !row.native_started || (row.native_thread_id && row.native_thread_id !== threadId)) fail('ASSISTANT_INBOX_STALE_DELIVERY');
        run('UPDATE assistant_inbox_deliveries SET native_thread_id=? WHERE delivery_id=?', threadId, id);
      });
    },
    readTaskProvisionRecovery(id) {
      const row=delivery(uuid(id));
      return {eligible:canRecoverTaskProvision(row),intent:taskProvisionRecovery(row)};
    },
    prepareTaskProvisionRecovery(id) {
      return transaction(()=>{
        const row=delivery(uuid(id));
        if(!canRecoverTaskProvision(row))fail('ASSISTANT_INBOX_STALE_DELIVERY');
        const current=taskProvisionRecovery(row);
        if(current)return current;
        run('INSERT INTO assistant_task_provision_recoveries(delivery_id,original_thread_id,marker_id,started) VALUES(?,?,?,0)',
          id,row.native_thread_id,randomUUID());
        return taskProvisionRecovery(row);
      });
    },
    startTaskProvisionRecovery(id,marker) {
      return transaction(()=>{
        const row=delivery(uuid(id)),intent=taskProvisionRecovery(row);
        if(!canRecoverTaskProvision(row)||intent?.markerId!==uuid(marker)||intent.started)
          fail('ASSISTANT_INBOX_STALE_DELIVERY');
        run('UPDATE assistant_task_provision_recoveries SET started=1 WHERE delivery_id=?',id);
      });
    },
    bindTaskProvisionRecovery(id,marker,threadId) {
      return transaction(()=>{
        const row=delivery(uuid(id)),intent=taskProvisionRecovery(row);
        threadId=uuid(threadId);
        if(!canRecoverTaskProvision(row)||intent?.markerId!==uuid(marker)||!intent.started||intent.threadId!==null
          ||threadId===row.native_thread_id)fail('ASSISTANT_INBOX_STALE_DELIVERY');
        run('UPDATE assistant_task_provision_recoveries SET thread_id=? WHERE delivery_id=?',threadId,id);
      });
    },
    /** Persist before native HTTP. Even an unsuccessful or lost request
     * may have closed the server pass. A second attempt is never authorized
     * by the local clock or by an eligible/empty read response. */
    startTaskWriterRetirement(id,{passId,clientRequestId,leaseRevision}) {
      passId=uuid(passId);clientRequestId=uuid(clientRequestId);
      leaseRevision=integer(leaseRevision,0,2_147_483_647);
      return transaction(()=>{
        recoverExpired();
        const row=mutableDelivery(id);
        // The native writer has been acquired exclusively. The local
        // heartbeat deadline only detects a lost worker; it is not another
        // wait after that worker has positively surrendered the turn.
        if(row.kind!=='task'||row.state!=='uncertain'||row.native_started!==1)
          fail('ASSISTANT_INBOX_STALE_DELIVERY');
        run('INSERT INTO assistant_task_writer_retirement_attempts VALUES (?,?,?,?)',row.delivery_id,passId,clientRequestId,leaseRevision);
        run('UPDATE assistant_inbox_meta SET version=32 WHERE version=31');
      });
    },
    readTaskWriterRetirementAttempt(id) {
      return readWriterRetirementAttempt(delivery(id));
    },
    /** Only a trusted native reader calls this after confirming the exact
     * server retirement receipt. A timeout or absent native turn is not a
     * receipt. Recording it does not yet release the device-wide writer slot. */
    recordRetiredTaskWriter(pass,value,nativeAnswer) {
      const receipt=validateAssistantTaskWriterRetirement(value);
      if(retiredWriterLocators.some(key=>receipt[key]!==pass[key])||receipt.bindingRevision!==pass.bindingRevision)
        fail('ASSISTANT_INBOX_CONFLICT');
      return transaction(()=>{
        recoverExpired();
        const row=delivery(receipt.deliveryId);
        const attempt=readWriterRetirementAttempt(row);
        if(attempt&&(attempt.passId!==receipt.passId||attempt.leaseRevision!==receipt.leaseRevision))
          fail('ASSISTANT_INBOX_CONFLICT');
        // Check the identity of this stopped writer. The business fence on a
        // previous, already released writer belongs to task selection. Using it
        // to retain the current device key deadlocks unrelated tasks when several
        // independently admitted passes of the same task are interrupted.
        const link=get('SELECT original_id FROM assistant_reconciliation_deliveries WHERE delivery_id=?',row.delivery_id);
        const answer=this.readRetiredAnswer(row.delivery_id);
        if(answer||nativeAnswer!==undefined){
          if(!answer||link||pass.retiredReconcile||!isDeepStrictEqual(nativeAnswer,{
            writerRetirementReceiptId:answer.request.writerRetirementReceiptId,notificationId:answer.request.notificationId})
            ||['assistantId','deviceId','companyId','taskId','bindingId','bindingRevision','threadId'].some(key=>answer.receipt[key]!==receipt[key])
            ||answer.receipt.passId===receipt.passId)fail('ASSISTANT_INBOX_CONFLICT');
        }
        if(link){
          const selected=this.readReconciliation(row.delivery_id);
          if(!pass.retiredReconcile||!Object.entries(selected.retiredReconcile).every(([key,value])=>pass.retiredReconcile[key]===value)
            ||selected.notificationId!==pass.notificationId)fail('ASSISTANT_INBOX_CONFLICT');
          if(selected.retiredScheduled){
            if(pass.retiredScheduled?.dueAt!==selected.retiredScheduled.review.dueAt||
              pass.retiredScheduled.writerRetirementReceiptId!==selected.retiredScheduled.writerRetirementReceiptId)fail('ASSISTANT_INBOX_CONFLICT');
          }else if(pass.retiredScheduled)fail('ASSISTANT_INBOX_CONFLICT');
        }else if(pass.retiredReconcile||pass.retiredScheduled)fail('ASSISTANT_INBOX_CONFLICT');
        const existing=readRetiredWriter(row);
        if(existing){
          if(!isDeepStrictEqual(existing.receipt,receipt))fail('ASSISTANT_INBOX_CONFLICT');
          return existing;
        }
        const task=get('SELECT authority_binding_id,authority_revision FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?',row.source_key,row.task_id);
        const scope=JSON.parse(get('SELECT scope_json FROM assistant_inbox_sources WHERE source_key=?',row.source_key).scope_json);
        if((!attempt&&row.expires_at>time())||receipt.taskId!==row.task_id||scope.provider!=='trelio'
          ||task?.authority_binding_id!==receipt.bindingId||task?.authority_revision!==receipt.bindingRevision
          ||row.native_thread_id!==null&&row.native_thread_id!==receipt.threadId||get('SELECT 1 FROM assistant_retired_task_writers WHERE released=0 AND delivery_id<>? LIMIT 1',row.delivery_id))
          fail('ASSISTANT_INBOX_STALE_DELIVERY');
        run('INSERT INTO assistant_retired_task_writers(delivery_id,receipt_id,receipt_json) VALUES(?,?,?)',
          row.delivery_id,receipt.receiptId,JSON.stringify(receipt));
        run('UPDATE assistant_inbox_meta SET version=32 WHERE version=31');
        return readRetiredWriter(row);
      });
    },
    readRetiredTaskWriter(id) {
      return readRetiredWriter(delivery(id));
    },
    releaseRetiredTaskWriter(id,value) {
      const receipt=validateAssistantTaskWriterRetirement(value);
      return transaction(()=>{
        const retired=readRetiredWriter(delivery(id));
        if(!retired||JSON.stringify(retired.receipt)!==JSON.stringify(receipt))fail('ASSISTANT_INBOX_CONFLICT');
        if(!retired.released)run('UPDATE assistant_retired_task_writers SET released=1 WHERE delivery_id=?',id);
      });
    },
    // Choose independently of transcript availability or shape. Native
    // admission separately checks the old writer, outstanding owner decisions
    // and current task authority. A successor never carries old inbox events.
    pendingReconciliationTasks(){
      return all(`SELECT w.delivery_id FROM assistant_retired_task_writers w
        JOIN assistant_inbox_deliveries d ON d.delivery_id=w.delivery_id
        WHERE w.released=1 AND w.read_only_settlement_receipt_id IS NULL AND d.state='uncertain'
          AND (d.scheduled=1 OR EXISTS
            (SELECT 1 FROM assistant_retired_answer_deliveries a WHERE a.delivery_id=d.delivery_id AND d.native_started=1 AND a.draft_basis_json IS NOT NULL)
            OR (${ordinaryAnswerDelivery}) OR EXISTS (
              SELECT 1 FROM assistant_inbox_events e WHERE e.source_key=d.source_key AND e.task_id=d.task_id
                AND e.wake=1 AND e.processed=0 AND e.dispatched=0 AND e.owner_question_id IS NULL AND e.conversation_key IS NULL))
          AND NOT ${establishedAnswer} AND NOT EXISTS(SELECT 1 FROM assistant_reconciliation_deliveries h WHERE h.delivery_id=d.delivery_id)
        ORDER BY d.expires_at,w.delivery_id`).map(row=>this.readDelivery(row.delivery_id));
    },
    ordinaryAnswerSource(id){
      return ordinaryAnswerSource(uuid(id));
    },
    pendingEmptyReconciliations(id=null){
      // Take only the first scheduled successor with both writers released
      // and no original provider events. Keep both historical deliveries and
      // let the native and backend verifiers independently check the evidence.
      return all(`SELECT h.original_id,h.delivery_id FROM assistant_reconciliation_deliveries h
        JOIN assistant_inbox_deliveries d ON d.delivery_id=h.original_id
        JOIN assistant_inbox_deliveries s ON s.delivery_id=h.delivery_id
        JOIN assistant_retired_task_writers w ON w.delivery_id=d.delivery_id
        JOIN assistant_retired_task_writers sw ON sw.delivery_id=s.delivery_id
        WHERE (? IS NULL OR h.original_id=?) AND h.previous_receipt_id=''
          AND h.notification_id IS NULL AND h.scheduled_material_json IS NULL
          AND d.kind='task' AND s.kind='task' AND d.scheduled=1 AND s.scheduled=1
          AND d.native_started=1 AND s.native_started=1 AND d.state='uncertain' AND s.state='uncertain'
          AND d.external_receipt IS NULL AND s.external_receipt IS NULL
          AND w.released=1 AND sw.released=1 AND w.outcome_marker IS NULL AND sw.outcome_marker IS NULL
          AND w.read_only_settlement_receipt_id IS NULL AND sw.read_only_settlement_receipt_id IS NULL
          AND d.source_key=s.source_key AND d.task_id=s.task_id
          AND NOT EXISTS(SELECT 1 FROM assistant_inbox_delivery_events e WHERE e.delivery_id IN(d.delivery_id,s.delivery_id))
          AND NOT EXISTS(SELECT 1 FROM assistant_reconciliation_deliveries other
            WHERE (other.original_id=d.delivery_id OR other.original_id=s.delivery_id OR other.delivery_id=d.delivery_id)
              AND other.delivery_id<>s.delivery_id)
        ORDER BY s.expires_at,s.delivery_id LIMIT 16`,id,id).map(row=>{
        const job=this.readDelivery(row.original_id);
        const original=this.readRetiredTaskWriter(row.original_id).receipt;
        const successor=this.readRetiredTaskWriter(row.delivery_id).receipt;
        if(original.threadId!==successor.threadId
          ||original.bindingId!==successor.bindingId||original.bindingRevision!==successor.bindingRevision
          ||original.passId===successor.passId)fail('ASSISTANT_INBOX_CONFLICT');
        return {job,original,successor};
      });
    },
    recordEmptyReconciliationSettlement(original,successor,receiptId){
      return transaction(()=>{
        receiptId=uuid(receiptId);
        const writers=[original,successor].map(receipt=>{
          const writer=readRetiredWriter(delivery(receipt.deliveryId));
          if(!writer?.released||!isDeepStrictEqual(writer.receipt,receipt))fail('ASSISTANT_INBOX_CONFLICT');
          return get('SELECT read_only_settlement_receipt_id AS id FROM assistant_retired_task_writers WHERE delivery_id=?',receipt.deliveryId);
        });
        if(writers.every(writer=>writer.id===receiptId))return;
        if(writers.some(writer=>writer.id!==null)||hasActiveDelivery()
          ||!this.pendingEmptyReconciliations(original.deliveryId).some(row=>row.successor.receiptId===successor.receiptId))
          fail('ASSISTANT_INBOX_CONFLICT');
        // A single durable native receipt closes only the two technical
        // holds. Leave both deliveries uncertain and keep the due slot.
        run('UPDATE assistant_retired_task_writers SET read_only_settlement_receipt_id=? WHERE delivery_id IN(?,?)',
          receiptId,original.deliveryId,successor.deliveryId);
        run('UPDATE assistant_inbox_meta SET version=39 WHERE version<39');
      });
    },
    reconciliationWake(id){
      const row=delivery(id);
      // Owner answers originate in the native task notifier. Reading a
      // message, guessing its sender, or having a matching task id does not
      // supply this authenticated notification or process it.
      const events=answerEvent(row,null);
      return events.length?{questionId:uuid(events[0].owner_question_id),notificationId:uuid(events[0].event_id),
        eventKey:events[0].event_key}:null;
    },
    reconciliationMentionCandidates(id){
      const row=delivery(id);
      // These pending native events are only candidates. The backend checks
      // the canonical task mention, owner and notification timestamp before
      // any new pass can be reserved. Nothing in SQLite grants that authority.
      return all(`SELECT e.event_id,e.event_key FROM assistant_inbox_events e
        JOIN assistant_inbox_sources s ON s.source_key=e.source_key
        WHERE e.source_key=? AND e.task_id=? AND e.original_task_id=e.task_id
          AND s.state='active' AND json_extract(s.scope_json,'$.provider')='trelio'
          AND e.wake=1 AND e.processed=0 AND e.owner_question_id IS NULL AND e.conversation_key IS NULL
          AND NOT EXISTS(SELECT 1 FROM assistant_inbox_delivery_events de WHERE de.event_key=e.event_key
            AND NOT EXISTS(SELECT 1 FROM assistant_reconciliation_deliveries h
              JOIN assistant_inbox_deliveries d ON d.delivery_id=h.delivery_id
              WHERE h.original_id=? AND h.delivery_id=de.delivery_id AND d.state='not_accepted'
                AND d.native_started=0 AND d.external_receipt='host:reconcile-not-admitted'))
        ORDER BY e.rowid`,row.source_key,row.task_id,row.delivery_id)
        .map(event=>({notificationId:uuid(event.event_id),eventKey:event.event_key}));
    },
    readReconciliation(id){
      const link=get(`SELECT h.*, ${carriesScheduledCheckpointSql} AS carries_checkpoint
        FROM assistant_reconciliation_deliveries h WHERE h.delivery_id=?`,uuid(id));
      if(!link)return null;
      const original=delivery(link.original_id), {receipt,released}=readRetiredWriter(original)??{};
      const successor=delivery(id);
      const [event,...others]=deliveryEvents(id);
      if(!released||successor.kind!=='task'||!successor.scheduled||successor.task_id!==original.task_id
        ||successor.source_key!==original.source_key||others.length||(link.notification_id===null?event:
          event?.event_id!==link.notification_id||event.conversation_key
          ||event.owner_question_id!==null&&(link.scheduled_material_json!==null||!UUID.test(event.owner_question_id))))
        fail('ASSISTANT_INBOX_CONFLICT');
      const retiredReconcile={passId:receipt.passId,writerRetirementReceiptId:receipt.receiptId,expectedLeaseRevision:receipt.leaseRevision};
      const material=link.scheduled_material_json===null?null:JSON.parse(link.scheduled_material_json);
      if(material){
        const source=this.readRetiredAnswer(link.original_id);
        if(original.scheduled||!original.native_started||material.review.sourceMarkerId!==original.delivery_id
          ||(source?source.request.review.pendingOwnerCheck.priorReceiptId!==material.review.previousReceiptId
            ||material.review.workspaceId!==source.localDraft?.workspaceId||material.review.runId!==source.localDraft.runId
            ||link.carries_checkpoint===1&&material.baseHead!==source.localDraft.baseHead
            :!ordinaryAnswerSource(original.delivery_id)))
          fail('ASSISTANT_INBOX_CONFLICT');
        validateAssistantScheduledMaterial(material,receipt.assistantId);
      }else if(!original.scheduled&&(!event||event.owner_question_id!==null))fail('ASSISTANT_INBOX_CONFLICT');
      return {retiredReconcile,...(material?{retiredScheduled:{...retiredReconcile,review:material.review},scheduledMaterial:material,
        carriesCheckpoint:link.carries_checkpoint===1}:{}),...(event?{notificationId:uuid(link.notification_id)}:{}),
        ...(link.previous_receipt_id?{previousReceiptId:uuid(link.previous_receipt_id)}:{})};
    },
    // A subsequent period keeps the source anchor, but only the first period
    // can transfer its old file. Later periods use their own accepted WORK.
    firstScheduledMaterial(id){
      const link=get("SELECT delivery_id FROM assistant_reconciliation_deliveries WHERE original_id=? AND previous_receipt_id='' AND scheduled_material_json IS NOT NULL",uuid(id));
      return link?this.readReconciliation(link.delivery_id).scheduledMaterial:null;
    },
    carriedAnswerBasis(id){
      const row=delivery(id),writer=readRetiredWriter(row);
      if(row.scheduled||!writer?.released||writer.outcomeMarker||this.readPassContinuation(id))return null;
      const saved=get(`SELECT inspection_started,read_only_settlement_receipt_id FROM assistant_retired_task_writers
        WHERE delivery_id=?`,id);
      if(saved.inspection_started!==1||saved.read_only_settlement_receipt_id!==null)return null;
      const source=this.readRetiredAnswer(id),event=deliveryEvents(id)[0];
      if(!source?.localDraft||!event||!get(`SELECT 1 FROM assistant_inbox_events WHERE event_key=? AND source_key=?
        AND task_id=? AND original_task_id=task_id AND dispatch_source_key IS NULL AND acked=1 AND dispatched=0 AND processed=0 AND wake=1`,
      event.event_key,row.source_key,row.task_id))return null;
      const last=get(`SELECT d.state,d.external_receipt,h.scheduled_material_json FROM assistant_reconciliation_deliveries h
        JOIN assistant_inbox_deliveries d ON d.delivery_id=h.delivery_id WHERE h.original_id=? ORDER BY h.rowid DESC LIMIT 1`,id);
      const previousReceiptId=last?.external_receipt?.split(':')[1];
      if(last?.state!=='complete'||!last.scheduled_material_json||!UUID.test(previousReceiptId??''))return null;
      return {source,eventKey:event.event_key,previousReceiptId,material:this.firstScheduledMaterial(id)};
    },
    recordCarriedAnswerSettlement(id,retirementId,previousReceiptId,receiptId){
      return transaction(()=>{
        const writer=readRetiredWriter(delivery(id));
        if(!writer?.released||writer.receipt.receiptId!==uuid(retirementId))fail('ASSISTANT_INBOX_CONFLICT');
        const saved=get('SELECT read_only_settlement_receipt_id AS id FROM assistant_retired_task_writers WHERE delivery_id=?',id);
        if(saved.id===uuid(receiptId))return;
        const accepted=this.carriedAnswerBasis(id);
        if(saved.id!==null||accepted?.previousReceiptId!==uuid(previousReceiptId)||!accepted.material)fail('ASSISTANT_INBOX_CONFLICT');
        // The old owner notification was read and its WORK is accepted. Close
        // just that local delivery event so it cannot wake again. Do not
        // change the old delivery's state, provider events or the schedule.
        run('UPDATE assistant_inbox_events SET dispatched=1,processed=1 WHERE event_key=?',accepted.eventKey);
        run('UPDATE assistant_retired_task_writers SET read_only_settlement_receipt_id=? WHERE delivery_id=?',receiptId,id);
        run('UPDATE assistant_inbox_meta SET version=39 WHERE version<39');
      });
    },
    claimReconciliation(id,retirementId,previousReceiptId=null,ownerWake=null,scheduledMaterial=null){
      return transaction(()=>{
        const original=delivery(id), retired=readRetiredWriter(original);
        const ownerMention=ownerWake!==null&&ownerWake.questionId===undefined;
        if(!retired?.released||retired.receipt.receiptId!==uuid(retirementId)||original.state!=='uncertain'
          ||original.scheduled&&scheduledMaterial||!original.scheduled&&!scheduledMaterial&&!ownerMention||hasActiveDelivery()
          ||get(`SELECT 1 FROM assistant_inbox_deliveries d WHERE d.delivery_id=? AND ${establishedAnswer}`,id))return null;
        if(scheduledMaterial){
          const source=this.readRetiredAnswer(id);
          validateAssistantScheduledMaterial(scheduledMaterial,retired.receipt.assistantId);
          if(!original.native_started||ownerWake?.questionId||scheduledMaterial.review.sourceMarkerId!==id
            ||(source?source.request.review.pendingOwnerCheck.priorReceiptId!==scheduledMaterial.review.previousReceiptId
              ||scheduledMaterial.review.workspaceId!==source.localDraft?.workspaceId||scheduledMaterial.review.runId!==source.localDraft.runId
              ||previousReceiptId===null&&scheduledMaterial.baseHead!==source.localDraft.baseHead
              :!ordinaryAnswerSource(id)))
            fail('ASSISTANT_INBOX_CONFLICT');
        }
        const last=get(`SELECT d.delivery_id,d.state,d.external_receipt,h.previous_receipt_id,h.notification_id,h.scheduled_material_json FROM assistant_reconciliation_deliveries h
          JOIN assistant_inbox_deliveries d ON d.delivery_id=h.delivery_id WHERE h.original_id=? ORDER BY h.rowid DESC LIMIT 1`,id);
        const previous=previousReceiptId===null?'':uuid(previousReceiptId);
        // A stopped restricted carry has no business receipt. The server may
        // instead name its exact retirement; the local writer must be released
        // and the frozen material (including the due slot) must be identical.
        // Both kinds of receipt are consumed by the same unique journal edge.
        const deferred=last?.state==='not_accepted'&&last.external_receipt==='host:reconcile-not-admitted';
        const stopped=scheduledMaterial&&last?.state==='uncertain'&&!ownerWake
          ?get(`SELECT receipt_id FROM assistant_retired_task_writers
            WHERE delivery_id=? AND released=1 AND outcome_marker IS NULL AND read_only_settlement_receipt_id IS NULL`,last.delivery_id)
          :null;
        const resumeCarry=stopped?.receipt_id===previous&&last.notification_id===null
          &&last.scheduled_material_json===JSON.stringify(scheduledMaterial);
        if(!resumeCarry&&(deferred?(last.previous_receipt_id!==previous||last.notification_id!==(ownerWake?.notificationId??null))
          :last?(last.state!=='complete'||!previous||last.external_receipt?.split(':')[1]!==previous):Boolean(previous)))return null;
        const task=get("SELECT revision FROM assistant_inbox_tasks WHERE source_key=? AND task_id=? AND state='accepted'",original.source_key,original.task_id);
        if(!task||!get("SELECT 1 FROM assistant_inbox_sources WHERE source_key=? AND state='active'",original.source_key))return null;
        if(deferred&&scheduledMaterial&&!isDeepStrictEqual(JSON.parse(last.scheduled_material_json),scheduledMaterial))return null;
        // A fresh mention need not carry the stopped Run. Keep this event
        // separate from the historical answer and use its existing start edge.
        const wake=ownerMention
          ?this.reconciliationMentionCandidates(id).find(event=>event.notificationId===ownerWake.notificationId)
          :this.reconciliationWake(id);
        if(!isDeepStrictEqual(wake??null,ownerWake))return null;
        if(deferred){
          run("UPDATE assistant_inbox_deliveries SET state='started',external_receipt=NULL,expires_at=? WHERE delivery_id=?",
            time()+LEASE_MS,last.delivery_id);
          return {...this.readDelivery(last.delivery_id),events:deliveryEvents(last.delivery_id)};
        }
        const newId=randomUUID();
        run("INSERT INTO assistant_inbox_deliveries(delivery_id,source_key,task_id,task_revision,state,expires_at,scheduled,kind) VALUES (?,?,?,?,'started',?,1,'task')",
          newId,original.source_key,original.task_id,task.revision,time()+LEASE_MS);
        if(wake)run('INSERT INTO assistant_inbox_delivery_events(delivery_id,event_key,event_ordinal) VALUES(?,?,0)',newId,wake.eventKey);
        run('INSERT INTO assistant_reconciliation_deliveries(delivery_id,original_id,previous_receipt_id,notification_id,scheduled_material_json) VALUES(?,?,?,?,?)',
          newId,id,previous,wake?.notificationId??null,scheduledMaterial?JSON.stringify(scheduledMaterial):null);
        const version=resumeCarry?40:scheduledMaterial?38:37;
        run('UPDATE assistant_inbox_meta SET version=? WHERE version<?',version,version);
        return {...this.readDelivery(newId),events:deliveryEvents(newId)};
      });
    },
    claimScheduledReport(pass,{operationId,requestHash}){
      uuid(operationId);sha256(requestHash);
      return transaction(()=>{
        const {material}=readScheduledRetirement(db,pass,false);
        const dueAt=material.review.dueAt;
        const saved=get('SELECT operation_id,request_hash FROM assistant_scheduled_reports WHERE binding_id=? AND due_at=?',
          pass.bindingId,dueAt);
        if(saved){
          if(saved.operation_id!==operationId||saved.request_hash!==requestHash)fail('ASSISTANT_SCHEDULED_REPORT_CONFLICT');
          return operationId;
        }
        if(get('SELECT 1 FROM assistant_scheduled_reports WHERE operation_id=?',operationId))fail('ASSISTANT_SCHEDULED_REPORT_CONFLICT');
        run('INSERT INTO assistant_scheduled_reports(binding_id,due_at,operation_id,request_hash) VALUES(?,?,?,?)',
          pass.bindingId,dueAt,operationId,requestHash);
        run('UPDATE assistant_inbox_meta SET version=41 WHERE version<41');
        return operationId;
      });
    },
    deferReconciliation(id){
      return transaction(()=>{
        if(!this.readReconciliation(id))fail('ASSISTANT_INBOX_CONFLICT');
        const changed=run(`UPDATE assistant_inbox_deliveries SET state='not_accepted',external_receipt='host:reconcile-not-admitted'
          WHERE delivery_id=? AND native_started=0 AND state='started'`,id);
        if(Number(changed.changes)!==1)fail('ASSISTANT_INBOX_STALE_DELIVERY');
      });
    },
    pendingRetiredTaskInspections() {
      return all(`SELECT w.delivery_id FROM assistant_retired_task_writers w
        JOIN assistant_inbox_deliveries d ON d.delivery_id=w.delivery_id
        WHERE w.released=1 AND w.inspection_started=0 AND w.outcome_marker IS NULL AND d.state='uncertain'
          AND w.read_only_settlement_receipt_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM assistant_retired_answer_deliveries h WHERE h.original_id=d.delivery_id)
        ORDER BY d.expires_at,w.delivery_id LIMIT 16`)
        .map(row=>this.readDelivery(row.delivery_id));
    },
    pendingRetiredTaskOutcomes(ownerAnswersOnly=false) {
      // An explicit timed slot with no attached events permits outcome-only
      // reconciliation. No source ACK, event change or retry can use it.
      return all(`SELECT w.delivery_id FROM assistant_retired_task_writers w
        JOIN assistant_inbox_deliveries d ON d.delivery_id=w.delivery_id
        WHERE w.released=1 AND d.state='uncertain' AND d.scheduled=1
          AND NOT EXISTS(SELECT 1 FROM assistant_reconciliation_deliveries r WHERE r.original_id=d.delivery_id OR r.delivery_id=d.delivery_id) AND NOT EXISTS
          (SELECT 1 FROM assistant_retired_answer_deliveries h JOIN assistant_inbox_deliveries n ON n.delivery_id=h.delivery_id
            WHERE h.original_id=w.delivery_id ${ownerAnswersOnly?`AND NOT (${deferredAnswer})`:''}) AND NOT EXISTS
          (SELECT 1 FROM assistant_inbox_delivery_events e WHERE e.delivery_id=d.delivery_id)
        ${ownerAnswersOnly?`AND w.outcome_marker IS NULL AND EXISTS (SELECT 1 FROM assistant_inbox_events e WHERE
          e.source_key=d.source_key AND e.task_id=d.task_id AND e.owner_question_id IS NOT NULL AND e.acked=1
          AND e.wake=1 AND e.dispatched=0 AND e.processed=0)`:''}
        ORDER BY d.expires_at,w.delivery_id LIMIT ${ownerAnswersOnly?MAX_EVENTS:16}`).map(row=>this.readDelivery(row.delivery_id));
    },
    pendingRetiredAnswer(id,questionId=null) {
      const row=delivery(uuid(id)), record=readRetiredWriter(row);
      if(!record?.released||record.outcomeMarker||row.state!=='uncertain'||!row.scheduled||deliveryEvents(id).length
        ||get('SELECT 1 FROM assistant_reconciliation_deliveries WHERE original_id=?',id)
        ||get(`SELECT 1 FROM assistant_retired_answer_deliveries h JOIN assistant_inbox_deliveries n ON n.delivery_id=h.delivery_id
          WHERE h.original_id=? AND NOT (${deferredAnswer})`,id)
        ||get(`SELECT 1 FROM assistant_retired_task_writers w JOIN assistant_inbox_deliveries d ON d.delivery_id=w.delivery_id
          WHERE d.task_id=? AND d.delivery_id<>? AND ${unresolvedRetirement} LIMIT 1`,row.task_id,id))return null;
      const events=answerEvent(row,questionId===null?null:uuid(questionId));
      return events.length===1?{questionId:uuid(events[0].owner_question_id),notificationId:uuid(events[0].event_id)}:null;
    },
    claimRetiredAnswer(id,retirementId,review,notificationId,localDraft=null) {
      review=validateAssistantRetiredOwnerReview(review);
      if(localDraft!==null)localDraft=validateAssistantLocalDraftBasis(localDraft);
      return transaction(()=>{
        const row=delivery(uuid(id)),record=readRetiredWriter(row);
        const candidate=this.pendingRetiredAnswer(id,review.pendingOwnerCheck.questionId);
        if(!candidate||candidate.notificationId!==uuid(notificationId)||hasActiveDelivery()
          ||record.receipt.receiptId!==uuid(retirementId)||id!==review.pendingOwnerCheck.sourceMarkerId)return null;
        const task=get('SELECT * FROM assistant_inbox_tasks WHERE source_key=? AND task_id=?',row.source_key,row.task_id);
        if(task?.state!=='accepted'||task.revision!==row.task_revision)return null;
        const existing=get('SELECT delivery_id FROM assistant_retired_answer_deliveries WHERE original_id=?',id);
        if(existing){
          const prior=this.readRetiredAnswer(existing.delivery_id);
          if(!isDeepStrictEqual(prior.request.review,review)||prior.request.notificationId!==notificationId
            ||!isDeepStrictEqual(prior.localDraft,localDraft))return null;
          run("UPDATE assistant_inbox_deliveries SET state='started',external_receipt=NULL,expires_at=? WHERE delivery_id=?",time()+LEASE_MS,existing.delivery_id);
          return {...this.readDelivery(existing.delivery_id),events:deliveryEvents(existing.delivery_id)};
        }
        const event=answerEvent(row,candidate.questionId)[0],next=randomUUID();
        // This is an intent to begin a NEW ordinary event pass. A disconnect
        // from here is reconciled under next, never by restarting id.
        run("INSERT INTO assistant_inbox_deliveries(delivery_id,source_key,task_id,task_revision,state,expires_at,scheduled,kind) VALUES (?,?,?,?,'started',?,0,'task')",
          next,row.source_key,row.task_id,task.revision,time()+LEASE_MS);
        run("INSERT INTO assistant_inbox_delivery_events(delivery_id,event_key,event_ordinal) VALUES(?,?,0)",next,event.event_key);
        run('INSERT INTO assistant_retired_answer_deliveries(original_id,delivery_id,review_json,draft_basis_json,notification_id) VALUES(?,?,?,?,?)',
          id,next,JSON.stringify(review),localDraft===null?null:JSON.stringify(localDraft),notificationId);
        run('UPDATE assistant_inbox_meta SET version=36 WHERE version<36');
        return {...this.readDelivery(next),events:deliveryEvents(next)};
      });
    },
    deferRetiredAnswer(id) {
      return transaction(()=>{
        // The first begin either never left the device, or was explicitly
        // denied. Retain the same UUID, frozen body and unresolved task fence
        // for verified re-admission; other tasks may use the idle device.
        if(!this.readRetiredAnswer(id))fail('ASSISTANT_INBOX_CONFLICT');
        const result=run(`UPDATE assistant_inbox_deliveries SET state='not_accepted',external_receipt='host:retired-answer-not-admitted'
          WHERE delivery_id=? AND native_started=0 AND state='started'`,id);
        if(Number(result.changes)!==1)fail('ASSISTANT_INBOX_STALE_DELIVERY');
      });
    },
    readRetiredAnswer(id) {
      const link=get('SELECT * FROM assistant_retired_answer_deliveries WHERE delivery_id=?',uuid(id));
      if(!link)return null;
      const old=delivery(link.original_id),next=delivery(id),record=readRetiredWriter(old);
      const events=deliveryEvents(id),review=validateAssistantRetiredOwnerReview(JSON.parse(link.review_json));
      if(!record?.released||old.task_id!==next.task_id||old.source_key!==next.source_key||old.task_revision!==next.task_revision
        ||next.scheduled||events.length!==1||events[0].event_id!==link.notification_id
        ||events[0].owner_question_id!==review.pendingOwnerCheck.questionId||review.pendingOwnerCheck.sourceMarkerId!==old.delivery_id)
        fail('ASSISTANT_INBOX_CONFLICT');
      return {receipt:record.receipt,localDraft:link.draft_basis_json===null?null:validateAssistantLocalDraftBasis(JSON.parse(link.draft_basis_json)),
        request:{passId:record.receipt.passId,writerRetirementReceiptId:record.receipt.receiptId,
          expectedLeaseRevision:record.receipt.leaseRevision,review,notificationId:uuid(link.notification_id)}};
    },
    startRetiredTaskOutcome(id,receiptId,marker,failedMarker) {
      return transaction(()=>{
        const row=delivery(id),retired=readRetiredWriter(row);
        if(!retired?.released||retired.receipt.receiptId!==uuid(receiptId)||retired.outcomeRepairMarker
          ||retired.outcomeMarker!==failedMarker||row.state!=='uncertain'
          ||!row.scheduled||deliveryEvents(id).length)fail('ASSISTANT_INBOX_CONFLICT');
        marker=uuid(marker);
        if([receiptId,id,failedMarker].includes(marker))inputError();
        // The coordinator only supplies failedMarker after verifying the same
        // native pre-dispatch refusal under the exclusive writer. Never erase
        // the original marker or persist a second correction.
        const changed=failedMarker===undefined
          ?run(`UPDATE assistant_retired_task_writers SET outcome_marker=?
            WHERE delivery_id=? AND outcome_marker IS NULL`,marker,id)
          :run(`UPDATE assistant_retired_task_writers SET outcome_repair_marker=?
            WHERE delivery_id=? AND outcome_marker=? AND outcome_repair_marker IS NULL`,marker,id,uuid(failedMarker));
        if(Number(changed.changes)!==1)fail('ASSISTANT_INBOX_STALE_DELIVERY');
        const version=failedMarker===undefined?34:35;
        run('UPDATE assistant_inbox_meta SET version=? WHERE version>=32 AND version<?',version,version);
      });
    },
    startRetiredTaskInspection(id,value) {
      const receipt=validateAssistantTaskWriterRetirement(value);
      return transaction(()=>{
        const retired=readRetiredWriter(delivery(id));
        if(!retired?.released||JSON.stringify(retired.receipt)!==JSON.stringify(receipt))fail('ASSISTANT_INBOX_CONFLICT');
        // The retirement receipt already provides a unique marker. This bit
        // is the only new state: record it before turn/start, even if the reply
        // never arrives. The original delivery and provider fences are untouched.
        const updated=run(`UPDATE assistant_retired_task_writers SET inspection_started=1
          WHERE delivery_id=? AND inspection_started=0`,id);
        if(Number(updated.changes)!==1)fail('ASSISTANT_INBOX_STALE_DELIVERY');
        run('UPDATE assistant_inbox_meta SET version=33 WHERE version=32');
      });
    },
    retiredTaskIds() {
      return all(`SELECT DISTINCT d.task_id FROM assistant_retired_task_writers w
        JOIN assistant_inbox_deliveries d ON d.delivery_id=w.delivery_id
        WHERE w.released=1 AND ${unresolvedRetirement} ORDER BY d.task_id`).map(row=>uuid(row.task_id));
    },
    tasksAwaitingRetiredSlot() {
      return all(`SELECT DISTINCT d.task_id FROM assistant_retired_task_writers w
        JOIN assistant_inbox_deliveries d ON d.delivery_id=w.delivery_id
        WHERE w.released=1 AND ${retirementBlocksOrdinaryWork} ORDER BY d.task_id`).map(row=>uuid(row.task_id));
    },
    hasActiveDelivery,
    incompleteDeliveries() {
      return transaction(() => {
        recoverExpired();
        return all(`SELECT d.*,s.scope_json FROM assistant_inbox_deliveries d JOIN assistant_inbox_sources s ON s.source_key=d.source_key
          WHERE ${unreleasedDelivery} LIMIT 1`)
          .map(row => ({ deliveryId: row.delivery_id, taskId: row.task_id, scope: scopeInputWithoutKey(JSON.parse(row.scope_json)),
            state: row.state, kind: row.kind, threadId: row.native_thread_id, nativeStarted: Boolean(row.native_started),
            // Recovery before native start must carry the original event set,
            // including question refs. Never recreate it from the latest poll.
            events: deliveryEvents(row.delivery_id) }));
      });
    },
    readDelivery(id) {
      const row=delivery(uuid(id));
      const source=JSON.parse(get('SELECT scope_json FROM assistant_inbox_sources WHERE source_key=?',row.source_key).scope_json);
      return {deliveryId:row.delivery_id,taskId:row.task_id,scope:scopeInputWithoutKey(source),state:row.state,
        ...(row.scheduled?{scheduled:true}:{}),
        kind:row.kind,threadId:row.native_thread_id,nativeStarted:Boolean(row.native_started),receipt:row.external_receipt};
    },
    completeDelivery(id, receipt, completion = null, retiredReceiptId = null) {
      opaque(receipt);
      return transaction(() => {
        const row = retiredReceiptId===null?mutableDelivery(id):delivery(id);
        if(retiredReceiptId!==null){
          const retired=readRetiredWriter(row);
          if(!retired?.released||!retired.outcomeMarker||retired.receipt.receiptId!==uuid(retiredReceiptId)
            ||!row.scheduled||deliveryEvents(id).length||!completion||completion.processedSourceReferences?.length)
            fail('ASSISTANT_INBOX_CONFLICT');
        }
        if (row.state === 'complete' && row.external_receipt === receipt) return;
        if (row.state !== 'started' && row.state !== 'uncertain') fail('ASSISTANT_INBOX_STALE_DELIVERY');
        // Whole-pass completion and even an actual body read are insufficient:
        // only explicit slots in the exact committed backend outcome count.
        // Validate the original immutable snapshot and independent read slot
        // before changing ANY event or calling the schedule callback.
        const selected=assistantSourceProcessingReferences(completion?.processedSourceReferences??[]);
        const selectedKeys=[];
        for(const ref of selected){
          const event=get(`SELECT e.*,de.route_id AS original_route_id,de.route_source_revision AS original_source_revision,
            s.scope_json,s.configuration_revision,s.state AS source_state FROM assistant_inbox_delivery_events de
            JOIN assistant_inbox_events e ON e.event_key=de.event_key JOIN assistant_inbox_sources s ON s.source_key=e.source_key
            WHERE de.delivery_id=? AND de.event_ordinal=?`,id,ref.eventOrdinal);
          if(!event||JSON.parse(event.scope_json).bindingId!==ref.sourceId||!['telegram','email','max'].includes(JSON.parse(event.scope_json).provider)
            ||JSON.parse(event.scope_json).provider==='email'&&!/^[0-9a-f]{64}$/u.test(event.read_original_sha256??'')
            ||event.source_state!=='active'||event.configuration_revision!==ref.sourceRevision
            ||event.original_route_id!==ref.routeId||event.original_source_revision!==ref.sourceRevision
            ||event.route_id!==ref.routeId||event.route_source_revision!==ref.sourceRevision
            ||event.task_id!==row.task_id||event.dispatch_source_key!==row.source_key||event.read_delivery_id!==id)
            fail('ASSISTANT_INBOX_SOURCE_READ_REQUIRED');
          selectedKeys.push(event.event_key);
        }
        // Exact positive native read-back can complete an uncertain turn. A
        // timeout or "chat exists" is insufficient evidence for this receipt.
        if (onDeliveryCompleted && row.kind !== 'provision') {
          const scope = scopeInputWithoutKey(JSON.parse(get('SELECT scope_json FROM assistant_inbox_sources WHERE source_key=?', row.source_key).scope_json));
          // Processing belongs to this inbox transaction, not the generic
          // schedule continuation schema. Preserve every other field so its
          // existing closed validator still rejects unexpected input.
          const scheduleCompletion=completion===null?null:Object.fromEntries(Object.entries(completion)
            .filter(([key])=>key!=='processedSourceReferences'));
          // A reconciliation may use the scheduled execution profile while
          // handling an owner wake. That delivery does not consume a cycle,
          // even if its native completion arrives after the calendar time.
          const ownerWake=row.scheduled&&get(`SELECT 1 FROM assistant_reconciliation_deliveries h
            WHERE h.delivery_id=? AND EXISTS (${reconciliationOwnerWake})`,id);
          const result = onDeliveryCompleted({ scope, taskId: row.task_id, deliveryId: id, receipt, completedAt: time(), scheduled: Boolean(row.scheduled)&&!ownerWake, completion:scheduleCompletion });
          if (result && typeof result.then === 'function') fail('ASSISTANT_INBOX_ASYNC_COMPLETION');
        }
        run("UPDATE assistant_inbox_deliveries SET state='complete',external_receipt=? WHERE delivery_id=?", receipt, id);
        run(`UPDATE assistant_inbox_events SET dispatched=1,processed=CASE WHEN
          source_key IN (SELECT source_key FROM assistant_inbox_sources WHERE json_extract(scope_json,'$.provider')='trelio')
          THEN 1 ELSE processed END
          WHERE event_key IN (SELECT event_key FROM assistant_inbox_delivery_events WHERE delivery_id=?)`,id);
        for(const key of selectedKeys)run('UPDATE assistant_inbox_events SET processed=1 WHERE event_key=?',key);
      });
    },
    /** Verified terminal non-acceptance, never a missing/slow lookup response. */
    resolveDeliveryNotAccepted(id, receipt) {
      opaque(receipt);
      return transaction(() => {
        const row = delivery(id);
        if (row.state === 'not_accepted' && row.external_receipt === receipt) return;
        if (row.state !== 'uncertain') fail('ASSISTANT_INBOX_STALE_DELIVERY');
        // The trusted native adapter must first prove that the original request
        // is terminal and cannot still be accepted. Keep that evidence and the
        // old delivery ID; a late completion cannot mutate a subsequent retry.
        run("UPDATE assistant_inbox_deliveries SET state='not_accepted',external_receipt=? WHERE delivery_id=?", receipt, id);
      });
    },
    /** Pure due discovery avoids native/source I/O for an empty ACK queue.
     * Global original row order lets a bounded coordinator choose old work
     * across companies; retries retain their original per-event backoff. */
    externalAcknowledgementDue(scopeInput){
      const scope=scopeOf(scopeInput);if(scope.provider==='trelio')inputError();
      if(source(scope).state!=='active')return null;
      const row=get(`SELECT e.rowid AS ordinal FROM assistant_inbox_events e
        LEFT JOIN assistant_inbox_tasks t ON t.source_key=e.source_key AND t.task_id=e.task_id
        WHERE e.source_key=? AND e.acked=0 AND ((e.ack_started=0 AND e.model_read_intake_id IS NOT NULL)
          OR (e.ack_started=1 AND e.ack_model_read_intake_id IS NOT NULL) OR (e.processed=1 AND t.state IN ('accepted','done')))
        AND (e.automatic_ack=1 OR e.ack_started=1)
        AND e.ack_retry_at<=? AND (e.ack_token IS NULL OR e.ack_expires_at<=?) ORDER BY e.rowid LIMIT 1`,scope.key,time(),time());
      return row?.ordinal??null;
    },
    /** Diagnostic projection of the SAME durable ACK journal, not permission
     * to read/write a provider. Do not clear another conversation's unknown
     * attempt after one positive token. A successful complete survives report
     * failure/restart and can reconcile its native notice on a later poll.
     * An empty/new source supplies NO success evidence. Old generation fences
     * remain visible; only current-generation confirmed rows witness recovery. */
    externalAcknowledgementHealth(scopeInput){
      const scope=scopeOf(scopeInput);if(!['telegram','email','max'].includes(scope.provider))inputError();
      const current=activeSource(scope);
      const row=get(`SELECT
        sum(CASE WHEN acked=0 AND ack_started=1 THEN 1 ELSE 0 END) AS uncertain,
        sum(CASE WHEN acked=0 AND ack_retry_at>0 AND (automatic_ack=1 OR ack_started=1) THEN 1 ELSE 0 END) AS blocked,
        sum(CASE WHEN acked=1 AND route_source_revision=? THEN 1 ELSE 0 END) AS confirmed
        FROM assistant_inbox_events WHERE source_key=?`,current.configuration_revision,scope.key);
      // A fresh native read-back of historical slots can confirm this current
      // registration even though its immutable route remains older. The SAME
      // completion transaction records that revision; prior-generation success
      // or a lost uncommitted report never manufactures this evidence.
      const currentReadBack=current.configuration_revision!==null&&current.ack_verified_revision===current.configuration_revision;
      return row.uncertain>0?'acknowledgement_uncertain':row.blocked>0?'acknowledgement_blocked':row.confirmed>0||currentReadBack?'ready':null;
    },
    /** Read acknowledgements are separate bounded outbox operations. */
    claimAcknowledgements(scopeInput) {
      const scope = scopeOf(scopeInput);
      return transaction(() => {
        const current = activeSource(scope);
        // Read state and business processing have independent witnesses. A
        // complete, native-confirmed intake body may be ACKed before routing,
        // a reply or task work. Old material-based attempts keep their original
        // witness, especially when an unknown write must be reconciled.
        let candidates = all(`SELECT e.*,t.state AS task_state FROM assistant_inbox_events e
          LEFT JOIN assistant_inbox_tasks t ON t.source_key=e.source_key AND t.task_id=e.task_id
          WHERE e.source_key=? AND e.acked=0 AND (
            (?='trelio' AND t.state='accepted') OR (?!='trelio' AND (
              (e.ack_started=0 AND e.model_read_intake_id IS NOT NULL)
              OR (e.ack_started=1 AND e.ack_model_read_intake_id IS NOT NULL)
              OR (e.processed=1 AND t.state IN ('accepted','done')))))
          AND (e.automatic_ack=1 OR e.ack_started=1)
          AND e.ack_retry_at<=? AND (e.ack_token IS NULL OR e.ack_expires_at<=?) ORDER BY e.ack_retry_at,e.rowid LIMIT 100`, scope.key, scope.provider, scope.provider, time(), time());
        // Rotate previously deferred conversations behind never-attempted work
        // and earlier retries. At a five-minute tick, repeatedly picking the
        // first row alone could otherwise starve every later conversation.
        if (!candidates.length) return null;
        if(scope.provider!=='trelio'&&candidates[0].ack_started===1){
          // Discovery's 100-row window may interleave another old attempt. Do
          // not split the selected ORIGINAL attempt and positively complete a
          // subset of its conversations. Unknown legacy groups above the wire
          // bound remain fenced instead of silently truncating membership.
          candidates=all(`SELECT e.*,t.state AS task_state FROM assistant_inbox_events e
            LEFT JOIN assistant_inbox_tasks t ON t.source_key=e.source_key AND t.task_id=e.task_id
            WHERE e.source_key=? AND e.acked=0 AND e.ack_started=1 AND e.ack_attempt_token IS ? ORDER BY e.rowid LIMIT 101`,scope.key,candidates[0].ack_attempt_token);
          if(candidates.length>100)fail('ASSISTANT_INBOX_STALE_ACK');
          if(candidates.some(row=>!(row.ack_model_read_intake_id!==null||row.processed===1&&['accepted','done'].includes(row.task_state))
            ||row.ack_retry_at>time()||row.ack_token!==null&&row.ack_expires_at>time()))return null;
        }
        // Never mix a fresh provider attempt with recovery from an old one.
        // An expired ACK lease is NOT evidence that a mutation did not happen.
        // A never-started OLD generation is also read-back only: resume does
        // not adopt that historical route for a new provider write. Its claim
        // mode is persisted separately from ack_started, which must continue
        // to describe only an actual prior invocation boundary.
        const modelRead=row=>row.ack_started===1?row.ack_model_read_intake_id:row.model_read_intake_id;
        const originalRevision=row=>modelRead(row)?get('SELECT source_revision FROM assistant_owner_intakes WHERE id=?',modelRead(row))?.source_revision:row.route_source_revision;
        const readBack=row=>row.ack_started===1||(current.configuration_revision!==null
          &&originalRevision(row)!==current.configuration_revision);
        const reconcileOnly=scope.provider!=='trelio'&&readBack(candidates[0]);
        // ONE new range write belongs to ONE exact conversation. Old uncertain
        // attempts retain their original membership, even if an older host
        // mixed conversations; that entire group is read-back only. Never let
        // one chat's positive result complete another chat's write token.
        const events=candidates.filter(row=>scope.provider==='trelio'||readBack(row)===reconcileOnly
          &&row.ack_started===candidates[0].ack_started
          && Boolean(modelRead(row))===Boolean(modelRead(candidates[0]))
          && (candidates[0].ack_started===1?row.ack_attempt_token===candidates[0].ack_attempt_token
            :scope.provider==='email'?row.event_key===candidates[0].event_key:row.conversation_key===candidates[0].conversation_key))
          .map(({event_key,event_id,event_revision,task_id})=>({event_key,event_id,event_revision,task_id}));
        const token = randomUUID();
        for (const event of events) run(`UPDATE assistant_inbox_events SET ack_token=?,ack_expires_at=?,ack_verify_only=?,
          ack_model_read_intake_id=CASE WHEN ack_started=1 THEN ack_model_read_intake_id ELSE model_read_intake_id END WHERE event_key=?`, token, time() + LEASE_MS, Number(reconcileOnly), event.event_key);
        return { token, events, ...(scope.provider==='trelio'?{}:{reconcileOnly}) };
      });
    },
    /** Private adapter lookup, not a model/tool read or write grant. Reuse the
     * original native-read delivery and its committed backend receipt; a local
     * processed bit alone supplies neither provenance nor external authority.
     * No body or second receipt journal is introduced. Native admission checks
     * current task/assignment/route/material again before provider invocation. */
    externalAcknowledgementReferences(scopeInput,{token,sourceRevision,verifyOnly=false}) {
      const scope=scopeOf(scopeInput);uuid(token);integer(sourceRevision,0,2_147_483_647);
      if(!['telegram','email','max'].includes(scope.provider)||typeof verifyOnly!=='boolean')inputError();
      if(activeSource(scope).configuration_revision!==sourceRevision)fail('ASSISTANT_INBOX_CONFLICT');
      const rows=all(`SELECT e.*,de.event_ordinal,de.route_id AS original_route_id,
        de.route_source_revision AS original_source_revision,d.state AS delivery_state,d.external_receipt
        FROM assistant_inbox_events e LEFT JOIN assistant_inbox_delivery_events de
          ON de.event_key=e.event_key AND de.delivery_id=e.read_delivery_id
        LEFT JOIN assistant_inbox_deliveries d ON d.delivery_id=de.delivery_id
        WHERE e.source_key=? AND e.ack_token=? AND e.acked=0 ORDER BY e.rowid`,scope.key,token);
      const expected=get('SELECT count(*) AS total FROM assistant_inbox_events WHERE source_key=? AND ack_token=? AND acked=0',scope.key,token).total;
      if(!rows.length||rows.length!==expected||rows.length>100||rows.some(row=>row.ack_model_read_intake_id===null&&!row.delivery_state))fail('ASSISTANT_INBOX_STALE_ACK');
      return rows.map(row=>{
        if(row.ack_model_read_intake_id!==null){
          const intake=get('SELECT source_key,source_revision FROM assistant_owner_intakes WHERE id=?',row.ack_model_read_intake_id);
          const original=get('SELECT original_event_id FROM assistant_source_intake_events WHERE intake_id=? AND event_key=?',row.ack_model_read_intake_id,row.event_key);
          if(!intake||!original||intake.source_key!==scope.key||row.ack_expires_at<=time()
            ||!assistantConversationKeyMatches(scope.provider,row.conversation_key)
            ||scope.provider==='email'&&!/^[0-9a-f]{64}$/u.test(row.read_original_sha256??'')
            ||row.ack_verify_only!==Number(verifyOnly)||!verifyOnly&&(intake.source_revision!==sourceRevision||row.automatic_ack!==1)
            ||verifyOnly&&intake.source_revision>sourceRevision)fail('ASSISTANT_INBOX_SOURCE_READ_REQUIRED');
          return {eventKey:row.event_key,id:row.event_id,revision:row.event_revision,conversationKey:row.conversation_key,
            intakeId:row.ack_model_read_intake_id,originalEventId:original.original_event_id,
            ...(scope.provider==='email'?{originalSha256:row.read_original_sha256}:{})};
        }
        const parts=typeof row.external_receipt==='string'?row.external_receipt.split(':'):[];
        if(row.processed!==1||row.ack_expires_at<=time()||row.delivery_state!=='complete'
          ||!assistantConversationKeyMatches(scope.provider,row.conversation_key)
          ||scope.provider==='email'&&!/^[0-9a-f]{64}$/u.test(row.read_original_sha256??'')
          ||row.route_source_revision!==row.original_source_revision
          // The durable lease mode, not a caller boolean, selects historical
          // read-back. Resume never adopts an old route for a new write or
          // changes the original committed receipt slots.
          ||row.ack_verify_only!==Number(verifyOnly)
          ||(!verifyOnly&&(row.original_source_revision!==sourceRevision||row.automatic_ack!==1))
          ||(verifyOnly&&(!Number.isSafeInteger(row.original_source_revision)
            ||row.original_source_revision<0||row.original_source_revision>sourceRevision))
          ||row.route_id!==row.original_route_id||parts.length!==5||parts[0]!=='assistant'||parts[2]!=='codex'
          ||!UUID.test(parts[1])||!UUID.test(parts[3])||!UUID.test(parts[4]))fail('ASSISTANT_INBOX_SOURCE_READ_REQUIRED');
        return {eventKey:row.event_key,id:row.event_id,revision:row.event_revision,conversationKey:row.conversation_key,
          routeId:row.route_id,eventOrdinal:row.event_ordinal,receiptId:parts[1],taskId:row.task_id,
          ...(scope.provider==='email'?{originalSha256:row.read_original_sha256}:{})};
      });
    },
    /** Host-only fence immediately BEFORE the one native provider invocation.
     * Fresh domain ACL and the exact native read witness (or retained material
     * receipt) are still required by that adapter. This SQLite bit is never sending authority. */
    startExternalAcknowledgements(scopeInput,token) {
      const scope=scopeOf(scopeInput);uuid(token);
      if(scope.provider==='trelio')inputError();
      return transaction(()=>{
        activeSource(scope);
        const rows=all('SELECT automatic_ack,ack_started,ack_verify_only,processed,ack_model_read_intake_id,ack_expires_at FROM assistant_inbox_events WHERE source_key=? AND ack_token=? AND acked=0',scope.key,token);
        if(!rows.length || rows.some(row=>row.automatic_ack!==1||row.ack_started!==0 || row.ack_verify_only!==0 || row.processed!==1&&row.ack_model_read_intake_id===null || row.ack_expires_at<=time()))fail('ASSISTANT_INBOX_STALE_ACK');
        run('UPDATE assistant_inbox_events SET ack_started=1,ack_attempt_token=? WHERE source_key=? AND ack_token=? AND acked=0',token,scope.key,token);
      });
    },
    /** Bounded recovery backoff without erasing an uncertain provider attempt.
     * notAttempted is accepted ONLY from a complete, validated signed native
     * provider result proving no write; never from model text, a timeout, an
     * absent response or verify-only acknowledged=false. It is not a replay. */
    deferExternalAcknowledgements(scopeInput,{token,retryAfterMs,notAttempted=false}) {
      const scope=scopeOf(scopeInput);uuid(token);integer(retryAfterMs,30_000,3_600_000);
      if(scope.provider==='trelio'||typeof notAttempted!=='boolean')inputError();
      return transaction(()=>{
        activeSource(scope);
        const rows=all('SELECT ack_expires_at,ack_started,ack_attempt_token FROM assistant_inbox_events WHERE source_key=? AND ack_token=? AND acked=0',scope.key,token);
        if(!rows.length||rows.some(row=>row.ack_expires_at<=time()
          || notAttempted && (row.ack_started!==1 || row.ack_attempt_token!==token)))fail('ASSISTANT_INBOX_STALE_ACK');
        // Recovery invalidates the old lease immediately. A separate structural
        // retry time must NOT extend its original expiry or admit a late reply.
        run('UPDATE assistant_inbox_events SET ack_token=NULL,ack_expires_at=NULL,ack_retry_at=?,ack_started=CASE WHEN ? THEN 0 ELSE ack_started END,ack_attempt_token=CASE WHEN ? THEN NULL ELSE ack_attempt_token END WHERE source_key=? AND ack_token=? AND acked=0',
          time()+retryAfterMs,Number(notAttempted),Number(notAttempted),scope.key,token);
      });
    },
    completeAcknowledgements(scopeInput, token) {
      const scope = scopeOf(scopeInput); uuid(token);
      return transaction(() => {
        const current = activeSource(scope);
        // A token issued by an older worker before this source guard is not
        // upgraded into read evidence. Reject the entire batch, including mixed
        // processed/unprocessed rows, without clearing its ambiguous outcome.
        // A current durable read-only lease may confirm a never-started old
        // slot without inventing a provider-write attempt in ack_started.
        if (scope.provider !== 'trelio' && get('SELECT count(*) AS total FROM assistant_inbox_events WHERE source_key=? AND ack_token=? AND acked=0 AND ((processed=0 AND ack_model_read_intake_id IS NULL) OR (ack_started=0 AND ack_verify_only=0))', scope.key, token).total) fail('ASSISTANT_INBOX_STALE_ACK');
        const pending = get('SELECT count(*) AS total,sum(CASE WHEN ack_expires_at>? THEN 0 ELSE 1 END) AS expired FROM assistant_inbox_events WHERE source_key=? AND ack_token=? AND acked=0', time(), scope.key, token);
        if (!pending.total||pending.expired>0) fail('ASSISTANT_INBOX_STALE_ACK');
        run('UPDATE assistant_inbox_events SET acked=1,ack_token=NULL,ack_expires_at=NULL WHERE source_key=? AND ack_token=?', scope.key, token);
        // The trusted adapter calls this only after positive native read-back
        // for EVERY conversation in this exact attempt. A source change has
        // already invalidated its lease; no old worker can stamp a new revision.
        if(scope.provider!=='trelio'&&current.configuration_revision!==null)
          run('UPDATE assistant_inbox_sources SET ack_verified_revision=? WHERE source_key=?',current.configuration_revision,scope.key);
      });
    },
    status(scopeInput) {
      const scope = scopeOf(scopeInput), row = source(scope);
      return { state: row.state, revision: row.revision, cursorRevision: row.cursor_revision, nextPollAt: row.next_poll_at,
        pending: get('SELECT count(*) AS total FROM assistant_inbox_events WHERE source_key=? AND processed=0', scope.key).total,
        uncertain: all(`SELECT delivery_id FROM assistant_inbox_deliveries d WHERE source_key=? AND state='uncertain'
          AND ${ASSISTANT_DELIVERY_WITHOUT_COMPLETED_SUCCESSOR}`,scope.key).map(row => row.delivery_id) };
    },
  };
}
const scopeInputWithoutKey = ({ key: _key, ...scope }) => scope;
