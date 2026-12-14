import { validateAssistantHostSnapshot, validateAssistantHostState, validateAssistantCodexUsage } from './trelio-assistant-codex.mjs';
/** Fixed assistant-device transport. No human OAuth/cookie or arbitrary HTTP. */
import path from 'node:path';
import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { setTimeout as waitForTimer } from 'node:timers/promises';
import { getHostRuntimeVersion } from './trelio-component-versions.mjs';
import { validateAssistantRetiredReconcile, sameAssistantReconcile, validateAssistantScheduledLink, sameAssistantScheduledLink, matchesAssistantPassProfile, validateAssistantRetiredPass, validateAssistantActivePass, validateAssistantActivationAuthorization } from './trelio-assistant-hook.mjs';
import { buildRuntimeSessionProof, withRuntimeStateLock } from './trelio-runtime-session.mjs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ASSISTANT_CADENCES, assistantPassContinuation } from './trelio-assistant-scheduler.mjs';
import { assistantExecutionConfiguration } from './trelio-assistant-codex.mjs';
import { PROCESS_DIAGNOSTIC_CODES, ProcessDiagnosticError, skillRuntimeExitError, skillSetupExitError } from './trelio-process-diagnostics.mjs';
import { assistantSourceProcessingReferences, assistantConversationKeyMatches, assistantReadOnlyRecoveryMetadata,
  validateAssistantWorkspaceCheckpoint, validateAssistantIntermediateDraft, validateAssistantRetainedFinishLocators, validateAssistantTechnicalPrelude,
  validateAssistantLocalDraftBasis, validateAssistantLocalDraft, validateAssistantRecoveredOutcomeEvidence,
  validateAssistantRecoveredOutcomePlan, validateAssistantRecoveredOutcomeSchedule,
  validateAssistantTaskWriterRetirement, validateAssistantRetiredOutcomeEvidence, validateAssistantRetiredOwnerReview,
  validateAssistantScheduledReview, validateAssistantEmptyReconciliation,
  assistantRetiredOutcomeCompletion, ASSISTANT_TASK_MCP_READ_TOOLS } from './trelio-assistant-inbox.mjs';
import { splitAccountArguments } from './trelio-skill-accounts.mjs';
import { BROWSER_PROFILE_LIMIT_ERROR, BROWSER_PROFILE_LIMIT_MESSAGE } from './trelio-browser-session.mjs';
import { canonicalJson } from './trelio-company-encryption.mjs';
import { bridgeHttpDiagnosticCode, isBridgeHttpFailureBucket } from './trelio-bridge-http-diagnostics.mjs';

// The existing assistant native MCP wire ceiling also bounds final hydrated
// intake delivery. Skill/task-specific paging budgets remain independent.
const ASSISTANT_MCP_RESULT_MAX_BYTES=512*1024;

const localFailureCodes=Object.freeze({workspace_arguments:'ASSISTANT_MCP_LOCAL_WORKSPACE_ARGUMENTS_FAILED',
  source_unsubscribe:'ASSISTANT_MCP_LOCAL_SOURCE_UNSUBSCRIBE_FAILED',source_read:'ASSISTANT_MCP_LOCAL_SOURCE_READ_FAILED',source_reply:'ASSISTANT_MCP_LOCAL_SOURCE_REPLY_FAILED',
  company_read:'ASSISTANT_MCP_LOCAL_COMPANY_READ_FAILED',task_read:'ASSISTANT_MCP_LOCAL_TASK_READ_FAILED',
  skill_read:'ASSISTANT_MCP_LOCAL_SKILL_READ_FAILED',company_file:'ASSISTANT_MCP_LOCAL_COMPANY_FILE_FAILED',
  attachment_read:'ASSISTANT_MCP_LOCAL_ATTACHMENT_READ_FAILED',browser:'ASSISTANT_MCP_LOCAL_BROWSER_FAILED',
  workspace_files:'ASSISTANT_MCP_LOCAL_WORKSPACE_FILES_FAILED'});
const localHttpFailurePrefix = stage => `ASSISTANT_MCP_LOCAL_${stage.toUpperCase()}_`;
const scopedHttpFailurePrefixes = ['ASSISTANT_COMPANY_CONTEXT_', ...Object.keys(localFailureCodes).map(localHttpFailurePrefix)];

// Keep the private pipe's accepted stages in sync with the local dispatcher.
// A numeric status is admissible only inside an existing host diagnostic
// bucket. This is reporting evidence and does not authorize setup or replay.
export const isAssistantScopedHttpFailureCode = code => scopedHttpFailurePrefixes.some(prefix =>
  code.startsWith(prefix) && isBridgeHttpFailureBucket(code.slice(prefix.length)));

export class AssistantTransportError extends Error {
  constructor(code, status = null) { super(code); this.code = code; this.status = status; }
}
// Only this local snapshot guard may offer a canonical-task correction. A
// server/provider error bearing the same public code is not that evidence.
class AssistantMaterialTargetRefusal extends AssistantTransportError {
  constructor(){super('ASSISTANT_WORKSPACE_MATERIAL_TARGET_REQUIRED');}
}
export const isAssistantMaterialTargetRefusal=error=>error instanceof AssistantMaterialTargetRefusal;
// Only this pure parser can certify malformed browser-plan input. Key/ACL,
// native grant and uncertain fill failures are never reclassified by code text.
class AssistantBrowserPlanInputError extends AssistantTransportError {
  constructor(){super('ASSISTANT_MCP_INPUT_INVALID');}
}
export const isAssistantBrowserPlanInputError=error=>error instanceof AssistantBrowserPlanInputError;

/** Shared value-free normalization, before private profile/key/HTTP access.
 * The encrypted signer calls the SAME parser again; no second argument grammar
 * or model-owned normalized/signature form is introduced. Full URLs stay local. */
export const normalizeAssistantPrivateBrowserArguments=async args=>{
  const {normalizeSecretBrowserGrantTarget,normalizeSecretBrowserFieldSelector}=await import('./trelio-secret-browser.mjs');
  const {normalizeAssistantManagedVisualObservation}=await import('./trelio-visual-session.mjs');
  const invalid=()=>{throw new AssistantBrowserPlanInputError();};
  try{
    if(!object(args)||args.schemaVersion!==1
      ||Object.keys(args).some(key=>!['schemaVersion','operation','parameters','runIdentity','taskPass','runtimeSessionProof'].includes(key))
      ||args.operation==='secret_browser_prepare'&&Object.hasOwn(args,'runIdentity'))throw new AssistantBrowserPlanInputError();
    const parameters=args.parameters;
    if(!object(parameters)||Object.hasOwn(parameters,'encryptedPlan'))invalid();
    let selected,first,observation;
    if(args.operation==='secret_browser_prepare'){
      if(Object.keys(parameters).sort().join(',')!=='runId,secretId,steps'||!UUID.test(parameters.runId??'')||!UUID.test(parameters.secretId??'')
        ||!Array.isArray(parameters.steps)||parameters.steps.length<1||parameters.steps.length>10)invalid();
      const seen=new Set();
      const steps=parameters.steps.map((step,index)=>{
        if(!object(step)||Object.keys(step).some(key=>!['targetUrl','observation','frames','fields','activationSelector','submitSelector'].includes(key))
          ||!Array.isArray(step.fields)||!step.fields.length||step.fields.length>50
          ||index<parameters.steps.length-1&&step.submitSelector===undefined)invalid();
        let target={};
        if(Object.hasOwn(step,'observation')){
          if(parameters.steps.length!==1||['targetUrl','frames','activationSelector'].some(key=>Object.hasOwn(step,key)))invalid();
          observation=normalizeAssistantManagedVisualObservation(step.observation);
        }else{
          const {targetUrl,...binding}=normalizeSecretBrowserGrantTarget(step.targetUrl);
          first??=targetUrl;
          target=binding;
        }
        const fields=step.fields.map(field=>{
          if(!object(field)||!['accessibleName,fieldKey','fieldKey,selector'].includes(Object.keys(field).sort().join(','))
            ||!/^[a-z][a-z0-9_]{0,63}$/u.test(field.fieldKey??'')||seen.has(field.fieldKey))invalid();
          seen.add(field.fieldKey);
          if(field.accessibleName!==undefined){
            if(typeof field.accessibleName!=='string'||!field.accessibleName.trim()||field.accessibleName.length>120||/[\0-\x1f\x7f]/u.test(field.accessibleName))invalid();
            return {fieldKey:field.fieldKey,accessibleName:field.accessibleName.trim().normalize('NFC')};
          }
          return {fieldKey:field.fieldKey,selector:normalizeSecretBrowserFieldSelector(field.selector)};
        });
        if(step.frames!==undefined&&(!Array.isArray(step.frames)||!step.frames.length||step.frames.length>4))invalid();
        const frames=step.frames?.map(frame=>{
          if(!object(frame)||Object.keys(frame).join(',')!=='targetUrl')invalid();
          const {targetUrl:_,...binding}=normalizeSecretBrowserGrantTarget(frame.targetUrl);
          if(binding.targetOrigin!==target.targetOrigin)invalid();return binding;
        });
        return {...target,fields,...(frames?{frames}:{}),...(step.activationSelector!==undefined?{activationSelector:normalizeSecretBrowserFieldSelector(step.activationSelector)}:{}),
          ...(step.submitSelector!==undefined?{submitSelector:normalizeSecretBrowserFieldSelector(step.submitSelector)}:{})};
      });
      selected={schemaVersion:1,operation:args.operation,parameters:{secretId:parameters.secretId,runId:parameters.runId,steps}};
    }else if(args.operation==='secret_browser_fill'){
      const keys=Object.keys(parameters).sort().join(',');
      if(!['grantId,targetUrl','grantId,observation'].includes(keys)||!UUID.test(parameters.grantId??'')
        ||!object(args.runIdentity)||Object.keys(args.runIdentity).sort().join(',')!=='runId,workspaceId'
        ||Object.values(args.runIdentity).some(value=>!UUID.test(value??'')))invalid();
      let target={};
      if(keys==='grantId,observation')observation=normalizeAssistantManagedVisualObservation(parameters.observation);
      else{
        const {targetUrl,...binding}=normalizeSecretBrowserGrantTarget(parameters.targetUrl);
        first=targetUrl;
        target=binding;
      }
      selected={schemaVersion:1,operation:args.operation,runIdentity:structuredClone(args.runIdentity),parameters:{grantId:parameters.grantId,...target}};
    }else invalid();
    return {selected,first,observation};
  }catch{throw new AssistantBrowserPlanInputError();}
};

// ONE closed projection for immediate exact reads and the background search
// worker. These are existing common-reader refusals, not provider-selected
// codes or a new recovery capability. Keeping the projector here prevents an
// outdated accepted file from becoming a generic company-read failure merely
// because it did not pass through the long-running search request boundary.
const companyContextReadRefusals=new Set([
  'LOCAL_CONTEXT_ACCESS_DENIED','MCP_PROJECT_METADATA_ACCESS_REQUIRED',
  'LOCAL_CONTEXT_BROWSER_PROJECTION_INVALID','LOCAL_CONTEXT_BROWSER_PROJECTION_MISSING',
  'LOCAL_CONTEXT_CACHE_INVALID','LOCAL_CONTEXT_COMPANY_MISMATCH','LOCAL_CONTEXT_GENERATION_CHANGED',
  'LOCAL_CONTEXT_INVALID_HYDRATION','LOCAL_CONTEXT_INVALID_MANIFEST','LOCAL_CONTEXT_MIRROR_INVALID',
  'LOCAL_CONTEXT_RESULT_NOT_FOUND','LOCAL_CONTEXT_RESULT_TOO_LARGE','LOCAL_CONTEXT_STALE_INSTRUCTION_PAGE',
  'LOCAL_CONTEXT_SYNC_BUSY','LOCAL_CONTEXT_TASK_NOT_FOUND','LOCAL_CONTEXT_TOO_LARGE',
  'LOCAL_CONTEXT_WORKSPACE_FILE_NOT_FOUND','LOCAL_CONTEXT_WORKSPACE_OUTDATED','WORKSPACE_OUTDATED',
  'WORKSPACE_BROWSER_PROJECTION_UNAVAILABLE','WORKSPACE_FILE_INVALID_LOCATOR','WORKSPACE_FILE_MANIFEST_INVALID',
  'WORKSPACE_FILE_ENCRYPTION_BINDING_INVALID','WORKSPACE_FILE_SIZE_MISMATCH','WORKSPACE_FILE_TOO_LARGE',
  'WORKSPACE_FILE_GIT_READ_FAILED',
]);
export const assistantCompanyContextReadRefusalCode=error=>{
  // The older accepted-Git reader throws one literal constant as its complete
  // message. Preserve that exact compatibility only: no substring parsing,
  // path/prose copying, status-shaped errors or native authentication grant.
  const code=error?.code??error?.message;
  return companyContextReadRefusals.has(code)?'ASSISTANT_COMPANY_CONTEXT_'+code:null;
};
/** Public setup remains available for two closed failures: an observed local
 * slot mismatch, or confirmed 401/403 from the fixed native device transport.
 * They are separately diagnosed, never an empty/healthy privileged catalogue.
 * Malformed private bytes, ACL/DPAPI and network failures remain hard. No identity,
 * path or credential is copied into the signed worker's error envelope. */
export const assistantSetupRecovery = error => {
  if(error?.code==='ASSISTANT_DEVICE_REQUIRED'&&error.status==null&&error.setupRecovery==='local_device_credential_mismatch')
    return 'local_device_credential_mismatch';
  const native=error?.code==='ASSISTANT_DEVICE_REQUIRED'&&error.status===401
    ||error?.code==='ASSISTANT_ACCESS_DENIED'&&error.status===403;
  if(error?.setupRecovery==='assistant_mcp_catalog_rejected'
    &&(error.code==='REMOTE_MCP_AUTH_REJECTED'&&error.status===401
      ||error.code==='REMOTE_MCP_INSUFFICIENT_SCOPE'&&error.status===403))return 'assistant_mcp_catalog_rejected';
  return native&&(error instanceof AssistantTransportError||error.setupRecovery==='device_authorization_required')
    ?'device_authorization_required':null;
};
const fail = (code, status) => { throw new AssistantTransportError(code, status); };
/** Cold company sync shares the server's finite pass-read bucket with its
 * foreground polls/hooks. Reserve dispatch times, never admission results:
 * every waiter still reads the native lease/ACL AFTER waiting. Four file
 * readers share this invocation-local pacer; no response, key, scope or grant
 * is cached, no failed request is retried, and cancellation keeps the original
 * signal/deadline. The nominal 750/min reservation rate leaves headroom in the
 * 1200/min server bucket. Timer delays may coalesce the four pending readers;
 * an idle pool cannot accumulate additional saved permits.
 * Injectable time/wait are host test dependencies, never request fields. */
export const createAssistantCompanyReadPacer = ({monotonic=()=>performance.now(),
  wait=(ms,signal)=>waitForTimer(ms,undefined,{signal})}={}) => {
  let next=0;
  return async signal=>{
    signal?.throwIfAborted();
    const current=monotonic(),at=Math.max(current,next);next=at+80;
    if(at>current)await wait(at-current,signal);
    signal?.throwIfAborted();
  };
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const HEAD = /^[0-9a-f]{40,64}$/u;
const SHA256 = /^[0-9a-f]{64}$/u;
/** Structural coordinates of an existing native consent, never the package,
 * preview prose, a caller-selected device or a human bridge token. The native
 * common builder independently selects every coordinate before its write. */
export const normalizeAssistantSkillConsentFields=value=>{
  const keys=['skillId','projectId','releaseId','publicationId','runtimeArtifactId','packageSha256','instructionsSha256'];
  if(!object(value)||Object.keys(value).sort().join(',')!==keys.sort().join(',')
    ||typeof value.skillId!=='string'||!value.skillId.trim()||value.skillId.length>120||value.skillId!==value.skillId.trim()
    ||value.projectId!==null&&!UUID.test(value.projectId??'')
    ||['releaseId','publicationId','runtimeArtifactId'].some(key=>!UUID.test(value[key]??''))
    ||['packageSha256','instructionsSha256'].some(key=>!SHA256.test(value[key]??'')))fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  return structuredClone(value);
};
export const normalizeAssistantSkillConsentParameters=value=>{
  if(!object(value))fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  const {clientRequestId,ownerDecisionId,expectedTaskUpdatedAt,...fields}=value;
  normalizeAssistantSkillConsentFields(fields);
  if(!UUID.test(clientRequestId??'')||!UUID.test(ownerDecisionId??'')
    ||typeof expectedTaskUpdatedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u.test(expectedTaskUpdatedAt)
    ||!Number.isFinite(Date.parse(expectedTaskUpdatedAt)))fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  return structuredClone(value);
};
/** Native-only setup admission, never model argv or catalogue metadata.
 * Encrypted private declarations remain opaque markers in the native receipt;
 * the host reselects their commandId from that exact signed package locally. */
const assistantSkillSetupMarker=value=>object(value)&&Object.keys(value).join(',')==='$trelioE2ee'
  &&object(value.$trelioE2ee)&&Object.keys(value.$trelioE2ee).sort().join(',')==='field,id,v'
  &&value.$trelioE2ee.v===1&&UUID.test(value.$trelioE2ee.id??'')&&value.$trelioE2ee.field==='skill_setup_command_json';
export const normalizeAssistantSkillAccountSetupPlan=value=>{
  const keys=['schemaVersion','requestId','accountId','companyId','projectId','memberId','connectionId','connectionConfigSha256','skillId','releaseId','artifactId','packageSha256','commandId','purpose','maximumDurationMs'];
  if(!object(value)||Object.keys(value).sort().join(',')!==[...keys,...(Object.hasOwn(value,'arguments')?['arguments']:['inspectedCommand'])].sort().join(',')
    ||value.schemaVersion!==1||value.purpose!=='authenticate_existing'
    ||['requestId','accountId','companyId','memberId','releaseId','artifactId'].some(key=>!UUID.test(value[key]??''))
    ||value.projectId!==null&&!UUID.test(value.projectId??'')||value.connectionId!==null&&!UUID.test(value.connectionId??'')
    ||value.connectionConfigSha256!==null&&!SHA256.test(value.connectionConfigSha256??'')
    ||(value.connectionId===null)!==(value.connectionConfigSha256===null)
    ||typeof value.skillId!=='string'||!value.skillId.trim()||value.skillId!==value.skillId.trim()||value.skillId.length>120
    ||!SHA256.test(value.packageSha256??'')||!/^[a-z][a-z0-9-]{0,47}$/u.test(value.commandId??'')
    ||!Number.isSafeInteger(value.maximumDurationMs)||value.maximumDurationMs<60000||value.maximumDurationMs>600000
    ||Object.hasOwn(value,'arguments')&&(!Array.isArray(value.arguments)||!value.arguments.length||value.arguments.length>8
      ||value.arguments.some(argument=>typeof argument!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/u.test(argument)))
    ||!Object.hasOwn(value,'arguments')&&!assistantSkillSetupMarker(value.inspectedCommand))
    fail('ASSISTANT_SKILL_SETUP_REQUIRED');
  return structuredClone(value);
};
export const normalizeAssistantSkillAccountSetupFields=value=>{
  if(!object(value)||Object.keys(value).sort().join(',')!=='accountId,commandId,projectId,releaseId,skillId'
    ||typeof value.skillId!=='string'||!value.skillId.trim()||value.skillId!==value.skillId.trim()||value.skillId.length>120
    ||!UUID.test(value.accountId??'')||!UUID.test(value.releaseId??'')||value.projectId!==null&&!UUID.test(value.projectId??'')
    ||!/^[a-z][a-z0-9-]{0,47}$/u.test(value.commandId??''))fail('ASSISTANT_SKILL_SETUP_REQUIRED');
  return structuredClone(value);
};
export const normalizeAssistantSkillAccountSetupParameters=value=>{
  if(!object(value))fail('ASSISTANT_SKILL_SETUP_REQUIRED');
  const {clientRequestId,ownerDecisionId,expectedTaskUpdatedAt,inspectedCommand,...fields}=value;
  normalizeAssistantSkillAccountSetupFields(fields);
  if(inspectedCommand!==undefined&&!assistantSkillSetupMarker(inspectedCommand))fail('ASSISTANT_SKILL_SETUP_REQUIRED');
  if(!UUID.test(clientRequestId??'')||!UUID.test(ownerDecisionId??'')||typeof expectedTaskUpdatedAt!=='string'
    ||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u.test(expectedTaskUpdatedAt)
    ||!Number.isFinite(Date.parse(expectedTaskUpdatedAt)))fail('ASSISTANT_SKILL_SETUP_REQUIRED');
  return structuredClone(value);
};
/** A closed structural exception, never a generic encrypted mutation bypass.
 * The live native schema/proof still owns the operation. This small presend
 * predicate merely proves there is no company prose to protect or leak: a
 * restore reason or an unknown root field cannot ride along with retraction. */
export const isAssistantStructuralResultRetraction = (name,args) => name === 'repair_assistant_workspace_result'
  &&object(args)&&args.operation==='retract'&&args.agentRecognizedOwnError===true
  &&['workspaceId','runId'].every(key=>typeof args[key]==='string'&&UUID.test(args[key]))
  &&typeof args.expectedHead==='string'&&HEAD.test(args.expectedHead)
  &&['wrong_scope','unauthorized_write','incorrect_result'].includes(args.errorKind)
  &&(args.correctionRunId===undefined||typeof args.correctionRunId==='string'&&UUID.test(args.correctionRunId))
  &&Object.keys(args).every(key=>['operation','workspaceId','runId','expectedHead','errorKind','agentRecognizedOwnError',
    'correctionRunId','taskPass','runtimeSessionProof'].includes(key));
const id = value => { if (typeof value !== 'string' || !UUID.test(value)) fail('ASSISTANT_TRANSPORT_INVALID_INPUT'); return value.toLowerCase(); };
/** One catalogue for source polling and task execution on this managed device.
 * Company/member bindings remain inside the common catalogue. Neither profile
 * may read/import the interactive human's catalogue merely because both run as
 * the same OS user. The caller rechecks its live identity before resolving it. */
export const assistantSkillCatalogueDirectory = (configDirectory, identity) => {
  if (!path.isAbsolute(configDirectory ?? '')) fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
  return path.join(configDirectory,'digital-assistants','runtime',id(identity.assistantId),id(identity.deviceId),'accounts');
};
/** Compact identity-bound task roots avoid concatenating five UUIDs into a
 * Windows cwd. The same digest isolates origin/assistant/device/company/task;
 * it is a locator only, never permission or a substitute for private ACLs. */
export const assistantTaskStorageDirectory = (configDirectory, scope) => {
  if (!path.isAbsolute(configDirectory ?? '')) fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
  const origin = originOf(scope.origin);
  const identity = ['trelio-assistant-task-v1', origin, ...['assistantId','deviceId','companyId','taskId'].map(key=>id(scope[key]))];
  return path.join(configDirectory,'digital-assistants','tasks',createHash('sha256').update(JSON.stringify(identity)).digest('hex'));
};
const object = value => value && Object.getPrototypeOf(value) === Object.prototype;
// Bound the actual private pipe envelope before native admission/attempt.
// JSON escaping can exceed the plain UTF-8 size; malformed UTF-16 must not be
// silently replaced by a later encoder after the one-attempt fence is saved.
const assistantOwnerReplyText=value=>typeof value==='string'&&value.trim().length>0
  &&value.length<=4096&&!value.includes('\0')&&value.isWellFormed()&&Buffer.byteLength(JSON.stringify({text:value}),'utf8')<=16384;
const revision = value => {
  if (!Number.isSafeInteger(value) || value < 0) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE'); return value;
};
const text = (value, limit = 2048) => {
  if (typeof value !== 'string' || !value.length || value.length > limit || /[\x00-\x20\x7f]/u.test(value)) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE'); return value;
};
const isoTimestamp = value => {
  text(value,64);
  if(!/^\d{4}-\d{2}-\d{2}T/u.test(value) || !Number.isFinite(Date.parse(value))) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return value;
};
const state = value => {
  if (!['accepted','waiting_owner','paused','done','revoked'].includes(value)) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE'); return value;
};
// Legacy native services keep the ordinary material contract. Only an explicit
// closed native value selects the restricted discussion prompt/timer display.
const reconcileField = value => {
  if(!Object.hasOwn(value,'retiredReconcile')){
    if(Object.hasOwn(value,'retiredScheduled'))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    return {};
  }
  if(Object.hasOwn(value,'retiredAnswer'))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  try{return {retiredReconcile:validateAssistantRetiredReconcile(value.retiredReconcile),
    ...(value.retiredScheduled===undefined?{}:{retiredScheduled:validateAssistantScheduledLink(value.retiredScheduled,value.retiredReconcile)}),
    ...(value.notificationId===undefined?{}:{notificationId:id(value.notificationId)})};}
  catch{fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');}
};
const workMode = value => {
  if (value === undefined) return {};
  if (!['task','discussion'].includes(value)) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return {workMode:value};
};
const binding = value => {
  if (!object(value)) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return { id: id(value.id), taskId: id(value.taskId), state: state(value.state), revision: revision(value.revision), ...workMode(value.workMode) };
};
const executionConfiguration = value => {
  if (!object(value)) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  if (value.id !== undefined) id(value.id);
  try { return assistantExecutionConfiguration({ modelId:value.modelId,effortLevel:value.effortLevel,revision:value.revision }); }
  catch { fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE'); }
};
const executionState = value => {
  // An older backend never authorizes fallback to local Codex defaults.
  if (value === undefined) return {state:'unconfigured',configuration:null,policyRevisionId:null};
  if (!object(value) || !['ready','unconfigured','policy_blocked'].includes(value.state)) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  if (value.state==='unconfigured' && value.configuration!==null) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return {state:value.state,configuration:value.state==='unconfigured'?null:executionConfiguration(value.configuration),
    policyRevisionId:value.policyRevisionId===null?null:id(value.policyRevisionId)};
};
// Native begin and subsequent exact pass reads return the same link. It
// identifies the NEW delivery during any ordinary guarded continuation.
const retiredAnswerLink=value=>{
  if(!object(value))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  if(!Object.hasOwn(value,'retiredAnswer'))return {};
  const link=value.retiredAnswer;
  if(value.workMode!=='task'||!object(link)||Object.keys(link).sort().join(',')!=='notificationId,writerRetirementReceiptId'
    ||typeof link.notificationId!=='string'||!UUID.test(link.notificationId)
    ||typeof link.writerRetirementReceiptId!=='string'||!UUID.test(link.writerRetirementReceiptId))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return {retiredAnswer:{notificationId:link.notificationId,writerRetirementReceiptId:link.writerRetirementReceiptId}};
};
const passExecution = value => value.state==='leased' ? executionConfiguration(value.execution)
  : value.execution == null ? null : executionConfiguration(value.execution);

/** Native auth bindings are routing metadata, not a grant to accept an owner
 * command. A signed provider must still prove the real sender/namespace, and a
 * later task intake must recheck live ownership and normal company/task ACL.
 * Never derive a binding from a username, display name or a forwarded author.
 * Keep this projection outside SQLite and the model-facing MCP catalogue. */
export const projectAssistantOwnerIdentities = (value, assistantId) => {
  assistantId = id(assistantId);
  const invalid = () => fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  if (!object(value) || value.schemaVersion !== 1 || value.assistantUserId !== assistantId
    || typeof value.bindingRevision !== 'string' || !/^[0-9a-f]{64}$/u.test(value.bindingRevision)
    || !Array.isArray(value.identities) || value.identities.length > 2) invalid();
  // Report malformed response identifiers as response failures, never as an
  // input mistake that could invite another enrollment or credential reset.
  const responseId = candidate => {
    if (typeof candidate !== 'string' || !UUID.test(candidate)) invalid();
    return candidate.toLowerCase();
  };
  const ownerUserId = responseId(value.ownerUserId);
  if (ownerUserId === assistantId) invalid();
  const providers = new Set(), bindings = new Set();
  const identities = value.identities.map(row => {
    if (!object(row) || !['telegram','max'].includes(row.provider) || providers.has(row.provider)
      || typeof row.externalUserId !== 'string' || row.externalUserId.length < 1
      || row.externalUserId.length > 256 || /[\x00-\x20\x7f]/u.test(row.externalUserId)) invalid();
    const bindingId = responseId(row.bindingId);
    if (bindings.has(bindingId)) invalid();
    providers.add(row.provider); bindings.add(bindingId);
    // Preserve the provider's exact opaque id. Numeric coercion/trim/case
    // normalization could merge distinct accounts or lose large integer bits.
    return Object.freeze({ bindingId, provider:row.provider, externalUserId:row.externalUserId });
  });
  // Do not retain the wire object, provider payloads or notification settings.
  // A confirmed empty list remains distinct from transport/ACL/unlink failures.
  return Object.freeze({ schemaVersion:1, assistantUserId:assistantId, ownerUserId,
    bindingRevision:value.bindingRevision, identities:Object.freeze(identities) });
};

/** Desired source configuration is not a provider grant or evidence of login.
 * Bind even an empty response to the exact device/company before it could be
 * used as an inventory. Never retain private labels, selectors or credentials
 * from an extended server response, and never interpret an error as absence. */
export const projectAssistantSourceAccounts = (value, { assistantId, deviceId, companyId }) => {
  const invalid = () => fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  const responseId = candidate => {
    if (typeof candidate !== 'string' || !UUID.test(candidate)) invalid();
    return candidate.toLowerCase();
  };
  if (!object(value) || value.schemaVersion !== 1
    || responseId(value.assistantUserId) !== assistantId || responseId(value.deviceId) !== deviceId
    || responseId(value.companyId) !== companyId || !Array.isArray(value.sources) || value.sources.length > 128) invalid();
  const seen = new Set();
  return Object.freeze(value.sources.map(row => {
    if (!object(row) || responseId(row.companyId) !== companyId || responseId(row.deviceId) !== deviceId
      || !['telegram-mtproto','email-imap-smtp','max-web'].includes(row.skillId)
      || !['available','active','paused','revoked'].includes(row.state) || row.executionVerified !== false
      || row.bindFromSourceId!=null&&!UUID.test(row.bindFromSourceId)
      || row.provisionLocalAccount !== undefined && typeof row.provisionLocalAccount !== 'boolean'
      || row.autoUnsubscribe !== undefined && typeof row.autoUnsubscribe !== 'boolean'
      || row.ownerTaskIntakeAllowed !== undefined && typeof row.ownerTaskIntakeAllowed !== 'boolean'
      || row.ownerTaskIntakeAllowed === true && !(row.skillId==='telegram-mtproto'||row.skillId==='max-web'&&(row.maxChatUrl==null||assistantMaxChatUrl(row.maxChatUrl)))
      || row.interactiveSetupAllowed !== undefined && typeof row.interactiveSetupAllowed !== 'boolean'
      || row.maxChatUrl != null && (row.skillId!=='max-web'||!assistantMaxChatUrl(row.maxChatUrl))
      || row.interactiveSetupAllowed === true && (row.provisionLocalAccount !== true || !['email-imap-smtp','telegram-mtproto','max-web'].includes(row.skillId))
      || !Number.isSafeInteger(row.revision) || row.revision < 0 || row.revision > 2_147_483_647) invalid();
    const sourceId = responseId(row.id);
    if (seen.has(sourceId)) invalid();
    seen.add(sourceId);
    return Object.freeze({ id:sourceId, companyId, deviceId, localAccountId:responseId(row.localAccountId),
      projectId:row.projectId === null ? null : responseId(row.projectId), skillId:row.skillId,
      state:row.state, revision:row.revision, ...(row.skillId==='email-imap-smtp'&&typeof row.autoUnsubscribe==='boolean'?{autoUnsubscribe:row.autoUnsubscribe}:{}), provisionLocalAccount:row.provisionLocalAccount === true,
      ...(row.interactiveSetupAllowed===true?{interactiveSetupAllowed:true}:{}),
      ...(row.ownerTaskIntakeAllowed===true?{ownerTaskIntakeAllowed:true}:{}),
      ...(row.maxChatUrl!=null?{maxChatUrl:row.maxChatUrl}:{}),...(row.bindFromSourceId!=null?{bindFromSourceId:row.bindFromSourceId}:{}),executionVerified:false });
  }));
};
export const validateAssistantPassOutcome = (value, expected) => {
  if(!object(value)) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  if(value.state==='pending') {
    if(value.schemaVersion!==1 || Object.keys(value).sort().join(',')!=='schemaVersion,state') fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    return {schemaVersion:1,state:'pending'};
  }
  const hasProcessing=Object.hasOwn(value,'processedSourceReferences');
  let processed;try{processed=assistantSourceProcessingReferences(hasProcessing?value.processedSourceReferences:[]);}
  catch{fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');}
  if(hasProcessing&&!processed.length)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  const keys=['schemaVersion','state','receiptId','continuation',...Object.keys(expected),...(hasProcessing?['processedSourceReferences']:[])].sort();
  if(value.schemaVersion!==1 || value.state!=='confirmed' || Object.keys(value).sort().join(',')!==keys.join(',')
    || Object.keys(expected).some(key=>value[key]!==expected[key])) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  let continuation;try{continuation=assistantPassContinuation(value.continuation);}catch{fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');}
  return {schemaVersion:1,state:'confirmed',receiptId:id(value.receiptId),...expected,continuation,
    ...(hasProcessing?{processedSourceReferences:processed}:{})};
};
// These latches describe diagnostic obligations only, never task authority.
// An unrelated plugin/network recovery must not forget login or hook review.
const healthState = value => {
  const codes=['not_checked','ready','plugin_update_required','plugin_restart_required','mcp_reconnect_required','runtime_update_failed','codex_auth_required','hook_review_required','dispatch_review_required','codex_capacity_wait','connection_lost'];
  if(!object(value) || !codes.includes(value.code) || !Array.isArray(value.latchedCodes) || value.latchedCodes.length>4
    || new Set(value.latchedCodes).size!==value.latchedCodes.length
    || value.latchedCodes.some(code=>!['codex_auth_required','hook_review_required','dispatch_review_required','codex_capacity_wait'].includes(code))) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return {revision:revision(value.revision),code:value.code,generation:revision(value.generation),latchedCodes:[...value.latchedCodes]};
};
const codexUsageState=value=>{
  if(!object(value)||Object.keys(value).sort().join(',')!=='blocked,checkedAt,revision,snapshot'||typeof value.blocked!=='boolean'
    ||value.checkedAt!==null&&(typeof value.checkedAt!=='string'||!Number.isFinite(Date.parse(value.checkedAt)))
    ||(value.snapshot===null)!==(value.checkedAt===null))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return {revision:revision(value.revision),snapshot:value.snapshot===null?null:validateAssistantCodexUsage(value.snapshot),checkedAt:value.checkedAt,blocked:value.blocked};
};

const sourceHealthCodes=Object.freeze(['ready','setup_required','authentication_required','scope_changed','history_gap','read_failed']);
const sourceAcknowledgementHealthCodes=Object.freeze(['ready','acknowledgement_uncertain','acknowledgement_blocked']);
const sourceHealthState=value=>{
  if(!object(value)||!['not_checked',...sourceHealthCodes,...sourceAcknowledgementHealthCodes].includes(value.code)
    || value.lastCheckedAt!==null && (typeof value.lastCheckedAt!=='string'||!Number.isFinite(Date.parse(value.lastCheckedAt)))
    || (value.code==='not_checked')!==(value.lastCheckedAt===null))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return Object.freeze({revision:revision(value.revision),sourceRevision:revision(value.sourceRevision),
    generation:revision(value.generation),code:value.code,lastCheckedAt:value.lastCheckedAt});
};
const originOf = origin => {
  let url; try { url = new URL(origin); } catch { fail('ASSISTANT_TRANSPORT_INVALID_INPUT'); }
  if (url.origin !== origin || url.protocol !== 'https:' || url.username || url.password) fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
  return origin;
};

/** Redirects cannot forward the device credential to a login page/other host.
 * Bounded JSON is projected immediately; backend prose, content and raw network
 * exceptions are never exposed. Fetch timeout covers response-body reading too.
 * No automatic retry is hidden here, especially for a one-use pairing exchange. */
export const createAssistantHttp = ({ origin, fetchImpl = globalThis.fetch, timeoutMs = 15_000 }) => {
  origin = originOf(origin);
  if (typeof fetchImpl !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
  const routes = new Map([
    ['pair', ['POST','/pairings']], ['exchange',['POST','/pairings/exchange']],
    ['hostHealthRead',['GET','/runtime/host-health']], ['hostHealthReport',['POST','/runtime/host-health']],
    ['usageRead',['GET','/runtime/codex-usage']], ['usageReport',['POST','/runtime/codex-usage']],
    ['healthRead',['GET','/runtime/health']], ['healthReport',['POST','/runtime/health']],
    ['heartbeat',['POST','/runtime/heartbeat']], ['companies',['GET','/runtime/companies']],
    ['ownerIdentities',['GET','/runtime/owner-identities']],
    ['sourceAccounts',['GET','/runtime/source-skills/accounts']],
    ['intakeUnsubscribeStart',['POST','/runtime/source-skills/intake/unsubscribe/start']],
    ['intakeAnsweredRecovery',['POST','/runtime/source-skills/intake/answered-recovery']],
    ['intakeUnsubscribeFinish',['POST','/runtime/source-skills/intake/unsubscribe/finish']],
    ['prepareLocalConnection',['POST','/runtime/source-skills/accounts/prepare']],
    ['sourceRoutes',['POST','/runtime/source-skills/routing']],
    ['sourceHealthRead',['GET','/runtime/source-skills/health']],['sourceHealthReport',['POST','/runtime/source-skills/health']],
    ['tasks',['POST','/runtime/tasks']], ['task',['POST','/runtime/task']],
    ['claim',['POST','/runtime/task/claim']],
    ['poll',['POST','/runtime/notifications/poll']], ['ack',['POST','/runtime/notifications/ack']],
    ['report',['POST','/runtime/schedule']],
    ['passBegin',['POST','/runtime/task-pass/begin']], ['passRead',['POST','/runtime/task-pass/read']],
    ['passRenew',['POST','/runtime/task-pass/renew']], ['passOutcome',['POST','/runtime/task-pass/outcome']],
    ['passWriterRetirement',['POST','/runtime/task-pass/writer-retirement']], ['registerRuntime',['POST','/runtime/session/register']],
    ['endRuntime',['POST','/runtime/session/end']],
    ['intakeRejectedTriageIgnoreRead',['POST','/runtime/source-skills/intake/triage-ignore/read']],
    ['intakeRejectedTriageIgnoreReconcile',['POST','/runtime/source-skills/intake/triage-ignore/reconcile']],
    ...['begin','read','session/register','session/end','read-confirm','cancel','reply-confirm','reply-not-attempted','reply-delivery/prepare','reply-delivery/read','reply-delivery/confirm'].map((suffix,index)=>[['intakeBegin','intakeRead','intakeRegister','intakeEnd','intakeReadConfirm','intakeCancel','intakeReplyConfirm','intakeReplyAbandon','intakePreparedReplyPrepare','intakePreparedReplyRead','intakePreparedReplyConfirm'][index],['POST',`/runtime/source-skills/intake/${suffix}`]]),
  ]);
  return async (operation, body, credential = null, signal = null) => {
    const route = routes.get(operation);
    if (!route || (credential !== null && !/^tda_[A-Za-z0-9_-]{43}$/u.test(credential))) fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
    // A candidate device may authenticate ONLY the existing pair endpoint for
    // explicit owner-reviewed recovery; it never borrows a human bearer. The
    // one-use exchange remains S256-only and is never repeated for recovery.
    if (operation==='exchange'&&credential!==null
      ||!['pair','exchange'].includes(operation)&&credential===null
      ||operation==='pair'&&credential!==null&&(!object(body?.hostIdentity)
        ||Object.keys(body.hostIdentity).sort().join(',')!=='assistantUserId,deviceId'
        ||!UUID.test(body.hostIdentity.assistantUserId??'')||!UUID.test(body.hostIdentity.deviceId??'')))
      fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
    // This sole GET query has a closed structural schema. The caller cannot
    // choose an endpoint, append selectors or smuggle a request body to fetch.
    let query = '';
    if (operation === 'sourceAccounts') {
      if (!object(body) || Object.keys(body).join(',') !== 'companyId') fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      query = `?${new URLSearchParams({ companyId:id(body.companyId) })}`;
      body = undefined;
    }
    if(operation==='sourceHealthRead'){
      if(!object(body)||Object.keys(body).sort().join(',')!=='companyId,sourceId')fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      query=`?${new URLSearchParams({companyId:id(body.companyId),sourceId:id(body.sourceId)})}`;body=undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${origin}/api/digital-assistants${route[1]}${query}`, {
        method: route[0], redirect: 'error', credentials: 'omit', cache: 'no-store',
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
        // Compatibility metadata comes only from the SAME signed loader component
        // identity. No task/model body can advertise another implementation.
        // Native discussion rollout gates it before reserving a chat/pass; it
        // never substitutes device authorization, task ACL or observed proof.
        headers: { accept: 'application/json', 'x-trelio-host-runtime-version':getHostRuntimeVersion(),
          ...(operation==='heartbeat'?{'x-trelio-assistant-operation-protocol':'1'}:{}),
          ...(operation==='passBegin'?{'x-trelio-assistant-start-protocol':'1'}:{}),
          ...(operation==='passOutcome'?{'x-trelio-assistant-schedule-protocol':'2'}:{}),
          ...(['healthRead','healthReport'].includes(operation)?{'x-trelio-assistant-health-protocol':'3'}:{}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(credential ? { authorization: `Bearer ${credential}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (!response.body || !/\bapplication\/json\b/iu.test(response.headers.get('content-type') ?? '')) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      const reader = response.body.getReader(); let bytes = 0, chunks = [];
      try {
        for (;;) {
          const next = await reader.read(); if (next.done) break;
          bytes += next.value.byteLength;
          if (bytes > 512 * 1024) { await reader.cancel(); fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE'); }
          chunks.push(Buffer.from(next.value));
        }
      } finally { reader.releaseLock(); }
      let result; try { result = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE'); }
      chunks = [];
      if (!response.ok) {
        // The common pre-handler limiter uses a non-assistant code. Preserve
        // this exact closed outcome instead of reporting an opaque rejection
        // from the hook. It grants neither auth recovery nor an automatic
        // retry: a caller must retain the existing operation/pass and deadline.
        if(response.status===429 && result?.code==='REQUEST_RATE_LIMITED')
          fail('ASSISTANT_TRANSPORT_RATE_LIMITED',429);
        const code = typeof result?.code === 'string' && /^(?:ASSISTANT_|DIGITAL_ASSISTANTS_)[A-Z_]{1,80}$/u.test(result.code)
          ? result.code : 'ASSISTANT_TRANSPORT_REJECTED';
        fail(code, response.status);
      }
      if (!object(result)) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return result;
    } catch (error) {
      if (error instanceof AssistantTransportError) throw error;
      fail('ASSISTANT_TRANSPORT_UNAVAILABLE');
    } finally { clearTimeout(timer); }
  };
};

export const loadAssistantDeviceCredential = async ({ origin, assistantId, deviceId, store }) => {
  const secret = await store.get({ origin, kind: 'device', id: assistantId });
  if (secret && (!UUID.test(secret.assistantId ?? '') || !UUID.test(secret.deviceId ?? '')
    || !/^tda_[A-Za-z0-9_-]{43}$/u.test(secret.credential ?? '') || !Number.isSafeInteger(secret.expiresAt)
    || secret.expiresAt <= 0)) fail('ASSISTANT_DEVICE_REQUIRED');
  if (!secret || secret.assistantId !== assistantId || secret.deviceId !== deviceId) {
    throw Object.assign(new AssistantTransportError('ASSISTANT_DEVICE_REQUIRED'), {
      setupRecovery: 'local_device_credential_mismatch',
    });
  }
  // Pairing's stored expiry is historical metadata, not live authority: the
  // owner can renew this exact device in Trelio without changing its protected
  // credential. Every fixed endpoint rechecks current absolute/idle expiry,
  // revocation and lifecycle. Rejecting by this stale local date would require
  // touching the assistant computer after an otherwise valid server renewal.
  // A denial preserves the private slot and never retries a mutation here.
  return secret.credential;
};

/** Fresh structural privacy preflight shared by task and taskless content.
 * Native mode and the original lease bracket each other; neither absent keys
 * nor cached local metadata may turn encrypted/unknown company into plain.
 * This grants no mutation/owner authority and consumes no business proof.
 */
export const readAssistantCompanyContentMode=async({identity,host,client,signal})=>{
  // The authenticated device client deliberately exposes only routing IDs;
  // the protected host journal additionally carries its storage schema. They
  // describe the SAME identity, but serializing the two raw DTOs always differs
  // in production. Compare against the exact versioned journal shape instead.
  // This does not adopt another identity or relax the independent live pass,
  // company inventory and final pre-send checks below.
  const expectedIdentity={schemaVersion:1,origin:identity.origin,assistantId:identity.assistantId,deviceId:identity.deviceId};
  const pass=validateAssistantActivePass(await host.readActivePass(),identity);
  const intake=pass.kind==='source_intake',locator=intake
    ?{companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId}
    :{companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId};
  const assertCurrent=async()=>{
    signal?.throwIfAborted();
    if(JSON.stringify(await host.readIdentity())!==JSON.stringify(expectedIdentity)
      || JSON.stringify(validateAssistantActivePass(await host.readActivePass(),identity))!==JSON.stringify(pass))
      fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    const live=intake?await client.readSourceIntake(locator,signal):await client.readTaskPass(locator,signal);
    if(!matchesAssistantPassProfile(pass,live)
      || !pass.retiredPass && (live.state!=='leased'||Date.parse(live.leaseExpiresAt)<=Date.now())
      ||live.threadId!==pass.threadId||!Number.isFinite(Date.parse(live.leaseExpiresAt))
      || (intake ? live.eventId!==pass.eventId||live.sourceRevision!==pass.sourceRevision
          ||pass.intakeKind==='route_existing'&&(live.kind!=='route_existing'||JSON.stringify(live.eventIds)!==JSON.stringify(pass.eventIds))
        : ['passId','deliveryId','bindingId','bindingRevision'].some(key=>live[key]!==pass[key])))
      fail('ASSISTANT_PASS_REVIEW_REQUIRED');
  };
  await assertCurrent();
  const matches=(await client.companies(signal)).filter(company=>company.companyId===pass.companyId);
  if(matches.length!==1 || ![null,'plain','encrypted'].includes(matches[0].encryptionState))
    fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  await assertCurrent();
  return Object.freeze({...matches[0],encryptionState:matches[0].encryptionState??'plain'});
};

/** Public-key onboarding through the SAME company-encryption workflow. This
 * narrow async profile has TWO fixed endpoints only, no task pass/model proof,
 * payload/Workspace/Secret route, owner OAuth, scope-key grant or decryption.
 * Native company membership/MCP/module/device fences remain server authority. */
export const prepareAssistantCompanyEncryption = async ({identity,host,client,store,companyId,companySlug,signal,
  lockDirectory,lock=withRuntimeStateLock,managedContentOperation=null}) => {
  companyId=id(companyId);
  if(typeof companySlug!=='string'||!companySlug.length||companySlug.length>120||companySlug.trim()!==companySlug
    ||/[\x00-\x20\x7f]/u.test(companySlug)||!identity
    ||typeof host?.readIdentity!=='function'||typeof client?.companies!=='function')fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
  const common=await import('./trelio-workspace.mjs');
  lockDirectory??=path.join(host.configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory(),'digital-assistants','encryption-locks');
  if(!path.isAbsolute(lockDirectory))fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
  // All inventory, key-store and HTTP phases share ONE budget; progress and
  // repeated read-only checks never extend the caller's request deadline.
  const budget=AbortSignal.timeout(25_000);signal=signal?AbortSignal.any([signal,budget]):budget;
  const origin=originOf(identity.origin),assistantId=id(identity.assistantId),deviceId=id(identity.deviceId);
  const expected={schemaVersion:1,origin,assistantId,deviceId};
  const assertCurrent=async()=>{
    signal?.throwIfAborted();
    if(JSON.stringify(await host.readIdentity())!==JSON.stringify(expected))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    const companies=await client.companies(signal),company=companies.find(row=>row.companyId===companyId);
    if(!company||!['plain','encrypted'].includes(company.encryptionState??'plain'))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    return company;
  };
  await assertCurrent();
  const handle=Object.freeze(Object.create(null));let owned=null,activePreparation=null,contentOrigin=null;
  if(managedContentOperation!==null && typeof managedContentOperation!=='function')fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
  const profile=Object.freeze({kind:'digital_assistant_enrollment',companyEncryptionUserId:assistantId,
    async requireToken(requestOrigin){if(requestOrigin!==origin && (!activePreparation || requestOrigin!==contentOrigin))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');await assertCurrent();return handle;},
    async resolveCompanyEncryptionDevice({origin:requestOrigin,companyId:requestedCompany,suite}){
      if(requestOrigin!==origin||requestedCompany!==companyId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      const {resolveAssistantCompanyEncryptionDevice}=await import('./trelio-assistant-private.mjs');
      owned=await resolveAssistantCompanyEncryptionDevice({identity:expected,companyId,store,lockDirectory,lock,assertCurrent,suite,allowCreate:managedContentOperation===null});
      return owned;
    },
    async prepareRequest({origin:requestOrigin,token,pathname,options,buildHeaders}){
      if(token!==handle||typeof pathname!=='string'||typeof buildHeaders!=='function')fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
      let url;try{url=new URL(pathname,requestOrigin);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
      if(url.origin!==requestOrigin||url.hash||url.pathname!==pathname.split('?')[0])fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
      const method=String(options.method??'GET').toUpperCase();let suffix;
      if(activePreparation && requestOrigin===contentOrigin && method==='POST' && !url.search
        && ['/api/agent-workspaces/encryption/payloads','/api/agent-workspaces/encryption/payloads/resolve'].includes(url.pathname)){
        let input;try{input=JSON.parse(options.body);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
        if(JSON.stringify(input)!==activePreparation.body || url.pathname!==activePreparation.pathname)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        await assertCurrent();await activePreparation.assertCurrent();
        const headers=buildHeaders(null,options.headers??{});
        for(const key of ['cookie','cookie2','proxy-authorization','x-trelio-assistant-pass','x-trelio-assistant-proof'])headers.delete(key);
        headers.set('authorization',`Bearer ${await loadAssistantDeviceCredential({...expected,store})}`);
        headers.set('x-trelio-assistant-content-preparation','1');
        headers.set('x-trelio-assistant-content-target',JSON.stringify(activePreparation.target));
        headers.set('x-trelio-assistant-source-encryption-fingerprint',owned.fingerprint);
        await assertCurrent();await activePreparation.assertCurrent();
        url.pathname='/api/digital-assistants/runtime/workspace'+url.pathname.slice('/api/agent-workspaces'.length);
        return {url,headers,options:{redirect:'error',credentials:'omit',cache:'no-store',signal}};
      }
      if(requestOrigin!==origin)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
      if(method==='GET'&&url.pathname==='/api/agent-workspaces/encryption/runtime'&&options.body===undefined){
        const keys=[...url.searchParams.keys()];
        if(new Set(keys).size!==keys.length||keys.some(key=>!['companySlug','fingerprint'].includes(key))
          ||url.searchParams.get('companySlug')!==companySlug
          ||url.searchParams.has('fingerprint')&&url.searchParams.get('fingerprint')!==owned?.fingerprint)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        suffix='/runtime';
      }else if(method==='POST'&&url.pathname==='/api/agent-workspaces/encryption/devices'&&!url.search){
        if(managedContentOperation)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
        let input;try{input=JSON.parse(options.body);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
        if(!owned||!object(input)||input.companySlug!==companySlug||input.fingerprint!==owned.fingerprint
          ||JSON.stringify(input.publicEncryptionJwk)!==JSON.stringify(owned.publicEncryptionJwk)
          ||JSON.stringify(input.publicSigningJwk)!==JSON.stringify(owned.publicSigningJwk))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        suffix='/devices';
      }else fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
      await assertCurrent();
      const headers=buildHeaders(null,options.headers??{});
      for(const key of ['cookie','cookie2','proxy-authorization','x-trelio-assistant-pass','x-trelio-assistant-proof'])headers.delete(key);
      headers.set('x-trelio-assistant-encryption-protocol','1');
      headers.set('authorization',`Bearer ${await loadAssistantDeviceCredential({...expected,store})}`);
      await assertCurrent();url.pathname='/api/digital-assistants/runtime/encryption'+suffix;
      return {url,headers,options:{redirect:'error',credentials:'omit',cache:'no-store',signal}};
    },
  });
  const context=await common.withWorkspaceExecutionProfile(profile,async()=>{
    const opened=await common.ensureCompanyEncryptionContext({
      origin,token:handle,company:{id:companyId,slug:companySlug},allowPendingRegistration:true,
      collectEncryptionKey:async()=>fail('ASSISTANT_WORKSPACE_PROFILE_DENIED'),
    });
    if(opened?.scopePrivateEncryptionKey){
      // Envelope presence alone proves neither key opening nor a matching
      // scope key. Reuse the ordinary 64-byte TRELIOE1 diagnostic; its exact
      // private staging is removed before success and no business file exists.
      await assertCurrent();
      await common.runCompanyEncryptionSelfTest(opened);
    }
    return opened;
  });
  await assertCurrent();
  if(context===null)return Object.freeze({schemaVersion:1,state:'not_required',companyId,businessReady:false});
  const runtime=context.runtime;
  if(runtime.company.id!==companyId||runtime.viewer?.userId!==assistantId||runtime.device?.fingerprint!==owned?.fingerprint
    ||!UUID.test(runtime.device?.id??'')||!['access_pending','ready'].includes(runtime.accessState))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  if(managedContentOperation){
    if(runtime.accessState!=='ready'||!context.scopePrivateEncryptionKey)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
    // Routing is current native metadata. Only the ordinary approved encrypted
    // origin may receive ciphertext; never silently retry it on canonical HTTP.
    if(typeof runtime.requestOrigin!=='string')fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
    try{contentOrigin=common.resolveEncryptedDataPlaneOrigin(origin,runtime.requestOrigin);}
    catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
    context.requestOrigin=contentOrigin;
    return common.withWorkspaceExecutionProfile(profile,()=>managedContentOperation({context,token:handle,
      assertCurrent,requestPayloads:async(requestOrigin,token,pathname,options)=>{
        if(activePreparation||requestOrigin!==contentOrigin)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        const {managedTarget:target,assertPass,...httpOptions}=options;
        if(!object(target)||typeof assertPass!=='function')fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        // These two trusted callback properties never enter Fetch/JSON. The
        // strict native body carries only ciphertext and its signed inventory.
        activePreparation={body:options.body,pathname,target,assertCurrent:assertPass};
        try{return await common.request(requestOrigin,token,pathname,{...httpOptions,signal});}
        finally{activePreparation=null;}
      }}));
  }
  // Only the completed common round-trip permits key_verified. This is local
  // key readiness, never business execution or a reusable content capability.
  // The envelope, opened key and private/JWK fields stay outside MCP/state.
  return Object.freeze({schemaVersion:1,state:runtime.accessState==='ready'?'key_verified':'awaiting_company_key',
    companyId,cryptoDeviceId:runtime.device.id,fingerprint:owned.fingerprint,businessReady:false,
    settingsUrl:`${origin}/${encodeURIComponent(runtime.company.slug)}/settings/encryption/`});
};

/** SAME field crypto, narrowed to native-selected config/guidance payloads.
 * Source and task profiles authenticate independently; neither obtains the
 * ordinary arbitrary company payload resolver or a human encryption identity.
 * The native bundle is bounded before opening and never kept in SQLite. */
export const hydrateAssistantEncryptedSkill = async ({raw,bundle,common,origin,token,companyId,assistantId,
  fingerprint,openCompany,assertCurrent,signal,taskRuntimeMetadata=false}) => {
  const privateRuntime=raw?.artifact?.contentProtection==='company_e2ee_v1';
  if(privateRuntime&&!taskRuntimeMetadata)fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
  const runtimeMetadata=privateRuntime?{manifest:raw.artifact.manifest,consentChallenge:raw.consentChallenge}:null;
  const manifestReference=privateRuntime?common.parseAgentEncryptedContentReference(raw.artifact.manifest):null;
  if(privateRuntime&&manifestReference?.field!=='manifest_json')fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
  if(bundle===undefined){
    if(common.collectAgentEncryptedReferences({config:raw?.remoteMcp?.config??raw?.companyConnection?.config,guidance:raw?.assistantGuidance,runtimeMetadata,...(raw?.remoteMcp?{skillTitle:raw?.skill?.title}:{})}).size)
      fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
    return {rawResolution:raw,companyEncryption:null};
  }
  await assertCurrent();
  if(!object(bundle)||Object.keys(bundle).sort().join(',')!=='companyId,encryptedPayloads,envelopeId,recipientDeviceId,schemaVersion,scopeEpoch,scopeId'
    ||bundle.schemaVersion!==1||bundle.companyId!==companyId||!UUID.test(bundle.recipientDeviceId??'')
    ||!UUID.test(bundle.envelopeId??'')||!UUID.test(bundle.scopeId??'')||!Number.isSafeInteger(bundle.scopeEpoch)||bundle.scopeEpoch<1
    ||!object(raw.company)||raw.company.id!==companyId||typeof raw.company.slug!=='string'||!fingerprint)
    fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
  const opened=await openCompany(raw.company);
  if(!opened||opened.runtime.company.id!==companyId||opened.runtime.viewer?.userId!==assistantId
    ||opened.runtime.device?.id!==bundle.recipientDeviceId||opened.runtime.envelope?.id!==bundle.envelopeId
    ||opened.runtime.scope?.id!==bundle.scopeId||opened.runtime.scope?.epoch!==bundle.scopeEpoch
    ||opened.runtime.device?.fingerprint!==fingerprint)fail('ASSISTANT_SOURCE_BINDING_CHANGED');
  const selected=readAssistantEncryptedSnapshotBundle({schemaVersion:1,context:raw,encryptedPayloads:bundle.encryptedPayloads},opened,companyId);
  const config=raw.remoteMcp?(raw.remoteMcp.contentProtection==='company_e2ee_v1'?raw.remoteMcp.config:null):raw.companyConnection?.config??null,reference=config===null?null:common.parseAgentEncryptedContentReference(config);
  const expected=common.collectAgentEncryptedReferences({config,...(raw.assistantGuidance?{guidance:raw.assistantGuidance}:{}),...(raw.remoteMcp?{skillTitle:raw.skill?.title}:{}),...(runtimeMetadata?{runtimeMetadata}:{})});
  if(config!==null&&reference?.field!==(raw.remoteMcp?'remote_mcp_config_json':'config_json')||expected.size>8||selected.payloads.size!==expected.size
    ||[...expected.keys()].some(entityId=>!selected.payloads.has(entityId)))fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
  const value={...raw};delete value.sourceEncryption;delete value.assistantEncryption;
  // Always hydrate the exact native guidance too: a null connection does not
  // imply the current member's personal skill rule is plaintext or empty.
  const hydrated=await common.hydrateAgentCompanyEncryptedJson({value,origin,token,companyEncryption:opened,signal,
    resolvePayloads:async ids=>{
      if(ids.some(entityId=>!selected.payloads.has(entityId)))fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
      return {payloads:ids.map(entityId=>selected.payloads.get(entityId))};
    }});
  await assertCurrent();return {rawResolution:{...hydrated,...(privateRuntime?{encryptedManifestEntityId:manifestReference.entityId}:{})},companyEncryption:opened};
};

const validateAssistantEncryptedSkillRead = (value,pass=null) => {
  if(!object(value)||Object.keys(value).filter(key=>key!=='executionKind').sort().join(',')!=='arguments,companyId,nativeTool,projectId,releaseId,schemaVersion,skillId'
    ||value.executionKind!==undefined&&value.executionKind!=='remote_mcp'
    ||value.schemaVersion!==1||value.nativeTool!=='get_agent_skill'||!UUID.test(value.companyId??'')
    ||value.projectId!==null&&!UUID.test(value.projectId??'')||!UUID.test(value.releaseId??'')
    ||typeof value.skillId!=='string'||!value.skillId.length||value.skillId.length>120||!object(value.arguments)
    ||Object.keys(value.arguments).some(key=>!['sections','knownInstructionKey'].includes(key))
    ||value.arguments.sections!==undefined&&(!Array.isArray(value.arguments.sections)
      ||value.arguments.sections.length>5||value.arguments.sections.some(item=>!['instructions','execution','connection','publication'].includes(item)))
    ||value.arguments.knownInstructionKey!==undefined&&(typeof value.arguments.knownInstructionKey!=='string'||value.arguments.knownInstructionKey.length>300)
    ||pass&&value.companyId!==pass.companyId)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  return structuredClone(value);
};

/** Closed content surface implemented with the SAME local protector, payload
 * collision comparison, managed OS identity and native data-plane routes. This
 * list is a transport capability, never a replacement domain schema or ACL. */
const ASSISTANT_MANAGED_CONTENT_TOOLS=new Set(['request_assistant_profile_update','execute_assistant_operation','call_remote_agent_skill_tool','cancel_agent_workspace_run','ask_assistant_owner','request_assistant_action','resolve_assistant_intake',
  'create_task','create_comment','update_comment','update_task_title','update_task_description','create_task_control',
  'update_task_control','create_checklist','update_checklist','create_subtask','create_task_relation','update_task_status',
  'update_task_urgency','update_task_due_date','update_task_assignee','set_task_participants','clear_task_control',
  'update_task_custom_field','delete_attachment','delete_checklist','complete_checklist_item','delete_task_relation',
  'get_assistant_owner_question','get_assistant_intake_context']);
export const supportsAssistantManagedContent=(name,args)=>ASSISTANT_MANAGED_CONTENT_TOOLS.has(name)
  ||name==='continue_assistant_workspace_action'&&(args?.operation==='skill_run'||args?.operation==='secret_skill_prepare'||args?.operation==='external_account_admit'
    ||args?.operation==='secret_list'&&args.parameters?.holder==='company');
/** The same metadata-only shape is checked before BOTH ordinary structural
 * forwarding and encrypted snapshot preparation. This does not read a card or
 * authorize its source task: native ACL/pass/recipient checks still own that.
 * In particular a Run identity is NOT an alternative source-task selector. */
export const assistantSecretListMetadataArguments=value=>object(value)
  &&value.schemaVersion===1&&value.operation==='secret_list'
  &&Object.keys(value).every(key=>['schemaVersion','operation','parameters'].includes(key))
  &&object(value.parameters)&&Object.keys(value.parameters).every(key=>['holder','sourceTaskId','offset','limit'].includes(key))
  &&(value.parameters.holder===undefined||value.parameters.holder==='company')
  &&(value.parameters.sourceTaskId===undefined||value.parameters.holder==='company'
    &&typeof value.parameters.sourceTaskId==='string'&&UUID.test(value.parameters.sourceTaskId))
  &&(value.parameters.offset===undefined||Number.isSafeInteger(value.parameters.offset)&&value.parameters.offset>=0)
  &&(value.parameters.limit===undefined||Number.isSafeInteger(value.parameters.limit)&&value.parameters.limit>=1&&value.parameters.limit<=50);
/** Local privacy/shape boundary, never native owner authority. This mirrors
 * only this closed value-free plan; the live native schema and decision still
 * revalidate all fields and the exact task/device before admission. */
export const assistantExternalAccountPlan=value=>{
  if(!object(value)||Object.keys(value).sort().join(',')!=='intendedHolder,purpose,signupPlan,siteOrigin'
    ||!['assistant','company'].includes(value.intendedHolder)
    ||typeof value.purpose!=='string'||!value.purpose.trim()||value.purpose.length>2000
    ||typeof value.signupPlan!=='string'||!value.signupPlan.trim()||value.signupPlan.length>8000
    ||typeof value.siteOrigin!=='string'||value.siteOrigin.length>2048)return false;
  try{const url=new URL(value.siteOrigin);return url.protocol==='https:'&&url.origin===value.siteOrigin&&!url.username&&!url.password;}
  catch{return false;}
};
const assistantExternalAccountAdmission=value=>{
  if(!object(value))return false;
  const {clientRequestId,ownerDecisionId,expectedTaskUpdatedAt,...plan}=value;
  return UUID.test(clientRequestId??'')&&UUID.test(ownerDecisionId??'')&&typeof expectedTaskUpdatedAt==='string'
    &&Number.isFinite(Date.parse(expectedTaskUpdatedAt))&&assistantExternalAccountPlan(plan);
};
/** Closed local projection, not owner authority. Textual metadata is never
 * declassified into the global personal pool by naming this mode. Native
 * schemas/review still select fixed labels, one policy and the exact Run. */
export const assistantNeutralPrivateMetadata=value=>{
  if(!object(value)||value.metadataMode!=='neutral'||!['opaque','login','password'].includes(value.cardType)
    ||Object.keys(value).some(key=>!['metadataMode','cardType','runId','generatedFields'].includes(key)))return false;
  if(value.runId===undefined&&value.generatedFields===undefined)return true;
  return UUID.test(value.runId??'')&&value.cardType==='password'&&Array.isArray(value.generatedFields)&&value.generatedFields.length===1
    &&value.generatedFields.every(row=>object(row)&&Object.keys(row).sort().join(',')==='generator,key,length'
      &&row.key==='password'&&row.generator==='password'&&Number.isSafeInteger(row.length)&&row.length>=16&&row.length<=128);
};
/** Explicit NEW human input; this cannot upgrade a legacy empty/generation
 * approval. Native intent/holder/Run/attempt remain the authority. */
export const assistantNeutralPrivateInput=value=>object(value)
  &&Object.keys(value).sort().join(',')==='cardType,metadataMode,runId,valueSource'
  &&value.metadataMode==='neutral'&&['opaque','login','password'].includes(value.cardType)
  &&UUID.test(value.runId??'')&&value.valueSource==='protected_input';
/** Value-free NEW company intent. This is a syntax/privacy check only;
 * native scope/create ACL, original owner decision and Run remain authority. */
export const assistantNeutralCompanySecret=value=>{
  if(!object(value)||value.metadataMode!=='neutral'||!['opaque','login','password'].includes(value.cardType)
    ||value.scopeType!=='task'||!UUID.test(value.runId??'')||!['empty','generated','protected_input'].includes(value.valueSource)
    ||Object.keys(value).some(key=>!['metadataMode','cardType','scopeType','runId','valueSource','generatedFields'].includes(key)))return false;
  return value.valueSource==='generated'?assistantNeutralPrivateMetadata({metadataMode:'neutral',cardType:value.cardType,
    runId:value.runId,generatedFields:value.generatedFields}):value.generatedFields===undefined;
};
const managedBusinessArguments=raw=>Object.fromEntries(Object.entries(raw).filter(([key])=>
  !['taskPass','intakePass','runtimeSessionProof','encryptedContent'].includes(key)));
const rejectBorrowedManagedMarkers=(value,depth=0)=>{
  if(depth>40)fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
  // A model may know a marker from another task. Signing it would turn a
  // narrow preparation into a payload oracle, so only freshly produced local
  // markers may ever receive our private binding signature.
  if(typeof value==='string'&&/~e1:[0-9a-f-]{36}:[a-z][a-z0-9_]{0,63}~/iu.test(value)
    ||object(value)&&Object.hasOwn(value,'$trelioE2ee'))fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
  if(value&&typeof value==='object')for(const child of Object.values(value))rejectBorrowedManagedMarkers(child,depth+1);
};

/** Only canonical structural value shapes may cross encrypted transport.
 * This is not a second domain normalizer: number precision, current select
 * membership, eligible people and definition CAS remain native checks. It
 * prevents malformed prose in an alleged number/date/ID from leaking FIRST.
 */
const managedCustomFieldValue=(definition,value)=>{
  if(value===null||value===undefined||value==='')return null;
  const id=value=>typeof value==='string'&&UUID.test(value);
  const ids=value=>id(value)||Array.isArray(value)&&value.length<=200&&value.every(id);
  const selection=value=>typeof value==='string'&&definition.optionIds.includes(value);
  const entity=value=>object(value)&&Object.keys(value).sort().join(',')==='entityType,id'
    &&['member','group'].includes(value.entityType)&&id(value.id);
  let valid=false;
  switch(definition.fieldType){
    case 'text':valid=typeof value==='string'&&value.length<=255;break;
    case 'number':valid=typeof value==='number'&&Number.isFinite(value);break;
    case 'checkbox':valid=typeof value==='boolean';break;
    case 'date':valid=typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(value)
      &&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;break;
    case 'select':valid=selection(value)||Array.isArray(value)&&value.length<=200&&value.every(selection);break;
    case 'user':case 'group':valid=ids(value);break;
    case 'user_or_group':valid=entity(value)||Array.isArray(value)&&value.length<=200&&value.every(entity);break;
  }
  if(!valid)fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
  return value; // The SAME protector preserves text; this guard never normalizes domain values.
};

/** One bounded tools/call exchange. Staging has no domain effect and consumes
 * no observed nonce. The ordinary send callback still executes exactly once
 * with its independent live native pass/proof/CAS and sealed owner decision. */
export const withAssistantManagedContentArguments=async({identity,host,client,store,lockDirectory,name,args,signal,privateSkillPreparation=null},send)=>{
  if(!supportsAssistantManagedContent(name,args)||!object(args)||typeof send!=='function')fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
  // Ignore model-authored transport hints before signing; all private metadata
  // comes from the genuine current OS/pass context below.
  let business=managedBusinessArguments(args);rejectBorrowedManagedMarkers(business);
  if(name==='request_assistant_action'&&business.operation==='create_external_account'&&!assistantExternalAccountPlan(business.fields)
    ||name==='continue_assistant_workspace_action'&&business.operation==='external_account_admit'&&!assistantExternalAccountAdmission(business.parameters))fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
  const secretMetadata=name==='continue_assistant_workspace_action'&&business.operation==='secret_list'&&business.parameters?.holder==='company';
  if(secretMetadata&&!assistantSecretListMetadataArguments(business))fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
  const secretSkill=name==='continue_assistant_workspace_action'&&business.operation==='secret_skill_prepare';
  const skillArguments=name==='continue_assistant_workspace_action'&&business.operation==='skill_run';
  let originalSkillArguments=null;
  if(skillArguments){
    // Preserve the SAME CLI vector exactly, including account/option order.
    // Only this fixed operation may replace it with a native-owned JSON marker;
    // model-supplied transport fields or arbitrary continuation operations fail.
    if(!object(business.parameters)||Object.hasOwn(business.parameters,'encryptedArguments')
      ||!Array.isArray(business.parameters.arguments)||!business.parameters.arguments.length||business.parameters.arguments.length>100
      ||business.parameters.arguments.some(value=>typeof value!=='string'||value.length>4096))fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
    // The wire catalogue intentionally exposes generic parameters; reuse the
    // SAME pure continuation parser BEFORE the first preparation HTTP rather
    // than duplicating its closed skill parameter schema in a protector.
    const {buildTrelioWorkspaceActionInvocation}=await import('./trelio-local-context.mjs');
    const {assistantSkillActionWithoutGuidePart}=await import('./trelio-workspace.mjs');
    // Use the exact same assistant-to-CLI projection as admitted execution.
    // guidePart is native-bound presentation metadata, not a provider option:
    // validate it locally, omit it only from the generic parser's copy and
    // retain it in the signed/encrypted request and subsequent native echo.
    try{buildTrelioWorkspaceActionInvocation(assistantSkillActionWithoutGuidePart(business));}
    catch{fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');}
    originalSkillArguments=structuredClone(business.parameters.arguments);
    business.parameters={...business.parameters,encryptedArguments:business.parameters.arguments,arguments:[]};
  }

  const delegatedInput=name==='execute_assistant_operation'?business:
    name==='request_assistant_action'&&business.operation==='execute_assistant_operation'?business.fields:null;
  if(delegatedInput){
    for(const key of ['projectSlug','targetProjectSlug','sourceProjectSlug','registrySlug'])
      if(delegatedInput.arguments?.[key]!==undefined&&!/^e-[0-9a-f-]{36}$/u.test(delegatedInput.arguments[key]))
        fail('ASSISTANT_ENCRYPTED_SOURCE_LOCATOR_REQUIRED');
  }
  if(Object.hasOwn(business,'encryptedFiles')||Object.hasOwn(business,'acceptedFiles')&&name!=='create_comment'
    ||object(business.fields)&&Object.hasOwn(business.fields,'acceptedFiles')
    ||name==='request_assistant_action'&&business.operation==='create_private_secret'&&!assistantNeutralPrivateMetadata(business.fields)&&!assistantNeutralPrivateInput(business.fields)
    ||name==='request_assistant_action'&&business.operation==='create_company_secret'&&!assistantNeutralCompanySecret(business.fields))fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
  if(business.acceptedFiles!==undefined&&(!Array.isArray(business.acceptedFiles)||business.acceptedFiles.length<1
    ||business.acceptedFiles.length>10||business.acceptedFiles.some(file=>!object(file)
      ||Object.keys(file).sort().join(',')!=='filePath,runId'||!UUID.test(file.runId)||typeof file.filePath!=='string'
      ||!file.filePath||file.filePath.length>1024||file.filePath.replaceAll('\\','/').toLowerCase().split('/').filter(Boolean)[0]==='assistants')
    ||new Set(business.acceptedFiles.map(file=>`${file.runId}\0${file.filePath}`)).size!==business.acceptedFiles.length))fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
  // Content-dependent refinements cannot be evaluated on opaque markers by
  // the native Zod validator. Preserve its question/choice contract BEFORE
  // sealing; these local guards grant no action or owner decision authority.
  if(name==='get_assistant_intake_context'&&Object.hasOwn(business,'history')
    &&(!object(business.history)||Object.keys(business.history).length))fail('ASSISTANT_MCP_INPUT_INVALID');
  const question=name==='ask_assistant_owner'||name==='resolve_assistant_intake'&&business.decision==='ask_owner'&&business.ownerQuestionId===undefined;
  if(name==='resolve_assistant_intake'&&business.decision==='reply_owner'){
    if(!assistantOwnerReplyText(business.replyText))fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
    business.replyText=business.replyText.trim();
  }
  if(question){
    if(typeof business.questionText!=='string'||!business.questionText.trim()
      ||Buffer.byteLength(business.questionText.trim(),'utf8')>16384)fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
    business.questionText=business.questionText.trim();
    if(business.options!==undefined){
      if(!Array.isArray(business.options)||business.options.length<2||business.options.length>8
        ||business.options.some(value=>typeof value!=='string'||!value.trim()||value.trim().length>300
          ||Buffer.byteLength(value.trim(),'utf8')>600||['other','другое'].includes(value.trim().toLocaleLowerCase('ru-RU'))))
        fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
      business.options=business.options.map(value=>value.trim());
      if(new Set(business.options.map(value=>value.toLocaleLowerCase('ru-RU'))).size!==business.options.length)fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
    }
  }
  const pass=validateAssistantActivePass(await host.readActivePass(),identity);
  if(pass.intakeKind==='route_existing'&&name==='resolve_assistant_intake'&&!['route_existing','ask_owner','ignore'].includes(business.decision))
    fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
  const target=pass.kind==='source_intake'
    ?{kind:'source_intake',pass:{companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId}}
    :{kind:'task',pass:{companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId}};
  if(name==='request_assistant_profile_update'){
    if(pass.intakeKind==='route_existing'||pass.readOnlyRecovery)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  }else if((target.kind==='source_intake')!==['get_assistant_intake_context','resolve_assistant_intake'].includes(name))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  if(name==='request_assistant_action'&&(typeof business.reason!=='string'||!business.reason.trim()
    ||Buffer.byteLength(business.reason.trim(),'utf8')>2000))fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
  let publicationTerminal=null;
  const assertPass=async()=>{
    signal?.throwIfAborted();
    if(JSON.stringify(validateAssistantActivePass(await host.readActivePass(),identity))!==JSON.stringify(pass))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    const current=target.kind==='task'?await client.readTaskPass(target.pass,signal):await client.readSourceIntake(target.pass,signal);
    if((current.state!=='leased'&&current.state!==publicationTerminal)||current.threadId!==pass.threadId||Date.parse(current.leaseExpiresAt)<=Date.now()
      ||target.kind==='source_intake'&&(current.eventId!==pass.eventId||current.sourceRevision!==pass.sourceRevision
        ||pass.intakeKind==='route_existing'&&(current.kind!=='route_existing'||JSON.stringify(current.eventIds)!==JSON.stringify(pass.eventIds)))
      ||target.kind==='task'&&current.passId!==pass.passId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  };
  await assertPass();
  const company=(await client.companies(signal)).find(row=>row.companyId===pass.companyId);
  if(company?.encryptionState!=='encrypted'||typeof company.companySlug!=='string')fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  return prepareAssistantCompanyEncryption({identity,host,client,store,companyId:pass.companyId,companySlug:company.companySlug,
    signal,lockDirectory,managedContentOperation:async({context,token,requestPayloads,assertCurrent})=>{
      const common=await import('./trelio-workspace.mjs'),local=await import('./trelio-local-context.mjs'),
        crypto=await import('./trelio-company-encryption.mjs');
      if(name==='request_assistant_profile_update')business.instructionsMarkdown=local.normalizeLocalAgentInstructionsMarkdown(business.instructionsMarkdown);
      const current=async()=>{await assertCurrent();await assertPass();};
      let customField=null,commentFiles=null,commentMentions=null,commentAttachmentLinks=[],secretRecipe=null,privateRecipeArguments=null;
      if(secretSkill){
        if(!object(privateSkillPreparation)||business.schemaVersion!==1||business.runIdentity!==undefined
          ||Object.keys(business).some(key=>!['schemaVersion','operation','parameters'].includes(key)))fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
        const prepared=privateSkillPreparation;
        await current();business.parameters=prepared.parameters;
        if(prepared.parameters?.encryptionFingerprint!==context.device.fingerprint)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
        if(!prepared.privateRuntime)return send({...args,parameters:prepared.parameters});
        const command=prepared.recipe;
        if(!object(command)||command.id!==business.parameters.skill.commandId||command.purpose!=='authenticate'
          ||command.fieldKey!==business.parameters.fieldKey||command.environmentVariable!==business.parameters.environmentVariable
          ||!Array.isArray(command.arguments))fail('ASSISTANT_SECRET_SKILL_COMMAND_DENIED');
        privateRecipeArguments=structuredClone(command.arguments);
        business.secretRecipe={commandId:command.id,bindingKey:command.bindingKey,fieldKey:command.fieldKey,
          environmentVariable:command.environmentVariable,command};
      }
      const binding=async(phase,wire,action)=>{
        await current();
        return crypto.signCompanyEncryptionRecord(context.device.privateKeys.signingPrivateKey,
          {protocol:'assistant-managed-content/v1',phase,companyId:pass.companyId,target,nativeTool:name,
            arguments:managedBusinessArguments(wire),...(action?{action}:{}),...(customField?{customField}:{}),...(commentFiles?{commentFiles}:{}),...(commentMentions?{commentMentions}:{}),...(secretRecipe?{secretRecipe}:{})});
      };
      const hydrate=async bundle=>{
        await current();
        if(!object(bundle)||bundle.companyId!==pass.companyId||bundle.recipientDeviceId!==context.runtime.device.id
          ||bundle.envelopeId!==context.runtime.envelope.id||bundle.scopeId!==context.runtime.scope.id
          ||bundle.scopeEpoch!==context.runtime.scope.epoch)fail('ASSISTANT_MCP_INVALID_RESPONSE');
        const selected=readAssistantEncryptedSnapshotBundle({schemaVersion:1,...bundle},context,pass.companyId);
        const value=await common.hydrateAgentCompanyEncryptedJson({value:selected.context,origin:identity.origin,token,
          companyEncryption:context,signal,resolvePayloads:async ids=>{
            await current();
            if(ids.some(id=>!selected.payloads.has(id)))fail('ASSISTANT_MCP_INVALID_RESPONSE');
            return {payloads:ids.map(id=>selected.payloads.get(id))};
          }});
        await current();return value;
      };
      const stage=async(protectedValue,{actionPreview=false,ownerActionContent}={})=>{
        const wire=Object.fromEntries(Object.entries(protectedValue.value).filter(([key])=>key!=='ownerDecisionId'));
        const action=actionPreview?{preview:true}:ownerActionContent?{content:ownerActionContent}:undefined;
        const preparation={nativeTool:name,arguments:wire,...(customField?{customField}:{}),...(commentFiles?{commentFiles}:{}),...(commentMentions?{commentMentions}:{}),...(secretRecipe?{secretRecipe}:{}),...(actionPreview?{actionPreview:true}:{}),
          ...(ownerActionContent?{ownerActionContent}:{}),signature:await binding('preparation',wire,action)};
        const request=async(origin,selectedToken,pathname,options)=>{
          await current();
          return requestPayloads(origin,selectedToken,pathname,{...options,managedTarget:target,assertPass:current,
            body:JSON.stringify({...JSON.parse(options.body),preparation})});
        };
        // Reuse native collision -> exact selected ciphertext -> local expected
        // plaintext equality. Never repeat the later business request here.
        await local.uploadLocalActionPayloads({origin:identity.origin,token,companyEncryption:context,
          payloads:protectedValue.payloads,expectedPayloadValues:protectedValue.expectedPayloadValues,signal,requestPayloads:request});
        if(actionPreview){
          const response=await request(context.requestOrigin,token,'/api/agent-workspaces/encryption/payloads',
            {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({companySlug:company.companySlug,
              writerDeviceId:context.runtime.device.id,payloads:[]}),signal});
          const bytes=await common.readBoundedResponseBuffer(response,3*1024*1024,'Assistant managed content');
          try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
          catch{fail('ASSISTANT_MCP_INVALID_RESPONSE');}finally{bytes.fill(0);}
        }
        return null;
      };
      if(business.acceptedFiles){
        const descriptors=[],links=[];
        for(const [ordinal,file]of business.acceptedFiles.entries()){
          // Select the exact own accepted Run with STRUCTURAL arguments only.
          // No original path/body/name enters this preparatory HTTP request.
          const selected={clientRequestId:business.clientRequestId,expectedTaskUpdatedAt:business.expectedTaskUpdatedAt};
          const definition={runId:file.runId,ordinal},action={commentFileDefinition:definition};
          const preparation={nativeTool:name,arguments:selected,commentFileDefinition:definition,
            signature:await binding('preparation',selected,action)};
          const response=await requestPayloads(context.requestOrigin,token,'/api/agent-workspaces/encryption/payloads',
            {method:'POST',headers:{'content-type':'application/json'},signal,managedTarget:target,assertPass:current,
              body:JSON.stringify({companySlug:company.companySlug,writerDeviceId:context.runtime.device.id,payloads:[],preparation})});
          const bytes=await common.readBoundedResponseBuffer(response,16*1024*1024,'Assistant accepted file manifest');let result;
          try{result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
          catch{fail('ASSISTANT_MCP_INVALID_RESPONSE');}finally{bytes.fill(0);}
          if(!object(result)||result.schemaVersion!==1||result.runId!==file.runId
            ||!UUID.test(result.workspaceId)||!HEAD.test(result.workspaceHead)||!UUID.test(result.projectionId)
            ||!UUID.test(result.manifestFileId)||!UUID.test(result.attachmentId)
            ||!Number.isSafeInteger(result.projectionFileCount)||result.projectionFileCount<1
            ||typeof result.ciphertextSha256!=='string'||!SHA256.test(result.ciphertextSha256)
            ||typeof result.ciphertextBase64!=='string'||result.ciphertextBase64.length>14*1024*1024
            ||typeof result.publicUrl!=='string')fail('ASSISTANT_MCP_INVALID_RESPONSE');
          let url;try{url=new URL(result.publicUrl);}catch{fail('ASSISTANT_MCP_INVALID_RESPONSE');}
          if(url.origin!==new URL(identity.origin).origin||url.search||url.hash
            ||!url.pathname.endsWith(`/attachments/${result.attachmentId}/download`))fail('ASSISTANT_MCP_INVALID_RESPONSE');
          const ciphertext=Buffer.from(result.ciphertextBase64,'base64');delete result.ciphertextBase64;let opened;
          try{
            await current();
            opened=await crypto.decryptFileFromCompanyContainerBytes({bytes:ciphertext,
              scopePrivateKey:context.scopePrivateEncryptionKey.privateKey,scopePrivateJwk:context.scopePrivateEncryptionKey.privateJwk,
              expectedCiphertextSha256:result.ciphertextSha256,maximumPlaintextBytes:8*1024*1024});
            const aad=opened.header?.aad;
            if(aad?.companyId!==pass.companyId||aad?.scopeId!==context.runtime.scope.id||aad?.scopeEpoch!==context.runtime.scope.epoch
              ||aad?.entityType!=='agent_workspace_browser_manifest'||aad?.entityId!==result.manifestFileId
              ||aad?.entityRevision!==1||aad?.schemaVersion!==1||aad?.purpose!=='file')fail('ASSISTANT_MCP_INVALID_RESPONSE');
            const manifest=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(opened.bytes));
            const [selectedFile]=local.selectEncryptedProposalFilesFromManifest({manifest,projectionId:result.projectionId,
              projectionFileCount:result.projectionFileCount,workspaceId:result.workspaceId,acceptedHead:result.workspaceHead,
              filePaths:[file.filePath]});
            descriptors.push({runId:file.runId,sourceFileId:selectedFile.sourceFileId,filePath:selectedFile.filePath,
              fileName:selectedFile.fileName,contentType:selectedFile.contentType});
            links.push({id:result.attachmentId,fileName:selectedFile.fileName,publicUrl:result.publicUrl});
            await current();
          }finally{ciphertext.fill(0);opened?.bytes.fill(0);}
        }
        const normalized=local.normalizeLocalActionRichTextInputs(business);
        if(normalized.bodyText!==undefined||normalized.bodyMarkdown!==undefined)fail('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
        commentAttachmentLinks=links;
        delete normalized.acceptedFiles;business={...normalized,encryptedFiles:descriptors};
      }
      if(name==='update_task_custom_field'){
        // Ask the SAME native preparation cell for one active field's OPEN
        // type/settings. Never send `value` (even malformed input) in this read.
        const selected={fieldId:business.fieldId,clientRequestId:business.clientRequestId,expectedTaskUpdatedAt:business.expectedTaskUpdatedAt};
        const preparation={nativeTool:name,arguments:selected,customFieldDefinition:true,
          signature:await binding('preparation',selected,{customFieldDefinition:true})};
        const response=await requestPayloads(context.requestOrigin,token,'/api/agent-workspaces/encryption/payloads',
          {method:'POST',headers:{'content-type':'application/json'},signal,managedTarget:target,assertPass:current,
            body:JSON.stringify({companySlug:company.companySlug,writerDeviceId:context.runtime.device.id,payloads:[],preparation})});
        const bytes=await common.readBoundedResponseBuffer(response,32768,'Assistant field definition');let result;
        try{result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{fail('ASSISTANT_MCP_INVALID_RESPONSE');}finally{bytes.fill(0);}
        const definition=result?.customField;
        if(result?.schemaVersion!==1||!object(definition)||definition.id!==business.fieldId||!UUID.test(definition.id)
          ||!['text','number','checkbox','date','select','user','group','user_or_group'].includes(definition.fieldType)
          ||typeof definition.updatedAt!=='string'||!Number.isFinite(Date.parse(definition.updatedAt))
          ||Object.keys(definition).some(key=>!['id','fieldType','updatedAt','optionIds'].includes(key))
          ||definition.fieldType==='select'&&(!Array.isArray(definition.optionIds)||definition.optionIds.length>200
            ||definition.optionIds.some(id=>typeof id!=='string'||!id||id.length>255))
          ||definition.fieldType!=='select'&&definition.optionIds!==undefined)fail('ASSISTANT_MCP_INVALID_RESPONSE');
        business.value=managedCustomFieldValue(definition,business.value);
        customField={id:definition.id,fieldType:definition.fieldType,updatedAt:definition.updatedAt};
        await current();
      }
      if(['create_comment','update_comment'].includes(name)){
        const selected={clientRequestId:business.clientRequestId,expectedTaskUpdatedAt:business.expectedTaskUpdatedAt,
          ...(name==='update_comment'?{commentId:business.commentId}:{})};
        const action={commentDefinition:true},preparation={nativeTool:name,arguments:selected,commentDefinition:true,
          signature:await binding('preparation',selected,action)};
        const response=await requestPayloads(context.requestOrigin,token,'/api/agent-workspaces/encryption/payloads',
          {method:'POST',headers:{'content-type':'application/json'},signal,managedTarget:target,assertPass:current,
            body:JSON.stringify({companySlug:company.companySlug,writerDeviceId:context.runtime.device.id,payloads:[],preparation})});
        const bytes=await common.readBoundedResponseBuffer(response,512*1024,'Assistant comment audience');let definition;
        try{definition=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
        catch{fail('ASSISTANT_MCP_INVALID_RESPONSE');}finally{bytes.fill(0);}
        const members=definition?.commentDefinition?.members,groupIds=definition?.commentDefinition?.groupIds;
        if(definition?.schemaVersion!==1||!Array.isArray(members)||members.length>5000
          ||!Array.isArray(groupIds)||groupIds.length>5000||groupIds.some(id=>!UUID.test(id))||new Set(groupIds).size!==groupIds.length
          ||members.some(member=>!object(member)||Object.keys(member).sort().join(',')!=='displayName,memberId,username'
            ||!UUID.test(member.memberId)||typeof member.username!=='string'||member.username.length>128
            ||typeof member.displayName!=='string'||member.displayName.length>1000)
          ||new Set(members.map(member=>member.memberId)).size!==members.length
          ||new Set(members.map(member=>member.username.toLowerCase())).size!==members.length)fail('ASSISTANT_MCP_INVALID_RESPONSE');
        business=local.normalizeLocalActionRichTextInputs(business);
        business.bodyJson=local.canonicalizeLocalProposalMentions(business.bodyJson,members);
        commentMentions=local.collectLocalTaskCommentMentions(business.bodyJson,{members,groupIds});
        await current();
      }
      // Keep the human publication order: canonicalize the actual message,
      // then append file links. A filename containing @username is not a ping.
      if(commentAttachmentLinks.length)business.bodyJson=local.appendLocalTaskCommentAttachmentLinks(business.bodyJson,commentAttachmentLinks);
      let operationMirror=null;
      const delegated=name==='execute_assistant_operation'?business:
        name==='request_assistant_action'&&business.operation==='execute_assistant_operation'?business.fields:null;
      if(delegated&&['upsert_registry_rows','archive_registry_rows','delete_workspace'].includes(delegated.operation)){
        // The shared protector needs current native column types/row locators
        // or a deletion title. Send only source coordinates, never business
        // prose, before reading this independently ACL-checked definition.
        const coordinates=Object.fromEntries(Object.entries(delegated.arguments)
          .filter(([key])=>['projectSlug','registrySlug','workspaceId'].includes(key)));
        let offset=0,expectedRegistryUpdatedAt;
        do{
          const args={operation:delegated.operation,arguments:coordinates,clientRequestId:business.clientRequestId,
            expectedTaskUpdatedAt:business.expectedTaskUpdatedAt,...(offset?{offset,expectedRegistryUpdatedAt}:{})};
          await current();
          const signature=await crypto.signCompanyEncryptionRecord(context.device.privateKeys.signingPrivateKey,
            {protocol:'assistant-managed-content/v1',phase:'preparation',companyId:pass.companyId,target,nativeTool:name,
              arguments:args,action:{operationDefinition:true}});
          const response=await requestPayloads(context.requestOrigin,token,'/api/agent-workspaces/encryption/payloads',{
            method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({companySlug:company.companySlug,
              writerDeviceId:context.runtime.device.id,payloads:[],preparation:{nativeTool:name,arguments:args,operationDefinition:true,signature}}),
            managedTarget:target,assertPass:current,signal});
          const bytes=await common.readBoundedResponseBuffer(response,3*1024*1024,'Assistant native operation definition');
          let bundle;try{bundle=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
          catch{fail('ASSISTANT_MCP_INVALID_RESPONSE');}finally{bytes.fill(0);}
          const definition=await hydrate(bundle),page=definition.operationDefinition;
          if(definition.schemaVersion!==1||!object(page))fail('ASSISTANT_MCP_INVALID_RESPONSE');
          if(!page.registryDocument){if(offset)fail('ASSISTANT_MCP_INVALID_RESPONSE');operationMirror=page;break;}
          const document=page.registryDocument;
          if(!object(document)||!Array.isArray(document.payload?.rows)||document.payload.rows.length>100
            ||typeof page.registryUpdatedAt!=='string'||!Number.isFinite(Date.parse(page.registryUpdatedAt))
            ||expectedRegistryUpdatedAt!==undefined&&expectedRegistryUpdatedAt!==page.registryUpdatedAt
            ||page.nextOffset!==null&&(!Number.isSafeInteger(page.nextOffset)||page.nextOffset!==offset+document.payload.rows.length
              ||page.nextOffset<=offset||page.nextOffset>=10000))fail('ASSISTANT_MCP_INVALID_RESPONSE');
          const sourceLocators=bundle.context?.operationDefinition?.registryRowLocators;
          if(!object(sourceLocators?.[document.id]))fail('ASSISTANT_MCP_INVALID_RESPONSE');
          if(!operationMirror){
            expectedRegistryUpdatedAt=page.registryUpdatedAt;
            operationMirror={...page,contextDocuments:[document],registryRowLocators:sourceLocators};
          }else{
            const first=operationMirror.contextDocuments[0];
            if(first.id!==document.id)fail('ASSISTANT_MCP_INVALID_RESPONSE');
            first.payload.rows.push(...document.payload.rows);
            Object.assign(operationMirror.registryRowLocators[document.id],sourceLocators[document.id]);
          }
          offset=page.nextOffset;
        }while(offset!==null);
        await current();
      }
      const readonly=secretMetadata||['get_assistant_owner_question','get_assistant_intake_context'].includes(name);
      let wire=business,action;
      if(!readonly){
        if(name==='request_assistant_action'&&business.operation==='create_private_secret'&&!assistantNeutralPrivateMetadata(business.fields)&&!assistantNeutralPrivateInput(business.fields)
          ||name==='request_assistant_action'&&business.operation==='create_company_secret'&&!assistantNeutralCompanySecret(business.fields))fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
        const protectedValue=await local.protectLocalActionArguments({nativeTool:name,arguments:business,companyEncryption:context,mirror:operationMirror,
          ...(customField?{customFieldTypeForId:id=>id===customField.id?customField.fieldType:null}:{})});
        // All new host metadata stays inside the ALREADY hidden envelope.
        // Older model-schema projectors know that envelope; a new root field
        // would otherwise expose a path-bearing input before their preflight.
        if(protectedValue.value.secretRecipe){secretRecipe=protectedValue.value.secretRecipe;delete protectedValue.value.secretRecipe;}
        if(protectedValue.value.encryptedFiles){
          commentFiles=protectedValue.value.encryptedFiles;
          delete protectedValue.value.encryptedFiles;
        }
        wire=protectedValue.value;
        if(name==='request_assistant_profile_update'){
          // The SAME native preparation/HPKE snapshot produces the exact
          // owner-visible preview. Only its question is sealed here; profile
          // leaves already use the common instructions/summary/reason codec.
          // The model cannot replace that preview or approve its publication.
          const preview=await stage(protectedValue,{actionPreview:true}),opened=await hydrate(preview);
          if(typeof opened.questionText!=='string'||Buffer.byteLength(opened.questionText,'utf8')>24576||!object(opened.snapshot))fail('ASSISTANT_MCP_INVALID_RESPONSE');
          const content=await local.protectLocalActionArguments({nativeTool:'request_assistant_action',companyEncryption:context,
            arguments:{clientRequestId:business.clientRequestId,encryptedAction:{questionText:opened.questionText,
              intentJson:{fields:Object.fromEntries(Object.entries(business).filter(([key])=>key!=='ownerDecisionId')),snapshot:opened.snapshot}}}});
          const ownerActionContent=content.value.encryptedAction;
          await stage({value:wire,payloads:content.payloads,expectedPayloadValues:content.expectedPayloadValues},{ownerActionContent});
          action={...ownerActionContent,snapshot:structuredClone(preview.context.snapshot)};
        }else if(name==='request_assistant_action'){
          const preview=await stage(protectedValue,{actionPreview:true}),opened=await hydrate(preview);
          if(typeof opened.questionText!=='string'||Buffer.byteLength(opened.questionText,'utf8')>16384||!object(opened.snapshot)||!Array.isArray(opened.requiredActions))fail('ASSISTANT_MCP_INVALID_RESPONSE');
          // Keep original native markers for final CAS. Only the owner-visible
          // preview and intent are hydrated and protected into this SAME store.
          const rawSnapshot=structuredClone(preview.context.snapshot);
          const content=await local.protectLocalActionArguments({nativeTool:name,companyEncryption:context,
            arguments:{clientRequestId:business.clientRequestId,encryptedAction:{questionText:opened.questionText,
              intentJson:{fields:business.fields,snapshot:opened.snapshot,reason:business.reason}}}});
          const ownerActionContent=content.value.encryptedAction;
          await stage({value:wire,payloads:content.payloads,expectedPayloadValues:content.expectedPayloadValues},{ownerActionContent});
          action={...ownerActionContent,snapshot:rawSnapshot};
        }else await stage(protectedValue);
      }
      const encryptedContent={schemaVersion:1,fingerprint:context.device.fingerprint,...(customField?{customField}:{}),...(commentFiles?{commentFiles}:{}),...(commentMentions?{commentMentions}:{}),...(secretRecipe?{secretRecipe}:{}),
        ...(!readonly?{signature:await binding('publication',wire,action)}:{}),...(action?{action}:{})};
      await current();
      const authority=Object.fromEntries(Object.entries(args).filter(([key])=>['taskPass','intakePass','runtimeSessionProof'].includes(key)));
      const result=await send({...authority,...wire,encryptedContent}); // exactly ONE domain invocation
      if(result?.isError===true)return result;
      if(secretRecipe){
        const value=structuredClone(result.structuredContent),action=value?.localAction,p=action?.parameters;
        if(value?.prepared!==true||action?.operation!=='secret_skill_run'||!object(p)||!UUID.test(p.grantId??'')
          ||action.runIdentity?.runId!==business.parameters.runId||p.fieldKey!==secretRecipe.fieldKey
          ||p.environmentVariable!==secretRecipe.environmentVariable||p.skill?.skillId!==business.parameters.skill.skillId
          ||p.skill.releaseId!==business.parameters.skill.releaseId||p.skill.companyId!==pass.companyId
          ||JSON.stringify(p.skill.arguments)!==JSON.stringify(secretRecipe.command))fail('ASSISTANT_MCP_INVALID_RESPONSE');
        // Native committed the exact cipher recipe/inventory into its grant.
        // Restore only the locally inspected original vector, then the SAME
        // grant/recipe/account/process adapter independently checks it again.
        p.skill.arguments=privateRecipeArguments;
        return {...result,content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
      }
      const terminal=result?.structuredContent?.managedEncryptedContent?.context?.state??result?.structuredContent?.state;
      if(name==='resolve_assistant_intake'&&['ignored','created','routed','waiting_owner','redirected','reply_pending'].includes(terminal))publicationTerminal=terminal;
      const bundle=result?.structuredContent?.managedEncryptedContent;
      if(skillArguments&&!bundle)fail('ASSISTANT_MCP_INVALID_RESPONSE');
      if(name==='get_assistant_intake_context'&&business.history!==undefined){
        // The managed history selector has a purely structural scoped bundle.
        // Refuse a plaintext substitute or unrelated company payloads before
        // the generic hydrator can inspect documents outside this page.
        if(!bundle||!Array.isArray(bundle.encryptedPayloads)||bundle.encryptedPayloads.length)fail('ASSISTANT_MCP_INVALID_RESPONSE');
        assertAssistantTelegramHistoryDescriptor(bundle.context,pass);
      }
      if(!bundle){await current();return result;}
      const value=await hydrate(bundle);
      if(skillArguments){
        // Hydration precedes the ordinary continuation validator and signed
        // skill policy/account/process engine. The encrypted adapter grants no
        // command permission, provider input or replay exception by itself.
        const action=value.localAction,parameters=action?.parameters;
        if(value.prepared!==true||action?.operation!=='skill_run'||!object(parameters)
          ||!Array.isArray(parameters.arguments)||parameters.arguments.length!==0
          ||!Array.isArray(parameters.encryptedArguments)||parameters.encryptedArguments.length>100
          ||parameters.encryptedArguments.some(value=>typeof value!=='string'||value.length>4096)
          ||JSON.stringify(parameters.encryptedArguments)!==JSON.stringify(originalSkillArguments))fail('ASSISTANT_MCP_INVALID_RESPONSE');
        action.parameters={...parameters,arguments:parameters.encryptedArguments};
        delete action.parameters.encryptedArguments;
      }

      if(name==='get_assistant_intake_context'&&business.history===undefined){
        const authority=value.creationAuthority;
        if(!object(authority)||authority.company?.id!==pass.companyId||!authority.instructions)fail('ASSISTANT_MCP_INVALID_RESPONSE');
        if(business.projectId!==undefined&&(business.projectId!==value.projectId
          ||value.kind!=='route_existing'&&!value.metadata))fail('ASSISTANT_MCP_INVALID_RESPONSE');
        if(value.metadata&&value.sourceRead?.projectId!=null&&value.sourceRead.projectId!==value.projectId)
          fail('ASSISTANT_MCP_INVALID_RESPONSE');
        const selectedCreation=value.kind!=='route_existing'&&value.metadata&&UUID.test(value.projectId??'')
          &&(business.projectId===value.projectId||value.sourceRead?.projectId===value.projectId);
        const scopedProjectId=value.kind==='route_existing'||selectedCreation?value.projectId:null;
        const selectedProject=scopedProjectId!==null?authority.projects?.find(row=>row.id===scopedProjectId):null;
        if(scopedProjectId!==null&&!selectedProject)fail('ASSISTANT_MCP_INVALID_RESPONSE');
        value.effectiveInstructions=local.buildLocalScopedEffectiveInstructions(authority,selectedProject);
        if(value.metadata){
          const project=authority.projects.find(row=>row.id===value.projectId);
          if(!project)fail('ASSISTANT_MCP_INVALID_RESPONSE');
          if(selectedCreation){
            // The native explicit/configured project read has one complete
            // selected-project authority at the top. Creator data is nested
            // within that SAME read; no second compiled rule/JSON copy and no
            // loss of project-specific rules. Company questions stay company
            // scoped; legacy unselected metadata retains its old projection.
            const {effectiveInstructions:_instructions,...core}=value.metadata.structuredContent;
            value.metadata={...value.metadata,structuredContent:core,content:[]};
          }else{
            value.metadata.structuredContent.effectiveInstructions=local.buildLocalScopedEffectiveInstructions(authority,project);
            value.metadata.content=[{type:'text',text:JSON.stringify(value.metadata.structuredContent)}];
          }
        }
        delete value.creationAuthority;
      }
      return {...result,content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
    }});
};

/** Internal composition of native Workspace transport. Device credentials
 * are resolved from the existing private slot through a callback, never a
 * model-visible getter or a human-token fallback. */
export const createAssistantWorkspaceProfile = async ({identity,client,store,host,lockDirectory,
  sourceReads=null,encryptedTaskRead=null,encryptedCompanyContext=null,sourceAttachment=null,sourceWorkspaceFile=null,sourceRegistryDocument=null,encryptedInspection=null,encryptedSkillRead=null,workspaceRun=null,materialWorkspaceId=null,secretBrowserFill=null,secretGeneration=null,secretSkill=null,remoteMcp=null,skillAccountSetup=null,readRetiredProviderEffects=null,lock=withRuntimeStateLock,now=Date.now}) => {
  const uuid=UUID, same=(left,right)=>JSON.stringify(left)===JSON.stringify(right);
  const {runtimeHookSignal}=await import('./trelio-hook-private-session.mjs');
  const invocationSignal=runtimeHookSignal();
  const nativePrefix='/api/agent-workspaces', assistantPrefix='/api/digital-assistants/runtime/workspace';
  const withCredential=async action=>action(await loadAssistantDeviceCredential({...identity,store}));
  if(!identity || !uuid.test(identity.assistantId??'') || !uuid.test(identity.deviceId??'')
    || !path.isAbsolute(lockDirectory??'') || !host || !client || !store) fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  let baseManifestSelection=null;
  let origin;try{origin=new URL(identity.origin);}catch{fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');}
  if(origin.protocol!=='https:' || origin.origin!==identity.origin || origin.username || origin.password) fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  const expectedIdentity=Object.freeze({schemaVersion:1,origin:identity.origin,assistantId:identity.assistantId,deviceId:identity.deviceId});
  const pass=validateAssistantActivePass(await host.readActivePass(),identity);
  // This descriptor comes only from the SAME authenticated company-view
  // attachment handler. A source read never substitutes its task into `pass`.
  const sourceAttachmentSelection=sourceAttachment===null?null:sourceAttachment.schemaVersion===2
    ?await validateAssistantEncryptedAttachment(sourceAttachment,identity.origin)
    :validateAssistantPlainAttachment(sourceAttachment);
  if(sourceAttachmentSelection?.companyId&&sourceAttachmentSelection.companyId!==pass.companyId)
    fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  const plainSourceFile=sourceWorkspaceFile===null?null:Object.freeze(
    (await import('./trelio-workspace-files.mjs')).validateWorkspaceFileLocator(sourceWorkspaceFile));
  const registryFile=sourceRegistryDocument===null?null:validateAssistantRegistryDocument(sourceRegistryDocument);
  if(registryFile&&registryFile.companyId!==pass.companyId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  const ownerReadOrigin=pass.kind==='source_intake';
  const locator=ownerReadOrigin?{kind:'source_intake',companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId}
    :{companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId};
  // This descriptor comes only from the authenticated native MCP result. It
  // scopes ONE invocation of the shared reader, not a reusable company route.
  const encryptedRead=encryptedTaskRead===null?null:await validateAssistantEncryptedTaskRead({
    descriptor:encryptedTaskRead,identity,pass});
  const companyRead=encryptedCompanyContext===null?null:await validateAssistantEncryptedCompanyRead({
    descriptor:encryptedCompanyContext,identity,pass});
  // The signed retired outcome names one already accepted Workspace and
  // head. Only that selector may reach the ordinary encrypted material reader.
  // Draft/read-only retirement and arbitrary caller IDs remain denied here.
  const retiredMaterial=pass.retiredPass?.outcome?.workspaceId===materialWorkspaceId
    ?pass.retiredPass.outcome:null;
  if(pass.retiredReconcile && [sourceReads,encryptedCompanyContext,sourceAttachment,sourceWorkspaceFile,sourceRegistryDocument,
    secretBrowserFill,secretGeneration,secretSkill,remoteMcp,skillAccountSetup].some(Boolean))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  if(pass.retiredPass && ([sourceReads,encryptedCompanyContext,sourceAttachment,sourceWorkspaceFile,sourceRegistryDocument,
    encryptedInspection,encryptedSkillRead,secretBrowserFill,secretGeneration,secretSkill,remoteMcp,skillAccountSetup]
    .some(Boolean) || materialWorkspaceId!==null&&!retiredMaterial
    || workspaceRun && (workspaceRun.workspaceId!==pass.retiredPass.run?.workspaceId
      ||workspaceRun.runId!==pass.retiredPass.run?.runId))) fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  // An intake may compose only this shared READ cell (or privacy metadata
  // preflight). It never inherits the task profile's skill/Secret/Run routes.
  if(ownerReadOrigin && (pass.intakeKind==='route_existing' || [sourceReads,encryptedTaskRead,sourceAttachment,
    sourceRegistryDocument,encryptedInspection,encryptedSkillRead,workspaceRun,materialWorkspaceId,
    secretBrowserFill,secretGeneration,secretSkill,remoteMcp,skillAccountSetup].some(Boolean)))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  // A native plan narrows this invocation to ONE prepared private grant.
  // Structural IDs alone do not authorize it: every HTTP request still repeats
  // the native grant/holder/pass/device/Run checks before value delivery.
  let privateFill=null;
  if(secretBrowserFill!==null){
    if(!object(secretBrowserFill)||!['grantId,runId,workspaceId','grantId,observation,observedFrameSha256,runId,workspaceId']
      .includes(Object.keys(secretBrowserFill).sort().join(','))
      ||['grantId','runId','workspaceId'].some(key=>!uuid.test(secretBrowserFill[key]??'')))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
    const {observation,observedFrameSha256,...ids}=secretBrowserFill;
    if(Object.hasOwn(secretBrowserFill,'observation')){
      if(typeof observedFrameSha256!=='string'||!/^[a-f0-9]{64}$/u.test(observedFrameSha256))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      const {normalizeAssistantManagedVisualObservation}=await import('./trelio-visual-session.mjs');
      privateFill=Object.freeze({...ids,observedFrameSha256,observation:Object.freeze(normalizeAssistantManagedVisualObservation(observation))});
    }else privateFill=Object.freeze(ids);
  }
  const companyGeneration=secretGeneration?.holder==='company';
  const privateInput=secretGeneration?.holder==='assistant';
  const newCreation=companyGeneration||privateInput;
  if(secretGeneration!==null && (!object(secretGeneration)
    || (newCreation?Object.keys(secretGeneration).sort().join(',')!=='clientRequestId,expectedTaskUpdatedAt,holder,ownerDecisionId,plan,runId,workspaceId'
      ||!(companyGeneration?assistantNeutralCompanySecret:assistantNeutralPrivateInput)(secretGeneration.plan)||secretGeneration.plan.runId!==secretGeneration.runId
      :Object.keys(secretGeneration).filter(key=>key!=='neutralPlan').sort().join(',')!=='clientRequestId,expectedTaskUpdatedAt,ownerDecisionId,runId,workspaceId')
    || ['clientRequestId','ownerDecisionId','runId','workspaceId'].some(key=>!uuid.test(secretGeneration[key]??''))
    || typeof secretGeneration.expectedTaskUpdatedAt!=='string' || !Number.isFinite(Date.parse(secretGeneration.expectedTaskUpdatedAt))
    ||secretGeneration.neutralPlan!==undefined&&!assistantNeutralPrivateMetadata({metadataMode:'neutral',runId:secretGeneration.runId,...secretGeneration.neutralPlan})))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  const privateGeneration=secretGeneration===null?null:Object.freeze({...secretGeneration});
  let selectedCompanySecretId=null;
  if(secretSkill!==null && (!object(secretSkill)
    || Object.keys(secretSkill).sort().join(',')!=='companySlug,environmentVariable,fieldKey,grantId,runId,skill,workspaceId'
    || !/^[a-z0-9][a-z0-9_-]{0,159}$/u.test(secretSkill.companySlug??'')
    || ['grantId','runId','workspaceId'].some(key=>!uuid.test(secretSkill[key]??''))
    || !/^[a-z][a-z0-9_]{0,63}$/u.test(secretSkill.fieldKey??'')
    || !/^TRELIO_[A-Z0-9_]{1,100}$/u.test(secretSkill.environmentVariable??'')
    || !object(secretSkill.skill)))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  const privateSkill=secretSkill===null?null:structuredClone(secretSkill);
  if(privateSkill){
    const {buildTrelioWorkspaceActionInvocation}=await import('./trelio-local-context.mjs');
    buildTrelioWorkspaceActionInvocation({schemaVersion:1,operation:'skill_run',parameters:privateSkill.skill});
    if(privateSkill.skill.companyId!==pass.companyId)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
    Object.freeze(privateSkill.skill.arguments);Object.freeze(privateSkill.skill);Object.freeze(privateSkill);
  }
  const accountSetup=skillAccountSetup===null?null:Object.freeze(normalizeAssistantSkillAccountSetupPlan(skillAccountSetup));
  if(accountSetup&&accountSetup.companyId!==pass.companyId)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  const setupStarted=performance.now();let setupBudget=accountSetup?.maximumDurationMs??0;
  let setupCommand=null,setupCreationUsed=false,setupProcessUsed=false,setupLeaseExpiresAt=0;
  const setupRemaining=()=>Math.floor(Math.min(setupBudget-(performance.now()-setupStarted),setupLeaseExpiresAt-now()));
  const skillRead=encryptedSkillRead===null?(accountSetup?validateAssistantEncryptedSkillRead({schemaVersion:1,nativeTool:'get_agent_skill',
    companyId:accountSetup.companyId,projectId:accountSetup.projectId,skillId:accountSetup.skillId,releaseId:accountSetup.releaseId,
    arguments:{sections:['instructions','execution']}},pass):null):validateAssistantEncryptedSkillRead(encryptedSkillRead,pass);
  let inspection=encryptedInspection===null?null:await validateAssistantEncryptedInspection({descriptor:encryptedInspection,identity,pass});
  if(materialWorkspaceId!==null && !uuid.test(materialWorkspaceId??''))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  if(workspaceRun!==null && (!object(workspaceRun) || Object.keys(workspaceRun).sort().join(',')!=='runId,workspaceId'
    || Object.values(workspaceRun).some(value=>!uuid.test(value??''))))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  const explicitRun=workspaceRun===null?null:Object.freeze({...workspaceRun});
  const privateRun=privateSkill??privateFill??privateGeneration;
  const ownRun=explicitRun??(privateRun?Object.freeze({runId:privateRun.runId,workspaceId:privateRun.workspaceId}):null);
  if([privateFill,privateGeneration,privateSkill,encryptedRead,companyRead,sourceAttachmentSelection,plainSourceFile,registryFile,inspection,explicitRun,materialWorkspaceId,skillRead].filter(Boolean).length>1
    || companyRead && (sourceReads || remoteMcp || skillAccountSetup))
    fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  let managedEncryptionDevice=null,inspectionEncryption=null,inspectionPayloads=null,encryptedSkillCompany=null,skillFingerprint=null;
  let lifecycle=null,lifecycleEncryption=null,attachmentSelection=null,attachmentEncryption=null;
  let companyReadEncryption=null;
  // Ciphertext belongs to ONE validated native response, not to the lifetime
  // of a company sync. A complete mirror can visit more than 4096 entities
  // across many individually bounded responses. Weak keys let a consumed raw
  // snapshot and its selected ciphertext die together, without a company-wide
  // ID resolver/cache or a second copy of the full company in RAM.
  const companyReadSnapshots=new WeakMap();
  const assertIdentity=async()=>{
    const current=await host.readIdentity();
    if(!same(current,expectedIdentity) || !same(validateAssistantActivePass(await host.readActivePass(),identity),pass)) fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  };
  const paceCompanyRead=companyRead?createAssistantCompanyReadPacer():null;
  const assertLivePass=async signal=>{
    // Some common managed callbacks omit a separate signal argument;
    // their wait/native read still belongs to this exact private invocation.
    signal??=invocationSignal;
    // Wait BEFORE identity/private/native observations, never reuse an earlier
    // success after a queued interval. The server still makes the final native
    // decision independently for the exact content request and recipient.
    if(paceCompanyRead)await paceCompanyRead(signal);
    await assertIdentity();
    const live=ownerReadOrigin?await client.readSourceIntake({companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId},signal)
      :await client.readTaskPass(locator,signal);
    if(!matchesAssistantPassProfile(pass,live)
      || !pass.retiredPass && (live.state!=='leased'||Date.parse(live.leaseExpiresAt)<=now())
      ||live.threadId!==pass.threadId
      ||(ownerReadOrigin?live.kind==='route_existing'||live.eventId!==pass.eventId||live.sourceRevision!==pass.sourceRevision
        ||(companyRead||plainSourceFile)&&(!live.ownerPrivateRead||!live.readConfirmed)
        :['passId','deliveryId','bindingId','bindingRevision'].some(key=>live[key]!==pass[key]))
      || !Number.isFinite(Date.parse(live.leaseExpiresAt))) fail('ASSISTANT_PASS_REVIEW_REQUIRED');
    if(accountSetup)setupLeaseExpiresAt=setupLeaseExpiresAt?Math.min(setupLeaseExpiresAt,Date.parse(live.leaseExpiresAt)):Date.parse(live.leaseExpiresAt);
  };
  // The same protected slot identifies the browser owner during both the
  // value-free observation and the actual preflight. A replaced or ended
  // registration cannot move a grant to an unrelated execution.
  const readBrowserRuntimeSession=async()=>{
    const record=await store.get({origin:identity.origin,kind:'runtime',id:pass.passId});
    if(!record || record.pending || record.ended || record.threadId!==pass.threadId
      || !uuid.test(record.state?.runtimeSessionId??'') || !(Date.parse(record.state.expiresAt)>now()))
      fail('ASSISTANT_RUNTIME_SESSION_INVALID');
    return record.state.runtimeSessionId;
  };
  await assertIdentity();
  // This opaque handle cannot reveal a credential through native metadata or
  // an accidental caller serialization. Only prepareRequest resolves auth.
  const outgoingRoutes=createAssistantOutgoingConversationObserver({identity,client,host,now});
  const handle=Object.freeze(Object.create(null));
  const prepareCompanyContextRead=async signal=>{
    if(!companyRead)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
    await assertLivePass(signal);
    const common=await import('./trelio-workspace.mjs');
    const opened=await common.ensureCompanyEncryptionContext({origin:identity.origin,requestOrigin:companyRead.requestOrigin,token:handle,
      company:{id:pass.companyId,slug:companyRead.companySlug},collectEncryptionKey:async()=>fail('ASSISTANT_WORKSPACE_PROFILE_DENIED')});
    if(!opened || opened.runtime.company.id!==pass.companyId || opened.runtime.viewer?.userId!==identity.assistantId
      || opened.runtime.device?.fingerprint!==managedEncryptionDevice?.fingerprint || opened.runtime.accessState!=='ready')
      fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    if(companyReadEncryption && (opened.runtime.envelope?.id!==companyReadEncryption.runtime.envelope?.id
      || opened.runtime.device.id!==companyReadEncryption.runtime.device.id || opened.runtime.scope.id!==companyReadEncryption.runtime.scope.id
      || opened.runtime.scope.epoch!==companyReadEncryption.runtime.scope.epoch))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    companyReadEncryption=opened;
    await assertLivePass(signal);return opened;
  };
  const assertPlainSourceFileRead=async(company,signal)=>{
    if(!plainSourceFile&&!registryFile&&sourceAttachmentSelection?.schemaVersion!==1||company&&company.id!==pass.companyId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    await assertLivePass(signal);
    const current=await readAssistantCompanyContentMode({identity,host,client,signal});
    if(current.encryptionState!=='plain')fail('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
    return true;
  };
  return Object.freeze({
    kind:'digital_assistant',
    ...(pass.retiredReconcile?{retiredReconcile:pass.retiredReconcile}:{}),
    ...(pass.retiredScheduled?{retiredScheduled:pass.retiredScheduled}:{}),
    async claimScheduledTelegramReport(report,account,verifyCurrent,signal){
      if(!pass.retiredScheduled||!account?.id)fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
      await assertLivePass(signal);
      const [{openAssistantDatabase},{createAssistantInbox,readAssistantScheduledProviderSource},
        {resolveWorkspaceBridgeConfigDirectory},{readAssistantCodexDelivery}]=await Promise.all([
        import('./trelio-assistant-private.mjs'),import('./trelio-assistant-inbox.mjs'),
        import('./trelio-workspace.mjs'),import('./trelio-assistant-codex.mjs'),
      ]);
      const directory=path.join(host.configurationDirectory??resolveWorkspaceBridgeConfigDirectory(),
        'digital-assistants','runtime',identity.assistantId.toLowerCase(),identity.deviceId.toLowerCase());
      const opened=await openAssistantDatabase(directory,{readOnly:true});
      let source;
      try{source=readAssistantScheduledProviderSource(opened.database,pass);}
      finally{await opened.close();}
      const {threadId,deliveryId,...retiredProviderEffects}=source;
      const previous=await (readRetiredProviderEffects??readAssistantCodexDelivery)(threadId,deliveryId,{signal,retiredProviderEffects});
      // An origin records where the browser was used, not what it did. Only
      // already witnessed signed reads are excluded by the history projector.
      // Unclassified browser work leaves the old fence in place.
      if(previous.state!=='provider_effects_observed'||previous.effects.skills.length
        ||previous.effects.browserOrigins.length)
        fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
      const requestHash=createHash('sha256').update(JSON.stringify([account.id,account.providerRef,report])).digest('hex');
      await verifyCurrent();
      await assertLivePass(signal);
      const journal=await openAssistantDatabase(directory);
      try{
        // The provider receipt is per account. Keep the account, destination
        // and body fixed at the host before the first subprocess too, so a
        // follow-up cannot bypass that receipt through a different account.
        createAssistantInbox({database:journal.database}).claimScheduledReport(pass,{
          operationId:report.operationId,requestHash,
        });
      }finally{await journal.close();}
    },
    async prepareAttachmentRead(value){
      if([privateFill,privateGeneration,privateSkill,encryptedRead,inspection,ownRun,materialWorkspaceId,skillRead].some(Boolean))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      const selected=await validateAssistantEncryptedAttachment(value,identity.origin);
      if(selected.companyId!==pass.companyId||(selected.knowledgePageId ? selected.knowledgePageId!==sourceAttachmentSelection?.knowledgePageId : selected.taskId!==(sourceAttachmentSelection?.taskId??pass.taskId))
        ||sourceAttachmentSelection&&JSON.stringify(selected)!==JSON.stringify(sourceAttachmentSelection))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      if(attachmentSelection&&JSON.stringify(attachmentSelection)!==JSON.stringify(selected))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      attachmentSelection=selected;await assertLivePass();
      const common=await import('./trelio-workspace.mjs');
      const opened=await common.ensureCompanyEncryptionContext({origin:identity.origin,requestOrigin:selected.requestOrigin,token:handle,
        company:{id:pass.companyId,slug:selected.companySlug},collectEncryptionKey:async()=>fail('ASSISTANT_WORKSPACE_PROFILE_DENIED')});
      if(!opened?.metadata?.enabled||opened.runtime.company.id!==pass.companyId||opened.runtime.viewer.userId!==identity.assistantId
        ||opened.runtime.scope.id!==selected.aad.scopeId||opened.runtime.scope.epoch!==selected.aad.scopeEpoch)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      if(attachmentEncryption&&(opened.runtime.device.id!==attachmentEncryption.runtime.device.id
        ||opened.runtime.envelope.id!==attachmentEncryption.runtime.envelope.id))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      await assertLivePass();attachmentEncryption=opened;return opened;
    },
    encryptedTaskRead:encryptedRead,
    companyEncryptionUserId:identity.assistantId,
    resolveCompanyContextMirrorDirectory(configDirectory){
      configDirectory=host.configurationDirectory??configDirectory;
      if(!companyRead || !path.isAbsolute(configDirectory??''))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      // The SAME mirror adds its normal origin/company hash and encrypts every
      // generation. Only its root changes: no human mirror/account/session is
      // adopted, even when the managed device runs as that same OS user.
      return path.join(configDirectory,'digital-assistants','runtime',identity.assistantId,identity.deviceId,'company-context-mirrors');
    },
    prepareCompanyContextRead,
    inheritCompanyEncryptedSnapshot(source,projection){
      if(!companyRead)return;
      const payloads=companyReadSnapshots.get(source);
      if(!payloads || !object(projection) || companyReadSnapshots.has(projection))
        fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      // The common mirror makes a few field-only projections before hydration.
      // Only host code holding the actual decoded response can bind them to
      // that SAME selected bundle; serialization/cloning never transfers it.
      companyReadSnapshots.set(projection,payloads);
    },
    assertCompanyContextCurrent:companyRead?prepareCompanyContextRead:plainSourceFile||registryFile||sourceAttachmentSelection?.schemaVersion===1?signal=>assertPlainSourceFileRead(null,signal):undefined,
    assertPlainSourceFileRead:plainSourceFile?assertPlainSourceFileRead:undefined,
    canReadCompanyContextExact(name){
      return companyRead?.nativeTool===name&&(name==='get_company_custom_menu'||assistantCompanyContextExactReadTools().includes(name));
    },
    async readCompanyContextExact({nativeTool,input,signal}){
      // A fresh exact context fetch additionally reads its source authority
      // through this SAME canonical read-only callback. The native endpoint
      // repeats project/company ACL; no other internal tool/writer is opened.
      const sourceAuthority=companyRead?.nativeTool==='fetch'&&nativeTool==='get_agent_instructions';
      if(!companyReadEncryption||companyRead.nativeTool!==nativeTool&&!sourceAuthority
        ||!(nativeTool==='get_company_custom_menu'||assistantCompanyContextExactReadTools().includes(nativeTool)))
        fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      const common=await import('./trelio-workspace.mjs');
      const {companySlug:_company,...coordinates}=input;
      const args={...coordinates,...(['list_task_connections','get_meeting_source'].includes(nativeTool)?{}:{companySlug:companyRead.companySlug})};
      let response;
      if(nativeTool==='get_company_custom_menu'){
        if(Object.keys(args).join(',')!=='companySlug'||args.companySlug!==companyRead.companySlug)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        response=await common.request(companyRead.requestOrigin,handle,
          `/api/agent-workspaces/company-context/${encodeURIComponent(companyRead.companySlug)}/menu`,{signal});
      }else{
        assistantCompanyContextExactReadArguments(nativeTool,args,companyRead.companySlug);
        response=await common.request(companyRead.requestOrigin,handle,
          `/api/agent-workspaces/company-context/${encodeURIComponent(companyRead.companySlug)}/reads/${nativeTool}`,
          {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({arguments:args}),signal});
      }
      const raw=await common.readJsonResponse(response);
      const hydrated=await common.hydrateAgentCompanyEncryptedJson({value:raw,origin:identity.origin,token:handle,
        companyEncryption:companyReadEncryption,signal});
      await assertLivePass(signal);return hydrated;
    },
    async readCompanyContentMode(signal){
      return (await readAssistantCompanyContentMode({identity,host,client,signal})).encryptionState;
    },
    async prepareSkillAccountSetupArguments(parameters,signal){
      const selected=normalizeAssistantSkillAccountSetupParameters(parameters);
      await assertLivePass(signal);
      if((await readAssistantCompanyContentMode({identity,host,client,signal})).encryptionState==='plain')return selected;
      const stored=await store.get({origin:identity.origin,kind:'company_encryption',id:pass.companyId,deviceId:identity.deviceId});
      if(stored?.assistantId!==identity.assistantId||stored.deviceId!==identity.deviceId||stored.companyId!==pass.companyId
        ||!/^[A-Za-z0-9_-]{40,128}$/u.test(stored.record?.fingerprint??''))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      await assertLivePass(signal);return {...selected,encryptionFingerprint:stored.record.fingerprint};
    },
    async readHumanInputSkillSetupCommand(common){
      await assertLivePass();
      if(!accountSetup||setupCommand||setupRemaining()<1000)fail('ASSISTANT_SKILL_SETUP_REQUIRED');
      const inspected=await inspectAssistantSkillAccountSetupForOwner({origin:identity.origin,companyId:pass.companyId,
        fields:{skillId:accountSetup.skillId,projectId:accountSetup.projectId,releaseId:accountSetup.releaseId,
          accountId:accountSetup.accountId,commandId:accountSetup.commandId},common});
      if(inspected.artifactId!==accountSetup.artifactId||inspected.packageSha256!==accountSetup.packageSha256
        ||accountSetup.arguments&&accountSetup.maximumDurationMs>(inspected.command.maximumDurationMs??600000)
        ||accountSetup.arguments&&JSON.stringify(accountSetup.arguments)!==JSON.stringify(inspected.command.arguments))fail('ASSISTANT_SKILL_SETUP_REQUIRED');
      if(accountSetup.inspectedCommand&&common.parseAgentEncryptedContentReference(accountSetup.inspectedCommand)?.field!=='skill_setup_command_json')
        fail('ASSISTANT_SKILL_SETUP_REQUIRED');
      setupBudget=Math.min(setupBudget,inspected.command.maximumDurationMs??600000);
      setupCommand=Object.freeze({...inspected.command,arguments:Object.freeze([...inspected.command.arguments])});
      const record=await store.get({origin:identity.origin,kind:'runtime',id:pass.passId});
      if(record?.ended||!UUID.test(record?.state?.runtimeSessionId??''))fail('ASSISTANT_WORKSPACE_SESSION_REQUIRED');
      await assertLivePass();
      return {...accountSetup,arguments:[...setupCommand.arguments],runtimeSessionId:record.state.runtimeSessionId};
    },
    async prepareHumanInputSkillSetupAccount({artifact,runtimeDirectory,executionContext,humanInputCommand}){
      if(!accountSetup||!setupCommand||!same(setupCommand,humanInputCommand)||setupCreationUsed
        ||artifact.id!==accountSetup.artifactId||executionContext.companyId!==accountSetup.companyId
        ||executionContext.localIdentity?.memberId!==accountSetup.memberId
        ||(executionContext.localIdentity?.connectionId??null)!==accountSetup.connectionId)fail('ASSISTANT_SKILL_SETUP_REQUIRED');
      await assertLivePass();
      const common=await import('./trelio-workspace.mjs');
      const prepare=async runtimeArguments=>{
        let output;const result=await common.prepareSkillAccount({origin:identity.origin,artifact,runtimeDirectory,executionContext,
          runtimeArguments,output:value=>{if(output)fail('ASSISTANT_SKILL_SETUP_REQUIRED');output=value;}});
        if(!result.handled||!output?.ok||!Number.isSafeInteger(output.revision)||!Array.isArray(output.accounts))fail('ASSISTANT_SKILL_SETUP_REQUIRED');
        await assertLivePass();return output;
      };
      const listed=await prepare(['account','list']);
      if(listed.accounts.some(row=>row.id===accountSetup.accountId&&row.bound===true)){
        // A new exact owner approval may reopen this device/company's already
        // bound managed account. Hidden/unbound and human entries never appear
        // here; no rebind, import, metadata rewrite or duplicate is attempted.
        setupCreationUsed=true;return;
      }
      // Creation remains the SAME atomic catalogue intent. A pre-existing
      // human/unbound entry or different native request is never adopted.
      const created=await prepare(['account','create','--id',accountSetup.accountId,'--name',accountSetup.skillId,
        '--expected-revision',String(listed.revision)]);
      if(created.id!==accountSetup.accountId||!created.accounts.some(row=>row.id===accountSetup.accountId&&row.bound))fail('ASSISTANT_SKILL_SETUP_REQUIRED');
    },
    async authorizeAccountCreation(command,context){
      await assertLivePass();
      if(!accountSetup||!setupCommand||setupCreationUsed||setupProcessUsed||setupRemaining()<1000
        ||command.operation!=='create'||command.id!==accountSetup.accountId||command.name!==accountSetup.skillId||(command.comment??'')!==''
        ||context.companyId!==accountSetup.companyId||(context.projectId??null)!==accountSetup.projectId||context.skillId!==accountSetup.skillId
        ||context.memberId!==accountSetup.memberId||(context.connectionId??null)!==accountSetup.connectionId)fail('ASSISTANT_SKILL_SETUP_REQUIRED');
      setupCreationUsed=true;return Object.freeze({creationRequestId:accountSetup.requestId});
    },
    async authorizeHumanInputSkillSetup({artifact,executionContext,runtimeArguments}){
      await assertLivePass();
      if(!accountSetup||!setupCommand||!setupCreationUsed||setupProcessUsed||setupRemaining()<1000
        ||artifact.id!==accountSetup.artifactId||executionContext.releaseId!==accountSetup.releaseId
        ||executionContext.account?.id!==accountSetup.accountId||executionContext.localIdentity?.memberId!==accountSetup.memberId
        ||JSON.stringify(runtimeArguments)!==JSON.stringify(setupCommand.arguments))fail('ASSISTANT_SKILL_SETUP_REQUIRED');
      setupProcessUsed=true;return setupRemaining();
    },
    async assertHumanInputSkillSetupCurrent(){
      await assertLivePass();
      if(!accountSetup||!setupProcessUsed||setupRemaining()<1000)fail('ASSISTANT_SKILL_SETUP_REQUIRED');
    },
    async prepareSkillConsentArguments(parameters,signal){
      const selected=normalizeAssistantSkillConsentParameters(parameters);
      await assertLivePass(signal);
      const stored=await store.get({origin:identity.origin,kind:'company_encryption',id:pass.companyId,deviceId:identity.deviceId});
      if(stored?.assistantId!==identity.assistantId||stored.deviceId!==identity.deviceId||stored.companyId!==pass.companyId
        ||!/^[A-Za-z0-9_-]{40,128}$/u.test(stored.record?.fingerprint??''))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      await assertLivePass(signal);
      return {...selected,encryptionFingerprint:stored.record.fingerprint};
    },
    async preparePrivateSkillArguments(parameters,signal,{inspectRecipe=false}={}){
      // No provider argv is sent to obtain a native refusal. Only an existing
      // signed command ID and public structural refs can reach encrypted MCP;
      // the native parser expands its immutable public recipe afterwards.
      if(!object(parameters)||Object.keys(parameters).sort().join(',')!=='environmentVariable,fieldKey,runId,secretId,skill'
        ||!uuid.test(parameters.secretId??'')||!uuid.test(parameters.runId??'')
        ||!/^[a-z][a-z0-9_]{0,63}$/u.test(parameters.fieldKey??'')
        ||!/^TRELIO_[A-Z0-9_]{1,100}$/u.test(parameters.environmentVariable??'')||!object(parameters.skill))fail('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
      const skill=parameters.skill,keys=Object.keys(skill).sort().join(',');
      if(!['commandId,companyId,projectId,releaseId,runtimeSessionId,skillId','commandId,companyId,releaseId,runtimeSessionId,skillId'].includes(keys)
        ||skill.companyId!==pass.companyId||!uuid.test(skill.releaseId??'')||!uuid.test(skill.runtimeSessionId??'')
        ||skill.projectId!==undefined&&!uuid.test(skill.projectId??'')||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(skill.skillId??'')
        ||skill.skillId.length>120||!/^[a-z][a-z0-9-]{0,47}$/u.test(skill.commandId??''))fail('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
      await assertLivePass(signal);
      const stored=await store.get({origin:identity.origin,kind:'company_encryption',id:pass.companyId,deviceId:identity.deviceId});
      if(stored?.assistantId!==identity.assistantId||stored.deviceId!==identity.deviceId||stored.companyId!==pass.companyId
        ||!/^[A-Za-z0-9_-]{40,128}$/u.test(stored.record?.fingerprint??''))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      await assertLivePass(signal);
      const selected={...structuredClone(parameters),encryptionFingerprint:stored.record.fingerprint};
      if(!inspectRecipe)return selected;
      const inspected=await inspectAssistantPrivateSkillRecipe({origin:identity.origin,parameters,signal});
      await assertLivePass(signal);
      return {parameters:selected,...inspected};
    },
    async preparePrivateBrowserArguments(args,signal,{encrypted=true}={}){
      const crypto=await import('./trelio-company-encryption.mjs');
      const {resolveAssistantCompanyEncryptionDevice}=await import('./trelio-assistant-private.mjs');
      const current=()=>assertLivePass(signal);
      let normalized;
      try{normalized=await normalizeAssistantPrivateBrowserArguments(args);}
      catch(error){
        // Only preparation has a model-authored plan and the new schema hint.
        // Preserve the existing fill refusal: a returned one-use action must
        // never be repaired or replayed through preparation's recovery path.
        if(args.operation==='secret_browser_fill'&&isAssistantBrowserPlanInputError(error))fail('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
        throw error;
      }
      const {selected,first,observation}=normalized;
      await current();
      if(observation){
        if(ownerReadOrigin)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
        const runtimeSessionId=await readBrowserRuntimeSession();
        const {observeAssistantManagedVisualTarget}=await import('./trelio-visual-session.mjs');
        const target=await observeAssistantManagedVisualTarget({identity:{...identity,companyId:pass.companyId},
          runtimeSessionId,observation,signal,directory:host.configurationDirectory});
        await current();
        if(await readBrowserRuntimeSession()!==runtimeSessionId)fail('ASSISTANT_RUNTIME_SESSION_INVALID');
        Object.assign(selected.parameters.steps?.[0]??selected.parameters,target);
      }
      const target=selected.parameters.steps?.[0]??selected.parameters;
      if(!encrypted){
        if(!observation)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
        return {parameters:selected.parameters,observation,target};
      }
      const device=await resolveAssistantCompanyEncryptionDevice({identity,companyId:pass.companyId,store,lockDirectory,
        assertCurrent:current,allowCreate:false,lock});
      const signature=await crypto.signCompanyEncryptionRecord(device.privateKeys.signingPrivateKey,{protocol:'assistant-managed-content/v1',
        phase:'publication',companyId:pass.companyId,target:{kind:'task',pass:locator},nativeTool:'continue_assistant_workspace_action',arguments:selected});
      await current();
      return {parameters:{...selected.parameters,encryptedPlan:{schemaVersion:1,fingerprint:device.fingerprint,signature}},
        ...(observation?{observation}:{targetUrl:first}),target};
    },
    async preparePrivateCardArguments(args,signal){
      const p=args.parameters,current=()=>assertLivePass(signal);
      if(!object(p)||typeof p.expectedTaskUpdatedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u.test(p.expectedTaskUpdatedAt)||!Number.isFinite(Date.parse(p.expectedTaskUpdatedAt))
        ||['clientRequestId','ownerDecisionId'].some(key=>!uuid.test(p[key]??'')))fail('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
      if(args.operation==='secret_create'){
        if(Object.keys(p).sort().join(',')!=='clientRequestId,expectedTaskUpdatedAt,metadata,ownerDecisionId'
          ||!assistantNeutralPrivateMetadata(p.metadata)||p.metadata.runId!==undefined)fail('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
      }else if(args.operation==='secret_generate'){
        if(Object.keys(p).sort().join(',')!=='clientRequestId,expectedTaskUpdatedAt,neutralPlan,ownerDecisionId,runId'
          ||!assistantNeutralPrivateMetadata({metadataMode:'neutral',runId:p.runId,...p.neutralPlan})
          ||Object.keys(p.neutralPlan).sort().join(',')!=='cardType,generatedFields'
          ||!object(args.runIdentity)||Object.keys(args.runIdentity).sort().join(',')!=='runId,workspaceId'
          ||args.runIdentity.runId!==p.runId||Object.values(args.runIdentity).some(value=>!uuid.test(value??'')))fail('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
      }else if(args.operation==='secret_company_create'||args.operation==='secret_input'){
        if(Object.keys(p).sort().join(',')!=='clientRequestId,expectedTaskUpdatedAt,holder,ownerDecisionId,plan,runId'
          ||!(args.operation==='secret_input'?p.holder==='assistant'&&assistantNeutralPrivateInput(p.plan):p.holder==='company'&&assistantNeutralCompanySecret(p.plan))||p.plan.runId!==p.runId
          ||!object(args.runIdentity)||Object.keys(args.runIdentity).sort().join(',')!=='runId,workspaceId'
          ||args.runIdentity.runId!==p.runId||Object.values(args.runIdentity).some(value=>!uuid.test(value??'')))fail('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
      }else fail('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
      const {resolveAssistantCompanyEncryptionDevice}=await import('./trelio-assistant-private.mjs');
      await current();const device=await resolveAssistantCompanyEncryptionDevice({identity,companyId:pass.companyId,store,
        lockDirectory,assertCurrent:current,allowCreate:false,lock});await current();
      return {...structuredClone(p),encryptionFingerprint:device.fingerprint};
    },
    async prepareWorkspaceMaterial(){
      if(!materialWorkspaceId)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      await assertLivePass();
      const common=await import('./trelio-workspace.mjs');
      const routing=await common.resolveBridgeDataPlaneRouting({origin:identity.origin,token:handle,workspaceId:materialWorkspaceId});
      if(routing.company.id!==pass.companyId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      if(routing.encryptionState==='plain')return null;
      if(routing.encryptionState!=='encrypted')fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      // Only the authenticated native routing response selects this accepted
      // read cell. A model's Workspace UUID never chooses another company,
      // recipient, history route or data-plane origin.
      inspection=await validateAssistantEncryptedInspection({descriptor:{schemaVersion:1,companyId:pass.companyId,
        companySlug:routing.company.slug,workspaceId:materialWorkspaceId,requestOrigin:routing.requestOrigin},identity,pass});
      await assertLivePass();
      return inspection;
    },
    async prepareWorkspaceRun(){
      baseManifestSelection=null;
      if(!ownRun)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      lifecycle=null;lifecycleEncryption=null;inspectionPayloads=null;
      await assertLivePass();
      const common=await import('./trelio-workspace.mjs');
      const routing=await common.resolveBridgeDataPlaneRouting({origin:identity.origin,token:handle,workspaceId:ownRun.workspaceId});
      if(routing.company.id!==pass.companyId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      if(routing.encryptionState==='plain')return null;
      if(routing.encryptionState!=='encrypted')fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      lifecycle=Object.freeze({...routing,workspaceId:ownRun.workspaceId});
      const opened=await common.ensureCompanyEncryptionContext({origin:identity.origin,requestOrigin:routing.requestOrigin,token:handle,
        company:routing.company,collectEncryptionKey:async()=>fail('ASSISTANT_WORKSPACE_PROFILE_DENIED')});
      if(!opened || opened.runtime.company.id!==pass.companyId || opened.runtime.viewer?.userId!==identity.assistantId
        || opened.runtime.device?.fingerprint!==managedEncryptionDevice?.fingerprint || opened.runtime.accessState!=='ready')
        fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      lifecycleEncryption=opened;inspectionPayloads=new Map();
      await assertLivePass();
      return {...opened,requestOrigin:routing.requestOrigin};
    },
    async observeEncryptedWorkspaceStorage(capabilities,metadata){
      baseManifestSelection=null;
      await assertLivePass();
      const scope=lifecycleEncryption?.runtime.scope,projection=capabilities?.projection;
      if(!lifecycle||!scope||metadata.runId!==ownRun.runId||metadata.workspaceId!==ownRun.workspaceId
        ||capabilities.workspaceId!==ownRun.workspaceId||capabilities.baseHead!==metadata.baseHead)
        fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      if(!projection||projection.formatVersion!==2||capabilities.baseRevision.scopeId!==scope.id
        ||capabilities.baseRevision.scopeEpoch!==scope.epoch)return;
      const manifests=projection.files.filter(file=>file.id===projection.manifestFileId&&file.kind==='manifest');
      if(projection.workspaceHead!==capabilities.baseHead||!uuid.test(projection.id??'')
        ||!uuid.test(projection.manifestFileId??'')||manifests.length!==1)
        fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      // Only the exact native capability response, not an input UUID, opens
      // this one immutable ciphertext read. Native repeats own Run/current
      // base/manifest/recipient checks independently at the point of send.
      baseManifestSelection=Object.freeze({fileId:projection.manifestFileId,baseHead:capabilities.baseHead});
    },
    async readWorkspaceJsonResponse(response){
      if(!lifecycleEncryption&&!companyReadEncryption)return response.json();
      const bundle=await readAssistantEncryptedSnapshotResponse(response,await import('./trelio-workspace.mjs'));
      if(!object(bundle) || !Object.hasOwn(bundle,'encryptedPayloads'))return bundle;
      await assertLivePass();
      const opened=readAssistantEncryptedSnapshotBundle(bundle,companyReadEncryption??lifecycleEncryption,pass.companyId);
      if(companyRead){
        if(opened.context.company && (opened.context.company.id!==pass.companyId || opened.context.company.slug!==companyRead.companySlug))
          fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
        const common=await import('./trelio-workspace.mjs');
        if([...common.collectAgentEncryptedReferences(opened.context).keys()].some(id=>!opened.payloads.has(id)))
          fail('ASSISTANT_ENCRYPTED_SNAPSHOT_REFERENCES_MISSING');
        companyReadSnapshots.set(opened.context,opened.payloads);
        return opened.context;
      }
      const snapshot=opened.context;
      const run=snapshot.run??(snapshot.id===ownRun.runId?snapshot:null);
      if((run ? run.id!==ownRun.runId || run.workspaceId!==ownRun.workspaceId
        : !matchesAssistantWorkspaceSnapshot(snapshot.workspace,ownRun.workspaceId,pass))
        || snapshot.company && snapshot.company.id!==pass.companyId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      for(const [id,payload] of opened.payloads){
        const previous=inspectionPayloads.get(id);
        if(previous && JSON.stringify(previous)!==JSON.stringify(payload))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
        inspectionPayloads.set(id,payload);
      }
      if(inspectionPayloads.size>4096)fail('ASSISTANT_MCP_INVALID_RESPONSE');
      return opened.context;
    },
    async assertEncryptedTaskReadCurrent(signal){
      if(!encryptedRead)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      await assertLivePass(signal);
    },
    async resolveCompanyEncryptionDevice({origin:requestOrigin,companyId,suite}){
      // Local keys and their company envelopes belong to this exact managed
      // device, never the ambient human's remembered encryption identity. The
      // common native HTTP policy still decides whether encrypted transport is
      // available; this private provider alone does not open any server route.
      if(requestOrigin!==identity.origin || companyId!==pass.companyId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      const {resolveAssistantCompanyEncryptionDevice}=await import('./trelio-assistant-private.mjs');
      managedEncryptionDevice=await resolveAssistantCompanyEncryptionDevice({identity,companyId,store,
        lockDirectory,assertCurrent:()=>assertLivePass(),suite,allowCreate:!encryptedSkillCompany&&!privateRun&&!attachmentSelection&&!companyRead&&!sourceAttachmentSelection,lock});
      return managedEncryptionDevice;
    },
    async collectSkillRuntimeConsent({companyId}){
      await assertLivePass();
      if(companyId!==pass.companyId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      // The owner reviews the native exact publication in Trelio. Neither a
      // model reply nor a local human-session UI may impersonate that decision.
      fail('ASSISTANT_SKILL_OWNER_CONSENT_REQUIRED');
    },
    async prepareSkillRuntimeConsent({companyId}){
      await assertLivePass();
      if(companyId!==pass.companyId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      // Pending encrypted packages need the native selected manifest/preview
      // adapter before they can become an owner question or executable cache.
      fail('ASSISTANT_SKILL_OWNER_CONSENT_REQUIRED');
    },
    async hydrateSkillRuntimeResolution(raw,common,signal){
      if(accountSetup&&(raw?.artifact?.id!==accountSetup.artifactId||raw.artifact.packageSha256!==accountSetup.packageSha256
        ||raw.releaseId!==accountSetup.releaseId||raw.artifact.skillId!==accountSetup.skillId
        ||raw.localIdentity?.memberId!==accountSetup.memberId||(raw.localIdentity?.connectionId??null)!==accountSetup.connectionId
        ||(raw.companyConnection?createHash('sha256').update(canonicalJson(raw.companyConnection.config)).digest('hex'):null)!==accountSetup.connectionConfigSha256))
        fail('ASSISTANT_SKILL_SETUP_REQUIRED');
      return hydrateAssistantEncryptedSkill({raw,bundle:raw?.assistantEncryption,common,origin:identity.origin,token:handle,
        companyId:pass.companyId,assistantId:identity.assistantId,fingerprint:skillFingerprint,assertCurrent:()=>assertLivePass(signal),signal,taskRuntimeMetadata:true,
        openCompany:async company=>{
          encryptedSkillCompany={id:company.id,slug:company.slug};
          return common.ensureCompanyEncryptionContext({origin:identity.origin,token:handle,company:encryptedSkillCompany,
            collectEncryptionKey:async()=>fail('ASSISTANT_WORKSPACE_PROFILE_DENIED')});
        }});
    },
    async prepareWorkspaceInspection({origin,workspaceId,requestOrigin}){
      if(!inspection)return null;
      if(origin!==identity.origin || workspaceId!==inspection.workspaceId || requestOrigin!==inspection.requestOrigin)
        fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      await assertLivePass();inspectionPayloads=null;
      const common=await import('./trelio-workspace.mjs');
      const opened=await common.ensureCompanyEncryptionContext({origin,requestOrigin,token:handle,
        company:{id:pass.companyId,slug:inspection.companySlug},collectEncryptionKey:async()=>fail('ASSISTANT_WORKSPACE_PROFILE_DENIED')});
      if(!opened || opened.runtime.company.id!==pass.companyId || opened.runtime.viewer?.userId!==identity.assistantId
        || opened.runtime.device?.fingerprint!==managedEncryptionDevice?.fingerprint || !uuid.test(opened.runtime.device?.id??'')
        || opened.runtime.accessState!=='ready' || opened.runtime.envelope?.recipientId!==opened.runtime.device.id)
        fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      await assertLivePass();inspectionEncryption=opened;
      return opened;
    },
    async unwrapWorkspaceInspectionSnapshot(bundle){
      if(!inspection)return bundle;
      await assertLivePass();
      if(!inspectionEncryption)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      const opened=readAssistantEncryptedSnapshotBundle(bundle,inspectionEncryption,pass.companyId);
      if(!matchesAssistantWorkspaceSnapshot(opened.context.workspace,inspection.workspaceId,pass) || opened.context.company?.id!==pass.companyId
        || opened.context.company?.slug!==inspection.companySlug || opened.context.encryption?.state!=='encrypted')
        fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      // A named archive is valid related context but cannot complete this task.
      // Check native-selected scope before attaching payloads, taking the Git
      // lock or downloading/materializing the accepted archive. Its existing
      // save remains intact; only the canonical task can supply own WORK.md.
      if(materialWorkspaceId && opened.context.workspace.scopeType!=='task')
        throw new AssistantMaterialTargetRefusal();
      inspectionPayloads=opened.payloads;
      return opened.context;
    },
    async readWorkspaceInspectionResponse(response){
      if(!inspection)return response.json();
      return readAssistantEncryptedSnapshotResponse(response,await import('./trelio-workspace.mjs'));
    },
    async resolveCompanyEncryptedPayloads({entityIds:ids,companyId,scopeId,scopeEpoch,value}){
      await assertLivePass();
      const opened=companyReadEncryption??inspectionEncryption??lifecycleEncryption;
      if(!opened || !Array.isArray(ids) || ids.length>250
        || companyId!==pass.companyId || scopeId!==opened.runtime.scope.id
        || scopeEpoch!==opened.runtime.scope.epoch)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      if(!companyRead){
        if(!inspectionPayloads || ids.some(id=>!inspectionPayloads.has(id)))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
        return {payloads:ids.map(id=>inspectionPayloads.get(id))};
      }
      // The shared hydrator combines already selected records in bounded
      // arrays. Accept only those exact native roots/host projections, never
      // an unregistered clone or an arbitrary object containing a known UUID.
      // Do not merge their maps: each keeps the native 4096/32-MiB bound, and
      // no cumulative lifetime limit can reject a later valid response.
      const selections=new Set();
      const select=current=>{
        const selected=current&&typeof current==='object'?companyReadSnapshots.get(current):null;
        if(selected){selections.add(selected);return;}
        if(Array.isArray(current)){current.forEach(select);return;}
        fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      };
      select(value);
      return {payloads:ids.map(id=>{
        let selected;
        for(const payloads of selections){
          const candidate=payloads.get(id);
          if(candidate){
            if(selected&&JSON.stringify(selected)!==JSON.stringify(candidate))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
            selected=candidate;
          }
        }
        if(!selected)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
        return selected;
      })};
    },
    async assertWorkspaceInspectionCurrent(){
      if(!inspection)return;
      await assertLivePass();
      const common=await import('./trelio-workspace.mjs');
      const current=await common.ensureCompanyEncryptionContext({origin:identity.origin,requestOrigin:inspection.requestOrigin,token:handle,
        company:{id:pass.companyId,slug:inspection.companySlug},collectEncryptionKey:async()=>fail('ASSISTANT_WORKSPACE_PROFILE_DENIED')});
      if(!current || current.runtime.envelope?.id!==inspectionEncryption?.runtime.envelope?.id
        || current.runtime.device?.id!==inspectionEncryption?.runtime.device?.id
        || current.runtime.scope?.id!==inspectionEncryption?.runtime.scope?.id
        || current.runtime.scope?.epoch!==inspectionEncryption?.runtime.scope?.epoch)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      await assertLivePass();
    },
    async prepareOutgoingConversation(input){
      return outgoingRoutes.prepare(input);
    },
    async projectOutgoingConversation(ticket,result){
      return outgoingRoutes.project(ticket,result);
    },
    async prepareSkillBodyRead(input){
      await assertIdentity();
      if(sourceReads)return sourceReads.prepare(input);
      if(['telegram-mtproto','email-imap-smtp','max-web'].includes(input.artifact?.skillId)&&input.runtimeArguments?.[0]==='read-reference')fail('ASSISTANT_SOURCE_READ_REQUIRED');
      return null;
    },
    async commitSkillBodyRead(ticket,result){
      if(ticket===null)return;
      await assertIdentity();
      if(!sourceReads)fail('ASSISTANT_SOURCE_READ_REQUIRED');
      await sourceReads.commit(ticket,result);
    },
    async resolveSkillRuntimeChat({companyId,runtimeSessionId}){
      await assertIdentity();
      if(companyId!==pass.companyId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      const record=await store.get({origin:identity.origin,kind:'runtime',id:pass.passId});
      if(!uuid.test(runtimeSessionId??'') || record?.schemaVersion!==1 || record?.ended
        || record?.state?.runtimeSessionId!==runtimeSessionId || !Number.isFinite(Date.parse(record.state.expiresAt))
        || Date.parse(record.state.expiresAt)<=now())fail('ASSISTANT_WORKSPACE_SESSION_REQUIRED');
      return pass.threadId;
    },
    // The SAME remote credential engine keeps a managed namespace even on
    // macOS/libsecret, where the physical file path alone is not a vault key.
    remoteMcpCredentialNamespace: `assistant:${identity.assistantId}:${identity.deviceId}`,
    resolveRemoteMcpCredentialDirectory(selected, configDirectory) {
      if (!remoteMcp || selected.companyId !== pass.companyId || selected.companyId !== remoteMcp.input.companyId
        || selected.skillId !== remoteMcp.input.skillId || (selected.projectId ?? null) !== (remoteMcp.input.projectId ?? null))
        fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      return path.join(assistantSkillCatalogueDirectory(configDirectory, identity), selected.skillId,
        id(selected.companyId), id(selected.memberId));
    },
    async assertRemoteMcpCurrent(signal) { if (!remoteMcp) fail('ASSISTANT_WORKSPACE_PROFILE_DENIED'); await assertLivePass(signal); },
    async authorizeRemoteMcpWrite(fresh, name, args, raw, { signal } = {}) {
      if (!remoteMcp || remoteMcp.consumed || typeof remoteMcp.authorize !== 'function'
        || fresh.releaseId !== remoteMcp.input.releaseId || fresh.localIdentity.companyId !== pass.companyId
        || fresh.localIdentity.skillId !== remoteMcp.input.skillId || name !== remoteMcp.input.toolName
        || JSON.stringify(args) !== JSON.stringify(remoteMcp.input.arguments)
        || raw.ownerDecisionId !== remoteMcp.input.ownerDecisionId || raw.clientRequestId !== remoteMcp.input.clientRequestId)
        fail('ASSISTANT_REMOTE_MCP_WRITE_DENIED');
      await assertLivePass(signal);
      remoteMcp.consumed = true; // fence BEFORE sending; never replay unknown admission
      const result = await remoteMcp.authorize();
      const receipt = result?.structuredContent;
      if (result?.isError || receipt?.schemaVersion !== 1 || !UUID.test(receipt.receiptId ?? '')
        || receipt.ownerDecisionId !== remoteMcp.input.ownerDecisionId || receipt.attemptAdmitted !== true
        || receipt.providerOutcome !== 'not_observed' || receipt.replayAllowed !== false) fail('ASSISTANT_REMOTE_MCP_WRITE_DENIED');
      await assertLivePass(signal);
    },
    async resolveSkillCatalogueDirectory(configDirectory){
      await assertIdentity();
      return assistantSkillCatalogueDirectory(host.configurationDirectory??configDirectory,identity);
    },
    async describeTelegramTaskAccount({companyId,projectId,accounts}){
      if(companyId!==pass.companyId || projectId!==null&&!uuid.test(projectId??'')
        || !Array.isArray(accounts) || accounts.length>128 || typeof client.sourceAccounts!=='function') return null;
      // Account display names are not identity. Correlate the current native
      // source with the existing bound LOCAL catalogue only for this task.
      // This hint does not select an account for an input call or authorize a send.
      const signal=invocationSignal
        ?AbortSignal.any([invocationSignal,AbortSignal.timeout(3000)]):AbortSignal.timeout(3000);
      await assertLivePass(signal);
      const sources=await client.sourceAccounts(companyId,signal);
      const current=sources.filter(row=>row.state==='active' && row.skillId==='telegram-mtproto'
        && row.deviceId===identity.deviceId && row.companyId===pass.companyId
        && (row.projectId===null || row.projectId===projectId));
      const [source]=current;
      if(current.length!==1 || accounts.filter(account=>account.id===source.localAccountId&&account.bound===true).length!==1)
        return null;
      await assertLivePass(signal);
      return {sourceId:source.id,localAccountId:source.localAccountId,sourceRevision:source.revision,
        basis:'current_native_telegram_source',sessionVerified:false,providerWriteAuthorized:false};
    },
    async selectCompanySecretContext(context){
      if(!newCreation||!privateGeneration||!object(context)||context.completed!==false
        ||!uuid.test(context.secretId??'')||context.runId!==privateGeneration.runId
        ||['companyId','taskId'].some(key=>context[key]!==pass[key])
        ||context.assistantUserId!==identity.assistantId||context.deviceId!==identity.deviceId
        ||selectedCompanySecretId&&selectedCompanySecretId!==context.secretId)fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      await assertLivePass();selectedCompanySecretId=context.secretId;
    },
    async withSecretGenerationKey(action){
      if(!privateGeneration || typeof action!=='function')fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      await assertLivePass();
      // SAME protected device credential, never the opaque requireToken handle
      // or ambient human OAuth. The generator/fingerprint use their distinct
      // domain and full reviewed binding. No extra key/vault slot is created.
      return withCredential(async credential=>{
        const key=Buffer.from(credential,'utf8');
        try {const result=await action(key);await assertLivePass();return result;}
        finally {key.fill(0);}
      });
    },
    async authorizePrivateSkillCheckout({grantId,runId,commandArguments}){
      if(!privateSkill || privateSkill.grantId!==grantId || privateSkill.runId!==runId)
        fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      const {buildTrelioWorkspaceActionInvocation}=await import('./trelio-local-context.mjs');
      const expected=buildTrelioWorkspaceActionInvocation({schemaVersion:1,operation:'skill_run',parameters:privateSkill.skill});
      if(JSON.stringify(commandArguments)!==JSON.stringify(['trelio-workspace',...expected.argumentsList]))
        fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      await assertLivePass();
      return Object.freeze({fieldKey:privateSkill.fieldKey,environmentVariable:privateSkill.environmentVariable});
    },
    async resolveSecretBrowserStorage({configDirectory,grantId,runId}){
      configDirectory=host.configurationDirectory??configDirectory;
      if(!privateFill || privateFill.grantId!==grantId || privateFill.runId!==runId
        || !path.isAbsolute(configDirectory??''))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      await assertIdentity();
      // Reuse the SAME native/owned browser implementation, but never borrow
      // its ordinary human fallback profile or another assistant/task's state.
      const root=path.join(assistantTaskStorageDirectory(configDirectory,{...identity,companyId:pass.companyId,taskId:pass.taskId}),'secret-browser');
      const prepareManaged=async ({context,targetUrl})=>{
        await assertLivePass();
        const runtimeSessionId=await readBrowserRuntimeSession();
        const {prepareAssistantManagedVisualSecret}=await import('./trelio-visual-session.mjs');
        const prepared=await prepareAssistantManagedVisualSecret({
          identity:{...identity,companyId:pass.companyId},runtimeSessionId,context,targetUrl,observation:privateFill.observation,
          signal:invocationSignal,directory:configDirectory,
        });
        try {
          await assertLivePass();
          if(await readBrowserRuntimeSession()!==runtimeSessionId)fail('ASSISTANT_RUNTIME_SESSION_INVALID');
          return prepared;
        } catch(error) {
          await prepared?.close();
          throw error;
        }
      };
      return {directory:path.join(root,'native'),profileDirectory:path.join(root,'profile'),prepareManaged,
        observed:privateFill.observation!==undefined};
    },
    async resolveInspectionDirectory(configDirectory){
      configDirectory=host.configurationDirectory??configDirectory;
      // Accepted files are shared company content, but the accompanying
      // personal profile belongs to this exact assistant/device/task. Never
      // overwrite the ordinary user's or another assistant's inspection cache.
      if(!path.isAbsolute(configDirectory??''))fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      await assertIdentity();
      return path.join(assistantTaskStorageDirectory(configDirectory,{...identity,companyId:pass.companyId,taskId:pass.taskId}),'inspections');
    },
    async requireToken(requestOrigin){
      if(requestOrigin!==identity.origin)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
      await assertIdentity();return handle;
    },
    async prepareRequest({origin:requestOrigin,token,pathname,options,buildHeaders}){
      // Validate destination/method before touching private state or observing
      // the live pass. No redirect, encoded separator or native secret/admin
      // path can turn this profile into a bearer-forwarding primitive.
      if(![identity.origin,encryptedRead?.requestOrigin,companyRead?.requestOrigin,inspection?.requestOrigin,lifecycle?.requestOrigin,attachmentSelection?.requestOrigin].includes(requestOrigin) || token!==handle || typeof pathname!=='string' || pathname.length>16_384
        || typeof buildHeaders!=='function') fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
      let url;try{url=new URL(pathname,requestOrigin);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
      if(url.origin!==requestOrigin || url.hash || url.pathname!==pathname.split('?')[0]) fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
      const method=String(options.method??'GET').toUpperCase();
      if(ownerReadOrigin&&!companyRead)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
      let rewritten,route,encryptionRuntime=false,bodyOverride;
      // Until the server binds the encrypted inspection, this cell can only
      // negotiate the ordinary control-plane route for the accepted target.
      // A failed lookup cannot leave it with the generic write/skill profile.
      if(retiredMaterial&&!inspection){
        const compatibility=url.pathname===nativePrefix+'/bridge-compatibility'&&!url.search;
        const routing=url.pathname===nativePrefix+'/bridge-routing'
          &&[...url.searchParams.keys()].join(',')==='workspaceId'
          &&url.searchParams.get('workspaceId')===retiredMaterial.workspaceId;
        if(method!=='GET'||options.body!==undefined||requestOrigin!==identity.origin||!compatibility&&!routing)
          fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
      }
      if((encryptedRead || companyRead || privateSkill || inspection || lifecycle || encryptedSkillCompany || attachmentSelection) && method==='GET'
        && (requestOrigin===identity.origin || companyRead && requestOrigin===companyRead.requestOrigin || inspection && requestOrigin===inspection.requestOrigin || lifecycle && requestOrigin===lifecycle.requestOrigin || attachmentSelection&&requestOrigin===attachmentSelection.requestOrigin)
        && url.pathname==='/api/agent-workspaces/encryption/runtime' && options.body===undefined){
        const keys=[...url.searchParams.keys()];
        if(new Set(keys).size!==keys.length || keys.some(key=>!['companySlug','fingerprint'].includes(key))
          || url.searchParams.get('companySlug')!==(encryptedRead?.companySlug??companyRead?.companySlug??privateSkill?.companySlug??inspection?.companySlug??lifecycle?.company.slug??encryptedSkillCompany?.slug??attachmentSelection?.companySlug)
          || privateSkill && !lifecycle && url.searchParams.has('fingerprint')
          || url.searchParams.has('fingerprint') && url.searchParams.get('fingerprint')!==managedEncryptionDevice?.fingerprint)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        // SAME native registry reader. A private authentication invocation may
        // discover only its server-bound company's current encryption state.
        // Common withRun compares the exact company and own managed recipient
        // before protected use; registration/grants/key fallback stay closed.
        rewritten='/api/digital-assistants/runtime/encryption/runtime';
        // The SAME managed registry is a fixed canonical control-plane route.
        // Ciphertext Workspace snapshots/bundles remain on the server-selected
        // data origin; this initial mapping is never an error/fallback retry.
        if(companyRead || inspection || lifecycle || attachmentSelection)url=new URL(url.pathname+url.search,identity.origin);
        route={proofTool:'assistant_workspace_data_plane_read'};encryptionRuntime=true;
      }else if(registryFile){
        await assertPlainSourceFileRead(null,options.signal);
        const target=nativePrefix+`/company-context/${registryFile.companySlug}/registry-documents/${registryFile.registryId}/${registryFile.rowId}/${registryFile.columnKey}/${registryFile.documentIndex}`;
        if(requestOrigin!==identity.origin||method!=='GET'||options.body!==undefined||url.pathname!==target
          ||[...url.searchParams.keys()].sort().join(',')!=='revision,rowRevision'
          ||url.searchParams.get('rowRevision')!==String(registryFile.expectedRowRevision)||url.searchParams.get('revision')!==registryFile.revision)
          fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        rewritten=assistantPrefix+url.pathname.slice(nativePrefix.length);route={proofTool:'assistant_workspace_data_plane_read'};
      }else if(plainSourceFile){
        await assertPlainSourceFileRead(null,options.signal);
        const control=url.pathname===nativePrefix+'/bridge-compatibility'&&!url.search
          ||url.pathname===nativePrefix+'/bridge-routing'&&[...url.searchParams.keys()].join(',')==='workspaceId'
            &&url.searchParams.get('workspaceId')===plainSourceFile.workspaceId;
        const snapshot=url.pathname===nativePrefix+`/workspaces/${plainSourceFile.workspaceId}/read-snapshot`&&!url.search;
        const file=url.pathname===nativePrefix+`/workspaces/${plainSourceFile.workspaceId}/file`
          &&[...url.searchParams.keys()].sort().join(',')==='download,head,path'
          &&url.searchParams.get('path')===plainSourceFile.filePath&&url.searchParams.get('head')===plainSourceFile.workspaceHead
          &&url.searchParams.get('download')==='1';
        if(requestOrigin!==identity.origin||method!=='GET'||options.body!==undefined||!control&&!snapshot&&!file)
          fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        rewritten=assistantPrefix+url.pathname.slice(nativePrefix.length);route={proofTool:'assistant_workspace_data_plane_read'};
      }else if(sourceAttachmentSelection?.schemaVersion===1&&url.pathname===(sourceAttachmentSelection.knowledgePageId?nativePrefix+`/company-context/${sourceAttachmentSelection.companySlug}/knowledge-pages/${sourceAttachmentSelection.knowledgePageId}/attachments/${sourceAttachmentSelection.attachmentId}`:nativePrefix+`/scopes/task/${sourceAttachmentSelection.taskId}/attachments/${sourceAttachmentSelection.attachmentId}`)){
        if(requestOrigin!==identity.origin||method!=='GET'||options.body!==undefined
          ||[...url.searchParams.keys()].join(',')!=='revision'||url.searchParams.get('revision')!==sourceAttachmentSelection.revision)
          fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        rewritten=assistantPrefix+url.pathname.slice(nativePrefix.length);route={proofTool:'assistant_workspace_data_plane_read'};
      }else if(attachmentSelection&&url.pathname===(attachmentSelection.knowledgePageId?nativePrefix+`/company-context/${attachmentSelection.companySlug}/knowledge-pages/${attachmentSelection.knowledgePageId}/attachments/${attachmentSelection.attachmentId}`:nativePrefix+`/scopes/task/${attachmentSelection.taskId}/attachments/${attachmentSelection.attachmentId}`)){
        if(requestOrigin!==attachmentSelection.requestOrigin||method!=='GET'||options.body!==undefined||!attachmentEncryption
          ||[...url.searchParams.keys()].join(',')!=='revision'||url.searchParams.get('revision')!==attachmentSelection.revision)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        rewritten=assistantPrefix+url.pathname.slice(nativePrefix.length);route={proofTool:'assistant_workspace_data_plane_read'};
      }else if(attachmentSelection||sourceAttachmentSelection){
        fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
      }else if(newCreation&&privateGeneration&&requestOrigin===(lifecycle?.requestOrigin??identity.origin)
        &&(url.pathname==='/api/agent-secrets/generated-save-context'||selectedCompanySecretId&&url.pathname===`/api/agent-secrets/secrets/${selectedCompanySecretId}/value-from-bridge`)){
        const {workspaceId:_workspace,...expected}=privateGeneration;
        if(method==='GET'&&url.pathname==='/api/agent-secrets/generated-save-context'&&options.body===undefined
          &&[...url.searchParams.keys()].length===Object.keys(expected).length&&new Set(url.searchParams.keys()).size===Object.keys(expected).length
          &&Object.entries(expected).every(([key,value])=>url.searchParams.get(key)===(key==='plan'?JSON.stringify(value):value))){
          route={proofTool:'assistant_secret_generate_context'};
        }else if(method==='PUT'&&!url.search&&selectedCompanySecretId){
          let input;try{input=JSON.parse(options.body);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
          const begin=input?.stage==='begin';
          const allowed=Object.keys(expected).concat(['secretId','stage'],begin?[]:privateInput?['expectedCurrentVersion','requestFingerprint','values']:['expectedCurrentVersion','requestFingerprint','companySlug','contentProtection','values','fieldKeys','name','publicDescription','templateType','fields','encryptedPayloads']);
          if(!object(input)||Object.keys(input).some(key=>!allowed.includes(key))||input.secretId!==selectedCompanySecretId
            ||!Object.entries(expected).every(([key,value])=>(key==='plan'?JSON.stringify(input[key]):input[key])===(key==='plan'?JSON.stringify(value):value))
            ||begin&&privateGeneration.plan.valueSource!=='protected_input'
            ||!begin&&(input.stage!=='save'||input.expectedCurrentVersion!==0||!/^[a-f0-9]{64}$/u.test(input.requestFingerprint??'')
              ||!object(input.values)||(!privateInput&&(!Array.isArray(input.fields)||!Array.isArray(input.fieldKeys)))
              ||privateInput&&(Buffer.byteLength(JSON.stringify(input.values),'utf8')>8192||Object.values(input.values).some(value=>value!==null&&typeof value!=='string'))))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          route={proofTool:'assistant_secret_generate_write'};
        }else fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        rewritten=url.pathname;if(lifecycle)url=new URL(url.pathname+url.search,identity.origin);
      }else if(privateGeneration && requestOrigin===(lifecycle?.requestOrigin??identity.origin)
        && (url.pathname==='/api/agent-secrets/generated-save-context'
          || url.pathname===`/api/agent-secrets/secrets/${privateGeneration.clientRequestId}/value-from-bridge`)){
        const expected={clientRequestId:privateGeneration.clientRequestId,ownerDecisionId:privateGeneration.ownerDecisionId,
          expectedTaskUpdatedAt:privateGeneration.expectedTaskUpdatedAt,runId:privateGeneration.runId,
          ...(privateGeneration.neutralPlan?{neutralPlan:JSON.stringify(privateGeneration.neutralPlan)}:{})};
        if(method==='GET' && url.pathname==='/api/agent-secrets/generated-save-context' && options.body===undefined
          && [...url.searchParams.keys()].length===Object.keys(expected).length && new Set(url.searchParams.keys()).size===Object.keys(expected).length
          && Object.entries(expected).every(([key,value])=>url.searchParams.get(key)===value)){
          route={proofTool:'assistant_secret_generate_context'};
        }else if(method==='PUT' && !url.search && url.pathname.endsWith('/value-from-bridge')){
          let input;try{input=JSON.parse(options.body);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
          if(!object(input) || Object.keys(input).filter(key=>key!=='neutralPlan').sort().join(',')!=='clientRequestId,expectedCurrentVersion,expectedTaskUpdatedAt,ownerDecisionId,requestFingerprint,runId,values'
            || !Object.entries(expected).every(([key,value])=>(key==='neutralPlan'?JSON.stringify(input[key]):input[key])===value)
            ||!privateGeneration.neutralPlan&&input.neutralPlan!==undefined || input.expectedCurrentVersion!==0
            || !/^[a-f0-9]{64}$/u.test(input.requestFingerprint??'') || !object(input.values)
            || Object.keys(input.values).length<1 || Object.keys(input.values).length>50
            || Object.entries(input.values).some(([key,value])=>!/^[a-z][a-z0-9_]{0,63}$/u.test(key)
              || typeof value!=='string' || value.length<16 || value.length>128))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          route={proofTool:'assistant_secret_generate_write'};
        }else fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        rewritten=url.pathname;
        if(lifecycle)url=new URL(url.pathname+url.search,identity.origin);
      }else if(privateFill && requestOrigin===(lifecycle?.requestOrigin??identity.origin)
        && url.pathname.startsWith(`/api/agent-secrets/checkout-grants/${privateFill.grantId}/`)){
        const base=`/api/agent-secrets/checkout-grants/${privateFill.grantId}`;
        if(method==='GET' && url.pathname===base+'/browser-fill-context' && options.body===undefined
          && [...url.searchParams.keys()].length===1 && url.searchParams.get('runId')===privateFill.runId){
          route={proofTool:'assistant_secret_browser_context'};
        }else if(method==='POST' && !url.search && ['/consume','/browser-fill-outcome'].some(suffix=>url.pathname===base+suffix)){
          let input;try{input=JSON.parse(options.body);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
          const outcome=url.pathname.endsWith('/browser-fill-outcome');
          if(!object(input) || input.runId!==privateFill.runId
            || Object.keys(input).some(key=>!(outcome?['runId','outcome','reasonCode']:['runId']).includes(key))
            || outcome && (typeof input.outcome!=='string' || input.outcome.length>32
              || input.reasonCode!==undefined && (typeof input.reasonCode!=='string' || input.reasonCode.length>64)))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          route={proofTool:outcome?'assistant_secret_browser_outcome':'assistant_secret_browser_consume'};
        }else fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        rewritten=url.pathname;
        if(lifecycle)url=new URL(url.pathname+url.search,identity.origin);
      }else if(privateSkill && requestOrigin===(lifecycle?.requestOrigin??identity.origin)
        && url.pathname.startsWith(`/api/agent-secrets/checkout-grants/${privateSkill.grantId}/`)){
        const base=`/api/agent-secrets/checkout-grants/${privateSkill.grantId}`;
        if(method==='GET' && url.pathname===base+'/browser-fill-context' && options.body===undefined
          && [...url.searchParams.keys()].length===2 && new Set(url.searchParams.keys()).size===2
          && url.searchParams.get('runId')===privateSkill.runId && url.searchParams.get('purpose')==='signed_skill'){
          route={proofTool:'assistant_secret_skill_context'};
        }else if(method==='POST' && !url.search && url.pathname===base+'/consume'){
          let input;try{input=JSON.parse(options.body);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
          if(!object(input) || Object.keys(input).sort().join(',')!=='purpose,runId'
            || input.runId!==privateSkill.runId || input.purpose!=='signed_skill')fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          route={proofTool:'assistant_secret_skill_consume'};
        }else fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        rewritten=url.pathname;
        // Personal values live in the SAME global private keyring. This is a
        // fixed native control-plane endpoint, not a company plaintext retry.
        // The handler still checks the surrounding encrypted task recipient.
        if(lifecycle)url=new URL(url.pathname+url.search,identity.origin);
      }else if(requestOrigin===identity.origin && (url.pathname==='/api/agent-skills/runtime/resolve' && method==='POST'
        || url.pathname==='/api/agent-skills/runtime/package' && method==='GET'
        || (remoteMcp||skillRead?.executionKind==='remote_mcp') && url.pathname==='/api/agent-skills/remote-mcp/resolve' && method==='POST')){
        if(inspection)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        // Signed-skill and Remote MCP declaration reads share this narrower
        // device/task profile. The latter is admitted only during its exact
        // selected read/operation; consent, setup and Secret delivery retain
        // their independent native gates before private I/O.
        let input;
        try{input=method==='GET'?Object.fromEntries(url.searchParams):JSON.parse(options.body);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
        if(!object(input) || input.companyId!==pass.companyId
          || method==='GET' && new Set(url.searchParams.keys()).size!==[...url.searchParams.keys()].length)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        if(skillRead && (input.skillId!==skillRead.skillId||input.expectedReleaseId!==skillRead.releaseId
          ||(input.projectId??null)!==skillRead.projectId))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        if(remoteMcp && (input.skillId!==remoteMcp.input.skillId||input.expectedReleaseId!==remoteMcp.input.releaseId
          ||(input.projectId??null)!==(remoteMcp.input.projectId??null)))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        if(privateSkill && (input.skillId!==privateSkill.skill.skillId || input.expectedReleaseId!==privateSkill.skill.releaseId
          || (input.projectId??null)!==(privateSkill.skill.projectId??null)))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        rewritten=url.pathname;
        route={proofTool:url.pathname==='/api/agent-skills/remote-mcp/resolve'?'assistant-skill:remote-resolve':method==='POST'?'assistant-skill:resolve':'assistant-skill:package'};
      }else{
        if(!pathname.startsWith(nativePrefix+'/'))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        rewritten=assistantPrefix+url.pathname.slice(nativePrefix.length);
        route=assistantWorkspaceConcreteRequest(method,rewritten);
        const taskRead=route.routePattern.endsWith('/tasks/read') || route.routePattern.endsWith('/sections/read');
        if(companyRead){
          const metadataRoute=route.routePattern.endsWith('/bridge-compatibility')||route.routePattern.endsWith('/bridge-routing');
          if(!assistantWorkspaceCompanyContextReadRoute(method,route.routePattern)
            || requestOrigin!==(metadataRoute?identity.origin:companyRead.requestOrigin)
            ||!metadataRoute&&!companyReadEncryption)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          const prefix=nativePrefix+`/company-context/${encodeURIComponent(companyRead.companySlug)}/`;
          if(route.routePattern.includes('/company-context/')&&!url.pathname.startsWith(prefix))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          const keys=[...url.searchParams.keys()];
          const documentRoute=route.routePattern.includes('/documents/'),taskRoute=route.routePattern.endsWith('/tasks/:projectSlug/:taskNumber');
          const revisionsRoute=route.routePattern.endsWith('/workspaces/:workspaceId/revisions');
          // The already admitted tool may select only its own structural
          // projection or generation fence. Search terms remain device-only.
          const modes=route.routePattern.endsWith('/company-context/:companySlug/manifest')
            ? assistantNarrowManifestModes.get(companyRead.nativeTool) : undefined;
          // New negotiation stays structural and native-tool-bound. A header
          // cannot turn a one-domain list into an unrelated inventory; legacy
          // servers may ignore it without a second/fallback request.
          let headers;try{headers=new Headers(options.headers??{});}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
          const inventory=headers.get('x-trelio-context-projection');
          const taskVersion=headers.get('x-trelio-task-inventory-version');
          const manifestRoute=route.routePattern.endsWith('/company-context/:companySlug/manifest');
          const domainType=url.pathname.split('/').at(-2);
          if(inventory!==null&&(!manifestRoute||url.searchParams.has('projection')
              ||!assistantDomainManifestModes.get(companyRead.nativeTool)?.includes(inventory))
            ||taskVersion!==null&&(!manifestRoute||taskVersion!=='2'||url.searchParams.get('projection')!=='task_inventory'
              ||!modes?.includes('task_inventory')))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          const exactContext=url.searchParams.get('context');
          if(exactContext!==null&&(!documentRoute||exactContext!=='exact-v1'
              ||!(companyRead.nativeTool==='fetch'||assistantDomainReadTypes.get(companyRead.nativeTool)===domainType)
              ||url.searchParams.has('expectedRevision'))
            ||url.searchParams.has('expectedContextRevision')&&exactContext!=='exact-v1')fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          const allowedKeys=documentRoute?['expectedRevision','occurrenceId','context','expectedContextRevision']:taskRoute?['expectedRevision']
            :revisionsRoute?['head','cursor','limit']:route.routePattern.endsWith('/bridge-routing')?['workspaceId','companySlug']
              :modes?['projection']:['head'];
          if(new Set(keys).size!==keys.length || keys.some(key=>!allowedKeys.includes(key))
            || url.searchParams.has('projection')&&!modes?.includes(url.searchParams.get('projection'))
            || url.searchParams.has('head')&&!HEAD.test(url.searchParams.get('head'))
            || url.searchParams.has('workspaceId')&&!uuid.test(url.searchParams.get('workspaceId'))
            ||url.searchParams.has('companySlug')&&url.searchParams.get('companySlug')!==companyRead.companySlug
            ||url.searchParams.has('expectedRevision')&&!(documentRoute?SHA256:/^[a-f0-9:-]{1,255}$/u).test(url.searchParams.get('expectedRevision'))
            ||url.searchParams.has('expectedContextRevision')&&!SHA256.test(url.searchParams.get('expectedContextRevision'))
            ||url.searchParams.has('occurrenceId')&&(!uuid.test(url.searchParams.get('occurrenceId'))||exactContext&&domainType!=='regular_work')
            ||url.searchParams.has('cursor')&&!assistantWorkspaceRevisionCursorIsStructural(url.searchParams.get('cursor'),url.pathname.split('/').at(-2))
            ||url.searchParams.has('limit')&&!/^(?:[1-9]|[1-4][0-9]|50)$/u.test(url.searchParams.get('limit')))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          // Only existing structural exact-task POST bodies are allowed. The
          // native builders select requested sections; query/path/prose stays
          // in the common local reader and is never a generic HTTP body.
          if(route.routePattern.endsWith('/reads/:nativeTool')){
            const selectedRead=url.pathname.split('/').at(-1);
            if(selectedRead!==companyRead.nativeTool&&!(companyRead.nativeTool==='fetch'&&selectedRead==='get_agent_instructions'))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
            let input;try{input=JSON.parse(options.body);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
            if(!object(input)||Object.keys(input).join(',')!=='arguments')fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
            assistantCompanyContextExactReadArguments(selectedRead,input.arguments,companyRead.companySlug);
          }else if(taskRead){
            let input;try{input=JSON.parse(options.body);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
            const allowed=route.routePattern.endsWith('/tasks/read')?['tasks','recipientDeviceId']:['sections','expectedRevision','commentsPage','recipientDeviceId'];
            if(!object(input)||Object.keys(input).some(key=>!allowed.includes(key)))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
            if(input.recipientDeviceId!==undefined&&input.recipientDeviceId!==companyReadEncryption.runtime.device.id)
              fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
            if(route.routePattern.endsWith('/tasks/read')&&(!Array.isArray(input.tasks)||!input.tasks.length||input.tasks.length>20
              ||input.tasks.some(task=>!object(task)||Object.keys(task).sort().join(',')!=='projectSlug,taskNumber'
                ||!/^e-[0-9a-f-]{36}$/u.test(task.projectSlug??'')||!Number.isSafeInteger(task.taskNumber)||task.taskNumber<1)))
              fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
            if(input.expectedRevision!==undefined&&(typeof input.expectedRevision!=='string'||!/^[a-f0-9:-]{1,255}$/u.test(input.expectedRevision)))
              fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
            bodyOverride=JSON.stringify({...input,recipientDeviceId:companyReadEncryption.runtime.device.id});
          }else if(options.body!==undefined)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        }else if(taskRead){
          if(!encryptedRead || requestOrigin!==encryptedRead.requestOrigin || url.search
            || !encryptedRead.paths.includes(url.pathname))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        }else if(inspection){
          if(!assistantWorkspaceEncryptedInspectionReadRoute(method,route.routePattern))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          if(options.body!==undefined)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          const keys=[...url.searchParams.keys()];
          if(new Set(keys).size!==keys.length)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          if(route.routePattern.endsWith('/bridge-routing')){
            if(keys.length!==1 || keys[0]!=='workspaceId' || url.searchParams.get('workspaceId')!==inspection.workspaceId)
              fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          }else if(route.routePattern.endsWith('/encrypted-bundle')){
            if(keys.length!==1 || keys[0]!=='head' || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(url.searchParams.get('head')??'')
              ||retiredMaterial&&url.searchParams.get('head')!==retiredMaterial.acceptedHead)
              fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          }else if(keys.length)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          const workspaceRoute=route.routePattern.includes('/workspaces/');
          if(workspaceRoute ? requestOrigin!==inspection.requestOrigin
            || !url.pathname.startsWith(nativePrefix+`/workspaces/${inspection.workspaceId}/`)
            || !inspectionEncryption : requestOrigin!==identity.origin)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        }else if(lifecycle){
          if(privateRun&&method!=='GET')fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          if(!assistantWorkspaceEncryptedLifecycleRoute(method,route.routePattern))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          const suffix=url.pathname.slice(nativePrefix.length);
          const runPath=suffix.startsWith(`/runs/${ownRun.runId}/`);
          const workspacePath=[`/workspaces/${ownRun.workspaceId}`,
            `/workspaces/${ownRun.workspaceId}/runs/${ownRun.runId}`,
            `/workspaces/${ownRun.workspaceId}/read-snapshot`,`/workspaces/${ownRun.workspaceId}/encrypted-bundle`].includes(suffix);
          const control=['/bridge-routing','/bridge-compatibility'].includes(suffix);
          const baseManifest=assistantWorkspaceEncryptedBaseManifestRoute(method,route.routePattern)
            && baseManifestSelection && suffix===`/files/${baseManifestSelection.fileId}/encrypted-content`
            && !url.search && options.body===undefined;
          if(!runPath && !workspacePath && !control && !baseManifest && suffix!=='/encryption/payloads'
            || requestOrigin!==(control?identity.origin:lifecycle.requestOrigin)
            || !control && !lifecycleEncryption)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          if(suffix==='/encryption/payloads'){
            let input;try{input=JSON.parse(options.body);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
            if(input.companySlug!==lifecycle.company.slug || input.writerDeviceId!==lifecycleEncryption.runtime.device.id
              || !Array.isArray(input.payloads) || input.payloads.length<1 || input.payloads.length>100
              || input.payloads.some(payload=>!['agent_workspace.checkpoint','agent_workspace.derived_artifact'].includes(payload?.entityType))
              || input.payloads.some(payload=>payload.entityType==='agent_workspace.checkpoint') && input.payloads.length!==1)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          }
        }else if(requestOrigin!==identity.origin)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
      }
      // Native admission precedes every fresh private snapshot; no cached key
      // or earlier successful read becomes authority for the next HTTP request.
      await assertLivePass(options.signal);
      const readonlyCompanyProof=companyRead!==null&&method==='GET'&&route.proofTool==='assistant_workspace_data_plane_read';
      const readAndSign=async()=>{
        // A private-store get is one coherent value: Keychain replaces one
        // item atomically; Windows reads one ACL-checked, atomically renamed
        // DPAPI envelope through its opened fd. Company GET readers therefore
        // need no exclusive REGISTRATION lock. Even this single OS-backed read
        // can queue behind other native ACL operations on Windows; putting it
        // under that lock lets four cold-file readers starve a fresh MCP hook.
        // Registration/end writers retain their original lock. Pending or
        // ended observations refuse here, while the native endpoint checks the
        // exact signed session/model/pass/recipient again at HTTP dispatch.
        // A racing end/rotation after this snapshot is an ordinary in-flight
        // proof race already possible after unlocking, never a local grant.
        const record=await store.get({origin:identity.origin,kind:'runtime',id:pass.passId});
        const state=record?.state;
        if(record?.schemaVersion!==1 || record.ended || readonlyCompanyProof&&record.pending!==undefined
          || record.passId!==pass.passId || record.threadId!==pass.threadId
          || !uuid.test(state?.runtimeSessionId??'') || !Number.isFinite(Date.parse(state.expiresAt)) || Date.parse(state.expiresAt)<=now()
          || typeof state.privateKeyPkcs8!=='string' || state.privateKeyPkcs8.length>256) fail('ASSISTANT_WORKSPACE_SESSION_REQUIRED');
        try{return buildRuntimeSessionProof({state,toolName:route.proofTool,now:new Date(now())});}
        catch{fail('ASSISTANT_WORKSPACE_SESSION_REQUIRED');}
      };
      const proof=readonlyCompanyProof?await readAndSign():await lock(path.join(lockDirectory,`${pass.passId}.json`),readAndSign);
      // Keys use the ordinary observed-hook serializer; no model-authored
      // proof/session or human vault lookup is accepted. Scope/proof headers
      // overwrite any untrusted values from an initial header collection.
      const headers=buildHeaders(null,options.headers??{});
      headers.delete('cookie');headers.delete('cookie2');headers.delete('proxy-authorization');
      headers.delete('x-trelio-assistant-secret-checkout');
      const observedFrameHeader='x-trelio-agent-secret-observed-frame-sha256';
      headers.delete(observedFrameHeader);
      if(privateFill?.observedFrameSha256&&['assistant_secret_browser_context','assistant_secret_browser_consume'].includes(route.proofTool))
        headers.set(observedFrameHeader,privateFill.observedFrameSha256);
      headers.delete(ASSISTANT_WORKSPACE_RECIPIENT_HEADER);
      if(attachmentEncryption&&!encryptionRuntime)headers.set(ASSISTANT_WORKSPACE_RECIPIENT_HEADER,attachmentEncryption.runtime.device.id);
      if(companyReadEncryption&&!encryptionRuntime)headers.set(ASSISTANT_WORKSPACE_RECIPIENT_HEADER,companyReadEncryption.runtime.device.id);
      headers.delete('x-trelio-assistant-workspace-run');
      if(inspection && route.routePattern?.includes('/workspaces/'))
        headers.set(ASSISTANT_WORKSPACE_RECIPIENT_HEADER,inspectionEncryption.runtime.device.id);
      if(lifecycleEncryption && route.routePattern && !encryptionRuntime){
        headers.set(ASSISTANT_WORKSPACE_RECIPIENT_HEADER,lifecycleEncryption.runtime.device.id);
        headers.set('x-trelio-assistant-workspace-run',ownRun.runId);
      }
      headers.delete('x-trelio-assistant-source-encryption-fingerprint');
      headers.delete('x-trelio-assistant-skill-guidance');
      if(route.proofTool.startsWith('assistant-skill:')||route.proofTool.startsWith('assistant_secret_skill_')||route.proofTool.startsWith('assistant_secret_browser_')||route.proofTool.startsWith('assistant_secret_generate_')){
        const stored=await store.get({origin:identity.origin,kind:'company_encryption',id:pass.companyId,deviceId:identity.deviceId});
        if(stored?.assistantId===identity.assistantId&&stored.deviceId===identity.deviceId&&stored.companyId===pass.companyId
          &&typeof stored.record?.fingerprint==='string'&&/^[A-Za-z0-9_-]{40,128}$/u.test(stored.record.fingerprint)){
          skillFingerprint=stored.record.fingerprint;headers.set('x-trelio-assistant-source-encryption-fingerprint',skillFingerprint);
        }
        if(skillRead && ['assistant-skill:resolve','assistant-skill:remote-resolve'].includes(route.proofTool))headers.set('x-trelio-assistant-skill-guidance','1');
      }
      if(privateSkill && route.proofTool.startsWith('assistant-skill:'))headers.set('x-trelio-assistant-secret-checkout',
        JSON.stringify({grantId:privateSkill.grantId,runId:privateSkill.runId}));
      headers.set('x-trelio-assistant-pass',JSON.stringify(locator));
      headers.set('x-trelio-assistant-proof',JSON.stringify(proof));
      if(encryptionRuntime)headers.set('x-trelio-assistant-encryption-protocol','1');
      await withCredential(credential=>{headers.set('authorization',`Bearer ${credential}`);});
      await assertIdentity();
      url.pathname=rewritten;
      return {url,headers,options:{redirect:'error',credentials:'omit',cache:'no-store',...(bodyOverride?{body:bodyOverride}:{})}};
    },
  });
};

/** Post-capture structural hint, never another provider executor or a body
 * journal. Only an explicit send opt-in and the SAME selected account may find
 * native owner-selected source coordinates in this company/device. Both reads
 * retain current source/project/pass generations; no UUID/hash is invented.
 * A source outage or metadata failure cannot erase an already positive send or
 * become a reason to send again. The existing native bind remains independent. */
export const createAssistantOutgoingConversationObserver=({identity,client,host,signal,now=Date.now})=>{
  const tickets=new WeakSet();
  const current=async expected=>{
    signal?.throwIfAborted();
    const pass=validateAssistantActivePass(await host.readActivePass(),identity);
    if(expected&&JSON.stringify(pass)!==JSON.stringify(expected))throw new Error();
    const live=await client.readTaskPass({companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId},signal);
    if(live.state!=='leased'||['passId','deliveryId','threadId','bindingId','bindingRevision'].some(key=>live[key]!==pass[key])
      ||!Number.isFinite(Date.parse(live.leaseExpiresAt))||Date.parse(live.leaseExpiresAt)<=now())throw new Error();
    return pass;
  };
  const candidates=(rows,input,pass)=>rows.filter(row=>row.state==='active'&&row.companyId===pass.companyId
    &&row.deviceId===identity.deviceId&&row.skillId===input.artifact.skillId&&row.localAccountId===input.executionContext.account.id
    &&(row.projectId===null||row.projectId===input.executionContext.projectId)
    &&(row.skillId!=='max-web'||row.maxChatUrl==null||row.maxChatUrl===input.chat));
  return Object.freeze({
    async prepare(input){
      const provider={'telegram-mtproto':'telegram','email-imap-smtp':'email','max-web':'max'}[input.artifact?.skillId];
      const args=input.runtimeArguments;
      if(!provider||args?.[0]!=='send'||!args.includes('--conversation-reference'))return null;
      const ticket={provider,ready:false};tickets.add(ticket);
      try{
        const pass=await current();
        if(input.executionContext?.companyId!==pass.companyId||!UUID.test(input.executionContext.account?.id??''))return ticket;
        const chatFlags=args.flatMap((arg,index)=>arg==='--chat'?[index]:[]);
        const chat=chatFlags.length===1?args[chatFlags[0]+1]:null;
        const selected={artifact:{skillId:input.artifact.skillId},chat,executionContext:{companyId:input.executionContext.companyId,
          projectId:input.executionContext.projectId??null,account:{id:input.executionContext.account.id}}};
        const rows=candidates(await client.sourceAccounts(pass.companyId,signal),selected,pass);
        if(!rows.length)return ticket;
        await current(pass);Object.assign(ticket,{ready:true,pass,input:selected,rows});
      }catch{/* Closed optional metadata failure. Never raw provider/native text. */}
      return ticket;
    },
    async project(ticket,result){
      if(!tickets.has(ticket))fail('ASSISTANT_SOURCE_SCOPE_CHANGED');tickets.delete(ticket);
      let value;try{value=JSON.parse(result.stdout);}catch{return result;}
      // Preview, scheduled and unknown/partial delivery never claim that a
      // first outgoing message is ready to route. Preserve their exact result.
      if(!object(value)||value.sent!==true||value.scheduled===true)return result;
      let routing={state:'unavailable',code:'ASSISTANT_SOURCE_ROUTE_CONTEXT_UNAVAILABLE',automaticRetryAllowed:false};
      try{
        const ref=value.conversationReference;
        if(!ticket.ready||!object(ref)||ref.available!==true||!assistantConversationKeyMatches(ticket.provider,ref.conversationKey))throw new Error();
        await current(ticket.pass);
        const live=candidates(await client.sourceAccounts(ticket.pass.companyId,signal),ticket.input,ticket.pass);
        const rows=ticket.rows.filter(row=>live.some(next=>['id','revision','companyId','deviceId','localAccountId','projectId','skillId','state','maxChatUrl']
          .every(key=>next[key]===row[key])));
        if(!rows.length)throw new Error();
        await current(ticket.pass);
        routing={state:'ready',conversationKey:ref.conversationKey,
          candidates:rows.map(row=>({sourceId:row.id,sourceRevision:row.revision})),automaticRetryAllowed:false};
      }catch{/* Send remains positive. Only explicit native bind may establish routing. */}
      const stdout=JSON.stringify({...value,assistantSourceConversation:routing})+'\n';
      // Keep the existing task capture ceiling. A missing optional hint is
      // unavailable; it never destroys an already positive provider result.
      return Buffer.byteLength(stdout,'utf8')<=3*1024*1024?{...result,stdout}:result;
    },
  });
};

/** Pure syntax boundary shared by pre-send privacy admission and the exact
 * source reader. The account selector is parsed by the SAME catalogue grammar;
 * this function performs no account/native/network I/O and grants no read or
 * owner authority. The observer still matches the original frozen inbox ref
 * and repeats current native source/task/route checks before provider work. */
export const parseAssistantSourceReadReference = ({skillId,arguments:rawArguments}) => {
  if(!['telegram-mtproto','email-imap-smtp','max-web'].includes(skillId))return null;
  if(!Array.isArray(rawArguments)||rawArguments.length>11||rawArguments.some(value=>typeof value!=='string'))
    fail('ASSISTANT_SOURCE_READ_REQUIRED');
  let selected;try{selected=splitAccountArguments(rawArguments);}catch{fail('ASSISTANT_SOURCE_READ_REQUIRED');}
  const args=selected.providerArguments;
  if(args[0]!=='read-reference')return null;
  const email=skillId==='email-imap-smtp',max=skillId==='max-web',provider=email?'email':max?'max':'telegram';
  if(args.length!==9)fail('ASSISTANT_SOURCE_READ_REQUIRED');
  const fields=new Map(),allowed=email?['--uid','--uid-validity','--expected-revision','--expected-conversation-key']
    :['--chat','--message-id','--expected-revision','--expected-conversation-key'];
  for(let i=1;i<args.length;i+=2){
    if(!allowed.includes(args[i])||fields.has(args[i]))fail('ASSISTANT_SOURCE_READ_REQUIRED');
    fields.set(args[i],args[i+1]);
  }
  const positive=value=>typeof value==='string'&&/^[1-9]\d{0,18}$/u.test(value);
  const chat=fields.get('--chat'),eventRevision=fields.get('--expected-revision'),conversationKey=fields.get('--expected-conversation-key');
  // Positional shape alone is not a privacy boundary: an approved flag could
  // otherwise carry arbitrary protected prose. Admit only the provider-bound
  // opaque hashes and native numeric selectors already used by the inbox.
  if(!/^[0-9a-f]{64}$/u.test(eventRevision??'')||!assistantConversationKeyMatches(provider,conversationKey)
    ||(email?!positive(fields.get('--uid'))||!positive(fields.get('--uid-validity'))
      :!positive(fields.get('--message-id'))||(max?!assistantMaxChatUrl(chat):typeof chat!=='string'||!/^-?[1-9]\d{0,18}$/u.test(chat))))
    fail('ASSISTANT_SOURCE_READ_REQUIRED');
  const eventId=email?`uid:${fields.get('--uid-validity')}:${fields.get('--uid')}`
    :`message:${max?chat.slice('https://web.max.ru/'.length):chat}:${fields.get('--message-id')}`;
  return Object.freeze({provider,accountId:selected.accountId===null?null:selected.accountId.toLowerCase(),eventId,eventRevision,
    conversationKey,...(email?{}:{chat})});
};

/** Shared exact signed read result guard. A body remains process-local; this
 * validates evidence, never processing/owner identity or provider ACK authority. */
const validateAssistantSourceReadResult=({value,provider,reference})=>{
  const email=provider==='email',max=provider==='max';
  if(!object(value)||value.schemaVersion!==1||value.protocol!==(email?'email-message-read/v1':max?'max-message-read/v1':'telegram-message-read/v1')
        ||value.reference?.id!==reference.id||value.reference?.revision!==reference.revision
        ||value.reference?.conversationKey!==reference.conversationKey||!object(value.message)
        ||!object(value.coverage)||value.coverage.textComplete!==true||value.coverage.attachmentsContentRead!==false
        ||value.readState?.marksRead!==false||value.readState.readReceiptsSent!==false
        ||(email?typeof value.message.body!=='string'||value.coverage.otherMessagesIncluded!==false||!/^[0-9a-f]{64}$/u.test(value.originalSha256??'')
          ||reference.id!==`uid:${value.reference.uidValidity}:${value.reference.uid}`
          :value.message.textTruncated!==false||value.coverage.contextIncluded!==false
            ||max&&(typeof value.message.text!=='string'||value.coverage.nativeMessageVerified!==true||value.coverage.otherMessagesIncluded!==false)
            ||value.readState.mode!=='history-only'||value.readState.viewsRegistered!==false))fail('ASSISTANT_SOURCE_READ_INVALID');
  return value;
};

/** A trusted observer of the SAME signed task executor, not a second provider.
 * Only an exact original queued read-reference can earn a private read slot.
 * Native source/route/pass reads happen before AND after provider I/O; the
 * actual account-scoped HMAC is checked by the signed provider before its body
 * fetch. Successful EOF output is inspected in RAM and never persisted here.
 * A read slot still is NOT a processing receipt or permission to issue ACK. */
export const createAssistantSourceReadObserver=({identity,client,host,withInbox,signal,now=Date.now})=>{
  if(typeof withInbox!=='function')fail('ASSISTANT_SOURCE_READ_REQUIRED');
  const tickets=new WeakSet();
  const current=async expected=>{
    signal?.throwIfAborted();
    const pass=validateAssistantActivePass(await host.readActivePass(),identity);
    if(expected&&JSON.stringify(expected)!==JSON.stringify(pass))fail('ASSISTANT_SOURCE_SCOPE_CHANGED');
    const live=await client.readTaskPass({companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId},signal);
    if(live.state!=='leased'||['passId','deliveryId','threadId','bindingId','bindingRevision'].some(key=>live[key]!==pass[key])
      ||!Number.isFinite(Date.parse(live.leaseExpiresAt))||Date.parse(live.leaseExpiresAt)<=now())fail('ASSISTANT_PASS_REVIEW_REQUIRED');
    return pass;
  };
  const authorize=async(pass,ref,{routeRequired=true}={})=>{
    await current(pass);
    const sources=await client.sourceAccounts(pass.companyId,signal);
    const row=sources.find(row=>row.id===ref.sourceId);
    if(!row||row.state!=='active'||row.deviceId!==identity.deviceId||row.revision!==ref.sourceRevision
      ||row.skillId!==({telegram:'telegram-mtproto',email:'email-imap-smtp',max:'max-web'}[ref.scope.provider])
      ||row.localAccountId!==ref.scope.accountId)fail('ASSISTANT_SOURCE_SCOPE_CHANGED');
    if(!routeRequired)return row;
    const routes=await client.sourceRoutes({companyId:pass.companyId,sourceId:row.id,sourceRevision:row.revision,
      routeIds:[ref.routeId]},signal);
    if(!routes.some(route=>route.id===ref.routeId&&route.bindingId===pass.bindingId&&route.bindingRevision===pass.bindingRevision
      &&route.taskId===pass.taskId))fail('ASSISTANT_SOURCE_SCOPE_CHANGED');
    return row;
  };
  return Object.freeze({
    async prepare({artifact,executionContext,runtimeArguments}){
      if(!['telegram-mtproto','email-imap-smtp','max-web'].includes(artifact?.skillId)||runtimeArguments?.[0]!=='read-reference')return null;
      const parsed=parseAssistantSourceReadReference({skillId:artifact.skillId,arguments:runtimeArguments});
      if(!parsed)fail('ASSISTANT_SOURCE_READ_REQUIRED');
      const {provider,eventId,eventRevision,conversationKey,chat}=parsed,max=provider==='max';
      const pass=await current();
      if(executionContext?.companyId!==pass.companyId||!UUID.test(executionContext.account?.id??''))fail('ASSISTANT_SOURCE_SCOPE_CHANGED');
      const refs=await withInbox(inbox=>inbox.externalDeliveryReferences(pass));
      const matched=refs.filter(row=>row.scope.provider===provider&&row.scope.accountId===executionContext.account.id
        &&row.event_id===eventId&&row.event_revision===eventRevision
        &&row.conversation_key===conversationKey);
      if(matched.length!==1)fail('ASSISTANT_SOURCE_READ_REQUIRED');
      const ref=matched[0],source=await authorize(pass,ref);
      if(source.projectId!==null&&executionContext.projectId!==source.projectId||max&&source.maxChatUrl!=null&&source.maxChatUrl!==chat)fail('ASSISTANT_SOURCE_SCOPE_CHANGED');
      const ticket=Object.freeze({pass,ref});tickets.add(ticket);return ticket;
    },
    async commit(ticket,{stdout}){
      if(!tickets.has(ticket))fail('ASSISTANT_SOURCE_READ_REQUIRED');tickets.delete(ticket);
      let value;try{value=JSON.parse(stdout);}catch{fail('ASSISTANT_SOURCE_READ_INVALID');}
      const {pass,ref}=ticket;
      const email=ref.scope.provider==='email',max=ref.scope.provider==='max';
      validateAssistantSourceReadResult({value,provider:ref.scope.provider,reference:{id:ref.event_id,revision:ref.event_revision,conversationKey:ref.conversation_key}});
      await authorize(pass,ref);
      await withInbox(inbox=>{
        // Repeat the immutable local snapshot after asynchronous native reads.
        const rows=inbox.externalDeliveryReferences(pass,{selected:[{sourceId:ref.sourceId,sourceRevision:ref.sourceRevision,
          routeId:ref.routeId,eventOrdinal:ref.eventOrdinal}]});
        if(rows.length!==1||rows[0].event_key!==ref.event_key)fail('ASSISTANT_SOURCE_SCOPE_CHANGED');
        inbox.recordExternalRead(ref.scope,{deliveryId:pass.deliveryId,eventKey:ref.event_key,
          sourceRevision:ref.sourceRevision,routeId:ref.routeId,...(email?{originalSha256:value.originalSha256}:{})});
      });
    },
    async confirmProcessing(pass,selected){
      // Called only by the observed hook immediately before its same-session
      // signature. The model may select semantic work, never assert a read.
      const refs=await withInbox(inbox=>inbox.externalDeliveryReferences(pass,{selected,requireRead:true,allowTaskDone:true}));
      // The task may have become done after the actual body read. This
      // signature proves that read, not permission: native completion checks
      // the exact stored route/task/source again in its closing transaction.
      // Do not grant a new read or resurrect a done routing inventory here.
      for(const ref of refs)await authorize(pass,ref,{routeRequired:false});
      await withInbox(inbox=>inbox.externalDeliveryReferences(pass,{selected,requireRead:true,allowTaskDone:true}));
      return selected;
    },
  });
};

/** Native encrypted get_agent_skill uses the SAME signed runtime resolver and
 * response projector. Only instructions/config ciphertext is opened locally;
 * package execution still needs its separate task proof and signed loader. */
const nativeCompanySecretGuidance=raw=>Array.isArray(raw?.companyConnection?.secretBindings)
  &&raw.companyConnection.secretBindings.length>0&&raw.assistantGuidance?.structuredContent?.assistantExecution?.privateAuthentication;
export const materializeAssistantEncryptedSkill = async ({origin,descriptor,signal,common}) => {
  common??=await import('./trelio-workspace.mjs');
  const selected=validateAssistantEncryptedSkillRead(descriptor),profile=common.currentWorkspaceExecutionProfile();
  if(profile?.kind!=='digital_assistant'||typeof profile.hydrateSkillRuntimeResolution!=='function')fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  const token=await common.requireToken(origin);
  const response=await common.request(origin,token,selected.executionKind==='remote_mcp'?'/api/agent-skills/remote-mcp/resolve':'/api/agent-skills/runtime/resolve',{method:'POST',signal,
    headers:{'content-type':'application/json'},body:JSON.stringify({companyId:selected.companyId,projectId:selected.projectId,
      skillId:selected.skillId,expectedReleaseId:selected.releaseId})});
  const raw=await readAssistantEncryptedSnapshotResponse(response,common);
  if(raw.releaseId!==selected.releaseId||raw.company?.id!==selected.companyId||(selected.executionKind==='remote_mcp'?raw.localIdentity?.skillId:raw.artifact?.skillId)!==selected.skillId
    ||(raw.localIdentity?.projectId??null)!==selected.projectId||!raw.assistantGuidance)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  const {rawResolution,companyEncryption}=await profile.hydrateSkillRuntimeResolution(raw,common,signal);
  if (selected.executionKind === 'remote_mcp') {
    const native = rawResolution.assistantGuidance, remote = native?.structuredContent?.remoteMcpExecution;
    if (!remote || remote.releaseId !== selected.releaseId || native.structuredContent.skill?.id !== selected.skillId)
      fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
    native.content = [{ type:'text', text:'Current skill instructions and assistant execution capability are in structuredContent.' }];
    native.structuredContent = { ...native.structuredContent, runtimeExecution:null,
      remoteMcpExecution:{...remote,updatePolicy:'fresh_current_pass',localMcpServer:'trelio-assistant',
        tools:{connect:'connect_remote_agent_skill',doctor:'doctor_remote_agent_skill',call:'call_remote_agent_skill_tool'}},
      assistantExecution:{state:'shared_remote_mcp',automaticFallbackAllowed:false} };
    const {compactLocalNativeMcpResult}=await import('./trelio-mcp-results.mjs');
    return compactLocalNativeMcpResult('get_agent_skill',native,selected.arguments);
  }
  const pending=rawResolution?.trust?.requiresDeviceConsent===true&&rawResolution.trust.consentId===null;
  const resolved=common.normalizeResolvedSkillRuntimeArtifact(rawResolution,{allowPendingEncryptedConsent:pending});
  const companyRuntime=resolved.trust.level==='company_unverified'&&resolved.trust.requiresDeviceConsent
    &&['company_unverified','platform_verified'].includes(resolved.trust.artifactLevel);
  if(!(companyRuntime||resolved.artifact.contentProtection==='plain'&&resolved.trust.level==='platform_verified'
    &&resolved.trust.artifactLevel==='platform_verified'&&!resolved.trust.requiresDeviceConsent)
    ||!companyRuntime&&resolved.companyConnection?.secretBindings.length&&!nativeCompanySecretGuidance(rawResolution))fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
  const setupRequested=selected.arguments.sections?.includes('connection')===true;
  let inspected=null;
  if(pending||resolved.artifact.contentProtection==='company_e2ee_v1'&&(setupRequested||resolved.companyConnection?.secretBindings.length)){
    if(resolved.artifact.contentProtection!=='company_e2ee_v1'||!companyEncryption)fail('ASSISTANT_SKILL_OWNER_CONSENT_REQUIRED');
    // SAME verifier, bounded encrypted download, TRELIOE1/AAD decrypt, complete
    // manifest equality and ephemeral cleanup. This is inspection, never an
    // executable cache or a provider launch, before exact owner approval.
    inspected=await common.inspectEncryptedAgentSkillRuntimeForConsent({origin,token,packageUrl:resolved.packageUrl,
      artifact:resolved.artifact,companyEncryption,inspectHumanInputCommands:setupRequested,inspectSecretCommands:Boolean(resolved.companyConnection?.secretBindings.length)});
  }
  const native=rawResolution.assistantGuidance,execution=native?.structuredContent?.runtimeExecution;
  if(!execution||execution.releaseId!==selected.releaseId||native.structuredContent.skill?.id!==selected.skillId)
    fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
  native.content=[{type:'text',text:'Current skill instructions and assistant execution capability are in structuredContent.'}];
  const privateAuthentication=inspected?.secretCommands?.length?{
    state:'available',verificationRequired:true,providerOutputReturned:false,
    commands:inspected.secretCommands.flatMap(command=>{
      const binding=resolved.companyConnection?.secretBindings.find(row=>row.key===command.bindingKey&&row.status==='active'&&row.hasValue),
        nativeBinding=native.structuredContent?.assistantExecution?.privateAuthentication?.bindings?.find(row=>row.key===command.bindingKey);
      if(!binding||!UUID.test(nativeBinding?.secretId??''))return [];
      return [{id:command.id,localAction:{server:'trelio-assistant',tool:'continue_assistant_workspace_action',arguments:{schemaVersion:1,
        operation:'secret_skill_prepare',parameters:{secretId:nativeBinding.secretId,runId:'<active own task Run UUID>',fieldKey:command.fieldKey,
          environmentVariable:command.environmentVariable,skill:{companyId:selected.companyId,...(selected.projectId?{projectId:selected.projectId}:{}),
            skillId:selected.skillId,releaseId:selected.releaseId,runtimeSessionId:native.structuredContent.runtimeSessionId??execution.localAction.arguments.parameters.runtimeSessionId,
            commandId:command.id}}}}}];
    })}:native.structuredContent.assistantExecution?.privateAuthentication;
  const runtimeConsent=native.structuredContent.assistantExecution?.runtimeConsent;
  const accountSetup=setupRequested&&inspected?.humanInputCommands?.length
    ?{state:'owner_review_required',operation:'setup_skill_account',continuation:'skill_account_setup',
      commands:inspected.humanInputCommands.map(({id,purpose,maximumDurationMs})=>({id,purpose,...(maximumDurationMs===undefined?{}:{maximumDurationMs})}))}
    :native.structuredContent.assistantExecution?.accountSetup;
  if(pending&&(!runtimeConsent||runtimeConsent.state!=='owner_review_required'
    ||runtimeConsent.fields?.runtimeArtifactId!==resolved.artifact.id||runtimeConsent.fields.releaseId!==resolved.releaseId
    ||runtimeConsent.fields.packageSha256!==resolved.artifact.packageSha256))fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
  native.structuredContent={...native.structuredContent,runtimeExecution:{...execution,localAction:{...execution.localAction,
    server:'trelio-assistant',tool:'continue_assistant_workspace_action'}},remoteMcpExecution:null,
    // Native public setup discovery is already signed/current-scope guidance.
    // Keep its setup view for ordinary instructions/execution reads as well;
    // the connection section only controls local inspection of opaque recipes.
    // Advertising that view never consumes owner approval or launches input.
    assistantExecution:{state:pending||Boolean(accountSetup)?'shared_runtime_setup':'shared_runtime',automaticFallbackAllowed:false,
      ...(runtimeConsent?{runtimeConsent:{...runtimeConsent,...(inspected?{localInspection:{capabilities:inspected.capabilities,
        packageSizeBytes:inspected.packageSizeBytes}}:{})}}:{}),...(accountSetup?{accountSetup}:{}),...(privateAuthentication?{privateAuthentication}:{})}};
  const {compactLocalNativeMcpResult}=await import('./trelio-mcp-results.mjs');
  return compactLocalNativeMcpResult('get_agent_skill',native,selected.arguments);
};

/** Exact signed human-input recipe selected locally, never model argv.
 * This uses the SAME metadata hydrator and signature/TRELIOE1 inspector for
 * public or private artifacts. Current device consent is required first. */
export const inspectAssistantSkillAccountSetupForOwner=async({origin,companyId,fields,signal,common})=>{
  const selected=normalizeAssistantSkillAccountSetupFields(fields);common??=await import('./trelio-workspace.mjs');
  const profile=common.currentWorkspaceExecutionProfile();
  if(profile?.kind!=='digital_assistant'||typeof profile.hydrateSkillRuntimeResolution!=='function')fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  const token=await common.requireToken(origin);
  const response=await common.request(origin,token,'/api/agent-skills/runtime/resolve',{method:'POST',signal,
    headers:{'content-type':'application/json'},body:JSON.stringify({companyId,projectId:selected.projectId,skillId:selected.skillId,expectedReleaseId:selected.releaseId})});
  const raw=await readAssistantEncryptedSnapshotResponse(response,common);
  const hydrated=await profile.hydrateSkillRuntimeResolution(raw,common,signal);
  const resolved=common.normalizeResolvedSkillRuntimeArtifact(hydrated.rawResolution);
  if(resolved.company.id!==companyId||resolved.releaseId!==selected.releaseId||resolved.artifact.skillId!==selected.skillId
    ||(resolved.localIdentity?.projectId??null)!==selected.projectId)fail('ASSISTANT_SKILL_SETUP_REQUIRED');
  const inspected=await common.inspectEncryptedAgentSkillRuntimeForConsent({origin,token,packageUrl:resolved.packageUrl,
    artifact:resolved.artifact,companyEncryption:hydrated.companyEncryption,humanInputCommandId:selected.commandId});
  if(!inspected.capabilities.includes('local-session')||!inspected.capabilities.includes('local-accounts-v1')||!inspected.humanInputCommand)
    fail('ASSISTANT_SKILL_SETUP_REQUIRED');
  return {command:inspected.humanInputCommand,artifactId:resolved.artifact.id,packageSha256:resolved.artifact.packageSha256,
    privateRuntime:resolved.artifact.contentProtection==='company_e2ee_v1'};
};

/** The SAME complete signed package/manifest inspector selects one private
 * authenticate recipe. Neither model argv nor a declaration field can replace
 * signature/consent, native company binding, Secret ACL or late consumption. */
export const inspectAssistantPrivateSkillRecipe=async({origin,parameters,signal,common})=>{
  common??=await import('./trelio-workspace.mjs');
  const profile=common.currentWorkspaceExecutionProfile(),skill=parameters.skill;
  if(profile?.kind!=='digital_assistant'||typeof profile.hydrateSkillRuntimeResolution!=='function')fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  const token=await common.requireToken(origin);
  const response=await common.request(origin,token,'/api/agent-skills/runtime/resolve',{method:'POST',signal,headers:{'content-type':'application/json'},
    body:JSON.stringify({companyId:skill.companyId,projectId:skill.projectId??null,skillId:skill.skillId,expectedReleaseId:skill.releaseId})});
  const raw=await readAssistantEncryptedSnapshotResponse(response,common),hydrated=await profile.hydrateSkillRuntimeResolution(raw,common,signal);
  const resolved=common.normalizeResolvedSkillRuntimeArtifact(hydrated.rawResolution);
  if(resolved.releaseId!==skill.releaseId||resolved.company.id!==skill.companyId||resolved.artifact.skillId!==skill.skillId
    ||(resolved.localIdentity?.projectId??null)!==(skill.projectId??null))fail('ASSISTANT_SECRET_SKILL_COMMAND_DENIED');
  if(resolved.artifact.contentProtection==='plain')return {privateRuntime:false};
  if(resolved.trust.level!=='company_unverified'||!resolved.trust.requiresDeviceConsent||!UUID.test(resolved.trust.consentId??''))
    fail('ASSISTANT_SKILL_OWNER_CONSENT_REQUIRED');
  const inspected=await common.inspectEncryptedAgentSkillRuntimeForConsent({origin,token,packageUrl:resolved.packageUrl,
    artifact:resolved.artifact,companyEncryption:hydrated.companyEncryption,secretCommandId:skill.commandId});
  const command=inspected.secretCommand,binding=resolved.companyConnection?.secretBindings.find(row=>row.key===command?.bindingKey&&row.status==='active'&&row.hasValue);
  if(!inspected.capabilities.includes('secret-checkout')||!command||command.purpose!=='authenticate'||!binding
    ||command.fieldKey!==parameters.fieldKey||command.environmentVariable!==parameters.environmentVariable)fail('ASSISTANT_SECRET_SKILL_COMMAND_DENIED');
  return {privateRuntime:true,recipe:command,artifactId:resolved.artifact.id,packageSha256:resolved.artifact.packageSha256};
};

/** Fresh encrypted private-package inspection for the owner question. The
 * exact native fields are compared again; model-supplied capability claims,
 * package paths and device/recipient selectors never enter the review. */
export const inspectAssistantSkillConsentForOwner=async({origin,companyId,fields,signal,common})=>{
  const selected=normalizeAssistantSkillConsentFields(fields);
  const result=await materializeAssistantEncryptedSkill({origin,descriptor:{schemaVersion:1,nativeTool:'get_agent_skill',companyId,
    projectId:selected.projectId,skillId:selected.skillId,releaseId:selected.releaseId,arguments:{sections:['instructions','execution']}},signal,common});
  const consent=result.structuredContent?.assistantExecution?.runtimeConsent;
  if(consent?.state!=='owner_review_required'||Object.keys(selected).some(key=>JSON.stringify(selected[key])!==JSON.stringify(consent.fields?.[key]))
    ||!object(consent.localInspection)||!Array.isArray(consent.localInspection.capabilities)
    ||consent.localInspection.capabilities.some(value=>typeof value!=='string'||!/^[a-z][a-z0-9-]{0,63}$/u.test(value)))fail('ASSISTANT_SKILL_CONSENT_CHANGED');
  return {capabilities:[...consent.localInspection.capabilities],packageSizeBytes:consent.localInspection.packageSizeBytes};
};

/** Host-private client. Model tools receive only projections from these named
 * operations; no method returns the credential or delegates an arbitrary URL. */
const intakeLocator=input=>({companyId:id(input.companyId),sourceId:id(input.sourceId),intakeId:id(input.intakeId)});
// Exact original UUIDs remain structural references, never provider message
// IDs. Validate their bounds before a native receipt can touch the journal.
const sourceRouteEventIds=value=>{
  if(!Array.isArray(value)||value.length>100||new Set(value).size!==value.length)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return value.map(id);
};
// The singular route predates event partitions. Decode its common fields the
// same way as a partition member so contradictory receipts cannot select a worker.
const intakeRoute=value=>{
  if(!object(value))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return {id:id(value.id),sourceId:id(value.sourceId),sourceRevision:revision(value.sourceRevision),
    bindingId:id(value.bindingId),bindingRevision:revision(value.bindingRevision),conversationKey:text(value.conversationKey,96),
    ...(value.eventIds!==undefined?{eventIds:sourceRouteEventIds(value.eventIds)}:{})};
};
const assistantReplyFileSelection=value=>{
  if(!object(value)||Object.keys(value).sort().join(',')!=='workspaceHead,workspaceId'
    ||!UUID.test(value.workspaceId??'')||!(/^[0-9a-f]{40,64}$/u).test(value.workspaceHead??''))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return {workspaceId:value.workspaceId,workspaceHead:value.workspaceHead};
};
const assistantReplyDocument=(value,{send=false}={})=>{
  if(!object(value)||Object.keys(value).sort().join(',')!==['fileName','sha256','sizeBytes','workspaceHead','workspaceId',...(send?['filePath']:[])].sort().join(',')
    ||typeof value.fileName!=='string'||!value.fileName||Buffer.byteLength(value.fileName)>255
    ||/[/\\\x00-\x1f]/u.test(value.fileName)||['.','..'].includes(value.fileName)
    ||!Number.isSafeInteger(value.sizeBytes)||value.sizeBytes<0||value.sizeBytes>20*1024*1024
    ||!(/^[0-9a-f]{64}$/u).test(value.sha256??'')||send&&!path.isAbsolute(value.filePath??''))fail('ASSISTANT_REPLY_FILE_UNAVAILABLE');
  const selected=assistantReplyFileSelection({workspaceId:value.workspaceId,workspaceHead:value.workspaceHead});
  return Object.freeze({...selected,fileName:value.fileName,sizeBytes:value.sizeBytes,sha256:value.sha256,...(send?{filePath:value.filePath}:{})});
};
const intakeProjection=(value,expected)=>{
  if(!object(value)||value.schemaVersion!==1||value.id!==expected.intakeId||value.sourceId!==expected.sourceId||value.companyId!==expected.companyId
    ||!['leased','ignored','created','routed','waiting_owner','redirected','cancelled','reply_pending','replied','reply_abandoned'].includes(value.state)||typeof value.readConfirmed!=='boolean'
    ||value.ownerPrivateRead!==undefined&&typeof value.ownerPrivateRead!=='boolean')fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  if(expected.eventId!==undefined&&value.eventId!==expected.eventId||expected.sourceRevision!==undefined&&value.sourceRevision!==expected.sourceRevision
    ||expected.threadId!==undefined&&expected.threadId!==null&&value.threadId!==expected.threadId)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  if(value.kind!==undefined&&!['owner_command','route_existing'].includes(value.kind))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  const routing=value.kind==='route_existing';
  if(value.unattachedLeaseExpiresAt!==undefined&&(!routing||value.state!=='leased'||value.threadId!==null
    ||value.readConfirmed||value.ownerPrivateRead!==false||value.taskId!==null||value.receiptId!==null
    ||value.unattachedLeaseExpiresAt!==value.leaseExpiresAt
    ||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value.unattachedLeaseExpiresAt)))
    fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  if(value.state==='reply_abandoned'&&(routing||value.readConfirmed!==true||value.ownerPrivateRead!==true
    ||value.taskId!==null||!UUID.test(value.receiptId??'')))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  if(expected.kind==='route_existing'&&(!routing||JSON.stringify(value.eventIds)!==JSON.stringify(expected.eventIds)))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  if(routing&&(!Array.isArray(value.eventIds)||!value.eventIds.length||value.eventIds.length>100||value.eventIds[0]!==value.eventId
    ||new Set(value.eventIds).size!==value.eventIds.length||value.eventIds.some(eventId=>!UUID.test(eventId??'')))
    ||!routing&&value.threadId===null||value.execution===null&&!(routing&&value.threadId===null&&['waiting_owner','redirected','cancelled'].includes(value.state)))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  const route=value.route?intakeRoute(value.route):null;
  let routes;
  if(value.routes!==undefined){
    if(value.state!=='routed'||!Array.isArray(value.routes)||!value.routes.length||value.routes.length>100)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    routes=value.routes.map(item=>({...intakeRoute(item),taskId:id(item.taskId)}));
    // Triage partitions an explicit batch. An owner command names its sole
    // original in eventId; its native receipt omits the top-level eventIds.
    const originals=routing?value.eventIds:[value.eventId];
    const selected=[...routes.flatMap(route=>route.eventIds),...sourceRouteEventIds(value.ignoredEventIds??[])];
    if(routes.some(route=>!route.eventIds?.length||route.sourceId!==value.sourceId||route.sourceRevision!==value.sourceRevision)
      ||new Set(routes.map(route=>route.id)).size!==routes.length||new Set(routes.map(route=>route.taskId)).size!==routes.length
      ||selected.length!==originals.length||new Set(selected).size!==selected.length||selected.some(id=>!originals.includes(id)))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  }
  if(!routing&&value.state==='routed'){
    if(!route||!value.readConfirmed||!UUID.test(value.receiptId??'')||!UUID.test(value.taskId??'')
      ||route.sourceId!==value.sourceId||route.sourceRevision!==value.sourceRevision||value.eventIds!==undefined
      ||!['telegram','max'].some(provider=>assistantConversationKeyMatches(provider,route.conversationKey))
      ||expected.conversationKey!==undefined&&route.conversationKey!==expected.conversationKey
      ||route.eventIds!==undefined&&(route.eventIds.length!==1||route.eventIds[0]!==value.eventId)
      ||value.ignoredEventIds!==undefined&&(!Array.isArray(value.ignoredEventIds)||value.ignoredEventIds.length!==0)
      ||value.route.taskId!==undefined&&value.route.taskId!==value.taskId)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    // A nonempty disjoint partition of one original has precisely one member.
    // Both wire forms must attest the same task and assignment. Older singular
    // receipts carry the task on the envelope and may omit explicit event IDs.
    if(routes){
      const [member]=routes;
      if(!route.eventIds||value.route.taskId!==value.taskId||member.taskId!==value.taskId
        ||['id','bindingId','bindingRevision','conversationKey'].some(field=>route[field]!==member[field]))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    }
  }
  const recovery=value.readOnlyRecovery===undefined?null:assistantReadOnlyRecoveryMetadata(value.readOnlyRecovery,{response:true});
  if(value.readOnlyRecovery!==undefined&&(!recovery||routing||value.taskId!==null
    ||!['leased','cancelled','reply_pending','replied','reply_abandoned'].includes(value.state))
    ||value.readOnlyRecoveryProtocolVersion!==undefined&&value.readOnlyRecoveryProtocolVersion!==1
    ||value.readOnlyReplyCorrectionProtocolVersion!==undefined&&value.readOnlyReplyCorrectionProtocolVersion!==1
    ||value.readOnlyContinuationProtocolVersion!==undefined&&value.readOnlyContinuationProtocolVersion!==1
    ||value.readOnlyCancelledContextRecoveryProtocolVersion!==undefined&&value.readOnlyCancelledContextRecoveryProtocolVersion!==1
    ||value.readOnlyCancelledSourceRecoveryProtocolVersion!==undefined&&value.readOnlyCancelledSourceRecoveryProtocolVersion!==1
    ||value.answeredSourceRecoveryProtocolVersion!==undefined&&value.answeredSourceRecoveryProtocolVersion!==1
    ||value.answeredSourceRecoveryClaimId!==undefined&&(!UUID.test(value.answeredSourceRecoveryClaimId)||routing||value.answeredSourceRecoveryProtocolVersion!==1)
    ||value.readOnlyGenerationCorrectionProtocolVersion!==undefined&&value.readOnlyGenerationCorrectionProtocolVersion!==1
    ||value.readOnlyReplyDispatchCorrectionProtocolVersion!==undefined&&value.readOnlyReplyDispatchCorrectionProtocolVersion!==1
    ||value.preparedOwnerReplyDeliveryProtocolVersion!==undefined&&value.preparedOwnerReplyDeliveryProtocolVersion!==1)
    fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  if(expected.readOnlyRecovery&&(!recovery||Object.keys(expected.readOnlyRecovery).some(key=>recovery[key]!==expected.readOnlyRecovery[key])))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return {schemaVersion:1,id:id(value.id),companyId:id(value.companyId),sourceId:id(value.sourceId),sourceRevision:revision(value.sourceRevision),
    ...(routing?{kind:'route_existing',eventIds:value.eventIds.map(id),...(value.companySelectionRequired===true?{companySelectionRequired:true}:{})}:{}),
    eventId:id(value.eventId),threadId:value.threadId===null?null:id(value.threadId),state:value.state,leaseExpiresAt:isoTimestamp(value.leaseExpiresAt),
    taskId:value.taskId===null?null:id(value.taskId),receiptId:value.receiptId===null?null:id(value.receiptId),
    ...(value.unattachedLeaseExpiresAt!==undefined?{unattachedLeaseExpiresAt:isoTimestamp(value.unattachedLeaseExpiresAt)}:{}),
    ...(value.readOnlyRecoveryProtocolVersion===1?{readOnlyRecoveryProtocolVersion:1}:{}),
    ...(value.readOnlyReplyCorrectionProtocolVersion===1?{readOnlyReplyCorrectionProtocolVersion:1}:{}),
    ...(value.readOnlyContinuationProtocolVersion===1?{readOnlyContinuationProtocolVersion:1}:{}),
    // This independent native response capability admits only the separately
    // certified cancelled-context root. Never infer it from continuation v1 or
    // a caller field: the coordinator needs the fresh device-codec observation.
    ...(value.readOnlyCancelledContextRecoveryProtocolVersion===1?{readOnlyCancelledContextRecoveryProtocolVersion:1}:{}),
    ...(value.readOnlyCancelledSourceRecoveryProtocolVersion===1?{readOnlyCancelledSourceRecoveryProtocolVersion:1}:{}),
    ...(value.answeredSourceRecoveryProtocolVersion===1?{answeredSourceRecoveryProtocolVersion:1}:{}),
    ...(value.answeredSourceRecoveryClaimId!==undefined?{answeredSourceRecoveryClaimId:id(value.answeredSourceRecoveryClaimId)}:{}),
    ...(value.readOnlyGenerationCorrectionProtocolVersion===1?{readOnlyGenerationCorrectionProtocolVersion:1}:{}),
    ...(value.readOnlyReplyDispatchCorrectionProtocolVersion===1?{readOnlyReplyDispatchCorrectionProtocolVersion:1}:{}),
    ...(value.preparedOwnerReplyDeliveryProtocolVersion===1?{preparedOwnerReplyDeliveryProtocolVersion:1}:{}),
    ...(recovery?{readOnlyRecovery:recovery}:{}),
    ...(value.replyFile!==undefined?{replyFile:assistantReplyFileSelection(value.replyFile)}:{}),
    readConfirmed:value.readConfirmed,ownerPrivateRead:value.ownerPrivateRead===true,execution:value.execution===null?null:executionConfiguration(value.execution),
    ...(routes?{routes,ignoredEventIds:sourceRouteEventIds(value.ignoredEventIds??[])}:{}),
    ...(value.redirect?{redirect:{sourceId:id(value.redirect.sourceId),companyId:id(value.redirect.companyId),sourceRevision:revision(value.redirect.sourceRevision)}}:{}),
    ...(route?{route}:{})};
};

/** Fixed host wire receipt, never a model tool or a content cache. Echo every
 * native binding; silently dropping a field would admit a different original.
 * Null is meaningful only for exact read after an unknown prepare outcome. */
const triageIgnoreEventIds=value=>{
  if(!Array.isArray(value)||!value.length||value.length>100)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
  const ids=value.map(id);
  if(new Set(ids).size!==ids.length)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
  return ids;
};
const rejectedTriageIgnoreRequest=input=>({...intakeLocator(input),sourceRevision:revision(input.sourceRevision),threadId:id(input.threadId),
  originalReceiptId:id(input.originalReceiptId),terminalTurnId:id(input.terminalTurnId),eventIds:triageIgnoreEventIds(input.eventIds)});
const rejectedTriageIgnoreResult=(value,expected)=>{
  if(!object(value)||Object.keys(value).sort().join(',')!=='resolution,schemaVersion'||value.schemaVersion!==1)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  const r=value.resolution;
  if(r===null)return null;
  if(!object(r)||Object.keys(r).sort().join(',')!=='companyId,deviceId,eventIds,intakeId,originalReceiptId,ownerUserId,receiptId,schemaVersion,sourceId,sourceRevision,state,terminalTurnId,threadId'
    ||r.schemaVersion!==1||r.state!=='ignored'||Object.entries(expected).some(([key,field])=>key==='eventIds'
      ?JSON.stringify(r.eventIds)!==JSON.stringify(field):r[key]!==field))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return {...intakeLocator(r),sourceRevision:revision(r.sourceRevision),threadId:id(r.threadId),originalReceiptId:id(r.originalReceiptId),
    terminalTurnId:id(r.terminalTurnId),receiptId:id(r.receiptId),eventIds:triageIgnoreEventIds(r.eventIds),state:'ignored'};
};

export const assistantPreparedOwnerReplyReceipt=(value,expected)=>{
  if(!object(value)||Object.keys(value).sort().join(',')!==['schemaVersion','intakeId','sourceId','sourceRevision','deviceId','localAccountId',
    'ownerIdentityId','ownerUserId','eventId','threadId','originalReceiptId','terminalTurnId','previousPrerequisiteKey','prerequisiteKey',
    'clientRequestId','receiptId','leaseExpiresAt','state','confirmedAt'].sort().join(',')||value.schemaVersion!==1
    ||!['pending','replied'].includes(value.state)||['previousPrerequisiteKey','prerequisiteKey'].some(key=>typeof value[key]!=='string'||!(/^[0-9a-f]{64}$/u).test(value[key]))
    ||value.previousPrerequisiteKey===value.prerequisiteKey||(value.state==='pending')!==(value.confirmedAt===null))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  const parsed={schemaVersion:1,...Object.fromEntries(['intakeId','sourceId','deviceId','localAccountId','ownerIdentityId','ownerUserId','eventId','threadId',
    'originalReceiptId','terminalTurnId','clientRequestId','receiptId'].map(key=>[key,id(value[key])])),sourceRevision:revision(value.sourceRevision),
    previousPrerequisiteKey:value.previousPrerequisiteKey,prerequisiteKey:value.prerequisiteKey,leaseExpiresAt:isoTimestamp(value.leaseExpiresAt),
    state:value.state,confirmedAt:value.confirmedAt===null?null:isoTimestamp(value.confirmedAt)};
  if(expected&&Object.keys(expected).some(key=>key!=='companyId'&&parsed[key]!==expected[key]))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  return Object.freeze(parsed);
};

export const createAssistantDeviceClient = ({ origin, assistantId, deviceId, store, http }) => {
  origin = originOf(origin); assistantId = id(assistantId); deviceId = id(deviceId);
  if (!store || typeof store.get !== 'function' || typeof http !== 'function') fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
  const call = async (operation, body, signal) => http(operation, body,
    await loadAssistantDeviceCredential({ origin, assistantId, deviceId, store }), signal);
  const taskWriterRetirement=async(input,action,signal)=>{
    const locators=['companyId','taskId','passId','bindingId','deliveryId','threadId','clientRequestId'];
    const scope={...Object.fromEntries(locators.map(key=>[key,id(input[key])])),
      bindingRevision:revision(input.bindingRevision),leaseRevision:revision(input.leaseRevision)};
    let value;
    try{value=await call('passWriterRetirement',{...scope,action},signal);}
    catch(error){
      // Capability probing is an exact read against this endpoint. Current
      // ownership/ACL denials and every attempted retirement remain errors.
      if(action==='read'&&error instanceof AssistantTransportError&&error.status===404&&error.code==='ASSISTANT_TRANSPORT_REJECTED')return null;
      throw error;
    }
    if(value.schemaVersion!==1||value.clientRequestId!==scope.clientRequestId)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    if(action==='read'&&value.state==='eligible'){
      if(Object.keys(value).sort().join(',')!=='clientRequestId,schemaVersion,scope,state'||!object(value.scope)
        ||Object.keys(value.scope).sort().join(',')!==Object.keys(scope).filter(key=>key!=='clientRequestId').sort().join(',')
        ||Object.entries(value.scope).some(([key,field])=>field!==scope[key]))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return Object.freeze({state:'eligible'});
    }
    if(value.state!=='retired'||Object.keys(value).sort().join(',')!=='clientRequestId,receipt,schemaVersion,state')
      fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    let receipt;
    try{receipt=validateAssistantTaskWriterRetirement(value.receipt);}
    catch{fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');}
    if(receipt.assistantId!==assistantId||receipt.deviceId!==deviceId||Object.entries(scope)
      .some(([key,field])=>key!=='clientRequestId'&&receipt[key]!==field))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    return Object.freeze({state:'retired',receipt});
  };
  const materialBasis=basis=>{
    if(basis===null)return null;
    if(!object(basis)||Object.keys(basis).sort().join(',')!=='receiptId,workspaceHead,workspaceId'
      || !/^[0-9a-f]{40,64}$/u.test(basis.workspaceHead??''))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    return Object.freeze({receiptId:id(basis.receiptId),workspaceId:id(basis.workspaceId),workspaceHead:basis.workspaceHead});
  };

  // Both stage-specific selectors carry the same structural checkpoint.
  // A server without the strict additive selector gives no evidence. An
  // access denial or a partial success must never look like an empty draft.
  const readTaskCheckpointEvidence=async(key,input,signal)=>{
    const expectedLeaseRevision=revision(input.expectedLeaseRevision);
    const body={companyId:id(input.companyId),taskId:id(input.taskId),passId:id(input.passId),
      [key]:{expectedLeaseRevision}};
    let value;
    try{value=await call('passRead',body,signal);}
    catch(error){
      if(error instanceof AssistantTransportError&&error.status===400&&error.code==='ASSISTANT_TRANSPORT_REJECTED')return null;
      throw error;
    }
    if(value.passId!==body.passId||!Object.hasOwn(value,key))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    if(value[key]===null)return null;
    if(value.state!=='review_required'||value.leaseRevision!==expectedLeaseRevision||value.businessReady!==false
      ||key!=='portableFinishEvidence'&&value.workMode!=='task')fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    const validate=key==='localDraftEvidence'?validateAssistantLocalDraftBasis:validateAssistantWorkspaceCheckpoint;
    try{return Object.freeze(validate(value[key]));}
    catch{fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');}
  };

  const registerObservedRuntime=async(input,signal,intake=false)=>{
      const retiredPass=input.retiredPass===undefined?null:validateAssistantRetiredPass(input.retiredPass);
      const reconcile=input.retiredReconcile===undefined?null:validateAssistantRetiredReconcile(input.retiredReconcile);
      const scheduled=input.retiredScheduled===undefined?null:validateAssistantScheduledLink(input.retiredScheduled,reconcile);
      if(reconcile&&(intake||retiredPass||reconcile.passId===input.passId))fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      if(retiredPass&&(intake||input.previousRuntimeSessionId!==undefined))fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      // The exact pass and signed session stay the same across Codex
      // installations. The native observation can arrive over MCP or the
      // legacy hook while existing devices are being moved.
      if(!object(input.observation) || input.observation.schemaVersion!==1 || input.observation.clientFamily!=='codex'
        || !['codex_hook','codex_mcp'].includes(input.observation.source) || input.observation.evidenceLevel!=='local_observed'
        || !/^[a-z0-9._:+/-]{1,255}$/iu.test(input.observation.modelId??'')
        || ![null,'low','medium','high','xhigh','max','ultra'].includes(input.observation.effortLevel)
        || !Number.isFinite(Date.parse(input.observation.observedAt)) || !/^[A-Za-z0-9_-]{40,256}$/u.test(input.publicKeySpki??'')) fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const value=await call(intake?'intakeRegister':'registerRuntime',{companyId:id(input.companyId),...(intake?{sourceId:id(input.sourceId),intakeId:id(input.intakeId)}:{taskId:id(input.taskId),passId:id(input.passId)}),
        clientSessionId:id(input.clientSessionId),observation:input.observation,publicKeySpki:input.publicKeySpki,
        ...(input.previousRuntimeSessionId?{previousRuntimeSessionId:id(input.previousRuntimeSessionId)}:{}),
        ...(retiredPass?{retiredPass}:{}),...(reconcile?{retiredReconcile:reconcile}:{}),...(scheduled?{retiredScheduled:scheduled}:{})},signal);
      if(value.schemaVersion!==1 || value.passId!==(intake?input.intakeId:input.passId) || value.conversation?.conversationId!==input.clientSessionId
        || value.conversation?.provider!=='codex' || value.conversation?.openProtocol!=='codex-thread-v1'
        || !Number.isFinite(Date.parse(value.expiresAt)) || value.runtimeRefreshSupported!==true
        || !object(value.observation) || Boolean(retiredPass)!==(value.retiredInspection===true)
        ||!sameAssistantReconcile(input.retiredReconcile,reconcileField(value).retiredReconcile)
        ||!sameAssistantScheduledLink(input.retiredScheduled,value.retiredScheduled)||retiredPass&&value.businessReady!==false) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      for(const key of ['schemaVersion','clientFamily','modelId','effortLevel','evidenceLevel','source'])
        if(value.observation[key]!==input.observation[key]) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return {schemaVersion:1,passId:id(value.passId),runtimeSessionId:id(value.runtimeSessionId),expiresAt:isoTimestamp(value.expiresAt),
        observation:Object.fromEntries(['schemaVersion','clientFamily','modelId','effortLevel','evidenceLevel','source','observedAt'].map(key=>[key,key==='observedAt'?isoTimestamp(value.observation[key]):value.observation[key]])),
        runtimeRefreshSupported:true,...reconcileField(value),...(retiredPass?{retiredInspection:true}:{})};
  };
  return {
    identity: Object.freeze({ origin, assistantId, deviceId }),
    async ownerIdentities(signal) {
      // One fresh native read per explicit call. Neither the twelve-hour skill
      // admission cache nor a previously matched username authorizes routing.
      // No task pass, current model, human cookie or owner OAuth is involved.
      return projectAssistantOwnerIdentities(await call('ownerIdentities',undefined,signal),assistantId);
    },
    async prepareLocalConnection(input, signal) {
      if(!object(input)||Object.keys(input).sort().join(',')!=='clientRequestId,companyId,skillId'
        ||!['telegram-mtproto','email-imap-smtp','max-web'].includes(input.skillId))fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const body={companyId:id(input.companyId),clientRequestId:id(input.clientRequestId),skillId:input.skillId};
      const value=await call('prepareLocalConnection',body,signal);
      if(!object(value)||typeof value.replayed!=='boolean')fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      const [source]=projectAssistantSourceAccounts({schemaVersion:1,assistantUserId:assistantId,deviceId,companyId:body.companyId,
        sources:[value.source]},{assistantId,deviceId,companyId:body.companyId});
      if(source.skillId!==body.skillId||!source.provisionLocalAccount||!source.interactiveSetupAllowed||source.bindFromSourceId)
        fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return source;
    },
    async sourceAccounts(companyId, signal) {
      // Validate input before private credential I/O. Read fresh every time;
      // no model turn, task pass, account import/setup or provider launch here.
      companyId = id(companyId);
      return projectAssistantSourceAccounts(await call('sourceAccounts',{companyId},signal),{assistantId,deviceId,companyId});
    },
    async sourceRoutes(input, signal) {
      // Exact route IDs also admit independently created owner-command events;
      // a model-authored conversation key still grants no task/body authority.
      const ids=input?.routeIds,keys=input?.conversationKeys;
      const key=value=>['telegram','email','max'].some(provider=>assistantConversationKeyMatches(provider,value));
      if(!object(input)||Object.keys(input).filter(key=>key!=='settlementPassId').sort().join(',')!==(ids?'companyId,routeIds,sourceId,sourceRevision':'companyId,conversationKeys,sourceId,sourceRevision')
        ||input.settlementPassId!==undefined&&(!ids||!UUID.test(input.settlementPassId))
        ||!Number.isSafeInteger(input.sourceRevision)||input.sourceRevision<0||input.sourceRevision>2_147_483_647
        ||(ids!==undefined)===(keys!==undefined)||!Array.isArray(ids??keys)||!(ids??keys).length||(ids??keys).length>100
        ||(ids??keys).some(value=>ids?!UUID.test(value??''):!key(value))||new Set(ids??keys).size!==(ids??keys).length)
        fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const body={companyId:id(input.companyId),sourceId:id(input.sourceId),sourceRevision:revision(input.sourceRevision),
        ...(ids?{routeIds:ids.map(id)}:{conversationKeys:[...keys]}),
        ...(input.settlementPassId!==undefined?{settlementPassId:id(input.settlementPassId)}:{})};
      const value=await call('sourceRoutes',body,signal);
      if(value.schemaVersion!==1||value.sourceId!==body.sourceId||value.sourceRevision!==body.sourceRevision
        ||!Array.isArray(value.routes)||value.routes.length>(ids??keys).length)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      const seen=new Set();
      return value.routes.map(row=>{
        if(!object(row)||row.sourceId!==body.sourceId||row.sourceRevision!==body.sourceRevision
          ||(ids?!body.routeIds.includes(row.id):!keys.includes(row.conversationKey))||seen.has(ids?row.id:row.conversationKey))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
        seen.add(ids?row.id:row.conversationKey);
        return {id:id(row.id),sourceId:body.sourceId,sourceRevision:body.sourceRevision,conversationKey:row.conversationKey,
          bindingId:id(row.bindingId),bindingRevision:revision(row.bindingRevision),taskId:id(row.taskId),
          ...(row.eventIds!==undefined?{eventIds:sourceRouteEventIds(row.eventIds)}:{})};
      });
    },
    async readSourceHealth(companyId,sourceId,signal){
      companyId=id(companyId);sourceId=id(sourceId);
      return sourceHealthState(await call('sourceHealthRead',{companyId,sourceId},signal));
    },
    async reportSourceHealth(input,signal){
      if(!object(input)||Object.keys(input).filter(key=>key!=='phase').sort().join(',')!=='clientRequestId,code,companyId,expectedRevision,sourceId,sourceRevision'
        || Object.hasOwn(input,'phase')&&input.phase!=='acknowledgement'
        || !(input.phase?sourceAcknowledgementHealthCodes:sourceHealthCodes).includes(input.code)
        || !Number.isSafeInteger(input.sourceRevision)||input.sourceRevision<0||input.sourceRevision>2_147_483_647
        || !Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0||input.expectedRevision>2_000_000_000)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const body={companyId:id(input.companyId),sourceId:id(input.sourceId),sourceRevision:revision(input.sourceRevision),
        expectedRevision:revision(input.expectedRevision),clientRequestId:id(input.clientRequestId),code:input.code,
        ...(input.phase?{phase:input.phase}:{})};
      const result=sourceHealthState(await call('sourceHealthReport',body,signal));
      // The native row retains independent READ/ACK observations. Its effective
      // reason may still describe the OTHER boundary after this report, so code
      // equality would turn a valid CAS write into a false transport failure.
      // This projection is diagnostic, never an ACK receipt or write admission.
      if(result.revision!==body.expectedRevision+1||result.sourceRevision!==body.sourceRevision||result.code==='not_checked')
        fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return result;
    },
    async readHostHealth(signal){return validateAssistantHostState(await call('hostHealthRead',undefined,signal));},
    async reportHostHealth(input,signal){
      if(!object(input)||Object.keys(input).sort().join(',')!=='clientRequestId,expectedRevision,samples,settingsRevision'
        ||!Array.isArray(input.samples)||!input.samples.length||input.samples.length>5)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const body={clientRequestId:id(input.clientRequestId),expectedRevision:revision(input.expectedRevision),
        settingsRevision:revision(input.settingsRevision),samples:input.samples.map(validateAssistantHostSnapshot)};
      const result=validateAssistantHostState(await call('hostHealthReport',body,signal));
      if(!result.enabled||result.settingsRevision!==body.settingsRevision||result.revision!==body.expectedRevision+1)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return result;
    },
    async readCodexUsage(signal) {
      return codexUsageState(await call('usageRead',undefined,signal));
    },
    async reportCodexUsage(input,signal) {
      if(!object(input)||Object.keys(input).sort().join(',')!=='clientRequestId,expectedRevision,snapshot')fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const body={clientRequestId:id(input.clientRequestId),expectedRevision:revision(input.expectedRevision),snapshot:validateAssistantCodexUsage(input.snapshot)};
      const value=codexUsageState(await call('usageReport',body,signal));
      if(value.revision!==body.expectedRevision+1)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return value;
    },
    async readHealth(signal) {
      const value=await call('healthRead',undefined,signal),current=healthState(value);
      const stable=v=>typeof v==='string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/u.test(v);
      if(!object(value.compatibility) || !stable(value.compatibility.minimumPluginVersion)
        || value.compatibility.minimumRuntimeVersion!==null && !stable(value.compatibility.minimumRuntimeVersion)) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return {...current,compatibility:{minimumPluginVersion:value.compatibility.minimumPluginVersion,minimumRuntimeVersion:value.compatibility.minimumRuntimeVersion}};
    },
    async reportHealth(input,signal) {
      const keys=Object.keys(input??{}).filter(key=>key!=='clearedReason').sort().join(',');
      if(!object(input) || keys!=='clientRequestId,code,expectedRevision'
        || !['ready','plugin_update_required','plugin_restart_required','mcp_reconnect_required','runtime_update_failed','codex_auth_required','hook_review_required','dispatch_review_required','codex_capacity_wait'].includes(input.code)
        || input.clearedReason!==undefined && (input.code!=='ready' || !['codex_auth_required','hook_review_required','dispatch_review_required','codex_capacity_wait'].includes(input.clearedReason))) fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const value=await call('healthReport',{clientRequestId:id(input.clientRequestId),expectedRevision:revision(input.expectedRevision),code:input.code,
        ...(input.clearedReason?{clearedReason:input.clearedReason}:{})},signal);
      if(value.revision!==input.expectedRevision+1) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return healthState(value);
    },
    async heartbeat(signal) {
      const value = await call('heartbeat', {}, signal);
      if (value.assistantUserId !== assistantId || value.deviceId !== deviceId) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      let activation;
      if(value.activation!=null){
        try{activation=validateAssistantActivationAuthorization(value.activation);}catch{fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');}
        if(activation.assistantUserId!==assistantId)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      }
      return { assistantId, deviceId,...(activation?{activation}:{}),
        ...(value.independentTaskPasses===true?{independentTaskPasses:true}:{}) };
    },
    async companies(signal) {
      const value = await call('companies', undefined, signal);
      if (value.assistantUserId !== assistantId || value.bindingId !== deviceId || !Array.isArray(value.companies) || value.companies.length > 256) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return value.companies.map(company => ({ companyId: id(company.id), memberId: id(company.memberId),
        encryptionState: company.encryptionState === null ? null : text(company.encryptionState, 64),
        ...(typeof company.slug==='string'?{companySlug:text(company.slug,120)}:{}), execution:executionState(company.execution) }));
    },
    async tasks(companyId, after = null, signal) {
      companyId = id(companyId); if (after !== null) after = id(after);
      const value = await call('tasks', { companyId, after }, signal);
      if (!Array.isArray(value.bindings) || value.bindings.length > 100) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return { bindings: value.bindings.map(binding), nextCursor: value.nextCursor === null ? null : id(value.nextCursor) };
    },
    async task(companyId, taskId, signal) {
      taskId=id(taskId);
      const value = await call('task', { companyId: id(companyId), taskId }, signal);
      const result = binding(value.binding);
      if (result.taskId !== taskId) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      if(!['unclaimed','this_device','other_device','stopped'].includes(value.hostState)) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return {...result,hostState:value.hostState,execution:executionState(value.execution)};
    },
    async poll(companyId, cursor = null, signal) {
      companyId = id(companyId); if (cursor !== null) text(cursor);
      const value = await call('poll', { companyId, cursor }, signal);
      if (!Array.isArray(value.events) || value.events.length > 100 || typeof value.hasMore !== 'boolean') fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return { events: value.events.map(event => {
        if (typeof event.wake !== 'boolean' || event.ownerQuestionId !== undefined && !event.wake) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
        return { id: id(event.id), revision: text(event.revision,128), taskId: id(event.taskId), wake: event.wake,
          bindingId: id(event.bindingId), bindingRevision: revision(event.bindingRevision), taskState: state(event.taskState),
          ...workMode(event.workMode),
          ...(event.ownerQuestionId === undefined ? {} : { ownerQuestionId: id(event.ownerQuestionId) }) };
      }), nextCursor: text(value.nextCursor), hasMore: value.hasMore };
    },
    async acknowledge(companyId, events, signal) {
      if (!Array.isArray(events) || !events.length || events.length > 100) fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const input = events.map(event => ({ id: id(event.id), revision: text(event.revision,128), bindingId: id(event.bindingId), bindingRevision: revision(event.bindingRevision) }));
      const value = await call('ack', { companyId: id(companyId), acceptSuperseded: true, events: input }, signal);
      if (value.acknowledged !== input.length) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return { acknowledged: value.acknowledged };
    },
    async claimTaskHost(input, signal) {
      const value=await call('claim',{companyId:id(input.companyId),taskId:id(input.taskId),bindingId:id(input.bindingId),
        bindingRevision:revision(input.bindingRevision),provisionId:id(input.provisionId)},signal);
      if(value.bindingId!==input.bindingId || value.provisionId!==input.provisionId) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return {bindingId:id(value.bindingId),provisionId:id(value.provisionId),threadId:value.threadId===null?null:id(value.threadId)};
    },
    async beginTaskPass(input,signal) {
      let answer;
      if(input.retiredAnswer!==undefined){
        const r=input.retiredAnswer;
        if(!object(r)||Object.keys(r).sort().join(',')!=='expectedLeaseRevision,notificationId,passId,review,writerRetirementReceiptId')
          fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
        answer={passId:id(r.passId),writerRetirementReceiptId:id(r.writerRetirementReceiptId),expectedLeaseRevision:revision(r.expectedLeaseRevision),
          review:validateAssistantRetiredOwnerReview(r.review),notificationId:id(r.notificationId)};
        if(answer.review.pendingOwnerCheck.sourceMarkerId===input.deliveryId)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      }
      let scheduled;
      if(input.retiredScheduled!==undefined){
        const r=input.retiredScheduled;
        if(!object(r)||Object.keys(r).sort().join(',')!=='expectedLeaseRevision,passId,review,writerRetirementReceiptId'
          ||answer||input.retiredReconcile)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
        const {review,...selector}=r;
        scheduled={...validateAssistantRetiredReconcile(selector),review:validateAssistantScheduledReview(review)};
        if(scheduled.review.sourceMarkerId===input.deliveryId)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      }
      const reconcile=input.retiredReconcile===undefined?null:validateAssistantRetiredReconcile(input.retiredReconcile);
      if((input.previousReceiptId!==undefined||input.notificationId!==undefined)&&!scheduled&&!reconcile)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      if(answer&&reconcile)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const value=await call('passBegin',{companyId:id(input.companyId),taskId:id(input.taskId),bindingId:id(input.bindingId),
        bindingRevision:revision(input.bindingRevision),deliveryId:id(input.deliveryId),threadId:id(input.threadId),
        ...(answer?{retiredAnswer:answer}:{}),...(reconcile?{retiredReconcile:reconcile}:{}),...(scheduled?{retiredScheduled:scheduled}:{}),
        ...(input.previousReceiptId===undefined?{}:{previousReceiptId:id(input.previousReceiptId)}),
        ...(input.notificationId===undefined?{}:{notificationId:id(input.notificationId)})},signal);
      const restricted=scheduled??reconcile;
      const linkToPeriod=scheduled?{writerRetirementReceiptId:scheduled.writerRetirementReceiptId,dueAt:scheduled.review.dueAt}:undefined;
      if(!sameAssistantReconcile(restricted??undefined,reconcileField(value).retiredReconcile)
        ||!sameAssistantScheduledLink(linkToPeriod,value.retiredScheduled)
        ||restricted&&input.notificationId!==value.notificationId||restricted&&(value.passId===restricted.passId||value.workMode!=='task'))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      const link=retiredAnswerLink(value);
      if(answer&&(!['created','observe'].includes(value.startState)||value.passId===answer.passId
        ||link.retiredAnswer?.writerRetirementReceiptId!==answer.writerRetirementReceiptId||link.retiredAnswer.notificationId!==answer.notificationId)
        ||!answer&&link.retiredAnswer!==undefined)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      if(value.bindingId!==input.bindingId || value.deliveryId!==input.deliveryId || value.threadId!==input.threadId
        || value.bindingRevision!==input.bindingRevision || !['leased','closed','review_required'].includes(value.state)) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      // Only the INSERT transaction can identify a first delivery. A cached
      // row or older backend gives the native executor no such guarantee.
      if (Object.hasOwn(value,'startState') && (!['created','observe'].includes(value.startState)
        || value.startState==='created' && (value.leaseRevision !== 0 || value.state !== 'leased')))
        fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return {...(Object.hasOwn(value,'startState') ? {startState:value.startState} : {}),...link,passId:id(value.passId),bindingId:id(value.bindingId),bindingRevision:revision(value.bindingRevision),
        deliveryId:id(value.deliveryId),threadId:id(value.threadId),leaseRevision:revision(value.leaseRevision),
        leaseExpiresAt:isoTimestamp(value.leaseExpiresAt),state:value.state,execution:passExecution(value),...workMode(value.workMode),...reconcileField(value)};
    },
    async readTaskPass(input,signal) {
      const value=await call('passRead',{companyId:id(input.companyId),taskId:id(input.taskId),passId:id(input.passId)},signal);
      if(value.passId!==input.passId || !['leased','closed','review_required'].includes(value.state)) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return {...(value.canReleaseStoppedWriter===true?{canReleaseStoppedWriter:true}:{}),...retiredAnswerLink(value),passId:id(value.passId),bindingId:id(value.bindingId),bindingRevision:revision(value.bindingRevision),
        deliveryId:id(value.deliveryId),threadId:id(value.threadId),leaseRevision:revision(value.leaseRevision),
        leaseExpiresAt:isoTimestamp(value.leaseExpiresAt),state:value.state,execution:passExecution(value),...workMode(value.workMode),...reconcileField(value)};
    },
    async readTaskMaterialBasis(input,signal){
      const value=await call('passRead',{companyId:id(input.companyId),taskId:id(input.taskId),passId:id(input.passId),includeMaterialBasis:true},signal);
      if(value.passId!==input.passId || value.state!=='leased' || !Object.hasOwn(value,'materialBasis'))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return materialBasis(value.materialBasis);
    },
    async readTaskWriterRetirement(input,signal){
      return taskWriterRetirement(input,'read',signal);
    },
    async retireTaskWriter(input,signal){
      return taskWriterRetirement(input,input.releaseStopped===true?'release':'retire',signal);
    },
    async settleCarriedAnswer(retirement,previousReceiptId,review,observe,signal){
      const old=validateAssistantTaskWriterRetirement(retirement);
      const {schemaVersion:_version,state:_state,receiptId,assistantId:owner,deviceId:device,...scope}=old;
      if(owner!==assistantId||device!==deviceId||typeof observe!=='boolean')fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      review=validateAssistantScheduledReview(review);
      const acceptedReconciliationReceiptId=id(previousReceiptId);
      let value;
      try{
        value=await call('passWriterRetirement',{...scope,action:observe?'read_settlement':'settle_read_only',
          clientRequestId:receiptId,writerRetirementReceiptId:receiptId,acceptedReconciliationReceiptId,review},signal);
      }catch(error){
        // An older backend does not understand the new exact observation.
        if(observe&&error instanceof AssistantTransportError&&error.status===400&&error.code==='ASSISTANT_TRANSPORT_REJECTED')return null;
        throw error;
      }
      if(value?.schemaVersion===1&&observe&&value.state==='pending'
        &&Object.keys(value).sort().join(',')==='schemaVersion,state')return {state:'pending'};
      const expected={...scope,assistantId,deviceId,schemaVersion:1,state:'read_only_settled',
        writerRetirementReceiptId:receiptId,acceptedReconciliationReceiptId,sourceTurnId:review.sourceTurnId};
      if(value?.schemaVersion!==1||value.state!==expected.state||!object(value.receipt)
        ||Object.keys(value).sort().join(',')!=='receipt,schemaVersion,state'
        ||Object.keys(value.receipt).length!==Object.keys(expected).length+1
        ||Object.entries(expected).some(([key,field])=>value.receipt[key]!==field)||value.receipt.receiptId===receiptId)
        fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return {state:expected.state,receiptId:id(value.receipt.receiptId)};
    },
    async settleEmptyReconciliation(original,successor,review,observe,signal){
      const {schemaVersion:_version,state:_state,receiptId,assistantId:owner,deviceId:device,...scope}=
        validateAssistantTaskWriterRetirement(original);
      const restricted=validateAssistantTaskWriterRetirement(successor);
      if(owner!==assistantId||device!==deviceId||typeof observe!=='boolean'
        ||['assistantId','deviceId','taskId','companyId','bindingId','bindingRevision','threadId'].some(key=>original[key]!==restricted[key])
        ||['receiptId','deliveryId','passId'].some(key=>original[key]===restricted[key]))fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      review=validateAssistantEmptyReconciliation(review);
      const proof={writerRetirementReceiptId:receiptId,reconciliationRetirementReceiptId:restricted.receiptId,review};
      let value;
      try{
        value=await call('passWriterRetirement',{...scope,action:observe?'read_empty_chain':'settle_empty_chain',
          clientRequestId:receiptId,...proof},signal);
      }catch(error){
        // A pre-upgrade backend or one whose facts differ from local
        // history cannot grant this settlement. Only a read handles that
        // as unavailable. Mutations use the immutable request key.
        if(observe&&error instanceof AssistantTransportError&&[400,409].includes(error.status))return null;
        throw error;
      }
      if(value?.schemaVersion===1&&observe&&value.state==='pending'
        &&Object.keys(value).sort().join(',')==='schemaVersion,state')return {state:'pending'};
      const expected={...scope,schemaVersion:1,state:'empty_chain_settled',assistantId,deviceId,...proof};
      if(value?.schemaVersion!==1||value.state!==expected.state||!object(value.receipt)
        ||Object.keys(value).sort().join(',')!=='receipt,schemaVersion,state')fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      const {receiptId:committed,...returned}=value.receipt;
      if(committed===receiptId||committed===restricted.receiptId||canonicalJson(returned)!==canonicalJson(expected))
        fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return {state:expected.state,receiptId:id(committed)};
    },
    async readTaskRetiredOutcomeEvidence(retirement,witness,signal){
      const receipt=validateAssistantTaskWriterRetirement(retirement);
      if(receipt.assistantId!==assistantId||receipt.deviceId!==deviceId)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const {companyId,taskId,passId,receiptId,leaseRevision:expectedLeaseRevision}=receipt;
      const evidence=validateAssistantRetiredOutcomeEvidence(witness);
      let value;
      try{
        value=await call('passRead',{companyId,taskId,passId,
          retiredOutcomeEvidence:{receiptId,expectedLeaseRevision,witness:evidence}},signal);
      }catch(error){
        if(error instanceof AssistantTransportError&&error.status===400&&error.code==='ASSISTANT_TRANSPORT_REJECTED')return null;
        throw error;
      }
      if(value?.state!=='closed'||value.workMode!=='task'||value.businessReady!==false
        ||['passId','bindingId','bindingRevision','deliveryId','threadId','leaseRevision'].some(key=>value[key]!==receipt[key])
        ||!Object.hasOwn(value,'retiredOutcomeEvidence'))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      const selected=value.retiredOutcomeEvidence;
      if(selected===null)return null;
      if(!object(selected)||Object.keys(selected).sort().join(',')!=='goalState,schedule')fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      try{
        const schedule=validateAssistantRecoveredOutcomeSchedule(selected.schedule);
        assistantRetiredOutcomeCompletion(evidence,schedule,selected.goalState,receiptId);
        return {schedule,goalState:selected.goalState};
      }catch{fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');}
    },
    async readTaskRecoveryContext(input,signal){
      const expectedLeaseRevision=revision(input.expectedLeaseRevision);
      const body={companyId:id(input.companyId),taskId:id(input.taskId),passId:id(input.passId),
        recoveryContext:{expectedLeaseRevision}};
      const expected={passId:body.passId,bindingId:id(input.bindingId),bindingRevision:revision(input.bindingRevision),
        deliveryId:id(input.deliveryId),threadId:id(input.threadId)};
      let expectedState='review_required', review;
      if(input.ordinaryDraft!==undefined){
        if(input.ordinaryDraft!==true||!input.review||!input.writerRetirement
          ||input.scheduled!==undefined||input.reconcile!==undefined)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
        body.recoveryContext.ordinaryDraft=true;
      }
      if(input.scheduled!==undefined){
        if(input.review!==undefined||input.reconcile!==undefined||!input.writerRetirement)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
        body.recoveryContext.scheduled=validateAssistantScheduledReview(input.scheduled);
        if(body.recoveryContext.scheduled.sourceMarkerId!==expected.deliveryId)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
        if(input.notificationId!==undefined)body.recoveryContext.notificationId=id(input.notificationId);
      }
      if(input.review!==undefined&&input.reconcile!==undefined||input.notificationId!==undefined&&input.review===undefined&&input.reconcile!==true&&!input.scheduled)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      if(input.review!==undefined){
        try{review=validateAssistantRetiredOwnerReview(input.review);}catch{fail('ASSISTANT_TRANSPORT_INVALID_INPUT');}
        if(!input.writerRetirement||review.pendingOwnerCheck.sourceMarkerId!==expected.deliveryId)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
        body.recoveryContext.review=review;
        body.recoveryContext.notificationId=id(input.notificationId);
      }
      if(input.writerRetirement!==undefined){
        let receipt;
        try{receipt=validateAssistantTaskWriterRetirement(input.writerRetirement);}
        catch{fail('ASSISTANT_TRANSPORT_INVALID_INPUT');}
        // Only the original protected receipt selects the closed-pass view.
        // Lease, delivery and device still identify exactly one historical
        // read. Opening another pass requires separate native admission.
        if(receipt.assistantId!==assistantId||receipt.deviceId!==deviceId
          ||receipt.companyId!==body.companyId||receipt.taskId!==body.taskId
          ||receipt.leaseRevision!==expectedLeaseRevision
          ||Object.entries(expected).some(([key,field])=>receipt[key]!==field))
          fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
        body.recoveryContext.writerRetirementReceiptId=receipt.receiptId;
        if(input.reconcile===true){
          body.recoveryContext.reconcile=true;
          if(input.notificationId!==undefined)body.recoveryContext.notificationId=id(input.notificationId);
        }
        expectedState='closed';
      }
      if(input.reconcile!==undefined&&(input.reconcile!==true||expectedState!=='closed'))fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      let value;
      try{value=await call('passRead',body,signal);}
      catch(error){
        if(error instanceof AssistantTransportError&&error.status===400&&error.code==='ASSISTANT_TRANSPORT_REJECTED')return null;
        throw error;
      }
      if(!object(value)||Object.entries(expected).some(([key,field])=>value[key]!==field)
        ||!Object.hasOwn(value,'recoveryContext'))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      const context=value.recoveryContext;
      if(context===null&&expectedState==='review_required')return null;
      const projection=Object.keys({draftEvidence:true,materialBasis:true,operations:true,schemaVersion:true,
        ...(input.scheduled?{scheduled:true}:input.reconcile?{reconcile:true}:input.ordinaryDraft?{ordinaryDraft:true}:review?{review:true}:{})});
      if(value.state!==expectedState||value.leaseRevision!==expectedLeaseRevision||value.workMode!=='task'||value.businessReady!==false
        ||!object(context)||Object.keys(context).sort().join(',')!==projection.sort().join(',')
        ||context.schemaVersion!==1)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      const scheduled=context.scheduled;
      if(input.scheduled&&scheduled!==null){
        const early=input.notificationId!==undefined;
        if(!object(scheduled)||scheduled.eligible!==true
          ||Object.keys(scheduled).some(key=>!['baseHead','eligible','previousReceiptId',...(early?['dueAt']:[])].includes(key))
          ||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(scheduled.baseHead??'')
          ||early&&(!Number.isSafeInteger(scheduled.dueAt)||scheduled.dueAt<1||scheduled.dueAt>=input.scheduled.dueAt))
          fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      }
      if(scheduled?.previousReceiptId!==undefined)id(scheduled.previousReceiptId);
      let reconcile;
      if(input.reconcile){
        reconcile=context.reconcile;
        if(reconcile!==null&&(!object(reconcile)||reconcile.eligible!==true
          ||Object.keys(reconcile).some(key=>!['eligible','previousReceiptId','notificationId','ownerQuestionId'].includes(key))
          ||reconcile.notificationId!==input.notificationId||reconcile.ownerQuestionId&&!reconcile.notificationId))
          fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
        if(reconcile?.previousReceiptId!==undefined)id(reconcile.previousReceiptId);
        if(reconcile?.ownerQuestionId!==undefined)id(reconcile.ownerQuestionId);
      }
      let draftEvidence=null;
      if(context.draftEvidence!==null){
        const draft=context.draftEvidence;
        if(!object(draft)||Object.keys(draft).sort().join(',')!=='intermediateDraft,localDraft,portableFinish')
          fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
        let localDraft,intermediateDraft,portableFinish;
        try{
          localDraft=draft.localDraft===null?null:validateAssistantLocalDraftBasis(draft.localDraft);
          intermediateDraft=draft.intermediateDraft===null?null:validateAssistantWorkspaceCheckpoint(draft.intermediateDraft);
          portableFinish=draft.portableFinish===null?null:validateAssistantWorkspaceCheckpoint(draft.portableFinish);
        }catch{fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');}
        // A single native snapshot can contain a draft and its local anchor,
        // or a final checkpoint. Refuse mixed Runs or incompatible heads.
        if(portableFinish&&(localDraft||intermediateDraft)
          ||intermediateDraft&&(!localDraft
            ||['workspaceId','runId','checkpointId'].some(key=>intermediateDraft[key]!==localDraft[key])
            ||intermediateDraft.draftHead!==localDraft.anchorHead)
          ||localDraft&&!intermediateDraft&&(localDraft.checkpointId!==null||localDraft.anchorHead!==localDraft.baseHead))
          fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
        draftEvidence=Object.freeze({localDraft,intermediateDraft,portableFinish});
      }
      const operations=context.operations;
      if(!object(operations)||Object.keys(operations).sort().join(',')!=='coverage,hasMore,receipts'||operations.coverage!=='partial'
        ||typeof operations.hasMore!=='boolean'||!Array.isArray(operations.receipts)||operations.receipts.length>32
        ||operations.hasMore&&operations.receipts.length!==32)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      const receipts=operations.receipts.map(row=>{
        if(!object(row)||Object.keys(row).sort().join(',')!=='clientRequestId,operation,receiptId'
          ||typeof row.operation!=='string'||!(/^[a-z][a-z0-9_]{0,62}$/u.test(row.operation)))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
        return Object.freeze({receiptId:id(row.receiptId),clientRequestId:id(row.clientRequestId),operation:row.operation});
      });
      if(new Set(receipts.map(row=>row.receiptId)).size!==receipts.length)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      const basis=materialBasis(context.materialBasis);
      const matchesReview=review&&basis&&basis.workspaceId===review.workspaceId&&basis.workspaceHead===review.acceptedHead
        &&basis.receiptId===review.pendingOwnerCheck.priorReceiptId;
      let ordinaryDraft;
      if(input.ordinaryDraft){
        ordinaryDraft=null;
        if(context.ordinaryDraft!==null){
          let selected;
          try{selected=validateAssistantWorkspaceCheckpoint(context.ordinaryDraft);}catch{fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');}
          // Use the canonical checkpoint and its base from the same signed
          // read. A structurally plausible but different draft is unusable.
          if(!matchesReview||selected.workspaceId!==basis.workspaceId
            ||!draftEvidence?.intermediateDraft||draftEvidence.localDraft.baseHead!==basis.workspaceHead
            ||Object.keys(selected).some(key=>selected[key]!==draftEvidence.intermediateDraft[key]))
            fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
          ordinaryDraft=draftEvidence.intermediateDraft;
        }
      }else if(review&&context.review!==null&&(!object(context.review)||Object.keys(context.review).join(',')!=='questionState'
        ||!['pending','answered','expired'].includes(context.review.questionState)||!matchesReview))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return Object.freeze({schemaVersion:1,draftEvidence,materialBasis:basis,...(input.ordinaryDraft?{ordinaryDraft}:review?{review:context.review}:{}),
        ...(input.reconcile?{reconcile}:{}),...(input.scheduled?{scheduled}:{}),
        operations:Object.freeze({coverage:'partial',receipts:Object.freeze(receipts),hasMore:operations.hasMore})});
    },
    async readTaskRetainedFinishEvidence(input,signal){
      let locators;
      try{locators=validateAssistantRetainedFinishLocators(input.locators);}
      catch{fail('ASSISTANT_TRANSPORT_INVALID_INPUT');}
      const body={companyId:id(input.companyId),taskId:id(input.taskId),passId:id(input.passId),
        retainedFinishEvidence:{...locators,expectedLeaseRevision:revision(input.expectedLeaseRevision)}};
      const value=await call('passRead',body,signal);
      if(value.passId!==body.passId||!Object.hasOwn(value,'retainedFinishEvidence'))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      const evidence=value.retainedFinishEvidence;
      if(evidence===null)return null;
      if(!object(evidence)||Object.keys(evidence).sort().join(',')!=='checkpointId,draftHead'
        ||value.state!=='review_required'||value.leaseRevision!==input.expectedLeaseRevision||value.businessReady!==false)
        fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      try{return Object.freeze(validateAssistantRetainedFinishLocators({...locators,...evidence},{selected:true}));}
      catch{fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');}
    },
    async readTaskPortableFinishEvidence(input,signal){
      return readTaskCheckpointEvidence('portableFinishEvidence',input,signal);
    },
    async readTaskIntermediateDraftEvidence(input,signal){
      return readTaskCheckpointEvidence('intermediateDraftEvidence',input,signal);
    },
    async readTaskLocalDraftEvidence(input,signal){
      return readTaskCheckpointEvidence('localDraftEvidence',input,signal);
    },
    async readTaskRecoveredOutcomeEvidence(input,signal){
      const {companyId,taskId,passId,expectedLeaseRevision,...raw}=input;
      let locators;
      try{locators=validateAssistantRecoveredOutcomeEvidence(raw);}
      catch{fail('ASSISTANT_TRANSPORT_INVALID_INPUT');}
      const value=await call('passRead',{companyId:id(companyId),taskId:id(taskId),passId:id(passId),
        recoveredOutcomeEvidence:{expectedLeaseRevision:revision(expectedLeaseRevision),...locators}},signal);
      if(value?.passId!==passId||value.businessReady!==false||!Object.hasOwn(value,'recoveredOutcomeEvidence'))
        fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      const evidence=value.recoveredOutcomeEvidence;
      if(evidence===null)return null;
      if(!object(evidence)||Object.keys(evidence).sort().join(',')!=='cadence,dailyLocalTime,priorReceiptId,timeZone'
        ||value.state!=='review_required'||value.workMode!=='task'||value.leaseRevision!==expectedLeaseRevision)
        fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      try{return Object.freeze(validateAssistantRecoveredOutcomeSchedule(evidence));}
      catch{fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');}
    },
    async renewTaskPass(input,signal) {
      if(input.preNativeRecovery!==undefined&&input.preNativeRecovery!==true)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const value=await call('passRenew',{companyId:id(input.companyId),taskId:id(input.taskId),passId:id(input.passId),
        expectedLeaseRevision:revision(input.expectedLeaseRevision),clientRequestId:id(input.clientRequestId),
        ...(input.preNativeRecovery===true?{preNativeRecovery:true}:{})},signal);
      // The server can return an expired result for the exact idempotency
      // key of a committed pre-native renewal. It is evidence of that
      // renewal only. The ordinary watchdog always requires a live lease.
      if(value.passId!==input.passId || value.leaseRevision!==input.expectedLeaseRevision+1
        || value.state!=='leased'&&!(input.preNativeRecovery===true&&value.state==='review_required'))
        fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      // The watchdog compares this native receipt to the active writer before
      // moving its cutoff. All scope fields must come from the response, just
      // as in readTaskPass; the request itself cannot attest that binding.
      return {passId:id(value.passId),bindingId:id(value.bindingId),bindingRevision:revision(value.bindingRevision),
        deliveryId:id(value.deliveryId),threadId:id(value.threadId),leaseRevision:revision(value.leaseRevision),
        leaseExpiresAt:isoTimestamp(value.leaseExpiresAt),state:value.state,execution:passExecution(value),...workMode(value.workMode),...reconcileField(value)};
    },
    async continueTaskPass(input,signal) {
      if(!object(input)||!['review','read','resume'].includes(input.continuation)
        ||Object.keys(input).some(key=>!['companyId','taskId','passId','continuation','expectedLeaseRevision','clientRequestId','terminalTurnId',
          'reviewId','automatic','technicalPrelude','retainedFinish','portableFinish','intermediateDraft','localDraft','recoveredOutcome'].includes(key))
        ||input.automatic!==undefined&&input.automatic!==true
        ||(input.continuation==='review')!==(input.reviewId===undefined))fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const witnesses=[input.technicalPrelude,input.retainedFinish,input.portableFinish,input.intermediateDraft,input.localDraft,input.recoveredOutcome]
        .filter(value=>value!==undefined).length;
      if(witnesses>1||witnesses&&input.automatic!==true)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      let technicalPrelude,retainedFinish,checkpoint,localDraft,recoveredOutcome;
      if(input.recoveredOutcome!==undefined){
        try{recoveredOutcome=validateAssistantRecoveredOutcomePlan(input.recoveredOutcome);}
        catch{fail('ASSISTANT_TRANSPORT_INVALID_INPUT');}
      }
      if(input.localDraft!==undefined){
        try{localDraft=validateAssistantLocalDraft(input.localDraft);}
        catch{fail('ASSISTANT_TRANSPORT_INVALID_INPUT');}
      }
      if(input.technicalPrelude!==undefined){
        try{technicalPrelude=validateAssistantTechnicalPrelude(input.technicalPrelude);}
        catch{fail('ASSISTANT_TRANSPORT_INVALID_INPUT');}
      }
      if(input.retainedFinish!==undefined){
        try{retainedFinish=validateAssistantRetainedFinishLocators(input.retainedFinish,{selected:true});}
        catch{fail('ASSISTANT_TRANSPORT_INVALID_INPUT');}
      }
      const checkpointKey=input.intermediateDraft!==undefined?'intermediateDraft':'portableFinish';
      if(input[checkpointKey]!==undefined){
        try{checkpoint=(checkpointKey==='intermediateDraft'?validateAssistantIntermediateDraft
          :validateAssistantWorkspaceCheckpoint)(input[checkpointKey]);}
        catch{fail('ASSISTANT_TRANSPORT_INVALID_INPUT');}
      }
      // The local native writer verifies artifact bytes. The server still
      // independently authorizes the exact checkpoint and historical release.
      // Keep the native v6 schema unchanged and the private digests local.
      const {retainedArtifacts:_localArtifactEvidence,...nativeCheckpoint}=checkpoint??{};
      const body={companyId:id(input.companyId),taskId:id(input.taskId),passId:id(input.passId),continuation:input.continuation,
        expectedLeaseRevision:revision(input.expectedLeaseRevision),clientRequestId:id(input.clientRequestId),terminalTurnId:id(input.terminalTurnId),
        ...(input.reviewId?{reviewId:id(input.reviewId)}:{}),...(input.automatic?{automatic:true}:{}),
        ...(technicalPrelude?{technicalPrelude}:{}),...(retainedFinish?{retainedFinish}:{}),...(checkpoint?{[checkpointKey]:nativeCheckpoint}:{}),
        ...(localDraft?{localDraft}:{}),...(recoveredOutcome?{recoveredOutcome}:{})};
      const value=await call('passRenew',body,signal),pass=value?.pass;
      if(!object(value)||Object.keys(value).sort().join(',')!=='expectedLeaseRevision,invocationId,pass,questionPath,resumed,reviewId,schemaVersion,state,terminalTurnId'
        ||!(recoveredOutcome?[8]:localDraft?[7]:checkpoint?[checkpointKey==='intermediateDraft'?6:5]:retainedFinish?[4]:technicalPrelude?[3]:[1,2]).includes(value.schemaVersion)
        ||value.schemaVersion!==1&&(!input.automatic||value.questionPath!==null||!['approved','stale','resumed'].includes(value.state))
        ||!['waiting_owner','approved','declined','clarification','expired','stale','resumed'].includes(value.state)
        ||value.terminalTurnId!==body.terminalTurnId||value.expectedLeaseRevision!==body.expectedLeaseRevision
        ||value.invocationId!==value.reviewId||body.reviewId&&body.reviewId!==value.reviewId
        ||!object(pass)||pass.passId!==body.passId||!['leased','closed','review_required'].includes(pass.state)
        ||[6,7,8].includes(value.schemaVersion)&&pass.workMode!=='task'
        ||Object.hasOwn(pass,'retiredReconcile')&&(value.schemaVersion!==2||pass.workMode!=='task'))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      const resumed=value.resumed===null?null:{leaseRevision:revision(value.resumed?.leaseRevision),leaseExpiresAt:isoTimestamp(value.resumed?.leaseExpiresAt)};
      if(resumed&&(Object.keys(value.resumed).sort().join(',')!=='leaseExpiresAt,leaseRevision'||resumed.leaseRevision!==body.expectedLeaseRevision+1)
        ||(value.state==='resumed')!==(resumed!==null))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return {schemaVersion:value.schemaVersion,state:value.state,reviewId:id(value.reviewId),invocationId:id(value.invocationId),terminalTurnId:body.terminalTurnId,
        expectedLeaseRevision:body.expectedLeaseRevision,questionPath:value.schemaVersion!==1?null:text(value.questionPath,2048),resumed,
        pass:{passId:id(pass.passId),bindingId:id(pass.bindingId),bindingRevision:revision(pass.bindingRevision),deliveryId:id(pass.deliveryId),
          threadId:id(pass.threadId),leaseRevision:revision(pass.leaseRevision),leaseExpiresAt:isoTimestamp(pass.leaseExpiresAt),
          state:pass.state,execution:passExecution(pass),...workMode(pass.workMode),...reconcileField(pass)}};
    },
    async readBusinessOutcome(input,signal) {
      const fields=['assistantId','deviceId','companyId','taskId','bindingId','bindingRevision','deliveryId','threadId'];
      if(!object(input) || Object.keys(input).sort().join(',')!==fields.sort().join(',')
        || input.assistantId!==assistantId || input.deviceId!==deviceId) fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const body={companyId:id(input.companyId),taskId:id(input.taskId),bindingId:id(input.bindingId),
        bindingRevision:revision(input.bindingRevision),deliveryId:id(input.deliveryId),threadId:id(input.threadId)};
      return validateAssistantPassOutcome(await call('passOutcome',body,signal),{assistantId,deviceId,...body});
    },
    registerRuntime:(input,signal)=>registerObservedRuntime(input,signal),
    registerIntakeRuntime:(input,signal)=>registerObservedRuntime(input,signal,true),
    async beginSourceIntake(input,signal){
      if(input?.kind==='route_existing'){
        const keys=['companyId','sourceId','intakeId','sourceRevision','eventId','eventIds','threadId','conversationKey','kind','redirectFromIntakeId','unattachedLeaseExpiresAt'];
        if(!object(input)||Object.keys(input).some(key=>!keys.includes(key))||!Array.isArray(input.eventIds)||!input.eventIds.length||input.eventIds.length>100
          ||input.eventIds[0]!==input.eventId||new Set(input.eventIds).size!==input.eventIds.length
          ||!['telegram','email','max'].some(provider=>assistantConversationKeyMatches(provider,input.conversationKey)))fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
        const body={...intakeLocator(input),kind:'route_existing',sourceRevision:revision(input.sourceRevision),eventId:id(input.eventId),
          eventIds:input.eventIds.map(id),threadId:input.threadId===null?null:id(input.threadId),conversationKey:input.conversationKey,
          ...(input.redirectFromIntakeId?{redirectFromIntakeId:id(input.redirectFromIntakeId)}:{})};
        if(input.unattachedLeaseExpiresAt!==undefined){
          if(body.threadId===null||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(input.unattachedLeaseExpiresAt)
            ||!Number.isFinite(Date.parse(input.unattachedLeaseExpiresAt)))fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
          body.unattachedLeaseExpiresAt=input.unattachedLeaseExpiresAt;
        }
        return intakeProjection(await call('intakeBegin',body,signal),body);
      }
      const body={...intakeLocator(input),sourceRevision:revision(input.sourceRevision),eventId:id(input.eventId),threadId:id(input.threadId),
        ownerIdentityId:id(input.ownerIdentityId),senderExternalUserId:text(input.senderExternalUserId,19),conversationKey:text(input.conversationKey,96)};
      if(!/^[1-9]\d{0,18}$/u.test(body.senderExternalUserId)||!(/^(telegram|max)-conversation\/v1\.[0-9a-f]{64}$/u).test(body.conversationKey))fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      if(input.readOnlyRecovery!==undefined){
        const recovery=assistantReadOnlyRecoveryMetadata(input.readOnlyRecovery);
        if(!recovery||recovery.answerClaimReceiptId!==undefined)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');body.readOnlyRecovery=recovery;
      }
      return intakeProjection(await call('intakeBegin',body,signal),body);
    },
    async reconcileAnsweredSourceIntake(input,signal){
      const keys=['companyId','sourceId','intakeId','sourceRevision','eventId','threadId','ownerIdentityId',
        'senderExternalUserId','conversationKey','readOnlyRecovery'];
      if(!object(input)||Object.keys(input).sort().join(',')!==keys.sort().join(','))fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const metadata=assistantReadOnlyRecoveryMetadata(input.readOnlyRecovery);
      if(!metadata?.answerClaimReceiptId||metadata.readOnlyContinuation!==true)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const {answerClaimReceiptId,...readOnlyRecovery}=metadata;
      const body={...intakeLocator(input),sourceRevision:revision(input.sourceRevision),eventId:id(input.eventId),threadId:id(input.threadId),
        ownerIdentityId:id(input.ownerIdentityId),senderExternalUserId:text(input.senderExternalUserId,19),conversationKey:text(input.conversationKey,96),
        readOnlyRecovery,answerClaimReceiptId};
      if(!/^[1-9]\d{0,18}$/u.test(body.senderExternalUserId)||!(/^telegram-conversation\/v1\.[0-9a-f]{64}$/u).test(body.conversationKey))
        fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      return intakeProjection(await call('intakeAnsweredRecovery',body,signal),{...body,readOnlyRecovery:metadata});
    },
    async cancelSourceIntake(input,signal){const body=intakeLocator(input);return intakeProjection(await call('intakeCancel',body,signal),body);},
    async readSourceIntake(input,signal){
      if(input.verifyReplyFile!==undefined&&input.verifyReplyFile!==true)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const body={...intakeLocator(input),...(input.verifyReplyFile===true?{verifyReplyFile:true}:{})};
      return intakeProjection(await call('intakeRead',body,signal),body);
    },
    async readRejectedTriageIgnore(input,signal){
      const body=rejectedTriageIgnoreRequest(input);
      return rejectedTriageIgnoreResult(await call('intakeRejectedTriageIgnoreRead',body,signal),{...body,deviceId});
    },
    async reconcileRejectedTriageIgnore(input,signal){
      const body=rejectedTriageIgnoreRequest(input);
      const result=rejectedTriageIgnoreResult(await call('intakeRejectedTriageIgnoreReconcile',body,signal),{...body,deviceId});
      if(!result)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return result;
    },
    async prepareOwnerReplyDelivery(input,signal){
      if(!object(input)||Object.keys(input).sort().join(',')!=='clientRequestId,companyId,intakeId,originalReceiptId,prerequisiteKey,previousPrerequisiteKey,sourceId,terminalTurnId'
        ||['previousPrerequisiteKey','prerequisiteKey'].some(key=>typeof input[key]!=='string'||!(/^[0-9a-f]{64}$/u).test(input[key]))
        ||input.previousPrerequisiteKey===input.prerequisiteKey)fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const body={...intakeLocator(input),...Object.fromEntries(['originalReceiptId','terminalTurnId','clientRequestId'].map(key=>[key,id(input[key])])),
        previousPrerequisiteKey:input.previousPrerequisiteKey,prerequisiteKey:input.prerequisiteKey};
      return assistantPreparedOwnerReplyReceipt(await call('intakePreparedReplyPrepare',body,signal),{...body,deviceId});
    },
    async readOwnerReplyDelivery(input,signal){
      if(!object(input)||Object.keys(input).sort().join(',')!=='companyId,intakeId,sourceId')fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const body=intakeLocator(input),value=await call('intakePreparedReplyRead',body,signal);
      if(!object(value)||Object.keys(value).sort().join(',')!=='delivery,schemaVersion'||value.schemaVersion!==1)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return value.delivery===null?null:assistantPreparedOwnerReplyReceipt(value.delivery,{...body,deviceId});
    },
    async confirmOwnerReplyDelivery(input,signal){
      if(!object(input)||Object.keys(input).sort().join(',')!=='companyId,intakeId,receiptId,sourceId')fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const body={...intakeLocator(input),receiptId:id(input.receiptId)};
      return assistantPreparedOwnerReplyReceipt(await call('intakePreparedReplyConfirm',body,signal),{...body,deviceId,state:'replied'});
    },
    async endIntakeRuntime(input,signal){
      const value=await call('intakeEnd',{...intakeLocator(input),runtimeSessionId:id(input.runtimeSessionId)},signal);
      if(value.ended!==true)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');return {ended:true};
    },
    async startEmailUnsubscribe(input,signal){
      const body={...intakeLocator(input),eventId:id(input.eventId),receiptId:id(input.receiptId)};
      const value=await call('intakeUnsubscribeStart',body,signal);
      if(value?.schemaVersion!==1||!UUID.test(value.attemptId??'')||value.eventId!==body.eventId
        ||typeof value.dispatchGranted!=='boolean'||!['started','requested','skipped','unknown'].includes(value.state))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return {attemptId:value.attemptId,dispatchGranted:value.dispatchGranted,state:value.state};
    },
    async finishEmailUnsubscribe(input,signal){
      const body={...intakeLocator(input),eventId:id(input.eventId),receiptId:id(input.receiptId),attemptId:id(input.attemptId),outcome:input.outcome};
      if(!['requested','skipped','unknown'].includes(body.outcome))fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const value=await call('intakeUnsubscribeFinish',body,signal);
      if(value?.schemaVersion!==1||value.attemptId!==body.attemptId||value.eventId!==body.eventId||value.state!==body.outcome)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return {state:value.state};
    },
    async confirmIntakeRead(input,signal){
      const value=await call('intakeReadConfirm',input,signal);
      if(value.schemaVersion!==1||value.intakeId!==input.intakePass?.intakeId||value.readConfirmed!==true)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return {readConfirmed:true};
    },
    async confirmOwnerReply(input,signal){
      const locator=intakeLocator(input.intakePass),receiptId=id(input.receiptId);
      const value=intakeProjection(await call('intakeReplyConfirm',{intakePass:locator,receiptId},signal),locator);
      if(value.state!=='replied'||value.receiptId!==receiptId)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return value;
    },
    async abandonUnattemptedOwnerReply(input,signal){
      if(!object(input)||Object.keys(input).sort().join(',')!=='intakePass,receiptId')fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const locator=intakeLocator(input.intakePass),receiptId=id(input.receiptId);
      const value=intakeProjection(await call('intakeReplyAbandon',{intakePass:locator,receiptId},signal),locator);
      if(value.state!=='reply_abandoned'||value.receiptId!==receiptId)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return value;
    },
    async endRuntime(input,signal) {
      const value=await call('endRuntime',{companyId:id(input.companyId),taskId:id(input.taskId),passId:id(input.passId),
        runtimeSessionId:id(input.runtimeSessionId)},signal);
      if(value.ended!==true) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');return {ended:true};
    },
    async reportSchedule(input, signal) {
      // The server independently validates task authority and CAS. It receives
      // actual host timing/receipt only, never a claimed native automation ID.
      const fields=['companyId','taskId','bindingId','bindingRevision','sequence','threadId','cadence','timeZone','state','nextRunAt','lastCycleAt','lastCompletedAt'];
      if(!object(input) || Object.keys(input).length!==fields.length || Object.keys(input).some(key=>!fields.includes(key))
        || !ASSISTANT_CADENCES.includes(input.cadence) || !['active','paused','done','revoked'].includes(input.state)
        || (input.state==='active')!==(input.nextRunAt!==null) || typeof input.timeZone!=='string' || input.timeZone.length>100
        || ['nextRunAt','lastCycleAt','lastCompletedAt'].some(key=>input[key]!==null&&(!Number.isSafeInteger(input[key])||input[key]<0||input[key]>8_000_000_000_000_000))) fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      try { new Intl.DateTimeFormat('en',{timeZone:input.timeZone}); } catch { fail('ASSISTANT_TRANSPORT_INVALID_INPUT'); }
      const body={...input,companyId:id(input.companyId),taskId:id(input.taskId),bindingId:id(input.bindingId),threadId:id(input.threadId),
        bindingRevision:revision(input.bindingRevision),sequence:revision(input.sequence)};
      const value=await call('report', body, signal);
      if(value.sequence!==input.sequence) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
      return {sequence:revision(value.sequence)};
    },
  };
};

/** Enrollment is a durable state machine. Store the verifier before network
 * I/O, and cross an `exchanging` fence before a one-use exchange. If a response
 * is lost or storing the new credential fails, do not exchange again: the owner
 * revokes the device and creates a new enrollment. Pending 409 is a known
 * rejection of this invocation and can be checked again without reauthorizing. */
export const createAssistantPairingClient = ({ origin, store, http, now = Date.now }) => {
  origin = originOf(origin);
  if (!store || typeof http !== 'function') fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
  return {
    async begin(enrollmentId, deviceName, {hostIdentity=null,recoveryCandidate=null,refresh=false}={}) {
      enrollmentId = id(enrollmentId);
      if (typeof deviceName !== 'string' || !deviceName.trim() || deviceName.length > 120 || /[\x00-\x1f\x7f]/u.test(deviceName)) fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      if(hostIdentity!==null&&(!object(hostIdentity)||Object.keys(hostIdentity).sort().join(',')!=='assistantUserId,deviceId'
        ||!UUID.test(hostIdentity.assistantUserId??'')||!UUID.test(hostIdentity.deviceId??'')))fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
      const key = { origin, kind: 'pairing', id: enrollmentId };
      let current = await store.get(key);
      if (!current) {
        current = { phase: 'prepared', verifier: randomBytes(32).toString('base64url'), deviceName,hostIdentity };
        await store.put(key, current);
      }
      recoveryCandidate??=current.recovery??null;
      if (!['prepared','pending'].includes(current.phase) || current.deviceName !== deviceName || !/^[A-Za-z0-9_-]{43}$/u.test(current.verifier ?? '')
        ||JSON.stringify(current.hostIdentity??null)!==JSON.stringify(hostIdentity)) fail('ASSISTANT_PAIRING_RECOVERY_REQUIRED');
      if (current.phase === 'prepared'||refresh) {
        const body={enrollmentId,deviceName,challenge:createHash('sha256').update(current.verifier).digest('base64url'),hostIdentity};
        if(recoveryCandidate&&!current.recovery){current={...current,recovery:recoveryCandidate};await store.put(key,current);}
        let result = await http('pair',body,recoveryCandidate?.credential??null);
        const target=id(result.assistantUserId);
        if(!['pending','approved','denied','exchanged'].includes(result.state))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
        if(hostIdentity!==null&&!recoveryCandidate&&result.state==='pending'){
          // The exact enrollment supplies this one structural target. Read its
          // one protected device slot; never enumerate accounts/private cache
          // to guess a surviving different-assistant candidate. Attaching it
          // repeats only idempotent pair registration, never old exchange or
          // an already-approved decision. Native CAS refuses that late upgrade.
          const observed=await store.get({origin,kind:'device',id:target});
          if(observed?.assistantId===target&&UUID.test(observed.deviceId??'')
            &&/^tda_[A-Za-z0-9_-]{43}$/u.test(observed.credential??'')&&Number.isSafeInteger(observed.expiresAt)&&observed.expiresAt>0
            &&(target!==hostIdentity.assistantUserId||observed.deviceId!==hostIdentity.deviceId)){
            recoveryCandidate=observed;
            // Save the newly discovered exact candidate BEFORE the second
            // idempotent registration. If its response is lost, restart must
            // retain the same bearer/target rather than returning with none.
            current={...current,recovery:observed,pairingId:id(result.pairingId)};await store.put(key,current);
            result=await http('pair',body,observed.credential);
            if(result.assistantUserId!==target||result.state!=='pending')fail('ASSISTANT_PAIRING_RECOVERY_REQUIRED');
          }
        }
        if (!/^[A-F0-9]{8}$/u.test(result.verificationCode ?? '') || !Number.isFinite(Date.parse(result.expiresAt))) fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
        if(current.pairingId&&result.pairingId!==current.pairingId)fail('ASSISTANT_PAIRING_RECOVERY_REQUIRED');
        if(recoveryCandidate&&result.recovery==null)fail('ASSISTANT_PAIRING_RECOVERY_REQUIRED');
        let recovery=null;
        if(result.recovery!=null){
          if(!object(result.recovery)||Object.keys(result.recovery).sort().join(',')!=='assistantUserId,deviceId'
            ||!recoveryCandidate||result.recovery.assistantUserId!==recoveryCandidate.assistantId
            ||result.recovery.deviceId!==recoveryCandidate.deviceId)fail('ASSISTANT_PAIRING_RECOVERY_REQUIRED');
          recovery={assistantId:id(result.recovery.assistantUserId),deviceId:id(result.recovery.deviceId),
            credential:recoveryCandidate.credential,expiresAt:recoveryCandidate.expiresAt};
        }
        current = { ...current, phase: 'pending', pairingId: id(result.pairingId), verificationCode: result.verificationCode,
          expiresAt: Date.parse(result.expiresAt),pairingState:result.state,...(recovery?{recovery}:{}) };
        await store.put(key, current);
      }
      if (current.expiresAt <= now()) fail('ASSISTANT_PAIRING_EXPIRED');
      return { pairingId: id(current.pairingId), verificationCode: current.verificationCode, expiresAt: current.expiresAt,state:current.pairingState??'pending' };
    },
    async refresh(enrollmentId){
      const current=await store.get({origin,kind:'pairing',id:id(enrollmentId)});
      if(!current||!['prepared','pending'].includes(current.phase))fail('ASSISTANT_PAIRING_RECOVERY_REQUIRED');
      return this.begin(enrollmentId,current.deviceName,{hostIdentity:current.hostIdentity??null,recoveryCandidate:current.recovery??null,refresh:true});
    },
    async exchange(enrollmentId) {
      const key = { origin, kind: 'pairing', id: id(enrollmentId) };
      const current = await store.get(key);
      if (!current || current.phase !== 'pending'&&!(current.phase==='prepared'&&current.recovery&&UUID.test(current.pairingId??'')))
        fail('ASSISTANT_PAIRING_RECOVERY_REQUIRED');
      if(current.recovery){
        // This is a NEW owner decision for a surviving old candidate, not a
        // second exchange of either enrollment. Only authenticated heartbeat
        // can produce its persisted explicit replacement authorization.
        const value=await http('heartbeat',{},current.recovery.credential);
        if(value.assistantUserId!==current.recovery.assistantId||value.deviceId!==current.recovery.deviceId)
          fail('ASSISTANT_PAIRING_RECOVERY_REQUIRED');
        if(value.activation==null)return {state:'pending'};
        const activation=validateAssistantActivationAuthorization(value.activation);
        if(activation.mode!=='replace'||activation.authorizationId!==current.pairingId
          ||activation.assistantUserId!==current.recovery.assistantId)fail('ASSISTANT_PAIRING_RECOVERY_REQUIRED');
        const candidate={phase:'candidate',origin,...current.recovery,activation,hostIdentity:current.hostIdentity};
        await store.put(key,candidate);
        return {state:'candidate',origin,assistantId:candidate.assistantId,deviceId:candidate.deviceId};
      }
      if (current.expiresAt <= now()) fail('ASSISTANT_PAIRING_EXPIRED');
      await store.put(key, { ...current, phase: 'exchanging' });
      let result;
      try { result = await http('exchange', { pairingId: id(current.pairingId), verifier: current.verifier }); }
      catch (error) {
        if (error instanceof AssistantTransportError && error.status === 409
          &&['ASSISTANT_PAIRING_NOT_APPROVED','ASSISTANT_HOST_PASS_REVIEW_REQUIRED','ASSISTANT_HOST_INTAKE_REVIEW_REQUIRED','ASSISTANT_STATE_CHANGED'].includes(error.code)) {
          await store.put(key,current);
          if(error.code==='ASSISTANT_PAIRING_NOT_APPROVED')return {state:'pending'};
          throw error;
        }
        // Persisted `exchanging` is intentionally left terminal on uncertainty.
        // A restart cannot recreate the verifier and issue a second device.
        fail('ASSISTANT_PAIRING_RECOVERY_REQUIRED');
      }
      if (!/^tda_[A-Za-z0-9_-]{43}$/u.test(result.credential ?? '') || !Number.isFinite(Date.parse(result.expiresAt))) fail('ASSISTANT_PAIRING_RECOVERY_REQUIRED');
      const identity = { origin, assistantId: id(result.assistantUserId), deviceId: id(result.deviceId) };
      const activation=validateAssistantActivationAuthorization(result.activation);
      if(activation.assistantUserId!==identity.assistantId||activation.authorizationId!==current.pairingId)
        fail('ASSISTANT_PAIRING_RECOVERY_REQUIRED');
      // The active assistant slot is intentionally untouched here. A durable
      // encrypted candidate survives failures before host/background preflight;
      // verifier erasure cannot turn a staged candidate into an active host.
      await store.put(key,{phase:'candidate',...identity,credential:result.credential,
        expiresAt:Date.parse(result.expiresAt),activation,hostIdentity:current.hostIdentity??null});
      return { state: 'candidate', ...identity };
    },
  };
};

/** The backend owns these schemas and business authorization. This closed host
 * capability list is only a transport boundary: unknown/new server tools are
 * not exposed until the host can execute them. No input schema is copied here. */
// Names only: the backend supplies current schemas and exact task/action
// authority. No human assertion, owner decision or company role is synthesized.
const ASSISTANT_TASK_MCP_TOOLS = Object.freeze([...ASSISTANT_TASK_MCP_READ_TOOLS,
  'use_assistant_browser','use_assistant_workspace_files',
  // Native task-local mapping only. Live schema/proof/CAS remain backend-owned;
  // exposing the name does not read a provider body or create a new task.
  'bind_assistant_source_conversation','execute_assistant_operation',
  'connect_remote_agent_skill','doctor_remote_agent_skill','call_remote_agent_skill_tool',
  'ask_assistant_owner', 'request_assistant_action', 'request_assistant_profile_update', 'complete_assistant_pass', 'prepare_assistant_workspace_run', 'continue_assistant_workspace_action',
  // Native server cancellation needs no local file/CLI adapter. Its live
  // dedicated schema and pass/own-Run checks remain backend authority; adding
  // this name never opens cancel/restore in the local Workspace dispatcher.
  'cancel_agent_workspace_run',
  // Self-repair is also server-only. The live dedicated schema selects native
  // retirement/restore under the current pass; this name grants no generic
  // history restore, filesystem reset or second mutation attempt.
  'repair_assistant_workspace_result',
  // An independent task still needs the backend's exact sealed owner decision
  // and both actors' native project-create ACL. This is the SAME generic
  // transport: no client-side creator, owner assertion or new task-pass binding.
  'create_task',
  "update_task_due_date", "update_task_assignee", "set_task_participants", "update_task_custom_field",
  "create_comment", "update_comment", "update_task_title", "update_task_description", "update_task_urgency", "update_task_status",
  "create_task_control", "update_task_control", "clear_task_control", "create_checklist", "update_checklist",
  "complete_checklist_item", "create_subtask", "create_task_relation", "delete_task_relation", "delete_checklist", "delete_attachment",
]);
export const ASSISTANT_COMPANY_CONTEXT_READ_TOOLS = assistantCompanyContextReadTools();
// The native scope decides which ordinary tool schemas apply. A task keeps its
// own schema for overlapping exact reads. A verified private intake and its
// independent company read must use the complete shared native read view.
// The server keeps its ordinary exact contract usable by installed older
// hosts. Only this implementation consumes the paired browser/file extension;
// compact tools/list stays unchanged on both sides.
function assistantBrowserFileContract(response,name) {
  const ordinary=response?.structuredContent;
  const extended=response?._meta?.['trelio/assistant-browser-files-v1'];
  if (!extended || response.isError || !['use_assistant_browser','use_assistant_workspace_files'].includes(name)) return ordinary;
  if (ordinary?.name!==name || ordinary.schemaVersion!==1 || extended.name!==name || extended.schemaVersion!==1 || !object(extended.inputSchema))
    fail('ASSISTANT_MCP_INVALID_RESPONSE');
  return extended;
}

export const assistantUsesCompanyRead = (name, presentationProfile, active) => name==='get_trelio_tool_contract'
  || ASSISTANT_COMPANY_CONTEXT_READ_TOOLS.includes(name)
    && (presentationProfile==='company_context'||active?.kind==='source_intake'||!ASSISTANT_TASK_MCP_TOOLS.includes(name));
// Presentation views reuse ONE generated native names policy. This changes
// neither schemas nor authority: v2 consent, task-work pass and source ACL are
// checked natively. Existing task writers remain available alongside discovery.
export const ASSISTANT_MCP_READ_TOOLS = Object.freeze([...new Set([
  ...ASSISTANT_TASK_MCP_READ_TOOLS, ...ASSISTANT_COMPANY_CONTEXT_READ_TOOLS, 'download_registry_document', 'download_knowledge_base_attachment', 'get_trelio_tool_contract'])]);
// The SAME two names must cross facade/worker dispatch before the active-pass
// profile narrows execution. Advertising them without this boundary stranded
// real Desktop intake calls; this global names set grants no task/source ACL.
export const ASSISTANT_INTAKE_MCP_TOOLS=Object.freeze(['get_assistant_intake_context','resolve_assistant_intake']);
/** Both source routing and owner commands carry complete scoped authority.
 * Preserve their existing native MCP ceiling rather than applying a skill-
 * specific 40KB limit to these larger intake results or truncating the rules.
 * Serialize and validate BEFORE committing model-read evidence: a refused
 * envelope was read by the provider, but was never delivered to the model. */
export const assistantSourceIntakeEnvelope=value=>{
  const delivered={content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
  if(Buffer.byteLength(JSON.stringify(delivered))>ASSISTANT_MCP_RESULT_MAX_BYTES)fail('ASSISTANT_SOURCE_CONTEXT_LIMIT');
  return delivered;
};
export const completeAssistantSourceIntakeDelivery=async({value,kind,confirmModelRead})=>{
  if(!['owner_command','route_existing'].includes(kind)||typeof confirmModelRead!=='function')fail('ASSISTANT_SOURCE_READ_INVALID');
  const delivered=assistantSourceIntakeEnvelope(value);
  await confirmModelRead();
  return delivered;
};
export const ASSISTANT_MCP_TOOLS = Object.freeze([...new Set([
  ...ASSISTANT_INTAKE_MCP_TOOLS, ...ASSISTANT_TASK_MCP_TOOLS, ...ASSISTANT_COMPANY_CONTEXT_READ_TOOLS, 'download_registry_document', 'download_knowledge_base_attachment', 'get_trelio_tool_contract'])]);
/** Hook-owned admission fields never belong to the model's tool arguments.
 * Keep the live backend validators as the wire authority, while removing only
 * these root fields from model discovery. PreToolUse still injects them
 * into the raw call before the backend's mandatory validation/admission.
 * No domain schema, scope or permission is inferred/copied by this projection.
 */
const ASSISTANT_MCP_ADMISSION_FIELDS=Object.freeze(['taskPass','intakePass','runtimeSessionProof','sourceProcessingProof','encryptedMaterialWitness','encryptedContent','localContextRead','localBrowserAction','localFileAction']);
/** A login declaration is capability metadata, never evidence that an account
 * needs login. One pure presentation decision is shared by fresh workers and
 * the long-lived facade; it does not consume consent or authorize execution. */
export const assistantSkillReadNeedsSetup=(execution,sections)=>execution?.runtimeConsent?.state==='owner_review_required'
  ||Array.isArray(sections)&&sections.includes('connection')&&Boolean(execution?.accountSetup);
/** Small catalogues are presentation, not a sticky execution mode. A full
 * skill read can include connection metadata while returning an ordinary
 * skill_run plan. Route that ORIGINAL call to its existing native task view
 * before schema lookup; never send it to setup's incompatible enum and retry.
 *
 * Only tools already admitted by the fixed task/discovery inventory can
 * change views. Shared reads keep their view, and setup/Remote MCP effects use
 * their separate native schemas even after ordinary work resumes. The chosen
 * catalogue still validates the original arguments, fresh pass/proof and
 * consent/one-attempt checks. Native company and intake selection takes
 * precedence inside the transport.
 * Use this in the fresh worker too: a loaded old facade may keep sending its
 * earlier presentationProfile after a signed runtime update.
 */
export const assistantMcpCallProfile = (profile, name, args) => {
  if (!['task', 'skill_setup', 'remote_mcp'].includes(profile)) return profile;
  if (assistantUsesCompanyRead(name, 'task')) return 'task';
  if (!ASSISTANT_TASK_MCP_TOOLS.includes(name)) return profile;
  if (['connect_remote_agent_skill', 'doctor_remote_agent_skill', 'call_remote_agent_skill_tool'].includes(name)) {
    return 'remote_mcp';
  }
  const operation = args?.operation;
  if (name === 'request_assistant_action') {
    if (['accept_skill_runtime', 'setup_skill_account'].includes(operation)) return 'skill_setup';
    if (operation === 'call_remote_agent_skill_tool') return 'remote_mcp';
  }
  if (name === 'continue_assistant_workspace_action' && ['skill_consent', 'skill_account_setup'].includes(operation)) {
    return 'skill_setup';
  }
  if (['get_assistant_status', 'get_task', 'get_task_instruction_page',
    'ask_assistant_owner', 'get_assistant_owner_question'].includes(name)) return profile;
  if (name === 'get_agent_skill' && profile === 'skill_setup') return profile;
  return 'task';
};
const projectAssistantSkillReadPresentation=(result,sections)=>{
  const before=result?.structuredContent,execution=before?.assistantExecution;
  if(result?.isError===true||execution?.state!=='shared_runtime_setup'||assistantSkillReadNeedsSetup(execution,sections))return result;
  const after={...before,assistantExecution:{...execution,state:'shared_runtime'}};
  // Old loaded facades also key their presentation off this existing native
  // state field. Project it in the CURRENT worker, before returning across the
  // stable forwarding boundary, so ordinary reads need no Desktop restart.
  // Replace only an exact known JSON duplicate; prose/unknown blocks stay intact.
  const previousJson=JSON.stringify(before),nextJson=JSON.stringify(after);
  return {...result,structuredContent:after,content:result.content.map(block=>block.type==='text'&&block.text===previousJson
    ?{...block,text:nextJson}:block)};
};
export const assistantModelInputSchema = (source,{omittedRootFields=ASSISTANT_MCP_ADMISSION_FIELDS,compactDialect=false,compactScalars=false,compactContainers=false}={}) => {
  const schema=structuredClone(source);
  let visited=0;
  const projectRoot=(node,depth=0)=>{
    if(typeof node==='boolean')return; // Valid boolean alternative schemas have no fields.
    if(!object(node))fail('ASSISTANT_MCP_INVALID_RESPONSE');
    if(++visited>512||depth>32)fail('ASSISTANT_MCP_INVALID_RESPONSE');
    // A root $ref cannot be pruned by modifying shared $defs: the same target
    // might also describe nested business data. Require a reviewed host path
    // instead of rewriting those definitions or exposing managed arguments.
    if(Object.hasOwn(node,'$ref'))fail('ASSISTANT_MCP_INVALID_RESPONSE');
    const negotiation=['localContextRead','localBrowserAction','localFileAction'].find(field=>Array.isArray(node.anyOf)
      &&node.anyOf.some(branch=>Object.hasOwn(branch?.properties??{},field)));
    if(negotiation){
      // Only the exact native structural negotiation alternative is host-only.
      // Never delete a business alternative merely because a nested field has
      // a similar name. The surviving canonical native schema stays intact.
      node.anyOf=node.anyOf.filter(branch=>{
        if(!Object.hasOwn(branch?.properties??{},negotiation))return true;
        if(branch.properties[negotiation]?.const!==true||branch.additionalProperties!==false
          ||!(negotiation==='localFileAction'
            ? [[negotiation,'runIdentity','runtimeSessionProof','taskPass']]
            : [[negotiation,'runtimeSessionProof','taskPass'],['intakePass',negotiation,'runtimeSessionProof'],['intakePass',negotiation,'runtimeSessionProof','taskPass']])
            .some(keys=>keys.sort().join(',')===Object.keys(branch.properties).sort().join(',')))
          fail('ASSISTANT_MCP_INVALID_RESPONSE');
        return false;
      });
      if(node.anyOf.length!==1)fail('ASSISTANT_MCP_INVALID_RESPONSE');
    }
    for(const key of omittedRootFields){
      if(object(node.properties))delete node.properties[key];
      if(Array.isArray(node.required))node.required=node.required.filter(value=>value!==key);
    }
    // Logical alternatives still describe the same argument root. Do NOT walk
    // properties/items/$defs: similarly named fields inside native parameters
    // are business data, not hook-owned transport fields.
    for(const key of ['anyOf','oneOf','allOf'])if(Object.hasOwn(node,key)){
      if(!Array.isArray(node[key]))fail('ASSISTANT_MCP_INVALID_RESPONSE');
      for(const branch of node[key])projectRoot(branch,depth+1);
    }
  };
  if(!object(schema))fail('ASSISTANT_MCP_INVALID_RESPONSE');
  projectRoot(schema);
  if((compactDialect||compactScalars||compactContainers)&&[undefined,'http://json-schema.org/draft-07/schema#','https://json-schema.org/draft/2020-12/schema'].includes(schema.$schema)){
    // MCP inputs default to 2020-12. Elide a legacy dialect annotation ONLY
    // after proving the whole document uses the shared, ref-free vocabulary.
    // Tuple items, refs/IDs, dependencies, new-dialect and unknown keywords keep
    // their declaration. Native validation always uses the ORIGINAL document.
    // Property names and enum/default business values are not schema keywords.
    const maps=new Set(['properties','patternProperties','definitions','$defs']);
    const singles=new Set(['additionalProperties','items','contains','propertyNames','not','if','then','else']);
    const lists=new Set(['allOf','anyOf','oneOf']);
    const common=new Set(['$schema','$comment','type','required','enum','const','minimum','maximum','exclusiveMinimum','exclusiveMaximum',
      'multipleOf','minLength','maxLength','pattern','format','minItems','maxItems','uniqueItems','minProperties','maxProperties',
      'title','description','default','examples','readOnly','writeOnly',...maps,...singles,...lists]);
    let count=0;
    const equivalent=(node,depth=0)=>{
      if(typeof node==='boolean')return true;
      if(!object(node)||++count>512||depth>32)return false;
      for(const [key,value]of Object.entries(node)){
        if(!common.has(key)||key==='$schema'&&depth!==0)return false;
        if(maps.has(key)&&(!object(value)||!Object.values(value).every(v=>equivalent(v,depth+1))))return false;
        if(singles.has(key)&&!equivalent(value,depth+1))return false;
        if(lists.has(key)&&(!Array.isArray(value)||!value.every(v=>equivalent(v,depth+1))))return false;
      }
      return true;
    };
    if(equivalent(schema)){
      if(compactDialect&&schema.$schema==='http://json-schema.org/draft-07/schema#')delete schema.$schema;
      if(compactScalars||compactContainers){
        // Exact repeated schemas only, inside ONE tool document. The ordinary
        // pass shares scalar leaves. A still-oversized COMPLETE catalogue may
        // additionally share containers through this SAME ref-free vocabulary
        // proof. Keep descriptions, regexes, bounds and business fields intact.
        // Never share across tools or factor a document
        // with refs/IDs/unknown vocabulary: their resolution scope could change.
        // This is serialization, not native validation or managed-field pruning.
        const visit=(node,action)=>{
          if(typeof node==='boolean')return;
          action(node);
          for(const key of maps)for(const child of Object.values(node[key]??{}))visit(child,action);
          for(const key of singles)if(node[key]!==undefined)visit(node[key],action);
          for(const key of lists)for(const child of node[key]??[])visit(child,action);
        };
        const leaf=node=>['string','integer','number','boolean','null'].includes(node.type)
          &&![...maps,...singles,...lists].some(key=>Object.hasOwn(node,key));
        if(compactContainers){
          // These are validation identities in both supported dialects.
          // Unknown vocabularies and ref-bearing documents never reach this
          // branch. Explicit defaults, descriptions and nonzero limits remain.
          visit(schema,node=>{
            if(node.additionalProperties===true
              ||object(node.additionalProperties)&&Object.keys(node.additionalProperties).length===0)delete node.additionalProperties;
            if(Array.isArray(node.required)&&node.required.length===0)delete node.required;
            for(const key of ['minLength','minItems','minProperties'])if(node[key]===0)delete node[key];
            if(node.uniqueItems===false)delete node.uniqueItems;
            if(object(node.properties)&&Object.keys(node.properties).length===0)delete node.properties;
            // A projected host-admission wrapper sometimes leaves one exact
            // object branch under anyOf. Collapse only when the outer type is
            // already guaranteed by the branch and there are no other fields.
            const only=node.anyOf?.length===1?node.anyOf[0]:null;
            if(only?.type==='object'&&node.type==='object'
              &&Object.keys(node).every(key=>['type','anyOf','$schema'].includes(key))){
              delete node.anyOf;
              Object.assign(node,only);
            }
          });
        }
        const counts=new Map();
        visit(schema,node=>{if(node!==schema&&(compactContainers||leaf(node))){const key=JSON.stringify(node);counts.set(key,(counts.get(key)??0)+1);}});
        const definitionsKey=schema.$schema==='http://json-schema.org/draft-07/schema#'?'definitions':'$defs';
        const definitions={...schema[definitionsKey]},references=new Map();
        for(const [key,count]of counts){
          if(count<2)continue;
          let index=references.size,name=compactContainers?index.toString(36):`trelio_scalar_${index}`;
          while(Object.hasOwn(definitions,name))name=compactContainers?(++index).toString(36):`trelio_scalar_${++index}`;
          const ref={$ref:`#/${definitionsKey}/${name}`};
          // Include the definition key, separator and every reference; small
          // repeated scalars must remain inline when sharing would cost more.
          if(count*Buffer.byteLength(key)<=Buffer.byteLength(JSON.stringify({[name]:JSON.parse(key)}))
            +count*Buffer.byteLength(JSON.stringify(ref))+(compactContainers?2:32))continue;
          definitions[name]=JSON.parse(key);references.set(key,ref);
        }
        // Sharing a parent reduces the number of its child occurrences.
        // Publish only definitions reached by the transformed root, then the
        // transitive definitions they actually use. A finite ref-free input
        // cannot make a definition contain itself. Native definitions and all
        // original constraints stay intact; only our new refs are introduced.
        const used=new Set(),byName=new Map([...references].map(([text,ref])=>[ref.$ref.split('/').at(-1),text]));
        const replace=(node,root=false)=>{
          if(typeof node==='boolean')return node;
          const ref=!root&&(compactContainers||leaf(node))&&references.get(JSON.stringify(node));
          if(ref){used.add(ref.$ref.split('/').at(-1));return {...ref};}
          for(const key of maps)if(node[key])for(const [name,child]of Object.entries(node[key]))node[key][name]=replace(child);
          for(const key of singles)if(node[key]!==undefined)node[key]=replace(node[key]);
          for(const key of lists)if(node[key])node[key]=node[key].map(child=>replace(child));
          return node;
        };
        const shared=replace(structuredClone(schema),true),reachable={...schema[definitionsKey]};
        for(const name of used)reachable[name]=replace(JSON.parse(byName.get(name)),true);
        if(used.size)shared[definitionsKey]=reachable;
        if(Buffer.byteLength(JSON.stringify(shared))<Buffer.byteLength(JSON.stringify(schema)))return shared;
      }
    }
  }
  return schema;
};
/** Privacy preflight over the CURRENT native input inventory, not a copied
 * domain schema or a JSON-Schema authorization engine. Unknown closed-object
 * fields and incompatible scalar/container shapes must fail locally BEFORE
 * any managed preparation can transmit unprotected metadata. Native domain
 * refinements, format constraints, pass/proof/ACL/CAS remain independent.
 * Local refs/compositions follow the same native document; no remote resolver,
 * schema cache, input coercion, default injection or error-value echo exists. */
export const validateAssistantNativeInputShape=(nativeSchema,raw,{omittedRootFields=ASSISTANT_MCP_ADMISSION_FIELDS,
  ignoredRootFields=ASSISTANT_MCP_ADMISSION_FIELDS}={})=>{
  if(!object(nativeSchema)||nativeSchema.type!=='object'||!object(raw))fail('ASSISTANT_MCP_INVALID_RESPONSE');
  const root=assistantModelInputSchema(nativeSchema,{omittedRootFields});
  const input=Object.fromEntries(Object.entries(raw).filter(([key])=>!ignoredRootFields.includes(key)));
  let visits=0;
  const walk=(schema,value,depth=0)=>{
    if(++visits>16384||depth>64)fail('ASSISTANT_MCP_INVALID_RESPONSE');
    if(typeof schema==='boolean')return schema;
    if(!object(schema))fail('ASSISTANT_MCP_INVALID_RESPONSE');
    if(Object.hasOwn(schema,'$ref')){
      // Only a bounded JSON pointer into this exact fresh native document.
      // A cycle consumes the same traversal budget and fails closed.
      if(typeof schema.$ref!=='string'||!schema.$ref.startsWith('#/'))fail('ASSISTANT_MCP_INVALID_RESPONSE');
      let target=root;
      for(const token of schema.$ref.slice(2).split('/')){
        const key=token.replace(/~1/gu,'/').replace(/~0/gu,'~');
        if(!object(target)||!Object.hasOwn(target,key))fail('ASSISTANT_MCP_INVALID_RESPONSE');
        target=target[key];
      }
      if(!walk(target,value,depth+1))return false;
    }
    for(const key of ['allOf','anyOf','oneOf'])if(Object.hasOwn(schema,key)){
      if(!Array.isArray(schema[key])||schema[key].length===0||schema[key].length>128)fail('ASSISTANT_MCP_INVALID_RESPONSE');
      const matches=schema[key].map(branch=>walk(branch,value,depth+1));
      if(key==='allOf'?!matches.every(Boolean):!matches.some(Boolean))return false;
      // oneOf is intentionally a structural union here: overlapping native
      // format/refinement branches remain the server validator's authority.
    }
    const types=schema.type===undefined?[]:Array.isArray(schema.type)?schema.type:[schema.type];
    const matchesType=type=>type==='null'?value===null:type==='object'?object(value):type==='array'?Array.isArray(value)
      :type==='integer'?Number.isSafeInteger(value):type==='number'?typeof value==='number'&&Number.isFinite(value)
      :type==='string'||type==='boolean'?typeof value===type:false;
    if(types.length&&!types.some(matchesType))return false;
    if(typeof value==='string'&&schema.pattern!==undefined){
      // Reuse the native published syntax (UUID/date/ID patterns), never a
      // second per-field regex map. No caller/provider can select this schema.
      if(typeof schema.pattern!=='string'||schema.pattern.length>4096)fail('ASSISTANT_MCP_INVALID_RESPONSE');
      let pattern;try{pattern=new RegExp(schema.pattern,'u');}catch{fail('ASSISTANT_MCP_INVALID_RESPONSE');}
      if(!pattern.test(value))return false;
    }

    if(Object.hasOwn(schema,'const')&&JSON.stringify(schema.const)!==JSON.stringify(value))return false;
    if(Object.hasOwn(schema,'enum')){
      if(!Array.isArray(schema.enum))fail('ASSISTANT_MCP_INVALID_RESPONSE');
      if(!schema.enum.some(item=>JSON.stringify(item)===JSON.stringify(value)))return false;
    }
    if(object(value)){
      if(schema.properties!==undefined&&!object(schema.properties))fail('ASSISTANT_MCP_INVALID_RESPONSE');
      if(schema.required!==undefined&&(!Array.isArray(schema.required)||schema.required.some(key=>typeof key!=='string')))
        fail('ASSISTANT_MCP_INVALID_RESPONSE');
      if(schema.required?.some(key=>!Object.hasOwn(value,key)))return false;
      for(const [key,child]of Object.entries(value)){
        if(Object.hasOwn(schema.properties??{},key)){
          if(!walk(schema.properties[key],child,depth+1))return false;
        }else if(schema.additionalProperties===false)return false;
        else if(object(schema.additionalProperties)&&!walk(schema.additionalProperties,child,depth+1))return false;
      }
    }else if(Array.isArray(value)){
      const prefix=schema.prefixItems??(Array.isArray(schema.items)?schema.items:null);
      if(prefix!==null&&!Array.isArray(prefix))fail('ASSISTANT_MCP_INVALID_RESPONSE');
      for(let index=0;index<value.length;index++){
        const child=prefix&&index<prefix.length?prefix[index]
          :prefix&&Array.isArray(schema.items)?schema.additionalItems:schema.items;
        if(child!==undefined&&!walk(child,value[index],depth+1))return false;
      }
    }
    return true;
  };
  if(!walk(root,input))fail('ASSISTANT_MCP_INPUT_INVALID');
};
// Discussion completes from a native comment receipt. Only task completion
// selects the accepted Workspace preparation path.
export const assistantCompletesAcceptedMaterial = (name,args) =>
  name==='complete_assistant_pass'&&!Object.hasOwn(args,'replyCommentId');

export const createAssistantMcpClient = ({ origin, assistantId, deviceId, store, httpRequest, materializeAttachment, materializeCompanyFile, materializeBrowser, materializeWorkspaceFiles, onBrowserScopeSettled,
  materializeEncryptedTask, materializeEncryptedSkill, materializeEncryptedCompanyContext, withWorkspaceArguments, readActivePass=null, materializeSourceIntake=null, materializeSourceReply=null, materializeSourceUnsubscribe=null, presentationProfile='task', timeoutMs = 30_000 }) => {
  if (!['task','remote_mcp','skill_setup','company_context'].includes(presentationProfile)) fail('ASSISTANT_TRANSPORT_INVALID_INPUT');
  origin = originOf(origin); assistantId = id(assistantId); deviceId = id(deviceId);
  if (!store || typeof store.get !== "function" || !Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) fail("ASSISTANT_TRANSPORT_INVALID_INPUT");
  const intakeToolNames=ASSISTANT_INTAKE_MCP_TOOLS;
  // These are INTERNAL callback boundaries, never provider/model-selected
  // stages. A local filesystem/materialization refusal is not an unavailable
  // native MCP endpoint. Preserve only the same reviewed recovery-code grammar
  // used by Workspace arguments; unknown local failures retain a fixed stage,
  // never their message, path, cause, response or retry authority.
  const localOperation=async(stage,action,nativeSendErrors)=>{
    try{return await action();}catch(error){
      // The arguments adapter invokes the SAME native send. Only that exact
      // caught object may retain native endpoint auth/scope provenance. A local
      // callback (including a provider's RemoteMcpHostError) must not inherit
      // assistant-device setup recovery just because its code looks similar.
      if(error instanceof AssistantTransportError||nativeSendErrors?.has(error))throw error;
      const {TrelioApiError}=await import('./trelio-workspace.mjs');
      if(error instanceof TrelioApiError){
        // Genuine shared HTTP failures retain the SAME closed diagnostic
        // vocabulary. A provider's status-shaped Error is not native evidence;
        // prose/payload, raw status objects and auth recovery never cross.
        throw new AssistantTransportError(localHttpFailurePrefix(stage)+bridgeHttpDiagnosticCode(error.statusCode,error.code));
      }
      const readRefusal=['company_read','company_file'].includes(stage)
        ?assistantCompanyContextReadRefusalCode(error):null;
      // Numeric EXIT_1..6 codes do not fit the historical letters-only
      // recovery grammar. Keep only genuine common process-error instances
      // from its closed vocabulary, never widen that grammar to native data.
      const processRefusal=error instanceof ProcessDiagnosticError&&PROCESS_DIAGNOSTIC_CODES.includes(error.code)?error.code:null;
      const code=readRefusal??processRefusal??(/^(?:ASSISTANT_|TRELIO_|LOCAL_WORKSPACE_|RUN_|LEASE_|STALE_|REMOTE_MCP_)[A-Z_]{1,100}$/u.test(error?.code??'')
        ?error.code:localFailureCodes[stage]);
      throw Object.assign(new AssistantTransportError(code),
        code==='TRELIO_RUNTIME_HOOK_REQUIRED'&&['missing','invalid','expired','replayed'].includes(error.reason)
          ?{reason:error.reason}:{});
    }
  };
  const selectedTools=async(metadata=false, profile=presentationProfile)=>{
    const pass=typeof readActivePass==='function'?await readActivePass():null;
    return !metadata&&pass?.kind==='source_intake'?[...intakeToolNames,'get_assistant_status',...(pass.intakeKind==='route_existing'?[]:['request_assistant_profile_update','use_assistant_browser','review_outgoing_message',...ASSISTANT_COMPANY_CONTEXT_READ_TOOLS,'get_trelio_tool_contract'])]:profile==='remote_mcp'
      ?['get_assistant_status','review_outgoing_message','connect_remote_agent_skill','doctor_remote_agent_skill','call_remote_agent_skill_tool','get_task','get_task_instruction_page','ask_assistant_owner','get_assistant_owner_question','request_assistant_action']
      :profile==='skill_setup'?['get_assistant_status','get_task','get_task_instruction_page','get_agent_skill','get_assistant_owner_question','ask_assistant_owner','request_assistant_action','continue_assistant_workspace_action']
      :profile==='company_context'?['get_assistant_status','use_assistant_browser','review_outgoing_message',...ASSISTANT_COMPANY_CONTEXT_READ_TOOLS,'download_attachment','download_registry_document', 'download_knowledge_base_attachment','get_trelio_tool_contract']
      :[...ASSISTANT_TASK_MCP_TOOLS.filter(name=>!['connect_remote_agent_skill','doctor_remote_agent_skill','call_remote_agent_skill_tool'].includes(name)),
        ...(metadata?[]:[...ASSISTANT_COMPANY_CONTEXT_READ_TOOLS,'get_trelio_tool_contract'])];
  };
  const perform = async (action, signal, operationTimeoutMs = timeoutMs, metadataProfile=null) => {
    const deadline = AbortSignal.timeout(operationTimeoutMs);
    const boundedSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    let protocol;
    try {
      protocol = await import("./trelio-remote-mcp.mjs");
      const request = httpRequest ?? protocol.remoteMcpHttpRequest;
      const credential = await loadAssistantDeviceCredential({ origin, assistantId, deviceId, store });
      if (boundedSignal.aborted) fail("ASSISTANT_MCP_UNAVAILABLE");
      // A trusted internal authentication profile, not a personal PAT/OAuth
      // declaration. The public provider-config validator still rejects it.
      const active=typeof readActivePass==='function'?await readActivePass():null;
      // This only narrows a single native MCP session's presentation. Every
      // handler retains its genuine pass/proof/ACL checks independently.
      const selectedProfile=metadataProfile??(active?.kind==='source_intake'?'source_intake':presentationProfile);
      const config = { endpoint: `${origin}/mcp/assistant`, protocolVersion: "2025-06-18", headers: {
        ...(['source_intake','remote_mcp','skill_setup','company_context'].includes(selectedProfile)
          ?{'x-trelio-assistant-capability-profile':selectedProfile}:{}),
        // The loader chooses compatibility. No model argument or tool result
        // can activate it; native pass, proof and material checks still apply.
        'x-trelio-assistant-schedule-protocol':'2',
      }, authentication: { type: "assistant_device" } };
      const session = await protocol.createRemoteSession(config, credential, request, { signal: boundedSignal });
      try { return await action({ protocol, config, credential, session, request, signal: boundedSignal, deadline }); }
      finally { await protocol.closeRemoteSession(config, credential, session.sessionId, request, { signal: boundedSignal }); }
    } catch (error) {
      if (error instanceof AssistantTransportError) throw error;
      if(protocol&&error instanceof protocol.RemoteMcpHostError
        &&['REMOTE_MCP_AUTH_REJECTED','REMOTE_MCP_INSUFFICIENT_SCOPE'].includes(error.code)){
        // The shared protocol drops raw HTTP details by design. Only HERE,
        // beneath the fixed assistant-device endpoint, mark its two exact
        // closed auth/scope refusals for the public setup catalogue. A human
        // Remote MCP/provider failure never receives this provenance.
        throw Object.assign(new AssistantTransportError(error.code,error.code==='REMOTE_MCP_AUTH_REJECTED'?401:403),{
          setupRecovery:'assistant_mcp_catalog_rejected',
        });
      }
      if (/^REMOTE_MCP_[A-Z_]{1,100}$/u.test(error?.code ?? '')) fail(error.code);
      // Raw HTTP/JSON-RPC errors may contain paths or upstream detail. Preserve
      // the private credential and queue; never login or retry a tools/call.
      fail("ASSISTANT_MCP_UNAVAILABLE");
    }
  };
  return {
    async listTools(signal) {
      // Desktop caches a chat's MCP catalogue before its first taskless pass.
      // Keep these TWO native intake definitions visible before activation;
      // changing a pass never grants execution of the other advertised tools.
      // This is metadata from the SAME device/native endpoint, not a schema
      // copy, a task grant, another connector or a second business executor.
      const deadline=AbortSignal.timeout(timeoutMs),bounded=signal?AbortSignal.any([signal,deadline]):deadline;
      const active=typeof readActivePass==='function'?await readActivePass():null;
      const ownerIntake=active?.kind==='source_intake'&&active.intakeKind!=='route_existing';
      const catalogue=(allowed,profile,optional=false,additional=[])=>perform(async({protocol,config,credential,session,request,signal})=>{
        const tools=await protocol.listRemoteTools(config,credential,session,request,{signal}),seen=new Set();
        const selected=tools.filter(tool=>(allowed.includes(tool?.name)||additional.includes(tool?.name))
          &&(tool.name!=='use_assistant_browser'||typeof materializeBrowser==='function')
          &&(tool.name!=='use_assistant_workspace_files'||typeof materializeWorkspaceFiles==='function')
          &&(!['download_attachment','download_registry_document','download_knowledge_base_attachment'].includes(tool.name)||typeof materializeAttachment==='function')).map(tool=>{
          if(seen.has(tool.name)||typeof tool.description!=='string'||tool.description.length>4096||!object(tool.inputSchema)||tool.inputSchema.type!=='object')fail('ASSISTANT_MCP_INVALID_RESPONSE');
          seen.add(tool.name);
          // One native resolver serves both roles. During an owner command the
          // server accepts only taskId for routing and rejects triage-only fields,
          // even when a batch happens to contain just that one task. Hide those
          // fields from the model using the protected pass already driving the
          // catalogue. Keep the full schema before activation for cached chats,
          // and leave live validation, ACL and the submitted arguments untouched.
          const projection=ownerIntake&&tool.name==='resolve_assistant_intake'
            ?{omittedRootFields:[...ASSISTANT_MCP_ADMISSION_FIELDS,'routes','ignoredEventIds','unsubscribeEventIds']}
            :undefined;
          return {name:tool.name,description:tool.description,inputSchema:assistantModelInputSchema(tool.inputSchema,projection),
            annotations:{readOnlyHint:tool.name==='get_assistant_intake_context'||ASSISTANT_MCP_READ_TOOLS.includes(tool.name),
              destructiveHint:tool.annotations?.destructiveHint===true,idempotentHint:tool.annotations?.idempotentHint===true,openWorldHint:false}};
        });
        // An older native catalogue may genuinely have neither intake method.
        // Do not invent definitions. One missing half is malformed, not legacy.
        if(optional&&seen.size===0&&tools.some(t=>t?.name==='get_assistant_status'))return [];
        if(optional?allowed.some(name=>!seen.has(name)):!seen.has('get_assistant_status'))fail('ASSISTANT_MCP_INVALID_RESPONSE');
        if(JSON.stringify(selected).includes(credential)||Buffer.byteLength(JSON.stringify(selected))>65_536)fail('ASSISTANT_MCP_INVALID_RESPONSE');
        return selected;
      },bounded,timeoutMs,profile);
      // The coordinator activates the native intake before the owned Codex
      // process reconnects its MCP server. Choose the shared native read view
      // there, instead of bolting a second handpicked search subset onto the
      // task catalogue. The full catalogues are each within the same limit.
      // Intake discovery itself grants no company, object or write authority.
      const profile=ownerIntake?'company_context':presentationProfile;
      const normal=await catalogue(await selectedTools(true,profile),profile);
      // The two original intake methods remain an indivisible legacy pair.
      // Use the same small native view for optional shared definitions,
      // including the content-free self-check. Older backends may omit them.
      // Keep the near-bound task catalogue and exact schemas intact.
      const intake=await catalogue(intakeToolNames,'source_intake',true,[
        'request_assistant_profile_update','use_assistant_browser','use_assistant_workspace_files',
        ...(profile==='skill_setup'?[]:['review_outgoing_message']),
      ]);
      // The isolated task has no shell. It must be able to read a known
      // accepted file before an own Run exists, even when Desktop retains its
      // initial catalogue. Both definitions come from the existing native
      // read view; executing the file read still uses that view and its ACL.
      const contract=profile==='task'
        ? await catalogue([],'company_context',true,['get_trelio_tool_contract','get_agent_workspace_file']):[];
      let result=[...normal,...intake,...contract].filter((tool,index,all)=>all.findIndex(row=>row.name===tool.name)===index);
      if(Buffer.byteLength(JSON.stringify(result))>65_536){
        // Lossless MCP defaults only: false readOnly/idempotent, true
        // destructive, and write hints ignored on a read-only tool. Preserve
        // every description, property, bound and non-default write hint.
        // Retain the original documents for the second compaction: once leaf
        // refs exist their resolution scope deliberately forbids refactoring.
        const original=result,compact=compactContainers=>original.map(tool=>{const a=tool.annotations;return {...tool,
          inputSchema:assistantModelInputSchema(tool.inputSchema,{omittedRootFields:[],compactDialect:true,compactScalars:true,compactContainers}),
          annotations:{...(a.readOnlyHint?{readOnlyHint:true}:{}),...(!a.readOnlyHint&&a.destructiveHint===false?{destructiveHint:false}:{}),
            ...(!a.readOnlyHint&&a.idempotentHint===true?{idempotentHint:true}:{}),openWorldHint:false}};});
        result=compact(false);
        if(Buffer.byteLength(JSON.stringify(result))>65_536)result=compact(true);
      }
      if(Buffer.byteLength(JSON.stringify(result))>65_536)fail('ASSISTANT_MCP_INVALID_RESPONSE');
      return result;
    },
    async callTool(name, args, signal) {
      if (!ASSISTANT_MCP_TOOLS.includes(name) || ["download_attachment","download_registry_document","download_knowledge_base_attachment"].includes(name) && typeof materializeAttachment !== "function" || !object(args) || Buffer.byteLength(JSON.stringify(args)) > 65_536) fail("ASSISTANT_CAPABILITY_UNAVAILABLE");
      // Snapshot once before asynchronous private/network I/O, as in the shared
      // Remote MCP transport. A mutable caller cannot replace reviewed args.
      const argumentsSnapshot = JSON.parse(JSON.stringify(args));
      if(['localContextRead','localBrowserAction','localFileAction'].some(key=>Object.hasOwn(argumentsSnapshot,key)))fail('ASSISTANT_MCP_INPUT_INVALID');
      const history=name==='get_assistant_intake_context'&&Object.hasOwn(argumentsSnapshot,'history');
      if(history&&(!object(argumentsSnapshot.history)||Object.keys(argumentsSnapshot.history).some(key=>key!=='cursor')
        ||Object.hasOwn(argumentsSnapshot.history,'cursor')&&!UUID.test(argumentsSnapshot.history.cursor??'')
        ||Object.keys(argumentsSnapshot).some(key=>!['history','intakePass','runtimeSessionProof'].includes(key))))
        fail('ASSISTANT_MCP_INPUT_INVALID');
      // Only the empty page selector is native input. Keep even an opaque
      // continuation private to this host, including encrypted preparation.
      const nativeArguments=history?{...argumentsSnapshot,history:{}}:argumentsSnapshot;
      const workspaceFileAction=name==='use_assistant_workspace_files';
      // Task material completion has a local read phase: resolve the current
      // recipient, verify the immutable bundle and WORK.md, and bind their
      // witness. A cold encrypted read can consume the whole ordinary MCP
      // clock before a tools/call is even attempted. Its fixed whole-operation
      // budget is independent of the site or skill that produced the result.
      const preparesAcceptedMaterial=typeof withWorkspaceArguments==='function'
        &&assistantCompletesAcceptedMaterial(name,argumentsSnapshot);
      if(workspaceFileAction&&typeof materializeWorkspaceFiles!=='function')fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
      // Reject a task writer in an intake before initializing any native MCP
      // session. Repeat after initialization too: the protected pass can change
      // during I/O, and metadata is never execution authority.
      if(!(await selectedTools()).includes(name)&&name!=='get_assistant_status')fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
      // Select the native read schema for the actual pass. Existing task
      // reads and executions keep their task validators; a stale catalogue
      // cannot turn an intake into a task writer or grant a foreign read.
      const active=typeof readActivePass==='function'?await readActivePass():null;
      if(history&&(active?.kind!=='source_intake'||active.intakeKind!=='route_existing'))fail('ASSISTANT_INTAKE_ACCESS_DENIED');
      const companyReadSession=assistantUsesCompanyRead(name,presentationProfile,active);
      return perform(async ({ protocol, config, credential, session, request, signal, deadline }) => {
        const allowed=await selectedTools();
        if(!allowed.includes(name)&&name!=='get_assistant_status')fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
        // Fetch the exact native schema in this SAME session/deadline. A prior
        // model catalogue or mutable caller never becomes staging authority.
        // The request contains no caller arguments and no business mutation.
        const catalog=await protocol.listRemoteTools(config,credential,session,request,{signal});
        if(Buffer.byteLength(JSON.stringify(catalog))>65_536)fail('ASSISTANT_MCP_INVALID_RESPONSE');
        const definitions=catalog.filter(tool=>tool?.name===name);
        if(definitions.length!==1)fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
        validateAssistantNativeInputShape(definitions[0].inputSchema,argumentsSnapshot);
        if(workspaceFileAction){
          const {parseAssistantRunFileCommand}=await import('./trelio-workspace-files.mjs');
          try{parseAssistantRunFileCommand(argumentsSnapshot.command);}
          catch{fail('ASSISTANT_WORKSPACE_FILE_INPUT_INVALID');}
        }
        let ownerInputVersion;
        if(name==='use_assistant_browser'){
          // The complete browser command is conditional metadata, not another
          // always-loaded schema. Fetch its SAME native validator on every
          // invocation before admission, including when the model has not yet
          // read the contract. Neither a cached model schema nor its prose is
          // input authority; this metadata read contains no URL/page/input.
          const response=await request({config,credential,sessionId:session.sessionId,payload:{jsonrpc:'2.0',id:session.nextRequestId(),
            method:'tools/call',params:{name:'get_trelio_tool_contract',arguments:{name}}}},{signal});
          const result=protocol.assertJsonRpcResult(response,'tools/call');
          const contract=assistantBrowserFileContract(result,name);
          if(result?.isError||contract?.schemaVersion!==1||contract.name!==name||!object(contract.inputSchema))fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
          validateAssistantNativeInputShape(contract.inputSchema,argumentsSnapshot);
          // Only a current backend can grant input for an ordinary owner
          // intake. A host flag never upgrades an older read-only receipt.
          if(argumentsSnapshot.intakePass&&contract.ownerInputVersion===1)ownerInputVersion=1;
        }
        if(name==='continue_assistant_workspace_action'&&argumentsSnapshot.operation==='external_account_admit'){
          if(!assistantExternalAccountAdmission(argumentsSnapshot.parameters))fail('ASSISTANT_MCP_INPUT_INVALID');
        }
        const delegated=name==='execute_assistant_operation'?argumentsSnapshot:
          name==='request_assistant_action'&&argumentsSnapshot.operation==='execute_assistant_operation'?argumentsSnapshot.fields:null;
        if(delegated){
          // Native schema metadata is taskless and content-free. Fetch only the
          // chosen domain schema, within this SAME device session/deadline,
          // before plaintext send or encrypted staging. Never copy schemas.
          if(!object(delegated)||typeof delegated.operation!=='string'||!/^[a-z][a-z0-9_]{0,99}$/u.test(delegated.operation)||!object(delegated.arguments))fail('ASSISTANT_MCP_INPUT_INVALID');
          const response=await request({config,credential,sessionId:session.sessionId,payload:{jsonrpc:'2.0',id:session.nextRequestId(),
            method:'tools/call',params:{name:'get_assistant_operation_contract',arguments:{operation:delegated.operation}}}},{signal});
          const contract=protocol.assertJsonRpcResult(response,'tools/call');
          if(contract?.isError||contract?.structuredContent?.schemaVersion!==1
            ||contract.structuredContent.operation!==delegated.operation||!object(contract.structuredContent.inputSchema))fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
          validateAssistantNativeInputShape(contract.structuredContent.inputSchema,delegated.arguments,{omittedRootFields:[],ignoredRootFields:[]});
        }
        if(name==='request_assistant_action'&&argumentsSnapshot.operation==='cancel_assistant_goal'){
          if(!object(argumentsSnapshot.fields)||Object.keys(argumentsSnapshot.fields).length)fail('ASSISTANT_MCP_INPUT_INVALID');
        }else if(name==='request_assistant_action'&&argumentsSnapshot.operation==='execute_assistant_operation'){
          // The selected native domain schema was checked above.
        }else if(name==='request_assistant_action'&&argumentsSnapshot.operation==='create_external_account'){
          if(!assistantExternalAccountPlan(argumentsSnapshot.fields))fail('ASSISTANT_MCP_INPUT_INVALID');
        }else if(name==='request_assistant_action'&&argumentsSnapshot.operation==='setup_skill_account'){
          normalizeAssistantSkillAccountSetupFields(argumentsSnapshot.fields);
        }else if(name==='request_assistant_action'&&argumentsSnapshot.operation==='accept_skill_runtime'){
          // This native-only owner action has no ordinary human task mutation
          // alias. Its SAME pure structural parser closes generic fields before
          // any plain send or encrypted preparation HTTP.
          normalizeAssistantSkillConsentFields(argumentsSnapshot.fields);
        }else if(name==='request_assistant_action'&&argumentsSnapshot.operation==='create_company_secret'){
          if(!assistantNeutralCompanySecret(argumentsSnapshot.fields))fail('ASSISTANT_MCP_INPUT_INVALID');
        }else if(name==='request_assistant_action'&&argumentsSnapshot.operation!=='create_private_secret'){
          // Native action planning reuses the ordinary operation's schema for
          // its generic fields record. Apply that SAME live inventory here;
          // wrapper metadata is omitted, never supplied/faked by the model.
          const operation=catalog.filter(tool=>tool?.name===argumentsSnapshot.operation);
          if(operation.length!==1||!ASSISTANT_MCP_TOOLS.includes(argumentsSnapshot.operation))fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
          if(!object(argumentsSnapshot.fields))fail('ASSISTANT_MCP_INPUT_INVALID');
          validateAssistantNativeInputShape(operation[0].inputSchema,argumentsSnapshot.fields,{
            omittedRootFields:[...ASSISTANT_MCP_ADMISSION_FIELDS,'clientRequestId','expectedTaskUpdatedAt','ownerDecisionId'],ignoredRootFields:[]});
        }

        const nativeSendErrors=new WeakSet();
        let dispatchAttempted=false;
        const send=async wireArguments=>{
          // The public input bound was checked before protection. Ciphertext
          // adds only the standard bounded envelope/base64 overhead; this is
          // not a larger model input or a caller-controlled wire override.
          if(preparesAcceptedMaterial&&dispatchAttempted
            ||Buffer.byteLength(JSON.stringify(wireArguments))>96*1024)fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
          // Never start a write after preparation has lost its original
          // caller/deadline fence. The dispatch still has the ordinary MCP
          // ceiling, within the shared whole-operation window. Its original
          // admission proof and native lease are neither renewed nor replaced.
          signal.throwIfAborted();
          const dispatchSignal=preparesAcceptedMaterial
            ?AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]):signal;
          dispatchAttempted=true;
          try{
            const response=await request({config,credential,sessionId:session.sessionId,payload:{
              jsonrpc:"2.0",id:session.nextRequestId(),method:"tools/call",params:{name,arguments:wireArguments},
            }},{signal:dispatchSignal});
            return protocol.assertJsonRpcResult(response,"tools/call");
          }catch(error){
            if(error!==null&&(typeof error==='object'||typeof error==='function'))nativeSendErrors.add(error);
            throw error;
          }
        };
        const prepareArguments=async()=>{
          try{return await withWorkspaceArguments({name,args:nativeArguments,signal},send);}
          catch(error){
            // Identity of the observed abort proves only this local stage.
            // Once dispatch starts, the ordinary native outcome checks own
            // uncertainty. Never turn a provider-shaped code into replay.
            if(preparesAcceptedMaterial&&!dispatchAttempted&&signal.aborted&&error===signal.reason)
              fail(deadline.aborted&&error===deadline.reason
                ?'ASSISTANT_MATERIAL_PREPARATION_DEADLINE':'ASSISTANT_MATERIAL_PREPARATION_CANCELLED');
            throw error;
          }
        };
        // Browser URL/text are ALWAYS local, even for a plain company. Use
        // only native structural admission over HTTP after validating the
        // complete original command against this SAME fresh native schema.
        // No callback-less transport can accidentally send its raw arguments.
        // Keep the one-command admission budget on this process's monotonic
        // clock, starting BEFORE native HTTP. Server/device wall-clock skew
        // must neither reject a fresh receipt nor renew a slow admission when
        // its callback finally arrives. This timestamp never leaves the host.
        const browserAdmissionStartedAt=name==='use_assistant_browser'?performance.now():undefined;
        const value=workspaceFileAction
          ?await send({localFileAction:true,runIdentity:argumentsSnapshot.runIdentity,taskPass:argumentsSnapshot.taskPass,
            runtimeSessionProof:argumentsSnapshot.runtimeSessionProof})
          :name==='use_assistant_browser'
          ?typeof materializeBrowser==='function'
            ?await send({localBrowserAction:true,...(argumentsSnapshot.intakePass?{intakePass:argumentsSnapshot.intakePass}:{taskPass:argumentsSnapshot.taskPass}),
              runtimeSessionProof:argumentsSnapshot.runtimeSessionProof,...(ownerInputVersion===1?{ownerInputVersion}:{})})
            :fail('ASSISTANT_CAPABILITY_UNAVAILABLE')
          :typeof withWorkspaceArguments==='function'
          ?await localOperation('workspace_arguments',prepareArguments,nativeSendErrors)
          :await send(nativeArguments);

        if (!object(value) || !Array.isArray(value.content) || value.content.length > 20
          || value.content.some(item => !object(item) || item.type !== "text" || typeof item.text !== "string")
          || (value.structuredContent !== undefined && !object(value.structuredContent))
          || (value.isError !== undefined && typeof value.isError !== "boolean")
          || JSON.stringify(value).includes(credential) || Buffer.byteLength(JSON.stringify(value)) > ASSISTANT_MCP_RESULT_MAX_BYTES) fail("ASSISTANT_MCP_INVALID_RESPONSE");
        if(name==='use_assistant_browser'&&value.isError!==true)
          return localOperation('browser',()=>materializeBrowser({result:value,arguments:argumentsSnapshot,signal,admissionStartedAt:browserAdmissionStartedAt,ownerInputVersion}));
        if(workspaceFileAction&&value.isError!==true)
          return localOperation('workspace_files',()=>materializeWorkspaceFiles({result:value,arguments:argumentsSnapshot,signal}));
        let browserWarning;
        if(typeof onBrowserScopeSettled==='function'&&value.isError!==true
          &&(name==='complete_assistant_pass'&&value.structuredContent?.state==='confirmed'
            ||name==='resolve_assistant_intake'&&value.structuredContent?.receiptId
              &&['reply_pending','replied','ignored','waiting_owner','routed','created','redirected'].includes(value.structuredContent?.state))){
          // A stopped browser can positively refuse the save. An idle timeout
          // can still close an unreachable worker, but cannot repair a refused
          // save. Neither case invalidates the native receipt or permits replay.
          try{await onBrowserScopeSettled(argumentsSnapshot);}catch(error){
            if(error?.code===BROWSER_PROFILE_LIMIT_ERROR||error?.code==='VISUAL_PROFILE_SAVE_FAILED'){
              const reason=error.code===BROWSER_PROFILE_LIMIT_ERROR ? BROWSER_PROFILE_LIMIT_MESSAGE+' ' : '';
              browserWarning='Результат действия подтверждён. Не повторяйте действие. '+reason+
                'Сохранить изменения профиля браузера не удалось. При следующем открытии проверьте вход.';
            }else{
              browserWarning='The native outcome is committed. Browser cleanup is pending its idle timeout. Do not repeat the completed action.';
            }
          }
        }
        // Reply and unsubscribe replace the native text with the final local
        // receipt. Append the fixed warning only after that projection, without
        // passing private error details into either provider or its receipt.
        const withBrowserWarning=result=>browserWarning
          ? {...result,content:[...result.content,{type:'text',text:browserWarning}]} : result;
        if(name==='get_assistant_intake_context'&&value.isError!==true){
          if(typeof materializeSourceIntake!=='function')fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
          return localOperation('source_read',()=>materializeSourceIntake({result:value,arguments:argumentsSnapshot,signal}));
        }
        if(name==='resolve_assistant_intake'&&argumentsSnapshot.unsubscribeEventIds?.length&&value.isError!==true){
          if(typeof materializeSourceUnsubscribe!=='function')fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
          const outcome=await localOperation('source_unsubscribe',()=>materializeSourceUnsubscribe({result:value,arguments:argumentsSnapshot,signal}));
          return withBrowserWarning(outcome);
        }
        if(name==='resolve_assistant_intake'&&argumentsSnapshot.decision==='reply_owner'&&value.isError!==true){
          if(typeof materializeSourceReply!=='function')fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
          const outcome=await localOperation('source_reply',()=>materializeSourceReply({result:value,arguments:argumentsSnapshot,signal}));
          return withBrowserWarning(outcome);
        }
        // Binary plans never enter model context. The trusted production
        // callback composes the common device/pass HTTP profile and private
        // local-file primitive under this same non-renewable MCP deadline.
        if (["download_attachment","download_registry_document","download_knowledge_base_attachment"].includes(name) && value.isError !== true) return localOperation('attachment_read',()=>materializeAttachment({
          result: value, attachmentId: argumentsSnapshot.attachmentId,
          ...(name==='download_registry_document'?{registryDocument:argumentsSnapshot}:name==='download_knowledge_base_attachment'?{knowledgeAttachment:argumentsSnapshot}:{}),signal }));
        if((presentationProfile==='company_context'||active?.kind==='source_intake')&&name==='get_agent_workspace_file'&&value.isError!==true
          &&value.structuredContent?.delivery==='local-file'){
          if(typeof materializeCompanyFile!=='function')fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
          return localOperation('company_file',()=>materializeCompanyFile({result:value,arguments:argumentsSnapshot,signal}));
        }
        // A native refusal selects the encrypted transport BEFORE reading any
        // content. Do not give the model markers/an executable plan or treat
        // the refusal as complete authority. One current signed invocation
        // uses the SAME exact reader/hydrator within this original deadline.
        if(value.isError===true && value.structuredContent?.code==='ASSISTANT_ENCRYPTED_COMPANY_READ_REQUIRED'){
          if(typeof materializeEncryptedCompanyContext!=='function'
            || !ASSISTANT_COMPANY_CONTEXT_READ_TOOLS.includes(name))fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
          return localOperation('company_read',()=>materializeEncryptedCompanyContext({descriptor:value.structuredContent.localRead,name,
            arguments:argumentsSnapshot,signal}));
        }
        if(value.isError===true && value.structuredContent?.code==='ASSISTANT_ENCRYPTED_TASK_READ_REQUIRED'){
          if(typeof materializeEncryptedTask!=='function' || value.structuredContent.localRead?.nativeTool!==name)fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
          await validateAssistantEncryptedTaskRead({descriptor:value.structuredContent.localRead,
            identity:{origin,assistantId,deviceId}});
          const descriptor=structuredClone(value.structuredContent.localRead);
          if(['search_agent_guidance','get_agent_procedure'].includes(name)
            && (descriptor.contextRead?.endsWith('_project')!==Boolean(argumentsSnapshot.projectSlug)
              ||name==='get_agent_procedure'&&descriptor.arguments.procedureId!==argumentsSnapshot.procedureId))fail('ASSISTANT_MCP_INVALID_RESPONSE');
          if(name==='search_agent_guidance'){
            // The native descriptor supplies scope, never the encrypted query.
            // Native input-schema validation above already checked these
            // original in-memory leaves; only the local matcher receives them.
            descriptor.arguments.query=argumentsSnapshot.query;
            if(argumentsSnapshot.hints!==undefined)descriptor.arguments.hints=argumentsSnapshot.hints;
          }
          return localOperation('task_read',()=>materializeEncryptedTask({descriptor,name,signal}));
        }
        if(value.isError===true && value.structuredContent?.code==='ASSISTANT_ENCRYPTED_SKILL_READ_REQUIRED'){
          if(name!=='get_agent_skill'||typeof materializeEncryptedSkill!=='function')fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
          const descriptor=validateAssistantEncryptedSkillRead(value.structuredContent.localRead);
          return projectAssistantSkillReadPresentation(await localOperation('skill_read',()=>materializeEncryptedSkill({descriptor,signal})),argumentsSnapshot.sections);
        }
        const exactContract=name==='get_trelio_tool_contract'?assistantBrowserFileContract(value,argumentsSnapshot.name):null;
        const result={ content: exactContract&&exactContract!==value.structuredContent
          ?[{type:'text',text:JSON.stringify(exactContract)}]:value.content.map(({ type, text }) => ({ type, text })),
          ...(value.structuredContent === undefined ? {} : { structuredContent: exactContract??value.structuredContent }),
          ...(value.isError === undefined ? {} : { isError: value.isError }) };
        return name==='get_agent_skill'?projectAssistantSkillReadPresentation(result,argumentsSnapshot.sections):withBrowserWarning(result);
      }, signal, name==='connect_remote_agent_skill'?10*60*1000:name==='use_assistant_browser'||preparesAcceptedMaterial?60_000:timeoutMs,
        name==='request_assistant_profile_update'||name==='use_assistant_browser'||workspaceFileAction||name==='review_outgoing_message'
          ||name==='get_trelio_tool_contract'&&argumentsSnapshot.name==='use_assistant_browser'?'source_intake':companyReadSession?'company_context':null);
    },
  };
};

/** Closed native result only; never a model request or persisted routing cache.
 * The common origin validator is reused before credential/private-key I/O.
 * Native pass checks are repeated by the private profile and by every server
 * snapshot, so these coordinates confer no domain authority on their own. */
export const validateAssistantEncryptedTaskRead = async ({descriptor,identity,pass}) => {
  const contextRead={get_task_create_meta:['task_create_meta'],search_agent_guidance:['guidance_company','guidance_project'],
    get_agent_procedure:['procedure_company','procedure_project']}[descriptor?.nativeTool];
  if(!object(descriptor) || Object.keys(descriptor).sort().join(',')!==
    `arguments,assistantUserId,companyId,${contextRead?'contextRead,':''}deviceId,nativeTool,passId,requestOrigin,schemaVersion,taskId`
    || descriptor.schemaVersion!==1 || !['get_task','get_task_instruction_page','get_task_sections','get_task_create_meta','search_agent_guidance','get_agent_procedure'].includes(descriptor.nativeTool)
    || contextRead&&!contextRead.includes(descriptor.contextRead)
    || descriptor.nativeTool==='get_agent_procedure'&&!UUID.test(descriptor.arguments?.procedureId??'')
    || !object(descriptor.arguments) || ['taskPass','runtimeSessionProof','knownInstructionLayerKeys'].some(key=>Object.hasOwn(descriptor.arguments,key))
    || descriptor.assistantUserId!==identity.assistantId || descriptor.deviceId!==identity.deviceId
    || ['companyId','taskId','passId'].some(key=>!UUID.test(descriptor[key]??'') || pass && descriptor[key]!==pass[key]))fail('ASSISTANT_MCP_INVALID_RESPONSE');
  const common=await import('./trelio-workspace.mjs');
  let requestOrigin;try{requestOrigin=common.resolveEncryptedDataPlaneOrigin(identity.origin,descriptor.requestOrigin);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
  if(requestOrigin!==descriptor.requestOrigin)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
  const args=structuredClone(descriptor.arguments);
  if(args.targetProjectSlug!==undefined&&(descriptor.nativeTool!=='get_task_create_meta'
    ||!/^e-[0-9a-f-]{36}$/u.test(args.targetProjectSlug)))fail('ASSISTANT_MCP_INVALID_RESPONSE');
  const locators=descriptor.nativeTool==='get_task_instruction_page'?args.tasks:[args];
  if(!Array.isArray(locators) || locators.length!==1 || !object(locators[0]))fail('ASSISTANT_MCP_INVALID_RESPONSE');
  const {companySlug,projectSlug,taskNumber}=locators[0];
  if(![companySlug,projectSlug].every(value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value))
    || !Number.isSafeInteger(Number(taskNumber)) || Number(taskNumber)<=0)fail('ASSISTANT_MCP_INVALID_RESPONSE');
  const suffix=descriptor.nativeTool==='get_task_sections'
    ? `/tasks/${encodeURIComponent(projectSlug)}/${Number(taskNumber)}/sections/read`:'/tasks/read';
  return Object.freeze({...structuredClone(descriptor),arguments:args,companySlug,
    paths:Object.freeze([`/api/agent-workspaces/company-context/${encodeURIComponent(companySlug)}${suffix}`])});
};

/** Native-selected ONE read invocation, not a model-chosen company, source
 * object, payload resolver or reusable permission. The original argument
 * object stays in RAM; only the native descriptor chooses the data origin. */
export const validateAssistantEncryptedCompanyRead = async ({descriptor,identity,pass}) => {
  const intake=pass.kind==='source_intake';
  const expected=intake?'assistantUserId,companyId,companySlug,deviceId,intakePass,nativeTool,requestOrigin,schemaVersion'
    :'assistantUserId,companyId,companySlug,deviceId,nativeTool,passId,requestOrigin,schemaVersion,taskId';
  if(!object(descriptor)||Object.keys(descriptor).sort().join(',')!==expected
    ||descriptor.schemaVersion!==1||!ASSISTANT_COMPANY_CONTEXT_READ_TOOLS.includes(descriptor.nativeTool)
    ||descriptor.assistantUserId!==identity.assistantId||descriptor.deviceId!==identity.deviceId
    ||!UUID.test(descriptor.companyId??'')||descriptor.companyId!==pass.companyId
    ||(intake?pass.intakeKind==='route_existing'||!object(descriptor.intakePass)
      ||Object.keys(descriptor.intakePass).sort().join(',')!=='companyId,intakeId,sourceId'
      ||descriptor.intakePass.companyId!==pass.companyId||descriptor.intakePass.sourceId!==pass.sourceId||descriptor.intakePass.intakeId!==pass.passId
      :['taskId','passId'].some(key=>!UUID.test(descriptor[key]??'')||descriptor[key]!==pass[key]))
    ||!/^[A-Za-z0-9_-]{1,128}$/u.test(descriptor.companySlug??''))fail('ASSISTANT_MCP_INVALID_RESPONSE');
  const common=await import('./trelio-workspace.mjs');
  try{if(common.resolveEncryptedDataPlaneOrigin(identity.origin,descriptor.requestOrigin)!==descriptor.requestOrigin)
    fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
  return Object.freeze(structuredClone(descriptor));
};

/** The native accepted-read result selects only this pass's canonical
 * Workspace and production data-plane origin. It contains no key, payload ID,
 * path, user-authored command or permission to mutate/history-read anything.
 */
export const validateAssistantEncryptedInspection = async ({descriptor,identity,pass}) => {
  if(!object(descriptor) || Object.keys(descriptor).sort().join(',')!=='companyId,companySlug,requestOrigin,schemaVersion,workspaceId'
    || descriptor.schemaVersion!==1 || descriptor.companyId!==pass.companyId || !UUID.test(descriptor.workspaceId??'')
    || !/^[A-Za-z0-9_-]{1,128}$/u.test(descriptor.companySlug??''))fail('ASSISTANT_MCP_INVALID_RESPONSE');
  const common=await import('./trelio-workspace.mjs');
  let selected;try{selected=common.resolveEncryptedDataPlaneOrigin(identity.origin,descriptor.requestOrigin);}catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
  if(selected!==descriptor.requestOrigin)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
  return Object.freeze(structuredClone(descriptor));
};

/** Native-selected ciphertext coordinates only. Filenames, MIME, plaintext
 * hashes and full storage keys remain inside the authenticated container. The
 * ordinary upload and accepted-Workspace reference have DIFFERENT AAD types;
 * neither can be substituted for the other from a model-supplied attachment. */
export const validateAssistantEncryptedAttachment = async (value,origin) => {
  const knowledge=value?.knowledgePageId!==undefined;
  const keys=knowledge?'aad,attachmentId,companyId,companySlug,delivery,knowledgePageId,requestOrigin,revision,schemaVersion,sha256,sizeBytes':'aad,attachmentId,companyId,companySlug,delivery,requestOrigin,revision,schemaVersion,sha256,sizeBytes,taskId';
  const aad=value?.aad;
  if(!object(value)||Object.keys(value).sort().join(',')!==keys||value.schemaVersion!==2||value.delivery!=='assistant-encrypted-local-file'
    ||['companyId',knowledge?'knowledgePageId':'taskId','attachmentId'].some(key=>!UUID.test(value[key]??''))||!/^[A-Za-z0-9_-]{1,128}$/u.test(value.companySlug??'')
    ||!Number.isSafeInteger(value.sizeBytes)||value.sizeBytes<12||value.sizeBytes>25*1024*1024+108
    ||!(/^[a-f0-9]{64}$/u).test(value.sha256??'')||!(/^[a-f0-9]{64}$/u).test(value.revision??'')
    ||!object(aad)||Object.keys(aad).sort().join(',')!=='companyId,entityId,entityRevision,entityType,purpose,schemaVersion,scopeEpoch,scopeId,suite'
    ||!['trelio-e2ee-v1','trelio-e2ee-v2'].includes(aad.suite)||aad.companyId!==value.companyId||!UUID.test(aad.scopeId??'')||!UUID.test(aad.entityId??'')
    ||!Number.isSafeInteger(aad.scopeEpoch)||aad.scopeEpoch<1||aad.entityRevision!==1||aad.schemaVersion!==1||aad.purpose!=='file'
    ||!(knowledge?aad.entityType==='file.company_page_attachments':['file.task_attachments','agent_workspace_browser_file'].includes(aad.entityType)))fail('ASSISTANT_ATTACHMENT_DESCRIPTOR_INVALID');
  const common=await import('./trelio-workspace.mjs');
  try{if(common.resolveEncryptedDataPlaneOrigin(origin,value.requestOrigin)!==value.requestOrigin)throw new Error();}
  catch{fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');}
  return Object.freeze(structuredClone(value));
};

/** One canonical plain descriptor validator for private materialization and
 * source-profile narrowing. It validates presentation/integrity only; native
 * binary transport still repeats source task ACL and exact revision. */
const validateAssistantPlainAttachment=value=>{
  const knowledge=value?.delivery==='assistant-knowledge-local-file';
  const fields=knowledge?['schemaVersion','delivery','knowledgePageId','attachmentId','companyId','companySlug','originalName','mimeType','sizeBytes','sha256','revision']:['schemaVersion','delivery','taskId','attachmentId','originalName','mimeType','sizeBytes','sha256','revision'];
  if(!object(value)||Object.keys(value).length!==fields.length||Object.keys(value).some(key=>!fields.includes(key))
    ||value.schemaVersion!==1||!['assistant-local-file','assistant-knowledge-local-file'].includes(value.delivery)||!(knowledge?UUID.test(value.knowledgePageId??'')&&UUID.test(value.companyId??'')&&/^[A-Za-z0-9_-]{1,120}$/u.test(value.companySlug??''):UUID.test(value.taskId??''))||!UUID.test(value.attachmentId??'')
    ||typeof value.originalName!=='string'||!value.originalName.length||value.originalName.length>255
    ||typeof value.mimeType!=='string'||!value.mimeType.length||value.mimeType.length>255
    ||!Number.isSafeInteger(value.sizeBytes)||value.sizeBytes<0||value.sizeBytes>24*1024*1024
    ||!(/^[a-f0-9]{64}$/u).test(value.sha256??'')||!(/^[a-f0-9]{64}$/u).test(value.revision??''))
    fail('ASSISTANT_ATTACHMENT_DESCRIPTOR_INVALID');
  return Object.freeze(structuredClone(value));
};

/** Only a native published-slot descriptor can choose this private read.
 * It carries no Workspace route/head/path or key, so publication cannot expose
 * sibling files to a registry reader who lacks source Workspace access. */
const validateAssistantRegistryDocument=value=>{
  const fields=['schemaVersion','delivery','companyId','companySlug','registryId','rowId','expectedRowRevision','columnKey','documentIndex','originalName','mimeType','sizeBytes','sha256','revision'];
  if(!object(value)||Object.keys(value).length!==fields.length||Object.keys(value).some(key=>!fields.includes(key))
    ||value.schemaVersion!==1||value.delivery!=='assistant-registry-local-file'||!UUID.test(value.companyId??'')
    ||typeof value.companySlug!=='string'||!(/^[A-Za-z0-9_-]{1,120}$/u).test(value.companySlug)
    ||typeof value.originalName!=='string'||!value.originalName.length||value.originalName.length>255
    ||typeof value.mimeType!=='string'||!value.mimeType.length||value.mimeType.length>255
    ||!Number.isSafeInteger(value.sizeBytes)||value.sizeBytes<0||value.sizeBytes>24*1024*1024
    ||!(/^[a-f0-9]{64}$/u).test(value.sha256??'')||!(/^[a-f0-9]{64}$/u).test(value.revision??''))
    fail('ASSISTANT_REGISTRY_DOCUMENT_DESCRIPTOR_INVALID');
  assistantRegistryDocumentReadSelection(Object.fromEntries(['registryId','rowId','expectedRowRevision','columnKey','documentIndex'].map(key=>[key,value[key]])));
  return Object.freeze(structuredClone(value));
};

const encryptedWorkspaceArgumentBinding = value => {
  if(!object(value) || Object.keys(value).sort().join(',')!==
    'assistantUserId,companyId,deviceId,fencingToken,operation,passId,runId,taskId,workspaceId'
    || !['checkpoint','finish','pause'].includes(value.operation)
    || !Number.isSafeInteger(value.fencingToken) || value.fencingToken<1
    || ['assistantUserId','companyId','deviceId','passId','runId','taskId','workspaceId'].some(key=>!UUID.test(value[key]??'')))
    fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  return Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]]));
};
const assertWorkspaceArgumentContext = (binding,context) => {
  if(context?.runtime?.company?.id!==binding.companyId || context.runtime.viewer?.userId!==binding.assistantUserId
    || context.runtime.state!=='encrypted' || context.runtime.accessState!=='ready'
    || !UUID.test(context.runtime.device?.id??'') || !UUID.test(context.runtime.scope?.id??'')
    || !Number.isSafeInteger(context.runtime.scope.epoch) || context.runtime.scope.epoch<1
    || context.runtime.device.fingerprint!==context.device?.fingerprint
    || context.runtime.envelope?.recipientType!=='agent_device' || context.runtime.envelope.recipientId!==context.runtime.device.id
    || context.runtime.envelope.scopeId!==context.runtime.scope.id || context.runtime.envelope.scopeEpoch!==context.runtime.scope.epoch)
    fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
};

/** Process-only protection for the ordinary typed continuation parameters.
 * The caller must first validate its original local plan and genuine native
 * pass/own Run. This codec neither admits a tool nor enables an HTTP route.
 * Reuse the SAME field payload/signature codec; never send summary/evidence to
 * remote MCP while waiting for an encrypted-capability refusal. No temporary
 * field, second vault, human key or new cryptographic wire format is created.
 */
export const sealAssistantWorkspaceArguments = async ({binding:rawBinding,parameters,companyEncryption}) => {
  const binding=encryptedWorkspaceArgumentBinding(rawBinding);
  assertWorkspaceArgumentContext(binding,companyEncryption);
  if(!object(parameters))fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  let serialized;
  try{serialized=JSON.stringify(parameters);}catch{fail('ASSISTANT_WORKSPACE_PLAN_INVALID');}
  // Keep the existing one-MiB ordinary local action process boundary. The
  // independently bounded remote request still counts encoded ciphertext.
  if(Buffer.byteLength(serialized)>1024*1024)fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  const crypto=await import('./trelio-company-encryption.mjs'),common=await import('./trelio-workspace.mjs');
  // Keep the existing AAD codec unchanged: pass UUID fits the native 64-byte
  // entityType bound, Run UUID is entityId and the current fence is revision.
  // The complete device/task/Workspace tuple is additionally checked inside
  // the encrypted body. No custom AAD extension or crypto suite is introduced.
  const aad={companyId:binding.companyId,scopeId:companyEncryption.runtime.scope.id,
    scopeEpoch:companyEncryption.runtime.scope.epoch,entityType:`assistant.local_${binding.operation}.${binding.passId}`,
    entityId:binding.runId,entityRevision:binding.fencingToken,schemaVersion:1,purpose:'content'};
  const payload={...await crypto.encryptCompanyPayload({payload:{schemaVersion:1,binding,parameters:JSON.parse(serialized)},
    scopePublicEncryptionJwk:companyEncryption.runtime.scope.publicEncryptionJwk,aad}),
    scopeId:aad.scopeId,scopeEpoch:aad.scopeEpoch,entityType:aad.entityType,entityId:aad.entityId,
    entityRevision:aad.entityRevision,writerDeviceId:companyEncryption.runtime.device.id};
  payload.signature=await crypto.signCompanyEncryptionRecord(companyEncryption.device.privateKeys.signingPrivateKey,
    common.buildAgentEncryptedPayloadSignatureRecord(payload));
  return {schemaVersion:1,payload};
};

export const openAssistantWorkspaceArguments = async ({binding:rawBinding,sealed,companyEncryption}) => {
  const binding=encryptedWorkspaceArgumentBinding(rawBinding);
  assertWorkspaceArgumentContext(binding,companyEncryption);
  if(!object(sealed) || Object.keys(sealed).sort().join(',')!=='payload,schemaVersion' || sealed.schemaVersion!==1)
    fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  try{if(Buffer.byteLength(JSON.stringify(sealed))>2*1024*1024)fail('ASSISTANT_WORKSPACE_PLAN_INVALID');}
  catch{fail('ASSISTANT_WORKSPACE_PLAN_INVALID');}
  const payload=sealed.payload,scope=companyEncryption.runtime.scope;
  const fields='aad,ciphertext,ciphertextSha256,entityId,entityRevision,entityType,nonce,schemaVersion,scopeEpoch,scopeId,signature,suite,wrappedDataKey,writerDeviceId';
  if(!object(payload) || Object.keys(payload).filter(key=>key!=='writerIdentityId').sort().join(',')!==fields
    || Object.hasOwn(payload,'writerIdentityId') && payload.writerIdentityId!==null
    || payload.writerDeviceId!==companyEncryption.runtime.device.id
    || payload.scopeId!==scope.id || payload.scopeEpoch!==scope.epoch
    || payload.entityType!==`assistant.local_${binding.operation}.${binding.passId}` || payload.entityId!==binding.runId
    || payload.entityRevision!==binding.fencingToken || payload.aad?.companyId!==binding.companyId
    || payload.aad?.scopeId!==scope.id || payload.aad?.scopeEpoch!==scope.epoch
    || payload.aad?.entityType!==payload.entityType || payload.aad?.entityId!==binding.runId
    || payload.aad?.entityRevision!==binding.fencingToken || payload.aad?.schemaVersion!==1 || payload.aad?.purpose!=='content'
    || Object.keys(payload.aad).sort().join(',')!=='companyId,entityId,entityRevision,entityType,purpose,schemaVersion,scopeEpoch,scopeId,suite')
    fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  const crypto=await import('./trelio-company-encryption.mjs'),common=await import('./trelio-workspace.mjs');
  let opened;
  try{
    if(!await crypto.verifyCompanyEncryptionRecord(companyEncryption.device.publicSigningJwk,
      common.buildAgentEncryptedPayloadSignatureRecord(payload),payload.signature))fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
    opened=await crypto.decryptCompanyPayload({encryptedPayload:payload,
      scopePrivateKey:companyEncryption.scopePrivateEncryptionKey.privateKey,
      scopePrivateJwk:companyEncryption.scopePrivateEncryptionKey.privateJwk});
  }catch{fail('ASSISTANT_WORKSPACE_PLAN_INVALID');}
  if(!object(opened) || Object.keys(opened).sort().join(',')!=='binding,parameters,schemaVersion'
    || opened.schemaVersion!==1 || JSON.stringify(opened.binding)!==JSON.stringify(binding)
    || !object(opened.parameters) || Buffer.byteLength(JSON.stringify(opened.parameters))>1024*1024)
    fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  return opened.parameters;
};

// Field authority is the SAME bounded native envelope for exact task and
// accepted-Workspace reads. A bundle never becomes a generic payload cache:
// only the selected snapshot's references can be opened by the common codec.
// Each refusal carries a fixed validation stage, never IDs, payload counts,
// field values, paths or native exceptions. This distinguishes a malformed
// native snapshot from missing reference coverage without weakening validation
// or allowing another HTTP attempt.
const readAssistantEncryptedSnapshotResponse=async(response,common)=>{
  // Apply the existing native snapshot bound while reading, BEFORE JSON
  // allocation. The same decoder serves task and accepted-Workspace snapshots;
  // a declared length is never trusted instead of the actual streamed bytes.
  const bytes=await common.readBoundedResponseBuffer(response,32*1024*1024,'Assistant encrypted snapshot');
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{fail('ASSISTANT_ENCRYPTED_SNAPSHOT_JSON_INVALID');}finally{bytes.fill(0);}
};
export const readAssistantEncryptedSnapshotBundle=(bundle,companyEncryption,companyId)=>{
  if(!object(bundle) || bundle.schemaVersion!==1 || !object(bundle.context) || !Array.isArray(bundle.encryptedPayloads)
    || bundle.encryptedPayloads.length>4096 || Buffer.byteLength(JSON.stringify(bundle))>32*1024*1024)fail('ASSISTANT_ENCRYPTED_SNAPSHOT_FORMAT_INVALID');
  const payloads=new Map();
  for(const payload of bundle.encryptedPayloads){
    if(!object(payload) || !UUID.test(payload.entityId??'') || payloads.has(payload.entityId)
      || payload.aad?.companyId!==companyId || payload.scopeId!==companyEncryption.runtime.scope.id
      || payload.scopeEpoch!==companyEncryption.runtime.scope.epoch
      || payload.aad?.scopeId!==payload.scopeId || payload.aad?.scopeEpoch!==payload.scopeEpoch
      || payload.aad?.entityId!==payload.entityId || payload.aad?.entityType!==payload.entityType
      || payload.aad?.entityRevision!==payload.entityRevision)fail('ASSISTANT_ENCRYPTED_SNAPSHOT_PAYLOAD_INVALID');
    payloads.set(payload.entityId,payload);
  }
  return {context:bundle.context,payloads};
};

/** Reuse the native exact-task projection and SAME crypto engine. Bundled
 * ciphertext is process-only; it is neither a new mirror/cache nor permission
 * to resolve arbitrary payload IDs. Only the native snapshot's requested
 * batches may be opened, with common signature/AAD/field validation intact. */
export const materializeAssistantEncryptedTask = async ({origin,descriptor,signal,common,context,assertCurrent}) => {
  if(typeof assertCurrent!=='function')fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  await assertCurrent(signal);
  common??=await import('./trelio-workspace.mjs');
  context??=await import('./trelio-local-context.mjs');
  const token=await common.requireToken(origin);
  const companyEncryption=await common.ensureCompanyEncryptionContext({origin,token,
    company:{id:descriptor.companyId,slug:descriptor.companySlug},
    collectEncryptionKey:async()=>fail('ASSISTANT_WORKSPACE_PROFILE_DENIED')});
  if(!companyEncryption || companyEncryption.runtime.viewer?.userId!==descriptor.assistantUserId
    || companyEncryption.runtime.company.id!==descriptor.companyId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  let payloads=null;
  const requestJson=async(pathname,body)=>{
    if(!descriptor.paths.includes(pathname))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
    const response=await common.request(descriptor.requestOrigin,token,pathname,{method:'POST',signal,
      headers:{'content-type':'application/json'},body:JSON.stringify({...body,recipientDeviceId:companyEncryption.runtime.device.id})});
    const bundle=await readAssistantEncryptedSnapshotResponse(response,common);
    const opened=readAssistantEncryptedSnapshotBundle(bundle,companyEncryption,descriptor.companyId);
    payloads=opened.payloads;return opened.context;
  };
  const hydrate=value=>common.hydrateAgentCompanyEncryptedJson({value,origin,token,companyEncryption,signal,
    resolvePayloads:async ids=>{
      if(!payloads || ids.some(id=>!payloads.has(id)))fail('ASSISTANT_MCP_INVALID_RESPONSE');
      return {payloads:ids.map(id=>payloads.get(id))};
    }});
  const args=descriptor.arguments;
  const result=descriptor.nativeTool==='get_task_sections'
    ? await context.getTaskSectionsFromProvider({origin,token,companyEncryption,mirror:{company:{slug:descriptor.companySlug}},
      rawInput:args,signal,fresh:true,requestJson,hydrate})
    : await context.readFreshExactTaskContext({origin,companySlug:descriptor.companySlug,nativeTool:descriptor.nativeTool,
      input:args,provider:{requestOrigin:descriptor.requestOrigin,token,companyEncryption},signal,requestJson,hydrate,
      ...(descriptor.contextRead?{contextRead:descriptor.contextRead}:{})});
  signal?.throwIfAborted();
  await assertCurrent(signal);
  const {compactLocalNativeMcpResult}=await import('./trelio-mcp-results.mjs');
  const {buildLocalTaskReadToolResult}=await import('./trelio-task-read-budget.mjs');
  return compactLocalNativeMcpResult(descriptor.nativeTool,!['get_task','get_task_instruction_page'].includes(descriptor.nativeTool)
    ? {structuredContent:result,content:[{type:'text',text:'Read the selected native context from structuredContent.'}]}
    : buildLocalTaskReadToolResult(result),args);
};

/** The managed company source reader is a composition of the SAME human local
 * mirror/exact continuations, native selected-ciphertext resolver and original
 * file downloader. Source rules are returned as context; the protected active
 * task/pass is neither rebound nor replaced by a found task's instructions. */
export const materializeAssistantEncryptedCompanyContext = async ({origin,descriptor,name,arguments:raw,signal,
  common,context,files,assertCurrent,onSearchSnapshot}) => {
  if(typeof assertCurrent!=='function'||descriptor?.nativeTool!==name||!object(raw)
    ||!ASSISTANT_COMPANY_CONTEXT_READ_TOOLS.includes(name))fail('ASSISTANT_MCP_INVALID_RESPONSE');
  common??=await import('./trelio-workspace.mjs');
  context??=await import('./trelio-local-context.mjs');
  const slug=descriptor.companySlug;
  const input=Object.fromEntries(Object.entries(raw).filter(([key])=>!['taskPass','intakePass','runtimeSessionProof'].includes(key)));
  if(input.companySlug!==undefined&&input.companySlug!==slug
    ||input.companySlugs!==undefined&&(!Array.isArray(input.companySlugs)||input.companySlugs.length!==1||input.companySlugs[0]!==slug)
    ||input.tasks!==undefined&&(!Array.isArray(input.tasks)||input.tasks.some(task=>task?.companySlug!==slug)))
    fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  if(Object.hasOwn(input,'localContextRead'))fail('ASSISTANT_MCP_INPUT_INVALID');
  await assertCurrent(signal);
  let payload,originalFileReceipt=null;
  files??=await import('./trelio-workspace-files.mjs');
  const selectedFile=name==='fetch'?files.workspaceFileLocatorFromResultId(input.id):null;
  if(name==='get_agent_workspace_file'||selectedFile){
    // Original paths remain local. The SAME downloader first obtains the
    // source's fresh accepted snapshot, then matches this path against its
    // authenticated encrypted manifest before requesting one opaque file ID.
    // A search's pinned workspace-file ref is just another exact-file locator.
    // Do not send it through whole-company mirror preparation: that unrelated
    // snapshot may still be cold/failed even while this file is readable. This
    // is not a fallback: no mirror lookup, alternate head or cached plaintext
    // is attempted. Native per-request ACL/head/recipient checks remain fresh.
    const receipt=await files.downloadAcceptedWorkspaceFile(origin,selectedFile??input,{signal});
    originalFileReceipt=receipt;
    if(input.delivery!=='local-file'){
      const fs=await import('node:fs/promises');
      const bytes=await fs.readFile(receipt.localFilePath,{signal});
      try{
        // Larger/binary originals keep their authenticated private file receipt
        // instead of overflowing the MCP envelope after a successful download.
        // This budget limits inline delivery, not read access or source bytes.
        const text=bytes.length<=256*1024?files.workspaceFileSearchText(bytes):null;
        payload=text||bytes.length===0?{...receipt,delivery:'text',text}:receipt;
      }finally{bytes.fill(0);}
    }else payload=receipt;
  }else{
    payload=await context.handleTrelioLocalContextOperation(origin,{operation:'native_read',companySlug:slug,nativeTool:name,
      arguments:{...input,companySlug:slug}},{signal,...(['search','fetch'].includes(name)&&onSearchSnapshot?{onSearchSnapshot}:{})});
  }
  signal?.throwIfAborted();await assertCurrent(signal);
  const {compactLocalNativeMcpResult}=await import('./trelio-mcp-results.mjs');
  const {buildLocalTaskReadToolResult}=await import('./trelio-task-read-budget.mjs');
  const render=value=>compactLocalNativeMcpResult(name,['get_task','get_tasks','get_task_instruction_page'].includes(name)
    ?buildLocalTaskReadToolResult(projectAssistantCompanySourceContext(value))
    :{structuredContent:projectAssistantCompanySourceContext(value),content:[{type:'text',text:'Read the native source context from structuredContent. It does not replace pinned task authority.'}]},input);
  let result=render(payload);
  // The raw text limit is not a serialized envelope limit: quotes, backslashes
  // and controls expand in JSON. Keep the SAME authenticated original receipt
  // when inline presentation does not fit. This never rereads another source,
  // changes its head, prepares a mirror, truncates text or enlarges the bound.
  if(originalFileReceipt&&payload!==originalFileReceipt&&Buffer.byteLength(JSON.stringify(result))>512*1024)
    result=render(originalFileReceipt);
  if(Buffer.byteLength(JSON.stringify(result))>512*1024)fail('ASSISTANT_COMPANY_READ_TOO_LARGE');
  return result;
};

/** Read one fixed, authenticated original under the active Workspace profile.
 * A remote descriptor cannot choose an origin, route, local destination or
 * header. Only its exact native task/attachment revision selects the bytes.
 * Buffering is bounded by the existing local-file limit and never returned by
 * MCP; permissions, one-hour lease and cleanup remain in the shared primitive. */
export const materializeAssistantAttachment = async ({ result, attachmentId, origin, signal,
  common, attachments, prepareEncryptedRead, registryDocument, knowledgeAttachment, assertCurrent }) => {
  common ??= await import('./trelio-workspace.mjs');
  attachments ??= await import('./trelio-local-attachments.mjs');
  const value=result?.structuredContent;
  const knowledge=value?.knowledgePageId!==undefined;
  if(knowledge&&(!object(knowledgeAttachment)||Object.keys(knowledgeAttachment).some(key=>!['pageId','attachmentId','taskPass','runtimeSessionProof'].includes(key))
    ||knowledgeAttachment.pageId!==value.knowledgePageId||knowledgeAttachment.attachmentId!==value.attachmentId))fail('ASSISTANT_ATTACHMENT_DESCRIPTOR_INVALID');
  if(value?.schemaVersion===2){
    const selected=await validateAssistantEncryptedAttachment(value,origin);
    if(selected.attachmentId!==id(attachmentId)||typeof prepareEncryptedRead!=='function')fail('ASSISTANT_ATTACHMENT_DESCRIPTOR_INVALID');
    let response,bytes;
    try{
      signal?.throwIfAborted();
      if(common.currentWorkspaceExecutionProfile()?.kind!=='digital_assistant')fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      const encryption=await prepareEncryptedRead(selected),token=await common.requireToken(origin);
      const pathname=knowledge?`/api/agent-workspaces/company-context/${selected.companySlug}/knowledge-pages/${selected.knowledgePageId}/attachments/${selected.attachmentId}?revision=${selected.revision}`:`/api/agent-workspaces/scopes/task/${selected.taskId}/attachments/${selected.attachmentId}?revision=${selected.revision}`;
      response=await common.request(selected.requestOrigin,token,pathname,{signal,maximumErrorResponseBytes:16*1024});
      if(response.status!==200||response.redirected===true||response.headers.has('content-range')
        ||response.headers.get('content-length')!==String(selected.sizeBytes)||response.headers.get('x-trelio-attachment-sha256')!==selected.sha256
        ||response.headers.get('x-trelio-attachment-revision')!==selected.revision
        ||response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/octet-stream'
        ||!['','identity'].includes(response.headers.get('content-encoding')??''))fail('ASSISTANT_ATTACHMENT_SOURCE_CHANGED');
      bytes=await common.readBoundedResponseBuffer(response,25*1024*1024+108,'Encrypted attachment');
      if(bytes.length!==selected.sizeBytes||createHash('sha256').update(bytes).digest('hex')!==selected.sha256)fail('ASSISTANT_ATTACHMENT_SOURCE_CHANGED');
      const context=await import('./trelio-local-context.mjs');
      // Reuse the SAME TRELIOE1 parser/HPKE codec and private-file publication.
      // The exact full header AAD is checked BEFORE any decryption; the live
      // pass/current recipient is read again after opening and before writing.
      return await context.openLocalActionAttachmentResult({origin,token,companyEncryption:encryption,signal,
        result:{structuredContent:{...(knowledge?{pageId:selected.knowledgePageId}:{taskId:selected.taskId}),attachmentId:selected.attachmentId,revision:selected.revision},content:[]},
        readCiphertext:async()=>bytes,expectedCiphertextSha256:selected.sha256,
        validateHeader:header=>{if(Object.keys(header.aad??{}).sort().join(',')!==Object.keys(selected.aad).sort().join(',')
          ||Object.keys(selected.aad).some(key=>header.aad[key]!==selected.aad[key]))fail('ASSISTANT_ATTACHMENT_SOURCE_CHANGED');},
        assertCurrent:()=>prepareEncryptedRead(selected),materialize:attachments.materializeLocalAttachment});
    }catch(error){
      if(error instanceof AssistantTransportError)throw error;
      fail('ASSISTANT_ATTACHMENT_DOWNLOAD_UNAVAILABLE');
    }finally{bytes?.fill(0);if(response?.body&&!response.body.locked)await response.body.cancel().catch(()=>undefined);}
  }
  const registry=value?.delivery==='assistant-registry-local-file';
  if(registry){
    validateAssistantRegistryDocument(value);
    const {taskPass:_pass,runtimeSessionProof:_proof,...selection}=registryDocument??{};
    assistantRegistryDocumentReadSelection(selection);
    if(Object.keys(selection).some(key=>selection[key]!==value[key]))fail('ASSISTANT_REGISTRY_DOCUMENT_DESCRIPTOR_INVALID');
  }else validateAssistantPlainAttachment(value);
  if(!registry&&value.attachmentId.toLowerCase()!==id(attachmentId))fail('ASSISTANT_ATTACHMENT_DESCRIPTOR_INVALID');
  let response,bytes;
  try {
    signal?.throwIfAborted();
    if(common.currentWorkspaceExecutionProfile()?.kind!=='digital_assistant')fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
    const token=await common.requireToken(origin);
    const pathname=registry?`/api/agent-workspaces/company-context/${value.companySlug}/registry-documents/${value.registryId}/${value.rowId}/${value.columnKey}/${value.documentIndex}?rowRevision=${value.expectedRowRevision}&revision=${value.revision}`
      :knowledge?`/api/agent-workspaces/company-context/${value.companySlug}/knowledge-pages/${value.knowledgePageId}/attachments/${value.attachmentId}?revision=${value.revision}`:`/api/agent-workspaces/scopes/task/${value.taskId}/attachments/${value.attachmentId}?revision=${value.revision}`;
    response=await common.request(origin,token,pathname,{signal,maximumErrorResponseBytes:16*1024});
    // Refuse redirects/encoding, unexpected bytes or a changed snapshot before
    // allocating or creating a local file. The shared profile rejects redirects
    // before credentials leave the admitted endpoint; no public URL fallback.
    if(response.status!==200||response.redirected===true||response.headers.has('content-range')
      ||response.headers.get('content-length')!==String(value.sizeBytes)
      ||response.headers.get('x-trelio-attachment-sha256')!==value.sha256
      ||response.headers.get('x-trelio-attachment-revision')!==value.revision
      ||response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/octet-stream'
      ||!['', 'identity'].includes(response.headers.get('content-encoding')??'')) fail('ASSISTANT_ATTACHMENT_SOURCE_CHANGED');
    bytes=await common.readBoundedResponseBuffer(response,attachments.LOCAL_ATTACHMENT_MAX_BYTES,'Attachment');
    signal?.throwIfAborted();
    if(bytes.length!==value.sizeBytes||createHash('sha256').update(bytes).digest('hex')!==value.sha256) fail('ASSISTANT_ATTACHMENT_SOURCE_CHANGED');
    await assertCurrent?.();
    signal?.throwIfAborted();
    const file=await attachments.materializeLocalAttachment({bytes,originalName:value.originalName,signal});
    // Explicit projection discards server TextContent; it cannot smuggle bytes,
    // credentials, App links or arbitrary instructions through a second copy.
    return attachments.buildLocalAttachmentFileResult({result:{structuredContent:value,content:[]},opened:value,file});
  } catch(error) {
    if(error instanceof AssistantTransportError)throw error;
    if(error?.code==='ASSISTANT_ATTACHMENT_SOURCE_CHANGED')fail(error.code);
    fail('ASSISTANT_ATTACHMENT_DOWNLOAD_UNAVAILABLE');
  } finally {
    bytes?.fill(0);
    if(response?.body&&!response.body.locked)await response.body.cancel().catch(()=>undefined);
  }
};

// Local-only mirror reader modes are outside the generated native policy.
const assistantNarrowManifestModes = new Map([
    ['search_tasks', ['tasks', 'tasks_fence']],
    ['list_projects', ['projects']],
    ['list_my_tasks', ['task_inventory']],
    ['list_project_tasks', ['task_inventory']],
]);
// Header inventories and exact document reads are host mechanics, not new
// model tools. Their vocabulary is closed independently of the route grammar.
const assistantDomainReadTypes = new Map([
  ['get_contact','contact'],['get_registry','registry'],['get_knowledge_base_page','knowledge_page'],
  ['get_regular_work','regular_work'],['get_meeting','meeting'],
]);
const assistantDomainManifestModes = new Map([
  ['list_contacts',['contacts']],['get_contact',['contacts']],
  ['list_registries',['registries']],['get_registry',['registries']],
  ['list_knowledge_base_pages',['knowledge_pages']],['get_knowledge_base_page',['knowledge_pages']],
  ['list_regular_work',['regular_work']],['get_regular_work',['regular_work']],
  ['list_workspaces',['workspaces']],['search_meetings',['meetings']],['get_meeting',['meetings']],
  ['fetch',['contacts','registries','knowledge_pages','regular_work','meetings']],
]);
// BEGIN GENERATED ASSISTANT WORKSPACE POLICY
// Generated portable assistant Workspace route/proof policy. Do not edit by hand.
/** Portable closed route/proof policy. Backend and host generate one copy of
 * this pure algorithm; it contains no credential, DB or network capability. */
export class AssistantWorkspacePolicyError extends Error {
    code = "ASSISTANT_WORKSPACE_SCOPE_DENIED";
    constructor() { super("Assistant Workspace route is unavailable."); }
}
export const ASSISTANT_WORKSPACE_PREFIX = "/api/digital-assistants/runtime/workspace";
export const ASSISTANT_WORKSPACE_PROOF_TOOL = "assistant_workspace_data_plane";
export const ASSISTANT_WORKSPACE_RECIPIENT_HEADER = "x-trelio-assistant-encryption-device";
const assistantWorkspacePolicyDenied = () => new AssistantWorkspacePolicyError();
/** Names only: both profiles still validate canonical native schemas and ACL.
 * v2 owner consent enables this read capability; these names never authorize
 * a mutation, another company or a source task as the writable pass target. */
export function assistantCompanyContextReadTools() { return ["search", "search_tasks", "fetch", "search_agent_workspace_files", "list_projects", "get_project_meta", "list_my_tasks", "list_project_tasks", "get_task", "get_tasks", "get_task_sections", "get_task_instruction_page", "get_task_activity", "list_task_connections", "list_workspaces", "get_workspace", "get_agent_workspace", "get_agent_workspace_by_scope", "get_agent_workspace_file", "list_agent_workspace_revisions", "list_registries", "get_registry", "list_contacts", "get_contact", "list_regular_work", "get_regular_work", "list_knowledge_base_pages", "get_knowledge_base_page", "get_company_custom_menu", "search_meetings", "get_meeting", "get_meeting_source", "get_agent_instructions", "list_agent_skills"]; }
/** Exact native continuations which the common lexical mirror deliberately
 * does not approximate (history/activity/settings/source text). This is a
 * closed read subset of the canonical MCP callbacks, never a generic action. */
export function assistantCompanyContextExactReadTools() {
    return ["get_project_meta", "get_agent_instructions", "list_agent_skills",
        "get_task_activity", "list_task_connections", "get_meeting_source"];
}
/** Host pre-send vocabulary for a native published-file slot, not an ACL or
 * a replacement for the canonical registry service/schema. No query/path/name
 * can be carried in these coordinates, including in encrypted refusal cases. */
export const assistantRegistryDocumentReadSelection = (input) => {
    const uuid = (value) => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
    if (!input || Object.getPrototypeOf(input) !== Object.prototype
        || Object.keys(input).sort().join(",") !== "columnKey,documentIndex,expectedRowRevision,registryId,rowId"
        || !uuid(input.registryId) || !uuid(input.rowId)
        || typeof input.columnKey !== "string" || !/^[a-z][a-z0-9_]{0,63}$/u.test(input.columnKey)
        || !Number.isSafeInteger(input.expectedRowRevision) || Number(input.expectedRowRevision) < 1
        || !Number.isSafeInteger(input.documentIndex) || Number(input.documentIndex) < 0 || Number(input.documentIndex) > 19)
        throw assistantWorkspacePolicyDenied();
    return { ...input };
};
export const assistantWorkspaceRevisionCursorIsStructural = (value, workspaceId) => {
    if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,2048}$/u.test(value))
        return false;
    const uuid = (id) => typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(id);
    try {
        const cursor = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
        return cursor && Object.keys(cursor).sort().join(",") === "acceptedAt,acceptedHead,operationId,version,workspaceId"
            && cursor.version === 1 && uuid(cursor.workspaceId) && (!workspaceId || cursor.workspaceId === workspaceId) && uuid(cursor.operationId)
            && typeof cursor.acceptedHead === "string" && /^[a-f0-9]{40,64}$/u.test(cursor.acceptedHead)
            && typeof cursor.acceptedAt === "string" && /^[0-9TZ :.+-]{1,64}$/u.test(cursor.acceptedAt)
            && Number.isFinite(Date.parse(cursor.acceptedAt));
    }
    catch {
        return false;
    }
};
/** A found task is read-only source context, never a new execution target.
 * Keep its complete content/rules/ACL projection, but remove the two optional
 * human-client instructions that could rename this task chat or route a human
 * proposal call. JSON serialization preserves native Date/scalar semantics;
 * text leaves are data and are deliberately never searched or rewritten. */
export function projectAssistantCompanySourceContext(value) {
    return JSON.parse(JSON.stringify(value, (key, field) => key === "proposalProvider" || key === "codexThreadTitleReminder" ? undefined : field));
}
/** Pre-send privacy vocabulary, not a second domain schema or ACL authority.
 * SAME native Zod/defaults/refinements validate the selected callback later.
 * Only opaque coordinates/scalars may cross this encrypted exact-read cell;
 * historical project aliases are resolved by the common local mirror first. */
export const assistantCompanyContextExactReadArguments = (name, input, companySlug) => {
    if (!assistantCompanyContextExactReadTools().includes(name)
        || !input || Object.getPrototypeOf(input) !== Object.prototype)
        throw assistantWorkspacePolicyDenied();
    const uuid = (value) => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
    for (const [key, value] of Object.entries(input)) {
        const valid = key === "companySlug" ? value === companySlug
            : key === "projectSlug" ? typeof value === "string" && value.startsWith("e-") && uuid(value.slice(2))
                : ["taskId", "workspaceId", "meetingId", "sourceId"].includes(key) ? uuid(value)
                    : ["includeHistory", "forEditing"].includes(key) ? typeof value === "boolean"
                        : ["taskNumber", "offset", "limit"].includes(key) ? Number.isSafeInteger(value) && Number(value) >= (key === "offset" ? 0 : 1)
                            : key === "head" ? typeof value === "string" && /^[a-f0-9]{40,64}$/u.test(value)
                                : key === "cursor" ? assistantWorkspaceRevisionCursorIsStructural(value) : false;
        if (!valid)
            throw assistantWorkspacePolicyDenied();
    }
    return { ...input };
};
// Mount the existing native handlers, but admit only this reviewed data plane.
// New routes added to the human plugin do not silently become assistant tools,
// especially restore/cancel, secrets, company context, grants and proposals.
const assistantWorkspaceReadPaths = new Set([
    "/bridge-compatibility", "/bridge-routing",
    "/scopes/:scopeType/:scopeId/attachments/:attachmentId",
    "/scopes/:scopeType/:scopeId", "/workspaces/:workspaceId", "/workspaces/:workspaceId/runs/:runId",
    "/workspaces/:workspaceId/read-snapshot", "/workspaces/:workspaceId/bundle", "/workspaces/:workspaceId/file",
    "/workspaces/:workspaceId/encrypted-bundle",
    "/runs/:runId/encrypted-bundle", "/runs/:runId/context/:dependencyKind/encrypted-bundle",
    "/runs/:runId/context/related/:relatedWorkspaceId/encrypted-bundle",
    "/runs/:runId/encrypted-storage", "/runs/:runId/encrypted-storage/uploads/:uploadId",
    "/runs/:runId/encrypted-storage/publication",
    "/runs/:runId/bundle", "/runs/:runId/file", "/runs/:runId/objects/:sha256", "/runs/:runId/codex-conversation",
    "/runs/:runId/context/:dependencyKind/bundle", "/runs/:runId/context-objects/:dependencyWorkspaceId",
    "/runs/:runId/context/related/:relatedWorkspaceId/bundle",
]);
const assistantCompanyContextReadPaths = new Set([
    "/company-context/:companySlug/manifest",
    "/company-context/:companySlug/tasks/:projectSlug/:taskNumber",
    "/company-context/:companySlug/documents/:documentType/:documentId",
    "/company-context/:companySlug/menu",
    "/company-context/:companySlug/knowledge-pages/:pageId/attachments/:attachmentId",
    "/company-context/:companySlug/registry-documents/:registryId/:rowId/:columnKey/:documentIndex",
    "/files/:fileId/encrypted-content",
    "/workspaces/:workspaceId/revisions",
]);
const assistantCompanyContextExactReadPath = "/company-context/:companySlug/reads/:nativeTool";
export const assistantWorkspaceCompanyContextReadRoute = (method, route) => {
    if (!route.startsWith(ASSISTANT_WORKSPACE_PREFIX + "/"))
        return false;
    const path = route.slice(ASSISTANT_WORKSPACE_PREFIX.length);
    return (method === "GET" || method === "HEAD") && (assistantCompanyContextReadPaths.has(path)
        || ["/bridge-compatibility", "/bridge-routing", "/scopes/:scopeType/:scopeId", "/workspaces/:workspaceId", "/workspaces/:workspaceId/read-snapshot",
            "/workspaces/:workspaceId/bundle", "/workspaces/:workspaceId/file", "/workspaces/:workspaceId/encrypted-bundle",
            "/scopes/:scopeType/:scopeId/attachments/:attachmentId"].includes(path))
        || method === "POST" && (path === assistantCompanyContextExactReadPath || assistantWorkspaceEncryptedTaskReadRoute(route));
};
export const assistantWorkspaceRequiresCompanyContextProfile = (route) => route.startsWith(ASSISTANT_WORKSPACE_PREFIX + "/")
    && (assistantCompanyContextReadPaths.has(route.slice(ASSISTANT_WORKSPACE_PREFIX.length))
        || route.slice(ASSISTANT_WORKSPACE_PREFIX.length) === assistantCompanyContextExactReadPath);
const assistantWorkspaceWritePaths = new Map([
    ["POST /scopes/:scopeType/:scopeId", "ensure"], ["POST /workspaces/:workspaceId/runs", "start"],
    ["POST /runs/:runId/heartbeat", "heartbeat"], ["POST /runs/:runId/claim", "claim"],
    ["POST /runs/:runId/checkpoints", "checkpoint"], ["POST /runs/:runId/draft", "draft"],
    ["POST /runs/:runId/candidate", "candidate"], ["POST /runs/:runId/objects/register", "register_object"],
    ["PUT /runs/:runId/objects/:sha256/content", "upload_object"], ["PUT /runs/:runId/codex-conversation", "sync_title"],
    ["POST /encryption/payloads", "encrypted_payload"],
    ["POST /runs/:runId/encrypted-storage/uploads", "encrypted_upload"],
    ["PUT /runs/:runId/encrypted-storage/uploads/:uploadId/parts/:partIndex", "encrypted_part"],
    ["POST /runs/:runId/encrypted-storage/uploads/:uploadId/complete", "encrypted_complete"],
    ["POST /runs/:runId/encrypted-storage/projection", "encrypted_projection"],
    ["POST /runs/:runId/encrypted-storage/draft", "encrypted_draft"],
    ["POST /runs/:runId/encrypted-storage/candidate", "encrypted_candidate"],
    ["POST /runs/:runId/encrypted-derived-artifacts", "encrypted_derived"],
    ["POST /runs/:runId/encrypted-candidate-from-draft", "encrypted_candidate"],
]);
// POST-shaped reads keep the native exact-task parsers/MVCC snapshot. They
// expose no mirror, generic payload resolver, key grant or write route. Only
// these two paths may enter the separately implemented encrypted task reader.
const assistantWorkspaceEncryptedTaskReadPaths = new Set([
    "/company-context/:companySlug/tasks/read",
    "/company-context/:companySlug/tasks/:projectSlug/:taskNumber/sections/read",
]);
export const assistantWorkspaceEncryptedTaskReadRoute = (route) => route.startsWith(ASSISTANT_WORKSPACE_PREFIX + "/")
    && assistantWorkspaceEncryptedTaskReadPaths.has(route.slice(ASSISTANT_WORKSPACE_PREFIX.length));
/** Accepted inspection is a separate READ-ONLY cell of the common data plane.
 * These four native routes are sufficient for routing, immutable authority and
 * its pinned full/delta ciphertext bundle. Ordinary overview/file/history,
 * writable Runs and arbitrary payload resolution do not inherit encrypted
 * admission. Classification is not authorization: native pass/task/Workspace,
 * current recipient envelope and point-of-send checks still apply separately.
 */
export const assistantWorkspaceEncryptedInspectionReadRoute = (method, route) => (method === "GET" || method === "HEAD") && [
    "/bridge-compatibility", "/bridge-routing", "/workspaces/:workspaceId/read-snapshot",
    "/workspaces/:workspaceId/encrypted-bundle",
].some(path => route === ASSISTANT_WORKSPACE_PREFIX + path);
/** The common incremental writer reads exactly its native-selected accepted
 * base manifest. A Run header selects this narrower cell; the server still
 * resolves the manifest/current base/own Run and recipient before any stream.
 * The same URL without that header retains the independent company-read ACL. */
export const assistantWorkspaceEncryptedBaseManifestRoute = (method, route) => (method === "GET" || method === "HEAD")
    && route === ASSISTANT_WORKSPACE_PREFIX + "/files/:fileId/encrypted-content";
/** Reviewed Run lifecycle of the SAME engine. This classification does not
 * grant a key, allow server Git/plaintext, admit general fields/proposals or
 * replace current own-Run/recipient/lease/CAS/native writer authorization. */
export const assistantWorkspaceEncryptedLifecycleRoute = (method, route) => {
    if (assistantWorkspaceEncryptedInspectionReadRoute(method, route)
        || assistantWorkspaceEncryptedBaseManifestRoute(method, route))
        return true;
    const suffix = route.startsWith(ASSISTANT_WORKSPACE_PREFIX + "/")
        ? route.slice(ASSISTANT_WORKSPACE_PREFIX.length) : "";
    return (method === "GET" || method === "HEAD") && (suffix === "/workspaces/:workspaceId"
        || suffix === "/workspaces/:workspaceId/runs/:runId" || suffix === "/runs/:runId/codex-conversation"
        || suffix === "/runs/:runId/encrypted-bundle" || suffix === "/runs/:runId/context/:dependencyKind/encrypted-bundle"
        || suffix === "/runs/:runId/context/related/:relatedWorkspaceId/encrypted-bundle"
        || suffix.startsWith("/runs/:runId/encrypted-storage"))
        || assistantWorkspaceWritePaths.has(`${method} ${suffix}`) && (suffix === "/encryption/payloads"
            || ["/runs/:runId/claim", "/runs/:runId/heartbeat", "/runs/:runId/checkpoints", "/runs/:runId/codex-conversation"].includes(suffix)
            || suffix.startsWith("/runs/:runId/encrypted-"));
};
export const assistantWorkspaceOperation = (method, route) => {
    if (!route.startsWith(ASSISTANT_WORKSPACE_PREFIX + "/"))
        throw assistantWorkspacePolicyDenied();
    const nativePath = route.slice(ASSISTANT_WORKSPACE_PREFIX.length);
    if ((method === "GET" || method === "HEAD") && (assistantWorkspaceReadPaths.has(nativePath) || assistantCompanyContextReadPaths.has(nativePath)))
        return "read";
    if (method === "POST" && assistantWorkspaceEncryptedTaskReadPaths.has(nativePath))
        return "read";
    if (method === "POST" && nativePath === assistantCompanyContextExactReadPath)
        return "read";
    if (assistantWorkspaceWritePaths.has(`${method} ${nativePath}`))
        return "write";
    throw assistantWorkspacePolicyDenied();
};
/** Bind a read proof to reads and each mutation proof to its own reviewed
 * native operation. The nonce store contains only a platform code, never a
 * filename, URL/query/body digest or company content. */
export const assistantWorkspaceProofTool = (method, route) => {
    const operation = assistantWorkspaceOperation(method, route);
    return `${ASSISTANT_WORKSPACE_PROOF_TOOL}_${operation === "read" ? "read" : assistantWorkspaceWritePaths.get(`${method} ${route.slice(ASSISTANT_WORKSPACE_PREFIX.length)}`)}`;
};
/** Resolve concrete host URLs from the same reviewed templates. Path values
 * remain locators; the backend still resolves canonical task/Run ACL. Encoded
 * separators, traversal and unknown routes cannot become a signed request. */
export const assistantWorkspaceConcreteRequest = (method, pathname) => {
    const templates = method === "GET" || method === "HEAD"
        ? [...assistantWorkspaceReadPaths, ...assistantCompanyContextReadPaths] : [
        ...(method === "POST" ? [...assistantWorkspaceEncryptedTaskReadPaths, assistantCompanyContextExactReadPath] : []),
        ...[...assistantWorkspaceWritePaths.keys()].filter(key => key.startsWith(method + " ")).map(key => key.slice(method.length + 1)),
    ];
    for (const template of templates) {
        const pattern = ASSISTANT_WORKSPACE_PREFIX + template;
        const matcher = new RegExp("^" + pattern.split("/").map(part => part.startsWith(":") ? "[A-Za-z0-9_-]{1,128}" : part).join("/") + "$");
        if (matcher.test(pathname))
            return { routePattern: pattern,
                operation: assistantWorkspaceOperation(method, pattern), proofTool: assistantWorkspaceProofTool(method, pattern) };
    }
    throw assistantWorkspacePolicyDenied();
};
/** One portable serializer for the existing observed runtime signature engine.
 * The host signs this ONLY after matching every selected slot to its exact
 * successful native body read. Reuse the ordinary v1 proof/nonce/key; no new
 * credential or signer is introduced. Bind the selected accepted material as
 * well, so a proof cannot be moved to another pass, result or partial subset.
 * Validation belongs to the native schema and the protected host boundary.
 * Only this structural payload's digest may enter the nonce operation name. */
export const assistantSourceProcessingProofPayload = (input) => JSON.stringify(["assistant-source-processing/v1", input.assistantId, input.deviceId,
    input.companyId, input.taskId, input.passId, input.deliveryId, input.bindingId,
    input.bindingRevision, input.threadId, input.clientRequestId, input.workspaceId,
    input.workspaceHead, input.acceptedRunId, input.references.map(ref => [ref.sourceId, ref.sourceRevision, ref.routeId, ref.eventOrdinal])]);
export const assistantSourceProcessingProofTool = (structuralManifestSha256) => {
    if (!/^[0-9a-f]{64}$/u.test(structuralManifestSha256))
        throw assistantWorkspacePolicyDenied();
    return `assistant_source_processing_${structuralManifestSha256}`;
};
/** Structural evidence for the SAME observed runtime signer. The protected
 * host verifies the computed own accepted WORK.md locally; neither its bytes,
 * name nor plaintext hash crosses the encrypted data boundary. Native receipt,
 * current envelope and material/retraction/CAS checks remain server authority.
 * Omission preserves v1 signing bytes; a pin and explicit clear differ in v2. */
export const assistantEncryptedMaterialProofPayload = (input) => JSON.stringify([input.dailyLocalTime === undefined ? "assistant-encrypted-material/v1" : "assistant-encrypted-material/v2", input.assistantId, input.deviceId,
    input.companyId, input.taskId, input.passId, input.deliveryId, input.bindingId,
    input.bindingRevision, input.threadId, input.clientRequestId, input.workspaceId,
    input.workspaceHead, input.acceptedRunId ?? null, input.noChange, input.goalState,
    input.cadence, input.timeZone, input.cryptoDeviceId, input.envelopeId, input.scopeId,
    input.scopeEpoch, input.previousOutcomeId, input.previousHead, input.references.map(ref => [ref.sourceId, ref.sourceRevision, ref.routeId, ref.eventOrdinal]),
    ...(input.dailyLocalTime === undefined ? [] : [input.dailyLocalTime])]);
export const assistantEncryptedMaterialProofTool = (structuralManifestSha256) => {
    if (!/^[0-9a-f]{64}$/u.test(structuralManifestSha256))
        throw assistantWorkspacePolicyDenied();
    return `assistant_encrypted_material_${structuralManifestSha256}`;
};
// END GENERATED ASSISTANT WORKSPACE POLICY

// A source is a private, explicitly selected account/stream. These protocol
// names only select reviewed wire formats; provider APIs, selectors, credentials
// and passive-read guards stay in their signed packages.
const ASSISTANT_SOURCE_PREFIX='/api/digital-assistants/runtime/source-skills';
const SOURCE_PROTOCOLS=Object.freeze({
  'telegram-mtproto':{provider:'telegram',protocol:'telegram-monitor/v1'},
  'email-imap-smtp':{provider:'email',protocol:'email-monitor/v1'},
  'max-web':{provider:'max',protocol:'max-monitor/v1'},
});
export const ASSISTANT_SOURCE_ACCOUNT_ERROR_CODES=Object.freeze(['ACCOUNT_CATALOGUE_CONFLICT','ACCOUNT_CATALOGUE_INVALID',
  'ACCOUNT_CATALOGUE_TOO_LARGE','ACCOUNT_CATALOGUE_BUSY','ACCOUNT_CATALOGUE_READBACK_FAILED','ACCOUNT_ID_CONFLICT','ACCOUNT_NOT_BOUND']);
export const ASSISTANT_SOURCE_MONITOR_ERROR_CODES=Object.freeze(['TELEGRAM','EMAIL','MAX'].flatMap(prefix=>
  ['INVALID_CURSOR','SCOPE_CHANGED','UIDVALIDITY_CHANGED','GAP','INVALID_RESPONSE','REFERENCE_UNAVAILABLE','UNAVAILABLE']
    .map(suffix=>`${prefix}_MONITOR_${suffix}`)));
const SOURCE_OPERATIONAL_TELEGRAM_ERROR_CODES=Object.freeze([
  'TELEGRAM_NETWORK_UNAVAILABLE','TELEGRAM_SESSION_UNAVAILABLE','TELEGRAM_RATE_LIMITED',
  'TELEGRAM_ACCESS_DENIED','TELEGRAM_PERMISSION_REQUIRED','TELEGRAM_REQUEST_FAILED',
  'TELEGRAM_SERVICE_UNAVAILABLE','TELEGRAM_WINDOWS_NATIVE_FAILURE',
]);
const SOURCE_REFERENCE_ERROR_CODES=Object.freeze({
  'telegram-mtproto':['TELEGRAM_REFERENCE_INPUT_INVALID','TELEGRAM_REFERENCE_CHANGED','TELEGRAM_REFERENCE_INCOMPLETE',
    'TELEGRAM_REFERENCE_UNAVAILABLE','TELEGRAM_REFERENCE_SCOPE_CHANGED'],
  'email-imap-smtp':['EMAIL_REFERENCE_INPUT_INVALID','EMAIL_REFERENCE_CHANGED','EMAIL_REFERENCE_INCOMPLETE','EMAIL_REFERENCE_UNAVAILABLE'],
  'max-web':['MAX_REFERENCE_CHANGED','MAX_REFERENCE_UNAVAILABLE'],
});
/** Decode one COMPLETE signed source process result. A failed process with
 * no JSON is an exit failure, never evidence of an empty/damaged incoming
 * message. The process engine already rejects cancellation/partial/oversized
 * pipes; neither this decoder nor its callers may retry the provider. */
const parseAssistantSourceProcessResult=result=>{
  if(!object(result)||!Number.isSafeInteger(result.exitCode)||result.exitCode<0||result.exitCode>0xffffffff
    ||typeof result.stdout!=='string'||Buffer.byteLength(result.stdout)>1024*1024)fail('ASSISTANT_SOURCE_READ_INVALID');
  try{return JSON.parse(result.stdout);}catch{
    if(result.exitCode!==0)throw skillRuntimeExitError(result.exitCode);
    fail('ASSISTANT_SOURCE_READ_INVALID');
  }
};
/** Exact-read refusals use only each reviewed provider's fixed reference
 * vocabulary or the SAME common operational Telegram decoder as monitors.
 * Do not forward exception prose, retry hints, native IDs/paths, setup/login
 * categories or a foreign provider's lookalike code. The original exit bucket
 * remains the fallback; a refusal grants no read, ACK, login or replay. */
export const projectAssistantSourceReadProcess=(result,{skillId})=>{
  const references=Object.hasOwn(SOURCE_REFERENCE_ERROR_CODES,skillId)?SOURCE_REFERENCE_ERROR_CODES[skillId]:null;
  if(!references)fail('ASSISTANT_SOURCE_READ_INVALID');
  const raw=parseAssistantSourceProcessResult(result);
  if(result.exitCode===0)return raw;
  if(object(raw)&&raw.ok===false&&references.includes(raw.code))
    fail(`ASSISTANT_SOURCE_READ_${raw.code}`);
  const error=skillSetupExitError(result.exitCode,{skillId,stderr:result.stdout});
  if(SOURCE_OPERATIONAL_TELEGRAM_ERROR_CODES.includes(error.details.providerCode))
    fail(`ASSISTANT_SOURCE_READ_${error.details.providerCode}`);
  throw skillRuntimeExitError(result.exitCode);
};
/** Source setup receives only complete private process output. Preserve known
 * provider categories, never their prose, details, next actions or extra keys.
 * Unknown/non-JSON failures retain the real process-exit category instead of
 * becoming INVALID_RESPONSE. Neither path authorizes an automatic login retry. */
export const projectAssistantSourceSetupResult=(result,{skillId})=>{
  if(!object(result)||!Number.isSafeInteger(result.exitCode)||result.exitCode<0||result.exitCode>0xffffffff
    ||typeof result.stdout!=='string'||Buffer.byteLength(result.stdout)>1024*1024
    ||!Object.hasOwn(SOURCE_PROTOCOLS,skillId))fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
  let raw;try{raw=JSON.parse(result.stdout);}catch{
    if(result.exitCode!==0)throw skillRuntimeExitError(result.exitCode);
    fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
  }
  if(result.exitCode!==0){
    // This is the reviewed source adapter's protocol, not a generic prefix
    // allowlist: a foreign provider or invented code cannot supply a diagnosis.
    const projected=skillSetupExitError(result.exitCode,{skillId,stderr:result.stdout});
    if(projected.details.providerCode)fail(`ASSISTANT_SOURCE_SETUP_${projected.details.providerCode}`);
    throw skillRuntimeExitError(result.exitCode);
  }
  if(!object(raw))fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
  return raw;
};
const SOURCE_BACKEND_ERROR_CODES=Object.freeze(['ASSISTANT_SOURCE_AUTH_REQUIRED','ASSISTANT_SOURCE_ACCESS_DENIED','ASSISTANT_SOURCE_SCOPE_UNAVAILABLE',
  'ASSISTANT_SOURCE_INPUT_INVALID','ASSISTANT_SOURCE_PROTOCOL_REQUIRED','ASSISTANT_SOURCE_PROTOCOL_UNAVAILABLE',
  'ASSISTANT_SOURCE_SETUP_REQUIRED','ASSISTANT_SOURCE_ENCRYPTED_UNAVAILABLE','ASSISTANT_SOURCE_SKILL_UNAVAILABLE',
  'ASSISTANT_SOURCE_UNAVAILABLE','ASSISTANT_ACCESS_DENIED','ASSISTANT_COMPANY_REMOVED','ASSISTANT_DEVICE_REQUIRED',
  'ASSISTANT_DEVICE_REVOKED','ASSISTANT_STATE_CHANGED','ASSISTANT_RUNTIME_ADMISSION_DENIED',
  'AGENT_SKILL_RELEASE_CHANGED','AGENT_SKILL_RUNTIME_REVOKED','AGENT_SKILL_RUNTIME_HOST_UPGRADE_REQUIRED',
  'AGENT_WORKSPACE_PLUGIN_UPGRADE_REQUIRED','AGENT_WORKSPACE_HOST_RUNTIME_UPGRADE_REQUIRED']);
/** One closed error boundary for source reads and empty-account preparation.
 * No caller receives raw HTTP/provider/config/exception text or hidden retry. */
export const rethrowAssistantSourceError=(error,{signal,setup=false}={})=>{
  if(error instanceof AssistantTransportError)throw error;
  const code=error?.code;
  if(SOURCE_BACKEND_ERROR_CODES.includes(code) || PROCESS_DIAGNOSTIC_CODES.includes(code)
    || code==='TRELIO_SKILL_PYTHON_REQUIRED'
    || setup&&ASSISTANT_SOURCE_ACCOUNT_ERROR_CODES.includes(code))fail(code);
  if(['ACCOUNT_NOT_FOUND','ACCOUNT_NOT_BOUND','ACCOUNT_SETUP_REQUIRED','ACCOUNT_SELECTION_REQUIRED'].includes(code))fail('ASSISTANT_SOURCE_ACCOUNT_REQUIRED');
  fail(signal?.aborted?'ASSISTANT_SOURCE_DEADLINE':setup?'ASSISTANT_SOURCE_SETUP_UNAVAILABLE':'ASSISTANT_SOURCE_UNAVAILABLE');
};
const sourceCursor = (value,skillId) => typeof value==='string' && value.length<=16_384
  && (skillId==='telegram-mtproto' ? /^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/u : /^[A-Za-z0-9_-]+$/u).test(value);
/** Wire metadata only, not another IMAP parser or source authority. The signed
 * provider rechecks the real account/folder scope. This closed projection keeps
 * arbitrary encoded text and a changed history ceiling out of the journal. */
const emailMonitorPosition=(value,history)=>{
  try{
    if(!sourceCursor(value,'email-imap-smtp')||value.length>2048)return null;
    const row=JSON.parse(Buffer.from(value,'base64url').toString('utf8'));
    const keys=history?'lastUid,mode,scope,throughUid,uidValidity,v':'lastUid,scope,uidValidity,v';
    const uid=(number,minimum)=>Number.isSafeInteger(number)&&number>=minimum&&number<2**32;
    if(!object(row)||Object.keys(row).sort().join(',')!==keys||row.v!==(history?2:1)
      ||typeof row.scope!=='string'||!/^[a-f0-9]{64}$/u.test(row.scope)||!uid(row.uidValidity,1)||!uid(row.lastUid,0)
      ||history&&(row.mode!=='initial_unread'||!uid(row.throughUid,0)||row.lastUid>row.throughUid))return null;
    return row;
  }catch{return null;}
};
// Operational account position, not a message/sender or task authority. Only
// complete native discovery advances its timestamp; child streams retain their
// ORIGINAL seed independently of future scans, read flags and process restarts.
const maxAccountPosition=value=>{
  try{
    if(!sourceCursor(value,'max-web')||value.length>2048)return null;
    const row=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(value,'base64url')));
    if(!object(row)||Object.keys(row).sort().join(',')!=='scope,startedAt,v'||row.v!==3
      ||!/^[a-f0-9]{64}$/u.test(row.scope??'')||!Number.isSafeInteger(row.startedAt)||row.startedAt<=0)return null;
    return row;
  }catch{return null;}
};
const maxMonitorPosition=value=>{
  try{
    if(!sourceCursor(value,'max-web')||value.length>2048)return null;
    const row=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(value,'base64url')));
    if(!object(row)||Object.keys(row).sort().join(',')!=='anchorId,anchorRevision,scope,v'||row.v!==2
      ||!/^[a-f0-9]{64}$/u.test(row.scope??'')||(row.anchorId===null?row.anchorRevision!==null:
        !/^[1-9]\d{0,38}$/u.test(row.anchorId??'')||!/^[a-f0-9]{64}$/u.test(row.anchorRevision??'')))return null;
    return row;
  }catch{return null;}
};
/** Only an owner-selected native numeric MAX route, never a handle/title. */
export const assistantMaxChatUrl=value=>{
  if(typeof value!=='string'||!/^https:\/\/web\.max\.ru\/-?(?:0|[1-9]\d{0,18})$/u.test(value))return false;
  const id=BigInt(value.slice('https://web.max.ru/'.length));
  return id!==0n&&id>=-9223372036854775808n&&id<=9223372036854775807n;
};
const sourceScope = input => {
  if(!object(input) || Object.keys(input).some(key=>!['companyId','projectId','skillId'].includes(key))
    || !Object.hasOwn(SOURCE_PROTOCOLS,input.skillId)) fail('ASSISTANT_SOURCE_INVALID_INPUT');
  return Object.freeze({companyId:id(input.companyId),projectId:input.projectId==null?null:id(input.projectId),skillId:input.skillId});
};

/** Structural selectors use the SAME committed native receipt/slot vocabulary.
 * They carry no provider key/ID/body into the backend, URL or a new grant store. */
/** Native ACL selects the exact Workspace before ciphertext is exposed. A
 * named project/company snapshot must still identify that SAME selected UUID;
 * another task, unfiled context or a mismatched scope key cannot ride the pass.
 * This predicate is consistency validation, never an independent read grant. */
const matchesAssistantWorkspaceSnapshot=(workspace,workspaceId,pass)=>workspace?.id===workspaceId&&(
  workspace.scopeType==='task'?workspace.scopeKey===`task:${pass.taskId}`
    :['project','company'].includes(workspace.scopeType)&&workspace.scopeKey===`workspace:${workspaceId}`);

const normalizeAssistantSourceAcknowledgement=input=>{
  const modelRead=object(input)&&Object.hasOwn(input,'intakes'),field=modelRead?'intakes':'receipts';
  if(!object(input)||Object.keys(input).sort().join(',')!==[field,'sourceId','sourceRevision',...(input.verifyOnly===undefined?[]:['verifyOnly'])].sort().join(',')
    ||input.verifyOnly!==undefined&&input.verifyOnly!==true
    ||!Number.isSafeInteger(input.sourceRevision)||input.sourceRevision<0||input.sourceRevision>2_147_483_647
    ||!Array.isArray(input[field])||!input[field].length||input[field].length>100)fail('ASSISTANT_SOURCE_INVALID_INPUT');
  const rows=input[field].map(row=>{
    if(modelRead){
      if(!object(row)||Object.keys(row).sort().join(',')!=='eventIds,intakeId'||!Array.isArray(row.eventIds)
        ||!row.eventIds.length||row.eventIds.length>100)fail('ASSISTANT_SOURCE_INVALID_INPUT');
      const eventIds=row.eventIds.map(id).sort();
      if(new Set(eventIds).size!==eventIds.length)fail('ASSISTANT_SOURCE_INVALID_INPUT');
      return Object.freeze({intakeId:id(row.intakeId),eventIds:Object.freeze(eventIds)});
    }
    if(!object(row)||Object.keys(row).sort().join(',')!=='eventOrdinals,receiptId'||!Array.isArray(row.eventOrdinals)
      ||!row.eventOrdinals.length||row.eventOrdinals.length>100
      ||row.eventOrdinals.some((value,index)=>!Number.isSafeInteger(value)||value<0||value>99||index&&value<=row.eventOrdinals[index-1]))
      fail('ASSISTANT_SOURCE_INVALID_INPUT');
    return Object.freeze({receiptId:id(row.receiptId),eventOrdinals:Object.freeze([...row.eventOrdinals])});
  }).sort((a,b)=>(modelRead?a.intakeId:a.receiptId).localeCompare(modelRead?b.intakeId:b.receiptId));
  if(new Set(rows.map(row=>modelRead?row.intakeId:row.receiptId)).size!==rows.length
    ||rows.reduce((n,row)=>n+(modelRead?row.eventIds:row.eventOrdinals).length,0)>100)fail('ASSISTANT_SOURCE_INVALID_INPUT');
  return Object.freeze({sourceId:id(input.sourceId),sourceRevision:input.sourceRevision,[field]:Object.freeze(rows),
    ...(input.verifyOnly?{verifyOnly:true}:{})});
};
const validateAssistantAcknowledgementArguments=(args,skillId)=>{
  if(skillId==='max-web'){
    if(!Array.isArray(args)||args.length<12||args.length>210||args[0]!=='ack-reference'
      ||args[1]!=='--chat'||!assistantMaxChatUrl(args[2])||args[3]!=='--message-id'||!/^[1-9]\d{0,38}$/u.test(args[4]??'')
      ||args[5]!=='--expected-revision'||!/^[0-9a-f]{64}$/u.test(args[6]??'')
      ||args[7]!=='--expected-conversation-key'||!assistantConversationKeyMatches('max',args[8])
      ||!['--confirm','--verify-only'].includes(args.at(-1))||(args.length-10)%2
      ||args.slice(9,-1).some((value,index)=>index%2===0?value!=='--covered-reference':!/^[1-9]\d{0,38}:[0-9a-f]{64}$/u.test(value)))
      fail('ASSISTANT_SOURCE_INVALID_INPUT');
    return [...args];
  }
  if(skillId==='email-imap-smtp'){
    // Exactly one UID, bound to independently read full RFC822 bytes. No
    // folder/account override, range, SMTP or model approval flag is accepted.
    if(!Array.isArray(args)||args.length!==10||args[0]!=='ack-reference'
      ||args[1]!=='--uid'||args[3]!=='--uid-validity'
      ||[args[2],args[4]].some(value=>!/^\d{1,10}$/u.test(value??'')||Number(value)<1||Number(value)>4294967295)
      ||args[5]!=='--expected-revision'||!/^[0-9a-f]{64}$/u.test(args[6]??'')
      ||args[7]!=='--expected-original-sha256'||!/^[0-9a-f]{64}$/u.test(args[8]??'')
      ||!['--confirm','--verify-only'].includes(args[9]))fail('ASSISTANT_SOURCE_INVALID_INPUT');
    return [...args];
  }
  if(!Array.isArray(args)||args.length<10||args.length>210||args[0]!=='ack-reference'
    ||args[1]!=='--chat'||!/^-?[1-9]\d{0,18}$/u.test(args[2]??'')||args[3]!=='--message-id'
    ||!/^\d{1,10}$/u.test(args[4]??'')||Number(args[4])<1||Number(args[4])>=2**31-1
    ||args[5]!=='--expected-revision'||!/^[0-9a-f]{64}$/u.test(args[6]??'')
    ||args[7]!=='--expected-conversation-key'||!/^telegram-conversation\/v1\.[0-9a-f]{64}$/u.test(args[8]??'')
    ||!['--confirm','--verify-only'].includes(args.at(-1))||(args.length-10)%2
    ||args.slice(9,-1).some((value,index)=>index%2===0?value!=='--covered-reference':!/^\d{1,10}:[0-9a-f]{64}$/u.test(value)))
    fail('ASSISTANT_SOURCE_INVALID_INPUT');
  return [...args];
};

/** One poll's transport profile for the common package loader. It has no task
 * pass/model observation, human vault or renewal cache. The server rechecks the
 * live device, MCP grant, scope, assignment, current release and package on each
 * fixed endpoint. A local format header and a callback are not authorization. */
export const createAssistantSourceRuntimeProfile = async ({identity,host,store,scope,sourceSelection=null,accountSetup=null,sourceAcknowledgement=null,acknowledgementExecution=null,sourceIntake=null,intakeExecution=null,sourceProcessor=null,
  monotonic=()=>performance.now(),startedAt=monotonic()}) => {
  scope=sourceScope(scope);
  if(sourceSelection!==null){
    if(!object(sourceSelection)||Object.keys(sourceSelection).sort().join(',')!=='expectedRevision,sourceId'
      ||!Number.isSafeInteger(sourceSelection.expectedRevision)||sourceSelection.expectedRevision<0
      ||sourceSelection.expectedRevision>2_147_483_647)fail('ASSISTANT_SOURCE_INVALID_INPUT');
    sourceSelection=Object.freeze({sourceId:id(sourceSelection.sourceId),expectedRevision:sourceSelection.expectedRevision});
  }
  if(accountSetup!==null){
    if(!object(accountSetup) || Object.keys(accountSetup).some(key=>!['sourceId','expectedRevision','operation'].includes(key))
      || accountSetup.operation!==undefined && !['configure','login','verify_login'].includes(accountSetup.operation)
      || accountSetup.operation==='configure' && scope.skillId!=='email-imap-smtp'
      || accountSetup.operation==='login' && !['telegram-mtproto','max-web'].includes(scope.skillId)
      || accountSetup.operation==='verify_login' && scope.skillId!=='max-web'
      || !Number.isSafeInteger(accountSetup.expectedRevision) || accountSetup.expectedRevision<0
      || accountSetup.expectedRevision>2_147_483_647)fail('ASSISTANT_SOURCE_INVALID_INPUT');
    accountSetup=Object.freeze({sourceId:id(accountSetup.sourceId),expectedRevision:accountSetup.expectedRevision,
      ...(accountSetup.operation?{operation:accountSetup.operation}:{})});
  }
  if(sourceAcknowledgement!==null){
    sourceAcknowledgement=normalizeAssistantSourceAcknowledgement(sourceAcknowledgement);
    if(accountSetup!==null||!['telegram-mtproto','email-imap-smtp','max-web'].includes(scope.skillId)||!object(acknowledgementExecution)
      ||Object.keys(acknowledgementExecution).sort().join(',')!=='accountId,beforeInvoke,runtimeArguments,slots'
      ||typeof acknowledgementExecution.beforeInvoke!=='function')fail('ASSISTANT_SOURCE_INVALID_INPUT');
    acknowledgementExecution=Object.freeze({accountId:id(acknowledgementExecution.accountId),
      runtimeArguments:Object.freeze(validateAssistantAcknowledgementArguments(acknowledgementExecution.runtimeArguments,scope.skillId)),
      slots:Object.freeze((()=>{
        const rows=acknowledgementExecution.slots;
        if(sourceAcknowledgement.intakes){
          if(!Array.isArray(rows)||rows.length!==sourceAcknowledgement.intakes.reduce((n,row)=>n+row.eventIds.length,0)
            ||rows.some(row=>!object(row)||Object.keys(row).sort().join(',')!=='eventId,intakeId'
              ||!UUID.test(row.intakeId??'')||!UUID.test(row.eventId??'')))fail('ASSISTANT_SOURCE_INVALID_INPUT');
          return rows.map(row=>Object.freeze({...row}));
        }
        if(!Array.isArray(rows)||rows.length!==sourceAcknowledgement.receipts.reduce((n,row)=>n+row.eventOrdinals.length,0)
          ||rows.some(row=>!object(row)||Object.keys(row).sort().join(',')!=='eventOrdinal,receiptId,routeId'
            ||!UUID.test(row.receiptId??'')||!UUID.test(row.routeId??'')||!Number.isSafeInteger(row.eventOrdinal)
            ||row.eventOrdinal<0||row.eventOrdinal>99))fail('ASSISTANT_SOURCE_INVALID_INPUT');
        return rows.map(row=>Object.freeze({...row}));
      })()),
      beforeInvoke:acknowledgementExecution.beforeInvoke});
    if(sourceAcknowledgement.verifyOnly&&acknowledgementExecution.runtimeArguments.at(-1)!=='--verify-only')
      fail('ASSISTANT_SOURCE_ACK_REQUIRED');
  }else if(acknowledgementExecution!==null)fail('ASSISTANT_SOURCE_INVALID_INPUT');
  if(sourceIntake!==null){
    const unsubscribing=intakeExecution?.kind==='email_unsubscribe';
    const history=intakeExecution?.kind==='conversation_history';
    const routing=intakeExecution?.kind==='route_existing'||history;
    const replying=intakeExecution?.kind==='reply_owner',verifying=intakeExecution?.kind==='verify_owner_reply';
    if(accountSetup||sourceAcknowledgement||!['telegram-mtproto','email-imap-smtp','max-web'].includes(scope.skillId)||!object(sourceIntake)
      ||Object.keys(sourceIntake).sort().join(',')!==['expectedRevision','intakeId','sourceId',...(history?['historyProtocolVersion']:[]),...(unsubscribing?['unsubscribeAttemptId','unsubscribeEventId']:[]),...((replying||verifying)?['replyReceiptId',...(sourceIntake.replyProtocolVersion!==undefined?['replyProtocolVersion']:[]),...(sourceIntake.preparedReplyDeliveryProtocolVersion!==undefined?['preparedReplyDeliveryProtocolVersion']:[])]:[]),...(verifying?['replyVerificationMessageId']:[])].sort().join(',')||!object(intakeExecution)
      ||Object.keys(intakeExecution).sort().join(',')!==['accountId','beforeInvoke','eventId','runtimeArguments','threadId',...(routing?['kind','eventIds']:replying||verifying&&sourceIntake.replyProtocolVersion===2?['kind','replyText']:verifying||unsubscribing?['kind']:[]),...(intakeExecution.replyDocument!==undefined?['replyDocument']:[])].sort().join(',')
      ||typeof intakeExecution.beforeInvoke!=='function'||!routing&&!unsubscribing&&scope.skillId==='email-imap-smtp'||unsubscribing&&scope.skillId!=='email-imap-smtp')fail('ASSISTANT_SOURCE_INVALID_INPUT');
    if(history&&(scope.skillId!=='telegram-mtproto'||sourceIntake.historyProtocolVersion!==1))fail('ASSISTANT_SOURCE_INVALID_INPUT');
    sourceIntake=Object.freeze({...(history?{historyProtocolVersion:1}:{}),intakeId:id(sourceIntake.intakeId),sourceId:id(sourceIntake.sourceId),expectedRevision:revision(sourceIntake.expectedRevision),
      ...(unsubscribing?{unsubscribeAttemptId:id(sourceIntake.unsubscribeAttemptId),unsubscribeEventId:id(sourceIntake.unsubscribeEventId)}:{}),
      ...((replying||verifying)?{replyReceiptId:id(sourceIntake.replyReceiptId),...(sourceIntake.replyProtocolVersion!==undefined?{replyProtocolVersion:(()=>{if(sourceIntake.replyProtocolVersion!==2)fail('ASSISTANT_SOURCE_INVALID_INPUT');return 2;})()}:{} )}:{}),
      ...(sourceIntake.preparedReplyDeliveryProtocolVersion!==undefined?{preparedReplyDeliveryProtocolVersion:(()=>{if(!(replying||verifying)||sourceIntake.preparedReplyDeliveryProtocolVersion!==1||sourceIntake.replyProtocolVersion!==2)fail('ASSISTANT_SOURCE_INVALID_INPUT');return 1;})()}:{}),
      ...(verifying?{replyVerificationMessageId:(()=>{const value=sourceIntake.replyVerificationMessageId;if(!Number.isSafeInteger(value)||value<1||value>=2147483648)fail('ASSISTANT_SOURCE_INVALID_INPUT');return value;})()}:{} )});
    const args=intakeExecution.runtimeArguments;
    const replyDocument=intakeExecution.replyDocument===undefined?null:assistantReplyDocument(intakeExecution.replyDocument,{send:replying});
    if(replyDocument&&(!(replying||verifying)||sourceIntake.replyProtocolVersion!==2))fail('ASSISTANT_SOURCE_INVALID_INPUT');
    if(replying&&(scope.skillId!=='telegram-mtproto'||!Array.isArray(args)||args.length!==12||args[0]!=='reply-reference'
      ||args[9]!=='--expected-owner-id'||args[10]!==args[2]||!/^[1-9]\d{0,18}$/u.test(args[10]??'')||args[11]!=='--confirm'
      ||!assistantOwnerReplyText(intakeExecution.replyText)))fail('ASSISTANT_SOURCE_INVALID_INPUT');
    // Reuse the original reference grammar; this closed wrapper adds only the
    // private owner target and literal confirmation. No provider selector,
    // body, file path or arbitrary argument comes from MCP tool input.
    if(verifying){
      const rich=sourceIntake.replyProtocolVersion===2;
      if(scope.skillId!=='telegram-mtproto'||!Array.isArray(args)||(rich
        ?args.length!==14||args[0]!=='reply-reference'||args[9]!=='--expected-owner-id'||args[10]!==args[2]
          ||args[11]!=='--confirm'||args[12]!=='--verify-message-id'||args[13]!==String(sourceIntake.replyVerificationMessageId)
          ||!assistantOwnerReplyText(intakeExecution.replyText)
          ||!parseAssistantSourceReadReference({skillId:scope.skillId,arguments:['read-reference',...args.slice(1,9)]})
        :args.length!==5||args[0]!=='read'||args[1]!=='--chat'||args[3]!=='--message-id'||args[4]!==String(sourceIntake.replyVerificationMessageId))
        ||!/^[1-9]\d{0,18}$/u.test(args[2]??''))fail('ASSISTANT_SOURCE_INVALID_INPUT');
    }
    if(unsubscribing&&(!Array.isArray(args)||args.length!==10||args[0]!=='unsubscribe-reference'
      ||args[1]!=='--uid'||!(/^[1-9]\d{0,9}$/u).test(args[2]??'')||args[3]!=='--uid-validity'||!(/^[1-9]\d{0,9}$/u).test(args[4]??'')
      ||args[5]!=='--expected-revision'||!(/^[0-9a-f]{64}$/u).test(args[6]??'')||args[7]!=='--expected-original-sha256'
      ||!(/^[0-9a-f]{64}$/u).test(args[8]??'')||args[9]!=='--confirm'||sourceIntake.unsubscribeEventId!==intakeExecution.eventId))fail('ASSISTANT_SOURCE_INVALID_INPUT');
    // The model can request a page only with a host-issued cursor. The host
    // appends this closed suffix to the original, pass-bound provider vector.
    if(history&&(!Array.isArray(args)||![10,12].includes(args.length)||args[9]!=='--history-page'
      ||args.length===12&&(args[10]!=='--history-before-id'||!telegramHistoryBeforeId(args[11]))))fail('ASSISTANT_SOURCE_INVALID_INPUT');
    const parsed=verifying||unsubscribing?null:parseAssistantSourceReadReference({skillId:scope.skillId,
      arguments:replying?['read-reference',...args.slice(1,9)]:history?args.slice(0,9):args});
    if(!verifying&&!unsubscribing&&(!parsed||parsed.accountId!==null))fail('ASSISTANT_SOURCE_INVALID_INPUT');
    if(routing&&(!Array.isArray(intakeExecution.eventIds)||!intakeExecution.eventIds.length||intakeExecution.eventIds.length>100
      ||new Set(intakeExecution.eventIds).size!==intakeExecution.eventIds.length||intakeExecution.eventIds[0]!==intakeExecution.eventId))fail('ASSISTANT_SOURCE_INVALID_INPUT');
    intakeExecution=Object.freeze({accountId:id(intakeExecution.accountId),eventId:id(intakeExecution.eventId),threadId:id(intakeExecution.threadId),
      ...(unsubscribing?{kind:'email_unsubscribe'}:{}),
      ...(routing?{kind:intakeExecution.kind,eventIds:Object.freeze(intakeExecution.eventIds.map(id))}:{}),
      ...(replying?{kind:'reply_owner',replyText:intakeExecution.replyText}:verifying?{kind:'verify_owner_reply',...(sourceIntake.replyProtocolVersion===2?{replyText:intakeExecution.replyText}:{})}:{}),
      ...(replyDocument?{replyDocument}:{}),
      runtimeArguments:Object.freeze([...args]),beforeInvoke:intakeExecution.beforeInvoke});
  }else if(intakeExecution!==null)fail('ASSISTANT_SOURCE_INVALID_INPUT');
  if(sourceProcessor!==null&&(sourceProcessor!=='audio-transcription'||!sourceIntake||scope.skillId!=='telegram-mtproto'
    ||sourceIntake.replyReceiptId||intakeExecution.kind))fail('ASSISTANT_SOURCE_INVALID_INPUT');
  const executionSkillId=sourceProcessor??scope.skillId;
  const interactive=accountSetup?.operation==='configure'||accountSetup?.operation==='login';
  // The closed setup operation also admits one independent MAX probe after
  // the human handoff. Probe retains the short read budget; it cannot reopen
  // login. These are protocol selectors, not a second provider/executor.
  const setupCommand=Boolean(accountSetup?.operation);
  const interactiveCommand=accountSetup?.operation==='verify_login'?'probe':accountSetup?.operation==='login'?'login':'configure';
  const interactiveProtocol=scope.skillId==='max-web'
    ?(interactive?'max-login/v1':'max-login-verify/v1')
    :accountSetup?.operation==='login'?'telegram-login/v1':'email-configure/v1';
  const maximumBudgetMs=interactive?10*60_000:120_000;
  const origin=originOf(identity?.origin),assistantId=id(identity?.assistantId),deviceId=id(identity?.deviceId);
  if(!host || typeof host.readIdentity!=='function' || !store || typeof store.get!=='function'
    || typeof monotonic!=='function' || !Number.isFinite(startedAt)) fail('ASSISTANT_SOURCE_INVALID_INPUT');
  const expected={schemaVersion:1,origin,assistantId,deviceId};
  let active=true,resolveSent=false,packageSent=false,packagePath=null,budgetMs=maximumBudgetMs;
  let creation=null,creationUsed=false,intakeAdmission=null,intakeUsed=false,intakeStarted=false,sourceMediaInput=null,audioProcessorProtocolVersion=0;
  let encryptedCompany=null,managedEncryptionDevice=null,encryptionFingerprint=null,maxAccountDiscovery=false;
  let interactiveSetup=null,interactiveUsed=false,acknowledgement=null,acknowledgementUsed=false,acknowledgementStarted=false;
  const handle=Object.freeze(Object.create(null));
  const assertCurrent=async()=>{
    // Monotonic time starts before resolve/private I/O. Neither a delayed
    // response, local clock rollback nor download metadata can renew it.
    const elapsed=monotonic()-startedAt;
    if(!active || !Number.isFinite(elapsed) || elapsed<0 || elapsed>=budgetMs) fail('ASSISTANT_SOURCE_DEADLINE');
    const current=await host.readIdentity();
    if(!object(current) || Object.keys(current).sort().join(',')!==Object.keys(expected).sort().join(',')
      || Object.keys(expected).some(key=>current[key]!==expected[key])) fail('ASSISTANT_SOURCE_BINDING_CHANGED');
    const after=monotonic()-startedAt;
    if(!active || !Number.isFinite(after) || after<0 || after>=budgetMs) fail('ASSISTANT_SOURCE_DEADLINE');
  };
  await assertCurrent();
  return Object.freeze({
    kind:'digital_assistant_source',
    sourceIntakeInputKind:intakeExecution?.kind==='conversation_history'?'telegram-conversation-history/v1':sourceProcessor?'assistant-source-audio/v1':'source-original-audio/v1',
    companyEncryptionUserId:assistantId,
    async resolveCompanyEncryptionDevice({origin:requestOrigin,companyId,suite}){
      if(!encryptedCompany||requestOrigin!==origin||companyId!==scope.companyId)fail('ASSISTANT_SOURCE_BINDING_CHANGED');
      const common=await import('./trelio-workspace.mjs');
      const {resolveAssistantCompanyEncryptionDevice}=await import('./trelio-assistant-private.mjs');
      managedEncryptionDevice=await resolveAssistantCompanyEncryptionDevice({identity:expected,companyId,store,
        lockDirectory:path.join(host.configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory(),'digital-assistants','encryption-locks'),assertCurrent,suite,allowCreate:false});
      if(managedEncryptionDevice.fingerprint!==encryptionFingerprint)fail('ASSISTANT_SOURCE_BINDING_CHANGED');
      return managedEncryptionDevice;
    },
    async hydrateResolution(raw,common,signal){
      return hydrateAssistantEncryptedSkill({raw,bundle:raw?.sourceEncryption,common,origin,token:handle,
        companyId:scope.companyId,assistantId,fingerprint:encryptionFingerprint,assertCurrent,signal,
        openCompany:async company=>{
          encryptedCompany={id:company.id,slug:company.slug};
          return common.ensureCompanyEncryptionContext({origin,token:handle,company:encryptedCompany,
            collectEncryptionKey:async()=>fail('ASSISTANT_SOURCE_BINDING_CHANGED')});
        }});
    },
    async resolveSkillCatalogueDirectory(configDirectory){
      await assertCurrent();
      return assistantSkillCatalogueDirectory(host.configurationDirectory??configDirectory,expected);
    },
    async authorizeAccountCreation(command,context){
      await assertCurrent();
      // The private native response, not a local boolean/model assertion,
      // supplies authority. Consume one exact EMPTY create or an independently
      // reviewed extra-company bind; never import, rename or launch a provider.
      if(!creation || creationUsed || command.operation!==creation.operation || command.id!==creation.accountId
        || creation.operation==='create'&&(command.name!==scope.skillId || (command.comment??'')!=='')
        ||creation.operation==='bind'&&(command.name!==undefined||command.comment!==undefined)
        || context.companyId!==scope.companyId || (context.projectId??null)!==scope.projectId
        || context.skillId!==scope.skillId || context.memberId!==creation.memberId
        || (context.connectionId??null)!==creation.connectionId)fail('ASSISTANT_SKILL_SETUP_REQUIRED');
      creationUsed=true;
      return creation.operation==='bind'?Object.freeze({bindingRequestId:accountSetup.sourceId,bindingOrigin:creation.bindingOrigin}):Object.freeze({creationRequestId:accountSetup.sourceId});
    },
    async authorizeInteractiveSourceSetup({artifact,executionContext:context,runtimeArguments}){
      await assertCurrent();
      // A native EMPTY-create admission never enters this branch. The fixed
      // command opens the provider's existing protected browser form; it cannot
      // receive credentials, terminal input, secret checkout or arbitrary args.
      // Saving still requires the human's explicit action in that local form.
      const approved=interactiveSetup;
      if(!approved || interactiveUsed || artifact?.id!==approved.artifactId || artifact.skillId!==scope.skillId
        || context?.companyId!==scope.companyId || (context.projectId??null)!==scope.projectId
        || context.releaseId!==approved.releaseId || context.localIdentity?.memberId!==approved.memberId
        || (context.localIdentity?.connectionId??null)!==approved.connectionId || context.account?.id!==approved.accountId
        || JSON.stringify(runtimeArguments)!==JSON.stringify(scope.skillId==='max-web'
          ?(interactiveCommand==='probe'?['probe']:['login','--headed','--hold-ms','540000'])
          :interactiveCommand==='login'?['login','--qr']
          :['configure','--account',approved.accountId,'--password-input','browser']))
        fail('ASSISTANT_SKILL_SETUP_REQUIRED');
      interactiveUsed=true;
      return Math.floor(Math.min(interactive?600000:60000,budgetMs-(monotonic()-startedAt)));
    },
    async assertInteractiveSourceSetupCurrent(){
      await assertCurrent();
      if(!interactiveSetup || !interactiveUsed)fail('ASSISTANT_SKILL_SETUP_REQUIRED');
    },
    async authorizeSourceAcknowledgement({artifact,executionContext:context,runtimeArguments}){
      await assertCurrent();
      if(!acknowledgement||acknowledgementUsed||artifact?.id!==acknowledgement.artifactId
        ||artifact.skillId!==scope.skillId||context?.companyId!==scope.companyId
        ||(context.projectId??null)!==scope.projectId||context.releaseId!==acknowledgement.releaseId
        ||context.account?.id!==acknowledgementExecution.accountId||context.localIdentity?.memberId!==acknowledgement.memberId
        ||(context.localIdentity?.connectionId??null)!==acknowledgement.connectionId
        ||JSON.stringify(runtimeArguments)!==JSON.stringify(acknowledgementExecution.runtimeArguments)
        ||acknowledgement.verifyOnly&&runtimeArguments.at(-1)!=='--verify-only')fail('ASSISTANT_SOURCE_ACK_REQUIRED');
      acknowledgementUsed=true;return Math.floor(Math.min(60000,budgetMs-(monotonic()-startedAt)));
    },
    async startSourceAcknowledgement(){
      await assertCurrent();
      if(!acknowledgement||!acknowledgementUsed||acknowledgementStarted)fail('ASSISTANT_SOURCE_ACK_REQUIRED');
      // Called by the SAME executor at its final spawn boundary, after account,
      // interpreter and environment preparation. Persist the ORIGINAL attempt
      // before a single child starts. No callback retry on an unknown failure.
      acknowledgementStarted=true;await acknowledgementExecution.beforeInvoke();await assertCurrent();
    },
    async authorizeSourceIntake({artifact,executionContext:context,runtimeArguments}){
      await assertCurrent();const approved=intakeAdmission;
      if(!approved||intakeUsed||artifact?.id!==approved.artifactId||artifact.skillId!==executionSkillId
        ||context?.companyId!==scope.companyId||(context.projectId??null)!==scope.projectId||context.releaseId!==approved.releaseId
        ||(sourceProcessor?context.account!==undefined:context.account?.id!==intakeExecution.accountId)||context.localIdentity?.memberId!==approved.memberId
        ||(context.localIdentity?.connectionId??null)!==approved.connectionId
        ||JSON.stringify(runtimeArguments)!==JSON.stringify(sourceProcessor?['source-original']:intakeExecution.runtimeArguments))fail('ASSISTANT_INTAKE_ACCESS_DENIED');
      intakeUsed=true;return Math.floor(Math.min(60000,budgetMs-(monotonic()-startedAt)));
    },
    async startSourceIntake(){
      await assertCurrent();if(!intakeAdmission||!intakeUsed||intakeStarted)fail('ASSISTANT_INTAKE_ACCESS_DENIED');
      intakeStarted=true;await intakeExecution.beforeInvoke();await assertCurrent();
    },
    async readIntakeOwner(){await assertCurrent();if(!intakeStarted||['route_existing','conversation_history','email_unsubscribe'].includes(intakeAdmission.kind))fail('ASSISTANT_INTAKE_ACCESS_DENIED');
      return {ownerIdentityId:intakeAdmission.ownerIdentityId,ownerExternalUserId:intakeAdmission.ownerExternalUserId};},
    async prepareSourceMediaInput(input){
      await assertCurrent();
      // Host-owned scratch only, after the SAME signed package/admission has
      // been verified. This does not extend the native command or accept a
      // model-selected filename/URL/selector. Reply/ACK/setup cannot borrow it.
      if(!intakeAdmission||intakeUsed||sourceMediaInput||sourceProcessor||intakeAdmission.kind==='conversation_history'||scope.skillId!=='telegram-mtproto'
        ||intakeExecution.runtimeArguments[0]!=='read-reference'||!object(input)
        ||Object.keys(input).sort().join(',')!=='directory,maxBytes,requestId'
        ||!UUID.test(input.requestId??'')||typeof input.directory!=='string'
        ||!path.isAbsolute(input.directory)||Buffer.byteLength(input.directory)>4096||input.directory.includes('\0')
        ||input.maxBytes!==20*1024*1024)fail('ASSISTANT_INTAKE_ACCESS_DENIED');
      sourceMediaInput=Object.freeze({schemaVersion:1,...input});
    },
    async prepareSourceProcessorInput(input){
      await assertCurrent();
      const original=input?.original;
      if(!sourceProcessor||!intakeAdmission||intakeUsed||sourceMediaInput||!object(input)
        ||Object.keys(input).sort().join(',')!=='original,outputDirectory,requestId,schemaVersion'||input.schemaVersion!==1
        ||!UUID.test(input.requestId??'')||!object(original)
        ||Object.keys(original).sort().join(',')!=='filePath,sha256,sizeBytes'
        ||!Number.isSafeInteger(original.sizeBytes)||original.sizeBytes<1||original.sizeBytes>20*1024*1024
        ||typeof original.sha256!=='string'||!/^[a-f0-9]{64}$/u.test(original.sha256)
        ||[original.filePath,input.outputDirectory].some(value=>typeof value!=='string'||!path.isAbsolute(value)
          ||value.includes('\0')||Buffer.byteLength(value)>4096)
        ||Buffer.byteLength(JSON.stringify(input))>8192)fail('ASSISTANT_INTAKE_ACCESS_DENIED');
      // Internal host-owned file/job references only, never model argv. The
      // native read-confirmed original and signed no-setup processor remain
      // separate authority; this private pipe cannot grant a model download.
      sourceMediaInput=Object.freeze({...input,original:Object.freeze({...original})});
    },
    async readSourceIntakeInput(){
      // The shared child engine asks every non-reply intake for its private
      // input. Unsubscribe has none: its closed native attempt/UID/hash are
      // already bound to argv, and must never borrow an audio/file capability.
      if(['email_unsubscribe','conversation_history'].includes(intakeExecution?.kind)){
        await assertCurrent();
        if(!intakeStarted||intakeAdmission?.kind!==intakeExecution.kind||sourceMediaInput!==null||sourceProcessor)fail('ASSISTANT_INTAKE_ACCESS_DENIED');
        return null;
      }
      await assertCurrent();if(!intakeStarted||intakeExecution.runtimeArguments[0]!=='read-reference')fail('ASSISTANT_INTAKE_ACCESS_DENIED');
      if(sourceProcessor&&sourceMediaInput===null)fail('ASSISTANT_INTAKE_ACCESS_DENIED');
      return sourceMediaInput===null?null:Buffer.from(JSON.stringify(sourceMediaInput),'utf8');
    },
    async readSourceReplyInput(){
      await assertCurrent();
      if(!intakeStarted||!['reply_owner','verify_owner_reply'].includes(intakeExecution?.kind)||intakeAdmission?.kind!==intakeExecution.kind||intakeExecution.kind==='verify_owner_reply'&&sourceIntake.replyProtocolVersion!==2)fail('ASSISTANT_INTAKE_ACCESS_DENIED');
      // This value exists only in the active signed host closure and child
      // stdin. Passive readers cannot obtain it; no body file/journal/env or
      // second process executor is introduced.
      // Pending v1 sends may survive a host upgrade. Verification accepts the
      // exact original literal body OR the exact native rich text/entities,
      // never a different URL, upload, inferred absence or second send.
      return assistantOwnerReplyInput(sourceIntake,intakeExecution);
    },
    async requireToken(requestOrigin){
      if(requestOrigin!==origin)fail('ASSISTANT_SOURCE_ORIGIN_DENIED');
      await assertCurrent();return handle;
    },
    async prepareRequest({origin:requestOrigin,token,pathname,options,buildHeaders}){
      if(requestOrigin!==origin || token!==handle || typeof pathname!=='string' || typeof buildHeaders!=='function') fail('ASSISTANT_SOURCE_ORIGIN_DENIED');
      const method=String(options.method??'GET').toUpperCase();
      if(pathname===`${ASSISTANT_SOURCE_PREFIX}/resolve` && method==='POST' && !resolveSent){
        let body;try{body=JSON.parse(options.body);}catch{fail('ASSISTANT_SOURCE_ORIGIN_DENIED');}
        // JSON member order carries no authority. The SAME canonical opaque
        // equality retains every closed field/value while permitting the
        // verification descriptor's independently added native capability.
        if(!object(body) || canonicalJson(body)!==canonicalJson({...scope,expectedReleaseId:null,
          ...(sourceSelection?{sourceSelection}:{}),...(accountSetup?{accountSetup}:{}),...(sourceAcknowledgement?{sourceAcknowledgement}:{}),...(sourceIntake?{sourceIntake}:{}),...(sourceProcessor?{sourceProcessor}:{})})) fail('ASSISTANT_SOURCE_ORIGIN_DENIED');
        // Fence dispatch even when a local read/network response fails. Another
        // poll needs a fresh profile, not an implicit retry under this lease.
        resolveSent=true;
      }else if(pathname===packagePath && method==='GET' && !packageSent && options.body===undefined){
        packageSent=true;
      }else if(method==='GET'&&options.body===undefined&&encryptedCompany){
        const url=new URL(pathname,origin),keys=[...url.searchParams.keys()];
        if(url.origin!==origin||url.pathname!=='/api/agent-workspaces/encryption/runtime'||url.hash
          ||new Set(keys).size!==keys.length||keys.some(key=>!['companySlug','fingerprint'].includes(key))
          ||url.searchParams.get('companySlug')!==encryptedCompany.slug
          ||url.searchParams.has('fingerprint')&&url.searchParams.get('fingerprint')!==encryptionFingerprint)fail('ASSISTANT_SOURCE_ORIGIN_DENIED');
        url.pathname='/api/digital-assistants/runtime/encryption/runtime';pathname=url.pathname+url.search;
      }else fail('ASSISTANT_SOURCE_ORIGIN_DENIED');
      await assertCurrent();
      const headers=buildHeaders(null,options.headers??{});
      for(const key of ['cookie','cookie2','proxy-authorization','x-trelio-assistant-pass','x-trelio-assistant-proof','x-trelio-assistant-source-encryption-fingerprint'])headers.delete(key);
      headers.set('x-trelio-assistant-source-protocol','1');
      headers.set('x-trelio-assistant-encryption-protocol','1');
      // Only metadata from an already prepared managed identity is sent.
      // Missing setup never creates keys or opens a human remembered identity.
      const stored=await store.get({origin,kind:'company_encryption',id:scope.companyId,deviceId});
      if(stored?.assistantId===assistantId&&stored.deviceId===deviceId&&stored.companyId===scope.companyId
        &&typeof stored.record?.fingerprint==='string'&&/^[A-Za-z0-9_-]{40,128}$/u.test(stored.record.fingerprint)){
        encryptionFingerprint=stored.record.fingerprint;
        headers.set('x-trelio-assistant-source-encryption-fingerprint',encryptionFingerprint);
      }
      headers.set('authorization',`Bearer ${await loadAssistantDeviceCredential({origin,assistantId,deviceId,store})}`);
      await assertCurrent();
      return {url:new URL(pathname,origin),headers,options:{redirect:'error',credentials:'omit',cache:'no-store'}};
    },
    allowsMaxAccountDiscovery:()=>maxAccountDiscovery,
    async bindResolution(resolution,admission){
      await assertCurrent();
      if(admission?.maxAccountDiscovery!==undefined&&(scope.skillId!=='max-web'||admission.maxAccountDiscovery!==true
        ||!sourceSelection&&!sourceIntake&&!sourceAcknowledgement))fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
      maxAccountDiscovery=admission?.maxAccountDiscovery===true;
      const protocol=SOURCE_PROTOCOLS[scope.skillId];
      const issued=Date.parse(admission?.issuedAt),expires=Date.parse(admission?.expiresAt);
      if(!resolveSent || packagePath!==null || !object(admission) || admission.schemaVersion!==1
        || admission.assistantUserId!==assistantId || admission.deviceId!==deviceId
        || admission.provider!==(sourceProcessor?'audio':protocol.provider) || admission.protocol!==(sourceProcessor?'assistant-source-audio/v1':sourceIntake?(intakeExecution.kind==='conversation_history'?'telegram-conversation-history/v1':intakeExecution.kind==='email_unsubscribe'?'email-unsubscribe/v1':intakeExecution.kind==='reply_owner'?`telegram-owner-reply/v${sourceIntake.replyProtocolVersion??1}`:intakeExecution.kind==='verify_owner_reply'?`telegram-owner-reply-read/v${sourceIntake.replyProtocolVersion??1}`:scope.skillId==='email-imap-smtp'?'email-message-read/v1':scope.skillId==='max-web'?'max-message-read/v1':'telegram-message-read/v1'):sourceAcknowledgement
          ?(scope.skillId==='email-imap-smtp'?'email-read-state/v1':scope.skillId==='max-web'?'max-message-ack/v1':'telegram-message-ack/v1'):setupCommand?interactiveProtocol:protocol.protocol)
        || admission.command!==(sourceProcessor?'source-original':sourceIntake?(intakeExecution.kind==='email_unsubscribe'?'unsubscribe-reference':intakeExecution.kind==='reply_owner'?'reply-reference':intakeExecution.kind==='verify_owner_reply'?(sourceIntake.replyProtocolVersion===2?'reply-reference':'read'):'read-reference'):sourceAcknowledgement?'ack-reference':setupCommand?interactiveCommand:'monitor')
        || admission.pollIntervalSeconds!==300 || admission.maximumDurationMs!==(interactive?10*60_000:60_000)
        || typeof admission.issuedAt!=='string' || typeof admission.expiresAt!=='string'
        || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(admission.issuedAt)
        || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(admission.expiresAt)
        || !Number.isFinite(issued) || !Number.isFinite(expires) || ((sourceAcknowledgement||sourceIntake)?expires-issued<=0||expires-issued>maximumBudgetMs:expires-issued!==maximumBudgetMs)
        || resolution.localIdentity?.companyId!==scope.companyId || resolution.localIdentity?.projectId!==scope.projectId
        || resolution.artifact.skillId!==executionSkillId || resolution.artifact.contentProtection!=='plain'
        || resolution.trust.level!=='platform_verified' || resolution.trust.artifactLevel!=='platform_verified'
        || resolution.trust.requiresDeviceConsent || resolution.companyConnection?.secretBindings.length
        || resolution.companyConnection && !resolution.companyConnection.configured
        || sourceProcessor&&resolution.companyConnection!==null) fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
      if(admission.audioProcessorProtocolVersion!==undefined&&(sourceProcessor||!sourceIntake||scope.skillId!=='telegram-mtproto'
        ||admission.audioProcessorProtocolVersion!==1))fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
      audioProcessorProtocolVersion=admission.audioProcessorProtocolVersion??0;
      const url=new URL(resolution.packageUrl,origin);
      // The native encrypted setup adapter binds its exact registration as
      // well as the immutable owner account intent. Reuse the same selected
      // package path; no setup flag can borrow an unrelated source scope.
      // Native encrypted intake read/reply selects its source exactly like
      // monitor/ACK. Keep those query coordinates in the strict URL equality
      // check; rejecting them breaks intake, ignoring them would widen scope.
      const packageSelection=sourceSelection??((encryptedCompany||sourceProcessor)&&sourceIntake?{sourceId:sourceIntake.sourceId,expectedRevision:sourceIntake.expectedRevision}
        :encryptedCompany&&sourceAcknowledgement?{sourceId:sourceAcknowledgement.sourceId,expectedRevision:sourceAcknowledgement.sourceRevision}
        :encryptedCompany&&accountSetup?{sourceId:accountSetup.sourceId,expectedRevision:accountSetup.expectedRevision}:null);
      const query={companyId:scope.companyId,...(scope.projectId?{projectId:scope.projectId}:{}),skillId:scope.skillId,
        expectedReleaseId:resolution.releaseId,artifactId:resolution.artifact.id,
        ...(sourceProcessor?{sourceProcessor,processorIntakeId:sourceIntake.intakeId}:{}),
        ...(packageSelection?{sourceId:packageSelection.sourceId,sourceRevision:String(packageSelection.expectedRevision)}:{}),
        ...(accountSetup?{accountSetupSourceId:accountSetup.sourceId,accountSetupRevision:String(accountSetup.expectedRevision),
          ...(setupCommand?{accountSetupOperation:accountSetup.operation}:{})}:{})};
      if(url.origin!==origin || url.pathname!==`${ASSISTANT_SOURCE_PREFIX}/package` || url.hash
        || [...url.searchParams.keys()].length!==Object.keys(query).length
        || Object.entries(query).some(([key,value])=>url.searchParams.get(key)!==value)) fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
      if(sourceAcknowledgement){
        const approved=admission.acknowledgement;
        const modelRead=Boolean(sourceAcknowledgement.intakes);
        const wanted=modelRead?sourceAcknowledgement.intakes.flatMap(row=>row.eventIds.map(eventId=>({intakeId:row.intakeId,eventId})))
          :sourceAcknowledgement.receipts.flatMap(row=>row.eventOrdinals.map(eventOrdinal=>({receiptId:row.receiptId,eventOrdinal})));
        if(!object(approved)||Object.keys(approved).sort().join(',')!==(sourceAcknowledgement.verifyOnly
          ?'localAccountId,schemaVersion,slots,sourceId,sourceRevision,verifyOnly':'localAccountId,schemaVersion,slots,sourceId,sourceRevision')
          ||approved.verifyOnly!==sourceAcknowledgement.verifyOnly
          ||approved.schemaVersion!==(modelRead?2:1)||approved.sourceId!==sourceAcknowledgement.sourceId
          ||approved.sourceRevision!==sourceAcknowledgement.sourceRevision||approved.localAccountId!==acknowledgementExecution.accountId
          ||!Array.isArray(approved.slots)||approved.slots.length!==wanted.length
          ||approved.slots.some((row,index)=>modelRead
            ?!object(row)||Object.keys(row).sort().join(',')!=='eventId,intakeId'
              ||row.intakeId!==wanted[index].intakeId||row.eventId!==wanted[index].eventId
              ||!acknowledgementExecution.slots.some(slot=>slot.intakeId===row.intakeId&&slot.eventId===row.eventId)
            :!object(row)||Object.keys(row).sort().join(',')!=='eventOrdinal,receiptId,routeId'
              ||row.receiptId!==wanted[index].receiptId||row.eventOrdinal!==wanted[index].eventOrdinal||!UUID.test(row.routeId??'')
              ||!acknowledgementExecution.slots.some(slot=>slot.receiptId===row.receiptId&&slot.routeId===row.routeId&&slot.eventOrdinal===row.eventOrdinal)))
          fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
        acknowledgement=Object.freeze({artifactId:id(resolution.artifact.id),releaseId:id(resolution.releaseId),
          memberId:id(resolution.localIdentity.memberId),connectionId:resolution.localIdentity.connectionId??null,slots:approved.slots,
          ...(approved.verifyOnly?{verifyOnly:true}:{})});
      }else if(admission.acknowledgement!==undefined)fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
      if(sourceIntake){
        const approved=admission.intake,unsubscribing=intakeExecution.kind==='email_unsubscribe',routing=['route_existing','conversation_history'].includes(intakeExecution.kind),replying=intakeExecution.kind==='reply_owner',verifying=intakeExecution.kind==='verify_owner_reply';
        if(!object(approved)||Object.keys(approved).sort().join(',')!==['eventId','intakeId','localAccountId',...(unsubscribing?['kind','receiptId','attemptId']:routing?['kind','eventIds']:['ownerExternalUserId','ownerIdentityId',...((replying||verifying)?['kind','receiptId']:[]),...(verifying?['verificationMessageId']:[])]),'schemaVersion','sourceId','sourceRevision','threadId',...(intakeExecution.replyDocument?['replyFile']:[]),...(sourceIntake.preparedReplyDeliveryProtocolVersion===1?['preparedReplyDeliveryProtocolVersion']:[]),...(scope.skillId==='max-web'?['maxChatUrl',...(maxAccountDiscovery?['maxAccountDiscovery']:[])]:[])].sort().join(',')
          ||approved.preparedReplyDeliveryProtocolVersion!==sourceIntake.preparedReplyDeliveryProtocolVersion
          ||approved.schemaVersion!==1||approved.intakeId!==sourceIntake.intakeId||approved.sourceId!==sourceIntake.sourceId
          ||approved.sourceRevision!==sourceIntake.expectedRevision||approved.localAccountId!==intakeExecution.accountId
          ||approved.eventId!==intakeExecution.eventId||approved.threadId!==intakeExecution.threadId
          ||unsubscribing&&(approved.kind!=='email_unsubscribe'||approved.attemptId!==sourceIntake.unsubscribeAttemptId||!UUID.test(approved.receiptId??''))
          ||intakeExecution.replyDocument&&JSON.stringify(assistantReplyFileSelection(approved.replyFile))!==JSON.stringify({workspaceId:intakeExecution.replyDocument.workspaceId,workspaceHead:intakeExecution.replyDocument.workspaceHead})
          ||(replying||verifying)&&(approved.kind!==(verifying?'verify_owner_reply':'reply_owner')||approved.receiptId!==sourceIntake.replyReceiptId
            ||verifying&&approved.verificationMessageId!==sourceIntake.replyVerificationMessageId
            ||approved.ownerExternalUserId!==intakeExecution.runtimeArguments[2])
          ||scope.skillId==='max-web'&&(maxAccountDiscovery?approved.maxChatUrl!==null||approved.maxAccountDiscovery!==true:!assistantMaxChatUrl(approved.maxChatUrl)||approved.maxChatUrl!==intakeExecution.runtimeArguments[2])
          ||(!unsubscribing&&(routing?approved.kind!==intakeExecution.kind||JSON.stringify(approved.eventIds)!==JSON.stringify(intakeExecution.eventIds)
            :!UUID.test(approved.ownerIdentityId??'')||!(/^[1-9]\d{0,18}$/u).test(approved.ownerExternalUserId??''))))fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
        intakeAdmission=Object.freeze({artifactId:id(resolution.artifact.id),releaseId:id(resolution.releaseId),memberId:id(resolution.localIdentity.memberId),
          connectionId:resolution.localIdentity.connectionId??null,...(unsubscribing?{kind:'email_unsubscribe'}:routing?{kind:intakeExecution.kind}:{...(replying?{kind:'reply_owner'}:verifying?{kind:'verify_owner_reply'}:{}),ownerIdentityId:approved.ownerIdentityId,ownerExternalUserId:approved.ownerExternalUserId})});
      }else if(admission.intake!==undefined)fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
      if(accountSetup){
        const approved=admission.accountSetup;
        if(!object(approved) || Object.keys(approved).sort().join(',')!==['localAccountId','operation','schemaVersion','sourceId','sourceRevision',...(approved.operation==='bind'?['bindingOrigin']:[])].sort().join(',')
          || approved.schemaVersion!==1 || (setupCommand?approved.operation!==accountSetup.operation:!['create','bind'].includes(approved.operation)) || approved.sourceId!==accountSetup.sourceId
          || approved.sourceRevision!==accountSetup.expectedRevision || !UUID.test(approved.localAccountId??'')
          || !UUID.test(resolution.localIdentity.memberId??''))fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
        const bound={accountId:id(approved.localAccountId),memberId:id(resolution.localIdentity.memberId),
          connectionId:resolution.localIdentity.connectionId??null};
        if(setupCommand)interactiveSetup=Object.freeze({...bound,artifactId:id(resolution.artifact.id),releaseId:id(resolution.releaseId)});
        else {
          if(approved.operation==='bind'&&(!object(approved.bindingOrigin)||Object.keys(approved.bindingOrigin).sort().join(',')!=='companyId,connectionId,memberId'
            ||!UUID.test(approved.bindingOrigin.companyId)||!UUID.test(approved.bindingOrigin.memberId)||approved.bindingOrigin.connectionId!==null
            ||approved.bindingOrigin.companyId===scope.companyId))fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
          creation=Object.freeze({...bound,operation:approved.operation,...(approved.operation==='bind'?{bindingOrigin:{companyId:approved.bindingOrigin.companyId,memberId:approved.bindingOrigin.memberId}}:{})});
        }
      }else if(admission.accountSetup!==undefined)fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
      // The wire date pair bounds duration, not local wall time. Original
      // monotonic start already charged transport latency before this response.
      budgetMs=Math.min(budgetMs,expires-issued);packagePath=resolution.packageUrl;
      await assertCurrent();
    },
    allowsSourceAudioProcessor:()=>audioProcessorProtocolVersion===1,
    async remainingMs(){await assertCurrent();return Math.floor(budgetMs-(monotonic()-startedAt));},
    close(){active=false;},
  });
};

/** Strip native monitor output to a private structural page before queue I/O.
 * Never return the provider envelope, Error/cause or optional content fields.
 * An error/gap is not an empty page and never supplies a replacement cursor. */
export const projectAssistantMonitorPage = (result,{skillId,cursor=null,chat=null,initialUnread=false,initialAccountCursor=null,nativeMax=false}) => {
  const invalid=()=>fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
  if(!object(result) || !Number.isSafeInteger(result.exitCode) || typeof result.stdout!=='string'
    || Buffer.byteLength(result.stdout,'utf8')>1024*1024 || !Object.hasOwn(SOURCE_PROTOCOLS,skillId))invalid();
  let raw;try{raw=JSON.parse(result.stdout);}catch{
    if(result.exitCode!==0)throw skillRuntimeExitError(result.exitCode);
    invalid();
  }
  if(result.exitCode!==0){
    const prefix={ 'telegram-mtproto':'TELEGRAM','email-imap-smtp':'EMAIL','max-web':'MAX' }[skillId];
    const allowed=ASSISTANT_SOURCE_MONITOR_ERROR_CODES.filter(code=>code.startsWith(`${prefix}_MONITOR_`));
    if(object(raw)&&allowed.includes(raw.code))fail(raw.code);
    // Reuse the shared exact provider-error decoder, then narrow it to passive
    // operational failures. Setup/password/QR codes never become a monitor
    // diagnosis. Prose/details/retry hints remain private; this code grants no
    // login, reset, replay, ACK, source generation or cursor change.
    const failure=skillSetupExitError(result.exitCode,{skillId,stderr:result.stdout});
    if(SOURCE_OPERATIONAL_TELEGRAM_ERROR_CODES.includes(failure.details.providerCode))
      fail(`ASSISTANT_SOURCE_MONITOR_${failure.details.providerCode}`);
    throw skillRuntimeExitError(result.exitCode);
  }
  if(!object(raw))invalid();
  const ref=value=>typeof value==='string' && value.length>0 && value.length<=512 && !/[\x00-\x20\x7f]/u.test(value);
  const digest=value=>typeof value==='string' && /^[a-f0-9]{64}$/u.test(value);
  const positive=value=>typeof value==='string' && /^[1-9]\d{0,18}$/u.test(value);
  const peer=value=>typeof value==='string' && /^-?[1-9]\d{0,18}$/u.test(value);
  const cursorRef=value=>sourceCursor(value,skillId);
  const channel=typeof chat==='string' && /^-[1-9]\d{0,18}$/u.test(chat)
    && BigInt(chat)<-1000000000000n && BigInt(chat)>-9223372036854775808n;
  const backfill=raw.coverage?.historicalBackfill===true;
  const accountInterval=raw.coverage?.initialAccountInterval===true;
  const unreadInterval=raw.coverage?.initialUnreadOnly===true;
  const emailInitial=skillId==='email-imap-smtp'&&initialUnread;
  const maxInitial=nativeMax&&skillId==='max-web'&&initialUnread;
  if(typeof nativeMax!=='boolean'||nativeMax&&skillId!=='max-web')invalid();
  if(nativeMax&&chat===null){
    const previous=cursor===null?null:maxAccountPosition(cursor),next=maxAccountPosition(raw.nextCursor),seed=maxAccountPosition(raw.initialAccountCursor);
    if(initialUnread||initialAccountCursor!==null||cursor!==null&&!previous||!next||!seed
      ||previous&&(previous.scope!==next.scope||next.startedAt<previous.startedAt)
      ||seed.scope!==next.scope||raw.initialAccountCursor!==(cursor??raw.nextCursor)
      ||raw.schemaVersion!==1||raw.baselineOnly!==true||raw.hasMore!==false||!Array.isArray(raw.events)||raw.events.length
      ||raw.coverage?.accountDiscovery!==true||raw.coverage.nativeDialogIds!==true||raw.coverage.complete!==true
      ||raw.coverage.snapshotAtomic!==false||raw.coverage.unreadOnly!==false||raw.coverage.newMessagesOnly!==true||raw.readState?.readReceiptsSent!==false
      ||!Array.isArray(raw.conversationsToSync)||raw.conversationsToSync.length>1000
      ||cursor===null&&raw.conversationsToSync.length>0
      ||new Set(raw.conversationsToSync).size!==raw.conversationsToSync.length
      ||raw.conversationsToSync.some(value=>!assistantMaxChatUrl(`https://web.max.ru/${value}`)))invalid();
    return {schemaVersion:1,baselineOnly:true,events:[],nextCursor:raw.nextCursor,hasMore:false,
      conversationsToSync:[...raw.conversationsToSync],initialAccountCursor:raw.initialAccountCursor};
  }
  if(nativeMax&&!assistantMaxChatUrl(chat))invalid();
  const maxSeed=nativeMax&&initialAccountCursor!==null;
  if(maxSeed){
    if(initialUnread||cursor!==null||!maxAccountPosition(initialAccountCursor)||raw.coverage?.initialAccountInterval!==true||raw.coverage.newMessagesOnly!==true
      ||raw.coverage.snapshotAtomic!==false||backfill!==(raw.events?.length>0)||raw.baselineOnly!==(raw.events?.length===0))invalid();
  }
  let emailPrevious=null,emailNext=null;
  if(typeof initialUnread!=='boolean')invalid();
  if(emailInitial){
    if(chat!==null||initialAccountCursor!==null||accountInterval)invalid();
    if(cursor===null){
      const forward=emailMonitorPosition(raw.nextCursor,false),seed=emailMonitorPosition(raw.initialUnreadCursor,true);
      if(!forward||!seed||seed.scope!==forward.scope||seed.uidValidity!==forward.uidValidity
        ||seed.lastUid!==0||seed.throughUid!==forward.lastUid||raw.coverage?.initialUnreadBackfillAvailable!==true
        ||raw.hasMore!==false||backfill||unreadInterval)invalid();
    }else{
      emailPrevious=emailMonitorPosition(cursor,true);emailNext=emailMonitorPosition(raw.nextCursor,true);
      if(!emailPrevious||!emailNext||emailNext.scope!==emailPrevious.scope||emailNext.uidValidity!==emailPrevious.uidValidity
        ||emailNext.throughUid!==emailPrevious.throughUid||emailNext.lastUid<emailPrevious.lastUid
        ||raw.hasMore!==(emailNext.lastUid<emailNext.throughUid)||raw.hasMore&&emailNext.lastUid===emailPrevious.lastUid
        ||!backfill||!unreadInterval||raw.coverage?.snapshotAtomic!==false
        ||raw.coverage.backfillThroughUid!==String(emailPrevious.throughUid)||raw.initialUnreadCursor!==undefined
        ||raw.coverage.initialUnreadBackfillAvailable===true)invalid();
    }
  }else if(typeof raw.initialUnreadCursor!=='undefined'||raw.coverage?.initialUnreadBackfillAvailable===true)invalid();
  if(maxInitial){
    if(cursor!==null||initialAccountCursor!==null||raw.coverage?.initialUnreadOnly!==true||raw.coverage.snapshotAtomic!==false
      ||backfill!==(raw.events?.length>0)||raw.baselineOnly!==(raw.events?.length===0))invalid();
  }
  if(!emailInitial&&!maxInitial&&!maxSeed&&(initialUnread && (skillId!=='telegram-mtproto' || !channel || cursor!==null)
    || initialAccountCursor!==null && (initialUnread || skillId!=='telegram-mtproto' || !channel || cursor!==null || !cursorRef(initialAccountCursor))
    || backfill && (skillId!=='telegram-mtproto' || !channel || accountInterval===unreadInterval
      || accountInterval && raw.coverage.earlierEditsIncluded!==false || raw.coverage.snapshotAtomic!==false || raw.hasMore!==true)
    || !backfill && (accountInterval||unreadInterval)
    || initialUnread && (!backfill || !unreadInterval) || initialAccountCursor!==null && (!backfill || !accountInterval)))invalid();
  if(raw.schemaVersion!==1 || typeof raw.baselineOnly!=='boolean' || !maxInitial&&!maxSeed&&raw.baselineOnly!==(cursor===null && (!initialUnread||emailInitial) && initialAccountCursor===null)
    || !Array.isArray(raw.events) || raw.events.length>100 || raw.baselineOnly && raw.events.length
    || typeof raw.hasMore!=='boolean' || !cursorRef(raw.nextCursor)
    || !backfill && raw.coverage?.historicalBackfill!==false || raw.readState?.readReceiptsSent!==false)invalid();
  if(skillId==='email-imap-smtp' && raw.coverage.bodyContentRead!==false
    || skillId==='max-web' && (raw.coverage.ownerIdentityAvailable!==nativeMax
      ||nativeMax&&raw.coverage.nativeMessageVerified!==true
      || raw.coverage.earlierEditsIncluded!==false || raw.coverage.otherChatsIncluded!==false))invalid();
  const seen=new Set();
  const events=raw.events.map(row=>{
    if(!object(row) || !ref(row.id) || !digest(row.revision) || !['new','edit','delete'].includes(row.kind))invalid();
    const key=JSON.stringify([row.id,row.revision]);if(seen.has(key))invalid();seen.add(key);
    if(skillId==='email-imap-smtp'){
      if(row.kind!=='new' || !positive(row.uid) || !positive(row.uidValidity)
        || row.id!==`uid:${row.uidValidity}:${row.uid}` || raw.coverage.bodyContentRead!==false)invalid();
      if(row.conversationKey!==undefined&&(!assistantConversationKeyMatches('email',row.conversationKey)
        ||raw.coverage.conversationHeadersRead!==true))invalid();
      return {id:row.id,revision:row.revision,kind:row.kind,uid:row.uid,uidValidity:row.uidValidity,
        ...(row.conversationKey===undefined?{}:{conversationKey:row.conversationKey})};
    }
    if(!ref(row.chatId) || !ref(row.messageId))invalid();
    const event={id:row.id,revision:row.revision,kind:row.kind,chatId:row.chatId,messageId:row.messageId};
    if(skillId==='telegram-mtproto'){
      if(!peer(row.chatId) || !positive(row.messageId) || row.id!==`message:${row.chatId}:${row.messageId}`
        || chat!==null && row.chatId!==chat)invalid();
      // Older signed providers may still omit this capability; keep their
      // passive cursor protocol usable, but do not invent a routable key.
      if(row.conversationKey!==undefined){
        if(typeof row.conversationKey!=='string'||!/^telegram-conversation\/v1\.[0-9a-f]{64}$/u.test(row.conversationKey))invalid();
        event.conversationKey=row.conversationKey;
      }
      if(row.kind!=='delete'){
        if(row.topicId!==null && !positive(row.topicId) || row.senderUserId!==null && !positive(row.senderUserId)
          || row.senderNamespace!==(row.senderUserId===null?null:'telegram_user_id')
          || ['outgoing','forwarded','viaBot'].some(key=>typeof row[key]!=='boolean'))invalid();
        Object.assign(event,{topicId:row.topicId,senderUserId:row.senderUserId,senderNamespace:row.senderNamespace,
          outgoing:row.outgoing,forwarded:row.forwarded,viaBot:row.viaBot});
      }
    }else{
      if(nativeMax){
        if(row.kind==='delete'||row.chatId!==chat.slice('https://web.max.ru/'.length)||!/^[1-9]\d{0,38}$/u.test(row.messageId)
          ||row.id!==`message:${row.chatId}:${row.messageId}`||!assistantConversationKeyMatches('max',row.conversationKey)
          ||row.senderUserId!==null&&!positive(row.senderUserId)||row.senderNamespace!==(row.senderUserId===null?null:'max_user_id')
          ||typeof row.outgoing!=='boolean'||typeof row.forwarded!=='boolean')invalid();
        Object.assign(event,{conversationKey:row.conversationKey,senderUserId:row.senderUserId,senderNamespace:row.senderNamespace,
          outgoing:row.outgoing,forwarded:row.forwarded});
      }else{
        if(row.kind==='delete' || row.id!==`message:${row.messageId}` || row.senderUserId!==null
          || row.senderNamespace!==null || raw.coverage.ownerIdentityAvailable!==false)invalid();
        Object.assign(event,{senderUserId:null,senderNamespace:null});
      }
    }
    // A closed provider-derived signal grants only wake eligibility. It is
    // neither sender/owner proof nor routing, read or ACK authority. Legacy
    // providers remain readable; the coordinator refuses incoming pages which
    // cannot distinguish direct requests before advancing their cursor.
    if(row.attention!==undefined){
      if(!['direct','mention','reply','none'].includes(row.attention)||row.kind==='delete'
        ||row.outgoing===true&&row.attention!=='none')invalid();
      event.attention=row.attention;
    }
    return event;
  });
  if(emailPrevious&&events.some(row=>row.uidValidity!==String(emailPrevious.uidValidity)
    ||BigInt(row.uid)<=BigInt(emailPrevious.lastUid)||BigInt(row.uid)>BigInt(emailNext.lastUid)))invalid();
  if(nativeMax){
    const previous=cursor===null?null:maxMonitorPosition(cursor),next=maxMonitorPosition(raw.nextCursor);
    if(!next||cursor!==null&&!previous||previous&&previous.scope!==next.scope
      ||new Set(events.map(row=>row.conversationKey)).size>1
      ||events.length&&(next.anchorId!==events.at(-1).messageId||next.anchorRevision!==events.at(-1).revision)
      ||!events.length&&previous&&(previous.anchorId!==next.anchorId||previous.anchorRevision!==next.anchorRevision)
      ||raw.hasMore&&!events.length)invalid();
  }
  const page={schemaVersion:1,baselineOnly:raw.baselineOnly,events,nextCursor:raw.nextCursor,hasMore:raw.hasMore,
    ...(backfill?{[accountInterval?'initialAccountBackfill':'initialUnreadBackfill']:true}:{}),
    ...(emailInitial&&cursor===null?{initialUnreadCursor:raw.initialUnreadCursor}:{}),
    ...(maxSeed?{initialAccountBackfill:true}:{})};
  if(skillId==='telegram-mtproto'){
    const list=(value,validator)=>{
      if(!Array.isArray(value) || value.length>100 || value.some(item=>!validator(item)) || new Set(value).size!==value.length)invalid();
      return [...value];
    };
    if(raw.stream?.kind!==(chat===null?'account_cloud':'channel') || raw.stream.chatId!==chat
      || raw.readState.viewsRegistered!==false || raw.coverage.secretChatsIncluded!==false
      || raw.coverage.otherChannelStreamsIncluded!==false)invalid();
    page.channelsToSync=list(raw.channelsToSync,positive);
    page.unresolvedDeletionIds=list(raw.unresolvedDeletionIds,positive);
  }
  return page;
};

/** One bounded model-free read through the same verifier, local-account
 * selector and materialized executor as a human skill invocation. This helper
 * does not register a source, acknowledge a message, advance SQLite or create
 * a task; the coordinator owns those independent durable transitions. */
/** One shared native materialization path for a passive source page and the
 * owner's empty-account setup. It is not an executor or an admission cache.
 * Setup refreshes native authority after materialization, charging both reads
 * to the ORIGINAL monotonic budget; no account/provider mutation is retried. */
export const withAssistantSourcePackage = async ({identity,host,store,scope,sourceSelection=null,accountSetup=null,sourceAcknowledgement=null,acknowledgementExecution=null,sourceIntake=null,intakeExecution=null,sourceProcessor=null,signal},action) => {
  scope=sourceScope(scope);
  if(sourceAcknowledgement!==null)sourceAcknowledgement=normalizeAssistantSourceAcknowledgement(sourceAcknowledgement);
  if(typeof action!=='function')fail('ASSISTANT_SOURCE_INVALID_INPUT');
  const startedAt=performance.now(),controller=new AbortController();
  const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
  // A separately native-admitted form has a fixed ten-minute outer budget,
  // including preparation; the provider retains its shorter input deadline.
  // This is not a longer passive reader or
  // a caller-controlled timeout; both resolves and bootstrap charge this clock.
  const timer=setTimeout(()=>controller.abort(),['configure','login'].includes(accountSetup?.operation)?10*60_000:120_000);
  let profile;
  try{
    // Import the existing engine lazily: discovery/pairing never initializes
    // the human vault, account catalogue or package cache just by importing us.
    const engine=await import('./trelio-workspace.mjs');
    const resolve=async()=>{
      if(combined.aborted)fail('ASSISTANT_SOURCE_DEADLINE');
      const token=await profile.requireToken(identity.origin);
      const response=await engine.request(identity.origin,token,`${ASSISTANT_SOURCE_PREFIX}/resolve`,{
        method:'POST',body:JSON.stringify({...scope,expectedReleaseId:null,...(sourceSelection?{sourceSelection}:{}),...(accountSetup?{accountSetup}:{}),...(sourceAcknowledgement?{sourceAcknowledgement}:{}),...(sourceIntake?{sourceIntake}:{}),...(sourceProcessor?{sourceProcessor}:{})}),
        headers:{'content-type':'application/json'},signal:combined,maximumErrorResponseBytes:16_384});
      const bytes=await engine.readBoundedResponseBuffer(response,512*1024,'Source resolution');
      let raw;try{raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}finally{bytes.fill(0);}
      const hydrated=await profile.hydrateResolution(raw,engine,combined);
      const resolution=engine.normalizeResolvedSkillRuntimeArtifact(hydrated.rawResolution,{transportProfile:'assistant_source'});
      await profile.bindResolution(resolution,raw.sourceAdmission);
      // A structural source inventory intentionally remains readable after
      // encryption-device revocation. It cannot authorize later plaintext.
      // Retain only this native recipient/envelope identity in transient RAM;
      // no payload, key, audio/transcript or new private ledger is introduced.
      const deliveryBinding=raw.sourceEncryption?Object.fromEntries(
        ['recipientDeviceId','envelopeId','scopeId','scopeEpoch'].map(key=>[key,raw.sourceEncryption[key]])):null;
      raw=null;
      return {resolution,token,companyEncryption:hydrated.companyEncryption,deliveryBinding};
    };
    const assertSameResolution=(fresh,baseline)=>{
      if(JSON.stringify(fresh.resolution.companyConnection)!==JSON.stringify(baseline.resolution.companyConnection)
        ||JSON.stringify(fresh.resolution.localIdentity)!==JSON.stringify(baseline.resolution.localIdentity)
        ||JSON.stringify(fresh.deliveryBinding)!==JSON.stringify(baseline.deliveryBinding))fail('ASSISTANT_SOURCE_BINDING_CHANGED');
      if(fresh.resolution.artifact.id!==baseline.resolution.artifact.id
        ||fresh.resolution.artifact.packageSha256!==baseline.resolution.artifact.packageSha256
        ||fresh.resolution.releaseId!==baseline.resolution.releaseId)fail('AGENT_SKILL_RELEASE_CHANGED');
    };
    profile=await createAssistantSourceRuntimeProfile({identity,host,store,scope,sourceSelection,accountSetup,sourceAcknowledgement,acknowledgementExecution,sourceIntake,intakeExecution,sourceProcessor,startedAt});
    // Positively select the validated original-read grammar, not a growing
    // list of effects to exclude. ASR borrows that SAME read-reference scope;
    // replies, ACK, setup and one-click unsubscribe never become late reads.
    const readOnlyIntake=sourceIntake!==null&&intakeExecution?.runtimeArguments?.[0]==='read-reference'
      &&(intakeExecution.kind===undefined||['route_existing','conversation_history'].includes(intakeExecution.kind));
    const initial=await engine.withWorkspaceExecutionProfile(profile,async()=>{
      const {resolution,token,companyEncryption,deliveryBinding}=await resolve();
      const materialized=await engine.materializeResolvedAgentSkillRuntime({origin:identity.origin,token,resolution,companyEncryption,
        requestOptions:{signal:combined,maximumErrorResponseBytes:16_384}});
      await profile.remainingMs();
      const capabilities=materialized.artifact.parsedPackage.capabilities;
      if(!(sourceProcessor?['local-session']:['network','local-session','local-accounts-v1']).every(value=>capabilities.includes(value))
        || capabilities.includes('secret-checkout'))fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
      const refresh=Boolean(accountSetup||sourceAcknowledgement||sourceIntake||companyEncryption);
      if(!refresh)return {result:await action({engine,profile,materialized,resolution,signal:combined})};
      return {materialized,resolution,deliveryBinding,refresh};
    });
    if(!initial.refresh)return initial.result;
    // Exit the first async profile before entering the fresh one. The common
    // engine deliberately refuses nested profile replacement; retain that
    // device/human-isolation guard and its closed tombstone semantics.
    profile.close();
    profile=await createAssistantSourceRuntimeProfile({identity,host,store,scope,sourceSelection,accountSetup,sourceAcknowledgement,acknowledgementExecution,sourceIntake,intakeExecution,sourceProcessor,startedAt});
    const result=await engine.withWorkspaceExecutionProfile(profile,async()=>{
      const fresh=await resolve();
      assertSameResolution(fresh,initial);
      return action({engine,profile,materialized:initial.materialized,resolution:fresh.resolution,signal:combined});
    });
    if(!readOnlyIntake)return result;
    // Original/ASR reads may spend time in local file/decoder I/O AFTER their
    // initial native admission. Re-admit through the SAME resolver before
    // delivery, including current grant, company mode and recipient. Exit the
    // old async profile first; never nest/replace one live execution profile.
    // Other profiles are excluded: a late refusal must never erase a
    // verified irreversible effect or turn it into permission to repeat it.
    profile.close();
    profile=await createAssistantSourceRuntimeProfile({identity,host,store,scope,sourceSelection,accountSetup,
      sourceAcknowledgement,acknowledgementExecution,sourceIntake,intakeExecution,sourceProcessor,startedAt});
    await engine.withWorkspaceExecutionProfile(profile,async()=>{
      assertSameResolution(await resolve(),initial);
      await intakeExecution.beforeInvoke();
      await profile.remainingMs();
    });
    return result;
  }catch(error){if(combined.aborted)fail('ASSISTANT_SOURCE_DEADLINE');throw error;}
  finally{clearTimeout(timer);profile?.close();}
};

/** Project only native company locators, never names, rules, encryption state,
 * execution settings or model-authored references. Discovery is not authority:
 * the existing writer still rechecks both principals and exact request scope. */
export const projectAssistantSetupCompanies = rows => {
  if(!Array.isArray(rows)||rows.length>256)fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  const seen=new Set();
  return Object.freeze(rows.map(row=>{
    if(!object(row)||!UUID.test(row.companyId??'')||seen.has(row.companyId)
      ||row.companySlug!==undefined&&(typeof row.companySlug!=='string'||!row.companySlug.length
        ||row.companySlug.length>120||/[\x00-\x20\x7f]/u.test(row.companySlug)))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    seen.add(row.companyId);
    return Object.freeze({companyId:row.companyId,...(row.companySlug===undefined?{}:{companySlug:row.companySlug})});
  }));
};

export const prepareAssistantLocalConnection = async ({identity,host,store,client,companyId,skillId,clientRequestId,signal}) => {
  companyId=companyId===null?null:id(companyId);clientRequestId=id(clientRequestId);
  if(!['telegram-mtproto','email-imap-smtp','max-web'].includes(skillId)||!identity||!client
    ||['origin','assistantId','deviceId'].some(key=>client.identity?.[key]!==identity[key]))fail('ASSISTANT_SOURCE_BINDING_CHANGED');
  if(companyId===null){
    if(typeof client.companies!=='function')fail('ASSISTANT_SOURCE_BINDING_CHANGED');
    const companies=projectAssistantSetupCompanies(await client.companies(signal));
    // The unambiguous choice belongs to code. Multiple/empty inventories never
    // reserve an account. Transport failure cannot masquerade as an empty list.
    if(companies.length!==1)return Object.freeze({state:companies.length?'company_selection_required':'company_unavailable',
      companies,skillId,clientRequestId,backgroundEnabled:false,loginVerified:false});
    companyId=companies[0].companyId;
    // Native creationRequestId is unique per assistant and binds the original
    // company too: a changed inventory after a lost response cannot redirect an
    // existing intent. The SAME writer returns its exact receipt or a conflict.
  }
  const source=await client.prepareLocalConnection({companyId,skillId,clientRequestId},signal);
  // Only the native-generated UUID may enter the existing account engine.
  // Preparation has an exact atomic catalogue receipt; it never launches a
  // provider or retries a human login. Revoked/replayed rows remain revoked.
  if(!['available','active'].includes(source.state))fail('ASSISTANT_SOURCE_SETUP_REQUIRED');
  const prepared=await prepareAssistantSourceAccount({identity,host,store,client,companyId,sourceId:source.id,signal});
  return Object.freeze({...prepared,companyId,backgroundEnabled:source.state==='active',
    nextAction:{tool:skillId==='telegram-mtproto'?'configure_assistant_telegram_source':skillId==='max-web'?'configure_assistant_max_source':'configure_assistant_email_source',
      arguments:{companyId,sourceId:source.id}}});
};

/** Owner-authorized empty account preparation through the SAME catalogue and
 * atomic intent receipt. A lost response never adopts or resets a session. */
export const prepareAssistantSourceAccount = async ({identity,host,store,client,companyId,sourceId,signal}) => {
  companyId=id(companyId);sourceId=id(sourceId);
  if(!identity || !client || typeof client.sourceAccounts!=='function'
    || ['origin','assistantId','deviceId'].some(key=>client.identity?.[key]!==identity[key]))fail('ASSISTANT_SOURCE_BINDING_CHANGED');
  // Discovery is desired configuration only. Native package admission below
  // independently repeats live owner/device/scope/generation and write scope;
  // a model-authored local JSON or an existing UUID can supply neither.
  const rows=await client.sourceAccounts(companyId,signal);
  const source=rows.find(row=>row.id===sourceId);
  if(!source || !['active','available'].includes(source.state) || source.provisionLocalAccount!==true&&!source.bindFromSourceId)fail('ASSISTANT_SOURCE_SETUP_REQUIRED');
  const scope={companyId,projectId:source.projectId,skillId:source.skillId};
  try{
    return await withAssistantSourcePackage({identity,host,store,scope,signal,
      accountSetup:{sourceId,expectedRevision:source.revision}},async({engine,profile,materialized,resolution,signal:currentSignal})=>{
      const executionContext={...scope,releaseId:resolution.releaseId,localIdentity:resolution.localIdentity,
        companyConnection:resolution.companyConnection};
      const prepare=async runtimeArguments=>{
        if(currentSignal.aborted)fail('ASSISTANT_SOURCE_DEADLINE');
        let output=null,count=0;
        const result=await engine.prepareSkillAccount({origin:identity.origin,artifact:materialized.artifact,
          runtimeDirectory:materialized.runtimeDirectory,executionContext,runtimeArguments,
          output:value=>{output=value;count++;}});
        await profile.remainingMs();
        if(currentSignal.aborted)fail('ASSISTANT_SOURCE_DEADLINE');
        if(!result.handled || count!==1 || !output?.ok || !Number.isSafeInteger(output.revision)
          || output.revision<0 || !Array.isArray(output.accounts) || output.accounts.length>64)fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
        return output;
      };
      const listed=await prepare(['account','list']);
      // The caller cannot choose an old provider reference, metadata or another
      // company. Only the native-authorized server-generated account UUID and
      // a fixed platform label enter this common host command. No provider is
      // launched: account commands are handled by the catalogue itself.
      const result=await prepare(['account',source.bindFromSourceId?'bind':'create','--id',source.localAccountId,
        ...(!source.bindFromSourceId?['--name',scope.skillId]:[]),'--expected-revision',String(listed.revision)]);
      if(result.id!==source.localAccountId || typeof result.replayed!=='boolean'
        || !result.accounts.some(account=>account.id===source.localAccountId&&account.bound===true))fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
      return Object.freeze({sourceId,localAccountId:source.localAccountId,state:'prepared',replayed:result.replayed,loginVerified:false});
    });
  }catch(error){
    rethrowAssistantSourceError(error,{signal,setup:true});
  }
};

/** The operator enters credentials ONLY in the existing provider's protected
 * browser form on this device. This helper cannot choose an old human account,
 * supply fields, invoke a terminal prompt or infer permission from EMPTY-create.
 * A saved configuration is not a network/login/readiness/processing receipt. */
const configureAssistantInteractiveSource = async ({identity,host,store,client,companyId,sourceId,signal},kind) => {
  companyId=id(companyId);sourceId=id(sourceId);
  if(!['win32','darwin'].includes(process.platform))fail('ASSISTANT_SOURCE_SETUP_UNAVAILABLE');
  if(!identity || !client || typeof client.sourceAccounts!=='function'
    || ['origin','assistantId','deviceId'].some(key=>client.identity?.[key]!==identity[key]))fail('ASSISTANT_SOURCE_BINDING_CHANGED');
  const rows=await client.sourceAccounts(companyId,signal),source=rows.find(row=>row.id===sourceId);
  const telegram=kind==='telegram',max=kind==='max'||kind==='max-verify',verify=kind==='max-verify';
  const skillId=max?'max-web':telegram?'telegram-mtproto':'email-imap-smtp',operation=verify?'verify_login':telegram||max?'login':'configure';
  if(!source || !['active','available'].includes(source.state) || source.skillId!==skillId
    || source.provisionLocalAccount!==true || source.interactiveSetupAllowed!==true)fail('ASSISTANT_SOURCE_SETUP_REQUIRED');
  const scope={companyId,projectId:source.projectId,skillId:source.skillId};
  try{
    return await withAssistantSourcePackage({identity,host,store,scope,signal,
      accountSetup:{sourceId,expectedRevision:source.revision,operation}},
    async({engine,profile,materialized,resolution,signal:currentSignal})=>{
      const executionContext={...scope,releaseId:resolution.releaseId,localIdentity:resolution.localIdentity,
        companyConnection:resolution.companyConnection};
      const args=max?[...(verify?['probe']:['login','--headed','--hold-ms','540000']),'--local-account',source.localAccountId]:
        // Telegram consumes the selected account solely from the host-owned
        // catalogue environment. Unlike email, its parser has no --account:
        // forwarding that invented option exits before bootstrap or QR input.
        telegram?['login','--local-account',source.localAccountId,'--qr']:
        ['configure','--local-account',source.localAccountId,'--account',source.localAccountId,'--password-input','browser'];
      const selected=await engine.prepareSkillAccount({origin:identity.origin,artifact:materialized.artifact,
        runtimeDirectory:materialized.runtimeDirectory,executionContext,runtimeArguments:args});
      if(selected.handled || selected.account?.id!==source.localAccountId)fail('ASSISTANT_SOURCE_ACCOUNT_REQUIRED');
      executionContext.account=selected.account;
      const remaining=await profile.remainingMs();
      if(currentSignal.aborted || remaining<1000)fail('ASSISTANT_SOURCE_DEADLINE');
      const result=await engine.runMaterializedAgentSkill({artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,
        executionContext,runtimeArguments:selected.runtimeArguments,captureOutput:true,captureExitCode:true,
        captureMode:'assistant_source_setup',timeoutMs:verify?Math.min(60000,remaining):remaining,signal:currentSignal});
      await profile.remainingMs();
      if(currentSignal.aborted)fail('ASSISTANT_SOURCE_DEADLINE');
      const value=projectAssistantSourceSetupResult(result,{skillId});
      if(max){
        // Closing a login window or reaching its hold limit proves no login.
        // Drop the provider's private profile/path/fingerprint and never repeat
        // the handoff automatically. A fresh native probe is a separate read.
        if(result.exitCode!==0||!object(value)|| (verify
          ?value.authenticated!==true||value.searchReady!==true
          :value.opened!==true||value.sessionVerified!==false||!['window_closed','hold_expired'].includes(value.handoffCompletion)))
          fail('ASSISTANT_SOURCE_SETUP_UNAVAILABLE');
        const current=await client.sourceAccounts(companyId,currentSignal);await profile.remainingMs();
        if(!sameAssistantSourceRegistration(source,current.find(row=>row.id===sourceId)))fail('ASSISTANT_SOURCE_BINDING_CHANGED');
        return Object.freeze({sourceId,localAccountId:source.localAccountId,
          state:verify?'session_verified':'login_handoff_finished',sessionVerified:verify,
          incomingVerified:false,backgroundVerified:false,
          ...(verify?{}:{nextAction:{tool:'verify_assistant_max_source',arguments:{companyId,sourceId}}})});
      }
      if(telegram){
        if(result.exitCode!==0||!object(value)||value.authorized!==true)fail('ASSISTANT_SOURCE_SETUP_UNAVAILABLE');
        // The native Telegram account's ID/username and QR/login factors never
        // leave the provider boundary. Successful login does not identify the
        // assistant OWNER, approve new tasks, alter read-state or prove polling.
        const current=await client.sourceAccounts(companyId,currentSignal);await profile.remainingMs();
        if(!sameAssistantSourceRegistration(source,current.find(row=>row.id===sourceId)))fail('ASSISTANT_SOURCE_BINDING_CHANGED');
        return Object.freeze({sourceId,localAccountId:source.localAccountId,state:'session_authorized',
          incomingVerified:false,backgroundVerified:false});
      }
      if(result.exitCode!==0 || !object(value) || value.configured!==source.localAccountId || value.passwordInput!=='browser'
        || !['imap_smtp','smtp_only'].includes(value.connectionMode) || value.credentialStore!==(process.platform==='win32'?'dpapi':'keychain'))
        fail('ASSISTANT_SOURCE_SETUP_UNAVAILABLE');
      // Discard provider diagnostics, mailbox/address, config paths and labels.
      // Neither stdout nor the fact that the window closed is owner authority.
      return Object.freeze({sourceId,localAccountId:source.localAccountId,state:'configuration_saved',
        incomingEnabled:value.connectionMode==='imap_smtp',connectionVerified:false,
        ...(value.connectionMode==='imap_smtp'&&source.state==='active'?{nextAction:{tool:'verify_assistant_email_source',arguments:{companyId,sourceId}}}:{})});
    });
  }catch(error){rethrowAssistantSourceError(error,{signal,setup:true});}
};

export const configureAssistantEmailSource = input => configureAssistantInteractiveSource(input,'email');
/** Opens the SAME provider's protected QR/2FA page on the assistant computer.
 * The human scans/types there. No terminal prompts, app identity, login factor,
 * human-session import, credential copying or automatic retry enters this host. */
export const configureAssistantTelegramSource = input => configureAssistantInteractiveSource(input,'telegram');
/** SAME protected browser and account engine. Neither handoff nor a fresh
 * structural home probe grants owner identity, chat routing or read ACK. */
export const configureAssistantMaxSource = input => configureAssistantInteractiveSource(input,'max');
export const verifyAssistantMaxSource = input => configureAssistantInteractiveSource(input,'max-verify');

/** Registration equality is shared with the background coordinator. A late
 * pause/revoke/rebind must invalidate a verification just as it invalidates
 * a poll; a successful provider read cannot resurrect stale desired state. */
export const sameAssistantSourceRegistration = (left,right) => Boolean(left && right)
  && ['id','companyId','deviceId','localAccountId','projectId','skillId','state','revision'].every(key=>left[key]===right[key])
  &&(left.maxChatUrl??null)===(right.maxChatUrl??null)
  &&(left.bindFromSourceId??null)===(right.bindFromSourceId??null)
  &&(left.ownerTaskIntakeAllowed===true)===(right.ownerTaskIntakeAllowed===true)
  &&(left.autoUnsubscribe===true)===(right.autoUnsubscribe===true);

/** Independently verify incoming access AFTER a saved local configuration.
 * This reuses the exact passive reader and normal native/account/signature
 * gates. No SQLite is opened and the returned baseline/cursor/refs are thrown
 * away: testing a connection must not advance a live worker's durable position.
 * It checks INBOX metadata only, never SMTP, body processing or read-state.
 */
export const verifyAssistantEmailSource = async ({identity,host,store,client,companyId,sourceId,signal}) => {
  companyId=id(companyId);sourceId=id(sourceId);
  if(!identity || !client || typeof client.sourceAccounts!=='function'
    || ['origin','assistantId','deviceId'].some(key=>client.identity?.[key]!==identity[key]))fail('ASSISTANT_SOURCE_BINDING_CHANGED');
  const rows=await client.sourceAccounts(companyId,signal),source=rows.find(row=>row.id===sourceId);
  if(!source || source.state!=='active' || source.skillId!=='email-imap-smtp')fail('ASSISTANT_SOURCE_SETUP_REQUIRED');
  await readAssistantSourceMonitor({identity,host,store,signal,source:{companyId,projectId:source.projectId,
    skillId:source.skillId,accountId:source.localAccountId,cursor:null}});
  const current=(await client.sourceAccounts(companyId,signal)).find(row=>row.id===sourceId);
  if(signal?.aborted)fail('ASSISTANT_SOURCE_DEADLINE');
  if(!sameAssistantSourceRegistration(source,current))fail('ASSISTANT_SOURCE_BINDING_CHANGED');
  return Object.freeze({sourceId,localAccountId:source.localAccountId,state:'incoming_verified',
    verification:'imap_inbox_metadata',incomingVerified:true,outgoingVerified:false,
    queuePositionChanged:false,readStateChanged:false});
};

export const readAssistantSourceMonitor = async ({identity,host,store,client=null,source,signal}) => {
  if(!object(source) || Object.keys(source).some(key=>!['companyId','projectId','skillId','accountId','chat','folder','cursor','initialUnread','initialAccountCursor','sourceId','sourceRevision'].includes(key)))fail('ASSISTANT_SOURCE_INVALID_INPUT');
  const scope=sourceScope({companyId:source.companyId,projectId:source.projectId,skillId:source.skillId});
  const accountId=id(source.accountId),cursor=source.cursor??null,chat=source.chat??null,folder=source.folder??null;
  const initialUnread=source.initialUnread??false;
  const initialAccountCursor=source.initialAccountCursor??null;
  const channel=typeof chat==='string' && /^-[1-9]\d{0,18}$/u.test(chat)
    && BigInt(chat)<-1000000000000n && BigInt(chat)>-9223372036854775808n;
  const emailInitial=scope.skillId==='email-imap-smtp'&&initialUnread;
  const maxInitial=scope.skillId==='max-web'&&initialUnread;
  const maxAccount=scope.skillId==='max-web'&&chat===null;
  const maxSeed=scope.skillId==='max-web'&&initialAccountCursor!==null;
  if(typeof initialUnread!=='boolean' || maxInitial&&(cursor!==null||initialAccountCursor!==null)
    || initialUnread && !emailInitial&&!maxInitial && (scope.skillId!=='telegram-mtproto' || !channel || cursor!==null)
    ||emailInitial&&(chat!==null||initialAccountCursor!==null||cursor!==null&&!emailMonitorPosition(cursor,true))
    || initialAccountCursor!==null && (maxSeed?initialUnread||cursor!==null||!assistantMaxChatUrl(chat)||!maxAccountPosition(initialAccountCursor):initialUnread || scope.skillId!=='telegram-mtproto' || !channel || cursor!==null || !sourceCursor(initialAccountCursor,scope.skillId))
    || cursor!==null && !sourceCursor(cursor,scope.skillId)
    || scope.skillId==='telegram-mtproto' && (folder!==null || chat!==null && !/^-?[1-9]\d{0,18}$/u.test(chat))
    || scope.skillId==='max-web' && (folder!==null || !maxAccount&&!assistantMaxChatUrl(chat) ||maxAccount&&(initialUnread||initialAccountCursor!==null||cursor!==null&&!maxAccountPosition(cursor)))
    || scope.skillId==='email-imap-smtp' && (chat!==null || folder!==null && (typeof folder!=='string' || !folder.length || folder.length>256 || /[\x00-\x1f\x7f]/u.test(folder))))fail('ASSISTANT_SOURCE_INVALID_INPUT');
  // One original upper bound covers owner-selected additional-company binding
  // AND the read. Binding reuses the exact native intent/atomic catalogue receipt;
  // it never imports, copies a credential, logs in or retries a provider action.
  signal=signal?AbortSignal.any([signal,AbortSignal.timeout(120_000)]):AbortSignal.timeout(120_000);
  try{
    if(client && source.sourceId!==undefined && cursor===null){
      if(['origin','assistantId','deviceId'].some(key=>client.identity?.[key]!==identity[key]))fail('ASSISTANT_SOURCE_BINDING_CHANGED');
      const row=(await client.sourceAccounts(scope.companyId,signal)).find(row=>row.id===source.sourceId);
      if(!row || row.state!=='active' || row.revision!==source.sourceRevision || row.localAccountId!==accountId
        ||row.projectId!==scope.projectId || row.skillId!==scope.skillId)fail('ASSISTANT_SOURCE_BINDING_CHANGED');
      if(row.bindFromSourceId)await prepareAssistantSourceAccount({identity,host,store,client,companyId:scope.companyId,sourceId:row.id,signal});
    }
    return await withAssistantSourcePackage({identity,host,store,scope,signal,
      sourceSelection:source.sourceId===undefined?null:{sourceId:source.sourceId,expectedRevision:source.sourceRevision}},async({engine,profile,materialized,resolution,signal:combined})=>{
      // Account discovery/initial child history require the reviewed NEW-only
      // provider contract. Older packages would enqueue old unread rows. Never
      // launch those packages or reset an existing forward position as fallback.
      if(scope.skillId==='max-web'&&!engine.isStableVersionAtLeast(materialized.artifact.runtimeVersion,maxAccount||maxSeed?'2.13.0':'2.11.0'))
        fail('ASSISTANT_SOURCE_HISTORY_CAPABILITY_REQUIRED');
      if(emailInitial&&!engine.isStableVersionAtLeast(materialized.artifact.runtimeVersion,'2.6.6'))
        fail('ASSISTANT_SOURCE_HISTORY_CAPABILITY_REQUIRED');
      if((maxAccount||maxSeed)&&!profile.allowsMaxAccountDiscovery())fail('ASSISTANT_SOURCE_SCOPE_CHANGED');
      const executionContext={...scope,releaseId:resolution.releaseId,localIdentity:resolution.localIdentity,
        companyConnection:resolution.companyConnection};
      const args=['monitor','--local-account',accountId,...(maxAccount?['--account-discovery']:[]),...(chat===null?[]:['--chat',chat]),
        ...(folder===null?[]:['--folder',folder]),...(cursor===null?[]:['--cursor',cursor]),
        ...(initialUnread?['--unread-backfill']:[]),...(initialAccountCursor===null?[]:['--initial-account-cursor',initialAccountCursor]),
        // Existing providers keep their passive ABI. Only a reviewed newer
        // signed email release is asked for bounded threading-header refs.
        ...(scope.skillId==='max-web'||scope.skillId==='email-imap-smtp'&&engine.isStableVersionAtLeast(materialized.artifact.runtimeVersion,'2.6.5')
          ?['--conversation-references']:[]),
        // Only a reviewed new Telegram runtime understands this explicit
        // presence opt-in. It publishes native online while actively polling;
        // the provider never forces offline or changes privacy settings.
        ...(scope.skillId==='telegram-mtproto'&&engine.isStableVersionAtLeast(materialized.artifact.runtimeVersion,'2.14.0')
          ?['--online-presence']:[]),'--limit',scope.skillId==='email-imap-smtp'?'20':'100'];
      const selected=await engine.prepareSkillAccount({origin:identity.origin,artifact:materialized.artifact,
        runtimeDirectory:materialized.runtimeDirectory,executionContext,runtimeArguments:args});
      if(selected.handled || selected.account?.id!==accountId)fail('ASSISTANT_SOURCE_ACCOUNT_REQUIRED');
      executionContext.account=selected.account;
      const remaining=await profile.remainingMs();
      if(combined.aborted || remaining<1000)fail('ASSISTANT_SOURCE_DEADLINE');
      const result=await engine.runMaterializedAgentSkill({artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,
        executionContext,runtimeArguments:selected.runtimeArguments,captureOutput:true,captureExitCode:true,
        timeoutMs:Math.min(60_000,remaining),signal:combined});
      await profile.remainingMs();
      if(combined.aborted)fail('ASSISTANT_SOURCE_DEADLINE');
      return projectAssistantMonitorPage(result,{skillId:scope.skillId,cursor,chat,initialUnread,initialAccountCursor,nativeMax:scope.skillId==='max-web'});
    });
  }catch(error){
    rethrowAssistantSourceError(error,{signal});
  }
};

/** Narrow ACK projection: no body/error prose/private provider envelope escapes
 * the trusted adapter. Only complete signed EOF output may establish no-write;
 * timeout, partial pipes and verify-only=false claims never clear an old fence. */
export const projectAssistantSourceAcknowledgement=(result,{target,verifyOnly})=>{
  const invalid=()=>fail('ASSISTANT_SOURCE_INVALID_RESPONSE');
  if(!object(result)||(!Number.isSafeInteger(result.exitCode)||result.exitCode<0)||typeof result.stdout!=='string'
    ||Buffer.byteLength(result.stdout)>1024*1024||typeof verifyOnly!=='boolean')invalid();
  let raw;try{raw=JSON.parse(result.stdout);}catch{invalid();}
  if(!object(raw))invalid();
  if(target.maxChatUrl!==undefined){
    if(result.exitCode!==0){
      const codes=['MAX_ACK_INPUT_INVALID','MAX_ACK_POLICY_DENIED','MAX_ACK_NATIVE_UNAVAILABLE','MAX_ACK_CHANGED',
        'MAX_ACK_COVERAGE_INCOMPLETE','MAX_ACK_UNAVAILABLE'];
      if(raw.ok!==false||!codes.includes(raw.code)||!object(raw.details)||raw.details.writeAttempted!==false
        ||raw.details.automaticRetryAllowed!==false||raw.details.writeOutcome!=='not_attempted')invalid();
      return {acknowledged:false,notAttempted:true,code:raw.code};
    }
    const state=raw.readState,ref=raw.reference;
    if(raw.ok!==true||raw.schemaVersion!==1||raw.protocol!=='max-message-ack/v1'||!object(ref)||!object(state)
      ||ref.id!==target.id||ref.revision!==target.revision||ref.conversationKey!==target.conversationKey
      ||ref.chatId!==target.chatId||ref.messageId!==target.messageId||typeof state.acknowledged!=='boolean'
      ||typeof state.writeAttempted!=='boolean'||state.coveredReferencesVerified!==true
      ||state.writeOutcome!==(state.writeAttempted?state.acknowledged?'confirmed':'unknown':'not_attempted')
      ||state.automaticRetryAllowed!==false||state.verifyOnly!==verifyOnly||verifyOnly&&state.writeAttempted
      ||state.viewsRegistered!==false||state.snapshotAtomic!==false)invalid();
    return {acknowledged:state.acknowledged,notAttempted:!state.writeAttempted,
      code:state.writeAttempted&&!state.acknowledged?'MAX_ACK_OUTCOME_UNKNOWN':null};
  }
  if(target.uid!==undefined){
    // This projection consumes a complete SAME-provider result privately.
    // Seen is per UID; no thread/range acknowledgement or sender proof exists.
    if(result.exitCode!==0){
      const codes=['EMAIL_ACK_CHANGED','EMAIL_ACK_POLICY_DENIED','EMAIL_ACK_UNAVAILABLE','EMAIL_ACK_UNVERIFIED'];
      const state=raw.readState;
      if(raw.ok!==false||!codes.includes(raw.code)||!object(state)||state.verified!==false
        ||typeof state.writeAttempted!=='boolean'||state.automaticRetryAllowed!==false
        ||state.writeOutcome!==(state.writeAttempted?'unknown':'not_attempted'))invalid();
      return {acknowledged:false,notAttempted:!state.writeAttempted,code:raw.code};
    }
    const state=raw.readState,ref=raw.reference;
    if(raw.schemaVersion!==1||raw.protocol!=='email-read-state/v1'||!object(ref)||!object(state)
      ||ref.id!==target.id||ref.revision!==target.revision||raw.originalSha256!==target.originalSha256
      ||state.verified!==true||typeof state.seen!=='boolean'||typeof state.writeAttempted!=='boolean'
      ||state.automaticRetryAllowed!==false||state.readReceiptsSent!==false
      ||verifyOnly&&state.writeAttempted||state.writeAttempted&&!state.seen)invalid();
    return {acknowledged:state.seen,notAttempted:!state.writeAttempted,code:null};
  }
  if(result.exitCode!==0){
    const codes=['TELEGRAM_ACK_RANGE_INCOMPLETE','TELEGRAM_ACK_RANGE_UNSUPPORTED','TELEGRAM_ACK_UNAVAILABLE',
      'TELEGRAM_ACK_OUTCOME_UNKNOWN','TELEGRAM_REFERENCE_CHANGED','TELEGRAM_REFERENCE_SCOPE_CHANGED'];
    if(raw.ok!==false||!codes.includes(raw.code)||!object(raw.details)
      ||typeof raw.details.writeAttempted!=='boolean'||raw.details.automaticRetryAllowed!==false
      ||raw.details.writeOutcome!==(raw.details.writeAttempted?'unknown':'not_attempted'))invalid();
    return {acknowledged:false,notAttempted:!raw.details.writeAttempted,code:raw.code};
  }
  const state=raw.readState,ref=raw.reference;
  if(raw.ok!==true||raw.schemaVersion!==1||raw.protocol!=='telegram-message-ack/v1'||!object(ref)||!object(state)
    ||ref.id!==target.id||ref.revision!==target.revision||ref.conversationKey!==target.conversationKey
    ||ref.chatId!==target.chatId||ref.messageId!==target.messageId
    ||typeof state.acknowledged!=='boolean'||typeof state.writeAttempted!=='boolean'
    ||state.writeOutcome!==(state.writeAttempted?'confirmed':'not_attempted')
    ||state.automaticRetryAllowed!==false||state.viewsRegistered!==false||state.snapshotAtomic!==false
    ||state.verifyOnly!==verifyOnly||verifyOnly&&state.writeAttempted||state.writeAttempted&&!state.acknowledged)invalid();
  return {acknowledged:state.acknowledged,notAttempted:!state.writeAttempted,code:null};
};

/** Model-free source ACK uses the SAME signed loader, managed catalogue and
 * native process engine. The caller supplies ORIGINAL private inbox refs and
 * synchronous reread/fence callbacks, never a model boolean or free-form CLI.
 * Native admission derives from immutable committed receipts, separately from
 * the provider's exact account/key/revision and contiguous-range verification. */
export const acknowledgeAssistantSource=async({identity,host,store,client,source,references,verifyOnly,
  assertReferences,beforeInvoke,signal})=>{
  if(!source||!['telegram-mtproto','email-imap-smtp','max-web'].includes(source.skillId)||source.state!=='active'||typeof verifyOnly!=='boolean'
    ||typeof assertReferences!=='function'||typeof beforeInvoke!=='function'||!client||typeof client.sourceAccounts!=='function'
    ||['origin','assistantId','deviceId'].some(key=>client.identity?.[key]!==identity?.[key])
    ||!Array.isArray(references)||!references.length||references.length>100)fail('ASSISTANT_SOURCE_INVALID_INPUT');
  const email=source.skillId==='email-imap-smtp';
  const max=source.skillId==='max-web',modelRead=Object.hasOwn(references[0]??{},'intakeId');
  if(max&&source.maxChatUrl!=null&&!assistantMaxChatUrl(source.maxChatUrl))fail('ASSISTANT_SOURCE_INVALID_INPUT');
  if(email&&references.length!==1)fail('ASSISTANT_SOURCE_INVALID_INPUT');
  const refs=references.map(ref=>{
    if(!object(ref)||Object.keys(ref).sort().join(',')!==(modelRead
      ?['conversationKey','eventKey','id','intakeId','originalEventId','revision',...(email?['originalSha256']:[])].sort().join(',')
      :email?'conversationKey,eventKey,eventOrdinal,id,originalSha256,receiptId,revision,routeId,taskId'
      :'conversationKey,eventKey,eventOrdinal,id,receiptId,revision,routeId,taskId')
      ||!/^[0-9a-f]{64}$/u.test(ref.eventKey??'')||!/^[0-9a-f]{64}$/u.test(ref.revision??'')
      ||!assistantConversationKeyMatches(email?'email':max?'max':'telegram',ref.conversationKey))fail('ASSISTANT_SOURCE_INVALID_INPUT');
    const match=(email?/^uid:([1-9]\d{0,9}):([1-9]\d{0,9})$/u:max?/^message:(-?(?:0|[1-9]\d{0,18})):([1-9]\d{0,38})$/u:/^message:(-?[1-9]\d{0,18}):([1-9]\d{0,9})$/u).exec(ref.id??'');
    if(!match||(email?[match[1],match[2]].some(value=>Number(value)>4294967295)||!/^[0-9a-f]{64}$/u.test(ref.originalSha256??'')
      :max?!assistantMaxChatUrl(`https://web.max.ru/${match[1]}`)||source.maxChatUrl!=null&&source.maxChatUrl!==`https://web.max.ru/${match[1]}`:Number(match[2])>=2**31-1))fail('ASSISTANT_SOURCE_INVALID_INPUT');
    return {...ref,...(modelRead?{intakeId:id(ref.intakeId),originalEventId:id(ref.originalEventId)}
      :{receiptId:id(ref.receiptId),routeId:id(ref.routeId),taskId:id(ref.taskId)}),
      ...(email?{uidValidity:match[1],uid:match[2]}:{chatId:match[1],messageId:match[2],...(max?{maxChatUrl:`https://web.max.ru/${match[1]}`}:{})})};
  });
  if(new Set(refs.map(ref=>ref.eventKey)).size!==refs.length||refs.some(ref=>ref.chatId!==refs[0].chatId
    ||ref.conversationKey!==refs[0].conversationKey))fail('ASSISTANT_SOURCE_INVALID_INPUT');
  // Multiple historical revisions of one message may have been processed.
  // Use the latest observed private row as the candidate; the signed provider
  // still verifies current native revisions and refuses a stale candidate.
  const covered=[...new Map(refs.map(ref=>[ref.messageId,ref])).values()].sort((a,b)=>BigInt(a.messageId??a.uid)<BigInt(b.messageId??b.uid)?-1:1);
  const target=covered.at(-1),receipts=new Map();
  for(const ref of refs){const key=modelRead?ref.intakeId:ref.receiptId;
    if(!receipts.has(key))receipts.set(key,[]);receipts.get(key).push(modelRead?ref.originalEventId:ref.eventOrdinal);}
  const intent=normalizeAssistantSourceAcknowledgement({sourceId:source.id,sourceRevision:source.revision,
    ...(modelRead?{intakes:[...receipts].map(([intakeId,eventIds])=>({intakeId,eventIds}))}
      :{receipts:[...receipts].map(([receiptId,eventOrdinals])=>({receiptId,eventOrdinals:eventOrdinals.sort((a,b)=>a-b)}))}),
    ...(verifyOnly?{verifyOnly:true}:{})});
  const runtimeArguments=email?['ack-reference','--uid',target.uid,'--uid-validity',target.uidValidity,'--expected-revision',target.revision,
    '--expected-original-sha256',target.originalSha256,verifyOnly?'--verify-only':'--confirm']
    :['ack-reference','--chat',max?target.maxChatUrl:target.chatId,'--message-id',target.messageId,'--expected-revision',target.revision,
    '--expected-conversation-key',target.conversationKey,...(verifyOnly&&!max?[]:covered.flatMap(ref=>['--covered-reference',`${ref.messageId}:${ref.revision}`])),
    verifyOnly?'--verify-only':'--confirm'];
  const fresh=async()=>{
    if(signal?.aborted)fail('ASSISTANT_SOURCE_DEADLINE');
    const current=(await client.sourceAccounts(source.companyId,signal)).find(row=>row.id===source.id);
    if(!sameAssistantSourceRegistration(source,current))fail('ASSISTANT_SOURCE_BINDING_CHANGED');
    const result=assertReferences();if(result&&typeof result.then==='function')fail('ASSISTANT_SOURCE_INVALID_INPUT');
  };
  try{
    await fresh();
    return await withAssistantSourcePackage({identity,host,store,scope:{companyId:source.companyId,projectId:source.projectId,skillId:source.skillId},
      sourceAcknowledgement:intent,acknowledgementExecution:{accountId:source.localAccountId,runtimeArguments,
        slots:refs.map(ref=>modelRead?{intakeId:ref.intakeId,eventId:ref.originalEventId}
          :{receiptId:ref.receiptId,routeId:ref.routeId,eventOrdinal:ref.eventOrdinal}),
        beforeInvoke:async()=>{await fresh();await beforeInvoke();}},signal},async({engine,profile,materialized,resolution,signal:combined})=>{
      if(max&&(!engine.isStableVersionAtLeast(materialized.artifact.runtimeVersion,source.maxChatUrl==null?'2.12.0':'2.11.0')||source.maxChatUrl==null&&!profile.allowsMaxAccountDiscovery()))fail('ASSISTANT_SOURCE_HISTORY_CAPABILITY_REQUIRED');
      const executionContext={companyId:source.companyId,projectId:source.projectId,skillId:source.skillId,releaseId:resolution.releaseId,
        localIdentity:resolution.localIdentity,companyConnection:resolution.companyConnection};
      const selected=await engine.prepareSkillAccount({origin:identity.origin,artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,
        executionContext,runtimeArguments:['ack-reference','--local-account',source.localAccountId,...runtimeArguments.slice(1)]});
      if(selected.handled||selected.account?.id!==source.localAccountId)fail('ASSISTANT_SOURCE_ACCOUNT_REQUIRED');
      executionContext.account=selected.account;
      const result=await engine.runMaterializedAgentSkill({artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,
        executionContext,runtimeArguments:selected.runtimeArguments,captureOutput:true,captureExitCode:true,captureMode:'assistant_source_ack',
        timeoutMs:Math.min(60000,await profile.remainingMs()),signal:combined});
      await profile.remainingMs();await fresh();await profile.remainingMs();
      return projectAssistantSourceAcknowledgement(result,{target,verifyOnly});
    });
  }catch(error){rethrowAssistantSourceError(error,{signal});}
};

/** Preserve only bounded semantic media metadata from the SAME original read.
 * The caption is independent of media: an empty string cannot prove absence
 * of a voice/file. Legacy providers without this metadata remain UNKNOWN.
 * Never forward native document IDs, access hashes, URLs or a provider path;
 * this description grants neither file access nor completed media coverage. */
export const projectAssistantSourceMessageMedia=message=>{
  if(!object(message))fail('ASSISTANT_SOURCE_READ_INVALID');
  const kinds=new Set(['voice','round-video','photo','video','audio','document','url','other']);
  if(message.hasMedia!==undefined&&typeof message.hasMedia!=='boolean')fail('ASSISTANT_SOURCE_READ_INVALID');
  if(message.mediaType!==undefined&&(typeof message.mediaType!=='string'||Buffer.byteLength(message.mediaType)>32))
    fail('ASSISTANT_SOURCE_READ_INVALID');
  const suppliedKind=typeof message.mediaType==='string'&&message.mediaType!=='text';
  if(message.hasMedia===false&&suppliedKind)fail('ASSISTANT_SOURCE_READ_INVALID');
  const status=message.hasMedia===false?'none':message.hasMedia===true||suppliedKind?'present':'unknown';
  const fileName=message.fileName??null,sizeBytes=message.fileSize??null;
  if(fileName!==null&&(typeof fileName!=='string'||!fileName.isWellFormed()||Buffer.byteLength(fileName)>512||/[\u0000-\u001f\u007f]/u.test(fileName))
    ||sizeBytes!==null&&(!Number.isSafeInteger(sizeBytes)||sizeBytes<0)
    ||status==='none'&&(fileName!==null||sizeBytes!==null))fail('ASSISTANT_SOURCE_READ_INVALID');
  return {status,kind:status==='present'?(kinds.has(message.mediaType)?message.mediaType:'other'):null,
    fileName,sizeBytes,contentRead:false};
};

/** Fixed private original/derived file under an already owned directory. Both
 * source audio and its transcript use one bounded handle/EOF/hash check; a
 * concurrent grow/replace must not become allocation or delivered content. */
const readAssistantSourcePrivateBytes=async({engine,file,sizeBytes,sha256,maximumBytes,signal})=>{
  if(!Number.isSafeInteger(sizeBytes)||sizeBytes<0||sizeBytes>maximumBytes||typeof sha256!=='string'||!/^[a-f0-9]{64}$/u.test(sha256))
    fail('ASSISTANT_SOURCE_READ_INVALID');
  const directory=path.dirname(file);
  await engine.assertPrivatePathKind(directory,'directory');await engine.assertPrivatePathKind(file,'file');
  const handle=await fs.open(file,fsConstants.O_RDONLY|(fsConstants.O_NOFOLLOW??0));
  let bytes,delivered=false;
  try{
    const before=await handle.stat();
    if(!before.isFile()||before.size!==sizeBytes||before.nlink!==1)fail('ASSISTANT_SOURCE_READ_INVALID');
    bytes=Buffer.alloc(before.size);let offset=0;
    while(offset<bytes.length){signal?.throwIfAborted();const read=await handle.read(bytes,offset,bytes.length-offset,offset);
      if(!read.bytesRead)fail('ASSISTANT_SOURCE_READ_INVALID');offset+=read.bytesRead;}
    const extra=await handle.read(Buffer.alloc(1),0,1,offset),after=await handle.stat();
    if(extra.bytesRead||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs
      ||createHash('sha256').update(bytes).digest('hex')!==sha256)fail('ASSISTANT_SOURCE_READ_INVALID');
    await engine.assertPrivatePathKind(directory,'directory');await engine.assertPrivatePathKind(file,'file');
    const current=await fs.lstat(file);
    if(current.ino!==after.ino||current.dev!==after.dev||current.size!==after.size||current.mtimeMs!==after.mtimeMs
      ||current.ctimeMs!==after.ctimeMs)fail('ASSISTANT_SOURCE_READ_INVALID');
    delivered=true;return bytes;
  }finally{if(!delivered)bytes?.fill(0);await handle.close();}
};

/** One bounded original audio, never a provider-selected path. Keep the SAME
 * private attachment engine/retention as exact Workspace originals. A file
 * receipt proves bytes only: it cannot claim ASR, body processing or ACK. */
const materializeAssistantSourceAudio=async({engine,scratch,receipt,media,signal,assertCurrent})=>{
  if(!object(receipt)||receipt.schemaVersion!==1||receipt.requestId!==scratch.requestId
    ||!['not_audio','too_large','unavailable','saved'].includes(receipt.state))fail('ASSISTANT_SOURCE_READ_INVALID');
  if(receipt.state!=='saved'){
    if(Object.keys(receipt).sort().join(',')!=='requestId,schemaVersion,state'
      ||receipt.state==='not_audio'&&['voice','audio'].includes(media.kind)
      ||receipt.state==='too_large'&&!(media.sizeBytes>20*1024*1024))fail('ASSISTANT_SOURCE_READ_INVALID');
    return {...media,...(receipt.state==='not_audio'?{}:{original:{state:receipt.state}})};
  }
  if(Object.keys(receipt).sort().join(',')!=='requestId,schemaVersion,sha256,sizeBytes,state'
    ||!['voice','audio'].includes(media.kind)||!Number.isSafeInteger(receipt.sizeBytes)||receipt.sizeBytes<1
    ||receipt.sizeBytes>20*1024*1024||receipt.sizeBytes!==media.sizeBytes
    ||typeof receipt.sha256!=='string'||!/^[a-f0-9]{64}$/u.test(receipt.sha256))fail('ASSISTANT_SOURCE_READ_INVALID');
  const file=path.join(scratch.directory,'original.bin');
  const bytes=await readAssistantSourcePrivateBytes({engine,file,sizeBytes:receipt.sizeBytes,sha256:receipt.sha256,
    maximumBytes:20*1024*1024,signal});
  try{
    await assertCurrent();
    const {materializeLocalAttachment}=await import('./trelio-local-attachments.mjs');
    const original=await materializeLocalAttachment({bytes,originalName:media.fileName??'voice.ogg',signal,root:scratch.root});
    await assertCurrent();
    return {...media,original:{state:'local_file',...original}};
  }finally{bytes.fill(0);}
};

/** Additive provider opt-in from its verified immutable package, never native
 * resolve prose, a model flag or an unsigned runtime-version assumption. */
export const assistantSourceOriginalAudioCapability=parsedPackage=>{
  const files=parsedPackage?.files?.filter(file=>file.path==='trelio-source-media.json')??[];
  if(!files.length)return false;
  if(files.length!==1||!Buffer.isBuffer(files[0].bytes)||files[0].bytes.length>512)fail('ASSISTANT_SOURCE_READ_INVALID');
  let value;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(files[0].bytes));}
  catch{fail('ASSISTANT_SOURCE_READ_INVALID');}
  if(!object(value)||Object.keys(value).sort().join(',')!=='maximumBytes,protocol,schemaVersion'
    ||value.schemaVersion!==1||value.protocol!=='source-original-audio/v1'||value.maximumBytes!==20*1024*1024)
    fail('ASSISTANT_SOURCE_READ_INVALID');
  return true;
};

const telegramDisplaySender = (title, handle) => {
  const displayName = typeof title === 'string' && title.length <= 512 && title.isWellFormed()
    && [...title].length <= 256 && !/[\p{Cc}\u2028-\u202e\u2066-\u2069]/u.test(title) ? title.trim() : '';
  const username = typeof handle === 'string' && /^[a-zA-Z0-9_]{1,64}$/u.test(handle)
    ? handle : null;
  return displayName || username ? {displayName: displayName || null, username} : null;
};
// For triage, describe only the sender of this exact incoming message. The
// signed reference identifies a native User, while the optional cached entity
// supplies display text. Never substitute the forwarded author, the channel's
// signature, or the bot used to submit a message for its sender.
const telegramTriageAttribution = ({reference, message}) => {
  const entity = message.sender;
  let sender = null;
  if (Number.isSafeInteger(message.id) && message.id > 0 && String(message.id) === reference.id.split(':')[2]
    && reference.outgoing === false && message.outgoing !== true && reference.senderNamespace === 'telegram_user_id'
    && Number.isSafeInteger(entity?.id) && entity.id > 0 && String(entity.id) === reference.senderUserId) {
    sender = telegramDisplaySender(entity.title, entity.username);
  }
  return {sender, forwarded: typeof reference.forwarded === 'boolean' ? reference.forwarded : null,
    viaBot: typeof reference.viaBot === 'boolean' ? reference.viaBot : null};
};


const telegramHistoryBeforeId=value=>typeof value==='string'&&/^[1-9]\d{0,9}$/u.test(value)&&Number(value)<=2147483647;
const historyMediaTypes=new Set(['text','voice','round-video','photo','video','audio','document','url','other']);

// This native page has neither candidates nor creation authority. Plain and
// managed-encrypted reads validate this same descriptor before touching Telegram.
export const assertAssistantTelegramHistoryDescriptor=(value,pass)=>{
  const descriptor=value?.sourceRead;
  if(!object(value)||Object.keys(value).sort().join(',')!=='companyId,kind,projectId,schemaVersion,sourceRead'
    ||value.schemaVersion!==1||value.companyId!==pass.companyId||value.kind!=='route_existing'
    ||pass.kind!=='source_intake'||pass.intakeKind!=='route_existing'||!object(descriptor)
    ||Object.keys(descriptor).sort().join(',')!=='companyId,eventId,eventIds,intakeId,kind,localAccountId,projectId,schemaVersion,skillId,sourceId,sourceRevision,threadId'
    ||descriptor.schemaVersion!==1||descriptor.kind!=='conversation_history'||descriptor.skillId!=='telegram-mtproto'
    ||descriptor.companyId!==pass.companyId||descriptor.projectId!==value.projectId||value.projectId!==null&&!UUID.test(value.projectId)
    ||descriptor.intakeId!==pass.passId||descriptor.sourceId!==pass.sourceId||descriptor.sourceRevision!==pass.sourceRevision
    ||descriptor.threadId!==pass.threadId||descriptor.eventId!==pass.eventId||!UUID.test(descriptor.localAccountId)
    ||JSON.stringify(descriptor.eventIds)!==JSON.stringify(pass.eventIds))fail('ASSISTANT_INTAKE_CHANGED');
};

const projectTelegramHistoryPage=(result,reference,beforeId)=>{
  if(Buffer.byteLength(result.stdout??'')>48*1024)fail('ASSISTANT_SOURCE_CONTEXT_LIMIT');
  const value=projectAssistantSourceReadProcess(result,{skillId:'telegram-mtproto'});
  const state=value?.readState,ref=value?.reference;
  if(result.exitCode!==0||value?.ok!==true||value.schemaVersion!==1||value.protocol!=='telegram-conversation-history/v1'
    ||ref?.id!==reference.id||ref.revision!==reference.revision||ref.conversationKey!==reference.conversationKey
    ||state?.mode!=='history-only'||state.marksRead!==false||state.readReceiptsSent!==false||state.viewsRegistered!==false
    ||!Array.isArray(value.messages)||value.messages.length>20
    ||(value.nextBeforeId===null?value.messages.length!==0:
      !telegramHistoryBeforeId(value.nextBeforeId)||beforeId!==null&&Number(value.nextBeforeId)>=Number(beforeId)))fail('ASSISTANT_SOURCE_READ_INVALID');
  const messages=value.messages.map(row=>{
    if(!object(row)||typeof row.text!=='string'||!row.text.isWellFormed()||typeof row.sentAt!=='string'
      ||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u.test(row.sentAt)||!Number.isFinite(Date.parse(row.sentAt))
      ||typeof row.outgoing!=='boolean'||typeof row.forwarded!=='boolean'||!historyMediaTypes.has(row.mediaType)
      ||row.sender!==null&&!object(row.sender)||row.service!==undefined&&(row.service!==true||row.text!==''))fail('ASSISTANT_SOURCE_READ_INVALID');
    return {text:row.text,sentAt:row.sentAt,outgoing:row.outgoing,mediaType:row.mediaType,
      sender:row.sender===null?null:telegramDisplaySender(row.sender.displayName,row.sender.username),forwarded:row.forwarded,...(row.service?{service:true}:{})};
  });
  return {messages,nextBeforeId:value.nextBeforeId};
};
/** Read the frozen original through the signed account/process engine. Only
 * the separately admitted Telegram routing submode can read a page of that
 * same conversation. The host selects the private journal reference. */
export const readAssistantOwnerIntakeMessage=async({identity,client,host,store,pass,source,reference,signal,
  verifyDeliveryOnly=false,historyPage=null,sourcePackage=withAssistantSourcePackage})=>{
  if(typeof verifyDeliveryOnly!=='boolean')fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  pass=validateAssistantActivePass(pass,identity);
  const routing=pass.intakeKind==='route_existing',email=source?.skillId==='email-imap-smtp',max=source?.skillId==='max-web';
  if(pass.kind!=='source_intake'||!source||source.id!==pass.sourceId||source.companyId!==pass.companyId||source.revision!==pass.sourceRevision
    ||!['telegram-mtproto','email-imap-smtp','max-web'].includes(source.skillId)||source.state!=='active'
    ||!routing&&(source.ownerTaskIntakeAllowed!==true||email)||!(routing?pass.eventIds.includes(reference.eventId):reference.eventId===pass.eventId))
    fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  const history=historyPage!==null;
  if(history&&(!routing||source.skillId!=='telegram-mtproto'||reference.eventId!==pass.eventId||verifyDeliveryOnly
    ||typeof historyPage.deliver!=='function'||historyPage.beforeId!==null&&!telegramHistoryBeforeId(historyPage.beforeId)))
    fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  const pieces=reference.id?.split(':')??[];
  if(pieces.length!==3||pieces[0]!== (email?'uid':'message'))fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  const args=email?['read-reference','--uid',pieces[2],'--uid-validity',pieces[1],'--expected-revision',reference.revision,'--expected-conversation-key',reference.conversationKey]
    :['read-reference','--chat',max?`https://web.max.ru/${pieces[1]}`:pieces[1],'--message-id',pieces[2],'--expected-revision',reference.revision,'--expected-conversation-key',reference.conversationKey];
  const parsed=parseAssistantSourceReadReference({skillId:source.skillId,arguments:args});
  if(parsed?.eventId!==reference.id||max&&source.maxChatUrl!=null&&source.maxChatUrl!==args[2])fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  if(history)args.push('--history-page',...(historyPage.beforeId===null?[]:['--history-before-id',historyPage.beforeId]));
  const check=async()=>{
    const active=validateAssistantActivePass(await host.readActivePass(),identity);
    if(JSON.stringify(active)!==JSON.stringify(pass))fail('ASSISTANT_INTAKE_CHANGED');
    const current=await client.readSourceIntake({companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId},signal);
    if(current.state!=='leased'||current.threadId!==pass.threadId||current.eventId!==pass.eventId||current.sourceRevision!==pass.sourceRevision
      ||routing&&(current.kind!=='route_existing'||JSON.stringify(current.eventIds)!==JSON.stringify(pass.eventIds))
      ||history&&(current.readConfirmed!==true||current.leaseExpiresAt!==historyPage.leaseExpiresAt)
      ||!Number.isFinite(Date.parse(current.leaseExpiresAt))||Date.parse(current.leaseExpiresAt)<=Date.now())fail('ASSISTANT_INTAKE_CHANGED');
    const rows=await client.sourceAccounts(pass.companyId,signal);
    if(!sameAssistantSourceRegistration(source,rows.find(row=>row.id===source.id)))fail('ASSISTANT_INTAKE_CHANGED');
  };
  await check();
  const scope=sourceScope({companyId:source.companyId,projectId:source.projectId,skillId:source.skillId});
  return sourcePackage({identity,host,store,scope,signal,
    sourceIntake:{intakeId:pass.passId,sourceId:source.id,expectedRevision:source.revision,...(history?{historyProtocolVersion:1}:{})},
    intakeExecution:{accountId:source.localAccountId,eventId:pass.eventId,threadId:pass.threadId,runtimeArguments:args,beforeInvoke:check,
      ...(routing?{kind:history?'conversation_history':'route_existing',eventIds:pass.eventIds}:{})}},
  async({engine,profile,materialized,resolution,signal:combined})=>{
    if(!engine.isStableVersionAtLeast(materialized.artifact.runtimeVersion,email?'2.7.3':max?(source.maxChatUrl==null?'2.12.0':'2.11.0'):history?'2.19.0':routing?'2.13.1':'2.14.0')
      ||max&&source.maxChatUrl==null&&!profile.allowsMaxAccountDiscovery())fail('ASSISTANT_SOURCE_HISTORY_CAPABILITY_REQUIRED');
    const executionContext={...scope,releaseId:resolution.releaseId,localIdentity:resolution.localIdentity,companyConnection:resolution.companyConnection};
    const selected=await engine.prepareSkillAccount({origin:identity.origin,artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,
      executionContext,runtimeArguments:['read-reference','--local-account',source.localAccountId,...args.slice(1)]});
    if(selected.handled||selected.account?.id!==source.localAccountId)fail('ASSISTANT_SOURCE_ACCOUNT_REQUIRED');
    executionContext.account=selected.account;
    // Internal final-delivery admission, after all original/derived local I/O.
    // It uses the SAME current native source/recipient and exact account guard,
    // but executes no provider and proves no new body read/ACK/model action.
    if(verifyDeliveryOnly){await check();return;}
    // Only the new SIGNED provider version understands this private input.
    // Legacy packages retain their complete metadata and never receive a new
    // flag, a guessed downloader command or a model-selected native ID.
    let scratch=null;
    try{
    if(!history&&source.skillId==='telegram-mtproto'&&assistantSourceOriginalAudioCapability(materialized.artifact.parsedPackage)){
      if(!engine.isStableVersionAtLeast(materialized.artifact.runtimeVersion,'2.17.0'))fail('ASSISTANT_SOURCE_HISTORY_CAPABILITY_REQUIRED');
      const selectedRoot=path.join(host.configurationDirectory??engine.resolveWorkspaceBridgeConfigDirectory(),'attachment-downloads');
      await engine.ensurePrivateDirectory(selectedRoot);
      // macOS /var aliases are canonicalized before the provider independently
      // rejects symbolic/reparse ancestors. Never canonicalize a model path.
      const root=await fs.realpath(selectedRoot);
      const directory=await fs.mkdtemp(path.join(root,'download-'));
      scratch={root,directory,requestId:randomUUID()};
      await engine.ensurePrivateDirectory(directory);
      await engine.writePrivateJsonFile(path.join(directory,'.expires.json'),{schemaVersion:1,expiresAtMs:Date.now()+60*60_000});
      await profile.prepareSourceMediaInput({directory,requestId:scratch.requestId,maxBytes:20*1024*1024});
    }
    const result=await engine.runMaterializedAgentSkill({artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,
      executionContext,runtimeArguments:selected.runtimeArguments,captureMode:'assistant_source_intake',captureOutput:true,captureExitCode:true,
      timeoutMs:Math.min(60_000,await profile.remainingMs()),signal:combined});
    if(history){
      const page=projectTelegramHistoryPage(result,reference,historyPage.beforeId);
      await check();
      // Persist only the next local continuation, then withAssistantSourcePackage
      // re-admits the current native source, recipient and lease before returning.
      return historyPage.deliver(page);
    }
    const value=projectAssistantSourceReadProcess(result,{skillId:source.skillId});
    if(routing){
      if(result.exitCode!==0)fail('ASSISTANT_SOURCE_READ_INVALID');
      validateAssistantSourceReadResult({value,provider:parsed.provider,reference});
      const text=email?value.message.body:value.message.text;
      if(typeof text!=='string'||Buffer.byteLength(text)>262144)fail('ASSISTANT_SOURCE_READ_INVALID');
      let media=projectAssistantSourceMessageMedia(value.message);
      if(scratch)media=await materializeAssistantSourceAudio({engine,scratch,receipt:value.originalAudio,media,signal:combined,assertCurrent:check});
      await check();return {text,media,...(source.skillId==='telegram-mtproto'?{telegram:telegramTriageAttribution(value)}:{}),
        ...(email?{originalSha256:value.originalSha256,...(typeof value.message.from==='string'&&typeof value.message.subject==='string'?{mail:{from:value.message.from,subject:value.message.subject}}:{}),...(typeof value.unsubscribe?.available==='boolean'?{unsubscribeEligible:value.unsubscribe.available}:{})}: {})};
    }
    const owner=await profile.readIntakeOwner(),ref=value?.reference;
    if(result.exitCode!==0||!object(value)||value.schemaVersion!==1||value.protocol!==(source.skillId==='max-web'?'max-message-read/v1':'telegram-message-read/v1')
      ||!object(ref)||ref.id!==reference.id||ref.revision!==reference.revision||ref.conversationKey!==reference.conversationKey
      ||ref.senderNamespace!==(source.skillId==='max-web'?'max_user_id':'telegram_user_id')||ref.senderUserId!==owner.ownerExternalUserId
      ||ref.outgoing!==false||ref.forwarded!==false||source.skillId==='telegram-mtproto'&&ref.viaBot!==false
      ||source.skillId==='max-web'&&value.coverage?.nativeMessageVerified!==true
      ||!object(value.message)||typeof value.message.text!=='string'||Buffer.byteLength(value.message.text)>65536
      ||value.message.textTruncated!==false||source.skillId==='telegram-mtproto'&&value.message.replyContext!==null||value.coverage?.textComplete!==true
      ||value.coverage.contextIncluded!==false||value.coverage.attachmentsContentRead!==false||value.readState?.mode!=='history-only'
      ||value.readState.marksRead!==false||value.readState.readReceiptsSent!==false||value.readState.viewsRegistered!==false)
      fail('ASSISTANT_INTAKE_OWNER_UNVERIFIED');
    await check();
    // Native identity is returned ONLY to the private confirmation callback.
    // The model gets the original text after native read-confirm succeeds.
    // Telegram's signed native marked peer is positive ONLY for a User. A
    // linked sender in a group can issue a direct work command, but may never
    // grant owner-private reply authority. Do not infer this from display text,
    // the opaque conversation hash, forwarding metadata or a model assertion.
    let media=projectAssistantSourceMessageMedia(value.message);
    if(scratch)media=await materializeAssistantSourceAudio({engine,scratch,receipt:value.originalAudio,media,signal:combined,assertCurrent:check});
    return {text:value.message.text,media,...owner,
      ...(profile.allowsSourceAudioProcessor()?{sourceAudioProcessorAvailable:true}:{}),
      privateOwnerConversation:!max&&pieces[1]===owner.ownerExternalUserId};
    }finally{
      // The signed child has settled. Remove only our fixed scratch entries,
      // never recursive/foreign content. Crash leftovers have the SAME private
      // attachment lease and are pruned by the ordinary attachment engine.
      if(scratch){
        await fs.unlink(path.join(scratch.directory,'original.bin')).catch(error=>{if(error.code!=='ENOENT')throw error;});
        await fs.unlink(path.join(scratch.directory,'.expires.json')).catch(error=>{if(error.code!=='ENOENT')throw error;});
        await fs.rmdir(scratch.directory);
      }
    }
  });
};

/** Decode only the SAME original after independent native read confirmation.
 * Job references live in the existing OS-protected runtime record, not SQLite
 * or model arguments. Each call freshly admits the same source and reviewed
 * signed processor. Its exclusive local attempt survives a lost start result;
 * later context reads can observe it, never launch a replacement decoder. */
export const processAssistantOwnerIntakeAudio=async({identity,client,host,store,pass,source,reference,media,
  available=false,signal,sourcePackage=withAssistantSourcePackage})=>{
  if(!['voice','audio'].includes(media?.kind))return media;
  const unavailable=code=>({...media,transcription:{state:'unavailable',code,originalPreserved:true}});
  if(media.original?.state!=='local_file')return unavailable('ASSISTANT_SOURCE_AUDIO_ORIGINAL_REQUIRED');
  if(!available)return unavailable('ASSISTANT_SOURCE_PROCESSOR_CAPABILITY_REQUIRED');
  pass=validateAssistantActivePass(pass,identity);
  if(pass.kind!=='source_intake'||pass.intakeKind||source?.skillId!=='telegram-mtproto'||source.id!==pass.sourceId
    ||source.companyId!==pass.companyId||source.revision!==pass.sourceRevision||source.state!=='active'
    ||reference.eventId!==pass.eventId)fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  const parts=reference.id?.split(':')??[];
  const args=['read-reference','--chat',parts[1],'--message-id',parts[2],'--expected-revision',reference.revision,
    '--expected-conversation-key',reference.conversationKey];
  if(parts.length!==3||parts[0]!=='message'||!parseAssistantSourceReadReference({skillId:source.skillId,arguments:args}))
    fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  const current=async()=>{
    signal?.throwIfAborted();
    if(JSON.stringify(validateAssistantActivePass(await host.readActivePass(),identity))!==JSON.stringify(pass))fail('ASSISTANT_INTAKE_CHANGED');
    const live=await client.readSourceIntake({companyId:pass.companyId,sourceId:source.id,intakeId:pass.passId},signal);
    if(live.state!=='leased'||live.readConfirmed!==true||live.threadId!==pass.threadId||live.eventId!==pass.eventId
      ||live.sourceRevision!==source.revision||Date.parse(live.leaseExpiresAt)<=Date.now())fail('ASSISTANT_INTAKE_CHANGED');
    if(!sameAssistantSourceRegistration(source,(await client.sourceAccounts(pass.companyId,signal)).find(row=>row.id===source.id)))
      fail('ASSISTANT_INTAKE_CHANGED');
  };
  await current();
  const engine=await import('./trelio-workspace.mjs');
  const configuration=host.configurationDirectory??engine.resolveWorkspaceBridgeConfigDirectory();
  const selectedRoot=path.join(configuration,'attachment-downloads');await engine.ensurePrivateDirectory(selectedRoot);
  const root=await fs.realpath(selectedRoot),slot={origin:identity.origin,kind:'runtime',id:pass.passId};
  const original=media.original;
  if(typeof original.localFilePath!=='string'||path.dirname(path.dirname(original.localFilePath))!==root
    ||!/^download-[A-Za-z0-9]{6}$/u.test(path.basename(path.dirname(original.localFilePath)))
    ||!Number.isSafeInteger(original.sizeBytes)||original.sizeBytes<1||original.sizeBytes>20*1024*1024
    ||typeof original.sha256!=='string'||!/^[a-f0-9]{64}$/u.test(original.sha256)
    ||!Number.isFinite(Date.parse(original.expiresAt)))fail('ASSISTANT_SOURCE_READ_INVALID');
  if(Date.parse(original.expiresAt)<=Date.now())return unavailable('ASSISTANT_SOURCE_AUDIO_ORIGINAL_EXPIRED');
  const lock=path.join(configuration,'digital-assistants','runtime-locks',`${pass.passId}.json`);
  let binding;
  await withRuntimeStateLock(lock,async()=>{
    await current();const record=await store.get(slot);
    if(!record?.state||record.ended||record.threadId!==pass.threadId)fail('ASSISTANT_INTAKE_CHANGED');
    binding=record.sourceAudio??null;
    if(binding!==null){
      if(!object(binding)||Object.keys(binding).sort().join(',')!=='directory,eventId,originalSha256,originalSize,processor,requestId,schemaVersion,sourceRevision'
        ||binding.schemaVersion!==1||binding.eventId!==pass.eventId||binding.sourceRevision!==pass.sourceRevision
        ||binding.originalSha256!==original.sha256||binding.originalSize!==original.sizeBytes||!UUID.test(binding.requestId??'')
        ||typeof binding.directory!=='string'||path.dirname(binding.directory)!==root
        ||!/^download-[A-Za-z0-9]{6}$/u.test(path.basename(binding.directory))
        ||binding.processor!==null&&(!object(binding.processor)||Object.keys(binding.processor).sort().join(',')!=='artifactId,releaseId,sha256'
          ||!UUID.test(binding.processor.artifactId??'')||!UUID.test(binding.processor.releaseId??'')
          ||!/^[a-f0-9]{64}$/u.test(binding.processor.sha256??'')))fail('ASSISTANT_SOURCE_READ_INVALID');
      await engine.assertPrivatePathKind(binding.directory,'directory');
    }else{
      // No expiry until the existing decoder is terminal. The attachment
      // pruner must not recursively remove an active/unknown local job.
      binding={schemaVersion:1,eventId:pass.eventId,sourceRevision:pass.sourceRevision,
        originalSha256:original.sha256,originalSize:original.sizeBytes,requestId:randomUUID(),
        directory:await fs.mkdtemp(path.join(root,'download-')),processor:null};
      await engine.ensurePrivateDirectory(binding.directory);
      await store.put(slot,{...record,sourceAudio:binding});
    }
  });
  let result;
  try{
    result=await sourcePackage({identity,host,store,scope:sourceScope({companyId:source.companyId,projectId:source.projectId,skillId:source.skillId}),
      sourceIntake:{intakeId:pass.passId,sourceId:source.id,expectedRevision:source.revision},sourceProcessor:'audio-transcription',
      intakeExecution:{accountId:source.localAccountId,eventId:pass.eventId,threadId:pass.threadId,runtimeArguments:args,beforeInvoke:current},signal},
    async({engine:executor,profile,materialized,resolution,signal:combined})=>{
      if(materialized.artifact.skillId!=='audio-transcription'||!executor.isStableVersionAtLeast(materialized.artifact.runtimeVersion,'1.2.0'))
        fail('ASSISTANT_SOURCE_PROCESSOR_UNAVAILABLE');
      const selected={releaseId:resolution.releaseId,artifactId:materialized.artifact.id,sha256:materialized.artifact.packageSha256};
      await withRuntimeStateLock(lock,async()=>{
        await current();const record=await store.get(slot);
        if(record?.ended||record?.threadId!==pass.threadId||JSON.stringify(record.sourceAudio)!==JSON.stringify(binding))fail('ASSISTANT_INTAKE_CHANGED');
        if(binding.processor!==null&&JSON.stringify(binding.processor)!==JSON.stringify(selected))fail('AGENT_SKILL_RELEASE_CHANGED');
        if(binding.processor===null){binding={...binding,processor:selected};await store.put(slot,{...record,sourceAudio:binding});}
      });
      await profile.prepareSourceProcessorInput({schemaVersion:1,requestId:binding.requestId,
        original:{filePath:media.original.localFilePath,sizeBytes:binding.originalSize,sha256:binding.originalSha256},
        outputDirectory:path.join(binding.directory,'job')});
      // A prior setup-required observation could have given this still-empty
      // job an expiry. Once a ready decoder can start, ordinary attachment
      // cleanup must not remove its files during an unknown/pending attempt.
      await fs.unlink(path.join(binding.directory,'.expires.json')).catch(error=>{if(error.code!=='ENOENT')throw error;});
      const captured=await executor.runMaterializedAgentSkill({artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,
        executionContext:{companyId:source.companyId,projectId:source.projectId,skillId:'audio-transcription',releaseId:resolution.releaseId,
          localIdentity:resolution.localIdentity,companyConnection:resolution.companyConnection},runtimeArguments:['source-original'],
        captureMode:'assistant_source_intake',captureOutput:true,captureExitCode:true,timeoutMs:Math.min(60000,await profile.remainingMs()),signal:combined});
      let value=parseAssistantSourceProcessResult(captured);
      if(captured.exitCode!==0){
        // Preserve a useful closed cause without returning arbitrary provider
        // stderr, model text, filesystem paths or a false "empty message".
        const safe=['AUDIO_PLATFORM_UNSUPPORTED','AUDIO_JOB_MODEL_MISMATCH','AUDIO_MODEL_INTEGRITY_FAILED',
          'AUDIO_SOURCE_INPUT_INVALID','AUDIO_SETUP_REQUIRED'];
        value={schemaVersion:1,protocol:'assistant-source-audio/v1',requestId:binding.requestId,contentRead:false,
          state:safe.includes(value?.errorCode)?'unavailable':'unknown',
          code:safe.includes(value?.errorCode)?value.errorCode:'AUDIO_SOURCE_START_UNKNOWN'};
      }
      await profile.remainingMs();
      return value;
    });
  }catch(error){
    // A missing/unsupported processor does not erase the genuine incoming
    // media or authorize setup/another service. ACL/revocation/unknown errors
    // remain hard; never deliver an old original after a changed source.
    if(!['ASSISTANT_SOURCE_PROCESSOR_UNAVAILABLE','ASSISTANT_SOURCE_SKILL_UNAVAILABLE'].includes(error?.code))throw error;
    if(binding.processor===null)await engine.writePrivateJsonFile(path.join(binding.directory,'.expires.json'),
      {schemaVersion:1,expiresAtMs:Date.now()+60*60_000});
    await current();return unavailable(error.code);
  }
  await current();
  const states=['setup_required','unknown','unavailable','queued','validating','loading','transcribing','completed','cancelled','interrupted','failed'];
  if(!object(result)||result.schemaVersion!==1||result.protocol!=='assistant-source-audio/v1'||result.requestId!==binding.requestId
    ||result.contentRead!==false||!states.includes(result.state))fail('ASSISTANT_SOURCE_READ_INVALID');
  if(result.state!=='completed'){
    const codes=['AUDIO_PLATFORM_UNSUPPORTED','AUDIO_JOB_MODEL_MISMATCH','AUDIO_MODEL_INTEGRITY_FAILED',
      'AUDIO_SOURCE_INPUT_INVALID','AUDIO_SETUP_REQUIRED','AUDIO_SOURCE_PROCESSING_UNAVAILABLE'];
    if(result.state==='unavailable'&&!codes.includes(result.code))fail('ASSISTANT_SOURCE_READ_INVALID');
    if(['setup_required','unavailable','cancelled','interrupted','failed'].includes(result.state)){
      await engine.writePrivateJsonFile(path.join(binding.directory,'.expires.json'),{schemaVersion:1,expiresAtMs:Date.now()+60*60_000});
    }
    return {...media,transcription:{state:result.state,machineGenerated:true,
    ...(result.state==='unavailable'?{code:result.code,originalPreserved:true}:{}),
    ...(result.state==='setup_required'?{code:'AUDIO_SETUP_REQUIRED',consentRequired:true}:{}),
    ...(result.state==='unknown'?{readOnlyReconciliation:true,automaticRetryAllowed:false}:{}),
    ...(['queued','validating','loading','transcribing'].includes(result.state)?{nextRead:{tool:'get_assistant_intake_context',minimumWaitSeconds:5}}:{})}};
  }
  if(typeof result.model!=='string'||!/^[a-z0-9_]{1,64}$/u.test(result.model)||!object(result.text)
    ||Object.keys(result.text).sort().join(',')!=='sha256,sizeBytes')fail('ASSISTANT_SOURCE_READ_INVALID');
  const file=path.join(binding.directory,'job','transcript.txt');
  const bytes=await readAssistantSourcePrivateBytes({engine,file,sizeBytes:result.text.sizeBytes,sha256:result.text.sha256,maximumBytes:24*1024*1024,signal});
  try{
    let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{fail('ASSISTANT_SOURCE_READ_INVALID');}
    let transcript;
    // Budget the escaped JSON, not only UTF-8 bytes. The final MCP envelope
    // carries this projection twice; larger transcripts stay in the SAME
    // private TXT delivery instead of overflowing the shared 40k boundary.
    if(Buffer.byteLength(JSON.stringify(text))<=8192)transcript={text};
    else{const {materializeLocalAttachment}=await import('./trelio-local-attachments.mjs');
      transcript={file:await materializeLocalAttachment({bytes,originalName:'transcript.txt',signal,root})};}
    await current();
    // Only terminal completed output earns a normal private file expiry.
    // The SAME generic attachment pruner owns subsequent crash cleanup.
    await engine.writePrivateJsonFile(path.join(binding.directory,'.expires.json'),{schemaVersion:1,expiresAtMs:Date.now()+60*60_000});
    return {...media,contentRead:true,transcription:{state:'completed',complete:true,machineGenerated:true,model:result.model,...transcript}};
  }finally{bytes.fill(0);}
};

/** Provider execution for ONE original selected by the native immutable triage
 * receipt. Native start has already consumed the sole dispatch, so no failure
 * can recreate it. Account/signature/recipient and final-spawn checks use the
 * existing signed source profile, without a browser, task or human credential. */
export const unsubscribeAssistantIntakeEmail=async({identity,client,host,store,pass,source,reference,attemptId,signal,sourcePackage=withAssistantSourcePackage})=>{
  pass=validateAssistantActivePass(pass,identity);
  if(pass.kind!=='source_intake'||pass.intakeKind!=='route_existing'||source?.skillId!=='email-imap-smtp'
    ||source.id!==pass.sourceId||source.companyId!==pass.companyId||source.deviceId!==identity.deviceId
    ||source.revision!==pass.sourceRevision||source.state!=='active'||source.autoUnsubscribe!==true
    ||!pass.eventIds.includes(reference.eventId)||!(/^[0-9a-f]{64}$/u).test(reference.originalSha256??''))fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  const pieces=reference.id?.split(':')??[];
  if(pieces.length!==3||pieces[0]!=='uid')fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  const args=['unsubscribe-reference','--uid',pieces[2],'--uid-validity',pieces[1],
    '--expected-revision',reference.revision,'--expected-original-sha256',reference.originalSha256,'--confirm'];
  const check=async()=>{
    if(JSON.stringify(validateAssistantActivePass(await host.readActivePass(),identity))!==JSON.stringify(pass))fail('ASSISTANT_INTAKE_CHANGED');
    const live=await client.readSourceIntake({companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId},signal);
    if(!['ignored','routed'].includes(live.state)||live.threadId!==pass.threadId||live.sourceRevision!==pass.sourceRevision
      ||!live.readConfirmed||Date.parse(live.leaseExpiresAt)<=Date.now())fail('ASSISTANT_INTAKE_CHANGED');
    if(!sameAssistantSourceRegistration(source,(await client.sourceAccounts(pass.companyId,signal)).find(row=>row.id===source.id)))fail('ASSISTANT_INTAKE_CHANGED');
  };
  await check();let started=false;
  const scope=sourceScope({companyId:source.companyId,projectId:source.projectId,skillId:source.skillId});
  return sourcePackage({identity,host,store,scope,signal,
    sourceIntake:{intakeId:pass.passId,sourceId:source.id,expectedRevision:source.revision,unsubscribeAttemptId:attemptId,unsubscribeEventId:reference.eventId},
    intakeExecution:{kind:'email_unsubscribe',accountId:source.localAccountId,eventId:reference.eventId,threadId:pass.threadId,runtimeArguments:args,
      beforeInvoke:async()=>{if(started)fail('ASSISTANT_INTAKE_CHANGED');started=true;await check();}}},
    async({engine,profile,materialized,resolution,signal:combined})=>{
      if(!engine.isStableVersionAtLeast(materialized.artifact.runtimeVersion,'2.8.0'))fail('ASSISTANT_SOURCE_HISTORY_CAPABILITY_REQUIRED');
      const executionContext={...scope,releaseId:resolution.releaseId,localIdentity:resolution.localIdentity,companyConnection:resolution.companyConnection};
      const selected=await engine.prepareSkillAccount({origin:identity.origin,artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,
        executionContext,runtimeArguments:['unsubscribe-reference','--local-account',source.localAccountId,...args.slice(1)]});
      if(selected.handled||selected.account?.id!==source.localAccountId)fail('ASSISTANT_SOURCE_ACCOUNT_REQUIRED');
      executionContext.account=selected.account;
      const result=await engine.runMaterializedAgentSkill({artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,executionContext,
        runtimeArguments:selected.runtimeArguments,captureMode:'assistant_source_intake',captureOutput:true,captureExitCode:true,
        timeoutMs:Math.min(60_000,await profile.remainingMs()),signal:combined});
      let value;try{value=JSON.parse(result.stdout);}catch{fail('ASSISTANT_SOURCE_READ_INVALID');}
      if(result.exitCode!==0||value?.schemaVersion!==1||value.protocol!=='email-unsubscribe/v1'||value.automaticRetryAllowed!==false
        ||!['requested','skipped','unknown'].includes(value.outcome)||typeof value.writeAttempted!=='boolean'
        ||value.outcome==='requested'&&!value.writeAttempted)fail('ASSISTANT_SOURCE_READ_INVALID');
      return {outcome:value.outcome};
    });
};

/** A conversational response uses the SAME signed source/account executor.
 * The model chooses its text, but cannot choose a recipient, account, original
 * or provider command. Native admission has already fenced one owner-private
 * original. Persist the local attempt at the common final-spawn boundary, and
 * persist a verified positive result BEFORE any fallible follow-up HTTP read.
 * A lost/invalid provider result never permits this method to be called again. */
/** One private wire codec for the signed process and the composed provider
 * fixture. It projects host-owned file metadata only; selection/ACL/pass and
 * one-use dispatch authority remain the surrounding native profile's job. */
export const assistantOwnerReplyInput=(sourceIntake,intakeExecution)=>{
  if(!assistantOwnerReplyText(intakeExecution.replyText))fail('ASSISTANT_SOURCE_INVALID_INPUT');
  const bytes=Buffer.from(JSON.stringify({
    ...(sourceIntake.replyProtocolVersion===2?{schemaVersion:2,format:'telegram-markdown'}:{}),
    text:intakeExecution.replyText,...(intakeExecution.replyDocument?{document:Object.fromEntries(Object.entries(intakeExecution.replyDocument)
      .filter(([key])=>!['workspaceId','workspaceHead'].includes(key)))}
      :intakeExecution.kind==='verify_owner_reply'?{legacyPlainVerification:true}:{})}),'utf8');
  // Validate the actual versioned pipe, including formatting/document keys.
  // Production also calls this SAME codec before committing reply_pending;
  // a plain-company path must not defer malformed UTF-16/NUL/escaped overflow
  // until the provider starts. The later private process repeats this check.
  if(bytes.length>16_384){bytes.fill(0);fail('ASSISTANT_SOURCE_INVALID_INPUT');}
  return bytes;
};

// Internal routing coordinates only. A prepared output has NO active model
// pass, hook observation or reused proof. Its independent native receipt and
// idle host are checked afresh; it enters the SAME signed provider executor.
const ownerReplyCoordinates=(pass,preparedDelivery,identity,source,receiptId)=>{
  if(preparedDelivery===null)return validateAssistantActivePass(pass,identity);
  const grant=assistantPreparedOwnerReplyReceipt(preparedDelivery,{deviceId:identity.deviceId,sourceId:source?.id,
    sourceRevision:source?.revision,localAccountId:source?.localAccountId,receiptId,state:'pending'});
  if(pass!==undefined&&pass!==null)fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  return {kind:'source_intake',passId:grant.intakeId,companyId:source.companyId,sourceId:grant.sourceId,
    sourceRevision:grant.sourceRevision,eventId:grant.eventId,threadId:grant.threadId};
};
const checkPreparedOwnerReply=async({client,host,pass,preparedDelivery,signal,verify=false})=>{
  if(await host.readActivePass()!==null)fail('ASSISTANT_INTAKE_CHANGED');
  const current=await client.readOwnerReplyDelivery({companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId},signal);
  if(!current||canonicalJson(current)!==canonicalJson(assistantPreparedOwnerReplyReceipt(preparedDelivery))
    ||!verify&&Date.parse(current.leaseExpiresAt)<=Date.now())fail('ASSISTANT_INTAKE_CHANGED');
};

export const replyAssistantOwnerIntake=async({identity,client,host,store,pass,preparedDelivery=null,source,reference,receiptId,replyText,replyDocument=null,beforeInvoke,onConfirmed,signal,sourcePackage=withAssistantSourcePackage})=>{
  receiptId=id(receiptId);pass=ownerReplyCoordinates(pass,preparedDelivery,identity,source,receiptId);
  if(preparedDelivery!==null&&replyDocument!==null)fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  replyDocument=replyDocument===null?null:assistantReplyDocument(replyDocument,{send:true});
  if(pass.kind!=='source_intake'||pass.intakeKind||source?.skillId!=='telegram-mtproto'
    ||source.id!==pass.sourceId||source.companyId!==pass.companyId||source.revision!==pass.sourceRevision
    ||source.state!=='active'||source.ownerTaskIntakeAllowed!==true||reference.eventId!==pass.eventId
    ||!assistantOwnerReplyText(replyText)
    ||typeof beforeInvoke!=='function'||typeof onConfirmed!=='function')fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  const pieces=reference.id?.split(':')??[];
  const readArgs=['read-reference','--chat',pieces[1],'--message-id',pieces[2],
    '--expected-revision',reference.revision,'--expected-conversation-key',reference.conversationKey];
  if(pieces.length!==3||pieces[0]!=='message'||!(/^[1-9]\d{0,18}$/u).test(pieces[1]??'')
    ||parseAssistantSourceReadReference({skillId:source.skillId,arguments:readArgs})?.eventId!==reference.id)
    fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  const args=['reply-reference',...readArgs.slice(1),'--expected-owner-id',pieces[1],'--confirm'];
  const check=async()=>{
    if(preparedDelivery)await checkPreparedOwnerReply({client,host,pass,preparedDelivery,signal});
    else if(JSON.stringify(validateAssistantActivePass(await host.readActivePass(),identity))!==JSON.stringify(pass))fail('ASSISTANT_INTAKE_CHANGED');
    const current=await client.readSourceIntake({companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId,
      ...(replyDocument?{verifyReplyFile:true}:{})},signal);
    if((preparedDelivery?current.state!=='cancelled'||current.receiptId!==preparedDelivery.originalReceiptId
      :current.state!=='reply_pending'||current.receiptId!==receiptId)||current.ownerPrivateRead!==true
      ||current.threadId!==pass.threadId||current.eventId!==pass.eventId||current.sourceRevision!==pass.sourceRevision
      ||!preparedDelivery&&Date.parse(current.leaseExpiresAt)<=Date.now())fail('ASSISTANT_INTAKE_CHANGED');
    if(replyDocument?JSON.stringify(assistantReplyFileSelection(current.replyFile))!==JSON.stringify({workspaceId:replyDocument.workspaceId,workspaceHead:replyDocument.workspaceHead})
      :current.replyFile!==undefined)fail('ASSISTANT_INTAKE_CHANGED');
    const sources=await client.sourceAccounts(pass.companyId,signal);
    if(!sameAssistantSourceRegistration(source,sources.find(row=>row.id===source.id)))fail('ASSISTANT_INTAKE_CHANGED');
  };
  await check();
  const scope=sourceScope({companyId:source.companyId,projectId:source.projectId,skillId:source.skillId});
  return sourcePackage({identity,host,store,scope,signal,
    sourceIntake:{intakeId:pass.passId,sourceId:source.id,expectedRevision:source.revision,replyReceiptId:receiptId,replyProtocolVersion:2,
      ...(preparedDelivery?{preparedReplyDeliveryProtocolVersion:1}:{})},
    intakeExecution:{kind:'reply_owner',accountId:source.localAccountId,eventId:pass.eventId,threadId:pass.threadId,
      runtimeArguments:args,replyText,...(replyDocument?{replyDocument}:{}),beforeInvoke:async()=>{await check();await beforeInvoke();}}},
  async({engine,profile,materialized,resolution,signal:combined})=>{
    if(!engine.isStableVersionAtLeast(materialized.artifact.runtimeVersion,'2.16.0'))fail('ASSISTANT_SOURCE_HISTORY_CAPABILITY_REQUIRED');
    const executionContext={...scope,releaseId:resolution.releaseId,localIdentity:resolution.localIdentity,companyConnection:resolution.companyConnection};
    const selected=await engine.prepareSkillAccount({origin:identity.origin,artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,
      executionContext,runtimeArguments:['reply-reference','--local-account',source.localAccountId,...args.slice(1)]});
    if(selected.handled||selected.account?.id!==source.localAccountId)fail('ASSISTANT_SOURCE_ACCOUNT_REQUIRED');
    executionContext.account=selected.account;
    const result=await engine.runMaterializedAgentSkill({artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,
      executionContext,runtimeArguments:selected.runtimeArguments,captureMode:'assistant_source_reply',captureOutput:true,captureExitCode:true,
      timeoutMs:Math.min(60000,await profile.remainingMs()),signal:combined});
    let value;try{value=JSON.parse(result.stdout);}catch{fail('ASSISTANT_OWNER_REPLY_UNCERTAIN');}
    if(result.exitCode!==0||!object(value)||Object.keys(value).sort().join(',')!=='automaticRetryAllowed,messageId,ok,protocol,reference,replyToMessageId,schemaVersion,sent'||value.ok!==true
      ||value.schemaVersion!==2||value.protocol!=='telegram-owner-reply/v2'||value.sent!==true||value.automaticRetryAllowed!==false
      ||!object(value.reference)||Object.keys(value.reference).sort().join(',')!=='conversationKey,id,revision'
      ||['id','revision','conversationKey'].some(key=>value.reference[key]!==reference[key])
      ||value.replyToMessageId!==Number(pieces[2])||!Number.isSafeInteger(value.messageId)||value.messageId<1||value.messageId>=2147483648)
      fail('ASSISTANT_OWNER_REPLY_UNCERTAIN');
    await onConfirmed({receiptId,messageId:value.messageId});
    return {receiptId,messageId:value.messageId};
  });
};


/** Reconcile one already-attempted private reply, using a candidate obtained
 * from the SAME signed monitor journal. Ordinary signed exact `read` supplies
 * its native reply header; only the original text from the completed Codex
 * tool call is compared in private memory. This function cannot send, invent
 * an ID, mark read, expose history to the model or turn absence into a retry. */
export const verifyAssistantOwnerReply=async({identity,client,host,store,pass,preparedDelivery=null,source,reference,receiptId,replyText,candidateMessageId,signal,sourcePackage=withAssistantSourcePackage})=>{
  receiptId=id(receiptId);pass=ownerReplyCoordinates(pass,preparedDelivery,identity,source,receiptId);
  const pieces=reference.id?.split(':')??[];
  if(pass.kind!=='source_intake'||pass.intakeKind||source?.skillId!=='telegram-mtproto'||source.id!==pass.sourceId
    ||source.companyId!==pass.companyId||source.revision!==pass.sourceRevision||source.state!=='active'||source.ownerTaskIntakeAllowed!==true
    ||reference.eventId!==pass.eventId||pieces.length!==3||pieces[0]!=='message'||!/^[1-9]\d{0,18}$/u.test(pieces[1]??'')
    ||!assistantOwnerReplyText(replyText)||!Number.isSafeInteger(candidateMessageId)||candidateMessageId<=Number(pieces[2])||candidateMessageId>=2147483648)
    fail('ASSISTANT_INTAKE_ACCESS_DENIED');
  let replyDocument=null;
  const check=async()=>{
    if(preparedDelivery)await checkPreparedOwnerReply({client,host,pass,preparedDelivery,signal,verify:true});
    else if(JSON.stringify(validateAssistantActivePass(await host.readActivePass(),identity))!==JSON.stringify(pass))fail('ASSISTANT_INTAKE_CHANGED');
    const locator={companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId};
    let current=await client.readSourceIntake(locator,signal);
    if((preparedDelivery?current.state!=='cancelled'||current.receiptId!==preparedDelivery.originalReceiptId
      :current.state!=='reply_pending'||current.receiptId!==receiptId)||current.ownerPrivateRead!==true||current.threadId!==pass.threadId
      ||current.eventId!==pass.eventId||current.sourceRevision!==pass.sourceRevision)fail('ASSISTANT_INTAKE_CHANGED');
    if(preparedDelivery&&current.replyFile!==undefined)fail('ASSISTANT_INTAKE_CHANGED');
    if(current.replyFile!==undefined){
      // SAME encrypted OS runtime record survives SessionEnd and is removed by
      // normal final settlement. It contains document metadata, never a body,
      // local path or new send authority; SQLite remains content-free.
      const saved=await store.get({origin:identity.origin,kind:'runtime',id:pass.passId});
      const metadata=saved?.ownerReplyDocument;
      if(saved?.passId!==pass.passId||saved?.threadId!==pass.threadId||metadata?.receiptId!==receiptId)fail('ASSISTANT_OWNER_REPLY_UNCERTAIN');
      replyDocument=assistantReplyDocument(metadata.document);
      current=await client.readSourceIntake({...locator,verifyReplyFile:true},signal);
      if(JSON.stringify(assistantReplyFileSelection(current.replyFile))!==JSON.stringify({workspaceId:replyDocument.workspaceId,workspaceHead:replyDocument.workspaceHead}))fail('ASSISTANT_INTAKE_CHANGED');
    }else if(replyDocument!==null)fail('ASSISTANT_INTAKE_CHANGED');
    if(!sameAssistantSourceRegistration(source,(await client.sourceAccounts(pass.companyId,signal)).find(row=>row.id===source.id)))fail('ASSISTANT_INTAKE_CHANGED');
  };
  await check();const scope=sourceScope({companyId:source.companyId,projectId:source.projectId,skillId:source.skillId});
  // A read-only signed-provider branch uses the SAME Markdown parser as send.
  // The native v2 grant still binds this original, receipt, owner and one exact
  // candidate. Its final flag cannot dispatch a provider write or upload.
  const args=['reply-reference','--chat',pieces[1],'--message-id',pieces[2],
    '--expected-revision',reference.revision,'--expected-conversation-key',reference.conversationKey,
    '--expected-owner-id',pieces[1],'--confirm','--verify-message-id',String(candidateMessageId)];
  return sourcePackage({identity,host,store,scope,signal,
    sourceIntake:{intakeId:pass.passId,sourceId:source.id,expectedRevision:source.revision,replyReceiptId:receiptId,replyProtocolVersion:2,replyVerificationMessageId:candidateMessageId,
      ...(preparedDelivery?{preparedReplyDeliveryProtocolVersion:1}:{})},
    intakeExecution:{kind:'verify_owner_reply',accountId:source.localAccountId,eventId:pass.eventId,threadId:pass.threadId,runtimeArguments:args,replyText,
      ...(replyDocument?{replyDocument}:{}),beforeInvoke:check}},
  async({engine,profile,materialized,resolution,signal:combined})=>{
    const executionContext={...scope,releaseId:resolution.releaseId,localIdentity:resolution.localIdentity,companyConnection:resolution.companyConnection};
    const selected=await engine.prepareSkillAccount({origin:identity.origin,artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,
      executionContext,runtimeArguments:['reply-reference','--local-account',source.localAccountId,...args.slice(1)]});
    if(selected.handled||selected.account?.id!==source.localAccountId)fail('ASSISTANT_SOURCE_ACCOUNT_REQUIRED');
    executionContext.account=selected.account;
    const result=await engine.runMaterializedAgentSkill({artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,executionContext,
      runtimeArguments:selected.runtimeArguments,captureMode:'assistant_source_reply',captureOutput:true,captureExitCode:true,
      timeoutMs:Math.min(60000,await profile.remainingMs()),signal:combined});
    let value;try{value=JSON.parse(result.stdout);}catch{fail('ASSISTANT_OWNER_REPLY_UNCERTAIN');}
    if(result.exitCode!==0||!object(value)||Object.keys(value).sort().join(',')!=='automaticRetryAllowed,messageId,ok,protocol,reference,replyToMessageId,schemaVersion,verified'
      ||value.ok!==true||value.schemaVersion!==2||value.protocol!=='telegram-owner-reply-read/v2'||value.verified!==true
      ||value.automaticRetryAllowed!==false||value.messageId!==candidateMessageId||value.replyToMessageId!==Number(pieces[2])
      ||!object(value.reference)||Object.keys(value.reference).sort().join(',')!=='conversationKey,id,revision'
      ||['id','revision','conversationKey'].some(key=>value.reference[key]!==reference[key]))return null;
    await check();return {receiptId,messageId:candidateMessageId};
  });
};
